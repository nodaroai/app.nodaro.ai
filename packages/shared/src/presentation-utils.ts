/**
 * Presentation / API utilities — pure logic, no React deps.
 * Shared between frontend (presentation mode) and backend (API schema generation).
 */

import type { GenericNode, GenericEdge } from "./types.js"
import type { PresentationItem } from "./presentation-types.js"
import { AUDIO_PRODUCER_TYPES, MODEL3D_PRODUCER_TYPES, VIDEO_PRODUCER_TYPES } from "./producer-types.js"
import { model3dOutputOf, type Model3dResult } from "./model3d.js"
import { canonicalizeOverrideKeys } from "./exposed-field-keys.js"
import { RENDER_NODE_TYPE_IDS } from "./render-nodes.js"
import { dropStaleVideoLinkFields } from "./video-link.js"
import { normalizeVideoRequestParams } from "./model-catalog.js"
import { isKling3Provider, KLING_3_PROVIDER, type Kling3Mode, kling3RenderMode, videoReadsSoundAlone } from "./model-constants.js"
import { composeUnitSet, unitsPresenting } from "./unit-contract-compose.js"

// ---------------------------------------------------------------------------
// Node type sets
// ---------------------------------------------------------------------------

export const INPUT_NODE_TYPES = new Set([
  "text-prompt",
  "upload-image",
  "upload-video",
  "upload-audio",
  "tone",
  "style-guide",
  "provider",
  "scene-count",
  "duration",
  "aspect-ratio",
  "motion",
  "camera-motion",
  "framing",
  "lens",
  "camera-format",
  "lighting",
  "color-look",
  "atmosphere",
  "action-fx",
  "temporal",
  "reference-audio",
  "youtube-video",
])

const TRIGGER_NODE_TYPES = new Set([
  "webhook-trigger",
  "schedule-trigger",
])

const ALWAYS_EXCLUDED_TYPES = new Set([
  "sticky-note",
  "webhook-trigger",
  "schedule-trigger",
  "sub-workflow-input",
  "sub-workflow-output",
])

const NON_OUTPUT_TYPES = new Set([
  "text-prompt",
  "list",
  "upload-image",
  "upload-video",
  "upload-audio",
  "reference-audio",
  "rss-feed",
  "youtube-video",
  "tone",
  "style-guide",
  "provider",
  "scene-count",
  "duration",
  "aspect-ratio",
  "motion",
  "camera-motion",
  "framing",
  "lens",
  "camera-format",
  "lighting",
  "color-look",
  "atmosphere",
  "action-fx",
  "temporal",
  "sticky-note",
  "sub-workflow-input",
  "sub-workflow-output",
  "webhook-trigger",
  "schedule-trigger",
  "combine-text",
  "split-text",
  "save-to-storage",
  "webhook-output",
  "component",
])

/**
 * Node types that count as an output even when something is wired to their
 * output handle (the legacy `presentationVisible` rule below).
 *
 * A hand-kept list, and one the platform has outgrown: it is unioned at the use
 * site with the producer vocabularies the canvas validators already maintain
 * (see `isMediaProducingType`), so a new media node is covered by the set it
 * must join anyway rather than by remembering to edit this one.
 */
const MEDIA_PRODUCING_TYPES = new Set([
  "generate-image",
  "edit-image",
  "image-to-image",
  "image-to-video",
  "text-to-video",
  "video-to-video",
  "text-to-speech",
  "generate-music",
  "text-to-audio",
  "generate-script",
  "ai-writer",
  "llm-chat",
  "render-video",
  "video-composer",
  "after-effects",
  "lottie-overlay",
  "3d-title",
  "motion-graphics",
  "composite",
  "text-to-dialogue",
  "voice-changer",
  "dubbing",
  "voice-remix",
  "voice-design",
  "extend-video",
  "lip-sync",
  "motion-transfer",
  "video-upscale",
  "video-depth",
])

