// @registry-lookup asks of the one node behind a wire whether its type is run (EXECUTABLE_TYPES.has)
/**
 * What a Generate Video run starts from (a frame, reference images or text) and
 * how often a run executes any node (`@/lib/run-counts`), over what the nodes
 * hold on the canvas: `graphRunsOf` (`@nodaro/render-rules`), the rule the
 * server's estimate reads. Every quote and every default size the editor shows
 * for a Generate Video reads it here, and so does the price of a run that sends
 * frames and reference images together.
 */
import { graphRunsOf, isTeleportNodeType, quotesFramesWithReferences, savedScenes, scenePicture, type GraphRuns, type VideoRuns, type VideoRunStart, type VideoStartGraphNode, type VideoStartReaders } from "@nodaro/render-rules"
import { TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import { editPlanOutputOf } from "@/lib/edit-plan-saved-output"
import { pricedGraph, type PricedGraph } from "@/lib/priced-graph"
import { outputListOf } from "@/lib/output-list"
import { registerRunCounter } from "@/lib/run-counts"
import { RUN_WAITS_FOR_INPUT, runPricedOf } from "@/lib/run-engine"
import { extractNodeOutput } from "./execution-graph"
import { NO_RERUNS, RUN_READS_SAVED_CELLS, runsInBrowser } from "./priced-run"
import { EXECUTABLE_TYPES } from "./types"
import type { SceneNodeDataType, WorkflowEdge, WorkflowNode } from "@/types/nodes"

export { RUN_WAITS_FOR_INPUT }

/** Whether a priced view of a graph carries this mark on the node. */
const isMarked = ({ data }: VideoStartGraphNode, mark: string): boolean => (data as Record<string, unknown> | undefined)?.[mark] === true

/** What a server run finds in a Telegram trigger that shows no message: one will have started it. */
const messageToCome = ({ type }: VideoStartGraphNode): string | undefined =>
  type === TELEGRAM_TRIGGER_NODE_TYPE || type === TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE ? "a message" : undefined

/** What a server run hands on of an older Scene by the pip its wire leaves from, which the canvas shows on no output of it: the picture it made, or the clip. */
function madeByScene({ type, data }: VideoStartGraphNode, pip: string | null | undefined): string | undefined {
  if (type !== "scene" || pip === "audio_track") return undefined
  const { generatedResults, activeResultIndex, generatedImageUrl, generatedVideoResults, activeVideoResultIndex, generatedVideoUrl } = (data ?? {}) as Partial<SceneNodeDataType>
  const picture = pip === "video" || pip === "composite_video" ? undefined : generatedResults?.[activeResultIndex ?? 0]?.url || generatedImageUrl
  const clip = pip === "last_frame" ? undefined : generatedVideoResults?.[activeVideoResultIndex ?? 0]?.url || generatedVideoUrl
  return picture || clip || undefined
}

/**
 * What each run knows of the nodes, which both engines read alike. A node's own
 * Run is the browser's. Any other run is the server's, a run of this node alone
 * too: by then a Telegram message is there (`messageToCome`), an older Scene hands
 * on what it made (`madeByScene`), and beside it goes the cast that a Scene names.
 */
function readersOf(onServer: boolean): VideoStartReaders {
  return {
    makesOutput: (type) => EXECUTABLE_TYPES.has(type),
    // Of a Teleport or a Preview left out of its run the server keeps nothing.
    heldOutput: (source, sourceHandle) => onServer && (isTeleportNodeType(source.type) || source.type === "preview") ? undefined : extractNodeOutput(source as WorkflowNode, sourceHandle ?? undefined) ?? (onServer ? madeByScene(source, sourceHandle) ?? messageToCome(source) : undefined),
    heldList: (source, sourceHandle, gatheredBy) => outputListOf(source as WorkflowNode, sourceHandle, { nodes: [source as WorkflowNode], edges: [], seen: new Map() }, gatheredBy),
    scenePicture: ({ data }, scene) => scenePicture(savedScenes((data ?? {}) as Record<string, unknown>)[scene]),
    filledBeforeRun: (source) => isMarked(source, RUN_WAITS_FOR_INPUT),
    clearsCells: (list) => !isMarked(list, RUN_READS_SAVED_CELLS),
    planOutputOf: editPlanOutputOf,
    sendsSceneCast: onServer,
  }
}

/** What each graph was read as, by the nodes a run of it executes: read once per change of the canvas, and not again while its nodes only move. */
const known = new WeakMap<PricedGraph, WeakMap<ReadonlySet<string>, GraphRuns>>()

function runsIn(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[] | undefined, rerunIds: ReadonlySet<string>): GraphRuns {
  const read = () => graphRunsOf(nodes, edges, rerunIds, readersOf(!runsInBrowser(rerunIds)))
  if (!edges) return read()
  const graph = pricedGraph(nodes, edges)
  const byRun = known.get(graph) ?? new WeakMap<ReadonlySet<string>, GraphRuns>()
  known.set(graph, byRun)
  const runs = byRun.get(rerunIds) ?? read()
  byRun.set(rerunIds, runs)
  return runs
}

/**
 * The runs of this node; undefined when the wires are not known. `rerunIds` are
 * the nodes the priced run executes, by the engine that runs them
 * (`priced-run.ts`); by default none, the node's own Run, which makes no image first.
 */
export function videoRuns(
  nodeId: string | undefined,
  nodes: readonly WorkflowNode[] | undefined = [],
  edges: readonly WorkflowEdge[] | undefined,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): VideoRuns | undefined {
  const runs = runsIn(nodes, edges, rerunIds).videoRuns(nodeId)
  // A price of one of its runs: what that one starts from.
  const priced = runs && nodes.find(({ id }) => id === nodeId)
  const start = priced && runPricedOf(priced)?.start
  return runs && start ? { ...runs, start } : runs
}

registerRunCounter(runsIn)

/** What the runs of this node start from (`videoRuns`): the dearest of their starts. */
export function videoRunStart(
  nodeId: string | undefined,
  nodes: readonly WorkflowNode[] | undefined = [],
  edges: readonly WorkflowEdge[] | undefined,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): VideoRunStart | undefined {
  return videoRuns(nodeId, nodes, edges, rerunIds)?.start
}

/**
 * Whether this node is quoted at the price of a run that sends its frames
 * together with reference images, on a model that has one for it
 * (`quotesFramesWithReferences`). Wires that are not known: yes, the dearer one.
 */
export function isQuotedForFramesWithReferences(
  provider: string | undefined,
  video: { readonly id: string; readonly type?: string; readonly data?: unknown },
  nodes: readonly WorkflowNode[] | undefined = [],
  edges: readonly WorkflowEdge[] | undefined,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): boolean {
  // A price of one of its runs: the pictures that one sends.
  const priced = nodes.find(({ id }) => id === video.id)
  const sent = priced && runPricedOf(priced)?.sent
  return quotesFramesWithReferences(provider, video, (nodeId) => sent ?? runsIn(nodes, edges, rerunIds).picturesSent(nodeId))
}
