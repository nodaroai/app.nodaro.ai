import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The retry on the default supplier, in the WORKER (lib/alternate-route.ts):
 * a routed run charged at the platform's price that the route accepted and then
 * ended with no result, for a reason of the route's, is sent once on the default
 * supplier — the default request saved with its claim, under the same job and
 * hold — where the environment's switch (`video_route_retry`) lists the run's
 * own environment. Everything else, and everything with the switch off, ends as
 * it always did (`alternate-route-routed.test.ts` holds that behaviour).
 */

/** Job rows in memory: every read and write goes through the filters it was given. */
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
        const matched = hits()
        for (const r of matched) Object.assign(r, structuredClone(patch))
        return { data: matched.map((r) => ({ id: r.id })), error: null }
      },
    }
    return chain
  }
  return {
    rows,
    failWrite: undefined as ((patch: Record<string, unknown>) => boolean) | undefined,
    from: vi.fn(() => ({ select: () => builder(), update: (patch: Record<string, unknown>) => builder(patch) })),
  }
})

vi.mock("../supabase.js", () => ({ supabase: { from: mocks.from } }))
vi.mock("../job-cost-columns.js", () => ({ jobCostColumns: async (cost: number | null) => ({ provider_cost: cost }) }))
const contentCheck = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock("../content-check-send.js", async (orig) => ({
  ...(await orig<typeof import("../content-check-send.js")>()),
  checkSupplierSend: contentCheck.send,
  checkSupplierSendOutcome: async (...args: unknown[]) => ({ request: await (contentCheck.send as (...a: unknown[]) => Promise<unknown>)(...args), checked: true, mode: "enforce" }),
}))
vi.mock("../content-check-replaced.js", () => ({
  answeredTextsMayExist: async () => false,
  jobRequestTextReplaced: async () => false,
  jobsWithWordsWithheld: async () => new Set<string>(),
}))
/** The kept settings: the routing policy, the retry switch and the task-type switch. */
const settings = vi.hoisted(() => ({ retry: undefined as unknown, taskTypes: undefined as unknown }))
vi.mock("../app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../app-settings.js")>()),
  getAppSettings: async () => ({ video_route_policy: { models: {} }, video_route_retry: settings.retry, video_route_task_types: settings.taskTypes }),
  settingsReadFailed: () => false,
}))
/** The edit switch's question, counted: a run whose task type the route always takes never asks it. */
const taskTypeAsked = vi.hoisted(() => ({ calls: [] as Array<[string, string | undefined]> }))
vi.mock("../video-route-task-types.js", async (orig) => {
  const real = await orig<typeof import("../video-route-task-types.js")>()
  return {
    ...real,
    videoRouteTakesTaskTypeHere: async (model: string, taskType: string | undefined) => {
      taskTypeAsked.calls.push([model, taskType])
      return real.videoRouteTakesTaskTypeHere(model, taskType)
    },
  }
})
vi.mock("../config.js", async (orig) => ({ ...(await orig<typeof import("../config.js")>()), hasCredits: () => true }))
vi.mock("../video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
vi.mock("../ref-video-probe.js", () => ({ probeRefVideoDurations: async ({ referenceVideoUrls }: { referenceVideoUrls: string[] }) => referenceVideoUrls.map(() => 6) }))
// The send mark (lib/video-send-start.ts) runs for real: its database has the column.
vi.mock("../video-route-schema.js", () => ({ videoRouteSchemaReady: async () => true }))
vi.mock("../job-cancellation.js", async (orig) => ({ ...(await orig<typeof import("../job-cancellation.js")>()), getJobId: () => undefined, throwIfJobCancelled: async () => {} }))
const ledger = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
vi.mock("../video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("../video-route-ledger.js")>()),
  recordRouteStart: vi.fn(async (jobId: string, send: number) => {
    if (ledger.rows.some((r) => r.job_id === jobId && r.kind === "start" && r.send === send)) return "exists"
    ledger.rows.push({ job_id: jobId, kind: "start", send })
    return "recorded"
  }),
  recordRouteStartRef: vi.fn(async () => {}),
  withdrawRouteStart: vi.fn(async (jobId: string, send: number) => {
    const i = ledger.rows.findIndex((r) => r.job_id === jobId && r.kind === "start" && r.send === send)
    if (i >= 0) ledger.rows.splice(i, 1)
    return true
  }),
  recordRouteTaskOutcome: vi.fn(async () => true),
  recordRouteTask: vi.fn(async () => true),
  recordDroppedRouteResult: vi.fn(async () => true),
  readRouteLedger: vi.fn(async () => ({ starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined })),
}))

