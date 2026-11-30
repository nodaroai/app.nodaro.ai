import { monthlyAnchor } from "../../billing/monthly-credit-anchors.js"
import type { PaidLine, PlanChange, SubscriptionEnd } from "../models/revenue.js"
import type { PlanFacts } from "../models/health.js"
import type { MoneyEntry } from "../models/value.js"
import type { SourceRow } from "../paged-read.js"

/**
 * From the rows read of Stripe (migration 869) to what the models are given:
 * each movement of money with the account it is of, the paid lines of plans,
 * how subscriptions ended, and each account's plan as it stands. Pure.
 */

export interface BalanceRow {
  readonly id: string
  readonly reporting_category: string
  readonly amount_minor: number
  readonly fee_minor: number
  readonly net_minor: number
  readonly currency: string
  readonly source_id: string | null
  readonly created_at: string
}

export interface ChargeRow {
  readonly id: string
  readonly customer_id: string | null
}

export interface OfCharge {
  readonly id: string
  readonly charge_id: string | null
}

export interface CustomerLink {
  readonly stripe_customer_id: string
  readonly user_id: string | null
}

/** Whose each Stripe customer is: an account's; an organization's is its owner's. */
export function customerLinks(customers: readonly SourceRow[], organizations: readonly SourceRow[]): readonly CustomerLink[] {
  const idOf = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null)
  const ownerOf = new Map(organizations.map((o) => [String(o.id), idOf(o.owner_user_id)]))
  return customers.map((c) => ({ stripe_customer_id: String(c.stripe_customer_id), user_id: idOf(c.user_id) ?? ownerOf.get(String(c.org_id)) ?? null }))
}

/** Stripe's categories that are money moved, not earned: to the bank, between accounts, lent and paid back. */
const NOT_ACTIVITY = /^(payout|topup|transfer|advance|financing|anticipation|connect_collection|contribution|issuing)/

/** A movement of the balance that is revenue, or takes from it. Stripe's "balance change from activity" is the sum of these. */
export const isActivity = (category: string): boolean => !NOT_ACTIVITY.test(category)

export function kindOfCategory(category: string): MoneyEntry["kind"] {
  if (category === "charge") return "payment"
  if (category === "refund" || category === "refund_failure" || category === "partial_capture_reversal") return "refund"
  if (category === "dispute" || category === "dispute_reversal") return "dispute"
  return "other"
}

export interface MoneyRows {
  readonly balance: readonly BalanceRow[]
  readonly charges: readonly ChargeRow[]
  readonly refunds: readonly OfCharge[]
  readonly disputes: readonly OfCharge[]
  readonly customers: readonly CustomerLink[]
}

/** Every movement that counts, with the account it is of (null when the account is gone, or it is nobody's). */
export function moneyEntries(rows: MoneyRows): readonly MoneyEntry[] {
  const userOf = new Map(rows.customers.map((c) => [c.stripe_customer_id, c.user_id]))
  const customerOfCharge = new Map(rows.charges.map((c) => [c.id, c.customer_id]))
  const chargeOf = new Map([...rows.refunds, ...rows.disputes].map((r) => [r.id, r.charge_id]))
  const userOfSource = (source: string | null): string | null => {
    if (source === null) return null
    const charge = customerOfCharge.has(source) ? source : (chargeOf.get(source) ?? null)
    const customer = charge === null ? null : (customerOfCharge.get(charge) ?? null)
    return customer === null ? null : (userOf.get(customer) ?? null)
  }
  return rows.balance
    .filter((b) => isActivity(b.reporting_category))
    .map((b) => ({
      customerId: userOfSource(b.source_id),
      at: b.created_at,
      kind: kindOfCategory(b.reporting_category),
      currency: b.currency,
      grossMinor: b.amount_minor,
      feeMinor: b.fee_minor,
      netMinor: b.net_minor,
    }))
}

export interface InvoiceRow {
  readonly id: string
  readonly customer_id: string | null
  readonly subscription_id: string | null
  readonly status: string | null
  /** Stripe's word for why it was made: `subscription_create`, `subscription_cycle` (a renewal), `subscription_update`. */
  readonly billing_reason: string | null
  readonly attempted: boolean
  readonly amount_remaining_minor: number
  readonly created_at: string
}

export interface LineRow {
  readonly invoice_id: string
  readonly subscription_id: string | null
  readonly price_id: string | null
  readonly currency: string
  readonly amount_minor: number
  readonly discount_minor: number
  readonly proration: boolean
  readonly period_start: string | null
  readonly period_end: string | null
  readonly created_at: string
}

