import { describe, it, expect } from "vitest"
import {
  creditsForLoadUsd,
  MIN_LOAD_USD,
  MAX_LOAD_USD,
  LOAD_RATE_ANCHORS,
} from "../load-rate.js"
import { TOP_UPS } from "../stripe-config.js"

// The pay-as-you-go load rate: one function prices every "load $Y" purchase.
// Derived from the packs on sale — they ARE the anchors, so the
// two purchase paths can never disagree on price.

describe("load rate anchors", () => {
  it("match the live pack grants exactly", () => {
    const anchorCredits = LOAD_RATE_ANCHORS.map((a) => a.credits)
    expect(Object.values(TOP_UPS)).toEqual(expect.arrayContaining(anchorCredits))
    expect([10, 25, 50, 75, 100, 150].map(creditsForLoadUsd)).toEqual([3200, 8000, 16500, 25000, 34000, 52000])
  })
})

describe("shape invariants", () => {
  it("bounds are enforced", () => {
    expect(MIN_LOAD_USD).toBe(5)
    expect(MAX_LOAD_USD).toBe(1000)
    expect(() => creditsForLoadUsd(4)).toThrow()
    expect(() => creditsForLoadUsd(1001)).toThrow()
    expect(() => creditsForLoadUsd(10.5)).toThrow() // whole dollars only
    expect(() => creditsForLoadUsd(0)).toThrow()
    expect(() => creditsForLoadUsd(-10)).toThrow()
  })

  it("credits are strictly increasing in amount", () => {
    let prev = 0
    for (let usd = MIN_LOAD_USD; usd <= MAX_LOAD_USD; usd++) {
      const c = creditsForLoadUsd(usd)
      expect(c).toBeGreaterThan(prev)
      prev = c
    }
  })

  it("the per-dollar rate never decreases as the load grows (volume rewarded)", () => {
    let prevRate = 0
    for (let usd = MIN_LOAD_USD; usd <= MAX_LOAD_USD; usd++) {
      const rate = creditsForLoadUsd(usd) / usd
      expect(rate).toBeGreaterThanOrEqual(prevRate - 0.05) // whole credits: rounding only
      prevRate = rate
    }
  })

  it("the rate ceiling is pinned at the largest pack's, under 347 credits per dollar", () => {
    // Pinned ceiling above the $150 anchor — rationale documented internally.
    for (const usd of [100, 250, 500, 1000]) {
      expect(creditsForLoadUsd(usd) / usd).toBeLessThan(347)
    }
    expect(creditsForLoadUsd(1000)).toBe(346667)
  })

  it("every subscription tier stays cheaper per credit than the best load rate", () => {
    // Public plan prices (pricing-data.ts) vs monthly grants (TIER_CREDITS).
    // Subscribing must always beat loading on unit price — the ladder is the
    // acquisition funnel, not the volume discount.
    const bestLoadUsdPerCredit = 150 / 52000
    const plans: Array<[number, number]> = [
      [19, 7000], // starter
      [59, 23000], // pro
      [129, 52000], // business
    ]
    for (const [price, credits] of plans) {
      expect(price / credits).toBeLessThan(bestLoadUsdPerCredit)
    }
  })
})
