import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { isMissingFunctionError, isMissingTableError } from "../../lib/postgrest-errors.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { buildAccountChainView, buildAccountFunnelView, isProductSlug, MAX_PRODUCT_LENGTH, stepsSinceOf, type StepsSince } from "../journey/account-funnel.js"
import {
  cachedFunnel,
  internalAccounts,
  isoTime,
  rangeOf,
  rpcOrUnavailable,
  sinceOnce,
  Unavailable,
  UNAVAILABLE,
} from "../journey/funnel-reads.js"
import { readPaymentPeriod } from "../journey/payment-period.js"
import { buildSiteStepsView, SITE_MARKS, siteStepSumsOf, type SiteMark } from "../journey/site-steps-view.js"

/**
 * The admin Funnel page's reads of the accounts and of every visitor.
 *
 * GET /v1/admin/journey/accounts    every account that signed up in a range
 *   (migration 891), the company's own left out: how many reached each step
 *   within 7, 14 or 30 days and ever, per sign-up week too, optionally of one
 *   product; from when each step read from the journey is counted
 *   (`stepsSince`), and how many accounts have not had the whole window yet.
 * GET /v1/admin/journey/chain       the same accounts as one chain, in order
 *   (migration 911): how many took each step at or after the step before it
 *   (credits, then a first generation, then the pricing, then checkout, then a
 *   payment), within the window and ever, beside each step on its own.
 *   `asOf` reads them as they stood at an earlier moment, so a range of last
 *   week can be set beside this week's at the same age.
 * GET /v1/admin/journey/site-steps  the visitor steps of production's sites
 *   over a range of UTC days (migration 892, counts only): visitor-days, the
 *   sign-in offered and why, the sign-ups met, each Tools service's steps and
 *   how many of the range's new accounts ran it within 7 days, from when each
 *   step is counted, how many visitor-days allowed tracking against them, in
 *   all and per country, and the different people of the range's weeks and
 *   months (migration 910): the active accounts, exact, and the signed-out
 *   browsers counted.
 *
 * Admins only; the routes write nothing. Before the tables reach the database
 * each answers `{ unavailable: true }`.
 */

const DAY_MS = 86_400_000
const DEFAULT_DAYS = 30
const MAX_DAYS = 366
/** The days after sign-up a run of a service is counted within. */
const SERVICE_RUN_WINDOW_DAYS = 7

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

/** `asOf`: the moment the accounts are read at. None is now. */
const chainQuery = accountsQuery.extend({ asOf: isoTime.optional() })

/** A UTC day that is a real date: 2026-02-30 is refused, not rolled over. */
const utcDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const at = Date.parse(`${s}T00:00:00.000Z`)
    return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === s
  }, "Invalid day")

const siteStepsQuery = z.object({ from: utcDay.optional(), to: utcDay.optional() })

export interface DayRange {
  /** First and last UTC day, both included (YYYY-MM-DD). */
  readonly fromDay: string
  readonly toDay: string
  /** The same days as instants: `to` is the midnight after the last day. */
  readonly from: string
  readonly to: string
}

/** The days asked for, else the last 30 (today included); null when reversed or longer than a year. */
export function dayRangeOf(from: string | undefined, to: string | undefined, now: number): DayRange | null {
  const toDay = to ?? new Date(now).toISOString().slice(0, 10)
  const toMs = Date.parse(`${toDay}T00:00:00.000Z`)
  const fromMs = from ? Date.parse(`${from}T00:00:00.000Z`) : toMs - (DEFAULT_DAYS - 1) * DAY_MS
  const days = (toMs - fromMs) / DAY_MS + 1
  if (!(days >= 1) || days > MAX_DAYS) return null
  return {
    fromDay: new Date(fromMs).toISOString().slice(0, 10),
    toDay,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs + DAY_MS).toISOString(),
  }
}

/**
 * From when each account-funnel step read from the journey is written at all
 * (funnel_steps_since(), migration 891): checkout, pricing and payments are
 * recorded only from some release on, so a range from before then would read
 * their absence as nobody. A failed read answers null, which the page shows
 * as "since when not known"; it never fails the funnel.
 */
