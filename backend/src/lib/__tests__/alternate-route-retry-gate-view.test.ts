import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The default-run gate (lib/default-run-gate.ts) sees ONE view of a default
 * request, whichever place sends it: the worker's lane (providers/kie/video.ts,
 * after the retry of a failed platform-priced routed run hands it the saved
 * default request) and the recovery's resend of that same saved request
 * (lib/reconcile/alternate-route.ts `sendSavedDefault`). Both hand the gate the
 * body through `defaultSendGateBody` (providers/kie/routed-bodies.ts): for the
 * Wan 3.0 request family (HappyWan among it), Kling 4.0 and Flash, Gemini Omni
 * Flash 1.2 and Grok Imagine Video 1.5 the routed form its runner builds, which
 * names the request's reference task type where the gate reads it and carries
 * the keys the gate builds the route service's question from; for every other
 * model the body as it is.
 *
 * Without it, the recovery handed a saved default body as it is: the gate found
 * no task type in a HappyWan edit and asked the route about no request at all
 * for the others, so a run the worker sends on the default supplier could be
 * refused and refunded there.
 *
 * Compared: the model, the body, the run's job, the measured clip lengths the
 * cost check reads (`facts`: the lane's from its run, the recovery's from the
 * run's signed decision) and what the route service is asked (`defaultRunAllowed`).
 */

const mocks = vi.hoisted(() => {
  const job: Record<string, unknown> = {}
  const valueOf = (j: Record<string, unknown>, col: string): unknown =>
    col.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], j)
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
  /** The `jobs` table holds the one job; every other table reads empty. */
  const builder = (table: string, patch?: Record<string, unknown>) => {
    const filters: Array<(j: Record<string, unknown>) => boolean> = []
    const matches = () => table === "jobs" && filters.every((f) => f(job))
    const chain: Record<string, unknown> = {
      neq: (col: string, val: unknown) => (filters.push((j) => { const v = valueOf(j, col); return v !== null && v !== undefined && v !== val }), chain),
      eq: (col: string, val: unknown) => (filters.push((j) => { const v = valueOf(j, col); return v !== null && v !== undefined && v === val }), chain),
      is: (col: string, val: unknown) => (filters.push((j) => (valueOf(j, col) ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((j) => vals.includes(valueOf(j, col))), chain),
      or: (f: string) => (filters.push(orOf(f)), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: matches() ? structuredClone(job) : null, error: null }),
      single: async () => ({ data: matches() ? structuredClone(job) : null, error: matches() ? null : { message: "not found" } }),
      select: async () => {
        if (!patch) return { data: matches() ? [structuredClone(job)] : [], error: null }
        if (!matches()) return { data: [], error: null }
        Object.assign(job, structuredClone(patch))
        return { data: [{ id: job.id }], error: null }
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    }
    return chain
  }
  return {
    job,
    from: vi.fn((table: string) => ({
      select: () => builder(table),
      update: (patch: Record<string, unknown>) => builder(table, patch),
      insert: async () => ({ data: null, error: null }),
    })),
    rpc: vi.fn(async () => ({ data: null, error: null })),
    runKieTask: vi.fn(),
    createKieTask: vi.fn(),
    createSanitizedError: vi.fn((msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`)),
    markJobFailed: vi.fn(async (_jobId: string, fields: Record<string, unknown>) => {
      if (!["pending", "processing"].includes(job.status as string)) return false
      if (fields.whileTaskIdIs !== undefined && job.provider_task_id !== fields.whileTaskIdIs) return false
      const { whileTaskIdIs: _w, ...rest } = fields
      Object.assign(job, rest, { status: "failed" })
      return true
    }),
    refund: vi.fn(async () => 0),
    /** What THE gate was handed: the worker's lane (`assertDefaultRunAllowed`) and the recovery (`defaultSendDecision`). */
    gateSends: [] as Array<{ by: "lane" | "recovery"; send: Record<string, unknown> }>,
  }
})

vi.mock("../video-route-schema.js", () => ({ videoRouteSchemaReady: async () => true, stopRuleSelect: async (select: string) => select }))
vi.mock("../supabase.js", () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }))
/** The kept settings: the routing policy, the retry switch and the task-type switch. */
const settings = vi.hoisted(() => ({ retry: undefined as unknown, taskTypes: undefined as unknown }))
vi.mock("../app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../app-settings.js")>()),
  getAppSettings: async () => ({ video_route_policy: { models: {} }, video_route_retry: settings.retry, video_route_task_types: settings.taskTypes }),
  settingsReadFailed: () => false,
}))
vi.mock("../config.js", async (orig) => ({ ...(await orig<typeof import("../config.js")>()), hasCredits: () => true }))
vi.mock("../job-cost-columns.js", () => ({ jobCostColumns: async (cost: number | null) => ({ provider_cost: cost }) }))
vi.mock("../video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
vi.mock("../video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("../video-route-ledger.js")>()),
  recordRouteStart: vi.fn(async () => "recorded"),
  recordRouteStartRef: vi.fn(async () => {}),
  withdrawRouteStart: vi.fn(async () => true),
  recordRouteTaskOutcome: vi.fn(async () => true),
  recordRouteTask: vi.fn(async () => true),
  recordDroppedRouteResult: vi.fn(async () => true),
  readRouteLedger: vi.fn(async () => ({ starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined })),
}))
// The send's charge: not read (no price store here), so the cost check is made on neither path.
vi.mock("../../ee/billing/default-send-charge.js", () => ({ defaultSendChargedCredits: async () => null }))
// THE gate, as it is, with what each place hands it recorded (the model, the body, the run's job).
vi.mock("../default-run-gate.js", async (orig) => {
  const real = await orig<typeof import("../default-run-gate.js")>()
  const recorded = (send: Parameters<typeof real.defaultSendDecision>[0]) => ({
    provider: send.provider,
    body: structuredClone(send.body),
    reconcileOpts: { routeJob: structuredClone(send.reconcileOpts?.routeJob) },
    facts: structuredClone(send.facts),
  })
  return {
    ...real,
    assertDefaultRunAllowed: async (send: Parameters<typeof real.assertDefaultRunAllowed>[0]) => {
      mocks.gateSends.push({ by: "lane", send: recorded(send) })
      return real.assertDefaultRunAllowed(send)
    },
    defaultSendDecision: async (send: Parameters<typeof real.defaultSendDecision>[0]) => {
      mocks.gateSends.push({ by: "recovery", send: recorded(send) })
      return real.defaultSendDecision(send)
    },
  }
})
vi.mock("../job-failure.js", async (orig) => ({ ...(await orig<typeof import("../job-failure.js")>()), FAILABLE_STATUSES: ["pending", "processing"], markJobFailed: mocks.markJobFailed }))
vi.mock("../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: mocks.refund }))
vi.mock("../reconcile/bump-attempts.js", () => ({ bumpAttemptsOrExhaust: vi.fn(async () => {}) }))
vi.mock("../reconcile/kie.js", () => ({ finalizeRecoveredMedia: vi.fn(async () => {}), reconcileKieJob: vi.fn(async () => {}) }))
vi.mock("../queue.js", () => ({ videoQueue: { getJob: async () => null, getJobs: async () => [] } }))
vi.mock("../concurrency-lanes/columns.js", () => ({ readBullEntry: async () => null }))
vi.mock("../ref-video-probe.js", () => ({ probeRefVideoDurations: async ({ referenceVideoUrls }: { referenceVideoUrls: string[] }) => referenceVideoUrls.map(() => 6) }))
vi.mock("../media-byte-size.js", () => ({ mediaByteSize: async () => 1_000_000 }))
vi.mock("../../providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("../../providers/kie/client.js")>()),
  runKieTask: mocks.runKieTask,
  runVeoTask: mocks.runKieTask,
  createKieTask: mocks.createKieTask,
  createSanitizedError: mocks.createSanitizedError,
}))
vi.mock("../../providers/kie/kling3-client.js", () => ({ kling3Generate: vi.fn() }))
vi.mock("../../providers/kie/reference-video-reencode.js", async (orig) => ({
  ...(await orig<typeof import("../../providers/kie/reference-video-reencode.js")>()),
  reencodeReferenceVideos: async (urls: string[]) => urls,
}))
vi.mock("../storage.js", async (orig) => ({ ...(await orig<typeof import("../storage.js")>()), uploadBufferToR2: vi.fn(async () => "https://media.example/converted.jpg") }))
vi.mock("../safe-fetch.js", () => ({ safeFetch: vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)) })) }))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "jpeg", width: 1024, height: 576 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("jpeg"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

import { KieVideoProvider } from "../../providers/kie/video.js"
import { defaultSendGateBody, geminiOmni12RoutedBody, grokVideo15RoutedBody, happywanRoutedBody, kling4RoutedBody, wan3RoutedBody } from "../../providers/kie/routed-bodies.js"
import { KLING_4_FLASH_KEYFRAME_MODEL } from "../../providers/kie/models.js"
import { setPluginServices, _resetPluginServicesForTests } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService, PluginDefaultRunAsk } from "../private-plugins/types.js"
import type { ProviderOptions } from "../../providers/provider.interface.js"
import { ROUTED_RETRY_KEY } from "../alternate-route.js"
import { ALTERNATE_ROUTE_KEY, type SavedDefaultRequest } from "../alternate-route-request.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteRequestKey, videoRouteStamp } from "../video-route-decision.js"
import { reconcileAlternateRouteJob } from "../reconcile/alternate-route.js"

const ENV = "staging"
const CLIP = "https://media.example/jobs/j-1/clip.mp4"
const IMAGE = "https://media.example/jobs/j-1/still.jpg"
const input = () => mocks.job.input_data as Record<string, unknown>
/** The job's type: set per case (a run on the text-to-video lane, or on image-to-video's). */
let jobType: "text-to-video" | "image-to-video" = "text-to-video"

/**
 * One routed run per case: its model, its lane, and the options its lane is run
 * with. A run with reference clips names their measured lengths, as its worker
 * reads them from its job (and its signed decision carries them).
 */
const CASES = {
  "a HappyWan edit": { model: "happywan", lane: "text", duration: -1, aspect: "adaptive", options: { resolution: "720p", referenceVideoUrls: [CLIP], referenceVideoDurationsSec: [6], referenceTaskType: "edit" } },
  "a HappyWan reference run": { model: "happywan", lane: "text", duration: -1, aspect: "adaptive", options: { resolution: "720p", referenceVideoUrls: [CLIP], referenceVideoDurationsSec: [6], referenceTaskType: "reference" } },
  "a Seedance reference run": { model: "seedance-2-5", lane: "text", duration: 8, aspect: "16:9", options: { resolution: "720p", referenceVideoUrls: [CLIP], referenceVideoDurationsSec: [6] } },
  "a MiniMax H3 reference run": { model: "minimax-h3", lane: "text", duration: 8, aspect: "16:9", options: { resolution: "768p", referenceVideoUrls: [CLIP], referenceVideoDurationsSec: [6] } },
  "a Kling 4.0 reference run": { model: "kling-4", lane: "text", duration: 5, aspect: "16:9", options: { resolution: "1080p", referenceImageUrls: [IMAGE] } },
  "a Kling 4.0 Flash reference run": { model: "kling-4-flash", lane: "text", duration: 5, aspect: "16:9", options: { resolution: "720p", referenceImageUrls: [IMAGE] } },
  "a Gemini Omni Flash 1.2 run": { model: "gemini-omni-flash-1-2", lane: "text", duration: 8, aspect: "16:9", options: { resolution: "720p", referenceImageUrls: [IMAGE] } },
  // A loop: one picture at both ends, which the route's request names as both frames.
  "a Grok Imagine Video 1.5 loop": { model: "grok-imagine-video-1.5", lane: "image", duration: 6, aspect: "16:9", endFrame: IMAGE, options: { resolution: "720p" } },
} as const satisfies Record<string, { model: string; lane: "text" | "image"; duration: number; aspect: string; endFrame?: string; options: ProviderOptions }>
type Case = keyof typeof CASES
const jobTypeOf = (c: Case) => (CASES[c].lane === "image" ? "image-to-video" : "text-to-video")
/** The measured reference clip lengths of a case's run (none: no clips). */
const clipsOf = (c: Case): readonly number[] | null => {
  const options: ProviderOptions = CASES[c].options
  return options.referenceVideoDurationsSec?.every((sec): sec is number => typeof sec === "number") ? options.referenceVideoDurationsSec : null
}

const stampOf = (model: string, clipsSec: readonly number[] | null) => videoRouteStamp("j-1", { route: "alternate", routeId: "route-1", service: jobType }, {
  model, priceId: `${model}:6s:720p`, requestKey: videoRouteRequestKey({ provider: model }), quotedUsd: 0.5, quotedSec: 6, factor: 1, factorKey: "k",
  ...(clipsSec ? { referenceVideoDurationsSec: clipsSec } : {}), priceMode: "platform",
})

/** A platform-priced run its worker is about to send on the route. */
function seedForWorker(model: string, clipsSec: readonly number[] | null = [6]) {
  for (const k of Object.keys(mocks.job)) delete mocks.job[k]
  Object.assign(mocks.job, {
    id: "j-1", status: "processing", parent_job_id: null, job_type: jobType,
    provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, video_send_started_at: null,
    reconcile_attempts: 0, reconcile_last_error: null,
    input_data: { provider: model, [VIDEO_ROUTE_STAMP_KEY]: stampOf(model, clipsSec) },
  })
}

/** The same run as its recovery finds it: the route's task held, `fallback` saved with the claim. */
function seedForRecovery(model: string, fallback: SavedDefaultRequest, clipsSec: readonly number[] | null = [6]) {
  for (const k of Object.keys(mocks.job)) delete mocks.job[k]
  Object.assign(mocks.job, {
    id: "j-1", status: "processing", parent_job_id: null, job_type: jobType,
    provider_kind: "alternate-route", provider_task_id: "alt:task-9",
    provider_call_started_at: new Date(Date.now() - 40 * 60_000).toISOString(), video_send_started_at: null,
    reconcile_attempts: 2, reconcile_last_error: null,
    input_data: {
      provider: model,
      [VIDEO_ROUTE_STAMP_KEY]: stampOf(model, clipsSec),
      [ALTERNATE_ROUTE_KEY]: { state: "running", at: Date.now() - 40 * 60_000, routeId: "route-1", taskRef: "task-9", routed: true, send: 1, env: ENV, fallback },
    },
  })
}
const rowArg = () => ({ id: "j-1", provider_task_id: mocks.job.provider_task_id as string, reconcile_attempts: 2, job_type: jobType, input_data: input() })

/** A route that accepts the run and then fails its task; what the route service is asked about a default send, recorded. */
function failingRoute(allowed: (ask: PluginDefaultRunAsk) => unknown = () => true) {
  const s = {
    accepts: vi.fn(() => ({ routeId: "route-1" })),
    start: vi.fn(async () => ({ taskRef: "task-9" })),
    poll: vi.fn(async () => ({ state: "failed" as const, message: "upstream crashed", code: "failed" })),
    defaultRunAllowed: vi.fn(allowed),
  }
  setPluginServices({ alternateRoutes: s as unknown as PluginAlternateRoutesService })
  return s
}

/** The edit switch for HappyWan, listing this environment. */
const editsOnRoute = () => { settings.taskTypes = { happywan: { edit: { environments: [ENV] } } } }

/** What the gate was handed, as the two places are compared: the model, the body, the run's job and the clip lengths. */
const viewOf = (send: Record<string, unknown>) => ({
  provider: send.provider,
  body: send.body,
  routeJob: (send.reconcileOpts as { routeJob?: unknown } | undefined)?.routeJob,
  clipsSec: (send.facts as { referenceVideoSec?: unknown } | undefined)?.referenceVideoSec,
})

/** The worker's path: the lane runs the case, the route fails it, the retry sends it on the default supplier. */
async function workerPath(c: Case) {
  const { model, lane, duration, aspect, options } = CASES[c]
  const run: { readonly model: string; readonly endFrame?: string } = CASES[c]
  const endFrame = run.endFrame
  jobType = jobTypeOf(c)
  seedForWorker(model, clipsOf(c))
  const s = failingRoute()
  const opts = { onTaskCreated: async () => {}, routeJob: { jobId: "j-1", jobType } }
  const result = lane === "image"
    ? await new KieVideoProvider().imageToVideo(IMAGE, "A cat walks", model, duration, endFrame, { ...options, aspectRatio: aspect }, opts)
    : await new KieVideoProvider().textToVideo("Change the jacket in @video_1", model, duration, aspect, { ...options }, opts)
  expect(result.url).toBe("https://default.example/v.mp4")
  expect(s.start).toHaveBeenCalledTimes(1)
  expect(input()[ROUTED_RETRY_KEY]).toMatchObject({ outcome: "retried-on-default", by: "worker" })
  const fallback = (input()[ALTERNATE_ROUTE_KEY] as { fallback?: SavedDefaultRequest }).fallback
  expect(fallback).toBeDefined()
  const sends = mocks.gateSends.filter((g) => g.by === "lane")
  expect(sends).toHaveLength(1)
  return { fallback: fallback!, send: sends[0]!.send, asks: s.defaultRunAllowed.mock.calls.map((call) => call[0]) }
}

/** The recovery's path: the same saved request, its route task failed, resent on the default supplier. */
async function recoveryPath(model: string, fallback: SavedDefaultRequest, clipsSec: readonly number[] | null = [6]) {
  seedForRecovery(model, fallback, clipsSec)
  const s = failingRoute()
  await reconcileAlternateRouteJob(rowArg())
  expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
  expect(mocks.createKieTask.mock.calls[0]![1]).toEqual(fallback.body)
  expect(input()[ROUTED_RETRY_KEY]).toMatchObject({ outcome: "retried-on-default", by: "recovery" })
  const sends = mocks.gateSends.filter((g) => g.by === "recovery")
  expect(sends).toHaveLength(1)
  return { send: sends[0]!.send, asks: s.defaultRunAllowed.mock.calls.map((call) => call[0]) }
}

let savedEnv: string | undefined
beforeEach(() => {
  vi.clearAllMocks()
  mocks.gateSends.length = 0
  jobType = "text-to-video"
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  _resetPluginServicesForTests()
  settings.retry = { environments: [ENV] }
  settings.taskTypes = undefined
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://default.example/v.mp4"] }, taskId: "default-1" })
  mocks.createKieTask.mockResolvedValue({ taskId: "default-2" })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

afterEach(() => {
  _resetPluginServicesForTests()
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
})

describe("the worker and the recovery hand the default-run gate the same view of one saved request", () => {
  it.each(Object.keys(CASES) as Case[])("%s", async (c) => {
    if (CASES[c].model === "happywan") editsOnRoute()
    const worker = await workerPath(c)
    mocks.gateSends.length = 0
    const recovery = await recoveryPath(CASES[c].model, worker.fallback, clipsOf(c))
    expect(viewOf(recovery.send)).toEqual(viewOf(worker.send))
    // What the route service is asked (its model, service and request): the same question from both places, about a request.
    expect(recovery.asks).toEqual(worker.asks)
    expect(worker.asks).toHaveLength(1)
    expect(worker.asks[0]).toHaveProperty("request", expect.any(Object))
  })

  it("a run with a reference clip: the recovery's cost check reads the clip's measured length from the run's signed decision, as the worker's does", async () => {
    editsOnRoute()
    const worker = await workerPath("a HappyWan reference run")
    mocks.gateSends.length = 0
    const recovery = await recoveryPath("happywan", worker.fallback)
    expect(worker.send.facts).toEqual({ referenceVideoSec: [6] })
    expect(recovery.send.facts).toEqual({ referenceVideoSec: [6] })
  })

  it("a HappyWan edit: the view names the edit where the gate reads it, and the route service is asked about that edit", async () => {
    editsOnRoute()
    const worker = await workerPath("a HappyWan edit")
    mocks.gateSends.length = 0
    const recovery = await recoveryPath("happywan", worker.fallback)
    expect(recovery.send.body).toMatchObject({ omni_reference_task_type: "edit" })
    expect(recovery.send.body).not.toHaveProperty("reference_task_type")
    expect(recovery.asks).toEqual([expect.objectContaining({ model: "happywan", request: expect.objectContaining({ referenceTaskType: "edit" }) })])
  })
})

describe("the recovery no longer refuses an edit the default supplier may run", () => {
  it("a HappyWan edit whose switch is off here, under a saved order with no default in its path: sent once on the default supplier, its hold kept", async () => {
    // The run went out while the switch was on; it is off here now (no row).
    editsOnRoute()
    const { fallback } = await workerPath("a HappyWan edit")
    settings.taskTypes = undefined
    mocks.gateSends.length = 0
    mocks.createKieTask.mockClear()
    seedForRecovery("happywan", fallback)
    // The saved order keeps HappyWan off the default supplier: the route service says no to any run it is asked about.
    const s = failingRoute(() => false)
    await reconcileAlternateRouteJob(rowArg())
    // An edit the route does not take here runs on the default supplier whatever the order says: the route is not asked.
    expect(s.defaultRunAllowed).not.toHaveBeenCalled()
    expect(mocks.createKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.createKieTask.mock.calls[0]![1]).toEqual(fallback.body)
    expect(mocks.markJobFailed).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.job).toMatchObject({ status: "processing", provider_task_id: "default-2" })
  })

  it("the same run under that order with its switch still on: the route service is asked about the edit (not about no request), and its no is obeyed", async () => {
    editsOnRoute()
    const { fallback } = await workerPath("a HappyWan edit")
    mocks.gateSends.length = 0
    mocks.createKieTask.mockClear()
    seedForRecovery("happywan", fallback)
    const s = failingRoute(() => false)
    await reconcileAlternateRouteJob(rowArg())
    expect(s.defaultRunAllowed).toHaveBeenCalledWith(expect.objectContaining({ model: "happywan", request: expect.objectContaining({ referenceTaskType: "edit" }) }))
    expect(mocks.createKieTask).not.toHaveBeenCalled()
    expect(mocks.markJobFailed).toHaveBeenCalledTimes(1)
    expect(mocks.refund).toHaveBeenCalledTimes(1)
  })
})

describe("defaultSendGateBody", () => {
  const happywanEdit = { prompt: "p", duration: -1, resolution: "720P", audio: true, reference_video_urls: [CLIP], reference_task_type: "edit" }
  it("the Wan 3.0 request family: the routed form its runner builds (HappyWan's names its task type)", () => {
    expect(defaultSendGateBody("happywan", "task-model", happywanEdit)).toEqual(happywanRoutedBody(happywanEdit))
    expect(defaultSendGateBody("happywan-prime", "task-model", happywanEdit)).toEqual(happywanRoutedBody(happywanEdit))
    expect(defaultSendGateBody("wan-3", "task-model", { prompt: "p", resolution: "720P", audio: false })).toEqual(wan3RoutedBody({ prompt: "p", resolution: "720P", audio: false }))
  })
  it("Kling 4.0 and Flash: the routed form for the endpoint the body was built for (the saved task model)", () => {
    const keyframe = { prompt: "@image_1 walks", image_urls: [IMAGE], aspect_ratio: "16:9", duration: 5 }
    const reference = { prompt: "a cat", image_urls: [IMAGE], video_urls: [CLIP], aspect_ratio: "auto", duration: 5 }
    expect(defaultSendGateBody("kling-4-flash", KLING_4_FLASH_KEYFRAME_MODEL, keyframe)).toEqual(kling4RoutedBody(KLING_4_FLASH_KEYFRAME_MODEL, keyframe))
    expect(defaultSendGateBody("kling-4-flash", KLING_4_FLASH_KEYFRAME_MODEL, keyframe)).toMatchObject({ aspect_ratio: "adaptive" })
    expect(defaultSendGateBody("kling-4", "kling-4/reference", reference)).toEqual(kling4RoutedBody("kling-4/reference", reference))
    expect(defaultSendGateBody("kling-4", "kling-4/reference", reference)).toMatchObject({ reference_image_urls: [IMAGE], reference_video_urls: [CLIP], aspect_ratio: "adaptive" })
  })
  it("Gemini Omni Flash 1.2 and Grok Imagine Video 1.5: their runners' routed forms", () => {
    const edit = { prompt: "p", video_list: [CLIP], image_urls: [IMAGE] }
    const loop = { prompt: "p", loop_url: IMAGE, aspect_ratio: "auto" }
    expect(defaultSendGateBody("gemini-omni-flash-1-2", "task-model", edit)).toEqual(geminiOmni12RoutedBody(edit))
    expect(defaultSendGateBody("gemini-omni-flash-1-2", "task-model", edit)).toMatchObject({ omni_reference_task_type: "edit", reference_video_urls: [CLIP] })
    expect(defaultSendGateBody("grok-imagine-video-1.5", "task-model", loop)).toEqual(grokVideo15RoutedBody(loop))
    expect(defaultSendGateBody("grok-imagine-video-1.5", "task-model", loop)).toMatchObject({ first_frame_url: IMAGE, last_frame_url: IMAGE })
  })
  it("every other model: the body as it is", () => {
    const body = { prompt: "p", resolution: "720p", reference_video_urls: [CLIP] }
    expect(defaultSendGateBody("seedance-2-5", "task-model", body)).toBe(body)
  })
})
