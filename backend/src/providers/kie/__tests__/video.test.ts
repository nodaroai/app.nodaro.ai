import { KIE_VIDEO_SEND } from "../content-check-fields.js"
import { describe, it, expect, vi, beforeEach } from "vitest"

// ---------------------------------------------------------------------------
// Hoisted mocks — must be defined before vi.mock() calls
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockRunKieTask = vi.fn()
  const mockRunVeoTask = vi.fn()
  const mockCreateSanitizedError = vi.fn(
    (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  )
  const mockKling3Generate = vi.fn()
  const mockUploadBufferToR2 = vi.fn()
  const mockSafeFetch = vi.fn()
  // Mutable so a test can simulate a PNG / oversized image driving conversion.
  const sharpMeta: { format: string; width: number; height: number } = {
    format: "jpeg",
    width: 1024,
    height: 1024,
  }
  return {
    mockRunKieTask,
    mockRunVeoTask,
    mockCreateSanitizedError,
    mockKling3Generate,
    mockUploadBufferToR2,
    mockSafeFetch,
    sharpMeta,
  }
})

vi.mock("../client.js", () => ({
  runKieTask: mocks.mockRunKieTask,
  runVeoTask: mocks.mockRunVeoTask,
  createSanitizedError: mocks.mockCreateSanitizedError,
  MAX_POLL_ATTEMPTS_VIDEO: 120,
}))

vi.mock("../kling3-client.js", () => ({
  kling3Generate: mocks.mockKling3Generate,
}))

const lumaMocks = vi.hoisted(() => ({ runLumaModifyTask: vi.fn() }))
vi.mock("../luma-client.js", () => ({ runLumaModifyTask: lumaMocks.runLumaModifyTask }))

vi.mock("../models.js", async () => {
  const actual = await vi.importActual<typeof import("../models.js")>("../models.js")
  return actual
})

// Spread the real module: ensureImageForProvider now keys converted inputs
// with the job-scratch writers (lib/job-scratch.ts), which read more of
// storage than the upload: a replace-everything mock would leave it undefined.
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: mocks.mockUploadBufferToR2,
}))

// ensureImageForProvider now downloads via safeFetch (SSRF guard) instead of
// global fetch — mock it to return a tiny fake buffer.
vi.mock("../../../lib/safe-fetch.js", () => ({
  safeFetch: mocks.mockSafeFetch,
}))

// Neutralize the audio-trim helpers so ensureAudioDuration (used by lipSync /
// lipSyncVideo) is a no-op: getVideoDuration returns a short duration so the
// original audio URL passes through without download/ffmpeg/upload.
vi.mock("../../video/ffmpeg-utils.js", () => ({
  downloadFile: vi.fn().mockResolvedValue(undefined),
  getVideoDuration: vi.fn().mockResolvedValue(10),
  createWorkDir: vi.fn().mockResolvedValue("/tmp/lip-sync-test"),
  cleanupWorkDir: vi.fn().mockResolvedValue(undefined),
  runFfmpeg: vi.fn().mockResolvedValue(undefined),
}))

// Mock sharp so ensureImageForProvider doesn't need real image data. The chain
// is intentionally permissive — resize/jpeg return `this`, toBuffer returns a
// tiny fake JPEG — so the conversion path can run without real image bytes.
// The mocked download is not a real file, so the metadata walker would rightly
// refuse to vouch for it and strip it; these tests are about where URLs go.
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("sharp", () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {}
    chain.metadata = () => Promise.resolve({ ...mocks.sharpMeta })
    // .rotate() honours EXIF orientation before the re-encode drops it.
    chain.rotate = () => chain
    chain.resize = () => chain
    chain.jpeg = () => chain
    chain.webp = () => chain
    chain.png = () => chain
    chain.toBuffer = () => Promise.resolve(Buffer.from("converted-jpeg-data"))
    return chain
  }
  const mockSharp = () => makeChain()
  mockSharp.default = mockSharp
  return { default: mockSharp }
})

// ---------------------------------------------------------------------------
// Import class under test
// ---------------------------------------------------------------------------

import { KieVideoProvider } from "../video.js"
import { KIE_CREDIT_USD, KIE_MOTION_TRANSFER_MODELS, KIE_VIDEO_MODELS, KIE_VIDEO_TO_VIDEO_MODELS } from "../models.js"

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let provider: KieVideoProvider

beforeEach(() => {
  vi.clearAllMocks()
  // Reset the sharp metadata to "small JPEG" — i.e. nothing to convert.
  Object.assign(mocks.sharpMeta, { format: "jpeg", width: 1024, height: 1024 })
  mocks.mockUploadBufferToR2.mockResolvedValue(
    "https://cdn.nodaro.ai/images/provider-converted-test.jpg",
  )
  // Mock safeFetch for ensureImageForProvider (returns a tiny fake buffer)
  mocks.mockSafeFetch.mockResolvedValue({
    ok: true,
    status: 200,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)),
  })
  mocks.mockRunKieTask.mockResolvedValue({
    resultJson: { resultUrls: ["https://cdn.kie.ai/video.mp4"] },
  })
  mocks.mockRunVeoTask.mockResolvedValue({
    resultJson: { resultUrls: ["https://cdn.kie.ai/veo-video.mp4"] },
  })
  mocks.mockKling3Generate.mockImplementation(async (params: { duration?: string; sound?: boolean }) => ({
    taskId: "k3",
    videoUrl: "https://cdn.kie.ai/kling3-video.mp4",
    rawRecordInfo: { data: { state: "success" } },
    durationSec: Number(params.duration ?? 5),
    sound: params.sound ?? true,
  }))
  provider = new KieVideoProvider()
})

