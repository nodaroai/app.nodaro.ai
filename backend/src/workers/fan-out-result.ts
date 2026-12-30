import { FAN_OUT_ALL_OR_NOTHING_TYPES, fanOutItemMeta, type FanOutItemMeta, type RunResultRowStamp } from "@nodaro/shared/nodes"
import { unitBatchSideOutputs } from "@nodaro/render-rules"
import type { NodeOutput, ResultTask } from "../services/workflow-engine/types.js"
import type { ExecuteNodeResult } from "../services/workflow-engine/node-executor.js"
import { DrainAbortError } from "../lib/worker-drain.js"
import { carriedWalletRefusal } from "../lib/reserve-errors.js"
import { unitDescriptorOf } from "../lib/unit-descriptors.js"
import { unitHasSideOutputs } from "../lib/unit-compose.js"
import { chargedCreditsOfRejection, withChargedCredits, withFanOutProgress } from "../services/workflow-engine/failed-node-output.js"

/** The fulfilled value of one fan-out iteration task. */
export interface FanOutIterationValue {
  index: number
  result: ExecuteNodeResult
  resultValue: string
}

export interface FanOutAssembly {
  output: NodeOutput
  jobId?: string
  jobIds?: string[]
  usageLogId?: string
  creditsUsed: number
  /** Number of iterations that produced a result. */
  succeededCount: number
  /** First non-cancellation rejection, when some — but not all — iterations
   *  failed. The caller logs it; nothing is thrown for partial success. */
  genuineFailure?: unknown
}

/** Sentinels: the per-iteration guard throws "Cancelled"; settledWithLimit
 *  throws "Execution cancelled" when it skips un-started tasks after a
 *  fail-fast or a user cancellation. These are NOT genuine node failures. */
function isCancellationReason(reason: unknown): boolean {
  const msg = reason instanceof Error ? reason.message : String(reason)
  return msg === "Cancelled" || msg === "Execution cancelled"
}

/** A row's side outputs: what a node unit's list and JSON outputs carry beside its take (NodeOutput `unitLists` / `unitOutputs` / `unitListsNotSaved`). */
type NodeOutputSide = Pick<NodeOutput, "unitLists" | "unitOutputs" | "unitListsNotSaved">

/** One iteration's side outputs, or null when it carries none (every node but a unit with side outputs). */
function sideOutputsOf(o: NodeOutput): NodeOutputSide | null {
  if (!o.unitLists && !o.unitOutputs && !o.unitListsNotSaved) return null
  return {
    ...(o.unitLists ? { unitLists: o.unitLists } : {}),
    ...(o.unitOutputs ? { unitOutputs: o.unitOutputs } : {}),
    ...(o.unitListsNotSaved ? { unitListsNotSaved: o.unitListsNotSaved } : {}),
  }
}

/**
 * What a wire from a node unit's side pip reads after the node ran once per
 * upstream item (decided 2026-11-11, row-aligned): EVERY row's side outputs —
 * each list output's files row by row, a JSON output aligned with a list each
 * row's entries tagged with their row, the not-stored counts summed
 * (`unitBatchSideOutputs`, @nodaro/render-rules — the rule the editor's canvas
 * run applies too) — what an Each wire, a Bundle, item:N and a list operator
 * read. Undefined for every other node type, whose primary output stays
 * iteration 0's.
 */
function batchSideOutputsOf(nodeType: string | undefined, rows: ReadonlyArray<NodeOutputSide | null>): NodeOutputSide | undefined {
  const unit = unitDescriptorOf(nodeType)
  return unit && unitHasSideOutputs(unit) ? unitBatchSideOutputs(unit.handles.outputs, rows) : undefined
}

/** `o` without its side outputs (`unitLists` / `unitOutputs` / `unitListsNotSaved`). */
function withoutSideOutputs(o: NodeOutput): NodeOutput {
  const { unitLists: _lists, unitOutputs: _looks, unitListsNotSaved: _notSaved, ...rest } = o
  return rest
}

