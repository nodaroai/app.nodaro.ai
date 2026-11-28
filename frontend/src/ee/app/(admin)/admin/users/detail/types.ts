/**
 * Wire types of the per-user dashboard routes, mirrored from
 * backend/src/ee/journey/overview.ts, milestones.ts, health.ts, visits.ts,
 * profit.ts and purchases.ts (served by backend/src/ee/routes/
 * admin-user-dashboard.ts and admin-user-money.ts).
 */

export type MediaKind = "image" | "video" | "audio" | "other"
export type MadeByKind = Readonly<Record<MediaKind, number>>

export interface ConsentView {
  /** `pending`, `granted`, `declined`, `withdrawn` or `stopped`; `never-asked` without a row. */
  readonly status: string
  readonly grantedAt: string | null
  readonly declinedAt: string | null
  readonly withdrawnAt: string | null
  readonly stoppedAt: string | null
  readonly timesShown: number
  readonly lastShownAt: string | null
  readonly consentVersion: number | null
  readonly sourceApp: string | null
  readonly syncPending: boolean
}

export interface JobCounts {
  readonly total: number
  readonly failed: number
  readonly lastAt: string | null
}

export interface Milestone {
  readonly reached: boolean
  readonly at: string | null
}

export interface Milestones {
  readonly madeSomething: Milestone
  readonly firstVideo: Milestone
  readonly sharedResult: Milestone
  readonly cameBack: Milestone
  /** Cloud only. */
  readonly usedFreeCredits?: Milestone
  readonly savedWorkflow: Milestone & { readonly fromTemplate: boolean }
  readonly tenResultsInAWeek: Milestone
  readonly invitedTeammate: Milestone
}

export type ActionKind =
  | "review-failures"
  | "help-first-result"
  | "offer-credits"
  | "win-back"
  | "nudge-usage"
  | "offer-upgrade"
  | "check-in"
  | "none"

export interface HealthView {
  readonly score: number
  readonly reasons: readonly { readonly rule: string; readonly points: number; readonly text: string }[]
  readonly nextAction: { readonly kind: ActionKind; readonly label: string }
  /** Null for an account that did not exist a week ago. */
  readonly weekAgo: { readonly score: number } | null
  readonly change: number | null
}

export interface OverviewResponse {
  readonly consent: ConsentView
  readonly jobs: { readonly allTime: JobCounts; readonly last30Days: JobCounts; readonly adminJobsPath: string | null }
  readonly milestones: Milestones
  readonly health: HealthView
}

export const VISIT_PERIODS = ["2", "3", "7", "30", "all"] as const
export type VisitPeriod = (typeof VISIT_PERIODS)[number]

export interface VisitView {
  readonly id: string
  readonly startedAt: string
  readonly endedAt: string
  readonly durationSeconds: number
  readonly channel: string | null
  readonly source: string | null
  readonly site: string | null
  readonly landingPath: string | null
  readonly pageCount: number
  readonly made: MadeByKind
  readonly creditsSpent: number
}

export interface VisitsResponse {
  readonly unavailable: boolean
  readonly from: string | null
  readonly visits: readonly VisitView[]
  readonly summary: {
    readonly visits: number
    readonly totalSeconds: number
    readonly averageSeconds: number
    readonly made: MadeByKind
    readonly madeOutsideVisits: number
    readonly creditsSpent: number
  }
  readonly truncated: boolean
}

export const PROFIT_PERIODS = ["this-month", "last-month", "all"] as const
export type ProfitPeriod = (typeof PROFIT_PERIODS)[number]

export interface ProfitResponse {
  readonly unavailable: boolean
  readonly period: ProfitPeriod
  readonly from: string | null
  readonly to: string
  readonly currency: string
  readonly revenue: number
  readonly revenueUnverified: number
  readonly refunds: number
  readonly testPaymentsExcluded: number
  readonly fees: number | null
  readonly feesNote: string
  readonly netRevenue: number
  readonly cost: { readonly succeeded: number; readonly failed: number; readonly open: number; readonly total: number }
  readonly freeCreditCost: number
  /** `not-paid-yet`: the account has not paid, so the free credits paid for every job. */
  readonly freeCreditCostBasis: "jobs-before-first-payment" | "not-paid-yet"
  readonly profit: number
  readonly profitExcludesFees: boolean
  readonly credits: {
    readonly received: { readonly plan: number; readonly topUps: number; readonly freeGrant: number; readonly other: number }
    readonly used: number
  }
  readonly byKind: readonly { readonly kind: MediaKind; readonly count: number; readonly credits: number; readonly cost: number }[]
  readonly trend: readonly { readonly month: string; readonly revenue: number; readonly refunds: number; readonly cost: number }[]
  readonly truncated: boolean
}

export type PurchaseKind = "plan" | "credits" | "auto-recharge" | "refund"

export interface PurchaseView {
  readonly id: string
  readonly at: string
  readonly kind: PurchaseKind
  readonly description: string
  readonly amount: number
  readonly currency: string
  readonly credits: number | null
  readonly status: string
  readonly liveness: "live" | "test" | "unverified"
  /** Why it is not verified as live; `null` when it is live or test. */
  readonly unverifiedWhy?: "before-tracking" | "no-record" | "refund" | null
  readonly stripeId: string | null
  readonly documentUrl: string | null
  readonly pdfUrl: string | null
  readonly stripeUrl: string | null
}

export interface PurchasesResponse {
  readonly unavailable: boolean
  readonly purchases: readonly PurchaseView[]
  readonly customer: { readonly id: string; readonly stripeUrl: string | null } | null
  readonly subscription: {
    readonly id: string | null
    readonly tier: string | null
    readonly status: string | null
    readonly boughtAt: string
    readonly renewsAt: string | null
    readonly stripeUrl: string | null
  } | null
  readonly invoicesUnavailable: boolean
  readonly truncated: boolean
}
