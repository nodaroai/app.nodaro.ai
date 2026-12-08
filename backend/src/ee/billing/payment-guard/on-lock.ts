/**
 * What a lock does at Stripe, so that the buyer cannot go on trying cards on a
 * page that was already open when the lock was placed:
 *
 *   - every open Checkout session of the customer is expired;
 *   - a plan change still waiting on its payment is cancelled, by voiding its
 *     invoice (Stripe then drops the pending change and the plan stays as it
 *     was).
 *
 * Each step stands alone and never throws: the lock is already in force and
 * refuses new purchases whatever happens here.
 */
import { supabase } from "../../../lib/supabase.js"
import { getStripe } from "../stripe-client.js"

export interface LockEffects {
  /** Open payment pages that were closed. */
  readonly sessionsClosed: number
  /** A plan change waiting on its payment was cancelled. */
  readonly upgradeCancelled: boolean
}

const LIVE_STATUSES = ["active", "trialing", "past_due", "unpaid", "incomplete"]
/** Pages of open sessions read before stopping: far more than a person opens, and an end to the loop. */
const MAX_PAGES = 20

/** The customer whose open payment pages a lock closes. */
export interface LockedCustomer {
  readonly customerId: string
  /**
   * Set when the customer is not known to be only this account's (an
   * organization's, or one no row maps): only the pages this account opened
   * are closed, so one member's lock does not close the pages of the others.
   * Every Checkout names who opened it: an organization's its member
   * (`actorUserId`), a person's own its buyer (`userId`).
   */
  readonly onlyOpenedBy: string | null
}

/** Did this account open the page? Read from the names the server writes on every Checkout. */
const openedBy = (session: { readonly metadata?: Record<string, string> | null }, userId: string): boolean =>
  session.metadata?.actorUserId === userId || session.metadata?.userId === userId

/**
 * Expires the customer's open Checkout sessions, page after page until none
 * is left: a buyer who opened many pages ahead of time keeps none of them.
 */
export async function closeOpenCheckouts(customer: LockedCustomer): Promise<number> {
  let closed = 0
  try {
    let after: string | undefined
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const open = await getStripe().checkout.sessions.list({ customer: customer.customerId, status: "open", limit: 100, ...(after ? { starting_after: after } : {}) })
      if (open.data.length === 0) break
      for (const session of open.data) {
        if (customer.onlyOpenedBy !== null && !openedBy(session, customer.onlyOpenedBy)) continue
        try {
          await getStripe().checkout.sessions.expire(session.id)
          closed += 1
        } catch (err) {
          console.warn(`[payment-guard] could not close checkout ${session.id}:`, (err as Error).message)
        }
      }
      if (!open.has_more) break
      // The next page starts after this one's last session, closed or not, so no page is read twice.
      after = open.data[open.data.length - 1]!.id
    }
  } catch (err) {
    console.warn("[payment-guard] could not list the open checkouts:", (err as Error).message)
  }
  return closed
}

async function cancelPendingUpgrade(userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("subscriptions")
      .select("stripe_subscription_id")
      .eq("user_id", userId)
      .in("status", LIVE_STATUSES)
      .order("created_at", { ascending: false })
      .limit(3)
    if (error) throw new Error(error.message)
    let cancelled = false
    for (const row of (data ?? []) as Array<{ stripe_subscription_id: string }>) {
      const sub = await getStripe().subscriptions.retrieve(row.stripe_subscription_id)
      if (!sub.pending_update) continue
      const invoice = sub.latest_invoice
      const invoiceId = typeof invoice === "string" ? invoice : (invoice?.id ?? null)
      if (!invoiceId) continue
      await getStripe().invoices.voidInvoice(invoiceId)
      cancelled = true
    }
    return cancelled
  } catch (err) {
    console.warn("[payment-guard] could not cancel a pending plan change:", (err as Error).message)
    return false
  }
}

/** `customer` is null when the attempt's customer is not known (a lock placed for an attempt read from the table). */
export async function applyLockEffects(userId: string, customer: LockedCustomer | null): Promise<LockEffects> {
  const [sessionsClosed, upgradeCancelled] = await Promise.all([customer ? closeOpenCheckouts(customer) : 0, cancelPendingUpgrade(userId)])
  return { sessionsClosed, upgradeCancelled }
}
