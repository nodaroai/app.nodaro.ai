// @registry-lookup asks of the one node behind a wire whether its type is run (EXECUTABLE_TYPES.has)
/**
 * What a Generate Video run starts from (a frame, reference images or text) and
 * how many times its lists run it, over what the nodes hold on the canvas:
 * `videoRunsOf` (`@nodaro/render-rules`), the rule the server's estimate reads.
 * Every quote and every default size the editor shows for the node reads it here.
 */
import { BROWSER_READING, isTeleportNodeType, SERVER_READING, videoRunsOf, type VideoRuns, type VideoRunStart, type VideoStartGraphNode, type VideoStartReaders } from "@nodaro/render-rules"
import { isListOutputHandle } from "@nodaro/shared/nodes"
import { TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import { unitSourceJsonOf } from "@/lib/edit-plan-saved-output"
import { extractNodeOutput } from "./execution-graph"
import { heldNodeList } from "./node-input-resolver"
import { EXECUTABLE_TYPES, NO_RERUNS } from "./types"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/**
 * Set to true on a node of a PRICED VIEW of an app's graph, never stored or
 * sent: an input still empty, which the app's page waits for before it lets
 * the run start. The run will have it, so it is priced as filled.
 */
export const RUN_WAITS_FOR_INPUT = "__runWaitsForInput"

/** The outputs the server reads nothing of: a frozen Teleport pair's (a live one is the wire behind it), a Preview's and a Scene's last frame. */
const isEmptyOnServer = ({ type }: VideoStartGraphNode, sourceHandle: string | null | undefined): boolean =>
  isTeleportNodeType(type) || type === "preview" || (type === "scene" && sourceHandle === "last_frame")

/** What a server run finds in a Telegram trigger that shows no message: one will have started it. */
const messageToCome = ({ type }: VideoStartGraphNode): string | undefined =>
  type === TELEGRAM_TRIGGER_NODE_TYPE || type === TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE ? "a message" : undefined

/** The nodes whose list is a text split into parts, or the records of a scrape. */
const LISTS_BESIDE_ITS_RESULTS: ReadonlySet<string> = new Set(["split-text", "web-scrape", "meta-ads-scrape", "instagram-scrape"])

/** The lists a server run takes only the first item of into a List's column: those, and what one run made on an output of its own (the layers of a split image, the frames of a cut list). */
const isOneInColumnOnServer = (source: WorkflowNode, sourceHandle: string | null | undefined): boolean =>
  LISTS_BESIDE_ITS_RESULTS.has(source.type ?? "") || isListOutputHandle(source.type, sourceHandle) || unitSourceJsonOf(source, sourceHandle) !== undefined

/**
 * What each run knows of the nodes. One node's own Run is the browser's: every
 * other node hands on what the canvas holds. A run of more nodes is the
 * server's, which reads a few nodes another way: some hand nothing on
 * (`isEmptyOnServer`); a Telegram message is there by then (`messageToCome`);
 * the rows of a batch are the results its node holds (a failed one is no row);
 * and a List's column takes one item of some lists (`isOneInColumnOnServer`).
 * How each reads the wires is `RunEngineReading`. A whole run with only this
 * node to run is read as its own.
 */
function readersOf(onServer: boolean): VideoStartReaders {
  return {
    engine: onServer ? SERVER_READING : BROWSER_READING,
    makesOutput: (type) => EXECUTABLE_TYPES.has(type),
    heldOutput: (source, sourceHandle) => {
      if (onServer && isEmptyOnServer(source, sourceHandle)) return undefined
      return extractNodeOutput(source as WorkflowNode, sourceHandle ?? undefined) ?? (onServer ? messageToCome(source) : undefined)
    },
    heldList: (held, sourceHandle, read) => {
      const source = held as WorkflowNode
      if (onServer && (isEmptyOnServer(source, sourceHandle) || (read === "column" && isOneInColumnOnServer(source, sourceHandle)))) return undefined
      return heldNodeList(source, sourceHandle, onServer && read === "row" ? "runs" : read)
    },
    filledBeforeRun: (source) => (source.data as Record<string, unknown> | undefined)?.[RUN_WAITS_FOR_INPUT] === true,
  }
}

interface GraphReader {
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[] | undefined
  readonly rerunIds: ReadonlySet<string>
  readonly runsOf: (nodeId: string | undefined) => VideoRuns | undefined
}

/** The reader of the graph asked about last: the video nodes of one canvas share its index, built once per change. */
let lastReader: GraphReader | undefined

/**
 * The runs of this node; undefined when the wires are not known. `rerunIds` are
 * the nodes the priced run executes; by default none, one node's own Run, which
 * makes no image first.
 */
export function videoRuns(
  nodeId: string | undefined,
  nodes: readonly WorkflowNode[] | undefined = [],
  edges: readonly WorkflowEdge[] | undefined,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): VideoRuns | undefined {
  if (!lastReader || lastReader.nodes !== nodes || lastReader.edges !== edges || lastReader.rerunIds !== rerunIds) {
    lastReader = { nodes, edges, rerunIds, runsOf: videoRunsOf(nodes, edges, rerunIds, readersOf(rerunIds.size > 1)) }
  }
  return lastReader.runsOf(nodeId)
}

/** What the runs of this node start from (`videoRuns`): the dearest of their starts. */
export function videoRunStart(
  nodeId: string | undefined,
  nodes: readonly WorkflowNode[] | undefined = [],
  edges: readonly WorkflowEdge[] | undefined,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): VideoRunStart | undefined {
  return videoRuns(nodeId, nodes, edges, rerunIds)?.start
}
