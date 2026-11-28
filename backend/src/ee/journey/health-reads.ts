import { supabase } from "../../lib/supabase.js"
import { jobTypesOfKind } from "../../lib/job-media-kind.js"
import { readBounded, readCount, readOptional } from "./dashboard-reads.js"
import type { HealthJob, HealthMoment, LedgerPoint } from "./health.js"
import type { MilestoneJob } from "./milestones.js"

/**
 * The reads behind the overview's health score and milestones. Each is a
 * count (`head: true`) or an ordered, limited read, so an account with tens of
 * thousands of jobs costs the same few small queries as a new one. A missing
 * table answers empty or zero.
 */

const DAY_MS = 86_400_000
/** The newest results read for the failure streak: the rule only asks for three. */
export const STREAK_JOBS = 50
/** The first results that succeeded, read for "ten results within a week". */
export const FIRST_SUCCESSES = 500

const iso = (ms: number): string => new Date(ms).toISOString()

const MILESTONE_COLUMNS = "job_type, created_at, completed_at"
const LEDGER_POINT = "created_at, amount, balance_after"

/** The account's results (steps of another job excluded) that succeeded. */
function successes(userId: string, columns: string) {
  // trash-read: an account's results are milestones whether or not it later deleted them; only kind, status and time are read
  return supabase.from("jobs").select(columns).eq("user_id", userId).eq("status", "completed").is("parent_job_id", null)
}

export interface MilestoneJobs {
  /** Its first results that succeeded, oldest first, at most FIRST_SUCCESSES. */
  readonly successes: readonly MilestoneJob[]
  readonly firstVideo: MilestoneJob | null
}

export async function readMilestoneJobs(userId: string): Promise<MilestoneJobs> {
  const [done, video] = await Promise.all([
    readBounded<MilestoneJob>(
      (a, b) => successes(userId, MILESTONE_COLUMNS).order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b),
      FIRST_SUCCESSES,
    ),
    readOptional<MilestoneJob>(
      successes(userId, MILESTONE_COLUMNS).in("job_type", [...jobTypesOfKind("video")]).order("created_at", { ascending: true }).limit(1).maybeSingle(),
    ),
  ])
  return { successes: done.rows, firstVideo: video }
}

/**
 * The newest visit, job and ledger movement at or before a moment, and the
 * counts the rules ask for. `recentVisits` are the visit starts already read
 * for the visits rule: the newest visit is read on its own only when none of
 * them is at or before the moment. The results that did not succeed are
 * counted only when none did, the one case the rule reads them.
 */
export async function readHealthMoment(userId: string, asOf: number, withLedger: boolean, recentVisits: Promise<readonly string[]>): Promise<HealthMoment> {
  const at = iso(asOf)
  const weekStart = iso(asOf - 7 * DAY_MS)
  const streakStart = iso(asOf - 3 * DAY_MS)
  const results = () =>
    // trash-read: an admin's count of the person's results, deleted or not; nothing but the count is read
    supabase.from("jobs").select("id", { count: "exact", head: true }).eq("user_id", userId).is("parent_job_id", null).gt("created_at", weekStart).lte("created_at", at)
  const ledger = () => supabase.from("credit_transactions").select(LEDGER_POINT).eq("user_id", userId).neq("credit_type", "org")
  const none = Promise.resolve(null)
  const newestVisit = recentVisits.then((starts) => {
    const known = starts.filter((s) => Date.parse(s) <= asOf).sort((a, b) => Date.parse(b) - Date.parse(a))[0]
    if (known) return { started_at: known }
    return readOptional<{ started_at: string }>(
      supabase.from("visitor_sessions").select("started_at").eq("user_id", userId).lte("started_at", at).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    )
  })
  const okCount = readCount(results().eq("status", "completed"))
  const [lastJob, lastVisit, total, succeeded, recent, before, after] = await Promise.all([
    readOptional<{ created_at: string }>(
      // trash-read: when the person last ran a job, deleted or not; only the time is read
      supabase.from("jobs").select("created_at").eq("user_id", userId).lte("created_at", at).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ),
    newestVisit,
    okCount.then((n) => (n > 0 ? null : readCount(results()))),
    okCount,
    readBounded<HealthJob>(
      (a, b) =>
        // trash-read: the person's newest results and how they ended, deleted or not; only status and time are read
        supabase
          .from("jobs")
          .select("id, created_at, status, parent_job_id")
          .eq("user_id", userId)
          .is("parent_job_id", null)
          .gt("created_at", streakStart)
          .lte("created_at", at)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(a, b),
      STREAK_JOBS,
    ),
    withLedger ? readOptional<LedgerPoint>(ledger().lte("created_at", at).order("created_at", { ascending: false }).limit(1).maybeSingle()) : none,
    withLedger ? readOptional<LedgerPoint>(ledger().gt("created_at", at).order("created_at", { ascending: true }).limit(1).maybeSingle()) : none,
  ])
  return {
    asOf,
    lastJobAt: lastJob?.created_at ?? null,
    lastVisitAt: lastVisit?.started_at ?? null,
    weekResults: { total, succeeded },
    recentJobs: recent.rows,
    ledgerBefore: before,
    ledgerAfter: after,
  }
}
