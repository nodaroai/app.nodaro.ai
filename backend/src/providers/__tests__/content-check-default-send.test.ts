/**
 * After the content check answered a request's texts in place of its own
 * (`enforce`, decided 2026-12-09), every send to the default provider that
 * follows carries THOSE texts, never the job's own: the run that falls back
 * after the alternate route refused its start, the same job picked up again
 * after that fallback, and the recovery's resend of a run whose worker died
 * around the start. The job's stored input stays its owner's.
 *
 * Driven end to end through every ROUTABLE model's own runner in the video
 * provider, the real route hook (its claim, its saved default request, its
 * fallback) and the real check (an invented checker, the run, the mode
 * table). Only the job row (in memory), the check's record, the store of the
 * sent texts, the upstream's client and the media I/O are stubbed.
 *
 * A model's default request either is offered to the route as it is (so its
 * check happens and its fallback must carry the answer) or is not (no check
 * happens on the default route, so there is no answer to carry). Each
 * routable model is listed below with which it is: a model added to the
 * shared routable list fails here until it is.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ROUTABLE_VIDEO_MODELS, ROUTE_ONLY_VIDEO_ENTRIES } from "@nodaro/render-rules"
import { getModel } from "@nodaro/shared/model-catalog"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const JOB = "00000000-0000-4000-8000-0000000000d1"
const USER = "00000000-0000-4000-8000-0000000000d2"

const h = vi.hoisted(() => {
  /** Job rows in memory: every read and write goes through the filters it was given. */
  const rows: Record<string, Record<string, unknown>> = {}
  const builder = (patch?: Record<string, unknown>) => {
    const filters: Array<(j: Record<string, unknown>) => boolean> = []
    const hits = () => Object.values(rows).filter((r) => filters.every((f) => f(r)))
    const chain: Record<string, unknown> = {
      eq: (col: string, val: unknown) => (filters.push((j) => j[col] !== null && j[col] !== undefined && j[col] === val), chain),
      neq: (col: string, val: unknown) => (filters.push((j) => j[col] !== val), chain),
      is: (col: string, val: unknown) => (filters.push((j) => (j[col] ?? null) === val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((j) => vals.includes(j[col])), chain),
      maybeSingle: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: null }),
      single: async () => ({ data: hits()[0] ? structuredClone(hits()[0]) : null, error: hits()[0] ? null : { message: "no row" } }),
      select: (_cols?: string) => {
        if (!patch) return chain
        const matched = hits()
        for (const r of matched) Object.assign(r, structuredClone(patch))
        return Promise.resolve({ data: matched.map((r) => ({ id: r.id })), error: null })
      },
    }
    return chain
  }
  const none = (): Record<string, unknown> => {
    const chain: Record<string, unknown> = {}
    for (const m of ["eq", "neq", "is", "in", "order", "limit", "select"]) chain[m] = () => chain
    chain.maybeSingle = async () => ({ data: null, error: null })
    chain.single = async () => ({ data: null, error: { message: "no row" } })
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
    return chain
  }
  return {
    rows,
    // Only the jobs table holds rows here; any other read finds nothing.
    from: vi.fn((table: string) => table === "jobs"
      ? { select: () => builder(), update: (patch: Record<string, unknown>) => builder(patch) }
      : { select: () => none(), update: () => none() }),
    recorded: [] as Array<Record<string, unknown>>,
    stored: [] as Array<{ texts: unknown }>,
    check: vi.fn(),
    runKieTask: vi.fn(),
    createKieTask: vi.fn(),
    takeAlternateRoute: vi.fn(),
    /** Only a credits edition prices an image job on a route: on for the image cases. */
    credits: false,
    /** The admin's saved video routing setting: none (an install before its first save), or saved (Cloud production). */
    routePolicy: undefined as unknown,
  }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: h.from } }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("../../lib/config.js")>()), hasCredits: () => h.credits }))
