/**
 * The purchase-lock tables (migration 897), read and written for THIS install.
 *
 * Staging and production share the database and the accounts, so every query
 * here names the install it runs in: a lock placed on staging never refuses a
 * purchase in production, and an attempt recorded there counts for nothing here.
 *
 * The tables reach the shared database only on a push to main, so staging runs
 * this code before they exist. A missing table reads as "nothing recorded,
 * nobody locked" and writes are skipped; any other failure throws.
 */
import { randomUUID } from "node:crypto"
import { supabase } from "../../../lib/supabase.js"
import { config } from "../../../lib/config.js"
import { getRuntimeEnv } from "../../../lib/runtime-env.js"
import { isMissingTableError } from "../../../lib/postgrest-errors.js"
import type { GuardDecision, LockRule, RefusedBy } from "./rules.js"
import type { AccountFacts, PolicyCheck } from "./policy.js"
import type { GuardProduct, PaymentAttempt } from "./attempt.js"

const HOUR_MS = 3_600_000
const LOCK_COLUMNS = "id, user_id, reason, locked_at, expires_at, freeze_spending"

type DbError = { code?: string | null; message?: string } | null

export interface OpenLock {
  readonly id: string
  readonly userId: string
  readonly reason: LockRule
  readonly lockedAt: string
  readonly expiresAt: string
  readonly freezeSpending: boolean
}

interface LockRow {
  id: string
  user_id: string
  reason: LockRule
  locked_at: string
  expires_at: string
  freeze_spending: boolean
}

const lockOf = (row: LockRow): OpenLock => ({
  id: row.id,
  userId: row.user_id,
  reason: row.reason,
  lockedAt: row.locked_at,
  expiresAt: row.expires_at,
  freezeSpending: row.freeze_spending === true,
})

/** `hours` before or after a moment, as the database compares it. */
export const hoursFrom = (at: Date, hours: number): string => new Date(at.getTime() + hours * HOUR_MS).toISOString()

/** When a lock of `hours` placed for an attempt made at `at` ends. */
export const lockEnd = (at: Date, hours: number): Date => new Date(at.getTime() + hours * HOUR_MS)

/** Throws on a real failure; answers true when the table is simply not there yet. */
function missing(error: DbError, what: string): boolean {
  if (!error) return false
  if (isMissingTableError(error)) return true
  throw new Error(`[payment-guard] ${what}: ${error.message ?? error.code ?? "database error"}`)
}

/** Whether this install takes live payments, for a row no Stripe event describes. */
export function takesLivePayments(): boolean {
  return /^(sk|rk)_live_/.test(config.STRIPE_SECRET_KEY ?? "")
}

/** Is any lock in force in this install? One row answers: most requests to buy stop here. */
export async function anyOpenLock(now: Date = new Date()): Promise<boolean> {
  const { data, error } = await supabase
    .from("purchase_locks")
    .select("id")
    .eq("runtime_env", getRuntimeEnv())
    .is("released_at", null)
    .gt("expires_at", now.toISOString())
    .limit(1)
  if (missing(error, "reading the open locks")) return false
  return (data ?? []).length > 0
}

/** The ids a single query names at most: a longer list is asked in parts. */
const ID_CHUNK = 100

/** The most open locks one linked-account question reads. */
const OPEN_LOCK_LIMIT = 1000

/** Every lock in force in this install, newest first (up to a limit). */
export async function openLocks(now: Date = new Date()): Promise<OpenLock[]> {
  const { data, error } = await supabase
    .from("purchase_locks")
    .select(LOCK_COLUMNS)
    .eq("runtime_env", getRuntimeEnv())
    .is("released_at", null)
    .gt("expires_at", now.toISOString())
    .order("locked_at", { ascending: false })
    .limit(OPEN_LOCK_LIMIT)
  if (missing(error, "reading the open locks")) return []
  return ((data ?? []) as LockRow[]).map(lockOf)
}

