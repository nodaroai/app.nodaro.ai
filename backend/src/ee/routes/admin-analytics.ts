import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { config } from "../../lib/config.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { requireOwnCredential } from "../middleware/own-credential.js"
import { requireAdminInApp } from "../middleware/require-admin-in-app.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { isLoopsConfigured } from "../lib/loops-client.js"
import { runAnalytics } from "../analytics/cron.js"
import { startDetached } from "../analytics/detached.js"
import { AD_SPEND, isOfBook, PROVIDER_INVOICES, readAmounts, saveAmount, type Book } from "../analytics/inputs.js"
import { finalAnswer, FIRST_EXPERIMENT, type ExperimentResult } from "../analytics/models/experiment.js"
import {
  atRiskAsServed,
  checksAsServed,
  exportAsServed,
  healthAsServed,
  healthMapAsServed,
  numbersAsServed,
  runsAsServed,
  sourcesAsServed,
} from "../analytics/provider-details-view.js"
import { MAX_HEALTH_IDS, readAtRisk, readChecks, readExperimentsOf, readHealthDays, readHealthOf, readNewestRuns, readNumbers } from "../analytics/read.js"
import { runWithoutWords } from "../analytics/run-log.js"
import { runsHere } from "../analytics/runs-here.js"
import { readExperiment, readResult, saveExperiment, type KeptExperiment } from "../analytics/store.js"
import { wholeWarehouseTables } from "../analytics/sync-state.js"
import { WAREHOUSE_TABLES } from "../analytics/warehouse/data-map.js"
import { exportPerson } from "../analytics/warehouse/export-person.js"
import { warehouseSetup, warehouseStore } from "../analytics/warehouse/setup.js"
import { readCreditUnitChange } from "../analytics/warehouse/source-reader.js"

/**
 * The customer numbers for admins (Cloud only), as of the last nightly run
 * (ee/analytics/):
 *
 * GET  /v1/admin/analytics/numbers          the company's numbers, the checks
 *   that hold them to outside totals, the newest runs and what is set up
 * GET  /v1/admin/analytics/sources          what each source of customers is
 *   worth, and who of it is still here
 * POST /v1/admin/analytics/run              start a run now (409 while one runs)
 * GET  /v1/admin/analytics/at-risk          the customers at risk of leaving
 * GET  /v1/admin/analytics/health?ids=      how up to 200 accounts are doing
 * GET  /v1/admin/analytics/customers/:id    an account's scores over time and
 *   the experiments it is in
 * GET  /v1/admin/analytics/customers/:id/export   everything the warehouse
 *   knows of one person, as a file, for when they ask
 * GET/PUT /v1/admin/analytics/ad-spend            what was spent on a source in a month
 * GET/PUT /v1/admin/analytics/provider-invoices   what a provider invoiced for a month
 * PUT  /v1/admin/analytics/experiment       start, stop, or keep a tenth aside
 *
 * Admins only. The numbers answer an admin signed in to the app or an admin's
 * own key, never an app's token; a key is told how a run went without its
 * words. What is about one person (at risk, an account, an export), and
 * whatever changes something, answers an admin signed in to the app alone.
 *
 * Where provider details are hidden (lib/provider-details.ts) the provider
 * invoices are not registered (404), and every answer leaves out what runs cost
 * the platform and what is worked out from it (ee/analytics/provider-details-view.ts).
 */

const READ_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute" } }
const WRITE_LIMIT = { rateLimit: { max: 30, timeWindow: "1 minute" } }
const RUN_LIMIT = { rateLimit: { max: 3, timeWindow: "10 minutes" } }
/** An export reads everything of a person; a few a minute is plenty. */
const EXPORT_LIMIT = { rateLimit: { max: 5, timeWindow: "1 minute" } }

const HISTORY_DAYS = 120

const risk = z.enum(["low", "medium", "high"])
const isoTime = z.string().max(40).refine((s) => Number.isFinite(Date.parse(s)), "must be a time").transform((s) => new Date(s).toISOString())
const atRiskQuery = z.object({
  risk: z.union([risk, z.array(risk).min(1)]).default(["high", "medium"]),
  search: z.string().trim().max(100).optional(),
  from: isoTime.optional(),
  to: isoTime.optional(),
  // A source's key: it is only ever compared.
  source: z.string().trim().min(1).max(80).regex(/^\P{Cc}+$/u).optional(),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})
