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
import { CREW_WRITES_PER_MINUTE, MAX_ANSWER_BYTES, MAX_OPEN_PER_USER, SHOWS_PER_MINUTE, isEditCommand } from "./keys.js"
import { EXPORT_ERRORS, exportLookFirst, exportMaybe, isExportCommand } from "./export-errors.js"
import { PROJECT_ERRORS } from "./project-errors.js"
import { RUN_ERRORS, isRunCommand, runLookFirst, runMaybe } from "./run-errors.js"

export type Details = Readonly<Record<string, unknown>>

/** One refusal of the catalogue (`run-errors.ts` holds the runs' own). */
export type ErrorEntry = Entry

interface Entry {
  /** A number, or, where it depends on the command (an edit is looked for first, a read is asked again), worked out from its details. */
  readonly status: number | ((d: Details) => number)
  readonly message: (d: Details) => string
  readonly next: (d: Details) => string
  /** The tab may answer a command with it. */
  readonly fromTab?: true
  /** A tab's answer with it carries the command's kind and ids (as an unknown outcome does), so its recovery can say where to look. */
  readonly withCommand?: true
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

/** Whether the details are an edit's (its kind and ids): an apply, an undo, a media add, or a show with an edit's batch. */
const isEdit = (d: Details): boolean => isEditCommand(d.kind, d)
/** Said of a command whose outcome is not known, when it is an edit (a run command says what may have happened to the run). */
const maybeMade = (d: Details) => (isRunCommand(d) ? runMaybe(d) : isExportCommand(d) ? exportMaybe(d) : isEdit(d) ? " The edit may or may not have been made." : "")

/**
 * What to do when an edit's outcome is not known (the details carry its kind and
 * ids): look first, and send it again only if it did not happen. One builder
 * behind every such refusal, so their recoveries never drift apart.
 *
 * An undo is asked first: it names the batch it undoes, so its batch id means
 * the opposite of an apply's (gone = done).
 */
const lookFirst = (d: Details): string => {
  // A run command: the run is read first, never started again blind.
  if (isRunCommand(d)) return runLookFirst(d)
  // An export command: the export is read first, never started again blind.
  if (isExportCommand(d)) return exportLookFirst(d)
  const batch = text(d.batchId)
  if (d.kind === "undo") {
    const agent = text(d.agent)
    const which = batch ? `batch ${batch}` : `the newest batch ${agent ? `agent ${agent}` : "your agent"} made (the one you meant to undo)`
    return `First call editor_get_timeline and look for ${which} in recent_batches: if it is gone, the undo went through; call editor_undo again (with the same batch_id) only if it is still there.`
  }
  if (batch) {
    return `First call editor_get_timeline and look for batch ${batch} in recent_batches; send the edit again only if it is not there, with expect_revision set to the revision that call returned, so the edit cannot land twice.`
  }
  const request = text(d.requestId)
  if (request) {
    return (
      `First call get_editor_session and look at media request ${request} in media_adds: once any of its items reads anything but requested, the tab took the request, so do not send it again; send it again only if every item still reads requested a minute from now. ` +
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
      isEdit(d)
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
  // With a run command's kind and run (a start the store failed after making): the run may hold its debit and the tab.
  store_unavailable: {
    status: 503,
    message: (d) => `Editor sessions cannot be reached right now.${isRunCommand(d) && text(d.runId) ? ` The run ${text(d.runId)} was made, and may hold its debit and the tab.` : ""}`,
    next: (d) => (isRunCommand(d) && text(d.runId) ? runLookFirst(d) : "Try again in a minute."),
  },
  // ── The crew and shows (the agent's side) ───────────────────────────────
  reserved_agent: {
    status: 400,
    message: (d) =>
      d.field === "name"
        ? `The name of agent "${text(d.agent) ?? "?"}" is the name of one of the editor's own agents (in one of its languages, alone or beside numbers and generic tags only, such as "2", "v2", "AI" or "The"), or holds the platform's own.`
        : d.field === "role"
          ? `The role of agent "${text(d.agent) ?? "?"}" holds the platform's own name.`
          : `Agent id "${text(d.agent) ?? "?"}" is the id or the name of one of the editor's own agents (in one of its languages, alone or beside numbers and generic tags only, such as "2", "v2", "ai" or "my"), or holds the platform's own name.`,
    next: fixed(
      "Pick another id, name or role for this agent (the person must be able to tell it from the editor's own crew), then send it again. An undo may leave out agent: it undoes its batch by batch_id alone.",
    ),
  },
  color_unreadable: {
    status: 400,
    message: (d) => `Color ${text(d.color) ?? "?"} of agent "${text(d.agent) ?? "?"}" cannot be read on the editor's dark surfaces (contrast below 3:1).`,
    next: fixed("Use one of the colors in details.freeColors, or leave color out and one is assigned."),
  },
  color_taken: {
    status: 400,
    message: (d) =>
      d.takenByEditor === true
        ? `Color ${text(d.color) ?? "?"} of agent "${text(d.agent) ?? "?"}" is too close to the color of the editor's own agent "${text(d.takenBy) ?? "?"}".`
        : `Color ${text(d.color) ?? "?"} of agent "${text(d.agent) ?? "?"}" is too close to the color of agent "${text(d.takenBy) ?? "?"}".`,
    next: fixed("Use one of the colors in details.freeColors, or leave color out and one is assigned."),
  },
  crew_rate_limited: {
    status: 429,
    message: fixed(`The crew was declared too often (at most ${CREW_WRITES_PER_MINUTE} times a minute per session). Nothing was changed.`),
    next: (d) => `Wait ${num(d.retryAfterSeconds) ?? 60} s, then declare the whole crew once.`,
  },
  shows_rate_limited: {
    status: 429,
    message: fixed(`Too many shows (at most ${SHOWS_PER_MINUTE} a minute per session). Nothing was shown.`),
    next: (d) => `Wait ${num(d.retryAfterSeconds) ?? 60} s. One show can move an agent, play a gesture, set its mood, highlight and say a line at once: put several moves into one.`,
  },
  tab_outdated: {
    status: 409,
    message: fixed("The editor tab runs an older version of the panel, which does not run this command. Nothing was done."),
    next: fixed(
      "Send it again in 15 s: a newer tab that connected through an older server says what it runs with its next heartbeat. If it is refused again, ask the person to reload the editor tab (it rejoins the session by itself), then send it again.",
    ),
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
  revision_required: {
    status: 422,
    message: fixed("The batch came without the timeline revision it was built on, so it was not sent to the editor. Nothing was applied."),
    next: fixed("Call editor_get_timeline and send the batch again with expect_revision set to its revision."),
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
  // The panel's own reading of a batch's operations, behind the server's (`op-addresses.ts`): what a server that let one through hears.
  address_in_operation: {
    status: 422,
    message: (d) =>
      `Operation ${num(d.index) ?? "?"} carries an address, a link or a file path, which the editor tab does not take. Nothing was applied.`,
    next: fixed(
      "Media come in only through the editor's media: add a file with editor_add_media, then place it with placeMedia or addClip by its id. Send the batch again without the address.",
    ),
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
  // The editor refused to commit past the command's deadline: nothing changed, so unlike
  // outcome_unknown this is NOT look-first: an undo is sent again as it was, an edit only on the revision it was built on.
  too_late: {
    status: 409,
    message: (d) =>
      `Nothing was changed: the editor could not start this change in time (the person was in the middle of a change, such as a drag, or the tab was busy)${num(d.revision) !== null ? `. The timeline is at revision ${num(d.revision)}` : ""}.`,
    next: fixed(
      "Nothing was changed. For an edit (editor_apply_edits, or a show with one), call editor_get_timeline: if its revision is still the one the batch was built on (its expect_revision), send the batch again; otherwise rebuild the batch on what is there now. editor_undo, or a show without an edit, can be sent again as it was.",
    ),
    fromTab: true,
  },
  // Answered before the command started: the tab was still working through earlier ones when this one's time ran out.
  tab_was_busy: {
    status: 409,
    message: fixed("The tab was still busy with an earlier command when this one's time was nearly up, so it did not start this one. Nothing was done."),
    next: fixed("It is safe to send the same call again."),
    fromTab: true,
  },
  // Answered before the command started: the tab shows something other than the session's project.
  project_not_open: {
    status: 409,
    message: fixed("The session's project is not the one on screen in the tab right now (the person may be looking at a saved version). Nothing was done."),
    next: fixed("Call again in a moment. If it is refused again, ask the person to open the project the session is for in the editor tab, then call again."),
    fromTab: true,
  },
  // The tab could not hand the command to its editor. The tab reports an edit as not made, but an edit is
  // looked for before it is sent again: the tab's word is the only thing saying so.
  // 502 for an edit, like outcome_unknown: from these routes a 503 means "try again later", and an edit is looked for first.
  editor_unreachable: {
    status: (d) => (isEdit(d) ? 502 : 503),
    message: (d) => `The editor in the tab could not be reached${isEdit(d) ? "; the tab reports the edit was not made" : ""}.`,
    next: (d) =>
      isEdit(d) ? lookFirst(d) : "Call again in a few seconds. If it keeps failing, ask the person to reload the editor tab, then open a new session if this one ends.",
    fromTab: true,
    withCommand: true,
  },
  // A frames read in a background tab: the browser does not let it draw. Nothing changed.
  tab_hidden: {
    status: 409,
    message: fixed("The editor tab is in the background, so it could not draw the frames. Nothing changed."),
    next: fixed("Ask the person to bring the editor tab to the front, then call again."),
    fromTab: true,
  },
  // The tab had handed this batch to its editor once already and did not hand it over again. The
  // first hand-over may have been applied, so it is looked for before anything else is done.
  batch_already_sent: {
    status: 409,
    message: (d) =>
      `The editor tab was handed ${text(d.batchId) ? `batch ${text(d.batchId)}` : "this batch"} once already, so it did not hand it to the editor again.${maybeMade(d)}`,
    next: lookFirst,
    fromTab: true,
    withCommand: true,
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
  // ── Agent-started Edit with AI runs (where the deployment turns them on) ─
  ...RUN_ERRORS,
  // ── The person's projects read by an agent, and a session on a version (where the deployment turns projects on) ─
  ...PROJECT_ERRORS,
  // ── Exports an agent starts in the person's tab (where the deployment turns exports on) ─
  ...EXPORT_ERRORS,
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
    status: typeof entry.status === "function" ? entry.status(details) : entry.status,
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

/**
 * A refusal for what the tab answered a command with: its own code when the tab may use it, `tab_outdated` for a
 * command it does not know (`unknown_command`), else `editor_error`.
 * `command` is the command's kind and ids as the server made them; a code marked `withCommand` carries them
 * (over anything the tab said of them), so its recovery names the batch or request to look for.
 */
export function tabErrorOf(error: { code?: unknown; message?: unknown; details?: unknown }, command: Details = {}): { status: number; body: RefusalBody } {
  const details = (typeof error.details === "object" && error.details !== null && !Array.isArray(error.details) ? error.details : {}) as Details
  // A panel that does not know the command refused it before doing anything: what `tab_outdated` says.
  if (error.code === "unknown_command") return refusalOf("tab_outdated")
  const code = isErrorCode(error.code) && (EDITOR_AGENT_ERRORS[error.code] as Entry).fromTab ? error.code : "editor_error"
  const withCommand = (EDITOR_AGENT_ERRORS[code] as Entry).withCommand === true
  return refusalOf(code, { ...details, ...(withCommand ? command : {}), editorMessage: error.message })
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
