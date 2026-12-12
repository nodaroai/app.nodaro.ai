/**
 * Who may call the agent's side of an editor agent session (the routes under
 * `/v1/editor-agent/internal/`), checked the same way by every one of them:
 *
 *  - only the MCP hop (the internal secret and `x-internal-import-via: mcp`),
 *    for an MCP session opened with an OAuth app's token that names its app
 *    (`lib/mcp-caller-auth.ts`). One opened with an API key (personal or
 *    billing) is refused (`personal_key_refused`); anything else (the person's
 *    own sign-in, no credential, no app named) is a 404;
 *  - the MCP session's own grant (`callerGrantOf`) holds `editor:read`, else
 *    `editor_not_granted`; whether it also holds `editor:write` is what an
 *    edit asks again, and whether it holds `credits:read` decides whether the
 *    person's credit balance is ever shown to it (a quote's `balance`);
 *  - a session belongs to the account AND the OAuth app that opened it:
 *    another account's session, or one another app opened, reads as not found.
 */
import type { FastifyReply, FastifyRequest } from "fastify"
import { importViaOf } from "../../../lib/import-via.js"
import { callerGrantOf } from "../../../lib/job-submission-context.js"
import { mcpCallerAppOf, mcpCallerAuthKindOf } from "../../../lib/mcp-caller-auth.js"
import { hasScope } from "../../../lib/scopes.js"
import { sendRefusal } from "./errors.js"
import { EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE } from "./keys.js"
import type { SessionRecord, SessionStore } from "./sessions.js"

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type SessionRequest = FastifyRequest<{ Params: { sid: string } }>

/** The agent a call comes from: the MCP session's user, the OAuth app it was opened with, whether its grant may edit, and whether it may read the person's credits. */
export interface Agent {
  userId: string
  appId: string
  mayEdit: boolean
  /** The grant holds `credits:read`, as the balance tool asks: only then is the person's balance itself shown. */
  mayReadCredits: boolean
}

/**
 * Who may call: the MCP hop, for an MCP session opened with an OAuth app's
 * token that names its app. One opened with an API key is refused (no API key
 * ever gets the editor tools); anything else — the person's own sign-in, no
 * credential or app named — is not found.
 */
function callerOf(req: FastifyRequest): { userId: string; appId: string } | "not_found" | "api_key" {
  if (req.authKind !== "internal" || importViaOf(req) !== "mcp" || typeof req.userId !== "string" || !UUID.test(req.userId)) return "not_found"
  const credential = mcpCallerAuthKindOf(req)
  if (credential === "api_token" || credential === "billing_key") return "api_key"
  if (credential !== "app_token") return "not_found"
  const appId = mcpCallerAppOf(req)
  if (!appId) return "not_found"
  return { userId: req.userId, appId }
}

/**
 * What the MCP session's own grant allows in the editor. Only a grant this
 * request carries counts: an unknown one (`undefined`) or a first-party one
 * (`null`, which an OAuth app's session never has) allows nothing.
 */
function editorScopesOf(req: FastifyRequest): { read: boolean; write: boolean; credits: boolean } {
  const grant = callerGrantOf(req)
  if (!Array.isArray(grant)) return { read: false, write: false, credits: false }
  return { read: grant.includes(EDITOR_READ_SCOPE), write: grant.includes(EDITOR_WRITE_SCOPE), credits: hasScope(grant, "credits:read") }
}

/** The agent behind the call, or null when it is refused (answered here). */
export function agentOf(req: FastifyRequest, reply: FastifyReply): Agent | null {
  const caller = callerOf(req)
  if (caller === "api_key") {
    void sendRefusal(reply, "personal_key_refused")
    return null
  }
  if (caller === "not_found") {
    reply.callNotFound()
    return null
  }
  const scopes = editorScopesOf(req)
  if (!scopes.read) {
    void sendRefusal(reply, "editor_not_granted", { scope: EDITOR_READ_SCOPE })
    return null
  }
  return { ...caller, mayEdit: scopes.write, mayReadCredits: scopes.credits }
}

/** Each route's first preHandler: a refused caller is answered before the rate limiter counts it. */
export async function onlyTheMcpHop(req: FastifyRequest, reply: FastifyReply) {
  if (!agentOf(req, reply)) return reply
}

export const perUser = (name: string, max: number) => ({
  rateLimit: { max, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (req: FastifyRequest) => `editor-agent-internal-${name}:${req.userId ?? ""}` },
})

/**
 * The caller's own session — its account's, opened by its app — or null when
 * refused (answered here: not found, or, with `live`, ended — with why).
 */
export function ownSessionOf(store: () => SessionStore) {
  return async (req: SessionRequest, reply: FastifyReply, agent: Agent, { live }: { live: boolean }): Promise<SessionRecord | null> => {
    const record = await store().load(req.params.sid)
    if (!record || record.userId !== agent.userId || record.appId !== agent.appId) {
      await sendRefusal(reply, "session_not_found")
      return null
    }
    if (live && record.state === "ended") {
      await sendRefusal(reply, "session_ended", { reason: record.endedReason ?? "ended", by: record.endedBy ?? "system" })
      return null
    }
    return record
  }
}
