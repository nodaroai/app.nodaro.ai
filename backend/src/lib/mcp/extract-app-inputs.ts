/**
 * Normalize an app or component's input schema into a flat,
 * LLM-readable shape.
 *
 * Apps and components both ultimately accept inputs via
 * `inputOverrides: Record<nodeId, Record<fieldKey, value>>` — but that
 * shape leaks node-id implementation details to the LLM. Instead we
 * surface a flat keyed schema to `get_app_inputs` / `get_component_inputs`
 * and translate flat → nested at run time.
 *
 *   LLM sees:    { product_image: "https://...", tone: "energetic" }
 *   Server uses: { "node-1": { url: "https://..." }, "node-2": { tone: "energetic" } }
 *
 * Two source-of-truth shapes feed this:
 *  - Apps: `presentationSettings.inputItems` (PresentationItem[]) +
 *    `snapshot_nodes` (need to look up node type → field key + io type).
 *  - Components: `component_metadata.inputs` (already typed; pre-tagged
 *    with handle.id, handle.fieldKey, handle.type, handle.required).
 *
 * Both produce the same NormalizedInputSchema so the run_* tools can use
 * one translation function.
 */
import {
  getInputFieldSchema,
  getInputFieldExtraKeys,
  canonicalExposedFieldKey,
  type ComponentMetadata,
  type InputFieldSchema,
} from "@nodaro/shared/apps"
import {
  deriveLottieSlotFields,
  LOTTIE_SLOT_FIELD_PREFIX,
  type LottieSlotField,
} from "@nodaro/shared/media"
import type { PresentationItem } from "@nodaro/shared/types"
import { runningAllowedValues } from "@nodaro/shared/models"
import { appInputItems } from "@nodaro/render-rules"
import { sanitizeSlug } from "./slug-sanitizer.js"
import { EXPOSABLE_SLIDERS } from "./generated/exposable-sliders.js"
import { normalizeLegacyNodeTypes } from "../../services/workflow-engine/normalize-node-types.js"
import { appInputDescription } from "./app-input-descriptions.js"
import { exposedQuickFieldSpec } from "../exposed-quick-field-check.js"
import type { ExposableQuickFieldSpec } from "./generated/exposable-quick-fields.js"
import { EXPOSABLE_DECLARED_FIELDS, type ExposableDeclaredFieldSpec } from "./generated/exposable-declared-fields.js"
import { exposedUnitFieldSpec, unitSelectValues } from "../exposed-unit-field-check.js"
import type { UnitAppField } from "../../nodes/kit.js"

/** Public schema entry surfaced to the LLM. No node-id leak. */
export interface NormalizedInputField {
  /** Short, slug-style key the LLM passes in `inputs` */
  readonly key: string
  /** Human-readable label (taken from the node label or field name) */
  readonly label: string
  /** Coarse type hint so the LLM knows what kind of value to pass */
  readonly type:
    | "image"
    | "video"
    | "audio"
    | "text"
    | "select"
    | "number"
    | "boolean"
    | "list"
    | "color"
  readonly required: boolean
  /** When type=select: enum of allowed values (string|number|boolean) */
  readonly options?: ReadonlyArray<string | number | boolean>
  /**
   * When type=number and the control is a slider (an exposed node slider, or a
   * lottie number slot): its bounds and step, as the app's own slider uses them.
   */
  readonly min?: number
  readonly max?: number
  readonly step?: number
  /**
   * When type=text and the publisher set a character limit on the exposed
   * input: the most characters the caller may pass (a run over it is refused,
   * 400 `input_too_long`). It also caps the price a speech node fed by this
   * input is advertised at.
   */
  readonly maxLength?: number
  /** Human description if we have one */
  readonly description?: string
}

/**
 * Internal mapping for translating flat inputs → nested inputOverrides. Never
 * returned to the caller. `type: "number"` marks a field whose numeric string
 * `flatInputsToOverrides` turns into a number; `type: "boolean"` one whose
 * "true" / "false" turns into a boolean.
 */
export interface InputKeyMap {
  readonly [key: string]: { readonly nodeId: string; readonly fieldKey: string; readonly type?: "number" | "boolean" }
}

export interface NormalizedInputSchema {
  readonly fields: ReadonlyArray<NormalizedInputField>
  readonly keyMap: InputKeyMap
}

