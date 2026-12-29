import { describe, expect, it } from "vitest"
import {
  MODEL_CATALOG,
  MODEL_MAKERS,
  autoRendersSourceSize,
  autoSizeSettledCreditId,
  autoSourcePricedResolution,
  defaultResolutionFor,
  normalizeModelInput,
  sourceImageSizeNeeded,
} from "../model-catalog.js"
import { buildCreditModelIdentifier, imageGenAutoAspectNeedsSourceImage, resolveNormalizedImageGen } from "../credit-identifiers.js"
import {
  IDEOGRAM_PROVIDERS,
  IMAGE_ASPECT_RATIO_VALUES,
  IMAGE_GEN_PROVIDERS,
  IMAGE_I2I_PROVIDERS,
  I2I_MASK_SUPPORT,
  I2I_STRENGTH_SUPPORT,
  MODELS_WITH_REFERENCE_IMAGE_SUPPORT,
  NATIVE_NEGATIVE_PROMPT_MODELS,
  RENDERING_SPEED_SUPPORT,
  SEED_SUPPORT,
  T2I_TO_I2I_VARIANT,
  VARIABLE_PRICING_MODELS,
  getMaxImagePromptChars,
  imageReferenceLimit,
  refusesImagesOverLimit,
  refusesImagesOverLimitOn,
  requestImageLimit,
} from "../model-constants.js"
import { isPricedPerInputImage, priceReadsInputImages, pricedSentImages } from "../input-image-pricing.js"
import { mapQuality } from "../node-default-mappings.js"
import { autoSourcePricingOfNode } from "../normalize-node-params.js"
import {
  IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
  IDEOGRAM_4_6_DEV_I2I,
  IDEOGRAM_4_6_DEV_OUTPUT_SIZES,
  IDEOGRAM_4_6_DEV_RATIOS,
  IDEOGRAM_4_6_DEV_RESOLUTIONS,
  IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS,
  IDEOGRAM_4_6_DEV_T2I,
  ideogram46DevCreditId,
  ideogram46DevIsLarge,
  ideogram46DevOutputSize,
  ideogram46DevPricedLarge,
  ideogram46DevRatio,
  ideogram46DevResolution,
  isIdeogram46Dev,
  isIdeogram46DevI2i,
} from "../ideogram-4-6-dev.js"

const T2I = IDEOGRAM_4_6_DEV_T2I
const I2I = IDEOGRAM_4_6_DEV_I2I
const NINE = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21"]

