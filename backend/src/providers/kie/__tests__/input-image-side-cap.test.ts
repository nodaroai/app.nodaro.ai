import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"
import { KIE_IMAGE_MODELS } from "../models.js"

// GPT Image 2.6 Flare and Sunburst fail a 4K edit whose input picture is very
// large ("Invalid image file or unsupported format", about a minute in). The
// picture reached them unchanged because it was under the byte cap and in an
// accepted format. A model that declares `maxInputImageSide` is sent a copy
// scaled down to it. Real `sharp` on real buffers: the size decides.

const runKieTask = vi.fn()
vi.mock("../client.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runKieTask,
}))

const safeFetch = vi.fn()
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch }))

const uploadBufferToR2 = vi.fn()
vi.mock("../../../lib/storage.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  uploadBufferToR2,
}))

const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#c84" } }).jpeg().toBuffer()

function serve(buffer: Buffer) {
  safeFetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => buffer })
}

const sentInput = () => runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>
const uploadedSize = async () => {
  const [buffer] = uploadBufferToR2.mock.calls.at(-1) as [Buffer]
  const { width, height } = await sharp(buffer).metadata()
  return { width, height }
}

const CAPPED = ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i"] as const

beforeEach(() => {
  vi.clearAllMocks()
  runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://out.png"] }, providerMs: 1, taskId: "t1" })
  uploadBufferToR2.mockResolvedValue("https://cdn.test/scaled")
})

describe("a model's cap on its input pictures' size", () => {
  it.each(CAPPED)("%s declares one no smaller than its largest output side", (id) => {
    expect(KIE_IMAGE_MODELS[id]?.maxInputImageSide).toBeGreaterThanOrEqual(3840)
  })

  it("scales an over-size reference down, shape kept, on the generate lane", async () => {
    serve(await jpeg(4800, 7200))
    const { KieImageProvider } = await import("../image.js")
    await new KieImageProvider().generateImage("a table", ["https://src.test/big.jpg"], "gpt-image-2-6-sunburst")
    expect(await uploadedSize()).toEqual({ width: 2731, height: 4096 })
    expect(sentInput().input_urls).toEqual(["https://cdn.test/scaled"])
  })

  it("scales an over-size source down on the edit lane", async () => {
    serve(await jpeg(7200, 4800))
    const { KieImageProvider } = await import("../image.js")
    await new KieImageProvider().editImage("https://src.test/big.jpg", "a table", "gpt-image-2-6-flare-i2i")
    expect(await uploadedSize()).toEqual({ width: 4096, height: 2731 })
    expect(sentInput().input_urls).toEqual(["https://cdn.test/scaled"])
  })

  it("sends a picture within the cap as it is", async () => {
    serve(await jpeg(4096, 3000))
    const { KieImageProvider } = await import("../image.js")
    await new KieImageProvider().generateImage("a table", ["https://src.test/ok.jpg"], "gpt-image-2-6-sunburst")
    expect(uploadBufferToR2).not.toHaveBeenCalled()
    expect(sentInput().input_urls).toEqual(["https://src.test/ok.jpg"])
  })

  it("leaves a model with no cap alone", async () => {
    serve(await jpeg(4800, 7200))
    const { KieImageProvider } = await import("../image.js")
    await new KieImageProvider().generateImage("a table", ["https://src.test/big.jpg"], "gpt-image-2")
    expect(uploadBufferToR2).not.toHaveBeenCalled()
  })
})
