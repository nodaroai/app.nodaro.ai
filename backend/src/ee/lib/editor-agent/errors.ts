/**
 * Every refusal an editor agent session can answer, in one place: its status,
 * what happened, and the next step — an MCP client shows `message` and acts on
 * `recovery`, and a panel shows them to the person. A refusal's body is
 * `{ error: { code, message, recovery, details? } }`.
 *
 * Codes marked `fromTab` are the ones the tab may answer a command with; any
 * other code a tab sends becomes `editor_error`, so a tab can never answer
 * with a refusal the server owns (`session_not_found`, `wrong_account`, …).
 */
import type { FastifyReply } from "fastify"
import { MAX_ANSWER_BYTES, MAX_OPEN_PER_USER } from "./keys.js"

export type Details = Readonly<Record<string, unknown>>

interface Entry {
  readonly status: number
  readonly message: (d: Details) => string
  readonly next: (d: Details) => string
  /** The tab may answer a command with it. */
  readonly fromTab?: true
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const at = (value: unknown): string | null => (num(value) !== null ? new Date(value as number).toISOString() : text(value))
const fixed = (s: string) => () => s
/** What the editor itself said, kept short: it is shown to an agent, never trusted for anything. */
export const editorWords = (value: unknown): string | null => {
  const words = text(value)
  return words ? (words.length > 500 ? `${words.slice(0, 500)}…` : words) : null
}

const NEW_SESSION = "Call open_editor_session and give the person the new link."

const EDITS: ReadonlySet<unknown> = new Set(["apply", "undo", "add_media"])
/** Said of a command whose outcome is not known, when it is an edit. */
const maybeMade = (d: Details) => (EDITS.has(d.kind) ? " The edit may or may not have been made." : "")

/**
 * What to do when an edit's outcome is not known (the details carry its kind and
 * ids): look first, and send it again only if it did not happen. One builder
 * behind every such refusal, so their recoveries never drift apart.
 *
 * An undo is asked first: it names the batch it undoes, so its batch id means
 * the opposite of an apply's (gone = done).
 */
const lookFirst = (d: Details): string => {
  const batch = text(d.batchId)
  if (d.kind === "undo") {
    const agent = text(d.agent)
    const which = batch ? `batch ${batch}` : `the newest batch ${agent ? `agent ${agent}` : "your agent"} made (the one you meant to undo)`
    return `First call editor_get_timeline and look for ${which} in recent_batches: if it is gone, the undo went through; call undo again (with the same batchId) only if it is still there.`
  }
  if (batch) {
    return `First call editor_get_timeline and look for batch ${batch} in recent_batches; send the edit again only if it is not there, with expectRevision set to the revision that call returned, so the edit cannot land twice.`
  }
  const request = text(d.requestId)
  if (request) {
    return (
      `First call get_editor_session and look at media request ${request} in mediaAdds: once any of its items reads anything but requested, the tab took the request, so do not send it again; send it again only if every item still reads requested a minute from now. ` +
      `If the request is no longer listed (a session keeps its newest 20 requests), its state is not known any more: do not send it again; call editor_get_timeline, and add the files again only if they are not in the editor.`
    )
  }
  return "Call again."
}

export const EDITOR_AGENT_ERRORS = {
  // ── Sessions (the agent's side) ──────────────────────────────────────────
  session_not_found: { status: 404, message: fixed("No editor session with this id for your account."), next: fixed(NEW_SESSION) },
  session_ended: {
    status: 410,
    message: (d) => `The session ended (${text(d.reason) ?? "ended"}).`,
    next: fixed(NEW_SESSION),
  },
  not_paired_yet: {
    status: 409,
    message: (d) => `No tab has opened the link yet${at(d.linkExpiresAt) ? ` (it expires at ${at(d.linkExpiresAt)})` : ""}.`,
    next: fixed("Give the person the link; call get_editor_session until state is connected."),
  },
  tab_not_connected: {
    status: 409,
    message: (d) =>
      `The editor tab is not connected: it is reloading, asleep or offline, or was closed${at(d.rejoinableUntil) ? ` (the session ends at ${at(d.rejoinableUntil)} unless it comes back)` : ""}.`,
    next: fixed(
      "Call again in a few seconds: a reloaded tab rejoins by itself. If it is still not connected, ask the person to bring the editor tab to the front (a browser can pause a tab in the background); once the session has ended, call open_editor_session and give the person the new link.",
    ),
  },
  tab_not_responding: {
    status: 504,
    message: (d) => `The tab did not answer ${num(d.seconds) !== null ? `within ${num(d.seconds)} s` : "in time"}.${maybeMade(d)}`,
    next: lookFirst,
  },
  // 502, never 503: from these routes a 503 means "not available on this server", and a
  // client reading it that way would send the edit again instead of looking first.
  outcome_unknown: {
    status: 502,
    message: (d) => `This server lost track of the command, so it is not known what the editor did with it.${maybeMade(d)}`,
    next: lookFirst,
  },
  answer_too_large: {
    status: 413,
    message: (d) =>
      `The editor answered, but its answer is larger than ${Math.round((num(d.limitBytes) ?? MAX_ANSWER_BYTES) / (1024 * 1024))} MiB and was not passed on.${maybeMade(d)}`,
    next: (d) =>
      EDITS.has(d.kind)
        ? lookFirst(d)
        : d.kind === "timeline"
          ? "Call editor_get_timeline without operations."
          : d.kind === "frames"
            ? "Ask for fewer frames or a smaller width."
            : "Ask for less at a time.",
  },
  frames_budget_exhausted: {
    status: 429,
    message: (d) => `Frames for this account are limited to ${num(d.limit) ?? "a set number of"} images an hour, and too few are left this hour for this request.`,
    next: (d) => `Ask for fewer frames, or ask again${at(d.retryAt) ? ` after ${at(d.retryAt)}` : " in the next hour"}.`,
  },
  frames_rate_limited: {
    status: 429,
    message: fixed("Frames are being asked for too often."),
    next: fixed("Wait a minute before asking for frames again."),
  },
  personal_key_refused: {
    status: 403,
    message: fixed("Editor sessions cannot be opened or used with an API key."),
    next: fixed("Connect your MCP client with Nodaro's sign-in (OAuth) instead of an API key, then call open_editor_session."),
  },
  editor_not_granted: {
    status: 403,
    message: (d) =>
      d.scope === "editor:write" ? "This connection was not granted editing in the editor." : "This connection was not granted access to the editor.",
    next: (d) =>
      d.scope === "editor:write"
        ? "Reconnect your client and allow it to edit in the editor, then call open_editor_session; reading the editor still works."
        : "Reconnect your client and allow it the editor, then call open_editor_session.",
  },
  editor_too_old: {
    status: 409,
    message: fixed("The editor in the tab cannot take agent commands yet."),
    next: fixed("Ask the person to reload the tab, then call open_editor_session."),
    fromTab: true,
  },
  read_only_session: {
    status: 403,
    message: fixed("This session was opened without edit permission."),
    next: fixed("Reconnect your client so it is granted editing, then call open_editor_session."),
    fromTab: true,
  },
  project_not_found: {
    status: 404,
    message: fixed("No editor project with this id for your account."),
    next: fixed("Check the id (the cut value in the editor's address), or open a session without one."),
  },
  too_many_sessions: {
    status: 429,
    message: fixed(`This account already holds ${MAX_OPEN_PER_USER} open editor sessions.`),
    next: fixed("Close one with close_editor_session or let it expire."),
  },
  not_available: {
    status: 503,
    message: fixed("Editor sessions are not available on this server."),
    next: fixed("Tell the person editor sessions cannot be used here."),
  },
  store_unavailable: {
    status: 503,
    message: fixed("Editor sessions cannot be reached right now."),
    next: fixed("Try again in a minute."),
  },
  validation_error: {
    status: 400,
    message: (d) => `The request is not valid${text(d.issue) ? `: ${text(d.issue)}` : ""}.`,
    next: fixed("Fix the request and send it again."),
  },

  // ── Pairing and the panel's own requests (the tab's side) ────────────────
  wrong_account: {
    status: 403,
    message: fixed("This link was made for another Nodaro account."),
    next: fixed("Sign in with that account and open the link again."),
  },
  link_used_or_expired: {
    status: 410,
    message: fixed("This link was already used or has expired."),
    next: fixed("Ask the agent for a new link."),
  },
  project_mismatch: {
    status: 409,
    message: fixed("This session is for another project than the one open here (or none is open yet)."),
    next: fixed("Open the project the session is for, or ask the agent for a link to this one."),
  },
  rejoin_refused: {
    status: 403,
    message: fixed("This tab can no longer rejoin the session: another tab rejoined it, or the token is not its newest."),
    next: fixed("Ask the agent for a new link and open it in this tab."),
  },
  tab_busy: {
    status: 409,
    message: fixed("Another agent is already connected in this tab."),
    next: fixed("Disconnect it first, then open the new link again."),
  },
  not_this_panel: {
    status: 403,
    message: fixed("This tab is not the one connected to the session."),
    next: fixed("Ask the agent for a new link and open it in this tab."),
  },
  late_answer: {
    status: 410,
    message: fixed("The agent is no longer waiting for this answer."),
    next: fixed("Nothing to do: the agent asks again if it still needs it."),
  },
  unknown_request: {
    status: 404,
    message: fixed("This media request is not part of the session."),
    next: fixed("Nothing to do: only the requests the agent made are followed."),
  },

  // ── What a command can come back with (from the tab) ─────────────────────
  revision_changed: {
    status: 409,
    message: (d) =>
      num(d.expectedRevision) !== null && num(d.revision) !== null
        ? `The timeline changed since revision ${num(d.expectedRevision)} (now ${num(d.revision)}). Nothing was applied.`
        : "The timeline changed since the revision the batch expected. Nothing was applied.",
    next: fixed("Call editor_get_timeline and build the batch from the new revision."),
    fromTab: true,
  },
  op_failed: {
    status: 422,
    message: (d) => `Operation ${num(d.failedIndex) ?? "?"} failed${editorWords(d.editorMessage) ? `: ${editorWords(d.editorMessage)}` : ""}. Nothing was applied.`,
    next: (d) => `Fix operation ${num(d.failedIndex) ?? "?"} as the message says, then send the batch again.`,
    fromTab: true,
  },
  media_still_importing: {
    status: 409,
    message: fixed("That file is still being added to the editor."),
    next: fixed("Call get_editor_session until the item says added, then place it."),
    fromTab: true,
  },
  nothing_to_undo: {
    status: 409,
    message: fixed("This agent has no batch left to undo in this session."),
    next: fixed("Nothing to undo; make a new change with editor_apply_edits if one is needed."),
    fromTab: true,
  },
  // An undo names its batch: one that is gone was undone already (an undo sent again after its answer was lost).
  batch_not_found: {
    status: 409,
    message: (d) =>
      `${text(d.batchId) ? `Batch ${text(d.batchId)}` : "That batch"} is not in the editor's history: it was undone already, or was never made in this tab.`,
    next: fixed("Nothing was undone now. Call editor_get_timeline and look at recent_batches before changing anything else."),
    fromTab: true,
  },
  not_newest: {
    status: 409,
    message: (d) => {
      const top = (d.top ?? {}) as Record<string, unknown>
      const label = text(top.label)
      const which = text(d.batchId) ? `Batch ${text(d.batchId)}` : "That batch"
      return label ? `${which} is not the newest change: "${label}" by ${text(top.by) ?? text(top.agent) ?? "the person"} came after it.` : `${which} is not the newest change.`
    },
    next: fixed("Nothing was undone. Undo works only on a batch while it is the newest change; reverse it with editor_apply_edits instead."),
    fromTab: true,
  },
  asset_not_found: {
    status: 404,
    message: (d) => (text(d.assetId) ? `No file with id ${text(d.assetId)} in your account.` : "One of the files is not in your account."),
    next: fixed("Check the id with browse_uploads or get_asset."),
    fromTab: true,
  },
  unsupported_media: {
    status: 422,
    message: fixed("Only images, videos and audio can go on the timeline."),
    next: fixed("Choose an image, video or audio file."),
    fromTab: true,
  },
  too_large: {
    status: 413,
    message: fixed("Files above 512 MiB cannot be added this way."),
    next: fixed("Ask the person to add it in the editor."),
    fromTab: true,
  },
  out_of_range: {
    status: 422,
    message: (d) => `A time is past the end of the timeline (${num(d.durationSeconds) ?? "?"} s).`,
    next: (d) => `Ask for times before the end of the timeline (${num(d.durationSeconds) ?? "?"} s).`,
    fromTab: true,
  },
  render_failed: {
    status: 500,
    message: fixed("The editor could not render the frames."),
    next: fixed("Try fewer frames or a smaller width; ask the person whether any clip shows as missing."),
    fromTab: true,
  },
  frames_refused: {
    status: 422,
    message: fixed("The tab sent frames this server cannot take."),
    next: fixed("Call again; if it fails again, ask for fewer frames or a smaller width."),
  },
  frames_not_stored: {
    status: 503,
    message: fixed("The frames could not be stored."),
    next: fixed("Call again in a minute."),
  },
  upload_blocked: {
    status: 403,
    message: (d) => editorWords(d.policyMessage) ?? "This deployment does not allow these frames to be stored.",
    next: fixed("Tell the person the frames cannot be shown here."),
  },
  editor_error: {
    status: 422,
    message: (d) => `The editor refused the command${editorWords(d.editorMessage) ? `: ${editorWords(d.editorMessage)}` : ""}.`,
    next: fixed("Call editor_get_timeline and try again."),
  },
} satisfies Record<string, Entry>

export type EditorAgentErrorCode = keyof typeof EDITOR_AGENT_ERRORS

export interface RefusalBody {
  error: { code: EditorAgentErrorCode; message: string; recovery: string; details?: Details }
}

export function isErrorCode(code: unknown): code is EditorAgentErrorCode {
  return typeof code === "string" && Object.hasOwn(EDITOR_AGENT_ERRORS, code)
}

/** The status and body of a refusal. `details` travel with it when given (minus `editorMessage`, which the message already carries). */
export function refusalOf(code: EditorAgentErrorCode, details: Details = {}): { status: number; body: RefusalBody } {
  const entry: Entry = EDITOR_AGENT_ERRORS[code]
  const { editorMessage: _said, ...rest } = details
  return {
    status: entry.status,
    body: {
      error: {
        code,
        message: entry.message(details),
        recovery: entry.next(details),
        ...(Object.keys(rest).length > 0 ? { details: rest } : {}),
      },
    },
  }
}

/** A refusal for what the tab answered a command with: its own code when the tab may use it, else `editor_error`. */
export function tabErrorOf(error: { code?: unknown; message?: unknown; details?: unknown }): { status: number; body: RefusalBody } {
  const details = (typeof error.details === "object" && error.details !== null && !Array.isArray(error.details) ? error.details : {}) as Details
  const code = isErrorCode(error.code) && (EDITOR_AGENT_ERRORS[error.code] as Entry).fromTab ? error.code : "editor_error"
  return refusalOf(code, { ...details, editorMessage: error.message })
}

export function sendRefusal(reply: FastifyReply, code: EditorAgentErrorCode, details?: Details) {
  const { status, body } = refusalOf(code, details)
  return reply.status(status).header("cache-control", "no-store").send(body)
}

/** A refusal the store or the relay decided (too many sessions, …): the route answers it as it is. */
export class EditorAgentRefusal extends Error {
  constructor(
    readonly code: EditorAgentErrorCode,
    readonly details: Details = {},
  ) {
    super(code)
    this.name = "EditorAgentRefusal"
  }
}

/** Redis did not answer. Every caller refuses (`store_unavailable`, 503): a session never goes on without its store. */
export class EditorAgentStoreError extends Error {
  constructor(readonly cause: unknown) {
    super(`editor agent store: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = "EditorAgentStoreError"
  }
}
