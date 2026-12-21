// @test-units-by-name names no node type: it drives the five composition routes' model-call deadline (the LLM client mocked)
/**
 * The five synchronous composition routes (after effects, Lottie overlay,
 * motion graphics, video composer, 3D title) used to set their socket's idle
 * timeout to 60 s and then wait on a model call with no limit of its own: an
 * answer slower than that was lost to the caller, while the call ran on and
 * was charged. Each now runs under ONE budget (`holdRouteForWork`): the model
 * call is streamed under the budget's signal and its lanes' `timeoutMs`, and
 * the socket outlasts both. These cases hold, for every route:
 *  - an answer slower than the old 60 s mark is delivered;
 *  - a model that never answers is stopped when the budget runs out, the route
 *    answers 504 `llm_timeout` inside its budget, and nothing is charged
 *    (metered and tier pricing alike);
 *  - on a real HTTP connection the socket's idle timeout is the budget's,
 *    never shorter than the work it waits on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const JOB = "11111111-1111-4111-8111-111111111111"
const LOG = "22222222-2222-4222-8222-222222222222"
const USER = "00000000-0000-4000-8000-000000000001"

const h = vi.hoisted(() => {
  function createChain() {
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "insert", "update", "delete", "eq", "neq", "in", "is", "order", "limit", "gte", "range"]) chain[m] = vi.fn(() => chain)
    chain.single = vi.fn(async () => ({ data: { id: JOB }, error: null }))
    chain.maybeSingle = vi.fn(async () => ({ data: { status: "processing" }, error: null }))
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ data: [{ id: JOB }], error: null }).then(resolve, reject)
    return chain
  }
  return {
    rollback: { value: false },
    from: vi.fn(() => createChain()),
    llmStream: vi.fn(),
    reserveCreditsForJob: vi.fn(async () => ({ usageLogId: LOG })),
    commitCredits: vi.fn(async () => ({ charged: 0, shortfall: 0 })),
    refundCredits: vi.fn(async () => {}),
    markJobFailed: vi.fn(async (_jobId: string, _fields: { error_message?: string }) => true),
  }
})

vi.mock("../../lib/supabase.js", () => ({ supabase: { from: h.from, rpc: vi.fn(), auth: { getUser: vi.fn() } } }))
vi.mock("../../lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/config.js")>()
  return {
    ...actual,
    config: { ...actual.config, EDITION: "cloud", KIE_API_KEY: "kie", ANTHROPIC_API_KEY: "anthropic" },
    hasCredits: () => true,
    isCloud: () => true,
    isCommunity: () => false,
    isBusiness: () => false,
    hasAdmin: () => true,
    llmMeteredPricing: () => !h.rollback.value,
  }
})
vi.mock("../../lib/llm/anthropic-availability.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/llm/anthropic-availability.js")>()),
  claudeLaneConfigured: () => true,
}))
vi.mock("../../middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: h.reserveCreditsForJob,
}))
vi.mock("../../middleware/rate-limit.js", () => ({ rateLimiter: () => async () => {} }))
vi.mock("../../lib/cloud-llm-proxy.js", () => ({ maybeProxyLlmRouteToCloud: vi.fn(async () => false) }))
vi.mock("../../lib/app-settings.js", () => ({ getAppSettings: vi.fn(async () => ({ ai_provider: "kie", cost_markup_percent: 10 })) }))
vi.mock("../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() } }))
vi.mock("../../lib/insert-job.js", () => ({
  insertSyncJob: vi.fn(async () => ({ data: { id: JOB }, error: null })),
  insertJob: vi.fn(async () => ({ data: { id: JOB }, error: null })),
}))
vi.mock("../../lib/reconcile/persistence.js", () => ({
  markProviderCallStart: vi.fn(async () => {}),
  markProviderCallStartIfLive: vi.fn(async () => "started"),
}))
vi.mock("../../lib/job-failure.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/job-failure.js")>()),
  markJobFailed: h.markJobFailed,
}))
vi.mock("../../workers/shared.js", () => ({ markJobCompleted: vi.fn(async () => true), commitJobCredits: vi.fn() }))
vi.mock("../../lib/credits-job-lifecycle.js", () => ({
  commitReservedCreditsForJob: vi.fn(),
  refundReservedCreditsForJob: vi.fn(),
}))
vi.mock("../../ee/billing/credits.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../ee/billing/credits.js")>()),
  CreditsService: { commitCredits: h.commitCredits, refundCredits: h.refundCredits },
}))
vi.mock("../../ee/services/credits.js", () => ({
  CreditsService: { commitCredits: h.commitCredits, refundCredits: h.refundCredits },
}))
vi.mock("../../lib/llm-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/llm-client.js")>()),
  llmStream: h.llmStream,
  llmComplete: vi.fn(async () => { throw new Error("the composition routes stream their call") }),
}))
vi.mock("../../lib/scene-graph-validator.js", () => ({
  validateSceneGraph: () => ({ valid: true, sceneGraph: { tracks: [] }, errors: [], autoFixed: [] }),
}))
vi.mock("../../lib/after-effects-validator.js", () => ({
  validateAfterEffectsPlan: () => ({ valid: true, plan: { effects: [] }, errors: [], autoFixed: [] }),
}))
vi.mock("../../lib/lottie-overlay-validator.js", () => ({
  validateLottieOverlayPlan: () => ({ valid: true, plan: { overlays: [] }, errors: [], autoFixed: [] }),
}))
vi.mock("../../lib/three-d-title-validator.js", () => ({
  validateThreeDTitlePlan: () => ({ valid: true, plan: { title: "t" }, errors: [], autoFixed: [] }),
}))
vi.mock("../../lib/motion-graphics-validator.js", () => ({
  validateMotionGraphicsPlan: () => ({ valid: true, plan: { elements: [] }, errors: [], autoFixed: [] }),
}))

const { LLM_ROUTE_REQUEST_TIMEOUT_MS, ROUTE_AFTER_WORK_MS, ROUTE_SOCKET_MARGIN_MS } = await import("../../lib/llm-route-timeout.js")
const { LOOPBACK_RESPONSE_TIMEOUT_MS } = await import("../../services/workflow-engine/loopback-fetch.js")
const { config } = await import("../../lib/config.js")
type LlmRequest = import("../../lib/llm/types.js").LlmRequest

interface RouteSpec {
  name: string
  url: string
  payload: Record<string, unknown>
  register: (app: FastifyInstance) => Promise<void>
}

const ROUTES: RouteSpec[] = [
  {
    name: "after-effects", url: "/v1/after-effects/generate",
    payload: { prompt: "warm grade", inputVideoUrl: "https://e.com/v.mp4", durationSeconds: 10, userId: USER },
    register: async (app) => (await import("../after-effects-ai.js")).afterEffectsAIRoutes(app),
  },
  {
    name: "lottie-overlay", url: "/v1/lottie-overlay/generate",
    payload: { prompt: "confetti", inputVideoUrl: "https://e.com/v.mp4", durationSeconds: 10, userId: USER },
    register: async (app) => (await import("../lottie-overlay-ai.js")).lottieOverlayAIRoutes(app),
  },
  {
    name: "motion-graphics", url: "/v1/motion-graphics/generate",
    payload: { prompt: "a logo sting", durationSeconds: 5, userId: USER },
    register: async (app) => (await import("../motion-graphics-ai.js")).motionGraphicsAIRoutes(app),
  },
  {
    name: "scene-graph (video composer)", url: "/v1/scene-graph/generate",
    payload: { prompt: "a montage", assets: [{ id: "a", type: "image", url: "https://e.com/i.jpg" }], durationSeconds: 10, userId: USER },
    register: async (app) => (await import("../scene-graph-ai.js")).sceneGraphAIRoutes(app),
  },
  {
    name: "3d-title", url: "/v1/3d-title/generate",
    payload: { prompt: "NODARO", durationSeconds: 5, userId: USER },
    register: async (app) => (await import("../three-d-title-ai.js")).threeDTitleAIRoutes(app),
  },
]

/** The old socket budget, the one that cut every slower answer. */
const OLD_MARK_MS = 60_000
const TOTAL_MS = config.SYNC_ROUTE_DEADLINE_MS
const WORK_MS = TOTAL_MS - ROUTE_AFTER_WORK_MS

