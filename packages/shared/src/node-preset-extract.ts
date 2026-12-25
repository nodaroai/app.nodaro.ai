import { isExecutionDataKey } from "./node-runtime-keys.js"
import { COMPOSER_PLAN_FIELDS } from "./model-constants.js"
import { PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY } from "./prompt-affixes.js"

/**
 * Generated-plan state on composer nodes that a preset must NEITHER capture NOR
 * carry, and that the dropdown must CLEAR when applying a preset:
 *
 *  - every composer node's plan field (`COMPOSER_PLAN_MAP[*].planField` —
 *    sceneGraph / effectPlan / overlayPlan / titlePlan / motionPlan /
 *    compositePlan): a large LLM-authored plan blob, regenerated per run.
 *  - `lottieUrl`: the R2 url of the authored Lottie JSON (motion-graphics'
 *    `lottie` handle output) — a reapable generated artifact, not config.
 *
 * Derived from the single source of truth (COMPOSER_PLAN_MAP) so a new composer
 * node type is covered by construction — no per-type list to keep in sync.
 *
 * Two distinct hazards this closes (see motion-graphics-presets design §2a/§2b):
 *  1. Apply-time staleness: applying a preset over a node that already generated
 *     a plan would leave the OLD animation showing under the NEW prompt (the
 *     plan field is named by no patch, so it persists in the preview and on the
 *     output handle). The dropdown spreads `{ ...clearPatch, ...preset.data }`
 *     where clearPatch maps each key here to `undefined`.
 *  2. Capture pollution: a user-saved preset would otherwise capture the plan
 *     blob (~tens of KB) + a stale url, re-injecting them on every apply and
 *     bloating the preset row. These keys are in the capture-exclusion set below.
 */
export const PRESET_APPLY_CLEAR_KEYS: readonly string[] = [
  ...COMPOSER_PLAN_FIELDS, "lottieUrl",
  // Scene revision history contains old plans and their reference/prompt context.
  // Preserve it in workflows, never capture or resurrect it through a preset.
  "sceneHistory", "scenePendingPlan", "sceneJobBaseRevisionId", "expectedRevisionId",
  "changeSummary", "selectedObjectIds", "lockedObjectIds", "referenceObjectIds", "referenceRoles",
]

/**
 * The three keys that carry a preset's PROMPT CONTENT: the prompt itself plus the pre/post text
 * wrapped around it at run time. A preset "owns prompt content" iff its data defines any of them.
 */
const PROMPT_CONTENT_KEYS: readonly string[] = ["prompt", "scenePrompt", "editPrompt", PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY]

/**
 * The keys applying THIS preset must clear on the node: always `PRESET_APPLY_CLEAR_KEYS`, plus
 * `promptPrefix` / `promptSuffix` when the preset owns prompt content. The dropdown spreads
 * `{ ...clearPatch, ...preset.data }`, so the preset's own affixes (if any) land back on top of
 * the clear — the clear only decides what happens to the keys the preset does NOT set.
 *
 * The hazard this closes: with a STATIC clear set the affixes are named by no patch, so applying
 * preset B (which ships only `prompt`) over a node carrying preset A's `promptPrefix` leaves A's
 * prefix in place, silently wrapping B's prompt. The node then runs text no preset ever authored,
 * and nothing in the UI attributes it — the prefix lives in a collapsed settings section.
 *
 * The rule is ASYMMETRIC on purpose, because the two directions have opposite promises:
 *  - A preset that owns prompt content is authoring the whole prompt, affixes included, so any
 *    leftover affix from a previous preset is stale — clear both.
 *  - A settings-only preset (provider / aspect ratio / seed …) promises to touch nothing about the
 *    prompt, so it leaves prompt AND affixes exactly as the user has them.
 *  - `prompt` is NEVER cleared, only overwritten when the preset ships it. That is the feature's
 *    core promise: apply a preset that ships only affixes and your typed prompt is kept, wrapped.
 *
 * Pure; `PRESET_APPLY_CLEAR_KEYS` itself stays a fixed set (it is also spread into
 * `PRESET_EXCLUDED_KEYS`, and affixes must remain capture-INCLUDED for presets to ship them).
 */
