import { supabase } from "./supabase.js"
import { hasCredits } from "./config.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { IN_FLIGHT_JOB_STATUSES } from "./job-status.js"

/**
 * A RUN THAT CAME BACK UNCHANGED IS GIVEN BACK WHOLE (migration 900).
 *
 * A private plugin's run can find that its result is the clip it was sent
 * (Video Remake's copy guard). When it then tells the person they were not
 * charged, every charge of the run must go back: its own fee and every step it
 * made as a child job, most of them settled long before the run decided.
 *
 *  1. ASK, while the run still runs (`tk.jobs.releaseRun`): a `run_releases`
 *     row for the running job. Nothing moves yet, so a run that then completes
 *     some other way is never given back.
 *  2. CARRY OUT, once the run is `completed` with its `output_data.unchanged`
 *     mark: `release_unchanged_run` gives back every charge of the run's job
 *     tree in one transaction, exactly once per usage log (the database refuses
 *     a run without the mark). The video worker carries it out the moment the
 *     plugin's handler returns (after the run's own fee commit), and the sweep
 *     finishes one a crash, a pass that found a step still running, or a
 *     failed call left open. A run that failed or was cancelled is its failure
 *     path's: closed `not_completed`.
 *
 * Staging runs ahead of the shared database's migrations: with no table or no
 * function the ask answers `unavailable` and nothing else changes.
 */

export type RunReleaseOutcome = "asked" | "released" | "refused" | "unavailable"

/** How the sweep runs, and when an open request is worth an alert. */
export const RUN_RELEASE_SWEEP = {
  everyMinutes: 5,
  /** An open request this old (its run still running, or a pass that keeps failing) is alerted once. */
  alertAfterMs: 12 * 3_600_000,
  /** The most requests one pass reads. */
  pageSize: 100,
} as const

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_REASON_CHARS = 200

/** The runs this process asked to release: carried out when their handler returns. */
const askedHere = new Set<string>()

/** Table or function missing (staging ahead of migration 900). */
function notMigrated(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === "42P01" || error.code === "42883" || error.code === "PGRST202" || error.code === "PGRST205"
    || /run_releases|release_unchanged_run/.test(error.message ?? "") && /does not exist|could not find|schema cache/i.test(error.message ?? "")
}

interface ReleaseAnswer {
  outcome: "released" | "refused" | "not_found"
  why?: string
  reversed?: number
  refunded?: number
  credits?: number
  unsupported?: number
  live?: number
  open?: number
  offer?: string
}

function asAnswer(data: unknown): ReleaseAnswer | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null
  const a = data as Record<string, unknown>
  if (a.outcome !== "released" && a.outcome !== "refused" && a.outcome !== "not_found") return null
  return a as unknown as ReleaseAnswer
}

/**
 * Record the request for `jobId` (a repeat keeps the first). `unavailable` when
 * credits are off or the table is missing. Throws on any other failed write:
 * the caller's run must not tell the person they were not charged when the
 * request was not recorded.
 */
export async function askRunRelease(jobId: string, userId: string, reason: string): Promise<"asked" | "unavailable"> {
  if (!hasCredits()) return "unavailable"
  if (!JOB_ID.test(jobId)) throw new Error("A run release needs a job id")
  const why = reason.trim().slice(0, MAX_REASON_CHARS) || "released"
  const { error } = await supabase
    .from("run_releases" as "assets")
    .upsert({ job_id: jobId, user_id: userId, reason: why, runtime_env: getRuntimeEnv() } as never, { onConflict: "job_id", ignoreDuplicates: true })
  if (notMigrated(error)) return "unavailable"
  if (error) throw new Error(`Could not record the release of job ${jobId}: ${error.message}`)
  askedHere.add(jobId)
  return "asked"
}

/**
 * Carry out the request of `jobId` now: one call of `release_unchanged_run`,
 * then the request is closed when it is finished (or refused). Answers what
 * became of it; `asked` while it is still open (the run not completed yet, a
 * step still running, or a call that failed — the sweep retries). Never throws.
 */
