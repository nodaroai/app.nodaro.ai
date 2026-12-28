/**
 * What one wire brings one run, for the steps that read their wires themselves
 * instead of taking what `resolveNodeInputs` placed. One rule with it: `readWire`
 * (@nodaro/render-rules) on the list that the wire's own output holds.
 */
import { gatherWire, listWireDefault, readWire, type WireDefault, type WirePick, type WireReading } from "@nodaro/render-rules"
import { isFanOutUrlItem } from "@nodaro/shared/workflow"

import { textAt } from "./node-ref-map.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "./types.js"
import { outputListOf, shownOutput, wireGraph, type WireGraph } from "./wire-lists.js"

/** A node that a wire leaves, and by which of its outputs. */
export interface WireOrigin {
  readonly source: SimpleNode
  readonly sourceHandle: string | null | undefined
}

/** The node a wire hands on, and its pip: through a Teleport pair that still stands, the one behind it. */
export function behindTeleports(edge: SimpleEdge, { nodeById, wiresInto }: WireGraph): WireOrigin | undefined {
  let source = nodeById.get(edge.source)
  let { sourceHandle } = edge
  const visited = new Set<string>()
  while (source && (source.type === "teleport-send" || source.type === "teleport-receive") && !visited.has(source.id)) {
    visited.add(source.id)
    const inEdge = wiresInto(source.id)[0]
    const upstream = inEdge && nodeById.get(inEdge.source)
    if (!upstream) break
    // The pip on the real source (a selector's "rest", a List's column), never the Teleport's own.
    sourceHandle = inEdge.sourceHandle
    source = upstream
  }
  return source && { source, sourceHandle }
}

/** Whether a wire brings something of its own in a run that no list makes: an item, a range or a Bundle set on it, a List's column, or what entered a Teleport pair. */
export const readsItsWire = (edge: SimpleEdge, source: SimpleNode | undefined): boolean =>
  source?.type === "list" || source?.type.startsWith("teleport-") === true || namesValues(pickOf(edge))

const namesValues = (pick: WirePick | undefined): boolean =>
  pick?.outputMode?.startsWith("item") === true || pick?.outputMode === "all" || pick?.selectorMode === "range" || pick?.selectorMode === "list"

/** What is set on a wire. */
export const pickOf = (edge: SimpleEdge): WirePick | undefined => (edge.data ?? undefined) as WirePick | undefined

/** The values a wire brings the run of `row`, each its own: several for a Bundle and a Group. Without a row, a wire on which nothing is set brings what its source shows. */
export function valuesOnWire(edge: SimpleEdge, graph: WireGraph, row: number | undefined): readonly string[] {
  if (row === undefined && !readsItsWire(edge, graph.nodeById.get(edge.source))) {
    const source = graph.nodeById.get(edge.source)
    const shown = source && shownOutput(source, edge.sourceHandle, graph)
    return shown ? [shown] : []
  }
  const origin = behindTeleports(edge, graph)
  if (!origin) return []
  const reading = readWire(outputListOf(origin.source, origin.sourceHandle, graph), pickOf(edge), listWireDefault(origin.source.type, origin.sourceHandle), row)
  if (reading.kind === "none") return []
  if (reading.kind === "values") return reading.values.filter(Boolean)
  const shown = shownOutput(origin.source, origin.sourceHandle, graph)
  return shown ? [shown] : []
}

/**
 * The value a wire brings the run of `row`; undefined where it brings none. What is
 * set on the wire counts, whatever its source shows; `unset` is how a wire is read
 * on which nothing is set, where the step has a way of its own.
 */
export function valueOnWire(edge: SimpleEdge, graph: WireGraph, row: number | undefined, unset?: WireDefault): string | undefined {
  const origin = behindTeleports(edge, graph)
  if (!origin) return undefined
  const { source, sourceHandle } = origin
  const reading = readWire(outputListOf(source, sourceHandle, graph), pickOf(edge), unset ?? listWireDefault(source.type, sourceHandle), row)
  if (reading.kind === "none") return undefined
  if (reading.kind === "shown") return (row !== undefined && source.type === "text-prompt" ? textAt(source, row, graph) : shownOutput(source, sourceHandle, graph)) || undefined
  // Of several files the first: their addresses in one string are none.
  if (reading.values.every(isFanOutUrlItem)) return reading.values[0]
  return reading.values.join(reading.scenes ? "\n" : ", ")
}

/**
 * The reader of a step's wires in one run: with a row, the value of that row. In a
 * run that no list makes, a wire with an item, a Bundle or a range set on it brings
 * that and a List the value of the wired column; any other wire what its source shows.
 */
export function wireReader(
  nodes: SimpleNode[],
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  row: number | undefined,
  triggerData?: Record<string, unknown>,
  unset?: WireDefault,
): (edge: SimpleEdge) => string | undefined {
  const graph = wireGraph(nodes, edges, nodeStates, triggerData)
  return (edge) => {
    const source = graph.nodeById.get(edge.source)
    if (row !== undefined || readsItsWire(edge, source)) return valueOnWire(edge, graph, row, row === undefined ? undefined : unset)
    return source && (shownOutput(source, edge.sourceHandle, graph) || undefined)
  }
}

/** What one wire hands a step that takes a whole list in one run (`gatherWire`), with the node it leaves. */
export function gatheredOnWire(edge: SimpleEdge, graph: WireGraph, targetType: string, unset: WireDefault = "each"): (WireOrigin & { readonly taken: WireReading }) | undefined {
  const origin = behindTeleports(edge, graph)
  return origin && { ...origin, taken: gatherWire(outputListOf(origin.source, origin.sourceHandle, graph, targetType), pickOf(edge), targetType, unset) }
}

/**
 * What each input port of a sub-workflow node gets in one run: the value of its own
 * wire, at the row when a list makes the run. The nodes inside have no row of it.
 */
export function subWorkflowPortValues(
  node: SimpleNode,
  graph: { nodes: SimpleNode[]; edges: SimpleEdge[]; nodeStates: Record<string, NodeExecutionState>; triggerData?: Record<string, unknown> },
  row?: number,
): Record<string, string> {
  const onWire = wireReader(graph.nodes, graph.edges, graph.nodeStates, row, graph.triggerData)
  const ports: Record<string, string> = {}
  for (const edge of graph.edges) {
    if (edge.target !== node.id || !edge.targetHandle?.startsWith("in_")) continue
    const port = edge.targetHandle.slice("in_".length)
    const value = ports[port] || onWire(edge)
    if (value) ports[port] = value
  }
  return ports
}
