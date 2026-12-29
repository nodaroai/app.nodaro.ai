// @test-units-by-name looks up only the ideogram-4-6-dev credit rows it names
import { describe, expect, it } from "vitest"
import { buildCreditModelIdentifier, resolveNormalizedImageGen } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../credits.js"
import { ideogram46DevBaseCredits, ideogram46DevStaticCosts } from "../ideogram-4-6-dev-pricing.js"
import { statedPrices } from "../stated-prices.js"
import { imageCreditIdentifierFor } from "../../../routes/generate-image-credit-id.js"
import { resolveImageToImageCreditIdentifier } from "../../../routes/image-to-image-credit-id.js"
import {
  plainEntityCheckIdentifier,
  plainEntityCreditIdentifier,
  resolveEntityImageCreditIdentifier,
  workflowEntityCreditIdentifier,
} from "../../../lib/entity-credit-identifier.js"
import { IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS, KIE_IMAGE_MODELS } from "../../../providers/kie/models.js"
import { kieImageCostUsd } from "../../../providers/kie/image-cost.js"
import { kieImageModelSent } from "../../../providers/kie/image-edit-sibling.js"

const T2I = "ideogram-4-6-dev"
const I2I = "ideogram-4-6-dev-i2i"
const SIZES = ["1K", "2K", "4K"] as const
/** Base credits by size (decided 2026-12-27), and what a run is charged at the hosted settings. */
const BASE = { "1K": 13, "2K": 13, "4K": 25 } as const
const CHARGED = { "1K": 15, "2K": 15, "4K": 28 } as const
const SRC = "https://cdn.example.com/src.png"
const REF = (n: number) => `https://cdn.example.com/ref-${n}.png`
const refs = (n: number) => Array.from({ length: n }, (_, i) => REF(i + 1))
const SMALL = { width: 1536, height: 2048 }
const LARGE = { width: 3000, height: 4000 }

describe("Ideogram 4.6 Dev base credits", () => {
  it("one base price per size, from what the provider bills for it", () => {
    expect(IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS).toEqual({ "1K": 500, "2K": 500, "4K": 1000 })
    for (const size of SIZES) expect(ideogram46DevBaseCredits(size), size).toBe(BASE[size])
  })

  it("has the two bare ids and one row per size on each id, nothing else", () => {
    expect(ideogram46DevStaticCosts()).toEqual({
      "ideogram-4-6-dev": 13,
      "ideogram-4-6-dev-i2i": 13,
      "ideogram-4-6-dev:1K": 13,
      "ideogram-4-6-dev:2K": 13,
      "ideogram-4-6-dev:4K": 25,
      "ideogram-4-6-dev-i2i:1K": 13,
      "ideogram-4-6-dev-i2i:2K": 13,
      "ideogram-4-6-dev-i2i:4K": 25,
    })
  })

  it("every row is in the credit table at its base price, and is the catalog's row", () => {
    for (const [id, credits] of Object.entries(ideogram46DevStaticCosts())) expect(STATIC_CREDIT_COSTS[id], id).toBe(credits)
    for (const id of [T2I, I2I]) {
      for (const row of MODEL_CATALOG[id]!.pricing) expect(STATIC_CREDIT_COSTS[row.identifier], row.identifier).toBe(row.credits)
    }
  })

  it("is charged 15 at 1K and 2K and 28 at 4K, the same on both ids", () => {
    for (const size of SIZES) {
      expect(statedPrices().credits(`ideogram-4-6-dev:${size}`), size).toBe(CHARGED[size])
      expect(statedPrices().credits(`ideogram-4-6-dev-i2i:${size}`), size).toBe(CHARGED[size])
    }
    expect(statedPrices().credits(T2I)).toBe(15)
    expect(statedPrices().credits(I2I)).toBe(15)
  })

  it("every id a run can be priced on has a row, at any image count", () => {
    for (const size of [...SIZES, undefined, "1.5K", "2 MP"]) {
      for (let n = 0; n <= 20; n++) {
        for (const id of [T2I, I2I]) {
          const credit = buildCreditModelIdentifier(id, undefined, size, undefined, undefined, n)
          expect(STATIC_CREDIT_COSTS[credit], `${id} ${size} ${n}`).toBeGreaterThan(0)
        }
      }
    }
  })

  it("no existing row moved: the other Ideogram models keep their prices", () => {
    expect(STATIC_CREDIT_COSTS["ideogram-v3"]).toBe(18)
    expect(STATIC_CREDIT_COSTS["ideogram-edit"]).toBe(45)
    expect(STATIC_CREDIT_COSTS["flux-3-klein:2K"]).toBe(7)
  })

  it("the job's provider cost is the provider's price for the size billed, whatever the images", () => {
    for (const size of SIZES) {
      const usd = (IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS[size] / 100) * 0.005
      expect(kieImageCostUsd(T2I, KIE_IMAGE_MODELS[T2I]!, size), size).toBeCloseTo(usd, 10)
      expect(kieImageCostUsd(I2I, KIE_IMAGE_MODELS[I2I]!, size, 5), size).toBeCloseTo(usd, 10)
    }
    expect(kieImageCostUsd(T2I, KIE_IMAGE_MODELS[T2I]!, undefined)).toBeCloseTo(0.025, 10)
  })
})

