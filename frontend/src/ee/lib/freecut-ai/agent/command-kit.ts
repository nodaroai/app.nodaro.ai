/**
 * What every agent command handler shares: what it can reach, how much time
 * it has, and what it comes back with.
 *
 * A handler answers `ok` (the result, and for frames the images), `error` (a
 * code the server knows from a tab, or any other code, which the agent then
 * reads as `editor_error` with this message), or `silent`: the editor never
 * answered an edit or an undo, so whether it happened is unknown, and the tab
 * answers nothing; the server tells the agent the tab did not respond, naming
 * the batch. Messages are for the agent, in English, never shown to the person.
 */
import { EditorLinkError, type EditorAnswer, type ImportedFile, type OpsResult } from "../editor-link"
import type { ApiResult, MediaItemState } from "./agent-api"
import type { SessionCrew } from "./agent-crew"
import { AGENT_DEADLINE_CAPABILITY } from "./agent-protocol"
import type { BatchStacks } from "./batch-stacks"
import type { Clock } from "./agent-stream"
import type { composeSheet } from "./contact-sheet"
import type { fetchMedia } from "./media-fetch"
import type { RunPort } from "./run-port"
import type { ExportFlow } from "./export-flow"
import type { GateSlot } from "../run/gate"
import { isAgentId } from "../crew/crew-looks"

export type Outcome =
  | { readonly kind: "ok"; readonly result: Readonly<Record<string, unknown>>; readonly images?: { readonly frames: readonly string[]; readonly sheet?: string } }
  | { readonly kind: "error"; readonly code: string; readonly message: string; readonly details?: Readonly<Record<string, unknown>> }
  | { readonly kind: "silent" }

export const SILENT: Outcome = { kind: "silent" }
export const ok = (result: Readonly<Record<string, unknown>>, images?: { readonly frames: readonly string[]; readonly sheet?: string }): Outcome =>
  images ? { kind: "ok", result, images } : { kind: "ok", result }
export const fail = (code: string, message: string, details?: Readonly<Record<string, unknown>>): Outcome =>
  details ? { kind: "error", code, message, details } : { kind: "error", code, message }

/** A command the editor carried out, as the badge and the crew cards name it. */
export interface AgentActivity {
  readonly kind: string
  readonly label?: string
  readonly agent?: string
}

/** The editor requests an agent's commands use. */
export interface AgentEditorLink {
  readTimeline(options: { readonly withOperations: boolean; readonly timeoutMs?: number }): Promise<EditorAnswer>
  applyOps(
    label: string,
    ops: ReadonlyArray<Record<string, unknown>>,
    options?: { readonly expectRevision?: number; readonly batchId?: string; readonly agent?: string; readonly commitBy?: number; readonly timeoutMs?: number },
  ): Promise<OpsResult>
  undoBatch(batchId: string, options?: { readonly timeoutMs?: number; readonly commitBy?: number }): Promise<EditorAnswer>
  importFiles(files: readonly ImportedFile[], options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal }): Promise<EditorAnswer>
  /** Plays, pauses or seeks the editor's player; it gives no answer. */
  playback(action: "seek" | "play" | "pause", frame?: number): void
  renderFrames(seconds: readonly number[], width: number, options?: { readonly timeoutMs?: number }): Promise<EditorAnswer>
}

export interface CommandContext {
  readonly link: AgentEditorLink
  /** What the editor can do now (the page's latest INIT). */
  readonly capabilities: () => readonly string[]
  /** Aborted once the session stops here (Disconnect, its end, the panel going away): long work stops with it. */
  readonly signal: AbortSignal
  readonly stacks: BatchStacks
  /** The refs of the files this tab is still fetching or importing for an agent. */
  readonly importing: Set<string>
  readonly clock: Clock
  /** Posts how an agent's files stand (`/media`). */
  readonly media: (body: { readonly requestId: string; readonly items: readonly MediaItemState[] }) => Promise<ApiResult<null>>
  readonly fetchMedia: typeof fetchMedia
  readonly composeSheet: typeof composeSheet
  /** A fresh unique id (a UUID). */
  readonly newId: () => string
  /** The session's crew, drawn in the editor (`agent-crew.ts`); a runner without one draws nothing. */
  readonly crew?: SessionCrew
  /** The server offers crews: every edit moves its agent's character, asked for or not (`agent-edit-show.ts`). */
  readonly showEdits?: boolean
  /** Whether other commands wait in line behind the one running (the runner's own; an edit is then shown briefly). */
  readonly othersWait?: () => boolean
  /** The page's run port (`run-port.ts`): agent runs, and the gate an agent's edits wait at during one. None: no runs here. */
  readonly runs?: RunPort
  /** The page's agent exports (`export-flow.ts`). None: no exports here. */
  readonly exports?: ExportFlow
  /** What the page itself can do for an agent session (INIT `pageAbilities`). */
  readonly pageAbilities?: () => readonly string[]
}

