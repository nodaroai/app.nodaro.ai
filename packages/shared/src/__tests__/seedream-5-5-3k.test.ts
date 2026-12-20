/**
 * Seedream 5.5 at 3K (decided 2026-12-19): the size on both ids, priced per
 * size and input image, chosen only by name, and on the edit, "auto" (or no
 * ratio) at 3K sent as the first image's nearest fixed ratio, else 1:1.
 */
import { describe, expect, it } from "vitest"
import {
  MODEL_CATALOG,
  autoAspectNeedsSourceImage,
  defaultResolutionFor,
  getResolutionOptions,
  imageResolutionFor8K,
  nativeAutoAspectRefusedAt,
  normalizeModelInput,
  ratioForRefusedNativeAuto,
  sourceImageSizeNeeded,
} from "../model-catalog.js"
import { buildCreditModelIdentifier, imageGenAutoAspectNeedsSourceImage, resolveNormalizedImageGen } from "../credit-identifiers.js"
import { IMAGE_K_RESOLUTION_VALUES, IMAGE_RESOLUTION_VALUES } from "../model-constants.js"
import { mapQuality } from "../node-default-mappings.js"
import { normalizeNodeModelParams } from "../normalize-node-params.js"
import { SEEDREAM_5_5_RESOLUTIONS, seedream55Resolution } from "../seedream-5-5.js"

const T2I = "seedream-5-5"
const I2I = "seedream-5-5-i2i"
const PORTRAIT_3_4 = { width: 768, height: 1024 }
const SQUARE = { width: 1000, height: 1000 }

describe("Seedream 5.5 offers 3K", () => {
  it("lists 3K on both ids, keeps 2K as the default, and labels it", () => {
    expect(SEEDREAM_5_5_RESOLUTIONS).toEqual(["1K", "1.5K", "2K", "3K"])
    for (const id of [T2I, I2I]) {
      expect(MODEL_CATALOG[id]!.resolutions, id).toContain("3K")
      expect(defaultResolutionFor(id), id).toBe("2K")
      expect(normalizeModelInput(id, {}).resolution, id).toBeUndefined()
      expect(normalizeModelInput(id, { resolution: "3K" }).resolution, id).toBe("3K")
      expect(normalizeModelInput(id, { resolution: "3k" }).resolution, id).toBe("3K")
      expect(getResolutionOptions(id)?.find((o) => o.value === "3K")?.label, id).toBe("3K (Ultra)")
    }
    expect(seedream55Resolution("3k")).toBe("3K")
  })

  it("is in the route vocabulary, between 2K and 4K", () => {
    expect(IMAGE_K_RESOLUTION_VALUES).toEqual(["1K", "1.5K", "2K", "3K", "4K", "8K"])
    expect(IMAGE_RESOLUTION_VALUES).toContain("3K")
  })

  it("no quality preset moves to 3K", () => {
    for (const id of [T2I, I2I]) {
      expect((["low", "mid", "high"] as const).map((level) => mapQuality(id, level)?.value), id).toEqual(["1K", "2K", "2K"])
    }
  })
})

describe("Seedream 5.5's 3K price ids", () => {
  it("text to image: seedream-5-5:3K", () => {
    expect(buildCreditModelIdentifier(T2I, undefined, "3K", undefined, undefined, 0)).toBe("seedream-5-5:3K")
    expect(resolveNormalizedImageGen({ provider: T2I, resolution: "3K", aspectRatio: "16:9", refCount: 0, swapToI2i: true }).identifier).toBe("seedream-5-5:3K")
  })

  it("an edit: seedream-5-5-i2i:3K:<N>ref, one to ten input images", () => {
    expect(buildCreditModelIdentifier(I2I, undefined, "3K", undefined, undefined, 1)).toBe("seedream-5-5-i2i:3K:1ref")
    expect(buildCreditModelIdentifier(I2I, undefined, "3K", undefined, undefined, 10)).toBe("seedream-5-5-i2i:3K:10ref")
    // Never past the most the provider takes.
    expect(buildCreditModelIdentifier(I2I, undefined, "3K", undefined, undefined, 14)).toBe("seedream-5-5-i2i:3K:10ref")
    // Text to image sent input images runs on the edit, and is priced there.
    expect(buildCreditModelIdentifier(T2I, undefined, "3K", undefined, undefined, 3)).toBe("seedream-5-5-i2i:3K:3ref")
  })

  it("the catalog's pricing rows name the 3K ids at 36, 40 and 72", () => {
    const rows = (id: string) => Object.fromEntries(MODEL_CATALOG[id]!.pricing.map((r) => [r.identifier, r.credits]))
    expect(rows(T2I)["seedream-5-5:3K"]).toBe(36)
    expect(rows(I2I)["seedream-5-5-i2i:3K:1ref"]).toBe(40)
    expect(rows(I2I)["seedream-5-5-i2i:3K:10ref"]).toBe(72)
    // The bare ids stay the 2K default's.
    expect(rows(T2I)["seedream-5-5"]).toBe(16)
    expect(rows(I2I)["seedream-5-5-i2i"]).toBe(20)
  })
})

