/**
 * Whether a quote's total is covered by the balance it will be charged from.
 *
 * The balance is read on the surface the run's jobs are charged on: the
 * person's own editor tab, a browser session (the consumer surface's
 * free-pool rule) under the payer that tab's requests are charged to. It is
 * information only: each job's own credit guard is what refuses one.
 * (What a run really charged is read from its own holds: `run-settle.ts`.)
 */
import { hasCredits } from "../../../lib/config.js"

/** Whether the person's balance covers `total` on the surface the run's jobs are charged on; nulls when it cannot be told. */
export async function quoteBalanceOf(userId: string, total: number): Promise<{ available: number | null; sufficient: boolean | null }> {
  if (!hasCredits()) return { available: null, sufficient: null }
  try {
    const [{ checkRunSetCredits }, { requestBillingContext }, { paygWebBlockEnabled }] = await Promise.all([
      import("../../billing/credits.js"),
      import("../../../lib/billing-context.js"),
      import("../payg-surface-guard.js"),
    ])
    const billingContext = await requestBillingContext({ userId, isAppRun: false, internal: false })
    const check = await checkRunSetCredits(userId, total, { billingContext, webFreeMode: paygWebBlockEnabled() })
    return { available: check.available, sufficient: check.sufficient }
  } catch {
    return { available: null, sufficient: null }
  }
}
