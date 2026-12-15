import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A user's cancel at every step boundary of the RECOVERY's retry on the
 * default supplier (lib/reconcile/alternate-route.ts), answered by the real
 * cancel (lib/cancel-job.ts `cancelOwnedJob`).
 *
 * The recovery reads the route's failure while the row holds the route's task,
 * then takes the retry with ONE write that puts its resend token on the row in
 * that task's place, and holds the token until the default task moves onto the
 * row. Any task id is a paid call out (the stop rule), so from the failed read
 * on a cancel is refused as in flight and the run goes on: one default send,
 * delivered and charged as any run already at a supplier. A cancel is never
 * accepted here, so none is ever followed by a send; the hold is released at
 * most once, and exactly once when the job ends without a delivery.
 */

const db = vi.hoisted(() => {
  const tables: Record<string, Array<Record<string, unknown>>> = { jobs: [], usage_logs: [] }
  const valueOf = (row: Record<string, unknown>, col: string): unknown =>
    col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], row)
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
    return (row: Record<string, unknown>) => parts.some((p) => {
      const [col, op, ...rest] = p.split(".")
      const arg = rest.join(".")
      if (op === "is" && arg === "null") return (valueOf(row, col!) ?? null) === null
      if (op === "in") return arg.replace(/^\(|\)$/g, "").split(",").includes(String(valueOf(row, col!)))
      throw new Error(`unsupported or-filter ${p}`)
    })
  }
  const builder = (table: string, patch?: Record<string, unknown>) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = []
    const hits = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
    const write = async () => {
      await db.beforeWrite?.(table, patch!)
      const matched = hits()
      for (const r of matched) Object.assign(r, structuredClone(patch))
      return { data: matched.map((r) => ({ id: r.id })), error: null }
    }
    const chain: Record<string, unknown> = {
      neq: (col: string, val: unknown) => (filters.push((r) => { const v = valueOf(r, col); return v !== null && v !== undefined && v !== val }), chain),
      eq: (col: string, val: unknown) => (filters.push((r) => { const v = valueOf(r, col); return v !== null && v !== undefined && v === val }), chain),
      is: (col: string, val: unknown) => (filters.push((r) => (valueOf(r, col) ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(valueOf(r, col))), chain),
      or: (f: string) => (filters.push(orOf(f)), chain),
      order: () => chain,
      limit: () => chain,
      range: () => chain,
      maybeSingle: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: null }),
      single: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: hits()[0] ? null : { message: "not found" } }),
      select: async () => (patch ? write() : { data: hits().map((r) => structuredClone(r)), error: null }),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        (patch ? write().then(() => ({ data: null, error: null })) : Promise.resolve({ data: hits().map((r) => structuredClone(r)), error: null })).then(resolve, reject),
    }
    return chain
  }
  const job = () => tables.jobs![0]!
  const self = {
    tables,
    beforeWrite: undefined as ((table: string, patch: Record<string, unknown>) => Promise<void> | void) | undefined,
    from: vi.fn((table: string) => ({
      select: () => builder(table),
      update: (patch: Record<string, unknown>) => builder(table, patch),
      insert: async () => ({ data: null, error: null }),
      upsert: async () => ({ data: null, error: null }),
    })),
    releaseCalls: [] as string[],
    released: [] as string[],
    /** A reserved hold flips to refunded once (the real refunds' compare-and-set). */
    release(by: string) {
      self.releaseCalls.push(by)
      const log = tables.usage_logs!.find((l) => l.job_id === "j-1")
      if (log?.status !== "reserved") return
      log.status = "refunded"
      self.released.push(by)
    },
    createKieTask: vi.fn(),
    reconcileKieJob: vi.fn(async () => {}),
    /** The failure funnel (lib/job-failure.ts) as it writes: a live row only, and only while it holds `whileTaskIdIs` when given. */
    markJobFailed: vi.fn(async (_jobId: string, fields: Record<string, unknown>) => {
      const r = job()
      if (!["pending", "processing"].includes(r.status as string)) return false
      if (fields.whileTaskIdIs !== undefined && r.provider_task_id !== fields.whileTaskIdIs) return false
      const { whileTaskIdIs: _w, ...rest } = fields
      Object.assign(r, rest, { status: "failed" })
      return true
    }),
  }
  return self
})

