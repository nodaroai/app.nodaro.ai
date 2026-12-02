import { biggestDropOf, stepsOf, type FunnelDrop, type FunnelStep } from "../../journey/funnel.js"
import type { ClarityRow } from "../clarity.js"
import type { Facts } from "../facts/load.js"
import { AHA_WORDS, type AhaAction } from "../models/aha.js"
import type { Words } from "../models/health.js"
import type { WeekFacts } from "./facts.js"
import { findingsOf, type Finding, type FindingPerson, type FoundPeople, type Pattern } from "./findings.js"
import { daysOf, daysUntil, sourcesOf, visitsKnownIn, weekNumbers, type SourceWeek, type WeekNumbers } from "./numbers.js"
import { stepsReached } from "./steps.js"
import { DAYS_IN_WEEK } from "./week.js"

/** A week's summary, from what was read: its numbers, its findings with everyone in them, what the recording tool counted, and the checks. Pure. */

export interface ClarityWeek {
  /** Days of the week the tool answered for. */
  readonly days: number
  readonly sessions: number
  /** The pages with the most angry clicks. */
  readonly rage: readonly { readonly page: string; readonly sessions: number }[]
  /** Where the people with the most clicks that did nothing came from. */
  readonly dead: readonly { readonly from: string; readonly sessions: number }[]
}

export const WEEK_CHECKS = ["funnel", "recordings", "links"] as const
export type WeekCheckName = (typeof WEEK_CHECKS)[number]

export interface WeekCheck {
  readonly name: WeekCheckName
  /** Null: it cannot be told yet. */
  readonly ok: boolean | null
  readonly ours: number | null
  readonly theirs: number | null
}

/** Counts and names of sources and pages. Nobody is in it. */
export interface WeekData {
  readonly week: string
  readonly from: string
  readonly to: string
  readonly asOf: string
  readonly numbers: { readonly now: WeekNumbers; readonly before: WeekNumbers }
  /** The step that goes with staying, which `aha` counts; null while it is not known. */
  readonly aha: { readonly step: AhaAction; readonly words: Words } | null
  readonly sources: readonly SourceWeek[]
  /** The admin Funnel page's own steps for the week. */
  readonly funnel: { readonly steps: readonly FunnelStep[]; readonly biggestDrop: FunnelDrop | null } | null
  readonly findings: readonly Finding[]
  readonly clarity: ClarityWeek | null
  readonly checks: readonly WeekCheck[]
  /** Texts a model wrote that did not hold to the numbers, so ours were used. */
  readonly refused: readonly string[]
}

/** Somebody a finding is about, as kept. */
export interface PersonRow {
  readonly finding: string
  readonly user_id: string
  readonly position: number
  readonly pattern: Pattern | null
  readonly detail: {
    readonly seconds: number
    readonly editorSeconds: number
    readonly failures: number
    readonly steps: number
    readonly source: string
  }
}

export interface BuildInput {
  readonly facts: Facts
  readonly now: WeekFacts
  readonly before: WeekFacts
  readonly aha: AhaAction | null
  /** The credits each account was given when it signed up. */
  readonly freeCredits: ReadonlyMap<string, number>
  /** When each account's free credits first landed. */
  readonly creditsAt: ReadonlyMap<string, string>
  /** It is summed up long after it ended. */
  readonly late: boolean
}

export interface Built {
  readonly data: WeekData
  readonly people: readonly PersonRow[]
  /** The accounts shown as examples, each once. */
  readonly examples: readonly string[]
}

const TOP = 3

function topBy(rows: readonly ClarityRow[], of: (r: ClarityRow) => number): readonly { readonly key: string; readonly sessions: number }[] {
  const byKey = new Map<string, number>()
  for (const r of rows) byKey.set(r.key, (byKey.get(r.key) ?? 0) + of(r))
  return [...byKey]
    .map(([key, sessions]) => ({ key, sessions }))
    .filter((x) => x.sessions > 0 && x.key !== "(none)")
    .sort((a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key))
    .slice(0, TOP)
}

export function clarityWeek(rows: readonly ClarityRow[]): ClarityWeek | null {
  if (rows.length === 0) return null
  const of = (dimension: ClarityRow["dimension"]) => rows.filter((r) => r.dimension === dimension)
  // Every visit is on some device, so that dimension adds up to all of them.
  const devices = of("device")
  return {
    days: new Set(devices.map((r) => r.day)).size,
    sessions: devices.reduce((sum, r) => sum + r.sessions, 0),
    rage: topBy(of("page"), (r) => r.rage_click_sessions).map(({ key, sessions }) => ({ page: key, sessions })),
    dead: topBy(of("channel"), (r) => r.dead_click_sessions).map(({ key, sessions }) => ({ from: key, sessions })),
  }
}

