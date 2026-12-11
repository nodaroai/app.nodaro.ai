/**
 * The reconcile of a followed Extend Video's stored provider task (decided
 * 2026-12-10; the record and its readers: `lib/extend-sent-task.ts`).
 *
 * The task's result is the RAW extension, never the deliverable: only the
 * extend's handler finishes it (stitch, store, settle), so no generic delivery
 * may take its row. `reconcileKieJob` (kie.ts) sends such a row here, first:
 *
 *  - another environment owns it (the record's `env`; a row with none is
 *    production's, as `lib/runtime-env.ts` reads a row with no environment:
 *    every environment's reconcile reads the one job database, but a queue and
 *    its workers are the environment's own), or a queue entry of this
 *    environment still holds the job (`stillQueued`: a live worker, a retry
 *    waiting, a stall re-pick about to run): HELD ({@link followedExtendIsHeld})
 *    — left alone, no attempt counted, its handler resumes the task
 *    (`workers/video-worker.ts`) — until the job's own declared budget has
 *    passed since its newest stamp; then it is failed and refunded
 *    ({@link leaveHeldExtend}), so no row is held forever;
 *  - no entry is left and the provider failed the task: failed and refunded,
 *    as every KIE lane's failed task is (kie.ts `failOrBumpPolled`);
 *  - no entry is left and the task is running or done (or cannot be read):
 *    the job is queued again ONCE to be finished ({@link requeueFollowedExtend});
 *    after that one, each look counts an attempt toward the exhaustion, which
 *    fails and refunds it.
 *
 * A job failed here may leave its provider task running: the provider can
 * still finish it and bill for it, and nothing delivers it (the user is
 * refunded; the platform carries that cost, as with a dead send).
 */
import { supabase } from "../supabase.js"
import { markJobFailed } from "../job-failure.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { declaredJobBudgetMs } from "../job-budget.js"
import { getRuntimeEnv, PRODUCTION_RUNTIME_ENV } from "../runtime-env.js"
import { bullEntryFields } from "../concurrency-lanes/columns.js"
import {
  EXTEND_RESUME_ONLY_KEY,
  EXTEND_SENT_KEY,
  EXTEND_VIDEO_JOB_TYPE,
  extendSentRecordOf,
  withExtendSentRecord,
  type ExtendSentRecord,
} from "../extend-sent-task.js"
import { bumpAttemptsOrExhaust } from "./bump-attempts.js"
import { stillQueued } from "./queue-entry.js"
import { MAX_ATTEMPTS } from "./types.js"
import { finalizeClaimIsFresh } from "../finalize-claim-hold.js"

/** The columns this module reads. */
export interface FollowedExtendRow {
  readonly id: string
  readonly provider_task_id: string | null
  readonly reconcile_attempts: number
  readonly input_data?: Record<string, unknown> | null
}

/** What the owner reads on a job failed because it was held past its budget (the alternate route's words for a row it could not read). */
export const EXTEND_HELD_PAST_BUDGET_MESSAGE = "This video could not be finished, and it will not be retried."

/** `reconcile_last_error` on a job failed because it was held past its budget. */
export const EXTEND_HELD_PAST_BUDGET_MARKER = "extend_held_past_budget"

/**
 * Whether a followed extend's job is someone else's to finish: another
 * environment owns it (its record names that environment; a row with none is
 * production's), or a queue entry of this environment still holds it
 * (`stillQueued`; a read that fails answers held). Nothing is written and no
 * attempt is counted.
 */
export async function followedExtendIsHeld(row: FollowedExtendRow): Promise<boolean> {
  const owner = extendSentRecordOf(row.input_data)?.env ?? PRODUCTION_RUNTIME_ENV
  if (owner !== getRuntimeEnv()) return true
  return stillQueued(row.id)
}

const epochMs = (iso: unknown): number | undefined => {
  if (typeof iso !== "string") return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : undefined
}

/**
 * The newest of a held job's stamps (the record's send and requeue, the
 * task's store or last resume), in epoch ms; undefined when it has none.
 */
function newestStamp(record: ExtendSentRecord | undefined, callStartedAt: unknown): number | undefined {
  const stamps = [epochMs(record?.sentAt), epochMs(record?.requeuedAt), epochMs(callStartedAt)].filter((ms): ms is number => ms !== undefined)
  return stamps.length > 0 ? Math.max(...stamps) : undefined
}

