import { isKling3Provider } from "./model-constants.js"
import { INPUT_FIELD_MAP as PRESENTATION_INPUT_MAP } from "./presentation-utils.js"

export interface ComponentHandle {
  id: string
  name: string
  type: "image" | "video" | "audio" | "text"
  required: boolean
  mediaPreview?: boolean
  fieldKey: string
}

export interface ExposedSetting {
  nodeId: string
  field: string
  label: string
  type: "select" | "text" | "number" | "toggle" | "aspect-ratio"
  allowedValues?: unknown[]
  /** Full option list with labels for select fields (preferred over allowedValues). */
  options?: Array<{ value: string; label: string }>
  defaultValue: unknown
  /**
   * Set when the setting is one of the node's quick settings (the editor's bottom-bar levers), or Lip Sync's
   * resolution: the node type, so the consuming workflow can render the same control, and the node's own lever
   * values its choices depend on (its model, Draft, …), so the control offers what that model takes. Never prompts
   * or results.
   */
  quick?: {
    nodeType: string
    context?: Record<string, string | number | boolean>
  }
}

export interface ComponentMetadata {
  inputs: ComponentHandle[]
  outputs: ComponentHandle[]
  exposedSettings: ExposedSetting[]
}

/** Maps input node types to their data field key for inputOverrides (derived from presentation-utils) */
export const INPUT_FIELD_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(PRESENTATION_INPUT_MAP).map(([k, v]) => [k, v.key]),
)

/** Separator used in component handle ids that target a specific port on a sub-workflow-input / sub-workflow-output node. */
export const HANDLE_PORT_SEPARATOR = "::"

/**
 * Split a component handle id of the form `nodeId` or `nodeId::portId`.
 * Returns the literal nodeId when no separator is present.
 */
export function parseHandleId(handleId: string): { nodeId: string; portId?: string } {
  const sep = handleId.indexOf(HANDLE_PORT_SEPARATOR)
  if (sep < 0) return { nodeId: handleId }
  const portId = handleId.slice(sep + HANDLE_PORT_SEPARATOR.length)
  return { nodeId: handleId.slice(0, sep), portId: portId || undefined }
}

/**
 * Apply a value for a component input handle to the inputOverrides map.
 *
 * - Plain handles (id = nodeId) write to `inputOverrides[nodeId][fieldKey]`,
 *   which the orchestrator shallow-merges into `node.data` at execution.
 * - Compound handles (id = nodeId::portId) write into
 *   `inputOverrides[nodeId].__injectedPortValues[portId]`, the slot that
 *   sub-workflow-input nodes read at runtime via output-extractor.
 *
 * Mutates the map in place so multi-port accumulation merges correctly when
 * iterating handles in a loop.
 */
export function applyHandleInputOverride(
  inputOverrides: Record<string, Record<string, unknown>>,
  handle: { id: string; fieldKey: string },
  value: unknown,
): void {
  const { nodeId, portId } = parseHandleId(handle.id)
  if (portId) {
    const existing = (inputOverrides[nodeId]?.__injectedPortValues as Record<string, unknown> | undefined) ?? {}
    inputOverrides[nodeId] = {
      ...inputOverrides[nodeId],
      __injectedPortValues: { ...existing, [portId]: value },
    }
  } else {
    inputOverrides[nodeId] = { ...inputOverrides[nodeId], [handle.fieldKey]: value }
  }
}

/**
 * Has a value already been recorded for this handle in the inputOverrides map?
 * Used to skip fallback wiring when an upstream connection already supplied
 * the input.
 */
export function isHandleInputWired(
  inputOverrides: Record<string, Record<string, unknown>>,
  handle: { id: string; fieldKey: string },
): boolean {
  const { nodeId, portId } = parseHandleId(handle.id)
  if (portId) {
    const injected = inputOverrides[nodeId]?.__injectedPortValues as Record<string, unknown> | undefined
    return injected?.[portId] !== undefined
  }
  return inputOverrides[nodeId]?.[handle.fieldKey] !== undefined
}

/** Maps output media types to NodeOutput field keys */
export const OUTPUT_FIELD_MAP: Record<string, string> = {
  image: "imageUrl",
  video: "videoUrl",
  audio: "audioUrl",
  text: "text",
}

/**
 * The settings a component's run sends: every value the component node stores,
 * less one nobody chose, where the run reads any value as a choice. A model sent
 * with the run is the only one it runs, a sound replaces the one the node holds
 * under another name, and a Kling 3.0 size replaces the node's quality
 * (`mergeNodeInputOverrides`). So a stored one equal to the value the component
 * was published with is left out, and the node keeps its own. In a workflow that
 * picked another model the size and the sound are settings like any other, and
 * are sent. The component's own estimate prices these values too.
 */
export function chosenComponentSettings(
  stored: Readonly<Record<string, unknown>>,
  settings: ReadonlyArray<ExposedSetting>,
): Record<string, unknown> {
  const chosen = { ...stored }
  for (const setting of settings) {
    const model = settings.find((s) => s.nodeId === setting.nodeId && s.field === "provider")
    const published = setting.quick?.context?.provider ?? model?.defaultValue
    if (setting.field === "resolution" ? !isKling3Provider(published as string | undefined) : !REPLACING_SETTINGS.has(setting.field)) continue
    const picked = model && setting.field !== "provider" ? stored[`${setting.nodeId}:provider`] : undefined
    const key = `${setting.nodeId}:${setting.field}`
    if (chosen[key] === setting.defaultValue && (picked === undefined || picked === published)) delete chosen[key]
  }
  return chosen
}

/** The settings whose value, sent with a run, replaces others the node holds. A Kling 3.0 size is one more. */
const REPLACING_SETTINGS: ReadonlySet<string> = new Set(["provider", "generateAudio"])

/**
 * Merge exposed settings into inputOverrides format.
 * exposedSettings is keyed by "nodeId:field" -> value on the component node data.
 * A model, a sound or a Kling 3.0 size nobody chose is not sent (`chosenComponentSettings`).
 *
 * Connected inputs (already present in inputOverrides) always take priority
 * over exposed settings for the same node+field combination.  This ensures
 * that mandatory upstream wires are never silently overwritten by stale
 * default / user-configured exposed-setting values.
 */
export function mergeExposedSettings(
  inputOverrides: Record<string, Record<string, unknown>>,
  exposedSettings: Record<string, unknown>,
  metadata: ComponentMetadata,
): Record<string, Record<string, unknown>> {
  const merged = { ...inputOverrides }
  const chosen = chosenComponentSettings(exposedSettings, metadata.exposedSettings)
  for (const setting of metadata.exposedSettings) {
    const key = `${setting.nodeId}:${setting.field}`
    const value = chosen[key]
    if (value !== undefined) {
      // Skip if a connected input already provided this field
      if (merged[setting.nodeId]?.[setting.field] !== undefined) continue
      merged[setting.nodeId] = { ...merged[setting.nodeId], [setting.field]: value }
    }
  }
  return merged
}
