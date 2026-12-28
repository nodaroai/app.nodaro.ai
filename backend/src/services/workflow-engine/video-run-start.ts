/**
 * What a Generate Video node's run starts from, and how often the lists of a
 * node run it, over what the server reads of a graph (`graphRunsOf`,
 * `@nodaro/render-rules`; the editor's half is
 * `frontend/src/components/editor/workflow-editor/video-run-start.ts`): a node the run executes makes its
 * picture, any other hands on what the orchestrator seeds it with.
 */
import { graphRunsOf, SERVER_READING, videoWireSources, type FanOutGraphEdge, type GraphRuns, type VideoRuns, type VideoRunStart, type VideoStartGraphNode, type VideoStartReaders } from "@nodaro/render-rules"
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

/** The runs a server run makes of the nodes of a graph. */
export function serverRunsOf(
  nodes: readonly VideoStartGraphNode[],
  edges: readonly FanOutGraphEdge[] | undefined,
  /** The nodes the priced run executes. */
  rerunIds: ReadonlySet<string>,
  /** Whether a node's picture is added before the run starts (an app's user, a template's cloner), though it is empty now. */
  isFilledBeforeRun: (nodeId: string) => boolean = () => false,
  /** How many rows of words its user is taken to write in a List, in place of those it holds. */
  rowsToCome: (listId: string) => number | undefined = () => undefined,
): GraphRuns {
  return graphRunsOf(nodes, edges, rerunIds, { ...READERS, filledBeforeRun: (source) => isFilledBeforeRun(source.id), rowsToCome: (list) => rowsToCome(list.id) })
}

/** Those of each Generate Video node. */
export const serverVideoRunsOf = (...graph: Parameters<typeof serverRunsOf>): ((nodeId: string | undefined) => VideoRuns | undefined) =>
  serverRunsOf(...graph).videoRuns

/** What those runs start from: the dearest of their starts. */
export function videoRunStartsOf(...graph: Parameters<typeof serverRunsOf>): (nodeId: string | undefined) => VideoRunStart | undefined {
  const runsOf = serverVideoRunsOf(...graph)
  return (nodeId) => runsOf(nodeId)?.start
}

/** The nodes a picture on a wire into a Generate Video node may come from in a server run (`videoWireSources`). */
export const videoWireSourcesOf = (
  nodes: readonly VideoStartGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
): ((wire: FanOutGraphEdge) => Iterable<string>) => videoWireSources(nodes, edges, rerunIds, READERS)