import { setPluginServices, _resetPluginServicesForTests } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import {
  ALTERNATE_ROUTE_BUDGET_MS,
  AlternateRoutePendingError,
  ROUTED_FAILURE_MESSAGE,
  ROUTED_RETRY_KEY,
  _setRouteBusyBackoffForTests,
  retryRoutedRunOnDefault,
  routedRetryOf,
  takeAlternateRoute,
} from "../alternate-route.js"
import { ROUTED_BUSY_MESSAGE } from "../routed-busy.js"
import { ALTERNATE_ROUTE_KEY } from "../alternate-route-request.js"
import { RoutedContentRefusalError } from "../routed-content-refusal.js"
import { noteRouteFailure } from "../video-route-failures.js"
import { readRouteLedger, recordDroppedRouteResult, recordRouteTask } from "../video-route-ledger.js"
import { VIDEO_ROUTE_STAMP_KEY, stampSettlesOnRoute, videoRouteRequestKey, videoRouteStamp } from "../video-route-decision.js"
import { ContentCheckBlockedError } from "../content-check-send.js"
import { JobCancelledError } from "../job-cancellation.js"
import { markVideoSendStarted } from "../video-send-start.js"
import { finishesWhenStopped, withUnsentFilters } from "../stop-rule.js"
import { isReconcileRecoverable } from "../reconcile/types.js"
import { supabase } from "../supabase.js"

const ENV = "staging"
const SEEDANCE_BODY = Object.freeze({ prompt: "A cat walks", aspect_ratio: "16:9", duration: 8, resolution: "720p", generate_audio: true, web_search: false })
const CLIP = "https://media.example/jobs/j-1/source.mp4"
/** A HappyWan edit as its lane prepares it (the default request), and its routed form. */
const HAPPYWAN_BODY = Object.freeze({ prompt: "Change the jacket in @video_1", aspect_ratio: "adaptive", duration: -1, resolution: "720p", reference_video_urls: [CLIP], reference_task_type: "edit", generate_audio: true })
const happywanRouted = async () => {
  const { reference_task_type: taskType, ...rest } = HAPPYWAN_BODY
  return { ...rest, omni_reference_task_type: taskType }
}

type Model = "seedance-2-5" | "happywan"
const runOf = (model: Model = "seedance-2-5", jobType: "image-to-video" | "text-to-video" = model === "happywan" ? "text-to-video" : "image-to-video") => ({
  provider: model,
  taskModel: model === "happywan" ? "vendor/happywan" : "vendor/seedance",
  body: model === "happywan" ? HAPPYWAN_BODY : SEEDANCE_BODY,
  ...(model === "happywan" ? { routedBody: happywanRouted } : {}),
  reconcileOpts: { routeJob: { jobId: "j-1", jobType } },
})
/** How a run is charged: at the platform's price (the retry's runs), or at the route's own. */
type Priced = "platform" | "route"
const stampOf = (model: Model = "seedance-2-5", priced: Priced = "platform") => videoRouteStamp("j-1", { route: "alternate", routeId: "route-1", service: model === "happywan" ? "text-to-video" : "image-to-video" }, {
  model, priceId: `${model}:8s:720p`, requestKey: videoRouteRequestKey({ provider: model }), quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k",
  ...(priced === "platform" ? { priceMode: "platform" as const } : {}),
})
const job = () => mocks.rows["j-1"]!
const input = () => job().input_data as Record<string, unknown>
const record = () => input()[ALTERNATE_ROUTE_KEY] as Record<string, unknown> | undefined
const retried = () => input()[ROUTED_RETRY_KEY] as Record<string, unknown> | undefined

function service(over: Partial<PluginAlternateRoutesService> = {}) {
  const s = {
    accepts: vi.fn(() => ({ routeId: "route-1" })),
    start: vi.fn(async () => ({ taskRef: "task-9" })),
    poll: vi.fn(async () => ({ state: "failed" as const, message: "upstream crashed", code: "failed" })),
    prices: () => [],
    ...over,
  }
  setPluginServices({ alternateRoutes: s as PluginAlternateRoutesService })
  return s as typeof s & { start: ReturnType<typeof vi.fn>; poll: ReturnType<typeof vi.fn> }
}
const refused = () => Object.assign(new Error("no"), { created: "none" })
const unanswered = () => Object.assign(new Error("socket hang up"), { created: "unknown" })
const switchOn = () => { settings.retry = { environments: [ENV] } }
/** The edit switch for HappyWan, listing this environment (the route takes an edit here). */
const editsOnRoute = () => { settings.taskTypes = { happywan: { edit: { environments: [ENV] } } } }

function seed(model: Model = "seedance-2-5", priced: Priced = "platform") {
  mocks.rows["j-1"] = {
    id: "j-1", status: "processing", parent_job_id: null, user_id: "u-1",
    provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, video_send_started_at: null,
    input_data: { provider: model, [VIDEO_ROUTE_STAMP_KEY]: stampOf(model, priced) },
  }
}

/** The failure kinds a retry follows, each driven through the route's own answers. */
const KINDS: Array<[string, string, () => Partial<PluginAlternateRoutesService>]> = [
  ["the start refused twice", "start-refused", () => ({ start: vi.fn(async () => { throw refused() }) })],
  ["the start unanswered", "start-unanswered", () => ({ start: vi.fn(async () => { throw unanswered() }) })],
  ["a start that gave no task reference", "start-unanswered", () => ({ start: vi.fn(async () => ({})) })],
  ["the task failed", "failed", () => ({})],
  ["the task expired", "expired", () => ({ poll: vi.fn(async () => ({ state: "expired" as const, message: "timed out" })) })],
  ["the model busy after its tries", "busy", () => ({ poll: vi.fn(async () => ({ state: "failed" as const, message: "at capacity", code: "busy" })) })],
]

