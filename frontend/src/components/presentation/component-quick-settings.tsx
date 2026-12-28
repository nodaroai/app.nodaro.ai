import { mergeNodeInputOverrides, type ExposedSetting } from "@nodaro/shared/apps"
import { lipSyncResolutionChoices } from "@nodaro/shared/models"
import { LIP_SYNC_DEFAULT_PROVIDER } from "@nodaro/render-rules"
import {
  getQuickConfigs,
  quickConfigOptionValue,
  readQuickConfigValue,
  resolveQuickConfigOptions,
  type NodeQuickConfigControl,
  type QuickConfigControl,
} from "@/components/nodes/node-quick-configs"
import { videoSoundShown } from "@/lib/video-sound"
import type { WorkflowNode } from "@/types/nodes"
import { AutoCorrectContext } from "./auto-correct-context"
import { ConfigFieldRenderer } from "./config-field-renderer"
import { exposedOptionValue, type ResolvedExposableField } from "./exposable-fields"
import { findExposableField, patchAsRunValues } from "./helpers"
import { QuickFieldCard, type RunGraph } from "./quick-field-card"

type Primitive = string | number | boolean
const isPrimitive = (v: unknown): v is Primitive => typeof v === "string" || typeof v === "number" || typeof v === "boolean"

/**
 * The node's lever values a quick control's options, its read projection or the value it shows (`shown`: a Kling
 * 3.0 size by the node's quality) depend on: every key the control reads for them, plus the node's other
 * quick-control fields (a lever a sibling setting may change, e.g. the model). Primitive values only — a prompt or
 * a result never travels with a component.
 */
export function quickFieldContext(
  nodeType: string,
  control: QuickConfigControl,
  data: Record<string, unknown>,
): Record<string, Primitive> {
  const reads = new Set<string>()
  const proxy = new Proxy(data, {
    get(target, prop) {
      if (typeof prop === "string") reads.add(prop)
      return Reflect.get(target, prop)
    },
    has(target, prop) {
      if (typeof prop === "string") reads.add(prop)
      return Reflect.has(target, prop)
    },
  })
  resolveQuickConfigOptions({ ...control, nodeType }, proxy)
  control.shown?.(readQuickConfigValue(control, proxy), proxy)
  for (const sibling of getQuickConfigs(nodeType)) reads.add(sibling.field)
  const out: Record<string, Primitive> = {}
  for (const key of [...reads].sort()) {
    if (key === control.field) continue
    const v = data[key]
    if (isPrimitive(v)) out[key] = v
  }
  return out
}

/**
 * The ExposedSetting a component publishes for a strip-derived field. Its options (and typed allowed values) are
 * the strip's when they are the same for every model; otherwise the consuming card computes them, from `quick`.
 * An unset field publishes the value the node runs as.
 */
export function quickExposedSetting(
  field: ResolvedExposableField,
  node: { id: string; type: string; data?: Record<string, unknown> },
  label: string,
): ExposedSetting {
  const control = field.quick!
  const data = (node.data ?? {}) as Record<string, unknown>
  const nodeType = node.type
  const saved = data[field.key]
  // The value the run makes of the one the node holds, or of none, where it is another one (`shown`).
  const held = readQuickConfigValue(control, data)
  const made = control.shown?.(held, data) ?? held
  return {
    nodeId: node.id,
    field: field.key,
    label,
    type: "select",
    ...(field.options
      ? {
          options: field.options.map((o) => ({ value: o.value, label: o.label })),
          allowedValues: field.options.map((o) => exposedOptionValue(field, o.value)),
        }
      : {}),
    defaultValue: made !== held ? quickConfigOptionValue(control, made) : saved !== undefined ? saved : field.defaultValue,
    quick: { nodeType, context: quickFieldContext(nodeType, control, data) },
  }
}

/** Lip Sync's Resolution, the one hand-declared setting whose choices follow the node's model: its card is the app's own. */
const isLipSyncSize = (nodeType: string | undefined, field: string): boolean => nodeType === "lip-sync" && field === "resolution"

/** A video node's sound: published as its run makes it, which a node can hold under another name, or not at all. */
const isSound = (field: string): boolean => field === "generateAudio"

/** The ExposedSetting a component publishes for a field of a node; undefined for a hand-declared field the node leaves unset. */
export function componentSetting(
  field: ResolvedExposableField,
  node: { id: string; type: string; data?: Record<string, unknown> },
  label: string,
): ExposedSetting | undefined {
  if (field.quick) return quickExposedSetting(field, node, label)
  const defaultValue = isSound(field.key) ? videoSoundShown(node.type, node.data ?? {}) : node.data?.[field.key]
  if (defaultValue === undefined) return undefined
  const base = { nodeId: node.id, field: field.key, label, defaultValue }
  if (isLipSyncSize(node.type, field.key)) {
    const provider = (typeof node.data?.provider === "string" && node.data.provider) || LIP_SYNC_DEFAULT_PROVIDER
    const sizes = [...(lipSyncResolutionChoices(provider)?.values ?? [])]
    return { ...base, type: "select", allowedValues: sizes, options: sizes.map((r) => ({ value: r, label: r })), quick: { nodeType: node.type, context: { provider } } }
  }
  return {
    ...base,
    type: field.type === "slider" ? "number" : (field.type as ExposedSetting["type"]),
    allowedValues: field.options?.map((o) => exposedOptionValue(field, o.value)),
    options: field.options?.map((o) => ({ value: String(o.value), label: o.label })),
  }
}

