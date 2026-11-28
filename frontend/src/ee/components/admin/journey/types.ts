/**
 * Wire types for the admin journey routes, mirrored from
 * backend/src/ee/journey/user-journey.ts, backend/src/ee/journey/funnel.ts and
 * backend/src/ee/routes/admin-journey.ts.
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