vi.mock("../../supabase.js", () => ({ supabase: { from: db.from, rpc: vi.fn(async () => ({ data: null, error: null })) } }))
vi.mock("../../content-check-send.js", async (orig) => ({ ...(await orig<typeof import("../../content-check-send.js")>()), kieRequestMode: async () => "enforce" }))
vi.mock("../../job-failure.js", () => ({ FAILABLE_STATUSES: ["pending", "processing"], markJobFailed: db.markJobFailed }))
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: vi.fn(async () => { db.release("failure"); return 1 }) }))
vi.mock("../bump-attempts.js", () => ({ bumpAttemptsOrExhaust: vi.fn(async () => {}) }))
vi.mock("../kie.js", () => ({ finalizeRecoveredMedia: vi.fn(async () => {}), reconcileKieJob: db.reconcileKieJob }))
vi.mock("../../job-cost-columns.js", () => ({ jobCostColumns: async (cost: number | null) => ({ provider_cost: cost }) }))
vi.mock("../../queue.js", () => ({ videoQueue: { getJob: async () => null, getJobs: async () => [] }, tryRemoveFromQueue: vi.fn(async () => {}) }))
vi.mock("../../concurrency-lanes/columns.js", () => ({ readBullEntry: async () => null }))
vi.mock("../../video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("../../video-route-ledger.js")>()),
  recordRouteTask: vi.fn(async () => true),
  recordRouteTaskOutcome: vi.fn(async () => true),
}))
vi.mock("../../video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
vi.mock("../../app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../../app-settings.js")>()),
  getAppSettings: async () => ({ video_route_policy: { models: {} }, video_route_retry: { environments: ["staging"] } }),
  settingsReadFailed: () => false,
}))
vi.mock("../../../providers/kie/client.js", async (orig) => ({ ...(await orig<typeof import("../../../providers/kie/client.js")>()), createKieTask: db.createKieTask }))
// The cancel's own edges: no lane or conversation to touch here; its hold refund is the one release.
vi.mock("../../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => {}) }))
vi.mock("../../mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => {}) }))
vi.mock("../../llm-side-hold.js", async (orig) => ({ ...(await orig<typeof import("../../llm-side-hold.js")>()), settleSideHoldsAfterFlip: vi.fn(async () => {}) }))
vi.mock("../../../ee/billing/credits.js", async (orig) => ({
  ...(await orig<typeof import("../../../ee/billing/credits.js")>()),
  CreditsService: { refundCredits: vi.fn(async () => db.release("cancel")) },
}))

import { setPluginServices, _resetPluginServicesForTests } from "../../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../../private-plugins/types.js"
import { reconcileAlternateRouteJob } from "../alternate-route.js"
import { ALTERNATE_ROUTE_KEY } from "../../alternate-route-request.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteRequestKey, videoRouteStamp } from "../../video-route-decision.js"
import { cancelOwnedJob, type CancelOwnedJobResult } from "../../cancel-job.js"

const ENV = "staging"
const job = () => db.tables.jobs![0]!
const hold = () => db.tables.usage_logs![0]!
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

/** A routed run its worker left: the route's task held, the default request saved with the claim, the job's one hold reserved. */
function seed() {
  db.tables.jobs!.length = 0
  db.tables.usage_logs!.length = 0
  db.tables.jobs!.push({
    id: "j-1", user_id: "u-1", status: "processing", job_type: "image-to-video",
    provider_kind: "alternate-route", provider_task_id: "alt:task-9", provider_call_started_at: ago(40 * 60_000), video_send_started_at: null,
    reconcile_attempts: 2, reconcile_last_error: null,
    input_data: {
      provider: "seedance-2-5", type: "image-to-video",
      [VIDEO_ROUTE_STAMP_KEY]: videoRouteStamp("j-1", { route: "alternate", routeId: "route-1", service: "image-to-video" }, {
        model: "seedance-2-5", priceId: "seedance-2-5:8s:720p", requestKey: videoRouteRequestKey({ provider: "seedance-2-5" }),
        quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform",
      }),
      [ALTERNATE_ROUTE_KEY]: {
        state: "running", at: Date.now() - 40 * 60_000, routeId: "route-1", taskRef: "task-9", routed: true, send: 1, env: ENV,
        fallback: { taskModel: "vendor/seedance", modelKey: "seedance-2-5", body: { prompt: "A cat walks", aspect_ratio: "16:9", duration: 8, resolution: "720p", generate_audio: true } },
      },
    },
  })
  db.tables.usage_logs!.push({ id: "log-1", job_id: "j-1", action: "seedance-2-5:8s:720p", status: "reserved" })
}
const rowArg = () => ({ id: "j-1", provider_task_id: job().provider_task_id as string, reconcile_attempts: 2, job_type: "image-to-video", input_data: job().input_data as Record<string, unknown> })

type Step =
  | "before the failed read"
  | "between the read and the decision write (the resend token)"
  | "between the token write and the default send"
  | "after the send"
  | "after the default run fails (its send refused)"
  | "between the token write and the default send, which then fails"
  | "after the send, and the default task then fails"
interface Row {
  readonly step: Step
  readonly answer: CancelOwnedJobResult["kind"]
  readonly sends: number
  readonly released: number
  readonly ends: "running on the default supplier" | "failed"
}
const TABLE: readonly Row[] = [
  { step: "before the failed read", answer: "in_flight", sends: 1, released: 0, ends: "running on the default supplier" },
  { step: "between the read and the decision write (the resend token)", answer: "in_flight", sends: 1, released: 0, ends: "running on the default supplier" },
  { step: "between the token write and the default send", answer: "in_flight", sends: 1, released: 0, ends: "running on the default supplier" },
  { step: "after the send", answer: "in_flight", sends: 1, released: 0, ends: "running on the default supplier" },
  { step: "after the default run fails (its send refused)", answer: "invalid_status", sends: 1, released: 1, ends: "failed" },
  { step: "between the token write and the default send, which then fails", answer: "in_flight", sends: 1, released: 1, ends: "failed" },
  { step: "after the send, and the default task then fails", answer: "invalid_status", sends: 1, released: 1, ends: "failed" },
]

let savedEnv: string | undefined
beforeEach(() => {
  vi.clearAllMocks()
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  _resetPluginServicesForTests()
  db.beforeWrite = undefined
  db.releaseCalls.length = 0
  db.released.length = 0
  seed()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  _resetPluginServicesForTests()
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
})

describe("a user's cancel at each step of the recovery's retry", () => {
  it.each(TABLE)("$step → $answer, $sends default send(s), hold released $released time(s), the job $ends", async (row) => {
    const answers: Array<CancelOwnedJobResult["kind"]> = []
    let cancelling = false
    const cancel = async () => {
      cancelling = true
      try {
        answers.push((await cancelOwnedJob("j-1", "u-1")).kind)
      } finally {
        cancelling = false
      }
    }
    setPluginServices({
      alternateRoutes: {
        accepts: () => ({ routeId: "route-1" }),
        start: vi.fn(),
        poll: async () => {
          if (row.step === "before the failed read") await cancel()
          return { state: "failed" as const, message: "upstream crashed", code: "failed" }
        },
      } as unknown as PluginAlternateRoutesService,
    })
    db.beforeWrite = async (table, patch) => {
      if (cancelling || table !== "jobs") return
      if (row.step === "between the read and the decision write (the resend token)" && String(patch.provider_task_id ?? "").startsWith("alt:resending:")) await cancel()
    }
    db.createKieTask.mockImplementation(async () => {
      const midSend = row.step === "between the token write and the default send" || row.step === "between the token write and the default send, which then fails"
      if (midSend) {
        // The token holds the row: the cancel is refused, whatever moment of the send it lands in.
        expect(job().provider_task_id).toMatch(/^alt:resending:/)
        await cancel()
      }
      if (row.step === "after the default run fails (its send refused)" || row.step === "between the token write and the default send, which then fails") throw new Error("createTask failed: 500")
      return { taskId: "default-1" }
    })
    // The default supplier's own recovery reads the moved task (lib/reconcile/kie.ts); one that fails it
    // fails the job through the same funnel and releases its hold only when that write flipped it.
    db.reconcileKieJob.mockImplementation(async () => {
      if (row.step !== "after the send, and the default task then fails") return
      if (await db.markJobFailed("j-1", { error_message: "failed", reconcile_last_error: "upstream_failed" })) db.release("failure")
    })

    await reconcileAlternateRouteJob(rowArg(), row.step === "after the send, and the default task then fails" ? { pollToEnd: true } : undefined)
    if (row.step === "after the send" || row.step === "after the default run fails (its send refused)" || row.step === "after the send, and the default task then fails") await cancel()

    expect(answers).toEqual([row.answer])
    expect(db.createKieTask).toHaveBeenCalledTimes(row.sends)
    expect(db.released).toHaveLength(row.released)
    // No release asked for that does not land: the hold is released by one writer, once.
    expect(db.releaseCalls).toEqual(db.released)
    if (row.ends === "failed") {
      expect(job().status).toBe("failed")
      expect(hold().status).toBe("refunded")
    } else {
      // On the default supplier's kind with its task, held for the completion's charge.
      expect(job()).toMatchObject({ status: "processing", provider_kind: expect.not.stringMatching(/^alternate-route$/), provider_task_id: "default-1" })
      expect(hold().status).toBe("reserved")
    }
  })
})
