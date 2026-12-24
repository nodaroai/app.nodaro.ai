import { ANALYZABLE_PICKER_TYPES } from "@nodaro/prompts/picker-catalogs"
import { NODE_DEFINITIONS, OVERLAY_HANDLE_IDS } from "@/types/nodes"
import { VIDEO_OVERLAY_HANDLE_IDS } from "@nodaro/shared/video"
import { SETTINGS_INPUT_HANDLE, IMAGE_PRODUCER_TYPES, DYNAMIC_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { GENERATE_IMAGE_INPUT_HANDLES, IDENTITY_TYPES, isValidGenerateImageConnection } from "./generate-image-handles"
import { GENERATE_VIDEO_INPUT_HANDLES, isValidGenerateVideoConnection } from "./generate-video-handles"
import { GENERATE_VIDEO_PRO_INPUT_HANDLES, isValidGenerateVideoProConnection } from "./generate-video-pro-handles"
import { EDIT_VIDEO_PRO_INPUT_HANDLES, isValidEditVideoProConnection } from "./edit-video-pro-handles"
import { VIDEO_RETAKE_HANDLE_IDS, isValidVideoRetakeConnection } from "./video-retake-handles"
import { isValidVideoSfxConnection } from "./video-sfx-handles"
import { ACCEPTS_VIDEO, ACCEPTS_AUDIO, ACCEPTS_MEDIA, ACCEPTS_CAPTION_PLAN, unitInputAccepts } from "./ffmpeg-handles"
import { UNIT_NODE_DEFINITIONS } from "./unit-definitions"
import { composeRecordAfter } from "./unit-compose"
// @registry-enumerates TARGET_HANDLE_ACCEPTS carries every node unit's declared inputs
import { ACCEPTS_BRAND_TEXT, ACCEPTS_CONTENT_MATERIAL, ACCEPTS_POST_LINK, ACCEPTS_RECIPE } from "./content-handles"
import { ACCEPTS_VIDEO_OR_POST_LINK } from "./video-analysis-handles"
import { UGC_TARGET_HANDLES } from "./ugc-handles"
import { REPLACE_AUDIO_TARGET_HANDLES } from "./replace-audio-handles"
import { isTargetHandleWithheld } from "./target-handle-availability"
import {
  isValidListNodeConnection,
  isValidWebScrapeConnection,
  isValidExtractFieldConnection,
  isValidFilterListConnection,
  isValidDeduplicateConnection,
  isValidMergeListsConnection,
  isValidSortListConnection,
  isValidSelectorConnection,
  isDataProducer,
  ACCEPTS_ANALYSIS,
  ACCEPTS_JSON,
  ACCEPTS_SPEAKER_TRACKS,
} from "./data-handles"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES, isVisualPickerType } from "./parameter-picker-types"
import { SCENE3D_HANDLE_LABELS, isValidScene3DConnection } from "./scene3d-handles"
import {
  IMAGE_PRODUCER_HANDLE_LABELS,
  isValidEditImageConnection,
  isValidModifyImageConnection,
  isValidImageToImageConnection,
  isValidGenerateMaskConnection,
  isValidPaintMaskConnection,
  isValidImageCollageConnection,
  isValidImageOverlayConnection,
  isValidVideoOverlayConnection,
  isValidUpscaleImageConnection,
  isValidRemoveBackgroundConnection,
  isValidFaceSwapConnection,
  isValidImageToTextConnection,
} from "./image-producer-handles"
import {
  VIDEO_PRODUCER_HANDLE_LABELS,
  isValidVideoToVideoConnection,
  isValidVideoUpscaleConnection,
  isValidVideoDepthConnection,
  isValidExtendVideoConnection,
  isValidLipSyncConnection,
  isValidStillToVideoConnection,
  isValidSlideshowConnection,
  isValidSpeechToVideoConnection,
  isValidMotionTransferConnection,
  isValidAiAvatarConnection,
  isValidCinematicAvatarConnection,
  isValidSwitchXConnection,
  isValidVideoMaskConnection,
  isValidMaskCompositeConnection,
} from "./video-producer-handles"
import {
  IDENTITY_HANDLE_LABELS,
  isValidCharacterConnection,
  isValidFaceConnection,
  isValidObjectConnection,
  isValidCreatureConnection,
  isValidLocationConnection,
} from "./identity-handles"
import {
  AUDIO_TEXT_HANDLE_LABELS,
  isValidTextToSpeechConnection,
  isValidTextToAudioConnection,
  isValidGenerateMusicConnection,
  isValidAudioIsolationConnection,
  isValidAudioSeparationConnection,
  isValidTextToDialogueConnection,
  isValidVoiceChangerConnection,
  isValidDubbingConnection,
  isValidVoiceRemixConnection,
  isValidVoiceDesignConnection,
  isValidForcedAlignmentConnection,
  isValidSunoGenerateConnection,
  isValidSunoCoverConnection,
  isValidSunoExtendConnection,
  isValidSunoLyricsConnection,
  isValidSunoSeparateConnection,
  isValidSunoMusicVideoConnection,
  isValidSunoMashupConnection,
  isValidSunoReplaceSectionConnection,
  isValidSunoStyleBoostConnection,
  isValidSunoAddInstrumentalConnection,
  isValidSunoAddVocalsConnection,
  isValidSunoConvertWavConnection,
  isValidSunoUploadExtendConnection,
  isValidGenerateScriptConnection,
  GENERATE_SCRIPT_FIELD_HANDLES,
  isValidLlmChatConnection,
  isValidTranscribeConnection,
  isValidSplitMediaConnection,
  isValidCombineTextConnection,
  isValidSplitTextConnection,
  isValidPreviewConnection,
} from "./audio-text-handles"

export interface TargetHandleEntry {
  readonly handleId: string
  /** Human-readable label for the candidate-row chip in source-direction
   *  popovers (e.g. "Start state", "Look"). Falls back to raw handleId in
   *  the UI when omitted. Kept optional so additions don't churn every
   *  entry — only the user-facing handles in the popover need a label. */
  readonly label?: string
  readonly accepts: (sourceType: string) => boolean
}

/**
 * Sources whose output contributes a USABLE prompt-hint clause to
 * camera-motion / transition targets. This is a VISUAL subset of the
 * dispatch cases in `packages/shared/src/parameter-prompt-hint.ts` — audio
 * pickers (music-genre / music-mood / instrumentation / voice-*) DO have
 * cases in that switch, but their fragments are musical and nonsensical
 * on a video-motion wire, so they're excluded here.
 *
 * Size + content pinned by the drift-catcher test in
 * `target-handle-registry.test.ts` — adding a new visual picker means
 * updating that count, which forces a deliberate change rather than a
 * silent drift.
 *
 * MODULE-INIT GUARD: VISUAL_PARAMETER_PICKER_NODE_TYPES MUST be a non-empty
 * Set when this module loads. If it isn't, the spread silently produces
 * a Set containing only the two literals ("tone", "text-prompt"), which
 * passes a naive size check but represents a real misconfiguration
 * (parameter-picker-types export was renamed / cleared) that would
 * cascade into broken camera-motion / transition wiring.
 *
 * The previous size===0 guard was unreachable because the unconditional
 * literals made size >= 2 always — replaced here with an INPUT-side
 * check on the spread source.
 *
 * Recovery strategy: console.error + degraded fallback instead of
 * throwing at module init. A throw here takes down the entire editor
 * (the module is statically imported by the canvas + popover), and a
 * future circular-import or HMR race condition that briefly makes
 * VISUAL_PARAMETER_PICKER_NODE_TYPES undefined would be impossible to
 * diagnose. Better: log loudly and continue with an empty visual-picker
 * spread — typed-handle validation will be incomplete (camera-motion /
 * transition state handles won't accept visual pickers, only tone +
 * text-prompt) but the editor still loads.
 */
let _visualPickerSet: ReadonlySet<string> = VISUAL_PARAMETER_PICKER_NODE_TYPES
if (
  !(VISUAL_PARAMETER_PICKER_NODE_TYPES instanceof Set) ||
  VISUAL_PARAMETER_PICKER_NODE_TYPES.size === 0
) {
  console.error(
    "[target-handle-registry] VISUAL_PARAMETER_PICKER_NODE_TYPES is missing or empty — " +
    "typed-handle validation will be incomplete (visual pickers won't accept on camera-motion / transition state handles). " +
    "Check parameter-picker-types.ts for export issues or a circular import.",
  )
  _visualPickerSet = new Set<string>()
}
const HINT_PRODUCER_TYPES: ReadonlySet<string> = new Set<string>([
  ..._visualPickerSet,
  "tone",
  "text-prompt",
])

