/**
 * Wire types for the admin journey routes, mirrored from
 * backend/src/ee/journey/user-journey.ts, backend/src/ee/journey/funnel.ts,
 * backend/src/ee/journey/account-funnel.ts and backend/src/ee/routes/admin-journey.ts.
 */

export type TimelineItem =
  | { readonly kind: "page"; readonly at: string; readonly site: string; readonly path: string; readonly title: string | null }
  | { readonly kind: "event"; readonly at: string; readonly name: string; readonly props: Readonly<Record<string, unknown>> }

export interface JourneyVisit {
  readonly id: string | null
  readonly startedAt: string
  readonly channel: string | null
  readonly source: string | null
  readonly campaign: string | null
  readonly site: string | null
  readonly landingPath: string | null
  readonly referrerHost: string | null
  readonly items: readonly TimelineItem[]
}

export interface JourneyArrival {
  readonly channel: string
  readonly source: string | null
  readonly medium: string | null
  readonly campaign: string | null
  readonly site: string
  readonly landingPath: string
  readonly referrerHost: string | null
  readonly clickIdKind: string | null
  readonly at: string
}

export interface Touch {
  readonly channel: string
  readonly at: string | null
}

export interface UserJourney {
  readonly unavailable: false
  readonly user: {
    readonly id: string
    readonly email: string | null
    readonly createdAt: string
    readonly firstTouch: Touch | null
    readonly lastTouch: Touch | null
  }
  readonly arrival: JourneyArrival | null
  readonly search: { readonly term: string; readonly fromAd: boolean } | null
  readonly estimatedQueries: readonly string[] | null
  readonly where: { readonly country: string | null; readonly device: string | null } | null
  readonly timing: {
    readonly visits: number
    readonly firstVisitAt: string | null
    readonly signedUpAt: string | null
    readonly paidAt: string | null
    readonly signupAfterMs: number | null
    readonly paidAfterMs: number | null
  }
  readonly paid: { readonly amount: number; readonly currency: string; readonly item: string | null } | null
  readonly visits: readonly JourneyVisit[]
  readonly truncated: boolean
}

export type UserJourneyResponse = UserJourney | { readonly unavailable: true }

export type FunnelStepKey = "visitors" | "signed_up" | "credits_claimed" | "first_generation" | "checkout_started" | "paid"

export interface FunnelView {
  readonly unavailable: false
  readonly range: { readonly from: string; readonly to: string; readonly previousFrom: string }
  readonly steps: ReadonlyArray<{ readonly key: FunnelStepKey; readonly count: number }>
  readonly revenue: ReadonlyArray<{ readonly currency: string; readonly amount: number }>
  readonly biggestDrop: { readonly from: FunnelStepKey; readonly to: FunnelStepKey; readonly lost: number; readonly rate: number } | null
  readonly cards: {
    readonly bestPaying: { readonly channel: string; readonly visitors: number; readonly paid: number; readonly rate: number } | null
    readonly mostVisitors: { readonly channel: string; readonly visitors: number; readonly share: number } | null
    readonly fastestGrowing: { readonly channel: string; readonly current: number; readonly previous: number; readonly ratio: number } | null
  }
  readonly options: { readonly sources: readonly string[]; readonly campaigns: readonly string[]; readonly landings: readonly string[] }
  /** The first recorded visit; null before any. */
  readonly visitsSince: string | null
}

export type FunnelResponse = FunnelView | { readonly unavailable: true }

export interface FunnelFilters {
  readonly from: string
  readonly to: string
  /** Channel slugs; empty for all. */
  readonly channels: readonly string[]
  readonly source: string
  readonly campaign: string
  readonly landing: string
}

export interface TouchesResponse {
  readonly unavailable: boolean
  readonly users: Readonly<Record<string, { readonly first: string | null; readonly last: string | null }>>
}

export type AccountStepKey = "signed_up" | "credits_granted" | "first_generation" | "pricing_opened" | "checkout_started" | "paid"

/**
 * How much of the range a number covers: `whole` from before the range began;
 * `since` only from `measuredFrom`, after the range began; `none` not written
 * at all yet; `unknown` when from when could not be read this time.
 */
export type Coverage = "whole" | "since" | "none" | "unknown"

export interface Measured {
  readonly coverage: Coverage
  /** From when the number is counted; null for a step not read from the journey, or none yet. */
  readonly measuredFrom: string | null
}

