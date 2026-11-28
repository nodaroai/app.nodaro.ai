import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { hasCredits } from "../../lib/config.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { readBounded, readChargesByJob, readJobs, readOptional, readPayments } from "../journey/dashboard-reads.js"
import { healthAt, type HealthHistory } from "../journey/health.js"
import { readHealthMoment, readMilestoneJobs, type MilestoneJobs } from "../journey/health-reads.js"
import { buildMilestones } from "../journey/milestones.js"
import { buildOverview } from "../journey/overview.js"
import { readConsent, readEarlyActivity, readFirstSteps, readFreeCreditFacts, readJobCounts, readSubscription, readVisitStarts } from "../journey/overview-reads.js"
import { buildVisitsView, periodStart, VISIT_PERIODS, type VisitSessionRow } from "../journey/visits.js"

/**
 * The admin's per-user dashboard, the parts every edition with an admin panel
 * has (the money parts are admin-user-money.ts, Cloud only):
 *
 * GET /v1/admin/users/:id/visits?days=2|3|7|30|all   each visit (newest first,
 *   at most 200): start, end, length, where from, pages, and what the person
 *   made during it and what it cost them in credits; plus the period's totals.
 * GET /v1/admin/users/:id/overview   the marketing-email consent, the jobs
 *   summary (with the admin Jobs page link), the milestones, and a rule-based
 *   health score now and a week ago (journey/health.ts holds the rules). Every
 *   read is a count or an ordered, limited query (journey/health-reads.ts), so
 *   a heavy account answers as fast as a new one.
 *
 * Admins only; the routes write nothing. A journey table that has not reached
 * this database yet reads as empty: the answer then has no visits, never a 500.
 */

export const MAX_VISITS = 200
const DAY_MS = 86_400_000
const HEALTH_WINDOW_DAYS = 45

const VISIT_COLUMNS = "id, started_at, last_seen_at, channel, source, site, landing_path, pageview_count"

const userParams = z.object({ id: z.uuid() })
const visitsQuery = z.object({ days: z.enum(VISIT_PERIODS).default("30") })

/** The account exists; `false` answers 404. */
async function accountExists(id: string): Promise<boolean> {
  const row = await readOptional<{ id: string }>(supabase.from("profiles").select("id").eq("id", id).maybeSingle())
  return row !== null
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.status(400).send({ error: { code: "validation_error", message } })
}

const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: "not_found", message: "User not found" } })

async function readVisits(userId: string, from: string | null) {
  return readBounded<VisitSessionRow>((a, b) => {
    let q = supabase.from("visitor_sessions").select(VISIT_COLUMNS).eq("user_id", userId)
    if (from) q = q.gte("started_at", from)
    return q.order("started_at", { ascending: false }).order("id", { ascending: false }).range(a, b)
  }, MAX_VISITS)
}

interface OverviewProfile {
  readonly id: string
  readonly email: string | null
  readonly created_at: string | null
  readonly subscription_credits?: number | null
  readonly topup_credits?: number | null
}

async function readHistoryParts(userId: string, visitStartsRead: Promise<readonly string[]>) {
  const credits = hasCredits()
  const [visitStarts, subscription, payments] = await Promise.all([
    visitStartsRead,
    credits ? readSubscription(userId) : Promise.resolve(null),
    credits ? readPayments(userId) : Promise.resolve(null),
  ])
  return { visitStarts, subscription, payments }
}

function healthHistory(parts: Awaited<ReturnType<typeof readHistoryParts>>, profile: OverviewProfile, milestoneJobs: MilestoneJobs): HealthHistory {
  const credits = hasCredits()
  const { visitStarts, subscription, payments } = parts
  // The plan's credits: what its newest payment granted (payments are newest first).
  const allotment = payments?.rows.find((p) => p.type === "subscription" && (p.credits_granted ?? 0) > 0)?.credits_granted ?? 0
  const current = subscription && subscription.status !== "canceled" ? subscription : null
  const planStart = current?.current_period_start ?? null
  const planEnd = current?.current_period_end ?? null
  const firstDone = milestoneJobs.successes[0]
  return {
    visitStarts,
    firstSuccessAt: firstDone?.created_at ?? null,
    creditsNow: credits ? (profile.subscription_credits ?? 0) + (profile.topup_credits ?? 0) : null,
    planCreditsNow: credits ? (profile.subscription_credits ?? 0) : null,
    plan: planStart && planEnd && allotment > 0 ? { periodStart: planStart, periodEnd: planEnd, allotment } : null,
  }
}

