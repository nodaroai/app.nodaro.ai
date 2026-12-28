import { supabase } from "../supabase.js"
import { HEARTBEAT_SYNC_KIND, type ProviderKind } from "./types.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "../job-status.js"
import { noteSlotWaitColumnError, slotWaitColumnAbsent } from "../jobs-slot-wait-column.js"
import { noteSyncCallJob } from "../sync-call-jobs.js"

/**
 * The heartbeat's own kind ({@link HEARTBEAT_SYNC_KIND}) makes a job's hold
 * returnable by the live sweep, so it must mean "a heartbeat watches this
 * job's calls": only {@link switchToHeartbeatKind} writes it. The generic stamps
 * below refuse it at run time — whoever asks: a plugin (the toolkit takes the kind as
 * a plain string), or code that holds a `ProviderKind` it did not write. (Their
 * kind parameter stays `ProviderKind`: the worker handlers pass kinds their
 * providers name, typed as the whole union.) `live-stream-heartbeat-sites.test.ts`
 * holds that no other code writes the kind.
 *
 * True — and logged — when a generic stamp was asked for the heartbeat's kind.
 */
function refusesHeartbeatKind(writer: string, jobId: string, kind: string): boolean {
  if (kind !== HEARTBEAT_SYNC_KIND) return false
  console.error(`[reconcile/persistence] ${writer} refused job ${jobId}: kind ${kind} is written only by the heartbeat of a text call`)
  return true
}

/**
 * Returns a callback that persists `provider_kind` + `provider_task_id` +
 * `provider_call_started_at` on the job row when the provider client gets a
 * taskId from `createTask`. Best-effort — a failed DB write never throws, so
 * the in-progress provider call always proceeds. `modelKind` is the kind the
 * run's model stands for; a runner that made its task somewhere else says
 * where (`withTaskKind`), and that is what is saved.
 */
export function makeOnTaskCreated(
  jobId: string,
  modelKind: ProviderKind,
): (taskId: string, runnerKind?: ProviderKind) => Promise<void> {
  return async (taskId: string, runnerKind?: ProviderKind) => {
    const kind = runnerKind ?? modelKind
    if (refusesHeartbeatKind("makeOnTaskCreated", jobId, kind)) return
    try {
      await supabase
        .from("jobs")
        .update({
          provider_kind: kind,
          provider_task_id: taskId,
          provider_call_started_at: new Date().toISOString(),
        })
        .eq("id", jobId)
    } catch (err) {
      console.warn(
        `[reconcile/persistence] makeOnTaskCreated DB write failed for job ${jobId} kind ${kind}:`,
        err instanceof Error ? err.message : err,
      )
    }
  }
}

/**
 * Called directly by sync HTTP routes right after credit reservation and
 * before the upstream call. No taskId — sync APIs don't expose one. Same
 * best-effort contract as `makeOnTaskCreated`.
 *
 * Under `anthropic-sync` the job is noted on the request ({@link noteSyncCallJob}):
 * the text calls the request makes from here on are watched for it.
 */
export async function markProviderCallStart(
  jobId: string,
  kind: ProviderKind,
): Promise<void> {
  if (refusesHeartbeatKind("markProviderCallStart", jobId, kind)) return
  if (kind === "anthropic-sync") noteSyncCallJob(jobId)
  try {
    await supabase
      .from("jobs")
      .update({
        provider_kind: kind,
        provider_call_started_at: new Date().toISOString(),
      })
      .eq("id", jobId)
  } catch (err) {
    console.warn(
      `[reconcile/persistence] markProviderCallStart DB write failed for job ${jobId} kind ${kind}:`,
      err instanceof Error ? err.message : err,
    )
  }
}

