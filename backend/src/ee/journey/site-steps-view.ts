import { isJobOrigin } from "../funnel/vocabulary.js"

/**
 * The visitor steps of the admin Funnel page, from the site-step counts
 * (migration 892): every visitor, signed in or not, counted once a day without
 * knowing who they are. A count is of visitor-days: one person on one day; a
 * person who comes on three days counts three times.
 *
 * Each counted step is written on up to three rows: its own (site, reason),
 * (site, every reason) and (every site, every reason). Totals are read from the
 * every-site rows only and are never added to a site's rows. Only the sign-in
 * reasons have no every-site row, so they are summed over the sites: a visitor
 * offered a sign-in on two sites, or for two reasons, counts on each, and the
 * reasons never add up to `reachedSignIn`.
 *
 * Pure: the database sums the range's rows (site_step_sums(), production only),
 * and the route reads the first production day of each mark, the consented
 * visitor-days and the runs of the range's new accounts (`funnel_service_runs`).
 */

/** Every mark a counts row can carry (migration 892). */
export const SITE_MARKS = [
  "visit",
  "signin_shown",
  "signin_tried",
  "signin_error",
  "signin_closed",
  "pricing_open",
  "service_open",
  "service_touch",
  "generate_blocked",
  "resumed_run",
  "signup",
  "held_back",
] as const
export type SiteMark = (typeof SITE_MARKS)[number]

/** One every-site total of the range, as site_step_sums() answers it: summed over its days, countries and devices. */
export interface SiteStepSum {
  readonly audience: string
  readonly mark: string
  readonly service: string
  readonly reason: string
  readonly count: number | string
  /** The first day of the range it was counted on (YYYY-MM-DD). */
  readonly firstDay?: string | null
}

/** The range's sums: the every-site totals, and the sign-in reasons summed over the sites. */
export interface SiteStepSums {
  readonly totals: readonly SiteStepSum[]
  readonly signInReasons: ReadonlyArray<{ readonly reason: string; readonly count: number | string }>
  /** What followed a sign-in offer (`signin_tried`, `signin_error`, `signin_closed`), per reason, summed over the sites. */
  readonly signInOutcomeReasons?: ReadonlyArray<{ readonly mark: string; readonly reason: string; readonly count: number | string }>
}

/**
 * How much of the range a mark's numbers cover: `whole` (counted from the
 * range's first day or before), `since` (only from `countedFrom`, a later day
 * inside the range), `later` (first counted after the range's last day, so not
 * in this range at all), `none` (never counted on production) or `unknown`
 * (from when could not be read this time).
 */
export interface MarkCoverage {
  readonly coverage: "whole" | "since" | "later" | "none" | "unknown"
  /** The first UTC day the mark was counted on production (YYYY-MM-DD); null for none or unknown. */
  readonly countedFrom: string | null
}

/** A service's visitor steps, in the order a visitor takes them. */
export const SERVICE_STEPS = ["opened", "touched", "blocked", "signedUpAfterBlocked", "ranAfterSignIn"] as const
export type ServiceStep = (typeof SERVICE_STEPS)[number]

/** The mark each service step is counted from, for its coverage. */
export const SERVICE_STEP_MARKS: Readonly<Record<ServiceStep, SiteMark>> = {
  opened: "service_open",
  touched: "service_touch",
  blocked: "generate_blocked",
  signedUpAfterBlocked: "signup",
  ranAfterSignIn: "resumed_run",
}

export interface ServiceRow {
  /** The job origin (`create-video`), or the Tools registry id of a page without one. */
  readonly service: string
  /** Signed-out visitor-days that opened the service. */
  readonly opened: number
  /** …that touched it: picked, typed or uploaded something. */
  readonly touched: number
  /** …that were asked to sign in by it, for any gated action. */
  readonly blocked: number
  /** New accounts whose browser was blocked on it the day they signed up. */
  readonly signedUpAfterBlocked: number
  /** Signed-in visitor-days that ran the draft kept for them while they signed in. */
  readonly ranAfterSignIn: number
  /** New accounts of the range that ran it within 7 days of signing up; null with `newAccountsRanMissing` saying why. */
  readonly newAccountsRan: number | null
  /**
   * Why there is no `newAccountsRan`: `counted-under` (its runs carry another
   * service's origin, `ranCountedUnder`) or `not-a-run-origin` (a page whose
   * runs carry no origin of its own, such as Apps or Explore); null when there is one.
   */
  readonly newAccountsRanMissing: "counted-under" | "not-a-run-origin" | null
  /** The service its runs are counted under (Remake's runs carry Create Video's origin); null for its own. */
  readonly ranCountedUnder: string | null
  /** The services whose runs are counted in this row's `newAccountsRan` too (Create Video holds Remake's). */
  readonly ranIncludes: readonly string[]
  /** Visitors were blocked on it and none signed up after: the gate loses everyone. */
  readonly flagged: boolean
  /** The step to the next that loses the most; null when none loses anyone. */
  readonly biggestDrop: { readonly from: ServiceStep; readonly to: ServiceStep; readonly lost: number } | null
}

