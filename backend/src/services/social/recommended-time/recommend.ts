import { SLOTS, type Slot } from "./slots.js"
import { momentAt, wallClock } from "./zoned-time.js"

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const DAYS_AHEAD = 7
/** A recommended time is at least this far away. */
const LEAD_MS = 15 * MINUTE_MS
/** Two posts of one account are recommended at least this far apart. */
export const SPACING_MS = 4 * HOUR_MS
export const HORIZON_HOURS = 48

export interface RecommendInput {
  readonly network: string
  readonly format?: Slot["format"]
  /** The audience's IANA time zone. */
  readonly timeZone: string
  readonly now: Date
  /** The account's other posts. */
  readonly occupied: readonly Date[]
  readonly horizonHours?: number
  readonly spacingMs?: number
}

export interface Recommendation {
  readonly at: Date
  readonly slot: Slot
  /** False when nothing was free inside the horizon, so it is further away. */
  readonly withinHorizon: boolean
}

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

const slotsOf = (network: string, format: Slot["format"]): readonly Slot[] =>
  SLOTS.filter((slot) => slot.network === network && (!slot.format || slot.format === format))

/**
 * A slot's minutes of the day, the preferred one first: an hour before its end,
 * then its other half-hour marks, nearest first.
 */
function marksOf(slot: Slot): readonly number[] {
  const [start, end] = [minutesOf(slot.start), minutesOf(slot.end)]
  const preferred = end - 60
  const marks = Array.from({ length: Math.ceil((end - start) / 30) }, (_, i) => start + i * 30)
  return [...marks].sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || a - b)
}

const isFree = (at: number, occupied: readonly Date[], spacingMs: number): boolean =>
  occupied.every((other) => Math.abs(other.getTime() - at) >= spacingMs)

/** The time to use inside one slot on one day (`midnight` as a wall clock), or null. */
function timeIn(slot: Slot, midnight: number, input: RecommendInput): number | null {
  const { timeZone, now, occupied, spacingMs = SPACING_MS } = input
  const earliest = now.getTime() + LEAD_MS
  const marks = marksOf(slot)
  const usable = (minutes: number): number | null => {
    const at = momentAt(midnight + minutes * MINUTE_MS, timeZone)
    return at !== null && at >= earliest && isFree(at, occupied, spacingMs) ? at : null
  }
  // The preferred hour is gone but the slot is still open: the next quarter of an hour.
  const quarter = Math.ceil((wallClock(earliest + MINUTE_MS - 1, timeZone) - midnight) / MINUTE_MS / 15) * 15
  const late = quarter > marks[0]! && quarter < minutesOf(slot.end)
  for (const minutes of late ? [quarter, ...marks] : marks) {
    const at = usable(minutes)
    if (at !== null) return at
  }
  return null
}

interface Candidate {
  readonly at: number
  readonly slot: Slot
  readonly day: number
}

/** A time in every slot of the coming week that still has one. */
function candidatesOf(input: RecommendInput): readonly Candidate[] {
  const { network, format, timeZone, now } = input
  const today = Math.floor(wallClock(now.getTime(), timeZone) / DAY_MS) * DAY_MS
  const last = now.getTime() + DAYS_AHEAD * DAY_MS
  return Array.from({ length: DAYS_AHEAD + 1 }, (_, day) => today + day * DAY_MS).flatMap((midnight) =>
    slotsOf(network, format)
      .filter((slot) => slot.days.includes(new Date(midnight).getUTCDay()))
      .flatMap((slot) => {
        const at = timeIn(slot, midnight, input)
        return at !== null && at <= last ? [{ at, slot, day: midnight }] : []
      }),
  )
}

const better = (a: Candidate, b: Candidate): Candidate => (b.slot.score > a.slot.score || (b.slot.score === a.slot.score && b.at < a.at) ? b : a)

/** The recommended time for one post, or null when a whole week has none. */
export function recommend(input: RecommendInput): Recommendation | null {
  const { now, horizonHours = HORIZON_HOURS } = input
  const found = candidatesOf(input)
  const near = found.filter(({ at }) => at <= now.getTime() + horizonHours * HOUR_MS)
  const best = near.length > 0
    ? near.reduce(better)
    : found.reduce<Candidate | null>((a, b) => (a && a.at <= b.at ? a : b), null)
  return best && { at: new Date(best.at), slot: best.slot, withinHorizon: near.length > 0 }
}

/** The best time on each day of the coming week that has one, the audience's days in order; `chosen` stands for its own day. */
export function recommendDays(input: RecommendInput, chosen: Date): readonly Date[] {
  const byDay = new Map<number, Candidate>()
  for (const candidate of candidatesOf(input)) {
    const best = byDay.get(candidate.day)
    if (best?.at === chosen.getTime()) continue
    byDay.set(candidate.day, !best || candidate.at === chosen.getTime() ? candidate : better(best, candidate))
  }
  return [...byDay.values()].map(({ at }) => new Date(at)).sort((a, b) => a.getTime() - b.getTime())
}

/** The slot a moment falls in, or null. */
export function slotAt(at: Date, network: string, format: Slot["format"], timeZone: string): Slot | null {
  const wall = new Date(wallClock(at.getTime(), timeZone))
  const minutes = wall.getUTCHours() * 60 + wall.getUTCMinutes()
  return (
    slotsOf(network, format).find((slot) => slot.days.includes(wall.getUTCDay()) && minutes >= minutesOf(slot.start) && minutes < minutesOf(slot.end)) ?? null
  )
}

/** Whether a moment still keeps its distance from the account's other posts. */
export const keepsDistance = (at: Date, occupied: readonly Date[], spacingMs = SPACING_MS): boolean => isFree(at.getTime(), occupied, spacingMs)

/** A slot as it is kept on a post, beside the table's version. */
export const slotName = (slot: Slot): string =>
  [slot.network, ...(slot.format ? [slot.format] : []), slot.days.join(""), `${slot.start}-${slot.end}`].join(" ")
