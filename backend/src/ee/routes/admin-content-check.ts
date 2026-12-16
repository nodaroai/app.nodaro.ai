/**
 * Admin → Content Check: the content check's settings for this environment,
 * and the reports of what it recorded (`content_checks`, migration 916).
 * Registered under `hasAdmin()` (app.ts).
 *
 *   GET  /v1/admin/content-check/settings                 the settings, the installed checker and its declared settings, whether the caller may save
 *   PUT  /v1/admin/content-check/settings                 { settings, expectedUpdatedAt }: save (platform operators; audit-logged)
 *   GET  /v1/admin/content-check/summary?from&to          the range's counts
 *   GET  /v1/admin/content-check/daily?from&to&tz         per day of the range, per decision
 *   GET  /v1/admin/content-check/checks?from&to&…         the range's checks, newest first, filtered and paged (a blocked result with its hold's state)
 *   GET  /v1/admin/content-check/models?from&to           the range's models (the model filter, read once per range)
 *   GET  /v1/admin/content-check/accounts?from&to&limit   the accounts with the most flagged checks
 *   POST /v1/admin/content-check/checks/:id/review        { review }: an admin's call on one check
 *   GET  /v1/admin/content-check/jobs/:jobId              one job's checks, and the texts a rewritten request sent (the admin job page)
 *   GET  /v1/admin/content-check/stuck-charges?limit      kept charges whose settle has not landed (credits only)
 *   POST /v1/admin/content-check/stuck-charges/:checkId/settle   settle one now (platform operators; audit-logged first)
 *   POST /v1/admin/content-check/stuck-charges/:checkId/refund   refund one (platform operators; audit-logged first)
 *   POST /v1/admin/content-check/checks/:id/release       restore one reviewed video without another charge
 *   GET  /v1/admin/content-check/checks/:id/held          a blocked check's held files: count, kinds, sizes, state, expiry
 *   GET  /v1/admin/content-check/checks/:id/held/:index   one held file's bytes (audit-logged first; Range)
 *
 * Held files (decided 2026-12-09) are a blocked result's files kept for 7
 * days for review, with `CONTENT_CHECK_HOLD_FILES` on (lib/content-check-hold.ts).
 * Any admin may view them, like the page's other reads. The manifest never
 * names a key, a source or an address. Each view of a file writes its
 * `admin_actions` row (`content_check_held_view`) before a byte is served,
 * every request that streams included (a ranged one too); a row that cannot
 * be written answers 503 and serves nothing. A file is served private and
 * never cached, as one of a few media types inline, or else as a download,
 * with `nosniff` and a sandboxing CSP. Nothing here is reachable by the job's
 * owner, whose job and its error are exactly what they were.
 *
 * A stuck charge (decided 2026-12-10) is a result the check blocked under
 * `enforce` whose kept charge's settle has not landed: the sweep keeps trying
 * (lib/content-check-charge.ts). An admin may settle it now (the same settle,
 * idempotent) or refund it (the deliberate-refund precedence first, so no
 * settle that starts after the refund can charge it). Only an open charge past
 * its grace: a closed one, or one blocked less than five minutes ago, answers
 * 409. The `admin_actions` row is written before either acts; a row that
 * cannot be written answers 503 and nothing is done. A second row after it
 * names the outcome (`<action>_outcome`, best effort). Both move
 * money, so they take the platform operator's gate (as saving the settings
 * does); the list is read by any admin, like the page's other reads, and says
 * whether the caller may act (`canAct`). Only on a deployment with credits
 * (404 elsewhere). The list names ids, times, the hold's size and a reason
 * code, never a text or media.
 *
 * Settings belong to this environment (`content_check_settings:<env>`): a save
 * on staging never changes production. A save is a compare-and-set on the
 * row's `updated_at` (a page edited over a newer save is refused, 409), its
 * `admin_actions` row is written before the change, and a failed save leaves a
 * `_failed` row beside it. The checker's own settings are read against the
 * fields the registered checker declares, never named here. With no checker
 * installed, a save may only turn both hooks off (its saved settings are kept
 * as they are); anything else answers 409 `no_checker`. A save answers with
 * what it wrote, never a second read.
 *
 * Every report is this environment's, read by migration 929's functions with
 * the service role. They reach the shared database only with the release that
 * ships them, and staging runs ahead of it: until then a report answers 503
 * `content_check_reports_unavailable` with a sentence the page shows, never a
 * 500. An argument a function refuses (SQLSTATE 22023) is a 400. A report
 * never carries a text or media: the table holds none. The one text served
 * here is a job's, on its own read: the texts a rewritten request sent in
 * place of its own (`lib/content-check-sent-texts.ts`, migration 933), for
 * admins alone; a read that fails leaves the job's checks on the page.
 *
 * Where the deployment hides its provider details (lib/provider-details.ts),
 * no answer names a supplier or what the checks cost upstream, the list takes
 * no supplier filter, and a save may name no supplier (its stored switches
 * are kept): ee/lib/content-check-served.ts. The checks run the same.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { invalidateSettingsCache } from "../../lib/app-settings.js"
import { hasCredits } from "../../lib/config.js"
import { contentCheckerServes, getContentChecker } from "../../lib/content-check.js"
import { readSentTexts, type StoredSentTexts } from "../../lib/content-check-sent-texts.js"
import { contentCheckSettingsSchema, settingsOfSave, type ContentCheckSettings, type ContentCheckSettingsSave } from "../../lib/content-check-settings.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { isMissingFunctionError } from "../../lib/postgrest-errors.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { withoutProviderNames } from "../../lib/provider-names.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { supabase } from "../../lib/supabase.js"
import { formatZodError } from "../../lib/zod-error.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { isPlatformOperator, requirePlatformOperator } from "../middleware/require-platform-operator.js"
import {
  CONTENT_CHECK_DECISIONS,
  CONTENT_CHECK_HOOKS,
  CONTENT_CHECK_SUPPLIERS,
  checkerValuesProblem,
  contentCheckSettingsView,
  contentCheckSettingsViewOf,
  databaseTakesKieSupplier,
  readContentCheckSettingsRow,
  recordContentCheckSettingsChange,
  sameRevision,
  saveContentCheckSettingsRow,
} from "../lib/content-check-admin.js"
import { listStuckCharges, readStuckCharge, recordStuckChargeAction, recordStuckChargeOutcome, type StuckChargeAction } from "../lib/content-check-stuck-charges.js"
import { heldManifestOf, recordHeldView, servedTypeOf, singleRangeOf, viewableHeldKey } from "../lib/content-check-held-admin.js"
import {
  contentCheckAccountsOf,
  contentCheckDailyOf,
  contentCheckJobRowsOf,
  contentCheckListOf,
  contentCheckModelsOf,
  contentCheckReviewOf,
  contentCheckSummaryOf,
} from "../lib/content-check-reports.js"
import {
  contentCheckJobRowsServed,
  contentCheckListQueryServed,
  contentCheckListServed,
  contentCheckSettingsViewServed,
  contentCheckSummaryServed,
  databaseUpdatePendingServed,
  stuckChargesServed,
} from "../lib/content-check-served.js"

const SAVE_LIMIT = { rateLimit: { max: 30, timeWindow: "1 minute" } }
/** An admin works down a page of checks, one call each. */
const REVIEW_LIMIT = { rateLimit: { max: 120, timeWindow: "1 minute" } }