function answer(text = "{}") {
  return { text, usage: { inputTokens: 1000, outputTokens: 500 }, lane: "direct-anthropic", creditsUsd: 0.01, providerCost: 0.01 }
}

/**
 * A model call that answers after `ms` (never, when undefined), unless its
 * signal stops it first — as a lane does: the signal's reason is what it throws.
 */
function answersAfter(ms: number | undefined) {
  return (_req: LlmRequest, _onToken: unknown, signal?: AbortSignal) =>
    new Promise((resolve, reject) => {
      const timer = ms === undefined ? undefined : setTimeout(() => resolve(answer()), ms)
      signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
    })
}

/** Until the route reaches its model call (the fake clock moves only after it). */
async function untilTheModelIsCalled(): Promise<void> {
  while (h.llmStream.mock.calls.length === 0) await new Promise((resolve) => setImmediate(resolve))
}

let app: FastifyInstance | undefined

/**
 * The app the route runs in. `internal`: the request is the server's own, as
 * the auth hook marks one whose internal secret matches (`req.isInternalCall`).
 */
async function build(register: RouteSpec["register"], internal = false): Promise<FastifyInstance> {
  const a = Fastify({ logger: false })
  a.addHook("preHandler", async (req) => {
    req.userId = USER
    if (internal) req.isInternalCall = true
  })
  await a.register(async (instance) => { await register(instance) })
  await a.ready()
  return a
}

beforeEach(() => {
  vi.clearAllMocks()
  h.rollback.value = false
})
afterEach(async () => {
  vi.useRealTimers()
  await app?.close()
  app = undefined
})

describe("the composition routes' budget", () => {
  it("defaults to answering inside the about 100 s a proxy in front of the server waits", () => {
    expect(TOTAL_MS).toBe(90_000)
    expect(WORK_MS).toBeGreaterThan(OLD_MARK_MS)
  })
})