function stepsSince(log: FastifyBaseLogger): Promise<StepsSince | null> {
  return sinceOnce("account-steps", log, "reading from when the funnel steps are written failed; the account funnel answers stepsSince null", async () => {
    const { data, error } = await supabase.rpc("funnel_steps_since", {})
    if (error) throw new Error(error.message)
    return stepsSinceOf(data)
  })
}

/**
 * The first production day of each mark (null for one never counted), so each
 * number can say from when it is counted: site_step_first_days(), one cached
 * side read through the (env, mark, day) index. Null when it fails.
 */
function markFirstDays(log: FastifyBaseLogger): Promise<Record<SiteMark, string | null> | null> {
  return sinceOnce("site-step-marks", log, "reading from when each visitor step is counted failed; the funnel says since when is not known", async () => {
    const { data, error } = await supabase.rpc("site_step_first_days", { p_env: "production" })
    if (error) throw new Error(error.message)
    const firsts = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
    return Object.fromEntries(SITE_MARKS.map((mark) => [mark, typeof firsts[mark] === "string" ? (firsts[mark] as string) : null])) as Record<SiteMark, string | null>
  })
}

/**
 * Distinct (visitor, UTC day) of the range's visits on production's sites
 * recorded for visitors who said yes, signed in or not, counted in the database
 * (funnel_consented_visitor_days()). Null when they cannot be read: the consent
 * rate is a side line, never a reason to fail the page.
 */
