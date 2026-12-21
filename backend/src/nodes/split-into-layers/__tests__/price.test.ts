import { describe, it, expect } from "vitest"
import {
  LAYER_SPLIT_NB3_HOLD_IMAGES,
  layerSplitCreditIds,
  layerSplitNb3CreditIds,
  layerSplitNb3ImagesHeld,
  layerSplitNb3NumLayers,
  layerSplitNb3Problem,
  layerSplitRunImagesDelivered,
  layerSplitRunImagesHeld,
  layerSplitRunSettings,
  layerSplitSettledCreditId,
} from "@nodaro/render-rules"
import { price } from "../price.ee.js"

/**
 * Split into Layers' rows: a run holds the row for the most images it may
 * return and settles on the row for the images it returned. Each row is the
 * KIE bill (1.44 for the input, 3.6 per image at 1K/1.5K, 6.3 at 2K/auto)
 * converted at 2.5 base credits per KIE credit, summed in hundredths and
 * rounded once.
 */
const KIE_HUNDREDTHS = { input: 144, perImage: { "1k": 360, "2k": 630 } } as const
const base = (tier: "1k" | "2k", images: number) => Math.ceil(((KIE_HUNDREDTHS.input + KIE_HUNDREDTHS.perImage[tier] * images) * 25) / 1000)
/** Today's markup (10%), applied once, rounded up. */
const charged = (b: number) => Math.ceil((b * 110) / 100)

describe("split-into-layers price", () => {
  it("one row per tier and image count (1–100), each the formula, plus the bare row at the default hold", () => {
    const ids = layerSplitCreditIds("split-into-layers")
    expect(ids).toHaveLength(200)
    expect(Object.keys(price.staticCosts).sort()).toEqual(["split-into-layers", ...ids, ...layerSplitNb3CreditIds()].sort())
    for (const tier of ["1k", "2k"] as const) {
      for (let k = 1; k <= 100; k++) expect(price.staticCosts[`split-into-layers:${tier}:${k}` as keyof typeof price.staticCosts], `${tier}:${k}`).toBe(base(tier, k))
    }
    expect(price.staticCosts["split-into-layers"]).toBe(price.staticCosts["split-into-layers:1k:10"])
  })

  it("the worked examples: base and charged at today's 10%", () => {
    const row = (id: string) => price.staticCosts[id as keyof typeof price.staticCosts]
    // The default hold: 9 layers at 1K (10 images).
    expect(row("split-into-layers:1k:10")).toBe(94)
    expect(charged(94)).toBe(104)
    // 3 layers returned (4 images) at 1K, then at 2K / auto.
    expect([row("split-into-layers:1k:4"), charged(row("split-into-layers:1k:4"))]).toEqual([40, 44])
    expect([row("split-into-layers:2k:4"), charged(row("split-into-layers:2k:4"))]).toEqual([67, 74])
    // Max layers 5 at 1K holds 6 images.
    expect([row("split-into-layers:1k:6"), charged(row("split-into-layers:1k:6"))]).toEqual([58, 64])
    // A base-only run.
    expect(row("split-into-layers:1k:1")).toBe(13)
    expect(row("split-into-layers:2k:1")).toBe(20)
    // The extremes.
    expect(row("split-into-layers:1k:100")).toBe(904)
    expect(row("split-into-layers:2k:100")).toBe(1579)
  })

  it("the row a run holds follows its settings: the size's tier at Max layers + 1", () => {
    const id = price.creditId!
    expect(id({})).toBe("split-into-layers:1k:10")
    expect(id({ size: "1.5K", maxLayers: 5 })).toBe("split-into-layers:1k:6")
    expect(id({ size: "2K", maxLayers: 3 })).toBe("split-into-layers:2k:4")
    expect(id({ size: "auto", maxLayers: 99 })).toBe("split-into-layers:2k:100")
    // Out of range or junk settles to the bounds and the defaults.
    expect(id({ size: "4K", maxLayers: 500 })).toBe("split-into-layers:1k:100")
    expect(id({ maxLayers: 0 })).toBe("split-into-layers:1k:2")
    expect(id({ maxLayers: "7" })).toBe("split-into-layers:1k:8")
  })
})