/** The list function's offset is an INT. */
const MAX_OFFSET = 2_147_483_647

/**
 * A charge action's outcome as answered. Where provider details are hidden, a
 * kept hold still waiting on the alternate route (`routed`) is answered as any
 * other hold whose settle has not landed yet (`pending`,
 * lib/content-check-charge.ts `KeptChargeOutcome`), so the answer never says the
 * run was routed. The outcome row in `admin_actions` keeps what the action found.
 */
function stuckChargeOutcomeServed(outcome: string): string {
  return outcome === "routed" && providerDetailsHidden() ? "pending" : outcome
}
/** The widest range a report reads: 31 days, plus the hour a daylight-saving change adds to a range of local days (migration 929 holds the same). */
const MAX_RANGE_MS = 31 * 24 * 3_600_000 + 3_600_000

const UNAVAILABLE = {
  code: "content_check_reports_unavailable",
  message: "Content check reports need the database update that ships with the next production release.",
} as const
const STALE = {
  code: "stale_settings",
  message: "Someone else changed these settings. Reload.",
} as const
const SUPPLIER_NOT_JUDGED = {
  code: "supplier_not_judged",
  message: "The installed content checker does not check the default provider: its mode can only be set to off.",
} as const

const DATABASE_UPDATE_PENDING = {
  code: "database_update_pending",
  message: "The database does not take this supplier yet: apply the pending database update first.",
} as const

