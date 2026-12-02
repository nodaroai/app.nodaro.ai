/**
 * The purchase routes' gate: a request to buy from a locked account, or from
 * one linked to it (linked-lock.ts), is refused before Stripe is touched.
 *
 * The refusal says the same thing whatever locked the account, and nothing
 * about why.
 *
 * Fails open: when the lock cannot be read the purchase goes on
 * (`purchaseLockOf`, linked-lock.ts).
 *
 * Each refusal is kept for the admin page, at most one row per account and
 * lock every ten minutes; the founders hear of a LINKED account's first
 * refusal under a lock (the locked account's own lock was already announced).
 */
import type { FastifyReply } from "fastify"
import { notifyLinkedPurchaseRefused } from "../../notifications/purchase-lock-notify.js"
import type { GuardProduct } from "./attempt.js"
import { purchaseLockOf, type PurchaseLockHit } from "./linked-lock.js"
import { PURCHASE_LOCKED_BODY, evaluateRequest } from "./rules.js"
import { insertRequestCheck, requestRefusedSince } from "./store.js"

export { PURCHASE_LOCKED_BODY, PURCHASE_LOCKED_CODE } from "./rules.js"

const REPEAT_ROW_MS = 10 * 60_000

async function keepRefusal(userId: string, product: GuardProduct | null, hit: PurchaseLockHit): Promise<void> {
  try {
    const decision = evaluateRequest(true)
    if (!decision) return
    const now = new Date()
    const first = !(await requestRefusedSince(userId, hit.lock.id, hit.lock.lockedAt))
    const recent = !first && (await requestRefusedSince(userId, hit.lock.id, new Date(now.getTime() - REPEAT_ROW_MS).toISOString()))
    if (recent) return
    await insertRequestCheck(userId, product, decision, hit.lock.id, now)
    if (first && hit.via !== "own") void notifyLinkedPurchaseRefused(userId, hit.lock.userId, hit.via)
  } catch (err) {
    console.error("[payment-guard] a refused request was not recorded:", (err as Error).message)
  }
}

/**
 * Sends the refusal and answers true when the account may not buy now. The
 * caller returns at once on true. `product` is what was being bought; null for
 * the billing portal, where a card can be added without buying anything.
 */
export async function refuseLockedPurchase(userId: string, product: GuardProduct | null, reply: FastifyReply): Promise<boolean> {
  const hit = await purchaseLockOf(userId)
  if (!hit) return false
  void keepRefusal(userId, product, hit)
  reply.status(403).send(PURCHASE_LOCKED_BODY)
  return true
}
