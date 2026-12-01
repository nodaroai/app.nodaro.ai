import type { PeriodPreset } from "./copy"

/**
 * The period of the Payment checks page: two date inputs, both days included,
 * read in the admin's own time zone. Pure.
 */

export interface DayRange {
  /** `YYYY-MM-DD`, or "" for no start. */
  readonly fromDay: string
  /** `YYYY-MM-DD`, or "" for no end. */
  readonly toDay: string
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A date as a date input writes it, in local time. */
export function inputDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** How many days the "7 days" preset covers, today included. */
const WEEK_DAYS = 7

export function presetRange(preset: PeriodPreset, now: Date): DayRange {
  if (preset === "all") return { fromDay: "", toDay: "" }
  const today = inputDay(now)
  if (preset === "day") return { fromDay: today, toDay: today }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (WEEK_DAYS - 1))
  return { fromDay: inputDay(start), toDay: today }
}

const PRESETS: readonly PeriodPreset[] = ["day", "week", "all"]

/** The preset these two days are, or "custom" when they are none of them. */
export function presetOf(range: DayRange, now: Date): PeriodPreset | "custom" {
  const match = PRESETS.find((preset) => {
    const of = presetRange(preset, now)
    return of.fromDay === range.fromDay && of.toDay === range.toDay
  })
  return match ?? "custom"
}

/** A new From day. A To day that is empty, or before it, becomes the same day: one date picks a single day. */
export function withFromDay(range: DayRange, fromDay: string): DayRange {
  const toDay = fromDay && (!range.toDay || range.toDay < fromDay) ? fromDay : range.toDay
  return { fromDay, toDay }
}

/** A new To day. A From day that is empty, or after it, becomes the same day. */
export function withToDay(range: DayRange, toDay: string): DayRange {
  const fromDay = toDay && (!range.fromDay || range.fromDay > toDay) ? toDay : range.fromDay
  return { fromDay, toDay }
}

/** The first year a typed day is taken to mean: a year still being typed reads as year 2 or 20. */
const FIRST_YEAR = 2000

/**
 * Whether a date input's value is a day somebody meant: empty (the day was
 * cleared), or a real date of this century. While a date is typed, the input
 * reports every keystroke that happens to make a valid date (day 2 on the way
 * to 28, year 2 on the way to 2026); those are not acted on.
 */
export function isMeantDay(day: string): boolean {
  if (day === "") return true
  const parts = DAY.exec(day)
  return parts !== null && Number(parts[1]) >= FIRST_YEAR && localDay(day, false) !== null
}

function localDay(day: string, endOfDay: boolean): Date | null {
  const parts = DAY.exec(day)
  if (!parts) return null
  const [year, month, date] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  const at = endOfDay ? new Date(year, month - 1, date, 23, 59, 59, 999) : new Date(year, month - 1, date, 0, 0, 0, 0)
  return Number.isNaN(at.getTime()) ? null : at
}

/** The first moment of the day, local time, as the route's `from`; null for no day. */
export function dayStartIso(day: string): string | null {
  return localDay(day, false)?.toISOString() ?? null
}

/** The last moment of the day, local time, as the route's `to`; null for no day. */
export function dayEndIso(day: string): string | null {
  return localDay(day, true)?.toISOString() ?? null
}
