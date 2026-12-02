import type { FastifyBaseLogger } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { isMissingFunctionError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { readInternalAccounts } from "../analytics/facts/refresh.js"
import type { FunnelRange } from "./account-funnel.js"

/**
 * What the admin funnel routes share (ee/routes/admin-journey.ts and
 * ee/routes/admin-funnel.ts): the range, the answer cache, the company's own
 * accounts, the "from when" side reads and the rule that a missing table or
 * function is an answer of `{ unavailable: true }`, never an error.
 */

const DEFAULT_RANGE_MS = 30 * 86_400_000
const MAX_RANGE_MS = 366 * 86_400_000
const FUNNEL_CACHE_MS = 60_000
const SINCE_CACHE_MS = 10 * 60_000
/** After a failed "from when" read, try again sooner. */
const SINCE_RETRY_MS = 60_000
const INTERNAL_CACHE_MS = 5 * 60_000

export const UNAVAILABLE = { unavailable: true } as const

/** Thrown when the tables or functions are not on this database yet; a route answers UNAVAILABLE. */
export class Unavailable extends Error {}

export const isoTime = z
  .string()
  .max(40)
  .refine((s) => Number.isFinite(Date.parse(s)), "Invalid time")

/** The range asked for, else the last 30 days; `null` when it is reversed or longer than a year. */
export function rangeOf(from: string | undefined, to: string | undefined, now: number): FunnelRange | null {
  const toMs = to ? Date.parse(to) : now
  const fromMs = from ? Date.parse(from) : toMs - DEFAULT_RANGE_MS
  const span = toMs - fromMs
  if (!(span > 0) || span > MAX_RANGE_MS) return null
  return {
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    previousFrom: new Date(fromMs - span).toISOString(),
  }
}

export async function rpcOrUnavailable<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (isMissingFunctionError(error) || isMissingTableError(error)) throw new Unavailable()
    throw new Error(error.message)
  }
  return data as T
}

const funnelCache = new Map<string, { readonly at: number; readonly value: unknown }>()
const sinceCache = new Map<string, { readonly until: number; readonly value: unknown }>()
const sinceInFlight = new Map<string, Promise<unknown>>()
let internalCache: { readonly at: number; readonly value: readonly string[] } | null = null

/** For tests. */
export function __clearFunnelCache(): void {
  funnelCache.clear()
  sinceCache.clear()
  sinceInFlight.clear()
  internalCache = null
}

/** One answer per key for a minute; at most 100 keys. */
export async function cachedFunnel(key: string, load: () => Promise<unknown>): Promise<unknown> {
  const hit = funnelCache.get(key)
  if (hit && Date.now() - hit.at < FUNNEL_CACHE_MS) return hit.value
  const value = await load()
  funnelCache.set(key, { at: Date.now(), value })
  if (funnelCache.size > 100) {
    const oldest = funnelCache.keys().next()
    if (!oldest.done) funnelCache.delete(oldest.value)
  }
  return value
}

/** The company's own account ids, read once every five minutes for every funnel key. */
export async function internalAccounts(): Promise<string[]> {
  if (internalCache && Date.now() - internalCache.at < INTERNAL_CACHE_MS) return [...internalCache.value]
  const value = await readInternalAccounts()
  internalCache = { at: Date.now(), value }
  return [...value]
}

/**
 * A "from when" side read: it barely moves, so it is read once every ten
 * minutes. A side field: a read that throws answers null (logged as `what`,
 * tried again after a minute), never fails the funnel it sits beside.
 */
export function sinceOnce<T>(name: string, log: FastifyBaseLogger, what: string, read: () => Promise<T | null>): Promise<T | null> {
  const hit = sinceCache.get(name)
  if (hit && Date.now() < hit.until) return Promise.resolve(hit.value as T | null)
  // Requests that arrive while the read is out share it: one read, and one warning if it fails.
  const pending = sinceInFlight.get(name)
  if (pending) return pending as Promise<T | null>
  const reading = (async () => {
    try {
      const value = await read()
      sinceCache.set(name, { until: Date.now() + SINCE_CACHE_MS, value })
      return value
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, what)
      sinceCache.set(name, { until: Date.now() + SINCE_RETRY_MS, value: null })
      return null
    } finally {
      sinceInFlight.delete(name)
    }
  })()
  sinceInFlight.set(name, reading)
  return reading
}
