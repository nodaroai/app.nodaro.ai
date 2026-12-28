import { resolveFieldMappings as sharedResolve } from "@nodaro/shared/workflow"
import { PARAMETER_NODE_TYPES, getParameterValue } from "@nodaro/shared/catalogs"
import { settingsSourceForField } from "@nodaro/shared/nodes"
export { NODE_MAPPABLE_FIELDS } from "@nodaro/shared/nodes"
import { getPrimaryOutput } from "./output-extractor.js"
import { behindTeleports, readsItsWire, wireReader } from "./wire-in-run.js"
import { wireGraph } from "./wire-lists.js"
import type { NodeExecutionState, SimpleNode, SimpleEdge } from "./types.js"


export function resolveFieldMappings(
  data: Record<string, unknown>,
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: ReadonlyArray<SimpleNode>,
  upstreamText: string | undefined,
  mappableFieldNames: ReadonlyArray<string>,
  nodeId?: string,
  edges?: ReadonlyArray<SimpleEdge>,
  /** The row of the list that makes this run: a mapped list is read there. */
  row?: number,
  triggerData?: Record<string, unknown>,
): Record<string, unknown> {
  const graph = wireGraph([...allNodes], [...(edges ?? [])], nodeStates, triggerData)
  const onWire = wireReader([...allNodes], [...(edges ?? [])], nodeStates, row, triggerData)
  // The wire that sets the field being read, if one does: its own mode and range count.
  let wire: SimpleEdge | undefined
  return sharedResolve(
    data,
    upstreamText,
    mappableFieldNames,
    (namedId, namedHandle) => {
      // A field that names a Teleport reads the node behind the pair.
      const named = { id: "", source: namedId, target: nodeId ?? "", sourceHandle: namedHandle ?? null }
      const origin = behindTeleports(named, graph)
      const sourceNode = origin?.source
      const sourceNodeId = sourceNode?.id ?? namedId
      const sourceHandle = origin ? origin.sourceHandle : namedHandle
      const sourceType = sourceNode?.type ?? nodeStates[sourceNodeId]?.nodeType ?? ""

      // Parameter nodes don't execute — read value directly from data, bypass state.output.
      if (sourceNode && PARAMETER_NODE_TYPES.has(sourceType)) {
        return getParameterValue(sourceNode.data as Record<string, unknown>, sourceType)
      }

      const read = wire ?? named
      if (row !== undefined || readsItsWire(read, sourceNode)) return onWire(read)

      const state = nodeStates[sourceNodeId]
      if (!state?.output) return undefined
      // The wire's own output (a Router's route, a trigger's named output),
      // not the source's primary value.
      return getPrimaryOutput(state.output, sourceType, sourceHandle) ?? undefined
    },
    // A live edge into a `field-<key>` handle, or a Generation Settings node
    // wired into the node's Settings input for this field, wins over
    // fieldMappings/{} — mirrors the frontend resolver in
    // workflow-editor/resolve-field-mappings.ts.
    nodeId && edges
      ? (field) => {
          const edge = edges.find((e) => e.target === nodeId && e.targetHandle === `field-${field}`)
          wire = edge
          if (edge) return { sourceNodeId: edge.source, sourceHandle: edge.sourceHandle }
          const consumerType = allNodes.find((n) => n.id === nodeId)?.type ?? ""
          return settingsSourceForField(nodeId, consumerType, field, edges, (id) => allNodes.find((n) => n.id === id)?.type)
        }
      : undefined,
  )
}
