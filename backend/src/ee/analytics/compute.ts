import type { Facts } from "./facts/load.js"
import { isActive, dayNumber, keptSince, monthsKeptSince, ranSomething, type CostMonth, type Customer, type CustomerDay } from "./facts/types.js"
import { liveMonthlyMinor } from "./facts/money.js"
import { ahaModel, reachedAha, type AhaModel } from "./models/aha.js"
import { experimentResult, newMembers, type ExperimentResult, type ExperimentSettings, type Member } from "./models/experiment.js"
import { healthOf, type Health, type Risk, type Stage } from "./models/health.js"
import { retentionOf, type Retention } from "./models/retention.js"
import { moneyMonths, RecurringRevenue, revenueMonths, type MoneyMonth, type RevenueMonth } from "./models/revenue.js"
import { checkRisk, momentsBetween, type RiskCheck } from "./models/risk-check.js"
import { customerValues, sourceValues, valueTotals, VALUE_CURRENCY, type CustomerValue, type SourceValue, type ValueTotals } from "./models/value.js"

/**
 * Every number of the night, from what was read (facts/load.ts). Pure: the
 * same facts give the same numbers, so the screens, the assistant's answers
 * and the warehouse all say the same.
 */

export interface CustomerHealth {
  readonly userId: string
  readonly health: Health
  readonly reachedAha: boolean | null
  readonly valueUsd: number
  readonly netUsd: number
  readonly source: string
}

export interface Overview {
  readonly customers: number
  readonly newIn30Days: number
  readonly activeIn30Days: number
  /** Accounts that never ran anything. */
  readonly neverRan: number
  readonly everPaid: number
  /** Payment customers with a paid plan now: the same count as the revenue table's. */
  readonly payingNow: number
  /** The first whole day visits were kept on; null while there are none. */
  readonly visitsSince: string | null
  readonly stages: Readonly<Record<Stage, number>>
  readonly risks: Readonly<Record<Risk, number>>
}

export interface Sources {
  readonly sources: readonly SourceValue[]
  readonly totals: ValueTotals
}

export interface Revenue {
  readonly currency: string
  /** Until when the payments were read; later than that nothing is told of them. */
  readonly until: string
  readonly months: readonly RevenueMonth[]
  /** What the paid plans bring in a month by the price list, now, and the running plans as the payment provider has them: the two must agree. Null where the invoices were not read since the plans were: they say nothing of them. */
  readonly listMonthlyMinor: number | null
  readonly liveMonthlyMinor: number
}

/** What is kept of a night, by name (`analytics_results`). Counts and sums; nobody is in them. */
export interface Results {
  readonly overview: Overview
  readonly aha: AhaModel
  readonly sources: Sources
  readonly retention: Retention
  readonly revenue: Revenue
  readonly money: readonly MoneyMonth[]
  readonly costs: readonly CostMonth[]
  readonly risk: RiskCheck
  readonly experiment: ExperimentResult
}

export interface Computed {
  readonly health: readonly CustomerHealth[]
  readonly entering: readonly Member[]
  readonly results: Results
}

export interface ComputeInput {
  readonly facts: Facts
  readonly experiment: { readonly settings: ExperimentSettings; readonly members: readonly Member[] }
}

const NO_DAYS: readonly CustomerDay[] = []

function riskCheckOf(facts: Facts, days: (c: Customer) => readonly CustomerDay[]): RiskCheck {
  const people = facts.customers.map((c) => ({ id: c.id, signedUpOn: c.createdAt.slice(0, 10), days: days(c) }))
  const first = people.flatMap((p) => (p.days[0] ? [p.days[0].day] : [])).sort()[0]
  return checkRisk(people, first === undefined ? [] : momentsBetween(first, facts.today), facts.visitsSince)
}

function revenueOf(facts: Facts): { readonly revenue: Revenue; readonly payingNow: number } {
  const recurring = new RecurringRevenue(facts.lines, facts.ends, facts.changes)
  const months = revenueMonths(recurring, facts.moneyAt)
  const live = liveMonthlyMinor(facts.states, VALUE_CURRENCY)
  // The plans were read first and their invoices after them: what began, ended or was renewed between is right at one of the two.
  const [atPlans, atInvoices] = [recurring.listAt(facts.plansAt), recurring.listAt(facts.invoicesAt)]
  const nearest = Math.abs(atPlans - live) <= Math.abs(atInvoices - live) ? atPlans : atInvoices
  return {
    revenue: {
      currency: VALUE_CURRENCY, until: new Date(facts.moneyAt).toISOString(), months,
      listMonthlyMinor: facts.invoicesAt >= facts.plansAt ? nearest : null, liveMonthlyMinor: live,
    },
    payingNow: months[months.length - 1]?.payersEnd ?? 0,
  }
}

