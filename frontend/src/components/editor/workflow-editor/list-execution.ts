import { useWorkflowStore } from "@/hooks/use-workflow-store";
import type {
  GeneratedResult,
  WorkflowNode,
} from "@/types/nodes";
import { patchNodeData, withNodeData, withNodeFields } from "@/lib/workflow-node";
import { executeNode } from "./execute-node";
import type { ExecutionContext } from "./types";
import { REPEAT_PLACEHOLDER, decodeProviderItem, settledWithLimit, fanOutTextFeedsPrompt, isFanOutUrlItem, type FanOutPlan } from "@nodaro/shared/workflow"
import { FAN_OUT_ALL_OR_NOTHING_TYPES, isRenderNodeType, type FanOutItemMeta } from "@nodaro/shared/nodes"
import { setSuppressToasts, RUN_START_RESET } from "./poll-job";
import { UGC_NEWER_TAKE_WINS_TYPE, ugcCanvasRunMark } from "@/lib/ugc-run-patch";
import { unitSideBatchFields } from "@/lib/json-run-result";
import { caughtErrorWords } from "@/lib/failed-job-error";
import { browserRenderRowSentStamps } from "./apply-edl-stamps";
import { fanOutRowStamps } from "./fan-out-row-stamps";
import { USE_CASE_LIST_DRIVEN, isUseCaseNodeType, linkLandsAs, usecaseFanOutRefusalOf } from "@nodaro/render-rules";
import { usecaseLabelVars, usecaseListDrivenKey } from "@/lib/use-case-request-body";
import { toast } from "sonner";
import { walletOfferLink, walletReasonText, walletRefusalOf } from "@/lib/wallet-refusal-copy";
import { listNodeWalletRefusal, listWalletRefusalsOfSettled, listWalletRefusalsPatch } from "@/lib/list-wallet-refusals";
import { nodeRunError } from "./node-run-message";
import { listFanOutWidth } from "./list-fan-out-width";
import { offerNodeWalletStep } from "./node-wallet-offer";
import { offerPartWalletStepOnce } from "./wallet-offer-once";

/** An item that never ran: the per-item guard's "Cancelled" (a Stop, or the
 *  batch cancelling the rest after a failure), or settledWithLimit's
 *  "Execution cancelled" for an item it never started. Not a failure. */
function isCancellation(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message.trim() : "";
  return message === "Cancelled" || message === "Execution cancelled";
}

/**
 * What one failed item says, for the node's summary: its error's own words.
 * Nothing for an item stopped because another failed first (the batch
 * cancels the rest), so the summary names the failure that mattered.
 */
function failureReason(reason: unknown): string | undefined {
  const message = reason instanceof Error ? reason.message.trim() : "";
  return message && !isCancellation(reason) ? message : undefined;
}

/**
 * The failed item a batch's one wallet toast is told with (its items' own
 * toasts were held): the first a deployment's wallet declined offering a next
 * step, else the first it declined saying why; undefined for neither.
 */
function walletToastCarrierOf(settled: ReadonlyArray<PromiseSettledResult<unknown>>): unknown {
  let saysWhy: unknown;
  for (const entry of settled) {
    if (entry.status !== "rejected") continue;
    const refusal = walletRefusalOf(entry.reason);
    if (refusal === undefined) continue;
    if (walletOfferLink(refusal) !== undefined) return entry.reason;
    if (saysWhy === undefined && walletReasonText(refusal) !== undefined) saysWhy = entry.reason;
  }
  return saysWhy;
}

/**
 * The results on the rows of the list that made them, blank where a row made no run:
 * the list that a node behind takes beside another column of the same list. Written
 * only where a row was left out, and never of repeats, whose runs share a row.
 */
function resultsByRow(results: readonly string[], rows: ReadonlyArray<number | undefined> | undefined): { __alignedListResults?: string[] } {
  const ran = (rows ?? []).filter((row): row is number => row !== undefined);
  if (ran.length !== results.length || new Set(ran).size !== ran.length || ran.every((row, run) => row === run)) return {};
  const byRow: string[] = new Array(Math.max(...ran) + 1).fill("");
  for (const [run, row] of ran.entries()) byRow[row] = results[run] ?? "";
  return { __alignedListResults: byRow };
}