/**
 * The job's declared budget (`declaredJobBudgetMs`, the one its worker ran
 * under), from its own input, else from its record's provider, seconds and
 * resolution. Every followed provider declares one.
 */
function heldBudgetMs(input: Record<string, unknown> | null, record: ExtendSentRecord | undefined): number | undefined {
  return declaredJobBudgetMs(EXTEND_VIDEO_JOB_TYPE, input)
    ?? (record ? declaredJobBudgetMs(EXTEND_VIDEO_JOB_TYPE, { provider: record.provider, duration: record.addedSec, resolution: record.resolution }) : undefined)
}

/** Whether a held job is past its budget, counted from its newest stamp. */
function pastBudget(input: Record<string, unknown> | null, callStartedAt: unknown, now: number): boolean {
  const record = extendSentRecordOf(input)
  const stamp = newestStamp(record, callStartedAt)
  const budgetMs = heldBudgetMs(input, record)
  if (stamp === undefined || budgetMs === undefined) return false
  return now - stamp > budgetMs
}

const stampOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null)

/**
 * A held job (see {@link followedExtendIsHeld}) is left alone — no attempt
 * counted — until its declared budget has passed since its newest stamp (the
 * record's send or requeue, the task's store or last resume): by then every
 * step its worker runs has met its own kill ceiling, so nothing is still
 * finishing it. Each look reads the job afresh (the scan's copy may be minutes
 * old; a resume restamps it). A job past its budget is failed and refunded,
 * unless a finalizer holds a fresh claim on it (one is delivering it now, as
 * the cron's scan spares such a row), pinned to its task and to the call stamp
 * and finalize claim it was judged on, so a resume or a claim since then
 * keeps it. The provider task may still finish and bill; nothing delivers it.
 */
export async function leaveHeldExtend(row: FollowedExtendRow): Promise<void> {
  const taskId = row.provider_task_id
  if (!taskId) return
  const { data: fresh, error } = await supabase
    .from("jobs")
    .select("input_data, provider_call_started_at, finalize_claimed_at")
    .eq("id", row.id)
    .eq("status", "processing")
    .eq("provider_task_id", taskId)
    .maybeSingle()
  if (error) {
    console.warn(`[reconcile/extend-video] job ${row.id}: reading the held job failed (the next look tries again): ${error.message}`)
    return
  }
  if (!fresh) return
  const now = Date.now()
  const input = (fresh.input_data ?? null) as Record<string, unknown> | null
  if (!pastBudget(input, fresh.provider_call_started_at, now)) return
  if (finalizeClaimIsFresh(fresh.finalize_claimed_at, now)) return
  console.warn(`[reconcile/extend-video] job ${row.id}: held past its budget on task ${taskId} (no worker of this environment finished it); failing and refunding it — the provider task may still finish and bill`)
  const flipped = await markJobFailed(row.id, {
    error_message: EXTEND_HELD_PAST_BUDGET_MESSAGE,
    reconcile_last_error: EXTEND_HELD_PAST_BUDGET_MARKER,
    whileTaskIdIs: taskId,
    whileStampsAre: { providerCallStartedAt: stampOrNull(fresh.provider_call_started_at), finalizeClaimedAt: stampOrNull(fresh.finalize_claimed_at) },
  })
  if (flipped) await refundReservedCreditsForJob(row.id)
}

/** The job's own input as a queue payload: everything it was run with but the record. */
function resumePayload(input: Record<string, unknown> | null): Record<string, unknown> {
  if (!input) return {}
  const { [EXTEND_SENT_KEY]: _record, ...rest } = input
  return rest
}

/**
 * Queue a followed extend whose worker is gone once more, to finish its stored
 * task. The job is read again first (the scan's copy may be minutes old, and
 * the requeue writes its input back): one compare-and-set on that read (its
 * attempts and its task, on a `processing` row) marks the record `requeuedAt`
 * and counts an attempt, so one look wins and no job is queued twice. The
 * entry carries the job's own input (its model, which the pickup's privacy
 * checks read, and the prompt its first pickup judged, from the record), with
 * what the resume reads on top
 * (`EXTEND_RESUME_ONLY_KEY`: it has no request to send), and its BullMQ id is
 * stamped on the row (`lane_bull_job_id`), so `stillQueued` finds it by id. A
 * job already queued once counts an attempt instead, toward the exhaustion. An
 * add the queue refuses gives the mark back, for the next look; the attempt
 * it counted stays, so an add that keeps failing reaches the exhaustion, and a
 * look that would claim the last attempt exhausts instead.
 */
