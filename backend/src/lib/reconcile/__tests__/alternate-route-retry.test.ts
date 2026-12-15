import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The retry on the default supplier, in the RECOVERY (lib/reconcile/alternate-route.ts):
 * a routed run charged at the platform's price whose route task the recovery
 * reads ended with no result, for a reason of the route's, is sent once on the
 * default supplier — under the recovery's resend token, the default request
 * saved with its claim, the same job and hold — where the environment's switch
 * (`video_route_retry`) lists the run's own environment. The decision is the
 * worker's own (`retryRoutedRunOnDefault`, lib/alternate-route.ts), so the two
 * places a routed run can end cannot drift. Everything else, and everything
 * with the switch off, ends as it always did.
 */

const mocks = vi.hoisted(() => {
  const rows: Record<string, Record<string, unknown>> = {}
  /** A column, or a JSON path (`a->b->>c`) read through the row's nested objects. */
  const valueOf = (j: Record<string, unknown>, col: string): unknown =>
    col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], j)
  /** The PostgREST `or` filter the stop rule writes: `col.is.null`, `col.in.(a,b)`, comma separated. */
  const orOf = (filters: string) => {
    const parts: string[] = []
    let depth = 0
    let cur = ""
    for (const ch of filters) {
      if (ch === "(") depth++
      if (ch === ")") depth--
      if (ch === "," && depth === 0) { parts.push(cur); cur = "" } else cur += ch
    }
    parts.push(cur)
    return (j: Record<string, unknown>) => parts.some((p) => {
      const [col, op, ...rest] = p.split(".")
      const arg = rest.join(".")
      if (op === "is" && arg === "null") return (valueOf(j, col!) ?? null) === null
      if (op === "in") return arg.replace(/^\(|\)$/g, "").split(",").includes(String(valueOf(j, col!)))
      throw new Error(`unsupported or-filter ${p}`)
    })
  }
  const builder = (patch?: Record<string, unknown>) => {
    const filters: Array<(j: Record<string, unknown>) => boolean> = []
    const hits = () => Object.values(rows).filter((r) => filters.every((f) => f(r)))
    const chain = {
      // SQL: NULL <> x is not true.
      neq: (col: string, val: unknown) => (filters.push((j) => { const v = valueOf(j, col); return v !== null && v !== undefined && v !== val }), chain),
      eq: (col: string, val: unknown) => (filters.push((j) => { const v = valueOf(j, col); return v !== null && v !== undefined && v === val }), chain),
      is: (col: string, val: unknown) => (filters.push((j) => (valueOf(j, col) ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((j) => vals.includes(valueOf(j, col))), chain),
      or: (f: string) => (filters.push(orOf(f)), chain),
      maybeSingle: async () => {
        const hit = hits()[0]
        return { data: hit ? structuredClone(hit) : null, error: null }
      },
      single: async () => {
        const hit = hits()[0]
        return { data: hit ? structuredClone(hit) : null, error: hit ? null : { message: "not found" } }
      },
      select: async () => {
        if (patch && mocks.failWrite?.(patch)) return { data: null, error: { message: "connection reset" } }
        if (patch) mocks.beforeWrite?.(patch)
        const matched = hits()
        for (const r of matched) Object.assign(r, structuredClone(patch))
        return { data: matched.map((r) => ({ id: r.id })), error: null }
      },
    }
    return chain
  }
  return {
    rows,
    /** Runs before each write lands: another process acting on the job at that moment. */
    beforeWrite: undefined as ((patch: Record<string, unknown>) => void) | undefined,
    /** A write whose answer is an error (true): the database unreachable for it. */
    failWrite: undefined as ((patch: Record<string, unknown>) => boolean) | undefined,
    from: vi.fn(() => ({ select: () => builder(), update: (patch: Record<string, unknown>) => builder(patch) })),
    createKieTask: vi.fn(),
    /** The failure funnel (lib/job-failure.ts) as it writes: a live row only, and only while it holds `whileTaskIdIs` when given. */
    markJobFailed: vi.fn(async (jobId: string, fields: Record<string, unknown>) => {
      const r = rows[jobId]
      if (!r || !["pending", "processing"].includes(r.status as string)) return false
      if (fields.whileTaskIdIs !== undefined && r.provider_task_id !== fields.whileTaskIdIs) return false
      const { whileTaskIdIs: _w, ...rest } = fields
      Object.assign(r, rest, { status: "failed" })
      return true
    }),
    refund: vi.fn(async () => 0),
    bump: vi.fn(async () => {}),
    finalizeRecoveredMedia: vi.fn(async () => {}),
    reconcileKieJob: vi.fn(async () => {}),
    recordRouteTask: vi.fn(async () => true),
    recordRouteTaskOutcome: vi.fn(async () => true),
    recordDroppedRouteResult: vi.fn(async () => true),
  }
})

