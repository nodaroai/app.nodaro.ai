import { KIE_IMAGE_SEND } from "../content-check-fields.js"
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest"

const mocks = vi.hoisted(() => {
  const mockRunKieTask = vi.fn()
  const mockCreateSanitizedError = vi.fn((msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`))
  const mockSafeFetch = vi.fn()
  const mockUploadBufferToR2 = vi.fn()
  const mockRunFluxKontextTask = vi.fn()
  const mockLogCreditAudit = vi.fn()
  const mockProbeImageDisplaySize = vi.fn()
  return { mockRunKieTask, mockCreateSanitizedError, mockSafeFetch, mockUploadBufferToR2, mockRunFluxKontextTask, mockLogCreditAudit, mockProbeImageDisplaySize }
})

// The first input image's size, read only where the model's own auto is not
// taken (Seedream 5.5's edit at 3K). No read answers here unless a test says so.
vi.mock("../../../lib/image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/image-source-size.js")>()),
  probeImageDisplaySize: mocks.mockProbeImageDisplaySize,
}))

// The credit audit row: what the run is expected to cost, read below.
vi.mock("../../../lib/credit-audit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/credit-audit.js")>()),
  logCreditAudit: mocks.mockLogCreditAudit,
}))

vi.mock("../client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../client.js")>()
  return {
      // Real class so `err instanceof KieError` checks in image.ts stay honest.
      KieError: actual.KieError,
      runKieTask: mocks.mockRunKieTask,
      createSanitizedError: mocks.mockCreateSanitizedError,
  }
})
// Flux Kontext runs on its own endpoint through this client, not runKieTask.
vi.mock("../kontext-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../kontext-client.js")>()),
  runFluxKontextTask: mocks.mockRunFluxKontextTask,
}))

// Spread the real module: editImage now imports the shared image-format
// chokepoint from ../video.js, which pulls the KIE_VIDEO_* maps out of
// models.js. A fixture-only mock would leave those undefined.
vi.mock("../models.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../models.js")>()
  return {
    ...actual,
    KIE_IMAGE_MODELS: {
      // Seedream 5 Flash — the REAL configs, so the `resolutionParam: "size"`
      // declaration (its schema has no `resolution`/`quality`) is what is tested.
      "seedream-5-flash": actual.KIE_IMAGE_MODELS["seedream-5-flash"],
      "seedream-5-flash-i2i": actual.KIE_IMAGE_MODELS["seedream-5-flash-i2i"],
      // Seedream 5.5 — the REAL configs: `size`, the per-image cost and the 10-image cap.
      "seedream-5-5": actual.KIE_IMAGE_MODELS["seedream-5-5"],
      "seedream-5-5-i2i": actual.KIE_IMAGE_MODELS["seedream-5-5-i2i"],
      "nano-banana": { model: "nano-banana-pro", cost: 0.02, inputType: "text-to-image", extraParams: { output_format: "png" } },
      "nano-banana-pro": actual.KIE_IMAGE_MODELS["nano-banana-pro"],
      // Nano Banana 3 — the REAL config: its field list, 8K and the background.
      "nano-banana-3": actual.KIE_IMAGE_MODELS["nano-banana-3"],
      // Nano Banana 3 Upscale — the REAL config: one image_url and a target resolution, nothing else.
      "nano-banana-3-upscale": actual.KIE_IMAGE_MODELS["nano-banana-3-upscale"],
      "flux": { model: "flux-2/pro-text-to-image", cost: 0.05, inputType: "text-to-image", extraParams: {} },
      // Flux Kontext — the REAL configs: their camelCase `extraParams`
      // (`aspectRatio`, `outputFormat`) are what the aspect-ratio rename is tested against.
      "flux-kontext": actual.KIE_IMAGE_MODELS["flux-kontext"],
      "flux-kontext-max": actual.KIE_IMAGE_MODELS["flux-kontext-max"],
      // GPT Image 1.5 — t2i endpoint IGNORES a supplied anchor; the i2i sibling
      // consumes it via input_urls. Mirrors the real models.ts shapes (t2i has no
      // inputType/imageParam) so the t2i→i2i anchor routing is exercised honestly.
      "gpt-image": { model: "gpt-image/1.5-text-to-image", cost: 0.02, extraParams: { aspect_ratio: "3:2", quality: "medium" } },
      "gpt-image-i2i": { model: "gpt-image/1.5-image-to-image", cost: 0.02, inputType: "image-to-image", imageParam: "input_urls", extraParams: { aspect_ratio: "3:2", quality: "medium" } },
      // GPT Image 2 — same quirk; resolution-based pricing instead of quality.
      // `cost` differs from every figure KIE bills on purpose: a picture's
      // recorded cost must come from GPT_IMAGE_2_KIE_CREDITS, not from here.
      "gpt-image-2": { model: "gpt-image-2-text-to-image", cost: 0.02, extraParams: { aspect_ratio: "16:9", resolution: "1K" } },
      "gpt-image-2-i2i": { model: "gpt-image-2-image-to-image", cost: 0.02, inputType: "image-to-image", imageParam: "input_urls", extraParams: { aspect_ratio: "16:9", resolution: "1K" } },
      // GPT Image 2.5 Flare — same family quirk; widest ratio set, no cross-field limit.
      // GPT Image 2.6 — the REAL configs: what is tested is what they declare.
      "gpt-image-2-6-flare": actual.KIE_IMAGE_MODELS["gpt-image-2-6-flare"],
      "gpt-image-2-6-flare-i2i": actual.KIE_IMAGE_MODELS["gpt-image-2-6-flare-i2i"],
      "gpt-image-2-6-economy": actual.KIE_IMAGE_MODELS["gpt-image-2-6-economy"],
      "gpt-image-2-6-economy-i2i": actual.KIE_IMAGE_MODELS["gpt-image-2-6-economy-i2i"],
      "gpt-image-2-6-sunburst-i2i": actual.KIE_IMAGE_MODELS["gpt-image-2-6-sunburst-i2i"],
      // MiniMax H3 Image — the REAL configs: an allow-listed body, priced by size and references.
      "minimax-h3-image": actual.KIE_IMAGE_MODELS["minimax-h3-image"],
      "minimax-h3-image-i2i": actual.KIE_IMAGE_MODELS["minimax-h3-image-i2i"],
      // Kling Image 4.0 — the REAL configs: one endpoint, a body built whole.
      "kling-image-4": actual.KIE_IMAGE_MODELS["kling-image-4"],
      "kling-image-4-i2i": actual.KIE_IMAGE_MODELS["kling-image-4-i2i"],
      "gpt-image-2-5-flare": { model: "gpt-image-2-5-flare-text-to-image", cost: 0.03, extraParams: { aspect_ratio: "16:9", resolution: "1K" } },
      "gpt-image-2-5-flare-i2i": { model: "gpt-image-2-5-flare-image-to-image", cost: 0.03, inputType: "image-to-image", imageParam: "input_urls", extraParams: { aspect_ratio: "16:9", resolution: "1K" } },
      "grok-i2i": { model: "grok-imagine/image-to-image", cost: 0.04, inputType: "image-to-image", imageParam: "image_urls", extraParams: {} },
      // Z-Image — the family's SHORTEST prompt cap (1000 chars, docs.kie.ai), so
      // it is the fixture the per-provider clamp is exercised on.
      "z-image": { model: "z-image", cost: 0.004, extraParams: { aspect_ratio: "16:9" } },
      "recraft-upscale": { model: "recraft/crisp-upscale", cost: 0.04, inputType: "image-to-image", imageParam: "image", extraParams: {} },
      "recraft-remove-bg": { model: "recraft/remove-background", cost: 0.03, inputType: "image-to-image", imageParam: "image", extraParams: {} },
      "nano-banana-edit": { model: "google/nano-banana-edit", cost: 0.04, inputType: "image-to-image", imageParam: "image_urls", extraParams: {} },
      // The REAL config, so its `maskEditColor: "black"` declaration is what is tested.
      "ideogram-edit": actual.KIE_IMAGE_MODELS["ideogram-edit"],
      // SKUs whose KIE schema types `seed` as a STRING (google/imagen4 and
      // imagen4-ultra are the real ones). One per lane, so both input builders
      // are shown to honour the declaration — not a model name.
      "string-seed-t2i": { model: "test/string-seed-t2i", cost: 0.01, seedType: "string", extraParams: {} },
      "string-seed-edit": { model: "test/string-seed-edit", cost: 0.01, inputType: "image-to-image", imageParam: "image_url", seedType: "string", extraParams: {} },
    },
  }
})

// editImage now runs its source image through ensureImageForProvider (the
// shared format chokepoint), which downloads via safeFetch and — for a format
// the SKU does not accept — re-uploads a JPEG to R2. Serve a real 8x8 PNG so
// every test below takes the already-accepted pass-through path and neither
// the network nor R2 is touched. See image-format-normalize.test.ts for the
// conversion behaviour itself.
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.mockSafeFetch }))
// The running job's recorded request, read by the content guard's wire check.
const jobRow = vi.hoisted(() => ({ inputData: {} as Record<string, unknown>, error: null as { message: string } | null }))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ single: async () => (jobRow.error ? { data: null, error: jobRow.error } : { data: { input_data: jobRow.inputData }, error: null }) }) }) }) },
}))
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: mocks.mockUploadBufferToR2,
}))

import sharp from "sharp"
import { KieError } from "../client.js"
import { KieImageProvider, displayedGreyMask } from "../image.js"
import { getMaxImagePromptChars } from "@nodaro/shared/models"
import { GPT_IMAGE_2_KIE_CREDITS, KIE_CREDIT_USD, KIE_IMAGE_MODELS } from "../models.js"

let provider: KieImageProvider
let pngFixture: Buffer

beforeAll(async () => {
  pngFixture = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#fff" },
  }).png().toBuffer()
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockRunKieTask.mockResolvedValue({
    resultJson: { resultUrls: ["https://kie.example.com/result.png"] },
  })
  mocks.mockSafeFetch.mockResolvedValue({
    ok: true,
    status: 200,
    arrayBuffer: async () => pngFixture,
  })
  mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.example.com/converted.jpg")
  provider = new KieImageProvider()
})

describe("KieImageProvider.generateImage", () => {
  it("happy path with default model (nano-banana)", async () => {
    const result = await provider.generateImage("a cat")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith("nano-banana-pro", expect.objectContaining({ prompt: "a cat" }), KIE_IMAGE_SEND, undefined, undefined, expect.objectContaining({ modelKey: "nano-banana" }))
    expect(result.url).toBe("https://kie.example.com/result.png")
    expect(result.cost).toBe(0.02)
  })

  it("uses custom model (flux)", async () => {
    const result = await provider.generateImage("a dog", undefined, "flux")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith("flux-2/pro-text-to-image", expect.objectContaining({ prompt: "a dog" }), KIE_IMAGE_SEND, undefined, undefined, expect.objectContaining({ modelKey: "flux" }))
    expect(result.cost).toBe(0.05)
  })

  it("flux-kontext: the caller's aspect ratio reaches the Kontext endpoint as camelCase `aspectRatio`, never beside the config default", async () => {
    // The Kontext endpoint reads camelCase fields; the config default
    // `aspectRatio: "16:9"` beside a snake_case `aspect_ratio` won — every
    // picture came out 1280×720 (prod 2026-10-28, six 9:16 / 3:4 runs).
    mocks.mockRunFluxKontextTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example.com/k.png"] } })
    for (const kontext of ["flux-kontext", "flux-kontext-max"]) {
      await provider.generateImage("a tall tree", undefined, kontext, { aspect_ratio: "9:16" })
      const [, input] = mocks.mockRunFluxKontextTask.mock.calls.at(-1) as [string, Record<string, unknown>]
      expect(input.aspectRatio).toBe("9:16")
      expect(input).not.toHaveProperty("aspect_ratio")
      expect(input.outputFormat).toBe("jpeg")
    }
    // No caller choice: the config default stands.
    await provider.generateImage("a wide field", undefined, "flux-kontext")
    const [, input] = mocks.mockRunFluxKontextTask.mock.calls.at(-1) as [string, Record<string, unknown>]
    expect(input.aspectRatio).toBe("16:9")
    expect(input).not.toHaveProperty("aspect_ratio")
  })

  it("throws for unsupported model", async () => {
    await expect(provider.generateImage("test", undefined, "unsupported")).rejects.toThrow()
    expect(mocks.mockCreateSanitizedError).toHaveBeenCalled()
  })

  it("passes reference images as image_input for t2i models", async () => {
    await provider.generateImage("style", ["https://ref1.png"], "nano-banana")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      "nano-banana-pro",
      expect.objectContaining({ image_input: ["https://ref1.png"] }),
      KIE_IMAGE_SEND,
      undefined,
      undefined,
      expect.objectContaining({ modelKey: "nano-banana" }),
    )
  })

  it("passes reference images via array imageParam for grok (image_urls)", async () => {
    await provider.generateImage("edit", ["https://img.png"], "grok-i2i")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      "grok-imagine/image-to-image",
      expect.objectContaining({ image_urls: ["https://img.png"] }),
      KIE_IMAGE_SEND,
      undefined,
      undefined,
      expect.objectContaining({ modelKey: "grok-i2i" }),
    )
  })

  it("throws when no URL in result", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce({ resultJson: { resultUrls: [] } })
    await expect(provider.generateImage("test")).rejects.toThrow()
  })

  // Prod 2026-09-07: three z-image runs from one workflow reached KIE with a
  // prompt over the model's 1000-char cap and came back
  // {"code":500,"msg":"The text length cannot exceed the maximum limit"}. The
  // per-provider cap was enforced only inside the structured prompt assembler,
  // so the flat path (orchestrator / API / MCP) sent whatever it was handed.
  it("truncates a prompt over the provider's cap instead of sending it (z-image, 1000)", async () => {
    await provider.generateImage("x".repeat(4000), undefined, "z-image")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as { prompt: string }
    expect(input.prompt.length).toBe(getMaxImagePromptChars("z-image"))
    expect(input.prompt.endsWith("...")).toBe(true)
  })

  it("leaves a prompt inside the cap byte-identical", async () => {
    await provider.generateImage("a short prompt", undefined, "z-image")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as { prompt: string }
    expect(input.prompt).toBe("a short prompt")
  })

  // The cap follows the FINAL provider: the t2i → i2i swap below raises
  // gpt-image-2's 5000 to gpt-image-2-i2i's 20000, so an 8000-char prompt that
  // would be cut on the t2i lane must survive intact on the i2i one.
  it("clamps against the swapped-to provider, not the requested one", async () => {
    await provider.generateImage("y".repeat(8000), ["https://ref1.png"], "gpt-image-2")
    const input = mocks.mockRunKieTask.mock.calls[0][1] as { prompt: string }
    expect(input.prompt.length).toBe(8000)
  })

  it("passes aspect_ratio through to KIE for nano-banana (Pro endpoint accepts aspect_ratio, not image_size)", async () => {
    await provider.generateImage("wide shot", undefined, "nano-banana", { aspect_ratio: "9:16" })
    const callArgs = mocks.mockRunKieTask.mock.calls[0]
    expect(callArgs[0]).toBe("nano-banana-pro")
    expect(callArgs[1]).toMatchObject({ aspect_ratio: "9:16" })
    expect(callArgs[1]).not.toHaveProperty("image_size")
    expect(callArgs[1]).not.toHaveProperty("resolution")
  })
})

describe("KieImageProvider.generateImage — GPT Image t2i → i2i anchor routing", () => {
  // Regression: GPT Image text-to-image endpoints ignore a supplied anchor (they
  // generate from the prompt only → entity identity loss). When a reference image
  // is present, generateImage must route to the i2i sibling so the anchor is
  // consumed via input_urls (NOT image_input, which the t2i endpoint drops).

  it("gpt-image-2 + anchor routes to gpt-image-2-image-to-image via input_urls", async () => {
    const result = await provider.generateImage("front 3/4 view", ["https://anchor.png"], "gpt-image-2")
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image-2-image-to-image")
    expect(body).toMatchObject({ input_urls: ["https://anchor.png"] })
    expect(body).not.toHaveProperty("image_input")
    // pricing parity: the i2i sibling costs the same as the t2i base
    expect(result.cost).toBe(GPT_IMAGE_2_KIE_CREDITS["1K"] * KIE_CREDIT_USD)
  })

  it("gpt-image-2 WITHOUT an anchor stays on gpt-image-2-text-to-image", async () => {
    await provider.generateImage("a stone castle", undefined, "gpt-image-2")
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image-2-text-to-image")
    expect(body).not.toHaveProperty("input_urls")
    expect(body).not.toHaveProperty("image_input")
  })

  it("gpt-image (1.5) + anchor routes to gpt-image/1.5-image-to-image via input_urls", async () => {
    await provider.generateImage("smiling expression", ["https://a.png", "https://b.png"], "gpt-image")
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image/1.5-image-to-image")
    expect(body).toMatchObject({ input_urls: ["https://a.png", "https://b.png"] })
    expect(body).not.toHaveProperty("image_input")
  })

  it("gpt-image (1.5) WITHOUT an anchor stays on gpt-image/1.5-text-to-image", async () => {
    await provider.generateImage("a wide landscape", undefined, "gpt-image")
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image/1.5-text-to-image")
    expect(body).not.toHaveProperty("input_urls")
  })

  it("gpt-image-2.5 + anchor routes to the flare i2i endpoint via input_urls", async () => {
    await provider.generateImage("front 3/4 view", ["https://anchor.png"], "gpt-image-2-5-flare")
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image-2-5-flare-image-to-image")
    expect(body).toMatchObject({ input_urls: ["https://anchor.png"] })
    expect(body).not.toHaveProperty("image_input")
  })

  it("gpt-image-2.5 WITHOUT an anchor stays on the flare t2i endpoint", async () => {
    await provider.generateImage("a stone castle", undefined, "gpt-image-2-5-flare")
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image-2-5-flare-text-to-image")
    expect(body).not.toHaveProperty("input_urls")
  })

  // The four ratios GPT Image 2.5 adds (27:16, 16:27, 9:8, 8:9) are novel to the
  // whole platform. Assert they reach KIE VERBATIM as `aspect_ratio` — the named
  // image_size rewrite (RATIO_TO_NAMED_SIZE) must NOT apply to this family, and
  // `resolution` must survive because 2.5 prices on it.
  it.each(["27:16", "16:27", "9:8", "8:9", "21:9", "3:2"])(
    "gpt-image-2.5 passes the novel ratio %s through verbatim with resolution intact",
    async (ratio) => {
      await provider.generateImage("wide vista", undefined, "gpt-image-2-5-flare", {
        aspect_ratio: ratio,
        resolution: "2K",
      })
      const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
      expect(modelId).toBe("gpt-image-2-5-flare-text-to-image")
      expect(body).toMatchObject({ aspect_ratio: ratio, resolution: "2K" })
      expect(body).not.toHaveProperty("image_size")
    },
  )

  it("gpt-image-2.5 i2i carries the documented 16-image input_urls maximum", async () => {
    const urls = Array.from({ length: 16 }, (_, i) => `https://ref${i}.png`)
    await provider.generateImage("restyle", urls, "gpt-image-2-5-flare", { resolution: "4K" })
    const [modelId, body] = mocks.mockRunKieTask.mock.calls[0]
    expect(modelId).toBe("gpt-image-2-5-flare-image-to-image")
    expect(body).toMatchObject({ input_urls: urls, resolution: "4K" })
    expect((body as { input_urls: string[] }).input_urls).toHaveLength(16)
  })
})