const NO_CHECKER = {
  code: "no_checker",
  message: "No content checker is installed on this deployment.",
} as const
const NO_CREDITS = {
  code: "not_available",
  message: "Kept charges exist only on a deployment with credits.",
} as const
const AUDIT_UNAVAILABLE = {
  code: "audit_unavailable",
  message: "The action could not be recorded, so it was not taken. Try again.",
} as const
/** An admin acts on one stuck charge at a time. */
const CHARGE_ACTION_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute" } }
/** An admin opens a blocked check's files a few at a time (a video seeks with ranged requests). */
const HELD_VIEW_LIMIT = { rateLimit: { max: 120, timeWindow: "1 minute" } }
const NOTHING_HELD = { code: "not_found", message: "No held files for that check in this environment." } as const
const NOT_VIEWABLE = { code: "not_found", message: "That file is not held (it expired, was never copied, or does not exist)." } as const

const instant = z.string().datetime({ offset: true })

function refineRange(q: { from: string; to: string }, ctx: z.RefinementCtx): void {
  if (Date.parse(q.to) <= Date.parse(q.from)) ctx.addIssue({ code: "custom", path: ["to"], message: "to must be after from" })
  else if (Date.parse(q.to) - Date.parse(q.from) > MAX_RANGE_MS) ctx.addIssue({ code: "custom", path: ["to"], message: "the range may span at most 31 days" })
}

/** Whether this runtime knows `tz` as an IANA time zone. */
function isKnownTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const flag = z.enum(["true", "false"]).transform((v) => v === "true")
const limit = z.coerce.number().int().min(1).max(200)

export const contentCheckRangeQuery = z.object({ from: instant, to: instant }).superRefine(refineRange)

export const contentCheckDailyQuery = z
  .object({
    from: instant,
    to: instant,
    /** The days' time zone, an IANA name (never an offset such as "+02"); UTC when left out. */
    tz: z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_+\-/]*$/, "an IANA time zone name").refine(isKnownTimeZone, "not a known time zone").optional(),
  })
  .superRefine(refineRange)

export const contentCheckListQuery = z
  .object({
    from: instant,
    to: instant,
    /** Comma-separated decisions; left out: the four that flag a run. */
    decision: z
      .string()
      .transform((v) => [...new Set(v.split(",").map((d) => d.trim()).filter((d) => d !== ""))])
      .pipe(z.array(z.enum(CONTENT_CHECK_DECISIONS)).min(1))
      .optional(),
    hook: z.enum(CONTENT_CHECK_HOOKS).optional(),
    supplier: z.enum(CONTENT_CHECK_SUPPLIERS).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    userId: z.string().uuid().optional(),
    severe: flag.optional(),
    /** The checker's own verdict and the decision differ (migration 929's `content_check_disagrees`). */
    disagree: flag.optional(),
    unreviewed: flag.optional(),
    /** Only checks that could not answer (a skipped or blocked row with its `check_error`). */
    errored: flag.optional(),
    offset: z.coerce.number().int().min(0).max(MAX_OFFSET).optional(),
    limit: limit.optional(),
  })
  .superRefine(refineRange)

export const contentCheckModelsQuery = contentCheckRangeQuery

export const contentCheckAccountsQuery = z.object({ from: instant, to: instant, limit: limit.optional() }).superRefine(refineRange)

const reviewParams = z.strictObject({ id: z.string().uuid() })
const heldParams = z.strictObject({ id: z.string().uuid() })
const heldFileParams = z.strictObject({ id: z.string().uuid(), index: z.coerce.number().int().min(0).max(9_999) })
export const contentCheckReviewBody = z.strictObject({ review: z.enum(["correct", "wrong"]).nullable() })
const jobParams = z.strictObject({ jobId: z.string().uuid() })
export const stuckChargesQuery = z.strictObject({ limit: limit.optional() })
const stuckChargeParams = z.strictObject({ checkId: z.string().uuid() })
/** An action takes no fields. */
export const stuckChargeActionBody = z.strictObject({})

export const contentCheckSettingsBody = z.strictObject({
  settings: contentCheckSettingsSchema.strict(),
  /** The page's `updatedAt` the edit was made on (null: never saved): a save over a newer one is refused (409). */
  expectedUpdatedAt: z.string().nullable(),
})