/** The locks in force on these accounts, in this install. */
export async function openLocksOf(userIds: readonly string[], now: Date = new Date()): Promise<OpenLock[]> {
  const locks: OpenLock[] = []
  for (let i = 0; i < userIds.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from("purchase_locks")
      .select(LOCK_COLUMNS)
      .eq("runtime_env", getRuntimeEnv())
      .in("user_id", userIds.slice(i, i + ID_CHUNK))
      .is("released_at", null)
      .gt("expires_at", now.toISOString())
    if (missing(error, "reading the open locks")) return []
    locks.push(...((data ?? []) as LockRow[]).map(lockOf))
  }
  return locks
}

/** An attempt on record, as the policy reads it, with what a lock placed on it needs. */
export interface CheckOnRecord extends PolicyCheck {
  readonly customerId: string | null
  readonly product: GuardProduct | null
  readonly amountMinor: number | null
  readonly currency: string | null
  readonly cardBrand: string | null
  readonly cardLast4: string | null
}

const RECORD_COLUMNS =
  "id, user_id, stripe_customer_id, occurred_at, succeeded, refused_by, failure_code, decline_code, card_key, cardholder_key, outcome, rule, lock_id, product, amount_minor, currency, card_brand, card_last4"

const recordOf = (r: Record<string, unknown>): CheckOnRecord => ({
  id: r.id as string,
  userId: r.user_id as string,
  customerId: (r.stripe_customer_id as string | null) ?? null,
  occurredAt: new Date(r.occurred_at as string).toISOString(),
  succeeded: r.succeeded === true,
  refusedBy: (r.refused_by as RefusedBy | null) ?? null,
  failureCode: (r.failure_code as string | null) ?? null,
  declineCode: (r.decline_code as string | null) ?? null,
  cardKey: (r.card_key as string | null) ?? null,
  cardholderKey: (r.cardholder_key as string | null) ?? null,
  outcome: r.outcome as string,
  rule: (r.rule as string | null) ?? null,
  lockId: (r.lock_id as string | null) ?? null,
  product: (r.product as GuardProduct | null) ?? null,
  amountMinor: (r.amount_minor as number | null) ?? null,
  currency: (r.currency as string | null) ?? null,
  cardBrand: (r.card_brand as string | null) ?? null,
  cardLast4: (r.card_last4 as string | null) ?? null,
})

/** The most attempts one side of a span hands the policy: far more than a person makes in it. */
const HALF_LIMIT = 500

export interface ChecksAround {
  /** Oldest first. */
  readonly rows: CheckOnRecord[]
  /** A side held more than the host reads: the attempts nearest `at` were kept. */
  readonly truncated: boolean
}

/**
 * Payment attempts on record in this install from `from` to `to` around `at`:
 * an account's (`userId`), or a card's in every OTHER account (`cardKey` with
 * `notUserId`). `exceptId` leaves one row out (the attempt being judged).
 * Each side of `at` is read from `at` outward, so a long list loses its far
 * ends, never the attempts made around `at`.
 */
export async function checksAround(
  who: { readonly userId: string } | { readonly cardKey: string; readonly notUserId: string },
  span: { readonly from: string; readonly at: string; readonly to: string },
  exceptId: string | null = null,
): Promise<ChecksAround> {
  const side = async (from: string, to: string, newestFirst: boolean, toInclusive: boolean) => {
    let read = supabase
      .from("payment_checks")
      .select(RECORD_COLUMNS)
      .eq("runtime_env", getRuntimeEnv())
      .eq("kind", "attempt")
      .gte("occurred_at", from)
    read = toInclusive ? read.lte("occurred_at", to) : read.lt("occurred_at", to)
    read = "userId" in who ? read.eq("user_id", who.userId) : read.eq("card_key", who.cardKey).neq("user_id", who.notUserId)
    if (exceptId) read = read.neq("id", exceptId)
    const { data, error } = await read.order("occurred_at", { ascending: !newestFirst }).order("id", { ascending: true }).limit(HALF_LIMIT + 1)
    if (missing(error, "reading payment attempts")) return { rows: [] as CheckOnRecord[], cut: false }
    const rows = ((data ?? []) as Array<Record<string, unknown>>).map(recordOf)
    return { rows: rows.slice(0, HALF_LIMIT), cut: rows.length > HALF_LIMIT }
  }
  const [before, after] = await Promise.all([side(span.from, span.at, true, false), side(span.at, span.to, false, true)])
  return { rows: [...before.rows.reverse(), ...after.rows], truncated: before.cut || after.cut }
}