/** The lines that were paid and pay for a stretch of a subscription. */
export function paidLines(invoices: readonly InvoiceRow[], lines: readonly LineRow[]): readonly PaidLine[] {
  const paid = new Map(invoices.filter((i) => i.status === "paid").map((i) => [i.id, i]))
  return lines.flatMap((l): PaidLine[] => {
    const invoice = paid.get(l.invoice_id)
    const subscription = l.subscription_id ?? invoice?.subscription_id ?? null
    if (!invoice?.customer_id || subscription === null || l.period_start === null || l.period_end === null) return []
    if (!(Date.parse(l.period_end) > Date.parse(l.period_start))) return []
    return [{
      customer: invoice.customer_id,
      subscription,
      price: l.price_id,
      currency: l.currency,
      amountMinor: l.amount_minor - l.discount_minor,
      discountMinor: l.discount_minor,
      proration: l.proration,
      from: l.period_start,
      to: l.period_end,
      invoicedAt: l.created_at,
    }]
  })
}

/** Of each subscription, the line of a plan that was the last to begin, and of those that began together the one that goes furthest. What a code took all of is one too: whoever was on another plan before it left that. */
function paidLast(lines: readonly PaidLine[]): readonly PaidLine[] {
  const last = new Map<string, PaidLine>()
  for (const line of lines) {
    const was = last.get(line.subscription)
    const later = !was || Date.parse(line.from) > Date.parse(was.from) || (Date.parse(line.from) === Date.parse(was.from) && Date.parse(line.to) > Date.parse(was.to))
    if (line.amountMinor + line.discountMinor > 0 && later) last.set(line.subscription, line)
  }
  return [...last.values()]
}

/** Until when each account has paid for a plan, as a day: the latest end of what its plans were paid for last, or the day the plan ended before it. */
export function paidUntil(lines: readonly PaidLine[], ends: readonly SubscriptionEnd[], customers: readonly CustomerLink[]): ReadonlyMap<string, string> {
  const userOf = new Map(customers.map((c) => [c.stripe_customer_id, c.user_id]))
  const endOf = new Map(ends.map((e) => [e.subscription, e.endedAt]))
  const out = new Map<string, string>()
  for (const line of paidLast(lines)) {
    const user = userOf.get(line.customer)
    if (!user) continue
    const ended = endOf.get(line.subscription) ?? null
    // Of what a code took all of nothing was paid: what was paid for ends where it begins.
    const paidTo = line.amountMinor > 0 ? line.to : line.from
    const until = (ended !== null && Date.parse(ended) < Date.parse(paidTo) ? ended : paidTo).slice(0, 10)
    if (until > (out.get(user) ?? "")) out.set(user, until)
  }
  return out
}

export interface EventRow {
  readonly type: string
  readonly subscription_id: string | null
  readonly price_id: string | null
  readonly monthly_minor: number | null
  readonly previous_price_id: string | null
  readonly created_at: string
}

/** Stripe's event of a subscription that was changed. */
export const PLAN_CHANGED = "customer.subscription.updated"

/** The changes of plan in Stripe's own log. */
export function planChanges(events: readonly EventRow[]): readonly PlanChange[] {
  return events.flatMap((e): PlanChange[] => {
    if (e.type !== PLAN_CHANGED || e.subscription_id === null || e.monthly_minor === null) return []
    if (e.previous_price_id === null || e.previous_price_id === e.price_id) return []
    return [{ subscription: e.subscription_id, at: e.created_at, monthlyMinor: e.monthly_minor }]
  })
}

export interface SubscriptionState {
  readonly id: string
  readonly customer_id: string | null
  readonly status: string
  readonly price_id: string | null
  readonly monthly_minor: number | null
  readonly currency: string | null
  /** Stripe's word: `month`, `year`. */
  readonly interval: string | null
  readonly current_period_start: string | null
  readonly current_period_end: string | null
  readonly cancel_at_period_end: boolean
  readonly cancel_at: string | null
  readonly ended_at: string | null
  readonly cancel_reason: string | null
  readonly collection_paused: boolean
}

/** Stripe's words for a plan whose renewal did not go through. */
const UNPAID: ReadonlySet<string> = new Set(["past_due", "unpaid"])
/** Stripe's words for a plan whose first payment has not gone through, or never did: there is no plan. */
const NEVER_BEGAN: ReadonlySet<string> = new Set(["incomplete", "incomplete_expired"])
/** Stripe's words for a plan that is running. */
const RUNNING: ReadonlySet<string> = new Set(["active", "trialing", "past_due"])

export function subscriptionEnds(states: readonly SubscriptionState[]): readonly SubscriptionEnd[] {
  return states.map((s) => ({
    subscription: s.id,
    endedAt: s.ended_at,
    paymentFailed: s.cancel_reason === "payment_failed" || UNPAID.has(s.status),
    active: s.status === "active",
    paused: s.collection_paused,
    price: s.price_id,
    monthlyMinor: s.monthly_minor,
  }))
}

/** What the plans running now bring in a month, as Stripe itself has them: what the paid lines are checked against. */
export function liveMonthlyMinor(states: readonly SubscriptionState[], currency: string): number {
  return states
    .filter((s) => s.status === "active" && !s.collection_paused && s.currency === currency)
    .reduce((sum, s) => sum + (s.monthly_minor ?? 0), 0)
}

