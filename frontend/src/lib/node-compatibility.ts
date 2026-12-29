// @registry-enumerates TYPED_SOURCE_NODE_TYPES carries every worker node unit whose outputs are JSON (look)
import type { SceneNodeType } from "@/types/nodes"
import { LOOP_COL_ADD_HANDLE, NODE_DEF_MAP, OVERLAY_HANDLE_IDS } from "@/types/nodes"
import type { XYPosition } from "@xyflow/react"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "./parameter-picker-types"
import { IDENTITY_TYPES, IMAGE_PRODUCER_TYPES, TEXT_PRODUCER_TYPES } from "./generate-image-handles"
import { ACCEPTS_PARAMETER_PICKER, TARGET_HANDLE_ACCEPTS, offeredTargetHandles } from "./target-handle-registry"
import { FFMPEG_NODE_TYPES, isValidFfmpegConnection } from "./ffmpeg-handles"
import { unitConnectionVerdict } from "./unit-connections"
import { AUDIO_PRODUCER_TYPES, MODEL3D_PRODUCER_TYPES, VIDEO_PRODUCER_TYPES, SETTINGS_INPUT_HANDLE, SETTINGS_SOURCE_FIELDS } from "@nodaro/shared/nodes"
import { VIDEO_ONLY_PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { UGC_NODE_TYPES } from "@nodaro/shared/ugc"
import { resolveEffectiveSourceType } from "@nodaro/shared/entities"
import { AUDIO_PICKER_TYPES, VOICE_PERSONA_TYPES, GENERATE_SCRIPT_FIELD_HANDLES } from "./audio-text-handles"
import { ACCEPTS_SPEAKER_TRACKS, ANALYSIS_PRODUCER_TYPES } from "./data-handles"
import { SCRAPE_NODE_TYPES } from "./scrape-node-types"
import { UGC_TARGET_HANDLES, ugcInputReading, ugcOutputReadBy, ugcTargetHandle } from "./ugc-handles"
import { REPLACE_AUDIO_TARGET_HANDLES } from "./replace-audio-handles"
import { isValidWorkflowConnection } from "./connection-validation"
import { UNIT_NODE_DEFINITIONS, unitDefinitionOf } from "./unit-definitions"
import { composeSet, unitJsonWorkers } from "./unit-compose"

// `voice` target accepts voice-persona producers (suno-voice, voice-design's
// voiceId output) AND voice-character (a parameter picker — surfaced as
// direct match in the add-node popup so the user sees it as a primary
// candidate).
const VOICE_TARGET_TYPES: ReadonlySet<string> = new Set<string>([...VOICE_PERSONA_TYPES, "voice-character"])

/** Source node types whose source-direction candidate enumeration must
 *  consult the typed accepts predicates in `target-handle-registry.ts`
 *  rather than the loose `HANDLE_COMPATIBILITY` map. Keeping these two
 *  paths in sync prevents the add-node popup from suggesting targets the
 *  drop-time validator then rejects. */
const TYPED_SOURCE_NODE_TYPES: ReadonlySet<string> = composeSet("TYPED_SOURCE_NODE_TYPES", new Set<string>([
  "list", ...SCRAPE_NODE_TYPES, "extract-field", "filter-list",
  "deduplicate", "merge-lists", "sort-list",
  // silence-detect emits { version, ranges, durationMs } JSON on its `json`
  // source handle; its source-direction popover consults TARGET_HANDLE_ACCEPTS
  // (like web-scrape) so data consumers surface as candidates.
  "silence-detect",
  // audio-sync emits { version, reference, offsets, notes } JSON on its `json`
  // source handle — same source-direction rule as silence-detect.
  "audio-sync",
  // video-analysis emits scene-breakdown JSON on its `json` source handle;
  // its source-direction popover must consult TARGET_HANDLE_ACCEPTS (same as
  // web-scrape) so data consumers surface as candidates.
  "video-analysis",
  // video-audit emits the SAME payload on the same handles — including into
  // another audit's `analysis` target, which only TARGET_HANDLE_ACCEPTS knows.
  "video-audit",
  // Content Recipe feeds Content Ideas' `recipes` target, which only
  // TARGET_HANDLE_ACCEPTS knows; Content Ideas feeds text inputs per idea.
  "content-recipe",
  "content-ideas",
  // describe-to-picker emits picker JSON on its `picker-json` source handle;
  // its source-direction popover must consult TARGET_HANDLE_ACCEPTS (where the
  // analyzable pickers' `picker-json` targets are registered) so it surfaces them.
  "describe-to-picker",
  // The Generation Settings nodes (Aspect Ratio / Duration / Provider): their
  // only consumers are typed inputs (Settings, Generate Script's field-*), which
  // only TARGET_HANDLE_ACCEPTS knows.
  ...Object.keys(SETTINGS_SOURCE_FIELDS),
  // …and every worker node unit whose outputs are JSON (Audio Sync's rule).
]), unitJsonWorkers(UNIT_NODE_DEFINITIONS).map((u) => u.type))

/** The Generation Settings node whose output is `sourceHandleId` (`ratio` → "aspect-ratio"), else
 *  undefined. Keyed on the handle alone, like identityRefSourceType below. */
function settingsSourceTypeForHandle(sourceHandleId: string): string | undefined {
  return Object.keys(SETTINGS_SOURCE_FIELDS).find((type) => NODE_DEF_MAP.get(type as SceneNodeType)?.outputs.includes(sourceHandleId))
}

/** The identity type whose declared ref output is `sourceHandleId` (`characterRef` → "character"), else
 *  undefined; an entity's `image` pip is excluded (resolveEffectiveSourceType remaps it). Keyed on the handle
 *  alone so resolveTargetHandle (no source node type) and getCompatibleNodes read it identically. */
function identityRefSourceType(sourceHandleId: string): string | undefined {
  for (const type of IDENTITY_TYPES) {
    if (!NODE_DEF_MAP.get(type as SceneNodeType)?.outputs.includes(sourceHandleId)) continue
    if (resolveEffectiveSourceType(type, sourceHandleId) === type) return type
  }
  return undefined
}

export interface ConnectionContext {
  readonly nodeId: string
  readonly handleId: string
  readonly direction: "source" | "target"
  readonly dropPosition: XYPosition
  /** Node type of the source/consumer the user dragged from. Used by
   *  `getCompatibleNodes` to refine the filter on context-sensitive handles
   *  (e.g. `cinematography` hides motion-only pickers for still-image
   *  consumers). Optional for legacy call sites that don't have it. */
  readonly nodeType?: string
  /** Hex color of the handle the menu was opened from (its `--pip-color`).
   *  Used to tint the add-node menu's "Connect to" title in the handle's own
   *  type color. Optional — falls back to the default accent when absent. */
  readonly color?: string
  /** When set, the node created from this menu is pre-named to this value
   *  (written to the type's name field via buildPrefillInitialData) so a
   *  dangling prompt reference like `{Hero}` resolves once it's wired. */
  readonly prefillName?: string
}

/** Still-image consumer node types — their `cinematography` handle excludes
 *  motion-only pickers (`MOTION_ONLY_PICKER_TYPES` below). */
const STILL_IMAGE_CONSUMERS: ReadonlySet<string> = new Set([
  "generate-image", "modify-image", "image-to-image", "edit-image", "location",
])

/** Motion-only pickers — the shared video-only set itself, the same object
 *  both executors exclude from still-image prompts (`STILL_IMAGE_EXCLUDE_TYPES`). */
const MOTION_ONLY_PICKER_TYPES: ReadonlySet<string> = VIDEO_ONLY_PARAMETER_NODE_TYPES

/**
 * Maps a handle ID to the set of handle IDs it can connect to.
 * Used for "direct match" tier — cross-type compatibility
 * (e.g., image output → startFrame input).
 */
export const HANDLE_COMPATIBILITY: Record<string, readonly string[]> = {
  // Media outputs → typed media inputs
  // "overlay": Video Overlay's first layer handle — its only image input, so
  // without it an image producer's edge-drop popup never lists the node
  // (Image Overlay still resolves to "image", its inputs[0]).
  image: ["image", "startFrame", "endFrame", "background", "media", "face", "ref-image", "overlay"],
  // `videoReferences` is generate-video's only video input (video-to-video refs);
  // without it, dragging a video output onto canvas dropped generate-video from
  // the Add Node popup and resolveTargetHandle fell back to a phantom "in".
  // `videoReference`: Generate Image's and Modify Image's one video reference (decided 2026-12-23).
  video: ["video", "video1", "video2", "video3", "video4", "media", "background", "ref-video", "videoReferences", "videoReference", "in"],
  audio: ["audio", "audio1", "audio2", "audio3", "audio4", "audio5", "ref-audio", "media"],
  "silent-video": ["video", "video1", "video2", "video3", "video4", "media"],
  // Dragging from a video-only INPUT lists the nodes with a video output, not every node.
  "background-video": ["video", "video-out"],
  "mask-video": ["video", "video-out"],

  // Text-like outputs → text-like inputs
  prompt: ["prompt", "text"],
  script: ["prompt", "text"],
  text: ["text", "prompt", "in"],
  content: ["text", "prompt", "in"],
  scenes: ["in"],

  // Entity references → exact match only
  characterRef: ["characterRef"],
  faceRef: ["faceRef", "face"],
  objectRef: ["objectRef"],
  creatureRef: ["creatureRef"],
  locationRef: ["locationRef"],

  // JSON outputs → json or text-like inputs (auto-stringify at runtime)
  json: ["json", "in", "text", "prompt"],

  // Specialized
  voiceId: ["voiceId"],
  // A composer's plan output feeds render-video (`composition`) and, for a
  // 3D scene, the Edit 3D Scene node's `scene` input.
  composition: ["composition", "scene"],
  "picker-json": ["picker-json"],
  narration: ["audio", "ref-audio", "media"],
  dialogue: ["audio", "ref-audio", "media"],
  imageRefs: ["image", "in"],
  list: ["list", "in"],
  data: ["data", "in"],
  payload: ["data", "in"],
  media: ["media", "in"],
  asset: ["in"],

  // Generic outputs
  out: ["in"],
  approved: ["in"],
  rejected: ["in"],
}


export interface NodeOption {
  readonly type: SceneNodeType
  readonly label: string
  readonly icon: React.ReactNode
  readonly category: string
  readonly group?: string
  readonly adminOnly?: boolean
  /** A short line under the label ("Follow the speaker"); shown in the menu, localized like the label. */
  readonly subtitle?: string
  /** Optional alternative search terms surfaced by the popup's filter (in addition to label / type / category). */
  readonly keywords?: readonly string[]
}

export interface CompatibleNodes {
  readonly direct: NodeOption[]
  readonly compatible: NodeOption[]
  readonly directTypes: ReadonlySet<SceneNodeType>
}

/** Handle ids whose typed-handle branches in getCompatibleNodes require
 *  `consumerNodeType` to disambiguate (camera-motion vs transition vs
 *  character-fx vs the 11 ffmpeg consumers), AND handle ids whose dispatch
 *  doesn't need consumer-type discrimination but still goes through a
 *  typed branch instead of the generic HANDLE_COMPATIBILITY map (Batch 1-4
 *  of the audio/text typed-handles migration). The popup uses the full
 *  set to decide which handle ids are "typed" enough to bypass the
 *  Parameter-category filter; the dev-time warning uses the narrower
 *  consumer-type-dependent subset below. */
export const TYPED_HANDLE_IDS: ReadonlySet<string> = new Set([
  // Camera-motion / transition + character-fx handles (consumer-type-
  // dependent dispatch; requires `consumerNodeType`).
  "startState", "endState", "target", "partner", "in",
  // Audio & Speech handles (Batch 1 of audio/text typed-handles migration).
  "prompt", "audio", "audio-style", "ref-audio", "voice", "transcript",
  // Suno mashup ordered audio inputs (Batch 2).
  "audio1", "audio2",
  // Slideshow ordered image set (fed by lists via the Bundle edge, direct
  // image producers, or group/collect image lanes) + its transition-pick
  // input (the transition PARAMETER node only).
  "images", "transition",
  // Calendar's videos, one per shape.
  "videos",
  // A 3D model input (a GLB file from a node that makes one).
  "model",
  // llm-chat secondary inputs (Batch 3).
  "references", "system-prompt",
  // Processing handles (Batch 4, non-ffmpeg-overlapping). `text` is
  // combine-text / split-text; `video` is split-media. (`media` is listed
  // below with Tighten Episode's inputs.)
  "text", "video",
  // filter-list / selector `variables` handle — accepts any data producer
  // for ref resolution via buildConditionVariables. Selector's addition in
  // T19+ extended the registry; this set must mirror TARGET_HANDLE_ACCEPTS.
  "variables",
  // Image-producer handles (Phase 20). `image` covers edit/modify/i2i/
  // generate-mask/upscale/remove-background/image-to-text targets;
  // `mask` is edit/modify/i2i; `cinematography` is edit/modify/i2i;
  // `face` is face-swap. The `video` id above also covers face-swap.
  "image", "mask", "cinematography", "face",
  // Image Overlay layer handles (the base rides the `image` id above) and its
  // QR link text handle (shown only while a QR layer reads its link from the workflow).
  ...OVERLAY_HANDLE_IDS, "qrText",
  // Video Overlay's layer-plan (JSON) handle — a list of layers drawn under its handle layers.
  "layerPlan",
  // Add Captions' caption-plan (JSON) handle — the opening line in Hook Plate, the rest in the node's style.
  "captionPlan",
  // Identity-node handles (Phase 23). `in` already covered above; `type`
  // is object-node-specific (accepts identity-type pickers); `assets` is the
  // character node's element/asset-injection input (text producers + pickers).
  "type", "assets",
  // ai-avatar verbatim spoken-script handle — text producers only (no pickers,
  // no cinematography). Distinct from `prompt` so spoken text never gets
  // parameter-picker prose appended.
  "script",
  // cinematic-avatar optional reference handles — one upstream producer each,
  // resolved into HeyGen's `references` array. `ref-audio` is already covered
  // above (generate-music); `ref-video` / `ref-image` are typed video / image
  // inputs that bypass the Parameter-category filter like the other media
  // handles.
  "ref-video", "ref-image",
  // lottie-overlay `lottie` target — accepts the motion-graphics lottie engine's
  // authored-animation asset (Phase 4). Typed (not a Parameter-category gate).
  "lottie",
  // analyzable pickers' `picker-json` target — accepts the describe-to-picker
  // producer's catalog-valid picker JSON (image→picker analysis). Typed (not a
  // Parameter-category gate); set-driven via TARGET_HANDLE_ACCEPTS.
  "picker-json",
  // Generate Video + video-producer/SFX typed inputs registered in
  // TARGET_HANDLE_ACCEPTS (handle-registry completeness audit). This set is a
  // pure drift mirror of the registry — pinned by node-compatibility-v2.test.ts
  // — so every newly-registered typed handle must be listed here too.
  //   - Generate Video media cluster + elements picker handle.
  "startFrame", "endFrame", "imageReferences", "videoReferences", "audioReferences", "elements",
  //   - videoReference: Generate Image's and Modify Image's one video reference.
  "videoReference",
  //   - look: Generate Video + Video Retake look-picker handle.
  "look",
  //   - negative: text-only negative-prompt handle on Generate Video /
  //     Video-to-Video / Motion Transfer / Video SFX.
  "negative",
  //   - mask-video: SwitchX (Relight & Switch) custom-mode matte-video input,
  //     and Mask Composite's mask video (white = foreground).
  "mask-video",
  //   - background-video: Mask Composite's background video (the foreground
  //     goes over it through the mask). Not "background": that id is 3D Title's
  //     IMAGE input, which an image drag lists.
  "background-video",
  //   - analysis: AI Audit's optional finished-analysis input (accepts only
  //     ANALYSIS_PRODUCER_TYPES, never the Parameter pickers).
  "analysis",
  //   - tracks: Speaker View's face-tracks input (P3.9; accepts only Speaker
  //     Frames' Face tracks, never the Parameter pickers).
  "tracks",
  // suno-generate secondary text fields (field-<key> mappable handles).
  "field-style", "field-lyrics", "field-title", "field-negativeStyle", "field-midiUrl",
  // generate-script settings inputs (Tone / Style Guide / Scene Count / Duration).
  ...Object.values(GENERATE_SCRIPT_FIELD_HANDLES),
  // The Settings input (Generate Video / Generate Video Pro): Aspect Ratio,
  // Duration and Provider nodes, one handle for all.
  SETTINGS_INPUT_HANDLE,
  //   - scene: Edit 3D Scene's upstream-plan input (accepts only the two
  //     3D-scene authoring nodes, never a Parameter picker).
  "scene",
  //   - apply-edl typed inputs (registered in TARGET_HANDLE_ACCEPTS): `edl` +
  //     `transcript` accept only JSON producers (transcript already listed
  //     above), `sources` accepts media producers. add-captions also registers a
  //     `transcript` (JSON) input — same handle id, no new entry needed here.
  //     Drift mirror of the registry.
  "edl", "sources",
  //   - base, layerData: Merge Layers' base picture (image producers) and its
  //     layer data (JSON producers: a split's Layer data), never a Parameter picker.
  "base", "layerData",
  //   - edit-plan typed inputs: `silence` (silence-detect ranges) and
  //     `offsets` (audio-sync's result) accept json producers; its
  //     `transcript` and `sources` ids are covered above.
  "silence", "offsets",
  //   - camera-switch's `speakerMap` (a Speaker Map result) accepts json
  //     producers. Drift mirror of the registry.
  "speakerMap",
  //   - Tighten Episode's inputs: `media` (the recordings, video or audio),
  //     `music` (an audio bed) and `masterAudio` (a separate recorder's track);
  //     Trailer's `introCard` (a video card played before the trailer). Drift
  //     mirror of the registry.
  "media", "music", "introCard", "masterAudio",
  //   - Content Recipe's `link` (the post's page link: Video URL or text) and
  //     Content Ideas' `recipes` (recipe producers + text) and `field-brand`
  //     (text only). Drift mirror of the registry.
  "link", "recipes", "field-brand",
  //   - Long Image's picture inputs (the image lane: each picture by its own
  //     input), image producers only. Drift mirror of the registry.
  "productImage1", "productImage2", "productImage3", "styleImage", "subjectImage",
  //   - Segment Objects' marked copy (the image lane), image producers only.
  //     Drift mirror of the registry.
  "marked",
  // A photos-to-3D-model unit's views of the object (one image each).
  "front", "back", "left", "right", "top", "bottom",
  //   - The UGC video nodes' inputs, read from the rows their pips draw
  //     (ugc-handles.ts). Drift mirror of the registry.
  ...Object.values(UGC_TARGET_HANDLES).flatMap((rows) => rows.map((row) => row.handleId)),
])
/** Subset that requires consumer-type dispatch — the dev-time warning in
 *  getCompatibleNodes triggers when one of these is passed without a
 *  consumerNodeType, because their branches dispatch on consumer type to
 *  return the right candidate set. The rest of TYPED_HANDLE_IDS dispatch
 *  uniformly (no consumer-type discrimination needed). */
const CONSUMER_TYPE_DEPENDENT_HANDLES: ReadonlySet<string> = new Set(["startState", "endState", "target", "partner", "in"])

/** Subset of TYPED_HANDLE_IDS whose typed dispatch requires Parameter-
 *  category candidates (tone, style-guide, person, lens, etc.) — which
 *  are otherwise hidden from the add-node popup via `n.category !==
 *  "Parameter"`. The add-node popup uses this narrower set to decide
 *  whether to swap `visibleNodes` for the unfiltered `typedHandlePool`.
 *
 *  - `startState` / `endState` → camera-motion / transition; accept
 *    visual pickers (Parameter category).
 *  - `target` → character-fx; accepts identity refs (NOT Parameter, but
 *    kept here for forward-compat since the previous behavior used the
 *    broader set).
 *
 *  Crucially, `"in"` is OMITTED. ffmpeg consumers' `in` handle does not
 *  accept Parameter-category nodes — its candidates are video/audio/
 *  dynamic producers, all in core categories. Including "in" here would
 *  surface tone / lens / mood / etc. as compatible suggestions on every
 *  non-ffmpeg `in` handle (text-to-speech, voice-*, motion-graphics,
 *  after-effects, transcribe, etc.) — false-positive UX. */
export const PARAMETER_ACCEPTING_HANDLE_IDS: ReadonlySet<string> = new Set([
  "startState", "endState", "target",
  // Generate Script's settings inputs take the Tone / Style Guide / Scene
  // Count / Duration nodes (Parameter category).
  ...Object.values(GENERATE_SCRIPT_FIELD_HANDLES),
  // The Settings input takes the Aspect Ratio / Duration / Provider nodes
  // (Parameter category).
  SETTINGS_INPUT_HANDLE,
  // Image-producer legacy `cinematography` handle accepts visual pickers
  // (camera, look, elements). The existing getCompatibleNodes branch
  // (handleId === "cinematography" || "style") routes to picker candidates;
  // include here so the add-node popup swaps `visibleNodes` for the
  // unfiltered `typedHandlePool` (which surfaces Parameter-category nodes).
  "cinematography",
])

export function getCompatibleNodes(
  handleId: string,
  direction: "source" | "target",
  nodeOptions: readonly NodeOption[],
  consumerNodeType?: string,
): CompatibleNodes {
  // Dev-time warning: typed-handle branches below (camera-motion's
  // startState/endState, character-fx's target) all require
  // consumerNodeType to dispatch. Without it, we silently fall through
  // to the generic HANDLE_COMPATIBILITY map — which has no entry for
  // these IDs, so it produces the wrong candidate set. Warn loudly in
  // dev so the call site can pass the missing arg.
  if (
    direction === "target" &&
    !consumerNodeType &&
    CONSUMER_TYPE_DEPENDENT_HANDLES.has(handleId) &&
    // Dev-only warn — Vite sets MODE=development in dev, production in
    // built artifacts. The previous `typeof import.meta !== "undefined"`
    // check was dead (import.meta is always defined in Vite/ESM bundles
    // and would be a static parse error otherwise), so it was removed.
    import.meta.env?.DEV
  ) {
    console.warn(
      `[getCompatibleNodes] handleId='${handleId}' requires consumerNodeType but none provided. ` +
      `Typed-handle branches will be skipped, returning generic fallback. ` +
      `Pass connectionContext.nodeType from the caller.`,
    )
  }

  // The UGC video nodes: what a drop accepts, by pip (ugcCompatibleNodes).
  const ugcOffer = ugcCompatibleNodes(handleId, direction, nodeOptions, consumerNodeType)
  if (ugcOffer) return ugcOffer

  // A 3D model (decided 2026-12-27) goes only to an input that takes one, and
  // such an input takes nothing else: the popup offers exactly the nodes the
  // drop validator would accept (connection-validation.ts), never the generic
  // "any node with an input" tier.
  const takesModel = (type: string, handle?: string): boolean =>
    (unitDefinitionOf(type)?.handles.inputs ?? []).some((h) => h.accepts.includes("model3d") && (handle === undefined || h.id === handle))
  if (direction === "source" && consumerNodeType && MODEL3D_PRODUCER_TYPES.has(consumerNodeType)) {
    const direct = nodeOptions.filter((option) => option.type !== consumerNodeType && takesModel(option.type))
    return { direct, compatible: [], directTypes: new Set<SceneNodeType>(direct.map((o) => o.type)) }
  }
  if (direction === "target" && consumerNodeType && takesModel(consumerNodeType, handleId)) {
    const direct = nodeOptions.filter((option) => option.type !== consumerNodeType && MODEL3D_PRODUCER_TYPES.has(option.type))
    return { direct, compatible: [], directTypes: new Set<SceneNodeType>(direct.map((o) => o.type)) }
  }

  // Replace Audio's inputs: exactly what each pip takes (a video on `in`; an
  // audio, or a video whose sound is used, on `music`), read from the rows the
  // pips and the drop validator share (replace-audio-handles.ts).
  if (consumerNodeType === "replace-audio" && direction === "target") {
    const entry = REPLACE_AUDIO_TARGET_HANDLES.find((e) => e.handleId === handleId)
    if (entry) {
      const direct = nodeOptions.filter((option) => option.type !== consumerNodeType && entry.accepts(option.type))
      return { direct, compatible: [], directTypes: new Set<SceneNodeType>(direct.map((o) => o.type)) }
    }
  }

  // Data-category sources (list, loop, web-scrape, extract-field,
  // filter-list, deduplicate, merge-lists, sort-list): walk
  // TARGET_HANDLE_ACCEPTS to find every option whose typed target handle
  // accepts this source type. Aligns the add-node popup with the canvas
  // validator + popover candidate enumeration (which both consult the
  // same registry). Without this branch, the popup would fall through to
  // HANDLE_COMPATIBILITY which has loose entries like
  // `json: ["json","in","text","prompt"]` and would suggest media nodes
  // that the new data-handles.ts predicates then reject at drop time.
  //
  // Judged by what THIS handle emits: a scraper's `text` / `image` / `video`
  // pips emit a plain text / image / video (resolveEffectiveSourceType), so
  // only its `json` pip takes this branch — the others fall through to the
  // media candidates, as the drop validator treats them.
  const typedSourceType = direction === "source" && consumerNodeType
    ? resolveEffectiveSourceType(consumerNodeType, handleId)
    : undefined
  if (direction === "source" && consumerNodeType && typedSourceType && TYPED_SOURCE_NODE_TYPES.has(typedSourceType)) {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      // Skip the source node's own type — self-loops are rejected by the
      // cycle guard anyway and surfacing them in the popup is just noise.
      if (option.type === consumerNodeType) continue
      const entries = offeredTargetHandles(option.type)
      if (entries.some((e) => e.accepts(typedSourceType))) {
        direct.push(option)
        directTypes.add(option.type)
      }
    }
    // `compatible: []` is intentional — strict typing for data-category
    // sources. Any node that legitimately consumes a data-node output
    // MUST be registered in TARGET_HANDLE_ACCEPTS to appear in this
    // popup. The pre-fix HANDLE_COMPATIBILITY fallthrough populated a
    // fuzzy "compatible" tier that included media nodes the validator
    // then rejected at drop time; removing it eliminates that mismatch.
    return { direct, compatible: [], directTypes }
  }

  // Identity ref sources (`characterRef`, `faceRef`, …) match no declared input, so the generic
  // pass offers only `in` nodes (never Character Motion's `target`). Options whose
  // TARGET_HANDLE_ACCEPTS entry accepts the identity type are promoted to direct (resolveTargetHandle
  // wires that handle); the generic tiers are kept so the offered set only grows.
  const identitySource = direction === "source" ? identityRefSourceType(handleId) : undefined
  if (identitySource) {
    const generic = classifyByHandleCompatibility(handleId, direction, nodeOptions)
    const genericCompatible = new Set<SceneNodeType>(generic.compatible.map((o) => o.type))
    const direct: NodeOption[] = []
    const compatible: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      const acceptsIdentity = offeredTargetHandles(option.type).some((e) => e.accepts(identitySource))
      if (acceptsIdentity || generic.directTypes.has(option.type)) {
        direct.push(option)
        directTypes.add(option.type)
      } else if (genericCompatible.has(option.type)) {
        compatible.push(option)
      }
    }
    return { direct, compatible, directTypes }
  }

  // Special-case: the `cinematography` / `style` target handle accepts only
  // parameter-picker nodes. v2.1 splits this into `look` and `scene`, but
  // the legacy IDs still resolve here for backwards compat (pre-migration
  // workflows).
  if ((handleId === "cinematography" || handleId === "style") && direction === "target") {
    const excludeMotion = consumerNodeType !== undefined
      && STILL_IMAGE_CONSUMERS.has(consumerNodeType)
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!VISUAL_PARAMETER_PICKER_NODE_TYPES.has(option.type)) continue
      if (excludeMotion && MOTION_ONLY_PICKER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Generate Image v2.1: Look handle (cinematography/camera family pickers).
  if (handleId === "look" && direction === "target") {
    const LOOK_TYPES: ReadonlySet<string> = new Set([
      "setting", "atmosphere", "style", "color-look", "mood", "photographer",
      "aesthetic", "era", "photo-genre", "backdrop", "render-quality",
      "composition-effects", "action-fx", "loop-subject", "post-process-effects",
      "tone", "camera-motion", "lens", "camera-format", "framing", "lighting",
      "exposure-settings", "temporal", "transition", "character-fx", "character-motion",
    ])
    const excludeMotion = consumerNodeType !== undefined && STILL_IMAGE_CONSUMERS.has(consumerNodeType)
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!LOOK_TYPES.has(option.type)) continue
      if (excludeMotion && MOTION_ONLY_PICKER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Generate Image v2.1: Elements handle (Subject / Object family + instrumentation).
  if (handleId === "elements" && direction === "target") {
    const ELEMENTS_TYPES: ReadonlySet<string> = new Set([
      "person", "pose", "animal", "vehicle", "weapon", "furniture", "material",
      "held-prop", "styling", "instrumentation",
    ])
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!ELEMENTS_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // AI Audit: the `analysis` target accepts only nodes that emit a canonical
  // analysis payload. Same set the drop validator and the handle popover use
  // (ANALYSIS_PRODUCER_TYPES), so popup candidates can't diverge from what a
  // drop actually accepts.
  if (handleId === "analysis" && direction === "target") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!ANALYSIS_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Speaker View: the `tracks` target accepts only Speaker Frames' Face tracks
  // (P3.9). Same predicate the drop validator and the handle popover use
  // (ACCEPTS_SPEAKER_TRACKS), so no candidate the drop would reject is offered.
  if (handleId === "tracks" && direction === "target") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!ACCEPTS_SPEAKER_TRACKS(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Generate Image v2: References accepts only image-producing nodes.
  // Uses the shared IMAGE_PRODUCER_TYPES (single source of truth — same
  // set drives isValidGenerateImageConnection at the canvas validator) so
  // popup candidates and drag-to-connect can't diverge.
  if (handleId === "references" && direction === "target") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!IMAGE_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Generate Image v2.1: Assets handle accepts only identity-locking nodes.
  // (Legacy alias `subjects` also matched here pre-v2.1 rename.) Uses the
  // shared IDENTITY_TYPES from generate-image-handles for single-source-
  // of-truth — previously had a local literal that shadowed the import
  // and would silently drift if new identity types landed in the canonical set.
  if ((handleId === "assets" || handleId === "subjects") && direction === "target") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!IDENTITY_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Generate Image v2: Prompt accepts text producers + all visual parameter
  // pickers (as `{Label}` variable sources; the wire is visual per the v2 design).
  if (handleId === "prompt" && direction === "target") {
    const TEXT_TYPES: ReadonlySet<string> = new Set([
      "text-prompt", "ai-writer", "llm-chat", "generate-script",
      "combine-text", "image-to-text", "split-text",
    ])
    const direct: NodeOption[] = []
    const compatible: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (TEXT_TYPES.has(option.type)) {
        direct.push(option)
        directTypes.add(option.type)
      } else if (VISUAL_PARAMETER_PICKER_NODE_TYPES.has(option.type)) {
        compatible.push(option)
      }
    }
    return { direct, compatible, directTypes }
  }

  // Generate Image v2: Negative accepts text producers only (pickers as
  // variable sources work via workflow-wide {Label}, no wire needed).
  if (handleId === "negative" && direction === "target") {
    const TEXT_TYPES: ReadonlySet<string> = new Set([
      "text-prompt", "ai-writer", "llm-chat", "generate-script",
      "combine-text", "image-to-text", "split-text",
    ])
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!TEXT_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Generate Script's settings inputs: exactly what its validator takes (the
  // matching Generation Settings node, plus any text for Tone / Style Guide),
  // read from TARGET_HANDLE_ACCEPTS so the popup and the drop can't differ.
  // Before the generic `field-` branch below, which offers text producers only.
  if (consumerNodeType === "generate-script" && direction === "target" && handleId.startsWith("field-")) {
    const entry = TARGET_HANDLE_ACCEPTS["generate-script"]?.find((e) => e.handleId === handleId)
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!entry?.accepts(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // The Settings input: exactly the Generation Settings nodes its consumer
  // takes, read from TARGET_HANDLE_ACCEPTS so the popup and the drop can't
  // differ.
  if (handleId === SETTINGS_INPUT_HANDLE && direction === "target" && consumerNodeType) {
    const entry = TARGET_HANDLE_ACCEPTS[consumerNodeType]?.find((e) => e.handleId === handleId)
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!entry?.accepts(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // suno-generate field-<key> text inputs: text producers only (the audio
  // pickers stay on audio-style/voice). Mirrors the `negative` branch.
  // Placed after the `cinematography`/`style` branch so a `field-`-prefixed
  // id never reaches that picker branch — and `field-style` neither equals
  // `style` nor starts with `cinematography`, so it's safe regardless.
  if (handleId.startsWith("field-") && direction === "target") {
    const TEXT_TYPES: ReadonlySet<string> = new Set([
      "text-prompt", "ai-writer", "llm-chat", "generate-script",
      "combine-text", "image-to-text", "split-text",
    ])
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!TEXT_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Camera Motion / Transition: startState + endState handles accept
  // hint-producer nodes (visual pickers + tone + text-prompt). Mirrors
  // ACCEPTS_PARAMETER_PICKER in target-handle-registry — the same
  // predicate drives the canvas validator and the drag-glow.
  if (
    (consumerNodeType === "camera-motion" || consumerNodeType === "transition") &&
    direction === "target" &&
    (handleId === "startState" || handleId === "endState")
  ) {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!ACCEPTS_PARAMETER_PICKER(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Character FX `target` and Character Motion `target` / `partner` accept
  // identity-locking ref nodes only (character / face / object / location).
  // See ACCEPTS_CHARACTER_REF in target-handle-registry; the shared
  // hint-builder reads characterName / faceName / objectName / locationName
  // from the source.
  if (
    direction === "target" &&
    ((consumerNodeType === "character-fx" && handleId === "target") ||
      (consumerNodeType === "character-motion" && (handleId === "target" || handleId === "partner")))
  ) {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!IDENTITY_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // FFmpeg consumers' `in` handle — dispatch through
  // isValidFfmpegConnection so the popup's typed-candidate list agrees
  // with the canvas validator (no "popup suggests X, drag rejects X"
  // inconsistency). The 11 ffmpeg target types each route a single
  // `in` handle through ACCEPTS_VIDEO / ACCEPTS_AUDIO / ACCEPTS_MEDIA.
  if (
    consumerNodeType !== undefined
    && FFMPEG_NODE_TYPES.has(consumerNodeType)
    && direction === "target"
    && handleId === "in"
  ) {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      // A node unit is judged by its own declared inputs (unit-connections.ts),
      // the same rule the canvas drop applies; a legacy ffmpeg node by its case.
      if (!(unitConnectionVerdict(consumerNodeType, handleId, option.type) ?? isValidFfmpegConnection(consumerNodeType, handleId, option.type))) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // Audio & Speech typed-handle dispatch (Batch 1 of audio/text migration).
  // For nodes whose `audio` target accepts audio-or-video producers
  // (dubbing, transcribe — both backends extract audio from video
  // transparently), the consumer-type discriminator widens the candidate
  // pool; otherwise audio-only producers.
  if (direction === "target" && handleId === "audio") {
    const includeVideo = consumerNodeType === "dubbing" || consumerNodeType === "transcribe"
    // suno-cover also accepts youtube-video as audio (backend extracts the
    // audio track per input-resolver.ts:1287). youtube-video is in
    // VIDEO_PRODUCER_TYPES so the video toggle wouldn't catch it for
    // suno-cover; special-case here.
    const includeYouTube = consumerNodeType === "suno-cover"
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      const isAudio = AUDIO_PRODUCER_TYPES.has(option.type)
      const isVideo = includeVideo && VIDEO_PRODUCER_TYPES.has(option.type)
      const isYouTube = includeYouTube && option.type === "youtube-video"
      if (!isAudio && !isVideo && !isYouTube) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `ref-audio` accepts audio producers only — used by generate-music's
  // reference-audio slot.
  if (direction === "target" && handleId === "ref-audio") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!AUDIO_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `audio-style` accepts audio-domain pickers (music-genre / music-mood /
  // instrumentation / voice-character / voice-delivery) plus tone +
  // text-prompt — same set as AUDIO_PICKER_TYPES in audio-text-handles.ts.
  if (direction === "target" && handleId === "audio-style") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!AUDIO_PICKER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `voice` (suno-generate / suno-cover / suno-extend) accepts voice-
  // persona producers (suno-voice, voice-character, voice-design's voiceId
  // output). voice-character is a picker AND a producer — treated as a
  // direct match here so the popup surfaces it.
  if (direction === "target" && handleId === "voice") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!VOICE_TARGET_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `picker-json` (any analyzable picker's injected-JSON input) accepts ONLY
  // the describe-to-picker producer. Mirrors the canvas validator's
  // `isAnalyzablePicker(targetType)` branch + ACCEPTS_PICKER_JSON.
  if (direction === "target" && handleId === "picker-json") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (option.type !== "describe-to-picker") continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `text` (Batch 4: combine-text + split-text). combine-text accepts
  // text producers + visual pickers (as text-fragment producers);
  // split-text only accepts text producers. The popup can't distinguish
  // by consumer type here without consumerNodeType, so we return the
  // permissive set (text + visual pickers). The canvas validator's
  // per-consumer predicate enforces the stricter split-text rule.
  if (direction === "target" && handleId === "text") {
    const direct: NodeOption[] = []
    const compatible: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (TEXT_PRODUCER_TYPES.has(option.type)) {
        direct.push(option)
        directTypes.add(option.type)
      } else if (VISUAL_PARAMETER_PICKER_NODE_TYPES.has(option.type)) {
        compatible.push(option)
      }
    }
    return { direct, compatible, directTypes }
  }

  // `video` (Batch 4: split-media's video input) accepts video producers
  // only. (merge-video-audio's video slot is owned by ffmpeg-handles.ts.)
  if (direction === "target" && handleId === "video") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!VIDEO_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `audio1` + `audio2` (suno-mashup) accept audio producers only.
  if (direction === "target" && (handleId === "audio1" || handleId === "audio2")) {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!AUDIO_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `system-prompt` (llm-chat) accepts text producers only. Pickers are
  // excluded — system messages are full-prompt context, not value
  // substitution. Mirrors the canvas validator's branch.
  if (direction === "target" && handleId === "system-prompt") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!TEXT_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  // `transcript` (forced-alignment) accepts text producers only.
  if (direction === "target" && handleId === "transcript") {
    const direct: NodeOption[] = []
    const directTypes = new Set<SceneNodeType>()
    for (const option of nodeOptions) {
      if (!TEXT_PRODUCER_TYPES.has(option.type)) continue
      direct.push(option)
      directTypes.add(option.type)
    }
    return { direct, compatible: [], directTypes }
  }

  return classifyByHandleCompatibility(handleId, direction, nodeOptions)
}

/** Generic tiers: direct when a node's inputs (source) / outputs (target) meet
 *  HANDLE_COMPATIBILITY[handleId]; otherwise compatible via an `in` input / any output. */
function classifyByHandleCompatibility(
  handleId: string,
  direction: "source" | "target",
  nodeOptions: readonly NodeOption[],
): CompatibleNodes {
  const compatibleSet = new Set(HANDLE_COMPATIBILITY[handleId] ?? [handleId])

  const direct: NodeOption[] = []
  const compatible: NodeOption[] = []
  const directTypes = new Set<SceneNodeType>()

  // Single pass: classify each node as direct, compatible, or neither
  for (const option of nodeOptions) {
    const def = NODE_DEF_MAP.get(option.type)
    if (!def) continue

    const handlesToCheck = direction === "source" ? def.inputs : def.outputs
    const hasDirectMatch = handlesToCheck.some((h) => compatibleSet.has(h))

    if (hasDirectMatch) {
      direct.push(option)
      directTypes.add(option.type)
    } else {
      const hasGeneric = direction === "source"
        ? handlesToCheck.includes("in")
        : handlesToCheck.length > 0
      if (hasGeneric) {
        compatible.push(option)
      }
    }
  }

  return { direct, compatible, directTypes }
}

/**
 * The pip the add-node popup wires its new node on: an input (`direction`
 * "source" — the wire leaves the other node's output `sourceHandleId`) or an
 * output ("target" — the wire enters the other node's input `sourceHandleId`).
 *
 * Given the other node's type (`counterpartType`), it is the pip a drop would
 * use: the pip a UGC wire (or a public input made for a UGC output) names for
 * the pair; else the loose pick below when the drop validator accepts it; else
 * the first declared pip the validator accepts — the rule
 * `collectTargetCandidates` uses for pip popovers. The List's quick-add
 * `col_add` is the store's own rewiring and stays as it is.
 */
export function resolveTargetHandle(
  nodeType: SceneNodeType,
  sourceHandleId: string,
  direction: "source" | "target",
  counterpartType?: string,
): string {
  const def = NODE_DEF_MAP.get(nodeType)
  if (!def) return direction === "source" ? "in" : "out"
  const picked = loosePip(nodeType, def, sourceHandleId, direction)
  if (!counterpartType || picked === LOOP_COL_ADD_HANDLE) return picked
  const wired = direction === "source"
    ? ugcInputReading(nodeType, counterpartType, sourceHandleId)
    : (() => {
        const made = ugcOutputReadBy(counterpartType, sourceHandleId)
        return made?.type === nodeType ? made.handle : undefined
      })()
  if (wired) return wired
  const accepted = (pip: string): boolean =>
    direction === "source"
      ? dropAccepts(counterpartType, sourceHandleId, nodeType, pip)
      : dropAccepts(nodeType, pip, counterpartType, sourceHandleId)
  if (accepted(picked)) return picked
  return (direction === "source" ? def.inputs : def.outputs).find(accepted) ?? picked
}

/**
 * The edge the add-node popup draws between its new node and the pip it was
 * opened from: on the pip a drop would use (`resolveTargetHandle`), and only
 * when a drop would accept it — never an edge the canvas refuses (null then;
 * the node is still added). The List's quick-add `col_add` is the store's own
 * rewiring (onConnect turns it into a column), not a pip to check; without the
 * other node's type there is nothing to judge against, so the edge is drawn.
 */
export function addNodeConnection(
  context: Pick<ConnectionContext, "nodeId" | "handleId" | "direction">,
  newNode: { readonly id: string; readonly type: SceneNodeType },
  counterpartType: string | undefined,
): { source: string; sourceHandle: string; target: string; targetHandle: string } | null {
  const pip = resolveTargetHandle(newNode.type, context.handleId, context.direction, counterpartType)
  const connection = context.direction === "source"
    ? { source: context.nodeId, sourceHandle: context.handleId, target: newNode.id, targetHandle: pip }
    : { source: newNode.id, sourceHandle: pip, target: context.nodeId, targetHandle: context.handleId }
  if (pip === LOOP_COL_ADD_HANDLE || !counterpartType) return connection
  const typeOf = (id: string) => (id === newNode.id ? newNode.type : id === context.nodeId ? counterpartType : undefined)
  return isValidWorkflowConnection(connection, typeOf) ? connection : null
}

const DROP_SOURCE = "__drop-source"
const DROP_TARGET = "__drop-target"

/** Whether the drop validator accepts a wire between two node types, pip to pip (two fresh nodes, so no cycle to check). */
function dropAccepts(sourceType: string, sourceHandle: string, targetType: string, targetHandle: string): boolean {
  return isValidWorkflowConnection(
    { source: DROP_SOURCE, sourceHandle, target: DROP_TARGET, targetHandle },
    (id) => (id === DROP_SOURCE ? sourceType : id === DROP_TARGET ? targetType : undefined),
  )
}

/**
 * The UGC video nodes in the add-node popup, either direction. A UGC wire
 * reads ONE output of ONE node, which no source type tells (from UGC Clips'
 * `clips`, UGC Clip — never UGC Cards, whose Script input reads `plan-out`),
 * so the offer asks the drop validator itself: a node is offered when a drop
 * would accept it. From a UGC output the node made to read it is direct and
 * the rest compatible. UGC Creator's `image` is any image producer's pip and
 * takes the generic image path. A UGC text pip (the script's category, the
 * clips' transcript, the cards' Notes) stays here: offered by handle id alone
 * it would list the JSON inputs that share its name (Apply EDL's transcript).
 */
function ugcCompatibleNodes(
  handleId: string,
  direction: "source" | "target",
  nodeOptions: readonly NodeOption[],
  consumerNodeType: string | undefined,
): CompatibleNodes | undefined {
  if (!consumerNodeType) return undefined
  if (direction === "target") {
    if (!ugcTargetHandle(consumerNodeType, handleId)) return undefined
    const feeding = nodeOptions.filter(
      (option) =>
        option.type !== consumerNodeType &&
        (NODE_DEF_MAP.get(option.type)?.outputs ?? []).some((pip) => dropAccepts(option.type, pip, consumerNodeType, handleId)),
    )
    return { direct: feeding, compatible: [], directTypes: new Set(feeding.map((o) => o.type)) }
  }
  if (!UGC_NODE_TYPES.has(consumerNodeType)) return undefined
  // What the pip passes for (a text pip is a plain text): the type each input's own rule sees.
  const emitted = resolveEffectiveSourceType(consumerNodeType, handleId)
  if (IMAGE_PRODUCER_TYPES.has(emitted)) return undefined
  const madeFor: NodeOption[] = []
  const others: NodeOption[] = []
  for (const option of nodeOptions) {
    if (option.type === consumerNodeType) continue
    if (ugcInputReading(option.type, consumerNodeType, handleId)) {
      madeFor.push(option)
      continue
    }
    const entries = offeredTargetHandles(option.type)
    if (entries.some((e) => e.accepts(emitted) && dropAccepts(consumerNodeType, handleId, option.type, e.handleId))) others.push(option)
  }
  const direct = madeFor.length > 0 ? madeFor : others
  return { direct, compatible: madeFor.length > 0 ? others : [], directTypes: new Set(direct.map((o) => o.type)) }
}

/** The pip a loose handle-id match picks, before any drop check (the popup's long-standing rule). */
function loosePip(
  nodeType: SceneNodeType,
  def: { readonly inputs: ReadonlyArray<string>; readonly outputs: ReadonlyArray<string> },
  sourceHandleId: string,
  direction: "source" | "target",
): string {
  const compatible = HANDLE_COMPATIBILITY[sourceHandleId] ?? [sourceHandleId]

  if (direction === "source") {
    // List nodes use "col_add" quick-add. The col_add handler in
    // use-workflow-store auto-detects the column type from the source AND
    // sets column[0].connectedSourceId / type / name. Routing to the
    // static "in" pip instead would leave column metadata unset, which
    // breaks clearConnectedListRows (run-handlers.ts) on subsequent runs
    // and confuses any later col_add drop (soleEmptyCol check would still
    // see col[0] as empty and clobber it). The popover Connect button
    // still wires to "in" directly (via TARGET_HANDLE_ACCEPTS) — that
    // path is the passthrough flow and doesn't need column metadata.
    if (nodeType === "list") return LOOP_COL_ADD_HANDLE
    // Identity ref source → the first registry handle accepting that identity type (the
    // entries getCompatibleNodes promotes), never a phantom `in` (Character Motion / FX).
    // A Generation Settings node → the handle that takes it (Settings, or
    // Generate Script's field-*), which no loose handle map knows.
    const typedSource = identityRefSourceType(sourceHandleId) ?? settingsSourceTypeForHandle(sourceHandleId)
    const accepting = typedSource
      ? offeredTargetHandles(nodeType).find((e) => e.accepts(typedSource))
      : undefined
    if (accepting) return accepting.handleId
    return def.inputs.find((h) => compatible.includes(h)) ?? "in"
  } else {
    return def.outputs.find((h) => compatible.includes(h)) ?? def.outputs[0] ?? "out"
  }
}
