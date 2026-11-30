import { MEDIA_KINDS, mediaKindFor, type MediaKind } from "../../lib/job-media-kind.js"
import { kindOfSource, SOURCES_OF_KIND } from "../../lib/credit-history.js"
import type { DashboardJobRow, LedgerRow, PaymentRow } from "./dashboard-reads.js"
import { countsAsRevenue, livenessOf, type LiveSet } from "./payment-liveness.js"

/**
 * What one account brought in and what it cost, for the admin's per-user
 * dashboard (Cloud only). Pure: the stored rows in, the numbers out — US
 * dollars as plain numbers, credits as integers, nothing formatted.
 *
 * - revenue: the account's payments in the period that count as real money
 *   (payment-liveness.ts: every payment not positively known to be a test
 *   one; the part not proven live is `revenueUnverified`); refunds are the
 *   money given back (`transactions.type = 'refund'`), counted unless known
 *   to be test, since a refund has no payment step to check it by;
 * - fees: what Stripe took, as it says itself (read once a night,
 *   ee/analytics/person-money.ts); `null` until it was read. The profit leaves
 *   them out either way (`profitExcludesFees`), so the reader takes them off;
 * - cost: what the account's jobs cost the platform (`jobs.provider_cost`),
 *   split by how the job ended: succeeded, failed (failed or cancelled), still
 *   open;
 * - free-credit cost: the cost of the jobs run before the account's first
 *   payment, when only free credits could have paid for them (a later run on
 *   leftover free credits is not told apart: the ledger does not record which
 *   pool's credits a run used up). For an account that has not paid, that is
 *   every job, and `freeCreditCostBasis` says `not-paid-yet`;
 * - credits: received in the period by origin (plan, top-ups, free grant,
 *   other: an admin's adjustment, app earnings) against credits used (each
 *   job's charge, lib/usage-amount.ts);
 * - per medium: jobs (steps of another job excluded), credits, cost;
 * - trend: the last six calendar months (UTC), revenue against cost.
 */

export const PROFIT_PERIODS = ["this-month", "last-month", "all"] as const
export type ProfitPeriod = (typeof PROFIT_PERIODS)[number]

export const TREND_MONTHS = 6

const PLAN_SOURCES: ReadonlySet<string> = new Set(["subscription_created", "subscription_renewal", "subscription", "renewal"])
const GRANT_SOURCES: ReadonlySet<string> = new Set(SOURCES_OF_KIND.grant)

export interface PeriodRange {
  /** ISO-8601, inclusive; `null` for all time. */
  readonly from: string | null
  /** ISO-8601, exclusive. */
  readonly to: string
}

const monthStart = (year: number, month: number): number => Date.UTC(year, month, 1)

export function periodRange(period: ProfitPeriod, now: number): PeriodRange {
  const d = new Date(now)
  const thisMonth = monthStart(d.getUTCFullYear(), d.getUTCMonth())
  if (period === "this-month") return { from: new Date(thisMonth).toISOString(), to: new Date(now).toISOString() }
  if (period === "last-month") {
    return { from: new Date(monthStart(d.getUTCFullYear(), d.getUTCMonth() - 1)).toISOString(), to: new Date(thisMonth).toISOString() }
  }
  return { from: null, to: new Date(now).toISOString() }
}

/** The first of the oldest trend month. */
export function trendStart(now: number): string {
  const d = new Date(now)
  return new Date(monthStart(d.getUTCFullYear(), d.getUTCMonth() - (TREND_MONTHS - 1))).toISOString()
}

/** The earlier of two starts; `null` (all time) wins. */
export function earliest(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return null
  return Date.parse(a) <= Date.parse(b) ? a : b
}

const round = (n: number): number => Math.round(n * 10_000) / 10_000
const num = (v: number | string | null | undefined): number => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}
const inRange = (iso: string, r: PeriodRange): boolean => {
  const t = Date.parse(iso)
  return Number.isFinite(t) && (r.from === null || t >= Date.parse(r.from)) && t < Date.parse(r.to)
}

