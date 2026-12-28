/**
 * How often the nodes of a graph run in one run of it, and how many items a
 * wire hands a node that takes them all: the one count behind every estimate,
 * listing, quote and shown price, on the server and in the editor.
 *
 * A node runs as the engine that will make the run plans it
 * (`run-engine-reading.ts` says where the two part): once per value of the list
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
import { listsRunning, listWireOf, nodeRunsBy, outputsListed, runListsOf, type NodeRuns } from "./node-run-lists"
import type { StartGraph, VideoStartGraphNode } from "./video-start-outputs"
import { modeOf, picked, pricedCount, type Rows } from "./video-start-rows"

export interface RunCounter {
  /** How often a node runs: 0 where nothing is left for it to run on. Undefined when the wires, or the node, are not known. */
  readonly nodeRuns: (nodeId: string | undefined) => NodeRuns | undefined
  /** How many items a wire hands the node it lands on in one of its runs: all that its list has on a Bundle, one on any other. */
  readonly itemsOnWire: (wire: FanOutGraphEdge) => number
  /** How often the list on a wire would run the node it lands on, were it the only one. */
  readonly runsOnWire: (wire: FanOutGraphEdge) => number
}

/** The counter of a graph whose wires are not known: each caller keeps its answer for that. */
export const NO_WIRES_COUNTED: RunCounter = { nodeRuns: () => undefined, itemsOnWire: () => 1, runsOnWire: () => 1 }

/** The runs that are priced of a node. */
export function pricedRuns({ count, open }: NodeRuns): NodeRuns {
  return { count, open }
}

/**
 * The rows a Bundle brings. Out of a List they are the texts typed into its
 * first column, whichever the wire names, where the engine follows the wire's
 * mode. Where it does not, the List hands on its column row by row all the
 * same, one row to a run.
 */
function bundledOn(graph: StartGraph, { source, sourceHandle }: FanOutGraphEdge): Rows {
  const node = graph.nodeOf(source)
  if (node?.type === "list") return graph.engine.followsListModes ? graph.typedTexts(node) : []
  return graph.outputOf(source, sourceHandle).list("row") ?? []
}

/** How often a node's own lists run it. */
function runsByLists(graph: StartGraph, node: VideoStartGraphNode): NodeRuns {
  if (graph.isStopped(node.id)) return { count: 0, open: false }
  graph.readBehind(outputsListed(graph, node))
  return pricedRuns(nodeRunsBy(listsRunning(graph, node), node))
}

/** `graphOf`: the graph, read when it is first asked for. */
export function runCounterOf(graphOf: () => StartGraph): RunCounter {
  return {
    nodeRuns: (nodeId) => {
      const graph = graphOf()
      const node = nodeId === undefined ? undefined : graph.nodeOf(nodeId)
      if (!node) return undefined
      const [own, useCase] = [runsByLists(graph, node), graph.useCaseOf(node.id)]
      if (!useCase) return own
      const each = runsByLists(graph, useCase)
      return { count: own.count * each.count, open: own.open || each.open }
    },
    itemsOnWire: (drawn) => {
      if (modeOf(drawn) !== "all") return 1
      const graph = graphOf()
      const wire = graph.wireOf(drawn)
      // A run of a use-case node takes one item, whichever of its steps reads it.
      const useCase = graph.useCaseOf(wire.target)
      if (useCase && graph.useCaseOf(wire.source) !== useCase) return 1
      graph.readBehind([wire])
      return Math.max(1, pricedCount(picked(bundledOn(graph, wire), wire)))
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
