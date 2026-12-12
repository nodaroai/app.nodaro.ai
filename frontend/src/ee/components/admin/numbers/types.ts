import type { Share } from "./format"
import type { Words } from "./language"

/**
 * Wire types of the customer numbers, mirrored from backend/src/ee/analytics/
 * (compute.ts, read.ts, orgs.ts, models/) and served by
 * backend/src/ee/routes/admin-analytics.ts and admin-organization-view.ts.
 */

export type Risk = "low" | "medium" | "high"
export type Stage = "new" | "active" | "left"

export interface HealthReason {
  readonly rule: string
  readonly points: number
  readonly text: Words
}

export interface HealthView {
  readonly userId: string
  readonly asOf: string
  readonly score: number
  readonly stage: Stage
  readonly risk: Risk | null
  readonly reasons: readonly HealthReason[]
  readonly mainReason: HealthReason | null
  readonly nextAction: { readonly kind: string; readonly label: Words }
  readonly lastActiveOn: string | null
  readonly reachedAha: boolean | null
  /** What they paid less what their runs cost. Absent where the deployment hides its provider details. */
  readonly valueUsd?: number | null
  readonly netUsd: number | null
  readonly source: string | null
}

export interface AtRiskRow extends HealthView {
  readonly email: string | null
  readonly fullName: string | null
  readonly tier: string | null
  readonly createdAt: string
}

export interface AtRiskPage {
  readonly total: number
  readonly rows: readonly AtRiskRow[]
  /** The day the numbers were counted last; null before the first time. */
  readonly asOf: string | null
}

export interface TwoShares {
  readonly a: Share
  readonly b: Share
  readonly difference: number | null
  readonly sure: { readonly low: number; readonly high: number } | null
  readonly p: number | null
}

export interface Overview {
  readonly customers: number
  readonly newIn30Days: number
  readonly activeIn30Days: number
  readonly neverRan: number
  readonly everPaid: number
  readonly payingNow: number
  /** The first whole day visits were kept on; null while there are none. */
  readonly visitsSince: string | null
  readonly stages: Readonly<Record<Stage, number>>
  readonly risks: Readonly<Record<Risk, number>>
}

export interface AhaRow {
  readonly action: string
  readonly words: Words
  readonly paid: TwoShares
  readonly paidChance: number | null
  readonly back: TwoShares
  readonly backChance: number | null
}

export interface AhaModel {
  readonly people: number
  readonly payers: number
  readonly askedBack: number
  readonly rows: readonly AhaRow[]
  readonly moment: string | null
  readonly candidate: string | null
}

/**
 * What the customers of one source are worth. The fields worked out from what
 * their runs cost the platform are absent where the deployment hides its
 * provider details.
 */
export interface SourceValue {
  readonly source: string
  readonly signedUp: number
  readonly payers: number
  readonly paid: number
  readonly net: number
  readonly cost?: number
  readonly payersCost?: number
  readonly freeCost?: number
  readonly value?: number
  readonly valuePerSignup?: number | null
  readonly valuePerPayer?: number | null
  readonly marginPerPayer?: number | null
  readonly spend: number | null
  /** Who signed up in a month money was spent in, and paid. */
  readonly payersOfSpend: number
  readonly costPerPayer: number | null
  readonly paybackMonths?: number | null
  readonly neverPaysBack?: boolean
}

export interface ValueTotals {
  readonly customers: number
  readonly payers: number
  readonly net: number
  /** Absent where the deployment hides its provider details, with `value`. */
  readonly cost?: number
  readonly value?: number
  readonly spend: number
}

export interface RetentionRow {
  readonly key: string
  readonly people: number
  readonly stretches: readonly Share[]
}

export interface Retention {
  readonly all: RetentionRow
  readonly byMonth: readonly RetentionRow[]
  readonly bySource: readonly RetentionRow[]
  readonly monthsOfSource: Readonly<Record<string, readonly RetentionRow[]>>
}

export interface RevenueMonth {
  readonly month: string
  readonly open: boolean
  readonly startMinor: number
  readonly newMinor: number
  readonly returnedMinor: number
  readonly expansionMinor: number
  readonly contractionMinor: number
  readonly churnMinor: number
  readonly failedPaymentMinor: number
  readonly endMinor: number
  readonly payersStart: number
  readonly payersEnd: number
  readonly payersLeft: number
  readonly netRetention: number | null
  readonly grossRetention: number | null
}

export interface MoneyMonth {
  readonly month: string
  readonly currency: string
  readonly paymentsMinor: number
  readonly returnedMinor: number
  readonly disputedMinor: number
  readonly feesMinor: number
  readonly netMinor: number
  readonly payments: number
}

export interface CostMonth {
  readonly month: string
  readonly usd: number
}