const GAP = 0.15
/** So few people are never a share. */
const FEW = 2

const near = (ours: number, theirs: number): boolean => Math.abs(ours - theirs) <= Math.max(FEW, ours * GAP)

/** The recording tool does not see who does not allow it or blocks it: fewer than ours is no gap, and more than ours is what we do not have. */
const noMore = (ours: number, theirs: number): boolean => theirs - ours <= Math.max(FEW, ours * GAP)

/** Every example opens an account that is there, as it was read right before the week was kept. */
export const linksCheck = (shown: number, there: number): WeekCheck => ({ name: "links", ok: shown === 0 ? null : there === shown, ours: there, theirs: shown })

/** `visitsKnown`: visits were kept all through the week; without them there is nothing to hold it to. */
export function weekChecks(now: WeekNumbers, week: WeekFacts, clarity: ClarityWeek | null, visitsKnown = true): readonly WeekCheck[] {
  const funnel = week.funnel === null || !visitsKnown ? null : (stepsOf(week.funnel).find((s) => s.key === "signed_up")?.count ?? 0)
  const whole = clarity !== null && clarity.days >= DAYS_IN_WEEK && visitsKnown
  return [
    { name: "funnel", ok: funnel === null ? null : near(now.signedUp, funnel), ours: now.signedUp, theirs: funnel },
    { name: "recordings", ok: whole && week.sessions !== null ? noMore(week.sessions, clarity.sessions) : null, ours: week.sessions, theirs: clarity?.sessions ?? null },
  ]
}

/** The first few people of a finding, as examples. */
export const EXAMPLES = 5

function personRows(found: readonly FoundPeople[], input: BuildInput): readonly PersonRow[] {
  const customers = new Map(input.facts.customers.map((c) => [c.id, c]))
  return found.flatMap(({ finding, everyone }) =>
    everyone.map((p: FindingPerson, position): PersonRow => {
      const customer = customers.get(p.userId)
      return {
        finding: finding.key,
        user_id: p.userId,
        position,
        pattern: p.pattern,
        detail: {
          seconds: p.seconds,
          editorSeconds: p.editorSeconds,
          failures: p.failures,
          steps: stepsReached({
            signedUpOn: customer?.createdAt.slice(0, 10) ?? "",
            days: daysUntil(daysOf(input.facts, p.userId), input.now.range),
            freeCredits: input.freeCredits.get(p.userId) ?? null,
          }),
          source: customer?.source ?? "unknown",
        },
      }
    }),
  )
}

const SOURCES_SHOWN = 12

export function buildWeek(input: BuildInput): Built {
  const { facts, now, before, aha } = input
  // Both weeks are counted alike: without visits in the first of them, without them in both.
  const withVisits = visitsKnownIn(facts, before.range)
  const weekSteps = (week: WeekFacts) => ({ siteVisits: week.siteVisits, pricingOpened: week.pricingOpened, creditsAt: input.creditsAt })
  const numbers = {
    now: weekNumbers(facts, now.range, aha, withVisits, weekSteps(now)),
    before: weekNumbers(facts, before.range, aha, withVisits, weekSteps(before)),
  }
  const found = findingsOf({ facts, now, before, aha, late: input.late })
  const people = personRows(found, input)
  const clarity = clarityWeek(now.clarity)
  const steps = now.funnel === null ? null : stepsOf(now.funnel)
  return {
    data: {
      week: now.range.week,
      from: now.range.from,
      to: now.range.to,
      asOf: facts.today,
      numbers,
      aha: aha === null ? null : { step: aha, words: AHA_WORDS[aha] },
      sources: sourcesOf(facts, now.range, before.range).slice(0, SOURCES_SHOWN),
      funnel: steps === null ? null : { steps, biggestDrop: biggestDropOf(steps) },
      findings: found.map((f) => f.finding),
      clarity,
      checks: weekChecks(numbers.now, now, clarity, visitsKnownIn(facts, now.range)),
      refused: [],
    },
    people,
    examples: [...new Set(people.filter((p) => p.position < EXAMPLES).map((p) => p.user_id))],
  }
}
