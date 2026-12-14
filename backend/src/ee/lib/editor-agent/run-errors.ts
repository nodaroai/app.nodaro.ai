/**
 * The refusals of agent-started Edit with AI runs (`EDITOR_AGENT_FEATURES`
 * lists `runs`), spread into the one catalogue (`errors.ts`): each with its
 * status, what happened, and the next step. Their recoveries name the MCP run
 * tools (`editor_run_ai_edit`, `editor_get_run`, `editor_answer_run`,
 * `editor_stop_run`), which pass them on as they are.
 *
 * No message states a credit figure: an amount travels in `details` (a new
 * quote in `details.quote`), for the tools to state in the deployment's unit.
 */
import type { Details, ErrorEntry } from "./errors.js"
import { RUN_COMMAND_KINDS, RUNS_PER_MINUTE } from "./keys.js"

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const fixed = (s: string) => () => s

const READ_RUN = "Call editor_get_run with the run_id the start answered (get_editor_session names the session's newest run)."
const runNamed = (d: Details): string => (text(d.runId) ? `editor_get_run with run_id ${text(d.runId)}` : "get_editor_session, whose run names the session's newest run, then editor_get_run")

/**
 * What ends a run whose stop the tab does not answer either: a reloaded tab holds no run, so the run ends
 * interrupted (keeping its debit) and the tab is free; the session's end ends it interrupted too, and deletes the
 * limit and the quotes (the run's record stays readable for an hour).
 */
const STOP_UNANSWERED =
  "If the stop gets no answer in time either, ask the person to reload the editor tab: the run then ends interrupted, still holding its debit. Or end the session with close_editor_session: the run then ends interrupted too, still holding its debit, nothing more can be spent in the session, and the run can still be read for an hour."

/** Whether the details are a run command's (its kind as the server sent it). */
export const isRunCommand = (d: Details): boolean => (RUN_COMMAND_KINDS as readonly unknown[]).includes(d.kind)

/**
 * What to do when a run command's outcome is not known: read the run first.
 * A start is never sent again blind: that could start a second, paid run. Such
 * a start keeps its run and its debit, and such an answer stays given, until
 * the panel's report, a stop or the session's end settles it (decided
 * 2026-12-12): the tab may have carried either out.
 */
export function runLookFirst(d: Details): string {
  switch (d.kind) {
    case "run_start":
      return (
        `First call ${runNamed(d)}, and start no other run until it reads an end (done, stopped, failed, declined or interrupted): ` +
        "the editor tab may have started it, and it holds its debit against the person's limit until then. " +
        "Once it reads reading, listening, working or awaiting_answer, the tab started it: follow it. " +
        "If it still reads starting a minute from now (or awaiting_person while the person sees nothing to allow in the panel), stop it with editor_stop_run. " +
        `${STOP_UNANSWERED} ` +
        "Start again, with a new quote (a quote is used once), only once it reads an end."
      )
    case "run_answer":
      return (
        `First call ${runNamed(d)}: if the question is gone, the run took an answer (answered says whose). ` +
        "If the same question still waits and answered names it as yours, your answer stays given, with what a yes holds of the person's limit, and cannot be sent again: " +
        "the editor tab may not have taken it, so tell the person the question waits for them in the editor's Edit with AI panel. " +
        "Answer again only if answered does not name that question."
      )
    case "run_stop":
      return `First call ${runNamed(d)}: it reads stopped once the run stopped. Send the stop again only if the run is still going. ${STOP_UNANSWERED}`
    default:
      return "Ask for the quote again: a quote is free."
  }
}

/** Said of a run command whose outcome is not known. */
export function runMaybe(d: Details): string {
  switch (d.kind) {
    case "run_start":
      return " The run may or may not have started."
    case "run_answer":
      return " The answer may or may not have reached the run."
    case "run_stop":
      return " The run may or may not have stopped."
    default:
      return ""
  }
}

/** An edit's kinds, as an edit held back by a run is refused for them (`run_busy`). */
const EDIT_HELD = new Set(["apply", "undo", "add_media", "show"])