/** Why there is no consent rate: too few visitor-days, or the consented ones could not be counted. */
export type ConsentRateMissing = "too-few" | "not-read"

export interface SiteStepsView {
  readonly unavailable: false
  /** Each mark's coverage of the range; from when it is counted on production. */
  readonly markCoverage: Readonly<Record<SiteMark, MarkCoverage>>
  /** Signed-out visitor-days. */
  readonly visitors: number
  /** Signed-out visitor-days offered a sign-in. */
  readonly reachedSignIn: number
  /** Signed-out visitor-days that opened the pricing. */
  readonly pricingOpened: number
  /** Visitor-days the per-network cap held back (more than 50 new visitors from one network in a day): every request without a verified session. */
  readonly heldBack: number
  /** …of which the page claimed its visitor was signed in (a claim, not a verified session). */
  readonly heldBackClaimedSignedIn: number
  /** Why the sign-in was offered, summed over the sites: they overlap and never add up to `reachedSignIn`. */
  readonly signInReasons: ReadonlyArray<{ readonly reason: string; readonly count: number }>
  /** What signed-out visitors did once a sign-in was offered. */
  readonly signInOutcomes: SignInOutcomes
  readonly signups: {
    /** Every new account met at its first signed-in request. */
    readonly total: number
    /** …whose browser was counted signed out the same day. */
    readonly countedVisitor: number
    /** …that had been blocked, by the service they were blocked on. */
    readonly afterBlocked: ReadonlyArray<{ readonly service: string; readonly count: number }>
  }
  readonly services: readonly ServiceRow[]
  /** Signed-in visitor-days. */
  readonly returning: { readonly visitors: number }
  /**
   * Consented visitor-days against every visitor-day (signed out and signed
   * in): an estimate that can pass 1. Null with `consentRateMissing` saying why.
   */
  readonly consentRate: number | null
  readonly consentRateMissing: ConsentRateMissing | null
  /**
   * The first UTC day the estimate is taken from when that is later than the
   * range's first day (the counter started inside the range); null when it is
   * taken over the whole range, or when there is no estimate.
   */
  readonly consentFromDay: string | null
  /**
   * The same estimate per country, the most visited first: null when the
   * consented visits per country could not be read. A country's rate is null
   * under MIN_VISITORS_FOR_CONSENT_RATE visitor-days.
   */
  readonly consentByCountry: readonly CountryConsent[] | null
  /** The different people of the range's weeks and months; null when they could not be read. */
  readonly unique: UniqueView | null
}

export type ReasonCounts = ReadonlyArray<{ readonly reason: string; readonly count: number }>

/**
 * What signed-out visitors did once a sign-in was offered, in visitor-days
 * like `reachedSignIn` (a browser once a day, however often it opened the
 * window). The three overlap: a visitor who got an error also tried, and one
 * who closed the window in the morning may have tried in the evening. The
 * solid "never tried" is `reachedSignIn` less `tried`; `closed` is what the
 * pages saw themselves, and misses a tab that was simply closed.
 */
export interface SignInOutcomes {
  /** …that pressed a way to sign in. */
  readonly tried: number
  /** …whose try came back with an error (also counted in `tried`). */
  readonly errors: number
  /** …that closed the window, or left the page, with no try. */
  readonly closed: number
  /** The way tried, the kind of error and why the closed window had been offered: each summed over the sites, so they overlap. */
  readonly triedBy: ReasonCounts
  readonly errorsBy: ReasonCounts
  readonly closedBy: ReasonCounts
}

/** One UTC week (from its Monday) or month the range touches. */
export interface UniquePeriod {
  readonly period: "week" | "month"
  /** Its first UTC day (YYYY-MM-DD). */
  readonly start: string
  /** Different signed-out browsers counted in it; null when none was (not counted, or switched off). */
  readonly visitors: number | null
  /** The day its first browser was counted, when later than `start`: the period is not counted in full. */
  readonly visitorsFrom: string | null
  /** Different accounts active in it: exact. */
  readonly accounts: number
  /** …of which signed up before the period began. */
  readonly returning: number
}

