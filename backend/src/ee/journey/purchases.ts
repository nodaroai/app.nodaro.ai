import type { PaymentRow } from "./dashboard-reads.js"
import { livenessOf, stripeDashboardUrl, stripeLinkFor, unverifiedWhy, type LiveSet, type Liveness, type UnverifiedWhy } from "./payment-liveness.js"

/**
 * An account's purchases as the admin's per-user dashboard lists them. Pure:
 * the stored payments (`transactions`), what the journey recorded about each
 * (live or not; auto-recharge), and the Stripe invoices when they could be
 * read, in; the list and its Stripe links out.
 *
 * Kind: a plan payment (`type = 'subscription'`: a first payment, a renewal or
 * a plan change), a credit purchase (`topup`: a pack or a load), an
 * auto-recharge (a `topup` the journey recorded with category
 * `auto_recharge` — the stored row itself does not say; an auto-recharge from
 * before the journey reads as a credit purchase), or the refund of one.
 *
 * Live or test (payment-liveness.ts): an invoice read from Stripe says so
 * itself. A refund is keyed by its refund or dispute id, which has no payment
 * step and no dashboard page: it is test only when every payment of the
 * account is known to be test, and it links to the customer.
 */

export type PurchaseKind = "plan" | "credits" | "auto-recharge" | "refund"

export interface InvoiceFacts {
  readonly id: string
  readonly number: string | null
  readonly status: string | null
  readonly hostedUrl: string | null
  readonly pdfUrl: string | null
  readonly description: string | null
  readonly livemode: boolean | null
}

export interface PurchaseView {
  readonly id: string
  /** ISO-8601. */
  readonly at: string
  readonly kind: PurchaseKind
  readonly description: string
  /** What the person paid (negative on a refund), in `currency`'s major unit. */
  readonly amount: number
  readonly currency: string
  /** Credits the payment granted (negative on a refund); `null` when not stored. */
  readonly credits: number | null
  /** `"paid"`, `"refunded"`, or the stored status. */
  readonly status: string
  readonly liveness: Liveness
  /** Why it is `unverified`; `null` otherwise. */
  readonly unverifiedWhy: UnverifiedWhy | null
  readonly stripeId: string | null
  /** The hosted invoice (a plan payment) or receipt (a credit purchase). */
  readonly documentUrl: string | null
  /** The invoice PDF, on a plan payment whose invoice was read. */
  readonly pdfUrl: string | null
  /** That exact object in the Stripe dashboard, else the customer. */
  readonly stripeUrl: string | null
}

export interface SubscriptionRow {
  readonly stripe_subscription_id: string | null
  readonly tier: string | null
  readonly status: string | null
  readonly created_at: string
  readonly current_period_start: string | null
  readonly current_period_end: string | null
}

export interface PurchasesView {
  readonly unavailable: boolean
  readonly purchases: readonly PurchaseView[]
  readonly customer: { readonly id: string; readonly stripeUrl: string | null } | null
  readonly subscription: {
    readonly id: string | null
    readonly tier: string | null
    readonly status: string | null
    /** When the current plan was bought: its subscription's start. */
    readonly boughtAt: string
    readonly renewsAt: string | null
    readonly stripeUrl: string | null
  } | null
  /** Stripe could not be read: invoice links are missing, the rest stands. */
  readonly invoicesUnavailable: boolean
  readonly truncated: boolean
}

const money = (v: number | string | null): number => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

export function kindOfPayment(row: Pick<PaymentRow, "type" | "stripe_transaction_id">, live: LiveSet): PurchaseKind {
  if (row.type === "refund") return "refund"
  if (row.type === "subscription") return "plan"
  const category = row.stripe_transaction_id ? live.categories.get(row.stripe_transaction_id) : undefined
  return category === "auto_recharge" ? "auto-recharge" : "credits"
}

const plural = (n: number): string => `${Math.abs(n).toLocaleString("en")} credits`

function describe(row: PaymentRow, kind: PurchaseKind, invoice: InvoiceFacts | undefined): string {
  if (invoice?.description) return invoice.description
  const credits = row.credits_granted
  switch (kind) {
    case "plan":
      return row.tier ? `${row.tier} plan` : "Plan payment"
    case "auto-recharge":
      return credits !== null ? `Auto-recharge: ${plural(credits)}` : "Auto-recharge"
    case "refund":
      return credits !== null ? `Refund of ${plural(credits)}` : "Refund"
    default:
      return credits !== null ? plural(credits) : "Credit purchase"
  }
}

/**
 * One purchase. `customerTest`: every payment of the account is known to be
 * test, which is what makes one of its refunds known to be test.
 */
export function purchaseView(
  row: PaymentRow,
  live: LiveSet,
  invoices: ReadonlyMap<string, InvoiceFacts>,
  customerId: string | null,
  customerTest = false,
): PurchaseView {
  const kind = kindOfPayment(row, live)
  const stripeId = row.stripe_transaction_id
  const invoice = stripeId ? invoices.get(stripeId) : undefined
  const livemode = invoice?.livemode ?? (kind === "refund" && customerTest ? false : null)
  const liveness = livenessOf(row, live, livemode)
  const test = liveness === "test"
  const paid = Math.abs(money(row.amount_usd))
  return {
    id: row.id,
    at: row.created_at,
    kind,
    description: describe(row, kind, invoice),
    amount: kind === "refund" ? -paid : paid,
    currency: "USD",
    credits: row.credits_granted ?? null,
    status: kind === "refund" ? "refunded" : invoice?.status ?? (row.status === null || row.status === "completed" ? "paid" : row.status),
    liveness,
    unverifiedWhy: unverifiedWhy(row, live, livemode),
    stripeId,
    documentUrl: invoice?.hostedUrl ?? row.receipt_url ?? null,
    pdfUrl: invoice?.pdfUrl ?? null,
    stripeUrl: stripeLinkFor(stripeId, customerId, test),
  }
}

export interface PurchasesInput {
  readonly payments: readonly PaymentRow[]
  readonly live: LiveSet
  readonly invoices: ReadonlyMap<string, InvoiceFacts>
  readonly invoicesUnavailable: boolean
  readonly customerId: string | null
  /** The newest subscription row: the live one when there is one. */
  readonly subscription: SubscriptionRow | null
  readonly truncated: boolean
}

export function buildPurchasesView(input: PurchasesInput): PurchasesView {
  const sorted = [...input.payments].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  // A customer is a test-mode one only when every payment (refunds aside) is known to be.
  const paymentsOnly = sorted.filter((row) => row.type !== "refund")
  const allTest =
    paymentsOnly.length > 0 &&
    paymentsOnly.every((row) => {
      const invoice = row.stripe_transaction_id ? input.invoices.get(row.stripe_transaction_id) : undefined
      return livenessOf(row, input.live, invoice?.livemode ?? null) === "test"
    })
  const purchases = sorted.map((row) => purchaseView(row, input.live, input.invoices, input.customerId, allTest))
  const sub = input.subscription
  return {
    unavailable: false,
    purchases,
    customer: input.customerId ? { id: input.customerId, stripeUrl: stripeDashboardUrl(input.customerId, allTest) } : null,
    subscription: sub
      ? {
          id: sub.stripe_subscription_id,
          tier: sub.tier,
          status: sub.status,
          boughtAt: sub.created_at,
          renewsAt: sub.current_period_end,
          stripeUrl: stripeLinkFor(sub.stripe_subscription_id, input.customerId, allTest),
        }
      : null,
    invoicesUnavailable: input.invoicesUnavailable,
    truncated: input.truncated,
  }
}
