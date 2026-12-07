import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { supabase } from "../../lib/supabase.js"
import { isStagingPageOnProduction, siteOriginOf } from "../funnel/site.js"

/**
 * POST /v1/profile/signup-origin — where an account signed up: the site of the
 * page (the request's `Origin`, filed as the site steps file it), the kind of
 * page and the tool it was about (the body, as the page reports them). Written
 * to the profile once (migration 912), and read by the product an account is
 * filed under when it has no project yet (ee/notifications/signup-product.ts,
 * funnel_account_facts).
 *
 * Sent by our sites' pages right after a sign-up, fire and forget. Only the
 * user's own browser session may send it (no API token, OAuth app, app token or
 * server call): the site is the page's own `Origin`, which only a browser
 * reports truthfully.
 *
 * Written once, and only in the account's first hour: the update is
 * conditional on `signup_origin_at` still being NULL and on the account being
 * younger than an hour, so a later call (another site, another day, an old
 * account signing in) changes nothing. A page that is not one of ours, a
 * request with no `Origin`, and a staging page (`next.`) on production write
 * nothing.
 *
 * Answers: 204 whenever the body is the contract's, written or not (so it
 * tells no caller about an account's age or what it wrote before; a failed
 * write is logged and answered 204 too, the page never retries); 400 for a
 * body that is not; 401 signed out; 403 for any caller but a browser session.
 *
 * The page kind and the tool are stored as sent, bounded by their charset and
 * length, never matched to a list: a tool launched tomorrow is recorded from
 * its first sign-up.
 */

/** 403 message for any caller but the user's own browser session. */
const BROWSER_SESSION_ONLY_MSG = "The sign-up origin can only be recorded from a first-party browser session"

/** How long after sign-up the origin may still be written. */
export const SIGNUP_ORIGIN_WINDOW_MS = 60 * 60 * 1000

// Anchored and length-bounded — no backtracking, so no ReDoS surface.
const PAGE_KIND = /^[a-z0-9-]{1,40}$/
const TOOL = /^[a-z0-9-]{1,60}$/

const bodySchema = z.object({
  pageKind: z.string().regex(PAGE_KIND),
  tool: z.string().regex(TOOL).nullable(),
})

export async function profileSignupOriginRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/profile/signup-origin",
    // Auth comes from the global preHandler (middleware/auth.ts): this path is
    // not public, so `req.userId` is a verified identity when set. Rate
    // limiting is opt-in per route (`global: false` in app.ts) — like
    // /v1/profile/attribution, every POST is a write to profiles.
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const userId = req.userId
      if (!userId) {
        return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
      }
      if (rejectProgrammaticAuth(req, reply, BROWSER_SESSION_ONLY_MSG)) return
      // The server's own calls and app tokens carry none of the programmatic
      // markers above: only a user's session token is a browser session.
      if (req.authKind !== "jwt") {
        return reply.status(403).send({ error: { code: "forbidden", message: BROWSER_SESSION_ONLY_MSG } })
      }

      const parsed = bodySchema.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: "invalid_signup_origin",
            message: "pageKind must match ^[a-z0-9-]{1,40}$, and tool must match ^[a-z0-9-]{1,60}$ or be null",
          },
        })
      }

      const originHeader = req.headers.origin
      const origin = siteOriginOf(typeof originHeader === "string" ? originHeader : undefined)
      if (!origin || isStagingPageOnProduction(getRuntimeEnv(), origin)) return reply.status(204).send()

      // `.eq(id)` is the only tenant scope (the service-role client bypasses
      // RLS); `.is(null)` makes it write-once and race-safe; `.gt(created_at)`
      // keeps it to the account's first hour, by the server's clock.
      const now = Date.now()
      const { error } = await supabase
        .from("profiles")
        .update({
          signup_site: origin.site,
          signup_page_kind: parsed.data.pageKind,
          signup_tool: parsed.data.tool,
          signup_origin_at: new Date(now).toISOString(),
        })
        .eq("id", userId)
        .is("signup_origin_at", null)
        .gt("created_at", new Date(now - SIGNUP_ORIGIN_WINDOW_MS).toISOString())
        .select("id")
      if (error) req.log.warn({ err: error.message }, "[signup-origin] not stored")
      return reply.status(204).send()
    },
  )
}
