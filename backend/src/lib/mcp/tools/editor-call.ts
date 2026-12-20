/**
 * What every editor-session tool shares: the one call to the editor-session
 * routes, the shape an answer reaches the agent in, and how a refusal reads.
 *
 * Exactly one request per tool call, and never a second: an edit whose outcome
 * is unclear (502 `outcome_unknown`, 504 `tab_not_responding`) may have
 * happened, so the agent looks before it resends, as the refusal's recovery
 * says. A refusal keeps the server's `code`, `recovery` and meaning; a tool
 * family may only say it in the agent's terms (its own `inToolNames` or
 * `shownRefusal`: a validation issue naming the argument as the agent wrote it,
 * a quote in the tools' spelling, a `note` beside the server's words).
 */
import type { FastifyInstance } from "fastify"
import { mcpInject } from "../internal-request.js"
import type { McpSession } from "../session.js"
import { EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE } from "../editor-session-limits.js"
import type { ToolGate } from "../tool-schemas.js"

export const EDITOR_SESSIONS_URL = "/v1/editor-agent/internal/sessions"

/** The read tools need `editor:read`. */
export const EDITOR_READ_GATE: ToolGate = { required: [EDITOR_READ_SCOPE] }
/** The edit tools need `editor:write`, and `editor:read` with it: every edit starts from a read of the timeline. */
export const EDITOR_EDIT_GATE: ToolGate = { required: [EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE] }

type TextContent = { type: "text"; text: string }
type ImageContent = { type: "image"; data: string; mimeType: string }
export interface EditorToolResult {
  [key: string]: unknown
  content: Array<TextContent | ImageContent>
  isError?: true
}

/**
 * Keys whose value is the editor's own data or the server's details: passed on
 * as written, in the editor's own spelling, never renamed.
 */
const VERBATIM_KEYS: ReadonlySet<string> = new Set(["timeline", "operations", "results", "details"])

/** A key of the server's in the tools' spelling (`batchId` → `batch_id`). */
export const snakeKey = (key: string): string => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

/** A time the server gives in milliseconds since the epoch (a `…At` / `…Until` field). */
const isEpochMs = (key: string, value: unknown): value is number =>
  /(At|Until)$/.test(key) && typeof value === "number" && Number.isFinite(value) && value > 1e11 && value < 1e14

/**
 * An answer as the agent reads it: the session's own keys in the tools'
 * spelling (`batchId` → `batch_id`), its times as ISO dates, and the editor's
 * data (the timeline, its operations, an edit's results) and the server's
 * details exactly as they came.
 */
export function agentShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(agentShape)
  if (value === null || typeof value !== "object") return value
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    const name = snakeKey(key)
    if (VERBATIM_KEYS.has(key)) out[name] = inner
    else if (isEpochMs(key, inner)) out[name] = new Date(inner).toISOString()
    else out[name] = agentShape(inner)
  }
  return out
}

/**
 * The count of what was withheld from a command's result that is not an object, which the route sends beside
 * `result` (`removedAddresses`); an object result counts its own inside it. Empty when nothing was withheld.
 */
export function withheldBeside(body: Record<string, unknown>): { removedAddresses?: number } {
  const count = body.removedAddresses
  return typeof count === "number" && count > 0 ? { removedAddresses: count } : {}
}

/**
 * A command's result as a tool answers it: the result itself, or, for a result that is not an object and had
 * something withheld from it, `{ result, removed_addresses }`, so the count is never lost.
 */
export function commandResult(body: Record<string, unknown>): unknown {
  const count = withheldBeside(body)
  return agentShape(count.removedAddresses !== undefined ? { result: body.result ?? null, ...count } : (body.result ?? null))
}

export function jsonResult(value: unknown): EditorToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] }
}

export interface EditorRefusal {
  status: number
  code: string
  message: string
  recovery: string
  details?: unknown
  /** What the tool adds to the server's words, when it can say which of the agent's arguments the refusal is about. */
  note?: string
}

/**
 * What a call does, for the next step its refusal gets when the server wrote none: a read (or a
 * session call, or a quote) is simply asked again, an edit (apply or undo) is looked for in
 * recent_batches, a media request in media_adds, a run's start, answer or stop in the run, and an export's
 * start or cancel in the export.
 */
export type EditorCallKind = "read" | "edit" | "add_media" | "run" | "export"

/** A refusal before any route ran (the rate limiter): nothing was done. */
const NOTHING_DONE_LIMITED = "Nothing was done: too many requests right now. Wait as long as the message says, then call again."
/** Any other refusal with no next step and a 4xx status: refused before it reached the editor. */
const NOTHING_DONE = "Nothing was done: the request was refused before it reached the editor. Act on the message, then send the call again."
const ASK_AGAIN = "Call again in a few seconds."
/** An unclear failure of an edit: look before sending it again. */
const LOOK_BEFORE_RESENDING =
  "It is not known whether the command reached the editor: call editor_get_timeline and look at recent_batches before sending an edit again."