// ---------------------------------------------------------------------------
// imageToVideo
// ---------------------------------------------------------------------------

describe("KieVideoProvider.imageToVideo", () => {
  it("throws for unsupported model", async () => {
    await expect(
      provider.imageToVideo("https://img.png", "prompt", "nonexistent-model"),
    ).rejects.toThrow()
    expect(mocks.mockCreateSanitizedError).toHaveBeenCalledWith(
      expect.stringContaining("nonexistent-model"),
      "Video generation",
    )
  })

  it("uses correct KIE model ID for minimax", async () => {
    await provider.imageToVideo("https://img.png", "cinematic", "minimax")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      "hailuo/02-image-to-video-pro",
      expect.any(Object),
      KIE_VIDEO_SEND,
      120,
      undefined,
      expect.objectContaining({ modelKey: "minimax" }),
    )
  })

  it("uses correct KIE model ID for kling", async () => {
    await provider.imageToVideo("https://img.png", "cinematic", "kling")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      "kling-2.6/image-to-video",
      expect.any(Object),
      KIE_VIDEO_SEND,
      120,
      undefined,
      expect.objectContaining({ modelKey: "kling" }),
    )
  })

  it("calls runVeoTask for veo3 (not runKieTask)", async () => {
    const result = await provider.imageToVideo("https://img.png", "cinematic", "veo3")
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3",
      "cinematic",
      ["https://img.png"],
      expect.objectContaining({ aspectRatio: undefined, seed: undefined }),
      expect.objectContaining({ modelKey: "veo3" }),
    )
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(result.url).toBe("https://cdn.kie.ai/veo-video.mp4")
    expect(result.cost).toBe(1.25)
    expect(result.costBasis).toBe("list_price")
  })

  it("VEO records the task's bill when its record states one, and logs that figure", async () => {
    mocks.mockRunVeoTask.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://cdn.kie.ai/veo-video.mp4"] }, rawRecordInfo: { data: { creditsConsumed: 200 } } })
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const result = await provider.imageToVideo("https://img.png", "cinematic", "veo3")
    const logged = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("VEO Video completed"))
    log.mockRestore()
    expect(result.cost).toBeCloseTo(200 * KIE_CREDIT_USD, 10)
    expect(result.costBasis).toBe("provider_bill")
    expect(logged).toContain(`cost: $${(200 * KIE_CREDIT_USD).toFixed(4)}`)
  })

  it("calls runVeoTask for veo3.1", async () => {
    await provider.imageToVideo("https://img.png", "cinematic", "veo3.1")
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_fast",
      "cinematic",
      ["https://img.png"],
      expect.objectContaining({ aspectRatio: undefined, seed: undefined }),
      expect.objectContaining({ modelKey: "veo3.1" }),
    )
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
  })

  it("passes correct duration for kling 5s", async () => {
    await provider.imageToVideo("https://img.png", "cinematic", "kling", 5)
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.duration).toBe("5")
  })

  it("passes correct duration for kling 10s", async () => {
    await provider.imageToVideo("https://img.png", "cinematic", "kling", 10)
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.duration).toBe("10")
  })

  it("handles end frame for minimax (end_image_url)", async () => {
    await provider.imageToVideo(
      "https://start.png",
      "cinematic",
      "minimax",
      undefined,
      "https://end.png",
    )
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.end_image_url).toBe("https://end.png")
  })

  it("handles end frame for kling-turbo (tail_image_url)", async () => {
    await provider.imageToVideo(
      "https://start.png",
      "cinematic",
      "kling-turbo",
      undefined,
      "https://end.png",
    )
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.tail_image_url).toBe("https://end.png")
  })

  it("uses image_url for minimax (single URL, not array)", async () => {
    await provider.imageToVideo("https://img.png", "test", "minimax")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.image_url).toBe("https://img.png")
    expect(input.image_urls).toBeUndefined()
  })

  it("uses image_urls array for kling", async () => {
    await provider.imageToVideo("https://img.png", "test", "kling")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.image_urls).toEqual(["https://img.png"])
  })

  it("calls kling3Generate for kling-3.0", async () => {
    const result = await provider.imageToVideo(
      "https://img.png",
      "cinematic",
      "kling-3.0",
    )
    expect(mocks.mockKling3Generate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "cinematic",
        imageUrls: ["https://img.png"],
      }),
      expect.objectContaining({ modelKey: "kling-3.0" }),
    )
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(result.url).toBe("https://cdn.kie.ai/kling3-video.mp4")
    // No bill on the record: KIE's listed rate, 5 s 1080p with sound (30.2 cr/s).
    expect(result.cost).toBeCloseTo(30.2 * 5 * 0.005, 10)
  })

  it("kling-3.0 records the task's own bill when its record states one", async () => {
    mocks.mockKling3Generate.mockResolvedValueOnce({
      taskId: "k3", videoUrl: "https://cdn.kie.ai/kling3-video.mp4",
      rawRecordInfo: { data: { state: "success", creditsConsumed: 101 } }, durationSec: 5, sound: false,
    })
    const result = await provider.imageToVideo("https://img.png", "cinematic", "kling-3.0", 5, undefined, { sound: false })
    expect(result.cost).toBeCloseTo(0.505, 10)
  })

  it.each([
    [{ mode: "std" }, "std", 15.1],
    [{ mode: "4K" }, "4K", 75.5],
    [{ resolution: "720P" }, "std", 15.1],
    [{ resolution: "1080P" }, "pro", 20.2],
    [{ mode: "pro", resolution: "720P" }, "pro", 20.2],
    [{}, "pro", 20.2],
  ])("kling-3.0 renders %o at mode %s, and lists its rate", async (levers, mode, rate) => {
    const result = await provider.imageToVideo("https://img.png", "cinematic", "kling-3.0", 5, undefined, { sound: false, ...levers })
    expect(mocks.mockKling3Generate.mock.calls.at(-1)![0].mode).toBe(mode)
    expect(result.cost).toBeCloseTo(rate * 5 * 0.005, 10)
  })

  it("handles end frame for seedance-2-mini via last_frame_url", async () => {
    await provider.imageToVideo(
      "https://start.png",
      "cinematic",
      "seedance-2-mini",
      undefined,
      "https://end.png",
    )
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    // Seedance 2 sends the end frame as last_frame_url, NOT a generic end_frame param
    expect(input.last_frame_url).toBe("https://end.png")
    expect(input.input_urls).toBeUndefined()
    expect(input.end_frame).toBeUndefined()
    expect(input.end_image_url).toBeUndefined()
    expect(input.tail_image_url).toBeUndefined()
  })

  // veo3.1 (KIE `veo3_fast`), NOT `veo3`: KIE serves reference-to-video on the
  // Fast and Lite SKUs only — see the "VEO Quality has no reference mode"
  // describe block below.
  it("veo3.1 sends REFERENCE_2_VIDEO generationType when explicitly set", async () => {
    await provider.imageToVideo(
      "https://placeholder.png",
      "cinematic scene",
      "veo3.1",
      undefined,
      undefined,
      {
        referenceImageUrls: ["https://ref1.png", "https://ref2.png"],
        generationType: "REFERENCE_2_VIDEO",
      },
    )
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_fast",
      "cinematic scene",
      ["https://ref1.png", "https://ref2.png"],
      expect.objectContaining({ generationType: "REFERENCE_2_VIDEO" }),
      expect.objectContaining({ modelKey: "veo3.1" }),
    )
  })

  it("veo3.1 caps reference images at 3 in reference mode", async () => {
    await provider.imageToVideo(
      "https://placeholder.png",
      "cinematic scene",
      "veo3.1",
      undefined,
      undefined,
      {
        referenceImageUrls: ["https://r1.png", "https://r2.png", "https://r3.png", "https://r4.png"],
        generationType: "REFERENCE_2_VIDEO",
      },
    )
    const imageUrls = mocks.mockRunVeoTask.mock.calls[0][2]
    expect(imageUrls).toHaveLength(3)
  })

  it("grok-i2v merges referenceImageUrls then the start frame into image_urls (max 7), bound in @image(n)", async () => {
    await provider.imageToVideo(
      "https://start.png",
      "animate",
      "grok-i2v",
      6,
      undefined,
      { referenceImageUrls: ["https://ref1.png", "https://ref2.png", "https://ref3.png"] },
    )
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        image_urls: ["https://ref1.png", "https://ref2.png", "https://ref3.png", "https://start.png"],
      }),
      KIE_VIDEO_SEND,
      expect.any(Number),
      undefined,
      expect.objectContaining({ modelKey: "grok-i2v" }),
    )
    const prompt = mocks.mockRunKieTask.mock.calls[0][1].prompt as string
    expect(prompt).toContain("Use @image(4) as the opening (first) frame of the video.")
    expect(prompt).toContain("@image(1) through @image(3) are identity references")
  })

  it("grok-i2v caps merged image_urls at 7 total", async () => {
    const refs = Array.from({ length: 8 }, (_, i) => `https://ref${i}.png`)
    await provider.imageToVideo(
      "https://start.png",
      "animate",
      "grok-i2v",
      6,
      undefined,
      { referenceImageUrls: refs },
    )
    const callArgs = mocks.mockRunKieTask.mock.calls[0][1]
    expect(callArgs.image_urls).toHaveLength(7)
    // The start frame is kept (explicit intent) after six references.
    expect(callArgs.image_urls.at(-1)).toBe("https://start.png")
    expect(callArgs.image_urls[0]).toBe("https://ref0.png")
  })

  it("returns correct cost for each model", async () => {
    const r1 = await provider.imageToVideo("https://img.png", "test", "minimax")
    expect(r1.cost).toBe(0.285)

    vi.clearAllMocks()
    mocks.mockRunKieTask.mockResolvedValue({
      resultJson: { resultUrls: ["https://cdn.kie.ai/video.mp4"] },
    })
    const r2 = await provider.imageToVideo("https://img.png", "test", "kling-turbo")
    expect(r2.cost).toBe(0.21)
  })

  // -------------------------------------------------------------------------
  // Input image normalization (Hailuo/MiniMax 500s on big RGBA PNGs; every
  // i2v model gets the >2048px cap regardless).
  // -------------------------------------------------------------------------

  it("re-encodes a large RGBA PNG to JPEG before sending to hailuo-2.3", async () => {
    Object.assign(mocks.sharpMeta, { format: "png", width: 2752, height: 1536 })
    mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.nodaro.ai/images/conv-h23.jpg")
    await provider.imageToVideo("https://cdn.nodaro.ai/images/orig.png", "test", "hailuo-2.3")
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledOnce()
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.image_url).toBe("https://cdn.nodaro.ai/images/conv-h23.jpg")
  })

  it("re-encodes a large RGBA PNG to JPEG before sending to hailuo-2.3-pro", async () => {
    Object.assign(mocks.sharpMeta, { format: "png", width: 3000, height: 2000 })
    mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.nodaro.ai/images/conv-h23pro.jpg")
    await provider.imageToVideo("https://cdn.nodaro.ai/images/orig.png", "test", "hailuo-2.3-pro")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.image_url).toBe("https://cdn.nodaro.ai/images/conv-h23pro.jpg")
  })

  it("passes an already-small JPEG through unchanged for hailuo-2.3", async () => {
    // beforeEach leaves sharpMeta as a 1024×1024 JPEG — nothing to do.
    await provider.imageToVideo("https://cdn.nodaro.ai/images/small.jpg", "test", "hailuo-2.3")
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.image_url).toBe("https://cdn.nodaro.ai/images/small.jpg")
  })

  it("downscales an oversized image even for a non-Hailuo provider (kling)", async () => {
    Object.assign(mocks.sharpMeta, { format: "jpeg", width: 4096, height: 2160 })
    mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.nodaro.ai/images/conv-kling.jpg")
    await provider.imageToVideo("https://cdn.nodaro.ai/images/big.jpg", "test", "kling")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect((input.image_urls as string[])[0]).toBe("https://cdn.nodaro.ai/images/conv-kling.jpg")
  })

  it("does not touch input images for VEO (separate endpoint)", async () => {
    Object.assign(mocks.sharpMeta, { format: "png", width: 4096, height: 4096 })
    await provider.imageToVideo("https://cdn.nodaro.ai/images/big.png", "test", "veo3")
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3",
      "test",
      ["https://cdn.nodaro.ai/images/big.png"],
      expect.any(Object),
      expect.objectContaining({ modelKey: "veo3" }),
    )
  })
})

