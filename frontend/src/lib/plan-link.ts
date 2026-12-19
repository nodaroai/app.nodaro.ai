/**
 * A plan picked on a pricing page, carried through the sign-in to the checkout it
 * opens: the plan and the billing period its price was shown in, so the payment
 * opens at the price that was pressed. A link that names no period (an older one)
 * opens the pricing page in its own first period, as before.
 */
export const PENDING_PLAN_KEY = "nodaro_pending_plan"

type PlanPeriod = "monthly" | "yearly"

export const planPeriodOf = (value: string | null): PlanPeriod | null => (value === "monthly" || value === "yearly" ? value : null)

/** The pricing page's address for a picked plan (`?plan=`, `&cycle=` where known). */
export function planCheckoutPath(plan: string, cycle: string | null): string {
  const period = planPeriodOf(cycle)
  return `/pricing?plan=${encodeURIComponent(plan)}${period ? `&cycle=${period}` : ""}`
}

/** Keeps a picked plan for the page the sign-in lands on. */
export function keepPendingPlan(plan: string, cycle: string | null): void {
  const period = planPeriodOf(cycle)
  localStorage.setItem(PENDING_PLAN_KEY, period ? `${plan}:${period}` : plan)
}

/** The kept plan's address, once; null when none is kept. */
export function takePendingPlanPath(): string | null {
  const kept = localStorage.getItem(PENDING_PLAN_KEY)
  localStorage.removeItem(PENDING_PLAN_KEY)
  if (!kept) return null
  const [plan, cycle] = kept.split(":")
  return plan ? planCheckoutPath(plan, cycle ?? null) : null
}