describe("KieImageProvider: gpt-image-2 records its provider cost by the resolution it sends", () => {
  it("image-to-image at 4K and at 2K: each its own figure", async () => {
    const at4k = await provider.generateImage("a sheet", ["https://ref.png"], "gpt-image-2-i2i", { resolution: "4K" })
    const at2k = await provider.generateImage("a body", ["https://ref.png"], "gpt-image-2-i2i", { resolution: "2K" })

    expect(at4k.cost).toBe(GPT_IMAGE_2_KIE_CREDITS["4K"] * KIE_CREDIT_USD)
    expect(at2k.cost).toBe(GPT_IMAGE_2_KIE_CREDITS["2K"] * KIE_CREDIT_USD)
    expect(at4k.cost).toBe(16 * KIE_CREDIT_USD)
    expect(at2k.cost).toBe(10 * KIE_CREDIT_USD)
  })

  it("text-to-image at 2K", async () => {
    const result = await provider.generateImage("a castle", undefined, "gpt-image-2", { resolution: "2K" })
    expect(mocks.mockRunKieTask.mock.calls[0]![0]).toBe("gpt-image-2-text-to-image")
    expect(result.cost).toBe(10 * KIE_CREDIT_USD)
  })

  it("the text-to-image id with a reference, swapped to its image-to-image sibling, at 4K", async () => {
    const result = await provider.generateImage("a sheet", ["https://ref.png"], "gpt-image-2", { resolution: "4K" })
    expect(mocks.mockRunKieTask.mock.calls[0]![0]).toBe("gpt-image-2-image-to-image")
    expect(result.cost).toBe(16 * KIE_CREDIT_USD)
  })

  it("1K, asked for or left to the model's default: 6 KIE credits", async () => {
    const asked = await provider.generateImage("a sheet", ["https://ref.png"], "gpt-image-2-i2i", { resolution: "1K" })
    const byDefault = await provider.generateImage("a castle", undefined, "gpt-image-2")

    expect(asked.cost).toBe(0.03)
    expect(asked.cost).toBe(6 * KIE_CREDIT_USD)
    expect(byDefault.cost).toBe(6 * KIE_CREDIT_USD)
  })

  it("the edit lane records the same figures", async () => {
    const at4k = await provider.editImage("https://input.png", undefined, "gpt-image-2-i2i", { resolution: "4K" })
    const at2k = await provider.editImage("https://input.png", undefined, "gpt-image-2-i2i", { resolution: "2K" })
    const at1k = await provider.editImage("https://input.png", undefined, "gpt-image-2-i2i")

    expect(at4k.cost).toBe(16 * KIE_CREDIT_USD)
    expect(at2k.cost).toBe(10 * KIE_CREDIT_USD)
    expect(at1k.cost).toBe(6 * KIE_CREDIT_USD)
  })

  it("another model keeps its config's figure at any resolution, on both lanes", async () => {
    const pro = KIE_IMAGE_MODELS["nano-banana-pro"]!.cost
    expect((await provider.generateImage("a cat", undefined, "nano-banana-pro", { resolution: "4K" })).cost).toBe(pro)
    expect((await provider.generateImage("a cat", undefined, "nano-banana-pro", { resolution: "1K" })).cost).toBe(pro)
    expect((await provider.editImage("https://input.png", "a cat", "nano-banana-pro", { resolution: "4K" })).cost).toBe(pro)
    // A sibling family whose id starts the same way is not caught by the table.
    const flare = KIE_IMAGE_MODELS["gpt-image-2-5-flare"]!.cost
    expect((await provider.generateImage("a cat", undefined, "gpt-image-2-5-flare", { resolution: "4K" })).cost).toBe(flare)
  })

  it("a resolution the table does not name keeps the config's figure, never NaN", async () => {
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2", { resolution: "1 MP" })
    expect(result.cost).toBe(KIE_IMAGE_MODELS["gpt-image-2"]!.cost)
  })

  it("the KIE request is the one it was: the exact body, on both lanes", async () => {
    await provider.generateImage("a sheet", ["https://ref.png"], "gpt-image-2", { resolution: "4K", aspect_ratio: "4:3" })
    await provider.editImage("https://input.png", undefined, "gpt-image-2-i2i", { resolution: "2K", aspect_ratio: "4:3" })

    const [generate, edit] = mocks.mockRunKieTask.mock.calls
    expect(generate![0]).toBe("gpt-image-2-image-to-image")
    expect(generate![1]).toEqual({ prompt: "a sheet", aspect_ratio: "4:3", resolution: "4K", input_urls: ["https://ref.png"] })
    expect(generate![5].dimensions).toMatchObject({ resolution: "4K" })
    expect(edit![0]).toBe("gpt-image-2-image-to-image")
    expect(edit![1]).toEqual({ aspect_ratio: "4:3", resolution: "2K", input_urls: ["https://input.png"] })
    expect(edit![5].dimensions).toMatchObject({ resolution: "2K" })
  })

  it("the cost is all that is added: no meteredCost, so the job commits its reserved tier", async () => {
    const generated = await provider.generateImage("a sheet", ["https://ref.png"], "gpt-image-2-i2i", { resolution: "4K" })
    const edited = await provider.editImage("https://input.png", undefined, "gpt-image-2-i2i", { resolution: "4K" })

    expect(generated).toEqual({ url: "https://kie.example.com/result.png", cost: 16 * KIE_CREDIT_USD })
    expect(edited).toEqual({ url: "https://kie.example.com/result.png", cost: 16 * KIE_CREDIT_USD })
    expect(generated).not.toHaveProperty("meteredCost")
    expect(edited).not.toHaveProperty("meteredCost")
  })
})

