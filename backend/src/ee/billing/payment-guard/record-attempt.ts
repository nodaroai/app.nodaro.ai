/**
 * A Stripe payment event, taken to the deployment's purchase policy.
 *
 * Called by the Stripe webhook for every event; anything that is not a
 * customer's payment attempt returns at once, and so does everything while no
 * policy is registered (`policy.ts`). For an attempt: the facts are read, what
 * the policy asks to read is gathered (this account's attempts and the card's
 * in other accounts, around the attempt), the policy judges, the attempt is
 * written with the path it took, and the locks it called for are placed.
 *
 * WHAT THE WEBHOOK WAITS FOR. Only the locks themselves: once written, new
 * purchases are refused. Closing what is open at Stripe and telling the
 * founders go on after the answer (`effects`), so a slow Stripe call cannot
 * make Stripe time the webhook out.
 *
 * WRITTEN ONCE, FINISHED ONCE. The attempt row claims its event, and is
 * SETTLED by its last write (the final decision, the lock it led to). An
 * event whose row is settled is answered before Stripe is asked anything. A
 * row not settled yet is taken up again by the next delivery.
 *
 * JUDGED AGAIN AFTER IT IS WRITTEN. Two attempts can arrive together, each
 * judged before the other's row exists. So an attempt is judged again once
 * its row is in: whichever is written last sees them both.
 *
 * ASKED FOR AGAIN. An attempt that could not be read, written or locked
 * answers `retry`: the webhook asks Stripe for the event again, and that
 * delivery finishes it. Only an event still young is asked for again
 * (`RETRY_WINDOW_MS`), so a fault that does not pass cannot keep an event
 * failing. A policy that cannot judge is not a passing fault: the attempt is
 * kept unjudged at once, never lost. Nothing here throws.
 *
 * CHECKED. What the policy answers is checked before anything is written
 * (`sanitize.ts`): a bad part is dropped on its own, and the buyer's own lock
 * is placed before anything about other accounts.
 *
 * An account that may not be blocked (an admin, the platform's operators, the
 * deployment's billing account) is never locked: its attempts are kept and
 * judged as any other, and a decision to lock is recorded as a plain result.
 */
import type Stripe from "stripe"
import { invalidateAccessBlocks } from "../../../lib/access-blocks.js"
import { blockRefusal } from "../../lib/account-blocking.js"
import { getUserIdFromStripeCustomer } from "../provision-credits.js"
import { checkoutActorOf, isAttemptEvent, loadAttempt, namedAccountOf, type PaymentAttempt } from "./attempt.js"
import { closeOpenCheckouts, type LockedCustomer } from "./on-lock.js"
import { afterLock, placeLock, quietly, type LockCause } from "./place-lock.js"
import { purchasePolicy, type AttemptJudgement, type PolicyOtherLock, type PurchasePolicy } from "./policy.js"
import { ACCOUNT_LOCKED, NOT_JUDGED, evaluateHeldAttempt, withoutLock, type GuardDecision } from "./rules.js"
import { PolicyError, askPolicy, cleanJudgement } from "./sanitize.js"
import {
  accountExists,
  checksAround,
  findAttemptCheck,
  freezeLock,
  hoursFrom,
  insertAttemptCheck,
  lastReleaseOf,
  openLocksOf,
  paidSince,
  recordDecision,
  settleCheck,
  type CheckOnRecord,
  type OpenLock,
  type StoredCheck,
} from "./store.js"

export interface AttemptResult {
  /** The event must be delivered again: its attempt could not be read, judged, written or locked. */
  readonly retry: boolean
  /** What goes on at Stripe and in Slack after the answer. Settles; never rejects. */
  readonly effects: Promise<void>
}

const DONE: AttemptResult = { retry: false, effects: Promise.resolve() }
const AGAIN: AttemptResult = { retry: true, effects: Promise.resolve() }

/** No admin acts here: the id `blockRefusal` compares the account against. */
const NOBODY = "00000000-0000-0000-0000-000000000000"
/** How long after an attempt its event is asked for again. Stripe's own retries inside it are a handful. */
export const RETRY_WINDOW_MS = 6 * 3_600_000

const young = (event: Stripe.Event): boolean => Date.now() - event.created * 1000 < RETRY_WINDOW_MS

const neverLocked = async (userId: string): Promise<boolean> => (await blockRefusal(NOBODY, userId)) !== null