// ---------------------------------------------------------------------------
// textToVideo
// ---------------------------------------------------------------------------

describe("KieVideoProvider.textToVideo", () => {
  it("sends prompt and uses correct model for minimax", async () => {
    const result = await provider.textToVideo("a sunset scene", "minimax")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      "hailuo/02-text-to-video-pro",
      expect.objectContaining({ prompt: "a sunset scene" }),
      KIE_VIDEO_SEND,
      120,
      undefined,
      expect.objectContaining({ modelKey: "minimax" }),
    )
    expect(result.url).toBe("https://cdn.kie.ai/video.mp4")
    expect(result.cost).toBe(0.285)
  })

  it("throws for unsupported model", async () => {
    await expect(
      provider.textToVideo("test", "nonexistent-model"),
    ).rejects.toThrow()
    expect(mocks.mockCreateSanitizedError).toHaveBeenCalledWith(
      expect.stringContaining("nonexistent-model"),
      "Video generation",
    )
  })

  it("calls runVeoTask for veo3", async () => {
    const result = await provider.textToVideo("space exploration", "veo3")
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3",
      "space exploration",
      undefined,
      expect.objectContaining({ aspectRatio: undefined, seed: undefined }),
      expect.objectContaining({ modelKey: "veo3" }),
    )
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(result.url).toBe("https://cdn.kie.ai/veo-video.mp4")
    expect(result.cost).toBe(1.25)
  })

  it("passes aspect ratio when provided", async () => {
    await provider.textToVideo("test prompt", "minimax", undefined, "9:16")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.aspect_ratio).toBe("9:16")
  })

  it("veo3.1 t2v forwards reference images as imageUrls with REFERENCE_2_VIDEO", async () => {
    // Ref-only runs (no start frame) dispatch down the t2v path with
    // referenceImageUrls forwarded — a ref-capable VEO SKU must receive them
    // as imageUrls with an explicit REFERENCE_2_VIDEO generationType (a bare
    // single image would otherwise be misread as an IMAGE_2_VIDEO start frame).
    await provider.textToVideo("space exploration", "veo3.1", undefined, undefined, {
      referenceImageUrls: ["https://cdn.example/ref1.png", "https://cdn.example/ref2.png"],
    })
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_fast",
      "space exploration",
      ["https://cdn.example/ref1.png", "https://cdn.example/ref2.png"],
      expect.objectContaining({ generationType: "REFERENCE_2_VIDEO" }),
      expect.objectContaining({ modelKey: "veo3.1" }),
    )
  })

  it("veo3.1 t2v caps reference images at 3 (VEO limit)", async () => {
    await provider.textToVideo("space exploration", "veo3.1", undefined, undefined, {
      referenceImageUrls: ["u1", "u2", "u3", "u4", "u5"].map((n) => `https://cdn.example/${n}.png`),
    })
    const passedUrls = mocks.mockRunVeoTask.mock.calls[0][2] as string[]
    expect(passedUrls).toHaveLength(3)
  })

  it("calls kling3Generate for kling-3.0 (no imageUrls)", async () => {
    const result = await provider.textToVideo("cinematic", "kling-3.0")
    expect(mocks.mockKling3Generate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "cinematic",
      }),
      expect.objectContaining({ modelKey: "kling-3.0" }),
    )
    // textToVideo for kling-3.0 should NOT pass imageUrls
    const callArgs = mocks.mockKling3Generate.mock.calls[0][0]
    expect(callArgs.imageUrls).toBeUndefined()
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(result.cost).toBeCloseTo(30.2 * 5 * 0.005, 10)
  })
})

