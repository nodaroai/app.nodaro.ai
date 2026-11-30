import type { Facts } from "../facts/load.js"
import { dayNumber, dayOf, isInUse, keptSince, visitsKnownFrom, type Customer } from "../facts/types.js"
import { reachedAha, type AhaAction } from "../models/aha.js"
import { healthOf, LEFT_AFTER_DAYS, type Risk } from "../models/health.js"
import { compareShares, holm, median } from "../models/stats.js"
import type { WeekFacts, WeekVisits } from "./facts.js"
import { add, daysIn, daysOf, daysUntil, isInWeek, madeSomething, newIn, sourcesOf, visitsKnownIn, type SourceWeek } from "./numbers.js"
import type { WeekRange } from "./week.js"

/**
 * What stood out in a week: where people got stuck and who needs something,
 * each with the numbers that say so and everyone it is about. Worked out by
 * rules from the same facts as every other number, so a finding can always be
 * opened down to the people and the runs behind it. Pure.
 */

export const FINDING_KINDS = [
  "payment-failed",
  "paying-at-risk",
  "checkout",
  "failed-in-a-row",
  "source-stuck",
  "out-of-credits",
  "long-visits",
  "nothing-made",
  "left",
] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

/** What the people of a finding have in common, in groups. */
export const PATTERNS = [
  "never-opened-editor",
  "opened-no-run",
  "runs-failed",
  "run-not-ended",
  "in-editor",
  "elsewhere",
  "not-back",
  "back-no-run",
  "tried-again",
] as const
export type Pattern = (typeof PATTERNS)[number]

export interface FindingPerson {
  readonly userId: string
  readonly pattern: Pattern | null
  /** Seconds on the site in the week. */
  readonly seconds: number
  readonly editorSeconds: number
  /** Failures in a row; 0 where that is not the matter. */
  readonly failures: number
}

export interface Finding {
  /** The kind, with the source where it is about one: `source-stuck:ai-assistant:chatgpt`. */
  readonly key: string
  readonly kind: FindingKind
  readonly source: string | null
  readonly people: number
  /** How many there were the week before; null where that cannot be told. */
  readonly before: number | null
  /** The other numbers of it, by name. */
  readonly numbers: Readonly<Record<string, number>>
  readonly patterns: readonly { readonly key: Pattern; readonly people: number }[]
}

export interface FoundPeople {
  readonly finding: Finding
  readonly everyone: readonly FindingPerson[]
}

export interface FindingsInput {
  readonly facts: Facts
  readonly now: WeekFacts
  readonly before: WeekFacts
  /** The step that goes with staying, which the score counts; null while it is not known. */
  readonly aha: AhaAction | null
  /** The week is summed up long after it ended: how things stand now is not how they stood then. */
  readonly late: boolean
}

const LONG_VISIT_SECONDS = 20 * 60
/** A source must have brought this many to say something of it. */
const MIN_FROM_SOURCE = 10
const STUCK_BELOW = -0.15
const CHANCE = 0.05
/** Somebody who made less than this had little to leave. */
const MADE_SOMETHING_REAL = 3

interface KindSpec {
  /** How much one person of it weighs when the findings are put in order. */
  readonly weight: number
  /** Fewer than this are too few. */
  readonly atLeast: number
  /** About money: never left out for want of room. */
  readonly money?: true
  /** Read off how things stand now (a plan, a balance), not off what happened in the week. */
  readonly state?: true
}

const KINDS: Readonly<Record<FindingKind, KindSpec>> = {
  "payment-failed": { weight: 30, atLeast: 1, money: true, state: true },
  "paying-at-risk": { weight: 25, atLeast: 1, money: true, state: true },
  checkout: { weight: 12, atLeast: 2, money: true },
  "failed-in-a-row": { weight: 4, atLeast: 3 },
  "source-stuck": { weight: 3, atLeast: 5 },
  "out-of-credits": { weight: 3, atLeast: 3, state: true },
  "long-visits": { weight: 3, atLeast: 3 },
  "nothing-made": { weight: 1, atLeast: 5 },
  left: { weight: 1, atLeast: 3 },
}