let savedEnv: string | undefined
beforeEach(() => {
  vi.clearAllMocks()
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  contentCheck.send.mockReset()
  contentCheck.send.mockImplementation(async (_s: string, req: Record<string, unknown>) => req)
  _resetPluginServicesForTests()
  _setRouteBusyBackoffForTests([0, 0])
  ledger.rows.length = 0
  vi.mocked(readRouteLedger).mockResolvedValue({ starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined } as never)
  taskTypeAsked.calls.length = 0
  for (const k of Object.keys(mocks.rows)) delete mocks.rows[k]
  seed()
  mocks.failWrite = undefined
  settings.retry = undefined
  settings.taskTypes = undefined
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  _resetPluginServicesForTests()
  _setRouteBusyBackoffForTests(null)
  vi.useRealTimers()
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
})

async function failure(p: Promise<unknown>): Promise<Error> {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(Error)
  return err as Error
}

describe("the default request is saved with a platform-priced routed run's claim", () => {
  it("saved on the claim, the running record and the retry, as the lane prepared it", async () => {
    let claimed: Record<string, unknown> | undefined
    service({ start: vi.fn(async () => { claimed = structuredClone(record()); return { taskRef: "task-9" } }), poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    await takeAlternateRoute(runOf())
    expect(claimed).toMatchObject({ state: "claimed", routed: true, fallback: { taskModel: "vendor/seedance", modelKey: "seedance-2-5", body: SEEDANCE_BODY } })
    expect(record()).toMatchObject({ state: "running", routed: true, fallback: { body: SEEDANCE_BODY } })
  })

  it("a run charged at the route's own price saves none (it is never sent on the default supplier)", async () => {
    seed("seedance-2-5", "route")
    service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    await takeAlternateRoute(runOf())
    expect(record()?.fallback).toBeUndefined()
  })

  it("a routed request whose texts differ from the default request's saves none (the check answered other texts)", async () => {
    const run = { ...runOf(), routedBody: async () => ({ ...SEEDANCE_BODY, prompt: "A cat walks\n\n@image_1 is the opening frame." }) }
    service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    await takeAlternateRoute(run)
    expect(record()?.fallback).toBeUndefined()
  })

  it("texts the check answered go with it, and the retry sends that body (never the job's own texts)", async () => {
    switchOn()
    contentCheck.send.mockImplementation(async (_s: string, req: Record<string, unknown>) => ({ ...req, prompt: "A kitten walks" }))
    service()
    const answer = await takeAlternateRoute(runOf())
    expect(answer).toEqual({ defaultBody: { ...SEEDANCE_BODY, prompt: "A kitten walks" } })
    expect(record()?.fallback).toMatchObject({ answered: true, askedTexts: { prompt: "A cat walks" }, body: { prompt: "A kitten walks" } })
  })
})

describe("switch on: each failure kind the route owns is sent once on the default supplier", () => {
  it.each(KINDS)("%s → the default request, once; same job, its hold kept; recorded as retried", async (_label, kind, over) => {
    switchOn()
    const s = service(over())
    const answer = await takeAlternateRoute(runOf())
    // Nothing answered by the check: the lane sends its own prepared request — the one saved with the claim.
    expect(answer).toBeNull()
    expect(record()?.fallback).toMatchObject({ body: SEEDANCE_BODY })
    // Back on the pickup sentinel, so the lane's default send (gate, send mark, task id) takes it from here.
    expect(job()).toMatchObject({ id: "j-1", status: "processing", provider_kind: "pre-task", provider_task_id: null, provider_cost: null })
    expect(typeof job().provider_call_started_at).toBe("string")
    expect(record()).toMatchObject({ state: "fell-back", routed: true, reason: kind, routeId: "route-1" })
    expect(retried()).toMatchObject({ outcome: "retried-on-default", reason: kind, by: "worker", routeId: "route-1", env: ENV })
    // The route is never asked again by this run.
    const starts = s.start.mock.calls.length
    expect(starts).toBe(kind === "start-refused" ? 2 : kind === "busy" ? 3 : 1)
    // Counted in the route's health exactly as a failure that is not retried.
    expect(noteRouteFailure).toHaveBeenCalledTimes(1)
    expect(noteRouteFailure).toHaveBeenCalledWith("seedance-2-5")
  })

  it("charged as a default-supplier run: the stamp is the one admission signed, priced at the platform's price", async () => {
    switchOn()
    const before = structuredClone(input()[VIDEO_ROUTE_STAMP_KEY])
    service()
    await takeAlternateRoute(runOf())
    expect(input()[VIDEO_ROUTE_STAMP_KEY]).toEqual(before)
    // The settlement's own question (workers/shared.ts, ee/routes/credits.ts): not settled on the route.
    expect(stampSettlesOnRoute(input()[VIDEO_ROUTE_STAMP_KEY], "j-1")).toBe(false)
  })

  it("a HappyWan edit (the route takes edits here) is retried the same way, its own default request saved", async () => {
    switchOn()
    editsOnRoute()
    seed("happywan")
    const s = service()
    expect(await takeAlternateRoute(runOf("happywan"))).toBeNull()
    expect(s.start.mock.calls[0]![1]).toMatchObject({ model: "happywan", referenceTaskType: "edit" })
    expect(record()?.fallback).toMatchObject({ taskModel: "vendor/happywan", modelKey: "happywan", body: HAPPYWAN_BODY })
    expect(job()).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
    expect(retried()).toMatchObject({ outcome: "retried-on-default", reason: "failed" })
    expect(stampSettlesOnRoute(input()[VIDEO_ROUTE_STAMP_KEY], "j-1")).toBe(false)
  })
})

describe("never retried, switch on", () => {
  it("another environment's run: left for its own environment before anything is started, sent or written (as before)", async () => {
    switchOn()
    process.env.RUNTIME_ENV = "production"
    const foreign = stampOf()
    process.env.RUNTIME_ENV = ENV
    ;(job().input_data as Record<string, unknown>)[VIDEO_ROUTE_STAMP_KEY] = foreign
    const s = service()
    const before = structuredClone(job())
    expect(await failure(takeAlternateRoute(runOf()))).toBeInstanceOf(AlternateRoutePendingError)
    expect(s.start).not.toHaveBeenCalled()
    expect(job()).toEqual(before)
    expect(retried()).toBeUndefined()
  })

  it("the route refused the content: the content refusal, as before", async () => {
    switchOn()
    service({ poll: vi.fn(async () => ({ state: "failed" as const, message: "copyright_violation: nope", code: "content_refused" })) })
    expect(await failure(takeAlternateRoute(runOf()))).toBeInstanceOf(RoutedContentRefusalError)
    expect(retried()).toBeUndefined()
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
  })

  it("the content check blocked it: never claimed, never sent anywhere", async () => {
    switchOn()
    contentCheck.send.mockRejectedValue(new ContentCheckBlockedError("Not allowed here."))
    const s = service()
    await failure(takeAlternateRoute(runOf()))
    expect(s.start).not.toHaveBeenCalled()
    expect(retried()).toBeUndefined()
    expect(job()).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
  })

  it("a request the route cannot carry (invalid for it) steps aside before any claim, exactly as with the switch off", async () => {
    const run = { ...runOf(), body: { ...SEEDANCE_BODY, some_unknown_lever: 1 } }
    const s = service()
    const untouched = structuredClone(job())
    const off = await takeAlternateRoute(run)
    expect(job()).toEqual(untouched)
    switchOn()
    const on = await takeAlternateRoute(run)
    expect(on).toEqual(off)
    expect(on).toBeNull()
    expect(job()).toEqual(untouched)
    expect(s.start).not.toHaveBeenCalled()
    expect(retried()).toBeUndefined()
  })

  it("a run charged at the route's own price: failed and refunded as before", async () => {
    switchOn()
    seed("seedance-2-5", "route")
    service()
    const err = await failure(takeAlternateRoute(runOf()))
    expect(err.message).toBe(ROUTED_FAILURE_MESSAGE)
    expect(retried()).toBeUndefined()
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
  })

  it("another environment listed, not this one: as before", async () => {
    settings.retry = { environments: ["production"] }
    service()
    expect((await failure(takeAlternateRoute(runOf()))).message).toBe(ROUTED_FAILURE_MESSAGE)
    expect(retried()).toBeUndefined()
  })

  it("a cancel that ended the job before the retry was recorded: nothing is sent, nothing written by the retry", async () => {
    switchOn()
    service({ poll: vi.fn(async () => { job().status = "cancelled"; return { state: "failed" as const, message: "x" } }) })
    const err = await failure(takeAlternateRoute(runOf()))
    expect(err.message).toBe(ROUTED_FAILURE_MESSAGE)
    expect(retried()).toBeUndefined()
    expect(job()).toMatchObject({ status: "cancelled", provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
  })
})

describe("Review Focus 4: a cancel between the failure and the resend", () => {
  /** The single-job cancel's flip (lib/cancel-job.ts): live statuses, and only while nothing went out (the stop rule's filters). */
  async function cancelLikeTheRoute(): Promise<boolean> {
    const flip = withUnsentFilters(supabase.from("jobs").update({ status: "cancelled" }).eq("id", "j-1").in("status", ["pending", "queued", "processing"]), true)
    const { data } = await flip.select("id")
    return Array.isArray(data) && data.length > 0
  }

  it("while the route still holds the task: the stop rule answers in flight, nothing is flipped or released", async () => {
    switchOn()
    let heldWhenFailed: Record<string, unknown> | undefined
    service({ poll: vi.fn(async () => { heldWhenFailed = structuredClone(job()); return { state: "failed" as const, message: "x" } }) })
    await takeAlternateRoute(runOf())
    expect(finishesWhenStopped(heldWhenFailed as never)).toBe(true)
  })

  it("after the retry is recorded and before the default send: the cancel flips once, the send mark refuses, nothing is sent", async () => {
    switchOn()
    service()
    expect(await takeAlternateRoute(runOf())).toBeNull()
    // The row the lane's default send starts from: nothing out yet, so a cancel can still take it.
    expect(finishesWhenStopped(job() as never)).toBe(false)
    let released = 0
    if (await cancelLikeTheRoute()) released++
    // The lane's default send marks itself started first (providers/kie/video.ts `defaultRouteSendOpts`): refused.
    await expect(markVideoSendStarted("j-1")).rejects.toBeInstanceOf(JobCancelledError)
    // A second cancel finds the row cancelled: never a second release.
    if (await cancelLikeTheRoute()) released++
    expect(released).toBe(1)
    expect(job()).toMatchObject({ status: "cancelled", video_send_started_at: null, provider_task_id: null })
  })

  it("after the default send is marked: the cancel answers in flight (it finishes and is charged), never released", async () => {
    switchOn()
    service()
    await takeAlternateRoute(runOf())
    await markVideoSendStarted("j-1")
    expect(await cancelLikeTheRoute()).toBe(false)
    expect(job().status).toBe("processing")
  })
})

describe("switch off (no row: every environment today): every case ends exactly as before", () => {
  const OFF: Array<[string, string | undefined, () => Partial<PluginAlternateRoutesService>, string]> = [
    ["the start refused twice", undefined, KINDS[0]![2], ROUTED_FAILURE_MESSAGE],
    ["the start unanswered", "start-unanswered", KINDS[1]![2], ROUTED_FAILURE_MESSAGE],
    ["a start that gave no task reference", undefined, KINDS[2]![2], ROUTED_FAILURE_MESSAGE],
    ["the task failed", undefined, KINDS[3]![2], ROUTED_FAILURE_MESSAGE],
    ["the task expired", undefined, KINDS[4]![2], ROUTED_FAILURE_MESSAGE],
    ["the model busy after its tries", "busy", KINDS[5]![2], ROUTED_BUSY_MESSAGE],
  ]
  it.each(OFF)("%s: the same final error, the route's task kept on the row, no retry written", async (_label, reason, over, message) => {
    // The behaviour before the retry existed is the one a run charged at the route's own price still has:
    // the same run with that stamp gives the reference outcome.
    seed("seedance-2-5", "route")
    const ref = service(over())
    const reference = await failure(takeAlternateRoute(runOf()))
    const referenceSent = ref.start.mock.calls.map((c) => c[1])
    const referenceRow = structuredClone(job())
    const referenceStarts = ledger.rows.length

    seed()
    ledger.rows.length = 0
    const s = service(over())
    const err = await failure(takeAlternateRoute(runOf()))
    expect(err.message).toBe(message)
    expect(err.message).toBe(reference.message)
    expect((err as { deterministic?: unknown }).deterministic).toBe(true)
    expect((err as { routedFailure?: unknown }).routedFailure).toBe(true)
    expect(retried()).toBeUndefined()
    const { [VIDEO_ROUTE_STAMP_KEY]: _s1, [ALTERNATE_ROUTE_KEY]: rec, ...restOn } = input()
    const { [VIDEO_ROUTE_STAMP_KEY]: _s2, [ALTERNATE_ROUTE_KEY]: recRef, ...restRef } = referenceRow.input_data as Record<string, unknown>
    expect(restOn).toEqual(restRef)
    // The record only gains the saved default request; its state and reason are the reference's.
    const { fallback, at: _a1, ...recordOn } = rec as Record<string, unknown>
    const { at: _a2, ...recordRef } = recRef as Record<string, unknown>
    expect(recordOn).toEqual(recordRef)
    expect(fallback).toMatchObject({ body: SEEDANCE_BODY })
    expect(job().provider_kind).toBe(referenceRow.provider_kind)
    expect(job().provider_task_id).toBe(referenceRow.provider_task_id)
    expect(ledger.rows.length).toBe(referenceStarts)
    if (reason) expect(record()?.reason).toBe(reason)
    // What is sent does not change: one check of the routed request, the route started the same way.
    expect(contentCheck.send).toHaveBeenCalledTimes(2)
    expect(s.start.mock.calls.map((c) => c[1])).toEqual(referenceSent)
  })

  it("a delivered run: the same result, no write of the retry's", async () => {
    service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.4 })) })
    const result = await takeAlternateRoute(runOf())
    expect(result).toMatchObject({ url: "https://out.example/v.mp4", routedVia: "route-1" })
    expect(retried()).toBeUndefined()
  })
})