/** Did this account pay for anything in this install from `since` on? */
export async function paidSince(userId: string, since: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("payment_checks")
    .select("id")
    .eq("user_id", userId)
    .eq("runtime_env", getRuntimeEnv())
    .eq("kind", "attempt")
    .eq("succeeded", true)
    .gte("occurred_at", since)
    .limit(1)
  if (missing(error, "reading the account's payments")) return false
  return (data ?? []).length > 0
}

/** Is there such an account? A check or a lock is written only for an account that exists. */
export async function accountExists(userId: string): Promise<boolean> {
  const { data, error } = await supabase.from("profiles").select("id").eq("id", userId).maybeSingle()
  if (error) throw new Error(`[payment-guard] reading the account: ${error.message}`)
  return data !== null
}

/** What is on record of an account in this install: when it was made, and its payments that went through. */
export async function accountFactsOf(userId: string): Promise<AccountFacts> {
  const [profile, payments] = await Promise.all([
    supabase.from("profiles").select("created_at").eq("id", userId).maybeSingle(),
    supabase
      .from("payment_checks")
      .select("occurred_at")
      .eq("user_id", userId)
      .eq("runtime_env", getRuntimeEnv())
      .eq("kind", "attempt")
      .eq("succeeded", true)
      .order("occurred_at", { ascending: true })
      .limit(1000),
  ])
  if (profile.error) throw new Error(`[payment-guard] reading the account: ${profile.error.message}`)
  const paid = missing(payments.error, "reading the account's payments") ? [] : ((payments.data ?? []) as Array<{ occurred_at: string }>)
  const createdAt = (profile.data as { created_at?: string | null } | null)?.created_at ?? null
  return {
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
    payments: paid.length,
    firstPaidAt: paid[0] ? new Date(paid[0].occurred_at).toISOString() : null,
    lastPaidAt: paid.length > 0 ? new Date(paid[paid.length - 1]!.occurred_at).toISOString() : null,
  }
}

/** When an admin last released a lock of this account in this install, or null. */
export async function lastReleaseOf(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("purchase_locks")
    .select("released_at")
    .eq("user_id", userId)
    .eq("runtime_env", getRuntimeEnv())
    .not("released_by", "is", null)
    .order("released_at", { ascending: false })
    .limit(1)
  if (missing(error, "reading the account's released locks")) return null
  const released = ((data ?? []) as Array<{ released_at: string | null }>)[0]?.released_at
  return released ? new Date(released).toISOString() : null
}