vi.mock("../../supabase.js", () => ({ supabase: { from: mocks.from } }))
vi.mock("../../content-check-send.js", async (orig) => ({ ...(await orig<typeof import("../../content-check-send.js")>()), kieRequestMode: async () => "enforce" }))
vi.mock("../../job-failure.js", () => ({ FAILABLE_STATUSES: ["pending", "processing"], markJobFailed: mocks.markJobFailed }))
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: mocks.refund }))
vi.mock("../bump-attempts.js", () => ({ bumpAttemptsOrExhaust: mocks.bump }))
vi.mock("../kie.js", () => ({ finalizeRecoveredMedia: mocks.finalizeRecoveredMedia, reconcileKieJob: mocks.reconcileKieJob }))
vi.mock("../../job-cost-columns.js", () => ({ jobCostColumns: async (cost: number | null) => ({ provider_cost: cost }) }))
vi.mock("../../queue.js", () => ({ videoQueue: { getJob: async () => null, getJobs: async () => [] } }))
vi.mock("../../concurrency-lanes/columns.js", () => ({ readBullEntry: async () => null }))
vi.mock("../../video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("../../video-route-ledger.js")>()),
  recordRouteTask: mocks.recordRouteTask,
  recordRouteTaskOutcome: mocks.recordRouteTaskOutcome,
  recordDroppedRouteResult: mocks.recordDroppedRouteResult,
}))
vi.mock("../../video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
// The retry's decision, as the recovery asks it: the real one, which a test can answer "no retry" once
// to drive the path every run took before the retry existed.
vi.mock("../../alternate-route.js", async (orig) => {
  const real = await orig<typeof import("../../alternate-route.js")>()
  return { ...real, retryRoutedRunOnDefault: vi.fn(real.retryRoutedRunOnDefault) }
})
const credits = vi.hoisted(() => ({ on: false }))
vi.mock("../../config.js", async (orig) => ({ ...(await orig<typeof import("../../config.js")>()), hasCredits: () => credits.on }))
/** The kept settings: the routing policy and the retry switch. */
const settings = vi.hoisted(() => ({ retry: undefined as unknown }))
vi.mock("../../app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../../app-settings.js")>()),
  getAppSettings: async () => ({ video_route_policy: { models: {} }, video_route_retry: settings.retry }),
  settingsReadFailed: () => false,
}))
vi.mock("../../../providers/kie/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/kie/client.js")>()),
  createKieTask: mocks.createKieTask,
}))

import { setPluginServices, _resetPluginServicesForTests } from "../../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../../private-plugins/types.js"
import { ALTERNATE_ROUTE_CLAIM_GRACE_MS, ALTERNATE_ROUTE_RESEND_LIVE_MS, ALTERNATE_ROUTE_UNREAD_LIMIT_MS, NEUTRAL_FAILURE_DETAIL, ROUTED_WAITING_TAG, reconcileAlternateRouteJob } from "../alternate-route.js"
import { ALTERNATE_ROUTE_CLAIM_REF, ALTERNATE_ROUTE_KEY } from "../../alternate-route-request.js"
import { ROUTED_FAILURE_MESSAGE, ROUTED_RETRY_KEY, retryRoutedRunOnDefault } from "../../alternate-route.js"
import { VIDEO_ROUTE_STAMP_KEY, stampSettlesOnRoute, videoRouteRequestKey, videoRouteStamp } from "../../video-route-decision.js"
import { DEFAULT_RUN_CLOSED_MESSAGE } from "../../default-run-gate.js"
import { finishesWhenStopped, withUnsentFilters } from "../../stop-rule.js"
import { supabase } from "../../supabase.js"
import { noteRouteFailure } from "../../video-route-failures.js"