describe("exactly one retry, ever", () => {
  it("a re-pick of a retried job never goes to the route again: it sends the default request", async () => {
    switchOn()
    const s = service()
    await takeAlternateRoute(runOf())
    const starts = s.start.mock.calls.length
    expect(await takeAlternateRoute(runOf())).toBeNull()
    expect(s.start).toHaveBeenCalledTimes(starts)
    expect(retried()).toMatchObject({ outcome: "retried-on-default", by: "worker" })
  })

  it("a re-pick while the recovery's resend holds the job leaves it to the recovery (never a second send)", async () => {
    switchOn()
    const s = service()
    job().provider_kind = "alternate-route"
    job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000001"
    input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), reason: "failed", by: "recovery", send: 1, env: ENV, jobId: "j-1" }
    expect(await failure(takeAlternateRoute(runOf()))).toBeInstanceOf(AlternateRoutePendingError)
    expect(s.start).not.toHaveBeenCalled()
  })

  it("two processes deciding the same failed send: one retry is recorded, the other finds the row taken", async () => {
    switchOn()
    job().provider_kind = "alternate-route"
    job().provider_task_id = "alt:task-9"
    input()[ALTERNATE_ROUTE_KEY] = { state: "running", at: Date.now(), routeId: "route-1", taskRef: "task-9", routed: true, send: 1, env: ENV, fallback: { taskModel: "vendor/seedance", modelKey: "seedance-2-5", body: SEEDANCE_BODY } }
    const read = structuredClone(input())
    const args = { jobId: "j-1", jobType: "image-to-video", inputData: read, held: "alt:task-9", kind: "failed" as const, taskRef: "task-9" }
    const [a, b] = await Promise.all([
      retryRoutedRunOnDefault({ ...args, by: { where: "worker" } }),
      retryRoutedRunOnDefault({ ...args, by: { where: "recovery", token: "alt:resending:00000000-0000-4000-8000-000000000002" } }),
    ])
    expect([a.retry, b.retry].filter((r) => r === true)).toHaveLength(1)
    expect([a.retry, b.retry].filter((r) => r === "taken")).toHaveLength(1)
    // And never again: the same held task, a third time.
    expect((await retryRoutedRunOnDefault({ ...args, by: { where: "worker" } })).retry).toBe("taken")
    expect(routedRetryOf(input(), "j-1")).toMatchObject({ outcome: "retried-on-default" })
  })

  describe("a later send of the job (its lane could not finish what the route delivered)", () => {
    /** Send 1 delivered by the route (its decision written), its task on the ledger; the lane now asks for send 2. */
    function afterDeliveredSend() {
      job().provider_kind = "alternate-route"
      job().provider_task_id = "alt:task-1"
      input()[ALTERNATE_ROUTE_KEY] = { state: "running", at: Date.now(), routeId: "route-1", taskRef: "task-1", routed: true, send: 1, env: ENV, fallback: { taskModel: "vendor/seedance", modelKey: "seedance-2-5", body: SEEDANCE_BODY } }
      input()[ROUTED_RETRY_KEY] = { outcome: "delivered-by-route", at: Date.now(), by: "worker", send: 1, env: ENV, jobId: "j-1", attempt: "a-send-1", routeId: "route-1" }
      vi.mocked(readRouteLedger).mockResolvedValue({ starts: [], tasks: [{ send: 1 }], segments: [], addonsBase: undefined, settle: undefined } as never)
    }
    const second = () => ({ ...runOf(), reconcileOpts: { routeJob: { jobId: "j-1", jobType: "image-to-video" as const, send: 2 } } })

    it("its own failure is still retried once: the earlier send's delivery is replaced, never read as this send's", async () => {
      switchOn()
      afterDeliveredSend()
      const s = service()
      expect(await takeAlternateRoute(second())).toBeNull()
      expect(s.start).toHaveBeenCalledTimes(1)
      expect(retried()).toMatchObject({ outcome: "retried-on-default", send: 2, reason: "failed" })
      expect(job()).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
    })

    it("its own delivery replaces the earlier send's, and no retry follows it", async () => {
      switchOn()
      afterDeliveredSend()
      service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/plain.mp4" })) })
      expect(await takeAlternateRoute(second())).toMatchObject({ url: "https://out.example/plain.mp4" })
      expect(retried()).toMatchObject({ outcome: "delivered-by-route", send: 2 })
      expect((await retryRoutedRunOnDefault({ jobId: "j-1", jobType: "image-to-video", inputData: input(), held: "alt:task-9", kind: "failed", by: { where: "worker" } })).retry).toBe("taken")
    })

    it("two processes deciding send 2 at once: one retry; the earlier delivery is replaced exactly once", async () => {
      switchOn()
      afterDeliveredSend()
      job().provider_task_id = "alt:task-2"
      input()[ALTERNATE_ROUTE_KEY] = { ...(record() as object), taskRef: "task-2", send: 2 }
      const args = { jobId: "j-1", jobType: "image-to-video", inputData: structuredClone(input()), held: "alt:task-2", kind: "expired" as const }
      const answers = await Promise.all([
        retryRoutedRunOnDefault({ ...args, by: { where: "worker" } }),
        retryRoutedRunOnDefault({ ...args, by: { where: "recovery", token: "alt:resending:00000000-0000-4000-8000-000000000004" } }),
      ])
      expect(answers.map((a) => a.retry).sort()).toEqual([true, "taken"].sort())
      expect(retried()).toMatchObject({ outcome: "retried-on-default", send: 2 })
    })
  })

  it("a marker copied onto another job's input does not count as that job's", () => {
    expect(routedRetryOf({ [ROUTED_RETRY_KEY]: { outcome: "retried-on-default", at: 1, reason: "failed", by: "worker", send: 1, env: ENV, jobId: "j-other" } }, "j-1")).toBeUndefined()
  })
})

