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
 *
 * THE CURRENCY. A deployment sells in one currency (`LOAD_CURRENCY`): the
 * dollar, unless its own Stripe catalogue names another with the packs'
 * amounts in it. Every `usd` here, and every `amountUsd` / `amount_usd` that
 * reaches the ledger, is then a whole amount of THAT currency: the anchors, the
 * minimum and the ceiling move together, so a sum buys the same credits.
 */

import { PACKS_BEFORE_STARTER, packsWith } from "./stripe-catalog.js"
import { PACK_LADDER, SALE_CURRENCY, STRIPE_PRODUCTS } from "./stripe-config.js"

export interface LoadRateAnchor {
  readonly usd: number
  readonly credits: number
}

/** Ascending anchors — each is the grant of a pack in TOP_UPS (test-pinned). */
export const LOAD_RATE_ANCHORS: readonly LoadRateAnchor[] = PACK_LADDER

/** What one dollar of the platform's own ladder is in this deployment's: 1, unless it sells in another currency. */
const PER_DOLLAR = LOAD_RATE_ANCHORS[LOAD_RATE_ANCHORS.length - 1]!.usd / packsWith(STRIPE_PRODUCTS).at(-1)!.usd

/** The platform's own bounds, in dollars. */
const DOLLAR_BOUNDS = [5, 1000] as const

export const MIN_LOAD_USD = Math.ceil(DOLLAR_BOUNDS[0] * PER_DOLLAR)
export const MAX_LOAD_USD = Math.floor(DOLLAR_BOUNDS[1] * PER_DOLLAR)

/** The Stripe currency a load is charged in — the checkout's `price_data.currency`. */
export const LOAD_CURRENCY = SALE_CURRENCY

/** An amount in that currency for an English sentence: "$25", "$12.50", "₪93". */
export function loadMoney(amount: number, decimals: "auto" | "always" = "auto"): string {
  const digits = decimals === "always" || !Number.isInteger(amount) ? 2 : 0
  return new Intl.NumberFormat("en-US", { style: "currency", currency: LOAD_CURRENCY, minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(amount)
}

/** What an amount to load must be, for a refusal. */
export const loadAmountRule = (min: number): string =>
  LOAD_CURRENCY === "usd"
    ? `amountUsd must be a whole dollar amount between ${min} and ${MAX_LOAD_USD}`
    : `amountUsd must be a whole amount in ${LOAD_CURRENCY.toUpperCase()} between ${min} and ${MAX_LOAD_USD}`

/** The credits these anchors give an amount: between them a straight line, outside them the nearest one's rate. */
function creditsOn(anchors: readonly LoadRateAnchor[], amountUsd: number, min = MIN_LOAD_USD, max = MAX_LOAD_USD): number {
  if (!Number.isInteger(amountUsd)) {
    throw new Error(`Load amount must be a whole figure, got ${amountUsd}`)
  }
  if (amountUsd < min || amountUsd > max) {
    throw new Error(
      `Load amount out of bounds: ${loadMoney(amountUsd)} (allowed ${loadMoney(min)}-${loadMoney(max)})`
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
  throw new Error(`No anchor segment for ${loadMoney(amountUsd)}`)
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
  if (metadata?.loadRate === "subscriber-v1") return subscriberLoad(amountUsd)
  return creditsOn(metadata?.loadRate === undefined ? PACKS_BEFORE_STARTER : LOAD_RATE_ANCHORS, amountUsd)
}

/** A payment in a currency this server does not sell in: its credits cannot be told from its amount. */
export class LoadCurrencyError extends Error {
  constructor(paid: string) {
    super(`paid in ${paid}, and this server sells in ${LOAD_CURRENCY}`)
    this.name = "LoadCurrencyError"
  }
}

/**
 * Credits for a payment that names only an amount (a load, an auto-recharge),
 * by the currency Stripe says was PAID, never the one this server sells in: a
 * payment page stays open for a day and can be paid after the currency was
 * changed. Dollars paid where another currency is sold now are granted on the
 * platform's own dollar ladder, which is what that page quoted. Any other
 * mismatch throws: granting it on the wrong ladder would be a guess.
 */
export function creditsForPaid(amount: number, paidIn: string | null | undefined, metadata: Readonly<Record<string, string>> | null | undefined): number {
  const paid = paidIn?.toLowerCase() ?? LOAD_CURRENCY
  if (paid === LOAD_CURRENCY) return creditsForLoadSession(amount, metadata)
  if (paid !== "usd") throw new LoadCurrencyError(paid)
  return creditsOn(metadata?.loadRate === undefined ? PACKS_BEFORE_STARTER : packsWith(STRIPE_PRODUCTS), amount, ...DOLLAR_BOUNDS)
}

/** One-time subscriber loads only. A previously opened checkout stays on its own curve. */
export const SUBSCRIBER_PACK = { usd: 10, credits: 3000 } as const
export function subscriberLoad(amount: number): number {
  return creditsOn([SUBSCRIBER_PACK, ...LOAD_RATE_ANCHORS], amount, SUBSCRIBER_PACK.usd)
}