// Subset of node types whose presentationItems we know how to surface as
// node-level inputs. Each entry maps the node type → (write field, io type).
// For node types not in the table, we fall back to a generic text field.
const NODE_TYPE_INFO: Record<
  string,
  { fieldKey: string; type: NormalizedInputField["type"] }
> = {
  "text-prompt": { fieldKey: "text", type: "text" },
  "upload-image": { fieldKey: "url", type: "image" },
  "upload-video": { fieldKey: "url", type: "video" },
  "upload-audio": { fieldKey: "url", type: "audio" },
  // `list` is the static default (single-column shape). The actual write field
  // depends on the node's COLUMN COUNT — resolved per-node by `resolveListInfo`.
  list: { fieldKey: "items", type: "list" },
  // Locations parameterize as `"<bucket>/<variant>"` (e.g. `"weather/rain"`).
  // The orchestrator looks up the variant and patches `sourceImageUrl`.
  // Typed as text because the valid variants depend on the publisher's
  // assets — not enumerable at schema time.
  location: { fieldKey: "selectedVariant", type: "text" },
}

// Parameter-picker / classic-parameter nodes (tone, framing, lighting, action-fx,
// …) are NOT in NODE_TYPE_INFO. Their override field lives in the shared
// INPUT_FIELD_MAP single source of truth (getInputFieldSchema). Without consulting
// it, these nodes fell back to fieldKey "value" — but the pickers read
// data.<tone|shotSize|actionFx|…>, never data.value, so the curated input was
// SILENTLY DROPPED on every app/MCP/SDK run. (INPUT_FIELD_MAP is itself still
// incomplete vs getParameterValue — completing it auto-extends this fallback.)
const SHARED_FIELD_TYPE_TO_NORMALIZED: Record<
  InputFieldSchema["type"],
  NormalizedInputField["type"]
> = {
  text: "text",
  "image-url": "image",
  "video-url": "video",
  "audio-url": "audio",
  select: "select",
  number: "number",
}

function sharedFieldInfo(
  nodeType: string,
): { fieldKey: string; type: NormalizedInputField["type"]; description?: string } | undefined {
  const s = getInputFieldSchema(nodeType)
  if (!s) return undefined
  const description = appInputDescription(nodeType)
  return { fieldKey: s.key, type: SHARED_FIELD_TYPE_TO_NORMALIZED[s.type], ...(description ? { description } : {}) }
}

/**
 * The allowed values of a node type's select fields that the shared field map
 * cannot carry (it holds a key and a coarse type, no values). Covers a type's
 * primary key and its INPUT_FIELD_EXTRA_KEYS.
 */
const EXTRA_KEY_OPTIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  "ugc-creator": { source: ["sampled", "photo"], gender: ["woman", "man"] },
}

function selectOptionsFor(nodeType: string | undefined, fieldKey: string): readonly string[] | undefined {
  if (!nodeType || !Object.hasOwn(EXTRA_KEY_OPTIONS, nodeType)) return undefined
  const byField = EXTRA_KEY_OPTIONS[nodeType]!
  return Object.hasOwn(byField, fieldKey) ? byField[fieldKey] : undefined
}

/** `photoUrl` → `photo_url`: an extra key's slug suffix. */
function snakeCase(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()
}

/**
 * Resolve the correct write field + description for a `list` node from its
 * data shape. The frontend app-runtime is the source of truth here:
 *  - single-column list → `ListInputCard` writes `items: string[]`
 *    (the orchestrator's `coerceListItemsOverrideToRows` turns that array into
 *    `rows` for the columns-present node — see code-review #1).
 *  - MULTI-column list  → `LoopInputCard` writes `rows: string[][]`
 *    (the exact shape the backend list extractor + node consumers read).
 *
 * Mapping a multi-column list to `items` (the old static behavior) silently
 * corrupted the grid: the caller's flat value landed in `items`, got coerced
 * into single-cell rows, and columns 2+ were lost. Writing to `rows` keeps the
 * caller's 2D value intact. The flat MCP `type` enum can't express "2D table",
 * so the multi-column shape is conveyed via the field `description`.
 */
