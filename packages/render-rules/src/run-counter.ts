/**
 * How often the nodes of a graph run in one run of it, and how many items a
 * wire hands a node that takes them all: the one count behind every estimate,
 * listing, quote and shown price, on the server and in the editor.
 *
 * A node runs as both engines plan it: once per value of the list
 * that holds the most of them (`node-run-lists.ts`), each as often as its Repeat
 * says, or once without a list. A node that ran several times hands on a value
 * of each run (`video-start-outputs.ts`), so the count goes on through the steps
 * after it. A node behind a clips plan that keeps no clip does not run. The
 * steps an estimate reads a use-case node as (`use-case-expand.ts`) all run in
 * each run of that node, and what a wire brings from it is the node's own.
 *
 * A graph is read once, and each of its outputs once, when a node after it is
 * first asked about. Several models on one node are priced apart
 * (`providersOfRun`, asked with this count).
 */
import type { FanOutGraphEdge } from "./clip-fan-out"
import { itemsBundled, listsRunning, listWireOf, nodeRunsBy, outputsListed, runListsOf, type NodeRuns } from "./node-run-lists"
import { dearestStartOf, groupsOf, valuesOnWire, type RunGroup } from "./run-groups"
import type { StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import type { VideoRunStart } from "./video-start-place"

export interface RunCounter {
  /** How often a node runs: 0 where nothing is left for it to run on. Undefined when the wires, or the node, are not known. */
  readonly nodeRuns: (nodeId: string | undefined) => NodeRuns | undefined
  /** How many items a wire hands the node it lands on in one of its runs: all that its list has on a Bundle, one on any other. */
  readonly itemsOnWire: (wire: FanOutGraphEdge) => number
  /** How often the list on a wire would run the node it lands on, were it the only one. */
  readonly runsOnWire: (wire: FanOutGraphEdge) => number
  /** What a wire gives the run on `row` (`RunGroup.row`): "" where its list is blank there. Undefined where each run gets no item of its own from it, or none that is known yet. */
  readonly valueOnWire: (wire: FanOutGraphEdge, row: number) => string | undefined
  /** The runs of a node by what they get, as far as a price can tell (`run-groups.ts`): they add up to `nodeRuns`. `alike` tells more of them apart, by their row. None when the node is not known, or does not run. */
  readonly groups: (nodeId: string, alike?: (row: number | undefined) => string) => readonly RunGroup[]
  /** The dearest start of a video's runs. For a node's default size and its menus only, never for a price: that is `groups`. */
  readonly dearestStart: (nodeId: string) => VideoRunStart | undefined
}

/** The counter of a graph whose wires are not known: each caller keeps its answer for that. */
export const NO_WIRES_COUNTED: RunCounter = { nodeRuns: () => undefined, itemsOnWire: () => 1, runsOnWire: () => 1, valueOnWire: () => undefined, groups: () => [], dearestStart: () => undefined }

/** The runs that are priced of a node. */
export function pricedRuns({ count, open }: NodeRuns): NodeRuns {
  return { count, open }
}

/** How often a node's own lists run it. */
function runsByLists(graph: StartGraph, node: VideoStartGraphNode): NodeRuns {
  if (graph.isStopped(node.id)) return { count: 0, open: false }
  graph.readBehind(outputsListed(graph, node))
  return pricedRuns(nodeRunsBy(listsRunning(graph, node), node))
}

/** How often a node runs, the steps of a use-case node in each run of that node. */
function runsIn(graph: StartGraph, nodeId: string | undefined): NodeRuns | undefined {
  const node = nodeId === undefined ? undefined : graph.nodeOf(nodeId)
  if (!node) return undefined
  const [own, useCase] = [runsByLists(graph, node), graph.useCaseOf(node.id)]
  if (!useCase) return own
  const each = runsByLists(graph, useCase)
  return { count: own.count * each.count, open: own.open || each.open }
}

/** `graphOf`: the graph, read when it is first asked for. A node's runs are counted once, however often they are asked for. */
export function runCounterOf(graphOf: () => StartGraph): RunCounter {
  const counted = new Map<string, NodeRuns>()
  const nodeRuns = (nodeId: string | undefined): NodeRuns | undefined => {
    const known = nodeId === undefined ? undefined : counted.get(nodeId)
    const runs = known ?? runsIn(graphOf(), nodeId)
    if (nodeId !== undefined && runs) counted.set(nodeId, runs)
    return runs
  }
  const onWires = new Map<FanOutGraphEdge, readonly (string | undefined)[]>()
  const grouped = new Map<string, readonly RunGroup[]>()
  /** Of a node that does not run too: what its runs would get. */
  const groupsIn = (nodeId: string, alike?: (row: number | undefined) => string): readonly RunGroup[] => {
    const [node, runs] = [graphOf().nodeOf(nodeId), nodeRuns(nodeId)]
    const known = alike ? undefined : grouped.get(nodeId)
    const groups = known ?? (node && runs ? groupsOf(graphOf(), node, runs.count, alike) : [])
    if (!alike) grouped.set(nodeId, groups)
    return groups
  }
  return {
    nodeRuns,
    groups: (nodeId, alike) => (nodeRuns(nodeId)?.count ? groupsIn(nodeId, alike) : []),
    dearestStart: (nodeId) => (graphOf().nodeOf(nodeId)?.type === "generate-video" ? dearestStartOf(groupsIn(nodeId)) : undefined),
    itemsOnWire: (drawn) => itemsBundled(graphOf(), drawn),
    valueOnWire: (drawn, row) => {
      const values = onWires.get(drawn) ?? valuesOnWire(graphOf(), graphOf().wireOf(drawn))
      onWires.set(drawn, values)
      return values[row % Math.max(1, values.length)]
    },
    runsOnWire: (drawn) => {
      const graph = graphOf()
      const wire = graph.wireOf(drawn)
      const [node, own] = [graph.nodeOf(wire.target), listWireOf(graph, wire)]
      if (!node || !own) return 1
      graph.readBehind(outputsListed(graph, node))
      return nodeRunsBy(runListsOf(graph, node.id, [own]), node).count
    },
  }
}
