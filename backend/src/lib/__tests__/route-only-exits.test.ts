/**
 * Every exit to a default provider, closed for a model served only by a route
 * (`routeOnly`, decided 2026-12-21; lib/route-only-models.ts). The list of
 * exits is `ROUTE_ONLY_EXITS`; this file has ONE driver per exit (a
 * `Record` over the exit ids, so a new exit does not compile without its
 * driver) and runs each against the real module, with only the database, the
 * settings, the ledger, the loopback and the failure and refund funnels in
 * memory. Each driver ends in one of the two outcomes the design allows:
 *  - the route's result, or
 *  - a final failure with the hold returned (a deterministic failure the
 *    worker refunds, or the admission's own fail-and-refund);
 * and never a default provider's send: KIE's task client throws if reached,
 * and every driver checks it was not.
 *
 * Driven with the test-only fixtures (the shipped catalog marks no model yet).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

/** The job rows in memory, and the reads and writes made of them. A JSON path (`a->b`, `a->>b`) is read through the row's nested objects. */
const db = vi.hoisted(() => {
  const rows: Record<string, Record<string, unknown>> = {}
  const at = (row: Record<string, unknown>, path: string): unknown =>
    path.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], row)
  const builder = (table: string, patch?: Record<string, unknown>) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = []
    const hits = () => (table === "jobs" ? Object.values(rows).filter((r) => filters.every((f) => f(r))) : [])
    const write = () => {
      const matched = hits()
      for (const r of matched) Object.assign(r, structuredClone(patch))
      return { data: matched.map((r) => ({ id: r.id })), error: null }
    }
    const chain: Record<string, unknown> = {
      eq: (c: string, v: unknown) => (filters.push((r) => at(r, c) === v), chain),
      neq: (c: string, v: unknown) => (filters.push((r) => { const x = at(r, c); return x !== null && x !== undefined && x !== v }), chain),
      is: (c: string, v: unknown) => (filters.push((r) => (at(r, c) ?? null) === v), chain),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(at(r, c))), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => {
        const hit = hits()[0]
        return { data: hit ? structuredClone(hit) : null, error: null }
      },
      single: async () => {
        const hit = hits()[0]
        return hit ? { data: structuredClone(hit), error: null } : { data: null, error: { message: "no row" } }
      },
      select: () => (patch ? Object.assign(Promise.resolve(write()), chain) : chain),
      then: (resolve: (v: unknown) => void) => resolve(patch ? write() : { data: hits().map((r) => structuredClone(r)), error: null }),
    }
    return chain
  }
  return {
    rows,
    from: (table: string) => ({ select: () => builder(table), update: (patch: Record<string, unknown>) => builder(table, patch) }),
  }
})
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: db.from } }))

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  loopback: { ok: true, status: 200, body: {} as Record<string, unknown> } as { ok: boolean; status: number; body: Record<string, unknown> } | "throw",
  loopbackCalls: [] as string[],
  settingsThrow: false,
}))
vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: async () => {
    if (h.settingsThrow) throw new Error("settings unreadable")
    return h.settings
  },
  invalidateSettingsCache: () => {},
  settingsReadFailed: () => false,
}))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("@/services/workflow-engine/loopback-fetch.js", () => ({
  loopbackFetch: async (url: string) => {
    h.loopbackCalls.push(url)
    if (h.loopback === "throw") throw new Error("connection refused")
    const answer = h.loopback
    return { ok: answer.ok, status: answer.status, json: async () => answer.body }
  },
}))

// A default provider's send: KIE's task client. Reaching it is the failure this file exists to catch.
const kie = vi.hoisted(() => ({ send: vi.fn(async () => { throw new Error("a default provider's send was reached") }) }))
vi.mock("@/providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("@/providers/kie/client.js")>()),
  createKieTask: kie.send,
  runKieTask: kie.send,
}))