describe("Ideogram 4.6 Dev in the catalog", () => {
  it("two ids, Ideogram's own, beside the Ideogram models it does not replace", () => {
    for (const id of [T2I, I2I]) {
      const m = MODEL_CATALOG[id]!
      expect(m.kind).toBe("image")
      expect(m.maker).toBe("ideogram")
      expect(MODEL_MAKERS.ideogram.name).toBe("Ideogram")
      expect(m.series).toBe("Ideogram")
    }
    expect(MODEL_CATALOG[T2I]!.label).toBe("Ideogram 4.6 Dev")
    expect(MODEL_CATALOG[T2I]!.modes).toEqual(["t2i"])
    expect(MODEL_CATALOG[I2I]!.modes).toEqual(["i2i"])
    for (const id of ["ideogram-v3", "ideogram-edit", "ideogram-remix"]) {
      expect(MODEL_CATALOG[id]).toBeDefined()
      expect(isIdeogram46Dev(id)).toBe(false)
    }
    expect(isIdeogram46DevI2i(T2I)).toBe(false)
    expect(isIdeogram46DevI2i(I2I)).toBe(true)
  })

  it("keeps out of the lists keyed on the older Ideogram models", () => {
    for (const id of [T2I, I2I]) {
      expect(IDEOGRAM_PROVIDERS.has(id)).toBe(false)
      expect(RENDERING_SPEED_SUPPORT.has(id)).toBe(false)
      expect(NATIVE_NEGATIVE_PROMPT_MODELS.has(id)).toBe(false)
      expect(I2I_MASK_SUPPORT.has(id)).toBe(false)
      expect(I2I_STRENGTH_SUPPORT[id]).toBeUndefined()
      expect(MODEL_CATALOG[id]!.features).toEqual(["reference-image"])
      expect(MODEL_CATALOG[id]!.qualities).toBeUndefined()
      expect(MODEL_CATALOG[id]!.backgrounds).toBeUndefined()
      expect(MODEL_CATALOG[id]!.outputFormats).toBeUndefined()
    }
  })

  it("takes 1K, 2K and 4K, 2K when none is named", () => {
    for (const id of [T2I, I2I]) {
      expect(MODEL_CATALOG[id]!.resolutions).toEqual(["1K", "2K", "4K"])
      expect(MODEL_CATALOG[id]!.defaultResolution).toBe("2K")
      expect(defaultResolutionFor(id)).toBe("2K")
      expect(normalizeModelInput(id, { resolution: "8K" }).resolution).toBe("4K")
      expect(normalizeModelInput(id, { resolution: "1.5K" }).resolution).toBe("2K")
    }
    expect(IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION).toBe("2K")
    expect(ideogram46DevResolution(undefined)).toBe("2K")
    expect(ideogram46DevResolution("1k")).toBe("1K")
    expect(ideogram46DevResolution(" 4K ")).toBe("4K")
    expect(ideogram46DevResolution("3K")).toBe("2K")
  })

  it("text to image lists the nine ratios, 1:1 first and no auto; the edit adds auto last", () => {
    expect(MODEL_CATALOG[T2I]!.aspectRatios).toEqual(NINE)
    expect(MODEL_CATALOG[I2I]!.aspectRatios).toEqual([...NINE, "auto"])
    for (const ratio of [...NINE, "auto"]) expect(IMAGE_ASPECT_RATIO_VALUES).toContain(ratio)
    expect(normalizeModelInput(T2I, { aspectRatio: "auto" }).aspectRatio).toBe("1:1")
    expect(normalizeModelInput(T2I, { aspectRatio: "auto" }, { sourceImage: { width: 768, height: 1024 } }).aspectRatio).toBe("3:4")
    expect(normalizeModelInput(I2I, { aspectRatio: "auto" }).aspectRatio).toBe("auto")
    // The edit's own "auto" is the source image's size: never replaced by a ratio.
    expect(normalizeModelInput(I2I, { aspectRatio: "auto" }, { sourceImage: { width: 768, height: 1024 } }).aspectRatio).toBe("auto")
    expect(MODEL_CATALOG[I2I]!.autoAspectFromSourceImage).toBeUndefined()
  })

  it("the catalog's price rows: the bare id and one per size, the same on both ids", () => {
    const rows = (id: string) => Object.fromEntries(MODEL_CATALOG[id]!.pricing.map((r) => [r.identifier, r.credits]))
    expect(rows(T2I)).toEqual({ "ideogram-4-6-dev": 13, "ideogram-4-6-dev:1K": 13, "ideogram-4-6-dev:2K": 13, "ideogram-4-6-dev:4K": 25 })
    expect(rows(I2I)).toEqual({ "ideogram-4-6-dev-i2i": 13, "ideogram-4-6-dev-i2i:1K": 13, "ideogram-4-6-dev-i2i:2K": 13, "ideogram-4-6-dev-i2i:4K": 25 })
    expect(MODEL_CATALOG[T2I]!.pricing[0]!.identifier).toBe(T2I)
    expect(MODEL_CATALOG[I2I]!.pricing[0]!.identifier).toBe(I2I)
  })
})