/**
 * The account the server named on a customer no row maps, while that account
 * exists (`namedAccountOf`). Null for an organization's customer.
 */
async function namedOwnerOf(customerId: string): Promise<string | null> {
  const named = await namedAccountOf(customerId)
  return named !== null && (await accountExists(named)) ? named : null
}

/**
 * The account an attempt belongs to, and the customer it was made on: the
 * customer's owner, else the member who started the Checkout (an
 * organization's customer has no owner account, and the cards tried on it are
 * still someone's), else the account the server named on a customer whose
 * row was never written: its payments are that account's all the same.
 */
async function buyerOf(attempt: PaymentAttempt): Promise<{ readonly userId: string; readonly customer: LockedCustomer } | null> {
  const owner = await getUserIdFromStripeCustomer(attempt.customerId)
  if (owner) return { userId: owner, customer: { customerId: attempt.customerId, onlyOpenedBy: null } }
  const actor = await checkoutActorOf(attempt.paymentIntentId)
  if (actor) return { userId: actor, customer: { customerId: attempt.customerId, onlyOpenedBy: actor } }
  const named = await namedOwnerOf(attempt.customerId)
  return named ? { userId: named, customer: { customerId: attempt.customerId, onlyOpenedBy: null } } : null
}

/** The span the host gathers around an attempt, as the policy asked. */
function spanOf(policy: PurchasePolicy, attempt: PaymentAttempt): { from: string; at: string; to: string; fromMs: number; toMs: number } {
  const at = new Date(attempt.occurredAt)
  const from = hoursFrom(at, -policy.lookBackHours)
  const to = hoursFrom(at, policy.lookBackHours)
  return { from, at: at.toISOString(), to, fromMs: Date.parse(from), toMs: Date.parse(to) }
}

interface Judged {
  readonly judgement: AttemptJudgement
  /** The card's attempts in other accounts, as gathered: what `others` may name. */
  readonly cardRecords: readonly CheckOnRecord[]
}

/**
 * What the policy reads for an attempt, gathered around its moment, and its
 * judgement, checked (`sanitize.ts`). Throws a PolicyError when the policy
 * gave no usable decision about the attempt itself.
 */
async function judge(policy: PurchasePolicy, userId: string, attempt: PaymentAttempt, ownRowId: string | null, held: boolean, now: Date): Promise<Judged> {
  const span = spanOf(policy, attempt)
  const [account, card, lastRelease] = await Promise.all([
    checksAround({ userId }, span, ownRowId),
    attempt.cardKey ? checksAround({ cardKey: attempt.cardKey, notUserId: userId }, span) : Promise.resolve({ rows: [], truncated: false }),
    lastReleaseOf(userId),
  ])
  const answer = askPolicy("judgeAttempt", () =>
    policy.judgeAttempt({
      userId,
      held,
      truncated: account.truncated || card.truncated,
      attempt: {
        occurredAt: attempt.occurredAt,
        succeeded: attempt.succeeded,
        refusedBy: attempt.refusedBy,
        failureCode: attempt.failureCode,
        declineCode: attempt.declineCode,
        cardKey: attempt.cardKey,
        cardholderKey: attempt.cardholderKey,
      },
      account: account.rows,
      card: card.rows,
      lastRelease,
      now: now.toISOString(),
    }),
  )
  return { judgement: cleanJudgement(answer, userId, card.rows, { from: span.fromMs, to: Math.min(span.toMs, now.getTime()) }), cardRecords: card.rows }
}

const causeOf = (attempt: PaymentAttempt, customer: LockedCustomer): LockCause => ({
  customer,
  product: attempt.product,
  amountMinor: attempt.amountMinor,
  currency: attempt.currency,
  succeeded: attempt.succeeded,
  refusedBy: attempt.refusedBy,
  cardBrand: attempt.cardBrand,
  cardLast4: attempt.cardLast4,
  cardholderKey: attempt.cardholderKey,
})

/** The customer a recorded attempt was made on: an account's own, else only the pages this account opened on it (an organization's customer, or one no row maps). */
async function customerOf(record: CheckOnRecord | undefined): Promise<LockedCustomer | null> {
  if (!record?.customerId) return null
  // A customer no row maps (an organization's, or one left unmapped) is not
  // asked about at Stripe before the lock: the pages this account opened name
  // it, and only those are closed.
  const owner = await getUserIdFromStripeCustomer(record.customerId)
  return { customerId: record.customerId, onlyOpenedBy: owner === record.userId ? null : record.userId }
}