describe("a late result of the route after the retry started", () => {
  it("the worker reading the route's task done after another process took the retry: dropped, never delivered or charged; its bill goes on the ledger as the platform's cost, and the alert stays", async () => {
    switchOn()
    const errorSpy = vi.mocked(console.error)
    service({
      poll: vi.fn(async () => {
        // Another process (a recovery) took the job's retry while this read was out.
        job().provider_task_id = "alt:resending:00000000-0000-4000-8000-000000000003"
        input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), reason: "expired", by: "recovery", send: 1, env: ENV, jobId: "j-1" }
        return { state: "done" as const, resultUrl: "https://out.example/late.mp4", providerCostUsd: 0.4 }
      }),
    })
    const err = await failure(takeAlternateRoute(runOf()))
    expect(err).toBeInstanceOf(AlternateRoutePendingError)
    expect(errorSpy.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/late result.*dropped/i)
    expect(job().provider_task_id).toBe("alt:resending:00000000-0000-4000-8000-000000000003")
    // Recorded as a dropped result of its send (never as a delivered task, which a settlement reads).
    expect(recordDroppedRouteResult).toHaveBeenCalledTimes(1)
    expect(recordDroppedRouteResult).toHaveBeenCalledWith("j-1", 1, "task-9", expect.objectContaining({ providerCostUsd: 0.4 }), "worker")
    expect(recordRouteTask).not.toHaveBeenCalled()
  })

  it("delivered when no retry was taken: the delivery takes the job's one decision first, so no retry can follow it", async () => {
    switchOn()
    service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4", providerCostUsd: 0.4 })) })
    expect(await takeAlternateRoute(runOf())).toMatchObject({ url: "https://out.example/v.mp4" })
    expect(retried()).toMatchObject({ outcome: "delivered-by-route" })
    const before = structuredClone(job())
    const after = await retryRoutedRunOnDefault({ jobId: "j-1", jobType: "image-to-video", inputData: input(), held: "alt:task-9", kind: "failed", by: { where: "worker" } })
    expect(after.retry).toBe("taken")
    expect(job()).toEqual(before)
  })
})

