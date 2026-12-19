/**
 * A new customer's first month (decided 2026-12-18): an account that never paid
 * for a plan pays a plan's monthly price less its coupon, once, with the
 * month's full credits and no commitment; the next month is the plan's own
 * price. Decided here, on the server: the client never says who is new.
 *
 * The coupon and the price shown are one reading (`readBillingPlans`), so the
 * checkout charges what the page said, or neither offers anything.
 */
import { supabase } from "../../lib/supabase.js"
import { readBillingPlans, type FirstMonthPrice } from "./plans.js"

/**
 * Whether the account ever paid for a plan: any paid plan invoice in the
 * ledger, whatever came of the subscription, so cancelling never brings the
 * first month back. Credit packs do not count. Throws when it cannot be read:
 * a caller must not guess either way.
 */
export async function paidForPlanBefore(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("transactions")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "subscription")
    .gt("amount_usd", 0)
    .limit(1)
  if (error) throw new Error(`first month: the account's payments could not be read: ${error.message}`)
  return (data ?? []).length > 0
}

/** The first month `plan` offers now, to whoever may take it; null when it offers none. */
export async function firstMonthOffer(plan: string): Promise<FirstMonthPrice | null> {
  const read = await readBillingPlans()
  if (!read.ok) return null
  return read.plans.data.find((each) => each.id === plan)?.prices?.monthly?.firstMonth ?? null
}

/** The coupon this account's checkout of `plan` takes, or null. Monthly billing only. */
export async function firstMonthCouponFor(userId: string, plan: string, interval: "monthly" | "yearly"): Promise<string | null> {
  if (interval !== "monthly") return null
  const offer = await firstMonthOffer(plan)
  if (!offer) return null
  return (await paidForPlanBefore(userId)) ? null : offer.couponId
}