function resolveListInfo(
  data: Record<string, unknown> | undefined,
): { fieldKey: string; type: NormalizedInputField["type"]; description?: string } {
  const columns = (data?.columns as unknown[] | undefined) ?? []
  if (columns.length > 1) {
    const names = columns
      .map((c) => (c as { name?: unknown } | null)?.name)
      .filter((n): n is string => typeof n === "string" && n.length > 0)
    const cols = names.length ? names.join(", ") : `${columns.length} columns`
    return {
      fieldKey: "rows",
      type: "list",
      description: `Multi-column table. Pass a 2-D array of rows, each row an array of cell values in column order (${cols}). Example: [["row1col1","row1col2"]].`,
    }
  }
  // Single-column (or legacy newline-string) list: one value per row.
  return { fieldKey: "items", type: "list" }
}

/** The defined bounds of a slider descriptor, as optional schema keys (an absent bound adds no key). */
function sliderBounds(s: { min?: number; max?: number; step?: number }): { min?: number; max?: number; step?: number } {
  return {
    ...(s.min !== undefined ? { min: s.min } : {}),
    ...(s.max !== undefined ? { max: s.max } : {}),
    ...(s.step !== undefined ? { step: s.step } : {}),
  }
}

/**
 * An exposed node field whose descriptor (frontend NODE_DEFINITIONS
 * `exposableFields`) is a slider: its bounds, read from the table gen-skills
 * renders from those descriptors — the backend never hand-copies a range.
 * The stored key goes through `canonicalExposedFieldKey`, so an app published
 * under a renamed key (Text to Speech `similarity`) still finds its slider.
 */
function exposedSliderInfo(
  nodeType: string | undefined,
  storedKey: string,
): { min?: number; max?: number; step?: number } | undefined {
  if (!nodeType || !Object.hasOwn(EXPOSABLE_SLIDERS, nodeType)) return undefined
  const sliders = EXPOSABLE_SLIDERS[nodeType]!
  const key = canonicalExposedFieldKey(nodeType, storedKey)
  return Object.hasOwn(sliders, key) ? sliders[key] : undefined
}

/**
 * A `slot:<sid>` field item on a motion-graphics node resolves through the
 * shared `deriveLottieSlotFields` (the single source of truth the editor picker
 * and the app runtime also use). We re-derive the whole manifest and pick the
 * matching descriptor by key — cheap (the slot manifest is tiny) and keeps the
 * "what an app exposes" set identical across all three surfaces.
 *
 * Coarse-type mapping for the LLM schema:
 *   - color  → `"color"` (NormalizedInputField gained the member; MCP clients
 *     just see the string hint, no exhaustive consumer to break)
 *   - slider → `"number"` (+ `min` / `max` / `step`, and a description carrying the range)
 *   - text   → `"text"`
 */
function lottieSlotFieldInfo(
  node: { type?: string; data?: Record<string, unknown> } | undefined,
  fieldKey: string,
):
  | {
      type: NormalizedInputField["type"]
      label: string
      description?: string
      defaultValue?: unknown
      min?: number
      max?: number
      step?: number
    }
  | undefined {
  if (node?.type !== "motion-graphics") return undefined
  const derived = deriveLottieSlotFields(node.data?.motionPlan as Record<string, unknown> | undefined)
  const slot: LottieSlotField | undefined = derived.find((f) => f.key === fieldKey)
  if (!slot) return undefined

  if (slot.type === "color") {
    return {
      type: "color",
      label: slot.label,
      description: "Hex color, e.g. #ff0073",
      defaultValue: slot.defaultValue,
    }
  }
  if (slot.type === "slider") {
    return {
      type: "number",
      label: slot.label,
      description: `Number between ${slot.min ?? 0} and ${slot.max ?? 100}.`,
      defaultValue: slot.defaultValue,
      ...sliderBounds(slot),
    }
  }
  return { type: "text", label: slot.label, defaultValue: slot.defaultValue }
}

/**
 * Resolve a node's PRIMARY input field key from its type (+ data, for the
 * data-shape-aware `list` node). Single source of truth shared with the
 * app-input schema builder above — same precedence:
 *   `list` → resolveListInfo (single-col `items` / multi-col `rows`)
 *   known source/upload type → NODE_TYPE_INFO
 *   parameter-picker / classic-parameter type → sharedFieldInfo (INPUT_FIELD_MAP)
 *
 * Returns `undefined` when the type has no resolvable input field (truly
 * unknown type). Callers that need to wrap a flat scalar/array override into
 * the nested `{ field: value }` shape use this to pick the field — e.g. the
 * MCP `run_workflow` route, where `inputs` is keyed by node id with a bare
 * value. Keeping this co-located with the schema builder means the field map
 * can never drift between "what get_app_inputs surfaces" and "what a flat
 * run_workflow override lands on".
 */
