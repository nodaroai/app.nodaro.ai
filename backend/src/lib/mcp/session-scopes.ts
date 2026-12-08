import type { FastifyRequest } from "fastify"
import { PERSONAL_KEY_MCP_SCOPES, type Scope } from "../scopes.js"

type ScopedRequest = Pick<FastifyRequest, "appAuthorization" | "authKind" | "apiToken">

/**
 * The scopes an MCP session is built with. A tool that needs a scope the
 * session lacks is never registered, so this decides which tools a client
 * sees:
 *  - an OAuth app's token: what its grant holds;
 *  - the account's personal API key, unrestricted: `PERSONAL_KEY_MCP_SCOPES`,
 *    every tool an OAuth client can be granted but the workspace ones and the
 *    editor-session ones (decided 2026-12-03; before, a key got none; the
 *    editor scopes, `editor:read` / `editor:write`, are for an OAuth app the
 *    person authorized only, `PERSONAL_KEY_MCP_WITHHELD` says why);
 *  - anything else: none, so only the tools that need no scope, as before.
 *    That includes a restricted key: one limited to some workflows (refused
 *    on /mcp before this anyway, middleware/token-workflow-scope.ts), and one
 *    bound to a workspace. An MCP session runs in the workspace the account
 *    chose for MCP (workspace-session.ts), not in the key's, so a bound key's
 *    tools would act outside the workspace the REST API holds it to; it gets
 *    tools here only once the session carries the binding.
 */
export function mcpSessionScopes(req: ScopedRequest): Scope[] {
  if (req.appAuthorization) return [...(req.appAuthorization.scopes as Scope[])]
  if (req.authKind === "api_token" && req.apiToken && isUnrestrictedKey(req.apiToken)) return [...PERSONAL_KEY_MCP_SCOPES]
  return []
}

/** A key with no workflow limit and no workspace binding: the account's full-access key. */
function isUnrestrictedKey(key: NonNullable<ScopedRequest["apiToken"]>): boolean {
  return key.workflowIds.length === 0 && !key.workspaceId
}
