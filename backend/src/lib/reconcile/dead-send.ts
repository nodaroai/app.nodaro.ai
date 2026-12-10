/**
 * A DEAD SEND (decided 2026-12-09): a video job whose send mark is set
 * (`video_send_started_at`, its paid submit began) but whose task id never came
 * back, on the default provider — still on the `pre-task` sentinel its worker
 * beats — and whose heartbeat has gone stale: the worker died between the
 * send and the task id, and nothing will finish the job. (A routed run is
 * judged by its route, never by this heartbeat.)
 *
 * The stop rule leaves a started job to finish, and a resume adopts it. A dead
 * send is adopted only while its worker is demonstrably alive (the heartbeat,
 * the rule a live render is adopted by — `pre-task-liveness.ts`). Once the
 * heartbeat is stale and there is still no task id, it is failed and refunded
 * at once through the failure funnel, released from its node like a
 * superseded cancel (so the crash recovery never maps it onto the re-run), and
 * the node or item runs fresh — instead of waiting for the 30-minute sweep and
 * failing the node.
 *
 * NEVER A ROW A WORKER IS ABOUT TO COMPLETE. The fail is pinned to the row as
 * it was judged: still `pre-task`, no task id, and the very stamp judged stale
 * (`whilePreTaskStampIs`). Every writer that shows a worker alive rewrites the
 * stamp — a beat (60 s), a BullMQ re-pick's pickup, the task id's own write
 * (`makeOnTaskCreated` stamps the call start with it) — so after any of them
 * the flip matches no row. And every writer that puts a live row back on the
 * sentinel or clears its task id (the alternate route freeing a send for the
 * next one) stamps it too, so a reset row never carries an old stamp into this
 * shape (held by `__tests__/pre-task-stamp-writers.test.ts`). A re-pick that comes AFTER the fail finds the row
 * `failed`: its pickup is a CAS on the live statuses and discards the job, and
 * `markVideoSendStarted` refuses a row that is not live, so nothing is sent
 * for it again.
 *
 * Residuals: a worker that hangs but keeps beating is waited for until the
 * poll's ceiling, as before; a task id whose best-effort write was lost leaves
 * the provider making a video nobody is charged for (the platform pays, the
 * user pays once — as with the sweep today).
 */
import { supabase } from "../supabase.js"
import { markJobFailed } from "../job-failure.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { isLiveRenderRow, type PreTaskRow } from "./pre-task-liveness.js"
import { isExecutionRequestKey } from "../../services/workflow-engine/idempotency-key.js"

/** `reconcile_last_error` on a dead send this code failed. */
export const DEAD_SEND_MARKER = "dead_send_rerun"

/** The marker the reconcile sweep writes on a row with no task to recover (`sync-sweep.ts`, its only writer). */
const SWEPT_MARKER = "reconcile_no_recovery"

/** What the user reads on the failed job. Neutral on purpose: whether its step
 *  runs again is decided later, and the node's own state says which. "Saved",
 *  not "confirmed": the provider may have answered a send whose answer was
 *  never written (a best-effort write lost, or an Extend Video whose record
 *  could not be kept and so stores no task — `lib/extend-sent-task.ts`). */
const DEAD_SEND_MESSAGE = "This video's request was sent, but its worker stopped before the provider's answer was saved, so no result can arrive. Its credits were returned."

/** The node's error when a dead send is not run again because the run is stopping. */
export const DEAD_SEND_STOPPED_CODE = "stopped_not_rerun"
const DEAD_SEND_STOPPED_MESSAGE = "Stopped. This step's request was sent, but no result can arrive, so its credits were returned. It was not run again because the run was stopped."
/** The node's error when the run had already ended (a sweep wrote its end) and the step is not run again. */
const DEAD_SEND_RUN_ENDED_MESSAGE = "This step's request was sent, but no result can arrive, so its credits were returned. It was not run again because the run had already ended."
/** The node's error when the run's status could not be read (twice), so nothing new is started. */
const DEAD_SEND_STATUS_UNREAD_MESSAGE = "This step's request was sent, but no result can arrive, so its credits were returned. It was not run again because the run's state could not be read."

