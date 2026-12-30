import type {
  TelegramChannelPost,
  ScraperActorId,
  SocialPlatform,
  SocialPost,
  SocialReadPeriod,
  CompetitorReadRole
} from "@nodaro/shared/social"
import type {
  CollectionRecord,
  CollectionWriteOutcome,
  CollectionReadWindowUnit,
  CollectionReadOrder,
  CollectionDigestFormat,
  CollectionUsage,
  PassThroughWarning,
  FanOutItemMeta
} from "@nodaro/shared/nodes"
import type { Node, Edge } from "@xyflow/react"
import type { VideoUpscaleResolution } from "@nodaro/shared/model-catalog"
import type { TtsOutputFormat, TtsReplica, AudioSeparationProvider, VideoSfxProvider, DubbingProvider, SeedAudioOutputFormat } from "@nodaro/shared/models"
import type { SEED_AUDIO_DIALOGUE_ID } from "@nodaro/shared/models"
import type { ExternalWalletDenyReason, ExternalWalletOffer, ExternalWalletRefusal } from "@nodaro/shared/credits"
// Node units (frontend/src/nodes/<type>/, tools/units/README.md): this file is
// the reviewed composer of the definitions aggregate — NODE_DEFINITIONS is the
// legacy literal below ∪ every unit, each at its position.after.
import { UNIT_DEFINITIONS } from "@/nodes/_generated/definitions"
import type { UnitNodeDataByType, UnitNodeType } from "@/nodes/_generated/definitions"
import { composeNodeDefinitions } from "@/lib/unit-compose"
import {
  lipSyncResolutions,
  type ImageI2IProvider,
  type ImageGenProvider,
  type ModifyImageProvider,
  type UpscaleImageProvider,
  type ImageToVideoProvider,
  type TextToVideoProvider,
  type VideoToVideoNodeProvider,
  type VideoGenProvider,
  type VideoUpscaleProvider,
  type ExtendVideoProvider,
  type FaceSwapProvider,
  type TtsProvider,
  type DialogueProvider,
  type TextToAudioProvider,
  type MusicProvider,
  type TranscribeProvider,
  type TranscribeTargetLanguage,
  type CaptionTranscribeLane,
  type LipSyncProvider,
  type ScriptProvider,
  type QaCheckProvider,
  type SunoModel,
  type SunoAddTrackModel,
  type SunoMashupVocals,
  type SunoMashupLinesPerTurn,
  type SunoSeparateType,
  type SunoStemName,
  type SunoSeparateResultField,
  type VoiceDesignModel,
  type VoiceChangerModel
} from "@nodaro/shared/models"
import {
  OVERLAY_ANCHORS,
  type VideoDepthProvider,
  type VideoDepthModelSize,
  type VideoDepthColormap,
  type VideoDepthResolution,
  type AudioFxPreset,
  type OverlayLayerKind,
  type OverlayTextStyle,
  type OverlayQrStyle,
  type OverlayShapeStyle,
  type OverlayImageEffects,
  type OverlayAnchor,
  type VideoMaskProvider,
  type VideoMaskZone,
  type MaskCompositeBackgroundFit,
  type MaskCompositeAudioSource,
  type MaskCompositeFill,
  MASK_COMPOSITE_DEFAULTS,
  VIDEO_MASK_DEFAULTS
} from "@nodaro/shared/media"
import {
  MUSIC_GENRE_DEFAULT_DATA,
  MUSIC_MOOD_DEFAULT_DATA,
  INSTRUMENTATION_DEFAULT_DATA,
  VOICE_CHARACTER_DEFAULT_DATA,
  VOICE_DELIVERY_DEFAULT_DATA,
  type WardrobeValue,
  type TransitionPosition,
  type TransitionDuration,
  type TransitionIntensity,
  type CharacterFxPosition,
  type CharacterFxDuration,
  type CharacterFxIntensity,
  type CharacterMotionPosition,
  type CharacterMotionPace
} from "@nodaro/prompts/pickers"
import type { CaptionStyle, CaptionLookId, SupportedFontName } from "@nodaro/shared/captions"
import type { ImageCriticMode, PipelineFormat, PipelineMode, PipelinePinnableImageModel, PipelinePinnableScriptLlm, PipelinePinnableVideoModel, VideoCriticFrameMode, SceneNodeData as SharedSceneNodeData, PipelineState } from "@nodaro/shared/pipeline"
import type { ReduceStrategyId, ReduceMeta, SelectorConfig, ScheduleRetry, ScheduleRule } from "@nodaro/shared/workflow"
import type { CharacterAspectRatio, LocationReferencePhotoKind as SharedLocationReferencePhotoKind, ReferenceSheet, SheetType, SheetSkin, SheetFlavour, EntityKind } from "@nodaro/shared/entities"
import type {
  VideoAnalysisResult,
  FrameFit,
  FrameDelivery,
  VideoOverlayBoxInput,
  VideoOverlayFit,
  VideoOverlayLayerInput,
  VideoOverlayLayoutId,
  VideoOverlayOutputAspect,
  VideoOverlayWarning
} from "@nodaro/shared/video"
import type { ExposableField, ExposableOutput, IdentityMeta } from "@nodaro/shared/types"
import type { ComponentMetadata } from "@nodaro/shared/apps"
import type { LlmReasoningEffort } from "@nodaro/shared/llm-models"
import type { Scene3DReference } from "@nodaro/shared/scene3d"
import type { Transcript, EditedEdl } from "@nodaro/shared/edl"
import type { PersonValue } from "@nodaro/prompts/person"
import type { PickerApplyMode, PickerGaps } from "@nodaro/prompts/picker-catalogs"
import type { DirectionFields, StructuredPromptFields } from "@nodaro/prompts/prompt-builder"
import type { ReferencePhotoKind } from "@/lib/reference-photo-routing"
import { IMAGE_STYLE_PRESETS, GVP_PROVIDERS, getAspectRatiosForVideoModel, getVideoResolutionOptions } from "@/components/editor/config-panels/model-options"
import type { UgcCreatorCandidate, UgcScriptLanguage } from "@nodaro/shared/ugc"
import { EVP_PROVIDERS, IMAGE_GEN_MODELS, MODIFY_IMAGE_MODELS, UPSCALE_IMAGE_MODELS, VIDEO_GEN_MODELS, VIDEO_T2V_MODELS, LIP_SYNC_MODELS, EXTEND_VIDEO_MODELS } from "@/components/editor/config-panels/model-options"

export type NodeCategory = "input" | "parameter" | "ai" | "processing" | "output" | "scene" | "character" | "face" | "object" | "creature" | "location" | "utility"

/** Fields shared by every parameter picker that consumes describe-to-picker
 *  JSON through its `picker-json` input handle. */
export interface PickerConsumerData {
  /** How injected picker JSON is applied. Default "override". */
  applyMode?: PickerApplyMode
  /** Applies injected JSON automatically when the upstream changes. On unless
   *  explicitly `false` (absent = auto-sync). A hand edit is never reverted. */
  autoApplyInjected?: boolean
  /** The picker JSON last applied — basis for change detection. */
  lastAppliedPickerJson?: Record<string, unknown>
  /** The producer run (`generatedPickerRunId`) last applied. */
  lastAppliedPickerRunId?: string
}

/** Hint-mode lever shared by every parameter picker (the registry set in
 *  `frontend/src/lib/parameter-picker-types.ts`). Absent = `"full"`, so
 *  existing workflows keep the long-form behaviour they were authored with. */
export interface PickerHintModeFields {
  /** Which fragment this picker injects downstream: full = the long
   *  promptHint (default), compact = the short professional term. */
  hintMode?: "full" | "compact"
}

export interface FieldMapping {
  readonly sourceNodeId: string
}

export type FieldMappings = Readonly<Record<string, FieldMapping>>

export interface GeneratedResult {
  readonly unassembledClips?: readonly { readonly url: string; readonly segment: number }[]
  readonly url: string
  readonly thumbnailUrl?: string
  readonly timestamp: string
  readonly jobId: string
  readonly freecutProjectUrl?: string
  readonly filerobotDesignStateUrl?: string
  // Natural media metadata. Populated either proactively at result-creation
  // time (probeMediaMetadata on uploads/edits) or lazily from the rendered
  // <img>/<video>/<audio>'s onLoad. Lets the node compute aspectRatio
  // synchronously on result switch instead of via a side-channel preload
  // that races the src change.
  readonly width?: number
  readonly height?: number
  readonly duration?: number  // seconds, for video/audio
  // Non-fatal, user-facing notice attached to a successful result (e.g. the AI
  // Avatar audio was auto-trimmed to the 600s cap). Surfaced as a banner, NOT
  // an error — the clip is valid and the user is charged for it.
  readonly warningMessage?: string
  // Suno chaining ids, merged per-result from job output_data (poll-job
  // extraFields). Downstream Suno nodes (extend / replace / separate / …)
  // resolve these from the ACTIVE result; the suno-generate node displays them.
  readonly sunoTaskId?: string
  readonly sunoTrackId?: string
  // 3D Render Pro: one still per shot of the composition this result was
  // rendered from, ordered by shot. Per-RESULT and not per-node because
  // switching the active result switches the composition it shows — a
  // node-level copy would be a second source of truth that drifts the moment
  // a second run lands.
  readonly shotStills?: readonly import("@nodaro/shared/scene3d").Pro3DRenderShotStill[]
  // KIE task id of the generation that produced this result (merged per-result
  // via poll-job extraFields, like sunoTaskId). Grok task-chained ops
  // (grok-2-segment / grok-2-edit) key off the ACTIVE result's
  // task id so region edits target the version the user is looking at.
  readonly kieTaskId?: string
  // Beside that task, the resolution the job that made this take RECORDED
  // (`input_data.resolution`, as stored) — the fact a Grok Extend's charge
  // reads off its source's job, and so what its quote reads off this row.
  readonly recordedResolution?: string
  // A Seedance 2.5 DRAFT (480p) — the tile shows a "Draft" badge; finalize it
  // with Upscale Video → Seedance 2.5 HD (from draft) for the same take at 1080p or 4K.
  readonly draft?: boolean
  // A render's (Apply EDL) identity, stamped by its worker and carried by every
  // lane that lands the take (lib/run-result-identity.ts): the quality it was
  // made at ("proxy" is a Preview — labelled so, and private) and the plan clip
  // it cut (`edlSpanKey`). The node's own `quality` is its SETTING; this is
  // what the take IS. A3-1: the plan value it cut (`planBasis`, only when that
  // was the plan's own value) and its own settings (`renderBasis`).
  readonly quality?: import("@nodaro/shared/nodes").RenderQuality
  readonly clipKey?: string
  readonly planBasis?: string
  readonly renderBasis?: string
  // A use-case node whose result is a list (Trailer's formats; Clip Pack's
  // clips): what the row delivers — its format, or its clip's title and hook
  // (lib/use-case-list-result.ts). The node's chips and the clip cards read them.
  readonly format?: string
  readonly title?: string
  readonly hook?: string
  // Trailer: the formats the run of this take could not render (the node names them under it).
  readonly failedFormats?: readonly string[]
  // Clip Pack: this clip's captions could not be added (it is delivered
  // uncaptioned), and how many clips the run of this take could not render
  // (the node names them under it).
  readonly captionsFailed?: boolean
  readonly failedClips?: number
  // Clip Pack: what a deployment's wallet said about the first clip of that run
  // it kept from being rendered (why, or a next step; read only through
  // `walletRefusalCarried`, lib/wallet-refusal-copy.ts).
  readonly failedClipsWalletRefusal?: ExternalWalletRefusal
  // A use-case list row of an audio run (a Clip Pack of an audio recording):
  // the run says it is audio, whatever its file is named.
  readonly medium?: "audio"
  // A UGC Clip take the editor's run made: the Re-render count it was made at
  // (the `nonce` its clip job was sent). With `jobId`, what the run price reads
  // to expect the take handed back (`ugcReusedClips`, @nodaro/render-rules);
  // the server checks it against the caller's own jobs before pricing it free.
  readonly ugcClipNonce?: number
  // A Replace Audio take: the tracks its run made beside the video — the
  // speech it kept (absent when it replaced all the sound), the music it laid
  // under it, and the final mix (lib/run-result-identity.ts). The node plays
  // them under its video; its own `musicUrl` is its setting, never these.
  readonly speechUrl?: string
  readonly musicUrl?: string
  readonly mixUrl?: string
  // A Video Overlay take: the key of the composition it was rendered from
  // (`videoOverlayResultFresh` reads it: only a take of the current
  // composition shows as the result), and the run's warnings and output
  // length beside it. Every lane writes all of them through one mapping
  // (lib/video-overlay-run-output.ts); a list fan-out's row carries its own key.
  readonly resultCompositionKey?: string
  readonly warnings?: readonly unknown[]
  readonly durationSec?: number
  // A Generate Video Pro take: the segments whose prompt the content-policy
  // retry rewrote (the GVP plugin's finalize.ts). The node's notice reads the
  // ACTIVE take's first, then the node's own field, so an older take never
  // shows a newer run's notice.
  readonly contentPolicyRewrites?: readonly ContentPolicyRewriteEntry[]
}

/**
 * A text take in a node's run history: the row the run handlers write into
 * `generatedResults` when a server run of the node returns text
 * (`run-handlers.ts`, `syncNodeStatesToStore`). It has no `url`. A node whose
 * run returns text keeps its text on `generatedText`; a data type that also
 * declares media takes there lists both (`GeneratedResult | GeneratedTextResult`).
 */
export interface GeneratedTextResult {
  readonly text: string
  readonly jobId: string
  readonly timestamp: string
}

/**
 * Every status the run handlers write to a node's `executionStatus`, whatever
 * its type: a run marks each node it will run "pending" (run-handlers.ts, and
 * triggered-run-paint.ts for a run a Telegram message started), then
 * "running", and ends it "completed" or "failed"; a settle puts a node the run
 * never finished back to "idle". A node type may declare more (Manual Edit's
 * "awaiting-user"), never fewer.
 */
export type RunWrittenExecutionStatus = "idle" | "pending" | "running" | "completed" | "failed"

/**
 * The members of `Data` whose `executionStatus` leaves out a status the run
 * handlers write (`RunWrittenExecutionStatus`); never when none does. A type
 * that does not declare the field reads it through its index signature, so it
 * is never listed.
 */
export type DataMissingRunStatus<Data> = Data extends { executionStatus?: infer Status }
  ? [Exclude<RunWrittenExecutionStatus, Status>] extends [never] ? never : Data
  : never

/** Accepts only `never`: anything else is a type the compiler names in its error. */
type NoneListed<Listed extends never> = Listed

/**
 * Fails the typecheck, naming each node data type that declares an
 * `executionStatus` without every status the run handlers write to it.
 */
export type SceneNodeDataRunStatusChecked = NoneListed<DataMissingRunStatus<SceneNodeData>>

/**
 * A PROVIDER's verdict: its safety filter blocked the generation (after the
 * backend's automatic retry). `suggestedProvider` is a `@nodaro/shared`
 * model-catalog id (e.g. "nano-banana-pro") the editor can offer as a
 * one-click fallback; the editor must never switch the model without the user
 * clicking through.
 */
export interface SafetyBlockHint {
  readonly kind: "safety-block"
  readonly class: "copyright" | "likeness" | "safety"
  readonly retried: boolean
  readonly suggestedProvider?: string
  /** Present when the provider named what it refused: `"input_video"` — the
   *  input video itself; `"input_image"` — one of the input images, as possibly
   *  copyrighted; `"prompt"` — its own words named the prompt; `"audio"` — its
   *  own words blamed the generated audio. Mirrors `SafetyBlockHint` in
   *  `backend/src/lib/safety-block.ts`. */
  readonly subject?: "input_video" | "input_image" | "prompt" | "audio"
}

/**
 * NODARO's own verdict, from a registered job policy at either hook point
 * (spec 2026-09-03-job-policy-hook-design §9). NOT a provider decision — so
 * "try another model" never applies and must never be offered.
 *
 * `reason` is user-safe by contract (the backend puts `userMessage ?? reason`
 * here and keeps the machine text in `job_policy_decisions.reason`), so it is
 * rendered verbatim. `hookPoint` lets ONE surface render both gates:
 * "blocked before it ran" (request) vs "the result was blocked and wasn't
 * saved" (result).
 */
export interface PolicyBlockHint {
  readonly kind: "policy-block"
  readonly policyId: string
  readonly reason: string
  readonly hookPoint: "request" | "result"
  /** A blocked result whose charge was kept: its credits are not returned (absent on a refunded block). */
  readonly creditsKept?: true
}

/**
 * The job ran out of credits partway: a step that reserves its own credits (a
 * child job it dispatches) was refused — the balance, or a plan or workspace
 * cap. The job was refunded. `code` is the refusal's own snake_case code
 * (`insufficient_credits`, `free_video_limit`, …).
 */
export interface CreditsHint {
  readonly kind: "credits"
  readonly code: string
  /** With `code` `external_wallet_denied`: why a deployment's external wallet declined, when it said. */
  readonly reason?: ExternalWalletDenyReason
  /** …and the next step it offers, always beside `actionUrl` (read through `walletRefusalOfJobHint`). */
  readonly offer?: ExternalWalletOffer
  readonly actionUrl?: string
}

/**
 * The provider refused the job's input video without naming a content-policy
 * class. Shown like any unclassified failure — no fallback model is offered.
 */
export interface InputRefusedHint {
  readonly kind: "input-refused"
  readonly subject: "input_video"
}

/**
 * The job never got a concurrency slot, so it did not run (and was refunded):
 * `timeout` — it waited longer than the queue timeout; `lost` — its place in
 * line was lost and could not be put back; `live-wait` — a live call's wait
 * ran out. `waitedMinutes` is whole minutes waited, rounded down. Mirrors
 * `QueueTimeoutHint` in `backend/src/lib/safety-block.ts`.
 */
export interface QueueTimeoutHint {
  readonly kind: "queue-timeout"
  readonly reason: "timeout" | "lost" | "live-wait"
  readonly waitedMinutes: number
}

/**
 * The provider refused the request as it was sent, naming a fault of it: the
 * same inputs are refused again. Shown like any unclassified failure. Mirrors
 * `RequestRefusedHint` in `backend/src/lib/safety-block.ts`.
 */
export interface RequestRefusedHint {
  readonly kind: "request-refused"
  readonly subject?: "input_video"
}

/**
 * The input file was refused from what it is, before any provider call (a
 * separation's source: a picture or GIF, a video without sound, a video over
 * the size cap): the same file is refused again. Shown like any unclassified
 * failure (its sentence is the error message). Mirrors `InputUnusableHint` in
 * `backend/src/lib/safety-block.ts`.
 */
export interface InputUnusableHint {
  readonly kind: "input-unusable"
  readonly reason: "no-sound" | "image" | "too-large"
}

/**
 * Structured hint attached to a job's failure. One jsonb column, several verdict
 * sources — a DISCRIMINATED UNION on `kind`, which was already the
 * discriminant every reader tested, so widening it breaks none of them.
 *
 * Carried on `Job.error_hint` / `JobStatusLean.error_hint` / `BatchJobStatus.error_hint`
 * (`frontend/src/lib/api.ts`) and on the DAG orchestrator's per-node
 * execution state (`NodeExecutionState.errorHint`) — mirrored VERBATIM from
 * `backend/src/lib/safety-block.ts`'s `ErrorHint`; update both in the same
 * change (that file's comment says the same thing).
 */
export type JobErrorHint = SafetyBlockHint | PolicyBlockHint | CreditsHint | InputRefusedHint | QueueTimeoutHint | RequestRefusedHint | InputUnusableHint

/** Named region from a grok-2 segment map (RefineRegionsSection). */
export interface GrokSegmentInfo {
  /** Provider index passed through VERBATIM — what grok-2-edit's maskIndexes
   *  expects. Observed 0-based in production (contra KIE's docs). */
  readonly index: number
  readonly name: string
  /** NOT a full-frame mask: a ~128×128 RGBA cutout of the region — the
   *  segment's own pixels alpha-masked to its shape, cropped to its bounding
   *  box. Doubles as a chip thumbnail AND (via CSS alpha masking, positioned
   *  by `bbox`) as the on-image outline silhouette. */
  readonly maskUrl: string
  /** Where the region sits in the source image (normalized 0..1), recovered
   *  server-side by template-matching the cutout against the source (Grok
   *  returns no geometry). Absent when placement wasn't confident — the UI
   *  then shows the chip without an on-image outline. */
  readonly bbox?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  /** Content box INSIDE the cutout tile (normalized to tile dims) — the tile
   *  carries transparent aspect-fit padding, so the outline mask must map
   *  only this sub-rect onto `bbox`, or the silhouette renders shrunken and
   *  centered (the 2026-08-19 "regions draw too small" bug). Absent on maps
   *  detected before this shipped; renderers fall back to the whole tile. */
  readonly tile?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
}

export interface ManualReferenceImage {
  readonly id: string   // crypto.randomUUID()
  readonly url: string  // R2 URL
}

/**
 * Extra reference image attached to an image / video generator. Unlike
 * `ManualReferenceImage`, an extra ref carries a description and an optional
 * per-ref usage mode override, and may be sourced from a wired character's
 * asset variants. At build time:
 *   - the URL is appended to the `connectedReferences` list as the first
 *     non-character entries (or as additional `wired-character` entries when
 *     `characterSlug` is set) so the runtime worker sees the reference image,
 *   - the description becomes part of the assembled prompt directive ("Image
 *     B is the same subject as Image A, <description>." for character-sourced
 *     extras of a character already mentioned/canonical-attached; "Image B
 *     (reference): <description>." for everything else).
 *
 * See `prompt-builder.ts::resolveCharacterMentions` and the orchestrator's
 * `payload-builder.ts` for the build-time logic.
 */
export interface ExtraRef {
  /**
   * Stable id of this row, when it has one — what a `{ref:<id>}` prompt token
   * names (the API/Studio form of `{image:N}`). Passed through to the shared
   * video resolver's slot map on both the canvas run and the orchestrator.
   * The editor never writes `{ref:}` itself; rows without an id number normally.
   */
  readonly id?: string
  /** R2 URL of the reference image (uploaded or from a character asset). */
  readonly url: string
  /** Free-form description appended to the prompt's identity directive. */
  readonly description: string
  /** Slug of the source character (e.g. "kira") when picked from a wired
   *  character's variants. Used for the "same subject as Image A" pairing. */
  readonly characterSlug?: string
  /** Variant slug (e.g. "smile") when picked from a specific character
   *  variant. undefined when picked from the canonical asset. */
  readonly variantSlug?: string
  /** Display name for the variant ("smile", "canonical", "side profile") —
   *  shown in the config panel row label and unused at build time. */
  readonly variantDisplayName?: string
  /** Optional per-ref usage mode override (falls back to the source
   *  character node's `defaultUsageMode`, then to the global "identical"). */
  readonly usageMode?: import("@nodaro/shared/entities").UsageMode
}

/**
 * Per-node UI-state keys shared by every node-data shape.
 *
 * There is no single `BaseNodeData` interface that the ~40 node-data types
 * extend — each is an independent alias carrying its own `[key: string]: unknown`
 * index signature (which is why pre-existing UI-state keys like `__activePresetId`
 * are read structurally and never declared per-type). This interface is the one
 * documented home for cross-cutting `__`-prefixed UI state so the contract lives
 * in a single place; the index signature on each node-data type already makes
 * these keys structurally assignable everywhere.
 */
export interface NodeUiState {
  /**
   * UI state: field keys currently showing the final-prompt view (the per-field
   * Edit ⇄ Final toggle). Absent/empty ⇒ all fields in edit mode (the default).
   * Persisted with the workflow via `updateNodeData`; excluded from preset
   * capture (`PRESET_EXCLUDED_KEYS` in `@nodaro/shared`).
   */
  readonly __promptFinalView?: readonly string[]
  /**
   * Display memory: the retired value the node was saved on, by the field that
   * held it (`{ provider: "veo3.1" }`), written by the load when it gave the
   * node what that value runs as (`lib/retired-choices.ts`). The note under the
   * model reads it until a pick in that field or the note's close button
   * clears it. Persisted with the workflow; nothing that runs or is charged
   * reads it; excluded from preset capture (`PRESET_EXCLUDED_KEYS`).
   */
  readonly __retiredChoices?: Readonly<Partial<Record<import("@nodaro/shared/models").RetiredChoiceField, string>>>
}

// --- Input Node Data ---

export type TextPromptData = {
  [key: string]: unknown
  label: string
  text: string
  variables: Record<string, string>
  color?: string
  textStyle?: string
  bold?: boolean
  italic?: boolean
  outputTarget?: "text" | "voice" | "lyrics"
  alignment?: string
  width?: number
  height?: number
}

export type TextFontSize = "small" | "medium" | "large"

export type ListNodeData = {
  [key: string]: unknown
  label: string
  items?: string // Legacy (migrated to columns + rows at load)
  columns?: LoopColumn[]
  rows?: string[][]
  fieldMappings: Record<string, string>
  maxItems?: number
  /** As on LoopNodeData: a list node carries either shape, and its panel (LoopConfig) reads both. */
  minRows?: number
  defaultRows?: number
  showData?: boolean
  thumbnailSize?: "sm" | "md" | "lg"
  galleryCols?: number
  viewMode?: "list" | "gallery" | "packed"
  textMaxLines?: number
  textFontSize?: TextFontSize
}

export interface LoopColumn {
  readonly id: string
  readonly name: string
  readonly handleId: string
  readonly type: "text" | "image-url" | "video-url" | "audio-url" | "json"
  readonly width?: number
  readonly splitDelimiter?: string
  readonly connectedSourceId?: string
  readonly connectedSourceHandle?: string
}

export const LOOP_COLUMN_TYPE_META: Record<LoopColumn["type"], { label: string; shortLabel: string; color: string }> = {
  text: { label: "Text", shortLabel: "TXT", color: "#38BDF8" },
  "image-url": { label: "Image", shortLabel: "IMG", color: "#F472B6" },
  "video-url": { label: "Video", shortLabel: "VID", color: "#818CF8" },
  "audio-url": { label: "Audio", shortLabel: "AUD", color: "#22c55e" },
  json: { label: "JSON", shortLabel: "JSON", color: "#F59E0B" },
}

/**
 * Resolve a loop/list node's effective view mode.
 *
 * Returns the explicit `viewMode` when set; otherwise falls back to "gallery"
 * when every column is image-url, else "list".
 */
export function resolveViewMode(data: {
  viewMode?: "list" | "gallery" | "packed"
  columns?: ReadonlyArray<LoopColumn>
}): "list" | "gallery" | "packed" {
  if (data.viewMode) return data.viewMode
  const cols = data.columns ?? []
  return cols.length > 0 && cols.every(c => (c.type ?? "text") === "image-url")
    ? "gallery"
    : "list"
}

/** Default maximum text lines per text cell in loop/list nodes (configurable via textMaxLines). */
export const TEXT_CELL_DEFAULT_MAX_LINES = 3
/** Line height in px for text-xs cells (Tailwind text-xs → line-height: 1rem = 16px). */
export const TEXT_CELL_LINE_HEIGHT_PX = 16
/** Total vertical padding (top+bottom) of the inner cell in px (py-2 = 0.5rem × 2 = 16px). */
export const TEXT_CELL_VERTICAL_PADDING_PX = 16
/** Below this threshold, hover controllers (expand/copy/drag) are hidden to avoid overlapping short cells. */
export const TEXT_CELL_CONTROLS_MIN_LINES = 3

/** Line height in px matching each TEXT_FONT_SIZE_CLASS value:
 *  - small:  text-[11px] leading-tight (1.25) → 13.75 → 14
 *  - medium: text-xs → line-height 1rem = 16
 *  - large:  text-sm → line-height 1.25rem = 20
 */
export const TEXT_FONT_LINE_HEIGHT_PX: Record<TextFontSize, number> = {
  small: 14,
  medium: 16,
  large: 20,
}

/** Compute the pixel maxHeight for a text cell inner div with N visible lines at a given font size, including padding. */
export function textCellMaxHeightPx(lines: number, fontSize: TextFontSize = TEXT_FONT_SIZE_DEFAULT): number {
  return lines * TEXT_FONT_LINE_HEIGHT_PX[fontSize] + TEXT_CELL_VERTICAL_PADDING_PX
}

/** Stable handle ID for the loop node's "quick-add column" target. */
export const LOOP_COL_ADD_HANDLE = "col_add"

/** Derive the target (input) handle ID for a loop column from its base handleId. */
export function loopColInputHandle(handleId: string): string {
  return `${handleId}_in`
}

/** Extract the base handleId from a loop column's target handle ID. */
export function loopColBaseHandle(inputHandle: string): string {
  return inputHandle.replace(/_in$/, "")
}

export interface PresentationDisplay {
  columns?: 1 | 2 | 3 | 4
  elementSize?: "sm" | "md" | "lg"
  viewMode?: string
  maxWidth?: number // 10-100 (percentage of container width)
  align?: "left" | "center" | "right"
}

export type InputMode = "prompt" | "multiline" | "oneline" | "inline"

/**
 * Runtime data shape for the unified List node (and the load-migrated `loop`
 * alias). Distinct from `ListNodeData` above: this variant treats `columns`/
 * `rows` as required and adds `minRows`/`defaultRows`, whereas `ListNodeData`
 * keeps them optional and carries the legacy `items?` field. Both remain in the
 * `SceneNodeData` union because either shape can appear on a `list` node at
 * runtime; they are intentionally NOT merged (many distinct call sites + non-
 * trivial optionality differences — see Task 6 notes).
 */
export type LoopNodeData = {
  [key: string]: unknown
  label: string
  columns: LoopColumn[]
  rows: string[][]
  fieldMappings: Record<string, string>
  maxItems?: number
  minRows?: number
  defaultRows?: number
  thumbnailSize?: "sm" | "md" | "lg"
  galleryCols?: number
  viewMode?: "list" | "gallery" | "packed"
  textMaxLines?: number
  textFontSize?: TextFontSize
}

/** Tailwind class for each text font size setting. */
export const TEXT_FONT_SIZE_CLASS: Record<TextFontSize, string> = {
  small: "text-[11px] leading-tight",
  medium: "text-xs",
  large: "text-sm",
}

export const TEXT_FONT_SIZE_DEFAULT: TextFontSize = "medium"

export type UploadImageData = {
  [key: string]: unknown
  label: string
  assetId: string
  url: string
  r2Url?: string
  thumbnailUrl?: string
  filename?: string
  fileSize?: number
  mimeType?: string
  externalUrl?: string
  isUploading?: boolean
  uploadError?: string
  metadata?: {
    width?: number
    height?: number
    format?: string
  }
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  /**
   * Upload-time content-moderation status for the ACTIVE result image.
   * Written only when a moderation capability is configured
   * (runtimeUploadModerationEnabled()); undefined otherwise. Persists in
   * workflow JSON, so an imported workflow may carry a stale value — the
   * upload-image node clears it on mount when it is a non-terminal
   * "checking", and both the moderation call and the overlay render are
   * gated on the runtime flag so mainline stays inert.
   */
  moderationStatus?: "checking" | "ok" | "blocked"
  /** Optional human-readable reason a "blocked" verdict carries (if the provider returns one). */
  moderationReason?: string
}

export type UploadVideoData = {
  [key: string]: unknown
  label: string
  assetId: string
  url: string
  r2Url?: string
  thumbnailUrl?: string
  filename?: string
  fileSize?: number
  mimeType?: string
  externalUrl?: string
  isUploading?: boolean
  uploadError?: string
  metadata?: {
    width?: number
    height?: number
    durationSeconds?: number
    codec?: string
  }
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

export type UploadAudioData = {
  [key: string]: unknown
  label: string
  assetId: string
  url: string
  r2Url?: string
  filename?: string
  fileSize?: number
  mimeType?: string
  externalUrl?: string
  isUploading?: boolean
  uploadError?: string
  metadata?: {
    durationSeconds?: number
    codec?: string
    sampleRate?: number
  }
}

export type RSSFeedData = {
  [key: string]: unknown
  label: string
  feedUrl: string
  itemIndex: number
  extractFields: string[]
}

/**
 * The Video URL node. `youtubeUrl` holds ANY supported link (a video's page on
 * a supported site) or a direct video file url — the name predates the other
 * hosts and is kept because saved workflows carry it.
 *
 * The node's output is `resolveVideoLinkOutput` (`@nodaro/shared`): the
 * downloaded file when it belongs to the current link, else the link itself.
 * Everything below `thumbnailUrl` is written by `lib/video-link-ingest.ts`,
 * never by a component.
 */
export type YouTubeVideoData = {
  [key: string]: unknown
  label: string
  youtubeUrl: string
  videoId: string
  title: string
  thumbnailUrl: string
  downloadedVideoUrl?: string
  downloadedThumbnailUrl?: string
  /** The link `downloadedVideoUrl` was fetched from. A file whose source is not
   *  the node's current link is never emitted (absent on nodes saved before it
   *  existed — those are trusted as they always were). */
  downloadedFromUrl?: string
  /** The part the stored file covers; null = the whole video. */
  downloadedSection?: { startSec: number; endSec: number } | null
  downloadStatus?: "idle" | "checking" | "downloading" | "completed" | "failed"
  /** The server's own words — shown as a tooltip under the friendly message. */
  downloadError?: string
  /** `DownloadErrorCode` (`lib/video-link.ts`) — picks the friendly message. */
  downloadErrorCode?: string
  /** The server-side download being followed; lets a reload re-attach to it. */
  downloadId?: string
  /** The link `downloadId` was made for. A reload re-attaches ONLY when it is
   *  still the node's link — the link can change where the editor is not
   *  looking, and the old id would deliver the old link's video. */
  downloadIdUrl?: string
  /** TRANSIENT (never saved, never dirties): the live progress ticks. */
  downloadPercent?: number
  downloadPhase?: "downloading" | "processing" | "uploading"
  /** What the last download was asked for. A RECORD, never an instruction:
   *  Retry, Run and a reload all start again from `auto` (which asks before a
   *  long download), because a saved workflow may be someone else's. */
  downloadMode?: "auto" | "whole" | "section"
  downloadAllowSilent?: boolean
  sectionStartSec?: number
  sectionEndSec?: number
  /** A long YouTube video (or one of unknown length) waits for the person to
   *  pick a part or ask for all of it. */
  needsRangeChoice?: boolean
  videoDurationSec?: number | null
  downloadedAudioUrl?: string
  audioDownloadStatus?: "idle" | "downloading" | "completed" | "failed"
  audioDownloadError?: string
  /** The content rights confirmation (`POST /v1/content-rights/confirm`, for
   *  THIS link) a run's own fetch of the link is made under. RUN-ONLY
   *  (`RUN_ONLY_NODE_FIELDS`): set by the run request's `inputOverrides` — a
   *  published app's page, an API caller — for the run that starts now; one
   *  confirmation opens one download within an hour, so a saved one is
   *  dropped on load and never written by the editor, whose own downloads
   *  confirm as they go. */
  rightsConfirmationId?: string
}

export type ReferenceAudioData = {
  [key: string]: unknown
  label: string
  sourceType: "youtube" | "upload" | "url"
  youtubeUrl: string
  uploadedFileUrl: string
  directUrl: string
  videoTitle: string
  videoThumbnail: string
  videoDuration: string
  extractedAudioUrl: string
  extractionStatus: "idle" | "extracting" | "ready" | "failed"
  /** The length of the media at `extractedAudioUrl`, measured by the worker at
   *  extraction, stamped with the url it was measured from (`mediaUrl`). Written
   *  by `referenceAudioMediaPatch` in the same patch as the url; and because
   *  `editPlanSourceDurationSec` trusts the length only while `mediaUrl` still
   *  equals the node's media, no other writer can make it stale. Absent = unknown
   *  (a direct link, an upload, or a node saved before this existed) — Edit Plan
   *  then quotes its ceiling bucket. */
  metadata?: { durationSeconds?: number; mediaUrl?: string }
}

// --- Parameter Node Data ---

export type ToneData = {
  [key: string]: unknown
  label: string
  tone: string
}

export type StyleGuideData = {
  [key: string]: unknown
  label: string
  text: string
}

export type ProviderData = {
  [key: string]: unknown
  label: string
  /** Which models the node offers (`lib/provider-node-models.ts`). "voice" and
   *  "script" only on nodes saved before it offered real models; the panel
   *  moves them to "image". */
  category: "image" | "video" | "voice" | "script"
  /** The model id it sets on the node whose Settings input it is wired into. */
  provider: string
  /** Unused: the variant older Provider nodes stored beside a vendor name. */
  model?: string
}

export type SceneCountData = {
  [key: string]: unknown
  label: string
  count: number
}

export type DurationData = {
  [key: string]: unknown
  label: string
  seconds: number
}

export type AspectRatioData = {
  [key: string]: unknown
  label: string
  ratio: "1:1" | "16:9" | "9:16" | "4:3" | "4:5"
}

export type MotionData = {
  [key: string]: unknown
  label: string
  motion: "subtle" | "moderate" | "dynamic"
}

export type CameraMotionData = {
  [key: string]: unknown
  label: string
  /** Motion id from CAMERA_MOTIONS catalog (packages/shared/src/camera-motions.ts). */
  cameraMotion: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
} & PickerHintModeFields

export type FramingData = {
  [key: string]: unknown
  label: string
  /** Per-category framing selections (multi-category model). One id per
   * enabled category. See `FRAMING_FIELD_BY_CATEGORY` in `packages/shared/src/framing.ts`. */
  shotSize?: string
  angle?: string
  coverage?: string
  /** Composition — single id or up to 2 ids for layered compositions
   *  (e.g. ["rule-of-thirds","leading-lines"], ["centered","negative-space"]). */
  composition?: string | ReadonlyArray<string>
  vantage?: string
  /** Grid columns when displaying multiple enabled categories in the node
   * card. Default (render-time) = 1 (vertical stack). Range 1-5. */
  maxItemsPerRow?: number
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
} & PickerConsumerData & PickerHintModeFields

/** Standalone Lens parameter node data. */
export interface LensData extends PickerConsumerData, PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Lens id from LENSES catalog (packages/shared/src/lens.ts). */
  lens: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Camera / Film Stock parameter node data. */
export interface CameraFormatData extends PickerConsumerData, PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Camera-format id from CAMERA_FORMATS catalog (packages/shared/src/camera-format.ts). */
  cameraFormat: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Lighting parameter node data. */
export interface LightingData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Per-category lighting selections (multi-category model). One id per
   * enabled category. See `LIGHTING_FIELD_BY_CATEGORY` in `packages/shared/src/lighting.ts`. */
  timeOfDay?: string
  /** Lighting style — single id or up to 2 ids for layered setups
   *  (e.g. ["key", "rim"], ["soft", "hard"]). */
  lightingStyle?: string | ReadonlyArray<string>
  lightingDirection?: string
  /** Lighting ratio id (relative key-to-shadow brightness, e.g. "ratio-1-2"). */
  lightingRatio?: string
  /** Color temperature id (Kelvin warmth/coolness, e.g. "temp-5600k"). */
  colorTemperature?: string
  /** Grid columns when displaying multiple enabled categories in the node
   * card. Default (render-time) = 1 (vertical stack). Range 1-3. */
  maxItemsPerRow?: number
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Color/Look parameter node data. */
export interface ColorLookData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Color/Look id from COLOR_LOOKS catalog (packages/shared/src/color-look.ts). */
  colorLook: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Atmosphere parameter node data. */
export interface AtmosphereData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Atmosphere id from ATMOSPHERES catalog. Single id or up to 2 for layered
   *  particle effects (e.g. ["fog","god-rays"], ["dust","sun-shafts"]).
   *  Undefined = user cleared all picks; the node emits no atmosphere hint. */
  atmosphere: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Action FX parameter node data. Multi-pick 1–2 ids — string for
 *  single pick, ReadonlyArray<string> for two picks (mirrors AtmosphereData). */
export interface ActionFxData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Action FX id from ACTION_FX catalog. Single id or up to 2 for layered
   *  effects (e.g. ["explosion","sparks"], ["splash","ripples"]).
   *  Undefined = user cleared all picks; the node emits no action-fx hint. */
  actionFx: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Style parameter node data. */
export interface StyleData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Style id from STYLES catalog (packages/shared/src/style.ts). The inline
   * Style dropdown in image config panels derives its options from the same
   * catalog (via IMAGE_STYLE_PRESETS in model-options.ts), so both surfaces
   * resolve to the same promptHint at execution time. */
  style: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Setting parameter node data. Place/environment hint appended
 * to downstream gen prompts (coffee shop, forest clearing, cyberpunk alley).
 * Distinct from the Location entity node — Setting is pure prompt text,
 * Location entity generates a reference image. */
export interface SettingData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Setting id from SETTINGS catalog (packages/shared/src/setting.ts). */
  setting: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Loop Subject parameter node data. Loop-friendly scene prompt
 * for image generation in a perfect-loop pipeline (image-gen → VEO 3.1
 * with same start/end frame + seal phrase). Output is a curated subject
 * prompt — wires into a Generate Image node's prompt input via the
 * existing FieldMappings system. */
export interface LoopSubjectData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Subject id from LOOP_SUBJECTS catalog (packages/shared/src/loop-subject.ts). */
  loopSubject: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Music Genre parameter node data. Genre + optional subgenre + era
 *  picks from `packages/shared/src/music-genre.ts`. Emits a music-prompt hint
 *  (e.g. "synthwave with neo-disco influence, 80s") for Suno / MiniMax /
 *  Text-to-Audio generators. `preText`/`postText` are user free-text fragments
 *  composed before / after the structured hint. `genre` is `string` for a
 *  single pick or `ReadonlyArray<string>` for a multi-pick (up to 3 genres).
 *  Subgenre is meaningful only for single-pick mode and is ignored when
 *  `genre` is an array. */
export type MusicGenreData = {
  [key: string]: unknown
  label: string
  preText?: string
  postText?: string
  genre?: string | ReadonlyArray<string>
  subgenre?: string
  era?: string
} & PickerHintModeFields

/** Standalone Music Mood parameter node data. Energy + emotion + vibe picks
 *  from `packages/shared/src/music-mood.ts`. Emits a music-prompt hint
 *  (e.g. "high-energy, euphoric, anthemic") for music generators.
 *  `preText`/`postText` are user free-text fragments composed before / after
 *  the structured hint. */
export type MusicMoodData = {
  [key: string]: unknown
  label: string
  preText?: string
  postText?: string
  energy?: string
  emotion?: string | ReadonlyArray<string>
  vibe?: string | ReadonlyArray<string>
} & PickerHintModeFields

/** Standalone Instrumentation parameter node data. Multi-pick instruments +
 *  production style + vocal-presence + singing-style picks from
 *  `packages/shared/src/instrumentation.ts`. Vocal-presence "instrumental"
 *  also flips the MiniMax `instrumental` flag at runtime. Vocal-presence
 *  and singing-style are multi-pick (up to 3 each). `preText`/`postText`
 *  are user free-text fragments composed before / after the structured
 *  hint. */
export type InstrumentationData = {
  [key: string]: unknown
  label: string
  preText?: string
  postText?: string
  instruments?: readonly string[]
  production?: string
  vocalPresence?: string | ReadonlyArray<string>
  singingStyle?: string | ReadonlyArray<string>
} & PickerHintModeFields

/** Standalone Voice Character parameter node data. Age + gender + language +
 *  accent + timbre picks from `packages/shared/src/voice-character.ts`. Emits a
 *  voice-description hint that drives ElevenLabs `voice_description` and
 *  TTS provider voice selection. `language` is multi-pick (up to 3) for
 *  codeswitching / multilingual voice work. `preText`/`postText` are user
 *  free-text fragments composed before / after the structured hint. */
export type VoiceCharacterData = {
  [key: string]: unknown
  label: string
  preText?: string
  postText?: string
  age?: string
  gender?: string
  language?: string | ReadonlyArray<string>
  accent?: string
  timbre?: string
} & PickerHintModeFields

/** Standalone Voice Delivery parameter node data. Pace + emotion + archetype
 *  picks from `packages/shared/src/voice-delivery.ts`. Pairs with Voice
 *  Character to shape the speaking style hint passed to TTS / dubbing.
 *  `preText`/`postText` are user free-text fragments composed before / after
 *  the structured hint. */
export type VoiceDeliveryData = {
  [key: string]: unknown
  label: string
  preText?: string
  postText?: string
  pace?: string
  emotion?: string
  archetype?: string
} & PickerHintModeFields

/** Standalone Person parameter node data. Subject-appearance compound hint
 * appended to downstream gen prompts. Multi-dimension: each orthogonal field
 * is optional. Non-empty fields are joined as comma-separated fragments
 * ("a beautiful woman, in their 30s, East Asian, Parisienne aesthetic, slim
 * build, long wavy hair, brown hair, fair skin, green eyes"). Applies to
 * both image and video consumers. See `packages/shared/src/person.ts`. */
export interface PersonData extends PickerConsumerData, PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Primary subject descriptor (Man, Beautiful Woman, Rugged Man, etc.). */
  type?: string
  /** Age range (20s, 30s, teen, elderly). Set to `"age-custom"` to use the
   *  literal value in `customAge` for fully specific control. */
  age?: string
  /** Specific age in years. Only consulted when `age === "age-custom"`. */
  customAge?: number
  /** Ethnicity / cultural descriptor. Single id or up to 2 ids for mixed
   *  heritage (e.g. ["slavic","mediterranean"]). */
  ethnicity?: string | ReadonlyArray<string>
  /** Regional / cultural aesthetic vibe — California Beach, Parisienne,
   *  Tokyo Harajuku, Lagos Afro-Glam, etc. Composes with ethnicity, skin
   *  tone, hair, and styling (vibe-only promptHints, no hard-coded
   *  visuals). Single id or up to 2 ids for hybrid looks (e.g.
   *  ["nyc-fashion","parisienne"]). */
  regionalAesthetic?: string | ReadonlyArray<string>
  /** Skeletal frame width / height (petite, slim, average, broad). */
  frame?: string
  /** Body mass / leanness (lean, average, full, heavy). Independent of frame. */
  bodyMass?: string
  /** Bust size (small, average, full, very full) — applicable subjects. */
  bust?: string
  /** Waist definition (defined, average, straight). */
  waist?: string
  /** Hip width (narrow, balanced, wide). */
  hips?: string
  /** Overall body silhouette (hourglass, rectangular, pear, inverted-triangle, athletic). */
  silhouette?: string
  /** Face silhouette (oval, round, square, heart, diamond, oblong, triangular). */
  faceShape?: string
  /** Jaw shape (strong, soft, pointed, wide, double-chin). */
  jawline?: string
  /** Cheekbone projection / height (low, average, high-defined, sculpted-high, wide). */
  cheekbones?: string
  /** Face-specific leanness, independent of body mass (gaunt, lean, average, full, round). */
  facialFullness?: string
  /** Eye shape — anatomical shape only (almond, round, monolid, double-eyelid, wide, narrow). */
  eyeShape?: string
  /** Upper-eyelid trait (standard, hooded, droopy, deep-set). */
  eyelidType?: string
  /** Canthal tilt — outer-corner angle (neutral, upturned, downturned). */
  canthalTilt?: string
  /** Horizontal eye spacing (close-set, average, wide-set). */
  eyeSpacing?: string
  /** Brow-to-eye distance / eye set (low-set "hunter", average, high-set "doe"). */
  eyeSetBrow?: string
  /** Nose bridge shape (straight, aquiline, snub, broad, narrow, hooked…). */
  nose?: string
  /** Nose tip rotation / shape (natural, refined, upturned, rounded, drooping). */
  noseTip?: string
  /** Lip fullness (thin, medium, full, full-lower). Replaces the legacy
   *  combined `lips` field together with `lipShape`. */
  lipFullness?: string
  /** Lip shape (natural, cupid's bow, wide, heart, small). Replaces the legacy
   *  combined `lips` field together with `lipFullness`. */
  lipShape?: string
  /** @deprecated Split into `lipFullness` + `lipShape`; retained for legacy
   *  workflow data (resolved via buildPersonHints fallback + migratePersonValue). */
  lips?: string
  /** Lip state — what the lips are doing (chapped, glossy, parted, biting,
   *  pursed, bold-red). Distinct from `lips` (anatomical shape). Single id
   *  or up to 2 (e.g. glossy + parted). */
  lipState?: string | ReadonlyArray<string>
  /** Hair color (brown, blonde, gray, dyed). Single id or up to 2 ids for
   *  two-tone / ombre / highlighted hair. */
  hairColor?: string | ReadonlyArray<string>
  /** Natural hair texture + length (short straight, long curly, afro…). The
   *  styled cut (bob, wolf cut, braids…) lives in Styling.hairCut. */
  hairBase?: string
  /** Eyebrow shape / style (natural, thick, pencil, arched, microbladed…). */
  eyebrows?: string
  /** Skin tone. */
  skinTone?: string
  /** Skin texture / quality (smooth, wrinkled, goosebumps, dewy, glistening,
   *  weathered, porcelain, freckled, sun-kissed, …). Single id or up to 2
   *  combined (e.g. porcelain + freckled). */
  skinTexture?: string | ReadonlyArray<string>
  /** Eye color. Single id or up to 2 ids for heterochromia. */
  eyeColor?: string | ReadonlyArray<string>
  /** Eye state — what the eyes are doing (closed, half-lidded, wide-eyed,
   *  staring-at-camera, gazing-away/up/down, glassy). Distinct from
   *  `eyeShape` (anatomy) and `eyeColor`. Single id or up to 2 (e.g.
   *  half-lidded + glassy). */
  eyeState?: string | ReadonlyArray<string>
  /** Facial hair style (clean-shaven, stubble, full-beard). */
  facialHair?: string
  /** Distinctive feature (glasses, freckles, tattoos, scar, dimples, piercing).
   *  Single id or up to 3 ids for combined features. */
  distinctiveFeature?: string | ReadonlyArray<string>
  /** Free-text prepended before the dimension compound. */
  preText?: string
  /** Free-text appended after the dimension compound. */
  postText?: string
  /** Grid columns when displaying multiple enabled dimensions in the node
   * card. Default 2. Range 1-4. */
  maxItemsPerRow?: number
}

/** Standalone Styling parameter node data. Beauty + wardrobe + accessories
 * compound hint appended to downstream gen prompts. Multi-dimension covering:
 * makeup, hair (cut + treatment), eyewear, headwear, jewelry, nails, face
 * paint, outfit (complete-look override), top, bottom, outerwear, legwear,
 * footwear, fabric, and wardrobe-state. Applies to both image and video
 * consumers. See `packages/shared/src/styling.ts`. */
export interface StylingData extends PickerConsumerData, PickerHintModeFields {
  [key: string]: unknown
  label: string
  makeup?: string
  eyewear?: string
  /** Headwear. Single id or up to 2 for a layered look (e.g. a sun hat over
   *  a turban / head wrap). Mirrors the multi-pick shape of jewelry/hairState. */
  headwear?: string | ReadonlyArray<string>
  /** Hair cut / style (bob, wolf cut, braids, ponytail, dreadlocks…).
   *  Pairs with Person.hairBase (natural texture + length). */
  hairCut?: string
  /** Hair treatment (babylights, balayage, ombré, highlights, rooted). */
  hairTreatment?: string
  /** Hair state / motion / condition (wet, messy, windswept, voluminous,
   *  sleek, frizzy, tousled, flowing…). Distinct from hairCut (shape) and
   *  hairTreatment (color processing). Single id or up to 2 (e.g.
   *  ["wet","windswept"], ["messy","voluminous"]). */
  hairState?: string | ReadonlyArray<string>
  /** Jewelry. Single id or up to 3 ids for stacked jewelry pieces
   *  (e.g. necklace + earrings + rings). */
  jewelry?: string | ReadonlyArray<string>
  nails?: string
  facePaint?: string
  /** Single-pick complete outfit archetype (school uniform, business suit,
   *  evening gown, scrubs, bikini, lingerie, kimono…). Intended as an override
   *  that semantically supersedes the per-piece top/bottom/outerwear pieces. */
  outfit?: string
  /** Upper-body garment (t-shirt, sweater, blouse, sports bra, bikini top…). */
  top?: string
  /** Lower-body garment (jeans, chinos, skirt, shorts, leggings…). */
  bottom?: string
  /** Layered-over outer garment (jacket, blazer, coat, cardigan…). */
  outerwear?: string
  /** Legwear worn between bottom and footwear (tights, fishnets, stockings, socks…). */
  legwear?: string
  /** Shoes (sneakers, heels, boots, loafers, sandals…). */
  footwear?: string
  /** Clothing fabric / material (silk, leather, denim, velvet…). Overlaps
   *  vocabulary with the Material node in the Object category — Fabric uses
   *  "wearing X" grammar, Material uses "made of X". */
  fabric?: string
  /** How the clothes are worn — oversized, fitted, cropped, sheer, wet,
   *  ripped, off-shoulder, tucked-in, layered, unbuttoned… Modifier that
   *  composes with any garment selection. Single id or up to 3 (e.g.
   *  ["oversized","wet","ripped"]). */
  wardrobeState?: string | ReadonlyArray<string>
  preText?: string
  postText?: string
  maxItemsPerRow?: number
}

/** Standalone Mood parameter node data. Emotional-state hint appended to
 * downstream gen prompts ("happy", "melancholy", "fierce"). Single-pick
 * with optional pre/post free-text fields. See `packages/shared/src/mood.ts`. */
export interface MoodData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Mood id from MOODS catalog. Single id or up to 2 ids for blended mood
   *  (e.g. ["smirking","aloof"] → "with a smirking and aloof expression").
   *  Undefined = user cleared all picks; the node emits no mood hint. */
  mood: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the mood hint. */
  preText?: string
  /** Free-text appended after the mood hint. */
  postText?: string
}

/** Standalone Photographer parameter node data. Picks ONE photographer or
 * artist whose visual signature drives the look. See
 * `packages/shared/src/photographer.ts`. */
export interface PhotographerData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Photographer id from PHOTOGRAPHERS catalog. Single id or up to 2 for
   *  blended visual signatures (e.g. ["tim-walker","helmut-newton"]).
   *  Undefined = user cleared all picks. */
  photographer: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Aesthetic / Microtrend parameter node data. Picks ONE
 * microtrend bundle (Y2K, dark academia, cottagecore, gorpcore, etc.). See
 * `packages/shared/src/aesthetic.ts`. */
export interface AestheticData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Aesthetic id from AESTHETICS catalog. Single id or up to 2 ids for an
   *  aesthetic blend (e.g. ["y2k","dadcore"]).
   *  Undefined = user cleared all picks. */
  aesthetic: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Era / Period parameter node data. Picks ONE historical era or
 * speculative period that bundles wardrobe + environment + photographic
 * treatment. See `packages/shared/src/era.ts`. */
export interface EraData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Era id from ERAS catalog. */
  era: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Pose parameter node data. Posture + action hint appended to
 * downstream gen prompts ("standing upright", "mid-run", "fighting stance").
 * Multi-dimensional: pose plus orthogonal sub-pickers (hand position / body
 * lean / head tilt) plus optional pre/post free-text fields. See
 * `packages/shared/src/pose.ts`. */
export interface PoseData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Pose id from POSES catalog. */
  pose: string
  /** Optional hand-position pose id (orthogonal sub-dimension). */
  handPosition?: string
  /** Optional body-lean pose id (orthogonal sub-dimension). */
  bodyLean?: string
  /** Optional head-tilt pose id (orthogonal sub-dimension). */
  headTilt?: string
  /** Optional activity pose id — what the subject is DOING in the world
   *  (smoking, eating, texting, driving…). Orthogonal to the other sub-pickers. */
  activity?: string
  /** Free-text prepended before the pose hint. */
  preText?: string
  /** Free-text appended after the pose hint. */
  postText?: string
}

/** Standalone Material parameter node data. Universal "what something is
 * made of" hint using `"made of X"` grammar — works on subjects, objects, or
 * surfaces. See `packages/shared/src/materials.ts`. Part of the Object
 * category along with Animal / Vehicle / Weapon. */
export interface MaterialData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Material id from MATERIALS catalog. Single id or up to 2 for composites
   *  (e.g. ["leather","brass"] → "made of leather and brass").
   *  Undefined = user cleared all picks. */
  material: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Animal parameter node data. Reuses the catalog from the
 * Object entity's Animal sub-category. Emits a descriptive hint for
 * downstream gen prompts ("featuring a golden retriever…"). See
 * `packages/shared/src/animals.ts`. */
export interface AnimalData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Animal id from ANIMALS catalog. */
  animal: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Vehicle parameter node data. Reuses the catalog from the
 * Object entity's Vehicle sub-category. Emits a descriptive hint for
 * downstream gen prompts ("featuring a muscle car…"). See
 * `packages/shared/src/vehicles.ts`. */
export interface VehicleData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Vehicle id from VEHICLES catalog. */
  vehicle: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Weapon parameter node data. Reuses the catalog from the
 * Object entity's Weapon sub-category. Emits a descriptive hint for
 * downstream gen prompts ("with a katana…"). See
 * `packages/shared/src/weapons.ts`. */
export interface WeaponData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Weapon id from WEAPONS catalog. */
  weapon: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Furniture parameter node data. Reuses the catalog from the
 * Object entity's Furniture sub-category. Emits a descriptive hint for
 * downstream gen prompts ("featuring a sofa…"). See
 * `packages/shared/src/furniture.ts`. */
export interface FurnitureData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Furniture id from FURNITURE catalog. */
  furniture: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Photo Genre parameter node data. Single-pick meta-preset
 * bundling lighting/framing/wardrobe/grade conventions of a recognizable
 * photographic genre (paparazzi, vogue editorial, gym mirror selfie,
 * mugshot, etc.). See `packages/shared/src/photo-genre.ts`. */
export interface PhotoGenreData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Photo genre id from PHOTO_GENRES catalog. */
  photoGenre: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Backdrop parameter node data. Single-pick describing the
 * studio backdrop / wall / surface immediately behind the subject —
 * distinct from Setting, which describes a full environment. See
 * `packages/shared/src/backdrop.ts`. */
export interface BackdropData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Backdrop id from BACKDROPS catalog. */
  backdrop: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Held Prop parameter node data. Single-pick describing the
 * object the subject is actively holding or interacting with (phone,
 * cigarette, coffee cup, microphone, bouquet, instrument). Distinct from
 * the Object node, which describes a separate scene object. See
 * `packages/shared/src/held-prop.ts`. */
export interface HeldPropData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Held prop id from HELD_PROPS catalog. Single id or up to 2 for combos
   *  (e.g. ["book","coffee-cup"], ["cigarette","wine-glass"]).
   *  Undefined = user cleared all picks. */
  heldProp: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Exposure Settings parameter node data. Multi-category: aperture
 * (depth of field), shutter speed (motion treatment), and ISO (grain). Each
 * field optional. See `packages/shared/src/exposure-settings.ts`. */
export interface ExposureSettingsData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Aperture id (f/1.2 → f/16). */
  aperture?: string
  /** Shutter-speed id. */
  shutterSpeed?: string
  /** ISO id. */
  isoValue?: string
  /** Grid columns when displaying multiple enabled categories on the node card. */
  maxItemsPerRow?: number
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Render Quality parameter node data. Single-pick technical
 * stamp — engine name, render-quality keyword, resolution stamp, or style
 * stamp. See `packages/shared/src/render-quality.ts`. */
export interface RenderQualityData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Render-quality id from RENDER_QUALITIES catalog. */
  renderQuality: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Composition Effects parameter node data. Single-pick subject /
 * frame compositional trick (bursting through frame, smoke sculpture,
 * exploding particles, …). See `packages/shared/src/composition-effects.ts`. */
export interface CompositionEffectsData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Composition-effect id from COMPOSITION_EFFECTS catalog. */
  compositionEffect: string
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

/** Standalone Post-Process Effects parameter node data. Single-pick image-
 * level grade / processing pass (vignette, grain, halation, bloom, light
 * leak, …). See `packages/shared/src/post-process-effects.ts`. */
export interface PostProcessEffectsData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Post-process id from POST_PROCESS_EFFECTS catalog. Single id or up to 2
   *  for layered grading (e.g. ["vignette-soft","film-grain-fine"],
   *  ["halation-glow","bloom"]).
   *  Undefined = user cleared all picks. */
  postProcess: string | ReadonlyArray<string> | undefined
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

export type { TransitionPosition, TransitionDuration, TransitionIntensity }
export type { CharacterFxPosition, CharacterFxDuration, CharacterFxIntensity, CharacterMotionPosition, CharacterMotionPace }

export interface TransitionData extends PickerHintModeFields {
  label: string
  transition: string | string[]            // catalog id OR array of 1-2 ids (multi-pick)
  position?: TransitionPosition
  duration?: TransitionDuration
  intensity?: TransitionIntensity
  /** A wipe's direction — a per-row option of the `wipe` catalog row
   *  (`Transition.options`); absent = `auto`. */
  wipeDirection?: string
  /** A styled row's look — the shared per-row `style` option (debris shower,
   *  garden bloom, …; `Transition.options`); a row-prefixed choice id, absent =
   *  the row's default look. */
  style?: string
  preText?: string
  postText?: string
  [key: string]: unknown
}

export interface CharacterFxData extends PickerHintModeFields {
  label: string
  characterFx: string | string[]
  position?:  CharacterFxPosition
  duration?:  CharacterFxDuration
  intensity?: CharacterFxIntensity
  preText?:   string
  postText?:  string
  [key: string]: unknown
}

export interface CharacterMotionData extends PickerHintModeFields {
  label: string
  /** One move id, or an ORDERED array of up to 3 (a "then" sequence). */
  characterMotion: string | string[]
  position?: CharacterMotionPosition
  pace?:     CharacterMotionPace
  preText?:  string
  postText?: string
  [key: string]: unknown
}

/**
 * Reference Sheet node — polymorphic compose-only node. Takes ONE entity-ref
 * input (character | object | location) and composes a reference sheet from
 * the panels the entity ALREADY has. Two outputs: `sheet` (the composited
 * image) + `panels` (the clean panel set, consumed downstream as a multi-image
 * consistency reference via `referenceImageUrls`).
 */
export type ReferenceSheetData = {
  [key: string]: unknown
  label: string
  type: SheetType
  skin: SheetSkin
  flavour: SheetFlavour
  /** Resolved at run time from the connected entity (informational — shown on the
   *  node card. The config panel does NOT filter the sheet-type menu by entity:
   *  all four sheet types are valid for every entity kind). */
  connectedEntityKind?: EntityKind
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  /** Clean panel URLs emitted on the `panels` output handle. */
  panelUrls?: string[]
  /** Mirror of the URL on the active result, set by the executor (parallels
   *  every other media node's generated* field so the shared poll helper can
   *  drive it via outputKey). */
  generatedImageUrl?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobId?: string
  currentJobProgress?: number
  errorMessage?: string
}

/** Standalone Temporal parameter node data. */
export interface TemporalData extends PickerHintModeFields {
  [key: string]: unknown
  label: string
  /** Per-category temporal selections (multi-category model). One id per
   * enabled category. See `TEMPORAL_FIELD_BY_CATEGORY` in `packages/shared/src/temporal.ts`. */
  temporalSpeed?: string
  temporalFreeze?: string
  temporalDirection?: string
  temporalShutter?: string
  /** Grid columns when displaying multiple enabled categories in the node
   * card. Default (render-time) = 1 (vertical stack). Range 1-4. */
  maxItemsPerRow?: number
  /** Free-text prepended before the structured hint. */
  preText?: string
  /** Free-text appended after the structured hint. */
  postText?: string
}

// --- AI Node Data ---

export interface SceneImageVersion {
  readonly url: string
  readonly timestamp: string
  readonly jobId: string
}

export interface ScriptSceneCharacter {
  readonly name: string
  readonly description: string
  readonly mood: string
  readonly action: string
  readonly position?: string
}

export interface ScriptSceneDialogue {
  readonly speaker: string
  readonly text: string
  readonly emotion?: string
}

export interface ScriptSceneLocation {
  readonly name: string
  readonly description: string
  readonly timeOfDay: string
  readonly weather?: string
  readonly lighting?: string
}

export interface ScriptSceneCinematography {
  readonly shotType: string
  readonly cameraAngle: string
  readonly cameraMovement?: string
}

export interface ScriptScene {
  readonly sceneNumber: number
  readonly sceneName?: string
  readonly visualDescription: string
  readonly action: string
  readonly mood: string | readonly string[]
  readonly durationHint: number
  readonly duration?: number
  readonly imagePrompt: string
  // Structured characters (new) - falls back to string[] for old scripts
  readonly characters?: readonly string[] | readonly ScriptSceneCharacter[]
  // New fields
  readonly dialogue?: readonly ScriptSceneDialogue[]
  readonly location?: ScriptSceneLocation
  readonly cinematography?: ScriptSceneCinematography
  readonly musicMood?: string
  readonly soundEffects?: readonly string[]
  // UI state (unchanged)
  readonly generatedImages?: readonly SceneImageVersion[]
  readonly activeImageIndex?: number
  readonly imageStatus?: "idle" | "running" | "completed" | "failed"
}

/** Extract character names from either string[] or ScriptSceneCharacter[] */
export function getSceneCharacterNames(characters: ScriptScene["characters"]): readonly string[] {
  if (!characters || characters.length === 0) return []
  if (typeof characters[0] === "string") return characters as readonly string[]
  return (characters as readonly ScriptSceneCharacter[]).map((c) => c.name)
}

/** Get mood as a display string regardless of format */
export function getSceneMoodDisplay(mood: ScriptScene["mood"]): string {
  if (Array.isArray(mood)) return mood.join(", ")
  return (mood as string) ?? ""
}

/** Map a ScriptScene to partial SceneNodeDataType fields for import/sync */
export function mapScriptSceneToNodeData(
  scene: ScriptScene,
): Partial<SceneNodeDataType> {
  const characters: SceneCharacterEntry[] = scene.characters
    ? (typeof scene.characters[0] === "string"
        ? (scene.characters as readonly string[]).map(() => ({
            assetId: "",
            mood: "",
            action: "",
          }))
        : (scene.characters as readonly ScriptSceneCharacter[]).map((c) => ({
            assetId: "",
            mood: c.mood ?? "",
            action: c.action ?? "",
            positionInFrame: (c.position as SceneCharacterEntry["positionInFrame"]) ?? undefined,
          })))
    : []

  const dialogue: SceneDialogueEntry[] = scene.dialogue
    ? scene.dialogue.map((d) => ({
        characterId: undefined,
        characterName: d.speaker ?? "",
        text: d.text ?? "",
        emotion: d.emotion ?? undefined,
      }))
    : []

  const locations: SceneLocationEntry[] = scene.location
    ? [{
        assetId: "",
        name: scene.location.name ?? "",
        isPrimary: true,
        timeOfDay: (scene.location.timeOfDay as SceneLocationEntry["timeOfDay"]) ?? undefined,
        weather: (scene.location.weather as SceneLocationEntry["weather"]) ?? undefined,
        lighting: (scene.location.lighting as SceneLocationEntry["lighting"]) ?? undefined,
      }]
    : []

  const mood: string[] = Array.isArray(scene.mood)
    ? [...scene.mood]
    : scene.mood ? [scene.mood as string] : []

  const result: Partial<SceneNodeDataType> = {
    sceneName: scene.sceneName ?? "",
    summary: scene.visualDescription ?? "",
    duration: scene.duration ?? scene.durationHint ?? 5,
    mood,
    musicMood: scene.musicMood ?? "",
    soundEffects: scene.soundEffects ? [...scene.soundEffects] : [],
    characters,
    dialogue,
    locations,
    generatedPrompt: scene.imagePrompt ?? "",
    narration: scene.action ?? "",
  }

  if (scene.cinematography) {
    const c = scene.cinematography
    if (c.shotType) result.shotType = c.shotType as SceneNodeDataType["shotType"]
    if (c.cameraAngle) result.cameraAngle = c.cameraAngle as SceneNodeDataType["cameraAngle"]
    if (c.cameraMovement) result.cameraMovement = c.cameraMovement as SceneNodeDataType["cameraMovement"]
  }

  if (scene.location?.timeOfDay) {
    result.timeOfDay = scene.location.timeOfDay as SceneNodeDataType["timeOfDay"]
  }
  if (scene.location?.weather) {
    result.weather = scene.location.weather as SceneNodeDataType["weather"]
  }
  if (scene.location?.lighting) {
    result.lighting = scene.location.lighting as SceneNodeDataType["lighting"]
  }

  // Carry over generated images if present
  if (scene.generatedImages && scene.generatedImages.length > 0) {
    const activeIdx = scene.activeImageIndex ?? 0
    const activeImg = scene.generatedImages[activeIdx]
    if (activeImg?.url) {
      result.generatedResults = scene.generatedImages.map((img) => ({
        url: img.url,
        timestamp: img.timestamp,
        jobId: img.jobId ?? "",
      }))
      result.activeResultIndex = activeIdx
      result.generatedImageUrl = activeImg.url
    }
  }

  return result
}

export interface ExtractedReference {
  readonly id: string
  readonly name: string
  readonly type: "character" | "location" | "object"
  readonly imageUrl: string
  readonly sourceSceneIndex: number
  readonly boundingBox: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
}

export interface CharacterDefinition {
  readonly id: string
  readonly name: string
  readonly type: "reference" | "description"
  readonly category?: "character" | "face" | "location" | "object" | "creature"
  readonly referenceImageUrl?: string
  readonly description?: string
  readonly sourceSceneIndex?: number
  readonly importedFrom?: {
    readonly workflowId: string
    readonly workflowName: string
  }
}

export interface GeneratedScript {
  readonly title: string
  readonly totalDuration: number
  readonly scenes: readonly ScriptScene[]
  readonly extractedReferences?: readonly ExtractedReference[]
}

export interface GeneratedScriptResult {
  readonly script: GeneratedScript
  readonly timestamp: string
  readonly jobId: string
}

/**
 * Prompt pre/post text — wire contract mirrored from `@nodaro/shared`'s
 * `PromptAffixFields` (structurally identical; declared here rather than
 * imported because `gen:skills` resolves node-data mixins from THIS file's AST
 * only). Wrapped around the node's prompt at run time; settings-only, never
 * on the node face; captured by presets. See docs/prompt-pre-post-text.md.
 */
export interface PromptAffixFields {
  /** Text placed BEFORE the node's prompt at run time. Supports {Node Label} refs. */
  readonly promptPrefix?: string
  /** Text placed AFTER the node's prompt at run time. Supports {Node Label} refs. */
  readonly promptSuffix?: string
}

export type GenerateScriptData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  provider: ScriptProvider
  model: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  sceneCount: number
  styleGuide: string
  /** Legacy: saved workflows carry it, but it was never wired to the generator,
   *  so the panel no longer shows it. */
  structure: "freeform" | "8-step" | "custom"
  tone: string
  targetLength: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedScript?: GeneratedScript
  generatedResults?: GeneratedScriptResult[]
  activeResultIndex?: number
}

// All image providers (gen + i2i) — derived from shared single source of truth
export type ImageProvider = ImageGenProvider | ImageI2IProvider

export type GenerateImageData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  provider: ImageProvider
  /** When set with 2+ entries, each press runs the node once per provider with
   *  the same prompt — analogous to repeatCount. UI for editing this field
   *  lives in a separate branch; execution treats it as fan-out via the
   *  shared expandItemsWithRepeat sentinel. */
  providers?: readonly ImageProvider[]
  /** Read by no run and shown by no screen while `provider` is set: the provider is the
   *  model. Node search still matches it. */
  model?: string
  style: string
  aspectRatio: string
  negativePrompt: string
  resolution?: string
  quality?: string
  background?: string
  /** The file the run writes (`png` when unset), for a model that writes several (GPT Image 2.6: `IMAGE_OUTPUT_FORMAT_OPTIONS`). */
  outputFormat?: string
  /** A GIF's frames and how long each shows (ms). Kept while another format is chosen; read only with `outputFormat: "gif"`. */
  gifFrames?: number
  gifFrameDurationMs?: number
  /** An SVG's level of detail. Kept while another format is chosen; read only with `outputFormat: "svg"`. */
  svgLevel?: string
  /** A coherent SET of 2 to 10 images from one run, on a model that makes sets
   *  (Kling Image 4.0, the catalog's `imageSet`): one job, held for the images
   *  asked and charged for the images returned. Unset is one image. Cleared
   *  when the model makes no sets. */
  imageSetCount?: number
  seed?: number
  renderingSpeed?: string
  styleType?: string
  expandPrompt?: boolean
  referenceImageUrl?: string
  referenceImageUrls?: readonly ManualReferenceImage[]
  /** Inpaint base image (defaults to the node's own current result at run time). */
  baseImageUrl?: string
  /** Inpaint mask R2 URL (white = edit, black = keep). */
  maskUrl?: string
  /** i2i strength (provider-gated by I2I_STRENGTH_SUPPORT). */
  strength?: number
  /** Guidance scale (provider-gated by GUIDANCE_SCALE_SUPPORT). */
  guidanceScale?: number
  /** grok-2 only: cached segment map for the generation task `taskId` (from a
   *  free grok-2-segment run). The Refine-regions section treats a mismatch
   *  with the active result's kieTaskId as stale and offers a fresh detect. */
  grokSegments?: {
    readonly taskId: string
    readonly segments: readonly GrokSegmentInfo[]
  }
  /** grok-2 only: ticked segment indexes for the next region edit. */
  grokSelectedSegments?: readonly number[]
  /** grok-2 only: region-edit prompt (separate from the generation prompt). */
  grokRegionPrompt?: string
  referenceImageOrder?: readonly string[]
  /**
   * Unified reorder of the injected-references list (wired raw + @-mentions
   * + canonical fallbacks). Each entry is a stable tile ID using the scheme
   * from `compute-injected-refs.ts`. Additive — when absent, the natural
   * order from `buildImagePrompt` applies (matches pre-feature behavior).
   * Honored by both the orchestrator (`payload-builder.ts` → `buildImagePrompt`)
   * AND the frontend single-node executor (`execute-node.ts`).
   */
  referenceOrder?: readonly string[]
  /**
   * Character slugs whose canonical-fallback (auto-attached when wired but
   * not @-mentioned) the user has explicitly hidden via the × button.
   * Mention variants for the same character still attach.
   */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  /** Per-identity (imageIndex+label) user overrides for fidelity / custom text. */
  identityMeta?: readonly IdentityMeta[]
  /**
   * Cinematic-direction catalog IDS (never rendered hint text — the fold is a
   * render artifact materialized once, server-side, at the model call).
   * Written by an app that emits Nodaro graphs and by API/MCP authors; folded
   * into the prompt by `assembleImageInput`. Honored by BOTH the orchestrator
   * (`payload-builder.ts`) AND the frontend single-node executor
   * (`execute-node.ts`), and shown in the config panel's final-prompt preview.
   * ADDITIVE to hints from wired Framing/Lighting/Style picker nodes — the two
   * are independent look sources, exactly as two wired picker nodes are.
   */
  direction?: DirectionFields
  /** Path-1 structured prompt fields — same stored-ids/fold contract as `direction`. */
  structured?: StructuredPromptFields
  /** Extra reference images with per-ref descriptions. See `ExtraRef`. */
  extraRefs?: readonly ExtraRef[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  /** Structured detail for a safety-filter block (see `JobErrorHint`). Set
   *  alongside `errorMessage` on failure, cleared alongside it on the next
   *  run/success. */
  errorHint?: JobErrorHint
  /** The provider's own words for the failure (the job's `error_detail`:
   *  links cut to their host, secrets removed), shown beside `errorMessage`
   *  and cleared with it. Display only — never branch on it. */
  errorDetail?: string
  /** True while this node's job is parked in `pending_review` — generated, but
   *  its output is withheld pending a human review. Written ONLY by the poll
   *  loops (`getJobStatusLeanForNode`) and the orchestrator stream; the
   *  "awaiting review" chrome is rendered ONCE by BaseNode's
   *  `<NodePolicyOverlay>`, never by the 97 individual node cards — mirroring
   *  `jobRecovering`'s shape and, unlike it, actually wired. */
  jobAwaitingReview?: boolean
  generatedImageUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  characterDefinitionIds?: readonly string[]
}

export type ReferenceBoardData = {
  [key: string]: unknown
  label: string
  sourceMode: "entity" | "image"
  boardTemplate: string                 // "<entityKind>/<slug>"
  provider: ImageProvider
  prompt: string
  negativePrompt: string
  aspectRatio: string
  resolution?: string
  quality?: string
  seed?: number
  referenceImageUrls?: readonly ManualReferenceImage[]
  referenceImageOrder?: readonly string[]
  fieldMappings: FieldMappings
  // result/version state — mirror GenerateImageData exactly (same field names):
  generatedResults?: GenerateImageData["generatedResults"]
  activeResultIndex?: number
  generatedImageUrl?: string
  currentJobId?: string
  currentJobProgress?: number
  executionStatus?: GenerateImageData["executionStatus"]
  errorMessage?: string
}

// Modify Image providers (I2I + nano-banana-edit)
export type ModifyImageData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  provider: ModifyImageProvider
  style?: string
  strength?: number
  aspectRatio?: string
  resolution?: string
  quality?: string
  background?: string
  /** See GenerateImageData.outputFormat / gifFrames / gifFrameDurationMs / svgLevel. */
  outputFormat?: string
  gifFrames?: number
  gifFrameDurationMs?: number
  svgLevel?: string
  negativePrompt?: string
  seed?: number
  renderingSpeed?: string
  guidanceScale?: number
  referenceImageUrl?: string
  maskUrl?: string
  characterDefinitionIds?: readonly string[]
  connectedMediaOrder?: readonly string[]
  /** See GenerateImageData.referenceOrder. Additive over connectedMediaOrder. */
  referenceOrder?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  /** Extra reference images with per-ref descriptions. See `ExtraRef`. */
  extraRefs?: readonly ExtraRef[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type UpscaleImageData = {
  [key: string]: unknown
  label: string
  provider: UpscaleImageProvider
  upscaleFactor?: string
  /**
   * Nano Banana 3 Upscale's target size (2K by default), its one lever and
   * what it is priced by. On a Topaz node, a legacy value folded into its
   * factor (`resolveTopazUpscale`).
   */
  targetResolution?: "2K" | "4K" | "8K"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type RemoveBackgroundData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

/** @deprecated Use GenerateVideoNodeData. Kept for backward-compat aliases. */
export type ImageToVideoData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  provider: ImageToVideoProvider
  /** Read by no run and shown by no screen while `provider` is set: the provider is the
   *  model. Node search still matches it. */
  model?: string
  duration: number
  motion?: "subtle" | "moderate" | "dynamic"
  motionEnabled?: boolean
  prompt?: string  // Text description of desired motion/animation
  negativePrompt?: string
  generateAudio?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  /** `UHD` / `DCI`: HappyWan Prime's 4K frames, with no start or end frame (16:9 otherwise). */
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "4:5" | "5:4" | "2:3" | "3:2" | "21:9" | "9:21" | "UHD" | "DCI" | "adaptive" | "Auto" | "auto"
  /** Frame rate, for a model with a frame-rate setting (catalog `frameRates`,
   *  LTX 2.5: 24, 25, 48 or 50; unset = its default, 24). Ignored by every
   *  other model. */
  fps?: number
  multiShot?: boolean
  /** Seedance Draft (`isSeedanceDraftCapable` models only): render a 480p
   *  draft whose same take Video Upscale → "Seedance 2.5 HD (from draft)"
   *  re-renders at 1080p. Forces 480p; ignored by every other model. */
  draft?: boolean
  /** Seedance 2.5 reference task type: what the reference video is for —
   *  `reference` (it guides a new clip), `edit` (the clip is an edit of it, in
   *  its own shape and length) or `extend` (the clip continues it). Auto is the
   *  key being absent: nothing is declared and the model guesses from the
   *  prompt. Only Seedance 2.5 reads it; a workflow run and a single run resolve
   *  it by the same rule (media that does not qualify declares nothing; a draft
   *  declares as any other run). */
  referenceTaskType?: "reference" | "edit" | "extend"
  resolution?: string
  grokMode?: "fun" | "normal" | "spicy"
  videoSize?: "standard" | "high"
  seed?: number
  cameraFixed?: boolean
  shots?: Array<{ prompt: string; duration: number }>
  elements?: Array<{ name: string; description: string; type: "image" | "video"; urls: string[] }>
  // Seedance 2.0 fields (reference arrays resolved from edges at runtime, not stored on data)
  webSearch?: boolean
  nsfwChecker?: boolean
  videoTrimStart?: number
  videoTrimEnd?: number
  // "Save result to character" — when set (a non-empty variant label) AND an
  // upstream Character is wired in, the completed clip is appended to that
  // character's reference_videos_by_variant[<label>] on job completion
  // (server-side, via job-finalize). `undefined` = the control is off; a
  // string (incl. "") = on, with that label. Independent of the Character
  // node's injectIdentityInPrompts (saving ≠ identity injection). The editor
  // forwards it as `attachReferenceVideoVariant` on POST /v1/generate-video.
  attachReferenceVideoVariant?: string
  // Smart-loop-cut post-process. When `enabled: true`, the worker runs a
  // PSNR-based loop-point search after generation and trims the clip there.
  // Replaces the legacy autoLoopTrim (VEO 3.1 only, fixed 8 frames).
  // `framesToTest` (default 16, range 1-64) controls search depth.
  // `quality`:
  //   - "precise"  (default): any-frame candidates + libx264 re-encode.
  //                Frame-precise; slight quality loss.
  //   - "lossless": keyframe-only candidates + stream-copy. Byte-perfect;
  //                 cut snaps to nearest keyframe; supports any resolution
  //                 including 4K with no encode-pipeline memory cost.
  /** Start/end frame handling. `frameFit` reshapes the frame to the model's
   *  measured output canvas (default `resolution`); `frameDelivery` picks frame
   *  vs bound-reference delivery (default `auto`). Absent = platform defaults. */
  frameFit?: FrameFit
  frameDelivery?: FrameDelivery
  loopTrim?: {
    enabled: boolean
    framesToTest?: number
    quality?: "lossless" | "precise"
  }
  // VEO 3.x only. KIE auto-translates prompts to English by default. Set
  // false to keep prompts (e.g. the perfect-loop seal phrase) verbatim.
  // Default true (matches KIE behaviour) — undefined means "send default".
  enableTranslation?: boolean
  // Multi-input selection fields
  selectedStartFrameNodeId?: string  // ID of node selected for start frame
  selectedEndFrameNodeId?: string    // ID of node selected for end frame (optional)
  selectedAudioNodeId?: string       // ID of node selected for audio track (optional)
  // Progress tracking fields
  currentJobId?: string              // ID of the currently running job (for progress polling)
  currentJobProgress?: number        // Progress percentage from backend (0-100)
  kieTaskId?: string                 // KIE task ID for extend/upscale operations (VEO, Runway)
  connectedImageOrder?: readonly string[]
  /** User-defined order of the connections wired into the `references` handle.
   * Drives which character becomes "Image 1" vs "Image 2" in the assembled
   * prompt when multiple characters/uploads are wired to references. The
   * orchestrator + frontend execute-node apply this order BEFORE assigning
   * positional Image-N letters. IDs not in the array fall to the end. */
  connectedRefImageOrder?: readonly string[]
  /** See GenerateImageData.referenceOrder. Additive over connectedRefImageOrder. */
  referenceOrder?: readonly string[]
  /** Kling 4.0: play the first audio reference clip as the soundtrack — see GenerateVideoNodeData.audioSoundtrack. */
  audioSoundtrack?: boolean
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  veoMode?: "frame-to-frame" | "reference"  // VEO 3/3.1: toggle between start+end frame and reference mode
  /**
   * Cinematic-direction catalog IDS — the video twin of
   * `GenerateImageData.direction`, same stored-ids contract (never rendered
   * hint text). Folded into the prompt body by `composeVideoPromptText` under
   * the VIDEO verbosity policy: motion dimensions render their compact
   * professional term, look dimensions their full clause. Honored by BOTH the
   * orchestrator (`payload-builder.ts`) AND the frontend single-node executor
   * (`execute-node.ts`), and shown in the config panel's final-prompt preview
   * (`video-prompt-assembly.ts`). ADDITIVE to hints from wired picker nodes,
   * exactly as two wired pickers of one family are. Inherited by
   * `GenerateVideoNodeData` — the node an app that emits Nodaro graphs writes.
   */
  direction?: DirectionFields
  /** Path-1 structured prompt fields — same stored-ids/fold contract as `direction`. */
  structured?: StructuredPromptFields
  /** @deprecated Seedance 2 inputs are auto-detected; no longer written by the UI. */
  seedance2InputMode?: "frames" | "references"
  /** Extra reference images with per-ref descriptions. See `ExtraRef`. */
  extraRefs?: readonly ExtraRef[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

export type TextToSpeechData = PromptAffixFields & {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  provider: TtsProvider
  voiceId: string
  voiceLabel?: string
  voiceType: "premade" | "custom" | "library"
  voiceDisplayName: string
  language: string
  speed: number
  stability: number
  similarityBoost: number
  style: number
  languageCode: string
  textSource: "connected" | "direct"
  directText: string
  /**
   * Continuity across clips: the lines spoken just before / after this one in the finished piece.
   * Context, not spoken; sent only to a model whose sheet stitches (the funnel decides). Empty by default.
   */
  previousText?: string
  nextText?: string
  /**
   * Style direction, for a model whose sheet takes it (Gemini; `TtsCapabilities.direction`): free text on 3.8, one of
   * the model's styles on 3.1 / 2.5. Never spoken, never billed; a model that takes none is never sent it.
   */
  styleDirection?: string
  /** Gemini 3.1 / 2.5: one of the model's paces. */
  pace?: string
  /** Gemini 3.1 / 2.5: one of the model's accents. */
  accent?: string
  /** Gemini 3.1 / 2.5: who is speaking, in words ("a warm, unhurried narrator"). */
  audioProfile?: string
  /**
   * A one-off clone of a person's voice for this request (Gemini 3.8 Flash, `ttsTakesReplica`; decided
   * 2026-11-13): two https links to WAV recordings, in place of the voice. Nothing is saved as a voice.
   * Both links empty: the clone is switched on and its recordings are not in yet.
   */
  replica?: TtsReplica
  /**
   * The person's consent for this clone's recordings: the record the server signed for the user who ticked
   * the box (`POST /v1/voice-clone/consent`; decided 2026-11-13). It counts only for that user, so a copy of
   * the node (a template, a published app) is unticked for anyone else. Cleared when either recording changes.
   */
  replicaConsent?: ReplicaConsentRecord
  /** The file (decided 2026-11-13): MP3 128 kbps (none stored), MP3 192 kbps or WAV 24 kHz — every model delivers each. */
  outputFormat?: TtsOutputFormat
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
}

/**
 * A Text to Speech node's voice-setting defaults: the ONE place these numbers live. The node's `defaultData`
 * spreads them, its config panel shows them for a node saved without a value (`tts-voice-settings.tsx`), and the
 * exposed Stability and Similarity cards start from them (`defaultValue`), so a node built by MCP or imported
 * without these fields reads the same in the editor and in a published app. Keep the key order: it is the order
 * `defaultData` has always had, and the generated node skill prints `defaultData` as written.
 */
export const TTS_VOICE_SETTING_DEFAULTS = { speed: 1, stability: 0.5, similarityBoost: 0.75, style: 0 } as const

/*
 * The same one-place rule for the other exposed sliders whose node has a default: each node's `defaultData` spreads
 * its object and the exposed card's `defaultValue` reads it, so a published-app card for a node saved without the
 * field starts where the node's panel and its run start. Objects, not bare numbers, because the gen-skills parser
 * follows a spread in `defaultData` but not an identifier; each holds keys `defaultData` already had side by side,
 * in that order. The guard is `presentation/__tests__/exposable-field-defaults.test.tsx`.
 */
/** Generate Video Pro's total length in seconds; a run without one also asks for 8. */
export const GENERATE_VIDEO_PRO_DURATION_DEFAULT = { duration: 8 } as const
/**
 * Edit Video Pro's replaced span. A node without an end replaces `EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC` seconds from its
 * start, in its panel, its card and its run, so the end is relative, not this absolute 8.
 */
export const EDIT_VIDEO_PRO_SPAN_DEFAULTS = { spanStart: 0, spanEnd: 8 } as const
export const EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC = EDIT_VIDEO_PRO_SPAN_DEFAULTS.spanEnd - EDIT_VIDEO_PRO_SPAN_DEFAULTS.spanStart
/** Generate Music's length in seconds; a run without one also asks for 8. */
export const GENERATE_MUSIC_DURATION_DEFAULT = { duration: 8 } as const
/** Prompt (llm-chat) sampling; a server-side run without them (a published app's run) uses the same two values. */
export const LLM_CHAT_SAMPLING_DEFAULTS = { temperature: 0.7, maxTokens: 8192 } as const

/** @deprecated Use GenerateVideoNodeData. Kept for backward-compat aliases. */
export type TextToVideoData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  provider: TextToVideoProvider
  duration: number
  /** Unset reads as the model's own default (`uiAspectRatioFill`, both engines). */
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "4:5" | "5:4" | "2:3" | "3:2" | "21:9" | "9:21" | "UHD" | "DCI" | "adaptive" | "auto"
  /** Frame rate, for a model with a frame-rate setting (catalog `frameRates`,
   *  LTX 2.5: 24, 25, 48 or 50; unset = its default, 24). Ignored by every
   *  other model. */
  fps?: number
  negativePrompt: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  /** Seedance Draft (`isSeedanceDraftCapable` models only): render a 480p
   *  draft whose same take Video Upscale → "Seedance 2.5 HD (from draft)"
   *  re-renders at 1080p. Forces 480p; ignored by every other model. */
  draft?: boolean
  /** Seedance 2.5 reference task type: what the reference video is for —
   *  `reference` (it guides a new clip), `edit` (the clip is an edit of it, in
   *  its own shape and length) or `extend` (the clip continues it). Auto is the
   *  key being absent: nothing is declared and the model guesses from the
   *  prompt. Only Seedance 2.5 reads it; a workflow run and a single run resolve
   *  it by the same rule (media that does not qualify declares nothing; a draft
   *  declares as any other run). */
  referenceTaskType?: "reference" | "edit" | "extend"
  seed?: number                      // VEO 3.1: reproducible generation (10000-99999)
  // VEO 3.x: opt out of KIE's auto-translate-to-English. Same semantics
  // as on ImageToVideoData.
  enableTranslation?: boolean
  // Seedance 2.0 fields (reference arrays resolved from edges at runtime, not stored on data)
  resolution?: string
  generateAudio?: boolean
  webSearch?: boolean
  nsfwChecker?: boolean
  // Progress tracking fields
  currentJobId?: string              // ID of the currently running job (for progress polling)
  currentJobProgress?: number        // Progress percentage from backend (0-100)
  kieTaskId?: string                 // KIE task ID for extend/upscale operations (VEO, Runway)
  /** User-defined order of the connections wired into the `references` handle.
   * Mirrors `ImageToVideoData.connectedRefImageOrder` — drives Image-1/Image-2
   * positional assignment in the assembled prompt for multi-character t2v. */
  connectedRefImageOrder?: readonly string[]
  /** See GenerateImageData.referenceOrder. Additive over connectedRefImageOrder. */
  referenceOrder?: readonly string[]
  /** Kling 4.0: play the first audio reference clip as the soundtrack — see GenerateVideoNodeData.audioSoundtrack. */
  audioSoundtrack?: boolean
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  /** See ImageToVideoData.direction — same stored-ids/fold contract on the
   *  text-to-video surface (both are fold sites for a re-typed generate-video). */
  direction?: DirectionFields
  /** See ImageToVideoData.structured. */
  structured?: StructuredPromptFields
  /** Extra reference images with per-ref descriptions. See `ExtraRef`. */
  extraRefs?: readonly ExtraRef[]
  /** Kling 3.0 Director's multi-shot switch, shots and elements, which it
   *  writes on this node as on image-to-video (`kling3-director-modal.tsx`).
   *  Same shape as ImageToVideoData's. */
  multiShot?: boolean
  shots?: Array<{ prompt: string; duration: number }>
  elements?: Array<{ name: string; description: string; type: "image" | "video"; urls: string[] }>
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

/**
 * `Omit` for a node data type. The built-in `Omit<T, K>` maps over `keyof T`,
 * which is just `string` when T has an index signature (`[key: string]: unknown`,
 * as every node data type does), so it keeps the index signature and DROPS every
 * named field. This one maps over T's own keys (a homomorphic mapped type), so the
 * index signature and every named field but K survive with their types and `?`.
 */
export type OmitKnown<T, K extends PropertyKey> = { [P in keyof T as P extends K ? never : P]: T[P] }

/** Generate Video node data — superset of ImageToVideoData ∪ TextToVideoData.
 *  Normalized via load-time migration (generate-video-handle-migration.ts) to
 *  drop kling3Mode/Sound, seedance2InputMode, and connectedRefImageOrder.
 *
 *  The intersection `ImageToVideoData & TextToVideoData` narrows `provider`
 *  to the overlap of both provider unions (which is too restrictive) and
 *  collides on required-vs-optional fields. We instead omit the conflicting
 *  fields from each side (OmitKnown, so every other named field keeps its
 *  type) and re-declare them with the unified, looser shape.
 */
export type GenerateVideoNodeData =
  & OmitKnown<ImageToVideoData, "provider" | "aspectRatio" | "connectedRefImageOrder">
  & OmitKnown<TextToVideoData, "provider" | "aspectRatio" | "prompt" | "negativePrompt" | "connectedRefImageOrder">
  & {
    provider: VideoGenProvider
    /** Unified aspect ratio — superset of i2v and t2v values. */
    aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "4:5" | "5:4" | "2:3" | "3:2" | "21:9" | "9:21" | "UHD" | "DCI" | "adaptive" | "Auto" | "auto"
    /** Kling 4.0: keep the reference videos' own sound instead of generating
     *  new sound (KIE `keep_original_sound`). Ignored without a reference video
     *  and by every other model. */
    keepOriginalSound?: boolean
    /** Kling 4.0 (both ids): `"hdr"` renders HDR (HEVC 10-bit, BT.2020, HLG) at
     *  1080p or 4K, priced as an add-on on the output seconds. The downloaded
     *  clip keeps HDR; editing nodes produce SDR. Unset = SDR. Ignored by every
     *  other model. */
    dynamicRange?: "sdr" | "hdr"
    /** Kling 4.0: play the first Audio Refs clip as the result's soundtrack
     *  (sent as a reference video with its sound kept); further clips stay
     *  voice samples. Unset = on; `false` makes every clip a voice sample. */
    audioSoundtrack?: boolean
    /** Loosened from required (text-to-video) to optional, matching i2v. */
    prompt?: string
    /** Loosened from required (text-to-video) to optional, matching i2v. */
    negativePrompt?: string
    /** Reorder field for the imageReferences typed handle.
     *  Replaces the legacy `connectedRefImageOrder` field (migrated on load). */
    referenceImageOrder?: readonly string[]
  }
  & PromptAffixFields

/** Content-policy rewrite disclosure entry (Task A4, 2026-08-03). Mirrors the
 *  plugin repo's `ContentPolicyRewriteEntry` shape byte-for-byte
 *  (in the plugin repo) — duplicated
 *  here rather than imported (no cross-repo type sharing), same as the two
 *  independently-maintained rewrite system prompts. */
export type ContentPolicyRewriteEntry = { segment: number; original: string; rewritten: string }

/**
 * Generate Video Pro node data — Seedance-2-family-only multi-segment stitch
 * variant of Generate Video. Above a single segment's 15s cap, the backend
 * splits the requested duration into multiple KIE Seedance-2 clips and
 * stitches them into one output (see
 * `backend/src/ee/billing/generate-video-pro-credits.ts` for the pricing
 * closed-form and `payload-builder.ts`'s `"generate-video-pro"` case for the
 * dispatch shape). Trimmed handle set vs. GenerateVideoNodeData — no end
 * frame / video refs / audio refs / negative prompt / pickers cluster (see
 * `generate-video-pro-handles.ts`).
 */
export interface GenerateVideoProNodeData extends PromptAffixFields {
  [key: string]: unknown
  label: string
  /** One of `GVP_SUPPORTED_PROVIDERS` (@nodaro/shared) — DERIVED from catalog
   *  capability, so it cannot be a literal union here. Typed to the unified
   *  video-provider union; runtime membership is enforced by the config
   *  panel's fail-safe snap and the plugin route's validation. (Was pinned to
   *  `"seedance-2" | "seedance-2-fast"`, already stale — it never gained
   *  `minimax-h3` after that SKU shipped on 2026-08-02.) */
  provider: VideoGenProvider
  prompt?: string
  /** Total seconds, 4..cap (cap comes from the node-registry descriptor). */
  duration: number
  aspectRatio?: string
  resolution?: string
  generateAudio?: boolean
  /** No background music (0.44.0): keep voices + SFX but suppress the score; the user layers music in later. Only meaningful when generateAudio is on. */
  noBackgroundMusic?: boolean
  /** Panel-typed negative — composed with the wired `negative` handle via
   *  composeNegative (generate-video parity) and appended to every segment
   *  prompt as an "Avoid:" suffix (Seedance 2 has no native negative). */
  negativePrompt?: string
  selectedStartFrameNodeId?: string | null
  referenceImageOrder?: string[]
  fieldMappings?: FieldMappings
  /** Planner LLM override (shared-registry model id). Omitted → engine default. */
  plannerModel?: string
  /** PLAN-ONLY mode: run the planner and return the full per-segment
   *  configuration (expanded prompts, provider-prompt previews) WITHOUT
   *  generating any video — cheap plan iteration (reserved at the plan fee). */
  planOnly?: boolean
  /** Continuation-tail length per join (seconds, 2-5; default 2). Longer =
   *  more boundary-motion context for slow camera moves / tempo, at a small
   *  per-join surcharge (billed at the ref rate). */
  contextTailSec?: number
  /** Render method: "extend" (default; video-chain continuation tails) or "keyframes" (per-scene generated start/end anchor frames — scenes re-render independently; music is added post-render). */
  renderMethod?: "extend" | "keyframes"
  /** Keyframes anchor mode: "auto" (default; the engine decides), "start-end" (pre-generated start and closing stills), "start-only" (start stills chained from each previous render's real last frame — never pins a closing guess), or "reference" (no frame conditioning; identity references and the prompt carry the shot). Keyframes only — ignored under "extend". */
  // Spelled out inline rather than aliased to @nodaro/shared's GvpAnchorChoice:
  // `gen:skills` copies these declarations verbatim into the node skill docs an
  // agent reads to build a workflow, and a bare type name would tell it nothing
  // about what it may send (every sibling enum here lists its values too).
  // Kept honest by the panel, which indexes a Record keyed by GvpAnchorChoice
  // with this union — a value that drifts out of the shared list stops compiling.
  anchorMode?: "auto" | "start-end" | "start-only" | "reference"
  /** AUTO-CAST: inject analysis-supplied per-slot reference frames as identity
   *  refs. OPT-IN (default off — v1 is text-only; the stamps become v2's
   *  user-editable cast gallery). */
  autoCastFromAnalysis?: boolean
  /** Planner algorithm: "fidelity" = faithful split (keeps source timing,
   *  rebased per segment); "condense" = compact rewrite (cast sheet +
   *  timestamp-free beats); "anchored" = fidelity split + slot-definitions
   *  header with bare-name references; "hybrid" = condensed pacing +
   *  label-locked identity + image-offloaded sheet (experiment arm);
   *  "auto" (default) picks by shape. */
  plannerMode?: "auto" | "fidelity" | "condense" | "anchored" | "hybrid" | "hybrid-plus" | "hybrid-max"
  /** Rolling last-seen references (experimental): re-anchor entities that
   *  return after absence with their last-seen moment (clip/frame refs). */
  rollingRefs?: boolean
  /** Word-boundary end trim: non-final segments generate +1s and are losslessly
   *  trimmed at the nearest inter-word audio gap (tails never end mid-sung-word). */
  wordCut?: boolean
  /** SHOT TIMESTAMPS (A/B lever): force segment-local time ranges into the
   *  condense/hybrid-family beats (timestamp-free by default). Fidelity/
   *  anchored keep source timestamps natively — no-op there. */
  shotTimestamps?: boolean
  /** Recommended segment length in seconds (4-15) — the planner cuts even
   *  segments near this point instead of packing to the 15s cap. Empty = auto.
   *  Can turn a short request into a multi-segment run (the point: A/B long
   *  vs short segments). */
  /** Natural action packing, or provider-cap packing. */
  segmentMode?: "short" | "long" | "max"
  sourceSegmentDurations?: number[]
  preferredSegmentSec?: number
  /** EXPLICIT per-segment durations (scene-aligned split, 2026-08-03) —
   *  integers 4–15 summing to ceil(duration + 0.3×(n−1)), ≤24 entries; priced
   *  and planned VERBATIM (mutually exclusive with preferredSegmentSec). No
   *  canvas UI — set via SDK/workflow JSON (recast derives it from analysis
   *  scene boundaries server-side). */
  segmentDurations?: number[]
  /** Audio context tail (experimental A/B): ride ~8s of the soundtrack-so-far
   *  as an audio reference on every continuation (guards sound drift). */
  audioTail?: boolean
  /** Overlap anchor (experimental): continuations anchor on the previous
   *  segment's last keyframe, re-enact the overlap, then continue. */
  overlapAnchor?: boolean
  /** Which frame anchors the continuation: last keyframe (re-enact warm-up,
   *  default) or the very last frame (no re-enactment). */
  overlapAnchorMode?: "keyframe" | "last-frame"
  /** Smart-cut mode (experimental A/B, last-frame overlap): "legacy-8x8"
   *  (default), or a pre-roll-aware variant favoring the incoming
   *  (keep-next) or outgoing (keep-prev) clip. */
  smartCutMode?: "legacy-8x8" | "preroll-keep-prev" | "preroll-keep-next"
  /** Use the audio track as an additional matching signal in the pre-roll cut. */
  smartCutAudio?: boolean
  /** Search windows: how many frames on each side of a boundary the engine
   *  considers when placing the cut. Absent = the engine's default
   *  (byte-identical to before these existed); recast pins 24/24. */
  smartCutFramesPrev?: number
  smartCutFramesNext?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  /** planOnly result — the full planned configuration returned by the engine. */
  generatedPlan?: Record<string, unknown>
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  /** PARTIAL-RESULT markers (from the completed job's output_data.pro, written
   *  by execute-node's gvp extractor) — a run that was STOPPED, or a
   *  failure-rescued partial, delivered fewer than its planned segments. Drive
   *  the "Continue from segment" affordance. A full run sets deliveredSegments
   *  === segmentCount and no `stopped`, so it is never flagged continuable. */
  gvpStopped?: boolean
  gvpStoppedAtSegment?: number
  gvpDeliveredSegments?: number
  gvpSegmentCount?: number
  /** Disclosed content-policy rewrite-and-retry per delivered segment (Task
   *  A4, 2026-08-03) — the plugin's finalize.ts surfaces this as a top-level
   *  array on the completed job's result JSON (sibling of `videoUrl`/`pro`,
   *  NOT nested under `pro`) when the provider's output-side IP screen
   *  rejected a segment's composed prompt and one disclosed LLM rewrite
   *  succeeded. Absent when no segment needed a rewrite (the common case).
   *  Threaded through by execute-node's gvpProExtractor (live run) and the
   *  reload/resume readers (reconcile-completed-jobs, run-handlers'
   *  applyRestoredJobCompletion, use-workflow-persistence's
   *  syncNodeResultsFromDB) — every path that reads this job's raw
   *  `output_data`. NOT surfaced through the orchestrator/whole-workflow
   *  `NodeExecutionState.output` projection (applyBackendExecutionState /
   *  applyCompletedExecutionResults / syncNodeStatesToStore) — that shape is
   *  backend-constructed and doesn't carry this field; adding it there would
   *  need a backend change, out of scope here (frontend-only). */
  contentPolicyRewrites?: ContentPolicyRewriteEntry[]
  /** TRANSIENT continue-intent: set by the Continue affordance right before it
   *  fires the node's Run — execute-node's gvp path then dispatches
   *  `continueGenerateVideoPro(fromJobId, fromSegment)` instead of a fresh run
   *  (reusing the full poll/result-landing path) and clears these immediately. */
  gvpContinueFromJobId?: string
  gvpContinueFromSegment?: number
}

/**
 * Edit Video Pro node data — Seedance-2-family span-replace sibling of
 * Generate Video Pro. Given a source video, replaces the [spanStart, spanEnd)
 * window with freshly generated content per `prompt` (the backend splits/
 * stitches internally when the span exceeds a single segment's cap — see
 * `backend/src/ee/billing/edit-video-pro-credits.ts` for the pricing
 * closed-form and `payload-builder.ts`'s `"edit-video-pro"` case for the
 * dispatch shape). Unlike GenerateVideoProNodeData there is NO resolution /
 * aspectRatio field — both are source-derived by design. Trimmed handle set:
 * `video` (the required source to edit) replaces the optional startFrame (see
 * `edit-video-pro-handles.ts`).
 */
export interface EditVideoProNodeData extends PromptAffixFields {
  [key: string]: unknown
  label: string
  provider: string // seedance-2 | seedance-2-fast (the supported pro SKUs)
  /** "edit" is reserved for v2 — never rendered in the v1 UI. */
  mode: "replace"
  prompt: string
  spanStart: number
  spanEnd: number
  generateAudio: boolean
  /** Display cache from the source <video>'s loadedmetadata — UI slider max +
   *  estimate hint ONLY; the server probes for money (never trust this). */
  sourceDurationSec?: number
  referenceImageUrls?: string[]
  fieldMappings?: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

/** Video SFX (Foley/Ambient) — Replicate mmaudio.
 *
 *  Generates synchronized SFX / foley / ambient audio for an input video clip
 *  using zsxkib/mmaudio (single-shot Replicate dispatch — see
 *  `backend/src/providers/replicate/sfx.ts`).
 *
 *  Pricing: a price row per input-clip length (`replicate-mmaudio:8s` …
 *  `:300s`, picked by `videoSfxCreditId` in @nodaro/shared) scaled by
 *  `versions` (1-4). The route's `probeDurationPreHandler` and a workflow
 *  run both ffprobe the resolved video URL up front and reserve that row.
 *  Backend Zod schema is `VideoSfxBody` in `backend/src/routes/video-sfx.ts`.
 *
 *  Input wiring: `videoUrl` is NOT user-typed — it's resolved at execution
 *  time from the connected video edge (mirrors how `lip-sync`/`video-to-video`
 *  resolve their inputs). Empty string when no upstream is wired; the route
 *  rejects on `z.string().url()`.
 *
 *  No upstream `provider` choice — `replicate-mmaudio` is the only model.
 */
export interface VideoSfxNodeData extends PromptAffixFields {
  [key: string]: unknown
  label: string
  /** The engine: `"replicate-mmaudio"` (MMAudio, sound effects) or
   *  `"seed-audio-1-5-v2a"` (Seed Audio 1.5: a soundtrack with speech, one take a run). */
  provider: VideoSfxProvider
  /** Seed Audio 1.5 only: the file it returns (MP3 when unset). Its reference
   *  voices arrive on the `audioReferences` handle. */
  outputFormat?: SeedAudioOutputFormat
  /** Number of distinct SFX takes to generate (1-4). Linear credit multiplier
   *  applied by `creditGuard.computeCredits` in the route. */
  versions: number
  /** Free-form description of the desired SFX. Optional in the route schema
   *  (max 2000 chars) — empty/omitted = pure foley driven by the video. */
  prompt: string
  /** Negative prompt — defaults to "music" (Replicate-side default) to keep
   *  the model from sneaking a soundtrack in. Max 500 chars. */
  negativePrompt: string
  /** Classifier-free guidance strength (1-10, default 4.5). Higher = closer
   *  to prompt; lower = more grounded in the video. */
  cfgStrength: number
  /** Diffusion steps (10-50, default 25). Higher = slower + cleaner. */
  numSteps: number
  /** Optional deterministic seed (int). Omitted = random per generation. */
  seed?: number
  /** Resolved at execution time from the connected video edge — NEVER persisted
   *  on the node; only present transiently in the payload sent to the route. */
  videoUrl?: string
  activeResultIndex?: number
  generatedResults?: GeneratedResult[]
  generatedVideoUrl?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings: FieldMappings
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

/** Video Mask — text-prompted video segmentation (SAM 3).
 *
 *  Tracks the subject described by `prompt` through the connected clip and
 *  outputs a black-and-white MASK VIDEO (white = the subject) on its single
 *  `video` handle — a video producer, so it wires straight into Mask
 *  Composite's `mask-video` handle or Relight & Switch's matte input.
 *
 *  Pricing: a price row per clip length at the 30 fps basis
 *  (`videoMaskCreditId` in @nodaro/shared); the route and a workflow run
 *  measure the real file. Backend Zod schema is `videoMaskBody` in
 *  `backend/src/routes/video-mask.ts`; bounds come from `VIDEO_MASK_LIMITS`.
 */
export interface VideoMaskNodeData extends PromptAffixFields {
  [key: string]: unknown
  label: string
  /** The subject to track ("the dog", "the woman in the red coat"). */
  prompt: string
  /** Detection confidence (VIDEO_MASK_LIMITS.THRESHOLD_MIN–MAX). Lower finds more. */
  threshold: number
  /** Segmentation model — `"sam-3"` is the only one (VIDEO_MASK_PROVIDERS). */
  provider: VideoMaskProvider
  /** Hold the last mask where the subject is lost, for up to
   *  VIDEO_MASK_LIMITS.HOLD_MAX_SEC (default false). Optional: older saved
   *  nodes lack it. */
  holdLastMask?: boolean
  /** Ignore subjects smaller than this % of the frame height (0 = off). Optional:
   *  older saved nodes lack it. */
  minSubjectHeightPct?: number
  /** Ignore subjects larger than this % of the frame height (0 = off). Optional:
   *  older saved nodes lack it. */
  maxSubjectHeightPct?: number
  /** Keep only subjects whose bounding-box centre is inside these margins (% of the frame; null = off).
   *  Optional: older saved nodes lack it. */
  zone?: VideoMaskZone | null
  /** Segment each shot on its own (scene cuts found first; the hold never crosses a cut).
   *  Optional: older saved nodes lack it. */
  perShot?: boolean
  /** Detect the subjects again every this many seconds (0 = off, or
   *  VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN–MAX). Not a cut: the hold carries across.
   *  Optional: older saved nodes lack it. */
  redetectEverySec?: number
  /** Resolved at execution time from the connected video edge. */
  videoUrl?: string
  activeResultIndex?: number
  generatedResults?: GeneratedResult[]
  generatedVideoUrl?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings: FieldMappings
}

export type VideoToVideoData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  /** Includes the Seedance EDIT models, which are NOT `/v1/video-to-video`
   *  route providers — that lane dispatches as a text-to-video job in edit
   *  shape (see SEEDANCE_VIDEO_EDIT_PROVIDERS in @nodaro/shared). Unset reads
   *  as the default model (`videoToVideoProviderOf`, both engines). */
  provider?: VideoToVideoNodeProvider
  duration: number
  negativePrompt?: string
  fieldMappings: FieldMappings
  // Wan / Wan Flash params
  v2vDuration?: "5" | "10"
  /** The node's ONE resolution field, shared by every provider. `480p` is
   *  Seedance-only (the Wan/VideoEdit lanes offer 720p/1080p). */
  v2vResolution?: "480p" | "720p" | "1080p" | "4k"
  /** Seedance Draft (`isSeedanceDraftCapable` models only): render a 480p
   *  draft whose same take Video Upscale → "Seedance 2.5 HD (from draft)"
   *  re-renders at 1080p. Forces `v2vResolution` 480p; ignored by every other model. */
  draft?: boolean
  // Wan Flash only
  audio?: boolean
  multiShots?: boolean
  /** Seedance edit lane: native audio on the generated clip (default on). */
  generateAudio?: boolean
  // Wan 2.7 VideoEdit params
  videoEditDuration?: "0" | "5" | "10"
  audioSetting?: "auto" | "origin"
  promptExtend?: boolean
  // Runway Aleph params
  aspectRatio?: string
  seed?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  // Progress tracking fields
  currentJobId?: string              // ID of the currently running job (for progress polling)
  currentJobProgress?: number        // Progress percentage from backend (0-100)
  connectedImageOrder?: readonly string[]
  /** See GenerateImageData.referenceOrder. Additive over connectedImageOrder. */
  referenceOrder?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  /** Extra reference images with per-ref descriptions. See `ExtraRef`. */
  extraRefs?: readonly ExtraRef[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

export type SwitchXData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  provider: "beeble-switchx"
  /** Beeble alpha mode: auto (AI masks subject) / fill (keep whole scene) /
   *  select (one keyframe mask image, propagated) / custom (per-frame matte video). */
  alphaMode: "auto" | "fill" | "select" | "custom"
  /** The "new look" — strongly recommended (≥1 of prompt/referenceImageUrl required). */
  referenceImageUrl?: string
  /** Alpha mask: keyframe image (select) or matte video (custom). One slot. */
  maskUrl?: string
  /** select-on-video: 0-based reference frame the keyframe describes (default 0). */
  alphaKeyframeIndex?: number
  maxResolution: 720 | 1080
  /** Beeble reproducibility seed (0–4,294,967,295). Omitted = random. */
  seed?: number
  /** Run the node N times on Run (×1–×4), like generate-video. */
  repeatCount?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  connectedImageOrder?: readonly string[]
  /** See GenerateImageData.referenceOrder. */
  referenceOrder?: readonly string[]
  suppressedCanonicalCharacterIds?: readonly string[]
  suppressedCanonicalLocationIds?: readonly string[]
  extraRefs?: readonly ExtraRef[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

export type VideoRetakeData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  provider: "ltx-2.3-pro"
  prompt?: string
  retakeStartTime: number
  retakeDuration: number
  retakeMode: "replace_audio" | "replace_video" | "replace_audio_and_video"
  resolution: "1080p"
  aspectRatio?: "16:9" | "9:16"
  fps?: 24 | 25 | 48 | 50
  generateAudio?: boolean
  repeatCount?: number
  fieldMappings: FieldMappings
  selectedVideoNodeId?: string
  videoDurationSec?: number
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

export type LipSyncData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  provider: LipSyncProvider
  // 1080p only valid for the full seedance-2; seedance-2-fast and other KIE providers cap at 720p.
  resolution: "480p" | "720p" | "1080p" | "1440p" | "4k"
  prompt: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  // Multi-input selection fields
  selectedImageNodeId?: string   // ID of node selected for portrait/face image
  selectedVideoNodeId?: string   // ID of node selected for video input
  selectedAudioNodeId?: string   // ID of node selected for audio track
  // Measured length of the resolved audio (seconds). Drives per-second
  // credit reservation for kling-avatar(-pro); probed client-side via
  // HTMLAudioElement metadata when the audio URL changes.
  audioDurationSec?: number
  // LatentSync params
  guidanceScale?: number
  inferenceSteps?: number
  seed?: number
  // OmniHuman 1.5 — pe_fast_mode (trade quality for speed)
  fastMode?: boolean
  // Wav2Lip and SadTalker params. Both models were retired from Lip Sync
  // (2026-11-12) and a run naming one is refused; a saved node may still carry
  // these, and the build passes them on as before.
  pads?: string
  smooth?: boolean
  fps?: number
  resizeFactor?: number
  enhancer?: "gfpgan" | "RestoreFormer"
  preprocess?: "crop" | "resize" | "full"
  still?: boolean
  poseStyle?: number
  expressionScale?: number
  // HeyGen Lipsync Precision params
  enableDynamicDuration?: boolean
  disableMusicTrack?: boolean
  enableSpeechEnhancement?: boolean
  // Sync Lipsync 2 Pro params
  syncMode?: "loop" | "bounce" | "cut_off" | "silence" | "remap"
  temperature?: number
  activeSpeaker?: boolean
  // Volcengine video-to-video lip sync (AI dubbing) params
  mode?: "lite" | "basic"
  separateVocal?: boolean
  openScenedet?: boolean
  alignAudio?: boolean
  alignAudioReverse?: boolean
  templStartSeconds?: number
  /** See GenerateImageData.referenceOrder. */
  referenceOrder?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

export type SpeechToVideoData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  resolution: "480p" | "580p" | "720p"
  negativePrompt?: string
  seed?: number
  numFrames?: number
  fps?: number
  inferenceSteps?: number
  guidanceScale?: number
  shift?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  /** See GenerateImageData.referenceOrder. */
  referenceOrder?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

// AI Avatar (HeyGen): talking-avatar video from a curated photo-avatar + voice/script or wired audio
export type AiAvatarData = {
  [key: string]: unknown
  label: string
  provider: "heygen"
  // Visual source. "avatar" (default) animates a catalog avatar look via the
  // IV/V engine; "image" animates a raw image (HeyGen `type:"image"` — its own
  // engine, no avatar creation, no IV/V lever).
  avatarSource: "avatar" | "image"
  engine: "avatar-v" | "avatar-iv"
  avatarId: string
  imageUrl?: string                // source image for image-source mode (URL or upload)
  avatarGroupId?: string
  avatarName?: string
  avatarPreviewUrl?: string        // preview_image_url from /v3/avatars/looks (image only — no video URL on looks)
  avatarSupportsV?: boolean        // whether the picked avatar supports Avatar V (drives the engine-mismatch warning); undefined when the catalog lacks engine metadata
  speechMode: "text" | "audio"
  script?: string                  // text mode — DISTINCT verbatim field, NOT `prompt`; ≤5000 chars
  voiceId?: string
  voiceName?: string
  voiceSpeed?: number              // 0.5–1.5, default 1.0
  // ── Voice tuning (text mode only) ──────────────────────────────────────────
  pitch?: number                   // -50..50 voice pitch adjustment
  volume?: number                  // 0..1 voice volume
  locale?: string                  // locale string for locale-aware voices
  // TTS engine override. Stored with an `engine_type` discriminator + camelCase
  // value fields; api.ts maps these to the backend's snake_case body shape.
  ttsEngine?:
    | {
        engine_type: "elevenlabs"
        model?: "eleven_multilingual_v2" | "eleven_turbo_v2_5" | "eleven_flash_v2_5" | "eleven_v3"
        stability?: number
        similarityBoost?: number
        style?: number
        useSpeakerBoost?: boolean
      }
    | {
        engine_type: "fish"
        model?: "s1" | "s2-pro"
        stability?: number
        similarity?: number
      }
    | { engine_type: "starfish" }
  audioUrl?: string                // audio mode (wired upstream audio)
  resolution: "720p" | "1080p" | "4k"
  aspectRatio: "16:9" | "9:16"
  // ── Video tuning ───────────────────────────────────────────────────────────
  background?: {
    type: "color" | "image"
    value?: string                 // hex colour when type="color"
    url?: string                   // image URL when type="image"
  }
  removeBackground?: boolean
  motionPrompt?: string            // engine=avatar-iv only
  expressiveness?: "high" | "medium" | "low" // engine=avatar-iv only
  fit?: "cover" | "contain"
  outputFormat?: "mp4" | "webm"
  caption?: boolean
  captionStyle?: "default"         // burn-in caption style (set when caption on)
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  // Non-fatal notice from the last completed run (e.g. audio trimmed to 600s).
  // Distinct from errorMessage — the result is valid; this is just a heads-up.
  warningMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

// Cinematic Avatar: HeyGen `type:"cinematic_avatar"` — a GENERATIVE clip driven by
// a prompt + 1–3 avatar look ids (NO script/voice/audio/engine). Unlike ai-avatar's
// verbatim `script`, `prompt` is a true generative prompt, so it MAY use the
// prompt-wizard + FieldMappings.
export type CinematicAvatarData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  provider: "heygen"
  prompt: string                   // generative prompt, 1–10000 chars
  avatarLooks: string[]            // 1–3 avatar look ids (multi-select from the shared catalog picker)
  avatarLookNames?: string[]       // display names aligned to avatarLooks
  duration?: number                // 4–15 seconds
  autoDuration?: boolean           // default false — let HeyGen pick the duration
  aspectRatio: "16:9" | "9:16" | "1:1"
  resolution: "720p" | "1080p"
  enhancePrompt?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

// Motion Transfer: Apply motion from video to image character
// KIE.ai models: kling-2.6/motion-control, kling-3.0/motion-control
export type MotionTransferData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string // Optional, max 2500 chars
  negativePrompt?: string // Optional — sent natively to Kling 2.6/3.0 motion-control; Wan Animate ignores it
  characterOrientation: "image" | "video" // image = max 10s, video = max 30s
  resolution: "720p" | "1080p" | "480p" | "580p"
  provider?: "kling" | "kling-3.0" | "wan-animate-move" | "wan-animate-replace"
  backgroundSource?: "input_video" | "input_image"
  videoDuration?: number // Detected from connected video (seconds), used for per-second pricing
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  /** See GenerateImageData.referenceOrder. */
  referenceOrder?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

// Video Upscale: Upscale video resolution using Topaz, VEO, the Seedance 2.5 HD
// finalize or Nodaro Video Upscale
export type VideoUpscaleData = {
  [key: string]: unknown
  label: string
  provider: VideoUpscaleProvider
  /** The output resolution, from the provider's own set: Topaz 720p / 1080p / 4k
   *  (the frame's SHORT side, default 1080p); Nodaro Video Upscale 1080p / 2k /
   *  4k (an output box, default 1080p; a value it does not take is read as its
   *  default, `normalizeVideoUpscaleResolution`); Seedance 2.5 HD 1080p / 4k
   *  (the size its draft is finished at, default 1080p; any value but 4k runs
   *  at 1080p, `seedanceDraftFinalizeResolutionOf`). */
  targetResolution?: VideoUpscaleResolution
  /** Nodaro Video Upscale only: "transparent" (keeps the original colours and
   *  look; 720p / 1080p / 2k / 4k) or "sharp" (adds crisp detail; 1080p / 2k /
   *  4k). Absent = transparent (`nodaroVideoUpscaleModeOf`); cleared on any
   *  other provider. */
  mode?: "transparent" | "sharp"
  /** Topaz: the output frame rate, 15–60; absent = the source's own rate. */
  targetFps?: number
  /** Legacy Topaz lever (1×/2×/4× of the source). The run reads it only when
   *  `targetResolution` is absent; a new node never writes it. */
  upscaleFactor?: "1" | "2" | "4"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  kieTaskId?: string              // KIE task ID from upstream VEO node (for VEO upscale providers) — the task it works on
  outputKieTaskId?: string        // Its own run's output task, recorded apart from the task it works on
}

// Video Depth: video → depth video (fal Video Depth Anything / Replicate Depth Anything)
export type VideoDepthData = {
  [key: string]: unknown
  label: string
  provider: VideoDepthProvider
  modelSize: VideoDepthModelSize
  colormap?: VideoDepthColormap
  resolution?: VideoDepthResolution
  sideBySide?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  // url-bound length of the wired clip, read from its own metadata, so the
  // quote is the clip's bucket instead of the :300s ceiling — same shape and
  // trust rule as video-analysis's `probedVideo`.
  probedVideo?: ProbedVideoInfo
}

// Extend Video: Continue a VEO or Runway video with a new prompt
export type ExtendVideoData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  provider: ExtendVideoProvider
  prompt: string
  negativePrompt?: string
  seeds?: number                   // VEO only
  quality?: "720p" | "1080p"      // Runway only
  extendMode?: "start" | "end"    // LTX 2.3 Pro only — default "end"
  duration?: number                // Seconds to add — LTX 1-20; Seedance 2.5 4-30, Seedance 2.0 4-15, Kling 4 3-30, Gemini Omni Flash 1.2 3-10, PixVerse V6 1-15, Grok 6 or 10 (their catalog `durations`)
  resolution?: "360p" | "480p" | "540p" | "720p" | "1080p" | "4k" // Catalog extend providers only (Seedance: 480p / 720p / 1080p; Kling 4: 720p / 1080p; PixVerse V6: 360p / 540p / 720p / 1080p; Gemini Omni Flash 1.2: 360p / 720p / 1080p / 4k) — default 720p. Never Grok's: it extends at its source's resolution
  generateAudio?: boolean          // Seedance and PixVerse V6 only — default true (Kling 4's sound is always on)
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  kieTaskId?: string              // KIE task ID from upstream video node (veo/runway/grok) — the task it works on
  outputKieTaskId?: string        // Its own run's output task (a VEO / Runway extension's), what a VEO / Runway extend after it continues
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

export type FaceSwapData = {
  [key: string]: unknown
  label: string
  provider: FaceSwapProvider
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  /** See GenerateImageData.referenceOrder. */
  referenceOrder?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds. */
  suppressedCanonicalCharacterIds?: readonly string[]
  /** See GenerateImageData.suppressedCanonicalCharacterIds — location equivalent. */
  suppressedCanonicalLocationIds?: readonly string[]
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

// Generate Mask: text-prompted segmentation (Grounded SAM via Replicate).
// Produces a binary mask PNG isolating the subject described by `prompt`,
// while passing through the original image so a downstream Mask Painter /
// inpainting node can consume the image + mask pair together.
export type GenerateMaskData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  threshold?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedMaskUrl?: string
  generatedImageUrl?: string
  generatedResults?: Array<{ imageUrl: string; maskUrl: string }>
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

// Paint Mask: hand-painted mask as a first-class canvas value. A source node —
// it never executes; the painted `maskUrl` IS its output (mirrors upload-image's
// "output from data" model). `sourceImageUrl` records which image the mask was
// painted over (the design-time substrate), for provenance and re-editing only.
export type PaintMaskData = {
  [key: string]: unknown
  label: string
  maskUrl?: string
  sourceImageUrl?: string
  /** Epoch ms of the last painter save — drives the node's "edited Nm ago". */
  maskUpdatedAt?: number
  /** Painter defaults applied when the editor opens (Settings panel). */
  defaultBrushSize?: number
  defaultBrushHardness?: number
  fieldMappings: FieldMappings
}

export type QACheckData = {
  [key: string]: unknown
  label: string
  provider: QaCheckProvider
  checkType: "content" | "quality" | "consistency" | "safety"
  threshold: number
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fieldMappings: FieldMappings
  currentJobId?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  score?: number
  approved?: boolean
  reason?: string
}

export type ImageCriticData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  mode: ImageCriticMode
  threshold: number
  prompt?: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fieldMappings: FieldMappings
  // runtime
  currentJobId?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  score?: number
  approved?: boolean
  feedback?: string
  details?: {
    perMode?: Partial<Record<Exclude<ImageCriticMode, "all">, { score: number; feedback: string }>>
    issues?: Array<{ category: string; severity: "blocking" | "warning" | "info"; description: string }>
  }
}

export type GenerateMusicData = PromptAffixFields & {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  prompt: string
  provider: MusicProvider
  duration: number
  genre: string
  mood: string
  instrumental: boolean
  lyrics: string
  referenceAudioUrl: string
  referenceYouTubeUrl: string
  referenceSource: "none" | "upload" | "youtube"
  modelVersion: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
}

export type TextToAudioData = PromptAffixFields & {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  prompt: string
  provider: TextToAudioProvider
  duration: number
  loop?: boolean
  promptInfluence?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
}

export type SunoPersonaModel = "voice_persona" | "style_persona"

export type SunoVoiceLanguage =
  | "en" | "zh" | "es" | "fr" | "pt" | "de" | "ja" | "ko" | "hi" | "ru"

export type SunoVoiceSkillLevel =
  | "beginner" | "intermediate" | "advanced" | "professional"

export type SunoVoiceStatus =
  | "idle"           // never configured
  | "validating"     // POST /validate → polling /validate-info
  | "wait_validating"// validation phrase ready, awaiting user recording
  | "generating"     // POST /generate → polling /record-info
  | "success"        // voiceId stored
  | "fail"

/**
 * Parameter/source node — emits a custom Suno voice persona at workflow runtime
 * once the user has completed the modal-driven 2-stage setup flow.
 *
 * Output payload: { voiceId, voiceName, style, personaModel: "voice_persona" }
 *
 * No execution at runtime; the heavy work happens once during setup, similar to
 * how character LoRA training works (CLAUDE.md).
 */
export type SunoVoiceData = {
  [key: string]: unknown
  label: string
  // Source clip the user trimmed for the validation step.
  sourceAudioUrl?: string
  sourceVocalStartS?: number
  sourceVocalEndS?: number
  language?: SunoVoiceLanguage
  // Output of the validate stage (the phrase the user must read aloud).
  validateTaskId?: string
  validateInfo?: string
  // Recording of the user reading the phrase.
  verifyAudioUrl?: string
  // Voice metadata the user configured.
  voiceName?: string
  description?: string
  style?: string
  singerSkillLevel?: SunoVoiceSkillLevel
  // Output of the generate stage — the canonical KIE voice persona id.
  voiceId?: string
  // Pipeline state for the modal.
  status?: SunoVoiceStatus
  errorMessage?: string
  // Internal job tracking for the credit lifecycle.
  generateJobId?: string
  generateKieTaskId?: string
}

export type SunoGenerateData = PromptAffixFields & {
  midiUrl?: string
  maxMode?: boolean
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  prompt: string
  model: SunoModel
  lyrics?: string
  style?: string
  title?: string
  negativeStyle?: string
  vocalGender?: "male" | "female"
  styleWeight?: number
  weirdnessConstraint?: number
  audioWeight?: number
  customMode?: boolean
  advancedOpen?: boolean
  instrumental?: boolean
  /** Song length in seconds (10-360). KIE honors it only in custom mode on the
   *  V6 and V6.1 families — see sunoModelHonoursDuration(). */
  duration?: number
  personaId?: string
  personaModel?: SunoPersonaModel
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
}

export type SunoCoverData = PromptAffixFields & {
  maxMode?: boolean
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  prompt: string
  model: SunoModel
  uploadUrl?: string
  lyrics?: string
  style?: string
  title?: string
  negativeStyle?: string
  vocalGender?: "male" | "female"
  customMode?: boolean
  instrumental?: boolean
  personaId?: string
  personaModel?: SunoPersonaModel
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
}

export type SunoExtendData = PromptAffixFields & {
  maxMode?: boolean
  [key: string]: unknown
  label: string
  audioId: string
  defaultParamFlag: boolean
  prompt: string
  model: SunoModel
  style?: string
  title?: string
  continueAt?: number
  negativeStyle?: string
  vocalGender?: "male" | "female"
  styleWeight?: number
  weirdnessConstraint?: number
  audioWeight?: number
  instrumental?: boolean
  personaId?: string
  personaModel?: SunoPersonaModel
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings?: FieldMappings
}

export type SunoLyricsData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  prompt: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedText?: string
  generatedTitle?: string
  /** Its editor run's lyrics, each with a title; a server run's text take (run-handlers.ts) has none. */
  generatedResults?: Array<{ text: string; title: string; jobId?: string } | GeneratedTextResult>
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings?: FieldMappings
}

export type SunoSeparateData = {
  [key: string]: unknown
  label: string
  type: SunoSeparateType
  /** The instrument "one instrument" mode (`split_stem_advanced`) isolates. */
  stemName?: SunoStemName
  /** "If Suno refuses, use Demucs": a refused vocals / stems run runs on Demucs instead of failing. */
  fallbackToDemucs?: boolean
  taskId: string
  audioId: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  stems?: Record<string, string>
  /** How the last run ran: on Suno, or on Demucs after Suno refused (and why). */
  engineUsed?: "suno" | "demucs"
  sunoRefused?: boolean
  fallbackReason?: "catalog" | "too_large"
  /** The last Suno run's separation task: with a stem's id, what Suno Convert to WAV takes a stem by. */
  sunoTaskId?: string
  /** Each stem's or take's own Suno id, by its result field (`vocalUrl` → id). Absent on a Demucs run. */
  sunoStemIds?: Partial<Record<SunoSeparateResultField, string>>
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings?: FieldMappings
} & Partial<Record<SunoSeparateResultField, string>>

export type AudioSeparationData = {
  [key: string]: unknown
  label: string
  /** The engine: Demucs (absent: the default) or Seed Audio 1.5 (`seed-audio-1-5-separation`). */
  provider?: AudioSeparationProvider
  /** Demucs only. */
  mode: "vocal_instrumental" | "stems"
  /** Demucs only. */
  quality: "auto" | "fast" | "best"
  /** Seed Audio 1.5 only: the tracks wanted; empty splits dialogue, sound effects and music. */
  prompt?: string
  /** Seed Audio 1.5 only: MP3 (the default) or WAV. */
  outputFormat?: SeedAudioOutputFormat
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  vocalUrl?: string
  instrumentalUrl?: string
  drumsUrl?: string
  bassUrl?: string
  otherUrl?: string
  guitarUrl?: string
  pianoUrl?: string
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings?: FieldMappings
}

export type SunoMusicVideoData = {
  [key: string]: unknown
  label: string
  taskId: string
  audioId: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
  fieldMappings?: FieldMappings
}

export type SunoMashupData = {
  maxMode?: boolean
  [key: string]: unknown
  label: string
  model: SunoModel
  /** What the mashup sings: both songs' own words (default), one song's only, no singing, or the node's own lyrics. Absent on a node from before the choice: read as "songs". */
  vocals?: SunoMashupVocals
  /** Lines each song sings before the other where its words have no sections of their own (2, 4 or 8; absent: 4). Read only when vocals is "songs". */
  linesPerTurn?: SunoMashupLinesPerTurn
  /** The words to sing when vocals is "lyrics" (typed, or a text wired to the Lyrics input). */
  lyrics?: string
  style: string
  title: string
  vocalGender: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type SunoReplaceSectionData = PromptAffixFields & {
  maxMode?: boolean
  /** Set at creation only. Preserve the provider default on existing nodes. */
  model?: "V6" | "V6_1"
  [key: string]: unknown
  label: string
  /** Manual Suno task ID (auto-filled from a connected Suno node when wired) */
  taskId?: string
  /** Manual Suno audio/track ID (auto-filled from a connected Suno node when wired) */
  audioId?: string
  infillStartS: number
  infillEndS: number
  prompt: string
  tags: string
  title: string
  /** Complete post-edit lyrics of the whole song (KIE lists this as required). */
  fullLyrics?: string
  /** Styles to exclude from the replacement segment */
  negativeTags?: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type SunoStyleBoostData = PromptAffixFields & {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  content: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedText?: string
  /** A server run's text takes (run-handlers.ts) beside the editor run's empty media take (execute-node.ts). */
  generatedResults?: Array<GeneratedResult | GeneratedTextResult>
  activeResultIndex?: number
}

export type SunoAddInstrumentalData = {
  maxMode?: boolean
  [key: string]: unknown
  label: string
  model: SunoAddTrackModel
  /** A direct link to the song's audio file — used when no audio is wired in (Suno track ids, when set, go beside it). */
  uploadUrl?: string
  /** The style of the new layer; empty takes the original song's style (only for a Suno song made here). */
  style?: string
  /** The new song's title; empty keeps the original song's title when it has one. */
  title?: string
  /** Styles the new layer avoids. */
  negativeTags?: string
  /** The voice to sing (Add Vocals) or the singer the backing suits; unset lets Suno decide. */
  vocalGender?: "male" | "female"
  /** 0–1; unset lets Suno decide. */
  styleWeight?: number
  /** 0–1; unset lets Suno decide. */
  weirdnessConstraint?: number
  /** 0–1; unset lets Suno decide. */
  audioWeight?: number
  /** Manual Suno task ID (auto-filled from a connected Suno node when wired) */
  taskId?: string
  /** Manual Suno audio/track ID (auto-filled from a connected Suno node when wired) */
  audioId?: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type SunoAddVocalsData = {
  maxMode?: boolean
  [key: string]: unknown
  label: string
  model: SunoAddTrackModel
  /** The lyrics to sing, or the direction for the voice (a wired prompt wins). */
  prompt?: string
  /** A direct link to the song's audio file — used when no audio is wired in (Suno track ids, when set, go beside it). */
  uploadUrl?: string
  /** The style of the new layer; empty takes the original song's style (only for a Suno song made here). */
  style?: string
  /** The new song's title; empty keeps the original song's title when it has one. */
  title?: string
  /** Styles the new layer avoids. */
  negativeTags?: string
  /** The voice to sing (Add Vocals) or the singer the backing suits; unset lets Suno decide. */
  vocalGender?: "male" | "female"
  /** 0–1; unset lets Suno decide. */
  styleWeight?: number
  /** 0–1; unset lets Suno decide. */
  weirdnessConstraint?: number
  /** 0–1; unset lets Suno decide. */
  audioWeight?: number
  /** Manual Suno task ID (auto-filled from a connected Suno node when wired) */
  taskId?: string
  /** Manual Suno audio/track ID (auto-filled from a connected Suno node when wired) */
  audioId?: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type SunoConvertWavData = {
  [key: string]: unknown
  label: string
  /** Manual Suno task ID (auto-filled from a connected Suno node when wired) */
  taskId?: string
  /** Manual Suno audio/track ID (auto-filled from a connected Suno node when wired) */
  audioId?: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type SunoUploadExtendData = PromptAffixFields & {
  maxMode?: boolean
  [key: string]: unknown
  label: string
  prompt: string
  model: SunoModel
  style: string
  title: string
  negativeStyle: string
  vocalGender: string
  continueAt: number
  defaultParamFlag: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type AudioIsolationData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type TranscribeData = {
  [key: string]: unknown
  label: string
  provider: TranscribeProvider
  language: string
  diarize?: boolean
  tagAudioEvents?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedText?: string
  /** Per-result normalized `Transcript` — the `json` output handle, stored
   *  alongside each result's `text` so switching the active result carries its
   *  own transcript (parity with the text path). */
  generatedResults?: Array<{ text: string; language: string; jobId: string; timestamp: string; transcript?: Transcript }>
  /** The active result's `Transcript` — the `json` output handle's bare field,
   *  kept in sync with `activeResultIndex` exactly like `generatedText`. Named
   *  `generatedJson` (not a bespoke field) so the json consumers that read a
   *  producer's `data.generatedJson` directly (Extract Field / JSON Process)
   *  resolve it, matching every other json producer. */
  generatedJson?: Transcript
  activeResultIndex?: number
  /** Set true by graph-aware request builders when the `json` handle is wired,
   *  so the two whisper providers emit word timings for the transcript. */
  wordTimestamps?: boolean
  /** Translate the speech into this language instead of transcribing it
   *  (Nemotron 3.5 Transcribe only; never with word timings). Unset = transcribe. */
  targetLanguage?: TranscribeTargetLanguage
}

// Compile-time pin: Add Captions' spelled-out engine union is exactly CAPTION_TRANSCRIBE_LANES.
type _AddCaptionsLanesMatch = [AddCaptionsData["transcribeProvider"] & string] extends [CaptionTranscribeLane]
  ? [CaptionTranscribeLane] extends [AddCaptionsData["transcribeProvider"] & string] ? true : never
  : never
const _ADD_CAPTIONS_LANES_MATCH: _AddCaptionsLanesMatch = true
void _ADD_CAPTIONS_LANES_MATCH

export interface DialogueLine {
  readonly id: string
  readonly text: string
  readonly voice: string
  readonly voiceLabel?: string
  /** Gemini 3.8 (`TtsCapabilities.direction.styleMaxChars`): how THIS line is spoken, in words. Never spoken, never billed. */
  readonly styleDirection?: string
}

/**
 * One speaker's direction on a dialogue model that takes it per speaker (Gemini 3.1 / 2.5:
 * `direction.styles` / `paces` / `accents` / `audioProfileMaxChars`), keyed by the speaker's voice.
 */
export interface DialogueSpeakerDirection {
  readonly voice: string
  readonly styleDirection?: string
  readonly pace?: string
  readonly accent?: string
  readonly audioProfile?: string
  /**
   * This speaker spoken in a person's own voice, cloned for this request (Gemini 3.8 Flash, decided
   * 2026-11-13); `voice` is then the label the speaker's lines use (`dialogueReplicaVoices`).
   * Both links empty: the clone is set up and its recordings are not in yet.
   */
  readonly replica?: TtsReplica
  /** The person's consent for this clone's recordings (`TextToSpeechData.replicaConsent`). */
  readonly replicaConsent?: ReplicaConsentRecord
}

/**
 * A person's consent to a one-off clone of the voice in two recordings, as the server issued it to them
 * (decided 2026-11-13): their user id and the server's signature over that id and the two links.
 */
export interface ReplicaConsentRecord {
  readonly userId: string
  readonly signature: string
}

export type TextToDialogueData = {
  [key: string]: unknown
  label: string
  dialogue: DialogueLine[]
  /** The dialogue model (`DIALOGUE_PROVIDERS`), or `"seed-audio-1-5"` (Seed Audio 1.5: one prompt for the whole
   *  scene, its voices on Audio Refs or a scene image on Scene Image — no script). Absent on nodes saved before it
   *  existed — they run as v3 dialogue. */
  provider?: DialogueProvider | typeof SEED_AUDIO_DIALOGUE_ID
  /** Seed Audio 1.5 only: the scene, every spoken line in double quotes (a wired Prompt wins). */
  scenePrompt?: string
  /** Seed Audio 1.5 only: the file it returns (MP3 when unset). */
  seedOutputFormat?: SeedAudioOutputFormat
  stability: number
  /** Similarity, 0–1. Sent only to a model whose sheet lists the `similarity` lever (v4 dialogue). */
  similarityBoost?: number
  languageCode: string
  /** Deterministic sampling (0..4294967295); unset = random. */
  seed?: number
  /** ElevenLabs text normalization: "auto" (default) | "on" | "off". */
  applyTextNormalization?: "auto" | "on" | "off"
  /** Gemini 3.1 / 2.5: each speaker's style, pace, accent and audio profile, keyed by voice (decided 2026-11-12). */
  speakers?: DialogueSpeakerDirection[]
  /** Gemini 3.8, two speakers: let the model add filler words between them (`TtsCapabilities.fillerWords`). */
  fillerWords?: boolean
  /** The file the dialogue is delivered as, where the model offers a choice (`dialogueOutputFormats`; decided 2026-11-13). None = MP3 128 kbps. */
  outputFormat?: TtsOutputFormat
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  /** Each result's Transcript (the `json` output handle) rides WITH its audio, so switching the active result switches both. Absent on a model without timings. */
  generatedResults?: Array<GeneratedResult & { readonly transcript?: Transcript }>
  /** The ACTIVE result's Transcript — the bare field every json consumer reads (Extract Field / JSON Process), kept in sync with `activeResultIndex` like `generatedAudioUrl`. */
  generatedJson?: Transcript
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export interface AlignmentWord {
  readonly word: string
  readonly start: number
  readonly end: number
}

export type VoiceChangerData = {
  [key: string]: unknown
  label: string
  voiceId: string
  voiceLabel: string
  voiceType: "premade" | "custom" | "library"
  /** ElevenLabs speech-to-speech model. Optional: when unset the backend falls
   *  back to eleven_multilingual_sts_v2 — ElevenLabs recommends it even for
   *  English audio, and it's required for non-English sources. */
  model?: VoiceChangerModel
  stability: number
  similarityBoost: number
  /** Style exaggeration (0–1). Default 0; >0 amplifies the source's delivery
   *  but adds latency and can reduce stability. */
  style?: number
  /** Speaker boost — amplifies similarity to the target voice (more compute,
   *  slight latency). Default true. */
  useSpeakerBoost?: boolean
  /** Deterministic STS seed (0–4294967295). Omitted = random each run. */
  seed?: number
  removeBackgroundNoise: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  /** Set when the node ran in video mode (a video input was wired): the
   *  revoiced video. Its presence selects the video display + the video
   *  output handle. The revoiced audio sidecar still lands in generatedAudioUrl. */
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type VoiceChangerProData = {
  [key: string]: unknown
  label: string
  /** Ordered target voices; voice i recasts the i-th speaker (first-appearance order).
   *  Per-voice ElevenLabs voice-settings are optional; when omitted the backend
   *  applies its defaults (stability 0.5, similarity 0.75, style 0, speakerBoost
   *  true, volume 100%). A `null` entry means "keep this speaker's original
   *  voice" (cloud-plugins orderedVoices keep-slot contract) — requires a
   *  platform running cloud-plugins with keep-slot support. */
  orderedVoices: Array<{
    voiceId: string
    voiceLabel: string
    voiceType: "premade" | "custom" | "library"
    /** Which lane converts this speaker: "sts" (default — speech-to-speech
     *  recast) | "v3" (Re-speak: the performance is regenerated from the
     *  transcript with eleven_v3; stability 0/0.5/1 only;
     *  similarityBoost/style/useSpeakerBoost are ignored) | "v4" (Re-speak
     *  with eleven_v4: any stability 0–1, similarityBoost honoured,
     *  style/useSpeakerBoost ignored; each line is generated with its
     *  neighbouring lines as context). */
    engine?: "sts" | "v3" | "v4"
    stability?: number
    similarityBoost?: number
    style?: number
    useSpeakerBoost?: boolean
    /** How this voice's output level is set. "match" (default) keeps the
     *  source speaker's loudness, "normalize" levels it to a target, "manual"
     *  applies the `volume` percentage below. */
    volumeMode?: "match" | "normalize" | "manual"
    /** Output volume as a percentage (100 = unchanged). Only applied when
     *  volumeMode === "manual". */
    volume?: number
    /** Per-voice generation seed for reproducible recasts. Integer in
     *  [0, 4294967295]. Omitted ⇒ random (the backend default). */
    seed?: number
  } | null>
  model?: VoiceChangerModel
  preserveBackground: boolean
  /** How the preserved background music's level is set when mixed back under the
   *  recast voices. "match" (default) keeps the source music at its original
   *  loudness, "normalize" levels it to a target, "manual" applies the
   *  `musicVolume` percentage below. Only meaningful when `preserveBackground`
   *  is on. */
  musicVolumeMode?: "match" | "normalize" | "manual"
  /** Background-music volume as a percentage (100 = unchanged). Only applied
   *  when `musicVolumeMode === "manual"`. */
  musicVolume?: number
  /** Source-separation quality. "fast" (default) preserves more of the voice;
   *  "best" does finer vocal isolation at the cost of speed. */
  separationQuality?: "fast" | "best"
  removeBackgroundNoise: boolean
  /** Optional node-level audio effect applied to the COMBINED recast voices
   *  (after recasting, before any preserved background music is mixed back).
   *  Mirrors the Audio FX node's preset/param model. Undefined ⇒ no effect. */
  voiceFx?: {
    preset: AudioFxPreset
    /** Reverb wet/dry mix (0–100). Only for reverb presets. */
    wetDryMix?: number
    /** Echo/custom delay in ms (20–2000). */
    delayMs?: number
    /** Echo/custom decay (0–1). */
    decay?: number
  }
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type DubbingData = {
  [key: string]: unknown
  label: string
  /** The engine: ElevenLabs (unset, the default) or `"seed-audio-1-5-dubbing"`
   *  (Seed Audio 1.5: a wired video, Chinese or English speech, 30 target
   *  languages, its own language codes in `targetLanguage`). */
  provider?: DubbingProvider
  /** Seed Audio 1.5 only: the file its dubbed speech is made as (MP3 when unset). */
  outputFormat?: SeedAudioOutputFormat
  targetLanguage: string
  sourceLanguage?: string
  /** Expected speakers 1-20; 0 or unset = auto-detect (the API default). */
  numSpeakers?: number
  /** Use a similar native Voice Library voice instead of CLONING the original
   *  speaker — the clone (default) keeps the source accent in the target
   *  language, which often reads as a strange voice/accent. */
  disableVoiceCloning?: boolean
  /** Drop background audio — cleaner dubs for speech-only sources. */
  dropBackgroundAudio?: boolean
  /** Public link (YouTube/TikTok/direct) dubbed by ElevenLabs directly — set
   *  in the panel; overrides any wired audio/video input. */
  sourceUrl?: string
  /** Dub only this window of the source (seconds). */
  startTime?: number
  endTime?: number
  /** Keep the source resolution on video dubs (slower render). */
  highestResolution?: boolean
  useProfanityFilter?: boolean
  /** Experimental: steer dubbed voices toward an accent. */
  targetAccent?: string
  /** ElevenLabs' own watermark on video dubs. */
  watermark?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  /** Video mode (video in / video sourceUrl): the dubbed VIDEO. */
  generatedVideoUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type VoiceRemixData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  text: string
  voiceDescription: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type VoiceDesignData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  text: string
  voiceDescription: string
  model?: VoiceDesignModel
  loudness?: number
  guidanceScale?: number
  seed?: number
  quality?: number
  shouldEnhance?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  /** The last run's PREVIEW id at the speech provider. Not a voice: no speech or voice changer node accepts it. */
  generatedVoiceId?: string
  /**
   * The voice each result was saved as, by the result's job id (written by
   * Save voice). The `voiceId` output hands on the saved voice of the result
   * the node shows, and nothing for a result that was not saved.
   */
  savedVoices?: Record<string, { voiceId: string; name: string }>
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type ForcedAlignmentData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  transcript: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  alignmentResults?: AlignmentWord[]
  currentJobId?: string
  currentJobProgress?: number
}

export type ImageToTextData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  detailLevel: "brief" | "detailed" | "structured"
  customPrompt: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedText?: string
  generatedResults?: Array<{ text: string; jobId: string; timestamp: string }>
  activeResultIndex?: number
}

export type DescribeToPickerData = {
  [key: string]: unknown
  label: string
  /** Vision model id (DESCRIBE_TO_PICKER_MODELS). Unset = the analyzer's
   *  default, `LLM_FEATURE_DEFAULTS["describe-to-picker"]` (Gemini 3.8 Flash
   *  since 2026-10-20) — never stored, so a later default move reaches every
   *  node. */
  llmModel?: string
  /** Unset = the effort the run uses: `defaultReasoningEffort` — `high` on
   *  Claude Opus 5.5 (its recipe, decided 2026-10-09), the model's Auto on any
   *  other, the default included. */
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  /** Optional extra guidance appended to the analyzer system prompt. */
  instructions?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  /** Latest emitted multi-section picker JSON `{ person:{…}, styling:{…} }`
   *  (consumed by the wired picker nodes; each reads its own section). */
  generatedPickerJson?: Record<string, unknown>
  /** The run that produced `generatedPickerJson` (its job id). A new id is an
   *  upstream change for every wired picker, even when a picker's own section
   *  came back the same — so each run re-syncs every auto-sync picker. */
  generatedPickerRunId?: string
  /** Latest catalog-gap feedback from the analyzer (display only). */
  generatedGaps?: PickerGaps
}

// --- Processing Node Data ---

export type CombineVideosData = {
  currentJobProgress?: number
  /** Set when the last run passed the input through unchanged — nothing to do, nothing charged. */
  passThroughWarning?: PassThroughWarning
  [key: string]: unknown
  label: string
  /** Any id from `COMBINE_TRANSITIONS` (`@nodaro/shared`). The catalog
   *  is the single source of truth; backend Zod validates against it,
   *  the picker only renders catalog ids. */
  transition: string
  transitionDuration: number
  audioMode: "keep" | "crossfade" | "remove"
  /** Any id from `AUDIO_CROSSFADE_CURVES` (`@nodaro/shared`). Only consulted
   *  when audioMode==="crossfade". Optional — backend defaults to "linear". */
  audioCrossfadeCurve?: string
  /** Audio-only crossfade length in seconds — never affects the video
   *  stream (video is stream-copied at cuts; xfade length stays
   *  transitionDuration). Optional — backend falls back to
   *  transitionDuration for pre-split workflows. */
  audioCrossfadeDuration?: number
  /** Smart cut: PSNR-match the last `smartCutFramesPrev` frames of each clip
   *  against the first `smartCutFramesNext` of the next and cut at the
   *  closest pair (drops the duplicated frame). Replaces the fixed trims
   *  when enabled. */
  smartCutEnabled?: boolean
  /** Cut-point algorithm. `best-pair` is the default; the
   *  preroll variants differ in which side of an overlap survives —
   *  keep-next favors the incoming clip, keep-prev the outgoing one.
   *  Windows and the fixed-trims fallback are shared by every mode. */
  smartCutMode?: "best-pair" | "preroll-keep-prev" | "preroll-keep-next"
  smartCutFramesPrev?: number
  smartCutFramesNext?: number
  trimStartFrames?: number
  trimEndFrames?: number
  clipOrder?: string[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

/** apply-edl — render an EDL into ONE media file (video OR audio) plus, when a
 *  transcript is wired, the transcript remapped through the cut on the `json`
 *  output. The EDL resolves from the required `edl` (json) input; `sources`
 *  positionally overrides `EdlSource.url`. The FIRST node with both a dynamic
 *  media output handle (`media`) and a fixed `json` output handle. */
export type ApplyEdlData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** Which medium to render. Decides the `media` output handle's type. */
  output?: "video" | "audio"
  /** proxy = 720p review render; final = full-quality delivery. */
  quality?: "proxy" | "final"
  /** Default crossfade (ms) on boundaries with no explicit transition;
   *  per-boundary clamped to the ffmpeg-xfade limit. 0 = hard cuts. */
  crossfadeMs?: number
  /** Optional inline EDL (durable node config, used when nothing is wired to
   *  the `edl` handle). */
  edl?: unknown
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedAudioUrl?: string
  /** The remapped Transcript emitted on the `json` handle (stringified for
   *  generic consumers by the extractors). */
  generatedJson?: unknown
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

/** speaker-view (Track C, C3.2) — an EDL rendered with its speakers framed.
 *  Nodaro-EXCLUSIVE (the cloud plugin's renderer, relayed from a self-host).
 *  Reads an edit (`edl`, Edit Plan's or Camera Switch's) and the diarized
 *  `transcript`; emits the video and, on `json`, the EDL as it drew it (the
 *  turns split, the layouts written) — an EDL, NOT a Transcript. The
 *  settings follow the applicability matrix (SV2); `normalizeSpeakerViewData`
 *  (@nodaro/render-rules) snaps a value the aspect or speaker count rules out.
 *  Priced per minute of output in two tiers by how many speakers it shows at
 *  once (C4, decided 2026-10-10). */
export type SpeakerViewData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** proxy = a 720p Preview, private, reviewed before a final is paid for. */
  quality?: "proxy" | "final"
  /** The aspect drawn; unset follows the edit's own, else 16:9. */
  targetAspect?: "16:9" | "9:16" | "1:1" | "4:5"
  /** `auto` follows Camera Switch's layout hints, else Single. */
  layout?: "auto" | "single" | "side-by-side" | "stacked" | "grid" | "pip"
  /** The switch at each speaker change: cut, pan, zoom or `xfade:<id>`. */
  switchType?: string
  switchDurationMs?: number
  /** A `+`-joined set of scale / border / dim, or `none`. */
  emphasisStyle?: string
  emphasisDurationMs?: number
  /** The border emphasis's colour, `#RRGGBB`. */
  accentColor?: string
  /** D20 framing: one crop per (source, speaker), as fractions of the frame. */
  speakerRegions?: Array<{ source: string; speaker: string; region: { x: number; y: number; w: number; h: number } }>
  /** Opt-in (decided 2026-10-13): with no `speakerRegions` drawn, the 2–6
   *  speakers sharing the edit's one camera get the default thirds the region
   *  editor starts from (`speakerViewAutoRegions`, @nodaro/render-rules). On
   *  a clip pack every clip gets the same boxes, dealt over the episode
   *  transcript's speakers who talk at least 10 s or 5% of the episode, first
   *  heard first (decided 2026-10-14, 2026-10-18). Drawn regions always win. */
  autoRegions?: boolean
  /** Speaker Layout sets it: with `autoRegions`, speakers under the talk-time
   *  floor (10 s or 5% of the talk) get no box of their own on one edit too
   *  (decided 2026-10-18). Never sent to the renderer. */
  autoRegionsTalkFloor?: boolean
  /** The `speakerRegions` rows the region editor saved as untouched default
   *  thirds (their `speakerRegionKey`s). Default thirds frame but never label
   *  a face track (P3-4 rung 2); every other row counts as drawn. App-only:
   *  never sent to the renderer. */
  defaultRegionKeys?: string[]
  /** P3.9: how tracked slots move — `glide` follows the face, `static` is one
   *  tracked region per segment (P3-10). Read only while face tracks are wired;
   *  set to `glide` once when tracks are first wired, never over a choice. */
  motion?: "static" | "glide"
  /** With a Video wired (decided 2026-10-12, R2): refuse the run, before
   *  anything is charged, when a few sampled frames of the clip show no face.
   *  Unset or false renders a faceless clip (a note says the centre is used).
   *  A clip the check could not look at is never refused. A template sets it;
   *  there is no control for it on the node. */
  requireFaces?: boolean
  /** Optional inline edit / transcript, used when nothing is wired. */
  edl?: unknown
  transcript?: unknown
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  /** The EDL as it drew it, emitted on the `json` handle. */
  generatedJson?: unknown
  /** The wired transcript remapped through the EDL as it drew it, emitted on
   *  the `transcript` handle (decided 2026-10-08); absent when none was wired. */
  generatedTranscript?: unknown
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type ImageCollageData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** "smart" = justified rows (aspect-aware); "grid" = uniform cells. */
  layout: "smart" | "grid"
  resolution: "2K" | "4K"
  /** One of COMPOSITION_RATIOS: "1:1" | "16:9" | "9:16" | "4:5". */
  aspectRatio: string
  /** Gap between cells + outer margin, px on the output canvas. */
  gap: number
  backgroundColor: string
  /** Per-input size hints keyed by SOURCE NODE ID: 0 = auto ("don't care"),
   *  1 = big, 2 = medium, 3 = small. Relative hints for the smart layout's
   *  row packing (grid stays uniform). Converted to the wire's index-aligned
   *  `imageSizes` at run time (frontend execute-node.ts + backend
   *  payload-builder.ts) via imageUrlsWithSourceIds; entries for nodes no
   *  longer connected are simply ignored. */
  imageSizeBySource?: Record<string, number>
  /** Stamp a 1-based sequence number (final input order) at each image's top-right — storyboard mode. Absent = off. */
  numbered?: boolean
  /** Per-input caption keyed by SOURCE NODE ID, shown after the number (or alone). A List source's label applies to every image it contributes. Converted to the wire's index-aligned `imageLabels` at run time (execute-node.ts + backend payload-builder.ts). */
  imageLabelBySource?: Record<string, string>
  /** Corner the number/label badges sit in. Absent = "top-left" (storyboard convention). */
  badgePosition?: "top-left" | "top-right"
  /** User-configured input ordering as SOURCE NODE IDs (parallel order field
   *  for the `in` handle — see getParallelOrderField). Applied at run time on
   *  top of edge order by execute-node.ts + payload-builder.ts: each listed
   *  source's images move as a contiguous block (a List keeps its internal
   *  order); unlisted sources append in edge order. Cleared automatically
   *  when the handle popover reorders edges (edge order becomes
   *  authoritative), and ids are stripped on edge delete. */
  imageOrder?: string[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

/** One overlay layer of the Image Overlay node. Every position/size is a
 *  PERCENTAGE of the base image (x/width of its width, y/height of its
 *  height) so the same node works on a 1K preview and a 4K render — the
 *  base's pixel size is decided upstream. Mirrored by the route's Zod
 *  (backend/src/routes/image-overlay.ts). */
// One vocabulary, defined in @nodaro/shared and re-exported here so canvas
// code keeps importing it from "@/types/nodes" like the other node types.
export { OVERLAY_ANCHORS }
export type { OverlayAnchor }

export type OverlayLayerConfig = {
  /** What the layer is. Absent = "image" (a wired picture). Generated kinds
   *  (text / qr / shape) need no wire — their style rides in the node data. */
  kind?: OverlayLayerKind
  text?: OverlayTextStyle
  qr?: OverlayQrStyle
  shape?: OverlayShapeStyle
  /** Finishing for image layers (circle mask, feather, stroke, glow). */
  effects?: OverlayImageEffects
  anchor: OverlayAnchor
  /** Offset from the anchor in % of the base WIDTH (−100..100). On a right
   *  anchor a NEGATIVE x moves the layer inward (the watermark case). */
  x: number
  /** Offset from the anchor in % of the base HEIGHT (−100..100). */
  y: number
  /** Layer width in % of the base width (1..100); height follows the layer's
   *  own aspect ratio unless `height` is set. */
  width: number
  /** Optional explicit height in % of the base height (1..100). */
  height?: number
  /** 0..1 */
  opacity: number
  /** Degrees, −180..180, around the layer's own centre. */
  rotation: number
  blend: "over" | "multiply" | "screen"
  /** How the source is resized into width×height when BOTH are set. */
  fit: "contain" | "cover" | "stretch"
  /** Drop shadow, px on the base image. */
  shadow?: { blur: number; offsetX: number; offsetY: number; color: string; opacity: number }
  /** Corner radius in px applied to the layer before compositing. */
  roundedCorners?: number
  /** Render order — higher draws on top; absent = handle order (layer 1 lowest). */
  zIndex?: number
}

/** The overlay target handles, index-aligned with `layers[]`. */
export const OVERLAY_HANDLE_IDS = ["overlay", "overlay2", "overlay3", "overlay4", "overlay5", "overlay6", "overlay7", "overlay8", "overlay9", "overlay10", "overlay11", "overlay12"] as const
export const OVERLAY_MAX_LAYERS = OVERLAY_HANDLE_IDS.length
/** Handles a fresh node shows before the user adds more. */
export const DEFAULT_OVERLAY_LAYER_COUNT = 4

/** How many layer handles the node shows: the configured count, grown to cover
 *  every wired or configured layer, capped at the contract maximum. */
export function visibleOverlayLayerCount(layerCount: unknown, configured: number, wired: number): number {
  const asked = typeof layerCount === "number" && Number.isFinite(layerCount) ? Math.round(layerCount) : DEFAULT_OVERLAY_LAYER_COUNT
  return Math.min(OVERLAY_MAX_LAYERS, Math.max(1, asked, configured, wired))
}

export const DEFAULT_OVERLAY_LAYER: OverlayLayerConfig = {
  anchor: "center", x: 0, y: 0, width: 25, opacity: 1, rotation: 0, blend: "over", fit: "contain",
}

/** Placement presets for the FIRST layer — a starting point, not a mode. */
export const OVERLAY_PRESETS: ReadonlyArray<{ id: string; label: string; layer: Partial<OverlayLayerConfig> }> = [
  { id: "watermark-corner", label: "Watermark (bottom-right)", layer: { anchor: "bottom-right", x: -4, y: -6, width: 10, opacity: 0.85 } },
  { id: "logo-top-left", label: "Logo (top-left)", layer: { anchor: "top-left", x: 4, y: 6, width: 14, opacity: 1 } },
  { id: "centered", label: "Centered", layer: { anchor: "center", x: 0, y: 0, width: 40, opacity: 1 } },
  { id: "full-bleed", label: "Full bleed", layer: { anchor: "center", x: 0, y: 0, width: 100, height: 100, fit: "cover", opacity: 1 } },
]

export type ImageOverlayData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** Index-aligned with the overlay handles: layers[0] ↔ "overlay", [1] ↔
   *  "overlay2", … A connected handle with no matching entry runs with
   *  DEFAULT_OVERLAY_LAYER. */
  layers: OverlayLayerConfig[]
  /** Layer handles shown on the node (1..OVERLAY_MAX_LAYERS); grown automatically to cover wired layers. */
  layerCount?: number
  /** Optional output canvas (output size ≠ base size); the base is placed
   *  into it with `baseFit`. Absent = output keeps the base's pixel size. */
  canvas?: { width: number; height: number; backgroundColor: string }
  baseFit?: "contain" | "cover"
  /** The platform preset the canvas was set from (OVERLAY_PLATFORMS id) — draws its safe area in the preview. */
  platform?: string
  /** Extra platform renders of the same composite (OVERLAY_PLATFORMS ids). */
  variants?: string[]
  /** The last run's extra renders, from the job's output_data.variants. */
  overlayVariants?: Array<{ id: string; label: string; url: string; width: number; height: number }>
  /** What the `mask` output carries: the layers' silhouette, a ring around it (an AI finish may repaint it), the outside, or nothing. */
  maskMode?: "none" | "layers" | "around" | "outside"
  /** Ring width for "around", px on the base. */
  maskSpread?: number
  /** The last run's mask PNG (white = may change). */
  generatedMaskUrl?: string
  /** png (default, keeps alpha) | jpg | webp */
  outputFormat: "png" | "jpg" | "webp"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

/**
 * What the browser learned about a WIRED video (`useUpstreamVideoProbe`),
 * cached on the node and trusted only while `url` still matches the resolved
 * upstream url. `durationSec` is present only for a finite, positive length;
 * `width` / `height` are the display size (`videoWidth` / `videoHeight`), kept
 * whenever the read yields them; `error` marks a probe that produced no usable
 * length — a load error, a timeout, OR metadata that reports no finite length
 * (streamed MP4s, MediaRecorder WebM report Infinity) — so every settled probe
 * is distinguishable from "not probed yet" (`!error && durationSec === undefined`).
 */
export type ProbedVideoInfo = {
  url: string
  durationSec?: number
  width?: number
  height?: number
  error?: true
}

/** Video Overlay: timed image layers over a video. `layers[]` is index-aligned
 *  with the layer handles (layers[0] ↔ "overlay", [1] ↔ "overlay2", …; 12
 *  handles, 20 layers — 13 and up exist only in data, via `imageUrl`). A stored
 *  layer may be partial or `null` (an untouched slot, a JSON write): every
 *  reader expands it with `expandVideoOverlayLayer` (@nodaro/shared), and a
 *  wired slot with no settings runs as DEFAULT_VIDEO_OVERLAY_LAYER. */
export type VideoOverlayData = {
  currentJobProgress?: number
  /** Set when the last run passed the input through unchanged — nothing to do, nothing charged. */
  passThroughWarning?: PassThroughWarning
  [key: string]: unknown
  label: string
  layers: Array<VideoOverlayLayerInput | null>
  /** Layer handles shown on the node (1..12); grown automatically to cover wired or configured layers. */
  layerCount?: number
  /** Render onto this canvas instead of the base's own display size. */
  outputAspect?: VideoOverlayOutputAspect
  /** With outputAspect: how the base fills it (default cover). */
  baseFit?: VideoOverlayFit
  /** With outputAspect + contain: the padding colour, #RRGGBB (default #000000). */
  backgroundColor?: string
  /** With outputAspect: where the base sits, in a layer's box vocabulary (overrides baseFit). Stored as written; the validator refuses a partial box. */
  baseBox?: VideoOverlayBoxInput | null
  /** A named layout that writes the boxes (`expandVideoOverlayLayout`); absent, null or "" = Custom. */
  layout?: VideoOverlayLayoutId | "" | null
  probedVideo?: ProbedVideoInfo
  /** The composition the last run's result was rendered from — stamped by the canvas Run and by every backend (DAG) run; the result entry carries the same key ("Result (old)" when it differs). */
  resultCompositionKey?: string
  /** The last run's output_data.warnings. */
  warnings?: VideoOverlayWarning[]
  /** The last run's output canvas and duration. */
  width?: number
  height?: number
  durationSec?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

export type AssembleNarratedVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  voiceVolume: number
  clipAudioVolume: number
  maxSlowdown: number
  trimStartFrames: number
  trimEndFrames: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

export interface MergeAudioTrack {
  readonly id: string
  readonly sourceNodeId: string
  readonly sourceNodeLabel: string
  readonly sourceType: "audio" | "video"
  readonly role: "dialogue" | "background" | "effect" | "narration"
  readonly volume: number
  readonly startTime: number
}

export type MergeVideoAudioData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  // Main video's embedded audio
  keepOriginalAudio?: boolean
  originalAudioVolume?: number
  originalAudioRole?: "background" | "effect" | "narration"
  // Per-track settings keyed by source node ID
  trackSettings?: Record<string, { role: string; volume?: number; startTime?: number }>
  // Legacy fields (backward compat)
  audioType: "voiceover" | "background" | "both"
  voiceoverVolume: number
  backgroundVolume: number
  audioOffsets?: Record<string, number>
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

/**
 * Replace Audio (Nodaro Cloud): a video's sound replaced by new music — the
 * speech kept and ducked under it (`keep-speech`), or all of it replaced
 * (`replace-all`). The run is served by a private plugin at
 * `POST /v1/replace-audio`; the node only collects its inputs and levers
 * (`@nodaro/render-rules` replace-audio.ts names them and builds the body).
 */
export type ReplaceAudioNodeData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** The video, when none is wired into `in`. */
  videoUrl?: string
  /** The new music, when none is wired into `music` (music source `input`). */
  musicUrl?: string
  /** Where the music comes from: the music wired in (or `musicUrl`), or a track made from `musicPrompt`. */
  musicSource: "input" | "prompt"
  /** What the track made from a prompt sounds like (music source `prompt`), up to 1000 characters. */
  musicPrompt: string
  /** `keep-speech`: the speech stays and the music is ducked under it. `replace-all`: the music replaces all the sound. */
  mode: "keep-speech" | "replace-all"
  /** The music's level, 0–200 percent. */
  musicVolume: number
  /** The speech's level, 0–200 percent (keep-speech). */
  speechVolume: number
  /** How far the music dips while someone speaks, 0–100 percent (keep-speech). */
  duckAmount: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

export type AddCaptionsData = {
  currentJobProgress?: number
  /** Set when the last run passed the input through unchanged — nothing to do, nothing charged. */
  passThroughWarning?: PassThroughWarning
  [key: string]: unknown
  label: string
  style: CaptionStyle
  position: "bottom" | "top" | "center"
  fontSize: number
  color: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  // NEW
  autoTranscribe?: boolean
  // Add Captions' own lanes — exactly `CaptionTranscribeLane` (@nodaro/shared), spelled
  // out so its generated skill names them. Nemotron 3.5 Transcribe is priced by the
  // video's started minutes on top of the render, as one charge.
  transcribeProvider?: "whisper" | "incredibly-fast-whisper" | "elevenlabs-stt" | "nemotron-3-5-transcribe"
  // A Transcript wired into the `transcript` json handle is the caption source
  // (from transcribe or apply-edl's remapped json). wordLevel picks word-level
  // captions (one per word — karaoke/word-highlight) vs grouped lines; only
  // meaningful with a kinetic style + a wired transcript.
  wordLevel?: boolean
  // Caption look levers. The STYLING levers (look/fontFamily/fontWeight/
  // strokeColor/strokeWidth/uppercase/positionY) apply to EVERY style — the
  // static `subtitle` now routes to the Remotion renderer when it carries any of
  // them. `look` selects a preset (outline/clean); for a kinetic style an unset
  // look resolves to the default preset at render, while a bare `subtitle` with
  // no look stays plain (explicit levers only). The explicit levers (kept in
  // [key: string]: unknown) override individual fields of the resolved look.
  look?: CaptionLookId
  fontWeight?: number
  fontFamily?: SupportedFontName
  strokeColor?: string
  strokeWidth?: number
  // Kinetic-only: subtitle has no per-word spoken cursor to colour and no motion
  // to switch off (both members of KINETIC_ONLY_CAPTION_LEVER_KEYS).
  highlightColor?: string
  // Per-word MOTION switch (default true). false freezes the geometric animation
  // on the kinetic styles (word-highlight hop, karaoke sweep, tiktok/word-pop/
  // bouncy springs) while keeping line grouping + the spoken-word highlight
  // colour. Inert on the static `subtitle` style.
  animate?: boolean
  uppercase?: boolean
  positionY?: number
  // Caps the words a caption LINE (or tiktok-words page) may hold, on top of
  // the frame-width budget / sentence ends / pauses that already close a line.
  // A STYLING lever like the ones above — a `subtitle` carrying it routes to
  // Remotion. Unset = fit the frame width; inert on word-pop (always one word).
  maxWordsPerLine?: number
}

export type ResizeVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  targetAspect: "1:1" | "16:9" | "9:16" | "4:5"
  method: "crop" | "pad" | "stretch"
  padColor: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type SocialMediaFormatData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  platform: string
  contentType: string
  specKey: string
  method: "crop" | "pad" | "stretch"
  padColor: string
  formattedText: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type SocialPlatformType = "instagram" | "tiktok" | "youtube" | "linkedin" | "x" | "facebook" | "telegram"

export interface SocialConnection {
  id: string
  platform: string
  platform_user_id: string
  platform_username: string | null
  platform_avatar_url: string | null
  display_name: string | null
  /**
   * Set by the publish worker when a token can't self-heal (providers whose
   * `capabilities.refresh === "reconnect"` — Meta page/business tokens). Drives
   * the "Reconnect" chip; optional so pre-existing fixtures stay valid.
   */
  reconnect_needed?: boolean
  /**
   * Publish here when a node names no account. At most one per platform.
   * Optional: absent until the column is promoted, and absent means "not it".
   */
  is_default?: boolean
  /** The owner's usual hours, in their own local time. Absent until the calendar's columns exist. */
  posting_hours?: ReadonlyArray<{ readonly days: readonly number[]; readonly time: string }> | null
}

export type SocialPostData = {
  [key: string]: unknown
  label: string
  platform: SocialPlatformType
  action: string
  connectionId?: string
  caption: string
  title?: string
  description?: string
  tags?: string[]
  privacy?: string
  tiktok?: { privacy?: "public" | "friends" | "followers" | "private"; allowComment?: boolean; allowDuet?: boolean; allowStitch?: boolean; discloseContent?: boolean; yourBrand?: boolean; brandedContent?: boolean; aiGenerated?: boolean } // TikTok only
  aiGenerated?: boolean  // YouTube, X, Instagram, Facebook reels; on unless false
  paidPromotion?: boolean // YouTube and X: disclosed only when true
  madeForKids?: boolean  // YouTube only
  categoryId?: string    // YouTube only
  youtubeThumbnailUrl?: string // YouTube only, not a Short. Its own name: `thumbnailUrl` is a run result, cleared with one
  collaborators?: string[] // Instagram only: usernames invited to share the post
  replySettings?: "everyone" | "following" | "mentionedUsers" | "verified" | "subscribers" // X only: who can reply
  linkUrl?: string       // LinkedIn only, a text post: the page it shows a card of
  firstComment?: string  // X and LinkedIn: sent under the post once it is out
  firstCommentDelayMinutes?: number // counted from the moment the post went out
  chatId?: string        // Telegram only
  parseMode?: string     // Telegram only
  movedAccountId?: string   // the account a move put on the Calendar step
  movedToCalendar?: boolean  // its post goes through the flow's Calendar step; this one publishes nothing
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  platformPostId?: string
  platformPostUrl?: string
  platformPostWarning?: string
  currentJobId?: string
  generatedResults?: readonly GeneratedResult[]
}

export type TrimAudioData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  audioFormat: "mp3" | "wav" | "aac"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

// Extract Audio: video in → audio (MP3) out. No config params.
export type ExtractAudioData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type SplitMediaData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** How the parts are cut: "duration" (the default) — parts of at most chunkDuration seconds; "shots" — one part per shot of the video, at its measured cuts (a video only; chunkDuration, minPartDuration and audioFormat are not used). */
  mode?: "duration" | "shots"
  /** The longest a part may be, in seconds: every part is at most this long. */
  chunkDuration: number
  /** The shortest a part may be, in seconds (default 4, never above chunkDuration). */
  minPartDuration?: number
  audioFormat?: "mp3" | "wav" | "aac"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrls?: string[]
  generatedAudioUrls?: string[]
  /** Shots mode: each part's shot (seconds on the picture), in part order. */
  generatedShots?: ReadonlyArray<{ index: number; startSec: number; endSec: number; durationSec: number }>
  selectedAudioChunks?: number[]
  selectedVideoChunks?: number[]
  outputChunkIndex?: number
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

export type MixAudioData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  trackCount: number
  trackVolumes: Record<string, number>
  trackOrder?: string[]
  /** Node id of the track the others duck under (sidechain compression) — unset = a plain mix. */
  duckUnder?: string
  /** 0–100: how hard the other tracks dip under `duckUnder`. Unset = the server default. */
  duckAmount?: number
  /** Where the mix ends: with the longest track (default) or when the voice —
   *  the `duckUnder` track — ends: a bed that stops with the episode. Needs a duck track. */
  endAt?: "longest" | "voice"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type CombineAudioData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  segmentOrder?: string[]
  segmentSettings?: Record<string, { startTime?: number; endTime?: number; volume?: number }>
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
}

/** Pitch & Tempo (ffmpeg rubberband). Audio in → audio out; video in → video
 *  out with the picture copied (tempo fixed at 1× for video). Priced per
 *  started input minute (`pitch-tempo:<N>m`). */
export type PitchTempoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** −12 … +12 semitones (12 = one octave up). */
  semitones: number
  /** 0.5 … 2 speed factor, pitch kept. Ignored on a video input. */
  tempo: number
  /** Keep the voice's natural timbre while shifting pitch. */
  preserveFormants: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedVideoUrl?: string
  lastInputType?: "audio" | "video"
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type AdjustVolumeData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  volume: number
  normalize: boolean
  fadeIn: number
  fadeOut: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedVideoUrl?: string
  lastInputType?: "audio" | "video"
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type AudioFxData = {
  [key: string]: unknown
  label: string
  preset: AudioFxPreset
  mix?: number
  delayMs?: number
  decay?: number
  eqLow?: number
  eqHigh?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedAudioUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobProgress?: number
}

export type TrimVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** Trim mode:
   *   - "time" (default): absolute startTime + endTime in seconds
   *   - "seconds": trim N seconds from start AND/OR end (mirror of "frames")
   *   - "keep-first-seconds": keep only the first N seconds (probes duration)
   *   - "keep-last-seconds": keep only the last N seconds (probes duration)
   *   - "frames": trim N frames from start and/or end (worker probes fps)
   *   - "smart-loop-cut": worker picks trailing frame closest to frame 0 (PSNR)
   */
  trimMode?: "time" | "seconds" | "keep-first-seconds" | "keep-last-seconds" | "frames" | "smart-loop-cut"
  /** Lossless keyframe snap: start moves BACK to the nearest keyframe and the
   *  cut is stream-copied (no re-encode, no quality loss, fast). */
  losslessKeyframe?: boolean
  startTime: number
  endTime: number
  /** Frame-based trim from start. Used when trimMode === "frames". */
  trimStartFrames?: number
  /** Frame-based trim from end. Used when trimMode === "frames". */
  trimEndFrames?: number
  /** Seconds-mirror of trim*Frames. Used when trimMode === "seconds". */
  trimStartSeconds?: number
  trimEndSeconds?: number
  /** Keep only N seconds. Used when trimMode === "keep-first-seconds" or
   *  "keep-last-seconds". */
  keepFirstSeconds?: number
  keepLastSeconds?: number
  /** Smart-loop-cut lookback window — how many trailing frames to evaluate
   *  as candidate end-frames. Default 16, max 64. */
  smartLoopCutLookback?: number
  outputSilentVideo?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type ExtractFrameData = {
  [key: string]: unknown
  label: string
  /** Pick mode:
   *   - "first" / "last" — bookend frames
   *   - "timestamp" — frame at `timestamp` seconds
   *   - "keyframe" — nearest keyframe at/after `timestamp` (cheap; defaults to 0 = first keyframe)
   *   - "frame-index" — Nth frame from start (`frameIndex`)
   *   - "frame-from-end" — Nth frame from end (`framesFromEnd`; 0 = last)
   */
  mode: "first" | "last" | "timestamp" | "frame-index" | "frame-from-end" | "keyframe"
  timestamp: number
  /** Used when mode === "frame-index". */
  frameIndex?: number
  /** Used when mode === "frame-from-end". 0 = last, 1 = second-to-last, etc. */
  framesFromEnd?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedImageUrl?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  currentJobProgress?: number
}

export type VideoComposerData = {
  [key: string]: unknown
  label: string
  compositionPrompt: string
  sceneGraph?: Record<string, unknown>
  fps: number
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5"
  durationSeconds: number
  backgroundColor: string
  assetOrder?: string[]
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
}

export type AfterEffectsData = {
  [key: string]: unknown
  label: string
  effectPrompt: string
  effectPlan?: Record<string, unknown>
  inputVideoUrl?: string
  width?: number
  height?: number
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fps: number
  durationSeconds: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
}

export type LottieOverlayData = {
  [key: string]: unknown
  label: string
  overlayPrompt: string
  overlayPlan?: Record<string, unknown>
  inputVideoUrl?: string
  width?: number
  height?: number
  lottieAssets?: Array<{ id: string; url: string; name: string; durationSeconds?: number }>
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fps: number
  durationSeconds: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
}

export type ThreeDTitleData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  titlePrompt: string
  titlePlan?: Record<string, unknown>
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5"
  backgroundColor: string
  backgroundMediaUrl?: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fps: number
  durationSeconds: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
}

/**
 * One image/video reference attached to a 3D-scene node.
 *
 * This IS the shared wire type — the alias exists only so the node-data types
 * read in the canvas's own vocabulary. Re-declaring the shape locally (which
 * this used to do) is exactly the drift the Provider-Enum-Sync rule is about:
 * a field added to the wire contract would have compiled fine here and been
 * dropped on the way out. `import type` erases, so nothing is pulled into the
 * editor bundle.
 */
export type Scene3DNodeReference = Scene3DReference

/**
 * The AUTHORING CONTEXT a revision was produced under.
 *
 * A plan on its own answers "what does the scene look like" but not "what did I
 * ask for to get it" — and the spec requires restoring a revision to restore
 * the inputs that made it, so the next run continues from that state instead of
 * whatever the panel happens to hold. Everything here is small and bounded (the
 * base is a revision ID, never a second copy of a plan) because the whole stack
 * is persisted inside the workflow row.
 */
export type Scene3DRevisionContext = {
  inputAssets?: import("@nodaro/shared/scene3d").Scene3DInputAsset[]
  /** The RAW prompt field (`scenePrompt` / `editPrompt`), before affixes. */
  prompt?: string
  engine?: "basic" | "blender-cloud" | "blender-local"
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  advancedMode?: boolean
  temperature?: number
  maxTokens?: number
  /** The reference set the run actually sent. */
  references?: Scene3DNodeReference[]
  referenceRoles?: Record<string, string>
  referenceObjectIds?: Record<string, string>
  /** The revision this one was authored FROM (also on the plan as `parentRevisionId`). */
  baseRevisionId?: string
  lockedObjectIds?: string[]
  selectedObjectIds?: string[]
}

/**
 * One stored scene revision. Revisions are IMMUTABLE: an edit never mutates a
 * stored plan, it appends a new entry whose `scenePlan.parentRevisionId` points
 * at the one it was derived from. Newest last.
 */
export type Scene3DRevisionEntry = {
  revisionId: string
  /**
   * The job that produced this revision.
   *
   * Recorded because a revision id on its own is not an authorization: 3D
   * Render Pro's `{kind:'scene'}` source names both, and the platform
   * correlates them. Optional: revisions saved before this existed have none,
   * and a source built from one is refused with a sentence the user can act on
   * rather than the canvas inventing a correlation.
   */
  jobId?: string
  scenePlan: Record<string, unknown>
  /** Where this revision came from — an LLM generate, an LLM edit, a deterministic
   *  canvas edit, or a plan adopted from the connected upstream scene at run start. */
  source: "generate" | "edit" | "manual" | "upstream"
  changeSummary?: string
  createdAt: string
  /** What was asked for to produce it. Absent on revisions written before this
   *  existed — those restore plan-only. */
  context?: Scene3DRevisionContext
}

/** Fields shared by both 3D-scene nodes (generate + edit). */
type Scene3DCommonFields = {
  /** The ACTIVE scene revision. Also the node's `composition` output. */
  scenePlan?: Record<string, unknown>
  /** Immutable revision stack, newest last. Drives undo/restore in the panel. */
  sceneHistory?: Scene3DRevisionEntry[]
  /**
   * The revision that was active when the in-flight job was submitted. A job
   * completing against a DIFFERENT current revision means the user edited the
   * scene while the LLM ran — the arriving plan is parked in `scenePendingPlan`
   * instead of silently replacing the newer manual edit.
   */
  sceneJobBaseRevisionId?: string
  /** A completed job's plan that lost the stale-completion race; the user adopts or discards it. */
  scenePendingPlan?: Record<string, unknown>
  /** Human-readable summary of what the last accepted revision changed. */
  changeSummary?: string
  /** Object ids the user has selected on the canvas (context for the LLM, not permission to edit). */
  selectedObjectIds?: string[]
  /** Object ids the LLM must leave byte-identical (enforced server-side after the model answers). */
  lockedObjectIds?: string[]
  /** The reference set the last run resolved — kept so restoring or re-running
   *  a revision reproduces the exact inputs it was authored from. */
  references?: Scene3DNodeReference[]
  /** Per-wired-source role override chosen in the panel (source node id → role). */
  referenceRoles?: Record<string, string>
  /** Per-wired-source object binding chosen in the panel (source node id → object id). */
  referenceObjectIds?: Record<string, string>
}

export type Generate3DSceneData = PromptAffixFields & Scene3DCommonFields & {
  inputAssets?: import("@nodaro/shared/scene3d").Scene3DInputAsset[]
  [key: string]: unknown
  label: string
  scenePrompt: string
  /**
   * WHICH authoring engine runs this node.
   *
   * Absent or `"basic"` is the v1 LLM lane the platform has always had.
   * `"blender-cloud"` / `"blender-local"` hand the request to the installed
   * advanced engine, which authors schema-v2 scenes. An advanced value this
   * install cannot serve is REFUSED before the run rather than quietly
   * becoming Basic — the two lanes are different pipelines at different
   * prices. Resolved for both execution surfaces by
   * `resolveScene3DAuthoringEngine` (`@nodaro/shared`).
   */
  engine?: "basic" | "blender-cloud" | "blender-local"
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5"
  fps: number
  durationSeconds: number
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  currentJobId?: string
  currentJobProgress?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

export type Edit3DSceneData = PromptAffixFields & Scene3DCommonFields & {
  [key: string]: unknown
  label: string
  editPrompt: string
  /**
   * WHICH authoring engine runs this node.
   *
   * Absent or `"basic"` is the v1 LLM lane the platform has always had.
   * `"blender-cloud"` / `"blender-local"` hand the request to the installed
   * advanced engine, which authors schema-v2 scenes. An advanced value this
   * install cannot serve is REFUSED before the run rather than quietly
   * becoming Basic — the two lanes are different pipelines at different
   * prices. Resolved for both execution surfaces by
   * `resolveScene3DAuthoringEngine` (`@nodaro/shared`).
   */
  engine?: "basic" | "blender-cloud" | "blender-local"
  replaceReferences?: boolean
  /**
   * The revision the next edit is based on. Sent verbatim to
   * `POST /v1/3d-scene/edit`, which REJECTS the call when the stored scene has
   * moved on — the platform's stale-revision guard.
   */
  expectedRevisionId?: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  currentJobId?: string
  currentJobProgress?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

/**
 * 3D Render Pro — one node, one durable operation, two results.
 *
 * It reuses `Scene3DCommonFields` on purpose: the composition it produces is
 * the SAME kind of revision the Basic nodes produce, so the revision stack,
 * the stale-completion guard and the scene panel all work on it unchanged.
 * On top of that it carries the ordinary video-result fields, because the run
 * also exports an MP4 — which is why `generatedVideoUrl` and `scenePlan` are
 * both here rather than in two nodes the user has to wire together.
 *
 * No `llmModel` / `reasoningEffort`: the planner is fixed and server-owned.
 */
export type Pro3DRenderData = PromptAffixFields & Scene3DCommonFields & {
  inputAssets?: import("@nodaro/shared/scene3d").Scene3DInputAsset[]
  [key: string]: unknown
  label: string
  /**
   * WHERE the scene comes from. `"prompt"` authors a new one; `"scene"` uses
   * the revision wired into the `scene` input (or the one this node already
   * holds) and, with no `editPrompt`, exports it WITHOUT paying to author.
   *
   * A mode rather than "whatever fields happen to be filled in", because the
   * two are different pipelines at different prices and the difference must be
   * something the user chose, not something inferred from a leftover string.
   */
  sourceMode?: "prompt" | "scene"
  scenePrompt: string
  /** Only meaningful in `scene` mode. Blank = render-only, and stays absent on the wire. */
  editPrompt?: string
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5" | "21:9"
  fps: number
  durationSeconds: number
  /**
   * Send this node's timing with a `scene` source — an explicit re-time.
   * Default false: the contract forbids silently overriding a source's own
   * duration/fps/aspect, so the fields are withheld unless the user asks.
   */
  overrideSourceTiming?: boolean
  engine?: "blender-cloud" | "blender-local"
  quality?: "standard"
  style?: "clay"
  /** Correction budget, 0-2. Each pass is paid work, so it is displayed. */
  maxRepairPasses?: number
  /** The last quoted ceiling, shown before the user commits. Never a charge. */
  lastQuoteMaxCredits?: number
  currentJobId?: string
  currentJobProgress?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type MotionGraphicsData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  motionPrompt: string
  motionPlan?: Record<string, unknown>
  engine?: "elements" | "lottie" // undefined → "elements" (back-compat)
  lottieUrl?: string // R2 URL of the authored lottie JSON — Phase 4 handle output (lottie engine)
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5"
  backgroundColor: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  fps: number
  durationSeconds: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
}

export interface CompositeLayerConfig {
  id: string
  inputHandle: string      // "video1" | "video2" | "video3" | "video4"
  position: "fullscreen" | "positioned"
  x?: number
  y?: number
  width?: number
  height?: number
  startFrame?: number
  durationInFrames?: number
  opacity: number
  blendMode: "normal" | "multiply" | "screen" | "overlay"
  zIndex?: number
}

export type CompositeData = {
  [key: string]: unknown
  label: string
  layers: CompositeLayerConfig[]
  compositePlan?: Record<string, unknown>
  fps: number
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5"
  durationSeconds: number
  backgroundColor: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
}

export type RenderVideoData = {
  [key: string]: unknown
  label: string
  fps: number
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5"
  durationSeconds: number
  backgroundColor: string
  assetOrder?: string[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  currentJobId?: string
  currentJobProgress?: number
}

export type SpeedRampSegment = {
  /** Start time in INPUT seconds (where 0 = the first frame of the source clip). */
  start: number
  /** End time in INPUT seconds. */
  end: number
  /** Speed factor for this segment. 1.0 = normal, 0.5 = half-speed, 2.0 = double-speed. */
  speed: number
}

export type SpeedRampData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  /** Constant speed factor (0.05 to 100.0). Ignored when `ramps` is non-empty. */
  speed: number
  /** Reverse playback (applied after speed change). */
  reverse?: boolean
  /** Audio treatment:
   *  - `pitch-preserve` (default): natural voice at any speed (atempo chain)
   *  - `pitch-shift`: chipmunk/giant voice (asetrate)
   *  - `drop`: discard audio entirely */
  audioMode?: "pitch-preserve" | "pitch-shift" | "drop"
  /** Frame interpolation quality:
   *  - `fast` (default): frame-duplicate / frame-drop via setpts
   *  - `smooth`: motion-compensated interpolation via minterpolate (costs 5cr instead of 2cr) */
  quality?: "fast" | "smooth"
  /** Optional piecewise speed ramp — segments must be sorted by start, non-overlapping.
   *  When present, the constant `speed` field is ignored and audio is forced to drop mode. */
  ramps?: ReadonlyArray<SpeedRampSegment>
  /** Legacy alias kept for backward compatibility with saved workflows. When set and
   *  `audioMode` is unset, true → "pitch-preserve", false → "drop". New workflows
   *  should use `audioMode`. */
  adjustAudio?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type LoopVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  mode: "repeat" | "duration"
  repeatCount: number
  targetDuration: number
  /** Smart-loop-cut preprocess: trim the source clip to its cleanest
   *  loop boundary BEFORE concatenating N copies. Eliminates seam
   *  discontinuity at every internal repeat boundary, not just the
   *  final wrap. Default off. */
  smartLoopCutBeforeRepeat?: boolean
  smartLoopCutLookback?: number
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type FadeVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  fadeIn: boolean
  fadeInDuration: number
  fadeOut: boolean
  fadeOutDuration: number
  color: "black" | "white"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

/** Mask Composite — a foreground video over a background video through a mask
 *  video (white = foreground). Local ffmpeg, keyless. Inputs: `video`
 *  (foreground), `background`, `mask-video`. Settings are normalised by
 *  `resolveMaskCompositeSettings` (@nodaro/shared) on both engines; bounds and
 *  defaults are `MASK_COMPOSITE_BOUNDS` / `MASK_COMPOSITE_DEFAULTS`. */
export type MaskCompositeData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  invertMask: boolean
  /** Edge softening, px of blur on the mask. */
  feather: number
  /** Grow (+) / shrink (−) the white region, px. */
  grow: number
  /** How strongly the foreground covers the background inside the mask,
   *  0–1 (1 = fully). The panel shows it as a percent. */
  opacity?: number
  /** What fills the masked area: `video` (the foreground; the default), the
   *  background itself, `pixelate`d or `blur`red, or one flat mid grey
   *  (`solid`) — no foreground for the last three. Optional:
   *  older saved nodes lack it, the normaliser defaults it. */
  fill?: MaskCompositeFill
  /** Pixelate block size, % of the frame width. */
  pixelSizePct?: number
  /** Blur strength: the gaussian sigma, % of the frame width. */
  blurStrengthPct?: number
  backgroundFit: MaskCompositeBackgroundFit
  audioSource: MaskCompositeAudioSource
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type StillToVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  motion: "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "ken-burns"
  intensity: number
  resolution: "720p" | "1080p" | "4K"
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:3"
  fps: 24 | 30
  fit: "cover" | "contain"
  padColor: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type SlideshowData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  perImageDuration: number
  transitionDuration: number
  motion: "none" | "zoom-in" | "zoom-out" | "ken-burns" | "alternate"
  intensity: number
  resolution: "720p" | "1080p" | "4K"
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:3"
  fps: 24 | 30
  fit: "cover" | "contain"
  padColor: string
  // Post-run disclosure (lifted from output_data): the Case-C proportional
  // scale factor MUST be surfaced on the node, and appliedTransition tells
  // the truth after the picker-vocabulary mapping.
  lastScaleFactor?: number
  lastAppliedTransition?: string
  lastSlideCount?: number
  lastSilent?: boolean
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type TranscodeVideoData = {
  currentJobProgress?: number
  [key: string]: unknown
  label: string
  codec: "h264" | "h265"
  crf: number
  resolution: "original" | "1080p" | "720p" | "480p"
  audioBitrate: "128k" | "192k" | "256k" | "320k"
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

export type ManualEditData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  mode?: "bypass" | "wait"
  editorLoad?: "first" | "all"
  executionStatus?: "idle" | "pending" | "running" | "awaiting-user" | "completed" | "failed"
  errorMessage?: string
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  inputVideoUrl?: string
  inputAssets?: Array<{ nodeId: string; url: string; type: "video" | "image" | "audio"; label?: string }>
  isEditorOpen?: boolean
  videoPlayState?: "loop" | "paused" | "stopped"
  pausedAtTime?: number
}

// --- Output Node Data ---

export type SaveToStorageData = {
  [key: string]: unknown
  label: string
  filename: string
  format: "mp4" | "webm" | "mov"
  quality: "draft" | "standard" | "high" | "4k"
  fieldMappings: FieldMappings
  currentJobId?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  savedUrl?: string
  generatedResults?: readonly GeneratedResult[]
}

export type WebhookOutputData = {
  [key: string]: unknown
  label: string
  url: string
  params: WebhookParam[]
  /**
   * A stored HTTP credential (Integrations → Credentials) to send with — the
   * row's id, never the secret. Resolved for the workflow OWNER at send time;
   * a plain (unlocked) credential only travels on the owner's own runs, a
   * locked one only to its address.
   */
  credentialId?: string
  currentJobId?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  webhookSuccess?: boolean
  webhookStatusCode?: number
  webhookResponseBody?: string
}

// --- Character Node Data ---

export interface CharacterSheet {
  readonly frontView: string
  readonly sideView: string
  readonly backView: string
  readonly combinedSheet: string
}

export interface CharacterAssetItem {
  readonly name: string
  readonly url: string
  /** Per-variant description (e.g. "smile", "side profile"). Backend persists this on
   *  the character row; surfaced by `getCharacter`. Used by @-mention expansion in
   *  config panels + the runtime prompt builder to attach per-variant fidelity blocks. */
  readonly description?: string
  /** Motion clips (i2v) only — natural-language description of the motion captured. */
  readonly motionDescription?: string
  /** Real-life reference URLs (from the user's photos) that were used to generate
   *  this variant. Used by char-studio to detect stale renders when refs change. */
  readonly realLifeRefs?: ReadonlyArray<string>
}

export type CharacterAssetType =
  | "expressions"
  | "poses"
  | "lighting"
  | "angles"
  | "headAngles"
  | "bodyAngles"
  | "custom"

export interface CharacterVoice {
  voiceId: string      // ElevenLabs voice ID
  voiceName: string    // display name (e.g. "Rachel")
  traits: string       // free-form descriptive traits ("deep, calm, British accent")
  voiceType?: "premade" | "library" | "custom"  // how TTS resolves the voice (by-name vs by-id)
  previewUrl?: string  // playable audio sample (client-played only; backend never fetches it)
  ttsProvider?: TtsProvider  // recommended TTS provider for this voice (sent as `provider` on TTS)
}

export interface CharacterPersonality {
  mood: string              // "serious and focused"
  speechStyle: string       // "speaks in short, direct sentences"
  movementStyle: string     // "confident, deliberate movement"
  behavioralNotes: string   // "responds aggressively when challenged"
}

/**
 * Visual style of an entity node (character / object / creature / location /
 * face). Free-text BY DESIGN — entities inherit styles from the project's
 * broader `visualStyle` vocabulary (cinematic / noir / vintage / fantasy /
 * sci-fi / cartoon) and the backend persists `style` as `z.string().max(50)`
 * (save routes + DB). The four canonical art styles ("realistic" | "anime" |
 * "3d-pixar" | "illustration") are the common values but NOT an enforced set:
 * narrowing this back to a union desyncs from the backend and silently 400s
 * inherited styles. See backend/src/routes/generate-location-asset.ts.
 */
export type EntityArtStyle = string

/** One named composite reference board on a character (the `boards` JSONB
 *  column). `type` and `sourceImages` are set on image-collage identity
 *  sheets (migration 250 worker attach); absent on legacy/looks boards. */
export interface CharacterBoardEntry {
  readonly name: string
  readonly url: string
  readonly type?: "looks" | "identity"
  readonly sourceImages?: ReadonlyArray<string>
}

export type CharacterNodeData = {
  [key: string]: unknown
  label: string
  characterDbId: string
  characterName: string
  description: string
  sourceImageUrl: string
  gender: "male" | "female" | "other"
  style: EntityArtStyle
  baseOutfit: string
  provider?: string
  /** Identity preservation strength when this Character is fed as a reference.
   *  - "off"     — model is free to creatively reinterpret the face
   *  - "soft"    — encourage facial likeness preservation
   *  - "strict"  — clamp facial identity precisely to the reference photo (default for face-locked workflows)
   *  Defaults to "soft" for backward compatibility. */
  identityLock?: "off" | "soft" | "strict"
  /**
   * Default usage mode for `@kira:N` mentions of this character. Drives the
   * per-image directive in the assembled prompt — "identical" emits the full
   * likeness lock, "face" / "face-pose" / "emotion" / "style" emit narrower
   * directives. Overridden per-mention by a 4-part slug (`@kira:1:smile:face`).
   * Defaults to "identical" (the legacy "match exactly" behavior) when unset.
   * See `packages/shared/src/character-usage-mode.ts`.
   */
  defaultUsageMode?: import("@nodaro/shared/entities").UsageMode
  /**
   * HYBRID default role for references derived from this character — the node
   * title-row dropdown pick: a `REFERENCE_ROLE_PRESETS["wired-character"]`
   * value (`person`/`face`/`clothes`/`hair`/`pose`/`expression`/`style`) or a
   * sanitized Custom slug (`sanitizeRole`). Resolved with precedence
   * per-mention role → this → `defaultUsageMode`-derived → "person" via the
   * shared `resolveDefaultRole` at every hybrid path (image + video ×
   * extras/canonical/mention). Unset for legacy nodes (read-through applies).
   * Only written by the hybrid dropdown; `defaultUsageMode` stays the LEGACY
   * default. See `docs/design/character-node-role-and-lock.md`.
   */
  defaultRole?: string
  characterSheet: CharacterSheet | null
  projectId: string
  createdAt: string
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedResults: GeneratedResult[]
  activeResultIndex: number
  fieldMappings: FieldMappings
  // Per-connection facet selection for sources wired to the Assets handle
  // (element/asset injection, P2). Keyed by source node id; `facet` is a
  // CHARACTER_FACETS id ("full" | "hair" | "skin-tone" | …). Only set for
  // identity/character sources (text/picker sources inject their whole
  // fragment, no facet). Wiring is the source of truth — stale entries for
  // disconnected sources are ignored by the resolver (it iterates live edges),
  // so no cleanup pass is needed. Resolved into `facetInjections` at
  // generation time; the character's stored description is never mutated.
  readonly assetInjections?: ReadonlyArray<{ sourceNodeId: string; facet?: string }>
  scriptCharacterIndex?: number
  // Asset sheets (combined grid images)
  expressionSheet: string
  poseSheet: string
  lightingSheet: string
  anglesSheet: string
  // Individual cropped images
  expressions: CharacterAssetItem[]
  poses: CharacterAssetItem[]
  lightingVariations: CharacterAssetItem[]
  // `angles` is the legacy single-surface column; the UI now treats it as
  // head-and-shoulders portraits (Head Angles). `bodyAngles` (migration 118)
  // holds full-body natural standing views.
  angles: CharacterAssetItem[]
  bodyAngles: CharacterAssetItem[]
  // Asset generation status
  expressionStatus: "idle" | "running" | "completed" | "failed"
  poseStatus: "idle" | "running" | "completed" | "failed"
  lightingStatus: "idle" | "running" | "completed" | "failed"
  anglesStatus: "idle" | "running" | "completed" | "failed"
  bodyAnglesStatus: "idle" | "running" | "completed" | "failed"
  // Custom variations
  customVariations: Array<{ prompt: string; url: string; createdAt: string }>
  // Motion video clips (i2v) — reuses { name, url }
  motions: CharacterAssetItem[]
  motionStatus: "idle" | "running" | "completed" | "failed"
  // Reference sheets (composited turnaround / variation / detail / full boards)
  // attached to this entity. Populated from the `sheets` JSONB column via the
  // GET routes; consumed by the Sheet tab.
  sheets?: ReferenceSheet[]
  // Reference-sheet panel buckets (migration 200): macro close-up panels and
  // wardrobe panels generated by the Sheet tab and auto-attached by the worker.
  // Hydrated from the GET route so the Sheet planner can reuse them instead of
  // regenerating every time. `{ name, url }` shape (same as the other buckets).
  readonly detailCloseups?: CharacterAssetItem[]
  readonly outfitVariations?: CharacterAssetItem[]
  // Named composite reference boards (the `boards` JSONB column, migration 212) —
  // distinct from `sheets`. Hydrated from the GET route; rendered in the Board tab.
  readonly boards?: ReadonlyArray<CharacterBoardEntry>
  // Per-variant selection map. Also the LEGACY home of pre-column boards
  // (reserved `studioBoard` / `studioBoard:<name>` keys) — surfaced as boards.
  readonly selectedAssetByVariant?: Readonly<Record<string, string>>
  // Voice + personality (Phase 1: stored only; Phase 2: auto-injected downstream)
  voice: CharacterVoice | null
  personality: CharacterPersonality | null
  // Structured Person + Wardrobe selections (Character Studio redesign). Stored
  // on the row; derived into generation prompts server-side (buildPersonHints /
  // buildWardrobeHints). Optional — characters without picker selections omit them.
  person?: PersonValue
  wardrobe?: WardrobeValue
  // Real-life reference photos uploaded by the user (face, body, outfit, etc.) — routed
  // per-asset-target via `routePhotosForAsset` in `@/lib/reference-photo-routing`.
  readonly referencePhotos?: ReadonlyArray<{ url: string; kind: ReferencePhotoKind }>
  // Frozen seed prompt captured at first sheet generation — keeps later regens consistent.
  readonly seedPrompt?: string
  // LLM-authored canonical likeness description, derived from referencePhotos + identity fields.
  readonly canonicalDescription?: string
  // Per-variant cache of real-life reference URLs used at last generation (key = variant id,
  // e.g. expression/pose/angle/lighting slug); used to detect stale renders when refs change.
  readonly realLifeRefsByVariant?: Readonly<Record<string, ReadonlyArray<string>>>
  // Uploaded reference videos keyed by emotion/variant (e.g. "happy" → [url, …]).
  // Surfaced from the GET route; rendered in the modal's Videos tab.
  readonly referenceVideosByVariant?: Readonly<Record<string, ReadonlyArray<string>>>
  // When true, downstream image-to-image / image-to-video / generate-image nodes
  // wired to this Character will forward `injectCharacterContext: true` +
  // `attachToCharacterId: characterDbId` so the backend route appends the
  // canonical description + an identity-preserve suffix to the prompt.
  // Defaults to false (must explicitly opt in per Character node).
  readonly injectIdentityInPrompts?: boolean
  // ── Character LoRA training (Cloud edition only) ───────────────────────────
  // Read from the DB by character-node.tsx (on-mount backfill) and the modal
  // (post-status-poll). The orchestrator's expandWiredCharacterRefs reads
  // these off CharacterNodeData and stamps them on each ConnectedReference;
  // selectLoraRoutingForMentions then decides whether the LoRA path applies.
  readonly loraReplicateVersion?: string | null
  readonly loraTriggerWord?: string | null
  readonly loraTrainingStatus?: "queued" | "training" | "succeeded" | "failed" | "cancelled" | null
  /**
   * A short single-shot clip of this character (3-8 s; public URL). On Kling
   * 4.0 / Kling 4.0 Flash a node with one is sent as a VIDEO subject (made from
   * this clip) instead of an image subject; every other model ignores it.
   * Per canvas node, like `defaultAssetUrl` — not a property of the character
   * row. See `wiredCharacterVideoUrls` (@nodaro/shared).
   */
  readonly subjectVideoUrl?: string
  // Per-CANVAS-NODE default asset selected from the Character Studio's grid
  // (expression / pose / angle / lighting / motion). Drives the canvas
  // thumbnail when set (falls back to `sourceImageUrl`). NOT a property of
  // the underlying `characters` DB row — two character nodes referencing the
  // same DB character can each have their own default. Frontend-only field;
  // never sent to `saveCharacter`.
  readonly defaultAssetUrl?: string
  readonly defaultAssetName?: string
  // Per-canvas-node crop aspect ratio for the default-asset thumbnail AND a
  // node-level override for the per-asset-type aspect-ratio defaults applied
  // by `generate-character`, `generate-character-asset`, and
  // `generate-character-motion`. Frontend-only (lives on node data, not the DB
  // row). When set, the studio passes it through to the routes as
  // `characterNodeAspectRatio`, which loses to an explicit request `aspectRatio`
  // but wins against the per-asset-type default (portrait=3:4, expressions=1:1,
  // poses=9:16, headAngles=3:4, bodyAngles=9:16, lighting=3:4, motions=9:16).
  // Toggling 1:1/3:4/16:9/9:16 also switches the image container's
  // `aspect-ratio` CSS while keeping `object-fit: cover` so the image still
  // crops cleanly without stretching.
  readonly defaultAssetAspectRatio?: CharacterAspectRatio
  // Phase 1B.4 — pipeline lifecycle. Set by canvas-materializer when the node
  // is created from a pipeline_entity row; absent on user-created characters.
  // Drives <PipelineStateOverlay>. `is_stale` is flipped to true by the
  // backend cascade-staleness trigger (migration 131) when an upstream
  // entity's main asset changes.
  readonly pipeline_id?: string
  readonly pipeline_entity_id?: string
  readonly pipeline_owned?: boolean
  readonly pipeline_state?: PipelineState
  readonly is_stale?: boolean
}

// --- Object Node Data ---

export interface ObjectAssetItem {
  readonly name: string
  readonly url: string
}

export type ObjectReferencePhotoKind =
  | "front"
  | "side"
  | "detail"
  | "context"
  | "moodBoard"
  | "other"

export interface ObjectReferencePhoto {
  readonly kind: ObjectReferencePhotoKind
  readonly url: string
}

// Frontend type union INCLUDES "motion" for exhaustive switch handling in
// the Studio UI. Per spec Pass 4 F-54, the BACKEND's `OBJECT_ASSET_TYPES`
// const (in `@nodaro/shared` entity-prompts.ts) intentionally OMITS "motion"
// — motion has its own dedicated route (`/v1/generate-object-motion`) and
// the asset route rejects "motion" — so the type unions diverge by design.
export type ObjectAssetType = "angles" | "materials" | "variations" | "motion" | "custom"

export type ObjectNodeData = {
  [key: string]: unknown
  label: string
  objectDbId: string
  objectName: string
  description: string
  category: "furniture" | "vehicle" | "weapon" | "food" | "clothing" | "electronics" | "nature" | "tool" | "animal" | "other"
  style: EntityArtStyle
  provider?: string
  sourceImageUrl: string
  projectId: string
  createdAt: string
  // Only meaningful when category === "animal" — references an entry in packages/shared/src/animals.ts
  animalId?: string
  // Only meaningful when category === "vehicle" — references an entry in packages/shared/src/vehicles.ts
  vehicleId?: string
  // Only meaningful when category === "furniture" — references an entry in packages/shared/src/furniture.ts
  furnitureId?: string
  // Only meaningful when category === "weapon" — references an entry in packages/shared/src/weapons.ts
  weaponId?: string
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedResults: GeneratedResult[]
  activeResultIndex: number
  fieldMappings: FieldMappings
  // Individual asset images
  angles: ObjectAssetItem[]
  materials: ObjectAssetItem[]
  variations: ObjectAssetItem[]
  // Asset generation status
  anglesStatus: "idle" | "running" | "completed" | "failed"
  materialsStatus: "idle" | "running" | "completed" | "failed"
  variationsStatus: "idle" | "running" | "completed" | "failed"
  // Custom variations
  customVariations: Array<{ prompt: string; url: string; createdAt: string }>
  // Phase A (Object Studio): motion clips + reference photos
  motionClips: ObjectAssetItem[]
  motionStatus: AssetStatus
  referencePhotos: ObjectReferencePhoto[]
  // Reference sheets (composited turnaround / variation / detail boards)
  // attached to this entity. Populated from the `sheets` JSONB column via the
  // GET routes; consumed by the Sheet tab.
  sheets?: ReferenceSheet[]
  // Reference-sheet macro close-up panel bucket (migration 200): generated by the
  // Sheet tab and auto-attached by the worker. Hydrated from the GET route so the
  // Sheet planner reuses them instead of regenerating. Objects have no
  // `outfitVariations` (character-only dimension).
  readonly detailCloseups?: ObjectAssetItem[]
  // Named composite reference boards (the `boards` JSONB column, migration 212) —
  // distinct from `sheets`. Hydrated from the GET route; rendered in the Board tab.
  readonly boards?: ReadonlyArray<{ readonly name: string; readonly url: string }>
  // Per-CANVAS-NODE thumbnail override (frontend-only; mirrors
  // CharacterNodeData.defaultAssetUrl). When set — e.g. a generated reference
  // sheet or a Studio-selected variant — it drives the canvas thumbnail,
  // falling back to the active result then `sourceImageUrl`. NOT a property of
  // the `objects` DB row; two object nodes referencing the same DB object can
  // each carry their own. Never sent to `saveObject`.
  readonly defaultAssetUrl?: string
  readonly defaultAssetName?: string
  // LLM-authored ~80-120-word canonical description (form/material/condition).
  // Set on approve-main-image; coerced from DB null → "" in API response.
  canonicalDescription: string
  // When true, every variant gen passes the main image as reference for
  // shape/material consistency. Default true.
  styleLock: boolean
  // ISO-8601 from objects.updated_at; mirrored at save time. Optimistic-
  // concurrency token for the next save (passed back via expectedUpdatedAt).
  updatedAt?: string
  // One-way breadcrumb populated by `loadWorkflow` migration when an old
  // inline-picker selection (animalId / vehicleId / furnitureId / weaponId)
  // is detected on a legacy object node. The Studio Appearance tab reads this
  // to show a "wire a picker node" nudge. Persists in workflow JSON until
  // the user dismisses (sets to `null`) or wires an upstream picker node.
  //
  // Migration is one-way + non-destructive: the original `*Id` fields are
  // cleared from `data` once migrated, but the breadcrumb stays so the
  // Studio knows what the legacy selection was. Re-migration is gated on
  // `legacyPickerSelection === undefined` (not `!legacyPickerSelection`) so
  // an explicit `null` (user dismissed banner) is preserved across loads.
  legacyPickerSelection?: {
    kind: "animal" | "vehicle" | "furniture" | "weapon"
    id: string
  } | null
  // Phase 1B.4 — pipeline lifecycle (see CharacterNodeData for full JSDoc).
  readonly pipeline_id?: string
  readonly pipeline_entity_id?: string
  readonly pipeline_owned?: boolean
  readonly pipeline_state?: PipelineState
  readonly is_stale?: boolean
}

/**
 * Animal/Creature entity node. Mirrors ObjectNodeData (same Studio asset
 * model — angles / poses / variations / motion clips / reference photos) with
 * the creature-specific deltas:
 *  - `creatureDbId` / `creatureName` instead of `objectDbId` / `objectName`
 *  - `species` (free-text, e.g. "red fox", "griffin") — nullable in DB
 *  - `category` is FREE-TEXT (matches the backend `creatures` route's
 *    `z.string().max(50)`), not the object's constrained enum
 *  - the 2nd image asset bucket is `poses` (the object's `materials` has no
 *    meaning for a living creature)
 * Reference-sheet support is DEFERRED (no Sheet tab in this phase); the
 * `sheets` / `detailCloseups` fields are carried for forward-compat with the
 * GET route shape, exactly as ObjectNodeData carries them.
 */
export type CreatureNodeData = {
  [key: string]: unknown
  label: string
  creatureDbId: string
  creatureName: string
  description: string
  // Free-text species/type (e.g. "red fox", "griffin"). Nullable in DB.
  species?: string
  // Free-text category (backend stores via z.string().max(50)). Distinct from
  // ObjectNodeData.category which is a hard enum.
  category: string
  style: EntityArtStyle
  provider?: string
  sourceImageUrl: string
  projectId: string
  createdAt: string
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedResults: GeneratedResult[]
  activeResultIndex: number
  fieldMappings: FieldMappings
  // Individual asset images
  angles: ObjectAssetItem[]
  poses: ObjectAssetItem[]
  variations: ObjectAssetItem[]
  // Asset generation status
  anglesStatus: "idle" | "running" | "completed" | "failed"
  posesStatus: "idle" | "running" | "completed" | "failed"
  variationsStatus: "idle" | "running" | "completed" | "failed"
  // Custom variations
  customVariations: Array<{ prompt: string; url: string; createdAt: string }>
  // Creature Studio: motion clips + reference photos (mirror ObjectNodeData).
  motionClips: ObjectAssetItem[]
  motionStatus: AssetStatus
  referencePhotos: ObjectReferencePhoto[]
  // Reference sheets (composited boards) — carried for forward-compat with the
  // GET route shape; the Sheet tab is DEFERRED this phase.
  sheets?: ReferenceSheet[]
  readonly detailCloseups?: ObjectAssetItem[]
  // Named composite reference boards (the `boards` JSONB column, migration 212) —
  // distinct from `sheets`. Hydrated from the GET route; rendered in the Board tab.
  readonly boards?: ReadonlyArray<{ readonly name: string; readonly url: string }>
  // Per-CANVAS-NODE thumbnail override (frontend-only; mirrors
  // ObjectNodeData.defaultAssetUrl). Drives the canvas thumbnail, falling back
  // to the active result then `sourceImageUrl`. Never sent to saveCreature.
  readonly defaultAssetUrl?: string
  readonly defaultAssetName?: string
  // Creature voice (migration 220) — IDENTICAL shape + semantics to
  // characters.voice. The "talking creature" stack reuses the character voice
  // plumbing verbatim (text-to-speech reads voiceId/ttsProvider/voiceType;
  // lip-sync targets the creature's main image), so the Studio shares one
  // VoiceResource and the orchestrator TTS auto-wire reads `data.voice`.
  voice: CharacterVoice | null
  // LLM-authored canonical description (set on approve-main-image; coerced
  // from DB null → "" in API response).
  canonicalDescription: string
  // When true, every variant gen passes the main image as reference for
  // form/species consistency. Default true.
  styleLock: boolean
  // ISO-8601 from creatures.updated_at; optimistic-concurrency token.
  updatedAt?: string
  // Phase 1B.4 — pipeline lifecycle (see CharacterNodeData for full JSDoc).
  readonly pipeline_id?: string
  readonly pipeline_entity_id?: string
  readonly pipeline_owned?: boolean
  readonly pipeline_state?: PipelineState
  readonly is_stale?: boolean
}

/**
 * Raw shape of an `objects` row as it arrives from Postgres replication
 * (snake_case columns from the underlying table). Consumed by E2's
 * `useObjectRealtimeSync` hook. Permissive about JSONB column types — the
 * merge layer (E2's `mergeRealtimeObjectRow` helper) narrows via type
 * guards before appending.
 *
 * Only the columns the studio actually reads on a Realtime event are listed;
 * extra columns in the WAL payload (created_at, project_id, etc.) are ignored.
 */
export interface ObjectRealtimeRow {
  readonly id: string
  readonly user_id: string | null
  readonly project_id: string | null
  readonly node_id: string | null
  readonly name: string | null
  readonly description: string | null
  readonly category: string | null
  readonly style: string | null
  readonly source_image_url: string | null
  readonly canonical_description: string | null
  readonly style_lock: boolean | null
  readonly angles: unknown
  readonly materials: unknown
  readonly variations: unknown
  readonly motion_clips: unknown
  readonly reference_photos: unknown
  readonly updated_at: string | null
}

// --- Location Node Data ---

export interface LocationAssetItem {
  readonly name: string
  readonly url: string
}

export type LocationReferencePhotoKind = SharedLocationReferencePhotoKind

export interface LocationReferencePhoto {
  readonly kind: LocationReferencePhotoKind
  readonly url: string
}

export type AssetStatus = "idle" | "running" | "completed" | "failed"

export type LocationAssetType = "timeOfDay" | "weather" | "seasons" | "angles" | "lighting" | "custom"

export type LocationNodeData = {
  [key: string]: unknown
  label: string
  locationDbId: string
  /**
   * ISO-8601 last-write timestamp from `locations.updated_at`, mirrored to the
   * canvas at save time. Used as the optimistic-concurrency token for
   * subsequent saves — the Location Studio passes this to the route's
   * `expectedUpdatedAt` field so a stale tab can't clobber a concurrent writer.
   */
  updatedAt?: string
  locationName: string
  description: string
  category: "indoor" | "outdoor" | "urban" | "nature" | "fantasy" | "sci-fi" | "historical" | "futuristic" | "other"
  style: EntityArtStyle
  provider?: string
  sourceImageUrl: string
  projectId: string
  createdAt: string
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedResults: GeneratedResult[]
  activeResultIndex: number
  fieldMappings: FieldMappings
  scriptLocationIndex?: number
  // Individual asset images
  timeOfDay: LocationAssetItem[]
  weather: LocationAssetItem[]
  angles: LocationAssetItem[]
  lighting: LocationAssetItem[]
  lightingStatus: AssetStatus
  seasons: LocationAssetItem[]
  seasonsStatus: AssetStatus
  atmosphereMotions: LocationAssetItem[]
  atmosphereStatus: AssetStatus
  referencePhotos: LocationReferencePhoto[]
  // Reference sheets (composited turnaround / variation / detail boards)
  // attached to this entity. Populated from the `sheets` JSONB column via the
  // GET routes; consumed by the Sheet tab.
  sheets?: ReferenceSheet[]
  // Reference-sheet macro close-up panel bucket (migration 200): generated by the
  // Sheet tab and auto-attached by the worker. Hydrated from the GET route so the
  // Sheet planner reuses them instead of regenerating. Locations have no
  // `outfitVariations` (character-only dimension).
  readonly detailCloseups?: LocationAssetItem[]
  // Named composite reference boards (the `boards` JSONB column, migration 212) —
  // distinct from `sheets`. Hydrated from the GET route; rendered in the Board tab.
  readonly boards?: ReadonlyArray<{ readonly name: string; readonly url: string }>
  // Per-CANVAS-NODE thumbnail override (frontend-only; mirrors
  // CharacterNodeData.defaultAssetUrl). When set — e.g. a generated reference
  // sheet or a Studio-selected variant — it drives the canvas thumbnail,
  // falling back to the active result then `sourceImageUrl`. NOT a property of
  // the `locations` DB row; two location nodes referencing the same DB location
  // can each carry their own. Never sent to `saveLocation`.
  readonly defaultAssetUrl?: string
  readonly defaultAssetName?: string
  /** Phase 2 #7 — ISO-8601 timestamp when the user consented that uploaded
   *  reference photos do not contain PII without rights. Set on the first
   *  reference photo add when the consent checkbox is ticked; undefined
   *  until then. The studio uses this to decide whether to show the consent
   *  checkbox above the reference-photos grid. */
  piiConsentAt?: string
  /** Per-run variant override applied via app `inputOverrides` (MCP /
   *  app-run). Format: `"<bucket>/<variant-name>"` (e.g. `"weather/rain"`).
   *  The orchestrator patches `sourceImageUrl` to the matching variant's
   *  URL. Not persisted to the DB — lives on the workflow snapshot. */
  selectedVariant?: string
  canonicalDescription: string
  styleLock: boolean
  // Asset generation status
  timeOfDayStatus: "idle" | "running" | "completed" | "failed"
  weatherStatus: "idle" | "running" | "completed" | "failed"
  anglesStatus: "idle" | "running" | "completed" | "failed"
  // Custom variations
  customVariations: Array<{ prompt: string; url: string; createdAt: string }>
  // Phase 1B.4 — pipeline lifecycle (see CharacterNodeData for full JSDoc).
  readonly pipeline_id?: string
  readonly pipeline_entity_id?: string
  readonly pipeline_owned?: boolean
  readonly pipeline_state?: PipelineState
  readonly is_stale?: boolean
}

// --- Face Node Data ---

export type FaceNodeData = {
  [key: string]: unknown
  label: string
  faceDbId: string
  faceName: string
  description: string
  sourceImageUrl: string
  style: EntityArtStyle
  provider?: string
  projectId: string
  createdAt: string
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedResults: GeneratedResult[]
  activeResultIndex: number
  fieldMappings: FieldMappings
}

// --- LLM Chat Node Data ---

export type LLMChatData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  systemPrompt: string
  userInput: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  temperature: number
  maxTokens: number
  /** How many generations to produce per Run click. `llm-chat` is in
   *  REPEATABLE_NODE_TYPES, so the runtime fans this out into N runs.
   *  Surfaced by the config panel's "Repeat … times" control (range 1–20)
   *  and the node's quick toolbar (×1–4). Unset ⇒ 1. */
  repeatCount?: number
  fieldMappings: FieldMappings
  templateId?: string
  generatedItems?: string[]
  createdNodeIds?: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedText?: string
  generatedResults?: Array<{ text: string; jobId?: string; timestamp?: string; systemPrompt?: string; userPrompt?: string; listValue?: string; runId?: string; model?: string; templateId?: string }>
  activeResultIndex?: number
  lastSystemPrompt?: string
  lastUserPrompt?: string
  /** Image reference URLs (manual + DAG-resolved). Always allowed. */
  referenceImageUrls?: readonly string[]
  /** Video reference URLs. Only used when llmModel supports video (Gemini family). */
  referenceVideoUrls?: readonly string[]
  /** Audio reference URLs. Only used when llmModel supports audio (Gemini family). */
  referenceAudioUrls?: readonly string[]
  /** Document links (PDF, up to 5). Only used when llmModel reads files (`llmAcceptsFiles`: GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.3 Astra, Gemini 4 Hydrogen, Gemini 4 Neon). */
  referenceFileUrls?: readonly string[]
}

// --- Web Scrape Node Data ---

export type WebScrapeNodeData = {
  [key: string]: unknown
  label: string
  actor?: ScraperActorId
  // content-crawler
  url?: string
  mode?: "page" | "site"
  // google-search
  query?: string
  maxResults?: number
  countryCode?: string
  // instagram | tiktok
  target?: string
  resultsLimit?: number
  // execution state
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  // execution result — single structured json output (matches backend ActorOutput).
  // #765 invariant: this is the last GOOD payload — a failed or empty run
  // records its outcome below but never overwrites it.
  generatedJson?: unknown
  // run-state (#765) — all optional so pre-existing workflows load unchanged
  lastRunOutcome?: "success" | "empty" | "failed"
  lastRunAt?: number
  lastRunCount?: number
  lastRunStartedAt?: number
  /** Fingerprint of the fetch-shaping fields at run time; a mismatch at
   *  render time = the STALE state (nothing is deleted). */
  lastRunFingerprint?: string
  lastGoodAt?: number
  lastGoodCount?: number
}

// --- Site Capture Node Data ---

/**
 * Site Capture: a web page captured the way a phone shows it (POST /v1/site-capture).
 * Its `image` pip hands on the stills in page order (`__listResults`), its `json`
 * pip the capture's output (`generatedJson`).
 * A failed run records its outcome and keeps the last good capture.
 */
export type SiteCaptureNodeData = {
  [key: string]: unknown
  label: string
  /** The page to capture. Empty: the first web address in the text wired into `in`. */
  url?: string
  /** How many section stills to aim for, 3 to 8 (default 8). */
  maxStills?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  /** The last good capture's output (the route's output_data); its first still is the `image` pip's value. */
  generatedJson?: unknown
  /** The last good capture's stills, in page order — what the `image` pip lists. */
  __listResults?: string[]
  lastRunOutcome?: "success" | "failed"
  lastRunAt?: number
  lastRunStartedAt?: number
}

// --- Audio Sync Node Data ---

/** One recording's measured clock offset against the reference (D19:
 *  `referenceMs = sourceMs + offsetMs`). `sourceId` is the upstream NODE id. */
export type AudioSyncOffset = {
  sourceId: string
  offsetMs: number
  /** 0..1; below 0.5 a note asks for a check by ear. */
  confidence: number
  /** Measured clock drift against the reference (ms gained per hour); null when
   *  the overlap was too short to measure it. Measured, never corrected. */
  driftMsPerHour: number | null
}

/** audio-sync's `json` output. */
export type AudioSyncResult = {
  version: number
  reference: string
  offsets: AudioSyncOffset[]
  notes: string[]
}

/** audio-sync — measures how far apart the clocks of 2–6 recordings of one
 *  conversation are (camera files and/or a master mic) by cross-correlating
 *  their audio. Keyless (local ffmpeg + in-process correlation). The recordings
 *  wire into the `sources` handle (audio OR video); each one's id is its
 *  upstream NODE id. One `json` output carrying an AudioSyncResult. */
export type AudioSyncNodeData = {
  [key: string]: unknown
  label: string
  /** The source every offset is measured against — one of the wired source
   *  NODE ids. Unset (or no longer wired) → the first source. */
  reference?: string
  /** User-configured source ordering (source node ids), mirroring edit-plan's
   *  `sourceOrder` — drives the ConnectedMediaList reorder (and so which source
   *  is "first", the default reference). */
  sourceOrder?: string[]
  fieldMappings?: Record<string, unknown>
  // execution state
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The single structured json output (an AudioSyncResult). Mirrors
   *  SilenceDetectNodeData.generatedJson so the DAG extractors read it uniformly. */
  generatedJson?: unknown
}

// --- Silence Detect Node Data ---

export type SilenceDetectNodeData = {
  [key: string]: unknown
  label: string
  /** dBFS threshold below which a span counts as silence (<= 0). Default -35. */
  thresholdDb?: number
  /** Minimum silence length to report, ms. Default 700. */
  minSilenceMs?: number
  /** Padding kept around speech, ms — shrinks each reported range inward. Default 120. */
  padMs?: number
  /** Also list every silence at least this long, unpadded, as `allRanges` (ms). Absent: no list. Tighten Episode's own Silence Detect sets it (50). */
  allRangesMinMs?: number
  // execution state
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  // execution result — single structured json output { version, ranges, allRanges?, durationMs }.
  // Mirrors WebScrapeNodeData.generatedJson so the DAG extractors read it uniformly.
  generatedJson?: unknown
  fieldMappings?: Record<string, unknown>
}

// --- Meta Ads Scrape Node Data ---

export type InstagramScrapeNodeData = {
  [key: string]: unknown
  label: string
  /** "profile" = posts by account; "hashtag" = posts under a hashtag; "post" = exactly the linked posts */
  mode?: import("@nodaro/shared/social").InstagramScrapeMode
  /** Usernames (profile), hashtags (hashtag) or post links (post), one per line — up to 5 */
  targets?: string
  /** Posts per source, 1..100 (post mode: one per link, this is ignored) */
  count?: number
  period?: import("@nodaro/shared/social").InstagramScrapePeriod
  /** Creative formats to keep (vertical / square / horizontal); empty/absent = every format */
  formats?: string[]
  featuredIndex?: number
  viewFormat?: string
  /** Copy EVERY returned post's video into the library (opt-in) */
  ingestAllVideos?: boolean
  /** Per-post AI analysis (content-analyst read); priced per requested post by the model's tier */
  analyze?: boolean
  analysisModel?: string
  analysisFocus?: string
  // execution state — same #765 contract as WebScrapeNodeData
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedJson?: unknown
  lastRunOutcome?: "success" | "empty" | "failed"
  lastRunAt?: number
  lastRunCount?: number
  lastRunStartedAt?: number
  lastRunFingerprint?: string
  lastGoodAt?: number
  lastGoodCount?: number
}

// --- Social Search Node Data ---

export type SocialSearchNodeData = {
  [key: string]: unknown
  label: string
  platform?: import("@nodaro/shared/social").SocialPlatform
  /** "keyword" (default), "account" (a creator, a company page or a person's profile, an advertiser) or "community" (a subreddit) */
  mode?: import("@nodaro/shared/social").SocialSearchMode
  /** A keyword, or an account (handle, profile link, subreddit, LinkedIn company page or profile, advertiser) */
  query?: string
  /** Results per search: 20, 40 or 60 */
  count?: import("@nodaro/shared/social").SocialSearchCount
  period?: import("@nodaro/shared/social").SocialSearchPeriod
  sort?: import("@nodaro/shared/social").SocialSearchSort
  /** TikTok keyword search: two-letter region */
  region?: string
  /** Meta ads: two-letter country or ALL */
  country?: string
  /** Meta ads: running ads only (default true) */
  activeOnly?: boolean
  /** Reddit keyword search inside one subreddit */
  subreddit?: string
  /** YouTube: all, videos or shorts */
  videoKind?: import("@nodaro/shared/social").SocialSearchVideoKind
  /** How many posts a run passes on when nobody picked (default 5) */
  pickTop?: number
  /** Keep the picked posts on workflow runs instead of searching again */
  keepPicks?: boolean
  // execution state — same #765 contract as WebScrapeNodeData
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  /** Every post the last search found (the picker's grid) */
  searchResults?: import("@nodaro/shared/social").SocialPost[]
  /** The posts a person picked, by id, in picking order */
  pickedIds?: string[]
  /** The posts the node passes on: the picks, else the first `pickTop` */
  generatedJson?: import("@nodaro/shared/social").SocialPost[]
  /** generatedJson as a digest, for text inputs */
  generatedText?: string
  /** Non-fatal notes from the last search */
  searchWarnings?: string[]
  lastRunOutcome?: "success" | "empty" | "failed"
  lastRunAt?: number
  lastRunCount?: number
  lastRunStartedAt?: number
  lastRunFingerprint?: string
  lastGoodAt?: number
  lastGoodCount?: number
}

export type MetaAdsScrapeNodeData = {
  [key: string]: unknown
  label: string
  /** "search" = keyword search (default); "pages" = Facebook Page URLs; "advertiser" = advertisers picked by name (runs as their Page URLs) */
  mode?: import("@nodaro/shared/social").MetaAdsNodeMode
  // search
  query?: string
  // pages — one Facebook Page URL per line
  pageUrls?: string
  /** advertiser — the picks from the name lookup (page id, name, Page URL, avatar, verified); up to 5 */
  advertisers?: import("@nodaro/shared/social").MetaAdsAdvertiser[]
  /** Ads per source, 1..100 */
  count?: number
  period?: import("@nodaro/shared/social").MetaAdsScrapePeriod
  activeStatus?: import("@nodaro/shared/social").MetaAdsScrapeStatus
  /** ISO alpha-2 or "ALL" */
  countryCode?: string
  /** Meta `publisher_platform` codes to keep; empty/absent = every platform */
  platforms?: string[]
  /** Creative formats to keep (vertical / square / horizontal); empty/absent = every format. Fewer ads than `count` may come back. */
  formats?: string[]
  /** Which ad the card features (thumb strip / ‹ › / Results row click); clamped at read time. Feeds the text / image / video outputs. */
  featuredIndex?: number
  /** Results-side view filter by creative format ("all" or a format); the card's thumb strip follows it */
  viewFormat?: string
  /** Copy EVERY returned ad's video into the library (the expensive bytes; opt-in) */
  ingestAllVideos?: boolean
  /** Per-ad AI analysis (the competitor-ad-analyst pass); priced per requested ad by the model's tier */
  analyze?: boolean
  /** Which image-capable structured-output model runs the analysis; absent = the feature default */
  analysisModel?: string
  /** Optional analyst focus appended to the fixed prompt */
  analysisFocus?: string
  // execution state — same #765 contract as WebScrapeNodeData
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  /** Last GOOD payload (the normalized ad array); never overwritten by a failed/empty run. */
  generatedJson?: unknown
  lastRunOutcome?: "success" | "empty" | "failed"
  lastRunAt?: number
  lastRunCount?: number
  lastRunStartedAt?: number
  lastRunFingerprint?: string
  lastGoodAt?: number
  lastGoodCount?: number
}

// --- Video Analysis Node Data ---

export type VideoAnalysisNodeData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  // Source: an uploaded/wired video URL OR a YouTube URL (mutually exclusive at run).
  videoUrl?: string
  youtubeUrl?: string
  // Cached probe of the YouTube URL (duration binds credit pricing). Only trusted
  // while `probedYoutube.url === youtubeUrl` — a URL edit invalidates it.
  probedYoutube?: { url: string; durationSec: number }
  // Same url-bound shape for a WIRED video: the duration read from the video's own
  // metadata, so the credit estimate is not forced to the :600s ceiling. Only
  // trusted while `probedVideo.url` still matches the resolved upstream url.
  probedVideo?: ProbedVideoInfo
  // Analysis config
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Advanced mode: pin this node to the vendor's own API so the sampling
   *  levers below actually apply. Bills one credit rung up (a premium model moves to premium-direct). Undefined (not
   *  false) when off, so pre-feature workflows stay byte-identical. */
  advancedMode?: boolean
  /** Sampling levers — only honoured when `advancedMode` is on (the
   *  aggregator lane does not reliably apply them). */
  temperature?: number
  maxTokens?: number
  // best-of-N result strategy: "choose" (judge picks the best roll — default) or
  // "combine" (judge picks, then a grounded refine pass folds video-verified
  // details from the losing rolls into the winner).
  selectionMode?: "choose" | "combine"
  /** CAST VARIATIONS opt-in: the analysis may emit per-slot appearance
   *  variations (dream/flashback/disguise looks) + per-scene bindings.
   *  Undefined (not false) when off, so pre-feature workflows stay
   *  byte-identical. KNOWN TRADE (2026-08-02, probe-confirmed): on the
   *  single-pass `smart` tier this flag measurably suppresses entity-slot
   *  recall (locations/objects) — jobs e89babdb (on) vs 91b5a118 (off), same
   *  source. Exposed deliberately for A/B testing until the analyzer moves
   *  variations to a second pass. */
  variations?: boolean
  // Output language — two INDEPENDENT levers, both omitted/false by default
  // (the analysis then keeps the footage's language verbatim, exactly as before
  // the feature existed). They are separate because they change different things
  // about a recreation: speech is what the regenerated video SAYS, on-screen text
  // is what it SHOWS — e.g. English narration over a street whose signage stays
  // in its original script. Proper nouns keep their original form either way, and
  // `language` still reports the SOURCE language of the footage.
  translateSpeechToEnglish?: boolean
  translateOnScreenTextToEnglish?: boolean
  analysisFocus?: string
  // execution state
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  // execution result — merged, validator-computed scene breakdown (shared contract)
  generatedJson?: VideoAnalysisResult
}

/** Per-source annotation for edit-plan's C1 source table, keyed by SOURCE NODE
 *  ID (the id is minted once as the EdlSource id and never re-derived). */
export type EditPlanSourceConfig = {
  role?: "master-audio" | "camera" | "wide" | "screen"
  speakers?: string[]
  /** This source's origin on the master clock (masterMs = sourceMs + offsetMs). */
  offsetMs?: number
  /** Override the producer-derived medium. */
  kind?: "video" | "audio"
}

/** edit-plan — a transcript-driven cut / clip / chapter / trailer PLANNER
 *  (podcast editing). Cloud-EXCLUSIVE + relayed. Reads a timed transcript (+
 *  optional silence ranges) and the wired media sources, and emits an EDL plan
 *  on the single `edl` (json) output: `tighten` → one Edl; `clips` → a bare
 *  Edl[] that fans out one downstream render per clip; `chapters` → a
 *  { version, chapters }; `trailer` → one short teaser Edl.
 *  `instructions` is the affix-capable prompt (PromptAffixFields). */
export type EditPlanNodeData = PromptAffixFields & {
  [key: string]: unknown
  label: string
  mode?: "tighten" | "clips" | "chapters" | "trailer"
  /** Reasoning tier — affects quality AND the credit bucket. */
  planTier?: "economy" | "standard" | "premium"
  /** Per-source annotations keyed by SOURCE NODE ID (see EditPlanSourceConfig). */
  sourceConfig?: Record<string, EditPlanSourceConfig>
  /** User-configured source ordering (source node ids), mirroring combine-videos'
   *  `clipOrder` — drives the ConnectedMediaList reorder. */
  sourceOrder?: string[]
  /** Free-text editing steer — the affix-capable prompt field. */
  instructions?: string
  styleGuide?: string
  // clips-only levers.
  count?: number
  targetDurationSec?: number
  /** Clips and trailer: the delivery aspect, written into the EDL as a hint. */
  targetAspect?: "16:9" | "9:16" | "1:1" | "4:5"
  platform?: string
  /** Optional inline transcript / silence (durable config, used when nothing is
   *  wired to the `transcript` / `silence` handles). */
  transcript?: unknown
  silence?: unknown
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The EDL plan (already unwrapped by the extractors): an Edl for tighten or
   *  trailer, a bare Edl[] for clips (fans out), or a { version, chapters } for
   *  chapters. */
  generatedJson?: unknown
  /** A person's review of `generatedJson` (TA13): a Tighten cut, or a keep /
   *  hook decision per clip, fingerprinted with the plan it was made on. Run
   *  result data (TA14). Read only through `editPlanOutputOf`, which applies
   *  it; a different plan landing clears it, the same plan keeps it
   *  (`editPlanResultPatch`, decided 2026-10-05). */
  editedEdl?: EditedEdl
}

/** camera-switch (podcast B5, decided 2026-10-03) — WHO is on screen, from who
 *  is speaking. Cloud-EXCLUSIVE + relayed, deterministic, flat price. Reads an
 *  edit (`edl`, e.g. Edit Plan's) and a diarized transcript; emits the switched
 *  edit on `edl` and the renamed transcript on `transcript`. */
export type CameraSwitchNodeData = {
  [key: string]: unknown
  label: string
  /** Speaker label (the transcriber's, e.g. "speaker_0") → the camera's SOURCE
   *  NODE id. Unset speakers are pre-filled by order at run time; `""` = no
   *  camera of their own (the wide, else any camera with picture). */
  speakerMap?: Record<string, string>
  /** Who is on which camera by ordinal — "1" the first voice heard → a camera
   *  SOURCE id, "" none; what a use-case node's override writes (decided
   *  2026-10-17). A label in `speakerMap` beats it. */
  speakerMapByOrder?: Record<string, string>
  /** Speaker label → display name (segments + the renamed transcript). */
  speakerNames?: Record<string, string>
  /** The shortest shot, ms (default 2 500): a shorter turn holds the shot. */
  minShotMs?: number
  /** Cut this long before the new speaker starts, ms (default 200). */
  leadMs?: number
  /** With a `wide` camera: break to it after this long on one camera, ms (default 20 000). */
  maxShotMs?: number
  /** With a `wide` camera: every N-th cut goes to the wide (default 0 = off). */
  wideEvery?: number
  /** Overlapping speech → a side-by-side / stacked layout hint (default off). */
  layoutHints?: boolean
  /** Optional inline edit / transcript, used when nothing is wired. */
  edl?: unknown
  transcript?: unknown
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The result pair: { edl, transcript }. */
  generatedJson?: { edl?: unknown; transcript?: unknown }
}

/** speaker-frames (P3.6) — WHERE each speaker's face is, over time, per camera.
 *  Cloud-EXCLUSIVE + relayed (a connected self-host sends its detection
 *  proxies). Reads an edit on `edl` (one, or a clip pack folded into one run,
 *  P3-24) or a bare video on `video`, and the renamed transcript on
 *  `transcript`; emits the stored face-track file's descriptor on `tracks`.
 *  Priced per started block of 1,000 sampled frames (P3.7). */
export type SpeakerFramesNodeData = {
  [key: string]: unknown
  label: string
  /** Source ids the user unticked (P3-5 (a)): not sampled. */
  excludeSourceIds?: string[]
  /** Manual corrections (P3-18 (a)): this track is this speaker (`null`:
   *  nobody), applied at read time by every consumer. `rawSpeaker` is the
   *  transcript's own label behind `speaker`, so a later rename re-maps it (P3-4). */
  trackAssignments?: Array<{ trackId: string; speaker: string | null; rawSpeaker?: string }>
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The result: the stored track file's descriptor (`SpeakerTrackSetDescriptor`). */
  generatedJson?: unknown
}

// --- Content Recipe / Content Ideas ("steal the format") ---

/** A content recipe as the cloud returns it (`output_data.json`). Read
 *  defensively: every field may be missing on a partial or older result. */
export type ContentRecipeView = {
  version?: number
  source?: { kind?: string; url?: string; platform?: string; handle?: string; title?: string; language?: string }
  hook?: { spoken?: string; onScreenText?: string; visual?: string; types?: string[]; whyItStops?: string }
  format?: { label?: string; confidence?: number }
  beats?: Array<{ start?: number; end?: number; purpose?: string; description?: string }>
  whyItWorks?: Array<{ reason?: string; detail?: string }>
  cta?: { kind?: string; text?: string }
  sound?: { kind?: string; detail?: string }
  durationSec?: number
  pace?: string
  aspect?: string
  topic?: string
  summary?: string
}

/** Content Recipe — why a post worked, as a reusable recipe (hook, format,
 *  beats, why it works, CTA, sound, pace). Cloud-only: a private plugin runs
 *  it. Reads the text on its `in` wire (a Video Analysis result, a scraped
 *  post, a caption or transcript); the `link` wire (a Video URL node's page
 *  link) or the typed `sourceUrl` is cited as the recipe's source. */
export type ContentRecipeNodeData = {
  [key: string]: unknown
  label: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  /** Optional steer — what to pay special attention to. */
  focus?: string
  /** The post's link when nothing is wired into Source post. */
  sourceUrl?: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The recipe — an OBJECT, never an array: a list here would be read as
   *  several recipes by a fan-in consumer. No `generatedResults` history for
   *  the same reason. */
  generatedJson?: ContentRecipeView
  /** The readable recipe — the node's text output. */
  generatedText?: string
  /** Notes from the last run (e.g. only the first of several posts was read). */
  runWarnings?: string[]
}

/** One idea as the cloud returns it (an element of `output_data.json`). */
export type ContentIdeaView = {
  title?: string
  format?: string
  hook?: { line?: string; firstShot?: string; onScreenText?: string }
  beats?: Array<{ start?: number; end?: number; purpose?: string; description?: string }>
  shotList?: string[]
  durationSec?: number
  cta?: string
  whyItFitsUs?: string
  inspiredBy?: { recipe?: number; url?: string; title?: string; borrowed?: string }
}

/** Content Ideas — one or more recipes + a brand profile → N post ideas.
 *  Cloud-only. Folds every recipe wired into `recipes`; emits one brief per
 *  idea, so the node after it runs once per idea (FAN_OUT_EACH_TYPES). */
export type ContentIdeasNodeData = {
  [key: string]: unknown
  label: string
  /** Free text: product, audience, tone, offers, and what the brand never does. */
  brand?: string
  /** 1–10; ideas are charged per batch of up to five. */
  count?: number
  /** Optional, e.g. "Hebrew". Empty = the brand text's language. */
  language?: string
  llmModel?: string
  reasoningEffort?: LlmReasoningEffort
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The ideas (structured) — for the cards and for Extract Field. */
  generatedJson?: ContentIdeaView[]
  /** One brief per idea — the list items the next node runs on. Kept OFF
   *  `__listResults` (that would clone the node on the canvas) and off
   *  `generatedResults` (a history there is read as a list). */
  ideaBriefs?: string[]
  /** All briefs as one text — the node's single text value. */
  generatedText?: string
  runWarnings?: string[]
  /** Lean on what has worked for the user's own brand (its tracked brand
   *  marked "this is my brand" in Competitors). On unless false. */
  useBrandLessons?: boolean
  /** The last run's: the own brand whose lessons the ideas leaned on, how many,
   *  and how many families of its track record ("did it work?") went in. */
  brandLessons?: { brand: string; lessons: number; record?: number }
}

// --- UGC video (Nodaro Cloud only) ---
//
// Five nodes a private plugin serves: UGC Script writes the script, UGC
// Creator resolves who talks, UGC Clips splits the script into clips, UGC Clip
// renders one clip, UGC Cards times the screenshot cards and the captions.
// Node data holds the user's choices, the run's state and the node's own last
// result; the wires carry the nodes' own versioned JSON (`@nodaro/shared`
// ugc-node-wires.ts), never read here beyond what a card shows.

/** UGC Creator — who talks: an AI creator, or the user's own photo. Free of its
 *  own; each image it draws is billed at the image price. */
export type UgcCreatorData = {
  [key: string]: unknown
  label: string
  /** "sampled" = an AI creator; "photo" = the user's photo. */
  source: "sampled" | "photo"
  gender: "woman" | "man"
  /** The user's photo when none is wired into Your photo (a wired photo wins). */
  photoUrl?: string
  /** A product category chosen on the node; unset = the one UGC Script picked. */
  categoryOverride?: string
  /** Pins an AI creator. */
  seed?: number
  /** Keep this creator: the next run hands the last creator on without drawing again. */
  keepResult: boolean
  /** The last creator the node handed on. */
  result?: Record<string, unknown>
  /** What the node hands on, by output handle. */
  ugcOutputs?: Record<string, string>
  /** The options of the last draw, until you pick one. */
  candidates?: UgcCreatorCandidate[]
  /** An option of the last draw could not be made. */
  optionFailed?: boolean
  generatedImageUrl?: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

/** UGC Script — the video's script from the product name or website and up to
 *  eight screenshots. One flat price per run. */
export type UgcScriptData = {
  [key: string]: unknown
  label: string
  /** The video's length, in seconds. */
  targetDurationSec: number
  /** The script's language; unset = English. */
  language?: UgcScriptLanguage
  /** Keep this script: the next run hands the last script on without writing again. */
  keepResult: boolean
  /** The last run's script, the product category it picked, and its notes. */
  result?: { plan: Record<string, unknown>; productCategory: string; warnings: unknown[]; notes: string[]; rounds: number }
  /** A template's example run: its spoken lines, shown until the node's own first script. Display only; no run reads it. */
  exampleLines?: readonly string[]
  /** What the node hands on, by output handle. */
  ugcOutputs?: Record<string, string>
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

/** UGC Clips — splits the script into clips, one per take. Free; after a run it
 *  shows what the clips cost. */
export type UgcClipsData = {
  [key: string]: unknown
  label: string
  /** A voice chosen on the node; unset = the default voice. */
  voiceId?: string
  /** The chosen voice's name, as the voice picker showed it: shown in the panel, never sent. */
  voiceDisplayName?: string
  /** What the clips cost, shown after a run. Each line: its label, its credits and the id it is named by in the person's language (`key`; a clip with its number `n` and length `seconds`). */
  quote?: { lines: { label: string; credits: number; key?: string; n?: number; seconds?: number }[]; expected: number; ceiling: number }
  result?: Record<string, unknown>
  /** What the node hands on, by output handle. */
  ugcOutputs?: Record<string, string>
  /** This run's clips, one per take. */
  __listResults?: string[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

/** UGC Clip — renders one clip; it runs once per clip. Priced per clip. */
export type UgcClipData = {
  [key: string]: unknown
  label: string
  /** Clip number → how many times it was re-rendered. */
  rerender: Record<string, number>
  /**
   * Clip number → pressed for Re-render and not rendered since. Never cleared when a run starts,
   * nor by a run that fails: a canvas run takes away the mark of the clip whose take lands (a press
   * made while it ran stays), and a result landing from elsewhere (a server run, a reopen, a
   * reload's recovery) takes away all of the node's marks.
   */
  rerenderPending?: Record<string, true>
  warnings?: string[]
  clipWarnings?: string[]
  durationSec?: number
  /** What the node hands on, by output handle. */
  ugcOutputs?: Record<string, string>
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  __listResults?: string[]
  __listResultMeta?: FanOutItemMeta[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

/** UGC Cards — times the screenshot cards and the captions from the joined
 *  video's speech, and writes the Notes. Free of its own. */
export type UgcCardsData = {
  [key: string]: unknown
  label: string
  /** The last run's layer plan, caption plan and Notes. */
  result?: { layerPlan: string; captionPlan: string; report: string }
  /** What the node hands on, by output handle. */
  ugcOutputs?: Record<string, string>
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

/** UGC Finish — takes every clip of a UGC video at once and hands them on, in order, ready to
 *  join. On a video cut from one recorded speech it lays that speech back over each clip and
 *  trims the dead air (one job); on any other video the clips pass through. Free of its own. */
export type UgcFinishClipsData = {
  [key: string]: unknown
  label: string
  /** The video it hands on: its first clip. */
  generatedVideoUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
  /** Its last run's clips, in order, and each clip's notes. */
  __listResults?: string[]
  __listResultMeta?: FanOutItemMeta[]
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

// --- Video Audit ("AI Audit") Node Data ---

/** One disclosed outcome of the audit's fix-and-disclose contract. The audit is
 *  never allowed to change the analysis silently: every re-watch verdict lands
 *  here as `corrected` (applied under the guards), `refused` (a proposed change
 *  the guards rejected) or `watch` (flagged, deliberately not changed). */
export type VideoAuditFinding = {
  kind: "corrected" | "refused" | "watch"
  sceneNumber: number
  /** The analysis field the finding is about — absent on whole-scene items. */
  field?: string
  reason: string
}

/** The audit's disclosure report — the `report` half of the job's output
 *  (`{ json, report, meta }`); `json` is the corrected analysis and lands on
 *  `generatedJson`. */
export type VideoAuditReport = {
  /** true ⇔ no analysis was wired in, so the node ran a fast analysis itself
   *  first — the pricier `video-audit:auto` credit family. */
  autoAnalysis: boolean
  /** The reasoner's short verdict — what the user reads first. */
  summary: string
  findings: VideoAuditFinding[]
}

export type VideoAuditNodeData = {
  [key: string]: unknown
  label: string
  // Source: a wired/uploaded video URL. No YouTube alternative (unlike
  // video-analysis) — the route takes `videoUrl` only.
  videoUrl?: string
  // url-bound duration cache for the credit-bucket estimate, same shape and
  // same trust rule as video-analysis's `probedVideo`: only honoured while
  // `probedVideo.url` still matches the resolved upstream url.
  probedVideo?: ProbedVideoInfo
  // The disclosure report from the last run — rendered as the node's summary
  // strip. Kept beside `generatedJson` (the corrected analysis) rather than
  // inside it so downstream consumers see a plain analysis payload.
  lastAuditReport?: VideoAuditReport
  // execution state
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  // execution result — the CORRECTED analysis, same canonical shared contract
  // as video-analysis's output (an audited analysis is an analysis downstream).
  generatedJson?: VideoAnalysisResult
}

// --- Combine Text Node Data ---

export type CombineTextNodeData = {
  [key: string]: unknown
  label: string
  separator: "newline" | "comma" | "space" | "double-newline" | "stars" | "custom"
  customSeparator: string
  combinedText: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Preview Node Data ---

export interface PreviewItem {
  readonly type: "text" | "image" | "video" | "audio" | "data"
  readonly value: string
  readonly itemKey?: string
  readonly sourceNodeId: string
  readonly sourceHandle?: string
  readonly sourceNodeLabel: string
  readonly visible: boolean
}

export type PreviewNodeData = {
  [key: string]: unknown
  label: string
  previewItems: PreviewItem[]
  /** Persisted ordering by preview item key — survives re-execution */
  itemOrder: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Split Text Node Data ---

export type SplitTextData = {
  [key: string]: unknown
  label: string
  /** Enum preset ("newline" | "double-newline" | "comma" | "space" | "stars" | "custom") or a literal delimiter string for back-compat with older saved workflows. */
  separator: string
  customSeparator?: string
  trimWhitespace: boolean
  removeEmpty: boolean
  splitResults?: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Extract Field Node Data ---

export type ExtractFieldNodeData = {
  [key: string]: unknown
  label: string
  /** UX mode: dropdown of known scraper fields vs free-text path. */
  mode: "dropdown" | "custom"
  /** Dot-notation path. Empty string = whole-item mode (returns each array element). */
  field: string
  /**
   * How downstream nodes see this node's output:
   *   - "text" (default): single string, joined by newline if multiple matches. Delimiter-split by downstream lists works.
   *   - "list": structured array of items — acts like a list node, supports item:N and fan-out.
   *   - "json": raw JSON value — feeds another extract-field or any JSON consumer.
   */
  outputType?: "text" | "list" | "json"
  /** Newline-joined preview of extracted values. Always set for display. */
  extractedText?: string
  /** Raw extracted JSON, populated when outputType is "json". */
  generatedJson?: unknown
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- JSON Process Node Data ---

export type JsonProcessNodeData = {
  [key: string]: unknown
  label: string
  mode: "visual" | "advanced"
  inputPath: string
  filters: Array<{
    id: string
    field: string
    operator: "equals" | "not_equals" | "contains" | "not_contains" | "starts_with" | "ends_with" | "greater_than" | "less_than" | "is_empty" | "is_not_empty" | "matches_regex" | "in_list"
    value: string | string[]
  }>
  projections: string[]
  expression: string
  processedResult?: unknown
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Filter List Node Data ---

export type FilterListOperator =
  | ">"
  | "<"
  | ">="
  | "<="
  | "="
  | "!="
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "regex"
  | "exists"
  | "not_exists"

export type FilterListCondition = {
  id: string
  field: string
  operator: FilterListOperator
  value: string
  valueType: "static" | "variable"
  /** UI mode for the field input. "dropdown" (default) shows detected
   *  upstream fields + "Custom path…"; "custom" shows a free-text input. */
  mode?: "dropdown" | "custom"
}

export type FilterListNodeData = {
  [key: string]: unknown
  label: string
  conditions: FilterListCondition[]
  conditionLogic: "AND" | "OR"
  /** When true, text operators (contains, starts_with, ends_with, =, !=)
   *  compare case-sensitively. Default false for new nodes (set via
   *  NODE_DEFINITIONS). Legacy nodes without this field are treated as
   *  case-sensitive by the evaluator's default. */
  caseSensitive?: boolean
  listResults?: string[]
  __listResults?: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Deduplicate Node Data ---

export type DeduplicateNodeData = {
  [key: string]: unknown
  label: string
  field: string
  /** UI mode for the field input. "dropdown" (default) shows detected
   *  upstream fields + "Custom path…"; "custom" shows a free-text input. */
  mode?: "dropdown" | "custom"
  listResults?: string[]
  __listResults?: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Merge Lists Node Data ---

export type MergeListsNodeData = {
  [key: string]: unknown
  label: string
  /** "concat" (default): append all upstream items in edge order.
   *  "zip": element-wise merge with modulo-wrap — useful for injecting a
   *  single object into every item of a longer list. */
  mode?: "concat" | "zip"
  deduplicate: boolean
  listResults?: string[]
  __listResults?: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Sort List Node Data ---

export type SortListNodeData = {
  [key: string]: unknown
  label: string
  field: string
  /** UI mode for the field input. "dropdown" (default) shows detected
   *  upstream fields + "Custom path…"; "custom" shows a free-text input. */
  mode?: "dropdown" | "custom"
  sortType: "auto" | "text" | "number" | "date"
  direction: "asc" | "desc"
  listResults?: string[]
  __listResults?: string[]
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Selector Node Data ---

export type SelectorNodeData = {
  [key: string]: unknown
  label: string
  config: SelectorConfig
  // outputs
  pickedResults?: string[]
  __pickedResults?: string[]
  __pickedTotal?: number
  restResults?: string[]
  __restResults?: string[]
  __restTotal?: number
  // status
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
}

// --- Sticky Note Node Data ---

export type StickyNoteData = {
  [key: string]: unknown
  label: string
  /** Heading rendered inside the note, above the body. Absent on notes made
   *  before titles existed — the floating label then still names the note. */
  title?: string
  text: string
  color: string // Background hex color (e.g., "#fef3c7")
  textColor: string // Text hex color (e.g., "#000000")
  width: number
  height: number
  fontSize: "sm" | "base" | "lg" | "xl"
  bold: boolean
  italic: boolean
  /** `"start"` (the default) follows the text's own direction. A stored
   *  `"left"` without `alignmentChosen` is the OLD default and renders as
   *  `"start"` too (see `components/nodes/sticky-note-alignment.ts`). */
  alignment: "start" | "left" | "center" | "right"
  /** `true` once the user picked an alignment in the note's toolbar — the only
   *  way to tell a deliberate Left from the old `"left"` default. Absent on
   *  notes nobody aligned by hand. */
  alignmentChosen?: boolean
}

// --- Group + Collect Node Data ---

export interface GroupNodeData {
  [key: string]: unknown
  label: string
  /** Frame tint, from NODE_COLORS (same palette as sticky notes). The label
   *  above the frame renders as a solid banner in this color, so a group
   *  reads as a titled section of the canvas. Undefined = the neutral frame. */
  color?: string
}

export interface CollectNodeData {
  [key: string]: unknown
  label: string
  order: string[]
}

// --- Teleporter Node Data ---

export const TELEPORTER_CHANNEL_COLORS = [
  "#f59e0b", // A = amber
  "#10b981", // B = emerald
  "#8b5cf6", // C = violet
  "#ef4444", // D = red
  "#06b6d4", // E = cyan
  "#ec4899", // F = pink
] as const

export type TeleportSendData = {
  [key: string]: unknown
  label: string
  channel: string
  channelColor: string
  result?: string
}

export type TeleportReceiveData = {
  [key: string]: unknown
  label: string
  channel: string
  channelColor: string
  result?: string
}

export const TELEPORTER_PAN_EVENT = "teleporter-pan-to"

export function isTeleportDefaultLabel(label: string, channel: string): boolean {
  return label === channel || label === `Send ${channel}` || label === `Recv ${channel}`
}

// --- Router Node Data ---

/** AND/OR condition bundle used by the router's conditional mode.
 *  When the group matches, every routeId is added to activeRoutes.
 *  Multiple groups union (deduped) — a route is active iff any group
 *  that activates it matches. */
export type RouterConditionGroup = {
  id: string
  conditions: FilterListCondition[]
  conditionLogic: "AND" | "OR"
  routeIds: string[]
}

export type RouterNodeData = {
  [key: string]: unknown
  label: string
  mode: "radio" | "checkbox" | "conditional"
  routes: Array<{ id: string; name: string; active: boolean }>
  /** Only used when mode === "conditional". */
  conditionGroups?: RouterConditionGroup[]
  // Execution result fields
  activeRoutes?: string[]
  routeOutputs?: Record<string, string | undefined>
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
}

// --- Reduce Node Data ---

/** Fan-in node that reduces N upstream branch results into a single output
 *  via a pluggable strategy. The strategy registry lives in
 *  `@nodaro/shared/reduce-strategy-registry`; v1 strategies: pick-best-llm,
 *  concat, first-non-empty, count, vote, merge-json. `strategyConfig` shape
 *  is strategy-specific (e.g. `{ separator: "\n\n" }` for concat). */
export interface ReduceNodeData {
  [key: string]: unknown
  label: string
  /** Strategy id from the shared registry. */
  strategyId: ReduceStrategyId
  /** Strategy-specific config (e.g. `{ separator: "\n\n" }` for concat). */
  strategyConfig: Record<string, unknown>
  // Execution result fields
  result?: string
  /** Snapshot of the most recent execution's inputs (truncated — see executor). */
  lastInputs?: string[]
  /** Snapshot of the most recent execution's meta payload. */
  lastMeta?: ReduceMeta
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
}

// --- Scene Node Data ---

export interface SceneCharacterEntry {
  readonly assetId: string
  readonly mood: string
  readonly action: string
  readonly positionInFrame?: "left" | "center" | "right" | "foreground" | "background"
}

export interface SceneObjectEntry {
  readonly assetId: string
  readonly description?: string
}

export interface DialogueAudioResult {
  readonly url: string
  readonly jobId: string
  readonly voiceId: string
  readonly createdAt: string
}

export interface SceneDialogueEntry {
  readonly characterId?: string
  readonly characterName: string
  readonly text: string
  readonly emotion?: string
  readonly voiceId?: string
  readonly generatedAudioResults?: readonly DialogueAudioResult[]
  readonly activeAudioIndex?: number
}

export interface AudioAssignment {
  readonly handleId: string
  readonly sourceNodeId?: string
  readonly dialogueIndex?: number
  readonly role?: "dialogue" | "narration" | "background" | "sfx"
}

export interface SceneLocationEntry {
  readonly assetId: string
  readonly name?: string
  readonly isPrimary?: boolean
  readonly timeOfDay?: "dawn" | "morning" | "noon" | "afternoon" | "sunset" | "evening" | "night"
  readonly weather?: "clear" | "cloudy" | "rainy" | "stormy" | "foggy" | "snowy"
  readonly lighting?: "natural" | "artificial" | "dramatic" | "soft" | "harsh" | "backlit"
}

export type SceneNodeDataType = {
  [key: string]: unknown
  label: string
  sceneName: string
  sceneNumber: number
  duration: number
  summary: string
  characters: SceneCharacterEntry[]
  dialogue: SceneDialogueEntry[]
  locations: SceneLocationEntry[]
  timeOfDay: "dawn" | "morning" | "noon" | "afternoon" | "sunset" | "evening" | "night"
  weather: "clear" | "cloudy" | "rainy" | "stormy" | "foggy" | "snowy"
  lighting: "natural" | "artificial" | "dramatic" | "soft" | "harsh" | "backlit"
  objects: SceneObjectEntry[]
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:3" | "21:9" | "4:5"
  shotType: "extreme-wide" | "wide" | "medium-wide" | "medium" | "medium-close" | "close-up" | "extreme-close-up"
  cameraAngle: "eye-level" | "low-angle" | "high-angle" | "birds-eye" | "worms-eye" | "dutch"
  cameraMovement: "static" | "pan" | "tilt" | "dolly" | "tracking" | "crane" | "handheld" | "zoom"
  depthOfField: "deep" | "medium" | "shallow"
  lensType: "wide" | "normal" | "telephoto"
  mood: string[]
  colorPalette: string[]
  visualStyle: "realistic" | "cinematic" | "anime" | "cartoon" | "noir" | "vintage" | "fantasy" | "sci-fi"
  narration: string
  musicMood: string
  soundEffects: string[]
  transitionIn: "cut" | "fade" | "dissolve" | "wipe"
  transitionOut: "cut" | "fade" | "dissolve" | "wipe"
  directorNotes: string
  referenceUrls: string[]
  generatedPrompt: string
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  generatedResults: GeneratedResult[]
  activeResultIndex: number
  generatedImageUrl: string
  fieldMappings: FieldMappings
  sourceScriptNodeId: string
  sourceSceneIndex: number
  autoSyncWithScript: boolean
  audioAssignments: AudioAssignment[]
  videoProvider: string
  generatedVideoResults: GeneratedResult[]
  activeVideoResultIndex: number
  generatedVideoUrl: string
  videoExecutionStatus: "idle" | "running" | "completed" | "failed"
}

// --- Sub-Workflow Types ---

export interface SubWorkflowPort {
  readonly id: string
  readonly name: string
  readonly mediaType: "text" | "image" | "video" | "audio" | "any"
}

export type SubWorkflowInputData = {
  [key: string]: unknown
  label: string
  routeId: string
  ports: SubWorkflowPort[]
  /** Injected at runtime during sub-workflow execution — maps port ID to upstream output value */
  __injectedPortValues?: Record<string, string>
}

export type SubWorkflowOutputData = {
  [key: string]: unknown
  label: string
  routeId: string
  ports: SubWorkflowPort[]
  visibleOutputPortId: string
}

export interface SubWorkflowRouteSnapshot {
  readonly routeId: string
  readonly inputLabel: string
  readonly inputPorts: ReadonlyArray<SubWorkflowPort>
  readonly outputPorts: ReadonlyArray<SubWorkflowPort>
  readonly visibleOutputPortId: string
}

export type SubWorkflowData = {
  [key: string]: unknown
  label: string
  referencedWorkflowId: string
  referencedWorkflowName: string
  selectedRouteId: string
  routeSnapshot: SubWorkflowRouteSnapshot | null
  fieldMappings: Record<string, FieldMapping>
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  currentJobProgress?: number
  errorMessage?: string
  outputResults?: Record<string, string>
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
  subWorkflowProgress?: { currentNode: string; completed: number; total: number }
  viewMode?: string  // Defaults to "default" (Ports view) when undefined.
}

export type ComponentNodeData = {
  [key: string]: unknown
  label: string
  appSlug: string
  appVersionId: string
  pinnedVersion: number
  componentMetadata: ComponentMetadata
  exposedSettings: Record<string, unknown>
  outputResults?: Record<string, string>
  creatorName: string
  creatorId: string
  estimatedCredits: number
  /** `estimatedCredits` holds a metered LLM call's ESTIMATE (the listing's flag, charged its actual usage): shown `≈N`. */
  estimatedCreditsIsEstimate?: boolean
  executionStatus: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  generatedResults?: GeneratedResult[]
  activeResultIndex?: number
}

// --- Webhook Parameter Type (shared between trigger + output) ---

export type WebhookParam = {
  id: string
  name: string
  type: "text" | "imageUrl" | "videoUrl" | "audioUrl"
}

// --- Trigger Node Data Types ---

export type WebhookTriggerData = {
  [key: string]: unknown
  label: string
  webhookToken?: string
  webhookUrl?: string
  params: WebhookParam[]
}

export type ScheduleTriggerData = {
  [key: string]: unknown
  label: string
  /**
   * The schedule: rules read in `timezone`; the workflow runs whenever any
   * rule matches the current minute (model: `@nodaro/shared` schedule-rules).
   */
  rules?: ScheduleRule[]
  /** IANA timezone the rules are read in; UTC when missing. */
  timezone?: string
  /** Stop after this many runs; missing = unlimited. */
  maxExecutions?: number
  /**
   * Retry on failure: a scheduled run that fails is run again after
   * `afterMinutes`, up to `maxAttempts` times; `cheapLanesOnly` keeps the
   * model calls of the run (and its retries) that honour it off the
   * direct-vendor fallback (the node types that do are listed on the
   * Schedule Trigger's docs page). Missing = no retry (model:
   * `@nodaro/shared` schedule-retry).
   */
  retry?: ScheduleRetry
  /**
   * The switch. The schedule fires only while this is `true` — a new schedule
   * starts paused; saving alone never arms it.
   */
  active?: boolean
  /** @deprecated pre-rules schedule ("5m", or a preset cron) — converted to `rules` on the panel's first edit and on save. */
  interval?: string
  /** @deprecated pre-rules custom cron — converted to `rules` on the panel's first edit and on save. */
  cron?: string
}

export type TelegramTriggerData = {
  [key: string]: unknown
  label: string
  connectionId?: string
  chatIdFilter?: string
  messageTypeFilters?: string[]
  triggerId?: string
  isActive?: boolean
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
}

/**
 * Fires when a message arrives in a chosen chat of a Telegram account the
 * owner connected (Integrations → Telegram account). Cloud; the listening runs
 * in a private plugin. Projected on save only while `isActive` with an
 * account and at least one chat.
 */
export type TelegramAccountTriggerData = {
  [key: string]: unknown
  label: string
  accountId?: string
  /** Bot-API chat ids to listen to. */
  chatIds?: string[]
  /** Titles of the picked chats, for the card and panel only. */
  chatTitles?: Record<string, string>
  /** "text" or a media kind; empty = every type. */
  messageTypeFilters?: string[]
  /** Case-insensitive; any one of them in the text. */
  keywords?: string[]
  /** The owner's own messages from their other devices. */
  includeOutgoing?: boolean
  /**
   * Inbox mode: only the owner's own shares start a run — a post link (one
   * run per link) or a forwarded post — and every other message is ignored.
   * Fills the post outputs (`videoLink`, `postText`, `postLink`).
   */
  inboxMode?: boolean
  isActive?: boolean
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
}

/**
 * Telegram Reply: sends the run's text back to its OWNER on Telegram (Cloud;
 * the sending runs in a private plugin). There is no chat field: as the
 * account it writes under the post that started the run, or to the owner's
 * Saved Messages; as the bot it writes to the owner privately.
 */
export type TelegramAccountSendData = {
  [key: string]: unknown
  label: string
  /** "account" (default) or "bot" — @nodaro/shared TELEGRAM_SEND_AS. */
  sendAs?: string
  /**
   * The connected account. Needed in both modes: as the bot, its private
   * chat with the bot is where the message goes.
   */
  accountId?: string
  /** As the account: "reply" (default) under the post, or "saved" — TELEGRAM_SEND_DESTINATIONS. */
  destination?: string
  /** As the bot: which of the owner's bots (Integrations → Telegram); none = their default. */
  connectionId?: string
  /** Sent when nothing is wired into the text input. */
  text?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
}

export type TelegramChannelFeedData = {
  [key: string]: unknown
  label: string
  /** Public channel to read (@name, t.me/name, or bare id). */
  channel: string
  /** Max posts to emit per run (1–30). A backlog drains this many per run. */
  limit?: number
  /**
   * @deprecated The feed's position lives on the server (`node_cursors`): the
   * route reads and advances it from the workflow + node ids the run sends. A
   * value an older editor saved here is a one-shot seed the route accepts
   * until the node first runs with a saved workflow; the run then clears it.
   */
  lastSeenId?: number
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  /** The `text` handle: the posts' digest. */
  generatedText?: string
  /** The `json` handle: the posts the last run emitted, as the route returned them. */
  generatedJson?: TelegramChannelPost[]
  currentJobProgress?: number
}

/**
 * Save to Collection — one record per item that reaches `in`, into the
 * collection the node names. The record's own fields are mappable from an
 * upstream node or a `{Ref}`; left empty, they come from the item (a feed
 * post's text and link, an article's headline, …). The link field is named
 * `link`: node-data keys ending in `url` are locked by the Copilot's deny-list.
 */
export type CollectionWriteData = {
  [key: string]: unknown
  label: string
  /** The collection to save into (its id — the truth). */
  collectionId: string
  /** The collection's name as last seen, for the card. */
  collectionName?: string
  title: string
  text: string
  link: string
  dedupeKey: string
  fieldMappings: FieldMappings
  /** When the item is itself a collection record (a Read Collection row), mark THAT record used after the save — a queue's "done" step. */
  markSourceUsed?: boolean
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  /** The record the last run saved (the `json` handle). */
  generatedJson?: CollectionRecord
  /** Its headline (what a text consumer gets). */
  generatedText?: string
  lastOutcome?: CollectionWriteOutcome
  lastEvicted?: number
}

/**
 * Read Collection — the records a collection gained in the last N hours /
 * days, newest or oldest first, up to a limit: `json` the records (one per
 * list item on an "each" wire), `text` their digest.
 */
export type CollectionReadData = {
  [key: string]: unknown
  label: string
  collectionId: string
  collectionName?: string
  windowAmount: number
  windowUnit: CollectionReadWindowUnit
  limit: number
  order: CollectionReadOrder
  textFormat: CollectionDigestFormat
  /** Every record (default), only the ones not used yet, or only the used ones. */
  usage?: CollectionUsage
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The records the last run read (the `json` handle). */
  generatedJson?: CollectionRecord[]
  /** Their digest (the `text` handle), in the format the node was set to. */
  generatedText?: string
}

/**
 * Read Inspiration — the posts saved to the person's Inspiration library in a
 * period (by the day each was saved), optionally one platform and one tag.
 * Emits them the way Social Search does: `json` the posts, `text` their digest.
 */
export type InspirationReadData = {
  [key: string]: unknown
  label: string
  /** One platform, or "all". */
  platform: SocialPlatform | "all"
  /** Only saves carrying this tag; "" for any. */
  tag: string
  /** `window`: the last N hours or days. `day`: one calendar day. */
  period: SocialReadPeriod
  windowAmount: number
  windowUnit: CollectionReadWindowUnit
  /** The calendar day in day mode (YYYY-MM-DD). */
  day?: string
  /** The browser's timezone when the day was picked (IANA); the server reads the day in it. */
  timezone?: string
  limit: number
  order: CollectionReadOrder
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The posts the last run read (the `json` handle). */
  generatedJson?: SocialPost[]
  /** Their digest (the `text` handle). */
  generatedText?: string
}

/**
 * Read Competitor — a tracked brand's posts as its scans found them, by the
 * day each was published; optionally one platform and the brand's own posts
 * or the posts about it. Nodaro Cloud.
 */
export type CompetitorReadData = {
  [key: string]: unknown
  label: string
  competitorId: string
  /** Shown before the brand list arrives; the name is looked up live by id. */
  competitorName?: string
  platform: SocialPlatform | "all"
  role: CompetitorReadRole
  period: SocialReadPeriod
  windowAmount: number
  windowUnit: CollectionReadWindowUnit
  day?: string
  timezone?: string
  limit: number
  order: CollectionReadOrder
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  generatedJson?: SocialPost[]
  generatedText?: string
}

export interface GenerativePipelineNodeData {
  [key: string]: unknown
  label?: string
  story_prompt?: string
  target_duration_seconds?: number
  format?: PipelineFormat
  output_resolution?: "480p" | "720p" | "1080p" | "4K"
  mode?: PipelineMode
  /**
   * Phase 1D.2c-b-ii §3 — chooses how many frames the Video Critic samples from
   * each generated shot. Higher coverage = more credits per shot but better
   * motion-glitch detection. Defaults to "first_last" (2 frames per shot).
   */
  video_critic_frame_count?: VideoCriticFrameMode
  /** Lip-sync the film's spoken lines, each charged. Off unless true. */
  lipsync_enabled?: boolean
  // User-pinned models (forwarded to `pipelines.config` at create time so the
  // backend resolver — `resolvePipelineModel` in @nodaro/shared — picks them
  // up). All optional — leaving any of these blank reverts to "auto" (LLM
  // picks per shot for image/video, hardcoded sonnet-5-5 for script).
  // Types come from the shared allowlists so a workflow JSON with an
  // unknown id fails to typecheck instead of reaching the API.
  image_model?: PipelinePinnableImageModel
  video_model?: PipelinePinnableVideoModel
  script_llm?: PipelinePinnableScriptLlm
  /** Optional per-stage overrides — each key constrained to its kind's allowlist. */
  stage_models?: {
    characters_image?: PipelinePinnableImageModel
    locations_image?: PipelinePinnableImageModel
    objects_image?: PipelinePinnableImageModel
    scene_keyframes_image?: PipelinePinnableImageModel
    shots_video?: PipelinePinnableVideoModel
    script_llm?: PipelinePinnableScriptLlm
  }
  // Server-side runtime fields (read-only on the canvas):
  pipeline_id?: string
  status?: "queued" | "running" | "awaiting_approval" | "completed" | "failed" | "cancelled"
  current_stage?: string | null
}

/**
 * Phase 1B.2 SceneNode data shape — extends the shared `SceneNodeData`
 * schema from `@nodaro/shared` (which is what the Scene Director emits and
 * what the orchestrator persists on `pipeline_entities.metadata`) with the
 * React Flow-specific fields the canvas needs.
 *
 * This is the data shape for the pipeline-managed scene node, registered
 * under the canonical React Flow node type `"scene"` (its row in
 * NodeDataByType, below). The row also names the legacy `SceneNodeDataType`
 * (above), which the script's scene expansion still makes over this type's
 * defaults (`scene-story-handlers.ts`), until a follow-up cleanup removes it.
 *
 * Imported from `@nodaro/shared` with an alias because the local
 * `SceneNodeData` (below, every node type's data) shadows the same name.
 */
export type SceneNodeFrontendData = SharedSceneNodeData & {
  [key: string]: unknown
  label?: string
  /**
   * Canonical pointer to the parent pipeline. Populated by canvas-materializer
   * when the scene node is created from a pipeline_entity row; absent on
   * scene nodes that pre-date the §6.11 helper wiring. The §6.11 helper
   * buttons require both `pipeline_id` and `pipeline_entity_id` to be set
   * before they're enabled.
   */
  pipeline_id?: string
  pipeline_entity_id?: string
  pipeline_owned?: boolean
  /** Phase 1B.4 — see `@nodaro/shared/pipeline-state-types`. */
  pipeline_state?: PipelineState
  /** Phase 1B.4 — flipped to true by the backend cascade-staleness trigger
   *  (migration 131) when an upstream entity's main asset changes. */
  is_stale?: boolean
  /** Per-node view-mode override (defaults to "storyboard" in 1B.2; user can flip). */
  view_mode?: "default" | "storyboard" | "video" | "scripting"
}

// --- Node data by type ---
//
// The one place a node's `data` is tied to its `type`: every type the editor
// knows has exactly one row, and the editor's type and data unions are read
// from it (SceneNodeType, SceneNodeData). The legacy rows are here; a node
// unit's row is generated beside its manifest (UnitNodeDataByType,
// _generated/definitions.ts), so no unit id is written in this file (G2).
// From the map come the typed node (WorkflowNodeOf / AnyWorkflowNode, whose
// `switch (node.type)` narrows `node.data`) and the config panel's dispatch
// (each panel handed its own type's data). A new legacy type is a row here.
export interface LegacyNodeDataByType {
  "text-prompt": TextPromptData
  /** Either shape: load normalizes a legacy `items` list (list-loop-migration.ts), but a node that skipped it (an agent's or an import's JSON) still carries it; LoopConfig reads both. */
  "list": ListNodeData | LoopNodeData
  /** @deprecated alias of "list", renamed on load (list-loop-migration.ts): the shape a save may still carry. */
  "loop": ListNodeData | LoopNodeData
  "upload-image": UploadImageData
  "upload-video": UploadVideoData
  "upload-audio": UploadAudioData
  "rss-feed": RSSFeedData
  "youtube-video": YouTubeVideoData
  "web-scrape": WebScrapeNodeData
  "site-capture": SiteCaptureNodeData
  "meta-ads-scrape": MetaAdsScrapeNodeData
  "instagram-scrape": InstagramScrapeNodeData
  "social-search": SocialSearchNodeData
  "reference-audio": ReferenceAudioData
  "tone": ToneData
  "style-guide": StyleGuideData
  "provider": ProviderData
  "scene-count": SceneCountData
  "duration": DurationData
  "aspect-ratio": AspectRatioData
  "motion": MotionData
  "camera-motion": CameraMotionData
  "transition": TransitionData
  "character-fx": CharacterFxData
  "character-motion": CharacterMotionData
  "framing": FramingData
  "lens": LensData
  "camera-format": CameraFormatData
  "lighting": LightingData
  "color-look": ColorLookData
  "atmosphere": AtmosphereData
  "action-fx": ActionFxData
  "style": StyleData
  "setting": SettingData
  "loop-subject": LoopSubjectData
  "person": PersonData
  "mood": MoodData
  "photographer": PhotographerData
  "aesthetic": AestheticData
  "era": EraData
  "pose": PoseData
  "styling": StylingData
  "material": MaterialData
  "animal": AnimalData
  "vehicle": VehicleData
  "weapon": WeaponData
  "furniture": FurnitureData
  "photo-genre": PhotoGenreData
  "backdrop": BackdropData
  "held-prop": HeldPropData
  "temporal": TemporalData
  "exposure-settings": ExposureSettingsData
  "render-quality": RenderQualityData
  "composition-effects": CompositionEffectsData
  "post-process-effects": PostProcessEffectsData
  "generate-script": GenerateScriptData
  "generate-image": GenerateImageData
  "modify-image": ModifyImageData
  "upscale-image": UpscaleImageData
  "remove-background": RemoveBackgroundData
  "image-to-video": ImageToVideoData
  "video-to-video": VideoToVideoData
  "switchx": SwitchXData
  "video-retake": VideoRetakeData
  "text-to-video": TextToVideoData
  "generate-video": GenerateVideoNodeData
  "generate-video-pro": GenerateVideoProNodeData
  "edit-video-pro": EditVideoProNodeData
  "video-sfx": VideoSfxNodeData
  "video-mask": VideoMaskNodeData
  "text-to-speech": TextToSpeechData
  "qa-check": QACheckData
  "image-critic": ImageCriticData
  "generate-music": GenerateMusicData
  "text-to-audio": TextToAudioData
  "suno-voice": SunoVoiceData
  "suno-generate": SunoGenerateData
  "suno-cover": SunoCoverData
  "suno-extend": SunoExtendData
  "suno-lyrics": SunoLyricsData
  "suno-separate": SunoSeparateData
  "suno-music-video": SunoMusicVideoData
  "suno-mashup": SunoMashupData
  "suno-replace-section": SunoReplaceSectionData
  "suno-style-boost": SunoStyleBoostData
  "suno-add-instrumental": SunoAddInstrumentalData
  "suno-add-vocals": SunoAddVocalsData
  "suno-convert-wav": SunoConvertWavData
  "suno-upload-extend": SunoUploadExtendData
  "transcribe": TranscribeData
  "image-to-text": ImageToTextData
  "describe-to-picker": DescribeToPickerData
  "audio-isolation": AudioIsolationData
  "audio-separation": AudioSeparationData
  "text-to-dialogue": TextToDialogueData
  "voice-changer": VoiceChangerData
  "voice-changer-pro": VoiceChangerProData
  "dubbing": DubbingData
  "voice-remix": VoiceRemixData
  "voice-design": VoiceDesignData
  "forced-alignment": ForcedAlignmentData
  "video-analysis": VideoAnalysisNodeData
  "video-audit": VideoAuditNodeData
  "combine-videos": CombineVideosData
  "apply-edl": ApplyEdlData
  "speaker-view": SpeakerViewData
  "edit-plan": EditPlanNodeData
  "camera-switch": CameraSwitchNodeData
  "speaker-frames": SpeakerFramesNodeData
  "content-recipe": ContentRecipeNodeData
  "content-ideas": ContentIdeasNodeData
  "ugc-creator": UgcCreatorData
  "ugc-script": UgcScriptData
  "ugc-clips": UgcClipsData
  "ugc-clip": UgcClipData
  "ugc-cards": UgcCardsData
  "ugc-finish-clips": UgcFinishClipsData
  "image-collage": ImageCollageData
  "image-overlay": ImageOverlayData
  "assemble-narrated-video": AssembleNarratedVideoData
  "merge-video-audio": MergeVideoAudioData
  "replace-audio": ReplaceAudioNodeData
  "still-to-video": StillToVideoData
  "slideshow": SlideshowData
  "add-captions": AddCaptionsData
  "resize-video": ResizeVideoData
  "social-media-format": SocialMediaFormatData
  "trim-audio": TrimAudioData
  "split-media": SplitMediaData
  "extract-audio": ExtractAudioData
  "silence-detect": SilenceDetectNodeData
  "audio-sync": AudioSyncNodeData
  "mix-audio": MixAudioData
  "combine-audio": CombineAudioData
  "adjust-volume": AdjustVolumeData
  "pitch-tempo": PitchTempoData
  "audio-fx": AudioFxData
  "trim-video": TrimVideoData
  "extract-frame": ExtractFrameData
  "video-composer": VideoComposerData
  "after-effects": AfterEffectsData
  "lottie-overlay": LottieOverlayData
  "3d-title": ThreeDTitleData
  "generate-3d-scene": Generate3DSceneData
  "edit-3d-scene": Edit3DSceneData
  "pro-3d-render": Pro3DRenderData
  "motion-graphics": MotionGraphicsData
  "composite": CompositeData
  "render-video": RenderVideoData
  "speed-ramp": SpeedRampData
  "loop-video": LoopVideoData
  "fade-video": FadeVideoData
  "mask-composite": MaskCompositeData
  "video-overlay": VideoOverlayData
  "transcode-video": TranscodeVideoData
  "manual-edit": ManualEditData
  "lip-sync": LipSyncData
  "speech-to-video": SpeechToVideoData
  "ai-avatar": AiAvatarData
  "cinematic-avatar": CinematicAvatarData
  "motion-transfer": MotionTransferData
  "video-upscale": VideoUpscaleData
  "video-depth": VideoDepthData
  "extend-video": ExtendVideoData
  "face-swap": FaceSwapData
  "generate-mask": GenerateMaskData
  "paint-mask": PaintMaskData
  "save-to-storage": SaveToStorageData
  "webhook-output": WebhookOutputData
  /** Either shape (decided 2026-11-30): a scene the Scene Director plans, or the legacy scene Expand Storyboard and the script's "create scene node" still make (SceneNodeDataType, laid over this type's defaults). A scene saved before those defaults may carry the legacy fields alone. */
  "scene": SceneNodeFrontendData | SceneNodeDataType
  "character": CharacterNodeData
  "face": FaceNodeData
  "object": ObjectNodeData
  "creature": CreatureNodeData
  "location": LocationNodeData
  "llm-chat": LLMChatData
  "combine-text": CombineTextNodeData
  "split-text": SplitTextData
  "extract-field": ExtractFieldNodeData
  "json-process": JsonProcessNodeData
  "filter-list": FilterListNodeData
  "deduplicate": DeduplicateNodeData
  "merge-lists": MergeListsNodeData
  "sort-list": SortListNodeData
  "selector": SelectorNodeData
  "preview": PreviewNodeData
  "sticky-note": StickyNoteData
  "group": GroupNodeData
  "collect": CollectNodeData
  "teleport-send": TeleportSendData
  "teleport-receive": TeleportReceiveData
  "router": RouterNodeData
  "reduce": ReduceNodeData
  "sub-workflow-input": SubWorkflowInputData
  "sub-workflow-output": SubWorkflowOutputData
  "sub-workflow": SubWorkflowData
  "webhook-trigger": WebhookTriggerData
  "schedule-trigger": ScheduleTriggerData
  "instagram-post": SocialPostData
  "tiktok-post": SocialPostData
  "youtube-upload": SocialPostData
  "linkedin-post": SocialPostData // gitleaks:allow — a node type name, not a credential
  "x-post": SocialPostData
  "facebook-post": SocialPostData
  "telegram-post": SocialPostData
  "publish-social": SocialPostData
  "telegram-trigger": TelegramTriggerData
  "telegram-account-trigger": TelegramAccountTriggerData
  "telegram-account-send": TelegramAccountSendData
  "telegram-channel-feed": TelegramChannelFeedData
  "collection-write": CollectionWriteData
  "collection-read": CollectionReadData
  "inspiration-read": InspirationReadData
  "competitor-read": CompetitorReadData
  "component": ComponentNodeData
  "music-genre": MusicGenreData
  "music-mood": MusicMoodData
  "instrumentation": InstrumentationData
  "voice-character": VoiceCharacterData
  "voice-delivery": VoiceDeliveryData
  "generative-pipeline": GenerativePipelineNodeData
  "reference-sheet": ReferenceSheetData
  "reference-board": ReferenceBoardData
}
export interface NodeDataByType extends LegacyNodeDataByType, UnitNodeDataByType {}
export type { UnitNodeDataByType }

/** Every node type the editor knows: a key of NodeDataByType. */
export type SceneNodeType = keyof NodeDataByType
/** The data of a node of any type the editor knows: a value of NodeDataByType. */
export type SceneNodeData = NodeDataByType[SceneNodeType]

/**
 * The units' half of the map holds exactly the units' types, and no type has a
 * row in both halves. Each fails typecheck at this line, naming the type. A
 * unit with no types.ts would have no row; gen:units refuses one.
 */
type NodeDataByTypeCovers<
  UnitWithoutRow extends never = Exclude<UnitNodeType, keyof UnitNodeDataByType>,
  RowWithoutUnit extends never = Exclude<keyof UnitNodeDataByType, UnitNodeType>,
  RowInBothHalves extends never = Extract<keyof LegacyNodeDataByType, keyof UnitNodeDataByType>,
> = [UnitWithoutRow, RowWithoutUnit, RowInBothHalves]
export type NodeDataByTypeChecked = NodeDataByTypeCovers

/** React Flow's node fields, without the two this file ties together. */
export type WorkflowNodeBase = Omit<Node<Record<string, unknown>, SceneNodeType>, "type" | "data">
/** A node of the type `K`, its data that type's (NodeDataByType). */
export interface WorkflowNodeOf<K extends SceneNodeType> extends WorkflowNodeBase {
  type: K
  data: NodeDataByType[K]
}
/** A node of any of the types `T`, its data tied to its type: `switch (node.type)` narrows `node.data`. */
export type WorkflowNodeIn<T extends SceneNodeType> = { [K in T]: WorkflowNodeOf<K> }[T]
/** A node of any type the editor knows, its data tied to its type. */
export type AnyWorkflowNode = WorkflowNodeIn<SceneNodeType>

export type WorkflowNode = AnyWorkflowNode
export type WorkflowEdge = Edge

export interface NodeTypeDefinition {
  readonly type: SceneNodeType
  readonly label: string
  readonly category: NodeCategory
  /**
   * Never a price here. A node's credits are single-sourced in the backend:
   * the price table (`STATIC_CREDIT_COSTS` in `backend/src/ee/billing/credits.ts`,
   * seeded into `model_pricing`) re-priced to what a run is charged, served by
   * `GET /v1/credits/model-cost` (`useModelCredits`) and `GET /v1/nodes`
   * (`NODE_REGISTRY`). A hand-typed figure here drifted from the charged price
   * for 92 of 224 nodes before it was removed; `node-definitions-no-credit-cost.test.ts`
   * keeps it out.
   */
  readonly creditCost?: never
  readonly inputs: ReadonlyArray<string>
  readonly outputs: ReadonlyArray<string>
  readonly defaultData: SceneNodeData
  readonly width?: number
  readonly height?: number
  readonly exposableFields?: ReadonlyArray<ExposableField>
  readonly exposableOutputs?: ReadonlyArray<ExposableOutput>
  /** When true, node auto-executes on config change or upstream completion (zero-cost inline nodes only). */
  readonly autoExecute?: boolean
}

/**
 * A definition whose `defaultData` is its own type's data (NodeDataByType): a
 * required field the default leaves out, or a value of the wrong type, fails
 * at that entry. Write each default as a plain literal: an `as X` would turn
 * the check back off, and gen:skills reads a plain literal or an `as`, never a
 * `satisfies`. So a field the default does not set is optional in its type.
 */
export type NodeTypeDefinitionOf<K extends SceneNodeType> = Omit<NodeTypeDefinition, "type" | "defaultData"> & {
  readonly type: K
  readonly defaultData: NodeDataByType[K]
}
/** A definition of any type the editor knows, its default checked against that type's data. */
type TypedNodeTypeDefinition = { [K in SceneNodeType]: NodeTypeDefinitionOf<K> }[SceneNodeType]

// The hand-written definitions of every node that is not yet a unit — a
// burn-down (tools/units/legacy-nodes.json lists its types; it only shrinks).
// gen:skills and the G1 guard read this literal textually: keep it a literal.
const LEGACY_NODE_DEFINITIONS: ReadonlyArray<TypedNodeTypeDefinition> = [
  // Input
  {
    type: "text-prompt",
    label: "Text",
    category: "input",
    inputs: ["in"],
    outputs: ["prompt"],
    defaultData: { label: "Text", text: "", variables: {} },
  },
  {
    type: "list",
    label: "List",
    category: "input",
    inputs: ["in"],
    outputs: [],
    defaultData: { label: "List", columns: [{ id: "default", name: "Items", handleId: "col_default", type: "text" }], rows: [[""]], fieldMappings: {} },
  },
  {
    type: "upload-image",
    label: "Upload Image",
    category: "input",
    inputs: ["in"],
    outputs: ["image"],
    defaultData: { label: "Upload Image", assetId: "", url: "" },
  },
  {
    type: "upload-video",
    label: "Upload Video",
    category: "input",
    inputs: ["in"],
    outputs: ["video"],
    defaultData: { label: "Upload Video", assetId: "", url: "" },
  },
  {
    type: "upload-audio",
    label: "Upload Audio",
    category: "input",
    inputs: ["in"],
    outputs: ["audio"],
    defaultData: { label: "Upload Audio", assetId: "", url: "" },
  },
  {
    type: "rss-feed",
    label: "RSS Feed",
    category: "input",
    inputs: ["in"],
    outputs: ["content"],
    defaultData: { label: "RSS Feed", feedUrl: "", itemIndex: 0, extractFields: ["title", "description"] },
  },
  {
    type: "youtube-video",
    label: "Video URL",
    category: "input",
    inputs: ["in"],
    outputs: ["video"],
    defaultData: { label: "Video URL", youtubeUrl: "", videoId: "", title: "", thumbnailUrl: "" },
  },
  {
    type: "web-scrape",
    label: "Web Scrape",
    category: "input",
    inputs: ["in"],
    outputs: ["json"],
    defaultData: { label: "Web Scrape", actor: "google-search", query: "" },
  },
  {
    type: "site-capture",
    label: "Site Capture",
    category: "input",
    inputs: ["in"],
    outputs: ["image", "json"],
    defaultData: { label: "Site Capture", url: "", maxStills: 8 },
  },
  {
    type: "meta-ads-scrape",
    label: "Meta Ads",
    category: "input",
    inputs: ["in"],
    outputs: ["json", "text", "image", "video"],
    defaultData: { label: "Meta Ads", mode: "search", query: "", count: 20, period: "30d", activeStatus: "active", countryCode: "ALL" },
  },
  {
    type: "instagram-scrape",
    label: "Instagram",
    category: "input",
    inputs: ["in"],
    outputs: ["json", "text", "image", "video"],
    defaultData: { label: "Instagram", mode: "profile", targets: "", count: 20, period: "30d" },
  },
  {
    type: "social-search",
    label: "Social Search",
    category: "input",
    inputs: ["in"],
    outputs: ["json", "text"],
    defaultData: { label: "Social Search", platform: "tiktok", mode: "keyword", query: "", count: 20, period: "month", sort: "relevance", pickTop: 5 },
  },
  {
    type: "reference-audio",
    label: "Reference Audio",
    category: "input",
    inputs: ["in"],
    outputs: ["audio"],
    defaultData: { label: "Reference Audio", sourceType: "youtube", youtubeUrl: "", uploadedFileUrl: "", directUrl: "", videoTitle: "", videoThumbnail: "", videoDuration: "", extractedAudioUrl: "", extractionStatus: "idle" },
  },
  {
    type: "webhook-trigger",
    label: "Webhook Trigger",
    category: "input",
    inputs: [],
    outputs: ["payload"],
    defaultData: { label: "Webhook Trigger", params: [] },
  },
  {
    type: "schedule-trigger",
    label: "Schedule Trigger",
    category: "input",
    inputs: [],
    outputs: ["payload"],
    // One quiet rule and the switch OFF: a schedule is configured the moment
    // it is placed (so the card and the panel have something to show) and
    // runs nothing until somebody turns it on.
    defaultData: {
      label: "Schedule Trigger",
      rules: [{ id: "rule-1", kind: "days", every: 1, hour: 9, minute: 0 }],
      active: false,
    },
  },
  // Parameter
  {
    type: "tone",
    label: "Tone",
    category: "parameter",
    inputs: ["in"],
    outputs: ["tone"],
    defaultData: { label: "Tone", tone: "" },
  },
  {
    type: "style-guide",
    label: "Style Guide",
    category: "parameter",
    inputs: ["in"],
    outputs: ["style"],
    defaultData: { label: "Style Guide", text: "" },
  },
  {
    type: "provider",
    label: "Provider",
    category: "parameter",
    inputs: ["in"],
    outputs: ["provider"],
    // The video default (DEFAULT_VIDEO_PROVIDER, written out: gen-skills parses
    // this file textually): Generate Video / Generate Video Pro are the nodes a
    // Provider drives through their Settings input.
    defaultData: { label: "Provider", category: "video", provider: "seedance-2-fast" },
  },
  {
    type: "scene-count",
    label: "Scene Count",
    category: "parameter",
    inputs: ["in"],
    outputs: ["count"],
    defaultData: { label: "Scene Count", count: 5 },
  },
  {
    type: "duration",
    label: "Duration",
    category: "parameter",
    inputs: ["in"],
    outputs: ["duration"],
    defaultData: { label: "Duration", seconds: 60 },
  },
  {
    type: "aspect-ratio",
    label: "Aspect Ratio",
    category: "parameter",
    inputs: ["in"],
    outputs: ["ratio"],
    defaultData: { label: "Aspect Ratio", ratio: "16:9" },
  },
  {
    type: "motion",
    label: "Motion",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Motion", motion: "moderate" },
  },
  {
    type: "camera-motion",
    label: "Camera Motion",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Camera Motion", cameraMotion: "static" },
  },
  {
    type: "transition",
    label: "Transition",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Transition",
      transition: "auto",
      position: "auto",
      duration: "auto",
      intensity: "auto",
    },
  },
  {
    type: "character-fx",
    label: "Character FX",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Character FX",
      characterFx: "auto",
      position: "auto",
      duration: "auto",
      intensity: "auto",
    },
  },
  {
    type: "character-motion",
    label: "Character Motion",
    category: "parameter",
    inputs: ["target", "partner"],
    outputs: ["out"],
    defaultData: {
      label: "Character Motion",
      characterMotion: "auto",
      position: "auto",
      pace: "auto",
    },
  },
  {
    type: "framing",
    label: "Framing",
    category: "parameter",
    inputs: ["in", "picker-json"],
    outputs: ["out"],
    defaultData: { label: "Framing", shotSize: "wide-shot" },
  },
  {
    type: "lens",
    label: "Lens",
    category: "parameter",
    inputs: ["in", "picker-json"],
    outputs: ["out"],
    defaultData: { label: "Lens", lens: "normal-50mm" },
  },
  {
    type: "camera-format",
    label: "Camera / Film Stock",
    category: "parameter",
    inputs: ["in", "picker-json"],
    outputs: ["out"],
    defaultData: { label: "Camera / Film Stock", cameraFormat: "35mm-film" },
  },
  {
    type: "lighting",
    label: "Lighting",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Lighting", timeOfDay: "noon" },
  },
  {
    type: "color-look",
    label: "Color / Look",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Color / Look", colorLook: "warm" },
  },
  {
    type: "atmosphere",
    label: "Atmosphere",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Atmosphere", atmosphere: "clear" },
  },
  {
    type: "action-fx",
    label: "Action FX",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Action FX", actionFx: undefined },
  },
  {
    type: "style",
    label: "Style",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Style", style: "cinematic" },
  },
  {
    type: "setting",
    label: "Setting",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Setting", setting: "forest" },
  },
  {
    type: "loop-subject",
    label: "Loop Subject",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Loop Subject", loopSubject: "tunnel" },
  },
  {
    type: "music-genre",
    label: "Music Genre",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Music Genre", ...MUSIC_GENRE_DEFAULT_DATA },
  },
  {
    type: "music-mood",
    label: "Music Mood",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Music Mood", ...MUSIC_MOOD_DEFAULT_DATA },
  },
  {
    type: "instrumentation",
    label: "Instrumentation",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Instrumentation", ...INSTRUMENTATION_DEFAULT_DATA },
  },
  {
    type: "voice-character",
    label: "Voice Character",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Voice Character", ...VOICE_CHARACTER_DEFAULT_DATA },
  },
  {
    type: "voice-delivery",
    label: "Voice Delivery",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Voice Delivery", ...VOICE_DELIVERY_DEFAULT_DATA },
  },
  {
    type: "person",
    label: "Person",
    category: "parameter",
    inputs: ["picker-json"],
    outputs: ["out"],
    defaultData: { label: "Person", type: "stylish-influencer", age: "age-early-20s", maxItemsPerRow: 2 },
  },
  {
    type: "mood",
    label: "Mood",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Mood", mood: "calm" },
  },
  {
    type: "photographer",
    label: "Photographer / Artist Style",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Photographer", photographer: "tim-walker" },
  },
  {
    type: "aesthetic",
    label: "Aesthetic / Microtrend",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Aesthetic", aesthetic: "y2k" },
  },
  {
    type: "era",
    label: "Era / Period",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Era", era: "1990s-mall" },
  },
  {
    type: "pose",
    label: "Pose",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Pose", pose: "standing-upright" },
  },
  {
    type: "styling",
    label: "Styling",
    category: "parameter",
    inputs: ["in", "picker-json"],
    outputs: ["out"],
    defaultData: { label: "Styling", makeup: "makeup-natural", maxItemsPerRow: 2 },
  },
  {
    type: "material",
    label: "Material",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Material", material: "silk" },
  },
  {
    type: "animal",
    label: "Animal",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Animal", animal: "dog-golden-retriever" },
  },
  {
    type: "vehicle",
    label: "Vehicle",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Vehicle", vehicle: "sedan" },
  },
  {
    type: "weapon",
    label: "Weapon",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Weapon", weapon: "katana" },
  },
  {
    type: "furniture",
    label: "Furniture",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Furniture", furniture: "sofa" },
  },
  {
    type: "photo-genre",
    label: "Photo Genre",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Photo Genre", photoGenre: "fashion-editorial" },
  },
  {
    type: "backdrop",
    label: "Backdrop",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Backdrop", backdrop: "white-seamless" },
  },
  {
    type: "held-prop",
    label: "Held Prop",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Held Prop", heldProp: "smartphone" },
  },
  {
    type: "temporal",
    label: "Temporal",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Temporal", temporalSpeed: "real-time" },
  },
  {
    type: "exposure-settings",
    label: "Exposure Settings",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Exposure Settings", aperture: "aperture-f1-4", maxItemsPerRow: 2 },
  },
  {
    type: "render-quality",
    label: "Render Quality",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Render Quality", renderQuality: "raytracing" },
  },
  {
    type: "composition-effects",
    label: "Composition Effects",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Composition Effects", compositionEffect: "none" },
  },
  {
    type: "post-process-effects",
    label: "Post-Process Effects",
    category: "parameter",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Post-Process Effects", postProcess: "vignette-soft" },
  },
  // AI
  {
    type: "generate-script",
    label: "Generate Script",
    category: "ai",
    inputs: ["prompt", "field-tone", "field-styleGuide", "field-sceneCount", "field-targetLength"],
    outputs: ["scenes", "images", "dialogue", "music", "sfx", "characters", "locations"],
    defaultData: { label: "Generate Script", provider: "gemini", model: "gemini-2.5-flash", sceneCount: 5, styleGuide: "", structure: "freeform", tone: "", targetLength: 60, fieldMappings: {} },
  },
  {
    type: "generate-image",
    label: "Generate Image",
    category: "ai",
    inputs: ["prompt", "negative", "references", "videoReference", "assets", "elements", "look", "settings"],
    outputs: ["image"],
    width: 220,
    defaultData: { label: "Generate Image", prompt: "", provider: "gpt-image-2", style: "", aspectRatio: "16:9", negativePrompt: "", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "image" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: IMAGE_GEN_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
      {
        key: "aspectRatio", label: "Aspect Ratio", type: "aspect-ratio" as const,
        options: [
          { value: "1:1", label: "1:1 (Square)" },
          { value: "16:9", label: "16:9 (Landscape)" },
          { value: "9:16", label: "9:16 (Portrait)" },
          { value: "4:3", label: "4:3" },
          { value: "3:4", label: "3:4" },
          { value: "3:2", label: "3:2" },
          { value: "2:3", label: "2:3" },
          { value: "5:4", label: "5:4" },
          { value: "4:5", label: "4:5" },
          { value: "21:9", label: "21:9 (Ultra-wide)" },
        ],
      },
      {
        key: "quality", label: "Quality", type: "select" as const,
        options: [
          { value: "medium", label: "Medium (Balanced)" },
          { value: "high", label: "High (Detailed)" },
          { value: "basic", label: "Basic (2K)" },
        ],
      },
      { key: "negativePrompt", label: "Negative Prompt", type: "text" as const },
      {
        key: "style", label: "Style", type: "select" as const,
        options: [{ value: "__none__", label: "None" }, ...IMAGE_STYLE_PRESETS.map(s => ({ value: s.value, label: s.label }))],
      },
    ],
  },
  {
    type: "modify-image",
    label: "Modify Image",
    category: "ai",
    inputs: ["image", "mask", "videoReference", "cinematography"],
    outputs: ["image"],
    width: 260,
    defaultData: {
      label: "Modify Image",
      prompt: "",
      provider: "gpt-image-2-6-flare-i2i" as ModifyImageProvider,
      negativePrompt: "",
      fieldMappings: {},
    },
    exposableOutputs: [{ key: "out", label: "Modified Image", outputType: "image" as const }],
    exposableFields: [
      { key: "provider", label: "Model", type: "select" as const, options: MODIFY_IMAGE_MODELS.map((m) => ({ value: String(m.value), label: m.label })) },
    ],
  },
  {
    type: "upscale-image",
    label: "Upscale Image",
    category: "ai",
    inputs: ["image"],
    outputs: ["image"],
    width: 220,
    defaultData: {
      label: "Upscale Image",
      provider: "recraft-upscale" as UpscaleImageProvider,
      fieldMappings: {},
    },
    exposableOutputs: [{ key: "out", label: "Upscaled Image", outputType: "image" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const, options: UPSCALE_IMAGE_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
    ],
  },
  {
    type: "remove-background",
    label: "Remove Background",
    category: "ai",
    inputs: ["image"],
    outputs: ["image"],
    width: 220,
    defaultData: {
      label: "Remove Background",
      fieldMappings: {},
    },
    exposableOutputs: [{ key: "out", label: "Image (No BG)", outputType: "image" as const }],
  },
  {
    type: "image-to-video",
    label: "Image to Video",
    category: "ai",
    width: 220,
    inputs: ["startFrame", "endFrame", "audio"],
    outputs: ["video"],
    defaultData: { label: "Image to Video", provider: "seedance-2-fast", duration: 4, prompt: "", negativePrompt: "", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: VIDEO_GEN_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
    ],
  },
  {
    type: "generate-video",
    label: "Generate Video",
    category: "ai",
    width: 220,
    // Mirrors GENERATE_VIDEO_INPUT_HANDLES (the handle set the node renders) so
    // every input is offered as a connection candidate; kept in lockstep by the
    // drift test in enumerate-connection-options.test.ts.
    inputs: ["prompt", "negative", "startFrame", "endFrame", "imageReferences", "videoReferences", "audioReferences", "assets", "elements", "look", "settings"],
    outputs: ["video"],
    // duration is the literal DEFAULT_VIDEO_DURATION_SEC (the API's default):
    // gen-skills parses this file textually and cannot resolve a constant. At 5 s
    // a new node's first run billed Seedance 2 Fast's 8 s tier. Guarded by
    // generate-video-default-duration.test.ts.
    defaultData: { label: "Generate Video", provider: "seedance-2-fast", duration: 4, prompt: "", negativePrompt: "", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: VIDEO_GEN_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
    ],
  },
  {
    // Multi-segment Seedance-2-family stitch (see GenerateVideoProNodeData).
    // Cost is dynamic (segment count × per-second rate + fee-base — see
    // ee/billing/generate-video-pro-credits.ts).
    type: "generate-video-pro",
    label: "Generate Video Pro",
    category: "ai",
    inputs: ["prompt", "negative", "startFrame", "endFrame", "imageReferences", "videoReferences", "audio", "audioReferences", "assets", "elements", "look", "settings"],
    outputs: ["video"],
    defaultData: {
      label: "Generate Video Pro",
      provider: "seedance-2",
      prompt: "",
      ...GENERATE_VIDEO_PRO_DURATION_DEFAULT,
      segmentMode: "max",
      renderMethod: "keyframes",
      anchorMode: "start-only",
      plannerModel: "claude-fable-5",
      plannerMode: "auto",
      rollingRefs: true,
      audioTail: true,
      overlapAnchor: true,
      overlapAnchorMode: "last-frame",
      smartCutMode: "legacy-8x8",
      smartCutFramesPrev: 8,
      smartCutFramesNext: 8,
      injectLook: true,
      injectElements: true,
      aspectRatio: "adaptive",
      resolution: "720p",
      generateAudio: true,
      noBackgroundMusic: false,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: GVP_PROVIDERS.map((p) => ({ value: p.value, label: p.label })),
      },
      { key: "prompt", label: "Prompt", type: "text" as const },
      {
        // max mirrors GENERATE_VIDEO_PRO_MAX_DURATION_FALLBACK in
        // config-panels/video-configs.tsx. Can't import that constant here —
        // video-configs.tsx is a React component tree and this is a plain
        // data/types module (importing it would drag the whole config-panel
        // UI layer into every consumer of NODE_DEFINITIONS). Keep the two
        // numbers in sync by hand; the presentation-layer renderer
        // (presentation/config-field-renderer.tsx) imports the real constant.
        key: "duration", label: "Duration (seconds)", type: "slider" as const, min: 4, max: 120, step: 1,
        defaultValue: GENERATE_VIDEO_PRO_DURATION_DEFAULT.duration,
      },
      {
        key: "aspectRatio", label: "Aspect Ratio", type: "aspect-ratio" as const,
        options: getAspectRatiosForVideoModel("seedance-2"),
      },
      {
        key: "resolution", label: "Resolution", type: "select" as const,
        options: getVideoResolutionOptions("seedance-2") ?? [],
      },
      // A node saved without it generates audio (its panel shows it on; the run defaults it on).
      { key: "generateAudio", label: "Generate Audio", type: "toggle" as const, defaultValue: true },
      { key: "noBackgroundMusic", label: "No background music", type: "toggle" as const },
    ],
  },
  {
    // Span-replace sibling of Generate Video Pro (see EditVideoProNodeData).
    // Cost is dynamic (probe-at-reserve — see ee/billing/edit-video-pro-credits.ts).
    type: "edit-video-pro",
    label: "Edit Video Pro",
    category: "ai",
    inputs: ["video", "prompt", "imageReferences"],
    outputs: ["video"],
    defaultData: {
      label: "Edit Video Pro",
      provider: "seedance-2",
      mode: "replace",
      prompt: "",
      ...EDIT_VIDEO_PRO_SPAN_DEFAULTS,
      generateAudio: true,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: EVP_PROVIDERS.map((m) => ({ value: String(m.value), label: m.label })),
      },
      { key: "prompt", label: "Prompt", type: "text" as const },
      {
        key: "spanStart", label: "Span Start (seconds)", type: "slider" as const, min: 0, max: 120, step: 1,
        defaultValue: EDIT_VIDEO_PRO_SPAN_DEFAULTS.spanStart,
      },
      {
        // No static defaultValue: a missing end is EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC after the span START, so the
        // card's start is derived from the node's other field (presentation/helpers.ts `exposedFieldValue`).
        key: "spanEnd", label: "Span End (seconds)", type: "slider" as const, min: 4, max: 120, step: 1,
      },
      // A node saved without it generates audio (its panel shows it on; the run defaults it on).
      { key: "generateAudio", label: "Generate Audio", type: "toggle" as const, defaultValue: true },
    ],
  },
  {
    // Replicate mmaudio — synchronized SFX/foley for a video clip.
    // Duration-bucketed credit cost (10cr ≤15s → 110cr ≤300s pre-markup, ×versions).
    // Cost is computed at run-time by the route's `creditGuard.computeCredits`
    // (see `backend/src/routes/video-sfx.ts`) and surfaced via `useModelCredits()`.
    type: "video-sfx",
    label: "Video SFX",
    category: "ai",
    inputs: ["prompt", "negative", "video", "audioReferences"],
    outputs: ["video"],
    defaultData: {
      label: "Video SFX",
      provider: "replicate-mmaudio",
      versions: 1,
      prompt: "",
      negativePrompt: "music",
      cfgStrength: 4.5,
      numSteps: 25,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    // Hand-declared: the node draws its own toolbar (no quick strip). Bounds are the route's (routes/video-sfx.ts).
    exposableFields: [
      { key: "prompt", label: "Prompt", type: "text" as const },
      { key: "negativePrompt", label: "Negative Prompt", type: "text" as const },
      { key: "cfgStrength", label: "CFG strength", type: "slider" as const, min: 1, max: 10, step: 0.1, defaultValue: 4.5 },
      { key: "numSteps", label: "Inference steps", type: "slider" as const, min: 10, max: 50, step: 1, defaultValue: 25 },
    ],
  },
  {
    // SAM 3 text-prompted video segmentation → a black-and-white mask VIDEO.
    // Priced per clip length (`videoMaskCreditId`). Defaults spread from VIDEO_MASK_DEFAULTS (@nodaro/shared);
    // `video-mask-composite-defaults.test.ts` pins them to the route's defaults.
    type: "video-mask",
    label: "Video Mask",
    category: "ai",
    inputs: ["video", "prompt"],
    outputs: ["video"],
    defaultData: {
      label: "Video Mask",
      prompt: "",
      ...VIDEO_MASK_DEFAULTS,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Mask", outputType: "video" as const }],
  },
  {
    type: "video-to-video",
    label: "Video to Video",
    category: "ai",
    // Mirrors the handle set the node renders. `imageReferences` /
    // `audioReferences` are the CANONICAL ids (same as Generate Video), so the
    // shared REFERENCE_HANDLE_MAP / countRefModalityEdges route them into
    // referenceImageUrls / referenceAudioUrls with no v2v special-casing. Both
    // are Seedance-edit-lane only — getHandleConnectionLimit returns 0 (a dimmed
    // pip) for every route provider.
    inputs: ["video", "cinematography", "prompt", "negative", "imageReferences", "audioReferences"],
    outputs: ["video"],
    defaultData: { label: "Video to Video", prompt: "", duration: 5, negativePrompt: "", fieldMappings: {} },
  },
  {
    type: "switchx",
    label: "Relight & Switch",
    category: "ai",
    inputs: ["video", "image", "mask", "mask-video", "prompt"],
    outputs: ["video"],
    defaultData: {
      label: "Relight & Switch",
      provider: "beeble-switchx",
      alphaMode: "auto",
      prompt: "",
      maxResolution: 1080,
      fieldMappings: {},
    },
    // Only string-clean fields are exposed as published-app inputs: ExposableField
    // option values are strings, so numeric maxResolution/seed are kept editor-only
    // (a "1080" string would fail the route's numeric Zod).
    exposableFields: [
      {
        key: "alphaMode", label: "Mode", type: "select" as const,
        options: [
          { value: "auto", label: "Auto — mask the subject" },
          { value: "fill", label: "Fill — restyle whole frame" },
          { value: "select", label: "Select — keyframe mask" },
          { value: "custom", label: "Custom — matte video" },
        ],
      },
      { key: "prompt", label: "Prompt", type: "text" as const },
    ],
  },
  {
    type: "video-retake",
    label: "Retake Video",
    category: "ai",
    // Mirrors VIDEO_RETAKE_HANDLE_IDS (the handles the node renders); the prior
    // ["in"] was stale and made edge-drop wire to a non-existent "in" handle.
    inputs: ["video", "prompt", "look"],
    outputs: ["video"],
    defaultData: {
      label: "Retake Video",
      provider: "ltx-2.3-pro",
      prompt: "",
      retakeStartTime: 0,
      retakeDuration: 2,
      retakeMode: "replace_audio_and_video",
      resolution: "1080p",
      aspectRatio: "16:9",
      fps: 25,
      generateAudio: true,
      fieldMappings: {},
    },
    // Hand-declared: the node draws its own toolbar (no quick strip). The retake window (start, length) is
    // bounded only by the wired video's length, which an app card's slider cannot know, so it stays in the panel.
    exposableFields: [
      { key: "prompt", label: "Prompt", type: "text" as const },
      {
        key: "retakeMode", label: "Retake Mode", type: "select" as const, defaultValue: "replace_audio_and_video",
        options: [
          { value: "replace_audio_and_video", label: "Replace audio and video" },
          { value: "replace_audio", label: "Replace audio only" },
          { value: "replace_video", label: "Replace video only" },
        ],
      },
      {
        key: "aspectRatio", label: "Aspect Ratio", type: "aspect-ratio" as const, defaultValue: "16:9",
        options: [
          { value: "16:9", label: "16:9" },
          { value: "9:16", label: "9:16" },
        ],
      },
      { key: "generateAudio", label: "Generate Audio", type: "toggle" as const, defaultValue: true },
    ],
  },
  {
    type: "text-to-video",
    label: "Text to Video",
    category: "ai",
    inputs: ["in"],
    outputs: ["video"],
    defaultData: { label: "Text to Video", prompt: "", provider: "seedance-2-fast", duration: 4, negativePrompt: "", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: VIDEO_T2V_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
      {
        key: "aspectRatio", label: "Aspect Ratio", type: "aspect-ratio" as const,
        options: [
          { value: "16:9", label: "16:9 (Landscape)" },
          { value: "9:16", label: "9:16 (Portrait)" },
          { value: "1:1", label: "1:1 (Square)" },
        ],
      },
      { key: "motion", label: "Motion", type: "slider" as const, min: 1, max: 255, step: 1 },
      { key: "generateAudio", label: "Generate Audio", type: "toggle" as const },
    ],
  },
  {
    type: "text-to-speech",
    label: "Text to Speech",
    category: "ai",
    inputs: ["prompt"],
    outputs: ["audio"],
    // `provider` is DEFAULT_TTS_PROVIDER (@nodaro/shared), spelled as a literal because the
    // gen:skills parser reads this statically; text-to-speech-default-model.test.ts links them.
    defaultData: { label: "Text to Speech", provider: "elevenlabs-v4", voiceId: "Rachel", voiceType: "premade", voiceDisplayName: "Rachel", language: "en", ...TTS_VOICE_SETTING_DEFAULTS, languageCode: "", textSource: "connected", directText: "", previousText: "", nextText: "", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "audio" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: [
          { value: "elevenlabs-v4", label: "ElevenLabs v4 (recommended)" },
          { value: "elevenlabs-v3", label: "ElevenLabs v3" },
          { value: "elevenlabs-v4-turbo", label: "ElevenLabs v4 Turbo (fast)" },
          { value: "elevenlabs-turbo", label: "ElevenLabs Turbo v2.5 (fast)" },
          { value: "elevenlabs-multilingual", label: "ElevenLabs Multilingual v2" },
          // Gemini (decided 2026-11-12): each speaks only its own named voices, so a run on one keeps a voice of its list
          // (the node's, when the creator set one there) — an ElevenLabs voice is refused before anything is charged.
          { value: "gemini-3-8-flash-lite-tts", label: "Gemini 3.8 Flash-Lite TTS" },
          { value: "gemini-3-8-flash-tts", label: "Gemini 3.8 Flash TTS" },
          { value: "gemini-3-1-flash-tts", label: "Gemini 3.1 Flash TTS" },
          { value: "gemini-2-5-pro-tts", label: "Gemini 2.5 Pro TTS" },
        ],
      },
      { key: "stability", label: "Stability", type: "slider" as const, min: 0, max: 1, step: 0.05, defaultValue: TTS_VOICE_SETTING_DEFAULTS.stability },
      { key: "similarityBoost", label: "Similarity", type: "slider" as const, min: 0, max: 1, step: 0.05, defaultValue: TTS_VOICE_SETTING_DEFAULTS.similarityBoost },
      // The text the node speaks when its Text Source is "direct". An app creator may expose it with a character limit (the `maxLength` on the field item): the limit caps both the app's advertised price and what a run may send. With the source on "connected" it is only the fallback for a blank wire.
      { key: "directText", label: "Text", type: "text" as const },
      // Continuity across clips (context, not spoken). A card the app creator may expose; dead on a model that does not stitch — the docs say which.
      { key: "previousText", label: "Previous text", type: "text" as const },
      { key: "nextText", label: "Next text", type: "text" as const },
    ],
  },
  {
    type: "qa-check",
    label: "QA Check",
    category: "ai",
    inputs: ["in"],
    outputs: ["approved", "rejected"],
    defaultData: { label: "QA Check", provider: "claude", checkType: "quality", threshold: 0.8, fieldMappings: {} },
  },
  {
    type: "image-critic",
    label: "Image Critic",
    category: "ai",
    inputs: ["image", "reference", "prompt"],
    outputs: ["approved", "rejected"],
    defaultData: {
      label: "Image Critic",
      mode: "realism",
      threshold: 0.7,
      prompt: "",
      fieldMappings: {},
    },
  },
  {
    type: "generate-music",
    label: "Generate Music",
    category: "ai",
    inputs: ["prompt", "ref-audio", "audio-style"],
    outputs: ["audio"],
    // "minimax" is DEFAULT_MUSIC_PROVIDER, written out (gen-skills parses this
    // file textually). New nodes used to start on "suno", a model this node
    // never ran: every first run failed validation.
    defaultData: { label: "Generate Music", prompt: "", provider: "minimax", ...GENERATE_MUSIC_DURATION_DEFAULT, genre: "", mood: "", instrumental: true, lyrics: "", referenceAudioUrl: "", referenceYouTubeUrl: "", referenceSource: "none", modelVersion: "stereo-large", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "audio" as const }],
    exposableFields: [
      { key: "duration", label: "Duration (s)", type: "slider" as const, min: 1, max: 60, step: 1, defaultValue: GENERATE_MUSIC_DURATION_DEFAULT.duration },
      // No defaultValue on purpose: a node saved without it runs with vocals (a missing value reads as false), so
      // the card's off state is what runs. Recorded in KNOWN_DEFAULT_DISAGREEMENTS (exposable-field-defaults.test.tsx).
      { key: "instrumental", label: "Instrumental", type: "toggle" as const },
    ],
  },
  {
    type: "text-to-audio",
    label: "Text to Audio",
    category: "ai",
    // Coarse display fallback only: the default node (10 s) at 1 credit per
    // second. The real price is per second asked for — textToAudioCreditId.
    inputs: ["prompt", "audio-style"],
    outputs: ["audio"],
    defaultData: { label: "Text to Audio", prompt: "", provider: "elevenlabs-sfx", duration: 10, fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "audio" as const }],
    exposableFields: [
      // No defaultValue on purpose: a node saved without it runs at the provider's automatic length, which a slider
      // cannot show. Recorded in KNOWN_DEFAULT_DISAGREEMENTS (exposable-field-defaults.test.tsx).
      { key: "duration", label: "Duration (s)", type: "slider" as const, min: 1, max: 22, step: 0.5 },
    ],
  },
  {
    // Parameter/source node — emits a voiceId once the user completes setup.
    // No DAG execution; cost is paid once during the modal flow (20cr).
    type: "suno-voice",
    label: "Suno Voice",
    category: "parameter",
    inputs: [],
    outputs: ["voicePersona"],
    defaultData: {
      label: "Suno Voice",
      status: "idle",
    },
  },
  // Suno defaults use the literal "V6" (== DEFAULT_SUNO_MODEL): backend/scripts/gen-skills parses
  // NODE_DEFINITIONS textually and cannot resolve identifiers. Guarded by suno-model-picker.test.tsx.
  {
    type: "suno-generate",
    label: "Suno Create Music",
    category: "ai",
    inputs: ["prompt", "audio-style", "voice", "field-style", "field-lyrics", "field-title", "field-negativeStyle", "field-midiUrl"],
    outputs: ["audio"],
    defaultData: { label: "Suno Create Music", prompt: "", model: "V6_1", lyrics: "", style: "", title: "", negativeStyle: "", fieldMappings: {} },
  },
  {
    type: "suno-cover",
    label: "Suno Cover",
    category: "ai",
    inputs: ["audio", "prompt", "voice"],
    outputs: ["audio"],
    defaultData: { label: "Suno Cover", prompt: "", model: "V6_1", uploadUrl: "", lyrics: "", style: "", title: "", negativeStyle: "", fieldMappings: {} },
  },
  {
    type: "suno-extend",
    label: "Suno Extend",
    category: "ai",
    inputs: ["audio", "prompt", "voice"],
    outputs: ["audio"],
    defaultData: { label: "Suno Extend", audioId: "", defaultParamFlag: true, prompt: "", model: "V6_1", style: "", title: "", continueAt: 0, negativeStyle: "", fieldMappings: {} },
  },
  {
    type: "suno-lyrics",
    label: "Suno Lyrics",
    category: "ai",
    inputs: ["prompt"],
    outputs: ["text"],
    defaultData: { label: "Suno Lyrics", prompt: "", fieldMappings: {} },
    exposableFields: [{ key: "prompt", label: "Prompt", type: "text" as const }],
  },
  {
    type: "suno-separate",
    label: "Suno Separate",
    category: "ai",
    inputs: ["audio"],
    outputs: ["instrumental", "vocals", "isolated", "without"],
    defaultData: { label: "Suno Separate", type: "separate_vocal", stemName: "Lead Vocal", fallbackToDemucs: false, taskId: "", audioId: "", fieldMappings: {} },
  },
  {
    type: "suno-music-video",
    label: "Music Video",
    category: "ai",
    inputs: ["audio"],
    outputs: ["video"],
    defaultData: { label: "Music Video", taskId: "", audioId: "", fieldMappings: {} },
  },
  {
    type: "suno-mashup",
    label: "Suno Mashup",
    category: "ai",
    inputs: ["audio1", "audio2", "field-lyrics"],
    outputs: ["audio"],
    defaultData: { label: "Suno Mashup", model: "V6_1", vocals: "songs", linesPerTurn: 4, lyrics: "", style: "", title: "", vocalGender: "", fieldMappings: {} },
  },
  {
    type: "suno-replace-section",
    label: "Suno Replace Section",
    category: "ai",
    inputs: ["audio", "prompt"],
    outputs: ["audio"],
    defaultData: { label: "Suno Replace Section", model: "V6_1", infillStartS: 0, infillEndS: 30, prompt: "", tags: "", title: "", fieldMappings: {} },
    // The section's window is bounded by the wired track's length (unknown here), so it stays in the panel.
    exposableFields: [
      { key: "prompt", label: "Prompt", type: "text" as const },
      { key: "tags", label: "Style", type: "text" as const },
    ],
  },
  {
    type: "suno-style-boost",
    label: "Suno Style Boost",
    category: "ai",
    inputs: ["prompt"],
    outputs: ["text"],
    defaultData: { label: "Suno Style Boost", content: "", fieldMappings: {} },
    exposableFields: [{ key: "content", label: "Style", type: "text" as const }],
  },
  {
    type: "suno-add-instrumental",
    label: "Suno Add Instrumental",
    category: "ai",
    inputs: ["audio"],
    outputs: ["audio"],
    defaultData: { label: "Suno Add Instrumental", model: "V6_1", fieldMappings: {} },
    exposableFields: [
      { key: "style", label: "Style", type: "text" as const },
      { key: "title", label: "Title", type: "text" as const },
    ],
  },
  {
    type: "suno-add-vocals",
    label: "Suno Add Vocals",
    category: "ai",
    inputs: ["audio", "prompt"],
    outputs: ["audio"],
    defaultData: { label: "Suno Add Vocals", model: "V6_1", fieldMappings: {} },
    exposableFields: [
      { key: "prompt", label: "Prompt", type: "text" as const },
      { key: "style", label: "Style", type: "text" as const },
      { key: "title", label: "Title", type: "text" as const },
    ],
  },
  {
    type: "suno-convert-wav",
    label: "Suno Convert WAV",
    category: "ai",
    inputs: ["audio"],
    outputs: ["audio"],
    defaultData: { label: "Suno Convert WAV", fieldMappings: {} },
  },
  {
    type: "suno-upload-extend",
    label: "Suno Upload Extend",
    category: "ai",
    inputs: ["audio", "prompt"],
    outputs: ["audio"],
    defaultData: { label: "Suno Upload Extend", prompt: "", model: "V6_1", style: "", title: "", negativeStyle: "", vocalGender: "", continueAt: 0, defaultParamFlag: true, fieldMappings: {} },
  },
  {
    type: "transcribe",
    label: "Transcribe",
    category: "ai",
    inputs: ["audio"],
    // `json` = the normalized `Transcript` (word/segment timings); `text` = the
    // plain transcript (unchanged). Mirrors video-analysis's dual json/text pair.
    outputs: ["json", "text"],
    defaultData: { label: "Transcribe", provider: "elevenlabs-stt", language: "auto", fieldMappings: {} },
  },
  {
    type: "image-to-text",
    label: "Describe Image",
    category: "ai",
    inputs: ["image", "video", "text"],
    outputs: ["text"],
    defaultData: { label: "Describe Image", detailLevel: "detailed", customPrompt: "", fieldMappings: {} },
  },
  {
    type: "describe-to-picker",
    label: "Describe to Picker",
    category: "ai",
    inputs: ["image"],
    outputs: ["picker-json"],
    defaultData: { label: "Describe to Picker" },
  },
  {
    type: "audio-isolation",
    label: "Voice Extractor",
    category: "ai",
    inputs: ["audio"],
    outputs: ["audio"],
    defaultData: {
      label: "Voice Extractor",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "audio-separation",
    label: "Audio Separation",
    category: "ai",
    inputs: ["audio"],
    outputs: ["vocals", "instrumental", "drums", "bass", "guitar", "piano", "other"],
    defaultData: {
      label: "Audio Separation",
      mode: "vocal_instrumental",
      quality: "auto",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "text-to-dialogue",
    label: "Text to Dialogue",
    category: "ai",
    // audioReferences / imageReferences: Seed Audio 1.5's reference voices or scene image.
    inputs: ["prompt", "audioReferences", "imageReferences"],
    // json = the Transcript built from the model's timings (words + one segment per line); empty on a model without them.
    outputs: ["audio", "json"],
    defaultData: {
      label: "Text to Dialogue",
      // v3 dialogue stays the default (decided 2026-10-04); spelled here because
      // gen:skills reads defaultData statically (see the text-to-speech entry).
      provider: "elevenlabs-dialogue",
      dialogue: [{ id: "1", text: "", voice: "Sarah" }],
      stability: 0.5,
      languageCode: "",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "voice-changer",
    label: "Voice Changer",
    category: "ai",
    inputs: ["audio", "video"],
    outputs: ["audio", "video"],
    defaultData: {
      label: "Voice Changer",
      voiceId: "",
      voiceLabel: "",
      voiceType: "premade",
      // ElevenLabs recommends Multilingual v2 even for English audio; also
      // required for non-English sources. Kept as a literal (not
      // DEFAULT_VOICE_CHANGER_MODEL) because the gen-skills AST parser can
      // only resolve `@nodaro/shared` object-literal SPREADS in defaultData
      // (e.g. `...MUSIC_GENRE_DEFAULT_DATA`), not a plain identifier field
      // value — see parse-node-definitions.ts's readLiteralValue.
      model: "eleven_multilingual_sts_v2",
      stability: 0.5,
      similarityBoost: 0.75,
      removeBackgroundNoise: false,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "voice-changer-pro",
    label: "Voice Changer Pro",
    category: "ai",
    // The per-MINUTE unit: one minute of one speech-to-speech voice's stem
    // (ee/billing/voice-changer-pro-credits.ts). The run is priced by the
    // stems it converts; this is the orchestrator's flat reserve.
    inputs: ["audio", "video"],
    outputs: ["audio", "video"],
    defaultData: {
      label: "Voice Changer Pro",
      orderedVoices: [],
      // ElevenLabs recommends Multilingual v2 even for English audio; also
      // required for non-English sources. Kept as a literal — see the
      // voice-changer defaultData comment above (gen-skills parser limit).
      model: "eleven_multilingual_sts_v2",
      preserveBackground: true,
      removeBackgroundNoise: false,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "dubbing",
    label: "Dubbing",
    category: "ai",
    inputs: ["audio", "video"],
    outputs: ["audio", "video"],
    defaultData: {
      label: "Dubbing",
      targetLanguage: "es",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "voice-remix",
    label: "Voice Remix",
    category: "ai",
    inputs: ["audio", "audio-style"],
    outputs: ["audio"],
    defaultData: {
      label: "Voice Remix",
      text: "",
      voiceDescription: "",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    // A published app can set what is voiced and the voice it is remixed into (the node takes no model).
    exposableFields: [
      { key: "voiceDescription", label: "Voice Description", type: "text" as const },
      { key: "text", label: "Text", type: "text" as const },
    ],
  },
  {
    type: "voice-design",
    label: "Voice Design",
    category: "ai",
    inputs: ["prompt", "audio-style"],
    outputs: ["audio", "voiceId"],
    defaultData: {
      label: "Voice Design",
      text: "",
      voiceDescription: "",
      // eleven_ttv_v3 is ElevenLabs' newest text-to-voice model (all languages).
      // Kept as a literal (not DEFAULT_VOICE_DESIGN_MODEL) because the
      // gen-skills AST parser can only resolve `@nodaro/shared` object-literal
      // SPREADS in defaultData, not a plain identifier field value — see
      // parse-node-definitions.ts's readLiteralValue (same reason as
      // DEFAULT_VOICE_CHANGER_MODEL above).
      model: "eleven_ttv_v3",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [
      { key: "audio", label: "Audio", outputType: "audio" as const },
      { key: "voiceId", label: "Voice ID", outputType: "data" as const },
    ],
    exposableFields: [
      {
        key: "model", label: "Model", type: "select" as const,
        options: [
          { value: "eleven_ttv_v3", label: "ElevenLabs v3 (recommended)" },
          { value: "eleven_multilingual_ttv_v2", label: "ElevenLabs Multilingual v2" },
        ],
      },
      { key: "loudness", label: "Loudness", type: "slider" as const, min: -1, max: 1, step: 0.1 },
    ],
  },
  {
    type: "forced-alignment",
    label: "Forced Alignment",
    category: "ai",
    inputs: ["audio", "transcript"],
    outputs: ["data"],
    defaultData: {
      label: "Forced Alignment",
      transcript: "",
      fieldMappings: {},
      executionStatus: "idle",
      alignmentResults: [],
    },
  },
  {
    type: "video-analysis",
    label: "Video Analysis",
    category: "processing",
    // Representative estimate for the default model's ceiling bucket; the live
    // per-run cost is dynamic (buildVideoAnalysisCreditId → useModelCredits).
    inputs: ["video"],
    outputs: ["json", "text"],
    defaultData: {
      label: "Video Analysis",
      analysisFocus: "",
      executionStatus: "idle",
    },
  },
  {
    type: "video-audit",
    label: "AI Audit",
    category: "processing",
    // Representative estimate only. The live per-run cost is dynamic AND
    // family-dependent (buildVideoAuditCreditId → useModelCredits): an analysis
    // wired into the `analysis` handle prices under `video-audit:<bucket>s`,
    // an unwired one under the pricier `video-audit:auto:<bucket>s` (the node
    // runs a fast analysis itself first).
    inputs: ["video", "analysis"],
    outputs: ["json", "text"],
    defaultData: {
      label: "AI Audit",
      executionStatus: "idle",
    },
  },
  // Processing
  {
    type: "combine-videos",
    label: "Combine Videos",
    category: "processing",
    inputs: ["in"],
    outputs: ["video"],
    defaultData: { label: "Combine Videos", transition: "cut", transitionDuration: 0.5, audioMode: "crossfade", audioCrossfadeDuration: 0.5, trimEndFrames: 2, trimStartFrames: 1, smartCutFramesPrev: 8, smartCutFramesNext: 8, fieldMappings: {} },
  },
  {
    type: "apply-edl",
    label: "Apply EDL",
    category: "processing",
    // Priced per minute of rendered output; the estimator shows the 1-minute
    // floor until an EDL is wired.
    inputs: ["edl", "transcript", "sources"],
    outputs: ["media", "json"],
    defaultData: { label: "Apply EDL", output: "video", quality: "final", crossfadeMs: 0, fieldMappings: {} },
  },
  {
    type: "speaker-view",
    label: "Speaker View",
    category: "processing",
    // Priced per minute of rendered output, in two tiers (C4); the estimator
    // shows the standard final's 1-minute floor until an EDL is wired.
    // `video` (decided 2026-10-11): a bare video INSTEAD of an edit — exactly one
    // of `edl` and `video`. `tracks` (P3.9): Speaker Frames' face-track descriptor.
    inputs: ["edl", "video", "transcript", "tracks"],
    outputs: ["video", "json", "transcript"],
    defaultData: { label: "Speaker View", quality: "final", fieldMappings: {} },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    // SV17: the aspect and the layout; the normalizer snaps an invalid pair at run.
    exposableFields: [
      {
        key: "targetAspect", label: "Aspect Ratio", type: "aspect-ratio" as const,
        options: [
          { value: "16:9", label: "16:9 (Landscape)" },
          { value: "9:16", label: "9:16 (Portrait)" },
          { value: "1:1", label: "1:1 (Square)" },
          { value: "4:5", label: "4:5 (Portrait)" },
        ],
      },
      {
        key: "layout", label: "Layout", type: "select" as const,
        options: [
          { value: "auto", label: "Auto" },
          { value: "single", label: "Single" },
          { value: "side-by-side", label: "Side by side" },
          { value: "stacked", label: "Stacked" },
          { value: "grid", label: "Grid" },
          { value: "pip", label: "Picture in picture" },
        ],
      },
    ],
  },
  {
    type: "edit-plan",
    label: "Edit Plan",
    category: "processing",
    // Representative estimate (tighten · standard · 60-min bucket). The live
    // per-run cost is dynamic (buildEditPlanCreditId → mode × tier × duration
    // bucket) and PROVISIONAL until the launch probe.
    inputs: ["transcript", "silence", "offsets", "sources"],
    outputs: ["edl"],
    defaultData: {
      label: "Edit Plan",
      mode: "tighten",
      planTier: "standard",
      instructions: "",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "camera-switch",
    label: "Camera Switch",
    category: "processing",
    // Flat per run (decided 2026-10-03, migration 448). `speakerMap`: an
    // optional Speaker Map result, under the panel's choices (decided 2026-10-17).
    inputs: ["edl", "transcript", "speakerMap"],
    outputs: ["edl", "transcript"],
    defaultData: {
      label: "Camera Switch",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "speaker-frames",
    label: "Speaker Frames",
    category: "processing",
    // Priced per started block of 1,000 sampled frames (P3.7).
    inputs: ["edl", "video", "transcript"],
    outputs: ["tracks"],
    defaultData: {
      label: "Speaker Frames",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "content-recipe",
    label: "Content Recipe",
    category: "ai",
    // Economy default (gemini-3.6-flash); the live cost follows the chosen
    // model's tier (contentRecipeCreditId → useModelCredits).
    inputs: ["in", "link"],
    outputs: ["json", "text"],
    defaultData: {
      label: "Content Recipe",
      llmModel: "gemini-3.6-flash",
      focus: "",
      sourceUrl: "",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "content-ideas",
    label: "Content Ideas",
    category: "ai",
    // Economy default, five ideas (one batch). Six to ten ideas bill two
    // batches (contentIdeasCreditId → useModelCredits).
    inputs: ["recipes", "field-brand"],
    outputs: ["ideas"],
    defaultData: {
      label: "Content Ideas",
      llmModel: "gemini-3.6-flash",
      brand: "",
      count: 5,
      language: "",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  // UGC video (Nodaro Cloud only; a private plugin serves every route).
  {
    type: "ugc-creator",
    label: "UGC Creator",
    category: "ai",
    // Free of its own: each image it draws is billed at the image price.
    inputs: ["photo", "category", "pickers"],
    outputs: ["creator", "image"],
    defaultData: {
      label: "UGC Creator",
      source: "sampled",
      gender: "woman",
      keepResult: false,
      fieldMappings: {},
    },
  },
  {
    type: "ugc-script",
    label: "UGC Script",
    category: "ai",
    // One flat price per run, however many rewrites it takes.
    inputs: ["site", "screenshot", "screenshot2", "screenshot3", "screenshot4", "screenshot5", "screenshot6", "screenshot7", "screenshot8", "product"],
    outputs: ["plan", "category"],
    defaultData: {
      label: "UGC Script",
      targetDurationSec: 15,
      keepResult: false,
      fieldMappings: {},
    },
    // The video's length, an app input. Bounds and default are the wires' own
    // (UGC_SCRIPT_MIN/MAX/DEFAULT_TARGET_SEC, pinned by a test; the gen-skills
    // parser reads the bounds as literals). An app that restricts it gets a choice
    // of exactly those lengths (config-field-renderer's UGC Script card).
    exposableFields: [
      { key: "targetDurationSec", label: "Video length (seconds)", type: "slider" as const, min: 4, max: 300, step: 1, defaultValue: 15 },
      // The script's language (UGC_SCRIPT_LANGUAGES), each named in itself.
      {
        key: "language", label: "Language", type: "select" as const,
        options: [{ value: "en", label: "English" }, { value: "he", label: "עברית" }],
      },
    ],
  },
  {
    type: "ugc-clips",
    label: "UGC Clips",
    category: "ai",
    inputs: ["plan", "creator"],
    outputs: ["clips", "plan-out", "transcript"],
    defaultData: {
      label: "UGC Clips",
      fieldMappings: {},
    },
  },
  {
    type: "ugc-clip",
    label: "UGC Clip",
    category: "ai",
    // Priced per clip at run time (the clip's own length); no flat price.
    inputs: ["clip"],
    outputs: ["video-out"],
    defaultData: {
      label: "UGC Clip",
      rerender: {},
      fieldMappings: {},
    },
  },
  {
    type: "ugc-cards",
    label: "UGC Cards",
    category: "ai",
    // Free of its own: its timing jobs are billed at their own prices.
    inputs: ["plan", "video", "transcript", "notes"],
    outputs: ["layerPlan", "captionPlan", "report"],
    defaultData: {
      label: "UGC Cards",
      fieldMappings: {},
    },
  },
  {
    type: "ugc-finish-clips",
    label: "UGC Finish",
    category: "ai",
    // Free of its own: on a video cut from one recorded speech its finish job is billed at its own price.
    inputs: ["clips", "plan"],
    outputs: ["video-out"],
    defaultData: {
      label: "UGC Finish",
      fieldMappings: {},
    },
  },
  {
    type: "image-collage",
    label: "Image Collage",
    category: "processing",
    inputs: ["in"],
    outputs: ["image"],
    defaultData: {
      label: "Image Collage",
      layout: "smart",
      resolution: "4K",
      aspectRatio: "4:3",
      gap: 24,
      backgroundColor: "#ffffff",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "image", label: "Image", outputType: "image" as const }],
  },
  {
    type: "image-overlay",
    label: "Image Overlay",
    category: "processing",
    // Base image + layer handles, index-aligned with
    // data.layers[] (overlay → 0, overlay2 → 1, …).
    // Literal on purpose (the gen-skills parser reads this file as text) —
    // must equal ["image", ...OVERLAY_HANDLE_IDS, "qrText"]; the node-def test
    // pins it. "qrText" is the QR link handle: text for QR layers that read
    // their link from the workflow (shown only while such a layer exists).
    inputs: ["image", "overlay", "overlay2", "overlay3", "overlay4", "overlay5", "overlay6", "overlay7", "overlay8", "overlay9", "overlay10", "overlay11", "overlay12", "qrText"],
    outputs: ["image", "mask"],
    defaultData: {
      label: "Image Overlay",
      // Literal copy of DEFAULT_OVERLAY_LAYER (same parser constraint).
      layers: [{ anchor: "center", x: 0, y: 0, width: 25, opacity: 1, rotation: 0, blend: "over", fit: "contain" }],
      layerCount: 4,
      outputFormat: "png",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [
      { key: "image", label: "Composited Image", outputType: "image" as const },
      { key: "mask", label: "Mask (white = may change)", outputType: "image" as const },
    ],
  },
  {
    type: "video-overlay",
    label: "Video Overlay",
    category: "processing",
    // Base video + the 12 layer handles, index-aligned with data.layers[]
    // (overlay → 0, overlay2 → 1, …). Literal on purpose (the gen-skills
    // parser reads this file as text) — must equal ["video",
    // ...VIDEO_OVERLAY_HANDLE_IDS, VIDEO_OVERLAY_LAYER_PLAN_HANDLE]; node-input-handles-completeness pins it.
    // The JSON id "layerPlan" takes a list of layers (a layer plan), drawn under
    // the handle layers.
    inputs: ["video", "overlay", "overlay2", "overlay3", "overlay4", "overlay5", "overlay6", "overlay7", "overlay8", "overlay9", "overlay10", "overlay11", "overlay12", "layerPlan"],
    outputs: ["video-out"],
    defaultData: {
      label: "Video Overlay",
      layers: [],
      layerCount: 4,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
  },
  {
    type: "assemble-narrated-video",
    label: "Assemble Narrated Video",
    category: "processing",
    inputs: ["video", "audio"],
    outputs: ["video"],
    defaultData: {
      label: "Assemble Narrated Video",
      voiceVolume: 100,
      clipAudioVolume: 40,
      maxSlowdown: 1.5,
      trimStartFrames: 0,
      trimEndFrames: 0,
      fieldMappings: {},
    },
  },
  {
    type: "merge-video-audio",
    label: "Merge Video & Audio",
    category: "processing",
    inputs: ["in"],
    outputs: ["video-out"],
    defaultData: { label: "Merge Video & Audio", audioType: "voiceover", voiceoverVolume: 100, backgroundVolume: 30, keepOriginalAudio: true, originalAudioVolume: 30, originalAudioRole: "background", trackSettings: {}, fieldMappings: {} },
  },
  {
    // Nodaro Cloud: the run is served by a private plugin (POST /v1/replace-audio).
    type: "replace-audio",
    label: "Replace Audio",
    category: "processing",
    inputs: ["in", "music"],
    outputs: ["video-out"],
    defaultData: { label: "Replace Audio", musicSource: "input", musicPrompt: "", mode: "keep-speech", musicVolume: 80, speechVolume: 100, duckAmount: 70, fieldMappings: {}, executionStatus: "idle", generatedResults: [], activeResultIndex: 0 },
  },
  {
    type: "still-to-video",
    label: "Still to Video",
    category: "processing",
    inputs: ["image", "audio"],
    outputs: ["video"],
    defaultData: { label: "Still to Video", motion: "none", intensity: 3, resolution: "1080p", aspectRatio: "16:9", fps: 30, fit: "cover", padColor: "#000000", fieldMappings: {} },
  },
  {
    type: "slideshow",
    label: "Slideshow",
    category: "processing",
    inputs: ["images", "audio", "transition"],
    outputs: ["video"],
    defaultData: { label: "Slideshow", perImageDuration: 3, transitionDuration: 0.5, motion: "none", intensity: 3, resolution: "1080p", aspectRatio: "16:9", fps: 30, fit: "cover", padColor: "#000000", fieldMappings: {} },
  },
  {
    type: "add-captions",
    label: "Add Captions",
    category: "processing",
    inputs: ["in", "transcript", "captionPlan"],
    outputs: ["video-out"],
    defaultData: { label: "Add Captions", style: "subtitle", position: "bottom", fontSize: 32, color: "#ffffff", fieldMappings: {} },
  },
  {
    type: "resize-video",
    label: "Resize Video",
    category: "processing",
    inputs: ["in"],
    outputs: ["video-out"],
    defaultData: { label: "Resize Video", targetAspect: "9:16", method: "crop", padColor: "#000000", fieldMappings: {} },
  },
  {
    type: "social-media-format",
    label: "Social Media Format",
    category: "processing",
    inputs: ["media", "text"],
    outputs: ["media", "text"],
    defaultData: {
      label: "Social Media Format",
      platform: "instagram",
      contentType: "feed-square",
      specKey: "instagram:feed-square",
      method: "pad",
      padColor: "#000000",
      formattedText: "",
      fieldMappings: {},
    },
  },
  {
    type: "trim-audio",
    label: "Trim Audio",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio"],
    defaultData: { label: "Trim Audio", audioFormat: "mp3", fieldMappings: {} },
  },
  {
    type: "split-media",
    label: "Split into Chunks",
    category: "processing",
    inputs: ["video", "audio"],
    outputs: ["video", "audio"],
    defaultData: { label: "Split into Chunks", chunkDuration: 10, minPartDuration: 4, audioFormat: "mp3", fieldMappings: {} },
  },
  {
    type: "extract-audio",
    label: "Extract Audio",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio"],
    defaultData: { label: "Extract Audio", fieldMappings: {} },
  },
  {
    type: "silence-detect",
    label: "Silence Detect",
    category: "processing",
    inputs: ["in"],
    outputs: ["json"],
    defaultData: { label: "Silence Detect", thresholdDb: -35, minSilenceMs: 700, padMs: 120, fieldMappings: {} },
  },
  {
    type: "audio-sync",
    label: "Audio Sync",
    category: "processing",
    // The 2-source price (10 × (sources − 1)); the live cost follows the wired
    // source count (`audio-sync:<n>src`, lib/audio-sync.ts).
    inputs: ["sources"],
    outputs: ["json"],
    defaultData: { label: "Audio Sync", fieldMappings: {} },
  },
  {
    type: "mix-audio",
    label: "Mix Audio",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio-out"],
    defaultData: { label: "Mix Audio", trackCount: 2, trackVolumes: {}, fieldMappings: {} },
  },
  {
    type: "combine-audio",
    label: "Combine Audio",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio-out"],
    defaultData: { label: "Combine Audio", segmentOrder: [], segmentSettings: {}, fieldMappings: {} },
  },
  {
    type: "adjust-volume",
    label: "Adjust Volume",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio-out", "video-out"],
    defaultData: { label: "Adjust Volume", volume: 100, normalize: false, fadeIn: 0, fadeOut: 0, fieldMappings: {} },
  },
  {
    type: "pitch-tempo",
    label: "Pitch & Tempo",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio-out", "video-out"],
    defaultData: { label: "Pitch & Tempo", semitones: 0, tempo: 1, preserveFormants: true, fieldMappings: {} },
  },
  {
    type: "audio-fx",
    label: "Audio FX",
    category: "processing",
    inputs: ["in"],
    outputs: ["audio-out"],
    defaultData: { label: "Audio FX", preset: "room", fieldMappings: {} },
  },
  {
    type: "trim-video",
    label: "Trim Video",
    category: "processing",
    inputs: ["in"],
    outputs: ["video-out"],
    defaultData: { label: "Trim Video", startTime: 0, endTime: 0, fieldMappings: {} },
  },
  {
    type: "extract-frame",
    label: "Extract Frame",
    category: "processing",
    inputs: ["in"],
    outputs: ["image"],
    defaultData: {
      label: "Extract Frame",
      mode: "first",
      timestamp: 0,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "video-composer",
    label: "Compose Video",
    category: "processing",
    inputs: ["in"],
    outputs: ["composition"],
    defaultData: {
      label: "Compose Video",
      compositionPrompt: "",
      fps: 30,
      aspectRatio: "16:9",
      durationSeconds: 30,
      backgroundColor: "#000000",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "after-effects",
    label: "After Effects",
    category: "processing",
    inputs: ["video"],
    outputs: ["composition"],
    defaultData: {
      label: "After Effects",
      effectPrompt: "",
      fps: 30,
      durationSeconds: 10,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "lottie-overlay",
    label: "Lottie Overlay",
    category: "processing",
    inputs: ["video", "lottie"],
    outputs: ["composition"],
    defaultData: {
      label: "Lottie Overlay",
      overlayPrompt: "",
      fps: 30,
      durationSeconds: 10,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "3d-title",
    label: "3D Title",
    category: "ai",
    inputs: ["background"],
    outputs: ["composition"],
    defaultData: {
      label: "3D Title",
      titlePrompt: "",
      aspectRatio: "16:9",
      backgroundColor: "#000000",
      fps: 30,
      durationSeconds: 10,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "generate-3d-scene",
    label: "Generate 3D Scene",
    category: "ai",
    // `prompt`: wired text becomes the brief (scenePrompt) at run time.
    inputs: ["prompt", "references"],
    outputs: ["composition"],
    defaultData: {
      label: "Generate 3D Scene",
      scenePrompt: "",
      aspectRatio: "16:9",
      // Previz defaults are deliberately SHORT and cheap: 4s @ 24fps is one
      // beat of blocking, which is what a previz pass is for.
      fps: 24,
      durationSeconds: 4,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "edit-3d-scene",
    label: "Edit 3D Scene",
    category: "ai",
    inputs: ["scene", "references"],
    outputs: ["composition"],
    defaultData: {
      label: "Edit 3D Scene",
      editPrompt: "",
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "pro-3d-render",
    label: "3D Render Pro",
    category: "ai",
    // 0 means UNKNOWN here, not free. This aggregates several paid stages and
    // its price is deployment configuration, so the node reads the live
    // configured cost and shows no badge until one resolves — a constant baked
    // in here would be printed on every canvas and be wrong on every install.
    // `scene` carries an existing revision to export or revise; `references`
    // carries the images/video a new scene is authored from.
    inputs: ["scene", "references"],
    // All THREE halves of one operation: the composition it authored, the MP4
    // it exported, and one still per shot of that composition. `composition`
    // feeds a render-only re-run; `video` feeds any downstream video consumer;
    // `stills` feeds image consumers with the whole ordered contact sheet.
    outputs: ["composition", "stills", "video"],
    // Published apps and the fullscreen result view enumerate media outputs
    // from here. The MP4 is what an app viewer sees; the composition is an
    // editor-side artifact, not something an app can display.
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    defaultData: {
      label: "3D Render Pro",
      sourceMode: "prompt",
      scenePrompt: "",
      aspectRatio: "16:9",
      fps: 24,
      // The spec's defaults for this node: clay, 24 fps, 16:9, 10 seconds and
      // at most two repair passes.
      durationSeconds: 10,
      engine: "blender-cloud",
      quality: "standard",
      style: "clay",
      maxRepairPasses: 2,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "motion-graphics",
    label: "Motion Graphics",
    category: "ai",
    inputs: ["video"],
    // `lottie` is emitted only by the lottie engine (the authored Lottie JSON's
    // R2 URL); the node-component renders that source handle when engine="lottie".
    outputs: ["composition", "lottie"],
    defaultData: {
      label: "Motion Graphics",
      motionPrompt: "",
      // Default flipped to "lottie" post-staging-bake (design decision #1).
      // Saved nodes without the field still resolve to "elements" (back-compat),
      // and the API route's own default stays "elements" so integrations that
      // omit `engine` keep their behavior and pricing.
      engine: "lottie",
      aspectRatio: "16:9",
      backgroundColor: "#00000000",
      fps: 30,
      durationSeconds: 5,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  {
    type: "composite",
    label: "Composite",
    category: "processing",
    inputs: ["video1", "video2", "video3", "video4"],
    outputs: ["composition"],
    defaultData: {
      label: "Composite",
      layers: [],
      fps: 30,
      aspectRatio: "16:9",
      durationSeconds: 10,
      backgroundColor: "#000000",
      executionStatus: "idle",
    },
  },
  {
    type: "render-video",
    label: "Render Video",
    category: "processing",
    // The base render. A 3D scene plan past 1920 px on its longest side is
    // priced at 1.5x or 2.5x this (`renderVideoCreditId`); the live per-plan
    // figure comes from the model-cost API, which the node badge reads.
    inputs: ["composition"],
    outputs: ["video"],
    defaultData: {
      label: "Render Video",
      fps: 30,
      aspectRatio: "16:9",
      durationSeconds: 30,
      backgroundColor: "#000000",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "speed-ramp",
    label: "Adjust Speed",
    category: "processing",
    inputs: ["video"],
    outputs: ["video"],
    defaultData: { label: "Adjust Speed", speed: 1.0, reverse: false, audioMode: "pitch-preserve", quality: "fast", fieldMappings: {} },
  },
  {
    type: "loop-video",
    label: "Loop Video",
    category: "processing",
    inputs: ["in"],
    outputs: ["video-out"],
    defaultData: { label: "Loop Video", mode: "repeat", repeatCount: 2, targetDuration: 10, fieldMappings: {} },
  },
  {
    type: "fade-video",
    label: "Fade In/Out",
    category: "processing",
    inputs: ["video"],
    outputs: ["video"],
    defaultData: { label: "Fade In/Out", fadeIn: true, fadeInDuration: 0.5, fadeOut: true, fadeOutDuration: 0.5, color: "black", fieldMappings: {} },
  },
  {
    // Foreground over background through a mask video (white = foreground).
    // Local ffmpeg, flat price. Settings spread from MASK_COMPOSITE_DEFAULTS.
    type: "mask-composite",
    label: "Mask Composite",
    category: "processing",
    inputs: ["video", "background-video", "mask-video"],
    outputs: ["video"],
    defaultData: {
      label: "Mask Composite",
      ...MASK_COMPOSITE_DEFAULTS,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
  },
  {
    type: "transcode-video",
    label: "Transcode Video",
    category: "processing",
    inputs: ["video"],
    outputs: ["video"],
    defaultData: { label: "Transcode Video", codec: "h264", crf: 23, resolution: "original", audioBitrate: "128k", fieldMappings: {} },
  },
  {
    type: "manual-edit",
    label: "Manual Edit",
    category: "processing",
    inputs: ["in"],
    outputs: ["video"],
    defaultData: { label: "Manual Edit", fieldMappings: {} },
  },
  // Lip Sync / AI Avatar
  {
    type: "lip-sync",
    label: "Lip Sync",
    category: "ai",
    inputs: ["image", "video", "audio"],
    outputs: ["video"],
    defaultData: {
      label: "Lip Sync",
      provider: "kling-avatar",
      resolution: "720p",
      prompt: "",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: LIP_SYNC_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
      {
        // Every size some Lip Sync model renders: what a publisher can restrict the field to. The card lists the
        // chosen model's own (presentation/config-field-renderer.tsx).
        key: "resolution", label: "Resolution", type: "select" as const,
        options: lipSyncResolutions().map((r) => ({ value: r, label: r })),
      },
    ],
  },
  // Speech-to-Video (Wan 2.2 S2V)
  {
    type: "speech-to-video",
    label: "Speech to Video",
    category: "ai",
    inputs: ["image", "audio", "prompt", "cinematography"],
    outputs: ["video"],
    defaultData: {
      label: "Speech to Video",
      prompt: "A person speaking naturally",
      negativePrompt: "",
      resolution: "480p",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  // AI Avatar (HeyGen V1 — default engine avatar-iv per ship gate)
  {
    type: "ai-avatar",
    label: "AI Avatar",
    category: "ai",
    inputs: ["script", "audio", "image"],
    outputs: ["video"],
    defaultData: {
      label: "AI Avatar",
      provider: "heygen",
      avatarSource: "avatar",
      engine: "avatar-iv",
      avatarId: "",
      speechMode: "text",
      resolution: "720p",
      aspectRatio: "16:9",
      caption: false,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "engine", label: "Engine", type: "select" as const,
        options: [
          { value: "avatar-iv", label: "HeyGen Avatar IV" },
          { value: "avatar-v",  label: "HeyGen Avatar V"  },
        ],
      },
      {
        key: "resolution", label: "Resolution", type: "select" as const,
        options: [
          { value: "720p", label: "720p" },
          { value: "1080p", label: "1080p" },
          { value: "4k", label: "4K" },
        ],
      },
    ],
  },
  // Cinematic Avatar (HeyGen cinematic_avatar — generative, prompt-driven)
  {
    type: "cinematic-avatar",
    label: "Cinematic Avatar",
    category: "ai",
    inputs: ["prompt", "ref-video", "ref-audio", "ref-image"],
    outputs: ["video"],
    defaultData: {
      label: "Cinematic Avatar",
      provider: "heygen",
      prompt: "",
      avatarLooks: [],
      duration: 10,
      autoDuration: false,
      aspectRatio: "16:9",
      resolution: "720p",
      enhancePrompt: false,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "aspectRatio", label: "Aspect Ratio", type: "select" as const,
        options: [
          { value: "16:9", label: "16:9" },
          { value: "9:16", label: "9:16" },
          { value: "1:1", label: "1:1" },
        ],
      },
      {
        key: "resolution", label: "Resolution", type: "select" as const,
        options: [
          { value: "720p", label: "720p" },
          { value: "1080p", label: "1080p" },
        ],
      },
    ],
  },
  // Motion Transfer (Kling 2.6 Motion Control)
  {
    type: "motion-transfer",
    label: "Motion Transfer",
    category: "ai",
    inputs: ["image", "video", "prompt", "negative", "assets"],
    outputs: ["video"],
    defaultData: {
      label: "Motion Transfer",
      prompt: "",
      negativePrompt: "",
      characterOrientation: "video",
      resolution: "720p",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  // Upscale Video (Topaz)
  {
    type: "video-upscale",
    label: "Upscale Video",
    category: "processing",
    inputs: ["video"],
    outputs: ["video"],
    defaultData: {
      label: "Upscale Video",
      provider: "topaz",
      targetResolution: "1080p",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  // Video Depth (Depth Anything)
  {
    type: "video-depth",
    label: "Video Depth",
    category: "processing",
    inputs: ["video"],
    outputs: ["video"],
    defaultData: {
      label: "Video Depth",
      provider: "video-depth-anything",
      modelSize: "large",
      colormap: "grayscale",
      resolution: "auto",
      sideBySide: false,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
  },
  {
    type: "extend-video",
    label: "Extend Video",
    category: "ai",
    inputs: ["video", "cinematography", "prompt"],
    outputs: ["video"],
    defaultData: {
      label: "Extend Video",
      // EXTEND_VIDEO_DEFAULT_PROVIDER (decided 2026-12-13), at its catalog length and the extends' default size.
      provider: "seedance-2-5-extend",
      duration: 8,
      resolution: "720p",
      prompt: "",
      negativePrompt: "",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
    exposableFields: [
      {
        key: "provider", label: "Model", type: "select" as const,
        options: EXTEND_VIDEO_MODELS.map((m) => ({ value: String(m.value), label: m.label })),
      },
    ],
  },
  {
    type: "face-swap",
    label: "Face Swap",
    category: "ai",
    inputs: ["face", "video"],
    outputs: ["video"],
    defaultData: {
      label: "Face Swap",
      provider: "roop",
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "video" as const }],
  },
  {
    type: "generate-mask",
    label: "Generate Mask",
    category: "ai",
    inputs: ["image"],
    outputs: ["image", "mask"],
    width: 220,
    defaultData: {
      label: "Generate Mask",
      prompt: "",
      threshold: 0.3,
      fieldMappings: {},
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
    },
    exposableOutputs: [
      { key: "image", label: "Image", outputType: "image" as const },
      { key: "mask", label: "Mask", outputType: "image" as const },
    ],
  },
  {
    // Source node (never executes): the hand-painted maskUrl IS the output.
    // "mask" input seeds the painter with an existing mask (generate → refine).
    type: "paint-mask",
    label: "Paint Mask",
    category: "processing",
    inputs: ["image", "mask"],
    outputs: ["mask"],
    width: 288,
    defaultData: {
      label: "Paint Mask",
      fieldMappings: {},
    },
    exposableOutputs: [{ key: "mask", label: "Mask", outputType: "image" as const }],
  },
  // Output
  {
    type: "save-to-storage",
    label: "Save to Storage",
    category: "output",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Save to Storage", filename: "", format: "mp4", quality: "standard", fieldMappings: {} },
  },
  {
    type: "webhook-output",
    label: "Webhook Output",
    category: "output",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Webhook Output", url: "", params: [] },
  },
  // Character
  {
    type: "character",
    // A node still carrying this label is UNNAMED: it must equal
    // CHARACTER_NODE_DEFAULT_LABEL (@nodaro/shared, wired-character-names.ts),
    // pinned by character-name-reads.test.ts. A literal, as gen:skills reads
    // NODE_DEFINITIONS statically.
    label: "Character Asset",
    category: "character",
    inputs: ["assets", "in"],
    outputs: ["characterRef", "image"],
    // PR #2410 removed the `maxWidth: '220px'` wrapper so the node could be
    // resized horizontally via BaseNode's NodeResizeControl. Without an
    // initial `width`, newly-created character nodes render at React Flow's
    // default (which can be very wide). Set the canonical 220px so the node
    // matches its pre-#2410 visual size on creation but stays freely resizable.
    width: 220,
    defaultData: {
      label: "Character Asset",
      characterDbId: "",
      characterName: "",
      description: "",
      sourceImageUrl: "",
      gender: "other",
      style: "realistic",
      baseOutfit: "",
      characterSheet: null,
      projectId: "",
      createdAt: "",
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
      fieldMappings: {},
      expressionSheet: "",
      poseSheet: "",
      lightingSheet: "",
      anglesSheet: "",
      expressions: [],
      poses: [],
      lightingVariations: [],
      angles: [],
      bodyAngles: [],
      expressionStatus: "idle",
      poseStatus: "idle",
      lightingStatus: "idle",
      anglesStatus: "idle",
      bodyAnglesStatus: "idle",
      customVariations: [],
      motions: [],
      motionStatus: "idle",
      voice: null,
      personality: null,
    },
  },
  // Face
  {
    type: "face",
    label: "Face",
    category: "face",
    inputs: ["in"],
    outputs: ["faceRef"],
    defaultData: {
      label: "Face",
      faceDbId: "",
      faceName: "",
      description: "",
      sourceImageUrl: "",
      style: "realistic",
      projectId: "",
      createdAt: "",
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
      fieldMappings: {},
    },
  },
  // Object
  {
    type: "object",
    label: "Object/Props Asset",
    category: "object",
    inputs: ["in", "type"],
    outputs: ["objectRef", "image"],
    defaultData: {
      label: "Object/Props Asset",
      objectDbId: "",
      objectName: "",
      description: "",
      category: "other",
      style: "realistic",
      sourceImageUrl: "",
      projectId: "",
      createdAt: "",
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
      fieldMappings: {},
      angles: [],
      materials: [],
      variations: [],
      anglesStatus: "idle",
      materialsStatus: "idle",
      variationsStatus: "idle",
      customVariations: [],
      // Phase A (Object Studio) defaults — mirror LocationNodeData defaults.
      motionClips: [],
      motionStatus: "idle",
      referencePhotos: [],
      canonicalDescription: "",
      styleLock: true,
      // updatedAt omitted — set on first save
      // legacyPickerSelection omitted — populated by loadWorkflow migration
    },
  },
  // Animal/Creature (mirrors Object — Creature Studio asset model:
  // angles / poses / variations / motion clips / reference photos)
  {
    type: "creature",
    label: "Animal/Creature Asset",
    category: "creature",
    inputs: ["in", "type"],
    outputs: ["creatureRef", "image"],
    defaultData: {
      label: "Animal/Creature Asset",
      creatureDbId: "",
      creatureName: "",
      description: "",
      species: "",
      category: "",
      style: "realistic",
      sourceImageUrl: "",
      projectId: "",
      createdAt: "",
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
      fieldMappings: {},
      angles: [],
      poses: [],
      variations: [],
      anglesStatus: "idle",
      posesStatus: "idle",
      variationsStatus: "idle",
      customVariations: [],
      // Creature Studio defaults — mirror ObjectNodeData defaults.
      motionClips: [],
      motionStatus: "idle",
      referencePhotos: [],
      // Creature voice (migration 220) — null until the user picks one in
      // Studio. Mirrors the character default.
      voice: null,
      canonicalDescription: "",
      styleLock: true,
      // updatedAt omitted — set on first save
    },
  },
  // Location
  {
    type: "location",
    label: "Location Asset",
    category: "location",
    inputs: ["in", "cinematography"],
    outputs: ["locationRef", "image"],
    defaultData: {
      label: "Location Asset",
      locationDbId: "",
      locationName: "",
      description: "",
      category: "other",
      style: "realistic",
      sourceImageUrl: "",
      projectId: "",
      createdAt: "",
      executionStatus: "idle",
      generatedResults: [],
      activeResultIndex: 0,
      fieldMappings: {},
      timeOfDay: [],
      weather: [],
      angles: [],
      lighting: [],
      lightingStatus: "idle",
      seasons: [],
      seasonsStatus: "idle",
      atmosphereMotions: [],
      atmosphereStatus: "idle",
      referencePhotos: [],
      canonicalDescription: "",
      styleLock: true,
      timeOfDayStatus: "idle",
      weatherStatus: "idle",
      anglesStatus: "idle",
      customVariations: [],
    },
  },
  // Scene (Phase 1B.2 pipeline — REPLACES legacy SceneNodeDataType shape.
  // Legacy `SceneNodeDataType` is kept in the SceneNodeData union as harmless
  // dead code until the legacy `scene-node.tsx` callers are removed in a
  // follow-up cleanup.)
  {
    type: "scene",
    label: "Scene",
    category: "scene",
    inputs: ["characters", "location", "objects", "prev_last_frame"],
    outputs: ["video", "last_frame", "audio_track"],
    defaultData: {
      label: "Scene",
      scene_index: 1,
      description: "",
      emotional_beat: "setup",
      duration_seconds: 0,
      shot_input_mode: "first_frame",
      cast_keys: [],
      location_key: "",
      object_keys: [],
      continuity_from_prev: "hard_cut",
      image_model: "gpt-image-2",
      video_model: "kling",
      shots: [],
      scene_anchor_keyframe: null,
      generated_keyframes: [],
      generated_clips: [],
      composite_video: null,
      last_frame: null,
      scene_audio_track: null,
      view_mode: "storyboard",
    } satisfies SceneNodeFrontendData,
  },
  // LLM Chat
  {
    type: "llm-chat",
    label: "Generate Text - Any LLM",
    category: "ai",
    inputs: ["prompt", "references", "system-prompt"],
    outputs: ["text", "items"],
    defaultData: {
      label: "Generate Text - Any LLM",
      systemPrompt: "",
      userInput: "",
      ...LLM_CHAT_SAMPLING_DEFAULTS,
      fieldMappings: {},
      templateId: "custom",
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "text" as const }, { key: "items", label: "Items", outputType: "text" as const }],
    exposableFields: [
      { key: "systemPrompt", label: "System Prompt", type: "text" as const },
      { key: "userInput", label: "User Prompt", type: "text" as const },
      { key: "temperature", label: "Temperature", type: "slider" as const, min: 0, max: 2, step: 0.1, defaultValue: LLM_CHAT_SAMPLING_DEFAULTS.temperature },
      { key: "maxTokens", label: "Max Tokens", type: "slider" as const, min: 256, max: 16384, step: 256, defaultValue: LLM_CHAT_SAMPLING_DEFAULTS.maxTokens },
    ],
  },
  // Utility
  {
    type: "combine-text",
    label: "Combine Text",
    category: "utility",
    inputs: ["text"],
    outputs: ["text"],
    autoExecute: true,
    defaultData: {
      label: "Combine Text",
      separator: "newline",
      customSeparator: "",
      combinedText: "",
    },
  },
  {
    type: "split-text",
    label: "Split Text",
    category: "utility",
    inputs: ["text"],
    outputs: ["text"],
    autoExecute: true,
    defaultData: {
      label: "Split Text",
      separator: "newline",
      customSeparator: "",
      trimWhitespace: true,
      removeEmpty: true,
    },
  },
  {
    type: "extract-field",
    label: "Extract Field",
    category: "utility",
    inputs: ["in"],
    outputs: ["text"],
    autoExecute: true,
    defaultData: {
      label: "Extract Field",
      mode: "dropdown",
      field: "",
    },
  },
  {
    type: "json-process",
    label: "JSON Process",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    autoExecute: true,
    defaultData: {
      label: "JSON Process",
      mode: "visual",
      inputPath: "",
      filters: [],
      projections: [],
      expression: "",
    },
  },
  {
    type: "filter-list",
    label: "Filter List",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    autoExecute: true,
    defaultData: {
      label: "Filter List",
      conditions: [],
      conditionLogic: "AND",
      caseSensitive: false,
    },
  },
  {
    type: "deduplicate",
    label: "Remove Duplicates",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    autoExecute: true,
    defaultData: {
      label: "Remove Duplicates",
      field: "",
      mode: "dropdown",
    },
  },
  {
    type: "merge-lists",
    label: "Merge Lists",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    autoExecute: true,
    defaultData: {
      label: "Merge Lists",
      mode: "concat",
      deduplicate: false,
    },
  },
  {
    type: "sort-list",
    label: "Sort List",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    autoExecute: true,
    defaultData: {
      label: "Sort List",
      field: "",
      mode: "dropdown",
      sortType: "auto",
      direction: "asc",
    },
  },
  {
    type: "selector",
    label: "Selector",
    category: "utility",
    inputs: ["in"],
    outputs: ["picked", "rest"],
    autoExecute: true,
    defaultData: {
      label: "Selector",
      config: { mode: "item", itemIndex: "1" },
    },
  },
  {
    type: "reference-sheet",
    label: "Reference Sheet",
    category: "ai",
    inputs: ["in"],
    outputs: ["sheet", "panels"],
    defaultData: {
      label: "Reference Sheet",
      type: "full-reference",
      skin: "studio",
      flavour: { outputFormat: "still", withText: true, showLabels: true, aspect: "landscape", background: "grey" },
    },
  },
  {
    type: "reference-board",
    label: "Reference Board",
    category: "ai",
    inputs: ["prompt", "references"],
    outputs: ["image"],
    width: 220,
    defaultData: {
      label: "Reference Board",
      sourceMode: "image",
      boardTemplate: "character/full-board",
      provider: "gpt-image-2-6-sunburst",
      prompt: "",
      negativePrompt: "",
      aspectRatio: "2:3",
      resolution: "4K",
      fieldMappings: {},
    },
    exposableOutputs: [{ key: "result", label: "Result", outputType: "image" as const }],
  },
  {
    type: "preview",
    label: "Preview",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Preview",
      previewItems: [],
      itemOrder: [],
    },
  },
  {
    type: "router",
    label: "Router",
    category: "utility",
    inputs: ["in"],
    outputs: ["route_a", "route_b"],
    autoExecute: true,
    defaultData: {
      label: "Router",
      mode: "radio" as const,
      routes: [
        { id: "default_a", name: "Route A", active: true },
        { id: "default_b", name: "Route B", active: false },
      ],
    },
  },
  {
    type: "reduce",
    label: "Choose Best",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Choose Best",
      // The AI judge is the node's headline use ("Choose Best"); a fresh node
      // opens on it with a criteria placeholder rather than on plain joining.
      strategyId: "pick-best-llm",
      strategyConfig: { criteria: "Pick the highest-quality result.", inputKind: "text" },
    },
  },
  {
    type: "sticky-note",
    label: "Sticky Note",
    category: "utility",
    inputs: [],
    outputs: [],
    defaultData: {
      label: "Sticky Note",
      title: "Note",
      text: "",
      color: "#26221a", // "paper" — cream in light mode, warm near-black in dark (node-colors.ts)
      textColor: "#ffffff",
      width: 320,
      height: 200,
      fontSize: "base",
      bold: false,
      italic: false,
      alignment: "start",
    },
  },
  {
    type: "group",
    label: "Group",
    category: "utility",
    inputs: [],
    outputs: [],
    width: 500,
    height: 400,
    defaultData: { label: "New group" },
  },
  {
    type: "collect",
    label: "Collect",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: { label: "Collect", order: [] },
  },
  {
    type: "teleport-send",
    label: "Teleport Send",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "A",
      channel: "A",
      channelColor: "#f59e0b",
    },
  },
  {
    type: "teleport-receive",
    label: "Teleport Receive",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "A",
      channel: "A",
      channelColor: "#f59e0b",
    },
  },
  // Sub-Workflow
  {
    type: "sub-workflow-input",
    label: "Sub-Workflow Input",
    category: "utility",
    inputs: [],
    outputs: ["out"],
    defaultData: {
      label: "Sub-Workflow Input",
      routeId: "",
      ports: [{ id: "", name: "Input", mediaType: "any" }],
    },
  },
  {
    type: "sub-workflow-output",
    label: "Sub-Workflow Output",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Sub-Workflow Output",
      routeId: "",
      ports: [{ id: "", name: "Output", mediaType: "any" }],
      visibleOutputPortId: "",
    },
  },
  {
    type: "sub-workflow",
    label: "Sub-Workflow",
    category: "utility",
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Sub-Workflow",
      referencedWorkflowId: "",
      referencedWorkflowName: "",
      selectedRouteId: "",
      routeSnapshot: null,
      fieldMappings: {},
      executionStatus: "idle",
    },
  },
  // Social Media
  {
    type: "instagram-post",
    label: "Instagram Post",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "Instagram Post",
      platform: "instagram",
      action: "post-image",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "tiktok-post",
    label: "TikTok Post",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "TikTok Post",
      platform: "tiktok",
      action: "post-video",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "youtube-upload",
    label: "YouTube Upload",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "YouTube Upload",
      platform: "youtube",
      action: "upload-video",
      caption: "",
      title: "",
      description: "",
      tags: [],
      privacy: "private",
      fieldMappings: {},
    },
  },
  {
    type: "linkedin-post",
    label: "LinkedIn Post",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "LinkedIn Post",
      platform: "linkedin",
      action: "post-image",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "x-post",
    label: "X Post",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "X Post",
      platform: "x",
      action: "post-tweet",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "facebook-post",
    label: "Facebook Post",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "Facebook Post",
      platform: "facebook",
      action: "post-image",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "telegram-post",
    label: "Telegram Post",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "Telegram Post",
      platform: "telegram",
      action: "send-message",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "telegram-account-send",
    label: "Telegram Reply",
    category: "output",
    inputs: ["in"],
    outputs: [],
    defaultData: {
      label: "Telegram Reply",
      sendAs: "account",
      destination: "reply",
      text: "",
    },
  },
  {
    type: "publish-social",
    label: "Publish to Social",
    category: "output",
    inputs: ["in"],
    outputs: [],
    // No hardcoded platform — the config panel derives it from the chosen
    // connection. Blank until an account is picked.
    defaultData: {
      label: "Publish to Social",
      platform: "" as unknown as SocialPlatformType,
      action: "",
      caption: "",
      fieldMappings: {},
    },
  },
  {
    type: "telegram-trigger",
    label: "Telegram Trigger",
    category: "input",
    inputs: [],
    outputs: ["out"],
    defaultData: {
      label: "Telegram Trigger",
      messageTypeFilters: ["text", "photo", "video", "audio", "document"],
    },
  },
  {
    type: "telegram-account-trigger",
    label: "Telegram Account Trigger",
    category: "input",
    inputs: [],
    // A literal on purpose (gen:skills reads it statically); a test pins it to
    // @nodaro/shared TELEGRAM_ACCOUNT_TRIGGER_OUTPUT_HANDLES.
    outputs: ["out", "videoLink", "postText", "postLink"],
    defaultData: {
      label: "Telegram Account Trigger",
      chatIds: [],
      messageTypeFilters: [],
      keywords: [],
      includeOutgoing: false,
      inboxMode: false,
      isActive: false,
    },
  },
  {
    type: "telegram-channel-feed",
    label: "Telegram Channel Feed",
    category: "input",
    inputs: [],
    outputs: ["json", "text"],
    defaultData: {
      label: "Telegram Channel Feed",
      channel: "",
      limit: 5,
    },
  },
  // Collections (where a workflow's records live)
  {
    type: "collection-read",
    label: "Read Collection",
    category: "input",
    inputs: [],
    outputs: ["json", "text"],
    defaultData: {
      label: "Read Collection",
      collectionId: "",
      windowAmount: 24,
      windowUnit: "hours",
      limit: 50,
      order: "newest",
      textFormat: "headlines",
      usage: "all",
    },
  },
  {
    type: "inspiration-read",
    label: "Read Inspiration",
    category: "input",
    inputs: [],
    outputs: ["json", "text"],
    defaultData: {
      label: "Read Inspiration",
      platform: "all",
      tag: "",
      period: "window",
      windowAmount: 7,
      windowUnit: "days",
      limit: 20,
      order: "newest",
    },
  },
  {
    type: "competitor-read",
    label: "Read Competitor",
    category: "input",
    inputs: [],
    outputs: ["json", "text"],
    defaultData: {
      label: "Read Competitor",
      competitorId: "",
      platform: "all",
      role: "all",
      period: "window",
      windowAmount: 7,
      windowUnit: "days",
      limit: 20,
      order: "newest",
    },
  },
  {
    type: "collection-write",
    label: "Save to Collection",
    category: "output",
    inputs: ["in", "image", "video"],
    outputs: ["json"],
    defaultData: {
      label: "Save to Collection",
      collectionId: "",
      title: "",
      text: "",
      link: "",
      dedupeKey: "",
      fieldMappings: {},
      markSourceUsed: false,
    },
  },
  // Components
  {
    type: "component",
    label: "Component",
    category: "utility" as const,
    inputs: ["in"],
    outputs: ["out"],
    defaultData: {
      label: "Component",
      appSlug: "",
      appVersionId: "",
      pinnedVersion: 0,
      componentMetadata: { inputs: [], outputs: [], exposedSettings: [] },
      exposedSettings: {},
      creatorName: "",
      creatorId: "",
      estimatedCredits: 0,
      executionStatus: "idle",
    },
  },
  // Generative Pipeline (Story → Video)
  {
    type: "generative-pipeline",
    label: "Story → Video",
    category: "scene",
    inputs: ["story_prompt"],
    // Terminal node — no output handle. Runs out-of-band (POST /v1/pipelines);
    // the DAG executes it as a no-op leaf so its result can't be routed
    // downstream. Empty so node-compatibility never offers it as a source.
    outputs: [],
    defaultData: {
      label: "Story → Video",
      target_duration_seconds: 35,
      format: "short_film",
      output_resolution: "720p",
      mode: "manual",
    },
  },
]

/** Every node definition: the legacy literal ∪ the node units, each unit at its position.after. */
export const NODE_DEFINITIONS: ReadonlyArray<NodeTypeDefinition> = composeNodeDefinitions(LEGACY_NODE_DEFINITIONS, UNIT_DEFINITIONS)

export const NODE_DEF_MAP: ReadonlyMap<string, NodeTypeDefinition> = new Map(NODE_DEFINITIONS.map((d) => [d.type, d]))
