/**
 * What an agent's Edit with AI run really charged, and whether a quote's
 * total is covered by the balance it will be charged from.
 *
 * The charge is the sum of the charges of the jobs the run's panel reported
 * it started — only jobs of the session's own account: an id of another
 * account's job, or one that does not exist, adds nothing. Each job's charge
 * is read through the one loader of a job's charge (`runCreditsFor`: its own
 * settled usage log, its settled side holds and its steps), so it is what the
 * person's usage history shows. A job whose hold is still open adds nothing
 * yet, and the charge says it has not settled.
 *
 * The balance is read on the surface the run's jobs are charged on: the
 * person's own editor tab, a browser session (the consumer surface's
 * free-pool rule) under the payer that tab's requests are charged to. It is
 * information only: each job's own credit guard is what refuses one.
 */
import { hasCredits } from "../../../lib/config.js"
import { creditsChargedOf, runCreditsFor, runCreditsOf, type JobChargeRow } from "../../../lib/job-credit-status.js"
import { supabase } from "../../../lib/supabase.js"
import { RUN_JOB_IDS_MAX } from "./keys.js"
import type { RunCharge } from "./run-wire.js"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What the run's jobs (of `userId` only) charged; null where credits are not counted, or the jobs could not be read. */
export async function runChargeOf(userId: string, jobIds: readonly string[]): Promise<RunCharge | null> {
  if (!hasCredits()) return null
  const ids = [...new Set(jobIds.filter((id) => UUID.test(id)).map((id) => id.toLowerCase()))].slice(0, RUN_JOB_IDS_MAX)
  if (ids.length === 0) return { credits: 0, settled: true }
  // trash-read: what a run charged counts every job it started, one the person moved to the Trash since included (it was charged all the same)
  const { data, error } = await supabase.from("jobs").select("id, usage_log_id, credits, user_id, input_data").eq("user_id", userId).in("id", ids)
  if (error) return null
  const rows = (data ?? []) as JobChargeRow[]
  if (rows.length === 0) return { credits: 0, settled: true }
  const figures = await runCreditsFor(rows, userId)
  let credits = 0
  let settled = true
  for (const row of rows) {
    const charged = creditsChargedOf(row.id, figures)
    if (charged !== null) credits += charged
    if (runCreditsOf(row.id, figures)?.settled !== true) settled = false
  }
  return { credits, settled }
}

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