describe("KieImageProvider.editImage", () => {
  it("happy path with default model (recraft-upscale)", async () => {
    const result = await provider.editImage("https://input.png")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith("recraft/crisp-upscale", expect.objectContaining({ image: "https://input.png" }), KIE_IMAGE_SEND, undefined, undefined, expect.objectContaining({ modelKey: "recraft-upscale" }))
    expect(result.url).toBe("https://kie.example.com/result.png")
    expect(result.cost).toBe(0.04)
  })

  it("nano-banana-3-upscale sends one image_url and its target resolution, and nothing else (decided 2026-12-19)", async () => {
    // Its API takes a picture 16 px a side or more (the 8×8 fixture is refused before the send).
    const source = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#fff" } }).png().toBuffer()
    mocks.mockSafeFetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => source })
    for (const [size, kieCredits] of [["2K", 6], ["4K", 9], ["8K", 18]] as const) {
      mocks.mockRunKieTask.mockClear()
      const result = await provider.editImage("https://input.png", "ignored prompt", "nano-banana-3-upscale", {
        resolution: size,
        upscale_factor: "2",
        output_format: "png",
        seed: 7,
      })
      const [modelId, input] = mocks.mockRunKieTask.mock.calls[0]!
      expect(modelId).toBe("nano-banana-3-upscale")
      expect(input).toEqual({ image_url: "https://input.png", resolution: size })
      // Its provider cost is KIE's figure at the size sent.
      expect(result.cost).toBe(kieCredits * 0.005)
    }
  })

  it("includes prompt for nano-banana-edit", async () => {
    await provider.editImage("https://input.png", "make it blue", "nano-banana-edit")
    expect(mocks.mockRunKieTask).toHaveBeenCalledWith(
      "google/nano-banana-edit",
      expect.objectContaining({ prompt: "make it blue", image_urls: ["https://input.png"] }),
      KIE_IMAGE_SEND,
      undefined,
      undefined,
      expect.objectContaining({ modelKey: "nano-banana-edit" }),
    )
  })

  it("omits prompt for recraft-remove-bg", async () => {
    await provider.editImage("https://input.png", "remove background", "recraft-remove-bg")
    const callArgs = mocks.mockRunKieTask.mock.calls[0][1]
    expect(callArgs.prompt).toBeUndefined()
  })

  it("throws for unsupported model", async () => {
    await expect(provider.editImage("https://input.png", undefined, "unsupported")).rejects.toThrow()
  })

  it("throws when no URL in result", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce({ resultJson: { resultUrls: [] } })
    await expect(provider.editImage("https://input.png")).rejects.toThrow()
  })
})

describe("seed wire type (models.ts `seedType`)", () => {
  // KIE checks `seed` against the TYPE in each SKU's schema, and a SKU that
  // declares a string refuses a number at createTask ("seed must be a string").
  // The worker hands the seed to both lanes in extraParams as a number.
  const sentSeed = () => (mocks.mockRunKieTask.mock.calls[0][1] as { seed?: unknown }).seed

  it("generateImage sends a string-seed SKU its seed as a decimal string", async () => {
    await provider.generateImage("a cat", undefined, "string-seed-t2i", { seed: 7103 })
    expect(sentSeed()).toBe("7103")
  })

  it("generateImage leaves the seed a number on a SKU that declares no seed type", async () => {
    await provider.generateImage("a cat", undefined, "flux", { seed: 7103 })
    expect(sentSeed()).toBe(7103)
  })

  it("editImage sends a string-seed SKU its seed as a decimal string", async () => {
    await provider.editImage("https://input.png", undefined, "string-seed-edit", { seed: 7103 })
    expect(sentSeed()).toBe("7103")
  })

  it("editImage leaves the seed a number on a SKU that declares no seed type", async () => {
    await provider.editImage("https://input.png", undefined, "ideogram-edit", { seed: 7103 })
    expect(sentSeed()).toBe(7103)
  })

  it("adds no seed when the caller sent none", async () => {
    await provider.generateImage("a cat", undefined, "string-seed-t2i")
    expect(mocks.mockRunKieTask.mock.calls[0][1]).not.toHaveProperty("seed")
  })
})