/**
 * Camera-motion / transition startState+endState handles accept any source
 * whose output contributes a usable visual prompt-hint fragment. Drift is
 * caught by `target-handle-registry.test.ts` (pinned size + contained
 * tokens + audio exclusion).
 */
export const ACCEPTS_PARAMETER_PICKER = (sourceType: string): boolean => HINT_PRODUCER_TYPES.has(sourceType)

/**
 * Character-fx's `target` handle accepts identity-locking ref nodes only —
 * character / face / object / location. See
 * packages/shared/src/parameter-prompt-hint.ts:178-202: the character-fx
 * branch walks incoming edges on `targetHandle === "target"` and calls
 * `extractCharacterRefName(src)`, which extracts the `characterName` /
 * `faceName` / `objectName` / `locationName` field from one of those four
 * ref types. Pickers / image producers contribute nothing here.
 */
export const ACCEPTS_CHARACTER_REF = (sourceType: string): boolean => IDENTITY_TYPES.has(sourceType)

/**
 * Reference Sheet's `in` handle accepts ONLY the three composable entity kinds —
 * character / object / location. Deliberately NARROWER than ACCEPTS_CHARACTER_REF
 * (which also admits `face`): the reference-sheet route + worker only know how to
 * load panels from `characters` / `objects` / `locations` rows (see
 * `routes/reference-sheet.ts` TABLE map + `EntityKind` in @nodaro/shared). A face
 * has no panel buckets, so it must not light up the pip or pass drop validation.
 */
export const ACCEPTS_ENTITY_REF = (sourceType: string): boolean =>
  sourceType === "character" || sourceType === "object" || sourceType === "location"

/**
 * Lottie Overlay's `lottie` target accepts authored-animation producers — the
 * motion-graphics node running its Lottie engine, which emits the authored
 * Lottie JSON's R2 URL on its `lottie` source handle (Phase 4). The runtime
 * resolver (input-resolver.ts) routes any URL on the `lottie` targetHandle into
 * `lottieAssets`, but only motion-graphics produces a placeable Lottie document,
 * so only it lights up the pip + appears as a source-direction candidate.
 */
export const ACCEPTS_LOTTIE_ASSET = (sourceType: string): boolean => sourceType === "motion-graphics"

/**
 * The Person picker's `picker-json` target accepts ONLY the describe-to-picker
 * producer — the single node that emits catalog-valid picker JSON (from a
 * vision-LLM image analysis) on its `picker-json` source handle. The Person
 * consumer subscribes to that JSON and applies it to its 29 dimension fields.
 * Symmetric to the source-side rule in connection-validation.ts
 * (`picker-json` source → person `picker-json` target).
 */
export const ACCEPTS_PICKER_JSON = (sourceType: string): boolean => sourceType === "describe-to-picker"

/** Friendly labels for Generate Image's six input handles, used by the
 *  candidate-row chip in source-direction popovers. */
const GENERATE_IMAGE_HANDLE_LABELS: Record<string, string> = {
  prompt: "Prompt",
  negative: "Negative",
  references: "References",
  videoReference: "Video Reference",
  assets: "Assets",
  elements: "Elements",
  look: "Look",
  [SETTINGS_INPUT_HANDLE]: "Settings",
}

/** Friendly labels for Generate Video's input handles (mirrors the node
 *  component's HandleWithPopover `label` props), and Generate Video Pro's —
 *  it has the same handles by construction (generate-video-pro-handles.ts).
 *  There is no exported GENERATE_VIDEO_*_LABELS map — kept local like
 *  GENERATE_IMAGE_HANDLE_LABELS. */
const GENERATE_VIDEO_HANDLE_LABELS: Record<string, string> = {
  prompt: "Prompt",
  negative: "Negative",
  startFrame: "Start Frame",
  endFrame: "End Frame",
  imageReferences: "Image Refs",
  videoReferences: "Video Refs",
  audio: "Audio",
  audioReferences: "Audio Refs",
  assets: "Assets",
  elements: "Elements",
  look: "Look",
  [SETTINGS_INPUT_HANDLE]: "Settings",
}

/** Friendly labels for Edit Video Pro's three input handles — sibling of
 *  Generate Video Pro's labels with `video` swapped in for startFrame
 *  (the required source clip to edit, not an optional reference frame). No
 *  exported EDIT_VIDEO_PRO_*_LABELS map — kept local like its sibling. */
const EDIT_VIDEO_PRO_HANDLE_LABELS: Record<string, string> = {
  video: "Video",
  prompt: "Prompt",
  imageReferences: "Image Refs",
}

/** Friendly labels for Video Retake's three input handles (video-retake-handles.ts
 *  exports only the IDs, no label map — mirror the node component's labels). */
const VIDEO_RETAKE_HANDLE_LABELS: Record<string, string> = {
  video: "Video",
  prompt: "Prompt",
  look: "Look",
}

/**
 * Hand-authored base of per-node-type target handles + accept predicates.
 * The exported `TARGET_HANDLE_ACCEPTS` (below) is this PLUS a generated
 * picker-json entry per analyzable picker, so picker-json membership stays
 * set-driven. Add non-picker-json typed handles here.
 */