describe("split-into-layers price — Nano Banana 3 (per image returned)", () => {
  const row = (id: string) => price.staticCosts[id as keyof typeof price.staticCosts]
  /** The one-image rows (placeholder prices: Nano Banana 3's own image prices). */
  const PER_IMAGE = { "1K": 20, "2K": 22, "4K": 31, "8K": 61 } as const

  it("one row per resolution and image count (1–10): N times the one-image row", () => {
    const ids = layerSplitNb3CreditIds()
    expect(ids).toHaveLength(40)
    for (const [res, per] of Object.entries(PER_IMAGE)) {
      expect(row(`nano-banana-3-layers:${res}`)).toBe(per)
      for (let n = 2; n <= LAYER_SPLIT_NB3_HOLD_IMAGES; n++) expect(row(`nano-banana-3-layers:${res}:x${n}`), `${res}:x${n}`).toBe(per * n)
    }
  })

  it("a run holds 10 images at its resolution, whatever Max layers or size it carries", () => {
    const id = price.creditId!
    expect(LAYER_SPLIT_NB3_HOLD_IMAGES).toBe(10)
    expect(id({ provider: "nano-banana-3" })).toBe("nano-banana-3-layers:1K:x10")
    expect(id({ provider: "nano-banana-3", resolution: "8K", maxLayers: 2, size: "2K" })).toBe("nano-banana-3-layers:8K:x10")
    expect(row(id({ provider: "nano-banana-3", resolution: "2K" }))).toBe(220)
    // An unknown model is Seedream's default.
    expect(id({ provider: "something-else" })).toBe("split-into-layers:1k:10")
  })

  it("settles on the images stored: fewer than the hold, at it, above it (capped) and the background alone", () => {
    const settled = (images: number) => layerSplitSettledCreditId("split-into-layers", { provider: "nano-banana-3", resolution: "4K" }, images)
    expect(settled(4)).toBe("nano-banana-3-layers:4K:x4")
    expect(row(settled(4))).toBe(124)
    expect(settled(10)).toBe("nano-banana-3-layers:4K:x10")
    expect(settled(15)).toBe("nano-banana-3-layers:4K:x10")
    expect(settled(1)).toBe("nano-banana-3-layers:4K")
    expect(row(settled(1))).toBe(31)
    // Seedream's settle never moves above its own hold either.
    expect(layerSplitSettledCreditId("split-into-layers", { maxLayers: 3 }, 9)).toBe("split-into-layers:1k:4")
  })
})

