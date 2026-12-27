/**
 * What a Generate Video node's run starts from, over what the server reads of
 * a graph (`videoRunStarts`, `@nodaro/render-rules`; the editor's half is
 * `frontend/src/components/editor/workflow-editor/video-run-start.ts`): a node the run executes makes its
 * picture, any other hands on what the orchestrator seeds it with.
 */
import { SERVER_READING, videoRunCount, videoRunsOf, type EstimateGraphNode, type FanOutGraphEdge, type VideoRuns, type VideoRunStart, type VideoStartGraphNode, type VideoStartReaders } from "@nodaro/render-rules"
import { runsInALevel } from "./execution-graph.js"
import { heldNodeOutput } from "./output-extractor.js"
import type { SimpleNode } from "./types.js"
import { heldNodeList } from "./wire-lists.js"

const simpleNode = (n: VideoStartGraphNode): SimpleNode => ({ id: n.id, type: n.type ?? "", data: (n.data ?? {}) as Record<string, unknown> })

const READERS: VideoStartReaders = {
  engine: SERVER_READING,
  makesOutput: runsInALevel,
  heldOutput: (source, sourceHandle) => heldNodeOutput(simpleNode(source), sourceHandle),
  heldList: (source, sourceHandle, read) => heldNodeList(simpleNode(source), sourceHandle, read),
}

/** The runs a server run makes of each Generate Video node of a graph. */
export function serverVideoRunsOf(
  nodes: readonly VideoStartGraphNode[],
  edges: readonly FanOutGraphEdge[] | undefined,
  /** The nodes the priced run executes. */
  rerunIds: ReadonlySet<string>,
  /** Whether a node's picture is added before the run starts (an app's user, a template's cloner), though it is empty now. */
  isFilledBeforeRun: (nodeId: string) => boolean = () => false,
  /** How many rows of words its user is taken to write in a List, in place of those it holds. */
  rowsToCome: (listId: string) => number | undefined = () => undefined,
): (nodeId: string | undefined) => VideoRuns | undefined {
  return videoRunsOf(nodes, edges, rerunIds, { ...READERS, filledBeforeRun: (source) => isFilledBeforeRun(source.id), rowsToCome: (list) => rowsToCome(list.id) })
}

/** What those runs start from: the dearest of their starts. */
export function videoRunStartsOf(...graph: Parameters<typeof serverVideoRunsOf>): (nodeId: string | undefined) => VideoRunStart | undefined {
  const runsOf = serverVideoRunsOf(...graph)
  return (nodeId) => runsOf(nodeId)?.start
}

/** How many times the run executes a node: a Generate Video node by the runs its lists make (`videoRunCount`), any other as `counted`. */
export function videoRunCounter(...graph: Parameters<typeof serverVideoRunsOf>): (node: EstimateGraphNode, counted: number) => number {
  const runsOf = serverVideoRunsOf(...graph)
  return (node, counted) => (node.type === "generate-video" ? videoRunCount(runsOf(node.id), counted) : counted)
}
