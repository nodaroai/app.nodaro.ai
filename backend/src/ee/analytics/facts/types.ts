import { KEEP_DAYS } from "../warehouse/types.js"

/** What the models are given: an account and its days (migration 870). No name, no email, nothing a person wrote. */

/** One account's day, as counts (`customer_days`). */
export interface CustomerDay {
  readonly userId: string
  /** `YYYY-MM-DD`, UTC. */
  readonly day: string
  /** How often it asked for something itself: not what a schedule, a webhook or a bot started for it. */
  readonly asked: number
  /** Results, also those that were started for it. */
  readonly runs: number
  readonly succeeded: number
  readonly failed: number
  readonly images: number
  readonly videos: number
  readonly audio: number
  /** How many of the day's last attempts failed in a row. */
  readonly failedInARow: number
  readonly waitedRuns: number
  readonly waitMs: number
  readonly creditsUsed: number
  /** Without what an organization paid for. */
  readonly ownCreditsUsed: number
  readonly costUsd: number
  readonly shares: number
  readonly workflows: number
  readonly fromTemplate: number
  readonly invites: number
  readonly visits: number
  readonly visitSeconds: number
}

export interface Customer {
  readonly id: string
  readonly createdAt: string
  readonly tier: string
  /** Credits left now; null where there are none. */
  readonly creditsLeft: number | null
  /** Where the account first came from; "unknown" from before that was kept. */
  readonly source: string
  readonly subscriptionEndedAt: string | null
}

/** What an account's days that are no longer kept came to (`customer_old_days`). */
export interface OldDays {
  readonly runs: number
  readonly succeeded: number
  readonly costUsd: number
}

/** What the customers' runs of a month cost, in dollars. */
export interface CostMonth {
  /** `YYYY-MM`. */
  readonly month: string
  readonly usd: number
}

const DAY_MS = 86_400_000

/** Days since 1970 of a `YYYY-MM-DD` (or the day of a moment, UTC). */
export const dayNumber = (day: string): number => Math.floor(Date.parse(day.length === 10 ? `${day}T00:00:00Z` : day) / DAY_MS)

export const dayOf = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10)

/** Nothing was run before this. */
export const FIRST_DAY = "2025-01-01"

/** The first day that is still kept of what people did; null while all of it is. What an account did before it is known as one sum only. */
export function keptSince(today: string): string | null {
  const first = dayOf(dayNumber(today) - KEEP_DAYS.behavior)
  return first > FIRST_DAY ? first : null
}

/** The first whole month that is still kept; null while all of them are. */
export function monthsKeptSince(today: string): string | null {
  const first = keptSince(today)
  if (first === null || first.endsWith("-01")) return first
  return new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 1)).toISOString().slice(0, 10)
}

/** Days from one day to another; minus when the other is earlier. */
export const daysBetween = (from: string, to: string): number => dayNumber(to) - dayNumber(from)

/** A day somebody did something on: asked for a result, or visited. What runs by itself is nobody's doing. */
export const isActive = (d: CustomerDay): boolean => d.asked > 0 || d.visits > 0

/** A day somebody asked for a result on. */
export const ranSomething = (d: CustomerDay): boolean => d.asked > 0

/** A day with anything on it, also what ran by itself. */
export const isInUse = (d: CustomerDay): boolean => isActive(d) || d.runs > 0

/**
 * The first whole day visits were kept on (migration 795): the day after the
 * first one with any; null while there are none. What compares a stretch of
 * time with another, or one person's with another's, counts runs alone where
 * it began before it: a past without visits would look worse than a present
 * that has them.
 */
export function visitsSinceOf(days: Iterable<readonly CustomerDay[]>): string | null {
  let first: string | null = null
  for (const list of days) {
    for (const d of list) if (d.visits > 0 && (first === null || d.day < first)) first = d.day
  }
  return first === null ? null : dayOf(dayNumber(first) + 1)
}

/** Whether visits were kept from the beginning of a stretch on. `undefined`: they always were. */
export const visitsKnownFrom = (from: number, visitsSince: string | null | undefined): boolean =>
  visitsSince === undefined || (visitsSince !== null && dayNumber(visitsSince) <= from)

/** The same days as if nobody's visits had been kept. */
export const withoutVisits = (days: readonly CustomerDay[]): readonly CustomerDay[] =>
  days.filter((d) => d.visits === 0 || d.asked > 0 || d.runs > 0).map((d) => (d.visits === 0 ? d : { ...d, visits: 0, visitSeconds: 0 }))

/** The days of each account, oldest first. */
export function daysByCustomer(days: readonly CustomerDay[]): ReadonlyMap<string, readonly CustomerDay[]> {
  const out = new Map<string, CustomerDay[]>()
  for (const d of days) {
    const list = out.get(d.userId)
    if (list) list.push(d)
    else out.set(d.userId, [d])
  }
  for (const list of out.values()) list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  return out
}
