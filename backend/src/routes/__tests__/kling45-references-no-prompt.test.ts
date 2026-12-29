import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * Kling 4.5 Preview with reference pictures and no prompt, on both direct
 * routes: refused BEFORE the credit reservation, also when the request
 * carries a field its handler writes prompt text from and that text turns out
 * empty. The prechecks cannot know that yet, so each handler asks again once
 * its final prompt and picture list are settled.
 */

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return {
    supabase: {
      from: mockFrom,
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-123" } },
          error: null,
        }),
      },
    },
  }
})

vi.mock("@/lib/queue.js", () => ({
  videoQueue: {
    add: vi.fn().mockResolvedValue({ id: "queue-job-1" }),
  },
  redis: {},
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({
    usageLogId: "usage-1",
    creditsReserved: 1,
    watermark: false,
  }),
}))

// The voiced path computes the audio addon in the route handler body via
// getModelCreditBaseCost (creditGuard's computeCredits is bypassed by the mock
// above). Stub it so the addon math is deterministic and never touches the DB.
vi.mock("@/ee/billing/credits.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, getModelCreditBaseCost: vi.fn().mockResolvedValue({ creditCost: 4 }) }
})

vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, probeMediaDuration: vi.fn(), probeMediaFormatAndDuration: vi.fn() }
})

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  // Flag off: the voiced add-on reads the flat dialogue row (the mocked 4), as today.
  speechLengthPricingEnabled: () => false,
}))

vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})

vi.mock("@/lib/video-schemas.js", async () => {
  const { z } = await import("zod")
  return {
    shotsSchema: z.array(z.object({ prompt: z.string(), duration: z.number() })),
    elementsSchema: z.array(z.object({ name: z.string() })),
  }
})

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { generateVideoRoutes } from "../generate-video.js"
import { textToVideoRoutes } from "../text-to-video.js"
import { supabase } from "../../lib/supabase.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (body?.userId && typeof body.userId === "string") {
      req.userId = body.userId
      req.userRole = undefined
    }
  })
  await app.register(async (instance) => {
    await generateVideoRoutes(instance)
    await textToVideoRoutes(instance)
  })
  await app.ready()
  const mockSingle = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
  const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
  const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
  vi.mocked(supabase.from).mockReturnValue({ insert: mockInsert } as never)
})

afterEach(async () => {
  await app.close()
})

const PICTURE = "https://cdn.example/ref.png"
const BASE = { userId: "00000000-0000-4000-8000-000000000001", provider: "kling-4-5-preview", duration: 5, referenceImageUrls: [PICTURE] }
const NEEDS_PROMPT = /needs a prompt/

const post = (url: string, body: Record<string, unknown>) => app.inject({ method: "POST", url, payload: body })

describe("POST /v1/generate-video: Kling 4.5 Preview reference pictures with no prompt", () => {
  it("refuses a request whose described references write no prompt text, before any reservation", async () => {
    const res = await post("/v1/generate-video", { ...BASE, describedReferences: [{ name: "", description: "" }] })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toMatch(NEEDS_PROMPT)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })

  it("refuses the same beside a start frame", async () => {
    const res = await post("/v1/generate-video", { ...BASE, imageUrl: "https://cdn.example/start.png", describedReferences: [{ name: "", description: "" }] })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json().error.message).toMatch(NEEDS_PROMPT)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })

  it("takes the pictures with a prompt, and a promptless request whose references do write the prompt", async () => {
    const withPrompt = await post("/v1/generate-video", { ...BASE, prompt: "@image_1 walks in" })
    expect(withPrompt.statusCode, withPrompt.body).toBe(200)
    const written = await post("/v1/generate-video", { ...BASE, describedReferences: [{ name: "coat", description: "a long red coat" }] })
    expect(written.statusCode, written.body).toBe(200)
    expect(reserveCreditsForJob).toHaveBeenCalledTimes(2)
  })
})

describe("POST /v1/text-to-video: Kling 4.5 Preview reference pictures with a blank prompt", () => {
  it("refuses a blank prompt beside described references that write nothing, before any reservation", async () => {
    const res = await post("/v1/text-to-video", { ...BASE, prompt: "   ", describedReferences: [{ name: "", description: "" }] })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json().error.message).toMatch(NEEDS_PROMPT)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })

  it("takes the pictures with a prompt", async () => {
    const res = await post("/v1/text-to-video", { ...BASE, prompt: "@image_1 walks in" })
    expect(res.statusCode, res.body).toBe(200)
    expect(reserveCreditsForJob).toHaveBeenCalledTimes(1)
  })
})
