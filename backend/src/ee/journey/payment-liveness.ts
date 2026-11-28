import type { PaidEventRow, PaymentRow } from "./dashboard-reads.js"

/**
 * Which of an account's stored payments were real money, and links to each
 * one in the Stripe dashboard. Pure.
 *
 * THE LIVE RULE. A `transactions` row does not say whether Stripe was in live
 * or test mode; only the Stripe object does, and the journey records a payment
 * step (`paid`, keyed `paid:<payment id>`) for live events only
 * (billing/analytics/purchase-event.ts). A row is:
 *  - `live` when its payment id has that step, or Stripe, asked about it
 *    (payment-modes.ts, or an invoice read), says so, or its id is a live-mode
 *    checkout session (`cs_live_…`);
 *  - `test` only on positive evidence: Stripe, asked about it, says so, or its
 *    id is a test-mode checkout session (`cs_test_…`);
 *  - `unverified` otherwise. It still counts as revenue and is flagged, with
 *    the reason (`unverifiedWhy`): it predates the first live payment step
 *    the journey recorded, or it has no step although it came later (the step
 *    is written fire-and-forget, and a payment whose Stripe object carried no
 *    account id cannot be tied to one), or it is a refund.
 *
 * A refund row (`type = 'refund'`, written by `clawback_topup_credits`,
 * migration 308) is keyed by the refund or dispute id, which never has a
 * payment step, so a step proves nothing about it: it is `unverified` unless
 * something positively says otherwise.
 *
 * A backfilled step (`props.backfilled`, keyed `paid:ledger:<row id>`) is keyed
 * by its ledger row, never by a payment id, so it proves nothing here.
 */

export type Liveness = "live" | "test" | "unverified"

/** Why a payment is `unverified`. */
export type UnverifiedWhy = "before-tracking" | "no-record" | "refund"

export interface LiveSet {
  /** Payment id → the recorded step's purchase category (`subscription`, `credit_pack`, `auto_recharge`, …). */
  readonly categories: ReadonlyMap<string, string | null>
  /** The first live payment step recorded on this database; `null` before any. */
  readonly trackingStart: string | null
  /** What Stripe answered about a payment's mode, by id (payment-modes.ts): `true` live, `false` test. */
  readonly modes?: ReadonlyMap<string, boolean>
}

type LivenessRow = Pick<PaymentRow, "stripe_transaction_id" | "created_at"> & { readonly type?: string | null }

const PAID_KEY = /^paid:((?:pi|in|cs|ch|py)_[A-Za-z0-9_]+)$/

/** The payment id of a step written for a live Stripe payment; `null` for a backfilled or unkeyed step. */
export function livePaymentIdOf(e: Pick<PaidEventRow, "once_key" | "props">): string | null {
  if (e.props && e.props.backfilled === true) return null
  const m = e.once_key ? PAID_KEY.exec(e.once_key) : null
  return m?.[1] ?? null
}

export function liveSetOf(events: readonly PaidEventRow[], trackingStart: string | null): LiveSet {
  const categories = new Map<string, string | null>()
  for (const e of events) {
    const id = livePaymentIdOf(e)
    if (!id) continue
    const category = typeof e.props?.category === "string" ? e.props.category : null
    categories.set(id, category)
  }
  return { categories, trackingStart }
}

/** What the stored id itself says: a checkout session's id names its mode. */
function modeOfId(id: string | null): boolean | null {
  if (!id) return null
  if (id.startsWith("cs_live_")) return true
  if (id.startsWith("cs_test_")) return false
  // A row written by hand as a test: no Stripe id starts so.
  if (/^test[_-]/.test(id)) return false
  return null
}

/**
 * The row's liveness. `livemode` is the Stripe object's own flag when it was
 * read (an invoice), else `null`.
 */
export function livenessOf(row: LivenessRow, live: LiveSet, livemode: boolean | null = null): Liveness {
  const asked = row.stripe_transaction_id ? live.modes?.get(row.stripe_transaction_id) : undefined
  const mode = livemode ?? modeOfId(row.stripe_transaction_id) ?? asked ?? null
  if (mode === true) return "live"
  if (mode === false) return "test"
  if (row.type === "refund") return "unverified"
  const id = row.stripe_transaction_id
  if (id && live.categories.has(id)) return "live"
  return "unverified"
}

/** Why an `unverified` row could not be checked; `null` for a row that is not unverified. */
export function unverifiedWhy(row: LivenessRow, live: LiveSet, livemode: boolean | null = null): UnverifiedWhy | null {
  if (livenessOf(row, live, livemode) !== "unverified") return null
  if (row.type === "refund") return "refund"
  if (live.trackingStart === null) return "before-tracking"
  const at = Date.parse(row.created_at)
  const start = Date.parse(live.trackingStart)
  return Number.isFinite(at) && Number.isFinite(start) && at < start ? "before-tracking" : "no-record"
}

/** Real money: everything not positively known to be a test payment. */
export const countsAsRevenue = (l: Liveness): boolean => l !== "test"

const DASHBOARD = "https://dashboard.stripe.com"

const PATH_BY_PREFIX: ReadonlyArray<readonly [string, string]> = [
  ["pi_", "payments"],
  ["ch_", "payments"],
  ["py_", "payments"],
  ["in_", "invoices"],
  ["sub_", "subscriptions"],
  ["cus_", "customers"],
  ["cs_", "checkout/sessions"],
]

/**
 * The Stripe dashboard page of exactly that object, by its id's prefix; the
 * `/test/` path only for a test-mode object. `null` for an id Stripe's
 * dashboard has no page for (a refund or dispute id among them), or no id.
 */
export function stripeDashboardUrl(id: string | null | undefined, test = false): string | null {
  if (!id || !/^[a-z]+_[A-Za-z0-9_]+$/.test(id)) return null
  const hit = PATH_BY_PREFIX.find(([prefix]) => id.startsWith(prefix))
  if (!hit) return null
  return `${DASHBOARD}${test ? "/test" : ""}/${hit[1]}/${id}`
}

/** The object's own page, else the customer's, else nothing. */
export function stripeLinkFor(id: string | null | undefined, customerId: string | null, test: boolean): string | null {
  return stripeDashboardUrl(id, test) ?? stripeDashboardUrl(customerId, test)
}