// ---------------------------------------------------------------------------
// lipSyncVideo (video-to-video dubbing — volcengine)
// ---------------------------------------------------------------------------

describe("KieVideoProvider.lipSyncVideo", () => {
  it("builds the Volcengine payload: video_url + audio_url + mode, NO image_url / prompt", async () => {
    await provider.lipSyncVideo(
      "https://clip.mp4",
      "https://speech.mp3",
      { mode: "basic", separateVocal: true, openScenedet: true },
      "volcengine-lipsync",
      10,
    )
    const [model, input] = mocks.mockRunKieTask.mock.calls[0]
    expect(model).toBe("volcengine/video-to-video-lip-sync")
    expect(input.video_url).toBe("https://clip.mp4")
    expect(input.audio_url).toBe("https://speech.mp3")
    expect(input.mode).toBe("basic")
    expect(input.separate_vocal).toBe(true)
    expect(input.open_scenedet).toBe(true)
    // Volcengine is video-to-video — it must NOT receive the image-path params.
    expect(input.image_url).toBeUndefined()
    expect(input.prompt).toBeUndefined()
  })

  it("defaults mode to 'lite' and omits unset toggles", async () => {
    await provider.lipSyncVideo(
      "https://clip.mp4",
      "https://speech.mp3",
      {},
      "volcengine-lipsync",
      10,
    )
    const input = mocks.mockRunKieTask.mock.calls[0][1]
    expect(input.mode).toBe("lite")
    expect(input.separate_vocal).toBeUndefined()
    expect(input.open_scenedet).toBeUndefined()
    expect(input.align_audio).toBeUndefined()
    expect(input.templ_start_seconds).toBeUndefined()
  })

  it("rejects a non-video-input provider", async () => {
    await expect(
      provider.lipSyncVideo("https://clip.mp4", "https://speech.mp3", {}, "kling-avatar", 10),
    ).rejects.toThrow()
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// VEO i2v identity references (2026-08-15): frames and reference ingredients
// share ONE ≤3 imageUrls array whose meaning flips with generationType — so
// an anchored call carrying referenceImageUrls flips to REFERENCE_2_VIDEO
// with the anchor in seat 1, prose-bound as the opening frame. Pre-change
// the refs were silently dropped: the last recast model whose keyframes
// calls rendered identity-blind.
// ---------------------------------------------------------------------------

describe("imageToVideo — veo3.1 identity references", () => {
  it("refs flip the call to REFERENCE_2_VIDEO: [...refs, anchor] capped at 3, binding in the prompt", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3.1", 8, undefined, {
      referenceImageUrls: ["https://r2/r1.png", "https://r2/r2.png", "https://r2/r3.png"],
    })
    const [, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    // Frames-after-references convention: the caller's refs keep @image_1/2.
    expect(imageUrls).toEqual(["https://r2/r1.png", "https://r2/r2.png", "https://img/start.png"])
    expect((opts as { generationType?: string }).generationType).toBe("REFERENCE_2_VIDEO")
    expect(prompt).toContain("Use @image_3 as the opening (first) frame")
    expect(prompt).toContain("@image_1 through @image_2 are identity references")
  })

  it("no refs ⇒ byte-identical plain frame mode: frames kept, no generationType, prompt untouched", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3.1", 8, "https://img/end.png", {})
    const [, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toEqual(["https://img/start.png", "https://img/end.png"])
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
    expect(prompt).toBe("cinematic")
  })

  it("refs + end anchor: both frames are kept after the reference — frames win the seats", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3.1", 8, "https://img/end.png", {
      referenceImageUrls: ["https://r2/r1.png"],
    })
    const [, prompt, imageUrls] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toEqual(["https://r2/r1.png", "https://img/start.png", "https://img/end.png"])
    expect(prompt).toContain("Use @image_2 as the opening (first) frame and @image_3 as the closing (last) frame of the video.")
  })

  // KIE refuses any non-8s reference-to-video run outright ("Invalid duration.
  // Veo 3.1 reference-to-video currently only supports 8-second generation.") —
  // prod job 2026-09-06 died at createTask on veo3_lite + 4s + one character
  // reference. VEO pricing is flat across 4/6/8s, so the coercion is free.
  it("reference mode runs at 8s even when the caller asked for 4s (flat price)", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3_lite", 4, undefined, {
      referenceImageUrls: ["https://r2/r1.png"],
    })
    const [, , , opts, reconcile] = mocks.mockRunVeoTask.mock.calls[0]!
    expect((opts as { generationType?: string }).generationType).toBe("REFERENCE_2_VIDEO")
    expect((opts as { duration?: number }).duration).toBe(8)
    // The egress bookkeeping must see the duration actually sent, not the ask.
    expect((reconcile as { dimensions?: { duration?: number } }).dimensions?.duration).toBe(8)
  })

  it("t2v reference-only runs are coerced to 8s too", async () => {
    await provider.textToVideo("a slow push-in", "veo3_lite", 4, "16:9", {
      referenceImageUrls: ["https://cdn.example/ref1.png"],
    })
    const [, , , opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect((opts as { generationType?: string }).generationType).toBe("REFERENCE_2_VIDEO")
    expect((opts as { duration?: number }).duration).toBe(8)
  })

  it("plain frame mode keeps the caller's duration (4s stays 4s)", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3_lite", 4, undefined, {})
    const [, , , opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
    expect((opts as { duration?: number }).duration).toBe(4)
  })

  it("an EXPLICIT caller REFERENCE_2_VIDEO keeps its refs-only list — no anchor prepend, no suffix", async () => {
    await provider.imageToVideo(undefined, "cinematic", "veo3.1", 8, undefined, {
      generationType: "REFERENCE_2_VIDEO",
      referenceImageUrls: ["https://r2/r1.png", "https://r2/r2.png"],
    })
    const [, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toEqual(["https://r2/r1.png", "https://r2/r2.png"])
    expect((opts as { generationType?: string }).generationType).toBe("REFERENCE_2_VIDEO")
    expect(prompt).toBe("cinematic")
  })
})