/**
 * R38: {@link markProviderCallStart} as a CAS on the live statuses — what a
 * SYNCHRONOUS metered LLM route stamps immediately before its call. A job a
 * user cancelled between the route's reserve and this stamp is NOT stamped
 * (`not-live`), so the route never sends the call (a cancel that found no stamp
 * refunded the hold; an unconditional stamp then let the call run free).
 * `error` — the write failed: the route must not call either (a later cancel
 * would read "not started" and refund a call in flight). Never throws.
 * A job started under `anthropic-sync` is noted on the request, as in
 * {@link markProviderCallStart}.
 */
export async function markProviderCallStartIfLive(
  jobId: string,
  kind: ProviderKind,
): Promise<"started" | "not-live" | "error"> {
  // Refused as an error: the caller must not send the call (its contract for "not stamped").
  if (refusesHeartbeatKind("markProviderCallStartIfLive", jobId, kind)) return "error"
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({
        provider_kind: kind,
        provider_call_started_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .in("status", [...SYNC_CALL_LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[reconcile/persistence] markProviderCallStartIfLive DB write failed for job ${jobId} kind ${kind}: ${error.message}`)
      return "error"
    }
    if (!Array.isArray(data) || data.length === 0) return "not-live"
    if (kind === "anthropic-sync") noteSyncCallJob(jobId)
    return "started"
  } catch (err) {
    console.warn(
      `[reconcile/persistence] markProviderCallStartIfLive DB write failed for job ${jobId} kind ${kind}:`,
      err instanceof Error ? err.message : err,
    )
    return "error"
  }
}

/** The statuses a sync call's start may be stamped on: in flight and not parked on a reviewer. */
const SYNC_CALL_LIVE_STATUSES: readonly string[] = IN_FLIGHT_JOB_STATUSES.filter((s) => !isParkedJobStatus(s))

/**
 * The start of a synchronous LLM call the heartbeat watches
 * (`lib/live-stream-heartbeat.ts`): switches the row from `anthropic-sync` to
 * {@link HEARTBEAT_SYNC_KIND} and stamps `provider_call_started_at` now, in one
 * compare-and-set on a live row still under `anthropic-sync`. Only code that
 * runs the heartbeat writes that kind, so a row carrying it is a fact that a
 * heartbeat was watching its call — what the live sweep's return requires.
 * A row cancelled or finished first, one another lane owns, or one never
 * stamped is left as it is (`"not-switched"`): it keeps `anthropic-sync`'s
 * rule. Nothing else is written. Never throws (`"error"`: logged).
 */
export async function switchToHeartbeatKind(jobId: string): Promise<"switched" | "not-switched" | "error"> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({ provider_kind: HEARTBEAT_SYNC_KIND, provider_call_started_at: new Date().toISOString() })
      .eq("id", jobId)
      .eq("provider_kind", "anthropic-sync")
      .in("status", [...SYNC_CALL_LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[reconcile/persistence] switchToHeartbeatKind DB write failed for job ${jobId}: ${error.message}`)
      return "error"
    }
    return Array.isArray(data) && data.length > 0 ? "switched" : "not-switched"
  } catch (err) {
    console.warn(
      `[reconcile/persistence] switchToHeartbeatKind DB write failed for job ${jobId}:`,
      err instanceof Error ? err.message : err,
    )
    return "error"
  }
}

/**
 * Liveness refresh for a synchronous LLM call the heartbeat watches
 * (`lib/live-stream-heartbeat.ts`): moves `provider_call_started_at` to now on
 * a row that is still live under `anthropic-sync` or {@link HEARTBEAT_SYNC_KIND},
 * and touches nothing else.
 *
 * A compare-and-set, never an overwrite, like {@link refreshPreTaskSentinel}:
 *  - the live statuses ({@link markProviderCallStartIfLive}'s): a cancelled,
 *    finished or held row is never made to look live again;
 *  - `provider_kind` one of those two: the row the route stamped
 *    (`anthropic-sync`, which it keeps while the setting is off) or the one
 *    the heartbeat switched when it started (the watched kind, setting on).
 *    Only the heartbeat's own job id is ever passed, so no other call's row
 *    is touched. A row with no stamp (no kind) stays unstamped, so a call that
 *    never started never reads as started, and a row another lane owns keeps
 *    its own threshold and recovery.
 * The billing ledger column (and the pre-call marker it can carry) is never
 * written. Best-effort: a failed write is logged and never thrown into the
 * call — the next beat retries.
 */
export async function refreshLiveSyncCallStamp(jobId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ provider_call_started_at: new Date().toISOString() })
      .eq("id", jobId)
      .in("provider_kind", ["anthropic-sync", HEARTBEAT_SYNC_KIND])
      .in("status", [...SYNC_CALL_LIVE_STATUSES])
    if (error) {
      console.warn(`[reconcile/persistence] refreshLiveSyncCallStamp DB write failed for job ${jobId}: ${error.message}`)
    }
  } catch (err) {
    console.warn(
      `[reconcile/persistence] refreshLiveSyncCallStamp DB write failed for job ${jobId}:`,
      err instanceof Error ? err.message : err,
    )
  }
}