export type JobOutcome = "succeeded" | "failed" | "open"

export function outcomeOf(status: string | null): JobOutcome {
  if (status === "completed") return "succeeded"
  if (status === "failed" || status === "cancelled") return "failed"
  return "open"
}

export interface MoneyIn {
  readonly revenue: number
  /** The part of `revenue` not proven live (no live payment step, no Stripe livemode), still counted. */
  readonly revenueUnverified: number
  readonly refunds: number
  /** Stored payments recognised as Stripe test mode and left out. */
  readonly testPaymentsExcluded: number
}

export function moneyIn(payments: readonly PaymentRow[], live: LiveSet, range: PeriodRange): MoneyIn {
  let revenue = 0
  let unverified = 0
  let refunds = 0
  let test = 0
  for (const p of payments) {
    if (!inRange(p.created_at, range)) continue
    const liveness = livenessOf(p, live)
    if (!countsAsRevenue(liveness)) {
      test += 1
      continue
    }
    const amount = Math.abs(num(p.amount_usd))
    if (p.type === "refund") refunds += amount
    else {
      revenue += amount
      if (liveness === "unverified") unverified += amount
    }
  }
  return { revenue: round(revenue), revenueUnverified: round(unverified), refunds: round(refunds), testPaymentsExcluded: test }
}

/** When the account first paid real money; `null` when it never did. */
export function firstPaymentAt(payments: readonly PaymentRow[], live: LiveSet): string | null {
  const times = payments
    .filter((p) => p.type !== "refund" && countsAsRevenue(livenessOf(p, live)) && num(p.amount_usd) > 0)
    .map((p) => Date.parse(p.created_at))
    .filter(Number.isFinite)
  return times.length > 0 ? new Date(Math.min(...times)).toISOString() : null
}

export interface CostSplit {
  readonly succeeded: number
  readonly failed: number
  readonly open: number
  readonly total: number
}

export function costOf(jobs: readonly DashboardJobRow[]): CostSplit {
  const sums = { succeeded: 0, failed: 0, open: 0 }
  for (const job of jobs) sums[outcomeOf(job.status)] += num(job.provider_cost)
  return { succeeded: round(sums.succeeded), failed: round(sums.failed), open: round(sums.open), total: round(sums.succeeded + sums.failed + sums.open) }
}

export function freeCreditCost(jobs: readonly DashboardJobRow[], firstPaid: string | null): number {
  const before = firstPaid === null ? Number.POSITIVE_INFINITY : Date.parse(firstPaid)
  return round(jobs.filter((j) => Date.parse(j.created_at) < before).reduce((sum, j) => sum + num(j.provider_cost), 0))
}

export interface CreditsReceived {
  readonly plan: number
  readonly topUps: number
  readonly freeGrant: number
  readonly other: number
}

/** Credits that came in, by origin. A run's refund returns credits it used, so it is not income. */
export function creditsReceived(ledger: readonly LedgerRow[]): CreditsReceived {
  const sums = { plan: 0, topUps: 0, freeGrant: 0, other: 0 }
  for (const row of ledger) {
    const amount = row.amount ?? 0
    if (amount <= 0) continue
    const source = row.source ?? ""
    const kind = kindOfSource(source)
    if (kind === "refund") continue
    if (PLAN_SOURCES.has(source)) sums.plan += amount
    else if (kind === "purchase") sums.topUps += amount
    else if (GRANT_SOURCES.has(source)) sums.freeGrant += amount
    else sums.other += amount
  }
  return sums
}

export interface KindRow {
  readonly kind: MediaKind
  readonly count: number
  readonly credits: number
  readonly cost: number
}

