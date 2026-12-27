import { REPEATABLE_NODE_TYPES, getEffectiveRepeatCount } from "@nodaro/shared/workflow"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { getListInputForNode } from "./node-input-resolver"

/** How many times one press of Run runs a node: once per item of a wired list, times its repeat count. A Run button shows its price times this. */
export function nodeRunCount(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): number {
  const listItems = getListInputForNode(node, nodes, edges)
  const repeats = REPEATABLE_NODE_TYPES.has(node.type ?? "") ? getEffectiveRepeatCount(node.data as Record<string, unknown>) : 1
  return (listItems ? listItems.length : 1) * repeats
}