/**
 * Liveness refresh for the worker's pickup sentinel: moves
 * `provider_call_started_at` to now on a row that is STILL `processing` under
 * `provider_kind = "pre-task"`, and touches nothing else.
 *
 * A compare-and-set, never an overwrite — each guard protects a different lane:
 *  - `provider_kind = "pre-task"`: a row a handler has moved on to a real kind
 *    (`makeOnTaskCreated` / `markProviderCallStart`) keeps that kind's
 *    threshold and recovery path; writing `pre-task` back would turn an async
 *    recovery into fail + refund. A row whose sentinel was CLEARED
 *    (`tk.jobs.clearReconcileSentinel`, gvp/evp) stays null, so it stays on the
 *    90-minute orchestrator sweep that owns it.
 *  - `status = "processing"`: a terminal, cancelled or held (`pending_review`)
 *    row is never made to look live.
 *
 * Best-effort like its siblings: a failed write never throws into the handler
 * it is keeping alive — the next beat retries.
 */
export async function refreshPreTaskSentinel(jobId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ provider_call_started_at: new Date().toISOString() })
      .eq("id", jobId)
      .eq("provider_kind", "pre-task")
      .eq("status", "processing")
    if (error) {
      console.warn(`[reconcile/persistence] refreshPreTaskSentinel DB write failed for job ${jobId}: ${error.message}`)
    }
  } catch (err) {
    console.warn(
      `[reconcile/persistence] refreshPreTaskSentinel DB write failed for job ${jobId}:`,
      err instanceof Error ? err.message : err,
    )
  }
}

/**
 * Record a processing job's total ffmpeg-slot wait (`jobs.slot_wait_ms`, Track
 * 0.13): the workflow engine takes it off the node's clocks. Its own write,
 * gated on `status = "processing"` only — NOT on the pre-task sentinel — so a
 * job that has moved to a real provider kind (an async provider, then a
 * watermark ffmpeg) or cleared its sentinel (gvp/evp) is still credited.
 * Best-effort like its siblings.
 */
export async function recordJobSlotWait(jobId: string, totalMs: number): Promise<void> {
  // Before migration 451 reaches this database there is nothing to write.
  if (slotWaitColumnAbsent()) return
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ slot_wait_ms: Math.max(0, Math.round(totalMs)) })
      .eq("id", jobId)
      .eq("status", "processing")
    if (error && noteSlotWaitColumnError(error)) return
    if (error) {
      console.warn(`[reconcile/persistence] recordJobSlotWait DB write failed for job ${jobId}: ${error.message}`)
    }
  } catch (err) {
    console.warn(
      `[reconcile/persistence] recordJobSlotWait DB write failed for job ${jobId}:`,
      err instanceof Error ? err.message : err,
    )
  }
}

export { fireOnTaskCreated } from "./fire-on-task-created.js"
