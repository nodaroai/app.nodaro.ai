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
 * - `apply`: one batch, under the batch id the server made. An editor that
 *   keeps the deadline is handed it (`commitBy`, `COMMIT_MARGIN_MS` before it)
 *   and starts no commit after it, answering `too_late` with nothing changed
 *   (the same batch may then be sent again). Any other editor is posted the
 *   batch only while enough of the budget is left for it to land in time (it
 *   may first wait up to 15 s for the person to let go of a drag), which makes
 *   a late landing unlikely but cannot rule it out. The batch is kept on its
 *   agent's stack. The editor's answer is waited for past the budget and sent
 *   even then (the server answers it as late). One the editor never answered
 *   at all is not answered either: the server tells the agent the tab did not
 *   respond, naming the batch.
 * - `undo` (`agent-undo.ts`): exactly the batch the command names.
 * - `add_media` (`agent-media.ts`) and `frames` (`agent-frames.ts`).
 */
import { AGENT_DEADLINE_CAPABILITY, AGENT_SESSION_CAPABILITY } from "./agent-protocol"
import type { ApiResult, ReplyBody } from "./agent-api"
import type { AgentCommand } from "./agent-stream"
import { addMedia } from "./agent-media"
import { renderFrames } from "./agent-frames"
import { undo } from "./agent-undo"
import {
  agentOf,
  COMMIT_MARGIN_MS,
  commitByOf,
  deadlineOf,
  fail,
  isRecord,
  lateAnswerTimeout,
  mayPostEdit,
  noAnswer,
  num,
  ok,
  refusedAsLate,
  revisionOf,
  SILENT,
  text,
  type CommandContext,
  type Deadline,
  type Outcome,
} from "./command-kit"

/** Less than this left of a command's budget when its turn comes: it is refused without starting. */
export const MIN_START_MS = 5_000
const REPLY_RETRY_MS = [500, 1_000, 2_000] as const
/** An answer is posted for the rest of its command's budget, and never for less than this (a late answer still arrives). */
export const REPLY_MIN_TIMEOUT_MS = 5_000
const REMEMBERED_COMMANDS = 500
const EDIT_KINDS = new Set(["apply", "undo", "add_media"])

export interface AgentActivity {
  readonly kind: string
  readonly label?: string
  readonly agent?: string
}

/** What a runner is made with: its context, less the signal, which the runner owns (aborted by `stop()`). */
export interface CommandRunnerDeps extends Omit<CommandContext, "signal"> {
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
  const label = text(args.label) ?? "Agent edit"
  const agent = agentOf(args)
  const batchId = text(args.batchId)
  const ops = Array.isArray(args.ops) ? (args.ops.filter(isRecord) as ReadonlyArray<Record<string, unknown>>) : []
  if (!batchId || ops.length === 0) return fail("invalid_command", "The command came without its batch id or operations.")
  if (ctx.stacks.wasSent(batchId)) return fail("batch_already_sent", `Batch ${batchId} was already sent to the editor; it was not sent again.`)
  const waiting = ops.find((op) => typeof op.ref === "string" && ctx.importing.has(op.ref))
  if (waiting) return fail("media_still_importing", "That file is still being added to the editor.", { ref: waiting.ref })
  // An edit is applied only on the revision it was built on, so a change by the person in between refuses it.
  // The server always sends one; a command without it is refused before the editor sees the batch.
  const expectRevision = revisionOf(args.expectRevision)
  if (expectRevision === undefined) {
    return fail("revision_required", "The batch came without the timeline revision it was built on, so it was not sent to the editor.")
  }
  if (!mayPostEdit(ctx, deadline)) {
    return fail("too_late", "Too little of the call's time was left to apply the batch safely, so it was not sent to the editor. Send it again.")
  }
  ctx.stacks.markSent(batchId)
  let answer
  try {
    answer = await ctx.link.applyOps(label, ops, {
      batchId,
      agent,
      expectRevision,
      ...commitByOf(ctx, deadline),
      timeoutMs: lateAnswerTimeout(deadline),
    })
  } catch (error) {
    if (!noAnswer(error)) return fail("editor_unreachable", "The editor tab could not be reached. Nothing was applied.")
    // It may still land: kept as the agent's, and the editor undoes it by its id only if it is there.
    ctx.stacks.push(agent, { batchId, label })
    return SILENT
  }
  const revision = num(answer.revision)
  if (answer.ok) {
    ctx.stacks.push(agent, { batchId, label })
    return ok({ applied: true, batchId, revision: revision ?? null, results: answer.results ?? [] })
  }
  if (refusedAsLate(answer)) {
    // Nothing changed: the same batch may be sent again.
    ctx.stacks.unmarkSent(batchId)
    return fail("too_late", "The call's time ran out before the editor could apply the batch, so nothing changed. Send it again.", { revision: revision ?? null })
  }
  const message = text(answer.error?.message) ?? "The editor refused the batch."
  if (answer.reason === "revision_changed") return fail("revision_changed", message, { expectedRevision: expectRevision ?? null, revision: revision ?? null })
  if (answer.reason === "op_failed") return fail("op_failed", message, { failedIndex: num(answer.failedIndex) ?? num(answer.error?.index) ?? null, revision: revision ?? null })
  return fail("editor_error", message)
}

const HANDLERS: Readonly<Record<string, Handler>> = { timeline, apply, undo, add_media: addMedia, frames: renderFrames }

export function createCommandRunner(deps: CommandRunnerDeps): CommandRunner {
  const stopping = new AbortController()
  const ctx: CommandContext = { ...deps, signal: stopping.signal }
  let seen: readonly string[] = []
  const seenSet = new Set<string>()
  let chain: Promise<void> = Promise.resolve()
  let stopped = false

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
    const handler = HANDLERS[command.kind]
    if (!handler) return fail("unknown_command", `The tab does not know the command "${command.kind}".`)
    if (EDIT_KINDS.has(command.kind) && deps.grant !== "edit") return fail("read_only_session", "This session was opened without edit permission.")
    if (!deps.projectOpen()) {
      return fail("project_not_open", "The project this session is for is not the one open in the tab right now (the person may be looking at a saved version). Try again in a moment.")
    }
    try {
      return await handler(command.args, ctx, deadline)
    } catch {
      return fail("editor_error", "The tab could not carry out the command.")
    }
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

  async function handle(command: AgentCommand) {
    if (stopped) return
    const at = command.receivedAt + command.budgetMs
    const deadline = deadlineOf(at, deps.clock)
    // An editor that keeps the deadline refuses a late edit itself, so an edit starts while its commitBy is still ahead.
    const startsAnyway = EDIT_KINDS.has(command.kind) && deps.capabilities().includes(AGENT_DEADLINE_CAPABILITY)
    const outcome =
      (startsAnyway ? deadline.left() <= COMMIT_MARGIN_MS : deadline.left() < MIN_START_MS)
        ? fail("tab_was_busy", "The tab was busy with an earlier command until this one's time was nearly up. Send it again.")
        : await dispatch(command, deadline)
    if (stopped || outcome.kind === "silent") return
    if (outcome.kind === "ok") {
      const label = text(command.args.label)
      deps.onActivity?.({ kind: command.kind, ...(label ? { label } : {}), ...(EDIT_KINDS.has(command.kind) ? { agent: agentOf(command.args) } : {}) })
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
      chain = chain.then(() => handle(command)).catch(() => undefined)
    },
    idle: () => chain,
    stop: () => {
      stopped = true
      stopping.abort()
    },
  }
}