export function resolvePrimaryInputField(
  nodeType: string | undefined,
  data: Record<string, unknown> | undefined,
): string | undefined {
  if (!nodeType) return undefined
  if (nodeType === "list") return resolveListInfo(data).fieldKey
  return (NODE_TYPE_INFO[nodeType] ?? sharedFieldInfo(nodeType))?.fieldKey
}

type InputPresentationItem = Extract<PresentationItem, { type: "node" | "field" }>

/** Walk presentationItems, flattening groups + dropping non-input items. */
function flattenInputItems(
  items: ReadonlyArray<PresentationItem>,
): InputPresentationItem[] {
  const out: InputPresentationItem[] = []
  for (const item of items) {
    if (item.type === "group") {
      out.push(...flattenInputItems(item.items))
    } else if (item.type === "node" || item.type === "field") {
      out.push(item)
    }
    // Skip output, richtext (no value to surface).
  }
  return out
}

/** One keyMap entry; a `number` field carries the marker `flatInputsToOverrides` coerces by. */
function keyMapEntry(
  nodeId: string,
  fieldKey: string,
  type: NormalizedInputField["type"],
  valueType?: "string" | "number" | "boolean",
): InputKeyMap[string] {
  if (type === "number" || valueType === "number") return { nodeId, fieldKey, type: "number" }
  if (type === "boolean" || valueType === "boolean") return { nodeId, fieldKey, type: "boolean" }
  return { nodeId, fieldKey }
}

/** A flat input for a `boolean` field: "true" / "false" (any case, surrounding spaces) becomes the boolean; anything else passes through. */
function coerceBooleanInput(value: unknown): unknown {
  if (typeof value !== "string") return value
  const t = value.trim().toLowerCase()
  return t === "true" ? true : t === "false" ? false : value
}

/** A decimal number: optional sign, digits with an optional fraction (or a bare fraction), optional exponent. */
const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * A flat input for a `number` field: a decimal numeric string (surrounding
 * spaces allowed) becomes that number — the same rule the Text to Speech
 * voice-setting normaliser applies. Anything else (a number included) passes
 * through unchanged, so a value this layer cannot read reaches the node's own
 * funnel exactly as it did before fields were typed. Never clamps.
 */
function coerceNumberInput(value: unknown): unknown {
  if (typeof value !== "string") return value
  const trimmed = value.trim()
  if (!DECIMAL_NUMBER.test(trimmed)) return value
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : value
}

/** Make a key collision-safe within the schema. */
function uniqueKey(seen: Set<string>, base: string, fallback: string): string {
  const root = sanitizeSlug(base) || sanitizeSlug(fallback) || "input"
  if (!seen.has(root)) {
    seen.add(root)
    return root
  }
  let i = 2
  while (seen.has(`${root}_${i}`)) i++
  const k = `${root}_${i}`
  seen.add(k)
  return k
}

interface ExtractFromAppArgs {
  readonly snapshotSettings: Record<string, unknown> | null | undefined
  readonly snapshotNodes:
    | ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>
    | null
    | undefined
}