// Output type categorizations — each the hand-written list ∪ the node units
// that declare the same presentation (contract.presents, generated rows); a
// type in both throws at load (composeUnitSet).
const IMAGE_OUTPUT_TYPES = composeUnitSet("IMAGE_OUTPUT_TYPES", [
  "generate-image", "edit-image", "image-to-image",
  "upload-image",
], unitsPresenting("image"))

/**
 * Video-output types NOT already declared by `VIDEO_PRODUCER_TYPES` — the two
 * are unioned in `getOutputType`, which is where the reading order (and the
 * reason the literal sets win) is documented.
 */
const VIDEO_OUTPUT_TYPES = composeUnitSet("VIDEO_OUTPUT_TYPES", [
  "image-to-video", "text-to-video", "video-to-video", "extend-video",
  "render-video", "video-composer", "after-effects", "lottie-overlay",
  "3d-title", "motion-graphics", "composite",
  "combine-videos", "merge-video-audio", "resize-video", "trim-video",
  "speed-ramp", "loop-video", "fade-video", "transcode-video",
  "upload-video",
  "lip-sync", "motion-transfer", "video-upscale", "video-depth", "add-captions",
  "social-media-format",
  // A render (Apply EDL) renders an EDL into video OR audio. Its medium is
  // decided at run time (DYNAMIC_PRODUCER_TYPES), so getOutputType would answer
  // "data" and a published app would render the cut as a JSON blob. Declaring
  // every render here — as the voice-changer/dubbing precedent does for their
  // default medium — makes the classifier answer "video" (the common case; an
  // audio-only cut still plays in a video element). Asserted in
  // producer-types.test.ts.
  ...RENDER_NODE_TYPE_IDS,
], unitsPresenting("video"))

const AUDIO_OUTPUT_TYPES = composeUnitSet("AUDIO_OUTPUT_TYPES", [
  "text-to-speech", "generate-music", "text-to-audio",
  "text-to-dialogue", "voice-changer", "dubbing", "voice-remix",
  "voice-design", "mix-audio", "adjust-volume", "audio-fx", "pitch-tempo", "trim-audio",
  "audio-isolation",
  "audio-separation",
  "upload-audio",
], unitsPresenting("audio"))

const TEXT_OUTPUT_TYPES = composeUnitSet("TEXT_OUTPUT_TYPES", [
  "generate-script", "ai-writer", "llm-chat", "transcribe", "image-to-text", "qa-check",
  "text-prompt",
  // UGC Cards' output card is its Notes: a run hands it on as the node's text
  // (`output.text`, `generatedText` on the canvas).
  "ugc-cards",
], unitsPresenting("text"))

/** Nodes whose result is a 3D model file: a published app shows it as a download card (decided 2026-12-27). */
const MODEL3D_OUTPUT_TYPES = composeUnitSet("MODEL3D_OUTPUT_TYPES", [], unitsPresenting("model3d"))

// ---------------------------------------------------------------------------
// Output type enum
// ---------------------------------------------------------------------------

export type OutputType = "image" | "video" | "audio" | "text" | "model3d" | "data"

// ---------------------------------------------------------------------------
// Core functions
// ---------------------------------------------------------------------------

/** Get nodes that act as user inputs (text prompts, uploads, parameters). */
export function getInputNodes<T extends GenericNode>(nodes: T[], curatedOnly = true): T[] {
  return nodes.filter((n) => {
    if (!n.type || ALWAYS_EXCLUDED_TYPES.has(n.type)) return false
    if (n.hidden) return false
    if (curatedOnly) {
      // New explicit flag
      if (n.data.presentationInput === true) return true
      // Backwards compat: old flag on input-type nodes
      if (n.data.presentationVisible === true && INPUT_NODE_TYPES.has(n.type)) return true
      return false
    }
    return true
  })
}

/** Get leaf/media-producing nodes that represent workflow outputs. */
export function getOutputNodes<T extends GenericNode>(
  nodes: T[],
  edges: GenericEdge[],
  curatedOnly = true,
): T[] {
  const nodesWithOutgoing = new Set(edges.map((e) => e.source))

  return nodes.filter((n) => {
    if (!n.type || ALWAYS_EXCLUDED_TYPES.has(n.type)) return false
    if (n.hidden) return false
    if (curatedOnly) {
      // New explicit flag
      if (n.data.presentationOutput === true) return true
      // Backwards compat: old flag on output-eligible nodes
      if (n.data.presentationVisible === true) {
        if (NON_OUTPUT_TYPES.has(n.type)) return false
        return !nodesWithOutgoing.has(n.id) || isMediaProducingType(n.type)
      }
      return false
    }
    return true
  })
}

