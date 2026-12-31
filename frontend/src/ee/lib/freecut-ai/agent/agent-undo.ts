/**
 * `undo`: exactly the batch the command names (`args.batchId`), asked of the
 * editor by its id. The editor undoes it only while it is the newest change
 * of the open timeline, so asking again is always safe: a batch is never
 * undone twice, and never another batch in its place. An editor that keeps
 * the deadline (`agent-deadline`) is handed it and undoes nothing after it
 * (`too_late`).
 *
 * When the editor does not undo it, the answer says which of two things is
 * true, as far as the tab can prove it:
 * - `not_newest`: the batch is still in the history, under a newer change
 *   (named, with who made it). Also the answer when the batch cannot be
 *   proved gone: it is certainly not the newest.
 * - `batch_not_found`: the batch is not in the history, so it was undone
 *   already (or another timeline tab is open in the editor). Proved by an
 *   empty history, a history the editor listed whole without it, or a batch
 *   this tab sent before it being the newest. This tab having undone it
 *   proves nothing: the person may have redone it since.
 */
import { logEdit } from "./agent-edit-show"
import {
  filedAgentOf,
  commitByOf,
  fail,
  isRecord,
  lateAnswerTimeout,
  noAnswer,
  num,
  ok,
  refusedAsLate,
  SILENT,
  text,
  type CommandContext,
  type Deadline,
  type Outcome,
} from "./command-kit"

/** The editor lists its ten newest history entries (`recentBatches`): a shorter list is its whole history. */
const EDITOR_RECENT_BATCHES = 10
/** The least time the history is read in, even once the budget is spent (the answer is then late anyway). */
const MIN_READ_MS = 2_000

/** The batch ids of the editor's newest history entries, or null when it did not say. */
async function listedHistory(ctx: CommandContext, deadline: Deadline): Promise<{ readonly ids: readonly string[]; readonly whole: boolean } | null> {
  try {
    const answer = await ctx.link.readTimeline({ withOperations: false, timeoutMs: Math.max(MIN_READ_MS, deadline.editorTimeout()) })
    if (!Array.isArray(answer.recentBatches)) return null
    const entries = answer.recentBatches.filter(isRecord)
    return {
      ids: entries.map((entry) => entry.batchId).filter((id): id is string => typeof id === "string"),
      whole: entries.length < EDITOR_RECENT_BATCHES,
    }
  } catch {
    return null
  }
}

export async function undo(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const agent = filedAgentOf(args)
  const batchId = text(args.batchId)
  if (!batchId) return fail("invalid_command", "The undo came without the batch id it means to undo.")
  const owner = ctx.stacks.ownerOf(batchId)
  const known = owner ? ctx.stacks.find(owner, batchId) : undefined
  let answer: Record<string, unknown>
  try {
    answer = await ctx.link.undoBatch(batchId, { timeoutMs: lateAnswerTimeout(deadline), ...commitByOf(ctx, deadline) })
  } catch (error) {
    // Unanswered: whether it was undone is unknown, so the tab answers nothing and keeps the batch.
    return noAnswer(error) ? SILENT : fail("editor_unreachable", "The editor tab could not be reached. Nothing was undone.")
  }
  const label = known?.label ?? text(answer.label) ?? null
  const notFound = () => {
    if (owner) ctx.stacks.drop(owner, batchId)
    return fail(
      "batch_not_found",
      `The batch ${label ? `"${label}"` : batchId} is not in the editor's history of the open timeline: it was undone already (or another timeline tab is open in the editor). Nothing was undone now.`,
      { batchId, label },
    )
  }
  if (answer.undone === true) {
    if (owner) ctx.stacks.drop(owner, batchId)
    logEdit(owner ?? agent, label, ctx, "↩ ")
    return ok({ undone: true, batchId, label, revision: num(answer.revision) ?? null })
  }
  if (refusedAsLate(answer)) {
    return fail("too_late", `The call's time ran out before the editor could undo ${label ? `"${label}"` : batchId}, so nothing was undone. Ask again.`, { batchId, label })
  }
  if (answer.reason === "nothing_to_undo") return notFound()
  if (answer.reason === "not_on_top") {
    const top = isRecord(answer.top) ? answer.top : {}
    const topBatch = text(top.batchId)
    const history = await listedHistory(ctx, deadline)
    const listed = history?.ids.includes(batchId) ?? null
    const gone = listed !== true && ((history !== null && history.whole) || (topBatch !== undefined && ctx.stacks.sentBefore(topBatch, batchId)))
    if (gone) return notFound()
    const topAgent = text(top.agent)
    return fail("not_newest", `The batch ${label ? `"${label}"` : batchId} is not the newest change, so nothing was undone.`, {
      top: { label: text(top.label) ?? null, by: topAgent ? `agent ${topAgent}` : "the person", ...(topAgent ? { agent: topAgent } : {}), ...(topBatch ? { batchId: topBatch } : {}) },
      batchId,
      label,
      agent,
      inRecentHistory: listed,
    })
  }
  const said = isRecord(answer.error) ? text(answer.error.message) : text(answer.error)
  return fail("editor_error", said ?? "The editor did not undo the batch.")
}
