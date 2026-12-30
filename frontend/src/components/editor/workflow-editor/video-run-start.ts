// @registry-lookup asks of the one node behind a wire whether its type is run (EXECUTABLE_TYPES.has)
/**
 * What a Generate Video run starts from (a frame, reference images or text) and
 * how many times its lists run it, over what the nodes hold on the canvas:
 * `graphRunsOf` (`@nodaro/render-rules`), the rule the server's estimate reads.
 * Every quote and every default size the editor shows for the node reads it here,
 * and so does the price of a run that sends frames and reference images together.
 */
import { BROWSER_READING, graphRunsOf, isTeleportNodeType, quotesFramesWithReferences, SERVER_READING, type GraphRuns, type NodeRuns, type VideoRuns, type VideoRunStart, type VideoStartGraphNode, type VideoStartReaders } from "@nodaro/render-rules"
import { isListOutputHandle } from "@nodaro/shared/nodes"
import { TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import { unitSourceJsonOf } from "@/lib/edit-plan-saved-output"
import { RUN_WAITS_FOR_INPUT } from "@/lib/run-engine"
import { extractNodeOutput } from "./execution-graph"
import { heldNodeList } from "./node-input-resolver"
import { NO_RERUNS, registerNodeRunsReader, RUN_READS_SAVED_CELLS, runsInBrowser } from "./priced-run"
import { EXECUTABLE_TYPES } from "./types"
import type { SceneNodeDataType, WorkflowEdge, WorkflowNode } from "@/types/nodes"

export { RUN_WAITS_FOR_INPUT }

/** Whether a priced view of a graph carries this mark on the node. */
const isMarked = ({ data }: VideoStartGraphNode, mark: string): boolean => (data as Record<string, unknown> | undefined)?.[mark] === true

/** The outputs the server reads nothing of: a frozen Teleport pair's (a live one is the wire behind it), a Preview's and a Scene's last frame. */
const isEmptyOnServer = ({ type }: VideoStartGraphNode, sourceHandle: string | null | undefined): boolean =>
  isTeleportNodeType(type) || type === "preview" || (type === "scene" && sourceHandle === "last_frame")

/** What a server run hands on of a Scene, which the canvas shows on no output of it: the picture it made, or the clip. */
function madeByScene({ type, data }: VideoStartGraphNode): string | undefined {
  if (type !== "scene") return undefined
  const { generatedResults, activeResultIndex, generatedImageUrl, generatedVideoResults, activeVideoResultIndex, generatedVideoUrl } = (data ?? {}) as Partial<SceneNodeDataType>
  return generatedResults?.[activeResultIndex ?? 0]?.url || generatedImageUrl || generatedVideoResults?.[activeVideoResultIndex ?? 0]?.url || generatedVideoUrl || undefined
}

/** What a server run finds in a Telegram trigger that shows no message: one will have started it. */
const messageToCome = ({ type }: VideoStartGraphNode): string | undefined =>
  type === TELEGRAM_TRIGGER_NODE_TYPE || type === TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE ? "a message" : undefined

/** The nodes whose list is a text split into parts, or the records of a scrape. */
const LISTS_BESIDE_ITS_RESULTS: ReadonlySet<string> = new Set(["split-text", "web-scrape", "meta-ads-scrape", "instagram-scrape"])

/** The lists a server run takes only the first item of into a List's column: those, and what one run made on an output of its own (the layers of a split image, the frames of a cut list). */
const isOneInColumnOnServer = (source: WorkflowNode, sourceHandle: string | null | undefined): boolean =>
  LISTS_BESIDE_ITS_RESULTS.has(source.type ?? "") || isListOutputHandle(source.type, sourceHandle) || unitSourceJsonOf(source, sourceHandle) !== undefined

/**
 * What each run knows of the nodes. A node's own Run is the browser's: every
 * other node hands on what the canvas holds. Any other run is the server's, a
 * run of this node alone too, which reads a few nodes another way: some hand
 * nothing on (`isEmptyOnServer`); a Scene hands on what it made (`madeByScene`);
 * a Telegram message is there by then (`messageToCome`); the rows of a batch are
 * the results its node holds (a failed one is no row); and a List's column takes
 * one item of some lists (`isOneInColumnOnServer`). How each reads the wires is
 * `RunEngineReading`.
 */
function readersOf(onServer: boolean): VideoStartReaders {
  return {
    engine: onServer ? SERVER_READING : BROWSER_READING,
    makesOutput: (type) => EXECUTABLE_TYPES.has(type),
    heldOutput: (source, sourceHandle) => {
      if (onServer && isEmptyOnServer(source, sourceHandle)) return undefined
      return (onServer ? madeByScene(source) : undefined) ?? extractNodeOutput(source as WorkflowNode, sourceHandle ?? undefined) ?? (onServer ? messageToCome(source) : undefined)
    },
    heldList: (held, sourceHandle, read) => {
      const source = held as WorkflowNode
      if (onServer && (isEmptyOnServer(source, sourceHandle) || (read === "column" && isOneInColumnOnServer(source, sourceHandle)))) return undefined
      return heldNodeList(source, sourceHandle, onServer && read === "row" ? "runs" : read)
    },
    filledBeforeRun: (source) => isMarked(source, RUN_WAITS_FOR_INPUT),
    clearsCells: (list) => !isMarked(list, RUN_READS_SAVED_CELLS),
  }
}

interface GraphReader {
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[] | undefined
  readonly rerunIds: ReadonlySet<string>
  readonly runs: GraphRuns
}

/** The reader of the graph asked about last: the nodes of one canvas share its index, built once per change. */
let lastReader: GraphReader | undefined

function runsIn(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[] | undefined, rerunIds: ReadonlySet<string>): GraphRuns {
  if (!lastReader || lastReader.nodes !== nodes || lastReader.edges !== edges || lastReader.rerunIds !== rerunIds) {
    lastReader = { nodes, edges, rerunIds, runs: graphRunsOf(nodes, edges, rerunIds, readersOf(!runsInBrowser(rerunIds))) }
  }
  return lastReader.runs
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
  return runsIn(nodes, edges, rerunIds).videoRuns(nodeId)
}

// `types.ts` counts a node's runs, and may not import this module: it sits in the editor's import cycle.
registerNodeRunsReader((nodeId, nodes, edges, rerunIds): NodeRuns | undefined => runsIn(nodes, edges, rerunIds).nodeRuns(nodeId))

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
  return quotesFramesWithReferences(provider, video, (nodeId) => runsIn(nodes, edges, rerunIds).picturesSent(nodeId))
}
