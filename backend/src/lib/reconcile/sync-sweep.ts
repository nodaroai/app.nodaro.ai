import { FAILABLE_STATUSES, markJobFailed, markJobFailedDetailed } from "../job-failure.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { returnSweptMeteredHolds, settleSweptMeteredLlmJob } from "../llm-billing.js"
import { meteredSweepReturnsUnknownCost } from "../app-settings.js"
import { insertAppReport } from "../app-reports.js"
import { supabase } from "../supabase.js"
import { HEARTBEAT_SYNC_KIND } from "./types.js"
import { METERED_SWEEP_MAX_ATTEMPTS, bumpMeteredSweepAttempts, meteredSweepMark } from "./metered-sweep-attempts.js"

/**
 * How many passes in a row the live sweep's return may find its pinned flip
 * refused (an error) or missed on a row still as the scan read it, before it
 * gives the return up for that job: one report, then the setting-off rule (the
 * hold charged whole through the cap's own path). A miss with a real cause — a
 * beat, a restamp, a finalizer, a billed answer, another writer — changes the
 * row, so it never counts toward this, and the cron stops reaching a live or
 * finished row anyway. Three: one pass for a transient database error, one
 * more to be sure, and the third is a cause that will not clear (a filter the
 * database refuses, a billing shape the settle reads as unbilled and the pin as
 * billed), on every pass in every process.
 */
export const RETURNED_FLIP_RETRIES = 3

/**
 * What a person reads on a job this sweep failed: it stopped on our side, it
 * was not finished, and the credits it held came back (`refundReservedCreditsForJob`
 * below) — a metered call whose cost was never recorded included, once its
 * holds are confirmed returned at the attempt cap (`returned`, `returnSweptJob`).
 * The machine tag beside it stays
 * `reconcile_last_error: "reconcile_no_recovery"`. The MCP job tools read it
 * as retryable and as no credits or quota problem (`__tests__/sync-sweep.test.ts`
 * holds both).
 */
export const SWEPT_JOB_MESSAGE =
  "This run was interrupted on our side and could not be finished. Any credits it held were returned. Please run it again."

/**
 * What a person reads on a job this sweep failed after settling its metered
 * charge (`settleSweptMeteredLlmJob` answered `"settled"`): charged at the
 * actual, the hold committed whole, or the hold charged whole at the attempt
 * cap — one answer for all three, so no sentence about how much was charged is
 * true for every one of them, and nothing was refunded. It says nothing about
 * credits. The MCP job tools read it as retryable and as no credits or quota
 * problem (`__tests__/sync-sweep.test.ts`).
 */
export const SWEPT_SETTLED_JOB_MESSAGE = "This run was interrupted on our side and could not be finished. Please run it again."

export interface StuckJobRow {
  id: string
  provider_kind: string | null
  reconcile_attempts: number
  /**
   * The row's `reconcile_last_error`: carries the metered sweep's billed marker
   * across ticks. REQUIRED — every scan that sweeps a row reads the column, so
   * a lane that forgot it cannot quietly drop the marker (and refund a job an
   * earlier tick confirmed billed). `null` only when the row has none.
   */
  reconcile_last_error: string | null
  /**
   * The row's call stamp and finalize claim AS THE SCAN READ THEM: the live
   * sweep's return pins its flip to them, so a beat, a restamp or a finalizer
   * since the read makes the flip miss and nothing is returned on that pass.
   * REQUIRED, for the same reason as `reconcile_last_error`. `null` only when
   * the row has none.
   */
  provider_call_started_at: string | null
  finalize_claimed_at: string | null
}

/**
 * Mark a stale `processing` / `pending` row failed + refund reserved credits.
 * Used for: sync providers whose route handler crashed mid-call, and any job
 * past threshold with `provider_task_id IS NULL` (no upstream task to recover).
 *
 * CAS-guarded by `markJobFailed` on `FAILABLE_STATUSES` so ANY terminal state
 * set by a concurrent writer in the SELECT→UPDATE window is preserved — not
 * just `cancelled`. A bare `.neq("status","cancelled")` would still trample a
 * job that the worker just flipped to `completed` (committing its credits) to
 * `failed`, orphaning its output_data. The same guard is now what keeps this
 * sweep — the 30-minute "no provider task" one, the sweep that would otherwise
 * kill a held job — off a `pending_review` row (spec D11). If 0 rows are
 * updated, skip the refund (`refundReservedCreditsForJob` is idempotent via its
 * own CAS on `usage_logs.status='reserved'`, but the early skip avoids a
 * needless DB roundtrip).
 */
