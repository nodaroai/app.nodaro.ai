/**
 * The mid-wait cancel check every long wait of the backend engine makes: a
 * node waiting on a job learns its execution was cancelled without waiting
 * for its level to end. Throttled — every CANCEL_CHECK_INTERVAL poll cycles,
 * and the timestamp on `ctx` is shared, so of the nodes polling in parallel
 * only one reads the execution per interval.
 */
import { supabase } from "../../lib/supabase.js"
import { JOB_POLL_INTERVAL_MS, type OrchestratorContext } from "./types.js"

/** Check every Nth poll cycle. */
export const CANCEL_CHECK_INTERVAL = 5

/**
 * True when this poll cycle found the execution cancelled — `ctx.cancelled`
 * is then set. "stopping" is not a cancel: it means "finish the current
 * level, then stop", handled at the level boundary (orchestrator-worker.ts).
 */
export async function executionCancelledNow(ctx: OrchestratorContext, pollCycle: number): Promise<boolean> {
  const now = Date.now()
  if (pollCycle % CANCEL_CHECK_INTERVAL !== 0 || now - (ctx.lastCancelCheckMs ?? 0) < CANCEL_CHECK_INTERVAL * JOB_POLL_INTERVAL_MS) return false
  ctx.lastCancelCheckMs = now
  const { data: execRow } = await supabase.from("workflow_executions").select("status").eq("id", ctx.executionId).single()
  if (execRow?.status !== "cancelled") return false
  ctx.cancelled = true
  return true
}

/** What a step whose adopted send died does next (`afterDeadSend`). */
export type AfterDeadSend = "run-again" | "stopped" | "ended" | "unknown"

/** Nobody stopped the run and it is not over: a new job starts. */
const LIVE_STATUSES: ReadonlySet<string> = new Set(["pending", "running"])

/** A user stopped the run: nothing new starts, and the run ends as the Stop it is. */
const STOPPED_STATUSES: ReadonlySet<string> = new Set(["stopping", "cancelled", "discarded"])
/** The run's end was already written (a sweep onto a live run): nothing new starts for a run that is over.
 *  The node then fails plainly, and this attempt ends at its level boundary without writing a status over
 *  that end (`OrchestratorContext.runAlreadyEnded`). */
const ENDED_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "timed_out"])

/**
 * What a step whose adopted send died (`lib/reconcile/dead-send.ts`) does
 * next, by the run's own status (decided 2026-12-09):
 *  - `run-again`: nobody stopped the run (`running`, or `pending` after a claim
 *    write that failed) — a new job is started in its place;
 *  - `stopped`: the run was stopped (`stopping`, `cancelled`, `discarded`, a
 *    cancel this attempt already saw, or a Stop after current finishing its
 *    adopted jobs) — nothing new starts ("finish what is running" never starts
 *    something new);
 *  - `ended`: the run already ended (`completed`, `failed`, `timed_out`) —
 *    nothing new starts for a run that is over;
 *  - `unknown`: the status could not be read, or is not one listed, even on a
 *    second read — nothing new starts either: a Stop it could not see must not
 *    be answered with new paid work. The dead send is already refunded, so
 *    the step fails plainly at no cost.
 */
export async function afterDeadSend(ctx: OrchestratorContext): Promise<AfterDeadSend> {
  if (ctx.cancelled || ctx.finishingAdoptedOnly) return "stopped"
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, STATUS_REREAD_DELAY_MS))
    const status = await readRunStatus(ctx.executionId)
    if (status === null) continue
    if (STOPPED_STATUSES.has(status)) return "stopped"
    if (ENDED_STATUSES.has(status)) return "ended"
    if (LIVE_STATUSES.has(status)) return "run-again"
  }
  return "unknown"
}

/** The pause before the one retry of a status read that failed. */
const STATUS_REREAD_DELAY_MS = 300

/** The run's status, or null when it cannot be read (an error, no row, a value that is not a string). */
async function readRunStatus(executionId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.from("workflow_executions").select("status").eq("id", executionId).single()
    if (error || !data) return null
    const status = (data as { status?: unknown }).status
    return typeof status === "string" ? status : null
  } catch {
    return null
  }
}
