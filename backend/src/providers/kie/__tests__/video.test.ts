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

import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { wanRun, type WanRunLane } from "@nodaro/shared/models"
import { KieVideoProvider } from "../video.js"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { videoRunDurationSec, videoRunReferenceInputsOf, videoRunSendsAsReferences } from "@nodaro/shared/models"
import { KIE_CREDIT_USD, KIE_MOTION_TRANSFER_MODELS, KIE_VIDEO_MODELS, KIE_VIDEO_TO_VIDEO_MODELS } from "../models.js"
import { grokImagineCostUsd } from "../grok-imagine-cost.js"
import { wanListedCostUsd } from "../wan-cost.js"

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

  it("calls runVeoTask for veo3_lite (not runKieTask)", async () => {
    const result = await provider.imageToVideo("https://img.png", "cinematic", "veo3_lite")
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_lite",
      "cinematic",
      ["https://img.png"],
      expect.objectContaining({ aspectRatio: undefined, seed: undefined }),
      expect.objectContaining({ modelKey: "veo3_lite" }),
    )
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(result.url).toBe("https://cdn.kie.ai/veo-video.mp4")
    expect(result.cost).toBe(0.15)
    expect(result.costBasis).toBe("list_price")
  })

  it("VEO records the task's bill when its record states one, and logs that figure", async () => {
    mocks.mockRunVeoTask.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://cdn.kie.ai/veo-video.mp4"] }, rawRecordInfo: { data: { creditsConsumed: 200 } } })
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const result = await provider.imageToVideo("https://img.png", "cinematic", "veo3_lite")
    const logged = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("VEO Video completed"))
    log.mockRestore()
    expect(result.cost).toBeCloseTo(200 * KIE_CREDIT_USD, 10)
    expect(result.costBasis).toBe("provider_bill")
    expect(logged).toContain(`cost: $${(200 * KIE_CREDIT_USD).toFixed(4)}`)
  })

  it("sends nothing for the retired veo3.1 / veo3: the worker runs them as veo3_lite before the adapter", async () => {
    for (const retired of ["veo3.1", "veo3"]) {
      await expect(provider.imageToVideo("https://img.png", "cinematic", retired)).rejects.toThrow(/does not support video provider/)
      await expect(provider.textToVideo("space exploration", retired)).rejects.toThrow(/does not support text-to-video provider/)
    }
    expect(mocks.mockRunVeoTask).not.toHaveBeenCalled()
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

  // KIE's docs: "REFERENCE_2_VIDEO supports veo3_lite".
  it("veo3_lite sends REFERENCE_2_VIDEO generationType when explicitly set", async () => {
    await provider.imageToVideo(
      "https://placeholder.png",
      "cinematic scene",
      "veo3_lite",
      undefined,
      undefined,
      {
        referenceImageUrls: ["https://ref1.png", "https://ref2.png"],
        generationType: "REFERENCE_2_VIDEO",
      },
    )
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_lite",
      "cinematic scene",
      ["https://ref1.png", "https://ref2.png"],
      expect.objectContaining({ generationType: "REFERENCE_2_VIDEO" }),
      expect.objectContaining({ modelKey: "veo3_lite" }),
    )
  })

  it("veo3_lite caps reference images at 3 in reference mode", async () => {
    await provider.imageToVideo(
      "https://placeholder.png",
      "cinematic scene",
      "veo3_lite",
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
    expect(r2.cost).toBe(0.315)
  })

  // -------------------------------------------------------------------------
  // Input image normalization (Hailuo/MiniMax 500s on big RGBA PNGs; every
  // i2v model gets the >2048px cap regardless).
  // -------------------------------------------------------------------------

  it.each([
    // provider, asked resolution, asked seconds → sent resolution, sent seconds, listed USD
    ["hailuo-2.3", undefined, undefined, "768P", "6", 0.15],
    ["hailuo-2.3", "768P", 10, "768P", "10", 0.25],
    ["hailuo-2.3", "1080P", 6, "1080P", "6", 0.25],
    ["hailuo-2.3", "1080P", 10, "1080P", "6", 0.25],
    ["hailuo-2.3-pro", undefined, 6, "768P", "6", 0.225],
    ["hailuo-2.3-pro", "768P", 10, "768P", "10", 0.45],
    ["hailuo-2.3-pro", "1080p", undefined, "1080P", "6", 0.4],
    ["hailuo-standard", undefined, undefined, "768P", "6", 0.15],
    ["hailuo-standard", "512P", 6, "512P", "6", 0.06],
    ["hailuo-standard", "512P", 10, "512P", "10", 0.1],
    ["hailuo-standard", "768P", 10, "768P", "10", 0.25],
  ] as const)("%s asked %s %ss sends the clip it is priced at (%s %ss)", async (model, resolution, seconds, sentResolution, sentSeconds, usd) => {
    const result = await provider.imageToVideo("https://img.png", "test", model, seconds, undefined, resolution ? { resolution } : undefined)
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input).toMatchObject({ resolution: sentResolution, duration: sentSeconds })
    expect(result.cost).toBeCloseTo(usd, 6)
    expect(result.costBasis).toBe("formula")
  })

  it("hailuo-standard from text sends no resolution, and always its length", async () => {
    const result = await provider.textToVideo("waves", "hailuo-standard", undefined, undefined, { resolution: "512P" })
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.resolution).toBeUndefined()
    expect(input.duration).toBe("6")
    expect(result.cost).toBeCloseTo(0.15, 6)
  })

  it("a Hailuo task that states its bill records the bill, not the listed figure", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://cdn.kie.ai/video.mp4"] },
      rawRecordInfo: { data: { creditsConsumed: 48 } }, // listed: 50
    })
    const result = await provider.imageToVideo("https://img.png", "test", "hailuo-2.3", 6, undefined, { resolution: "1080P" })
    expect(result.cost).toBeCloseTo(0.24, 6)
    expect(result.costBasis).toBe("provider_bill")
  })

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
    await provider.imageToVideo("https://cdn.nodaro.ai/images/big.png", "test", "veo3_lite")
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_lite",
      "test",
      ["https://cdn.nodaro.ai/images/big.png"],
      expect.any(Object),
      expect.objectContaining({ modelKey: "veo3_lite" }),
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

  it("calls runVeoTask for veo3_lite", async () => {
    const result = await provider.textToVideo("space exploration", "veo3_lite")
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_lite",
      "space exploration",
      undefined,
      expect.objectContaining({ aspectRatio: undefined, seed: undefined }),
      expect.objectContaining({ modelKey: "veo3_lite" }),
    )
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    expect(result.url).toBe("https://cdn.kie.ai/veo-video.mp4")
    expect(result.cost).toBe(0.15)
  })

  it("passes aspect ratio when provided", async () => {
    await provider.textToVideo("test prompt", "minimax", undefined, "9:16")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(input.aspect_ratio).toBe("9:16")
  })

  it("veo3_lite t2v forwards reference images as imageUrls with REFERENCE_2_VIDEO", async () => {
    // Ref-only runs (no start frame) dispatch down the t2v path with
    // referenceImageUrls forwarded — a ref-capable VEO SKU must receive them
    // as imageUrls with an explicit REFERENCE_2_VIDEO generationType (a bare
    // single image would otherwise be misread as an IMAGE_2_VIDEO start frame).
    await provider.textToVideo("space exploration", "veo3_lite", undefined, undefined, {
      referenceImageUrls: ["https://cdn.example/ref1.png", "https://cdn.example/ref2.png"],
    })
    expect(mocks.mockRunVeoTask).toHaveBeenCalledWith(
      "veo3_lite",
      "space exploration",
      ["https://cdn.example/ref1.png", "https://cdn.example/ref2.png"],
      expect.objectContaining({ generationType: "REFERENCE_2_VIDEO" }),
      expect.objectContaining({ modelKey: "veo3_lite" }),
    )
  })

  it("veo3_lite t2v caps reference images at 3 (VEO limit)", async () => {
    await provider.textToVideo("space exploration", "veo3_lite", undefined, undefined, {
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

describe("imageToVideo — veo3_lite identity references", () => {
  it("refs flip the call to REFERENCE_2_VIDEO: [...refs, anchor] capped at 3, binding in the prompt", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3_lite", 8, undefined, {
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
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3_lite", 8, "https://img/end.png", {})
    const [, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toEqual(["https://img/start.png", "https://img/end.png"])
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
    expect(prompt).toBe("cinematic")
  })

  it("refs + end anchor: both frames are kept after the reference — frames win the seats", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3_lite", 8, "https://img/end.png", {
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
    await provider.imageToVideo(undefined, "cinematic", "veo3_lite", 8, undefined, {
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
// The reference-run length is the catalog's (`referenceRunDurationSec`), read
// through `videoReferenceRunDurationSec`: the runner keeps no number of its
// own. Reading it there changed nothing that is sent — every value below is
// written out by hand, as the request went out while the length was a constant
// in the runner. The VEO client builds its request body from these four
// arguments alone (model, prompt, imageUrls, options), so pinning them whole
// pins the body.
// ---------------------------------------------------------------------------

describe("veo3_lite reference runs — the request sent is unchanged by reading the length from the catalog", () => {
  const sent = () => {
    const [model, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    return JSON.stringify({ model, prompt, imageUrls, opts })
  }

  it("references alone on the image lane (declared reference mode), asked at 4 s", async () => {
    await provider.imageToVideo(undefined, "cinematic", "veo3_lite", 4, undefined, {
      generationType: "REFERENCE_2_VIDEO",
      referenceImageUrls: ["https://r2/r1.png", "https://r2/r2.png"],
      aspectRatio: "16:9",
      resolution: "1080p",
    })
    expect(sent()).toBe(
      '{"model":"veo3_lite","prompt":"cinematic","imageUrls":["https://r2/r1.png","https://r2/r2.png"],' +
      '"opts":{"aspectRatio":"16:9","generationType":"REFERENCE_2_VIDEO","resolution":"1080p","duration":8}}',
    )
  })

  it("a start frame beside references, asked at 6 s", async () => {
    await provider.imageToVideo("https://img/start.png", "cinematic", "veo3_lite", 6, undefined, {
      referenceImageUrls: ["https://r2/r1.png"],
    })
    const [model, prompt, imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(model).toBe("veo3_lite")
    expect(imageUrls).toEqual(["https://r2/r1.png", "https://img/start.png"])
    expect(prompt).toContain("Use @image_2 as the opening (first) frame")
    expect(JSON.stringify(opts)).toBe('{"generationType":"REFERENCE_2_VIDEO","duration":8}')
  })

  it("references alone on the text lane, asked at 4 s", async () => {
    await provider.textToVideo("a slow push-in", "veo3_lite", 4, "16:9", {
      referenceImageUrls: ["https://cdn.example/ref1.png"],
    })
    expect(sent()).toBe(
      '{"model":"veo3_lite","prompt":"a slow push-in","imageUrls":["https://cdn.example/ref1.png"],' +
      '"opts":{"aspectRatio":"16:9","generationType":"REFERENCE_2_VIDEO","duration":8}}',
    )
  })

  // The catalog's `referenceRunIgnoresLoneEndFrame`: with no start frame, the
  // pictures alone are sent and the end frame is not.
  it("an end frame beside references with no start frame is not sent", async () => {
    await provider.imageToVideo(undefined, "cinematic", "veo3_lite", 8, "https://img/end.png", {
      generationType: "REFERENCE_2_VIDEO",
      referenceImageUrls: ["https://r2/r1.png"],
    })
    expect(sent()).toBe(
      '{"model":"veo3_lite","prompt":"cinematic","imageUrls":["https://r2/r1.png"],' +
      '"opts":{"generationType":"REFERENCE_2_VIDEO","duration":8}}',
    )
  })

  it("no references: the asked length is sent, as before", async () => {
    await provider.textToVideo("a slow push-in", "veo3_lite", 4, "16:9", {})
    expect(sent()).toBe('{"model":"veo3_lite","prompt":"a slow push-in","opts":{"aspectRatio":"16:9","duration":4}}')
  })

  // `videoRunSendsAsReferences` (`@nodaro/shared/models`) is the rule every
  // length-counting reader takes (the Loop Trim add-on, the free-credit limit,
  // the length estimates, the editor's note). It is held here to what the
  // runner actually sends, shape by shape: the wire mode and the length.
  it.each([
    // generationType, start frame, pictures
    [undefined, true, 0], [undefined, true, 1], [undefined, true, 3],
    // Pictures and no start frame, no mode named: a start frame delivered as a
    // reference arrives this way. Sent in reference mode, never as an empty frame.
    [undefined, false, 1], [undefined, false, 3],
    // Another mode named over pictures with no start frame: the pictures are the run.
    ["FIRST_AND_LAST_FRAMES_2_VIDEO", false, 1], ["TEXT_2_VIDEO", false, 1],
    ["REFERENCE_2_VIDEO", false, 1], ["REFERENCE_2_VIDEO", true, 1], ["REFERENCE_2_VIDEO", true, 0],
    ["FIRST_AND_LAST_FRAMES_2_VIDEO", true, 0], ["FIRST_AND_LAST_FRAMES_2_VIDEO", true, 2],
  ] as const)("image lane: generationType %s, start frame %s, %i picture(s) is read as it is sent", async (generationType, hasStartFrame, pictures) => {
    const referenceImageUrls = Array.from({ length: pictures }, (_, i) => `https://r2/r${i + 1}.png`)
    const request = { imageUrl: hasStartFrame ? "https://img/start.png" : undefined, generationType, referenceImageUrls }
    await provider.imageToVideo(request.imageUrl, "cinematic", "veo3_lite", 4, undefined, {
      ...(generationType ? { generationType } : {}),
      ...(pictures > 0 ? { referenceImageUrls } : {}),
    })
    const [, , , opts] = mocks.mockRunVeoTask.mock.calls[0]!
    const sentAsReferences = (opts as { generationType?: string }).generationType === "REFERENCE_2_VIDEO"
    const inputs = videoRunReferenceInputsOf(request, "image-to-video")
    expect(videoRunSendsAsReferences(inputs)).toBe(sentAsReferences)
    expect((opts as { duration?: number }).duration).toBe(videoRunDurationSec("veo3_lite", 4, inputs))
  })

  // A reference entry that is only whitespace is no picture, for the runner as
  // for the counting rule: it takes no seat and does not turn a frame run into
  // a reference run.
  it.each([
    // start frame, reference entries, pictures sent, sent as references
    [true, ["   "], ["https://img/start.png"], false],
    [true, ["  ", "https://r2/r1.png"], ["https://r2/r1.png", "https://img/start.png"], true],
    [false, [" ", "https://r2/r1.png"], ["https://r2/r1.png"], true],
  ] as const)("image lane: start frame %s with reference entries %j sends %j", async (hasStartFrame, referenceImageUrls, sentPictures, asReferences) => {
    const request = { imageUrl: hasStartFrame ? "https://img/start.png" : undefined, referenceImageUrls: [...referenceImageUrls] }
    await provider.imageToVideo(request.imageUrl, "cinematic", "veo3_lite", 4, undefined, { referenceImageUrls: request.referenceImageUrls })
    const [, , imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toEqual(sentPictures)
    expect((opts as { generationType?: string }).generationType === "REFERENCE_2_VIDEO").toBe(asReferences)
    const inputs = videoRunReferenceInputsOf(request, "image-to-video")
    expect(videoRunSendsAsReferences(inputs)).toBe(asReferences)
    expect((opts as { duration?: number }).duration).toBe(videoRunDurationSec("veo3_lite", 4, inputs))
  })

  // The image lane with no picture of any kind stays a failed run: it is never
  // sent as a text-to-video run, nor with an empty seat in its picture list.
  it("image lane: no start frame, end frame or picture is refused before anything is sent", async () => {
    await expect(provider.imageToVideo(undefined, "cinematic", "veo3_lite", 4, undefined, {})).rejects.toThrow()
    expect(mocks.mockRunVeoTask).not.toHaveBeenCalled()
  })

  // An end frame alone (no start frame, no pictures) is the one picture the
  // call has: it is sent as the frame the clip starts from, at the asked length.
  it("image lane: an end frame alone is sent as the one frame", async () => {
    await provider.imageToVideo(undefined, "cinematic", "veo3_lite", 4, "https://img/end.png", {})
    const [, , imageUrls, opts] = mocks.mockRunVeoTask.mock.calls[0]!
    expect(imageUrls).toEqual(["https://img/end.png"])
    expect((opts as { generationType?: string; duration?: number })).toMatchObject({ duration: 4 })
    expect((opts as { generationType?: string }).generationType).toBeUndefined()
    expect(videoRunDurationSec("veo3_lite", 4, videoRunReferenceInputsOf({ endFrameUrl: "https://img/end.png" }, "image-to-video"))).toBe(4)
  })

  it.each([[0], [1], [3]])("text lane: %i picture(s) is read as it is sent", async (pictures) => {
    const referenceImageUrls = Array.from({ length: pictures }, (_, i) => `https://r2/r${i + 1}.png`)
    await provider.textToVideo("a slow push-in", "veo3_lite", 4, "16:9", pictures > 0 ? { referenceImageUrls } : {})
    const [, , , opts] = mocks.mockRunVeoTask.mock.calls[0]!
    const inputs = videoRunReferenceInputsOf({ referenceImageUrls }, "text-to-video")
    expect(videoRunSendsAsReferences(inputs)).toBe((opts as { generationType?: string }).generationType === "REFERENCE_2_VIDEO")
    expect((opts as { duration?: number }).duration).toBe(videoRunDurationSec("veo3_lite", 4, inputs))
  })

  // The reverse of the source guard: every model that declares a reference-run
  // length is sent at it. A model that declares one and runs elsewhere fails
  // here until its runner reads the catalog too.
  it("every model that declares a reference-run length is sent at it", async () => {
    const declaring = Object.values(MODEL_CATALOG).filter((m) => m.referenceRunDurationSec !== undefined)
    expect(declaring.length).toBeGreaterThan(0)
    for (const m of declaring) {
      const other = (m.durations ?? []).find((d) => d !== m.referenceRunDurationSec)
      expect(other, `${m.id} offers another length`).toBeDefined()
      mocks.mockRunVeoTask.mockClear()
      await provider.textToVideo("a slow push-in", m.id, other, "16:9", { referenceImageUrls: ["https://cdn.example/ref1.png"] })
      const [, , , opts] = mocks.mockRunVeoTask.mock.calls[0]!
      expect((opts as { duration?: number }).duration, m.id).toBe(m.referenceRunDurationSec)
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

describe("Wan 2.6 and Wan Turbo runs send the length, resolution and sound they are charged for (`wanRun`)", () => {
  const lastInput = () => (mocks.mockRunKieTask.mock.calls.at(-1) as [string, Record<string, unknown>])[1]
  type Asked = { duration?: number; resolution?: string; audio?: boolean }
  const fromImage = (id: string) => ({ duration, resolution }: Asked) => provider.imageToVideo("https://x/i.png", "p", id, duration, undefined, { resolution })
  const fromText = (id: string) => ({ duration, resolution }: Asked) => provider.textToVideo("p", id, duration, undefined, { resolution })
  const fromClip = (id: string) => ({ duration, resolution, audio }: Asked) =>
    provider.videoToVideo("https://x/v.mp4", "p", id, { duration: duration === undefined ? undefined : String(duration), resolution, audio })
  const RUNS: ReadonlyArray<[id: string, lane: WanRunLane, start: (asked: Asked) => Promise<{ cost: number | null }>]> = [
    ["wan-i2v", "image-to-video", fromImage("wan-i2v")],
    ["wan-turbo", "image-to-video", fromImage("wan-turbo")],
    ["wan", "text-to-video", fromText("wan")],
    ["wan-turbo", "text-to-video", fromText("wan-turbo")],
    ["wan", "video-to-video", fromClip("wan")],
    ["wan-flash", "video-to-video", fromClip("wan-flash")],
  ]

  it.each(RUNS)("%s %s, every setting named, left out or not offered", async (id, lane, start) => {
    for (const duration of [undefined, 5, 10, 15]) {
      for (const resolution of [undefined, "480p", "720p", "1080p"]) {
        for (const audio of [undefined, true]) {
          const run = wanRun(id, lane, { duration, resolution, audio })!
          const { cost } = await start({ duration, resolution, audio })
          const sent = lastInput()
          expect(sent.resolution, run.creditId).toBe(run.resolution)
          // Wan Turbo makes 5-second clips only, so it is sent a length only when one was named.
          if (id !== "wan-turbo" || duration !== undefined) expect(sent.duration, run.creditId).toBe(String(run.durationSec))
          expect(sent.audio, run.creditId).toBe(run.audio)
          expect(cost, run.creditId).toBeCloseTo(wanListedCostUsd(run), 10)
        }
      }
    }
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
    const result = await provider.imageToVideo("https://img.png", "cinematic", "minimax")
    expect(result.cost).toBe(KIE_VIDEO_MODELS.minimax!.cost)
    expect(result.costBasis).toBe("list_price")
  })
})

// MiniMax H3 is priced by the length and the size it renders (`:<N>s` is 2K,
// `:<N>s:768p` is 768P); its sound is always on and never priced. Whatever a
// request sets or leaves out, what is sent is what its price id names.
describe("MiniMax H3 sends the length and the size its price id names", () => {
  const LENGTHS = [undefined, -1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20]
  const SIZES = [undefined, "2K", "768P", "768p", "1080p"]
  const SOUNDS = [{}, { sound: false }, { sound: true }, { generateAudio: false }, { generateAudio: true }]
  const START = "https://img.png"
  const REFERENCE = { referenceImageUrls: ["https://ref.png"] }
  const lanes = [
    { name: "text to video", start: undefined, references: {}, nodeType: "text-to-video" },
    { name: "a start frame", start: START, references: {}, nodeType: "image-to-video" },
    { name: "a reference image", start: undefined, references: REFERENCE, nodeType: "text-to-video" },
  ] as const

  /** The price id of what the provider was last asked to render. A size it does not take names no id. */
  const SENT_SIZES: Record<string, string> = { "2K": "", "768P": ":768p" }
  const sentId = () => {
    const body = mocks.mockRunKieTask.mock.lastCall![1] as { duration: number; resolution: string }
    return `minimax-h3:${body.duration}s${SENT_SIZES[body.resolution] ?? ` at ${body.resolution}`}`
  }

  it.each(lanes)("$name: every length, size and sound setting, set or left out", async ({ start, references, nodeType }) => {
    const quiet = vi.spyOn(console, "log").mockImplementation(() => {})
    try {
      for (const duration of LENGTHS) for (const resolution of SIZES) for (const sound of SOUNDS) {
        const options = { ...references, ...sound, ...(resolution !== undefined ? { resolution } : {}) }
        await (start === undefined
          ? provider.textToVideo("cinematic", "minimax-h3", duration, undefined, options)
          : provider.imageToVideo(start, "cinematic", "minimax-h3", duration, undefined, options))
        expect(sentId(), JSON.stringify({ duration, resolution, ...sound }))
          .toBe(buildVideoCreditModelIdentifier("minimax-h3", duration, sound, nodeType, undefined, resolution))
      }
    } finally {
      quiet.mockRestore()
    }
  })

  it("nothing set: 6 seconds at 2K, the price the bare id stands for", async () => {
    await provider.textToVideo("cinematic", "minimax-h3")
    expect(sentId()).toBe("minimax-h3:6s")
  })
})

// Grok Imagine is priced by its length and size, and a run that names no size
// is priced at its mode's default. The request always names both, read the same
// way as the price, so what is rendered is what is charged.
describe("Grok Imagine (`grok` from text, `grok-i2v` from an image)", () => {
  const run = (mode: "text-to-video" | "image-to-video", duration?: number, resolution?: string) =>
    mode === "text-to-video"
      ? provider.textToVideo("a fox in the snow", "grok", duration, undefined, { resolution })
      : provider.imageToVideo("https://start.png", "animate", "grok-i2v", duration, undefined, { resolution })

  it.each([
    ["text-to-video", "grok", "720p"],
    ["image-to-video", "grok-i2v", "480p"],
  ] as const)("%s sends the length and size its price is read from, for every row and with either left out", async (mode, ranAs, unnamed) => {
    for (const seconds of [undefined, 6, 8, 10, 15]) {
      for (const size of [undefined, "480p", "720p", "1080p"]) {
        await run(mode, seconds, size)
        const sent = mocks.mockRunKieTask.mock.calls.at(-1)![1] as Record<string, unknown>
        expect(sent.resolution, `${seconds}s ${size}`).toBe(size ?? unnamed)
        expect(`grok-i2v:${sent.duration}s:${sent.resolution}`, `${seconds}s ${size}`)
          .toBe(buildVideoCreditModelIdentifier(ranAs, seconds, undefined, mode, undefined, size))
      }
    }
  })

  it.each(["text-to-video", "image-to-video"] as const)("%s records the task's own bill, else the listed rate for the size and seconds sent", async (mode) => {
    const listed = async (resolution: "480p" | "720p", seconds: number, ran: ReturnType<typeof run>) => {
      const { cost, costBasis } = await ran
      expect(cost).toBeCloseTo(grokImagineCostUsd(resolution, seconds), 10)
      expect(costBasis).toBe("formula")
    }
    await listed("720p", 10, run(mode, 10, "720p"))
    await listed(mode === "text-to-video" ? "720p" : "480p", 6, run(mode))
    mocks.mockRunKieTask.mockResolvedValue({
      resultJson: { resultUrls: ["https://cdn.kie.ai/video.mp4"] },
      rawRecordInfo: { data: { state: "success", creditsConsumed: 33 } },
    })
    const billed = await run(mode, 10, "720p")
    expect(billed.cost).toBeCloseTo(33 * KIE_CREDIT_USD, 10)
    expect(billed.costBasis).toBe("provider_bill")
  })

  it("its listed rate follows the size and the seconds", () => {
    expect(grokImagineCostUsd("480p", 6)).toBeCloseTo(14.4 * KIE_CREDIT_USD, 10)
    expect(grokImagineCostUsd("720p", 6)).toBeCloseTo(27 * KIE_CREDIT_USD, 10)
    expect(grokImagineCostUsd("1080p", 10)).toBeCloseTo(80 * KIE_CREDIT_USD, 10)
  })
})

// Both render 5 or 10 s, and Kling 2.6 bills sound at twice its silent rate:
// what a body asks for is what its credit identifier names, and, when the task
// states no bill, what the recorded cost is worked out from.
describe("Kling 2.5 Turbo and Kling 2.6 are sent the length and sound their credit identifier names", () => {
  const LISTED_KIE_CREDITS: Record<string, number> = {
    "kling-turbo:5s": 63, "kling-turbo:10s": 126,
    "kling:5s": 63, "kling:10s": 126, "kling:5s:audio": 126, "kling:10s:audio": 252,
  }

  it.each(["kling-turbo", "kling"])("%s, image to video and text to video, a left-out setting included", async (model) => {
    for (const mode of ["image-to-video", "text-to-video"] as const) {
      for (const duration of [undefined, 3, 5, 7, 8, 10, 15]) {
        for (const audio of [undefined, { sound: false }, { sound: true }, { generateAudio: true }, { sound: false, generateAudio: true }]) {
          const result = mode === "image-to-video"
            ? await provider.imageToVideo("https://img.png", "she turns", model, duration, undefined, audio)
            : await provider.textToVideo("she turns", model, duration, "16:9", audio)
          const body = mocks.mockRunKieTask.mock.calls.at(-1)![1] as { duration: string; sound?: boolean }
          const id = buildVideoCreditModelIdentifier(model, duration, audio, mode)
          expect(`${model}:${body.duration}s${body.sound === true ? ":audio" : ""}`, `${mode} ${String(duration)} ${JSON.stringify(audio)}`).toBe(id)
          expect(result.cost, id).toBeCloseTo(LISTED_KIE_CREDITS[id]! * KIE_CREDIT_USD, 10)
          expect(result.costBasis).toBe("formula")
        }
      }
    }
  })
})
