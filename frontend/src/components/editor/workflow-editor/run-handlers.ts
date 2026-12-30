import { noteJobStoredImages } from "@/lib/stored-image-sizes"
import type { MutableRefObject } from "react";
import { nodeStateErrorText } from "@/lib/execution-error-text";
import { toast } from "sonner";
import { assertCanvasExecutionAllowed, SequenceExecutionRequiredError } from "@nodaro/shared/pipeline";
import {
  isProjectedTriggerNodeType,
  planFanOut,
  TRANSIENT_RUNTIME_KEYS,
  type NodeExecutionStatus as SharedNodeExecutionStatus,
  type NodeExecutionStateWire,
} from "@nodaro/shared/workflow";
import { withWiredSettings, type RenderQuality, type RunResultRowStamp } from "@nodaro/shared/nodes";
import type { ExternalWalletRefusal } from "@nodaro/shared/credits";
import { ugcRunWaitsForPick } from "@nodaro/shared/ugc";
import { useWorkflowStore } from "@/hooks/use-workflow-store";
import { patchNodeData } from "@/lib/workflow-node";
import { getJobStatusLean, getUserCredits, getWorkflowExecution, runWorkflow, streamWorkflowExecution, WorkflowAlreadyRunningError, withDedupRaceRetry , NodaroConnectionRequiredError } from "@/lib/api";
import { generateIdempotencyKey } from "@/lib/idempotency-key";
import { contentRunResultPatch, isContentNodeType } from "@/lib/content-run-output";
import { registerNodeRunAbort, clearNodeRunAbort } from "@/lib/node-run-abort";
import { isNotFound } from "@/lib/api-errors";
import { hasCredits } from "@/lib/edition";
import { watchNodeRunAcceptance } from "./run-analytics";
import { getCachedUserId } from "@/hooks/use-auth";
import { setSkipUndoCapture } from "@/hooks/undo-flags";
import { queryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";
import { getCachedCredits } from "@/ee/hooks/use-model-credits";
import { spendableCredits, type CreditAllowance } from "@/lib/spendable-credits";
import { BILLING_SURFACE_QUERY_KEY, type BillingSurface } from "@/lib/billing-surface";
import type { GeneratedResult, GeneratedTextResult, WorkflowNode, WorkflowEdge, JobErrorHint, Scene3DRevisionEntry } from "@/types/nodes";
import {
  isExecutableNode,
  type ExecutionContext,
  type RunConfirmInfo,
} from "./types";
import { connectionJustLost, jobGoneMessage, shouldStopPolling } from "./poll-connection";
import { estimateRunCreditLines, sumRunCreditLines } from "./estimate-run-credits";
import type { RunEngine } from "./priced-run";
import { componentPricesIn, runCreditsWithUgc, ugcPriceNoteKey, ugcRunFigureNow, ugcRunParts, type UgcRunPriced } from "./ugc-run-estimate";
import { creditUnits } from "@/lib/credit-units";
import { continuationConfirmDetail, renderConfirmDetail } from "./render-confirm-detail";
import { groupCreditSubtotals, macroGroupOf } from "./macro-credit-groups";
import { liveExecutable, getDownstreamNodeIds, runFromHereExecutable } from "./run-from-here-set";
import { runUpToHereSet } from "./run-up-to-here-set";
import { wordTimingsPreflight } from "./add-captions-preflight";
import { nestedRunPreflight } from "./sub-workflow-preflight";
import { speakerViewPricePreflight, speakerViewVideoPreflight } from "./speaker-view-price-preflight";
import { speakerViewRunStartSourceCheck } from "./speaker-view-source";
import { editorClipMeasure } from "./speaker-view-source-measure";
import { speakerViewVideoUrl } from "@/lib/speaker-view-context";
import { ClipMeasureStopped } from "@/lib/clip-measure-poll";
import { previewRunnable, previewSingleRunRefusal } from "./preview-gate";
import { renderOwnRunRefusal, replanEditLosses, replanLossBody } from "./render-review-guards";
import { COMPOSER_PLAN_MAP, CREDIT_BASE_USD } from "@nodaro/shared/models"
import { clearedConnectedListRows } from "./clear-run-results"
import { namedRunOutputFields, reduceRunOutputFields, splitMediaRunOutputFields, sunoSeparateRunOutputFields } from "@/lib/named-run-outputs"
import { socialPostRunFields } from "@/lib/social-post-run"
import { perHandleRunFields } from "@/lib/per-handle-batch"
import { applyEdlRunCutFields, applyEdlTakeTranscriptField } from "@/lib/apply-edl-cut"
import { runOutputTaskFields, usecaseResultIsText } from "@nodaro/render-rules"
import { usecaseFailedRunFields, usecaseRestoredResults, usecaseTextRunPatch } from "@/lib/use-case-run-result"
import { carriesRowStamps, runMediaRows, runResultIdentity, runResultRowIdentity } from "@/lib/run-result-identity"
import { outputTaskIdOf } from "@/lib/job-output-task"
import { isJsonRunResultType, jobRunOutput, jsonRunResultPatch, unitBatchClearFields, unitSideJobFields, unitSideListRowFields, unitSideRunFields } from "@/lib/json-run-result"
import { UNIT_BATCH_FIELDS } from "@/lib/unit-compose"
import { UGC_JOB_RESULT_TYPES, UGC_PATCH_REPLACES_GENERIC, isUgcFinishNode, ugcCreatorShowsRun, ugcJobMayLand, ugcJobNoOutputMessage, ugcJobResultPatch, ugcRunPatch, ugcStopPatch } from "@/lib/ugc-run-patch"
import { serverNowIso } from "@/lib/server-clock"
import { promptUgcCredits, ugcCreditStopOf } from "@/lib/ugc-creator-run"
import { isSeededState } from "@/lib/seeded-node-state"
import { videoOverlayListRowFields, videoOverlayRunOutputFields } from "@/lib/video-overlay-run-output"
import { toastBackendRunCompleted, toastBackendRunFailed } from "./run-ended-toast";
import { usecaseRefusalOnCanvas } from "./use-case-refusal";
import { offerPartWalletStepOnce, offerWalletStepOnce } from "./wallet-offer-once";
import { listWalletRefusalsOfStamps, listWalletRefusalsPatch, partWalletOfferRefusal } from "@/lib/list-wallet-refusals";
import { collapseExpandedClones } from "./execution-graph";
import { runGraph } from "./run-graph";
import { shouldAbandonNode } from "./abandon-guard";
import { getListFanOutForNode } from "./node-input-resolver";
import { executeNode, rejectAllManualEdits } from "./execute-node";
import { executeNodeForList } from "./list-execution";
import { cascadeAutoExecute } from "./auto-execute";
import { ensureVideoLinksBeforeRun } from "./video-link-run-gate";
import { withRunLinkConfirmations } from "./run-link-confirmations";
import { buildVariantResults } from "./variant-results";
// The restore poller shares the canvas loops' one flag writer. No cycle:
// poll-job.ts imports nothing from this file.
import { getJobStatusLeanForNode } from "./poll-job";
import { CANVAS_RUN_LANES, resultsRunMark } from "./triggered-run-follow";
import { recoverAuditReportsOnCanvas } from "./audit-report-canvas";
import { beginTriggeredRunPaint } from "./triggered-run-paint";
import { sunoVariantFields } from "@/lib/suno-ids";
import { tx } from "@/lib/i18n";
import { walletOfferToastArgs, walletOfferToastOptions, walletRefusalOf, walletRefusalOfJobHint } from "@/lib/wallet-refusal-copy";
import { isScrapeNodeType, scrapeJobResult, scrapeResultPatch, scrapeServerRunPatch } from "@/components/nodes/scrape-result-recovery";
import { applyWebScrapeFailure } from "@/components/nodes/web-scrape-run-state";
import { resolveSceneCompletion } from "@/lib/scene3d/revisions";
import { planRevisionId } from "@/lib/scene3d/plan-view";

// Phase 1 runs at most one whole-workflow stream at a time. We keep its teardown
// here so a Discard / Run-instead can fully stop the OLD stream (abort its SSE +
// set finished) BEFORE starting a new run — otherwise the old stream's late
// `execution:discarded` event would revert the NEW run's nodes and tear down its UI.
let activeWorkflowStreamCleanup: (() => void) | null = null;
/** The run the active stream follows — a second request for the same run keeps the first stream. */
let activeWorkflowStreamId: string | null = null;
/** The editor that started it (its setIsRunning): a remounted editor is another owner. */
let activeWorkflowStreamOwner: ((v: boolean) => void) | null = null;
/** Lets the active stream go WITHOUT its end callbacks (its editor is gone or switched workflow). */
let activeWorkflowStreamDetach: (() => void) | null = null;
function releaseActiveWorkflowStream(): void {
  activeWorkflowStreamCleanup = null;
  activeWorkflowStreamId = null;
  activeWorkflowStreamOwner = null;
  activeWorkflowStreamDetach = null;
}
export function teardownActiveWorkflowStream(): void {
  activeWorkflowStreamCleanup?.();
  releaseActiveWorkflowStream();
}
/**
 * Stop the active stream silently: no settle, no end toast, no onExecutionEnded.
 * For an editor that unmounts or switches workflow — its callbacks have
 * nobody left to tell, and a half-stopped stream must not keep the slot (the
 * next editor would think the run is already followed and attach nothing).
 */
export function detachActiveWorkflowStream(): void {
  activeWorkflowStreamDetach?.();
  releaseActiveWorkflowStream();
}
/** Is a whole-workflow run being followed right now? A second Run must not start (nor reset anything) while one is. */
export function hasActiveWorkflowStream(): boolean {
  return activeWorkflowStreamCleanup !== null;
}
/** True — and says why — when a Run must not start because a run is already followed. */
function refuseWhileStreaming(): boolean {
  if (!hasActiveWorkflowStream()) return false;
  toast.info(tx("run.alreadyRunning"));
  return true;
}

/**
 * True — and says why, when there is a reason to give — when a Run must not go
 * on because the canvas turned read-only while it waited.
 *
 * Every Run awaits its confirm dialog (and the checks before it) and the Video
 * URL downloads before it marks any node (every path but the toolbar Run also
 * its balance check, for a run with a UGC part), and a re-check of the access
 * (T97, `applyWorkflowAccess`) can answer `view` or `none` meanwhile. With no node
 * showing a run, that freezes the canvas at once. Going on would mark nodes
 * `pending` on a frozen canvas (`markNodesStatus` is not gated) while every
 * write the run makes is a no-op: a single node's job is still created and
 * paid for, and its result is dropped (`shouldAbandonNode`).
 *
 * Asked right after those awaits, with nothing awaited between it and the
 * first mark, so the freeze cannot land in between. From that mark on, the
 * nodes themselves hold it back (`showsARunInFlight`).
 *
 * `isReadOnly` alone, the same gate the Run callbacks are registered under. A
 * canvas whose saves are refused while its freeze waits for the runs out still
 * runs and paints, and a run started there holds the freeze with its own marks
 * until its result lands.
 */
export function refuseWhileReadOnly(): boolean {
  const { isReadOnly, readOnlyReason } = useWorkflowStore.getState();
  if (!isReadOnly) return false;
  if (readOnlyReason) toast.error(readOnlyReason);
  return true;
}

/**
 * Track A — does THIS DEPLOYMENT have a billing payer (not "am I the payer")?
 *
 * `spendableCredits` needs it to read `allowance: null`, which means two things
 * at once: the caller IS the payer (D13), or the figure was UNAVAILABLE. On a
 * payer instance neither licenses refusing on `total` — that is the requester's
 * FROZEN signup grant — so the flag is what stops a blipped allowance read from
 * re-arming the pre-flip refusal here, with the server's 15 s balance cache
 * holding it in place.
 *
 * CACHE-ONLY, and deliberately so. This is imperative code on the click path;
 * the editor mounts `useBillingSurface()` (workflow-editor-main) long before a
 * Run is possible, so the entry is there, and a fetch here would put a network
 * round-trip in front of every Run to answer a deployment-grain question. The
 * key is IMPORTED, never re-typed: a second literal reads an empty cache and
 * answers "mainline" for ever.
 *
 * FALSE on anything unreadable, and the whole read is guarded: this runs inside
 * the balance gate's try, where a throw would skip the credit check entirely.
 * Mainline is the safe default because a PRESENT allowance never consults this
 * flag at all — only the null case does, and mainline is where null means "the
 * wallet is live".
 */
function deploymentPayerInstance(): boolean {
  try {
    return queryClient.getQueryData<BillingSurface>(BILLING_SURFACE_QUERY_KEY)?.deploymentPayer === true;
  } catch {
    return false;
  }
}

export function warnUnderMinRows(nodes: WorkflowNode[]): void {
  const underMin = nodes.filter((n) => {
    if (n.type !== "list") return false
    const data = n.data as Record<string, unknown>
    const minRows = (data.minRows as number) ?? 0
    if (minRows === 0) return false
    const rows = (data.rows as string[][]) ?? []
    return rows.length < minRows
  })
  if (underMin.length === 0) return
  const names = underMin.map((n) => {
    const label = (n.data as Record<string, unknown>).label as string || "Table"
    const minRows = ((n.data as Record<string, unknown>).minRows as number) ?? 0
    return `${label} ${tx("run.needsRows", { count: minRows })}`
  })
  toast.warning(tx("run.underMinRows", { names: names.join(", ") }))
}

/**
 * Reset persisted `rows` on list/loop nodes whose columns are driven by
 * upstream connections, so each execution starts from a clean slate and
 * doesn't display rows left over from a previous run.
 *
 * Only clears nodes where at least one column has `connectedSourceId` —
 * fully-manual tables keep their user-entered rows untouched. Within a
 * connected node we also preserve cell values in any column that was still
 * manual (no `connectedSourceId`) so mixed tables don't lose unrelated data.
 *
 * This is the persistence-side complement to the live `connectedRows` memo
 * used for display: without clearing, a saved workflow would carry stale
 * cells in connected columns across runs and show them briefly (or durably,
 * if the upstream disconnects) as leftover data.
 *
 * WHICH cells count as connected is decided by `clearedConnectedListRows` —
 * the same rule "Clear results" applies, so the two can never disagree.
 */

/**
 * Fields that accumulate output across runs. `syncNodeStatesToStore` and
 * `applyRestoredJobCompletion` both prepend new results to `generatedResults`
 * (`[...newResults, ...prev]`) — fine for a single node's history browser,
 * but downstream list/loop/preview consumers read via
 * `extractAllGeneratedResults` and see every prior run's items too. Without
 * clearing at run start, running the same workflow twice makes the list
 * display grow: 3 items after run 1, 6 after run 2, 9 after run 3…
 *
 * `listResults` / `__listResults` are replaced (not appended) by the fan-out
 * and inline executors, but clearing them pre-run prevents a stale flash
 * while the new run is still populating. `activeResultIndex` is reset to 0
 * to stay consistent with the emptied `generatedResults`.
 */
const HISTORY_FIELDS: ReadonlyArray<string> = [
  "generatedResults",
  "activeResultIndex",
]

const LIST_STATE_FIELDS: ReadonlyArray<string> = [
  // A run once per upstream item's batch: the take batch and what rides with
  // it (the row-aligned twin, a render's row stamps, UGC Clip's per-row notes,
  // the inputs and the progress) — one list with the batch a single run of a
  // node unit ends (unit-compose.ts).
  ...UNIT_BATCH_FIELDS,
  "listResults",
  // Selector dual-channel outputs — clear pre-run so stale picked/rest from a
  // previous run don't survive upstream-input changes or run-from-here. The
  // selector node component reads these to render its "N picked · M rest"
  // badges; without the reset, a re-run with no upstream still shows the
  // prior counts until executeSelector overwrites them.
  "pickedResults",
  "restResults",
  "__pickedResults",
  "__restResults",
  "__pickedTotal",
  "__restTotal",
]

const ACCUMULATION_FIELDS_TO_CLEAR: ReadonlyArray<string> = [
  ...HISTORY_FIELDS,
  ...LIST_STATE_FIELDS,
]

/**
 * Reset per-run output state on every executable node in `nodes`. Source
 * nodes (text-prompt, upload-*, triggers, list, loop) are skipped via the
 * `isExecutableNode` filter — their data is user-provided and must persist.
 *
 * Each cleared field is only patched when present, so fresh nodes with no
 * prior state don't take a pointless store write (and don't register as
 * dirty for the auto-save).
 *
 * `options.preserveHistory` keeps `generatedResults` and `activeResultIndex`
 * intact — used by single-node re-runs so the node's own history browser
 * accumulates new takes instead of wiping prior results. Transient list-state
 * fields are still cleared to avoid stale list badges.
 *
 * Returns an `undo` that restores what this call cleared.
 */
export function resetNodeAccumulation(
  nodes: ReadonlyArray<WorkflowNode>,
  options: { preserveHistory?: boolean } = {},
): () => void {
  const { updateNodeData } = useWorkflowStore.getState()
  const fields = options.preserveHistory ? LIST_STATE_FIELDS : ACCUMULATION_FIELDS_TO_CLEAR
  const undo: Array<[string, Record<string, unknown>]> = []
  for (const node of nodes) {
    if (!isExecutableNode(node)) continue
    const data = node.data as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    for (const key of fields) {
      if (data[key] === undefined) continue
      if (key === "generatedResults") {
        if (Array.isArray(data[key]) && (data[key] as unknown[]).length === 0) continue
        patch[key] = []
      } else if (key === "activeResultIndex") {
        if (data[key] === 0) continue
        patch[key] = 0
      } else {
        patch[key] = undefined
      }
    }
    if (Object.keys(patch).length > 0) {
      const previous: Record<string, unknown> = {}
      for (const key of Object.keys(patch)) previous[key] = data[key]
      undo.push([node.id, previous])
      updateNodeData(node.id, patch)
    }
  }
  // Puts back exactly what this call cleared, for a caller that then aborts
  // without running anything (a refused save).
  return () => {
    const { updateNodeData: restore } = useWorkflowStore.getState()
    for (const [id, previous] of undo) restore(id, previous)
  }
}

/**
 * Clear the rows a run refills on every connected List. Returns the undo: it
 * puts back exactly the rows this call cleared, for a caller that then gives up
 * without running anything (a refused save, a run that did not start).
 */
export function clearConnectedListRows(nodes: WorkflowNode[]): () => void {
  const { updateNodeData } = useWorkflowStore.getState()
  const undo: Array<[string, unknown]> = []
  for (const node of nodes) {
    const rows = clearedConnectedListRows(node)
    if (!rows) continue
    undo.push([node.id, (node.data as Record<string, unknown>).rows])
    updateNodeData(node.id, { rows })
  }
  return () => {
    const { updateNodeData: restore } = useWorkflowStore.getState()
    for (const [id, rows] of undo) restore(id, { rows })
  }
}

// ---------------------------------------------------------------------------
// Run-confirmation gate
// ---------------------------------------------------------------------------


/**
 * The spend a run has to exceed before we interrupt the user to confirm it.
 *
 * Expressed in DOLLARS and converted, not written as a credit count: the credit
 * count is meaningless on its own once `CREDIT_BASE_USD` can change. It was a
 * bare `100` through the 2026-07-30 ×10 re-denomination, which silently turned a
 * $2.00 speed bump into a $0.20 one and made the dialog fire on almost every run.
 */
const RUN_CONFIRM_USD = 2
/** Exported so tests bracket the real gate instead of restating a literal that
 *  goes stale the next time the credit base moves. */
export const RUN_CONFIRM_CREDITS = Math.round(RUN_CONFIRM_USD / CREDIT_BASE_USD)

/** A run continuing an earlier one (`continue-failed-run.ts`): always confirmed, itemised. */
export function isContinuationTrigger(trigger: RunConfirmInfo["trigger"]): trigger is "continue-failed" | "finish-review" {
  return trigger === "continue-failed" || trigger === "finish-review";
}

/**
 * Run-confirmation gate. Returns true to proceed, false to abort. It writes
 * nothing, so callers confirm BEFORE any mutation; a run set holding UGC nodes,
 * or a component whose own run is priced, waits here (5 s at most) for the
 * server's figure, before the caller marks anything pending. Execute-All (`alwaysConfirm`) confirms regardless of cost;
 * other triggers confirm only when the estimate exceeds RUN_CONFIRM_CREDITS.
 * `skip` bypasses (e.g. "Run instead", which already confirmed via its discard
 * dialog), and so does a missing `confirmRun` provider or nothing executable —
 * except for a UGC price that could not be checked: that run always asks
 * first (a toast says so where no dialog can show). `onPriced` hands a UGC
 * run's figure to the caller's balance check (`checkRunBalance`), so that run
 * is checked against the very figure it confirmed; a run with no UGC part is
 * never handed on: the toolbar Run prices it again there, as it always was,
 * and every other path starts it unchecked, as it always did.
 *
 * `alive` (every run path): is the editor that started this click still the
 * live one? Asked after every wait here — the nested check, a replan question,
 * the UGC price, the confirmation — and once it answers no, the click ends
 * quietly: no notice, no question, nothing run.
 */
export async function confirmRunOrAbort(
  ctx: ExecutionContext,
  executable: WorkflowNode[],
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  trigger: RunConfirmInfo["trigger"],
  alwaysConfirm: boolean,
  skip?: boolean,
  /** Render final / Update preview: the render whose run this is (the itemised confirm). */
  renderId?: string,
  /** `ugcRedrawId`: the UGC Creator whose own re-draw this is — the one run its waiting options let through. */
  opts?: {
    readonly ugcRedrawId?: string
    readonly onPriced?: (priced: UgcRunPriced) => void
    readonly alive?: () => boolean
    /** A continuation: the nodes the run it continues completed, listed as kept. */
    readonly keptIds?: readonly string[]
  },
): Promise<boolean> {
  const alive = opts?.alive ?? (() => true);
  try { assertCanvasExecutionAllowed(executable); }
  catch (error) {
    if (error instanceof SequenceExecutionRequiredError) { toast.error(error.message, ...walletOfferToastArgs(error)); return false; }
    throw error;
  }
  // A Transcribe node on a word-incapable lane feeding Add Captions: the lane
  // bills, returns `words: []`, and the captions node then fails. Refused here —
  // in the ONE funnel all four run triggers pass through — so no run reaches the
  // point of spending on a transcription it can't use.
  //
  // Nested graphs are checked in the same breath: a chain inside a referenced
  // workflow used to pass every gate and be refused mid-run, once the parent's
  // upstream nodes had executed and billed. The nested pass loads the referenced
  // routes (one round-trip per sub-workflow node in the run, and only then).
  //
  // A sub-workflow holding a Preview render is refused in the same nested walk
  // (one load per referenced route): it would hand a preview to this graph,
  // where nothing can Render final.
  //
  // Both scans see only what the run EXECUTES — the set less the stop rule's
  // closure, exactly as the orchestrator scans it. A node a Preview render
  // gates never runs, so nothing wired or nested behind it can refuse the run
  // (and no route is loaded for a gated sub-workflow).
  const runs = previewRunnable(executable, allNodes, edges);
  {
    let blocked: string | null;
    try {
      blocked =
        wordTimingsPreflight(runs, edges) ?? speakerViewPricePreflight(runs) ?? speakerViewVideoPreflight(runs, allNodes, edges) ??
        // R5 (decided 2026-10-12): the source of a video-fed Speaker View that
        // already exists is measured through the cached background job before the
        // run is sent, so a clip it will refuse is refused for free. A source the
        // run produces does not exist yet; the server's gate judges it.
        (await speakerViewRunStartSourceCheck({
          executing: runs,
          nodes: allNodes,
          edges,
          urlOf: (id) => speakerViewVideoUrl(id, allNodes, edges),
          measure: editorClipMeasure(ctx),
        })) ??
        (await nestedRunPreflight(runs));
    } catch (err) {
      // A Stop or a restarted run during the wait is the person's own act: the gate ends, quietly.
      if (err instanceof ClipMeasureStopped) return false;
      throw err;
    }
    if (!alive()) return false;
    if (blocked) { toast.error(blocked); return false; }
  }
  // A single-node ▶ inside a Preview render's closure would consume the
  // preview: refused here, above the skip-confirm shortcut, so "Run instead"
  // cannot bypass it. Run / Run from here / Run selected are never refused —
  // the server skips the closure (the stop rule); the render's own run stays
  // allowed.
  // A render's own ▶ behind Camera Switch would preview the unedited cut: it
  // refuses once the plan holds edits (TA19 a; with the stop-rule flag on). So
  // does Run from here / Run selected on a render whose Camera Switch is NOT in
  // the run (the server seeds it from its saved output) — one rule, every door.
  if (trigger === "single") {
    const refusal =
      executable.map((n) => previewSingleRunRefusal(n.id, allNodes, edges)).find(Boolean) ??
      executable.map((n) => renderOwnRunRefusal(n.id, allNodes, edges)).find(Boolean);
    if (refusal) { toast.error(refusal); return false; }
  } else if (trigger === "from-here" || trigger === "up-to-here" || trigger === "selected" || isContinuationTrigger(trigger)) {
    const ids = new Set(executable.map((n) => n.id));
    const refusal = executable.map((n) => renderOwnRunRefusal(n.id, allNodes, edges, ids)).find(Boolean);
    if (refusal) { toast.error(refusal); return false; }
  }
  // Options wait on a UGC Creator this run would execute: the person picks
  // first, or the run would draw again over options already paid for. Read
  // over what the run executes, as the server's own check is; above the
  // skip-confirm shortcut like the refusals above, and before the question
  // below, so nobody answers it for a run that is then refused. Only that
  // creator's own re-draw passes.
  if (ugcRunWaitsForPick(runs, { redrawId: opts?.ugcRedrawId })) { toast.error(tx("run.ugcPickFirst")); return false; }
  // A run that re-executes an Edit Plan holding a review replaces it (TA2
  // item 3). Asked above the skip-confirm shortcut: "Run instead" confirmed a
  // discard, not the loss of these edits.
  {
    const losses = replanEditLosses(runs);
    if (losses.length > 0 && ctx.askConfirm) {
      const body = losses.map(replanLossBody).join(" ");
      if (!(await ctx.askConfirm({ title: tx("renderFinal.replanTitle"), body, confirmLabel: tx("renderFinal.replanConfirm") }))) return false;
      if (!alive()) return false;
    }
  }
  // A continuation (Continue from failed, Finish review) is ALWAYS asked,
  // whatever its figure, and names every node it runs with its price: a node
  // the run it continues did not complete runs, and is charged, again — one
  // the person has since run by hand with ▶ included. What that run completed
  // is listed as kept. The editor's own estimate of the set: the server's set
  // is the authority, and may be smaller (a newer continuation built on).
  // Asked even when the editor expects nothing to run: the server decides.
  if (isContinuationTrigger(trigger)) {
    const pricesUgc = hasCredits() && executable.length > 0 && ugcRunParts(executable, allNodes, edges) !== null;
    const priced = pricesUgc ? await runCreditsWithUgc(executable, allNodes, edges, getCachedCredits) : null;
    const isComponentMissing = !priced && hasCredits() && (await componentPricesIn(executable, allNodes, edges));
    const unchecked = isComponentMissing ? "component" : priced?.unchecked;
    if (!alive()) return false;
    const own = estimateRunCreditLines(executable, allNodes, edges, hasCredits() ? getCachedCredits : () => undefined);
    if (priced) opts?.onPriced?.(priced);
    const shares = priced?.nodeCredits;
    const detail = continuationConfirmDetail(
      shares ? own.map((l) => (shares.has(l.nodeId) ? { ...l, credits: shares.get(l.nodeId)! } : l)) : own,
      opts?.keptIds ?? [],
      allNodes,
      edges,
    );
    const estimatedCredits = hasCredits() ? sumRunCreditLines(detail.lines) : null;
    const notes = ugcPriceNotes(priced, unchecked);
    if (!ctx.confirmRun) {
      if (unchecked) toast.info(notes[0]!);
      return true;
    }
    return (await ctx.confirmRun({ trigger, nodeCount: runs.length, estimatedCredits, alwaysConfirm: true, ...detail, ...priceFields(unchecked, notes) })) && alive();
  }
  if (executable.length === 0) return true;
  // A run set holding UGC nodes is priced with the server's figure for its UGC
  // part, waiting for it 5 s at most, before anything else happens: whatever
  // the path, a price that could not be checked is asked about first.
  const pricesUgc = hasCredits() && ugcRunParts(executable, allNodes, edges) !== null;
  if ((skip || !ctx.confirmRun) && !pricesUgc) return true;
  // Render final / Update preview itemise the run per node (U1, decided
  // 2026-10-06): the total is the sum of the very lines the dialog shows. A
  // non-credit edition lists the same nodes with no numbers. A render set
  // holding UGC nodes gives each of them its share of the server's figure, so
  // the lines still add up to the one figure the run is priced at.
  if (renderId && (trigger === "render-final" || trigger === "update-preview")) {
    const priced = pricesUgc ? await runCreditsWithUgc(executable, allNodes, edges, getCachedCredits) : null;
    const isComponentMissing = !priced && hasCredits() && (await componentPricesIn(executable, allNodes, edges));
    const unchecked = isComponentMissing ? "component" : priced?.unchecked;
    if (!alive()) return false;
    const own = estimateRunCreditLines(executable, allNodes, edges, hasCredits() ? getCachedCredits : () => undefined);
    if (priced) opts?.onPriced?.(priced);
    const shares = priced?.nodeCredits;
    const lines = shares ? own.map((l) => (shares.has(l.nodeId) ? { ...l, credits: shares.get(l.nodeId)! } : l)) : own;
    const estimatedCredits = hasCredits() ? sumRunCreditLines(lines) : null;
    const notes = ugcPriceNotes(priced, unchecked);
    if (!unchecked) {
      if (skip || !ctx.confirmRun) return true;
      if (!alwaysConfirm && (estimatedCredits === null || estimatedCredits <= RUN_CONFIRM_CREDITS)) return true;
    } else if (!ctx.confirmRun) {
      toast.info(notes[0]!);
      return true;
    }
    const detail = renderConfirmDetail(renderId, trigger, executable, lines, allNodes, edges);
    return (await ctx.confirmRun({ trigger, nodeCount: runs.length, estimatedCredits, alwaysConfirm, ...detail, ...priceFields(unchecked, notes) })) && alive();
  }
  // The browser makes a node's own Run, the server every other: each is priced for the runs its engine makes.
  const engine = trigger === "single" ? "browser" : "server";
  const priced = hasCredits() ? await runCreditsWithUgc(executable, allNodes, edges, getCachedCredits, engine) : null;
  if (!alive()) return false;
  if (priced && pricesUgc) opts?.onPriced?.(priced);
  const estimatedCredits = priced?.credits ?? null;
  const notes = ugcPriceNotes(priced);
  if (priced?.unchecked) {
    // The price could not be checked: the run asks first, whatever its figure
    // and whichever path started it. Only where no dialog can show does a
    // toast say so instead.
    if (!ctx.confirmRun) {
      toast.info(notes[0]!);
      return true;
    }
  } else {
    if (skip || !ctx.confirmRun) return true;
    if (!alwaysConfirm && (estimatedCredits === null || estimatedCredits <= RUN_CONFIRM_CREDITS)) return true;
  }
  // "N nodes" counts what the run executes — the set less the stop rule's
  // closure, like the estimate above and the "N nodes to run" toast.
  // A macro group (Reframe) the run touches is shown as ONE summed row above the
  // total in every confirm (R8, decided 2026-10-12). The sum is a fold of the
  // very lines `estimateRunCredits` adds up, so it cannot disagree with the total.
  const groups = estimatedCredits !== null && executable.some((n) => macroGroupOf(n, allNodes))
    ? groupCreditSubtotals(estimateRunCreditLines(executable, allNodes, edges, getCachedCredits, engine), allNodes)
        .map((g) => ({ id: g.groupId, label: g.label, credits: g.credits }))
    : [];
  return (await ctx.confirmRun({ trigger, nodeCount: runs.length, estimatedCredits, alwaysConfirm, ...priceFields(priced?.unchecked, notes), ...(groups.length > 0 ? { groups } : {}) })) && alive();
}

/**
 * What a confirmation says under a run's figure: why the price is not the
 * server's checked one (first, the one a toast carries alone), that the clips
 * hold about twice their price while they render, and that unchanged clips are
 * reused at no cost.
 */
function ugcPriceNotes(priced: UgcRunPriced | null, unchecked: UgcRunPriced["unchecked"] = priced?.unchecked): string[] {
  return [
    ...(unchecked ? [tx(ugcPriceNoteKey(unchecked))] : []),
    ...(priced?.rendersClips ? [tx("ugc.price.holdNote")] : []),
    ...(priced?.mayReuseClips ? [tx("ugc.price.reuseNote")] : []),
  ];
}

/** The confirmation's price fields: its notes, and whether the price went unchecked. */
function priceFields(unchecked: UgcRunPriced["unchecked"], notes: readonly string[]): Pick<RunConfirmInfo, "priceNotes" | "priceUnchecked"> {
  return { ...(notes.length > 0 ? { priceNotes: notes } : {}), ...(unchecked ? { priceUnchecked: true } : {}) };
}

/**
 * Is this click still the live one: is the editor that started it still mounted, and still on the
 * workflow it was started on, never having left it? Taken at the click, before any wait. A teardown
 * leaves the context stale; a workflow switched in place (Back or Forward, a link, a copy, a child
 * opened) loads another workflow into the same editor, whose nodes may carry the very same ids, and
 * counts a switch (`ctx.workflowSwitches`), so a click taken before stays dead even back on the same
 * workflow. Asked after every wait before anything is touched: once it answers no, the click ends
 * there, quietly. `workflowId` is the workflow the click was started on, the one its run is for.
 */
export function clickLiveness(ctx: ExecutionContext): { readonly workflowId: string | null; readonly alive: () => boolean } {
  const workflowId = useWorkflowStore.getState().workflowId;
  const switches = ctx.workflowSwitches?.();
  return {
    workflowId,
    alive: () => !ctx.isWorkflowStale() && useWorkflowStore.getState().workflowId === workflowId && ctx.workflowSwitches?.() === switches,
  };
}

// ---------------------------------------------------------------------------
// handleRun
// ---------------------------------------------------------------------------

export async function handleRun(
  ctx: ExecutionContext,
  projectId: string | undefined,
  workflowId: string | null,
  save: (pid: string) => Promise<unknown>,
  setIsRunning: (v: boolean) => void,
  onExecutionStarted?: (id: string) => void,
  onExecutionEnded?: () => void,
  opts?: { skipConfirm?: boolean },
): Promise<void> {
  // A run already followed (a Telegram run, a Run still going): nothing to start,
  // and nothing may be reset or marked before the server would say the same.
  if (refuseWhileStreaming()) return;
  // Read-only returns silently for the cases that explain themselves — a
  // Studio workflow opens with its whole toolbar gone. When the store carries
  // a REASON it is because the person cannot be expected to work it out:
  // an outside collaborator with an editor grant sees a canvas they may change
  // and a Run that does nothing, and "nothing happened" is the worst possible
  // answer to give them.
  {
    const st = useWorkflowStore.getState();
    if (st.isReadOnly) {
      if (st.readOnlyReason) toast.error(st.readOnlyReason);
      return;
    }
    // Editable, and still not runnable. The state nobody can guess: the canvas
    // responds, saves land, and Run spends the workspace's credits — which
    // takes membership on top of edit. Returning silently here is the worst
    // possible answer, because everything else on the page works.
    if (st.runBlockedReason) {
      toast.error(st.runBlockedReason);
      return;
    }
  }

  // Is this click still the live one (`clickLiveness`)? Asked after every wait
  // before the run starts: once its editor is gone or on another workflow, the
  // click ends there, quietly, and touches nothing more.
  const { alive } = clickLiveness(ctx);
  // Confirm FIRST — before any mutation — so Cancel is a true no-op. Execute-All
  // always confirms (the accidental-press guard); also confirms when >100 cr.
  // The figure it confirmed is the one the balance check below compares.
  let confirmed: UgcRunPriced | null = null;
  {
    const st = useWorkflowStore.getState();
    const exec = liveExecutable(st.nodes);
    const onPriced = (priced: UgcRunPriced) => { confirmed = priced; };
    if (!(await confirmRunOrAbort(ctx, exec, st.nodes, st.edges, "all", true, opts?.skipConfirm, undefined, { onPriced, alive }))) return;
    // After the confirm (Cancel stays a true no-op), before any mutation: this
    // run executes on the server from the SAVED workflow, so a Video URL node
    // must hold its file by the time the pre-run save below writes it.
    if (!(await ensureVideoLinksBeforeRun(exec.map((n) => n.id), setIsRunning)) || !alive()) return;
  }
  // The canvas may have turned read-only while those were awaited.
  if (refuseWhileReadOnly()) return;

  rejectAllManualEdits();
  const { nodes } = collapseExpandedClones();
  warnUnderMinRows(nodes);
  clearConnectedListRows(nodes);

  if (!nodes.some(isExecutableNode)) {
    toast.error(tx("run.noExecutableNodes"));
    return;
  }
  // What this run executes: the stop rule's closure never runs, so it is never
  // flipped to pending, reset, or priced in the precheck.
  const executableNodes = previewRunnable(nodes.filter(isExecutableNode), nodes, useWorkflowStore.getState().edges);

  if (!workflowId) {
    toast.error(tx("run.saveBeforeRunning"));
    return;
  }

  // Capture dirtiness BEFORE any per-run state writes (the accumulation reset
  // and the optimistic pending flip both set isDirty). A clean editor can then
  // skip the pre-Run save round-trip entirely (see FIX 4 in
  // use-workflow-persistence).
  const wasDirty = useWorkflowStore.getState().isDirty;

  // Optimistic UI FIRST: flip every executable node to "pending" and show the
  // running state before the credit precheck. This is what makes Run feel
  // instant — the active border appears the instant the user clicks. It is
  // fully reversible (rolled back below if the precheck fails), unlike the
  // accumulation reset + save, which are deferred until AFTER the gate passes.
  const { markNodesStatus } = useWorkflowStore.getState();
  const executableIds = executableNodes.map((n) => n.id);
  markNodesStatus(executableIds, "pending");
  setIsRunning(true);

  // Credit check (cloud edition only), on the collapsed set this run executes.
  // A run with no UGC part is priced again there, as it always was.
  const covered = await checkRunBalance(ctx, { confirmed, executable: executableNodes, nodes, edges: useWorkflowStore.getState().edges });
  // An editor gone while the balance was read: the canvas is another editor's
  // now, so nothing is put back, reset, saved or run.
  if (!alive()) return;
  if (!covered) {
    // Roll back the optimistic flip; the insufficient-credits dialog is up.
    markNodesStatus(executableIds, undefined);
    setIsRunning(false);
    return;
  }

  // Credit gate passed — only NOW reset per-run state and persist (deferring
  // past the gate avoids touching node data when the run aborts for insufficient
  // credits). preserveHistory:true is LOAD-BEARING: it clears only stale
  // list/selector badges and KEEPS generatedResults, matching per-node Run and
  // run-from-here. Without it, Execute-All cleared generatedResults then saved
  // the empty state — an Execute-All→Stop (or any stop/failure before results
  // came back) left every node permanently empty, only the stale
  // generatedImageUrl surviving. (Regression guarded in run-handlers.test.ts.)
  resetNodeAccumulation(executableNodes, { preserveHistory: true });
  if (wasDirty && projectId) {
    await save(projectId);
  }

  toast.info(tx("run.executingWorkflow"), {
    description: tx("run.nodesToRun", { count: executableNodes.length }),
  });

  try {
    // One key per click of the Run button. Reused across any retries of
    // THIS click; a fresh key is generated next time the user clicks. The
    // backend's DB UNIQUE constraint on (user_id, idempotency_key) ensures
    // React StrictMode / network retry can't create a duplicate execution.
    const idempotencyKey = generateIdempotencyKey();
    const inputOverrides = await withRunLinkConfirmations(executableIds);
    const result = await withDedupRaceRetry(() => runWorkflow(workflowId, undefined, idempotencyKey, inputOverrides ? { inputOverrides } : undefined));
    onExecutionStarted?.(result.executionId);
    streamBackendExecution(result.executionId, ctx, setIsRunning, onExecutionEnded);
  } catch (err: unknown) {
    if (err instanceof WorkflowAlreadyRunningError) {
      toast.info(tx("run.alreadyRunning"));
      onExecutionStarted?.(err.executionId);
      void attachToRunningExecution(err.executionId, ctx, setIsRunning, onExecutionEnded, () => markNodesStatus(executableIds, undefined));
      return;
    }
    setIsRunning(false);
    markNodesStatus(executableIds, undefined);
    const failureText = err instanceof Error ? err.message : tx("run.unknownError");
    toast.error(tx("run.failedToStartWorkflow"), {
      description: failureText,
      // A start a deployment's wallet declined with a next step keeps its button.
      ...walletOfferToastOptions(err, failureText),
    });
  }
}

/**
 * The figure the balance check compares: the one the confirmation priced, unless
 * that price went unchecked and a server answer has landed since (the dialog
 * stayed open past the 5 s wait). That answer wins. Synchronous: never asks,
 * never waits. No freshness filter: it runs only for an unchecked figure, and
 * any answer in the cache then is at least as good as the one priced.
 */
function gateFigure(
  confirmed: UgcRunPriced | null,
  executable: WorkflowNode[],
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  engine: RunEngine | undefined,
): UgcRunPriced | null {
  if (!confirmed?.unchecked) return confirmed;
  const now = ugcRunFigureNow(executable, nodes, edges, getCachedCredits, engine);
  if (now.figure.estimate !== "server") return confirmed;
  return { ...confirmed, credits: now.figure.credits, hold: now.figure.hold };
}

/** What a run's balance check is asked about. */
export interface BalanceCheckRun {
  /** The figure the run's confirmation priced and handed on (`onPriced`, a run with a UGC part), or null. */
  readonly confirmed: UgcRunPriced | null;
  /** What the run executes, and the graph that is read on: its nodes and its wires, taken together (at the click). */
  readonly executable: WorkflowNode[];
  readonly nodes: WorkflowNode[];
  readonly edges: WorkflowEdge[];
  /** Who makes the run: "browser" for a node's own ▶, else the server. */
  readonly engine?: RunEngine;
}

/**
 * The balance check before a run starts (Nodaro Cloud): true to go on, false
 * when the run is refused, with the insufficient-credits dialog up. It writes
 * nothing to the canvas; a caller that marked anything puts it back.
 *
 * One check for every path. The toolbar Run asks it of every run, after its
 * optimistic flip. Run from here, Run up to here, Run selected, a node's ▶,
 * Render final and Update preview ask it only of a run with a UGC part (one
 * whose confirmation handed on its figure), after the confirmation and before
 * anything is marked or a linked video is fetched; every other run of theirs
 * starts unchecked, as it always did. It reads the graph it is handed — the
 * nodes and the wires taken at the click — never the canvas as it is by then.
 */
export async function checkRunBalance(ctx: ExecutionContext, run: BalanceCheckRun): Promise<boolean> {
  if (!hasCredits()) return true;
  try {
    const userId = getCachedUserId();
    if (!userId) return true;
    const balance = await queryClient.fetchQuery({
      queryKey: queryKeys.credits.balance(userId),
      queryFn: async () => {
        const result = await getUserCredits(userId);
        return (
          result.data ??
          (result as unknown as {
            total: number;
            tier: string;
            allowance?: CreditAllowance | null;
          })
        );
      },
      staleTime: 10_000,
    });
    // Track A (D12, ruling R-A) — what this user may actually spend, and
    // whether this client is entitled to refuse on it at all.
    //
    // On a deployment-payer instance `total` is their FROZEN signup grant:
    // nothing debits it and nothing tops it up, so it neither blocks nor
    // permits truthfully. The allowance is the number the server reports,
    // and it is ENFORCED only after the `billing.allowances` flip.
    //
    // Between those two the precheck STANDS DOWN (`gateApplies` false).
    // Falling back to `total` there was the earlier rule and it refused
    // runs the payer's pool would have paid for — a 4,000-credit run
    // against a frozen signup grant the payer cannot even top up. In that
    // window the server is the only lawful refuser: the pool now, the
    // RPC's allowance check after the flip.
    //
    // `null` is a REAL answer and is NOT "remaining 0": it means no
    // allowance applies to this caller — they ARE the payer (D13), or the
    // figure was UNAVAILABLE. Those two are indistinguishable in the body,
    // so on a payer instance BOTH stand down; reading null as "gate on
    // `total`" refused runs on the frozen grant the first time a read
    // blipped. On mainline the key never travels at all and `total` is the
    // wallet, which is what keeps mainline byte-identical.
    //
    // RAW credits on both sides. `creditUnits` is a render conversion;
    // putting a display unit on either side of this comparison is how a
    // relabelled instance turns into a money bug.
    const { figure: spendable, gateApplies } = spendableCredits(balance, deploymentPayerInstance());
    // Only where the check applies: where it stands down nothing compares it.
    if (!gateApplies) return true;
    // The figure checked is what the run can hold: its price, except that a
    // UGC video's clips hold more than theirs while they render (the app
    // runner checks the same). A run with a UGC part is checked against the
    // figure its confirmation priced — or the server's answer, when that
    // landed after the confirmation priced without it (gateFigure). A run
    // with no UGC part is priced here. One graph: the nodes and the wires the run was read on.
    const priced = gateFigure(run.confirmed, run.executable, run.nodes, run.edges, run.engine) ?? (await runCreditsWithUgc(run.executable, run.nodes, run.edges, getCachedCredits, run.engine));
    if (spendable >= priced.hold) return true;
    ctx.setInsufficientCreditsData({
      required: priced.hold,
      // The modal is fed the SAME number the gate used — a modal that
      // quotes a different balance than the one that refused the run is
      // how a user learns not to trust either.
      available: spendable,
      tier: balance.tier,
      // A hold above the price says why the run needs more than it was quoted at.
      ...(priced.hold > priced.credits ? { note: tx("ugc.price.holdRequired", { credits: creditUnits(priced.credits) }) } : {}),
    });
    ctx.setShowInsufficientCredits(true);
    return false;
  } catch {
    // Credit check failed -- proceed anyway (optimistic state stays)
    return true;
  }
}

// ---------------------------------------------------------------------------
// handleRunSingleNode
// ---------------------------------------------------------------------------

/**
 * The nodes whose ▶ is between its click and its pending flip, each with how that click ends:
 * true once the node flips to pending, false when it stops before (declined, refused, gone).
 * The entry is the click's own: only it removes it, so a click after a teardown (below) is never
 * released by an older one.
 */
const _singleRunStarting = new Map<string, Promise<boolean>>();

/**
 * Release every node's in-flight ▶ — the editor is going away, or leaving its workflow for another.
 * Its confirmations already answer "no" (useRunConfirm); this frees the nodes even from a click
 * that is still waiting on something else, so no node stays un-runnable until a reload.
 */
export function releaseSingleRunGuards(): void {
  _singleRunStarting.clear();
}

/**
 * Run one node. Resolves true once the node has flipped to pending (its run is under way), false
 * when it never got there: the person declined the confirmation, a check refused it, the node is
 * gone. A second ▶ of the same node while the first is still being priced or confirmed is the same
 * click, and answers how that click ended.
 */
export async function handleRunSingleNode(
  nodeId: string,
  ctx: ExecutionContext,
  projectId: string | undefined,
  save: (pid: string) => Promise<unknown>,
  setIsRunning: (v: boolean) => void,
  pollIntervalsRef: MutableRefObject<Set<ReturnType<typeof setInterval>>>,
  /**
   * `ugcRedraw`: UGC Creator's re-draw (Show new options) — the one run its waiting options let through.
   * `usecaseContinue`: a use-case node's Continue — THIS run continues the failed run it names. Handed
   * to the node's executor as an argument, never written on the node or the shared context: a click
   * that never starts (declined, refused) leaves nothing behind, and the next Run is a fresh run.
   */
  opts?: { skipConfirm?: boolean; ugcRedraw?: boolean; usecaseContinue?: { readonly mode: "from-failed"; readonly jobId: string } },
): Promise<boolean> {
  // A second ▶ while the first is still being priced or confirmed is the same
  // click: the node turns pending (and its ▶ the running pill) only once the
  // confirm is through, and the run's price can take seconds to arrive. Per
  // node, so another node's ▶ meanwhile still runs.
  const inFlight = _singleRunStarting.get(nodeId);
  if (inFlight) return inFlight;
  let settleClick!: (started: boolean) => void;
  const click = new Promise<boolean>((resolve) => { settleClick = resolve; });
  _singleRunStarting.set(nodeId, click);
  // Is this click still the live one? Its editor's teardown, or a switch to another workflow,
  // releases the click's hold on the node (`releaseSingleRunGuards`, after which a newer click may
  // hold it); the teardown leaves its context stale, the switch puts another workflow in the store
  // (`clickLiveness`). Asked after every wait before the flip: such a click ends there, quietly,
  // and never runs on a context nobody is watching, nor on the workflow switched to.
  const live = clickLiveness(ctx);
  const alive = () => _singleRunStarting.get(nodeId) === click && live.alive();
  let node: WorkflowNode | undefined;
  let wasDirty = false;
  let flipped = false;
  try {
    {
      const st = useWorkflowStore.getState();
      const asked = st.nodes.find((n) => n.id === nodeId);
      if (!asked) return false;

      if (!isExecutableNode(asked)) {
        toast.error(tx("run.nodeTypeCannotRunIndividually"));
        return false;
      }

      // Confirm before any mutation when this single run is estimated >100 cr.
      const ugcRedrawId = opts?.ugcRedraw ? nodeId : undefined;
      let confirmed = null as UgcRunPriced | null;
      const onPriced = (priced: UgcRunPriced) => { confirmed = priced; };
      if (!(await confirmRunOrAbort(ctx, [asked], st.nodes, st.edges, "single", false, opts?.skipConfirm, undefined, { ugcRedrawId, onPriced, alive }))) return false;
      // A run with a UGC part is checked against what it holds, by the toolbar
      // Run's own check, on the graph it was clicked on, before anything is
      // marked or fetched: a refusal resolves as not started and frees the
      // node's ▶. Any other run starts as it always did.
      if (confirmed && (!(await checkRunBalance(ctx, { confirmed, executable: [asked], nodes: st.nodes, edges: st.edges, engine: "browser" })) || !alive())) return false;
      // A linked video upstream that was never fetched is fetched now — the node
      // would otherwise be handed a web page instead of a video file.
      if (!(await ensureVideoLinksBeforeRun([nodeId], setIsRunning)) || !alive()) return false;
    }

    // The canvas may have turned read-only while those were awaited. This is
    // the one handler that would lose a paid result to it: its job is followed
    // and painted from the browser, and every write it makes would be a no-op.
    if (refuseWhileReadOnly()) return false;

    // Read the graph only NOW. The confirm, the download and the balance check
    // above can each take a while (the first two minutes); the canvas may have
    // been edited meanwhile, and running a snapshot taken before them would
    // execute a node as it no longer is.
    const { nodes } = useWorkflowStore.getState();
    node = nodes.find((n) => n.id === nodeId);
    if (!node) return false;

    // Capture dirtiness BEFORE the per-run resets / optimistic flip so a clean
    // editor skips the pre-Run save round-trip (see FIX 4).
    wasDirty = useWorkflowStore.getState().isDirty;

    clearConnectedListRows(nodes);
    resetNodeAccumulation([node], { preserveHistory: true });

    // Optimistic UI FIRST — flip this node to "pending" + show running before the
    // save round-trip so the active border appears the instant Run is clicked.
    useWorkflowStore.getState().markNodesStatus([nodeId], "pending");
    setIsRunning(true);
    flipped = true;
  } finally {
    // Released at the flip: from here the running pill stands in for it, and
    // its "Run instead" must reach this handler again. Only this click's own
    // entry (a teardown may have released it, and a newer click taken the node).
    if (_singleRunStarting.get(nodeId) === click) _singleRunStarting.delete(nodeId);
    settleClick(flipped);
  }
  if (!node) return false;

  // Per-node cancellation: register an AbortController so the node's Stop button
  // can abort the in-flight execution (streaming SSE today; anything honoring
  // ctx.signal). Registered BEFORE the pre-run save so a Stop during the save
  // window also takes effect. Threaded into ctx; cleared when this run settles.
  const abortController = new AbortController();
  ctx.signal = abortController.signal;
  registerNodeRunAbort(nodeId, abortController);

  if (wasDirty && projectId) {
    await save(projectId);
  }

  // Stop pressed during the save → don't start the run at all (the click itself did start it).
  if (abortController.signal.aborted) {
    clearNodeRunAbort(nodeId, abortController);
    setIsRunning(false);
    return true;
  }

  const { nodes: currentNodes, edges: currentEdges } = runGraph();
  // The plan pins every iteration to the ROW it reads and carries the handle
  // the driving list is wired to (see @nodaro/shared fan-out-rows).
  const expanded = planFanOut(
    getListFanOutForNode(node, currentNodes, currentEdges),
    node.type ?? "",
    // Planned on the node as it runs: a Provider wired into its Settings
    // input, also through a Teleport pair, makes a several-model image run one model.
    withWiredSettings(node, currentNodes, currentEdges).data as Record<string, unknown>,
  );

  // One key per click of Run-on-this-node. Reused by all retries inside
  // this execution (network-level retry, browser fetch retry); fan-out
  // iterations add a per-index suffix in iterationIdempotencyKey() so
  // each iteration is its own row. Mutates `ctx` deliberately — every
  // run* wrapper down the tree reads ctx.idempotencyKey.
  ctx.idempotencyKey = generateIdempotencyKey();

  // The site analytics counts this click's run once the server accepted it.
  const reportRun = watchNodeRunAcceptance(nodeId);

  // A Continue is one run of the node, the run it names: never fanned out (the
  // executor refuses it on a list-driven node, before anything is sent).
  const execution = opts?.usecaseContinue
    ? executeNode(node, ctx, undefined, undefined, undefined, undefined, undefined, { usecaseContinue: opts.usecaseContinue })
    : expanded
      ? executeNodeForList(node, expanded.items, ctx, expanded)
      : executeNode(node, ctx);
  reportRun(execution);

  execution
    .then(() => {
      // Cascade to downstream auto-execute nodes (combine-text, split-text, extract-field)
      cascadeAutoExecute(nodeId);
    })
    .catch((err: unknown) => {
      // 4b: an exclusive node on an unconnected install — surface the SAME
      // structured refusal the backend sent, with the connect CTA attached.
      if (err instanceof NodaroConnectionRequiredError) {
        toast.error(tx("run.connectNodaroToRun"), {
          description: err.message,
          action: { label: tx("run.connect"), onClick: () => { window.location.href = "/integrations"; } },
        });
      }
      // Error already surfaced via toast in executeNode. If the node never left
      // the optimistic "pending" flip — e.g. executeNode rejected on synchronous
      // input validation before writing any status — roll it back to "failed"
      // so it doesn't keep the animated running border forever. Leave any
      // terminal status executeNode already set untouched. A user-initiated
      // abort is NOT a failure: the Stop handler already set the terminal state.
      if (abortController.signal.aborted) return;
      const cur = useWorkflowStore
        .getState()
        .nodes.find((n) => n.id === nodeId);
      if (cur?.data?.executionStatus === "pending") {
        useWorkflowStore.getState().markNodesStatus([nodeId], "failed");
      }
      // What a deployment's wallet said when it declined the run is on the node already: every
      // single run tells it where it rejects (executeNode, node-wallet-refusal.ts).
    })
    .finally(() => {
      clearNodeRunAbort(nodeId, abortController);
      if (pollIntervalsRef.current.size === 0) {
        setIsRunning(false);
      }
    });
  return true;
}

// ---------------------------------------------------------------------------
// handleRunFromHere
// ---------------------------------------------------------------------------

let _runFromHereLock = false;

export async function handleRunFromHere(
  nodeId: string,
  ctx: ExecutionContext,
  projectId: string | undefined,
  save: (pid: string) => Promise<unknown>,
  setIsRunning: (v: boolean) => void,
  onExecutionStarted?: (id: string) => void,
  onExecutionEnded?: () => void,
): Promise<void> {
  if (_runFromHereLock) return;
  if (refuseWhileStreaming()) return;
  _runFromHereLock = true;
  // Is this click still the live one (`clickLiveness`)? Asked after every wait below.
  const live = clickLiveness(ctx);
  const alive = live.alive;

  try {
  // Confirm before any mutation when the downstream run is estimated >100 cr.
  // Read-only forward BFS on the live graph (mirrors the collapse-time BFS below).
  {
    const st = useWorkflowStore.getState();
    const exec = runFromHereExecutable(nodeId, st.nodes, st.edges);
    let confirmed = null as UgcRunPriced | null;
    const onPriced = (priced: UgcRunPriced) => { confirmed = priced; };
    if (!(await confirmRunOrAbort(ctx, exec, st.nodes, st.edges, "from-here", false, undefined, undefined, { onPriced, alive }))) return;
    // A run with a UGC part: the toolbar Run's balance check, on the graph it was clicked on,
    // before anything is marked or fetched.
    if (confirmed && (!(await checkRunBalance(ctx, { confirmed, executable: exec, nodes: st.nodes, edges: st.edges })) || !alive())) return;
    if (!(await ensureVideoLinksBeforeRun(exec.map((n) => n.id), setIsRunning)) || !alive()) return;
  }
  // The canvas may have turned read-only while those were awaited.
  if (refuseWhileReadOnly()) return;
  rejectAllManualEdits();
  const { nodes, edges } = collapseExpandedClones();
  const startNode = nodes.find((n) => n.id === nodeId);
  if (!startNode) return;

  clearConnectedListRows(nodes);

  // The workflow the click was started on.
  const workflowId = live.workflowId;
  if (!workflowId) {
    toast.error(tx("run.saveBeforeRunning"));
    return;
  }

  // BFS forward to collect all downstream node IDs
  const downstream = getDownstreamNodeIds(nodeId, edges);

  warnUnderMinRows(nodes.filter((n) => downstream.has(n.id)));

  const downstreamExecutable = nodes.filter(
    (n) => downstream.has(n.id) && isExecutableNode(n),
  );
  if (downstreamExecutable.length === 0) {
    toast.error(tx("run.noExecutableDownstream"));
    return;
  }
  // The stop rule's closure never runs: never reset, flipped or counted.
  const executableNodes = previewRunnable(downstreamExecutable, nodes, edges);

  await startSubsetRun({
    ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded,
    workflowId, ids: [...downstream], executableNodes, startedToast: tx("run.runningFromHere"),
  });
  } finally {
    _runFromHereLock = false;
  }
}

// ---------------------------------------------------------------------------
// handleRunUpToHere
// ---------------------------------------------------------------------------

/**
 * "Run up to here": the not-yet-run upstream nodes of `nodeId`, and never the
 * node itself — so a node that needs an upstream result (Speaker View's EDL,
 * Apply EDL's) can be fed without running it. It is the partial-run machinery
 * "Run from here" uses (`startSubsetRun`: one `runWorkflow` over a node-id
 * subset, the rest seeded from their saved output) over a different set
 * (`runUpToHereSet`), behind the run-confirm dialog under Run from here's own
 * spend-threshold rule: the run is priced, and asked about when it costs more
 * than RUN_CONFIRM_CREDITS, before anything is touched.
 */
export async function handleRunUpToHere(
  nodeId: string,
  ctx: ExecutionContext,
  projectId: string | undefined,
  save: (pid: string) => Promise<unknown>,
  setIsRunning: (v: boolean) => void,
  onExecutionStarted?: (id: string) => void,
  onExecutionEnded?: () => void,
): Promise<void> {
  if (_runFromHereLock) return;
  if (refuseWhileStreaming()) return;
  _runFromHereLock = true;
  // Is this click still the live one (`clickLiveness`)? Asked after every wait below.
  const live = clickLiveness(ctx);
  const alive = live.alive;

  try {
  // Confirm before any mutation, by the same spend-threshold rule as Run from
  // here (only above RUN_CONFIRM_CREDITS; decided 2026-10-08): the button
  // already quotes the price, so a cheap run goes straight through.
  {
    const st = useWorkflowStore.getState();
    const { executable } = runUpToHereSet(nodeId, st.nodes, st.edges);
    if (executable.length === 0) {
      toast.info(tx("run.nothingToRunUpstream"));
      return;
    }
    let confirmed = null as UgcRunPriced | null;
    const onPriced = (priced: UgcRunPriced) => { confirmed = priced; };
    if (!(await confirmRunOrAbort(ctx, executable, st.nodes, st.edges, "up-to-here", false, undefined, undefined, { onPriced, alive }))) return;
    // A run with a UGC part: the toolbar Run's balance check, on the graph it was clicked on,
    // before anything is marked or fetched.
    if (confirmed && (!(await checkRunBalance(ctx, { confirmed, executable, nodes: st.nodes, edges: st.edges })) || !alive())) return;
    if (!(await ensureVideoLinksBeforeRun(executable.map((n) => n.id), setIsRunning)) || !alive()) return;
  }
  // The canvas may have turned read-only while those were awaited.
  if (refuseWhileReadOnly()) return;
  rejectAllManualEdits();
  const { nodes, edges } = collapseExpandedClones();
  if (!nodes.some((n) => n.id === nodeId)) return;

  // The workflow the click was started on.
  const workflowId = live.workflowId;
  if (!workflowId) {
    toast.error(tx("run.saveBeforeRunning"));
    return;
  }

  // Read again on the collapsed graph: the confirm may have taken minutes.
  const { ids, executable } = runUpToHereSet(nodeId, nodes, edges);
  if (executable.length === 0) {
    toast.info(tx("run.nothingToRunUpstream"));
    return;
  }
  // Only the nodes that re-run lose their connected list rows: the node asked
  // about does not run, so nothing would refill what clearing took from it.
  clearConnectedListRows(nodes.filter((n) => ids.has(n.id)));
  warnUnderMinRows(nodes.filter((n) => ids.has(n.id)));
  // The stop rule's closure never runs: never reset, flipped or counted.
  const executableNodes = previewRunnable(executable, nodes, edges);

  await startSubsetRun({
    ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded,
    workflowId, ids: [...ids], executableNodes, startedToast: tx("run.runningUpToHere"),
  });
  } finally {
    _runFromHereLock = false;
  }
}

// ---------------------------------------------------------------------------
// startSubsetRun — the one partial-run executor
// ---------------------------------------------------------------------------

/**
 * Starts a server run over a node-id subset: reset what re-runs, flip it to
 * pending, save when dirty, `runWorkflow(ids)`, then follow the execution.
 * "Run from here", "Run up to here" and "Run selected" differ only in WHICH
 * nodes they send; this is everything after that choice, so a fix to a
 * partial run's start-up (the dirty-save, the already-running attach, the
 * failure rollback) lands in all three.
 */
async function startSubsetRun(o: {
  ctx: ExecutionContext;
  projectId: string | undefined;
  save: (pid: string) => Promise<unknown>;
  setIsRunning: (v: boolean) => void;
  onExecutionStarted?: (id: string) => void;
  onExecutionEnded?: () => void;
  workflowId: string;
  /** Every id sent to the server (executable or not). */
  ids: string[];
  /** The nodes that execute: reset, flipped to pending and counted. */
  executableNodes: WorkflowNode[];
  startedToast: string;
}): Promise<void> {
  const { ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded, workflowId, ids, executableNodes } = o;
  // Capture dirtiness BEFORE the per-run resets / optimistic flip so a clean
  // editor skips the pre-Run save round-trip (see FIX 4).
  const wasDirty = useWorkflowStore.getState().isDirty;

  // Only clear the scope that's actually re-running — out-of-subset nodes keep
  // their saved output so the backend orchestrator can still resolve inputs
  // from them via extractSavedNodeOutput.
  // preserveHistory keeps `generatedResults` so the new run prepends to the
  // existing list instead of replacing it (matches single-node Run behavior).
  resetNodeAccumulation(executableNodes, { preserveHistory: true });

  // Optimistic UI FIRST — batched pending flip + running state before the save
  // round-trip so the active border appears the instant Run is clicked.
  const { markNodesStatus } = useWorkflowStore.getState();
  const executableIds = executableNodes.map((n) => n.id);
  markNodesStatus(executableIds, "pending");
  setIsRunning(true);

  if (wasDirty && projectId) {
    await save(projectId);
  }

  toast.info(o.startedToast, {
    description: tx("run.nodesToRun", { count: executableNodes.length }),
  });

  try {
    const idempotencyKey = generateIdempotencyKey();
    const inputOverrides = await withRunLinkConfirmations(ids);
    const result = await withDedupRaceRetry(() => runWorkflow(workflowId, ids, idempotencyKey, inputOverrides ? { inputOverrides } : undefined));
    onExecutionStarted?.(result.executionId);
    streamBackendExecution(result.executionId, ctx, setIsRunning, onExecutionEnded);
  } catch (err: unknown) {
    if (err instanceof WorkflowAlreadyRunningError) {
      toast.info(tx("run.alreadyRunning"));
      onExecutionStarted?.(err.executionId);
      void attachToRunningExecution(err.executionId, ctx, setIsRunning, onExecutionEnded, () => markNodesStatus(executableIds, undefined));
      return;
    }
    setIsRunning(false);
    markNodesStatus(executableIds, undefined);
    const failureText = err instanceof Error ? err.message : tx("run.unknownError");
    toast.error(tx("run.failedToStartExecution"), {
      description: failureText,
      // A start a deployment's wallet declined with a next step keeps its button.
      ...walletOfferToastOptions(err, failureText),
    });
  }
}

// ---------------------------------------------------------------------------
// handleRunSelected
// ---------------------------------------------------------------------------

export async function handleRunSelected(
  ctx: ExecutionContext,
  projectId: string | undefined,
  save: (pid: string) => Promise<unknown>,
  setIsRunning: (v: boolean) => void,
  onExecutionStarted?: (id: string) => void,
  onExecutionEnded?: () => void,
): Promise<void> {
  if (refuseWhileStreaming()) return;
  // Is this click still the live one (`clickLiveness`)? Asked after every wait below.
  const live = clickLiveness(ctx);
  const alive = live.alive;
  // Confirm before any mutation when the selected run is estimated >100 cr.
  {
    const st = useWorkflowStore.getState();
    const exec = liveExecutable(st.nodes).filter((n) => n.selected);
    let confirmed = null as UgcRunPriced | null;
    const onPriced = (priced: UgcRunPriced) => { confirmed = priced; };
    if (!(await confirmRunOrAbort(ctx, exec, st.nodes, st.edges, "selected", false, undefined, undefined, { onPriced, alive }))) return;
    // A run with a UGC part: the toolbar Run's balance check, on the graph it was clicked on,
    // before anything is marked or fetched.
    if (confirmed && (!(await checkRunBalance(ctx, { confirmed, executable: exec, nodes: st.nodes, edges: st.edges })) || !alive())) return;
    if (!(await ensureVideoLinksBeforeRun(exec.map((n) => n.id), setIsRunning)) || !alive()) return;
  }
  // The canvas may have turned read-only while those were awaited.
  if (refuseWhileReadOnly()) return;
  rejectAllManualEdits();
  const { nodes } = collapseExpandedClones();
  const selectedNodes = nodes.filter((n) => n.selected);
  if (selectedNodes.length === 0) {
    toast.error(tx("run.noNodesSelected"));
    return;
  }

  // Clear stale upstream-driven rows across the whole graph — even selected-run
  // can drive downstream list nodes that weren't themselves in the selection.
  clearConnectedListRows(nodes);

  // The workflow the click was started on.
  const workflowId = live.workflowId;
  if (!workflowId) {
    toast.error(tx("run.saveBeforeRunning"));
    return;
  }

  const selectedExecutable = selectedNodes.filter(isExecutableNode);
  if (selectedExecutable.length === 0) {
    toast.error(tx("run.noExecutableInSelection"));
    return;
  }
  // The stop rule's closure never runs: never reset, flipped or counted.
  const executableNodes = previewRunnable(selectedExecutable, nodes, useWorkflowStore.getState().edges);
  warnUnderMinRows(selectedNodes);

  const selectedIds = selectedNodes.map((n) => n.id);

  // preserveHistory:true (in the shared start) — Run-Selected accumulates new
  // takes and never wipes generatedResults (same fix as Execute-All above;
  // clears only stale badges).
  await startSubsetRun({
    ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded,
    workflowId, ids: selectedIds, executableNodes, startedToast: tx("run.runningSelected"),
  });
}

// ---------------------------------------------------------------------------
// Restore polling for jobs still running on the backend after page refresh
// ---------------------------------------------------------------------------

export function restorePollingForRunningJobs(
  runningJobs: ReadonlyArray<{
    nodeId: string;
    jobId: string;
    nodeType: string;
  }>,
  ctx: ExecutionContext,
  setIsRunning: (v: boolean) => void,
): void {
  if (runningJobs.length === 0) return;

  setIsRunning(true);

  const { updateNodeData } = useWorkflowStore.getState();

  for (const { nodeId, jobId, nodeType } of runningJobs) {
    let pollFailures = 0;
    const poll = ctx.trackInterval(
      setInterval(async () => {
        if (ctx.isWorkflowStale()) {
          ctx.untrackInterval(poll);
          return;
        }

        const node = useWorkflowStore
          .getState()
          .nodes.find((n) => n.id === nodeId);
        if (!node) {
          ctx.untrackInterval(poll);
          return;
        }

        // Run was discarded or replaced while we were away (page reload): the
        // node's currentJobId no longer points at the job we'd be restoring.
        // Detach — the job still finishes into My Library, but we must not
        // reattach it to the canvas.
        if (shouldAbandonNode(nodeId, jobId)) {
          ctx.untrackInterval(poll);
          return;
        }

        try {
          const job = await getJobStatusLeanForNode(jobId, nodeId);
          pollFailures = 0;

          if (job.progress != null && job.progress > 0) {
            updateNodeData(nodeId, { currentJobProgress: job.progress });
          }

          // Re-check after the await: a discard/replace may have landed while
          // the status request was in flight. Never write a terminal
          // result/error for a job the node no longer points at.
          if (
            (job.status === "completed" ||
              job.status === "failed" ||
              job.status === "cancelled") &&
            shouldAbandonNode(nodeId, jobId)
          ) {
            ctx.untrackInterval(poll);
            return;
          }

          if (job.status === "completed") {
            ctx.untrackInterval(poll);
            applyRestoredJobCompletion(nodeId, nodeType, job, jobId);
          } else if (job.status === "failed") {
            ctx.untrackInterval(poll);
            const errMsg = job.error_message ?? tx("run.unknownError");
            // A step a deployment's wallet declined saying why: the node and the toast say it while the
            // session lasts (`walletRefusal`, never saved); the toast offers the wallet's step.
            const walletRefusal = walletRefusalOfJobHint(job.error_hint);
            updateNodeData(nodeId, {
              // A scrape card reads its state off `lastRunOutcome`, not the
              // transient status — without the run-state patch a restored
              // failure is a toast and then a card still showing the last success.
              ...(isScrapeNodeType(nodeType)
                ? applyWebScrapeFailure(errMsg)
                : { executionStatus: "failed", errorMessage: errMsg }),
              // The job's own words about this failure, absent ones included.
              errorDetail: job.error_detail ?? undefined,
              currentJobId: undefined,
              currentJobProgress: undefined,
              jobAwaitingReview: undefined,
              ...(walletRefusal ? { walletRefusal } : {}),
            });
            toast.error(tx("run.jobFailed"), { description: errMsg, ...walletOfferToastOptions({ errorHint: job.error_hint }, errMsg) });
          } else if (job.status === "cancelled") {
            ctx.untrackInterval(poll);
            updateNodeData(nodeId, {
              executionStatus: "idle",
              currentJobId: undefined,
              currentJobProgress: undefined,
              jobAwaitingReview: undefined,
            });
          }
        } catch (err) {
          pollFailures++;
          if (shouldStopPolling(err, pollFailures, { nodeId, jobId })) {
            ctx.untrackInterval(poll);
            if (shouldAbandonNode(nodeId, jobId)) {
              // Run discarded/replaced — don't write result/failure to canvas.
              return;
            }
            // Final verification before marking as failed
            try {
              const finalJob = await getJobStatusLean(jobId);
              // Re-check after the await: a discard/replace may have landed
              // while this final status request was in flight. Never reattach a
              // terminal result for a job the node no longer points at.
              if (shouldAbandonNode(nodeId, jobId)) {
                return;
              }
              if (finalJob.status === "completed") {
                applyRestoredJobCompletion(nodeId, nodeType, finalJob, jobId);
                return;
              }
              if (finalJob.status === "failed") {
                const walletRefusal = walletRefusalOfJobHint(finalJob.error_hint);
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: finalJob.error_message ?? "Unknown error",
                  errorDetail: finalJob.error_detail ?? undefined,
                  currentJobId: undefined,
                  currentJobProgress: undefined,
                  jobAwaitingReview: undefined,
                  // What a deployment's wallet said, while the session lasts (never saved).
                  ...(walletRefusal ? { walletRefusal } : {}),
                });
                return;
              }
            } catch { /* final check also failed */ }
            updateNodeData(nodeId, {
              executionStatus: "failed",
              errorMessage: jobGoneMessage(),
              // No job answered: this failure has no provider words.
              errorDetail: undefined,
              currentJobId: undefined,
              currentJobProgress: undefined,
              jobAwaitingReview: undefined,
              jobConnectionLost: undefined,
            });
          }
        }
      }, 3000),
    );
  }
}