const ENV = "staging"
const SEEDANCE_BODY = { prompt: "A cat walks", aspect_ratio: "16:9", duration: 8, resolution: "720p", generate_audio: true }
const HAPPYWAN_BODY = { prompt: "Change the jacket in @video_1", aspect_ratio: "adaptive", duration: -1, resolution: "720p", reference_video_urls: ["https://media.example/clip.mp4"], reference_task_type: "edit" }
type Model = "seedance-2-5" | "happywan"
type Priced = "platform" | "route"
const FALLBACKS = {
  "seedance-2-5": { taskModel: "vendor/seedance", modelKey: "seedance-2-5", body: SEEDANCE_BODY },
  happywan: { taskModel: "vendor/happywan", modelKey: "happywan", body: HAPPYWAN_BODY },
} as const
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const job = () => mocks.rows["j-1"]!
const input = () => job().input_data as Record<string, unknown>
const record = () => input()[ALTERNATE_ROUTE_KEY] as Record<string, unknown>
const retried = () => input()[ROUTED_RETRY_KEY] as Record<string, unknown> | undefined

const stampOf = (model: Model, priced: Priced) => videoRouteStamp("j-1", { route: "alternate", routeId: "route-1", service: model === "happywan" ? "text-to-video" : "image-to-video" }, {
  model, priceId: `${model}:8s:720p`, requestKey: videoRouteRequestKey({ provider: model }), quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k",
  ...(priced === "platform" ? { priceMode: "platform" as const } : {}),
})

/** A routed run its worker left (past its read budget): the route's task held, the default request saved with the claim. */
function seed(opts: { model?: Model; priced?: Priced; jobType?: string } = {}) {
  const model = opts.model ?? "seedance-2-5"
  const priced = opts.priced ?? "platform"
  mocks.rows["j-1"] = {
    id: "j-1",
    status: "processing",
    job_type: opts.jobType ?? (model === "happywan" ? "text-to-video" : "image-to-video"),
    provider_kind: "alternate-route",
    provider_task_id: "alt:task-9",
    provider_call_started_at: ago(40 * 60_000),
    video_send_started_at: null,
    reconcile_attempts: 2,
    reconcile_last_error: null,
    input_data: {
      provider: model,
      [VIDEO_ROUTE_STAMP_KEY]: stampOf(model, priced),
      [ALTERNATE_ROUTE_KEY]: {
        state: "running", at: Date.now() - 40 * 60_000, routeId: "route-1", taskRef: "task-9", routed: true, send: 1, env: ENV,
        // A run priced on the route saves no default request (it is never sent on the default supplier).
        ...(priced === "platform" ? { fallback: FALLBACKS[model] } : {}),
      },
    },
  }
}
const rowArg = () => ({ id: "j-1", provider_task_id: job().provider_task_id as string, reconcile_attempts: 2, job_type: job().job_type as string, input_data: input() })

function service(poll: PluginAlternateRoutesService["poll"], over: Record<string, unknown> = {}) {
  const s = { accepts: vi.fn(() => ({ routeId: "route-1" })), start: vi.fn(), poll: vi.fn(poll), ...over }
  setPluginServices({ alternateRoutes: s as unknown as PluginAlternateRoutesService })
  return s
}
const switchOn = () => { settings.retry = { environments: [ENV] } }

/** The failure kinds the recovery can see, each as the route reports it (a bare claim: its worker died around the start). */
const KINDS: Array<[string, string, () => void]> = [
  ["the task failed", "failed", () => { service(async () => ({ state: "failed", message: "upstream crashed", code: "failed" })) }],
  ["the task expired", "expired", () => { service(async () => ({ state: "expired", message: "timed out" })) }],
  ["the model busy", "busy", () => { service(async () => ({ state: "failed", message: "at capacity", code: "busy" })) }],
  ["the start unanswered (claimed, no reference, past the grace)", "start-unanswered", () => {
    job().provider_task_id = ALTERNATE_ROUTE_CLAIM_REF
    job().provider_call_started_at = ago(ALTERNATE_ROUTE_CLAIM_GRACE_MS + 60_000)
    record().state = "claimed"
    delete record().taskRef
    service(async () => ({ state: "running" }))
  }],
]

let savedEnv: string | undefined
let errorSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  _resetPluginServicesForTests()
  for (const k of Object.keys(mocks.rows)) delete mocks.rows[k]
  mocks.beforeWrite = undefined
  mocks.failWrite = undefined
  settings.retry = undefined
  credits.on = false
  seed()
  mocks.createKieTask.mockResolvedValue({ taskId: "default-1" })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
})