describe("3K is chosen only by name", () => {
  it("8K on Seedream 5.5 still runs at 2K, its largest size before 3K (decided 2026-12-19)", () => {
    for (const id of [T2I, I2I]) {
      expect(imageResolutionFor8K(id, "8K"), id).toBe("2K")
      expect(normalizeModelInput(id, { resolution: "8K" }).resolution, id).toBe("2K")
      // A size it does not list snaps to its default, as before.
      expect(normalizeModelInput(id, { resolution: "4K" }).resolution, id).toBe("2K")
    }
    expect(resolveNormalizedImageGen({ provider: T2I, resolution: "8K", aspectRatio: "16:9", refCount: 0, swapToI2i: true }).identifier).toBe("seedream-5-5:2K")
  })

  it("only Seedream 5.5 lists 3K, and 3K anywhere else moves exactly as any unlisted size does", () => {
    for (const [id, m] of Object.entries(MODEL_CATALOG)) {
      if (id === T2I || id === I2I) continue
      expect(m.resolutions ?? [], id).not.toContain("3K")
      expect(m.resolutionsByNameOnly, id).toBeUndefined()
      if (m.kind !== "image") continue
      // "5K" is in no vocabulary: the snap any unlisted size gets.
      expect(normalizeModelInput(id, { resolution: "3K" }).resolution, id).toBe(normalizeModelInput(id, { resolution: "5K" }).resolution)
      expect(imageResolutionFor8K(id, "3K"), id).toBeUndefined()
    }
  })

  it("8K on every other model keeps its largest size", () => {
    expect(imageResolutionFor8K("nano-banana-pro", "8K")).toBe("4K")
    expect(imageResolutionFor8K("seedream-5-flash", "8K")).toBe("2K")
    expect(imageResolutionFor8K("kling-image-4", "8K")).toBeUndefined()
  })
})

