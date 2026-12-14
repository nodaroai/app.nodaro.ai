import type { FastifyReply, FastifyRequest } from "fastify"
import { requireAllAppScopes } from "../../../lib/scope-prehandler.js"
import { EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE } from "../editor-agent/keys.js"

/**
 * What a connected app (an OAuth app token) needs to reach the editor-project
 * routes (decided 2026-12-13): the editor scopes, which a person grants only
 * by their own click on the consent screen (`CONSENT_ONLY_SCOPES`), never the
 * library ones (`assets:*`), which a client gets without that click.
 *
 * Reading a project (every `GET`, and the `HEAD` the framework adds for it)
 * needs `editor:read`. Every other route changes the project or its claim and
 * needs `editor:write` with `editor:read`, the pair the MCP editor tools ask
 * for an edit (`EDITOR_EDIT_GATE`). A refusal is the API's `403
 * insufficient_scope`, naming the first scope missing.
 *
 * Only app tokens are checked: a person's own session and their personal API
 * key are not scope-checked. Every route registers exactly one of these two
 * (by identity), which `__tests__/editor-projects-app-scopes.test.ts` holds
 * for every route under `/v1/editor-projects`.
 *
 * A request on the internal lane carries no app token, so these gates would
 * read nothing on it: it is refused on every one of these routes instead
 * (`refuseTheInternalLane`, one hook on the routes' plugin).
 */
export const editorProjectReadScope = requireAllAppScopes([EDITOR_READ_SCOPE])
export const editorProjectWriteScope = requireAllAppScopes([EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE])

/**
 * Whether a request came on the internal lane: authenticated by the internal
 * secret (the MCP server's hop, the workflow engine's, a plugin's relay),
 * which carries no app token for the gates above to read, however it is
 * marked or not.
 */
export function isInternalLane(req: Pick<FastifyRequest, "authKind" | "isInternalCall">): boolean {
  return req.authKind === "internal" || req.isInternalCall === true
}

/**
 * The editor-project routes' first check, a hook on their plugin
 * (`editorProjectRoutes`), so it holds for every route registered there or in
 * a plugin it registers, today's and any added later: a request on the
 * internal lane finds no route (the framework's own 404), and nothing is read
 * or written. These routes are the person's own (their session, their
 * personal key, or an app holding the editor scopes); no server-side caller
 * uses them. An agent reads the person's projects through its own routes
 * (`/v1/editor-agent/internal/projects`), which hold the MCP session's grant
 * to `editor:read`. `__tests__/editor-projects-mcp-census.test.ts` holds that
 * no MCP tool calls these routes.
 */
export async function refuseTheInternalLane(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
  if (!isInternalLane(req)) return
  reply.callNotFound()
  return reply
}