/** What an owner may read of a failed job: never the route, its ids or its own words (as the recovery's own suite holds). */
const ROUTE_TELL = /alternat|\broute\b|routed|supplier|task-9|route-1|copyright_violation|upstream crashed|quota exceeded/i

afterEach(() => {
  for (const call of mocks.markJobFailed.mock.calls as unknown as Array<[string, Record<string, unknown>]>) {
    const { error_message, error_detail } = call[1]
    expect(String(error_message ?? ""), "error_message").not.toMatch(ROUTE_TELL)
    expect(String(error_detail ?? ""), "error_detail").not.toMatch(ROUTE_TELL)
  }
  _resetPluginServicesForTests()
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
})

describe("switch on: each failure kind the route owns is sent once on the default supplier", () => {
  it.each(KINDS)("%s → the saved default request, once, under the recovery's resend token; same job, its hold kept", async (_label, kind, drive) => {
    switchOn()
    drive()
    const stampBefore = structuredClone(input()[VIDEO_ROUTE_STAMP_KEY])
    let heldAtSend: unknown
    mocks.createKieTask.mockImplementation(async () => { heldAtSend = job().provider_task_id; return { taskId: "default-1" } })
    await reconcileAlternateRouteJob(rowArg())
    // One send of the request saved with the claim, while the row held the recovery's token.
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask.mock.calls[0]![0]).toBe("vendor/seedance")
    expect(mocks.createKieTask.mock.calls[0]![1]).toEqual(SEEDANCE_BODY)
    expect(String(heldAtSend)).toMatch(/^alt:resending:/)
    // Moved onto the default supplier's kind with its task: its own recovery takes it from here.
    expect(job()).toMatchObject({ status: "processing", provider_kind: "kie-standard", provider_task_id: "default-1", provider_cost: null, reconcile_attempts: 0 })
    expect(record()).toMatchObject({ state: "fell-back", routed: true, send: 1, reason: kind === "start-unanswered" ? "claimed-without-reference" : kind === "busy" ? "failed" : kind, fallback: FALLBACKS["seedance-2-5"] })
    // The decision stays on the moved row, so a late result read anywhere is still dropped.
    expect(retried()).toMatchObject({ outcome: "retried-on-default", by: "recovery", reason: kind, send: 1, env: ENV, jobId: "j-1", routeId: "route-1" })
    // No failure written, no hold released: charged at the end as a default-supplier run.
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(input()[VIDEO_ROUTE_STAMP_KEY]).toEqual(stampBefore)
    expect(stampSettlesOnRoute(input()[VIDEO_ROUTE_STAMP_KEY], "j-1")).toBe(false)
  })

  it("a HappyWan edit is retried the same way, its own default request sent", async () => {
    seed({ model: "happywan" })
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed", code: "failed" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask.mock.calls[0]![0]).toBe("vendor/happywan")
    expect(mocks.createKieTask.mock.calls[0]![1]).toEqual(HAPPYWAN_BODY)
    expect(job()).toMatchObject({ provider_task_id: "default-1", status: "processing" })
    expect(retried()).toMatchObject({ outcome: "retried-on-default", by: "recovery" })
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(stampSettlesOnRoute(input()[VIDEO_ROUTE_STAMP_KEY], "j-1")).toBe(false)
  })

  it("the route's ledger still records how its task ended (not billed), as before", async () => {
    switchOn()
    service(async () => ({ state: "expired", message: "timed out" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.recordRouteTaskOutcome).toHaveBeenCalledWith("j-1", 1, "", "task-9", "expired", undefined)
  })

  it("an inline re-pick reads the default task to its end at once", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    await reconcileAlternateRouteJob(rowArg(), { pollToEnd: true, claimant: "worker" })
    expect(mocks.reconcileKieJob).toHaveBeenCalledWith(
      expect.objectContaining({ id: "j-1", provider_task_id: "default-1", input_data: expect.objectContaining({ [ROUTED_RETRY_KEY]: expect.objectContaining({ outcome: "retried-on-default" }) }) }),
      expect.objectContaining({ claimant: "worker" }),
    )
  })
})