/** The overview of an account; `null` when it does not exist. */
async function loadOverview(userId: string) {
  const columns = hasCredits() ? "id, email, created_at, subscription_credits, topup_credits" : "id, email, created_at"
  const profile = await readOptional<OverviewProfile>(supabase.from("profiles").select(columns).eq("id", userId).maybeSingle())
  if (!profile) return null
  const now = Date.now()
  const weekAgo = now - 7 * DAY_MS
  const thirtyDaysAgo = new Date(now - 30 * DAY_MS).toISOString()
  const visitStarts = readVisitStarts(userId, new Date(now - HEALTH_WINDOW_DAYS * DAY_MS).toISOString())
  const parts = readHistoryParts(userId, visitStarts)
  const nowRead = readHealthMoment(userId, now, false, visitStarts)
  const lastJobAt = nowRead.then((m) => m.lastJobAt)
  const [consent, allTime, last30Days, milestoneJobs, activity, steps, freeCredits, momentNow, momentWeekAgo, historyParts] = await Promise.all([
    readConsent(userId),
    readJobCounts(userId, null, lastJobAt),
    readJobCounts(userId, thirtyDaysAgo, lastJobAt),
    readMilestoneJobs(userId),
    readEarlyActivity(userId, profile.created_at),
    readFirstSteps(userId),
    hasCredits() ? readFreeCreditFacts(userId) : Promise.resolve(null),
    nowRead,
    readHealthMoment(userId, weekAgo, hasCredits(), visitStarts),
    parts,
  ])
  const history = healthHistory(historyParts, profile, milestoneJobs)
  return buildOverview({
    email: profile.email,
    consent,
    allTime,
    last30Days,
    milestones: buildMilestones({
      successes: milestoneJobs.successes,
      firstVideo: milestoneJobs.firstVideo,
      signupAt: profile.created_at,
      activity,
      firstShareAt: steps.shareAt,
      firstWorkflowAt: steps.workflowAt,
      firstTemplateWorkflowAt: steps.templateWorkflowAt,
      firstInvitationAt: steps.invitationAt,
      freeCredits,
    }),
    health: healthAt(history, momentNow),
    healthWeekAgo: profile.created_at && Date.parse(profile.created_at) > weekAgo ? null : healthAt(history, momentWeekAgo),
  })
}

export async function adminUserDashboardRoutes(app: FastifyInstance) {
  app.get("/v1/admin/users/:id/visits", { preHandler: requireAdmin }, async (req, reply) => {
    const params = userParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, "Invalid user id")
    const query = visitsQuery.safeParse(req.query ?? {})
    if (!query.success) return badRequest(reply, "days must be 2, 3, 7, 30 or all")
    const userId = params.data.id
    try {
      if (!(await accountExists(userId))) return notFound(reply)
      const from = periodStart(query.data.days, Date.now())
      const [sessions, jobs, charges] = await Promise.all([readVisits(userId, from), readJobs(userId, { from }), readChargesByJob(userId, { from })])
      const view = buildVisitsView({
        from,
        sessions: sessions.rows,
        jobs: jobs.rows,
        chargeByJob: charges.charges,
        truncated: sessions.truncated || jobs.truncated || charges.truncated,
      })
      return { ...view, unavailable: sessions.missing }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the visits")
    }
  })

  app.get("/v1/admin/users/:id/overview", { preHandler: requireAdmin }, async (req, reply) => {
    const params = userParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, "Invalid user id")
    const userId = params.data.id
    try {
      const overview = await loadOverview(userId)
      return overview ?? notFound(reply)
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the overview")
    }
  })
}
