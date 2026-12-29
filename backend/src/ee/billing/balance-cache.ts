import { supabase } from "../../lib/supabase.js"
import { BALANCE_FIGURE_COLUMNS, balanceFiguresOf, sameBalanceFigures, type BalanceFigures } from "./balance-figures.js"

/**
 * LEAF module: the in-memory credit-balance cache behind `GET /v1/user/credits`
 * (ee/routes/credits.ts), keyed by userId. It lives apart from the route so
 * the billing code that invalidates it after a credit mutation (credits.ts,
 * provision-credits, signup-grant, consent-record, pipeline credits) does not
 * load the route module and, through it, every estimate route it registers.
 * The route re-exports `invalidateBalanceCache`, so both paths share this one
 * Map.
 *
 * A cached answer is CHECKED WHEN IT IS READ: its credit figures are compared
 * with the account's own row, and an answer that no longer matches is not
 * served. Clearing the cache where credits move cannot do this. Credits move in
 * several processes (the API, each worker, the orchestrator), in database
 * triggers and in SQL functions, while this Map is the API process's own. The
 * check covers every one of them, a mover written tomorrow included, and adds
 * nothing to a charge. It costs one primary-key read per cached answer, and
 * saves the rest of the balance read (subscription, offers, limits, grants).
 *
 * The comparison is with the figures INSIDE the cached answer, never a time: a
 * slow balance read that stores an old answer after a charge is caught too.
 *
 * The per-user allowance of a deployment payer is not on the row either, so the
 * route reads it again for a cached answer (deployment-balance.ts).
 *
 * `invalidateBalanceCache` still matters for the rest of what the row does not
 * say (offers, the welcome state), which can otherwise be up to the TTL old.
 */
const BALANCE_CACHE_TTL_MS = 15_000 // 15 seconds

const balanceCache = new Map<string, { data: BalanceFigures; expiry: number }>()

/** The figures on the account's row now, or null when they could not be read. Never throws. */
async function readFigures(userId: string): Promise<BalanceFigures | null> {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select(BALANCE_FIGURE_COLUMNS)
      .eq("id", userId)
      .maybeSingle()
    if (error || !data) return null
    return balanceFiguresOf(data)
  } catch {
    return null
  }
}

/**
 * The cached answer, or null when there is none that may be served: nothing
 * cached, too old, the account's credits moved since, or the check could not be
 * made (an unchecked number is never served). There is no way to read the cache
 * without the check.
 */
export async function getCachedBalance(userId: string): Promise<BalanceFigures | null> {
  const entry = balanceCache.get(userId)
  if (!entry) return null
  if (Date.now() > entry.expiry) {
    balanceCache.delete(userId)
    return null
  }
  const now = await readFigures(userId)
  // Cleared or replaced while the row was being read: whoever did it knew more.
  if (!now || balanceCache.get(userId) !== entry) return null
  if (sameBalanceFigures(entry.data, now)) return entry.data
  balanceCache.delete(userId)
  return null
}

export function setCachedBalance(userId: string, data: BalanceFigures): void {
  balanceCache.set(userId, { data, expiry: Date.now() + BALANCE_CACHE_TTL_MS })
  if (balanceCache.size > 10_000) {
    const now = Date.now()
    for (const [k, v] of balanceCache) {
      if (now > v.expiry) balanceCache.delete(k)
    }
  }
}

/** Invalidate cached balance for a user (call after credit mutations) */
export function invalidateBalanceCache(userId: string): void {
  balanceCache.delete(userId)
}
