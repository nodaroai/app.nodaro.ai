import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import (mirrors generate-video.test.ts)
// ---------------------------------------------------------------------------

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

// Every source clip here is 8 s long, read with no network.
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async () => 8,
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { generateVideoRoutes } from "../generate-video.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()

  app = Fastify({ logger: false })

  // Bypass auth — set userId from request body for protected routes
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (body?.userId && typeof body.userId === "string") {
      req.userId = body.userId
      req.userRole = undefined
    }
  })

  await app.register(async (instance) => {
    await generateVideoRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Helper — mirrors generate-video.test.ts mockJobInsert
// ---------------------------------------------------------------------------

function mockJobInsert(result: { data: unknown; error: unknown }) {
  const mockSingle = vi.fn().mockResolvedValue(result)
  const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
  const mockInsert = vi.fn().mockReturnValue({ select: mockSelect })
  const mockFrom = vi.mocked(supabase.from)
  mockFrom.mockReturnValue({ insert: mockInsert } as never)
  return { mockFrom, mockInsert, mockSelect, mockSingle }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /v1/generate-video — gemini-omni-video V2V", () => {
  // 1. V2V request with referenceVideoUrls and NO imageUrl should NOT 400 "imageUrl is required"
  it("accepts gemini V2V with referenceVideoUrls and no imageUrl", async () => {
    mockJobInsert({ data: { id: "job-1" }, error: null })

    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "gemini-omni-video",
        referenceVideoUrls: ["https://example.com/v.mp4"],
        prompt: "edit it",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().jobId).toBeTruthy()
  })

  // 2. Trim window > 10 seconds should 400 with validation_error
  it("rejects trim window > 10 seconds", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "gemini-omni-video",
        imageUrl: "https://example.com/i.png",
        videoTrimStart: 0,
        videoTrimEnd: 12,
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  // 3. Valid trim window (0–8) is accepted and payload threaded to queue
  it("accepts valid trim window and threads it to the queue payload", async () => {
    mockJobInsert({ data: { id: "job-2" }, error: null })

    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "gemini-omni-video",
        referenceVideoUrls: ["https://example.com/v.mp4"],
        videoTrimStart: 0,
        videoTrimEnd: 8,
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(200)

    const queueCall = vi.mocked(videoQueue.add).mock.calls[0]
    expect(queueCall).toBeDefined()
    const queuePayload = queueCall[1] as Record<string, unknown>
    expect(queuePayload.videoTrimStart).toBe(0)
    expect(queuePayload.videoTrimEnd).toBe(8)
  })

  // 4. No imageUrl AND no reference arrays → still 400, validation_error
  //    (gemini-omni-video has a t2v mode, so this is "wrong lane", not
  //    image_required — see backend/src/lib/video-image-required.ts)
  it("still rejects gemini-omni-video with no imageUrl and no refs", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "gemini-omni-video",
        prompt: "make a video",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toContain("/v1/text-to-video")
  })

  // 5. One-sided over-window rejected: videoTrimEnd:30 alone (→ 0..30) must be 400
  it("rejects one-sided videoTrimEnd=30 (effective window 0..30 > 10)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "gemini-omni-video",
        referenceVideoUrls: ["https://example.com/v.mp4"],
        videoTrimEnd: 30,
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
  })

  // 6. One-sided valid: videoTrimStart:5 alone (→ 5..15 = 10s window) must be accepted
  it("accepts one-sided videoTrimStart=5 (effective window 5..15 = 10s, valid)", async () => {
    mockJobInsert({ data: { id: "job-3" }, error: null })

    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "gemini-omni-video",
        referenceVideoUrls: ["https://example.com/v.mp4"],
        videoTrimStart: 5,
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().jobId).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// The references-only exemption from the missing-imageUrl 400 is CATALOG-driven
// (VIDEO_REF_LIMITS_BY_PROVIDER), not a hardcoded provider pair. These cases
// pin that a model gets the exemption purely by declaring caps — the sibling
// SKU and the Wan family inherit it with no route edit.
// ---------------------------------------------------------------------------

describe("POST /v1/generate-video — catalog-driven references-only exemption", () => {
  for (const provider of ["gemini-omni-flash", "wan-3", "wan-3-prime"]) {
    it(`${provider}: reference videos with no imageUrl are accepted`, async () => {
      mockJobInsert({ data: { id: `job-${provider}` }, error: null })

      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-video",
        payload: {
          provider,
          referenceVideoUrls: ["https://example.com/v.mp4"],
          prompt: "edit it",
          userId: "00000000-0000-4000-8000-000000000001",
        },
      })

      expect(res.statusCode, JSON.stringify(res.json())).toBe(200)
      expect(res.json().jobId).toBeTruthy()
    })

    it(`${provider}: still rejects with neither an imageUrl nor any refs`, async () => {
      const res = await app.inject({
        method: "POST",
        url: "/v1/generate-video",
        payload: {
          provider,
          prompt: "make a video",
          userId: "00000000-0000-4000-8000-000000000001",
        },
      })

      expect(res.statusCode).toBe(400)
      // All three providers here have a t2v mode, so this is "wrong lane"
      // (validation_error), not image_required.
      expect(res.json().error.code).toBe("validation_error")
      expect(res.json().error.message).toContain("/v1/text-to-video")
    })
  }

  it("wan-3 threads its adaptive aspect + 30s duration through to the queue payload", async () => {
    mockJobInsert({ data: { id: "job-wan-30" }, error: null })

    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "wan-3",
        imageUrl: "https://example.com/first.png",
        prompt: "slow dolly",
        aspectRatio: "adaptive",
        duration: 30,
        resolution: "1080p",
        userId: "00000000-0000-4000-8000-000000000001",
      },
    })

    expect(res.statusCode, JSON.stringify(res.json())).toBe(200)
    const queuePayload = vi.mocked(videoQueue.add).mock.calls[0]?.[1] as Record<string, unknown>
    expect(queuePayload.aspectRatio).toBe("adaptive")
    expect(queuePayload.duration).toBe(30)
    expect(queuePayload.resolution).toBe("1080p")
  })
})