/** Exported for tests: the poll restored after a reload lands a finished job through here. */
export function applyRestoredJobCompletion(
  nodeId: string,
  nodeType: string,
  job: {
    output_data?: {
      imageUrl?: string;
      videoUrl?: string;
      audioUrl?: string;
      script?: unknown;
      [key: string]: unknown;
    };
    /** When the server finished the job (the lean status read's `completed_at`). */
    completed_at?: string | null;
  },
  jobId: string,
): void {
  const { updateNodeData } = useWorkflowStore.getState();

  // JSON results — Edit Plan, Transcribe, Silence Detect, Audio Sync, Video
  // Analysis / Audit: no media URL, so the generic path below would complete
  // the node EMPTY plus a blank-url generatedResults entry (reported 2026-08-03
  // for the analysis pair: run billed + completed while the poll was dead; node
  // showed nothing). The mapping every lane shares (lib/json-run-result.ts):
  // Edit Plan's plan is unwrapped from the top of output_data (clips → bare
  // Edl[], which fans out), Video Audit restores its fix-and-disclose report,
  // Transcribe its text and a take carrying the transcript.
  if (isJsonRunResultType(nodeType)) {
    const nodeData = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined;
    updateNodeData(nodeId, {
      executionStatus: "completed",
      ...(jsonRunResultPatch(nodeType, jobRunOutput(nodeType, job.output_data), { data: nodeData, jobId, timestamp: new Date().toISOString() }) ?? {}),
      currentJobId: undefined,
      currentJobProgress: undefined,
      jobAwaitingReview: undefined,
    });
    toast.success(tx("run.backgroundJobCompleted"));
    return;
  }

  // Scrapers: same JSON-result gap, and the likeliest node to hit it — a scrape
  // runs for minutes, so a reload mid-run is ordinary. The patch is the live
  // run's own (scrapeResultPatch), so a restored result is indistinguishable
  // from one that arrived with the tab open.
  if (isScrapeNodeType(nodeType)) {
    const nodeData = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined;
    updateNodeData(nodeId, {
      ...scrapeResultPatch(nodeType, scrapeJobResult(nodeType, job.output_data), jobId, nodeData),
      currentJobId: undefined,
      currentJobProgress: undefined,
      jobAwaitingReview: undefined,
    });
    toast.success(tx("run.backgroundJobCompleted"));
    return;
  }

  // Content Recipe / Content Ideas: a recipe object or the ideas, never a
  // media URL — the live run's own mapping (lib/content-run-output.ts).
  if (isContentNodeType(nodeType)) {
    updateNodeData(nodeId, {
      ...(contentRunResultPatch(nodeType, job.output_data) ?? { executionStatus: "completed" }),
      currentJobId: undefined,
      currentJobProgress: undefined,
      jobAwaitingReview: undefined,
    });
    toast.success(tx("run.backgroundJobCompleted"));
    return;
  }

  // camera-switch: the { edl, transcript } pair, the same shape the live run writes.
  if (nodeType === "camera-switch") {
    const out = (job.output_data ?? {}) as { json?: unknown; transcript?: unknown };
    updateNodeData(nodeId, {
      executionStatus: "completed",
      ...(out.json !== undefined && out.json !== null && typeof out.json === "object" ? { generatedJson: { edl: out.json, transcript: out.transcript } } : {}),
      currentJobId: undefined,
      currentJobProgress: undefined,
      jobAwaitingReview: undefined,
    });
    toast.success(tx("run.backgroundJobCompleted"));
    return;
  }

  // A use-case node whose result is text (Chapters): its show notes and list,
  // no URL — the mapping every lane shares (lib/use-case-run-result.ts).
  if (usecaseResultIsText(nodeType)) {
    const nodeData = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined;
    updateNodeData(nodeId, { ...(usecaseTextRunPatch(nodeType, job.output_data, nodeData, jobId) ?? { executionStatus: "completed" }), currentJobId: undefined, currentJobProgress: undefined, jobAwaitingReview: undefined });
    toast.success(tx("run.backgroundJobCompleted"));
    return;
  }

  // UGC Script / UGC Clip: the canvas run's own landing (lib/ugc-run-patch.ts),
  // stamped with the job — and only over an older result: never one from a
  // newer job or run, never a UGC Clip's fanned-out batch. A job that holds
  // nothing the node hands on fails the node, as the canvas run and the server do.
  if (UGC_JOB_RESULT_TYPES.has(nodeType)) {
    const nodeData = (useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data ?? {}) as Record<string, unknown>;
    // The job's own end, on the server's clock — the clock every stamp it is compared with was read on.
    const endedAt = typeof job.completed_at === "string" && job.completed_at !== "" ? job.completed_at : serverNowIso();
    const patch = ugcJobResultPatch(nodeType, job.output_data, { id: jobId, endedAt }, { priorResults: nodeData.generatedResults });
    const settled = { currentJobId: undefined, currentJobProgress: undefined, jobAwaitingReview: undefined };
    if (!patch) {
      const errMsg = ugcJobNoOutputMessage(jobId);
      // A finished job that holds nothing: the provider said nothing about it.
      updateNodeData(nodeId, { executionStatus: "failed", errorMessage: errMsg, errorDetail: undefined, ...settled });
      toast.error(tx("run.jobFailed"), { description: errMsg });
      return;
    }
    // The node points at this job (the restore's guard): what it holds predates the run.
    if (!ugcJobMayLand(nodeData, { id: jobId, endedAt }, { inFlight: true })) {
      // The node shows this job, or a newer result: it keeps it, and its run is over.
      updateNodeData(nodeId, { executionStatus: "completed", ...settled });
      return;
    }
    updateNodeData(nodeId, { ...patch, errorMessage: undefined, ...settled });
    toast.success(tx("run.backgroundJobCompleted"));
    return;
  }

  const node = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
  const existingResults = ((node?.data as Record<string, unknown> | undefined)
    ?.generatedResults ?? []) as GeneratedResult[];

  // A UGC video's join, overlay or captions (its finish nodes, by their place in the chain) follow
  // UGC Clip's rule: only over an older video, by the stamp every lane writes, and stamped with the
  // job on the server's clock (lib/ugc-run-patch.ts).
  const ugcFinishEnd = isUgcFinishNode(nodeId, nodeType, useWorkflowStore.getState())
    ? (typeof job.completed_at === "string" && job.completed_at !== "" ? job.completed_at : serverNowIso())
    : undefined;
  if (ugcFinishEnd !== undefined && !ugcJobMayLand((node?.data ?? {}) as Record<string, unknown>, { id: jobId, endedAt: ugcFinishEnd }, { inFlight: true })) {
    // The node shows this job, or a newer video: it keeps it, and its run is over.
    updateNodeData(nodeId, { executionStatus: "completed", currentJobId: undefined, currentJobProgress: undefined, jobAwaitingReview: undefined });
    return;
  }

  const outputUrl =
    job.output_data?.imageUrl ??
    job.output_data?.videoUrl ??
    job.output_data?.audioUrl;
  // Video Overlay: the worker's warnings / canvas / length, on the node and the
  // result — the same mapping the live run writes (lib/video-overlay-run-output).
  const overlayRun = nodeType === "video-overlay" ? videoOverlayRunOutputFields(job.output_data) : undefined;
  // A node unit's side outputs (a list, JSON beside the take): on the node and the take, as the canvas run lands them.
  const sideRun = unitSideJobFields(nodeType, job.output_data);
  const newResult: GeneratedResult = {
    url: (outputUrl as string) ?? "",
    timestamp: new Date().toISOString(),
    jobId,
    ...runResultIdentity(nodeType, job.output_data),
    ...(overlayRun ?? {}),
    ...(sideRun ?? {}),
    // Apply EDL: the take keeps the Transcript its render was cut with.
    ...applyEdlTakeTranscriptField(nodeType, job.output_data, outputUrl),
  };

  const updates: Record<string, unknown> = {
    executionStatus: "completed",
    // A list-result run (Trailer): every delivery, as the live run lands them.
    generatedResults: usecaseRestoredResults(nodeType, job.output_data, jobId, existingResults, newResult.timestamp) ?? [newResult, ...existingResults],
    activeResultIndex: 0,
    currentJobId: undefined,
    currentJobProgress: undefined,
    // An approve goes pending_review -> completed with no intervening tick, so
    // the terminal write is the only place the hold flag can be cleared.
    jobAwaitingReview: undefined,
    ...(overlayRun ?? {}),
    ...(sideRun ?? {}),
    // A single run ends a node unit's batch (its take pip's list and what rides with it): on the node only.
    ...unitBatchClearFields(nodeType, job.output_data),
  };

  if (job.output_data?.imageUrl) {
    if (["character", "face", "object", "location"].includes(nodeType)) {
      updates.sourceImageUrl = job.output_data.imageUrl;
    } else {
      updates.generatedImageUrl = job.output_data.imageUrl;
    }
  } else if (job.output_data?.videoUrl) {
    updates.generatedVideoUrl = job.output_data.videoUrl;
  } else if (job.output_data?.audioUrl) {
    updates.generatedAudioUrl = job.output_data.audioUrl;
  } else if (job.output_data?.script) {
    updates.generatedScript = job.output_data.script;
  }
  // Apply EDL holds ONE cut: clear the medium this run did not render, and make
  // its Transcript output this render's — cleared when it was cut with none
  // (lib/apply-edl-cut.ts).
  Object.assign(updates, applyEdlRunCutFields(nodeType, job.output_data, useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined, jobId));

  // CONTENT-POLICY DISCLOSURE passthrough (Task A4 follow-up, 2026-08-03) —
  // GVP-only; this function restores a job that finished while the tab was
  // away (poll resumed via restorePollingForRunningJobs), the same long-run
  // scenario reconcile-completed-jobs.ts documents. `job.output_data` carries
  // an index signature (see the param type above), so this reads straight off it.
  if (nodeType === "generate-video-pro") {
    const rewrites = job.output_data?.contentPolicyRewrites;
    if (Array.isArray(rewrites) && rewrites.length > 0) updates.contentPolicyRewrites = rewrites;
  }
  if (ugcFinishEnd !== undefined) Object.assign(updates, resultsRunMark(jobId, ugcFinishEnd));

  updateNodeData(nodeId, updates);
  toast.success(tx("run.backgroundJobCompleted"));
}