/** What the supplier calls one iteration's result, for a step that works on it by that name; null where it has none. */
function resultTaskOf({ kieTaskId, sunoTrackId, sunoTaskId, sunoStemIds }: NodeOutput): ResultTask | null {
  const task = {
    ...(kieTaskId ? { kieTaskId } : {}),
    ...(sunoTrackId ? { sunoTrackId } : {}),
    ...(sunoTaskId ? { sunoTaskId } : {}),
    ...(sunoStemIds ? { sunoStemIds } : {}),
  }
  return Object.keys(task).length > 0 ? task : null
}

/**
 * The results by the row that made each, where the list skipped a row: a step that
 * reads this list beside another then takes them side by side. Nothing where every
 * row ran, and nothing with Repeat, whose copies share a row.
 */
function resultsByRow(results: readonly string[], rows: ReadonlyArray<number | undefined> | undefined): Pick<NodeOutput, "alignedListResults"> {
  const ran = (rows ?? []).filter((row): row is number => row !== undefined)
  if (ran.length !== results.length || new Set(ran).size !== ran.length || ran.every((row, i) => row === i)) return {}
  const byRow: string[] = new Array(Math.max(...ran) + 1).fill("")
  ran.forEach((row, i) => { byRow[row] = results[i]! })
  return { alignedListResults: byRow }
}

/** One iteration's identity: its job, its thumbnail, and what a render stamped. */
function rowStampOf(result: ExecuteNodeResult): RunResultRowStamp {
  const o = result.output
  return {
    ...(result.jobId ? { jobId: result.jobId } : {}),
    ...(o.unassembledClips ? { unassembledClips: o.unassembledClips, clipJobId: result.jobId } : {}),
    ...(typeof o.thumbnailUrl === "string" && o.thumbnailUrl ? { thumbnailUrl: o.thumbnailUrl } : {}),
    ...(o.quality ? { quality: o.quality } : {}),
    ...(o.clipKey ? { clipKey: o.clipKey } : {}),
    ...(o.planBasis ? { planBasis: o.planBasis } : {}),
    ...(o.renderBasis ? { renderBasis: o.renderBasis } : {}),
  }
}

/**
 * Assemble a fan-out node's per-iteration settled results into a single
 * ExecuteNodeResult, applying failure-propagation semantics.
 *
 * Background: this logic previously swallowed every rejected iteration and
 * ALWAYS returned success, so a fully-failed fan-out was reported "completed"
 * with empty output (downstream nodes then ran on empty input), and a failed
 * iteration 0 dropped the primary output even when later iterations succeeded.
 *
 * Semantics (mirrors the frontend list-execution: failed === items.length
 * ? "failed" : "completed"). `settledWithLimit` is fail-fast, so "everything
 * failed" surfaces as `succeededCount === 0` (the first genuine failure cancels
 * the un-started iterations, which then reject with the cancellation sentinel —
 * not as N genuine failures):
 *
 *   - succeededCount === 0 AND a genuine failure occurred  -> THROW that failure
 *     (caller's settledWithLimit marks the node failed and the run fail-fasts).
 *   - succeededCount === 0 AND only cancellations           -> pure cancellation
 *     (user stop); return empty output and let the orchestrator's between-level
 *     cancellation check handle status. genuineFailure is undefined.
 *   - ANY iteration rejected with DrainAbortError           -> THROW it, always
 *     (deploy drain — never tolerated; see the branch below for why).
 *   - succeededCount > 0 with some failures                 -> partial success:
 *     keep the successful results, set genuineFailure for the caller to log,
 *     and hydrate the primary output from the first successful iteration so a
 *     failed/cancelled index 0 doesn't blank it.
 *   - an ALL-OR-NOTHING node type (`FAN_OUT_ALL_OR_NOTHING_TYPES`, UGC Clip)
 *     with ANY genuine failure                              -> THROW the first
 *     one; nothing partial reaches a Bundle edge (spec R17). Cancellation-only
 *     rejections are not failures. Already-started items finished and settled;
 *     their jobs ride the rejection (`withFanOutProgress`) onto the failed
 *     state, and are reused on the next run.
 *
 * `rowSent` (a render's fan-out, `applyEdlRowSentStamps`): what each row was
 * sent for — the run's quality and the clip — stamped on EVERY row, a failed
 * or cancelled one too, so a reader matches the batch's rows (one per run, not
 * one per plan clip) to clips by key, never by position (decided 2026-10-06).
 * A landed take's own stamp wins. A row that never ran (a Stop, or the
 * fail-fast after another row failed) is also marked `cancelled`, so it reads
 * as not rendered, never as a failure. A row that failed because a
 * deployment's wallet declined its step carries the refusal
 * (`walletRefusal`) when the wallet said why or offered a next step.
 */
