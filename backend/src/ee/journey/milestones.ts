import { mediaKindFor } from "../../lib/job-media-kind.js"
import type { DashboardJobRow, LedgerRow } from "./dashboard-reads.js"

/** What a milestone reads of a job. */
export type MilestoneJob = Pick<DashboardJobRow, "job_type" | "created_at" | "completed_at">

/**
 * The early steps an account reached and when, for the admin's per-user
 * dashboard. None of them is "the" moment the product clicked: they are listed
 * side by side. Pure.
 *
 * - madeSomething: its first job that succeeded (steps of another job excluded);
 * - firstVideo: its first video that succeeded (lib/job-media-kind.ts);
 * - sharedResult: its first share link (migration 680). Downloads are not
 *   recorded anywhere, so they are not part of it;
 * - cameBack: active on a later calendar day (UTC) than the one it signed up
 *   on: a visit, or a sign-in the journey recorded. Visits from before signing
 *   up (moved to the account when it was made) are not coming back;
 * - usedFreeCredits: what its runs used since the welcome credits reached the
 *   welcome grant (Cloud only: there are no credits elsewhere);
 * - savedWorkflow: its first workflow, `fromTemplate` when one started from a
 *   template;
 * - tenResultsInAWeek: ten results that succeeded within seven days, looked
 *   for among its first FIRST_SUCCESSES results (journey/health-reads.ts);
 * - invitedTeammate: its first invitation to an organization or a workspace
 *   (migration 332).
 */

export interface Milestone {
  readonly reached: boolean
  readonly at: string | null
}

const NOT_YET: Milestone = { reached: false, at: null }
const at = (iso: string | null | undefined): Milestone => (iso ? { reached: true, at: iso } : NOT_YET)

const WEEK_MS = 7 * 86_400_000

export interface MilestoneInput {
  /** Its first results that succeeded, any order. */
  readonly successes: readonly MilestoneJob[]
  /** Its first video that succeeded; `null` when none. */
  readonly firstVideo: MilestoneJob | null
  /** When it signed up; `null` when unknown. */
  readonly signupAt: string | null
  /** Times of its earliest visits and recorded sign-ins. */
  readonly activity: readonly string[]
  readonly firstShareAt: string | null
  readonly firstWorkflowAt: string | null
  readonly firstTemplateWorkflowAt: string | null
  readonly firstInvitationAt: string | null
  /** The welcome grant and the ledger from it on; `null` without credits (not Cloud). */
  readonly freeCredits: { readonly grantAt: string | null; readonly grant: number; readonly ledgerAfter: readonly LedgerRow[] } | null
}

const doneAt = (j: MilestoneJob): string => j.completed_at ?? j.created_at
const byTime = (a: string, b: string): number => Date.parse(a) - Date.parse(b)
const utcDay = (iso: string): string => new Date(Date.parse(iso)).toISOString().slice(0, 10)

/**
 * The first moment on a later UTC day than the sign-up (or, when the sign-up
 * is unknown, than the first activity). Activity before the sign-up is not
 * counted.
 */
export function cameBackAt(activity: readonly string[], signupAt: string | null = null): string | null {
  const signup = signupAt !== null && Number.isFinite(Date.parse(signupAt)) ? Date.parse(signupAt) : null
  const times = activity.filter((t) => Number.isFinite(Date.parse(t)) && (signup === null || Date.parse(t) >= signup)).sort(byTime)
  const first = signup !== null ? new Date(signup).toISOString() : times[0]
  if (!first) return null
  const day = utcDay(first)
  return times.find((t) => utcDay(t) > day) ?? null
}

/** When the tenth of ten results within seven days arrived. */
export function tenInAWeekAt(results: readonly string[]): string | null {
  const times = [...results].sort(byTime)
  for (let i = 9; i < times.length; i++) {
    const last = times[i]
    const tenthBack = times[i - 9]
    if (last && tenthBack && Date.parse(last) - Date.parse(tenthBack) <= WEEK_MS) return last
  }
  return null
}

/**
 * When the runs since the welcome grant had used as many credits as it gave:
 * a run's hold counts, a run's refund gives it back.
 */
export function usedFreeCreditsAt(grant: number, ledgerAfter: readonly LedgerRow[]): string | null {
  if (!(grant > 0)) return null
  let used = 0
  for (const row of [...ledgerAfter].sort((a, b) => byTime(a.created_at, b.created_at))) {
    const amount = row.amount ?? 0
    if (row.source === "usage") used -= amount
    else if (row.source === "refund" && row.job_id) used -= amount
    if (used >= grant) return row.created_at
  }
  return null
}

export function buildMilestones(input: MilestoneInput) {
  const done = [...input.successes].sort((a, b) => byTime(doneAt(a), doneAt(b)))
  const firstVideo = input.firstVideo ?? done.find((j) => mediaKindFor(j.job_type) === "video")
  const workflowAt = [input.firstWorkflowAt, input.firstTemplateWorkflowAt].filter((t): t is string => t !== null).sort(byTime)[0] ?? null
  return {
    madeSomething: at(done[0] ? doneAt(done[0]) : null),
    firstVideo: at(firstVideo ? doneAt(firstVideo) : null),
    sharedResult: at(input.firstShareAt),
    cameBack: at(cameBackAt(input.activity, input.signupAt)),
    ...(input.freeCredits
      ? { usedFreeCredits: at(input.freeCredits.grantAt ? usedFreeCreditsAt(input.freeCredits.grant, input.freeCredits.ledgerAfter) : null) }
      : {}),
    savedWorkflow: { ...at(workflowAt), fromTemplate: input.firstTemplateWorkflowAt !== null },
    tenResultsInAWeek: at(tenInAWeekAt(done.map(doneAt))),
    invitedTeammate: at(input.firstInvitationAt),
  }
}

export type Milestones = ReturnType<typeof buildMilestones>