const BASE_TARGET_HANDLE_ACCEPTS: Record<string, ReadonlyArray<TargetHandleEntry>> = {
  // Generate Image uses the VISUAL-picker predicate (audio pickers like
  // music-genre / voice-* never feed a still-image target). This matches
  // connection-validation.ts:71 so the pip's "valid candidate" highlight
  // and the actual drop validator agree — without this alignment, audio
  // pickers light up Generate Image's pip during a drag but the drop fails.
  "generate-image": GENERATE_IMAGE_INPUT_HANDLES.map((handleId) => ({
    handleId,
    label: GENERATE_IMAGE_HANDLE_LABELS[handleId] ?? handleId,
    accepts: (sourceType: string) =>
      isValidGenerateImageConnection(handleId, sourceType, isVisualPickerType),
  })),
  // Generate Video mirrors Generate Image: eleven typed input handles built
  // from GENERATE_VIDEO_INPUT_HANDLES so the popover candidate set can't drift
  // from the rendered handle set. Uses isVisualPickerType to match the drop
  // validator's dispatch in connection-validation.ts (line ~351).
  "generate-video": GENERATE_VIDEO_INPUT_HANDLES.map((handleId) => ({
    handleId,
    label: GENERATE_VIDEO_HANDLE_LABELS[handleId] ?? handleId,
    accepts: (sourceType: string) =>
      isValidGenerateVideoConnection(handleId, sourceType, isVisualPickerType),
  })),
  // Generate Video Pro mirrors Generate Video (the same handles by
  // construction), built from GENERATE_VIDEO_PRO_INPUT_HANDLES so the popover
  // candidate set can't drift from the rendered handle set.
  "generate-video-pro": GENERATE_VIDEO_PRO_INPUT_HANDLES.map((handleId) => ({
    handleId,
    label: GENERATE_VIDEO_HANDLE_LABELS[handleId] ?? handleId,
    accepts: (sourceType: string) =>
      isValidGenerateVideoProConnection(handleId, sourceType, isVisualPickerType),
  })),
  // Edit Video Pro mirrors Generate Video Pro, with `video` swapped in for
  // startFrame (the required source clip to edit) — built from
  // EDIT_VIDEO_PRO_INPUT_HANDLES so the popover candidate set can't drift
  // from the rendered handle set.
  "edit-video-pro": EDIT_VIDEO_PRO_INPUT_HANDLES.map((handleId) => ({
    handleId,
    label: EDIT_VIDEO_PRO_HANDLE_LABELS[handleId] ?? handleId,
    accepts: (sourceType: string) =>
      isValidEditVideoProConnection(handleId, sourceType, isVisualPickerType),
  })),
  "camera-motion": [
    { handleId: "startState", label: "Start state", accepts: ACCEPTS_PARAMETER_PICKER },
    { handleId: "endState",   label: "End state",   accepts: ACCEPTS_PARAMETER_PICKER },
  ],
  // Transition mirrors camera-motion: its startState/endState wires carry
  // prompt hints from parameter pickers, not image frames. See
  // packages/shared/src/parameter-prompt-hint.ts:150-176 (transition branch
  // walks incoming edges and calls getParameterPromptHint on each source).
  "transition": [
    { handleId: "startState", label: "Start state", accepts: ACCEPTS_PARAMETER_PICKER },
    { handleId: "endState",   label: "End state",   accepts: ACCEPTS_PARAMETER_PICKER },
  ],
  // Character-fx accepts ONLY identity refs on its `target` handle. The
  // shared hint-builder reads `characterName`/`faceName`/`objectName`/
  // `locationName` from the source — pickers and image producers contribute
  // nothing.
  "character-fx": [
    { handleId: "target", label: "Target subject", accepts: ACCEPTS_CHARACTER_REF },
  ],
  "character-motion": [ // identity refs (creatures included): target names "the subject", partner names "the partner"
    { handleId: "target", label: "Target subject", accepts: ACCEPTS_CHARACTER_REF },
    { handleId: "partner", label: "Partner", accepts: ACCEPTS_CHARACTER_REF }],

  // Reference Sheet takes ONE entity ref on its `in` handle (character / object /
  // location). The executor walks this edge to the upstream entity's (kind, DB id)
  // and composes a sheet from the panels that entity already has.
  "reference-sheet": [
    { handleId: "in", label: "Subject", accepts: ACCEPTS_ENTITY_REF },
  ],

  // FFmpeg / pure-processing nodes — every entry's accepts predicate
  // mirrors `isValidFfmpegConnection` in ffmpeg-handles.ts. Source-
  // direction popovers (drag from a producer's output pip) walk this
  // map to find which ffmpeg consumers + handles light up.
  "trim-video":         [{ handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO }],
  // Video Analysis takes ONE video on its `video` target (a file, or a post's
  // link from a text output) and emits a scene-breakdown JSON on its `json`
  // source. Video and text producers light up here.
  "video-analysis":     [{ handleId: "video", label: "Video", accepts: ACCEPTS_VIDEO_OR_POST_LINK }],
  // Content Recipe reads one post's material (a Video Analysis, a scraped post,
  // a caption) on `in` and cites the post's link from `link` (a Video URL
  // node's page link, or text). Same predicates as the node's own pips.
  "content-recipe":     [
    { handleId: "in",   label: "Source material", accepts: ACCEPTS_CONTENT_MATERIAL },
    { handleId: "link", label: "Source post", accepts: ACCEPTS_POST_LINK },
  ],
  // Content Ideas folds every recipe wired into `recipes`; the brand profile
  // is a text field it can also take from a wire.
  "content-ideas":      [
    { handleId: "recipes",     label: "Recipes", accepts: ACCEPTS_RECIPE },
    { handleId: "field-brand", label: "Brand",   accepts: ACCEPTS_BRAND_TEXT },
  ],
  // The five UGC video nodes: the same rows their own pips render
  // (ugc-handles.ts), so the popover and the node cannot disagree.
  ...UGC_TARGET_HANDLES,
  // AI Audit re-watches ONE clip against an OPTIONAL finished analysis. Both
  // targets are enumerated so a video producer AND an analysis producer each
  // light up the right pip (an unwired `analysis` is a valid, pricier run).
  "video-audit":        [
    { handleId: "video", label: "Video", accepts: ACCEPTS_VIDEO },
    { handleId: "analysis", label: "Analysis", accepts: ACCEPTS_ANALYSIS },
  ],
  "combine-videos":     [{ handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO }],
  // apply-edl: a required EDL (json), an optional Transcript (json), and
  // optional positional media-URL overrides (video or audio).
  // camera-switch: the edit (an Edit Plan EDL), the diarized transcript, and
  // an optional speaker map (who is on which camera) — all json.
  "camera-switch":      [
    { handleId: "edl", label: "EDL", accepts: ACCEPTS_JSON },
    { handleId: "transcript", label: "Transcript", accepts: ACCEPTS_JSON },
    { handleId: "speakerMap", label: "Speaker map", accepts: ACCEPTS_JSON },
  ],
  // speaker-frames: an edit (one, or a clip pack folded into one run) OR a bare
  // video, and the renamed transcript (json).
  "speaker-frames":     [
    { handleId: "edl", label: "EDL", accepts: ACCEPTS_JSON },
    { handleId: "video", label: "Video", accepts: ACCEPTS_VIDEO },
    { handleId: "transcript", label: "Transcript", accepts: ACCEPTS_JSON },
  ],
  "apply-edl":          [
    { handleId: "edl", label: "EDL", accepts: ACCEPTS_JSON },
    { handleId: "transcript", label: "Transcript", accepts: ACCEPTS_JSON },
    { handleId: "sources", label: "Sources", accepts: ACCEPTS_MEDIA },
  ],
  // speaker-view: the edit (an EDL) and the diarized transcript, both json, and
  // the face tracks (P3.9). No `sources` handle: media resolves from the EDL's
  // own URLs (SV15).
  "speaker-view":       [
    { handleId: "edl", label: "EDL", accepts: ACCEPTS_JSON },
    // A bare video INSTEAD of an edit (decided 2026-10-11): exactly one of the two.
    { handleId: "video", label: "Video", accepts: ACCEPTS_VIDEO },
    { handleId: "transcript", label: "Transcript", accepts: ACCEPTS_JSON },
    // P3.9: Speaker Frames' face tracks (its `tracks` output), and nothing else.
    { handleId: "tracks", label: "Face tracks", accepts: ACCEPTS_SPEAKER_TRACKS },
  ],
  // edit-plan: a required Transcript (json), optional silence ranges (json),
  // optional audio-sync offsets (json) and the wired media sources.
  "edit-plan":          [
    { handleId: "transcript", label: "Transcript", accepts: ACCEPTS_JSON },
    { handleId: "silence", label: "Silence", accepts: ACCEPTS_JSON },
    { handleId: "offsets", label: "Offsets (Audio Sync)", accepts: ACCEPTS_JSON },
    { handleId: "sources", label: "Sources", accepts: ACCEPTS_MEDIA },
  ],
  "extract-frame":      [{ handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO }],
  "loop-video":         [{ handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO }],
  "resize-video":       [{ handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO }],
  // add-captions: the video to caption, plus an optional Transcript (json) —
  // from transcribe or apply-edl's remapped json — burned in as timed captions.
  "add-captions":       [
    { handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO },
    { handleId: "transcript", label: "Transcript", accepts: ACCEPTS_JSON },
    { handleId: "captionPlan", label: "Caption plan", accepts: ACCEPTS_CAPTION_PLAN },
  ],
  "extract-audio":      [{ handleId: "in", label: "Video", accepts: ACCEPTS_VIDEO }],
  "trim-audio":         [{ handleId: "in", label: "Audio", accepts: ACCEPTS_AUDIO }],
  "combine-audio":      [{ handleId: "in", label: "Audio", accepts: ACCEPTS_AUDIO }],
  "mix-audio":          [{ handleId: "in", label: "Audio", accepts: ACCEPTS_MEDIA }],
  "audio-fx":           [{ handleId: "in", label: "Audio", accepts: ACCEPTS_AUDIO }],
  "merge-video-audio":  [{ handleId: "in", label: "Video + Audio", accepts: ACCEPTS_MEDIA }],
  // Replace Audio: the video on `in`, the new music (an audio, or a video's
  // sound) on `music` — the same rows its own pips render (replace-audio-handles.ts).
  "replace-audio":      REPLACE_AUDIO_TARGET_HANDLES,
  "adjust-volume":     [{ handleId: "in", label: "Video or Audio", accepts: ACCEPTS_MEDIA }],
  "pitch-tempo":        [{ handleId: "in", label: "Video or Audio", accepts: ACCEPTS_MEDIA }],
  "silence-detect":     [{ handleId: "in", label: "Audio or Video", accepts: ACCEPTS_MEDIA }],
  // Audio Sync: 2–6 recordings (audio or video) on one ordered `sources` handle
  // — mirrors its dedicated branch in connection-validation.ts (like
  // apply-edl's `sources`, not an ffmpeg-family `in` handle).
  "audio-sync":         [{ handleId: "sources", label: "Sources", accepts: ACCEPTS_MEDIA }],

  // Assemble Narrated Video — TWO distinct typed handles (video clips list,
  // voice audio list) rather than the ffmpeg family's shared single `in`, so
  // it gets its own entry instead of joining the block above. Mirrors the
  // dedicated dispatch in connection-validation.ts.
  "assemble-narrated-video": [
    { handleId: "video", label: "Clips",  accepts: ACCEPTS_VIDEO },
    { handleId: "audio", label: "Voices", accepts: ACCEPTS_AUDIO },
  ],

  // Lottie Overlay — `video` accepts video producers; `lottie` accepts the
  // motion-graphics lottie engine (authored animation assets). Lets a
  // motion-graphics source pip's popover surface "→ Lottie" as a candidate.
  "lottie-overlay":     [
    { handleId: "video",  label: "Video",  accepts: ACCEPTS_VIDEO },
    { handleId: "lottie", label: "Lottie", accepts: ACCEPTS_LOTTIE_ASSET },
  ],

  // 3D Scene previz — `references` takes image/video producers the authoring
  // LLM reads; Generate 3D Scene's `prompt` takes text that becomes its brief
  // (a Video Analysis included); Edit 3D Scene's `scene` takes an upstream 3D
  // scene plan (which travels on the source's `composition` pip).
  "generate-3d-scene": [
    { handleId: "prompt",     label: SCENE3D_HANDLE_LABELS.prompt,     accepts: (s) => isValidScene3DConnection("prompt", s) },
    { handleId: "references", label: SCENE3D_HANDLE_LABELS.references, accepts: (s) => isValidScene3DConnection("references", s) },
  ],
  "edit-3d-scene": [
    { handleId: "scene",      label: SCENE3D_HANDLE_LABELS.scene,      accepts: (s) => isValidScene3DConnection("scene", s) },
    { handleId: "references", label: SCENE3D_HANDLE_LABELS.references, accepts: (s) => isValidScene3DConnection("references", s) },
  ],
  "pro-3d-render": [
    { handleId: "scene",      label: SCENE3D_HANDLE_LABELS.scene,      accepts: (s) => isValidScene3DConnection("scene", s) },
    { handleId: "references", label: SCENE3D_HANDLE_LABELS.references, accepts: (s) => isValidScene3DConnection("references", s) },
  ],

  // ─── Audio & Speech (Batch 1 of audio/text typed-handles migration) ───
  // Each predicate's accepts is built inline from the per-handle predicate
  // in audio-text-handles.ts so source-direction popover candidate
  // enumeration uses the SAME rules as drag-to-connect validation.
  "text-to-speech": [
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["text-to-speech"].prompt, accepts: (s) => isValidTextToSpeechConnection("prompt", s, isVisualPickerType) },
  ],
  "text-to-audio": [
    { handleId: "prompt",       label: AUDIO_TEXT_HANDLE_LABELS["text-to-audio"].prompt,         accepts: (s) => isValidTextToAudioConnection("prompt",       s, isVisualPickerType) },
    { handleId: "audio-style",  label: AUDIO_TEXT_HANDLE_LABELS["text-to-audio"]["audio-style"], accepts: (s) => isValidTextToAudioConnection("audio-style",  s, isVisualPickerType) },
  ],
  "generate-music": [
    { handleId: "prompt",       label: AUDIO_TEXT_HANDLE_LABELS["generate-music"].prompt,         accepts: (s) => isValidGenerateMusicConnection("prompt",       s, isVisualPickerType) },
    { handleId: "ref-audio",    label: AUDIO_TEXT_HANDLE_LABELS["generate-music"]["ref-audio"],   accepts: (s) => isValidGenerateMusicConnection("ref-audio",    s, isVisualPickerType) },
    { handleId: "audio-style",  label: AUDIO_TEXT_HANDLE_LABELS["generate-music"]["audio-style"], accepts: (s) => isValidGenerateMusicConnection("audio-style",  s, isVisualPickerType) },
  ],
  "audio-isolation": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["audio-isolation"].audio, accepts: (s) => isValidAudioIsolationConnection("audio", s) },
  ],
  // audio-separation (Demucs) — single `audio` target; the 7 stem outputs are
  // SOURCE handles. No AUDIO_TEXT_HANDLE_LABELS entry, so a literal label.
  "audio-separation": [
    { handleId: "audio", label: "Audio", accepts: (s) => isValidAudioSeparationConnection("audio", s) },
  ],
  "text-to-dialogue": [
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["text-to-dialogue"].prompt, accepts: (s) => isValidTextToDialogueConnection("prompt", s, isVisualPickerType) },
    { handleId: "audioReferences", label: AUDIO_TEXT_HANDLE_LABELS["text-to-dialogue"].audioReferences, accepts: (s) => isValidTextToDialogueConnection("audioReferences", s, isVisualPickerType) },
    { handleId: "imageReferences", label: AUDIO_TEXT_HANDLE_LABELS["text-to-dialogue"].imageReferences, accepts: (s) => isValidTextToDialogueConnection("imageReferences", s, isVisualPickerType) },
  ],
  // voice-changer / voice-changer-pro are dual-mode: an `audio` input revoices
  // audio→audio; a `video` input revoices the talking clip (backend demuxes,
  // speech-to-speech, remuxes). Both pips are rendered. AUDIO_TEXT_HANDLE_LABELS
  // has no `video` key for voice-changer (the label map predates the dual-mode
  // video pip), so the video label is a literal matching the node component.
  "voice-changer": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["voice-changer"].audio, accepts: (s) => isValidVoiceChangerConnection("audio", s) },
    { handleId: "video", label: "Video",                                         accepts: (s) => isValidVoiceChangerConnection("video", s) },
  ],
  "voice-changer-pro": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["voice-changer"].audio, accepts: (s) => isValidVoiceChangerConnection("audio", s) },
    { handleId: "video", label: "Video",                                         accepts: (s) => isValidVoiceChangerConnection("video", s) },
  ],
  "dubbing": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["dubbing"].audio, accepts: (s) => isValidDubbingConnection("audio", s) },
    { handleId: "video", label: "Video",                                   accepts: (s) => isValidDubbingConnection("video", s) },
  ],
  "voice-remix": [
    { handleId: "audio",        label: AUDIO_TEXT_HANDLE_LABELS["voice-remix"].audio,           accepts: (s) => isValidVoiceRemixConnection("audio",        s) },
    { handleId: "audio-style",  label: AUDIO_TEXT_HANDLE_LABELS["voice-remix"]["audio-style"],  accepts: (s) => isValidVoiceRemixConnection("audio-style",  s) },
  ],
  "voice-design": [
    { handleId: "prompt",       label: AUDIO_TEXT_HANDLE_LABELS["voice-design"].prompt,           accepts: (s) => isValidVoiceDesignConnection("prompt",      s, isVisualPickerType) },
    { handleId: "audio-style",  label: AUDIO_TEXT_HANDLE_LABELS["voice-design"]["audio-style"],   accepts: (s) => isValidVoiceDesignConnection("audio-style", s, isVisualPickerType) },
  ],
  "forced-alignment": [
    { handleId: "audio",      label: AUDIO_TEXT_HANDLE_LABELS["forced-alignment"].audio,      accepts: (s) => isValidForcedAlignmentConnection("audio",      s) },
    { handleId: "transcript", label: AUDIO_TEXT_HANDLE_LABELS["forced-alignment"].transcript, accepts: (s) => isValidForcedAlignmentConnection("transcript", s) },
  ],

  // ─── AI > Suno Music (Batch 2 of audio/text typed-handles migration) ──
  "suno-generate": [
    { handleId: "prompt",       label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"].prompt,         accepts: (s) => isValidSunoGenerateConnection("prompt",       s, isVisualPickerType) },
    { handleId: "audio-style",  label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"]["audio-style"], accepts: (s) => isValidSunoGenerateConnection("audio-style",  s, isVisualPickerType) },
    { handleId: "voice",        label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"].voice,          accepts: (s) => isValidSunoGenerateConnection("voice",        s, isVisualPickerType) },
    { handleId: "field-style",         label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"]["field-style"],         accepts: (s) => isValidSunoGenerateConnection("field-style",         s, isVisualPickerType) },
    { handleId: "field-lyrics",        label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"]["field-lyrics"],        accepts: (s) => isValidSunoGenerateConnection("field-lyrics",        s, isVisualPickerType) },
    { handleId: "field-title",         label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"]["field-title"],         accepts: (s) => isValidSunoGenerateConnection("field-title",         s, isVisualPickerType) },
    { handleId: "field-negativeStyle", label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"]["field-negativeStyle"], accepts: (s) => isValidSunoGenerateConnection("field-negativeStyle", s, isVisualPickerType) },
    { handleId: "field-midiUrl", label: AUDIO_TEXT_HANDLE_LABELS["suno-generate"]["field-midiUrl"], accepts: (s) => isValidSunoGenerateConnection("field-midiUrl", s, isVisualPickerType) },
  ],
  "suno-cover": [
    { handleId: "audio",  label: AUDIO_TEXT_HANDLE_LABELS["suno-cover"].audio,  accepts: (s) => isValidSunoCoverConnection("audio",  s, isVisualPickerType) },
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-cover"].prompt, accepts: (s) => isValidSunoCoverConnection("prompt", s, isVisualPickerType) },
    { handleId: "voice",  label: AUDIO_TEXT_HANDLE_LABELS["suno-cover"].voice,  accepts: (s) => isValidSunoCoverConnection("voice",  s, isVisualPickerType) },
  ],
  "suno-extend": [
    { handleId: "audio",  label: AUDIO_TEXT_HANDLE_LABELS["suno-extend"].audio,  accepts: (s) => isValidSunoExtendConnection("audio",  s, isVisualPickerType) },
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-extend"].prompt, accepts: (s) => isValidSunoExtendConnection("prompt", s, isVisualPickerType) },
    { handleId: "voice",  label: AUDIO_TEXT_HANDLE_LABELS["suno-extend"].voice,  accepts: (s) => isValidSunoExtendConnection("voice",  s, isVisualPickerType) },
  ],
  "suno-lyrics": [
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-lyrics"].prompt, accepts: (s) => isValidSunoLyricsConnection("prompt", s, isVisualPickerType) },
  ],
  "suno-separate": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["suno-separate"].audio, accepts: (s) => isValidSunoSeparateConnection("audio", s) },
  ],
  "suno-music-video": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["suno-music-video"].audio, accepts: (s) => isValidSunoMusicVideoConnection("audio", s) },
  ],
  "suno-mashup": [
    { handleId: "audio1", label: AUDIO_TEXT_HANDLE_LABELS["suno-mashup"].audio1, accepts: (s) => isValidSunoMashupConnection("audio1", s) },
    { handleId: "audio2", label: AUDIO_TEXT_HANDLE_LABELS["suno-mashup"].audio2, accepts: (s) => isValidSunoMashupConnection("audio2", s) },
    { handleId: "field-lyrics", label: AUDIO_TEXT_HANDLE_LABELS["suno-mashup"]["field-lyrics"], accepts: (s) => isValidSunoMashupConnection("field-lyrics", s) },
  ],
  "suno-replace-section": [
    { handleId: "audio",  label: AUDIO_TEXT_HANDLE_LABELS["suno-replace-section"].audio,  accepts: (s) => isValidSunoReplaceSectionConnection("audio",  s, isVisualPickerType) },
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-replace-section"].prompt, accepts: (s) => isValidSunoReplaceSectionConnection("prompt", s, isVisualPickerType) },
  ],
  "suno-style-boost": [
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-style-boost"].prompt, accepts: (s) => isValidSunoStyleBoostConnection("prompt", s, isVisualPickerType) },
  ],
  "suno-add-instrumental": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["suno-add-instrumental"].audio, accepts: (s) => isValidSunoAddInstrumentalConnection("audio", s) },
  ],
  "suno-add-vocals": [
    { handleId: "audio",  label: AUDIO_TEXT_HANDLE_LABELS["suno-add-vocals"].audio,  accepts: (s) => isValidSunoAddVocalsConnection("audio",  s, isVisualPickerType) },
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-add-vocals"].prompt, accepts: (s) => isValidSunoAddVocalsConnection("prompt", s, isVisualPickerType) },
  ],
  "suno-convert-wav": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["suno-convert-wav"].audio, accepts: (s) => isValidSunoConvertWavConnection("audio", s) },
  ],
  "suno-upload-extend": [
    { handleId: "audio",  label: AUDIO_TEXT_HANDLE_LABELS["suno-upload-extend"].audio,  accepts: (s) => isValidSunoUploadExtendConnection("audio",  s, isVisualPickerType) },
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["suno-upload-extend"].prompt, accepts: (s) => isValidSunoUploadExtendConnection("prompt", s, isVisualPickerType) },
  ],

  // ─── AI > Script & Text (Batch 3 of audio/text typed-handles migration) ──
  "generate-script": [
    { handleId: "prompt", label: AUDIO_TEXT_HANDLE_LABELS["generate-script"].prompt, accepts: (s) => isValidGenerateScriptConnection("prompt", s, isVisualPickerType) },
    ...Object.values(GENERATE_SCRIPT_FIELD_HANDLES).map((handleId) => ({
      handleId,
      label: AUDIO_TEXT_HANDLE_LABELS["generate-script"][handleId],
      accepts: (s: string) => isValidGenerateScriptConnection(handleId, s, isVisualPickerType),
    })),
  ],
  "llm-chat": [
    { handleId: "prompt",        label: AUDIO_TEXT_HANDLE_LABELS["llm-chat"].prompt,            accepts: (s) => isValidLlmChatConnection("prompt",        s, isVisualPickerType) },
    { handleId: "references",    label: AUDIO_TEXT_HANDLE_LABELS["llm-chat"].references,        accepts: (s) => isValidLlmChatConnection("references",    s, isVisualPickerType) },
    { handleId: "system-prompt", label: AUDIO_TEXT_HANDLE_LABELS["llm-chat"]["system-prompt"],  accepts: (s) => isValidLlmChatConnection("system-prompt", s, isVisualPickerType) },
  ],
  "transcribe": [
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["transcribe"].audio, accepts: (s) => isValidTranscribeConnection("audio", s) },
  ],

  // ─── Processing > Audio + Text (Batch 4, non-ffmpeg-overlapping only) ─
  // merge-video-audio, trim-audio, mix-audio, combine-audio, adjust-volume
  // are already registered above under the FFmpeg block (shipped in #2809).
  "split-media": [
    { handleId: "video", label: AUDIO_TEXT_HANDLE_LABELS["split-media"].video, accepts: (s) => isValidSplitMediaConnection("video", s) },
    { handleId: "audio", label: AUDIO_TEXT_HANDLE_LABELS["split-media"].audio, accepts: (s) => isValidSplitMediaConnection("audio", s) },
  ],
  "combine-text": [
    { handleId: "text", label: AUDIO_TEXT_HANDLE_LABELS["combine-text"].text, accepts: (s) => isValidCombineTextConnection("text", s, isVisualPickerType) },
  ],
  "split-text": [
    { handleId: "text", label: AUDIO_TEXT_HANDLE_LABELS["split-text"].text, accepts: (s) => isValidSplitTextConnection("text", s) },
  ],
  "preview": [
    { handleId: "in", label: AUDIO_TEXT_HANDLE_LABELS["preview"].in, accepts: (_s) => isValidPreviewConnection("in") },
  ],

  // ─── Data root-category nodes ─────────────────────────────────────────
  // Source-direction popovers walk this map; entries here let "drag from an
  // output pip" enumerate data-node target handles as candidates. The
  // loop-node case is omitted intentionally — its per-column accepts depend
  // on the column type stored in node data, which this registry's static
  // shape can't reach. The loop component's own per-pip accepts predicate
  // handles target-direction visual filtering.
  "list": [
    { handleId: "in", label: "Items", accepts: (s) => isValidListNodeConnection("in", s, isVisualPickerType) },
  ],
  // text-prompt's `in` handle was migrated from the legacy invisible
  // <Handle> to HandleWithPopover (typed pip + popover). Register here so
  // source-direction popovers from upstream producers list it as a
  // candidate consumer. Accepts any data producer — same gate as the
  // node's own `accepts` predicate, so popover candidates match drop
  // validation exactly.
  "text-prompt": [
    { handleId: "in", label: "Text", accepts: (s) => isDataProducer(s, isVisualPickerType) },
  ],
  "web-scrape": [
    { handleId: "in", label: "URL / Query", accepts: (s) => isValidWebScrapeConnection("in", s) },
  ],
  "site-capture": [
    { handleId: "in", label: "Page URL", accepts: (s) => isValidWebScrapeConnection("in", s) },
  ],
  "meta-ads-scrape": [
    { handleId: "in", label: "Keyword / Page URLs", accepts: (s) => isValidWebScrapeConnection("in", s) },
  ],
  // Save to Collection: `in` takes the item — any data producer (text, a list
  // row, json, a picker's fragment); a picture / video wired in is saved as a
  // link beside the record.
  "collection-write": [
    { handleId: "in", label: "Item", accepts: (s) => isDataProducer(s, isVisualPickerType) || isValidGenerateImageConnection("prompt", s, isVisualPickerType) },
    { handleId: "image", label: "Image", accepts: (s) => IMAGE_PRODUCER_TYPES.has(s) || DYNAMIC_PRODUCER_TYPES.has(s) },
    { handleId: "video", label: "Video", accepts: ACCEPTS_VIDEO },
  ],
  "instagram-scrape": [
    { handleId: "in", label: "Profiles / Hashtags / Links", accepts: (s) => isValidWebScrapeConnection("in", s) },
  ],
  "social-search": [
    { handleId: "in", label: "Keyword or account", accepts: (s) => isValidWebScrapeConnection("in", s) },
  ],
  "extract-field": [
    { handleId: "in", label: "Source", accepts: (s) => isValidExtractFieldConnection("in", s) },
  ],
  "filter-list": [
    { handleId: "in", label: "List", accepts: (s) => isValidFilterListConnection("in", s, isVisualPickerType) },
    { handleId: "variables", label: "Variables", accepts: (s) => isValidFilterListConnection("variables", s, isVisualPickerType) },
  ],
  "deduplicate": [
    { handleId: "in", label: "List", accepts: (s) => isValidDeduplicateConnection("in", s) },
  ],
  "merge-lists": [
    { handleId: "in", label: "Lists", accepts: (s) => isValidMergeListsConnection("in", s) },
  ],
  "sort-list": [
    { handleId: "in", label: "List", accepts: (s) => isValidSortListConnection("in", s) },
  ],
  "selector": [
    { handleId: "in",        label: "List",      accepts: (s) => isValidSelectorConnection("in",        s, isVisualPickerType) },
    { handleId: "variables", label: "Variables", accepts: (s) => isValidSelectorConnection("variables", s, isVisualPickerType) },
  ],
  // ─── Image-producer nodes (Phase 20 of typed-handles migration) ──────
  "edit-image": [
    { handleId: "image",          label: IMAGE_PRODUCER_HANDLE_LABELS["edit-image"].image,          accepts: (s) => isValidEditImageConnection("image",          s, isVisualPickerType) },
    { handleId: "mask",           label: IMAGE_PRODUCER_HANDLE_LABELS["edit-image"].mask,           accepts: (s) => isValidEditImageConnection("mask",           s, isVisualPickerType) },
    { handleId: "cinematography", label: IMAGE_PRODUCER_HANDLE_LABELS["edit-image"].cinematography, accepts: (s) => isValidEditImageConnection("cinematography", s, isVisualPickerType) },
  ],
  "modify-image": [
    { handleId: "image",          label: IMAGE_PRODUCER_HANDLE_LABELS["modify-image"].image,          accepts: (s) => isValidModifyImageConnection("image",          s, isVisualPickerType) },
    { handleId: "mask",           label: IMAGE_PRODUCER_HANDLE_LABELS["modify-image"].mask,           accepts: (s) => isValidModifyImageConnection("mask",           s, isVisualPickerType) },
    { handleId: "videoReference", label: IMAGE_PRODUCER_HANDLE_LABELS["modify-image"].videoReference, accepts: (s) => isValidModifyImageConnection("videoReference", s, isVisualPickerType) },
    { handleId: "cinematography", label: IMAGE_PRODUCER_HANDLE_LABELS["modify-image"].cinematography, accepts: (s) => isValidModifyImageConnection("cinematography", s, isVisualPickerType) },
  ],
  "image-to-image": [
    { handleId: "image",          label: IMAGE_PRODUCER_HANDLE_LABELS["image-to-image"].image,          accepts: (s) => isValidImageToImageConnection("image",          s, isVisualPickerType) },
    { handleId: "mask",           label: IMAGE_PRODUCER_HANDLE_LABELS["image-to-image"].mask,           accepts: (s) => isValidImageToImageConnection("mask",           s, isVisualPickerType) },
    { handleId: "cinematography", label: IMAGE_PRODUCER_HANDLE_LABELS["image-to-image"].cinematography, accepts: (s) => isValidImageToImageConnection("cinematography", s, isVisualPickerType) },
  ],
  "generate-mask": [
    { handleId: "image", label: IMAGE_PRODUCER_HANDLE_LABELS["generate-mask"].image, accepts: (s) => isValidGenerateMaskConnection("image", s) },
  ],
  "paint-mask": [
    { handleId: "image", label: IMAGE_PRODUCER_HANDLE_LABELS["paint-mask"].image, accepts: (s) => isValidPaintMaskConnection("image", s) },
    { handleId: "mask",  label: IMAGE_PRODUCER_HANDLE_LABELS["paint-mask"].mask,  accepts: (s) => isValidPaintMaskConnection("mask", s) },
  ],
  "image-collage": [
    { handleId: "in", label: IMAGE_PRODUCER_HANDLE_LABELS["image-collage"].in, accepts: (s) => isValidImageCollageConnection("in", s) },
  ],
  "image-overlay": [
    { handleId: "image", label: IMAGE_PRODUCER_HANDLE_LABELS["image-overlay"].image, accepts: (s) => isValidImageOverlayConnection("image", s) },
    ...OVERLAY_HANDLE_IDS.map((h) => ({ handleId: h, label: IMAGE_PRODUCER_HANDLE_LABELS["image-overlay"][h], accepts: (s: string) => isValidImageOverlayConnection(h, s) })),
    { handleId: "qrText", label: IMAGE_PRODUCER_HANDLE_LABELS["image-overlay"].qrText, accepts: (s) => isValidImageOverlayConnection("qrText", s) },
  ],
  "video-overlay": [
    { handleId: "video", label: IMAGE_PRODUCER_HANDLE_LABELS["video-overlay"].video, accepts: (s) => isValidVideoOverlayConnection("video", s) },
    ...VIDEO_OVERLAY_HANDLE_IDS.map((h) => ({ handleId: h, label: IMAGE_PRODUCER_HANDLE_LABELS["video-overlay"][h], accepts: (s: string) => isValidVideoOverlayConnection(h, s) })),
    { handleId: "layerPlan", label: IMAGE_PRODUCER_HANDLE_LABELS["video-overlay"].layerPlan, accepts: (s) => isValidVideoOverlayConnection("layerPlan", s) },
  ],
  "upscale-image": [
    { handleId: "image", label: IMAGE_PRODUCER_HANDLE_LABELS["upscale-image"].image, accepts: (s) => isValidUpscaleImageConnection("image", s) },
  ],
  "remove-background": [
    { handleId: "image", label: IMAGE_PRODUCER_HANDLE_LABELS["remove-background"].image, accepts: (s) => isValidRemoveBackgroundConnection("image", s) },
  ],
  "face-swap": [
    { handleId: "face",  label: IMAGE_PRODUCER_HANDLE_LABELS["face-swap"].face,  accepts: (s) => isValidFaceSwapConnection("face",  s) },
    { handleId: "video", label: IMAGE_PRODUCER_HANDLE_LABELS["face-swap"].video, accepts: (s) => isValidFaceSwapConnection("video", s) },
  ],
  "image-to-text": [
    { handleId: "image", label: IMAGE_PRODUCER_HANDLE_LABELS["image-to-text"].image, accepts: (s) => isValidImageToTextConnection("image", s) },
    { handleId: "video", label: IMAGE_PRODUCER_HANDLE_LABELS["image-to-text"].video, accepts: (s) => isValidImageToTextConnection("video", s) },
    { handleId: "text",  label: IMAGE_PRODUCER_HANDLE_LABELS["image-to-text"].text,  accepts: (s) => isValidImageToTextConnection("text",  s) },
  ],
  // describe-to-picker renders a SINGLE `image` target (its `picker-json` is a
  // SOURCE). connection-validation.ts dispatches it through
  // isValidImageToTextConnection (image OR video accepted by the predicate), but
  // the node only renders the `image` pip — so only `image` is registered here
  // (registering video/text would surface phantom popover handles the node has none of).
  "describe-to-picker": [
    { handleId: "image", label: "Image", accepts: (s) => isValidImageToTextConnection("image", s) },
  ],

  // ─── Video-producer nodes (Phase 21 of typed-handles migration) ──────
  "video-to-video": [
    { handleId: "video",          label: VIDEO_PRODUCER_HANDLE_LABELS["video-to-video"].video,          accepts: (s) => isValidVideoToVideoConnection("video",          s, isVisualPickerType) },
    { handleId: "cinematography", label: VIDEO_PRODUCER_HANDLE_LABELS["video-to-video"].cinematography, accepts: (s) => isValidVideoToVideoConnection("cinematography", s, isVisualPickerType) },
    { handleId: "prompt",         label: VIDEO_PRODUCER_HANDLE_LABELS["video-to-video"].prompt,          accepts: (s) => isValidVideoToVideoConnection("prompt",         s, isVisualPickerType) },
    { handleId: "negative",       label: VIDEO_PRODUCER_HANDLE_LABELS["video-to-video"].negative,        accepts: (s) => isValidVideoToVideoConnection("negative",       s, isVisualPickerType) },
    // Seedance-edit-lane reference rails — always offered as candidates; the
    // per-provider budget (0 for every route provider) is getHandleConnectionLimit's.
    { handleId: "imageReferences", label: VIDEO_PRODUCER_HANDLE_LABELS["video-to-video"].imageReferences, accepts: (s) => isValidVideoToVideoConnection("imageReferences", s, isVisualPickerType) },
    { handleId: "audioReferences", label: VIDEO_PRODUCER_HANDLE_LABELS["video-to-video"].audioReferences, accepts: (s) => isValidVideoToVideoConnection("audioReferences", s, isVisualPickerType) },
  ],
  "video-upscale": [
    { handleId: "video", label: VIDEO_PRODUCER_HANDLE_LABELS["video-upscale"].video, accepts: (s) => isValidVideoUpscaleConnection("video", s) },
  ],
  "video-depth": [
    { handleId: "video", label: VIDEO_PRODUCER_HANDLE_LABELS["video-depth"].video, accepts: (s) => isValidVideoDepthConnection("video", s) },
  ],
  "extend-video": [
    { handleId: "video",          label: VIDEO_PRODUCER_HANDLE_LABELS["extend-video"].video,          accepts: (s) => isValidExtendVideoConnection("video",          s, isVisualPickerType) },
    { handleId: "cinematography", label: VIDEO_PRODUCER_HANDLE_LABELS["extend-video"].cinematography, accepts: (s) => isValidExtendVideoConnection("cinematography", s, isVisualPickerType) },
    { handleId: "prompt",         label: VIDEO_PRODUCER_HANDLE_LABELS["extend-video"].prompt,          accepts: (s) => isValidExtendVideoConnection("prompt",         s, isVisualPickerType) },
  ],
  "lip-sync": [
    { handleId: "image", label: VIDEO_PRODUCER_HANDLE_LABELS["lip-sync"].image, accepts: (s) => isValidLipSyncConnection("image", s) },
    { handleId: "video", label: VIDEO_PRODUCER_HANDLE_LABELS["lip-sync"].video, accepts: (s) => isValidLipSyncConnection("video", s) },
    { handleId: "audio", label: VIDEO_PRODUCER_HANDLE_LABELS["lip-sync"].audio, accepts: (s) => isValidLipSyncConnection("audio", s) },
  ],
  "still-to-video": [
    { handleId: "image", label: VIDEO_PRODUCER_HANDLE_LABELS["still-to-video"].image, accepts: (s) => isValidStillToVideoConnection("image", s) },
    { handleId: "audio", label: VIDEO_PRODUCER_HANDLE_LABELS["still-to-video"].audio, accepts: (s) => isValidStillToVideoConnection("audio", s) },
  ],
  "slideshow": [
    { handleId: "images",     label: VIDEO_PRODUCER_HANDLE_LABELS["slideshow"].images,     accepts: (s) => isValidSlideshowConnection("images", s) },
    { handleId: "audio",      label: VIDEO_PRODUCER_HANDLE_LABELS["slideshow"].audio,      accepts: (s) => isValidSlideshowConnection("audio", s) },
    { handleId: "transition", label: VIDEO_PRODUCER_HANDLE_LABELS["slideshow"].transition, accepts: (s) => isValidSlideshowConnection("transition", s) },
  ],
  "speech-to-video": [
    { handleId: "image",          label: VIDEO_PRODUCER_HANDLE_LABELS["speech-to-video"].image,          accepts: (s) => isValidSpeechToVideoConnection("image",          s, isVisualPickerType) },
    { handleId: "audio",          label: VIDEO_PRODUCER_HANDLE_LABELS["speech-to-video"].audio,          accepts: (s) => isValidSpeechToVideoConnection("audio",          s, isVisualPickerType) },
    { handleId: "prompt",         label: VIDEO_PRODUCER_HANDLE_LABELS["speech-to-video"].prompt,         accepts: (s) => isValidSpeechToVideoConnection("prompt",         s, isVisualPickerType) },
    { handleId: "cinematography", label: VIDEO_PRODUCER_HANDLE_LABELS["speech-to-video"].cinematography, accepts: (s) => isValidSpeechToVideoConnection("cinematography", s, isVisualPickerType) },
  ],
  // motion-transfer renders five typed inputs (image, video, prompt, negative,
  // assets). Its drop dispatch in connection-validation.ts calls the 2-arg form
  // `isValidMotionTransferConnection(h, s)` (no picker predicate), so the popover
  // candidates use the SAME 2-arg form — keeping discovery and drop in lockstep
  // (a 3-arg call here would surface picker candidates the drop then rejects).
  "motion-transfer": [
    { handleId: "image",    label: VIDEO_PRODUCER_HANDLE_LABELS["motion-transfer"].image,    accepts: (s) => isValidMotionTransferConnection("image",    s) },
    { handleId: "video",    label: VIDEO_PRODUCER_HANDLE_LABELS["motion-transfer"].video,    accepts: (s) => isValidMotionTransferConnection("video",    s) },
    { handleId: "prompt",   label: VIDEO_PRODUCER_HANDLE_LABELS["motion-transfer"].prompt,   accepts: (s) => isValidMotionTransferConnection("prompt",   s) },
    { handleId: "negative", label: VIDEO_PRODUCER_HANDLE_LABELS["motion-transfer"].negative, accepts: (s) => isValidMotionTransferConnection("negative", s) },
    { handleId: "assets",   label: VIDEO_PRODUCER_HANDLE_LABELS["motion-transfer"].assets,   accepts: (s) => isValidMotionTransferConnection("assets",   s) },
  ],
  "ai-avatar": [
    { handleId: "image",  label: VIDEO_PRODUCER_HANDLE_LABELS["ai-avatar"].image,  accepts: (s) => isValidAiAvatarConnection("image",  s, isVisualPickerType) },
    { handleId: "script", label: VIDEO_PRODUCER_HANDLE_LABELS["ai-avatar"].script, accepts: (s) => isValidAiAvatarConnection("script", s, isVisualPickerType) },
    { handleId: "audio",  label: VIDEO_PRODUCER_HANDLE_LABELS["ai-avatar"].audio,  accepts: (s) => isValidAiAvatarConnection("audio",  s, isVisualPickerType) },
  ],
  // Cinematic Avatar — generative `prompt` input (text producers + pickers +
  // dynamic producers, mirroring motion-transfer / speech-to-video) plus three
  // OPTIONAL reference inputs (one upstream producer each): ref-video (video),
  // ref-audio (audio), ref-image (image), resolved into HeyGen's `references`.
  "cinematic-avatar": [
    { handleId: "prompt",    label: VIDEO_PRODUCER_HANDLE_LABELS["cinematic-avatar"].prompt,        accepts: (s) => isValidCinematicAvatarConnection("prompt",    s, isVisualPickerType) },
    { handleId: "ref-video", label: VIDEO_PRODUCER_HANDLE_LABELS["cinematic-avatar"]["ref-video"], accepts: (s) => isValidCinematicAvatarConnection("ref-video", s, isVisualPickerType) },
    { handleId: "ref-audio", label: VIDEO_PRODUCER_HANDLE_LABELS["cinematic-avatar"]["ref-audio"], accepts: (s) => isValidCinematicAvatarConnection("ref-audio", s, isVisualPickerType) },
    { handleId: "ref-image", label: VIDEO_PRODUCER_HANDLE_LABELS["cinematic-avatar"]["ref-image"], accepts: (s) => isValidCinematicAvatarConnection("ref-image", s, isVisualPickerType) },
  ],
  // SwitchX (Relight & Switch) — five typed inputs. mask / mask-video are
  // mode-conditional pips but the predicate accepts them unconditionally (a
  // saved edge survives a mode flip), so the popover lists them too.
  "switchx": [
    { handleId: "video",      label: VIDEO_PRODUCER_HANDLE_LABELS["switchx"].video,        accepts: (s) => isValidSwitchXConnection("video",      s, isVisualPickerType) },
    { handleId: "image",      label: VIDEO_PRODUCER_HANDLE_LABELS["switchx"].image,        accepts: (s) => isValidSwitchXConnection("image",      s, isVisualPickerType) },
    { handleId: "mask",       label: VIDEO_PRODUCER_HANDLE_LABELS["switchx"].mask,         accepts: (s) => isValidSwitchXConnection("mask",       s, isVisualPickerType) },
    { handleId: "mask-video", label: VIDEO_PRODUCER_HANDLE_LABELS["switchx"]["mask-video"], accepts: (s) => isValidSwitchXConnection("mask-video", s, isVisualPickerType) },
    { handleId: "prompt",     label: VIDEO_PRODUCER_HANDLE_LABELS["switchx"].prompt,       accepts: (s) => isValidSwitchXConnection("prompt",     s, isVisualPickerType) },
  ],
  // Video Mask — the clip to segment + the subject prompt (text or pickers).
  "video-mask": [
    { handleId: "video",  label: VIDEO_PRODUCER_HANDLE_LABELS["video-mask"].video,  accepts: (s) => isValidVideoMaskConnection("video",  s, isVisualPickerType) },
    { handleId: "prompt", label: VIDEO_PRODUCER_HANDLE_LABELS["video-mask"].prompt, accepts: (s) => isValidVideoMaskConnection("prompt", s, isVisualPickerType) },
  ],
  // Mask Composite — three video inputs: foreground, background, mask video.
  "mask-composite": [
    { handleId: "video",      label: VIDEO_PRODUCER_HANDLE_LABELS["mask-composite"].video,        accepts: (s) => isValidMaskCompositeConnection("video",      s) },
    { handleId: "background-video", label: VIDEO_PRODUCER_HANDLE_LABELS["mask-composite"]["background-video"], accepts: (s) => isValidMaskCompositeConnection("background-video", s) },
    { handleId: "mask-video", label: VIDEO_PRODUCER_HANDLE_LABELS["mask-composite"]["mask-video"], accepts: (s) => isValidMaskCompositeConnection("mask-video", s) },
  ],
  // Video Retake — three typed inputs (video / prompt / look) built from
  // VIDEO_RETAKE_HANDLE_IDS so the popover candidate set can't drift from the
  // rendered set. Drop dispatch passes isVisualPickerType (connection-validation.ts).
  "video-retake": VIDEO_RETAKE_HANDLE_IDS.map((handleId) => ({
    handleId,
    label: VIDEO_RETAKE_HANDLE_LABELS[handleId] ?? handleId,
    accepts: (sourceType: string) =>
      isValidVideoRetakeConnection(handleId, sourceType, isVisualPickerType),
  })),
  // Video SFX — three typed inputs (prompt / negative / video). Unlike Generate
  // Video, prompt AND negative accept pickers (video-sfx-handles.ts). Literal
  // labels: video-sfx has no *_HANDLE_LABELS map.
  "video-sfx": [
    { handleId: "prompt",   label: "Prompt",   accepts: (s) => isValidVideoSfxConnection("prompt",   s, isVisualPickerType) },
    { handleId: "negative", label: "Negative", accepts: (s) => isValidVideoSfxConnection("negative", s, isVisualPickerType) },
    { handleId: "video",    label: "Video",    accepts: (s) => isValidVideoSfxConnection("video",    s, isVisualPickerType) },
    { handleId: "audioReferences", label: "Audio Refs", accepts: (s) => isValidVideoSfxConnection("audioReferences", s, isVisualPickerType) },
  ],

  // ─── Identity nodes (Phase 23 of typed-handles migration) ────────────
  "character": [
    { handleId: "assets", label: IDENTITY_HANDLE_LABELS["character"].assets, accepts: (s) => isValidCharacterConnection("assets", s, isVisualPickerType) },
    { handleId: "in", label: IDENTITY_HANDLE_LABELS["character"].in, accepts: (s) => isValidCharacterConnection("in", s, isVisualPickerType) },
  ],
  "face": [
    { handleId: "in", label: IDENTITY_HANDLE_LABELS["face"].in, accepts: (s) => isValidFaceConnection("in", s, isVisualPickerType) },
  ],
  "object": [
    { handleId: "in",   label: IDENTITY_HANDLE_LABELS["object"].in,   accepts: (s) => isValidObjectConnection("in",   s, isVisualPickerType) },
    { handleId: "type", label: IDENTITY_HANDLE_LABELS["object"].type, accepts: (s) => isValidObjectConnection("type", s, isVisualPickerType) },
  ],
  // creature (Animal/Creature entity) — faithful clone of object: `in` text-prompt
  // + `type` identity-type picker. Source handles (creatureRef, image) are not targets.
  "creature": [
    { handleId: "in",   label: IDENTITY_HANDLE_LABELS["creature"].in,   accepts: (s) => isValidCreatureConnection("in",   s, isVisualPickerType) },
    { handleId: "type", label: IDENTITY_HANDLE_LABELS["creature"].type, accepts: (s) => isValidCreatureConnection("type", s, isVisualPickerType) },
  ],
  "location": [
    { handleId: "in",             label: IDENTITY_HANDLE_LABELS["location"].in,             accepts: (s) => isValidLocationConnection("in",             s, isVisualPickerType) },
    { handleId: "cinematography", label: IDENTITY_HANDLE_LABELS["location"].cinematography, accepts: (s) => isValidLocationConnection("cinematography", s, isVisualPickerType) },
  ],
}

