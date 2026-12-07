import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { clientCountry } from "../../lib/client-address.js"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { supabase } from "../../lib/supabase.js"
import { deviceCategoryOf } from "../billing/analytics/visit-ids.js"
import { isLikelyBot } from "../funnel/bots.js"
import { arrivalOf, ownPageOf } from "../journey/arrival.js"
import { hasVisits, insertPageviews, linkVisitor, recordJourneyEvent, refreshTouches, touchSession, upsertSession } from "../journey/store.js"

/**
 * The acquisition journey's intake.
 *
 * POST /v1/journey/collect — the pages a visitor saw, sent by the shared header
 * of every Nodaro site in small batches. Public (a visitor has no account yet);
 * when a signed-in browser session sends it, the visit is filed under the
 * account. Any other credential (an app's token, a personal API token) files
 * nothing under anyone: a tool that holds a token is not the person browsing,
 * so its batches are kept as a guest's.
 * A crawler's or an automated browser's batch (`isLikelyBot`, the rule the
 * visitor-step counter uses) is answered and dropped: a program that runs the
 * page's script is not a visitor, and one that keeps no storage would be a new
 * visitor on every page.
 * Sent where the sites' own analytics run (never in a frame, never when the
 * browser asks not to be tracked); the sender says so with `consent: true`,
 * and a batch without it is answered and dropped.
 *
 * POST /v1/journey/identify — a browser session's visitor id, right after a
 * sign-up or sign-in: every earlier visit of that browser moves to the account,
 * and the account's first and last touch are worked out from them.
 *
 * A batch with no pages and an `activeAt` is a heartbeat: the browser is
 * still in use (the editor is one page for hours), so the visit lasts until
 * that last interaction. The header sends one at most every 5 minutes, only
 * while its tab is visible and was used, and one more when the tab is left.
 *
 * Neither ever fails a page: collect answers 204 whatever happens to the write,
 * and identify says whether the browser is linked, so the header knows to ask again.
 */

const uuid = z.string().uuid()
const pageSchema = z.object({
  url: z.string().max(2048),
  title: z.string().max(300).optional(),
  at: z.number().int().positive().optional(),
})

const collectSchema = z.object({
  visitorId: uuid,
  sessionId: uuid,
  consent: z.literal(true),
  /** Sent with the first batch of a visit: its first page and referrer. */
  arrival: z.object({ landingUrl: z.string().max(2048), referrer: z.string().max(2048).optional() }).optional(),
  // The shared header sends one page per request; a few more for a batch.
  pages: z.array(pageSchema).max(10),
  /** A heartbeat's last real interaction (ms since the epoch). */
  activeAt: z.number().int().positive().optional(),
})

const identifySchema = z.object({
  visitorId: uuid,
  /** Accepted for older callers and ignored: the server decides from the account's age (`signInKind`). */
  kind: z.enum(["signup", "login"]).optional(),
})

/** An account this young signs in for the first time: the sign-in is its signup (an email confirmed later is still one). */
const SIGNUP_WINDOW_MS = 24 * 60 * 60 * 1000

export function signInKind(createdAt: string | null | undefined, now: number = Date.now()): "signup" | "login" {
  const created = Date.parse(createdAt ?? "")
  return Number.isFinite(created) && now - created >= 0 && now - created < SIGNUP_WINDOW_MS ? "signup" : "login"
}

/** A client clock more than a day off is not believed. */
const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000

function pageTime(at: number | undefined, now: number): string {
  return new Date(at !== undefined && Math.abs(at - now) < CLOCK_SKEW_MS ? at : now).toISOString()
}

/**
 * A page's title, kept for the public sites only: a title in the app can
 * name a person's own work (a workflow, a project).
 */
export function titleOf(site: string, title: string | undefined): string | null {
  if (/^(next.)?app./.test(site)) return null
  return title?.trim().slice(0, 300) || null
}

/** The account a batch is filed under: a signed-in browser session's, and nobody's for any other credential. */
export function visitUserOf(req: Pick<FastifyRequest, "authKind" | "userId">): string | null {
  return req.authKind === "jwt" ? (req.userId ?? null) : null
}

/**
 * The collector's limit, counted after the auth hook: per account for a
 * signed-in session, per network for a guest, never per Authorization header
 * (lib/rate-limit-key.ts), so a made-up bearer is just a guest.
 */
const COLLECT_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute", hook: "preHandler" as const } }

export async function journeyRoutes(app: FastifyInstance) {
  app.post("/v1/journey/collect", { config: COLLECT_LIMIT }, async (req, reply) => {
    const parsed = collectSchema.safeParse(req.body)
    if (!parsed.success) return reply.status(204).send()
    const agent = req.headers["user-agent"]
    if (isLikelyBot(Array.isArray(agent) ? agent[0] : agent)) return reply.status(204).send()
    const body = parsed.data
    const now = Date.now()
    const userId = visitUserOf(req)
    if (body.pages.length === 0) {
      if (body.activeAt === undefined) return reply.status(204).send()
      try {
        // Never ahead of the server: a heartbeat only reports a past interaction.
        await touchSession(body.sessionId, body.visitorId, pageTime(Math.min(body.activeAt, now), now))
      } catch (err) {
        req.log.warn({ err: (err as Error).message }, "[journey] heartbeat not stored")
      }
      return reply.status(204).send()
    }
    const pages = body.pages.flatMap((p) => {
      const page = ownPageOf(p.url)
      return page ? [{ site: page.site, path: page.path, title: titleOf(page.site, p.title), at: pageTime(p.at, now) }] : []
    })
    const userAgent = req.headers["user-agent"]
    try {
      const filed = await upsertSession({
        sessionId: body.sessionId,
        visitorId: body.visitorId,
        userId,
        arrival: body.arrival ? arrivalOf(body.arrival.landingUrl, body.arrival.referrer) : null,
        country: clientCountry(req),
        device: deviceCategoryOf(Array.isArray(userAgent) ? userAgent[0] : userAgent),
        pageviews: pages.length,
        site: pages[0]?.site ?? null,
        at: pages[0]?.at ?? new Date(now).toISOString(),
      })
      // A visit of another browser takes none of these pages.
      if (!filed.rejected) await insertPageviews(body.sessionId, body.visitorId, filed.userId, pages)
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, "[journey] visit not stored")
    }
    return reply.status(204).send()
  })

  app.post("/v1/journey/identify", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    if (rejectProgrammaticAuth(req, reply, "The journey can only be recorded from a first-party browser session")) return
    const parsed = identifySchema.safeParse(req.body)
    if (!parsed.success) return reply.status(204).send()
    try {
      const moved = await linkVisitor(parsed.data.visitorId, userId)
      // Nothing of this browser is stored yet (its first page was lost): the header asks again on its next page.
      if (moved === 0 && !(await hasVisits(parsed.data.visitorId))) return { linked: false }
      const { data: profile } = await supabase.from("profiles").select("created_at").eq("id", userId).maybeSingle()
      // A signup is recorded once per account (store.ts); a second "signup" is a login.
      const kind = signInKind((profile as { created_at?: string } | null)?.created_at)
      if (!(kind === "signup" && (await recordJourneyEvent(userId, "signup")))) await recordJourneyEvent(userId, "login")
      await refreshTouches(userId)
      return { linked: true }
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, "[journey] visitor not linked")
      return { linked: false }
    }
  })
}
