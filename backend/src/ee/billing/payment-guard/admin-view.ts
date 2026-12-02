/**
 * The payment checks, shaped for the admin page: one entry per purchase with
 * its attempts in order, each attempt carrying the path it took through the
 * rules. Pure: rows in, the page's list and its counts out.
 *
 * A purchase is every check made on one payment (a customer trying several
 * cards on one payment page makes several attempts of one purchase); a
 * request a lock refused is a purchase of its own, with no attempt.
 */
import type { GuardOutcome, GuardStep, LockRule, RefusedBy } from "./rules.js"
import type { GuardProduct } from "./attempt.js"
import type { FirstVisit } from "../../journey/first-visits.js"

/** How a purchase ended: paid, locked the account, refused by a lock, or left declined. */
export type PurchaseOutcome = "paid" | "locked" | "refused" | "declined"

export const PURCHASE_OUTCOMES: readonly PurchaseOutcome[] = ["paid", "locked", "refused", "declined"]

export interface CheckRecord {
  id: string
  user_id: string
  kind: "attempt" | "request"
  /** Whether the payment was a live one: Stripe keeps test payments under their own address. */
  livemode: boolean
  purchase_ref: string
  product: GuardProduct | null
  amount_minor: number | null
  currency: string | null
  succeeded: boolean
  refused_by: RefusedBy | null
  card_brand: string | null
  card_last4: string | null
  outcome: GuardOutcome
  rule: LockRule | null
  steps: readonly GuardStep[] | null
  lock_id: string | null
  occurred_at: string
}

export interface AccountRecord {
  id: string
  email: string | null
  created_at: string | null
}

export interface LockRecord {
  id: string
  user_id: string
  reason: LockRule
  locked_at: string
  expires_at: string
  released_at: string | null
  freeze_spending: boolean
}

export interface AttemptView {
  readonly id: string
  readonly occurredAt: string
  readonly succeeded: boolean
  readonly refusedBy: RefusedBy | null
  readonly cardBrand: string | null
  readonly cardLast4: string | null
  readonly outcome: GuardOutcome
  readonly rule: LockRule | null
  readonly steps: readonly GuardStep[]
}

export interface LockView {
  readonly id: string
  readonly userId: string
  readonly reason: LockRule
  readonly lockedAt: string
  readonly expiresAt: string
  readonly releasedAt: string | null
  readonly freezeSpending: boolean
  /** In force now: not released, and its time is not up. */
  readonly active: boolean
}

export interface PurchaseView {
  readonly ref: string
  readonly userId: string
  readonly email: string | null
  readonly accountCreatedAt: string | null
  readonly product: GuardProduct | null
  readonly amountMinor: number | null
  readonly currency: string | null
  /** When its last attempt (or the refused request) happened. */
  readonly occurredAt: string
  readonly outcome: PurchaseOutcome
  readonly attempts: readonly AttemptView[]
  /** The path of a refused request; empty for a purchase with attempts. */
  readonly requestSteps: readonly GuardStep[]
  readonly lock: LockView | null
  /** The payment's page in the Stripe dashboard; null for a request that never reached a payment. */
  readonly stripeUrl: string | null
}

/** A purchase as the list sends it: with where its buyer first came from, when that is known. */
export interface PurchaseListEntry extends PurchaseView {
  readonly arrival: FirstVisit | null
}

export type PurchaseCounts = Record<PurchaseOutcome | "all", number>

function lockView(lock: LockRecord, now: Date): LockView {
  return {
    id: lock.id,
    userId: lock.user_id,
    reason: lock.reason,
    lockedAt: lock.locked_at,
    expiresAt: lock.expires_at,
    releasedAt: lock.released_at,
    freezeSpending: lock.freeze_spending === true,
    active: lock.released_at === null && Date.parse(lock.expires_at) > now.getTime(),
  }
}

/** A Stripe payment reference, and nothing else: only that is ever put into an address. */
const PAYMENT_REF = /^pi_[A-Za-z0-9]+$/

/** Where Stripe shows a payment: refunding it, and its customer, are one press from there. */
export function stripePaymentUrl(ref: string, livemode: boolean): string | null {
  if (!PAYMENT_REF.test(ref)) return null
  return `https://dashboard.stripe.com/${livemode ? "" : "test/"}payments/${ref}`
}

