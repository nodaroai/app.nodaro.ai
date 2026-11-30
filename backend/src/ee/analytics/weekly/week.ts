import { dayNumber, dayOf } from "../facts/types.js"
import type { Words } from "../models/health.js"

/** A week of the summary: Monday to Sunday (UTC, as the customer days are), named by its Monday. Pure. */

export interface WeekRange {
  /** The Monday it began, `YYYY-MM-DD`. */
  readonly week: string
  readonly from: string
  /** The Monday after it: not part of it. */
  readonly to: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
export const DAYS_IN_WEEK = 7
/** 1970-01-01 was a Thursday: day 4 was the first Monday. */
const FIRST_MONDAY = 4

const isMonday = (n: number): boolean => (n - FIRST_MONDAY) % DAYS_IN_WEEK === 0

/** The Monday of a day's week. */
export function weekOf(day: string): string {
  const n = dayNumber(day)
  return dayOf(n - ((((n - FIRST_MONDAY) % DAYS_IN_WEEK) + DAYS_IN_WEEK) % DAYS_IN_WEEK))
}

/** Whether a text names a week: a real Monday. */
export function isWeek(text: string): boolean {
  if (!DAY.test(text)) return false
  const n = dayNumber(text)
  return Number.isFinite(n) && dayOf(n) === text && isMonday(n)
}

export const weekBefore = (week: string, weeks = 1): string => dayOf(dayNumber(week) - weeks * DAYS_IN_WEEK)
export const weekAfter = (week: string): string => weekBefore(week, -1)

export function weekRange(week: string): WeekRange {
  return { week, from: `${week}T00:00:00.000Z`, to: `${weekAfter(week)}T00:00:00.000Z` }
}

/** The last whole week before a moment. */
export const lastWeek = (now: number): string => weekBefore(weekOf(new Date(now).toISOString().slice(0, 10)))

/** The Sunday a week ended on. */
export const lastDayOf = (week: string): string => dayOf(dayNumber(week) + DAYS_IN_WEEK - 1)

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const
const MONTHS_HE = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"] as const

const parts = (day: string) => ({ d: Number(day.slice(8, 10)), m: Number(day.slice(5, 7)) - 1, y: day.slice(0, 4) })

/** "16–22 Nov 2026" and "16 עד 22 בנובמבר 2026"; a week over two months names both, and one over two years each with its own. */
export function weekWords(week: string): Words {
  const from = parts(week)
  const to = parts(lastDayOf(week))
  const en = (p: { d: number; m: number }) => `${p.d} ${MONTHS_EN[p.m] ?? ""}`
  const he = (p: { d: number; m: number }) => `${p.d} ב${MONTHS_HE[p.m] ?? ""}`
  if (from.m === to.m) return { en: `${from.d}–${en(to)} ${to.y}`, he: `${from.d} עד ${he(to)} ${to.y}` }
  const year = from.y === to.y ? "" : ` ${from.y}`
  return { en: `${en(from)}${year} – ${en(to)} ${to.y}`, he: `${he(from)}${year} עד ${he(to)} ${to.y}` }
}
