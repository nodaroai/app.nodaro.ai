import type { McpCallerAuthKind } from "../mcp-caller-auth.js"
import type { Scope } from "../scopes.js"
import type { McpConversationIdentity } from "./flows/conversation-key.js"
import { mcpLaneAddresses, type McpLaneAddresses } from "../mcp-lane-addresses.js"
import type { ToolOffer } from "./tool-offer.js"

/**
 * Per-request MCP session state.
 *
 * Created fresh for each authenticated MCP request via {@link newSession}; never
 * cached across requests because the (userId, scopes, clientName) tuple varies
 * per OAuth token. The MCP server in `./server.ts` owns one of these for its
 * lifetime and tools close over it for identity + scope checks.
 */
export interface McpSession {
  userId: string
  scopes: Scope[]
  clientName: string
  /**
   * Reserved for v1.2 progress streaming — tools will register progress tokens
   * here and the orchestrator will look them up to emit `notifications/progress`.
   * Unused in v1.0; the field exists so the type is stable across the v1.x line.
   */
  progressTokens?: Map<string, string>
  /** Cached mcp-project id — set by ensureMcpProject() on first call, reused thereafter. */
  mcpProjectId?: string
  /**
   * When set, `ensureMcpProject()` returns this id instead of resolving or
   * creating the auto-managed "mcp" project — an in-app session (the
   * Workflow Copilot) works inside the project of the workflow the user has
   * open, not in a side project. Set ONLY by server code from an
   * ownership-checked workflow row, never from a request body.
   *
   * INVARIANT: this is a NARROWING filter, not an authorization. Every tool
   * that filters on `project_id` keeps its `user_id` filter on the same query
   * chain (guarded by `__tests__/project-scope-guard.test.ts`), so a wrong
   * project id can only hide rows, never expose another user's.
   */
  scopedProjectId?: string
  /**
   * The workspace this session works in, or undefined for the personal
   * space. Resolved ONCE at session creation from the stored preference and
   * re-validated there, never trusted from the preference alone: a
   * membership can end between two sessions, and a client that kept working
   * in a workspace it had been removed from would be the one bug this axis
   * exists to prevent.
   */
  workspaceId?: string
  /**
   * True only for a session the server built for a browser (JWT) user
   * in-process; never derivable from anything a client sends.
   *
   * There is exactly one way to set it: the `firstParty` build option, passed
   * by a caller that has already established the credential is a browser JWT.
   * It is NOT `clientName` (at `/mcp` that is `developer_apps.name`, chosen by
   * the third-party developer), not a header, not a tool input, and not a
   * scope — a token can carry any scope its consenting user approved.
   *
   * Read by the payer-balance refusal in `tools/models.ts`: on a
   * deployment-payer instance the billing account's own in-app Copilot may see
   * the pool figure, every programmatic session of the same account may not.
   * Absent ⇒ false ⇒ refused, which is the safe default for a field a new
   * caller might forget.
   *
   * Also read by `tools/recipes.ts`: plugin-provided recipes are hidden from
   * first-party (Workflow Copilot) sessions — neither listed nor loadable by
   * name — because the Copilot's tool allowlist cannot reach the tools those
   * recipes need.
   */
  readonly firstParty: boolean
  /**
   * The credential the session was opened with (`lib/mcp-caller-auth.ts`):
   * set by the `/mcp` route from the request's own `authKind`, and by an
   * in-process build for the browser user it serves. `mcpInject` names it on
   * every request a tool makes, so a route can refuse a credential (the editor
   * agent routes refuse a personal API key). Absent ⇒ named `unknown` ⇒ a
   * route that asks refuses.
   */
  readonly callerAuthKind?: McpCallerAuthKind
  /**
   * The OAuth app whose token opened the session (`req.appAuthorization.appId`),
   * set by the `/mcp` route only. `mcpInject` names it on every request a tool
   * makes (`MCP_APP_HEADER`), so a route can bind what it makes to the client
   * that made it (an editor agent session answers only the app that opened
   * it). Absent (any other credential, an in-process build) ⇒ named `none`.
   */
  readonly callerAppId?: string
  /**
   * Which chat this request belongs to (`flows/conversation-key.ts`), read
   * from the request's headers. Set only by the public `/mcp` route: an
   * in-app session (the Workflow Copilot) has none, so its calls never become
   * a conversation flow.
   */
  conversation?: McpConversationIdentity
  /**
   * The user's own words for this call, as the assistant passed them in the
   * `user_request` argument (`flows/user-request.ts`), for the one tool call
   * this per-request session serves.
   */
  userRequest?: string
  /** The tool this request is calling, set by the same wrapper. */
  currentTool?: string
  /** The call's `flow_id`: "new", or the conversation to continue (same wrapper). */
  flowRequest?: string
  /**
   * Every absolute address this session's tools hand out — upload links, the
   * upload widget's connect-src, editor / gallery / archive links, picker
   * pictures — read from here and nowhere else (lib/mcp-lane-addresses.ts).
   * Set by the `/mcp` route from the request the client sent, so on a
   * deployment that serves MCP by path they follow the host the client
   * connected through; an in-process session gets the install's primary
   * addresses.
   */
  readonly addresses: McpLaneAddresses
  /**
   * What this deployment offers the session (`tool-offer.ts`), resolved once
   * by `buildMcpServer`; absent where the deployment restricts nothing. Read
   * through `nodeOfferedTo` by a family whose own text or subsets follow the
   * offer (the use-case verbs).
   */
  readonly offer?: ToolOffer
}

export function newSession(opts: {
  userId: string
  scopes: Scope[]
  clientName: string
  workspaceId?: string
  scopedProjectId?: string
  /** See {@link McpSession.firstParty} — server-set, defaults to false. */
  firstParty?: boolean
  /** See {@link McpSession.callerAuthKind} — server-set from the request's own credential. */
  callerAuthKind?: McpCallerAuthKind
  /** See {@link McpSession.callerAppId} — the `/mcp` route only, from the request's own OAuth app. */
  callerAppId?: string
  /** See {@link McpSession.conversation} — the public `/mcp` route only. */
  conversation?: McpConversationIdentity
  /** See {@link McpSession.addresses} — the install's primary addresses when omitted. */
  addresses?: McpLaneAddresses
  /** See {@link McpSession.offer} — `buildMcpServer` only. */
  offer?: ToolOffer
}): McpSession {
  return {
    ...opts,
    firstParty: opts.firstParty ?? false,
    addresses: opts.addresses ?? mcpLaneAddresses(),
    progressTokens: new Map(),
  }
}
