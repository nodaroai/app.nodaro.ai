import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { anthropicClientFrom } from "../../test/anthropic-stream-double.js"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return { supabase: { from: mockFrom } }
})

// D6: metered is the default; the rollback switch restores the tier billing.
const pricing = vi.hoisted(() => ({ rollback: false }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", ANTHROPIC_API_KEY: "test-key", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, hasAdmin: () => true,
  llmMeteredPricing: () => !pricing.rollback,
}))
// The metered hold and charge are marked up at the global 10%.
// R38: the metered sync stamp is a CAS — a live row here (its own suite: sync-llm-call-start.test.ts).
vi.mock("@/lib/reconcile/persistence.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/reconcile/persistence.js")>()),
  markProviderCallStartIfLive: vi.fn(async () => "started"),
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: vi.fn(async () => ({ cost_markup_percent: 10 })) }))

vi.mock("@/lib/queue.js", () => ({
  videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) },
  redis: {},
}))

// Capture the resolver fn passed to creditGuard so we can unit-assert the
// engine-aware credit-id mapping without changing the route's surface.
const creditGuardResolvers: Array<(req: { body: unknown }) => string> = []
vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: (resolver: (req: { body: unknown }) => string) => {
    creditGuardResolvers.push(resolver)
    return async () => {}
  },
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "usage-1" }),
}))

vi.mock("@/middleware/rate-limit.js", () => ({ rateLimiter: () => async () => {} }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))

vi.mock("@/ee/billing/credits.js", () => ({
  CreditsService: { commitCredits: vi.fn().mockResolvedValue(undefined), refundCredits: vi.fn().mockResolvedValue(undefined) },
}))

vi.mock("@/lib/anthropic.js", () => ({
  getAnthropicClient: vi.fn(),
  CLAUDE_MODEL: "claude-sonnet-4-5-20250929",
}))

vi.mock("@/lib/json-utils.js", () => ({
  extractJsonFromAIResponse: vi.fn((text: string) => text),
}))

vi.mock("@/lib/motion-graphics-validator.js", () => ({
  validateMotionGraphicsPlan: vi.fn(),
}))

vi.mock("@/prompts/motion-graphics-system.js", () => ({
  MOTION_GRAPHICS_SYSTEM_PROMPT: "test system prompt",
}))

vi.mock("@/lib/aspect-dimensions.js", () => ({
  ASPECT_DIMENSIONS: { "16:9": { width: 1920, height: 1080 }, "9:16": { width: 1080, height: 1920 } },
}))

import { motionGraphicsAIRoutes } from "../motion-graphics-ai.js"
import { supabase } from "../../lib/supabase.js"
import { CreditsService } from "../../ee/billing/credits.js"
import { getAnthropicClient } from "../../lib/anthropic.js"
import { validateMotionGraphicsPlan } from "../../lib/motion-graphics-validator.js"
import { videoQueue } from "../../lib/queue.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { buildLottieRequest } from "../../lib/lottie-request.js"
import { llmHoldForCalls } from "../../ee/billing/llm-billing-impl.js"

let app: FastifyInstance

const VALID_PAYLOAD = {
  prompt: "animated lower third",
  durationSeconds: 10,
  userId: "00000000-0000-4000-8000-000000000001",
}

const MOCK_MOTION_PLAN = { elements: [{ type: "lower-third", text: "Hello" }] } as never

const MOCK_ANTHROPIC_RESPONSE = {
  content: [{ type: "text", text: JSON.stringify(MOCK_MOTION_PLAN) }],
  usage: { input_tokens: 100, output_tokens: 200 },
}

beforeEach(async () => {
  vi.clearAllMocks()
  pricing.rollback = false
  creditGuardResolvers.length = 0
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req, reply) => {
    req.raw.setTimeout = (() => {}) as never
    reply.raw.setTimeout = (() => {}) as never
    const body = req.body as Record<string, unknown> | undefined
    if (body?.userId && typeof body.userId === "string") {
      req.userId = body.userId
      req.userRole = undefined
    }
  })
  await app.register(async (instance) => { await motionGraphicsAIRoutes(instance) })
  await app.ready()

  const mockSingle = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
  const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
  const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
  // A thenable chain: a completion awaits .eq(); markJobFailed's CAS goes on
  // with .in("status", …).select("id").
  const updateChain: Record<string, unknown> = { then: (r: (v: unknown) => unknown) => r({ data: null, error: null }) }
  const mockEq = vi.fn(() => updateChain)
  updateChain.eq = mockEq
  updateChain.in = vi.fn(() => updateChain)
  updateChain.select = vi.fn(() => updateChain)
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
  vi.mocked(supabase.from).mockReturnValue({ insert: mockInsert, update: mockUpdate } as never)

  const mockCreate = vi.fn().mockResolvedValue(MOCK_ANTHROPIC_RESPONSE)
  vi.mocked(getAnthropicClient).mockReturnValue(anthropicClientFrom(mockCreate) as never)

  vi.mocked(validateMotionGraphicsPlan).mockReturnValue({
    valid: true, plan: MOCK_MOTION_PLAN, errors: [], autoFixed: [],
  })
})