/** picker-json target entry, shared by every analyzable picker (catalog-valid
 *  JSON from the describe-to-picker producer). */
const PICKER_JSON_TARGET_ENTRY: TargetHandleEntry = {
  handleId: "picker-json",
  label: "Picker JSON",
  accepts: ACCEPTS_PICKER_JSON,
}

/**
 * Per-node-type list of target handles + their accept predicates.
 * Source-direction popovers walk this map to find candidate consumers.
 *
 * As more nodes adopt typed handles (Edit Image, I2V, etc. — separate
 * playbook migration), they each register here too.
 *
 * Built from BASE plus a generated picker-json entry per analyzable picker
 * (`ANALYZABLE_PICKER_TYPES` from @nodaro/shared) — registering a new picker
 * auto-registers its picker-json target, so this membership can never drift
 * from a hand-maintained list of 5. A picker that already has a BASE entry
 * (e.g. its `in` handle) keeps it and gets picker-json appended; person had
 * NO BASE entry (its old hardcoded picker-json entry was removed), so the
 * loop is what re-adds person's single picker-json entry.
 */
export const TARGET_HANDLE_ACCEPTS: Record<string, ReadonlyArray<TargetHandleEntry>> = (() => {
  const map: Record<string, TargetHandleEntry[]> = {}
  for (const [k, v] of Object.entries(BASE_TARGET_HANDLE_ACCEPTS)) map[k] = [...v]
  for (const t of ANALYZABLE_PICKER_TYPES) (map[t] ??= []).push(PICKER_JSON_TARGET_ENTRY)
  // Every node unit's declared inputs (unit.json handles.inputs) — a unit is
  // never a legacy key. The key order is the popover's candidate order, so a
  // unit sits where the add-node picker lists it (after its picker.after),
  // else after its position.after, else last.
  return composeRecordAfter("TARGET_HANDLE_ACCEPTS", map, UNIT_NODE_DEFINITIONS.filter((u) => u.handles.inputs.length).map((u) => ({
    type: u.type,
    anchors: [u.picker?.after, u.position.after],
    value: u.handles.inputs.map((h) => ({ handleId: h.id, label: h.label, accepts: unitInputAccepts(h.accepts) })),
  })), new Set(NODE_DEFINITIONS.map((d) => d.type as string)))
})()