// ---------------------------------------------------------------------------
// Stream backend execution updates via SSE with parallel polling safety net.
// SSE provides near-real-time updates, but reverse proxies (Caddy, Vite)
// can buffer text/event-stream responses. Polling ensures the UI always
// updates even when SSE is silently buffered.
// ---------------------------------------------------------------------------

export function streamBackendExecution(
  executionId: string,
  ctx: ExecutionContext,
  setIsRunning: (v: boolean) => void,
  // Told which run ended, so a stream handed off to a newer run cannot clear
  // that newer run's state.
  onExecutionEnded?: (executionId: string) => void,
  // `isRestore` = reconnecting to an execution `listWorkflowExecutions` just
  // reported active (page reload), NOT a fresh user-initiated run. A 404 on
  // restore is almost always a read-after-write/replica race that resolves on
  // retry, so we tolerate a few more misses and give up QUIETLY (no scary
  // toast) instead of the fast 2-strike fail used for fresh runs.
  // `triggered` = a run a Telegram message started (triggered-run-paint.ts):
  // only `paintable` states reach the canvas, and `settle` runs once it is over.
  opts: { readonly isRestore?: boolean; readonly beginTriggered?: () => TriggeredRunPaint } = {},
): void {
  // One stream per run: asked again for the run already streamed (the "already
  // running" answer to a Run pressed while a Telegram run goes), keep the
  // first — it carries that run's paint rules. A different run takes the slot
  // only after the old stream ended (its own settle and end ran first).
  if (isStreaming(executionId, setIsRunning)) return;
  // Another editor's stream (this one remounted): let it go silently, its
  // callbacks belong to a page that is gone. This editor's own: end it.
  if (activeWorkflowStreamOwner !== null && activeWorkflowStreamOwner !== setIsRunning) detachActiveWorkflowStream();
  else teardownActiveWorkflowStream();
  // Built only now: the old stream's settle above must not undo this run's marks.
  const triggered = opts.beginTriggered?.();
  setIsRunning(true);
  const abortController = new AbortController();
  let finished = false;
  let abandoned = false;

  // UGC Creator's credits stop opens the buy-credits dialog once per run, with
  // the refusing route's numbers (the one mid-run refusal that opens it).
  const promptedCreditStops = new Set<string>();
  // The run's node states as last heard (a failed event's text is told with them: run-ended-toast.ts).
  let lastStates: Record<string, NodeExecutionState> | undefined;
  const applyStates = (s: Record<string, NodeExecutionState>) => {
    if (abandoned || finished) return; // a discarded or ended stream stops painting the canvas
    lastStates = { ...lastStates, ...s };
    const painted = triggered ? triggered.paintable(s) : s;
    // Every node that ends in this run is stamped with its id, so a reopen
    // never paints the same run again over what changed since.
    syncNodeStatesToStore(painted, { runId: executionId });
    const stop = ugcCreditStopOf(painted);
    if (stop && !promptedCreditStops.has(stop.nodeId)) {
      promptedCreditStops.add(stop.nodeId);
      promptUgcCredits(ctx, stop);
    }
  };
  // Whole-workflow discard reverts only IN-FLIGHT / QUEUED nodes to idle (clears the
  // node's currentJobId so the per-node poll guard bails); earlier-completed nodes
  // from this run keep their results (design: no pre-run snapshot to restore).
  //
  // Also the settle step for a run that ends FAILED / CANCELLED / TIMED OUT: when
  // the orchestrator aborts on a bad node it never reaches the rest of the graph,
  // so every node downstream of the abort keeps the optimistic "pending" flip
  // handleRun applied and shows the animated running border forever — the run is
  // long over and the canvas still says it's working. Call this AFTER the final
  // nodeStates are applied so genuinely-completed and genuinely-failed nodes have
  // already taken their terminal status and only true orphans are left to reset.
  const revertActiveNodesToIdle = () => {
    const { nodes, updateNodeData } = useWorkflowStore.getState();
    for (const node of nodes) {
      const st = (node.data as Record<string, unknown>).executionStatus;
      if (st === "running" || st === "pending") {
        updateNodeData(node.id, { executionStatus: "idle", currentJobId: undefined, currentJobProgress: undefined });
      }
    }
  };
  const onDiscarded = () => {
    if (finished) return;
    abandoned = true;
    revertActiveNodesToIdle();
    cleanup();
    toast.info(tx("run.runDiscarded"));
  };

  // Track the abort controller so it gets cleaned up on workflow switch
  const staleCheck = ctx.trackInterval(
    setInterval(() => {
      if (ctx.isWorkflowStale()) {
        abortController.abort();
        cleanup();
      }
    }, 5000),
  );

  // --- SSE path (best-effort real-time updates) ---
  streamWorkflowExecution(
    executionId,
    {
      onNodeStatesChanged: (nodeStates, _meta) => {
        applyStates(nodeStates);
      },
      onCompleted: async () => {
        if (finished) return;
        // Defensive final fetch: SSE's in-memory nodeStates can lag behind the
        // DB snapshot (race between the last node:updated event and the
        // execution:completed event) and leave the UI stuck showing "running"
        // on the last node. Pull the canonical state from the DB and re-sync
        // before cleaning up so the user doesn't have to refresh.
        // The stream's last event says "done" but not always how: a stream that
        // joined a run already over (a reload, a followed Telegram run) hears a
        // bare end. The fetched row says which end it was.
        let status = "completed";
        let errorMessage: string | undefined;
        let finalStates: Record<string, NodeExecutionState> | undefined;
        try {
          const exec = await getWorkflowExecution(executionId);
          if (finished) return;
          if (exec.status === "discarded") { onDiscarded(); return; }
          status = exec.status;
          errorMessage = exec.errorMessage;
          finalStates = (exec.nodeStates ?? {}) as Record<string, NodeExecutionState>;
          applyStates(finalStates);
        } catch {
          // Non-critical — SSE already applied what it had.
        }
        if (finished) return;
        if (status === "failed" || status === "cancelled" || status === "timed_out") revertActiveNodesToIdle();
        cleanup();
        if (status === "failed") toastBackendRunFailed(executionId, errorMessage, ctx.continueFailedRun, finalStates ?? lastStates);
        else if (status === "cancelled") toast.info(tx("run.backendCancelled"));
        else if (status === "timed_out") toast.error(tx("run.backendTimedOut"));
        else toastBackendRunCompleted(finalStates);
      },
      onFailed: (data) => {
        if (finished) return;
        // streamWorkflowExecution already delivered this event's final
        // nodeStates through onNodeStatesChanged, so completed/failed nodes
        // hold their terminal status by now and only never-reached nodes are
        // still "pending" — settle those instead of leaving them spinning.
        revertActiveNodesToIdle();
        cleanup();
        toastBackendRunFailed(executionId, data.errorMessage as string | undefined, ctx.continueFailedRun, lastStates);
      },
      onCancelled: () => {
        if (finished) return;
        revertActiveNodesToIdle();
        cleanup();
        toast.info(tx("run.backendCancelled"));
      },
      onDiscarded,
    },
    abortController.signal,
  ).catch((err) => {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (isNotFound(err)) {
      // 404 on /stream: on a fresh run the row is gone for good; on RESTORE it's
      // usually a list→connect read-after-write race — the poll safety-net below
      // retries and reconnects, so don't alarm.
      if (opts.isRestore) {
        console.debug("[restore] SSE stream 404 — poll safety-net will retry");
      } else {
        console.warn("[SSE] Execution stream not found (404) — execution no longer exists");
      }
      return;
    }
    console.warn("[SSE] Streaming connection lost, polling still active:", err);
  });

  // --- Polling safety net (runs in parallel with SSE) ---
  let pollFailures = 0;
  let notFoundFailures = 0;
  const pollOnce = async () => {
    if (finished || ctx.isWorkflowStale()) return;

    try {
      const exec = await getWorkflowExecution(executionId);
      pollFailures = 0;
      notFoundFailures = 0;

      if (exec.status === "discarded") { onDiscarded(); return; }

      const nodeStates = (exec.nodeStates ?? {}) as Record<
        string,
        NodeExecutionState
      >;
      applyStates(nodeStates);

      if (
        exec.status === "completed" ||
        exec.status === "failed" ||
        exec.status === "cancelled" ||
        exec.status === "timed_out"
      ) {
        if (finished) return;
        // Same settle as the SSE onFailed/onCancelled path — whichever of the
        // two wins the race must leave the canvas in the same state. applyStates
        // above already wrote every terminal node status from this snapshot.
        if (exec.status !== "completed") revertActiveNodesToIdle();
        cleanup();
        if (exec.status === "completed") {
          toastBackendRunCompleted(nodeStates);
        } else if (exec.status === "failed") {
          toastBackendRunFailed(executionId, exec.errorMessage, ctx.continueFailedRun, nodeStates);
        } else if (exec.status === "cancelled") {
          toast.info(tx("run.backendCancelled"));
        } else {
          toast.error(tx("run.backendTimedOut"));
        }
        return;
      }
    } catch (err) {
      // A 404 means the execution row isn't visible. Don't burn the full
      // MAX_CONSECUTIVE_POLL_FAILURES budget (~60s of 404s — the "404 storm").
      // Fresh run: a 404 means "never persisted" → give up fast (2 strikes).
      // RESTORE (page reload): listWorkflowExecutions JUST reported this row
      // active, so a 404 is a read-after-write/replica race that resolves on
      // retry — tolerate a few more, then give up QUIETLY (the canvas already
      // shows the list snapshot; a scary toast on reload is wrong).
      if (isNotFound(err)) {
        notFoundFailures++;
        const limit = opts.isRestore ? 5 : 2;
        if (notFoundFailures >= limit && !finished) {
          cleanup();
          if (opts.isRestore) {
            console.debug("[restore] execution no longer active — keeping last-known canvas state");
          } else {
            toast.error(tx("run.backendNoLongerExists"));
          }
          return;
        }
        return;
      }
      pollFailures++;
      // Not being able to reach the server says nothing about the run: keep
      // polling, and say so once. Only an execution the server refuses to show
      // (403/410 — 404 is handled above) ends the watch.
      if (connectionJustLost(pollFailures) && !finished) {
        toast.warning(tx("run.lostConnection"));
      }
      if (shouldStopPolling(err, pollFailures) && !finished) {
        // Final verification before giving up
        try {
          const finalExec = await getWorkflowExecution(executionId);
          if (finalExec.status === "discarded") { onDiscarded(); return; }
          const finalStates = (finalExec.nodeStates ?? {}) as Record<string, NodeExecutionState>;
          applyStates(finalStates);
          if (finalExec.status === "completed") {
            cleanup();
            toastBackendRunCompleted(finalStates);
            return;
          }
          if (finalExec.status === "failed") {
            revertActiveNodesToIdle();
            cleanup();
            toastBackendRunFailed(executionId, finalExec.errorMessage, ctx.continueFailedRun, finalStates);
            return;
          }
          if (finalExec.status === "cancelled") {
            revertActiveNodesToIdle();
            cleanup();
            toast.info(tx("run.backendCancelled"));
            return;
          }
        } catch { /* final check also failed */ }
        cleanup();
        toast.error(tx("run.backendNoLongerExists"));
        return;
      }
    }
  };

  // First poll after 1s, then every 3s
  const pollTimeout1 = setTimeout(() => {
    if (finished) return;
    pollOnce();
  }, 1000);
  const pollInterval = ctx.trackInterval(
    setInterval(() => {
      if (!finished) pollOnce();
    }, 3000),
  );

  // Register this stream as THE active whole-workflow stream so a subsequent
  // Discard / Run-instead can tear it down (abort SSE + set finished) before the
  // new run starts. Only now, with every timer it owns created: a setup that
  // threw halfway must not leave the slot claimed by a stream that cannot be
  // stopped (a Run would then refuse forever), and `cleanup` / `detach` read
  // those timers. Nothing above can hand the slot to anyone in between: every
  // callback that ends the stream runs later, asynchronously.
  activeWorkflowStreamCleanup = cleanup;
  activeWorkflowStreamId = executionId;
  activeWorkflowStreamOwner = setIsRunning;
  activeWorkflowStreamDetach = detach;

  function cleanup() {
    if (finished) return;
    finished = true;
    abortController.abort();
    clearTimeout(pollTimeout1);
    ctx.untrackInterval(staleCheck);
    ctx.untrackInterval(pollInterval);
    // Only release the shared slot if THIS stream still owns it — a newer stream
    // may have already replaced it (Run-instead starts the new stream after this
    // one's teardown), and we must not clear the newer stream's registration.
    if (activeWorkflowStreamCleanup === cleanup) releaseActiveWorkflowStream();
    triggered?.settle();
    onExecutionEnded?.(executionId);
  }

  function detach() {
    if (finished) return;
    finished = true;
    abortController.abort();
    clearTimeout(pollTimeout1);
    ctx.untrackInterval(staleCheck);
    ctx.untrackInterval(pollInterval);
    if (activeWorkflowStreamCleanup === cleanup) releaseActiveWorkflowStream();
  }
}

