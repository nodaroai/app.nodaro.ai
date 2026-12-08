/**
 * What the MCP editor-session tools check before they reach the server: the
 * scopes, the id shapes and the limits of `/v1/editor-agent/internal/*`.
 *
 * Core may not import the Cloud code that owns these (`ee/lib/editor-agent/
 * keys.ts`), so they are restated here once, for every editor tool, and
 * `ee/lib/editor-agent/__tests__/mcp-tool-limits.test.ts` holds each one equal
 * to its owner's value. The server checks everything again: a tool that asked
 * for less than the server allows would only refuse sooner, never let through
 * what the server refuses.
 */

/** Reading the editor and its projects through a session. */
export const EDITOR_READ_SCOPE = "editor:read"
/** Editing through a session, and starting the paid edits the person confirms in the editor. */
export const EDITOR_WRITE_SCOPE = "editor:write"

export const SESSION_ID_PATTERN = /^eas_[0-9a-f]{32}$/
/** A batch id the server made for an agent's edit: the only batches an undo can name. */
export const BATCH_ID_PATTERN = /^b_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A project id as an agent may give it (the server opens only a project of the caller's). */
export const PROJECT_REF_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** The agent an edit is kept under in the person's history. */
export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/
export const LABEL_MAX = 80
export const MAX_OPS = 200
export const MAX_ADD_ITEMS = 10
export const MAX_FRAMES = 12
export const FRAME_WIDTHS = [320, 480, 640] as const
/** Frame images one account may have stored in a clock hour. */
export const FRAME_BUDGET_PER_HOUR = 240
/** Frames commands one account may send a minute. */
export const FRAMES_COMMANDS_PER_MINUTE = 10
/** An unused link lives this long. */
export const LINK_TTL_S = 3_600
/** A session lives at most this long. */
export const SESSION_MAX_S = 86_400
