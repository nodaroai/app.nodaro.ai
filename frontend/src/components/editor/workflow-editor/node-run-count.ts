import { isUseCaseNodeType, providersOfRun } from "@nodaro/render-rules"
import { pricedGraph } from "@/lib/priced-graph"
import { runsOf } from "@/lib/run-counts"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { NO_RERUNS } from "./priced-run"
// It hands `runsOf` its reader when it loads.
import "./video-run-start"

/**
 * How many times one press of Run runs a node, which a Run button shows its
 * price times: once per item of the list that drives it, times its Repeat. A
 * use-case node's price has its runs counted in it already (`usecaseNodeCredits`).
 * Read on the wires as they carry (`pricedGraph`), and not again while nodes only move.
 */
export function nodeRunCount(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): number {
  if (isUseCaseNodeType(node.type)) return 1
  const graph = pricedGraph(nodes, edges)
  return runsOf(node, graph.nodes, graph.edges, NO_RERUNS)
}

/** The node, counted to run `runs` times, once per model it runs on (`providersOfRun`), else the node itself: each is priced on its own. */
export function providerVariants(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[], runs: number): WorkflowNode[] {
  return providersOfRun(node, nodes, edges, runs)
    ?.map((provider) => ({ ...node, data: { ...node.data, provider } }) as WorkflowNode) ?? [node]
}
