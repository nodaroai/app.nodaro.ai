/**
 * `withWiredSettings` (`@nodaro/shared/nodes`), for a rule that asks it of node
 * after node of one graph. That one reads every node and every wire at each
 * call. Here the wires into a node, and the nodes it takes a setting from, are
 * found in an index made once per graph (`graph-index.ts`), and it is given
 * those alone: the only ones it reads.
 */
import { SETTINGS_INPUT_CONSUMERS, SETTINGS_INPUT_HANDLE, withWiredSettings } from "@nodaro/shared/nodes"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodesOf, wiresInto } from "./graph-index"
import { isTeleportNodeType } from "./teleport-bypass"

type SettingsGraph = Parameters<typeof withWiredSettings>

/** The nodes a node's fields are mapped from. */
function mappedFrom(data: unknown): readonly string[] {
  const { fieldMappings } = (data ?? {}) as { readonly fieldMappings?: Readonly<Record<string, { readonly sourceNodeId?: unknown } | null | undefined>> | null }
  return Object.values(fieldMappings ?? {}).flatMap((mapping) => (typeof mapping?.sourceNodeId === "string" ? [mapping.sourceNodeId] : []))
}

/** What a wire that still names a Teleport hands on: the node behind the pair, and its pip. A frozen pair stands in the graph, and a run reads its field behind it. */
function behindTeleport(from: string, pip: unknown, nodes: SettingsGraph[1], edges: SettingsGraph[2]): { readonly id: string; readonly pip: unknown } {
  const nodeOf = nodesOf(nodes as readonly EstimateGraphNode[])
  const into = wiresInto(edges as readonly FanOutGraphEdge[])
  const met = new Set<string>()
  let at = { id: from, pip }
  while (isTeleportNodeType(nodeOf(at.id)?.type) && !met.has(at.id)) {
    met.add(at.id)
    const wire = into(at.id)[0]
    if (!wire) break
    at = { id: wire.source, pip: wire.sourceHandle }
  }
  return isTeleportNodeType(nodeOf(at.id)?.type) ? { id: from, pip } : at
}

/** The node, with each field that is mapped onto a Teleport mapped onto what stands behind it. */
function withFieldsBehindTeleports<T extends SettingsGraph[0]>(node: T, nodes: SettingsGraph[1], edges: SettingsGraph[2]): T {
  const nodeOf = nodesOf(nodes as readonly EstimateGraphNode[])
  if (!mappedFrom(node.data).some((id) => isTeleportNodeType(nodeOf(id)?.type))) return node
  const data = node.data as { readonly fieldMappings: Readonly<Record<string, { readonly sourceNodeId?: unknown; readonly sourceHandle?: unknown } | null | undefined>> }
  const fieldMappings = Object.fromEntries(Object.entries(data.fieldMappings).map(([field, mapping]) => {
    if (typeof mapping?.sourceNodeId !== "string") return [field, mapping]
    const { id, pip } = behindTeleport(mapping.sourceNodeId, mapping.sourceHandle, nodes, edges)
    return [field, { ...mapping, sourceNodeId: id, sourceHandle: pip }]
  }))
  return { ...node, data: { ...data, fieldMappings } }
}

export function withSettingsWired<T extends SettingsGraph[0]>(node: T, nodes: SettingsGraph[1], edges: SettingsGraph[2]): T {
  if (!nodes || !edges || !node.id || !Object.hasOwn(SETTINGS_INPUT_CONSUMERS, node.type ?? "")) return node
  // A node with no id and a wire with no source, as an estimate may hold them, are found by none.
  const nodeOf = nodesOf(nodes as readonly EstimateGraphNode[])
  const wires = wiresInto(edges as readonly FanOutGraphEdge[])(node.id).map((wire) => {
    // The Settings input takes a node by its type, and a frozen pair is still a Teleport there: it brings nothing.
    if (wire.targetHandle === SETTINGS_INPUT_HANDLE || !isTeleportNodeType(nodeOf(wire.source)?.type)) return wire
    const { id, pip } = behindTeleport(wire.source, wire.sourceHandle, nodes, edges)
    return { ...wire, source: id, sourceHandle: pip as string | null | undefined }
  })
  const reads = withFieldsBehindTeleports(node, nodes, edges)
  const sources = new Set([...wires.map((wire) => wire.source), ...mappedFrom(reads.data)])
  return withWiredSettings(reads, [...sources].flatMap((id) => nodeOf(id) ?? []), wires)
}
