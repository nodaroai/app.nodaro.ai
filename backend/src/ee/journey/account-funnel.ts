/**
 * The admin funnel over the accounts themselves, from what funnel_accounts()
 * and funnel_account_weeks() (migration 891) answer: every account that signed
 * up in a range and how many reached each step within N days of signing up
 * (and ever), the step that loses the most, and the same per sign-up week.
 * Every number says what it counts and since when: a step read from the
 * journey (funnel_steps_since()) that was not written yet at the start of the
 * range says from when it is counted, or that it is not measured yet.
 * Pure.
 */
import { startOfIsraelDayUtc } from "../notifications/israel-time.js"

export const ACCOUNT_STEPS = [
  "signed_up",
  "credits_granted",
  "first_generation",
  "pricing_opened",
  "checkout_started",
  "paid",
] as const

export type AccountStepKey = (typeof ACCOUNT_STEPS)[number]

/** The steps read from the journey, which is written only from some day on. */
export const JOURNEY_STEPS = ["pricing_opened", "checkout_started", "paid"] as const satisfies readonly AccountStepKey[]
type JourneyStepKey = (typeof JOURNEY_STEPS)[number]

/**
 * A product the account funnel can be filtered by: what the route accepts and
 * what the products list offers, so a listed product can always be picked.
 * A dot too: an account with no project is filed under the site it signed up
 * on (`tools.nodaro.ai`, migration 912).
 */
const PRODUCT_SLUG = /^[a-z0-9][a-z0-9.-]*$/
export const MAX_PRODUCT_LENGTH = 80
export const isProductSlug = (s: string): boolean => s.length <= MAX_PRODUCT_LENGTH && PRODUCT_SLUG.test(s)

/**
 * From when each journey step is written at all (its first row), and the first
 * live payment (revenue), as ISO times; null when none is written yet.
 */
export interface StepsSince {
  readonly pricing_opened: string | null
  readonly checkout_started: string | null
  readonly paid: string | null
  readonly revenue: string | null
}

/**
 * How much of the range a number covers:
 * - `whole`: counted from before the range began;
 * - `since`: counted only from `measuredFrom`, a time after the range began;
 * - `none`: not written at all yet;
 * - `unknown`: from when could not be read this time.
 */
export type Coverage = "whole" | "since" | "none" | "unknown"

export interface Measured {
  readonly coverage: Coverage
  /** From when the number is counted; null for a step that is not read from the journey, or none yet. */
  readonly measuredFrom: string | null
}

export interface FunnelRange {
  readonly from: string
  readonly to: string
  readonly previousFrom: string
}

export interface AccountStep extends Measured {
  readonly key: AccountStepKey
  readonly count: number
  /** On `credits_granted` only: accounts whose grant the abuse check withheld. */
  readonly withheld?: number
  /**
   * On `credits_granted` only: accounts shown the welcome offer that had not
   * taken the credits by day N (in `steps`), or never took them (in `ever`).
   */
  readonly offerNotTaken?: number
}

export interface AccountDrop {
  readonly from: AccountStepKey
  readonly to: AccountStepKey
  /** Accounts that reached `from` and not `to`. */
  readonly lost: number
  /** 0–1: the share of `from` that reached `to`. */
  readonly rate: number
}

export interface AccountWeek {
  /** The Monday the sign-up week starts on (Israel time), YYYY-MM-DD. */
  readonly week: string
  readonly signedUp: number
  readonly creditsGranted: number
  readonly firstGeneration: number
  /** Null when the database does not answer it yet (before migration 898). */
  readonly pricingOpened: number | null
  readonly checkoutStarted: number
  readonly paid: number
  /** Every account of the week has had the whole window: its numbers no longer grow. */
  readonly finished: boolean
}

export interface AccountFunnelView {
  readonly unavailable: false
  readonly range: FunnelRange
  readonly window: number
  /** Each step within `window` days of signing up. */
  readonly steps: readonly AccountStep[]
  /** Each step at any time since; `signed_up` is the cohort itself. */
  readonly ever: readonly AccountStep[]
  readonly revenue: ReadonlyArray<{ readonly currency: string; readonly amount: number }>
  /** From when the revenue is counted: the first live payment. */
  readonly revenueMeasured: Measured
  /** From when each journey step is written; null when that could not be read this time. */
  readonly stepsSince: StepsSince | null
  /** Accounts of the cohort whose `window` days have not all passed yet: their steps can still grow. */
  readonly unfinished: number
  /** The products the range's accounts signed up on, for the filter. */
  readonly products: readonly string[]
  /** Whole sign-up weeks (Monday to Monday, Israel time) covering the range. */
  readonly weeks: readonly AccountWeek[]
  /**
   * Each column of `weeks`, measured from the first week's Monday (00:00 in
   * Israel) rather than from the range: the weeks start before it, so a step
   * written between that Monday and the range's start misses the first rows.
   */
  readonly weeksMeasured: Readonly<Record<AccountStepKey, Measured>>
  /** Between the steps counted over the whole range only. */
  readonly biggestDrop: AccountDrop | null
}