/** Is the editor's whole-workflow stream following this run right now (for this editor, when it says which)? */
export function isStreaming(executionId: string, owner?: (v: boolean) => void): boolean {
  if (activeWorkflowStreamCleanup === null || activeWorkflowStreamId !== executionId) return false;
  return owner === undefined || activeWorkflowStreamOwner === owner;
}

/**
 * The server answered a Run with "already running" and named the run. A run
 * the editor did not start (a Telegram message, an MCP client, the API, a
 * schedule, a webhook) belongs to the workflow's owner, so this is what a Run
 * pressed while one goes gets. Already streaming it: keep that stream and
 * take back this click's optimistic marks. A run on a canvas lane: follow it
 * through its paint rules, never the plain stream (that would write a
 * trigger's message onto its card and paint nodes it only passed through).
 * Anything else, as before.
 */
export async function attachToRunningExecution(
  executionId: string,
  ctx: ExecutionContext,
  setIsRunning: (v: boolean) => void,
  onExecutionEnded: ((executionId: string) => void) | undefined,
  undoOptimistic: () => void,
): Promise<void> {
  let lane: string | undefined;
  let nodeStates: Record<string, unknown> | undefined;
  try {
    const exec = await getWorkflowExecution(executionId);
    lane = exec.triggerType;
    nodeStates = exec.nodeStates;
  } catch {
    // The lane is unknown: stream it as before.
  }
  if (isStreaming(executionId, setIsRunning)) {
    undoOptimistic();
    return;
  }
  if (lane !== undefined && CANVAS_RUN_LANES.has(lane)) {
    undoOptimistic();
    streamBackendExecution(executionId, ctx, setIsRunning, onExecutionEnded, {
      isRestore: true,
      beginTriggered: () => beginTriggeredRunPaint({ id: executionId, nodeStates }),
    });
    return;
  }
  streamBackendExecution(executionId, ctx, setIsRunning, onExecutionEnded);
}