export interface TargetCandidateMatch {
  readonly nodeType: string
  readonly handleId: string
}

/**
 * Reverse lookup: given a source node type, return every (nodeType, handleId)
 * pair whose accepts predicate returns true for it. Used by source-direction
 * popovers in HandlePopover for candidate enumeration.
 */
export function getTargetHandlesAccepting(sourceType: string): ReadonlyArray<TargetCandidateMatch> {
  const out: TargetCandidateMatch[] = []
  for (const nodeType of Object.keys(TARGET_HANDLE_ACCEPTS)) {
    for (const entry of offeredTargetHandles(nodeType)) {
      if (entry.accepts(sourceType)) out.push({ nodeType, handleId: entry.handleId })
    }
  }
  return out
}

/**
 * A node type's typed inputs the viewer is OFFERED — its TARGET_HANDLE_ACCEPTS
 * rows less any input withheld with the node it exists for
 * (target-handle-availability.ts). Every surface that suggests a wire reads
 * this, never the raw rows; a lookup of one named handle (its label, its
 * predicate for a wire already drawn) still reads TARGET_HANDLE_ACCEPTS.
 */
export function offeredTargetHandles(nodeType: string): ReadonlyArray<TargetHandleEntry> {
  const entries = TARGET_HANDLE_ACCEPTS[nodeType] ?? []
  return entries.some((e) => isTargetHandleWithheld(nodeType, e.handleId))
    ? entries.filter((e) => !isTargetHandleWithheld(nodeType, e.handleId))
    : entries
}
