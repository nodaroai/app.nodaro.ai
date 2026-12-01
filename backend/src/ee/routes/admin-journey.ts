import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { requireAdminInApp } from "../middleware/require-admin-in-app.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { readInternalAccounts } from "../analytics/facts/refresh.js"
import {
  buildAccountFunnelView,
  isProductSlug,
  MAX_PRODUCT_LENGTH,
  stepsSinceOf,
  type FunnelRange,
  type StepsSince,
} from "../journey/account-funnel.js"
import { estimatedQueries } from "../journey/estimated-queries.js"
import { buildFunnelView, type ChannelMixRow, type FunnelRpcAnswer } from "../journey/funnel.js"
import {
  buildUserJourney,
  wantsEstimatedQueries,
  type EventRow,
  type PageviewRow,
  type ProfileRow,
  type SessionRow,
} from "../journey/user-journey.js"

/**
 * The admin panel's reads of the acquisition journey (migrations 795, 796).
 *
 * GET /v1/admin/users/:id/journey   one account: how it arrived, what it
 *   searched (exact only from the ad's own term; an estimate from Search
 *   Console for an organic Google arrival), where and on what, how long it
 *   took, and every visit with its pages and product steps.
 * GET /v1/admin/journey/funnel      visitors → signed up → free credits →
 *   first generation → checkout → paid over a range, filtered by channel,
 *   source, campaign and landing page; the biggest drop; three channel cards;
 *   and from when visits are recorded (`visitsSince`).
 * GET /v1/admin/journey/accounts    every account that signed up in a range
 *   (migration 891), the company's own left out: how many reached each step
 *   within 7, 14 or 30 days and ever, per sign-up week too, optionally of one
 *   product; from when each step read from the journey is counted
 *   (`stepsSince`), and how many accounts have not had the whole window yet.
 * GET /v1/admin/journey/touches     the first- and last-touch channel of up to
 *   200 accounts, for the Users table.
 *
 * Admins only; the routes write nothing. Before the tables reach the
 * database every route answers `{ unavailable: true }` and the page says the
 * data is not there yet.
 */

export const MAX_SESSIONS = 50
export const MAX_PAGEVIEWS = 1000
export const MAX_EVENTS = 300
export const MAX_TOUCH_IDS = 200
const DEFAULT_RANGE_MS = 30 * 86_400_000
const MAX_RANGE_MS = 366 * 86_400_000
const FUNNEL_CACHE_MS = 60_000
const VISITS_SINCE_CACHE_MS = 10 * 60_000
/** After a failed read of the first visit, try again sooner. */
const VISITS_SINCE_RETRY_MS = 60_000
const INTERNAL_CACHE_MS = 5 * 60_000

const SESSION_COLUMNS =
  "id, started_at, last_seen_at, site, landing_path, referrer_host, utm_source, utm_medium, utm_campaign, utm_term, gclid, click_id_kind, channel, source, country, device, pageview_count"
const PROFILE_COLUMNS = "id, email, created_at, first_touch_channel, first_touch_at"
const LAST_TOUCH_COLUMNS = ", last_touch_channel, last_touch_at"

const SLUG = /^[a-z][a-z-]{0,39}$/
const UNAVAILABLE = { unavailable: true } as const

const userParams = z.object({ id: z.uuid() })

const isoTime = z
  .string()
  .max(40)
  .refine((s) => Number.isFinite(Date.parse(s)), "Invalid time")

const funnelQuery = z.object({
  from: isoTime.optional(),
  to: isoTime.optional(),
  channel: z
    .string()
    .max(400)
    .transform((s) => [...new Set(s.split(",").map((c) => c.trim()).filter((c) => c.length > 0))])
    .pipe(z.array(z.string().regex(SLUG)).max(14))
    .optional(),
  source: z.string().trim().min(1).max(120).optional(),
  campaign: z.string().trim().min(1).max(120).optional(),
  landing: z.string().trim().min(1).max(300).optional(),
})

