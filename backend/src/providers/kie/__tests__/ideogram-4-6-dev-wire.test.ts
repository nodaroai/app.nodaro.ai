/**
 * Ideogram 4.6 Dev on the wire: the exact body each endpoint is sent (an
 * explicit field list: the provider refuses a field it does not take), the
 * pixel size each ratio and size goes as, the prompt expansion switch on text
 * to image only, the swap to the edit endpoint when images go with a prompt,
 * the edit's "auto" held to the size the run was priced at, and what each
 * picture is recorded as costing (decided 2026-12-27).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({
  runKieTask: vi.fn(),
  safeFetch: vi.fn(),
  uploadBufferToR2: vi.fn(),
  logCreditAudit: vi.fn(),
  probeImageDisplaySize: vi.fn(),
}))

vi.mock("../client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client.js")>()),
  runKieTask: mocks.runKieTask,
}))
vi.mock("../../../lib/credit-audit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/credit-audit.js")>()),
  logCreditAudit: mocks.logCreditAudit,
}))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.safeFetch }))
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: mocks.uploadBufferToR2,
}))
// The size of the image an edit on "auto" renders at.
// A stored file's size (header, else the picture decoded): the same answers as the header read here.
vi.mock("../../../lib/auto-source-input.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/auto-source-input.js")>()),
  ownImageSize: (url: string) => mocks.probeImageDisplaySize(url),
}))
vi.mock("../../../lib/image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/image-source-size.js")>()),
  probeImageDisplaySize: mocks.probeImageDisplaySize,
}))

import sharp from "sharp"
import { IDEOGRAM_4_6_DEV_OUTPUT_SIZES, IDEOGRAM_4_6_DEV_RATIOS, IDEOGRAM_4_6_DEV_RESOLUTIONS } from "@nodaro/shared/model-catalog"
import { KieImageProvider } from "../image.js"
import { KIE_CREDIT_USD, KIE_IMAGE_MODELS } from "../models.js"

const T2I = "ideogram-4-6-dev"
const I2I = "ideogram-4-6-dev-i2i"
const SRC = "https://cdn.example.com/src.png"
const RESULT = "https://kie.example.com/result.png"
const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/${i + 1}.png`)
// Every field the provider answers 422 for, and levers of other models a
// worker may pass along from a node.
const REFUSED = {
  num_images: 4,
  quality: "high",
  mask_url: "https://cdn.example.com/mask.png",
  background: "transparent",
  transparent: true,
  edit_precision: "high",
  context_window: 2,
  context_window_box: [0, 0, 1, 1],
  sync_mode: true,
}
const OTHER_MODELS = {
  strength: 0.4,
  guidance_scale: 6,
  negative_prompt: "blur",
  style: "AUTO",
  style_type: "AUTO",
  rendering_speed: "TURBO",
  output_format: "jpeg",
  size: "2K",
  width: 1920,
  height: 1080,
  nsfw_checker: true,
}
const STANDARD = 5
const LARGE = 10

let provider: KieImageProvider
let png: Buffer
const lastModel = () => mocks.runKieTask.mock.calls.at(-1)?.[0] as string
const lastInput = () => mocks.runKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>
const lastOpts = () => mocks.runKieTask.mock.calls.at(-1)?.[5] as Record<string, unknown>
const sourceIs = (width: number, height: number) => mocks.probeImageDisplaySize.mockImplementation(async (url: string) => (url === SRC ? { width, height } : undefined))

beforeAll(async () => {
  png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toBuffer()
})

beforeEach(() => {
  // SRC and its siblings are on this install's storage.
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.clearAllMocks()
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example.com/result.png"] } })
  mocks.safeFetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => png })
  mocks.uploadBufferToR2.mockResolvedValue("https://cdn.example.com/converted.png")
  mocks.probeImageDisplaySize.mockReset()
  mocks.probeImageDisplaySize.mockResolvedValue(undefined)
  provider = new KieImageProvider()
})

describe("Ideogram 4.6 Dev's provider configs", () => {
  it("text to image and edit, the provider's ids, an explicit field list each", () => {
    expect(KIE_IMAGE_MODELS[T2I]).toMatchObject({
      model: "ideogram/v4-6-dev-text-to-image",
      inputFields: ["prompt", "image_size", "enable_prompt_expansion", "seed"],
      seedRange: { min: 0, max: 2147483647 },
    })
    expect(KIE_IMAGE_MODELS[I2I]).toMatchObject({
      model: "ideogram/v4-6-dev-edit",
      inputFields: ["prompt", "image_url", "reference_image_urls", "image_size", "seed"],
      seedRange: { min: 0, max: 2147483647 },
      inputType: "image-to-image",
      imageParam: "image_url",
      acceptedImageFormats: ["jpeg", "png", "webp"],
      maxInputImageBytes: 30 * 1024 * 1024,
    })
    for (const id of [T2I, I2I]) {
      // The provider refuses its content-filter field on this model: none is declared, none sent.
      expect(KIE_IMAGE_MODELS[id]!.safetyLevers).toBeUndefined()
      expect(KIE_IMAGE_MODELS[id]!.inputFieldsByFormat).toBeUndefined()
      expect(KIE_IMAGE_MODELS[id]!.costFromTaskRecord).toBeUndefined()
      expect(KIE_IMAGE_MODELS[id]!.credits).toBe(STANDARD)
    }
    // The edit takes no prompt expansion.
    expect(KIE_IMAGE_MODELS[I2I]!.inputFields).not.toContain("enable_prompt_expansion")
  })
})

describe("Ideogram 4.6 Dev text to image on the wire", () => {
  it("names nothing: 1:1 at 2K as a pixel size, and only the prompt beside it", async () => {
    const result = await provider.generateImage("a poster that says PORT ELLIS", undefined, T2I)
    expect(lastModel()).toBe("ideogram/v4-6-dev-text-to-image")
    expect(lastInput()).toEqual({ prompt: "a poster that says PORT ELLIS", image_size: { width: 2048, height: 2048 } })
    expect(lastOpts()).toMatchObject({ modelKey: T2I, dimensions: { resolution: "2K" } })
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })

  it("every ratio at every size goes as its fixed pixel size, recorded at the rate of the size picked", async () => {
    for (const ratio of IDEOGRAM_4_6_DEV_RATIOS) {
      for (const resolution of IDEOGRAM_4_6_DEV_RESOLUTIONS) {
        const result = await provider.generateImage("x", undefined, T2I, { aspect_ratio: ratio, resolution })
        const [width, height] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio][resolution]
        expect(lastInput(), `${ratio} ${resolution}`).toEqual({ prompt: "x", image_size: { width, height } })
        const kieCredits = resolution === "4K" ? LARGE : STANDARD
        expect(result.cost).toBeCloseTo(kieCredits * KIE_CREDIT_USD, 10)
        expect(mocks.logCreditAudit.mock.calls.at(-1)?.[0]).toMatchObject({ modelKey: T2I, expectedKieCredits: kieCredits })
      }
    }
  })

  it("never sends a field the provider refuses, a ratio, a size name or another model's lever", async () => {
    await provider.generateImage("a poster", undefined, T2I, { ...REFUSED, ...OTHER_MODELS, aspect_ratio: "16:9", resolution: "4K", seed: 42 })
    expect(lastInput()).toEqual({ prompt: "a poster", image_size: { width: 4096, height: 2304 }, seed: 42 })
  })

  it("prompt expansion: sent as chosen, left to the provider's own default (on) when not chosen", async () => {
    await provider.generateImage("x", undefined, T2I, { expand_prompt: false })
    expect(lastInput()).toEqual({ prompt: "x", image_size: { width: 2048, height: 2048 }, enable_prompt_expansion: false })
    await provider.generateImage("x", undefined, T2I, { expand_prompt: true })
    expect(lastInput()).toEqual({ prompt: "x", image_size: { width: 2048, height: 2048 }, enable_prompt_expansion: true })
    await provider.generateImage("x", undefined, T2I, { expand_prompt: "yes" })
    expect(lastInput()).toEqual({ prompt: "x", image_size: { width: 2048, height: 2048 } })
  })

  it("a ratio it does not list goes as the nearest it does; auto, which text to image has none of, as 1:1", async () => {
    await provider.generateImage("x", undefined, T2I, { aspect_ratio: "5:4", resolution: "1K" })
    expect(lastInput().image_size).toEqual({ width: 1024, height: 768 })
    await provider.generateImage("x", undefined, T2I, { aspect_ratio: "auto", resolution: "1K" })
    expect(lastInput().image_size).toEqual({ width: 1024, height: 1024 })
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalled()
  })

  it("a size in another spelling is sent as the size it was priced at, anything else as 2K", async () => {
    await provider.generateImage("x", undefined, T2I, { resolution: "4k" })
    expect(lastInput().image_size).toEqual({ width: 4096, height: 4096 })
    const odd = await provider.generateImage("x", undefined, T2I, { resolution: "2 MP" })
    expect(lastInput().image_size).toEqual({ width: 2048, height: 2048 })
    expect(odd.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })

  it.each([
    [-1, undefined],
    [0, 0],
    [2147483647, 2147483647],
    [2147483648, undefined],
    [1.5, undefined],
  ])("a seed of %s is sent as %s: only 0 to 2147483647", async (seed, sentSeed) => {
    await provider.generateImage("x", undefined, T2I, { seed })
    expect(lastInput().seed).toBe(sentSeed)
  })
})

describe("Ideogram 4.6 Dev edit that follows its source's size sends only a file stored here", () => {
  // "auto" is the size of whatever the provider fetches, and a link on another
  // host can serve a different picture after our read. Every lane stores the
  // picture first (lib/auto-source-input.ts), so one that reaches the send
  // anywhere else is a lane that skipped the copy: nothing is sent.
  const OTHER = "https://pictures.example.org/p.png"
  const readable = (url: string, result?: { width: number; height: number }) =>
    mocks.probeImageDisplaySize.mockImplementation(async (u: string) => (u === url ? { width: 1024, height: 768 } : u === RESULT ? result : undefined))

  it.each([
    ["a link on another host", OTHER],
    ["a transform address on this install's host", "https://cdn.example.com/cdn-cgi/image/width=800/https://pictures.example.org/p.png"],
    ["an escaped path", "https://cdn.example.com/a/%2e%2e/cdn-cgi/image/width=800/https://pictures.example.org/p.png"],
    ["a link two parsers read differently", "https://cdn.example.com\\@pictures.example.org/p.png"],
  ])("%s is never sent on auto or with no ratio, however small it reads", async (_name, url) => {
    readable(url)
    await expect(provider.editImage(url, "x", I2I, { aspect_ratio: "auto", resolution: "2K" })).rejects.toThrow()
    await expect(provider.editImage(url, "x", I2I, { aspect_ratio: "auto", resolution: "4K" })).rejects.toThrow()
    await expect(provider.editImage(url, "x", I2I, { resolution: "1K" })).rejects.toThrow()
    await expect(provider.generateImage("x", [url], T2I, { aspect_ratio: "auto", resolution: "2K" })).rejects.toThrow()
    expect(mocks.runKieTask).not.toHaveBeenCalled()
  })

  it("a named ratio needs no read and no copy: its listed size goes, whatever the link", async () => {
    await provider.editImage(OTHER, "x", I2I, { aspect_ratio: "4:3", resolution: "2K" })
    const [width, height] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES["4:3"]["2K"]
    expect(lastInput().image_size).toEqual({ width, height })
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalled()
  })
})

describe("Ideogram 4.6 Dev: after auto is sent the returned picture is always read", () => {
  const alerts = () => vi.spyOn(console, "error").mockImplementation(() => {})
  const reads = (source: { width: number; height: number }, result?: { width: number; height: number }) =>
    mocks.probeImageDisplaySize.mockImplementation(async (u: string) => (u === SRC ? source : u === RESULT ? result : undefined))

  it("one rendered above the size priced is recorded at its real cost, with an alert", async () => {
    const alert = alerts()
    // Just under the line, and the provider returned it past the line.
    reads({ width: 2048, height: 2016 }, { width: 2112, height: 2080 })
    const result = await provider.editImage(SRC, "x", I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(lastInput().image_size).toBe("auto")
    expect(result.cost).toBeCloseTo(LARGE * KIE_CREDIT_USD, 10)
    expect(result.renderedSizeTier).toBe("4K")
    expect(alert.mock.calls.some((c) => String(c[0]).includes("[ALERT]") && String(c[0]).includes(I2I))).toBe(true)
    alert.mockRestore()
  })

  it("one at the size seen at the send raises nothing; one that cannot be read keeps the size seen at the send", async () => {
    const alert = alerts()
    reads({ width: 1024, height: 768 }, { width: 1024, height: 768 })
    const same = await provider.editImage(SRC, "x", I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(same.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
    expect(same.renderedSizeTier).toBe("2K")
    reads({ width: 1024, height: 768 })
    const unread = await provider.editImage(SRC, "x", I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(unread.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
    expect(unread.renderedSizeTier).toBe("2K")
    expect(alert.mock.calls.some((c) => String(c[0]).includes("[ALERT]"))).toBe(false)
    alert.mockRestore()
  })

  it("a source just under the line whose sides are not multiples of 32 is not sent as auto on a run priced below 4K", async () => {
    reads({ width: 2000, height: 2090 })
    const result = await provider.editImage(SRC, "x", I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(lastInput().image_size).not.toBe("auto")
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })
})

describe("Ideogram 4.6 Dev's seed is an integer on the wire", () => {
  it.each([
    ["42", 42],
    [" 7 ", 7],
    ["0", 0],
    ["2147483648", undefined],
    ["1.5", undefined],
    ["abc", undefined],
    ["", undefined],
  ])("a seed that arrives as the text %j is sent as %s, never as text", async (seed, sentSeed) => {
    await provider.generateImage("x", undefined, T2I, { seed })
    expect(lastInput().seed).toBe(sentSeed)
    await provider.editImage(SRC, "x", I2I, { aspect_ratio: "1:1", seed })
    expect(lastInput().seed).toBe(sentSeed)
  })
})

describe("Ideogram 4.6 Dev edit on the wire", () => {
  it("text to image sent images runs on the edit endpoint: the first is edited, the rest are references", async () => {
    const result = await provider.generateImage("the same poster in snow", urls(3), T2I, { ...REFUSED, ...OTHER_MODELS, aspect_ratio: "3:4", resolution: "2K", seed: 7, expand_prompt: false })
    expect(lastModel()).toBe("ideogram/v4-6-dev-edit")
    expect(lastInput()).toEqual({
      prompt: "the same poster in snow",
      image_url: urls(3)[0],
      reference_image_urls: urls(3).slice(1),
      image_size: { width: 1536, height: 2048 },
      seed: 7,
    })
    expect(lastOpts()).toMatchObject({ modelKey: I2I, dimensions: { resolution: "2K" } })
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
    // A ratio was named: the source is never read.
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalled()
  })

  it("one image sends no reference list; past 4 references the first 4 go", async () => {
    await provider.generateImage("x", urls(1), I2I, { aspect_ratio: "1:1" })
    expect(lastInput()).toEqual({ prompt: "x", image_url: urls(1)[0], image_size: { width: 2048, height: 2048 } })
    await provider.generateImage("x", urls(5), I2I, { aspect_ratio: "1:1" })
    expect(lastInput().reference_image_urls).toEqual(urls(5).slice(1))
    await provider.generateImage("x", urls(8), I2I, { aspect_ratio: "1:1" })
    expect(lastInput().image_url).toBe(urls(8)[0])
    expect(lastInput().reference_image_urls).toEqual(urls(8).slice(1, 5))
  })

  it("never sends prompt expansion, which the edit refuses, even when the node carries it", async () => {
    await provider.generateImage("x", urls(1), I2I, { aspect_ratio: "1:1", expand_prompt: true, enable_prompt_expansion: true })
    expect(lastInput()).not.toHaveProperty("enable_prompt_expansion")
    await provider.editImage(SRC, "x", I2I, { aspect_ratio: "1:1", expand_prompt: false })
    expect(lastInput()).not.toHaveProperty("enable_prompt_expansion")
  })

  it("editImage lane: the prompt is kept, the source sent, the strays dropped", async () => {
    const result = await provider.editImage(SRC, "make it winter", I2I, { ...REFUSED, ...OTHER_MODELS, aspect_ratio: "16:9", resolution: "4K", seed: 3 })
    expect(lastModel()).toBe("ideogram/v4-6-dev-edit")
    expect(lastInput()).toEqual({ prompt: "make it winter", image_url: SRC, image_size: { width: 4096, height: 2304 }, seed: 3 })
    expect(result.cost).toBeCloseTo(LARGE * KIE_CREDIT_USD, 10)
  })
})

describe("an Ideogram 4.6 Dev edit on auto: the size sent is the size it was priced at", () => {
  it("a small source priced at the lower rate sends the provider's auto", async () => {
    sourceIs(1536, 2048)
    const result = await provider.generateImage("fix the sign", [SRC], I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(mocks.probeImageDisplaySize).toHaveBeenCalledWith(SRC)
    expect(lastInput()).toEqual({ prompt: "fix the sign", image_url: SRC, image_size: "auto" })
    expect(lastOpts()).toMatchObject({ dimensions: { resolution: "2K" } })
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })

  it("a large source priced at 4K sends auto and is recorded at the 4K rate", async () => {
    sourceIs(3000, 4000)
    const result = await provider.generateImage("fix the sign", [SRC, ...urls(2)], I2I, { aspect_ratio: "auto", resolution: "4K" })
    expect(lastInput()).toEqual({ prompt: "fix the sign", image_url: SRC, reference_image_urls: urls(2), image_size: "auto" })
    expect(result.cost).toBeCloseTo(LARGE * KIE_CREDIT_USD, 10)
  })

  it("held at 4K because the source could not be read earlier, a source now seen to be small sends auto, recorded at the lower rate", async () => {
    sourceIs(800, 600)
    const result = await provider.editImage(SRC, "fix the sign", I2I, { aspect_ratio: "auto", resolution: "4K" })
    expect(lastInput()).toEqual({ prompt: "fix the sign", image_url: SRC, image_size: "auto" })
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })

  it("a source that still cannot be read, on a run that named auto and was priced at 4K, sends auto: no picture costs more", async () => {
    const held = await provider.generateImage("x", [SRC], I2I, { aspect_ratio: "auto", resolution: "4K" })
    // Read twice before giving up on it.
    expect(mocks.probeImageDisplaySize.mock.calls.filter(([url]) => url === SRC)).toHaveLength(2)
    expect(lastInput().image_size).toBe("auto")
    // Nothing measured, the picture made included: the dearer rate, and no size is claimed.
    expect(held.cost).toBeCloseTo(LARGE * KIE_CREDIT_USD, 10)
    expect(held.renderedSizeTier).toBeUndefined()
  })

  it("sent blind, the recorded cost and the size told to the settle follow the picture the provider made", async () => {
    mocks.probeImageDisplaySize.mockImplementation(async (url: string) => (url === RESULT ? { width: 1024, height: 768 } : undefined))
    const small = await provider.generateImage("x", [SRC], I2I, { aspect_ratio: "auto", resolution: "4K" })
    expect(lastInput().image_size).toBe("auto")
    expect(small.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
    expect(small.renderedSizeTier).toBe("2K")
    mocks.probeImageDisplaySize.mockImplementation(async (url: string) => (url === RESULT ? { width: 3000, height: 4000 } : undefined))
    const large = await provider.editImage(SRC, "x", I2I, { aspect_ratio: "auto", resolution: "4K" })
    expect(large.cost).toBeCloseTo(LARGE * KIE_CREDIT_USD, 10)
    expect(large.renderedSizeTier).toBe("4K")
  })

  it("a source read at send tells the settle the size it rendered; only a listed size goes without reading the result", async () => {
    sourceIs(800, 600)
    const result = await provider.generateImage("x", [SRC], I2I, { aspect_ratio: "auto", resolution: "4K" })
    expect(result.renderedSizeTier).toBe("2K")
    expect(mocks.probeImageDisplaySize).toHaveBeenCalledWith(RESULT)
    mocks.probeImageDisplaySize.mockClear()
    const named = await provider.generateImage("x", [SRC], I2I, { aspect_ratio: "3:4", resolution: "4K" })
    expect(named.renderedSizeTier).toBe("4K")
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalledWith(RESULT)
  })

  it("a source that cannot be read on a run priced below 4K is never sent: read twice, then the job fails with its reason (decided 2026-12-27)", async () => {
    for (const resolution of ["1K", "2K", undefined]) {
      mocks.probeImageDisplaySize.mockClear()
      await expect(provider.generateImage("x", [SRC], I2I, { aspect_ratio: "auto", resolution })).rejects.toThrow(/size of the source image could not be read/i)
      expect(mocks.probeImageDisplaySize).toHaveBeenCalledTimes(2)
    }
    await expect(provider.editImage(SRC, "x", I2I, { aspect_ratio: "auto", resolution: "2K" })).rejects.toThrow(/size of the source image could not be read/i)
    expect(mocks.runKieTask).not.toHaveBeenCalled()
  })

  it("a source read on the second try runs as if it had been read at once", async () => {
    mocks.probeImageDisplaySize.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ width: 1536, height: 2048 })
    const result = await provider.generateImage("x", [SRC], I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(lastInput().image_size).toBe("auto")
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })

  it("a large source on a run priced at the lower rate is never sent as auto: its nearest ratio at the size priced", async () => {
    sourceIs(3000, 4000)
    const result = await provider.generateImage("x", [SRC], I2I, { aspect_ratio: "auto", resolution: "2K" })
    expect(lastInput()).toEqual({ prompt: "x", image_url: SRC, image_size: { width: 1536, height: 2048 } })
    expect(result.cost).toBeCloseTo(STANDARD * KIE_CREDIT_USD, 10)
  })

  it("no ratio named: auto only when the source is seen to fit the size priced, else a pixel size", async () => {
    sourceIs(1200, 800)
    await provider.generateImage("x", [SRC], I2I, { resolution: "1K" })
    expect(lastInput().image_size).toBe("auto")
    sourceIs(6000, 4000)
    await provider.generateImage("x", [SRC], I2I, { resolution: "1K" })
    expect(lastInput().image_size).toEqual({ width: 1056, height: 704 })
    // A small source on a run that asked for 4K: 4K is what it gets, at the source's nearest ratio.
    sourceIs(1200, 800)
    const asked4k = await provider.generateImage("x", [SRC], I2I, { resolution: "4K" })
    expect(lastInput().image_size).toEqual({ width: 4032, height: 2688 })
    expect(asked4k.cost).toBeCloseTo(LARGE * KIE_CREDIT_USD, 10)
    sourceIs(6000, 4000)
    await provider.generateImage("x", [SRC], I2I, { resolution: "4K" })
    expect(lastInput().image_size).toBe("auto")
  })

  it("no ratio named and a source that cannot be read: no square is made up, the job fails with its reason, at every size (decided 2026-12-27)", async () => {
    for (const resolution of ["1K", "2K", "4K", undefined]) {
      await expect(provider.generateImage("x", [SRC], I2I, { resolution })).rejects.toThrow(/size of the source image could not be read/i)
    }
    expect(mocks.runKieTask).not.toHaveBeenCalled()
  })

  it("whatever the source and the size priced, the size sent is never above the size priced", async () => {
    const sources = [undefined, { width: 640, height: 480 }, { width: 2048, height: 2048 }, { width: 2048, height: 2080 }, { width: 8000, height: 6000 }]
    for (const source of sources) {
      for (const resolution of ["1K", "2K", "4K", undefined]) {
        for (const ratio of ["auto", undefined]) {
          mocks.probeImageDisplaySize.mockImplementation(async (url: string) => (url === SRC ? source : undefined))
          mocks.runKieTask.mockClear()
          const at = `${JSON.stringify(source)} ${resolution} ${ratio}`
          const run = provider.generateImage("x", [SRC], I2I, { aspect_ratio: ratio, resolution })
          // A source nobody could read is sent only as the "auto" of a run that
          // named it and was priced at 4K; every other such run is not sent.
          if (source === undefined && !(ratio === "auto" && resolution === "4K")) {
            await expect(run, at).rejects.toThrow()
            expect(mocks.runKieTask, at).not.toHaveBeenCalled()
            continue
          }
          await run
          const sent = lastInput().image_size as "auto" | { width: number; height: number }
          const sentLarge = sent === "auto"
            ? source === undefined ? undefined : source.width * source.height > 2048 * 2048
            : sent.width * sent.height > 2048 * 2048
          // Large is sent only on a run priced at 4K.
          if (resolution !== "4K") expect(sentLarge, at).toBe(false)
        }
      }
    }
  })
})
