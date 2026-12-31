/**
 * An agent's commands, carried out in the person's editor tab and answered to
 * the server (`/replies`), one at a time in the order they came.
 *
 * Before any editor request: the editor must take agent commands (capability
 * `agent-session`), an edit needs an edit grant, and the session's project
 * must be the one open. A command that waited in line until less than 5 s of
 * its budget was left is refused without starting; an edit, for an editor
 * that keeps the deadline (`agent-deadline`), only once none is left. The
 * editor is given the budget less a margin to answer in. Budgets count from
 * when this tab read the command (`Deadline` in `command-kit.ts`).
 *
 * - `timeline`: the editor's report, with its revision and recent batches.
 * - `apply` (`agent-apply.ts`): one batch, under the batch id the server
 *   made, on the revision it was built on, kept on its agent's stack.
 * - `undo` (`agent-undo.ts`): exactly the batch the command names.
 * - `add_media` (`agent-media.ts`) and `frames` (`agent-frames.ts`).
 * - `playback` (`agent-playback.ts`): play, pause or seek the editor's player.
 * - `show` (`agent-show.ts`): an agent's character drawn in the editor, and
 *   an edit applied after it when it carries one (an edit then in every
 *   respect: the grant, the deadline, the batch).
 *
 * - `run_quote`, `run_start`, `run_answer`, `run_stop` (`agent-runs.ts`): an
 *   agent's Edit with AI run, only where the page hands the session its run
 *   port. They go in a line of their own, so an edit held for a run's safe
 *   point never keeps a stop or an answer waiting.
 * - `export_start`, `export_cancel` (`agent-exports.ts`): an agent's export of
 *   the open project, only where the page hands the session its export flow.
 *   Each goes in a line of its own: a start waiting for the page's first state
 *   never keeps a cancel, a run command or an edit waiting. A start on a page
 *   or an editor that cannot export is refused before the grant and the
 *   project are checked.
 *
 * While an agent's Edit with AI run is going, an edit (an apply, an undo, a
 * show with an edit; placing added media) waits for the run's next safe point
 * (`run/gate.ts`), and is refused `run_busy` with nothing applied when none
 * comes in its time.
 *
 * Every command that files work under an agent moves that agent's character
 * (`agent-crew.ts`): working while it runs, done for a moment after an edit.
 * Where the server offers crews, an edit also walks it to what the edit
 * changes and plays the gesture for it first (`agent-edit-show.ts`).
 * A kind this panel does not run is answered `unknown_command` before anything
 * is done.
 */
import { AGENT_DEADLINE_CAPABILITY, AGENT_SESSION_CAPABILITY } from "./agent-protocol"
import type { ApiResult, ReplyBody } from "./agent-api"
import type { AgentCommand } from "./agent-stream"
import { batchOf, batchRefusal, postBatch } from "./agent-apply"
import { addMedia } from "./agent-media"
import { renderFrames } from "./agent-frames"
import { RUN_EDIT_KINDS, RUN_HANDLERS } from "./agent-runs"
import { EXPORT_EDIT_KINDS, EXPORT_HANDLERS, exportUnavailable } from "./agent-exports"
import { landEdit, logEdit, playEdit } from "./agent-edit-show"
import { playback } from "./agent-playback"
import { show } from "./agent-show"
import { undo } from "./agent-undo"
import { shownText } from "../crew/shown-text"
import {
  agentOf,
  COMMIT_MARGIN_MS,
  filedAgentOf,
  deadlineOf,
  fail,
  heldBack,
  holdForRun,
  isEditCommand,
  isRecord,
  noAnswer,
  num,
  ok,
  text,
  type AgentActivity,
  type CommandContext,
  type Deadline,
  type Outcome,
} from "./command-kit"

export type { AgentActivity } from "./command-kit"

/** Less than this left of a command's budget when its turn comes: it is refused without starting. */
export const MIN_START_MS = 5_000
/** A run command is quick and has a short budget: it starts while this much is left. */
const RUN_MIN_START_MS = 1_000
const REPLY_RETRY_MS = [500, 1_000, 2_000] as const
/** An answer is posted for the rest of its command's budget, and never for less than this (a late answer still arrives). */
export const REPLY_MIN_TIMEOUT_MS = 5_000
const REMEMBERED_COMMANDS = 500

/** What a runner is made with: its context, less the signal, which the runner owns (aborted by `stop()`). */
export interface CommandRunnerDeps extends Omit<CommandContext, "signal" | "othersWait"> {
  readonly grant: "read" | "edit"
  /** False while the tab shows something other than the session's project (a saved version). */
  readonly projectOpen: () => boolean
  readonly reply: (body: ReplyBody, options: { readonly timeoutMs: number }) => Promise<ApiResult<null>>
  /** A command the editor carried out (for the badge's last action). */
  readonly onActivity?: (activity: AgentActivity) => void
}

export interface CommandRunner {
  run(command: AgentCommand): void
  /** Settles once every command so far is answered. */
  idle(): Promise<void>
  /** No command is started or answered after this, and the work under way (a file being fetched) stops. */
  stop(): void
}

