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

/** What is set on a wire. */
export const pickOf = (edge: SimpleEdge): WirePick | undefined => (edge.data ?? undefined) as WirePick | undefined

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
 * The reader of a step's wires in one run: with a row, the value of that row; in a
 * run that no list makes, what the source shows, as such a run always has.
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
    if (row !== undefined) return valueOnWire(edge, graph, row, unset)
    const source = graph.nodeById.get(edge.source)
    return source && (shownOutput(source, edge.sourceHandle, graph) || undefined)
  }
}

/** What one wire hands a step that takes a whole list in one run (`gatherWire`), with the node it leaves. */
export function gatheredOnWire(edge: SimpleEdge, graph: WireGraph, targetType: string, unset: WireDefault = "each"): (WireOrigin & { readonly taken: WireReading }) | undefined {
  const origin = behindTeleports(edge, graph)
  return origin && { ...origin, taken: gatherWire(outputListOf(origin.source, origin.sourceHandle, graph, targetType), pickOf(edge), targetType, unset) }
}