function outcomeOf(checks: readonly CheckRecord[]): PurchaseOutcome {
  if (checks.some((c) => c.kind === "request")) return "refused"
  if (checks.some((c) => c.outcome === "locked")) return "locked"
  if (checks.some((c) => c.succeeded)) return "paid"
  return "declined"
}

/** The purchases these checks make, newest first. */
export function buildPurchases(
  checks: readonly CheckRecord[],
  accounts: ReadonlyMap<string, AccountRecord>,
  locks: ReadonlyMap<string, LockRecord>,
  now: Date = new Date(),
): PurchaseView[] {
  const byRef = new Map<string, CheckRecord[]>()
  for (const check of checks) byRef.set(check.purchase_ref, [...(byRef.get(check.purchase_ref) ?? []), check])

  const purchases = [...byRef.entries()].map(([ref, group]): PurchaseView => {
    const ordered = [...group].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))
    const last = ordered[ordered.length - 1]!
    const account = accounts.get(last.user_id)
    const locked = [...ordered].reverse().find((c) => c.lock_id !== null)
    const lock = locked?.lock_id ? locks.get(locked.lock_id) : undefined
    const attempts = ordered.filter((c) => c.kind === "attempt")
    const request = ordered.find((c) => c.kind === "request")
    return {
      ref,
      userId: last.user_id,
      email: account?.email ?? null,
      accountCreatedAt: account?.created_at ?? null,
      product: last.product,
      amountMinor: ordered.find((c) => c.amount_minor !== null)?.amount_minor ?? null,
      currency: ordered.find((c) => c.currency !== null)?.currency ?? null,
      occurredAt: last.occurred_at,
      outcome: outcomeOf(ordered),
      attempts: attempts.map((c) => ({
        id: c.id,
        occurredAt: c.occurred_at,
        succeeded: c.succeeded === true,
        refusedBy: c.refused_by,
        cardBrand: c.card_brand,
        cardLast4: c.card_last4,
        outcome: c.outcome,
        rule: c.rule,
        steps: c.steps ?? [],
      })),
      requestSteps: request?.steps ?? [],
      lock: lock ? lockView(lock, now) : null,
      stripeUrl: attempts.length > 0 ? stripePaymentUrl(ref, attempts[0]!.livemode === true) : null,
    }
  })
  return purchases.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
}

/** The buyers of these purchases, each once, in the list's order. */
export const buyersOf = (purchases: readonly PurchaseView[]): string[] => [...new Set(purchases.map((p) => p.userId))]

/** Each purchase with where its buyer first came from; null for a buyer with no tracked visit, or not read. */
export function withArrivals(purchases: readonly PurchaseView[], arrivals: ReadonlyMap<string, FirstVisit>): PurchaseListEntry[] {
  return purchases.map((purchase) => ({ ...purchase, arrival: arrivals.get(purchase.userId) ?? null }))
}

/** Does the purchase match what was typed: part of the email, or the start of the amount? */
function matches(purchase: PurchaseView, needle: string): boolean {
  if (!needle) return true
  if ((purchase.email ?? "").toLowerCase().includes(needle)) return true
  if (purchase.amountMinor === null) return false
  const amount = needle.replace(/^\$/, "")
  if (!/^[0-9]+(\.[0-9]{0,2})?$/.test(amount)) return false
  return (purchase.amountMinor / 100).toFixed(2).startsWith(amount) || String(purchase.amountMinor / 100).startsWith(amount)
}

/**
 * The page's list for a search and an outcome, with the counts beside each
 * outcome: those count the search's matches, before the outcome narrows them.
 */
export function filterPurchases(
  purchases: readonly PurchaseView[],
  filter: { readonly q?: string; readonly outcome?: PurchaseOutcome | "all" },
): { purchases: PurchaseView[]; counts: PurchaseCounts } {
  const needle = (filter.q ?? "").trim().toLowerCase()
  const pool = purchases.filter((p) => matches(p, needle))
  const counts: PurchaseCounts = { all: pool.length, paid: 0, locked: 0, refused: 0, declined: 0 }
  for (const p of pool) counts[p.outcome] += 1
  const wanted = filter.outcome ?? "all"
  return { purchases: wanted === "all" ? pool : pool.filter((p) => p.outcome === wanted), counts }
}
