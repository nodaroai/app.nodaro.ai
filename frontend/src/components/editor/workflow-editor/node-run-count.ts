import { providersOfRun } from "@nodaro/render-rules"
import { REPEATABLE_NODE_TYPES, getEffectiveRepeatCount } from "@nodaro/shared/workflow"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { getListInputForNode } from "./node-input-resolver"

/** How many times one press of Run runs a node: once per item of a wired list, times its repeat count. A Run button shows its price times this. */
export function nodeRunCount(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): number {
  const listItems = getListInputForNode(node, nodes, edges)
  const repeats = REPEATABLE_NODE_TYPES.has(node.type ?? "") ? getEffectiveRepeatCount(node.data as Record<string, unknown>) : 1
  return (listItems ? listItems.length : 1) * repeats
}

/** The node, counted to run `runs` times, once per model it runs on (`providersOfRun`), else the node itself: each is priced on its own. */
export function providerVariants(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[], runs: number): WorkflowNode[] {
  return providersOfRun(node, nodes, edges, runs)
    ?.map((provider) => ({ ...node, data: { ...node.data, provider } }) as WorkflowNode) ?? [node]
}
