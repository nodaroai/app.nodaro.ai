import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { requireOwnCredential } from "../middleware/own-credential.js"
import { requireAdminInApp } from "../middleware/require-admin-in-app.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { startDetached } from "../analytics/detached.js"
import { runsHere } from "../analytics/runs-here.js"
import { readFailures, readLastThings, readTimeline } from "../analytics/weekly/drill.js"
import { PATTERNS, type Pattern } from "../analytics/weekly/findings.js"
import { sourceWords } from "../analytics/weekly/names.js"
import { cannotBeMade, isLate, makeLastWeek } from "../analytics/weekly/run.js"
import { STEPS } from "../analytics/weekly/steps.js"
import { countPeople, readEmails, readExamples, readPeople, readSummary, readWeeks, type WeekSummary } from "../analytics/weekly/store.js"
import { toldRecordings } from "../analytics/weekly/told.js"
import { isWeek, lastWeek, weekAfter, weekBefore, weekRange, weekWords } from "../analytics/weekly/week.js"
import { PATTERN_WORDS } from "../analytics/weekly/words.js"

/**
 * The weekly summary of what users did, for admins (Cloud only,
 * ee/analytics/weekly/):
 *
 * GET  /v1/admin/analytics/weekly                  the weeks there are, and whether one can be made here
 * GET  /v1/admin/analytics/weekly/:week            one of them (`newest` for the last): its
 *   words in English and Hebrew, its numbers, its findings with example people
 * POST /v1/admin/analytics/weekly                  make the last whole week's; one that is there only
 *   with `replace`, and only on the day after the week ended; none (409) until
 *   its payments and days were read to its end
 * GET  /v1/admin/analytics/weekly/:week/people     everyone a finding is about (`finding=`),
 *   by group and by source, with how far each got and the last thing they did
 * GET  /v1/admin/analytics/weekly/:week/people/:id what one of them did that week, in order
 * GET  /v1/admin/analytics/weekly/:week/runs       the failed runs behind a finding: by model,
 *   by kind of run, and one by one with the run's id
 *
 * Admins only. The numbers and the words answer an admin signed in to the app
 * or an admin's own key, never an app's token; a key is told of a page only by the
 * words our own are made of. People are named, and a week is made, only to an admin
 * signed in to the app.
 */

const READ_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute" } }
const MAKE_LIMIT = { rateLimit: { max: 3, timeWindow: "10 minutes" } }
const PAGE_SIZE = 25

const weekParam = z.object({ week: z.string().refine(isWeek, "must be the Monday a week began") })
const weekOrNewest = z.object({ week: z.union([z.literal("newest"), z.string().refine(isWeek, "must be the Monday a week began")]) })
const personParams = weekParam.extend({ id: z.uuid() })
/** A finding's key, a source or a model: it is only ever compared. */
const text = z.string().trim().min(1).max(200).regex(/^\P{Cc}+$/u)
const pageNumber = z.coerce.number().int().min(0).max(10_000).default(0)
const peopleQuery = z.object({ finding: text, pattern: z.enum(PATTERNS).optional(), source: text.optional(), page: pageNumber })
const runsQuery = z.object({ finding: text, model: text.optional(), kind: text.optional(), page: pageNumber })
const makeBody = z.object({ replace: z.boolean().default(false) }).strict()

function badRequest(reply: FastifyReply, error: z.ZodError) {
  const issue = error.issues[0]
  const path = issue?.path.join(".")
  return reply.status(400).send({ error: { code: "validation_error", message: issue ? (path ? `${path}: ${issue.message}` : issue.message) : "invalid request" } })
}

const NO_WEEK = { error: { code: "not_found", message: "There is no summary of that week." } }
const TOO_LATE = { error: { code: "too_late", message: "That week was summed up when it ended. What it looks like now is not what it was, so it is not made again." } }
const ALREADY_THERE = { error: { code: "already_there", message: "That week has a summary. It is replaced only when that is asked for." } }
const NOT_HERE = { error: { code: "not_here", message: "A week is made only where scheduled work runs: this environment shares its database with one that does." } }

const notReady = (why: string) => ({ error: { code: "not_ready", message: `That week cannot be summed up yet: ${why}. They are read every night.` } })

const NUMBERS = { preHandler: [requireAdmin, requireOwnCredential], config: READ_LIMIT }

/** A week with the words its keys stand for, so every reader says them alike. */
function summaryView(summary: WeekSummary) {
  const { data } = summary
  return {
    ...summary,
    // Which of a model's texts were not used; why, in which its own words are, stays here.
    data: { ...data, refused: (data.refused ?? []).map((r) => r.split(":")[0] ?? "") },
    label: weekWords(summary.week),
    previousWeek: weekBefore(summary.week),
    nextWeek: weekAfter(summary.week),
    sourceNames: Object.fromEntries([...data.sources.map((s) => s.source), ...data.findings.flatMap((f) => (f.source === null ? [] : [f.source]))].map((key) => [key, sourceWords(key)])),
    patternWords: PATTERN_WORDS,
  }
}

