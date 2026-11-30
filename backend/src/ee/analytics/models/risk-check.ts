import { dayNumber, dayOf, isInUse, visitsKnownFrom, withoutVisits, type CustomerDay } from "../facts/types.js"
import { healthOf, LEFT_AFTER_DAYS, type Risk } from "./health.js"
import { compareShares, shareOf, type Share, type TwoShares } from "./stats.js"

/**
 * Whether the risk of leaving is real: for past days, who was marked at risk
 * from what was known that morning, which is when the nightly run looks, and
 * who then did nothing for 30 days. People marked high must have left more
 * often than the rest; until that shows, the screens say it is not proven.
 *
 * The days asked about are 30 apart, so no stretch of time is counted twice,
 * and only days with 30 whole days from them on are asked. What is not dated (a
 * plan's state, the balance) is left out: it is today's, and today already
 * knows. A day whose month before began before visits were kept is asked by
 * what was run alone, before it and after it, as if there were no visits at all.
 */

export interface RiskPerson {
  readonly id: string
  readonly signedUpOn: string
  readonly days: readonly CustomerDay[]
}

export interface RiskBand {
  readonly risk: Risk
  /** How many left, of everyone in the band on the days asked about. */
  readonly left: Share
}

export interface RiskCheck {
  /** The days asked about, oldest first. */
  readonly moments: readonly string[]
  readonly bands: readonly RiskBand[]
  /** High risk against everybody else. */
  readonly highAgainstRest: TwoShares
  /** The share that left, by score: 0-19, 20-39 … 80-100. */
  readonly byScore: readonly { readonly from: number; readonly to: number; readonly left: Share }[]
  /** True: high risk left more often, and it is not chance. False: it did not. Null: too few people to say. */
  readonly holds: boolean | null
}

const RISKS: readonly Risk[] = ["high", "medium", "low"]
const SCORE_STEP = 20
/** Fewer people marked high, or fewer leavers, than this say nothing. */
const MIN_HIGH = 20
const MIN_LEFT = 10
const CHANCE = 0.05

/** Days 30 apart, the newest with a full 30 days from it on, going back while there is anybody to ask about. */
export function momentsBetween(first: string, today: string, horizon: number = LEFT_AFTER_DAYS): string[] {
  const newest = dayNumber(today) - horizon
  const oldest = dayNumber(first) + horizon
  const out: string[] = []
  for (let at = newest; at >= oldest; at -= horizon) out.push(dayOf(at))
  return out.reverse()
}

interface Observation {
  readonly score: number
  readonly risk: Risk
  readonly left: boolean
}

/** Somebody's days as they are, and as if nobody's visits had been kept: the same for every day asked about. */
interface Asked {
  readonly signedUpOn: string
  readonly days: readonly CustomerDay[]
  readonly run: readonly CustomerDay[]
}

const askedOf = (p: RiskPerson): Asked => ({ signedUpOn: p.signedUpOn, days: p.days, run: withoutVisits(p.days) })

function observe(person: Asked, at: string, horizon: number, visitsSince: string | null | undefined): Observation | null {
  // Days are written alike, so they compare as they are.
  const until = dayOf(dayNumber(at) + horizon)
  const known = visitsKnownFrom(dayNumber(at) - LEFT_AFTER_DAYS, visitsSince)
  const days = known ? person.days : person.run
  const health = healthOf({
    asOf: at, signedUpOn: person.signedUpOn, days: days.filter((d) => d.day < at), creditsLeft: null, plan: null, reachedAha: null,
    ...(known && visitsSince !== undefined ? { visitsSince } : {}),
  })
  // Somebody new is too early to judge, and somebody gone cannot leave.
  if (health.stage !== "active" || health.risk === null) return null
  const left = !days.some((d) => d.day >= at && d.day < until && isInUse(d))
  return { score: health.score, risk: health.risk, left }
}

const leftOf = (seen: readonly Observation[]): Share => shareOf(seen.filter((o) => o.left).length, seen.length)

export function checkRisk(people: readonly RiskPerson[], moments: readonly string[], visitsSince?: string | null, horizon: number = LEFT_AFTER_DAYS): RiskCheck {
  const asked = people.map(askedOf)
  const seen = moments.flatMap((at) => asked.map((p) => observe(p, at, horizon, visitsSince)).filter((o): o is Observation => o !== null))
  const high = seen.filter((o) => o.risk === "high")
  const rest = seen.filter((o) => o.risk !== "high")
  const highAgainstRest = compareShares(high.filter((o) => o.left).length, high.length, rest.filter((o) => o.left).length, rest.length)
  const enough = high.length >= MIN_HIGH && seen.filter((o) => o.left).length >= MIN_LEFT
  return {
    moments,
    bands: RISKS.map((risk) => ({ risk, left: leftOf(seen.filter((o) => o.risk === risk)) })),
    highAgainstRest,
    byScore: Array.from({ length: 100 / SCORE_STEP }, (_, i) => {
      const from = i * SCORE_STEP
      const to = i === 100 / SCORE_STEP - 1 ? 100 : from + SCORE_STEP - 1
      return { from, to, left: leftOf(seen.filter((o) => o.score >= from && o.score <= to)) }
    }),
    holds: enough ? (highAgainstRest.difference ?? 0) > 0 && (highAgainstRest.p ?? 1) < CHANCE : null,
  }
}
