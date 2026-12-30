import { bypassTeleports, carriedFieldMappings } from "@nodaro/render-rules"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

let cached: { nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; carried: WorkflowEdge[] } | undefined

/**
 * The edges as they CARRY — a wire leaving a Teleport Receive re-pointed at the
 * node and pip feeding its Send (@nodaro/render-rules teleport-bypass.ts) —
 * memoized on the snapshot's arrays. Read-only: never write these back.
 */
export function carriedEdges(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): WorkflowEdge[] {
  if (cached && cached.nodes === nodes && cached.edges === edges) return cached.carried
  const carried = bypassTeleports(nodes, edges)
  cached = { nodes, edges, carried }
  return carried
}

let cachedNodes: { nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; carried: WorkflowNode[] } | undefined

/**
 * The nodes with every mapped field reading the node and pip behind a Teleport
 * Receive it names (`carriedFieldMappings`, @nodaro/render-rules), memoized like
 * the edges. A canvas without such a mapping keeps its own array. Read-only.
 */
export function carriedNodes(nodes: WorkflowNode[], edges: readonly WorkflowEdge[]): WorkflowNode[] {
  if (cachedNodes && cachedNodes.nodes === nodes && cachedNodes.edges === edges) return cachedNodes.carried
  const carried = carriedFieldMappings(nodes, edges) as WorkflowNode[]
  cachedNodes = { nodes, edges, carried }
  return carried
}