const accountsQuery = z.object({
  from: isoTime.optional(),
  to: isoTime.optional(),
  window: z.enum(["7", "14", "30"]).default("7").transform(Number),
  // Empty is every product: what the page sends with none picked.
  product: z
    .string()
    .trim()
    .max(MAX_PRODUCT_LENGTH)
    .refine((s) => s.length === 0 || isProductSlug(s), "Invalid product")
    .transform((s) => (s.length > 0 ? s : null))
    .optional(),
})

const touchesQuery = z.object({
  ids: z
    .string()
    .min(1)
    .transform((s) => s.split(",").map((p) => p.trim().toLowerCase()).filter((p) => p.length > 0))
    .pipe(z.array(z.uuid()).min(1).max(MAX_TOUCH_IDS)),
})

class Unavailable extends Error {}

function unavailableOn(error: { code?: string | null } | null): void {
  if (error && (isMissingTableError(error) || isMissingColumnError(error))) throw new Unavailable()
}

/** The profile, with last touch when migration 795 has added it. */
async function readProfile(id: string): Promise<ProfileRow | null> {
  const full = await supabase.from("profiles").select(PROFILE_COLUMNS + LAST_TOUCH_COLUMNS).eq("id", id).maybeSingle()
  if (!full.error) return (full.data as ProfileRow | null) ?? null
  if (!isMissingColumnError(full.error)) throw new Error(full.error.message)
  const base = await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", id).maybeSingle()
  if (base.error) throw new Error(base.error.message)
  return (base.data as ProfileRow | null) ?? null
}

async function readJourneyRows(userId: string) {
  const sessionsRes = await supabase
    .from("visitor_sessions")
    .select(SESSION_COLUMNS)
    .eq("user_id", userId)
    .order("started_at", { ascending: true })
    .limit(MAX_SESSIONS + 1)
  unavailableOn(sessionsRes.error)
  if (sessionsRes.error) throw new Error(sessionsRes.error.message)
  const allSessions = (sessionsRes.data ?? []) as SessionRow[]
  const sessions = allSessions.slice(0, MAX_SESSIONS)
  const sessionIds = sessions.map((s) => s.id)

  const [pagesRes, eventsRes] = await Promise.all([
    sessionIds.length > 0
      ? supabase
          .from("pageviews")
          .select("session_id, at, site, path, title")
          .in("session_id", sessionIds)
          .order("at", { ascending: true })
          .limit(MAX_PAGEVIEWS + 1)
      : Promise.resolve({ data: [] as PageviewRow[], error: null }),
    supabase
      .from("journey_events")
      .select("session_id, at, name, props")
      .eq("user_id", userId)
      .order("at", { ascending: true })
      .limit(MAX_EVENTS + 1),
  ])
  unavailableOn(pagesRes.error)
  unavailableOn(eventsRes.error)
  if (pagesRes.error) throw new Error(pagesRes.error.message)
  if (eventsRes.error) throw new Error(eventsRes.error.message)
  const pages = (pagesRes.data ?? []) as PageviewRow[]
  const events = (eventsRes.data ?? []) as EventRow[]
  return {
    sessions,
    pages: pages.slice(0, MAX_PAGEVIEWS),
    events: events.slice(0, MAX_EVENTS),
    truncated: allSessions.length > MAX_SESSIONS || pages.length > MAX_PAGEVIEWS || events.length > MAX_EVENTS,
  }
}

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

async function rpcOrUnavailable<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (isMissingFunctionError(error) || isMissingTableError(error)) throw new Unavailable()
    throw new Error(error.message)
  }
  return data as T
}

const funnelCache = new Map<string, { readonly at: number; readonly value: unknown }>()

let visitsSinceCache: { readonly until: number; readonly value: string | null } | null = null
let stepsSinceCache: { readonly until: number; readonly value: StepsSince | null } | null = null
let internalCache: { readonly at: number; readonly value: readonly string[] } | null = null