// Gemini Omni takes one source clip, and 7 input places between its pictures
// and that clip, which takes 2. A request over that used to be held and then
// refused by the model's own request builder, every time.
describe("POST /v1/generate-video: more inputs than a Gemini Omni run takes", () => {
  const CLIP = "https://example.com/v.mp4"
  const pictures = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/p${i + 1}.png`)
  const run = (payload: Record<string, unknown>) => {
    const { mockInsert } = mockJobInsert({ data: { id: "job-1" }, error: null })
    return app
      .inject({ method: "POST", url: "/v1/generate-video", payload: { prompt: "a slow pan", userId: "00000000-0000-4000-8000-000000000001", ...payload } })
      .then((res) => ({ res, mockInsert }))
  }

  it.each([
    ["gemini-omni-video", { referenceImageUrls: pictures(9) }, "takes at most 7 reference images; this request sends 9. Remove 2."],
    // A plain list is sent as given, repeats included.
    ["gemini-omni-video", { referenceImageUrls: Array(8).fill("https://example.com/p1.png") }, "this request sends 8. Remove 1."],
    ["gemini-omni-flash", { referenceImageUrls: pictures(6), referenceVideoUrls: [CLIP] }, "takes at most 5 reference images beside a source video"],
    // Connected pictures are cut to 7 when they are sent, still too many beside a clip: all of them are counted.
    ["gemini-omni-video", { connectedReferences: pictures(9).map((url, i) => ({ id: `r${i}`, defaultName: `Ref ${i}`, source: "wired-image", url })), referenceVideoUrls: [CLIP] }, "takes at most 5 reference images beside a source video, which takes 2 of its 7 input places; this request sends 9. Remove 4."],
    ["gemini-omni-video", { referenceVideoUrls: [CLIP, "https://example.com/v2.mp4"] }, "takes at most 1 reference video (the clip it edits); this request sends 2. Remove 1."],
    ["gemini-omni-flash", { referenceVideoUrls: [CLIP, "https://example.com/v2.mp4"], imageUrl: "https://example.com/i.png" }, "takes at most 1 reference video"],
    ["gemini-omni-flash-1-2", { referenceVideoUrls: [CLIP, "https://example.com/v2.mp4"] }, "takes at most 1 reference video"],
    ["gemini-omni-video", { referenceVideoUrls: [CLIP, "https://example.com/v2.mp4"], characterReferences: [{ imageUrl: "https://example.com/c.png", description: "a woman in red" }] }, "takes at most 1 reference video"],
  ])("%s with %j is refused before a job is made", async (provider, inputs, sentence) => {
    const { res, mockInsert } = await run({ provider, ...inputs })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "too_many_references", message: expect.stringContaining(sentence) })
    expect(mockInsert).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it.each([
    ["7 pictures", { provider: "gemini-omni-video", referenceImageUrls: pictures(7) }],
    ["5 pictures and a source clip", { provider: "gemini-omni-flash", referenceImageUrls: pictures(5), referenceVideoUrls: [CLIP] }],
    // Cut to fit on the way to the model, as before: beside a start frame, on Flash 1.2, and where the request builds the list.
    ["a start frame and 9 pictures", { provider: "gemini-omni-video", imageUrl: "https://example.com/i.png", referenceImageUrls: pictures(9) }],
    ["9 pictures on Flash 1.2", { provider: "gemini-omni-flash-1-2", referenceImageUrls: pictures(9) }],
    ["9 pictures one of which the prompt names", { provider: "gemini-omni-video", prompt: "{image:1} walks in", referenceImageUrls: pictures(9) }],
    ["9 connected pictures", { provider: "gemini-omni-video", connectedReferences: pictures(9).map((url, i) => ({ id: `r${i}`, defaultName: `Ref ${i}`, source: "wired-image", url })) }],
  ])("%s runs", async (_name, body) => {
    const { res } = await run(body)
    expect(res.statusCode, res.body).toBe(200)
    expect(videoQueue.add).toHaveBeenCalledTimes(1)
  })
})
