import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { buildSourceSummary, groupsOfKey, type SourceGroupRow } from "../journey/source-summary.js"
import { touchKey, touchOf, type TouchFacts } from "../journey/touch-source.js"

/**
 * Where the accounts came from, for the admin Users page (migration 797).
 *
 * GET /v1/admin/journey/sources            per source, the accounts that signed
 *   up in a range (by sign-up date; none = all time): how many, how many paid
 *   (live payments), how many were still visiting 30 days on, what they paid.
 * GET /v1/admin/journey/sources/members    a page of one source's accounts in
 *   that range, sorted as the table sorts: the table's source filter.
 * GET /v1/admin/journey/first-touches      the first touch (channel, source,
 *   key) and last touch of up to 200 accounts, for the rows on screen.
 *
 * Every source is classified by one function (ee/journey/touch-source.ts), so
 * a row's badge, the chip's count and the filter agree, old attribution slugs
 * ("chatgpt-com") included. Admins only; nothing is written. Before migration
 * 797 reaches the database the source routes answer `{ unavailable: true }`;
 * the first touches then fall back to the profile columns alone
 * (`first_touch_channel`, `last_touch_channel`, migration 270), classified
 * the same way, without the first visit's source.
 *
 * A source key is matched, never built into a query: the members route
 * compares it with the keys of the groups (source-summary.ts) and sends the
 * matching raw groups to the function as a JSON parameter.
 */

export const MAX_FIRST_TOUCH_IDS = 200
const GROUPS_CACHE_MS = 60_000
const UNAVAILABLE = { unavailable: true } as const

const SORTS = [
  "email",
  "tier",
  "role",
  "subscription_credits",
  "topup_credits",
  "total_credits",
  "daily_spent_credits",
  "created_at",
] as const

const isoTime = z
  .string()
  .max(40)
  .refine((s) => Number.isFinite(Date.parse(s)), "Invalid time")

const rangeFields = { from: isoTime.optional(), to: isoTime.optional() }

const sourcesQuery = z.object(rangeFields)