vi.mock("@/providers/kie/kontext-client.js", () => ({ runFluxKontextTask: h.runKieTask }))
vi.mock("@/lib/app-settings.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/app-settings.js")>()),
  getAppSettings: async () => ({
    content_check_settings: { request: "enforce", result: "off", suppliers: { alternateRoute: true, fal: false, replicate: false }, checker: {} },
    video_route_policy: h.routePolicy,
  }),
  settingsReadFailed: () => false,
}))
// The routed send's ledger and failure counter (only a decided job's send reaches them).
vi.mock("@/lib/video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/video-route-ledger.js")>()),
  recordRouteStart: vi.fn(async () => "recorded"),
  recordRouteStartRef: vi.fn(async () => {}),
  withdrawRouteStart: vi.fn(async () => true),
  recordRouteTask: vi.fn(async () => true),
  recordRouteTaskOutcome: vi.fn(async () => true),
  readRouteLedger: vi.fn(async () => ({ starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined })),
}))
vi.mock("@/lib/video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
vi.mock("@/lib/content-check-audit.js", () => ({
  recordContentCheck: async (row: Record<string, unknown>) => {
    h.recorded.push(row)
    return "00000000-0000-4000-8000-0000000000c9"
  },
  jobsWithRequestTextReplaced: async () => new Set<string>(),
}))
vi.mock("@/lib/content-check-sent-texts.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/content-check-sent-texts.js")>()),
  storeSentTexts: async (row: { texts: unknown }) => {
    h.stored.push(row)
    return true
  },
}))
// The routing policy's gate on a default send: open (it is not what this file is about).
vi.mock("@/lib/default-run-gate.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/default-run-gate.js")>()),
  assertDefaultRunAllowed: async () => {},
  defaultSendDecision: async () => "allowed",
}))
vi.mock("@/providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("../kie/client.js")>()),
  runKieTask: h.runKieTask,
  runVeoTask: h.runKieTask,
  runVeoExtendTask: h.runKieTask,
  createKieTask: h.createKieTask,
}))
// The real hook, watched: what each runner handed it.
vi.mock("@/lib/alternate-route.js", async (orig) => {
  const real = await orig<typeof import("../../lib/alternate-route.js")>()
  h.takeAlternateRoute.mockImplementation(real.takeAlternateRoute)
  return { ...real, takeAlternateRoute: h.takeAlternateRoute }
})
// Media I/O of the runners (as the route send-site test stubs it).
vi.mock("@/lib/storage.js", async (orig) => ({ ...(await orig<typeof import("../../lib/storage.js")>()), uploadBufferToR2: vi.fn(async () => "https://cdn.example/converted.png") }))
vi.mock("@/lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("@/lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("@/providers/kie/reference-audio-convert.js", async (orig) => ({
  ...(await orig<typeof import("../kie/reference-audio-convert.js")>()),
  prepareReferenceAudioUrls: vi.fn(async (_provider: string, urls: readonly string[]) => [...urls]),
}))
vi.mock("@/lib/video-send-start.js", () => ({ markVideoSendStarted: vi.fn(async () => {}), beginPlannedVideoSegment: vi.fn(async () => {}) }))
vi.mock("@/lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/image-source-probe.js")>()),
  probeImageSource: vi.fn(async () => ({ size: { width: 1280, height: 720 } })),
}))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1280, height: 720 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

import { clearContentChecker, registerContentChecker, type ContentCheckRequest } from "../../lib/content-check.js"
import { ContentCheckBlockedError } from "../../lib/content-check-send.js"
import { isDeterministicJobError } from "../../lib/deterministic-job-error.js"
import { _setImageRoutePollWaitForTests, _setImageRouteRoomBackoffForTests } from "../../lib/image-route.js"
import { setPluginServices, _resetPluginServicesForTests } from "../../lib/private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../../lib/private-plugins/types.js"
import { ALTERNATE_ROUTE_CLAIM_REF, ALTERNATE_ROUTE_KEY, ALTERNATE_ROUTE_PROVIDER_KIND } from "../../lib/alternate-route-request.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { IMAGE_ROUTE_STAMP_KEY, imageRouteRequestKey, imageRouteStamp } from "../../lib/image-route-decision.js"
import { KIE_IMAGE_MODELS } from "../kie/models.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteRequestKey, videoRouteStamp } from "../../lib/video-route-decision.js"
import { imageRouteSendable } from "../kie/image-route-scope.js"

/**
 * Each routable model's default request, as its runner prepares it:
 * - "offered": the route is offered it as it is, so it is checked, and a
 *   fallback after the check sends the answered texts;
 * - "routed only by the admin's setting": never offered without the admin's
 *   decision, so never checked on the default route; a run the admin routed
 *   is checked on its routed request and never falls back to the default
 *   provider after that check (alternate-route-routed.test.ts).
 */