/**
 * Execute a node once for each item in the list. Results are accumulated
 * and stored as __listResults on the node for later clone expansion.
 *
 * `fanOut` is the rest of the plan (`planFanOut`): the ROW every iteration
 * reads its inputs on, the wires whose lists make the runs, and the handle the
 * driving one is on. A text list
 * that drives through a handle the resolver routes elsewhere (`negative`,
 * `system-prompt`) is NOT a prompt — the per-row resolution already delivered
 * it to its own input, and passing it as the prompt override too generated
 * every image FROM the negative text. Omitted (repeat-only / provider-only /
 * direct callers) = the item is a prompt and the row is the iteration, as before.
 */
export async function executeNodeForList(
  node: WorkflowNode,
  items: string[],
  ctx: ExecutionContext,
  fanOut?: Pick<FanOutPlan, "rows" | "targetHandle" | "wireIds">,
): Promise<void> {
  // A use-case node whose own result is a list (one run per recording is
  // already a list), or one with review on (no Render final names one of its
  // runs), cannot run once per item: refused before any item runs — no call,
  // no fee, no wrapper.
  const refusal = usecaseFanOutRefusalOf(node);
  if (refusal) {
    const message = refusal.code === USE_CASE_LIST_DRIVEN && isUseCaseNodeType(node.type)
      ? nodeRunError((node.data as { label?: string }).label, usecaseListDrivenKey(node.type), usecaseLabelVars(node.type))
      : nodeRunError((node.data as { label?: string }).label, "nodeRun.tightenReviewListDriven");
    useWorkflowStore.getState().updateNodeData(node.id, { executionStatus: "failed", errorMessage: message });
    toast.error(message);
    throw new Error(message);
  }
  // The server's line size when it enforces concurrency lanes, else the tier
  // table — from what is cached now: the fan-out never waits for the server.
  const MAX_PARALLEL_ITERATIONS = listFanOutWidth(useWorkflowStore.getState().workflowId);

  const { updateNodeData } = useWorkflowStore.getState();
  const runId = crypto.randomUUID();
  // A render's batch has one row per run, not one per plan clip: every row is
  // stamped with what it is sent for (its clip and the run's quality), read up
  // front on the list rows (never the iteration number), so a row that fails
  // still names its clip (decided 2026-10-06) — the server's orchestrator
  // stamps the same.
  const graph = useWorkflowStore.getState();
  const rowSent = fanOut ? browserRenderRowSentStamps(node, graph.nodes, graph.edges, fanOut.rows) : undefined;
  const proTakes: (GeneratedResult | undefined)[] | undefined =
    node.type === "generate-video-pro" || node.type === "edit-video-pro" ? [] : undefined;
  const stampsRows = isRenderNodeType(node.type) || Boolean(proTakes);

  // Snapshot prior history before we clear it on the next line; re-appended
  // after the fan-out settles so prior runs aren't lost.
  const priorData = useWorkflowStore.getState().nodes.find((n) => n.id === node.id)
    ?.data as Record<string, unknown> | undefined;
  const preBatchHistory: GeneratedResult[] =
    (priorData?.generatedResults as GeneratedResult[] | undefined) ?? [];

  updateNodeData(node.id, {
    ...RUN_START_RESET,
    generatedResults: [],
    __listTotal: items.length,
    __listCompleted: 0,
    __listResults: [],
    ...(priorData?.__alignedListResults !== undefined ? { __alignedListResults: undefined } : {}),
    // Each iteration writes its own row (`writeListResultMeta`); a new batch starts empty.
    __listResultMeta: [],
    // A render's row stamps are written with the batch; none from an earlier one.
    __listResultStamps: undefined,
    // Nor an earlier batch's wallet refusals (emptied only where the node holds some).
    ...listWalletRefusalsPatch(undefined, priorData),
    __listInputs: [...items],
    __currentRunId: runId,
    // Signals the abandon-guard that N iterations share this node's single
    // `currentJobId` slot, so the single-job match is meaningless — never
    // abandon mid-fan-out. Cleared in the finally below (even on throw).
    __listRunning: true,
  });

  let completedCount = 0;
  let failedCount = 0;
  const cancelRef = { cancelled: false };

  const tasks = items.map((item, i) => async () => {
    if (ctx.isWorkflowStale() || cancelRef.cancelled) {
      throw new Error("Cancelled");
    }

    const freshNode = useWorkflowStore
      .getState()
      .nodes.find((n) => n.id === node.id);
    if (!freshNode) throw new Error("Node removed");

    const providerOverride = decodeProviderItem(item);
    // An empty driving cell (a row another column keeps alive) overrides nothing.
    const isRepeat = providerOverride !== undefined || item === REPEAT_PLACEHOLDER || item.trim().length === 0;
    // The run's words. An item that is a file where its list is wired is no words:
    // the resolver places it, on that input. The same rule as the server's override.
    const lane = { type: String(node.type), handle: fanOut ? fanOut.targetHandle : "prompt" };
    const isFile = !isRepeat && isFanOutUrlItem(item) && linkLandsAs(item, lane, true).file !== undefined;
    const isPrompt = !isRepeat && !isFile && (!fanOut || fanOutTextFeedsPrompt(node.type, fanOut.targetHandle));
    const listRowIndex = fanOut?.rows[i];

    // For provider-fanout iterations, swap data.provider for this run only.
    // The clone is shallow on data; the original store node is untouched.
    const iterationNode: WorkflowNode = providerOverride
      ? patchNodeData(freshNode, { provider: providerOverride })
      : freshNode;

    // executeNode now returns the output string directly. `i` stays the
    // iteration's identity; the inputs are resolved on the iteration's ROW,
    // passed as its own argument (NOT on ctx — ctx flows into everything the
    // node executes, e.g. the children of a Sub-Workflow, and the row must not).
    // Without a row (repeat-only / provider-only runs, direct callers) the call
    // is exactly what it has always been.
    const prompt = isPrompt ? item : undefined;
    const iterationCtx: ExecutionContext = proTakes ? {
      ...ctx,
      onMediaTake: (nodeId, take) => { if (nodeId === node.id) proTakes[i] = take; },
    } : ctx;
    const result = await (listRowIndex === undefined
      ? executeNode(iterationNode, iterationCtx, prompt, i, runId)
      : executeNode(iterationNode, iterationCtx, prompt, i, runId, undefined, listRowIndex, undefined, fanOut?.wireIds));

    completedCount++;
    useWorkflowStore.getState().updateNodeData(node.id, {
      __listCompleted: completedCount + failedCount,
    });

    return { index: i, value: result || "" };
  });

  // The batch holds every item's toast: a failed item a deployment's wallet declined, offering a
  // step or saying why, is told once for the batch, as it ends (offerNodeWalletStep).
  let walletToastCarrier: unknown;
  // How the batch ended, as its terminal write says: undefined when it threw before that write.
  let batchEnd: "failed" | "completed" | undefined;
  setSuppressToasts(true);
  try {
    const settled = await settledWithLimit(
      tasks,
      MAX_PARALLEL_ITERATIONS,
      cancelRef,
    );

    // Assemble results in original index order
    const results: string[] = new Array(items.length).fill("");
    // Toasts are muted for the batch, so the node's summary has to say why.
    let firstReason: string | undefined;
    // The provider's words about that same failure, shown under the summary.
    let firstWords: string | undefined;
    // The items that never ran (`settled` is task-aligned: slot i is item i).
    const cancelledRows = new Set<number>();
    for (const [slot, entry] of settled.entries()) {
      if (entry.status === "fulfilled") {
        results[entry.value.index] = entry.value.value;
      } else {
        failedCount++;
        if (isCancellation(entry.reason)) cancelledRows.add(slot);
        const itemReason = failureReason(entry.reason);
        if (firstReason === undefined && itemReason !== undefined) {
          firstReason = itemReason;
          firstWords = caughtErrorWords(entry.reason).errorDetail;
        }
        // Cancel remaining on first non-cancellation failure
        if (!cancelRef.cancelled) {
          cancelRef.cancelled = true;
        }
      }
    }

    // poll-job.ts prepends each iteration in completion order during fan-out.
    // The final write below overwrites that with list-index order — keeping
    // each iteration's OWN result as the poll landed it (its real job id,
    // thumbnail and a render's stamps). The history was emptied when the batch
    // started, so every entry there is this batch's. Only an iteration whose
    // lane wrote no result (an inline node) gets a synthetic id.
    const batchTimestamp = new Date().toISOString();
    const landed = new Map<string, GeneratedResult>();
    const landedData = useWorkflowStore.getState().nodes.find((n) => n.id === node.id)?.data as Record<string, unknown> | undefined;
    const landedResults = landedData?.generatedResults as readonly GeneratedResult[] | undefined;
    for (const r of landedResults ?? []) if (r.url && !landed.has(r.url)) landed.set(r.url, r);
    const landedRows = results.map((url, i) => proTakes ? proTakes[i] : landed.get(url));
    const batchResults: GeneratedResult[] = results
      .map((url, i) =>
        url
          ? {
              ...landedRows[i],
              url,
              timestamp: batchTimestamp,
              jobId: landedRows[i]?.jobId ?? `iter-${runId}-${i}`,
            }
          : null,
      )
      .filter((r): r is GeneratedResult => r !== null);

    // An all-or-nothing type (UGC Clip) fails on ONE failed item (spec R17);
    // every other type keeps the partial list unless every item failed.
    const batchFailed =
      failedCount === items.length ||
      (failedCount > 0 && FAN_OUT_ALL_OR_NOTHING_TYPES.has(node.type as string));
    // The items a deployment's wallet declined, row by row; a failed batch says on its node what
    // the wallet said, as a failed single run does (its strip), and one that completed holds none.
    const rowRefusals = listWalletRefusalsOfSettled(settled);
    const nodeRefusal = batchFailed ? listNodeWalletRefusal(rowRefusals) : undefined;
    walletToastCarrier = walletToastCarrierOf(settled);
    batchEnd = batchFailed ? "failed" : "completed";

    useWorkflowStore.getState().updateNodeData(node.id, {
      executionStatus: batchFailed ? "failed" : "completed",
      __listTotal: items.length,
      __listCompleted: completedCount + failedCount,
      __listResults: results,
      ...resultsByRow(results, fanOut?.rows),
      // A render's row stamps, row-aligned with __listResults (`fanOutRowStamps`).
      __listResultStamps: stampsRows ? fanOutRowStamps(node.type, results, landedRows, rowSent, cancelledRows) : undefined,
      // The items a deployment's wallet declined say why on their holes (written only when one did).
      ...listWalletRefusalsPatch(rowRefusals, undefined),
      // Named only when it says something, or to take away one an item's poll wrote on the node.
      ...(nodeRefusal ? { walletRefusal: nodeRefusal } : landedData?.walletRefusal !== undefined ? { walletRefusal: undefined } : {}),
      __listInputs: [...items],
      generatedResults: [...batchResults, ...preBatchHistory],
      activeResultIndex: 0,
      // A node unit's side outputs (a split image's layers and their data): each
      // take keeps its own row's, as its poll landed it; the node's fields hold
      // every row's, row-aligned with __listResults — what a wire from a side
      // pip reads after the batch, as on the server (unitSideBatchFields).
      ...unitSideBatchFields(node.type, landedRows),
      // Fan-out window closes atomically with the terminal status write, so the
      // abandon-guard resumes normal single-job matching the moment the batch
      // settles. (The finally below is a defensive backstop for the throw path.)
      __listRunning: false,
      errorMessage:
        failedCount > 0
          ? `${completedCount}/${items.length} succeeded, ${failedCount} failed${firstReason ? ` — ${firstReason}` : ""}`
          : undefined,
      // Named always, so an earlier run's words never stay under this summary.
      errorDetail: firstWords,
      // UGC Clip fanned out over its tickets: the batch is this canvas run, so it is stamped as
      // one (on the server's clock) — a reopen then tells its takes from an older or a newer run's
      // (lib/ugc-run-patch.ts). Only once a take landed: a batch that landed none leaves the node's
      // older take, and the stamp it came with, as they were.
      ...(node.type === UGC_NEWER_TAKE_WINS_TYPE && results.some(Boolean) ? ugcCanvasRunMark(node.id) : {}),
    });
  } finally {
    setSuppressToasts(false);
    // Told even when the wallet only said why: the items' own toasts, which would have said it, were held.
    // A batch that completed says, as a server run does, that some of its items did not run; one that
    // failed, that the node failed.
    if (walletToastCarrier !== undefined) {
      if (batchEnd === "completed") offerPartWalletStepOnce(node, walletRefusalOf(walletToastCarrier), runId, { reasonAlone: true });
      else offerNodeWalletStep(node, walletToastCarrier, runId, { reasonAlone: true });
    }
    // Backstop: if the try threw before the terminal write above (e.g. an
    // unexpected error mid-assembly), the fan-out flag could still be `true`.
    // Clear it only in that case so a normal success/fail run doesn't emit a
    // redundant trailing write (which would also displace the terminal-status
    // write as the "last" call other code/tests rely on).
    const stillRunning = (
      useWorkflowStore.getState().nodes.find((n) => n.id === node.id)
        ?.data as Record<string, unknown> | undefined
    )?.__listRunning;
    if (stillRunning) {
      useWorkflowStore.getState().updateNodeData(node.id, { __listRunning: false });
    }
  }
}