// The failure and refund funnels an admission's refusal goes through.
const funnels = vi.hoisted(() => ({
  markJobFailedDetailed: vi.fn(async (_jobId: string, _input: Record<string, unknown>) => "flipped" as "flipped" | "missed" | "error"),
  refundJobHoldsConfirmed: vi.fn(async (_jobId: string) => true),
}))
vi.mock("@/lib/job-failure.js", async (orig) => ({ ...(await orig<typeof import("@/lib/job-failure.js")>()), markJobFailedDetailed: funnels.markJobFailedDetailed }))
vi.mock("@/lib/credits-job-lifecycle.js", async (orig) => ({ ...(await orig<typeof import("@/lib/credits-job-lifecycle.js")>()), refundJobHoldsConfirmed: funnels.refundJobHoldsConfirmed }))

// The route's sends: the content check passes every request as it came, and has answered no job's texts.
vi.mock("@/lib/content-check-send.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/content-check-send.js")>()),
  checkSupplierSend: async (_s: string, input: unknown) => input,
  checkSupplierSendOutcome: async (_s: string, input: unknown) => ({ request: input, checked: true }),
}))
vi.mock("@/lib/content-check-replaced.js", () => ({
  answeredTextsMayExist: async () => false,
  jobRequestTextReplaced: async () => false,
  jobsWithWordsWithheld: async () => new Set<string>(),
}))
vi.mock("@/lib/video-route-failures.js", () => ({ noteRouteFailure: vi.fn(async () => {}) }))
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async ({ referenceVideoUrls }: { referenceVideoUrls: string[] }) => referenceVideoUrls.map(() => 2) }))
vi.mock("@/lib/job-cancellation.js", async (orig) => ({ ...(await orig<typeof import("@/lib/job-cancellation.js")>()), getJobId: () => undefined, throwIfJobCancelled: async () => {} }))
// The route ledger in memory.
const ledger = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
vi.mock("@/lib/video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/video-route-ledger.js")>()),
  recordRouteStart: vi.fn(async (jobId: string, send: number, key = "") => {
    if (ledger.rows.some((r) => r.job_id === jobId && r.send === send && r.key === key)) return "exists"
    ledger.rows.push({ job_id: jobId, send, key })
    return "recorded"
  }),
  recordRouteStartRef: vi.fn(async () => {}),
  withdrawRouteStart: vi.fn(async () => true),
  recordRouteTaskOutcome: vi.fn(async () => true),
  recordRouteTask: vi.fn(async () => true),
  readRouteLedger: vi.fn(async () => ({ starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined })),
}))

import { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } from "../../__tests__/helpers/route-only-fixture.js"
import { ROUTE_ONLY_EXITS, ROUTE_ONLY_FAILED_MESSAGE, isRouteOnlyFailure, type RouteOnlyExit } from "../route-only-models.js"
import { _resetPluginServicesForTests, setPluginServices } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "../private-plugins/types.js"
import { isDeterministicJobError } from "../deterministic-job-error.js"
import { ALTERNATE_ROUTE_KEY, ALTERNATE_ROUTE_PROVIDER_KIND } from "../alternate-route-request.js"
import { retryRoutedRunOnDefault } from "../alternate-route.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteRequestKey, videoRouteStamp } from "../video-route-decision.js"
import { IMAGE_ROUTE_STAMP_KEY, imageRouteRequestKey, imageRouteStamp } from "../image-route-decision.js"
import { defaultRunVerdict, defaultSendDecision } from "../default-run-gate.js"
import { routeChoicesFrom } from "../route-choices.js"
import { isRouteCannotTakeRequestError } from "../video-route-refusal.js"
import { defaultVideoRoutePolicy } from "../video-route-policy.js"
import { _resetPlatformRouteServedForTests, admitPlatformRoute, admitPlatformRouteAnywhere } from "../../ee/billing/video-route-platform.js"
import { _resetImageRouteServedForTests, admitPlatformImageRoute, admitPlatformImageRouteAnywhere, imageRoutePriceIdMayRoute } from "../../ee/billing/image-route-admission.js"
import { generateImage, imageToVideo, textToVideo } from "../../providers/router.js"
import { routeOnlyProvider } from "../../providers/route-only/index.js"
import { imageRouteSendable } from "../../providers/kie/image-route-scope.js"
import { pluginGenerateImage, pluginVideoProviderFor } from "../private-plugins/toolkit.js"