const DAY_MS = 86_400_000

type Row = Readonly<Record<string, unknown>>

const recordOf = (value: unknown): Row =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {}

const count = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

const WHOLE: Measured = { coverage: "whole", measuredFrom: null }

/** How much of a range starting at `from` a number counted from `since` covers. */
export function measuredOf(since: string | null | undefined, from: string): Measured {
  if (since === undefined) return { coverage: "unknown", measuredFrom: null }
  if (since === null) return { coverage: "none", measuredFrom: null }
  return { coverage: Date.parse(since) <= Date.parse(from) ? "whole" : "since", measuredFrom: since }
}

const isJourneyStep = (key: AccountStepKey): key is JourneyStepKey => (JOURNEY_STEPS as readonly string[]).includes(key)

function stepsFrom(source: Row, signedUp: number, measured: (key: AccountStepKey) => Measured): AccountStep[] {
  return ACCOUNT_STEPS.map((key) => {
    if (key === "signed_up") return { key, count: signedUp, ...measured(key) }
    if (key === "credits_granted") {
      return {
        key,
        count: count(source[key]),
        withheld: count(source.credits_withheld),
        offerNotTaken: count(source.offer_not_taken),
        ...measured(key),
      }
    }
    return { key, count: count(source[key]), ...measured(key) }
  })
}

/**
 * The step to the next that loses the most accounts; null when none is lost.
 * Only steps counted over the whole range are compared: a step counted only
 * since some day after the range began, or not at all yet, is skipped, and the
 * step after it is compared with the last one counted in full.
 */
export function accountDropOf(steps: readonly AccountStep[]): AccountDrop | null {
  const measured = steps.filter((s) => s.coverage === "whole")
  const drops = measured.slice(1).map((step, i) => {
    const prev = measured[i]!
    return {
      from: prev.key,
      to: step.key,
      lost: Math.max(0, prev.count - step.count),
      rate: prev.count > 0 ? Math.min(1, step.count / prev.count) : 0,
    }
  })
  return drops.reduce<AccountDrop | null>((worst, d) => (d.lost > (worst?.lost ?? 0) ? d : worst), null)
}

/**
 * The week's last account signed up before the next Monday, and has its whole
 * window N days later. The week is read as UTC midnight, a few hours after the
 * Monday in Israel time: a week is never called finished early.
 */
function weeksOf(value: unknown, window: number, now: number): AccountWeek[] {
  if (!Array.isArray(value)) return []
  return value
    .map(recordOf)
    .filter((r) => typeof r.week === "string" && Number.isFinite(Date.parse(r.week)))
    .map((r) => {
      const week = r.week as string
      return {
        week,
        signedUp: count(r.signed_up),
        creditsGranted: count(r.credits_granted),
        firstGeneration: count(r.first_generation),
        pricingOpened: r.pricing_opened === undefined || r.pricing_opened === null ? null : count(r.pricing_opened),
        checkoutStarted: count(r.checkout_started),
        paid: count(r.paid),
        finished: Date.parse(week) + (7 + window) * DAY_MS <= now,
      }
    })
}

/**
 * A week's Monday (YYYY-MM-DD) at 00:00 in Israel, as an ISO time: noon UTC is
 * always that date there. Null for a week that is not a date.
 */
function firstMondayOf(week: string): string | null {
  const noon = Date.parse(`${week.slice(0, 10)}T12:00:00.000Z`)
  return Number.isFinite(noon) ? startOfIsraelDayUtc(new Date(noon)).toISOString() : null
}

function revenueOf(value: unknown): AccountFunnelView["revenue"] {
  if (!Array.isArray(value)) return []
  return value
    .map(recordOf)
    .map((r) => ({ currency: (typeof r.currency === "string" ? r.currency : "usd").toLowerCase(), amount: Number(r.amount) || 0 }))
    .filter((r) => r.amount !== 0)
}

/** Only the products the route accepts, so a listed product can always be picked. */
const products = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && isProductSlug(v)) : []

const isoOrNull = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const at = Date.parse(value)
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

/** What funnel_steps_since() answers, as ISO times. */
export function stepsSinceOf(value: unknown): StepsSince {
  const r = recordOf(value)
  return {
    pricing_opened: isoOrNull(r.pricing_opened),
    checkout_started: isoOrNull(r.checkout_started),
    paid: isoOrNull(r.paid),
    revenue: isoOrNull(r.revenue),
  }
}

