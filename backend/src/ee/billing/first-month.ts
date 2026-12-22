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
import { readSalesTax, taxCentsOn, type SalesTax } from "./sales-tax.js"
import { firstMonthUnread, readBillingPlans, type FirstMonthPrice, type PlanMoney } from "./plans.js"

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

/** What a checkout with the first month's price takes: its coupon, and the sentence beside the pay button. */
export interface FirstMonthCheckout {
  couponId: string
  /** In English, as every Stripe page is (stripe-english.ts). */
  terms: string
}

const moneyOf = (amount: number, currency: string): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount)

/**
 * Both prices in one plain sentence, beside the button that pays: what is charged
 * today, and what the plan renews at. Nobody should meet the full price first on
 * their card's statement. Where a sales tax is added, both are what the card is
 * charged, tax included.
 */
export function firstMonthTerms(first: FirstMonthPrice, monthly: PlanMoney, tax: SalesTax | null = null): string {
  const charged = (amount: number): string => {
    const cents = Math.round(amount * 100)
    const total = moneyOf((cents + taxCentsOn(cents, tax)) / 100, monthly.currency)
    return tax ? `${total} (including ${tax.percent}% ${tax.label})` : total
  }
  const today = charged(first.amount)
  const then = charged(monthly.amount)
  return `**You pay ${today} today for your first month. After that, your plan renews automatically at ${then} per month** until you cancel. Cancel before the renewal and you won't be charged ${then}.`
}

/** A new customer's first-month price could not be read: selling at the full price would charge more than the page said. */
export class FirstMonthUnavailableError extends Error {}

/** The first month this account's checkout of `plan` takes, or null. Monthly billing only. */
export async function firstMonthFor(userId: string, plan: string, interval: "monthly" | "yearly"): Promise<FirstMonthCheckout | null> {
  if (interval !== "monthly") return null
  const read = await readBillingPlans()
  const monthly = read.ok ? read.plans.data.find((each) => each.id === plan)?.prices?.monthly : undefined
  if (!monthly?.firstMonth) {
    if (firstMonthUnread(plan) && !(await paidForPlanBefore(userId))) throw new FirstMonthUnavailableError("first month: the price could not be read")
    return null
  }
  if (await paidForPlanBefore(userId)) return null
  return { couponId: monthly.firstMonth.couponId, terms: firstMonthTerms(monthly.firstMonth, monthly, await readSalesTax()) }
}
