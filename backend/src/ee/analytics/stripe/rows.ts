import type Stripe from "stripe"

/**
 * From Stripe's objects to the rows kept of them (migration 869): amounts in
 * the currency's smallest unit, states, times, ids and reason codes. Each
 * function reads the properties it names and no others, so a name, an email,
 * an address, a card, a description or a comment never becomes a row. Pure.
 */

/** A state or a reason as Stripe's code: a word, never a sentence. */
const CODE = /^[a-z0-9_]{1,80}$/
const ID = /^[A-Za-z0-9_]{1,255}$/
const CURRENCY = /^[a-z]{3}$/

export const codeOf = (value: unknown): string | null => (typeof value === "string" && CODE.test(value) ? value : null)

/** The id of a reference, whether Stripe sent the id or the object. */
export function idOf(value: unknown): string | null {
  const id = typeof value === "string" ? value : (value as { id?: unknown } | null | undefined)?.id
  return typeof id === "string" && ID.test(id) ? id : null
}

export const timeOf = (seconds: unknown): string | null =>
  typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null

const currencyOf = (value: unknown): string | null => (typeof value === "string" && CURRENCY.test(value.toLowerCase()) ? value.toLowerCase() : null)
const minor = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0)
const minorOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null)

/** Every row has its id and its time; one without is not a row. */
function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`[stripe pull] an object without ${what}`)
  return value
}

export type StripeRow = Readonly<Record<string, string | number | boolean | null>>

export function balanceEntryRow(e: Stripe.BalanceTransaction): StripeRow {
  return {
    id: required(idOf(e.id), "an id"),
    type: required(codeOf(e.type), "a type"),
    reporting_category: required(codeOf(e.reporting_category), "a category"),
    status: codeOf(e.status),
    amount_minor: minor(e.amount),
    fee_minor: minor(e.fee),
    net_minor: minor(e.net),
    currency: required(currencyOf(e.currency), "a currency"),
    source_id: idOf(e.source),
    created_at: required(timeOf(e.created), "a time"),
    available_at: timeOf(e.available_on),
  }
}

export function chargeRow(c: Stripe.Charge): StripeRow {
  return {
    id: required(idOf(c.id), "an id"),
    customer_id: idOf(c.customer),
    payment_intent_id: idOf(c.payment_intent),
    status: required(codeOf(c.status), "a status"),
    paid: c.paid === true,
    disputed: c.disputed === true,
    amount_minor: minor(c.amount),
    refunded_minor: minor(c.amount_refunded),
    currency: required(currencyOf(c.currency), "a currency"),
    failure_code: codeOf(c.failure_code),
    decline_code: codeOf(c.outcome?.reason),
    created_at: required(timeOf(c.created), "a time"),
  }
}

export function refundRow(r: Stripe.Refund): StripeRow {
  return {
    id: required(idOf(r.id), "an id"),
    charge_id: idOf(r.charge),
    payment_intent_id: idOf(r.payment_intent),
    status: codeOf(r.status),
    amount_minor: minor(r.amount),
    currency: required(currencyOf(r.currency), "a currency"),
    reason: codeOf(r.reason),
    failure_reason: codeOf(r.failure_reason),
    created_at: required(timeOf(r.created), "a time"),
  }
}

export function disputeRow(d: Stripe.Dispute): StripeRow {
  return {
    id: required(idOf(d.id), "an id"),
    charge_id: idOf(d.charge),
    payment_intent_id: idOf(d.payment_intent),
    status: required(codeOf(d.status), "a status"),
    amount_minor: minor(d.amount),
    currency: required(currencyOf(d.currency), "a currency"),
    reason: codeOf(d.reason),
    created_at: required(timeOf(d.created), "a time"),
  }
}

/** The payment that paid an invoice, else the first one tried. */
function invoicePayment(i: Stripe.Invoice): string | null {
  const payments = i.payments?.data ?? []
  const payment = payments.find((p) => p.status === "paid") ?? payments[0]
  return idOf(payment?.payment?.payment_intent)
}

export function invoiceRow(i: Stripe.Invoice): StripeRow {
  return {
    id: required(idOf(i.id), "an id"),
    customer_id: idOf(i.customer),
    subscription_id: idOf(i.parent?.subscription_details?.subscription),
    payment_intent_id: invoicePayment(i),
    status: codeOf(i.status),
    billing_reason: codeOf(i.billing_reason),
    amount_due_minor: minor(i.amount_due),
    amount_paid_minor: minor(i.amount_paid),
    amount_remaining_minor: minor(i.amount_remaining),
    total_minor: minor(i.total),
    currency: required(currencyOf(i.currency), "a currency"),
    attempt_count: minor(i.attempt_count),
    attempted: i.attempted === true,
    next_attempt_at: timeOf(i.next_payment_attempt),
    paid_at: timeOf(i.status_transitions?.paid_at),
    created_at: required(timeOf(i.created), "a time"),
  }
}

export function invoiceLineRow(invoice: Stripe.Invoice, line: Stripe.InvoiceLineItem): StripeRow {
  const item = line.parent?.subscription_item_details
  const other = line.parent?.invoice_item_details
  return {
    id: required(idOf(line.id), "an id"),
    invoice_id: required(idOf(invoice.id), "an invoice"),
    subscription_id: idOf(item?.subscription) ?? idOf(line.subscription) ?? idOf(other?.subscription),
    price_id: idOf(line.pricing?.price_details?.price),
    amount_minor: minor(line.amount),
    discount_minor: (line.discount_amounts ?? []).reduce((sum, d) => sum + minor(d.amount), 0),
    currency: required(currencyOf(line.currency), "a currency"),
    quantity: minorOrNull(line.quantity),
    proration: item?.proration === true || other?.proration === true,
    period_start: timeOf(line.period?.start),
    period_end: timeOf(line.period?.end),
    created_at: required(timeOf(invoice.created), "a time"),
  }
}

