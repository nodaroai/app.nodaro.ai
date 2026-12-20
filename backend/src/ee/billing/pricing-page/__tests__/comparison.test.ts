import { describe, expect, it } from "vitest"
import { contentOf, DEFAULT_PRICING_PAGE_CONTENT, type PricingPageComparisonContent } from "../content.js"
import { comparisonOf } from "../comparison.js"

const TYPED: PricingPageComparisonContent = {
  ours: " Us ", priceId: "video:5s", planId: "pro", checkedAt: "2026-12-18", methodUrl: "https://example.test/how",
  rivals: [
    { key: "a", maker: "Maker A", plan: "Mid", price: "$59", results: "1,080", band: true },
    { key: "b", maker: "Maker B", plan: "Big", price: "129.5", results: "200", band: false },
  ],
  lacking: [{ key: "c", planId: "starter", maker: "Maker A", plan: "Small" }],
}
const monthly = { price: 59, priceId: "p", struck: null }
const PLANS = [{ id: "starter", monthly }, { id: "pro", monthly }]
const of = (patch: Partial<PricingPageComparisonContent> = {}) => comparisonOf({ comparison: { ...TYPED, ...patch } }, PLANS, new Set(["video:5s"]))

describe("comparisonOf", () => {
  it("reads what an admin typed", () => {
    expect(of()).toEqual({
      ours: "Us", priceId: "video:5s", planId: "pro", checkedAt: "2026-12-18", methodUrl: "https://example.test/how",
      rivals: [{ maker: "Maker A", plan: "Mid", price: 59, results: 1080, band: true }, { maker: "Maker B", plan: "Big", price: 129.5, results: 200, band: false }],
      lacking: [{ planId: "starter", maker: "Maker A", plan: "Small" }],
    })
  })
  it("leaves out a row that does not read, and a plan here that is not on sale", () => {
    expect(of({ rivals: [...TYPED.rivals, { key: "d", maker: "Maker C", plan: "X", price: "soon", results: "5", band: true }], lacking: [{ ...TYPED.lacking[0]!, planId: "gone" }] })).toMatchObject({ rivals: [{ plan: "Mid" }, { plan: "Big" }], lacking: [] })
  })
  it("carries a maker's mark only from an https address, and keeps the row without it", () => {
    const [first, second] = TYPED.rivals
    const rivals = [{ ...first!, logoUrl: " https://cdn.example.com/a.svg " }, { ...second!, logoUrl: "http://cdn.example.com/b.svg" }]
    const shown = of({ rivals })!.rivals
    expect(shown.map((row) => row.logoUrl)).toEqual(["https://cdn.example.com/a.svg", undefined])
    for (const logoUrl of ["", "a.svg", "javascript:alert(1)"]) expect(of({ rivals: [{ ...first!, logoUrl }] })!.rivals[0]).not.toHaveProperty("logoUrl")
  })

  it.each([
    ["no name of ours", { ours: " " }], ["a unit no card shows", { priceId: "other" }], ["a plan not on sale", { planId: "gone" }],
    ["a day that does not exist", { checkedAt: "2026-02-31" }], ["no row in the band", { rivals: [TYPED.rivals[1]!] }],
  ])("is none with %s", (_why, patch) => {
    expect(of(patch)).toBeNull()
  })
  it("never links to anything but https", () => {
    expect(of({ methodUrl: "javascript:alert(1)" })?.methodUrl).toBeNull()
  })
  it("content saved before the comparison existed still reads, with none", () => {
    const { comparison: _none, ...old } = { ...DEFAULT_PRICING_PAGE_CONTENT, recommendedPlanId: "business", comparison: undefined }
    expect(contentOf(old).recommendedPlanId).toBe("business")
    expect(comparisonOf(contentOf(old), PLANS, new Set())).toBeNull()
  })
})
