/**
 * The custom amount the page states is the one the checkout grants: the
 * shared helper a pricing block computes it with
 * (`pricingPageCustomCredits`, from the page's `customAmount`) gives, for every
 * whole amount in the range, exactly what the load checkout and its webhook
 * grant (`creditsForLoadUsd`, load-rate.ts).
 */
import { describe, expect, it } from "vitest"
import { pricingPageCustomCredits } from "@nodaro/shared/pricing-page"
import { LOAD_RATE_ANCHORS, MAX_LOAD_USD, MIN_LOAD_USD, creditsForLoadUsd } from "../../load-rate.js"

const custom = { min: MIN_LOAD_USD, max: MAX_LOAD_USD, points: LOAD_RATE_ANCHORS.map((a) => ({ price: a.usd, credits: a.credits })) }

describe("the page's custom amount", () => {
  it("buys, at every whole amount in the range, exactly what the checkout grants", () => {
    for (let usd = MIN_LOAD_USD; usd <= MAX_LOAD_USD; usd++) expect(pricingPageCustomCredits(custom, usd), `$${usd}`).toBe(creditsForLoadUsd(usd))
  })

  it("buys nothing outside the range the checkout takes", () => {
    expect(pricingPageCustomCredits(custom, MIN_LOAD_USD - 1)).toBeNull()
    expect(pricingPageCustomCredits(custom, MAX_LOAD_USD + 1)).toBeNull()
  })
})