// ---------------------------------------------------------------------------
// VEO 3.1 QUALITY has no reference-to-video mode (2026-09-15). KIE serves
// REFERENCE_2_VIDEO on Fast and Lite only and answers Quality with "Reference
// to video only supports the Veo Fast model and Veo Lite model." — a 422 AFTER
// the credits are reserved (production, 2026-09-04). The catalog no longer
// claims the feature, so `VIDEO_REF_LIMITS_BY_PROVIDER["veo3"]` is absent, and
// the adapter reads that DECLARED capacity rather than assuming 3. The editor
// dims the handle, but the orchestrator, the REST API and an imported workflow
// all hand `referenceImageUrls` through unchecked — this is the invariant.
// ---------------------------------------------------------------------------

describe("imageToVideo / textToVideo — veo3 (Quality) never flips to reference mode", () => {
  it("i2v: refs are ignored, frames are kept, no generationType", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3", 8, "https://img/end.png", {
      referenceImageUrls: ["https://r2/r1.png", "https://r2/r2.png"],
    })
    const [model, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(model).toBe("veo3")
    expect(imageUrls).toEqual(["https://img/start.png", "https://img/end.png"])
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
    // No reference binding leaks into the prompt either.
    expect(prompt).toBe("cinematic")
  })

  it("i2v: an EXPLICIT caller REFERENCE_2_VIDEO is refused, not forwarded", async () => {
    // The orchestrator / REST shape that produced the production 422.
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3", 8, undefined, {
      generationType: "REFERENCE_2_VIDEO",
      referenceImageUrls: ["https://r2/r1.png", "https://r2/r2.png"],
    })
    const [, , imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
    expect(imageUrls).toEqual(["https://img/start.png"])
  })

  it("t2v: refs are dropped and the run stays a plain text-to-video", async () => {
    await provider.textToVideo("space exploration", "veo3", undefined, undefined, {
      referenceImageUrls: ["https://cdn.example/ref1.png"],
    })
    const [, , imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toBeUndefined()
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
  })

  // The duration half of the same invariant (#1414 shipped `veoDurationFor`:
  // reference mode runs at 8s whatever was asked for). A Quality call never
  // reaches the reference wire mode, so it must keep the requested length —
  // the two changes have to agree, not just coexist.
  it("keeps the requested duration: never the reference-mode 8s coercion", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3", 4, undefined, {
      referenceImageUrls: ["https://r2/r1.png"],
    })
    const [, , , opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect((opts as { duration?: number }).duration).toBe(4)
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
  })

  it("the Fast and Lite SKUs are unaffected", async () => {
    for (const [id, kieModel] of [["veo3.1", "veo3_fast"], ["veo3_lite", "veo3_lite"]] as const) {
      mocks.mockRunVeoTask.mockClear()
      await provider.textToVideo("space exploration", id, undefined, undefined, {
        referenceImageUrls: ["https://cdn.example/ref1.png"],
      })
      const [model, , imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
      expect(model).toBe(kieModel)
      expect(imageUrls).toEqual(["https://cdn.example/ref1.png"])
      expect((opts as { generationType?: string }).generationType).toBe("REFERENCE_2_VIDEO")
      // …and they DO take the 8s reference-mode coercion (#1414).
      expect((opts as { duration?: number }).duration).toBe(8)
    }
  })
})

