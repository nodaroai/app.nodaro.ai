/**
 * Wire types of the per-user dashboard routes, mirrored from
 * backend/src/ee/journey/overview.ts, milestones.ts, health.ts, visits.ts,
 * profit.ts and purchases.ts, and backend/src/ee/analytics/overview.ts for
 * what the customer numbers add in Cloud (served by backend/src/ee/routes/
 * admin-user-dashboard.ts and admin-user-money.ts).
 */

import type { Called } from "@/ee/components/admin/numbers/kind-names"
import type { Words } from "@/ee/components/admin/numbers/language"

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
  // The customer numbers' own (Cloud).
  | "fix-payment"
  | "save-cancel"
  | "show-aha"
  | "none"

/** A failed run a reason points at. */
export interface FailedRunLink {
  readonly id: string
  readonly at: string
  readonly model: string
  readonly kind: string
  /** The same, as the code has it and as it reads. */
  readonly ran: Called
  readonly what: Words
}

export interface HealthView {
  readonly score: number
  readonly reasons: readonly { readonly rule: string; readonly points: number; readonly text: string; /** The customer numbers' (Cloud). */ readonly textHe?: string }[]
  readonly nextAction: { readonly kind: ActionKind; readonly label: string; readonly labelHe?: string }
  /** Null for an account that did not exist a week ago. */
  readonly weekAgo: { readonly score: number } | null
  readonly change: number | null
  // From the customer numbers (Cloud); not there elsewhere.
  readonly stage?: "new" | "active" | "left"
  readonly risk?: "low" | "medium" | "high" | null
  /** The score of each day it was kept, over the last eight weeks. */
  readonly days?: readonly { readonly day: string; readonly score: number }[]
  readonly failedRuns?: readonly FailedRunLink[]
}

/** The step that goes with staying (Cloud). */
export interface AhaView {
  readonly step: string | null
  readonly words: Words | null
  readonly reached: boolean | null
  readonly proven: boolean
}

export interface ExperimentView {
  readonly experiment: string
  readonly arm: "message" | "control"
  readonly enteredOn: string
  readonly action: string
  readonly running: boolean
}

export interface OverviewResponse {
  readonly consent: ConsentView
  readonly jobs: { readonly allTime: JobCounts; readonly last30Days: JobCounts; readonly adminJobsPath: string | null }
  readonly milestones: Milestones
  readonly health: HealthView
  readonly aha?: AhaView
  readonly experiments?: readonly ExperimentView[]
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
  /** Whether what the app recorded is what the payment provider has; null or absent while it cannot be said. */
  readonly provider?: { readonly until: string; readonly recorded: number; readonly provider: number; readonly matches: boolean } | null
  readonly netRevenue: number
  /**
   * What their jobs cost the platform, and what is worked out from it (the free
   * credits' cost, the profit; the cost of each kind and month below): all
   * absent where the deployment hides its provider details.
   */
  readonly cost?: { readonly succeeded: number; readonly failed: number; readonly open: number; readonly total: number }
  readonly freeCreditCost?: number
  /** `not-paid-yet`: the account has not paid, so the free credits paid for every job. */
  readonly freeCreditCostBasis?: "jobs-before-first-payment" | "not-paid-yet"
  readonly profit?: number
  readonly profitExcludesFees?: boolean
  readonly credits: {
    readonly received: { readonly plan: number; readonly topUps: number; readonly freeGrant: number; readonly other: number }
    readonly used: number
  }
  readonly byKind: readonly { readonly kind: MediaKind; readonly count: number; readonly credits: number; readonly cost?: number }[]
  readonly trend: readonly { readonly month: string; readonly revenue: number; readonly refunds: number; readonly cost?: number }[]
  readonly truncated: boolean
}

/** The same, with what their jobs cost the platform in it. */
export type CostedProfit = ProfitResponse & {
  readonly cost: NonNullable<ProfitResponse["cost"]>
  readonly freeCreditCost: number
  readonly profit: number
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
