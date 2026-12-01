/**
 * Who is blocked — accounts and networks — as ONE in-memory snapshot per
 * process, read on every authenticated request and before any spend.
 *
 * A SUSPENDED ACCOUNT IS A BLOCKED ONE UNTIL ITS END. A suspension (migration
 * 589, a measure under the repeat-infringer policy) refuses the account
 * exactly as a block does, with the same answer, until it ends or is lifted.
 * The snapshot keeps each suspension's end and checks it at every question,
 * so a suspension ends on time in every process, between reads too; a lift
 * reaches the other processes at their next read, as an unblock does.
 *
 * A PURCHASE LOCK MAY FREEZE SPENDING (migration 897). An account whose lock
 * freezes spending keeps signing in and reading, and reserves nothing until
 * the lock ends or an admin releases it: the reserve sites' refusal below
 * answers for it with its own code, `spending_paused`. Sign-in is never
 * refused for it (`isUserBlocked` does not know of it).
 *
 * WHY A SNAPSHOT AND NOT A PER-USER READ. A block is rare and the list is
 * short; the check is not. Loading the whole list every 30 s costs two queries
 * per process regardless of traffic, where a per-user read would cost one per
 * active user per TTL. Stale-while-refresh: a request never waits for a refresh
 * except the very first one in a process (bounded at 3 s).
 *
 * WHY 30 s IS THE LAG. An admin's block invalidates THIS process at once; every
 * other process (the other replicas, the orchestrator and workers) sees it at
 * its next refresh. Staging and production keep separate Redis but share the
 * database, so the database is the only channel both see.
 *
 * TABLES THAT ARE NOT THERE YET. Migrations reach the database only on a push
 * to main, so staging runs this code for days before 458 exists. A missing
 * table before the first successful load means "nothing is blocked" (re-probed
 * every 5 min, quietly); after a successful load, any failure keeps the last
 * good list rather than lifting every block on a database hiccup.
 *
 * Inert unless `hasAdmin()`: only an edition with an admin panel can create a
 * block, so Community never queries the tables.
 */

import { supabase } from "./supabase.js"
import { hasAdmin } from "./config.js"
import { isMissingTableError } from "./postgrest-errors.js"
import { compileCidrList, networkKey, type CidrMatcher } from "./ip-address.js"
import { networkHash } from "./client-address.js"
import { ReserveRpcError, mapReserveError, type MappedReserveError } from "./reserve-errors.js"
import { getRuntimeEnv } from "./runtime-env.js"

/** The one answer a blocked caller gets — account or network, deliberately the
 *  same: separate codes would tell a farmer which signal to change. */
export const ACCESS_BLOCKED_CODE = "access_blocked"
export const ACCESS_BLOCKED_BODY = {
  error: {
    code: ACCESS_BLOCKED_CODE,
    message: "Access has been blocked. If you think this is a mistake, contact support.",
  },
} as const

const REFRESH_MS = 30_000
const NOT_READY_RETRY_MS = 5 * 60_000
const FIRST_LOAD_LIMIT_MS = 3_000
/**
 * A read that never answers must not wedge the snapshot: while one is in
 * flight no refresh starts, so a hung query would freeze this process on the
 * list it had (and make every first check wait). Past this it is a failed read.
 */
const LOAD_TIMEOUT_MS = 10_000
/** PostgREST's row cap: an unpaged read silently stops at it. */
const PAGE = 1000

interface Snapshot {
  users: ReadonlySet<string>
  /** Suspended accounts (migration 589), each with when its suspension ends (ms). */
  suspendedUntil: ReadonlyMap<string, number>
  /** Quietly stopped accounts (migration 505): their jobs are accepted and never run. */
  quietUsers: ReadonlySet<string>
  /** Accounts whose spending a purchase lock froze (migration 897), each with when the lock ends (ms). */
  frozenUntil: ReadonlyMap<string, number>
  networkHashes: ReadonlySet<string>
  ranges: CidrMatcher
  /** False until the tables have been read once (missing schema, or no read yet). */
  ready: boolean
  loadedAt: number
}

const EMPTY_RANGES = compileCidrList([])

/** The lists before any read has answered: nobody is blocked, stopped or frozen. */
const NOTHING_BLOCKED = {
  users: new Set<string>(),
  suspendedUntil: new Map<string, number>(),
  quietUsers: new Set<string>(),
  frozenUntil: new Map<string, number>(),
  networkHashes: new Set<string>(),
  ranges: EMPTY_RANGES,
  ready: false,
} as const