/** The columns the dead-send rule and its writes read. */
export const DEAD_SEND_COLUMNS = "id, status, input_data, provider_task_id, provider_kind, provider_call_started_at, created_at, reconcile_attempts, reconcile_last_error, idempotency_key, workflow_execution_id"

export interface SendRow extends PreTaskRow {
  readonly id?: unknown
  readonly input_data?: unknown
  readonly provider_task_id?: unknown
  readonly reconcile_attempts?: unknown
  readonly reconcile_last_error?: unknown
  readonly idempotency_key?: unknown
  readonly workflow_execution_id?: unknown
}

/**
 * A send whose worker is gone: `processing` on the `pre-task` sentinel, no
 * task id, and a heartbeat that is not live (stale or absent). The send mark
 * itself is the caller's to have established (the stop rule's, or the
 * adoption's watch).
 */
export function isDeadSend(row: SendRow, nowMs: number): boolean {
  return row.status === "processing" && row.provider_kind === "pre-task" && !row.provider_task_id && !isLiveRenderRow(row, nowMs)
}

/** A started send that is still only a send on the default provider: adopted, it is watched for dying. */
export function watchesDeadSend(row: SendRow): boolean {
  return row.status === "processing" && row.provider_kind === "pre-task" && !row.provider_task_id
}

/** The reconcile sweep failed this send for having no task to recover (it got there first). */
export function isSweptDeadSend(row: SendRow): boolean {
  return row.status === "failed" && row.reconcile_last_error === SWEPT_MARKER && !row.provider_task_id
}

/** The send's row as it stands now; null when it cannot be read. */
export async function readSendRow(jobId: string): Promise<Record<string, unknown> | null> {
  try {
    // trash-read: the resume and the node's poll judge the job they own, whatever became of it.
    const { data, error } = await supabase.from("jobs").select(DEAD_SEND_COLUMNS).eq("id", jobId).maybeSingle()
    return error || !data ? null : (data as Record<string, unknown>)
  } catch {
    return null
  }
}

/** `input_data` without its node (kept as `superseded_node_id`, as a superseded cancel keeps it). */
function released(input: unknown): Record<string, unknown> | null {
  const data = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  if (data.node_id === undefined) return null
  const { node_id: nodeId, ...rest } = data
  return { ...rest, superseded_node_id: nodeId ?? null }
}

/**
 * Fail and refund a dead send, pinned to `row` as it was judged dead (see the
 * header). True when this flipped it; false when the row moved on (a beat, a
 * re-pick, a task id, a terminal write) or the write could not be made.
 *
 * Its node is released in the SAME write as the flip (`input_data` without
 * `node_id`, as a superseded cancel writes it), so no crash recovery maps the
 * failed row onto the step that runs again. That write replaces `input_data`
 * with the copy read when the row was judged: safe, because the flip lands only
 * on a row still stale (no live writer for 30 minutes) — the writers that
 * rewrite `input_data` act for a live send, and the one that frees a send for
 * the next restamps the row, so the pinned flip would miss after it. The
 * request key this run sent for the step is given back with it, as the
 * superseded cancel gives it (`cancel-inflight-jobs.ts`), so the run's next
 * request for the step is never answered with this failed job.
 */
