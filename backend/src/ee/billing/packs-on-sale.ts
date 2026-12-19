/**
 * The credit packs a new purchase can pick, and the smallest amount it can load.
 *
 * Switched with the plans: once the Stripe catalogue names the Starter plan the
 * packs are 25, 75 and 150 dollars and nothing under 25 is sold. Until then the
 * four packs and the $5 minimum stay as they are.
 *
 * The packs are the anchors of the load rate, which switches with them. The rate
 * itself keeps its own $5 floor: a smaller payment already on its way is still
 * granted. An auto-recharge saved under the minimum is not charged until its
 * owner chooses an amount sold today.
 */

import { LOAD_RATE_ANCHORS, MIN_LOAD_USD, type LoadRateAnchor } from "./load-rate.js"
import { STRIPE_PRODUCTS, TOP_UPS } from "./stripe-config.js"

export const PACKS_ON_SALE: readonly LoadRateAnchor[] = LOAD_RATE_ANCHORS

/** The smallest amount a new load, or a newly saved auto-recharge, can have. */
export const MIN_PURCHASE_USD: number = STRIPE_PRODUCTS.starter ? LOAD_RATE_ANCHORS[0].usd : MIN_LOAD_USD

/** Whether a new checkout can sell this fixed-pack price. */
export function packOnSale(priceId: string): boolean {
  const credits = TOP_UPS[priceId]
  return credits !== undefined && PACKS_ON_SALE.some((pack) => pack.credits === credits)
}
