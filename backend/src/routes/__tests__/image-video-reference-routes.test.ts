/**
 * `referenceVideoUrls` on POST /v1/generate-image and POST /v1/image-to-image
 * (decided 2026-12-23): a request whose run cannot use its video is refused,
 * with the rule's sentence, BEFORE the credit check (nothing is held or
 * queued); a usable one reads the file once and queues the link for the
 * worker. Generate Image's mask is its own composite, never the model's, so a
 * mask there does not bar a video; Modify Image's does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  guardCalls: [] as string[],
  readProbeSource: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-123" } }, error: null }) },
  },
}))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) }, redis: {} }))
vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async (req: { url: string }) => { h.guardCalls.push(req.url) },
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "usage-1", creditsReserved: 1, watermark: false }),
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/llm-client.js", () => ({ llmComplete: vi.fn() }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test", CHARACTER_LORA_ROUTING_ENABLED: true },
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
vi.mock("@/lib/image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/image-source-size.js")>()),
  probeImageDisplaySize: vi.fn().mockResolvedValue({ width: 1024, height: 1024 }),
}))
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/video/ffmpeg-utils.js")>()),
  readProbeSource: h.readProbeSource,
}))

import { generateImageRoutes } from "../generate-image.js"
import { imageToImageRoutes } from "../image-to-image.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"

const USER = "00000000-0000-4000-8000-000000000001"
const CLIP = "https://cdn.example.com/clip.mp4"
const SRC = "https://cdn.example.com/photo.png"
const MASK = "https://cdn.example.com/mask.png"
let app: FastifyInstance

/** ffprobe's answer for a file: a 30 s MP4 of 12 MB with a picture, unless told otherwise. */
function probeAnswer(format: Record<string, string> = {}): string {
  return JSON.stringify({
    format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "30", size: "12000000", ...format },
    streams: [{ codec_type: "video", width: 1280, height: 720, disposition: { attached_pic: 0 } }],
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  h.guardCalls.length = 0
  h.readProbeSource.mockReset()
  h.readProbeSource.mockImplementation(async (url: string, read: (input: string, p: unknown) => Promise<string>) =>
    read(url, { inputArgs: [], run: async () => probeAnswer() }),
  )
  const single = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
  const insert = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) })
  vi.mocked(supabase.from).mockReturnValue({ insert } as never)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (typeof body?.userId === "string") req.userId = body.userId
  })
  await app.register(async (instance) => {
    await generateImageRoutes(instance)
    await imageToImageRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const post = (url: string, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url, payload: { userId: USER, ...payload } })
const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1] as Record<string, unknown> | undefined