// ---------------------------------------------------------------------------
// HappyHorse Ref2V binding (2026-08-15): its docs define prompt addressing as
// "[Image 1]"…"[Image 9]" in media-array order. The merge put the start frame
// + identity refs in the array but the prompt never said which was which —
// the same unbound-list gap gemini-omni had.
// ---------------------------------------------------------------------------

describe("imageToVideo — happyhorse-ref2v identity binding", () => {
  it("puts the references first and the start frame after them, bound in the model's own [Image N] addressing", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "happyhorse-ref2v", 8, undefined, {
      referenceImageUrls: ["https://r2/r1.png", "https://r2/r2.png"],
    })
    const input = mocks.mockRunKieTask.mock.calls[0]![1] as Record<string, unknown>
    // The caller's [Image 1] / [Image 2] are their own references.
    expect(input.reference_image).toEqual(["https://r2/r1.png", "https://r2/r2.png", "https://img/start.png"])
    expect(input.prompt).toContain("Use [Image 3] as the opening (first) frame of the video.")
    expect(input.prompt).toContain("[Image 1] through [Image 2] are identity references")
  })

  it("keeps the start frame at the 9-image cap and drops the trailing reference", async () => {
    const refs = Array.from({ length: 9 }, (_, i) => `https://r2/r${i + 1}.png`)
    await provider.imageToVideo("https://img/start.png", "cinematic", "happyhorse-ref2v", 8, undefined, { referenceImageUrls: refs })
    const input = mocks.mockRunKieTask.mock.calls[0]![1] as Record<string, unknown>
    expect(input.reference_image).toHaveLength(9)
    expect((input.reference_image as string[]).at(-1)).toBe("https://img/start.png")
    expect(input.reference_image as string[]).not.toContain("https://r2/r9.png")
  })

  it("a single image (no refs) keeps the prompt untouched", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "happyhorse-ref2v", 8, undefined, {})
    const input = mocks.mockRunKieTask.mock.calls[0]![1] as Record<string, unknown>
    expect(input.prompt).toBe("cinematic")
  })
})

// ---------------------------------------------------------------------------
// G9 egress dimensions — the priced dimensions the create site hands the egress
// decorator (via runKieTask's reconcileOpts). runKieTask is mocked, so these
// assert on the 5th-arg `dimensions` built from the REAL deriveKieEgressDimensions.
// ---------------------------------------------------------------------------

const dimsOfLastKieCall = (): Record<string, unknown> =>
  (mocks.mockRunKieTask.mock.calls.at(-1)![5] as { dimensions: Record<string, unknown> }).dimensions