let snapshot: Snapshot | null = null
let inflight: Promise<void> | null = null
let everLoaded = false
let lastWarnAt = 0
/** Set by an admin change in THIS process: the next check waits for the re-read. */
let mustAwait = false

type PageQuery = (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { code?: string | null; message?: string } | null }>

/**
 * Every row, a page at a time, until a page comes back EMPTY. Stopping on a
 * short page would trust that the server's page is PAGE rows: a PostgREST
 * `max-rows` set lower answers short pages and would silently drop every
 * block past the first one. The next page starts after the rows actually
 * returned, for the same reason.
 */
async function readAll<T>(query: PageQuery): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; ) {
    const { data, error } = await query(from, from + PAGE - 1)
    if (error) throw error
    const page = (data ?? []) as T[]
    if (page.length === 0) return rows
    rows.push(...page)
    from += page.length
  }
}

async function readLists(): Promise<{
  users: Array<{ user_id: string }>
  nets: Array<{ network_hash: string | null; cidr: string | null }>
}> {
  const users = await readAll<{ user_id: string }>((from, to) =>
    supabase.from("account_blocks").select("user_id").order("user_id").range(from, to),
  )
  const nets = await readAll<{ network_hash: string | null; cidr: string | null }>((from, to) =>
    supabase
      .from("blocked_networks")
      .select("network_hash, cidr")
      .gt("expires_at", new Date().toISOString())
      .order("id")
      .range(from, to),
  )
  return { users, nets }
}

interface QuietStopListRow {
  user_id: string
  /** The account's standing, embedded through the user_id foreign key; absent on a read that did not join it. */
  profiles?: { tier?: string | null; topup_credits?: number | null } | null
}

/**
 * A quiet stop holds FREE credits only (owner's rule, 2026-10-13): an account
 * on a paid tier, or one holding purchased credits, is never held — whatever
 * the table says. The purchase path also deletes the row
 * (`releaseQuietStopOnPurchase`); this is the guard for a stop placed on an
 * account that was already paying, or a purchase the webhook missed.
 */
function isPayingAccount(p: QuietStopListRow["profiles"]): boolean {
  if (!p) return false
  const tier = (p.tier ?? "free").toLowerCase()
  return tier !== "free" || (p.topup_credits ?? 0) > 0
}

/**
 * The quiet stops, read on their own: migration 505 lands AFTER 458, so for a
 * while a database has the block tables and not this one. A missing table here
 * must not fail the whole load — that would lift every account block on
 * staging until the migration reaches production. Paying accounts are left
 * out (`isPayingAccount`).
 */
async function readQuietStops(): Promise<string[]> {
  try {
    const rows = await readAll<QuietStopListRow>((from, to) =>
      supabase
        .from("quiet_stops")
        .select("user_id, profiles!quiet_stops_user_id_fkey(tier, topup_credits)")
        .order("user_id")
        .range(from, to),
    )
    return rows.filter((r) => !isPayingAccount(r.profiles)).map((r) => r.user_id)
  } catch (err) {
    if (isMissingTableError(err as { code?: string | null })) return []
    throw err
  }
}

/**
 * The suspensions in force (migration 589, on 588's measures): each account
 * with when its suspension ends. Read on their own, like the quiet stops: a
 * database without the measures' table yet (staging runs ahead of 588) has
 * none, and must not fail the load, which would lift every account block.
 * One suspension is in force per account at a time (588's lock); the latest
 * end wins should a read ever meet two.
 */
async function readSuspensions(): Promise<Map<string, number>> {
  try {
    const rows = await readAll<{ user_id: string; ends_at: string }>((from, to) =>
      supabase
        .from("account_sanctions")
        .select("user_id, ends_at")
        .eq("kind", "suspended")
        .is("lifted_at", null)
        .gt("ends_at", new Date().toISOString())
        .not("user_id", "is", null)
        .order("id")
        .range(from, to),
    )
    const ends = new Map<string, number>()
    for (const row of rows) {
      const end = Date.parse(row.ends_at)
      if (Number.isFinite(end) && end > (ends.get(row.user_id) ?? 0)) ends.set(row.user_id, end)
    }
    return ends
  } catch (err) {
    if (isMissingTableError(err as { code?: string | null })) return new Map()
    throw err
  }
}

/**
 * The spending freezes in force (migration 897): a purchase lock placed on an
 * account that freezes spending refuses it until the lock ends or an admin
 * releases it. Only this install's locks count, since staging and
 * production share the accounts. Read on its own, like the suspensions: a
 * database without the table yet has none, and must not fail the load.
 */