/**
 * How a followed trigger-started run paints the canvas (follow-triggered-run.ts):
 * which of its node states reach it, and what is left to do once it is over.
 */
export interface TriggeredRunPaint {
  readonly paintable: (states: Record<string, NodeExecutionState>) => Record<string, NodeExecutionState>
  readonly settle: () => void
}

/** Paint a run's node states onto the canvas — the same mapping a followed Run uses. */
export function paintRunStates(states: Record<string, NodeExecutionState>, opts: SyncNodeStatesOptions = {}): void {
  syncNodeStatesToStore(states, opts)
}

// ---------------------------------------------------------------------------
// Poll an active backend orchestrator execution and sync node states
// (kept as fallback when SSE is unavailable)
// ---------------------------------------------------------------------------

export interface NodeExecutionState {
  /** The shared union (`@nodaro/shared`), so the editor, the orchestrator and
   *  the SDK partition node status against ONE list. */
  status: SharedNodeExecutionStatus;
  /** Why the RUN skipped this node (`empty_input`); absent on a router-gated one. Mirrors the shared wire contract. */
  skipReason?: string;
  /**
   * What the node produced.
   *
   * Present for a COMPLETED node — and for a FAILED one whose run retained a
   * structured result (`OUTPUT_BEARING_NODE_STATUSES` in `@nodaro/shared`).
   * Read the FIELD, never the status: its presence is not success.
   */
  output?: {
    imageUrl?: string;
    videoUrl?: string;
    audioUrl?: string;
    /** Multi-variant arrays from a single job. Mirrors backend NodeOutput. */
    imageUrls?: readonly string[];
    storedImages?: ReadonlyArray<{ url: string; width: number; height: number }>;
    audioUrls?: readonly string[];
    /** Split into Chunks' video parts (its audio parts ride audioUrls). Mirrors backend NodeOutput. */
    videoUrls?: readonly string[];
    text?: string;
    /** A structured result (Content Recipe's recipe, Content Ideas' ideas). Mirrors backend NodeOutput. */
    json?: unknown;
    /** Fan-in (reduce / Choose Best) aggregated value. Mirrors backend NodeOutput. */
    result?: string;
    /** Reduce strategy meta beside `result` (selectedIndex / reasoning / summary). */
    reduceMeta?: Record<string, unknown>;
    script?: unknown;
    generatedVoiceId?: string;
    alignment?: unknown;
    vocalUrl?: string;
    instrumentalUrl?: string;
    splitResults?: string[];
    combinedText?: string;
    listResults?: string[];
    /** Social Search: every post found (the posts passed on ride on `json`). */
    searchResults?: unknown[];
    /** Row-aligned twin of listResults (Extract Field, List output). */
    alignedListResults?: string[];
    /** Extract Field: the newline-joined values. Mirrors backend NodeOutput. */
    extractedText?: string;
    /** JSON Process: the filtered / transformed value. Mirrors backend NodeOutput. */
    processedResult?: unknown;
    /** Selector node `picked` output channel (selected items). */
    pickedResults?: string[];
    /** Selector node `rest` output channel (items NOT picked). */
    restResults?: string[];
    plan?: Record<string, unknown>;
    sunoTrackId?: string;
    sunoTaskId?: string;
    /** Every Suno track's id (#819) — `sunoTrackId` alone is always track #1. */
    sunoTracks?: Array<{ id?: string }>;
    /** The run's provider task where the deployment hides its provider details, in place of `kieTaskId` (lib/job-output-task.ts). */
    providerTaskId?: string;
    kieTaskId?: string;
    thumbnailUrl?: string;
    paramOutputs?: Record<string, string>;
    previewItems?: Array<{
      type: string;
      value: string;
      itemKey?: string;
      sourceNodeId: string;
      sourceHandle?: string;
      sourceNodeLabel: string;
    }>;
    _outputResults?: Record<string, string>;
    /** Video Overlay: the worker's warnings, output canvas and length, and a DAG run's freshness key. Mirrors backend NodeOutput. */
    warnings?: readonly unknown[];
    width?: number;
    height?: number;
    durationSec?: number;
    resultCompositionKey?: string;
    /** Video Overlay list fan-out: each row's own freshness key, row-aligned with listResults. */
    listResultCompositionKeys?: string[];
    /** Each fan-out row's own job, thumbnail and render stamps, row-aligned with listResults (and, on a row a
     *  deployment's wallet declined, what it said). Mirrors backend NodeOutput. */
    listResultStamps?: RunResultRowStamp[];
    /** Clip Pack: what a deployment's wallet said about the first clip it kept from being rendered. Mirrors
     *  backend NodeOutput; read only through `partWalletOfferRefusal` (lib/list-wallet-refusals.ts), which reads it again. */
    failedClipsWalletRefusal?: unknown;
    /** Apply EDL: the quality the render was made at, the plan clip it cut, the
     *  plan value it cut and its own settings. */
    quality?: RenderQuality;
    clipKey?: string;
    planBasis?: string;
    renderBasis?: string;
    /** A UGC node's outputs, by pip. Mirrors backend NodeOutput. */
    ugcOutputs?: Record<string, string>;
    /** UGC Creator: the options of a draw waiting for the pick; a credits stop retains the ones checked. Mirrors backend NodeOutput. */
    ugcCandidates?: readonly unknown[];
    /** UGC Creator: an option of the draw could not be made. Mirrors backend NodeOutput. */
    ugcOptionFailed?: boolean;
    /** UGC Creator, a credits stop: the refusing route's `required` and `balance`. Mirrors backend NodeOutput. */
    ugcShortfall?: { readonly required: number; readonly balance: number };
    /** UGC Script: the node's result (its plan, category, warnings, notes, rounds). Mirrors backend NodeOutput. */
    ugcResult?: Record<string, unknown>;
    /** UGC Clip: the clip's warnings. Mirrors backend NodeOutput. */
    clipWarnings?: readonly string[];
    /** UGC Clip fanned out: each clip's warnings and length, row-aligned with listResults. Mirrors backend NodeOutput. */
    listResultMeta?: readonly unknown[];
    /** A node unit's JSON (look) outputs, by output id — each the JSON string a wire carries. Mirrors backend NodeOutput. */
    unitOutputs?: Record<string, string>;
    /** A node unit's list outputs, by output id — the list one run made on that pip. Mirrors backend NodeOutput. */
    unitLists?: Record<string, string[]>;
    /** A node unit's list outputs, by output id — how many of that list's items the run made but could not store. Mirrors backend NodeOutput. */
    unitListsNotSaved?: Record<string, number>;
    /** A node unit with side outputs run once per upstream item: each row's side outputs, row-aligned with listResults (null: none). Mirrors backend NodeOutput. */
    listResultSideOutputs?: ReadonlyArray<{ readonly unitLists?: Record<string, string[]>; readonly unitOutputs?: Record<string, string>; readonly unitListsNotSaved?: Record<string, number> } | null>;
  };
  error?: string;
  /** Stable billing-refusal code (backend reserve-errors.ts) — branch on this, never on text. */
  errorCode?: string;
  /** Beside `errorCode` `external_wallet_denied`: why the deployment's wallet declined and the step it
   *  offers — read only through `walletRefusalOf` (lib/wallet-refusal-copy.ts), which reads it again. */
  walletRefusal?: ExternalWalletRefusal;
  /** Structured safety-block detail mirrored from the failed job (see `JobErrorHint`). */
  errorHint?: JobErrorHint;
  /** The provider's own words for the failure (`jobs.error_detail`), display only. Mirrors the shared wire contract. */
  errorDetail?: string | null;
  /** Mirrors `NodeExecutionState.awaitingReview` on the backend: this node's job
   *  is parked in `pending_review`. A SIDECAR beside `status`, which stays
   *  "running" on purpose — a new `NodeExecutionStatus` member would be
   *  mis-partitioned by the hand-rolled `anyActive` checks (most dangerously
   *  `lib/reconcile/workflow-executions-cron.ts`, which would flip the whole
   *  execution to failed while a child is legitimately held). */
  awaitingReview?: boolean;
  jobId?: string;
  /** Per-iteration job IDs for fan-out runs (list / loop iterations). */
  jobIds?: string[];
  nodeType?: string;
  progress?: number;
  /** When the node started and ended in this run (absent for a node that only passed its saved data through). */
  startedAt?: string | null;
  completedAt?: string | null;
  /**
   * The run never ran this node: it handed the node's SAVED output on (a
   * source, a parameter, a Skip-frozen node, a node outside a Run from here).
   * The orchestrator stamps it on the state; it is not part of the published
   * wire contract. Such a state writes no result (lib/seeded-node-state.ts).
   */
  fromSavedData?: true;
}