/**
 * Map node type to its output media type.
 *
 * The four literal sets above are read FIRST and win: they are the presentation
 * classifier's own opinion, including for dual-mode nodes whose default medium
 * is not their handle set (voice-changer and dubbing are audio here even though
 * they can emit video).
 *
 * Anything they do not name falls through to the producer vocabularies the
 * canvas validators and the orchestrator already maintain
 * (`packages/shared/src/producer-types.ts`). Those sets are what a new media
 * node MUST join for its outputs to connect at all, so deriving the tail from
 * them is what stops this map from silently drifting behind the node catalogue
 * — which it had (3D Render Pro, Generate Video, Generate Video Pro and a dozen
 * ffmpeg nodes all read as `"data"`, so a published app rendered them as a JSON
 * blob and `/v1` app schemas declared the wrong output type).
 *
 * `DYNAMIC_PRODUCER_TYPES` is deliberately NOT consulted: a node whose medium
 * is decided at run time has no static answer, and `"data"` is the honest one.
 */
export function getOutputType(nodeType: string | undefined): OutputType {
  if (!nodeType) return "data"
  if (IMAGE_OUTPUT_TYPES.has(nodeType)) return "image"
  if (VIDEO_OUTPUT_TYPES.has(nodeType)) return "video"
  if (AUDIO_OUTPUT_TYPES.has(nodeType)) return "audio"
  if (TEXT_OUTPUT_TYPES.has(nodeType)) return "text"
  if (MODEL3D_OUTPUT_TYPES.has(nodeType) || MODEL3D_PRODUCER_TYPES.has(nodeType)) return "model3d"
  if (VIDEO_PRODUCER_TYPES.has(nodeType)) return "video"
  if (AUDIO_PRODUCER_TYPES.has(nodeType)) return "audio"
  return "data"
}

/**
 * Whether a node produces media of its own — the test the legacy
 * `presentationVisible` rule uses to keep a media node as an OUTPUT even when
 * it also feeds something downstream.
 *
 * Same union, same reason as `getOutputType`: the hand-kept list plus the
 * producer vocabularies. Text producers stay where the literal list put them
 * (`generate-script`, `ai-writer`, `llm-chat` are members; `transcribe` and
 * `qa-check` are not) — this is about media, not about every node with a value.
 */
function isMediaProducingType(nodeType: string): boolean {
  if (MEDIA_PRODUCING_TYPES.has(nodeType)) return true
  const output = getOutputType(nodeType)
  return output === "image" || output === "video" || output === "audio"
}

/**
 * Extract the result URL or text from a node's data. A 3D model result
 * (`generatedModel`, a job's model fields) is named on `model`, never on
 * `url`: it is a file to download, and every reader of `url` shows a medium.
 */
export function getNodeResult(
  nodeData: Record<string, unknown>,
): { url?: string; text?: string; model?: Model3dResult } {
  // Preview node: extract first visible item from previewItems
  const previewItems = nodeData.previewItems as
    | Array<{ type: string; value: string; visible?: boolean }>
    | undefined
  if (previewItems && previewItems.length > 0) {
    const first = previewItems.find((item) => item.visible !== false) ?? previewItems[0]
    if (first) {
      if (first.type === "image" || first.type === "video" || first.type === "audio") {
        return { url: first.value }
      }
      return { text: first.value }
    }
  }

  const results = nodeData.generatedResults as
    | Array<Record<string, unknown>>
    | undefined

  if (results && results.length > 0) {
    const idx = (nodeData.activeResultIndex as number) ?? 0
    const active = results[idx] ?? results[0]
    const url = (active?.url ?? active?.imageUrl ?? active?.videoUrl ?? active?.audioUrl) as
      | string
      | undefined
    const text = (active?.text ?? active?.script) as string | undefined
    return { url, text }
  }

  // Fallback to individual generated fields
  const url = (nodeData.generatedImageUrl ??
    nodeData.generatedVideoUrl ??
    nodeData.generatedAudioUrl) as string | undefined
  const text = (nodeData.generatedScript ?? nodeData.generatedText) as
    | string
    | undefined

  const model = url === undefined && text === undefined ? model3dOutputOf(nodeData.generatedModel) : undefined
  return model ? { url, text, model } : { url, text }
}