describe("ideogram-edit upstream internal-500 hint", () => {
  // Incident 2026-08-14 (jobs 4a3a6023 / 7f5fb8b2): ideogram/character-edit
  // used as a generic masked i2i died twice with a terminal KIE
  // `[500] internal error, please try again later.` on identical payloads.
  // The generic "Please try again" message is wrong advice for a
  // deterministic failure — generateImage swaps in an actionable hint while
  // preserving the upstream-failure classification the reconcile path keys on.
  const upstream500 = () =>
    new KieError(
      "Generation failed. Please try again or contact support if the issue persists.",
      "task failed: [500] internal error, please try again later.",
      "Generation",
      true,
      false,
    )

  it("swaps in the Flux Fill hint and preserves classification flags", async () => {
    mocks.mockRunKieTask.mockRejectedValueOnce(upstream500())
    await expect(
      provider.generateImage("Replace on iPad", undefined, "ideogram-edit"),
    ).rejects.toMatchObject({
      message: expect.stringContaining("Flux Fill"),
      internalDetails: "task failed: [500] internal error, please try again later.",
      isUpstreamFailure: true,
      contentPolicy: false,
    })
  })

  it("leaves content-policy failures untouched (they carry a specific reason)", async () => {
    const policyErr = new KieError(
      "Content policy violation: blocked by the provider's safety filter.",
      "task failed: [500] flagged by moderation",
      "Generation",
      true,
      true,
    )
    mocks.mockRunKieTask.mockRejectedValueOnce(policyErr)
    await expect(
      provider.generateImage("edit", undefined, "ideogram-edit"),
    ).rejects.toBe(policyErr)
  })

  it("leaves non-500 upstream failures untouched", async () => {
    const validationErr = new KieError(
      "Invalid input parameters. Please check your settings and try again.",
      "task failed: [400] mask dimensions mismatch",
      "Generation",
      true,
      false,
    )
    mocks.mockRunKieTask.mockRejectedValueOnce(validationErr)
    await expect(
      provider.generateImage("edit", undefined, "ideogram-edit"),
    ).rejects.toBe(validationErr)
  })

  it("does not hint for other providers on the same internal-500", async () => {
    mocks.mockRunKieTask.mockRejectedValueOnce(upstream500())
    await expect(
      provider.generateImage("a cat", undefined, "nano-banana"),
    ).rejects.toMatchObject({
      message: "Generation failed. Please try again or contact support if the issue persists.",
    })
  })
})

describe("Seedream 5 Flash — resolution goes out as `size`", () => {
  const lastInput = () => mocks.mockRunKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>
  const lastOpts = () => mocks.mockRunKieTask.mock.calls.at(-1)?.[5] as { dimensions?: Record<string, unknown> }

  it("t2i: default 1K and a chosen 2K are sent as size, never as resolution", async () => {
    await provider.generateImage("a lighthouse at dusk", undefined, "seedream-5-flash")
    expect(mocks.mockRunKieTask.mock.calls.at(-1)?.[0]).toBe("seedream/5-flash-text-to-image")
    expect(lastInput()).toMatchObject({ size: "1K", aspect_ratio: "16:9", output_format: "png" })
    expect(lastInput()).not.toHaveProperty("resolution")

    await provider.generateImage("a lighthouse at dusk", undefined, "seedream-5-flash", { resolution: "2K", aspect_ratio: "21:9" })
    expect(lastInput()).toMatchObject({ size: "2K", aspect_ratio: "21:9" })
    expect(lastInput()).not.toHaveProperty("resolution")
    expect(lastOpts().dimensions).toMatchObject({ resolution: "2K" })
  })

  it("i2i: references ride image_urls and the size rename still applies", async () => {
    await provider.generateImage("make it winter", ["https://a.png", "https://b.png"], "seedream-5-flash-i2i", { resolution: "2K" })
    expect(mocks.mockRunKieTask.mock.calls.at(-1)?.[0]).toBe("seedream/5-flash-image-to-image")
    expect(lastInput()).toMatchObject({ image_urls: ["https://a.png", "https://b.png"], size: "2K" })
    expect(lastInput()).not.toHaveProperty("resolution")
  })

  it("editImage lane: prompt is kept, size replaces resolution", async () => {
    await provider.editImage("https://src.png", "make it winter", "seedream-5-flash-i2i", { resolution: "2K" })
    expect(mocks.mockRunKieTask.mock.calls.at(-1)?.[0]).toBe("seedream/5-flash-image-to-image")
    expect(lastInput()).toMatchObject({ prompt: "make it winter", image_urls: ["https://src.png"], size: "2K" })
    expect(lastInput()).not.toHaveProperty("resolution")
    expect(lastOpts().dimensions).toMatchObject({ resolution: "2K" })
  })
})

describe("Seedream 5.5 — the exact body, input images and what each picture costs", () => {
  const lastModel = () => mocks.mockRunKieTask.mock.calls.at(-1)?.[0] as string
  const lastInput = () => mocks.mockRunKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>
  const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/${i}.png`)
  // What a worker may pass along from a node that once ran another model.
  const STRAYS = { seed: 7, strength: 0.4, guidance_scale: 6, mask_url: "https://cdn.example.com/mask.png", quality: "high", negative_prompt: "blur", nsfw_checker: true }

  it("text to image: a real ratio and the default 2K, as `size`, and nothing else", async () => {
    const result = await provider.generateImage("a glass serum bottle", undefined, "seedream-5-5")
    expect(lastModel()).toBe("seedream/5-5-text-to-image")
    expect(lastInput()).toEqual({ prompt: "a glass serum bottle", aspect_ratio: "16:9", size: "2K" })
    expect(result.cost).toBeCloseTo(6.3 * KIE_CREDIT_USD, 10)
  })

  it("text to image at 1.5K, as a JPEG with an opaque background: each lever in KIE's own name, strays dropped", async () => {
    const result = await provider.generateImage("a poster", undefined, "seedream-5-5", { ...STRAYS, resolution: "1.5K", aspect_ratio: "21:9", output_format: "jpeg", background: "opaque" })
    expect(lastInput()).toEqual({ prompt: "a poster", aspect_ratio: "21:9", size: "1.5K", output_format: "jpeg", background: "opaque" })
    expect(result.cost).toBeCloseTo(3.6 * KIE_CREDIT_USD, 10)
  })

  it("a PNG sends no output_format (KIE's default)", async () => {
    await provider.generateImage("a poster", undefined, "seedream-5-5", { aspect_ratio: "1:1", output_format: "png", background: "transparent" })
    expect(lastInput()).toEqual({ prompt: "a poster", aspect_ratio: "1:1", size: "2K", background: "transparent" })
  })

  it("text to image sent references runs on the edit endpoint, which reads them", async () => {
    const result = await provider.generateImage("the same bottle, at night", urls(2), "seedream-5-5", { ...STRAYS, resolution: "2K", aspect_ratio: "1:1" })
    expect(lastModel()).toBe("seedream/5-5-image-to-image")
    expect(lastInput()).toEqual({ prompt: "the same bottle, at night", image_urls: urls(2), aspect_ratio: "1:1", size: "2K" })
    // 6.3 + 2 × 1.44
    expect(result.cost).toBeCloseTo(9.18 * KIE_CREDIT_USD, 10)
  })

  it("an edit naming no ratio sends KIE's own auto; more than 10 images send the first 10, and cost 10", async () => {
    const result = await provider.generateImage("make it winter", urls(12), "seedream-5-5-i2i", { resolution: "1K", output_format: "jpeg" })
    expect(lastModel()).toBe("seedream/5-5-image-to-image")
    expect(lastInput()).toEqual({ prompt: "make it winter", image_urls: urls(10), aspect_ratio: "auto", size: "1K", output_format: "jpeg" })
    // 3.6 + 10 × 1.44
    expect(result.cost).toBeCloseTo(18 * KIE_CREDIT_USD, 10)
  })

  it("editImage lane: the prompt is kept and the one source is priced", async () => {
    const result = await provider.editImage("https://src.png", "make it winter", "seedream-5-5-i2i", { ...STRAYS, resolution: "1.5K" })
    expect(lastModel()).toBe("seedream/5-5-image-to-image")
    expect(lastInput()).toEqual({ prompt: "make it winter", image_urls: ["https://src.png"], aspect_ratio: "auto", size: "1.5K" })
    expect(result.cost).toBeCloseTo(5.04 * KIE_CREDIT_USD, 10)
  })

  it("text to image at 3K: `size: 3K`, priced at 14.2 KIE credits", async () => {
    const result = await provider.generateImage("a poster", undefined, "seedream-5-5", { resolution: "3K", aspect_ratio: "21:9" })
    expect(lastInput()).toEqual({ prompt: "a poster", aspect_ratio: "21:9", size: "3K" })
    expect(result.cost).toBeCloseTo(14.2 * KIE_CREDIT_USD, 10)
    expect(mocks.mockProbeImageDisplaySize).not.toHaveBeenCalled()
  })

  it("a 3K edit naming no ratio is sent the first image's nearest ratio, never auto, at the same size and cost", async () => {
    mocks.mockProbeImageDisplaySize.mockResolvedValueOnce({ width: 768, height: 1024 })
    const result = await provider.generateImage("make it winter", urls(2), "seedream-5-5", { resolution: "3K" })
    expect(lastModel()).toBe("seedream/5-5-image-to-image")
    expect(mocks.mockProbeImageDisplaySize).toHaveBeenCalledWith(urls(2)[0])
    expect(lastInput()).toEqual({ prompt: "make it winter", image_urls: urls(2), aspect_ratio: "3:4", size: "3K" })
    // 14.2 + 2 × 1.44
    expect(result.cost).toBeCloseTo(17.08 * KIE_CREDIT_USD, 10)
  })

  it("editImage lane at 3K: auto with a source whose size cannot be read goes as 1:1", async () => {
    mocks.mockProbeImageDisplaySize.mockResolvedValueOnce(undefined)
    const result = await provider.editImage("https://src.png", "make it winter", "seedream-5-5-i2i", { resolution: "3K", aspect_ratio: "auto" })
    expect(lastInput()).toEqual({ prompt: "make it winter", image_urls: ["https://src.png"], aspect_ratio: "1:1", size: "3K" })
    expect(result.cost).toBeCloseTo(15.64 * KIE_CREDIT_USD, 10)
  })

  it("a 3K edit naming a ratio is sent that ratio, and a 2K edit keeps auto, neither read", async () => {
    await provider.editImage("https://src.png", "make it winter", "seedream-5-5-i2i", { resolution: "3K", aspect_ratio: "16:9" })
    expect(lastInput()).toMatchObject({ aspect_ratio: "16:9", size: "3K" })
    await provider.generateImage("make it winter", urls(1), "seedream-5-5-i2i", { resolution: "2K", aspect_ratio: "auto" })
    expect(lastInput()).toMatchObject({ aspect_ratio: "auto", size: "2K" })
    expect(mocks.mockProbeImageDisplaySize).not.toHaveBeenCalled()
  })
})

describe("Nano Banana 3 — the exact body", () => {
  const lastModel = () => mocks.mockRunKieTask.mock.calls.at(-1)?.[0] as string
  const lastInput = () => mocks.mockRunKieTask.mock.calls.at(-1)?.[1] as Record<string, unknown>
  const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/${i}.png`)
  // What a worker may pass along from a node that once ran another model.
  const STRAYS = { seed: 7, strength: 0.4, guidance_scale: 6, quality: "high", negative_prompt: "blur", output_format: "jpg" }

  it("text to image: KIE's model id, the default ratio and 1K, and nothing else", async () => {
    await provider.generateImage("a glass serum bottle", undefined, "nano-banana-3")
    expect(lastModel()).toBe("nano-banana-3")
    expect(lastInput()).toEqual({ prompt: "a glass serum bottle", aspect_ratio: "16:9", resolution: "1K" })
  })

  it("8K with a transparent background, strays dropped (no seed, no output format in its schema)", async () => {
    await provider.generateImage("a sticker", undefined, "nano-banana-3", { ...STRAYS, resolution: "8K", aspect_ratio: "1:1", background: "transparent" })
    expect(lastInput()).toEqual({ prompt: "a sticker", aspect_ratio: "1:1", resolution: "8K", background: "transparent" })
  })

  it("references go as image_input on the one endpoint", async () => {
    await provider.generateImage("the same bottle, at night", urls(3), "nano-banana-3", { resolution: "2K", aspect_ratio: "auto" })
    expect(lastModel()).toBe("nano-banana-3")
    expect(lastInput()).toEqual({ prompt: "the same bottle, at night", image_input: urls(3), aspect_ratio: "auto", resolution: "2K" })
  })

  it("a video reference goes as video_url, beside the references or alone (decided 2026-12-23)", async () => {
    await provider.generateImage("her outfit from the clip", urls(2), "nano-banana-3", { resolution: "1K", aspect_ratio: "auto", video_url: "https://cdn.example.com/clip.mp4" })
    expect(lastInput()).toEqual({ prompt: "her outfit from the clip", image_input: urls(2), aspect_ratio: "auto", resolution: "1K", video_url: "https://cdn.example.com/clip.mp4" })
    await provider.generateImage("a poster of the clip's hero", undefined, "nano-banana-3", { video_url: "https://cdn.example.com/clip.mp4" })
    expect(lastInput()).toEqual({ prompt: "a poster of the clip's hero", aspect_ratio: "16:9", resolution: "1K", video_url: "https://cdn.example.com/clip.mp4" })
  })
})