describe("the retry's own failures: the hold is released exactly once", () => {
  it("the default send is closed by the routing (the gate): failed while the row holds the token, refunded once, nothing sent", async () => {
    switchOn()
    credits.on = true
    const defaultRunAllowed = vi.fn(() => false)
    service(async () => ({ state: "failed", message: "upstream crashed" }), { defaultRunAllowed })
    await reconcileAlternateRouteJob(rowArg())
    expect(defaultRunAllowed).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ error_message: DEFAULT_RUN_CLOSED_MESSAGE, whileTaskIdIs: expect.stringMatching(/^alt:resending:/) })
    expect(job().status).toBe("failed")
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })

  it("the default send fails: failed and refunded once", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    mocks.createKieTask.mockRejectedValueOnce(new Error("upstream down"))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
    // A later look finds the job ended: nothing sent again, nothing released again.
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })

  it("a retry whose holder died after its claim is never sent again: failed and refunded once", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000009"
    Object.assign(record(), { state: "resubmitting", at: Date.now() - ALTERNATE_ROUTE_RESEND_LIVE_MS - 60_000, reason: "failed" })
    input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now() - ALTERNATE_ROUTE_RESEND_LIVE_MS - 60_000, jobId: "j-1", env: ENV, by: "recovery", attempt: "a-1", send: 1, reason: "failed" }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })
})

describe("never retried, switch on", () => {
  it("the route refused the content: the content refusal, as before, never sent", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "copyright_violation: nope", code: "content_refused" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ reconcile_last_error: "alternate_route_content_refused" })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
    expect(retried()).toBeUndefined()
  })

  it("a run charged at the route's own price: failed and refunded as before", async () => {
    seed({ priced: "route" })
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ error_message: ROUTED_FAILURE_MESSAGE, reconcile_last_error: "alternate_route_failed" })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
    expect(retried()).toBeUndefined()
  })

  it("a lane whose handler finishes the clip (only its worker retries it): failed and refunded as before", async () => {
    seed({ jobType: "video-extend" })
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ reconcile_last_error: "alternate_route_failed" })
    expect(retried()).toBeUndefined()
  })

  it("a cancel that ended the job before the recovery's look: nothing read, written or sent", async () => {
    switchOn()
    job().status = "cancelled"
    const s = service(async () => ({ state: "failed", message: "upstream crashed" }))
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(s.poll).not.toHaveBeenCalled()
    expect(job()).toEqual(before)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it("not a user's cancel (that one is refused there: alternate-route-retry-cancel.test.ts) — defence in depth: a job some other writer ended (a failure write, an admin) between the failed read and the retry's token is never sent, its hold not released again", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    mocks.beforeWrite = (patch) => {
      // Some other writer ends the job (and releases its hold, once, on its own path) just before the claim lands.
      // Not a user's cancel: while the row holds the route's task (and then the token) the cancel answers in flight
      // and writes nothing — every step of that is pinned in alternate-route-retry-cancel.test.ts.
      if (String(patch.provider_task_id ?? "").startsWith("alt:resending:")) job().status = "cancelled"
    }
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(job().status).toBe("cancelled")
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(retried()).toBeUndefined()
  })

  it("Review Focus 4: the cancel's refusal from the rule alone — while the recovery holds its resend token the stop rule's flip misses (the full cancel at every step: alternate-route-retry-cancel.test.ts); the send goes on once", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    let flipped: boolean | undefined
    let inFlight: boolean | undefined
    mocks.createKieTask.mockImplementation(async () => {
      inFlight = finishesWhenStopped(job() as never)
      const { data } = await withUnsentFilters(supabase.from("jobs").update({ status: "cancelled" }).eq("id", "j-1").in("status", ["pending", "queued", "processing"]), true).select("id")
      flipped = Array.isArray(data) && data.length > 0
      return { taskId: "default-1" }
    })
    await reconcileAlternateRouteJob(rowArg())
    expect(inFlight).toBe(true)
    expect(flipped).toBe(false)
    expect(job()).toMatchObject({ status: "processing", provider_task_id: "default-1" })
    expect(mocks.refund).not.toHaveBeenCalled()
  })
})

