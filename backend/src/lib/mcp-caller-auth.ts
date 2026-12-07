/**
 * Which credential the MCP session a tool's request was made for was opened
 * with: the person's sign-in (`jwt`), an OAuth app's token (`app_token`), a
 * personal API key (`api_token`) or a deployment's billing key
 * (`billing_key`) — the auth hook's own vocabulary (`req.authKind`).
 *
 * An MCP tool reaches a route as the internal hop (`mcpInject`), so the route
 * itself sees `authKind: "internal"` and cannot tell how the agent connected.
 * `mcpInject` names it on EVERY request it makes, after the caller's own
 * headers, so a tool cannot set another; a session that never learned it
 * names `unknown`, which reads as none. It is read only off the internal hop:
 * from anyone else the header is not believed. Plugin hops drop every
 * `x-internal-*` header, and the orchestrator passes on none but the ones it
 * names, so a request that did not come from an MCP tool names no credential.
 */
import type { FastifyRequest } from "fastify"
import { firstHeaderValue } from "./request-helpers.js"

export const MCP_AUTH_KIND_HEADER = "x-internal-mcp-auth-kind"

export type McpCallerAuthKind = "jwt" | "app_token" | "api_token" | "billing_key"

const KINDS: ReadonlySet<string> = new Set<McpCallerAuthKind>(["jwt", "app_token", "api_token", "billing_key"])

/** The auth kind an MCP session was opened with, from the request's own `authKind`; undefined for any other (the internal hop opens none). */
export function mcpCallerAuthKindFor(authKind: string | undefined): McpCallerAuthKind | undefined {
  return authKind !== undefined && KINDS.has(authKind) ? (authKind as McpCallerAuthKind) : undefined
}

/** The credential the MCP session behind an internal request was opened with, or null (not the internal hop, or none named). */
export function mcpCallerAuthKindOf(req: Pick<FastifyRequest, "authKind" | "headers">): McpCallerAuthKind | null {
  if (req.authKind !== "internal") return null
  return mcpCallerAuthKindFor(firstHeaderValue(req.headers[MCP_AUTH_KIND_HEADER])) ?? null
}

/**
 * The OAuth app whose token the MCP session was opened with
 * (`req.appAuthorization.appId`), named on every request `mcpInject` makes,
 * after the caller's own headers; `none` for a session opened any other way.
 * A route that binds what it makes to the client that made it (the editor
 * agent sessions) reads it here, off the internal hop only.
 */
export const MCP_APP_HEADER = "x-internal-mcp-app"

/** What `mcpInject` names when the session was opened with no OAuth app. */
export const MCP_NO_APP = "none"

const APP_ID = /^[A-Za-z0-9_-]{1,64}$/

/** The OAuth app behind an internal request's MCP session, or null (not the internal hop, no app, or not an id). */
export function mcpCallerAppOf(req: Pick<FastifyRequest, "authKind" | "headers">): string | null {
  if (req.authKind !== "internal") return null
  const value = firstHeaderValue(req.headers[MCP_APP_HEADER])
  return value && value !== MCP_NO_APP && APP_ID.test(value) ? value : null
}