const MONTHS_PER: Readonly<Record<string, number>> = { month: 1, year: 12 }
/** Weeks and days are turned into an average month (365.25 days over twelve). */
const DAYS_PER: Readonly<Record<string, number>> = { day: 1, week: 7 }
const DAYS_PER_MONTH = 365.25 / 12

/** What a price brings in a month, in the currency's smallest unit; null when it does not recur. */
export function monthlyMinor(unitMinor: number | null, quantity: number, interval: string | null, intervalCount: number): number | null {
  if (unitMinor === null || interval === null || !(intervalCount > 0)) return null
  const months = MONTHS_PER[interval]
  const days = DAYS_PER[interval]
  const per = months !== undefined ? months * intervalCount : days !== undefined ? (days * intervalCount) / DAYS_PER_MONTH : null
  return per === null ? null : Math.round((unitMinor * quantity) / per)
}

function itemMonthly(item: Stripe.SubscriptionItem): number | null {
  const recurring = item.price?.recurring
  return monthlyMinor(minorOrNull(item.price?.unit_amount), item.quantity ?? 1, recurring?.interval ?? null, recurring?.interval_count ?? 0)
}

/** What a subscription's items bring in a month; null when nothing of it recurs. */
function itemsMonthly(items: readonly Stripe.SubscriptionItem[]): number | null {
  const monthly = items.map(itemMonthly).filter((m): m is number => m !== null)
  return monthly.length > 0 ? monthly.reduce((sum, m) => sum + m, 0) : null
}

export function subscriptionRow(s: Stripe.Subscription): StripeRow {
  const items = s.items?.data ?? []
  const first = items[0]
  return {
    id: required(idOf(s.id), "an id"),
    customer_id: idOf(s.customer),
    status: required(codeOf(s.status), "a status"),
    price_id: idOf(first?.price?.id),
    monthly_minor: itemsMonthly(items),
    currency: currencyOf(s.currency),
    interval: codeOf(first?.price?.recurring?.interval),
    interval_count: minorOrNull(first?.price?.recurring?.interval_count),
    quantity: minorOrNull(first?.quantity),
    current_period_start: timeOf(first?.current_period_start),
    current_period_end: timeOf(first?.current_period_end),
    cancel_at_period_end: s.cancel_at_period_end === true,
    cancel_at: timeOf(s.cancel_at),
    canceled_at: timeOf(s.canceled_at),
    ended_at: timeOf(s.ended_at),
    trial_end: timeOf(s.trial_end),
    collection_paused: s.pause_collection !== null && s.pause_collection !== undefined,
    cancel_reason: codeOf(s.cancellation_details?.reason),
    cancel_feedback: codeOf(s.cancellation_details?.feedback),
    created_at: required(timeOf(s.created), "a time"),
  }
}

/** The properties read of whatever an event is about. */
interface EventObject {
  readonly id?: unknown
  readonly object?: unknown
  readonly customer?: unknown
  readonly subscription?: unknown
  readonly parent?: { readonly subscription_details?: { readonly subscription?: unknown } | null } | null
  readonly amount?: unknown
  readonly amount_due?: unknown
  readonly amount_paid?: unknown
  readonly currency?: unknown
  readonly status?: unknown
  readonly reason?: unknown
  readonly failure_code?: unknown
  readonly cancellation_details?: { readonly reason?: unknown; readonly feedback?: unknown } | null
  readonly items?: SubscriptionItems | null
}

interface SubscriptionItems {
  readonly data?: readonly Stripe.SubscriptionItem[]
}

function eventAmount(type: string, o: EventObject): number | null {
  if (type === "invoice.paid" || type === "invoice.payment_succeeded") return minorOrNull(o.amount_paid)
  return minorOrNull(o.amount) ?? minorOrNull(o.amount_due)
}

export function eventRow(e: Stripe.Event): StripeRow {
  const o = e.data.object as unknown as EventObject
  const before = (e.data.previous_attributes ?? {}) as { readonly status?: unknown; readonly items?: SubscriptionItems | null }
  const kind = codeOf(o.object)
  const items = kind === "subscription" ? (o.items?.data ?? []) : []
  return {
    id: required(idOf(e.id), "an id"),
    type: required(typeof e.type === "string" && /^[a-z0-9_.]{1,80}$/.test(e.type) ? e.type : null, "a type"),
    object_kind: kind,
    object_id: idOf(o.id),
    customer_id: kind === "customer" ? idOf(o.id) : idOf(o.customer),
    subscription_id: kind === "subscription" ? idOf(o.id) : (idOf(o.subscription) ?? idOf(o.parent?.subscription_details?.subscription)),
    amount_minor: eventAmount(e.type, o),
    currency: currencyOf(o.currency),
    status: codeOf(o.status),
    previous_status: codeOf(before.status),
    reason: codeOf(o.failure_code) ?? codeOf(o.cancellation_details?.reason) ?? codeOf(o.reason),
    price_id: idOf(items[0]?.price?.id),
    monthly_minor: itemsMonthly(items),
    previous_price_id: kind === "subscription" ? idOf(before.items?.data?.[0]?.price?.id) : null,
    created_at: required(timeOf(e.created), "a time"),
  }
}