describe("Ideogram 4.6 Dev's pixel sizes", () => {
  it("every ratio at every size is a size the provider takes: sides a multiple of 32 from 256 to 4096, at most 6:1", () => {
    expect(Object.keys(IDEOGRAM_4_6_DEV_OUTPUT_SIZES)).toEqual(NINE)
    for (const ratio of IDEOGRAM_4_6_DEV_RATIOS) {
      for (const resolution of IDEOGRAM_4_6_DEV_RESOLUTIONS) {
        const [w, h] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio][resolution]
        for (const side of [w, h]) {
          expect(side % 32, `${ratio} ${resolution}`).toBe(0)
          expect(side).toBeGreaterThanOrEqual(256)
          expect(side).toBeLessThanOrEqual(4096)
        }
        expect(Math.max(w, h) / Math.min(w, h)).toBeLessThanOrEqual(6)
      }
    }
  })

  it("every size is exactly its ratio", () => {
    for (const ratio of IDEOGRAM_4_6_DEV_RATIOS) {
      const [rw, rh] = ratio.split(":").map(Number) as [number, number]
      for (const resolution of IDEOGRAM_4_6_DEV_RESOLUTIONS) {
        const [w, h] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio][resolution]
        expect(w * rh, `${ratio} ${resolution}`).toBe(h * rw)
      }
    }
  })

  it("the size picked decides the price: 1K and 2K never pass 2048x2048 pixels, 4K always does", () => {
    expect(IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS).toBe(4_194_304)
    for (const ratio of IDEOGRAM_4_6_DEV_RATIOS) {
      for (const resolution of ["1K", "2K"] as const) {
        const [w, h] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio][resolution]
        expect(w * h, `${ratio} ${resolution}`).toBeLessThanOrEqual(4_194_304)
        expect(ideogram46DevIsLarge(w, h)).toBe(false)
      }
      const [w, h] = IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio]["4K"]
      expect(w * h, `${ratio} 4K`).toBeGreaterThan(4_194_304)
      expect(ideogram46DevIsLarge(w, h)).toBe(true)
      // Larger at each step, so a bigger size is never a smaller picture.
      const px = (r: "1K" | "2K" | "4K") => IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio][r][0] * IDEOGRAM_4_6_DEV_OUTPUT_SIZES[ratio][r][1]
      expect(px("1K")).toBeLessThan(px("2K"))
      expect(px("2K")).toBeLessThan(px("4K"))
    }
    // Exactly on the line is still the lower rate.
    expect(ideogram46DevIsLarge(2048, 2048)).toBe(false)
    expect(ideogram46DevIsLarge(2048, 2080)).toBe(true)
  })

  it("the size sent for a ratio and size, the tier the same whatever spelling reaches it", () => {
    expect(ideogram46DevOutputSize("16:9", "2K")).toEqual({ width: 2048, height: 1152 })
    expect(ideogram46DevOutputSize("9:16", "4K")).toEqual({ width: 2304, height: 4096 })
    expect(ideogram46DevOutputSize("1:1", "1K")).toEqual({ width: 1024, height: 1024 })
    expect(ideogram46DevOutputSize("3:2", "1K")).toEqual({ width: 1056, height: 704 })
    expect(ideogram46DevOutputSize("21:9", "4K")).toEqual({ width: 4032, height: 1728 })
    // No size, or one off its list: the default, 2K. No ratio: 1:1.
    expect(ideogram46DevOutputSize(undefined, undefined)).toEqual({ width: 2048, height: 2048 })
    expect(ideogram46DevOutputSize("4:3", "3K")).toEqual({ width: 2048, height: 1536 })
    // A ratio it does not list goes as the nearest it does; a word as 1:1.
    expect(ideogram46DevRatio("5:4")).toBe("4:3")
    expect(ideogram46DevRatio("4:5")).toBe("3:4")
    expect(ideogram46DevRatio("2:1")).toBe("16:9")
    expect(ideogram46DevRatio("auto")).toBe("1:1")
    expect(ideogram46DevRatio("constructor")).toBe("1:1")
    for (const ratio of [...NINE, "5:4", "1:3", "auto", undefined, "x"]) {
      for (const resolution of ["1K", "2K", "4K", undefined, "8K"]) {
        const { width, height } = ideogram46DevOutputSize(ratio, resolution)
        expect(ideogram46DevIsLarge(width, height), `${ratio} ${resolution}`).toBe(ideogram46DevPricedLarge(resolution))
      }
    }
  })
})

