import { describe, it, expect } from "vitest"
import {
  MODEL_CATALOG,
  autoAspectNeedsSourceImage,
  isAutoAspectToken,
  nearestCatalogAspectRatio,
  normalizeModelInput,
  resolutionsAtAspectRatio,
} from "../model-catalog.js"
import { imageGenAutoAspectNeedsSourceImage, resolveNormalizedImageGen } from "../credit-identifiers.js"
import { IMAGE_ASPECT_RATIO_VALUES } from "../model-constants.js"
import { normalizeNodeModelParams } from "../normalize-node-params.js"

/**
 * GPT Image 2's edit lists "auto", but its own auto does not keep every photo's
 * shape: a phone screenshot (about 9:19.5) came back 3:4. So "auto" with a
 * photo is resolved from the photo, among the provider's fifteen ratios
 * (`autoAspectRatios`), to the nearest one that renders at the size asked: the
 * size, and so the price, never moves. The menus keep their six ratios.
 */
const EDIT = "gpt-image-2-i2i"
const entry = MODEL_CATALOG[EDIT]!

/** A phone screenshot: about 9:19.5. */
const PHONE = { width: 512, height: 1112 }
const SIZES = [undefined, "1K", "2K", "4K"] as const

const autoOn = (sourceImage: { width: number; height: number } | undefined, resolution?: string) =>
  normalizeModelInput(EDIT, { aspectRatio: "auto", resolution }, sourceImage ? { sourceImage } : {})

describe("GPT Image 2's edit — the catalog", () => {
  it("keeps the six ratios every menu offers, 'auto' first", () => {
    expect(entry.aspectRatios).toEqual(["auto", "1:1", "16:9", "9:16", "4:3", "3:4"])
    expect(entry.resolutions).toEqual(["1K", "2K", "4K"])
    expect(entry.resolutionsByAspectRatio).toBeUndefined()
  })

  it("resolves 'auto' from the photo, among the provider's fifteen ratios and the sizes each renders at", () => {
    expect(entry.autoAspectFromSourceImage).toBe(true)
    // docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md: 2K renders none of
    // 5:4, 4:5, 3:1, 1:3 and 9:21; 4K none of 3:1, 1:3 and 9:21.
    expect(entry.autoAspectRatios).toEqual({
      "1:1": ["1K", "2K", "4K"],
      "3:2": ["1K", "2K", "4K"],
      "2:3": ["1K", "2K", "4K"],
      "4:3": ["1K", "2K", "4K"],
      "3:4": ["1K", "2K", "4K"],
      "5:4": ["1K", "4K"],
      "4:5": ["1K", "4K"],
      "16:9": ["1K", "2K", "4K"],
      "9:16": ["1K", "2K", "4K"],
      "2:1": ["1K", "2K", "4K"],
      "1:2": ["1K", "2K", "4K"],
      "3:1": ["1K"],
      "1:3": ["1K"],
      "21:9": ["1K", "2K", "4K"],
      "9:21": ["1K"],
    })
    // In the provider's own order.
    expect(Object.keys(entry.autoAspectRatios!)).toEqual([
      "1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21",
    ])
  })

  it("leaves GPT Image 2's text to image as it was (no photo to resolve from)", () => {
    const t2i = MODEL_CATALOG["gpt-image-2"]!
    expect(t2i.aspectRatios).toEqual(entry.aspectRatios)
    expect(t2i.autoAspectFromSourceImage).toBeUndefined()
    expect(t2i.autoAspectRatios).toBeUndefined()
    expect(autoAspectNeedsSourceImage("gpt-image-2", "auto")).toBe(false)
  })

  it("asks for the photo's size for 'auto' only", () => {
    expect(autoAspectNeedsSourceImage(EDIT, "auto")).toBe(true)
    expect(autoAspectNeedsSourceImage(EDIT, " AUTO ")).toBe(true)
    for (const ratio of ["1:1", "16:9", "9:16", "4:3", "3:4"]) expect(autoAspectNeedsSourceImage(EDIT, ratio), ratio).toBe(false)
    expect(autoAspectNeedsSourceImage(EDIT, undefined)).toBe(false)
  })
})