export function presetApplyClearKeys(
  presetData: Readonly<Record<string, unknown>>,
  nodeType?: string,
): readonly string[] {
  const ownsPromptContent = PROMPT_CONTENT_KEYS.some((k) => presetData[k] !== undefined)
  const base = ownsPromptContent
    ? [...PRESET_APPLY_CLEAR_KEYS, PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY]
    : PRESET_APPLY_CLEAR_KEYS
  const levers = presetLeverClearKeys(presetData, nodeType)
  return levers.length > 0 ? [...base, ...levers] : base
}

/**
 * Per node type, the look levers a preset may leave unset. Applying any preset
 * with data to a node of a listed type clears every member that preset does not
 * set, so one preset's plate colour, weight or position never carries over into
 * the next. Data-driven, so a new preset of a listed type is covered by
 * construction. The members stay capture-included: a saved preset carries the
 * levers its node had, so it clears only the ones that were unset when it was saved.
 */
export const PRESET_LEVER_GROUPS: Readonly<Record<string, readonly string[]>> = {
  "add-captions": [
    "look", "fontFamily", "fontWeight", "strokeColor", "strokeWidth", "highlightColor",
    "uppercase", "positionY", "animate", "maxWordsPerLine", "backgroundColor",
  ],
}

/**
 * The lever-group keys applying THIS preset clears on a node of `nodeType`: every
 * member of the node type's group that the preset does not set. Nothing for a node
 * type with no group, and nothing for empty preset data. Pure.
 */
export function presetLeverClearKeys(
  presetData: Readonly<Record<string, unknown>>,
  nodeType?: string,
): readonly string[] {
  if (!nodeType || !Object.hasOwn(PRESET_LEVER_GROUPS, nodeType)) return []
  if (!Object.values(presetData).some((v) => v !== undefined)) return []
  return PRESET_LEVER_GROUPS[nodeType]!.filter((k) => presetData[k] === undefined)
}

/**
 * Config fields that are intentionally NOT part of a preset, because they are not portable
 * configuration — they identify the node on the canvas, wire it into one specific graph, or point
 * at specific DB entities. Capturing them would make a preset silently wrong when applied to a
 * different node or workflow. This is the single place that defines that contract, so the system
 * stays correct-by-construction as new node types are added.
 *
 *  Identity:
 *  - `label`: the node's canvas identity. Presets carry their own name and must not rename the node.
 *
 *  Graph wiring (reference specific upstream node / handle / tile ids — meaningless elsewhere):
 *  - `fieldMappings`: field -> upstream node id.
 *  - `referenceImageOrder` / `referenceOrder` / `connectedMediaOrder` / `connectedRefImageOrder`:
 *    orderings keyed by the ids of wired upstream references.
 *
 *  Structural identifiers (handle / port / route / channel ids that must stay unique per node and
 *  that downstream edges target — copying them across nodes orphans edges or duplicates a channel):
 *  - `routes` / `routeId` / `routeIds`: router routes + sub-workflow/condition route pairing ids.
 *  - `ports` / `inputPorts` / `outputPorts`: sub-workflow port arrays (each port has a handle id).
 *  - `channel` / `channelColor`: teleport send/receive pairing channel (auto-assigned per node).
 *
 *  DB entity references / per-wiring identity state (tied to specific characters/locations):
 *  - `characterDefinitionIds`, `suppressedCanonicalCharacterIds`, `suppressedCanonicalLocationIds`.
 *  - `identityMeta`: per-identity overrides keyed by the wired identity's index/label.
 *  - `extraRefs`: extra references carrying `characterSlug` + workflow-specific asset urls.
 *
 *  Preset meta:
 *  - `__activePresetId`: which preset is currently loaded onto the node (for the dropdown's
 *    active-name + dirty `*`). Node-local UI state, never part of a preset's own config.
 *  - `__promptFinalView`: field keys currently showing the final-prompt view (Edit ⇄ Final
 *    per-field toggle). Node-local UI state, never part of a preset's own config.
 *
 *  Editor-only memory:
 *  - `settingsBeforeAudio`: the picture settings an audio recording turned off on a use-case node
 *    (Tighten Episode, Clip Pack), kept to give back when a video is wired again. It belongs to
 *    THIS node's wiring, never a reusable configuration — a preset applied elsewhere would hand
 *    another node values to restore on its next video wire.
 *  - `__retiredChoices`: the retired model THIS node was saved on, kept for the note under its model
 *    (`{ provider: "veo3.1" }`). Never a reusable configuration — a preset carrying it would put the
 *    note on a node that was never saved on that model.
 *
 *  NOTE: manual reference image urls (`referenceImageUrl` / `referenceImageUrls`) are deliberately
 *  KEPT — they are self-contained R2 urls a user set as input, and portable across nodes.
 *
 *  Generated composer-plan state (`PRESET_APPLY_CLEAR_KEYS` — every COMPOSER_PLAN_MAP plan field +
 *  `lottieUrl`): NOT portable config — a per-run LLM-authored plan blob / reapable artifact url.
 *  Excluded here (preset-scoped, zero blast radius) rather than via EXECUTION_DATA_KEYS, whose
 *  non-preset consumers (undo-skip in use-workflow-store, auto-execute IGNORE_KEYS) would then
 *  treat a legitimately-persisted plan as transient runtime state.
 */
