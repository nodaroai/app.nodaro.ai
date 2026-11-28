/**
 * A rule-based health score (0-100) for one account, its reasons and one
 * suggested next step, for the admin's per-user dashboard. Pure and
 * deterministic: the same facts give the same score, and every point comes
 * from one rule below, which says why in a sentence with its numbers.
 *
 * The score starts at 50 and each rule adds or takes away:
 *
 * | rule        | when                                                     | points |
 * |-------------|----------------------------------------------------------|--------|
 * | recency     | last visit or job ≤ 2 days ago                           | +20    |
 * |             | 3-7 days ago                                             | +5     |
 * |             | 8-14 days ago                                            | -10    |
 * |             | more than 14 days ago                                    | -25    |
 * |             | nothing recorded at all                                  | -30    |
 * | visits      | more visits in the last 7 days than the 7 before         | +10    |
 * |             | as many (at least one)                                   | +5     |
 * |             | fewer                                                    | -10    |
 * | results     | 10+ results succeeded in the last 7 days                 | +15    |
 * |             | 1-9                                                      | +10    |
 * |             | jobs in the last 7 days, none succeeded                  | -5     |
 * | failures    | the newest 3+ jobs of the last 3 days all failed         | -20    |
 * | never       | jobs run, none ever succeeded                            | -10    |
 * | credits     | no credits left (Cloud)                                  | -10    |
 * | plan usage  | under 20% of the plan's credits used, ≤ 7 days to renew  | -10    |
 * |             | 80%+ used with more than 7 days to renewal               | +5     |
 *
 * The next step is the action of the first rule, in this order, that asked
 * for one: failures, never, credits, recency (14+ days), plan usage (low),
 * plan usage (high), visits (fewer); else none.
 *
 * `healthAt` answers for any moment, so the same rules give the score as of a
 * week ago from the facts known then. The facts are counts and a few newest
 * rows per moment (journey/health-reads.ts), never the account's whole job
 * list, so a heavy account reads as fast as a light one.
 *
 * The plan's credits used are its pool's allotment less what is left in it
 * (profiles.subscription_credits). A week ago that is estimated: today's use
 * less what the balance fell by since (a top-up in between can hide some).
 */

const DAY_MS = 86_400_000
const BASE = 50

export interface HealthJob {
  readonly id?: string
  readonly created_at: string
  readonly status: string | null
  readonly parent_job_id?: string | null
}

export interface WeekResults {
  /**
   * Results (steps of another job excluded) started in the 7 days before the
   * moment; `null` when not counted (some succeeded, so the rule does not ask).
   */
  readonly total: number | null
  /** Of those, the ones that succeeded. */
  readonly succeeded: number
}

export interface HealthFacts {
  /** The moment the score is for (ms). */
  readonly asOf: number
  /** Visit start times (at least the 14 days before the moment). */
  readonly visitStarts: readonly string[]
  /** The newest visit or job at or before the moment; `null` when there was none. */
  readonly lastActiveAt: string | null
  readonly weekResults: WeekResults
  /** The newest results of the 3 days before the moment (steps of another job are ignored). */
  readonly recentJobs: readonly HealthJob[]
  /** Whether a job had ever succeeded by then. */
  readonly everSucceeded: boolean
  /** Whether any job had ever run by then. */
  readonly everRan: boolean
  /** The balance then; `null` without credits (not Cloud) or when unknown. */
  readonly creditsLeft: number | null
  /** The plan's current period then and its credits; `null` without a plan. */
  readonly plan: { readonly periodStart: string; readonly periodEnd: string; readonly allotment: number; readonly used: number } | null
}

export type ActionKind =
  | "review-failures"
  | "help-first-result"
  | "offer-credits"
  | "win-back"
  | "nudge-usage"
  | "offer-upgrade"
  | "check-in"
  | "none"

export interface NextAction {
  readonly kind: ActionKind
  readonly label: string
}

export interface HealthReason {
  readonly rule: string
  readonly points: number
  readonly text: string
}

export interface Health {
  readonly score: number
  readonly reasons: readonly HealthReason[]
  readonly nextAction: NextAction
}

const ACTIONS: Readonly<Record<ActionKind, string>> = {
  "review-failures": "Look into the failed jobs",
  "help-first-result": "Help them get a first result",
  "offer-credits": "Offer credits or a plan",
  "win-back": "Send a win-back message",
  "nudge-usage": "Show what the plan can make before it renews",
  "offer-upgrade": "Suggest a bigger plan",
  "check-in": "Check in with them",
  none: "No action needed",
}