function registerWeeks(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/weekly", NUMBERS, async (req, reply) => {
    try {
      const weeks = await readWeeks()
      return { data: { weeks: weeks.map((w) => ({ ...w, label: weekWords(w.week) })), runsHere: runsHere() } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the weeks")
    }
  })

  app.get("/v1/admin/analytics/weekly/:week", NUMBERS, async (req, reply) => {
    const params = weekOrNewest.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, params.error)
    try {
      const summary = await readSummary(params.data.week === "newest" ? undefined : params.data.week)
      if (!summary) return reply.status(404).send(NO_WEEK)
      if (req.authKind === "jwt") return { data: { ...summaryView(summary), examples: await readExamples(summary.week) } }
      const clarity = toldRecordings(summary.data.clarity)
      return { data: { ...summaryView({ ...summary, data: { ...summary.data, clarity } }), examples: [] } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the week")
    }
  })

  app.post("/v1/admin/analytics/weekly", { preHandler: requireAdminInApp, config: MAKE_LIMIT }, async (req, reply) => {
    const body = makeBody.safeParse(req.body ?? {})
    if (!body.success) return badRequest(reply, body.error)
    if (!runsHere()) return reply.status(409).send(NOT_HERE)
    const { replace } = body.data
    const now = Date.now()
    const week = lastWeek(now)
    let before: string | null
    try {
      const there = await readSummary(week)
      if (there !== null && isLate(week, now)) return reply.status(409).send(TOO_LATE)
      // A page that was open since before it was written would not know that there is one.
      if (there !== null && !replace) return reply.status(409).send(ALREADY_THERE)
      // What is missing of the payments is read again for it.
      const why = await cannotBeMade(weekRange(week))
      if (why !== null) return reply.status(409).send(notReady(why))
      before = there?.createdAt ?? null
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to start the week's summary")
    }
    req.log.info({ admin: req.userId, week, replace }, "a week's summary was asked for by hand")
    // It takes a minute or two: the admin's page looks at that week until what is there is another.
    startDetached(() => makeLastWeek(now, { replace }), (err) => req.log.error({ err }, "the week's summary could not be made"))
    return reply.status(202).send({ data: { started: true, week, before } })
  })
}

/** People by name: to an admin signed in to the app alone. */
const NAMED = { preHandler: requireAdminInApp, config: READ_LIMIT }

/** The people of a finding as the screen shows them, each with the last thing they did. */
async function peopleView(week: string, query: z.infer<typeof peopleQuery>) {
  const { finding, pattern, source, page } = query
  const answer = await readPeople({ week, finding, page, pageSize: PAGE_SIZE, ...(pattern ? { pattern } : {}), ...(source ? { source } : {}) })
  const last = await readLastThings(answer.people.map((p) => p.userId), weekRange(week))
  return {
    total: answer.total,
    pageSize: PAGE_SIZE,
    steps: STEPS,
    sources: answer.sources.map((s) => ({ ...s, name: sourceWords(s.source) })),
    people: answer.people.map((p) => ({
      ...p,
      patternWords: p.pattern === null ? null : (PATTERN_WORDS[p.pattern as Pattern] ?? null),
      sourceName: sourceWords(p.detail.source),
      last: last.get(p.userId) ?? null,
    })),
  }
}

function registerPeople(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/weekly/:week/people", NAMED, async (req, reply) => {
    const params = weekParam.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, params.error)
    const query = peopleQuery.safeParse(req.query ?? {})
    if (!query.success) return badRequest(reply, query.error)
    try {
      return { data: await peopleView(params.data.week, query.data) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the people")
    }
  })

  app.get("/v1/admin/analytics/weekly/:week/people/:id", NAMED, async (req, reply) => {
    const params = personParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, params.error)
    try {
      return { data: await readTimeline(params.data.id, weekRange(params.data.week)) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load what the account did")
    }
  })
}

function registerRuns(app: FastifyInstance): void {
  app.get("/v1/admin/analytics/weekly/:week/runs", NAMED, async (req, reply) => {
    const params = weekParam.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, params.error)
    const query = runsQuery.safeParse(req.query ?? {})
    if (!query.success) return badRequest(reply, query.error)
    const { week } = params.data
    const { finding, model, kind, page } = query.data
    try {
      const [people, failures] = await Promise.all([
        countPeople(week, finding),
        readFailures(weekRange(week), finding, { page, pageSize: PAGE_SIZE, ...(model ? { model } : {}), ...(kind ? { kind } : {}) }),
      ])
      const emails = await readEmails([...new Set(failures.runs.map((r) => r.userId))])
      return { data: { ...failures, pageSize: PAGE_SIZE, people, runs: failures.runs.map((r) => ({ ...r, email: emails.get(r.userId) ?? null })) } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the failed runs")
    }
  })
}

export async function adminWeeklyRoutes(app: FastifyInstance): Promise<void> {
  registerWeeks(app)
  registerPeople(app)
  registerRuns(app)
}