/** The different people behind the visitor-days: exact for accounts, a count of browsers for the signed-out. */
export interface UniqueView {
  /** Different accounts active in the range, how many of them signed up before it, and their account-days. */
  readonly range: { readonly accounts: number; readonly returning: number; readonly accountDays: number }
  /** The first UTC day an account's activity was recorded; null when none is yet. */
  readonly accountsFrom: string | null
  /** The weeks, then the months, each oldest first. */
  readonly periods: readonly UniquePeriod[]
}

export interface CountryConsent {
  /** Two letters (ISO 3166), or `??` when the network edge named none. */
  readonly country: string
  /** Visitor-days counted without cookies, signed out and signed in. */
  readonly visitorDays: number
  /** Visitor-days recorded for visitors who allowed tracking, in the country of their first visit that day. */
  readonly consentedDays: number
  readonly rate: number | null
}

/** Under this many visitor-days the consent rate says nothing. */
export const MIN_VISITORS_FOR_CONSENT_RATE = 50

const COUNTRY = /^([A-Z]{2}|\?\?)$/

/** The answer of funnel_consent_by_country() (migration 898), read defensively; null stays null (not read). */
export function consentByCountryOf(value: unknown): CountryConsent[] | null {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value)) return []
  return value
    .map(recordOf)
    .filter((r) => typeof r.country === "string" && COUNTRY.test(r.country))
    .map((r) => {
      const visitorDays = countOf(r.visitor_days)
      const consentedDays = countOf(r.consented_days)
      return {
        country: r.country as string,
        visitorDays,
        consentedDays,
        rate: visitorDays >= MIN_VISITORS_FOR_CONSENT_RATE ? consentedDays / visitorDays : null,
      }
    })
    .sort((a, b) => b.visitorDays - a.visitorDays || b.consentedDays - a.consentedDays || a.country.localeCompare(b.country))
}

/** A service whose runs carry another service's origin: Remake's runs are Create Video's. */
export const RUNS_COUNTED_UNDER: Readonly<Record<string, string>> = { "video-remake": "create-video" }

const ALL = "*"
const SERVICE_MARKS = new Set(["service_open", "service_touch", "generate_blocked", "resumed_run"])

const countOf = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Adds `n` under `key`, in a new map. */
const plus = (map: ReadonlyMap<string, number>, key: string, n: number): Map<string, number> =>
  new Map(map).set(key, (map.get(key) ?? 0) + n)

const byCountThenName = <T extends { readonly count: number }>(key: (t: T) => string) => (a: T, b: T) =>
  b.count - a.count || key(a).localeCompare(key(b))

const textOf = (value: unknown): string => (typeof value === "string" ? value : "")