/** At most this many are told: more is a list, not a summary. */
export const MAX_FINDINGS = 5

const person = (userId: string, visits: WeekVisits | undefined, pattern: Pattern | null, failures = 0): FindingPerson => ({
  userId, pattern, seconds: visits?.seconds ?? 0, editorSeconds: visits?.editorSeconds ?? 0, failures,
})

function patternsOf(everyone: readonly FindingPerson[]): Finding["patterns"] {
  return PATTERNS.map((key) => ({ key, people: everyone.filter((p) => p.pattern === key).length }))
    .filter((p) => p.people > 0)
    .sort((a, b) => b.people - a.people)
}

function found(kind: FindingKind, everyone: readonly FindingPerson[], over: { readonly source?: string; readonly before?: number | null; readonly numbers?: Finding["numbers"] } = {}): FoundPeople {
  const source = over.source ?? null
  return {
    finding: {
      key: source === null ? kind : `${kind}:${source}`,
      kind,
      source,
      people: everyone.length,
      before: over.before ?? null,
      numbers: over.numbers ?? {},
      patterns: patternsOf(everyone),
    },
    everyone,
  }
}

/** Whether somebody's visits of a week are known: they were kept all through it, and at least one of theirs was. Whoever did something in it was there, so none at all is a browser that is not counted. */
const isSeen = (facts: Facts, week: WeekFacts, id: string): boolean => visitsKnownIn(facts, week.range) && week.visits.has(id)

/** How far somebody who made nothing got; null when nobody could have seen it. */
function whereStuck(facts: Facts, week: WeekFacts, id: string): Pattern | null {
  const days = daysIn(daysOf(facts, id), week.range)
  if (add(days, (d) => d.failed) > 0) return "runs-failed"
  if (add(days, (d) => d.runs) > 0) return "run-not-ended"
  if (week.visits.get(id)?.openedEditor === true) return "opened-no-run"
  return isSeen(facts, week, id) ? "never-opened-editor" : null
}

const stuckPeople = (facts: Facts, week: WeekFacts, people: readonly Customer[]): readonly FindingPerson[] =>
  people
    .filter((c) => !madeSomething(facts, c.id, week.range))
    .map((c) => person(c.id, week.visits.get(c.id), whereStuck(facts, week, c.id)))
    // Who tried longest first: there is most to learn from them.
    .sort((a, b) => b.seconds - a.seconds || a.userId.localeCompare(b.userId))

/** Sources whose new people make something less than everyone else's, by more than chance: of so many sources asked about at once, one would by luck alone. */
function stuckSources({ facts, now, before }: FindingsInput): readonly FoundPeople[] {
  const sources = sourcesOf(facts, now.range, before.range)
  const all = { signedUp: sum(sources, (s) => s.signedUp), made: sum(sources, (s) => s.made) }
  const compared = sources
    .filter((s) => s.signedUp >= MIN_FROM_SOURCE && all.signedUp - s.signedUp >= MIN_FROM_SOURCE)
    .map((s) => ({ s, shares: compareShares(s.made, s.signedUp, all.made - s.made, all.signedUp - s.signedUp) }))
  const chances = holm(compared.map((c) => c.shares.p))
  return compared.flatMap(({ s, shares }, i): FoundPeople[] => {
    if ((shares.difference ?? 0) > STUCK_BELOW || (chances[i] ?? 1) >= CHANCE) return []
    const everyone = stuckPeople(facts, now, newIn(facts, now.range).filter((c) => c.source === s.source))
    return [found("source-stuck", everyone, { source: s.source, before: stuckBefore(facts, before, s.source), numbers: stuckNumbers(s, all) })]
  })
}

const sum = <T>(list: readonly T[], of: (x: T) => number): number => list.reduce((total, x) => total + of(x), 0)
const percent = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 100) : 0)

function stuckNumbers(s: SourceWeek, all: { readonly signedUp: number; readonly made: number }): Finding["numbers"] {
  return {
    signedUp: s.signedUp,
    signedUpLastWeek: s.before,
    made: s.made,
    madePercent: percent(s.made, s.signedUp),
    othersMadePercent: percent(all.made - s.made, all.signedUp - s.signedUp),
  }
}