export function assembleFanOutResult(
  settled: PromiseSettledResult<FanOutIterationValue>[],
  itemCount: number,
  nodeType?: string,
  rowSent?: ReadonlyArray<RunResultRowStamp | undefined>,
  /** The list row of each iteration (`FanOutPlan.rows`). */
  rows?: ReadonlyArray<number | undefined>,
): FanOutAssembly {
  const allOrNothing = nodeType !== undefined && FAN_OUT_ALL_OR_NOTHING_TYPES.has(nodeType)
  const allResults: string[] = new Array(itemCount).fill("")
  // Each row's own freshness key (Video Overlay: every list item is its own
  // composition) — row-aligned with allResults, "" where the row has none.
  const allCompositionKeys: string[] = new Array(itemCount).fill("")
  let anyCompositionKey = false
  // Each row's identity (job, thumbnail, a render's quality + clip) —
  // row-aligned with allResults. A row that produced nothing keeps only what
  // it was sent for (`rowSent`), else `{}`. The editor stamps each result row
  // from it; `allJobIds` below is compacted in settle order and cannot be
  // paired with the rows by position.
  const allStamps: RunResultRowStamp[] = Array.from({ length: itemCount }, (_, i) => ({ ...rowSent?.[i] }))
  const allJobIds: string[] = []
  // The row each of `allJobIds` ran (index-aligned with it): what a failed all-or-nothing node names its finished jobs by.
  const allJobRows: number[] = []
  // Each row's side outputs (a node unit's list and JSON outputs beside its
  // take: a split image's layers) — row-aligned with allResults, null where the
  // row carries none, so each row's take keeps its own (the editor's server-run
  // lane spreads them on the row's take).
  const allSideOutputs: (NodeOutputSide | null)[] = new Array(itemCount).fill(null)
  // Each row's notes (warnings + real length) — row-aligned with allResults.
  // Filled only for all-or-nothing types (UGC Clip); nothing else reads it.
  const allMeta: (FanOutItemMeta | null)[] = new Array(itemCount).fill(null)
  // Each row's supplier ids (`ResultTask`) — row-aligned with allResults.
  const allTasks: (ResultTask | null)[] = new Array(itemCount).fill(null)
  let firstOutput: NodeOutput | undefined            // iteration 0's output (preferred primary)
  let firstSuccessfulOutput: NodeOutput | undefined  // first fulfilled output (fallback primary)
  let succeededCount = 0
  let genuineFailure: unknown | undefined
  let totalCreditsUsed = 0
  let lastJobId: string | undefined
  let lastUsageLogId: string | undefined

  for (const [slot, entry] of settled.entries()) {
    if (entry.status === "fulfilled") {
      const { index, result, resultValue } = entry.value
      allResults[index] = resultValue
      const key = result.output.resultCompositionKey
      if (typeof key === "string" && key.length > 0) {
        allCompositionKeys[index] = key
        anyCompositionKey = true
      }
      allStamps[index] = { ...allStamps[index], ...rowStampOf(result) }
      allSideOutputs[index] = sideOutputsOf(result.output)
      allTasks[index] = resultTaskOf(result.output)
      if (allOrNothing) allMeta[index] = fanOutItemMeta(result.output)
      succeededCount++
      if (index === 0) firstOutput = result.output
      if (!firstSuccessfulOutput) firstSuccessfulOutput = result.output
      totalCreditsUsed += result.creditsUsed ?? 0
      if (result.jobId) {
        lastJobId = result.jobId
        allJobIds.push(result.jobId)
        allJobRows.push(index)
      }
      if (result.usageLogId) lastUsageLogId = result.usageLogId
    } else if (entry.reason instanceof DrainAbortError) {
      // Deploy drain (B6b): NEVER a tolerated iteration failure, whatever
      // succeededCount is. The drained iteration's child job is still running
      // in the video worker's own process and WILL complete and finalize its
      // charge — tolerating it here would persist this fan-out node
      // `completed` with "" for that item, so the user pays for output the
      // execution discarded, and the orchestrator's drain hatch
      // (`result.reason instanceof DrainAbortError`) would never see the
      // abort. Rethrow with its identity intact so the whole execution is
      // requeued untouched instead.
      throw entry.reason
    } else if (isCancellationReason(entry.reason)) {
      // `settled` is task-aligned (settledWithLimit): slot i is iteration i.
      if (rowSent && slot < itemCount) allStamps[slot] = { ...allStamps[slot], cancelled: true }
    } else {
      // What a failed iteration already charged (its own paid child jobs) still counts.
      totalCreditsUsed += chargedCreditsOfRejection(entry.reason) ?? 0
      if (genuineFailure === undefined) genuineFailure = entry.reason
      // A row a deployment's wallet declined says why on its hole (and its
      // offer, which the editor makes once per run). Nothing else is stamped:
      // a failure the wallet did not explain leaves the row as it was.
      const walletRefusal = carriedWalletRefusal(entry.reason)
      if (walletRefusal && slot < itemCount) allStamps[slot] = { ...allStamps[slot], walletRefusal }
    }
  }

  // All-or-nothing (spec R17): one genuine failure fails the node; nothing partial reaches a Bundle edge.
  // The node fails carrying every charge its rows made (the rows that finished and the ones that
  // failed after paying), so the run's total still shows them, and what it finished — its item
  // count, how many finished and their jobs (`withFanOutProgress`) — never a partial list.
  if (genuineFailure !== undefined && allOrNothing) {
    const charged = withChargedCredits(genuineFailure instanceof Error ? genuineFailure : new Error(String(genuineFailure)), totalCreditsUsed)
    throw withFanOutProgress(charged, { iterationTotal: itemCount, iterationCompleted: succeededCount, jobIds: allJobIds, jobRows: allJobRows })
  }

  if (succeededCount === 0 && genuineFailure !== undefined) {
    throw withChargedCredits(genuineFailure instanceof Error ? genuineFailure : new Error(String(genuineFailure)), totalCreditsUsed)
  }

  // Prefer iteration 0's output as primary; fall back to the first successful
  // iteration so a failed/cancelled index 0 doesn't blank the primary output.
  const primaryOutput = firstOutput ?? firstSuccessfulOutput
  // A node unit with side outputs: its side pips' lists hand on every row's
  // (row-aligned with listResults); a plain wire reads the primary row's own —
  // the take the editor makes active (`unitTakeSide`, `{}` when it made none,
  // never the batch's in its place); each row keeps its own below.
  const batchSide = batchSideOutputsOf(nodeType, allSideOutputs)

  const output: NodeOutput = {
    ...(primaryOutput ? (batchSide ? withoutSideOutputs(primaryOutput) : primaryOutput) : {}),
    ...batchSide,
    ...(batchSide ? { unitTakeSide: (primaryOutput && sideOutputsOf(primaryOutput)) || {} } : {}),
    listResults: allResults,
    ...resultsByRow(allResults, rows),
    ...(allTasks.some(Boolean) ? { listResultTasks: allTasks } : {}),
    // The primary's `resultCompositionKey` is iteration 0's; the rows carry their own.
    ...(anyCompositionKey ? { listResultCompositionKeys: allCompositionKeys } : {}),
    listResultStamps: allStamps,
    ...(allSideOutputs.some(Boolean) ? { listResultSideOutputs: allSideOutputs } : {}),
    ...(allMeta.some(Boolean)
      ? { listResultMeta: allMeta.map((m): FanOutItemMeta => m ?? { warnings: [], durationSec: null }) }
      : {}),
  }

  return {
    output,
    jobId: lastJobId,
    jobIds: allJobIds.length > 1 ? allJobIds : undefined,
    usageLogId: lastUsageLogId,
    creditsUsed: totalCreditsUsed,
    succeededCount,
    genuineFailure,
  }
}