async function readSpendingFreezes(): Promise<Map<string, number>> {
  try {
    const rows = await readAll<{ user_id: string; expires_at: string }>((from, to) =>
      supabase
        .from("purchase_locks")
        .select("user_id, expires_at")
        .eq("runtime_env", getRuntimeEnv())
        .eq("freeze_spending", true)
        .is("released_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("id")
        .range(from, to),
    )
    const ends = new Map<string, number>()
    for (const row of rows) {
      const end = Date.parse(row.expires_at)
      if (Number.isFinite(end) && end > (ends.get(row.user_id) ?? 0)) ends.set(row.user_id, end)
    }
    return ends
  } catch (err) {
    if (isMissingTableError(err as { code?: string | null })) return new Map()
    throw err
  }
}

/** The read, or a failure once LOAD_TIMEOUT_MS has passed without an answer. */
function withinLoadTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${LOAD_TIMEOUT_MS / 1000} s`)), LOAD_TIMEOUT_MS)
    ;(timer as { unref?: () => void }).unref?.()
  })
  // An abandoned read may still fail later: that must not surface as an
  // unhandled rejection, which ends a Node process.
  work.catch(() => {})
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

async function load(): Promise<void> {
  try {
    const [{ users, nets }, quiet, suspended, frozen] = await withinLoadTimeout(
      Promise.all([readLists(), readQuietStops(), readSuspensions(), readSpendingFreezes()]),
    )
    snapshot = {
      users: new Set(users.map((u) => u.user_id)),
      suspendedUntil: suspended,
      quietUsers: new Set(quiet),
      frozenUntil: frozen,
      networkHashes: new Set(nets.map((n) => n.network_hash).filter((h): h is string => typeof h === "string")),
      ranges: compileCidrList(nets.map((n) => n.cidr).filter((c): c is string => typeof c === "string")),
      ready: true,
      loadedAt: Date.now(),
    }
    everLoaded = true
  } catch (err) {
    const missing = isMissingTableError(err as { code?: string | null })
    if (missing && !everLoaded) {
      snapshot = { ...NOTHING_BLOCKED, loadedAt: Date.now() }
      return
    }
    // Keep the last good list; try again soon. With none at all, nothing is
    // blocked until a read succeeds — a database outage stops everything else
    // anyway, and refusing every request on top of it would not help anyone.
    snapshot = snapshot
      ? { ...snapshot, loadedAt: Date.now() - REFRESH_MS + 5_000 }
      : { ...NOTHING_BLOCKED, loadedAt: Date.now() - NOT_READY_RETRY_MS + 5_000 }
    if (Date.now() - lastWarnAt > 60_000) {
      lastWarnAt = Date.now()
      console.warn("[access-blocks] could not read the block lists:", (err as { message?: string })?.message ?? err)
    }
  }
}

/**
 * Start a read, AFTER any read already running: a read that began before an
 * admin's write may return the old list, so an invalidation queues a fresh one
 * behind it rather than waiting on it.
 */
function startLoad(): Promise<void> {
  const prior = inflight ?? Promise.resolve()
  const next: Promise<void> = prior.then(load, load).finally(() => {
    if (inflight === next) inflight = null
  })
  inflight = next
  return next
}

function isStale(s: Snapshot | null): boolean {
  if (!s) return true
  return Date.now() - s.loadedAt >= (s.ready ? REFRESH_MS : NOT_READY_RETRY_MS)
}

async function current(): Promise<Snapshot | null> {
  if (!hasAdmin()) return null
  if (isStale(snapshot) && !inflight) startLoad()
  if ((!snapshot || mustAwait) && inflight) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([inflight, new Promise((resolve) => (timer = setTimeout(resolve, FIRST_LOAD_LIMIT_MS)))])
    clearTimeout(timer)
    mustAwait = false
  }
  return snapshot
}

/** Whether the account's suspension, as last read, still runs: its end is checked now, not when it was read. */
function suspendedNow(s: Snapshot, userId: string): boolean {
  return (s.suspendedUntil.get(userId) ?? 0) > Date.now()
}

/** How many of the suspensions last read still run. */
function suspensionsRunning(s: Snapshot): number {
  const now = Date.now()
  return [...s.suspendedUntil.values()].filter((end) => end > now).length
}

/**
 * Is this account blocked, or suspended until a moment still ahead? One
 * answer for both (see the module comment). Never true on an edition without
 * an admin panel.
 */
export async function isUserBlocked(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const s = await current()
  if (!s) return false
  return s.users.has(userId) || suspendedNow(s, userId)
}

/**
 * How long a worker leaves a quietly stopped account's job in the queue before
 * looking at it again. A release is seen at the next look; the job then runs
 * with the payload it was queued with.
 */
export const QUIET_STOP_RECHECK_MS = 10 * 60_000

/**
 * Is this account quietly stopped? Its jobs are created and charged like
 * anyone's and the workers leave them in the queue (`video-worker.ts`,
 * `render-worker.ts`); the never-started sweep leaves them alone. Never true
 * on an edition without an admin panel.
 */
export async function isUserQuietStopped(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const s = await current()
  return s?.quietUsers.has(userId) ?? false
}

/** Is any account blocked or suspended at all? Lets a caller skip a read when none is. */
export async function anyUserBlocked(): Promise<boolean> {
  const s = await current()
  if (!s) return false
  return s.users.size > 0 || suspensionsRunning(s) > 0
}

/** Is this client address inside a live network block? */
export async function isAddressBlocked(address: string | null | undefined): Promise<boolean> {
  if (!address) return false
  const s = await current()
  if (!s) return false
  if (s.ranges.matches(address)) return true
  if (s.networkHashes.size === 0) return false
  const key = networkKey(address)
  return key !== null && s.networkHashes.has(networkHash(key))
}

/**
 * Every reserve site calls this FIRST (`__tests__/access-blocks-totality.test.ts`
 * fails the build on one that does not): a blocked account reserves nothing,
 * on any lane, and the refusal is the reserve vocabulary's own
 * (`ACCOUNT_BLOCKED` → 403 `access_blocked`), so each site's existing catch
 * already answers it.
 */
export async function refuseBlockedReservation(userId: string | null | undefined): Promise<void> {
  if (await isUserBlocked(userId)) {
    throw new ReserveRpcError("ACCOUNT_BLOCKED", "ACCOUNT_BLOCKED: reservation refused for a blocked account")
  }
  if (await isSpendingFrozen(userId)) {
    throw new ReserveRpcError("SPENDING_PAUSED", "SPENDING_PAUSED: reservation refused while a purchase lock freezes spending")
  }
}

/** The same refusal for the lanes that answer `{ ok: false }` instead of throwing. */
export async function blockedReservationRefusal(userId: string | null | undefined): Promise<MappedReserveError | null> {
  if (await isUserBlocked(userId)) return mapReserveError(new ReserveRpcError("ACCOUNT_BLOCKED", "ACCOUNT_BLOCKED"))
  if (await isSpendingFrozen(userId)) return mapReserveError(new ReserveRpcError("SPENDING_PAUSED", "SPENDING_PAUSED"))
  return null
}

/**
 * Is this account's spending frozen by a purchase lock still in force? Such an
 * account signs in and reads as before; it reserves nothing, with the answer a
 * blocked account gets, until the lock ends or an admin releases it. The end
 * is checked now, not when it was read. Never true on an edition without an
 * admin panel.
 */
export async function isSpendingFrozen(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const s = await current()
  return (s?.frozenUntil.get(userId) ?? 0) > Date.now()
}

/**
 * After an admin change: this process re-reads now, and the next check waits
 * for it — the admin's own process enforces at once, the others within one
 * refresh.
 */
export function invalidateAccessBlocks(): void {
  if (!hasAdmin()) return
  if (snapshot) snapshot = { ...snapshot, loadedAt: 0 }
  mustAwait = true
  startLoad()
}

/** For the admin page: how big, how fresh, and whether the tables exist yet. */
export async function accessBlocksStatus(): Promise<{
  ready: boolean
  users: number
  suspended: number
  networks: number
  quiet: number
  loadedAt: string | null
}> {
  const s = await current()
  if (!s) return { ready: false, users: 0, suspended: 0, networks: 0, quiet: 0, loadedAt: null }
  return {
    ready: s.ready,
    users: s.users.size,
    suspended: suspensionsRunning(s),
    networks: s.networkHashes.size + s.ranges.size,
    quiet: s.quietUsers.size,
    loadedAt: s.ready ? new Date(s.loadedAt).toISOString() : null,
  }
}

/** Test hook. */
export function __resetAccessBlocksForTests(): void {
  snapshot = null
  inflight = null
  everLoaded = false
  lastWarnAt = 0
  mustAwait = false
}