export async function sweepStaleSyncJob(
  job: StuckJobRow,
  /** `noReturn`: this job's return was given up (`returnSweptJob`) — the setting-off rule, whatever the setting. */
  opts: { noReturn?: boolean } = {},
): Promise<void> {
  // R59 / R60 / D10: a billed METERED LLM hold is settled — at its actual,
  // from the row's ledger — BEFORE the terminal flip, so a failed commit
  // leaves the job sweepable (attempts bumped) rather than a failed job whose
  // hold nothing ever revisits; a call that started with nothing billed
  // recorded keeps its hold to the attempt cap, where — with the setting below
  // on, this being a run interrupted on our side — the hold is returned
  // (`returned`: `returnSweptJob` below — a pinned flip, each hold returned and
  // what moved reported), and is charged whole as before with it off. Every
  // other job (and every job without credits) goes on exactly as before.
  //
  // `liveSweep` asks for those cap rules (the return, the actual first at the
  // cap, a report for every whole hold); the cancelled-hold sweep never does.
  // They run only for a row of HEARTBEAT_SYNC_KIND — the job of a text call,
  // streamed or not, that the heartbeat watched: only the heartbeat writes that
  // kind (`lib/live-stream-heartbeat.ts`, which lists what is not watched) — and
  // only while the app setting `metered_sweep_return_unknown_cost` is on: one
  // row every process sweeping this database reads, so they all flip together.
  // Whether one of the job's calls had answered plays no part: a cost on record
  // is charged, and with none the hold is returned. Every other row keeps the
  // rule as it was: a job whose call started while the setting was off or in a
  // process without the heartbeat, a job whose calls are not made in the request
  // that stamped it (a worker's, a plugin's to a supplier of its own), and every
  // row while the setting is off (the default, and on any read that fails).
  // Switch it on only after every process that sweeps this database runs this
  // code, so no older sweep charges whole a hold this one returns.
  const liveSweep = !opts.noReturn && job.provider_kind === HEARTBEAT_SYNC_KIND && (await meteredSweepReturnsUnknownCost())
  const metered = await settleSweptMeteredLlmJob(job, liveSweep ? { liveSweep: true } : {})
  if (metered === "retry") {
    console.log(`[reconcile/sync-sweep] job ${job.id}: metered settle pending — kept sweepable (attempt ${job.reconcile_attempts + 1})`)
    return
  }

  if (metered === "returned") return returnSweptJob(job)

  const flipped = await markJobFailed(job.id, {
    error_message: metered === "settled" ? SWEPT_SETTLED_JOB_MESSAGE : SWEPT_JOB_MESSAGE,
    reconcile_attempts: job.reconcile_attempts + 1,
    reconcile_last_error: "reconcile_no_recovery",
  })

  if (!flipped) {
    console.log(`[reconcile/sync-sweep] job ${job.id} no longer in sweepable state (cancelled, completed or held)`)
    return
  }

  // A settled job's metered holds are committed already, so this refunds only
  // what is still reserved — for every non-metered job, exactly as before.
  await refundReservedCreditsForJob(job.id)
  console.log(
    `[reconcile/sync-sweep] swept job ${job.id} (kind=${job.provider_kind ?? "null"}, attempts=${job.reconcile_attempts + 1})`,
  )
}

/**
 * The live sweep's return of a cost-unknown hold (verdict `returned`), in an
 * order in which nothing a person or an admin reads is ever false:
 *  1. the flip, pinned to the call stamp and finalize claim the scan read
 *     (`whileStampsAre`) and to a row that still records no billed call
 *     (`whileNothingBilled`): a beat of the call's heartbeat, a restamp, a
 *     finalizer, or a route that recorded its billed answer since the settle's
 *     read makes it miss, and nothing is returned this pass. It writes the
 *     sentence that makes no claim about credits, true whatever follows;
 *  2. the holds (`returnSweptMeteredHolds`): the row's billing is read again
 *     — billed since the flip, the hold is charged at its actual (or whole),
 *     never refunded — otherwise each metered hold is refunded, then every
 *     other hold; each hold is reported once, by where it ended in this pass
 *     (a hold another writer committed meanwhile as that writer's charge,
 *     never as returned);
 *  3. only when this pass returned every metered hold of the job, and
 *     nothing of it is still held, the sentence is rewritten — through the
 *     failure funnel, on the failed row, pinned to the same stamps — to the
 *     one that says its credits were returned. A rewrite that fails leaves the
 *     claim-free sentence, still true.
 */