type Handler = (args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline) => Promise<Outcome>

const unreachable = (error: unknown) =>
  noAnswer(error) ? fail("editor_not_answering", "The editor did not answer in time.") : fail("editor_unreachable", "The editor tab could not be reached.")

async function timeline(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const withOperations = args.withOperations === true
  let answer: Record<string, unknown>
  try {
    answer = await ctx.link.readTimeline({ withOperations, timeoutMs: deadline.editorTimeout() })
  } catch (error) {
    return unreachable(error)
  }
  const revision = num(answer.revision)
  if (revision === undefined) return fail("editor_too_old", "The editor in the tab does not report a timeline revision.")
  return ok({
    revision,
    sequenceId: answer.sequenceId ?? null,
    timeline: answer.timeline ?? null,
    recentBatches: Array.isArray(answer.recentBatches) ? answer.recentBatches : [],
    ...(withOperations && "operations" in answer ? { operations: answer.operations } : {}),
    ...(withOperations && text(answer.operationsError) ? { operationsError: answer.operationsError } : {}),
  })
}

async function apply(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const batch = batchOf(args, filedAgentOf(args), args.batchId)
  const refused = batchRefusal(batch, ctx)
  if (refused) return refused
  if (!(await playEdit(batch.agent, batch.ops, ctx, deadline))) return fail("editor_unreachable", "The session stopped before the edit was applied. Nothing was applied.")
  const outcome = await postBatch(batch, ctx, deadline)
  if (outcome.kind === "ok") {
    landEdit(batch.agent, batch.ops, outcome.result.results, ctx)
    logEdit(batch.agent, batch.label, ctx)
  }
  return outcome
}

const HANDLERS: Readonly<Record<string, Handler>> = { timeline, apply, undo, add_media: addMedia, frames: renderFrames, show, playback }

/** The command kinds every panel runs: what it tells the server on pairing, rejoin and every heartbeat (with the run kinds once it can run them). */
export const COMMAND_KINDS_RUN: readonly string[] = Object.keys(HANDLERS)

/** The agent whose character a command moves: a command that files work under an agent (an undo only when it names one), by a well-formed id. */
function crewAgentOf(command: AgentCommand): string | null {
  const files = command.kind === "apply" || command.kind === "add_media" || command.kind === "show" || command.kind === "playback" || (command.kind === "undo" && command.args.agent !== undefined)
  return files ? agentOf(command.args) : null
}

/** An edit's label as the badge and the cards show it: cleaned again (`shown-text.ts`). */
const LABEL_MAX = 80

/** What a command did, as the badge names it: a show by the label of the edit it carried. */
function activityOf(command: AgentCommand, agent: string | null): AgentActivity {
  const label = shownText(command.args.label, LABEL_MAX) ?? (command.kind === "show" && isRecord(command.args.edit) ? shownText(command.args.edit.label, LABEL_MAX) : null)
  return { kind: command.kind, ...(label ? { label } : {}), ...(agent ? { agent } : {}) }
}