const ACTION_ORDER: readonly ActionKind[] = ["review-failures", "help-first-result", "offer-credits", "win-back", "nudge-usage", "offer-upgrade", "check-in"]

interface RuleHit {
  readonly rule: string
  readonly points: number
  readonly text: string
  readonly action?: ActionKind
}

const t = (iso: string): number => Date.parse(iso)
const known = (iso: string, asOf: number): boolean => Number.isFinite(t(iso)) && t(iso) <= asOf
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const between = (iso: string, from: number, to: number): boolean => t(iso) > from && t(iso) <= to

function recency(f: HealthFacts): RuleHit {
  if (f.lastActiveAt === null || !known(f.lastActiveAt, f.asOf)) return { rule: "recency", points: -30, text: "No visit or job recorded yet." }
  const days = Math.floor((f.asOf - t(f.lastActiveAt)) / DAY_MS)
  const text = days === 0 ? "Active today." : `Last active ${plural(days, "day")} ago.`
  if (days <= 2) return { rule: "recency", points: 20, text }
  if (days <= 7) return { rule: "recency", points: 5, text }
  if (days <= 14) return { rule: "recency", points: -10, text }
  return { rule: "recency", points: -25, text, action: "win-back" }
}

function visits(f: HealthFacts): RuleHit | null {
  const thisWeek = f.visitStarts.filter((s) => between(s, f.asOf - 7 * DAY_MS, f.asOf)).length
  const lastWeek = f.visitStarts.filter((s) => between(s, f.asOf - 14 * DAY_MS, f.asOf - 7 * DAY_MS)).length
  if (thisWeek === 0 && lastWeek === 0) return null
  const text = `${plural(thisWeek, "visit")} in the last 7 days, ${lastWeek} the week before.`
  if (thisWeek > lastWeek) return { rule: "visits", points: 10, text }
  if (thisWeek === lastWeek) return { rule: "visits", points: 5, text }
  return { rule: "visits", points: -10, text, action: "check-in" }
}

const results = (jobs: readonly HealthJob[]): HealthJob[] => jobs.filter((j) => !j.parent_job_id)

function recentResults(f: HealthFacts): RuleHit | null {
  const ok = f.weekResults.succeeded
  const total = f.weekResults.total
  if (ok >= 10) return { rule: "results", points: 15, text: `${ok.toLocaleString("en")} results succeeded in the last 7 days.` }
  if (ok >= 1) return { rule: "results", points: 10, text: `${plural(ok, "result")} succeeded in the last 7 days.` }
  if (total !== null && total > 0) return { rule: "results", points: -5, text: `${plural(total, "job")} in the last 7 days, none succeeded.` }
  return null
}

/** How many of the newest jobs of the last three days failed in a row. */
export function failedStreak(jobs: readonly HealthJob[], asOf: number): number {
  const recent = results(jobs)
    .filter((j) => between(j.created_at, asOf - 3 * DAY_MS, asOf))
    .sort((a, b) => t(b.created_at) - t(a.created_at))
  const firstOk = recent.findIndex((j) => j.status !== "failed")
  return firstOk === -1 ? recent.length : firstOk
}

function failures(f: HealthFacts): RuleHit | null {
  const streak = failedStreak(f.recentJobs, f.asOf)
  return streak >= 3 ? { rule: "failures", points: -20, text: `The last ${streak} jobs failed in a row (last 3 days).`, action: "review-failures" } : null
}

function never(f: HealthFacts): RuleHit | null {
  return f.everRan && !f.everSucceeded ? { rule: "never", points: -10, text: "Ran jobs, but none has succeeded yet.", action: "help-first-result" } : null
}

function credits(f: HealthFacts): RuleHit | null {
  return f.creditsLeft !== null && f.creditsLeft <= 0 ? { rule: "credits", points: -10, text: "No credits left.", action: "offer-credits" } : null
}

function planUsage(f: HealthFacts): RuleHit | null {
  const plan = f.plan
  if (!plan || !(plan.allotment > 0) || !(t(plan.periodStart) <= f.asOf)) return null
  const daysLeft = Math.max(0, Math.ceil((t(plan.periodEnd) - f.asOf) / DAY_MS))
  const share = plan.used / plan.allotment
  const pct = Math.round(share * 100)
  if (share < 0.2 && daysLeft <= 7) {
    return { rule: "plan-usage", points: -10, text: `Used ${pct}% of the plan's credits with ${plural(daysLeft, "day")} to renewal.`, action: "nudge-usage" }
  }
  if (share >= 0.8 && daysLeft > 7) {
    return { rule: "plan-usage", points: 5, text: `Used ${pct}% of the plan's credits with ${plural(daysLeft, "day")} to renewal.`, action: "offer-upgrade" }
  }
  return null
}