/**
 * A save where provider details are hidden (ee/lib/content-check-served.ts):
 * the page is told no supplier, so the settings it saves have none. A body
 * naming `suppliers` is refused as a key the settings do not have, and the
 * stored switches are kept as they are.
 */
export const contentCheckSettingsBodyWithoutSuppliers = z.strictObject({
  settings: contentCheckSettingsSchema.omit({ suppliers: true }).strict(),
  expectedUpdatedAt: z.string().nullable(),
})

/** A save's body as the PUT reads it: the suppliers' switches only where the deployment shows them. */
interface ContentCheckSettingsSaveBody {
  readonly settings: Omit<ContentCheckSettingsSave, "suppliers"> & { readonly suppliers?: ContentCheckSettingsSave["suppliers"] }
  readonly expectedUpdatedAt: string | null
}

/** A save's body read by the schema this deployment takes: with the suppliers, or without them where provider details are hidden. */
function parseSettingsSave(body: unknown): { ok: true; data: ContentCheckSettingsSaveBody } | { ok: false; error: z.ZodError } {
  const parsed = providerDetailsHidden() ? contentCheckSettingsBodyWithoutSuppliers.safeParse(body) : contentCheckSettingsBody.safeParse(body)
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: parsed.error }
}

function badRequest(reply: FastifyReply, error: z.ZodError): FastifyReply {
  return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(error) } })
}

/** A function's refusal of an argument (SQLSTATE 22023), in its own words without the function's name. */
function refusedArgument(error: unknown): string | null {
  if (typeof error !== "object" || error === null || (error as { code?: unknown }).code !== "22023") return null
  const message = (error as { message?: unknown }).message
  return typeof message === "string" && message !== "" ? message.replace(/^[a-z_]+:\s*/, "") : "An argument was refused."
}

/** A report read that failed: 400 for an argument the function refuses, 503 while the function is not in the database yet (logged), else the generic 500. */
function readFailed(reply: FastifyReply, req: FastifyRequest, error: unknown, failed: string): FastifyReply {
  const refused = refusedArgument(error)
  if (refused !== null) return reply.status(400).send({ error: { code: "validation_error", message: withoutProviderNames(refused) } })
  if (isMissingFunctionError(error)) {
    req.log.warn({ route: req.routeOptions.url, err: error }, "Content check: the database function is missing")
    return reply.status(503).send({ error: UNAVAILABLE })
  }
  return sendInternalError(reply, req, error, failed)
}

/** Calls one of migration 929's functions; answers its data, or sends the failure and answers undefined. */
async function callReport(req: FastifyRequest, reply: FastifyReply, fn: string, args: Record<string, unknown>, failed: string): Promise<{ data: unknown } | undefined> {
  try {
    const { data, error } = await supabase.rpc(fn, args)
    if (error) {
      readFailed(reply, req, error, failed)
      return undefined
    }
    return { data }
  } catch (err) {
    sendInternalError(reply, req, err, failed)
    return undefined
  }
}

async function canSave(req: FastifyRequest): Promise<boolean> {
  // A read that only decides what is shown: quiet, and never a failure of the page.
  return isPlatformOperator(req.userId ?? "", "/v1/admin/content-check/settings", { quiet: true }).catch(() => false)
}

/** Whether the caller may settle or refund a stuck charge (the action routes' gate), as the list shows it. */
async function canActOnCharges(req: FastifyRequest): Promise<boolean> {
  return isPlatformOperator(req.userId ?? "", "/v1/admin/content-check/stuck-charges", { quiet: true }).catch(() => false)
}

/**
 * These checks, each with what decided it where its record names an item
 * (`decidingItem`: the item's position, and what it was on a record that kept
 * that), read in one query by id. A read that fails leaves the rows as they
 * are (no item shown), logged; a database without the columns answers
 * positions alone.
 */
async function withDecidingItems<R extends { id: string }>(req: FastifyRequest, rows: readonly R[]): Promise<R[]> {
  if (rows.length === 0) return [...rows]
  try {
    const { readDecidingItems } = await import("../../lib/content-check-audit.js")
    const items = await readDecidingItems(rows.map((r) => r.id))
    return rows.map((r) => {
      const item = items.get(r.id)
      return item ? { ...r, decidingItem: { index: item.index, kind: item.kind, role: item.role } } : r
    })
  } catch (e) {
    req.log.error({ route: req.routeOptions.url, err: e }, "Content check: the deciding items could not be read")
    return [...rows]
  }
}

