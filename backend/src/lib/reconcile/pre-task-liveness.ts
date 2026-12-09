import { STALE_THRESHOLD_MS } from "./types.js"

/**
 * How recent a `pre-task` heartbeat must be for its worker to count as alive:
 * the reconcile cron's own staleness threshold for the kind. One rule for both
 * readers — a row the orchestrator adopts is one the cron still treats as
 * live, and a row the cron would fail + refund is one the orchestrator cancels
 * (or, a dead send, fails) and re-dispatches. (Beats land every
 * `PRE_TASK_HEARTBEAT_MS` = 60 s; the video worker's stall re-pick — 300 s
 * lock + 60 s check — re-stamps the row and resumes the render under the SAME
 * jobId, so a render caught between its last beat and that re-pick is still
 * adopted.)
 */
export const LIVE_PRE_TASK_STAMP_MS = STALE_THRESHOLD_MS["pre-task"]

/** The columns the liveness rule reads. */
export interface PreTaskRow {
  readonly status?: unknown
  readonly provider_kind?: unknown
  readonly provider_call_started_at?: unknown
}

/** Is this row a render its worker is still running? `processing`, still on
 *  the `pre-task` sentinel the dispatch-site heartbeat refreshes
 *  (`workers/pre-task-heartbeat.ts` — a CAS on exactly that kind + status),
 *  and stamped within `LIVE_PRE_TASK_STAMP_MS`. An absent stamp, a cleared or
 *  replaced kind, or a stale stamp is not live. */
export function isLiveRenderRow(row: PreTaskRow, nowMs: number): boolean {
  if (row.status !== "processing" || row.provider_kind !== "pre-task") return false
  const stampMs = typeof row.provider_call_started_at === "string" ? Date.parse(row.provider_call_started_at) : NaN
  return Number.isFinite(stampMs) && nowMs - stampMs < LIVE_PRE_TASK_STAMP_MS
}
