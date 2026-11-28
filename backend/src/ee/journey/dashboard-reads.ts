import { supabase } from "../../lib/supabase.js"
import { isMissingColumnError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { usageAmount, type UsageAmountRow } from "../../lib/usage-amount.js"
import { livePaymentIdOf } from "./payment-liveness.js"

/**
 * The reads behind the admin's per-user dashboard (routes/admin-user-*.ts),
 * all with the service-role client and all bounded: a page at a time, never
 * past a stated maximum, newest first so a cut keeps the recent rows. A table
 * or column that has not reached this database yet answers as empty — the page
 * then shows nothing there rather than failing.
 */

/** Rows per page: under PostgREST's `max_rows` (1000). */
const PAGE = 1000

export interface Bounded<Row> {
  readonly rows: readonly Row[]
  /** More rows existed than the maximum read. */
  readonly truncated: boolean
  /** The table (or a column) is not in this database yet. */
  readonly missing: boolean
}

interface ReadError {
  readonly code?: string | null
  readonly message: string
}

/** A PostgREST answer; its rows are typed by the caller, which names the columns. */
interface Answer {
  readonly data: unknown
  readonly error: ReadError | null
}

const EMPTY = { rows: [], truncated: false, missing: true } as const

/**
 * At most `max` rows of a totally ordered select, a page at a time; `page`
 * applies `.range(from, to)`. Stops on an empty page or at the maximum, and
 * reads one row past it only to say whether the list was cut.
 */
export async function readBounded<Row>(page: (from: number, to: number) => PromiseLike<Answer>, max: number): Promise<Bounded<Row>> {
  const rows: Row[] = []
  for (let from = 0; from <= max; ) {
    const size = Math.min(PAGE, max + 1 - from)
    const { data, error } = await page(from, from + size - 1)
    if (error) {
      if (isMissingTableError(error) || isMissingColumnError(error)) return EMPTY
      throw new Error(error.message)
    }
    const got = (data ?? []) as Row[]
    if (got.length === 0) break
    rows.push(...got)
    from += got.length
  }
  return { rows: rows.slice(0, max), truncated: rows.length > max, missing: false }
}

/** One row (or none); a missing table answers `null`. */
export async function readOptional<Row>(query: PromiseLike<Answer>): Promise<Row | null> {
  const { data, error } = await query
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return null
    throw new Error(error.message)
  }
  return (data as Row | null) ?? null
}

/** A `count: "exact", head: true` answer's count; a missing table answers 0. */
export async function readCount(query: PromiseLike<{ readonly count: number | null; readonly error: ReadError | null }>): Promise<number> {
  const { count, error } = await query
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return 0
    throw new Error(error.message)
  }
  return count ?? 0
}

export const MAX_JOBS = 5000
export const MAX_USAGE_LOGS = 10_000

export interface DashboardJobRow {
  readonly id: string
  readonly job_type: string | null
  readonly status: string | null
  readonly created_at: string
  readonly completed_at: string | null
  readonly provider_cost: number | string | null
  readonly parent_job_id: string | null
}

const JOB_COLUMNS = "id, job_type, status, created_at, completed_at, provider_cost, parent_job_id"

/** The account's jobs created in [from, to), newest first. */
export function readJobs(userId: string, range: { readonly from: string | null; readonly to?: string | null }, max = MAX_JOBS): Promise<Bounded<DashboardJobRow>> {
  return readBounded<DashboardJobRow>((a, b) => {
    // trash-read: an admin's account view counts every job the person ran and what it cost, deleted or not; only kind, status, time and cost are read
    let q = supabase.from("jobs").select(JOB_COLUMNS).eq("user_id", userId)
    if (range.from) q = q.gte("created_at", range.from)
    if (range.to) q = q.lt("created_at", range.to)
    return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(a, b)
  }, max)
}

interface UsageLogRow extends UsageAmountRow {
  readonly id: string
  readonly job_id: string | null
  readonly created_at: string
}

/**
 * What each job cost the person in credits: every usage log of the job (its
 * hold, then any add-on), each read through the one charge reader.
 */
