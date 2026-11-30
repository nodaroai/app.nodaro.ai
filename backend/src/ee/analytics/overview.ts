import { dayNumber, dayOf } from "./facts/types.js"
import { liveHealth, type LiveHealth } from "./live.js"
import { AHA_WORDS, type AhaAction } from "./models/aha.js"
import { stillIn } from "./models/experiment.js"
import type { Risk, Stage, Words } from "./models/health.js"
import { readExperimentsOf, readHealthDays, type ExperimentState, type HealthDay } from "./read.js"
import { readExperiment, readResult } from "./store.js"
import { readFailedRuns, type Called, type FailedRun } from "./weekly/drill.js"

/**
 * How one customer is doing, as the per-user dashboard shows it
 * (`GET /v1/admin/users/:id/overview`): the numbers of the customer analytics
 * in the shape the dashboard has, with the risk of leaving, the step that goes
 * with staying and the experiments the account is in. Null where the analytics
 * are not on this database, so the dashboard falls back to its own rules.
 */

export interface DashboardHealth {
  readonly score: number
  readonly stage: Stage
  readonly risk: Risk | null
  readonly reasons: readonly { readonly rule: string; readonly points: number; readonly text: string; readonly textHe: string }[]
  readonly nextAction: { readonly kind: string; readonly label: string; readonly labelHe: string }
  /** Null where no score was kept a week ago: the account is newer, had left, or scores were not kept yet. */
  readonly weekAgo: { readonly score: number } | null
  readonly change: number | null
}

/** A failed run, to open: what a reason about failures points at. */
export interface FailedRunLink {
  readonly id: string
  readonly at: string
  readonly model: string
  readonly kind: string
  /** The same, as the code has it and as it reads. */
  readonly ran: Called
  readonly what: Words
}

export interface DashboardAha {
  /** The step that goes with staying; null until it is known. */
  readonly step: AhaAction | null
  readonly words: Words | null
  readonly reached: boolean | null
  /** It goes with paying and that is not chance; else it is the best candidate so far. */
  readonly proven: boolean
}

/** The experiment the account is in now, and which half. */
export interface DashboardExperiment extends ExperimentState {
  /** Still running: the comparison group gets no message. */
  readonly running: boolean
}

export interface CustomerOverview {
  readonly health: DashboardHealth & {
    /** The score of each day it was kept, oldest first, over the last eight weeks. */
    readonly days: readonly Pick<HealthDay, "day" | "score">[]
    /** The newest failed runs of the last week, newest first. */
    readonly failedRuns: readonly FailedRunLink[]
  }
  readonly aha: DashboardAha
  readonly experiments: readonly DashboardExperiment[]
}

export interface OverviewParts {
  readonly live: LiveHealth
  /** The step goes with paying and that is not chance. */
  readonly proven: boolean
  readonly experiments: readonly DashboardExperiment[]
  readonly days: readonly HealthDay[]
  readonly failedRuns: readonly FailedRun[]
}

export function customerOverview({ live, proven, experiments, days, failedRuns }: OverviewParts): CustomerOverview {
  const { health } = live
  return {
    health: {
      score: health.score,
      stage: health.stage,
      risk: health.risk,
      reasons: health.reasons.map(({ rule, points, text }) => ({ rule, points, text: text.en, textHe: text.he })),
      nextAction: { kind: health.nextAction.kind, label: health.nextAction.label.en, labelHe: health.nextAction.label.he },
      weekAgo: live.weekAgo === null ? null : { score: live.weekAgo },
      change: live.weekAgo === null ? null : health.score - live.weekAgo,
      days: days.map(({ day, score }) => ({ day, score })),
      failedRuns: failedRuns.map(({ id, at, model, kind, kindName, what }) => ({ id, at, model, kind: kindName, ran: { name: kind, label: kindName }, what })),
    },
    aha: { step: live.aha, words: live.aha === null ? null : AHA_WORDS[live.aha], reached: live.reachedAha, proven },
    experiments,
  }
}

/** Reasons that point at runs that failed. */
const ABOUT_FAILURES: ReadonlySet<string> = new Set(["failures", "results", "never"])
const CHART_DAYS = 56
const FAILED_DAYS = 7
const MAX_FAILED = 5
const DAY_MS = 86_400_000

export async function readCustomerOverview(userId: string, now: number = Date.now()): Promise<CustomerOverview | null> {
  const today = new Date(now).toISOString().slice(0, 10)
  const [live, experiments, settings, aha, days] = await Promise.all([
    liveHealth(userId, now), readExperimentsOf(userId), readExperiment(), readResult("aha"), readHealthDays(userId, dayOf(dayNumber(today) - CHART_DAYS + 1)),
  ])
  if (!live) return null
  const failed = live.health.reasons.some((r) => r.points < 0 && ABOUT_FAILURES.has(r.rule))
  const failedRuns = failed ? await readFailedRuns({ from: new Date(now - FAILED_DAYS * DAY_MS).toISOString(), to: new Date(now).toISOString() }, [userId], MAX_FAILED) : []
  return customerOverview({
    live,
    proven: aha?.data.moment != null,
    experiments: experiments.map((e) => ({ ...e, running: e.experiment === settings.key && stillIn(settings, e.enteredOn, today) })),
    days,
    failedRuns,
  })
}
