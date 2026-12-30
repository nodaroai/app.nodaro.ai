import { withSettingsWired } from "@nodaro/render-rules"
import { useMemo } from "react"
import { SETTINGS_INPUT_HANDLE, resolveWiredSettings, settingsInputFields, type SettingsInputProblem, type WiredSetting } from "@nodaro/shared/nodes"
import { getParameterValue } from "@nodaro/shared/catalogs"
import { carriedEdges } from "@/components/editor/workflow-editor/carried-edges"
import { useWorkflowStore } from "@/hooks/use-workflow-store"

export interface WiredSettingsView<D extends Readonly<Record<string, unknown>> = Record<string, unknown>> {
  /**
   * The node's data with each setting wired into Settings written in and fitted
   * to the model: what its controls show. Typed as the node's own data: a wired
   * value lands in one of the node's own fields, and nothing is removed.
   */
  readonly data: D
  /**
   * The node's data as its run reads it, for its price: `data`, and the settings
   * another node gives the run another way, mapped onto the node or wired into
   * the field's own input (`withSettingsWired`).
   */
  readonly priced: D
  readonly wired: readonly WiredSetting[]
  readonly problem?: SettingsInputProblem
  /** Each wired node's label, by id. */
  readonly labels: Readonly<Record<string, string>>
}

const NO_WIRED_SETTINGS = ""

/**
 * Each field a wired setting sets → the (localized) label of the node that
 * sets it — what a run strip or panel shows beside the fixed control. A
 * prompt-clause setting (Motion) sets no field, so it has no entry.
 */
export function wiredFieldSources(
  view: WiredSettingsView | undefined,
  localizeNode: (label: string) => string,
): ReadonlyMap<string, string> {
  return new Map(
    (view?.wired ?? []).flatMap((w) =>
      w.field ? [[w.field, localizeNode(view?.labels[w.sourceId] ?? w.sourceType)] as const] : [],
    ),
  )
}

/**
 * What a node with a Settings input runs with, for its chips, its run strip
 * and its price: the rules the workflow estimate and both run engines go
 * through, on the wires as they carry (a Teleport pair hands on what entered
 * it). The store subscription is a string of the nodes that give it a setting
 * and the values they hold, so an unrelated node or edge change does not
 * re-render the node.
 */
export function useWiredSettings<D extends Readonly<Record<string, unknown>>>(
  nodeId: string,
  nodeType: string,
  data: D,
): WiredSettingsView<D> {
  const key = useWorkflowStore((s) => {
    const fields = settingsInputFields(nodeType)
    if (fields.length === 0) return NO_WIRED_SETTINGS
    const inputs = [SETTINGS_INPUT_HANDLE, ...fields.map((field) => `field-${field}`)]
    const mappings = data.fieldMappings as Readonly<Record<string, { readonly sourceNodeId?: string } | undefined>> | undefined
    const given = [
      ...carriedEdges(s.nodes, s.edges).filter((e) => e.target === nodeId && inputs.includes(e.targetHandle ?? "")).map((e) => [e.targetHandle, e.source]),
      ...fields.map((field) => [field, mappings?.[field]?.sourceNodeId]).filter(([, sourceId]) => sourceId),
    ]
    return given.map(([input, sourceId]) => {
      const source = s.nodes.find((n) => n.id === sourceId)
      const sourceData = (source?.data ?? {}) as Record<string, unknown>
      return JSON.stringify([input, sourceId, source?.type, getParameterValue(sourceData, source?.type ?? ""), sourceData.label])
    }).join("|")
  })

  return useMemo(() => {
    if (key === NO_WIRED_SETTINGS) return { data, priced: data, wired: [], labels: {} }
    const { nodes, edges: drawn } = useWorkflowStore.getState()
    const edges = carriedEdges(nodes, drawn)
    const resolved = resolveWiredSettings(nodeId, nodeType, data, nodes, edges)
    const labels = Object.fromEntries(
      resolved.wired.map((w) => {
        const label = (nodes.find((n) => n.id === w.sourceId)?.data as { label?: unknown } | undefined)?.label
        return [w.sourceId, typeof label === "string" && label ? label : w.sourceType]
      }),
    )
    // resolveWiredSettings starts from a copy of `data` and only adds or
    // overwrites fields (applySettingsInput never removes one), so laying its
    // data over the node's own is the same object, typed as the node's data.
    return { ...resolved, data: { ...data, ...resolved.data }, priced: withSettingsWired({ id: nodeId, type: nodeType, data }, nodes, edges).data, labels }
    // `key` carries every value and label this reads from the store.
  }, [key, data, nodeId, nodeType])
}
