/**
 * The cancel of a run whose text call had ALREADY stopped responding.
 *
 * A cancel never returns the metered hold of a call that started: the call may
 * still answer, and the model bills it whatever we do, so giving the hold back
 * would give an answer away (`settleMeteredHoldsBeforeCancel`; when nothing
 * settles it, the cancelled-hold sweep charges it whole). A run that was dead
 * before its owner cancelled it is no such case. No answer is coming, and the
 * live sweep would have returned its hold had nobody pressed Cancel. So it is
 * cancelled here, and its credits come back.
 *
 * Dead is what the row says at the moment of the cancel, decided by ONE UPDATE
 * that cancels it only while all of this holds — the live sweep's own terms
 * (`lib/reconcile/sync-sweep.ts`):
 *  - it carries the watched kind (`HEARTBEAT_SYNC_KIND`): its text calls were
 *    watched by the heartbeat, which alone writes that kind
 *    (`lib/live-stream-heartbeat.ts`, which lists what is not watched);
 *  - its last beat is older than that kind's stale threshold;
 *  - it records no billed call, and no earlier pass of the sweep confirmed one;
 *  - it is live, no finalizer holds it, and it is the caller's own.
 * Whether one of its calls had answered plays no part, as it plays none in the
 * sweep: with a cost on record the run is charged, and with none nobody can
 * say any more what it cost. A beat, a recorded cost, a completion or a failure
 * that lands before that write makes it match nothing, and the cancel goes on
 * by its usual rule. It also asks for the app setting the live sweep asks for
 * (`metered_sweep_return_unknown_cost`): with it off, or unreadable, a dead
 * run is not returned by anyone, and every cancel is the usual one.
 *
 * The same write leaves the decision on the row
 * (`METERED_DEAD_AT_CANCEL_MARKER`), so what happens later never changes it:
 * when the return below does not finish — a refund that is not confirmed, a
 * process that ends in between — the cancelled-hold sweep finishes it
 * ({@link finishDeadTextCallReturn}) without judging the run again.
 *
 * What the person reads is true whatever follows. The cancelling write says
 * only that the run had stopped responding (`DEAD_RUN_CANCELLED_MESSAGE`). The
 * sentence that its credits were returned (`DEAD_RUN_RETURNED_MESSAGE`) is
 * written once every hold of the run is confirmed returned; a cost recorded
 * meanwhile is charged at its actual instead, and nothing is said to be back
 * (`returnSweptMeteredHolds`).
 *
 * What it loads up front stays small (supabase, the stop rule, the sweep's
 * thresholds, the two sentences): every cancel loads it, and all but a dead
 * run's need nothing more.
 */
import { DEAD_RUN_CANCELLED_MESSAGE, DEAD_RUN_RETURNED_MESSAGE } from "@nodaro/render-rules"
import { supabase } from "./supabase.js"
import { UNSENT_FILTER_COLUMNS, withUnsentFilters } from "./stop-rule.js"
import { HEARTBEAT_SYNC_KIND, STALE_THRESHOLD_MS, callStampIsStale } from "./reconcile/types.js"

/** A live job as a cancel read it: its id, and the two columns that say when its call last gave a sign of life. */
export interface CancelledCallRow {
  readonly id: string
  readonly provider_kind?: unknown
  readonly provider_call_started_at?: unknown
}

/** Whether the row, as read, says its watched text call is past the sweep's threshold. Pure. */
function readsAsDead(row: CancelledCallRow, nowMs: number): boolean {
  return (
    row.provider_kind === HEARTBEAT_SYNC_KIND &&
    typeof row.provider_call_started_at === "string" &&
    callStampIsStale({ provider_kind: row.provider_kind, provider_call_started_at: row.provider_call_started_at }, nowMs)
  )
}

/**
 * Cancel those of `rows` (the caller's live jobs, as its cancel read them)
 * whose text call is dead, and return the credits they held. Answers the ids
 * it cancelled: finished, nothing more to do for them but refresh the kept
 * balance. Every other row is untouched and goes on by the cancel's usual
 * rule. A row that does not read as dead costs nothing: no query is made.
 * Never throws.
 */
export async function cancelDeadTextCalls(rows: readonly CancelledCallRow[], userId: string): Promise<string[]> {
  // Read before anything is awaited: a slow setting read can only make the
  // cutoff older, never call a run dead that was not when the cancel began.
  const nowMs = Date.now()
  const ids = rows.filter((row) => readsAsDead(row, nowMs)).map((row) => row.id)
  if (ids.length === 0) return []
  let cancelled: Array<{ id: string; attempts: number }>
  try {
    const { hasCredits } = await import("./config.js")
    if (!hasCredits()) return []
    const { meteredSweepReturnsUnknownCost } = await import("./app-settings.js")
    if (!(await meteredSweepReturnsUnknownCost())) return []
    cancelled = await cancelWhileDead(ids, userId, nowMs)
  } catch (err) {
    console.error(`[cancel-dead-call] could not tell whether ${ids.join(",")} had stopped responding — cancelled by the usual rule:`, err)
    return []
  }
  // From here on they ARE cancelled: whatever fails below is logged, and the
  // cancelled-hold sweep finishes a return that did not.
  await Promise.all(cancelled.map((job) => endCancelledRun(job.id, job.attempts)))
  return cancelled.map((job) => job.id)
}

