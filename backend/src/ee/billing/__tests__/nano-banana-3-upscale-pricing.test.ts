// @test-units-by-name looks up only the Nano Banana 3 Upscale credit rows it names
/**
 * Nano Banana 3 Upscale's prices: one row per target size (2K the bare id), at
 * the figures migration 981 seeds, and the workflow estimate prices a node at
 * its target size — the same id the route reserves and the run is charged.
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../credits.js"
import { statedPrices } from "../stated-prices.js"

const IDS = ["nano-banana-3-upscale", "nano-banana-3-upscale:4K", "nano-banana-3-upscale:8K"] as const

describe("Nano Banana 3 Upscale static prices", () => {
  it("22 / 31 / 61 base credits at 2K / 4K / 8K, the same as Nano Banana 3's own rows at those sizes", () => {
    expect(IDS.map((id) => STATIC_CREDIT_COSTS[id])).toEqual([22, 31, 61])
    expect([STATIC_CREDIT_COSTS["nano-banana-3:2K"], STATIC_CREDIT_COSTS["nano-banana-3:4K"], STATIC_CREDIT_COSTS["nano-banana-3:8K"]]).toEqual([22, 31, 61])
  })

  it("the catalog's pricing rows are the same ids at the same figures", () => {
    const rows = MODEL_CATALOG["nano-banana-3-upscale"]!.pricing
    expect(rows.map((r) => r.identifier).sort()).toEqual([...IDS].sort())
    for (const row of rows) expect(row.credits, row.identifier).toBe(STATIC_CREDIT_COSTS[row.identifier])
  })

  it("charged 25 / 35 / 68 credits (the figures the docs state)", () => {
    expect(IDS.map((id) => statedPrices().credits(id))).toEqual([25, 35, 68])
  })
})

describe("the workflow estimate prices the target size", () => {
  const node = (type: string, data: Record<string, unknown>) => ({ id: "n", type, data: { provider: "nano-banana-3-upscale", ...data } }) as never

  it.each(["upscale-image", "edit-image"])("%s: 2K when none is named or one it does not list; 4K and 8K their rows; a factor is ignored", (type) => {
    expect(getNodeModelIdentifier(node(type, {}), {})).toBe("nano-banana-3-upscale")
    expect(getNodeModelIdentifier(node(type, { targetResolution: "2K" }), {})).toBe("nano-banana-3-upscale")
    expect(getNodeModelIdentifier(node(type, { targetResolution: "4K" }), {})).toBe("nano-banana-3-upscale:4K")
    expect(getNodeModelIdentifier(node(type, { targetResolution: "8k" }), {})).toBe("nano-banana-3-upscale:8K")
    expect(getNodeModelIdentifier(node(type, { targetResolution: "1K" }), {})).toBe("nano-banana-3-upscale")
    expect(getNodeModelIdentifier(node(type, { targetResolution: "4K", upscaleFactor: "8" }), { sourceImage: { width: 1024, height: 1024 } })).toBe("nano-banana-3-upscale:4K")
  })
})
