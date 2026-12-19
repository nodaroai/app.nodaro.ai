/**
 * The credit packs a new purchase can pick, and the smallest amount it can load.
 *
 * Switched with the plans: once the Stripe catalogue names the Starter plan the
 * packs are 25, 75 and 150 dollars and nothing under 25 is sold. Until then the
 * four packs and the $5 minimum stay as they are.
 *
 * Only what is SOLD changes. What a dollar buys (`creditsForLoadUsd`) keeps its
 * own floor: a smaller payment already on its way, or an auto-recharge saved
 * before the switch, is still charged and still granted.
 */

import { creditsForLoadUsd, LOAD_RATE_ANCHORS, MIN_LOAD_USD, type LoadRateAnchor } from "./load-rate.js"
import { STRIPE_PRODUCTS, TOP_UPS } from "./stripe-config.js"

const NEW_PRICING = Boolean(STRIPE_PRODUCTS.starter)
const NEW_PACKS_USD = [25, 75, 150] as const

export const PACKS_ON_SALE: readonly LoadRateAnchor[] = NEW_PRICING
  ? NEW_PACKS_USD.map((usd) => ({ usd, credits: creditsForLoadUsd(usd) }))
  : LOAD_RATE_ANCHORS

/** The smallest amount a new load, or a newly saved auto-recharge, can have. */
export const MIN_PURCHASE_USD: number = NEW_PRICING ? NEW_PACKS_USD[0] : MIN_LOAD_USD

/** Whether a new checkout can sell this fixed-pack price. */
export function packOnSale(priceId: string): boolean {
  const credits = TOP_UPS[priceId]
  return credits !== undefined && PACKS_ON_SALE.some((pack) => pack.credits === credits)
}