export function buildAccountFunnelView(input: {
  readonly answer: unknown
  readonly weeks: unknown
  /** From when each journey step is written; null when that could not be read. */
  readonly stepsSince: StepsSince | null
  readonly range: FunnelRange
  readonly window: number
  readonly now: number
}): AccountFunnelView {
  const answer = recordOf(input.answer)
  const signedUp = count(answer.signed_up)
  const since = input.stepsSince
  const measured = (key: AccountStepKey): Measured =>
    isJourneyStep(key) ? measuredOf(since ? since[key] : undefined, input.range.from) : WHOLE
  const steps = stepsFrom(answer, signedUp, measured)
  const weeks = weeksOf(input.weeks, input.window, input.now)
  const firstWeek = weeks.map((w) => w.week).sort()[0]
  const weeksFrom = (firstWeek ? firstMondayOf(firstWeek) : null) ?? input.range.from
  const weeksMeasured = Object.fromEntries(
    ACCOUNT_STEPS.map((key) => [key, isJourneyStep(key) ? measuredOf(since ? since[key] : undefined, weeksFrom) : WHOLE]),
  ) as Record<AccountStepKey, Measured>
  return {
    unavailable: false,
    range: input.range,
    window: input.window,
    steps,
    ever: stepsFrom(recordOf(answer.ever), signedUp, measured),
    revenue: revenueOf(answer.revenue),
    revenueMeasured: measuredOf(since ? since.revenue : undefined, input.range.from),
    stepsSince: since,
    unfinished: count(answer.unfinished),
    products: products(answer.products),
    weeks,
    weeksMeasured,
    biggestDrop: accountDropOf(steps),
  }
}

/** The steps after sign-up, in the order the chain takes them. */
const CHAIN_AFTER_SIGN_UP = ACCOUNT_STEPS.filter((key) => key !== "signed_up")

/**
 * The account funnel as one chain (funnel_account_chain(), migration 911):
 * each step counts the accounts that took it at or after the step before it,
 * so a step never holds more than the one above it.
 */
export interface AccountChainView {
  readonly unavailable: false
  readonly range: FunnelRange
  readonly window: number
  /**
   * The moment the accounts are read at; null for now. A range read as of an
   * earlier moment holds only the accounts and the steps of by then.
   */
  readonly asOf: string | null
  /** In order, within `window` days of signing up; `signed_up` first. */
  readonly steps: readonly AccountStep[]
  /** The same at any time since. */
  readonly ever: readonly AccountStep[]
  /** Each step on its own, whatever came before it, at the same moment. */
  readonly own: readonly AccountStep[]
  /** Accounts whose `window` days had not all passed at that moment. */
  readonly unfinished: number
  /** Between the steps counted over the whole range only. */
  readonly biggestDrop: AccountDrop | null
}

const COVERAGE_RANK: Readonly<Record<Coverage, number>> = { whole: 0, since: 1, unknown: 2, none: 3 }

/** The lesser cover of two: a chain step is counted only where every step before it is. */
function lesserOf(a: Measured, b: Measured): Measured {
  if (COVERAGE_RANK[a.coverage] !== COVERAGE_RANK[b.coverage]) return COVERAGE_RANK[a.coverage] > COVERAGE_RANK[b.coverage] ? a : b
  if (a.coverage !== "since" || !a.measuredFrom || !b.measuredFrom) return a
  return Date.parse(a.measuredFrom) >= Date.parse(b.measuredFrom) ? a : b
}

export function buildAccountChainView(input: {
  readonly answer: unknown
  /** From when each journey step is written; null when that could not be read. */
  readonly stepsSince: StepsSince | null
  readonly range: FunnelRange
  readonly window: number
  readonly asOf: string | null
}): AccountChainView {
  const answer = recordOf(input.answer)
  const signedUp = count(answer.signed_up)
  const since = input.stepsSince
  const own = (key: AccountStepKey): Measured =>
    isJourneyStep(key) ? measuredOf(since ? since[key] : undefined, input.range.from) : WHOLE
  // In the chain a step is behind every step before it: it is counted only from when they all are.
  const inChain = CHAIN_AFTER_SIGN_UP.reduce<Map<AccountStepKey, Measured>>((acc, key, i) => {
    const before = i > 0 ? acc.get(CHAIN_AFTER_SIGN_UP[i - 1]!)! : WHOLE
    return new Map(acc).set(key, lesserOf(own(key), before))
  }, new Map())
  const chained = (key: AccountStepKey): Measured => inChain.get(key) ?? WHOLE
  const list = (source: unknown, measured: (key: AccountStepKey) => Measured): AccountStep[] => {
    const row = recordOf(source)
    return ACCOUNT_STEPS.map((key) => ({ key, count: key === "signed_up" ? signedUp : count(row[key]), ...measured(key) }))
  }
  const steps = list(answer.chain, chained)
  return {
    unavailable: false,
    range: input.range,
    window: input.window,
    asOf: input.asOf,
    steps,
    ever: list(answer.chain_ever, chained),
    own: list(answer.own, own),
    unfinished: count(answer.unfinished),
    biggestDrop: accountDropOf(steps),
  }
}