/** A model served only by a route (`routeOnly`): it has no default request at all (lib/route-only-models.ts). */
const NONE = "none: served only by a route"
const DEFAULT_REQUEST: Record<string, "offered" | "routed only by the admin's setting" | typeof NONE> = {
  "seedance-2": "offered",
  "seedance-2-fast": "offered",
  "seedance-2-mini": "offered",
  "seedance-2-5": "offered",
  "seedance-2-5-flash": "offered",
  "magi-2": "routed only by the admin's setting",
  "wan-3": "routed only by the admin's setting",
  "wan-3-prime": "routed only by the admin's setting",
  "happywan": "routed only by the admin's setting",
  "happywan-prime": "routed only by the admin's setting",
  "minimax-h3": "routed only by the admin's setting",
  "kling-4": "routed only by the admin's setting",
  "kling-4-flash": "routed only by the admin's setting",
  "kling-4-5-preview": "offered",
  "pixverse-v7": "routed only by the admin's setting",
  "gemini-omni-flash-1-2": "routed only by the admin's setting",
  "grok-imagine-video-1.5": "routed only by the admin's setting",
  "muse-video-2": "routed only by the admin's setting",
  // Every routable model served only by a route, from the catalog's flag: its one send is the
  // route's (providers/route-only), driven below on its own.
  ...Object.fromEntries(ROUTE_ONLY_VIDEO_ENTRIES.map((e) => [e.id, NONE])),
}
/** The routable models with a default request, each driven through the KIE runners below. */
const DEFAULT_SENT = ROUTABLE_VIDEO_MODELS.filter((m) => DEFAULT_REQUEST[m] !== NONE)
/** The routable models served only by a route. */
const ROUTE_ONLY_SENT = ROUTABLE_VIDEO_MODELS.filter((m) => DEFAULT_REQUEST[m] === NONE)

const OWN_PROMPT = "a storm rolls over the bay"
const ROUTE_RESULT = { resultJson: { resultUrls: ["https://kie.example/out.mp4"] }, taskId: "kie-task-1" }

/** The invented checker: "rough" fails; every "storm" becomes "breeze"; anything else passes as it is. */
function useChecker(): void {
  registerContentChecker({
    id: "example-checker",
    settingFields: [],
    onFailure: "block",
    maxWaitMs: 60_000,
    check: h.check.mockImplementation(async (request: ContentCheckRequest) => {
      const texts = request.items.flatMap((i) => (i.kind === "text" ? [i.text] : []))
      if (texts.some((t) => t.includes("rough"))) return { outcome: "fail" }
      return { outcome: "pass", replacementTexts: texts.map((t) => (t.includes("storm") ? t.replaceAll("storm", "breeze") : undefined)) }
    }),
  })
}

/** The job row as a worker reads it before its first send. */
function freshJob(jobType: "image-to-video" | "text-to-video"): void {
  for (const k of Object.keys(h.rows)) delete h.rows[k]
  h.rows[JOB] = {
    id: JOB, user_id: USER, job_type: jobType, status: "processing", parent_job_id: null,
    provider_kind: null, provider_task_id: null, provider_call_started_at: null, reconcile_attempts: 0,
    input_data: { prompt: OWN_PROMPT },
  }
}

/** The route: it takes the request, then refuses its start before making anything. A snapshot of the row at the start is kept. */
let atStart: Record<string, unknown> | null = null
function refusingRoute() {
  atStart = null
  const service = {
    accepts: () => ({ routeId: "route-1" }),
    start: vi.fn(async () => {
      atStart = structuredClone(h.rows[JOB]!)
      throw Object.assign(new Error("no room"), { created: "none" })
    }),
    poll: vi.fn(async () => ({ state: "running" as const })),
    providerName: "routeco",
    startImage: vi.fn(async () => {
      throw Object.assign(new Error("no room"), { created: "none" })
    }),
    pollImage: vi.fn(async () => ({ state: "running" as const })),
  }
  setPluginServices({ alternateRoutes: service as unknown as PluginAlternateRoutesService })
  return service
}

const routeRecord = () => (h.rows[JOB]!.input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] as { state: string; fallback?: { body: Record<string, unknown>; answered?: true } } | undefined

let KieVideoProvider: typeof import("../kie/video.js").KieVideoProvider
let KieImageProvider: typeof import("../kie/image.js").KieImageProvider
let reconcileAlternateRouteJob: typeof import("../../lib/reconcile/alternate-route.js").reconcileAlternateRouteJob
beforeAll(async () => {
  ;({ KieVideoProvider } = await import("../kie/video.js"))
  ;({ KieImageProvider } = await import("../kie/image.js"))
  ;({ reconcileAlternateRouteJob } = await import("../../lib/reconcile/alternate-route.js"))
}, scaledTimeout(60_000))

