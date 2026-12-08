/**
 * What an agent session adds to the framed Edit with AI panel's words with the
 * page that frames it (the tools site's video editor) and, through that page,
 * with the editor (FreeCut). Every message is `{ type, payload }`.
 *
 * Page → panel:
 * - INIT (`NODARO_AI_PANEL_INIT`) may carry three more fields (`FramedInit`):
 *   `agentLink`, an agent's single-use pairing token; `agentRejoin`
 *   `{ sessionId, credential }`, the session a reloaded tab was in and the
 *   credential to rejoin it with; and `cloudProjectId`, the account project
 *   the tab saves to (null: none yet, or a saved version is being looked at).
 *   Without the first two the panel does nothing of an agent session's.
 * - NODARO_AGENT_DISCONNECT `{}`: the person ended the session from the page.
 *
 * Panel → page:
 * - NODARO_AGENT_STATE `{ state, clientName?, reason? }`: how the session
 *   stands. Never `ended` as the panel unloads (a reload rejoins).
 * - NODARO_AGENT_REJOIN `{ sessionId, credential }`: the credential a reload
 *   rejoins with, after every pairing and rejoin (it changes each time).
 *
 * Panel ↔ editor, carried by the page's own relay: NODARO_RENDER_FRAMES →
 * FREECUT_FRAMES (buffers handed over), and FREECUT_IMPORT_RESULT for an
 * import that carried a `requestId`.
 *
 * TODO(nodaro): from @nodaro/shared/media once a release publishes them.
 */
import type { AiPanelInitPayload } from "@nodaro/shared/media"

export const NODARO_AGENT_STATE = "NODARO_AGENT_STATE"
export const NODARO_AGENT_DISCONNECT = "NODARO_AGENT_DISCONNECT"
export const NODARO_AGENT_REJOIN = "NODARO_AGENT_REJOIN"
export const NODARO_RENDER_FRAMES = "NODARO_RENDER_FRAMES"
export const FREECUT_FRAMES = "FREECUT_FRAMES"
export const FREECUT_IMPORT_RESULT = "FREECUT_IMPORT_RESULT"

/** The editor's capability (FREECUT_READY, passed on in INIT) that takes an agent's commands. */
export const AGENT_SESSION_CAPABILITY = "agent-session"
/**
 * The editor's capability that keeps an edit's deadline: NODARO_APPLY_OPS and
 * NODARO_UNDO_EDIT take `commitBy` (epoch ms, this browser's clock) and commit
 * nothing after it, answering `too_late` with nothing changed.
 */
export const AGENT_DEADLINE_CAPABILITY = "agent-deadline"

/** The session a reloaded tab was in, and the credential that rejoins it. */
export interface AgentRejoinGrant {
  readonly sessionId: string
  readonly credential: string
}

/** INIT as a page with an agent session sends it. */
export type FramedInit = AiPanelInitPayload & {
  readonly agentLink?: string
  readonly agentRejoin?: AgentRejoinGrant
  readonly cloudProjectId?: string | null
}

export type AgentStateWord = "connecting" | "connected" | "refused" | "ended"

/** A link token or a rejoin credential: base64url, never padded. */
const TOKEN = /^[A-Za-z0-9_-]{16,200}$/
const SESSION_ID = /^[A-Za-z0-9_-]{8,128}$/
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The agent fields of an INIT payload, each only when well formed (anything else is left out). */
export function readAgentFields(value: Record<string, unknown>): Pick<FramedInit, "agentLink" | "agentRejoin" | "cloudProjectId"> {
  const link = typeof value.agentLink === "string" && TOKEN.test(value.agentLink) ? value.agentLink : undefined
  const rejoin = isRecord(value.agentRejoin) ? value.agentRejoin : null
  const grant =
    rejoin && typeof rejoin.sessionId === "string" && SESSION_ID.test(rejoin.sessionId) && typeof rejoin.credential === "string" && TOKEN.test(rejoin.credential)
      ? { sessionId: rejoin.sessionId, credential: rejoin.credential }
      : undefined
  const project =
    value.cloudProjectId === null ? null : typeof value.cloudProjectId === "string" && PROJECT_ID.test(value.cloudProjectId) ? value.cloudProjectId.toLowerCase() : undefined
  return {
    ...(link ? { agentLink: link } : {}),
    ...(grant ? { agentRejoin: grant } : {}),
    ...(project !== undefined ? { cloudProjectId: project } : {}),
  }
}
