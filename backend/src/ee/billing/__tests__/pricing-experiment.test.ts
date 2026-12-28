import { describe, expect, it } from "vitest"
import { plansFor, pricesFor, type Offer } from "../pricing-experiment.js"
import { STRIPE_PRODUCTS } from "../stripe-config.js"
import { creditsForPaid, subscriberLoad } from "../load-rate.js"
import type { BillingPlans } from "../plans.js"

const a: Offer = { revision: 0, variant: "A", pack: false }
const b: Offer = { revision: 1, variant: "B", pack: false }
const plans = {
  data: ["free", "starter", "pro", "business"].map(id => ({ id })),
  offSale: [{ id: "basic" }, { id: "standard" }],
  topUpRange: { min: 25, max: 1000, currency: "USD" },
  topUps: [{ id: "regular", credits: 8000, price: { amount: 25, currency: "USD" } }],
} as BillingPlans

describe("pricing rollout", () => {
  it("keeps renewal information and allows only the listed price ids in each arm", () => {
    const compact = plansFor(plans, a)
    expect(compact.data.map(p => p.id)).toEqual(["free","basic","standard","pro","business"])
    expect(compact.offSale).toEqual([{ id: "starter" }])
    expect(plansFor(plans,b)).toBe(plans)
    for (const offer of [a,b]) {
      const allowed = pricesFor(offer)
      const ids = plansFor(plans, offer).data.map(p => p.id)
      for (const [tier, product] of Object.entries(STRIPE_PRODUCTS)) {
        for (const id of [product.monthly, product.yearly]) {
          if (id) expect(Object.hasOwn(allowed,id)).toBe(ids.includes(tier))
        }
      }
    }
  })
  it.each([a,b])("keeps the subscriber pack independent of $variant", offer => {
    const listed = plansFor(plans, { ...offer, pack: true })
    expect(listed.topUps[0]).toMatchObject({ credits: 3000, price: { amount: 10 }, priceId: null })
    expect(listed.topUpRange.min).toBe(10)
    expect(plans.topUpRange.min).toBe(25)
    expect(plans.topUps).toHaveLength(1)
  })
  it("settles an open subscriber checkout on its quoted curve after rollback", () => {
    expect(subscriberLoad(10)).toBe(3000)
    expect(subscriberLoad(16)).toBe(5000)
    expect(subscriberLoad(25)).toBe(8000)
    expect(subscriberLoad(75)).toBe(25000)
    expect(() => subscriberLoad(9)).toThrow()
    expect(creditsForPaid(10, "usd", { loadRate: "subscriber-v1" })).toBe(3000)
    expect(creditsForPaid(10, "usd", { loadRate: "starter" })).toBe(3200)
    expect(creditsForPaid(10, "usd", {})).toBe(3300)
  })
})