/**
 * The editor's read of a node state must stay compatible with the PUBLISHED
 * wire contract — a compile error here means the orchestrator and the canvas
 * have drifted, which is how `output` on a failed node went unread for as long
 * as it did.
 */
const _nodeExecutionStateIsWireCompatible: NodeExecutionStateWire<
  NonNullable<NodeExecutionState["output"]>
> = undefined as unknown as NodeExecutionState;
void _nodeExecutionStateIsWireCompatible;

/**
 * File an arriving 3D-scene revision onto the node, from a BACKEND DAG run.
 *
 * A 3D scene is not a plan field you assign — it is a REVISION. The user keeps
 * nudging objects and restoring revisions while a backend run is in flight (the
 * panel is live on purpose), so a raw `updates[planField] = plan` would silently
 * overwrite an edit the single-node lane is careful to protect. Same guard, same
 * history: whatever the outcome, the arriving revision is kept and only the
 * ACTIVE one is in question.
 *
 * Shared by the completed AND the failed branch, which is the whole point. A
 * refused run can RETAIN the draft it built — a real, renderable revision that
 * was billed and published — and it must be filed by the SAME rule a successful
 * one is, not by a second copy of it that drifts.
 */
function scene3DRevisionPatch(
  nodeType: string | undefined,
  data: Record<string, unknown>,
  state: NodeExecutionState,
): Record<string, unknown> {
  const plan = state.output?.plan;
  if (!plan) return {};
  const out = state.output as Record<string, unknown>;
  return resolveSceneCompletion({
    current: data.scenePlan as Record<string, unknown> | undefined,
    baseRevisionId: data.sceneJobBaseRevisionId as string | undefined,
    incoming: plan as Record<string, unknown>,
    changeSummary: typeof out.changeSummary === "string" ? out.changeSummary : undefined,
    history: data.sceneHistory as Scene3DRevisionEntry[] | undefined,
    source: nodeType === "edit-3d-scene" ? "edit" : "generate",
    // Recorded on the revision so a later `{kind:'scene'}` source can name both
    // the revision and the run that authorizes it.
    jobId: state.jobId,
  }).patch;
}