/** An unclear failure of a media request: its request id never reached the agent, so it is found by its files. */
const LOOK_AT_MEDIA_ADDS =
  "It is not known whether the request reached the editor tab: call get_editor_session and find the newest request in media_adds that lists these asset ids. " +
  "If any of its items reads anything but requested, the tab took it: do not add the files again. Add them again only if no request lists them, or every item of it still reads requested a minute from now."
/** An unclear failure of a run's start, answer or stop: the run is read first, and no run is started blind. */
const READ_THE_RUN =
  "It is not known whether the command reached the run: call get_editor_session (run names the session's newest run) and editor_get_run before doing anything else, " +
  "and start no other run until it reads an end (done, stopped, failed, declined or interrupted)."

/** An unclear failure of an export's start or cancel: the export is read first, and no export is started blind. */
const READ_THE_EXPORT =
  "It is not known whether the command reached the editor tab: call get_editor_session (export names the session's newest export) and editor_get_export before doing anything else, " +
  "and start no other export until it reads an end (done, failed, cancelled, declined or interrupted)."

/** The next step for a refusal the server wrote none for: by its status (refused before it ran, or not known), then by what the call does. */
function fallbackRecovery(status: number, kind: EditorCallKind): string {
  if (status === 429) return NOTHING_DONE_LIMITED
  if (status >= 400 && status < 500) return NOTHING_DONE
  return kind === "read" ? ASK_AGAIN : kind === "add_media" ? LOOK_AT_MEDIA_ADDS : kind === "run" ? READ_THE_RUN : kind === "export" ? READ_THE_EXPORT : LOOK_BEFORE_RESENDING
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null)

/** A refusal from the editor-session routes, as they wrote it. */
export function refusalOf(status: number, body: string, kind: EditorCallKind): EditorRefusal {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    parsed = null
  }
  const error = (parsed as { error?: Record<string, unknown> } | null)?.error
  if (error && typeof error === "object" && text(error.code)) {
    return {
      status,
      code: error.code as string,
      message: text(error.message) ?? `The editor session refused the request (${status}).`,
      recovery: text(error.recovery) ?? fallbackRecovery(status, kind),
      ...(error.details !== undefined ? { details: error.details } : {}),
    }
  }
  // A route that answers nothing of its own: not on this server, or not for this connection.
  if (status === 404) {
    return {
      status,
      code: "not_available",
      message: "Editor sessions are not available on this connection or this server.",
      recovery: "Tell the person editor sessions cannot be used here: they need a Nodaro Cloud account connected through Nodaro's sign-in (OAuth).",
    }
  }
  return { status, code: "request_failed", message: `The editor session request failed (${status}).`, recovery: fallbackRecovery(status, kind) }
}

export function refusalResult(refusal: EditorRefusal): EditorToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ error: refusal }, null, 2) }], isError: true }
}

/** A refusal the tool makes itself, before anything is sent, in the server's codes. */
export function toolRefusal(status: number, code: string, message: string, recovery: string, details?: unknown): EditorToolResult {
  return refusalResult({ status, code, message, recovery, ...(details !== undefined ? { details } : {}) })
}

export type EditorCallOutcome = { ok: true; body: Record<string, unknown> } | { ok: false; refusal: EditorRefusal }

/**
 * One request to the editor-session routes. Never retried here: a refusal the
 * agent may try again (503 `store_unavailable`, `not_available`) says so in its
 * recovery, and an unclear outcome must be looked at first.
 */
export async function callEditor(
  fastify: FastifyInstance,
  session: McpSession,
  request: { method: "GET" | "POST" | "PUT"; url: string; payload?: object; kind: EditorCallKind },
): Promise<EditorCallOutcome> {
  const { kind, ...sent } = request
  let res: Awaited<ReturnType<typeof mcpInject>>
  try {
    res = await mcpInject(fastify, session, sent)
  } catch {
    return { ok: false, refusal: { status: 500, code: "request_failed", message: "The editor session request could not be completed.", recovery: fallbackRecovery(500, kind) } }
  }
  if (res.statusCode >= 400) return { ok: false, refusal: refusalOf(res.statusCode, res.body, kind) }
  try {
    const body = JSON.parse(res.body) as unknown
    if (body && typeof body === "object" && !Array.isArray(body)) return { ok: true, body: body as Record<string, unknown> }
  } catch {
    // answered below
  }
  return { ok: false, refusal: { status: 502, code: "unreadable_answer", message: "The editor session answered with something that could not be read.", recovery: fallbackRecovery(502, kind) } }
}

/** The command route of a session. */
export const commandsUrl = (sessionId: string): string => `${EDITOR_SESSIONS_URL}/${sessionId}/commands`
/** The route a session's crew is declared at (PUT). */
export const crewUrl = (sessionId: string): string => `${EDITOR_SESSIONS_URL}/${sessionId}/crew`
/** The route a session's Edit with AI runs are quoted and started at (POST), and each run under it. */
export const runsUrl = (sessionId: string): string => `${EDITOR_SESSIONS_URL}/${sessionId}/runs`
/** The route a session's exports are started at (POST), and each export under it. */
export const exportsUrl = (sessionId: string): string => `${EDITOR_SESSIONS_URL}/${sessionId}/exports`
