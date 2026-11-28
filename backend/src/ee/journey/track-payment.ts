import type Stripe from "stripe"
import type { FastifyBaseLogger } from "fastify"
import { majorUnits } from "../billing/analytics/report-purchase.js"
import { purchaseOfStripeEvent } from "../billing/analytics/purchase-event.js"
import { trackJourneyStep } from "./track.js"

/**
 * A settled Stripe payment as the journey's "paid" step: the same events, and
 * the same one-per-payment transaction id, as the GA4 report
 * (billing/analytics/). Live payments only: a test-mode payment never
 * counts in the funnel. Never throws.
 */
export function trackStripePayment(event: Stripe.Event, log?: FastifyBaseLogger): void {
  try {
    const facts = purchaseOfStripeEvent(event)
    if (!facts?.userId) return
    trackJourneyStep(
      facts.userId,
      "paid",
      {
        amount: majorUnits(facts.amountMinor, facts.currency),
        currency: facts.currency,
        category: facts.item.category,
        variant: facts.item.variant ?? null,
      },
      {
        onceKey: `paid:${facts.transactionId}`,
        ...(facts.occurredAtMs ? { at: new Date(facts.occurredAtMs).toISOString() } : {}),
        ...(log ? { log } : {}),
      },
    )
  } catch {
    // The journey never reaches the acknowledgement.
  }
}