afterEach(async () => { await app.close() })

describe("POST /v1/motion-graphics/generate", () => {
  // The elements cases below assert today's tier billing (commit / refund of
  // the reserved tier): they run under the rollback, byte-identical. The
  // metered cases are in their own block.
  beforeEach(() => {
    pricing.rollback = true
  })

  it("returns 400 when prompt is missing", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/motion-graphics/generate",
      payload: { durationSeconds: 10, userId: "00000000-0000-4000-8000-000000000001" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 400 when durationSeconds exceeds max of 60", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/motion-graphics/generate",
      payload: { prompt: "test", durationSeconds: 61, userId: "00000000-0000-4000-8000-000000000001" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 400 when userId is invalid", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/motion-graphics/generate",
      payload: { prompt: "test", durationSeconds: 10, userId: "bad" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 503 when ANTHROPIC_API_KEY is not set", async () => {
    const { config } = await import("../../lib/config.js")
    const original = config.ANTHROPIC_API_KEY
    ;(config as Record<string, unknown>).ANTHROPIC_API_KEY = ""
    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    ;(config as Record<string, unknown>).ANTHROPIC_API_KEY = original
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("provider_unavailable")
  })

  it("returns 500 when job insert fails", async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: null, error: { message: "DB error" } })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
    vi.mocked(supabase.from).mockReturnValue({ insert: mockInsert } as never)

    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
  })

  it("returns 200 with motionPlan on happy path", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobId).toBe("job-1")
    expect(body.motionPlan).toEqual(MOCK_MOTION_PLAN)
    expect(body.validationErrors).toEqual([])
    expect(CreditsService.commitCredits).toHaveBeenCalledWith("usage-1")
  })

  it("returns 502 when Claude API throws", async () => {
    const mockCreate = vi.fn().mockRejectedValue(new Error("API error"))
    vi.mocked(getAnthropicClient).mockReturnValue(anthropicClientFrom(mockCreate) as never)

    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(502)
    expect(res.json().error.code).toBe("llm_error")
    expect(CreditsService.refundCredits).toHaveBeenCalledWith("usage-1")
  })

  it("returns 502 when AI returns invalid JSON", async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "not json" }],
      usage: { input_tokens: 100, output_tokens: 200 },
    })
    vi.mocked(getAnthropicClient).mockReturnValue(anthropicClientFrom(mockCreate) as never)
    const { extractJsonFromAIResponse } = await import("../../lib/json-utils.js")
    vi.mocked(extractJsonFromAIResponse).mockReturnValueOnce("not json")

    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(502)
    expect(CreditsService.refundCredits).toHaveBeenCalledWith("usage-1")
  })

  it("returns autoFixes when validator auto-fixes issues", async () => {
    vi.mocked(validateMotionGraphicsPlan).mockReturnValueOnce({
      valid: true, plan: MOCK_MOTION_PLAN, errors: [], autoFixed: ["fixed element duration"],
    })

    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(200)
    expect(res.json().autoFixes).toEqual(["fixed element duration"])
  })

  it("accepts optional backgroundColor", async () => {
    const payload = { ...VALID_PAYLOAD, backgroundColor: "#FF0000" }
    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload })
    expect(res.statusCode).toBe(200)
  })
})

