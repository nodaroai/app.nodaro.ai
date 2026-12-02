import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { isMissingTableError } from "../../lib/postgrest-errors.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { invalidateAccessBlocks } from "../../lib/access-blocks.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { recordAdminAction } from "../lib/admin-actions.js"
import {
  PURCHASE_OUTCOMES,
  buildPurchases,
  buyersOf,
  filterPurchases,
  withArrivals,
  type AccountRecord,
  type CheckRecord,
  type LockRecord,
} from "../billing/payment-guard/admin-view.js"
import { firstVisitsOf, type FirstVisit } from "../journey/first-visits.js"
import { releaseLock } from "../billing/payment-guard/store.js"
import { purchasePolicy, type PolicyVocabulary } from "../billing/payment-guard/policy.js"

/** The policy's own wording and chart, which the page draws the steps with; null while no policy is loaded. */
const vocabularyNow = (): PolicyVocabulary | null => purchasePolicy()?.vocabulary() ?? null

/**
 * Admin → Payment checks: every purchase with the path each of its payment
 * attempts took through the purchase-lock rules (ee/billing/payment-guard),
 * and the release of a lock.
 *
 * Plain admin gate, like the access controls: releasing a lock moves no money.
 * Blocking the account is the access routes' (`/v1/admin/users/:id/block`).
 *
 * This install's rows only: staging and production share the database.
 * Before migration 897 reaches it the list answers `ready: false`.
 */

const ADMIN_WRITE_LIMIT = { rateLimit: { max: 30, timeWindow: "1 minute" } }

/** The newest checks the page reads; past it the list says it was cut. */
const LIST_LIMIT = 3000
/** Rows asked per read: the API's own cap on one answer. */
const PAGE = 1000
const CHUNK = 100

const CHECK_COLUMNS =
  "id, user_id, kind, livemode, purchase_ref, product, amount_minor, currency, succeeded, refused_by, card_brand, card_last4, outcome, rule, steps, lock_id, occurred_at"
const LOCK_COLUMNS = "id, user_id, reason, locked_at, expires_at, released_at, freeze_spending"

const moment = z.string().refine((v) => Number.isFinite(Date.parse(v)), "Not a date")

const listQuery = z.object({
  from: moment.optional(),
  to: moment.optional(),
  outcome: z.enum(["all", ...PURCHASE_OUTCOMES]).optional(),
  q: z.string().trim().max(120).optional(),
})

const lockParams = z.object({ id: z.uuid().transform((s) => s.toLowerCase()) })

const chunks = <T>(items: readonly T[]): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK))
  return out
}

/**
 * The checks of a period, newest first, up to one past LIST_LIMIT (so the
 * caller can tell the list was cut). Null while the table is not there yet.
 *
 * Read a page at a time: the API answers at most a page of rows whatever limit
 * is asked, so one read would silently drop everything past it. Each page
 * starts at the oldest moment of the one before (rows of that same moment come
 * back again and are skipped by id), and the walk ends at a page that brings
 * nothing new.
 */
async function checksOf(from: string | null, to: string | null): Promise<CheckRecord[] | null> {
  const seen = new Set<string>()
  const checks: CheckRecord[] = []
  let upTo = to
  while (checks.length <= LIST_LIMIT) {
    let read = supabase
      .from("payment_checks")
      .select(CHECK_COLUMNS)
      .eq("runtime_env", getRuntimeEnv())
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(PAGE)
    if (from) read = read.gte("occurred_at", from)
    if (upTo) read = read.lte("occurred_at", upTo)
    const { data, error } = await read
    if (error) {
      if (isMissingTableError(error)) return null
      throw error
    }
    const fresh = ((data ?? []) as CheckRecord[]).filter((c) => !seen.has(c.id))
    if (fresh.length === 0) break
    for (const check of fresh) seen.add(check.id)
    checks.push(...fresh)
    upTo = fresh[fresh.length - 1]!.occurred_at
  }
  return checks
}

