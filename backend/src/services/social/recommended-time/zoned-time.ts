/** Wall clocks in a named time zone. Offsets are read for each moment, so a clock change is always counted. */
const MINUTE_MS = 60_000
const formats = new Map<string, Intl.DateTimeFormat>()

function formatOf(timeZone: string): Intl.DateTimeFormat {
  const known = formats.get(timeZone)
  if (known) return known
  const made = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  })
  formats.set(timeZone, made)
  return made
}

/** The zone's wall clock at a moment, written as if it were UTC. */
export function wallClock(at: number, timeZone: string): number {
  const part = Object.fromEntries(formatOf(timeZone).formatToParts(at).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!)
}

/**
 * The moment a wall clock (written as if it were UTC) shows in a zone: the
 * first one when it shows twice, null when the clock jumps over it.
 */
export function momentAt(wall: number, timeZone: string): number | null {
  const DAY = 24 * 60 * MINUTE_MS
  const offsets = [wall - DAY, wall + DAY].map((near) => wallClock(near, timeZone) - near)
  const moments = offsets.map((offset) => wall - offset).filter((moment) => wallClock(moment, timeZone) === wall)
  return moments.length > 0 ? Math.min(...moments) : null
}

/** A moment as people there would write it: "Wed 2026-12-30T16:00-05:00". */
export function localStamp(at: Date, timeZone: string): string {
  const offset = Math.round((wallClock(at.getTime(), timeZone) - at.getTime()) / 60_000)
  const wall = new Date(at.getTime() + offset * 60_000)
  const two = (n: number) => String(Math.trunc(n)).padStart(2, "0")
  const day = wall.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })
  return `${day} ${wall.toISOString().slice(0, 16)}${offset < 0 ? "-" : "+"}${two(Math.abs(offset) / 60)}:${two(Math.abs(offset) % 60)}`
}