describe("ideogram-edit mask polarity (models.ts `maskEditColor`)", () => {
  // Production 2026-10-19: a mask painted white over the trees (the platform's
  // white = change) recolored everything BUT the trees on Ideogram, which
  // reads black as the area to edit. The same mask on flux-fill was right.
  let maskFixture: Buffer // left half white (change), right half black (keep)

  beforeAll(async () => {
    const half = await sharp({ create: { width: 4, height: 8, channels: 3, background: "#fff" } }).png().toBuffer()
    maskFixture = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } })
      .composite([{ input: half, left: 0, top: 0 }])
      .png()
      .toBuffer()
  })

  beforeEach(() => {
    mocks.mockSafeFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => (url.includes("mask") ? maskFixture : pngFixture),
    }))
    mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.example.com/prepared-mask.png")
  })

  const sentInput = () => mocks.mockRunKieTask.mock.calls[0]![1] as Record<string, unknown>
  const greyAt = async (png: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true })
    return data[y * info.width + x]
  }

  it("declares Ideogram's mask black = edit", () => {
    expect(KIE_IMAGE_MODELS["ideogram-edit"]?.maskEditColor).toBe("black")
  })

  it("inverts a caller's mask, so the painted area is the one Ideogram edits", async () => {
    await provider.generateImage("recolor the trees", ["https://src.png"], "ideogram-edit", { mask_url: "https://x/mask.png" })

    const [buffer, key] = mocks.mockUploadBufferToR2.mock.calls[0]! as [Buffer, string]
    expect(key).toContain("prepared-mask")
    expect(await greyAt(buffer, 0, 0)).toBe(0) // painted (white) → black: edit
    expect(await greyAt(buffer, 7, 7)).toBe(255) // unpainted (black) → white: keep
    expect(sentInput().mask_url).toBe("https://cdn.example.com/prepared-mask.png")
    expect(sentInput().image_url).toBe("https://src.png")
  })

  it("never inverts the source-image stand-in sent when the caller gave no mask", async () => {
    await provider.generateImage("restyle", ["https://src.png"], "ideogram-edit")

    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
    expect(sentInput().mask_url).toBe("https://src.png")
  })
})

describe("GPT Image 2.6 on the wire", () => {
  beforeEach(() => vi.clearAllMocks())
  const done = (creditsConsumed?: unknown) => ({
    resultJson: { resultUrls: ["https://result.png"] },
    rawRecordInfo: { code: 200, message: "success", data: creditsConsumed === undefined ? { taskId: "t1" } : { taskId: "t1", creditsConsumed } },
  })

  it("sends KIE's model id, the quality, the size and the background", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(9.5))
    await provider.generateImage("a tag that reads BATCH 07", undefined, "gpt-image-2-6-flare", { quality: "low", resolution: "1K", background: "transparent" })
    const [modelId, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(modelId).toBe("gpt-image-2-6/flare-text-to-image")
    expect(input).toMatchObject({ quality: "low", resolution: "1K", background: "transparent" })
    expect(input.moderation).toBeUndefined()
  })

  it("an image sent moves it to the edit endpoint as input_urls", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(12))
    await provider.generateImage("keep the bottle", ["https://a.png"], "gpt-image-2-6-flare")
    const [modelId, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(modelId).toBe("gpt-image-2-6/flare-image-to-image")
    expect(input.input_urls).toHaveLength(1)
  })

  it("never sends more than 16 input images, the first one kept", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(40))
    const urls = Array.from({ length: 17 }, (_, i) => `https://img${i}.png`)
    await provider.generateImage("keep the bottle", urls, "gpt-image-2-6-flare")
    const [, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(input.input_urls).toHaveLength(16)
    expect(input.input_urls[0]).toBe("https://img0.png")
    expect(input.input_urls[15]).toBe("https://img15.png")
  })

  it("Economy sends neither quality nor size", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(5))
    await provider.generateImage("a cat", undefined, "gpt-image-2-6-economy")
    const [modelId, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(modelId).toBe("gpt-image-2-6/economy-text-to-image")
    expect(input.quality).toBeUndefined()
    expect(input.resolution).toBeUndefined()
  })

  it("sends a Flare request only the fields of its schema", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(9.5))
    await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare", {
      aspect_ratio: "16:9", resolution: "2K", quality: "high", background: "auto",
      seed: 7, strength: 0.5, guidance_scale: 3, rendering_speed: "TURBO", style_type: "REALISTIC", negative_prompt: "x", mask_url: "https://m.png",
    })
    const [, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(Object.keys(input).sort()).toEqual(["aspect_ratio", "background", "prompt", "quality", "resolution"])
  })

  it("an edit keeps its images and drops a stray seed", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(12))
    await provider.generateImage("keep it", ["https://a.png"], "gpt-image-2-6-sunburst-i2i", { seed: 3 })
    const [, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(input.input_urls).toHaveLength(1)
    expect(input.mask_url).toBeUndefined()
    expect(input.seed).toBeUndefined()
  })

  it("Economy's edit sends no mask (its schema has none)", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(5))
    const result = await provider.generateImage("keep it", ["https://a.png"], "gpt-image-2-6-economy-i2i", { mask_url: "https://m.png" })
    const [, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(input.mask_url).toBeUndefined()
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
    expect(result.maskEditSourceUrl).toBeUndefined()
  })

  it("quality auto is sent as it is and reports what KIE billed", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(21.5))
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare", { quality: "auto" })
    expect(mocks.mockRunKieTask.mock.calls[0]![1]).toMatchObject({ quality: "auto" })
    expect(result.autoQualityKieCredits).toBe(21.5)
  })

  it("every other quality keeps its fixed price: no settlement figure", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(21.5))
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare", { quality: "max" })
    expect(result.autoQualityKieCredits).toBeUndefined()
  })

  it("an auto run whose record has no figure says so loudly and settles on nothing", async () => {
    const alert = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.mockRunKieTask.mockResolvedValue(done())
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare", { quality: "auto" })
    expect(result.autoQualityKieCredits).toBeUndefined()
    expect(alert.mock.calls.some(([m]) => String(m).startsWith("[ALERT]") && String(m).includes("Max price"))).toBe(true)
    alert.mockRestore()
  })

  it("Economy sends only what its own schema has", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(5))
    await provider.generateImage("a cat", ["https://a.png"], "gpt-image-2-6-economy-i2i", {
      aspect_ratio: "1:1", resolution: "2K", quality: "high", background: "transparent", moderation: "low", seed: 1,
    })
    const [modelId, input] = mocks.mockRunKieTask.mock.calls[0]!
    expect(modelId).toBe("gpt-image-2-6/economy-image-to-image")
    expect(Object.keys(input).sort()).toEqual(["aspect_ratio", "background", "input_urls", "prompt"])
  })

  it("another model is sent as before", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done())
    await provider.generateImage("a cat", undefined, "gpt-image-2-5-flare", { seed: 9 })
    expect(mocks.mockRunKieTask.mock.calls[0]![1].seed).toBe(9)
  })

  it("records what the task really consumed", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done(9.5))
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare")
    expect(result.cost).toBeCloseTo(9.5 * 0.005, 6)
  })

  it("keeps the listed figure when the record carries none", async () => {
    mocks.mockRunKieTask.mockResolvedValue(done())
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare")
    expect(result.cost).toBe(0.0391)
  })
})