describe("a 3K edit with auto or no ratio is sent a fixed ratio", () => {
  it("the photo's size is needed for auto at 3K, and only there", () => {
    expect(autoAspectNeedsSourceImage(I2I, "auto", "3K")).toBe(true)
    expect(autoAspectNeedsSourceImage(I2I, "Auto", "3k")).toBe(true)
    expect(autoAspectNeedsSourceImage(I2I, "auto", "2K")).toBe(false)
    expect(autoAspectNeedsSourceImage(I2I, "auto", "1.5K")).toBe(false)
    expect(autoAspectNeedsSourceImage(I2I, "auto")).toBe(false)
    // 8K runs at 2K, where its own auto renders.
    expect(autoAspectNeedsSourceImage(I2I, "auto", "8K")).toBe(false)
    expect(autoAspectNeedsSourceImage(I2I, "3:4", "3K")).toBe(false)
    expect(sourceImageSizeNeeded(I2I, "auto", false, "3K")).toBe(true)
    expect(sourceImageSizeNeeded(I2I, "auto", false, "2K")).toBe(false)
    expect(nativeAutoAspectRefusedAt(I2I, "3K")).toBe(true)
    expect(nativeAutoAspectRefusedAt(I2I, undefined)).toBe(false)
    // Text to image has no auto at all, at every size, as before.
    expect(autoAspectNeedsSourceImage(T2I, "auto", "2K")).toBe(true)
    expect(nativeAutoAspectRefusedAt(T2I, "3K")).toBe(false)
    // A Generate Image run whose references may swap it onto the edit asks the same.
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "auto", resolution: "3K", refCount: 2 })).toBe(true)
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "auto", resolution: "2K", refCount: 2 })).toBe(false)
  })

  it("picks the nearest of the eight fixed ratios: a 3:4 portrait gets 3:4, a square 1:1, no photo 1:1", () => {
    expect(ratioForRefusedNativeAuto(I2I, PORTRAIT_3_4)).toBe("3:4")
    expect(ratioForRefusedNativeAuto(I2I, SQUARE)).toBe("1:1")
    expect(ratioForRefusedNativeAuto(I2I, { width: 1920, height: 1080 })).toBe("16:9")
    expect(ratioForRefusedNativeAuto(I2I, undefined)).toBe("1:1")
    expect(ratioForRefusedNativeAuto(I2I, { width: 0, height: 0 })).toBe("1:1")
    expect(ratioForRefusedNativeAuto(T2I, PORTRAIT_3_4)).toBeUndefined()
  })

  it("normalizeModelInput sends that ratio at 3K, says so, and never moves the size", () => {
    const portrait = normalizeModelInput(I2I, { aspectRatio: "auto", resolution: "3K" }, { sourceImage: PORTRAIT_3_4 })
    expect(portrait.aspectRatio).toBe("3:4")
    expect(portrait.resolution).toBe("3K")
    expect(portrait.adjustments).toEqual([expect.objectContaining({ field: "aspectRatio", from: "auto", to: "3:4" })])
    const square = normalizeModelInput(I2I, { aspectRatio: "auto", resolution: "3K" }, { sourceImage: SQUARE })
    expect(square.aspectRatio).toBe("1:1")
    const unread = normalizeModelInput(I2I, { aspectRatio: "auto", resolution: "3K" })
    expect(unread.aspectRatio).toBe("1:1")
    expect(unread.resolution).toBe("3K")
    expect(unread.adjustments[0]?.reason).toMatch(/not known/)
  })

  it("an explicit ratio is never replaced, and every other size keeps auto exactly", () => {
    const named = normalizeModelInput(I2I, { aspectRatio: "16:9", resolution: "3K" }, { sourceImage: PORTRAIT_3_4 })
    expect(named.aspectRatio).toBe("16:9")
    expect(named.adjustments).toEqual([])
    for (const resolution of [undefined, "1K", "1.5K", "2K", "8K"]) {
      const n = normalizeModelInput(I2I, { aspectRatio: "auto", resolution }, { sourceImage: PORTRAIT_3_4 })
      expect(n.aspectRatio, String(resolution)).toBe("auto")
    }
    // No ratio stays no ratio here: the route and MCP name "auto" for it first,
    // and the provider's own last check answers anything that still has none.
    expect(normalizeModelInput(I2I, { resolution: "3K" }).aspectRatio).toBeUndefined()
  })

  it("a Generate Image run with references at 3K is priced and sent on the edit at the photo's ratio", () => {
    const n = resolveNormalizedImageGen({ provider: T2I, aspectRatio: "auto", resolution: "3K", refCount: 2, swapToI2i: true, sourceImage: PORTRAIT_3_4 })
    expect(n.modelId).toBe(I2I)
    expect(n.aspectRatio).toBe("3:4")
    expect(n.identifier).toBe("seedream-5-5-i2i:3K:2ref")
    const unread = resolveNormalizedImageGen({ provider: T2I, aspectRatio: "auto", resolution: "3K", refCount: 1, swapToI2i: true })
    expect(unread.aspectRatio).toBe("1:1")
    expect(unread.identifier).toBe("seedream-5-5-i2i:3K:1ref")
  })

  it("a workflow write keeps auto on a 3K node, for its run to resolve against the photo", () => {
    const nodes = [
      { id: "m", type: "modify-image", data: { provider: I2I, aspectRatio: "auto", resolution: "3K" } },
      { id: "g", type: "generate-image", data: { provider: T2I, aspectRatio: "auto", resolution: "3K" } },
    ]
    const { nodes: out } = normalizeNodeModelParams(nodes)
    expect((out[0]!.data as Record<string, unknown>).aspectRatio).toBe("auto")
    expect((out[0]!.data as Record<string, unknown>).resolution).toBe("3K")
    expect((out[1]!.data as Record<string, unknown>).aspectRatio).toBe("auto")
    expect((out[1]!.data as Record<string, unknown>).resolution).toBe("3K")
  })
})