export const RUN_ERRORS = {
  run_busy: {
    status: 409,
    message: (d) => {
      const who =
        d.by === "person"
          ? "The person's own Edit with AI run is going in the editor tab"
          : text(d.runId)
            ? `Edit with AI run ${text(d.runId)} is still going in the editor tab`
            : "An Edit with AI run is already going in the editor tab"
      return EDIT_HELD.has(String(d.kind)) ? `${who}, and it left no gap for this edit in time. Nothing was applied.` : `${who}. Nothing was started.`
    },
    next: (d) =>
      EDIT_HELD.has(String(d.kind))
        ? `Send the edit again ${num(d.retryAfterSeconds) !== null ? `in ${num(d.retryAfterSeconds)} s` : "in a few seconds"} (it lands between the run's steps), or once editor_get_run says the run ended; for editor_apply_edits, read the timeline first and pass its revision as expect_revision.`
        : d.by === "person"
          ? "Wait until the person's run ends (get_editor_session says person_run: false), then start again."
          : `Wait until ${runNamed(d)} says the run ended, or stop it with editor_stop_run, then start again.`,
    fromTab: true,
  },
  quote_expired: {
    status: 410,
    message: (d) => `${text(d.quoteId) ? `Quote ${text(d.quoteId)}` : "That quote"} is unknown, was used already, or is older than 10 minutes. Nothing was started.`,
    next: fixed("Ask for a new quote (editor_run_ai_edit without confirm), show the person its parts and total, then confirm with the new quote_id."),
  },
  quote_mismatch: {
    status: 409,
    message: (d) => `${text(d.quoteId) ? `Quote ${text(d.quoteId)}` : "That quote"} was made for another plan or another video than the one sent with it. Nothing was started.`,
    next: fixed("Confirm with the plan and video the quote was made for, or ask for a new quote of this plan."),
  },
  quote_changed: {
    status: 409,
    message: fixed("The run would now cost more than its quote (the video or the prices changed since). Nothing was started."),
    next: (d) =>
      typeof d.quote === "object" && d.quote !== null
        ? "Show the person the new quote in details.quote, and confirm with its quote_id only once they accept it."
        : "Ask for a new quote, show the person its parts and total, then confirm it.",
    fromTab: true,
  },
  tab_left_session: {
    status: 409,
    message: (d) =>
      `The editor tab left this session (the session ended, or was disconnected in the tab) while it checked ${text(d.runId) ? `run ${text(d.runId)}` : "the run"} against its quote again. Nothing was started, and nothing the start debited stays.`,
    next: (d) =>
      `${text(d.runId) ? `editor_get_run with run_id ${text(d.runId)} reads it failed. ` : ""}Call get_editor_session: if the session is still connected, ask for a new quote and start again; if it ended, call open_editor_session and give the person the new link, then ask for a new quote and start again in the new session.`,
    fromTab: true,
    // The run's id as this server made it, never the tab's word for it.
    withCommand: true,
  },
  video_not_listed: {
    status: 409,
    message: (d) => `The editor tab has no file it can run on for ${text(d.video) ? `video ${text(d.video)}` : "that video"}. Nothing was quoted or started.`,
    next: fixed("Add the file with editor_add_media and ask for the quote again with its media_id, or leave video out to run on the video chosen in the panel."),
    fromTab: true,
  },
  quote_unavailable: {
    status: 503,
    message: fixed("The editor tab has not loaded every price this plan needs yet. Nothing was quoted."),
    next: fixed("Ask for the quote again in a few seconds."),
    fromTab: true,
  },
  run_unpriced: {
    status: 409,
    message: (d) => {
      const parts = Array.isArray(d.parts) ? d.parts.map((p) => text((p as { part?: unknown } | null)?.part)).filter((p): p is string => p !== null) : []
      return `This server could not price ${parts.length > 0 ? `the plan's ${parts.join(", ")}` : "a paid part of the plan"}, so an agent cannot start the run. Nothing was started.`
    },
    next: fixed("Leave out the abilities that part belongs to and ask for a new quote, or ask for the quote again later."),
  },
  run_not_found: {
    status: 404,
    message: (d) => `${text(d.runId) ? `Run ${text(d.runId)} is` : "That run is"} not a run of this session${d.inTab === true ? " the editor tab holds (the tab was reloaded, so the run ended there)" : ""}.`,
    next: fixed(READ_RUN),
    fromTab: true,
  },
  run_ended: {
    status: 409,
    message: (d) => `The run has ended${text(d.state) ? ` (${text(d.state)})` : ""}: its final state cannot change.`,
    next: fixed("Nothing to do: the record keeps the run's final state."),
  },
  run_not_started: {
    status: 409,
    message: fixed("The run has not been allowed to start: it waits for the person to allow a spending limit in the panel."),
    next: fixed("Start the run only after the limit route answers it is starting, or the start command says so."),
  },
  run_not_waiting: {
    status: 409,
    message: (d) => `The run is not waiting for the person${text(d.state) ? ` (it is ${text(d.state)})` : ""}: it was allowed or declined already. Nothing was changed.`,
    next: fixed("Nothing to do: the run goes on as it is."),
  },
  limit_below_run: {
    status: 409,
    message: fixed("The limit allowed is below what the waiting run may cost. Nothing was changed, and the run still waits."),
    next: fixed("Allow at least the run's quoted total (details.required), or decline the run."),
  },
  limit_not_lower: {
    status: 409,
    message: fixed("The session's spending limit can only be lowered or cleared here, and this would not lower it (it is above the limit, or no limit is set). Nothing was changed."),
    next: fixed("Send a figure at most the limit in details.limit, or clear it. A limit is raised only by the person's Allow in the panel's dialog, when a run asks for more."),
  },
  no_question: {
    status: 409,
    message: fixed("The run is not waiting for an answer."),
    next: fixed(READ_RUN),
    fromTab: true,
  },
  already_answered: {
    status: 409,
    message: (d) =>
      `The run's question was already answered${d.by === "person" ? " by the person in the editor" : d.by === "agent" ? " by this agent" : ""}: the first answer decides.`,
    next: fixed(READ_RUN),
    fromTab: true,
  },
  needs_person: {
    status: 409,
    message: fixed("A yes would take the run past the spending limit the person allowed for this session, so only the person can answer it. Nothing was answered."),
    next: fixed("Tell the person the run waits for them in the editor's Edit with AI panel, and follow it with editor_get_run."),
    fromTab: true,
  },
  runs_rate_limited: {
    status: 429,
    message: fixed(`Too many quotes and starts of Edit with AI runs (at most ${RUNS_PER_MINUTE} a minute per session). Nothing was done.`),
    next: (d) => `Wait ${num(d.retryAfterSeconds) ?? 60} s, then ask again.`,
  },
  run_unavailable_here: {
    status: 409,
    message: fixed("The editor tab cannot run Edit with AI for an agent right now: its Edit with AI panel does not take runs. Nothing was done."),
    next: fixed("Ask the person to open the editor's Edit with AI panel (or reload the editor tab), then ask again."),
    fromTab: true,
  },
} satisfies Record<string, ErrorEntry>