describe("split-into-layers price — Nano Banana 3's layer count and layer descriptions (decided 2026-12-19)", () => {
  const id = (data: Record<string, unknown>) => price.creditId!({ provider: "nano-banana-3", ...data })
  const row = (key: string) => price.staticCosts[key as keyof typeof price.staticCosts]

  it("a layer count holds that many images, the background included", () => {
    expect(id({ numLayers: 3 })).toBe("nano-banana-3-layers:1K:x3")
    expect(id({ numLayers: 6, resolution: "4K" })).toBe("nano-banana-3-layers:4K:x6")
    // Every row a count names is priced.
    for (let n = 3; n <= 6; n++) expect(row(id({ numLayers: n, resolution: "2K" }))).toBe(22 * n)
  })

  it("layer descriptions with Layers on auto hold one image per description", () => {
    expect(id({ numLayers: "auto", layerPrompts: ["bg", "a", "b", "c", "d"] })).toBe("nano-banana-3-layers:1K:x5")
    expect(id({ layerPrompts: ["bg", "a", "b"], resolution: "8K" })).toBe("nano-banana-3-layers:8K:x3")
  })

  it("auto with no descriptions (or an empty list) holds 10 images, as before", () => {
    expect(id({ numLayers: "auto" })).toBe("nano-banana-3-layers:1K:x10")
    expect(id({ layerPrompts: [] })).toBe("nano-banana-3-layers:1K:x10")
    expect(id({ aspectRatio: "16:9" })).toBe("nano-banana-3-layers:1K:x10")
  })

  it("the hold, the images held and the settle read the same count, from the node's data or from the run's own settings", () => {
    const data = { provider: "nano-banana-3", resolution: "2K", layerPrompts: ["bg", "a", "b", "c"] }
    const run = layerSplitRunSettings(data)
    expect(run).toEqual({ provider: "nano-banana-3", resolution: "2K", numLayers: 4, layerPrompts: ["bg", "a", "b", "c"] })
    expect(layerSplitRunImagesHeld(data)).toBe(4)
    expect(layerSplitRunImagesHeld(run)).toBe(4)
    expect(price.creditId!(run)).toBe("nano-banana-3-layers:2K:x4")
    // Settles on the images stored, never above the count asked for.
    expect(layerSplitSettledCreditId("split-into-layers", run, 3)).toBe("nano-banana-3-layers:2K:x3")
    expect(layerSplitSettledCreditId("split-into-layers", run, 7)).toBe("nano-banana-3-layers:2K:x4")
    expect(layerSplitSettledCreditId("split-into-layers", { provider: "nano-banana-3", numLayers: 5 }, 9)).toBe("nano-banana-3-layers:1K:x5")
  })

  it("the most images a run delivers: what it was held for, except when Nano Banana 3 decides the count (every image, charged at most 10)", () => {
    expect(layerSplitRunImagesDelivered({ maxLayers: 5 })).toBe(6)
    expect(layerSplitRunImagesDelivered({ provider: "nano-banana-3", numLayers: 4 })).toBe(4)
    expect(layerSplitRunImagesDelivered({ provider: "nano-banana-3", layerPrompts: ["bg", "a", "b"] })).toBe(3)
    expect(layerSplitRunImagesDelivered({ provider: "nano-banana-3", numLayers: "auto", layerPrompts: ["bg", "a", "b", "c", "d"] })).toBe(5)
    expect(layerSplitRunImagesDelivered({ provider: "nano-banana-3" })).toBe(100)
    expect(layerSplitRunImagesDelivered({ provider: "nano-banana-3", numLayers: "auto", layerPrompts: [] })).toBe(100)
    expect(layerSplitRunImagesHeld({ provider: "nano-banana-3" })).toBe(10)
  })

  it("a layer count is a whole number from 3 to 6 (a fraction rounds down, out of range moves to the nearer end), else auto", () => {
    expect([2, 3, 4.9, 6, 7, "5", "auto", "", undefined, null, "many"].map(layerSplitNb3NumLayers)).toEqual([3, 3, 4, 6, 6, 5, "auto", "auto", "auto", "auto", "auto"])
    expect(layerSplitNb3ImagesHeld({ numLayers: 99 })).toBe(6)
  })

  it("an aspect ratio saved on a node or sent by a caller never changes the price", () => {
    expect(id({ aspectRatio: "1:8", numLayers: 3 })).toBe(id({ numLayers: 3 }))
    expect(id({ aspectRatio: "16:9", resolution: "4K" })).toBe(id({ resolution: "4K" }))
  })

  it("the run's settings send each control only when set: nothing set sends what it always did", () => {
    expect(layerSplitRunSettings({ provider: "nano-banana-3", numLayers: "auto", layerPrompts: [] })).toEqual({ provider: "nano-banana-3", resolution: "1K" })
    expect(layerSplitRunSettings({ provider: "nano-banana-3", numLayers: 3 })).toEqual({ provider: "nano-banana-3", resolution: "1K", numLayers: 3 })
    // An aspect ratio is never sent (decided 2026-12-21: with one, the model returned the background alone).
    expect(layerSplitRunSettings({ provider: "nano-banana-3", aspectRatio: "4:5", numLayers: 3 })).toEqual({ provider: "nano-banana-3", resolution: "1K", numLayers: 3 })
    expect(layerSplitRunSettings({ provider: "nano-banana-3", aspectRatio: "16:9" })).toEqual({ provider: "nano-banana-3", resolution: "1K" })
    // Seedream never carries them.
    expect(layerSplitRunSettings({ maxLayers: 4, aspectRatio: "4:5", numLayers: 3, layerPrompts: ["a", "b", "c"] })).toEqual({ maxLayers: 4, size: "1K" })
  })

  it("the refusals: 3 to 6 descriptions, none blank or over 500 characters, and a count that is auto or theirs", () => {
    const nb3 = (data: Record<string, unknown>) => layerSplitNb3Problem({ provider: "nano-banana-3", ...data })
    expect(nb3({})).toBeNull()
    expect(nb3({ layerPrompts: [] })).toBeNull()
    expect(nb3({ layerPrompts: ["bg", "a", "b"], numLayers: 3 })).toBeNull()
    expect(nb3({ layerPrompts: ["bg", "a", "x".repeat(500)] })).toBeNull()
    expect(nb3({ layerPrompts: ["bg", "a"] })).toEqual({ code: "prompt-count", count: 2 })
    expect(nb3({ layerPrompts: ["1", "2", "3", "4", "5", "6", "7"] })).toEqual({ code: "prompt-count", count: 7 })
    expect(nb3({ layerPrompts: ["bg", " ", "b"] })).toEqual({ code: "prompt-blank", index: 1 })
    expect(nb3({ layerPrompts: ["bg", "a", "x".repeat(501)] })).toEqual({ code: "prompt-too-long", index: 2 })
    expect(nb3({ layerPrompts: ["bg", "a", "b"], numLayers: 6 })).toEqual({ code: "count-mismatch", numLayers: 6, count: 3 })
    // A Seedream run carries none of them, so has none of their problems.
    expect(layerSplitNb3Problem({ layerPrompts: ["bg"] })).toBeNull()
  })
})