beforeEach(() => {
  h.recorded = []
  h.stored = []
  h.check.mockReset()
  h.runKieTask.mockReset().mockResolvedValue(ROUTE_RESULT)
  h.createKieTask.mockReset().mockResolvedValue({ taskId: "kie-resent-1" })
  h.takeAlternateRoute.mockClear()
  h.credits = false
  h.routePolicy = undefined
  _resetPluginServicesForTests()
  refusingRoute()
  useChecker()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

afterEach(() => {
  clearContentChecker()
  _resetPluginServicesForTests()
  vi.restoreAllMocks()
})

/** The lanes a model runs: a frame, and (where its catalog takes one) text alone. */
function lanesOf(model: string): Array<"image-to-video" | "text-to-video"> {
  const t2v = (getModel(model)?.modes as readonly string[] | undefined)?.includes("t2v")
  return t2v ? ["image-to-video", "text-to-video"] : ["image-to-video"]
}

async function runLane(model: string, lane: "image-to-video" | "text-to-video"): Promise<void> {
  const opts: ReconcileOpts = { routeJob: { jobId: JOB, jobType: lane } }
  const provider = new KieVideoProvider()
  await (lane === "image-to-video"
    ? provider.imageToVideo("https://cdn.example/frame.png", OWN_PROMPT, model, undefined, undefined, undefined, opts)
    : provider.textToVideo(OWN_PROMPT, model, undefined, undefined, undefined, opts))
}

describe("every routable model is listed with what its default request is", () => {
  it("the list names exactly the routable models", () => {
    expect(Object.keys(DEFAULT_REQUEST).sort()).toEqual([...ROUTABLE_VIDEO_MODELS].sort())
  })
})

describe("a fallback after the check sends the answered texts, never the job's own", () => {
  it.each(DEFAULT_SENT.map((m) => [m]))("%s", async (model) => {
    for (const lane of lanesOf(model)) {
      freshJob(lane)
      h.runKieTask.mockClear()
      h.check.mockClear()
      h.takeAlternateRoute.mockClear()
      await runLane(model, lane)
      const handed = h.takeAlternateRoute.mock.calls.at(-1)![0] as { body: Record<string, unknown> }
      const wire = h.runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined
      expect(wire, `${model} ${lane}: the default request was sent`).toBeDefined()
      // The job keeps its owner's input.
      expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt).toBe(OWN_PROMPT)

      if (DEFAULT_REQUEST[model] !== "offered") {
        expect(h.check, `${model} ${lane}: never checked on the default route`).not.toHaveBeenCalled()
        expect(wire).toEqual(handed.body)
        expect(routeRecord()).toBeUndefined()
        continue
      }
      expect(h.check, `${model} ${lane}: checked once`).toHaveBeenCalledTimes(1)
      const answered = { ...handed.body, prompt: String(handed.body.prompt).replaceAll("storm", "breeze") }
      expect(String(handed.body.prompt)).toContain("storm")
      expect(wire, `${model} ${lane}`).toEqual(answered)
      // What a recovery would send is the same request, marked as the check's.
      expect(routeRecord()).toMatchObject({ state: "fell-back", fallback: { body: answered, answered: true } })

      // Picked up again after its fallback (no task saved yet): the answered request again, not a second check.
      h.runKieTask.mockClear()
      await runLane(model, lane)
      expect(h.check).toHaveBeenCalledTimes(1)
      expect(h.runKieTask.mock.calls.at(-1)?.[1]).toEqual(answered)
    }
  }, scaledTimeout(30_000))
})

/**
 * The path Cloud production takes: credits on and the admin's routing setting
 * saved, so the legacy consult above never runs. A routable model's job is
 * checked only on the route's own send, and only when the admin's decision is
 * stored on it; such a send never goes to the default provider after its
 * check answered other texts (it ends, refunded). A job with no decision takes
 * the default provider with its own request, never checked.
 */
describe("on Cloud: credits on, the routing setting saved", () => {
  beforeEach(() => {
    h.credits = true
    h.routePolicy = { models: {} }
  })

  /** The job as admission leaves it with the admin's decision for the route (`priceMode` "platform": at the platform's own price). */
  function decidedJob(model: string, lane: "image-to-video" | "text-to-video", priceMode: "platform" | undefined): void {
    freshJob(lane)
    const input = h.rows[JOB]!.input_data as Record<string, unknown>
    const stamp = videoRouteStamp(JOB, { route: "alternate", routeId: "route-1", service: lane }, {
      model, priceId: `${model}:8s:720p`, requestKey: videoRouteRequestKey(input), quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k",
      ...(priceMode ? { priceMode } : {}),
    })
    h.rows[JOB] = { ...h.rows[JOB]!, provider_kind: "pre-task", input_data: { ...input, [VIDEO_ROUTE_STAMP_KEY]: stamp } }
  }
  const promptOf = (call: unknown[]) => String((call[1] as Record<string, unknown>).prompt)

  it.each(DEFAULT_SENT.map((m) => [m]))("%s: a decided job whose route refuses the answered send ends, refunded; nothing reaches the default provider", async (model) => {
    for (const lane of lanesOf(model)) {
      for (const priceMode of ["platform", undefined] as const) {
        decidedJob(model, lane, priceMode)
        const route = refusingRoute()
        h.runKieTask.mockClear()
        h.check.mockClear()
        const err = await runLane(model, lane).catch((e: unknown) => e)
        const at = `${model} ${lane} ${priceMode ?? "route-priced"}`
        expect(err, at).toMatchObject({ routedFailure: true })
        expect(isDeterministicJobError(err), at).toBe(true)
        expect(h.check, at).toHaveBeenCalledTimes(1)
        // Each start (a refused start is tried once more) carried the answered prompt.
        expect(route.start.mock.calls.length, at).toBe(2)
        for (const call of route.start.mock.calls) {
          expect(promptOf(call as unknown[]), at).toContain("breeze")
          expect(promptOf(call as unknown[]), at).not.toContain("storm")
        }
        expect(h.runKieTask, at).not.toHaveBeenCalled()
        expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt, at).toBe(OWN_PROMPT)
      }
    }
  }, scaledTimeout(30_000))

  it.each(DEFAULT_SENT.map((m) => [m]))("%s: a decided job the route takes is started with the answered prompt", async (model) => {
    for (const lane of lanesOf(model)) {
      decidedJob(model, lane, "platform")
      const service = {
        accepts: () => ({ routeId: "route-1" }),
        start: vi.fn(async () => ({ taskRef: "task-1" })),
        poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://route.example/v.mp4", providerCostUsd: 0.4 })),
        providerName: "routeco",
      }
      setPluginServices({ alternateRoutes: service as unknown as PluginAlternateRoutesService })
      h.runKieTask.mockClear()
      await runLane(model, lane)
      expect(service.start, `${model} ${lane}`).toHaveBeenCalledOnce()
      expect(promptOf(service.start.mock.calls[0] as unknown[]), `${model} ${lane}`).toContain("breeze")
      expect(h.runKieTask, `${model} ${lane}`).not.toHaveBeenCalled()
    }
  }, scaledTimeout(30_000))

  it.each(DEFAULT_SENT.map((m) => [m]))("%s: a job with no decision takes the default provider with its own request, never checked", async (model) => {
    for (const lane of lanesOf(model)) {
      freshJob(lane)
      const route = refusingRoute()
      h.runKieTask.mockClear()
      h.check.mockClear()
      h.takeAlternateRoute.mockClear()
      await runLane(model, lane)
      const handed = h.takeAlternateRoute.mock.calls.at(-1)![0] as { body: Record<string, unknown> }
      expect(h.check, `${model} ${lane}`).not.toHaveBeenCalled()
      expect(route.start, `${model} ${lane}`).not.toHaveBeenCalled()
      expect(h.runKieTask.mock.calls.at(-1)?.[1], `${model} ${lane}`).toEqual(handed.body)
    }
  }, scaledTimeout(30_000))
})

