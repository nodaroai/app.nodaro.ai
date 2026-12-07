import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { supabase } from "../../lib/supabase.js"
import { countDayOf, countEnvOf } from "../lib/consent-count.js"
import { isLikelyBot } from "./bots.js"
import { isStagingPageOnProduction, siteOriginOf } from "./site.js"

/**
 * The days an account used a Nodaro site signed in (migration 910's
 * `account_active_days`): the first request of a browser session that is
 * answered on a UTC day writes one row for the account, that day and this
 * backend's environment. An account is known by its own id, so how many
 * different accounts were active in a week or a month is exact, with no cookie
 * and nothing asked of the browser.
 *
 * Only a browser session counts (`authKind === "jwt"`): an API token, an app's
 * token or the MCP server is a program using the account, not the person on a
 * site. A crawler's User-Agent and a staging page (`next.`) on production
 * count nothing. The company's own accounts are written like any other and
 * left out when the days are read.
 *
 * Each process remembers the accounts it has written today, so an account
 * costs one write a day per process; the write itself changes nothing the
 * second time (`ON CONFLICT DO NOTHING`).
 */

/** The most accounts the per-process memory holds; it starts over when full. */
const SEEN_MAX = 20_000

export interface ActiveRequest {
  readonly authKind?: string
  readonly userId?: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly log: Pick<FastifyBaseLogger, "warn">
}

export interface ActiveDeps {
  /** The accounts written, by the day they were written on. */
  readonly seen?: Map<string, string>
  readonly now?: () => Date
}

const sharedSeen = new Map<string, string>()

const header = (req: ActiveRequest, name: string): string | undefined => {
  const v = req.headers[name]
  return typeof v === "string" && v !== "" ? v : undefined
}

/**
 * Notes that an account was active today, once a day per process. Called after
 * every answer, never awaited by it; never throws (a failure is logged, and the
 * account is tried again on its next request).
 */
export async function noteActiveAccount(req: ActiveRequest, statusCode: number, deps: ActiveDeps = {}): Promise<void> {
  if (req.authKind !== "jwt" || !req.userId || statusCode < 200 || statusCode >= 300) return
  const env = countEnvOf(getRuntimeEnv())
  if (!env) return
  if (isStagingPageOnProduction(env, siteOriginOf(header(req, "origin")))) return
  if (isLikelyBot(header(req, "user-agent"))) return

  const seen = deps.seen ?? sharedSeen
  const day = countDayOf((deps.now ?? (() => new Date()))())
  if (seen.get(req.userId) === day) return
  if (seen.size >= SEEN_MAX && !seen.has(req.userId)) seen.clear()
  seen.set(req.userId, day)
  try {
    const { error } = await supabase.rpc("note_account_active", { p_day: day, p_env: env, p_user: req.userId })
    if (error) throw new Error(error.message)
  } catch (err) {
    // Forgotten, so the account's next request writes the day.
    seen.delete(req.userId)
    req.log.warn({ err: err instanceof Error ? err.message : String(err) }, "[funnel] active day not stored")
  }
}

/** After every answer, in the background: the request's response is never held by it. */
export function registerActiveAccounts(app: FastifyInstance, note: typeof noteActiveAccount = noteActiveAccount): void {
  app.addHook("onResponse", async (req, reply) => {
    void note(req, reply.statusCode)
  })
}
