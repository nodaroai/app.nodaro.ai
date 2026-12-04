/**
 * A one-row version number that the DATABASE moves on every write of a table
 * (a statement trigger), read the same way by every in-memory cache of that
 * table: the one check a cache makes before trusting what it holds.
 *
 * Why. The API, each worker and each replica share one database but not
 * memory. A cache that only waited out its TTL kept serving the old value for
 * up to its TTL after a save made through another process.
 *
 * How. The version row is moved by a trigger on every statement that writes
 * the table, so no writer can forget it. A cache remembers the version it was
 * read at (read BEFORE its rows, so new rows can never be filed under an old
 * number: at worst it reads once more) and reads again when the number moved.
 *
 * Cost. One primary-key read per process per {@link ROW_VERSION_MEMO_MS},
 * shared by every concurrent caller and every cache of that table; the rows
 * themselves are read again only when the version moved. The process that
 * saved drops its caches at once (`forget`).
 *
 * Failure. A version that cannot be read (no table yet: staging runs dev code
 * on the production database before a migration reaches main; an error; a
 * hang past {@link ROW_VERSION_READ_TIMEOUT_MS}; any answer that is not a
 * whole number) reads as null, and a cache then trusts what it holds until
 * its own TTL, exactly as before the version existed. Logged once per run of
 * failures, never per call. An unreadable answer is remembered for the memo
 * window like a readable one, so a database without the table costs the same
 * one read per second, never a read (or a timeout) per lookup. A read past its
 * time limit is aborted, never left running.
 *
 * In the background (`readInBackground`, the price list's): once a version is
 * known, a caller is answered at once with the last one known, and a stale
 * one is read again behind it; the caller after that read sees the new
 * number. Only the first read, and the one after `forget`, is waited for. A
 * lookup on the charge path is then never held up by the version read.
 *
 * Instances: app_settings (app-settings-version.ts, migration 605) and
 * model_pricing (ee/billing/model-pricing-version.ts, migration 901).
 */
import { supabase } from "./supabase.js"

/** How long a process trusts a version it read: how soon a save made elsewhere is seen. */
export const ROW_VERSION_MEMO_MS = 1_000

/** A version read slower than this counts as unreadable: the caller is not held up by a slow database. */
export const ROW_VERSION_READ_TIMEOUT_MS = 1_500

export interface RowVersion {
  /** The current version, or null when it cannot be read. Never throws. */
  version(): Promise<number | null>
  /**
   * True when the table may have changed since a cache read it at `readAt`
   * (the version it took before reading its rows). False while the version
   * cannot be read: the cache's own TTL decides then. A cache read while the
   * version was unreadable (`readAt` null) is read again once it can be read.
   */
  changedSince(readAt: number | null): Promise<boolean>
  /** This process wrote the table: the next check reads the version at once. */
  forget(): void
}

export interface RowVersionOptions {
  /** The one-row version table (`id = 1`, `version`). */
  readonly table: string
  /** The log prefix, e.g. `[app-settings]`. */
  readonly logTag: string
  /** What falls back to its TTL when the version cannot be read, for the log line. */
  readonly caches: string
  /** Answer with the last version known and read a stale one again behind it (see the module comment). */
  readonly readInBackground?: boolean
}

/** `work`'s answer, or null past `ms`: then its signal is aborted, so the read does not run on. */
function withTimeout<T>(work: (signal: AbortSignal) => PromiseLike<T>, ms: number): Promise<T | null> {
  const controller = new AbortController()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, ms)
    const settle = (value: T | null) => {
      clearTimeout(timer)
      resolve(value)
    }
    try {
      Promise.resolve(work(controller.signal)).then(settle, () => settle(null))
    } catch {
      settle(null)
    }
  })
}

/** The version row's read, aborted by `signal` (a client without `abortSignal` is read without it). */
function versionQuery(table: string, signal: AbortSignal) {
  const query = supabase.from(table).select("version").eq("id", 1)
  return (typeof query.abortSignal === "function" ? query.abortSignal(signal) : query).maybeSingle()
}

/** One table's version reader, with its own memo, in-flight read and "logged once" flag. */
export function createRowVersion(options: RowVersionOptions): RowVersion {
  /** The last answer, unreadable (null) included, and when it was read. */
  let memo: { version: number | null; at: number } | null = null
  let inflight: Promise<number | null> | null = null
  /** Moves with every `forget`: a read it overtook is used once, never remembered. */
  let generation = 0
  let unreadableLogged = false

  async function readVersion(): Promise<number | null> {
    const answer = await withTimeout((signal) => versionQuery(options.table, signal), ROW_VERSION_READ_TIMEOUT_MS)
    const result = answer as { data?: unknown; error?: { message?: string } | null } | null
    const version = result && !result.error ? (result.data as { version?: unknown } | null)?.version : undefined
    if (typeof version === "number" && Number.isSafeInteger(version)) {
      unreadableLogged = false
      return version
    }
    if (!unreadableLogged) {
      unreadableLogged = true
      const why = result?.error?.message ?? (result === null ? "no answer in time" : "no version row")
      console.warn(`${options.logTag} could not read ${options.table} (${why}); ${options.caches} fall back to their TTL`)
    }
    return null
  }

  async function version(): Promise<number | null> {
    if (memo && Date.now() - memo.at < ROW_VERSION_MEMO_MS) return memo.version
    if (options.readInBackground && memo) {
      // The last version known now; the stale one is read again behind this answer.
      if (!inflight) void readAgain().catch(() => undefined)
      return memo.version
    }
    return readAgain()
  }

  /** One read of the version, shared by every caller while it runs; remembered unless a `forget` overtook it. */
  async function readAgain(): Promise<number | null> {
    if (inflight) return inflight
    const before = generation
    const read = readVersion().then((v) => {
      if (generation === before) memo = { version: v, at: Date.now() }
      return v
    })
    inflight = read
    try {
      return await read
    } finally {
      if (inflight === read) inflight = null
    }
  }

  return {
    version,
    async changedSince(readAt) {
      const current = await version()
      if (current === null) return false
      return current !== readAt
    },
    forget() {
      generation += 1
      memo = null
      inflight = null
    },
  }
}
