import { describe, it, expect } from "vitest"
import { MODEL_CATALOG, normalizeModelInput } from "../model-catalog.js"
import { requestImageLimit } from "../model-constants.js"

/**
 * Nano Banana 3's own mask (decided 2026-12-19): beside `mask_url` its
 * provider takes "auto" only, no transparent or opaque background, and 13
 * images against 14. The catalog's `maskedEdit` says so, and the one place a
 * request is fitted, `normalizeModelInput` with `masked`, applies it.
 */
describe("Nano Banana 3's masked edit (catalog `maskedEdit`)", () => {
  const PHOTO = { width: 3000, height: 4000 }

  it("is declared from its provider's schema", () => {
    expect(MODEL_CATALOG["nano-banana-3"]!.maskedEdit).toEqual({ aspectRatio: "auto", noBackground: true, maxInputImages: 13, noVideo: true })
    expect(MODEL_CATALOG["nano-banana-3"]!.features).toContain("mask")
  })

  it("is declared only on models that take a mask of their own", () => {
    const declaring = Object.values(MODEL_CATALOG).filter((m) => m.maskedEdit !== undefined)
    expect(declaring.filter((m) => !m.features?.includes("mask")).map((m) => m.id)).toEqual([])
  })

  it("runs a named ratio at auto, and says so", () => {
    const n = normalizeModelInput("nano-banana-3", { aspectRatio: "16:9", resolution: "2K" }, { sourceImage: PHOTO, masked: true })
    expect(n.aspectRatio).toBe("auto")
    expect(n.adjustments).toContainEqual(expect.objectContaining({ field: "aspectRatio", from: "16:9", to: "auto" }))
  })

  it("sends auto when no ratio is named (never the provider's own 16:9 default), saying nothing", () => {
    const n = normalizeModelInput("nano-banana-3", { resolution: "1K" }, { masked: true })
    expect(n.aspectRatio).toBe("auto")
    expect(n.adjustments.filter((a) => a.field === "aspectRatio")).toEqual([])
  })

  it("keeps auto as auto, saying nothing", () => {
    const n = normalizeModelInput("nano-banana-3", { aspectRatio: "auto" }, { sourceImage: PHOTO, masked: true })
    expect(n.aspectRatio).toBe("auto")
    expect(n.adjustments).toEqual([])
  })

  it.each(["transparent", "opaque"])("does not send a %s background, and says so", (background) => {
    const n = normalizeModelInput("nano-banana-3", { background, outputFormat: "png" }, { masked: true })
    expect(n.background).toBeUndefined()
    expect(n.adjustments).toContainEqual(expect.objectContaining({ field: "background", from: background, to: undefined }))
  })

  it("leaves out an auto background without a word", () => {
    const n = normalizeModelInput("nano-banana-3", { background: "auto" }, { masked: true })
    expect(n.background).toBeUndefined()
    expect(n.adjustments).toEqual([])
  })

  it.each(["1K", "2K", "4K", "8K"])("keeps the size asked (%s), and so its price", (resolution) => {
    const masked = normalizeModelInput("nano-banana-3", { resolution, aspectRatio: "9:16" }, { sourceImage: PHOTO, masked: true })
    const plain = normalizeModelInput("nano-banana-3", { resolution, aspectRatio: "9:16" }, { sourceImage: PHOTO })
    expect(masked.resolution).toBe(resolution)
    expect(masked.resolution).toBe(plain.resolution)
  })

  it("leaves a run without a mask as it was", () => {
    const n = normalizeModelInput("nano-banana-3", { aspectRatio: "16:9", background: "transparent", outputFormat: "png" }, { sourceImage: PHOTO })
    expect(n.aspectRatio).toBe("16:9")
    expect(n.background).toBe("transparent")
    expect(n.adjustments).toEqual([])
  })

  // Generate Image's inpaint does not send the mask (it composites), so it
  // passes `imageSetMasked` only and keeps its ratio and background.
  it("is not applied to an inpaint that does not send the mask", () => {
    const n = normalizeModelInput("nano-banana-3", { aspectRatio: "16:9", background: "opaque" }, { imageSetMasked: true })
    expect(n.aspectRatio).toBe("16:9")
    expect(n.background).toBe("opaque")
  })

  it("takes 13 images with a mask, 14 without", () => {
    expect(requestImageLimit("nano-banana-3")).toBe(14)
    expect(requestImageLimit("nano-banana-3", { masked: true })).toBe(13)
  })

  it("leaves every other model's image limit as it was with a mask", () => {
    for (const id of ["gpt-image-2-6-flare-i2i", "flux-3-klein-i2i", "seedream-5-5-i2i", "nano-banana-pro", undefined]) {
      expect(requestImageLimit(id, { masked: true }), String(id)).toBe(requestImageLimit(id))
    }
  })
})