export async function carryOutRunRelease(jobId: string): Promise<RunReleaseOutcome> {
  if (!hasCredits()) return "unavailable"
  try {
    const { data: row, error: rowError } = await supabase
      .from("run_releases" as "assets")
      .select("job_id, user_id, closed_at, outcome, attempts")
      .eq("job_id", jobId)
      .maybeSingle()
    if (notMigrated(rowError)) return "unavailable"
    if (rowError) throw new Error(rowError.message)
    const request = row as unknown as { user_id: string; closed_at: string | null; outcome: string | null; attempts?: number | null } | null
    if (!request) return "unavailable"
    if (request.closed_at) return request.outcome === "released" || request.outcome === "partial" ? "released" : "refused"

    // trash-read: a run in the Trash still holds the charges it asked to give back.
    const { data: job, error: jobError } = await supabase.from("jobs").select("status").eq("id", jobId).maybeSingle()
    if (jobError) throw new Error(jobError.message)
    const status = (job as { status?: string } | null)?.status
    if (status && (IN_FLIGHT_JOB_STATUSES as readonly string[]).includes(status)) return "asked"
    if (!status || status === "failed" || status === "cancelled") {
      await closeRequest(jobId, "not_completed", { outcome: "not_completed", status: status ?? null }, request.attempts)
      return "refused"
    }

    const { data, error } = await supabase.rpc("release_unchanged_run" as never, { p_job_id: jobId } as never)
    if (notMigrated(error)) return "unavailable"
    if (error) throw new Error(error.message)
    const answer = asAnswer(data)
    if (!answer) throw new Error(`release_unchanged_run answered ${JSON.stringify(data)}`)
    await invalidateBalance(request.user_id)

    if (answer.outcome !== "released") {
      console.error(`[ALERT] [run-release] job ${jobId}: its release was refused (${answer.why ?? answer.outcome}); nothing was given back`)
      await closeRequest(jobId, "refused", answer as unknown as Record<string, unknown>, request.attempts)
      return "refused"
    }
    if ((answer.live ?? 0) > 0 || (answer.open ?? 0) > 0) {
      await recordPass(jobId, answer as unknown as Record<string, unknown>, request.attempts, null)
      return "asked"
    }
    if ((answer.unsupported ?? 0) > 0) {
      // Closed as `partial`, never `released`: the person was told they were not charged.
      console.error(`[ALERT] [run-release] job ${jobId}: ${answer.unsupported} charge(s) of its run are on an external wallet and were not given back`)
      await closeRequest(jobId, "partial", answer as unknown as Record<string, unknown>, request.attempts)
      return "released"
    }
    console.log(`[run-release] job ${jobId}: released (${answer.reversed ?? 0} settled charge(s) reversed, ${answer.refunded ?? 0} hold(s) refunded, given back in all: ${answer.credits ?? 0}, First Remake offer: ${answer.offer ?? "none"})`)
    await closeRequest(jobId, "released", answer as unknown as Record<string, unknown>, request.attempts)
    return "released"
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[run-release] job ${jobId}: the release did not run — the sweep retries: ${message}`)
    await recordPass(jobId, null, null, message).catch(() => undefined)
    return "asked"
  }
}

/**
 * `tk.jobs.releaseRun`: the running job asks for its own run to be given back.
 * Only from a job's handler (`callerJobId`, its `getJobId()`), only for that
 * job, and only a job with no parent (a run, never one of its steps). A run
 * already completed (a re-entry after its completion) is carried out at once.
 */
export async function releaseOwnRun(callerJobId: string | undefined, callerUserId: string | undefined, reason: unknown): Promise<RunReleaseOutcome> {
  if (callerJobId === undefined) throw new Error("A run can only be released from its own job's handler")
  // trash-read: the running job's own handler asks for its own run, wherever its row sits.
  const { data, error } = await supabase.from("jobs").select("user_id, status, parent_job_id").eq("id", callerJobId).maybeSingle()
  if (error) throw new Error(`Failed to read job ${callerJobId}: ${error.message}`)
  const job = data as { user_id?: string | null; status?: string; parent_job_id?: string | null } | null
  if (!job || !job.user_id || (callerUserId !== undefined && job.user_id !== callerUserId)) {
    throw new Error(`Job ${callerJobId} is not the running job's own`)
  }
  if (job.parent_job_id) throw new Error(`Job ${callerJobId} is a step of another run; only a run can be released`)
  const asked = await askRunRelease(callerJobId, job.user_id, typeof reason === "string" ? reason : "")
  if (asked === "unavailable") return "unavailable"
  return job.status === "completed" ? carryOutRunRelease(callerJobId) : "asked"
}