/** The answer of site_step_sums(), read defensively: anything unexpected is no rows. */
export function siteStepSumsOf(value: unknown): SiteStepSums {
  const r = recordOf(value)
  const list = (v: unknown) => (Array.isArray(v) ? v.map(recordOf) : [])
  return {
    totals: list(r.totals).map((t) => ({
      audience: textOf(t.audience),
      mark: textOf(t.mark),
      service: textOf(t.service),
      reason: textOf(t.reason),
      count: countOf(t.count),
      firstDay: textOf(t.first_day) || null,
    })),
    signInReasons: list(r.signin_reasons)
      .map((t) => ({ reason: textOf(t.reason), count: countOf(t.count) }))
      .filter((t) => t.reason !== "" && t.reason !== ALL),
    signInOutcomeReasons: list(r.signin_outcome_reasons)
      .map((t) => ({ mark: textOf(t.mark), reason: textOf(t.reason), count: countOf(t.count) }))
      .filter((t) => t.reason !== "" && t.reason !== ALL),
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const dayOf = (value: unknown): string | null => (typeof value === "string" && DAY.test(value) ? value : null)

/** The answer of funnel_unique_periods() (migration 910), read defensively; null stays null (not read). */
export function uniqueViewOf(value: unknown): UniqueView | null {
  if (value === null || value === undefined) return null
  const r = recordOf(value)
  const range = recordOf(r.range)
  const periods = (Array.isArray(r.periods) ? r.periods.map(recordOf) : []).flatMap((p): UniquePeriod[] => {
    const start = dayOf(p.start)
    if (!start || (p.period !== "week" && p.period !== "month")) return []
    const first = dayOf(p.visitors_first_day)
    return [
      {
        period: p.period,
        start,
        visitors: p.visitors === null || p.visitors === undefined ? null : countOf(p.visitors),
        visitorsFrom: first !== null && first > start ? first : null,
        accounts: countOf(p.accounts),
        returning: countOf(p.returning),
      },
    ]
  })
  const order = { week: 0, month: 1 } as const
  return {
    range: { accounts: countOf(range.accounts), returning: countOf(range.returning), accountDays: countOf(range.account_days) },
    accountsFrom: dayOf(r.accounts_first_day),
    periods: [...periods].sort((a, b) => order[a.period] - order[b.period] || a.start.localeCompare(b.start)),
  }
}

/** The runs per service, as funnel_service_runs() answers them. */
function runsOf(value: unknown): Map<string, number> {
  if (!Array.isArray(value)) return new Map()
  return value.map(recordOf).reduce<Map<string, number>>((acc, r) => {
    const service = typeof r.service === "string" ? r.service : ""
    return service ? plus(acc, service, countOf(r.accounts)) : acc
  }, new Map())
}

function biggestDropOf(row: Readonly<Record<ServiceStep, number>>): ServiceRow["biggestDrop"] {
  return SERVICE_STEPS.slice(1).reduce<ServiceRow["biggestDrop"]>((worst, to, i) => {
    const from = SERVICE_STEPS[i]!
    const lost = Math.max(0, row[from] - row[to])
    return lost > (worst?.lost ?? 0) ? { from, to, lost } : worst
  }, null)
}

const UNKNOWN: MarkCoverage = { coverage: "unknown", countedFrom: null }

/**
 * Each mark's coverage of a range from `fromDay` to `toDay` (both included).
 * `firstDays` is the first production day of each mark (null for one never
 * counted), or null when it could not be read. That read is cached apart from
 * the sums, so a mark the sums already hold is never called "not counted yet":
 * its first day in them stands in.
 */
export function markCoverageOf(
  firstDays: Readonly<Partial<Record<SiteMark, string | null>>> | null,
  totals: readonly SiteStepSum[],
  fromDay: string,
  toDay: string,
): Record<SiteMark, MarkCoverage> {
  const seen = totals.reduce<Map<string, string>>((acc, r) => {
    if (!r.firstDay || countOf(r.count) === 0) return acc
    const first = acc.get(r.mark)
    return first === undefined || r.firstDay < first ? new Map(acc).set(r.mark, r.firstDay) : acc
  }, new Map())
  const of = (mark: SiteMark): MarkCoverage => {
    const inRange = seen.get(mark)
    // Unread: the sums show only the range, so they prove nothing but a count from its first day.
    if (!firstDays) return inRange !== undefined && inRange <= fromDay ? { coverage: "whole", countedFrom: null } : UNKNOWN
    // Never counted when read, but counted since: the read is older than the sums, and their first day is the mark's.
    const first = firstDays[mark] ?? inRange ?? null
    if (first === null) return { coverage: "none", countedFrom: null }
    if (first > toDay) return { coverage: "later", countedFrom: first }
    return { coverage: first <= fromDay ? "whole" : "since", countedFrom: first }
  }
  return Object.fromEntries(SITE_MARKS.map((m) => [m, of(m)])) as Record<SiteMark, MarkCoverage>
}

export function buildSiteStepsView(input: {
  readonly sums: SiteStepSums
  readonly runs: unknown
  /** The range's first and last UTC day (YYYY-MM-DD), both included. */
  readonly fromDay: string
  readonly toDay: string
  /** The first production day of each mark; null when it could not be read. */
  readonly firstDays: Readonly<Partial<Record<SiteMark, string | null>>> | null
  /** Distinct (visitor, UTC day) of the range's consented visits; null when they could not be read. */
  readonly consentedVisitorDays: number | null
  /** funnel_consent_by_country()'s answer; null when it could not be read. */
  readonly consentByCountry?: unknown
  /** The first day the consented visits were counted from, when later than `fromDay`. */
  readonly consentFromDay?: string | null
  /** funnel_unique_periods()'s answer; null when it could not be read. */
  readonly unique?: unknown
}): SiteStepsView {
  const { totals } = input.sums
  // Every sum keyed "audience|mark|service|reason": the every-site totals.
  const everySite = totals.reduce<Map<string, number>>(
    (acc, r) => plus(acc, `${r.audience}|${r.mark}|${r.service}|${r.reason}`, countOf(r.count)),
    new Map(),
  )
  const total = (audience: string, mark: string, service: string, reason: string = ALL): number =>
    everySite.get(`${audience}|${mark}|${service}|${reason}`) ?? 0

  const reasons = input.sums.signInReasons
    .filter((r) => r.reason !== ALL && r.reason !== "")
    .reduce<Map<string, number>>((acc, r) => plus(acc, r.reason, countOf(r.count)), new Map())

  const outcomeBy = (mark: string): ReasonCounts =>
    [
      ...(input.sums.signInOutcomeReasons ?? [])
        .filter((r) => r.mark === mark && r.reason !== ALL && r.reason !== "")
        .reduce<Map<string, number>>((acc, r) => plus(acc, r.reason, countOf(r.count)), new Map()),
    ]
      .map(([reason, count]) => ({ reason, count }))
      .sort(byCountThenName((r) => r.reason))

  const afterBlocked = totals
    .filter((r) => r.mark === "signup" && r.reason === "after-blocked" && r.service !== "")
    .reduce<Map<string, number>>((acc, r) => plus(acc, r.service, countOf(r.count)), new Map())

  const runs = runsOf(input.runs)
  // The rows are the services a visitor step names: the runs only fill them in.
  // A run's origin with no visitor step (another product's) gets no row.
  const named = totals
    .filter((r) => r.reason === ALL && r.service !== "" && r.service !== ALL && SERVICE_MARKS.has(r.mark))
    .map((r) => r.service)
  const ids = [...new Set([...named, ...afterBlocked.keys()])]

  const services = ids
    .map((service): ServiceRow => {
      const steps: Record<ServiceStep, number> = {
        opened: total("out", "service_open", service),
        touched: total("out", "service_touch", service),
        blocked: total("out", "generate_blocked", service),
        signedUpAfterBlocked: afterBlocked.get(service) ?? 0,
        ranAfterSignIn: total("in", "resumed_run", service),
      }
      const countedUnder = RUNS_COUNTED_UNDER[service] ?? null
      // A run carries a job origin, so only a service that is one has runs of its own.
      const missing = countedUnder ? "counted-under" : isJobOrigin(service) ? null : "not-a-run-origin"
      return {
        service,
        ...steps,
        newAccountsRan: missing ? null : (runs.get(service) ?? 0),
        newAccountsRanMissing: missing,
        ranCountedUnder: countedUnder,
        ranIncludes: Object.entries(RUNS_COUNTED_UNDER)
          .filter(([, under]) => under === service)
          .map(([other]) => other),
        flagged: steps.blocked > 0 && steps.signedUpAfterBlocked === 0,
        biggestDrop: biggestDropOf(steps),
      }
    })
    .sort((a, b) => b.opened - a.opened || a.service.localeCompare(b.service))

  // A visit and a sign-in offer carry no service (the senders send none); one that did would count a visitor once per service.
  const visitors = total("out", "visit", "")
  const returning = total("in", "visit", "")
  // Like with like: consented visitor-days (distinct visitor and UTC day of the
  // visits recorded for visitors who said yes, signed in or not) against every
  // visitor-day, signed out and signed in. Still an estimate that can pass 1:
  // a consented visitor is one id per browser, while the cookieless count is one
  // per address and browser, so one person can be two of one and one of the other.
  const everyVisitorDay = visitors + returning
  const consented = input.consentedVisitorDays
  const consentRateMissing: ConsentRateMissing | null =
    consented === null ? "not-read" : everyVisitorDay < MIN_VISITORS_FOR_CONSENT_RATE ? "too-few" : null
  return {
    unavailable: false,
    markCoverage: markCoverageOf(input.firstDays, totals, input.fromDay, input.toDay),
    visitors,
    reachedSignIn: total("out", "signin_shown", ""),
    pricingOpened: total("out", "pricing_open", ""),
    heldBack: total("out", "held_back", "") + total("in", "held_back", ""),
    heldBackClaimedSignedIn: total("in", "held_back", ""),
    signInReasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort(byCountThenName((r) => r.reason)),
    signInOutcomes: {
      tried: total("out", "signin_tried", ""),
      errors: total("out", "signin_error", ""),
      closed: total("out", "signin_closed", ""),
      triedBy: outcomeBy("signin_tried"),
      errorsBy: outcomeBy("signin_error"),
      closedBy: outcomeBy("signin_closed"),
    },
    signups: {
      total: total("in", "signup", ""),
      countedVisitor: total("in", "signup", "", "counted-visitor"),
      afterBlocked: [...afterBlocked].map(([service, count]) => ({ service, count })).sort(byCountThenName((r) => r.service)),
    },
    services,
    returning: { visitors: returning },
    consentRate: consentRateMissing === null && consented !== null ? consented / everyVisitorDay : null,
    consentRateMissing,
    consentFromDay: input.consentFromDay ?? null,
    consentByCountry: consentByCountryOf(input.consentByCountry ?? null),
    unique: uniqueViewOf(input.unique ?? null),
  }
}