describe("GPT Image 2.6 masks (models.ts `maskFormat`: transparent = change)", () => {
  // A live masked run (2026-11-11): an opaque white-on-black mask is refused
  // ("must be a PNG with an alpha channel"); a transparent box is where it
  // changes. The platform's mask stays white = change, converted here.
  const SOURCE = "https://src.png"
  let source8: Buffer // 8x8, the image the mask is aligned to
  let mask8: Buffer // 8x8: column 0 white, column 1 grey 128, the rest black
  let mask4White: Buffer // 4x4 all white: resized to the source

  beforeAll(async () => {
    source8 = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#3366cc" } }).png().toBuffer()
    const raw = Buffer.alloc(8 * 8)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) raw[y * 8 + x] = x === 0 ? 255 : x === 1 ? 128 : 0
    mask8 = await sharp(raw, { raw: { width: 8, height: 8, channels: 1 } }).png().toBuffer()
    mask4White = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer()
  })

  const serve = (masks: Record<string, Buffer>) => {
    mocks.mockSafeFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => masks[url] ?? source8,
    }))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    serve({ "https://x/mask.png": mask8, "https://x/mask-small.png": mask4White })
    mocks.mockRunKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://result.png"] } })
    mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.example.com/prepared-mask.png")
  })

  const sentInput = () => mocks.mockRunKieTask.mock.calls[0]![1] as Record<string, unknown>
  const uploadedMask = () => mocks.mockUploadBufferToR2.mock.calls[0]! as [Buffer, string, string]
  const rgbaAt = async (png: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const i = (y * info.width + x) * info.channels
    return [...data.subarray(i, i + info.channels)]
  }

  for (const model of ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i"] as const) {
    it(`${model}: sends a PNG with an alpha channel, transparent where the mask is white`, async () => {
      const result = await provider.generateImage("make it green", [SOURCE], model, { mask_url: "https://x/mask.png" })

      const [buffer, key, contentType] = uploadedMask()
      expect(key).toContain("prepared-mask")
      expect(key).toMatch(/\.png$/)
      expect(contentType).toBe("image/png")
      const meta = await sharp(buffer).metadata()
      expect(meta.format).toBe("png")
      expect(meta.hasAlpha).toBe(true)
      expect(meta.channels).toBe(4)
      expect((await rgbaAt(buffer, 0, 3))[3]).toBe(0) // white → transparent: change
      expect((await rgbaAt(buffer, 5, 3))[3]).toBe(255) // black → opaque: keep
      expect((await rgbaAt(buffer, 1, 3))[3]).toBe(127) // grey 128 → alpha 127: a soft edge stays soft

      const input = sentInput()
      expect(input.mask_url).toBe("https://cdn.example.com/prepared-mask.png")
      expect(input.input_urls).toEqual([SOURCE])
      expect(input).not.toHaveProperty("markup")
      expect(result.maskEditSourceUrl).toBe(SOURCE)
    })
  }

  it("sizes the mask to the source image", async () => {
    await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask-small.png" })
    const [buffer] = uploadedMask()
    const meta = await sharp(buffer).metadata()
    expect([meta.width, meta.height]).toEqual([8, 8])
    expect(meta.hasAlpha).toBe(true)
    expect((await rgbaAt(buffer, 7, 7))[3]).toBe(0)
  })

  it("an all-black mask is still a PNG with an alpha channel, opaque everywhere", async () => {
    const black = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).png().toBuffer()
    serve({ "https://x/black.png": black })
    await provider.generateImage("nothing", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/black.png" })
    const [buffer] = uploadedMask()
    const meta = await sharp(buffer).metadata()
    expect(meta.channels).toBe(4)
    expect((await rgbaAt(buffer, 0, 0))[3]).toBe(255)
    expect((await rgbaAt(buffer, 7, 7))[3]).toBe(255)
  })

  for (const format of ["jpeg", "webp"] as const) {
    it(`a ${format} edit sends the mask too`, async () => {
      await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask.png", output_format: format })
      expect(sentInput()).toMatchObject({ output_format: format, mask_url: "https://cdn.example.com/prepared-mask.png" })
    })
  }

  for (const format of ["gif", "svg"] as const) {
    it(`a ${format} edit sends no mask and converts none (KIE refuses a mask with it)`, async () => {
      const result = await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask.png", output_format: format })
      expect(sentInput()).not.toHaveProperty("mask_url")
      expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
      expect(result.maskEditSourceUrl).toBeUndefined()
    })
  }

  it("an edit with no mask sends none and asks for no paste-back", async () => {
    const result = await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i")
    expect(sentInput()).not.toHaveProperty("mask_url")
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
    expect(result.maskEditSourceUrl).toBeUndefined()
  })

  it("a mask on GPT Image 2.6's text-to-image id with no image is dropped, as before", async () => {
    const result = await provider.generateImage("a cat", undefined, "gpt-image-2-6-flare", { mask_url: "https://x/mask.png" })
    expect(sentInput()).not.toHaveProperty("mask_url")
    expect(result.maskEditSourceUrl).toBeUndefined()
  })

  // Left to `auto`, a live masked run (2026-11-11) came back partly
  // transparent inside the mask; `opaque` came back RGB at 1K, 2K and 4K.
  describe("the background of a masked edit", () => {
    for (const background of [undefined, "auto", "opaque"] as const) {
      it(`an opaque photo asks for an opaque picture (background ${background ?? "not set"})`, async () => {
        await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask.png", ...(background && { background }) })
        expect(sentInput().background).toBe("opaque")
      })
    }

    it("a photo whose alpha channel is fully opaque counts as opaque", async () => {
      const opaqueRgba = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 51, g: 102, b: 204, alpha: 1 } } }).png().toBuffer()
      serve({ "https://x/mask.png": mask8, [SOURCE]: opaqueRgba })
      await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask.png", background: "auto" })
      expect(sentInput().background).toBe("opaque")
    })

    it("a transparent background asked for is sent as it is", async () => {
      await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask.png", background: "transparent" })
      expect(sentInput().background).toBe("transparent")
    })

    it("a photo with transparent pixels keeps the caller's choice", async () => {
      const cutout = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 51, g: 102, b: 204, alpha: 0.5 } } }).png().toBuffer()
      serve({ "https://x/mask.png": mask8, [SOURCE]: cutout })
      await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { mask_url: "https://x/mask.png", background: "auto" })
      expect(sentInput().background).toBe("auto")
    })

    it("an edit with no mask keeps the caller's background", async () => {
      await provider.generateImage("make it green", [SOURCE], "gpt-image-2-6-flare-i2i", { background: "auto" })
      expect(sentInput().background).toBe("auto")
    })
  })
})