/** Build a normalized schema for an app from its snapshot. */
export function extractAppInputSchema({
  snapshotSettings,
  snapshotNodes: rawSnapshotNodes,
}: ExtractFromAppArgs): NormalizedInputSchema {
  // Normalize legacy node types on the RAW snapshot before deriving inputs.
  // loop→list is otherwise a frontend-only / DB-sweep migration, so on editions
  // where the sweep hasn't run a raw `loop` node has no NODE_TYPE_INFO entry and
  // would be silently dropped from the derived inputs (code-review #2). Mirrors
  // the orchestrator's normalize-before-read invariant. Pass-through preserves
  // each node's `id`.
  const snapshotNodes = rawSnapshotNodes
    ? normalizeLegacyNodeTypes(rawSnapshotNodes)
    : rawSnapshotNodes
  // Apps store presentation in one of two shapes:
  //  - Modern: presentationSettings.inputItems (PresentationItem[])
  //  - Legacy: presentationSettings.inputOrder (string[] of node-ids)
  // The frontend migrates legacy → modern at render time via
  // resolveInputItems(); we mirror that fallback here so older apps
  // (Zebrify and friends) still surface their inputs to the LLM
  // instead of returning an empty schema.
  const presSettings = (snapshotSettings ?? {}) as {
    presentationSettings?: {
      inputItems?: PresentationItem[]
      inputOrder?: string[]
    }
  }
  // The ONE reading of what an app shows as its inputs (`appInputItems`, @nodaro/render-rules — the
  // publish dialog asks the same): its curated list, else its input order, else — an app that
  // curated none, e.g. "Zebrify" with a single upload-image as its only input — every node of a
  // type an app takes as an input by itself.
  const items = appInputItems(presSettings.presentationSettings, snapshotNodes)
  if (!items.length) return { fields: [], keyMap: {} }

  const nodesById = new Map<
    string,
    { type?: string; data?: Record<string, unknown> }
  >()
  for (const n of snapshotNodes ?? []) {
    nodesById.set(n.id, { type: n.type, data: n.data })
  }

  const seen = new Set<string>()
  const fields: NormalizedInputField[] = []
  const keyMap: Record<string, { nodeId: string; fieldKey: string }> = {}

  for (const item of flattenInputItems(items)) {
    if (item.type === "node") {
      const node = nodesById.get(item.nodeId)
      // `list` is data-shape-aware (single-column → items, multi-column → rows);
      // every other known type uses the static NODE_TYPE_INFO mapping.
      const info =
        node?.type === "list"
          ? resolveListInfo(node.data)
          : node?.type
            ? (NODE_TYPE_INFO[node.type] ?? sharedFieldInfo(node.type))
            : undefined
      // Truly-unknown node types fall back to free-form text on a "value" field.
      const fieldKey = info?.fieldKey ?? "value"
      const type = info?.type ?? "text"
      const description = (info as { description?: string } | undefined)?.description
      const label =
        (node?.data?.label as string | undefined) ?? node?.type ?? item.nodeId
      const key = uniqueKey(seen, label, item.nodeId)
      const primaryOptions = type === "select" ? selectOptionsFor(node?.type, fieldKey) : undefined
      // A node exposed whole whose input is text carries its character limit on
      // the item, as a `field` item does (a whole number, at least 1).
      const nodeLimit = type === "text" && Number.isInteger(item.maxLength) && (item.maxLength as number) >= 1 ? (item.maxLength as number) : undefined
      fields.push({
        key,
        label,
        type,
        required: type !== "text",
        ...(description ? { description } : {}),
        ...(primaryOptions ? { options: primaryOptions } : {}),
        ...(nodeLimit !== undefined ? { maxLength: nodeLimit } : {}),
      })
      keyMap[key] = keyMapEntry(item.nodeId, fieldKey, type)
      // A card that writes more than one field (UGC Creator: source, gender,
      // photo) surfaces each extra key as its own optional field.
      for (const extra of node?.type ? getInputFieldExtraKeys(node.type) : []) {
        const extraType = SHARED_FIELD_TYPE_TO_NORMALIZED[extra.type]
        const extraKey = uniqueKey(seen, `${label}_${snakeCase(extra.key)}`, `${item.nodeId}_${snakeCase(extra.key)}`)
        const extraOptions = extraType === "select" ? selectOptionsFor(node?.type, extra.key) : undefined
        fields.push({
          key: extraKey,
          label: `${label}: ${extra.key}`,
          type: extraType,
          required: false,
          ...(extraOptions ? { options: extraOptions } : {}),
        })
        keyMap[extraKey] = keyMapEntry(item.nodeId, extra.key, extraType)
      }
    } else {
      // type === "field"
      const node = nodesById.get(item.nodeId)
      const nodeLabel =
        (node?.data?.label as string | undefined) ?? `${item.nodeId}.${item.field}`
      const key = uniqueKey(seen, `${nodeLabel}_${item.field}`, `${item.nodeId}_${item.field}`)
      // A `slot:<sid>` field on a lottie motion-graphics node carries a derived
      // descriptor (color / number / text) from the shared single source of
      // truth — not a generic select/text.
      const lottieSlot = item.field.startsWith(LOTTIE_SLOT_FIELD_PREFIX)
        ? lottieSlotFieldInfo(node, item.field)
        : undefined
      // An `allowedValues` card is a select whatever its control; otherwise an
      // exposed slider is a number with its descriptor's range.
      const slider = lottieSlot || item.allowedValues ? undefined : exposedSliderInfo(node?.type, item.field)
      // A field derived from the node's quick-strip control (the editor's
      // exposable-fields.ts), typed by the table generated off the strip.
      const quick = lottieSlot ? undefined : exposedQuickFieldSpec(node?.type, item.field)
      // A hand-declared field with a known set of values (the editor's NODE_DEFINITIONS exposableFields).
      const declared = lottieSlot || slider || quick ? undefined : exposedDeclaredFieldSpec(node?.type, item.field)
      // A node unit's app field (its unit.json appFields, through the unit's descriptor). A unit has none of
      // the legacy tables' rows above, nor a legacy node an app field.
      const unitField = lottieSlot ? undefined : exposedUnitFieldSpec(node?.type, item.field)
      let field: NormalizedInputField
      if (unitField && !item.allowedValues) {
        field = unitInputField(key, `${nodeLabel}: ${item.field}`, unitField)
      } else if (lottieSlot) {
        field = {
          key,
          label: `${nodeLabel}: ${lottieSlot.label}`,
          type: lottieSlot.type,
          required: false,
          ...sliderBounds(lottieSlot),
          ...(lottieSlot.description ? { description: lottieSlot.description } : {}),
        }
      } else if (slider) {
        field = {
          key,
          label: `${nodeLabel}: ${item.field}`,
          type: "number",
          required: false,
          ...sliderBounds(slider),
        }
      } else if (quick && !item.allowedValues) {
        field = quickInputField(key, `${nodeLabel}: ${item.field}`, quick)
      } else if (declared && !item.allowedValues) {
        // A hand-declared select / aspect-ratio card or toggle, typed by the table generated off the
        // node definitions: a select of every value it stores, or a boolean.
        field = declared.kind === "toggle"
          ? { key, label: `${nodeLabel}: ${item.field}`, type: "boolean", required: false }
          : { key, label: `${nodeLabel}: ${item.field}`, type: "select", required: false, options: declared.values }
      } else {
        const type: NormalizedInputField["type"] = item.allowedValues ? "select" : "text"
        // A text input's character limit, as the publisher set it (a whole
        // number, at least 1); anything else is no limit.
        const limit = type === "text" && Number.isInteger(item.maxLength) && (item.maxLength as number) >= 1 ? (item.maxLength as number) : undefined
        field = {
          key,
          label: `${nodeLabel}: ${item.field}`,
          type,
          required: false,
          // A retired video model is offered as the model it runs as (RETIRED_VIDEO_PROVIDERS), as the run checks it.
          ...(item.allowedValues ? { options: runningAllowedValues(item.field, item.allowedValues) } : {}),
          ...(limit !== undefined ? { maxLength: limit } : {}),
        }
      }
      fields.push(field)
      // The STORED key stays on the wire: the run-request override lock reads
      // it, and the orchestrator's merge canonicalizes it afterwards.
      keyMap[key] = keyMapEntry(item.nodeId, item.field, field.type, quick?.valueType)
    }
  }

  return { fields, keyMap }
}

