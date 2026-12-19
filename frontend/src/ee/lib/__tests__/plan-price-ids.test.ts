import { describe, it, expect } from "vitest"
import { PRICING_TIERS } from "@/lib/pricing-data"
import { monthlyCreditsOf, subscriptionTierId } from "../plan-price-ids"
import { PLANS_ON_SALE } from "./plans-on-sale.fixture"

const basic = PRICING_TIERS.find((t) => t.id === "basic")!

describe("subscriptionTierId", () => {
  it("reads a live price from the table and a deployment's own price from the list", () => {
    expect(subscriptionTierId(basic.priceIdMonthly, undefined)).toBe("basic")
    expect(subscriptionTierId("price_starter_m", PLANS_ON_SALE)).toBe("starter")
    expect(subscriptionTierId("price_Unknown", PLANS_ON_SALE)).toBeNull()
    expect(subscriptionTierId(null, PLANS_ON_SALE)).toBeNull()
  })

  it("knows a subscriber of a plan that is no longer sold", () => {
    expect(subscriptionTierId("price_standard_y", PLANS_ON_SALE)).toBe("standard")
  })
})

describe("monthlyCreditsOf", () => {
  it("is a plan's monthly credits, on sale or not, and 0 without a plan", () => {
    expect(["starter", "basic", "standard", "free", "payg"].map((id) => monthlyCreditsOf(id, PLANS_ON_SALE))).toEqual([7000, 4500, 11000, 0, 0])
    expect(monthlyCreditsOf("pro", undefined)).toBe(0)
  })
})
