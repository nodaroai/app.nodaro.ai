/**
 * Nano Banana 3's extras (decided 2026-12-19): the Upscale model on the
 * Upscale Image node, priced by its target size, and the output format on the
 * base model, whose default is the model's own pick (`auto`).
 */
import { describe, expect, it } from "vitest"
import { buildCreditModelIdentifier } from "../credit-identifiers.js"
import {
  MODEL_CATALOG,
  TRANSPARENT_OUTPUT_FORMATS,
  defaultOutputFormatOf,
  normalizeModelInput,
} from "../model-catalog.js"
import {
  IMAGE_EDIT_PROVIDERS,
  IMAGE_OUTPUT_FORMAT_REQUEST_VALUES,
  IMAGE_OUTPUT_FORMAT_VALUES,
  UPSCALE_IMAGE_PROVIDERS,
  VARIABLE_PRICING_MODELS,
} from "../model-constants.js"
import {
  NANO_BANANA_3_UPSCALE_MODEL_ID,
  nanoBanana3UpscaleResolution,
  resolveUpscaleFactor,
  snappedUpscaleFactor,
  upscaleFactorsFor,
} from "../upscale-factors.js"

describe("Nano Banana 3 Upscale", () => {
  it("is a Google image upscaler on the Upscale Image node, at 2K, 4K or 8K, with Nano Banana 3's prices at those sizes", () => {
    const entry = MODEL_CATALOG[NANO_BANANA_3_UPSCALE_MODEL_ID]!
    expect(entry).toMatchObject({ kind: "image", modes: ["upscale"], maker: "google", family: "Google", label: "Nano Banana 3 Upscale", resolutions: ["2K", "4K", "8K"] })
    expect(entry.pricing.map((p) => [p.identifier, p.credits])).toEqual([
      ["nano-banana-3-upscale", 22],
      ["nano-banana-3-upscale:4K", 31],
      ["nano-banana-3-upscale:8K", 61],
    ])
    const nb3 = Object.fromEntries(MODEL_CATALOG["nano-banana-3"]!.pricing.map((p) => [p.identifier, p.credits]))
    expect([nb3["nano-banana-3:2K"], nb3["nano-banana-3:4K"], nb3["nano-banana-3:8K"]]).toEqual([22, 31, 61])
    expect(UPSCALE_IMAGE_PROVIDERS).toContain(NANO_BANANA_3_UPSCALE_MODEL_ID)
    expect(IMAGE_EDIT_PROVIDERS).toContain(NANO_BANANA_3_UPSCALE_MODEL_ID)
    expect(VARIABLE_PRICING_MODELS[NANO_BANANA_3_UPSCALE_MODEL_ID]).toBe("resolution")
  })

  it("its target size is read one way: a listed size in any case, anything else 2K", () => {
    expect(nanoBanana3UpscaleResolution("4K")).toBe("4K")
    expect(nanoBanana3UpscaleResolution(" 8k ")).toBe("8K")
    for (const raw of [undefined, "", "1K", "16K", 4, null]) expect(nanoBanana3UpscaleResolution(raw), String(raw)).toBe("2K")
  })

  it("is priced by that size: 2K is the bare id, 4K and 8K composites", () => {
    const id = (size: string | undefined) => buildCreditModelIdentifier(NANO_BANANA_3_UPSCALE_MODEL_ID, undefined, undefined, undefined, size)
    expect(id(undefined)).toBe("nano-banana-3-upscale")
    expect(id("2K")).toBe("nano-banana-3-upscale")
    expect(id("4K")).toBe("nano-banana-3-upscale:4K")
    expect(id("8k")).toBe("nano-banana-3-upscale:8K")
    expect(id("1K")).toBe("nano-banana-3-upscale")
    const priced = new Set(MODEL_CATALOG[NANO_BANANA_3_UPSCALE_MODEL_ID]!.pricing.map((p) => p.identifier))
    for (const size of [undefined, "2K", "4K", "8K", "junk"]) expect(priced.has(id(size)), String(size)).toBe(true)
  })

  it("takes no factor: none is sent, and a stored one is left for the model it came from", () => {
    expect(upscaleFactorsFor(NANO_BANANA_3_UPSCALE_MODEL_ID)).toBeUndefined()
    expect(resolveUpscaleFactor(NANO_BANANA_3_UPSCALE_MODEL_ID, { upscaleFactor: "4", targetResolution: "8K" })).toBeUndefined()
    expect(snappedUpscaleFactor(NANO_BANANA_3_UPSCALE_MODEL_ID, { upscaleFactor: "4" })).toBeUndefined()
    expect(snappedUpscaleFactor(NANO_BANANA_3_UPSCALE_MODEL_ID, { upscaleFactor: "8" })).toBeNull()
  })
})