async function accountsOf(userIds: readonly string[]): Promise<Map<string, AccountRecord>> {
  const accounts = new Map<string, AccountRecord>()
  for (const ids of chunks(userIds)) {
    const { data, error } = await supabase.from("profiles").select("id, email, created_at").in("id", ids)
    if (error) throw error
    for (const row of (data ?? []) as AccountRecord[]) accounts.set(row.id, row)
  }
  return accounts
}

async function locksOf(lockIds: readonly string[]): Promise<Map<string, LockRecord>> {
  const locks = new Map<string, LockRecord>()
  for (const ids of chunks(lockIds)) {
    const { data, error } = await supabase.from("purchase_locks").select(LOCK_COLUMNS).in("id", ids)
    if (error) {
      if (isMissingTableError(error)) return locks
      throw error
    }
    for (const row of (data ?? []) as LockRecord[]) locks.set(row.id, row)
  }
  return locks
}

/** Where the buyers first came from; none when the visits cannot be read, which never fails the list. */
async function arrivalsOf(userIds: readonly string[], log: FastifyBaseLogger): Promise<ReadonlyMap<string, FirstVisit>> {
  try {
    return await firstVisitsOf(userIds)
  } catch (err) {
    log.warn({ err }, "[payment-checks] where the buyers came from could not be read; the list goes without it")
    return new Map()
  }
}

export async function adminPaymentChecksRoutes(app: FastifyInstance) {
  /**
   * GET /v1/admin/payment-checks — the purchases of a period, newest first.
   * `from` / `to` bound when the checks happened; `q` is part of an email or
   * the start of an amount; `outcome` narrows to one. `counts` are the
   * search's matches by outcome, before `outcome` narrows them. Each purchase
   * carries `arrival`: its buyer's first tracked visit (country, device,
   * channel, source), or null.
   */
  app.get("/v1/admin/payment-checks", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = listQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid filters" } })
    }
    const { from, to, outcome, q } = parsed.data
    try {
      const all = await checksOf(from ? new Date(from).toISOString() : null, to ? new Date(to).toISOString() : null)
      if (all === null) {
        return { data: { ready: false, purchases: [], counts: filterPurchases([], {}).counts, truncated: false, vocabulary: vocabularyNow() } }
      }
      const checks = all.slice(0, LIST_LIMIT)
      const [accounts, locks] = await Promise.all([
        accountsOf([...new Set(checks.map((c) => c.user_id))]),
        locksOf([...new Set(checks.map((c) => c.lock_id).filter((id): id is string => id !== null))]),
      ])
      const found = filterPurchases(buildPurchases(checks, accounts, locks), { q, outcome })
      const arrivals = await arrivalsOf(buyersOf(found.purchases), req.log)
      return {
        data: { ready: true, purchases: withArrivals(found.purchases, arrivals), counts: found.counts, truncated: all.length > LIST_LIMIT, vocabulary: vocabularyNow() },
      }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to list the payment checks")
    }
  })

  /** POST /v1/admin/purchase-locks/:id/release — end a lock now. 404 when it is not open (already released, lapsed away, or unknown). */
  app.post("/v1/admin/purchase-locks/:id/release", { preHandler: requireAdmin, config: ADMIN_WRITE_LIMIT }, async (req, reply) => {
    const params = lockParams.safeParse(req.params)
    if (!params.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid lock id" } })
    }
    try {
      const lock = await releaseLock(params.data.id, req.userId!)
      if (!lock) {
        return reply.status(404).send({ error: { code: "not_found", message: "This lock is not open." } })
      }
      invalidateAccessBlocks()
      await recordAdminAction(req, "purchase_lock_release", lock.userId, { lockId: lock.id, reason: lock.reason })
      return { data: { lockId: lock.id, userId: lock.userId, released: true } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to release the lock")
    }
  })
}