export async function failDeadSend(row: SendRow, executionId?: string): Promise<boolean> {
  const id = row.id as string
  const seen = typeof row.provider_call_started_at === "string" ? row.provider_call_started_at : null
  const input = released(row.input_data)
  const execution = typeof row.workflow_execution_id === "string" ? row.workflow_execution_id : executionId ?? ""
  const extra = {
    ...(input ? { input_data: input } : {}),
    ...(isExecutionRequestKey(row.idempotency_key, execution) ? { idempotency_key: null } : {}),
  }
  const flipped = await markJobFailed(id, {
    error_message: DEAD_SEND_MESSAGE,
    reconcile_attempts: (typeof row.reconcile_attempts === "number" ? row.reconcile_attempts : 0) + 1,
    reconcile_last_error: DEAD_SEND_MARKER,
    whilePreTaskStampIs: seen,
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  })
  if (!flipped) return false
  // 554: the job's metered side holds settle on their own markers, after the flip.
  const { settleSideHoldsAfterFlip } = await import("../llm-side-hold.js")
  await settleSideHoldsAfterFlip([id]).catch(() => undefined)
  await refundReservedCreditsForJob(id).catch(() => undefined)
  console.warn(`[dead-send] job ${id}: its worker stopped before the task id came back — failed and refunded; its step runs again unless the run was stopped or has ended`)
  return true
}

/**
 * A send the reconcile sweep failed (and refunded) is released from its node,
 * so the crash recovery never maps it onto the step that runs again, and gives
 * back the request key this run sent for the step (decided 2026-12-09), as
 * `failDeadSend` does: the dedup answers a request with whichever row holds its
 * key, so the step's new request would get the swept job back. Pinned to the
 * sweep's failure. Never throws.
 */
export async function releaseSweptDeadSend(row: SendRow, executionId?: string): Promise<void> {
  const input = released(row.input_data)
  const execution = typeof row.workflow_execution_id === "string" ? row.workflow_execution_id : executionId ?? ""
  const giveBackKey = isExecutionRequestKey(row.idempotency_key, execution)
  if (!input && !giveBackKey) return
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ ...(input ? { input_data: input } : {}), ...(giveBackKey ? { idempotency_key: null } : {}) })
      .eq("id", row.id as string)
      .eq("status", "failed")
      .eq("reconcile_last_error", SWEPT_MARKER)
      .is("provider_task_id", null)
      .select("id")
    if (error) console.warn(`[dead-send] job ${String(row.id)}: could not release the swept send from its node:`, error.message)
  } catch (err) {
    console.warn(`[dead-send] job ${String(row.id)}: could not release the swept send from its node:`, err)
  }
}

/**
 * The node's poll of an adopted send that died (the caller saw it dead or
 * swept): read again, failed and refunded (or, swept, released). True when the
 * send is gone and its step may run again; false when the row moved on and the
 * poll goes on.
 */
export async function replaceDeadSend(jobId: string, nowMs: number): Promise<boolean> {
  const row = await readSendRow(jobId)
  if (!row) return false
  if (isSweptDeadSend(row)) {
    await releaseSweptDeadSend(row)
    return true
  }
  return isDeadSend(row, nowMs) && (await failDeadSend(row))
}

/** Thrown by the poll of an adopted send it replaced: the step runs fresh. */
export class DeadSendReplacedError extends Error {
  constructor(readonly jobId: string) {
    super(`job ${jobId}: its send died before its task id came back`)
    this.name = "DeadSendReplacedError"
  }
}

/** The node's error when its dead send is not run again because the run is stopping. */
export function deadSendStoppedError(): Error & { errorCode: string } {
  return Object.assign(new Error(DEAD_SEND_STOPPED_MESSAGE), { errorCode: DEAD_SEND_STOPPED_CODE })
}

/** The node's error when its dead send is not run again because the run had already ended. A plain
 *  failure, not a Stop: the run ends through the ordinary failure path, never as cancelled. */
export function deadSendRunEndedError(): Error {
  return new Error(DEAD_SEND_RUN_ENDED_MESSAGE)
}

/** The node's error when its dead send is not run again because the run's status could not be read.
 *  A plain failure, not a Stop: a run nobody stopped never ends as cancelled. */
export function deadSendStatusUnreadError(): Error {
  return new Error(DEAD_SEND_STATUS_UNREAD_MESSAGE)
}