/** Human-readable label for a node. */
export function getNodeLabel(node: GenericNode): string {
  return (
    (node.data.label as string) ||
    node.type?.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) ||
    "Node"
  )
}

// ---------------------------------------------------------------------------
// Input field schema (for API schema generation)
// ---------------------------------------------------------------------------

export interface InputFieldSchema {
  key: string
  type: "text" | "image-url" | "video-url" | "audio-url" | "select" | "number"
  options?: string[]
}

// Override field per input-node type. The `key` for a parameter-picker MUST be
// the field that `getParameterValue()` (parameter-node-value.ts) actually reads
// — for multi-dimension pickers, its FIRST per-dimension field (the
// "representative key"). A mismatch silently drops the curated app/MCP/SDK input
// (the override lands on a field nothing reads). This map is the single source
// of truth for app-input override fields (consumed by extract-app-inputs.ts,
// api-tokens.ts, and the app-runner). Its parity with getParameterValue is
// guarded by input-field-map-parity.test.ts so the two can't drift.
export const INPUT_FIELD_MAP: Record<string, InputFieldSchema> = {
  // --- Source / upload nodes (not parameter pickers) ---
  "text-prompt": { key: "text", type: "text" },
  "upload-image": { key: "url", type: "image-url" },
  "upload-video": { key: "url", type: "video-url" },
  "upload-audio": { key: "url", type: "audio-url" },
  "reference-audio": { key: "extractedAudioUrl", type: "audio-url" },
  // A LINK, not an upload (rule: `videoLinkInputProblem`, video-link.ts); still a `video-url` media input.
  "youtube-video": { key: "youtubeUrl", type: "video-url" },
  // --- Classic parameters ---
  "provider": { key: "provider", type: "select" },
  "style-guide": { key: "text", type: "text" }, // reads data.text (was wrongly "styleGuide")
  "scene-count": { key: "count", type: "number" },
  "duration": { key: "seconds", type: "number" }, // reads data.seconds (was wrongly "duration")
  "aspect-ratio": { key: "ratio", type: "select" }, // reads data.ratio (was wrongly "aspectRatio")
  // --- Single-field parameter pickers ---
  "tone": { key: "tone", type: "select" },
  "motion": { key: "motion", type: "select" },
  "camera-motion": { key: "cameraMotion", type: "select" },
  "lens": { key: "lens", type: "select" },
  "camera-format": { key: "cameraFormat", type: "select" },
  "color-look": { key: "colorLook", type: "select" },
  "atmosphere": { key: "atmosphere", type: "select" },
  "style": { key: "style", type: "select" },
  "setting": { key: "setting", type: "select" },
  "mood": { key: "mood", type: "select" },
  "photographer": { key: "photographer", type: "select" },
  "aesthetic": { key: "aesthetic", type: "select" },
  "era": { key: "era", type: "select" },
  "material": { key: "material", type: "select" },
  "animal": { key: "animal", type: "select" },
  "vehicle": { key: "vehicle", type: "select" },
  "weapon": { key: "weapon", type: "select" },
  "furniture": { key: "furniture", type: "select" },
  "photo-genre": { key: "photoGenre", type: "select" },
  "backdrop": { key: "backdrop", type: "select" },
  "held-prop": { key: "heldProp", type: "select" },
  "render-quality": { key: "renderQuality", type: "select" },
  "composition-effects": { key: "compositionEffect", type: "select" },
  "post-process-effects": { key: "postProcess", type: "select" },
  "action-fx": { key: "actionFx", type: "select" },
  "character-fx": { key: "characterFx", type: "select" },
  "character-motion": { key: "characterMotion", type: "select" },
  "transition": { key: "transition", type: "select" },
  "loop-subject": { key: "loopSubject", type: "select" },
  // --- Multi-dimension pickers: representative (first) field. Overriding only
  // sets that dimension; full hint composition runs in the executors. ---
  "framing": { key: "shotSize", type: "select" },
  "lighting": { key: "timeOfDay", type: "select" },
  "temporal": { key: "temporalSpeed", type: "select" },
  "person": { key: "type", type: "select" },
  "pose": { key: "pose", type: "select" },
  "styling": { key: "makeup", type: "select" },
  "exposure-settings": { key: "aperture", type: "select" },
  "music-genre": { key: "subgenre", type: "select" },
  "music-mood": { key: "emotion", type: "select" },
  "instrumentation": { key: "production", type: "select" },
  "voice-character": { key: "timbre", type: "select" },
  "voice-delivery": { key: "archetype", type: "select" },
  // --- UGC (Cloud) ---
  "ugc-creator": { key: "source", type: "select" },
}

