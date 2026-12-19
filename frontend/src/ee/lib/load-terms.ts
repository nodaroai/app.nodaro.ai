import type { BillingPlansResult } from "@nodaro/sdk/billing"
import { pricingPageCustomCredits } from "@nodaro/shared/pricing-page"
import { figuresFromPlans } from "@/app/pricing/pricing-figures"

/**
 * What loading credits costs on this deployment, from its own list
 * (`GET /v1/billing/plans`): the range a new load or a newly saved
 * auto-recharge may have, and the credits an amount buys. Nothing of it is
 * written in the app, so a screen can never quote packs or a minimum that are
 * no longer sold.
 */
export interface LoadTerms {
  readonly min: number
  readonly max: number
  /**
   * The credits a whole amount buys; `null` where it cannot be quoted (the list
   * names a pack without a price). An auto-recharge saved under an earlier
   * minimum is still charged, at the smallest pack's rate, so an amount below
   * `min` is quoted too: whether it may be bought is `accepts`' to say.
   */
  creditsFor(usd: number): number | null
  /** Whether `usd` can be loaded now; `saved` is the amount of an auto-recharge that is on, which stays as it is. */
  accepts(usd: number, saved?: number | null): boolean
}

/** `null` while the list is not here. */
export function loadTermsOf(plans: BillingPlansResult | undefined): LoadTerms | null {
  if (!plans) return null
  const { min, max } = plans.topUpRange
  const { custom } = figuresFromPlans(plans)
  return {
    min,
    max,
    creditsFor: (usd) => (custom && usd > 0 ? pricingPageCustomCredits({ ...custom, min: Math.min(min, usd) }, usd) : null),
    accepts: (usd, saved = null) => Number.isInteger(usd) && (usd === saved || (usd >= min && usd <= max)),
  }
}