describe("switch off (no row: every environment today): every case ends exactly as before", () => {
  it.each(KINDS)("%s: the same failure, the same refund, nothing sent", async (_label, _kind, drive) => {
    // The behaviour before the retry existed: the same run, its retry answered "no retry" (the path every run took then).
    drive()
    vi.mocked(retryRoutedRunOnDefault).mockResolvedValueOnce({ retry: false })
    await reconcileAlternateRouteJob(rowArg())
    expect(retryRoutedRunOnDefault).toHaveBeenCalledTimes(1)
    const reference = structuredClone(mocks.markJobFailed.mock.calls[0]![1])
    const referenceRefunds = mocks.refund.mock.calls.length
    expect(reference).toMatchObject({ error_message: ROUTED_FAILURE_MESSAGE, reconcile_last_error: "alternate_route_failed" })

    vi.clearAllMocks()
    seed()
    drive()
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed.mock.calls[0]![1]).toEqual(reference)
    expect(mocks.refund.mock.calls.length).toBe(referenceRefunds)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(retried()).toBeUndefined()
  })

  it.each(KINDS)("%s: the router's health counts the same with the switch on as off (the recovery adds no count of its own)", async (_label, _kind, drive) => {
    seed()
    drive()
    await reconcileAlternateRouteJob(rowArg())
    const off = vi.mocked(noteRouteFailure).mock.calls.length
    expect(mocks.createKieTask).not.toHaveBeenCalled()

    vi.clearAllMocks()
    seed()
    switchOn()
    drive()
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(vi.mocked(noteRouteFailure).mock.calls.length).toBe(off)
    expect(off).toBe(0)
  })

  it("a delivered task: delivered as before, nothing of the retry's written", async () => {
    service(async () => ({ state: "done", resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.4 }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.finalizeRecoveredMedia).toHaveBeenCalledTimes(1)
    expect(mocks.recordRouteTask).toHaveBeenCalledTimes(1)
    expect(retried()).toBeUndefined()
  })

  it("another environment listed, not this one: as before", async () => {
    settings.retry = { environments: ["production"] }
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ reconcile_last_error: "alternate_route_failed" })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })
})

describe("another environment's routed run is left alone, before anything is written", () => {
  it("its decision signed in another environment: never read, failed, retried or sent — even past every age bound", async () => {
    process.env.RUNTIME_ENV = "production"
    seed()
    process.env.RUNTIME_ENV = ENV
    settings.retry = { environments: [ENV, "production"] }
    job().provider_call_started_at = ago(48 * 60 * 60_000)
    const s = service(async () => ({ state: "failed", message: "upstream crashed" }))
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(s.poll).not.toHaveBeenCalled()
    expect(job()).toEqual(before)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })

  it("its route record written in another environment: the same", async () => {
    switchOn()
    record().env = "production"
    job().provider_call_started_at = ago(48 * 60 * 60_000)
    const s = service(async () => ({ state: "failed", message: "upstream crashed" }))
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(s.poll).not.toHaveBeenCalled()
    expect(job()).toEqual(before)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })

  it("with no route service in this process: the same (never failed at the age bound here)", async () => {
    record().env = "production"
    job().provider_call_started_at = ago(48 * 60 * 60_000)
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(job()).toEqual(before)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
  })
})

describe("exactly one retry, ever", () => {
  it("a later look after the retry finds the row moved: nothing sent again", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    await reconcileAlternateRouteJob(rowArg())
    await reconcileAlternateRouteJob({ ...rowArg(), provider_task_id: "alt:task-9" })
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
  })

  it("a look while its own resend is live: left to that resend", async () => {
    switchOn()
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000001"
    Object.assign(record(), { state: "resubmitting", at: Date.now() })
    const before = structuredClone(job())
    await reconcileAlternateRouteJob(rowArg())
    expect(job()).toEqual(before)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })

  it("the worker took the retry while the recovery read the failed task: the recovery writes and sends nothing", async () => {
    switchOn()
    service(async () => {
      // The worker's retry lands first (lib/alternate-route.ts: back on the pickup kind, its decision written).
      Object.assign(job(), { provider_kind: "pre-task", provider_task_id: null })
      input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), jobId: "j-1", env: ENV, by: "worker", attempt: "w-1", send: 1, reason: "failed" }
      return { state: "failed", message: "upstream crashed" }
    })
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(retried()).toMatchObject({ by: "worker" })
  })

  it("the recovery and a worker deciding at once: one retry, one send", async () => {
    switchOn()
    let workerAnswer: unknown
    service(async () => {
      workerAnswer = (await retryRoutedRunOnDefault({ jobId: "j-1", jobType: "image-to-video", inputData: structuredClone(input()), held: "alt:task-9", kind: "failed", by: { where: "worker" } })).retry
      return { state: "failed", message: "upstream crashed" }
    })
    await reconcileAlternateRouteJob(rowArg())
    expect(workerAnswer).toBe(true)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(retried()).toMatchObject({ by: "worker" })
  })
})