/**
 * The page's blocked results, each with its hold's state and how many of its
 * copies are held (`heldState`, `heldCount`: the page offers its files only
 * when `held` with a copy), read in one query by id, never a key. A read that
 * fails leaves the list as it is (no state: no control), logged; a database
 * without the hold has none to show.
 */
async function withHeldStates<T extends { rows: Array<{ id: string; hook: string; decision: string }> }>(req: FastifyRequest, list: T): Promise<T> {
  const blocked = list.rows.filter((r) => r.hook === "result" && r.decision === "blocked").map((r) => r.id)
  if (blocked.length === 0) return list
  try {
    const { readHoldStates } = await import("../../lib/content-check-hold.js")
    const states = await readHoldStates(blocked)
    return {
      ...list,
      rows: list.rows.map((r) => {
        const hold = states.get(r.id)
        return hold ? { ...r, heldState: hold.state, heldCount: hold.heldCount, flaggedAtSec: hold.flaggedAtSec } : r
      }),
    }
  } catch (e) {
    req.log.warn({ route: req.routeOptions.url, err: e }, "Content check: the held files' states could not be read")
    return list
  }
}

export async function adminContentCheckRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/content-check/settings", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: contentCheckSettingsViewServed(await contentCheckSettingsView(await canSave(req))) }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the content check settings")
    }
  })

  app.put("/v1/admin/content-check/settings", { preHandler: requirePlatformOperator, config: SAVE_LIMIT }, async (req, reply) => {
    // Where provider details are hidden the page names no supplier, and a save may not either.
    const parsed = parseSettingsSave(req.body)
    if (!parsed.ok) return badRequest(reply, parsed.error)
    const checker = getContentChecker()
    const asked = parsed.data.settings
    // With no checker installed, the one save that means anything is turning the checks off (the default
    // provider's own mode included, when the page names it; a save without suppliers names none).
    if (!checker && !(asked.request === "off" && asked.result === "off" && (asked.suppliers?.kie ?? "off") === "off")) {
      return reply.status(409).send({ error: NO_CHECKER })
    }
    // No checker: no setting of its can be named (any key is refused).
    const problem = checkerValuesProblem(checker?.settingFields ?? [], asked.checker)
    if (problem) return reply.status(400).send({ error: { code: "validation_error", message: problem } })
    const expected = parsed.data.expectedUpdatedAt
    try {
      // The version the page pins, read once: a save over a newer one is refused here, before anything is written.
      const current = await readContentCheckSettingsRow()
      if (!sameRevision(current.updatedAt, expected)) return reply.status(409).send({ error: STALE })
      const before = current.saved ? current.settings : null
      // The default provider's mode, when the page leaves it out (one from before it existed), keeps what is stored;
      // a save without suppliers keeps every stored switch.
      const merged = settingsOfSave({ ...asked, suppliers: asked.suppliers ?? current.settings.suppliers }, current.settings)
      // A change of the default provider's mode to one that checks. A stored mode left as it is never blocks
      // a save: where provider details are hidden every save carries the stored mode as it is, and a refusal
      // of it would refuse a save of anything at all, and say a supplier is set.
      const kieChangedToChecking = merged.suppliers.kie !== "off" && merged.suppliers.kie !== current.settings.suppliers.kie
      // For a provider the installed checker does not judge, such a change could never act (and would write
      // the replacements mark for nothing).
      if (kieChangedToChecking && !contentCheckerServes("kie")) {
        return reply.status(409).send({ error: SUPPLIER_NOT_JUDGED })
      }
      // Its checks are recorded under its own supplier: a mode that checks is refused, before anything is
      // written, until the database takes it (migration 943). A cached probe; off needs none. Where provider
      // details are hidden only a change to such a mode is: every save there carries the stored mode.
      const asksDatabase = providerDetailsHidden() ? kieChangedToChecking : merged.suppliers.kie !== "off"
      if (asksDatabase && !(await databaseTakesKieSupplier())) {
        return reply.status(409).send({ error: databaseUpdatePendingServed(DATABASE_UPDATE_PENDING) })
      }
      // With no checker installed, its saved settings stay as they are: nothing here can read them.
      const after: ContentCheckSettings = checker ? merged : { ...merged, checker: current.settings.checker }
      // Written first and required, so a save can never stand unaudited.
      await recordContentCheckSettingsChange(req.userId!, "update_content_check_settings", { before, after })
      // A compare-and-set on the row's `updated_at`: another save landing between the read above and
      // this write is never overwritten, and the audit trail then says this one did not happen.
      let written: { updatedAt: string } | null
      try {
        written = await saveContentCheckSettingsRow(after, expected)
      } catch (e) {
        await recordContentCheckSettingsChange(req.userId!, "update_content_check_settings_failed", { before, after, reason: "error" }).catch(() => {})
        throw e
      }
      if (!written) {
        await recordContentCheckSettingsChange(req.userId!, "update_content_check_settings_failed", { before, after, reason: "stale" }).catch(() => {})
        return reply.status(409).send({ error: STALE })
      }
      invalidateSettingsCache()
      // What was just written, never a second read: a saved change is never answered as a failure. The
      // gate above is the platform operator's, so the caller may save.
      return { data: contentCheckSettingsViewServed(contentCheckSettingsViewOf(after, written.updatedAt, true)) }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to save the content check settings")
    }
  })

  app.get("/v1/admin/content-check/summary", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = contentCheckRangeQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    const failed = "Failed to read the content check summary"
    const res = await callReport(req, reply, "admin_content_check_summary", { p_env: getRuntimeEnv(), p_from: parsed.data.from, p_to: parsed.data.to }, failed)
    if (!res) return reply
    return reply.send({ data: contentCheckSummaryServed(contentCheckSummaryOf(res.data)) })
  })

  app.get("/v1/admin/content-check/daily", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = contentCheckDailyQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    const q = parsed.data
    const failed = "Failed to read the content check days"
    const res = await callReport(req, reply, "admin_content_check_daily", { p_env: getRuntimeEnv(), p_from: q.from, p_to: q.to, p_tz: q.tz ?? "UTC" }, failed)
    if (!res) return reply
    return reply.send({ data: { days: contentCheckDailyOf(res.data) } })
  })

  app.get("/v1/admin/content-check/checks", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = contentCheckListQuery.safeParse(contentCheckListQueryServed(req.query ?? {}))
    if (!parsed.success) return badRequest(reply, parsed.error)
    const q = parsed.data
    const failed = "Failed to read the content checks"
    const res = await callReport(req, reply, "admin_content_check_list", {
      p_env: getRuntimeEnv(),
      p_from: q.from,
      p_to: q.to,
      p_decisions: q.decision ?? null,
      p_hook: q.hook ?? null,
      p_supplier: q.supplier ?? null,
      p_model: q.model ?? null,
      p_user_id: q.userId ?? null,
      p_severe: q.severe === true ? true : null,
      p_disagree: q.disagree === true ? true : null,
      p_unreviewed: q.unreviewed === true ? true : null,
      p_errored: q.errored === true ? true : null,
      p_offset: q.offset ?? 0,
      p_limit: q.limit ?? 50,
    }, failed)
    if (!res) return reply
    const list = await withHeldStates(req, contentCheckListOf(res.data))
    return reply.send({ data: contentCheckListServed({ ...list, rows: await withDecidingItems(req, list.rows) }) })
  })

  app.get("/v1/admin/content-check/models", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = contentCheckModelsQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    const failed = "Failed to read the content check models"
    const res = await callReport(req, reply, "admin_content_check_models", { p_env: getRuntimeEnv(), p_from: parsed.data.from, p_to: parsed.data.to }, failed)
    if (!res) return reply
    return reply.send({ data: { models: contentCheckModelsOf(res.data) } })
  })

  app.get("/v1/admin/content-check/accounts", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = contentCheckAccountsQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    const q = parsed.data
    const failed = "Failed to read the content check accounts"
    const res = await callReport(req, reply, "admin_content_check_accounts", { p_env: getRuntimeEnv(), p_from: q.from, p_to: q.to, p_limit: q.limit ?? 50 }, failed)
    if (!res) return reply
    return reply.send({ data: { accounts: contentCheckAccountsOf(res.data) } })
  })

  app.post("/v1/admin/content-check/checks/:id/review", { preHandler: requireAdmin, config: REVIEW_LIMIT }, async (req, reply) => {
    const params = reviewParams.safeParse(req.params)
    if (!params.success) return badRequest(reply, params.error)
    const body = contentCheckReviewBody.safeParse(req.body)
    if (!body.success) return badRequest(reply, body.error)
    const failed = "Failed to save the review"
    const res = await callReport(req, reply, "admin_content_check_review", {
      p_env: getRuntimeEnv(),
      p_id: params.data.id,
      p_review: body.data.review,
      p_admin: req.userId ?? null,
    }, failed)
    if (!res) return reply
    const saved = contentCheckReviewOf(res.data)
    if (!saved) return reply.status(404).send({ error: { code: "not_found", message: "No check with that id in this environment." } })
    return reply.send({ data: saved })
  })

  app.get("/v1/admin/content-check/stuck-charges", { preHandler: requireAdmin }, async (req, reply) => {
    if (!hasCredits()) return reply.status(404).send({ error: NO_CREDITS })
    const parsed = stuckChargesQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const [rows, canAct] = await Promise.all([listStuckCharges(parsed.data.limit ?? 100), canActOnCharges(req)])
      return reply.send({ data: { rows: stuckChargesServed(rows), canAct } })
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the stuck charges")
    }
  })

  /** One action on one stuck charge: the block found, its audit row written first (503 when it cannot be), then `act`. */
  async function onStuckCharge(
    req: FastifyRequest,
    reply: FastifyReply,
    action: StuckChargeAction,
    act: (jobId: string, checkId: string) => Promise<string>,
  ): Promise<FastifyReply> {
    if (!hasCredits()) return reply.status(404).send({ error: NO_CREDITS })
    const params = stuckChargeParams.safeParse(req.params)
    if (!params.success) return badRequest(reply, params.error)
    const body = stuckChargeActionBody.safeParse(req.body ?? {})
    if (!body.success) return badRequest(reply, body.error)
    const checkId = params.data.checkId
    try {
      const charge = await readStuckCharge(checkId)
      if (!charge) return reply.status(404).send({ error: { code: "not_found", message: "No blocked result with that check in this environment." } })
      // Only an open charge past its grace: a closed one has its outcome, and a young one's own settle may still land.
      if (charge.chargeKept !== null) {
        return reply.status(409).send({
          error: { code: "charge_closed", message: charge.chargeKept ? "This charge is already settled: it was kept." : "This charge is already closed: it was not kept." },
        })
      }
      if (charge.inGrace) {
        return reply.status(409).send({
          error: { code: "charge_in_grace", message: "This result was blocked less than five minutes ago, and its own settle may still land. Try again in a few minutes." },
        })
      }
      try {
        await recordStuckChargeAction(req.userId!, action, charge.jobId, checkId)
      } catch (e) {
        req.log.error({ route: req.routeOptions.url, err: e, action }, "Content check: the audit row of a charge action could not be written; the action was not taken")
        return reply.status(503).send({ error: AUDIT_UNAVAILABLE })
      }
      const outcome = await act(charge.jobId, checkId)
      await recordStuckChargeOutcome(req.userId!, action, charge.jobId, checkId, outcome)
      return reply.send({ data: { outcome: stuckChargeOutcomeServed(outcome) } })
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to act on the stuck charge")
    }
  }

  app.post("/v1/admin/content-check/stuck-charges/:checkId/settle", { preHandler: requirePlatformOperator, config: CHARGE_ACTION_LIMIT }, async (req, reply) =>
    onStuckCharge(req, reply, "content_check_charge_settle", async (jobId, checkId) => {
      // The same settle the block and the sweep run (idempotent: the hold's compare-and-set decides once).
      const [{ keepBlockedCharge }, { settleFinalizedJobCredits }] = await Promise.all([
        import("../../lib/content-check-charge.js"),
        import("../../lib/deferred-child-settlement.js"),
      ])
      return keepBlockedCharge(jobId, checkId, { settle: settleFinalizedJobCredits })
    }))

  app.post("/v1/admin/content-check/stuck-charges/:checkId/refund", { preHandler: requirePlatformOperator, config: CHARGE_ACTION_LIMIT }, async (req, reply) =>
    onStuckCharge(req, reply, "content_check_charge_refund", async (jobId, checkId) => {
      const { refundKeptCharge } = await import("../../lib/content-check-charge.js")
      return refundKeptCharge(jobId, checkId)
    }))

  app.post("/v1/admin/content-check/checks/:id/release", { preHandler: requirePlatformOperator, config: CHARGE_ACTION_LIMIT }, async (req, reply) => {
    const params = heldParams.safeParse(req.params)
    if (!params.success) return badRequest(reply, params.error)
    const body = z.strictObject({}).safeParse(req.body)
    if (!body.success) return badRequest(reply, body.error)
    try {
      const { readHold } = await import("../../lib/content-check-hold.js")
      const record = await readHold(params.data.id)
      if (!record) return reply.status(404).send({ error: NOTHING_HELD })
      const { releaseVideo } = await import("../lib/content-check-release.js")
      const result = await releaseVideo(record, req.userId!)
      if (result !== "released") return reply.status(409).send({ error: { code: "not_releasable", message: "This video is no longer eligible for release." } })
      return reply.send({ data: { jobId: record.jobId } })
    } catch {
      req.log.error({ checkId: params.data.id }, "Could not verify video release")
      return reply.status(503).send({ error: { code: "release_failed", message: "Release could not be verified. Refresh the job before trying again." } })
    }
  })

  app.get("/v1/admin/content-check/checks/:id/held", { preHandler: requireAdmin }, async (req, reply) => {
    const params = heldParams.safeParse(req.params)
    if (!params.success) return badRequest(reply, params.error)
    try {
      const { readHold } = await import("../../lib/content-check-hold.js")
      const record = await readHold(params.data.id)
      if (!record) return reply.status(404).send({ error: NOTHING_HELD })
      const manifest = heldManifestOf(record)
      if (manifest.files.some(f => f.kind === "video") && await canSave(req)) {
        const { videoReleaseState } = await import("../lib/content-check-release.js")
        const release = await videoReleaseState(record, req.userId!).catch(() => "unavailable")
        if (release !== "unavailable") return reply.send({ data: { ...manifest, release } })
      }
      return reply.send({ data: manifest })
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the check's held files")
    }
  })

  app.get("/v1/admin/content-check/checks/:id/held/:index", { preHandler: requireAdmin, config: HELD_VIEW_LIMIT }, async (req, reply) => {
    const params = heldFileParams.safeParse(req.params)
    if (!params.success) return badRequest(reply, params.error)
    const { id, index } = params.data
    try {
      const [{ readHold }, { streamHeldR2Object }] = await Promise.all([import("../../lib/content-check-hold.js"), import("../../lib/storage.js")])
      const record = await readHold(id)
      const key = record ? viewableHeldKey(record, index) : null
      if (!record || !key) return reply.status(404).send({ error: NOT_VIEWABLE })
      const range = singleRangeOf(req.headers.range)
      // Recorded before a byte is served; a view that cannot be recorded is not served.
      try {
        await recordHeldView(req.userId!, id, record.jobId, index, range)
      } catch (e) {
        req.log.error({ route: req.routeOptions.url, err: e }, "Content check: the audit row of a held file's view could not be written; nothing was served")
        return reply.status(503).send({ error: AUDIT_UNAVAILABLE })
      }
      const object = await streamHeldR2Object(key, range ? { range } : {})
      if (!object) return reply.status(404).send({ error: NOT_VIEWABLE })
      const served = servedTypeOf(object.contentType)
      reply
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("Referrer-Policy", "no-referrer")
        .header("Accept-Ranges", "bytes")
        .header("Content-Type", served.contentType)
        .header("Content-Disposition", served.disposition)
      if (object.contentLength !== null) reply.header("Content-Length", String(object.contentLength))
      if (object.contentRange) reply.header("Content-Range", object.contentRange).status(206)
      return reply.send(object.body)
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to serve the held file")
    }
  })

  app.get("/v1/admin/content-check/jobs/:jobId", { preHandler: requireAdmin }, async (req, reply) => {
    const params = jobParams.safeParse(req.params)
    if (!params.success) return badRequest(reply, params.error)
    const failed = "Failed to read the job's content checks"
    const res = await callReport(req, reply, "admin_content_check_job", { p_env: getRuntimeEnv(), p_job_id: params.data.jobId }, failed)
    if (!res) return reply
    // The texts a rewritten request sent: a read that fails leaves the checks on the page (null, logged).
    let sentTexts: StoredSentTexts[] | null
    try {
      sentTexts = await readSentTexts(params.data.jobId)
    } catch (e) {
      req.log.error({ route: req.routeOptions.url, err: e }, "Content check: the texts sent could not be read")
      sentTexts = null
    }
    const list = await withHeldStates(req, { rows: contentCheckJobRowsOf(res.data) })
    return reply.send({ data: { rows: contentCheckJobRowsServed(await withDecidingItems(req, list.rows)), sentTexts } })
  })
}