/** The one write that decides: cancels each of `ids` that is dead as it stands now, and says so on the row. */
async function cancelWhileDead(ids: readonly string[], userId: string, nowMs: number): Promise<Array<{ id: string; attempts: number }>> {
  const { FAILABLE_STATUSES, NOTHING_BILLED_COLUMNS, NOTHING_BILLED_FILTER } = await import("./job-failure.js")
  const { METERED_BILLED_MARKER, meteredSweepMarker } = await import("./reconcile/metered-sweep-attempts.js")
  const { videoRouteSchemaReady } = await import("./video-route-schema.js")
  const lastBeatBefore = new Date(nowMs - STALE_THRESHOLD_MS[HEARTBEAT_SYNC_KIND]).toISOString()
  const { data, error } = await withUnsentFilters(
    supabase
      .from("jobs")
      .update({
        status: "cancelled",
        error_message: DEAD_RUN_CANCELLED_MESSAGE,
        reconcile_last_error: meteredSweepMarker("its text call had stopped responding, with no cost recorded, when it was cancelled", "dead-at-cancel"),
      })
      .in("id", [...ids])
      .eq("user_id", userId)
      .in("status", [...FAILABLE_STATUSES])
      .eq("provider_kind", HEARTBEAT_SYNC_KIND)
      .lt("provider_call_started_at", lastBeatBefore)
      .is("finalize_claimed_at", null)
      .or(NOTHING_BILLED_FILTER)
      // A pass of the sweep that only counts the row between the read and this
      // write leaves it as dead as it was; one that confirmed it billed does not.
      .or(`reconcile_last_error.is.null,reconcile_last_error.not.like.${METERED_BILLED_MARKER.trimEnd()}*`),
    await videoRouteSchemaReady(),
    // Every column the three `or` filters read is returned too (UNSENT_FILTER_COLUMNS says why).
  ).select(`id, reconcile_attempts, reconcile_last_error, ${NOTHING_BILLED_COLUMNS}, ${UNSENT_FILTER_COLUMNS}`)
  if (error) {
    console.error(`[cancel-dead-call] could not cancel ${ids.join(",")} as stopped responding — cancelled by the usual rule: ${error.message}`)
    return []
  }
  return ((data ?? []) as Array<{ id: string; reconcile_attempts?: unknown }>).map((row) => ({
    id: row.id,
    attempts: typeof row.reconcile_attempts === "number" ? row.reconcile_attempts : 0,
  }))
}

/** What every cancelled run gets — its conversation step, its lane, its side holds — and the return of its own holds. Never throws. */
async function endCancelledRun(jobId: string, attempts: number): Promise<void> {
  void import("./mcp/flows/hydrate.js").then((m) => m.hydrateFlowNodeForJob(jobId)).catch(() => undefined)
  try {
    await (await import("./concurrency-lanes/withdraw.js")).withdrawFromLane(jobId)
    const allReturned = await returnHolds(jobId, attempts)
    const { settleSideHoldsAfterFlip } = await import("./llm-side-hold.js")
    await settleSideHoldsAfterFlip([jobId])
    console.warn(`[cancel-dead-call] job ${jobId} was cancelled after its text call had stopped responding (credits returned: ${allReturned})`)
  } catch (err) {
    console.error(`[cancel-dead-call] job ${jobId} was cancelled, and what follows its cancel did not finish — left to the sweep:`, err)
  }
}

/** Return the run's holds; when every one is confirmed returned, the run says so. Answers whether they were. */
async function returnHolds(jobId: string, attempts: number): Promise<boolean> {
  const { returnSweptMeteredHolds } = await import("./llm-billing.js")
  const { allReturned } = await returnSweptMeteredHolds(jobId, attempts, { by: "cancel" })
  if (!allReturned) return false
  const { error } = await supabase.from("jobs").update({ error_message: DEAD_RUN_RETURNED_MESSAGE }).eq("id", jobId).eq("status", "cancelled")
  if (error) console.warn(`[cancel-dead-call] job ${jobId}: its credits were returned, but its sentence could not say so: ${error.message}`)
  return true
}

/**
 * The cancelled-hold sweep's half: a run cancelled as dead still holds
 * credits (its cancel's process ended, or a refund was not confirmed). The
 * return is asked again, by the decision the cancel wrote; a pass that still
 * does not finish is counted, the decision kept for the next one.
 */
export async function finishDeadTextCallReturn(jobId: string, attempts: number): Promise<void> {
  if (await returnHolds(jobId, attempts)) return
  const { bumpMeteredSweepAttempts } = await import("./reconcile/metered-sweep-attempts.js")
  await bumpMeteredSweepAttempts(jobId, attempts, "its return is not confirmed yet", "dead-at-cancel", ["cancelled"])
}
