import { acquireLease, releaseLease, renewLease } from "../../lib/redis-lease.js"

/**
 * Work that one process does at a time, and that a process which died in the
 * middle of gives up within minutes: its place is taken for a short time and
 * renewed while the work goes on.
 */

const TTL_MS = 10 * 60_000
const RENEW_MS = 2 * 60_000

export interface LeaseDeps {
  readonly acquire?: typeof acquireLease
  readonly renew?: typeof renewLease
  readonly release?: typeof releaseLease
  /** Calls something again and again; what it gives back stops it. */
  readonly every?: (ms: number, call: () => void) => () => void
  /** Told once the place is taken, before the work begins. */
  readonly taken?: () => void
}

function callEvery(ms: number, call: () => void): () => void {
  const timer = setInterval(call, ms)
  timer.unref()
  return () => clearInterval(timer)
}

export interface Done<T> {
  readonly value: T
}

/**
 * Does the work, unless it is being done or was: null then.
 *
 * `keepMs`: for how long nobody does it again once it was done; null = the
 * place is given back. Work that fails gives its place back.
 */
export async function leased<T>(key: string, work: () => Promise<T>, keepMs: (value: T) => number | null, deps: LeaseDeps = {}): Promise<Done<T> | null> {
  const token = await (deps.acquire ?? acquireLease)(key, TTL_MS)
  if (!token) return null
  deps.taken?.()
  const stop = (deps.every ?? callEvery)(RENEW_MS, () => {
    // A renewal that did not get through is tried again before the place runs out.
    void (deps.renew ?? renewLease)(key, token, TTL_MS).catch((err: unknown) => console.warn(`[analytics] a place could not be kept: ${err instanceof Error ? err.message : String(err)}`))
  })
  let keep: number | null = null
  try {
    const value = await work()
    keep = keepMs(value)
    return { value }
  } finally {
    stop()
    if (keep === null) await (deps.release ?? releaseLease)(key, token)
    else await (deps.renew ?? renewLease)(key, token, keep)
  }
}
