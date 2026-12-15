/**
 * One agent batch, applied in the editor: what an `apply` command does, and
 * what a `show` that carries an edit does after its gesture. Split in two so
 * a show can refuse a batch that would never reach the editor before it draws
 * anything (`batchRefusal`), then apply it after the gesture (`postBatch`).
 *
 * Before anything is posted, the panel reads the batch's operations for an
 * address or a file path (`op-addresses.ts`), behind the server, which read
 * them first: a batch with one is refused (`address_in_operation`) and never
 * reaches the editor.
 *
 * The batch goes under the batch id the server made, only on the revision it
 * was built on. An editor that keeps the deadline is handed it (`commitBy`)
 * and starts no commit after it, answering `too_late` with nothing changed
 * (the same batch may then be sent again). Any other editor is posted the
 * batch only while enough of the budget is left for it to land in time. The
 * batch is kept on its agent's stack. The editor's answer is waited for past
 * the budget and sent even then; one the editor never answered at all is not
 * answered either (`SILENT`): the server tells the agent the tab did not
 * respond, naming the batch.
 */
import {
  commitByOf,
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
import { addressInOperations } from "./op-addresses"

export interface AgentBatch {
  readonly label: string
  readonly agent: string
  readonly batchId: string | undefined
  readonly ops: ReadonlyArray<Record<string, unknown>>
  /** The revision the batch was built on; none is refused before the editor sees the batch. */
  readonly expectRevision: number | undefined
}

/** A batch from an apply's arguments, or a show's `edit` with the batch id the server set beside it. */
export function batchOf(edit: Readonly<Record<string, unknown>>, agent: string, batchId: unknown): AgentBatch {
  return {
    label: text(edit.label) ?? "Agent edit",
    agent,
    batchId: text(batchId),
    ops: Array.isArray(edit.ops) ? (edit.ops.filter(isRecord) as ReadonlyArray<Record<string, unknown>>) : [],
    expectRevision: revisionOf(edit.expectRevision),
  }
}

/** Why the batch would never reach the editor, before anything is posted; null when it may go. */
export function batchRefusal(batch: AgentBatch, ctx: CommandContext): Outcome | null {
  if (!batch.batchId || batch.ops.length === 0) return fail("invalid_command", "The command came without its batch id or operations.")
  const address = addressInOperations(batch.ops)
  if (address) {
    return fail("address_in_operation", `Operation ${address.index} carries an address, a link or a file path, which the editor tab does not take. Nothing was applied.`, {
      index: address.index,
      field: address.field,
    })
  }
  if (ctx.stacks.wasSent(batch.batchId)) return fail("batch_already_sent", `Batch ${batch.batchId} was already sent to the editor; it was not sent again.`)
  const waiting = batch.ops.find((op) => typeof op.ref === "string" && ctx.importing.has(op.ref))
  if (waiting) return fail("media_still_importing", "That file is still being added to the editor.", { ref: waiting.ref })
  // An edit is applied only on the revision it was built on, so a change by the person in between refuses it.
  // The server always sends one; a command without it is refused before the editor sees the batch.
  if (batch.expectRevision === undefined) {
    return fail("revision_required", "The batch came without the timeline revision it was built on, so it was not sent to the editor.")
  }
  return null
}

/** Posts a batch that `batchRefusal` let through, and reads the editor's answer. */
export async function postBatch(batch: AgentBatch, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const { label, agent, ops, expectRevision } = batch
  const batchId = batch.batchId!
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