const idsQuery = z.object({
  ids: z
    .string()
    .min(1)
    .transform((s) => s.split(",").map((p) => p.trim().toLowerCase()).filter((p) => p.length > 0))
    .pipe(z.array(z.uuid()).min(1).max(MAX_HEALTH_IDS)),
})
const userParams = z.object({ id: z.uuid() })
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "must be a month like 2026-11")
/** A source key or a provider: it is only ever compared and shown. */
const label = z.string().trim().min(1).max(80).regex(/^\P{Cc}+$/u)
const amountBody = z.object({ month, of: label, usd: z.number().min(0).max(99_999_999).nullable() })
const experimentBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("stop") }),
  // When it is over: a new draw, with a tenth that gets no messages.
  z.object({ action: z.literal("hold-a-tenth") }),
])

function badRequest(reply: FastifyReply, error: z.ZodError) {
  const issue = error.issues[0]
  const path = issue?.path.join(".")
  return reply.status(400).send({ error: { code: "validation_error", message: issue ? (path ? `${path}: ${issue.message}` : issue.message) : "invalid request" } })
}

const NOT_HERE = { error: { code: "not_here", message: "A run starts only where scheduled work runs: this environment shares its database with one that does." } }
const ALREADY_RUNNING = { error: { code: "already_running", message: "A run is already under way." } }

/** The numbers: to an admin, by their own sign-in or key. */
const NUMBERS = { preHandler: [requireAdmin, requireOwnCredential], config: READ_LIMIT }
/** About one person: to an admin signed in to the app. What changes something names the same gate at its route. */
const signedIn = (config: object) => ({ preHandler: requireAdminInApp, config })

const today = (): string => new Date().toISOString().slice(0, 10)

const HOLDOUT_SHARE = 0.1

/** The experiment after what an admin asked for; null when it is not in a state for that. `last` is what the last night said of it. */
export function nextExperiment(settings: KeptExperiment, action: "start" | "stop" | "hold-a-tenth", on: string, last: ExperimentResult | null): KeptExperiment | null {
  switch (action) {
    case "start":
      return settings.startedOn === null ? { ...settings, startedOn: on, endedOn: null } : null
    case "stop":
      return settings.startedOn !== null && settings.endedOn === null ? { ...settings, endedOn: on } : null
    case "hold-a-tenth": {
      // A new key draws again, so who was in the first experiment does not decide who is held out now; what the first said stays beside it.
      const before = finalAnswer(settings, last)
      if (before === null) return null
      const nth = Number(/-(\d+)$/.exec(settings.key)?.[1] ?? 1)
      return { key: FIRST_EXPERIMENT.key.replace(/-\d+$/, `-${nth + 1}`), controlShare: HOLDOUT_SHARE, startedOn: on, endedOn: null, before }
    }
  }
}

function setupView() {
  const warehouse = warehouseSetup()
  return {
    runsHere: runsHere(),
    warehouse: { on: warehouse.wanted, problems: warehouse.problems },
    recordings: { on: config.CLARITY_EXPORT_TOKEN.trim() !== "" },
    mailing: { on: isLoopsConfigured() },
  }
}

function registerNumbers(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/numbers", NUMBERS, async (req, reply) => {
    try {
      const [numbers, checks, runs, experiment] = await Promise.all([readNumbers(), readChecks(), readNewestRuns(), readExperiment()])
      return {
        data: {
          numbers: numbersAsServed(numbers),
          checks: checksAsServed(checks),
          // Served before a key's runs lose their words: a step's status is told from them.
          runs: req.authKind === "jwt" ? runsAsServed(runs) : runsAsServed(runs).map(runWithoutWords),
          experiment,
          setup: setupView(),
        },
      }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the numbers")
    }
  })

  app.get("/v1/admin/analytics/sources", NUMBERS, async (req, reply) => {
    try {
      const { asOf, computedAt, revenue, sources: read, retention } = await readNumbers()
      const sources = sourcesAsServed(read)
      return { data: { asOf, computedAt, until: revenue?.until ?? null, sources: sources?.sources ?? [], totals: sources?.totals ?? null, retention } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load what the sources are worth")
    }
  })

  app.post("/v1/admin/analytics/run", { preHandler: requireAdminInApp, config: RUN_LIMIT }, async (req, reply) => {
    if (!runsHere()) return reply.status(409).send(NOT_HERE)
    try {
      if (!(await startRun(req))) return reply.status(409).send(ALREADY_RUNNING)
      req.log.info({ admin: req.userId }, "a run of the customer numbers was started by hand")
      return reply.status(202).send({ data: { started: true } })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to start a run")
    }
  })
}

/** Starts a run and answers once it is under way: it takes minutes, and the admin reads how it goes from its log. False: one is under way already. */
function startRun(req: FastifyRequest): Promise<boolean> {
  return new Promise((resolve, reject) => {
    startDetached(
      async () => resolve((await runAnalytics("admin", { taken: () => resolve(true) })) !== null),
      (err) => {
        req.log.error({ err }, "the analytics run failed")
        reject(err)
      },
    )
  })
}

