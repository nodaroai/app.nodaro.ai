/**
 * The facts the pricing page states, each from the code that makes it true.
 */
import type { PricingPageFacts } from "@nodaro/shared/pricing-page"
import { paygWebBlockEnabled } from "../../lib/payg-surface-guard.js"
import { TOPUP_VALIDITY_DAYS } from "../topup-validity.js"

/**
 * A generation the model fails gives its reserved credits back
 * (`refundJobCredits`, workers/shared.ts). Its scope, as the type states it:
 * a run whose result the model delivered and that failed only after (while
 * being stored) is charged there, and so is a refusal the provider billed on a
 * job whose product is a language model's answer.
 *
 * Held to the refund code itself by `__tests__/refund-fact.test.ts`, which runs
 * `refundJobCredits` on a model's failure (decided on 6 December 2026, in code,
 * in that test): a change that stops the refund fails it.
 */
export const FAILED_RESULT_REFUNDED = true

/** What the page states as facts. */
export function pricingPageFacts(): PricingPageFacts {
  return {
    packValidityDays: TOPUP_VALIDITY_DAYS,
    packsNeedPlanForSiteTools: paygWebBlockEnabled(),
    failedResultRefunded: FAILED_RESULT_REFUNDED,
  }
}