describe("Ideogram 4.6 Dev price ids", () => {
  it("one id per size, 2K for none or a size it does not list", () => {
    expect(buildCreditModelIdentifier(T2I)).toBe("ideogram-4-6-dev:2K")
    expect(buildCreditModelIdentifier(T2I, undefined, "1K")).toBe("ideogram-4-6-dev:1K")
    expect(buildCreditModelIdentifier(T2I, undefined, "2K")).toBe("ideogram-4-6-dev:2K")
    expect(buildCreditModelIdentifier(T2I, undefined, "4K")).toBe("ideogram-4-6-dev:4K")
    expect(buildCreditModelIdentifier(T2I, undefined, "1.5K")).toBe("ideogram-4-6-dev:2K")
    expect(buildCreditModelIdentifier(I2I, undefined, "4K")).toBe("ideogram-4-6-dev-i2i:4K")
    expect(buildCreditModelIdentifier(I2I)).toBe("ideogram-4-6-dev-i2i:2K")
  })

  it("a quality or a rendering speed never reaches the id", () => {
    expect(buildCreditModelIdentifier(T2I, "high", "2K")).toBe("ideogram-4-6-dev:2K")
    expect(buildCreditModelIdentifier(T2I, undefined, "4K", "TURBO")).toBe("ideogram-4-6-dev:4K")
  })

  it("images move the text-to-image id onto the edit id; their count never shows", () => {
    expect(buildCreditModelIdentifier(T2I, undefined, "2K", undefined, undefined, 3)).toBe("ideogram-4-6-dev-i2i:2K")
    for (const n of [0, 1, 5, 20]) {
      expect(buildCreditModelIdentifier(I2I, undefined, "4K", undefined, undefined, n)).toBe("ideogram-4-6-dev-i2i:4K")
    }
    expect(ideogram46DevCreditId(T2I, "2K", Number.NaN)).toBe("ideogram-4-6-dev:2K")
  })

  it("is priced by size, not per input image, and counts a base image so the id priced is the edit it runs", () => {
    for (const id of [T2I, I2I]) {
      expect(isPricedPerInputImage(id)).toBe(false)
      expect(priceReadsInputImages(id)).toBe(true)
      expect(VARIABLE_PRICING_MODELS[id]).toBe("resolution")
    }
    expect(pricedSentImages(T2I, [], "https://base.png")).toBe(1)
    expect(buildCreditModelIdentifier(T2I, undefined, "4K", undefined, undefined, pricedSentImages(T2I, [], "https://base.png"))).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("a Generate Image run with references is snapped and priced on the edit", () => {
    const n = resolveNormalizedImageGen({ provider: T2I, aspectRatio: "16:9", resolution: "4K", refCount: 2, swapToI2i: true })
    expect(n.modelId).toBe(I2I)
    expect(n.aspectRatio).toBe("16:9")
    expect(n.identifier).toBe("ideogram-4-6-dev-i2i:4K")
    const t2i = resolveNormalizedImageGen({ provider: T2I, aspectRatio: "auto", refCount: 0, swapToI2i: true })
    expect(t2i.modelId).toBe(T2I)
    expect(t2i.aspectRatio).toBe("1:1")
    expect(t2i.identifier).toBe("ideogram-4-6-dev:2K")
  })

  it("the quick quality levels pick a size", () => {
    for (const id of [T2I, I2I]) {
      expect(mapQuality(id, "low")).toEqual({ field: "resolution", value: "1K" })
      expect(mapQuality(id, "mid")).toEqual({ field: "resolution", value: "2K" })
      expect(mapQuality(id, "high")).toEqual({ field: "resolution", value: "4K" })
    }
  })
})

describe("an Ideogram 4.6 Dev edit on auto is priced by its source image", () => {
  const price = (resolution: string | undefined, sourceImage?: { width: number; height: number }) =>
    resolveNormalizedImageGen({ provider: I2I, aspectRatio: "auto", resolution, refCount: 1, sourceImage })

  it("asks for the source image's size on auto only", () => {
    expect(sourceImageSizeNeeded(I2I, "auto", false)).toBe(true)
    expect(sourceImageSizeNeeded(I2I, "AUTO", false, "4K")).toBe(true)
    expect(sourceImageSizeNeeded(I2I, "16:9", false)).toBe(false)
    expect(sourceImageSizeNeeded(I2I, undefined, false)).toBe(false)
    expect(autoRendersSourceSize(I2I, "auto")).toBe(true)
    expect(autoRendersSourceSize(T2I, "auto")).toBe(false)
    expect(autoRendersSourceSize("flux-3-klein-i2i", "auto")).toBe(false)
  })

  it("names the nodes whose run prices an edit on auto by its picture: measured where the run reads it, held where it does not", () => {
    for (const type of ["generate-image", "image-to-image", "modify-image", "edit-image"]) expect(autoSourcePricingOfNode(type), type).toBe("measured")
    expect(autoSourcePricingOfNode("reference-board")).toBe("held")
    for (const type of ["scene", "character", "location", "upscale-image", undefined]) expect(autoSourcePricingOfNode(type), String(type)).toBeUndefined()
  })

  it("a Generate Image run asks for its photo's size too, once images move it onto the edit (a server workflow reads it then)", () => {
    // With the images counted, the run is the edit: its photo prices it.
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "auto", refCount: 1 })).toBe(true)
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "auto", refCount: 4, resolution: "1K" })).toBe(true)
    // Before they are counted: it may yet be the edit.
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "auto" })).toBe(true)
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "auto", resolution: "4K" })).toBe(true)
    expect(imageGenAutoAspectNeedsSourceImage({ provider: I2I, aspectRatio: "auto", refCount: 2 })).toBe(true)
    // A named ratio is priced at the size asked: nothing to read.
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: "3:4", refCount: 1 })).toBe(false)
    expect(imageGenAutoAspectNeedsSourceImage({ provider: T2I, aspectRatio: undefined, refCount: 1 })).toBe(false)
  })

  it("a source of at most 2048x2048 pixels is priced at the lower rate, whatever size was asked", () => {
    const small = { width: 1536, height: 2048 }
    expect(price("1K", small).identifier).toBe("ideogram-4-6-dev-i2i:1K")
    expect(price("2K", small).identifier).toBe("ideogram-4-6-dev-i2i:2K")
    expect(price(undefined, small).identifier).toBe("ideogram-4-6-dev-i2i:2K")
    const asked4K = price("4K", small)
    expect(asked4K.identifier).toBe("ideogram-4-6-dev-i2i:2K")
    expect(asked4K.resolution).toBe("2K")
    expect(asked4K.aspectRatio).toBe("auto")
    expect(asked4K.adjustments.map((a) => [a.field, a.from, a.to])).toEqual([["resolution", "4K", "2K"]])
    // Exactly on the line is the lower rate.
    expect(price("2K", { width: 2048, height: 2048 }).identifier).toBe("ideogram-4-6-dev-i2i:2K")
  })

  it("a source above 2048x2048 pixels is priced at 4K, whatever size was asked", () => {
    const large = { width: 3000, height: 4000 }
    for (const asked of ["1K", "2K", "4K", undefined]) {
      const n = price(asked, large)
      expect(n.identifier, String(asked)).toBe("ideogram-4-6-dev-i2i:4K")
      expect(n.resolution).toBe("4K")
    }
    expect(price("2K", { width: 2048, height: 2080 }).identifier).toBe("ideogram-4-6-dev-i2i:4K")
    expect(price("1K", large).adjustments.map((a) => [a.field, a.from, a.to])).toEqual([["resolution", "1K", "4K"]])
  })

  it("a source whose size is not known is held at 4K, the dearer case", () => {
    for (const asked of ["1K", "2K", "4K", undefined]) {
      expect(price(asked).identifier, String(asked)).toBe("ideogram-4-6-dev-i2i:4K")
    }
    expect(price("2K", { width: 0, height: 0 }).identifier).toBe("ideogram-4-6-dev-i2i:4K")
    expect(price("2K").adjustments[0]!.reason).toContain("could not be read")
  })

  it("a ratio it names is priced at the size asked, with or without a source", () => {
    const large = { width: 3000, height: 4000 }
    const n = resolveNormalizedImageGen({ provider: I2I, aspectRatio: "3:4", resolution: "2K", refCount: 1, sourceImage: large })
    expect(n.identifier).toBe("ideogram-4-6-dev-i2i:2K")
    expect(n.adjustments).toEqual([])
    expect(resolveNormalizedImageGen({ provider: I2I, resolution: "1K", refCount: 1 }).identifier).toBe("ideogram-4-6-dev-i2i:1K")
  })

  it("a workflow write or a menu snap, which prices nothing, keeps the size a node stores", () => {
    expect(normalizeModelInput(I2I, { aspectRatio: "auto", resolution: "2K" }).resolution).toBe("2K")
    expect(normalizeModelInput(I2I, { aspectRatio: "auto", resolution: "2K" }, { sourceImage: { width: 4000, height: 4000 } }).resolution).toBe("2K")
    expect(normalizeModelInput(I2I, { aspectRatio: "auto", resolution: "2K" }, { pricesRun: true }).resolution).toBe("4K")
  })

  it("an estimate reads the same rule", () => {
    expect(autoSourcePricedResolution(I2I, { aspectRatio: "auto", resolution: "2K" }, { width: 3000, height: 4000 })).toBe("4K")
    expect(autoSourcePricedResolution(I2I, { aspectRatio: "auto", resolution: "4K" }, { width: 800, height: 600 })).toBe("2K")
    expect(autoSourcePricedResolution(I2I, { aspectRatio: "auto" }, { width: 800, height: 600 })).toBe("2K")
    expect(autoSourcePricedResolution(I2I, { aspectRatio: "auto", resolution: "1K" }, undefined)).toBe("4K")
    expect(autoSourcePricedResolution(I2I, { aspectRatio: "16:9", resolution: "1K" }, undefined)).toBeUndefined()
    expect(autoSourcePricedResolution(T2I, { aspectRatio: "auto", resolution: "1K" }, undefined)).toBeUndefined()
  })

  it("no other model declares the rule, so no other price moves", () => {
    const declaring = Object.keys(MODEL_CATALOG).filter((id) => MODEL_CATALOG[id]!.autoRendersSourceSize !== undefined)
    expect(declaring).toEqual([I2I])
  })
})