/** Kept back from the agent's budget, so the answer reaches the server before the agent stops waiting. */
export const REPLY_MARGIN_MS = 1_500

/**
 * A command's time, as this tab counts it: from when it read the command
 * (`receivedAt`) for the budget the stream handed on with it. The agent's own
 * wait began earlier (the hand-over and the network are not in it, and a
 * hidden tab may read its stream late), so the tab's deadline falls somewhat
 * after the agent stopped waiting.
 */
export interface Deadline {
  /** The deadline, in epoch milliseconds of this browser's clock. */
  readonly at: number
  /** Milliseconds left of the agent's budget. */
  left(): number
  /** How long the editor may take now, leaving the margin to answer in. */
  editorTimeout(reserveMs?: number): number
}

export function deadlineOf(at: number, clock: Clock): Deadline {
  return {
    at,
    left: () => at - clock.now(),
    editorTimeout: (reserveMs = 0) => Math.max(0, at - clock.now() - REPLY_MARGIN_MS - reserveMs),
  }
}

/**
 * The editor keeps an edit's deadline (capability `agent-deadline`): handed
 * `commitBy`, it starts no commit once that time has come and answers
 * `too_late` instead, with nothing changed. Then an edit never lands after the
 * tab's deadline as the tab counted it (still possibly after the agent stopped
 * waiting, see `Deadline`).
 */
export const keepsDeadline = (ctx: CommandContext) => ctx.capabilities().includes(AGENT_DEADLINE_CAPABILITY)

/**
 * How far before the deadline `commitBy` is set: the editor checks it as a
 * commit starts, and a large batch can take a moment to finish after that.
 */
export const COMMIT_MARGIN_MS = 500

/** What an edit or an undo adds for an editor that keeps the deadline: the time to commit by. */
export const commitByOf = (ctx: CommandContext, deadline: Deadline): { readonly commitBy?: number } =>
  keepsDeadline(ctx) ? { commitBy: deadline.at - COMMIT_MARGIN_MS } : {}

/**
 * Without `agent-deadline`, an edit is posted to the editor only with at least
 * this much of its budget left: the editor may first wait up to 15 s for the
 * person to let go of a drag, and the edit itself takes a moment. That makes
 * an edit landing after the tab's deadline unlikely, not impossible: nothing
 * stops such an editor committing late, so the answer is waited for past the
 * budget (`lateAnswerTimeout`). With `agent-deadline` the floor is not needed.
 */
export const EDIT_MIN_LEFT_MS = 17_000

/** Whether an edit may still be posted to the editor now: while its `commitBy` is ahead when it keeps the deadline, else the floor. */
export const mayPostEdit = (ctx: CommandContext, deadline: Deadline) =>
  keepsDeadline(ctx) ? deadline.left() > COMMIT_MARGIN_MS : deadline.left() >= EDIT_MIN_LEFT_MS

/** The longest an edit's gestures play before it is applied. */
export const SHOW_DRAW_MAX_MS = 3_000
/** How long a character takes to walk to a new place (the editor's glide). */
export const WALK_MS = 420
/** What an editor that keeps the deadline is left to apply a shown edit in, at the least, after its gestures. */
const SHOW_APPLY_FLOOR_MS = 5_000
/** How long an edit's gestures may play now, never the time the edit itself needs. */
export const drawBudget = (ctx: CommandContext, deadline: Deadline) =>
  Math.min(SHOW_DRAW_MAX_MS, Math.max(0, deadline.left() - (keepsDeadline(ctx) ? SHOW_APPLY_FLOOR_MS : EDIT_MIN_LEFT_MS)))