describe("Ideogram 4.6 Dev: every reserving path sees the size, on both ids", () => {
  const check = (body: Record<string, unknown>) => imageCreditIdentifierFor(body, undefined, undefined)
  const charged = (id: string) => statedPrices().credits(id)

  it.each(SIZES)("at %s: the route check, the image-to-image check, the workflow and the editor estimate charge the same", (size) => {
    const atSize = { resolution: size, aspectRatio: "3:4" }
    const fromPrompt = check({ provider: T2I, prompt: "x", ...atSize })
    const withRefs = check({ provider: T2I, prompt: "x", ...atSize, referenceImageUrls: refs(3) })
    expect(fromPrompt).toBe(`ideogram-4-6-dev:${size}`)
    expect(withRefs).toBe(`ideogram-4-6-dev-i2i:${size}`)
    expect(resolveNormalizedImageGen({ provider: T2I, ...atSize, refCount: 0, swapToI2i: true }).identifier).toBe(fromPrompt)
    expect(resolveNormalizedImageGen({ provider: T2I, ...atSize, refCount: 3, swapToI2i: true }).identifier).toBe(withRefs)
    const edit = resolveImageToImageCreditIdentifier({ body: { provider: I2I, imageUrl: SRC, referenceImageUrls: refs(2), ...atSize } } as never)
    expect(edit).toBe(`ideogram-4-6-dev-i2i:${size}`)
    const genEstimate = getNodeModelIdentifier({ id: "a", type: "generate-image", data: { provider: T2I, ...atSize } } as never, {})
    const genEstimateRefs = getNodeModelIdentifier({ id: "a", type: "generate-image", data: { provider: T2I, ...atSize, referenceImageUrls: [REF(1)] } } as never, { imageRefsWired: 3 })
    const editEstimate = getNodeModelIdentifier({ id: "b", type: "image-to-image", data: { provider: I2I, ...atSize } } as never, { imageRefsWired: 4 })
    expect(genEstimate).toBe(fromPrompt)
    expect(genEstimateRefs).toBe(withRefs)
    expect(editEstimate).toBe(edit)
    for (const id of [fromPrompt, withRefs, edit]) expect(charged(id), id).toBe(CHARGED[size])
  })

  it("a request naming no size is priced at 2K everywhere", () => {
    expect(check({ provider: T2I, prompt: "x" })).toBe("ideogram-4-6-dev:2K")
    expect(check({ provider: T2I, prompt: "x", aspectRatio: "1:1", baseImageUrl: SRC })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(resolveImageToImageCreditIdentifier({ body: { provider: I2I, imageUrl: SRC, aspectRatio: "1:1" } } as never)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(getNodeModelIdentifier({ id: "a", type: "generate-image", data: { provider: T2I } } as never, {})).toBe("ideogram-4-6-dev:2K")
  })

  it("a size the model does not list is snapped to 2K before the check prices it", () => {
    expect(check({ provider: T2I, prompt: "x", resolution: "1.5K" })).toBe("ideogram-4-6-dev:2K")
    expect(check({ provider: T2I, prompt: "x", resolution: "2 MP" })).toBe("ideogram-4-6-dev:2K")
  })

  it("the entity routes price what they send: no size, so 2K, on the edit id when a source goes", () => {
    expect(plainEntityCreditIdentifier(T2I, 0)).toBe("ideogram-4-6-dev:2K")
    expect(plainEntityCreditIdentifier(T2I, 2)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(plainEntityCheckIdentifier({ provider: T2I, sourceImageUrl: SRC }, "nano-banana")).toBe("ideogram-4-6-dev-i2i:2K")
    expect(plainEntityCheckIdentifier({ provider: T2I }, "nano-banana")).toBe("ideogram-4-6-dev:2K")
    for (const size of SIZES) {
      expect(resolveEntityImageCreditIdentifier({ provider: T2I, resolution: size })).toBe(`ideogram-4-6-dev:${size}`)
      expect(resolveEntityImageCreditIdentifier({ provider: T2I, resolution: size, sourceImageUrl: SRC })).toBe(`ideogram-4-6-dev-i2i:${size}`)
    }
    expect(workflowEntityCreditIdentifier({ provider: T2I, resolution: "4K" })).toBe("ideogram-4-6-dev:2K")
    expect(workflowEntityCreditIdentifier({ provider: T2I, sourceImageUrl: SRC })).toBe("ideogram-4-6-dev-i2i:2K")
  })

  it("a workflow estimate of an entity node quotes the id its run reserves, not a stored size", () => {
    for (const type of ["character", "location"]) {
      expect(getNodeModelIdentifier({ id: "c", type, data: { provider: T2I, resolution: "4K" } } as never, {}), type).toBe("ideogram-4-6-dev:2K")
    }
    for (const type of ["face", "object", "creature"]) {
      expect(getNodeModelIdentifier({ id: "f", type, data: { provider: T2I, resolution: "4K" } } as never, {}), type).toBe("ideogram-4-6-dev:2K")
      expect(getNodeModelIdentifier({ id: "f", type, data: { provider: T2I, sourceImageUrl: SRC } } as never, { imageRefsWired: 3 }), type).toBe("ideogram-4-6-dev-i2i:2K")
    }
  })

  it("the id priced is the id the provider runs: the edit id exactly when an image goes", () => {
    const modelOf = (creditId: string) => creditId.split(":")[0]
    for (const [extra, sent] of [[{}, 0], [{ baseImageUrl: SRC }, 1], [{ referenceImageUrls: refs(2) }, 2], [{ baseImageUrl: SRC, referenceImageUrls: refs(3) }, 4]] as const) {
      const id = check({ provider: T2I, prompt: "x", aspectRatio: "1:1", resolution: "2K", ...extra })
      expect(modelOf(id)).toBe(kieImageModelSent(T2I, sent))
    }
  })
})

describe("an Ideogram 4.6 Dev edit on auto is priced by its source image", () => {
  const debit = (sourceImage: { width: number; height: number } | undefined, resolution?: string) =>
    resolveNormalizedImageGen({ provider: T2I, aspectRatio: "auto", resolution, refCount: 1, swapToI2i: true, sourceImage }).identifier

  it("the check, which runs before the source is read, holds the 4K row; the reservation prices the source", () => {
    const check = imageCreditIdentifierFor({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC] }, undefined, undefined)
    expect(check).toBe("ideogram-4-6-dev-i2i:4K")
    expect(debit(SMALL, "2K")).toBe("ideogram-4-6-dev-i2i:2K")
    expect(debit(SMALL, "1K")).toBe("ideogram-4-6-dev-i2i:1K")
    expect(debit(SMALL, "4K")).toBe("ideogram-4-6-dev-i2i:2K")
    expect(debit(LARGE, "1K")).toBe("ideogram-4-6-dev-i2i:4K")
    expect(debit(undefined, "1K")).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("the image-to-image check reads the source the route measured", () => {
    const body = { provider: I2I, imageUrl: SRC, aspectRatio: "auto", resolution: "2K" }
    expect(resolveImageToImageCreditIdentifier({ body, imageSourceSize: SMALL } as never)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(resolveImageToImageCreditIdentifier({ body, imageSourceSize: LARGE } as never)).toBe("ideogram-4-6-dev-i2i:4K")
    expect(resolveImageToImageCreditIdentifier({ body, imageSourceSize: null } as never)).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("a workflow estimate quotes what the run reserves: the source when the graph records it, else the 4K hold", () => {
    const gen = (data: Record<string, unknown>, graph: Record<string, unknown>) =>
      getNodeModelIdentifier({ id: "a", type: "generate-image", data: { provider: T2I, ...data } } as never, graph as never)
    // Unset on a Generate Image node is Auto, as its dropdown shows.
    expect(gen({ resolution: "2K" }, { imageRefsWired: 1, firstSentImage: SMALL })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(gen({ resolution: "2K" }, { imageRefsWired: 1, firstSentImage: LARGE })).toBe("ideogram-4-6-dev-i2i:4K")
    expect(gen({ resolution: "2K", aspectRatio: "auto" }, { imageRefsWired: 1 })).toBe("ideogram-4-6-dev-i2i:4K")
    expect(gen({ resolution: "4K", aspectRatio: "auto" }, { imageRefsWired: 1, firstSentImage: SMALL })).toBe("ideogram-4-6-dev-i2i:2K")
    // A ratio named, or no image: the size asked.
    expect(gen({ resolution: "2K", aspectRatio: "16:9" }, { imageRefsWired: 1, firstSentImage: LARGE })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(gen({ resolution: "1K", aspectRatio: "auto" }, {})).toBe("ideogram-4-6-dev:1K")
    const edit = getNodeModelIdentifier({ id: "b", type: "image-to-image", data: { provider: I2I, aspectRatio: "auto", resolution: "1K" } } as never, { firstSentImage: LARGE } as never)
    expect(edit).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("for every source and size, the estimate is the id the reservation holds", () => {
    for (const source of [undefined, SMALL, LARGE]) {
      for (const size of [...SIZES, undefined]) {
        const estimate = getNodeModelIdentifier({ id: "a", type: "generate-image", data: { provider: T2I, aspectRatio: "auto", resolution: size } } as never, { imageRefsWired: 2, firstSentImage: source } as never)
        const held = resolveNormalizedImageGen({ provider: T2I, aspectRatio: "auto", resolution: size, refCount: 2, swapToI2i: true, sourceImage: source }).identifier
        expect(estimate, `${JSON.stringify(source)} ${size}`).toBe(held)
      }
    }
  })
})