describe.each(ROUTES)("$name", (spec) => {
  it("delivers an answer that takes longer than the old 60 s mark", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    h.llmStream.mockImplementation(answersAfter(OLD_MARK_MS + 5_000))
    app = await build(spec.register)
    const pending = app.inject({ method: "POST", url: spec.url, payload: spec.payload })
    await untilTheModelIsCalled()
    await vi.advanceTimersByTimeAsync(OLD_MARK_MS + 5_000)
    const res = await pending
    expect(res.statusCode, res.body).toBe(200)

    // The call is bounded by the route's budget, on every lane and as a whole.
    const [request, , signal] = h.llmStream.mock.calls[0]! as [LlmRequest, unknown, AbortSignal]
    expect(request.timeoutMs).toBeGreaterThan(OLD_MARK_MS)
    expect(request.timeoutMs).toBeLessThanOrEqual(WORK_MS)
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(false)
    expect(h.refundCredits).not.toHaveBeenCalled()
  })

  it("gives the server's own call (a workflow run's loopback) the long-call budget, answered before its reader stops", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    h.llmStream.mockImplementation(answersAfter(TOTAL_MS + 60_000))
    app = await build(spec.register, true)
    const pending = app.inject({ method: "POST", url: spec.url, payload: spec.payload })
    await untilTheModelIsCalled()
    await vi.advanceTimersByTimeAsync(TOTAL_MS + 60_000)
    const res = await pending
    expect(res.statusCode, res.body).toBe(200)
    const [request] = h.llmStream.mock.calls[0]! as [LlmRequest]
    expect(request.timeoutMs).toBeGreaterThan(TOTAL_MS)
    expect(request.timeoutMs).toBeLessThanOrEqual(LLM_ROUTE_REQUEST_TIMEOUT_MS - ROUTE_AFTER_WORK_MS)
    // The route's whole answer lands before the loopback's own limit.
    expect(LLM_ROUTE_REQUEST_TIMEOUT_MS).toBeLessThan(LOOPBACK_RESPONSE_TIMEOUT_MS)
  })

  it("an outside caller's call past its 90 s is stopped, not given the long-call budget", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    h.llmStream.mockImplementation(answersAfter(TOTAL_MS + 60_000))
    app = await build(spec.register, false)
    const pending = app.inject({ method: "POST", url: spec.url, payload: spec.payload })
    await untilTheModelIsCalled()
    await vi.advanceTimersByTimeAsync(TOTAL_MS + 60_000)
    expect((await pending).statusCode).toBe(504)
  })

  for (const pricing of ["metered", "tier"] as const) {
    it(`stops a model that never answers, answers 504 llm_timeout inside its budget, and charges nothing (${pricing})`, async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
      h.rollback.value = pricing === "tier"
      h.llmStream.mockImplementation(answersAfter(undefined))
      app = await build(spec.register)
      let settled = false
      const pending = app.inject({ method: "POST", url: spec.url, payload: spec.payload }).finally(() => { settled = true })
      await untilTheModelIsCalled()

      await vi.advanceTimersByTimeAsync(WORK_MS - 1_000)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      const res = await pending

      expect(res.statusCode, res.body).toBe(504)
      expect(res.json().error.code).toBe("llm_timeout")
      const signal = h.llmStream.mock.calls[0]![2] as AbortSignal
      // Stopped by its deadline, not by a caller: a TimeoutError, which a lane
      // reports as a plain failure that billed nothing.
      expect(signal.aborted).toBe(true)
      expect((signal.reason as Error).name).toBe("TimeoutError")
      expect(h.refundCredits).toHaveBeenCalledWith(LOG)
      expect(h.commitCredits).not.toHaveBeenCalled()
      expect(h.markJobFailed).toHaveBeenCalled()
      expect(String(h.markJobFailed.mock.calls[0]![1]?.error_message)).not.toMatch(/charged/)
    })
  }
})

describe("on a real HTTP connection", () => {
  it("the socket waits longer than the work it holds (the old 60 s cut is gone)", async () => {
    const spec = ROUTES[0]!
    const seen: { socketTimeout?: number; workMs?: number } = {}
    const a = Fastify({ logger: false })
    let socket: { timeout?: number } | undefined
    a.addHook("preHandler", async (req) => {
      req.userId = USER
      socket = req.raw.socket
    })
    h.llmStream.mockImplementation(async (req: LlmRequest) => {
      seen.socketTimeout = socket?.timeout
      seen.workMs = req.timeoutMs
      return answer()
    })
    await a.register(async (instance) => { await spec.register(instance) })
    app = a
    const address = await a.listen({ port: 0, host: "127.0.0.1" })
    const res = await fetch(`${address}${spec.url}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(spec.payload),
      signal: AbortSignal.timeout(scaledTimeout(10_000)),
    })
    expect(res.status, await res.clone().text()).toBe(200)
    expect(seen.workMs).toBeGreaterThan(OLD_MARK_MS)
    expect(seen.socketTimeout).toBe(seen.workMs! + ROUTE_AFTER_WORK_MS + ROUTE_SOCKET_MARGIN_MS)
    expect(seen.socketTimeout).toBeGreaterThan(OLD_MARK_MS)
  })
})