/** Waits `ms`, or until the session stops here: true once waited. */
export const pauseFor = (ms: number, ctx: CommandContext) =>
  new Promise<boolean>((resolve) => {
    if (ctx.signal.aborted) return resolve(false)
    const onAbort = () => {
      ctx.clock.clearTimeout(timer)
      resolve(false)
    }
    const timer = ctx.clock.setTimeout(() => {
      ctx.signal.removeEventListener("abort", onAbort)
      resolve(true)
    }, ms)
    ctx.signal.addEventListener("abort", onAbort, { once: true })
  })

/**
 * An edit's turn while an agent's Edit with AI run is going (`run/gate.ts`):
 * at once with no such run, else at the run's next safe point, waited for
 * while enough of the command's time is left to make the edit; null when none
 * came in time (the edit is refused `run_busy`, nothing applied).
 */
export function holdForRun(ctx: CommandContext, deadline: Deadline): Promise<GateSlot | null> {
  const gate = ctx.runs?.gate
  if (!gate?.holding()) return Promise.resolve({ release: () => undefined })
  const reserve = keepsDeadline(ctx) ? COMMIT_MARGIN_MS + REPLY_MARGIN_MS : EDIT_MIN_LEFT_MS
  return gate.whenSafe(Math.max(0, deadline.left() - reserve))
}

/** An edit an agent's run left no gap for: its refusal, naming the run. */
export const heldBack = (ctx: CommandContext): Outcome => {
  const runId = ctx.runs?.controls()?.held()
  return fail("run_busy", "An Edit with AI run in the editor tab left no gap for this edit in time. Nothing was applied.", { ...(runId ? { runId } : {}), retryAfterSeconds: 10 })
}

/** The editor refused an edit or an undo as past its `commitBy` (`reason: "too_late"`): nothing changed. */
export const refusedAsLate = (answer: Readonly<Record<string, unknown>> | OpsResult): boolean => (answer as { readonly reason?: unknown }).reason === "too_late"

/** How long past the budget an edit's or an undo's answer is still waited for (then sent, late, rather than lost). */
export const LATE_ANSWER_MS = 20_000
export const lateAnswerTimeout = (deadline: Deadline) => Math.max(0, deadline.left()) + LATE_ANSWER_MS

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
export const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined)
/** The agent a command files its work under when it names none. */
export const DEFAULT_AGENT = "agent"
/**
 * The agent a command files its work under: the one it names, which must be an
 * outside agent's id (`isAgentId`, the server's own pattern), or the default
 * one when it names none; null when the one it names is not an id. The runner
 * refuses such a command (`invalid_command`) before anything is done, so a
 * handler only ever meets an id or the default.
 */
export const agentOf = (args: Readonly<Record<string, unknown>>): string | null =>
  args.agent === undefined ? DEFAULT_AGENT : isAgentId(args.agent) ? args.agent : null
/** The agent of a command the runner let through (`agentOf`). */
export const filedAgentOf = (args: Readonly<Record<string, unknown>>): string => agentOf(args) ?? DEFAULT_AGENT
/** The kinds that change the project; a `show` is one only when it carries an edit. */
const EDIT_KINDS: ReadonlySet<string> = new Set(["apply", "undo", "add_media"])
/** Whether a command changes the project: it needs an edit grant, and keeps an edit's deadline. */
export const isEditCommand = (kind: string, args: Readonly<Record<string, unknown>>): boolean =>
  EDIT_KINDS.has(kind) || (kind === "show" && (isRecord(args.edit) || typeof args.batchId === "string"))
/** The editor did not answer within the wait (as opposed to not being reachable at all). */
export const noAnswer = (error: unknown) => error instanceof EditorLinkError && error.reason === "no-answer"
export const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
/** A timeline revision: a whole number from 0, else none. */
export const revisionOf = (value: unknown): number | undefined => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined)