describe("Ideogram 4.6 Dev's place in the shared lists", () => {
  it("joins the route vocabularies, the reference-image models and the seed models", () => {
    expect(IMAGE_GEN_PROVIDERS).toContain(T2I)
    expect(IMAGE_I2I_PROVIDERS).toContain(I2I)
    expect(IMAGE_GEN_PROVIDERS).not.toContain(I2I)
    expect(MODELS_WITH_REFERENCE_IMAGE_SUPPORT.has(T2I)).toBe(true)
    expect(MODELS_WITH_REFERENCE_IMAGE_SUPPORT.has(I2I)).toBe(true)
    expect(SEED_SUPPORT.has(T2I)).toBe(true)
    expect(SEED_SUPPORT.has(I2I)).toBe(true)
    expect(getMaxImagePromptChars(T2I)).toBe(5000)
    expect(getMaxImagePromptChars(I2I)).toBe(5000)
  })

  it("images swap text to image onto the edit, which takes the image it edits and 4 references", () => {
    expect(T2I_TO_I2I_VARIANT[T2I]).toBe(I2I)
    expect(imageReferenceLimit(T2I)).toBe(5)
    expect(imageReferenceLimit(I2I)).toBe(5)
    expect(requestImageLimit(T2I)).toBe(5)
    expect(requestImageLimit(I2I)).toBe(5)
  })

  it("a request over its 5 images is refused; a workflow run sends the first 5", () => {
    for (const id of [T2I, I2I]) {
      expect(refusesImagesOverLimitOn(id, "request")).toBe(true)
      expect(refusesImagesOverLimitOn(id, "workflow")).toBe(false)
      expect(refusesImagesOverLimit(id)).toBe(false)
    }
  })
})

