import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { isMissingTableError } from "../../lib/postgrest-errors.js"
import { readAllRows } from "../../lib/postgrest-read-all.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { CONSENT_COUNT_ENVS, countDayOf, type ConsentCountEvent, type ConsentCountMode } from "../lib/consent-count.js"

/**
 * GET /v1/admin/consent/counts?from=YYYY-MM-DD&to=YYYY-MM-DD&env=production|staging
 *
 * How the privacy popup was shown and answered (migration 888,
 * ee/routes/consent-count.ts), for Admin → Site analytics: one count per
 * popup, version and event, summed over the days asked for (UTC, both ends
 * included) and every country. By default production's last 30 days, today
 * included.
 * Admins only; nothing is written. Before the table reaches the database it
 * answers `{ unavailable: true }`.
 */

const DEFAULT_DAYS = 30
const DAY_MS = 86_400_000

/** A calendar date, `YYYY-MM-DD`, that exists ("2026-11-31" does not). */
function isCalendarDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const at = Date.parse(`${s}T00:00:00Z`)
  return Number.isFinite(at) && countDayOf(new Date(at)) === s
}

const isoDay = z.string().refine(isCalendarDay, "Not a date")

const countsQuery = z.object({
  from: isoDay.optional(),
  to: isoDay.optional(),
  env: z.enum(CONSENT_COUNT_ENVS).default("production"),
})

export interface ConsentCountTotal {
  readonly mode: ConsentCountMode
  readonly version: number
  readonly event: ConsentCountEvent
  readonly count: number
}

interface CountRow {
  readonly mode: ConsentCountMode
  readonly version: number
  readonly event: ConsentCountEvent
  readonly count: number | string
}

/** One total per popup, version and event, in that order. */
export function totalsOf(rows: readonly CountRow[]): ConsentCountTotal[] {
  const totals = new Map<string, ConsentCountTotal>()
  for (const row of rows) {
    const key = `${row.mode}|${row.version}|${row.event}`
    const count = Number(row.count) || 0
    const before = totals.get(key)
    totals.set(key, { mode: row.mode, version: Number(row.version), event: row.event, count: (before?.count ?? 0) + count })
  }
  return [...totals.values()].sort((a, b) => a.mode.localeCompare(b.mode) || a.version - b.version || a.event.localeCompare(b.event))
}

export async function adminConsentCountsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/consent/counts", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = countsQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid days or environment" } })
    }
    const to = parsed.data.to ?? countDayOf(new Date())
    // The last DEFAULT_DAYS days, `to` included.
    const from = parsed.data.from ?? countDayOf(new Date(Date.parse(`${to}T00:00:00Z`) - (DEFAULT_DAYS - 1) * DAY_MS))
    if (from > to) {
      return reply.status(400).send({ error: { code: "validation_error", message: "The range must run forwards" } })
    }
    const { env } = parsed.data
    try {
      // Every row of the range, page by page: a busy month passes PostgREST's
      // 1000-row cap. The order follows the primary key (env is fixed), so it
      // is total and no row repeats or drops at a page seam.
      const { data, error } = await readAllRows<CountRow>((start, end) =>
        supabase
          .from("consent_counts")
          .select("mode, version, event, count")
          .eq("env", env)
          .gte("day", from)
          .lte("day", to)
          .order("day")
          .order("version")
          .order("mode")
          .order("country")
          .order("event")
          .range(start, end),
      )
      if (error) {
        if (isMissingTableError(error as { code?: string })) return { unavailable: true }
        throw new Error(error.message)
      }
      return { unavailable: false, from, to, env, rows: totalsOf(data) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the privacy popup's counts")
    }
  })
}
