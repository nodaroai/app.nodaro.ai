import { dayAfter } from "./funnel-copy"

/**
 * The days the Funnel page reads, picked in one press: every day is a UTC day,
 * as the page counts them, and both ends are included.
 */
export interface DayRange {
  readonly fromDay: string
  readonly toDay: string
}

export const RANGE_PRESETS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last-7", label: "Last 7 days" },
  { id: "last-14", label: "Last 14 days" },
  { id: "last-30", label: "Last 30 days" },
  { id: "this-week", label: "This week" },
  { id: "last-week", label: "Last week" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
] as const

export type RangePresetId = (typeof RANGE_PRESETS)[number]["id"]

const DAY_MS = 86_400_000
const at = (day: string): number => Date.parse(`${day}T00:00:00.000Z`)
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The Monday of a day's UTC week. */
function mondayOf(day: string): string {
  const weekday = (new Date(at(day)).getUTCDay() + 6) % 7
  return dayOf(at(day) - weekday * DAY_MS)
}

/** The first day of the month `months` after a day's month. */
function monthStart(day: string, months = 0): string {
  const d = new Date(at(day))
  return dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1))
}

/** A preset's days, counted back from `today` (a UTC day). A week is Monday to Sunday. */
export function presetRange(id: RangePresetId, today: string): DayRange {
  const back = (days: number) => dayOf(at(today) - days * DAY_MS)
  switch (id) {
    case "today":
      return { fromDay: today, toDay: today }
    case "yesterday":
      return { fromDay: back(1), toDay: back(1) }
    case "last-7":
      return { fromDay: back(6), toDay: today }
    case "last-14":
      return { fromDay: back(13), toDay: today }
    case "last-30":
      return { fromDay: back(29), toDay: today }
    case "this-week":
      return { fromDay: mondayOf(today), toDay: today }
    case "last-week": {
      const monday = dayOf(at(mondayOf(today)) - 7 * DAY_MS)
      return { fromDay: monday, toDay: dayOf(at(monday) + 6 * DAY_MS) }
    }
    case "this-month":
      return { fromDay: monthStart(today), toDay: today }
    case "last-month":
      return { fromDay: monthStart(today, -1), toDay: dayOf(at(monthStart(today)) - DAY_MS) }
  }
}

/** The preset the days are, if any: its button is shown pressed. */
export function presetOf(range: DayRange, today: string): RangePresetId | null {
  return RANGE_PRESETS.find((p) => {
    const r = presetRange(p.id, today)
    return r.fromDay === range.fromDay && r.toDay === range.toDay
  })?.id ?? null
}

/** How many days the range holds, both ends included; 0 for one that is not a range. */
export function daysIn(range: DayRange): number {
  const n = (at(range.toDay) - at(range.fromDay)) / DAY_MS + 1
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 0
}

/** The same days moved by `by` days (negative is earlier); null for days that are not days. */
export function shiftDays(range: DayRange, by: number): DayRange | null {
  const fromDay = dayAfter(range.fromDay, by)
  const toDay = dayAfter(range.toDay, by)
  return fromDay && toDay ? { fromDay, toDay } : null
}

/**
 * The range one whole length earlier or later, so the days never overlap: a
 * week steps by a week, one day by one day. Null when the step forward would
 * pass `today`.
 */
export function stepRange(range: DayRange, direction: -1 | 1, today: string): DayRange | null {
  const length = daysIn(range)
  if (length === 0) return null
  const next = shiftDays(range, direction * length)
  return next && next.toDay <= today ? next : null
}
