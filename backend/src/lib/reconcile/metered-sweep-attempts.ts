import { supabase } from "../supabase.js"
import { FAILABLE_STATUSES } from "../job-failure.js"

/**
 * After this many sweep attempts on a stale METERED LLM job, the sweep stops
 * retrying (D10). The attempts counter can be advanced by more than one
 * process (every process that runs the sweep on the same database), so the
 * cap is a count of sweep passes, never a time. At the cap:
 *  - a job whose metered or billed state could never be confirmed (a read that
 *    keeps failing) falls back to today's fail + refund;
 *  - a BILLED job (cost on record, or confirmed billed by an earlier tick) is
 *    never refunded: the live sweep settles it at its actual when the row's
 *    spend can be priced, else charges its hold whole (reported); a hold whose
 *    commit still has no receipt is charged through the plain commit;
 *  - a job whose call STARTED with no cost ever recorded (cost unknown) — in
 *    the LIVE sweep only, while the app setting
 *    `metered_sweep_return_unknown_cost` is on (`liveSweep`, a run interrupted
 *    on our side) — has its hold returned: the job is failed and refunded, and
 *    reported. With the setting off, and always in the cancelled-hold sweep
 *    (a run its owner cancelled), that hold is charged whole, as before — save
 *    a run that was already dead when its owner cancelled it, whose hold the
 *    cancel itself returns ({@link METERED_DEAD_AT_CANCEL_MARKER}).
 */
export const METERED_SWEEP_MAX_ATTEMPTS = 5

/**
 * The `reconcile_last_error` prefix that REMEMBERS, across sweep ticks, that a
 * job was confirmed to hold a BILLED metered LLM reservation. Once written, a
 * later tick never refunds or returns the job, whatever its reads say: an
 * earlier confirmation is never forgotten. The cancelled-hold sweep also
 * writes it for a call whose cost is unknown (on a cancelled row the two are
 * handled alike: charged, never refunded on a guess).
 */
export const METERED_BILLED_MARKER = "metered_settle_retry:billed: "

/**
 * The live sweep's mark for a job whose call STARTED with no cost recorded
 * (cost unknown): never refunded below the cap — the hold is kept — and, at
 * the cap, returned only on a tick that reads the row as still cost-unknown.
 * Written only by the live sweep (`liveSweep`); never a prefix of the billed
 * mark, so nothing that reads the billed mark mistakes it for one.
 */
export const METERED_COST_UNKNOWN_MARKER = "metered_settle_retry:cost-unknown: "

/**
 * A CANCEL's decision, written in the same UPDATE that cancelled the run: its
 * text call had already stopped responding, with no cost recorded, so its hold
 * is returned as a dead run's is (`lib/cancel-dead-text-call.ts`, the only
 * writer). The cancelled-hold sweep reads it to finish a return the cancel
 * began and could not complete — by this decision, never by a new look at the
 * run. Not a {@link MeteredSweepMark}: it says how the run ends, not what a
 * sweep confirmed of its cost, and {@link meteredSweepMark} reads it as "none".
 */
export const METERED_DEAD_AT_CANCEL_MARKER = "metered_settle_retry:dead-at-cancel: "

const METERED_RETRY_MARKER = "metered_settle_retry: "

/** What the sweep has confirmed of a metered job across ticks: billed, cost unknown, or neither. */
export type MeteredSweepMark = "none" | "billed" | "cost-unknown"

/** Every mark a row can carry: what a sweep confirmed, or the cancel's decision. */
type RowMark = MeteredSweepMark | "dead-at-cancel"

const MARKER_OF: Readonly<Record<RowMark, string>> = {
  none: METERED_RETRY_MARKER,
  billed: METERED_BILLED_MARKER,
  "cost-unknown": METERED_COST_UNKNOWN_MARKER,
  "dead-at-cancel": METERED_DEAD_AT_CANCEL_MARKER,
}

/**
 * The `reconcile_last_error` a metered sweep retry (or a dead run's cancel)
 * writes. `true` is the billed mark and `false` none (what every older caller
 * passes).
 */
export function meteredSweepMarker(why: string, mark: boolean | RowMark): string {
  const kind: RowMark = mark === true ? "billed" : mark === false ? "none" : mark
  return `${MARKER_OF[kind]}${why}`.slice(0, 500)
}

/** The mark an earlier tick left on the row. */
export function meteredSweepMark(reconcileLastError: string | null | undefined): MeteredSweepMark {
  if (typeof reconcileLastError !== "string") return "none"
  if (reconcileLastError.startsWith(METERED_BILLED_MARKER)) return "billed"
  if (reconcileLastError.startsWith(METERED_COST_UNKNOWN_MARKER)) return "cost-unknown"
  return "none"
}

/** Did an earlier sweep tick confirm this job metered + billed? */
export function meteredBilledConfirmed(reconcileLastError: string | null | undefined): boolean {
  return meteredSweepMark(reconcileLastError) === "billed"
}

/** Did the cancel that ended this job find its text call already dead ({@link METERED_DEAD_AT_CANCEL_MARKER})? */
export function deadAtCancel(reconcileLastError: string | null | undefined): boolean {
  return typeof reconcileLastError === "string" && reconcileLastError.startsWith(METERED_DEAD_AT_CANCEL_MARKER)
}

/** Did an earlier tick confirm this job billed OR cost unknown — a hold never refunded on a guess? */
export function meteredHoldKept(reconcileLastError: string | null | undefined): boolean {
  return meteredSweepMark(reconcileLastError) !== "none"
}

/**
 * Bump a sweepable job's `reconcile_attempts` (CAS on `FAILABLE_STATUSES`, so
 * a job another writer finished is left alone — or on `statuses` when the
 * caller sweeps another state: the cancelled-hold sweep passes `cancelled`,
 * R38, without which its counter would never reach the cap) — what makes every retry
 * advance toward {@link METERED_SWEEP_MAX_ATTEMPTS}. Core and impl-free, so a
 * caller whose Cloud implementation could not even load can still bump.
 * `mark` writes the billed mark (`true` / `"billed"`), the cost-unknown mark or
 * a cancel's dead-at-cancel mark (kept across its retries), which later ticks
 * read. Never throws.
 */
export async function bumpMeteredSweepAttempts(
  jobId: string,
  attempts: number,
  why: string,
  mark: boolean | RowMark = false,
  statuses: readonly string[] = FAILABLE_STATUSES,
): Promise<void> {
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ reconcile_attempts: attempts, reconcile_last_error: meteredSweepMarker(why, mark) })
      .eq("id", jobId)
      .in("status", [...statuses])
    if (error) console.error(`[llm-billing] sweep: could not bump reconcile_attempts on job ${jobId}: ${error.message}`)
  } catch (err) {
    console.error(`[llm-billing] sweep: could not bump reconcile_attempts on job ${jobId}:`, err)
  }
}