/** From when each journey step is written at all, and the first live payment (ISO; null for none yet). */
export interface StepsSince {
  readonly pricing_opened: string | null
  readonly checkout_started: string | null
  readonly paid: string | null
  readonly revenue: string | null
}

export interface AccountStep extends Measured {
  readonly key: AccountStepKey
  readonly count: number
  /** On `credits_granted` only: accounts whose grant the abuse check withheld. */
  readonly withheld?: number
  /** On `credits_granted` only: shown the welcome offer and had not taken the credits by day N (in `steps`), or never (in `ever`). */
  readonly offerNotTaken?: number
}

export interface AccountWeek {
  /** The Monday the sign-up week starts on (Israel time), YYYY-MM-DD. */
  readonly week: string
  readonly signedUp: number
  readonly creditsGranted: number
  readonly firstGeneration: number
  /** Null when the server's database does not count it per week yet. */
  readonly pricingOpened: number | null
  readonly checkoutStarted: number
  readonly paid: number
  /** Every account of the week has had the whole window: its numbers no longer grow. */
  readonly finished: boolean
}

export interface AccountFunnelView {
  readonly unavailable: false
  readonly range: { readonly from: string; readonly to: string; readonly previousFrom: string }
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
  /** Every product's weeks, whatever product is asked for: whole weeks (Monday to Monday, Israel time) covering the range. */
  readonly weeks: readonly AccountWeek[]
  /** Each column of `weeks`, measured from the first week's Monday rather than from the range. */
  readonly weeksMeasured: Readonly<Record<AccountStepKey, Measured>>
  /** Between the steps counted over the whole range only. */
  readonly biggestDrop: { readonly from: AccountStepKey; readonly to: AccountStepKey; readonly lost: number; readonly rate: number } | null
}

export type AccountFunnelResponse = AccountFunnelView | { readonly unavailable: true }

export type AccountWindow = 7 | 14 | 30

export interface AccountFunnelFilters {
  readonly from: string
  readonly to: string
  readonly window: AccountWindow
  /** A product slug; empty for every product. */
  readonly product: string
}

/**
 * The account funnel as one chain: each step counts the accounts that took it
 * at or after the step before it, so a step never holds more than the one
 * above it.
 */
export interface AccountChainView {
  readonly unavailable: false
  readonly range: { readonly from: string; readonly to: string; readonly previousFrom: string }
  readonly window: number
  /** The moment the accounts are read at; null for now. */
  readonly asOf: string | null
  /** In order, within `window` days of signing up; `signed_up` first. */
  readonly steps: readonly AccountStep[]
  /** The same at any time since. */
  readonly ever: readonly AccountStep[]
  /** Each step on its own, whatever came before it, at the same moment. */
  readonly own: readonly AccountStep[]
  /** Accounts whose `window` days had not all passed at that moment. */
  readonly unfinished: number
  readonly biggestDrop: { readonly from: AccountStepKey; readonly to: AccountStepKey; readonly lost: number; readonly rate: number } | null
}

export type AccountChainResponse = AccountChainView | { readonly unavailable: true }

export interface AccountChainFilters extends AccountFunnelFilters {
  /** The moment to read the accounts at (ISO); none is now. */
  readonly asOf?: string
}

/** Every mark a visitor-step count can carry. */
export type SiteMark =
  | "visit"
  | "signin_shown"
  | "signin_tried"
  | "signin_error"
  | "signin_closed"
  | "pricing_open"
  | "service_open"
  | "service_touch"
  | "generate_blocked"
  | "resumed_run"
  | "signup"
  | "held_back"

/**
 * How much of the range a mark covers (`later`: first counted after the
 * range's last day); `countedFrom` is its first production UTC day (YYYY-MM-DD).
 */
export interface MarkCoverage {
  readonly coverage: "whole" | "since" | "later" | "none" | "unknown"
  readonly countedFrom: string | null
}

/** A service's visitor steps, in the order a visitor takes them. */
export type ServiceStep = "opened" | "touched" | "blocked" | "signedUpAfterBlocked" | "ranAfterSignIn"