async function consentedVisitorDays(range: DayRange, log: FastifyBaseLogger): Promise<number | null> {
  const { data, error } = await supabase.rpc("funnel_consented_visitor_days", { p_from: range.from, p_to: range.to })
  if (error) {
    const missing = error as { code?: string }
    if (!isMissingFunctionError(missing) && !isMissingTableError(missing)) {
      log.warn({ err: error.message }, "counting the consented visitor-days failed; the funnel answers consentRate null")
    }
    return null
  }
  const n = Number(data)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Per country, the visitor-days counted without cookies beside the consented
 * ones (funnel_consent_by_country(), migration 898). A side table like the
 * overall rate: null when it cannot be read (or before the function reaches
 * the database), never a reason to fail the page.
 */
async function consentByCountry(range: DayRange, log: FastifyBaseLogger): Promise<unknown> {
  const { data, error } = await supabase.rpc("funnel_consent_by_country", { p_from_day: range.fromDay, p_to_day: range.toDay })
  if (error) {
    const missing = error as { code?: string }
    if (!isMissingFunctionError(missing) && !isMissingTableError(missing)) {
      log.warn({ err: error.message }, "counting the consent per country failed; the funnel answers consentByCountry null")
    }
    return null
  }
  return data ?? []
}

/**
 * The days the consent estimate is taken over: the range's days the counter
 * has in full. The consented visits go back further than the counter, so over
 * the whole range they would be set against fewer days of visitor-days and the
 * estimate would read far too high. A range that starts before the counter
 * does starts the day after its first day, which is never a whole one (the
 * counter starts with a release, at some hour of that day).
 *
 * Null when there is nothing to compare: from when the counter counts could
 * not be read, it never counted a visit, or it has no whole day in the range.
 */
export function consentDaysOf(range: DayRange, firstDays: Readonly<Partial<Record<SiteMark, string | null>>> | null): DayRange | null {
  const first = firstDays?.visit ?? null
  if (first === null) return null
  if (first <= range.fromDay) return range
  const fromMs = Date.parse(`${first}T00:00:00.000Z`) + DAY_MS
  const fromDay = new Date(fromMs).toISOString().slice(0, 10)
  if (fromDay > range.toDay) return null
  return { ...range, fromDay, from: new Date(fromMs).toISOString() }
}

/**
 * The different people of the range's weeks and months (funnel_unique_periods(),
 * migration 910): the active accounts, exact, and the signed-out browsers
 * counted. A side table: null when it cannot be read (or before the function
 * reaches the database), never a reason to fail the page.
 */
async function uniquePeriods(range: DayRange, internal: readonly string[], log: FastifyBaseLogger): Promise<unknown> {
  const { data, error } = await supabase.rpc("funnel_unique_periods", {
    p_env: "production",
    p_from: range.fromDay,
    p_to: range.toDay,
    p_internal: internal,
  })
  if (error) {
    const missing = error as { code?: string }
    if (!isMissingFunctionError(missing) && !isMissingTableError(missing)) {
      log.warn({ err: error.message }, "counting the different visitors failed; the funnel answers unique null")
    }
    return null
  }
  return data ?? null
}

export async function adminFunnelRoutes(app: FastifyInstance) {
  app.get("/v1/admin/journey/payments", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = z.object({ from: isoTime, to: isoTime }).safeParse(req.query)
    const range = parsed.success && rangeOf(parsed.data.from, parsed.data.to, Date.now())
    if (!range) return reply.status(400).send({ error: { code: "validation_error", message: "Invalid payment dates" } })
    try {
      return await cachedFunnel(JSON.stringify(["payments", range.from, range.to]), () => readPaymentPeriod(range))
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load payments")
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

  app.get("/v1/admin/journey/chain", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = chainQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid account chain filters" } })
    }
    const q = parsed.data
    const range = rangeOf(q.from, q.to, Date.now())
    if (!range) {
      return reply.status(400).send({ error: { code: "validation_error", message: "The range must run forwards and span at most a year" } })
    }
    const product = q.product ?? null
    const asOf = q.asOf ? new Date(Date.parse(q.asOf)).toISOString() : null
    const key = JSON.stringify(["chain", range.from, range.to, q.window, product, asOf])
    try {
      return await cachedFunnel(key, async () => {
        const internal = await internalAccounts()
        const [answer, since] = await Promise.all([
          rpcOrUnavailable<unknown>("funnel_account_chain", {
            p_from: range.from,
            p_to: range.to,
            p_window_days: q.window,
            p_internal: internal,
            p_product: product,
            p_as_of: asOf,
          }),
          stepsSince(req.log),
        ])
        return buildAccountChainView({ answer, stepsSince: since, range, window: q.window, asOf })
      })
    } catch (err) {
      if (err instanceof Unavailable) return UNAVAILABLE
      return sendInternalError(reply, req, err, "Failed to load the account chain")
    }
  })

  app.get("/v1/admin/journey/site-steps", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = siteStepsQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid days: from and to are YYYY-MM-DD" } })
    }
    const range = dayRangeOf(parsed.data.from, parsed.data.to, Date.now())
    if (!range) {
      return reply.status(400).send({ error: { code: "validation_error", message: "The range must run forwards and span at most a year" } })
    }
    const key = JSON.stringify(["site-steps", range.fromDay, range.toDay])
    try {
      return await cachedFunnel(key, async () => {
        const internal = await internalAccounts()
        // Read first (cached apart): the consented visits are counted over the counter's own days only.
        const firstDays = await markFirstDays(req.log)
        const consent = consentDaysOf(range, firstDays)
        const [sums, runs, consented, byCountry, unique] = await Promise.all([
          // Summed in the database: the range's every-site totals and the sign-in reasons per site, production only.
          rpcOrUnavailable<unknown>("site_step_sums", { p_env: "production", p_from: range.fromDay, p_to: range.toDay }),
          rpcOrUnavailable<unknown>("funnel_service_runs", {
            p_from: range.from,
            p_to: range.to,
            p_window_days: SERVICE_RUN_WINDOW_DAYS,
            p_internal: internal,
          }),
          consent ? consentedVisitorDays(consent, req.log) : Promise.resolve(null),
          consent ? consentByCountry(consent, req.log) : Promise.resolve(null),
          uniquePeriods(range, internal, req.log),
        ])
        return buildSiteStepsView({
          sums: siteStepSumsOf(sums),
          runs,
          fromDay: range.fromDay,
          toDay: range.toDay,
          firstDays,
          consentedVisitorDays: consented,
          consentByCountry: byCountry,
          consentFromDay: consent && consent.fromDay !== range.fromDay ? consent.fromDay : null,
          unique,
        })
      })
    } catch (err) {
      if (err instanceof Unavailable) return UNAVAILABLE
      return sendInternalError(reply, req, err, "Failed to load the visitor steps")
    }
  })
}