describe("Nano Banana 3 masks (models.ts `maskFormat` \"white-edits-png\", the catalog's `maskedEdit`)", () => {
  // Its schema (docs fetched 2026-12-19): `mask_url` a PNG, the size of the
  // first `image_input` image as displayed, white = edit; with it the ratio
  // must be "auto", no transparent or opaque background, 13 images at most.
  const SOURCE = "https://src.example/photo.png"
  const MASK = "https://x/mask.png"
  const PREPARED = "https://cdn.example.com/prepared-mask.png"
  let source8x6: Buffer // 8 wide, 6 tall: the image the mask is fitted to
  let maskRgba: Buffer // 8x6 RGBA: column 0 white, column 1 grey 128, the rest black; alpha 0 on row 0
  let maskJpeg4: Buffer // 4x4 JPEG, all white: a Generate Mask result, another size
  let rotatedJpeg: Buffer // stored 8x4, EXIF orientation 6: displayed 4x8

  beforeAll(async () => {
    source8x6 = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#3366cc" } }).png().toBuffer()
    const raw = Buffer.alloc(8 * 6 * 4)
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 8; x++) {
        const i = (y * 8 + x) * 4
        const grey = x === 0 ? 255 : x === 1 ? 128 : 0
        raw[i] = grey
        raw[i + 1] = grey
        raw[i + 2] = grey
        raw[i + 3] = y === 0 ? 0 : 255
      }
    }
    maskRgba = await sharp(raw, { raw: { width: 8, height: 6, channels: 4 } }).png().toBuffer()
    maskJpeg4 = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).jpeg().toBuffer()
    rotatedJpeg = await sharp({ create: { width: 8, height: 4, channels: 3, background: "#808080" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()
  })

  const serve = (files: Record<string, Buffer>) => {
    mocks.mockSafeFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => files[url] ?? source8x6,
    }))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    serve({ [MASK]: maskRgba, "https://x/mask.jpg": maskJpeg4 })
    mocks.mockRunKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://result.png"] } })
    mocks.mockUploadBufferToR2.mockResolvedValue(PREPARED)
  })

  const sentModel = () => mocks.mockRunKieTask.mock.calls[0]![0] as string
  const sentInput = () => mocks.mockRunKieTask.mock.calls[0]![1] as Record<string, unknown>
  const uploadedMask = () => mocks.mockUploadBufferToR2.mock.calls.find(([, key]) => String(key).includes("prepared-mask")) as [Buffer, string, string]
  // The grey level of a one-channel PNG (sharp decodes to sRGB unless asked).
  const greyAt = async (png: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(png).extractChannel(0).raw().toBuffer({ resolveWithObject: true })
    return data[y * info.width + x]
  }

  it("the golden body: the converted mask beside image_input, \"auto\" and the size, nothing else", async () => {
    const refs = ["https://ref.example/1.png", "https://ref.example/2.png"]
    const result = await provider.generateImage("give her a red wool hat", [SOURCE, ...refs], "nano-banana-3", {
      resolution: "2K", aspect_ratio: "auto", mask_url: MASK,
    })
    expect(sentModel()).toBe("nano-banana-3")
    expect(sentInput()).toEqual({
      prompt: "give her a red wool hat",
      image_input: [SOURCE, ...refs],
      aspect_ratio: "auto",
      resolution: "2K",
      mask_url: PREPARED,
    })
    // Nothing is pasted back: the result is the model's own.
    expect(result.maskEditSourceUrl).toBeUndefined()
  })

  it("sends an opaque one-channel grey PNG, white = edit as painted, alpha ignored", async () => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: MASK })
    const [buffer, key, contentType] = uploadedMask()
    expect(key).toMatch(/prepared-mask.*\.png$/)
    expect(contentType).toBe("image/png")
    const meta = await sharp(buffer).metadata()
    expect(meta.format).toBe("png")
    expect([meta.width, meta.height]).toEqual([8, 6])
    expect(meta.channels).toBe(1)
    expect(meta.hasAlpha).toBe(false)
    expect(await greyAt(buffer, 0, 3)).toBe(255) // white: edit
    expect(await greyAt(buffer, 1, 3)).toBe(128) // grey: a soft edge stays soft
    expect(await greyAt(buffer, 5, 3)).toBe(0) // black: kept
    expect(await greyAt(buffer, 0, 0)).toBe(255) // a transparent pixel reads as its grey, as the composite reads it
    expect(await greyAt(buffer, 5, 0)).toBe(0)
  })

  it("re-encodes a JPEG mask as a PNG at the source's size", async () => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: "https://x/mask.jpg" })
    const [buffer] = uploadedMask()
    const meta = await sharp(buffer).metadata()
    expect(meta.format).toBe("png")
    expect([meta.width, meta.height]).toEqual([8, 6])
    expect(meta.hasAlpha).toBe(false)
    expect(await greyAt(buffer, 7, 5)).toBeGreaterThan(250)
    expect(sentInput().mask_url).toBe(PREPARED)
  })

  it("re-encodes a mask already the right size and format too (never the caller's file as it is)", async () => {
    const exact = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#fff" } }).png().toBuffer()
    serve({ "https://x/exact.png": exact })
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: "https://x/exact.png" })
    expect(uploadedMask()).toBeDefined()
    expect(sentInput().mask_url).toBe(PREPARED)
  })

  it("sizes the mask to a phone photo as it is sent: turned upright (EXIF orientation 6: stored 8x4, shown 4x8)", async () => {
    // The input step turns an orientation-tagged photo upright and stores a
    // copy (its metadata is never forwarded): the mask follows that copy.
    const files: Record<string, Buffer> = { [MASK]: maskRgba, [SOURCE]: rotatedJpeg }
    serve(files)
    mocks.mockUploadBufferToR2.mockImplementation(async (buffer: Buffer, key: string) => {
      const url = key.includes("prepared-mask") ? PREPARED : `https://cdn.example.com/upright-${Object.keys(files).length}.jpg`
      files[url] = buffer
      return url
    })
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: MASK })
    const sentSource = (sentInput().image_input as string[])[0]!
    expect(sentSource).not.toBe(SOURCE)
    const shown = await sharp(files[sentSource]!).metadata()
    expect([shown.width, shown.height]).toEqual([4, 8])
    // The mask is fitted to the image actually sent, read from its own URL.
    expect(mocks.mockSafeFetch.mock.calls.map(([url]) => String(url))).toContain(sentSource)
    const [buffer] = uploadedMask()
    const meta = await sharp(buffer).metadata()
    expect([meta.width, meta.height]).toEqual([shown.width, shown.height])
  })

  it("reads a source that still carries its orientation as displayed", async () => {
    const mask = await displayedGreyMask(rotatedJpeg, maskRgba)
    const meta = await sharp(mask).metadata()
    expect([meta.width, meta.height]).toEqual([4, 8])
    expect(meta.channels).toBe(1)
    expect(meta.hasAlpha).toBe(false)
  })

  it("turns an orientation-tagged mask upright before sizing it", async () => {
    // Stored 6 wide x 8 tall, white on its left third; orientation 6 shows it 8 wide x 6 tall, white on top.
    const raw = Buffer.alloc(6 * 8)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) raw[y * 6 + x] = x < 2 ? 255 : 0
    const taggedMask = await sharp(raw, { raw: { width: 6, height: 8, channels: 1 } }).jpeg({ quality: 100 }).withMetadata({ orientation: 6 }).toBuffer()
    const mask = await displayedGreyMask(source8x6, taggedMask)
    const meta = await sharp(mask).metadata()
    expect([meta.width, meta.height]).toEqual([8, 6])
    expect(await greyAt(mask, 4, 0)).toBeGreaterThan(200) // top row: painted
    expect(await greyAt(mask, 4, 5)).toBeLessThan(50) // bottom row: kept
  })

  it("sends \"auto\" when no ratio is named, never the config's 16:9", async () => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: MASK, resolution: "1K" })
    expect(sentInput().aspect_ratio).toBe("auto")
  })

  it("sends \"auto\" over a ratio a caller sent past the routes", async () => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: MASK, aspect_ratio: "16:9" })
    expect(sentInput().aspect_ratio).toBe("auto")
  })

  it.each(["transparent", "opaque", "auto"])("sends no background beside the mask (%s), and never the opaque one an opaque photo gets on GPT Image 2.6", async (background) => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: MASK, background, output_format: "png" })
    expect(sentInput()).not.toHaveProperty("background")
    expect(sentInput()).toMatchObject({ output_format: "png", mask_url: PREPARED })
  })

  it("never sends more than 13 images with a mask, the source kept first", async () => {
    const images = Array.from({ length: 14 }, (_, i) => `https://img.example/${i}.png`)
    await provider.generateImage("a red hat", images, "nano-banana-3", { mask_url: MASK })
    const sent = sentInput().image_input as string[]
    expect(sent).toHaveLength(13)
    expect(sent[0]).toBe(images[0])
    expect(sent).not.toContain(images[13])
  })

  it("drops strays a worker may pass along", async () => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", {
      mask_url: MASK, seed: 7, strength: 0.4, guidance_scale: 6, quality: "high", negative_prompt: "blur",
    })
    expect(Object.keys(sentInput()).sort()).toEqual(["aspect_ratio", "image_input", "mask_url", "prompt", "resolution"])
  })

  it("a video reference beside the mask fails the run, never dropped, and nothing is sent (decided 2026-12-23)", async () => {
    await expect(
      provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { mask_url: MASK, video_url: "https://v.example/clip.mp4" }),
    ).rejects.toThrow("nano-banana-3 cannot use a video reference together with a mask; nothing was sent.")
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
  })

  it("without a mask: no conversion, and the ratio and background asked are sent as before", async () => {
    await provider.generateImage("a red hat", [SOURCE], "nano-banana-3", { aspect_ratio: "16:9", background: "transparent", output_format: "png" })
    expect(sentInput()).toEqual({ prompt: "a red hat", image_input: [SOURCE], aspect_ratio: "16:9", resolution: "1K", background: "transparent", output_format: "png" })
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
  })

  it("text to image with a stray mask and no image: no mask is sent", async () => {
    await provider.generateImage("a red hat", undefined, "nano-banana-3", { mask_url: MASK })
    expect(sentInput()).not.toHaveProperty("mask_url")
    expect(sentInput().aspect_ratio).toBe("16:9")
  })
})