/**
 * One of the `others`: locked, its attempts settled under the lock (never over
 * a lock already holding them). What follows the lock is handed back inside an
 * object, so awaiting this does not run it before the webhook has its answer.
 */
async function lockOther(other: PolicyOtherLock, byId: ReadonlyMap<string, CheckOnRecord>, now: Date): Promise<{ readonly effect: Promise<void> } | null> {
  if (await neverLocked(other.userId)) return null
  const first = other.checks.map((c) => byId.get(c.id)).find((r): r is CheckOnRecord => r !== undefined)
  const cause: LockCause = {
    customer: await customerOf(first),
    product: first?.product ?? "credits",
    amountMinor: first?.amountMinor ?? 0,
    currency: first?.currency ?? "usd",
    succeeded: other.checks.some((c) => byId.get(c.id)?.succeeded === true),
    refusedBy: first?.refusedBy ?? null,
    cardBrand: first?.cardBrand ?? null,
    cardLast4: first?.cardLast4 ?? null,
    cardholderKey: first?.cardholderKey ?? null,
  }
  const freezeSpending = other.freezeSpending || (other.freezeIfPaidSince !== null && (await paidSince(other.userId, other.freezeIfPaidSince)))
  const placed = await placeLock(other.userId, { rule: other.rule, hours: other.hours, freezeSpending }, new Date(other.at), now)
  if (!placed) return null
  for (const check of other.checks) await settleCheck(check.id, check.decision, placed.lock.id, now, "unlocked")
  return { effect: afterLock(other.userId, other.rule, cause, placed) }
}

/**
 * Other accounts' attempts the policy says are lockable now. Each is placed on
 * its own: one that fails is logged and the rest go on, so a bad entry never
 * costs the buyer's own lock (which is placed before these).
 */
async function lockOthers(others: readonly PolicyOtherLock[], cardRecords: readonly CheckOnRecord[], now: Date): Promise<Promise<void>[]> {
  const byId = new Map(cardRecords.map((r) => [r.id, r]))
  const effects: Promise<void>[] = []
  for (const other of others) {
    try {
      const locked = await lockOther(other, byId, now)
      if (locked) effects.push(locked.effect)
    } catch (err) {
      console.error(`[payment-guard] the lock the policy asked for on another account was not placed:`, (err as Error).message)
    }
  }
  return effects
}

const all = (effects: readonly Promise<void>[]): Promise<void> => Promise.all(effects).then(() => undefined)

/** An attempt the policy could not judge: kept with the host's own note and the plain result of the payment. */
function unjudged(succeeded: boolean): GuardDecision {
  return { steps: [{ question: ACCOUNT_LOCKED, answer: false, detail: NOT_JUDGED }], outcome: succeeded ? "paid" : "retry", rule: null }
}

/**
 * An attempt of an account already locked, made on a payment page that was
 * open before the lock. The account is not judged again: the attempt is kept
 * under the lock, the pages still open are closed, and a payment that went
 * through freezes spending (the credits it bought are not spent while the
 * lock holds). What the attempt means for OTHER accounts still counts: the
 * policy is asked (`held`), and only its `others` are acted on.
 */
async function onHeldAccount(
  policy: PurchasePolicy,
  attempt: PaymentAttempt,
  userId: string,
  customer: LockedCustomer,
  held: OpenLock,
  earlier: StoredCheck | null,
  now: Date,
): Promise<AttemptResult> {
  const decision = evaluateHeldAttempt(attempt.succeeded)
  const stored = earlier ?? (await insertAttemptCheck(userId, attempt, decision))
  if (!stored || stored.settled) return DONE
  if (attempt.succeeded && !held.freezeSpending) await freezeLock(held.id)
  let caughtUp: Promise<void>[] = []
  if (attempt.cardKey) {
    try {
      const { judgement, cardRecords } = await judge(policy, userId, attempt, stored.id, true, now)
      caughtUp = await lockOthers(judgement.others, cardRecords, now)
    } catch (err) {
      if (!(err instanceof PolicyError)) throw err
      console.error(`[purchase-policy] ${err.message}; the attempt is kept under its lock, other accounts were not judged.`)
    }
  }
  await settleCheck(stored.id, decision, held.id, now)
  invalidateAccessBlocks()
  return { retry: false, effects: all([...caughtUp, quietly(closeOpenCheckouts(customer))]) }
}

