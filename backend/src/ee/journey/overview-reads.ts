import { supabase } from "../../lib/supabase.js"
import { readBounded, readCount, readOptional, type LedgerRow } from "./dashboard-reads.js"

/**
 * The reads behind `GET /v1/admin/users/:id/overview` that the other
 * dashboard routes do not share. Each is bounded, and each answers as empty
 * when its table or column has not reached this database yet.
 */

export const MAX_EARLY_ACTIVITY = 50
export const MAX_RECENT_VISITS = 1000
/** One page: a welcome grant is used up long before. */
export const MAX_FREE_CREDIT_LEDGER = 1000

export interface ConsentRow {
  readonly status: string | null
  readonly granted_at: string | null
  readonly declined_at: string | null
  readonly withdrawn_at: string | null
  readonly stopped_at: string | null
  readonly times_shown: number | null
  readonly last_shown_at: string | null
  readonly consent_version: number | null
  readonly source_app: string | null
  readonly loops_dirty: boolean | null
}

/** The marketing-email consent (migration 372); `null` when the person was never asked. */
export function readConsent(userId: string): Promise<ConsentRow | null> {
  return readOptional<ConsentRow>(
    supabase
      .from("user_consents")
      .select("status, granted_at, declined_at, withdrawn_at, stopped_at, times_shown, last_shown_at, consent_version, source_app, loops_dirty")
      .eq("user_id", userId)
      .eq("kind", "marketing_email")
      .maybeSingle(),
  )
}

export interface JobCounts {
  readonly total: number
  readonly failed: number
  readonly lastAt: string | null
}

/**
 * How many jobs the account ran and how many failed, since `from` or ever,
 * with when the last one started: `lastJobAt` (read once for the health
 * score), kept when it falls in the range.
 */
export async function readJobCounts(userId: string, from: string | null, lastJobAt: Promise<string | null>): Promise<JobCounts> {
  const scoped = (status: string | null) => {
    // trash-read: an admin's count of every job the person ran, deleted or not; nothing but the count is read
    let q = supabase.from("jobs").select("id", { count: "exact", head: true }).eq("user_id", userId)
    if (status) q = q.eq("status", status)
    if (from) q = q.gte("created_at", from)
    return q
  }
  const [total, failed, last] = await Promise.all([readCount(scoped(null)), readCount(scoped("failed")), lastJobAt])
  const inRange = last !== null && (from === null || Date.parse(last) >= Date.parse(from))
  return { total, failed, lastAt: inRange ? last : null }
}

/** The start times of the account's visits since `from`, newest first. */
export async function readVisitStarts(userId: string, from: string): Promise<readonly string[]> {
  const rows = await readBounded<{ id: string; started_at: string }>(
    (a, b) => supabase.from("visitor_sessions").select("id, started_at").eq("user_id", userId).gte("started_at", from).order("started_at", { ascending: false }).order("id", { ascending: false }).range(a, b),
    MAX_RECENT_VISITS,
  )
  return rows.rows.map((r) => r.started_at)
}

/** The account's earliest visits and recorded sign-ins since `since` (its sign-up), oldest first. */
export async function readEarlyActivity(userId: string, since: string | null): Promise<readonly string[]> {
  const [visits, logins] = await Promise.all([
    readBounded<{ id: string; started_at: string }>(
      (a, b) => {
        let q = supabase.from("visitor_sessions").select("id, started_at").eq("user_id", userId)
        if (since) q = q.gte("started_at", since)
        return q.order("started_at", { ascending: true }).order("id", { ascending: true }).range(a, b)
      },
      MAX_EARLY_ACTIVITY,
    ),
    readBounded<{ id: number; at: string }>(
      (a, b) => {
        let q = supabase.from("journey_events").select("id, at").eq("user_id", userId).eq("name", "login")
        if (since) q = q.gte("at", since)
        return q.order("at", { ascending: true }).order("id", { ascending: true }).range(a, b)
      },
      MAX_EARLY_ACTIVITY,
    ),
  ])
  return [...visits.rows.map((v) => v.started_at), ...logins.rows.map((l) => l.at)]
}