const VIDEO = ROUTE_ONLY_FIXTURE_VIDEO
const IMAGE = ROUTE_ONLY_FIXTURE_IMAGE
const VIDEO_PRICE = ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID
const JOB = "33333333-3333-4333-8333-333333333333"
const IMG_JOB = "44444444-4444-4444-8444-444444444444"
const RESULT_URL = "https://out.example/route.mp4"

/** A route service that serves the fixtures; `over` replaces members. */
function routeService(over: Partial<Record<keyof PluginAlternateRoutesService, unknown>> = {}) {
  const s = {
    accepts: vi.fn(() => null),
    start: vi.fn(async () => ({ taskRef: "task-1" })),
    poll: vi.fn(async () => ({ state: "done" as const, resultUrl: RESULT_URL, providerCostUsd: 0.4 })),
    prices: () => [],
    quote: () => ({ billedSeconds: 5, usd: 0.5 }),
    platformRoute: vi.fn(() => ({ routeId: "route-1" }) as unknown),
    platformRouteWanted: () => true,
    startImage: vi.fn(async () => ({ taskRef: "img-1" })),
    pollImage: vi.fn(async () => ({ state: "done" as const, resultUrl: "https://out.example/route.png" })),
    platformRouteImage: vi.fn(() => ({ routeId: "route-img" }) as unknown),
    platformRouteImageWanted: () => true,
    servesRouteOnly: (id: string) => id === VIDEO || id === IMAGE,
    ...over,
  }
  setPluginServices({ alternateRoutes: s as unknown as PluginAlternateRoutesService })
  return s
}

/** A platform-priced decision for the video job, as admission stores it. */
const videoStamp = () => videoRouteStamp(JOB, { route: "alternate", routeId: "route-1", service: "text-to-video" }, {
  model: VIDEO, priceId: VIDEO_PRICE, requestKey: videoRouteRequestKey({ provider: VIDEO }), quotedUsd: 0.5, quotedSec: 5, factor: 1, factorKey: "k", priceMode: "platform",
})

function videoJob(input: Record<string, unknown> = { provider: VIDEO, prompt: "a cat", duration: 5, resolution: "720p" }, over: Record<string, unknown> = {}): void {
  db.rows[JOB] = {
    id: JOB, job_type: "text-to-video", status: "pending", parent_job_id: null, user_id: "u-1",
    provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: null, stop_requested_at: null, usage_log_id: null,
    input_data: input, ...over,
  }
}

function imageJob(input: Record<string, unknown> = { provider: IMAGE, prompt: "a cat", aspectRatio: "1:1" }, over: Record<string, unknown> = {}): void {
  db.rows[IMG_JOB] = {
    id: IMG_JOB, job_type: "generate-image", status: "pending", parent_job_id: null, user_id: "u-1",
    provider_kind: null, provider_task_id: null, usage_log_id: null, input_data: input, ...over,
  }
}

const videoRun = { routeJob: { jobId: JOB, jobType: "text-to-video" as const } }

