/**
 * Placing a purchase lock the policy called for, and what follows one.
 *
 * A lock runs from the ATTEMPT that called for it, for the hours the policy
 * gave, so an attempt learned of late locks for what is left of that time,
 * and one learned of after it locks nothing.
 *
 * WHO IS TOLD. The founders hear of a lock once: when it is new, or when the
 * delivery that made it did not get as far as settling its attempt (then no
 * attempt is linked to the lock yet, and this delivery tells them).
 */
import { notifyPurchaseLock } from "../../notifications/purchase-lock-notify.js"
import type { GuardProduct } from "./attempt.js"
import { applyLockEffects, closeOpenCheckouts, type LockedCustomer } from "./on-lock.js"
import { purchasePolicy, type PolicyLockOrder } from "./policy.js"
import type { RefusedBy } from "./rules.js"
import { createLock, lockEnd, lockHasChecks, lockedAccountsWithCardholder, type OpenLock } from "./store.js"

/** The attempt a lock was placed for, as the founders are told of it. */
export interface LockCause {
  /** Whose open payment pages are closed; null when the attempt's customer is not known. */
  readonly customer: LockedCustomer | null
  readonly product: GuardProduct
  readonly amountMinor: number
  readonly currency: string
  readonly succeeded: boolean
  readonly refusedBy: RefusedBy | null
  readonly cardBrand: string | null
  readonly cardLast4: string | null
  readonly cardholderKey: string | null
}

export interface PlacedLock {
  readonly lock: OpenLock
  /** Nobody has been told of this lock yet. */
  readonly announce: boolean
}

/**
 * Locks the account as `order` says, from `at`. Null when no lock was placed:
 * its time is already over, or the tables are not there yet.
 */
export async function placeLock(userId: string, order: PolicyLockOrder, at: Date, now: Date = new Date()): Promise<PlacedLock | null> {
  if (!(order.hours > 0) || lockEnd(at, order.hours).getTime() <= now.getTime()) return null
  const made = await createLock(userId, order.rule, order.hours, order.freezeSpending, at, now)
  if (!made) return null
  const announce = made.created || !(await lockHasChecks(made.lock.id))
  return { lock: made.lock, announce }
}

async function announceLock(userId: string, rule: string, cause: LockCause, lock: OpenLock): Promise<void> {
  const effects = await applyLockEffects(userId, cause.customer)
  const sameNameAccounts = cause.cardholderKey ? await lockedAccountsWithCardholder(cause.cardholderKey, userId) : 0
  const reasons = purchasePolicy()?.vocabulary().alertReasons
  const reason = reasons && Object.hasOwn(reasons, rule) && typeof reasons[rule] === "string" ? reasons[rule] : null
  await notifyPurchaseLock({
    userId,
    reason,
    product: cause.product,
    amountMinor: cause.amountMinor,
    currency: cause.currency,
    succeeded: cause.succeeded,
    refusedBy: cause.refusedBy,
    cardBrand: cause.cardBrand,
    cardLast4: cause.cardLast4,
    freezeSpending: lock.freezeSpending,
    effects,
    sameNameAccounts,
  })
}

/** Settles whatever `work` comes to: what follows a lock never fails the event it followed. */
export const quietly = (work: Promise<unknown>): Promise<void> =>
  work.then(
    () => undefined,
    (err) => {
      console.error("[payment-guard] what follows a lock did not finish:", (err as Error).message)
    },
  )

/**
 * What follows a lock in force, after Stripe has its answer: a lock nobody
 * was told of closes what is open at Stripe and tells the founders; one
 * already announced only closes the payment pages still open. Never rejects.
 */
export function afterLock(userId: string, rule: string, cause: LockCause, placed: PlacedLock): Promise<void> {
  if (placed.announce) return quietly(announceLock(userId, rule, cause, placed.lock))
  return cause.customer ? quietly(closeOpenCheckouts(cause.customer)) : Promise.resolve()
}
