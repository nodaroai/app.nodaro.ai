/**
 * Pay-as-you-go load rate — prices every "load $Y" purchase.
 *
 * ONE function is the source of truth for how many credits a dollar buys:
 * the arbitrary-amount checkout route quotes it, the Stripe webhook
 * re-derives the grant from the settled amount through it (metadata is
 * never trusted for the amount), and the purchase windows draw the same line
 * between the packs `GET /v1/billing/plans` answers.
 *
 * Shape: the credit packs on sale ARE the anchors — piecewise-linear
 * interpolation between them, the smallest pack's rate extended down to
 * the $5 minimum, and the largest pack's rate extended flat up to the
 * $1,000 maximum. The ceiling is deliberate and pinned by tests; raising
 * it is a pricing decision, not a refactor.
 *
 * Two curves, switched with the plans: the new one (packs of $25, $75 and
 * $150) applies once the Stripe catalogue names the Starter plan. A checkout
 * opened before that is granted what it was quoted (`creditsForLoadSession`).
 */

import { PACKS_BEFORE_STARTER, packsWith } from "./stripe-catalog.js"
import { STRIPE_PRODUCTS } from "./stripe-config.js"

export interface LoadRateAnchor {
  readonly usd: number
  readonly credits: number
}

/** Ascending anchors — each is the grant of a pack in TOP_UPS (test-pinned). */
export const LOAD_RATE_ANCHORS: readonly LoadRateAnchor[] = packsWith(STRIPE_PRODUCTS)

export const MIN_LOAD_USD = 5
export const MAX_LOAD_USD = 1000

/** The Stripe currency a load is charged in — the checkout's `price_data.currency`. */
export const LOAD_CURRENCY = "usd"

/** The credits these anchors give an amount: between them a straight line, outside them the nearest one's rate. */
function creditsOn(anchors: readonly LoadRateAnchor[], amountUsd: number): number {
  if (!Number.isInteger(amountUsd)) {
    throw new Error(`Load amount must be a whole dollar figure, got ${amountUsd}`)
  }
  if (amountUsd < MIN_LOAD_USD || amountUsd > MAX_LOAD_USD) {
    throw new Error(
      `Load amount out of bounds: $${amountUsd} (allowed $${MIN_LOAD_USD}-$${MAX_LOAD_USD})`
    )
  }

  const first = anchors[0]
  const last = anchors[anchors.length - 1]

  if (amountUsd <= first.usd) {
    return Math.round(amountUsd * (first.credits / first.usd))
  }
  if (amountUsd >= last.usd) {
    return Math.round(amountUsd * (last.credits / last.usd))
  }

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i]
    const b = anchors[i + 1]
    if (amountUsd >= a.usd && amountUsd <= b.usd) {
      const t = (amountUsd - a.usd) / (b.usd - a.usd)
      return Math.round(a.credits + t * (b.credits - a.credits))
    }
  }
  // Unreachable by construction (anchors are contiguous) — defensive.
  throw new Error(`No anchor segment for $${amountUsd}`)
}

/**
 * Credits granted for a whole-dollar load amount.
 * Throws on out-of-bounds or non-integer input — callers validate first;
 * this is the last line of defense for the webhook's grant sizing.
 */
export function creditsForLoadUsd(amountUsd: number): number {
  return creditsOn(LOAD_RATE_ANCHORS, amountUsd)
}

/**
 * The server-written metadata that names the curve a load's checkout was
 * quoted on: none for the first one, so a checkout opened before the switch is
 * known by having none.
 */
export const LOAD_RATE_METADATA: Readonly<Record<string, string>> = STRIPE_PRODUCTS.starter ? { loadRate: "starter" } : {}

/**
 * Credits granted for a paid load checkout: the settled amount, on the curve
 * its page quoted. A page stays payable for a day, so one opened before the
 * switch can be paid after it, and it named that curve's credits.
 */
export function creditsForLoadSession(amountUsd: number, metadata: Readonly<Record<string, string>> | null | undefined): number {
  return creditsOn(metadata?.loadRate === undefined ? PACKS_BEFORE_STARTER : LOAD_RATE_ANCHORS, amountUsd)
}