/** The environment this file runs as (the retry switch lists environments). */
const ENV = "staging"
/** A routed run holding the route's task, as a retry finds it. */
const RETRY_READY_ROW = { status: "processing", provider_kind: ALTERNATE_ROUTE_PROVIDER_KIND, provider_task_id: "alt:task-1" }
/** A routed run's input with every part a retry on the default provider reads: its decision, its route record and a saved default request. */
function retryReadyInput(model: string, priceId: string): Record<string, unknown> {
  const stamp = videoRouteStamp(JOB, { route: "alternate", routeId: "route-1", service: "text-to-video" }, {
    model, priceId, requestKey: videoRouteRequestKey({ provider: model }), quotedUsd: 0.5, quotedSec: 5, factor: 1, factorKey: "k", priceMode: "platform",
  })
  return {
    provider: model,
    [VIDEO_ROUTE_STAMP_KEY]: stamp,
    [ALTERNATE_ROUTE_KEY]: { state: "running", at: Date.now(), routeId: "route-1", taskRef: "task-1", routed: true, send: 1, env: ENV, fallback: { taskModel: model, modelKey: model, body: { prompt: "a cat", duration: 5 } } },
  }
}
const imageRun = { imageRouteJob: { jobId: IMG_JOB, jobType: "generate-image" as const } }

/** The run failed as a final failure with its credits returned, at `exit` when it names one. */
async function failsClosed(p: Promise<unknown>, exit?: RouteOnlyExit): Promise<void> {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err, "the run should have failed").toBeInstanceOf(Error)
  expect(isDeterministicJobError(err)).toBe(true)
  if (exit) {
    expect(isRouteOnlyFailure(err)).toBe(true)
    expect((err as Error).message).toBe(ROUTE_ONLY_FAILED_MESSAGE)
    expect((err as { routeOnlyExit?: string }).routeOnlyExit).toBe(exit)
  }
}

/** The admission failed the job and returned its hold. */
function refusedAndRefunded(out: unknown, jobId: string): void {
  expect(isRouteCannotTakeRequestError(out)).toBe(true)
  expect(funnels.markJobFailedDetailed).toHaveBeenCalledWith(jobId, expect.anything())
  expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(jobId)
}

