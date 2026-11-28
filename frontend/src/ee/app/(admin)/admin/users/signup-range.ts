import type { SignupRange } from "@/ee/components/admin/journey/source-api"

/**
 * The Users page's sign-up date filter: a preset, or From/To dates (local
 * days, both ends included). The range is worked out once, when it is picked,
 * so the query key does not move with the clock.
 */

export type SignupPreset = "today" | "7d" | "30d" | "all" | "custom"

export const SIGNUP_PRESETS: ReadonlyArray<{ readonly id: Exclude<SignupPreset, "custom">; readonly label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "all", label: "All time" },
]

export const ALL_TIME: SignupRange = { from: null, to: null }

const DAY_MS = 86_400_000

function startOfLocalDay(ms: number): Date {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function presetRange(preset: Exclude<SignupPreset, "custom">, now: number): SignupRange {
  switch (preset) {
    case "today":
      return { from: startOfLocalDay(now).toISOString(), to: null }
    case "7d":
      return { from: new Date(now - 7 * DAY_MS).toISOString(), to: null }
    case "30d":
      return { from: new Date(now - 30 * DAY_MS).toISOString(), to: null }
    case "all":
      return ALL_TIME
  }
}

/** A `yyyy-mm-dd` input as a local day, or null. */
function localDay(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : d
}

/** The local day of a moment, as a date input holds it. */
export function localDayOf(iso: string): string {
  const d = new Date(iso)
  const two = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** From/To dates as a range (To's whole day included); null when To comes before From. */
export function customRange(fromDay: string, toDay: string): SignupRange | null {
  const from = localDay(fromDay)
  const toStart = localDay(toDay)
  const to = toStart ? new Date(toStart.getFullYear(), toStart.getMonth(), toStart.getDate() + 1) : null
  if (from && to && to.getTime() <= from.getTime()) return null
  return { from: from ? from.toISOString() : null, to: to ? to.toISOString() : null }
}

export function isAllTime(range: SignupRange): boolean {
  return range.from === null && range.to === null
}