/**
 * A model served only by a route has no default send: its one send is the
 * route's (providers/route-only), checked at the route's start like any
 * routed send. The check's answer reaches the route; a start the route refuses
 * fails the run, refunded, and nothing ever reaches the default provider.
 */
describe("a model served only by a route: the answered texts reach its route, and nothing reaches the default provider", () => {
  beforeEach(() => {
    h.credits = true
    h.routePolicy = { models: {} }
  })

  /** A route that serves the models served only by a route; `start` as given. */
  function routeOnlyService(start: () => Promise<unknown>) {
    const service = {
      accepts: () => ({ routeId: "route-1" }),
      start: vi.fn(start),
      poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://route.example/v.mp4", providerCostUsd: 0.4 })),
      platformRoute: () => ({ routeId: "route-1" }),
      platformRouteWanted: () => true,
      servesRouteOnly: () => true,
      providerName: "routeco",
    }
    setPluginServices({ alternateRoutes: service as unknown as PluginAlternateRoutesService })
    return service
  }

  async function runRouteOnlyLane(model: string, lane: "image-to-video" | "text-to-video"): Promise<void> {
    const { RouteOnlyProvider } = await import("../route-only/index.js")
    const opts: ReconcileOpts = { routeJob: { jobId: JOB, jobType: lane } }
    const provider = new RouteOnlyProvider()
    await (lane === "image-to-video"
      ? provider.imageToVideo("https://cdn.example/frame.png", OWN_PROMPT, model, undefined, undefined, undefined, opts)
      : provider.textToVideo(OWN_PROMPT, model, undefined, undefined, undefined, opts))
  }
  function decidedJob(model: string, lane: "image-to-video" | "text-to-video"): void {
    freshJob(lane)
    const input = h.rows[JOB]!.input_data as Record<string, unknown>
    const stamp = videoRouteStamp(JOB, { route: "alternate", routeId: "route-1", service: lane }, {
      model, priceId: `${model}:8s:720p`, requestKey: videoRouteRequestKey(input), quotedUsd: 0.5, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform",
    })
    // Its run is the route's alone (lib/route-only-models.ts): the price is the platform's.
    h.rows[JOB] = { ...h.rows[JOB]!, provider_kind: "pre-task", input_data: { ...input, [VIDEO_ROUTE_STAMP_KEY]: stamp } }
  }
  const promptOf = (call: unknown[]) => String((call[1] as Record<string, unknown>).prompt)

  it("names the models served only by a route among the routable models", () => {
    expect(ROUTE_ONLY_SENT.length).toBeGreaterThan(0)
  })

  it.each(ROUTE_ONLY_SENT.map((m) => [m]))("%s: a decided job the route takes is started with the answered prompt", async (model) => {
    for (const lane of lanesOf(model)) {
      decidedJob(model, lane)
      const service = routeOnlyService(async () => ({ taskRef: "task-1" }))
      h.runKieTask.mockClear()
      h.check.mockClear()
      await runRouteOnlyLane(model, lane)
      expect(h.check, `${model} ${lane}`).toHaveBeenCalledTimes(1)
      expect(service.start, `${model} ${lane}`).toHaveBeenCalledOnce()
      expect(promptOf(service.start.mock.calls[0] as unknown[]), `${model} ${lane}`).toContain("breeze")
      expect(promptOf(service.start.mock.calls[0] as unknown[]), `${model} ${lane}`).not.toContain("storm")
      expect(h.runKieTask, `${model} ${lane}`).not.toHaveBeenCalled()
    }
  }, scaledTimeout(30_000))

  it.each(ROUTE_ONLY_SENT.map((m) => [m]))("%s: a decided job whose route refuses the answered send fails, refunded; nothing reaches the default provider", async (model) => {
    for (const lane of lanesOf(model)) {
      decidedJob(model, lane)
      const route = routeOnlyService(async () => {
        throw Object.assign(new Error("no room"), { created: "none" })
      })
      h.runKieTask.mockClear()
      h.check.mockClear()
      const err = await runRouteOnlyLane(model, lane).catch((e: unknown) => e)
      const at = `${model} ${lane}`
      expect(err, at).toBeInstanceOf(Error)
      expect(isDeterministicJobError(err), at).toBe(true)
      expect(h.check, at).toHaveBeenCalledTimes(1)
      expect(route.start.mock.calls.length, at).toBeGreaterThan(0)
      for (const call of route.start.mock.calls) expect(promptOf(call as unknown[]), at).toContain("breeze")
      expect(h.runKieTask, at).not.toHaveBeenCalled()
      expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt, at).toBe(OWN_PROMPT)
    }
  }, scaledTimeout(30_000))
})