describe("a late result of the route after the retry started", () => {
  it("read done after another process took the retry: dropped with an alert, never delivered or charged; its bill goes on the ledger as the platform's cost", async () => {
    switchOn()
    service(async () => {
      job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000003"
      input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), jobId: "j-1", env: ENV, by: "recovery", attempt: "r-1", send: 1, reason: "expired" }
      return { state: "done", resultUrl: "https://out.example/late.mp4", providerCostUsd: 0.4 }
    })
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
    expect(mocks.recordRouteTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n")).toMatch(/late result is dropped/)
    // Recorded as a dropped result of its send (never as a delivered task, which a settlement reads).
    expect(mocks.recordDroppedRouteResult).toHaveBeenCalledTimes(1)
    expect(mocks.recordDroppedRouteResult).toHaveBeenCalledWith("j-1", 1, "task-9", expect.objectContaining({ providerCostUsd: 0.4 }), "recovery")
  })

  it("delivered when no retry was taken: the delivery takes the send's decision first, so no retry can follow it", async () => {
    switchOn()
    service(async () => ({ state: "done", resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.4 }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.finalizeRecoveredMedia).toHaveBeenCalledTimes(1)
    expect(retried()).toMatchObject({ outcome: "delivered-by-route", by: "recovery", send: 1 })
    expect((await retryRoutedRunOnDefault({ jobId: "j-1", jobType: "image-to-video", inputData: input(), held: "alt:task-9", kind: "failed", by: { where: "worker" } })).retry).toBe("taken")
  })
})

describe("a long render still running when the worker's own time ran out", () => {
  it("a HappyWan edit past the worker's 20 minutes is waited on (attempts not bumped), never failed or retried", async () => {
    seed({ model: "happywan" })
    switchOn()
    job().provider_call_started_at = ago(25 * 60_000)
    service(async () => ({ state: "running" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(job()).toMatchObject({ status: "processing", provider_task_id: "alt:task-9", reconcile_last_error: ROUTED_WAITING_TAG })
    expect(retried()).toBeUndefined()
  })

  it("then its failure is retried like any other", async () => {
    seed({ model: "happywan" })
    switchOn()
    job().provider_call_started_at = ago(31 * 60_000)
    service(async () => ({ state: "failed", message: "upstream crashed" }))
    await reconcileAlternateRouteJob(rowArg())
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(job()).toMatchObject({ provider_task_id: "default-1" })
  })
})

/** A write of the job's decision (the retry's or the delivery's). */
const decisionWrite = (patch: Record<string, unknown>, outcome?: string): boolean => {
  const decided = (patch.input_data as Record<string, unknown> | undefined)?.[ROUTED_RETRY_KEY] as { outcome?: unknown } | undefined
  return decided !== undefined && (outcome === undefined || decided.outcome === outcome)
}
/** Looks at the job `n` times, as the cron does. */
async function looks(n: number) {
  for (let i = 0; i < n; i++) await reconcileAlternateRouteJob({ ...rowArg(), provider_task_id: "alt:task-9" })
}

describe("a send whose delivery was claimed for the route and did not finish, its task then read ended", () => {
  /** The decision an earlier look (or the worker) wrote for the route's delivery of this send, the job never delivered. */
  const claimedDelivery = () => {
    input()[ROUTED_RETRY_KEY] = { outcome: "delivered-by-route", at: Date.now() - 41 * 60_000, jobId: "j-1", env: ENV, by: "worker", attempt: "a-1", send: 1, routeId: "route-1" }
  }
  const ENDS = [
    ["failed", NEUTRAL_FAILURE_DETAIL.failed, async () => ({ state: "failed" as const, message: "upstream crashed", code: "failed" })],
    ["expired", NEUTRAL_FAILURE_DETAIL.expired, async () => ({ state: "expired" as const, message: "result no longer held" })],
  ] as const
  for (const [ended, detail, poll] of ENDS) {
    for (const sw of ["on", "off since the claim"] as const) {
      it(`${ended}, switch ${sw}: failed as before, only while the row still holds the route's task, and refunded exactly once over every later look`, async () => {
        if (sw === "on") switchOn()
        claimedDelivery()
        service(poll)
        await looks(1)
        expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
        expect(mocks.markJobFailed.mock.calls[0]![1]).toEqual({
          error_message: ROUTED_FAILURE_MESSAGE,
          error_detail: detail,
          reconcile_last_error: "alternate_route_failed",
          whileTaskIdIs: "alt:task-9",
        })
        expect(mocks.refund).toHaveBeenCalledTimes(1)
        expect(job().status).toBe("failed")
        await looks(3)
        expect(mocks.refund).toHaveBeenCalledTimes(1)
        expect(mocks.createKieTask).not.toHaveBeenCalled()
        expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
        expect(retried()).toMatchObject({ outcome: "delivered-by-route", attempt: "a-1" })
      })
    }
  }

  it("the row moved off the route's task while it was read (its delivery landed elsewhere): the fail misses, nothing is refunded", async () => {
    switchOn()
    claimedDelivery()
    service(async () => {
      job().provider_task_id = "default-7"
      return { state: "expired" as const, message: "result no longer held" }
    })
    await looks(1)
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ whileTaskIdIs: "alt:task-9" })
    expect(job().status).toBe("processing")
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it("a retry decision is still the retry's: the recovery writes nothing beside it (as before)", async () => {
    switchOn()
    input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), jobId: "j-1", env: ENV, by: "worker", attempt: "w-1", send: 1, reason: "failed" }
    service(async () => ({ state: "failed" as const, message: "upstream crashed", code: "failed" }))
    await looks(3)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.createKieTask).not.toHaveBeenCalled()
  })
})

