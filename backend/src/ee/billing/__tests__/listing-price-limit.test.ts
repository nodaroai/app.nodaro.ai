// @test-units-by-name prices the node types it names (list, split-into-layers, upscale-image)
/**
 * A listing past what a listed price can be stored at is refused before
 * anything is written (decided 2026-12-24): a List of two pictures through five
 * chained Split into Layers at Max layers 99, each layer upscaled on an Each
 * wire, lists 2 × 99⁵ upscales — billions of credits, more than the listed-price
 * columns (Postgres integers) hold. Publishing it used to fail at the insert
 * with a database error and a 500. Every publish path (app, component,
 * template) and every backfill lists through `estimateWorkflowListingCredits`,
 * which now refuses it with `ListingPriceTooLargeError`; the run estimate still
 * answers its finite figure.
 */
import { describe, expect, it, vi } from "vitest"

// The static price table (no live table to read): the limit, not a price, is what is tested.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { CreditsService, estimateWorkflowListingCredits, type EstimateEdge, type EstimateNode } from "../credits.js"
import { MAX_CREDIT_COST } from "../../../lib/credit-column-limit.js"
import { ListingPriceTooLargeError, listedColumnsRefusal, refuseListingAboveCreditLimit } from "../../../lib/listing-price-limit.js"
import { MAX_CREDIT_COST as SAVE_LIMIT } from "../model-pricing-save.js"
import { listingRefusalSkip } from "../../../lib/listing-refusal.js"

/** A List of two pictures → `depth` chained splits at Max layers 99 → each layer upscaled (an Each wire). */
function splitsIntoUpscale(depth: number): { nodes: EstimateNode[]; edges: EstimateEdge[] } {
  const nodes = [
    { id: "l", type: "list", data: { items: "https://r2/a.png\nhttps://r2/b.png" } },
    ...Array.from({ length: depth }, (_, i) => ({ id: `s${i}`, type: "split-into-layers", data: { maxLayers: 99 } })),
    { id: "up", type: "upscale-image", data: { provider: "recraft-upscale" } },
  ]
  const edges = [
    { source: "l", target: "s0", targetHandle: "image" },
    ...Array.from({ length: depth - 1 }, (_, i) => ({ source: `s${i}`, target: `s${i + 1}`, sourceHandle: "layers", targetHandle: "image" })),
    { source: `s${depth - 1}`, target: "up", sourceHandle: "layers", targetHandle: "image" },
  ]
  return { nodes: nodes as EstimateNode[], edges: edges as EstimateEdge[] }
}

describe("a listing past what a listed price can be stored at", () => {
  const { nodes, edges } = splitsIntoUpscale(5)

  it.each(["app", "component", "template"] as const)("a %s publish is refused with the listing's own error, the saved listing and its 'up to' alike", async (publishType) => {
    await expect(estimateWorkflowListingCredits(nodes, edges, { publishType })).rejects.toBeInstanceOf(ListingPriceTooLargeError)
    await expect(estimateWorkflowListingCredits(nodes, edges, { publishType, snapshotSettings: {} })).rejects.toMatchObject({
      name: "ListingPriceTooLargeError",
      code: "listing_price_too_large",
      maxCredits: MAX_CREDIT_COST,
      message: expect.stringContaining("2,147,483,647 credits"),
    })
  })

  it("the run estimate still answers its finite figure", () => {
    const credits = CreditsService.estimateWorkflowBaseCredits(nodes, edges, { runNodeIds: new Set(nodes.map((n) => n.id!)) })
    expect(Number.isFinite(credits)).toBe(true)
    expect(credits).toBeGreaterThan(MAX_CREDIT_COST)
  })

  it("one split deep is listed as before", async () => {
    const one = splitsIntoUpscale(1)
    const listing = await estimateWorkflowListingCredits(one.nodes, one.edges, { publishType: "template" })
    expect(listing.preview).toBeGreaterThan(0)
    expect(listing.preview).toBeLessThan(MAX_CREDIT_COST)
  })

  it("a backfill leaves such a row as stored, saying why", () => {
    expect(listingRefusalSkip(new ListingPriceTooLargeError())).toBe(`listing_price_too_large: more than ${MAX_CREDIT_COST} credits`)
  })

  it("the limit is the price list's own (one figure, the integer columns')", () => {
    expect(SAVE_LIMIT).toBe(MAX_CREDIT_COST)
    expect(MAX_CREDIT_COST).toBe(2 ** 31 - 1)
  })
})

describe("refuseListingAboveCreditLimit: every figure a listing stores", () => {
  const zero = { preview: 0, final: 0, previewPerMinute: 0, finalPerMinute: 0 }
  it.each([
    ["the fixed total (parts that fit, a sum that does not)", { ...zero, preview: MAX_CREDIT_COST, final: 1 }],
    ["the per-minute total", { ...zero, previewPerMinute: MAX_CREDIT_COST - 1, finalPerMinute: 2 }],
    ["the per-item total", { ...zero, previewPerItem: MAX_CREDIT_COST, finalPerItem: 1 }],
    ["the 'up to'", { ...zero, ceiling: { ...zero, preview: MAX_CREDIT_COST + 1 } }],
    ["an unbounded figure", { ...zero, final: Number.POSITIVE_INFINITY }],
  ])("refuses %s", (_what, listing) => {
    expect(() => refuseListingAboveCreditLimit(listing)).toThrow(ListingPriceTooLargeError)
  })
  it("the columns an app writes once its creator's fee is added: refused past the limit, null when every one fits", () => {
    expect(listedColumnsRefusal({ estimated_credits: 3_000_000_000, base_estimated_credits: 500_000_000 })).toBeInstanceOf(ListingPriceTooLargeError)
    expect(listedColumnsRefusal({ estimated_credits: MAX_CREDIT_COST, max_estimated_credits: undefined, base_max_estimated_credits: null })).toBeNull()
  })
  it("passes a listing at the limit through, as given", () => {
    const at = { ...zero, preview: MAX_CREDIT_COST - 5, final: 5, ceiling: { ...zero, preview: MAX_CREDIT_COST } }
    expect(refuseListingAboveCreditLimit(at)).toBe(at)
  })
})
