import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"

// Nano Banana 3 Upscale's API takes one PNG or JPEG up to 50 MB, each side 16
// to 16,384 px, at most 8192×8192 pixels in all, its shape between 1:8 and 8:1
// (docs.kie.ai/market/google/nano-banana-3-upscale, fetched 2026-12-21). A
// file up to 50 MB is sent as it is, not re-encoded under the 10 MB default;
// a picture over the longest side or the pixel count, or outside the shape,
// fails before it is sent, with a sentence that names the limit (decided
// 2026-12-19); one under 16 px is enlarged to it, like every model's minimum
// (decided 2026-11-22). Real `sharp` on real buffers.

const mocks = vi.hoisted(() => ({
  runKieTask: vi.fn(),
  safeFetch: vi.fn(),
  uploadBufferToR2: vi.fn(),
}))
vi.mock("../client.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runKieTask: mocks.runKieTask,
}))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.safeFetch }))
vi.mock("../../../lib/storage.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  uploadBufferToR2: mocks.uploadBufferToR2,
}))

const { KIE_IMAGE_MODELS } = await import("../models.js")
const { imageInputSizeProblem } = await import("../image-input-limits.js")
const { ensureImageForProvider } = await import("../video.js")
const { KieImageProvider, inputImageFileRules } = await import("../image.js")
const { isDeterministicJobError } = await import("../../../lib/deterministic-job-error.js")

const NB3U = "nano-banana-3-upscale"
const LIMITS = KIE_IMAGE_MODELS[NB3U]!.inputImageLimits!
const LABEL = "Nano Banana 3 Upscale"

function serve(buffer: Buffer) {
  mocks.safeFetch.mockResolvedValue({ ok: true, status: 200, body: { cancel: async () => {} }, arrayBuffer: async () => buffer })
}

const solidPng = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#3a7" } }).png().toBuffer()

const sentInput = () => mocks.runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://out.jpg"] }, providerMs: 1, taskId: "t1" })
  mocks.uploadBufferToR2.mockImplementation(async (_b: Buffer, key: string) => `https://cdn.test/${key}`)
})

describe("Nano Banana 3 Upscale's declared input rules", () => {
  it("declares the API's byte cap and limits, its shortest side as the enlarge's minimum; a model that declares none gets the chokepoint's defaults", () => {
    expect(inputImageFileRules(KIE_IMAGE_MODELS[NB3U]!)).toEqual({
      maxBytes: 50 * 1024 * 1024,
      inputLimits: { minSide: 16, maxSide: 16_384, maxPixels: 8192 * 8192, minAspectRatio: 1 / 8, maxAspectRatio: 8 },
      minDimension: 16,
    })
    expect(inputImageFileRules(KIE_IMAGE_MODELS["recraft-upscale"]!)).toEqual({})
    expect(inputImageFileRules(KIE_IMAGE_MODELS["nano-banana-3"]!)).toEqual({})
  })
})

describe("imageInputSizeProblem (pure)", () => {
  it("takes every picture on the limits themselves", () => {
    for (const [w, h] of [[16, 16], [16_384, 2048], [2048, 16_384], [8192, 8192], [16, 128], [4000, 3000]] as const) {
      expect(imageInputSizeProblem(w, h, LIMITS, LABEL), `${w}×${h}`).toBeUndefined()
    }
  })

  it("leaves a side under 16 px to the enlarge: never refused here", () => {
    expect(imageInputSizeProblem(15, 100, LIMITS, LABEL)).toBeUndefined()
    expect(imageInputSizeProblem(1, 1, LIMITS, LABEL)).toBeUndefined()
  })

  it("refuses a side over 16,384 px", () => {
    expect(imageInputSizeProblem(16_385, 2100, LIMITS, LABEL)).toBe(
      "Nano Banana 3 Upscale takes a picture up to 16,384 pixels on each side; this one is 16,385×2,100. Use a smaller picture.",
    )
  })

  it("refuses more than 8192×8192 pixels in all, every side within its limit", () => {
    expect(imageInputSizeProblem(8192, 8193, LIMITS, LABEL)).toBe(
      "Nano Banana 3 Upscale takes a picture of at most 8,192×8,192 pixels in all (67,108,864); this one is 8,192×8,193, 67,117,056 pixels. Use a smaller picture.",
    )
    expect(imageInputSizeProblem(10_000, 9000, LIMITS, LABEL)).toMatch(/this one is 10,000×9,000, 90,000,000 pixels/)
    // A limit that is no square is named by its count.
    expect(imageInputSizeProblem(1000, 1000, { maxPixels: 500_000 }, LABEL)).toMatch(/at most 500,000 pixels in all; this one is 1,000×1,000, 1,000,000 pixels/)
  })

  it("leaves the shape to the ratio check, and names nothing for a model with no limits", () => {
    expect(imageInputSizeProblem(2000, 100, LIMITS, LABEL)).toBeUndefined()
    expect(imageInputSizeProblem(1, 1, {}, LABEL)).toBeUndefined()
  })
})

