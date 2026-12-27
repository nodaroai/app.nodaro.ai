/**
 * `withWiredSettings` (`@nodaro/shared/nodes`), for a rule that asks it of node
 * after node of one graph. That one reads every node and every wire at each
 * call. Here the wires into a node, and the nodes it takes a setting from, are
 * found in an index made once per graph (`graph-index.ts`), and it is given
 * those alone: the only ones it reads.
 */
import { SETTINGS_INPUT_CONSUMERS, withWiredSettings } from "@nodaro/shared/nodes"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodesOf, wiresInto } from "./graph-index"

type SettingsGraph = Parameters<typeof withWiredSettings>

/** The nodes a node's fields are mapped from. */
function mappedFrom(data: unknown): readonly string[] {
  const { fieldMappings } = (data ?? {}) as { readonly fieldMappings?: Readonly<Record<string, { readonly sourceNodeId?: unknown } | null | undefined>> | null }
  return Object.values(fieldMappings ?? {}).flatMap((mapping) => (typeof mapping?.sourceNodeId === "string" ? [mapping.sourceNodeId] : []))
}

export function withSettingsWired<T extends SettingsGraph[0]>(node: T, nodes: SettingsGraph[1], edges: SettingsGraph[2]): T {
  if (!nodes || !edges || !node.id || !Object.hasOwn(SETTINGS_INPUT_CONSUMERS, node.type ?? "")) return node
  // A node with no id and a wire with no source, as an estimate may hold them, are found by none.
  const nodeOf = nodesOf(nodes as readonly EstimateGraphNode[])
  const wires = wiresInto(edges as readonly FanOutGraphEdge[])(node.id)
  const sources = new Set([...wires.map((wire) => wire.source), ...mappedFrom(node.data)])
  return withWiredSettings(node, [...sources].flatMap((id) => nodeOf(id) ?? []), wires)
}