async function firstTime(query: PromiseLike<{ data: { created_at: string } | null; error: { code?: string | null; message: string } | null }>): Promise<string | null> {
  const row = await readOptional<{ created_at: string }>(query)
  return row?.created_at ?? null
}

export interface FirstSteps {
  readonly shareAt: string | null
  readonly workflowAt: string | null
  readonly templateWorkflowAt: string | null
  readonly invitationAt: string | null
}

/** When the account first shared a result, saved a workflow (from a template or not) and invited someone. */
export async function readFirstSteps(userId: string): Promise<FirstSteps> {
  const [shareAt, workflowAt, templateWorkflowAt, invitationAt] = await Promise.all([
    firstTime(supabase.from("share_links").select("created_at").eq("owner_id", userId).order("created_at", { ascending: true }).limit(1).maybeSingle()),
    firstTime(supabase.from("workflows").select("created_at").eq("user_id", userId).order("created_at", { ascending: true }).limit(1).maybeSingle()),
    firstTime(supabase.from("workflows").select("created_at").eq("user_id", userId).not("template_id", "is", null).order("created_at", { ascending: true }).limit(1).maybeSingle()),
    firstTime(supabase.from("invitations").select("created_at").eq("invited_by", userId).order("created_at", { ascending: true }).limit(1).maybeSingle()),
  ])
  return { shareAt, workflowAt, templateWorkflowAt, invitationAt }
}

export interface FreeCreditFacts {
  readonly grantAt: string | null
  readonly grant: number
  readonly ledgerAfter: readonly LedgerRow[]
}

const LEDGER_COLUMNS = "id, created_at, amount, source, balance_after, job_id"

/** The welcome grant and the account's run holds and refunds from it on, oldest first. */
export async function readFreeCreditFacts(userId: string): Promise<FreeCreditFacts> {
  const grant = await readOptional<LedgerRow>(
    supabase.from("credit_transactions").select(LEDGER_COLUMNS).eq("user_id", userId).eq("source", "signup_grant").order("created_at", { ascending: true }).limit(1).maybeSingle(),
  )
  if (!grant) return { grantAt: null, grant: 0, ledgerAfter: [] }
  const after = await readBounded<LedgerRow>(
    (a, b) =>
      supabase
        .from("credit_transactions")
        .select(LEDGER_COLUMNS)
        .eq("user_id", userId)
        .neq("credit_type", "org")
        .in("source", ["usage", "refund"])
        .gte("created_at", grant.created_at)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(a, b),
    MAX_FREE_CREDIT_LEDGER,
  )
  return { grantAt: grant.created_at, grant: grant.amount ?? 0, ledgerAfter: after.rows }
}

export interface ProfileCredits {
  readonly email: string | null
  readonly subscription_credits: number | null
  readonly topup_credits: number | null
}

export async function readProfileCredits(userId: string): Promise<ProfileCredits | null> {
  return readOptional<ProfileCredits>(supabase.from("profiles").select("email, subscription_credits, topup_credits").eq("id", userId).maybeSingle())
}

export interface PlanRow {
  readonly stripe_subscription_id: string | null
  readonly tier: string | null
  readonly status: string | null
  readonly created_at: string
  readonly current_period_start: string | null
  readonly current_period_end: string | null
}

/** The account's newest subscription, the live one first (an ended newer row does not hide it). */
export async function readSubscription(userId: string): Promise<PlanRow | null> {
  const rows = await readBounded<PlanRow & { id: string }>(
    (a, b) =>
      supabase
        .from("subscriptions")
        .select("id, stripe_subscription_id, tier, status, created_at, current_period_start, current_period_end")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(a, b),
    20,
  )
  return liveSubscriptionFirst(rows.rows)
}

const LIVE_STATUSES: ReadonlySet<string> = new Set(["active", "trialing", "past_due"])

export function liveSubscriptionFirst<Row extends { readonly status: string | null }>(rows: readonly Row[]): Row | null {
  return rows.find((r) => r.status !== null && LIVE_STATUSES.has(r.status)) ?? rows[0] ?? null
}