/** The spec of a hand-declared app field with a known set of values, by the key the app stored. */
export function exposedDeclaredFieldSpec(nodeType: string | undefined, storedKey: string): ExposableDeclaredFieldSpec | undefined {
  if (!nodeType || !Object.hasOwn(EXPOSABLE_DECLARED_FIELDS, nodeType)) return undefined
  const fields = EXPOSABLE_DECLARED_FIELDS[nodeType]!
  const key = canonicalExposedFieldKey(nodeType, storedKey)
  return Object.hasOwn(fields, key) ? fields[key] : undefined
}

/**
 * The schema entry of a strip-derived field: a boolean; a number with its range (a "Custom…" lever); else a
 * select of the values it takes. A list that depends on the node's model is every model's values, and says so.
 */
function quickInputField(key: string, label: string, spec: ExposableQuickFieldSpec): NormalizedInputField {
  if (spec.valueType === "boolean") return { key, label, type: "boolean", required: false }
  if (spec.min !== undefined && spec.max !== undefined) {
    return {
      key,
      label,
      type: "number",
      required: false,
      min: spec.min,
      max: spec.max,
      description: `Any number from ${spec.min} to ${spec.max}; presets: ${spec.values.join(", ")}.`,
    }
  }
  return {
    key,
    label,
    type: "select",
    required: false,
    options: spec.values,
    ...(spec.fixed
      ? {}
      : { description: "Which of these a run accepts depends on the node's model: this lists every model's values, so pick one the node's model takes." }),
  }
}