/**
 * The video worker's call once a handler returned: a release this process
 * asked for is carried out now (after the run's own fee commit). Never throws.
 */
export async function settleAskedRunRelease(jobId: string | undefined): Promise<void> {
  // Also called when the handler threw (a run that failed is closed to its own failure path; one that completed
  // before the throw is given back).
  if (!jobId || !askedHere.has(jobId)) return
  askedHere.delete(jobId)
  await carryOutRunRelease(jobId)
}

async function closeRequest(jobId: string, outcome: "released" | "partial" | "refused" | "not_completed", result: Record<string, unknown>, attempts: number | null | undefined): Promise<void> {
  const { error } = await supabase
    .from("run_releases" as "assets")
    .update({ outcome, result, attempts: (attempts ?? 0) + 1, closed_at: new Date().toISOString(), last_error: null } as never)
    .eq("job_id", jobId)
    .is("closed_at", null)
  if (error) throw new Error(`Could not close the release of job ${jobId}: ${error.message}`)
}

async function recordPass(jobId: string, result: Record<string, unknown> | null, attempts: number | null | undefined, lastError: string | null): Promise<void> {
  const patch: Record<string, unknown> = { last_error: lastError }
  if (result) patch.result = result
  if (attempts !== null) patch.attempts = (attempts ?? 0) + 1
  await supabase.from("run_releases" as "assets").update(patch as never).eq("job_id", jobId).is("closed_at", null)
}

async function invalidateBalance(userId: string): Promise<void> {
  try {
    const { invalidateBalanceCache } = await import("../ee/billing/balance-cache.js")
    invalidateBalanceCache(userId)
  } catch {
    /* best effort */
  }
}

export interface RunReleaseSweepSummary {
  scanned: number
  released: number
  closed: number
  open: number
}

/**
 * Finish every open request of this install: carried out again (idempotent:
 * each usage log is given back once), closed once finished, and alerted once
 * when it has stayed open `alertAfterMs`. Never throws.
 */
export async function sweepRunReleases(now: number = Date.now()): Promise<RunReleaseSweepSummary> {
  const summary: RunReleaseSweepSummary = { scanned: 0, released: 0, closed: 0, open: 0 }
  if (!hasCredits()) return summary
  const { data, error } = await supabase
    .from("run_releases" as "assets")
    .select("job_id, asked_at, alerted_at")
    .is("closed_at", null)
    .eq("runtime_env", getRuntimeEnv())
    // The least tried first: requests that keep failing never starve the rest.
    .order("attempts", { ascending: true })
    .order("asked_at", { ascending: true })
    .limit(RUN_RELEASE_SWEEP.pageSize)
  if (notMigrated(error)) return summary
  if (error) {
    console.error(`[run-release] listing the open releases failed: ${error.message}`)
    return summary
  }
  for (const row of (data ?? []) as unknown as Array<{ job_id: string; asked_at: string; alerted_at: string | null }>) {
    summary.scanned++
    const outcome = await carryOutRunRelease(row.job_id)
    if (outcome === "released") summary.released++
    else if (outcome === "refused") summary.closed++
    else {
      summary.open++
      if (!row.alerted_at && now - Date.parse(row.asked_at) > RUN_RELEASE_SWEEP.alertAfterMs) {
        console.error(`[ALERT] [run-release] job ${row.job_id}: its release has been open since ${row.asked_at}`)
        const { error: alertError } = await supabase.from("run_releases" as "assets").update({ alerted_at: new Date(now).toISOString() } as never).eq("job_id", row.job_id)
        if (alertError) console.error(`[run-release] could not note the alert for job ${row.job_id}: ${alertError.message}`)
      }
    }
  }
  return summary
}