export interface ServiceRow {
  /** The job origin (`create-video`), or the Tools page's id where its runs carry none. */
  readonly service: string
  readonly opened: number
  readonly touched: number
  /** Asked to sign in by it, for any gated action. */
  readonly blocked: number
  readonly signedUpAfterBlocked: number
  readonly ranAfterSignIn: number
  /** New accounts of the range that ran it within 7 days; null with `newAccountsRanMissing` saying why. */
  readonly newAccountsRan: number | null
  /** `counted-under`: its runs are counted under `ranCountedUnder`; `not-a-run-origin`: its runs carry no origin of its own. */
  readonly newAccountsRanMissing: "counted-under" | "not-a-run-origin" | null
  readonly ranCountedUnder: string | null
  /** The services whose runs `newAccountsRan` includes (Create Video holds Remake's). */
  readonly ranIncludes: readonly string[]
  /** Blocked visitors and no sign-up after. */
  readonly flagged: boolean
  readonly biggestDrop: { readonly from: ServiceStep; readonly to: ServiceStep; readonly lost: number } | null
}

export type ReasonCounts = ReadonlyArray<{ readonly reason: string; readonly count: number }>

/**
 * What signed-out visitors did once a sign-in was offered, in visitor-days.
 * The three overlap (an error is also a try); "never tried" is
 * `reachedSignIn` less `tried`, and `closed` is what the pages saw themselves.
 */
export interface SignInOutcomes {
  readonly tried: number
  readonly errors: number
  readonly closed: number
  /** Each summed over the sites, so they overlap. */
  readonly triedBy: ReasonCounts
  readonly errorsBy: ReasonCounts
  readonly closedBy: ReasonCounts
}

/** Every visitor's steps, counted once a day without knowing who: every number is of visitor-days. */
export interface SiteStepsView {
  readonly unavailable: false
  /** From when each mark is counted, against the range. */
  readonly markCoverage: Readonly<Record<SiteMark, MarkCoverage>>
  readonly visitors: number
  readonly reachedSignIn: number
  /** Signed-out visitor-days that opened the pricing. */
  readonly pricingOpened: number
  /** Visitor-days the per-network cap held back (more than 50 new visitors from one network in a day). */
  readonly heldBack: number
  /** …of which the page claimed its visitor was signed in. */
  readonly heldBackClaimedSignedIn: number
  /** Summed over the sites: they overlap and never add up to `reachedSignIn`. */
  readonly signInReasons: ReadonlyArray<{ readonly reason: string; readonly count: number }>
  /** What signed-out visitors did once a sign-in was offered; absent from a server that does not count it yet. */
  readonly signInOutcomes?: SignInOutcomes
  readonly signups: {
    readonly total: number
    readonly countedVisitor: number
    readonly afterBlocked: ReadonlyArray<{ readonly service: string; readonly count: number }>
  }
  readonly services: readonly ServiceRow[]
  readonly returning: { readonly visitors: number }
  /** Consented visitor-days against every visitor-day: an estimate that can pass 1; null with `consentRateMissing` saying why. */
  readonly consentRate: number | null
  readonly consentRateMissing: "too-few" | "not-read" | null
  /** The first UTC day the estimate is taken from, when the counter started inside the range; null when it is the range's own. */
  readonly consentFromDay?: string | null
  /** The same estimate per country, the most visited first; null when it could not be read. */
  readonly consentByCountry: readonly CountryConsent[] | null
  /** The different people of the range's weeks and months; null when not read, absent from an older server. */
  readonly unique?: UniqueView | null
}

/** One UTC week (from its Monday) or month the range touches. */
export interface UniquePeriod {
  readonly period: "week" | "month"
  readonly start: string
  /** Different signed-out browsers counted in it; null when none was. */
  readonly visitors: number | null
  /** The day its first browser was counted, when later than `start`. */
  readonly visitorsFrom: string | null
  /** Different accounts active in it: exact. */
  readonly accounts: number
  /** …of which signed up before the period began. */
  readonly returning: number
}

export interface UniqueView {
  readonly range: { readonly accounts: number; readonly returning: number; readonly accountDays: number }
  /** The first UTC day an account's activity was recorded; null when none is yet. */
  readonly accountsFrom: string | null
  readonly periods: readonly UniquePeriod[]
}

export interface CountryConsent {
  /** Two letters (ISO 3166), or `??` for an unknown country. */
  readonly country: string
  readonly visitorDays: number
  readonly consentedDays: number
  /** Null under 50 visitor-days. */
  readonly rate: number | null
}

export type SiteStepsResponse = SiteStepsView | { readonly unavailable: true }

/** UTC days, both included (YYYY-MM-DD). */
export interface SiteStepsDays {
  readonly fromDay: string
  readonly toDay: string
}