describe("INVARIANT: an Ideogram 4.6 Dev credit check made before the source is read never prices under the run", () => {
  it("auto with no size known costs at least what any source makes it cost, on every path that reaches the edit", () => {
    const rows = Object.fromEntries(MODEL_CATALOG[I2I]!.pricing.map((r) => [r.identifier, r.credits]))
    const sources = [{ width: 640, height: 480 }, { width: 2048, height: 2048 }, { width: 2048, height: 2080 }, { width: 6000, height: 4000 }]
    for (const provider of [T2I, I2I]) {
      for (const resolution of [undefined, "1K", "2K", "4K"]) {
        for (const refCount of [1, 3]) {
          const base = { provider, resolution, refCount, swapToI2i: true, aspectRatio: "auto" }
          const check = resolveNormalizedImageGen(base).identifier
          expect(check).toBe("ideogram-4-6-dev-i2i:4K")
          for (const sourceImage of sources) {
            const debit = resolveNormalizedImageGen({ ...base, sourceImage }).identifier
            expect(rows[debit], `${provider} ${resolution} ${sourceImage.width}x${sourceImage.height}`).toBeLessThanOrEqual(rows[check]!)
          }
        }
      }
    }
  })
})

describe("an Ideogram 4.6 Dev edit on auto settles on the picture it made", () => {
  it("held at 4K, a picture at or below 2048 x 2048 pixels settles at the 2K row", () => {
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", { width: 1536, height: 2048 })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", { width: 2048, height: 2048 })).toBe("ideogram-4-6-dev-i2i:2K")
  })

  it("a picture above the line, one of unknown size, a hold below 4K and any other id keep the hold", () => {
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", { width: 2048, height: 2080 })).toBeUndefined()
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", undefined)).toBeUndefined()
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", { width: 0, height: 0 })).toBeUndefined()
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:2K", { width: 800, height: 600 })).toBeUndefined()
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i", { width: 800, height: 600 })).toBeUndefined()
    // Text to image has no auto: it renders the size asked, so nothing settles.
    expect(autoSizeSettledCreditId("ideogram-4-6-dev:4K", { width: 800, height: 600 })).toBeUndefined()
    expect(autoSizeSettledCreditId("flux-3-klein-i2i:4K", { width: 800, height: 600 })).toBeUndefined()
    expect(autoSizeSettledCreditId("constructor:4K", { width: 800, height: 600 })).toBeUndefined()
    expect(autoSizeSettledCreditId(undefined, { width: 800, height: 600 })).toBeUndefined()
  })

  it("the row settled on is never dearer than the hold", () => {
    const row = (id: string) => MODEL_CATALOG["ideogram-4-6-dev-i2i"]!.pricing.find((p) => p.identifier === id)!.credits
    expect(row("ideogram-4-6-dev-i2i:2K")).toBeLessThan(row("ideogram-4-6-dev-i2i:4K"))
  })
})

