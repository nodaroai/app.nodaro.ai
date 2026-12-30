/**
 * What one wire brings one run, for the steps that read their wires themselves
 * instead of taking what `resolveNodeInputs` placed. One rule with it: `readWire`
 * (@nodaro/render-rules) on the list that the wire's own output holds.
 */
import { listWireDefault, readWire, type WireDefault, type WirePick } from "@nodaro/render-rules"
import { isFanOutUrlItem } from "@nodaro/shared/workflow"

import { readNodeOutput, readWordsInRow } from "@/lib/node-output-reader"
import { outputListOf, type ListGraph } from "@/lib/output-list"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/** The node a wire hands on, and its pip: through a Teleport pair that still stands, the one behind it. */
export function behindTeleports(edge: WorkflowEdge, { nodes, edges }: Pick<ListGraph, "nodes" | "edges">): { readonly source: WorkflowNode; readonly pip: string | null | undefined } | undefined {
  let source = nodes.find((n) => n.id === edge.source)
  let pip = edge.sourceHandle
  const visited = new Set<string>()
  while (source && (source.type === "teleport-send" || source.type === "teleport-receive") && !visited.has(source.id)) {
    const half = source.id
    visited.add(half)
    const inEdge = edges.find((e) => e.target === half)
    const upstream = inEdge && nodes.find((n) => n.id === inEdge.source)
    if (!upstream) break
    // The pip on the real source (a selector's "rest", a List's column), never the Teleport's own.
    pip = inEdge.sourceHandle
    source = upstream
  }
  return source && { source, pip }
}

/**
 * The value a wire brings the run of `row`; undefined where it brings none. What is set on the wire counts, whatever
 * its source shows; `unset` is how a wire is read on which nothing is set, where the step has a way of its own.
 */
export function valueOnWire(edge: WorkflowEdge, graph: ListGraph, row: number | undefined, unset?: WireDefault): string | undefined {
  const from = behindTeleports(edge, graph)
  if (!from) return undefined
  const { source, pip } = from
  const reading = readWire(outputListOf(source, pip, graph), (edge.data ?? undefined) as WirePick | undefined, unset ?? listWireDefault(source.type ?? "", pip), row)
  if (reading.kind === "none") return undefined
  if (reading.kind === "shown") return (row !== undefined && source.type === "text-prompt" ? readWordsInRow(source, row, graph) : readNodeOutput(source, pip ?? undefined)) || undefined
  // Of several files the first: their addresses in one string are none.
  if (reading.values.every((value) => isFanOutUrlItem(value))) return reading.values[0]
  return reading.values.join(reading.scenes ? "\n" : ", ")
}

const namesValues = (pick: WirePick | undefined): boolean =>
  pick?.outputMode?.startsWith("item") === true || pick?.outputMode === "all" || pick?.selectorMode === "range" || pick?.selectorMode === "list"
/** Whether a wire brings something of its own in a run that no list makes: an item, a range or a Bundle set on it, a List's column, or what entered a Teleport pair. */
export const readsItsWire = (edge: WorkflowEdge, source: WorkflowNode | undefined): boolean =>
  source?.type === "list" || source?.type?.startsWith("teleport-") === true || namesValues((edge.data ?? undefined) as WirePick | undefined)

/**
 * The reader of a step's wires in one run: with a row, the value of that row. In a
 * run that no list makes, a wire with an item, a Bundle or a range set on it brings
 * that and a List the value of the wired column; any other wire what its source shows.
 */
export function wireReader(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], row: number | undefined, unset?: WireDefault): (edge: WorkflowEdge) => string | undefined {
  const graph: ListGraph = { nodes, edges, seen: new Map() }
  return (edge) => {
    const source = nodes.find((n) => n.id === edge.source)
    if (row !== undefined || readsItsWire(edge, source)) return valueOnWire(edge, graph, row, row === undefined ? undefined : unset)
    return source ? readNodeOutput(source, edge.sourceHandle ?? undefined) : undefined
  }
}
