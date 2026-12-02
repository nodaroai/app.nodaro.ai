/**
 * Is this account locked for buying — by its own lock, or by the lock of an
 * account it is linked to?
 *
 * A locked buyer opens a fresh account and tries again, so a lock may also
 * hold for accounts that came from the same place. Which links count is the
 * deployment's policy (`policy.ts :: linkedLock`); this module gathers what it
 * reads: the asking account's sign-ups and what is on record of it, and every
 * account with a lock in force in this install with its sign-ups. Every
 * sign-up signal is handed over, whichever the policy reads.
 *
 * Never held by another account's lock, whatever the policy says: an account
 * that may not be blocked (an admin, an operator, the deployment's billing
 * account), so an admin trying the guard out from their own browser does not
 * lock themselves out.
 *
 * The answer is worked out when it is asked, never stored. It starts from the
 * locks in force (few), never from a search the asking account could flood.
 *
 * Fails open: when anything cannot be read, or the policy cannot answer, only
 * the account's own lock counts. A database hiccup must not refuse a real
 * customer's purchase.
 */
import { supabase } from "../../../lib/supabase.js"
import { blockRefusal } from "../../lib/account-blocking.js"
import { purchasePolicy, type AccountFacts, type LinkSignal, type LinkVia } from "./policy.js"
import { askPolicy } from "./sanitize.js"
import { accountFactsOf, anyOpenLock, openLocks, openLocksOf, type OpenLock } from "./store.js"

export type { LinkVia }

export interface PurchaseLockHit {
  readonly lock: OpenLock
  readonly via: "own" | LinkVia
}

/** The sign-up rows of one account that are read: an account claims once, rarely a few times. */
const OWN_SIGNAL_LIMIT = 5
/** The ids one query names at most. */
const ID_CHUNK = 100
/** No admin acts here: the id `blockRefusal` compares the account against. */
const NOBODY = "00000000-0000-0000-0000-000000000000"

const COLUMNS = "user_id, device_key, browser_key, ip_hash, cookie_key, domain_key, net_key_hash, created_at"

interface SignalRow {
  user_id: string
  device_key: string | null
  browser_key: string | null
  ip_hash: string | null
  cookie_key: string | null
  domain_key: string | null
  net_key_hash: string | null
  created_at: string
}

const signalOf = (r: SignalRow): LinkSignal => ({
  deviceKey: r.device_key,
  browserKey: r.browser_key,
  ipHash: r.ip_hash,
  cookieKey: r.cookie_key,
  domainKey: r.domain_key,
  netKeyHash: r.net_key_hash,
  createdAt: r.created_at,
})

/** These accounts' sign-up rows. Throws when they cannot be read. */
async function signupsOf(userIds: readonly string[], limitEach: number | null): Promise<SignalRow[]> {
  const rows: SignalRow[] = []
  for (let i = 0; i < userIds.length; i += ID_CHUNK) {
    let read = supabase.from("signup_signals").select(COLUMNS).eq("source", "claim").in("user_id", userIds.slice(i, i + ID_CHUNK)).order("created_at", { ascending: false })
    if (limitEach !== null) read = read.limit(limitEach)
    const { data, error } = await read
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as SignalRow[]))
  }
  return rows
}

async function linkedLock(userId: string, now: Date): Promise<PurchaseLockHit | null> {
  const policy = purchasePolicy()
  if (!policy) return null
  const locks = (await openLocks(now)).filter((lock) => lock.userId !== userId)
  if (locks.length === 0) return null
  const mine = await signupsOf([userId], OWN_SIGNAL_LIMIT)
  if (mine.length === 0) return null
  // What is on record of the asking account, read only once there is a lock it could be linked to.
  const facts: AccountFacts = await accountFactsOf(userId)
  const theirs = new Map<string, LinkSignal[]>()
  for (const row of await signupsOf([...new Set(locks.map((l) => l.userId))], null)) theirs.set(row.user_id, [...(theirs.get(row.user_id) ?? []), signalOf(row)])

  const hit = askPolicy("linkedLock", () =>
    policy.linkedLock({
      asker: { signals: mine.map(signalOf), facts },
      candidates: locks.map((lock) => ({ lock: { id: lock.id, userId: lock.userId, lockedAt: lock.lockedAt }, signals: theirs.get(lock.userId) ?? [] })),
      now: now.toISOString(),
    }),
  )
  if (!hit) return null
  const lock = typeof hit.lockId === "string" ? locks.find((l) => l.id === hit.lockId) : undefined
  return lock && typeof hit.via === "string" ? { lock, via: hit.via } : null
}

export async function findPurchaseLock(userId: string, now: Date = new Date()): Promise<PurchaseLockHit | null> {
  if (!(await anyOpenLock(now))) return null
  const [own] = await openLocksOf([userId], now)
  if (own) return { lock: own, via: "own" }
  try {
    const hit = await linkedLock(userId, now)
    if (!hit) return null
    return (await blockRefusal(NOBODY, userId)) === null ? hit : null
  } catch (err) {
    console.warn("[payment-guard] the linked-account question could not be answered:", (err as Error).message)
    return null
  }
}

/**
 * The lock that refuses this account's purchases now, or null. Never throws:
 * when the lock cannot be read the purchase goes on, since refusing every
 * purchase on a database hiccup would cost more than one missed lock.
 */
export async function purchaseLockOf(userId: string): Promise<PurchaseLockHit | null> {
  try {
    return await findPurchaseLock(userId)
  } catch (err) {
    console.error("[payment-guard] the purchase lock could not be read, the purchase goes on:", (err as Error).message)
    return null
  }
}