async function returnSweptJob(job: StuckJobRow): Promise<void> {
  const attempts = job.reconcile_attempts + 1
  const stamps = { providerCallStartedAt: job.provider_call_started_at, finalizeClaimedAt: job.finalize_claimed_at }
  const outcome = await markJobFailedDetailed(job.id, {
    error_message: SWEPT_SETTLED_JOB_MESSAGE,
    reconcile_attempts: attempts,
    reconcile_last_error: "reconcile_no_recovery",
    whileStampsAre: stamps,
    whileNothingBilled: true,
  })
  if (outcome !== "flipped") return returnFlipMissed(job, attempts, outcome)
  const { allReturned } = await returnSweptMeteredHolds(job.id, attempts)
  if (allReturned) {
    await markJobFailed(job.id, {
      from: ["failed"],
      error_message: SWEPT_JOB_MESSAGE,
      reconcile_attempts: attempts,
      reconcile_last_error: "reconcile_no_recovery",
      whileStampsAre: stamps,
    })
  }
  console.log(`[reconcile/sync-sweep] returned job ${job.id}'s hold (kind=${job.provider_kind ?? "null"}, attempts=${attempts}, all returned: ${allReturned})`)
}

/**
 * The return's pinned flip did not land. Counted (the job's attempts advance,
 * its mark kept), so it never spins unseen. A miss on a row that changed since
 * the scan read it (another stamp or claim, no longer live) has a real cause
 * and is only counted: nothing is returned this pass. An error, or a miss on a
 * row still as read, is a cause that may not clear; once that has happened
 * {@link RETURNED_FLIP_RETRIES} passes past the cap, the return is given up for
 * the job — one admin report, then the setting-off rule (the hold charged
 * whole through the cap's own path, the sentence that claims nothing about
 * credits), so the job ends.
 */
async function returnFlipMissed(job: StuckJobRow, attempts: number, outcome: "missed" | "error"): Promise<void> {
  await bumpMeteredSweepAttempts(job.id, attempts, `the return's flip ${outcome === "error" ? "was refused" : "matched no row"}`, meteredSweepMark(job.reconcile_last_error))
  let unchanged = false
  if (outcome === "missed") {
    try {
      const { data } = await supabase.from("jobs").select("status, provider_call_started_at, finalize_claimed_at").eq("id", job.id).maybeSingle()
      const row = data as { status?: unknown; provider_call_started_at?: unknown; finalize_claimed_at?: unknown } | null
      unchanged =
        row !== null &&
        (FAILABLE_STATUSES as readonly unknown[]).includes(row.status) &&
        (row.provider_call_started_at ?? null) === job.provider_call_started_at &&
        (row.finalize_claimed_at ?? null) === job.finalize_claimed_at
    } catch {
      unchanged = false
    }
  }
  const lastRetry = METERED_SWEEP_MAX_ATTEMPTS + RETURNED_FLIP_RETRIES - 1
  if ((outcome === "error" || unchanged) && attempts >= lastRetry) {
    if (attempts === lastRetry) {
      console.error(`[reconcile/sync-sweep] ALERT: job ${job.id}: the return's flip ${outcome === "error" ? "was refused" : "missed a row still as read"} ${RETURNED_FLIP_RETRIES} passes in a row — giving the return up: the setting-off rule`)
      await insertAppReport({
        node: "llm-billing-sweep",
        kind: "metered-return-flip-gave-up",
        severity: "error",
        title: `Metered LLM job ${job.id}: the sweep could not fail it to return its hold (${outcome === "error" ? "its write was refused" : "its write matched no row, the row unchanged"}) ${RETURNED_FLIP_RETRIES} passes in a row — its hold is charged whole instead`,
        payload: { why: outcome, attempts, retries: RETURNED_FLIP_RETRIES },
        jobId: job.id,
      })
    }
    return sweepStaleSyncJob({ ...job, reconcile_attempts: attempts }, { noReturn: true })
  }
  console.log(`[reconcile/sync-sweep] job ${job.id}: the return's flip ${outcome === "error" ? "was refused" : outcome === "missed" && unchanged ? "missed a row still as read" : "missed (the row changed: a beat, a restamp, a finalizer, a billed answer, or another writer)"} — counted, nothing returned this pass`)
}
