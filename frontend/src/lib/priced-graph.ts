/**
 * The canvas as a price reads it before a run: its wires as they carry, a
 * Teleport pair being the wire behind it.
 *
 * It is the same object while its nodes only move or are selected. A drag
 * changes the store on every frame, and every node that shows a price asks
 * again. So it is not for what depends on where a node stands: a Group hands on
 * its members from top to bottom.
 */
import { bypassTeleports } from "@nodaro/render-rules"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

export interface PricedGraph {
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
}

/** The graph last read with these wires. */
const latest = new WeakMap<readonly WorkflowEdge[], { readonly nodes: readonly WorkflowNode[]; readonly graph: PricedGraph }>()

const isPricedTheSame = (node: WorkflowNode, was: WorkflowNode | undefined): boolean =>
  node === was || (node.id === was?.id && node.type === was.type && node.data === was.data && node.parentId === was.parentId)

export function pricedGraph(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): PricedGraph {
  const was = latest.get(edges)
  if (was?.nodes === nodes) return was.graph
  const isSame = was !== undefined && was.nodes.length === nodes.length && nodes.every((node, i) => isPricedTheSame(node, was.nodes[i]))
  const graph = isSame ? was.graph : { nodes, edges: bypassTeleports(nodes, edges) }
  latest.set(edges, { nodes, graph })
  return graph
}

/** `read`, asked once about each node of a graph. */
export function oncePerNode<Read>(read: (node: WorkflowNode, graph: PricedGraph) => Read): (node: WorkflowNode, graph: PricedGraph) => Read {
  const known = new WeakMap<PricedGraph, Map<string, { readonly data: WorkflowNode["data"]; readonly answer: Read }>>()
  return (node, graph) => {
    const answers = known.get(graph) ?? new Map<string, { readonly data: WorkflowNode["data"]; readonly answer: Read }>()
    known.set(graph, answers)
    const was = answers.get(node.id)
    if (was?.data === node.data) return was.answer
    const answer = read(node, graph)
    answers.set(node.id, { data: node.data, answer })
    return answer
  }
}