describe("egress dimensions — audio (sound) lever surfaces", () => {
  it("kling-2.6 i2v with the native `sound` toggle surfaces audio:true", async () => {
    await provider.imageToVideo("https://img.png", "cinematic", "kling", 5, undefined, { sound: true })
    expect(dimsOfLastKieCall()).toMatchObject({ audio: true })
  })

  it("kling-2.6 t2v with the native `sound` toggle surfaces audio:false when disabled", async () => {
    await provider.textToVideo("a dog", "kling", 5, "16:9", { sound: false })
    expect(dimsOfLastKieCall()).toMatchObject({ audio: false })
  })
})

describe("egress dimensions — standard V2V video_urls surfaces videoInput", () => {
  it("wan 2.6 v2v (video_urls array) surfaces videoInput:true", async () => {
    await provider.videoToVideo("https://x/v.mp4", "make it cinematic", "wan", {})
    expect(dimsOfLastKieCall()).toMatchObject({ videoInput: true })
  })
})

describe("videoToVideo — happyhorse-edit wire shape", () => {
  it("sends the one input video as a STRING video_url (the schema's type) and references as an array", async () => {
    // Sent as a one-element array, KIE refused every run at createTask with
    // `[422] video_url is required` (prod 2026-10-28).
    await provider.videoToVideo("https://x/v.mp4", "make it cinematic", "happyhorse-edit", {
      referenceImageUrl: "https://x/ref.png",
      resolution: "1080p",
    })
    const [model, input] = mocks.mockRunKieTask.mock.calls.at(-1) as [string, Record<string, unknown>]
    expect(model).toBe("happyhorse/video-edit")
    expect(input.video_url).toBe("https://x/v.mp4")
    expect(input.reference_image).toEqual(["https://x/ref.png"])
    expect(input.resolution).toBe("1080p")
    expect(input.prompt).toBe("make it cinematic")
  })
})

describe("videoToVideo — wan-flash always states its audio setting", () => {
  const lastInput = () => (mocks.mockRunKieTask.mock.calls.at(-1) as [string, Record<string, unknown>])[1]

  it("sends audio:false when the caller gives none", async () => {
    await provider.videoToVideo("https://x/v.mp4", "p", "wan-flash", {})
    expect(lastInput().audio).toBe(false)
  })

  it("sends audio:false when the caller gives false", async () => {
    await provider.videoToVideo("https://x/v.mp4", "p", "wan-flash", { audio: false })
    expect(lastInput().audio).toBe(false)
  })

  it("sends audio:true when asked", async () => {
    await provider.videoToVideo("https://x/v.mp4", "p", "wan-flash", { audio: true })
    expect(lastInput().audio).toBe(true)
  })

  it("leaves Wan 2.6 as it was: no audio field", async () => {
    await provider.videoToVideo("https://x/v.mp4", "p", "wan", { audio: true })
    expect(lastInput()).not.toHaveProperty("audio")
  })
})

describe("egress dimensions — kling-motion sites synthesize resolution from `mode`", () => {
  it("kling-3.0 motion control surfaces resolution (from mode) + videoInput", async () => {
    await provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", {
      provider: "kling-3.0",
      resolution: "1080p",
    })
    expect(dimsOfLastKieCall()).toMatchObject({ resolution: "1080p", videoInput: true })
  })

  it("kling-2.6 motion control surfaces resolution (from mode) + videoInput", async () => {
    await provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", {
      provider: "kling",
      resolution: "720p",
    })
    expect(dimsOfLastKieCall()).toMatchObject({ resolution: "720p", videoInput: true })
  })

  it("the generic `mode` value never leaks in as a resolution on its own", async () => {
    // Sanity: the synthesized dimension is the tier value, and no stray `mode`
    // key rides into the priced dimensions.
    await provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", {
      provider: "kling",
      resolution: "1080p",
    })
    expect(dimsOfLastKieCall()).not.toHaveProperty("mode")
  })
})

describe("Wan Animate sizes sent to the provider", () => {
  it.each([undefined, "480p", "580p", "720p", "1080p"] as const)("Move named %s is sent at 720p, the only size it runs at", async (resolution) => {
    mocks.mockRunKieTask.mockClear()
    await provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", { provider: "wan-animate-move", ...(resolution ? { resolution } : {}) })
    expect((mocks.mockRunKieTask.mock.calls.at(-1)![1] as Record<string, unknown>).resolution).toBe("720p")
  })

  it.each([["480p", "480p"], ["580p", "580p"], ["720p", "720p"], [undefined, "480p"]] as const)("Replace named %s is sent at %s", async (resolution, sent) => {
    mocks.mockRunKieTask.mockClear()
    await provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", { provider: "wan-animate-replace", ...(resolution ? { resolution } : {}) })
    expect((mocks.mockRunKieTask.mock.calls.at(-1)![1] as Record<string, unknown>).resolution).toBe(sent)
  })
})

// ---------------------------------------------------------------------------
// What each Video to Video / Motion Transfer run records as its provider cost:
// the task record's own `creditsConsumed` at the KIE credit rate, else the
// catalog figure. Recorded only — none of these results is metered, so the
// worker commits the reservation whatever the figure is.
// ---------------------------------------------------------------------------

