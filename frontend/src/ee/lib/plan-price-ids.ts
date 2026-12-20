import type { BillingPlansResult } from "@nodaro/sdk/billing"
import { getTierIdFromPriceId } from "@/lib/pricing-data"

/** Every plan the list names: those on sale, and those only renewing (`offSale`). */
const everyPlan = (plans: BillingPlansResult | undefined) => [...(plans?.data ?? []), ...(plans?.offSale ?? [])]

/** The credits a month of a plan gives, on sale or not; 0 for the free plan, pay-as-you-go and a plan the list does not name. */
export function monthlyCreditsOf(planId: string, plans: BillingPlansResult | undefined): number {
  const prices = everyPlan(plans).find((plan) => plan.id === planId)?.prices
  const granted = prices?.monthly?.credits ?? prices?.yearly?.credits
  return granted ? (granted.per === "month" ? granted.amount : Math.floor(granted.amount / 12)) : 0
}

/** The plan a subscription's price belongs to: a live price (retired ones included) from the table, any other from the list (plans off sale included). */
export function subscriptionTierId(priceId: string | null | undefined, plans: BillingPlansResult | undefined): string | null {
  if (!priceId) return null
  return (
    getTierIdFromPriceId(priceId) ??
    everyPlan(plans).find((plan) => plan.prices?.monthly?.priceId === priceId || plan.prices?.yearly?.priceId === priceId)?.id ??
    null
  )
}
