import { dayNumber, ranSomething, type CustomerDay } from "../facts/types.js"
import { shareOf, type Share } from "./stats.js"

/**
 * Who is still here: of the people who signed up in a month (or from a
 * source), how many ran something in each 30 days after. Runs alone, never
 * visits: visits are kept only from a day on, and months are compared with
 * months from before it. A stretch is asked only of people who lived through
 * all of it, so a month that has just begun never looks worse than it is. Pure.
 */

export const STRETCH_DAYS = 30
/** The first 30 days and the five after them. */
export const STRETCHES = 6

export interface RetentionPerson {
  readonly id: string
  readonly signedUpOn: string
  readonly source: string
  readonly days: readonly CustomerDay[]
}

export interface RetentionRow {
  /** `2026-09`, or a source. */
  readonly key: string
  readonly people: number
  /** Of those who lived through it, who ran something in each 30 days: the first is days 0 to 29. */
  readonly stretches: readonly Share[]
}

function ranIn(p: RetentionPerson, stretch: number): boolean {
  const start = dayNumber(p.signedUpOn) + stretch * STRETCH_DAYS
  return p.days.some((d) => ranSomething(d) && dayNumber(d.day) >= start && dayNumber(d.day) < start + STRETCH_DAYS)
}

function rowOf(key: string, people: readonly RetentionPerson[], today: string): RetentionRow {
  const now = dayNumber(today)
  return {
    key,
    people: people.length,
    stretches: Array.from({ length: STRETCHES }, (_, stretch) => {
      const asked = people.filter((p) => now - dayNumber(p.signedUpOn) >= (stretch + 1) * STRETCH_DAYS)
      return shareOf(asked.filter((p) => ranIn(p, stretch)).length, asked.length)
    }),
  }
}

function grouped(people: readonly RetentionPerson[], keyOf: (p: RetentionPerson) => string): ReadonlyMap<string, readonly RetentionPerson[]> {
  const out = new Map<string, RetentionPerson[]>()
  for (const p of people) {
    const key = keyOf(p)
    const list = out.get(key)
    if (list) list.push(p)
    else out.set(key, [p])
  }
  return out
}

export interface Retention {
  readonly all: RetentionRow
  /** By the month they signed up in, oldest first. */
  readonly byMonth: readonly RetentionRow[]
  /** By where they came from, the biggest first. */
  readonly bySource: readonly RetentionRow[]
  /** By month, of each of the biggest sources: what the funnel shows when a source is picked. */
  readonly monthsOfSource: Readonly<Record<string, readonly RetentionRow[]>>
}

/** Sources with a table of their own. */
const SOURCES_WITH_MONTHS = 12

function byMonthOf(people: readonly RetentionPerson[], today: string): readonly RetentionRow[] {
  const months = [...grouped(people, (p) => p.signedUpOn.slice(0, 7))].sort(([a], [b]) => a.localeCompare(b))
  return months.map(([key, list]) => rowOf(key, list, today))
}

export function retentionOf(people: readonly RetentionPerson[], today: string): Retention {
  const sources = [...grouped(people, (p) => p.source)].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
  return {
    all: rowOf("all", people, today),
    byMonth: byMonthOf(people, today),
    bySource: sources.map(([key, list]) => rowOf(key, list, today)),
    monthsOfSource: Object.fromEntries(sources.slice(0, SOURCES_WITH_MONTHS).map(([key, list]) => [key, byMonthOf(list, today)])),
  }
}