describe("Ideogram 4.6 Dev: a source whose sides are not multiples of 32 is priced on its sides rounded up", () => {
  // The provider may render such a picture at the next multiple of 32 a side,
  // which can pass the billing line: 2000 x 2090 is below it, 2016 x 2112 above.
  it("the billing line is read on the rounded size", () => {
    expect(2000 * 2090).toBeLessThan(IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS)
    expect(ideogram46DevIsLarge(2000, 2090)).toBe(true)
    expect(ideogram46DevIsLarge(2040, 2050)).toBe(true)
    expect(ideogram46DevIsLarge(2048, 2048)).toBe(false)
    expect(ideogram46DevIsLarge(2047, 2047)).toBe(false)
    expect(ideogram46DevIsLarge(1024, 768)).toBe(false)
  })

  it("the price and the settle follow it", () => {
    const priced = (width: number, height: number) => resolveNormalizedImageGen({ provider: "ideogram-4-6-dev-i2i", aspectRatio: "auto", resolution: "2K", refCount: 1, swapToI2i: false, sourceImage: { width, height } }).identifier
    expect(priced(2000, 2090)).toBe("ideogram-4-6-dev-i2i:4K")
    expect(priced(2048, 2048)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", { width: 2016, height: 2112 })).toBeUndefined()
    expect(autoSizeSettledCreditId("ideogram-4-6-dev-i2i:4K", { width: 2048, height: 2048 })).toBe("ideogram-4-6-dev-i2i:2K")
  })
})
