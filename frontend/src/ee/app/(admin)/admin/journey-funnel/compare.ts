import type { DayRange } from "./range-presets"
import { shiftDays } from "./range-presets"

/**
 * Setting the days picked beside the same days earlier: 7, 14 and 21 days
 * before, so each day is set against the same weekday. Pure.
 */
export const REFERENCE_OFFSETS = [7, 14, 21] as const
export type ReferenceOffset = (typeof REFERENCE_OFFSETS)[number]

const DAY_MS = 86_400_000

export interface Reference {
  readonly offset: ReferenceOffset
  /** The same days, `offset` days earlier. */
  readonly days: DayRange
  /** The same range as instants. */
  readonly range: { readonly from: string; readonly to: string }
  /**
   * The moment the earlier accounts are read at: `offset` days before `now`,
   * so they have had exactly the time the accounts of the days picked have
   * had by now.
   */
  readonly asOf: string
}

/** The three references of a range; none for days that are not days. `now` is fixed by the caller, so the answer is stable. */
export function referencesOf(days: DayRange, range: { readonly from: string; readonly to: string }, now: number): Reference[] {
  return REFERENCE_OFFSETS.flatMap((offset): Reference[] => {
    const earlier = shiftDays(days, -offset)
    if (!earlier) return []
    return [
      {
        offset,
        days: earlier,
        range: {
          from: new Date(Date.parse(range.from) - offset * DAY_MS).toISOString(),
          to: new Date(Date.parse(range.to) - offset * DAY_MS).toISOString(),
        },
        asOf: new Date(now - offset * DAY_MS).toISOString(),
      },
    ]
  })
}

/** A number that may be set against another: null when it is not counted over every day of its range. */
export type Comparable = number | null

/** The change from `earlier` to `current` as a share of `earlier` (0.12 is +12%); null when either is missing or there was nothing earlier. */
export function changeOf(current: Comparable, earlier: Comparable): number | null {
  if (current === null || earlier === null || earlier <= 0) return null
  return (current - earlier) / earlier
}

/** "+12%", "−3%", "0%", "+340%"; "—" for no change to tell. */
export function changeText(change: number | null): string {
  if (change === null) return "—"
  const percent = Math.round(change * 100)
  if (percent === 0) return "0%"
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent).toLocaleString("en-US")}%`
}

/** The change of a share in points: 0.41 against 0.38 is "+3 pts". */
export function pointsText(current: number | null, earlier: number | null): string | null {
  if (current === null || earlier === null) return null
  const points = Math.round((current - earlier) * 100)
  if (points === 0) return "0 pts"
  return `${points > 0 ? "+" : "−"}${Math.abs(points)} pts`
}

export const offsetLabel = (offset: number): string => `${offset} days before`
