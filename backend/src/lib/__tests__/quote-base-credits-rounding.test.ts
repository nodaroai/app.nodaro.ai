// @test-units-by-name names no node unit: it prices a rate row times its units, nothing a unit owns
/**
 * A run priced as a rate row times its units is rounded up once — but only for
 * a real fraction of a credit. A product's binary noise (100 × 2.2 =
 * 220.00000000000003) never adds a whole credit, so the estimate, the hold, the
 * settle and the docs' written formula all give the same figure.
 */
import { describe, expect, it } from "vitest"
import { seedanceExtendUnits } from "@nodaro/shared/credits"
import { quoteBaseCredits } from "../credit-base-cost.js"

describe("quoteBaseCredits", () => {
  it("a weighted extend run (Prime: sent seconds × 0.6) is not charged a credit for binary noise", () => {
    // 4 s sent × 0.6 + 2 s added = 4.4 s ÷ 2 = 2.2 units of a 100-credit row.
    const units = seedanceExtendUnits(4, 2, "happywan-prime-extend")
    expect(units).toBe(2.2)
    expect(quoteBaseCredits(100, units)).toBe(220)
    // 3 s sent × 0.6 + 7 s added = 8.8 s ÷ 2 = 4.4 units.
    expect(quoteBaseCredits(100, seedanceExtendUnits(3, 7, "happywan-prime-extend"))).toBe(440)
  })

  it("a fractional source on a weight-1 row is charged as written", () => {
    // 2.1 s sent + 15 s added = 17.1 s ÷ 2 = 8.55 units of a 50-credit row = 427.5 → 428.
    expect(quoteBaseCredits(50, seedanceExtendUnits(2.1, 15, "happywan-extend"))).toBe(428)
    // 2.2 s sent + 2 s added = 2.1 units of a 100-credit row: exactly 210.
    expect(quoteBaseCredits(100, seedanceExtendUnits(2.2, 2, "happywan-extend"))).toBe(210)
  })

  it("Muse Video 2.0 Extend counts a second sent as one added (decided 2026-12-20): a fractional source rounds up once", () => {
    // 7.3 s sent + 5 s added = 6.15 units of a 30-credit row = 184.5 → 185.
    expect(seedanceExtendUnits(7.3, 5, "muse-video-2-extend")).toBe(6.15)
    expect(quoteBaseCredits(30, seedanceExtendUnits(7.3, 5, "muse-video-2-extend"))).toBe(185)
    // 2.05 s sent + 29 s added = 15.525 units = 465.75 → 466.
    expect(quoteBaseCredits(30, seedanceExtendUnits(2.05, 29, "muse-video-2-extend"))).toBe(466)
  })

  it("a real fraction still rounds up", () => {
    expect(quoteBaseCredits(100, 2.205)).toBe(221)
    expect(quoteBaseCredits(3, 1.5)).toBe(5)
    expect(quoteBaseCredits(7, 3, 10)).toBe(3)
  })
})