describe("the input step: under the shortest side enlarged, outside the other limits refused before anything is sent", () => {
  const rules = { context: "Image editing", ...inputImageFileRules(KIE_IMAGE_MODELS[NB3U]!) }

  it("a 10×10 picture is enlarged to 16×16 and sent", async () => {
    serve(await solidPng(10, 10))
    const sent = await ensureImageForProvider("https://src.test/tiny.png", NB3U, rules)
    expect(sent).toMatch(/^https:\/\/cdn\.test\//)
    const meta = await sharp(mocks.uploadBufferToR2.mock.calls[0]![0] as Buffer).metadata()
    expect([meta.width, meta.height]).toEqual([16, 16])
  })

  it("a 10×40 picture keeps its shape: 16×64", async () => {
    serve(await solidPng(10, 40))
    await ensureImageForProvider("https://src.test/tall.png", NB3U, rules)
    const meta = await sharp(mocks.uploadBufferToR2.mock.calls[0]![0] as Buffer).metadata()
    expect([meta.width, meta.height]).toEqual([16, 64])
  })

  it("a picture over 16,384 px on a side is refused with the sentence, not shrunk", async () => {
    serve(await solidPng(16_385, 2100))
    await expect(ensureImageForProvider("https://src.test/long.png", NB3U, rules)).rejects.toThrow(
      "Nano Banana 3 Upscale takes a picture up to 16,384 pixels on each side; this one is 16,385×2,100. Use a smaller picture.",
    )
    expect(mocks.uploadBufferToR2).not.toHaveBeenCalled()
  })

  it("a 200×20 picture: wider than 8:1, named with the range it takes", async () => {
    serve(await solidPng(200, 20))
    await expect(ensureImageForProvider("https://src.test/strip.png", NB3U, rules)).rejects.toThrow(
      "This picture is too wide for this model (200×20). It takes pictures between 1:8 and 8:1. Crop it and run again.",
    )
  })

  it("both refusals are final: the job fails and is refunded on its first attempt, never retried", async () => {
    for (const [w, h] of [[16_385, 2100], [200, 20]] as const) {
      serve(await solidPng(w, h))
      const err = await ensureImageForProvider(`https://src.test/final-${w}x${h}.png`, NB3U, rules).catch((e: unknown) => e)
      expect(isDeterministicJobError(err), `${w}×${h}`).toBe(true)
    }
  })

  it("a model with no declared limits keeps its shape refusal retryable, as before", async () => {
    serve(await solidPng(200, 20))
    const err = await ensureImageForProvider("https://src.test/no-limits.png", NB3U, { context: "Image editing", maxAspectRatio: 8 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("a 160×20 picture (8:1 exactly) is sent as it is", async () => {
    serve(await solidPng(160, 20))
    await expect(ensureImageForProvider("https://src.test/edge.png", NB3U, rules)).resolves.toBe("https://src.test/edge.png")
    expect(mocks.uploadBufferToR2).not.toHaveBeenCalled()
  })
})

describe("editImage on Nano Banana 3 Upscale", () => {
  it("sends a PNG over 10 MB as it is: the model takes up to 50 MB", async () => {
    // Noise does not compress: a 2000×2000 RGB PNG of it is about 12 MB.
    const big = await sharp({ create: { width: 2000, height: 2000, channels: 3, background: { r: 0, g: 0, b: 0 }, noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .png({ compressionLevel: 0 })
      .toBuffer()
    expect(big.length).toBeGreaterThan(10 * 1024 * 1024)
    serve(big)
    await new KieImageProvider().editImage("https://src.test/big.png", "", NB3U, { resolution: "4K" })
    expect(mocks.uploadBufferToR2).not.toHaveBeenCalled()
    expect(sentInput()).toMatchObject({ image_url: "https://src.test/big.png", resolution: "4K" })
  })

  it("fails a picture outside the limits before the provider is asked, with the sentence", async () => {
    serve(await solidPng(12, 400))
    await expect(new KieImageProvider().editImage("https://src.test/thin.png", "", NB3U, { resolution: "2K" })).rejects.toThrow(
      "This picture is too tall for this model (12×400). It takes pictures between 1:8 and 8:1. Crop it and run again.",
    )
    expect(mocks.runKieTask).not.toHaveBeenCalled()
  })

  it("enlarges a picture under 16 px and sends the enlarged copy", async () => {
    serve(await solidPng(12, 12))
    await new KieImageProvider().editImage("https://src.test/small.png", "", NB3U, { resolution: "2K" })
    expect(sentInput()).toMatchObject({ image_url: expect.stringMatching(/^https:\/\/cdn\.test\//), resolution: "2K" })
  })
})