describe("the route's delivery decision cannot be written (its result read done): left for a later look, up to the age bound", () => {
  const routeDone = () => service(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.4 }))

  it("inside the age bound: nothing delivered, failed, counted or refunded", async () => {
    switchOn()
    routeDone()
    mocks.failWrite = (patch) => decisionWrite(patch, "delivered-by-route")
    await looks(3)
    expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.bump).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(job().status).toBe("processing")
  })

  it("past the age bound: failed and refunded exactly once, with an alert, over every later look", async () => {
    switchOn()
    job().provider_call_started_at = ago(ALTERNATE_ROUTE_UNREAD_LIMIT_MS + 60_000)
    routeDone()
    mocks.failWrite = (patch) => decisionWrite(patch, "delivered-by-route")
    await looks(1)
    expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ error_detail: NEUTRAL_FAILURE_DETAIL.unread, reconcile_last_error: "alternate_route_unread" })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n")).toMatch(/\[ALERT\] job j-1/)
    await looks(3)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeRecoveredMedia).not.toHaveBeenCalled()
  })

  it("the write lands at a later look inside the bound: delivered once, never failed", async () => {
    switchOn()
    routeDone()
    mocks.failWrite = (patch) => decisionWrite(patch, "delivered-by-route")
    await looks(1)
    mocks.failWrite = undefined
    await looks(1)
    expect(mocks.finalizeRecoveredMedia).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(retried()).toMatchObject({ outcome: "delivered-by-route", by: "recovery" })
  })
})

describe("a run the person stopped is never retried: it ends as before, failed and refunded once", () => {
  it("stopped while its task was on the route, the task then failed: nothing sent, no retry written", async () => {
    switchOn()
    job().stop_requested_at = ago(10 * 60_000)
    service(async () => ({ state: "failed" as const, message: "upstream crashed", code: "failed" }))
    await looks(3)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(retried()).toBeUndefined()
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.markJobFailed.mock.calls[0]![1]).toMatchObject({ error_message: ROUTED_FAILURE_MESSAGE, reconcile_last_error: "alternate_route_failed" })
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })

  it("stopped as the retry's decision was being written: the write misses, nothing sent, failed and refunded once", async () => {
    switchOn()
    service(async () => ({ state: "expired" as const, message: "timed out" }))
    mocks.beforeWrite = (patch) => {
      if (decisionWrite(patch, "retried-on-default")) job().stop_requested_at = new Date().toISOString()
    }
    await looks(3)
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(retried()).toBeUndefined()
    expect(job().provider_task_id).toBe("alt:task-9")
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })

  it("not stopped: the same run is retried (the control)", async () => {
    switchOn()
    service(async () => ({ state: "expired" as const, message: "timed out" }))
    await looks(1)
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.refund).not.toHaveBeenCalled()
  })
})