describe("Video to Video and Motion Transfer record what KIE billed for the task", () => {
  const record = (data: Record<string, unknown>) => ({ code: 200, message: "success", data })

  type Lane = { name: string; listed: () => number; run: () => Promise<Record<string, unknown>>; luma?: true }
  const lanes: Lane[] = [
    { name: "wan (v2v)", listed: () => KIE_VIDEO_TO_VIDEO_MODELS.wan!.cost, run: () => provider.videoToVideo("https://x/v.mp4", "p", "wan", {}) as never },
    { name: "wan-flash (v2v)", listed: () => KIE_VIDEO_TO_VIDEO_MODELS["wan-flash"]!.cost, run: () => provider.videoToVideo("https://x/v.mp4", "p", "wan-flash", {}) as never },
    { name: "wan-videoedit", listed: () => KIE_VIDEO_TO_VIDEO_MODELS["wan-videoedit"]!.cost, run: () => provider.videoToVideo("https://x/v.mp4", "p", "wan-videoedit", {}) as never },
    { name: "happyhorse-edit", listed: () => KIE_VIDEO_TO_VIDEO_MODELS["happyhorse-edit"]!.cost, run: () => provider.videoToVideo("https://x/v.mp4", "p", "happyhorse-edit", {}) as never },
    { name: "luma-modify", listed: () => KIE_VIDEO_TO_VIDEO_MODELS["luma-modify"]!.cost, run: () => provider.videoToVideo("https://x/v.mp4", "p", "luma-modify", {}) as never, luma: true },
    { name: "kling (2.6 motion)", listed: () => KIE_MOTION_TRANSFER_MODELS.kling!.cost, run: () => provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", { provider: "kling" }) as never },
    { name: "kling-3.0 (motion)", listed: () => KIE_MOTION_TRANSFER_MODELS["kling-3.0"]!.cost, run: () => provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", { provider: "kling-3.0" }) as never },
    { name: "wan-animate-move", listed: () => KIE_MOTION_TRANSFER_MODELS["wan-animate-move"]!.cost, run: () => provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", { provider: "wan-animate-move" }) as never },
    { name: "wan-animate-replace", listed: () => KIE_MOTION_TRANSFER_MODELS["wan-animate-replace"]!.cost, run: () => provider.motionTransfer("https://img.png", "https://x/v.mp4", "dance", { provider: "wan-animate-replace" }) as never },
  ]

  function finishWith(lane: Lane, rawRecordInfo: Record<string, unknown> | undefined) {
    const done = { resultJson: { resultUrls: ["https://cdn.kie.ai/out.mp4"] }, ...(rawRecordInfo ? { rawRecordInfo } : {}) }
    if (lane.luma) lumaMocks.runLumaModifyTask.mockResolvedValueOnce(done)
    else mocks.mockRunKieTask.mockResolvedValueOnce(done)
  }

  it.each(lanes)("$name: the record's creditsConsumed × the KIE credit rate", async (lane) => {
    finishWith(lane, record({ creditsConsumed: 123.5, costTime: 40 }))
    const result = await lane.run()
    expect(result.cost).toBeCloseTo(123.5 * KIE_CREDIT_USD, 10)
    // Recorded only: nothing here makes the commit metered.
    expect(result).not.toHaveProperty("meteredCost")
    expect(result).not.toHaveProperty("collectOverHold")
    expect(result).not.toHaveProperty("meteredBaseCredits")
  })

  it.each(lanes)("$name: the catalog figure when the record carries no credits", async (lane) => {
    finishWith(lane, record({ costTime: 40 }))
    expect((await lane.run()).cost).toBe(lane.listed())
  })

  it.each(lanes)("$name: the catalog figure when there is no record at all", async (lane) => {
    finishWith(lane, undefined)
    expect((await lane.run()).cost).toBe(lane.listed())
  })
})

// Every model on the generic createTask branch records what the provider billed
// for its task when the record states it (marked provider_bill), else its
// catalog figure (marked list_price).
describe("the generic branch records what the provider billed for the task", () => {
  const record = (data: Record<string, unknown>) => ({ code: 200, message: "success", data })
  const done = (rawRecordInfo?: Record<string, unknown>) => ({ resultJson: { resultUrls: ["https://cdn.kie.ai/out.mp4"] }, ...(rawRecordInfo ? { rawRecordInfo } : {}) })

  it("image to video: the record's creditsConsumed × the KIE credit rate", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce(done(record({ creditsConsumed: 112.5 })))
    const result = await provider.imageToVideo("https://img.png", "cinematic", "minimax-h3", 5)
    expect(result.cost).toBeCloseTo(112.5 * KIE_CREDIT_USD, 10)
    expect(result.costBasis).toBe("provider_bill")
    expect(result).not.toHaveProperty("meteredCost")
  })

  it("text to video: the record's creditsConsumed × the KIE credit rate", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce(done(record({ creditsConsumed: 157.5 })))
    const result = await provider.textToVideo("cinematic", "minimax-h3", 7)
    expect(result.cost).toBeCloseTo(157.5 * KIE_CREDIT_USD, 10)
  })

  it("the catalog figure when the record carries no credits", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce(done(record({ costTime: 30 })))
    const result = await provider.imageToVideo("https://img.png", "cinematic", "minimax-h3", 5)
    expect(result.cost).toBe(KIE_VIDEO_MODELS["minimax-h3"]!.cost)
    expect(result.costBasis).toBe("list_price")
  })

  it("another model on the branch records the task's bill too", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce(done(record({ creditsConsumed: 999 })))
    const result = await provider.imageToVideo("https://img.png", "cinematic", "kling", 5)
    expect(result.cost).toBeCloseTo(999 * KIE_CREDIT_USD, 10)
    expect(result.costBasis).toBe("provider_bill")
  })

  it("another model with no figure on its record keeps its catalog figure, marked list_price", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce(done(record({ costTime: 30 })))
    const result = await provider.imageToVideo("https://img.png", "cinematic", "kling", 5)
    expect(result.cost).toBe(KIE_VIDEO_MODELS.kling!.cost)
    expect(result.costBasis).toBe("list_price")
  })
})