// --- Post-execution: expand loop results into separate pipelines ---

const VIDEO_TYPES = new Set([
  "image-to-video",
  "video-to-video",
  "text-to-video",
  "generate-video",
  "video-upscale",
  "video-depth",
  "motion-transfer",
  "lip-sync",
  "suno-music-video",
  "combine-videos",
  "render-video",
]);

const AUDIO_TYPES = new Set([
  "text-to-speech",
  "generate-music",
  "text-to-audio",
  "audio-isolation",
  "text-to-dialogue",
  "suno-generate",
  "suno-cover",
  "suno-extend",
  "suno-separate",
]);

function getOutputUrlField(nodeType: string): string {
  if (VIDEO_TYPES.has(nodeType)) return "generatedVideoUrl";
  if (AUDIO_TYPES.has(nodeType)) return "generatedAudioUrl";
  return "generatedImageUrl";
}

/**
 * After list execution, expand multi-result pipeline nodes into separate
 * visual clones so each iteration has its own node on the canvas.
 */
export function expandLoopResults(): void {
  const { nodes, edges } = useWorkflowStore.getState();

  const multiResultNodes = nodes.filter((n) => {
    const d = n.data as Record<string, unknown>;
    const results = d.__listResults as string[] | undefined;
    return results && results.length > 1;
  });
  if (multiResultNodes.length === 0) return;

  // Build adjacency: source -> [target edges]
  const downstreamEdges = new Map<string, typeof edges>();
  for (const edge of edges) {
    const list = downstreamEdges.get(edge.source) ?? [];
    list.push(edge);
    downstreamEdges.set(edge.source, list);
  }

  // Walk downstream from each multi-result node to find the full pipeline chain.
  const multiResultIds = new Set(multiResultNodes.map((n) => n.id));
  const visited = new Set<string>();
  const chains: WorkflowNode[][] = [];

  for (const startNode of multiResultNodes) {
    if (visited.has(startNode.id)) continue;
    const chain: WorkflowNode[] = [];
    const queue = [startNode];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current.id)) continue;
      visited.add(current.id);
      chain.push(current);
      for (const edge of downstreamEdges.get(current.id) ?? []) {
        if (multiResultIds.has(edge.target) && !visited.has(edge.target)) {
          const targetNode = nodes.find((n) => n.id === edge.target);
          if (targetNode) queue.push(targetNode);
        }
      }
    }
    if (chain.length > 0) chains.push(chain);
  }

  if (chains.length === 0) return;

  // List source types should NOT be cloned or removed
  const LIST_SOURCE_TYPES = new Set(["split-text", "list"]);
  const cloneableNodeIds = new Set(
    chains
      .flat()
      .filter((n) => !LIST_SOURCE_TYPES.has(n.type as string))
      .map((n) => n.id),
  );
  const resultCount = (chains[0][0].data as Record<string, unknown>)
    .__listResults as string[];
  if (!resultCount) return;

  const newNodes: WorkflowNode[] = [];
  const newEdges: typeof edges = [];

  for (const chain of chains) {
    const iterCount = (
      (chain[0].data as Record<string, unknown>).__listResults as string[]
    ).length;

    for (let i = 0; i < iterCount; i++) {
      for (const node of chain) {
        if (LIST_SOURCE_TYPES.has(node.type as string)) continue;
        const d = node.data as Record<string, unknown>;
        const listResults = (d.__listResults as string[]) ?? [];
        const listInputs = (d.__listInputs as string[]) ?? [];
        const resultUrl = listResults[i] ?? "";
        const inputText = listInputs[i] ?? "";
        const outputField = getOutputUrlField(node.type as string);

        const cloneData: Record<string, unknown> = { ...d };
        if (resultUrl) {
          cloneData.generatedResults = [
            {
              url: resultUrl,
              timestamp: new Date().toISOString(),
              jobId: "",
            },
          ];
          cloneData[outputField] = resultUrl;
          cloneData.activeResultIndex = 0;
        }
        if (inputText && !inputText.startsWith("http")) {
          cloneData.prompt = inputText;
        }
        const baseLabel = (d.label as string) || (node.type as string);
        cloneData.label = `${baseLabel} #${i + 1}`;
        cloneData.executionStatus = resultUrl ? "completed" : "failed";
        cloneData.__expandedClone = true;
        cloneData.__expandedFrom = node.id;
        delete cloneData.__listResults;
        delete cloneData.__listInputs;
        delete cloneData.__listTotal;
        delete cloneData.__listCompleted;

        newNodes.push(
          withNodeFields(withNodeData(node, cloneData), {
            id: `${node.id}_iter_${i}`,
            position: { x: node.position.x, y: node.position.y + i * 220 },
          }),
        );
      }
    }
  }

  // Recreate edges between cloned pipeline nodes
  for (const edge of edges) {
    const sourceCloneable = cloneableNodeIds.has(edge.source);
    const targetCloneable = cloneableNodeIds.has(edge.target);

    if (sourceCloneable && targetCloneable) {
      const sourceNode = nodes.find((n) => n.id === edge.source);
      const iterCount = sourceNode
        ? ((
            (sourceNode.data as Record<string, unknown>).__listResults as
              | string[]
              | undefined
          )?.length ?? 0)
        : 0;
      for (let i = 0; i < iterCount; i++) {
        newEdges.push({
          ...edge,
          id: `${edge.id}_iter_${i}`,
          source: `${edge.source}_iter_${i}`,
          target: `${edge.target}_iter_${i}`,
        });
      }
    } else if (!sourceCloneable && targetCloneable) {
      const targetNode = nodes.find((n) => n.id === edge.target);
      const iterCount = targetNode
        ? ((
            (targetNode.data as Record<string, unknown>).__listResults as
              | string[]
              | undefined
          )?.length ?? 0)
        : 0;
      for (let i = 0; i < iterCount; i++) {
        newEdges.push({
          ...edge,
          id: `${edge.id}_iter_${i}`,
          target: `${edge.target}_iter_${i}`,
        });
      }
    }
  }

  // Hide original pipeline nodes
  const finalNodes = nodes.map((n) => {
    if (!cloneableNodeIds.has(n.id)) return n;
    return { ...n, hidden: true };
  });

  useWorkflowStore.setState({
    nodes: [...finalNodes, ...newNodes],
    edges: [...edges, ...newEdges],
    isDirty: true,
  });
}

/** One fan-out row's notes (UGC Clip), written by the iteration; reset at batch start. */
export function writeListResultMeta(nodeId: string, index: number, meta: FanOutItemMeta): void {
  const store = useWorkflowStore.getState()
  const node = store.nodes.find((n) => n.id === nodeId)
  const prev = ((node?.data as Record<string, unknown> | undefined)?.__listResultMeta as FanOutItemMeta[] | undefined) ?? []
  const next = [...prev]
  next[index] = meta
  store.updateNodeData(nodeId, { __listResultMeta: next })
}
