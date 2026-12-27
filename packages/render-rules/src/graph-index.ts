/**
 * What a rule reads of a whole graph, read once per graph: its nodes by their
 * id, its wires by the node they land on. Every image node of a canvas is
 * counted on each change of it, and an estimate prices node after node, so
 * neither may read the whole graph again for each of them.
 */
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"

/** `read`, asked once about a graph's nodes or its wires. The same array is the same graph: no code changes one in place. */
export function oncePerGraph<Item, Read extends object>(read: (items: readonly Item[]) => Read): (items: readonly Item[]) => Read {
  const known = new WeakMap<readonly Item[], Read>()
  return (items) => {
    const what = known.get(items) ?? read(items)
    known.set(items, what)
    return what
  }
}

const NO_WIRES: readonly FanOutGraphEdge[] = []

/** Of two nodes with one id, the first is meant. */
const byId = oncePerGraph((nodes: readonly EstimateGraphNode[]): ReadonlyMap<string, EstimateGraphNode> => new Map(nodes.map((node) => [node.id, node] as const).reverse()))
const byTarget = oncePerGraph((edges: readonly FanOutGraphEdge[]): ReadonlyMap<string, readonly FanOutGraphEdge[]> => {
  const wires = new Map<string, FanOutGraphEdge[]>()
  for (const edge of edges) {
    const into = wires.get(edge.target)
    if (into) into.push(edge)
    else wires.set(edge.target, [edge])
  }
  return wires
})

/** The nodes of a graph by their id. */
export function nodesOf(nodes: readonly EstimateGraphNode[]): (id: string) => EstimateGraphNode | undefined {
  const known = byId(nodes)
  return (id) => known.get(id)
}

/** The wires that land on a node, in the graph's order. */
export function wiresInto(edges: readonly FanOutGraphEdge[]): (id: string) => readonly FanOutGraphEdge[] {
  const known = byTarget(edges)
  return (id) => known.get(id) ?? NO_WIRES
}
