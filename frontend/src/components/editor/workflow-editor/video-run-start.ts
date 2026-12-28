// @registry-lookup asks of the one node behind a wire whether its type is run (EXECUTABLE_TYPES.has)
/**
 * What a Generate Video run starts from (a frame, reference images or text) and
 * how often a run executes any node (`@/lib/run-counts`), over what the nodes
 * hold on the canvas: `graphRunsOf` (`@nodaro/render-rules`), the rule the
 * server's estimate reads. Every quote and every default size the editor shows
 * for a Generate Video reads it here.
 */
import { BROWSER_READING, graphRunsOf, isTeleportNodeType, savedStringList, SERVER_READING, type GraphRuns, type ListRead, type VideoRuns, type VideoRunStart, type VideoStartGraphNode, type VideoStartReaders } from "@nodaro/render-rules"
import { isListOutputHandle, ownsItsList, rendersLatestBatch } from "@nodaro/shared/nodes"
import { extractAllGeneratedResults, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import { editPlanOutputOf, unitSourceJsonOf } from "@/lib/edit-plan-saved-output"
import { pricedGraph, type PricedGraph } from "@/lib/priced-graph"
import { registerRunCounter } from "@/lib/run-counts"
import { RUN_WAITS_FOR_INPUT } from "@/lib/run-engine"
import { extractNodeOutput } from "./execution-graph"
import { heldNodeList } from "./node-input-resolver"
import { NO_RERUNS, RUN_READS_SAVED_CELLS, runsInBrowser } from "./priced-run"
import { EXECUTABLE_TYPES } from "./types"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

export { RUN_WAITS_FOR_INPUT }

/** Whether a priced view of a graph carries this mark on the node. */
const isMarked = ({ data }: VideoStartGraphNode, mark: string): boolean => (data as Record<string, unknown> | undefined)?.[mark] === true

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

/** What a list step takes in, in a server run, from a node that holds its results: the list of the last run, never every result it ever had, nor the parts of a recording. */
function gatheredOnServer(source: WorkflowNode, sourceHandle: string | null | undefined): readonly string[] | undefined {
  const { type, data } = source as { readonly type?: string; readonly data: Record<string, unknown> }
  const hasList = (savedStringList(data.__listResults)?.length ?? 0) > 0
  if (!hasList && (type === "split-media" || sourceHandle === "text")) return undefined
  const isHistory = !hasList && Array.isArray(data.generatedResults) && data.generatedResults.length > 0 && !ownsItsList(type) && !isListOutputHandle(type, sourceHandle)
  return isHistory ? undefined : heldNodeList(source, sourceHandle, "gathered")
}

/** The list a node hands on in a server run. */
function listOnServer(source: WorkflowNode, sourceHandle: string | null | undefined, read: ListRead): readonly string[] | undefined {
  if (isEmptyOnServer(source, sourceHandle) || (read === "column" && isOneInColumnOnServer(source, sourceHandle))) return undefined
  if (read === "gathered") return gatheredOnServer(source, sourceHandle)
  // The JSON of a render is listed by every result the node holds.
  if (read === "runs" && sourceHandle === "json" && rendersLatestBatch(source.type)) {
    const results = extractAllGeneratedResults(source.data as Record<string, unknown>)
    if (results) return results
  }
  return heldNodeList(source, sourceHandle, read === "row" ? "runs" : read)
}

/**
 * What each run knows of the nodes. A node's own Run is the browser's: every
 * other node hands on what the canvas holds. Any other run is the server's, a
 * run of this node alone too, which reads a few nodes another way: some hand
 * nothing on (`isEmptyOnServer`); a Telegram message is there by then
 * (`messageToCome`); the rows of a batch are the results its node holds (a
 * failed one is no row); and a List's column takes one item of some lists
 * (`isOneInColumnOnServer`). How each reads the wires is `RunEngineReading`.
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
      return onServer ? listOnServer(source, sourceHandle, read) : heldNodeList(source, sourceHandle, read)
    },
    filledBeforeRun: (source) => isMarked(source, RUN_WAITS_FOR_INPUT),
    clearsCells: (list) => !isMarked(list, RUN_READS_SAVED_CELLS),
    planOutputOf: editPlanOutputOf,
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
  return runsIn(nodes, edges, rerunIds).videoRuns(nodeId)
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