/**
 * A later send of the same job after its fallback (the video handler's
 * rewrite of a request the default provider refused, sent as send 2): a new
 * request, so it is checked as its own and sent as the check answers it —
 * never the earlier send's saved request, never its own texts unchecked.
 */
describe("a later send of the job after its fallback", () => {
  it.each(ROUTABLE_VIDEO_MODELS.filter((m) => DEFAULT_REQUEST[m] === "offered").map((m) => [m]))("%s", async (model) => {
    freshJob("text-to-video")
    await runLane(model, "text-to-video")
    expect(routeRecord()).toMatchObject({ state: "fell-back", fallback: { answered: true } })
    const sendOne = h.runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>

    h.runKieTask.mockClear()
    h.check.mockClear()
    const rewritten = "a quiet storm far out at sea"
    await new KieVideoProvider().textToVideo(rewritten, model, undefined, undefined, undefined, { routeJob: { jobId: JOB, jobType: "text-to-video", send: 2 } })
    expect(h.check).toHaveBeenCalledTimes(1)
    const wire = h.runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(wire.prompt).toBe("a quiet breeze far out at sea")
    expect(wire).not.toEqual(sendOne)
  }, scaledTimeout(30_000))
})

describe("the recovery's resend of a run whose worker died around the start", () => {
  it("sends the default request saved with the claim: the answered texts", async () => {
    const model = "seedance-2"
    freshJob("image-to-video")
    await runLane(model, "image-to-video")
    const handed = h.takeAlternateRoute.mock.calls.at(-1)![0] as { body: Record<string, unknown> }
    // The row as the worker left it when it died at the start: claimed, with no reference saved, past the grace.
    expect(atStart).toMatchObject({ provider_kind: ALTERNATE_ROUTE_PROVIDER_KIND, provider_task_id: ALTERNATE_ROUTE_CLAIM_REF })
    h.rows[JOB] = { ...atStart!, provider_call_started_at: new Date(Date.now() - 60 * 60_000).toISOString() }

    await reconcileAlternateRouteJob({ id: JOB, provider_task_id: ALTERNATE_ROUTE_CLAIM_REF, reconcile_attempts: 0, job_type: "image-to-video" })
    const resent = h.createKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined
    expect(resent).toEqual({ ...handed.body, prompt: String(handed.body.prompt).replaceAll("storm", "breeze") })
    expect(h.rows[JOB]).toMatchObject({ provider_task_id: "kie-resent-1" })
    expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt).toBe(OWN_PROMPT)
  })
})