export const PRESET_EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  "label",
  "fieldMappings",
  "__activePresetId",
  "__promptFinalView",
  "referenceImageOrder",
  "referenceOrder",
  "connectedMediaOrder",
  "connectedRefImageOrder",
  "characterDefinitionIds",
  "suppressedCanonicalCharacterIds",
  "suppressedCanonicalLocationIds",
  "identityMeta",
  "extraRefs",
  // editor-only memory of the node's own wiring (an audio recording's lock)
  "settingsBeforeAudio",
  // editor-only memory of the retired model the node was saved on (its note)
  "__retiredChoices",
  // a use-case node's recordings order (its upstream node ids — this node's
  // wiring) and the cameras report of its last run (a result, never config)
  "mediaOrder",
  "useCaseCameras",
  // structural identifiers
  "routes",
  "routeId",
  "routeIds",
  "ports",
  "inputPorts",
  "outputPorts",
  "channel",
  "channelColor",
  // generated composer-plan state (derived from COMPOSER_PLAN_MAP + lottieUrl)
  ...PRESET_APPLY_CLEAR_KEYS,
])

/**
 * Capture a node's reusable configuration from its `data`: a shallow copy minus runtime/result
 * state (`isExecutionDataKey`: the global keys, plus the node type's own when `nodeType` is given)
 * and graph/identity fields (PRESET_EXCLUDED_KEYS). Pure; never mutates the input. The node type is
 * stored alongside the result by the caller.
 */
export function extractPresetData(
  data: Readonly<Record<string, unknown>>,
  nodeType?: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(data)) {
    if (isExecutionDataKey(key, nodeType)) continue
    if (PRESET_EXCLUDED_KEYS.has(key)) continue
    out[key] = data[key]
  }
  return out
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (a === null || b === null) return a === b
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => deepEqual(v, b[i]))
  }
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object)
    const kb = Object.keys(b as object)
    if (ka.length !== kb.length) return false
    return ka.every((k) =>
      deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  }
  return false
}

/**
 * True iff the node's `data` still matches the preset — i.e. every key the preset defines
 * deep-equals the node's current value. Compares only preset-defined keys (the node may carry
 * extra keys the preset doesn't set, e.g. seed, which must NOT count as a mismatch). Used to drive
 * the dropdown's dirty `*` indicator.
 */
export function presetDataMatches(
  nodeData: Readonly<Record<string, unknown>>,
  presetData: Readonly<Record<string, unknown>>,
): boolean {
  for (const key of Object.keys(presetData)) {
    if (!deepEqual(nodeData[key], presetData[key])) return false
  }
  return true
}