describe("POST /v1/motion-graphics/generate — engine=lottie (async enqueue)", () => {
  const LOTTIE_PAYLOAD = {
    prompt: "animated lower third",
    durationSeconds: 5,
    aspectRatio: "16:9",
    userId: "00000000-0000-4000-8000-000000000001",
    engine: "lottie" as const,
  }

  it("returns 200 with jobId only and enqueues a motion-graphics-lottie worker job", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/motion-graphics/generate",
      payload: LOTTIE_PAYLOAD,
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobId).toBe("job-1")
    // Async path: NO inline motionPlan / validation result returned by the route.
    expect(body.motionPlan).toBeUndefined()
    expect(body.validationErrors).toBeUndefined()
    expect(body.autoFixes).toBeUndefined()

    expect(videoQueue.add).toHaveBeenCalledTimes(1)
    expect(videoQueue.add).toHaveBeenCalledWith("motion-graphics-lottie", {
      jobId: "job-1",
      prompt: "animated lower third",
      fps: 30,
      width: 1920,
      height: 1080,
      // 5s × 30fps = 150 frames (computed exactly like the elements path).
      durationInFrames: 150,
      backgroundColor: "#00000000",
      llmModel: "claude-sonnet-5.5",
      advanced: { advancedMode: undefined, temperature: undefined, maxTokens: undefined },
      previousSids: undefined,
      usageLogId: "usage-1",
    })
  })

  it("does not call the LLM and does not write a completed job from the route", async () => {
    const mockCreate = vi.fn()
    vi.mocked(getAnthropicClient).mockReturnValue(anthropicClientFrom(mockCreate) as never)

    await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: LOTTIE_PAYLOAD })

    // The model call routes through the Anthropic client — never invoked on the
    // async lottie path (the worker handles the LLM call).
    expect(mockCreate).not.toHaveBeenCalled()
    expect(validateMotionGraphicsPlan).not.toHaveBeenCalled()
    expect(CreditsService.commitCredits).not.toHaveBeenCalled()
    // The route never updates the job to a terminal status — only inserts it.
    // (app_settings is the 4b routing-prefs READ inside shouldProxyLlmToCloud,
    // not a job write.)
    const fromCalls = vi.mocked(supabase.from).mock.calls
    expect(fromCalls.every(([table]) => table === "jobs" || table === "app_settings")).toBe(true)
  })

  it("forwards previousSids to the enqueued payload", async () => {
    await app.inject({
      method: "POST",
      url: "/v1/motion-graphics/generate",
      payload: { ...LOTTIE_PAYLOAD, previousSids: ["a", "b"] },
    })

    expect(videoQueue.add).toHaveBeenCalledWith(
      "motion-graphics-lottie",
      expect.objectContaining({ previousSids: ["a", "b"] }),
    )
  })

  it("returns 400 when previousSids exceeds the max of 40", async () => {
    const previousSids = Array.from({ length: 41 }, (_, i) => `sid-${i}`)
    const res = await app.inject({
      method: "POST",
      url: "/v1/motion-graphics/generate",
      payload: { ...LOTTIE_PAYLOAD, previousSids },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("metered: reserves the hold of the worker's FIRST attempt under motion-graphics-lottie:<model>", async () => {
    await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: LOTTIE_PAYLOAD })
    const enqueued = vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
    const request = buildLottieRequest(enqueued as never)
    const { chargeId, holdCredits } = await llmHoldForCalls("motion-graphics-lottie", [{ modelId: request.modelId, request }])
    expect(chargeId).toBe("motion-graphics-lottie:claude-sonnet-5.5")
    expect(reserveCreditsForJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), "job-1", chargeId, { holdCredits })
  })

  it("rollback: reserves the tier id exactly as before", async () => {
    pricing.rollback = true
    await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: LOTTIE_PAYLOAD })
    expect(reserveCreditsForJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), "job-1", "motion-graphics-lottie")
    expect(vi.mocked(reserveCreditsForJob).mock.calls[0]).toHaveLength(4)
  })

  it("respects an explicit llmModel (economy tier → :economy credit id)", async () => {
    await app.inject({
      method: "POST",
      url: "/v1/motion-graphics/generate",
      payload: { ...LOTTIE_PAYLOAD, llmModel: "gemini-3-flash" },
    })

    expect(videoQueue.add).toHaveBeenCalledWith(
      "motion-graphics-lottie",
      expect.objectContaining({ llmModel: "gemini-3-flash" }),
    )
  })
})