/**
 * An image job decided for the route at the platform's own price, whose start
 * the route refused before making anything: the default provider runs it, with
 * the prompt the check answered. Every image model a route may be offered, on
 * both of the image provider's hooked sends (a generation, an edit): wherever
 * the check ran, what reaches the default provider carries the answered text,
 * or nothing is sent (the run fails, refunded).
 */
describe("an image job the route refused after its check: the default provider gets the answered prompt", () => {
  const SENDABLE = Object.keys(KIE_IMAGE_MODELS).filter(imageRouteSendable)

  function imageJob(model: string, jobType: "generate-image" | "edit-image"): void {
    for (const k of Object.keys(h.rows)) delete h.rows[k]
    const input = { provider: model, prompt: OWN_PROMPT }
    const stamp = imageRouteStamp(JOB, {
      routeId: "r-img", model, priceMode: "platform", priceId: `${model}:1k`,
      requestKey: imageRouteRequestKey(input), quotedUsd: 0.05, baseCredits: 25, heldCredits: 28,
    })
    h.rows[JOB] = {
      id: JOB, user_id: USER, job_type: jobType, status: "processing", parent_job_id: null,
      provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, reconcile_attempts: 0,
      input_data: { ...input, [IMAGE_ROUTE_STAMP_KEY]: stamp },
    }
  }

  type Outcome = { model: string; checked: boolean; wire?: Record<string, unknown>; error?: unknown }
  async function runImage(model: string, jobType: "generate-image" | "edit-image"): Promise<Outcome> {
    imageJob(model, jobType)
    h.check.mockClear()
    h.runKieTask.mockClear()
    const opts: ReconcileOpts = { imageRouteJob: { jobId: JOB, jobType } }
    const provider = new KieImageProvider()
    let error: unknown
    try {
      await (jobType === "generate-image"
        ? provider.generateImage(OWN_PROMPT, undefined, model, undefined, opts)
        : provider.editImage("https://cdn.example/src.png", OWN_PROMPT, model, undefined, opts))
    } catch (err) {
      error = err
    }
    const wire = h.runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined
    return { model, checked: h.check.mock.calls.length > 0, ...(wire ? { wire } : {}), ...(error !== undefined ? { error } : {}) }
  }

  it.each([["generate-image" as const], ["edit-image" as const]])("%s: no model sends the job's own prompt after its check answered another", async (jobType) => {
    h.credits = true
    const outcomes: Outcome[] = []
    for (const model of SENDABLE) outcomes.push(await runImage(model, jobType))
    const checked = outcomes.filter((o) => o.checked)
    // The scan reaches the route (it is not passing by never asking it).
    expect(checked.length, `${jobType}: models whose send was checked`).toBeGreaterThan(0)
    for (const o of checked) {
      if (o.wire) expect(JSON.stringify(o.wire), `${o.model}: the default send`).not.toContain("storm")
      else expect(o.error, `${o.model}: nothing sent, so the run failed`).toMatchObject({ routedFailure: true })
    }
    // (A model whose send takes no prompt sends neither.) Some do carry the answer.
    expect(checked.filter((o) => o.wire && JSON.stringify(o.wire).includes("breeze")).length, `${jobType}: sends carrying the answer`).toBeGreaterThan(0)
    // The job keeps its owner's prompt.
    expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt).toBe(OWN_PROMPT)
  }, scaledTimeout(60_000))

  it("nano-banana-pro: the answered prompt, the rest of its prepared request as it was", async () => {
    h.credits = true
    const answered = await runImage("nano-banana-pro", "generate-image")
    expect(answered.checked).toBe(true)
    h.check.mockReset().mockResolvedValue({ outcome: "pass" })
    const own = await runImage("nano-banana-pro", "generate-image")
    expect(own.checked).toBe(true)
    expect(answered.wire).toEqual({ ...own.wire, prompt: String(own.wire!.prompt).replaceAll("storm", "breeze") })
  })
})