/**
 * A component's settings with what its published nodes run at: the value each one shows until this workflow
 * chooses, and the lever values its card reads. A component published before its settings carried them (a Kling 3.0
 * node's quality, a Lip Sync node's model, a video node's sound) then shows what its run makes. The same array when
 * nothing differs.
 */
export function settingsOfPublishedNodes(settings: ExposedSetting[], nodes: ReadonlyArray<WorkflowNode>): ExposedSetting[] {
  const next = settings.map((s) => {
    const node = nodes.find((n) => n.id === s.nodeId)
    const field = findExposableField(node, s.field)
    const now = node?.type && field ? componentSetting(field, { id: node.id, type: node.type, data: node.data as Record<string, unknown> }, s.label) : undefined
    if (!now?.quick && !(now && isSound(s.field))) return s
    const was = s.quick?.context ?? {}
    const is = now.quick?.context ?? {}
    const same = s.defaultValue === now.defaultValue && s.quick?.nodeType === now.quick?.nodeType
      && Object.keys({ ...was, ...is }).every((k) => was[k] === is[k])
    return same ? s : { ...s, defaultValue: now.defaultValue, ...(now.quick ? { quick: now.quick } : {}) }
  })
  return next.some((s, i) => s !== settings[i]) ? next : settings
}

/** The quick control a published quick setting stands for, if this editor still offers it. */
function quickSettingControl(setting: ExposedSetting): NodeQuickConfigControl | undefined {
  if (!setting.quick) return undefined
  return getQuickConfigs(setting.quick.nodeType).find((c) => c.field === setting.field && c.exposable !== false && !c.needsGraph)
}

/** Whether a component's setting is drawn as the app's card ({@link ComponentQuickSetting}). */
export function hasAppCard(setting: ExposedSetting): boolean {
  return quickSettingControl(setting) !== undefined || isLipSyncSize(setting.quick?.nodeType, setting.field)
}

/**
 * The consuming workflow's card for a component's quick setting, or for Lip Sync's Resolution: the app card over
 * what the component's node runs at with this workflow's choices on top, so it offers what the component's
 * chosen model takes and snaps a value that model cannot take. A choice writes every published setting it
 * touches (a cleared one as null, which the run reads as "unset"); a lever the component did not publish is
 * left to the component's own saved value.
 */
export function ComponentQuickSetting({
  setting,
  settings,
  node,
  runGraph,
  values,
  onChange,
}: {
  readonly setting: ExposedSetting
  readonly settings: ReadonlyArray<ExposedSetting>
  /** The published node the setting is of. Until it is read the published values stand in for it, and the card corrects nothing by itself. */
  readonly node: WorkflowNode | undefined
  /** The graph the component's run executes (`componentRunGraphOf`), read with the published node: a video's size follows what the video starts from. */
  readonly runGraph?: RunGraph
  /** The setting values this workflow stores, keyed "nodeId:field". */
  readonly values: Readonly<Record<string, unknown>>
  readonly onChange: (changes: Record<string, unknown>) => void
}) {
  const nodeType = setting.quick?.nodeType
  if (!nodeType || !hasAppCard(setting)) return null
  const held = node?.data as Record<string, unknown> | undefined
  // The published values are what the component's own model makes of its node; another one picked here reads what the node holds.
  const picked = values[`${setting.nodeId}:provider`]
  const ownModel = !held || picked === undefined || picked === held.provider
  // The node's values, then this workflow's choices over them, merged as the component's run merges them.
  const published = new Set<string>()
  const saved: Record<string, unknown> = { ...(held ?? setting.quick?.context) }
  const chosen: Record<string, unknown> = {}
  for (const s of settings) {
    if (s.nodeId !== setting.nodeId) continue
    published.add(s.field)
    if (ownModel) saved[s.field] = s.defaultValue
    const value = values[`${s.nodeId}:${s.field}`]
    if (value !== undefined) chosen[s.field] = value
  }
  const nodeData = mergeNodeInputOverrides(nodeType, saved, chosen)
  const write = (patch: Record<string, unknown>) => {
    const changes: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(patchAsRunValues(patch))) {
      if (published.has(k)) changes[`${setting.nodeId}:${k}`] = v
    }
    if (Object.keys(changes).length > 0) onChange(changes)
  }
  const control = quickSettingControl(setting)
  return (
    <AutoCorrectContext.Provider value={held !== undefined}>
      {control ? (
        <QuickFieldCard
          control={control}
          nodeData={nodeData}
          nodeId={setting.nodeId}
          runGraph={runGraph}
          allowedValues={setting.options ? (setting.allowedValues as Array<string | number | boolean> | undefined) : undefined}
          customLabel={setting.label}
          onPatch={write}
        />
      ) : (
        <ConfigFieldRenderer
          nodeType={nodeType}
          field={setting.field}
          value={nodeData[setting.field]}
          nodeData={nodeData}
          customLabel={setting.label}
          onChange={(v) => write({ [setting.field]: v })}
          onPatch={write}
        />
      )}
    </AutoCorrectContext.Provider>
  )
}