describe("motion-graphics creditGuard resolver (engine-aware)", () => {
  it("maps engine=lottie to a motion-graphics-lottie credit id and {} to motion-graphics", () => {
    expect(creditGuardResolvers).toHaveLength(1)
    const resolver = creditGuardResolvers[0]
    expect(resolver({ body: { engine: "lottie" } })).toMatch(/^motion-graphics-lottie/)
    expect(resolver({ body: {} })).toBe("motion-graphics")
    expect(resolver({ body: undefined })).toBe("motion-graphics")
    // explicit elements engine still maps to the base feature
    expect(resolver({ body: { engine: "elements" } })).toBe("motion-graphics")
  })
})

describe("POST /v1/motion-graphics/generate — elements, metered (D1, C3)", () => {
  beforeEach(() => {
    vi.mocked(CreditsService.commitCredits).mockResolvedValue({ charged: 5, shortfall: 0 } as never)
  })

  it("holds the request it sends under motion-graphics:<model>, writes the output, settles the actual, THEN completes", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(200)
    expect(reserveCreditsForJob).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), "job-1", "motion-graphics:claude-sonnet-5.5", { holdCredits: expect.any(Number) },
    )
    // The actual — never the reserved tier whole.
    expect(CreditsService.commitCredits).toHaveBeenCalledWith("usage-1", expect.any(Number), { collectOverHold: true })
    const updates = vi.mocked(supabase.from).mock.results
      .map((r) => (r.value as { update: ReturnType<typeof vi.fn> }).update)
      .flatMap((u) => u.mock.calls.map((c) => c[0] as Record<string, unknown>))
    const outputWrite = updates.findIndex((u) => u.output_data !== undefined && u.status === undefined)
    const terminal = updates.findIndex((u) => u.status === "completed")
    expect(outputWrite).toBeGreaterThanOrEqual(0)
    expect(terminal).toBeGreaterThan(outputWrite)
    expect(updates[terminal]).not.toHaveProperty("output_data")
    expect(CreditsService.refundCredits).not.toHaveBeenCalled()
  })

  it("an unconfirmed settle leaves the job non-terminal for the sweep, and still answers", async () => {
    vi.mocked(CreditsService.commitCredits).mockResolvedValue(undefined as never)
    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(200)
    const updates = vi.mocked(supabase.from).mock.results
      .map((r) => (r.value as { update: ReturnType<typeof vi.fn> }).update)
      .flatMap((u) => u.mock.calls.map((c) => c[0] as Record<string, unknown>))
    expect(updates.some((u) => u.status === "completed")).toBe(false)
  })

  it("a billed answer that fails to parse is CHARGED (not refunded) and the failure says so", async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "not json" }],
      usage: { input_tokens: 100, output_tokens: 200 },
    })
    vi.mocked(getAnthropicClient).mockReturnValue(anthropicClientFrom(mockCreate) as never)
    const { extractJsonFromAIResponse } = await import("../../lib/json-utils.js")
    vi.mocked(extractJsonFromAIResponse).mockReturnValueOnce("not json")

    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(502)
    expect(CreditsService.commitCredits).toHaveBeenCalledWith("usage-1", expect.any(Number), { collectOverHold: true })
    expect(CreditsService.refundCredits).not.toHaveBeenCalled()
    const updates = vi.mocked(supabase.from).mock.results
      .map((r) => (r.value as { update: ReturnType<typeof vi.fn> }).update)
      .flatMap((u) => u.mock.calls.map((c) => c[0] as Record<string, unknown>))
    const failed = updates.find((u) => u.status === "failed")
    expect(String(failed?.error_message)).toMatch(/charged/)
    // output_data.error is kept: written before the settle (which merges its ledger beside it), never replaced after.
    const errorWrite = updates.findIndex((u) => (u.output_data as { error?: unknown } | undefined)?.error !== undefined && u.status === undefined)
    expect(errorWrite).toBeGreaterThanOrEqual(0)
    expect(errorWrite).toBeLessThan(updates.indexOf(failed!))
    expect(failed).not.toHaveProperty("output_data")
  })

  it("a call that billed nothing (the API threw) is refunded", async () => {
    const mockCreate = vi.fn().mockRejectedValue(new Error("API error"))
    vi.mocked(getAnthropicClient).mockReturnValue(anthropicClientFrom(mockCreate) as never)
    const res = await app.inject({ method: "POST", url: "/v1/motion-graphics/generate", payload: VALID_PAYLOAD })
    expect(res.statusCode).toBe(502)
    expect(CreditsService.refundCredits).toHaveBeenCalledWith("usage-1")
    expect(CreditsService.commitCredits).not.toHaveBeenCalled()
  })
})