describe("Nano Banana 3's output format", () => {
  const nb3 = (input: Parameters<typeof normalizeModelInput>[1]) => normalizeModelInput("nano-banana-3", input)

  it("writes auto (its default, first), PNG, JPEG or WebP; auto is a request value, not a file format", () => {
    expect(MODEL_CATALOG["nano-banana-3"]!.outputFormats).toEqual(["auto", "png", "jpeg", "webp"])
    expect(defaultOutputFormatOf("nano-banana-3")).toBe("auto")
    expect(IMAGE_OUTPUT_FORMAT_REQUEST_VALUES).toEqual(["auto", ...IMAGE_OUTPUT_FORMAT_VALUES])
    expect(IMAGE_OUTPUT_FORMAT_VALUES as readonly string[]).not.toContain("auto")
  })

  it("every other model's default is PNG, as before", () => {
    for (const id of ["gpt-image-2-6-flare", "seedream-5-5", "nano-banana-2", "not-a-model", undefined]) {
      expect(defaultOutputFormatOf(id), String(id)).toBe("png")
    }
    for (const [id, entry] of Object.entries(MODEL_CATALOG)) {
      if (id === "nano-banana-3" || !entry.outputFormats) continue
      expect(entry.outputFormats, id).not.toContain("auto")
    }
  })

  it("no format named sets none: a saved node runs as it always did", () => {
    const n = nb3({ resolution: "2K" })
    expect(n.outputFormat).toBeUndefined()
    expect(n.adjustments).toEqual([])
  })

  it("each of its formats is kept as named, jpg as jpeg", () => {
    for (const f of ["auto", "png", "jpeg", "webp"]) expect(nb3({ outputFormat: f }).outputFormat, f).toBe(f)
    expect(nb3({ outputFormat: "jpg" }).outputFormat).toBe("jpeg")
  })

  it("a format it does not write falls back to auto, and says so", () => {
    const n = nb3({ outputFormat: "gif" })
    expect(n.outputFormat).toBe("auto")
    expect(n.adjustments.map((a) => a.field)).toEqual(["outputFormat"])
  })

  it("a transparent background is kept with auto (a PNG then), PNG and WebP, and moved to auto with JPEG", () => {
    expect(TRANSPARENT_OUTPUT_FORMATS).toEqual(["png", "webp", "auto"])
    for (const f of ["auto", "png", "webp", undefined]) {
      expect(nb3({ outputFormat: f, background: "transparent" }).background, String(f)).toBe("transparent")
    }
    const jpeg = nb3({ outputFormat: "jpeg", background: "transparent" })
    expect(jpeg.background).toBe("auto")
    expect(jpeg.adjustments.map((a) => a.field)).toEqual(["background"])
  })

  it("no format changes its price", () => {
    for (const f of ["auto", "png", "jpeg", "webp"]) {
      expect(buildCreditModelIdentifier("nano-banana-3", undefined, "4K"), f).toBe("nano-banana-3:4K")
    }
  })
})
