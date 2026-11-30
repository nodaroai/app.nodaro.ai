/**
 * The little statistics the numbers need: how sure a share is, whether two
 * shares really differ, and how many people a test needs. Pure, and checked
 * against published values in its tests.
 */

export interface Interval {
  readonly low: number
  readonly high: number
}

/** 95% two-sided. */
const Z95 = 1.959963984540054
/** 80% power, one-sided. */
const Z80 = 0.8416212335729143

export interface Share {
  readonly count: number
  readonly of: number
  /** Null when there is nobody to take a share of. */
  readonly share: number | null
  /** Where the true share is, 95% of the time (Wilson's interval). */
  readonly sure: Interval | null
}

/** Wilson's score interval: right for few people and for shares near 0 or 1, where the usual one is not. */
export function wilson(count: number, of: number, z: number = Z95): Interval | null {
  if (!(of > 0)) return null
  const p = count / of
  const z2 = z * z
  const centre = p + z2 / (2 * of)
  const spread = z * Math.sqrt((p * (1 - p)) / of + z2 / (4 * of * of))
  const scale = 1 + z2 / of
  return { low: Math.max(0, (centre - spread) / scale), high: Math.min(1, (centre + spread) / scale) }
}

export function shareOf(count: number, of: number): Share {
  return { count, of, share: of > 0 ? count / of : null, sure: wilson(count, of) }
}

/** The standard normal distribution up to z (Abramowitz & Stegun 26.2.17; error below 7.5e-8). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2)
  const tail = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z >= 0 ? 1 - tail : tail
}

export interface TwoShares {
  readonly a: Share
  readonly b: Share
  /** a's share less b's. */
  readonly difference: number | null
  /** Where the true difference is, 95% of the time (Newcombe's interval). */
  readonly sure: Interval | null
  /** How likely a difference this big is by chance alone; null when it cannot be said. */
  readonly p: number | null
}

/** Whether two shares differ: the difference, how sure, and how likely it is chance (pooled z test). */
export function compareShares(countA: number, ofA: number, countB: number, ofB: number): TwoShares {
  const a = shareOf(countA, ofA)
  const b = shareOf(countB, ofB)
  if (a.share === null || b.share === null || !a.sure || !b.sure) return { a, b, difference: null, sure: null, p: null }
  const difference = a.share - b.share
  const sure = {
    low: difference - Math.sqrt((a.share - a.sure.low) ** 2 + (b.sure.high - b.share) ** 2),
    high: difference + Math.sqrt((a.sure.high - a.share) ** 2 + (b.share - b.sure.low) ** 2),
  }
  const pooled = (countA + countB) / (ofA + ofB)
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / ofA + 1 / ofB))
  return { a, b, difference, sure, p: se > 0 ? 2 * (1 - normalCdf(Math.abs(difference) / se)) : null }
}

/** Holm's correction: several questions asked at once, each chance made as big as that makes it. */
export function holm(ps: readonly (number | null)[]): (number | null)[] {
  const known = ps.map((p, i) => ({ p, i })).filter((x): x is { p: number; i: number } => x.p !== null).sort((x, y) => x.p - y.p)
  const adjusted = new Map<number, number>()
  let floor = 0
  known.forEach(({ p, i }, rank) => {
    floor = Math.max(floor, Math.min(1, p * (known.length - rank)))
    adjusted.set(i, floor)
  })
  return ps.map((_, i) => adjusted.get(i) ?? null)
}

/** People needed in each half to see a share move from one value to another (95% sure, four times out of five). */
export function peoplePerArm(from: number, to: number): number | null {
  if (!(from > 0 && from < 1 && to > 0 && to < 1) || from === to) return null
  const mean = (from + to) / 2
  const spread = Z95 * Math.sqrt(2 * mean * (1 - mean)) + Z80 * Math.sqrt(from * (1 - from) + to * (1 - to))
  return Math.ceil((spread * spread) / ((to - from) * (to - from)))
}

/** The middle value; null of nothing. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((x, y) => x - y)
  const mid = Math.floor(sorted.length / 2)
  const high = sorted[mid] ?? 0
  return sorted.length % 2 === 1 ? high : ((sorted[mid - 1] ?? 0) + high) / 2
}

/** Rounds to so many decimals without leaving a -0. */
export function round(value: number, decimals = 2): number {
  const scale = 10 ** decimals
  const rounded = Math.round((value + Number.EPSILON * Math.sign(value)) * scale) / scale
  return rounded === 0 ? 0 : rounded
}