const DAY_MS = 86_400_000
/** A failed payment counts against a plan for this long. */
const FAILED_FOR_DAYS = 30

export interface PlanInput {
  readonly states: readonly SubscriptionState[]
  readonly invoices: readonly InvoiceRow[]
  readonly lines: readonly PaidLine[]
  readonly customers: readonly CustomerLink[]
  /** Of each account: the credits its plan gives, and what is left of them. */
  readonly credits: ReadonlyMap<string, { readonly allotment: number; readonly left: number }>
  readonly now: number
}

function usedShare(credits: { allotment: number; left: number } | undefined): number | null {
  if (!credits || !(credits.allotment > 0)) return null
  return Math.max(0, Math.min(1, 1 - credits.left / credits.allotment))
}

/** A plan has at most this many monthly turns in a period. */
const MAX_TURNS = 120

/** The day the plan's credits are given next: a yearly plan's come every month of its year (billing/monthly-credit-anchors.ts). */
function creditsRenewOn(s: SubscriptionState, now: number): string | null {
  if (s.current_period_end === null) return null
  const end = s.current_period_end.slice(0, 10)
  if (s.interval !== "year" || s.current_period_start === null) return end
  const start = new Date(s.current_period_start)
  for (let k = 1; k <= MAX_TURNS; k++) {
    const turn = monthlyAnchor(start, k)
    if (turn.getTime() > now) return turn.toISOString().slice(0, 10) < end ? turn.toISOString().slice(0, 10) : end
  }
  return end
}

/** A renewal: what is not paid of it ends the plan. An unpaid change of plan does not. */
const RENEWAL = "subscription_cycle"

/**
 * The subscriptions that cost nothing now: a code took all of it off. Asked of
 * what was paid for the time that is now, and not of an invoice's total, which is
 * less than nothing when a bigger plan's rest is given back on it.
 */
function costNothing(lines: readonly PaidLine[], now: number): ReadonlySet<string> {
  const paid = new Map<string, number>()
  for (const l of lines) {
    if (Date.parse(l.from) <= now && now < Date.parse(l.to)) paid.set(l.subscription, (paid.get(l.subscription) ?? 0) + l.amountMinor)
  }
  return new Set([...paid].filter(([, minor]) => minor <= 0).map(([id]) => id))
}

/** Of an account's plans, the one to speak of: the one it pays, then one that runs; of two alike, the one that goes on, and then the one that lasts longer. */
interface Standing {
  readonly rank: number
  readonly goesOn: boolean
  readonly until: string
}

function standingOf(s: SubscriptionState, paid: boolean, endsOn: string | null): Standing {
  return { rank: paid ? 2 : RUNNING.has(s.status) ? 1 : 0, goesOn: endsOn === null, until: s.current_period_end ?? "" }
}

function speaksBefore(a: Standing, b: Standing): boolean {
  if (a.rank !== b.rank) return a.rank > b.rank
  return a.goesOn !== b.goesOn ? a.goesOn : a.until > b.until
}

/** Each account with a plan, as it stands. An account with two plans has the one it pays. */
export function planFacts(input: PlanInput): ReadonlyMap<string, PlanFacts> {
  const userOf = new Map(input.customers.map((c) => [c.stripe_customer_id, c.user_id]))
  const since = input.now - FAILED_FOR_DAYS * DAY_MS
  // By the plan and not by who pays it: a plan that ended unpaid says nothing of the one bought after it.
  const failing = new Set(
    input.invoices
      .filter((i) => i.status === "open" && i.billing_reason === RENEWAL && i.attempted && i.amount_remaining_minor > 0 && Date.parse(i.created_at) >= since)
      .map((i) => i.subscription_id),
  )
  const free = costNothing(input.lines, input.now)
  const best = new Map<string, { readonly standing: Standing; readonly facts: PlanFacts }>()
  for (const s of input.states) {
    const user = s.customer_id === null ? null : (userOf.get(s.customer_id) ?? null)
    if (user === null || s.ended_at !== null || s.status === "canceled" || NEVER_BEGAN.has(s.status)) continue
    const endsOn = s.cancel_at ?? (s.cancel_at_period_end ? s.current_period_end : null)
    const paid = s.status === "active" && !s.collection_paused && !free.has(s.id)
    const standing = standingOf(s, paid, endsOn)
    const was = best.get(user)
    if (was && !speaksBefore(standing, was.standing)) continue
    best.set(user, {
      standing,
      facts: {
        paid,
        renewsOn: endsOn === null ? (s.current_period_end?.slice(0, 10) ?? null) : null,
        creditsRenewOn: endsOn === null ? creditsRenewOn(s, input.now) : null,
        endsOn: endsOn?.slice(0, 10) ?? null,
        paymentFailed: UNPAID.has(s.status) || failing.has(s.id),
        usedShare: usedShare(input.credits.get(user)),
      },
    })
  }
  return new Map([...best].map(([user, { facts }]) => [user, facts]))
}
