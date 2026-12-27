import { buildSpeakerViewPayload } from "./speaker-view-payload.js"
import { getEffectiveProviders, manualReferenceImages } from "@nodaro/shared/workflow"
import { klingImage4PricedItems, klingImage4Subjects, type SubjectSourceRef } from "../../lib/kling-image-4-subjects.js"
import type { SpeakerViewClipFacts, SpeakerViewTracksResolved } from "@nodaro/render-rules"
import { moodboardWarnings, type ResolvedUserDirection } from "../../lib/user-direction-result.js"
import { aiAvatarCreditIdOf, switchXQuoteCreditId } from "../../lib/probed-credit-ids.js"
import { buildSpeakerFramesPayload } from "./speaker-frames-payload.js"
import { DUBBING_VOICE_LOCK_MESSAGE, dubbingModelIdentifier } from "../../lib/dubbing-model.js"
import { retiredEditProviderReason, taskChainedEditNotUpscaleReason } from "../../lib/retired-edit-providers.js"
import { SUNO_WAV_DEMUCS_MESSAGE, SUNO_WAV_NO_STEM_IDS_MESSAGE, SUNO_WAV_STEM_CODE } from "../../lib/suno-id-source.js"
import { pixverseExtendPromptProblem, pixverseExtendSeconds } from "../../lib/extend-native.js"
import { imageCollageCreditModelIdentifier } from "../../lib/image-collage-credit-id.js"
import { FORCED_ALIGNMENT_CREDIT_ID, REMOVE_BACKGROUND_CREDIT_ID } from "../../lib/fixed-row-credit-ids.js"
import {
  pro3DRenderShotStills,
  type Scene3DReference,
  scene3DInputAssetsForEngine,
  type Scene3DInputAsset,
  newScene3DRevisionId,
  resolveScene3DAuthoringEngine,
  scene3DPlanSchema,
  PRO3D_RENDER_CREDIT_ID,
  PRO3D_RENDER_DEFAULT_ENGINE,
  buildPro3DRenderSource,
  pro3DRenderTimingOverrides,
  renderVideoCreditId,
  type Scene3DPlan,
  scene3DAnyPlanSchema,
  scene3DPlanSchemaVersion,
  type Scene3DPlanV2
} from "@nodaro/shared/scene3d"
import {
  assertCanvasExecutionAllowed
} from "@nodaro/shared/pipeline"
import {
  OVERLAY_MAX_VARIANTS,
  overlayVariantIdFromHandle,
  VIDEO_MASK_LIMITS,
  resolveVideoMaskProvider,
  resolveVideoMaskZone,
  resolveVideoMaskRedetectSec,
  resolveMaskCompositeSettings,
  maskCompositeFillOf,
  maskCompositeUsesForeground,
  resolveVideoDepthColormap,
  resolveVideoDepthModelSize,
  resolveVideoDepthProvider,
  videoDepthLevers,
  VIDEO_DEPTH_RESOLUTIONS
} from "@nodaro/shared/media"
import {
  clampEditPlanClipCount,
  resolveEditPlanSources,
  describeAudioSyncOffsetIssue,
  type AudioSyncOffsetSource,
  CAMERA_SWITCH_CREDIT_ID,
  cameraSwitchEdlProblem,
  cameraSwitchSettingsPayload,
  transcriptSpeakerLabels,
  type CameraSwitchNodeSettings,
  resolveSlideshowTransition,
  clampSmartCutWindow,
  normalizeTranscript,
  editPlanReserveCreditId,
  parseEditPlanMode,
  EDIT_PLAN_MODES,
  asEditPlanTier,
  transcriptDurationSec
} from "@nodaro/shared/edl"
import { cameraSwitchSpeakerMapProblem, SCENE3D_BRIEF_MAX_CHARS, cameraSwitchSpeakerMapProblemText, editPlanSourceKind, EXTEND_VIDEO_DEFAULT_PROVIDER, geminiOmniExtendAddedCreditId, isGeminiOmniExtendProvider, isSeedanceExtendPricedBySecondsSent, loopVideoRunFields, nodaroVideoUpscaleModeCreditId, nodaroVideoUpscaleModeTierOf, ownTaskInputOf, pickSunoSeparateSource, seedanceExtendRateCreditId, switchXMaxResolutionOf, TOPAZ_VIDEO_UNIT_CREDIT_ID, topazTargetFpsOf, trimVideoRunFields, type UpstreamTaskGraph } from "@nodaro/render-rules"
import {
  assembleVideoOverlayRequest,
  formatVideoOverlayError,
  validateVideoOverlayRequest,
  videoOverlayCompositionKey,
  videoOverlaySlotSources,
  type VideoOverlayNodeFields,
  type FrameFit,
  type FrameDelivery,
  characterReferencesFromWired,
  pricedReferenceVideoUrls,
  seatCharacterVideos,
  videoCharacterRefCap,
  videoCharacterVideoCap,
} from "@nodaro/shared/video"
import {
  defaultImageModel,
  pricedSentImages,
  IMAGE_MODEL_ROLE_DEFAULTS,
  isDraftFinalizeProvider,
  SEEDANCE_DRAFT_FINALIZE_PROVIDER,
  seedanceDraftFinalizeResolutionOf,
  type SourceImageSize,
  MODEL_CATALOG,
  hasFeature,
  normalizeModelInput,
  ttsDirectionFor,
  ttsVoiceForModel,
  getTtsCapabilities,
  replicaOf,
  ttsReplicaProblem, imageToImageSentImages } from "@nodaro/shared/model-catalog"
import { applyOrder, generateImageNodeProvider, getNodeImageUrl, orderedSourceImages, sourceImageNodeProvider } from "./source-image.js"
import { aspectRatioForLoraModel } from "../../lib/image-auto-aspect.js"
import {
  effectiveContentModel,
  contentRecipeCreditId,
  contentIdeasCreditId,
  clampContentIdeasCount,
  CONTENT_RECIPE_SOURCE_MAX,
  CONTENT_IDEAS_MAX_RECIPE_INPUTS,
  CONTENT_IDEAS_BRAND_MAX,
  CONTENT_IDEAS_LANGUAGE_MAX,
  LTX_EXTEND_PER_SECOND_CREDIT_ID,
  isDrivingAudioRun,
  ltxExtendDurationSec,
  LTX_RETAKE_PER_SECOND_CREDIT_ID,
  ltxRetakeDurationSec,
  textToAudioCreditId,
  applyEdlCreditId,
  buildCreditModelIdentifier,
  sunoCreditType,
  resolveImageGenCreditIdentifier,
  buildVideoCreditModelIdentifier,
  motionTransferEstimatePrice,
  AUDIO_ISOLATION_RATE_ID,
  VOICE_CHANGER_RATE_ID,
  motionTransferResolution,
  isClipPricedV2vProvider,
  videoToVideoClipRateOf,
  videoToVideoSentResolution,
  lipSyncAudioRateOf,
  referenceAudioLipSyncCreditId,
  isDrivingAudioLipSyncProvider,
  drivingAudioLipSyncResolution,
  drivingAudioQuoteId,
  resolveCinematicCreditId,
  buildVideoAnalysisCreditId,
  buildVideoAuditCreditId,
  validateAiAvatarPayload,
  validateCinematicAvatarPayload,
  speedRampCreditId,
  tailExtendCreditId,
  pixverseExtendCreditId,
  grokExtendCreditId,
  grokExtendSeconds,
  pixverseExtendQuality,
  resolveTopazUpscale,
  resolveUpscaleFactor,
  NANO_BANANA_3_UPSCALE_MODEL_ID,
  nanoBanana3UpscaleResolution,
  resolveNormalizedImageGen,
  imageFormatInputOf,
  sunoMashupCreditId,
  sunoMaxCreditId,
  sunoMaxProblem,
  infinitalkCreditId,
  speechToVideoRun,
} from "@nodaro/shared/credits"
import {
  TELEGRAM_ACCOUNT_SEND_NODE_TYPE,
  telegramSendAsOf,
  telegramSendDestinationOf,
  socialSearchRequestFromNode,
  socialSearchCreditId,
  socialSearchPickTop,
  PLATFORM_SPECS,
} from "@nodaro/shared/social"
import {
  DEFAULT_TEXT_TO_AUDIO_PROVIDER,
  TTS_OUTPUT_FORMATS,
  dialogueProviderOf,
  getDialogueCapabilities,
  dialogueLineStyleFor,
  dialogueOutputFormatFor,
  dialogueProblem,
  dialogueReplicaOf,
  dialogueReplicaVoices,
  dialogueSpeakerDirectionFor,
  dialogueTakesFillerWords,
  dialogueVoicesForModel,
  applyDefaultVideoSelection,
  applyVideoNegativePrompt,
  resolveVideoProviderForMode,
  resolveVideoModeForInputs,
  videoProviderRequiresImage,
  videoRunDeclaresReferenceMode,
  isSeedance2Provider,
  isSeedanceVideoEditProvider,
  videoToVideoProviderOf,
  isTailExtendProvider,
  isPixverseExtendProvider,
  isGrokExtendProvider,
  canonicalVideoProvider,
  listedSeedanceTaskType,
  isMinimaxH3Provider,
  isWan3Provider,
  isGeminiOmniProvider,
  videoProviderTakesLoneEndFrame,
  videoStartFrameOnlyProblem,
  videoHdrResolutionProblem,
  videoNamedFrameProblem,
  videoRunsHdr,
  PRICING_DEFAULT_RESOLUTION,
  wanRun,
  supportsExtendRender,
  COMPOSER_PLAN_MAP,
  ASPECT_RATIO_DIMENSIONS,
  FLUX_LORA_CHARACTER_MODEL_ID,
  extractCharacterLoraFields,
  resolveGvpAnchorWire,
  DEFAULT_TRANSCRIBE_NODE_PROVIDER,
  CAPTION_TRANSCRIBE_LANES,
  transcribeLaneSupportsWordTimestamps,
  resolveMusicProvider,
  MUSIC_CREDIT_ID,
  getMaxTtsChars,
  sunoSeparateCreditId,
  DEFAULT_SUNO_STEM_NAME,
  SUNO_SEPARATE_TYPES,
  SUNO_STEM_NAMES,
  type SunoSeparateType,
  type SunoStemName,
  isTopazVideoResolution,
  audioSoundtrackActive,
  withoutLipSyncLeversNotTaken,
  NODARO_VIDEO_UPSCALE_PROVIDER,
  nodaroVideoUpscaleModeOf,
  isNodaroVideoUpscaleMode,
  TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER,
  retiredLipSyncProviderMessage,
  lipSyncResolutionRefusal,
  editVideoProProviderRefusal,
  SUNO_MASHUP_LYRICS_MAX,
  sunoMashupVocalsOf,
  sunoMashupVocalsRefusal,
  sunoMashupLinesPerTurnOf,
  sunoMashupLinesPerTurnRefusal,
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_SEPARATION_ID,
  SEED_AUDIO_V2A_ID,
  veoExtendTier,
} from "@nodaro/shared/models"
import {
  isRenderNodeType,
  renderPlanBasis,
  renderPlanClipKey,
  renderLoneRow,
  renderPlanRowClipKeys,
  renderRunQuality,
  renderSentRowStamps,
  type RunResultRowStamp,
  readScriptSettings,
  readPromptAffixes,
  PROMPT_PREFIX_KEY,
  PROMPT_SUFFIX_KEY,
  transcribeWordTimestampsRefusal,
  transcribeTranslationRefusal,
  transcribeTargetLanguageOf,
  isSettingsHintEdge,
  nodeAspectRatio,
} from "@nodaro/shared/nodes"
/**
 * Build BullMQ job payloads for each node type from node data + resolved inputs.
 * Returns { jobName, queueName, payload } for worker-queued nodes.
 */

import type { SimpleNode, SimpleEdge, ResolvedInputs, NodeExecutionState, WorkflowNodeData } from "./types.js"
// Node units (tools/units/README.md): every unit's payload.ts (UNIT_PAYLOADS, a
// lookup by the node's type) and its execution.requires (REQUIRED_MEDIA_INPUTS).
// @registry-enumerates REQUIRED_MEDIA_INPUTS carries every node unit's execution.requires
import { UNIT_PAYLOADS } from "../../nodes/_generated/engine.js"
import { UNIT_NODE_DESCRIPTORS } from "../../lib/unit-descriptors.js"
import { composeRecord, unitRecord } from "../../lib/unit-compose.js"
import { normalizeCollageLabels } from "../../providers/image/collage-badges.js"

// Shared logic from packages/shared — single source of truth
import { resolveVideoRequestNorm, videoRequestSendsPicture } from "../../lib/video-request-norm.js"
import { imageLaneGenerationType } from "../../lib/veo-generation-type.js"
import { lipSyncRunResolution, seedanceDraftField, seedanceVideoEditRun, tailExtendRunLevers, videoGenerationRunLevers, videoGenerationRunNorm, videoGenerationRunNormLog } from "../../lib/video-run-levers.js"
import { videoCreditIdOf, type VideoCreditIdArgs } from "../../lib/video-credit-id.js"
import { LEGACY_VIDEO_NODE_DEFAULT_PROVIDER } from "../../lib/generated-video-length.js"
import {
  PLUGIN_NODE_VOICES_UNREAD_MESSAGE,
  PLUGIN_SPEECH_NODE_TYPES,
  dialogueLinesOf,
  nodeAsBuilt,
  ttsVoiceOf,
  voiceChangerVoiceOf,
  voicesToJudge,
} from "./dispatched-voices.js"
import {
  collectAncestorRefs as sharedCollectAncestorRefs,
  LOCATION_REFERENCE_PHOTO_KINDS,
  locationReferencePhotoKindLabel,
  type LocationReferencePhotoKind,
  characterMentionableAssetArrays,
  referenceSheetCreditId,
  resolveEffectiveSourceType,
  characterMentionSlug,
  wiredCharacterNamesOf,
  wiredCharacterKey,
  wiredCharacterVideoUrls,
  aliasRetiredCharacterMentions,
  entityImageUrl,
  expandExtraRefsToConnectedReferences,
  findImageMentionTokens,
  knownImageSlugsFromRefs,
  findEntityMentionTokens,
  knownEntitySlugsFromRefs,
  type ExtraRefInput,
  type ExtraRefCharacterContext,
} from "@nodaro/shared/entities"
import { resolveVideoAnalysisModel, buildLlmCreditIdentifier, motionGraphicsFeature, LLM_FEATURE_DEFAULTS } from "@nodaro/shared/llm-models"
import { extractReferencedLabels, combineSameLabelRefs, refHandleCategory, canonicalVarName, resolveNodeRefs, referenceModalityForHandle, countRefModalityEdges as countRefModalityEdgesCore, type ReferenceModality, unresolvedRefTokens, classifyRefToken, parseNodeRef, replaceNodeRefTokens } from "@nodaro/shared/workflow"
import { PARAMETER_NODE_TYPES, VIDEO_ONLY_PARAMETER_NODE_TYPES, EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES } from "@nodaro/shared/catalogs"
import { captionRoutesToRemotion, normalizeCaptionNumericLevers, styleCaptionPlan } from "@nodaro/shared/captions"
import { composeNegative, computeNodePrompt, appendPromptHints, joinSentences, computeScriptTopic, applyPromptAffixes, NODE_PROMPT_CANDIDATE_FIELDS, speechTextBeforeCap, dialogueTextBeforeCap } from "@nodaro/prompts/prompt-fields"
import { resolveTemplate, applyTemplate, collectIdentityLockClause as sharedCollectIdentityLockClause, characterLockToRefLock, buildCharacterPrompt, buildObjectPrompt, buildCreaturePrompt, buildLocationPrompt, buildFaceTemplateInputs, ownMotionHint } from "@nodaro/prompts/doctrine"
import {
  assembleImageInput,
  appendMusicMeta,
  composeSoundHintFromConnections,
  truncateForField,
  appendField,
  assembleSunoInput,
  type SoundConsumerType,
  type SoundComposition,
  resolveVideoReferenceCore,
  buildSeedanceVideoEditPrompt,
  composeVideoPromptText,
  effectiveVideoPromptCeiling,
  videoPromptCeilingFor,
  foldVideoPrompt,
  type CharacterMeta,
  type VideoPromptHint,
} from "@nodaro/prompts/assembly"
import { readDirectionFields, readStructuredFields, readSubjectFields, buildImagePrompt, buildScenePrompt, subjectVideoHintModeFor, type DirectionFields, type StructuredPromptFields, type SubjectFields } from "@nodaro/prompts/prompt-builder"
import { getParameterPromptHint, isMinorAge, containsMinorAgeHint, wiredPickerHint } from "@nodaro/prompts/picker-catalogs"
import { hookPlateCaptionSegments, CAPTION_SEGMENT_LEVER_KEYS } from "@nodaro/prompts/presets"
import { labelRefHintContext } from "./label-ref-hint-context.js"
import type { CharacterDef, ConnectedReference, SceneData } from "@nodaro/shared/types"
import { boardQuality, boardResolution, plainEntityCreditIdentifier, workflowEntityCreditIdentifier } from "../../lib/entity-credit-identifier.js"
import { backendHybridRoles } from "../../lib/reference-format.js"
import { maskFormatConflict } from "../../lib/image-format-schema.js"
import { wiredImageVideoReferences } from "../../lib/image-video-reference.js"
import { selectLoraRoutingForMentions } from "../../lib/character-lora.js"
import { config, llmMeteredPricing } from "../../lib/config.js"
import { resolveScriptModelId, type ScriptProvider } from "../../providers/script/script-generator.js"
import { availabilityChecksFor, isNodeDenied, nodeNotAvailableError, isModelDenied, modelNotAvailableError, modelRestrictionConfigured, namesHouseModel, noLongerServedModelsOf, stringsNamedIn, unservedHouseModelsOf, USER_VIEWER, type AvailabilityViewer } from "../../lib/surface-deny.js"
import { jobRunModelOfBuild } from "../../lib/run-model.js"
import {
  addCaptionsEngine,
  captionRenderTranscribes,
  defaultCaptionEngineCannotServe,
  defaultCaptionEngineCannotServeMessage,
  noCaptionEngineOfferedError,
} from "../../lib/add-captions-engine.js"
import { trainedCharacterModelWithheld } from "../../lib/trained-character-model.js"
import { servesEveryHouseModel } from "../../lib/house-models-served.js"
import { providerIsItsModel } from "../../lib/provider-model.js"
import { VIDEO_RETAKE_MODEL } from "../../workers/handlers/default-models.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { scene3DFrameFromNode, scene3DNodePreflightError, scene3DReferencesFromNode } from "../../lib/scene3d-node.js"
import { scene3DReferenceListError } from "../scene3d/index.js"
import { mergeScene3DReferences } from "../scene3d/scene3d-references.js"
import { imageRequiredMessage } from "../../lib/video-image-required.js"
import { assertNoVideoRemakeEngineOnNode } from "../../lib/video-remake-engine-quote.js"
import { viduQ4InputProblem } from "../../lib/vidu-q4-inputs.js"
import { imagePromptTooShort } from "../../lib/image-prompt-minimum.js"
import { baseImageReservedSeats, imageInputLimitProblem } from "../../lib/image-input-limit.js"
import { aspectRatioForStrictModel } from "../../lib/aspect-ratio.js"
import { kieImageModelSent } from "../../providers/kie/image-edit-sibling.js"
import { kling4InputProblem } from "../../lib/kling4-inputs.js"
import { kling3NodeSettingsAsRun } from "../../lib/kling3-shots.js"
import {
  judgeResolvedVoices,
  judgeUnnamedVoices,
  voiceLockActive,
  VOICE_NOT_AVAILABLE_CODE,
  VOICE_NOT_AVAILABLE_MESSAGE,
  type VoiceGender,
} from "../../lib/voice-policy.js"
import { judgeNamedVoiceModel } from "../../lib/voice-lock.js"
import { distinctMovedVoices } from "../../lib/dialogue-voice-pool.js"
import { ONE_OFF_CLONE_CONSENT_MESSAGE, replicaConsentIsFor } from "../../lib/voice-clone-consent.js"
import { resolveOmittedTtsProvider } from "../../lib/omitted-tts-provider.js"
import { speechRunsAs } from "../../lib/speech-credits.js"
import { applyPromptPolicies } from "../../lib/prompt-policy.js"
import { ltxCameraMotionFromUpstream } from "../../lib/ltx-camera-motion.js"
import { buildEffectiveEdl, effectiveRenderBasis, validateEffectiveEdl } from "../../lib/apply-edl-plan.js"
import { audioSyncCreditId } from "../../lib/audio-sync-credit-id.js"
import { AUDIO_SYNC_MAX_SOURCES, AUDIO_SYNC_MIN_SOURCES } from "../../providers/audio/audio-sync-budget.js"
import { extractSavedNodeOutput, extractSourceNodeOutput, getPrimaryOutput, savedOutputFor } from "./output-extractor.js"
import { savedDataAllowed, listFor } from "./saved-data.js"
import {
  appendScene3DStillScopingLines,
  collectScene3DLayoutReferences,
  scene3DLayoutVideoCaptions,
  scene3DUnreferencedFiguresWarning,
  type Scene3DLayoutReference,
} from "./scene3d-reference-scoping.js"
import { IMAGE_SOURCE_TYPES, VIDEO_SOURCE_TYPES, AUDIO_SOURCE_TYPES, isSourceNode } from "./execution-graph.js"
import { OVERLAY_MAX_LAYERS } from "../../providers/image/overlay-contract.js"
import { captionsNeedWordTimings, dropNullCaptionLevers } from "../../providers/video/caption-segments.js"
import { editPlanModeRefusal } from "../../lib/private-plugins/edit-plan-mode-gate.js"
import { withoutServerOnlyKeys } from "../../lib/server-only-keys.js"
import { sunoAddTrackPayload, sunoAddTrackPayloadProblem } from "./payload-suno-add-track.js"

/** A Seed Audio 1.5 prompt under the deployment prompt policy (kind "audio"), as its routes apply it. */
function seedAudioPolicedPrompt<T extends string | undefined>(prompt: T): T {
  if (typeof prompt !== "string" || prompt.length === 0) return prompt
  return applyPromptPolicies({ prompt, negativePrompt: "", kind: "audio" }).prompt as T
}

/**
 * Throw when the prompt an entity or Scene job sends is shorter than its model
 * takes (`imagePromptTooShort`), before any job row or reservation exists: those
 * lanes send a node's raw description or prompt when it has no name or scene
 * fields to build one from. A no-op for every model with no minimum.
 */
function assertImagePromptLongEnough(provider: string, prompt: string | undefined): void {
  const tooShort = imagePromptTooShort(provider, prompt)
  if (tooShort) throw new Error(tooShort.message)
}

/** Throw the Vidu Q4 input rule's message (a no-op for every other provider). */
function assertViduQ4Inputs(args: Parameters<typeof viduQ4InputProblem>[0]): void {
  const problem = viduQ4InputProblem(args)
  if (problem) throw new Error(problem.message)
}

/**
 * Throw the start-frame-only rule's message (`videoStartFrameOnlyProblem`:
 * Grok Imagine Video 1.5 at 1080p takes a start frame only) before any jobs row
 * or reservation — a deterministic refusal like "requires an input image". A
 * no-op for a run with no start frame (the image-required rule owns that) and
 * for every model that declares no such resolution.
 */
function assertVideoStartFrameOnly(args: {
  provider: string | undefined
  resolution: string | undefined
  durationSec: number | string | undefined
  startFrameUrl: string | undefined
  endFrameUrl: string | undefined
  inBetweenFrameUrls: readonly string[] | undefined
}): void {
  if (!args.startFrameUrl) return
  const problem = videoStartFrameOnlyProblem(args.provider, {
    resolution: args.resolution,
    durationSec: args.durationSec,
    hasEndFrame: !!args.endFrameUrl,
    inBetweenFrameCount: args.inBetweenFrameUrls?.length ?? 0,
    nothingCharged: true,
  })
  if (problem) throw new Error(problem.message)
}

/** Every Edit Plan mode this app knows — the orchestrator's plannable set,
 *  since it loads no plugin to read a declaration from. */
const KNOWN_EDIT_PLAN_MODES: ReadonlySet<string> = new Set(EDIT_PLAN_MODES)

// ---------------------------------------------------------------------------
// Character definitions + prompt template types (from workflow settings)
// ---------------------------------------------------------------------------

export interface CharacterDefinition {
  id: string
  name: string
  type: "reference" | "description"
  category?: "character" | "face" | "location" | "object"
  referenceImageUrl?: string
  description?: string
}

export interface WorkflowSettings {
  characterDefinitions?: CharacterDefinition[]
  flowPromptTemplates?: Record<string, string>
  /** User-level prompt templates from profiles.prompt_templates */
  userPromptTemplates?: Record<string, string>
}

/** Context passed to buildPayload for nodes that need workflow-level data. */
export interface PayloadBuildContext {
  settings?: WorkflowSettings
  nodes?: SimpleNode[]
  edges?: SimpleEdge[]
  nodeStates?: Record<string, NodeExecutionState>
  /** `node.data` as the AUTHOR left it — snapshotted by `node-executor.ts`
   *  BEFORE `resolveFieldMappings` rewrites `data.<field>` with an upstream
   *  node's output. Only the §4.6 settle pass reads it, to tell an authored
   *  prompt field from one a mapping / `{}` injection filled with DATA (see
   *  `settleAuthoredPromptFields`). Absent for direct callers (single-node
   *  parity, tests), where every field is authored by definition. */
  authoredData?: Record<string, unknown>
  /** Who the run belongs to, for the node-availability backstop below — the
   *  EXECUTION's user (an app run executes as its runner, a scheduled run as
   *  the workflow's owner), resolved by the caller through
   *  `viewerForNode` because this builder is synchronous. ABSENT = a user:
   *  a caller that does not say who is asking never gets the admin's view. */
  viewer?: AvailabilityViewer
  /**
   * The EXECUTION's user id (an app run's runner, a scheduled run's owner): a one-off voice clone's consent
   * must be theirs (`replicaConsentIsFor`, decided 2026-11-13). ABSENT = no clone runs.
   */
  runUserId?: string
  /** The list ROW a fan-out iteration reads (`plan.rows[i]`), absent for a node
   *  run once and for a Repeat xN copy nothing list-drives. A render reads its
   *  plan clip's identity from it. */
  listRow?: number
  /** Whether the loaded plugin charges Edit Plan per started minute
   *  (`supports().editPlanPerMinute`, decided 2026-10-07), resolved by the
   *  caller (`editPlanPerMinuteActive`) because this builder is synchronous.
   *  ABSENT = steps, the reserve every plugin accepts. */
  editPlanPerMinute?: boolean
  /** The displayed size of the image this node transforms, read by the caller
   *  (`node-executor.ts`, from `autoAspectSourceImageUrl`'s url) because this
   *  builder is synchronous. Only "auto" on a model without a native auto uses
   *  it: the payload gets the model's ratio nearest the source's shape, the
   *  same answer the image routes give. ABSENT = unknown, and "auto" keeps its
   *  usual fallback. */
  sourceImage?: SourceImageSize
  /** Speaker View's face tracks as its run sends them (P3.9): the app's
   *  labels, the tracks' part of the render basis and the Speaker Frames job's
   *  sources, resolved by the caller (`resolveSpeakerViewTracksForRun`, which
   *  reads that job and, for the region match, the stored body) because this
   *  builder is synchronous. ABSENT = no tracks wired. */
  speakerViewTracks?: SpeakerViewTracksResolved
  /** What the server measured about a Speaker View's wired VIDEO (decided
   *  2026-10-11, D16): its real length and size, measured once by the caller
   *  (`speakerViewClipOfRun`) because this builder is synchronous. ABSENT = no
   *  video wired. */
  speakerViewClip?: SpeakerViewClipFacts
  /** The voice lock (B4c): the gender of each voice a speech node dispatches
   *  (`dispatchedVoicesOf`), resolved by the caller (`node-executor.ts` →
   *  `resolveVoiceGenders`, lib/voice-gender.ts) because this builder is
   *  synchronous. Read only under a lock. A voice it does not cover is judged
   *  by the premade catalog alone, so a caller that skips the lookup has every
   *  non-premade voice refused: fail-closed by construction. ABSENT = nothing
   *  resolved. */
  voiceGenders?: ReadonlyMap<string, VoiceGender | undefined>
  /** The voice lock (B4c) for a node a PLUGIN serves that speaks
   *  (`PLUGIN_SPEECH_NODE_TYPES`): the voices it will speak in, read under a
   *  lock with the reader its plugin declares, by the caller
   *  (`pluginVoicesTheBuildDispatches`) because this builder is synchronous;
   *  their genders ride `voiceGenders`. ABSENT under a lock = nobody could read
   *  them (no reader declared, or a caller that skipped the read), and the
   *  node is refused: fail-closed by construction. */
  pluginNodeVoices?: readonly string[]
  /** The caller's own palette / moodboard a Generate Image node's stored
   *  `direction` names (`palette:<id>` / `moodboard:<id>`), resolved by the
   *  caller (`userDirectionForNode`, the route's own resolver) because this
   *  builder is synchronous: their clauses and the moodboard's images as
   *  fill-only style references. ABSENT = the node names none. */
  userDirection?: ResolvedUserDirection
}

// ---------------------------------------------------------------------------
// Required media inputs (B3) — DAG/single-node parity
// ---------------------------------------------------------------------------

export interface RequiredMediaInput {
  /** Resolved-input keys, in precedence order. The node's `data[key]` is
   *  checked as the fallback for each, matching the `resolvedInputs.x || data.x`
   *  shape the cases already use. Satisfied when ANY of them yields a non-empty
   *  string OR a non-empty array (the accumulate lanes — `videoUrls`,
   *  `imageUrls`, `audioUrlsWithSourceIds`, …). */
  readonly anyOf: readonly string[]
  /** Drives the error code: `<kind>_required`. */
  readonly kind: "video" | "audio" | "image"
  /** What to tell the user to connect ("a video", "an audio track", …). */
  readonly noun: string
  /** Only when the requirement depends on a setting: it applies when this
   *  returns true for the node's data (absent = always). Mask Composite's
   *  foreground is required by the video fill only. */
  readonly when?: (data: Readonly<Record<string, unknown>>) => boolean
}

/**
 * Media inputs a node cannot run without — the DAG-side twin of the frontend's
 * per-node refusals in `execute-node.ts` (`"no video input"`, `"no audio
 * input"`, `"Connect a video to edit"`, …).
 *
 * WHY A TABLE AND NOT 70-ODD EDITS. The `resolvedInputs.x || data.x` shape
 * appears at ~72 sites and `upscale-image` / `remove-background` have no
 * fallback at all. Guarding each case by hand is the drift the root CLAUDE.md
 * warns about; a table consulted ONCE before the switch means a new media node
 * is covered by adding one row, and the parity test in
 * __tests__/payload-builder-media-required.test.ts fails the build when the
 * frontend guards a node this table neither covers nor exempts by name.
 *
 * WHY BEFORE THE SWITCH. `node-executor.ts` deletes the placeholder `jobs` row
 * when buildPayload throws, and the credit reservation happens AFTER the build
 * — so a throw here costs the user nothing. The old behaviour enqueued the job,
 * reserved credits, and failed at ffmpeg with "Invalid URL" (the two 2026-08-18
 * merge-video-audio rows).
 *
 * ONE ROW PER NODE, ONE OR MORE REQUIREMENTS. A row is a single requirement or
 * an array of them (AND: every entry must be satisfied). The six two-input
 * nodes (merge-video-audio, still-to-video, speech-to-video, motion-transfer,
 * lip-sync, face-swap) carry both halves, mirroring the frontend, which refuses
 * both. face-swap's face half reads the resolver's own `faceImageUrl` lane (the
 * wired `face` handle), so a graph with no face is refused here instead of
 * crashing at the provider.
 *
 * KEYS ARE READ FROM THE CASE. Every `anyOf` key below is a source the matching
 * case actually consults, INCLUDING its non-media alternatives (`youtubeUrl`,
 * `sourceUrl`, `kieTaskId`) — a media-only row for those nodes would refuse
 * graphs that run today, the one failure mode a regression-guard must not have
 * (M-12b). Nodes whose media is assembled from a graph traversal or a mention
 * lane are deliberately absent and exempted by name in the test.
 */
export const REQUIRED_MEDIA_INPUTS: Readonly<Record<string, RequiredMediaInput | readonly RequiredMediaInput[]>> = composeRecord<RequiredMediaInput | readonly RequiredMediaInput[]>("REQUIRED_MEDIA_INPUTS", {
  // --- Image in ---
  "upscale-image": { anyOf: ["imageUrl"], kind: "image", noun: "an image" },
  "remove-background": { anyOf: ["imageUrl"], kind: "image", noun: "an image" },
  "generate-mask": { anyOf: ["imageUrl", "generatedImageUrl"], kind: "image", noun: "an image" },
  "image-collage": { anyOf: ["imageUrls", "imageUrlsWithSourceIds"], kind: "image", noun: "at least one image" },
  "image-overlay": { anyOf: ["imageUrl"], kind: "image", noun: "a base image" },
  "slideshow": { anyOf: ["imageUrls"], kind: "image", noun: "at least one image" },
  // BOTH halves — the still AND the audio that sets the output length.
  "still-to-video": [
    { anyOf: ["imageUrl"], kind: "image", noun: "an image" },
    { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  ],
  "speech-to-video": [
    { anyOf: ["imageUrl"], kind: "image", noun: "an image" },
    { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  ],
  "motion-transfer": [
    { anyOf: ["imageUrl"], kind: "image", noun: "a character image" },
    { anyOf: ["videoUrl"], kind: "video", noun: "a motion video" },
  ],
  "lip-sync": [
    { anyOf: ["imageUrl", "videoUrl"], kind: "image", noun: "a portrait image or a video" },
    { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  ],
  "face-swap": [
    { anyOf: ["faceImageUrl"], kind: "image", noun: "a face image" },
    { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  ],

  // --- Video in ---
  // BOTH halves. The audio half names the two keys the case actually reads
  // (`resolvedInputs.audioSources` then `resolvedInputs.audioUrl`); the shared
  // predicate also accepts the node's own `data.*`, which can only be more
  // permissive, never refuse a graph the case would have built.
  "merge-video-audio": [
    { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
    { anyOf: ["audioSources", "audioUrl"], kind: "audio", noun: "an audio track" },
  ],
  "extract-audio": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "trim-video": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "extract-frame": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "resize-video": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "speed-ramp": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "loop-video": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "fade-video": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "video-mask": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "mask-composite": [
    // Pixelate / blur / solid fill from the background: no foreground then (execute-node skips the same refusal).
    { anyOf: ["videoUrl"], kind: "video", noun: "a foreground video", when: (d) => maskCompositeUsesForeground(maskCompositeFillOf(d)) },
    { anyOf: ["backgroundVideoUrl"], kind: "video", noun: "a background video" },
    { anyOf: ["maskUrl"], kind: "video", noun: "a mask video" },
  ],
  "video-overlay": { anyOf: ["videoUrl"], kind: "video", noun: "a base video" },
  "transcode-video": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "add-captions": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "edit-video-pro": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "video-to-video": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "switchx": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "video-sfx": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "video-depth": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "video-retake": { anyOf: ["videoUrl"], kind: "video", noun: "a video" },
  "combine-videos": { anyOf: ["videoUrls", "videoUrlsWithSourceIds"], kind: "video", noun: "at least one video" },
  "assemble-narrated-video": { anyOf: ["videoUrls"], kind: "video", noun: "at least one video" },
  "split-media": { anyOf: ["videoUrl", "audioUrl"], kind: "video", noun: "a video or audio input" },
  "social-media-format": { anyOf: ["videoUrl", "imageUrl", "mediaUrl"], kind: "video", noun: "a video or image" },
  // Non-media alternative: an upstream VEO/Runway task id runs without a URL.
  "video-upscale": { anyOf: ["videoUrl", "kieTaskId"], kind: "video", noun: "a video (or an upstream VEO task)" },
  "extend-video": { anyOf: ["videoUrl", "kieTaskId"], kind: "video", noun: "a video (or an upstream VEO/Runway/Grok task)" },
  // Non-media alternatives: a post's link wired into the `video` handle, or the
  // node's own link field.
  "video-analysis": { anyOf: ["videoUrl", "videoPageUrl", "youtubeUrl"], kind: "video", noun: "a video, or a link to a post's video" },

  // --- Audio in ---
  "audio-isolation": { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  "audio-separation": { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  "audio-fx": { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  "forced-alignment": { anyOf: ["audioUrl"], kind: "audio", noun: "an audio track" },
  "trim-audio": { anyOf: ["videoUrl", "audioUrl"], kind: "audio", noun: "an audio or video track" },
  "silence-detect": { anyOf: ["audioUrl", "videoUrl"], kind: "audio", noun: "an audio or video track" },
  "adjust-volume": { anyOf: ["audioUrl", "videoUrl"], kind: "audio", noun: "an audio or video track" },
  "pitch-tempo": { anyOf: ["audioUrl", "videoUrl"], kind: "audio", noun: "an audio or video track" },
  "voice-changer": { anyOf: ["audioUrl", "videoUrl"], kind: "audio", noun: "an audio or video track" },
  "voice-changer-pro": { anyOf: ["audioUrl", "videoUrl"], kind: "audio", noun: "an audio or video track" },
  // Non-media alternative: a panel-set source link wins over both wires.
  "dubbing": { anyOf: ["sourceUrl", "videoUrl", "audioUrl"], kind: "audio", noun: "an audio or video input (or a source link)" },
  "mix-audio": { anyOf: ["audioUrlsWithSourceIds", "audioUrls"], kind: "audio", noun: "at least one audio track" },
  "combine-audio": { anyOf: ["audioUrlsWithSourceIds", "audioUrls"], kind: "audio", noun: "at least one audio track" },
  "suno-mashup": { anyOf: ["uploadUrlList", "audioUrl", "audioUrl2"], kind: "audio", noun: "two audio tracks (Audio 1 and Audio 2)" },
}, unitRecord(UNIT_NODE_DESCRIPTORS, (u) => unitRequiredMedia(u.execution.requires)))

/** A unit's execution.requires as a row (the validator holds `kind` to video / audio / image). */
function unitRequiredMedia(r: { readonly anyOf: ReadonlyArray<string>; readonly kind: string; readonly noun: string } | undefined): RequiredMediaInput | undefined {
  if (!r) return undefined
  if (r.kind !== "video" && r.kind !== "audio" && r.kind !== "image") throw new Error(`execution.requires.kind "${r.kind}" is not video, audio or image`)
  return { anyOf: r.anyOf, kind: r.kind, noun: r.noun }
}

/**
 * Is this value something a worker can actually FETCH?
 *
 * ABSENT is not the only way a media input fails. A non-empty value that is not
 * a URL — a Text node wired into `videoUrl`, a FieldMapping pointing at the
 * wrong output, a hand-authored workflow JSON — satisfied the emptiness test
 * above and then died inside `safeFetch`'s `new URL(...)` as a bare
 * "Invalid URL": no node name, no field, no value, and (for merge-video-audio,
 * whose impl is wrapped in `runPostProcessing`) tagged post-delivery, so the
 * refund guard skipped. That is the 2026-09-04 merge-video-audio report.
 *
 * The gate is `safeUrlSchema` — the EXACT schema every HTTP route applies at
 * its boundary. The DAG lane never crosses a route, which is why it is the only
 * lane that can produce this; reusing the schema means the two lanes cannot
 * drift apart on what a media URL is (including the self-host own-storage
 * exemption).
 *
 * Only keys that NAME a url are checked, so the non-media alternatives the
 * table deliberately carries (`kieTaskId` — an upstream VEO/Runway task) are
 * untouched; `{ url }` entries inside a resolved list (`audioSources`) are
 * checked by shape rather than by key name.
 */
type MediaValueVerdict = "ok" | "unfetchable" | "absent"

function mediaValueVerdict(key: string, value: unknown): MediaValueVerdict {
  const keyNamesUrl = /url/i.test(key)
  const one = (v: unknown): MediaValueVerdict => {
    if (typeof v === "string") {
      if (!v.trim()) return "absent"
      if (!keyNamesUrl) return "ok"
      return safeUrlSchema.safeParse(v).success ? "ok" : "unfetchable"
    }
    if (v && typeof v === "object") {
      const u = (v as { url?: unknown }).url
      // An entry whose shape we do NOT recognise is TRUSTED, exactly as the
      // old emptiness test trusted it. Only strings and `{ url }` entries are
      // judged, so this can never refuse a list it cannot actually read.
      if (typeof u !== "string") return "ok"
      if (!u.trim()) return "unfetchable"
      return safeUrlSchema.safeParse(u).success ? "ok" : "unfetchable"
    }
    return "absent"
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "absent"
    const verdicts = value.map(one)
    // One bad clip fails the whole render, so one bad entry fails the list.
    if (verdicts.some((v) => v === "unfetchable")) return "unfetchable"
    return verdicts.some((v) => v === "ok") ? "ok" : "absent"
  }
  return one(value)
}

/** Short, single-line echo of the offending value so the run panel says WHICH
 *  input was wrong. It is the user's own workflow data, and the download
 *  failures next door already quote the URL they could not fetch. */
function mediaValuePreview(value: unknown): string {
  const first = Array.isArray(value)
    ? value.find((v) => mediaValueVerdict("url", v) === "unfetchable") ?? value[0]
    : value
  const text =
    first && typeof first === "object" && typeof (first as { url?: unknown }).url === "string"
      ? (first as { url: string }).url
      : String(first ?? "")
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat
}

/** Throw a coded, node-named refusal when a required media input is absent on
 *  BOTH the resolved inputs and the node data. Mirrors the shape of the
 *  existing `video_required` throw at the AI Audit case. */
export function assertRequiredMediaInputs(
  type: string,
  resolvedInputs: ResolvedInputs,
  data: WorkflowNodeData,
): void {
  const req = REQUIRED_MEDIA_INPUTS[type]
  if (!req) return
  // A row is one requirement or a LIST of them. A list is an AND: every entry
  // must be satisfied, mirroring the frontend, which refuses each half of a
  // two-input node separately (merge-video-audio "no video input" AND "no audio
  // input"). Each entry's own `anyOf` stays an OR.
  const reqs: readonly RequiredMediaInput[] = Array.isArray(req) ? req : [req as RequiredMediaInput]
  const ri = (resolvedInputs ?? {}) as unknown as Record<string, unknown>
  const nd = (data ?? {}) as unknown as Record<string, unknown>
  const label = typeof nd.label === "string" && nd.label.trim() ? nd.label : type
  for (const entry of reqs) {
    if (entry.when && !entry.when(nd)) continue
    // `||`, NOT `??` (M-12a): every case this mirrors writes
    // `resolvedInputs.x || data.x`, so an EMPTY-STRING resolved input must fall
    // through to the node's own value. With `??` an upstream that resolved to ""
    // would shadow a real `data.videoUrl` and the guard would refuse a graph
    // that runs fine today — a regression introduced by a regression-guard.
    // `unfetchable` NEVER outranks an `ok`: a requirement with any usable value
    // is satisfied, exactly as before, so this can only refuse a node that had
    // nothing to run on. It only changes WHICH refusal a node with junk gets.
    let unfetchable: unknown
    const satisfied = entry.anyOf.some((key) => {
      const v = (ri[key] as unknown) || (nd[key] as unknown)
      const verdict = mediaValueVerdict(key, v)
      if (verdict === "unfetchable" && unfetchable === undefined) unfetchable = v
      return verdict === "ok"
    })
    if (satisfied) continue
    const err = new Error(
      unfetchable !== undefined
        ? `${entry.kind}_required: node "${label}" needs ${entry.noun}, but what reached it is not a media URL ("${mediaValuePreview(unfetchable)}") — check the connection or field mapping feeding it.`
        : `${entry.kind}_required: node "${label}" needs ${entry.noun} — connect one upstream, or the run will fail at the provider.`,
    ) as Error & { code?: string }
    err.code = `${entry.kind}_required`
    throw err
  }
}
/** The three cases that keep their own node-specific wording still carry the
 *  same coded shape as the table guard, so a caller can branch on `code`
 *  regardless of which of the two refusals fired. Message is unchanged. */
/**
 * Whether a video node's run plays its first reference audio clip as the
 * soundtrack (@nodaro/shared `audioSoundtrackActive`) — that clip is then a
 * reference video, so the run reserves on the reference-video ladder.
 */
function playsAudioSoundtrack(provider: string | undefined, data: Record<string, unknown>, referenceAudioUrls: readonly unknown[] | undefined): boolean {
  return audioSoundtrackActive({
    provider,
    audioSoundtrack: typeof data.audioSoundtrack === "boolean" ? data.audioSoundtrack : undefined,
    audioRefCount: referenceAudioUrls?.length ?? 0,
  })
}

/** The graph a task-chained node reads its task in (`@nodaro/render-rules` upstream-task.ts): none for a direct caller. */
function upstreamTaskGraphOf(buildCtx: PayloadBuildContext | undefined): UpstreamTaskGraph | undefined {
  if (!buildCtx?.nodes || !buildCtx.edges) return undefined
  const states = buildCtx.nodeStates
  return { nodes: buildCtx.nodes, edges: buildCtx.edges, runOutputTaskOf: (id) => states?.[id]?.output?.kieTaskId }
}

function codedMediaRefusal(code: `${"video" | "audio" | "image"}_required`, detail: string): Error {
  const err = new Error(`${code}: ${detail}`) as Error & { code?: string }
  err.code = code
  return err
}


// ---------------------------------------------------------------------------
// Unresolved `{Label}` references (§4.6) — DAG dispatch refusal
// ---------------------------------------------------------------------------

/** Canonical labels of EVERY node in the run's graph — the set a `{Label}`
 *  token is allowed to name. A token whose label is here passes the guard; only
 *  a label naming no node at all is a genuine authoring mistake.
 *
 *  GRAPH-DERIVED, deliberately NOT "nodes that have a nodeStates entry". The
 *  orchestrator gives a source node a state entry only `if (output)`
 *  (`orchestrator-worker.ts` — the `isSourceNode` branch of the pre-resolve
 *  pass), so a deliberately-EMPTY `text-prompt` / `list` / upload node has NO
 *  state entry at all. Keying the guard on state would therefore refuse
 *  `{Notes}` for a blank optional input — including a published app's blank
 *  input, where the app user cannot edit the prompt to add the
 *  `{name || fallback}` escape. An empty upstream resolves to empty text (or
 *  its `|| fallback`) in `finalizeRefTokens` below — never the literal, never a
 *  refusal. */
function knownGraphLabels(buildCtx: PayloadBuildContext | undefined): ReadonlySet<string> {
  const known = new Set<string>()
  for (const n of buildCtx?.nodes ?? []) {
    known.add(canonicalVarName((n.data.label as string) || n.type || n.id))
  }
  return known
}

/** Refuse to dispatch a prompt still carrying an unresolvable `{Label}` (§4.6).
 *  `resolveNodeRefs` leaves the literal token when the upstream is absent and
 *  there is no `|| fallback`, and those characters then reached the provider
 *  ({Describe Image} on gpt-image-2, {gravity flip} / {rewind} on seedance-2-5
 *  in the 2026-09-01 export) — every one of them naming a node that does not
 *  exist. Coded + node-named, and thrown from buildPayload so it lands BEFORE
 *  the credit reservation: node-executor.ts builds at :1314 (deleting the
 *  placeholder jobs row on throw) and only reserves at :1419.
 *  The reference/recast grammars (`{image:N}`, `{video:N}`, `{audio:N}`,
 *  `{slot:x}`, `{ref:id}`) are excluded by REF_TOKEN_NAMESPACE_PREFIXES — they
 *  are substituted further down the pipeline, not by resolveNodeRefs. */
function assertNoUnresolvedRefs(
  text: string | undefined,
  refMap: ReadonlyMap<string, string>,
  buildCtx: PayloadBuildContext | undefined,
  nodeLabel: string,
): void {
  if (!text) return
  const missing = unresolvedRefTokens(text, {
    resolvable: new Set(refMap.keys()),
    known: knownGraphLabels(buildCtx),
  })
  if (missing.length === 0) return
  const err = new Error(
    `unresolved_reference: node "${nodeLabel}" references ${missing.map((m) => `{${m}}`).join(", ")}, ` +
    `which no connected node provides. Connect the source node, or give the reference a default with {name || fallback}.`,
  ) as Error & { code?: string }
  err.code = "unresolved_reference"
  throw err
}

/**
 * Substitute-then-refuse, run at the two prompt-composition points (§4.6).
 *
 * `resolveNodeRefs` leaves `{Label}` LITERAL when the label has no value, and
 * `resolvePrompt`'s `rr` helper skips ref resolution entirely when the ref map
 * is EMPTY — so a `{Label}` naming a node that exists but produced nothing
 * shipped the characters `{Label}` to the provider ({Describe Image} on
 * gpt-image-2). Neither refusing it (the app user who left a blank optional
 * input cannot edit the prompt to add an escape) nor sending it is acceptable,
 * so the token resolves to EMPTY TEXT here — exactly as if the author had
 * written `{Label || }`.
 *
 * Order, and why: REFUSE first (a label naming no node at all is an authoring
 * mistake worth failing on — the only case left after this pass), then
 * SUBSTITUTE every remaining unresolved token with its `|| fallback` if it has
 * one, else "". That is `resolveNodeRefs`' own absent-value policy minus the
 * literal fall-through, applied HERE rather than in `@nodaro/shared` — the
 * shared resolver has other consumers whose policy is not ours to change.
 *
 * Whitespace is tidied only when a token was actually dropped, so a prompt that
 * needed no substitution is returned byte-identical.
 */
function finalizeRefTokens(
  text: string | undefined,
  refMap: ReadonlyMap<string, string>,
  buildCtx: PayloadBuildContext | undefined,
  nodeLabel: string,
): string | undefined {
  if (!text) return text
  assertNoUnresolvedRefs(text, refMap, buildCtx, nodeLabel)
  const resolvable = new Set(refMap.keys())
  let dropped = false
  const out = replaceNodeRefTokens(text, (match, raw) => {
    const { name, fallback } = parseNodeRef(raw)
    // Only genuinely-unresolved NODE refs are touched: `skip` (the reference /
    // recast grammars), `reserved` (applyTemplate's vars) and `wired` (already
    // substituted upstream) all pass through untouched.
    if (classifyRefToken(name, resolvable) !== "missing") return match
    if (fallback !== null) return fallback
    dropped = true
    return ""
  })
  if (!dropped) return out
  // Best-effort tidy, and only on a DROP: an author-written `{X || }` keeps its
  // own spacing (nothing was dropped), while a drop also collapses double
  // spaces the prompt already had elsewhere. Legibility, not a formatter.
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([,.;:!?)])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
}

/** The `data` keys `computeNodePrompt` reads as AUTHOR-TYPED prompt text for
 *  this node type — the only text the §4.6 pass may touch.
 *
 *  Derived from `NODE_PROMPT_CANDIDATE_FIELDS` (the SAME registry
 *  `computeNodePrompt` consults) plus the two affix keys it folds in through
 *  `applyPromptAffixes` — so a node type registered there is covered for free
 *  and this cannot drift onto a field the composer never reads.
 *  `text-to-speech` is the one branch `computeNodePrompt` hard-codes
 *  (`data.text` is a phantom field there; only `directText` is real). */
function authoredPromptFields(nodeType: string): readonly string[] {
  const typed = nodeType === "text-to-speech"
    ? ["directText"]
    : NODE_PROMPT_CANDIDATE_FIELDS[nodeType] ?? ["prompt"]
  return [...typed, PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY]
}

/** Shallow copy of `data` with every AUTHOR-TYPED prompt field settled (§4.6),
 *  ready to hand to `computeNodePrompt`.
 *
 *  Settling BEFORE composition rather than after is the whole point: the
 *  composed string also carries the WIRED / override value, and that is DATA —
 *  a `{` in it is a character the upstream node emitted, not a reference anyone
 *  authored, and `{name || fallback}` is unreachable for text nobody typed.
 *  `finalizeRefTokens` only ever rewrites tokens the shared classifier calls
 *  `missing`, so a `{Label}` that DOES resolve is left for `resolveNodeRefs`
 *  to substitute downstream exactly as before.
 *
 *  `buildCtx.authoredData` is `data` as the AUTHOR left it — the snapshot taken
 *  before `resolveFieldMappings` ran. That resolver rewrites `data.<field>`
 *  with an upstream node's output (a field mapping, a wired `field-<key>`
 *  handle, or a `{}` injection), so a field it touched holds text nobody typed
 *  and is DATA by the same rule as the wired prompt. A field whose value no
 *  longer equals its authored one is therefore skipped, not settled —
 *  otherwise JSON a mapping injected into `data.prompt` refuses with an escape
 *  no one can reach.
 *
 *  Returns `data` itself (same reference) when nothing needed settling, so an
 *  untouched node composes byte-identically to before this guard existed. */
function settleAuthoredPromptFields(
  nodeType: string,
  data: Record<string, unknown>,
  refMap: ReadonlyMap<string, string>,
  buildCtx: PayloadBuildContext | undefined,
  nodeLabel: string,
): Record<string, unknown> {
  const authored = buildCtx?.authoredData ?? data
  let settled: Record<string, unknown> | undefined
  for (const field of authoredPromptFields(nodeType)) {
    const raw = data[field]
    if (typeof raw !== "string" || raw.length === 0) continue
    if (authored[field] !== raw) continue
    const out = finalizeRefTokens(raw, refMap, buildCtx, nodeLabel)
    if (out === raw) continue
    settled ??= { ...data }
    settled[field] = out
  }
  return settled ?? data
}


// ---------------------------------------------------------------------------
// Seedance 2 frame-numbering guard (shared by the image-to-video AND
// generate-video cases — single source of truth so the semantics can't drift).
//
// `resolveVideoPromptMentions` numbers every `Image N` mention bullet against
// the FRONT of the reference list. Promoting the first mention URL into the
// frame slot (`imageUrl` → `first_frame_url`) is fine for ordinary i2v
// providers, but Seedance 2's resolver (`resolveSeedance2Inputs`) re-appends
// `first_frame_url` to the TAIL of `reference_image_urls` in reference mode and
// emits a "Use Image <tail> as the opening frame" suffix. That tail ordinal
// contradicts the mention's frozen front-of-list bullet number (and shifts
// every other bullet), so a @-mentioned character that auto-fills the empty
// start frame WHILE other references are present ends up double-numbered.
//
// Suppress the promotion ONLY for Seedance 2 / MiniMax H3 AND when other
// references will remain (→ reference mode is guaranteed): the mention then
// stays front-of-list at its bullet's number and no frame suffix is emitted. A
// lone mention with no other refs still fills the frame slot — genuine strict
// first-frame mode, a single image, nothing to collide with. (MiniMax H3 runs
// the SAME shared resolver with the same tail-fold semantics, so the guard
// applies identically.)
function keepSeedance2MentionsAsRefs(
  provider: string,
  opts: {
    remainingMentionCount: number
    baseRefCount: number
    refVideoCount: number
    refAudioCount: number
  },
): boolean {
  const otherRefsPresent =
    opts.remainingMentionCount > 1 ||
    opts.baseRefCount > 0 ||
    opts.refVideoCount > 0 ||
    opts.refAudioCount > 0
  return (isSeedance2Provider(provider) || isMinimaxH3Provider(provider)) && otherRefsPresent
}

// ---------------------------------------------------------------------------
// Ancestor reference image collection — delegates to shared implementation
// ---------------------------------------------------------------------------

function collectAncestorRefs(
  nodeId: string,
  nodes: SimpleNode[],
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  visited = new Set<string>(),
): string[] {
  return sharedCollectAncestorRefs(
    nodeId,
    nodes,
    edges,
    (src) => getNodeImageUrl(src, nodeStates),
    visited,
  )
}

// ---------------------------------------------------------------------------
// Character connection → `ConnectedReference[]` expansion
//
// Mirror of the frontend `execute-node.ts` expansion: each wired upstream
// Character node contributes a canonical entry plus one entry per asset
// variant (expressions / poses / motions / angles / bodyAngles / lighting),
// powering `@kira` / `@kira-smile` mention resolution in `buildImagePrompt`
// for orchestrator-driven runs (webhook / cron / MCP) where the frontend's
// `execute-node.ts` doesn't run.
//
// Returns ConnectedReference entries for ALL wired character upstreams. If
// none have a usable slug (named character), returns an empty array — the
// caller should then fall back to the legacy URL-only path. Field names use
// camelCase from the workflow JSON saved by the frontend (the canvas keeps
// CharacterNodeData in camelCase; the snake_case `characters` DB row is
// distinct and not what flows through SimpleNode.data).
// ---------------------------------------------------------------------------

/**
 * Build a complete `connectedReferences` list for an image-gen / i2i node.
 * Emits the wired-character expanded entries first (canonical + per-variant
 * for every wired Character upstream — these power `@kira-smile` resolution
 * in `buildImagePrompt`'s Phase 0), then appends any remaining URLs from the
 * ref-URL map (manual uploads, extracted refs, character-definition refs,
 * non-character wired upstream images) as plain `wired-image` entries.
 * Duplicates by URL are skipped so the canonical character URL doesn't get
 * listed twice (the existing flow keys upstream character URLs as
 * `wired_<i>` in refUrlMap — same URL as the expanded canonical entry).
 * Used only when the prompt contains an `@-mention`.
 */
function buildConnectedRefsForGenerate(
  wiredCharRefs: readonly ConnectedReference[],
  refUrlMap: ReadonlyMap<string, string>,
  orderIds: readonly string[],
  /** Wired Location upstream refs (Phase 2 #1) — emitted first so the
   *  directive builder can attach the location's canonical description to
   *  its bullet. URL-deduped against the wired-character refs and refUrlMap. */
  wiredLocRefs: readonly ConnectedReference[] = [],
  /** Wired Object / Creature (animal) upstream refs (unified-asset-references
   *  Phase 2) — auto-attach `Image N (reference)` entities, deduped by URL. */
  wiredObjCreatureRefs: readonly ConnectedReference[] = [],
  /** Canvas node id → node name, from `buildRefNameLookup`. Gives a NAMED
   *  upload-image node's label to the plain `wired-image` entries below, which
   *  is what a `@<name-slug>:<index>` mention resolves against (P3). Empty by
   *  default, in which case every entry keeps its id as its name exactly as
   *  before. */
  nameById: ReadonlyMap<string, string> = new Map(),
): ConnectedReference[] {
  const out: ConnectedReference[] = []
  const seenUrls = new Set<string>()
  for (const r of wiredLocRefs) {
    if (!r.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    out.push(r)
  }
  for (const r of wiredCharRefs) {
    if (!r.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    out.push(r)
  }
  for (const r of wiredObjCreatureRefs) {
    if (!r.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    out.push(r)
  }
  const addRawUrl = (id: string, url: string): void => {
    if (!url || seenUrls.has(url)) return
    seenUrls.add(url)
    out.push({
      id,
      // A ref id that IS a canvas node id resolves to that node's name; every
      // other id (`extracted_N`, `char_<id>`, `wired_N`, a manual-upload id)
      // has no node to look up and falls back to the id, byte-identically to
      // before P3.
      defaultName: nameById.get(id) ?? id,
      source: "wired-image",
      url,
    })
  }
  // Honor user-specified ordering first, then default insertion order.
  for (const id of orderIds) {
    const url = refUrlMap.get(id)
    if (url) addRawUrl(id, url)
  }
  for (const [id, url] of refUrlMap) {
    addRawUrl(id, url)
  }
  return out
}

/**
 * Node-name lookup for reference ids that ARE canvas node ids (`refUrlMap`
 * keys wired upstream images by source node id — see the `wiredSourceIds` walk
 * in the generate-image case).
 *
 * Mirrors the frontend's `defaultName: (upstreamData.label) ||
 * (upstreamData.name) || upstream.type` (`execute-node.ts:1077`) so a NAMED
 * upload-image node carries the same name into `ConnectedReference.defaultName`
 * on BOTH engines — which is what a `@<name-slug>:<index>` mention resolves
 * against (P3). Without this the orchestrator stamped `defaultName: id`
 * (`wired_0`, the raw node id) and a mention that resolved on a frontend
 * single-node Run shipped as literal text through the identical DAG run.
 *
 * An UNNAMED node falls back to its TYPE, not its id — again mirroring the
 * frontend — so an unlabelled `upload-image` node is mentionable as
 * `@upload-image:1`. That is deliberate: excluding the type fallback here would
 * make the two engines resolve different mention sets.
 *
 * Only applied when the caller's node-id → URL zip is provably 1:1; see the
 * `wiredZipIsOneToOne` guard at the `chainRefs` walk.
 */
function buildRefNameLookup(
  buildCtx: PayloadBuildContext | undefined,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const n of buildCtx?.nodes ?? []) {
    const d = n.data as Record<string, unknown> | undefined
    const label = typeof d?.label === "string" && d.label.trim() ? d.label : undefined
    const name = typeof d?.name === "string" && d.name.trim() ? d.name : undefined
    const resolved = label ?? name ?? n.type
    if (resolved) out.set(n.id, resolved)
  }
  return out
}

/**
 * Variant of `buildConnectedRefsForGenerate` for the image-to-image case
 * (and any other case that has a flat `directRefs: string[]` list rather
 * than a refUrlMap). Emits the wired-character expansion first, then any
 * remaining URLs from `directRefs` as plain `wired-image` entries, deduped
 * by URL.
 */
function buildConnectedRefsFromUrls(
  wiredCharRefs: readonly ConnectedReference[],
  directRefs: readonly string[],
  /** Wired Location upstream refs (Phase 2 #1). Same dedup contract as
   *  `buildConnectedRefsForGenerate`. */
  wiredLocRefs: readonly ConnectedReference[] = [],
  /** Wired Object / Creature (animal) upstream refs (unified-asset-references). */
  wiredObjCreatureRefs: readonly ConnectedReference[] = [],
): ConnectedReference[] {
  const out: ConnectedReference[] = []
  const seenUrls = new Set<string>()
  for (const r of wiredLocRefs) {
    if (!r.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    out.push(r)
  }
  for (const r of wiredCharRefs) {
    if (!r.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    out.push(r)
  }
  for (const r of wiredObjCreatureRefs) {
    if (!r.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    out.push(r)
  }
  for (let i = 0; i < directRefs.length; i++) {
    const url = directRefs[i]
    if (!url || seenUrls.has(url)) continue
    seenUrls.add(url)
    out.push({
      id: `direct_${i}`,
      defaultName: `Image ${i + 1}`,
      source: "wired-image",
      url,
    })
  }
  return out
}

/**
 * Walk the incoming edges of a reference-sheet node to the upstream composable
 * entity and read its (kind, DB id). Mirrors the `expandWiredCharacterRefs`
 * upstream-walk but returns just the first character/object/location's identity
 * — a sheet composes from ONE entity. Extracted as a pure helper so the
 * upstream-walk is directly unit-testable without standing up the whole
 * payload-builder (`buildPayload` builds a ref-map + resolves @mentions first).
 *
 * `face` is intentionally NOT a candidate — it has no panel buckets and the
 * input-handle predicate already rejects it; this keeps the BE in lockstep.
 */
export function resolveSheetEntity(
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): { entityKind?: "character" | "object" | "location"; entityDbId?: string } {
  if (!buildCtx?.nodes || !buildCtx.edges) return {}
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  const incoming = buildCtx.edges.filter((e) => e.target === consumerNodeId)
  for (const e of incoming) {
    const up = nodeById.get(e.source)
    if (!up) continue
    // The entity node's "image" handle is a PLAIN image, not an identity ref —
    // resolveEffectiveSourceType maps it to "upload-image" so the condition below
    // is false for the image handle and true for *Ref handles (single source of truth
    // shared with the frontend canvas).
    const eff = resolveEffectiveSourceType(up.type, e.sourceHandle)
    if (eff === "character" || eff === "object" || eff === "location") {
      const d = up.data as Record<string, unknown>
      const idField =
        eff === "character" ? "characterDbId" : eff === "object" ? "objectDbId" : "locationDbId"
      const entityDbId = d[idField] as string | undefined
      return { entityKind: eff, entityDbId: typeof entityDbId === "string" && entityDbId.length > 0 ? entityDbId : undefined }
    }
  }
  return {}
}

/**
 * WHICH VIDEO-AUDIT CREDIT FAMILY — the frontend rule verbatim
 * (`videoAuditAnalysisWired` in workflow-editor/types.ts, which the node badge,
 * the canvas total and the run-confirm dialog all quote from): an edge into the
 * `analysis` target means the audit only re-audits, pricing under the cheaper
 * `video-audit` family; nothing wired means the node runs its own fast analysis
 * first, pricing under `video-audit:auto`.
 *
 * It is a GRAPH fact, not a node-data field, so it needs the edges. Callers
 * WITHOUT graph context get `false` — the frontend's own never-under-quoting
 * default. The orchestrator uses it only to detect the "wired but unresolved"
 * contradiction (see `case "video-audit"`); the family itself is selected by
 * whether the analysis actually RESOLVED, so the reserved id can never claim an
 * analysis the payload doesn't carry.
 */
export function videoAuditAnalysisWired(
  nodeId: string | undefined,
  edges?: ReadonlyArray<{ target: string; targetHandle?: string | null }>,
): boolean {
  if (!nodeId || !edges) return false
  return edges.some((e) => e.target === nodeId && e.targetHandle === "analysis")
}

/** Expand wired upstream Character nodes into canonical + per-variant refs. */
function expandWiredCharacterRefs(
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): ConnectedReference[] {
  if (!buildCtx?.nodes || !buildCtx.edges) return []
  const out: ConnectedReference[] = []
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  const incoming = buildCtx.edges.filter((e) => e.target === consumerNodeId)
  // The ONE naming the editor's Run and panels read too: a node keeps its own
  // name, and each unnamed node is its own "Character N".
  const names = wiredCharacterNamesOf(consumerNodeId, buildCtx.nodes, buildCtx.edges)
  for (const e of incoming) {
    const upstream = nodeById.get(e.source)
    // The entity `image` handle is a PLAIN image, not an identity ref
    // (resolveEffectiveSourceType maps it to "upload-image"). The portrait still
    // routes as a plain reference via resolvedInputs.referenceImageUrls.
    if (!upstream || resolveEffectiveSourceType(upstream.type, e.sourceHandle) !== "character") continue
    const charData = upstream.data
    const named = names.get(upstream.id)
    if (!named?.slug) continue // a typed name with no letter or digit — nothing to @-mention or canonical-fold in the core
    const charName = named.name
    const characterSlug = named.slug

    const description = charData.description as string | undefined
    const canonicalDescription =
      (charData.canonicalDescription as string | null | undefined) ?? null
    // Propagate the character node's default usage mode into every entry —
    // `resolveCharacterMentions` reads this as the fallback when a per-mention
    // slug omits its own `:mode` override. The cast is defensive — the JSON
    // saved by the canvas already constrains this field to a `UsageMode`
    // literal, but `SimpleNode.data` is a structural `Record<string, unknown>`
    // so we narrow at the boundary. Invalid values trip the resolver into
    // returning the global `DEFAULT_USAGE_MODE`, so the failure mode is safe.
    const defaultUsageMode = charData.defaultUsageMode as
      | ConnectedReference["defaultUsageMode"]
      | undefined
    // Node-default role + mapped identity-lock (Character Node Role+Lock) —
    // read by the hybrid resolvers; inert in legacy. Same boundary-narrowing
    // rationale as `defaultUsageMode` above.
    const defaultRole = charData.defaultRole as string | undefined
    const identityLock = characterLockToRefLock(
      charData.identityLock as "off" | "soft" | "strict" | undefined,
    )
    // LoRA training fields — character-level (same across all variants).
    // Shared helper keeps backend + frontend `expand*Refs` in lockstep.
    const loraFields = extractCharacterLoraFields(
      charData as { loraReplicateVersion?: string | null; loraTriggerWord?: string | null; loraTrainingStatus?: string | null },
    )
    // The portrait IS the node's output (`entityImageUrl`, the editor's rule
    // too): the one image the character sends, never a second beside it.
    const canonicalUrl = entityImageUrl(charData)
    if (canonicalUrl) {
      out.push({
        id: `char_${upstream.id}`,
        defaultName: charName,
        source: "wired-character",
        description,
        url: canonicalUrl,
        characterSlug,
        variantSlug: undefined,
        characterCanonicalDescription: canonicalDescription,
        variantDescription: null,
        variantDisplayName: "canonical",
        defaultUsageMode,
        defaultRole,
        identityLock,
        ...loraFields,
      })
    }

    // All {name,url}[] variant buckets (incl. wardrobe + detail close-ups) —
    // single source of truth shared with the frontend expansion sites.
    const assetArrays = characterMentionableAssetArrays(charData as unknown as Record<string, unknown>)
    for (const [arrayName, items] of Object.entries(assetArrays)) {
      for (const item of items) {
        if (!item?.url) continue
        const variantSlug = characterMentionSlug(item.name ?? "")
        if (!variantSlug) continue
        out.push({
          id: `char_${upstream.id}_${arrayName}_${variantSlug}`,
          defaultName: `${charName} / ${item.name}`,
          source: "wired-character",
          description,
          url: item.url,
          characterSlug,
          variantSlug,
          characterCanonicalDescription: canonicalDescription,
          variantDescription: null,
          variantDisplayName: item.name,
          defaultUsageMode,
          defaultRole,
          identityLock,
          ...loraFields,
        })
      }
    }
  }
  // Stamp each wired character's Assets/Prompt picker elements onto its ref so
  // the shared builder weaves them into the character's identity bullet
  // downstream — covers every caller (generate-image / image-to-image /
  // modify-image / video via resolveVideoPromptMentions).
  return stampElementInjections(out, consumerNodeId, buildCtx)
}

/**
 * Map of `characterSlug → resolved element-injection fragment` for every
 * Character node wired into `consumerNodeId`. Picker-only (held-prop / styling /
 * camera, via `getNodePromptHint`) — byte-matching the frontend held-prop case.
 * (Text producers wired to a character are a known FE-only single-node behavior;
 * backend text parity in workflow runs is a follow-up — `getNodePromptHint`
 * returns "" for them.)
 *
 * REPLACES the old flat `collectCinematographyHints` character fold, which
 * appended the fragment to the prompt BODY (the global tail). Routing it through
 * the per-character ref lets the shared builder place it INSIDE the bullet.
 * Deduped per character node; merges when two nodes share a typed name (the
 * same character), never two unnamed nodes (each is its own "Character N").
 */
function collectCharacterElementInjections(
  consumerNodeId: string,
  ctx: PayloadBuildContext | undefined,
): Map<string, string> {
  const nodes = ctx?.nodes ?? []
  const edges = ctx?.edges ?? []
  const bySlug = new Map<string, string>()
  const seen = new Set<string>()
  const names = wiredCharacterNamesOf(consumerNodeId, nodes, edges)
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue
    const charNode = nodes.find((n) => n.id === edge.source)
    if (!charNode || charNode.type !== "character" || seen.has(charNode.id)) continue
    seen.add(charNode.id)
    const frags: string[] = []
    const elemEdges = edges
      .filter((ce) => ce.target === charNode.id && (ce.targetHandle === "assets" || ce.targetHandle === "in"))
      .sort((a, b) => a.source.localeCompare(b.source))
    for (const ce of elemEdges) {
      const elemNode = nodes.find((nd) => nd.id === ce.source)
      if (!elemNode) continue
      const hint = getNodePromptHint(elemNode)
      if (hint && hint.trim()) frags.push(hint.trim())
    }
    if (frags.length === 0) continue
    // Filed under the character's wired slug, so it stamps onto that
    // character's bullet; never merged into another unnamed node's.
    const slug = wiredCharacterKey(names, charNode.id, charNode.data)
    const joined = frags.join(", ")
    const prev = bySlug.get(slug)
    bySlug.set(slug, prev ? `${prev}, ${joined}` : joined)
  }
  return bySlug
}

/**
 * Stamp `elementInjection` onto every character `ConnectedReference` whose slug
 * has wired elements (see {@link collectCharacterElementInjections}). Non-
 * character refs and characters with no wired elements pass through unchanged.
 * Mirror of the frontend `stampElementInjections` in node-input-resolver.ts.
 */
function stampElementInjections(
  refs: ConnectedReference[],
  consumerNodeId: string,
  ctx: PayloadBuildContext | undefined,
): ConnectedReference[] {
  // "Inject Elements" off switch — mirror of the FE gate in node-input-resolver.ts.
  // Default ON: only an explicit `injectElements === false` on the CONSUMER node
  // skips character-element stamping for this consumer.
  const consumer = (ctx?.nodes ?? []).find((n) => n.id === consumerNodeId)
  if ((consumer?.data as { injectElements?: boolean } | undefined)?.injectElements === false) return refs
  const bySlug = collectCharacterElementInjections(consumerNodeId, ctx)
  if (bySlug.size === 0) return refs
  return refs.map((r) => {
    const inj = r.characterSlug ? bySlug.get(r.characterSlug) : undefined
    return inj ? { ...r, elementInjection: inj } : r
  })
}

/** Location variant buckets — kept in sync with frontend LocationNodeData. */
export const LOCATION_VARIANT_BUCKETS = [
  "timeOfDay",
  "weather",
  "seasons",
  "angles",
  "lighting",
  "atmosphereMotions",
] as const

/**
 * Expand a wired Location upstream into a canonical ConnectedReference plus
 * one entry per variant across the 6 buckets (timeOfDay / weather / seasons
 * / angles / lighting / atmosphereMotions). Phase 2 #2 — powers
 * `@oldlibrary:1:weather/rain` mention resolution by giving the resolver
 * pre-indexed entries to match against.
 *
 * Returns an empty list when no wired-location upstream OR upstream has no
 * `sourceImageUrl` — caller falls through to the existing wired-image flow.
 */
/**
 * Common environmental terms → publisher-named variant slug. The
 * variant's own name is the primary match; synonyms catch common
 * alternatives (e.g. `"Light Rain"` matches via `rain`, `"Golden Hour"`
 * via `dusk`'s synonyms). Longest match wins so `twilight` beats `night`.
 */
const VARIANT_SYNONYMS: Record<string, ReadonlyArray<string>> = {
  night: ["night", "nighttime", "midnight"],
  dusk: ["dusk", "sunset", "twilight", "golden hour"],
  dawn: ["dawn", "sunrise", "daybreak"],
  morning: ["morning"],
  noon: ["noon", "midday"],
  afternoon: ["afternoon"],
  rain: ["rain", "rainy", "raining", "rainfall", "downpour"],
  snow: ["snow", "snowy", "snowing", "snowfall", "blizzard"],
  fog: ["fog", "foggy", "misty", "mist", "haze"],
  clear: ["clear sky", "sunny", "cloudless"],
  storm: ["storm", "stormy", "thunderstorm", "thunder", "lightning"],
  cloudy: ["cloudy", "overcast"],
  spring: ["spring"],
  summer: ["summer"],
  autumn: ["autumn", "fall foliage"],
  winter: ["winter"],
  neon: ["neon", "neon-lit", "neon lights"],
  candlelit: ["candlelit", "candle", "candlelight"],
  moonlit: ["moonlit", "moonlight"],
  cinematic: ["cinematic"],
}

// Bucket priority: timeOfDay tends to be the most semantically load-bearing
// modifier; atmosphereMotions are last because their names are usually
// action phrases that don't appear in static prompts.
const SMART_VARIANT_BUCKETS_BY_PRIORITY: ReadonlyArray<string> = [
  "timeOfDay", "weather", "seasons", "lighting", "angles", "atmosphereMotions",
]

// Precompile term → regex at module load. Word-boundary `\b` is fine for
// single-word terms; multi-word terms ("golden hour") use a relaxed
// non-word boundary because `\b` doesn't sit between letter+space.
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
const SYNONYM_REGEXES: ReadonlyMap<string, RegExp> = (() => {
  const m = new Map<string, RegExp>()
  for (const terms of Object.values(VARIANT_SYNONYMS)) {
    for (const term of terms) {
      if (m.has(term)) continue
      m.set(term, term.includes(" ")
        ? new RegExp(`(^|\\W)${escapeRegex(term)}(\\W|$)`, "i")
        : new RegExp(`\\b${escapeRegex(term)}\\b`, "i"))
    }
  }
  return m
})()
function regexFor(term: string): RegExp {
  const cached = SYNONYM_REGEXES.get(term)
  if (cached) return cached
  return term.includes(" ")
    ? new RegExp(`(^|\\W)${escapeRegex(term)}(\\W|$)`, "i")
    : new RegExp(`\\b${escapeRegex(term)}\\b`, "i")
}

function pickSmartVariant(
  prompt: string | undefined,
  locData: Record<string, unknown>,
): { bucket: string; name: string; url: string } | null {
  if (!prompt) return null
  let best: { bucket: string; name: string; url: string; len: number } | null = null
  for (const bucket of SMART_VARIANT_BUCKETS_BY_PRIORITY) {
    const items = locData[bucket]
    if (!Array.isArray(items)) continue
    for (const item of items) {
      const name = (item as { name?: unknown }).name
      const url = (item as { url?: unknown }).url
      if (typeof name !== "string" || typeof url !== "string" || !url) continue
      const slug = name.toLowerCase().trim()
      const matchTerms = [slug, ...(VARIANT_SYNONYMS[slug] ?? [])]
      for (const term of matchTerms) {
        if (regexFor(term).test(prompt)) {
          if (!best || term.length > best.len) {
            best = { bucket, name, url, len: term.length }
          }
        }
      }
    }
  }
  return best
    ? { bucket: best.bucket, name: best.name, url: best.url }
    : null
}

export function expandWiredLocationRefs(
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): ConnectedReference[] {
  if (!buildCtx?.nodes || !buildCtx.edges) return []
  const out: ConnectedReference[] = []
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  const incoming = buildCtx.edges.filter((e) => e.target === consumerNodeId)
  const consumer = nodeById.get(consumerNodeId)
  const consumerPrompt =
    (consumer?.data?.prompt as string | undefined) ??
    (consumer?.data?.motionPrompt as string | undefined) ??
    undefined
  for (const e of incoming) {
    const upstream = nodeById.get(e.source)
    if (!upstream || resolveEffectiveSourceType(upstream.type, e.sourceHandle) !== "location") continue
    const locData = upstream.data
    let sourceUrl = locData.sourceImageUrl as string | undefined
    if (!sourceUrl) continue
    const locName =
      (locData.locationName as string | undefined) ??
      (locData.label as string | undefined) ??
      "Location"
    const locationSlug = characterMentionSlug(locName) || undefined
    const description = (locData.description as string | undefined) ?? undefined
    const canonicalDescription =
      (locData.canonicalDescription as string | null | undefined) ?? null

    // Smart variant selection — only fires when the user hasn't explicitly
    // pinned a variant via `selectedVariant` (app-input override path).
    if (!(locData.selectedVariant as string | undefined)) {
      const smart = pickSmartVariant(consumerPrompt, locData)
      if (smart) sourceUrl = smart.url
    }

    // Canonical entry — the main image URL.
    out.push({
      id: upstream.id,
      defaultName: locName,
      source: "wired-location",
      description,
      url: sourceUrl,
      locationCanonicalDescription: canonicalDescription,
      locationSlug,
    })

    // Per-variant entries. Each bucket holds `{name, url}[]`; the variant
    // slug used by the mention resolver is `locationMentionSlug(name)` so
    // a stored "Light Rain" matches `@oldlibrary:1:weather/light-rain`.
    for (const bucket of LOCATION_VARIANT_BUCKETS) {
      const items = locData[bucket]
      if (!Array.isArray(items)) continue
      for (const item of items) {
        const variantName = (item as { name?: string }).name
        const variantUrl = (item as { url?: string }).url
        if (!variantName || !variantUrl) continue
        const variantSlug = characterMentionSlug(variantName)
        if (!variantSlug) continue
        out.push({
          id: `${upstream.id}_${bucket}_${variantSlug}`,
          defaultName: `${locName} / ${variantName}`,
          source: "wired-location",
          description,
          url: variantUrl,
          locationCanonicalDescription: canonicalDescription,
          locationSlug,
          locationVariantBucket: bucket,
          locationVariantSlug: variantSlug,
          locationVariantDisplayName: variantName,
        })
      }
    }

    // Phase 2 #3: emit one ConnectedReference per user-uploaded reference photo.
    // These auto-attach (unlike per-variant entries which are mention-only) and
    // carry their `kind` so the prompt-builder can annotate the subject line.
    const refPhotos = (locData.referencePhotos as Array<{ kind?: string; url?: string }> | undefined) ?? []
    for (let idx = 0; idx < refPhotos.length; idx++) {
      const photo = refPhotos[idx]
      const photoUrl = (photo.url ?? "").trim()
      if (!photoUrl) continue
      if (!photo.kind) continue
      // Validate the kind is one of the 6 known values to avoid passing
      // arbitrary strings downstream. Cast through the union after the guard.
      if (!LOCATION_REFERENCE_PHOTO_KINDS.includes(photo.kind as LocationReferencePhotoKind)) continue
      const kind = photo.kind as LocationReferencePhotoKind
      out.push({
        id: `${upstream.id}_refphoto_${kind}_${idx}`,
        defaultName: `${locName} (${locationReferencePhotoKindLabel(kind)})`,
        source: "wired-location",
        url: photoUrl,
        locationCanonicalDescription: canonicalDescription,
        locationSlug,
        locationReferencePhotoKind: kind,
      })
    }
  }
  return out
}

/**
 * Expand wired Assets-handle ENTITIES (location / object / creature-animal) into
 * auto-attach canonical reference rows — the video parity of the image side. Each
 * attaches a single canonical image (`sourceImageUrl`) + a generic reference
 * bullet so the entity participates in the unified `{image:N}` numbering (D5 —
 * unified-asset-references spec). Walks ALL incoming edges whose EFFECTIVE source
 * type is location/object/creature (the Assets handle). Characters keep their own
 * mention/canonical machinery (`expandWiredCharacterRefs`). Phase 1 deliberately
 * uses the RAW canonical image (no location smart-variant pick) so the FE preview
 * (`expandWiredEntityExtrasForVideo`) and the BE run produce byte-identical refs.
 * Shape kept minimal (`{ url, description }`) — these are auto-attach extras, not
 * mentionable refs.
 */
export function expandWiredEntityExtraRefs(
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): Array<{ url: string; description: string }> {
  if (!buildCtx?.nodes || !buildCtx.edges) return []
  const out: Array<{ url: string; description: string }> = []
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  const incoming = buildCtx.edges.filter((e) => e.target === consumerNodeId)
  for (const e of incoming) {
    const upstream = nodeById.get(e.source)
    if (!upstream) continue
    const t = resolveEffectiveSourceType(upstream.type, e.sourceHandle)
    if (t !== "location" && t !== "object" && t !== "creature") continue
    const d = upstream.data as Record<string, unknown>
    const url =
      (d.sourceImageUrl as string | undefined) ||
      (d.generatedImageUrl as string | undefined) ||
      (d.url as string | undefined) ||
      (d.referenceImageUrl as string | undefined) ||
      ""
    if (!url) continue
    const name =
      (d.locationName as string | undefined) ||
      (d.objectName as string | undefined) ||
      (d.creatureName as string | undefined) ||
      (d.label as string | undefined) ||
      (t === "location" ? "Location" : t === "creature" ? "Creature" : "Object")
    out.push({ url, description: (d.description as string | undefined)?.trim() || name })
  }
  return out
}

/**
 * Expand wired Object / Creature (animal) upstreams into `ConnectedReference[]`
 * for the IMAGE path (generate-image / image-to-image / modify-image). Returns
 * the richer ConnectedReference shape (source `wired-object`/`wired-creature`)
 * so `buildImagePrompt` auto-attaches each with its `Image N (reference): …`
 * bullet + numbers it. Characters/locations have their own expanders
 * (`expandWiredCharacterRefs` / `expandWiredLocationRefs`); this closes the
 * object/animal gap so an entity wired to a generate-image node is referenceable
 * via `{image:N}` exactly like a character/location (Phase 2 — unified-asset-references).
 */
export function expandWiredObjectCreatureRefs(
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): ConnectedReference[] {
  if (!buildCtx?.nodes || !buildCtx.edges) return []
  const out: ConnectedReference[] = []
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  for (const e of buildCtx.edges.filter((ed) => ed.target === consumerNodeId)) {
    const upstream = nodeById.get(e.source)
    if (!upstream) continue
    const t = resolveEffectiveSourceType(upstream.type, e.sourceHandle)
    if (t !== "object" && t !== "creature") continue
    const d = upstream.data as Record<string, unknown>
    const url =
      (d.sourceImageUrl as string | undefined) ||
      (d.generatedImageUrl as string | undefined) ||
      (d.url as string | undefined) ||
      (d.referenceImageUrl as string | undefined) ||
      ""
    if (!url) continue
    const name =
      (d.objectName as string | undefined) ||
      (d.creatureName as string | undefined) ||
      (d.label as string | undefined) ||
      (t === "creature" ? "Creature" : "Object")
    out.push({
      id: upstream.id,
      defaultName: name,
      source: t === "creature" ? "wired-creature" : "wired-object",
      description: d.description as string | undefined,
      url,
    })
  }
  return out
}

/**
 * Build a `slug → ExtraRefCharacterContext` lookup for character-sourced
 * extras. Mirrors the frontend `buildExtraRefCharacterContextLookup` in
 * `execute-node.ts`. Used by the extras directive emission below + by
 * `expandExtraRefsToConnectedReferences` so character-sourced extras inherit
 * `defaultUsageMode` and `canonicalDescription` from the upstream node.
 */
function buildExtraRefCharacterContextLookup(
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): (slug: string) => ExtraRefCharacterContext | undefined {
  if (!buildCtx?.nodes || !buildCtx.edges) return () => undefined
  const bySlug = new Map<string, ExtraRefCharacterContext>()
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  // The wired characters, named as everywhere else (wiredCharacterNamesOf).
  for (const [id, named] of wiredCharacterNamesOf(consumerNodeId, buildCtx.nodes, buildCtx.edges)) {
    const upstream = nodeById.get(id)
    if (!upstream) continue
    const charData = upstream.data
    const charName = named.name
    const slug = named.slug
    if (!slug) continue
    if (!bySlug.has(slug)) {
      bySlug.set(slug, {
        defaultUsageMode: charData.defaultUsageMode as ExtraRefCharacterContext["defaultUsageMode"],
        canonicalDescription: (charData.canonicalDescription as string | null | undefined) ?? null,
        displayName: charName,
        defaultRole: charData.defaultRole as string | undefined,
        identityLock: characterLockToRefLock(
          charData.identityLock as "off" | "soft" | "strict" | undefined,
        ),
      })
    }
  }
  return (slug) => bySlug.get(slug)
}

/** Read the `extraRefs` field from a SimpleNode's `data`, returning a typed
 *  array (cast at the boundary — the JSON schema isn't enforced server-side
 *  but the frontend type's interface is structural). */
function readExtraRefs(data: Record<string, unknown>): readonly ExtraRefInput[] | undefined {
  const raw = data.extraRefs
  if (!Array.isArray(raw)) return undefined
  return raw as readonly ExtraRefInput[]
}

/**
 * Read an unknown field from `data` as `readonly string[]`, returning
 * undefined when the field is missing or not a (non-empty) string array.
 *
 * Used for `referenceOrder` + `suppressedCanonicalCharacterIds` — both
 * additive fields the consumer node may or may not have set. The shared
 * `buildImagePrompt` already treats `[]` and `undefined` identically (no-op
 * contract), so returning undefined for either case is safe.
 */
function readStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: string[] = []
  for (const v of value) {
    if (typeof v === "string" && v.length > 0) out.push(v)
  }
  return out.length > 0 ? out : undefined
}

/** {@link aliasRetiredCharacterMentions} over the Character nodes wired into `consumerNodeId`. */
function aliasRetiredMentionsOf<T extends string | undefined>(
  prompt: T,
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
): T {
  if (!buildCtx?.nodes || !buildCtx.edges) return prompt
  return aliasRetiredCharacterMentions(prompt, wiredCharacterNamesOf(consumerNodeId, buildCtx.nodes, buildCtx.edges))
}

/**
 * Resolve `@kira:N` / `@kira:N:smile` mentions in a video-node prompt against
 * wired Character upstreams AND apply the per-character canonical fallback
 * for unmentioned wired characters. Also emits directives + appends URLs for
 * user-attached extra references (the `extraRefs` field on node data).
 *
 * Mirrors `buildImagePrompt`'s Phase 0 mention pass + canonical fallback +
 * extras pass, but lives outside the image-specific assembly pipeline (which
 * appends style hints, routes negative prompts, filters refs by model
 * support, etc.) so it can be applied to video routes that have their own
 * payload shape.
 *
 * Per-character behavior contract (parity with image-side):
 *   - wired-character with at least one `@-mention` → contribute ONLY the
 *     mentioned variant URLs (no canonical auto-attach), prepend the
 *     mention-derived directive block.
 *   - wired-character with NO `@-mention` → contribute the canonical URL
 *     + a strong identity directive. Mirrors the pre-mention behavior.
 *
 * Returns the mutated prompt + the asset URLs to slot into the worker
 * payload. The caller decides where (i2v has both `imageUrl` and
 * `referenceImageUrls`; v2v has only `referenceImageUrl`; t2v has
 * `referenceImageUrls` only).
 */
function resolveVideoPromptMentions(
  prompt: string | undefined,
  consumerNodeId: string,
  buildCtx: PayloadBuildContext | undefined,
  extraRefs?: readonly ExtraRefInput[],
  opts?: {
    /** Stable-ID reorder — see `compute-injected-refs.ts`. */
    referenceOrder?: readonly string[]
    /** Character slugs whose canonical-fallback the user has hidden. */
    suppressedCanonicalCharacterIds?: readonly string[]
    /**
     * Positional reference-handle counts the core numbers `{image:N}` /
     * `{video:N}` / `{audio:N}` body tokens against (worker-payload order). Pure
     * pass-through to the shared core — supplied by the video call sites gated on
     * provider ref-capability (Task 4.1) so the orchestrator resolves in-range
     * tokens to `@image_N` and drops out-of-range/non-ref ones to the bare label.
     * When omitted the core falls back (image → its own merged-URL count,
     * video/audio → 0).
     */
    imageRefCount?: number
    videoRefCount?: number
    audioRefCount?: number
    /**
     * Plain image-refs (Image-Refs handle) that LEAD the unified `@image_N`
     * numbering (D5 image-refs-first). The core numbers assets after them and
     * returns them prepended to `additionalUrls`; the caller uses that directly
     * (no post-hoc merge). When supplied, the image token count is the full
     * merged length (so `imageRefCount` is ignored for the image modality).
     */
    leadingRefUrls?: readonly string[]
    /**
     * Number of leading image-refs the caller owns + merges itself (EDGE count,
     * for FE↔BE parity). The core offsets asset directive ordinals + the
     * `{image:N}` count by this much WITHOUT prepending URLs (the orchestrator/
     * canvas path; the route uses `leadingRefUrls` instead). Ignored when
     * `leadingRefUrls` is set.
     */
    ordinalOffset?: number
    /**
     * Attach wired Assets-handle entities (location canonical + object/creature)
     * as auto-attach extras in the unified numbering. Set by ref-capable video
     * callers; non-ref providers leave it false (no entity refs, legacy behaviour).
     */
    includeWiredEntities?: boolean
    /**
     * Captions for the video rail, INDEX-ALIGNED with `referenceVideoUrls` and
     * rendered by the core as `@video_N: <caption>.` — the seat an API caller
     * fills through `referenceVideoCaptions`. The DAG fills it for a Scene3D
     * clay render (`scene3DLayoutVideoCaptions`); pure pass-through otherwise.
     */
    videoCaptions?: readonly string[]
    /**
     * No asset takes an image seat — a model whose image references are its
     * frames (`keyframes`): characters give their name and description, never
     * an `@image_N`. Pure pass-through to the shared core.
     */
    assetsTakeNoSeat?: boolean
  },
): { prompt: string | undefined; additionalUrls: string[] } {
  // A mention saved before unnamed characters were numbered reads as the one
  // unnamed character wired here (the editor's rule too).
  prompt = aliasRetiredMentionsOf(prompt, consumerNodeId, buildCtx)
  // ── BE-only expansion: wire upstream Character nodes → ConnectedReference[].
  // Canonical-suppression filtering lives in the shared core (single source of
  // truth) — pass the raw expansion + the suppressed set straight through. ──
  const wiredCharRefs = expandWiredCharacterRefs(consumerNodeId, buildCtx)
  // Wired Assets-handle entities (location canonical + object/creature) join the
  // unified {image:N} numbering as auto-attach extras (D5 — unified-asset-references).
  // Characters keep their mention/canonical path above; locations attach only their
  // CANONICAL image in Phase 1 (variants/refPhotos stay mention/image-side). Gated on
  // `includeWiredEntities` so the caller only attaches them for ref-capable providers
  // (non-ref providers keep their legacy no-entity behaviour).
  const wiredEntityExtras = opts?.includeWiredEntities
    ? expandWiredEntityExtraRefs(consumerNodeId, buildCtx)
    : []
  // BE-only lookup for an extra-ref's character metadata: the build-context edge
  // walk (`buildExtraRefCharacterContextLookup`) maps a character slug to its
  // `{ displayName, defaultUsageMode, canonicalDescription }`; adapt that to the
  // core's `CharacterMeta` shape (the FE supplies the same shape from
  // `nodes.find(...)`).
  const ctxLookup = buildExtraRefCharacterContextLookup(consumerNodeId, buildCtx)
  const lookupCharacterBySlug = (slug: string): CharacterMeta | undefined => {
    const ctx = ctxLookup(slug)
    if (!ctx) return undefined
    return {
      characterName: ctx.displayName,
      defaultUsageMode: ctx.defaultUsageMode,
      canonicalDescription: ctx.canonicalDescription ?? undefined,
      defaultRole: ctx.defaultRole,
      identityLock: ctx.identityLock,
    }
  }
  // First-sight character extras: surface the wired character's scene-composition
  // (held-prop / styling / text) as the extra's `elementInjection`, mirroring how
  // the mention/canonical paths derive `ConnectedReference.elementInjection` (via
  // `stampElementInjections`). Same map + "Inject Elements" off-switch as those
  // paths, so a first-sight extra whose slug has wired elements surfaces them in
  // the video hybrid output instead of silently dropping. The per-EXTRA
  // `identityLock` is still not populated (`ExtraRefInput` carries no lock
  // field) — the NODE's mapped lock reaches the extras via the
  // `lookupCharacterBySlug().identityLock` meta and the core's
  // `ex.identityLock ?? meta.identityLock` fallback (Character Node Role+Lock).
  const extraConsumer = (buildCtx?.nodes ?? []).find((n) => n.id === consumerNodeId)
  const extraElementInjections =
    (extraConsumer?.data as { injectElements?: boolean } | undefined)?.injectElements === false
      ? new Map<string, string>()
      : collectCharacterElementInjections(consumerNodeId, buildCtx)
  // All mention / numbering / canonical-fallback / extras assembly lives in the
  // shared core — the single source of truth shared with the frontend resolver.
  return resolveVideoReferenceCore({
    prompt,
    wiredCharRefs,
    extraRefs: [
      ...(extraRefs?.map((ex) => ({
        // `{ref:<id>}` slot-map key — the same row id the canvas passes.
        id: ex.id,
        // BE `ExtraRefInput.url` is optional; the core skips falsy urls exactly as
        // the old BE body's `if (!ex.url) continue` did, so `?? ""` is a
        // behavior-preserving coercion into the core's required `url: string`.
        url: ex.url ?? "",
        description: ex.description,
        characterSlug: ex.characterSlug,
        variantSlug: ex.variantSlug,
        usageMode: ex.usageMode,
        elementInjection: ex.characterSlug ? extraElementInjections.get(ex.characterSlug) : undefined,
      })) ?? []),
      // Wired Assets-handle entities auto-attach AFTER the caller's extras.
      ...wiredEntityExtras,
    ],
    lookupCharacterBySlug,
    referenceOrder: opts?.referenceOrder,
    suppressedCanonicalCharacterIds: opts?.suppressedCanonicalCharacterIds,
    leadingRefUrls: opts?.leadingRefUrls,
    ordinalOffset: opts?.ordinalOffset,
    imageRefCount: opts?.imageRefCount,
    videoRefCount: opts?.videoRefCount,
    audioRefCount: opts?.audioRefCount,
    videoCaptions: opts?.videoCaptions,
    assetsTakeNoSeat: opts?.assetsTakeNoSeat,
    // BE gate: same env determination as the image side (see reference-format.ts).
    // default false = legacy block (dark in prod); flips in lockstep with image.
    hybridRoles: backendHybridRoles(),
  })
}

/**
 * Count the reference-handle edges of a given reference MODALITY wired into a
 * node. Counts by modality (via the shared `referenceModalityForHandle`) rather
 * than a single handle string, so BOTH the legacy single-name ids
 * (`references` / `reference-videos` / `reference-audio`) AND the canonical
 * Generate Video ids (`imageReferences` / `videoReferences` / `audioReferences`)
 * are counted — the latter is what real generate-video nodes wire, and counting
 * only `references` left `{image:N}` tokens silently uncounted on every
 * generate-video node (the bug this closes).
 *
 * This is the EDGE count (mirrors the FE preview + run `countRefModality`), NOT
 * the resolved/list-expanded URL count — the FE can only edge-count (its preview
 * has no URL-resolution layer), so matching it keeps the two paths identical.
 * The edge-vs-resolved divergence for a reference edge that fans out to >1 URL
 * (a List producer) is a shared, documented v1 limitation.
 */
function countRefModalityEdges(
  consumerNodeId: string,
  modality: ReferenceModality,
  buildCtx: PayloadBuildContext | undefined,
): number {
  // Thin buildCtx adapter over the shared `countRefModalityEdges` (the ONE
  // modality-edge counter shared with the FE preview + run) so the orchestrator
  // and editor never drift on `{image:N}`/`{video:N}`/`{audio:N}` numbering.
  return countRefModalityEdgesCore(buildCtx?.edges ?? [], consumerNodeId, modality)
}

// ---------------------------------------------------------------------------
// Apply user-specified ordering to a list of items with IDs — `applyOrder`
// lives in ./source-image.ts, shared with node-executor.
// ---------------------------------------------------------------------------

/** Source-node types accepted as reference images by image-to-video and
 * text-to-video. Mirrors the frontend `connectedRefImages` filter in
 * `video-configs.tsx` so the orchestrator's reorder picks up exactly the
 * upstreams the user reordered in the config panel. */
const VIDEO_REF_IMAGE_SOURCE_TYPES = new Set([
  "generate-image",
  "upload-image",
  "character",
  "object",
  "creature",
  "location",
  "edit-image",
  "image-to-image",
  "scene",
  // extract-frame outputs a still image — must be reorderable alongside
  // other image producers when wired into generate-video.imageReferences
  // (mirrors the frontend IMAGE_PRODUCER_TYPES which already includes it).
  "extract-frame",
])

/** Re-derive `referenceImageUrls` from the workflow graph in user-defined
 * order. Walks the consumer node's incoming edges (filtered by `edgeFilter`
 * to a specific `targetHandle` or accepted source types), then sorts the
 * resulting source nodes by `order` (IDs not in `order` go to the end), and
 * finally pulls each source's image URL via `getNodeImageUrl`. Used by
 * image-to-video / text-to-video so the positional Image-N letters in the
 * assembled prompt respect the user's drag-to-reorder list in
 * `connectedRefImageOrder`.
 *
 * Returns `undefined` when the order array is empty (caller should keep the
 * original `resolvedInputs.referenceImageUrls` in that case to avoid extra
 * work). */
function applyOrderToReferenceUrls(
  consumerNodeId: string,
  order: readonly string[] | undefined,
  buildCtx: PayloadBuildContext | undefined,
  edgeFilter: (edge: SimpleEdge, sourceNode: SimpleNode) => boolean,
): string[] | undefined {
  if (!order?.length) return undefined
  if (!buildCtx) return undefined
  const allNodes = buildCtx.nodes ?? []
  const allEdges = buildCtx.edges ?? []
  const states = buildCtx.nodeStates ?? {}
  const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))
  const matchedSources: SimpleNode[] = []
  const seenSrcIds = new Set<string>()
  for (const e of allEdges) {
    if (e.target !== consumerNodeId) continue
    const src = nodeById.get(e.source)
    if (!src) continue
    if (!edgeFilter(e, src)) continue
    if (seenSrcIds.has(src.id)) continue
    seenSrcIds.add(src.id)
    matchedSources.push(src)
  }
  if (matchedSources.length === 0) return undefined
  const ordered = applyOrder(matchedSources, order)
  const orderedUrls = ordered
    .map((n) => getNodeImageUrl(n, states))
    .filter((u): u is string => !!u)
  return orderedUrls.length > 0 ? orderedUrls : undefined
}

export interface PayloadResult {
  /** BullMQ job name (e.g., "generate-image") */
  jobName: string
  /** Queue to add to: "video-generation" or "video-render" */
  queueName: "video-generation" | "video-render"
  /** Job data payload */
  payload: Record<string, unknown>
  /** Model identifier for credit reservation */
  modelIdentifier: string
  /**
   * The arguments a video lane built `modelIdentifier` from (`videoCreditIdOf`),
   * present only when its payload REQUESTS a Seedance reference task type. The
   * executor resolves the request once the reference clips are measured, and a
   * resolution that moves the length (`edit` runs at Auto, `extend` fixes an
   * Auto length) is re-priced from these with the moved length
   * (lib/seedance-task-type-stamp.ts). The aspect ratio a resolution also moves
   * is not a pricing input of these lanes, so it is not here. Plain data, never
   * a function: a build result stays safe to clone and to compare.
   */
  videoCreditIdArgs?: VideoCreditIdArgs
}

/**
 * The result of a general video lane (Generate Video, Image to Video, Text to
 * Video): its credit id is built from `creditArgs` (`videoCreditIdOf`, the
 * builder the executor re-prices with), and a reference task type the node
 * requests rides the payload — REQUESTED, never resolved here: the builder
 * cannot measure the reference clips (lib/seedance-task-type-stamp.ts resolves
 * it in the executor). Only a value the lane's model lists is requested
 * (`listedSeedanceTaskType`, judged on the model the payload is sent to, which
 * is `creditArgs.provider`); with it come the price arguments. Anything else —
 * no setting, `auto`, a value the model does not list, a model that takes none —
 * builds exactly the result the lane built before the setting existed.
 */
function videoGenerationResult(
  jobName: "image-to-video" | "text-to-video",
  creditArgs: VideoCreditIdArgs,
  payload: Record<string, unknown>,
  requestedTaskType: unknown,
): PayloadResult {
  const taskType = listedSeedanceTaskType(creditArgs.provider, requestedTaskType)
  return {
    jobName,
    queueName: "video-generation",
    modelIdentifier: videoCreditIdOf(creditArgs),
    payload: taskType ? { ...payload, referenceTaskType: taskType } : payload,
    ...(taskType ? { videoCreditIdArgs: creditArgs } : {}),
  }
}

/** Parse a JSON string, returning undefined (never throwing) on bad input —
 *  used by the apply-edl case where the EDL/transcript arrive stringified on a
 *  json handle. `normalizeEdl` then coerces the parsed value (or {} on
 *  undefined) into a well-formed EDL. */
function parseJsonOrUndefined(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return undefined
  }
}

/** Shorthand for FFmpeg nodes that all share queueName + modelIdentifier.
 *  `modelIdentifier` defaults to `jobName`; pass an override for nodes whose
 *  credit cost varies by config (e.g. `speed-ramp:smooth`) so the orchestrator
 *  reserves the same composite the single-node route charges. */
function ffmpegResult(
  jobName: string,
  payload: Record<string, unknown>,
  modelIdentifier: string = jobName,
): PayloadResult {
  return {
    jobName,
    queueName: "video-generation",
    modelIdentifier,
    payload,
  }
}

/**
 * Telegram Reply text carried in the job payload. Telegram takes 4,096
 * characters a message and the plugin sends at most three parts, so anything
 * past this could never be sent anyway.
 */
const TELEGRAM_REPLY_PAYLOAD_MAX = 16_000

/** Shorthand for nodes with a fixed model identifier and no provider selection. */
function simpleResult(
  jobName: string,
  modelIdentifier: string,
  payload: Record<string, unknown>,
): PayloadResult {
  return {
    jobName,
    queueName: "video-generation",
    modelIdentifier,
    payload,
  }
}

/**
 * Resolve `personaId` + `personaModel` for a Suno music node. Upstream wiring
 * (from a `suno-voice` node) wins over manual `data` fields. Returns an empty
 * object when no persona is set so spreading into a payload is a no-op.
 */
function resolvePersona(
  resolvedInputs: { personaId?: string; personaModel?: string },
  data: Record<string, unknown>,
): { personaId?: string; personaModel?: "voice_persona" | "style_persona" } {
  const personaId = resolvedInputs.personaId ?? (data.personaId as string | undefined)
  if (!personaId) return {}
  const personaModel = (resolvedInputs.personaModel ?? (data.personaModel as string | undefined)) as
    | "voice_persona" | "style_persona" | undefined
  return { personaId, personaModel: personaModel ?? "voice_persona" }
}

/**
 * Assemble the cinematic-avatar `references` array from the resolved reference
 * handle inputs (refVideoUrl/refAudioUrl/refImageUrl — one upstream producer
 * per handle) plus any pre-seeded `data.references` (single-node Run path,
 * where the orchestrator hasn't resolved handles). Wired inputs take priority
 * over a same-kind data entry; duplicate urls are dropped so a node that both
 * wires a handle and carries a stale data.references entry doesn't double-send.
 * `type` here is the INTERNAL media kind — the provider maps it to HeyGen's
 * AssetUrl shape. Caps are enforced at the route, not re-validated here.
 */
function buildCinematicReferences(
  resolvedInputs: ResolvedInputs,
  data: Record<string, unknown>,
): Array<{ type: "video" | "image" | "audio"; url: string }> {
  const refs: Array<{ type: "video" | "image" | "audio"; url: string }> = []
  const seen = new Set<string>()

  const push = (type: "video" | "image" | "audio", url: unknown) => {
    if (typeof url !== "string" || !url || seen.has(url)) return
    seen.add(url)
    refs.push({ type, url })
  }

  // Wired handle inputs first (highest priority).
  push("video", resolvedInputs.refVideoUrl)
  push("audio", resolvedInputs.refAudioUrl)
  push("image", resolvedInputs.refImageUrl)

  // Then any references carried on node data (single-node Run / manual config).
  const dataRefs = data.references
  if (Array.isArray(dataRefs)) {
    for (const r of dataRefs) {
      if (!r || typeof r !== "object") continue
      const type = (r as { type?: unknown }).type
      const url = (r as { url?: unknown }).url
      if (type === "video" || type === "image" || type === "audio") push(type, url)
    }
  }

  return refs
}

// ---------------------------------------------------------------------------
// List-like node helpers for buildNodeRefMap edge-aware output extraction
// ---------------------------------------------------------------------------

const LIST_LIKE_TYPES = new Set(["list", "split-text"])

/** Return the outputMode from connecting edges, defaulting to "each" for list-like nodes. */
function getEdgeOutputMode(
  connectingEdges: ReadonlyArray<SimpleEdge>,
): string {
  for (const edge of connectingEdges) {
    const mode = (edge.data as Record<string, unknown> | undefined)
      ?.outputMode as string | undefined
    if (mode) return mode
  }
  return "each"
}

/** Parse the list of items from a list/split-text node. */
function extractListItems(
  node: SimpleNode,
  states: Record<string, NodeExecutionState>,
): string[] {
  const data = node.data
  if (node.type === "list") {
    // Modern format: columns + rows. Without this, node refs like {List Name}
    // resolving to list items only saw the legacy items string; modern lists
    // returned an empty array.
    const cols = data.columns as Array<{ handleId: string }> | undefined
    if (cols) {
      const rows = data.rows as string[][] | undefined
      return (rows ?? []).map((r) => r[0]?.trim() ?? "").filter(Boolean)
    }
    // Rows-only shape (rows present, columns absent) — the loop→list rename
    // does NOT backfill columns, so a renamed rows-only loop lands here. Read
    // the first column (as the retired `loop` case did), BEFORE the legacy
    // `items` fallback, so `list` is a true superset of `loop`.
    const rowsOnly = data.rows as string[][] | undefined
    if (rowsOnly) {
      return rowsOnly.map((r) => r[0]?.trim() ?? "").filter(Boolean)
    }
    // Legacy format: newline-separated items string
    return ((data.items as string | undefined) || "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
  }
  if (node.type === "split-text") {
    const state = states[node.id]
    if (state?.output?.splitResults) return state.output.splitResults
    // A Split Text this run ran or gated never hands over its saved split.
    return (savedDataAllowed(state) ? (data.splitResults as string[] | undefined) : undefined) ?? []
  }
  return []
}

/** Resolve a list of items using the given output mode. */
function resolveListOutput(
  items: string[],
  mode: string,
): string | undefined {
  if (items.length === 0) return undefined
  // "last" here means the final item in a list-like source (list/loop/split-text),
  // because lists have no user-selection concept. For generic sources, "last"
  // ("Selected" in the UI) means the currently selected result via
  // activeResultIndex — handled separately in input-resolver.ts.
  if (mode === "last") return items[items.length - 1]
  if (mode.startsWith("item:")) {
    const idx = parseInt(mode.split(":")[1], 10)
    return items[idx] ?? items[0]
  }
  if (mode === "all") return items.join(", ")
  // "each" — return first item; fan-out clones get their own item via execution engine
  return items[0]
}

/**
 * Build a label→output map for resolving {Node Label} refs in text fields.
 * Uses BFS with edge tracking so list/loop/split-text nodes respect the
 * connecting edge's outputMode (e.g. "item:1", "last", "all").
 */
export function buildNodeRefMap(
  nodeId: string,
  ctx?: PayloadBuildContext,
): Map<string, string> {
  const map = new Map<string, string>()
  if (!ctx?.nodes || !ctx?.edges || !ctx?.nodeStates) return map

  const nodes = ctx.nodes
  const edges = ctx.edges
  const states = ctx.nodeStates
  // Index nodes by id and edges by target once, so the BFS below is O(N+E)
  // instead of re-scanning every node/edge on each dequeued node.
  const nodesById = new Map(nodes.map((n) => [n.id, n] as const))
  const edgesByTarget = new Map<string, SimpleEdge[]>()
  for (const edge of edges) {
    const group = edgesByTarget.get(edge.target)
    if (group) group.push(edge)
    else edgesByTarget.set(edge.target, [edge])
  }
  const visited = new Set<string>()
  const queue: Array<{ id: string; connectingEdges: ReadonlyArray<SimpleEdge>; category: number }> = []

  // Direct-parent handle category (prompt→0, elements→1, look-family→2, else -1)
  // for same-label combination — mirror of the frontend buildNodeRefMap.
  const edgeGroupCategory = (group: ReadonlyArray<SimpleEdge>): number => {
    let cat = -1
    for (const e of group) {
      const c = refHandleCategory(e.targetHandle)
      if (c >= 0 && (cat === -1 || c < cat)) cat = c
    }
    return cat
  }

  // Seed BFS with direct parents, grouping edges by source
  const seedEdges = new Map<string, SimpleEdge[]>()
  for (const edge of edgesByTarget.get(nodeId) ?? []) {
    if (!seedEdges.has(edge.source)) seedEdges.set(edge.source, [])
    seedEdges.get(edge.source)!.push(edge)
  }
  for (const [sourceId, edgeGroup] of seedEdges) {
    visited.add(sourceId)
    queue.push({ id: sourceId, connectingEdges: edgeGroup, category: edgeGroupCategory(edgeGroup) })
  }

  // Collect results for combine + last-wins. `category` is -1 for deeper nodes.
  const results: Array<{ label: string; output: string; category: number }> = []

  while (queue.length > 0) {
    const { id: currentId, connectingEdges, category } = queue.shift()!
    const node = nodesById.get(currentId)
    if (!node) continue

    const label = (node.data.label as string) || node.type || currentId

    // List-like nodes always go through list extraction (even "each" is not
    // regular behavior — it's fan-out, so the ref should resolve via items)
    let output: string | undefined
    if (LIST_LIKE_TYPES.has(node.type)) {
      const mode = getEdgeOutputMode(connectingEdges)
      const items = extractListItems(node, states)
      output = resolveListOutput(items, mode)
    }

    // All other nodes: extract from state or node data
    if (output === undefined) {
      const state = states[currentId]
      if (state?.output?.text) {
        output = state.output.text
      } else if (state?.output?.imageUrl) {
        output = state.output.imageUrl
      } else if (state?.output?.videoUrl) {
        output = state.output.videoUrl
      } else if (state?.output?.audioUrl) {
        output = state.output.audioUrl
      } else if (state?.output?.json !== undefined && state.output.json !== null && !(Array.isArray(state.output.json) && state.output.json.length === 0)) {
        // (An empty list is nothing to reference — a feed or a collection read
        // with no posts this run must not resolve `{Feed}` to "[]".)
        // Structured producers (web-scrape, video-analysis / video-audit) carry
        // their result on `json` only. Stringified so {Label} in a prompt gets
        // the data — the same text getPrimaryOutput hands a wired consumer.
        // Without this the ref fell through to the fallback text ({Research ||
        // …}) while the editor's own builder resolved it (extractNodeOutput).
        output = JSON.stringify(state.output.json)
      } else if (PARAMETER_NODE_TYPES.has(node.type)) {
        // Parameter nodes (Animal, Setting, Style, etc.) don't have job outputs —
        // derive a text hint from their picker state so {Label} refs resolve to a
        // meaningful string. Mirrors the frontend extractNodeOutput branch at
        // execution-graph.ts:600.
        // Graph-composed pickers (labelRefHintContext) get the graph, as the
        // editor passes it there; every other type stays context-free.
        output = getParameterPromptHint(node, labelRefHintContext(node, nodes, edges)) || undefined
      } else {
        // A node this run ran or gated has no saved stand-in (saved-data.ts).
        const saved = savedOutputFor(node, state)
        if (saved) {
          output = saved.text ?? saved.imageUrl ?? saved.videoUrl ?? saved.audioUrl
            ?? (saved.json !== undefined && saved.json !== null ? JSON.stringify(saved.json) : undefined)
        }
      }
    }

    if (output) results.push({ label, output, category })

    // BFS: traverse to parents of current node
    const nextEdges = new Map<string, SimpleEdge[]>()
    for (const edge of edgesByTarget.get(currentId) ?? []) {
      if (!visited.has(edge.source)) {
        if (!nextEdges.has(edge.source)) nextEdges.set(edge.source, [])
        nextEdges.get(edge.source)!.push(edge)
      }
    }
    for (const [sourceId, edgeGroup] of nextEdges) {
      visited.add(sourceId)
      queue.push({ id: sourceId, connectingEdges: edgeGroup, category: -1 })
    }
  }

  // Same-label COMBINE (prompt → elements → look, inner edge order); the rest
  // keep last-wins (BE's historical behavior). Mirror of the frontend. Map is
  // CANONICAL-keyed (lowercase) so {TEXT}/{Text}/{text} all resolve.
  const combined = combineSameLabelRefs(results)
  for (const [label, value] of combined) map.set(label, value)
  for (const r of results) {
    const canon = canonicalVarName(r.label)
    if (combined.has(canon)) continue
    map.set(canon, r.output)
  }

  return map
}

/** Resolve {Node Label} refs in a text string if the map is non-empty. */
function resolveRefs(text: string | undefined, refMap: Map<string, string>): string | undefined {
  if (!text || refMap.size === 0) return text
  return resolveNodeRefs(text, refMap)
}

// ---------------------------------------------------------------------------
// Camera-motion v2 (graph-aware) — collect prompt hints from connected
// parameter nodes via the source camera-motion node's startState/endState
// input handles. Mirror of the frontend executor (execute-node.ts).
// ---------------------------------------------------------------------------

/**
 * Extract a prompt-hint string from a parameter-style node by dispatching to
 * the shared `getParameterPromptHint`. Backend parameter nodes don't execute,
 * so values come straight from the node's data record.
 *
 * The shared dispatcher is the single source of truth shared with the frontend
 * DAG executor — keep both call sites lined up by editing it instead of this
 * one-line wrapper.
 */
function getNodePromptHint(node: SimpleNode | undefined, surface?: "image" | "video"): string {
  return getParameterPromptHint(node, undefined, surface ? { surface } : undefined)
}

/**
 * True when the consumer node has a connected Style parameter node on its
 * `cinematography` handle. Mirror of the frontend `hasConnectedStyleNode`.
 * Used to bypass the inline `style` field on image payloads — when a Style
 * node is wired, its richer promptHint is already appended via cinematography
 * hints, so we skip the thin inline `Style: <id>` append.
 */
function hasConnectedStyleNode(
  consumerNodeId: string,
  ctx: PayloadBuildContext | undefined,
): boolean {
  const nodes = ctx?.nodes ?? []
  const edges = ctx?.edges ?? []
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue
    // Generate Image v2.1 splits `style` into `look` + `elements`; accept all
    // four (legacy + v2 + v2.1) so the connected-style check stays correct
    // across the migration window.
    if (
      edge.targetHandle !== "cinematography" &&
      edge.targetHandle !== "style" &&
      edge.targetHandle !== "look" &&
      edge.targetHandle !== "elements"
    ) continue
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (srcNode?.type === "style") return true
  }
  return false
}

/**
 * Walk the `cinematography` target handle's incoming edges on a consumer node
 * and aggregate one prompt-hint string per connected source. Graph-composed
 * sources (`EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES`: camera-motion's and
 * transition's startState/endState walk, character-motion's target/partner
 * names, character-fx's target name) are dispatched WITH the graph; all other
 * parameter nodes dispatch through `getNodePromptHint`.
 *
 * Mirror of the frontend executor (execute-node.ts:collectCinematographyHints).
 */
/** Video-only cinematography dims; callers targeting still-image consumers
 *  pass these via `options.excludeTypes` to strip incoherent hints. The shared
 *  set itself — the frontend executor aliases the same one, so they cannot drift. */
const STILL_IMAGE_EXCLUDE_TYPES: ReadonlySet<string> = VIDEO_ONLY_PARAMETER_NODE_TYPES

function collectCinematographyHints(
  consumerNodeId: string,
  ctx: PayloadBuildContext | undefined,
  options?: CinematographyHintOptions,
): string[] {
  return collectCinematographyHintEntries(consumerNodeId, ctx, options).map((h) => h.text)
}

interface CinematographyHintOptions {
  excludeTypes?: ReadonlySet<string>
  excludeCharacterElements?: boolean
  /** `"video"` for a video consumer: a Style node injects its video wording. */
  surface?: "image" | "video"
}

/**
 * `collectCinematographyHints` with what a video consumer's fold needs of each
 * wired picker over the model's limit — its shorter form, its drop group and
 * the pre/post text that stays when it is dropped — built by the shared
 * `wiredPickerHint` (`@nodaro/prompts`). Mirror of the editor's
 * `collectCinematographyHintEntries` (cinematography-hints.ts).
 */
function collectCinematographyHintEntries(
  consumerNodeId: string,
  ctx: PayloadBuildContext | undefined,
  options?: CinematographyHintOptions,
): VideoPromptHint[] {
  const hints: VideoPromptHint[] = []
  const nodes = ctx?.nodes ?? []
  // Prompt Injection off switches (mirror of FE cinematography-hints.ts), gated
  // BY HANDLE: injectLook === false drops the Look family (look / cinematography
  // / style); injectElements === false drops the `elements` handle + character-
  // borne elements. Default ON for both (undefined/true).
  const consumerNode = nodes.find((n) => n.id === consumerNodeId)
  const consumerData = consumerNode?.data as
    | { injectLook?: boolean; injectElements?: boolean; prompt?: string; negativePrompt?: string }
    | undefined
  const consumerType = consumerNode?.type ?? ""
  const typeOf = (id: string) => nodes.find((n) => n.id === id)?.type
  const lookOff = consumerData?.injectLook === false
  const elementsOff = consumerData?.injectElements === false
  // Used-as-variable suppression (mirror of FE): a source placed explicitly via
  // `{label}` in the prompt/negative must NOT also auto-inject (no double).
  const referenced = extractReferencedLabels(consumerData?.prompt, consumerData?.negativePrompt)
  const edges = ctx?.edges ?? []
  const exclude = options?.excludeTypes
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue
    // v2.1: accept `cinematography` / `style` / `look` / `elements` — all four
    // route hints through this same collector at runtime — plus a prompt-clause
    // setting (Motion) in the Settings input, which joins the Look family.
    if (
      !isSettingsHintEdge(edge, consumerType, edges, typeOf) &&
      edge.targetHandle !== "cinematography" &&
      edge.targetHandle !== "style" &&
      edge.targetHandle !== "look" &&
      edge.targetHandle !== "elements"
    ) continue
    // Handle-scoped injection gate: `elements` follows Inject Elements; every
    // other accepted handle is the Look family (Inject Look).
    if (edge.targetHandle === "elements" ? elementsOff : lookOff) continue
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (!srcNode) continue
    if (exclude?.has(srcNode.type ?? "")) continue
    // Placed explicitly via `{label}` → skip auto-inject (no double). Canonical
    // (lowercase) so {Foo} suppresses a `foo` node (case-insensitive).
    const srcLabel = canonicalVarName(((srcNode.data as { label?: string } | undefined)?.label) || srcNode.type || srcNode.id)
    if (referenced.has(srcLabel)) continue

    if (EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES.has(srcNode.type ?? "")) {
      // Shared getParameterPromptHint WITH graph context (mirror of the editor):
      // camera-motion and transition walk start/end states, character-motion
      // reads target / partner names, character-fx substitutes its target's
      // name; preText/postText are applied by withCustomText. (The old
      // composeCameraMotionHintForNode bypassed custom text and dropped
      // everything when no motion was set.)
      const composed = wiredPickerHint(srcNode, { nodes, edges }, options?.surface)
      if (composed) hints.push(composed)
      continue
    }

    const hint = wiredPickerHint(srcNode, undefined, options?.surface)
    if (hint) hints.push(hint)
  }

  // Character-borne elements: a Character wired into this consumer carries its
  // OWN Assets/Prompt elements (held-prop, styling, …) downstream. Bullet
  // consumers (generate-image / image-to-image / modify-image / video gen)
  // stamp the element onto the character's identity bullet via
  // `ConnectedReference.elementInjection` and pass `excludeCharacterElements:
  // true` so it isn't ALSO appended here (the tail dup was the reported bug).
  // Consumers WITHOUT a character bullet (edit-image, location, …) append it
  // here by DEFAULT — single source (`collectCharacterElementInjections`),
  // preserving their behavior.
  // Character-borne elements follow Inject Elements — skip when disabled.
  if (!options?.excludeCharacterElements && !elementsOff) {
    // Lazy: only resolve when a Character actually feeds this consumer (the
    // common case has none), mirroring the frontend collector.
    const hasWiredCharacter = edges.some((edge) => {
      if (edge.target !== consumerNodeId) return false
      return nodes.find((nd) => nd.id === edge.source)?.type === "character"
    })
    if (hasWiredCharacter) {
      for (const frag of collectCharacterElementInjections(consumerNodeId, ctx).values()) {
        if (frag.trim()) hints.push({ text: frag.trim() })
      }
    }
  }

  return hints
}

/**
 * Audio-style aggregator. Mirror of the frontend `collectAudioStyleHints` —
 * delegates to the shared composer so the canvas preview and orchestrator
 * runs produce byte-identical prompt enrichment for the 4 audio consumers
 * (suno-generate, generate-music, voice-design, text-to-audio).
 */
function collectAudioStyleHints(
  consumerNode: SimpleNode,
  consumerType: SoundConsumerType,
  ctx: PayloadBuildContext | undefined,
): SoundComposition {
  const allNodes = ctx?.nodes ?? []
  const allEdges = ctx?.edges ?? []
  return composeSoundHintFromConnections(
    { id: consumerNode.id, type: consumerNode.type, data: consumerNode.data },
    consumerType,
    {
      nodes: allNodes.map((n) => ({ id: n.id, type: n.type, data: n.data })),
      edges: allEdges.map((e) => ({
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
      })),
    },
  )
}

/**
 * Walk upstream Character nodes and return the strongest identityLock clause
 * (or empty string). Mirror of frontend `collectIdentityLockClause` —
 * delegates to the shared implementation but adapts the `(nodeId, ctx)`
 * call signature used elsewhere in this file.
 */
function collectIdentityLockClause(consumerNodeId: string, ctx: PayloadBuildContext | undefined): string {
  if (!ctx?.nodes || !ctx?.edges) return ""
  return sharedCollectIdentityLockClause(consumerNodeId, ctx.nodes, ctx.edges)
}

/**
 * B4b: run any registered PromptPolicy over an orchestrator image-assembly
 * result (`{ prompt, nativeNegativePrompt }` from `assembleImageInput` /
 * `buildImagePrompt`). One helper at every image-assembly site keeps the
 * server-authority hook DRY and drift-resistant — hooking only some sites
 * re-opens the "server is the authority" hole for the unhooked cases. No policy
 * registered = identity, so mainline is byte-identical.
 */
function withImagePromptPolicy<T extends { prompt: string; nativeNegativePrompt?: string }>(r: T): T {
  const pp = applyPromptPolicies({ prompt: r.prompt, negativePrompt: r.nativeNegativePrompt ?? "", kind: "image" })
  return { ...r, prompt: pp.prompt, nativeNegativePrompt: pp.negativePrompt || undefined }
}

/**
 * Narrow-read a video node's STORED cinematic-direction / structured ids into
 * the two `composeVideoPrompt` levers, as a SPREADABLE object (P4b).
 *
 * ONE helper rather than a pair of `readX(data.y)` calls per case: the
 * generate-video family has FOUR fold sites in this file (image-to-video,
 * text-to-video, generate-video, and generate-video's LTX early return), and a
 * site that read only some of the three levers would silently fold part of a
 * node's stored look. `data` is untrusted persisted JSONB — the readers drop
 * junk rather than throwing, and return `undefined` (never `{}`) so the spreads
 * below omit the key entirely for a node that carries neither.
 */
function readNodeDirectionLevers(data: WorkflowNodeData): {
  direction?: DirectionFields
  subject?: SubjectFields
  structured?: StructuredPromptFields
} {
  const direction = readDirectionFields(data.direction)
  const subject = readSubjectFields(data.subject)
  const structured = readStructuredFields(data.structured)
  return {
    ...(direction !== undefined ? { direction } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(structured !== undefined ? { structured } : {}),
  }
}

/**
 * Compose a video-generation prompt: merge user prompt + cinematography hints
 * + identity-lock clause. Used by both the legacy image-to-video / text-to-video
 * cases AND the new generate-video case so all three emit identical text.
 *
 * The optional `motionHint` is prepended to the cinematography hint list before
 * joining — so an i2v node with `motion="zoom"` and a connected camera hint
 * "tracking shot" emits `"<user>. zoom motion, tracking shot"` (single sentence,
 * comma-separated). Without the motion hint, behaviour matches t2v exactly:
 * `"<user>. <cine1>, <cine2>"`.
 *
 * Caller is responsible for any provider-specific motion/data fallback chains
 * (e.g. i2v's `data.motionPrompt` initial fallback) — pass them as `rawPrompt`.
 *
 * `direction` / `subject` / `structured` are the node's STORED cinematic and
 * subject ids (P4b / P6 — the video twin of the image side's node-data levers). They are OPT-IN per
 * caller, not read here: only the generate-video family (`generate-video` and
 * its two legacy modes) passes them, so `generate-video-pro` — the ONLY other
 * case that funnels through this helper — keeps its exact text. The video cases
 * that compose their prompt inline instead (v2v, s2v…) never reach this helper
 * at all, so they are untouched by construction. The frontend, which has no
 * equivalent single funnel, mirrors that set branch-for-branch.
 * Passing neither is an exact no-op (`composeVideoPromptText` hands the body
 * back verbatim, `undefined` included).
 */
function composeVideoPrompt(args: {
  rawPrompt: string | undefined
  nodeId: string
  buildCtx: PayloadBuildContext | undefined
  motionHint?: string | undefined
  direction?: DirectionFields | undefined
  subject?: SubjectFields | undefined
  structured?: StructuredPromptFields | undefined
  /**
   * The run's LANE for the subject fold: a start frame carries identity
   * (compact), a frame-less run carries it only in the prompt (full). Omitted →
   * the package default (compact).
   */
  hasStartFrame?: boolean | undefined
  /**
   * The model's limit for this prompt (`effectiveVideoPromptCeiling`) and the
   * text the run adds after the fold (its mention resolution), so an over-limit
   * prompt shortens and then sheds its own clauses (`foldVideoPrompt`) instead
   * of being cut by the provider clamp. Omitted → no limit, as before.
   */
  cap?: number | undefined
  frame?: ((body: string | undefined) => string | undefined) | undefined
}): string | undefined {
  // Video gen is a bullet consumer (stamps character elements onto the video
  // ref) → exclude them here to avoid a prompt-tail dup.
  const hints: VideoPromptHint[] = [
    ...(args.motionHint ? [{ text: args.motionHint }] : []),
    ...collectCinematographyHintEntries(args.nodeId, args.buildCtx, { excludeCharacterElements: true, surface: "video" }),
  ]
  const identityClause = collectIdentityLockClause(args.nodeId, args.buildCtx)
  // B4b: apply any registered PromptPolicy at the single orchestrator video
  // funnel (i2v/t2v/generate-video/gvp all pass through here). An absent prompt stays
  // undefined — no policy on nothing. No policy registered = identity.
  const policed = (p: string | undefined): string | undefined =>
    p === undefined ? p : applyPromptPolicies({ prompt: p, negativePrompt: "", kind: "video" }).prompt
  // The wired picker hints and the identity clause join the prompt first; the
  // stored cinematic-direction / structured ids fold LAST — on the fully
  // graph-composed body, BEFORE the prompt policy. That is exactly where the
  // image side folds them (`assembleImageInput` runs on the graph-composed
  // `rawPrompt`, inside `withImagePromptPolicy`), and it is before
  // `resolveVideoPromptMentions` frames the body with identity directives — see
  // `assemble-video-input.ts`. One shared fold, the editor's too.
  const frame = args.frame
  return policed(foldVideoPrompt({
    prompt: args.rawPrompt,
    hints,
    ...(identityClause ? { identityClause } : {}),
    ...(args.direction !== undefined ? { direction: args.direction } : {}),
    ...(args.structured !== undefined ? { structured: args.structured } : {}),
    ...(args.subject !== undefined ? { subject: args.subject } : {}),
    ...(args.hasStartFrame !== undefined
      ? { subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: args.hasStartFrame }) }
      : {}),
    ...(args.cap !== undefined ? { cap: args.cap, frame: (b: string | undefined) => (frame ? frame(policed(b)) : policed(b)) } : {}),
  }))
}

/**
 * The prompt of a video case that folds only its wired hints and the identity
 * clause (video-to-video, speech-to-video, extend-video): `foldVideoPrompt`
 * with no catalog ids, so an over-limit prompt takes each wired motion picker's
 * bare term instead of being cut by the clamp. No prompt policy, as before.
 */
function foldWiredVideoPrompt(args: {
  rawPrompt: string | undefined
  nodeId: string
  buildCtx: PayloadBuildContext | undefined
  excludeCharacterElements: boolean
  /** The model's limit (`videoPromptCeiling`); undefined → no limit. */
  cap: number | undefined
  frame?: (body: string | undefined) => string | undefined
}): string | undefined {
  const identityClause = collectIdentityLockClause(args.nodeId, args.buildCtx)
  return foldVideoPrompt({
    prompt: args.rawPrompt,
    hints: collectCinematographyHintEntries(args.nodeId, args.buildCtx, {
      ...(args.excludeCharacterElements ? { excludeCharacterElements: true } : {}),
      surface: "video",
    }),
    ...(identityClause ? { identityClause } : {}),
    ...(args.cap !== undefined ? { cap: args.cap } : {}),
    ...(args.frame ? { frame: args.frame } : {}),
  })
}

/**
 * Rule 2 of the Scene3D layout-reference doctrine as a PAYLOAD field: the
 * `scene3d_unreferenced_figures` warning, spread into the worker payload so
 * node-executor's `input_data` stamp carries it to the job row — where the
 * owner reads it back on `GET /v1/jobs/:id` — in the `{ code, message }`
 * vocabulary `/v1/generate-video` already answers with. A warning, never a
 * refusal: the run goes out. Absent (not an empty array) when there is
 * nothing to say, so an unaffected payload is byte-identical.
 */
function scene3DWarningsField(args: {
  references: readonly Scene3DLayoutReference[]
  node: SimpleNode
  buildCtx: PayloadBuildContext | undefined
  data: Record<string, unknown>
  provider: string | undefined
}): { warnings?: readonly { code: string; message: string }[] } {
  if (args.references.length === 0) return {}
  const warning = scene3DUnreferencedFiguresWarning({
    references: args.references,
    node: args.node,
    graph: args.buildCtx,
    extraRefs: readExtraRefs(args.data),
    provider: args.provider,
  })
  return warning ? { warnings: [warning] } : {}
}

/**
 * The provider a node will ACTUALLY dispatch (and be billed for) — the single
 * place that decides "which model does this node dispatch". Only `text-to-speech`
 * diverges from `data.provider`: its case dispatches
 * `resolvedInputs.provider || data.provider || resolveOmittedTtsProvider(text)`, and
 * input-resolver auto-injects a wired Character/creature node's recommended TTS
 * provider into `resolvedInputs.provider` (a FieldMapping can inject it too), so
 * a denied model reaches dispatch through an UNSET `data.provider`. The surface
 * MODEL-deny backstop must consult this same value or that path bypasses it.
 *
 * A text-to-dialogue node dispatches and bills `dialogueProviderOf(data.provider)`
 * — an unset, unknown or non-string provider RUNS as v3 dialogue — so the deny
 * check reads that same resolved id: a node that merely omits `provider` (every
 * node saved before the field existed) cannot run a model the deployment denied.
 *
 * Every OTHER node type dispatches on `data.provider` alone — this deliberately
 * does NOT read `resolvedInputs.provider` for them, so a node that merely carries
 * an unrelated `resolvedInputs.provider` is never falsely denied. Uses `||` to
 * mirror the TTS case's precedence byte-for-byte (an empty-string provider must
 * fall through exactly as dispatch does). The omitted-provider fallback
 * (`resolveOmittedTtsProvider`) is intentionally NOT folded in — see the backstop's
 * `typeof` guard: a node that names no model is judged after the build instead,
 * on the model the build filled in, and only on a deployment that restricts
 * models (`buildPayload` → `refuseWithheldDefaultModel`).
 *
 * Exported so B3's egress-key derivation can consume the same helper later.
 */
export function effectiveDispatchProvider(
  nodeType: string,
  data: WorkflowNodeData | undefined,
  resolvedInputs: Pick<ResolvedInputs, "provider"> | undefined,
): string | undefined {
  const raw = data?.provider
  const dataProvider = typeof raw === "string" ? raw : undefined
  if (nodeType === "text-to-speech") {
    return resolvedInputs?.provider || dataProvider
  }
  if (nodeType === "text-to-dialogue") {
    // Seed Audio 1.5 is not a dialogue model: it is dispatched (and denied) as itself.
    return dataProvider === SEED_AUDIO_DIALOGUE_ID ? dataProvider : dialogueProviderOf(dataProvider)
  }
  // Video Depth runs (and bills) an unset or unknown provider as the default,
  // so the deny must judge that resolved id — never undefined.
  if (nodeType === "video-depth") {
    return resolveVideoDepthProvider(dataProvider)
  }
  return dataProvider
}

/** The clip key an Apply EDL iteration stamps: the clip its list row reads of
 *  the Edit Plan behind its `edl` input (through teleports and Camera Switch,
 *  picked by every wire's selector on the way — `renderPlanClipKey`, the rule
 *  the editor calls too), read as the run holds that plan: this run's clips,
 *  or its saved ones when the run passed it through (`listFor`). */
function applyEdlClipKey(node: SimpleNode, buildCtx: PayloadBuildContext | undefined): string | undefined {
  const nodes = buildCtx?.nodes
  const edges = buildCtx?.edges
  if (!nodes || !edges) return undefined
  return renderPlanClipKey(
    node.id,
    nodes,
    edges,
    (planNode) => listFor(planNode as SimpleNode, buildCtx?.nodeStates?.[planNode.id]),
    buildCtx?.listRow ?? applyEdlLoneRow(node, nodes, edges, buildCtx?.nodeStates ?? {}),
  )
}

/** The row a render run once reads behind a Camera Switch with one delivered
 *  row (`renderLoneRow`, the rule the editor calls too): its batch as the run
 *  holds it (`listFor`). */
function applyEdlLoneRow(
  node: SimpleNode,
  nodes: readonly SimpleNode[],
  edges: readonly SimpleEdge[],
  states: Readonly<Record<string, NodeExecutionState>>,
): number | undefined {
  return renderLoneRow(node.id, nodes, edges, (passNode) => listFor(passNode as SimpleNode, states[passNode.id]))
}

/** What EVERY row of a render's fan-out is stamped with before it runs,
 *  row-aligned with its batch (`renderSentRowStamps`, the rule the editor's
 *  list execution calls too): the quality the run renders at, and the clip
 *  each iteration's list row (`rows[k]`, never `k`) is sent for — the key
 *  `applyEdlClipKey` gives it, read from the plan as the run holds it when the
 *  fan-out begins (`renderPlanRowClipKeys`). Behind a Camera Switch that did
 *  not run in this run no row is keyed (the same-run rule: the render iterates
 *  the switch's SAVED batch, which an older review can have made). The
 *  orchestrator stamps it on every batch row, a failed one included, so a
 *  reader matches a row to its clip by key (decided 2026-10-06). `undefined`
 *  for a node that is not a render. */
export function applyEdlRowSentStamps(
  node: SimpleNode,
  nodes: readonly SimpleNode[],
  edges: readonly SimpleEdge[],
  nodeStates: Readonly<Record<string, NodeExecutionState>>,
  rows: ReadonlyArray<number | undefined>,
): RunResultRowStamp[] | undefined {
  if (!isRenderNodeType(node.type)) return undefined
  const keys = renderPlanRowClipKeys(
    node.id,
    nodes,
    edges,
    (planNode) => listFor(planNode as SimpleNode, nodeStates[planNode.id]),
    rows,
    ranNodeIds(nodeStates),
  )
  return renderSentRowStamps(renderRunQuality(node.data as Record<string, unknown> | undefined), keys)
}

/** The nodes executed in this run: their state is the run's own
 *  (`savedDataAllowed` is false) and completed. */
function ranNodeIds(states: Readonly<Record<string, NodeExecutionState>>): Set<string> {
  return new Set(
    Object.entries(states)
      .filter(([, state]) => !savedDataAllowed(state) && state.status === "completed")
      .map(([id]) => id),
  )
}

/**
 * The credit id a metered LLM node is charged under: `<feature>:<model>` —
 * the format of `llmChargeId` (`ee/billing/llm-metered.ts`, which core cannot
 * import; a test holds the two to one string), on the model the call runs on.
 * Metered nodes never reserve or price a tier row (A1); under the rollback
 * (`!llmMeteredPricing()`) the tier id is returned exactly as before.
 */
function llmNodeCreditId(feature: string, modelId: string, tierId: () => string): string {
  return llmMeteredPricing() ? `${feature}:${modelId}` : tierId()
}


/** The plan basis an Apply EDL iteration stamps (`renderPlanBasis`, the rule
 *  the editor calls too): the plan value its row reads, as the run holds the
 *  plan — this run's output, or its seeded saved one (the review applied) —
 *  and only when every Camera Switch between them ran in this run. A node ran
 *  in this run when its state is this run's own (`savedDataAllowed` is false)
 *  and completed. */
function applyEdlPlanBasis(node: SimpleNode, buildCtx: PayloadBuildContext | undefined): string | undefined {
  const nodes = buildCtx?.nodes
  const edges = buildCtx?.edges
  if (!nodes || !edges) return undefined
  const states = buildCtx?.nodeStates ?? {}
  const ranIds = ranNodeIds(states)
  return renderPlanBasis(
    node.id,
    nodes,
    edges,
    (planNode) => listFor(planNode as SimpleNode, states[planNode.id]) ?? states[planNode.id]?.output?.json,
    buildCtx?.listRow ?? applyEdlLoneRow(node, nodes, edges, states),
    ranIds,
  )
}

/**
 * The audio track a Video URL node wired into this node fetched under its own
 * content rights confirmation (`downloadedAudioUrl`, written by the run's
 * pre-fetch, `video-link-fetch.ts`): the sound Transcribe and Suno Cover take
 * from it (`VIDEO_LINK_AUDIO_CONSUMER_TYPES`), so its page link is never fetched
 * again without one. The editor reads it the same way (`sound-page-links.ts`).
 * Undefined outside a run's graph, or when no such node holds a track.
 */
function videoLinkTrackInto(nodeId: string, buildCtx: PayloadBuildContext | undefined): string | undefined {
  if (!buildCtx?.edges || !buildCtx.nodes || !buildCtx.nodeStates) return undefined
  for (const edge of buildCtx.edges) {
    if (edge.target !== nodeId) continue
    const source = buildCtx.nodes.find((n) => n.id === edge.source)
    if (!source || source.type !== "youtube-video") continue
    const track = (source.data.downloadedAudioUrl as string | undefined)?.trim()
    if (track) return track
  }
  return undefined
}

/** The voice lock's dispatch backstop: throws the coded refusal the route answers with. */
function refuseVoicesTheLockRefuses(voices: readonly string[], buildCtx: PayloadBuildContext | undefined, message: string): void {
  if (judgeResolvedVoices(voices, buildCtx?.voiceGenders).allowed) return
  throw voiceLockRefusal(message)
}

/** The same backstop for speech whose voices no node names (a dub): refused under any lock. */
function refuseUnnamedVoicesTheLockRefuses(message: string): void {
  if (judgeUnnamedVoices().allowed) return
  throw voiceLockRefusal(message)
}

/**
 * The backstop for a plugin-served speech node (`PLUGIN_SPEECH_NODE_TYPES`):
 * under a lock, the voices its plugin's reader read ahead of the build
 * (`buildCtx.pluginNodeVoices`) are judged as resolved (`voiceGenders`), and a
 * node whose voices nobody read is refused. With no lock: nothing to judge.
 */
function refusePluginNodeVoicesTheLockRefuses(buildCtx: PayloadBuildContext | undefined): void {
  if (!voiceLockActive()) return
  const voices = buildCtx?.pluginNodeVoices
  if (!voices) throw voiceLockRefusal(PLUGIN_NODE_VOICES_UNREAD_MESSAGE)
  refuseVoicesTheLockRefuses(voicesToJudge(voices), buildCtx, VOICE_NOT_AVAILABLE_MESSAGE)
}

/** The lock's refusal in model-deny's coded shape. */
function voiceLockRefusal(message: string): Error & { code?: string } {
  const err = new Error(message) as Error & { code?: string }
  err.code = VOICE_NOT_AVAILABLE_CODE
  return err
}

/**
 * The job a workflow node runs. The build is `buildPayloadOf`; what it returns
 * is judged once more on a deployment that restricts models: a node that names
 * no model runs the one its build filled in (its type's default, by aspect
 * ratio, by text length, by feature — `jobRunModelOfBuild` reads it off the
 * built job), and a model the deployment withholds is refused the way a named
 * one is refused at the top of the build (`model_not_available`), before the
 * executor reserves anything. Without a restriction only the house rule is
 * judged (`refuseUnservedHouseDefaultModel`): a house model this install does
 * not serve, and nothing else. An LLM model nothing serves any more is judged
 * on every install (`refuseNoLongerServedModel`).
 */
export function buildPayload(
  rawNode: SimpleNode,
  jobId: string,
  resolvedInputs: ResolvedInputs,
  usageLogId?: string,
  buildCtx?: PayloadBuildContext,
): PayloadResult {
  const restricted = modelRestrictionConfigured()
  // The provider the node was handed, read before the build (which may rewrite `resolvedInputs`).
  const handed = { provider: resolvedInputs.provider }
  const built = buildPayloadOf(rawNode, jobId, resolvedInputs, usageLogId, buildCtx)
  refuseNoLongerServedModel(rawNode, handed, built)
  if (restricted) refuseWithheldDefaultModel(rawNode, handed, buildCtx, built)
  else refuseUnservedHouseDefaultModel(rawNode, handed, buildCtx, built)
  return built
}

/**
 * An LLM model nothing serves any more (`noLongerServed`) is refused on every
 * install, restricted or not, with its own sentence (`model_not_available`),
 * before the executor reserves anything. Judged: the model the built job runs
 * (`jobRunModelOfBuild`) and every model id the payload hands the worker,
 * whatever its field (`llmModel`, which Content Recipe and Content Ideas run
 * on; Generate Video Pro's `plannerModel`; a judge one level down) — what the
 * job carries is what it runs. Asked only when the node's data, its handed
 * provider or the payload names one (`noLongerServedModelsOf`; no default
 * model is one).
 */
function refuseNoLongerServedModel(
  rawNode: SimpleNode,
  handed: Pick<ResolvedInputs, "provider">,
  built: PayloadResult,
): void {
  // Each is read on its own, so the payload is read as deep as the ids below read it.
  const named = [rawNode.data, handed.provider, built.payload].flatMap((part) => stringsNamedIn(part))
  const retired = noLongerServedModelsOf(named, () => [
    jobRunModelOfBuild(built.jobName, built.payload, built.modelIdentifier),
    ...stringsNamedIn(built.payload),
  ])
  if (retired.length > 0) throw modelNotAvailableError(retired)
}

/**
 * Without a model restriction, the house rule alone (`unservedHouseModelsOf`):
 * a node that runs a house model this install does not serve without naming
 * it in its provider is refused like a named one; every other model it runs is
 * not judged, exactly as on an install with no house model. Asked only where
 * one is possible: the catalog has one not known to be served, and the node's
 * data or handed provider names one (`namesHouseModel`; no default model is a
 * house model). In the orchestrator the served ids may not be known yet:
 * `houseModelServed` then throws its hand-back, which reaches the executor as
 * it does from the build's own named-model judge.
 */
function refuseUnservedHouseDefaultModel(
  rawNode: SimpleNode,
  handed: Pick<ResolvedInputs, "provider">,
  buildCtx: PayloadBuildContext | undefined,
  built: PayloadResult,
): void {
  // Read first, and never an ask: an install known to serve every house model judges nothing.
  if (servesEveryHouseModel() || !namesHouseModel([rawNode.data, handed.provider])) return
  const unserved = unservedHouseModelsOf(() => {
    const node = nodeAsBuilt(rawNode, buildCtx?.edges ?? [])
    const named = effectiveDispatchProvider(node.type, node.data, handed)
    // Judged at the top of the build: a provider that IS the model it runs.
    if (named && providerIsItsModel([node.type], named, node.data ?? {})) return []
    const runsOn = jobRunModelOfBuild(built.jobName, built.payload, built.modelIdentifier)
    return runsOn ? [runsOn] : []
  })
  if (unserved && unserved.length > 0) throw modelNotAvailableError(unserved)
}

/**
 * A node that names a model was judged on it at the top of the build
 * (`effectiveDispatchProvider`); one that names none — or names an engine
 * rather than a model (lib/provider-model.ts) — runs the model its build filled
 * in, judged here. The node is read as the build read it (`nodeAsBuilt`).
 */
function refuseWithheldDefaultModel(
  rawNode: SimpleNode,
  handed: Pick<ResolvedInputs, "provider">,
  buildCtx: PayloadBuildContext | undefined,
  built: PayloadResult,
): void {
  const node = nodeAsBuilt(rawNode, buildCtx?.edges ?? [])
  const named = effectiveDispatchProvider(node.type, node.data, handed)
  const runsOn = jobRunModelOfBuild(built.jobName, built.payload, built.modelIdentifier)
  // Judged at the top of the build: a provider that IS the model it runs. An
  // engine name (lib/provider-model.ts) is not, and its model is judged here;
  // so is a model the build switched to (a trained character's model).
  if (named && providerIsItsModel([node.type], named, node.data ?? {}) && (runsOn === undefined || runsOn === named)) return
  if (runsOn && isModelDenied(runsOn)) throw modelNotAvailableError([runsOn])
}

function buildPayloadOf(
  rawNode: SimpleNode,
  jobId: string,
  resolvedInputs: ResolvedInputs,
  usageLogId?: string,
  buildCtx?: PayloadBuildContext,
): PayloadResult {
  assertCanvasExecutionAllowed([rawNode])
  // Per-wire settings saved for a Teleport Receive (track settings, reference
  // and clip order, …) in the run's terms: the graph is read with the pair
  // bypassed (@nodaro/render-rules teleport-bypass.ts).
  // A retired video model (stored, mapped or sent by an app input) is built,
  // priced and run as the model it became.
  const node = nodeAsBuilt(rawNode, buildCtx?.edges ?? [])
  const data = node.data
  const type = node.type

  // Deployment surface deny (B1): a workflow row / import / template can reach
  // buildPayload with a denied node WITHOUT passing a write guard (write guards
  // reject new saves; discovery hides it). Reject at run time with the friendly,
  // coded error so ANY denied type fails honestly — not just the fall-through
  // cases the switch default catches. Asked as the run's own user: an admin
  // keeps a node the admin switch hides, a user running that admin's app or
  // template does not.
  if (isNodeDenied(type, buildCtx?.viewer ?? USER_VIEWER)) {
    throw nodeNotAvailableError([type])
  }
  // A capability a speech node hosts that another node governs: a one-off voice clone follows the Voice Clone
  // node (decided 2026-11-13). The route's guard asks the same registry (`availabilityChecksFor`); this run
  // goes to the queue without it, so it is asked here, before any recording is read or anything reserved.
  if (type === "text-to-speech" || type === "text-to-dialogue") {
    const hosted = availabilityChecksFor(type, data).find((c) => c.governedBy !== type && isNodeDenied(c.governedBy, buildCtx?.viewer ?? USER_VIEWER))
    if (hosted) throw nodeNotAvailableError([hosted.label])
  }

  // Deployment surface MODEL deny (B1): node deny has a run-time backstop above,
  // but model deny was discovery-only — a denied model still runs + bills when its
  // `provider` arrives via an imported/templated workflow row or a FieldMapping-
  // injected value (never passing a write guard). Check the EFFECTIVE dispatched
  // provider (not just `data.provider`) so the text-to-speech case — which
  // dispatches an auto-wired `resolvedInputs.provider` ahead of `data.provider` —
  // can't slip a denied model through an unset `data.provider`. Throw here too,
  // mirroring the node-deny shape exactly, so a denied model fails honestly at run.
  // Only a provider that IS the model the node runs: an engine name that
  // shares an id with another model (Generate Music's `minimax`, Motion
  // Transfer's `kling`) is no model of this node, and the model it runs is
  // judged after the build (`refuseWithheldDefaultModel`).
  const dispatchProvider = effectiveDispatchProvider(type, data, resolvedInputs)
  if (typeof dispatchProvider === "string" && providerIsItsModel([type], dispatchProvider, data ?? {}) && isModelDenied(dispatchProvider)) {
    throw modelNotAvailableError([dispatchProvider])
  }

  // Build label→output map for resolving {Node Label} refs in text fields
  const refMap = buildNodeRefMap(node.id, buildCtx)
  // Pre-resolve refs in the upstream prompt so all downstream code sees clean text
  if (resolvedInputs.prompt && refMap.size > 0) {
    resolvedInputs.prompt = resolveRefs(resolvedInputs.prompt, refMap)
  }

  // Typed-primary prompt resolution for single-prompt nodes (precedence:
  // override > typed candidate fields > wired). Shared with the frontend
  // executor via @nodaro/shared so field-selection + precedence are
  // structurally identical. Each single-prompt case below calls promptFor(type).
  const nodeLabel = (data.label as string | undefined) || type
  const promptFor = (nodeType: string, appendWired?: boolean) => {
    // §4.6: settle the node's OWN typed fields (and its promptPrefix /
    // promptSuffix) BEFORE composing. The wired / override values below are
    // DATA and flow through untouched — see settleAuthoredPromptFields.
    return computeNodePrompt(
      nodeType,
      settleAuthoredPromptFields(nodeType, data, refMap, buildCtx, nodeLabel),
      {
        wired: resolvedInputs.prompt,
        override: resolvedInputs.overridePrompt,
        refMap,
        appendWired,
      },
    )
  }

  // Required media inputs (B3): refuse an empty upstream HERE, before the
  // credit reservation, instead of letting `undefined` reach ffmpeg / the
  // provider. Mirrors the frontend single-node engine's per-node refusals.
  assertRequiredMediaInputs(type, resolvedInputs, data)

  // B4c, a node a plugin serves that speaks in named voices (Voice Changer
  // Pro): its job runs on the plugin's handler, past the plugin's own route and
  // its voice check, so the voices the caller read with the plugin's declared
  // reader are judged here, before any node's own build, like a core speech
  // node's. Under a lock, none read = refused. Inert with no lock.
  if (PLUGIN_SPEECH_NODE_TYPES.has(type)) refusePluginNodeVoicesTheLockRefuses(buildCtx)

  // A node unit builds its own payload (backend/src/nodes/<type>/payload.ts) — never a legacy type below.
  const unitPayload = UNIT_PAYLOADS[type]
  if (unitPayload) return unitPayload({ node, data, resolvedInputs, jobId, usageLogId, ffmpegResult })

  // §4.6 DELIBERATELY STOPS HERE for `resolvedInputs.prompt`. It arrived as
  // DATA — the wired output of an upstream node — so a `{` in it is a character
  // that node emitted, not a reference anyone typed. Running the refusal over it
  // blocked the everyday "Generate Text emits JSON -> LLM Chat reformats it"
  // flow with an escape (`{name || fallback}`) nobody could reach. Only the
  // node's OWN typed fields are settled, inside `promptFor` above — which stays
  // AFTER the media guard: a run that is both missing a required input and
  // carrying a dangling typed reference reports the missing media first (the
  // input the user must supply), and both fire before any reservation.

  if (type === "suno-replace-section" && data.model != null && data.model !== "V6" && data.model !== "V6_1") {
    throw new Error("Replace Section requires V6 or V6.1.")
  }
  if (type !== "suno-generate" && sunoMaxCreditId(type, data.maxMode) !== type) {
    const problem = sunoMaxProblem({ model: data.model, maxMode: true })
    if (problem) throw new Error(problem)
  }

  switch (type) {
    // --- Image generation ---
    case "generate-image": {
      const provider = generateImageNodeProvider(data)
      const settings = buildCtx?.settings

      // Build a map of all available reference images by ID
      const refUrlMap = new Map<string, string>()

      // Manual uploads (`{ id, url }` entries), else the legacy single
      // referenceImageUrl: one reader with the editor and every estimate.
      // (An entry in another shape keeps what it always made: no id, no url.)
      for (const img of manualReferenceImages(data)) refUrlMap.set(img.id as string, img.url as string)
      // Wired upstream images — use source node IDs as keys (matching frontend)
      const chainRefs = resolvedInputs.referenceImageUrls
        ?? (resolvedInputs.imageUrl ? [resolvedInputs.imageUrl] : undefined)
      // Is the `wiredSourceIds` ↔ `chainRefs` zip below actually 1:1? See the
      // long note at its assignment — it gates the NAME lookup only, never the
      // keys themselves.
      let wiredZipIsOneToOne = true
      if (chainRefs) {
        const imageSourceTypes = new Set(["upload-image", "generate-image", "edit-image", "image-to-image", "modify-image", "upscale-image", "remove-background", "extract-frame"])
        const wiredSourceIds = (buildCtx?.edges ?? [])
          .filter((e) => e.target === node.id)
          .map((e) => (buildCtx?.nodes ?? []).find((n) => n.id === e.source))
          .filter((n): n is SimpleNode => !!n && imageSourceTypes.has(n.type))
          .map((n) => n.id)
        // The zip is POSITIONAL and only correct when every URL in `chainRefs`
        // came from a DISTINCT `imageSourceTypes` upstream, in edge order. Two
        // shapes break it, both real: an upstream that contributes MORE than one
        // URL (`reference-sheet` spreads its whole `panels` set, `generate-script`
        // its whole `images` set — see input-resolver), and an upstream whose
        // type is not in the set at all (both of those, again) — either shifts
        // every later position.
        //
        // Mis-keying used to be inert: the id only fed `referenceImageOrder`
        // matching. P3 made the id carry the source node's LABEL, and the label
        // is exactly what `@<name-slug>:<index>` binds to — so a shifted zip
        // would silently bind a mention to the WRONG image, with no error.
        //
        // Guard, not repair: the keys stay byte-identical (repairing them would
        // move `referenceImageOrder` matching under every existing graph), and
        // a non-1:1 zip simply forfeits the NAME lookup below. The mention then
        // finds nothing to bind and stays literal text — pre-P3 behavior, and
        // the safe direction to fail in.
        //
        // Known bound of the heuristic: a URL-contributing NON-image upstream
        // paired with an image-type upstream that contributes ZERO URLs gives
        // equal lengths while still being misaligned. Constructible, not
        // reachable through the two confirmed multi-URL sources above.
        wiredZipIsOneToOne = wiredSourceIds.length === chainRefs.length
        for (let i = 0; i < chainRefs.length; i++) {
          const key = wiredSourceIds[i] ?? `wired_${i}`
          refUrlMap.set(key, chainRefs[i])
        }
      }
      const extractedRefs = data.extractedReferenceUrls as string[] | undefined
      if (extractedRefs) {
        for (let i = 0; i < extractedRefs.length; i++) {
          refUrlMap.set(`extracted_${i}`, extractedRefs[i])
        }
      }
      // Character reference images
      const charIds = (data.characterDefinitionIds as string[]) ?? []
      const charDefs = (settings?.characterDefinitions ?? []).filter(
        (c) => charIds.includes(c.id),
      )
      for (const c of charDefs) {
        if (c.type === "reference" && c.referenceImageUrl) {
          refUrlMap.set(`char_${c.id}`, c.referenceImageUrl)
        }
      }

      // Apply ordering: use referenceImageOrder if set, otherwise default map order
      const orderIds = (data.referenceImageOrder as string[]) ?? []
      const directRefs: string[] = []
      const seen = new Set<string>()
      for (const id of orderIds) {
        const url = refUrlMap.get(id)
        if (url) {
          directRefs.push(url)
          seen.add(id)
        }
      }
      for (const [id, url] of refUrlMap) {
        if (!seen.has(id)) directRefs.push(url)
      }

      // Ancestor refs fallback
      const ancestorRefs = directRefs.length === 0 && buildCtx?.nodes && buildCtx?.edges && buildCtx?.nodeStates
        ? collectAncestorRefs(node.id, buildCtx.nodes, buildCtx.edges, buildCtx.nodeStates)
        : []

      let rawPrompt = promptFor("generate-image", true)
      {
        // Bullet consumer (stamps character elements onto the ref) → exclude here.
        const cinematographyHints = collectCinematographyHints(node.id, buildCtx, { excludeTypes: STILL_IMAGE_EXCLUDE_TYPES, excludeCharacterElements: true })
        if (cinematographyHints.length > 0) {
          rawPrompt = appendPromptHints(rawPrompt, cinematographyHints)
        }
      }
      {
        const identityClause = collectIdentityLockClause(node.id, buildCtx)
        if (identityClause) rawPrompt = rawPrompt ? `${rawPrompt} ${identityClause}` : identityClause
      }
      // A mention saved before unnamed characters were numbered reads as the
      // one unnamed character wired here (the editor's rule too).
      rawPrompt = aliasRetiredMentionsOf(rawPrompt, node.id, buildCtx)

      // Wired-character @-mention expansion: when an upstream Character node
      // is wired, ALWAYS route through `connectedReferences` so buildImagePrompt's
      // Phase 0 applies the per-character contract uniformly:
      //   - mentioned (`@kira:N:smile`) → variant URL only, no canonical.
      //   - unmentioned wired character → canonical URL via the default
      //     fallback (matches pre-mention behavior of "wire = use it").
      // This is the path the frontend takes too — keeping them aligned is the
      // entire point of running the workflow through the orchestrator producing
      // identical output to a frontend single-node run.
      // We ALSO route through `connectedReferences` when user-attached extras
      // exist (even without a wired character) — extras need the dedicated
      // directive emission in `buildExtraRefDirectives`.
      const wiredCharRefs = expandWiredCharacterRefs(node.id, buildCtx)
      // Phase 2 #1: location canonical-description injection. Prepend wired
      // Location refs so the directive builder emits "Image N (location —
      // <canonical>)" bullets. URL-dedupe in the connected-refs builder
      // keeps a Location's main image URL from appearing twice if it also
      // arrived via the chainRefs path.
      const wiredLocRefs = expandWiredLocationRefs(node.id, buildCtx)
      const wiredObjCreatureRefs = expandWiredObjectCreatureRefs(node.id, buildCtx)
      const extraRefEntries = expandExtraRefsToConnectedReferences(
        readExtraRefs(data),
        buildExtraRefCharacterContextLookup(node.id, buildCtx),
      )
      const hasWiredCharacter = wiredCharRefs.length > 0
      // Built UNCONDITIONALLY (in-memory, cheap) so the image-mention gate
      // below derives its slugs from the SAME reference list the assembler
      // would see — the two can never disagree about whether a prompt carries
      // a resolvable mention.
      const generateConnectedRefs = [
        ...buildConnectedRefsForGenerate(
          wiredCharRefs,
          refUrlMap,
          orderIds,
          wiredLocRefs,
          wiredObjCreatureRefs,
          // Names ONLY when the `wiredSourceIds` ↔ `chainRefs` zip is 1:1 —
          // otherwise a node id in `refUrlMap` points at another node's URL and
          // the label would bind a mention to the wrong image (see the guard's
          // note at the zip). Empty map ⇒ every entry keeps its id as its name,
          // byte-identically to before P3, and the mention stays literal.
          wiredZipIsOneToOne ? buildRefNameLookup(buildCtx) : new Map(),
        ),
        ...extraRefEntries,
      ]
      // P3 — FE/BE parity. An images-only graph (no wired character, no extras)
      // used to take the FLAT branch below, so `connectedReferences` never
      // reached `buildImagePrompt` and a named-image mention that resolves on a
      // frontend single-node Run shipped as LITERAL TEXT through the
      // orchestrator's identical DAG run. Route through the structured branch
      // when — and ONLY when — the prompt carries a resolvable image mention,
      // so every mention-free graph keeps its exact branch and byte output.
      // Hybrid-gated on the same signal as the route and the Phase-0 arm, so
      // this is always false under NODE_ENV=test / IMAGE_REFERENCE_FORMAT=legacy.
      //
      // `rawPrompt` is the right input: it is graph-composed above (hints +
      // identity clause folded in) and is exactly what is passed as
      // `userPrompt` to `assembleImageInput` below.
      const hasImageMention =
        backendHybridRoles()
        && findImageMentionTokens(rawPrompt, knownImageSlugsFromRefs(generateConnectedRefs)).length > 0
      // Same parity argument for wired-creature / wired-object mentions. A graph
      // whose only refs are entities (no wired character, no extras) takes the
      // FLAT branch, so an `@creature` mention that resolves on a frontend
      // single-node Run would ship as LITERAL TEXT through the orchestrator's
      // identical DAG run. Derived by the SAME `knownEntitySlugsFromRefs` the
      // Phase-0 arm uses, over the SAME `generateConnectedRefs`, so the two can
      // never disagree about whether the prompt carries a resolvable mention.
      const hasEntityMention =
        backendHybridRoles()
        && findEntityMentionTokens(rawPrompt, knownEntitySlugsFromRefs(generateConnectedRefs)).length > 0
      const useConnectedRefs =
        hasWiredCharacter || extraRefEntries.length > 0 || hasImageMention || hasEntityMention

      // ─── Character LoRA routing decision (see design §6.3) ─────────────
      // EXACTLY ONE distinct character mentioned AND that character has a
      // succeeded LoRA → swap to replicate/flux-lora-character, skip ref
      // injection, strip mention tokens, prepend trigger word.
      // Gated by CHARACTER_LORA_ROUTING_ENABLED (default true) — operators
      // can flip the env to "false" to disable the swap org-wide without
      // a deploy if inference quality regresses.
      // A deployment that withholds the trained model does not switch to it:
      // the node runs the model it names, with the character's pictures
      // (decided 2026-11-12, lib/trained-character-model.ts).
      const lora = config.CHARACTER_LORA_ROUTING_ENABLED && !trainedCharacterModelWithheld()
        ? selectLoraRoutingForMentions(wiredCharRefs)
        : null
      const effectiveProvider = lora ? "replicate" : provider
      const loraExtras = lora
        ? {
            lora_version: lora.loraVersion,
            lora_trigger: lora.triggerWord,
          }
        : undefined

      // Use shared prompt builder (single source of truth with frontend)
      const styleBypass = hasConnectedStyleNode(node.id, buildCtx)
      const generateRefOrder = readStringArray(data.referenceOrder)
      const generateSuppressed = readStringArray(data.suppressedCanonicalCharacterIds)
      const generateSuppressedLoc = readStringArray(data.suppressedCanonicalLocationIds)
      // Node-data cinematic direction / structured fields (spec D3): the node
      // carries picker IDS, not baked hint text — the fold happens once, inside
      // `assembleImageInput`. Narrow-read: `data` is untrusted persisted JSON.
      // NOT gated by `injectLook` — that switch documents WIRED HANDLES
      // (`collectCinematographyHints` above); stored direction is node-local
      // look data, like `data.style`, and folds regardless.
      const generateDirection = readDirectionFields(data.direction)
      const generateSubject = readSubjectFields(data.subject)
      const generateStructured = readStructuredFields(data.structured)
      // The caller's own palette / moodboard named in that direction, resolved
      // by the node executor (`userDirectionForNode` — the route's resolver):
      // their clauses fold in their direction rows, the moodboard's images
      // fill only the reference seats the node's own references leave free.
      const generateUserDirection = buildCtx?.userDirection
      // A base image FLUX 3 Klein counts against its limit takes a seat the
      // moodboard would otherwise fill (`baseImageReservedSeats`, as on the
      // route). A workflow run: every other model keeps its fill, and its trim.
      const generateReservedSeats = baseImageReservedSeats(effectiveProvider, resolvedInputs.baseImageUrl || data.baseImageUrl, "workflow")
      const userDirectionLevers = generateUserDirection
        ? {
            directionRefs: generateUserDirection.refs,
            styleReferences: generateUserDirection.styleReferences,
            ...(generateReservedSeats > 0 ? { reservedImageSeats: generateReservedSeats } : {}),
          }
        : {}
      // Shared node-input assembly (WI-1a) — single source of truth with the
      // frontend execute-node + Studio. `rawPrompt` is already graph-composed
      // (cinematography hints + identity clause folded above), passed as
      // `userPrompt` plus the node's STORED `direction`/`subject`/`structured` ids
      // (absent on every node authored before the canvas honored them, in which
      // case the composer is a no-op and the result is byte-identical to the
      // previous inline `buildImagePrompt` calls). No `throwOnEmpty` — the
      // orchestrator never rejected an empty prompt here.
      const rawImageResult = useConnectedRefs
        ? assembleImageInput({
            userPrompt: rawPrompt,
            provider: effectiveProvider,
            style: styleBypass ? undefined : (typeof data.style === "string" ? data.style : undefined),
            // Negative: typed ({label} resolved) + wired connected-negative both
            // emitted; input-resolver dropped referenced / Inject-Negative-off.
            negativePrompt: composeNegative(resolveRefs(typeof data.negativePrompt === "string" ? data.negativePrompt : undefined, refMap), resolvedInputs.negativePrompt) || undefined,
            characterDefs: charDefs as CharacterDef[],
            userTemplates: settings?.userPromptTemplates,
            flowTemplates: settings?.flowPromptTemplates,
            // BE gate: workflow-run image assembly honors hybrid roles on the
            // SAME env signal as the route (`generate-image.ts`) + video path
            // (`backendHybridRoles()` in reference-format.ts). False under
            // NODE_ENV=test/production → legacy block (dark in prod). Placed
            // before any explicit `referenceFormat` so it never overrides one.
            ...(backendHybridRoles() ? { referenceFormat: "hybrid" as const } : {}),
            connectedReferences: generateConnectedRefs,
            ancestorRefs,
            referenceOrder: generateRefOrder,
            suppressedCanonicalCharacterIds: generateSuppressed,
            suppressedCanonicalLocationIds: generateSuppressedLoc,
            ...(generateDirection !== undefined ? { direction: generateDirection } : {}),
            ...(generateSubject !== undefined ? { subject: generateSubject } : {}),
            ...(generateStructured !== undefined ? { structured: generateStructured } : {}),
            ...userDirectionLevers,
            // LoRA path: skip mention machinery (trigger word + LoRA carry identity).
            skipCharacterMentions: lora !== null,
          })
        : assembleImageInput({
            userPrompt: rawPrompt,
            provider: effectiveProvider,
            style: styleBypass ? undefined : (typeof data.style === "string" ? data.style : undefined),
            // Negative: typed ({label} resolved) + wired connected-negative both
            // emitted; input-resolver dropped referenced / Inject-Negative-off.
            negativePrompt: composeNegative(resolveRefs(typeof data.negativePrompt === "string" ? data.negativePrompt : undefined, refMap), resolvedInputs.negativePrompt) || undefined,
            characterDefs: charDefs as CharacterDef[],
            userTemplates: settings?.userPromptTemplates,
            flowTemplates: settings?.flowPromptTemplates,
            // BE gate: same env signal as the connected-refs branch above.
            ...(backendHybridRoles() ? { referenceFormat: "hybrid" as const } : {}),
            extraReferenceImageUrls: directRefs,
            ancestorRefs,
            referenceOrder: generateRefOrder,
            suppressedCanonicalCharacterIds: generateSuppressed,
            suppressedCanonicalLocationIds: generateSuppressedLoc,
            ...(generateDirection !== undefined ? { direction: generateDirection } : {}),
            ...(generateSubject !== undefined ? { subject: generateSubject } : {}),
            ...(generateStructured !== undefined ? { structured: generateStructured } : {}),
            ...userDirectionLevers,
          })
      const result = withImagePromptPolicy(rawImageResult)
      // A moodboard whose images did not all fit says so on the job (this
      // payload is its `input_data`) — the same warning the route answers with.
      // The trained-character model sends no reference at all.
      const userDirectionWarnings = moodboardWarnings(
        generateUserDirection,
        lora ? 0 : rawImageResult.styleReferencesSent,
        lora ? FLUX_LORA_CHARACTER_MODEL_ID : provider,
      )

      // The model this job runs, its catalog-snapped levers and the credit id
      // that prices them, from ONE call: the one /v1/generate-image makes, so a
      // workflow run sends what a single-node run sends. With references
      // attached it swaps a text-to-image model to its image-to-image sibling
      // (the text-to-image endpoints take no image input) and snaps the levers
      // against that sibling's own lists. It runs after assembly because the
      // swap and the per-reference Flux 2 price (no metered true-up) key off the
      // ASSEMBLED references actually sent. It is also the last-mile guard on
      // the levers: the config panel snaps them only while it is mounted, and
      // `aspectRatio` / `provider` are both MappableFields a FieldMapping can
      // inject at run time. A LoRA run sends no reference, so it never swaps.
      // The photo's size (`buildCtx.sourceImage` — the first image this build
      // sends, `imageJobPhotoUrl`, read by `buildPayloadWithSourceSize`) resolves
      // "auto" on a model without a native auto, as the route does; with no
      // photo, "auto" snaps exactly as it always has.
      // Every image this job sends: its references and, on a model whose price
      // reads them, a base image too (`pricedSentImages`, the route's count).
      const generateSentImages = pricedSentImages(
        provider,
        result.referenceImageUrls ?? [],
        resolvedInputs.baseImageUrl || data.baseImageUrl,
      )
      // Kling Image 4.0: a wired character sending 2 to 4 of those images is
      // ONE named subject, priced as one input item, as on the route.
      const generateSubjects = lora || !useConnectedRefs
        ? []
        : klingImage4Subjects(provider, generateConnectedRefs as SubjectSourceRef[] | undefined, result.referenceImageUrls ?? [])
      const imageParams = resolveNormalizedImageGen({
        provider,
        // Unset = Auto, as the dropdown shows it (`nodeAspectRatio`).
        aspectRatio: nodeAspectRatio(type, data.aspectRatio),
        resolution: data.resolution,
        quality: data.quality,
        renderingSpeed: data.renderingSpeed,
        background: data.background,
        // The file written, and a GIF's or an SVG's own levers (a GIF and an SVG price differently).
        ...imageFormatInputOf(data),
        // On a model whose price reads the images the base of an edit is one more image sent.
        refCount: klingImage4PricedItems(generateSentImages, generateSubjects),
        swapToI2i: !lora,
        sourceImage: buildCtx?.sourceImage,
        // A set's images, on a model that makes sets; an inpaint returns one
        // picture, so the snap drops the set and says so (a trained character
        // run makes one image and is sent none).
        imageSetCount: lora ? undefined : data.imageSetCount,
        imageSetMasked: Boolean(resolvedInputs.maskUrl || data.maskUrl),
      })
      if (imageParams.adjustments.length > 0) {
        console.warn(
          `[payload-builder] ${node.id} (${imageParams.modelId}): ` +
          imageParams.adjustments.map((a) => `${a.field} "${a.from}" → ${a.to ?? "removed"}`).join("; "),
        )
      }
      const routedModel = imageParams.modelId === provider ? undefined : imageParams.modelId
      // A GIF or an SVG takes no mask: refused here, before anything is reserved, as the route refuses it.
      const generateMaskConflict = maskFormatConflict({
        outputFormat: imageParams.outputFormat,
        maskUrl: resolvedInputs.maskUrl || data.maskUrl,
      })
      if (generateMaskConflict) throw new Error(generateMaskConflict)
      // A prompt shorter than the model takes: refused before any job row, as on the route.
      const generateTooShort = lora ? null : imagePromptTooShort(imageParams.modelId, result.prompt)
      if (generateTooShort) throw new Error(generateTooShort.message)
      // More images than FLUX 3 Klein takes: refused before any job row, as on
      // the route. A workflow run: every other model sends its first images up
      // to its limit (decided 2026-11-14), so a saved graph keeps running.
      const generateTooMany = lora ? null : imageInputLimitProblem(provider, klingImage4PricedItems(generateSentImages, generateSubjects), "workflow")
      if (generateTooMany) throw new Error(generateTooMany.message)
      // A wired video reference the run cannot use (decided 2026-12-23): refused
      // before any job row, as on the route — on a node set to several models,
      // when any one of them takes none. Generate Image sends no mask of the
      // model's own (its inpaint is a composite), so a mask does not bar it.
      const generateVideoRefs = wiredImageVideoReferences({
        models: [...(getEffectiveProviders(data) ?? []), lora ? FLUX_LORA_CHARACTER_MODEL_ID : imageParams.modelId],
        videoUrls: resolvedInputs.referenceVideoUrls,
      })

      return {
        jobName: "generate-image",
        queueName: "video-generation",
        modelIdentifier: lora ? FLUX_LORA_CHARACTER_MODEL_ID : imageParams.identifier,
        payload: {
          jobId,
          prompt: result.prompt,
          // LoRA path emits zero refs — the trained LoRA + trigger word carry identity.
          referenceImageUrls: lora ? [] : result.referenceImageUrls,
          provider: effectiveProvider,
          // The model the worker routes when it is not `provider`: the synthetic
          // LoRA model, or the image-to-image sibling a reference swapped to (the
          // model the single-node route sends). It rides `model`, not `provider`,
          // because node-executor records this payload as the job's `input_data`,
          // whose `provider` stays the model the user picked: "re-apply settings"
          // writes it back onto the node, and no sibling is a valid Generate
          // Image provider. Never `data.model` — that is a frontend DISPLAY name
          // (e.g. "gemini-2.5-flash-image" for "nano-banana"), not a router id.
          model: lora ? FLUX_LORA_CHARACTER_MODEL_ID : routedModel,
          // The trained LoRA model takes no "auto" (a native-auto model's value
          // survives the snap above) — `aspectRatioForLoraModel` omits it, as
          // the route's LoRA path does.
          aspectRatio: lora ? aspectRatioForLoraModel(imageParams.aspectRatio) : imageParams.aspectRatio,
          resolution: imageParams.resolution,
          quality: imageParams.quality,
          background: imageParams.background,
          outputFormat: imageParams.outputFormat,
          gifFrames: imageParams.gifFrames,
          gifFrameDurationMs: imageParams.gifFrameDurationMs,
          svgLevel: imageParams.svgLevel,
          // A set (Kling Image 4.0), held at its id and settled on the images
          // it stores (lib/image-set-settle.ts reads `setHoldCreditId`).
          ...(imageParams.imageSetCount !== undefined ? { imageSetCount: imageParams.imageSetCount, setHoldCreditId: imageParams.identifier } : {}),
          // Kling Image 4.0's named subjects (some of the references, named).
          ...(generateSubjects.length > 0 ? { imageSubjects: generateSubjects } : {}),
          negativePrompt: result.nativeNegativePrompt,
          seed: data.seed,
          renderingSpeed: data.renderingSpeed,
          styleType: data.styleType,
          expandPrompt: data.expandPrompt,
          // Inpaint fields — carried through identically to image-to-image so a
          // workflow run produces the same payload as the single-node
          // /v1/generate-image route (routes/generate-image.ts:636).
          baseImageUrl: resolvedInputs.baseImageUrl || (data.baseImageUrl as string | undefined),
          maskUrl: resolvedInputs.maskUrl || (data.maskUrl as string | undefined),
          strength: data.strength,
          guidanceScale: data.guidanceScale,
          // The one video the model reads as a reference (its `video_url`).
          ...(generateVideoRefs ? { referenceVideoUrls: generateVideoRefs } : {}),
          // Pass lora_version + lora_trigger through to ReplicateImageProvider.buildInput.
          extraParams: loraExtras,
          usageLogId,
          ...(userDirectionWarnings.length > 0 ? { warnings: userDirectionWarnings } : {}),
        },
      }
    }

    // --- Reference board: single-pass image generation (same flow as generate-image) ---
    case "reference-board": {
      const provider = (data.provider as string) ?? defaultImageModel("character", data.aspectRatio as string | undefined)
      const rawPrompt = promptFor("reference-board")

      // Collect manual reference images
      const refUrls: string[] = []
      const manualRefs = data.referenceImageUrls as Array<{ id: string; url: string }> | undefined
      if (manualRefs?.length) {
        for (const img of manualRefs) refUrls.push(img.url)
      }
      const chainRefs = resolvedInputs.referenceImageUrls
        ?? (resolvedInputs.imageUrl ? [resolvedInputs.imageUrl] : undefined)
      if (chainRefs) {
        for (const url of chainRefs) refUrls.push(url)
      }

      // A quality left over from another model is dropped, as on the route.
      const boardRunQuality = boardQuality(provider, data.quality)
      // The size it renders at its ratio, priced and sent as the route does.
      const boardRunResolution = boardResolution(provider, data.aspectRatio, data.resolution)

      return {
        jobName: "reference-board",
        queueName: "video-generation",
        modelIdentifier: buildCreditModelIdentifier(
          provider,
          boardRunQuality,
          boardRunResolution,
          undefined,
          undefined,
          refUrls?.length ?? 0,
        ),
        payload: {
          jobId,
          prompt: rawPrompt,
          referenceImageUrls: refUrls,
          provider,
          aspectRatio: data.aspectRatio,
          resolution: boardRunResolution,
          quality: boardRunQuality,
          negativePrompt: data.negativePrompt,
          seed: data.seed,
          boardTemplate: data.boardTemplate,
          entityName: data.entityName,
          entityDescription: data.entityDescription,
          usageLogId,
        },
      }
    }

    case "modify-image": {
      const provider = sourceImageNodeProvider(type, data)
      // Same last-mile catalog snap as generate-image / image-to-image — see the
      // comment there. Hoisted ABOVE the provider fork so both arms share it:
      // the nano-banana-edit arm sends `aspectRatio`, and the i2i arm feeds
      // `resolution` / `quality` into `resolveImageGenCreditIdentifier`, which
      // prices off the SNAPPED values. Handing that resolver raw data while
      // putting the same raw data in the payload reserved one tier and rendered
      // another, with no upward true-up to correct it. The source size resolves
      // "auto" on a model without a native auto, as both routes do.
      const modParams = normalizeModelInput(
        provider,
        {
          // Unset = Auto, as the dropdown shows it (`nodeAspectRatio`).
          aspectRatio: nodeAspectRatio(type, data.aspectRatio),
          resolution: data.resolution as string | undefined,
          quality: data.quality as string | undefined,
          background: data.background as string | undefined,
          ...imageFormatInputOf(data),
        },
        { sourceImage: buildCtx?.sourceImage, masked: Boolean(resolvedInputs.maskUrl || data.maskUrl) },
      )
      const modMaskConflict = maskFormatConflict({ outputFormat: modParams.outputFormat, maskUrl: resolvedInputs.maskUrl || data.maskUrl })
      if (modMaskConflict) throw new Error(modMaskConflict)
      // A wired video reference the run cannot use (decided 2026-12-23): on a
      // model that takes none (either arm), or beside the mask the model takes
      // as its own — refused before any job row, as on the route.
      const modVideoRefs = wiredImageVideoReferences({
        models: [...(getEffectiveProviders(data) ?? []), provider],
        videoUrls: resolvedInputs.referenceVideoUrls,
        masked: Boolean(resolvedInputs.maskUrl || data.maskUrl),
      })
      if (modParams.adjustments.length > 0) {
        console.warn(
          `[payload-builder] ${node.id} (${provider}): ` +
          modParams.adjustments.map((a) => `${a.field} "${a.from}" → ${a.to ?? "removed"}`).join("; "),
        )
      }
      // ONE prompt assembly for both arms, the one the editor's run uses for
      // every Modify Image model (execute-node.ts builds the prompt through
      // `buildImagePrompt` before choosing the route): wired / unwired
      // `{image:N}` tokens, character context, style and the registered image
      // prompt policy all apply the same way whichever endpoint renders it.
      // The nano-banana-edit arm used to compose its prompt inline and send
      // it raw — no builder, no policy (#2011).
      const settings = buildCtx?.settings

      // Apply connectedMediaOrder to determine main image vs references
      const i2iOrdered = orderedSourceImages(node, resolvedInputs, buildCtx)
      const i2iMainImage = i2iOrdered.main
      const i2iChainRefs = i2iOrdered.rest ?? resolvedInputs.referenceImageUrls ?? []

      // Collect reference images from character assets
      const charIds = (data.characterDefinitionIds as string[]) ?? []
      const charDefs = (settings?.characterDefinitions ?? []).filter(
        (c) => charIds.includes(c.id),
      )
      const charRefUrls = charDefs
        .filter((c) => c.type === "reference" && c.referenceImageUrl)
        .map((c) => c.referenceImageUrl as string)
      const nodeRefUrl = data.referenceImageUrl as string | undefined
      const directRefs = [
        ...(nodeRefUrl ? [nodeRefUrl] : []),
        ...i2iChainRefs,
        ...charRefUrls,
      ]

      let rawPrompt = applyPromptAffixes(
        resolveRefs(resolvedInputs.prompt as string | undefined, refMap)
          || resolveRefs(data.prompt as string | undefined, refMap),
        readPromptAffixes(data), refMap) || ""
      {
        // Bullet consumer (stamps character elements onto the ref) → exclude here.
        const cinematographyHints = collectCinematographyHints(node.id, buildCtx, { excludeTypes: STILL_IMAGE_EXCLUDE_TYPES, excludeCharacterElements: true })
        if (cinematographyHints.length > 0) {
          rawPrompt = appendPromptHints(rawPrompt, cinematographyHints)
        }
      }
      {
        const identityClause = collectIdentityLockClause(node.id, buildCtx)
        if (identityClause) rawPrompt = rawPrompt ? `${rawPrompt} ${identityClause}` : identityClause
      }
      // A mention saved before unnamed characters were numbered reads as the
      // one unnamed character wired here (the editor's rule too).
      rawPrompt = aliasRetiredMentionsOf(rawPrompt, node.id, buildCtx)

      // Wired-character @-mention expansion: see generate-image case above.
      // Uniform-path: always use `connectedReferences` when any wired
      // character exists so the per-character contract (mentioned → variant
      // only / unmentioned → canonical fallback) applies in both paths.
      const modWiredCharRefs = expandWiredCharacterRefs(node.id, buildCtx)
      const modWiredLocRefs = expandWiredLocationRefs(node.id, buildCtx)  // Phase 2 #1
      const modWiredObjCreatureRefs = expandWiredObjectCreatureRefs(node.id, buildCtx)
      const modExtraRefEntries = expandExtraRefsToConnectedReferences(
        readExtraRefs(data),
        buildExtraRefCharacterContextLookup(node.id, buildCtx),
      )
      const modUseConnectedRefs =
        modWiredCharRefs.length > 0 || modWiredLocRefs.length > 0 || modExtraRefEntries.length > 0

      const modStyleBypass = hasConnectedStyleNode(node.id, buildCtx)
      const modRefOrder = readStringArray(data.referenceOrder)
      const modSuppressed = readStringArray(data.suppressedCanonicalCharacterIds)
      const modSuppressedLoc = readStringArray(data.suppressedCanonicalLocationIds)
      const rawModResult = modUseConnectedRefs
        ? buildImagePrompt({
            prompt: rawPrompt,
            provider,
            style: modStyleBypass ? undefined : (typeof data.style === "string" ? data.style : undefined),
            negativePrompt: typeof data.negativePrompt === "string" ? data.negativePrompt : undefined,
            characterDefs: charDefs as CharacterDef[],
            userTemplates: settings?.userPromptTemplates,
            flowTemplates: settings?.flowPromptTemplates,
            connectedReferences: [
              ...buildConnectedRefsFromUrls(modWiredCharRefs, directRefs, modWiredLocRefs, modWiredObjCreatureRefs),
              ...modExtraRefEntries,
            ],
            ancestorRefs: [],
            referenceOrder: modRefOrder,
            suppressedCanonicalCharacterIds: modSuppressed,
            suppressedCanonicalLocationIds: modSuppressedLoc,
          })
        : buildImagePrompt({
            prompt: rawPrompt,
            provider,
            style: modStyleBypass ? undefined : (typeof data.style === "string" ? data.style : undefined),
            negativePrompt: typeof data.negativePrompt === "string" ? data.negativePrompt : undefined,
            characterDefs: charDefs as CharacterDef[],
            userTemplates: settings?.userPromptTemplates,
            flowTemplates: settings?.flowPromptTemplates,
            referenceImageUrls: directRefs,
            ancestorRefs: [],
            referenceOrder: modRefOrder,
            suppressedCanonicalCharacterIds: modSuppressed,
            suppressedCanonicalLocationIds: modSuppressedLoc,
          })
      const i2iResult = withImagePromptPolicy(rawModResult)

      if (provider === "nano-banana-edit") {
        // nano-banana-edit renders on the edit endpoint (as the editor's
        // modifyImage client routes it): the source image, the assembled
        // prompt and negative, and the references the assembly attached.
        return {
          jobName: "edit-image",
          queueName: "video-generation",
          modelIdentifier: buildCreditModelIdentifier(provider),
          payload: {
            jobId,
            imageUrl: i2iMainImage,
            prompt: i2iResult.prompt,
            provider,
            aspectRatio: modParams.aspectRatio,
            negativePrompt: i2iResult.nativeNegativePrompt,
            style: modStyleBypass ? undefined : data.style,
            seed: data.seed,
            referenceImageUrls: i2iResult.referenceImageUrls,
            usageLogId,
          },
        }
      }

      // A prompt shorter than the model takes: refused before any job row, as on the route.
      const modTooShort = imagePromptTooShort(provider, i2iResult.prompt)
      if (modTooShort) throw new Error(modTooShort.message)
      // The source and its references past what FLUX 3 Klein takes: refused, as
      // on the route. Every other model's workflow run sends its first images.
      // A mask the model takes as its own can lower the limit (Nano Banana 3: 13).
      const modTooMany = imageInputLimitProblem(
        provider,
        imageToImageSentImages(provider, i2iMainImage, i2iResult.referenceImageUrls),
        "workflow",
        { masked: Boolean(resolvedInputs.maskUrl || data.maskUrl) },
      )
      if (modTooMany) throw new Error(modTooMany.message)

      return {
        jobName: "image-to-image",
        queueName: "video-generation",
        // Same ref-aware identifier as the image-to-image case: primary image
        // + assembled extras (modify-image routes through /v1/image-to-image).
        modelIdentifier: resolveImageGenCreditIdentifier({
          provider,
          quality: modParams.quality,
          resolution: modParams.resolution,
          renderingSpeed: data.renderingSpeed as string | undefined,
          outputFormat: modParams.outputFormat,
          gifFrames: modParams.gifFrames,
          svgLevel: modParams.svgLevel,
          refCount: imageToImageSentImages(provider, i2iMainImage, i2iResult.referenceImageUrls),
          swapToI2i: false,
        }),
        payload: {
          jobId,
          imageUrl: i2iMainImage,
          prompt: i2iResult.prompt,
          referenceImageUrls: i2iResult.referenceImageUrls,
          provider,
          strength: data.strength,
          aspectRatio: modParams.aspectRatio,
          resolution: modParams.resolution,
          quality: modParams.quality,
          background: modParams.background,
          outputFormat: modParams.outputFormat,
          gifFrames: modParams.gifFrames,
          gifFrameDurationMs: modParams.gifFrameDurationMs,
          svgLevel: modParams.svgLevel,
          negativePrompt: i2iResult.nativeNegativePrompt,
          seed: data.seed,
          renderingSpeed: data.renderingSpeed,
          guidanceScale: data.guidanceScale,
          maskUrl: resolvedInputs.maskUrl || (data.maskUrl as string | undefined),
          // The one video the model reads as a reference (its `video_url`).
          ...(modVideoRefs ? { referenceVideoUrls: modVideoRefs } : {}),
          usageLogId,
        },
      }
    }

    case "upscale-image": {
      const provider = (data.provider as string) ?? "recraft-upscale"
      // A retired provider is refused with its reason here, before the credit
      // id is built — the id has no price any more, and the check's "pricing is
      // not configured" would read as a platform fault (the route's preHandler
      // answers the same words on the direct lane).
      const retired = retiredEditProviderReason(provider)
      if (retired) throw new Error(retired)
      // A Grok task-chained edit op loads here from a retired Edit Image node
      // (normalize-node-types.ts): it takes a prior task id, not an image, so it
      // is refused rather than sent as an upscale.
      const notUpscale = taskChainedEditNotUpscaleReason(provider)
      if (notUpscale) throw new Error(notUpscale)
      const targetResolution = data.targetResolution as string | undefined
      // Topaz's only real quality lever is the upscale FACTOR; the legacy
      // `targetResolution` on stored node data has no provider parameter behind
      // it and is mapped forward by the same resolver the route and the worker
      // use, so the reserved tier is the tier that renders.
      const topaz = provider === "topaz-image-upscale"
        ? resolveTopazUpscale({ upscaleFactor: data.upscaleFactor as string | undefined, targetResolution })
        : undefined
      // Nano Banana 3 Upscale: its target size as its run renders it (2K when
      // none is named), priced and sent alike, as the route does.
      const sentTargetResolution = provider === NANO_BANANA_3_UPSCALE_MODEL_ID
        ? nanoBanana3UpscaleResolution(targetResolution)
        : targetResolution
      return {
        jobName: "edit-image",
        queueName: "video-generation",
        modelIdentifier: buildCreditModelIdentifier(provider, undefined, undefined, undefined, topaz ? topaz.creditTier : sentTargetResolution),
        payload: {
          jobId,
          imageUrl: resolvedInputs.imageUrl,
          provider,
          // As the edit-image case above: Recraft's own value as given, never an 8
          // (none on Nano Banana 3 Upscale, whose lever is its size).
          upscaleFactor: resolveUpscaleFactor(provider, { upscaleFactor: data.upscaleFactor, targetResolution }),
          targetResolution: sentTargetResolution,
          usageLogId,
        },
      }
    }

    case "remove-background": {
      return {
        jobName: "edit-image",
        queueName: "video-generation",
        modelIdentifier: REMOVE_BACKGROUND_CREDIT_ID,
        payload: {
          jobId,
          imageUrl: resolvedInputs.imageUrl,
          provider: REMOVE_BACKGROUND_CREDIT_ID,
          usageLogId,
        },
      }
    }

    // --- Video generation ---
    case "image-to-video": {
      const provider = (data.provider as string) ?? LEGACY_VIDEO_NODE_DEFAULT_PROVIDER
      const hasVideoRef = (resolvedInputs.referenceVideoUrls?.length ?? 0) > 0
      // On a model whose reference videos and video subjects share one cap
      // (Kling 4.0), videos past it are refused before any jobs row, never left
      // out (decided 2026-11-13) — the rule the video routes apply.
      const legacyVideoCap = seatCharacterVideos({ provider, referenceVideoUrls: resolvedInputs.referenceVideoUrls, characterReferences: undefined })
      if (!legacyVideoCap.ok) throw new Error(legacyVideoCap.message)
      // Compose the prompt first so we can run @-mention resolution against
      // it before the worker sees the final string. The mention pass swaps
      // `@kira-smile` for "Kira" + prepends a "Use these characters:" block
      // + returns variant/canonical URLs to slot into the worker payload.
      const i2vRawPrompt = promptFor("image-to-video")
      // The wired / stored start frame (a mention may still fill an empty slot
      // below). Read here so the subject fold knows its lane.
      const i2vBaseImage = resolvedInputs.startFrameUrl || resolvedInputs.imageUrl || data.imageUrl as string | undefined
      // Resolve `{image:N}` body tokens for ref-capable providers (FE↔BE parity
      // with execute-node.ts / video-prompt-assembly.ts). Pass the per-handle
      // EDGE count so in-range tokens bind to `@image_N`; non-ref → 0 so the core
      // bare-labels (the parity-equivalent of the FE's `stripVideoImageTokens`,
      // without a BE strip). 0 (not undefined) also forces bare-label when a
      // character is wired, matching the FE strip.
      const i2vSupportsRefs = !!provider && hasFeature(provider, "reference-image")
      // i2v has two slots: (1) `imageUrl` is the primary input frame, (2)
      // `referenceImageUrls` is an additional pool that maxRefImages-aware
      // providers consume. Existing frames/refs from upstream win — mentions
      // augment, never overwrite. When no `imageUrl` is wired yet, the first
      // resolved mention URL fills that slot. The base frame + leading plain refs
      // are computed BEFORE the resolver so the asset directive ordinals can be
      // offset past the leading refs (D5). i2v OWNS the URL merge (frame-promotion
      // below), so the core only OFFSETS the numbering (`ordinalOffset`) — it does
      // NOT prepend the leading refs. The reorder walks the image-reference edges
      // via the shared `referenceModalityForHandle` SoT (honoring BOTH the legacy
      // `references` handle AND the canonical `imageReferences` one a generate-video
      // re-typed to i2v wires) — frame (start/end) connections (modality null) are
      // never touched.
      const i2vOrderedRefs = applyOrderToReferenceUrls(
        node.id,
        data.connectedRefImageOrder as string[] | undefined,
        buildCtx,
        (e) => referenceModalityForHandle(e.targetHandle) === "image",
      )
      // A keyframes model's in-between frames are exactly what is wired into its
      // Image References (decided 2026-11-11): a wired asset adds no image.
      const i2vKeyframesModel = !!provider && hasFeature(provider, "keyframes")
      const i2vBaseRefs = i2vOrderedRefs ?? (i2vKeyframesModel ? resolvedInputs.imageReferenceHandleUrls : resolvedInputs.referenceImageUrls)
      // Scene3D layout references (a clay render on a reference rail): a scoping
      // caption per clip seat, a scoping line per still seat, and the rule-2
      // figure warning — see scene3d-reference-scoping.ts.
      const i2vScene3D = collectScene3DLayoutReferences(node, resolvedInputs, buildCtx, i2vBaseRefs)
      const resolveI2vMentions = (body: string | undefined) => resolveVideoPromptMentions(body, node.id, buildCtx, readExtraRefs(data), {
        referenceOrder: readStringArray(data.referenceOrder),
        videoCaptions: scene3DLayoutVideoCaptions(i2vScene3D, body),
        suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
        // Ref-capable: assets number AFTER the leading image-refs (ordinalOffset =
        // EDGE count, for FE↔BE parity) + entities attach. Non-ref: legacy
        // (imageRefCount 0 → tokens bare-label).
        ...(i2vSupportsRefs
          ? { ordinalOffset: countRefModalityEdges(node.id, "image", buildCtx), includeWiredEntities: !i2vKeyframesModel, assetsTakeNoSeat: i2vKeyframesModel }
          : { imageRefCount: 0 }),
        videoRefCount: i2vSupportsRefs ? countRefModalityEdges(node.id, "video", buildCtx) : 0,
        audioRefCount: i2vSupportsRefs ? countRefModalityEdges(node.id, "audio", buildCtx) : 0,
      })
      const i2vComposed = composeVideoPrompt({
        rawPrompt: i2vRawPrompt,
        nodeId: node.id,
        buildCtx,
        motionHint: ownMotionHint("image-to-video", data),
        // Node-data cinematic direction / structured ids (P4b). Narrow-read:
        // `data` is untrusted persisted JSON. A generate-video node re-typed to
        // i2v by the FE lands in THIS case's frontend twin, so the legacy
        // standalone node must honor the same stored ids or the two diverge.
        ...readNodeDirectionLevers(data),
        // The subject fold's lane: a start frame carries identity (compact).
        hasStartFrame: Boolean(i2vBaseImage),
        // The model's limit, measured on the prompt the mention step below
        // hands the worker.
        cap: videoPromptCeilingFor(provider, data.negativePrompt),
        frame: (body) => appendScene3DStillScopingLines(resolveI2vMentions(body).prompt, i2vScene3D),
      })
      const i2vMention = resolveI2vMentions(i2vComposed)
      const i2vPrompt = appendScene3DStillScopingLines(i2vMention.prompt, i2vScene3D)
      let i2vImageUrl = i2vBaseImage
      let i2vReferenceImageUrls = i2vBaseRefs
      // A keyframes model's Image References are its in-between FRAMES (Kling
      // 4.0 Keyframes, Grok Imagine Video 1.5): a mentioned or wired asset's
      // image must not join them, nor fill the start frame — the same guard
      // as the generate-video case below and the editor's run (execute-node.ts).
      if (i2vMention.additionalUrls.length > 0 && !i2vKeyframesModel) {
        let remainingMentionUrls = i2vMention.additionalUrls
        // Seedance 2 frame-numbering guard (shared helper — see
        // keepSeedance2MentionsAsRefs). Keep a @-mention front-of-list as a plain
        // reference (no frame promotion) when other references will remain, so the
        // resolver's tail "Use Image <tail>" suffix can't contradict the mention's
        // frozen bullet ordinal. A lone mention with no other refs still fills the
        // frame slot.
        const keepMentionsAsRefs = keepSeedance2MentionsAsRefs(provider, {
          remainingMentionCount: remainingMentionUrls.length,
          baseRefCount: i2vBaseRefs?.length ?? 0,
          refVideoCount: resolvedInputs.referenceVideoUrls?.length ?? 0,
          refAudioCount: resolvedInputs.referenceAudioUrls?.length ?? 0,
        })
        if (!i2vImageUrl && !keepMentionsAsRefs) {
          i2vImageUrl = remainingMentionUrls[0]
          remainingMentionUrls = remainingMentionUrls.slice(1)
        }
        if (remainingMentionUrls.length > 0) {
          const existing = i2vReferenceImageUrls ?? []
          const merged: string[] = []
          const seen = new Set<string>()
          for (const u of existing) {
            if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
          }
          for (const u of remainingMentionUrls) {
            if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
          }
          i2vReferenceImageUrls = merged
        }
      }
      // Vidu Q4's reference endpoint needs a prompt and an image: refused here,
      // before any jobs row or reservation (same rule as the route).
      assertViduQ4Inputs({
        provider,
        prompt: i2vPrompt,
        hasStartFrame: !!i2vImageUrl,
        referenceImageCount: i2vReferenceImageUrls?.length ?? 0,
        referenceAudioCount: resolvedInputs.referenceAudioUrls?.length ?? 0,
      })
      // Normalize the SAME values the branch already emits — the ui-fill is the
      // effective request for an untouched node (video-ui-defaults.ts), so
      // normalizing raw `data.*` would erase it (R5). One builder with the
      // estimates that price this run (lib/video-run-levers.ts).
      // The pictures it sends: a ratio its model renders only from one
      // (Seedance 2.6's "adaptive", decided 2026-12-21) is judged on them.
      // Its length and sound are its clip's: a Kling 3.0 multi-shot run renders
      // its shots' total, with sound, and is refused here when they cannot make a clip.
      const i2vClip = kling3NodeSettingsAsRun(provider, data)
      const i2vNorm = videoGenerationRunNorm(provider, data, videoRequestSendsPicture({
        imageUrl: i2vImageUrl,
        endFrameUrl: resolvedInputs.endFrameUrl,
        referenceImageUrls: i2vReferenceImageUrls,
      }))
      // A named 4K frame (`UHD`, `DCI`) on a model that does not list it is
      // refused before the reservation, never moved to another ratio (decided 2026-12-19).
      const i2vFrameProblem = videoNamedFrameProblem(provider, data.aspectRatio, { nothingCharged: true })
      if (i2vFrameProblem) throw new Error(i2vFrameProblem.message)
      if (i2vNorm.adjustments.length > 0) {
        console.warn(
          `[payload-builder] ${node.id} (${provider}): ` +
          videoGenerationRunNormLog(provider, i2vNorm.adjustments, data.referenceTaskType),
        )
      }
      // A resolution that takes a start frame only (Grok Imagine Video 1.5 at
      // 1080p): refused before the reservation, on the frames this run sends.
      assertVideoStartFrameOnly({
        provider,
        resolution: i2vNorm.resolution,
        durationSec: i2vNorm.duration ?? (data.duration as number | string | undefined),
        startFrameUrl: i2vImageUrl,
        endFrameUrl: resolvedInputs.endFrameUrl,
        inBetweenFrameUrls: i2vReferenceImageUrls,
      })
      return videoGenerationResult(
        "image-to-video",
        {
          provider,
          duration: i2vNorm.duration ?? (i2vClip.duration as number | string | undefined),
          sound: (i2vClip.sound ?? data.kling3Sound) as boolean | undefined,
          // `generateAudio` too: the same two audio fields the payload sends, read as
          // the provider runner reads them (videoAudioIntent).
          generateAudio: data.generateAudio as boolean | undefined,
          mode: "image-to-video",
          sizeOrMode: (data.mode ?? data.kling3Mode ?? data.videoSize) as string | undefined,
          resolution: i2vNorm.resolution,
          hasVideoRef: hasVideoRef || playsAudioSoundtrack(provider, data, resolvedInputs.referenceAudioUrls),
        },
        {
          jobId,
          imageUrl: i2vImageUrl,
          endFrameUrl: resolvedInputs.endFrameUrl,
          audioUrl: resolvedInputs.audioUrl,
          prompt: i2vPrompt,
          provider,
          mode: data.mode ?? data.kling3Mode,
          negativePrompt: data.negativePrompt,
          cfgScale: data.cfgScale,
          // The length, sound, ratio, resolution, frame rate, draft, seed and the
          // web-search / NSFW switches, as one builder shapes them
          // (lib/video-run-levers.ts). (H3 has no resolution lever — its catalog
          // declares no resolutions, so the resolution fallback stays undefined
          // by construction.)
          ...videoGenerationRunLevers(provider, data, i2vNorm),
          cameraFixed: data.cameraFixed,
          multiShot: data.multiShot,
          shots: data.shots,
          elements: data.elements,
          grokMode: data.grokMode,
          videoSize: data.videoSize,
          removeWatermark: data.removeWatermark,
          // ≤10s trim window (Seedance 2 selects which slice of the driving
          // audio/video to use). The worker reads videoTrimStart/videoTrimEnd;
          // dropping them produced the un-trimmed full clip in workflow runs.
          videoTrimStart: data.videoTrimStart,
          videoTrimEnd: data.videoTrimEnd,
          referenceImageUrls: i2vReferenceImageUrls,
          referenceVideoUrls: resolvedInputs.referenceVideoUrls,
          referenceAudioUrls: resolvedInputs.referenceAudioUrls,
          // Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): the run is made to its first audio clip and
          // priced on that clip's measured length — node-executor measures it and re-prices the run before the hold.
          ...(isDrivingAudioRun(provider, resolvedInputs.referenceAudioUrls?.length ?? 0) ? { drivingAudioPending: true } : {}),
          audioSoundtrack: data.audioSoundtrack,
          // VEO's reference mode, declared by the rule every builder of a video
          // request takes (`videoRunDeclaresReferenceMode` in
          // `@nodaro/shared/models`, through the image lane's reader): the node's
          // own reference mode, or reference pictures with no start frame. A
          // start frame beside pictures declares nothing, so the runner seats
          // the pictures first and the frame after them, named in the prompt as
          // the opening frame, as a direct request's is (decided 2026-12-27).
          // Other models read no such mode. The editor's Run takes the same rule
          // (execute-node.ts). `videoRunSendsAsReferences` reads every shape
          // with pictures as a reference run either way: the lengths counted
          // for the run depend on it. Change the two together.
          // The start frame read is the wired one: a mentioned picture that
          // filled an empty start slot is not a frame the person gave.
          generationType: imageLaneGenerationType(provider, {
            imageUrl: i2vBaseImage,
            referenceImageUrls: i2vReferenceImageUrls,
            asksForReferenceMode: data.veoMode === "reference",
          }),
          // Generic smart-loop-cut post-process. Worker reads loopTrim.enabled.
          // Legacy autoLoopTrim is normalized at the route level; orchestrator
          // path sees it migrated by the frontend already (use-workflow-store).
          loopTrim: data.loopTrim,
          // Start/end frame handling. Read straight off the node (an unset node
          // sends nothing and the dispatch step applies the platform defaults),
          // and validated at the route's Zod on the canvas path — the two must
          // stay in step, which dag-parity pins.
          frameFit: data.frameFit as FrameFit | undefined,
          frameDelivery: data.frameDelivery as FrameDelivery | undefined,
          enableTranslation: data.enableTranslation,
          ...scene3DWarningsField({ references: i2vScene3D, node, buildCtx, data, provider }),
          usageLogId,
        },
        data.referenceTaskType,
      )
    }

    case "text-to-video": {
      const provider = (data.provider as string) ?? LEGACY_VIDEO_NODE_DEFAULT_PROVIDER
      const hasVideoRef = (resolvedInputs.referenceVideoUrls?.length ?? 0) > 0
      // On a model whose reference videos and video subjects share one cap
      // (Kling 4.0), videos past it are refused before any jobs row, never left
      // out (decided 2026-11-13) — the rule the video routes apply.
      const legacyVideoCap = seatCharacterVideos({ provider, referenceVideoUrls: resolvedInputs.referenceVideoUrls, characterReferences: undefined })
      if (!legacyVideoCap.ok) throw new Error(legacyVideoCap.message)
      // Resolve @-mentions in the t2v prompt (see i2v case for the rationale).
      // t2v has no `imageUrl` slot — all resolved URLs become entries in
      // `referenceImageUrls`, merged with whatever upstream already provided.
      const t2vRawPrompt = promptFor("text-to-video")
      // Node-data cinematic direction / structured ids (P4b) — see the i2v case.
      // No start frame on t2v → the subject folds at full verbosity.
      // `{image:N}` token resolution — see i2v note. Same gate + edge counts.
      const t2vSupportsRefs = !!provider && hasFeature(provider, "reference-image")
      // A keyframes model's in-between frames are exactly what is wired into its
      // Image References (decided 2026-11-11): a wired asset adds no image.
      const t2vKeyframesModel = !!provider && hasFeature(provider, "keyframes")
      // Plain image-refs LEAD the unified @image_N numbering (D5) — computed BEFORE
      // the resolver so they can be passed in as `leadingRefUrls`. t2v has no
      // startFrame handle, so the reorder filter accepts any wired image/character/
      // entity upstream (matches the `connectedRefImages` filter in TextToVideoConfig)
      // — on a keyframes model only the Image References edges.
      const t2vOrderedRefs = applyOrderToReferenceUrls(
        node.id,
        data.connectedRefImageOrder as string[] | undefined,
        buildCtx,
        t2vKeyframesModel
          ? (e) => referenceModalityForHandle(e.targetHandle) === "image"
          : (_e, src) => VIDEO_REF_IMAGE_SOURCE_TYPES.has(src.type),
      )
      const t2vLeadingRefs = t2vOrderedRefs ?? (t2vKeyframesModel ? resolvedInputs.imageReferenceHandleUrls : resolvedInputs.referenceImageUrls)
      // Scene3D layout references — see the i2v case.
      const t2vScene3D = collectScene3DLayoutReferences(node, resolvedInputs, buildCtx, t2vLeadingRefs)
      const resolveT2vMentions = (body: string | undefined) => resolveVideoPromptMentions(body, node.id, buildCtx, readExtraRefs(data), {
        referenceOrder: readStringArray(data.referenceOrder),
        videoCaptions: scene3DLayoutVideoCaptions(t2vScene3D, body),
        suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
        // Ref-capable: asset directives number AFTER the leading image-refs
        // (ordinalOffset = the EDGE count, for FE↔BE parity — the FE preview has no
        // URL layer) + entities attach (D5). The caller owns the URL merge below.
        // Non-ref: legacy (imageRefCount 0 → tokens drop, no entities).
        ...(t2vSupportsRefs
          ? { ordinalOffset: countRefModalityEdges(node.id, "image", buildCtx), includeWiredEntities: !t2vKeyframesModel, assetsTakeNoSeat: t2vKeyframesModel }
          : { imageRefCount: 0 }),
        videoRefCount: t2vSupportsRefs ? countRefModalityEdges(node.id, "video", buildCtx) : 0,
        audioRefCount: t2vSupportsRefs ? countRefModalityEdges(node.id, "audio", buildCtx) : 0,
      })
      const t2vComposed = composeVideoPrompt({
        rawPrompt: t2vRawPrompt,
        motionHint: ownMotionHint("text-to-video", data),
        nodeId: node.id,
        buildCtx,
        ...readNodeDirectionLevers(data),
        hasStartFrame: false,
        // The model's limit, measured on the prompt the mention step hands the worker.
        cap: videoPromptCeilingFor(provider, data.negativePrompt),
        frame: (body) => appendScene3DStillScopingLines(resolveT2vMentions(body).prompt, t2vScene3D),
      })
      const t2vMention = resolveT2vMentions(t2vComposed)
      const t2vPrompt = appendScene3DStillScopingLines(t2vMention.prompt, t2vScene3D)
      // image-refs-first (D5): leading plain refs, then the asset URLs (deduped).
      let t2vReferenceImageUrls = t2vLeadingRefs
      if (t2vMention.additionalUrls.length > 0 && !t2vKeyframesModel) {
        const merged: string[] = []
        const seen = new Set<string>()
        for (const u of [...(t2vLeadingRefs ?? []), ...t2vMention.additionalUrls]) {
          if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
        }
        t2vReferenceImageUrls = merged
      }
      // See the i2v note above (R5): the ui-fill is the effective request for an
      // untouched node, so it is what gets normalized — never raw `data.*`.
      // The pictures it sends (its reference images): a ratio its model renders only from one is judged on them.
      // Its clip's length and sound (a Kling 3.0 multi-shot run's shots): see the i2v note above.
      const t2vClip = kling3NodeSettingsAsRun(provider, data)
      const t2vNorm = videoGenerationRunNorm(provider, data, videoRequestSendsPicture({ referenceImageUrls: t2vReferenceImageUrls }))
      // A named 4K frame (`UHD`, `DCI`) on a model that does not list it is
      // refused before the reservation, never moved to another ratio (decided 2026-12-19).
      const t2vFrameProblem = videoNamedFrameProblem(provider, data.aspectRatio, { nothingCharged: true })
      if (t2vFrameProblem) throw new Error(t2vFrameProblem.message)
      if (t2vNorm.adjustments.length > 0) {
        console.warn(
          `[payload-builder] ${node.id} (${provider}): ` +
          videoGenerationRunNormLog(provider, t2vNorm.adjustments, data.referenceTaskType),
        )
      }
      return videoGenerationResult(
        "text-to-video",
        {
          provider,
          duration: t2vNorm.duration ?? (t2vClip.duration as number | string | undefined),
          sound: (t2vClip.sound ?? data.kling3Sound) as boolean | undefined,
          // `generateAudio` too: the same two audio fields the payload sends, read as
          // the provider runner reads them (videoAudioIntent).
          generateAudio: data.generateAudio as boolean | undefined,
          mode: "text-to-video",
          sizeOrMode: (data.mode ?? data.kling3Mode ?? data.videoSize) as string | undefined,
          resolution: t2vNorm.resolution,
          hasVideoRef: hasVideoRef || playsAudioSoundtrack(provider, data, resolvedInputs.referenceAudioUrls),
        },
        {
          jobId,
          prompt: t2vPrompt,
          provider,
          mode: data.mode ?? data.kling3Mode,
          // See i2v note above: one builder for the levers (lib/video-run-levers.ts).
          ...videoGenerationRunLevers(provider, data, t2vNorm),
          negativePrompt: data.negativePrompt,
          cfgScale: data.cfgScale,
          multiShot: data.multiShot,
          shots: data.shots,
          elements: data.elements,
          removeWatermark: data.removeWatermark,
          referenceImageUrls: t2vReferenceImageUrls,
          referenceVideoUrls: resolvedInputs.referenceVideoUrls,
          referenceAudioUrls: resolvedInputs.referenceAudioUrls,
          // Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): the run is made to its first audio clip and
          // priced on that clip's measured length — node-executor measures it and re-prices the run before the hold.
          ...(isDrivingAudioRun(provider, resolvedInputs.referenceAudioUrls?.length ?? 0) ? { drivingAudioPending: true } : {}),
          audioSoundtrack: data.audioSoundtrack,
          enableTranslation: data.enableTranslation,
          ...scene3DWarningsField({ references: t2vScene3D, node, buildCtx, data, provider }),
          usageLogId,
        },
        data.referenceTaskType,
      )
    }

    // Unified video node — dispatches `jobName` dynamically based on whether
    // any image input is wired. Reuses the existing i2v + t2v worker handlers
    // and credit pricing without modifying them. The case lives next to its
    // legacy siblings so future provider routing tweaks stay co-located.
    case "generate-video": {
      // Same default helper as the routes — the DAG default previously
      // disagreed with the single-node default ("kling" vs "minimax").
      const gvSel = applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined })
      const provider = gvSel.provider
      // Node-data cinematic direction / structured ids (P4b): the node carries
      // picker IDS, not baked hint text — the fold happens once, server-side,
      // at the model call. Hoisted above the LTX early return so BOTH exits of
      // this case honor the same stored look. Narrow-read (untrusted persisted
      // JSON). NOT gated by any injectLook switch — that governs WIRED handles
      // (`collectCinematographyHints`); stored direction is node-local look
      // data and folds regardless, additively, exactly like the image side.
      const gvDirectionLevers = readNodeDirectionLevers(data)

      // ─── LTX 2.3 task dispatch ───────────────────────────────────────────
      // LTX has a single Replicate endpoint per variant that switches behavior
      // via a `task` discriminator in the input. Dispatch the right task based
      // on which input handles are wired, emit a flat snake_case payload that
      // mirrors the LTX provider's input shape (so the worker can forward
      // directly to `runLtxTextToVideo` / `runLtxImageToVideo` /
      // `runLtxAudioToVideo` without re-deriving the task).
      //
      // Fast variant lacks audio_to_video — wiring audio against Fast falls
      // back to text_to_video (Task 1.3 already disables the audio handle in
      // the UI, but the orchestrator may still receive payloads from older
      // workflows or webhook triggers, so we degrade gracefully here).
      if (provider === "ltx-2.3-pro" || provider === "ltx-2.3-fast") {
        // The driving clip is the node's first Audio Refs clip; a graph saved
        // before Generate Video dropped its "Audio" input still carries it there.
        const ltxAudioUrl = resolvedInputs.referenceAudioUrls?.[0] ?? resolvedInputs.audioUrl
        const hasAudio = !!ltxAudioUrl && provider === "ltx-2.3-pro"
        const hasStart = !!resolvedInputs.startFrameUrl
        const hasEnd = !!resolvedInputs.endFrameUrl

        let task: "text_to_video" | "image_to_video" | "audio_to_video"
        if (hasAudio) task = "audio_to_video"
        else if (hasStart) task = "image_to_video"
        else task = "text_to_video"

        // Walk incoming edges to derive the LTX camera_motion enum. Mirrors
        // the upstream-hint shape `ltxCameraMotionFromUpstream` expects.
        const incomingNodes = (buildCtx?.edges ?? [])
          .filter((e) => e.target === node.id)
          .map((e) => (buildCtx?.nodes ?? []).find((n) => n.id === e.source))
          .filter((n): n is SimpleNode => !!n)
        const hints = incomingNodes.map((n) => ({
          nodeType: n.type,
          data: { cameraMotion: (n.data as Record<string, unknown>).cameraMotion as string | undefined },
        }))
        const cameraMotion = ltxCameraMotionFromUpstream(hints) ?? "none"

        // The LTX exit has no ui-fill, so this normalizes raw `data.*`. It
        // REPLACES the raw resolution that used to reach the identifier, keeping
        // the priced tier and `payload.resolution`/`duration` one value — and it
        // fills the 1080p band the identifier assumes for an omitted resolution,
        // which the wire previously left unset for Replicate to guess at.
        const ltxNorm = resolveVideoRequestNorm({
          provider,
          aspectRatio: data.aspectRatio as string | undefined,
          resolution: data.resolution as string | undefined,
          duration: gvSel.duration as number | string | undefined,
        })
        if (ltxNorm.adjustments.length > 0) {
          console.warn(
            `[payload-builder] ${node.id} (${provider}): ` +
            ltxNorm.adjustments.map((a) => `${a.field} "${a.from}" → ${a.to ?? "removed"}`).join("; "),
          )
        }

        return {
          jobName: task === "audio_to_video" ? "text-to-video" : (task === "image_to_video" ? "image-to-video" : "text-to-video"),
          queueName: "video-generation",
          // Price the tier we are about to RENDER. The bare provider id is the
          // cheapest band (1080p:6s) and `commit_credits` never collects an
          // upward delta, so reserving it against a 4k:10s run under-charged by
          // up to 6.7× (app-reports triage §4.2). Both direct routes already
          // call this helper; the orchestrator was the only lane that didn't.
          // `buildVideoCreditModelIdentifier` snaps an unknown band to 1080p and
          // an off-tier duration to the nearest seeded one, so the id always prices.
          // The band lookup is CASE-SENSITIVE with lowercase keys — never
          // upper-case `resolution` on the way in (see Task 6, ruling R3).
          modelIdentifier: buildVideoCreditModelIdentifier(
            provider,
            ltxNorm.duration ?? (gvSel.duration as number | string | undefined),
            undefined,
            task === "image_to_video" ? "image-to-video" : "text-to-video",
            undefined,
            ltxNorm.resolution,
            false,
          ),
          payload: {
            jobId,
            provider,
            task,
            // The LTX exit composes NO graph hints (no wired-picker fold, no
            // identity clause) — deliberately minimal, unchanged here. The
            // node's OWN stored ids still fold, so an LTX generate-video node
            // keeps the look the frontend single-node run already sends.
            prompt: composeVideoPromptText(
              promptFor("generate-video", true),
              gvDirectionLevers.direction,
              gvDirectionLevers.structured,
              {
                ...(gvDirectionLevers.subject !== undefined
                  ? { subject: gvDirectionLevers.subject }
                  : {}),
                // Only the image_to_video task sends the start frame to LTX.
                subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: task === "image_to_video" }),
                // The model's limit: an over-limit prompt shortens, then sheds,
                // instead of being cut (the editor's fold reads the same ceiling).
                ...(provider ? { cap: effectiveVideoPromptCeiling(provider, typeof data.negativePrompt === "string" ? data.negativePrompt : undefined) } : {}),
              },
            ),
            ...(task === "image_to_video" && {
              image: resolvedInputs.startFrameUrl,
              ...(hasEnd && { last_frame_image: resolvedInputs.endFrameUrl }),
            }),
            ...(task === "audio_to_video" && { audio: ltxAudioUrl }),
            resolution: ltxNorm.resolution,
            duration: (ltxNorm.duration ?? gvSel.duration) as number | undefined,
            aspect_ratio: ltxNorm.aspectRatio,
            fps: data.fps as number | undefined,
            generate_audio: (data.generateAudio as boolean | undefined) ?? true,
            camera_motion: cameraMotion,
            usageLogId,
          },
        }
      }

      // EndFrame-only swap: if user wired endFrame but no startFrame, use
      // endFrame as the start so providers (veo3, minimax, kling-turbo, etc.)
      // get at least one image in their primary slot. We then clear
      // endFrameUrl to avoid the worker repeating the same image twice.
      // Kling 4.0 Keyframes and Omni Flash 1.2 take an end frame alone, so
      // their end frame stays the END (videoProviderTakesLoneEndFrame). Grok
      // Imagine Video 1.5 needs its start image: its lone end frame moves to
      // the start like every other model's.
      const keepsLoneEndFrame = videoProviderTakesLoneEndFrame(provider)
      const startFrameUrl = resolvedInputs.startFrameUrl ?? resolvedInputs.imageUrl ?? (keepsLoneEndFrame ? undefined : resolvedInputs.endFrameUrl)
      const endFrameUrl = (resolvedInputs.startFrameUrl || resolvedInputs.imageUrl || keepsLoneEndFrame)
        ? resolvedInputs.endFrameUrl
        : undefined
      const hasStart = !!startFrameUrl
      // A keyframes model's in-between frames are exactly what is wired into
      // its Image References, in order (decided 2026-11-11): a wired asset's
      // image never becomes one, so it does not count as an image reference.
      const keyframesModel = hasFeature(provider, "keyframes")
      const wiredImageRefs = keyframesModel ? resolvedInputs.imageReferenceHandleUrls : resolvedInputs.referenceImageUrls
      const hasImageRef = (wiredImageRefs?.length ?? 0) > 0
      const hasVideoRef = (resolvedInputs.referenceVideoUrls?.length ?? 0) > 0

      // Mode dispatch — decides BOTH jobName and credit identifier so the
      // existing worker handlers + STATIC_CREDIT_COSTS entries keep working
      // without modification. Shared with the frontend executor: a start
      // frame is i2v; refs alone are i2v only for a split-id model whose t2v
      // twin cannot carry them (Grok Imagine 1, #861).
      // A keyframes model takes an end frame on its own (no start frame); only
      // the image-to-video lane carries it, so any wired frame picks that lane.
      const mode = resolveVideoModeForInputs(provider, { hasStartFrame: hasStart || (keepsLoneEndFrame && !!endFrameUrl), hasImageRefs: hasImageRef })

      // Gemini Omni family (video + flash): a connected source video is a
      // video-edit (V2V) job, routed through the image-to-video worker path (one
      // handler serves all modes). Family predicate, never a literal id — a new
      // Omni SKU inherits the V2V routing (and the vref credit row) for free.
      const effectiveMode: "image-to-video" | "text-to-video" =
        (isGeminiOmniProvider(provider) && hasVideoRef) ? "image-to-video" : mode

      // Split-id video models (Grok Imagine 1, Wan 2.6/2.7) use a different KIE
      // id per mode but are one user-facing model in the unified picker. Remap
      // the stored id to the concrete id for the chosen mode so BOTH the worker
      // model lookup (payload.provider) AND the credit identifier are correct.
      // No-op for single-id providers. Mirrors the frontend executor
      // (execute-node.ts) — shared source of truth in @nodaro/shared.
      const resolvedProvider = resolveVideoProviderForMode(provider, effectiveMode)

      // i2v-only providers (kling-3-omni, kling-master, happyhorse-ref2v, …)
      // cannot run the t2v path — fail with the same clear message the
      // /v1/text-to-video route returns, BEFORE a job row is created and
      // credits are reserved, instead of a provider-lookup error mid-run.
      if (effectiveMode === "text-to-video" && videoProviderRequiresImage(resolvedProvider)) {
        throw new Error(imageRequiredMessage(resolvedProvider, "text-to-video", { referenceImages: hasImageRef }))
      }

      // Prompt composition (typed-primary, via the shared helper): list-override
      // → data.prompt → data.motionPrompt (legacy field still emitted by the
      // inline picker) → upstream wire. composeVideoPrompt appends cinematography
      // hints + optional motion-hint + identity-lock.
      const rawPrompt = promptFor("generate-video", true)
      const motionHint = ownMotionHint("generate-video", data)

      // Mention resolution + ref-image merging (mirrors i2v case). Extras /
      // suppressed-canonicals stay opt-in via the same node-data fields.
      // `{image:N}` token resolution — see i2v note. Gate on `resolvedProvider`
      // (the mode-resolved id) to mirror the FE, which re-types generate-video to
      // i2v/t2v and reads the re-typed `data.provider` (= resolvedProvider for
      // split-id models). Counts are MODALITY-based (shared
      // `referenceModalityForHandle`), so the `imageReferences` /
      // `videoReferences` / `audioReferences` handles real generate-video nodes
      // wire are counted alongside the legacy `references` ids — fixing the prior
      // gap where `{image:N}` resolved only for the legacy handle.
      const gvSupportsRefs = !!resolvedProvider && hasFeature(resolvedProvider, "reference-image")
      // Leading plain refs computed BEFORE the resolver so asset ordinals number
      // AFTER them (D5). generate-video OWNS the URL merge (frame-promotion below),
      // so the core only OFFSETS the numbering (`ordinalOffset`) — no URL prepend.
      // Drag-to-reorder writes referenceImageOrder on the new node (the rename
      // migration normalizes the legacy connectedRefImageOrder field). The handle
      // filter accepts all three typed-handle ids the new node exposes for images.
      const orderedRefs = applyOrderToReferenceUrls(
        node.id,
        data.referenceImageOrder as string[] | undefined,
        buildCtx,
        (e) => e.targetHandle === "imageReferences" || e.targetHandle === "references" || e.targetHandle === "reference-images",
      )
      let referenceImageUrls = orderedRefs ?? wiredImageRefs
      let imageUrl = startFrameUrl
      // Scene3D layout references — see the i2v case. The leading image list
      // is the one `@image_N` numbers from, so a still seat indexes into it.
      const gvScene3D = collectScene3DLayoutReferences(node, resolvedInputs, buildCtx, referenceImageUrls)
      const resolveGvMentions = (body: string | undefined) => resolveVideoPromptMentions(
        body,
        node.id,
        buildCtx,
        readExtraRefs(data),
        {
          referenceOrder: readStringArray(data.referenceImageOrder),
          videoCaptions: scene3DLayoutVideoCaptions(gvScene3D, body),
          suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
          // Ref-capable: assets number AFTER the leading image-refs (ordinalOffset =
          // EDGE count, for FE↔BE parity) + entities attach — except on a
          // keyframes model, whose wired assets add no image (a character keeps
          // its identity text). Non-ref: legacy (imageRefCount 0 → tokens bare-label).
          ...(gvSupportsRefs
            ? { ordinalOffset: countRefModalityEdges(node.id, "image", buildCtx), includeWiredEntities: !keyframesModel, assetsTakeNoSeat: keyframesModel }
            : { imageRefCount: 0 }),
          videoRefCount: gvSupportsRefs ? countRefModalityEdges(node.id, "video", buildCtx) : 0,
          audioRefCount: gvSupportsRefs ? countRefModalityEdges(node.id, "audio", buildCtx) : 0,
        },
      )
      const gvComposed = composeVideoPrompt({
        rawPrompt,
        motionHint,
        nodeId: node.id,
        buildCtx,
        ...gvDirectionLevers,
        hasStartFrame: hasStart,
        // The model's limit, measured on the prompt the mention step hands the worker.
        cap: videoPromptCeilingFor(resolvedProvider, composeNegative(resolveRefs(data.negativePrompt as string | undefined, refMap), resolvedInputs.negativePrompt) || undefined),
        frame: (body) => appendScene3DStillScopingLines(resolveGvMentions(body).prompt, gvScene3D),
      })
      const mentionResult = resolveGvMentions(gvComposed)
      const composedPrompt = appendScene3DStillScopingLines(mentionResult.prompt, gvScene3D)
      // A keyframes model's Image References are its in-between FRAMES: a
      // wired asset's image must not join them (the provider runner drops the
      // `@` from any seat this leaves undeclared).
      if (mentionResult.additionalUrls.length > 0 && !hasFeature(resolvedProvider, "keyframes")) {
        let remaining = mentionResult.additionalUrls
        // Seedance 2 frame-numbering guard (shared helper — see
        // keepSeedance2MentionsAsRefs). generate-video is the PRIMARY path (only
        // creatable video node + migration target), so the same mention→frame
        // promotion that desynced `Image N` in the i2v case must be suppressed
        // here too: don't promote a mention into `imageUrl` when other refs will
        // remain. A lone mention with no other refs still fills the frame slot.
        const keepMentionsAsRefs = keepSeedance2MentionsAsRefs(provider, {
          remainingMentionCount: remaining.length,
          baseRefCount: referenceImageUrls?.length ?? 0,
          refVideoCount: resolvedInputs.referenceVideoUrls?.length ?? 0,
          refAudioCount: resolvedInputs.referenceAudioUrls?.length ?? 0,
        })
        // A `character-subjects` model (Kling 4.0) has no frame for a character
        // to fill: its image stays a reference seat the provider names.
        if (!imageUrl && !keepMentionsAsRefs && !hasFeature(resolvedProvider, "character-subjects")) {
          imageUrl = remaining[0]
          remaining = remaining.slice(1)
        }
        if (remaining.length > 0) {
          const existing = referenceImageUrls ?? []
          const merged: string[] = []
          const seen = new Set<string>()
          for (const u of existing) if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
          for (const u of remaining) if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
          referenceImageUrls = merged
        }
      }

      // VEO-specific generationType hint — derived from the wiring shape so
      // the worker doesn't have to inspect the resolved inputs itself.
      // The shared rule `videoRunSendsAsReferences` (`@nodaro/shared/models`)
      // reads every shape with pictures as a reference run, declared below or
      // not: the lengths counted for the run depend on it. Change the two together.
      // Reference mode is declared by the rule every builder of a video request
      // takes (`videoRunDeclaresReferenceMode`): a start frame the user wired
      // beside reference pictures declares nothing, so the runner seats the
      // pictures first and the frame after them, named in the prompt as the
      // opening frame, as a direct request's is (decided 2026-12-27). An end
      // frame standing in for a missing start frame is not a start frame here:
      // beside pictures it is still not used. The node's own reference mode
      // (`veoMode`) is read here beside wired reference pictures only, where it
      // keeps the run its pictures alone as before; a workflow run of this node
      // has never read it for any other wiring.
      let generationType: "TEXT_2_VIDEO" | "FIRST_AND_LAST_FRAMES_2_VIDEO" | "REFERENCE_2_VIDEO" | undefined
      if (!hasStart && !hasImageRef && !hasVideoRef) generationType = "TEXT_2_VIDEO"
      else if (hasStart && !!endFrameUrl) generationType = "FIRST_AND_LAST_FRAMES_2_VIDEO"
      else if (videoRunDeclaresReferenceMode({
        hasStartFrame: !!(resolvedInputs.startFrameUrl ?? resolvedInputs.imageUrl),
        referenceImageCount: wiredImageRefs?.length ?? 0,
        hasReferenceVideo: hasVideoRef,
        asksForReferenceMode: data.veoMode === "reference" && hasImageRef,
      })) generationType = "REFERENCE_2_VIDEO"

      // Vidu Q4's reference endpoint needs a prompt and an image: refused here,
      // before any jobs row or reservation (same rule as /v1/generate-video).
      assertViduQ4Inputs({
        provider: resolvedProvider,
        prompt: composedPrompt,
        hasStartFrame: !!imageUrl,
        referenceImageCount: referenceImageUrls?.length ?? 0,
        referenceAudioCount: resolvedInputs.referenceAudioUrls?.length ?? 0,
      })

      // Wired characters reach a `character-subjects` model (Kling 4.0) as
      // named subjects too — the same shared grouping the editor sends. The
      // character's seat in the image list stays: the provider runner turns
      // that seat into the subject's name.
      const gvCharacterReferences = hasFeature(resolvedProvider, "character-subjects")
        ? characterReferencesFromWired(
            expandWiredCharacterRefs(node.id, buildCtx),
            // A Character node's own clip makes it a video subject, on a model that takes one.
            videoCharacterVideoCap(resolvedProvider) > 0 && buildCtx?.nodes && buildCtx.edges
              ? wiredCharacterVideoUrls(node.id, buildCtx.nodes, buildCtx.edges)
              : undefined,
          ).slice(0, videoCharacterRefCap(resolvedProvider))
        : undefined
      // Video subjects (decided 2026-11-13): each character's clip is seated
      // among the reference videos — the rule /v1/generate-video's precheck
      // applies — so the duration gate, the reservation and the settlement
      // measure and price it as a reference video. Refused here, before any
      // jobs row or reservation, exactly as the route refuses it.
      const gvSeat = seatCharacterVideos({
        provider: resolvedProvider,
        referenceVideoUrls: resolvedInputs.referenceVideoUrls,
        characterReferences: gvCharacterReferences,
      })
      if (!gvSeat.ok) throw new Error(gvSeat.message)
      const gvReferenceVideoUrls = gvSeat.referenceVideoUrls as string[] | undefined
      const gvVideoSubjectSeats = (gvCharacterReferences ?? []).filter((c) => !!c.videoUrl && (gvReferenceVideoUrls ?? []).includes(c.videoUrl)).length

      // R5: the identifier already used `resolvedProvider` while the ui-fills
      // used the stored `provider` — a pre-existing disagreement. Both now read
      // `resolvedProvider`: it is the id whose catalog governs the request that
      // will actually run. Behaviour change, small but real, for the split-id
      // models (Grok Imagine 1, Wan 2.6/2.7) whose mode variants could declare
      // different lists. And the fill is what gets normalized, never raw
      // `data.*` — normalizing raw data would erase the fill (R5).
      // The pictures it sends: a ratio its model renders only from one
      // (Seedance 2.6's "adaptive", decided 2026-12-21) is judged on them.
      // A node naming no model runs the default one at its paired length (`gvSel`), as
      // the routes run it and the node's card shows it.
      const gvData = { ...data, duration: gvSel.duration }
      // Its clip's length and sound (a Kling 3.0 multi-shot run's shots): see the i2v note above.
      const gvClip = kling3NodeSettingsAsRun(resolvedProvider, gvData)
      const gvNorm = videoGenerationRunNorm(resolvedProvider, gvData, videoRequestSendsPicture({ imageUrl, endFrameUrl, referenceImageUrls }))
      if (gvNorm.adjustments.length > 0) {
        console.warn(
          `[payload-builder] ${node.id} (${resolvedProvider}): ` +
          videoGenerationRunNormLog(resolvedProvider, gvNorm.adjustments, data.referenceTaskType),
        )
      }
      const kling4Problem = kling4InputProblem({
        provider: resolvedProvider,
        durationSec: typeof gvNorm.duration === "number" ? gvNorm.duration : undefined,
        hasStartFrame: !!imageUrl,
        hasEndFrame: !!endFrameUrl,
        referenceImageCount: referenceImageUrls?.length ?? 0,
        // A video subject's clip seat is the subject (its portrait's seat
        // already counts it), not one more video.
        referenceVideoCount: (gvReferenceVideoUrls?.length ?? 0) - gvVideoSubjectSeats,
        referenceAudioCount: resolvedInputs.referenceAudioUrls?.length ?? 0,
        characterCount: 0,
      })
      if (kling4Problem) throw new Error(kling4Problem.message)
      // A resolution that takes a start frame only (Grok Imagine Video 1.5 at
      // 1080p): refused before the reservation, on the frames this run sends —
      // after a lone end frame has moved into the start slot (a start-only run).
      assertVideoStartFrameOnly({
        provider: resolvedProvider,
        resolution: gvNorm.resolution,
        durationSec: gvNorm.duration ?? gvSel.duration,
        startFrameUrl: imageUrl,
        endFrameUrl,
        inBetweenFrameUrls: referenceImageUrls,
      })
      // HDR at a size that does not render it (Kling 4.0 at 720p): refused
      // before the reservation, with the sentence the routes answer.
      const hdrProblem = videoHdrResolutionProblem(resolvedProvider, { resolution: gvNorm.resolution, dynamicRange: data.dynamicRange, nothingCharged: true })
      if (hdrProblem) throw new Error(hdrProblem.message)
      // A named 4K frame (`UHD`, `DCI`) on a model that does not list it:
      // refused before the reservation, with the sentence the routes answer —
      // never moved to another ratio (decided 2026-12-19).
      const frameProblem = videoNamedFrameProblem(resolvedProvider, data.aspectRatio, { nothingCharged: true })
      if (frameProblem) throw new Error(frameProblem.message)
      return videoGenerationResult(
        effectiveMode,
        {
          provider: resolvedProvider,
          duration: gvNorm.duration ?? (gvClip.duration as number | string | undefined),
          sound: (gvClip.sound ?? data.kling3Sound) as boolean | undefined,
          // `generateAudio` too: the same two audio fields the payload sends, read as
          // the provider runner reads them (videoAudioIntent).
          generateAudio: data.generateAudio as boolean | undefined,
          mode: effectiveMode,
          sizeOrMode: (data.mode ?? data.kling3Mode ?? data.videoSize) as string | undefined,
          resolution: gvNorm.resolution,
          // A soundtrack clip is a reference video by the time the run is
          // dispatched (node-executor applies lib/audio-soundtrack.ts); so is
          // a video subject's clip, seated above.
          // a video subject's clip moves the price only where the model
          // bills it as a reference video (on Kling 4.0 and Flash it does
          // not, decided 2026-11-14 — pricedReferenceVideoUrls).
          // The seated list holds every resolved reference video, so it alone
          // decides — a clip wired as a reference video AND a character's
          // clip goes as the character only, and is not priced.
          hasVideoRef: (pricedReferenceVideoUrls({ provider: resolvedProvider, referenceVideoUrls: gvReferenceVideoUrls, characterReferences: gvCharacterReferences })?.length ?? 0) > 0 || playsAudioSoundtrack(resolvedProvider, data, resolvedInputs.referenceAudioUrls),
        },
        {
          jobId,
          provider: resolvedProvider,
          prompt: composedPrompt,
          // Negative: typed ({label} resolved) + wired connected-negative both
          // emitted (composeNegative). The input-resolver dropped any referenced
          // / Inject-Negative-off source from resolvedInputs.negativePrompt.
          negativePrompt: composeNegative(resolveRefs(data.negativePrompt as string | undefined, refMap), resolvedInputs.negativePrompt) || undefined,
          imageUrl,            // swap-aware
          endFrameUrl,         // gated on having a startFrame to pair with
          referenceImageUrls,
          referenceVideoUrls: gvReferenceVideoUrls,
          videoTrimStart: data.videoTrimStart,
          videoTrimEnd: data.videoTrimEnd,
          referenceAudioUrls: resolvedInputs.referenceAudioUrls,
          // Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): the run is made to its first audio clip and
          // priced on that clip's measured length — node-executor measures it and re-prices the run before the hold.
          ...(isDrivingAudioRun(resolvedProvider, resolvedInputs.referenceAudioUrls?.length ?? 0) ? { drivingAudioPending: true } : {}),
          audioUrl: resolvedInputs.audioUrl,
          ...scene3DWarningsField({ references: gvScene3D, node, buildCtx, data, provider: resolvedProvider }),
          mode: data.mode ?? data.kling3Mode,
          cfgScale: data.cfgScale,
          // The length, sound, ratio, resolution, frame rate, draft, seed and
          // the web-search / NSFW switches: one builder with the estimates that
          // price this run (lib/video-run-levers.ts). Seedance 2 config pickers
          // render defaults in the UI without persisting them to data until the
          // user explicitly picks; its fills make the request match the UI.
          ...videoGenerationRunLevers(resolvedProvider, gvData, gvNorm),
          cameraFixed: data.cameraFixed,
          multiShot: data.multiShot,
          shots: data.shots,
          elements: data.elements,
          ...(gvCharacterReferences && gvCharacterReferences.length > 0 ? { characterReferences: gvCharacterReferences } : {}),
          keepOriginalSound: data.keepOriginalSound,
          // Only on an HDR run: the reservation prices its add-on from it, the runner sends it.
          ...(videoRunsHdr(resolvedProvider, data.dynamicRange) ? { dynamicRange: "hdr" } : {}),
          audioSoundtrack: data.audioSoundtrack,
          grokMode: data.grokMode,
          videoSize: data.videoSize,
          removeWatermark: data.removeWatermark,
          generationType,
          loopTrim: data.loopTrim,
          // Start/end frame handling. Read straight off the node (an unset node
          // sends nothing and the dispatch step applies the platform defaults),
          // and validated at the route's Zod on the canvas path — the two must
          // stay in step, which dag-parity pins.
          frameFit: data.frameFit as FrameFit | undefined,
          frameDelivery: data.frameDelivery as FrameDelivery | undefined,
          enableTranslation: data.enableTranslation,
          usageLogId,
        },
        data.referenceTaskType,
      )
    }

    // Replicate MMAudio — generates synchronized SFX/foley/ambient audio for a
    // video clip and merges it into the original. Three typed input handles:
    // `video` (required, the clip to score), `prompt` (text describing the
    // sound — text-prompt source or literal data field), `negative` (sounds
    // to suppress; defaults to "music" so MMAudio doesn't synthesize a
    // soundtrack instead of foley).
    //
    // `versions` (1-4) is the multi-take batch knob. The standalone route
    // (`POST /v1/video-sfx`) fans this out into N jobs rows up front; here in
    // the orchestrator we keep it in the payload so the worker layer can
    // honor it the same way the standalone route does once orchestrator-side
    // batching lands. node-executor creates ONE job per node — the worker
    // re-reads `input_data` from the row, so writing `versions` into the
    // payload propagates it via the input_data backfill in node-executor.
    case "video-sfx": {
      // Seed Audio 1.5: a soundtrack with speech, one take a run, its voices
      // from the Audio Refs handle. The executor checks and measures it
      // (lib/seed-audio-input.ts) and reserves the measured video's row.
      if (data.provider === SEED_AUDIO_V2A_ID) {
        const voices = resolvedInputs.referenceAudioUrls ?? []
        return {
          jobName: "video-sfx",
          queueName: "video-generation",
          modelIdentifier: SEED_AUDIO_V2A_ID,
          payload: {
            jobId,
            provider: SEED_AUDIO_V2A_ID,
            videoUrl: resolvedInputs.videoUrl ?? (data.videoUrl as string | undefined),
            // The deployment prompt policy, as the route applies it (kind "audio").
            prompt: seedAudioPolicedPrompt(applyPromptAffixes(resolvedInputs.prompt ?? (data.prompt as string | undefined), readPromptAffixes(data), refMap)),
            ...(voices.length > 0 ? { referenceAudioUrls: voices } : {}),
            ...(data.outputFormat === "wav" ? { outputFormat: "wav" } : {}),
            versions: 1,
            usageLogId,
          },
        }
      }
      return {
        jobName: "video-sfx",
        queueName: "video-generation",
        modelIdentifier: "replicate-mmaudio",
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl ?? (data.videoUrl as string | undefined),
          prompt: applyPromptAffixes(resolvedInputs.prompt ?? (data.prompt as string | undefined), readPromptAffixes(data), refMap),
          // `negative` handle takes precedence over the config field; default
          // to "music" so MMAudio synthesizes SFX/foley rather than a score
          // (mirrors the route's Zod default at `routes/video-sfx.ts:18`).
          negativePrompt:
            resolvedInputs.negativePrompt
            ?? (data.negativePrompt as string | undefined)
            ?? "music",
          cfgStrength: (data.cfgStrength as number | undefined) ?? 4.5,
          numSteps: (data.numSteps as number | undefined) ?? 25,
          seed: data.seed as number | undefined,
          versions: (data.versions as number | undefined) ?? 1,
          usageLogId,
        },
      }
    }

    case "social-search": {
      // Cloud-only: the private plugin runs the search. The orchestrated twin
      // of POST /v1/social-search — same job name, same request — built by the
      // ONE builder the editor's run uses. The query is the wired text when
      // there is one (a Text node, a List item under a fan-out), else the
      // node's own field. How many posts to pass on rides along untouched: the
      // plugin echoes it onto the job's output, where buildNodeOutputFromJobData
      // applies the picking rule. A person's picks are NOT sent: they belong to
      // the search they were picked from, and this run searches again (a node
      // that keeps its picks is frozen and never reaches this case) — the same
      // rule as the editor's run.
      const request = socialSearchRequestFromNode(data, resolvedInputs.overridePrompt ?? resolvedInputs.prompt)
      if (!request.query) {
        throw new Error("social-search: type a keyword or an account, or connect a text to the node's input")
      }
      return simpleResult("social-search", socialSearchCreditId(request.count ?? 20), {
        jobId,
        usageLogId,
        request,
        pick: { top: socialSearchPickTop(data.pickTop) },
        nodeId: node.id,
      })
    }

    case "video-analysis": {
      // Duration-bucketed pricing is a client-writable billing input, so the
      // reserved credit id is derived from the SAME 3-step resolution the route
      // uses (single source of truth — orchestrated runs bypass the route):
      //   1. resolvedInputs.videoDuration    — trusted upstream video metadata
      //   2. data.probedYoutube.durationSec  — ONLY when URL-bound to the
      //                                        effective youtubeUrl (exact match)
      //   3. unknown → <model>:600s ceiling  — the only silent-ceiling path
      // videoUrl wins over youtubeUrl (mirrors the video-analysis route, now in
      // @nodaroai/cloud-plugins), so a wired/config clip nulls youtubeUrl downstream.
      // The link itself: a post's link wired into the `video` handle, else the
      // node's own field.
      const videoUrl = resolvedInputs.videoUrl ?? (data.videoUrl as string | undefined)
      const youtubeUrl = videoUrl ? undefined : (resolvedInputs.videoPageUrl ?? (data.youtubeUrl as string | undefined))
      const probed = data.probedYoutube as { url: string; durationSec: number } | undefined
      const durationSec =
        resolvedInputs.videoDuration ??
        (youtubeUrl && probed && probed.url === youtubeUrl ? probed.durationSec : undefined)
      // Resolve the tier ("fast"/"pro") or raw model to the internal model
      // (default Smart); worker payload + credit id carry the resolved model.
      const model = resolveVideoAnalysisModel(data.llmModel as string | undefined)
      const creditId = buildVideoAnalysisCreditId(model, durationSec)
      return simpleResult("video-analysis", creditId, {
        jobId,
        videoUrl,
        youtubeUrl,
        llmModel: model,
        // best-of-N strategy — fail-safe narrowed: anything but the literal
        // "combine" is omitted (worker defaults to "choose").
        selectionMode: data.selectionMode === "combine" ? "combine" : undefined,
        // Cast-variations opt-in — same literal-true narrowing; omitted keeps
        // the plugin's pre-variations shape (route parity: the plugin route
        // narrows identically before enqueueing).
        variations: data.variations === true ? true : undefined,
        // Output language — same fail-safe narrowing, per lever: only a literal
        // true translates, so a stale truthy value in saved node data can never
        // silently flip an orchestrated run into English.
        translateSpeechToEnglish: data.translateSpeechToEnglish === true ? true : undefined,
        translateOnScreenTextToEnglish: data.translateOnScreenTextToEnglish === true ? true : undefined,
        analysisFocus: applyPromptAffixes(data.analysisFocus as string | undefined, readPromptAffixes(data), refMap),
        reservedCreditId: creditId,
        // nodeId echoes the route's payload key (node.id == the canvas node id the
        // route reads from req.body). workflowId is route-only — buildPayload has
        // no execution context and the worker consumes neither field.
        nodeId: node.id,
        usageLogId,
      })
    }

    case "content-recipe": {
      // Cloud-only: the private plugin runs it. The orchestrated twin of POST
      // /v1/content-recipe — same job name, same payload — so the route's
      // validation is repeated here (the plugin handler re-checks it too). The
      // material is the text on the `in` wire: a Video Analysis result's JSON,
      // a scraped post, a caption or transcript — or, under a fan-out, the
      // current item. The post link comes from the `link` wire, else the typed
      // field; it is cited, never fetched.
      const source = (resolvedInputs.overridePrompt ?? resolvedInputs.prompt ?? "").trim()
      if (!source) {
        throw new Error("content-recipe: connect a Video Analysis, a post or some text to the node's input")
      }
      const llmModel = effectiveContentModel("content-recipe", data.llmModel)
      const reasoningEffort = typeof data.reasoningEffort === "string" ? data.reasoningEffort : undefined
      const typedLink = typeof data.sourceUrl === "string" && data.sourceUrl.trim() ? data.sourceUrl.trim() : undefined
      const focus = typeof data.focus === "string" && data.focus.trim() ? data.focus.trim().slice(0, 2_000) : undefined
      return simpleResult("content-recipe", contentRecipeCreditId(llmModel, reasoningEffort), {
        jobId,
        usageLogId,
        source: source.slice(0, CONTENT_RECIPE_SOURCE_MAX),
        sourceUrl: resolvedInputs.sourceLink ?? typedLink,
        focus,
        llmModel,
        reasoningEffort,
        nodeId: node.id,
      })
    }

    case "content-ideas": {
      // Cloud-only, like content-recipe. Every recipe wired into `recipes` —
      // several Content Recipe nodes and/or one that ran once per post —
      // arrives folded on inputs.inputs (FAN_IN_TARGETS). The brand and the
      // language are fields (a `field-brand` wire was resolved into data).
      const recipes = (resolvedInputs.inputs ?? [])
        .filter((r): r is string => typeof r === "string" && r.trim() !== "")
        .slice(0, CONTENT_IDEAS_MAX_RECIPE_INPUTS)
      if (recipes.length === 0) {
        throw new Error("content-ideas: connect at least one Content Recipe to the Recipes input")
      }
      const count = clampContentIdeasCount(data.count)
      const llmModel = effectiveContentModel("content-ideas", data.llmModel)
      const reasoningEffort = typeof data.reasoningEffort === "string" ? data.reasoningEffort : undefined
      const brand = typeof data.brand === "string" && data.brand.trim() ? data.brand.trim().slice(0, CONTENT_IDEAS_BRAND_MAX) : undefined
      const language = typeof data.language === "string" && data.language.trim() ? data.language.trim().slice(0, CONTENT_IDEAS_LANGUAGE_MAX) : undefined
      return simpleResult("content-ideas", contentIdeasCreditId(count, llmModel, reasoningEffort), {
        jobId,
        usageLogId,
        recipes,
        brand,
        count,
        language,
        llmModel,
        reasoningEffort,
        nodeId: node.id,
        // On unless the node turned it off: lean on the user's own brand's results.
        ...(data.useBrandLessons === false ? { useBrandLessons: false } : {}),
      })
    }

    // Telegram Reply — Cloud-only: the private plugin sends. Everything wired
    // into `in` arrives folded on inputs.inputs (FAN_IN_TARGETS), so a run
    // sends ONE message; nothing wired falls back to the node's own text.
    // Node data says WHO writes (the owner's account or bot) and which of the
    // owner's chats; no chat is ever named here — a reply's chat comes from
    // the run itself, which the plugin reads host-side, never from a payload.
    case TELEGRAM_ACCOUNT_SEND_NODE_TYPE: {
      // An empty JSON value is nothing to say (a trigger wired straight in, run
      // with no message behind it, emits "{}") — never a message to send.
      const wired = (resolvedInputs.inputs ?? []).filter(
        (t): t is string => typeof t === "string" && t.trim() !== "" && t.trim() !== "{}" && t.trim() !== "[]",
      )
      const typed = typeof data.text === "string" ? data.text.trim() : ""
      const text = wired.length > 0 ? wired.map((t) => t.trim()).join("\n\n") : typed
      if (!text) throw new Error("telegram-account-send: connect the text to send, or write it in the node")
      const accountId = typeof data.accountId === "string" ? data.accountId.trim() : ""
      if (!accountId) throw new Error("telegram-account-send: pick your Telegram account in the node")
      const sendAs = telegramSendAsOf(data.sendAs)
      const connectionId = sendAs === "bot" && typeof data.connectionId === "string" && data.connectionId.trim() ? data.connectionId.trim() : undefined
      return simpleResult(TELEGRAM_ACCOUNT_SEND_NODE_TYPE, TELEGRAM_ACCOUNT_SEND_NODE_TYPE, {
        jobId,
        usageLogId,
        nodeId: node.id,
        sendAs,
        accountId,
        destination: telegramSendDestinationOf(data.destination),
        ...(connectionId ? { connectionId } : {}),
        // The plugin fits it to Telegram's limits; this only bounds the payload.
        text: text.slice(0, TELEGRAM_REPLY_PAYLOAD_MAX),
      })
    }

    // Edit Plan (podcast editing) — a transcript-driven cut / clip / chapter
    // planner. Cloud-EXCLUSIVE + relayed: this case builds the job the cloud
    // plugin worker (or the self-host relay) consumes, and reserves a duration-
    // bucketed credit id from the MASTER source's length. The reserve is a pre-run
    // gate; the plugin re-probes the master source on the cloud and applies the
    // credit id's bucket as a money-GATE (it refuses if the probed length exceeds
    // the reserved bucket), so an unknown duration here takes the ceiling bucket —
    // the safe over-reserve direction.
    case "edit-plan": {
      // An unknown mode fails the node BEFORE the reservation, in the words
      // every lane uses (decided 2026-10-06) — never planned as tighten. This
      // process loads no plugin, so it checks only that the mode is KNOWN; a
      // known mode the plugin has not declared is refused (and refunded) by the
      // worker's gate, and on a self-host by the relay's.
      const modeRefusal = editPlanModeRefusal(data.mode, KNOWN_EDIT_PLAN_MODES)
      if (modeRefusal) throw new Error(modeRefusal)
      const mode = parseEditPlanMode(data.mode) ?? "tighten"
      const tier = asEditPlanTier(data.planTier)
      // The plugin's coerceTranscript/coerceSilence read OBJECTS. Parse the
      // stringified json that arrives on the `transcript`/`silence` json handles
      // (transcribe / silence-detect stringify via getPrimaryOutput), or accept
      // an inline object on data.*. NEVER send a raw string — the plugin would
      // see zero timed words and 400 the run before it starts.
      const transcriptRaw = resolvedInputs.transcript ?? (data.transcript as unknown)
      const transcript = typeof transcriptRaw === "string" ? parseJsonOrUndefined(transcriptRaw) : transcriptRaw
      const silenceRaw = resolvedInputs.silence ?? (data.silence as unknown)
      const silence = typeof silenceRaw === "string" ? parseJsonOrUndefined(silenceRaw) : silenceRaw
      // sources: the wired media, ordered by the config-panel sourceOrder (listed
      // first, then unlisted in wire order — the combine-videos precedent; the
      // SAME order the single-node Run path applies), then annotated by the
      // node's per-source config table (role/speakers/offsetMs/kind override).
      // The source NODE id is the EdlSource id — minted once, never re-derived
      // (C1). Config wins over the producer-derived kind.
      const cfg = (data.sourceConfig as Record<string, {
        role?: string; speakers?: string[]; offsetMs?: number; kind?: "video" | "audio"
      }> | undefined) ?? {}
      const wiredRaw = resolvedInputs.editPlanSources ?? []
      const srcOrder = (data.sourceOrder as string[] | undefined) ?? []
      const wired = srcOrder.length
        ? [
            ...srcOrder.flatMap((nid) => wiredRaw.filter((w) => w.nodeId === nid)),
            ...wiredRaw.filter((w) => !srcOrder.includes(w.nodeId)),
          ]
        : wiredRaw
      const sources = wired.map((row) => {
        const c = cfg[row.nodeId] ?? {}
        const src: Record<string, unknown> = {
          id: row.nodeId,
          url: row.url,
          kind: editPlanSourceKind(c.kind, row.kind),
        }
        if (typeof c.role === "string" && c.role) src.role = c.role
        if (Array.isArray(c.speakers) && c.speakers.length > 0) {
          src.speakers = c.speakers.filter((s) => typeof s === "string")
        }
        if (typeof c.offsetMs === "number" && Number.isFinite(c.offsetMs)) src.offsetMs = c.offsetMs
        return src
      })
      // Fail fast — the orchestrated path bypasses the /v1/edit-plan shim Zod, so
      // without these a mis-wired node reserves the ceiling, enqueues, relays, and
      // the cloud 400s `empty_transcript` / rejects empty sources — a paid round
      // trip to a certain failure. Mirror of the two frontend refusals (parity
      // with apply-edl's validateEffectiveEdl-throws-before-reserve contract).
      if (transcript === undefined || transcript === null) {
        throw new Error("edit-plan: connect a transcript to the Transcript input")
      }
      if (sources.length === 0) {
        throw new Error("edit-plan: connect the recording's media to the Sources input")
      }
      // B4 (decided 2026-09-25): audio-sync's offsets (when wired) onto the
      // sources, the master's own offset, and the transcript's clock — checked
      // HERE, before the reserve, so a plan that would render out of sync fails
      // before charging. One rule for every caller: resolveEditPlanSources.
      const planned = resolveEditPlanSources(sources as Array<AudioSyncOffsetSource & Record<string, unknown>>, {
        offsets: resolvedInputs.editPlanOffsets,
        transcriptSourceId: resolvedInputs.editPlanTranscriptOrigin,
      })
      if (!planned.ok) {
        const labelOf = (id: string) => wired.find((w) => w.nodeId === id)?.label ?? id
        throw new Error(`edit-plan: ${planned.issues.map((i) => describeAudioSyncOffsetIssue(i, labelOf)).join("; ")}`)
      }
      // Stamp the transcript's recording so the plugin's own clock guard sees it.
      const plannedTranscript = planned.transcriptSourceId && typeof transcript === "object"
        ? { ...(transcript as Record<string, unknown>), sourceId: planned.transcriptSourceId }
        : transcript
      // Reserve on the MASTER source's duration: the declared role:"master-audio"
      // source, else the first source (mirrors the plugin's masterProbeSource).
      // `masterRow.duration` is populated by input-resolver from the source node's
      // own data (video `duration`, upload-audio `metadata.durationSeconds`). A
      // URL/youtube master (`reference-audio`, direct-URL) carries its length in
      // NEITHER — its length isn't known until the audio is fetched — so it would
      // otherwise reserve the 180-minute ceiling (`edit-plan:<mode>:<tier>:180m`),
      // a ~3-6× overbill on a normal episode (incident: a 59.4-min standard
      // tighten reserved the 180m base 720 → 793 charged at a 10% markup, vs the
      // correct 60m base 240 → 264). Fall back to the TRANSCRIPT's own clock: it
      // is a REQUIRED input (thrown for above) and the timing map of this same
      // master, so its last word's endMs buckets a 59.4-min episode to 60m. Only
      // a truly underivable duration (no source length AND an empty transcript)
      // takes the ceiling — the safe over-reserve direction. The cloud plugin
      // re-probes the master and money-GATES (refuses, never overcharges) if the
      // probed length exceeds the reserved bucket, so an under-bucketed reserve
      // fails honestly rather than undercharging.
      const masterRow =
        wired.find((row) => cfg[row.nodeId]?.role === "master-audio") ?? wired[0]
      const recordedDurationSec = masterRow?.duration ?? undefined
      const masterDurationSec = recordedDurationSec ?? transcriptDurationSec(transcript)
      // Per started minute when the plugin charges that way (decided
      // 2026-10-07), else the step — the same builder the estimates use. Only
      // on a length RECORDED on the master (review round F4): the transcript's
      // last word is a lower bound (trailing music and silence are not
      // transcribed), so its started minutes can sit under the file's length
      // and the plugin, which re-probes it, refuses a reserve more than 3 s
      // short. That basis keeps the step, which absorbs the tail. The
      // executor's probe of the master (`computeEditPlanReserveId`) still
      // replaces either id with the exact started minutes when it succeeds.
      const perMinute = buildCtx?.editPlanPerMinute === true && recordedDurationSec !== undefined
      const creditId = editPlanReserveCreditId(mode, tier, masterDurationSec, perMinute)
      return simpleResult("edit-plan", creditId, {
        jobId,
        mode,
        planTier: tier,
        transcript: plannedTranscript,
        silence,
        sources: planned.sources,
        instructions: applyPromptAffixes(data.instructions as string | undefined, readPromptAffixes(data), refMap),
        styleGuide: typeof data.styleGuide === "string" ? data.styleGuide : undefined,
        // Clamped to the request schema's own [1, 50]: the orchestrated path
        // bypasses the route's Zod, and an unbounded count fans out unbounded renders.
        count: mode === "clips" ? clampEditPlanClipCount(data.count) : undefined,
        targetDurationSec: mode === "clips" && typeof data.targetDurationSec === "number" ? data.targetDurationSec : undefined,
        targetAspect: typeof data.targetAspect === "string" ? data.targetAspect : undefined,
        platform: typeof data.platform === "string" ? data.platform : undefined,
        reservedCreditId: creditId,
        nodeId: node.id,
        usageLogId,
      })
    }

    // Camera Switch (podcast B5, decided 2026-10-03) — WHO is on screen, from
    // who is speaking. Cloud-EXCLUSIVE + relayed; flat price. The edit and the
    // transcript arrive stringified on their json handles. Refused HERE, before
    // the reserve: no edit, no transcript, and a transcript with no speaker
    // labels ("turn on speaker detection"). The speaker table is the node's,
    // pre-filled by order for any speaker the person has not set — the same
    // pre-fill the settings panel shows.
    case "camera-switch": {
      const edlRaw = resolvedInputs.edl ?? (data.edl as unknown)
      const edl = typeof edlRaw === "string" ? parseJsonOrUndefined(edlRaw) : edlRaw
      const transcriptRaw = resolvedInputs.transcript ?? (data.transcript as unknown)
      const transcript = typeof transcriptRaw === "string" ? parseJsonOrUndefined(transcriptRaw) : transcriptRaw
      if (!edl || typeof edl !== "object") throw new Error("camera-switch: connect an edit (Edit Plan's EDL) to the EDL input")
      if (!transcript || typeof transcript !== "object") throw new Error("camera-switch: connect a transcript to the Transcript input")
      // The route's 400 invalid_edl, checked here so nothing is reserved for an
      // edit the plugin would refuse (a clip set, a chapters plan, an output-clock EDL).
      const edlProblem = cameraSwitchEdlProblem(edl)
      if (edlProblem) throw new Error(edlProblem)
      if (transcriptSpeakerLabels(transcript).length === 0) {
        throw new Error("camera-switch: the transcript has no speaker labels — turn on speaker detection in Transcribe so it can tell who is talking")
      }
      // A wired Speaker Map that produced nothing, or is not one, is refused (unwired: no change).
      const speakerMapProblem = cameraSwitchSpeakerMapProblem(resolvedInputs.speakerMapResult)
      if (speakerMapProblem) throw new Error(cameraSwitchSpeakerMapProblemText(speakerMapProblem))
      return simpleResult("camera-switch", CAMERA_SWITCH_CREDIT_ID, {
        jobId,
        edl,
        transcript,
        ...cameraSwitchSettingsPayload(data as CameraSwitchNodeSettings, edl, transcript, { speakerMap: resolvedInputs.speakerMapResult }),
        reservedCreditId: CAMERA_SWITCH_CREDIT_ID,
        nodeId: node.id,
        usageLogId,
      })
    }

    // AI Audit — re-watches a clip against an analysis and returns the CORRECTED
    // analysis (`json`) plus its disclosure `report`. Sibling of video-analysis
    // above and priced off the SAME duration-bucket ladder, but the family comes
    // from whether an analysis was provided rather than from a model pick.
    case "video-audit": {
      // The clip is mandatory — the audit re-WATCHES the footage, and there is
      // no YouTube alternative on this node (unlike video-analysis). Fail fast
      // (mirrors reference-sheet's `entity_not_ready` and the frontend's
      // "connect a video to audit" refusal) so the orchestrator deletes the
      // pending job row and never reserves credits for a run that can't work.
      const videoUrl = resolvedInputs.videoUrl ?? (data.videoUrl as string | undefined)
      if (!videoUrl) {
        throw codedMediaRefusal("video_required", "connect a video to the AI Audit node")
      }
      // The upstream analysis, resolved by input-resolver's `analysis`-handle
      // interceptor (a video-analysis OR video-audit source — an audited
      // analysis is still an analysis). Passed through VERBATIM: the plugin
      // parses it with the canonical schema. `undefined` is meaningful — it is
      // what selects the auto family, so it is never coerced to null/{}.
      const analysis = resolvedInputs.analysis
      // Wired but unresolved (the upstream analysis has neither a live result
      // nor a saved one): refusing beats running. Running would SILENTLY bill
      // the auto family — strictly more than the price the canvas badge, the
      // workflow total and the run-confirm dialog all quoted from that same
      // wired edge. Same rule, same reason as the frontend executor's refusal.
      if (analysis === undefined && videoAuditAnalysisWired(node.id, buildCtx?.edges)) {
        throw new Error(
          "analysis_not_ready: the connected analysis has no result yet — run it first, or disconnect it to let the AI Audit node analyse the clip itself",
        )
      }
      // Duration → credit bucket. Same trust order as video-analysis minus its
      // YouTube leg (this node has no youtubeUrl):
      //   1. resolvedInputs.videoDuration     — trusted upstream video metadata
      //   2. data.probedVideo.durationSec     — ONLY when URL-bound to the
      //                                         effective videoUrl (exact match),
      //                                         the node's own documented trust
      //                                         rule and the value the canvas
      //                                         badge quotes from
      //   3. unknown → the 600s ceiling composite (buildVideoAuditCreditId's own
      //      fallback — over-reserves, never under)
      const probed = data.probedVideo as { url: string; durationSec: number } | undefined
      const durationSec =
        resolvedInputs.videoDuration ??
        (probed && probed.url === videoUrl ? probed.durationSec : undefined)
      // ONE rule for the family, shared with the frontend badge/estimate:
      // analysis present → `video-audit:<bucket>s`, absent → `video-audit:auto:<bucket>s`.
      const creditId = buildVideoAuditCreditId({ analysisProvided: analysis !== undefined, durationSec })
      return simpleResult("video-audit", creditId, {
        jobId,
        videoUrl,
        // Omitted (not `undefined`) when nothing resolved — the wire shape must
        // mean exactly what the graph meant, since the plugin's family switch
        // keys off presence.
        ...(analysis !== undefined ? { analysis } : {}),
        reservedCreditId: creditId,
        // nodeId echoes the route's payload key (node.id == the canvas node id
        // the route reads from req.body); the worker consumes neither it nor a
        // workflowId, but keeping it matches the video-analysis payload shape.
        nodeId: node.id,
        usageLogId,
      })
    }

    case "reference-sheet": {
      // Compose-only: resolve the connected entity's (kind, DB id) by walking the
      // incoming edge. The worker (`workers/handlers/reference-sheet.ts`) reads
      // job.data.{type, skin, flavour, entityKind, entityDbId} — `type` is the
      // SHEET type (data.type), NOT the queue discriminator (`jobName`). Keys here
      // MUST match the route's `videoQueue.add("reference-sheet", { ...body })`
      // shape so workflow-run + single-node Run hit the same handler.
      const { entityKind, entityDbId } = resolveSheetEntity(node.id, buildCtx)
      // Compose-only nodes have no raw-image path in a workflow run — the only
      // valid source is a SAVED upstream entity. An unsaved/unwired entity
      // resolves to an empty DbId; fail fast (spec §13 `entity_not_ready`) so the
      // orchestrator deletes the pending job and never reserves the assembly fee,
      // instead of the worker defaulting entityKind to "character" and composing a
      // blank, credit-charged sheet. Single-node Run guards the same case in
      // execute-node.ts ("Connect a character/object/location with a main image").
      if (!entityKind || !entityDbId) {
        throw new Error("entity_not_ready")
      }
      return {
        jobName: "reference-sheet",
        queueName: "video-generation",
        // Flavour-aware so a motion sheet reserves the same id the route's
        // single-node path uses (`sheetCreditId` in routes/reference-sheet.ts):
        // motion → 6cr assembly, still → 4cr. Resolving different ids at the two
        // sites would under-bill workflow runs (was hardcoded to the still id).
        // Shared single source of truth (mirrors the route + node display).
        modelIdentifier: referenceSheetCreditId(data.flavour as { outputFormat?: string } | undefined),
        payload: {
          jobId,
          type: data.type,
          skin: data.skin,
          flavour: data.flavour,
          entityKind,
          entityDbId,
          usageLogId,
        },
      }
    }

    case "video-to-video": {
      // A node that stores no model runs the default (Seedance 2.5 edit).
      const v2vProvider = videoToVideoProviderOf(data.provider)
      // A Video Remake engine is a named choice of the REST route, which only quotes it: never a node's model.
      assertNoVideoRemakeEngineOnNode(v2vProvider, nodeLabel)
      // Resolve @-mentions in the v2v prompt. v2v has only a single
      // `referenceImageUrl` slot — when an upstream ref image is wired we
      // keep it; otherwise the first resolved mention URL fills it. Extra
      // mention URLs beyond slot 0 are dropped: v2v providers (Wan 2.6 et al)
      // accept exactly one reference image and silently ignore the rest, so
      // there's no payload key to plumb them into. Prompt token replacement
      // still happens so the LLM sees the character names regardless.
      // The two lanes' mention steps, read by the fold's limit below and run on
      // its result: the Seedance edit lane frames the prompt in the edit
      // instruction first, the plain lane resolves it as written.
      const resolveEditMentions = (body: string | undefined) => resolveVideoPromptMentions(buildSeedanceVideoEditPrompt(body), node.id, buildCtx, readExtraRefs(data), {
        referenceOrder: readStringArray(data.referenceOrder),
        suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
        imageRefCount: countRefModalityEdges(node.id, "image", buildCtx),
        videoRefCount: 1,
        audioRefCount: countRefModalityEdges(node.id, "audio", buildCtx),
      })
      // `{image:N}` token resolution — see i2v note. Mirrors the FE v2v run
      // (execute-node.ts: `v2vProviderSupportsRefs` gate). Wan 2.6 et al. are
      // non-ref → 0 → bare-label (the FE strips for the same case).
      const v2vSupportsRefs = !!v2vProvider && hasFeature(v2vProvider, "reference-image")
      const resolveV2vMentions = (body: string | undefined) => resolveVideoPromptMentions(body, node.id, buildCtx, readExtraRefs(data), {
        referenceOrder: readStringArray(data.referenceOrder),
        suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
        imageRefCount: v2vSupportsRefs ? countRefModalityEdges(node.id, "image", buildCtx) : 0,
        videoRefCount: v2vSupportsRefs ? countRefModalityEdges(node.id, "video", buildCtx) : 0,
        audioRefCount: v2vSupportsRefs ? countRefModalityEdges(node.id, "audio", buildCtx) : 0,
      })
      const v2vEdit = isSeedanceVideoEditProvider(v2vProvider)
      const v2vNegative = resolvedInputs.negativePrompt || (data.negativePrompt as string | undefined)
      // Bullet consumer (stamps character elements onto the video ref) → exclude here.
      let v2vPrompt = foldWiredVideoPrompt({
        rawPrompt: promptFor("video-to-video"),
        nodeId: node.id,
        buildCtx,
        excludeCharacterElements: true,
        // The model's limit, measured on the prompt the lane's mention step
        // hands the worker (the edit lane sends no negative prompt).
        cap: videoPromptCeilingFor(v2vProvider, v2vEdit ? undefined : v2vNegative),
        frame: (body) => (v2vEdit ? resolveEditMentions(body) : resolveV2vMentions(body)).prompt,
      })
      // Seedance edits a REFERENCE video — there is no v2v endpoint for it — so
      // this node's Seedance lane is a `text-to-video` job in edit shape, riding
      // the one Seedance reference-video lane (clip bounds, unit×(input+output)
      // reservation, measured settlement, edit-mode retry, reconcile recovery).
      // The source clip is reference video 1, which is what `{video:1}` in the
      // edit instruction resolves against. Mirrors the FE run (execute-node.ts).
      if (v2vEdit) {
        // An edit needs an instruction, as the route refuses one without (and
        // so does the editor): the bare "edit @video_1 as follows:" frame would
        // run, and charge for, an edit of nothing.
        if (!v2vPrompt?.trim()) {
          const err = new Error(`prompt_required: node "${nodeLabel}" needs a prompt saying what to change in the clip.`) as Error & { code?: string }
          err.code = "prompt_required"
          throw err
        }
        const editVideoUrl = (resolvedInputs.videoUrl || data.videoUrl) as string | undefined
        const editMention = resolveEditMentions(v2vPrompt)
        const wiredImages = typeof resolvedInputs.referenceImageUrls === "string"
          ? [resolvedInputs.referenceImageUrls]
          : Array.isArray(resolvedInputs.referenceImageUrls) ? (resolvedInputs.referenceImageUrls as string[]) : []
        const editImageUrls = [...wiredImages, ...editMention.additionalUrls.filter((u) => !wiredImages.includes(u))]
        // The edit shape (Auto length, adaptive ratio), the node's one
        // resolution field and its draft toggle, and the REQUESTED edit task
        // type (the executor resolves it once the clip is measured,
        // lib/seedance-task-type-stamp.ts): ONE builder, shared with the
        // server's estimates of this run (lib/video-run-levers.ts).
        const edit = seedanceVideoEditRun(data)!
        return {
          jobName: "text-to-video",
          queueName: "video-generation",
          // ONE builder, shared with the pre-run estimator and both FE quote
          // sites — a quote that disagrees with this reserve is the documented
          // price_not_configured / blank-pill trap.
          modelIdentifier: edit.modelIdentifier,
          payload: {
            jobId,
            prompt: editMention.prompt,
            ...edit.levers,
            referenceVideoUrls: editVideoUrl ? [editVideoUrl] : undefined,
            referenceImageUrls: editImageUrls.length > 0 ? editImageUrls : undefined,
            referenceAudioUrls: resolvedInputs.referenceAudioUrls,
            usageLogId,
          },
        }
      }
      const v2vMention = resolveV2vMentions(v2vPrompt)
      v2vPrompt = v2vMention.prompt
      const v2vUpstreamRef = (typeof resolvedInputs.referenceImageUrls === "string"
        ? resolvedInputs.referenceImageUrls
        : Array.isArray(resolvedInputs.referenceImageUrls)
          ? resolvedInputs.referenceImageUrls[0]
          : undefined) as string | undefined
      const v2vReferenceImageUrl = v2vUpstreamRef ?? v2vMention.additionalUrls[0]
      // HappyHorse Edit and Wan 2.7 VideoEdit are priced by the length of their
      // clip (decided 2026-11-18): the run reads the clip before it reserves
      // (`stampVideoToVideoClipInput`, node-executor) and reserves the row that
      // length chose. Until then the id is the model's rate row.
      // HappyHorse Edit sends the size it is priced at: 720p unless 1080p is named.
      const v2vResolution = videoToVideoSentResolution(v2vProvider, data.v2vResolution)
      // Wan 2.6 and Wan 2.6 Flash are priced by the length, resolution and audio they are sent with.
      const v2vWan = wanRun(v2vProvider, "video-to-video", { duration: data.v2vDuration, resolution: v2vResolution, audio: data.audio })
      const v2vModelId = isClipPricedV2vProvider(v2vProvider)
        ? videoToVideoClipRateOf(v2vProvider, v2vResolution)!.rateId
        : v2vWan?.creditId ?? v2vProvider
      return {
        jobName: "video-to-video",
        queueName: "video-generation",
        modelIdentifier: v2vModelId,
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          prompt: v2vPrompt,
          provider: v2vProvider,
          duration: v2vWan ? String(v2vWan.durationSec) : data.v2vDuration as string | undefined,
          resolution: v2vWan?.resolution ?? v2vResolution,
          audio: v2vWan?.audio ?? data.audio as boolean | undefined,
          multiShots: data.multiShots as boolean | undefined,
          aspectRatio: data.aspectRatio as string | undefined,
          seed: data.seed as number | undefined,
          referenceImageUrl: v2vReferenceImageUrl,
          negativePrompt: v2vNegative,
          videoEditDuration: data.videoEditDuration as string | undefined,
          audioSetting: data.audioSetting as string | undefined,
          promptExtend: data.promptExtend as boolean | undefined,
          usageLogId,
        },
      }
    }

    case "switchx": {
      const sxPrompt = (() => {
        let p: string | undefined = promptFor("switchx")
        const identityClause = collectIdentityLockClause(node.id, buildCtx)
        if (identityClause) p = p ? `${p} ${identityClause}` : identityClause
        return p
      })()
      // SwitchX has no ref-capable token mode — the FE run ALWAYS strips
      // `{image:N}` here (execute-node.ts: unconditional `stripVideoImageTokens`).
      // Mirror that with a flat 0 (always bare-label), independent of provider.
      const sxMention = resolveVideoPromptMentions(sxPrompt, node.id, buildCtx, readExtraRefs(data), {
        referenceOrder: readStringArray(data.referenceOrder),
        suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
        imageRefCount: 0,
        videoRefCount: 0,
        audioRefCount: 0,
      })
      const sxUpstreamRef = (typeof resolvedInputs.referenceImageUrls === "string"
        ? resolvedInputs.referenceImageUrls
        : Array.isArray(resolvedInputs.referenceImageUrls)
          ? resolvedInputs.referenceImageUrls[0]
          : undefined) as string | undefined
      const sxMaxRes = switchXMaxResolutionOf(data as Record<string, unknown>)
      return {
        jobName: "switchx",
        queueName: "video-generation",
        // No ffprobe in the orchestrator path → reserve the worst-case frame tier
        // for the resolution: the id every estimate quotes (`switchXQuoteCreditId`). Over-reserve is safe.
        modelIdentifier: switchXQuoteCreditId(data as Record<string, unknown>),
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          referenceImageUrl: sxUpstreamRef ?? sxMention.additionalUrls[0],
          prompt: sxMention.prompt,
          alphaMode: (data.alphaMode as string) ?? "auto",
          maskUrl: (resolvedInputs.maskUrl as string | undefined) ?? (data.maskUrl as string | undefined),
          alphaKeyframeIndex: data.alphaKeyframeIndex as number | undefined,
          maxResolution: sxMaxRes,
          seed: data.seed as number | undefined,
          usageLogId,
        },
      }
    }

    case "generate-mask": {
      return {
        jobName: "generate-mask",
        queueName: "video-generation",
        modelIdentifier: "generate-mask",
        payload: {
          jobId,
          imageUrl: resolvedInputs.imageUrl || (data.generatedImageUrl as string | undefined),
          prompt: applyPromptAffixes(data.prompt as string | undefined, readPromptAffixes(data), refMap) as string,
          threshold: (data.threshold as number | undefined) ?? 0.3,
          usageLogId,
        },
      }
    }

    case "video-mask": {
      // Priced per clip length: node-executor measures the clip and stamps
      // the row (`stampVideoMaskLength`) before the reservation. The route's
      // Zod is never met on this path, so its rules are applied here: a blank
      // prompt is refused (a throw lands before any reservation, like the
      // route's 400) and the threshold is held to the model's range.
      const maskPrompt = (resolvedInputs.prompt?.trim() || (typeof data.prompt === "string" ? data.prompt.trim() : "")) || undefined
      if (!maskPrompt) throw new Error("Video Mask: no prompt — describe what to track (e.g. \"the dancer\")")
      const rawThreshold = typeof data.threshold === "number" && Number.isFinite(data.threshold) ? data.threshold : VIDEO_MASK_LIMITS.THRESHOLD_DEFAULT
      // The route's empty-band 400: both size cuts set with min above max keeps nothing.
      const sizeCut = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0)
      const minCut = sizeCut(data.minSubjectHeightPct, VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MAX)
      const maxCut = sizeCut(data.maxSubjectHeightPct, VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MAX)
      if (minCut > 0 && maxCut > 0 && minCut > maxCut) {
        throw new Error(`Video Mask: "Ignore subjects smaller than" (${minCut}%) is above "Ignore subjects larger than" (${maxCut}%) — no subject could be kept`)
      }
      return {
        jobName: "video-mask",
        queueName: "video-generation",
        modelIdentifier: "video-mask",
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl ?? (data.videoUrl as string | undefined),
          prompt: applyPromptAffixes(maskPrompt, readPromptAffixes(data), refMap),
          threshold: Math.min(VIDEO_MASK_LIMITS.THRESHOLD_MAX, Math.max(VIDEO_MASK_LIMITS.THRESHOLD_MIN, rawThreshold)),
          provider: resolveVideoMaskProvider(data.provider),
          holdLastMask: data.holdLastMask === true,
          minSubjectHeightPct: minCut,
          maxSubjectHeightPct: maxCut,
          // The worker's own reading of a zone (margins clamped to 0–49, all 0 = null = off).
          zone: resolveVideoMaskZone(data.zone),
          perShot: data.perShot === true,
          // The worker's own reading: 0 (off) unless a positive number, clamped to 1–10 s.
          redetectEverySec: resolveVideoMaskRedetectSec(data.redetectEverySec),
          usageLogId,
        },
      }
    }

    case "mask-composite":
      return ffmpegResult("mask-composite", {
        jobId,
        // The same keys, and the same `||`, as its REQUIRED_MEDIA_INPUTS row: a
        // value that passes the guard is the value sent. Pixelate / blur / solid take
        // no foreground (a wired one is ignored), so none is sent.
        ...(maskCompositeUsesForeground(maskCompositeFillOf(data))
          ? { foregroundUrl: resolvedInputs.videoUrl || (data.videoUrl as string | undefined) }
          : {}),
        backgroundUrl: resolvedInputs.backgroundVideoUrl || (data.backgroundVideoUrl as string | undefined),
        maskUrl: resolvedInputs.maskUrl || (data.maskUrl as string | undefined),
        ...resolveMaskCompositeSettings(data),
        usageLogId,
      })

    case "face-swap": {
      return {
        jobName: "face-swap",
        queueName: "video-generation",
        modelIdentifier: "roop-face-swap",
        payload: {
          jobId,
          faceImageUrl: resolvedInputs.faceImageUrl || data.faceImageUrl,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          provider: (data.provider as string) ?? "roop",
          usageLogId,
        },
      }
    }

    case "lip-sync": {
      const provider = (data.provider as string) ?? "kling-avatar"
      // A retired Lip Sync model on a saved or imported node: refused with the
      // route's sentence before the credit id is built (the node keeps its
      // model; another is the person's choice, never ours).
      const retiredLipSync = retiredLipSyncProviderMessage(provider)
      if (retiredLipSync) throw new Error(retiredLipSync)
      // `1440p` on a model that does not render it (any but LTX 2.5 Fast): the route's refusal, before the hold.
      const resolutionRefusal = lipSyncResolutionRefusal(provider, data.resolution)
      if (resolutionRefusal) throw new Error(resolutionRefusal)
      // A model charged per second of its audio at a rate (OmniHuman 2.0)
      // reserves on its one-second row; the run measures the audio before the
      // hold (`stampLipSyncInputs`) and multiplies it by the billed seconds
      // (`computeLipSyncRateCreditOverride`). It takes none of the levers it
      // does not take — a resolution, fast mode or seed a node kept from
      // another model is dropped here, as the route drops it.
      // An audio-to-video model (LTX 2.5 Fast, decided 2026-11-23): Generate Video's audio-to-video run with
      // the portrait as its start frame. Marked for the executor, which reads the voice and prices the run
      // before the hold (`stampDrivingAudioRun`, the route's own rule); held provisionally at the longest
      // clip it can be. A portrait is required and a video face input refused, here, before anything is held.
      if (isDrivingAudioLipSyncProvider(provider)) {
        const portrait = resolvedInputs.imageUrl || data.imageUrl
        const faceVideo = resolvedInputs.videoUrl || data.videoUrl
        if (!portrait || faceVideo) {
          throw new Error(`${MODEL_CATALOG[provider]?.label ?? provider} makes a talking clip from a portrait image and a voice line; it takes no video. Nothing was charged.`)
        }
        const voice = resolvedInputs.audioUrl || data.audioUrl
        const sentResolution = drivingAudioLipSyncResolution(provider, data.resolution)
        return {
          jobName: "lip-sync",
          queueName: "video-generation",
          modelIdentifier: drivingAudioQuoteId({ provider, resolution: sentResolution, audioSec: undefined }),
          payload: {
            jobId,
            imageUrl: portrait,
            audioUrl: voice,
            prompt: applyPromptAffixes((resolvedInputs.prompt || data.prompt) as string | undefined, readPromptAffixes(data), refMap) || "A person talking naturally",
            provider,
            resolution: sentResolution,
            referenceAudioUrls: voice ? [voice] : [],
            drivingAudioPending: true,
            seed: data.seed,
            usageLogId,
          },
        }
      }
      const audioRate = lipSyncAudioRateOf(provider, data.resolution)
      if (audioRate) {
        const levers = withoutLipSyncLeversNotTaken(provider, { resolution: data.resolution, seed: data.seed, fastMode: data.fastMode })
        return {
          jobName: "lip-sync",
          queueName: "video-generation",
          modelIdentifier: audioRate.rateId,
          payload: {
            jobId,
            imageUrl: resolvedInputs.imageUrl || data.imageUrl,
            videoUrl: resolvedInputs.videoUrl || data.videoUrl,
            audioUrl: resolvedInputs.audioUrl || data.audioUrl,
            prompt: applyPromptAffixes((resolvedInputs.prompt || data.prompt) as string | undefined, readPromptAffixes(data), refMap) || (provider === "longcat-avatar-1-6" ? undefined : "A person talking naturally"),
            provider,
            resolution: levers.resolution,
            seed: levers.seed,
            usageLogId,
          },
        }
      }
      // infinitalk is tier-priced by resolution. A model priced by a length
      // BUCKET (kling-avatar(-pro), omnihuman-1-5, the dubbing models) reserves
      // the bucket of the audio the run measures before the hold
      // (`stampLipSyncInputs`, then `lipSyncBucketReserveId` — the route's own
      // row for that audio), never a length the node carries (decided
      // 2026-11-13: a browser's reading, or none — the bare row then held
      // ~14 s of Kling AI Avatar whatever the audio's length). The node's
      // length rides the payload as before, read for no price: the stamp
      // replaces it with the measured one for a bucketed model.
      // The Seedance 2 family: its plain 8-second row at the resolution the run
      // sends (decided 2026-11-16; `seedanceLipSyncCreditId`, the route's own).
      // MiniMax Hailuo 3 holds `minimax-h3:8s`, the route's row (decided 2026-11-16).
      const lipSyncIdentifier = referenceAudioLipSyncCreditId(provider, data.resolution)
        ?? (provider === "infinitalk" ? infinitalkCreditId(data.resolution) : provider)
      return {
        jobName: "lip-sync",
        queueName: "video-generation",
        modelIdentifier: lipSyncIdentifier,
        payload: {
          jobId,
          imageUrl: resolvedInputs.imageUrl || data.imageUrl,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          audioUrl: resolvedInputs.audioUrl || data.audioUrl,
          prompt: applyPromptAffixes((resolvedInputs.prompt || data.prompt) as string | undefined, readPromptAffixes(data), refMap) || "A person talking naturally",
          provider,
          // One reading with the server's estimates of this run (lib/video-run-levers.ts).
          resolution: lipSyncRunResolution(provider, data.resolution),
          audioDurationSec: typeof data.audioDurationSec === "number" ? data.audioDurationSec : undefined,
          guidanceScale: data.guidanceScale,
          inferenceSteps: data.inferenceSteps,
          seed: data.seed,
          pads: data.pads,
          smooth: data.smooth,
          fps: data.fps,
          resizeFactor: data.resizeFactor,
          enhancer: data.enhancer,
          preprocess: data.preprocess,
          still: data.still,
          poseStyle: data.poseStyle,
          expressionScale: data.expressionScale,
          enableDynamicDuration: data.enableDynamicDuration,
          disableMusicTrack: data.disableMusicTrack,
          enableSpeechEnhancement: data.enableSpeechEnhancement,
          syncMode: data.syncMode,
          temperature: data.temperature,
          activeSpeaker: data.activeSpeaker,
          // Volcengine video-to-video dubbing
          mode: data.mode,
          separateVocal: data.separateVocal,
          openScenedet: data.openScenedet,
          alignAudio: data.alignAudio,
          alignAudioReverse: data.alignAudioReverse,
          templStartSeconds: data.templStartSeconds,
          usageLogId,
        },
      }
    }

    case "speech-to-video": {
      // What the run sends and its price, by the route's own rule.
      const s2v = speechToVideoRun({ resolution: data.resolution, numFrames: data.numFrames, fps: data.fps })
      return {
        jobName: "speech-to-video",
        queueName: "video-generation",
        modelIdentifier: s2v.creditId,
        payload: {
          jobId,
          imageUrl: resolvedInputs.imageUrl || data.imageUrl,
          audioUrl: resolvedInputs.audioUrl || data.audioUrl,
          prompt: (() => {
            let p: string | undefined = promptFor("speech-to-video")
            {
              const cinematographyHints = collectCinematographyHints(node.id, buildCtx, { surface: "video" })
              if (cinematographyHints.length > 0) {
                p = appendPromptHints(p, cinematographyHints)
              }
            }
            const identityClause = collectIdentityLockClause(node.id, buildCtx)
            if (identityClause) p = p ? `${p} ${identityClause}` : identityClause
            return p
          })(),
          resolution: s2v.resolution,
          negativePrompt: data.negativePrompt,
          seed: data.seed,
          numFrames: s2v.numFrames,
          fps: s2v.fps,
          inferenceSteps: data.inferenceSteps,
          guidanceScale: data.guidanceScale,
          shift: data.shift,
          usageLogId,
        },
      }
    }

    case "ai-avatar": {
      // The `script` field is verbatim TTS — do NOT fold cinematography or
      // identity hints into it (unlike the speech-to-video case). The avatar
      // reads it aloud exactly as written.
      const aiAvatarEngine = (data.engine as string) ?? "avatar-iv"
      const aiAvatarResolution = (data.resolution as string) ?? "720p"
      // Credit identifier MUST come from resolveAiAvatarCreditId (the single
      // source of truth shared with the route's creditGuard) so that:
      //  (a) it is always one of the SEEDED duration-bucket ids (5/10/15/30/60/
      //      120/240/360/600/900s) — never an unseeded bucket that would hard-fail
      //      with 503 price_not_configured at reserve time, and
      //  (b) image-source mode pins the rate engine to avatar-iv (image is
      //      IV-class), matching the route's reservation exactly.
      // The data shape here carries the same fields the route body does
      // (engine/resolution/speechMode/voiceSpeed/script/avatarSource).
      //
      // CRITICAL: bucket the reserve on the SAME script that will be SENT, not
      // on raw node data. In text mode the script can be WIRED from an upstream
      // text producer (text-prompt/generate-script/ai-writer → `script` handle)
      // while `data.script` is empty. resolveAiAvatarCreditId buckets by script
      // LENGTH; if we passed raw `data` here the reserve would estimate from the
      // empty data.script (→ 30s bucket, ~135cr) while the payload sends the long
      // wired script (a multi-minute clip). The metered true-up at commit can
      // ONLY refund a surplus — it never charges an overage — so that mismatch
      // silently undercharges by the full overage (refund-only invariant
      // violation). Note ai-avatar is NOT in NODE_MAPPABLE_FIELDS, so
      // FieldMappings never backfills data.script — the merge below is the only
      // place the wired script reaches the bucket. Single-node Run already
      // resolves script-first before reserving, so this aligns both paths.
      const aiAvatarResolvedScript =
        resolvedInputs.script ?? (data.script as string | undefined)
      // The node's data is the user's own record, saved as sent: a key it holds
      // under a name the server keeps its own measurements under is not one, so
      // the length an audio-mode run is priced by is never the node's word — a
      // workflow run measures no audio (`aiAvatarCreditIdOf`).
      const aiAvatarCreditBody = { ...withoutServerOnlyKeys(data as Record<string, unknown>), script: aiAvatarResolvedScript }
      const aiAvatarCreditId = aiAvatarCreditIdOf(aiAvatarCreditBody)
      const aiAvatarPayload: Record<string, unknown> = {
        jobId,
        avatarSource: (data.avatarSource as string | undefined) ?? "avatar",
        engine: aiAvatarEngine,
        avatarId: data.avatarId,
        imageUrl: resolvedInputs.imageUrl || (data.imageUrl as string | undefined),
        speechMode: data.speechMode ?? "text",
        script: aiAvatarResolvedScript,
        voiceId: data.voiceId,
        voiceSpeed: data.voiceSpeed,
        pitch: data.pitch,
        volume: data.volume,
        locale: data.locale,
        ttsEngine: data.ttsEngine,
        audioUrl: resolvedInputs.audioUrl || (data.audioUrl as string | undefined),
        resolution: aiAvatarResolution,
        aspectRatio: data.aspectRatio ?? "16:9",
        fit: data.fit,
        outputFormat: data.outputFormat,
        caption: data.caption,
        captionStyle: data.captionStyle,
        background: data.background,
        removeBackground: data.removeBackground,
        motionPrompt: data.motionPrompt,
        expressiveness: data.expressiveness,
        usageLogId,
      }
      // Structural validation on the ASSEMBLED payload — the orchestrator/app/MCP
      // paths bypass the route Zod (`aiAvatarBody`). Throws BEFORE reserve/enqueue
      // (node-executor deletes the orphaned pending job on throw). Single source
      // of truth shared with the route via @nodaro/shared.
      validateAiAvatarPayload(aiAvatarPayload)
      return {
        jobName: "ai-avatar",
        queueName: "video-generation",
        modelIdentifier: aiAvatarCreditId,
        payload: aiAvatarPayload,
      }
    }

    case "cinematic-avatar": {
      // Credit identifier MUST come from resolveCinematicCreditId (the single
      // source of truth shared with the route's creditGuard) so that:
      //  (a) it is always one of the 24 SEEDED exact-duration ids — never an
      //      unseeded id that would hard-fail with 503 price_not_configured, and
      //  (b) out-of-range durations are clamped to 4–15s exactly as the route does.
      const cinematicCreditId = resolveCinematicCreditId(data as Record<string, unknown>)
      // Assemble the references array from the resolved reference handle inputs
      // (the orchestrator routes ref-video/ref-audio/ref-image →
      // refVideoUrl/refAudioUrl/refImageUrl) plus any pre-seeded data.references
      // (single-node Run path). Wired inputs take priority over a same-kind
      // data entry; duplicate urls are dropped. Empty → references omitted.
      const cinematicReferences = buildCinematicReferences(resolvedInputs, data)
      const cinematicPayload: Record<string, unknown> = {
        jobId,
        prompt: promptFor("cinematic-avatar"),
        avatarLooks: data.avatarLooks,
        duration: data.duration,
        autoDuration: data.autoDuration,
        aspectRatio: data.aspectRatio ?? "16:9",
        resolution: (data.resolution as string) ?? "720p",
        enhancePrompt: data.enhancePrompt,
        ...(cinematicReferences.length > 0 ? { references: cinematicReferences } : {}),
        usageLogId,
      }
      // Structural validation on the ASSEMBLED payload — the orchestrator/app/MCP
      // paths bypass the route Zod (`cinematicAvatarBody`). Enforces avatarLooks
      // count (1–3), enum bounds, and the combined reference caps (≤3 videos;
      // avatarLooks + image refs ≤ 9) that cinematic.ts forwards to HeyGen
      // unvalidated. Throws BEFORE reserve/enqueue (node-executor deletes the
      // orphaned pending job on throw). Single source of truth shared with the
      // route via @nodaro/shared.
      validateCinematicAvatarPayload(cinematicPayload)
      return {
        jobName: "cinematic-avatar",
        queueName: "video-generation",
        modelIdentifier: cinematicCreditId,
        payload: cinematicPayload,
      }
    }

    case "motion-transfer": {
      const mtProvider = (data.provider as string) ?? "kling"
      // The size the model runs at, sent and charged alike, as on the route.
      const mtResolution = motionTransferResolution(mtProvider, (data.resolution as string) ?? "720p").resolution
      // The price is never read from the node's `videoDuration` (decided
      // 2026-11-18): the run measures the driving video before it reserves
      // (`stampMotionTransferInput`, node-executor) and reserves that row. Until
      // then the id is the most the run can be held for at its orientation.
      const mtModelId = motionTransferEstimatePrice(mtProvider, mtResolution, data.characterOrientation, undefined).creditId
      return {
        jobName: "motion-transfer",
        queueName: "video-generation",
        modelIdentifier: mtModelId,
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          imageUrl: resolvedInputs.imageUrl || data.imageUrl,
          prompt: applyPromptAffixes(resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap), readPromptAffixes(data), refMap),
          negativePrompt: resolvedInputs.negativePrompt || (data.negativePrompt as string | undefined),
          provider: mtProvider,
          backgroundSource: data.backgroundSource,
          characterOrientation: data.characterOrientation,
          resolution: mtResolution,
          usageLogId,
        },
      }
    }

    // Video Depth: video in → depth video out. Raw workflow JSON reaches here
    // without the route's Zod, so every enum the worker indexes is coerced the
    // way the route reads it: the provider (the one the deny judged above), the
    // model size, and the colormap (`resolveVideoDepthColormap` — one the
    // provider cannot render becomes grayscale). A lever the provider does not
    // honour, or a value the route would reject, is dropped, never sent.
    case "video-depth": {
      const vdProvider = resolveVideoDepthProvider(effectiveDispatchProvider(type, data, resolvedInputs))
      const vdLevers = videoDepthLevers(vdProvider)
      const vdColormap = resolveVideoDepthColormap(vdProvider, data.colormap)
      const vdResolution =
        vdLevers.has("resolution") && (VIDEO_DEPTH_RESOLUTIONS as readonly unknown[]).includes(data.resolution)
          ? (data.resolution as string)
          : undefined
      return {
        jobName: "video-depth",
        queueName: "video-generation",
        // Placeholder: node-executor measures the clip and reserves the
        // length's own row instead (`stampVideoDepthInput` → `videoDepthReserveId`).
        modelIdentifier: vdProvider,
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          provider: vdProvider,
          modelSize: resolveVideoDepthModelSize(data.modelSize),
          ...(vdColormap ? { colormap: vdColormap } : {}),
          ...(vdResolution ? { resolution: vdResolution } : {}),
          ...(vdLevers.has("sideBySide") && typeof data.sideBySide === "boolean" ? { sideBySide: data.sideBySide } : {}),
          usageLogId,
        },
      }
    }

    case "video-upscale": {
      const vuProvider = (data.provider as string) ?? "topaz"
      // Nodaro Video Upscale: the tier the node asks for, coerced as every lane
      // coerces it (a value it does not take is 1080p), priced at that tier's
      // row. node-executor measures the clip and holds the exact price
      // (stampNodaroVideoUpscale); this row is only the build-time basis. Its
      // job carries no frame rate, factor or task id: it has none of them.
      // Its mode picks the engine, the tiers it takes and the row. The build
      // carries the mode AS ASKED (only an explicit one); node-executor's stamp
      // measures the clip and decides the mode that runs and is priced
      // (`nodaroVideoUpscaleEffectiveMode`: no mode is Transparent, falling
      // back to Sharp where Transparent cannot serve the clip) and stamps it.
      // The row here is only the build-time basis (`nodaroVideoUpscaleModeOf`).
      if (vuProvider === NODARO_VIDEO_UPSCALE_PROVIDER) {
        const vuMode = nodaroVideoUpscaleModeOf(data.mode)
        const vuTier = nodaroVideoUpscaleModeTierOf(vuMode, data.targetResolution)
        return {
          jobName: "video-upscale",
          queueName: "video-generation",
          modelIdentifier: nodaroVideoUpscaleModeCreditId(vuMode, vuTier),
          payload: {
            jobId,
            videoUrl: resolvedInputs.videoUrl || data.videoUrl,
            provider: vuProvider,
            ...(isNodaroVideoUpscaleMode(data.mode) ? { mode: data.mode } : {}),
            tier: vuTier,
            targetResolution: vuTier,
            usageLogId,
          },
        }
      }
      // Topaz Rhea is a route/API provider (decided 2026-11-24): a request to
      // /v1/video-upscale, or a plugin's child job, measures the clip and plans
      // its factor before anything is held. A workflow run has no such plan, so
      // a node set to it is refused here, at build time, before a jobs row or a
      // hold — never priced at another provider's row or run on another model.
      if (vuProvider === TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER) {
        const vuLabel = typeof data.label === "string" && data.label.trim() ? data.label : "Upscale Video"
        const err = new Error(
          `provider_not_supported: node "${vuLabel}" is set to Topaz Rhea, which runs only as a direct POST /v1/video-upscale request — switch the node's provider to Topaz to upscale in a workflow.`,
        ) as Error & { code?: string }
        err.code = "provider_not_supported"
        throw err
      }
      // The task it works on: the one its wired source hands on, else (no
      // source that fits wired) the one it holds — never its own old output.
      const vuTask = resolvedInputs.kieTaskId || ownTaskInputOf(node, upstreamTaskGraphOf(buildCtx))
      const vuModel = vuProvider === "veo-1080p" ? "veo-1080p"
        : vuProvider === "veo-4k" ? "veo-4k"
        // The draft finalize's exact per-length id is stamped by node-executor
        // (seedanceDraftFinalizeStamp) from the SOURCE draft; this bare row is
        // only the build-time basis.
        : isDraftFinalizeProvider(vuProvider) ? vuProvider
        // Topaz holds per unit: node-executor stamps the clip's plan
        // (stampTopazVideoUpscale) and reserves the unit row × its units.
        : TOPAZ_VIDEO_UNIT_CREDIT_ID
      // The VEO upscalers re-render KIE's own VEO task — they cannot take a URL,
      // so an uploaded (or any non-VEO) video satisfies the media table
      // (videoUrl) yet dies at the route's Zod ("VEO upscale requires kieTaskId")
      // after the job row and the reservation exist. Refuse here, at build time,
      // with the fix spelled out (2026-09-09: an uploaded clip + provider VEO 1080p).
      // Seedance 2.5 HD re-renders a Seedance 2.5 DRAFT by its task id — same
      // shape of refusal, with its own fix spelled out.
      if (isDraftFinalizeProvider(vuProvider) && !vuTask) {
        const vuLabel = typeof data.label === "string" && data.label.trim() ? data.label : "Upscale Video"
        throw codedMediaRefusal(
          "video_required",
          vuProvider === "kling-4-5-preview-hd"
            ? `node "${vuLabel}" needs a Kling 4.5 Preview video generated with Draft on in this workflow.`
            : `node "${vuLabel}" is set to Seedance 2.5 HD (from draft), which only works on a Seedance 2.5 draft generated earlier in this workflow — connect a Seedance 2.5 node with Draft on, or switch the provider to Topaz for any other video.`,
        )
      }
      const vuVeo = vuProvider === "veo-1080p" || vuProvider === "veo-4k"
      if (vuVeo && !vuTask) {
        const vuLabel = typeof data.label === "string" && data.label.trim() ? data.label : "Upscale Video"
        throw codedMediaRefusal(
          "video_required",
          `node "${vuLabel}" is set to VEO upscale, which only works on a video generated by VEO earlier in this workflow — connect that VEO node, or switch the provider to Topaz for an uploaded or non-VEO video.`,
        )
      }
      return {
        jobName: "video-upscale",
        queueName: "video-generation",
        modelIdentifier: vuModel,
        payload: {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          // Topaz target: resolution + fps (absent fps = the source's rate);
          // the legacy factor is read only when no resolution is set.
          // Another provider's target (Nodaro Video Upscale's 2k) is not
          // Topaz's: dropped like any value it does not take, so the run uses
          // its own default (1080p) or a saved legacy factor. Seedance 2.5 HD
          // reads its finish size from the same field (4K, else 1080p; decided
          // 2026-12-19), by the rule every quote reads it with
          // (`seedanceDraftFinalizeResolutionOf`: a mapped "4K" is 4K) and sent
          // only at 4K: node-executor's stamp prices it
          // (`seedanceFinalizeAskedResolution`) and the worker renders the size held.
          ...(vuProvider === SEEDANCE_DRAFT_FINALIZE_PROVIDER
            ? (seedanceDraftFinalizeResolutionOf(data.targetResolution) === "4k" ? { targetResolution: "4k" } : {})
            : isTopazVideoResolution(data.targetResolution) ? { targetResolution: data.targetResolution } : {}),
          // A number, or a numeric string (a mapped value); "source"/absent = the source's rate — the one
          // reading both quotes price (`topazTargetFpsOf`).
          ...(topazTargetFpsOf(data.targetFps) !== undefined ? { targetFps: topazTargetFpsOf(data.targetFps) } : {}),
          upscaleFactor: data.upscaleFactor,
          provider: vuProvider,
          kieTaskId: vuTask,
          usageLogId,
        },
      }
    }

    case "extend-video": {
      const evProvider = (data.provider as string | undefined) ?? EXTEND_VIDEO_DEFAULT_PROVIDER

      // ─── LTX 2.3 Pro extend ──────────────────────────────────────────────
      // LTX extend operates on the source video URL (no KIE taskId — Replicate
      // accepts any HTTPS-reachable video). Webhook-driven completion via the
      // standard Replicate prediction reconcile path. `duration` is the number
      // of seconds to ADD (1–20, default 6 — `ltxExtendDurationSec`, the
      // reading the route sends too); `extendMode` is "start" or "end"
      // (defaults to "end" — append). Priced per second added: the reservation
      // is the per-second row times these seconds (node-executor's
      // computeLtxExtendCreditOverride, the route guard's twin).
      if (evProvider === "ltx-2.3-pro") {
        return {
          jobName: "extend-video",
          queueName: "video-generation",
          modelIdentifier: LTX_EXTEND_PER_SECOND_CREDIT_ID,
          payload: {
            jobId,
            provider: evProvider,
            video: resolvedInputs.videoUrl || data.videoUrl,
            duration: ltxExtendDurationSec(data.duration),
            extend_mode: (data.extendMode as string | undefined) ?? "end",
            usageLogId,
          },
        }
      }

      // Shared by the prompt-consuming branches (seedance + KIE): manual
      // prompt + cinematography hints + identity lock (`composeExtendPrompt`:
      // the prompt the editor sends the route) + "Avoid: …" negative
      // injection (no extend provider accepts native negative_prompt).
      // Mirrors the /v1/extend-video route's behavior.
      // The fold reads the clamp's own ceiling, so an over-limit prompt takes
      // each wired motion picker's bare term instead of losing its tail.
      const extendNegative = resolvedInputs.negativePrompt || (data.negativePrompt as string | undefined)
      const composeExtendPrompt = (): string | undefined =>
        foldWiredVideoPrompt({
          rawPrompt: promptFor("extend-video"),
          nodeId: node.id,
          buildCtx,
          excludeCharacterElements: false,
          cap: videoPromptCeilingFor(evProvider, extendNegative),
        })
      const buildExtendPrompt = (composed: string | undefined = composeExtendPrompt()): string | undefined => {
        const { prompt: pWithNeg } = applyVideoNegativePrompt(composed, extendNegative, evProvider)
        return pWithNeg
      }

      // ─── Tail-recipe stitch extend (Seedance 2.5 / 2.0, Kling 4) ─────────
      // URL-based like LTX, but the continuation CONTENT is required — the
      // worker wraps it in the provider's own prompt (lib/extend-recipe.ts)
      // and then stitches source+extension. Seedance 2.5 is charged per second
      // sent and added: its resolution's two-second row, which node-executor
      // multiplies by the run's units on the source it measured
      // (`computeSeedanceExtendCreditOverride`, the route guard's twin). Every
      // other provider (Seedance 2.0, Kling 4) is priced on its own rows
      // (seconds added × resolution). All through the one builder the HTTP
      // route (`resolveExtendVideoIdentifier`) and the estimate use, so
      // orchestrator and single-node runs reserve identically — commit_credits
      // only ever refunds a surplus, so a lower reservation would be a
      // permanent shortfall. A retired id (`seedance-2-extend`) runs, and is
      // priced, as the provider it became. The job carries the length and the
      // resolution the row is priced at, never the node's raw values: a stored
      // length or resolution the model does not offer (a graph written by MCP,
      // an import, an API save) would otherwise render above what it reserved.
      const tailProvider = canonicalVideoProvider(evProvider)
      if (isTailExtendProvider(tailProvider)) {
        const duration = typeof data.duration === "number" || typeof data.duration === "string" ? data.duration : undefined
        const resolution = typeof data.resolution === "string" ? data.resolution : undefined
        const prompt = buildExtendPrompt()
        // Gemini Omni Flash 1.2 Extend sends the prompt as written and fal
        // refuses an empty one: refused here, before the reservation, in the
        // route's words.
        if (isGeminiOmniExtendProvider(tailProvider) && !prompt?.trim()) {
          throw new Error(`prompt (what happens next) is required for ${tailProvider}`)
        }
        // The model it runs as, the length and the resolution the row is priced
        // at: one builder with the server's estimates of this run (lib/video-run-levers.ts).
        const sent = tailExtendRunLevers(data)!
        return {
          jobName: "extend-video",
          queueName: "video-generation",
          // Gemini Omni Flash 1.2 Extend: its resolution's per-second-added
          // row, at which node-executor marks up the run's base computed on
          // the source it measured — the route's id
          // (`resolveExtendVideoIdentifier`), and the id its whole-run quote is
          // marked up at.
          modelIdentifier: isSeedanceExtendPricedBySecondsSent(tailProvider)
            ? seedanceExtendRateCreditId(resolution, tailProvider)
            : isGeminiOmniExtendProvider(tailProvider)
              ? geminiOmniExtendAddedCreditId(resolution)
              : tailExtendCreditId(tailProvider, duration, resolution),
          payload: {
            jobId,
            provider: sent.provider,
            video: resolvedInputs.videoUrl || data.videoUrl,
            prompt,
            duration: sent.duration,
            resolution: sent.resolution,
            generateAudio: sent.generateAudio,
            usageLogId,
          },
        }
      }

      // ─── PixVerse V6 extend (native) ─────────────────────────────────────
      // URL-based too: the whole source goes to PixVerse, the worker keeps
      // only its new seconds and stitches them to the source. Priced on its
      // own rows (seconds added × quality, `:audio` with the sound on — on
      // unless turned off) through the builder the route and the estimate
      // use. The job carries the seconds, the quality and the sound the row is
      // priced at, never the node's raw values (a stored 480p runs at 540p,
      // `pixverseExtendQuality`). A prompt under 3 characters is refused here,
      // before the reservation, in the route's words: PixVerse refuses it only
      // after.
      if (isPixverseExtendProvider(tailProvider)) {
        const composed = composeExtendPrompt()
        const promptProblem = pixverseExtendPromptProblem(composed)
        if (promptProblem) throw new Error(promptProblem)
        const duration = typeof data.duration === "number" || typeof data.duration === "string" ? data.duration : undefined
        const generateAudio = data.generateAudio !== false
        return {
          jobName: "extend-video",
          queueName: "video-generation",
          modelIdentifier: pixverseExtendCreditId(duration, data.resolution, generateAudio),
          payload: {
            jobId,
            provider: tailProvider,
            video: resolvedInputs.videoUrl || data.videoUrl,
            prompt: buildExtendPrompt(composed),
            duration: pixverseExtendSeconds(duration),
            resolution: pixverseExtendQuality(data.resolution),
            generateAudio,
            usageLogId,
          },
        }
      }

      // ─── Grok Extend (native, Grok's own clips only) ─────────────────────
      // Task-based like VEO: the upstream Grok node's task (`kieTaskId`, the
      // input resolver hands it on). What the source is — and so the row the
      // run is held on, the task id it sends and where the extension starts —
      // is answered by the source check in node-executor
      // (`stampGrokExtendSource`, the route preHandler's twin), before
      // input_data and the reservation; a source Grok cannot extend is refused
      // there. Until then the id is the dearer row (a 720p source), never a
      // resolution the node names. The prompt is sent as written (its negative
      // as in-prompt "Avoid: …"); one is required, refused here before the
      // reservation in the route's words.
      if (isGrokExtendProvider(tailProvider)) {
        const prompt = buildExtendPrompt()
        if (!prompt?.trim()) throw new Error(`prompt (what happens next) is required for ${tailProvider}`)
        return {
          jobName: "extend-video",
          queueName: "video-generation",
          modelIdentifier: grokExtendCreditId(data.duration),
          payload: {
            jobId,
            provider: tailProvider,
            kieTaskId: resolvedInputs.kieTaskId || ownTaskInputOf(node, upstreamTaskGraphOf(buildCtx)),
            prompt,
            duration: grokExtendSeconds(data.duration),
            usageLogId,
          },
        }
      }

      // VEO / Runway: the task it continues — the one its wired source hands
      // on, else (no source that fits wired) the one it holds, never its own
      // old output. None at all is refused here, before anything is held, in
      // the words the editor shows: the provider would refuse it only after.
      const evTask = resolvedInputs.kieTaskId || ownTaskInputOf(node, upstreamTaskGraphOf(buildCtx))
      if (!evTask && (evProvider === "veo-extend" || evProvider === "runway-extend")) {
        const evLabel = typeof data.label === "string" && data.label.trim() ? data.label : "Extend Video"
        throw codedMediaRefusal("video_required", `Node "${evLabel}": no source generation found upstream. Connect a VEO or Runway video node.`)
      }
      // VEO Extend has one price, its Lite tier's, whatever tier the node names.
      return {
        jobName: "extend-video",
        queueName: "video-generation",
        modelIdentifier: evProvider,
        payload: {
          jobId,
          kieTaskId: evTask,
          prompt: buildExtendPrompt(),
          provider: evProvider,
          // VEO: Lite, whatever tier the node names (a retired `fast` / `quality` runs as Lite).
          model: evProvider === "veo-extend" ? veoExtendTier(data.model) : undefined,
          quality: evProvider === "runway-extend" ? (data.quality ?? "720p") : undefined,
          seeds: evProvider === "veo-extend" ? data.seeds : undefined,
          usageLogId,
        },
      }
    }

    // ─── LTX 2.3 Pro Retake ───────────────────────────────────────────────
    // Replace a portion of a video — audio only / video only / both —
    // using LTX 2.3 Pro's `retake` task on Replicate. Webhook-driven
    // completion via the standard Replicate reconcile path. Credit math is
    // `ltx-2.3-pro-retake:per-second × retakeDuration` on both paths: the
    // route's guard multiplies on the single-node path, node-executor's
    // computeLtxRetakeCreditOverride on this one.
    case "video-retake": {
      // Walk incoming edges to derive the LTX camera_motion enum. Mirror of
      // the LTX generate-video case — `ltxCameraMotionFromUpstream` consumes
      // the same `{ nodeType, data: { cameraMotion } }[]` shape.
      const incomingNodes = (buildCtx?.edges ?? [])
        .filter((e) => e.target === node.id)
        .map((e) => (buildCtx?.nodes ?? []).find((n) => n.id === e.source))
        .filter((n): n is SimpleNode => !!n)
      const hints = incomingNodes.map((n) => ({
        nodeType: n.type,
        data: { cameraMotion: (n.data as Record<string, unknown>).cameraMotion as string | undefined },
      }))
      const cameraMotion = ltxCameraMotionFromUpstream(hints) ?? "none"

      return {
        jobName: "video-retake",
        queueName: "video-generation",
        // The per-second row; the reservation multiplies it by the window
        // sent below (lib/ltx-retake-credits.ts, the route guard's own math).
        modelIdentifier: LTX_RETAKE_PER_SECOND_CREDIT_ID,
        payload: {
          jobId,
          provider: VIDEO_RETAKE_MODEL,
          video: resolvedInputs.videoUrl || (data.videoUrl as string | undefined),
          prompt: promptFor("video-retake"),
          retake_start_time: data.retakeStartTime as number | undefined,
          retake_duration: ltxRetakeDurationSec(data.retakeDuration),
          retake_mode: data.retakeMode as string | undefined,
          resolution: "1080p",
          aspect_ratio: (data.aspectRatio as string | undefined) ?? "16:9",
          fps: (data.fps as number | undefined) ?? 25,
          generate_audio: (data.generateAudio as boolean | undefined) ?? true,
          camera_motion: cameraMotion,
          usageLogId,
        },
      }
    }

    // --- Audio ---
    case "text-to-speech": {
      // An upstream Character node's voice (resolvedInputs.voice/.provider/.voiceType,
      // auto-wired in input-resolver) wins over the node's own config when present —
      // the character is the source of truth for "this character's voice".
      //
      // Single source of truth with the surface model-deny check above
      // (effectiveDispatchProvider, :1656): the deny check and the egress
      // modelKey (worker → ttsModelKey(job.data.provider)) must read ONE helper
      // so a future edit to one cannot desync the other. §5.3 hard gate. The
      // helper's `||` precedence mirrors the old inline byte-for-byte.
      // Frontend reads text from directText field when textSource is "direct"
      const ttsText = promptFor("text-to-speech")
      // No provider anywhere → the REST route's omitted-provider rule, through the same
      // function (resolveOmittedTtsProvider): the default speech model up to its own cap,
      // turbo above it, measured on the text this node sends. It is also what the node
      // is billed as (modelIdentifier below), so the model billed is the model run.
      const provider = effectiveDispatchProvider(type, data, resolvedInputs) || resolveOmittedTtsProvider(ttsText)
      // Over the cap of the model this text will RUN on: refuse before any
      // reservation, with the numbers (decided 2026-10-06, Q-OVERCAP). The REST
      // route truncates instead (warn-don't-block, its documented contract); on
      // this lane nothing clamps, so the alternative was sending it unclamped
      // and paying for a mid-run vendor reject. The alias and an unknown id are
      // judged by the cap of the model they run as (turbo), never the 5,000
      // default `getMaxTtsChars` answers for an id with no sheet.
      // Measured on the text as the model takes it before its cap: on an angle-tag model (Gemini 3.8)
      // after its tags are rewritten, which can lengthen it (decided 2026-11-13); on any other model
      // the text as written, as before.
      const speechRunsAsId = speechRunsAs(provider)
      const speechCap = getMaxTtsChars(speechRunsAsId)
      const speechLength = speechTextBeforeCap(ttsText, getTtsCapabilities(speechRunsAsId)).length
      if (speechLength > speechCap) {
        const err = new Error(
          `text is ${speechLength} characters; ${speechRunsAsId} takes at most ${speechCap} per request. Split the script into several calls, or pick a model with a larger cap.`,
        ) as Error & { errorCode?: string }
        err.errorCode = "text_too_long"
        throw err
      }
      // The EFFECTIVE voice + type this node will DISPATCH — computed once with
      // the same precedence the payload below uses, so the value we vet is byte-
      // identical to the value we send.
      // A voice the model cannot speak — the model and the voice chosen apart: a published app's Model card,
      // a field mapping onto the model, an upstream Character's voice — moves onto one it can, as the
      // editor moves it on a model switch (decided 2026-11-13, `ttsVoiceForModel`): on a Gemini model its
      // default voice, on an ElevenLabs model none (the deployment's default) for a Gemini voice.
      const wiredVoice = ttsVoiceOf(resolvedInputs.voice, data.voiceId, data.voice)
      const switchedVoice = ttsVoiceForModel(speechRunsAsId, wiredVoice)
      const voiceMoved = typeof wiredVoice === "string" && wiredVoice !== "" && switchedVoice !== wiredVoice
      const effectiveVoice = voiceMoved ? (switchedVoice ?? "") : wiredVoice
      const effectiveVoiceType = voiceMoved ? "premade" : (resolvedInputs.voiceType || data.voiceType || "premade")
      // B4c: voice-gender dispatch backstop. The orchestrator path dispatches
      // without the route, so an auto-wired Character voice (input-resolver) or
      // an imported/MCP-authored voice must be vetted HERE: the EFFECTIVE voice,
      // judged by its id alone (never by the stated voiceType). Its gender was
      // resolved by the caller (buildCtx.voiceGenders); one nobody resolved is
      // judged by the premade catalog alone, so it is refused unless it is a
      // premade voice of an allowed gender. Thrown with model-deny's coded
      // shape. Inert by default: no lock, no refusal.
      refuseVoicesTheLockRefuses(voicesToJudge([effectiveVoice]), buildCtx, "The selected voice is not available on this deployment.")
      // A model that speaks only its own named voices (Gemini) under a voice lock: refused whole, whatever
      // voice is named — no gender is recorded for its voices (decided 2026-11-13; the route's 400).
      if (!judgeNamedVoiceModel(speechRunsAsId).allowed) throw voiceLockRefusal(VOICE_NOT_AVAILABLE_MESSAGE)
      // A one-off clone (Gemini 3.8 Flash, decided 2026-11-13) on a model that does not clone — the model
      // chosen apart, an app's Model card — is refused before any reservation, never dropped: a stock voice
      // would speak in its place. Its recordings are judged by the run's gate (node-executor) and the worker.
      const replicaProblem = ttsReplicaProblem(speechRunsAsId, data.replica)
      if (replicaProblem) throw new Error(`Text to Speech: ${replicaProblem}`)
      const ttsReplica = replicaOf(data.replica)
      // The node's consent box (decided 2026-11-13): the run's own user's record for these recordings, never
      // the author's of a template or an app (`replicaConsentIsFor`).
      if (ttsReplica && !replicaConsentIsFor(data.replicaConsent, buildCtx?.runUserId, ttsReplica)) throw new Error(ONE_OFF_CLONE_CONSENT_MESSAGE)
      return {
        jobName: "text-to-speech",
        queueName: "video-generation",
        modelIdentifier: provider,
        payload: {
          jobId,
          text: ttsText,
          voice: effectiveVoice,
          provider,
          voiceType: effectiveVoiceType,
          stability: data.stability,
          similarityBoost: data.similarityBoost,
          style: data.style,
          speed: data.speed,
          languageCode: data.languageCode,
          // Continuity across clips — forwarded as the node (or a field mapping) wrote them; the
          // exit normalises (neighbour-text.ts) and the sheet decides whether they are sent.
          previousText: data.previousText,
          nextText: data.nextText,
          // Style direction, only what the model takes (Gemini); none for an ElevenLabs model, so
          // its payload is byte-identical to before the fields existed. Never billed.
          ...ttsDirectionFor(speechRunsAsId, data),
          // Consent given on the node (checked above): carried, so a relay to the cloud says it too.
          ...(ttsReplica ? { replica: { ...ttsReplica, consent: true } } : {}),
          // The file (decided 2026-11-13): a format the platform offers, as the editor sends it; none ⇒ the default MP3.
          ...(typeof data.outputFormat === "string" && (TTS_OUTPUT_FORMATS as readonly string[]).includes(data.outputFormat) ? { outputFormat: data.outputFormat } : {}),
          usageLogId,
        },
      }
    }

    case "generate-music": {
      // The model the node runs: a saved model that is gone ("suno",
      // "musicgen", …) runs the default instead of failing in the worker.
      const provider = resolveMusicProvider(data.provider)
      const audioStyle = collectAudioStyleHints(node, "generate-music", buildCtx)
      const userPrompt = promptFor("generate-music")
      const composed = truncateForField(audioStyle.text, userPrompt, 2000)
      const finalPrompt = appendField(userPrompt, composed)
      // composeSoundHintFromConnections already gates fields.{genre,mood,instrumental}
      // on consumer.data.provider === "minimax" — they're undefined for other
      // providers, so a flat `data.x || audioStyle.fields.x` short-circuits
      // correctly without an outer isMinimax ternary.
      const musicGenre = (data.genre as string | undefined) || audioStyle.fields.genre
      const musicMood = (data.mood as string | undefined) || audioStyle.fields.mood
      const musicInstrumental = Boolean(data.instrumental || audioStyle.fields.instrumental)
      // Fold genre/mood/instrumental INTO the prompt the same way the single-node
      // route does (appendMusicMeta). The music worker only reads `prompt`, so
      // without this those three controls were silently ignored in workflow runs.
      const enrichedMusicPrompt = appendMusicMeta(finalPrompt, {
        genre: musicGenre,
        mood: musicMood,
        instrumental: musicInstrumental,
      })
      // MiniMax Music is reference-CONDITIONED: `minimax/music-01` answers E006
      // "At least one reference song, voice or instrumental is required" when
      // none is sent, so a prompt-only run of this node can never succeed
      // (prod 2026-09-08). Refuse at build time — before the reservation, the
      // way the Suno Cover / AI Audit refusals above do — instead of paying a
      // provider round trip to be told the same thing. Mirrors the route's own
      // `.refine`, so single-node runs and DAG runs answer identically.
      const musicReferenceUrl = resolvedInputs.audioUrl || (data.referenceAudioUrl as string | undefined)
      if (provider === "minimax" && !musicReferenceUrl) {
        throw codedMediaRefusal(
          "audio_required",
          "MiniMax Music needs a reference song, voice or instrumental — connect an audio track to the Generate Music node, or upload one in its settings",
        )
      }
      return {
        jobName: "generate-music",
        queueName: "video-generation",
        modelIdentifier: MUSIC_CREDIT_ID,
        payload: {
          jobId,
          prompt: enrichedMusicPrompt,
          provider,
          duration: data.duration,
          genre: musicGenre,
          mood: musicMood,
          instrumental: musicInstrumental,
          lyrics: resolveRefs(data.lyrics as string | undefined, refMap),
          referenceAudioUrl: musicReferenceUrl,
          // modelVersion is an optional Suno-family field (v4/v5/v4.5); forward
          // so orchestrator runs respect the user's model selection.
          modelVersion: data.modelVersion,
          usageLogId,
        },
      }
    }

    case "text-to-audio": {
      const t2aProvider = (data.provider as string) || DEFAULT_TEXT_TO_AUDIO_PROVIDER
      const audioStyle = collectAudioStyleHints(node, "text-to-audio", buildCtx)
      const userPrompt = promptFor("text-to-audio")
      const composed = truncateForField(audioStyle.text, userPrompt, 2000)
      const finalPrompt = appendField(userPrompt, composed)
      // Reserved on the per-second row for the length asked for (no duration
      // = 5 s) — the same row POST /v1/text-to-audio charges for this body.
      return simpleResult("text-to-audio", textToAudioCreditId(t2aProvider, data.duration), {
        jobId,
        prompt: finalPrompt,
        provider: t2aProvider,
        duration: data.duration,
        // Only send SFX-specific options for elevenlabs-sfx (matches frontend)
        ...(t2aProvider === "elevenlabs-sfx" ? {
          loop: data.loop,
          promptInfluence: data.promptInfluence,
        } : {}),
        usageLogId,
      })
    }

    case "audio-isolation":
      // Reserved on the per-10-second row; the run reads the audio's length
      // before it reserves (`stampAudioIsolationInput`, node-executor) and the
      // units it is charged ride the payload from there.
      return simpleResult("audio-isolation", AUDIO_ISOLATION_RATE_ID, {
        jobId,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        usageLogId,
      })

    case "audio-separation": {
      // Seed Audio 1.5: the tracks its prompt describes (none: dialogue, sound
      // effects and music). Its row is stamped by `stampSeedAudioInput` once
      // the audio is measured; the bare id is the identifier until then.
      if (data.provider === SEED_AUDIO_SEPARATION_ID) {
        const sepPrompt = data.prompt as string | undefined
        return simpleResult("audio-separation", SEED_AUDIO_SEPARATION_ID, {
          jobId,
          provider: SEED_AUDIO_SEPARATION_ID,
          audioUrl: resolvedInputs.audioUrl || data.audioUrl,
          ...(sepPrompt && sepPrompt.trim() ? { prompt: seedAudioPolicedPrompt(sepPrompt) } : {}),
          ...(data.outputFormat === "wav" ? { outputFormat: "wav" } : {}),
          usageLogId,
        })
      }
      // Mirror the route's creditGuard (audioSeparationCreditId) so orchestrated
      // runs don't under-charge: full-stems (auto/best) → htdemucs_6s tier,
      // "best" vocal/instrumental → htdemucs_ft tier, else base.
      const sepQuality = (data.quality as string | undefined) || "auto"
      const sepMode = (data.mode as string | undefined) || "vocal_instrumental"
      const sepIdentifier =
        sepMode === "stems" && sepQuality !== "fast"
          ? "audio-separation:stems"
          : sepQuality === "best"
            ? "audio-separation:best"
            : "audio-separation"
      return simpleResult("audio-separation", sepIdentifier, {
        jobId,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        mode: (data.mode as string | undefined) || "vocal_instrumental",
        quality: sepQuality,
        usageLogId,
      })
    }

    case "text-to-dialogue": {
      // Seed Audio 1.5: one prompt for the whole scene (the wired text, else the
      // node's scene prompt), its voices from Audio Refs or one scene image from
      // Image Refs. Not a dialogue model: no script, no voices per line. The
      // executor checks it before the 60-second hold (lib/seed-audio-input.ts).
      if (effectiveDispatchProvider(type, data, resolvedInputs) === SEED_AUDIO_DIALOGUE_ID) {
        const prompt = applyPromptAffixes(
          resolvedInputs.prompt ?? resolveRefs(data.scenePrompt as string | undefined, refMap),
          readPromptAffixes(data),
          refMap,
        )
        const voices = resolvedInputs.referenceAudioUrls ?? []
        const image = resolvedInputs.referenceImageUrls?.[0]
        return simpleResult("text-to-dialogue", SEED_AUDIO_DIALOGUE_ID, {
          jobId,
          provider: SEED_AUDIO_DIALOGUE_ID,
          prompt: seedAudioPolicedPrompt(prompt),
          ...(voices.length > 0 ? { referenceAudioUrls: voices } : {}),
          ...(image ? { referenceImageUrl: image } : {}),
          ...(data.seedOutputFormat === "wav" ? { outputFormat: "wav" } : {}),
          usageLogId,
        })
      }
      // Filter empty dialogue lines (matches frontend behavior)
      const filteredDialogue = dialogueLinesOf(data.dialogue ?? data.script)
      // Fail HONESTLY before dispatch when nothing is left to voice. The route
      // Zod can't cover this seam (orchestrator enqueues directly), and letting
      // it through means a raw provider 422 mid-run after credits reserve —
      // mirrors the frontend engine's "no dialogue lines" rejection.
      if (!filteredDialogue || filteredDialogue.length === 0) {
        throw new Error("Text to Dialogue has no dialogue lines — add at least one line with text before running")
      }
      // The model the node runs on: `effectiveDispatchProvider` is what the
      // deployment model-deny check above read, so deny and dispatch agree; an
      // unknown id runs (and is billed) as v3 dialogue.
      const dialogueProvider = dialogueProviderOf(effectiveDispatchProvider(type, data, resolvedInputs))
      // Each line's voice as it is SENT: a voice the model cannot speak — the model and the voices chosen
      // apart (a published app's Model card, a field mapping onto the model) — moves onto one it can, as the
      // editor moves it on a model switch (`dialogueVoicesForModel`, the text-to-speech lane's
      // `ttsVoiceForModel` per speaker): on a Gemini model onto its voices the script does not use yet, on
      // an ElevenLabs model none (the deployment's default) for a Gemini voice. Judged, checked and sent as moved.
      // A one-off clone on a speaker a line uses, on a model that does not clone, is refused, never dropped. A
      // speaker no line uses is not sent, so it is not judged (as the editor's Run node does not).
      const lineVoices = new Set(filteredDialogue.map((l) => l.voice).filter((v): v is string => typeof v === "string"))
      for (const sp of Array.isArray(data.speakers) ? (data.speakers as unknown[]) : []) {
        const entry = sp as { voice?: unknown; replica?: unknown } | null
        if (typeof entry?.voice !== "string" || !lineVoices.has(entry.voice)) continue
        const replicaProblem = ttsReplicaProblem(dialogueProvider, entry.replica)
        if (replicaProblem) throw new Error(`Text to Dialogue: ${replicaProblem}`)
      }
      // A speaker cloned for this request keeps its label on a model that clones (`dialogueReplicaVoices`). On an
      // ElevenLabs dialogue model each speaker moved off a named-voice model takes its own premade voice
      // (decided 2026-11-13: two speakers stay two), the lock respected (`distinctMovedVoices`).
      const namedMoves = dialogueVoicesForModel(dialogueProvider, filteredDialogue.map((l) => l.voice), data.speakers)
      const movedVoices = getDialogueCapabilities(dialogueProvider).voices
        ? namedMoves
        : distinctMovedVoices(filteredDialogue.map((l) => l.voice), namedMoves)
      const sentDialogue = filteredDialogue.map((line, i) => {
        const { styleDirection, ...rest } = line as typeof line & { styleDirection?: unknown }
        // A line's style only on a model that takes one per line (Gemini 3.8), trimmed and within its limit.
        const style = dialogueLineStyleFor(dialogueProvider, styleDirection)
        return { ...rest, voice: movedVoices[i]!, ...(style ? { styleDirection: style } : {}) }
      })
      // B4c: per-line voice-gender backstop, mirroring the TTS case above —
      // the orchestrator path must vet what it dispatches, not trust the
      // route. Each line's voice, judged by its id alone, from what the caller
      // resolved; one nobody resolved must be a premade voice of an allowed
      // gender.
      const dialogueClones = dialogueReplicaVoices(dialogueProvider, data.speakers)
      refuseVoicesTheLockRefuses(voicesToJudge(sentDialogue.map((l) => l.voice).filter((v) => !dialogueClones.has(v))), buildCtx, "A selected voice is not available on this deployment.")
      // A model that speaks only its own named voices (Gemini) under a voice lock: refused whole — no gender
      // is recorded for its voices (decided 2026-11-13; the route's 400).
      if (!judgeNamedVoiceModel(dialogueProvider).allowed) throw voiceLockRefusal(VOICE_NOT_AVAILABLE_MESSAGE)
      // Fail HONESTLY before dispatch when the script exceeds the model's total
      // cap — the route's Zod cannot see this path, and the provider would
      // refuse it mid-run after credits reserve. Refused unconditionally, before
      // any reservation, with a stable code (length pricing never prices over-cap text).
      // Measured as the model takes each line before the cap: on Gemini 3.8 its tags rewritten.
      const dialogueSheet = getDialogueCapabilities(dialogueProvider)
      const dialogueCap = dialogueSheet.maxChars
      const dialogueTotal = dialogueTextBeforeCap(sentDialogue, dialogueSheet)
      if (dialogueTotal > dialogueCap) {
        const err = new Error(`Text to Dialogue has ${dialogueTotal} characters of dialogue; this model takes at most ${dialogueCap} characters in total — shorten the lines or split them across two nodes`) as Error & { errorCode?: string }
        err.errorCode = "text_too_long"
        throw err
      }
      // Each speaker's direction (Gemini 3.1 / 2.5), re-keyed onto the voice its lines are sent with and
      // filtered to what the model takes; only speakers the script uses.
      const speakerOf = new Map<string, Record<string, unknown>>()
      for (const entry of Array.isArray(data.speakers) ? (data.speakers as unknown[]) : []) {
        if (entry && typeof entry === "object" && typeof (entry as { voice?: unknown }).voice === "string") speakerOf.set((entry as { voice: string }).voice, entry as Record<string, unknown>)
      }
      const sentSpeakers = filteredDialogue.flatMap((line, i) => {
        const named = speakerOf.get(String(line.voice ?? ""))
        const direction = named ? dialogueSpeakerDirectionFor(dialogueProvider, named) : {}
        // A cloned speaker carries its recordings' links (judged by the run's gate, then the worker), and only
        // once its consent box is ticked (decided 2026-11-13), as the editor's run reads it.
        const replica = dialogueClones.has(movedVoices[i]!) ? dialogueReplicaOf(dialogueProvider, data.speakers, movedVoices[i]!) : undefined
        if (replica && !replicaConsentIsFor(named?.replicaConsent, buildCtx?.runUserId, replica)) throw new Error(ONE_OFF_CLONE_CONSENT_MESSAGE)
        return Object.keys(direction).length > 0 || replica ? [{ voice: movedVoices[i]!, ...direction, ...(replica ? { replica: { ...replica, consent: true } } : {}) }] : []
      }).filter((sp, i, all) => all.findIndex((o) => o.voice === sp.voice) === i)
      // The one check every dialogue door runs (the route's schema, the MCP verb): the speaker limit, the
      // model's own voices — refused here, before any reservation, with the route's sentence.
      const problem = dialogueProblem(dialogueProvider, { dialogue: sentDialogue, speakers: sentSpeakers })
      if (problem) throw new Error(`Text to Dialogue: ${problem.message}`)
      const fillerWords = dialogueTakesFillerWords(dialogueProvider) && data.fillerWords === true
      // The file (decided 2026-11-13), only one the model delivers: a node moved onto a model that does not
      // (an app's Model card onto ElevenLabs dialogue) runs as the default MP3, as the editor's switch clears it.
      const outputFormat = dialogueOutputFormatFor(dialogueProvider, data.outputFormat)
      return simpleResult("text-to-dialogue", dialogueProvider, {
        jobId,
        provider: dialogueProvider,
        dialogue: sentDialogue,
        stability: data.stability,
        similarityBoost: data.similarityBoost,
        languageCode: data.languageCode,
        seed: data.seed,
        applyTextNormalization: data.applyTextNormalization,
        // A Gemini model's own fields, only where the model takes them (the worker sends each only there too).
        ...(sentSpeakers.length > 0 ? { speakers: sentSpeakers } : {}),
        ...(fillerWords ? { fillerWords: true } : {}),
        ...(outputFormat ? { outputFormat } : {}),
        usageLogId,
      })
    }

    case "voice-changer": {
      // The voice the clip is converted INTO, read once with the precedence the
      // workflow engine's pre-resolution reads it (`voiceChangerVoiceOf`), so the
      // voice judged is the voice sent.
      const targetVoice = voiceChangerVoiceOf(data.voiceId, data.voice)
      // B4c: the voice lock's dispatch backstop, as for text-to-speech above: the
      // target voice judged by its id alone, from what the caller resolved; one
      // nobody resolved must be a premade voice of an allowed gender. Inert with
      // no lock.
      refuseVoicesTheLockRefuses(voicesToJudge([targetVoice]), buildCtx, "The selected voice is not available on this deployment.")
      // Dual-mode: a wired video input switches the worker to video mode
      // (demux → STS → remux). Video wins over audio when both are present.
      // Reserved on the per-10-second row; the run reads the length of the
      // audio it revoices (the video's when it is given one) before it reserves
      // (`stampVoiceChangerInput`, node-executor) and the units it is charged
      // ride the payload from there. The model that runs is
      // `elevenlabs-voice-changer` (`PAYLOAD_MODEL_OF_JOB`, lib/run-model.ts).
      return simpleResult("voice-changer", VOICE_CHANGER_RATE_ID, {
        jobId,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        voiceId: targetVoice,
        model: data.model,
        stability: data.stability,
        similarityBoost: data.similarityBoost,
        style: data.style,
        removeBackgroundNoise: data.removeBackgroundNoise,
        usageLogId,
      })
    }

    case "voice-changer-pro": {
      // Multi-speaker recast: orderedVoices is an array of { voiceId, ... }
      // objects on the node data. The worker expects a string[] of voice ids
      // (one per speaker, in first-appearance order). Unmapped speakers pass
      // through unchanged when the array is shorter than the detected count.
      // NOTE: the orchestrator reserves credits via a flat model-identifier
      // lookup ("voice-changer-pro" → the per-MINUTE unit in STATIC_CREDIT_COSTS /
      // model_pricing, i.e. one minute of one speaker's stem; see
      // ee/billing/voice-changer-pro-credits.ts).
      // The single-node route reserves credits dynamically, scaled to each
      // mapped speaker's stem length. The orchestrator path has no equivalent
      // per-node hook, so it reserves the flat unit regardless of speaker
      // count or clip length — and because the count-based commit settles AT
      // OR BELOW the reservation (workers/shared.ts commitJobCredits), a
      // multi-speaker or longer-than-a-minute workflow run is UNDER-CHARGED,
      // not merely under-reserved. Follow-up: wire a dynamic per-node credit
      // override into the orchestrator (same class of fix as the route's).
      // A null entry means "keep this speaker's original voice" (cloud-plugins
      // orderedVoices contract) — preserve it positionally.
      //
      // OBJECTS PASS THROUGH WHOLE. This used to flatten each entry to its
      // bare voiceId — which silently dropped every per-voice lever the node
      // stored (stability, similarityBoost, style, useSpeakerBoost, seed —
      // a LIVE latent bug: the Run button honoured them, a workflow run did
      // not) and would have dropped the new `engine` ("v3" re-speak) with
      // them. The plugin route's wire schema accepts the object form
      // natively (recastVoice union), so pass the node's own objects.
      const rawVoices = (data.orderedVoices ?? []) as Array<{ voiceId: string } | null>
      const orderedVoices = rawVoices.map((v) =>
        v === null ? null : (typeof v === "string" ? v : { ...v }),
      )
      // Fail fast BEFORE a job row is created and credits are reserved — same
      // ≥1-non-null contract the route enforces with a 400 and the editor's
      // executeNode enforces with a toast. This path dispatches straight to
      // the worker (no route), so without this guard an all-keep node ships a
      // recast-nothing job to the pipeline mid-execution.
      if (orderedVoices.length === 0) {
        throw new Error("Voice Changer Pro: add at least one voice.")
      }
      if (orderedVoices.every((v) => v === null)) {
        throw new Error(
          "Voice Changer Pro: at least one speaker needs a new voice — every entry is a keep-original slot.",
        )
      }
      return simpleResult("voice-changer-pro", "voice-changer-pro", {
        jobId,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        orderedVoices,
        model: data.model,
        preserveBackground: data.preserveBackground,
        removeBackgroundNoise: data.removeBackgroundNoise,
        usageLogId,
      })
    }

    case "generate-video-pro": {
      // Multi-segment Seedance-2-family stitch (private-plugin engine — see
      // ee/billing/generate-video-pro-credits.ts). Deliberately THIN: no
      // reservation logic here (see the voice-changer-pro NOTE above this
      // case for why a flat model-identifier reservation would under-reserve
      // a dynamically-priced node — the same class of gap, fixed here via
      // node-executor's computeGenerateVideoProCreditOverride instead of left
      // open). The node-input-resolver mapping for a dedicated image/video
      // handle set lands in a later task; until then this reads the same
      // generic resolvedInputs fields the unified generate-video case reads
      // (resolvedInputs.startFrameUrl / .imageUrl / .referenceImageUrls),
      // falling back to pre-seeded node data (single-node Run path), mirrored
      // minimally rather than the full mention/frame-promotion machinery
      // generate-video needs for its many providers.
      //
      // `type: "generate-video-pro"` is a deliberate marker stamped onto the
      // PAYLOAD itself (not just the outer jobName/modelIdentifier returned
      // alongside it) so node-executor's computeGenerateVideoProCreditOverride
      // can recognize this dispatch from the payload object alone — the same
      // object it also mutates in place (duration clamp + proPricing stamp)
      // before the credit reservation call.
      const gvpProvider = (data.provider as string | undefined) ?? "seedance-2"
      // FULL generate-video prompt assembly (parity by construction): user
      // prompt + look/elements cinematography hints + identity-lock clause,
      // then @mention/assets resolution numbering AFTER the leading image
      // refs (D5) with wired entities attached — the same calls the unified
      // generate-video case above makes, minus its per-provider dispatch.
      let gvpPrompt = composeVideoPrompt({
        rawPrompt: promptFor("generate-video-pro", true),
        nodeId: node.id,
        buildCtx,
      })
      let gvpRefs = resolvedInputs.referenceImageUrls
      const gvpMention = resolveVideoPromptMentions(gvpPrompt, node.id, buildCtx, readExtraRefs(data), {
        referenceOrder: readStringArray(data.referenceImageOrder),
        suppressedCanonicalCharacterIds: readStringArray(data.suppressedCanonicalCharacterIds),
        ordinalOffset: countRefModalityEdges(node.id, "image", buildCtx),
        includeWiredEntities: true,
        videoRefCount: countRefModalityEdges(node.id, "video", buildCtx),
        audioRefCount: countRefModalityEdges(node.id, "audio", buildCtx),
      })
      gvpPrompt = gvpMention.prompt
      if (gvpMention.additionalUrls.length > 0) {
        // DELIBERATE parity delta (no mention→frame promotion, unlike
        // generate-video): the pro engine sends the reference array with
        // EVERY segment, so identity/style persist across the whole stitched
        // video — promoting a lone mention into the seg1-only start-frame
        // slot would LOSE the identity from segment 2 onward.
        const existing = gvpRefs ?? []
        const merged: string[] = []
        const seen = new Set<string>()
        for (const u of existing) if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
        for (const u of gvpMention.additionalUrls) if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
        gvpRefs = merged
      }
      return simpleResult("generate-video-pro", "generate-video-pro", {
        jobId,
        type: "generate-video-pro",
        prompt: gvpPrompt,
        provider: gvpProvider,
        duration: data.duration as number | undefined,
        aspectRatio: (data.aspectRatio as string | undefined) ?? "adaptive",
        resolution: (data.resolution as string | undefined) ?? "720p",
        generateAudio: data.generateAudio as boolean | undefined,
        noBackgroundMusic: typeof data.noBackgroundMusic === "boolean" ? data.noBackgroundMusic : undefined,
        startFrameUrl: resolvedInputs.startFrameUrl || resolvedInputs.imageUrl || (data.startFrameUrl as string | undefined),
        referenceImageUrls: gvpRefs || (data.referenceImageUrls as string[] | undefined),
        // Typed-handle levers (resolved generically by targetHandle in
        // input-resolver.ts): panel-typed + wired negative composed exactly
        // like generate-video; the final segment's closing frame; the Extend
        // Source (limit 1); the post-gen audio overlay; per-segment r2v
        // reference audio. Inert on plugin versions predating their
        // consumption (extra payload keys are ignored by the handler).
        negativePrompt: composeNegative(resolveRefs(data.negativePrompt as string | undefined, refMap), resolvedInputs.negativePrompt) || undefined,
        endFrameUrl: resolvedInputs.endFrameUrl,
        extendVideoUrl: resolvedInputs.referenceVideoUrls?.[0],
        audioUrl: resolvedInputs.audioUrl,
        referenceAudioUrls: resolvedInputs.referenceAudioUrls,
        // Planner override + PLAN-ONLY mode — fail-safe narrowed; inert on
        // plugin versions predating them (extra keys ignored by the handler).
        plannerModel: typeof data.plannerModel === "string" && data.plannerModel ? data.plannerModel : undefined,
        planOnly: data.planOnly === true ? true : undefined,
        contextTailSec: typeof data.contextTailSec === "number" ? data.contextTailSec : undefined,
        autoCastFromAnalysis: data.autoCastFromAnalysis === true ? true : undefined,
        plannerMode: data.plannerMode === "fidelity" || data.plannerMode === "condense" || data.plannerMode === "anchored" || data.plannerMode === "hybrid" || data.plannerMode === "hybrid-plus" || data.plannerMode === "hybrid-max" ? data.plannerMode : undefined,
        rollingRefs: data.rollingRefs === true ? true : undefined,
        wordCut: data.wordCut === true ? true : undefined,
        shotTimestamps: data.shotTimestamps === true ? true : undefined,
        segmentMode: data.segmentMode === "short" || data.segmentMode === "long" || data.segmentMode === "max" ? data.segmentMode : undefined,
        sourceSegmentDurations: Array.isArray(data.sourceSegmentDurations) ? data.sourceSegmentDurations : undefined,
        preferredSegmentSec: typeof data.preferredSegmentSec === "number" ? data.preferredSegmentSec : undefined,
        // EXPLICIT scene-aligned durations (2026-08-03) — passed VERBATIM; the
        // reserve (node-executor override) and the plugin route both validate
        // the same array, so quote/reserve/plan cannot drift. Non-number
        // entries are left for the money-side validator to reject loudly.
        segmentDurations:
          Array.isArray(data.segmentDurations) && data.segmentDurations.length > 0
            ? (data.segmentDurations as number[])
            : undefined,
        // Render method (2026-08-03): only the "keyframes" opt-in rides the
        // wire — absent/"extend" emits undefined (dropped by JSON
        // serialization), keeping pre-renderMethod payloads byte-identical.
        // COERCE, don't fail (2026-08-05): `renderMethod` defaults to "extend",
        // but extend sends the previous segment's tail as a reference VIDEO,
        // which only the r2v family accepts — pricing refuses the combination
        // rather than reserve credits for a run that cannot render. A provider
        // that cannot extend has exactly ONE method available, so an ABSENT
        // choice resolves to it here, at the single point where node data
        // becomes the wire payload. Without this, every workflow using a
        // provider blessed on 2026-08-05 fails on first run unless its panel
        // happened to be opened (the editor's fail-safe snap) — imported
        // workflows and API callers had no such chance.
        //
        // An EXPLICIT "extend" is still rejected downstream: that is a stated
        // user choice the provider cannot honour, and silently changing it
        // would bill a different run from the one requested.
        renderMethod:
          data.renderMethod === "keyframes" || !supportsExtendRender(gvpProvider)
            ? "keyframes"
            : undefined,
        // ANCHOR MODE — how much a keyframes run pins its shots to
        // pre-generated stills. Goes through the SAME shared resolver the
        // canvas Run path uses, so a workflow run and the Run button request
        // the identical mode. "auto"/absent → undefined (dropped by JSON
        // serialization), keeping pre-anchorMode payloads byte-identical.
        anchorMode: resolveGvpAnchorWire(typeof data.anchorMode === "string" ? data.anchorMode : undefined, gvpProvider),
        audioTail: data.audioTail === true ? true : undefined,
        overlapAnchor: data.overlapAnchor === true ? true : undefined,
        overlapAnchorMode: data.overlapAnchor === true && data.overlapAnchorMode === "last-frame" ? "last-frame" : undefined,
        smartCutMode: data.smartCutMode === "preroll-keep-prev" || data.smartCutMode === "preroll-keep-next" ? data.smartCutMode : undefined,
        smartCutAudio: data.smartCutAudio === true ? true : undefined,
        // Best-pair search windows — clamped through the SAME shared helper the
        // canvas Run path uses, so the two send paths can't disagree about what
        // the engine accepts. Absent/garbage → undefined → engine default 8/8.
        smartCutFramesPrev: clampSmartCutWindow(data.smartCutFramesPrev),
        smartCutFramesNext: clampSmartCutWindow(data.smartCutFramesNext),
        usageLogId,
      })
    }

    case "edit-video-pro": {
      // Replace-span Seedance-2 bridge (private-plugin engine — see
      // ee/billing/edit-video-pro-credits.ts). Deliberately THIN: no
      // reservation logic here (same reasoning as generate-video-pro above);
      // node-executor's computeEditVideoProCreditOverride probes + clamps +
      // stamps proPricing on this same payload object before reserving.
      // `type: "edit-video-pro"` is the payload marker that override gates on.
      // A model Edit Video Pro does not offer (Seedance 2.5 Flash) is refused
      // here, before any job row or hold (a stored or imported node).
      const evpRefusal = editVideoProProviderRefusal((data.provider as string | undefined) ?? "seedance-2")
      if (evpRefusal) throw new Error(evpRefusal)
      return simpleResult("edit-video-pro", "edit-video-pro", {
        jobId,
        type: "edit-video-pro",
        mode: (data.mode as string | undefined) ?? "replace",
        videoUrl: resolvedInputs.videoUrl || (data.videoUrl as string | undefined),
        spanStart: data.spanStart as number | undefined,
        spanEnd: data.spanEnd as number | undefined,
        prompt: promptFor("edit-video-pro", true),
        provider: (data.provider as string | undefined) ?? "seedance-2",
        generateAudio: data.generateAudio as boolean | undefined,
        referenceImageUrls: resolvedInputs.referenceImageUrls || (data.referenceImageUrls as string[] | undefined),
        usageLogId,
      })
    }

    case "dubbing": {
      // B4c: a dub speaks in clones of its source's speakers, or in voices the
      // service picks, so a voice lock refuses it (the route does the same), here
      // before the reservation, the source's import check and dispatch.
      refuseUnnamedVoicesTheLockRefuses(DUBBING_VOICE_LOCK_MESSAGE)
      // Seed Audio 1.5: the wired video, dubbed into one of its 30 languages.
      // The executor checks the language and measures the video before the hold
      // (lib/seed-audio-input.ts) and reserves the measured row.
      if (data.provider === SEED_AUDIO_DUBBING_ID) {
        // It dubs a video only: wired audio or a source link is not one.
        const seedDubVideo = resolvedInputs.videoUrl || (data.videoUrl as string | undefined)
        if (!seedDubVideo) {
          throw codedMediaRefusal("video_required", `Node "${(data.label as string | undefined) || "Dubbing"}": Seed Audio 1.5 dubs a video — connect one.`)
        }
        return simpleResult("dubbing", SEED_AUDIO_DUBBING_ID, {
          jobId,
          provider: SEED_AUDIO_DUBBING_ID,
          videoUrl: seedDubVideo,
          targetLanguage: data.targetLanguage,
          ...(data.outputFormat === "wav" ? { outputFormat: "wav" } : {}),
          usageLogId,
        })
      }
      // Source precedence mirrors the frontend engine: a panel sourceUrl
      // (ElevenLabs fetches the link) wins over wired inputs; among wired
      // inputs video wins over audio. Exactly one source reaches the worker.
      const dubSourceUrl = typeof data.sourceUrl === "string" && data.sourceUrl.trim() ? data.sourceUrl.trim() : undefined
      const dubVideoUrl = dubSourceUrl ? undefined : (resolvedInputs.videoUrl || (data.videoUrl as string | undefined))
      const dubAudioUrl = dubSourceUrl || dubVideoUrl ? undefined : (resolvedInputs.audioUrl || (data.audioUrl as string | undefined))
      return simpleResult("dubbing", dubbingModelIdentifier(data.targetLanguage), {
        jobId,
        audioUrl: dubAudioUrl,
        videoUrl: dubVideoUrl,
        sourceUrl: dubSourceUrl,
        targetLanguage: data.targetLanguage,
        sourceLanguage: data.sourceLanguage,
        numSpeakers: data.numSpeakers,
        disableVoiceCloning: data.disableVoiceCloning,
        dropBackgroundAudio: data.dropBackgroundAudio,
        startTime: data.startTime,
        endTime: data.endTime,
        highestResolution: data.highestResolution,
        useProfanityFilter: data.useProfanityFilter,
        targetAccent: data.targetAccent,
        watermark: data.watermark,
        // A link to a page is an import the service makes for this run: the
        // confirmation this run's own request put on the node (a run-only
        // field), for the run's read (node-executor) and the worker's spend.
        ...(dubSourceUrl && typeof data.rightsConfirmationId === "string" && data.rightsConfirmationId.trim()
          ? { confirmationId: data.rightsConfirmationId.trim() }
          : {}),
        usageLogId,
      })
    }

    case "voice-remix":
      return simpleResult("voice-remix", "elevenlabs-voice-remix", {
        jobId,
        voiceDescription: applyPromptAffixes(data.voiceDescription as string | undefined, readPromptAffixes(data), refMap),
        text: resolvedInputs.prompt || resolveRefs(data.text as string | undefined, refMap),
        usageLogId,
      })

    case "voice-design": {
      const audioStyle = collectAudioStyleHints(node, "voice-design", buildCtx)
      const userVoiceDesc = applyPromptAffixes(data.voiceDescription as string | undefined, readPromptAffixes(data), refMap) ?? ""
      const composed = truncateForField(audioStyle.text, userVoiceDesc, 1000)
      const finalVoiceDescription = appendField(userVoiceDesc, composed)
      return simpleResult("voice-design", "elevenlabs-voice-design", {
        jobId,
        text: resolvedInputs.prompt || resolveRefs(data.text as string | undefined, refMap),
        voiceDescription: finalVoiceDescription,
        model: data.model,
        loudness: data.loudness,
        guidanceScale: data.guidanceScale,
        seed: data.seed,
        quality: data.quality,
        shouldEnhance: data.shouldEnhance,
        usageLogId,
      })
    }

    case "forced-alignment":
      return simpleResult("forced-alignment", FORCED_ALIGNMENT_CREDIT_ID, {
        jobId,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        transcript: applyPromptAffixes(resolvedInputs.prompt || resolveRefs(data.transcript as string | undefined, refMap), readPromptAffixes(data), refMap),
        usageLogId,
      })

    // --- Suno ---
    case "suno-generate": {
      const sunoGenCreditId = sunoCreditType(data.model as string | undefined, "suno-generate", data.maxMode)
      // Delegate the custom-mode / connected-picker fold to the shared
      // assembler — the single source of truth shared with the FE run +
      // editor preview. `throwOnEmpty: false`: the orchestrator never rejects
      // an empty prompt here (an empty payload surfaces as a provider error
      // downstream, as before). This reconciles the prior BE divergences
      // toward the FE: skip truncation when the user field is empty (B),
      // `||`-precedence vocalGender (D), and `|| undefined` normalization of
      // model/style/title/negativeStyle/lyrics (E).
      const result = assembleSunoInput({
        node,
        graph: { nodes: buildCtx?.nodes ?? [], edges: buildCtx?.edges ?? [] },
        userPrompt: applyPromptAffixes(
          resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap),
          readPromptAffixes(data), refMap) || "",
        lyrics: resolveRefs(data.lyrics as string | undefined, refMap),
        persona: resolvePersona(resolvedInputs, data),
        throwOnEmpty: false,
      })
      const maxProblem = sunoMaxProblem(result, true)
      if (maxProblem) throw new Error(maxProblem)
      return simpleResult("suno-generate", sunoGenCreditId, { jobId, ...result, usageLogId })
    }

    case "suno-cover": {
      const hasCoverCustomFields = !!(data.style || data.title || data.lyrics)
      const sunoCoverCreditId = sunoCreditType(data.model as string | undefined, "suno-cover", data.maxMode)
      // The source track is mandatory — Suno Cover has nothing to cover
      // without it, and KIE's own validator rejects an absent/empty
      // uploadUrl outright ("uploadUrl cannot be null", spec §11.3). Fail
      // fast before reserving credits (mirrors AI Audit's video_required
      // above) instead of letting an orchestrated run with nothing wired
      // reach KIE with `undefined` (the node's own defaultData seeds
      // uploadUrl: "", which is equally falsy here). A Video URL node wired in
      // gives the track it fetched (videoLinkTrackInto), never its page link.
      const coverUploadUrl =
        videoLinkTrackInto(node.id, buildCtx) || resolvedInputs.uploadUrl || resolvedInputs.audioUrl || data.uploadUrl || data.audioUrl
      // A wired Suno track carries its ids beside its URL. Which of the two the
      // run covers is decided with the route's rule before the reservation
      // (lib/suno-id-source.ts, node-executor's stamp): the URL, while the gate
      // `SUNO_COVER_BY_ID_WHEN_FILE_PRESENT` is closed. Both ids or neither.
      const coverIds = resolvedInputs.sunoTaskId && resolvedInputs.sunoTrackId
        ? { taskId: resolvedInputs.sunoTaskId, audioId: resolvedInputs.sunoTrackId }
        : {}
      if (!coverUploadUrl && !("taskId" in coverIds)) {
        throw codedMediaRefusal("audio_required", "connect an audio track to the Suno Cover node")
      }
      return simpleResult("suno-cover", sunoCoverCreditId, {
        ...(data.maxMode === true ? { maxMode: true } : {}),
        jobId,
        prompt: applyPromptAffixes(resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap), readPromptAffixes(data), refMap),
        ...coverIds,
        uploadUrl: coverUploadUrl || undefined,
        model: data.model,
        lyrics: resolveRefs(data.lyrics as string | undefined, refMap),
        style: data.style,
        title: data.title,
        negativeStyle: data.negativeStyle,
        vocalGender: data.vocalGender,
        customMode: data.customMode ?? hasCoverCustomFields,
        instrumental: data.instrumental ?? false,
        ...resolvePersona(resolvedInputs, data),
        usageLogId,
      })
    }

    case "suno-extend": {
      // Suno consumer ids (here and the cases below): a wired connection, then
      // the node's MANUAL field — the same two-step rule the canvas applies and
      // the config panel states. `data.sunoTrackId` / `data.sunoTaskId` on a
      // consumer are the ids of its OWN last output (stamped after a run for
      // the next hop), never an input: reading them before the manual field
      // made a stale self-stamp shadow a hand-typed id on orchestrator runs
      // (#819 review).
      const sunoExtCreditId = sunoCreditType(data.model as string | undefined, "suno-extend", data.maxMode)
      return simpleResult("suno-extend", sunoExtCreditId, {
        ...(data.maxMode === true ? { maxMode: true } : {}),
        jobId,
        audioId: resolvedInputs.sunoTrackId || data.audioId,
        defaultParamFlag: data.defaultParamFlag ?? true,
        prompt: applyPromptAffixes(resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap), readPromptAffixes(data), refMap),
        model: data.model,
        style: data.style,
        title: data.title,
        continueAt: data.continueAt ?? data.continueFrom,
        negativeStyle: data.negativeStyle,
        vocalGender: data.vocalGender,
        styleWeight: data.styleWeight,
        weirdnessConstraint: data.weirdnessConstraint,
        audioWeight: data.audioWeight,
        ...resolvePersona(resolvedInputs, data),
        usageLogId,
      })
    }

    case "suno-lyrics":
      return simpleResult("suno-lyrics", "suno-lyrics", {
        jobId,
        prompt: applyPromptAffixes(resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap), readPromptAffixes(data), refMap),
        usageLogId,
      })

    case "suno-separate": {
      // The mode and the instrument are coerced, not passed through: the
      // route's Zod enums guard only the direct API, and a value written into
      // workflow JSON (MCP, an import) would otherwise reach the provider
      // after the credit hold. An unknown mode runs as vocals + instrumental,
      // an unknown instrument as the default — and the price follows the
      // coerced mode, the same shared rule the route's creditGuard reads.
      const separateType: SunoSeparateType = SUNO_SEPARATE_TYPES.includes(data.type as SunoSeparateType)
        ? (data.type as SunoSeparateType)
        : "separate_vocal"
      const sepStemName: SunoStemName | undefined =
        separateType !== "split_stem_advanced"
          ? undefined
          : SUNO_STEM_NAMES.includes(data.stemName as SunoStemName)
            ? (data.stemName as SunoStemName)
            : DEFAULT_SUNO_STEM_NAME
      // The source: a task id (wired, else the node's own) separates the Suno
      // track, else the wired audio by URL — the rule execute-node applies
      // (@nodaro/render-rules suno-separate-source.ts). Never both. With
      // neither, the node fails here rather than reaching the worker (or the
      // cloud relay) with no source.
      const sepSource = pickSunoSeparateSource({
        taskIds: [resolvedInputs.sunoTaskId, data.taskId],
        audioIds: [resolvedInputs.sunoTrackId, data.audioId],
        audioUrl: resolvedInputs.audioUrl,
      })
      if (!sepSource) {
        throw codedMediaRefusal("audio_required", "connect a Suno track or any audio to the Suno Separate node")
      }
      // The worker reads `separateType` (the route's enqueue key); a `type`
      // key here was ignored, so every server-run split ran as vocals.
      return simpleResult("suno-separate", sunoSeparateCreditId(separateType), {
        jobId,
        ...sepSource,
        separateType,
        ...(sepStemName ? { stemName: sepStemName } : {}),
        ...(data.fallbackToDemucs === true ? { fallbackToDemucs: true } : {}),
        usageLogId,
      })
    }

    case "suno-music-video":
      return simpleResult("suno-music-video", "suno-music-video", {
        jobId,
        taskId: resolvedInputs.sunoTaskId || data.taskId,
        audioId: resolvedInputs.sunoTrackId || data.audioId,
        usageLogId,
      })

    case "suno-mashup": {
      // The Vocals choice (decided 2026-12-05): both songs' own words or one
      // song's (the worker reads them), music only, or the node's lyrics (typed, or a
      // wired text through its `field-lyrics` mapping). A node from before the
      // choice reads as the songs' own words; its custom mode and excluded
      // styles are no longer sent (the mashup endpoint has neither).
      const vocalsRefusal = sunoMashupVocalsRefusal(data.vocals) ?? sunoMashupLinesPerTurnRefusal(data.linesPerTurn)
      if (vocalsRefusal) throw new Error(vocalsRefusal)
      // Both songs, before any hold: the worker reads each song's words, and
      // a run with one song has nothing to blend it with.
      const mashupSongs = (resolvedInputs.uploadUrlList || [resolvedInputs.audioUrl, resolvedInputs.audioUrl2]).filter(Boolean)
      if (mashupSongs.length !== 2) {
        throw new Error("Suno Mashup needs two songs: connect one to Audio 1 and one to Audio 2")
      }
      const mashupVocals = sunoMashupVocalsOf(data.vocals)
      const mashupLyrics = mashupVocals === "lyrics" ? resolveRefs(data.lyrics as string | undefined, refMap)?.trim() : undefined
      if (mashupVocals === "lyrics" && !mashupLyrics) {
        throw new Error("Suno Mashup: write the lyrics, or connect a text to the Lyrics input, or choose another Vocals option")
      }
      if (mashupLyrics && mashupLyrics.length > SUNO_MASHUP_LYRICS_MAX) {
        throw new Error(`Suno Mashup: the lyrics must be at most ${SUNO_MASHUP_LYRICS_MAX} characters`)
      }
      // Held under its Vocals choice's own price row, as the route holds it.
      return simpleResult("suno-mashup", sunoMashupCreditId(mashupVocals, data.maxMode), {
        ...(data.maxMode === true ? { maxMode: true } : {}),
        jobId,
        uploadUrlList: mashupSongs,
        model: data.model,
        style: data.style,
        title: data.title,
        vocalGender: data.vocalGender,
        vocals: mashupVocals,
        linesPerTurn: sunoMashupLinesPerTurnOf(data.linesPerTurn),
        ...(mashupLyrics ? { lyrics: mashupLyrics } : {}),
        usageLogId,
      })
    }

    case "suno-replace-section":
      return simpleResult("suno-replace-section", sunoMaxCreditId("suno-replace-section", data.maxMode), {
        ...(data.model ? { model: data.model } : {}),
        ...(data.maxMode === true ? { maxMode: true } : {}),
        jobId,
        taskId: resolvedInputs.sunoTaskId || data.taskId,
        audioId: resolvedInputs.sunoTrackId || data.audioId,
        infillStartS: data.infillStartS ?? 0,
        infillEndS: data.infillEndS ?? 30,
        prompt: promptFor("suno-replace-section"),
        tags: data.tags,
        title: data.title,
        fullLyrics: data.fullLyrics || undefined,
        negativeTags: data.negativeTags || undefined,
        usageLogId,
      })

    case "suno-add-instrumental": {
      // Add Instrumental has no prompt: it is directed by its style.
      const tooLong = sunoAddTrackPayloadProblem({ data })
      if (tooLong) throw new Error(`Suno Add Instrumental: ${tooLong}`)
      const addTrack = sunoAddTrackPayload({ jobId, data, resolvedInputs, usageLogId })
      if (!addTrack) throw codedMediaRefusal("audio_required", "connect a song to the Suno Add Instrumental node")
      return simpleResult("suno-add-instrumental", sunoMaxCreditId("suno-add-instrumental", data.maxMode), { ...addTrack, ...(data.maxMode === true ? { maxMode: true } : {}) })
    }

    case "suno-add-vocals": {
      // The lyrics or the direction, a wired prompt first.
      const lyrics = resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap)
      const tooLong = sunoAddTrackPayloadProblem({ data, prompt: lyrics })
      if (tooLong) throw new Error(`Suno Add Vocals: ${tooLong}`)
      const addTrack = sunoAddTrackPayload({ jobId, data, resolvedInputs, prompt: lyrics, usageLogId })
      if (!addTrack) throw codedMediaRefusal("audio_required", "connect a song to the Suno Add Vocals node")
      return simpleResult("suno-add-vocals", sunoMaxCreditId("suno-add-vocals", data.maxMode), { ...addTrack, ...(data.maxMode === true ? { maxMode: true } : {}) })
    }

    case "suno-convert-wav": {
      // A wired Suno Separate stem with no Suno ids (Demucs made the
      // separation, or it was saved before stem ids were kept) cannot be
      // converted: refused here, before anything is reserved, as the route
      // refuses it (decided 2026-11-17).
      if (resolvedInputs.sunoStemUnavailable) {
        const err = new Error(resolvedInputs.sunoStemUnavailable === "demucs" ? SUNO_WAV_DEMUCS_MESSAGE : SUNO_WAV_NO_STEM_IDS_MESSAGE) as Error & { errorCode?: string }
        err.errorCode = SUNO_WAV_STEM_CODE
        throw err
      }
      return simpleResult("suno-convert-wav", "suno-convert-wav", {
        jobId,
        taskId: resolvedInputs.sunoTaskId || data.taskId,
        audioId: resolvedInputs.sunoTrackId || data.audioId,
        usageLogId,
      })
    }

    case "suno-upload-extend": {
      // Same requirement as suno-cover above — Suno Upload Extend has no
      // Suno-side fallback (unlike suno-extend's audioId), so an absent
      // uploadUrl is fatal. This node's own defaultData has no `uploadUrl`
      // key at all, so an unwired orchestrated run resolves straight to
      // `undefined` and hits the identical KIE "uploadUrl cannot be null"
      // (spec §11.3). Fail fast before reserving credits rather than let
      // the request reach KIE.
      const uploadExtendUrl = resolvedInputs.audioUrl || data.uploadUrl || data.audioUrl
      if (!uploadExtendUrl) {
        throw codedMediaRefusal("audio_required", "connect an audio track to the Suno Upload Extend node")
      }
      return simpleResult("suno-upload-extend", sunoMaxCreditId("suno-upload-extend", data.maxMode), {
        ...(data.maxMode === true ? { maxMode: true } : {}),
        jobId,
        uploadUrl: uploadExtendUrl,
        prompt: applyPromptAffixes(resolveRefs(data.prompt as string | undefined, refMap), readPromptAffixes(data), refMap),
        // Route schema requires continueAt as a non-negative number; default to
        // 0 (extend from start) to match the frontend single-node behaviour.
        continueAt: (data.continueAt as number | undefined) ?? 0,
        defaultParamFlag: data.defaultParamFlag ?? true,
        instrumental: (data.instrumental as boolean | undefined) ?? false,
        model: data.model,
        style: resolvedInputs.prompt || data.style,
        title: data.title,
        negativeStyle: data.negativeStyle,
        vocalGender: data.vocalGender,
        usageLogId,
      })
    }

    // --- Transcription / OCR ---
    case "transcribe": {
      const provider = (data.provider as string) ?? DEFAULT_TRANSCRIBE_NODE_PROVIDER
      // A Video URL node wired in gives the track it fetched (videoLinkTrackInto).
      const transcribeAudioUrl =
        videoLinkTrackInto(node.id, buildCtx) || resolvedInputs.audioUrl || resolvedInputs.videoUrl || data.audioUrl

      // Word timings only make the `json` (Transcript) handle useful, and the
      // two whisper providers omit them unless asked (elevenlabs-stt is always
      // word-level). Turn them on when — and only when — the json handle is
      // actually consumed, so text-only runs stay byte-identical. Data-driven
      // off the graph, never a hardcoded default.
      const jsonWired = Boolean(
        buildCtx?.edges?.some((e) => e.source === node.id && e.sourceHandle === "json"),
      )
      // An EXPLICIT `wordTimestamps: true` on a lane that cannot honour it is
      // refused HERE — before node-executor reserves a credit — instead of being
      // coerced to false. Coercing it billed a transcription that came back with
      // `words: []`, and the add-captions node downstream then failed on the
      // empty word list: the user paid for an answer that could not contain what
      // they asked for. Same refusal text as `/v1/transcribe` and
      // `transcribe()`, from the one shared helper.
      // A translation (Nemotron 3.5 Transcribe only) is refused here too, for
      // the same reason: an engine that cannot translate, a language it does
      // not translate into, or an explicit word-timings request beside it —
      // never coerced, never after the reserve.
      const targetLanguage = transcribeTargetLanguageOf(data.targetLanguage)
      const translationRefusal = transcribeTranslationRefusal(provider, targetLanguage, data.wordTimestamps === true)
      if (translationRefusal) throw new Error(`transcribe: ${translationRefusal}`)
      if (data.wordTimestamps === true) {
        const refusal = transcribeWordTimestampsRefusal(provider)
        if (refusal) throw new Error(`transcribe: ${refusal}`)
      }
      // …and only when the RESOLVED lane can actually deliver them. The INFERRED
      // flag (json handle wired) is the platform's own, not asked for by the
      // user, so an incapable lane must degrade to a segments-only transcript —
      // exactly what this node did before word timings existed — not turn a
      // working run into a `transcribe()` refusal thrown AFTER the credits
      // reserve. A translation is the same: it carries no word timings, and KIE
      // refuses the pair, so the inferred flag is off while translating (a
      // translation feeding captions is refused before the run, as wordless).
      const wordTimestamps =
        (jsonWired || Boolean(data.wordTimestamps)) &&
        transcribeLaneSupportsWordTimestamps(provider) &&
        targetLanguage === undefined
      return {
        jobName: "transcribe",
        queueName: "video-generation",
        modelIdentifier: provider,
        payload: {
          jobId,
          audioUrl: transcribeAudioUrl,
          provider,
          language: data.language,
          diarize: data.diarize,
          tagAudioEvents: data.tagAudioEvents,
          wordTimestamps,
          ...(targetLanguage ? { targetLanguage } : {}),
          usageLogId,
        },
      }
    }

    // --- FFmpeg processing (0 credits) ---
    case "combine-videos": {
      let combineVideoUrls = resolvedInputs.videoUrls || data.videoUrls || []
      // Apply user-configured clip ordering if available (matches frontend logic)
      const clipOrder = data.clipOrder as string[] | undefined
      const sourceEntries = resolvedInputs.videoUrlsWithSourceIds
      let upstreamDurations: Array<number | undefined> | undefined
      if (clipOrder?.length && sourceEntries?.length) {
        const ordered: string[] = []
        const orderedDurations: Array<number | undefined> = []
        for (const nodeId of clipOrder) {
          const entry = sourceEntries.find((e) => e.nodeId === nodeId)
          if (entry) {
            ordered.push(entry.url)
            orderedDurations.push(entry.duration)
          }
        }
        if (ordered.length >= 2) {
          combineVideoUrls = ordered
          upstreamDurations = orderedDurations
        }
      } else if (sourceEntries?.length) {
        upstreamDurations = sourceEntries.map((e) => e.duration)
      }
      return ffmpegResult("combine-videos", {
        jobId,
        videoUrls: combineVideoUrls,
        transition: data.transition ?? "cut",
        transitionDuration: data.transitionDuration ?? 0.5,
        audioMode: data.audioMode ?? "crossfade",
        // Worker reads audioCrossfadeCurve (resolveAudioCrossfadeCurve); dropping
        // it forced every workflow run back to the linear curve.
        audioCrossfadeCurve: data.audioCrossfadeCurve,
        // Audio-only crossfade length; undefined → provider falls back to
        // transitionDuration (pre-split workflows).
        audioCrossfadeDuration: data.audioCrossfadeDuration as number | undefined,
        smartCutEnabled: (data.smartCutEnabled as boolean) ?? false,
        // Cut-point algorithm; unknown/legacy values degrade to best-pair
        // (the pre-mode behavior) at the worker's ?? fallback.
        smartCutMode: data.smartCutMode === "preroll-keep-prev" || data.smartCutMode === "preroll-keep-next" ? data.smartCutMode : undefined,
        // Clamped through the SAME shared helper the canvas Run path uses (and
        // the generate-video-pro case above): a stale or hand-edited node value
        // degrades to a legal request instead of 400-ing the whole run at the
        // route's Zod.
        smartCutFramesPrev: clampSmartCutWindow(data.smartCutFramesPrev),
        smartCutFramesNext: clampSmartCutWindow(data.smartCutFramesNext),
        // Unset trims default to start 1 / end 2 (the user-validated
        // continuation recipe) — same defaults as the route's Zod.
        trimStartFrames: (data.trimStartFrames as number) ?? 1,
        trimEndFrames: (data.trimEndFrames as number) ?? 2,
        upstreamDurations,
        usageLogId,
      })
    }

    // Speaker View (C3.2): the edit, the transcript and the node's settings to
    // the cloud plugin's renderer. Refused here — the rule's words, and "not
    // priced yet" should its price be withdrawn — before a render is paid
    // for; reserved on its quality's row in its price tier (C4). The case is thin:
    // `buildSpeakerViewPayload` holds the logic (and the rule it shares with
    // the editor's badge).
    case "speaker-view": {
      const clipKey = applyEdlClipKey(node, buildCtx)
      const planBasis = applyEdlPlanBasis(node, buildCtx)
      const built = buildSpeakerViewPayload({
        nodeId: node.id,
        jobId,
        usageLogId,
        data: data as Record<string, unknown>,
        edl: resolvedInputs.edl ?? (data.edl as unknown),
        transcript: resolvedInputs.transcript ?? (data.transcript as unknown),
        ...(resolvedInputs.videoUrl ? { videoUrl: resolvedInputs.videoUrl } : {}),
        ...(buildCtx?.speakerViewClip ? { clip: buildCtx.speakerViewClip } : {}),
        clipKey,
        planBasis,
        ...(buildCtx?.speakerViewTracks ? { tracked: buildCtx.speakerViewTracks } : {}),
        ...(buildCtx?.listRow !== undefined ? { listRow: buildCtx.listRow } : {}),
      })
      return simpleResult("speaker-view", built.creditId, built.payload)
    }

    // Speaker Frames (P3.6): where each speaker's face is, per camera. The
    // edit folds onto the `edl` wire (a clip pack is ONE run, P3-24 (a));
    // refused here — the plugin's scope — before anything is reserved; the
    // reserve is the scope's frames in started blocks of 1,000
    // (`speakerFramesCreditOverride`). `buildSpeakerFramesPayload` holds the logic.
    case "speaker-frames": {
      const built = buildSpeakerFramesPayload({
        nodeId: node.id,
        jobId,
        usageLogId,
        data: data as Record<string, unknown>,
        edits: resolvedInputs.inputs,
        edl: resolvedInputs.edl ?? (data.edl as unknown),
        videoUrl: resolvedInputs.videoUrl,
        transcript: resolvedInputs.transcript ?? (data.transcript as unknown),
      })
      return simpleResult("speaker-frames", built.creditId, built.payload)
    }

    case "apply-edl": {
      // The EDL arrives stringified on the `edl` json handle (or inline on
      // data.edl). Build the ONE effective EDL — same helper the route uses —
      // and validate it HERE so a bad/unresolvable EDL fails the run before a
      // paid render (parity with the route's 400), not with "Unknown node type"
      // or a mid-render ffmpeg error.
      const rawEdlInput = resolvedInputs.edl ?? (data.edl as unknown)
      const rawEdl = typeof rawEdlInput === "string" ? parseJsonOrUndefined(rawEdlInput) : rawEdlInput
      const output = data.output === "audio" ? "audio" : "video"
      const quality = renderRunQuality(data as Record<string, unknown>)
      const crossfadeMs = typeof data.crossfadeMs === "number" ? data.crossfadeMs : 0
      const effectiveEdl = buildEffectiveEdl(rawEdl, { crossfadeMs, sourceOverrides: resolvedInputs.sources })
      const validation = validateEffectiveEdl(effectiveEdl, output)
      if (!validation.ok) {
        const shown = validation.issues.slice(0, 3)
        const more = validation.issues.length - shown.length
        throw new Error(`apply-edl: invalid EDL — ${shown.join("; ")}${more > 0 ? ` (+${more} more)` : ""}`)
      }
      const transcript = resolvedInputs.transcript ?? (typeof data.transcript === "string" ? data.transcript : undefined)
      // The plan clip this iteration cuts (A1b): taken from the Edit Plan ROW
      // the iteration reads, never from the EDL rendered here — Camera Switch
      // can move a clip's outer span inward. Stamped on the result as given.
      const clipKey = applyEdlClipKey(node, buildCtx)
      // The plan value it cuts (A3-1) — only when it reads the plan's own value
      // (the same-run rule) — and its own settings with the effective sources.
      const planBasis = applyEdlPlanBasis(node, buildCtx)
      const renderBasis = effectiveRenderBasis(effectiveEdl, { output, crossfadeMs })
      // The job is always `apply-edl`; the run reserves on the row of its
      // quality (a preview on `apply-edl:proxy`) — the id the route reserves
      // on, and the one applyEdlCreditOverride prices from `payload.quality`.
      return ffmpegResult(
        "apply-edl",
        {
          jobId,
          edl: effectiveEdl,
          transcript,
          output,
          quality,
          ...(clipKey ? { clipKey } : {}),
          ...(planBasis ? { planBasis } : {}),
          renderBasis,
          usageLogId,
        },
        applyEdlCreditId(quality),
      )
    }

    case "assemble-narrated-video": {
      const videoUrls = (resolvedInputs.videoUrls || (data.videoUrls as string[] | undefined) || []) as string[]
      const audioUrls = (resolvedInputs.audioUrls || (data.audioUrls as string[] | undefined) || []) as string[]
      // Pairing semantics mirror the frontend executor (execute-node.ts): block i
      // = video[i] + audio[i], index-paired by the "video"/"audio" target
      // handles' connection order (routed via input-resolver's routeVideoOutput /
      // routeAudioOutput, same accumulator combine-videos / mix-audio use). Audio
      // SHORTER than video is valid — trailing blocks are video-only passthrough
      // (assembleNarratedVideo keeps the clip's own audio when no voice is
      // paired). Audio LONGER than video is a pre-flight error: fail before
      // enqueuing instead of silently dropping the extra voice clips.
      if (audioUrls.length > videoUrls.length) {
        throw new Error(
          `Assemble Narrated Video: ${audioUrls.length} voice clips but only ${videoUrls.length} video clips — connect at most one voice clip per video clip`,
        )
      }
      const blocks = videoUrls.map((videoUrl, i) => {
        const audioUrl = audioUrls[i]
        return audioUrl ? { videoUrl, audioUrl } : { videoUrl }
      })
      return ffmpegResult("assemble-narrated-video", {
        jobId,
        blocks,
        voiceVolume: (data.voiceVolume as number | undefined) ?? 100,
        clipAudioVolume: (data.clipAudioVolume as number | undefined) ?? 40,
        maxSlowdown: (data.maxSlowdown as number | undefined) ?? 1.5,
        trimStartFrames: (data.trimStartFrames as number | undefined) ?? 0,
        trimEndFrames: (data.trimEndFrames as number | undefined) ?? 0,
        usageLogId,
      })
    }

    case "image-collage": {
      let collageImageUrls =
        resolvedInputs.imageUrls || (data.imageUrls as string[] | undefined) || []
      const resolution = (data.resolution as string | undefined) === "4K" ? "4K" : "2K"
      let withSourceIds = resolvedInputs.imageUrlsWithSourceIds
      // User-configured input ordering (config-panel drag list). Unlike
      // combine-videos' clipOrder .find() lookup, a collage source can
      // contribute SEVERAL images through one edge (a List) — so each listed
      // source moves ALL its entries as a contiguous block, and unlisted
      // sources append in edge order. Mirrors frontend execute-node.ts.
      const collageImageOrder = data.imageOrder as string[] | undefined
      if (collageImageOrder?.length && withSourceIds?.length === collageImageUrls.length) {
        const listed = new Set(collageImageOrder)
        const ordered = [
          ...collageImageOrder.flatMap((nodeId) => withSourceIds!.filter((e) => e.nodeId === nodeId)),
          ...withSourceIds!.filter((e) => !listed.has(e.nodeId)),
        ]
        if (ordered.length === collageImageUrls.length) {
          withSourceIds = ordered
          collageImageUrls = ordered.map((e) => e.url)
        }
      }
      // Per-image size hints (0 auto / 1 big / 2 medium / 3 small). Editor
      // workflows key them by SOURCE NODE ID (data.imageSizeBySource) — align
      // to the accumulated wire order via imageUrlsWithSourceIds (pushed in
      // lockstep with imageUrls). API-authored workflows may instead carry a
      // raw index-aligned data.imageSizes array next to data.imageUrls.
      const clampSize = (v: unknown): number =>
        typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 3 ? v : 0
      const sizeBySource = data.imageSizeBySource as Record<string, number> | undefined
      let collageImageSizes: number[] | undefined
      if (sizeBySource && withSourceIds && withSourceIds.length === collageImageUrls.length) {
        collageImageSizes = withSourceIds.map((e) => clampSize(sizeBySource[e.nodeId]))
      } else if (Array.isArray(data.imageSizes)) {
        collageImageSizes = (data.imageSizes as unknown[])
          .slice(0, collageImageUrls.length)
          .map(clampSize)
      }
      // All-auto is a no-op — omit so the layout takes its unhinted path.
      if (collageImageSizes && collageImageSizes.every((s) => s === 0)) {
        collageImageSizes = undefined
      }
      // Storyboard mode: 1-based sequence numbers stamped in the FINAL wire
      // order. Only forwarded when explicitly on (a stamped `false` would
      // surface as a real "Numbered: off" setting downstream).
      const numbered = data.numbered === true
      // Per-image captions — the EXACT mirror of the size-hint dual path above,
      // aligned to the SAME post-`imageOrder` `withSourceIds` so a label follows
      // its source through the reorder and a List source's label duplicates onto
      // every image it contributes. Editor workflows key by SOURCE NODE ID
      // (data.imageLabelBySource); API-authored workflows carry a raw
      // index-aligned data.imageLabels. Both go through the SAME sanitizer the
      // HTTP route uses (trim, control/bidi strip, 80-code-point cap, "" → null;
      // all-empty → undefined so the key is omitted) — this path bypasses route
      // Zod, and the result lands in jobs.input_data (JSONB rejects a NUL).
      const labelBySource = data.imageLabelBySource as Record<string, string> | undefined
      let collageImageLabels: (string | null)[] | undefined
      if (labelBySource && withSourceIds && withSourceIds.length === collageImageUrls.length) {
        collageImageLabels = normalizeCollageLabels(withSourceIds.map((e) => labelBySource[e.nodeId]))
      } else if (Array.isArray(data.imageLabels)) {
        collageImageLabels = normalizeCollageLabels(data.imageLabels as unknown[], collageImageUrls.length)
      }
      return ffmpegResult(
        "image-collage",
        {
          jobId,
          imageUrls: collageImageUrls,
          ...(collageImageSizes ? { imageSizes: collageImageSizes } : {}),
          ...(numbered ? { numbered: true } : {}),
          ...(collageImageLabels ? { imageLabels: collageImageLabels } : {}),
          // Badge corner: forwarded only when it is a known value (this path
          // bypasses route Zod); the renderer defaults anything else to top-left.
          ...(data.badgePosition === "top-left" || data.badgePosition === "top-right"
            ? { badgePosition: data.badgePosition }
            : {}),
          layout: (data.layout as string | undefined) ?? "smart",
          resolution,
          aspectRatio: (data.aspectRatio as string | undefined) ?? "1:1",
          gap: (data.gap as number | undefined) ?? 24,
          backgroundColor: (data.backgroundColor as string | undefined) ?? "#ffffff",
          usageLogId,
        },
        // The same resolution-priced composite id the single-node route's
        // guard and reservation use (lib/image-collage-credit-id.ts).
        imageCollageCreditModelIdentifier(resolution),
      )
    }

    case "image-overlay": {
      // Base image ← the "image" handle; overlay images ← the "overlay",
      // "overlay2".."overlay12" handles (input-resolver keys them by handle id
      // into overlayImageUrls[i]). Layer SETTINGS live on data.layers[i] —
      // index-aligned with the handles — and a connected handle whose
      // data.layers[i] is missing runs with the provider defaults. A layer
      // reaches this node ONLY through a wire (mirrors execute-node.ts —
      // an imageUrl written into data.layers[i] is ignored on both sides),
      // and the count is capped BEFORE the credit reservation.
      const dataLayers = Array.isArray(data.layers) ? (data.layers as Record<string, unknown>[]) : []
      const wiredUrls = (resolvedInputs.overlayImageUrls ?? []).slice(0, OVERLAY_MAX_LAYERS)
      const layers: Record<string, unknown>[] = []
      // A slot is either a wired picture (kind "image", URL from its handle) or
      // a generated layer (text / qr / shape) carried whole in data.layers[i].
      const slots = Math.min(OVERLAY_MAX_LAYERS, Math.max(wiredUrls.length, dataLayers.length))
      for (let i = 0; i < slots; i++) {
        const { imageUrl: _ignored, ...cfg } = dataLayers[i] ?? {}
        const kind = typeof cfg.kind === "string" ? cfg.kind : "image"
        if (kind !== "image") {
          layers.push({ ...cfg, kind })
          continue
        }
        const imageUrl = wiredUrls[i]
        if (!imageUrl) continue
        layers.push({ ...cfg, kind: "image", imageUrl })
      }
      if (layers.length === 0) {
        throw new Error("Image Overlay needs at least one layer (connect an image to a layer handle, or add a text / shape layer)")
      }
      // A QR layer that reads its link from the QR link handle needs something
      // wired there — refuse BEFORE the reservation, with the fix in the message.
      const tickedVariantIds = Array.isArray(data.variants) ? (data.variants as unknown[]).filter((v): v is string => typeof v === "string") : []
      const wiredVariantIds = (buildCtx?.edges ?? [])
        .filter((e) => e.source === node.id)
        .map((e) => overlayVariantIdFromHandle(e.sourceHandle))
        .filter((id): id is string => !!id)
      const overlayVariantIds = Array.from(new Set([...tickedVariantIds, ...wiredVariantIds]))
      const qrText = typeof resolvedInputs.overlayQrText === "string" ? resolvedInputs.overlayQrText.trim() : ""
      const needsQrText = layers.some((l) => l.kind === "qr" && !!(l.qr as { fromInput?: boolean } | undefined)?.fromInput)
      if (needsQrText && !qrText) {
        throw new Error("Image Overlay: a QR layer reads its link from the QR link handle, but nothing is connected there")
      }
      return ffmpegResult("image-overlay", {
        jobId,
        imageUrl: resolvedInputs.imageUrl,
        layers,
        ...(qrText ? { qrText } : {}),
        ...(data.canvas && typeof data.canvas === "object" ? { canvas: data.canvas } : {}),
        ...(data.baseFit === "contain" || data.baseFit === "cover" ? { baseFit: data.baseFit } : {}),
        ...(data.outputFormat === "png" || data.outputFormat === "jpg" || data.outputFormat === "webp"
          ? { outputFormat: data.outputFormat }
          : {}),
        ...(data.maskMode === "none" || data.maskMode === "layers" || data.maskMode === "around" || data.maskMode === "outside" ? { maskMode: data.maskMode } : {}),
        ...(typeof data.maskSpread === "number" ? { maskSpread: data.maskSpread } : {}),
        // Extra platform renders: the ticked list PLUS every platform a wire
        // actually leaves through (an edge written by MCP / import / template
        // never passed the panel's tick handler). Unknown ids are dropped here
        // (the provider drops them too).
        ...(overlayVariantIds.length ? { variants: overlayVariantIds.slice(0, OVERLAY_MAX_VARIANTS) } : {}),
        usageLogId,
      })
    }

    case "merge-video-audio": {
      // Build audioTracks from resolved audioSources (matches frontend mergeVideoAudioApi shape)
      const trackSettings = (data.trackSettings as Record<string, Record<string, unknown>> | undefined) ?? {}
      const voiceoverVol = (data.voiceoverVolume as number | undefined) ?? 100
      const audioTracks = (resolvedInputs.audioSources ?? []).map((s) => {
        const settings = trackSettings[s.sourceNodeId]
        return {
          url: s.url,
          startTime: (settings?.startTime as number | undefined) ?? 0,
          volume: (settings?.volume as number | undefined) ?? voiceoverVol,
          sourceType: s.sourceType ?? (settings?.sourceType as "audio" | "video" | undefined),
        }
      })
      // If only a single audioUrl was resolved (no audioSources), add it as a track
      if (audioTracks.length === 0 && resolvedInputs.audioUrl) {
        audioTracks.push({
          url: resolvedInputs.audioUrl,
          startTime: 0,
          volume: voiceoverVol,
          sourceType: "audio" as const,
        })
      }
      return ffmpegResult("merge-video-audio", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        audioTracks,
        voiceoverVolume: voiceoverVol,
        backgroundVolume: (data.originalAudioVolume as number | undefined) ?? (data.backgroundVolume as number | undefined) ?? 30,
        keepOriginalAudio: data.keepOriginalAudio ?? true,
        usageLogId,
      })
    }

    case "trim-audio":
      return ffmpegResult("trim-audio", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || resolvedInputs.audioUrl || data.videoUrl,
        audioFormat: data.audioFormat,
        startTime: data.startTime,
        endTime: data.endTime,
        usageLogId,
      })

    case "split-media":
      // Shots mode: one part per shot of the video (no part length). A video
      // only: refused before anything is reserved when there is none, or when a
      // separate audio is wired (the route and the canvas refuse the same).
      if (data.mode === "shots") {
        const videoUrl = resolvedInputs.videoUrl || data.videoUrl
        if (!videoUrl) throw new Error("Split into Chunks: cutting at the shots needs a video — connect one to the video input.")
        if (resolvedInputs.audioUrl || data.audioUrl) {
          throw new Error("Split into Chunks: cutting at the shots splits a video and keeps its own sound — disconnect the audio input, or cut by part length.")
        }
        return ffmpegResult("split-media", { jobId, videoUrl, mode: "shots", usageLogId })
      }
      return ffmpegResult("split-media", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        // The editor's default when the node sets none (execute-node.ts).
        chunkDuration: data.chunkDuration || 10,
        // Absent → the shared default (4 s, never above the part length),
        // applied by the worker; this lane skips the route's Zod.
        minPartDuration: data.minPartDuration,
        audioFormat: data.audioFormat,
        usageLogId,
      })

    case "extract-audio":
      return ffmpegResult("extract-audio", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        usageLogId,
      })

    case "silence-detect":
      // Accepts an audio OR video source; the worker reads the shared audio
      // proxy either way. `audioUrl` carries whichever url the edge resolved.
      return ffmpegResult("silence-detect", {
        jobId,
        audioUrl: resolvedInputs.audioUrl || resolvedInputs.videoUrl || data.audioUrl,
        thresholdDb: data.thresholdDb,
        minSilenceMs: data.minSilenceMs,
        padMs: data.padMs,
        // Absent on every node but a Tighten run's own (its plan places cuts in the list).
        ...(data.allRangesMinMs !== undefined ? { allRangesMinMs: data.allRangesMinMs } : {}),
        usageLogId,
      })

    case "audio-sync": {
      // Measure 2–6 recordings' clock offsets. The source NODE id is each
      // recording's id (the result's `sourceId`, the EdlSource id an edit plan
      // mints for the same recording). Ordered by the config-panel `sourceOrder`
      // (listed first, then unlisted in wire order — the edit-plan / combine-
      // videos precedent, the SAME order the single-node Run applies), one row
      // per upstream node.
      const wiredRaw = resolvedInputs.audioSyncSources ?? []
      const srcOrder = Array.isArray(data.sourceOrder) ? (data.sourceOrder as unknown[]).filter((v): v is string => typeof v === "string") : []
      const ordered = srcOrder.length
        ? [
            ...srcOrder.flatMap((nid) => wiredRaw.filter((w) => w.nodeId === nid)),
            ...wiredRaw.filter((w) => !srcOrder.includes(w.nodeId)),
          ]
        : wiredRaw
      const seen = new Set<string>()
      const sources = ordered
        .filter((row) => (seen.has(row.nodeId) ? false : (seen.add(row.nodeId), true)))
        .map((row) => ({ id: row.nodeId, url: row.url }))
      // Fail fast, BEFORE the reserve — the orchestrated path bypasses the
      // route's Zod (mirrors the two frontend refusals in execute-node).
      const label = typeof data.label === "string" && data.label.trim() ? data.label : "Audio Sync"
      if (sources.length < AUDIO_SYNC_MIN_SOURCES) {
        throw new Error(`audio-sync: node "${label}" needs at least ${AUDIO_SYNC_MIN_SOURCES} recordings — connect them to the Sources input`)
      }
      if (sources.length > AUDIO_SYNC_MAX_SOURCES) {
        throw new Error(`audio-sync: node "${label}" takes at most ${AUDIO_SYNC_MAX_SOURCES} recordings — ${sources.length} are connected to the Sources input`)
      }
      const unfetchable = sources.find((s) => !safeUrlSchema.safeParse(s.url).success)
      if (unfetchable) {
        throw new Error(`audio-sync: node "${label}" received something that is not a media URL from "${unfetchable.id}" — check the connection feeding its Sources input`)
      }
      // A reference that is no longer connected (its source was unwired) falls
      // back to the default — the first source — exactly as the config panel
      // shows it; the result names the reference it actually used.
      const reference = typeof data.reference === "string" && sources.some((s) => s.id === data.reference)
        ? data.reference
        : undefined
      return ffmpegResult(
        "audio-sync",
        { jobId, sources, ...(reference ? { reference } : {}), usageLogId },
        audioSyncCreditId(sources.length),
      )
    }

    case "trim-video": {
      // The fields of the node's mode only (`trimVideoRunFields`, the ones a
      // quote of the node prices): the worker reads every field it is sent,
      // so dropping the seconds and keep fields passed the video through
      // UNTRIMMED in those modes, and a time cut's end of 0 (the node's
      // default) is left out — it runs to the clip's end, as the editor's run
      // sends it, where an end of 0 rendered an empty video.
      const runFields = trimVideoRunFields(data)
      return ffmpegResult("trim-video", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        ...runFields,
        // outputSilentVideo: when true, the main trimmed clip is encoded
        // with `-an` (no audio).
        outputSilentVideo: data.outputSilentVideo,
        losslessKeyframe: runFields.trimMode !== "smart-loop-cut" && data.losslessKeyframe === true ? true : undefined,
        upstreamDuration: resolvedInputs.videoDuration,
        usageLogId,
      })
    }

    case "extract-frame":
      return ffmpegResult("extract-frame", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        mode: data.mode || "first",
        timestamp: data.timestamp,
        // Index modes — worker reads frameIndex (frame-index) / framesFromEnd
        // (frame-from-end); dropping them returned the first/last frame
        // regardless of the chosen index in workflow runs.
        frameIndex: data.mode === "frame-index" ? data.frameIndex : undefined,
        framesFromEnd: data.mode === "frame-from-end" ? data.framesFromEnd : undefined,
        usageLogId,
      })

    case "resize-video":
      return ffmpegResult("resize-video", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        targetAspect: data.targetAspect ?? data.aspectRatio,
        // Default "pad" matches the route's Zod schema; sending "fit" (an
        // unsupported enum value) would make the worker silently no-op.
        method: data.method ?? "pad",
        padColor: data.padColor,
        usageLogId,
      })

    case "social-media-format": {
      const mediaUrl = resolvedInputs.videoUrl || resolvedInputs.imageUrl || data.mediaUrl
      const mediaType = resolvedInputs.videoUrl ? "video" : "image"
      const specKey = (data.specKey as string) || "instagram:feed-square"
      const spec = PLATFORM_SPECS[specKey]
      return ffmpegResult("social-media-format", {
        jobId,
        mediaUrl,
        mediaType,
        specKey,
        width: spec?.width ?? 1080,
        height: spec?.height ?? 1080,
        method: data.method || "pad",
        padColor: data.padColor || "#000000",
        usageLogId,
      })
    }

    case "speed-ramp":
      return ffmpegResult(
        "speed-ramp",
        {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          speed: data.speed,
          adjustAudio: data.adjustAudio,
          reverse: data.reverse,
          audioMode: data.audioMode,
          quality: data.quality,
          ramps: data.ramps,
          usageLogId,
        },
        // Motion-compensated interpolation (minterpolate) costs more; the same
        // shared id as the route, so DAG runs reserve the same tier.
        speedRampCreditId(data.quality),
      )

    case "loop-video":
      return ffmpegResult("loop-video", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        // The one reading of the Loop's settings (its older `loops` count included) every quote prices.
        ...loopVideoRunFields(data),
        // Pass through upstream duration for accurate credit estimation
        // (repeat mode multiplies upstream duration by repeatCount to derive cost).
        upstreamDuration: resolvedInputs.videoDuration,
        usageLogId,
      })

    case "video-overlay": {
      // The ONE node → request assembly both engines run (@nodaro/shared):
      // per slot the wired handle's source — a videoUrl on a slot the input
      // resolver recorded as a video, else an imageUrl — else the layer's own
      // imageUrl / videoUrl; a
      // wired slot with no settings is the default corner badge (D2 — on this
      // path an untouched slot is undefined, never {}); empty slots dropped;
      // `slot` stamped; presets expanded. Then the shared validator: a throw
      // here lands before the credit reservation (node-executor deletes the
      // placeholder row), exactly like the route's 400.
      const overlayData = data as VideoOverlayNodeFields
      const wiredImageUrls = resolvedInputs.overlayImageUrls ?? []
      const request = assembleVideoOverlayRequest({
        videoUrl: resolvedInputs.videoUrl ?? "",
        data: overlayData,
        wiredImageUrls,
        ...(resolvedInputs.overlayVideoSlots ? { wiredVideoSlots: new Set(resolvedInputs.overlayVideoSlots) } : {}),
        planLayers: resolvedInputs.layerPlan,
      })
      const verdict = validateVideoOverlayRequest(request)
      if (!verdict.ok) throw new Error(`Video Overlay: ${formatVideoOverlayError(verdict)}`)
      // The freshness key the canvas compares against (`resultCompositionKey`):
      // the SAME shared function over the same inputs the canvas uses — the
      // resolved base, each slot's `wired ?? imageUrl ?? videoUrl`, the STORED
      // settings (never the expanded request) and the wired slots that are
      // videos (only when one is, so an image-only node keeps its key). The
      // worker echoes it into output_data, so a backend run of the current
      // settings reads fresh on the node.
      const resultCompositionKey = videoOverlayCompositionKey({
        baseUrl: resolvedInputs.videoUrl,
        sources: videoOverlaySlotSources(overlayData.layers, wiredImageUrls),
        data: overlayData,
        planLayers: resolvedInputs.layerPlan,
        videoSlots: resolvedInputs.overlayVideoSlots,
      })
      return ffmpegResult("video-overlay", { jobId, ...request, resultCompositionKey, usageLogId })
    }

    case "fade-video":
      return ffmpegResult("fade-video", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        fadeIn: data.fadeIn ?? true,
        fadeInDuration: data.fadeInDuration ?? 0.5,
        fadeOut: data.fadeOut ?? true,
        fadeOutDuration: data.fadeOutDuration ?? 0.5,
        color: data.color ?? "black",
        usageLogId,
      })

    case "slideshow": {
      // Duration-priced local ffmpeg render. Images arrive ACCUMULATED (the
      // image-collage lane: multi-edge + list "all" expansion, wire order
      // preserved); the transition TYPE comes from a wired transition
      // parameter node (resolved to the xfade vocabulary — unwired = cut).
      const slideshowImages = (resolvedInputs.imageUrls as string[] | undefined) ?? []
      return ffmpegResult("slideshow", {
        jobId,
        imageUrls: slideshowImages,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        imageDurations: data.imageDurations,
        perImageDuration: data.perImageDuration ?? 3,
        transition: resolveSlideshowTransition(
          (resolvedInputs.transition as string | undefined) ?? (data.transition as string | undefined),
        ),
        transitionDuration: data.transitionDuration ?? 0.5,
        motion: data.motion ?? "none",
        intensity: data.intensity ?? 3,
        resolution: data.resolution ?? "1080p",
        aspectRatio: data.aspectRatio ?? "16:9",
        fps: data.fps ?? 30,
        fit: data.fit ?? "cover",
        padColor: data.padColor ?? "#000000",
        usageLogId,
      })
    }

    case "still-to-video":
      // Zero-credit local ffmpeg render — duration comes from the audio
      // (resolved by the worker via ffprobe; there is no duration field).
      return ffmpegResult("still-to-video", {
        jobId,
        imageUrl: resolvedInputs.imageUrl || data.imageUrl,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        motion: data.motion ?? "none",
        intensity: data.intensity ?? 3,
        resolution: data.resolution ?? "1080p",
        aspectRatio: data.aspectRatio ?? "16:9",
        fps: data.fps ?? 30,
        fit: data.fit ?? "cover",
        padColor: data.padColor ?? "#000000",
        usageLogId,
      })

    case "transcode-video":
      return ffmpegResult("transcode-video", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        codec: data.codec,
        crf: data.crf,
        resolution: data.resolution,
        audioBitrate: data.audioBitrate,
        usageLogId,
      })

    case "add-captions": {
      // A wired caption plan (spec §6.2): the plate is Hook Plate, the body this
      // node's style — styled by the ONE shared composition, checked against the
      // route's segment schema here (before the reservation). With a plan the
      // request carries ONLY videoUrl, segments and usageLogId: no top-level
      // lever may leak into the plate by segment inheritance.
      if (resolvedInputs.captionPlan !== undefined) {
        const styled = styleCaptionPlan(resolvedInputs.captionPlan, data, { segmentsFor: hookPlateCaptionSegments, leverKeys: CAPTION_SEGMENT_LEVER_KEYS })
        if ("error" in styled) throw new Error(`add-captions: ${styled.error}`)
        // segments: [] never reaches here — pass-through.ts outputs the video first.
        return ffmpegResult("add-captions", {
          jobId,
          videoUrl: resolvedInputs.videoUrl || data.videoUrl,
          segments: styled.segments,
          usageLogId,
        }, captionRoutesToRemotion({ segments: styled.segments }) ? "add-captions:kinetic" : "add-captions")
      }
      // COERCE the numeric levers first (root CLAUDE.md pitfall 5b): node data
      // written by an agent / import / template never passed the route Zod, and an
      // out-of-range fontSize / strokeWidth / positionY / fontWeight / maxWordsPerLine
      // would otherwise only surface when the render-plan schema throws — mid-run,
      // after credits reserve. `dropNullCaptionLevers` does the same for the
      // NON-numeric levers: stored JSON carries `null` for a field nobody set, and
      // the plan's schemas are `.optional()`, never `.nullable()`. Same treatment
      // for every segment.
      const cap = dropNullCaptionLevers(normalizeCaptionNumericLevers(data))
      const capSegments = Array.isArray(data.segments)
        ? (data.segments as Record<string, unknown>[]).map((seg) => (seg && typeof seg === "object" ? dropNullCaptionLevers(normalizeCaptionNumericLevers(seg)) : seg))
        : data.segments
      const captionsValue = data.captions
      const isCaptionArray = Array.isArray(captionsValue) && captionsValue.length > 0 && typeof (captionsValue[0] as { startMs?: number })?.startMs === "number"
      const addCaptionsTranscript = resolvedInputs.transcript ?? data.transcript
      // Validate the wired Transcript HERE — before the credit reservation in
      // node-executor — so a DAG run fails at ingress exactly like the route's
      // 400 (parity with apply-edl's throw above), never after reserving credits
      // and dying in the worker. A transcript on a `subtitle` style is now VALID
      // (it routes to the Remotion SubtitleOverlay as timed phrase lines), so the
      // only checks left are shape: parseable JSON with at least one word.
      if (addCaptionsTranscript !== undefined && addCaptionsTranscript !== null) {
        const acRaw = typeof addCaptionsTranscript === "string" ? parseJsonOrUndefined(addCaptionsTranscript) : addCaptionsTranscript
        if (typeof addCaptionsTranscript === "string" && acRaw === undefined) {
          throw new Error("add-captions: transcript input is not JSON — wire the Transcript (json) output")
        }
        if (normalizeTranscript(acRaw).words.length === 0) {
          throw new Error("add-captions: transcript has no words to caption")
        }
      }
      // Add Captions transcribes only on its own lanes (`CAPTION_TRANSCRIBE_LANES`,
      // the route's enum): an engine authored into node data that is not one of
      // them is refused here, before the reserve. Nemotron 3.5 Transcribe is one,
      // priced by the video's length: node-executor measures the video and holds
      // the render plus its minutes (`stampAddCaptionsNemotronInput`).
      const acNamedEngine = (data.transcribeProvider ?? data.transcribe_provider) as string | undefined
      if (acNamedEngine && !(CAPTION_TRANSCRIBE_LANES as readonly string[]).includes(acNamedEngine)) {
        throw new Error(
          `add-captions: "${acNamedEngine}" is not an engine Add Captions transcribes on — pick ${CAPTION_TRANSCRIBE_LANES.join(", ")}, ` +
            "or transcribe on a Transcribe node and wire its transcript in",
        )
      }
      const acText = !isCaptionArray ? (resolvedInputs.prompt || resolveRefs(data.text as string | undefined, refMap)) : undefined
      const acCaptions = isCaptionArray ? captionsValue : (resolvedInputs.captions ?? undefined)
      // The engine the render transcribes on (decided 2026-11-15): the node's
      // own, else — where the deployment restricts models — the first engine it
      // offers, written into the job so the Nemotron hold, the model judged
      // after the build (`refuseWithheldDefaultModel`) and the worker all see
      // the one engine that runs; a deployment that offers none refuses the
      // render here, before anything is reserved. A named engine is never
      // swapped: one the deployment withholds is refused by that judge. Where
      // nothing is restricted the payload carries the node's own value, as
      // before, and the worker runs its default.
      const acTranscribes = captionRenderTranscribes({
        style: data.captionStyle ?? data.style,
        text: acText,
        captions: acCaptions,
        transcript: addCaptionsTranscript,
        segments: data.segments,
        auto_transcribe: data.autoTranscribe ?? data.auto_transcribe,
      })
      let acTranscribeProvider = acNamedEngine
      if (acTranscribes && !acNamedEngine && modelRestrictionConfigured()) {
        acTranscribeProvider = addCaptionsEngine(undefined)
        if (acTranscribeProvider === undefined) throw noCaptionEngineOfferedError()
        // A default that cannot serve the render (Whisper for a kinetic style
        // with no text to fall back to) is refused, as the route refuses it.
        const acRender = {
          needsWordTimings: captionsNeedWordTimings({
            style: (data.captionStyle ?? data.style) as string | undefined,
            segments: Array.isArray(data.segments) ? (data.segments as Array<{ style?: string; text?: string; captions?: unknown[] }>) : undefined,
          }),
          hasFallbackText: typeof acText === "string" && acText.trim() !== "",
        }
        if (defaultCaptionEngineCannotServe(acTranscribeProvider, acRender)) {
          throw Object.assign(new Error(defaultCaptionEngineCannotServeMessage(acTranscribeProvider)), { code: "model_not_available" as const })
        }
      }
      // Price follows the renderer (same predicate as the route's credit id and
      // the worker's dispatch): a styled / timed / transcribed / segmented render
      // is Remotion → add-captions:kinetic; a plain-text subtitle is the cheap
      // FFmpeg burn → add-captions. Without this a DAG-run styled subtitle would
      // reserve the static price for a Remotion render.
      // Every lever read from `cap`, never from `data` — the normalized copy is the
      // one source for what this run's levers ARE, so the price, the payload and
      // the render plan cannot disagree about a dropped null or a clamped number.
      const acModelId = captionRoutesToRemotion({
        style: (data.captionStyle ?? data.style) as string | undefined,
        text: acText,
        segments: Array.isArray(data.segments) ? (data.segments as unknown[]) : undefined,
        transcript: addCaptionsTranscript,
        captions: Array.isArray(acCaptions) ? (acCaptions as unknown[]) : undefined,
        look: cap.look,
        fontFamily: cap.fontFamily,
        fontWeight: cap.fontWeight,
        strokeColor: cap.strokeColor,
        strokeWidth: cap.strokeWidth,
        uppercase: cap.uppercase,
        positionY: cap.positionY,
        maxWordsPerLine: cap.maxWordsPerLine,
      })
        ? "add-captions:kinetic"
        : "add-captions"
      return ffmpegResult("add-captions", {
        jobId,
        videoUrl: resolvedInputs.videoUrl || data.videoUrl,
        text: acText,
        captions: acCaptions,
        // A Transcript wired into the `transcript` json handle (from transcribe
        // or apply-edl's remapped json) — the worker reshapes it into the
        // caption list via captions-mappers.transcriptToCaptions. Stringified on
        // the handle; falls back to inline node data. wordLevel is a node-data
        // field (word-level captions vs grouped lines).
        transcript: addCaptionsTranscript,
        wordLevel: data.wordLevel as boolean | undefined,
        // Node data stores camelCase (AddCaptionsData.autoTranscribe / .transcribeProvider);
        // the worker payload uses snake_case. Reading data.auto_transcribe (snake) was
        // always undefined → an explicit autoTranscribe:false and any transcribeProvider
        // choice were silently dropped in workflow runs. Snake fallback kept for safety.
        auto_transcribe: (data.autoTranscribe ?? data.auto_transcribe) as boolean | undefined,
        transcribe_provider: acTranscribeProvider,
        style: data.captionStyle ?? data.style,
        position: data.captionPosition ?? data.position,
        fontSize: cap.fontSize,
        color: cap.color,
        backgroundColor: cap.backgroundColor,
        // Look levers + animate + per-segment captions — pass through so an
        // orchestrated (DAG) run matches a single-node run (audit-dag parity).
        // Undefined for canvas nodes that don't carry them; honoured for
        // authored/imported node data. A styling lever on a `subtitle` node now
        // routes that render to Remotion (captionRoutesToRemotion), which applies
        // it — same as the route; only highlightColor/animate stay inert there.
        look: cap.look,
        fontFamily: cap.fontFamily,
        fontWeight: cap.fontWeight,
        strokeColor: cap.strokeColor,
        strokeWidth: cap.strokeWidth,
        highlightColor: cap.highlightColor,
        uppercase: cap.uppercase,
        positionY: cap.positionY,
        animate: cap.animate,
        maxWordsPerLine: cap.maxWordsPerLine,
        segments: capSegments,
        usageLogId,
      }, acModelId)
    }

    case "mix-audio": {
      // Build ordered [{nodeId, url}] so we can key trackVolumes by nodeId and
      // emit them in the same order as audioUrls (the worker expects a plain
      // number[] aligned with audioUrls indexing).
      const sourceEntries = resolvedInputs.audioUrlsWithSourceIds ?? []
      let orderedEntries: Array<{ nodeId: string; url: string }> = sourceEntries
      const trackOrder = data.trackOrder as string[] | undefined
      if (trackOrder?.length && sourceEntries.length) {
        const ordered: Array<{ nodeId: string; url: string }> = []
        for (const nodeId of trackOrder) {
          const entry = sourceEntries.find((e) => e.nodeId === nodeId)
          if (entry) ordered.push(entry)
        }
        if (ordered.length >= 2) orderedEntries = ordered
      }

      // If the frontend only gave us raw audioUrls (no source IDs), fall back.
      const fallbackUrls = resolvedInputs.audioUrls || (data.audioUrls as string[] | undefined) || []
      const mixAudioUrls: string[] = orderedEntries.length > 0
        ? orderedEntries.map((e) => e.url)
        : fallbackUrls

      // trackVolumes on the node data is stored as Record<nodeId, number>, but
      // the worker (backend/src/workers/handlers/ffmpeg.ts) expects number[]
      // aligned with audioUrls. Convert here so orchestrated runs honour
      // user-configured per-track volumes. Legacy `volumes` array is kept as
      // a fallback for direct API callers.
      const rawVolumes = data.trackVolumes as Record<string, number> | undefined
      let trackVolumes: number[] | undefined
      if (orderedEntries.length > 0 && rawVolumes && typeof rawVolumes === "object") {
        trackVolumes = orderedEntries.map((e) => rawVolumes[e.nodeId] ?? 100)
      } else if (Array.isArray(data.volumes)) {
        trackVolumes = data.volumes as number[]
      }

      // Ducking: the node names its key track by node id (like trackVolumes);
      // the worker wants its index in the final order. A key that is no longer
      // connected simply means no duck — never a failed run.
      const duckUnder = typeof data.duckUnder === "string" ? data.duckUnder : undefined
      const duckIndex = duckUnder && orderedEntries.length > 0
        ? orderedEntries.findIndex((e) => e.nodeId === duckUnder)
        : -1
      const duckAmount = typeof data.duckAmount === "number" && Number.isFinite(data.duckAmount)
        ? Math.min(100, Math.max(0, data.duckAmount))
        : undefined
      const duck = duckIndex >= 0
        ? { under: duckIndex, ...(duckAmount !== undefined ? { amount: duckAmount } : {}) }
        : undefined
      // "End at the voice": the mix ends with the ducked key track. Without a
      // connected key there is no duck, and so no voice to end at.
      const endAt = duck && data.endAt === "voice" ? ("voice" as const) : undefined

      return ffmpegResult("mix-audio", {
        jobId,
        audioUrls: mixAudioUrls,
        trackVolumes,
        ...(duck ? { duck } : {}),
        ...(endAt ? { endAt } : {}),
        usageLogId,
      })
    }

    case "combine-audio": {
      const segmentOrder = data.segmentOrder as string[] | undefined
      // Source entries keyed by nodeId so per-segment settings + ordering work.
      let sourceEntries: Array<{ nodeId: string; url: string }> =
        resolvedInputs.audioUrlsWithSourceIds
        ?? (resolvedInputs.audioUrls ?? (Array.isArray(data.audioUrls) ? data.audioUrls as string[] : []))
            .map((url) => ({ nodeId: "", url }))
      // Honour the user-arranged segmentOrder (mirrors the frontend executor's
      // applyMediaOrder: ordered entries first, then any unlisted appended). The
      // previous code reordered a THROWAWAY url array and then built segments
      // from the unordered source list — so a workflow run concatenated segments
      // in edge-arrival order instead of the user's chosen order.
      if (segmentOrder?.length && resolvedInputs.audioUrlsWithSourceIds?.length) {
        const entries = resolvedInputs.audioUrlsWithSourceIds
        const ordered: Array<{ nodeId: string; url: string }> = []
        const seen = new Set<string>()
        for (const nodeId of segmentOrder) {
          const entry = entries.find((e) => e.nodeId === nodeId)
          if (entry && !seen.has(nodeId)) { ordered.push(entry); seen.add(nodeId) }
        }
        for (const entry of entries) {
          if (!seen.has(entry.nodeId)) ordered.push(entry)
        }
        if (ordered.length >= 1) sourceEntries = ordered
      }
      const segmentSettings = (data.segmentSettings ?? {}) as Record<string, { startTime?: number; endTime?: number }>
      const segments = sourceEntries.map((entry) => {
        const settings = segmentSettings[entry.nodeId] ?? {}
        return {
          url: entry.url,
          ...(settings.startTime != null ? { startTime: settings.startTime } : {}),
          ...(settings.endTime != null ? { endTime: settings.endTime } : {}),
        }
      })
      return ffmpegResult("combine-audio", {
        jobId,
        segments,
        usageLogId,
      })
    }

    case "adjust-volume": {
      const avInputUrl = resolvedInputs.audioUrl || resolvedInputs.videoUrl || data.audioUrl || data.videoUrl
      const avVideoUrl = resolvedInputs.videoUrl || data.videoUrl
      return ffmpegResult("adjust-volume", {
        jobId,
        audioUrl: avInputUrl,
        videoUrl: avVideoUrl,
        volume: data.volume,
        normalize: data.normalize,
        fadeIn: data.fadeIn,
        fadeOut: data.fadeOut,
        usageLogId,
      })
    }

    case "pitch-tempo": {
      // One media source: the engine decides audio vs video from the file's
      // own streams, so a wired video wins and the field only says where it
      // came from. The per-minute id this reserves is stamped by node-executor
      // (stampPitchTempoDuration) from the measured length, like video-sfx.
      const ptVideoUrl = resolvedInputs.videoUrl || data.videoUrl
      const ptAudioUrl = resolvedInputs.audioUrl || data.audioUrl
      return ffmpegResult("pitch-tempo", {
        jobId,
        ...(ptVideoUrl ? { videoUrl: ptVideoUrl } : { audioUrl: ptAudioUrl }),
        semitones: data.semitones,
        tempo: data.tempo,
        preserveFormants: data.preserveFormants,
        usageLogId,
      })
    }

    case "audio-fx":
      return ffmpegResult("audio-fx", {
        jobId,
        audioUrl: resolvedInputs.audioUrl || data.audioUrl,
        preset: data.preset,
        mix: data.mix,
        delayMs: data.delayMs,
        decay: data.decay,
        eqLow: data.eqLow,
        eqHigh: data.eqHigh,
        usageLogId,
      })

    // --- Entity generation (character, face, object, location) ---
    // IMPORTANT: build the same prompt the route would produce. A single-node
    // HTTP call hits /v1/generate-{character,face,object,location} which enriches
    // the prompt from name/gender/style/baseOutfit/category. The orchestrator
    // enqueues directly to the worker, bypassing that enrichment — so we must
    // construct the prompt ourselves using the shared builders.
    case "character": {
      const provider = (data.provider as string) ?? IMAGE_MODEL_ROLE_DEFAULTS.character
      const name = (data.name as string | undefined) ?? ""
      const entityPrompt = name
        ? buildCharacterPrompt({
            name,
            description: data.description as string | undefined,
            gender: data.gender as string | undefined,
            style: data.style as string | undefined,
            baseOutfit: data.baseOutfit as string | undefined,
          })
        : resolveRefs(data.description as string | undefined, refMap)
          ?? resolveRefs(data.prompt as string | undefined, refMap)
      assertImagePromptLongEnough(provider, entityPrompt)
      return {
        jobName: "generate-character",
        queueName: "video-generation",
        // Ref-aware identifier: `sourceImageUrl` doubles as one reference image,
        // so Flux 2 character generations price the correct :Nref tier. Mirrors
        // generate-character.ts; the entity worker commits NON-metered, so the
        // reserved id IS the final charge (bare `provider` mischarged Flux 2).
        modelIdentifier: workflowEntityCreditIdentifier(data),
        payload: {
          jobId,
          prompt: entityPrompt,
          sourceImageUrl: data.sourceImageUrl,
          provider,
          referenceImageUrls: resolvedInputs.referenceImageUrls,
          // W1-a minor-age floor: the DAG lane's age decision, made once from
          // the node's `person` picker value — the same input the route reads
          // off the character row — OR from the assembled text when there is no
          // picker value (a node written straight into workflow JSON by an
          // agent / import / template carries prompt text and nothing else).
          // Here the detector runs on `entityPrompt` itself rather than on a
          // field list: this lane assembles via `buildCharacterPrompt` with no
          // scaffolding function, so nothing feeds back into assembly and the
          // exact text the provider will see is already in hand. That also makes
          // the policy at the entity image chokepoint this lane's only Layer-2
          // point, and this flag is what arms it.
          subjectMinor:
            isMinorAge((data as { person?: { age?: string; customAge?: number; type?: string } }).person ?? null) ||
            containsMinorAgeHint(entityPrompt),
          usageLogId,
        },
      }
    }
    case "face": {
      const provider = (data.provider as string) ?? IMAGE_MODEL_ROLE_DEFAULTS.character
      const name = (data.name as string | undefined) ?? ""
      let entityPrompt: string | undefined
      if (name) {
        const templateInputs = buildFaceTemplateInputs({
          name,
          description: data.description as string | undefined,
          style: data.style as string | undefined,
        })
        const template = resolveTemplate(
          "face-generation",
          buildCtx?.settings?.userPromptTemplates,
          buildCtx?.settings?.flowPromptTemplates,
        )
        entityPrompt = applyTemplate(template, templateInputs)
      } else {
        entityPrompt = resolveRefs(data.description as string | undefined, refMap)
          ?? resolveRefs(data.prompt as string | undefined, refMap)
      }
      assertImagePromptLongEnough(provider, entityPrompt)
      return {
        jobName: "generate-face",
        queueName: "video-generation",
        modelIdentifier: plainEntityCreditIdentifier(provider, data.sourceImageUrl ? 1 : 0),
        payload: {
          jobId,
          prompt: entityPrompt,
          sourceImageUrl: data.sourceImageUrl,
          provider,
          referenceImageUrls: resolvedInputs.referenceImageUrls,
          // W1-a — the DAG twin of POST /v1/generate-face. Same entity-image
          // handler, same chokepoint, so it must make the same age decision.
          // A face node carries no `person` picker value (FaceNodeData has no
          // such field), so the text signal is the whole signal. Unlike
          // `case "character"`, the raw fields are read alongside the assembled
          // prompt: the "face-generation" template is user- and flow-overridable
          // and an override that drops `{description}` would otherwise hide the
          // age from the detector. Joined with a sentence break so no needle can
          // be formed across a field boundary.
          subjectMinor: containsMinorAgeHint(
            [entityPrompt, name, data.description, data.prompt]
              .filter((t): t is string => typeof t === "string" && t.length > 0)
              .join(". "),
          ),
          usageLogId,
        },
      }
    }
    case "object": {
      const provider = (data.provider as string) ?? IMAGE_MODEL_ROLE_DEFAULTS.character
      const name = (data.name as string | undefined) ?? ""
      const entityPrompt = name
        ? buildObjectPrompt({
            name,
            description: data.description as string | undefined,
            category: data.category as string | undefined,
            style: data.style as string | undefined,
          })
        : resolveRefs(data.description as string | undefined, refMap)
          ?? resolveRefs(data.prompt as string | undefined, refMap)
      assertImagePromptLongEnough(provider, entityPrompt)
      return {
        jobName: "generate-object",
        queueName: "video-generation",
        modelIdentifier: plainEntityCreditIdentifier(provider, data.sourceImageUrl ? 1 : 0),
        payload: {
          jobId,
          prompt: entityPrompt,
          sourceImageUrl: data.sourceImageUrl,
          provider,
          referenceImageUrls: resolvedInputs.referenceImageUrls,
          usageLogId,
        },
      }
    }
    case "creature": {
      // Mirrors `case "object"` — the creature delta is the free-text `species`
      // (a dragon/wolf IS the subject), which buildCreaturePrompt leads with.
      const provider = (data.provider as string) ?? IMAGE_MODEL_ROLE_DEFAULTS.character
      const name = (data.name as string | undefined) ?? ""
      const entityPrompt = name
        ? buildCreaturePrompt({
            name,
            description: data.description as string | undefined,
            species: data.species as string | undefined,
            category: data.category as string | undefined,
            style: data.style as string | undefined,
          })
        : resolveRefs(data.description as string | undefined, refMap)
          ?? resolveRefs(data.prompt as string | undefined, refMap)
      assertImagePromptLongEnough(provider, entityPrompt)
      return {
        jobName: "generate-creature",
        queueName: "video-generation",
        modelIdentifier: plainEntityCreditIdentifier(provider, data.sourceImageUrl ? 1 : 0),
        payload: {
          jobId,
          prompt: entityPrompt,
          sourceImageUrl: data.sourceImageUrl,
          provider,
          referenceImageUrls: resolvedInputs.referenceImageUrls,
          usageLogId,
        },
      }
    }
    case "location": {
      const provider = (data.provider as string) ?? IMAGE_MODEL_ROLE_DEFAULTS.character
      const name = (data.name as string | undefined) ?? ""
      const cinematographyHints = collectCinematographyHints(node.id, buildCtx, { excludeTypes: STILL_IMAGE_EXCLUDE_TYPES })
      const augmentedDescription = appendPromptHints(data.description as string | undefined, cinematographyHints) || undefined
      const entityPrompt = name
        ? buildLocationPrompt({
            name,
            description: augmentedDescription,
            category: data.category as string | undefined,
            style: data.style as string | undefined,
          })
        : resolveRefs(augmentedDescription, refMap)
          ?? resolveRefs(data.prompt as string | undefined, refMap)
      assertImagePromptLongEnough(provider, entityPrompt)
      return {
        jobName: "generate-location",
        queueName: "video-generation",
        // Ref-aware identifier (see generate-character above) — `sourceImageUrl`
        // counts as one reference so Flux 2 locations hit the correct :Nref tier.
        modelIdentifier: workflowEntityCreditIdentifier(data),
        payload: {
          jobId,
          prompt: entityPrompt,
          sourceImageUrl: data.sourceImageUrl,
          provider,
          referenceImageUrls: resolvedInputs.referenceImageUrls,
          usageLogId,
        },
      }
    }

    case "scene": {
      const provider = (data.provider as string) ?? IMAGE_MODEL_ROLE_DEFAULTS.character
      const sceneSettings = buildCtx?.settings
      const charDefs = sceneSettings?.characterDefinitions ?? []
      const userTpl = sceneSettings?.userPromptTemplates
      const flowTpl = sceneSettings?.flowPromptTemplates

      // Build the rich scene prompt (matches frontend execute-node.ts logic).
      // Wrapped in try/catch because node data is cast from Record<string, unknown>
      // and may be missing required SceneData fields on older/malformed nodes.
      let scenePrompt: string
      const sceneRefUrls = [...(resolvedInputs.referenceImageUrls ?? [])]
      try {
        const sceneStylePrompt = buildScenePrompt(data as unknown as SceneData, charDefs as CharacterDef[])
        const upstreamPrompt = resolvedInputs.prompt ?? ""
        scenePrompt = joinSentences([upstreamPrompt, sceneStylePrompt])

        // Append character description templates (matches frontend charDescs logic).
        // buildScenePrompt adds compositional info (name + mood + action);
        // this loop adds full description text via templates for the image generator.
        const allAssetIds = [
          ...((data.characters as Array<{ assetId: string }>) ?? []).map((c) => c.assetId),
          ...((data.locations as Array<{ assetId: string }>) ?? []).map((l) => l.assetId),
          ...((data.objects as Array<{ assetId: string }>) ?? []).map((o) => o.assetId),
        ].filter(Boolean)
        const sceneCharDescs: string[] = []
        for (const assetId of allAssetIds) {
          const asset = charDefs.find((a) => a.id === assetId)
          if (!asset) continue
          if (asset.referenceImageUrl) sceneRefUrls.push(asset.referenceImageUrl)
          if (asset.type === "description" && asset.description) {
            const templateKey =
              asset.category === "face" ? "face-description"
                : asset.category === "location" ? "location-description"
                  : asset.category === "object" ? "object-description"
                    : "character-description"
            const template = resolveTemplate(templateKey, userTpl, flowTpl)
            sceneCharDescs.push(applyTemplate(template, { name: asset.name, description: asset.description }))
          }
        }
        if (sceneCharDescs.length > 0) {
          scenePrompt = `${scenePrompt}\n${sceneCharDescs.join(" ")}`
        }
      } catch {
        // Malformed scene data — fall back to raw prompt fields
        scenePrompt = resolvedInputs.prompt || resolveRefs(data.prompt as string | undefined, refMap) || ""
      }
      assertImagePromptLongEnough(provider, scenePrompt)
      // More references than FLUX 3 Klein takes (its wired ones and its assets'):
      // refused before any job row, never left out by the provider.
      const sceneTooMany = imageInputLimitProblem(provider, sceneRefUrls.length, "workflow")
      if (sceneTooMany) throw new Error(sceneTooMany.message)

      return {
        jobName: "generate-image",
        queueName: "video-generation",
        modelIdentifier: plainEntityCreditIdentifier(provider, sceneRefUrls.length),
        payload: {
          jobId,
          prompt: scenePrompt,
          provider,
          referenceImageUrls: sceneRefUrls.length > 0 ? sceneRefUrls : undefined,
          // Sent as stored, except on a model whose endpoint refuses a ratio it
          // does not list (`strictAspectRatios`, Seedream 5.5 and FLUX 3 Klein): there a
          // stored "auto" or 4:5 goes as the nearest ratio it lists, never
          // refused by the provider after the reservation. Checked against the
          // model the request reaches (`kieImageModelSent`): with references,
          // Seedream 5.5 runs on its edit, which takes "auto".
          aspectRatio: aspectRatioForStrictModel(
            data.aspectRatio as string | undefined,
            kieImageModelSent(provider, sceneRefUrls.length),
          ),
          usageLogId,
        },
      }
    }

    case "generate-script": {
      // Credit ID is tier-based when an LLM model is selected (e.g.
      // `generate-script:economy`). Must also forward `llmModel` so the worker
      // routes to the user's chosen model instead of the default. Reasoning
      // effort further bumps the tier on clamped xhigh/max (same as the
      // single-node route) and rides along in the payload for the worker.
      const scriptLlmModel = data.llmModel as string | undefined
      const scriptEffort = data.reasoningEffort as string | undefined
      // Same topic and settings readers as the editor's single-node run.
      const topic = computeScriptTopic(data, { override: resolvedInputs.overridePrompt, wired: resolvedInputs.prompt, refMap })
      if (!topic.trim()) {
        // The route refuses an empty prompt and so does the editor; without
        // this the server run billed a script written about nothing.
        const err = new Error(`prompt_required: node "${nodeLabel}" needs a topic — connect a Text node to its Prompt input.`) as Error & { code?: string }
        err.code = "prompt_required"
        throw err
      }
      return {
        jobName: "generate-script",
        queueName: "video-generation",
        modelIdentifier: llmNodeCreditId("generate-script", resolveScriptModelId(data.provider as ScriptProvider | undefined, scriptLlmModel), () =>
          buildLlmCreditIdentifier("generate-script", scriptLlmModel, scriptEffort, data.advancedMode === true)),
        payload: {
          jobId,
          prompt: topic,
          ...readScriptSettings(data, refMap),
          provider: data.provider,
          llmModel: scriptLlmModel,
          reasoningEffort: scriptEffort,
          advanced: { advancedMode: data.advancedMode as boolean | undefined, temperature: data.temperature as number | undefined, maxTokens: data.maxTokens as number | undefined },
          usageLogId,
        },
      }
    }

    case "motion-graphics": {
      // Only the lottie engine is worker-queued; elements executes via sync HTTP
      // and never reaches buildPayload.
      if ((data.engine as string | undefined) !== "lottie") {
        throw new Error("motion-graphics (elements engine) executes via sync HTTP, not the worker queue")
      }
      const mgLlmModel = data.llmModel as string | undefined
      const mgEffort = data.reasoningEffort as string | undefined
      const fps = (data.fps as number) ?? 30
      const aspectRatio = (data.aspectRatio as string) ?? "16:9"
      const dims = ASPECT_RATIO_DIMENSIONS[aspectRatio] ?? { width: 1920, height: 1080 }
      return {
        jobName: "motion-graphics-lottie",
        queueName: "video-generation",
        modelIdentifier: llmNodeCreditId("motion-graphics-lottie", mgLlmModel ?? LLM_FEATURE_DEFAULTS["motion-graphics-lottie"], () =>
          buildLlmCreditIdentifier(motionGraphicsFeature(data.engine as string | undefined), mgLlmModel, mgEffort, data.advancedMode === true)),
        payload: {
          jobId,
          prompt: applyPromptAffixes(resolvedInputs.prompt || resolveRefs(data.motionPrompt as string | undefined, refMap), readPromptAffixes(data), refMap),
          fps,
          width: (data.width as number) ?? dims.width,
          height: (data.height as number) ?? dims.height,
          durationInFrames: Math.round(((data.durationSeconds as number) ?? 5) * fps),
          backgroundColor: (data.backgroundColor as string) ?? "#00000000",
          llmModel: mgLlmModel,
          reasoningEffort: mgEffort,
          advanced: { advancedMode: data.advancedMode as boolean | undefined, temperature: data.temperature as number | undefined, maxTokens: data.maxTokens as number | undefined },
          usageLogId,
        },
      }
    }

    // --- Scene3D previz (generate / edit) ---
    //
    // Shared graph resolution for scene authoring. The orchestrator converts
    // this payload to the HTTP route body; that route owns reference analysis,
    // validation, credit reservation and the durable worker queue.
    case "generate-3d-scene": {
      const frame = scene3DFrameFromNode(data)
      const sceneLlmModel = data.llmModel as string | undefined
      const sceneEffort = data.reasoningEffort as string | undefined
      // The typed brief (`scenePrompt`, NODE_PROMPT_CANDIDATE_FIELDS) with a
      // wired prompt APPENDED — a Video Analysis's breakdown under the
      // author's directions — or placed by `{Label}`; affixes wrap it. The
      // editor composes it with the same call (`promptOf`).
      const scenePrompt = promptFor("generate-3d-scene", true)
      if (!scenePrompt.trim()) {
        throw new Error("Generate 3D Scene has no brief — describe the scene, or wire a prompt in.")
      }
      // Refused here, before the reservation, rather than as a validation error
      // at the route: a wired analysis of a long video outgrows the brief, and
      // the analysis of the video itself (a References wire) has no such cap.
      const sceneBriefLength = scenePrompt.trim().length
      if (sceneBriefLength > SCENE3D_BRIEF_MAX_CHARS) {
        throw new Error(
          `Generate 3D Scene: the scene text is ${sceneBriefLength.toLocaleString("en-US")} characters, over the ` +
          `${SCENE3D_BRIEF_MAX_CHARS.toLocaleString("en-US")}-character limit. To build a scene from a long video, ` +
          "connect the video itself to References instead of its analysis.",
        )
      }
      const sceneEngine = resolveScene3DAuthoringEngine({ requested: data.engine as string | undefined })
      if (!sceneEngine.ok) throw new Error(`Generate 3D Scene: ${sceneEngine.message}`)
      const inputAssets = scene3DInputAssetsForEngine(data.inputAssets, sceneEngine.engine)
      const sceneReferences = scene3DReferencesFromNode(data, resolvedInputs, scene3DGraphReferences(node, data, resolvedInputs, buildCtx))
      // The route's own pre-flight, from the same helpers. Thrown BEFORE this
      // function returns a payload, which is before the orchestrator reserves —
      // so an unreadable image reference or a list the contract refuses costs
      // nothing here, exactly as it costs nothing at the route.
      const scenePreflight = scene3DNodePreflightError(sceneReferences, sceneLlmModel, sceneEngine.lane === "advanced")
      if (scenePreflight) throw new Error(`Generate 3D Scene: ${scenePreflight}`)
      // WHICH lane, decided by the shared resolver so a headless run of this
      // node cannot pick a different engine than the canvas would. Availability
      // is deliberately not passed: the orchestrator does not read
      // capabilities, and the route answers `SCENE_CAPABILITY_UNAVAILABLE`
      // honestly for an engine this install does not have.
      return {
        jobName: "generate-3d-scene",
        queueName: "video-generation",
        modelIdentifier: llmNodeCreditId("3d-scene", sceneLlmModel ?? LLM_FEATURE_DEFAULTS["3d-scene"], () =>
          buildLlmCreditIdentifier("3d-scene", sceneLlmModel, sceneEffort)),
        payload: {
          kind: "generate",
          jobId,
          ...sceneEngine.fields,
          prompt: scenePrompt,
          ...(inputAssets.length ? { inputAssets } : {}),
          llmModel: sceneLlmModel,
          reasoningEffort: sceneEffort,
          references: sceneReferences,
          revisionId: newScene3DRevisionId(),
          ...frame,
          usageLogId,
        },
      }
    }

    case "edit-3d-scene": {
      const upstreamPlan = resolveScene3DPlan(node, data, buildCtx)
      if (!upstreamPlan) {
        throw new Error(
          "Edit 3D Scene has no scene to edit — wire a Generate 3D Scene node into its scene input, or run that node first.",
        )
      }
      const editOperations = Array.isArray(data.operations) ? (data.operations as unknown[]) : undefined
      const editInstruction =
        applyPromptAffixes(
          resolvedInputs.prompt || resolveRefs(data.editPrompt as string | undefined, refMap),
          readPromptAffixes(data),
          refMap,
        ) ?? ""
      if (!editOperations && !editInstruction.trim()) {
        throw new Error(
          "Edit 3D Scene has nothing to do — write an edit instruction, or wire one in.",
        )
      }
      const editLlmModel = data.llmModel as string | undefined
      const editEffort = data.reasoningEffort as string | undefined
      const editEngine = resolveScene3DAuthoringEngine({
        requested: data.engine as string | undefined,
        plan: upstreamPlan,
      })
      if (!editEngine.ok) throw new Error(`Edit 3D Scene: ${editEngine.message}`)
      const editReferences = scene3DReferencesFromNode(data, resolvedInputs, scene3DGraphReferences(node, data, resolvedInputs, buildCtx))
      // Checked against the MERGED list, the same way the route does: what the
      // edit produces is the plan's references with the node's merged in, so
      // that is the list which has to be legal.
      const editPreflight = scene3DNodePreflightError(
        mergeScene3DReferences(upstreamPlan.references, editReferences, data.replaceReferences === true),
        editLlmModel,
        Boolean(editOperations) || editEngine.lane === "advanced",
      )
      if (editPreflight) throw new Error(`Edit 3D Scene: ${editPreflight}`)
      // The PLAN decides as much as the node does: a v2 scene (everything the
      // advanced engine authors, including a wired 3D Render Pro composition)
      // can only be edited by an advanced engine, and this is where that is
      // enforced for every headless surface at once. Refusing here costs
      // nothing — it is before the orchestrator reserves.
      return {
        jobName: "edit-3d-scene",
        queueName: "video-generation",
        // The deterministic lane never reaches a model and bills nothing; the
        // instruction lane bills the feature's tier exactly like the route.
        modelIdentifier: editOperations
          ? "3d-scene-ops"
          : llmNodeCreditId("3d-scene", editLlmModel ?? LLM_FEATURE_DEFAULTS["3d-scene"], () =>
              buildLlmCreditIdentifier("3d-scene", editLlmModel, editEffort)),
        payload: {
          kind: "edit",
          jobId,
          ...editEngine.fields,
          plan: upstreamPlan,
          expectedRevisionId: upstreamPlan.revisionId,
          revisionId: newScene3DRevisionId(),
          lockedObjectIds: Array.isArray(data.lockedObjectIds) ? data.lockedObjectIds : [],
          selectedObjectIds: Array.isArray(data.selectedObjectIds) ? data.selectedObjectIds : [],
          references: editReferences,
          replaceReferences: data.replaceReferences === true,
          ...(editOperations ? { operations: editOperations } : { instruction: editInstruction }),
          llmModel: editLlmModel,
          reasoningEffort: editEffort,
          usageLogId,
        },
      }
    }

    // --- 3D Render Pro: scene + video in one durable operation ---
    //
    // Same graph resolution as the Basic generate node — prompt, affixes and
    // wired references all come from the same helpers — and the same handover:
    // `buildScene3DHttpBody` turns this into the public route body, and the
    // route plus the private engine own validation, admission and billing.
    case "pro-3d-render": {
      // The brief, resolved and affix-applied exactly as the Basic generate
      // node resolves its own — a Pro node in a graph reads its prompt the
      // same way, or a wired {Label} would mean two different things on the
      // two execution engines.
      const proPrompt =
        applyPromptAffixes(
          resolvedInputs.prompt || resolveRefs(data.scenePrompt as string | undefined, refMap),
          readPromptAffixes(data),
          refMap,
        ) ?? ""
      const proReferences = scene3DReferencesFromNode(data, resolvedInputs, scene3DGraphReferences(node, data, resolvedInputs, buildCtx))
      // The upstream scene wins over the node's own held revision, the same
      // precedence `edit-3d-scene` uses — a wired scene is the one the user is
      // looking at.
      const proUpstream = resolvePro3DRenderSceneRef(node, data, buildCtx)
      const proSource = buildPro3DRenderSource({
        inputAssets: data.inputAssets as Scene3DInputAsset[] | undefined,
        sourceMode: data.sourceMode as string | undefined,
        prompt: proPrompt,
        references: proReferences,
        revisionId: proUpstream?.revisionId,
        sourceJobId: proUpstream?.sourceJobId,
        editPrompt: data.editPrompt as string | undefined,
      })
      if (!proSource.ok) throw new Error(`3D Render Pro: ${proSource.message}`)
      // Only the LIST rules, and only on the authoring path: the planner is
      // fixed and server-owned, so there is no caller-chosen model whose
      // modality could make an image reference unreadable.
      if (proSource.source.kind === "prompt") {
        const proReferenceError = scene3DReferenceListError(proReferences)
        if (proReferenceError) throw new Error(`3D Render Pro: ${proReferenceError}`)
      }
      return {
        jobName: "pro-3d-render",
        queueName: "video-generation",
        modelIdentifier: PRO3D_RENDER_CREDIT_ID,
        payload: {
          jobId,
          source: proSource.source,
          engine: (data.engine as string | undefined) ?? PRO3D_RENDER_DEFAULT_ENGINE,
          quality: data.quality,
          style: data.style,
          maxRepairPasses: data.maxRepairPasses,
          ...pro3DRenderTimingOverrides({
            source: proSource.source,
            overrideSourceTiming: data.overrideSourceTiming === true,
            durationSeconds: typeof data.durationSeconds === "number" ? data.durationSeconds : undefined,
            fps: typeof data.fps === "number" ? data.fps : undefined,
            aspectRatio: typeof data.aspectRatio === "string" ? data.aspectRatio : undefined,
          }),
          usageLogId,
        },
      }
    }

    // --- Render video (goes to render queue) ---
    case "render-video": {
      // Resolve plan from upstream composer nodes (matches frontend execute-node.ts logic)
      let resolvedPlanType = data.planType as string | undefined
      let resolvedPlan = data.plan as Record<string, unknown> | undefined
      let resolvedSceneGraph = data.sceneGraph as Record<string, unknown> | undefined

      // Search upstream nodes for plan output (matches frontend logic)
      if (!resolvedPlan && !resolvedSceneGraph && buildCtx?.edges && buildCtx?.nodes && buildCtx?.nodeStates) {
        const incomingEdges = buildCtx.edges.filter((e) => e.target === node.id)
        for (const edge of incomingEdges) {
          const srcNode = buildCtx.nodes.find((n) => n.id === edge.source)
          if (!srcNode) continue
          const mapping = COMPOSER_PLAN_MAP[srcNode.type]
          if (!mapping) continue
          // Check execution state output first (current run), then saved node data
          const foundPlan =
            (buildCtx.nodeStates?.[srcNode.id]?.output?.plan as Record<string, unknown> | undefined) ??
            (srcNode.data[mapping.planField] as Record<string, unknown> | undefined)
          if (foundPlan) {
            const planDeclaredType = (foundPlan as Record<string, unknown>).planType as string | undefined
            resolvedPlanType = planDeclaredType ?? mapping.planType
            if (resolvedPlanType === "scene-graph") {
              resolvedSceneGraph = foundPlan
            } else {
              resolvedPlan = foundPlan
            }
            break
          }
        }

        // Auto-composition fallback: if no plan found, collect media assets and
        // build a simple scene graph (matches frontend buildAutoComposition)
        if (!resolvedPlan && !resolvedSceneGraph) {
          const assets = collectMediaAssetsForRender(node, buildCtx.edges, buildCtx.nodes, buildCtx.nodeStates)
          if (assets.length > 0) {
            const renderFps = (data.fps as number) ?? 30
            const renderDuration = (data.durationSeconds as number) ?? 10
            const renderAspect = (data.aspectRatio as string) ?? "16:9"
            const renderBg = (data.backgroundColor as string) ?? "#000000"
            resolvedSceneGraph = buildAutoCompositionForRender(assets, renderFps, renderDuration, renderAspect, renderBg)
          }
        }
      }

      return {
        jobName: "render-video",
        queueName: "video-render",
        // Priced by FRAME SIZE for a 3D scene plan (`@nodaro/shared`
        // `renderVideoCreditId`) — the same call the HTTP route's guard makes,
        // reading the plan this builder just resolved. Anything else keeps the
        // flat id.
        modelIdentifier: renderVideoCreditId({ planType: resolvedPlanType, plan: resolvedPlan }),
        payload: {
          jobId,
          planType: resolvedPlanType,
          plan: resolvedPlan,
          sceneGraph: resolvedSceneGraph,
          template: data.template,
          usageLogId,
        },
      }
    }

    default:
      throw new Error(`[payload-builder] Unknown node type: ${type}`)
  }
}

// ---------------------------------------------------------------------------
// Auto-composition helpers for render-video fallback (matches frontend)
// ---------------------------------------------------------------------------

/**
 * The Scene3D plan an `edit-3d-scene` node edits: the node's own stored
 * `scenePlan` first (a re-run of an already-edited node), otherwise the plan
 * an upstream composer produced — this run's output before the saved data, the
 * same precedence `render-video` uses. Anything that does not parse as a plan
 * is treated as absent, so a stale or foreign plan fails with the node's own
 * sentence rather than deep inside the worker.
 */
/** Match the canvas reference binding: producer IDs identify references, and
 * per-producer roles/object bindings survive a whole-workflow run. */
function scene3DGraphReferences(
  node: SimpleNode,
  data: Record<string, unknown>,
  inputs: ResolvedInputs,
  ctx?: PayloadBuildContext,
): Scene3DReference[] {
  const references: Scene3DReference[] = []
  const seen = new Set<string>()
  const roles = (data.referenceRoles ?? {}) as Record<string, string>
  const objectIds = (data.referenceObjectIds ?? {}) as Record<string, string>
  for (const edge of ctx?.edges ?? []) {
    if (edge.target !== node.id || edge.targetHandle !== "references" || seen.has(edge.source)) continue
    const source = ctx?.nodes?.find((candidate) => candidate.id === edge.source)
    if (!source) continue
    const sourceState = ctx?.nodeStates?.[source.id]
    const output = sourceState?.output ?? (savedDataAllowed(sourceState) ? (extractSourceNodeOutput(source) ?? extractSavedNodeOutput(source)) : undefined)
    const url = output ? getPrimaryOutput(output, source.type, edge.sourceHandle) : undefined
    if (!url || !/^https?:\/\//.test(url)) continue
    seen.add(source.id)
    // A shot still is an IMAGE even though the node that produced it is a video
    // producer — the type-only fallback below would otherwise file a still as a
    // MOTION reference, which is the opposite of what it shows. Decided from
    // the output's own data rather than from the handle id, so it stays right
    // wherever a still URL arrives from.
    const isShotStill = pro3DRenderShotStills(output).some((still) => still.url === url)
    const kind = !isShotStill
      && (output?.videoUrl === url || inputs.referenceVideoUrls?.includes(url) || VIDEO_SOURCE_TYPES.has(source.type))
      ? "video" : "image"
    const role = roles[source.id] ?? (kind === "video" ? "motion" : "appearance")
    references.push({ id: source.id, url, kind, role: role as Scene3DReference["role"],
      ...(objectIds[source.id] ? { objectId: objectIds[source.id] } : {}) })
  }
  return references
}

/**
 * The revision a Pro `scene` source names, and the run that produced it.
 *
 * Two facts, resolved together on purpose. `revisionId` alone is not an
 * authorization: the engine correlates it against the job that minted it, so a
 * caller cannot name an id it merely saw. Precedence mirrors
 * `resolveScene3DPlan` — a scene produced by THIS run wins over a saved
 * upstream one, which wins over the node's own held revision — because a
 * workflow whose generate node just re-ran must export the fresh revision, not
 * last run's.
 *
 * Basic scenes use the producing job to locate their output. Retained v2
 * scenes use revision authority: a later render job in history did not author
 * that unchanged revision, and must not be sent as its generation job.
 */
function resolvePro3DRenderSceneRef(
  node: SimpleNode,
  data: Record<string, unknown>,
  buildCtx?: PayloadBuildContext,
): { revisionId?: string; sourceJobId?: string } | undefined {
  const revisionOf = (plan: unknown): string | undefined => {
    const id = (plan as { revisionId?: unknown } | null | undefined)?.revisionId
    return typeof id === "string" && id.length > 0 ? id : undefined
  }
  const jobIdInHistory = (nodeData: Record<string, unknown> | undefined, revisionId: string): string | undefined => {
    const history = Array.isArray(nodeData?.sceneHistory) ? (nodeData.sceneHistory as Array<Record<string, unknown>>) : []
    const entry = history.find((e) => e?.revisionId === revisionId)
    return typeof entry?.jobId === "string" && entry.jobId.length > 0 ? entry.jobId : undefined
  }

  if (buildCtx?.edges && buildCtx?.nodes) {
    for (const edge of buildCtx.edges.filter((e) => e.target === node.id && (!e.targetHandle || e.targetHandle === "scene"))) {
      const srcNode = buildCtx.nodes.find((n) => n.id === edge.source)
      if (!srcNode || !COMPOSER_PLAN_MAP[srcNode.type]) continue
      const state = buildCtx.nodeStates?.[srcNode.id]
      const fromRun = revisionOf(state?.output?.plan)
      if (fromRun) return { revisionId: fromRun, sourceJobId: scene3DPlanSchemaVersion(state?.output?.plan) === 2
        ? undefined : state?.jobId ?? jobIdInHistory(srcNode.data, fromRun) }
      const savedPlan = srcNode.data[COMPOSER_PLAN_MAP[srcNode.type].planField]
      const saved = revisionOf(savedPlan)
      if (saved) return { revisionId: saved, sourceJobId: scene3DPlanSchemaVersion(savedPlan) === 2
        ? undefined : jobIdInHistory(srcNode.data, saved) }
    }
  }
  const own = revisionOf(data.scenePlan)
  return own ? { revisionId: own, sourceJobId: scene3DPlanSchemaVersion(data.scenePlan) === 2
    ? undefined : jobIdInHistory(data, own) } : undefined
}

function resolveScene3DPlan(
  node: SimpleNode,
  data: Record<string, unknown>,
  buildCtx?: PayloadBuildContext,
): Scene3DPlan | Scene3DPlanV2 | undefined {
  const thisRun: unknown[] = []
  const upstreamSaved: unknown[] = []
  if (buildCtx?.edges && buildCtx?.nodes) {
    for (const edge of buildCtx.edges.filter((e) => e.target === node.id && (!e.targetHandle || e.targetHandle === "scene"))) {
      const srcNode = buildCtx.nodes.find((n) => n.id === edge.source)
      if (!srcNode) continue
      const mapping = COMPOSER_PLAN_MAP[srcNode.type]
      if (!mapping) continue
      const fromRun = buildCtx.nodeStates?.[srcNode.id]?.output?.plan
      if (fromRun) thisRun.push(fromRun)
      const saved = srcNode.data[mapping.planField]
      if (saved) upstreamSaved.push(saved)
    }
  }
  // Order matters and is NOT render-video's: there `plan` is an INPUT field, so
  // the node's own data legitimately wins. On edit-3d-scene `scenePlan` is the
  // node's OUTPUT — reading it first means a workflow whose generate node just
  // re-ran would edit last run's stale revision and silently ignore the fresh
  // upstream one.
  const candidates: unknown[] = [...thisRun, ...upstreamSaved, ...(data.scenePlan ? [data.scenePlan] : [])]
  for (const candidate of candidates) {
    const parsed = scene3DAnyPlanSchema.safeParse(candidate)
    if (parsed.success) return parsed.data as Scene3DPlan | Scene3DPlanV2
    throw new Error("The connected 3D scene is invalid or uses an unsupported version. Update or regenerate that scene before editing it.")
  }
  return undefined
}

/** Collect image/video/audio assets from upstream nodes (matches frontend collectMediaAssets). */
function collectMediaAssetsForRender(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): Array<{ id: string; type: "image" | "video" | "audio"; url: string }> {
  const assets: Array<{ id: string; type: "image" | "video" | "audio"; url: string }> = []
  const seen = new Set<string>()
  const incomingEdges = edges.filter((e) => e.target === node.id)

  for (const edge of incomingEdges) {
    const srcNode = allNodes.find((n) => n.id === edge.source)
    if (!srcNode) continue
    const srcType = srcNode.type
    // Skip plan nodes — they're handled by the plan resolution path
    if (COMPOSER_PLAN_MAP[srcType]) continue

    let output: string | undefined
    const state = nodeStates[srcNode.id]
    if (state?.output) {
      output = getPrimaryOutput(state.output, srcType, edge.sourceHandle)
    } else if (isSourceNode(srcType)) {
      const srcOutput = extractSourceNodeOutput(srcNode)
      if (srcOutput) output = getPrimaryOutput(srcOutput, srcType, edge.sourceHandle)
    }
    if (!output || output === "plan-ready" || seen.has(srcNode.id)) continue
    seen.add(srcNode.id)

    let assetType: "image" | "video" | "audio" | undefined
    if (IMAGE_SOURCE_TYPES.has(srcType)) assetType = "image"
    else if (VIDEO_SOURCE_TYPES.has(srcType)) assetType = "video"
    else if (AUDIO_SOURCE_TYPES.has(srcType)) assetType = "audio"

    if (assetType) {
      assets.push({ id: srcNode.id, type: assetType, url: output })
    }
  }

  return assets
}

/** Build a simple scene graph from media assets (matches frontend buildAutoComposition). */
function buildAutoCompositionForRender(
  assets: Array<{ id: string; type: "image" | "video" | "audio"; url: string }>,
  fps: number,
  totalDuration: number,
  aspectRatio: string,
  backgroundColor: string,
): Record<string, unknown> {
  const visualAssets = assets.filter((a) => a.type !== "audio")
  const audioAssets = assets.filter((a) => a.type === "audio")

  const perAssetDuration = visualAssets.length > 0 ? totalDuration / visualAssets.length : totalDuration
  const perAssetFrames = Math.round(perAssetDuration * fps)
  const transitionFrames = 15
  const lastIndex = Math.max(visualAssets.length - 1, 0)

  const tracks: unknown[] = []

  if (visualAssets.length > 0) {
    const mediaSegments = visualAssets.map((asset, i) => ({
      id: `seg_${i}`,
      src: asset.url,
      mediaType: asset.type as "image" | "video",
      startFrame: i * perAssetFrames,
      durationInFrames: perAssetFrames,
      layout: { mode: "fullscreen" as const },
      transitionIn: i > 0 ? { type: "fade", durationFrames: transitionFrames } : undefined,
      transitionOut: i < lastIndex ? { type: "fade", durationFrames: transitionFrames } : undefined,
      effects: asset.type === "image" ? [{ type: "ken-burns", startValue: 1.0, endValue: 1.1 }] : [],
    }))
    tracks.push({
      id: "track_media",
      type: "media",
      zIndex: 0,
      segments: mediaSegments,
    })
  }

  for (let i = 0; i < audioAssets.length; i++) {
    tracks.push({
      id: `track_audio_${i}`,
      type: "audio",
      src: audioAssets[i].url,
      volume: 1,
      fadeInFrames: 0,
      fadeOutFrames: 0,
      startFrame: 0,
    })
  }

  const dimensions = ASPECT_RATIO_DIMENSIONS[aspectRatio] ?? ASPECT_RATIO_DIMENSIONS["16:9"]

  return {
    fps,
    width: dimensions.width,
    height: dimensions.height,
    durationInFrames: Math.round(totalDuration * fps),
    backgroundColor,
    tracks,
  }
}