/**
 * Extra API-settable keys for node types whose card writes more than one field
 * (INPUT_FIELD_MAP is one key per node type). Read by extract-app-inputs and the
 * app runner; every key here must be in UGC_OVERRIDABLE_FIELDS for a UGC type.
 */
export const INPUT_FIELD_EXTRA_KEYS: Readonly<Record<string, readonly InputFieldSchema[]>> = {
  "ugc-creator": [{ key: "gender", type: "select" }, { key: "photoUrl", type: "image-url" }],
  // The script's language: changes together with UGC_OVERRIDABLE_FIELDS["ugc-script"] and UgcScriptData.language.
  "ugc-script": [{ key: "language", type: "select" }],
}

/** The extra override fields of a node type (none for most types). */
export function getInputFieldExtraKeys(nodeType: string): readonly InputFieldSchema[] {
  return Object.hasOwn(INPUT_FIELD_EXTRA_KEYS, nodeType) ? INPUT_FIELD_EXTRA_KEYS[nodeType]! : []
}

/** Get the overridable field schema for an input node type. */
export function getInputFieldSchema(nodeType: string): InputFieldSchema | undefined {
  return INPUT_FIELD_MAP[nodeType]
}

const MEDIA_INPUT_FIELD_TYPES: ReadonlySet<InputFieldSchema["type"]> = new Set([
  "image-url",
  "video-url",
  "audio-url",
])

/** The quality a size asked of Kling 3.0 means: 4K under any of its names, else the quality of the size the model renders for it. */
function kling3ModeOfSize(size: unknown): Kling3Mode {
  const named = kling3RenderMode(undefined, size)
  return named === "4K" ? named : kling3RenderMode(undefined, normalizeVideoRequestParams(KLING_3_PROVIDER, { resolution: size as string }).resolution)
}

/**
 * Shallow-merge run-time input overrides (a published app's inputs, an API-token
 * run, MCP `run_app` / `run_workflow` inputs, a wired component handle) over a
 * node's SAVED data — the one merge every such lane must use.
 *
 * `metadata` holds facts measured FROM the node's media (its length, its
 * dimensions). When an override swaps that media — the node's primary input
 * field is a media url (`INPUT_FIELD_MAP`) and the override changes it — the
 * snapshot's facts describe a file that is no longer there, so they are dropped
 * unless the override supplies its own. Left behind, a publisher's
 * `metadata.durationSeconds` outranks the run's own transcript as Edit Plan's
 * duration basis and under-buckets a caller's longer episode: an estimate that
 * passes the balance precheck for a run the reserve then refuses.
 *
 * Schema-driven on purpose: a new media input node is covered by its
 * `INPUT_FIELD_MAP` row, with no list to remember here.
 *
 * An override sent under a renamed exposed-field key (an app published before
 * the rename) lands on the node's current field — `canonicalizeOverrideKeys`.
 *
 * An override of `null` clears the field: the merged node has no such key.
 *
 * A size asked of a Kling 3.0 node takes effect: its run reads the node's saved
 * quality (`mode`, once `kling3Mode`) before the size (`kling3RenderMode`), so
 * an override that names a `resolution` and no quality sets the quality that
 * renders that size in place of the saved one.
 *
 * A model chosen for the run (`provider`) is the one it runs: the several models
 * a node was saved with (`providers`) are left out, unless the override lists
 * several itself.
 *
 * So is the sound asked of a video's run (`generateAudio`): most models read the
 * node's own `sound` before it, so a saved one is left out, unless the override
 * names it or the model reads no other.
 */