describe("GPT Image 2's edit — what 'auto' with a photo is sent as", () => {
  it("a phone screenshot is 9:21 at 1K (and with no size named, which is 1K), the nearest of the fifteen", () => {
    // Computed, not assumed: 9:21 is nearest the screenshot of every documented ratio.
    expect(nearestCatalogAspectRatio(PHONE.width, PHONE.height, Object.keys(entry.autoAspectRatios!))).toBe("9:21")
    for (const resolution of [undefined, "1K"]) {
      const out = autoOn(PHONE, resolution)
      expect(out.aspectRatio, String(resolution)).toBe("9:21")
      expect(out.resolution).toBe(resolution)
      expect(out.adjustments).toEqual([
        expect.objectContaining({ field: "aspectRatio", from: "auto", to: "9:21" }),
      ])
      expect(out.adjustments[0]!.reason).toContain(`own "auto" does not keep the photo's shape`)
    }
  })

  it("a phone screenshot is 1:2 at 2K and at 4K, where 9:21 does not render, and the size is kept", () => {
    // Computed: the nearest of the ratios that render at each size.
    for (const resolution of ["2K", "4K"]) {
      const rendering = Object.entries(entry.autoAspectRatios!).filter(([, sizes]) => sizes.includes(resolution)).map(([ratio]) => ratio)
      expect(rendering).not.toContain("9:21")
      expect(nearestCatalogAspectRatio(PHONE.width, PHONE.height, rendering), resolution).toBe("1:2")
      const out = autoOn(PHONE, resolution)
      expect(out.aspectRatio, resolution).toBe("1:2")
      expect(out.resolution, resolution).toBe(resolution)
      expect(out.adjustments).toHaveLength(1)
      expect(out.adjustments[0]).toMatchObject({ field: "aspectRatio", from: "auto", to: "1:2" })
      // It says a nearer ratio was passed over for the size.
      expect(out.adjustments[0]!.reason).toContain(`renders at ${resolution}`)
    }
  })

  it.each([
    ["3:4", { width: 768, height: 1024 }],
    ["1:1", { width: 1000, height: 1000 }],
    ["16:9", { width: 1920, height: 1080 }],
  ] as const)("a %s photo is sent at its own ratio at every size", (ratio, sourceImage) => {
    for (const resolution of SIZES) {
      const out = autoOn(sourceImage, resolution)
      expect(out.aspectRatio, String(resolution)).toBe(ratio)
      expect(out.resolution).toBe(resolution)
    }
  })

  it("with no photo, or one whose size cannot be read, sends the model's own 'auto', as before", () => {
    for (const resolution of SIZES) {
      for (const sourceImage of [undefined, { width: 0, height: 0 }, { width: Number.NaN, height: 900 }]) {
        const out = autoOn(sourceImage, resolution)
        expect(out.aspectRatio).toBe("auto")
        expect(out.resolution).toBe(resolution)
        expect(out.adjustments).toEqual([])
      }
    }
  })

  it("never second-guesses a ratio the request names", () => {
    expect(normalizeModelInput(EDIT, { aspectRatio: "16:9" }, { sourceImage: PHONE }).aspectRatio).toBe("16:9")
    // A ratio named in a request is still held to the six the menus offer:
    // the fifteen are only what "auto" may resolve to.
    const named = normalizeModelInput(EDIT, { aspectRatio: "9:21" }, { sourceImage: PHONE })
    expect(named).toEqual(normalizeModelInput(EDIT, { aspectRatio: "9:21" }))
    expect(named.aspectRatio).toBe("auto")
  })

  it("INVARIANT: the photo never moves the size or the price, and the ratio sent renders at that size", () => {
    const sources = [
      PHONE, { width: 400, height: 3200 }, { width: 3200, height: 400 }, { width: 1000, height: 1250 },
      { width: 1250, height: 1000 }, { width: 2390, height: 1000 }, { width: 1000, height: 2390 },
      { width: 1024, height: 2048 }, { width: 1536, height: 512 }, { width: 768, height: 1024 },
    ]
    const vocabulary = new Set<string>(IMAGE_ASPECT_RATIO_VALUES)
    const failures: string[] = []
    for (const resolution of SIZES) {
      for (const refCount of [1, 4, 16]) {
        const base = { provider: EDIT, aspectRatio: "auto", resolution, refCount, swapToI2i: false }
        const unmeasured = resolveNormalizedImageGen(base)
        for (const sourceImage of sources) {
          const at = `${sourceImage.width}x${sourceImage.height} r=${resolution} refs=${refCount}`
          const measured = resolveNormalizedImageGen({ ...base, sourceImage })
          if (measured.identifier !== unmeasured.identifier) failures.push(`${at}: priced ${measured.identifier}, not ${unmeasured.identifier}`)
          if (measured.resolution !== unmeasured.resolution) failures.push(`${at}: size ${measured.resolution}`)
          if (measured.adjustments.some((a) => a.field === "resolution")) failures.push(`${at}: the size was moved`)
          const ratio = measured.aspectRatio
          if (ratio === undefined || isAutoAspectToken(ratio) || !vocabulary.has(ratio)) failures.push(`${at}: sent ${ratio}`)
          else if (!entry.autoAspectRatios![ratio]!.includes(resolution ?? "1K")) failures.push(`${at}: ${ratio} does not render at ${resolution ?? "1K"}`)
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe("GPT Image 2's edit — Generate Image with a reference", () => {
  it("resolves 'auto' from the photo once a reference moves the run onto the edit, at the price of the same run without it", () => {
    for (const resolution of SIZES) {
      const base = { provider: "gpt-image-2", aspectRatio: "auto", resolution, refCount: 1, swapToI2i: true }
      const measured = resolveNormalizedImageGen({ ...base, sourceImage: PHONE })
      const unmeasured = resolveNormalizedImageGen(base)
      expect(measured.modelId).toBe(EDIT)
      expect(measured.aspectRatio, String(resolution)).toBe(resolution === "2K" || resolution === "4K" ? "1:2" : "9:21")
      expect(measured.resolution).toBe(resolution)
      expect(measured.identifier).toBe(unmeasured.identifier)
      expect(unmeasured.aspectRatio).toBe("auto")
      // The same price as the edit itself, and as a run naming the ratio it was sent.
      expect(measured.identifier).toBe(resolveNormalizedImageGen({ ...base, provider: EDIT, swapToI2i: false }).identifier)
      expect(measured.identifier).toBe(resolveNormalizedImageGen({ ...base, aspectRatio: "9:16" }).identifier)
    }
    expect(resolveNormalizedImageGen({ provider: "gpt-image-2", aspectRatio: "auto", refCount: 1, swapToI2i: true }).identifier).toBe("gpt-image-2-i2i")
    expect(resolveNormalizedImageGen({ provider: "gpt-image-2", aspectRatio: "auto", resolution: "2K", refCount: 1, swapToI2i: true, sourceImage: PHONE }).identifier).toBe("gpt-image-2-i2i:2K")
    expect(resolveNormalizedImageGen({ provider: "gpt-image-2", aspectRatio: "auto", resolution: "4K", refCount: 1, swapToI2i: true, sourceImage: PHONE }).identifier).toBe("gpt-image-2-i2i:4K")
  })

  it("asks for the photo only when a reference is attached; with none the text to image keeps its own 'auto'", () => {
    expect(imageGenAutoAspectNeedsSourceImage({ provider: "gpt-image-2", aspectRatio: "auto", refCount: 1 })).toBe(true)
    expect(imageGenAutoAspectNeedsSourceImage({ provider: "gpt-image-2", aspectRatio: "auto", refCount: 0 })).toBe(false)
    const noRef = resolveNormalizedImageGen({ provider: "gpt-image-2", aspectRatio: "auto", resolution: "2K", refCount: 0, swapToI2i: true })
    expect(noRef.modelId).toBe("gpt-image-2")
    expect(noRef.aspectRatio).toBe("auto")
  })

  it("a node keeps 'auto' for the run to resolve, on the edit and on Generate Image", () => {
    for (const [type, provider] of [["modify-image", EDIT], ["image-to-image", EDIT], ["generate-image", "gpt-image-2"]] as const) {
      const input = [{ id: "n", type, data: { provider, aspectRatio: "auto", resolution: "2K" } }]
      const { nodes, adjustments } = normalizeNodeModelParams(input)
      expect(adjustments, type).toEqual([])
      expect(nodes[0], type).toBe(input[0])
    }
  })
})

/**
 * Every model that declares ratios of its own for "auto". A ratio the menus
 * also offer must render the same sizes in both places, or the size a menu
 * shows and the size "auto" picks among would disagree; and every ratio must
 * be one the routes accept, or the route would keep the caller's "auto".
 */
describe("INVARIANT: ratios for 'auto' (`autoAspectRatios`)", () => {
  const declaring = Object.entries(MODEL_CATALOG).filter(([, m]) => m.autoAspectRatios !== undefined)

  it("is declared on GPT Image 2's edit only", () => {
    expect(declaring.map(([id]) => id)).toEqual([EDIT])
  })

  it("is read only where 'auto' is resolved from the photo, and covers every ratio the menus offer, with the sizes they render", () => {
    const vocabulary = new Set<string>(IMAGE_ASPECT_RATIO_VALUES)
    const failures: string[] = []
    for (const [id, m] of declaring) {
      if (m.kind !== "image") failures.push(`${id}: not an image model`)
      if (!autoAspectNeedsSourceImage(id, "auto")) failures.push(`${id}: its "auto" is not resolved from the photo`)
      const map = m.autoAspectRatios!
      for (const ratio of m.aspectRatios ?? []) {
        if (isAutoAspectToken(ratio)) continue
        if (!Object.hasOwn(map, ratio)) failures.push(`${id}: ${ratio} is offered but missing`)
        else if (JSON.stringify(map[ratio]) !== JSON.stringify(resolutionsAtAspectRatio(id, ratio))) failures.push(`${id}: ${ratio} renders other sizes than its menu says`)
      }
      for (const [ratio, sizes] of Object.entries(map)) {
        if (!vocabulary.has(ratio)) failures.push(`${id}: ${ratio} is not in the routes' vocabulary`)
        if (sizes.length === 0) failures.push(`${id}: ${ratio} renders no size`)
        for (const size of sizes) if (!m.resolutions?.includes(size)) failures.push(`${id}: ${ratio} names ${size}, not one of its sizes`)
      }
      // Every size has a ratio for every shape of photo to land on.
      for (const size of m.resolutions ?? []) {
        if (!Object.values(map).some((sizes) => sizes.includes(size))) failures.push(`${id}: no ratio renders ${size}`)
      }
      // A masked edit that follows its photo picks its ratio from the listed
      // ratios and its size after it, so the map would not be read there.
      if (m.maskEditMatchesSource) failures.push(`${id}: a masked edit picks its ratio from the listed ratios`)
    }
    expect(failures).toEqual([])
  })
})