describe("the routed send asks the edit switch again before it sends", () => {
  it("switch off for this environment: a platform-priced edit goes to the default supplier before anything reaches the route", async () => {
    seed("happywan")
    const s = service()
    expect(await takeAlternateRoute(runOf("happywan"))).toBeNull()
    expect(s.start).not.toHaveBeenCalled()
    expect(contentCheck.send).not.toHaveBeenCalled()
    expect(job()).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
  })

  it("an edit charged at the route's own price is failed and refunded instead (its price is the route's)", async () => {
    seed("happywan", "route")
    const s = service()
    expect((await failure(takeAlternateRoute(runOf("happywan")))).message).toBe(ROUTED_FAILURE_MESSAGE)
    expect(s.start).not.toHaveBeenCalled()
  })

  it("switch on for this environment: the edit goes to the route", async () => {
    editsOnRoute()
    seed("happywan")
    const s = service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    expect(await takeAlternateRoute(runOf("happywan"))).toMatchObject({ url: "https://out.example/v.mp4" })
    expect(s.start).toHaveBeenCalledTimes(1)
  })

  it("a run whose task type is not switchable never asks (a Seedance run, a HappyWan reference run)", async () => {
    const s = service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    await takeAlternateRoute(runOf())
    seed("happywan")
    ledger.rows.length = 0
    const reference = { ...runOf("happywan"), body: { ...HAPPYWAN_BODY, reference_task_type: "reference" }, routedBody: async () => ({ ...(await happywanRouted()), omni_reference_task_type: "reference" }) }
    await takeAlternateRoute(reference)
    expect(s.start).toHaveBeenCalledTimes(2)
    expect(taskTypeAsked.calls).toEqual([])
  })

  it("asked once per routed send, with the run's own model and task type", async () => {
    editsOnRoute()
    seed("happywan")
    service({ poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/v.mp4" })) })
    await takeAlternateRoute(runOf("happywan"))
    expect(taskTypeAsked.calls).toEqual([["happywan", "edit"]])
  })
})

describe("the worker's own time runs out on a long render", () => {
  it("a HappyWan edit still rendering at the worker's budget is handed to the recovery, never failed or retried here", async () => {
    vi.useFakeTimers()
    switchOn()
    editsOnRoute()
    seed("happywan")
    service({ poll: vi.fn(async () => ({ state: "running" as const })) })
    const p = takeAlternateRoute(runOf("happywan")).then(() => null, (e: unknown) => e)
    await vi.advanceTimersByTimeAsync(ALTERNATE_ROUTE_BUDGET_MS + 60_000)
    const err = await p
    expect(err).toBeInstanceOf(AlternateRoutePendingError)
    expect(job()).toMatchObject({ status: "processing", provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
    expect(record()).toMatchObject({ state: "running" })
    expect(retried()).toBeUndefined()
    expect(noteRouteFailure).not.toHaveBeenCalled()
    // The video worker leaves exactly such a row at processing for the recovery (workers/video-worker.ts, final attempt).
    expect(isReconcileRecoverable(job() as never)).toBe(true)
  })
})

/** A write of the job's decision (the retry's or the delivery's). */
const decisionWrite = (patch: Record<string, unknown>, outcome?: string): boolean => {
  const decided = (patch.input_data as Record<string, unknown> | undefined)?.[ROUTED_RETRY_KEY] as { outcome?: unknown } | undefined
  return decided !== undefined && (outcome === undefined || decided.outcome === outcome)
}

describe("a delivery claimed for the route that did not finish, its task then read ended (a re-pick resuming it)", () => {
  /** The row as an earlier pick left it: the route's task held, this send's delivery claimed for the route, the run never delivered. */
  function claimedDelivery() {
    Object.assign(job(), { provider_kind: "alternate-route", provider_task_id: "alt:task-9", provider_call_started_at: new Date().toISOString() })
    input()[ALTERNATE_ROUTE_KEY] = { state: "running", at: Date.now(), routeId: "route-1", taskRef: "task-9", routed: true, send: 1, env: ENV, fallback: { taskModel: "vendor/seedance", modelKey: "seedance-2-5", body: SEEDANCE_BODY } }
    input()[ROUTED_RETRY_KEY] = { outcome: "delivered-by-route", at: Date.now(), jobId: "j-1", env: ENV, by: "worker", attempt: "a-1", send: 1, routeId: "route-1" }
  }
  for (const [ended, over] of [["failed", KINDS[3]![2]], ["expired", KINDS[4]![2]]] as const) {
    for (const sw of ["on", "off since the claim"] as const) {
      it(`${ended}, switch ${sw}: the routed failure as before (its handler fails and refunds it), never left pending, nothing sent`, async () => {
        if (sw === "on") switchOn()
        claimedDelivery()
        const s = service(over())
        const err = await failure(takeAlternateRoute(runOf()))
        expect(err).not.toBeInstanceOf(AlternateRoutePendingError)
        expect(err.message).toBe(ROUTED_FAILURE_MESSAGE)
        expect((err as { deterministic?: unknown }).deterministic).toBe(true)
        expect((err as { routedFailure?: unknown }).routedFailure).toBe(true)
        expect(s.start).not.toHaveBeenCalled()
        expect(retried()).toMatchObject({ outcome: "delivered-by-route", attempt: "a-1" })
        expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
      })
    }
  }

  it("a retry already taken stays that retry's: left pending (as before)", async () => {
    switchOn()
    claimedDelivery()
    input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), jobId: "j-1", env: ENV, by: "recovery", attempt: "r-1", send: 1, reason: "failed" }
    service()
    expect(await failure(takeAlternateRoute(runOf()))).toBeInstanceOf(AlternateRoutePendingError)
  })

  it("the answer names the decision taken", async () => {
    claimedDelivery()
    const ask = { jobId: "j-1", jobType: "image-to-video", inputData: input(), held: "alt:task-9", kind: "expired" as const, by: { where: "worker" as const } }
    expect(await retryRoutedRunOnDefault(ask)).toEqual({ retry: "taken", decision: "delivered-by-route" })
    input()[ROUTED_RETRY_KEY] = { outcome: "retried-on-default", at: Date.now(), jobId: "j-1", env: ENV, by: "recovery", attempt: "r-1", send: 1, reason: "failed" }
    expect(await retryRoutedRunOnDefault({ ...ask, inputData: input() })).toEqual({ retry: "taken", decision: "retried-on-default" })
  })
})

describe("a run the person stopped is never retried: it ends as before", () => {
  it("stopped while on the route, its task then failed: the routed failure, nothing sent, no retry written", async () => {
    switchOn()
    job().stop_requested_at = new Date().toISOString()
    service()
    const err = await failure(takeAlternateRoute(runOf()))
    expect(err).not.toBeInstanceOf(AlternateRoutePendingError)
    expect(err.message).toBe(ROUTED_FAILURE_MESSAGE)
    expect(retried()).toBeUndefined()
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
  })

  it("stopped as the retry's decision was being written: the write misses, and the run ends the same way", async () => {
    switchOn()
    mocks.failWrite = (patch) => {
      if (decisionWrite(patch, "retried-on-default")) job().stop_requested_at = new Date().toISOString()
      return false
    }
    service()
    const err = await failure(takeAlternateRoute(runOf()))
    expect(err.message).toBe(ROUTED_FAILURE_MESSAGE)
    expect(retried()).toBeUndefined()
    expect(job()).toMatchObject({ provider_kind: "alternate-route", provider_task_id: "alt:task-9" })
  })
})