export function mergeNodeInputOverrides(
  nodeType: string | undefined,
  data: Record<string, unknown>,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  const incoming = canonicalizeOverrideKeys(nodeType, overrides)
  // A Video URL node on a new link sheds what was fetched for the old one.
  const base = nodeType === "youtube-video" ? dropStaleVideoLinkFields(data, incoming) : data
  const merged: Record<string, unknown> = { ...base, ...incoming }
  // A null override CLEARS the field: the run has no value there, neither null nor the saved one. JSON cannot
  // carry `undefined`, so this is how a run says "unset" (an app card clearing a lever the chosen model lacks).
  for (const [key, value] of Object.entries(incoming)) {
    if (value === null) delete merged[key]
  }
  const asksSize = String(incoming.resolution ?? "").trim() !== ""
  if (asksSize && isKling3Provider(merged.provider as string | undefined) && incoming.mode == null && incoming.kling3Mode == null) {
    merged.mode = kling3ModeOfSize(incoming.resolution)
    delete merged.kling3Mode
  }
  if (incoming.provider != null && incoming.provider !== "" && incoming.providers == null) delete merged.providers
  if (incoming.generateAudio != null && incoming.sound == null && incoming.kling3Sound == null && !videoReadsSoundAlone(merged.provider as string | undefined)) {
    delete merged.sound
    delete merged.kling3Sound
  }
  const schema = nodeType ? INPUT_FIELD_MAP[nodeType] : undefined
  if (
    schema &&
    MEDIA_INPUT_FIELD_TYPES.has(schema.type) &&
    schema.key in overrides &&
    overrides[schema.key] !== data[schema.key] &&
    !("metadata" in overrides)
  ) {
    delete merged.metadata
  }
  return merged
}

// ---------------------------------------------------------------------------
// Migration & validation helpers (PresentationItem)
// ---------------------------------------------------------------------------

/** Migrate a legacy string[] order to PresentationItem[]. */
export function migrateToItems(order: string[] | undefined): PresentationItem[] | undefined {
  if (!order) return undefined
  return order.map((nodeId) => ({ type: "node" as const, nodeId }))
}

/** Strip nested groups — groups may only contain non-group items. */
export function validateNoNestedGroups(items: PresentationItem[]): PresentationItem[] {
  return items.map((item) => {
    if (item.type === "group") {
      return { ...item, items: item.items.filter((child) => child.type !== "group") }
    }
    return item
  })
}

/** Recursively flatten all items, unwrapping groups. */
export function flattenItems(items: PresentationItem[]): PresentationItem[] {
  const result: PresentationItem[] = []
  for (const item of items) {
    if (item.type === "group") {
      result.push(...flattenItems(item.items))
    } else {
      result.push(item)
    }
  }
  return result
}

/** Get the sortable/unique ID for a PresentationItem. */
export function getItemSortId(item: PresentationItem): string {
  return item.type === "node" ? item.nodeId : item.id
}

/** Remove items whose nodeId no longer exists in the workflow. */
export function cleanOrphanedItems(
  items: PresentationItem[],
  nodeIds: Set<string>
): PresentationItem[] {
  return items
    .filter((item) => {
      if (item.type === "node" || item.type === "field" || item.type === "output") return nodeIds.has(item.nodeId)
      return true
    })
    .map((item) => {
      if (item.type === "group") {
        return { ...item, items: cleanOrphanedItems(item.items, nodeIds) }
      }
      return item
    })
}