function registerAtRisk(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/at-risk", signedIn(READ_LIMIT), async (req, reply) => {
    const parsed = atRiskQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    const { risk: asked, search, from, to, source, page, pageSize } = parsed.data
    try {
      return { data: atRiskAsServed(await readAtRisk({ risks: Array.isArray(asked) ? asked : [asked], ...(search ? { search } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(source ? { source } : {}), page, pageSize })) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load who is at risk")
    }
  })

  app.get("/v1/admin/analytics/health", signedIn(READ_LIMIT), async (req, reply) => {
    const parsed = idsQuery.safeParse(req.query ?? {})
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      return { data: healthMapAsServed(await readHealthOf(parsed.data.ids)) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the health scores")
    }
  })
}

function registerCustomer(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/customers/:id", signedIn(READ_LIMIT), async (req, reply) => {
    const params = userParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, params.error)
    const { id } = params.data
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10)
    try {
      const [health, days, experiments] = await Promise.all([readHealthOf([id]), readHealthDays(id, since), readExperimentsOf(id)])
      const one = health[id]
      return { data: { health: one === undefined ? null : healthAsServed(one), days, experiments } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the account's scores")
    }
  })

  app.get("/v1/admin/analytics/customers/:id/export", signedIn(EXPORT_LIMIT), async (req, reply) => {
    const params = userParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, params.error)
    try {
      const [whole, changedAt] = await Promise.all([wholeWarehouseTables(), readCreditUnitChange()])
      const result = exportAsServed(await exportPerson(params.data.id, WAREHOUSE_TABLES, { store: warehouseStore(), whole, context: { creditUnit: { changedAt }, names: null, toThemself: true } }))
      req.log.info({ admin: req.userId, person: params.data.id }, "a person's data was exported")
      return reply
        .header("content-type", "application/json; charset=utf-8")
        .header("content-disposition", `attachment; filename="customer-${params.data.id}.json"`)
        .header("cache-control", "no-store")
        .send(JSON.stringify(result, null, 2))
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to export the person's data")
    }
  })
}

/** The amounts of a book an admin keeps by hand. */
const amountsOf = (book: Book, name: string) => async (req: FastifyRequest, reply: FastifyReply) => {
  try {
    return { data: await readAmounts(book) }
  } catch (err) {
    return sendInternalError(reply, req, err, `Failed to load ${name}`)
  }
}

const writeAmountOf = (book: Book, name: string) => async (req: FastifyRequest, reply: FastifyReply) => {
  const parsed = amountBody.safeParse(req.body)
  if (!parsed.success) return badRequest(reply, parsed.error)
  // One entered before it was asked for can still be taken away.
  if (parsed.data.usd !== null && !isOfBook(book, parsed.data.of)) return reply.status(400).send({ error: { code: "validation_error", message: "of: is not one of those an amount is kept of" } })
  try {
    await saveAmount(book, parsed.data, req.userId ?? "")
    return { data: { saved: true } }
  } catch (err) {
    return sendInternalError(reply, req, err, `Failed to save ${name}`)
  }
}

function registerInputs(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/ad-spend", NUMBERS, amountsOf(AD_SPEND, "the ad spend"))
  app.put("/v1/admin/analytics/ad-spend", { preHandler: requireAdminInApp, config: WRITE_LIMIT }, writeAmountOf(AD_SPEND, "the ad spend"))
  // An invoice names its provider and what runs cost the platform: where provider details are hidden the book is not there at all.
  if (!providerDetailsHidden()) {
    app.get("/v1/admin/analytics/provider-invoices", NUMBERS, amountsOf(PROVIDER_INVOICES, "the provider invoices"))
    app.put("/v1/admin/analytics/provider-invoices", { preHandler: requireAdminInApp, config: WRITE_LIMIT }, writeAmountOf(PROVIDER_INVOICES, "the provider invoices"))
  }

  app.put("/v1/admin/analytics/experiment", { preHandler: requireAdminInApp, config: WRITE_LIMIT }, async (req, reply) => {
    const parsed = experimentBody.safeParse(req.body)
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const [settings, last] = await Promise.all([readExperiment(), readResult("experiment")])
      const next = nextExperiment(settings, parsed.data.action, today(), last?.data ?? null)
      if (!next) return reply.status(409).send({ error: { code: "not_now", message: "The experiment is not in a state for that." } })
      await saveExperiment(next, req.userId ?? "")
      return { data: next }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to change the experiment")
    }
  })
}

export async function adminAnalyticsRoutes(app: FastifyInstance): Promise<void> {
  registerNumbers(app)
  registerAtRisk(app)
  registerCustomer(app)
  registerInputs(app)
}