/** How many OTHER accounts in this install were locked on an attempt under this cardholder name. */
export async function lockedAccountsWithCardholder(cardholderKey: string, userId: string): Promise<number> {
  const { data, error } = await supabase
    .from("payment_checks")
    .select("user_id")
    .eq("cardholder_key", cardholderKey)
    .eq("runtime_env", getRuntimeEnv())
    .eq("outcome", "locked")
    .neq("user_id", userId)
    .limit(1000)
  if (missing(error, "reading the cardholder's other accounts")) return 0
  return new Set(((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)).size
}

export interface StoredCheck {
  readonly id: string
  readonly outcome: string
  readonly rule: LockRule | null
  readonly lockId: string | null
  /** Everything the event called for was done: its redelivery has nothing left to do. */
  readonly settled: boolean
  /** False when the event had been written before: a redelivery. */
  readonly inserted: boolean
}

const CHECK_COLUMNS = "id, outcome, rule, lock_id, settled_at"

interface CheckRow {
  id: string
  outcome: string
  rule: LockRule | null
  lock_id: string | null
  settled_at: string | null
}

const checkOf = (row: CheckRow, inserted: boolean): StoredCheck => ({
  id: row.id,
  outcome: row.outcome,
  rule: row.rule,
  lockId: row.lock_id,
  settled: row.settled_at !== null,
  inserted,
})

/**
 * One payment attempt, written once per Stripe event and install, not yet
 * settled (`settleCheck` does that). Null when the table is not there yet.
 */
export async function insertAttemptCheck(userId: string, attempt: PaymentAttempt, decision: GuardDecision): Promise<StoredCheck | null> {
  const { data, error } = await supabase
    .from("payment_checks")
    .insert({
      user_id: userId,
      runtime_env: getRuntimeEnv(),
      livemode: attempt.livemode,
      kind: "attempt",
      stripe_event_id: attempt.eventId,
      stripe_customer_id: attempt.customerId,
      purchase_ref: attempt.paymentIntentId,
      charge_id: attempt.chargeId,
      product: attempt.product,
      amount_minor: attempt.amountMinor,
      currency: attempt.currency,
      succeeded: attempt.succeeded,
      refused_by: attempt.refusedBy,
      failure_code: attempt.failureCode,
      decline_code: attempt.declineCode,
      card_key: attempt.cardKey,
      cardholder_key: attempt.cardholderKey,
      card_brand: attempt.cardBrand,
      card_last4: attempt.cardLast4,
      outcome: decision.outcome,
      rule: decision.rule,
      steps: decision.steps,
      occurred_at: attempt.occurredAt,
    })
    .select(CHECK_COLUMNS)
    .single()
  // Written before, by this install: answer that row.
  if (error?.code === "23505") return findAttemptCheck(attempt.eventId)
  if (missing(error, "writing a payment attempt")) return null
  return checkOf(data as CheckRow, true)
}

/** The attempt this install already wrote for a Stripe event, or null. */
export async function findAttemptCheck(eventId: string): Promise<StoredCheck | null> {
  const { data, error } = await supabase
    .from("payment_checks")
    .select(CHECK_COLUMNS)
    .eq("stripe_event_id", eventId)
    .eq("runtime_env", getRuntimeEnv())
    .maybeSingle()
  if (missing(error, "reading a redelivered attempt") || !data) return null
  return checkOf(data as CheckRow, false)
}

/**
 * The last write of an attempt: its final decision, the lock it led to or ran
 * into (null: none), and the mark that nothing is left to do for its event.
 */
export async function settleCheck(
  checkId: string,
  decision: GuardDecision,
  lockId: string | null,
  now: Date = new Date(),
  only: "unsettled" | "unlocked" = "unsettled",
): Promise<void> {
  let write = supabase
    .from("payment_checks")
    .update({ outcome: decision.outcome, rule: decision.rule, steps: decision.steps, lock_id: lockId, settled_at: now.toISOString() })
    .eq("id", checkId)
    .eq("runtime_env", getRuntimeEnv())
  // An attempt of this event: never over what another delivery finished.
  // Another account's attempt: never over a lock it is already held under.
  write = only === "unsettled" ? write.is("settled_at", null) : write.is("lock_id", null)
  const { error } = await write
  missing(error, "settling an attempt")
}

/**
 * The decision of an attempt not settled yet, written BEFORE its lock is
 * placed: a redelivery then knows this attempt is the one that locked the
 * account, and finishes the lock instead of reading it as made under it.
 */
export async function recordDecision(checkId: string, decision: GuardDecision): Promise<void> {
  const { error } = await supabase
    .from("payment_checks")
    .update({ outcome: decision.outcome, rule: decision.rule, steps: decision.steps })
    .eq("id", checkId)
    .eq("runtime_env", getRuntimeEnv())
    .is("settled_at", null)
  missing(error, "recording an attempt's decision")
}

/** Has any attempt been settled under this lock? False for a lock nobody has announced yet. */
export async function lockHasChecks(lockId: string): Promise<boolean> {
  const { data, error } = await supabase.from("payment_checks").select("id").eq("lock_id", lockId).eq("kind", "attempt").limit(1)
  if (missing(error, "reading a lock's attempts")) return false
  return (data ?? []).length > 0
}

/** A request a lock refused: to buy `product`, or (null) to open the billing portal. */
export async function insertRequestCheck(userId: string, product: GuardProduct | null, decision: GuardDecision, lockId: string, now: Date = new Date()): Promise<void> {
  const { error } = await supabase.from("payment_checks").insert({
    user_id: userId,
    runtime_env: getRuntimeEnv(),
    livemode: takesLivePayments(),
    kind: "request",
    purchase_ref: `request:${randomUUID()}`,
    product,
    outcome: decision.outcome,
    steps: decision.steps,
    lock_id: lockId,
    occurred_at: now.toISOString(),
    settled_at: now.toISOString(),
  })
  missing(error, "writing a refused request")
}

/** Was a request of this account already refused under this lock since `since`? */
export async function requestRefusedSince(userId: string, lockId: string, since: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("payment_checks")
    .select("id")
    .eq("user_id", userId)
    .eq("lock_id", lockId)
    .eq("kind", "request")
    .gte("occurred_at", since)
    .limit(1)
  if (missing(error, "reading the refused requests")) return false
  return (data ?? []).length > 0
}

/** Also refuses spending under a lock already in force: the account paid on a page it had open before the lock. */
export async function freezeLock(lockId: string): Promise<void> {
  const { error } = await supabase.from("purchase_locks").update({ freeze_spending: true }).eq("id", lockId).is("released_at", null)
  missing(error, "freezing spending under a lock")
}

async function openLockRowsOf(userId: string): Promise<LockRow[]> {
  const { data, error } = await supabase
    .from("purchase_locks")
    .select(LOCK_COLUMNS)
    .eq("user_id", userId)
    .eq("runtime_env", getRuntimeEnv())
    .is("released_at", null)
  if (missing(error, "reading the account's lock")) return []
  return (data ?? []) as LockRow[]
}

/**
 * Locks the account from `at`, the moment of the attempt that called for it,
 * for `hours`: an attempt learned of late locks for what is left of that
 * time, not for a new span. One lock is open per account and install: a lock
 * whose time is up is closed first (released at its own end, by nobody), and
 * when a lock is already in force that one is answered with `created: false`.
 * Null when the table is not there yet.
 */
export async function createLock(
  userId: string,
  reason: LockRule,
  hours: number,
  freezeSpending: boolean,
  at: Date = new Date(),
  now: Date = at,
): Promise<{ readonly lock: OpenLock; readonly created: boolean } | null> {
  for (const row of await openLockRowsOf(userId)) {
    if (Date.parse(row.expires_at) > now.getTime()) return { lock: lockOf(row), created: false }
    const closed = await supabase.from("purchase_locks").update({ released_at: row.expires_at }).eq("id", row.id).is("released_at", null)
    missing(closed.error, "closing a lapsed lock")
  }
  const { data, error } = await supabase
    .from("purchase_locks")
    .insert({
      user_id: userId,
      runtime_env: getRuntimeEnv(),
      reason,
      locked_at: at.toISOString(),
      expires_at: lockEnd(at, hours).toISOString(),
      freeze_spending: freezeSpending,
    })
    .select(LOCK_COLUMNS)
    .single()
  if (error?.code === "23505") {
    // Another attempt of the same account locked it a moment ago: that lock stands.
    const [row] = await openLockRowsOf(userId)
    return row ? { lock: lockOf(row), created: false } : null
  }
  if (missing(error, "writing a lock")) return null
  return { lock: lockOf(data as LockRow), created: true }
}

/** Releases a lock still open. Answers the lock, or null when it was not open (or is another install's). */
export async function releaseLock(lockId: string, adminId: string, now: Date = new Date()): Promise<OpenLock | null> {
  const { data, error } = await supabase
    .from("purchase_locks")
    .update({ released_at: now.toISOString(), released_by: adminId })
    .eq("id", lockId)
    .eq("runtime_env", getRuntimeEnv())
    .is("released_at", null)
    .select(LOCK_COLUMNS)
  if (missing(error, "releasing a lock")) return null
  const [row] = (data ?? []) as LockRow[]
  return row ? lockOf(row) : null
}
