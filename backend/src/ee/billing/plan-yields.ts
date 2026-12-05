/**
 * Plan yield: how many results of one price a plan's monthly credits give,
 * shown beside each price on the admin price sheet (ee/routes/admin-price-sheet.ts).
 *
 *   yield = floor(the plan's monthly credits ÷ the charged price)
 *
 * The charged price is what a run is charged on the default path (the price
 * list row marked up once, `getChargedPriceTable`), never the row's base. The
 * plans are the ones on sale (`GET /v1/billing/plans`, plans.ts
 * `readBillingPlans`), each with the credits it grants per month (a yearly
 * price grants the same monthly credits). When the plans on sale cannot be
 * read here (no payment provider, its prices unavailable) the paid plan tiers'
 * own monthly credits are used (`TIER_CREDITS`, the figure provisioning grants
 * and the plans list reads too), and the answer says so. The free plan's
 * one-time grant is not a monthly allowance and is not listed.
 */
import { readBillingPlans } from "./plans.js"
import { TIER_CREDITS } from "./stripe-config.js"

/** A plan and the credits it grants each month. */
export interface PlanMonthlyCredits {
  readonly id: string
  readonly name: string
  readonly monthlyCredits: number
}

/** Where the plans were read from: the plans on sale, or the plan tiers' own credits. */
export type PlanCreditsSource = "on-sale" | "tiers"

const FREE_PLAN = "free"

/** Every paid plan and its monthly credits. Never throws. */
export async function planMonthlyCredits(): Promise<{ readonly plans: ReadonlyArray<PlanMonthlyCredits>; readonly source: PlanCreditsSource }> {
  try {
    const read = await readBillingPlans()
    if (read.ok) {
      const plans = read.plans.data.flatMap((plan): PlanMonthlyCredits[] => {
        if (plan.id === FREE_PLAN || !plan.prices) return []
        const monthly = plan.prices.monthly?.credits
        const yearly = plan.prices.yearly?.credits
        const credits = monthly?.per === "month" ? monthly.amount : yearly?.per === "month" ? yearly.amount : null
        return typeof credits === "number" && credits > 0 ? [{ id: plan.id, name: plan.name, monthlyCredits: credits }] : []
      })
      if (plans.length > 0) return { plans, source: "on-sale" }
    }
  } catch (err) {
    console.warn(`[plan-yields] the plans on sale could not be read; using the plan tiers' credits: ${err instanceof Error ? err.message : String(err)}`)
  }
  const plans = Object.entries(TIER_CREDITS)
    .filter(([id, credits]) => id !== FREE_PLAN && credits > 0)
    .map(([id, credits]) => ({ id, name: id, monthlyCredits: credits }))
  return { plans, source: "tiers" }
}

/**
 * How many results at `chargedCredits` each plan's monthly credits give
 * (rounded down), by plan id. Null for every plan when the price is unknown,
 * or 0 (a free result has no count).
 */
export function planYields(chargedCredits: number | null | undefined, plans: ReadonlyArray<PlanMonthlyCredits>): Readonly<Record<string, number | null>> {
  const priced = typeof chargedCredits === "number" && Number.isFinite(chargedCredits) && chargedCredits > 0
  return Object.fromEntries(plans.map((plan) => [plan.id, priced ? Math.floor(plan.monthlyCredits / chargedCredits) : null]))
}