const stuckBefore = (facts: Facts, before: WeekFacts, source: string): number => stuckPeople(facts, before, newIn(facts, before.range).filter((c) => c.source === source)).length

function nothingMade({ facts, now, before }: FindingsInput): FoundPeople {
  const signedUp = newIn(facts, now.range)
  const everyone = stuckPeople(facts, now, signedUp)
  return found("nothing-made", everyone, {
    before: stuckPeople(facts, before, newIn(facts, before.range)).length,
    numbers: { signedUp: signedUp.length, percent: percent(everyone.length, signedUp.length) },
  })
}

function longVisitors(facts: Facts, week: WeekFacts): readonly WeekVisits[] {
  const customers = new Set(facts.customers.map((c) => c.id))
  return [...week.visits.values()]
    .filter((v) => customers.has(v.userId) && v.seconds >= LONG_VISIT_SECONDS && add(daysIn(daysOf(facts, v.userId), week.range), (d) => d.succeeded) === 0)
    .sort((a, b) => b.seconds - a.seconds || a.userId.localeCompare(b.userId))
}

function longVisits({ facts, now, before }: FindingsInput): FoundPeople {
  const visitors = longVisitors(facts, now)
  const everyone = visitors.map((v) => person(v.userId, v, v.editorSeconds * 2 >= v.seconds ? "in-editor" : "elsewhere"))
  return found("long-visits", everyone, {
    before: visitsKnownIn(facts, before.range) ? longVisitors(facts, before).length : null,
    numbers: { minutes: LONG_VISIT_SECONDS / 60, middleMinutes: Math.round((median(visitors.map((v) => v.seconds)) ?? 0) / 60) },
  })
}

function failedInARow({ facts, now, before }: FindingsInput): FoundPeople {
  const customers = new Set(facts.customers.map((c) => c.id))
  const streaks = now.streaks.filter((s) => customers.has(s.userId))
  const patternOf = (s: WeekFacts["streaks"][number]): Pattern | null =>
    s.ranAgain ? "tried-again" : s.cameBack ? "back-no-run" : isSeen(facts, now, s.userId) ? "not-back" : null
  const everyone = [...streaks]
    .sort((a, b) => b.failures - a.failures || a.userId.localeCompare(b.userId))
    .map((s) => person(s.userId, now.visits.get(s.userId), patternOf(s), s.failures))
  const notBack = everyone.filter((p) => p.pattern === "not-back").length
  // Nobody is said to have come back while of somebody it is not known.
  const told = notBack > 0 || everyone.every((p) => p.pattern !== null)
  return found("failed-in-a-row", everyone, {
    before: before.streaks.filter((s) => customers.has(s.userId)).length,
    numbers: { failures: sum(streaks, (s) => s.failures), ...(told ? { notBack } : {}), inARow: 3 },
  })
}

function unpaidCheckouts({ facts, now, before }: FindingsInput): FoundPeople {
  const customers = new Set(facts.customers.map((c) => c.id))
  const left = now.checkouts.filter((c) => customers.has(c.userId))
  // A checkout is a step of the journey, kept since visits are.
  return found("checkout", left.map((c) => person(c.userId, now.visits.get(c.userId), null)), {
    before: visitsKnownIn(facts, before.range) ? before.checkouts.filter((c) => customers.has(c.userId)).length : null,
  })
}

function failedPayments({ facts, now }: FindingsInput): FoundPeople {
  const people = facts.customers.filter((c) => facts.plans.get(c.id)?.paymentFailed === true)
  return found("payment-failed", people.map((c) => person(c.id, now.visits.get(c.id), null)))
}

/** The risk of leaving now, by the very rules of the nightly score. */
function riskNow(facts: Facts, c: Customer, aha: AhaAction | null): Risk | null {
  const days = daysOf(facts, c.id)
  const signedUpOn = c.createdAt.slice(0, 10)
  return healthOf({
    asOf: facts.today, signedUpOn, days, visitsSince: facts.visitsSince, creditsLeft: c.creditsLeft, oldDays: facts.oldDays.get(c.id) ?? null,
    plan: facts.plans.get(c.id) ?? null, reachedAha: reachedAha({ moment: aha, candidate: null }, days, signedUpOn < (keptSince(facts.today) ?? signedUpOn)),
  }).risk
}