/** The judgement as recorded: for an account that is never locked, the same path with no lock. */
async function asRecorded(judgement: AttemptJudgement, userId: string, succeeded: boolean): Promise<{ decision: GuardDecision; locks: boolean }> {
  const locks = judgement.decision.outcome === "locked" && judgement.lock !== null
  if (locks && (await neverLocked(userId))) return { decision: withoutLock(judgement.decision, succeeded), locks: false }
  return { decision: judgement.decision, locks }
}

/** The policy could not judge the attempt: it is written and settled unjudged, never asked for again for that. */
async function keepUnjudged(err: PolicyError, userId: string, attempt: PaymentAttempt, earlier: StoredCheck | null, now: Date): Promise<AttemptResult> {
  console.error(`[purchase-policy] ${err.message}; the attempt is kept unjudged.`)
  const decision = unjudged(attempt.succeeded)
  const stored = earlier ?? (await insertAttemptCheck(userId, attempt, decision))
  if (stored && !stored.settled) await settleCheck(stored.id, decision, null, now)
  return DONE
}

async function run(policy: PurchasePolicy, event: Stripe.Event): Promise<AttemptResult> {
  const earlier = await findAttemptCheck(event.id)
  if (earlier?.settled) return DONE

  const attempt = await loadAttempt(event, { withoutCharge: !young(event) })
  if (!attempt) return DONE
  const buyer = await buyerOf(attempt)
  if (!buyer) {
    // Said, never silent: an attempt nobody can be named for is one no rule sees.
    console.warn(`[payment-guard] payment ${attempt.paymentIntentId} on customer ${attempt.customerId} names no account; it was not checked`)
    return DONE
  }
  const { userId, customer } = buyer
  const now = new Date()

  // A row this event already wrote as "locked" is the attempt that locked the
  // account: it goes on to finish its lock, not to be read as made under it.
  const [held] = earlier?.outcome === "locked" ? [] : await openLocksOf([userId], now)
  if (held) return onHeldAccount(policy, attempt, userId, customer, held, earlier, now)

  let judged: Judged
  let recorded: { decision: GuardDecision; locks: boolean }
  let stored: StoredCheck | null
  try {
    judged = await judge(policy, userId, attempt, earlier?.id ?? null, false, now)
    recorded = await asRecorded(judged.judgement, userId, attempt.succeeded)
    stored = earlier ?? (await insertAttemptCheck(userId, attempt, recorded.decision))
    if (!stored || stored.settled) return DONE
    // Judged again now that the row is in (see the note at the top).
    if (stored.inserted && !recorded.locks) {
      judged = await judge(policy, userId, attempt, stored.id, false, now)
      recorded = await asRecorded(judged.judgement, userId, attempt.succeeded)
      // Written before the lock: a redelivery then finishes this lock (see the guard above).
      if (recorded.locks) await recordDecision(stored.id, recorded.decision)
    }
  } catch (err) {
    if (err instanceof PolicyError) return keepUnjudged(err, userId, attempt, earlier, now)
    throw err
  }

  // The buyer's own lock first: nothing about other accounts can keep it from being placed.
  const cause = causeOf(attempt, customer)
  const order = recorded.locks ? judged.judgement.lock : null
  const placed = order ? await placeLock(userId, order, new Date(attempt.occurredAt), now) : null
  const caughtUp = await lockOthers(judged.judgement.others, judged.cardRecords, now)
  await settleCheck(stored.id, recorded.decision, placed?.lock.id ?? null, now)

  if (placed || caughtUp.length > 0) invalidateAccessBlocks()
  const own = placed && order ? [afterLock(userId, order.rule, cause, placed)] : []
  return { retry: false, effects: all([...own, ...caughtUp]) }
}

export async function recordPaymentAttempt(event: Stripe.Event): Promise<AttemptResult> {
  if (!isAttemptEvent(event)) return DONE
  const policy = purchasePolicy()
  if (!policy) return DONE
  try {
    return await run(policy, event)
  } catch (err) {
    const again = young(event)
    console.error(`[payment-guard] event ${event.id} was not checked${again ? ", asking for it again" : ""}:`, (err as Error).message)
    return again ? AGAIN : DONE
  }
}