/**
 * The route's own send, through the same claim and take: it is started with the
 * texts the check answered (recorded as rewritten, the sent texts kept under the
 * check's record), the job's stored input stays its owner's, and a request the
 * check fails ends the run before anything is claimed or sent.
 */
describe("the route's send carries the answered texts; a failed check claims nothing", () => {
  const routeTakes = () => {
    const service = {
      accepts: () => ({ routeId: "route-1" }),
      start: vi.fn(async () => ({ taskRef: "task-1" })),
      poll: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://route.example/v.mp4", providerCostUsd: 0.4 })),
      providerName: "routeco",
      startImage: vi.fn()
        .mockRejectedValueOnce(Object.assign(new Error("no room"), { created: "none" }))
        .mockResolvedValue({ taskRef: "t-1" }),
      pollImage: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://route.example/i.png", providerCostUsd: 0.04 })),
    }
    setPluginServices({ alternateRoutes: service as unknown as PluginAlternateRoutesService })
    return service
  }

  it("a video: the route is started with the answered prompt; the check's record and the sent texts are kept", async () => {
    const s = routeTakes()
    freshJob("image-to-video")
    const provider = new KieVideoProvider()
    const result = await provider.imageToVideo("https://cdn.example/frame.png", OWN_PROMPT, "seedance-2", undefined, undefined, undefined, { routeJob: { jobId: JOB, jobType: "image-to-video" } })
    expect(result).toMatchObject({ url: "https://route.example/v.mp4", routedVia: "route-1" })
    expect((s.start.mock.calls[0] as unknown[])[1]).toMatchObject({ prompt: expect.stringContaining("breeze") })
    expect(JSON.stringify((s.start.mock.calls[0] as unknown[])[1])).not.toContain("storm")
    expect(h.runKieTask).not.toHaveBeenCalled()
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "alternate-route", mode: "enforce", decision: "rewritten", textReplaced: true, hook: "request" })
    expect(h.stored).toHaveLength(1)
    expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt).toBe(OWN_PROMPT)
  })

  it("a video the check fails: the run's routed end, refunded, before any claim; nothing is sent anywhere", async () => {
    const s = routeTakes()
    freshJob("image-to-video")
    const before = structuredClone(h.rows[JOB])
    const provider = new KieVideoProvider()
    const err = await provider.imageToVideo("https://cdn.example/frame.png", "a rough sea", "seedance-2", undefined, undefined, undefined, { routeJob: { jobId: JOB, jobType: "image-to-video" } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect(err).toMatchObject({ routedFailure: true })
    expect(isDeterministicJobError(err)).toBe(true)
    expect(s.start).not.toHaveBeenCalled()
    expect(h.runKieTask).not.toHaveBeenCalled()
    expect(h.rows[JOB]).toEqual(before)
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "alternate-route", decision: "blocked" })
    expect(h.stored).toEqual([])
  })

  it("an image that waits for room: each start sends the first answer; one check, one copy kept", async () => {
    _setImageRoutePollWaitForTests(1)
    _setImageRouteRoomBackoffForTests([1])
    try {
      h.credits = true
      const s = routeTakes()
      for (const k of Object.keys(h.rows)) delete h.rows[k]
      const input = { provider: "nano-banana-pro", prompt: OWN_PROMPT }
      const stamp = imageRouteStamp(JOB, {
        routeId: "r-img", model: "nano-banana-pro", priceMode: "platform", priceId: "nano-banana-pro:1k",
        requestKey: imageRouteRequestKey(input), quotedUsd: 0.05, baseCredits: 25, heldCredits: 28, waitSec: 600,
      })
      h.rows[JOB] = {
        id: JOB, user_id: USER, job_type: "generate-image", status: "processing", parent_job_id: null,
        provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, reconcile_attempts: 0,
        input_data: { ...input, [IMAGE_ROUTE_STAMP_KEY]: stamp },
      }
      const result = await new KieImageProvider().generateImage(OWN_PROMPT, undefined, "nano-banana-pro", undefined, { imageRouteJob: { jobId: JOB, jobType: "generate-image" } })
      expect(result).toMatchObject({ url: "https://route.example/i.png" })
      expect(s.startImage).toHaveBeenCalledTimes(2)
      for (const call of s.startImage.mock.calls) expect((call as unknown[])[1]).toMatchObject({ prompt: expect.stringContaining("breeze") })
      expect(h.check).toHaveBeenCalledTimes(1)
      expect(h.stored).toHaveLength(1)
      expect(h.runKieTask).not.toHaveBeenCalled()
      expect((h.rows[JOB]!.input_data as Record<string, unknown>).prompt).toBe(OWN_PROMPT)
    } finally {
      _setImageRoutePollWaitForTests(null)
      _setImageRouteRoomBackoffForTests(null)
    }
  })
})