describe("MiniMax H3 Image on the wire", () => {
  const REFS = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/ref-${i + 1}.png`)
  const sent = () => mocks.mockRunKieTask.mock.calls[0]!

  it("a prompt sends only what the schema takes: never expand_prompt, width, height or another model's lever", async () => {
    const result = await provider.generateImage("a poster that reads OPEN", undefined, "minimax-h3-image", {
      aspect_ratio: "21:9",
      resolution: "4K",
      seed: 7,
      expand_prompt: false,
      negative_prompt: "blur",
      quality: "high",
      background: "transparent",
      width: 1920,
      height: 1080,
      mask_url: "https://cdn.example.com/mask.png",
    })
    const [model, input, , , , opts] = sent()
    expect(model).toBe("minimax-h3/text-to-image")
    expect(input).toEqual({ prompt: "a poster that reads OPEN", aspect_ratio: "21:9", resolution: "4K", seed: 7 })
    expect(opts).toMatchObject({ modelKey: "minimax-h3-image" })
    expect(result.cost).toBeCloseTo(5.5 * KIE_CREDIT_USD, 10)
  })

  it("names no size: KIE's default, 2K, is sent and recorded", async () => {
    const result = await provider.generateImage("a cat", undefined, "minimax-h3-image")
    expect(sent()[1]).toEqual({ prompt: "a cat", aspect_ratio: "16:9", resolution: "2K" })
    expect(result.cost).toBeCloseTo(1.8 * KIE_CREDIT_USD, 10)
  })

  it("references move the run to the edit endpoint, in image_urls, and each one is recorded", async () => {
    const result = await provider.generateImage("put <Picture 1> on a table", REFS(3), "minimax-h3-image", { aspect_ratio: "auto", resolution: "1K" })
    const [model, input, , , , opts] = sent()
    expect(model).toBe("minimax-h3/image-edit")
    expect(input).toEqual({ prompt: "put <Picture 1> on a table", aspect_ratio: "auto", resolution: "1K", image_urls: REFS(3) })
    expect(opts).toMatchObject({ modelKey: "minimax-h3-image-i2i" })
    expect(result.cost).toBeCloseTo((1.8 + 0.5 * 3) * KIE_CREDIT_USD, 10)
  })

  it("an edit at 4K records the 4K figure and each reference", async () => {
    const result = await provider.generateImage("x", REFS(2), "minimax-h3-image-i2i", { resolution: "4K" })
    expect(result.cost).toBeCloseTo((5.5 + 0.5 * 2) * KIE_CREDIT_USD, 10)
  })

  it("sends at most sixteen reference images", async () => {
    await provider.generateImage("x", REFS(18), "minimax-h3-image-i2i")
    expect((sent()[1] as { image_urls: string[] }).image_urls).toEqual(REFS(16))
  })

  it.each([
    [-1, undefined],
    [0, 0],
    [2147483647, 2147483647],
    [2147483648, undefined],
    [1.5, undefined],
  ])("a seed of %s is sent as %s: only 0 to 2147483647, the schema's range", async (seed, sentSeed) => {
    await provider.generateImage("x", undefined, "minimax-h3-image", { seed })
    expect((sent()[1] as Record<string, unknown>).seed).toBe(sentSeed)
    expect(sent()[1]).toEqual(sentSeed === undefined
      ? { prompt: "x", aspect_ratio: "16:9", resolution: "2K" }
      : { prompt: "x", aspect_ratio: "16:9", resolution: "2K", seed: sentSeed })
  })

  it("drops an out-of-range seed on the edit too, and keeps a model with no declared range as it was", async () => {
    await provider.generateImage("x", REFS(1), "minimax-h3-image", { seed: 2147483648 })
    expect(sent()[1]).not.toHaveProperty("seed")
    mocks.mockRunKieTask.mockClear()
    await provider.generateImage("x", undefined, "string-seed-t2i", { seed: 2147483648 })
    expect((sent()[1] as Record<string, unknown>).seed).toBe("2147483648")
  })

  it("the credit audit expects what this request was listed at: its size and its references", async () => {
    await provider.generateImage("x", REFS(16), "minimax-h3-image", { resolution: "4K" })
    expect(mocks.mockLogCreditAudit.mock.calls.at(-1)?.[0]).toMatchObject({ modelKey: "minimax-h3-image-i2i", expectedKieCredits: 13.5 })
    await provider.generateImage("x", undefined, "minimax-h3-image", { resolution: "1K" })
    expect(mocks.mockLogCreditAudit.mock.calls.at(-1)?.[0]).toMatchObject({ modelKey: "minimax-h3-image", expectedKieCredits: 1.8 })
  })

  it("JPEG sends output_format; PNG and a format it does not write send none", async () => {
    await provider.generateImage("x", undefined, "minimax-h3-image", { output_format: "jpeg" })
    expect(sent()[1]).toMatchObject({ output_format: "jpeg" })
    for (const format of ["png", "webp"]) {
      mocks.mockRunKieTask.mockClear()
      await provider.generateImage("x", undefined, "minimax-h3-image", { output_format: format })
      expect(sent()[1]).not.toHaveProperty("output_format")
    }
  })
})

describe("Kling Image 4.0 on the wire", () => {
  const REFS = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/ref-${i + 1}.png`)
  const sent = () => mocks.mockRunKieTask.mock.calls[0]!

  it("a prompt sends only what the schema declares, the size lowercase, whatever the caller's params carry", async () => {
    const result = await provider.generateImage("a poster that reads \"OPEN\"", undefined, "kling-image-4", {
      aspect_ratio: "21:9",
      resolution: "8K",
      seed: 7,
      negative_prompt: "blur",
      output_format: "jpeg",
      quality: "high",
      background: "transparent",
      mask_url: "https://cdn.example.com/mask.png",
    })
    const [model, input, , , , opts] = sent()
    expect(model).toBe("kling-4-0/image")
    expect(input).toEqual({ prompt: "a poster that reads \"OPEN\"", aspect_ratio: "21:9", resolution: "8k" })
    expect(opts).toMatchObject({ modelKey: "kling-image-4" })
    expect(result.cost).toBeCloseTo(28.3 * KIE_CREDIT_USD, 10)
  })

  it("names no size: its default, 2K, is sent", async () => {
    await provider.generateImage("a cat", undefined, "kling-image-4")
    expect(sent()[1]).toEqual({ prompt: "a cat", resolution: "2k" })
  })

  it("images go as image_urls on the same endpoint, named @image_N, the run logged as the edit id", async () => {
    const result = await provider.generateImage("Image 1 beside Image 2, by @someone", REFS(2), "kling-image-4", { resolution: "4K" })
    const [model, input, , , , opts] = sent()
    expect(model).toBe("kling-4-0/image")
    expect(input).toEqual({ prompt: "@image_1 beside @image_2, by someone", resolution: "4k", image_urls: REFS(2) })
    expect(opts).toMatchObject({ modelKey: "kling-image-4-i2i" })
    expect(result.cost).toBeCloseTo((17 + 0.5 * 2) * KIE_CREDIT_USD, 10)
  })

  it("a set asks for series mode and its count; every image it returns is a variant", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example.com/1.png", "https://kie.example.com/2.png", "https://kie.example.com/3.png"] },
    })
    const result = await provider.generateImage("a day in the life", undefined, "kling-image-4", { image_set_count: 3 })
    expect(sent()[1]).toEqual({ prompt: "a day in the life", resolution: "2k", mode: "series", count: 3 })
    expect(result.url).toBe("https://kie.example.com/1.png")
    expect(result.extraUrls).toEqual(["https://kie.example.com/2.png", "https://kie.example.com/3.png"])
    expect(result.cost).toBeCloseTo(11.3 * 3 * KIE_CREDIT_USD, 10)
  })

  it("records the task's own consumed credits when its record states them", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example.com/1.jpg"] },
      rawRecordInfo: { code: 200, data: { creditsConsumed: 28.3 } },
    })
    const result = await provider.generateImage("x", undefined, "kling-image-4", { resolution: "8K" })
    expect(result.cost).toBeCloseTo(28.3 * KIE_CREDIT_USD, 10)
  })

  it("a named subject goes as one element, its seats named, and is recorded as one item", async () => {
    const result = await provider.generateImage("Image 1 and Image 2 hold the cup from Image 3", REFS(3), "kling-image-4", {
      image_subjects: [{ name: "Kira", imageUrls: REFS(2), description: "short red hair" }],
    })
    const input = sent()[1] as Record<string, unknown>
    expect(input.prompt).toBe("@Kira and @Kira hold the cup from @image_1")
    expect(input.image_urls).toEqual([REFS(3)[2]])
    expect(input.elements).toEqual([{ name: "Kira", image_urls: REFS(2), tag: "character", description: "short red hair" }])
    expect(result.cost).toBeCloseTo((11.3 + 0.5 * 2) * KIE_CREDIT_USD, 10)
  })

  it("sends at most ten images", async () => {
    await provider.generateImage("x", REFS(12), "kling-image-4-i2i")
    expect((sent()[1] as { image_urls: string[] }).image_urls).toEqual(REFS(10))
  })
})

describe("Kling Image 4.0: the content guard is asked on the text actually sent", () => {
  it("a word split by an undeclared @ is checked as it is sent, and refused before the provider is called", async () => {
    const { registerContentGuard, clearContentGuard } = await import("../../../lib/content-guard.js")
    const { JobBlockedError } = await import("../../../lib/job-policy.js")
    registerContentGuard({
      id: "test-wire",
      proveReady: () => true,
      check: (s) => (s.texts.some((t) => /\bforbidden\b/.test(t)) ? { refused: true, reason: "test" } : { refused: false }),
    })
    try {
      vi.spyOn(console, "warn").mockImplementation(() => {})
      const err = await provider.generateImage("a forb@idden word", undefined, "kling-image-4").catch((e: unknown) => e)
      expect(err).toBeInstanceOf(JobBlockedError)
      expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
      // Text the rewrite leaves alone runs.
      await provider.generateImage("a quiet word", undefined, "kling-image-4")
      expect(mocks.mockRunKieTask).toHaveBeenCalledTimes(1)
    } finally {
      clearContentGuard()
    }
  })
})

describe("Kling Image 4.0: the wire check keeps the funnels' minor signal", () => {
  it("a split word is refused when the job's recorded request says the subject is a minor", async () => {
    const { registerContentGuard, clearContentGuard } = await import("../../../lib/content-guard.js")
    const { JobBlockedError } = await import("../../../lib/job-policy.js")
    const { runWithJobCancellation } = await import("../../../lib/job-cancellation.js")
    registerContentGuard({
      id: "test-minor",
      proveReady: () => true,
      check: (s) => (s.minorSignal && s.texts.some((t) => /\bforbidden\b/.test(t)) ? { refused: true, reason: "test" } : { refused: false }),
    })
    try {
      vi.spyOn(console, "warn").mockImplementation(() => {})
      jobRow.inputData = { prompt: "a forb@idden scene", subject: { person: { age: "age-child" } }, subjectMinor: true }
      const err = await runWithJobCancellation("job-minor", "user-1", () => provider.generateImage("a forb@idden scene", undefined, "kling-image-4")).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(JobBlockedError)
      expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
      // A row that cannot be read is checked as if the subject is a minor: refused.
      jobRow.error = { message: "connection reset" }
      const unread = await runWithJobCancellation("job-unread", "user-1", () => provider.generateImage("a forb@idden scene", undefined, "kling-image-4")).catch((e: unknown) => e)
      expect(unread).toBeInstanceOf(JobBlockedError)
      jobRow.error = null
      // The same text with no minor signal anywhere runs.
      jobRow.inputData = { prompt: "a forb@idden scene" }
      await runWithJobCancellation("job-adult", "user-1", () => provider.generateImage("a forb@idden scene", undefined, "kling-image-4"))
      expect(mocks.mockRunKieTask).toHaveBeenCalledTimes(1)
    } finally {
      clearContentGuard()
      jobRow.inputData = {}
      jobRow.error = null
    }
  })
})

describe("Kling Image 4.0: a repeated reference is converted and sent once", () => {
  it("[A, A, B] needing conversion goes as two images, the prompt's numbers kept", async () => {
    const webp = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#123" } }).webp().toBuffer()
    mocks.mockSafeFetch.mockResolvedValue({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => webp })
    let n = 0
    mocks.mockUploadBufferToR2.mockImplementation(async () => `https://cdn.example.com/converted-${++n}.png`)
    const A = "https://cdn.example.com/a.webp"
    const B = "https://cdn.example.com/b.webp"
    await provider.generateImage("Image 1, Image 2 and Image 3", [A, A, B], "kling-image-4")
    const input = mocks.mockRunKieTask.mock.calls[0]![1] as { image_urls: string[]; prompt: string }
    expect(input.image_urls).toHaveLength(2)
    expect(new Set(input.image_urls).size).toBe(2)
    expect(n).toBe(2)
    expect(input.prompt).toBe("@image_1, @image_1 and @image_2")
  })
})
