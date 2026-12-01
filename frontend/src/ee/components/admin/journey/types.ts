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
