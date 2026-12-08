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
import { AGENT_DEADLINE_CAPABILITY } from "./agent-protocol"
import type { BatchStacks } from "./batch-stacks"
import type { Clock } from "./agent-stream"
import type { composeSheet } from "./contact-sheet"
import type { fetchMedia } from "./media-fetch"

export type Outcome =
  | { readonly kind: "ok"; readonly result: Readonly<Record<string, unknown>>; readonly images?: { readonly frames: readonly string[]; readonly sheet?: string } }
  | { readonly kind: "error"; readonly code: string; readonly message: string; readonly details?: Readonly<Record<string, unknown>> }
  | { readonly kind: "silent" }

export const SILENT: Outcome = { kind: "silent" }
export const ok = (result: Readonly<Record<string, unknown>>, images?: { readonly frames: readonly string[]; readonly sheet?: string }): Outcome =>
  images ? { kind: "ok", result, images } : { kind: "ok", result }
export const fail = (code: string, message: string, details?: Readonly<Record<string, unknown>>): Outcome =>
  details ? { kind: "error", code, message, details } : { kind: "error", code, message }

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

/** The editor refused an edit or an undo as past its `commitBy` (`reason: "too_late"`): nothing changed. */
export const refusedAsLate = (answer: Readonly<Record<string, unknown>> | OpsResult): boolean => (answer as { readonly reason?: unknown }).reason === "too_late"

/** How long past the budget an edit's or an undo's answer is still waited for (then sent, late, rather than lost). */
export const LATE_ANSWER_MS = 20_000
export const lateAnswerTimeout = (deadline: Deadline) => Math.max(0, deadline.left()) + LATE_ANSWER_MS

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
export const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined)
/** The agent a command's edit is kept for (`args.agent`, else "agent"). */
export const agentOf = (args: Readonly<Record<string, unknown>>) => text(args.agent) ?? "agent"
/** The editor did not answer within the wait (as opposed to not being reachable at all). */
export const noAnswer = (error: unknown) => error instanceof EditorLinkError && error.reason === "no-answer"
export const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
/** A timeline revision: a whole number from 0, else none. */
export const revisionOf = (value: unknown): number | undefined => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined)