const DRIVERS: Record<RouteOnlyExit, () => Promise<void>> = {
  "platform-admission-no-route": async () => {
    // No route answered, a watch on a default run, and a refusal: each fails the job and returns its hold.
    for (const answer of [null, { watchKey: "w-1" }, { refuse: true, reason: "unavailable" }]) {
      funnels.markJobFailedDetailed.mockClear()
      funnels.refundJobHoldsConfirmed.mockClear()
      videoJob()
      routeService({ platformRoute: vi.fn(() => answer) })
      refusedAndRefunded(await admitPlatformRoute({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 110 }), JOB)
    }
    // A job type the route is never asked for, refused the same way (no default to stay on).
    funnels.markJobFailedDetailed.mockClear()
    videoJob(undefined, { job_type: "lip-sync-video-x" })
    routeService()
    refusedAndRefunded(await admitPlatformRoute({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 110 }), JOB)
    // A hold with no base to ask the route about (nothing held but add-ons).
    funnels.markJobFailedDetailed.mockClear()
    videoJob()
    routeService()
    refusedAndRefunded(await admitPlatformRoute({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 20, addonCredits: 20 }), JOB)
    // An admission that could not be decided (its settings read threw).
    funnels.markJobFailedDetailed.mockClear()
    videoJob()
    routeService()
    h.settingsThrow = true
    refusedAndRefunded(await admitPlatformRoute({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 110 }), JOB)
    h.settingsThrow = false
    // A run the saved routing prices on the route, which the route-priced admission did not decide.
    funnels.markJobFailedDetailed.mockClear()
    h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { [VIDEO]: { route: "alternate" } } } }
    videoJob()
    routeService()
    refusedAndRefunded(await admitPlatformRoute({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 110 }), JOB)
    h.settings = { ...h.settings, video_route_policy: defaultVideoRoutePolicy() }
    // And the route's id: a platform-priced decision stored on the job.
    videoJob()
    routeService()
    const kept = await admitPlatformRoute({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 110 })
    expect(kept).toMatchObject({ priceMode: "platform", routeId: "route-1", model: VIDEO })
  },

  "orchestrator-admission-not-asked": async () => {
    // A process with no plugins loaded asks its API; a failed ask pauses asking about every other model,
    _resetPluginServicesForTests()
    h.loopback = "throw"
    expect(await admitPlatformRouteAnywhere({ jobId: JOB, priceId: "seedance-2-5:8s:720p", heldCredits: 110 })).toBeNull()
    const asked = h.loopbackCalls.length
    expect(await admitPlatformRouteAnywhere({ jobId: JOB, priceId: "seedance-2-5:8s:720p", heldCredits: 110 })).toBeNull()
    expect(h.loopbackCalls.length).toBe(asked)
    // but never about a model served only by a route.
    h.loopback = { ok: true, status: 200, body: { platform: true } }
    await admitPlatformRouteAnywhere({ jobId: JOB, priceId: VIDEO_PRICE, heldCredits: 110 })
    expect(h.loopbackCalls.length).toBe(asked + 1)
  },

  "image-orchestrator-admission-not-asked": async () => {
    _resetPluginServicesForTests()
    // The platform door answered it serves nothing: asking it pauses,
    h.loopback = { ok: true, status: 200, body: { served: false } }
    await admitPlatformImageRouteAnywhere({ jobId: IMG_JOB, priceId: "nano-banana-pro:2k", heldCredits: 10, jobType: "generate-image" })
    const asked = h.loopbackCalls.length
    await admitPlatformImageRouteAnywhere({ jobId: IMG_JOB, priceId: "nano-banana-pro:2k", heldCredits: 10, jobType: "generate-image" })
    expect(h.loopbackCalls.length).toBe(asked)
    // but a model served only by a route is asked through the pause.
    await admitPlatformImageRouteAnywhere({ jobId: IMG_JOB, priceId: IMAGE, heldCredits: 10, jobType: "generate-image" })
    expect(h.loopbackCalls.length).toBe(asked + 1)
  },

  "route-not-exclusive": async () => {
    const choices = routeChoicesFrom({
      [VIDEO]: { exclusive: false, cannotServe: null },
      "seedance-2-5": { exclusive: false, cannotServe: null },
    })
    expect(choices.fallsBackToDefault("seedance-2-5")).toBe(true)
    expect(choices.fallsBackToDefault(VIDEO)).toBe(false)
  },

  "image-platform-admission-no-route": async () => {
    for (const answer of [null, { watchKey: "w-1" }]) {
      funnels.markJobFailedDetailed.mockClear()
      funnels.refundJobHoldsConfirmed.mockClear()
      imageJob()
      routeService({ platformRouteImage: vi.fn(() => answer) })
      refusedAndRefunded(await admitPlatformImageRoute({ jobId: IMG_JOB, priceId: IMAGE, heldCredits: 10 }), IMG_JOB)
    }
    imageJob()
    routeService()
    expect(await admitPlatformImageRoute({ jobId: IMG_JOB, priceId: IMAGE, heldCredits: 10 })).toMatchObject({ priceMode: "platform", routeId: "route-img", model: IMAGE })
  },

  "router-chain": async () => {
    routeService()
    // Run under a capability of the other kind: refused at the router, nothing sent.
    await failsClosed(generateImage("a cat", VIDEO, [], {}, imageRun), "router-chain")
    await failsClosed(imageToVideo(undefined, IMAGE, "a cat", 5, undefined, {}, videoRun), "router-chain")
    // Its own kind: the route's result, through the route-only provider (never a provider chain).
    videoJob({ provider: VIDEO, [VIDEO_ROUTE_STAMP_KEY]: videoStamp() }, { status: "processing" })
    const out = await textToVideo("a cat", VIDEO, 5, "16:9", {}, videoRun)
    expect(out).toMatchObject({ url: RESULT_URL, routedVia: "route-1" })
  },

  "plugin-render": async () => {
    // A plugin's render with no signed decision (no route token, no job): fails, never KIE's.
    routeService()
    expect(pluginVideoProviderFor(VIDEO)).toBe(routeOnlyProvider)
    expect(pluginVideoProviderFor("seedance-2-5")).not.toBe(routeOnlyProvider)
    await failsClosed(pluginVideoProviderFor(VIDEO).textToVideo("a cat", VIDEO, 5, "16:9", {}, undefined), "send-not-taken")
    // A plugin's image render: no route decision can exist for it, so it fails at once, nothing sent.
    const s = routeService()
    await failsClosed(pluginGenerateImage("a cat", IMAGE), "plugin-render")
    expect(s.startImage).not.toHaveBeenCalled()
  },

  "send-uncarried-setting": async () => {
    const s = routeService()
    videoJob({ provider: VIDEO, [VIDEO_ROUTE_STAMP_KEY]: videoStamp() }, { status: "processing" })
    // A key no rule of lib/route-only-levers.ts knows: never sent unjudged (another model's known
    // setting is dropped instead, and one the model offers is refused before the hold).
    await failsClosed(routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", { brandNewLever: 1 } as never, videoRun), "send-uncarried-setting")
    expect(s.start).not.toHaveBeenCalled()
  },

  "send-not-taken": async () => {
    // No decision on the job (no setting saved): the route was not decided for it.
    routeService()
    videoJob(undefined, { status: "processing" })
    await failsClosed(routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", {}, videoRun), "send-not-taken")
    // A routing setting saved for other models: the same.
    h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
    await failsClosed(routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", {}, videoRun), "send-not-taken")
    // A platform-priced decision, but no route service in this process.
    setPluginServices({})
    videoJob({ provider: VIDEO, [VIDEO_ROUTE_STAMP_KEY]: videoStamp() }, { status: "processing" })
    await failsClosed(routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", {}, videoRun), "send-not-taken")
    // No job stated at all.
    routeService()
    await failsClosed(routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", {}, undefined), "send-not-taken")
  },

  "saved-default-request": async () => {
    // A decided run on the route keeps no default request on its claim: nothing can resend one.
    routeService()
    videoJob({ provider: VIDEO, [VIDEO_ROUTE_STAMP_KEY]: videoStamp() }, { status: "processing" })
    const out = await routeOnlyProvider.textToVideo("a cat", VIDEO, 5, "16:9", {}, videoRun)
    expect(out).toMatchObject({ url: RESULT_URL })
    const record = (db.rows[JOB]!.input_data as Record<string, unknown>)[ALTERNATE_ROUTE_KEY] as Record<string, unknown> | undefined
    expect(record).toBeDefined()
    expect(record).not.toHaveProperty("fallback")
  },

  "routed-retry-on-default": async () => {
    // Everything a retry on the default provider needs is in place: the environment's switch lists
    // this environment, the run is routed and holds the route's task, and a default request is saved.
    routeService()
    h.settings = { ...h.settings, video_route_retry: { environments: [ENV] } }
    // The control: the same run of a model with a default provider IS retried there,
    const control = retryReadyInput("seedance-2-5", "seedance-2-5:8s:720p")
    videoJob(control, RETRY_READY_ROW)
    expect((await retryRoutedRunOnDefault({ jobId: JOB, jobType: "text-to-video", inputData: control, held: "alt:task-1", kind: "failed", by: { where: "worker" } })).retry).toBe(true)
    // and a model served only by a route never is, whatever the route's ending.
    for (const kind of ["start-refused", "start-unanswered", "failed", "expired", "busy"] as const) {
      const input = retryReadyInput(VIDEO, VIDEO_PRICE)
      videoJob(input, RETRY_READY_ROW)
      expect(await retryRoutedRunOnDefault({ jobId: JOB, jobType: "text-to-video", inputData: input, held: "alt:task-1", kind, by: { where: "worker" } })).toEqual({ retry: false })
    }
  },

  "recovery-resend": async () => {
    // The recovery resends only on a retry (closed above) or a saved default request (never saved), and
    // its send asks the default-run gate, closed for such a model.
    routeService()
    h.settings = { ...h.settings, video_route_retry: { environments: [ENV] } }
    const input = retryReadyInput(VIDEO, VIDEO_PRICE)
    videoJob(input, RETRY_READY_ROW)
    expect(await retryRoutedRunOnDefault({ jobId: JOB, jobType: "text-to-video", inputData: input, held: "alt:task-1", kind: "failed", by: { where: "recovery", token: "alt:resending:x" } })).toEqual({ retry: false })
    expect(await defaultSendDecision({ provider: VIDEO, reconcileOpts: videoRun, body: { prompt: "a cat", duration: 5 } })).toBe("closed")
  },

  "default-run-gate": async () => {
    // Closed with or without a route service, asked of none.
    _resetPluginServicesForTests()
    expect(await defaultRunVerdict({ provider: VIDEO, reconcileOpts: videoRun, body: {} })).toBe("closed")
    const defaultRun = vi.fn(() => true)
    routeService({ defaultRunAllowed: defaultRun })
    expect(await defaultRunVerdict({ provider: VIDEO, reconcileOpts: videoRun, body: {} })).toBe("closed")
    expect(defaultRun).not.toHaveBeenCalled()
  },

  "image-send-not-taken": async () => {
    // No decision on the job.
    routeService()
    imageJob()
    await failsClosed(routeOnlyProvider.generateImage("a cat", [], IMAGE, {}, imageRun), "image-send-not-taken")
    // A platform-priced decision, but no route service in this process.
    imageJob({
      provider: IMAGE, prompt: "a cat", aspectRatio: "1:1",
      [IMAGE_ROUTE_STAMP_KEY]: imageRouteStamp(IMG_JOB, { routeId: "route-img", model: IMAGE, priceMode: "platform", priceId: IMAGE, requestKey: imageRouteRequestKey({ provider: IMAGE, prompt: "a cat", aspectRatio: "1:1" }), quotedUsd: 0, baseCredits: 8, heldCredits: 10 }),
    })
    setPluginServices({})
    await failsClosed(routeOnlyProvider.generateImage("a cat", [], IMAGE, {}, imageRun), "image-send-not-taken")
    // No job stated at all.
    routeService()
    await failsClosed(routeOnlyProvider.generateImage("a cat", [], IMAGE, {}, undefined), "image-send-not-taken")
  },

  "image-route-scope": async () => {
    expect(imageRouteSendable(IMAGE)).toBe(true)
    expect(imageRoutePriceIdMayRoute(IMAGE)).toBe(true)
  },
}

let savedEnv: string | undefined
beforeEach(() => {
  savedEnv = process.env.RUNTIME_ENV
  process.env.RUNTIME_ENV = ENV
  for (const k of Object.keys(db.rows)) delete db.rows[k]
  ledger.rows.length = 0
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: defaultVideoRoutePolicy() }
  h.loopback = { ok: true, status: 200, body: {} }
  h.loopbackCalls = []
  h.settingsThrow = false
  kie.send.mockClear()
  funnels.markJobFailedDetailed.mockClear()
  funnels.refundJobHoldsConfirmed.mockClear()
  _resetPluginServicesForTests()
  _resetPlatformRouteServedForTests()
  _resetImageRouteServedForTests()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "info").mockImplementation(() => {})
})

afterEach(() => {
  if (savedEnv === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = savedEnv
  // Whatever the exit, no default provider's send was ever made.
  expect(kie.send).not.toHaveBeenCalled()
  _resetPluginServicesForTests()
  vi.restoreAllMocks()
})

describe("every exit to a default provider is closed for a model served only by a route", () => {
  it("has a driver for every listed exit, and lists every driven exit", () => {
    expect(Object.keys(DRIVERS).sort()).toEqual(ROUTE_ONLY_EXITS.map((e) => e.id).sort())
  })

  it.each(ROUTE_ONLY_EXITS.map((e) => [e.id, e.where] as const))("%s (%s)", async (id) => {
    await DRIVERS[id]()
  })
})