const RULES: ReadonlyArray<(f: HealthFacts) => RuleHit | null> = [recency, visits, recentResults, failures, never, credits, planUsage]

export function healthOf(f: HealthFacts): Health {
  const hits = RULES.map((rule) => rule(f)).filter((h): h is RuleHit => h !== null)
  const score = Math.max(0, Math.min(100, BASE + hits.reduce((sum, h) => sum + h.points, 0)))
  const kind = ACTION_ORDER.find((k) => hits.some((h) => h.action === k)) ?? "none"
  return {
    score,
    reasons: hits.map(({ rule, points, text }) => ({ rule, points, text })),
    nextAction: { kind, label: ACTIONS[kind] },
  }
}

/** A credit ledger row: the balance after it moved, and by how much. */
export interface LedgerPoint {
  readonly created_at: string
  readonly amount: number | null
  readonly balance_after: number | null
}

/** What was read for one moment (journey/health-reads.ts). */
export interface HealthMoment {
  readonly asOf: number
  readonly lastJobAt: string | null
  readonly lastVisitAt: string | null
  readonly weekResults: WeekResults
  readonly recentJobs: readonly HealthJob[]
  /** The newest ledger row at or before the moment, and the oldest after it; `null` when none (or not read). */
  readonly ledgerBefore: LedgerPoint | null
  readonly ledgerAfter: LedgerPoint | null
}

/** What holds for every moment. */
export interface HealthHistory {
  /** Visit start times (the last 45 days). */
  readonly visitStarts: readonly string[]
  /** When a result first succeeded; `null` when never. */
  readonly firstSuccessAt: string | null
  /** The balance now; `null` without credits. */
  readonly creditsNow: number | null
  /** What is left in the plan's pool now (profiles.subscription_credits); `null` without credits. */
  readonly planCreditsNow: number | null
  readonly plan: { readonly periodStart: string; readonly periodEnd: string; readonly allotment: number } | null
}

/**
 * The balance at the moment: now's when nothing moved since; else the balance
 * after the newest movement before it; else, when the ledger starts after it,
 * the balance before the oldest later movement (its balance less its amount).
 */
export function balanceAt(creditsNow: number | null, before: LedgerPoint | null, after: LedgerPoint | null): number | null {
  if (creditsNow === null) return null
  if (after === null) return creditsNow
  if (before !== null) return before.balance_after
  if (after.balance_after === null || after.amount === null) return null
  return after.balance_after - after.amount
}

const latest = (a: string | null, b: string | null): string | null => {
  if (a === null) return b
  if (b === null) return a
  return t(a) >= t(b) ? a : b
}

const clamp = (n: number, max: number): number => Math.max(0, Math.min(max, n))

/** The facts as they stood at the moment. */
export function healthAt(h: HealthHistory, m: HealthMoment): Health {
  const asOf = m.asOf
  const creditsLeft = balanceAt(h.creditsNow, m.ledgerBefore, m.ledgerAfter)
  const plan = h.plan
  let planFacts: HealthFacts["plan"] = null
  if (plan && h.planCreditsNow !== null) {
    const usedNow = clamp(plan.allotment - h.planCreditsNow, plan.allotment)
    const spentSince = creditsLeft !== null && h.creditsNow !== null ? Math.max(0, creditsLeft - h.creditsNow) : 0
    planFacts = { ...plan, used: clamp(usedNow - spentSince, plan.allotment) }
  }
  return healthOf({
    asOf,
    visitStarts: h.visitStarts.filter((s) => known(s, asOf)),
    lastActiveAt: latest(m.lastJobAt, m.lastVisitAt),
    weekResults: m.weekResults,
    recentJobs: m.recentJobs.filter((j) => known(j.created_at, asOf)),
    everSucceeded: h.firstSuccessAt !== null && known(h.firstSuccessAt, asOf),
    // A job at or before the moment is what having run one by then means.
    everRan: m.lastJobAt !== null && known(m.lastJobAt, asOf),
    creditsLeft,
    plan: planFacts,
  })
}
