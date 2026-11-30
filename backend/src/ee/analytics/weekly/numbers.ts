import type { Facts } from "../facts/load.js"
import { dayNumber, isActive, keptSince, ranSomething, visitsKnownFrom, type Customer, type CustomerDay } from "../facts/types.js"
import { didAction, type AhaAction } from "../models/aha.js"
import { customerValues, type CustomerValue } from "../models/value.js"
import { round } from "../models/stats.js"
import type { WeekRange } from "./week.js"

/**
 * The week in numbers: how many signed up, got their first result, reached the
 * step that goes with staying and paid for the first time; where the new ones
 * came from and how many of each made something. Accounts, the company's own
 * left out. Pure.
 */

export interface WeekNumbers {
  readonly signedUp: number
  /** Accounts whose first result that came out well was in the week. */
  readonly firstResult: number
  /** Accounts that reached the step for the first time in the week; null while the step is not known. */
  readonly aha: number | null
  /** Accounts that paid for the first time in the week. */
  readonly paid: number
  /** Accounts that ran or visited anything; that ran anything, where the two weeks compared do not both have visits. */
  readonly active: number
  readonly runs: number
  readonly failedRuns: number
  /** What payments of the week left after the payment provider's fees and what was returned, in dollars. */
  readonly netUsd: number
}

export interface SourceWeek {
  readonly source: string
  readonly signedUp: number
  /** Of those, who made something by the end of the week. */
  readonly made: number
  /** Who signed up from it the week before. */
  readonly before: number
}

const NO_DAYS: readonly CustomerDay[] = []

/** Days, a customer's, within a range; ordered as they were. */
export const daysIn = (days: readonly CustomerDay[], range: WeekRange): readonly CustomerDay[] => {
  const to = range.to.slice(0, 10)
  return days.filter((d) => d.day >= range.week && d.day < to)
}

export const daysUntil = (days: readonly CustomerDay[], range: WeekRange): readonly CustomerDay[] => {
  const to = range.to.slice(0, 10)
  return days.filter((d) => d.day < to)
}

const daysBefore = (days: readonly CustomerDay[], range: WeekRange): readonly CustomerDay[] => days.filter((d) => d.day < range.week)

export const isInWeek = (moment: string, range: WeekRange): boolean => moment.slice(0, 10) >= range.week && moment.slice(0, 10) < range.to.slice(0, 10)

export const daysOf = (facts: Facts, id: string): readonly CustomerDay[] => facts.days.get(id) ?? NO_DAYS

export const add = (days: readonly CustomerDay[], of: (d: CustomerDay) => number): number => days.reduce((sum, d) => sum + of(d), 0)

/** Whether visits were kept all through a week and since. */
export const visitsKnownIn = (facts: Facts, range: WeekRange): boolean => visitsKnownFrom(dayNumber(range.week), facts.visitsSince)

/** Who signed up in the week. */
export const newIn = (facts: Facts, range: WeekRange): readonly Customer[] => facts.customers.filter((c) => isInWeek(c.createdAt, range))

/** Whether an account made anything by the end of the week. */
export const madeSomething = (facts: Facts, id: string, range: WeekRange): boolean => add(daysUntil(daysOf(facts, id), range), (d) => d.succeeded) > 0

/** The values of every account: who paid, and when first. */
export function valuesOf(facts: Facts): readonly CustomerValue[] {
  return customerValues({ customers: facts.customers, money: facts.money, costs: new Map(), paidUntil: facts.paidUntil })
}

function reachedIn(action: AhaAction, days: readonly CustomerDay[], range: WeekRange): boolean {
  return didAction(action, daysUntil(days, range)) && !didAction(action, daysBefore(days, range))
}

function firstResultIn(days: readonly CustomerDay[], range: WeekRange): boolean {
  return add(daysIn(days, range), (d) => d.succeeded) > 0 && add(daysBefore(days, range), (d) => d.succeeded) === 0
}

/** Whether all of an account's days are kept: of an older one it cannot be told whether something was for the first time. */
function isWhole(facts: Facts, c: Customer): boolean {
  const kept = keptSince(facts.today)
  return kept === null || c.createdAt.slice(0, 10) >= kept
}

function netOf(facts: Facts, range: WeekRange): number {
  const inWeek = facts.money.filter((e) => e.currency === "usd" && e.at >= range.from && e.at < range.to)
  return round(inWeek.reduce((sum, e) => sum + e.netMinor, 0) / 100, 2)
}

export function weekNumbers(facts: Facts, range: WeekRange, aha: AhaAction | null, withVisits = true): WeekNumbers {
  const everyone = facts.customers.map((c) => daysOf(facts, c.id))
  const whole = facts.customers.filter((c) => isWhole(facts, c)).map((c) => daysOf(facts, c.id))
  const inWeek = everyone.map((days) => daysIn(days, range))
  const firstPaid = valuesOf(facts).map((v) => v.firstPaidOn)
  return {
    signedUp: newIn(facts, range).length,
    firstResult: whole.filter((days) => firstResultIn(days, range)).length,
    aha: aha === null ? null : whole.filter((days) => reachedIn(aha, days, range)).length,
    paid: firstPaid.filter((on) => on !== null && isInWeek(on, range)).length,
    active: inWeek.filter((days) => days.some(withVisits ? isActive : ranSomething)).length,
    runs: inWeek.reduce((sum, days) => sum + add(days, (d) => d.runs), 0),
    failedRuns: inWeek.reduce((sum, days) => sum + add(days, (d) => d.failed), 0),
    netUsd: netOf(facts, range),
  }
}

/** Where the new accounts came from, the biggest first. */
export function sourcesOf(facts: Facts, range: WeekRange, before: WeekRange): readonly SourceWeek[] {
  const count = (list: readonly Customer[]): ReadonlyMap<string, readonly Customer[]> => {
    const out = new Map<string, Customer[]>()
    for (const c of list) {
      const of = out.get(c.source)
      if (of) of.push(c)
      else out.set(c.source, [c])
    }
    return out
  }
  const now = count(newIn(facts, range))
  const was = count(newIn(facts, before))
  return [...new Set([...now.keys(), ...was.keys()])]
    .map((source): SourceWeek => {
      const people = now.get(source) ?? []
      return { source, signedUp: people.length, made: people.filter((c) => madeSomething(facts, c.id, range)).length, before: was.get(source)?.length ?? 0 }
    })
    .sort((a, b) => b.signedUp - a.signedUp || b.before - a.before || a.source.localeCompare(b.source))
}