/** What a paint of a run's node states knows about the run. */
export interface SyncNodeStatesOptions {
  /** The run the states belong to. Each node that ends in it is stamped with
   *  this id and the time the run ended it (`resultsRunMark`), which is how the
   *  reopen lane knows the node already shows the run, or a newer one
   *  (newer-run-review.ts). */
  readonly runId?: string;
  /** The run a deployment wallet's offer is made for, once (wallet-offer-once.ts), when the paint
   *  names no `runId` of its own: an ended run painted by the follower, which stamps its nodes itself. */
  readonly offerRunId?: string;
}

/**
 * Sync a nodeStates snapshot from the backend into the Zustand store.
 * Batches all node updates into a single setState call (O(N) instead of
 * O(updates * N)) to avoid triggering N separate React re-renders during
 * the polling loop that runs every 3 seconds.
 */
function syncNodeStatesToStore(
  nodeStates: Record<string, NodeExecutionState>,
  opts: SyncNodeStatesOptions = {},
): void {
  const { nodes } = useWorkflowStore.getState();
  // Written in the same patch as the node's terminal state, so it lands once
  // per transition, never on every tick.
  const runId = opts.runId;
  const endedMark = (state: NodeExecutionState): Record<string, unknown> =>
    runId ? resultsRunMark(runId, state.completedAt ?? new Date().toISOString()) : {};

  // Build per-node update patches in one pass
  const patchMap = new Map<string, Record<string, unknown>>();

  for (const node of nodes) {
    const state = nodeStates[node.id];
    if (!state) continue;

    const data = node.data as Record<string, unknown>;
    const currentStatus = data.executionStatus as string | undefined;

    // Re-sync results when node is already completed but generatedResults
    // is empty/missing (polling caught status before output was persisted).
    // Content Ideas' list is its briefs on `ideaBriefs`, never generatedResults,
    // so "no generatedResults yet" is its normal completed state, not a gap.
    const needsResultSync =
      state.status === "completed" &&
      currentStatus === "completed" &&
      !isContentNodeType(node.type) &&
      // Social Search's posts live on searchResults / generatedJson, never on
      // generatedResults, so an empty generatedResults is its normal state —
      // and so do every scraper's (scrapeServerRunPatch).
      node.type !== "social-search" &&
      !isScrapeNodeType(node.type) &&
      // Neither do json results (an Edit Plan's clips are its generatedJson):
      // re-syncing them would rewrite the plan on every 3 s tick of the run.
      !isJsonRunResultType(node.type) &&
      // …nor a UGC node's (UGC Clips' tickets are its __listResults).
      !UGC_PATCH_REPLACES_GENERIC.has(node.type ?? "") &&
      state.output?.listResults &&
      state.output.listResults.length > 1 &&
      !((data.generatedResults as GeneratedResult[] | undefined)?.length);

    if (
      (state.status === "completed" && currentStatus !== "completed") ||
      needsResultSync
    ) {
      if (isSeededState(state)) {
        // The run never ran this node: it passed the node's SAVED output on (a
        // source, a parameter, a Skip-frozen node, a node outside a Run from
        // here). Writing that back is never a result — on Edit Plan it would
        // replace the planner's output with whatever the seed carried. Only
        // the status settles: Run marks every executable node pending,
        // Skip-frozen ones included, and nothing else would end their spinner.
        // …and a chip from an earlier run goes: the node is settled, not skipped.
        const seeded = {
          ...(currentStatus !== "completed" ? { executionStatus: "completed" } : {}),
          ...(data.__runSkipReason !== undefined ? { __runSkipReason: undefined } : {}),
        };
        if (Object.keys(seeded).length > 0) patchMap.set(node.id, seeded);
        continue;
      }
      const updates: Record<string, unknown> = {
        executionStatus: "completed",
        // The chip of a run that skipped this node goes when it runs again
        // (written only when there is one: a key the canvas run never writes
        // must not appear on a node that never wore the chip).
        ...(data.__runSkipReason !== undefined ? { __runSkipReason: undefined } : {}),
        // Terminal — clear the hold flag. Required even though the overlay is
        // ALSO gated on `executionStatus === "running"`: both guards ship,
        // because approve goes pending_review -> completed with no tick in
        // between and nothing else would ever clear it.
        jobAwaitingReview: undefined,
        ...endedMark(state),
      };
      // The stored files' sizes the server stamped on the run's output: kept for this session's estimates, never on the node.
      noteJobStoredImages(state.output);
      const scrapePatch = scrapeServerRunPatch(node.type, state.output as Record<string, unknown> | undefined, state.jobId, data);
      if (state.output && isContentNodeType(node.type)) {
        // Content Recipe / Content Ideas: the live run's own mapping
        // (lib/content-run-output.ts). Never the generic writes below — the
        // briefs on __listResults would clone the node on the canvas, and a
        // text history in generatedResults would be read as a list.
        Object.assign(updates, contentRunResultPatch(node.type, state.output as Record<string, unknown>) ?? {});
      } else if (state.output && isProjectedTriggerNodeType(node.type)) {
        // A trigger node: what it received (the message, the payload, a photo
        // or video someone sent) stays in the run history, never a saved
        // result on the node. The editor reads a trigger's values from the
        // transient __triggerData, which is never saved.
        if (state.output.paramOutputs) updates.__triggerData = state.output.paramOutputs;
      } else if (state.output && node.type === "social-search") {
        // Its own mapping (scrapeServerRunPatch, shared with both reopen lanes):
        // every post found, the ones passed on, the digest — never the generic
        // text write below, whose run history in generatedResults would be read
        // as a list downstream.
        Object.assign(updates, scrapePatch ?? {});
      } else if (scrapePatch) {
        // A scraper (Instagram / Meta Ads / Web Scrape): its posts, ads or
        // pages on generatedJson plus the run outcome its card reads — the
        // single-node Run's own patch. Never the generic writes below: the
        // featured image is not the node's result.
        Object.assign(updates, scrapePatch);
      } else if (state.output && isJsonRunResultType(node.type)) {
        // A json producer (Edit Plan, Transcribe, Extract Field, JSON
        // Process, …): exactly what its canvas run writes, ONE mapping with
        // the reopen lanes and the job restores (lib/json-run-result.ts).
        // Never the generic writes below — their text history and URL list in
        // generatedResults were read downstream instead of the node's own list.
        Object.assign(updates, jsonRunResultPatch(node.type, state.output, {
          data,
          jobId: state.jobId ?? `exec-${node.id}`,
          timestamp: state.completedAt ?? new Date().toISOString(),
        }));
      } else if (state.output && UGC_PATCH_REPLACES_GENERIC.has(node.type ?? "")) {
        // A UGC node: exactly what its canvas run writes, ONE mapping with the
        // reopen lanes (lib/ugc-run-patch.ts). Never the generic writes below —
        // they wrote no UGC output at all, so Run up to here bought UGC Script
        // again and Run from here started UGC Clips with no script.
        Object.assign(updates, ugcRunPatch(node.type, state.output as Record<string, unknown>));
      } else if (state.output) {
        const nodeType = node.type ?? "";
        if (state.output.imageUrl) {
          if (["character", "face", "object", "location"].includes(nodeType)) {
            updates.sourceImageUrl = state.output.imageUrl;
          } else {
            updates.generatedImageUrl = state.output.imageUrl;
          }
        }
        if (state.output.videoUrl)
          updates.generatedVideoUrl = state.output.videoUrl;
        if (state.output.audioUrl)
          updates.generatedAudioUrl = state.output.audioUrl;
        // Apply EDL holds ONE cut: clear the medium this run did not render, or
        // an earlier render's URL of the other medium outranks it on both
        // engines; and make its Transcript output this render's — cleared when
        // it was cut with none, never an earlier take's (lib/apply-edl-cut.ts).
        Object.assign(updates, applyEdlRunCutFields(nodeType, state.output, data, state.jobId));
        if (state.output.script)
          updates.generatedScript = state.output.script;
        // Voice id, stems, alignment, combined / split text: ONE mapping, shared
        // with the two load-time restore lanes so they cannot drift again (#1547).
        Object.assign(updates, namedRunOutputFields(state.output));
        // A social post: its link ("View post") and id, as the single-node Run
        // writes them — the run carries them on `json` (lib/social-post-run.ts).
        Object.assign(updates, socialPostRunFields(nodeType, state.output.json));
        // Video Overlay: warnings / canvas / length OVERWRITE the node's (a run
        // with none clears an earlier run's "Last run" line) and ride on the new
        // result entry — the same mapping the single-node Run writes.
        const overlayRun = nodeType === "video-overlay" ? videoOverlayRunOutputFields(state.output) : undefined;
        if (overlayRun) Object.assign(updates, overlayRun);
        // A node unit's side outputs (a list, JSON beside the take): on the node
        // and on the take, as the canvas run lands them (lib/json-run-result.ts).
        const sideRun = unitSideRunFields(nodeType, state.output);
        if (sideRun) Object.assign(updates, sideRun);
        // …and a single run ends its batch (an output with no listResults): on the node only.
        Object.assign(updates, unitBatchClearFields(nodeType, state.output));
        // Not on a trigger node: its "text" is the incoming message or payload,
        // which stays in the run history (the editor reads a trigger's values
        // from the transient __triggerData, never from a saved result).
        // Nor on a use-case node whose result is text (Chapters): its show notes land
        // through its own mapping above (applyEdlRunCutFields), never as a text history.
        if (state.output.text && !state.output.combinedText && !usecaseResultIsText(nodeType)) {
          updates.generatedText = state.output.text;
          const prevTextResults = (data.generatedResults ?? []) as Array<{ text?: string; jobId?: string }>;
          const alreadyHas = prevTextResults.some((r) => r.text === state.output!.text);
          if (!alreadyHas) {
            // The node's own end time when the run gives one: two open tabs then paint identical data.
            const textTake: GeneratedTextResult = { text: state.output.text, jobId: state.jobId ?? `exec-${node.id}`, timestamp: state.completedAt ?? new Date().toISOString() };
            updates.generatedResults = [textTake, ...prevTextResults];
            updates.activeResultIndex = 0;
          }
        }
        // Choose Best (reduce): the winner + the strategy's meta. Without it an
        // Execute / Run-from-here run completed on the backend while the node
        // kept saying "Run to see the result".
        Object.assign(updates, reduceRunOutputFields(nodeType, state.output));
        Object.assign(updates, splitMediaRunOutputFields(nodeType, state.output));
        Object.assign(updates, sunoSeparateRunOutputFields(nodeType, state.output));
        if (state.output.plan) {
          const mapping = COMPOSER_PLAN_MAP[node.type ?? ""];
          if (mapping?.planType === "3d-scene") {
            Object.assign(updates, scene3DRevisionPatch(node.type, data, state));
          } else if (mapping) {
            updates[mapping.planField] = state.output.plan;
            if (node.type === "video-composer") updates.sceneGraph = state.output.plan;
          }
        }
        if (state.output.sunoTrackId)
          updates.sunoTrackId = state.output.sunoTrackId;
        if (state.output.sunoTaskId)
          updates.sunoTaskId = state.output.sunoTaskId;
        // The run's own output task: a generation's on `kieTaskId`; an Extend
        // or Upscale Video node's on `outputKieTaskId` — its `kieTaskId` is the
        // task it works ON, never overwritten (render-rules upstream-task.ts).
        // The output names it `providerTaskId` or `kieTaskId` (lib/job-output-task.ts).
        const outputTask = outputTaskIdOf(state.output);
        if (outputTask) {
          const ownTask = runOutputTaskFields(nodeType, outputTask);
          if (Object.keys(ownTask).length > 0) Object.assign(updates, ownTask);
          else updates.kieTaskId = outputTask;
        }
        if (state.output.previewItems)
          updates.previewItems = state.output.previewItems;
        if (state.output.paramOutputs)
          updates.__triggerData = state.output.paramOutputs;

        // Component node: map _outputResults to outputResults + extract preview URL
        if (state.output._outputResults && node.type === "component") {
          const outputResults = state.output._outputResults as Record<string, string>;
          updates.outputResults = outputResults;
          // Find the first output URL for generatedResults / preview
          const firstUrl = Object.values(outputResults).find((v) => typeof v === "string" && v.startsWith("http"));
          if (firstUrl) {
            // Determine media type from URL for legacy field mapping
            if (/\.(png|jpg|jpeg|webp|gif|svg)/i.test(firstUrl)) {
              updates.generatedImageUrl = firstUrl;
            } else if (/\.(mp4|mov|webm)/i.test(firstUrl)) {
              updates.generatedVideoUrl = firstUrl;
            } else if (/\.(mp3|wav|ogg|m4a)/i.test(firstUrl)) {
              updates.generatedAudioUrl = firstUrl;
            }
          }
        }
        if (state.output.thumbnailUrl)
          updates.thumbnailUrl = state.output.thumbnailUrl;
        if (state.output.listResults && state.output.listResults.length > 0) {
          updates.__listResults = state.output.listResults;
          updates.__listTotal = state.output.listResults.length;
          updates.__listCompleted = state.output.listResults.length;
        }
        // Camera Switch: exactly its last per-clip batch (none after a single
        // run), and its { edl, transcript } pair — the shape the canvas run and
        // the job restore write, which the node, the transcript wire and the
        // Apply EDL estimate read.
        Object.assign(updates, perHandleRunFields(node.type, state.output));
        // The row-aligned twin rides along, so a node run from the canvas AFTER a
        // server-side run pairs by row exactly like that run did. Always written
        // (undefined clears a stale one from an earlier run).
        updates.__alignedListResults = state.output.alignedListResults;
        // A render's row stamps: every row names the clip it was sent for, a
        // failed one too, so the clip cards match rows by key (decided
        // 2026-10-06). Always written (undefined clears an earlier batch's).
        updates.__listResultStamps = carriesRowStamps(nodeType) ? state.output.listResultStamps : undefined;
        // The rows a deployment's wallet declined say why on their holes (written only when one
        // did; an earlier run's are emptied). The step it offers is offered below, for every lane.
        Object.assign(updates, listWalletRefusalsPatch(listWalletRefusalsOfStamps(state.output.listResultStamps), data));
        // Selector dual-channel mirror — orchestrator state carries
        // pickedResults/restResults but the SelectorNode UI reads from
        // node.data (`__pickedResults`/`__restResults` + the snapshot
        // mirrors). Without this copy, server-driven runs (webhook /
        // schedule triggers) leave the selector node showing the empty
        // "0 picked · 0 rest" placeholder forever. Mirrors the
        // listResults branch above.
        if (state.output.pickedResults || state.output.restResults) {
          const picked = state.output.pickedResults ?? [];
          const rest = state.output.restResults ?? [];
          updates.pickedResults = picked;
          updates.__pickedResults = picked;
          updates.__pickedTotal = picked.length;
          updates.restResults = rest;
          updates.__restResults = rest;
          updates.__restTotal = rest.length;
        }

        // Add generated results — for fan-out nodes, include ALL list results
        const prev = (data.generatedResults ?? []) as GeneratedResult[];
        const existingUrls = new Set(prev.map((r) => r.url));

        // List/loop fan-out: one URL per iteration, each with its own jobId
        // (and, on Video Overlay, the key of its own composition; on a node
        // unit with side outputs, that row's own — a split image's layers).
        const mediaRows = runMediaRows(nodeType, state.output, prev);
        if (mediaRows.multiple) {
          const rowFields = videoOverlayListRowFields(nodeType, state.output);
          const rowSide = unitSideListRowFields(nodeType, state.output);
          const newResults = mediaRows.newRows.map(({ url, i }) => {
            // The row's OWN job, thumbnail and stamps (listResultStamps) —
            // never `jobIds[i]`: that list is in settle order, without the
            // rows that failed, so position paired a row with a sibling's job.
            const { jobId: rowJobId, ...rowIdentity } = runResultRowIdentity(nodeType, state.output, i);
            return {
              url,
              timestamp: state.completedAt ?? new Date().toISOString(),
              jobId: rowJobId ?? `exec-${node.id}-${i}`,
              ...rowIdentity,
              ...rowFields(url),
              ...rowSide(url),
              // Apply EDL: only the render the output describes keeps its Transcript.
              ...applyEdlTakeTranscriptField(nodeType, state.output, url),
            };
          });
          if (newResults.length > 0) {
            updates.generatedResults = [...newResults, ...prev];
            updates.activeResultIndex = 0;
          }
        }
        // Multi-variant from a single job (Grok 6 images, Suno 2 tracks).
        // Same shape as poll-job.ts so single-node and orchestrator paths
        // produce identical generatedResults for the same job.
        else {
          const variantUrls = state.output.imageUrls ?? state.output.audioUrls;
          if (variantUrls && variantUrls.length > 1) {
            const newResults = buildVariantResults(
              variantUrls, state.jobId ?? `exec-${node.id}`, {
                existingUrls,
                // Same ids the single-node poll path stamps (#819): the shared
                // task id on every track, each track's OWN track id.
                extraFields: state.output.sunoTrackId
                  ? { sunoTrackId: state.output.sunoTrackId, sunoTaskId: state.output.sunoTaskId }
                  : undefined,
                perVariantFields: sunoVariantFields(state.output as Record<string, unknown>),
              },
            );
            if (newResults.length > 0) {
              updates.generatedResults = [...newResults, ...prev];
              updates.activeResultIndex = 0;
            }
          } else {
            const outputUrl =
              state.output.imageUrl ?? state.output.videoUrl ?? state.output.audioUrl;
            if (outputUrl && !existingUrls.has(outputUrl)) {
              updates.generatedResults = [
                {
                  url: outputUrl,
                  timestamp: state.completedAt ?? new Date().toISOString(),
                  jobId: state.jobId ?? `exec-${node.id}`,
                  ...runResultIdentity(nodeType, state.output),
                  ...(overlayRun ?? {}),
                  ...(sideRun ?? {}),
                  // Apply EDL: the take keeps the Transcript its render was cut with.
                  ...applyEdlTakeTranscriptField(nodeType, state.output, outputUrl),
                },
                ...prev,
              ];
              updates.activeResultIndex = 0;
            }
          }
        }
        // UGC Clip is a video: the writes above, then the clip's own (its
        // outputs, warnings, length and, fanned out, each clip's notes).
        if (nodeType === "ugc-clip") Object.assign(updates, ugcRunPatch(nodeType, state.output as Record<string, unknown>));
      }
      patchMap.set(node.id, updates);
      // The wallet's step for what it left undone (a declined row, whatever lane landed the node,
      // or a clip pack's clips it kept from being rendered): once per run, through the claim the
      // failed nodes use, once the node's patch is set.
      offerPartWalletStepOnce(node, partWalletOfferRefusal(state.output), runId ?? opts.offerRunId);
    } else if (state.status === "running") {
      // Always update running nodes (may have progress changes). Progress is
      // propagated for ALL running nodes, not just components — the backend
      // orchestrator now surfaces per-job progress via onJobProgress so
      // Run-from-here runs can show the progress bar too.
      // A backend-driven TICK, not a run start: the run began in handleRun and
      // this patch only mirrors the orchestrator's state onto the node — a run
      // reset here would wipe the very keys the branches below are setting.
      const runPatch: Record<string, unknown> = { executionStatus: "running" } // run-start-reset-ok: mid-run status tick
      // The chip of a run that skipped this node goes the moment it runs again.
      if (data.__runSkipReason !== undefined) runPatch.__runSkipReason = undefined
      if (typeof state.progress === "number") {
        runPatch.currentJobProgress = state.progress
      }
      // Capture the scene revision this backend run is authoring FROM, on the
      // one tick the node enters `running`. It is what the completion branch
      // above compares against to tell "the user edited the scene while the
      // orchestrator worked" from "nothing moved" — without it every DAG
      // completion would look unsuperseded and clobber. Persisted (not a
      // transient key) on purpose: a reload mid-run leaves it on the node for
      // `reconcile-completed-jobs` to use as the same base.
      if (currentStatus !== "running" && COMPOSER_PLAN_MAP[node.type ?? ""]?.planType === "3d-scene") {
        runPatch.sceneJobBaseRevisionId = planRevisionId(data.scenePlan as Record<string, unknown> | undefined)
      }
      // The single source of the hold flag for backend-driven runs; the poll
      // loops write the same key for canvas-driven runs and BaseNode renders
      // both identically. Written ONLY on a transition — putting the key in
      // every patch would re-dirty a passive tab on every 3s progress tick
      // (the exact bug the TRANSIENT_RUNTIME_KEYS comment below describes).
      const awaiting = state.awaitingReview === true
      if (awaiting !== Boolean(data.jobAwaitingReview)) {
        runPatch.jobAwaitingReview = awaiting
      }
      if (
        currentStatus !== "running" ||
        runPatch.currentJobProgress !== undefined ||
        runPatch.jobAwaitingReview !== undefined ||
        "sceneJobBaseRevisionId" in runPatch ||
        "__runSkipReason" in runPatch
      ) {
        patchMap.set(node.id, runPatch)
      }
    } else if (
      state.status === "pending" &&
      currentStatus !== "pending" &&
      currentStatus !== "running" &&
      currentStatus !== "completed"
    ) {
      patchMap.set(node.id, { executionStatus: "pending", ...(data.__runSkipReason !== undefined ? { __runSkipReason: undefined } : {}) });
    } else if (state.status === "failed" && currentStatus !== "failed") {
      // A use-case continuation refused before any work is no failed run: the node is put back, said once.
      const refused = usecaseRefusalOnCanvas(node, state, data, runId);
      if (refused !== undefined) {
        if (refused) patchMap.set(node.id, refused);
        continue;
      }
      // A UGC Creator already showing this run (stamped when its failure first
      // landed): a pick made since is never undone by a repaint — no status,
      // no error, no options.
      if (node.type === "ugc-creator" && ugcCreatorShowsRun(data, runId)) continue;
      // A FAILED node can still have RETAINED what it produced. The orchestrator
      // now carries that on `NodeExecutionState.output` (shared contract:
      // `OUTPUT_BEARING_NODE_STATUSES`), so the branch reads the FIELD rather
      // than inferring emptiness from the status — a 3D-scene run refused by the
      // visual reviewer published a real revision on its way to failing, and this
      // is the only path that can put it on the canvas during a workflow run.
      //
      // The verdict is unchanged: the node still fails, with its reason. Only the
      // plan half is applied — a refused run has no MP4 — which is the same rule
      // the single-node lane (`scene3d-execution.ts`) and the reload lane
      // (`buildScene3DRetainedDraftPatch`) follow.
      // UGC Creator's credits stop retains the options already checked, to pick
      // after a top-up (lib/ugc-run-patch.ts).
      const retained =
        COMPOSER_PLAN_MAP[node.type ?? ""]?.planType === "3d-scene"
          ? scene3DRevisionPatch(node.type, data, state)
          : node.type === "ugc-creator"
            ? ugcStopPatch(state.output as Record<string, unknown> | undefined)
            : {};
      const walletRefusal = walletRefusalOf(state);
      patchMap.set(node.id, {
        ...retained,
        // A use-case node keeps what its run finished and its wrapper, for Continue.
        ...usecaseFailedRunFields(node.type, state.output as Record<string, unknown> | undefined, data, state.jobId, state.errorCode),
        executionStatus: "failed",
        errorMessage: nodeStateErrorText(state, node.type),
        errorHint: state.errorHint,
        errorDetail: typeof state.errorDetail === "string" && state.errorDetail !== "" ? state.errorDetail : undefined,
        jobAwaitingReview: undefined,
        ...(data.__runSkipReason !== undefined ? { __runSkipReason: undefined } : {}),
        // What a deployment's wallet said about it, told while the session lasts (run state a save never
        // keeps); an earlier run's goes. A state the wallet said nothing about patches as before.
        ...(walletRefusal ? { walletRefusal } : data.walletRefusal !== undefined ? { walletRefusal: undefined } : {}),
        ...endedMark(state),
      });
      // A deployment's wallet that declined the node and offered a next step: offered once, as a toast's button.
      offerWalletStepOnce(node, state, runId ?? opts.offerRunId);
    } else if (state.status === "skipped") {
      // A gated node settles idle (not stuck in "pending") unless it still
      // shows a completed result. A node the RUN skipped for want of input
      // also wears the reason as a chip — `__runSkipReason`, transient (never
      // saved), cleared the moment the node runs again (the branches above).
      const settle = currentStatus !== "completed" && currentStatus !== "idle" ? { executionStatus: "idle", jobAwaitingReview: undefined } : {};
      const reason = state.skipReason && data.__runSkipReason !== state.skipReason ? { __runSkipReason: state.skipReason } : {};
      const patch = { ...settle, ...reason };
      if (Object.keys(patch).length > 0) patchMap.set(node.id, patch);
    }
  }

  if (patchMap.size === 0) return;

  // Apply all patches in a single store update (one React re-render).
  // All updates are execution-only so we skip undo capture. Dirty only when
  // some patch carries a PERSISTENT key (results, errorMessage, …) — pure
  // status/progress flips are transient run-state that isn't saved, and
  // marking them dirty is what phantom-dirtied passive tabs.
  let hasPersistentChange = false;
  for (const patch of patchMap.values()) {
    if (Object.keys(patch).some((k) => !TRANSIENT_RUNTIME_KEYS.has(k))) {
      hasPersistentChange = true;
      break;
    }
  }
  setSkipUndoCapture(true);
  useWorkflowStore.setState((prev) => ({
    nodes: prev.nodes.map((n) => {
      const patch = patchMap.get(n.id);
      if (!patch) return n;
      return patchNodeData(n, patch);
    }),
    ...(hasPersistentChange ? { isDirty: true } : {}),
  }));
  setSkipUndoCapture(false);
  // Video Audit: the node output carries no report — read it off the job row.
  recoverAuditReportsOnCanvas(nodeStates);
}
