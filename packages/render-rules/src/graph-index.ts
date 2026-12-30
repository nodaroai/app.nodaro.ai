/**
 * What a rule reads of a whole graph, read once per graph: its nodes by their
 * id, its wires by the node they land on. Every image node of a canvas is
 * counted on each change of it, and an estimate prices node after node, so
 * neither may read the whole graph again for each of them.
 */
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { teleportOrigins } from "./teleport-bypass"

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
/** The nodes that stand in a Group, by the Group's id. */
const byGroup = oncePerGraph((nodes: readonly EstimateGraphNode[]): ReadonlyMap<string, readonly string[]> => {
  const members = new Map<string, string[]>()
  for (const { id, parentId } of nodes as ReadonlyArray<EstimateGraphNode & { readonly parentId?: unknown }>) {
    if (typeof parentId !== "string") continue
    const into = members.get(parentId)
    if (into) into.push(id)
    else members.set(parentId, [id])
  }
  return members
})
const NO_MEMBERS: readonly string[] = []
/** The ids of the nodes in a Group, in the graph's order. */
export const membersOf = (nodes: readonly EstimateGraphNode[]) => (id: string): readonly string[] => byGroup(nodes).get(id) ?? NO_MEMBERS

type WiresByTarget = Pick<ReadonlyMap<string, readonly FanOutGraphEdge[]>, "get">
/** Graphs that lack some wires into one node: read as the graph they were made of, but for that node. */
const shortened = new WeakMap<readonly FanOutGraphEdge[], () => WiresByTarget>()
const byTarget = oncePerGraph((edges: readonly FanOutGraphEdge[]): WiresByTarget => {
  const known = shortened.get(edges)
  if (known) return known()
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

/**
 * The wires of a graph without those into `nodeId` that `isGone` names: what a run
 * of the node reads that some of its lists bring nothing. Its index is that of
 * `edges`, so that a price asked once per kind of run does not sort them again.
 */
export function withoutWires<Edge extends { readonly target: string }>(edges: readonly Edge[], nodeId: string, isGone: (edge: Edge) => boolean): readonly Edge[] {
  const kept = edges.filter((edge) => edge.target !== nodeId || !isGone(edge))
  if (kept.length === edges.length) return edges
  shortened.set(kept as readonly unknown[] as readonly FanOutGraphEdge[], () => {
    const whole = byTarget(edges as readonly unknown[] as readonly FanOutGraphEdge[])
    const own = kept.filter((edge) => edge.target === nodeId) as readonly unknown[] as readonly FanOutGraphEdge[]
    return { get: (id) => (id === nodeId ? own : whole.get(id)) }
  })
  return kept
}

const behindPairs = oncePerGraph((_nodes: readonly unknown[]) => new WeakMap<object, ReturnType<typeof teleportOrigins>>())
/**
 * What stands behind each Teleport that the wires of a graph still name (`teleportOrigins`): one left out of the run
 * stands in its graph, and a run reads behind it. Each is walked once, however many wires leave it.
 */
export function teleportOriginsOf(nodes: readonly EstimateGraphNode[], edges: readonly FanOutGraphEdge[]): ReturnType<typeof teleportOrigins> {
  const byEdges = behindPairs(nodes)
  const known = byEdges.get(edges)
  if (known) return known
  const nodeOf = nodesOf(nodes)
  const originOf = teleportOrigins((id) => nodeOf(id)?.type, edges)
  byEdges.set(edges, originOf)
  return originOf
}