export async function requeueFollowedExtend(row: FollowedExtendRow): Promise<void> {
  const taskId = row.provider_task_id
  if (!taskId) {
    await bumpAttemptsOrExhaust(row.id, new Error("extend job holds no task to finish"))
    return
  }
  const { data: fresh, error: readError } = await supabase
    .from("jobs")
    .select("input_data, reconcile_attempts")
    .eq("id", row.id)
    .eq("status", "processing")
    .eq("provider_task_id", taskId)
    .maybeSingle()
  if (readError) {
    console.warn(`[reconcile/extend-video] job ${row.id}: reading it before the requeue failed (the next look tries again): ${readError.message}`)
    return
  }
  // Ended, or on another task, since the scan: nothing of this look's to do.
  if (!fresh) return
  const input = (fresh.input_data ?? null) as Record<string, unknown> | null
  const record = extendSentRecordOf(input)
  if (!record) {
    await bumpAttemptsOrExhaust(row.id, new Error(`extend task ${taskId} has no record of its run to finish it from`))
    return
  }
  if (record.requeuedAt !== undefined) {
    await bumpAttemptsOrExhaust(row.id, new Error(`extend task ${taskId} has no worker left to finish it, after its one requeue (${record.requeuedAt})`))
    return
  }
  const attempts = typeof fresh.reconcile_attempts === "number" ? fresh.reconcile_attempts : 0
  if (attempts + 1 >= MAX_ATTEMPTS) {
    await bumpAttemptsOrExhaust(row.id, new Error(`extend task ${taskId} could not be queued again to finish it`))
    return
  }
  const { data: claimed, error } = await supabase
    .from("jobs")
    .update({
      reconcile_attempts: attempts + 1,
      reconcile_last_error: "requeued_to_finish_extend",
      input_data: withExtendSentRecord(input, { ...record, requeuedAt: new Date().toISOString() }),
    })
    .eq("id", row.id)
    .eq("status", "processing")
    .eq("provider_task_id", taskId)
    .eq("reconcile_attempts", attempts)
    .select("id")
  if (error) console.warn(`[reconcile/extend-video] job ${row.id}: claiming the requeue failed: ${error.message}`)
  if (!claimed?.length) return
  let bullJobId: string | undefined
  try {
    const { videoQueue } = await import("../queue.js")
    const added = await videoQueue.add(EXTEND_VIDEO_JOB_TYPE, {
      ...resumePayload(input),
      // The text the first pickup judged for the job's privacy (its effective
      // prompt, not the stored one): the requeued pickup judges the same.
      ...(record.prompt !== undefined ? { prompt: record.prompt } : {}),
      jobId: row.id,
      provider: record.provider,
      // What the job's budget is sized on (`extend-video-budget.ts`).
      video: record.sourceUrl,
      duration: record.addedSec,
      resolution: record.resolution,
      [EXTEND_RESUME_ONLY_KEY]: true,
    })
    bullJobId = added?.id
    console.log(`[reconcile/extend-video] job ${row.id}: no worker left on task ${taskId}; queued again to finish it`)
  } catch (err) {
    console.warn(`[reconcile/extend-video] job ${row.id}: the queue refused the requeue; giving it back for the next look:`, err)
    await supabase
      .from("jobs")
      .update({ input_data: withExtendSentRecord(input, record) })
      .eq("id", row.id)
      .eq("status", "processing")
      .eq("provider_task_id", taskId)
      .eq("reconcile_attempts", attempts + 1)
    return
  }
  // Best effort: without the stamp, `stillQueued` scans for the entry instead.
  const entry = bullEntryFields("video-generation", bullJobId)
  if (Object.keys(entry).length === 0) return
  try {
    const { error: stampError } = await supabase
      .from("jobs")
      .update(entry)
      .eq("id", row.id)
      .eq("status", "processing")
      .eq("provider_task_id", taskId)
    if (stampError) console.warn(`[reconcile/extend-video] job ${row.id}: its new queue entry was not stamped on it: ${stampError.message}`)
  } catch (err) {
    console.warn(`[reconcile/extend-video] job ${row.id}: its new queue entry was not stamped on it:`, err)
  }
}