export function byKind(jobs: readonly DashboardJobRow[], charges: ReadonlyMap<string, number>): KindRow[] {
  return MEDIA_KINDS.map((kind) => {
    const mine = jobs.filter((j) => mediaKindFor(j.job_type) === kind)
    return {
      kind,
      count: mine.filter((j) => !j.parent_job_id).length,
      credits: mine.reduce((sum, j) => sum + (charges.get(j.id) ?? 0), 0),
      cost: round(mine.reduce((sum, j) => sum + num(j.provider_cost), 0)),
    }
  })
}

export interface TrendMonth {
  /** `YYYY-MM`, UTC. */
  readonly month: string
  readonly revenue: number
  readonly refunds: number
  readonly cost: number
}

export function trendOf(payments: readonly PaymentRow[], jobs: readonly DashboardJobRow[], live: LiveSet, now: number): TrendMonth[] {
  const d = new Date(now)
  return Array.from({ length: TREND_MONTHS }, (_, i) => {
    const offset = TREND_MONTHS - 1 - i
    const from = monthStart(d.getUTCFullYear(), d.getUTCMonth() - offset)
    const to = monthStart(d.getUTCFullYear(), d.getUTCMonth() - offset + 1)
    const range = { from: new Date(from).toISOString(), to: new Date(Math.min(to, now + 1)).toISOString() }
    const money = moneyIn(payments, live, range)
    return {
      month: range.from.slice(0, 7),
      revenue: money.revenue,
      refunds: money.refunds,
      cost: costOf(jobs.filter((j) => inRange(j.created_at, range))).total,
    }
  })
}

export interface ProfitInput {
  readonly period: ProfitPeriod
  readonly now: number
  readonly payments: readonly PaymentRow[]
  readonly live: LiveSet
  /** The account's jobs from the earlier of the period's and the trend's start. */
  readonly jobs: readonly DashboardJobRow[]
  readonly charges: ReadonlyMap<string, number>
  /** Ledger rows of the period. */
  readonly ledger: readonly LedgerRow[]
  readonly truncated: boolean
  /** What Stripe took in the period, and when it was read; null until it was. */
  readonly fees?: { readonly amount: number; readonly until: string } | null
  /** Whether what the app recorded is what Stripe has. */
  readonly provider?: ProviderMatchView | null
}

export interface ProviderMatchView {
  readonly until: string
  readonly recorded: number
  readonly provider: number
  readonly matches: boolean
}

export function buildProfitView(input: ProfitInput) {
  const range = periodRange(input.period, input.now)
  const jobs = input.jobs.filter((j) => inRange(j.created_at, range))
  const money = moneyIn(input.payments, input.live, range)
  const cost = costOf(jobs)
  const netRevenue = round(money.revenue - money.refunds)
  const firstPaid = firstPaymentAt(input.payments, input.live)
  const used = jobs.reduce((sum, j) => sum + (input.charges.get(j.id) ?? 0), 0)
  return {
    unavailable: false as const,
    period: input.period,
    from: range.from,
    to: range.to,
    currency: "USD" as const,
    ...money,
    fees: input.fees?.amount ?? null,
    feesNote: input.fees ? `As Stripe had them on ${input.fees.until.slice(0, 10)}; a later payment's fee is added the night after it.` : "Payment fees are read from Stripe once a night; they are not here yet.",
    provider: input.provider ?? null,
    netRevenue,
    cost,
    freeCreditCost: freeCreditCost(jobs, firstPaid),
    freeCreditCostBasis: firstPaid === null ? ("not-paid-yet" as const) : ("jobs-before-first-payment" as const),
    profit: round(netRevenue - cost.total),
    profitExcludesFees: true as const,
    credits: { received: creditsReceived(input.ledger.filter((r) => inRange(r.created_at, range))), used },
    byKind: byKind(jobs, input.charges),
    trend: trendOf(input.payments, input.jobs, input.live, input.now),
    truncated: input.truncated,
  }
}

export type ProfitView = ReturnType<typeof buildProfitView>