describe("POST /v1/generate-image — a video reference", () => {
  it("one readable video on Nano Banana 3 is read once and queued for the worker", async () => {
    const res = await post("/v1/generate-image", { prompt: "a dancer, in the motion of the clip", provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(200)
    expect(h.readProbeSource).toHaveBeenCalledTimes(1)
    expect(queued()?.referenceVideoUrls).toEqual([CLIP])
  })

  it("a model that takes no video is refused before the credit check, naming it", async () => {
    const res = await post("/v1/generate-image", { prompt: "a dancer", provider: "nano-banana-2", referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({
      code: "video_reference_not_supported",
      message: "Nano Banana 2 takes no video reference; only Nano Banana 3 does. Remove the video or choose Nano Banana 3. Nothing was charged.",
    })
    expect(h.guardCalls).toEqual([])
    expect(videoQueue.add).not.toHaveBeenCalled()
    expect(h.readProbeSource).not.toHaveBeenCalled()
  })

  it("a run on several models where one takes no video is refused whole, naming that one", async () => {
    const res = await post("/v1/generate-image", { prompt: "a dancer", models: ["nano-banana-3", "nano-banana-2"], referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_reference_not_supported")
    expect(res.json().error.message).toContain("Nano Banana 2 takes no video reference")
    expect(h.guardCalls).toEqual([])
  })

  it("a YouTube page is refused, pointing to the Video URL node", async () => {
    const res = await post("/v1/generate-image", { prompt: "a dancer", provider: "nano-banana-3", referenceVideoUrls: ["https://www.youtube.com/watch?v=abc123def45"] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_reference_page_link")
    expect(res.json().error.message).toContain("Video URL node")
  })

  it("a file over 10 minutes is refused after the one read, before the credit check", async () => {
    h.readProbeSource.mockImplementation(async (url: string, read: (input: string, p: unknown) => Promise<string>) =>
      read(url, { inputArgs: [], run: async () => probeAnswer({ duration: "726" }) }),
    )
    const res = await post("/v1/generate-image", { prompt: "a dancer", provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({
      code: "video_reference_too_long",
      message: "Nano Banana 3 takes a video of up to 10 minutes; this one runs 12:06. Trim it first. Nothing was charged.",
    })
    expect(h.guardCalls).toEqual([])
  })

  it("more than one video is the check's own refusal, before the credit check, on both routes", async () => {
    for (const [url, extra] of [["/v1/generate-image", {}], ["/v1/image-to-image", { imageUrl: SRC }]] as const) {
      const res = await post(url, { prompt: "a dancer", provider: "nano-banana-3", ...extra, referenceVideoUrls: [CLIP, CLIP] })
      expect(res.statusCode, url).toBe(400)
      expect(res.json().error, url).toEqual({
        code: "too_many_video_references",
        message: "Nano Banana 3 takes one video reference; 2 are given. Keep one. Nothing was charged.",
      })
    }
    // On a model that takes none, that is the refusal that names it.
    const none = await post("/v1/generate-image", { prompt: "a dancer", provider: "nano-banana-2", referenceVideoUrls: [CLIP, CLIP] })
    expect(none.json().error.code).toBe("video_reference_not_supported")
    expect(h.guardCalls).toEqual([])
    expect(videoQueue.add).not.toHaveBeenCalled()
    expect(h.readProbeSource).not.toHaveBeenCalled()
  })

  it("a file that cannot be read is video_reference_unreadable (400); a read that could not run is the retryable 503", async () => {
    h.readProbeSource.mockImplementationOnce(async (url: string, read: (input: string, p: unknown) => Promise<string>) =>
      read(url, { inputArgs: [], run: async () => "not json" }),
    )
    const unreadable = await post("/v1/generate-image", { prompt: "a dancer", provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
    expect(unreadable.statusCode).toBe(400)
    expect(unreadable.json().error.code).toBe("video_reference_unreadable")

    h.readProbeSource.mockRejectedValueOnce(Object.assign(new Error("ffprobe was not started"), { notStarted: true }))
    const notRun = await post("/v1/image-to-image", { imageUrl: SRC, prompt: "x", provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
    expect(notRun.statusCode).toBe(503)
    expect(notRun.json().error.code).toBe("probe_unavailable")
    expect(h.guardCalls).toEqual([])
  })

  it("Generate Image's mask is its own composite, so it does not bar a video", async () => {
    const res = await post("/v1/generate-image", {
      prompt: "a dancer", provider: "nano-banana-3", baseImageUrl: SRC, maskUrl: MASK, referenceVideoUrls: [CLIP],
    })
    expect(res.statusCode).toBe(200)
    expect(queued()?.referenceVideoUrls).toEqual([CLIP])
  })
})

describe("POST /v1/image-to-image — a video reference", () => {
  it("one readable video on Nano Banana 3 is queued for the worker", async () => {
    const res = await post("/v1/image-to-image", { imageUrl: SRC, prompt: "the dancer's pose from the clip", provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(200)
    expect(queued()?.referenceVideoUrls).toEqual([CLIP])
  })

  it("a mask beside a video is refused before the credit check", async () => {
    const res = await post("/v1/image-to-image", { imageUrl: SRC, prompt: "x", provider: "nano-banana-3", maskUrl: MASK, referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({
      code: "video_reference_with_mask",
      message: "Nano Banana 3 cannot use a video together with a mask. Remove the mask or the video. Nothing was charged.",
    })
    expect(h.guardCalls).toEqual([])
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("an edit model that takes no video is refused, naming it", async () => {
    const res = await post("/v1/image-to-image", { imageUrl: SRC, prompt: "x", provider: "gpt-image-2-6-flare-i2i", referenceVideoUrls: [CLIP] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_reference_not_supported")
    expect(h.guardCalls).toEqual([])
  })

  it("no video: the request runs as before, and nothing is read", async () => {
    const res = await post("/v1/image-to-image", { imageUrl: SRC, prompt: "x", provider: "nano-banana-3" })
    expect(res.statusCode).toBe(200)
    expect(h.readProbeSource).not.toHaveBeenCalled()
    expect(queued()).not.toHaveProperty("referenceVideoUrls")
  })
})