/** For tests. */
export function __clearFunnelCache(): void {
  funnelCache.clear()
  visitsSinceCache = null
  stepsSinceCache = null
  internalCache = null
}

/** The company's own account ids, read once every five minutes for every funnel key. */
async function internalAccounts(): Promise<string[]> {
  if (internalCache && Date.now() - internalCache.at < INTERNAL_CACHE_MS) return [...internalCache.value]
  const value = await readInternalAccounts()
  internalCache = { at: Date.now(), value }
  return [...value]
}

/**
 * When visits started to be recorded: the first visit of a production site
 * (staging's are on `next.` hosts). Null before any visit or before the table
 * exists. It barely moves, so it is read once every ten minutes. A side field:
 * a failed read answers null (logged, tried again after a minute), never fails
 * the funnel.
 */
async function visitsSince(log: FastifyBaseLogger): Promise<string | null> {
  if (visitsSinceCache && Date.now() < visitsSinceCache.until) return visitsSinceCache.value
  const { data, error } = await supabase
    .from("visitor_sessions")
    .select("started_at")
    .not("site", "like", "next.%")
    .order("started_at", { ascending: true })
    .limit(1)
  if (error && !isMissingTableError(error)) {
    log.warn({ err: error.message }, "reading the first visit failed; the funnel answers visitsSince null")
    visitsSinceCache = { until: Date.now() + VISITS_SINCE_RETRY_MS, value: null }
    return null
  }
  const first = (data ?? [])[0] as { started_at?: string | null } | undefined
  const value = error ? null : (first?.started_at ?? null)
  visitsSinceCache = { until: Date.now() + VISITS_SINCE_CACHE_MS, value }
  return value
}

/**
 * From when each account-funnel step read from the journey is written at all
 * (funnel_steps_since(), migration 891): checkout, pricing and payments are
 * recorded only from some release on, so a range from before then would read
 * their absence as nobody. It barely moves, so it is read once every ten
 * minutes. A failed read answers null, which the page shows as "since when not
 * known" (logged, tried again after a minute); it never fails the funnel.
 */
async function stepsSince(log: FastifyBaseLogger): Promise<StepsSince | null> {
  if (stepsSinceCache && Date.now() < stepsSinceCache.until) return stepsSinceCache.value
  const { data, error } = await supabase.rpc("funnel_steps_since", {})
  if (error) {
    log.warn({ err: error.message }, "reading from when the funnel steps are written failed; the account funnel answers stepsSince null")
    stepsSinceCache = { until: Date.now() + VISITS_SINCE_RETRY_MS, value: null }
    return null
  }
  const value = stepsSinceOf(data)
  stepsSinceCache = { until: Date.now() + VISITS_SINCE_CACHE_MS, value }
  return value
}