export async function readChargesByJob(userId: string, range: { readonly from: string | null; readonly to?: string | null }): Promise<{ readonly charges: ReadonlyMap<string, number>; readonly truncated: boolean }> {
  const logs = await readBounded<UsageLogRow>((a, b) => {
    let q = supabase.from("usage_logs").select("id, job_id, created_at, status, credits_used, credits_charged").eq("user_id", userId)
    if (range.from) q = q.gte("created_at", range.from)
    if (range.to) q = q.lt("created_at", range.to)
    return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(a, b)
  }, MAX_USAGE_LOGS)
  return { charges: chargesByJob(logs.rows), truncated: logs.truncated }
}

/** Pure: the logs summed per job. */
export function chargesByJob(logs: readonly (UsageAmountRow & { readonly job_id: string | null })[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  for (const log of logs) {
    if (!log.job_id) continue
    out.set(log.job_id, (out.get(log.job_id) ?? 0) + (usageAmount(log) ?? 0))
  }
  return out
}

export interface LedgerRow {
  readonly id: string
  readonly created_at: string
  readonly amount: number | null
  readonly source: string | null
  readonly balance_after: number | null
  readonly job_id: string | null
}

/** The account's personal ledger rows in [from, to), newest first (an organization's rows never moved this balance). */
export function readLedger(userId: string, range: { readonly from: string | null; readonly to?: string | null }, max: number): Promise<Bounded<LedgerRow>> {
  return readBounded<LedgerRow>((a, b) => {
    let q = supabase
      .from("credit_transactions")
      .select("id, created_at, amount, source, balance_after, job_id")
      .eq("user_id", userId)
      .neq("credit_type", "org")
    if (range.from) q = q.gte("created_at", range.from)
    if (range.to) q = q.lt("created_at", range.to)
    return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(a, b)
  }, max)
}

export interface PaymentRow {
  readonly id: string
  readonly stripe_transaction_id: string | null
  /** `"subscription"`, `"topup"` or `"refund"` (migration 308). */
  readonly type: string | null
  readonly amount_usd: number | string | null
  readonly credits_granted: number | null
  readonly tier: string | null
  readonly status: string | null
  readonly created_at: string
  readonly receipt_url: string | null
}

const PAYMENT_COLUMNS = "id, stripe_transaction_id, type, amount_usd, credits_granted, tier, status, created_at, receipt_url"
export const MAX_PAYMENTS = 500

/**
 * The account's own payments and refunds, newest first. An organization's pack
 * claims ride the owner's user_id (migration 351) and are not this person's.
 */
export async function readPayments(userId: string): Promise<Bounded<PaymentRow>> {
  const personal = await readBounded<PaymentRow>(
    (a, b) => supabase.from("transactions").select(PAYMENT_COLUMNS).eq("user_id", userId).is("org_id", null).order("created_at", { ascending: false }).order("id", { ascending: false }).range(a, b),
    MAX_PAYMENTS,
  )
  if (!personal.missing) return personal
  // The org_id column has not reached this database yet: no org rows can exist.
  return readBounded<PaymentRow>(
    (a, b) => supabase.from("transactions").select(PAYMENT_COLUMNS).eq("user_id", userId).order("created_at", { ascending: false }).order("id", { ascending: false }).range(a, b),
    MAX_PAYMENTS,
  )
}

export interface PaidEventRow {
  readonly once_key: string | null
  readonly at: string
  readonly props: Readonly<Record<string, unknown>> | null
}

/** The account's recorded payments (journey step `paid`, live payments only; migration 795). */
export function readPaidEvents(userId: string): Promise<Bounded<PaidEventRow>> {
  return readBounded<PaidEventRow>(
    (a, b) => supabase.from("journey_events").select("once_key, at, props").eq("user_id", userId).eq("name", "paid").order("at", { ascending: false }).order("id", { ascending: false }).range(a, b),
    MAX_PAYMENTS,
  )
}

/**
 * When the journey started recording live payments: its first `paid` step
 * written for a Stripe payment (a backfilled step is keyed by a ledger row and
 * says nothing about Stripe). `null` before any. A visit is no such start: the
 * first visit may well come before the first live payment step.
 */
export async function readTrackingStart(): Promise<string | null> {
  const rows = await readBounded<PaidEventRow & { readonly id: number }>(
    (a, b) =>
      supabase
        .from("journey_events")
        .select("id, once_key, at, props")
        .eq("name", "paid")
        .like("once_key", "paid:%")
        .not("once_key", "like", "paid:ledger:%")
        .order("at", { ascending: true })
        .order("id", { ascending: true })
        .range(a, b),
    20,
  )
  return rows.rows.find((e) => livePaymentIdOf(e) !== null)?.at ?? null
}