/** Paying customers whose risk of leaving became high in the week: it was not when the week began, as it was kept then. */
function payingAtRisk({ facts, now, aha }: FindingsInput): FoundPeople {
  const { risksBefore } = now
  // Nothing was kept that morning: who became and who was cannot be told apart.
  if (risksBefore === null) return found("paying-at-risk", [])
  const paying = facts.customers.filter((c) => facts.plans.get(c.id)?.paid === true)
  const high = paying.filter((c) => riskNow(facts, c, aha) === "high")
  const newly = high.filter((c) => risksBefore.get(c.id) !== "high")
  return found("paying-at-risk", newly.map((c) => person(c.id, now.visits.get(c.id), null)), { numbers: { paying: paying.length, allAtRisk: high.length } })
}

/** Used the last credits of their own in the week, and no plan is being paid. */
function outOfCredits({ facts, now }: FindingsInput): FoundPeople {
  const people = facts.customers.filter(
    (c) => c.creditsLeft !== null && c.creditsLeft <= 0 && facts.plans.get(c.id)?.paid !== true && add(daysIn(daysOf(facts, c.id), now.range), (d) => d.ownCreditsUsed) > 0,
  )
  return found("out-of-credits", people.map((c) => person(c.id, now.visits.get(c.id), null)))
}

/** The day somebody was gone: the thirtieth quiet one, or the end of what they paid for when that was later. */
function goneOn(facts: Facts, c: Customer, last: string): string {
  const quiet = dayOf(dayNumber(last) + LEFT_AFTER_DAYS)
  const paid = facts.paidUntil.get(c.id) ?? ""
  return paid > quiet ? paid : quiet
}

/** Who had made something real and was gone in the week; null when they may have visited in those days and nobody would know. */
function leavers(facts: Facts, range: WeekRange): readonly Customer[] | null {
  if (!visitsKnownFrom(dayNumber(range.week) - LEFT_AFTER_DAYS, facts.visitsSince)) return null
  return facts.customers.filter((c) => {
    // Also where the last renewal is not read as paid yet.
    if (facts.plans.get(c.id)?.paid === true) return false
    const days = daysUntil(daysOf(facts, c.id), range)
    if (add(days, (d) => d.succeeded) < MADE_SOMETHING_REAL) return false
    const last = [...days].reverse().find(isInUse)?.day
    return last !== undefined && isInWeek(goneOn(facts, c, last), range)
  })
}

function left({ facts, now, before }: FindingsInput): FoundPeople {
  const people = leavers(facts, now.range) ?? []
  return found("left", people.map((c) => person(c.id, now.visits.get(c.id), null)), { before: leavers(facts, before.range)?.length ?? null })
}

const weightOf = (f: Finding): number => f.people * KINDS[f.kind].weight

/** What stood out, what matters most first. What is about money is never left out for want of room. */
export function findingsOf(input: FindingsInput): readonly FoundPeople[] {
  const told = (list: readonly FoundPeople[]) =>
    list.filter(({ finding }) => finding.people >= KINDS[finding.kind].atLeast && !(input.late && KINDS[finding.kind].state))
  const sources = told(stuckSources(input))
  const all = [
    ...told([failedPayments(input), payingAtRisk(input), unpaidCheckouts(input), failedInARow(input), outOfCredits(input), longVisits(input), left(input)]),
    ...sources,
    // Everyone who made nothing, only when no one source is told: the same people would be told twice.
    ...(sources.length > 0 ? [] : told([nothingMade(input)])),
  ].sort((a, b) => weightOf(b.finding) - weightOf(a.finding) || FINDING_KINDS.indexOf(a.finding.kind) - FINDING_KINDS.indexOf(b.finding.kind))
  const money = all.filter(({ finding }) => KINDS[finding.kind].money)
  const others = all.filter(({ finding }) => !KINDS[finding.kind].money).slice(0, MAX_FINDINGS - money.length)
  return all.filter((f) => money.includes(f) || others.includes(f))
}
