/**
 * What an agent session adds to the framed Edit with AI panel's words with the
 * page that frames it (the tools site's video editor) and, through that page,
 * with the editor (FreeCut). Every message is `{ type, payload }`.
 *
 * Page → panel:
 * - INIT (`NODARO_AI_PANEL_INIT`) may carry seven more fields (`FramedInit`):
 *   `agentLink`, an agent's single-use pairing token; `agentRejoin`
 *   `{ sessionId, credential }`, the session a reloaded tab was in and the
 *   credential to rejoin it with; `cloudProjectId`, the account project the
 *   tab saves to (null: none yet, or a saved version is being looked at); and
 *   `pageLayout` `{ device, panelShown, editorCrewShown }`, the page's own
 *   word on what is on screen (sent again when it changes; none: unknown);
 *   and `agentVersionOutcome`, what the person chose when the link named a
 *   version of the project (`restored`, `kept_latest` or `not_restored`: the
 *   page asks before it hands the link over), with `agentVersionReason` when a
 *   restore was refused (`storage_full`, `held_elsewhere` or `failed`) and
 *   `agentVersion`, the version the page asked the person about, which the
 *   panel says with its pairing (`versionOutcome`, `versionReason`, `version`;
 *   never with a rejoin; a server that does not read them ignores them, and one
 *   that does keeps the outcome only when `version` is the session's own).
 *   Without the first two the panel does nothing of an agent session's.
 * - NODARO_AGENT_DISCONNECT `{}`: the person ended the session from the page.
 *
 * Panel → page:
 * - NODARO_AGENT_STATE `{ state, clientName?, reason? }`: how the session
 *   stands. Never `ended` as the panel unloads (a reload rejoins).
 * - NODARO_AGENT_REJOIN `{ sessionId, credential }`: the credential a reload
 *   rejoins with, after every pairing and rejoin (it changes each time).
 * - NODARO_AI_PANEL_NEEDS_YOU `{}`: an agent's Edit with AI run waits for the
 *   person in the panel (its spending limit to allow, or its question), while
 *   the page's latest `pageLayout` does not say the panel is on screen: the
 *   page shows the panel. Sent at most once for each thing the person is asked;
 *   a page that does not know it ignores it.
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
export const NODARO_AI_PANEL_NEEDS_YOU = "NODARO_AI_PANEL_NEEDS_YOU"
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

/** What the page that frames the panel says is on screen. */
export interface PageLayout {
  /** The page's own layout: a phone's, or the wide one. */
  readonly device: "desktop" | "phone"
  /** The panel's frame is on screen (open, placed, not under the page's cover). */
  readonly panelShown: boolean
  /** The editor's crew bar is on screen. */
  readonly editorCrewShown: boolean
}

/** What the person chose when an agent's link named a version of the project, and why a restore was refused. */
export type AgentVersionOutcome = "restored" | "kept_latest" | "not_restored"
export type AgentVersionReason = "storage_full" | "held_elsewhere" | "failed"
const VERSION_OUTCOMES: ReadonlySet<string> = new Set<AgentVersionOutcome>(["restored", "kept_latest", "not_restored"])
const VERSION_REASONS: ReadonlySet<string> = new Set<AgentVersionReason>(["storage_full", "held_elsewhere", "failed"])

/** INIT as a page with an agent session sends it. */
export type FramedInit = AiPanelInitPayload & {
  readonly agentLink?: string
  readonly agentRejoin?: AgentRejoinGrant
  readonly cloudProjectId?: string | null
  readonly pageLayout?: PageLayout
  readonly agentVersionOutcome?: AgentVersionOutcome
  readonly agentVersionReason?: AgentVersionReason
  readonly agentVersion?: number
}

export type AgentStateWord = "connecting" | "connected" | "refused" | "ended"

/** A link token or a rejoin credential: base64url, never padded. */
const TOKEN = /^[A-Za-z0-9_-]{16,200}$/
const SESSION_ID = /^[A-Za-z0-9_-]{8,128}$/
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The page's layout, only when each of its fields is of its own type (anything else: unknown). */
function readPageLayout(value: unknown): PageLayout | undefined {
  if (!isRecord(value)) return undefined
  const { device, panelShown, editorCrewShown } = value
  if ((device !== "desktop" && device !== "phone") || typeof panelShown !== "boolean" || typeof editorCrewShown !== "boolean") return undefined
  return { device, panelShown, editorCrewShown }
}

/** The agent fields of an INIT payload, each only when well formed (anything else is left out). */
export function readAgentFields(
  value: Record<string, unknown>,
): Pick<FramedInit, "agentLink" | "agentRejoin" | "cloudProjectId" | "pageLayout" | "agentVersionOutcome" | "agentVersionReason" | "agentVersion"> {
  const link = typeof value.agentLink === "string" && TOKEN.test(value.agentLink) ? value.agentLink : undefined
  const rejoin = isRecord(value.agentRejoin) ? value.agentRejoin : null
  const grant =
    rejoin && typeof rejoin.sessionId === "string" && SESSION_ID.test(rejoin.sessionId) && typeof rejoin.credential === "string" && TOKEN.test(rejoin.credential)
      ? { sessionId: rejoin.sessionId, credential: rejoin.credential }
      : undefined
  const project =
    value.cloudProjectId === null ? null : typeof value.cloudProjectId === "string" && PROJECT_ID.test(value.cloudProjectId) ? value.cloudProjectId.toLowerCase() : undefined
  const layout = readPageLayout(value.pageLayout)
  const outcome = typeof value.agentVersionOutcome === "string" && VERSION_OUTCOMES.has(value.agentVersionOutcome) ? (value.agentVersionOutcome as AgentVersionOutcome) : undefined
  // A reason only beside the outcome it explains.
  const reason = outcome === "not_restored" && typeof value.agentVersionReason === "string" && VERSION_REASONS.has(value.agentVersionReason) ? (value.agentVersionReason as AgentVersionReason) : undefined
  // The version asked about: a whole number from 1, as a version is numbered.
  const version = typeof value.agentVersion === "number" && Number.isInteger(value.agentVersion) && value.agentVersion >= 1 && value.agentVersion <= 2_147_483_647 ? value.agentVersion : undefined
  return {
    ...(link ? { agentLink: link } : {}),
    ...(grant ? { agentRejoin: grant } : {}),
    ...(project !== undefined ? { cloudProjectId: project } : {}),
    ...(layout ? { pageLayout: layout } : {}),
    ...(outcome ? { agentVersionOutcome: outcome } : {}),
    ...(reason ? { agentVersionReason: reason } : {}),
    ...(version !== undefined ? { agentVersion: version } : {}),
  }
}