async function cachedFunnel(key: string, load: () => Promise<unknown>): Promise<unknown> {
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

export async function adminJourneyRoutes(app: FastifyInstance) {
  // One person's visits: to an admin signed in to the app alone, never a key or a token of theirs.
  app.get("/v1/admin/users/:id/journey", { preHandler: requireAdminInApp }, async (req, reply) => {
    const parsed = userParams.safeParse(req.params ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid user id" } })
    }
    const userId = parsed.data.id
    try {
      const profile = await readProfile(userId)
      if (!profile) return reply.status(404).send({ error: { code: "not_found", message: "User not found" } })
      const rows = await readJourneyRows(userId)
      const first = rows.sessions[0] ?? null
      const estimate =
        first && wantsEstimatedQueries(first)
          ? await estimatedQueries()({ site: first.site, landingPath: first.landing_path, at: first.started_at })
          : null
      return buildUserJourney({ profile, ...rows, estimatedQueries: estimate })
    } catch (err) {
      if (err instanceof Unavailable) return UNAVAILABLE
      return sendInternalError(reply, req, err, "Failed to load the journey")
    }
  })

  app.get("/v1/admin/journey/funnel", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = funnelQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid funnel filters" } })
    }
    const q = parsed.data
    const range = rangeOf(q.from, q.to, Date.now())
    if (!range) {
      return reply.status(400).send({ error: { code: "validation_error", message: "The range must run forwards and span at most a year" } })
    }
    const channels = q.channel && q.channel.length > 0 ? q.channel : null
    const key = JSON.stringify([range.from, range.to, channels, q.source ?? null, q.campaign ?? null, q.landing ?? null])
    try {
      return await cachedFunnel(key, async () => {
        const [answer, current, previous, since] = await Promise.all([
          rpcOrUnavailable<FunnelRpcAnswer | null>("journey_funnel", {
            p_from: range.from,
            p_to: range.to,
            p_channels: channels,
            p_source: q.source ?? null,
            p_campaign: q.campaign ?? null,
            p_landing: q.landing ?? null,
          }),
          rpcOrUnavailable<ChannelMixRow[] | null>("journey_channel_mix", { p_from: range.from, p_to: range.to }),
          rpcOrUnavailable<ChannelMixRow[] | null>("journey_channel_mix", { p_from: range.previousFrom, p_to: range.from }),
          visitsSince(req.log),
        ])
        return { ...buildFunnelView({ answer: answer ?? {}, current: current ?? [], previous: previous ?? [], range }), visitsSince: since }
      })
    } catch (err) {
      if (err instanceof Unavailable) return UNAVAILABLE
      return sendInternalError(reply, req, err, "Failed to load the funnel")
    }
  })

  app.get("/v1/admin/journey/accounts", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = accountsQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid account funnel filters" } })
    }
    const q = parsed.data
    const range = rangeOf(q.from, q.to, Date.now())
    if (!range) {
      return reply.status(400).send({ error: { code: "validation_error", message: "The range must run forwards and span at most a year" } })
    }
    const product = q.product ?? null
    const key = JSON.stringify(["accounts", range.from, range.to, q.window, product])
    try {
      return await cachedFunnel(key, async () => {
        const internal = await internalAccounts()
        const args = { p_from: range.from, p_to: range.to, p_window_days: q.window, p_internal: internal }
        const [answer, weeks, since] = await Promise.all([
          rpcOrUnavailable<unknown>("funnel_accounts", { ...args, p_product: product }),
          // Every product's weeks, whole weeks around the range: funnel_account_weeks() takes no product.
          rpcOrUnavailable<unknown>("funnel_account_weeks", args),
          stepsSince(req.log),
        ])
        return buildAccountFunnelView({ answer, weeks, stepsSince: since, range, window: q.window, now: Date.now() })
      })
    } catch (err) {
      if (err instanceof Unavailable) return UNAVAILABLE
      return sendInternalError(reply, req, err, "Failed to load the account funnel")
    }
  })

  app.get("/v1/admin/journey/touches", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = touchesQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid id list" } })
    }
    const ids = [...new Set(parsed.data.ids)]
    try {
      const full = await supabase.from("profiles").select("id, first_touch_channel, last_touch_channel").in("id", ids)
      const res = full.error && isMissingColumnError(full.error)
        ? await supabase.from("profiles").select("id, first_touch_channel").in("id", ids)
        : full
      if (res.error) {
        if (isMissingColumnError(res.error)) return { unavailable: true, users: {} }
        throw new Error(res.error.message)
      }
      const rows = (res.data ?? []) as Array<{ id: string; first_touch_channel: string | null; last_touch_channel?: string | null }>
      const users = Object.fromEntries(
        rows.map((r) => [r.id, { first: r.first_touch_channel ?? null, last: r.last_touch_channel ?? null }] as const),
      )
      return { unavailable: false, users }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the channels")
    }
  })
}