/**
 * The schema entry of a node unit's app field: a select of every value its manifest lists, or a whole number
 * with its range and step. Each is held to exactly that at run time (exposed-unit-field-check.ts).
 */
function unitInputField(key: string, label: string, f: UnitAppField): NormalizedInputField {
  if (f.kind === "select") return { key, label, type: "select", required: false, options: unitSelectValues(f) }
  return {
    key,
    label,
    type: "number",
    required: false,
    min: f.min,
    max: f.max,
    step: f.step,
    description: `A whole number from ${f.min} to ${f.max}${f.step > 1 ? ` in steps of ${f.step}` : ""}.`,
  }
}

/** Build a normalized schema for a component from its component_metadata. */
export function extractComponentInputSchema(
  metadata: ComponentMetadata | null | undefined,
): NormalizedInputSchema {
  if (!metadata?.inputs?.length) return { fields: [], keyMap: {} }
  const seen = new Set<string>()
  const fields: NormalizedInputField[] = []
  const keyMap: Record<string, { nodeId: string; fieldKey: string }> = {}
  for (const handle of metadata.inputs) {
    const key = uniqueKey(seen, handle.name, handle.id)
    const type: NormalizedInputField["type"] =
      handle.type === "image" || handle.type === "video" || handle.type === "audio"
        ? handle.type
        : "text"
    fields.push({
      key,
      label: handle.name,
      type,
      required: !!handle.required,
    })
    keyMap[key] = { nodeId: handle.id, fieldKey: handle.fieldKey }
  }
  return { fields, keyMap }
}

/**
 * Translate the LLM's flat `inputs` into the nested `inputOverrides`
 * shape `/v1/app/:slug/run` and `/v1/component/execute` accept.
 * Unknown keys are silently dropped — schema mismatch shouldn't bring
 * down the run. A field the schema typed `number` accepts a number or a
 * numeric string; the string arrives at the node as a number.
 */
export function flatInputsToOverrides(
  flat: Record<string, unknown> | undefined,
  keyMap: InputKeyMap,
): Record<string, Record<string, unknown>> | undefined {
  if (!flat) return undefined
  const overrides: Record<string, Record<string, unknown>> = {}
  for (const [key, value] of Object.entries(flat)) {
    const target = keyMap[key]
    if (!target || value === undefined || value === null) continue
    overrides[target.nodeId] = {
      ...overrides[target.nodeId],
      [target.fieldKey]:
        target.type === "number" ? coerceNumberInput(value) : target.type === "boolean" ? coerceBooleanInput(value) : value,
    }
  }
  return Object.keys(overrides).length ? overrides : undefined
}

/**
 * Merge two nested `inputOverrides` maps — per node, per field, overlay wins.
 *
 * The callers (`/v1/app/:slug/run`, the MCP `run_app` tool) accept BOTH a flat
 * `inputs` map (the app's exposed schema keys, translated by
 * `flatInputsToOverrides`) and raw nested `inputOverrides` that reach fields the
 * app never exposes (promptPrefix / promptSuffix, …). Those are complementary,
 * not alternatives: picking one and dropping the other silently ran the app with
 * default text whenever an SDK/CLI caller passed both. Merging keeps the flat
 * inputs as the base and lets the explicit nested overrides win field-by-field.
 *
 * Returns `undefined` when the result has no nodes — same convention as
 * `flatInputsToOverrides`, so `inputOverrides` stays absent rather than `{}`.
 * Neither argument (nor any per-node object inside them) is mutated.
 */
export function mergeInputOverrides(
  base: Record<string, Record<string, unknown>> | undefined,
  overlay: Record<string, Record<string, unknown>> | undefined,
): Record<string, Record<string, unknown>> | undefined {
  const merged: Record<string, Record<string, unknown>> = {}
  for (const src of [base, overlay]) {
    if (!src) continue
    for (const [nodeId, fields] of Object.entries(src)) {
      merged[nodeId] = { ...merged[nodeId], ...fields }
    }
  }
  return Object.keys(merged).length ? merged : undefined
}
