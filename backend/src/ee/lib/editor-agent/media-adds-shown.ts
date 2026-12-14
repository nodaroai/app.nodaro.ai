/**
 * What an agent reads of the files it asked the editor tab to add (`mediaAdds`
 * in its session view, `media_adds` in `get_editor_session`): the tab's own
 * reports, which the agent's answer passes on only as codes the server knows
 * or as ids of a checked shape that the allowlist passes.
 *
 * A tab writes these reports (`POST /v1/editor-agent/sessions/:sid/media`), and
 * that route keeps accepting what any first-party page sends, an older build
 * included. So the line is drawn here, where the agent's answer is shaped:
 *  - `state`: one of the states an item goes through; any other reads
 *    `failed`;
 *  - `reason`: one of the codes a page or this server writes
 *    (`MEDIA_ADD_REASONS`); any other reads `failed`
 *    (`MEDIA_ADD_FALLBACK_REASON`);
 *  - `assetId` (the file the agent asked for), `ref` (the tab's own id for the
 *    file, `agent-media-<uuid>`, made when the tab starts the add) and
 *    `mediaId` (the editor's id for the imported file, the one
 *    `editor_get_timeline` names): an id of its expected shape that the
 *    allowlist passes (`mayStay`), else null.
 */
import { mayStay } from "./address-allowlist.js"
import type { MediaItem } from "./sessions.js"

/** The states an added file goes through. */
export const MEDIA_ADD_STATES = ["requested", "fetching", "importing", "added", "placed", "failed"] as const

/**
 * Why a file failed, as a first-party page writes it (`agent-media.ts`: the
 * fetch's and the import's reasons) or this server does (a command never sent
 * to a tab that is away).
 */
export const MEDIA_ADD_REASONS = [
  "asset_not_found",
  "too_large",
  "failed",
  "fetch_failed",
  "invalid_url",
  "unsupported_media",
  "storage_full",
  "import_failed",
  "editor_not_answering",
  "tab_not_connected",
] as const

/** What a reason, or a state, that is none of the known ones reads as. */
export const MEDIA_ADD_FALLBACK_REASON = "failed"

const STATES: ReadonlySet<string> = new Set(MEDIA_ADD_STATES)
const REASONS: ReadonlySet<string> = new Set(MEDIA_ADD_REASONS)
/** A Media asset id or a generation's job id, as the agent's add request names one. */
const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/
/** The tab's id for a file it adds. */
const REF = /^[A-Za-z0-9_-]{1,200}$/
/** The editor's id for a media item: 1 to 200 characters, none of them a space or a control. */
const MEDIA_ID = /^[^\s\p{C}]{1,200}$/u

/** `value` when it is a string of `shape` that the allowlist passes, else null. */
const checked = (value: unknown, shape: RegExp): string | null => (typeof value === "string" && shape.test(value) && mayStay(value) ? value : null)

/** One item as the agent reads it: each field held to its codes or its shape (`assetId`, `ref` and `mediaId` null when not). */
function shownItem(item: MediaItem): Record<string, unknown> {
  const state = STATES.has(item.state) ? item.state : MEDIA_ADD_FALLBACK_REASON
  return {
    assetId: checked(item.assetId, ASSET_ID),
    ...(item.ref !== undefined ? { ref: checked(item.ref, REF) } : {}),
    state,
    ...(item.mediaId !== undefined ? { mediaId: checked(item.mediaId, MEDIA_ID) } : {}),
    ...(item.reason !== undefined ? { reason: REASONS.has(item.reason) ? item.reason : MEDIA_ADD_FALLBACK_REASON } : {}),
  }
}

/** The session's media requests as the agent reads them (`shownItem`); a request's id is the server's own. */
export function shownMediaAdds(adds: ReadonlyArray<{ requestId: string; items: MediaItem[] }>): Array<{ requestId: string; items: Array<Record<string, unknown>> }> {
  return adds.map(({ requestId, items }) => ({ requestId, items: (Array.isArray(items) ? items : []).map(shownItem) }))
}
