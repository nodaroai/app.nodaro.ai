import { resolveFieldMappings as sharedResolve } from "@nodaro/shared/workflow"
import { PARAMETER_NODE_TYPES, getParameterValue } from "@nodaro/shared/catalogs"
import { settingsSourceForField } from "@nodaro/shared/nodes"
export { NODE_MAPPABLE_FIELDS } from "@nodaro/shared/nodes"
import { extractNodeOutput } from "./execution-graph"
import { behindTeleports, readsItsWire, wireReader } from "@/lib/wire-in-run"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"


export function resolveFieldMappings(
  data: Record<string, unknown>,
  nodes: ReadonlyArray<WorkflowNode>,
  upstreamText: string | undefined,
  mappableFieldNames: ReadonlyArray<string>,
  nodeId?: string,
  edges?: ReadonlyArray<WorkflowEdge>,
  /** The row of the list that makes this run: a mapped list is read there. */
  row?: number,
): Record<string, unknown> {
  const onWire = wireReader(nodes, edges ?? [], row)
  // The wire that sets the field being read, if one does: its own mode and range count.
  let wire: WorkflowEdge | undefined
  return sharedResolve(
    data,
    upstreamText,
    mappableFieldNames,
    (sourceNodeId, sourceHandle) => {
      // A field mapped to a Teleport reads the node behind the pair, a frozen one's too.
      const from = behindTeleports({ id: "", source: sourceNodeId, sourceHandle: sourceHandle ?? null, target: nodeId ?? "" }, { nodes, edges: edges ?? [] })
      if (!from) return undefined
      const { source: sourceNode, pip } = from
      // Field mappings on non-text targets (e.g. mapping a `framing` field to a
      // Framing node) need the bare picker value, not the rich prompt hint that
      // extractNodeOutput now returns for text consumers. Mirrors the backend
      // resolver in services/workflow-engine/resolve-field-mappings.ts.
      const sourceType = sourceNode.type ?? ""
      if (PARAMETER_NODE_TYPES.has(sourceType)) {
        return getParameterValue(sourceNode.data as Record<string, unknown>, sourceType)
      }
      const read: WorkflowEdge = wire ?? { id: "", source: sourceNodeId, sourceHandle: sourceHandle ?? null, target: nodeId ?? "" }
      if (row !== undefined || readsItsWire(read, sourceNode)) return onWire(read)
      // The wire's own output (a Router's route, a trigger's named output),
      // not the source's primary value. Mirrors the backend resolver.
      return extractNodeOutput(sourceNode, pip ?? undefined) ?? undefined
    },
    // A live edge into a `field-<key>` handle, or a Generation Settings node
    // wired into the node's Settings input for this field, wins over
    // fieldMappings/{} — the user explicitly wired this field, so route that
    // source's output to it.
    nodeId && edges
      ? (field) => {
          const edge = edges.find((e) => e.target === nodeId && e.targetHandle === `field-${field}`)
          wire = edge
          if (edge) return { sourceNodeId: edge.source, sourceHandle: edge.sourceHandle }
          const consumerType = nodes.find((n) => n.id === nodeId)?.type ?? ""
          return settingsSourceForField(nodeId, consumerType, field, edges, (id) => nodes.find((n) => n.id === id)?.type)
        }
      : undefined,
  )
}
