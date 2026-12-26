/**
 * Whether what this server is about to charge is what its Stripe account sells.
 *
 * A plan or a fixed pack is sold by a Stripe price id, so a server configured
 * for another account simply cannot sell it. A load and an auto-recharge name
 * only an amount and a currency: a price catalogue that was refused, or that one
 * service was started without, would keep charging them on the platform's own
 * ladder, in dollars, and an amount saved as shekels would be charged as
 * dollars. So both ask the packs first: their Stripe prices are the ladder's
 * amounts in the ladder's currency, or nothing is charged.
 */
import type Stripe from "stripe"
import { LOAD_CURRENCY, LOAD_RATE_ANCHORS } from "./load-rate.js"
import { getStripe } from "./stripe-client.js"
import { SELLS_OWN_CATALOG, TOP_UPS } from "./stripe-config.js"

/**
 * `sells`: Stripe holds what this server charges. `differs`: it does not (no
 * such price in this account, another currency, another amount). `unread`:
 * Stripe could not be asked just now.
 */
export type SaleCheck = "sells" | "differs" | "unread"

/** A purchase waits on it, so it never waits long: a check that ends this way is `unread`. */
const REQUEST: Stripe.RequestOptions = { timeout: 5_000, maxNetworkRetries: 1 }
const SELLS_MS = 10 * 60_000
const DIFFERS_MS = 60_000
let kept: { readonly answer: SaleCheck; readonly until: number } | null = null

const isMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === "resource_missing"

/** A pack is sold when any price that grants its credits is the ladder's: a catalogue may keep an earlier one beside it. */
async function checkPack(credits: number, amount: number): Promise<SaleCheck> {
  const ids = Object.keys(TOP_UPS).filter((id) => TOP_UPS[id] === credits)
  const checks = await Promise.all(ids.map((id) => checkPrice(id, amount)))
  if (checks.length === 0 || checks.includes("sells")) return "sells"
  return checks.includes("unread") ? "unread" : "differs"
}

async function checkPrice(priceId: string, amount: number): Promise<SaleCheck> {
  try {
    const price = await getStripe().prices.retrieve(priceId, {}, REQUEST)
    if (price.currency === LOAD_CURRENCY && price.unit_amount === amount * 100) return "sells"
    console.error(`[billing] pack price ${priceId} is ${price.unit_amount} ${price.currency} in Stripe, and this server charges ${amount * 100} ${LOAD_CURRENCY}`)
    return "differs"
  } catch (err) {
    if (!isMissing(err)) return "unread"
    console.error(`[billing] this Stripe account has no price ${priceId}; check STRIPE_CATALOG`)
    return "differs"
  }
}

/** Whether the packs, and so any amount on their line, are sold as this server charges them. */
export async function loadsSellable(): Promise<SaleCheck> {
  if (kept && Date.now() < kept.until) return kept.answer
  const checks = await Promise.all(LOAD_RATE_ANCHORS.map((anchor) => checkPack(anchor.credits, anchor.usd)))
  const answer = checks.includes("differs") ? "differs" : checks.includes("unread") ? "unread" : "sells"
  if (answer === "differs") console.error("[billing] credit loads and auto top-ups are off: the packs' Stripe prices are not what this server charges")
  if (answer !== "unread") kept = { answer, until: Date.now() + (answer === "sells" ? SELLS_MS : DIFFERS_MS) }
  return answer
}

/** Whether a plan's price is in the currency this deployment sells in: its payments are recorded as amounts of it. */
export async function planPriceSellable(priceId: string): Promise<SaleCheck> {
  // The platform's own prices: nothing to ask.
  if (!SELLS_OWN_CATALOG) return "sells"
  try {
    const { currency } = await getStripe().prices.retrieve(priceId, {}, REQUEST)
    if (currency === LOAD_CURRENCY) return "sells"
    console.error(`[billing] plan price ${priceId} is in ${currency}, and this deployment sells in ${LOAD_CURRENCY}: not sold`)
    return "differs"
  } catch {
    return "unread"
  }
}

/** What a purchase refused for this answers. */
export const NOT_SOLD_HERE = { error: "This purchase is not available right now. Please contact support." }