const membersQuery = z.object({
  ...rangeFields,
  // A raw utm_source can hold spaces, "+", "%", "/": any printable text. It is only ever compared.
  key: z.string().min(1).max(120).regex(/^\P{Cc}+$/u),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(SORTS).default("created_at"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

const firstTouchesQuery = z.object({
  ids: z
    .string()
    .min(1)
    .transform((s) => s.split(",").map((p) => p.trim().toLowerCase()).filter((p) => p.length > 0))
    .pipe(z.array(z.uuid()).min(1).max(MAX_FIRST_TOUCH_IDS)),
})

class Unavailable extends Error {}

export interface SignupRange {
  readonly from: string | null
  readonly to: string | null
}

/** The sign-up range asked for; `null` when it runs backwards. Either end may be open. */
export function signupRangeOf(from: string | undefined, to: string | undefined): SignupRange | null {
  const fromIso = from ? new Date(Date.parse(from)).toISOString() : null
  const toIso = to ? new Date(Date.parse(to)).toISOString() : null
  if (fromIso && toIso && !(Date.parse(toIso) > Date.parse(fromIso))) return null
  return { from: fromIso, to: toIso }
}

async function rpcOrUnavailable<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (isMissingFunctionError(error) || isMissingTableError(error)) throw new Unavailable()
    throw new Error(error.message)
  }
  return data as T
}

const groupsCache = new Map<string, { readonly at: number; readonly value: readonly SourceGroupRow[] }>()

/** For tests. */
export function __clearSourceGroupsCache(): void {
  groupsCache.clear()
}

async function sourceGroups(range: SignupRange): Promise<readonly SourceGroupRow[]> {
  const key = `${range.from ?? ""}|${range.to ?? ""}`
  const hit = groupsCache.get(key)
  if (hit && Date.now() - hit.at < GROUPS_CACHE_MS) return hit.value
  const data = await rpcOrUnavailable<SourceGroupRow[] | null>("journey_source_groups", { p_from: range.from, p_to: range.to })
  const value = Array.isArray(data) ? data : []
  groupsCache.set(key, { at: Date.now(), value })
  if (groupsCache.size > 100) {
    const oldest = groupsCache.keys().next()
    if (!oldest.done) groupsCache.delete(oldest.value)
  }
  return value
}

const badRange = { error: { code: "validation_error", message: "The sign-up range must run forwards" } } as const

interface FirstTouchRow extends TouchFacts {
  readonly id: string
  readonly last?: string | null
}

function firstTouchesOf(rows: readonly FirstTouchRow[]) {
  return Object.fromEntries(
    rows.map((r) => {
      const touch = touchOf(r)
      return [r.id, { first: touch ? { ...touch, key: touchKey(touch) } : null, last: r.last ?? null }] as const
    }),
  )
}

/**
 * Before migration 797: the profile's own first- and last-touch columns, as
 * the facts journey_user_first_touch() would return without a visit.
 * `null` when the columns are not on this database either.
 */
async function profileTouches(ids: readonly string[]): Promise<FirstTouchRow[] | null> {
  const full = await supabase.from("profiles").select("id, first_touch_channel, last_touch_channel").in("id", [...ids])
  const res = full.error && isMissingColumnError(full.error) ? await supabase.from("profiles").select("id, first_touch_channel").in("id", [...ids]) : full
  if (res.error) {
    if (isMissingColumnError(res.error) || isMissingTableError(res.error)) return null
    throw new Error(res.error.message)
  }
  const rows = (res.data ?? []) as Array<{ id: string; first_touch_channel: string | null; last_touch_channel?: string | null }>
  return rows.map((r) => ({ id: r.id, slug: r.first_touch_channel ?? null, visit_channel: null, visit_source: null, last: r.last_touch_channel ?? null }))
}

export async function adminJourneySourcesRoutes(app: FastifyInstance) {
  app.get("/v1/admin/journey/sources", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = sourcesQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid sign-up range" } })
    }
    const range = signupRangeOf(parsed.data.from, parsed.data.to)
    if (!range) return reply.status(400).send(badRange)
    try {
      return { unavailable: false, range, ...buildSourceSummary(await sourceGroups(range)) }
    } catch (err) {
      if (err instanceof Unavailable) return UNAVAILABLE
      return sendInternalError(reply, req, err, "Failed to load where the users came from")
    }
  })

  app.get("/v1/admin/journey/sources/members", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = membersQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid source filter" } })
    }
    const q = parsed.data
    const range = signupRangeOf(q.from, q.to)
    if (!range) return reply.status(400).send(badRange)
    try {
      const groups = groupsOfKey(await sourceGroups(range), q.key)
      if (groups.length === 0) return { unavailable: false, ids: [], total: 0 }
      const answer = await rpcOrUnavailable<{ ids?: unknown; total?: unknown } | null>("journey_source_members", {
        p_from: range.from,
        p_to: range.to,
        p_groups: groups,
        p_search: q.search ? q.search : null,
        p_sort: q.sortBy,
        p_desc: q.sortDir === "desc",
        p_limit: q.pageSize,
        p_offset: q.page * q.pageSize,
      })
      const ids = Array.isArray(answer?.ids) ? answer.ids.filter((id): id is string => typeof id === "string") : []
      const total = Number(answer?.total)
      return { unavailable: false, ids, total: Number.isFinite(total) ? total : ids.length }
    } catch (err) {
      if (err instanceof Unavailable) return { unavailable: true, ids: [], total: 0 }
      return sendInternalError(reply, req, err, "Failed to filter the users by source")
    }
  })

  app.get("/v1/admin/journey/first-touches", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = firstTouchesQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid id list" } })
    }
    const ids = [...new Set(parsed.data.ids)]
    try {
      const rows = await rpcOrUnavailable<FirstTouchRow[] | null>("journey_user_first_touch", { p_user_ids: ids }).catch(async (err: unknown) => {
        if (!(err instanceof Unavailable)) throw err
        return profileTouches(ids)
      })
      if (rows === null) return { unavailable: true, users: {} }
      return { unavailable: false, users: firstTouchesOf(Array.isArray(rows) ? rows : []) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the first touches")
    }
  })
}