function overviewOf(facts: Facts, health: readonly CustomerHealth[], values: readonly CustomerValue[], days: (c: Customer) => readonly CustomerDay[], payingNow: number): Overview {
  const today = dayNumber(facts.today)
  const within = (day: string, n: number) => today - dayNumber(day) < n
  const stages: Record<Stage, number> = { new: 0, active: 0, left: 0 }
  const risks: Record<Risk, number> = { high: 0, medium: 0, low: 0 }
  for (const { health: h } of health) {
    stages[h.stage] += 1
    if (h.risk) risks[h.risk] += 1
  }
  return {
    customers: facts.customers.length,
    newIn30Days: facts.customers.filter((c) => within(c.createdAt, 30)).length,
    activeIn30Days: facts.customers.filter((c) => days(c).some((d) => isActive(d) && within(d.day, 30))).length,
    neverRan: facts.customers.filter((c) => !days(c).some((d) => d.runs > 0) && !((facts.oldDays.get(c.id)?.runs ?? 0) > 0)).length,
    everPaid: values.filter((v) => v.payments > 0).length,
    payingNow,
    visitsSince: facts.visitsSince,
    stages,
    risks,
  }
}

/** What each account's runs cost, in dollars, those of days that are no longer kept too. */
function costsOf(facts: Facts): ReadonlyMap<string, number> {
  return new Map(facts.customers.map(({ id }) => [id, (facts.days.get(id) ?? NO_DAYS).reduce((sum, d) => sum + d.costUsd, facts.oldDays.get(id)?.costUsd ?? 0)] as const))
}

/** The accounts that signed up since a day; all of them where none is said. Of an older one the first days are not kept, and would look like days without anything. */
const since = (customers: readonly Customer[], day: string | null): readonly Customer[] => (day === null ? customers : customers.filter((c) => c.createdAt.slice(0, 10) >= day))

type ValueOf = ReadonlyMap<string, CustomerValue>

/** The step that goes with staying, of the accounts whose first days are kept. */
function ahaOf(facts: Facts, valueOf: ValueOf, days: (c: Customer) => readonly CustomerDay[]): AhaModel {
  return ahaModel(
    since(facts.customers, keptSince(facts.today)).map((c) => ({ id: c.id, signedUpOn: c.createdAt.slice(0, 10), days: days(c), firstPaidOn: valueOf.get(c.id)?.firstPaidOn ?? null })),
    facts.today,
    facts.visitsSince,
  )
}

/** How every customer is doing, and what each is worth. */
function healthOfAll(facts: Facts, aha: AhaModel, valueOf: ValueOf, days: (c: Customer) => readonly CustomerDay[]): readonly CustomerHealth[] {
  const kept = keptSince(facts.today)
  return facts.customers.map((c): CustomerHealth => {
    const signedUpOn = c.createdAt.slice(0, 10)
    const reached = reachedAha(aha, days(c), kept !== null && signedUpOn < kept)
    return {
      userId: c.id,
      health: healthOf({
        asOf: facts.today, signedUpOn, days: days(c), visitsSince: facts.visitsSince,
        creditsLeft: c.creditsLeft, plan: facts.plans.get(c.id) ?? null, reachedAha: reached, oldDays: facts.oldDays.get(c.id) ?? null,
      }),
      reachedAha: reached,
      valueUsd: valueOf.get(c.id)?.value ?? 0,
      netUsd: valueOf.get(c.id)?.net ?? 0,
      source: c.source,
    }
  })
}

/** Who enters the experiment tonight. */
function enteringOf(facts: Facts, health: readonly CustomerHealth[], experiment: ComputeInput["experiment"]): readonly Member[] {
  return newMembers(
    experiment.settings,
    health.map((h) => ({
      userId: h.userId, health: h.health, reachable: facts.consented.has(h.userId),
      ranToday: (facts.days.get(h.userId) ?? NO_DAYS).some((d) => d.day === facts.today && ranSomething(d)),
    })),
    new Set(experiment.members.map((m) => m.userId)),
    facts.today,
  )
}

export function compute({ facts, experiment }: ComputeInput): Computed {
  const daysOf = (c: Customer) => facts.days.get(c.id) ?? NO_DAYS
  const values = customerValues({ customers: facts.customers, money: facts.money, costs: costsOf(facts), paidUntil: facts.paidUntil })
  const valueOf = new Map(values.map((v) => [v.id, v]))
  const aha = ahaOf(facts, valueOf, daysOf)
  const health = healthOfAll(facts, aha, valueOf, daysOf)
  const entering = enteringOf(facts, health, experiment)
  const sources = sourceValues(values, facts.spend, new Date(facts.moneyAt).toISOString().slice(0, 10))
  const { revenue, payingNow } = revenueOf(facts)
  return {
    health,
    entering,
    results: {
      overview: overviewOf(facts, health, values, daysOf, payingNow),
      aha,
      sources: { sources, totals: valueTotals(sources) },
      retention: retentionOf(since(facts.customers, monthsKeptSince(facts.today)).map((c) => ({ id: c.id, signedUpOn: c.createdAt.slice(0, 10), source: c.source, days: daysOf(c) })), facts.today),
      revenue,
      money: moneyMonths(facts.money),
      costs: facts.costs,
      risk: riskCheckOf(facts, daysOf),
      experiment: experimentResult(experiment.settings, [...experiment.members, ...entering], facts.days, facts.today),
    },
  }
}
