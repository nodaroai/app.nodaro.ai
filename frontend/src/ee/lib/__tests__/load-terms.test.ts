import { describe, expect, it } from "vitest"
import { loadTermsOf } from "../load-terms"
import { PLANS_ON_SALE } from "./plans-on-sale.fixture"

describe("the terms of a credit load", () => {
  it("are the list's own: its range, its packs' credits, and the line between them", () => {
    const terms = loadTermsOf(PLANS_ON_SALE)!
    expect([terms.min, terms.max]).toEqual([25, 1000])
    expect([25, 50, 75, 150, 300].map((usd) => terms.creditsFor(usd))).toEqual([8000, 16500, 25000, 52000, 104000])
  })

  it("take a new amount only inside the range, and the saved amount of a recharge that is on as it is", () => {
    const terms = loadTermsOf(PLANS_ON_SALE)!
    expect([24, 25, 1000, 1001, 25.5, Number.NaN].map((usd) => terms.accepts(usd))).toEqual([false, true, true, false, false, false])
    expect(terms.accepts(10, 10)).toBe(true)
    expect(terms.accepts(15, 10)).toBe(false)
    expect(terms.creditsFor(10)).toBe(3200)
  })

  it("quote nothing while the list is not here, or names a pack without a price", () => {
    expect(loadTermsOf(undefined)).toBeNull()
    const [first, ...rest] = PLANS_ON_SALE.topUps
    const terms = loadTermsOf({ ...PLANS_ON_SALE, topUps: [{ ...first!, price: null, priceId: null }, ...rest] })!
    expect(terms.creditsFor(50)).toBeNull()
    expect(terms.accepts(50)).toBe(true)
  })
})

it("shows the subscriber offer only for manual loads", () => {
  const plans = {
    ...PLANS_ON_SALE,
    topUps: [{ id: "subscriber", credits: 3000, price: { amount: 10, currency: "USD" }, priceId: null }, ...PLANS_ON_SALE.topUps],
    topUpRange: { ...PLANS_ON_SALE.topUpRange, min: 10 },
  }
  expect(loadTermsOf(plans)?.creditsFor(10)).toBe(3000)
  expect(loadTermsOf(plans, true)?.min).toBe(25)
  expect(loadTermsOf(plans, true)?.accepts(10)).toBe(false)
  expect(loadTermsOf(plans, true)?.creditsFor(10)).toBe(3200)
})