export interface RiskCheck {
  readonly moments: readonly string[]
  readonly bands: readonly { readonly risk: Risk; readonly left: Share }[]
  readonly highAgainstRest: TwoShares
  readonly byScore: readonly { readonly from: number; readonly to: number; readonly left: Share }[]
  readonly holds: boolean | null
}

/** What an experiment said at its end. */
export interface ExperimentAnswer {
  readonly key: string
  readonly startedOn: string | null
  readonly endedOn: string | null
  readonly members: number
  readonly counted: number
  readonly among: TwoShares
  readonly verdict: string
}

export interface ExperimentSettings {
  readonly key: string
  readonly controlShare: number
  readonly startedOn: string | null
  readonly endedOn: string | null
  /** What the one before it said. */
  readonly before: ExperimentAnswer | null
}

export interface ExperimentResult extends ExperimentAnswer {
  readonly neededPerArm: number | null
}

export interface Numbers {
  readonly asOf: string | null
  readonly computedAt: string | null
  readonly overview: Overview | null
  readonly aha: AhaModel | null
  readonly sources: { readonly sources: readonly SourceValue[]; readonly totals: ValueTotals } | null
  readonly retention: Retention | null
  /** `until`: when the payments were read last; nothing is told of them later than that. */
  readonly revenue: { readonly currency: string; readonly until: string; readonly months: readonly RevenueMonth[]; readonly listMonthlyMinor: number | null; readonly liveMonthlyMinor: number } | null
  readonly money: readonly MoneyMonth[] | null
  /** What runs cost by month. Absent where the deployment hides its provider details. */
  readonly costs?: readonly CostMonth[] | null
  readonly risk: RiskCheck | null
  readonly experiment: ExperimentResult | null
}

export interface Check {
  readonly name: string
  readonly period: string
  readonly ok: boolean | null
  readonly ours: number | null
  readonly theirs: number | null
  readonly detail: Readonly<Record<string, unknown>>
  readonly checkedAt: string
}

export interface RunRow {
  readonly id: string
  readonly started_by: "schedule" | "admin"
  readonly status: "running" | "ok" | "partial" | "failed"
  readonly started_at: string
  readonly finished_at: string | null
  readonly steps: readonly { readonly step: string; readonly status: "ok" | "failed" | "skipped"; readonly ms: number; readonly problem?: string; readonly detail?: Readonly<Record<string, unknown>> }[] | null
}

export interface NumbersResponse {
  readonly numbers: Numbers
  readonly checks: readonly Check[]
  readonly runs: readonly RunRow[]
  readonly experiment: ExperimentSettings
  readonly setup: {
    /** A run may be started here; a staging that shares the database never starts one. */
    readonly runsHere: boolean
    readonly warehouse: { readonly on: boolean; readonly problems: readonly string[] }
    readonly recordings: { readonly on: boolean }
    readonly mailing: { readonly on: boolean }
  }
}

export interface SourcesValueResponse {
  readonly asOf: string | null
  readonly computedAt: string | null
  /** When the payments were read last. */
  readonly until: string | null
  readonly sources: readonly SourceValue[]
  readonly totals: ValueTotals | null
  readonly retention: Retention | null
}

export interface MonthAmount {
  readonly month: string
  readonly of: string
  readonly usd: number
  readonly updatedAt: string
}

export interface OrgMember {
  readonly userId: string
  readonly email: string | null
  readonly fullName: string | null
  readonly role: string
  readonly status: string
  readonly joinedAt: string
  readonly lastActiveOn: string | null
  readonly seatInUse: boolean
  readonly runs30: number
  readonly visits30: number
  readonly credits30: number
  readonly score: number | null
  readonly risk: Risk | null
  readonly stage: Stage | null
}

export interface OrgWorkspace {
  readonly id: string
  readonly name: string
  readonly archivedAt: string | null
  readonly members: number
  readonly allocated: number | null
  readonly reserved: number | null
  readonly spent: number | null
  readonly credits30: number
}

export interface OrganizationView {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly kind: string
  readonly status: string
  readonly createdAt: string
  readonly owner: { readonly userId: string; readonly email: string | null; readonly fullName: string | null } | null
  readonly invited: number
  /** `seatsKnown`: without visits on all of the days it is at least so many. */
  readonly health: { readonly score: number; readonly seats: number; readonly seatsInUse: number; readonly seatsKnown: boolean; readonly membersAtRisk: number; readonly reasons: readonly HealthReason[] }
  readonly spend: { readonly last30: number; readonly before30: number }
  /** `left` to spend, of which `unallocated` was given to no workspace yet. */
  readonly credits: { readonly left: number; readonly unallocated: number; readonly purchased: number; readonly allocated: number } | null
  readonly members: readonly OrgMember[]
  readonly workspaces: readonly OrgWorkspace[]
}

export interface OrganizationLine {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly status: string
  readonly createdAt: string
  readonly seats: number
  readonly seatsInUse: number
  readonly seatsKnown: boolean
  readonly spent30: number
  readonly creditsLeft: number | null
}