export function createCommandRunner(deps: CommandRunnerDeps): CommandRunner {
  const stopping = new AbortController()
  /** The commands of the main line not answered yet, the one running among them. */
  let inLine = 0
  const ctx: CommandContext = { ...deps, signal: stopping.signal, othersWait: () => inLine > 1 }
  let seen: readonly string[] = []
  const seenSet = new Set<string>()
  let chain: Promise<void> = Promise.resolve()
  /** The run commands' line, and each export kind's: never behind an edit held for a run's safe point, nor behind each other. */
  const lines = new Map<string, Promise<void>>()
  let stopped = false
  const runKind = (kind: string) => !!deps.runs && Object.hasOwn(RUN_HANDLERS, kind)
  const exportKind = (kind: string) => !!deps.exports && Object.hasOwn(EXPORT_HANDLERS, kind)

  const remember = (commandId: string) => {
    seen = [...seen, commandId]
    seenSet.add(commandId)
    if (seen.length > REMEMBERED_COMMANDS) {
      const [oldest, ...rest] = seen
      seen = rest
      if (oldest) seenSet.delete(oldest)
    }
  }

  const sleep = (ms: number) => new Promise<void>((resolve) => deps.clock.setTimeout(resolve, ms))

  async function dispatch(command: AgentCommand, deadline: Deadline): Promise<Outcome> {
    if (!deps.capabilities().includes(AGENT_SESSION_CAPABILITY)) return fail("editor_too_old", "The editor in the tab cannot take agent commands.")
    const handler = Object.hasOwn(HANDLERS, command.kind)
      ? HANDLERS[command.kind]
      : runKind(command.kind)
        ? RUN_HANDLERS[command.kind]
        : exportKind(command.kind)
          ? EXPORT_HANDLERS[command.kind]
          : undefined
    if (!handler) return fail("unknown_command", `The tab does not know the command "${command.kind}".`)
    if (agentOf(command.args) === null) {
      return fail("invalid_command", "The command names an agent that is not an agent id (lowercase letters, digits and dashes, at most 40). Nothing was done.")
    }
    // An export on a page or an editor that cannot run one: said first, whatever the grant and the project.
    const unavailable = exportKind(command.kind) ? exportUnavailable(command.kind, ctx) : null
    if (unavailable) return unavailable
    const editKind = isEditCommand(command.kind, command.args) || (runKind(command.kind) && RUN_EDIT_KINDS.has(command.kind)) || (exportKind(command.kind) && EXPORT_EDIT_KINDS.has(command.kind))
    if (editKind && deps.grant !== "edit") {
      return fail("read_only_session", "This session was opened without edit permission.")
    }
    if (!deps.projectOpen()) {
      return fail("project_not_open", "The project this session is for is not the one open in the tab right now (the person may be looking at a saved version). Try again in a moment.")
    }
    // During an agent's run an edit waits for its safe point (placing added media waits in its own step).
    const slot = isEditCommand(command.kind, command.args) && command.kind !== "add_media" ? await holdForRun(ctx, deadline) : null
    if (slot === null && isEditCommand(command.kind, command.args) && command.kind !== "add_media") return heldBack(ctx)
    // Its agent's character works while it runs (once it passed the checks above), and shows it is done after an edit.
    const agent = crewAgentOf(command)
    if (agent) deps.crew?.started(agent)
    let outcome: Outcome
    try {
      outcome = await handler(command.args, ctx, deadline)
    } catch {
      outcome = fail("editor_error", "The tab could not carry out the command.")
    } finally {
      slot?.release()
    }
    if (agent && !stopped) deps.crew?.finished(agent, { kind: command.kind, edited: outcome.kind === "ok" && isEditCommand(command.kind, command.args) })
    return outcome
  }

  async function send(body: ReplyBody, at: number) {
    for (let attempt = 0; !stopped; attempt += 1) {
      const sent = await deps.reply(body, { timeoutMs: Math.max(REPLY_MIN_TIMEOUT_MS, at - deps.clock.now()) })
      if (sent.ok || !sent.transient) return
      const wait = REPLY_RETRY_MS[Math.min(attempt, REPLY_RETRY_MS.length - 1)]!
      // The agent stops waiting at the deadline: an answer after it is refused as late.
      if (deps.clock.now() + wait >= at) return
      await sleep(wait)
    }
  }

  /**
   * Whether a command came too late to start at all. A show decides for itself, so one that comes late draws nothing
   * (`agent-show.ts`); a kind this panel does not run is answered so whatever its time.
   */
  function tooLateToStart(command: AgentCommand, deadline: Deadline): boolean {
    if (runKind(command.kind) || exportKind(command.kind)) return deadline.left() < RUN_MIN_START_MS
    if (command.kind === "show" || !Object.hasOwn(HANDLERS, command.kind)) return false
    // An editor that keeps the deadline refuses a late edit itself, so an edit starts while its commitBy is still ahead.
    const startsAnyway = isEditCommand(command.kind, command.args) && deps.capabilities().includes(AGENT_DEADLINE_CAPABILITY)
    return startsAnyway ? deadline.left() <= COMMIT_MARGIN_MS : deadline.left() < MIN_START_MS
  }

  async function handle(command: AgentCommand) {
    if (stopped) return
    const at = command.receivedAt + command.budgetMs
    const deadline = deadlineOf(at, deps.clock)
    const outcome = tooLateToStart(command, deadline)
      ? fail("tab_was_busy", "The tab was busy with an earlier command until this one's time was nearly up. Send it again.")
      : await dispatch(command, deadline)
    if (stopped || outcome.kind === "silent") return
    if (outcome.kind === "ok") {
      const agent = crewAgentOf(command)
      const activity = activityOf(command, isEditCommand(command.kind, command.args) || command.kind === "show" || command.kind === "playback" ? filedAgentOf(command.args) : null)
      deps.onActivity?.(activity)
      if (agent) deps.crew?.acted(agent, activity)
    }
    const body: ReplyBody =
      outcome.kind === "ok"
        ? { commandId: command.commandId, ok: true, result: outcome.result, ...(outcome.images ? { images: outcome.images } : {}) }
        : { commandId: command.commandId, ok: false, error: { code: outcome.code, message: outcome.message.slice(0, 2_000), ...(outcome.details ? { details: outcome.details } : {}) } }
    await send(body, at)
  }

  return {
    run: (command) => {
      if (stopped || seenSet.has(command.commandId)) return
      remember(command.commandId)
      const line = runKind(command.kind) ? "run" : exportKind(command.kind) ? command.kind : null
      if (line === null) {
        inLine += 1
        chain = chain
          .then(() => handle(command))
          .catch(() => undefined)
          .finally(() => {
            inLine -= 1
          })
        return
      }
      lines.set(line, (lines.get(line) ?? Promise.resolve()).then(() => handle(command)).catch(() => undefined))
    },
    idle: () => Promise.all([chain, ...lines.values()]).then(() => undefined),
    stop: () => {
      stopped = true
      stopping.abort()
    },
  }
}
