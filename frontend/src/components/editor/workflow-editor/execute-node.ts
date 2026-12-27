import {
  nodeAspectRatio,
  captionPlanPassThrough,
  combineVideosPassThrough,
  videoOverlayPassThrough,
  readScriptSettings,
  applySettingsInput,
  SETTINGS_INPUT_CONSUMERS,
  renderPlanClipKey,
  collectionRecordHeadline,
  isCollectionUrl,
  fitCollectionField,
  readPromptAffixes,
  PROMPT_PREFIX_KEY,
  PROMPT_SUFFIX_KEY,
  transcribeWordTimestampsRefusal,
  transcribeTranslationRefusal,
  transcribeTargetLanguageOf,
} from "@nodaro/shared/nodes";
import { manualReferenceImages } from "@nodaro/shared/workflow";
import { imageRunModels } from "@/lib/image-video-reference-text";
import { FLUX_LORA_CHARACTER_MODEL_ID } from "@nodaro/shared/models";
import { referenceCharactersForRun } from "@/lib/reference-characters";
import { toast } from "sonner";
import { namesUserDirectionRef } from "@/lib/user-direction-refs";
import { trainedCharacterModelWithheld } from "@/lib/trained-character-model";
import { DEFAULT_OVERLAY_LAYER, OVERLAY_MAX_LAYERS } from "@/types/nodes";
import { expectNodeOf, isNodeOf, nodeOf, savedNodeType } from "@/lib/workflow-node";
import {
  styleCaptionPlan,
  normalizeCaptionNumericLevers
} from "@nodaro/shared/captions";
import { assertCanvasExecutionAllowed } from "@nodaro/shared/pipeline";
import {
  scene3DInputAssetsForEngine,
  buildPro3DRenderSource,
  pro3DRenderTimingOverrides,
  resolveScene3DAuthoringEngine
} from "@nodaro/shared/scene3d";
import {
  overlayVariantIdFromHandle,
  VIDEO_MASK_LIMITS,
  resolveVideoMaskProvider,
  resolveVideoMaskZone,
  resolveVideoMaskRedetectSec,
  resolveMaskCompositeSettings,
  maskCompositeUsesForeground
} from "@nodaro/shared/media";
import {
  resolveMusicProvider,
  normalizeTtsNeighbourText,
  ASPECT_RATIO_DIMENSIONS,
  COMPOSER_PLAN_MAP,
  VIDEO_INPUT_LIP_SYNC_PROVIDERS,
  FLEXIBLE_INPUT_LIP_SYNC_PROVIDERS,
  isSeedance2Provider,
  trimVideoReferencesToLimits,
  isSeedanceVideoEditProvider,
  videoToVideoProviderOf,
  isCatalogExtendProvider,
  isGrokExtendProvider,
  canonicalVideoProvider,
  pricedOutputDurationSec,
  SEEDANCE_VIDEO_EDIT_SHAPE,
  SEEDANCE_VIDEO_EDIT_TASK_TYPE,
  listedSeedanceTaskType,
  supportsExtendRender,
  isMinimaxH3Provider,
  isVeoProvider,
  videoRunDeclaresReferenceMode,
  VIDEO_REFERENCE_GENERATION_TYPE,
  isGeminiOmniProvider,
  resolveVideoProviderForMode,
  resolveVideoModeForInputs,
  videoProviderRefsReplaceStartFrame,
  videoProviderTakesLoneEndFrame,
  isMagi2Provider,
  videoStartFrameOnlyProblem,
  videoHdrResolutionProblem,
  videoRunsHdr,
  selectLoraRoutingForMentions,
  resolveGvpAnchorWire,
  applyDefaultVideoSelection,
  DEFAULT_TRANSCRIBE_NODE_PROVIDER,
  DEFAULT_TEXT_TO_AUDIO_PROVIDER,
  transcribeLaneSupportsWordTimestamps,
  DEFAULT_SUNO_STEM_NAME,
  isTopazVideoResolution,
  NODARO_VIDEO_UPSCALE_PROVIDER,
  nodaroVideoUpscaleModeOf,
  isNodaroVideoUpscaleMode,
  dialogueVoicesForModel,
  dialogueOutputFormatFor,
  getDialogueCapabilities,
  TASK_CHAINED_EDIT_PROVIDERS,
  SUNO_MASHUP_LYRICS_MAX,
  sunoMidiIssue,
  sunoMashupVocalsOf,
  sunoMashupVocalsRefusal,
  sunoMashupLinesPerTurnOf,
  sunoMashupLinesPerTurnRefusal,
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_V2A_ID,
  veoExtendTier,
  wanRun,
} from "@nodaro/shared/models";
import { dialogueFillerWordsFor, dialogueHoldsReplica, dialogueLineStyleFor, dialogueSpeakersFor, dialogueTakesReplica } from "@/lib/dialogue-direction";
import { dialogueCloneRunProblem, ttsCloneRunProblem } from "@/lib/voice-clone";
import { ttsOutputFormatOf } from "@/lib/speech-output-format";
import { sunoSeparateRunOutputFields } from "@/lib/named-run-outputs";
import { socialPostRunFields } from "@/lib/social-post-run";
import { isTiktokPost, tiktokPostProblem } from "@/lib/tiktok-post";
import {
  resolveEditPlanSources,
  describeAudioSyncOffsetIssue,
  type AudioSyncOffsetSource,
  transcriptSpeakerLabels,
  cameraSwitchEdlProblem,
  cameraSwitchSettingsPayload,
  unwrapEditPlanOutput,
  editPlanResultPatch,
  clampEditPlanClipCount,
  parseEditPlanMode,
  asEditPlanTier,
  resolveSlideshowTransition,
  clampSmartCutWindow,
  type Transcript
} from "@nodaro/shared/edl";
import { browserRenderLoneRow, browserRenderPlanBasis } from "./apply-edl-stamps";
import { executeSpeakerView } from "./speaker-view-executor";
import { executeUgcCards, executeUgcClip, executeUgcClips, executeUgcCreator, executeUgcFinishClips, executeUgcScript } from "./ugc-execute";
import { executeReplaceAudio } from "./replace-audio-execute";
import { executeSiteCapture } from "./site-capture-execute";
import { executeSpeakerFrames } from "./speaker-frames-executor";
import { executeUseCase, type UseCaseContinueParams } from "./use-case-executor";
import { usecaseListDriven } from "./use-case-render-final-set";
import { findUpstreamSunoIds } from "@/lib/suno-ids";
import { contentRunResultPatch } from "@/lib/content-run-output";
import { sourceJsonOf, unitSourceJsonOf } from "@/lib/edit-plan-saved-output";
import { llmAdvancedParams } from "@/lib/llm-advanced-params"
import { useWorkflowStore } from "@/hooks/use-workflow-store";
// @registry-lookup runs the one executor of the node type it is given (UNIT_EXECUTORS[node.type])
import { UNIT_EXECUTORS } from "@/nodes/_generated/executors";
import { createUnitExecKit } from "./unit-exec-kit";
import { runGraph } from "./run-graph";
import { EXTEND_VIDEO_DEFAULT_PROVIDER, cameraSwitchSpeakerMapProblem, cameraSwitchSpeakerMapProblemText, carriedNodeSettings, SCENE3D_BRIEF_MAX_CHARS, editPlanSourceKind, isUseCaseNodeType, loopVideoRunFields, nodaroVideoUpscaleModeTierOf, pickSunoSeparateSource, runOutputTaskFields, seedanceFinalizeResolutionOfNode, topazTargetFpsOf, trimVideoRunFields, videoEditRunSize, videoRunLength, type VideoQuoteLane, type VideoRunSettings } from "@nodaro/render-rules";
import { overlayCompositionKey } from "@/lib/image-overlay-platform";
import { AUDIO_SYNC_MAX_SOURCES, AUDIO_SYNC_MIN_SOURCES, effectiveAudioSyncReference, orderAudioSyncSources } from "@/lib/audio-sync";
import { videoOverlayIssueText } from "@/lib/video-overlay-i18n";
import { videoOverlayRunOutputFields } from "@/lib/video-overlay-run-output";
import {
  VIDEO_OVERLAY_MAX_COMPOSITION_KEY_LENGTH,
  assembleVideoOverlayRequest,
  formatVideoOverlayError,
  validateVideoOverlayRequest,
  videoOverlayCompositionKey,
  videoOverlaySlotSources,
  uiResolutionFill,
  characterReferencesFromWired,
  videoCharacterRefCap,
  videoCharacterVideoCap,
} from "@nodaro/shared/video";
import { isSoundPageLink, videoLinkTrackInto } from "@/lib/sound-page-links";
import {
  generateMusicApi,
  textToAudioApi,
  audioIsolationApi,
  audioSeparationApi,
  textToDialogueApi,
  seedAudioDialogueApi,
  sunoGenerateApi,
  sunoCoverApi,
  sunoExtendApi,
  sunoLyricsApi,
  sunoSeparateApi,
  sunoMusicVideoApi,
  sunoMashupApi,
  sunoReplaceSectionApi,
  sunoStyleBoostApi,
  sunoAddInstrumentalApi,
  sunoAddVocalsApi,
  sunoConvertWavApi,
  sunoUploadExtendApi,
  transcribeApi,
  imageToTextApi,
  describeToPickerApi,
  voiceChangerApi,
  voiceChangerProApi,
  dubbingApi,
  voiceRemixApi,
  voiceDesignApi,
  forcedAlignmentApi,
  lipSyncApi,
  speechToVideoApi,
  runAiAvatar,
  runCinematicAvatar,
  motionTransferApi,
  videoUpscaleApi,
  videoDepthApi,
  extendVideo,
  runVideoRetake,
  faceSwapApi,
  videoSfx,
  generateMask,
  generateReferenceSheet,
  generateSceneGraph,
  renderVideoWithSceneGraph,
  renderVideoWithPlan,
  generateAfterEffects,
  generateLottieOverlay,
  generate3DTitle,
  generate3DScene,
  startPro3DRender,
  edit3DScene,
  generateMotionGraphics,
  mergeVideoAudioApi,
  imageCollageApi,
  imageOverlayApi,
  videoOverlayApi,
  assembleNarratedVideo,
  trimAudioApi,
  splitMediaApi,
  extractAudioApi,
  silenceDetectApi,
  audioSyncApi,
  trimVideoApi,
  extractFrameApi,
  transcodeVideoApi,
  speedRampApi,
  loopVideoApi,
  fadeVideoApi,
  maskCompositeApi,
  videoMaskApi,
  stillToVideoApi,
  slideshowApi,
  resizeVideoApi,
  socialMediaFormatApi,
  adjustVolumeApi,
  pitchTempoApi,
  audioFxApi,
  addCaptionsApi,
  mixAudioApi,
  combineAudioApi,
  createReferenceBoard,
  generateVideoPro,
  continueGenerateVideoPro,
  runEditVideoPro,
  getJobStatusLean,
  llmChatStream,
  setForcePrivate,
  setCurrentNodeId,
  setUserPromptTemplate,
  qaCheckApi,
  imageCriticApi,
  saveToStorageApi,
  webScrape,
  metaAdsScrape,
  instagramScrape,
  socialSearch,
  startVideoAnalysis,
  startContentRecipe,
  startContentIdeas,
  runVideoAudit,
  editPlan,
  cameraSwitch,
  executeReduce,
  replaceAudio,
} from "@/lib/api";
import { applyWebScrapeFailure, applyWebScrapeResult, webScrapeRunStartPatch } from "@/components/nodes/web-scrape-run-state";
import { scrapeResultPatch } from "@/components/nodes/scrape-result-recovery";
import { applyMetaAdsScrapeFailure, applyMetaAdsScrapeResult, metaAdsScrapeRunStartPatch } from "@/components/nodes/meta-ads-scrape-run-state";
import { applyInstagramScrapeFailure, applyInstagramScrapeResult, instagramScrapeRunStartPatch } from "@/components/nodes/instagram-scrape-run-state";
import { applySocialSearchFailure, applySocialSearchResult, socialSearchRunStartPatch } from "@/components/nodes/social-search-run-state";
import { metaAdsAdvertisersFrom, metaAdsNodeMode, metaAdsScrapeWireSources, splitMetaAdsAdvertiserNames, splitInstagramTargets, instagramScrapeMode, socialSearchRequestFromNode } from "@nodaro/shared/social";
import {
  resolveNodeRefs,
  splitGeneratedItems,
  countRefModalityEdges,
  referenceModalityForHandle,
  type ReferenceModality,
  resolveSeparator,
  evaluateJsonPath,
  stringifyPathResults,
  alignedFieldList,
  spreadJsonArrayIfSingleton,
  zipMergeLists,
  evaluateJsonExpression,
  buildExpressionFromVisual,
  jsonResultToList,
  tryParseJson,
  evaluateCondition,
  evaluateConditionGroup,
  resolveConditionValue,
  sortListItems,
  runSelector,
  resolveSelectorRefs,
  buildConditionVariables,
  VARIABLES_HANDLE_ID,
  unresolvedRefTokens,
  classifyRefToken,
  canonicalVarName,
  parseNodeRef,
  replaceNodeRefTokens
} from "@nodaro/shared/workflow";
import {
  clampContentIdeasCount,
  CONTENT_IDEAS_MAX_RECIPE_INPUTS,
  resolveUpscaleFactor,
  ltxExtendDurationSec,
  catalogExtendResolution,
  grokExtendSeconds,
  speechToVideoRun
} from "@nodaro/shared/credits";
import {
  ttsSupportsStitching,
  ttsDirectionFor,
  ttsVoiceForModel,
  replicaOf,
  replicaModels,
  isSeedanceDraftCapable,
  SEEDANCE_DRAFT_RESOLUTION,
  isDraftFinalizeProvider,
  hasFeature,
  IMAGE_MODEL_ROLE_DEFAULTS,
  defaultImageModel
} from "@nodaro/shared/model-catalog";
import { tx, type MessageKey } from "@/lib/i18n";
import { offerNodeWalletStep } from "./node-wallet-offer";
import { forgetNodeWalletRefusal, tellNodeWalletRefusal, type NodeRunStore } from "./node-wallet-refusal";
import { walletOfferToastArgs, walletOfferToastOptions } from "@/lib/wallet-refusal-copy";
import { formatNumber } from "@/lib/i18n/format";
import { confirmNodeLink, hasOwnLinkBox, isNodeLinkRightsTicked } from "@/lib/node-link-rights";
import { previewSingleRunRefusal } from "./preview-gate";
import { completeAsPassThrough } from "./pass-through";
import {
  LLM_FEATURE_DEFAULTS
} from "@nodaro/shared/llm-models"
import {
  resolveEffectiveSourceType,
  sourceRefKey,
  LOCATION_REFERENCE_PHOTO_KINDS,
  locationReferencePhotoKindLabel,
  type LocationReferencePhotoKind,
  characterMentionSlug,
  characterOwnName,
  wiredCharacterNamesOf,
  aliasRetiredCharacterMentions,
  entityImageUrl,
  characterMentionableAssetArrays,
  wiredCharacterVideoUrls,
  expandExtraRefsToConnectedReferences
} from "@nodaro/shared/entities"
import { applyPromptAffixes, appendPromptHints, composeNegative, computeNodePrompt, computeScriptTopic, computeLlmChatFields, NODE_PROMPT_CANDIDATE_FIELDS } from "@nodaro/prompts/prompt-fields"
import { buildExtraRefCharacterContextLookup } from "@/lib/extra-ref-character-context";
import { ownMotionHint, collectIdentityLockClause, characterLockToRefLock } from "@nodaro/prompts/doctrine"
import { buildSeedanceVideoEditPrompt, assembleImageInput, assembleSunoInput, foldVideoPrompt, videoPromptCeilingFor, type AssembleSunoResult, type VideoPromptHint } from "@nodaro/prompts/assembly"
import { pickerFanoutTargets } from "@nodaro/prompts/picker-catalogs"
import { buildImagePrompt, readDirectionFields, readStructuredFields, readSubjectFields, subjectVideoHintModeFor } from "@nodaro/prompts/prompt-builder"
import { hookPlateCaptionSegments, CAPTION_SEGMENT_LEVER_KEYS } from "@nodaro/prompts/presets"
import {
  appendScene3DStillScopingLines,
  collectScene3DLayoutReferences,
  scene3DLayoutVideoCaptions,
} from "@/lib/scene3d/reference-scoping"
import type { CharacterDef, ConnectedReference, ReferenceSource } from "@nodaro/shared/types"
import { scene3DAdvancedEngines } from "@/lib/scene3d-pro-availability"
import { analyzablePickerHint } from "@/lib/picker-labels";
import { useLocaleStore } from "@/lib/locale-store";
import { getGenerateTextTemplate } from "@/lib/generate-text-templates";
import type {
  SceneNodeType,
  WorkflowNode,
  WorkflowEdge,
  SunoAddInstrumentalData,
  SunoAddVocalsData,
  MotionTransferData,
  VideoUpscaleData,
  VideoDepthData,
  ExtendVideoData,
  VideoRetakeData,
  FaceSwapData,
  VideoSfxNodeData,
  ReferenceSheetData,
  SplitMediaData,
  TrimVideoData,
  LoopVideoData,
  ImageCriticData,
  GeneratedResult,
  WebScrapeNodeData,
  MetaAdsScrapeNodeData,
  InspirationReadData,
  CompetitorReadData,
  ContentPolicyRewriteEntry,
} from "@/types/nodes";
import {
  WorkflowStaleError,
  checkStorageError,
  updateProgressIfChanged,
  videoAuditAnalysisWired,
  type ExecutionContext,
} from "./types";
// The credits half of checkStorageError: the lanes that answered a refused start with a toast alone open
// the not-enough-credits dialog for a credits shortfall, and keep their toast for storage and the subscription ask.
import { promptCreditsShortfall } from "./credits-shortfall";
import { jobGoneMessage, shouldStopPolling } from "./poll-connection";
import { iterationIdempotencyKey } from "@/lib/idempotency-key";
import { PLATFORM_SPECS } from "@/lib/social-media-specs";
import { extractNodeOutput, collectMediaAssets, buildAutoComposition, collectAncestorRefs, VIDEO_URL_RE } from "./execution-graph";
import { runScene3DJob } from "./scene3d-execution";
import { resolveScene3DReferences, checkScene3DReferenceLimit } from "@/lib/scene3d/references";
import { planRevisionId } from "@/lib/scene3d/plan-view";
import { descendsFrom, pushRevision, scene3DRunContext } from "@/lib/scene3d/revisions";
import { newPro3DIdempotencyKey, resolvePro3DSceneRef } from "@/lib/scene3d/pro-source";
import { proMediaCompletionPatch } from "@/lib/scene3d/pro-media-result";
import { scene3DEditInput } from "@/lib/scene3d/scene-input";
import { addCaptionsPreflight } from "./add-captions-preflight";
import { resolveNodeInputs, extractNodeOutputAsList, resolveSourceThroughConnectedList, resolveSeedPromptHint, stampElementInjections, type FrontendResolvedInputs } from "./node-input-resolver";
import { resolveUpstreamKieTaskId as resolveUpstreamKieTaskIdFrom } from "./upstream-kie-task-id";
import { collectPreviewItems } from "./preview-items";
import { buildNodeRefMap, resolveTextRefs } from "@/lib/node-refs";
import { resolveFieldMappings, NODE_MAPPABLE_FIELDS } from "./resolve-field-mappings";
import { pollJobWithNodeUpdate, guardedToast, getJobStatusLeanForNode, pollScrapeJobOutput, RUN_START_RESET, SCRAPE_POLL_BUDGET_MS } from "./poll-job";
import type { OutputKeySpec, PollJobResultOptions } from "./poll-job";
import { runResultIdentity } from "@/lib/run-result-identity";
import { outputTaskIdOf } from "@/lib/job-output-task";
import { caughtErrorWords, failedJobError } from "@/lib/failed-job-error";
import { ensureNodeSheetPanels, SHEET_STAGE_A_CANCELLED } from "../reference-sheet/node-sheet-stage-a";
import { shouldAbandonNode } from "./abandon-guard";
import {
  runImageGeneration,
  runModifyImage,
  runUpscaleImage,
  runRemoveBackground,
  runVideoGeneration,
  runVideoToVideoGeneration,
  runSwitchXGeneration,
  runTextToVideoGeneration,
  runTextToSpeechGeneration,
  runScriptGeneration,
  runLottiePlanGeneration,
  runCombineVideos,
  runApplyEdl,
} from "./node-executors";
import {
  runCharacterGeneration,
  runFaceGeneration,
  runObjectGeneration,
  runCreatureGeneration,
  runLocationGeneration,
} from "./asset-executors";
import { IMAGE_REFERENCE_FORMAT } from "@/lib/image-reference-format";
import { collectCinematographyHints, collectCinematographyHintEntries, hasConnectedStyleNode, STILL_IMAGE_EXCLUDE_TYPES } from "@/lib/cinematography-hints";
// Video prompt-assembly building blocks — MOVED out of this module into a
// shared lib so the final-prompt PREVIEW can compose video prompts the SAME way
// the run does. Imported back here so the run path is unchanged.
import {
  stripVideoImageTokens,
  expandCharacterNodeIntoRefs,
  expandWiredCharacterRefsForVideo,
  resolveVideoPromptMentions,
  extendVideoPromptProvider,
} from "@/lib/video-prompt-assembly";
import { collectAudioStyleHints, truncateForField, appendField } from "@/lib/audio-style-hints";
import { probeAudioDuration } from "@/lib/audio-duration";
import { applyMediaOrder } from "../config-panels/connected-media-list";
import {
  combineRunUpstreamDurations,
  getUpstreamDuration,
  runWireDurationReader,
} from "@/lib/upstream-duration";
import { editPlanIssueText, nodeRunError, nodeRunText, videoReferenceRunError } from "@/components/editor/workflow-editor/node-run-message";
import { startFrameOnlyText } from "@/lib/video-start-frame-only";
import { hdrResolutionText } from "@/lib/video-hdr";
import { catalogModelLabel } from "@/lib/catalog-model-text";

/** The models that clone a voice, by their names, for the refusal on any other model (`replicaModels`). */
function cloningModelNames(): string {
  return replicaModels().map((id) => catalogModelLabel(id)).join(tx("common.listComma"));
}

/** Why a clone is refused before any request, in the person's language. Typed by the reasons, so a new one needs its words. */
const CLONE_REFUSAL_KEYS: Record<"model" | "recordings" | "consent", MessageKey> = {
  model: "nodeRun.cloneNeedsCloningModel",
  recordings: "nodeRun.cloneNeedsRecordings",
  consent: "nodeRun.cloneNeedsConsent",
};
const CLONE_REFUSAL_ERRORS: Record<"model" | "recordings" | "consent", string> = {
  model: "This model can't use a cloned voice",
  recordings: "The cloned voice needs both recordings",
  consent: "The cloned voice needs its consent",
};

// ---------------------------------------------------------------------------
// Manual-edit pending promise bridge
// ---------------------------------------------------------------------------
const pendingManualEdits = new Map<string, { resolve: () => void; reject: (err: Error) => void }>();

export function resolveManualEdit(nodeId: string): void {
  const pending = pendingManualEdits.get(nodeId);
  if (pending) { pending.resolve(); pendingManualEdits.delete(nodeId); }
}

export function rejectManualEdit(nodeId: string, error: Error): void {
  const pending = pendingManualEdits.get(nodeId);
  if (pending) { pending.reject(error); pendingManualEdits.delete(nodeId); }
}

export function rejectAllManualEdits(): void {
  for (const [, pending] of pendingManualEdits) {
    pending.reject(new Error("Workflow restarted"));
  }
  pendingManualEdits.clear();
}

/**
 * Resolve kieTaskId from node data or by walking upstream edges.
 * Used by extend-video and video-upscale (VEO, Seedance 2.5 HD) nodes. The
 * rule lives in `upstream-kie-task-id.ts`, shared with the HD node's estimate.
 */
function resolveUpstreamKieTaskId(nodeId: string, nodeData: Record<string, unknown>): string | undefined {
  const { nodes, edges } = runGraph();
  return resolveUpstreamKieTaskIdFrom(nodeId, nodeData, nodes, edges);
}

// Cinematography hint aggregation lives in `@/lib/cinematography-hints` —
// both the DAG executor and UI preview components import it from there.

/**
 * Alias for pollJobWithNodeUpdate to match original codebase naming.
 * Used for node types that follow the standard poll-to-completion pattern.
 */
/** Extract sunoTrackId/sunoTaskId from job output_data for downstream Suno node chaining. */
const extractSunoOutputFields = (od: Record<string, unknown>) => ({
  sunoTrackId: od.sunoTrackId as string | undefined,
  sunoTaskId: od.sunoTaskId as string | undefined,
});

/** Extract Suno taskId/audioId from inputs or node data, returning null if missing. */
function resolveSunoIds(
  inputs: FrontendResolvedInputs,
  data: Record<string, unknown>,
): { taskId: string; audioId: string } | null {
  const taskId = (inputs.sunoTaskId as string | undefined) ?? (data.taskId as string | undefined);
  const audioId = (inputs.sunoTrackId as string | undefined) ?? (data.audioId as string | undefined);
  if (!taskId || !audioId) return null;
  return { taskId, audioId };
}

/** The song a Suno Add Vocals / Add Instrumental run works on: a link to its
 *  file and/or a Suno track's ids (a pair), or null when there is neither. */
function sunoAddTrackSong(
  inputs: FrontendResolvedInputs,
  data: Record<string, unknown>,
): { uploadUrl?: string; taskId?: string; audioId?: string } | null {
  const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const uploadUrl = text(inputs.audioUrl) ?? text(inputs.uploadUrl) ?? text(data.uploadUrl);
  const taskId = text(inputs.sunoTaskId) ?? text(data.taskId);
  const audioId = text(inputs.sunoTrackId) ?? text(data.audioId);
  const ids = taskId && audioId ? { taskId, audioId } : undefined;
  if (!uploadUrl && !ids) return null;
  return { ...(uploadUrl ? { uploadUrl } : {}), ...(ids ?? {}) };
}

/** The direction both add-track nodes share; an empty text or an unset weight is left out. */
function sunoAddTrackDirection(d: SunoAddInstrumentalData | SunoAddVocalsData) {
  const weight = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  return {
    style: d.style?.trim() || undefined,
    title: d.title?.trim() || undefined,
    negativeTags: d.negativeTags?.trim() || undefined,
    vocalGender: d.vocalGender === "male" || d.vocalGender === "female" ? d.vocalGender : undefined,
    styleWeight: weight(d.styleWeight),
    weirdnessConstraint: weight(d.weirdnessConstraint),
    audioWeight: weight(d.audioWeight),
  };
}

/** Resolve persona fields for a Suno music API call. Upstream wiring wins over
 *  manual fields. Returns `{}` when no persona is set so spreading is a no-op. */
function resolvePersona(
  inputs: FrontendResolvedInputs,
  d: Record<string, unknown>,
): { personaId?: string; personaModel?: "voice_persona" | "style_persona" } {
  const personaId = (inputs.personaId ?? (d.personaId as string | undefined)) || undefined;
  if (!personaId) return {};
  const personaModel = (inputs.personaModel ?? (d.personaModel as string | undefined)) as
    | "voice_persona" | "style_persona" | undefined;
  return { personaId, personaModel: personaModel ?? "voice_persona" };
}

/** The model and length a video node's own run sends: the ones the node shows
 *  and is priced at. The default model's pair for a node that stores no model;
 *  a stored length as the seconds the run renders (`videoRunLength`), as a
 *  workflow run makes of it, so one stored as text ("10") or longer than any
 *  model renders starts too. With none stored, none is sent: the server takes
 *  the model's own default. */
function videoSelectionSent(
  lane: VideoQuoteLane,
  data: VideoRunSettings & { readonly provider?: string | null },
): { provider: string; duration: number | undefined } {
  const { provider, duration } = applyDefaultVideoSelection({ provider: data.provider, duration: data.duration });
  return { provider, duration: duration == null ? undefined : videoRunLength(provider, lane, { ...data, duration }) };
}

function runProcessingNode(
  nodeId: string,
  apiCall: () => Promise<{ jobId: string }>,
  outputKey: OutputKeySpec,
  label: string,
  ctx: ExecutionContext,
  extraOutputFields?: (
    outputData: Record<string, unknown>,
  ) => Record<string, unknown>,
  /** On the node only, in the write that lands the take (PollJobResultOptions.nodeFields). */
  nodeFields?: PollJobResultOptions["nodeFields"],
  /** On the take's result row only (PollJobResultOptions.resultFields): a Trim's recorded length. */
  resultFields?: PollJobResultOptions["resultFields"],
): Promise<string> {
  // The legacy call shape exactly, unless a unit lands node-only fields with its take or a node keeps fields on its result.
  return nodeFields || resultFields
    ? pollJobWithNodeUpdate(nodeId, apiCall, outputKey, label, ctx, extraOutputFields, undefined, { ...(nodeFields ? { nodeFields } : {}), ...(resultFields ? { resultFields } : {}) })
    : pollJobWithNodeUpdate(nodeId, apiCall, outputKey, label, ctx, extraOutputFields);
}

/**
 * Build the request params for the /v1/meta-ads-scrape endpoint from node
 * data. Pure + exported for tests (same rationale as buildWebScrapeParams).
 * The keyword (search) or the page list (pages) falls back to the upstream
 * text so a Text Prompt / List node can drive the scrape; page urls are
 * typed one per line and the route wants an array.
 */
export function buildMetaAdsScrapeParams(
  data: MetaAdsScrapeNodeData,
  upstream: string | undefined,
  opts: { readonly videoWired?: boolean } = {},
): Parameters<typeof metaAdsScrape>[0] {
  // ONE shared mapping with the orchestrator's payload builder: keyword /
  // page list fall back to the upstream text; advertiser picks run as their
  // Page urls (the route knows only search / pages).
  const params: Parameters<typeof metaAdsScrape>[0] = {
    ...metaAdsScrapeWireSources(data, upstream),
    count: data.count,
    period: data.period,
    activeStatus: data.activeStatus,
    countryCode: data.countryCode,
    platforms: Array.isArray(data.platforms) ? data.platforms : undefined,
    formats: Array.isArray(data.formats) ? data.formats : undefined,
    // No featuredIndex: a run features its FIRST result, and the node resets
    // its featured item to 0 on completion. Sending the saved index made the
    // route feature (and copy the video of) another item than the node shows.
    // The creative video is the expensive bytes — copied into the library
    // only when something downstream will actually consume it.
    ingestVideo: opts.videoWired === true,
    ingestAllVideos: data.ingestAllVideos === true ? true : undefined,
    analyze: data.analyze === true ? true : undefined,
    analysisModel: typeof data.analysisModel === "string" && data.analysisModel ? data.analysisModel : undefined,
    analysisFocus: typeof data.analysisFocus === "string" && data.analysisFocus.trim() ? data.analysisFocus : undefined,
  };
  return params;
}

/**
 * Build the request params for the /v1/web-scrape endpoint from node data.
 *
 * Kept as a pure, exported function so it's testable without a full
 * executor harness — the RSS field-dropping bug could have been caught here
 * with a one-line assertion. Each actor reuses a small, overlapping set of
 * config keys (url / query / target + resultsLimit / maxResults) and the
 * mapping is purely declarative.
 *
 * `upstream` is the prompt value flowing in from upstream text so users can
 * wire a Text Prompt → Web Scrape without re-typing URLs/queries.
 */
export function buildWebScrapeParams(
  data: WebScrapeNodeData,
  upstream: string | undefined,
): Parameters<typeof webScrape>[0] {
  const actor = data.actor ?? "google-search";
  const params: Parameters<typeof webScrape>[0] = { actor };
  switch (actor) {
    case "content-crawler":
      params.url = data.url || upstream;
      params.mode = data.mode ?? "page";
      break;
    case "google-search":
      params.query = data.query || upstream;
      params.maxResults = data.maxResults;
      params.countryCode = data.countryCode;
      break;
    case "instagram":
    case "tiktok":
      params.target = data.target || upstream;
      params.resultsLimit = data.resultsLimit;
      break;
    case "rss":
      // RSS reuses the same `url` node-data key as content-crawler and the
      // `resultsLimit` key as instagram/tiktok. The previous ternary-ladder
      // implementation only set url for content-crawler and resultsLimit
      // for instagram/tiktok, so running the RSS actor sent
      // `{ actor: "rss", workflowId }` to the backend and 400'd at Zod.
      params.url = data.url || upstream;
      params.resultsLimit = data.resultsLimit;
      break;
  }
  return params;
}

// ---------------------------------------------------------------------------
// Helpers for list-processing inline nodes: filter-list, deduplicate, merge-lists
// ---------------------------------------------------------------------------

function collectItemsForEdgeFrontend(
  edge: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null },
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }>,
): string[] {
  if (edge.targetHandle === VARIABLES_HANDLE_ID) return [];
  const resolvedEdge = resolveSourceThroughConnectedList(edge, nodes, edges);
  const src = nodes.find((n) => n.id === resolvedEdge.source);
  if (!src) return [];
  // extractNodeOutputAsList handles split-text, list, generatedJson arrays
  // (web-scrape), generatedResults, and __listResults — same coverage as the
  // backend collector. Mirrors inline-executor.ts:collectItemsForEdge.
  // sourceHandle is forwarded so selector's dual-channel outputs (picked/rest)
  // route correctly — without it the function defaults to the picked channel
  // even when the edge originates from the selector's "rest" handle.
  const listItems = extractNodeOutputAsList(src, resolvedEdge.sourceHandle ?? undefined);
  if (listItems && listItems.length > 0) {
    return listItems.filter((item): item is string => item != null);
  }
  // A node unit's look pip holding an EMPTY list lists nothing — never the
  // "[]" string its scalar read hands on (the server's collectItemsForEdge).
  const unitJson = unitSourceJsonOf(src, resolvedEdge.sourceHandle);
  if (unitJson && Array.isArray(unitJson.value)) return [];
  const primary = extractNodeOutput(src, resolvedEdge.sourceHandle ?? undefined);
  return primary != null && primary !== "" ? [primary] : [];
}

function collectUpstreamListItemsFrontend(
  nodeId: string,
  edges: ReadonlyArray<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }>,
  nodes: ReadonlyArray<WorkflowNode>,
): string[] {
  const items: string[] = [];
  const incoming = edges.filter((e) => e.target === nodeId);
  for (const edge of incoming) {
    items.push(...collectItemsForEdgeFrontend(edge, nodes, edges));
  }
  return spreadJsonArrayIfSingleton(items);
}

function collectUpstreamListsPerEdgeFrontend(
  nodeId: string,
  edges: ReadonlyArray<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }>,
  nodes: ReadonlyArray<WorkflowNode>,
): string[][] {
  return edges
    .filter((e) => e.target === nodeId)
    .map((edge) => spreadJsonArrayIfSingleton(collectItemsForEdgeFrontend(edge, nodes, edges)));
}

export function resolveFilterConditionValue(raw: string, valueType: string | undefined): string {
  return resolveConditionValue(raw, valueType);
}

/**
 * Main node execution dispatch. Routes each node type to its executor.
 * Accepts optional overrides for list execution chaining.
 */
const UPLOAD_NODE_TYPES = new Set(["upload-image", "upload-video", "upload-audio"]);

// `expandCharacterNodeIntoRefs` MOVED to `@/lib/video-prompt-assembly` (shared
// with the final-prompt preview) and imported back at the top of this file.

/** Location variant buckets — kept in lockstep with backend
 *  `LOCATION_VARIANT_BUCKETS` in payload-builder.ts. */
const LOCATION_VARIANT_BUCKETS = [
  "timeOfDay",
  "weather",
  "seasons",
  "angles",
  "lighting",
  "atmosphereMotions",
] as const

/**
 * Build `ConnectedReference` entries from a wired Location upstream — one
 * canonical entry (main image URL) plus one per variant across the 6 buckets
 * (timeOfDay / weather / seasons / angles / lighting / atmosphereMotions).
 *
 * Phase 2 #1 introduced the canonical entry with location canonical-description
 * injection; Phase 2 #2 adds the per-variant entries so
 * `resolveLocationMentions` can find a match for tokens like
 * `@oldlibrary:1:weather/rain`.
 *
 * Returns an empty array when the location has no source image; the consumer
 * falls back to a plain `wired-image` ref (existing behavior).
 */
function expandLocationNodeIntoRefs(
  locationNode: WorkflowNode,
): Array<[string, Omit<ConnectedReference, "id">]> {
  // Called only for a node whose effective type is "location", which is a location node's own type.
  const locData = expectNodeOf(locationNode, "location").data
  const sourceUrl = locData.sourceImageUrl
  if (!sourceUrl) return []
  const locName = locData.locationName || (locData.label as string | undefined) || "Location"
  const locationSlug = characterMentionSlug(locName) || undefined
  const description = locData.description ?? undefined
  const canonicalDescription = locData.canonicalDescription ?? null

  const out: Array<[string, Omit<ConnectedReference, "id">]> = []
  // Canonical entry — the main image URL.
  out.push([
    locationNode.id,
    {
      defaultName: locName,
      source: "wired-location",
      description,
      url: sourceUrl,
      locationCanonicalDescription: canonicalDescription,
      locationSlug,
    },
  ])

  // Per-variant entries.
  for (const bucket of LOCATION_VARIANT_BUCKETS) {
    const items = (locData as unknown as Record<string, unknown>)[bucket]
    if (!Array.isArray(items)) continue
    for (const item of items) {
      const variantName = (item as { name?: string }).name
      const variantUrl = (item as { url?: string }).url
      if (!variantName || !variantUrl) continue
      const variantSlug = characterMentionSlug(variantName)
      if (!variantSlug) continue
      out.push([
        `${locationNode.id}_${bucket}_${variantSlug}`,
        {
          defaultName: `${locName} / ${variantName}`,
          source: "wired-location",
          description,
          url: variantUrl,
          locationCanonicalDescription: canonicalDescription,
          locationSlug,
          locationVariantBucket: bucket,
          locationVariantSlug: variantSlug,
          locationVariantDisplayName: variantName,
        },
      ])
    }
  }

  // Phase 2 #3: emit one ConnectedReference per user-uploaded reference photo.
  // These auto-attach (unlike per-variant entries which are mention-only) and
  // carry their `kind` so the prompt-builder can annotate the subject line.
  // The TS type already enforces `kind` is a LocationReferencePhotoKind, so we
  // only need to skip empty URLs defensively (e.g. mid-upload rows).
  const refPhotos = locData.referencePhotos ?? []
  for (let idx = 0; idx < refPhotos.length; idx++) {
    const photo = refPhotos[idx]
    const photoUrl = (photo.url ?? "").trim()
    if (!photoUrl) continue
    if (!LOCATION_REFERENCE_PHOTO_KINDS.includes(photo.kind as LocationReferencePhotoKind)) continue
    const kind = photo.kind as LocationReferencePhotoKind
    out.push([
      `${locationNode.id}_refphoto_${kind}_${idx}`,
      {
        defaultName: `${locName} (${locationReferencePhotoKindLabel(kind)})`,
        source: "wired-location",
        url: photoUrl,
        locationCanonicalDescription: canonicalDescription,
        locationSlug,
        locationReferencePhotoKind: kind,
      },
    ])
  }
  return out
}

const WIRED_SOURCE_TYPE_MAP: Record<string, ReferenceSource> = {
  "upload-image": "wired-image",
  "generate-image": "wired-image",
  "edit-image": "wired-image",
  "image-to-image": "wired-image",
  "modify-image": "wired-image",
  "upscale-image": "wired-image",
  "remove-background": "wired-image",
  "character": "wired-character",
  "face": "wired-face",
  "object": "wired-object",
  // Animal/Creature is an image-emitting entity (creatureRef → imageRef) with
  // its own `wired-creature` ReferenceSource: it auto-attaches like an object
  // but the shared prompt-builder emits the creature/animal-subject identity
  // directive (anatomy/markings/coloration lock) instead of the prop verb.
  "creature": "wired-creature",
  "location": "wired-location",
};

/**
 * Build `connectedReferences` for Modify Image.
 *
 * Critical distinction vs. the generate-image inline expansion (which keys off
 * `chainRefs[i] → wiredSourceNodes[i]`): i2i/modify consume the FIRST wired
 * upstream URL as the main `imageUrl`, so a naive index-based match would
 * either (a) miss the wired Character entirely when it's the only upstream
 * (chainRefs becomes `[]` after the main-image is filtered out) or (b)
 * misalign Character expansions to non-character chainRefs.
 *
 * Instead, this helper:
 *   1. Iterates ALL incoming-edge wired source nodes once, expanding every
 *      wired Character upstream into canonical + per-variant entries
 *      (powering `@kira:N:variant` mention resolution in `buildImagePrompt`'s
 *      Phase 0). This runs regardless of whether the character's URL became
 *      the main `imageUrl`.
 *   2. Adds non-character wired URLs from `chainRefs` (= upstream URLs MINUS
 *      the main `imageUrl`) as plain `wired-image` entries — these are the
 *      additional references the i2i/modify route surfaces alongside the main
 *      image.
 *   3. Expands `characterDefinitionIds` refs the same way as generate-image.
 *
 * Bug history: before this helper, i2i/modify called `buildImagePrompt`
 * WITHOUT `connectedReferences`, so Phase 0 mention resolution never fired.
 * `@kira:1:smile` tokens stayed literal in the prompt and only the canonical
 * character URL attached (as the main imageUrl).
 */
export function buildConnectedRefsForI2I(
  consumerNodeId: string,
  chainRefs: readonly string[],
  characterDefinitionIds: readonly string[] | undefined,
  legacyRefUrl: string | undefined,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  characterDefinitions: readonly CharacterDef[],
): ConnectedReference[] {
  const refMetaMap = new Map<string, Omit<ConnectedReference, "id">>();

  if (legacyRefUrl) {
    refMetaMap.set("__legacy__", {
      defaultName: "Image 1",
      source: "manual",
      url: legacyRefUrl,
    });
  }

  // Step 1: expand every wired Character upstream once, by-source-node (not
  // by-chainRefs-index). This ensures the character variants get added even
  // when the character's canonical URL is consumed as the main `imageUrl`.
  const incomingEdges = edges.filter((e) => e.target === consumerNodeId);
  // Pair each wired upstream with its edge's sourceHandle so the entity `image`
  // handle (resolveEffectiveSourceType → "upload-image") drops out of identity
  // expansion and is surfaced as a plain wired-image via chainRefs (Step 2).
  const wiredEdgeNodes = incomingEdges
    .map((e) => ({ node: nodes.find((n) => n.id === e.source), sourceHandle: e.sourceHandle }))
    .filter((x): x is { node: WorkflowNode; sourceHandle: string | null | undefined } =>
      Boolean(x.node && x.node.type && x.node.type in WIRED_SOURCE_TYPE_MAP));
  const characterUpstreams = wiredEdgeNodes
    .filter((x) => resolveEffectiveSourceType(x.node.type, x.sourceHandle) === "character")
    .map((x) => x.node);
  const characterUrlsCovered = new Set<string>();
  // The ONE naming the workflow run reads too: each unnamed node is its own "Character N".
  const wiredNames = wiredCharacterNamesOf(consumerNodeId, nodes, edges);
  for (const upstream of characterUpstreams) {
    const named = wiredNames.get(upstream.id);
    const expansion = named ? expandCharacterNodeIntoRefs(upstream, named) : [];
    if (expansion.length === 0) continue; // a typed name with no letter or digit — fall through to step 2
    for (const [id, meta] of expansion) {
      refMetaMap.set(id, meta);
      if (meta.url) characterUrlsCovered.add(meta.url);
    }
  }

  // Step 1.5: same treatment for wired Location upstreams — picks up
  // canonical-description so the directive bullet says
  // "Image N (location — <canonical desc>)" without the user having to type
  // it. Phase 2 #1 of the Location Studio design.
  const locationUpstreams = wiredEdgeNodes
    .filter((x) => resolveEffectiveSourceType(x.node.type, x.sourceHandle) === "location")
    .map((x) => x.node);
  for (const upstream of locationUpstreams) {
    // Phase 2 #2 (slice 2a): expand into canonical + per-variant entries so
    // `resolveLocationMentions` (lands in slice 2b) can match
    // `@oldlibrary:1:weather/rain` tokens against the bucket entries.
    const expansion = expandLocationNodeIntoRefs(upstream);
    for (const [id, meta] of expansion) {
      refMetaMap.set(id, meta);
      if (meta.url) characterUrlsCovered.add(meta.url);
    }
  }

  // Step 2: add non-character upstream URLs (from `chainRefs`, the upstream
  // URLs minus the main `imageUrl`) as plain `wired-image` entries. Also
  // include any chainRefs URLs from unnamed Character upstreams (where
  // expansion returned empty and we want to surface the URL as a generic ref).
  for (let i = 0; i < chainRefs.length; i++) {
    if (characterUrlsCovered.has(chainRefs[i])) continue;
    refMetaMap.set(`wired_${i}`, {
      defaultName: `Wired Image ${i + 1}`,
      source: "wired-image",
      url: chainRefs[i],
    });
  }

  // Step 3: character-definition refs (from the node's `characterDefinitionIds`
  // field). Try to find a matching canvas Character node so we can expand
  // variants the same way step 1 does.
  const charIds = characterDefinitionIds ?? [];
  const charDefs = characterDefinitions.filter((c) => charIds.includes(c.id));
  const charCategorySource: Record<string, ReferenceSource> = {
    face: "wired-face",
    object: "wired-object",
    location: "wired-location",
  };
  for (const c of charDefs) {
    if (c.type !== "reference" || !c.referenceImageUrl) continue;
    const source = charCategorySource[c.category ?? ""] ?? "wired-character";
    const characterSlug = source === "wired-character"
      ? characterMentionSlug(c.name)
      : "";
    const matchingCharNode = source === "wired-character"
      ? nodes.find((n) => {
          if (n.type !== "character") return false;
          const nd = n.data;
          return nd.characterDbId === c.id;
        })
      : undefined;
    if (source === "wired-character" && characterSlug && matchingCharNode) {
      // A library character: the node's own name, else the library's.
      const libraryName = characterOwnName(matchingCharNode.data) || c.name;
      const libraryData = expectNodeOf(matchingCharNode, "character").data;
      const expansion = expandCharacterNodeIntoRefs(
        matchingCharNode,
        { name: libraryName, slug: characterMentionSlug(libraryName) },
        libraryData.defaultAssetUrl || c.referenceImageUrl || libraryData.sourceImageUrl,
      );
      // Re-key under `char_<id>...` so we don't collide with the wired-upstream
      // expansion (step 1) that keyed under `<nodeId>...`.
      for (const [id, meta] of expansion) {
        const newId = id.startsWith(matchingCharNode.id)
          ? `char_${c.id}${id.slice(matchingCharNode.id.length)}`
          : `char_${c.id}_${id}`;
        if (!refMetaMap.has(newId)) refMetaMap.set(newId, meta);
      }
      continue;
    }
    // No matching canvas node — emit single canonical entry. For character
    // sources, still populate `characterSlug` so `@<name>` mentions resolve.
    if (!refMetaMap.has(`char_${c.id}`)) {
      refMetaMap.set(`char_${c.id}`, {
        defaultName: c.name,
        source,
        description: c.description,
        url: c.referenceImageUrl,
        ...(characterSlug ? {
          characterSlug,
          variantSlug: undefined,
          variantDisplayName: "canonical",
        } : {}),
      });
    }
  }

  const out: ConnectedReference[] = [];
  for (const [id, meta] of refMetaMap) {
    out.push({ id, ...meta });
  }
  // Stamp each wired character's Assets/Prompt elements onto its ref so the
  // shared builder weaves them into the character's identity bullet downstream.
  return stampElementInjections(out, consumerNodeId, nodes, edges);
}

// The Modify Image request: its main image, and the prompt and references
// `buildImagePrompt` assembles around it. ONE assembly, read by this run and
// by the canvas count of the images that run sends
// (`modify-image-sent-images.ts`), so the count is the run's own. The workflow
// run assembles the same request on the server (payload-builder.ts).

/** The prompt templates a run expands: the user's own and the workflow's. */
export interface ModifyImageTemplates {
  readonly userPromptTemplates?: Record<string, string>
  readonly flowPromptTemplates?: Record<string, string>
}

/**
 * The main image of a Modify Image run and the images wired in beside it, in
 * the order the run reads them: the node's media order when one is set, else
 * the order its inputs resolve in. A picked result (`mainOverride`) is the
 * main image when the run is given one.
 */
export function modifyImageSourceImages(
  node: WorkflowNode,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  inputs: FrontendResolvedInputs,
  mainOverride?: string,
): { readonly orderedImageUrls: readonly string[]; readonly imageUrl: string | undefined } {
  const modData = expectNodeOf(node, "modify-image").data
  let orderedImageUrls: string[] = inputs.referenceImageUrls ?? []
  if (modData.connectedMediaOrder?.length && orderedImageUrls.length > 1) {
    const imageSourceNodes = edges
      // The Video Reference wire carries a video, never the photo or a reference image.
      .filter((e) => e.target === node.id && e.targetHandle !== "videoReference")
      .map((e) => nodes.find((n) => n.id === e.source))
      .filter(Boolean) as WorkflowNode[]
    const idToUrl = new Map<string, string>()
    for (const src of imageSourceNodes) {
      const url = extractNodeOutput(src)
      if (url) idToUrl.set(src.id, url)
    }
    const reordered = applyMediaOrder(
      imageSourceNodes.map((n) => ({ id: n.id })),
      modData.connectedMediaOrder,
    )
    orderedImageUrls = reordered
      .map((e) => idToUrl.get(e.id))
      .filter((u): u is string => !!u)
  }
  return { orderedImageUrls, imageUrl: mainOverride ?? orderedImageUrls[0] ?? inputs.imageUrl }
}

export interface ModifyImagePromptInput extends ModifyImageTemplates {
  readonly node: WorkflowNode
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
  readonly refMap: ReadonlyMap<string, string>
  /** The main image (`modifyImageSourceImages`); the references never repeat it. */
  readonly imageUrl: string | undefined
  readonly orderedImageUrls: readonly string[]
  readonly characterDefinitions: readonly CharacterDef[]
}

/**
 * The prompt and references a Modify Image run sends around its main image.
 * The user's prompt is optional: a wired Character (its canonical fallback),
 * an @-mention, a cinematography hint or a style node can fill the assembled
 * prompt entirely, so a caller checks the assembled prompt, never the typed one.
 */
export function assembleModifyImagePrompt(input: ModifyImagePromptInput): {
  readonly provider: string
  readonly styleBypass: boolean
  readonly result: ReturnType<typeof buildImagePrompt>
} {
  const { node, nodes, edges, refMap, imageUrl, orderedImageUrls } = input
  const modData = expectNodeOf(node, "modify-image").data
  let rawPrompt: string | undefined = applyPromptAffixes(modData.prompt, readPromptAffixes(modData), refMap)
  const provider = modData.provider || IMAGE_MODEL_ROLE_DEFAULTS.edit

  {
    // Bullet consumer (stamps character elements onto the ref) → exclude here.
    const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, { excludeTypes: STILL_IMAGE_EXCLUDE_TYPES, excludeCharacterElements: true })
    if (cinematographyHints.length > 0) {
      rawPrompt = appendPromptHints(rawPrompt, cinematographyHints)
    }
  }
  {
    const identityClause = collectIdentityLockClause(node.id, nodes, edges)
    if (identityClause) rawPrompt = rawPrompt ? `${rawPrompt} ${identityClause}` : identityClause
  }
  // A mention saved before unnamed characters were numbered reads as the one
  // unnamed character wired here (the workflow run's rule too).
  rawPrompt = aliasRetiredCharacterMentions(rawPrompt, wiredCharacterNamesOf(node.id, nodes, edges))

  // Reference images from connected nodes + character assets. chainRefs = the
  // upstream image URLs MINUS the main `imageUrl` (which the modify-image
  // route consumes as its primary input).
  const chainRefs = orderedImageUrls.filter((url) => url !== imageUrl)
  const charIds = modData.characterDefinitionIds ?? []
  const allCharDefs = input.characterDefinitions
  const charDefs = allCharDefs.filter((c) => charIds.includes(c.id))

  // Build `connectedReferences` so wired-Character upstreams expand into
  // canonical + variant entries (powering @kira:N:variant mention resolution
  // in `buildImagePrompt`'s Phase 0). See `buildConnectedRefsForI2I` for the
  // bug history — same root cause.
  const connectedReferences = buildConnectedRefsForI2I(
    node.id,
    chainRefs,
    charIds,
    modData.referenceImageUrl,
    nodes,
    edges,
    allCharDefs,
  )
  // User-attached extras — append after regular wired/character refs.
  const modExtras = expandExtraRefsToConnectedReferences(
    modData.extraRefs,
    buildExtraRefCharacterContextLookup(node.id, nodes, edges),
  )
  for (const entry of modExtras) connectedReferences.push(entry)

  // Build prompt with style + character descriptions
  const styleBypass = hasConnectedStyleNode(node.id, nodes, edges)
  const result = buildImagePrompt({
    prompt: rawPrompt ?? "",
    provider,
    style: styleBypass ? undefined : modData.style,
    negativePrompt: modData.negativePrompt,
    characterDefs: charDefs as CharacterDef[],
    userTemplates: input.userPromptTemplates,
    flowTemplates: input.flowPromptTemplates,
    connectedReferences,
    ancestorRefs: [],
    referenceOrder: modData.referenceOrder ?? undefined,
    referenceFormat: IMAGE_REFERENCE_FORMAT,
    suppressedCanonicalCharacterIds: modData.suppressedCanonicalCharacterIds ?? undefined,
    suppressedCanonicalLocationIds: modData.suppressedCanonicalLocationIds ?? undefined,
    // A request to /v1/image-to-image: nothing trimmed on a request-limited model.
    runKind: "request",
  })
  return { provider, styleBypass, result }
}

// `expandWiredCharacterRefsForVideo` + `resolveVideoPromptMentions` MOVED to
// `@/lib/video-prompt-assembly` (shared with the final-prompt preview) and
// imported back at the top of this file.

/** Check if a node has any upload-* ancestors via BFS backward through edges. */
function hasUploadAncestor(nodeId: string, nodes: readonly { id: string; type: string }[], edges: readonly { source: string; target: string }[]): boolean {
  // Build parent map once: target → source IDs
  const parents = new Map<string, string[]>();
  for (const edge of edges) {
    const list = parents.get(edge.target) ?? [];
    list.push(edge.source);
    parents.set(edge.target, list);
  }
  const nodeTypeMap = new Map(nodes.map((n) => [n.id, n.type]));

  const visited = new Set<string>();
  const queue = [nodeId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const srcId of parents.get(current) ?? []) {
      const srcType = nodeTypeMap.get(srcId);
      if (srcType && UPLOAD_NODE_TYPES.has(srcType)) return true;
      queue.push(srcId);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Unresolved `{Label}` references (§4.6b) — single-node dispatch refusal
//
// Twin of the DAG engine's guard in
// `backend/src/services/workflow-engine/payload-builder.ts`
// (`knownGraphLabels` / `assertNoUnresolvedRefs` / `finalizeRefTokens`). Keep
// the two in step: `packages/shared`'s `unresolvedRefTokens` is the shared
// classifier, and the backend twin is pinned by
// `payload-builder-unresolved-refs.test.ts` with test names identical to
// `__tests__/unresolved-refs-guard.test.ts`.
// ---------------------------------------------------------------------------

/** Canonical labels of EVERY node on the canvas — the set a `{Label}` token is
 *  allowed to name. A token whose label is here passes; only a label naming no
 *  node at all is a genuine authoring mistake.
 *
 *  GRAPH-DERIVED, deliberately NOT "nodes that produced an output": a
 *  deliberately-EMPTY text-prompt / list / upload node contributes no ref-map
 *  entry, so keying the guard on the ref map would refuse `{Notes}` for a blank
 *  optional input — including a published app's blank input, whose user cannot
 *  edit the prompt to add the `{name || fallback}` escape. Such a token becomes
 *  empty text in `finalizeRefTokens` below — never the literal, never a
 *  refusal. The label expression is character-for-character the one
 *  `buildNodeRefMap` keys the ref map with (`@/lib/node-refs`), so `known` and
 *  `resolvable` can never disagree about what a node is called. */
function knownGraphLabels(nodes: ReadonlyArray<WorkflowNode>): ReadonlySet<string> {
  const known = new Set<string>();
  for (const n of nodes) {
    known.add(canonicalVarName(((n.data as { label?: string } | undefined)?.label as string) || savedNodeType(n) || n.id));
  }
  return known;
}

/** Refuse to dispatch a prompt still carrying an unresolvable `{Label}`.
 *  `resolveNodeRefs` leaves the literal token when the upstream is absent and
 *  there is no `|| fallback`, and those characters then reached the provider
 *  ({Describe Image} on gpt-image-2, {gravity flip} / {rewind} on seedance-2-5
 *  in the 2026-09-01 export) — every one of them naming a node that does not
 *  exist. Toasts in this file's refusal style and throws; `executeNode`'s
 *  wrapper normalizes the throw to a rejected promise.
 *  SCOPE — AUTHOR-TYPED TEXT ONLY. Never run on a value that ARRIVED through a
 *  wired edge or a list fan-out item: that is DATA, and JSON, LaTeX or any
 *  other brace-bearing payload legitimately contains `{...}`. Refusing it would
 *  block a Generate Text -> LLM Chat run with no escape available to anyone (the
 *  `{name || fallback}` hatch needs an author, and nobody typed that text).
 *  The reference/recast grammars (`{image:N}`, `{video:N}`, `{audio:N}`,
 *  `{slot:x}`, `{ref:id}`) are excluded by the shared classifier — they are
 *  substituted further down the pipeline, not by resolveNodeRefs. */
function assertNoUnresolvedRefs(
  text: string | undefined,
  refMap: ReadonlyMap<string, string>,
  nodes: ReadonlyArray<WorkflowNode>,
  nodeLabel: string,
): void {
  if (!text) return;
  const missing = unresolvedRefTokens(text, {
    resolvable: new Set(refMap.keys()),
    known: knownGraphLabels(nodes),
  });
  if (missing.length === 0) return;
  const tokens = missing.map((m) => `{${m}}`).join(", ");
  toast.error(
    nodeRunError(nodeLabel, "nodeRun.unresolvedReferenceConnectTheSource", { tokens }),
  );
  const err = new Error(`Unresolved reference: ${tokens}`) as Error & { code?: string };
  // Same stable, non-retryable code the DAG engine throws, so a report from
  // either engine is one search away.
  err.code = "unresolved_reference";
  throw err;
}

/**
 * Substitute-then-refuse, run at the prompt-composition points.
 *
 * `resolveNodeRefs` leaves `{Label}` LITERAL when the label has no value, and
 * `resolvePrompt`'s `rr` helper skips ref resolution ENTIRELY when the ref map
 * is empty — so a `{Label}` naming a node that exists but produced nothing (and
 * even an explicitly-escaped `{x || y}` on a graph where nothing ran) shipped
 * the raw characters to the provider. Neither refusing it (the app user who
 * left a blank optional input cannot edit the prompt to add an escape) nor
 * sending it is acceptable, so the token resolves to EMPTY TEXT here — exactly
 * as if the author had written `{Label || }`.
 *
 * Order, and why: REFUSE first (a label naming no node at all is the only case
 * left after this pass), then SUBSTITUTE every remaining unresolved token with
 * its `|| fallback` if it has one, else "". That is `resolveNodeRefs`' own
 * absent-value policy minus the literal fall-through, applied HERE rather than
 * in `@nodaro/shared` — the shared resolver has other consumers whose policy is
 * not ours to change.
 *
 * Whitespace is tidied only when a token was actually dropped, so a prompt that
 * needed no substitution is returned byte-identical.
 *
 * Applied to AUTHOR-TYPED fields only — see the scope note on
 * assertNoUnresolvedRefs.
 */
function finalizeRefTokens(
  text: string | undefined,
  refMap: ReadonlyMap<string, string>,
  nodes: ReadonlyArray<WorkflowNode>,
  nodeLabel: string,
): string | undefined {
  if (!text) return text;
  assertNoUnresolvedRefs(text, refMap, nodes, nodeLabel);
  const resolvable = new Set(refMap.keys());
  let dropped = false;
  const out = replaceNodeRefTokens(text, (match, raw) => {
    const { name, fallback } = parseNodeRef(raw);
    // Only genuinely-unresolved NODE refs are touched: `skip` (the reference /
    // recast grammars), `reserved` (applyTemplate's vars) and `wired` (already
    // substituted upstream) all pass through untouched.
    if (classifyRefToken(name, resolvable) !== "missing") return match;
    if (fallback !== null) return fallback;
    dropped = true;
    return "";
  });
  if (!dropped) return out;
  // Best-effort tidy, and only on a DROP: an author-written `{X || }` keeps its
  // own spacing (nothing was dropped). Legibility, not a formatter.
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([,.;:!?)])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** The `node.data` keys `computeNodePrompt` reads as AUTHOR-TYPED prompt text
 *  for this node type — the only text the §4.6b pass may touch.
 *
 *  Derived from `NODE_PROMPT_CANDIDATE_FIELDS`, the SAME registry
 *  `computeNodePrompt` consults, plus the two affix keys it folds in through
 *  `applyPromptAffixes` — so a node type registered there is covered for free
 *  and this cannot drift into checking a field the composer never reads.
 *  `text-to-speech` is the one branch `computeNodePrompt` hard-codes
 *  (`data.text` is a phantom field; only `directText` is real). */
function authoredPromptFields(nodeType: string): readonly string[] {
  const typed = nodeType === "text-to-speech"
    ? ["directText"]
    : NODE_PROMPT_CANDIDATE_FIELDS[nodeType] ?? ["prompt"];
  return [...typed, PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY];
}

/** Shallow copy of `data` with every AUTHOR-TYPED prompt field settled (§4.6b),
 *  ready to hand to `computeNodePrompt`.
 *
 *  Settling BEFORE composition rather than after is the whole point: the
 *  composed string also carries the wired / fan-out value, and those are DATA —
 *  a `{` in them is a brace the upstream node emitted, not a reference anyone
 *  authored. `finalizeRefTokens` only ever rewrites tokens the shared classifier
 *  calls `missing`, so a `{Label}` that DOES resolve is left for
 *  `resolveNodeRefs` to substitute downstream exactly as before.
 *
 *  `authored` is `node.data` as the AUTHOR left it — the snapshot taken BEFORE
 *  `resolveFieldMappings` ran. That resolver rewrites `data.<field>` with an
 *  upstream node's output (a field mapping, a wired `field-<key>` handle, or a
 *  `{}` injection), so a field it touched holds text nobody typed and is DATA
 *  by the same rule as the wired prompt. A field whose value no longer equals
 *  its authored one is therefore skipped, not settled — otherwise JSON a
 *  mapping injected into `data.prompt` refuses with an escape no one can reach.
 *
 *  Returns `data` itself (same reference) when nothing needed settling, so an
 *  untouched node composes byte-identically to before this guard existed. */
function settleAuthoredPromptFields(
  nodeType: string,
  data: Record<string, unknown>,
  authored: Record<string, unknown>,
  refMap: ReadonlyMap<string, string>,
  nodes: ReadonlyArray<WorkflowNode>,
  nodeLabel: string,
): Record<string, unknown> {
  let settled: Record<string, unknown> | undefined;
  for (const field of authoredPromptFields(nodeType)) {
    const raw = data[field];
    if (typeof raw !== "string" || raw.length === 0) continue;
    if (authored[field] !== raw) continue;
    const out = finalizeRefTokens(raw, refMap, nodes, nodeLabel);
    if (out === raw) continue;
    settled ??= { ...data };
    settled[field] = out;
  }
  return settled ?? data;
}

/** One run's own options for the node it executes — never carried on the shared context. */
export interface NodeRunOptions {
  /** A use-case node's Continue: this run continues the run it names. */
  readonly usecaseContinue?: UseCaseContinueParams;
}

/**
 * Run ONE node. Thin wrapper over `executeNodeCore` that normalizes a
 * SYNCHRONOUS throw into a rejected promise: the unresolved-`{Label}` guard
 * above fires from inside a lazily-composed `switch` case, and callers chain
 * off the returned promise (`run-handlers.ts` → `.then().catch()`,
 * `auto-execute.ts` likewise), so a sync throw would escape their `.catch` and
 * strand the node in its optimistic "pending" flip. Returning the inner promise
 * directly keeps the call tick-for-tick identical to before.
 *
 * Every failure of a single run passes here, whoever started it (a Run click,
 * auto-execute, the AI writer, a Sub-Workflow's child), so this is the one
 * place a run says on its node what a deployment's wallet said when it
 * declined (`walletRefusal`, node-wallet-refusal.ts): forgotten as the run
 * starts, told on the failed node as it rejects, on a branch of its own so
 * the promise returned is still the run's. A list batch's iterations leave it
 * to the batch, which tells its node's as it ends (list-execution.ts).
 */
export function executeNode(
  node: WorkflowNode,
  ctx: ExecutionContext,
  overridePrompt?: string,
  overrideMediaUrl?: string,
  listIterationIndex?: number,
  runId?: string,
  authoredOverride?: Record<string, unknown>,
  /** The ROW a list fan-out iteration resolves its inputs on (`FanOutPlan.rows`).
   *  Not the iteration number: with Repeat xN the copies of a row share it. An
   *  ARGUMENT on purpose, never part of `ctx` — ctx flows into everything this
   *  node executes (a Sub-Workflow's children), and the row must stop here. */
  listRowIndex?: number,
  /** This run's own options for the node (a use-case node's Continue). An
   *  ARGUMENT, like the row: never ctx, which flows into everything the node runs. */
  runOptions?: NodeRunOptions,
): Promise<string> {
  const single = listIterationIndex === undefined;
  if (single) forgetNodeWalletRefusal(RUN_NODE_STORE, node.id);
  let run: Promise<string>;
  try {
    run = executeNodeCore(node, ctx, overridePrompt, overrideMediaUrl, listIterationIndex, runId, authoredOverride, listRowIndex, runOptions);
  } catch (err) {
    run = Promise.reject(err);
  }
  if (single) run.catch((err: unknown) => tellNodeWalletRefusal(RUN_NODE_STORE, node.id, err));
  return run;
}

/** The workflow store, as the wallet's refusal reads and writes a run's node (node-wallet-refusal.ts takes it handed in). */
const RUN_NODE_STORE: NodeRunStore = {
  dataOf: (id) => useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as Readonly<Record<string, unknown>> | undefined,
  updateNodeData: (id, patch) => useWorkflowStore.getState().updateNodeData(id, patch),
};

/** The Social Media Post node types: one run branch publishes every one of them. */
const SOCIAL_POST_TYPES = [
  "instagram-post",
  "tiktok-post",
  "youtube-upload",
  "linkedin-post",
  "x-post",
  "facebook-post",
  "telegram-post",
  "publish-social",
] as const;

function executeNodeCore(
  rawNode: WorkflowNode,
  ctx: ExecutionContext,
  overridePrompt?: string,
  overrideMediaUrl?: string,
  listIterationIndex?: number,
  runId?: string,
  authoredOverride?: Record<string, unknown>,
  listRowIndex?: number,
  runOptions?: NodeRunOptions,
): Promise<string> {
  assertCanvasExecutionAllowed([rawNode]);
  const { nodes, edges } = runGraph();
  // Per-wire settings saved for a Teleport Receive (track settings, reference
  // and clip order, …) in the run's terms — the graph is read with the pair
  // bypassed (@nodaro/render-rules teleport-bypass.ts), as on the server.
  let node = carriedNodeSettings(rawNode, edges);
  // The node's type compared as a plain string: a chain of `node.type ===`
  // narrows the node union (every node type) at each test, which made this
  // function one of the frontend typecheck's costliest. Its data is read
  // through casts, never through that narrowing; the type never changes below.
  const runType: string = node.type;
  // The backstop for every direct caller (auto-execute, a list iteration, the
  // AI writer): a node a Preview render gates would consume the preview. The
  // Run entry points refuse it first (confirmRunOrAbort).
  {
    const refusal = previewSingleRunRefusal(node.id, nodes, edges);
    if (refusal) {
      useWorkflowStore.getState().updateNodeData(node.id, { executionStatus: "failed", errorMessage: refusal });
      toast.error(refusal);
      return Promise.reject(new Error(refusal));
    }
  }
  // Inputs are resolved on the iteration's ROW (`listRowIndex`, from the fan-out
  // plan); `listIterationIndex` stays the iteration's identity — the idempotency
  // key below. They differ under Repeat xN and empty cells. Outside a list-
  // driven fan-out there is no row and the iteration number stands.
  const inputs = resolveNodeInputs(node, nodes, edges, listRowIndex ?? listIterationIndex);

  // Per-call idempotency key. ctx.idempotencyKey is set by the click handler
  // (handleRunSingleNode / handleRun*) to one UUID per click intent. For
  // fan-out, each iteration gets a `:iter:N` suffix so the backend treats
  // it as a distinct row (otherwise N iterations would collapse to 1 job
  // via the UNIQUE constraint). Run* wrappers in node-executors.ts accept
  // this as their final parameter and pass it to the api.ts call so the
  // backend can dedupe React StrictMode / network retries of THIS specific
  // call WITHOUT collapsing intentional re-runs or fan-out iterations.
  const idempotencyKey = iterationIdempotencyKey(ctx.idempotencyKey, listIterationIndex);

  // Set forcePrivate flag if this node uses uploaded/private content as input.
  // The flag is module-global; it survives the sync path from here to the API
  // wrapper's synchronous body-build + withWorkflowId consumption. Any branch
  // below that awaits before its API call must re-apply this (see transcribe).
  const forcePrivate = hasUploadAncestor(node.id, nodes, edges);
  setForcePrivate(forcePrivate);
  // Tag the job this run creates with its canvas node id (persisted to
  // jobs.node_id) so its in-flight progress can be restored after a page
  // reload. Module-global + auto-reset, same sync-path mechanism as
  // forcePrivate; await-before-call branches re-apply it (see transcribe).
  setCurrentNodeId(node.id);

  // Build label→output map for resolving {Node Label} references in text fields
  const refMap = buildNodeRefMap(node.id, nodes, edges);
  const nodeLabel = ((node.data as { label?: string } | undefined)?.label as string) || savedNodeType(node) || node.id;
  // Resolve refs in upstream-provided prompt so downstream code sees clean text
  if (inputs.prompt && refMap.size > 0) {
    inputs.prompt = resolveTextRefs(inputs.prompt, refMap) ?? inputs.prompt;
  }
  // Also resolve refs in the override prompt from list fan-out
  if (overridePrompt && refMap.size > 0) {
    overridePrompt = resolveTextRefs(overridePrompt, refMap) ?? overridePrompt;
  }
  // §4.6b DELIBERATELY STOPS HERE for `inputs.prompt` and `overridePrompt`.
  // Both arrived as DATA — the wired output of an upstream node, or one item of
  // a list fan-out — so a `{` in them is a character that node emitted, not a
  // reference anyone typed. Running the refusal over them blocked the everyday
  // "Generate Text emits JSON -> LLM Chat reformats it" canvas flow with an
  // escape (`{name || fallback}`) that no one could reach, because no one
  // authored that text. Whatever `resolveTextRefs` left literal above therefore
  // survives untouched; only the node's OWN typed fields are settled, inside
  // `promptOf` below.

  // `node.data` as the AUTHOR left it, captured BEFORE the field-mapping block
  // below reassigns `node` with resolved data. `promptOf` reads `node.data`
  // lazily (so a mapped value IS composed), but the §4.6b settle pass may only
  // touch fields this snapshot still matches — everything a mapping wrote is
  // upstream DATA. Same reason `userPromptTemplate` is captured pre-mapping on
  // the backend twin.
  //
  // `authoredOverride` lets a caller that already captured the TRUE authored
  // snapshot pass it down instead of re-deriving one from `node.data` — the
  // `generate-video` case below re-types the node and recurses into
  // `executeNode`; without this, the inner call would re-snapshot the ALREADY
  // field-mapped data as "authored," so a mapping-injected literal (e.g. a
  // JSON blob) would wrongly match its own snapshot and get treated as an
  // author-typed `{Label}` reference — refusing on the canvas a run the
  // backend accepts.
  const authoredData = authoredOverride ?? (node.data as Record<string, unknown>);

  // Typed-primary prompt resolution for single-prompt nodes (precedence:
  // override > typed candidate fields > wired). Shared with the backend
  // orchestrator via @nodaro/shared so field-selection + precedence are
  // structurally identical. Each single-prompt case below calls promptOf(type).
  // §4.6b (lazily, at the case that composes): the node's OWN typed prompt
  // fields and its promptPrefix / promptSuffix are settled on a shallow copy of
  // `node.data` BEFORE composition — a `{Label}` naming a node on the canvas
  // becomes empty text (or its `|| fallback`), one naming NO node refuses with a
  // toast before any API call. The wired / fan-out values passed below flow into
  // computeNodePrompt untouched (see the note above the ref-map build).
  const promptOf = (nodeType: string, appendWired?: boolean) =>
    computeNodePrompt(
      nodeType,
      settleAuthoredPromptFields(nodeType, node.data as Record<string, unknown>, authoredData, refMap, nodes, nodeLabel),
      {
        wired: typeof inputs.prompt === "string" ? inputs.prompt : undefined,
        override: overridePrompt,
        refMap,
        appendWired,
      },
    );

  // --- Field mapping resolution + {} injection (centralized) ---
  const mappableFields = NODE_MAPPABLE_FIELDS[node.type ?? ""]
  if (mappableFields?.length) {
    const upstreamText = overridePrompt ?? inputs.prompt
    const resolvedData = resolveFieldMappings(
      node.data as Record<string, unknown>,
      nodes,
      upstreamText,
      mappableFields,
      node.id,
      edges,
    )
    node = { ...node, data: resolvedData } as WorkflowNode
  }

  // The Settings input — the same step as the orchestrator's (node-executor):
  // snap a wired Duration to the model, refuse a wired Provider this node
  // cannot run, before any request is sent.
  if (SETTINGS_INPUT_CONSUMERS[node.type ?? ""]) {
    const settings = applySettingsInput(node.type ?? "", node.id, node.data as Record<string, unknown>, edges, (id) => nodes.find((n) => n.id === id)?.type)
    if (settings.problem) {
      const source = nodes.find((n) => n.id === settings.problem!.sourceId)
      const sourceLabel = ((source?.data as { label?: string } | undefined)?.label) || "Provider"
      toast.error(nodeRunError(nodeLabel, "nodeRun.settingsProviderNotAccepted", { source: sourceLabel, value: settings.problem.value }));
      return Promise.reject(new Error("Settings provider not accepted"));
    }
    node = { ...node, data: settings.data } as WorkflowNode
  }

  // A node unit runs its own exec.ts (frontend/src/nodes/<type>/) with the unit
  // kit, which injects the engine services — never a legacy type below.
  const unitExecutor = UNIT_EXECUTORS[node.type ?? ""];
  if (unitExecutor) {
    return unitExecutor.execute(node, createUnitExecKit({
      node,
      ctx,
      inputs,
      overrideMediaUrl,
      // One item of a run once per upstream item: the batch is executeNodeForList's to write.
      ...(listIterationIndex !== undefined ? { listIteration: true } : {}),
      poll: runProcessingNode,
      pollJson: (id, start, landing, label, c) => pollJobWithNodeUpdate(id, start, [], label, c, undefined, undefined, { jsonLanding: landing }),
      setUserPromptTemplate,
      getNodeData: (id) => useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as Readonly<Record<string, unknown>> | undefined,
      updateNodeData: (id, patch) => useWorkflowStore.getState().updateNodeData(id, patch),
    }));
  }

  if (runType === "generate-script") {
    // The topic and the settings go through the server's own readers, so a
    // wired Text node and a mapped Tone or Scene Count read the same on a
    // single-node run as on a workflow run.
    const scriptData = expectNodeOf(node, "generate-script").data;
    const prompt = computeScriptTopic(scriptData, { override: overridePrompt, wired: inputs.prompt, refMap });
    if (!prompt.trim()) {
      toast.error(nodeRunError(scriptData.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }
    setUserPromptTemplate(undefined);
    return runScriptGeneration(node.id, prompt, ctx, readScriptSettings(scriptData, refMap), {
      provider: scriptData.provider || undefined,
      llmModel: scriptData.llmModel || undefined,
      reasoningEffort: scriptData.reasoningEffort || undefined,
    });
  }

  if (runType === "generate-image") {
    const imgData = expectNodeOf(node, "generate-image").data;
    // A palette or moodboard is resolved by the server when a workflow run
    // starts; this in-browser Run assembles the prompt itself and cannot read
    // them, so it refuses before anything is sent or charged rather than run
    // without them.
    if (namesUserDirectionRef(imgData.direction)) {
      toast.error(nodeRunError(imgData.label, "nodeRun.paletteMoodboardNeedsWorkflowRun"));
      return Promise.reject(new Error("A palette or moodboard needs a workflow run"));
    }
    const providerKey = imgData.provider || IMAGE_MODEL_ROLE_DEFAULTS.general;

    // Build a rich, ordered list of connected references (manual + wired + char)
    // with source-type and default-name metadata. This drives both the
    // referenceImageUrls array sent to the provider and the fidelity blocks
    // injected into the final prompt.
    const refMetaMap = new Map<string, Omit<ConnectedReference, "id">>();

    // Manual uploads (`{ id, url }` entries), else the legacy single
    // referenceImageUrl: one reader with the workflow run and every estimate.
    const manualImgs = manualReferenceImages(imgData);
    for (let i = 0; i < manualImgs.length; i++) {
      const img = manualImgs[i];
      refMetaMap.set(img.id as string, {
        defaultName: `Image ${i + 1}`,
        source: "manual",
        url: img.url as string,
      });
    }
    // Wired upstream images — include char/face/object/location for rich metadata
    const chainRefs =
      inputs.referenceImageUrls ??
      (inputs.imageUrl ? [inputs.imageUrl] : undefined);
    if (chainRefs) {
      const incomingEdges = edges.filter((e) => e.target === node.id);
      const wiredSourceTypeMap: Record<string, ReferenceSource> = {
        "upload-image": "wired-image",
        "generate-image": "wired-image",
        "edit-image": "wired-image",
        "image-to-image": "wired-image",
        "modify-image": "wired-image",
        "upscale-image": "wired-image",
        "remove-background": "wired-image",
        "character": "wired-character",
        "face": "wired-face",
        "object": "wired-object",
        // Creature → wired-creature (creature/animal-subject directive in the
        // shared prompt-builder). See the top-level WIRED_SOURCE_TYPE_MAP note.
        "creature": "wired-creature",
        "location": "wired-location",
      };
      const wiredSources = incomingEdges
        .map((e) => ({ node: nodes.find((n) => n.id === e.source), sourceHandle: e.sourceHandle }))
        .filter((x): x is { node: WorkflowNode; sourceHandle: string | null | undefined } =>
          Boolean(x.node && x.node.type && x.node.type in wiredSourceTypeMap));
      // The ONE naming the workflow run reads too: each unnamed node is its own "Character N".
      const wiredNames = wiredCharacterNamesOf(node.id, nodes, edges);
      for (let i = 0; i < chainRefs.length; i++) {
        const entry = wiredSources[i];
        if (entry) {
          const upstream = entry.node;
          const upstreamData = upstream.data as Record<string, unknown>;
          // Entity `image` handle → "upload-image": skip identity expansion and
          // emit a plain wired-image (the portrait still arrives as chainRefs[i]).
          const effectiveType = resolveEffectiveSourceType(upstream.type, entry.sourceHandle);
          // For wired character upstream nodes we have the full CharacterNodeData
          // — expand into a canonical entry plus one entry per asset variant
          // (expressions / poses / motions / angles / bodyAngles / lighting).
          // This is what powers `@kira` / `@kira-smile` autocomplete + buildImagePrompt
          // mention resolution.
          if (effectiveType === "character") {
            // An effective "character" is only ever a character node's own type (resolveEffectiveSourceType).
            const charData = expectNodeOf(upstream, "character").data;
            const named = wiredNames.get(upstream.id);
            const charName = named?.name ?? "";
            const characterSlug = named?.slug ?? "";
            if (characterSlug) {
              // Propagate the character node's default usage mode into every
              // derived entry — `resolveCharacterMentions` reads this as the
              // fallback when a mention slug omits its own `:mode` override.
              // Also the node-default role + mapped identity-lock (Character
              // Node Role+Lock) — read by the hybrid resolvers.
              const defaultUsageMode = charData.defaultUsageMode;
              const defaultRole = charData.defaultRole;
              const identityLock = characterLockToRefLock(charData.identityLock);
              // The portrait is the node's output (`entityImageUrl`, the
              // workflow run's rule too) — the same image as chainRefs[i].
              const canonicalUrl = entityImageUrl(charData) || chainRefs[i];
              if (canonicalUrl) {
                refMetaMap.set(upstream.id, {
                  defaultName: charName,
                  source: "wired-character",
                  description: charData.description,
                  url: canonicalUrl,
                  characterSlug,
                  variantSlug: undefined,
                  characterCanonicalDescription: charData.canonicalDescription ?? null,
                  variantDescription: null,
                  variantDisplayName: "canonical",
                  defaultUsageMode,
                  defaultRole,
                  identityLock,
                });
              }
              const assetArrays = characterMentionableAssetArrays(charData as unknown as Record<string, unknown>);
              for (const [arrayName, items] of Object.entries(assetArrays)) {
                for (const item of items) {
                  if (!item.url) continue;
                  const variantSlug = characterMentionSlug(item.name);
                  if (!variantSlug) continue;
                  refMetaMap.set(`${upstream.id}_${arrayName}_${variantSlug}`, {
                    defaultName: `${charName} / ${item.name}`,
                    source: "wired-character",
                    description: charData.description,
                    url: item.url,
                    characterSlug,
                    variantSlug,
                    characterCanonicalDescription: charData.canonicalDescription ?? null,
                    variantDescription: null,
                    variantDisplayName: item.name,
                    defaultUsageMode,
                    defaultRole,
                    identityLock,
                  });
                }
              }
              continue;
            }
            // Fall through to generic upstream handling for unnamed characters.
          }
          // Location upstream — enrich with canonical-description so the
          // directive bullet picks it up via the prompt-builder (Phase 2 #1).
          if (effectiveType === "location") {
            const locData = expectNodeOf(upstream, "location").data;
            const locName = locData.locationName || (upstreamData.label as string) || "Location";
            const locationSlug = characterMentionSlug(locName); // reused slugify
            refMetaMap.set(upstream.id, {
              defaultName: locName,
              source: "wired-location",
              description: locData.description ?? undefined,
              url: chainRefs[i],
              locationCanonicalDescription: locData.canonicalDescription ?? null,
              locationSlug: locationSlug || undefined,
            });
            continue;
          }
          // Handle-scoped key so an entity node wired via BOTH its identity
          // handle (keyed by node id above) and its `image` handle (here,
          // demoted to wired-image) yields two refs instead of one clobbering
          // the other (the "@abi:3 instead of reference image A" bug).
          refMetaMap.set(sourceRefKey(upstream.id, entry.sourceHandle, upstream.type), {
            defaultName: (upstreamData.label as string) || (upstreamData.name as string) || upstream.type!,
            source: wiredSourceTypeMap[effectiveType] ?? "wired-image",
            description: upstreamData.description as string | undefined,
            url: chainRefs[i],
          });
        } else {
          refMetaMap.set(`wired_${i}`, {
            defaultName: `Wired Image ${i + 1}`,
            source: "wired-image",
            url: chainRefs[i],
          });
        }
      }
    }
    const extractedRefs = (node.data as Record<string, unknown>)
      .extractedReferenceUrls as string[] | undefined;
    if (extractedRefs) {
      for (let i = 0; i < extractedRefs.length; i++) {
        refMetaMap.set(`extracted_${i}`, {
          defaultName: `Extracted ${i + 1}`,
          source: "manual",
          url: extractedRefs[i],
        });
      }
    }
    // Character reference images (from character-definitions store)
    const charIds = imgData.characterDefinitionIds ?? [];
    const allCharDefs = useWorkflowStore.getState().characterDefinitions;
    const charDefs = allCharDefs.filter((c) => charIds.includes(c.id));
    const charCategorySource: Record<string, ReferenceSource> = {
      face: "wired-face",
      object: "wired-object",
      location: "wired-location",
    };
    for (const c of charDefs) {
      if (c.type !== "reference" || !c.referenceImageUrl) continue;
      const source = charCategorySource[c.category ?? ""] ?? "wired-character";
      const characterSlug = source === "wired-character"
        ? characterMentionSlug(c.name)
        : "";
      // Try to find a canvas character node backing this definition so we can
      // expand into canonical + per-variant `connectedReferences` entries.
      // `CharacterDefinition.id` may match a Character node's `characterDbId`
      // when the definition was created from a DB character.
      const matchingCharNode = source === "wired-character"
        ? nodes.find((n) => {
            if (n.type !== "character") return false;
            const nd = n.data;
            return nd.characterDbId === c.id;
          })
        : undefined;
      if (source === "wired-character" && characterSlug && matchingCharNode) {
        const charData = expectNodeOf(matchingCharNode, "character").data;
        const defaultUsageMode = charData.defaultUsageMode;
        // Same node-default role + lock stamp as the wired-canvas branch —
        // an attached-char definition backed by a canvas node must not diverge.
        const defaultRole = charData.defaultRole;
        const identityLock = characterLockToRefLock(charData.identityLock);
        const canonicalUrl = charData.defaultAssetUrl || c.referenceImageUrl || charData.sourceImageUrl;
        if (canonicalUrl) {
          refMetaMap.set(`char_${c.id}`, {
            defaultName: c.name,
            source,
            description: c.description ?? charData.description,
            url: canonicalUrl,
            characterSlug,
            variantSlug: undefined,
            characterCanonicalDescription: charData.canonicalDescription ?? null,
            variantDescription: null,
            variantDisplayName: "canonical",
            defaultUsageMode,
            defaultRole,
            identityLock,
          });
        }
        const assetArrays = characterMentionableAssetArrays(charData as unknown as Record<string, unknown>);
        for (const [arrayName, items] of Object.entries(assetArrays)) {
          for (const item of items) {
            if (!item.url) continue;
            const variantSlug = characterMentionSlug(item.name);
            if (!variantSlug) continue;
            refMetaMap.set(`char_${c.id}_${arrayName}_${variantSlug}`, {
              defaultName: `${c.name} / ${item.name}`,
              source,
              description: c.description ?? charData.description,
              url: item.url,
              characterSlug,
              variantSlug,
              characterCanonicalDescription: charData.canonicalDescription ?? null,
              variantDescription: null,
              variantDisplayName: item.name,
              defaultUsageMode,
              defaultRole,
              identityLock,
            });
          }
        }
        continue;
      }
      // No matching canvas node — emit single canonical entry. For character
      // sources, still populate `characterSlug` so `@<name>` mentions resolve
      // even without variants.
      refMetaMap.set(`char_${c.id}`, {
        defaultName: c.name,
        source,
        description: c.description,
        url: c.referenceImageUrl,
        ...(characterSlug ? {
          characterSlug,
          variantSlug: undefined,
          variantDisplayName: "canonical",
        } : {}),
      });
    }

    // Apply ordering: use referenceImageOrder if set, otherwise default map order
    const orderIds = imgData.referenceImageOrder ?? [];
    let connectedReferences: ConnectedReference[] = [];
    const seen = new Set<string>();
    for (const id of orderIds) {
      const meta = refMetaMap.get(id);
      if (meta) {
        connectedReferences.push({ id, ...meta });
        seen.add(id);
      }
    }
    for (const [id, meta] of refMetaMap) {
      if (!seen.has(id)) connectedReferences.push({ id, ...meta });
    }
    // User-attached extra references — appended AFTER the regular refs so
    // their position in the merged URL list is predictable for the
    // "Image B is the same subject as Image A" pairing in directive emission.
    // See `buildExtraRefDirectives` in `prompt-builder.ts`.
    const extraRefEntries = expandExtraRefsToConnectedReferences(
      imgData.extraRefs,
      buildExtraRefCharacterContextLookup(node.id, nodes, edges),
    );
    for (const entry of extraRefEntries) connectedReferences.push(entry);
    // Stamp each wired character's Assets/Prompt elements onto its ref so the
    // shared builder weaves them into the character's identity bullet (parity
    // with the preview's `buildImageAssembleInput`).
    connectedReferences = stampElementInjections(connectedReferences, node.id, nodes, edges);
    const orderedUrls = connectedReferences.map((r) => r.url);

    const ancestorRefs = orderedUrls.length === 0
      ? collectAncestorRefs(node.id, nodes, edges)
      : [];

    // Manual field wins when set — the MappableField dropdown's "Manual"
    // label must actually mean manual. `inputs.prompt` is only used as a
    // fallback when the user hasn't typed anything. fieldMappings resolution
    // (upstream dropdown pick) already ran earlier, so if the user selected
    // a source, `imgData.prompt` holds that source's output.
    let prompt: string | undefined = promptOf("generate-image", true);
    // Fold cinematography hints — a Person / Framing / Style node wired to
    // the `cinematography` handle is a perfectly valid prompt source on its
    // own. Requiring a manual prompt in that case would force users to type
    // filler. We defer the final empty-prompt check until AFTER assembly
    // (mention resolution, identity directives, style, etc.) so an empty
    // user prompt with a wired Character / @-mention / style still runs.
    {
      // Bullet consumer: character elements are stamped onto the ref's
      // identity bullet (above), so exclude them here to avoid a tail dup.
      const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, { excludeTypes: STILL_IMAGE_EXCLUDE_TYPES, excludeCharacterElements: true });
      if (cinematographyHints.length > 0) {
        prompt = appendPromptHints(prompt, cinematographyHints);
      }
    }
    {
      const identityClause = collectIdentityLockClause(node.id, nodes, edges);
      if (identityClause) prompt = prompt ? `${prompt} ${identityClause}` : identityClause;
    }
    // A mention saved before unnamed characters were numbered reads as the one
    // unnamed character wired here (the workflow run's rule too).
    prompt = aliasRetiredCharacterMentions(prompt, wiredCharacterNamesOf(node.id, nodes, edges));

    // Character LoRA routing decision — shared helper between frontend
    // (single-node Run → `_internalLora` body hint) and backend
    // (orchestrator → provider/model/extraParams swap). Single source of
    // truth in `@nodaro/shared`.
    //
    // The `_internalLora` body field carries `characterId` (NOT the resolved
    // version/trigger) so a stolen JWT can't spoof another user's LoRA. The
    // route looks up `lora_replicate_version` + `lora_trigger_word` scoped
    // by `req.userId`.
    // A deployment that withholds the trained model is not switched to it: the
    // node's own model runs with the character's pictures (decided 2026-11-12).
    const loraRouting = trainedCharacterModelWithheld() ? null : selectLoraRoutingForMentions(connectedReferences);
    let internalLora: { characterId: string } | undefined;
    if (loraRouting) {
      // The routed character by the slug its refs carry: a wired node this
      // node names so (an unnamed one is "Character N" only here), else a
      // node by its own name (a library character).
      const loraSlug = loraRouting.characterSlug;
      const wiredWithSlug = new Set(
        [...wiredCharacterNamesOf(node.id, nodes, edges)].filter(([, n]) => n.slug === loraSlug).map(([id]) => id),
      );
      const withDbId = (n: WorkflowNode) => isNodeOf(n, "character") && !!n.data.characterDbId;
      const matchingCharNode =
        nodes.find((n) => withDbId(n) && wiredWithSlug.has(n.id)) ??
        nodes.find((n) => withDbId(n) && characterMentionSlug(characterOwnName(n.data)) === loraSlug);
      const characterId = nodeOf(matchingCharNode, "character")?.data.characterDbId;
      if (characterId) internalLora = { characterId };
    }

    // Node-data subject / cinematic direction / structured fields (spec D3,
    // P6): the node
    // carries picker IDS, not baked hint text — the fold happens once, inside
    // `assembleImageInput`. Narrow-read: `node.data` is untrusted persisted
    // JSON. NOT gated by `injectLook` — that switch documents WIRED HANDLES
    // (`collectCinematographyHints`); stored direction is node-local look data,
    // like `imgData.style`, and folds regardless.
    const nodeDirection = readDirectionFields(imgData.direction);
    const nodeSubject = readSubjectFields(imgData.subject);
    const nodeStructured = readStructuredFields(imgData.structured);

    // Shared node-input assembly (WI-1a) — single source of truth with the
    // backend payload-builder + Studio. `prompt` is already graph-composed
    // here (cinematography hints + identity clause folded above), so we pass
    // it as `userPrompt` plus the node's STORED `direction`/`structured` ids
    // (narrow-read; absent on every node authored before the canvas honored
    // them, in which case the composer is a no-op and the result is
    // byte-identical to the previous inline call).
    const result = assembleImageInput({
      userPrompt: prompt ?? "",
      provider: providerKey,
      // The editor's Run of one node is a request to the route: a model with a
      // request image limit of its own keeps every attached image, and the
      // route refuses a count over it, saying how many to remove.
      runKind: "request",
      referenceFormat: IMAGE_REFERENCE_FORMAT,
      ...(nodeDirection !== undefined ? { direction: nodeDirection } : {}),
      ...(nodeSubject !== undefined ? { subject: nodeSubject } : {}),
      ...(nodeStructured !== undefined ? { structured: nodeStructured } : {}),
      style: hasConnectedStyleNode(node.id, nodes, edges) ? undefined : imgData.style,
      // Negative: typed (with {label} resolved) + wired connected-negative are
      // BOTH emitted (composeNegative). The input-resolver already dropped any
      // referenced / Inject-Negative-off source from `inputs.negativePrompt`.
      negativePrompt: composeNegative(resolveTextRefs(imgData.negativePrompt, refMap) ?? imgData.negativePrompt, inputs.negativePrompt) || undefined,
      userTemplates: useWorkflowStore.getState().userPromptTemplates,
      flowTemplates: useWorkflowStore.getState().flowPromptTemplates,
      connectedReferences,
      identityMeta: imgData.identityMeta ?? [],
      ancestorRefs,
      // User-defined reorder + canonical suppression — parity with backend
      // payload-builder so single-node runs and orchestrator runs produce
      // identical URL lists.
      referenceOrder: imgData.referenceOrder ?? undefined,
      suppressedCanonicalCharacterIds: imgData.suppressedCanonicalCharacterIds ?? undefined,
      suppressedCanonicalLocationIds: imgData.suppressedCanonicalLocationIds ?? undefined,
      // LoRA path: strip @-mention tokens, skip Phase-0 ref injection.
      skipCharacterMentions: internalLora !== undefined,
    });

    // Post-assembly empty-prompt check: a Character / @-mention / style / etc.
    // could have filled the assembled prompt even if user typed nothing.
    // Only reject when the FINAL assembled prompt is truly empty. Kept inline
    // (not `throwOnEmpty`) to preserve this branch's toast + Promise.reject
    // control flow and its exact message.
    if (!result.prompt.trim()) {
      toast.error(nodeRunError(imgData.label, "nodeRun.noPromptTypeOneMention"));
      return Promise.reject(new Error("No prompt"));
    }

    // Capture the user-typed template (pre-resolution) so it lands in
    // jobs.input_data.userPrompt for debugging.
    setUserPromptTemplate(imgData.prompt?.trim() || undefined);

    // Inpaint base default — when a mask is painted but no base was pinned
    // (the config-panel painter + Refine button normally pin one), fall back
    // to the node's CURRENT result so a single-node Run inpaints in place.
    // Uses the same current-result accessor the node component reads. No-op
    // when baseImageUrl is already set or there's no mask.
    const effectiveBase =
      imgData.baseImageUrl ??
      (imgData.maskUrl
        ? imgData.generatedResults?.[imgData.activeResultIndex ?? 0]?.url ??
          imgData.generatedImageUrl
        : undefined);
    // The file the run writes (and a GIF's frames and speed, an SVG's level)
    // rides the same options object as the background.
    // A model that names subjects (Kling Image 4.0): which character each
    // reference this Run sends came from, so the route groups a character's
    // views into one named subject, as a workflow run does (`klingImage4Subjects`).
    const referenceCharacters = internalLora ? [] : referenceCharactersForRun(providerKey, connectedReferences, result.referenceImageUrls)
    const inpaint =
      effectiveBase || imgData.maskUrl || imgData.strength != null || imgData.guidanceScale != null || imgData.background ||
      imgData.outputFormat || imgData.gifFrames != null || imgData.gifFrameDurationMs != null || imgData.svgLevel ||
      imgData.imageSetCount != null || referenceCharacters.length > 0
        ? {
            baseImageUrl: effectiveBase,
            maskUrl: imgData.maskUrl,
            strength: imgData.strength,
            guidanceScale: imgData.guidanceScale,
            background: imgData.background,
            outputFormat: imgData.outputFormat,
            gifFrames: imgData.gifFrames,
            gifFrameDurationMs: imgData.gifFrameDurationMs,
            svgLevel: imgData.svgLevel,
            // A set (Kling Image 4.0): one job of several images; the route
            // keeps it only on a model that makes sets.
            imageSetCount: imgData.imageSetCount,
            ...(referenceCharacters.length > 0 && { referenceCharacters }),
          }
        : undefined;
    // A wired video reference (decided 2026-12-23): a run that cannot use it —
    // a model of the run takes none, more than one, a video site's page — is
    // refused here, before anything is sent, with the route's own rule.
    const videoRefusal = videoReferenceRunError(imgData.label, {
      models: imageRunModels(imgData as Record<string, unknown>, internalLora ? FLUX_LORA_CHARACTER_MODEL_ID : providerKey),
      videoUrls: inputs.referenceVideoUrls,
    });
    if (videoRefusal) {
      toast.error(videoRefusal);
      return Promise.reject(new Error("The wired video reference cannot be used"));
    }
    const referenceVideoUrls = inputs.referenceVideoUrls?.length ? inputs.referenceVideoUrls : undefined;
    return runImageGeneration(
      node.id,
      result.prompt,
      ctx,
      // LoRA path: zero refs (trained model + trigger word carry identity).
      internalLora ? [] : result.referenceImageUrls,
      providerKey,
      // Unset = Auto, as the dropdown shows it (`nodeAspectRatio`).
      nodeAspectRatio("generate-image", imgData.aspectRatio),
      imgData.resolution || undefined,
      imgData.quality || undefined,
      result.nativeNegativePrompt,
      imgData.seed,
      imgData.renderingSpeed || undefined,
      imgData.styleType || undefined,
      imgData.expandPrompt,
      // Identity injection — populated by node-input-resolver when an upstream
      // Character node has injectIdentityInPrompts=true + a characterDbId.
      inputs.injectCharacterContext && inputs.attachToCharacterId
        ? { injectCharacterContext: true, attachToCharacterId: inputs.attachToCharacterId }
        : undefined,
      internalLora,
      idempotencyKey,
      referenceVideoUrls ? { ...inpaint, referenceVideoUrls } : inpaint,
    );
  }

  if (runType === "reference-board") {
    const boardData = expectNodeOf(node, "reference-board").data;
    const providerKey = boardData.provider || defaultImageModel("character", boardData.aspectRatio as string | undefined);

    // Collect wired reference image URLs (entity images or uploaded references).
    const chainRefs = inputs.referenceImageUrls ?? (inputs.imageUrl ? [inputs.imageUrl] : undefined);
    const manualImgs = boardData.referenceImageUrls ?? [];
    const manualUrls = manualImgs.map((img) => img.url).filter(Boolean);
    const allRefUrls = [...manualUrls, ...(chainRefs ?? [])];

    // Prompt: manual field wins; fall back to template-seeded value from config panel.
    const prompt = promptOf("generate-image") || boardData.prompt?.trim() || undefined;

    if (!prompt && !boardData.boardTemplate) {
      toast.error(nodeRunError(boardData.label, "nodeRun.noPromptAndNoBoard"));
      return Promise.reject(new Error("No prompt or template"));
    }

    setUserPromptTemplate(boardData.prompt?.trim() || undefined);
    return pollJobWithNodeUpdate(
      node.id,
      () =>
        createReferenceBoard({
          provider: providerKey,
          boardTemplate: boardData.boardTemplate || "character/full-board",
          prompt: prompt || undefined,
          negativePrompt: boardData.negativePrompt || undefined,
          aspectRatio: boardData.aspectRatio || undefined,
          resolution: boardData.resolution || undefined,
          quality: boardData.quality || undefined,
          seed: boardData.seed,
          referenceImageUrls: allRefUrls.length > 0 ? allRefUrls : undefined,
          idempotencyKey,
        }),
      "generatedImageUrl",
      "Reference board generation",
      ctx,
    );
  }

  if (runType === "modify-image") {
    const modData = expectNodeOf(node, "modify-image").data;

    // The main image and the images wired beside it, in the run's order
    // (connectedMediaOrder when set) — the request's shared assembly.
    const { orderedImageUrls, imageUrl } = modifyImageSourceImages(node, nodes, edges, inputs, overrideMediaUrl);
    if (!imageUrl) {
      toast.error(
        nodeRunError(modData.label, "nodeRun.noInputImageFound"),
      );
      return Promise.reject(new Error("No input image"));
    }
    // The prompt (pre/post text, cinematography hints, identity clause) and
    // the references around the main image: ONE assembly, which the canvas
    // reads too to count the images this run sends. The manual user prompt
    // is optional, so the empty-prompt check runs on the assembled prompt.
    const { provider, styleBypass, result } = assembleModifyImagePrompt({
      node,
      nodes,
      edges,
      refMap,
      imageUrl,
      orderedImageUrls,
      characterDefinitions: useWorkflowStore.getState().characterDefinitions as readonly CharacterDef[],
      userPromptTemplates: useWorkflowStore.getState().userPromptTemplates,
      flowPromptTemplates: useWorkflowStore.getState().flowPromptTemplates,
    });

    // Post-assembly empty-prompt check: only reject when the FINAL prompt
    // (after mention resolution, identity directives, style, etc.) is empty.
    if (!result.prompt.trim()) {
      toast.error(
        nodeRunError(modData.label, "nodeRun.noPromptTypeOneMention"),
      );
      return Promise.reject(new Error("Transformation prompt is required"));
    }

    // Resolve mask from handle or painted mask
    let maskUrl: string | undefined;
    const maskEdge = edges.find(
      (e) => e.target === node.id && e.targetHandle === "mask",
    );
    if (maskEdge) {
      const maskNode = nodes.find((n) => n.id === maskEdge.source);
      // Pass the edge's sourceHandle: generate-mask exposes both an "image"
      // (passthrough) and a "mask" handle, and the mask wire leaves the "mask"
      // handle. Without it, extractNodeOutput returns the passthrough source
      // image, so inpaint/edit masked the whole frame.
      if (maskNode) maskUrl = extractNodeOutput(maskNode, maskEdge.sourceHandle ?? undefined);
    }
    if (!maskUrl) maskUrl = modData.maskUrl;

    // A wired video reference (decided 2026-12-23): refused before anything is
    // sent when the run cannot use it — a model that takes none (Nano Banana
    // Edit's own endpoint included), more than one, beside a mask, a video
    // site's page. The route's own rule.
    const videoRefusal = videoReferenceRunError(modData.label, {
      models: imageRunModels(modData as Record<string, unknown>, provider),
      videoUrls: inputs.referenceVideoUrls,
      masked: Boolean(maskUrl),
    });
    if (videoRefusal) {
      toast.error(videoRefusal);
      return Promise.reject(new Error("The wired video reference cannot be used"));
    }

    setUserPromptTemplate(modData.prompt?.trim() || undefined);
    return runModifyImage(
      node.id,
      imageUrl,
      result.prompt,
      ctx,
      provider,
      result.referenceImageUrls?.length ? result.referenceImageUrls : undefined,
      {
        strength: modData.strength,
        // Unset = Auto, as the dropdown shows it (`nodeAspectRatio`).
        aspectRatio: nodeAspectRatio("modify-image", modData.aspectRatio),
        resolution: modData.resolution,
        quality: modData.quality,
        background: modData.background,
        outputFormat: modData.outputFormat,
        gifFrames: modData.gifFrames,
        gifFrameDurationMs: modData.gifFrameDurationMs,
        svgLevel: modData.svgLevel,
        negativePrompt: result.nativeNegativePrompt,
        seed: modData.seed,
        renderingSpeed: modData.renderingSpeed,
        guidanceScale: modData.guidanceScale,
        maskUrl,
        style: styleBypass ? undefined : modData.style,
        ...(inputs.referenceVideoUrls?.length ? { referenceVideoUrls: inputs.referenceVideoUrls } : {}),
      },
    );
  }

  if (runType === "upscale-image") {
    const upData = expectNodeOf(node, "upscale-image").data;
    // A Grok task-chained edit op on a retired Edit Image node loads here (no
    // node of its own takes a prior task id): refused, never sent as an upscale.
    const savedProvider: unknown = upData.provider;
    if (typeof savedProvider === "string" && TASK_CHAINED_EDIT_PROVIDERS.has(savedProvider)) {
      toast.error(nodeRunError(upData.label, "nodeRun.taskChainedEditNotUpscale", { provider: savedProvider }));
      return Promise.reject(new Error(`${savedProvider} is not an upscale`));
    }
    const imageUrl = overrideMediaUrl ?? inputs.imageUrl;
    if (!imageUrl) {
      toast.error(
        nodeRunError(upData.label, "nodeRun.noInputImageFound"),
      );
      return Promise.reject(new Error("No input image"));
    }
    setUserPromptTemplate(undefined);
    return runUpscaleImage(
      node.id,
      imageUrl,
      ctx,
      upData.provider || undefined,
      {
        // Same resolver as the badge, the route and the worker — see the edit
        // lane above.
        upscaleFactor: resolveUpscaleFactor(upData.provider, upData),
        targetResolution: upData.targetResolution,
      },
    );
  }

  if (runType === "remove-background") {
    const rbData = expectNodeOf(node, "remove-background").data;
    const imageUrl = overrideMediaUrl ?? inputs.imageUrl;
    if (!imageUrl) {
      toast.error(
        nodeRunError(rbData.label, "nodeRun.noInputImageFound"),
      );
      return Promise.reject(new Error("No input image"));
    }
    setUserPromptTemplate(undefined);
    return runRemoveBackground(node.id, imageUrl, ctx);
  }

  // `stripVideoImageTokens` is imported from `@/lib/video-prompt-assembly`
  // (shared with the final-prompt preview).

  // Generate Video — unified video node (Task 6.1). Dispatch by re-typing
  // the node and re-entering executeNode: the existing i2v + t2v handlers
  // already cover every parameter shape generate-video exposes (its data
  // type is a structural superset of both, normalized via the load-time
  // migration in `generate-video-handle-migration.ts`). Mode selection
  // mirrors the backend payload-builder — any resolved image input wins
  // (start/end frame + legacy `imageUrl`); otherwise fall to t2v.
  if (runType === "generate-video") {
    const hasImage = Boolean(
      inputs.startFrameUrl || inputs.endFrameUrl || inputs.imageUrl || overrideMediaUrl,
    );
    // A connected source video routes to image-to-video ONLY for the Gemini Omni
    // family (gemini-omni-video + gemini-omni-flash — its V2V mode), matching the
    // backend payload-builder's gemini-scoped override. Other providers keep the
    // start-frame-only i2v/t2v split — including Wan 3, whose reference videos are
    // a t2v-compatible reference array, not a V2V source.
    const rawProvider = (node.data as { provider?: string } | undefined)?.provider;
    const hasGeminiVideoRef =
      isGeminiOmniProvider(rawProvider) &&
      Boolean((inputs.referenceVideoUrls as string[] | undefined)?.length);
    // Shared with the backend orchestrator: a start frame is i2v; refs alone
    // are i2v only for a split-id model whose t2v twin cannot carry them
    // (Grok Imagine 1 — its text endpoint has no image parameter, #861).
    // A keyframes model counts only what is wired into its Image References (a
    // wired asset never becomes one of its frames) — mirrors payload-builder.ts.
    const gvKeyframesModel = !!rawProvider && hasFeature(rawProvider, "keyframes");
    const hasImageRefs = Boolean(((gvKeyframesModel ? inputs.imageReferenceHandleUrls : inputs.referenceImageUrls) as string[] | undefined)?.length);
    const mode: "image-to-video" | "text-to-video" = hasGeminiVideoRef
      ? "image-to-video"
      : resolveVideoModeForInputs(rawProvider, { hasStartFrame: hasImage, hasImageRefs });
    // Split-id video models (Grok Imagine 1, Wan 2.6/2.7) use a different provider
    // id per mode but are one user-facing model in the unified picker. Remap the
    // stored id to the concrete KIE id for the chosen mode so the i2v/t2v handler,
    // backend route, and credit guard all see a valid id. No-op for single-id
    // providers. Shared with the backend orchestrator (payload-builder.ts).
    const resolvedProvider = rawProvider ? resolveVideoProviderForMode(rawProvider, mode) : rawProvider;
    // Re-type to i2v/t2v for dispatch. Both i2v and t2v candidate-field lists
    // include `motionPrompt` (NODE_PROMPT_CANDIDATE_FIELDS), so a generate-video
    // node routed to either mode keeps a prompt stored in `data.motionPrompt`
    // (the inline picker's legacy field) without any origin-type stamp. Mirrors
    // the backend's dedicated `case "generate-video"` in payload-builder.ts.
    const syntheticNode = {
      ...node,
      type: mode as SceneNodeType,
      // `__appendWired` marks this as a generate-video re-type so the i2v/t2v
      // case auto-appends the connected prompt — WITHOUT changing standalone or
      // legacy image-to-video / text-to-video nodes (they carry no marker).
      data: {
        ...node.data,
        ...(resolvedProvider && resolvedProvider !== rawProvider ? { provider: resolvedProvider } : {}),
        __appendWired: true,
      },
    } as WorkflowNode;
    // Pass the OUTER `authoredData` snapshot through — taken before the
    // field-mapping block above ran, so a mapping-injected value in
    // `syntheticNode.data` doesn't re-qualify as "authored" inside the inner
    // call (see the comment on `authoredData`'s declaration).
    // Same node, re-typed: it keeps the row it is running on.
    return executeNode(syntheticNode, ctx, overridePrompt, overrideMediaUrl, listIterationIndex, runId, authoredData, listRowIndex);
  }

  // Generate Video Pro — Seedance-2-family multi-segment stitch (Task 13).
  // Deliberately NOT re-typed through i2v/t2v like generate-video above: the
  // pro node is a much smaller surface (startFrame optional + imageReferences
  // + prompt in, ONE video out — the backend splits/stitches internally when
  // duration exceeds a single segment). Dispatches straight to
  // pollJobWithNodeUpdate, mirroring the reference-board case's minimal shape.
  if (runType === "generate-video-pro") {
    const gvpData = expectNodeOf(node, "generate-video-pro").data;
    // PARTIAL-RESULT extractor: copy the completed job's segment accounting off
    // output_data.pro onto node data so the "Continue from segment" affordance
    // knows a run was STOPPED (or failure-rescued) and from where. A full run
    // sets deliveredSegments === segmentCount and no `stopped`, so it is never
    // flagged; a single-segment run has no `pro` object, so all fields clear.
    const gvpProExtractor = (outputData: Record<string, unknown>): Record<string, unknown> => {
      const pro = (outputData?.pro ?? {}) as {
        stopped?: boolean; stoppedAtSegment?: number; deliveredSegments?: number; plan?: { segments?: unknown[] }
      };
      const segCount = Array.isArray(pro.plan?.segments) ? pro.plan!.segments!.length : undefined;
      // CONTENT-POLICY DISCLOSURE (Task A4 follow-up, 2026-08-03): a TOP-LEVEL
      // sibling of `videoUrl`/`pro` (finalize.ts's collectContentPolicyDisclosure
      // writes it there, NOT nested under `pro`) — read separately. Absent
      // (undefined) when no segment needed a rewrite, so handleJobCompleted's
      // extraFields spread writes no stray `contentPolicyRewrites: undefined`
      // key onto the GeneratedResult or node data. This return value is the
      // ONLY carrier for the live-run path (both fresh and Continue runs share
      // this extractor); the reload/resume readers (reconcile-completed-jobs.ts,
      // run-handlers.ts's applyRestoredJobCompletion, use-workflow-persistence.ts's
      // syncNodeResultsFromDB) each read outputData.contentPolicyRewrites the
      // same way independently, since they never go through this extractor.
      const contentPolicyRewrites = Array.isArray(outputData?.contentPolicyRewrites)
        ? (outputData.contentPolicyRewrites as ContentPolicyRewriteEntry[])
        : undefined;
      return {
        gvpStopped: pro.stopped === true ? true : undefined,
        gvpStoppedAtSegment: typeof pro.stoppedAtSegment === "number" ? pro.stoppedAtSegment : undefined,
        gvpDeliveredSegments: typeof pro.deliveredSegments === "number" ? pro.deliveredSegments : undefined,
        gvpSegmentCount: typeof segCount === "number" ? segCount : undefined,
        contentPolicyRewrites,
        ...runResultIdentity("generate-video-pro", outputData),
      };
    };
    // CONTINUE mode (set by the node's Continue affordance): resume a
    // stopped/failed/completed run from a segment as a NEW job — reuse the whole
    // poll/result-landing path, just swap the create call. The transient intent
    // is cleared FIRST so a later plain Run can't accidentally re-continue.
    const continueFromJobId = typeof gvpData.gvpContinueFromJobId === "string" ? gvpData.gvpContinueFromJobId : undefined;
    if (continueFromJobId) {
      const fromSegment = typeof gvpData.gvpContinueFromSegment === "number" ? gvpData.gvpContinueFromSegment : undefined;
      useWorkflowStore.getState().updateNodeData(node.id, { gvpContinueFromJobId: undefined, gvpContinueFromSegment: undefined });
      return pollJobWithNodeUpdate(
        node.id,
        () => continueGenerateVideoPro(continueFromJobId, fromSegment),
        "generatedVideoUrl",
        "Video continuation",
        ctx,
        gvpProExtractor,
      );
    }
    // FULL generate-video prompt assembly (parity by construction — mirrors
    // the t2v block above AND the backend payload-builder's gvp case): user
    // prompt + look/elements cinematography hints + identity-lock clause,
    // then @mention/assets resolution numbering AFTER the leading image refs
    // (D5) with wired entities attached.
    let prompt: string | undefined = promptOf("generate-video-pro");
    {
      const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, { excludeCharacterElements: true, surface: "video" });
      if (cinematographyHints.length > 0) {
        prompt = appendPromptHints(prompt, cinematographyHints);
      }
    }
    {
      const identityClause = collectIdentityLockClause(node.id, nodes, edges);
      if (identityClause) prompt = prompt ? `${prompt} ${identityClause}` : identityClause;
    }
    const gvpCountRefModality = (modality: ReferenceModality): number =>
      countRefModalityEdges(edges, node.id, modality);
    const gvpMention = resolveVideoPromptMentions(prompt, node.id, nodes, edges, gvpData.extraRefs as never, {
      referenceOrder: gvpData.referenceImageOrder,
      ordinalOffset: gvpCountRefModality("image"),
      includeWiredEntities: true,
      videoRefCount: gvpCountRefModality("video"),
      audioRefCount: gvpCountRefModality("audio"),
    });
    prompt = gvpMention.prompt ?? prompt;
    if (!prompt || !prompt.trim()) {
      toast.error(nodeRunError(gvpData.label, "nodeRun.noPromptTypeOneMention"));
      return Promise.reject(new Error("No prompt"));
    }

    // startFrame is OPTIONAL (Seedance-2 is t2v-capable) — never hard-fail on
    // a missing one. Resolution order mirrors image-to-video's own fallback
    // chain: live-wired edge (via resolveNodeInputs) > library-picked node >
    // generic imageUrl input (parity with the backend's payload-builder OR-chain).
    let startFrameUrl: string | undefined = overrideMediaUrl ?? inputs.startFrameUrl;
    if (!startFrameUrl && gvpData.selectedStartFrameNodeId) {
      const startNode = nodes.find((n) => n.id === gvpData.selectedStartFrameNodeId);
      if (startNode) startFrameUrl = extractNodeOutput(startNode);
    }
    if (!startFrameUrl) startFrameUrl = inputs.imageUrl;

    // Merge upstream image refs with mention/asset-resolved URLs (appended,
    // deduped) — NO mention→frame promotion, deliberately unlike
    // generate-video: the pro engine sends the reference array with EVERY
    // segment so identity persists across the whole stitched video.
    let referenceImageUrls = inputs.referenceImageUrls?.length ? [...inputs.referenceImageUrls] : undefined;
    if (gvpMention.additionalUrls.length > 0) {
      const existing = referenceImageUrls ?? [];
      const merged: string[] = [];
      const seen = new Set<string>();
      for (const u of existing) if (u && !seen.has(u)) { seen.add(u); merged.push(u); }
      for (const u of gvpMention.additionalUrls) if (u && !seen.has(u)) { seen.add(u); merged.push(u); }
      referenceImageUrls = merged;
    }
    // Extend Source (videoReferences, limit 1): the pro run continues from
    // this clip — the engine cuts its 2s tail as @video_1 and anchors segment
    // 1 on its last frame, exactly like later segments continue each other.
    const extendVideoUrl = inputs.referenceVideoUrls?.[0];

    setUserPromptTemplate(gvpData.prompt?.trim() || undefined);
    // One request body for both modes (planOnly must exercise the exact same
    // inputs a real run would — that's the point of plan-only testing).
    const gvpRequest = {
      prompt,
      provider: gvpData.provider || "seedance-2",
      duration: gvpData.duration,
      aspectRatio: gvpData.aspectRatio ?? "adaptive",
      resolution: gvpData.resolution ?? "720p",
      generateAudio: gvpData.generateAudio,
      noBackgroundMusic: gvpData.noBackgroundMusic,
      startFrameUrl,
      referenceImageUrls,
      // Panel-typed + wired negative composed exactly like generate-video.
      negativePrompt: composeNegative(gvpData.negativePrompt, inputs.negativePrompt) || undefined,
      endFrameUrl: inputs.endFrameUrl,
      extendVideoUrl,
      audioUrl: inputs.audioUrl,
      referenceAudioUrls: inputs.referenceAudioUrls?.length ? inputs.referenceAudioUrls : undefined,
      // Fail-safe narrowed like payload-builder — omitted unless meaningful.
      plannerModel: gvpData.plannerModel?.trim() || undefined,
      planOnly: gvpData.planOnly === true ? true : undefined,
      contextTailSec: typeof gvpData.contextTailSec === "number" ? gvpData.contextTailSec : undefined,
      autoCastFromAnalysis: gvpData.autoCastFromAnalysis === true ? true : undefined,
      plannerMode: gvpData.plannerMode && gvpData.plannerMode !== "auto" ? gvpData.plannerMode : undefined,
      rollingRefs: gvpData.rollingRefs === true ? true : undefined,
      wordCut: gvpData.wordCut === true ? true : undefined,
      shotTimestamps: gvpData.shotTimestamps === true ? true : undefined,
      segmentMode: gvpData.segmentMode,
      sourceSegmentDurations: gvpData.sourceSegmentDurations,
      preferredSegmentSec: typeof gvpData.preferredSegmentSec === "number" ? gvpData.preferredSegmentSec : undefined,
      // EXPLICIT scene-aligned durations — passed VERBATIM (no clamping: the
      // route + pricing validate the same array; a bad one must 400 loudly,
      // never silently reshape into a different money outcome).
      segmentDurations:
        Array.isArray(gvpData.segmentDurations) && gvpData.segmentDurations.length > 0
          ? gvpData.segmentDurations
          : undefined,
      // RENDER METHOD — mirrors payload-builder's coercion so the Run button
      // and a workflow run dispatch identically. `extend` sends the previous
      // segment's tail as a reference VIDEO, which only the r2v family accepts;
      // a provider that cannot extend has exactly one method available, so an
      // absent choice resolves to it rather than 400ing at reserve. (This path
      // never sent the field at all before 2026-08-05, which is why keyframes
      // was only reachable through the orchestrator.)
      renderMethod:
        gvpData.renderMethod === "keyframes" || !supportsExtendRender(gvpData.provider)
          ? ("keyframes" as const)
          : undefined,
      // ANCHOR MODE — how much a keyframes run pins its shots to pre-generated
      // stills. Translated through the SAME shared resolver payload-builder
      // uses, so the Run button and a workflow run request the identical mode.
      // "auto"/absent resolves to undefined, keeping older payloads unchanged.
      anchorMode: resolveGvpAnchorWire(gvpData.anchorMode, gvpData.provider),
      audioTail: gvpData.audioTail === true ? true : undefined,
      overlapAnchor: gvpData.overlapAnchor === true ? true : undefined,
      overlapAnchorMode: gvpData.overlapAnchor === true && gvpData.overlapAnchorMode === "last-frame" ? ("last-frame" as const) : undefined,
      smartCutMode: gvpData.smartCutMode === "preroll-keep-prev" || gvpData.smartCutMode === "preroll-keep-next" ? gvpData.smartCutMode : undefined,
      smartCutAudio: gvpData.smartCutAudio === true ? true : undefined,
      // Best-pair search windows — sent for EVERY mode (the engine ignores
      // them under a pre-roll mode), narrowed to the engine's accepted range
      // so a stale/garbage node value can't 400 the whole run.
      smartCutFramesPrev: clampSmartCutWindow(gvpData.smartCutFramesPrev),
      smartCutFramesNext: clampSmartCutWindow(gvpData.smartCutFramesNext),
      idempotencyKey,
    };

    // PLAN-ONLY: the job completes with output_data.plan (no videoUrl), so
    // pollJobWithNodeUpdate's videoUrl completion contract can't apply — poll
    // inline (mirrors the video-analysis block) and store the plan on the node.
    if (gvpRequest.planOnly === true) {
      const { updateNodeData } = useWorkflowStore.getState();
      updateNodeData(node.id, {
        ...RUN_START_RESET,
        generatedPlan: undefined,
        currentJobProgress: undefined,
      });
      return new Promise<string>((resolve, reject) => {
        generateVideoPro(gvpRequest)
          .then(({ jobId }) => {
            guardedToast.info(tx("nodeRun.planningStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
            updateNodeData(node.id, { currentJobId: jobId });

            let pollFailures = 0;
            const poll = ctx.trackInterval(
              setInterval(async () => {
                if (ctx.isWorkflowStale()) {
                  ctx.untrackInterval(poll);
                  reject(new WorkflowStaleError());
                  return;
                }
                try {
                  const job = await getJobStatusLeanForNode(jobId, node.id);
                  pollFailures = 0;
                  if (job.status === "processing" && job.progress != null) {
                    updateProgressIfChanged(node.id, job.progress, updateNodeData);
                  }

                  if (job.status === "completed" || job.status === "failed") {
                    if (shouldAbandonNode(node.id, jobId)) {
                      ctx.untrackInterval(poll);
                      resolve("");
                      return;
                    }
                  }

                  if (job.status === "completed") {
                    ctx.untrackInterval(poll);
                    const plan = (job.output_data as Record<string, unknown> | undefined)?.plan;
                    updateNodeData(node.id, {
                      executionStatus: "completed",
                      generatedPlan: plan as Record<string, unknown> | undefined,
                      currentJobId: undefined,
                      currentJobProgress: undefined,
                    });
                    guardedToast.success(tx("nodeRun.planReadyNoVideoWas"));
                    resolve(plan === undefined ? "" : JSON.stringify(plan, null, 2));
                  } else if (job.status === "failed") {
                    ctx.untrackInterval(poll);
                    const errMsg = job.error_message ?? "Planning failed";
                    updateNodeData(node.id, {
                      executionStatus: "failed",
                      errorMessage: errMsg,
                      errorDetail: job.error_detail ?? undefined,
                      currentJobId: undefined,
                      currentJobProgress: undefined,
                    });
                    guardedToast.error(tx("node.planningFailed"), { description: errMsg });
                    reject(failedJobError(errMsg, job));
                  }
                } catch (err) {
                  pollFailures++;
                  if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                    ctx.untrackInterval(poll);
                    if (shouldAbandonNode(node.id, jobId)) {
                      resolve("");
                      return;
                    }
                    updateNodeData(node.id, {
                      executionStatus: "failed",
                      errorMessage: jobGoneMessage(),
                      currentJobId: undefined,
                      currentJobProgress: undefined,
                      jobConnectionLost: undefined,
                    });
                    guardedToast.error(tx("nodeRun.failedToCheckPlanningStatus"));
                    reject(err);
                  }
                }
              }, 2000),
            );
          })
          .catch((err) => {
            updateNodeData(node.id, {
              executionStatus: "failed",
              currentJobId: undefined,
              currentJobProgress: undefined,
            });
            if (!checkStorageError(err, ctx)) {
              const description = err instanceof Error ? err.message : String(err);
              guardedToast.error(tx("nodeRun.failedToStartPlanning"), {
                description,
                ...walletOfferToastOptions(err, description),
              });
            }
            reject(err);
          });
      });
    }

    // A fresh REAL run invalidates any prior plan-only preview on the node.
    if (gvpData.generatedPlan !== undefined) {
      useWorkflowStore.getState().updateNodeData(node.id, { generatedPlan: undefined });
    }
    return pollJobWithNodeUpdate(
      node.id,
      () => generateVideoPro(gvpRequest),
      "generatedVideoUrl",
      "Video generation",
      ctx,
      gvpProExtractor,
    );
  }

  // Edit Video Pro — Seedance-2-family span-replace sibling of generate-video-pro.
  // Requires a source video (the "video" handle → inputs.videoUrl via the
  // generic resolver default — edit-video-pro isn't in MULTI_VIDEO_INPUT_TYPES
  // or any other special-cased consumer branch in node-input-resolver.ts, so a
  // connected video producer lands in inputs.videoUrl like extend-video /
  // video-retake). Dispatches straight to pollJobWithNodeUpdate, mirroring
  // generate-video-pro's minimal shape — no cinematography-hint / identity-lock
  // collection (trimmed handle set: no pickers cluster, per EditVideoProNodeData).
  if (runType === "edit-video-pro") {
    const evpData = expectNodeOf(node, "edit-video-pro").data;
    const videoUrl = inputs.videoUrl as string | undefined;
    if (!videoUrl) {
      toast.error(nodeRunError(evpData.label, "nodeRun.connectAVideoToEdit"));
      return Promise.reject(new Error("edit-video-pro requires a video input"));
    }

    // appendWired mirrors the backend orchestrator's promptFor("edit-video-pro", true)
    // (payload-builder.ts) so a single-node Run produces the same prompt a DAG
    // run would.
    const prompt = promptOf("edit-video-pro", true);
    if (!prompt) {
      toast.error(nodeRunError(evpData.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }

    const referenceImageUrls = inputs.referenceImageUrls?.length ? inputs.referenceImageUrls : undefined;

    setUserPromptTemplate(evpData.prompt?.trim() || undefined);
    return pollJobWithNodeUpdate(
      node.id,
      () =>
        runEditVideoPro({
          videoUrl,
          spanStart: evpData.spanStart,
          spanEnd: evpData.spanEnd,
          prompt,
          provider: evpData.provider || "seedance-2",
          generateAudio: evpData.generateAudio,
          referenceImageUrls,
        }),
      "generatedVideoUrl",
      "Edit Video",
      ctx,
      undefined,
      undefined,
      { resultFields: (output) => runResultIdentity("edit-video-pro", output) },
    );
  }

  if (runType === "image-to-video") {
    const i2vData = expectNodeOf(node, "image-to-video").data;
    const nodeProvider = i2vData.provider;

    let startFrameUrl: string | undefined = overrideMediaUrl ?? inputs.startFrameUrl;
    if (!startFrameUrl) {
      const startEdge = edges.find(
        (e) => e.target === node.id && e.targetHandle === "startFrame",
      );
      if (startEdge) {
        const startNode = nodes.find((n) => n.id === startEdge.source);
        if (startNode && startNode.type !== "list") {
          startFrameUrl = extractNodeOutput(startNode, startEdge.sourceHandle ?? undefined);
        }
        // List nodes: already resolved via resolveNodeInputs → inputs.startFrameUrl
      }
    }
    if (!startFrameUrl && i2vData.selectedStartFrameNodeId) {
      const startNode = nodes.find(
        (n) => n.id === i2vData.selectedStartFrameNodeId,
      );
      if (startNode) startFrameUrl = extractNodeOutput(startNode);
    }
    if (!startFrameUrl) startFrameUrl = inputs.imageUrl;

    // Resolve reference image URLs early so we can use them in the start-frame check below.
    // Apply user-defined reorder from `connectedRefImageOrder` (drag list in
    // the config panel) before mention-merge so positional Image-N letters
    // in the assembled prompt respect the user's ordering. Mirrors the
    // orchestrator's `applyOrderToReferenceUrls` in `payload-builder.ts`.
    // A keyframes model's in-between frames are exactly what is wired into its
    // Image References, in order (decided 2026-11-11): a wired asset's image
    // never becomes one. Mirrors payload-builder.ts.
    const i2vKeyframesModel = !!nodeProvider && hasFeature(nodeProvider, "keyframes");
    let referenceImageUrls = (i2vKeyframesModel ? inputs.imageReferenceHandleUrls : inputs.referenceImageUrls) as string[] | undefined;
    // A generate-video node re-typed to i2v carries the migrated
    // `referenceImageOrder` (the load migration renames `connectedRefImageOrder`
    // → `referenceImageOrder`), so fall back to it — otherwise single-node Run
    // drops the drag order while the DAG (payload-builder reads
    // `referenceImageOrder`) honors it.
    const i2vRefOrder = i2vData.connectedRefImageOrder
      ?? ((i2vData as Record<string, unknown>).referenceImageOrder as readonly string[] | undefined);
    if (i2vRefOrder?.length) {
      // On a keyframes model the order covers every Image References handle
      // (`imageReferences` on Generate Video), as the workflow run's does.
      const refSourceNodes = edges
        .filter((e) => e.target === node.id && (i2vKeyframesModel ? referenceModalityForHandle(e.targetHandle) === "image" : e.targetHandle === "references"))
        .map((e) => nodes.find((n) => n.id === e.source))
        .filter(Boolean) as WorkflowNode[];
      if (refSourceNodes.length > 0) {
        const idToUrl = new Map<string, string>();
        for (const src of refSourceNodes) {
          const url = extractNodeOutput(src);
          if (url) idToUrl.set(src.id, url);
        }
        const reordered = applyMediaOrder(
          refSourceNodes.map((n) => ({ id: n.id })),
          i2vRefOrder,
        );
        const orderedUrls = reordered
          .map((e) => idToUrl.get(e.id))
          .filter((u): u is string => !!u);
        if (orderedUrls.length > 0) referenceImageUrls = orderedUrls;
      }
    }

    let endFrameUrl: string | undefined = inputs.endFrameUrl;
    if (!endFrameUrl) {
      const endEdge = edges.find(
        (e) => e.target === node.id && e.targetHandle === "endFrame",
      );
      if (endEdge) {
        const endNode = nodes.find((n) => n.id === endEdge.source);
        if (endNode) endFrameUrl = extractNodeOutput(endNode, endEdge.sourceHandle ?? undefined);
      }
    }
    if (!endFrameUrl && i2vData.selectedEndFrameNodeId) {
      const endNode = nodes.find(
        (n) => n.id === i2vData.selectedEndFrameNodeId,
      );
      if (endNode) endFrameUrl = extractNodeOutput(endNode);
    }

    let audioUrl: string | undefined;
    const audioEdge = edges.find(
      (e) => e.target === node.id && e.targetHandle === "audio",
    );
    if (audioEdge) {
      const audioNode = nodes.find((n) => n.id === audioEdge.source);
      if (audioNode) audioUrl = extractNodeOutput(audioNode);
    }
    if (!audioUrl && i2vData.selectedAudioNodeId) {
      const audioNode = nodes.find(
        (n) => n.id === i2vData.selectedAudioNodeId,
      );
      if (audioNode) audioUrl = extractNodeOutput(audioNode);
    }

    if (audioUrl && !audioUrl.startsWith("http")) audioUrl = undefined;

    // Manual wins — see gen-image note above. i2v's candidate-field list
    // (`["prompt","motionPrompt"]`) also covers Kling 3 Studio, which stores
    // the main prompt in data.motionPrompt (not data.prompt), AND a
    // generate-video node re-typed to image-to-video (same field list).
    let prompt: string | undefined = promptOf("image-to-video", (node.data as Record<string, unknown>).__appendWired === true);
    // {image:N} reference tokens — DATA-DRIVEN off the catalog (mirror of the
    // PREVIEW path in video-prompt-assembly.ts:assembleVideoPrompt). A provider
    // whose model declares the `reference-image` capability RESOLVES the tokens
    // into `@image_N` bindings via resolveVideoPromptMentions below, so leave
    // them in; a provider with no reference support keeps the legacy strip.
    const i2vProviderSupportsRefs = !!nodeProvider && hasFeature(nodeProvider, "reference-image");
    if (!i2vProviderSupportsRefs) prompt = stripVideoImageTokens(prompt)
    // Inject motion + cinematography hints into prompt. The node's own Motion
    // setting follows its REAL type: a Generate Video node re-typed here (the
    // `__appendWired` marker) applies it exactly as its text-to-video twin does.
    const i2vOwnMotion = ownMotionHint(
      (node.data as Record<string, unknown>).__appendWired === true ? "generate-video" : "image-to-video",
      node.data as Record<string, unknown>,
    );
    // Bullet consumer (stamps character elements onto the video ref) → exclude here.
    const i2vHints: VideoPromptHint[] = [
      ...(i2vOwnMotion ? [{ text: i2vOwnMotion }] : []),
      ...collectCinematographyHintEntries(node.id, nodes, edges, { excludeCharacterElements: true, surface: "video" }),
    ];
    const i2vIdentityClause = collectIdentityLockClause(node.id, nodes, edges);
    // Node-data cinematic direction / structured fields (P4b) — the video twin
    // of the generate-image branch above: the node carries picker IDS, the fold
    // happens once, below, on the graph-composed body and BEFORE mention
    // resolution frames it with identity directives. Narrow-read (`node.data`
    // is untrusted persisted JSON); with nothing to fold `foldVideoPrompt`
    // returns `prompt` verbatim, `undefined` included. A generate-video node
    // re-typed to i2v lands HERE, which is why the fold sits in this branch
    // rather than in the generate-video re-type above.
    const i2vDirection = readDirectionFields(i2vData.direction);
    const i2vStructured = readStructuredFields(i2vData.structured);
    const i2vSubject = readSubjectFields(i2vData.subject);
    // Resolve @-mentions in the i2v prompt. Mirrors the backend
    // `resolveVideoPromptMentions` in `payload-builder.ts` so single-node
    // frontend runs (clicking "Run" on this node) produce the same
    // `prompt` + `imageUrl` + `referenceImageUrls` as orchestrator-driven runs.
    // i2v has two slots: `startFrameUrl` (primary input frame) and
    // `referenceImageUrls` (additional pool for maxRefImages-aware providers).
    // Existing frames/refs from upstream wins — mentions augment, never
    // overwrite. When no `startFrameUrl` is wired yet, the first resolved
    // mention URL fills that slot so a pure "@kira:1:smile dancing" prompt
    // gets the smile image as input rather than failing with no image.
    // Positional reference counts the core resolves `{image:N}` / `{video:N}` /
    // `{audio:N}` body tokens against (worker-payload order). Count by reference
    // MODALITY via the shared `referenceModalityForHandle` (single source of
    // truth) so the canonical `imageReferences`/`videoReferences`/`audioReferences`
    // handles real generate-video nodes wire count alongside the legacy
    // `references` ids — matching the backend (payload-builder.ts
    // `countRefModalityEdges`) and the preview so the run's numbering matches.
    // Only meaningful for ref-capable providers — else the tokens were already
    // stripped, so pass `undefined` (core falls back to its own count).
    const countRefModality = (modality: ReferenceModality): number =>
      countRefModalityEdges(edges, node.id, modality);
    // Scene3D layout references (a clay render on a reference rail): a scoping
    // caption per clip seat and a scoping line per still seat, through the same
    // doctrine the orchestrator applies (payload-builder.ts case
    // "image-to-video"). Without this, running THIS node sent the clay clip
    // unscoped while the identical workflow run scoped it — greybox in,
    // greybox out.
    const i2vScene3D = collectScene3DLayoutReferences(
      node,
      inputs as { referenceVideoUrls?: readonly string[]; referenceImageUrls?: readonly string[] },
      nodes,
      edges,
      referenceImageUrls,
    );
    const resolveI2vMentions = (body: string | undefined) => resolveVideoPromptMentions(body, node.id, nodes, edges, i2vData.extraRefs, {
      referenceOrder: i2vData.referenceOrder,
      videoCaptions: scene3DLayoutVideoCaptions(i2vScene3D, body),
      suppressedCanonicalCharacterIds: i2vData.suppressedCanonicalCharacterIds,
      // D5: assets number AFTER leading image-refs (ordinalOffset = EDGE count) +
      // wired entities attach — mirrors the orchestrator (payload-builder.ts) + preview.
      // A keyframes model's wired assets add no image (a character keeps its
      // identity text) — mirrors payload-builder.ts.
      ...(i2vProviderSupportsRefs ? { ordinalOffset: countRefModality("image"), includeWiredEntities: !i2vKeyframesModel, assetsTakeNoSeat: i2vKeyframesModel } : {}),
      videoRefCount: i2vProviderSupportsRefs ? countRefModality("video") : undefined,
      audioRefCount: i2vProviderSupportsRefs ? countRefModality("audio") : undefined,
    });
    // generate-video (re-typed, carries `__appendWired`): typed negative (with
    // {label} resolved) + wired connected-negative are BOTH emitted. Standalone
    // image-to-video keeps legacy wired-wins (mirrors BE payload-builder).
    const i2vTypedNeg = (i2vData as Record<string, unknown>).negativePrompt as string | undefined;
    const i2vNegativePrompt =
      (node.data as Record<string, unknown>).__appendWired === true
        ? composeNegative(resolveTextRefs(i2vTypedNeg, refMap) ?? i2vTypedNeg, inputs.negativePrompt) || undefined
        : inputs.negativePrompt ?? i2vTypedNeg;
    // The one video fold the orchestrator runs too, against the model's limit
    // measured on the prompt the mention step hands the route: over it, motion
    // shortens to its bare term before any clause is dropped.
    const i2vCap = videoPromptCeilingFor(nodeProvider || undefined, i2vNegativePrompt);
    prompt = foldVideoPrompt({
      prompt,
      hints: i2vHints,
      ...(i2vIdentityClause ? { identityClause: i2vIdentityClause } : {}),
      ...(i2vDirection !== undefined ? { direction: i2vDirection } : {}),
      ...(i2vStructured !== undefined ? { structured: i2vStructured } : {}),
      ...(i2vSubject !== undefined ? { subject: i2vSubject } : {}),
      // Subject lane: a start frame carries identity (compact name), none → full.
      subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: Boolean(startFrameUrl) }),
      ...(i2vCap !== undefined
        ? { cap: i2vCap, frame: (body: string | undefined) => appendScene3DStillScopingLines(resolveI2vMentions(body).prompt, i2vScene3D) }
        : {}),
    });
    const i2vScene3DCaptions = scene3DLayoutVideoCaptions(i2vScene3D, prompt);
    const i2vMention = resolveI2vMentions(prompt);
    prompt = appendScene3DStillScopingLines(i2vMention.prompt, i2vScene3D);
    let i2vMergedRefs: string[] | undefined = referenceImageUrls?.length ? [...referenceImageUrls] : undefined;
    // The start frame the person wired, read before a mentioned picture may
    // fill an empty start slot below: that picture is not a frame they gave.
    const i2vWiredStartFrame = !!startFrameUrl;
    // A keyframes model's Image References are its in-between FRAMES: a wired
    // asset's image must not join them. A `character-subjects` model (Kling 4.0)
    // has no frame for a character to fill — its image stays a reference seat
    // the provider names. Mirrors payload-builder.ts.
    if (i2vMention.additionalUrls.length > 0 && !i2vKeyframesModel) {
      let remainingMentionUrls = i2vMention.additionalUrls;
      if (!startFrameUrl && !(nodeProvider && hasFeature(nodeProvider, "character-subjects"))) {
        startFrameUrl = remainingMentionUrls[0];
        remainingMentionUrls = remainingMentionUrls.slice(1);
      }
      if (remainingMentionUrls.length > 0) {
        const existing = i2vMergedRefs ?? [];
        const merged: string[] = [];
        const seen = new Set<string>();
        for (const u of existing) {
          if (u && !seen.has(u)) { seen.add(u); merged.push(u); }
        }
        for (const u of remainingMentionUrls) {
          if (u && !seen.has(u)) { seen.add(u); merged.push(u); }
        }
        i2vMergedRefs = merged;
      }
    }

    // VEO reference mode and Seedance 2 reference-only mode don't require a start frame.
    // Run this check AFTER mention resolution — a `@kira:1:smile dancing` prompt with a
    // wired Character but no `startFrameUrl` source must let the resolved mention URL
    // fill the slot (matches backend's i2v handling in payload-builder.ts).
    // A VEO run needs no start frame when the node is set to reference mode or
    // reference images are wired: VEO then runs from them.
    const isVeoRefMode = isVeoProvider(nodeProvider ?? "") && (i2vData.veoMode === "reference" || (i2vMergedRefs?.length ?? 0) > 0)
    // Whether the request DECLARES reference mode is the rule the server's
    // builders take (`videoRunDeclaresReferenceMode`, payload-builder.ts and the
    // route): the node's own reference mode, or references with no wired start
    // frame.
    // A start frame beside references declares nothing, so the server seats
    // the references first and the frame after them, named in the prompt as the
    // opening frame (decided 2026-12-27); declared, the frame would be left out.
    const declaresVeoReferenceMode = isVeoProvider(nodeProvider ?? "") && videoRunDeclaresReferenceMode({
      hasStartFrame: i2vWiredStartFrame,
      referenceImageCount: i2vMergedRefs?.length ?? 0,
      asksForReferenceMode: i2vData.veoMode === "reference",
    })
    // Seedance 2 (unified inputs): the backend resolver picks the mode from
    // whatever is connected; a prompt-only run is a valid t2v fallback, so never
    // hard-fail on a missing start frame.
    const isSeedance2RefOnly = isSeedance2Provider(nodeProvider ?? "") || isMinimaxH3Provider(nodeProvider ?? "")
    // Catalog-driven ref-only exemption — the IMAGE arm of the rule the
    // /v1/generate-video route applies (`hasMultimodalRef`): a provider whose
    // cap says it carries image references may run on them alone (grok-i2v
    // via the #861 mode routing; kling-3-omni / happyhorse-ref2v when reached
    // as i2v) — but a `keyframes` model's in-between frames need the start
    // frame unless its endpoint runs from them alone (Grok Imagine Video 1.5
    // does not). Video/audio-only refs keep the older provider-specific checks.
    const i2vRefsCarried =
      videoProviderRefsReplaceStartFrame(nodeProvider) && (i2vMergedRefs?.length ?? 0) > 0
    // Kling 4.0 Keyframes and Omni Flash 1.2 take an end frame alone
    // (videoProviderTakesLoneEndFrame — not Grok Imagine Video 1.5, which needs
    // its start image), and every Gemini Omni model runs a source video alone
    // as a video edit.
    // MAGI-2 folds a lone end frame into its references on the route
    // (videoProviderFoldsLoneEndFrame), so its Run sends it as the end frame.
    const i2vLoneEndFrame = (videoProviderTakesLoneEndFrame(nodeProvider) || isMagi2Provider(nodeProvider)) && !!endFrameUrl
    const i2vSourceVideoAlone = isGeminiOmniProvider(nodeProvider) && Boolean((inputs.referenceVideoUrls as string[] | undefined)?.length)
    if (!startFrameUrl && !isVeoRefMode && !isSeedance2RefOnly && !i2vRefsCarried && !i2vLoneEndFrame && !i2vSourceVideoAlone) {
      const debugSources = edges.filter((e) => e.target === node.id).map((e) => `${e.sourceHandle ?? "?"}→${e.targetHandle ?? "?"}`).join(", ")
      toast.error(nodeRunError(i2vData.label, "nodeRun.noStartFrameImageFound", { startFrame: inputs.startFrameUrl ?? "none", imageUrl: inputs.imageUrl ?? "none", edges: debugSources || "none" }));
      return Promise.reject(new Error("No start frame image"));
    }

    // A resolution that takes a start frame only (Grok Imagine Video 1.5 at
    // 1080p): refused here, before the server is called, with the sentence the
    // server and the workflow run use — judged on the frames this Run sends
    // (the end frame, a loop included, and the in-between frames after the
    // clip's cap). Checked after the start-frame refusal above.
    const startFrameOnly = startFrameUrl
      ? videoStartFrameOnlyProblem(nodeProvider, {
          resolution: i2vData.resolution,
          durationSec: i2vData.duration,
          hasEndFrame: !!endFrameUrl,
          inBetweenFrameCount: i2vMergedRefs?.length ?? 0,
          nothingCharged: true,
        })
      : undefined;
    if (startFrameOnly && nodeProvider) {
      toast.error(nodeRunText(i2vData.label, startFrameOnlyText(nodeProvider, startFrameOnly, "nodeRun.startFrameOnlyResolution")));
      return Promise.reject(new Error(startFrameOnly.message));
    }
    // HDR at a size that does not render it (Kling 4.0 at 720p): refused here,
    // before the server is called, with the rule the server and the workflow
    // run use.
    const i2vHdrProblem = videoHdrResolutionProblem(nodeProvider, {
      resolution: i2vData.resolution ?? (nodeProvider ? uiResolutionFill(nodeProvider) : undefined),
      dynamicRange: (i2vData as Record<string, unknown>).dynamicRange,
      nothingCharged: true,
    });
    if (i2vHdrProblem && nodeProvider) {
      toast.error(nodeRunText(i2vData.label, hdrResolutionText(nodeProvider, i2vHdrProblem)));
      return Promise.reject(new Error(i2vHdrProblem.message));
    }

    // Read canonical `mode`/`sound` first, fall back to legacy
    // `kling3Mode`/`kling3Sound`. The generate-video widget writes to the
    // legacy field names; the i2v config panel writes to the canonical
    // names. The synthetic re-entry must accept both so a fresh
    // generate-video node + Kling 3.0 doesn't silently drop the user's
    // mode/sound settings.
    const kling3Mode =
      ((i2vData as Record<string, unknown>).mode as string | undefined) ??
      ((i2vData as Record<string, unknown>).kling3Mode as string | undefined);
    const kling3Sound =
      ((i2vData as Record<string, unknown>).sound as boolean | undefined) ??
      ((i2vData as Record<string, unknown>).kling3Sound as boolean | undefined);
    const i2vCfgScale = (i2vData as Record<string, unknown>).cfgScale as
      | number
      | undefined;
    const referenceVideoUrls = inputs.referenceVideoUrls as string[] | undefined
    const referenceAudioUrls = inputs.referenceAudioUrls as string[] | undefined
    // The model and length SENT are the ones the node shows and is quoted at.
    // A node that stores no model shows the platform's default one at its
    // paired length: left out of the request, the server renders and charges
    // the size (and, once a model is named, the length) it takes for itself.
    // The prompt and the refusals above read the STORED model, as the preview does.
    const { provider: i2vProvider, duration: i2vDuration } = videoSelectionSent("image-to-video", { ...i2vData, provider: nodeProvider })
    // Seedance 2 accepts aspect_ratio + resolution in every request. Pickers
    // render a default ("16:9" / "720p") even when `data.aspectRatio` is
    // undefined — which meant submissions from an untouched node dropped
    // both fields silently. Send explicit defaults so the value the user
    // SEES in the picker always matches what KIE receives.
    const isSeedance2I2V = isSeedance2Provider(i2vProvider)
    const isMinimaxH3I2V = isMinimaxH3Provider(i2vProvider)
    const effectiveAspectRatio = i2vData.aspectRatio ?? (isSeedance2I2V || isMinimaxH3I2V ? "adaptive" : undefined)
    // Seedance Draft renders at 480p only (the server coerces too).
    const i2vDraft = i2vData.draft === true && isSeedanceDraftCapable(i2vProvider)
    // The fill the node's price reads (`uiResolutionFill`), never one of its own.
    const effectiveResolution = i2vDraft
      ? SEEDANCE_DRAFT_RESOLUTION
      : i2vData.resolution ?? (isSeedance2I2V ? uiResolutionFill(i2vProvider) : undefined)
    // Seedance 2.5 reference task type: sent only when the model takes the
    // node's value, with the stored ratio and length as they are — the server
    // resolves the declaration and coerces both (payload-builder sends the same).
    const i2vTaskType = listedSeedanceTaskType(i2vProvider, i2vData.referenceTaskType)
    // A model that refuses an over-limit request (Seedance 2.5 Flash) is sent
    // the first references up to its caps, so a node run is never refused for
    // wires a model switch left (decided 2026-11-16); other models' lists go as they are.
    const i2vSent = trimVideoReferencesToLimits(i2vProvider, {
      images: i2vMergedRefs,
      videos: referenceVideoUrls,
      audio: referenceAudioUrls,
      frames: (startFrameUrl ? 1 : 0) + (endFrameUrl ? 1 : 0),
    })
    setUserPromptTemplate(i2vData.prompt?.trim() || undefined);
    return runVideoGeneration(
      node.id,
      startFrameUrl ?? "",
      ctx,
      endFrameUrl,
      audioUrl,
      i2vProvider,
      i2vData.generateAudio,
      i2vDuration,
      prompt,
      kling3Mode,
      kling3Sound,
      effectiveAspectRatio,
      i2vData.multiShot,
      i2vData.shots,
      i2vData.elements,
      i2vNegativePrompt,
      i2vCfgScale,
      effectiveResolution,
      i2vData.grokMode,
      i2vData.videoSize,
      i2vData.seed,
      i2vData.cameraFixed,
      i2vSent.images?.length ? i2vSent.images : undefined,
      declaresVeoReferenceMode ? VIDEO_REFERENCE_GENERATION_TYPE : undefined,
      {
        referenceVideoUrls: i2vSent.videos?.length ? i2vSent.videos : undefined,
        // The rail-caption seat the route reads — the SAME field an API caller
        // fills. Only ships alongside the clips it captions.
        referenceVideoCaptions: i2vSent.videos?.length ? i2vScene3DCaptions?.slice(0, i2vSent.videos.length) : undefined,
        referenceAudioUrls: i2vSent.audio?.length ? i2vSent.audio : undefined,
        webSearch: i2vData.webSearch,
        nsfwChecker: i2vData.nsfwChecker,
        enableTranslation: i2vData.enableTranslation,
        loopTrim: i2vData.loopTrim,
        // Start/end frame handling — same two fields the orchestrator sends
        // (payload-builder), pinned by the dag-parity test.
        frameFit: i2vData.frameFit,
        frameDelivery: i2vData.frameDelivery,
        ...(i2vDraft ? { draft: true } : {}),
        ...(i2vTaskType ? { referenceTaskType: i2vTaskType } : {}),
        // Kling 4.0: wired characters as named subjects (the same shared
        // grouping payload-builder sends) and the keep-original-sound lever.
        // A Character node's own clip makes it a video subject on a model that
        // takes one; the route seats the clip among the reference videos.
        ...(hasFeature(i2vProvider, "character-subjects")
          ? { characterReferences: wiredSubjectReferences(node, nodes, edges, i2vProvider) }
          : {}),
        keepOriginalSound: (i2vData as Record<string, unknown>).keepOriginalSound as boolean | undefined,
        // Kling 4.0 HDR, only on an HDR run (the route drops it on any other model).
        ...(videoRunsHdr(i2vProvider, (i2vData as Record<string, unknown>).dynamicRange) ? { dynamicRange: "hdr" as const } : {}),
        audioSoundtrack: (i2vData as Record<string, unknown>).audioSoundtrack as boolean | undefined,
        // The frame rate as stored, as the orchestrator sends it (payload-builder);
        // the server reads it once through `videoFrameRateFor` (a numeric string
        // included), so a mapped "50" runs as the node's price shows it.
        ...(typeof (i2vData as Record<string, unknown>).fps === "number" || typeof (i2vData as Record<string, unknown>).fps === "string" ? { fps: (i2vData as Record<string, unknown>).fps as number | string } : {}),
        videoTrimStart: i2vData.videoTrimStart,
        videoTrimEnd: i2vData.videoTrimEnd,
        // Identity injection — populated by node-input-resolver when an upstream
        // Character has injectIdentityInPrompts + characterDbId.
        ...(inputs.injectCharacterContext && inputs.attachToCharacterId
          ? { injectCharacterContext: true, attachToCharacterId: inputs.attachToCharacterId }
          : {}),
        // Save result to character — when the node carries a non-empty variant
        // label AND a Character is wired in (resolver carries its id), forward
        // the id + label so the backend appends the finished clip to
        // reference_videos_by_variant. Independent of identity injection.
        ...((i2vData.attachReferenceVideoVariant ?? "").trim().length > 0 && inputs.attachToCharacterId
          ? {
              attachToCharacterId: inputs.attachToCharacterId,
              attachReferenceVideoVariant: (i2vData.attachReferenceVideoVariant as string).trim(),
            }
          : {}),
      },
      idempotencyKey,
    );
  }

  if (runType === "video-to-video") {
    const sourceVideoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!sourceVideoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "video-to-video").data.label, "nodeRun.noSourceVideoFound"),
      );
      return Promise.reject(new Error("No source video"));
    }
    const v2vData = expectNodeOf(node, "video-to-video").data;
    // Manual wins — see gen-image note above. `provider` hoisted from below so
    // the {image:N} strip can gate on its `reference-image` capability (mirror of
    // assembleVideoPrompt / the i2v branch): ref-capable providers keep the
    // tokens for @image_N binding below; the rest strip to the bare label.
    // A node that stores no model runs the default (Seedance 2.5 edit).
    const provider = videoToVideoProviderOf(v2vData.provider);
    const v2vProviderSupportsRefs = !!provider && hasFeature(provider, "reference-image");
    let prompt: string | undefined = promptOf("video-to-video")
    if (!v2vProviderSupportsRefs) prompt = stripVideoImageTokens(prompt)
    const countRefModality = (modality: ReferenceModality): number =>
      countRefModalityEdges(edges, node.id, modality);
    // The two lanes' mention steps, read by the fold's limit below and run on
    // its result: the Seedance edit lane frames the prompt in the edit
    // instruction first, the plain lane resolves it as written.
    const resolveEditMentions = (body: string | undefined) => resolveVideoPromptMentions(
      buildSeedanceVideoEditPrompt(body), node.id, nodes, edges, v2vData.extraRefs,
      {
        referenceOrder: v2vData.referenceOrder,
        suppressedCanonicalCharacterIds: v2vData.suppressedCanonicalCharacterIds,
        imageRefCount: countRefModality("image"),
        videoRefCount: 1,
        audioRefCount: countRefModality("audio"),
      },
    );
    const resolveV2vMentions = (body: string | undefined) => resolveVideoPromptMentions(body, node.id, nodes, edges, v2vData.extraRefs, {
      referenceOrder: v2vData.referenceOrder,
      suppressedCanonicalCharacterIds: v2vData.suppressedCanonicalCharacterIds,
      // D5: assets number AFTER leading image-refs (ordinalOffset = EDGE count) +
      // wired entities attach — mirrors the orchestrator (payload-builder.ts) + preview.
      ...(v2vProviderSupportsRefs ? { ordinalOffset: countRefModality("image"), includeWiredEntities: true } : {}),
      videoRefCount: v2vProviderSupportsRefs ? countRefModality("video") : undefined,
      audioRefCount: v2vProviderSupportsRefs ? countRefModality("audio") : undefined,
    });
    const v2vEdit = isSeedanceVideoEditProvider(provider);
    // Typed `negative` handle wins; config-panel field is the fallback —
    // mirrors backend payload-builder generate-video (commit b75b2127).
    const v2vNegativePrompt = inputs.negativePrompt ?? v2vData.negativePrompt;
    // The one video fold the orchestrator runs too, against the model's limit
    // measured on the prompt the lane's mention step hands the route (the edit
    // lane sends no negative prompt). Bullet consumer (stamps character
    // elements onto the video ref) → exclude them here.
    const v2vCap = videoPromptCeilingFor(provider, v2vEdit ? undefined : v2vNegativePrompt);
    const v2vIdentityClause = collectIdentityLockClause(node.id, nodes, edges);
    prompt = foldVideoPrompt({
      prompt,
      hints: collectCinematographyHintEntries(node.id, nodes, edges, { excludeCharacterElements: true, surface: "video" }),
      ...(v2vIdentityClause ? { identityClause: v2vIdentityClause } : {}),
      ...(v2vCap !== undefined
        ? { cap: v2vCap, frame: (body: string | undefined) => (v2vEdit ? resolveEditMentions(body) : resolveV2vMentions(body)).prompt }
        : {}),
    });
    // Seedance edits a REFERENCE video — there is no v2v endpoint for it — so
    // this node's Seedance lane is a `text-to-video` job in edit shape, riding
    // the one Seedance reference-video lane (clip bounds, unit×(input+output)
    // reservation, measured settlement, edit-mode retry, reconcile recovery).
    // The source clip is reference video 1, which is what `{video:1}` in the
    // edit instruction resolves against. Mirrors the orchestrator
    // (payload-builder.ts, case "video-to-video") byte-for-byte: the prompt is
    // already carrying the cinematography hints + identity clause above, the
    // edit instruction wraps THAT, and only then are mentions resolved.
    if (v2vEdit) {
      // An edit needs an instruction, as the route and the workflow run refuse
      // one without: the bare edit frame would run, and charge for, an edit of nothing.
      if (!prompt?.trim()) {
        toast.error(nodeRunError(v2vData.label, "nodeRun.noPromptFound"));
        return Promise.reject(new Error("No prompt"));
      }
      // Always a string (at minimum the instruction itself) — the `??` below is
      // only the type floor for a resolver that never returns undefined here.
      const editPrompt = buildSeedanceVideoEditPrompt(prompt);
      const editMention = resolveEditMentions(prompt);
      // EVERY image ref, not just slot 0: the t2v lane carries an ARRAY. Wired
      // refs keep their edge order, mention-resolved URLs append, deduped.
      const wiredImages = typeof inputs.referenceImageUrls === "string"
        ? [inputs.referenceImageUrls]
        : Array.isArray(inputs.referenceImageUrls) ? (inputs.referenceImageUrls as string[]) : [];
      const editImageUrls = [...wiredImages, ...editMention.additionalUrls.filter((u) => !wiredImages.includes(u))];
      const editAudioUrls = inputs.referenceAudioUrls as string[] | undefined;
      // Trimmed to the caps of a model that refuses an over-limit request (Seedance 2.5 Flash Edit).
      const editSent = trimVideoReferencesToLimits(provider, { images: editImageUrls, audio: editAudioUrls });
      setUserPromptTemplate((typeof v2vData.prompt === "string" ? v2vData.prompt.trim() : "") || undefined);
      return runTextToVideoGeneration(
        node.id,
        editMention.prompt ?? editPrompt,
        ctx,
        provider,
        {
          ...SEEDANCE_VIDEO_EDIT_SHAPE,
          // The node's ONE resolution field serves every provider; a Seedance
          // draft renders at 480p only (the server coerces too).
          ...(v2vData.draft === true && isSeedanceDraftCapable(provider)
            ? { resolution: SEEDANCE_DRAFT_RESOLUTION, draft: true }
            : { resolution: v2vData.v2vResolution ?? uiResolutionFill(provider) }),
          generateAudio: v2vData.generateAudio,
          seed: v2vData.seed,
          referenceVideoUrls: [sourceVideoUrl],
          referenceImageUrls: editSent.images?.length ? editSent.images : undefined,
          referenceAudioUrls: editSent.audio?.length ? editSent.audio : undefined,
          // Requested as the route and the workflow run request it: the server
          // declares it once it has measured the clip (the model's edit window:
          // Seedance 4–30 s, HappyWan 2–45 s), and it moves nothing priced here
          // (the edit shape is already its own).
          referenceTaskType: SEEDANCE_VIDEO_EDIT_TASK_TYPE,
        },
        idempotencyKey,
      );
    }
    // Resolve @-mentions in the v2v prompt. Mirrors the backend
    // `resolveVideoPromptMentions` in `payload-builder.ts`. v2v has only a
    // single `referenceImageUrl` slot — when an upstream ref image is wired
    // we keep it; otherwise the first resolved mention URL fills it. Extra
    // mention URLs beyond slot 0 are dropped: v2v providers (Wan 2.6 et al)
    // accept exactly one reference image and silently ignore the rest, so
    // there's no payload key to plumb them into. Prompt token replacement
    // still happens so the LLM sees the character names regardless.
    const v2vMention = resolveV2vMentions(prompt);
    prompt = v2vMention.prompt;
    const v2vUpstreamRef = typeof inputs.referenceImageUrls === "string"
      ? inputs.referenceImageUrls
      : Array.isArray(inputs.referenceImageUrls)
        ? inputs.referenceImageUrls[0]
        : undefined;
    const v2vReferenceImageUrl = v2vUpstreamRef ?? v2vMention.additionalUrls[0];
    const v2vManualPrompt = typeof v2vData.prompt === "string" ? v2vData.prompt.trim() : undefined;
    setUserPromptTemplate(v2vManualPrompt || undefined);
    // The length, size and sound sent are the ones the run is priced at: a
    // length stored as a number or that Wan does not list, or a size another
    // model left, goes out as the one that renders instead, as in a workflow
    // run, and is not refused. Only Wan takes a length here.
    const v2vWan = wanRun(provider, "video-to-video", { duration: v2vData.v2vDuration, resolution: v2vData.v2vResolution, audio: v2vData.audio });
    return runVideoToVideoGeneration(
      node.id,
      sourceVideoUrl,
      ctx,
      prompt,
      provider,
      {
        duration: v2vWan ? String(v2vWan.durationSec) : undefined,
        resolution: videoEditRunSize(provider, v2vData),
        audio: v2vWan?.audio ?? v2vData.audio,
        multiShots: v2vData.multiShots,
        aspectRatio: v2vData.aspectRatio,
        seed: v2vData.seed,
        referenceImageUrl: v2vReferenceImageUrl,
        // Wan video edit (wan-videoedit) params
        negativePrompt: v2vNegativePrompt,
        videoEditDuration: v2vData.videoEditDuration == null ? undefined : String(v2vData.videoEditDuration),
        audioSetting: v2vData.audioSetting,
        promptExtend: v2vData.promptExtend,
      },
    );
  }

  if (runType === "switchx") {
    const sourceVideoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!sourceVideoUrl) {
      toast.error(nodeRunError(expectNodeOf(node, "switchx").data.label, "nodeRun.noSourceVideoFound"));
      return Promise.reject(new Error("No source video"));
    }
    const sxData = expectNodeOf(node, "switchx").data;
    const prompt = stripVideoImageTokens(promptOf("switchx"));
    const upstreamRef = typeof inputs.referenceImageUrls === "string"
      ? inputs.referenceImageUrls
      : Array.isArray(inputs.referenceImageUrls)
        ? inputs.referenceImageUrls[0]
        : undefined;
    setUserPromptTemplate((typeof sxData.prompt === "string" ? sxData.prompt.trim() : "") || undefined);
    return runSwitchXGeneration(node.id, sourceVideoUrl, ctx, {
      alphaMode: sxData.alphaMode ?? "auto",
      referenceImageUrl: upstreamRef ?? sxData.referenceImageUrl,
      prompt: prompt || undefined,
      maskUrl: inputs.maskUrl ?? sxData.maskUrl,
      alphaKeyframeIndex: sxData.alphaKeyframeIndex,
      maxResolution: sxData.maxResolution,
      seed: sxData.seed,
    });
  }

  if (runType === "text-to-video") {
    const t2vData = expectNodeOf(node, "text-to-video").data;
    // Manual wins — see gen-image note above. We defer the empty-prompt check
    // until AFTER mention resolution + identity-lock so an empty user prompt
    // with a wired Character / @-mention / style still runs (canonical
    // fallback fills the assembled prompt).
    // t2v's candidate-field list includes `motionPrompt`
    // (NODE_PROMPT_CANDIDATE_FIELDS), so a generate-video node re-typed to
    // text-to-video keeps a prompt stored in data.motionPrompt.
    // {image:N} reference tokens — gate the strip on the provider's
    // `reference-image` capability (mirror of assembleVideoPrompt / the i2v
    // branch). Read `t2vData.provider` RAW — matching the preview's `data.provider`
    // — so the run's prompt is byte-identical to the preview. The seedance-default
    // `t2vProvider` below is only for endpoint/param routing, not the strip gate.
    const t2vProviderForRefs = t2vData.provider;
    const t2vProviderSupportsRefs = !!t2vProviderForRefs && hasFeature(t2vProviderForRefs, "reference-image");
    // A keyframes model seats no asset: its references are its frames.
    const t2vRefsKeyframes = !!t2vProviderForRefs && hasFeature(t2vProviderForRefs, "keyframes");
    let prompt: string | undefined = promptOf("text-to-video", (node.data as Record<string, unknown>).__appendWired === true);
    if (!t2vProviderSupportsRefs) prompt = stripVideoImageTokens(prompt);
    // A Generate Video node re-typed here keeps its own Motion setting — the
    // orchestrator applies it in both modes, and the control shows in both. A
    // legacy text-to-video node has none (`ownMotionHint` answers undefined).
    const t2vOwnMotion = ownMotionHint(
      (node.data as Record<string, unknown>).__appendWired === true ? "generate-video" : "text-to-video",
      node.data as Record<string, unknown>,
    );
    const t2vHints: VideoPromptHint[] = [
      ...(t2vOwnMotion ? [{ text: t2vOwnMotion }] : []),
      // Bullet consumer (stamps character elements onto the video ref) → exclude here.
      ...collectCinematographyHintEntries(node.id, nodes, edges, { excludeCharacterElements: true, surface: "video" }),
    ];
    const t2vIdentityClause = collectIdentityLockClause(node.id, nodes, edges);
    // Node-data subject / cinematic direction / structured fields (P4b, P6) —
    // see the i2v branch. A generate-video node re-typed to t2v lands here.
    const t2vDirection = readDirectionFields(t2vData.direction);
    const t2vStructured = readStructuredFields(t2vData.structured);
    const t2vSubject = readSubjectFields(t2vData.subject);
    // Resolve @-mentions in the t2v prompt. Mirrors the backend
    // `resolveVideoPromptMentions` in `payload-builder.ts`. t2v has no
    // `imageUrl` slot — all resolved URLs become entries in
    // `referenceImageUrls`, merged with whatever upstream already provided.
    const countRefModality = (modality: ReferenceModality): number =>
      countRefModalityEdges(edges, node.id, modality);
    // Scene3D layout references — see the i2v branch above. Mirrors the
    // orchestrator's payload-builder.ts case "text-to-video".
    const t2vScene3D = collectScene3DLayoutReferences(
      node,
      inputs as { referenceVideoUrls?: readonly string[]; referenceImageUrls?: readonly string[] },
      nodes,
      edges,
    );
    const resolveT2vMentions = (body: string | undefined) => resolveVideoPromptMentions(body, node.id, nodes, edges, t2vData.extraRefs, {
      referenceOrder: t2vData.referenceOrder,
      videoCaptions: scene3DLayoutVideoCaptions(t2vScene3D, body),
      suppressedCanonicalCharacterIds: t2vData.suppressedCanonicalCharacterIds,
      // D5: assets number AFTER leading image-refs (ordinalOffset = EDGE count) +
      // wired entities attach — mirrors the orchestrator (payload-builder.ts) + preview.
      ...(t2vProviderSupportsRefs ? { ordinalOffset: countRefModality("image"), includeWiredEntities: !t2vRefsKeyframes, assetsTakeNoSeat: t2vRefsKeyframes } : {}),
      videoRefCount: t2vProviderSupportsRefs ? countRefModality("video") : undefined,
      audioRefCount: t2vProviderSupportsRefs ? countRefModality("audio") : undefined,
    });
    // generate-video (re-typed, carries `__appendWired`): typed negative (with
    // {label} resolved) + wired connected-negative are BOTH emitted (composeNegative).
    // Standalone text-to-video keeps legacy wired-wins (mirrors BE payload-builder).
    const t2vTypedNeg = (t2vData.negativePrompt as string | undefined) || undefined;
    const t2vNegativePrompt =
      (node.data as Record<string, unknown>).__appendWired === true
        ? composeNegative(resolveTextRefs(t2vTypedNeg, refMap) ?? t2vTypedNeg, inputs.negativePrompt) || undefined
        : inputs.negativePrompt ?? t2vTypedNeg;
    // The model and length SENT are the ones the node shows — see the i2v branch.
    const { provider: t2vProvider, duration: t2vDuration } = videoSelectionSent("text-to-video", t2vData);
    // The one video fold the orchestrator runs too — see the i2v branch.
    const t2vCap = videoPromptCeilingFor(t2vProvider, t2vNegativePrompt);
    const resolveT2vFinal = (body: string | undefined) =>
      appendScene3DStillScopingLines(resolveT2vMentions(body).prompt ?? body, t2vScene3D);
    prompt = foldVideoPrompt({
      prompt,
      hints: t2vHints,
      ...(t2vIdentityClause ? { identityClause: t2vIdentityClause } : {}),
      ...(t2vDirection !== undefined ? { direction: t2vDirection } : {}),
      ...(t2vStructured !== undefined ? { structured: t2vStructured } : {}),
      ...(t2vSubject !== undefined ? { subject: t2vSubject } : {}),
      // No start frame on t2v → the subject folds at full verbosity.
      subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: false }),
      ...(t2vCap !== undefined ? { cap: t2vCap, frame: resolveT2vFinal } : {}),
    });
    const t2vScene3DCaptions = scene3DLayoutVideoCaptions(t2vScene3D, prompt);
    const t2vMention = resolveT2vMentions(prompt);
    prompt = appendScene3DStillScopingLines(t2vMention.prompt ?? prompt, t2vScene3D);
    // Post-assembly empty-prompt check: only reject when the FINAL prompt
    // (after mention resolution, identity directives, etc.) is empty. The
    // backend `/v1/text-to-video` route enforces min(1) on the assembled
    // prompt — this frontend check provides a friendlier error message
    // before the request fires.
    if (!prompt || !prompt.trim()) {
      toast.error(nodeRunError(t2vData.label, "nodeRun.noPromptTypeOneMention"));
      return Promise.reject(new Error("No prompt"));
    }
    const t2vRaw = t2vData as Record<string, unknown>;
    const isSeedance2T2V = isSeedance2Provider(t2vProvider)
    // Apply user-defined reorder from `connectedRefImageOrder` (drag list in
    // the config panel) before mention-merge so positional Image-N letters
    // in the assembled prompt respect the user's ordering. Mirrors the
    // orchestrator's t2v branch in `payload-builder.ts`. t2v has no
    // startFrame handle, so the filter accepts any wired image/character/
    // entity upstream (matches `T2V_IMAGE_TYPES` in `video-configs.tsx`).
    // A keyframes model's in-between frames are exactly what is wired into its
    // Image References (decided 2026-11-11) — mirrors payload-builder.ts.
    const t2vKeyframesModel = !!t2vProvider && hasFeature(t2vProvider, "keyframes");
    let upstreamRefImages = (t2vKeyframesModel ? inputs.imageReferenceHandleUrls : inputs.referenceImageUrls) as string[] | undefined
    // Fall back to the migrated `referenceImageOrder` (see the i2v branch) so a
    // re-typed generate-video node keeps its drag order on single-node Run.
    const t2vRefOrder = t2vData.connectedRefImageOrder
      ?? (t2vRaw.referenceImageOrder as readonly string[] | undefined);
    if (t2vRefOrder?.length) {
      const t2vRefAllowedTypes = new Set([
        "generate-image", "upload-image", "character", "object", "creature", "location",
        "edit-image", "image-to-image", "scene",
      ]);
      const refSourceNodes = edges
        .filter((e) => e.target === node.id && (!t2vKeyframesModel || referenceModalityForHandle(e.targetHandle) === "image"))
        .map((e) => nodes.find((n) => n.id === e.source))
        .filter((n): n is WorkflowNode => !!n && t2vRefAllowedTypes.has(n.type as string));
      if (refSourceNodes.length > 0) {
        const idToUrl = new Map<string, string>();
        for (const src of refSourceNodes) {
          const url = extractNodeOutput(src);
          if (url) idToUrl.set(src.id, url);
        }
        // Dedupe sources (a node could appear in multiple edges) before reorder.
        const seenIds = new Set<string>();
        const uniqueSources = refSourceNodes.filter((n) => {
          if (seenIds.has(n.id)) return false;
          seenIds.add(n.id);
          return true;
        });
        const reordered = applyMediaOrder(
          uniqueSources.map((n) => ({ id: n.id })),
          t2vRefOrder,
        );
        const orderedUrls = reordered
          .map((e) => idToUrl.get(e.id))
          .filter((u): u is string => !!u);
        if (orderedUrls.length > 0) upstreamRefImages = orderedUrls;
      }
    }
    // Merge upstream refs with mention-resolved URLs (mention URLs appended,
    // deduped by URL). Backend payload-builder.ts t2v branch does the same.
    let t2vRefImages: string[] | undefined = upstreamRefImages?.length ? [...upstreamRefImages] : undefined;
    // A keyframes model's Image References are its in-between FRAMES: a wired
    // asset's image must not join them (mirrors payload-builder.ts).
    if (t2vMention.additionalUrls.length > 0 && !t2vKeyframesModel) {
      const existing = t2vRefImages ?? [];
      const merged: string[] = [];
      const seen = new Set<string>();
      for (const u of existing) {
        if (u && !seen.has(u)) { seen.add(u); merged.push(u); }
      }
      for (const u of t2vMention.additionalUrls) {
        if (u && !seen.has(u)) { seen.add(u); merged.push(u); }
      }
      t2vRefImages = merged;
    }
    const t2vRefVideos = inputs.referenceVideoUrls as string[] | undefined
    const t2vRefAudios = inputs.referenceAudioUrls as string[] | undefined
    const t2vSent = trimVideoReferencesToLimits(t2vProvider, { images: t2vRefImages, videos: t2vRefVideos, audio: t2vRefAudios })
    // Pickers show "16:9" / "720p" as defaults but don't persist them to
    // data until the user actively picks — so an untouched Seedance 2 node
    // silently submits without aspectRatio/resolution. Fill the defaults
    // explicitly so the request matches what the user sees.
    const effectiveT2vAspect = (t2vData.aspectRatio as string | undefined) ?? (isSeedance2T2V || isMinimaxH3Provider(t2vProvider) ? "adaptive" : undefined)
    const t2vTaskType = listedSeedanceTaskType(t2vProvider, t2vRaw.referenceTaskType)
    // ONE options object for every provider, mirroring the backend
    // orchestrator's t2v payload (payload-builder.ts case "generate-video"),
    // which forwards all of these unconditionally. The /v1/text-to-video route
    // accepts each field for any provider; provider impls ignore what they
    // don't support. Per-provider branching here is what silently dropped
    // `referenceImageUrls` (and `resolution`/`generateAudio`) for
    // gemini-omni-video and every other non-Kling/non-Seedance-2 model.
    const t2vOptions = {
      duration: t2vDuration,
      // Canonical `mode`/`sound` first, legacy `kling3Mode`/`kling3Sound`
      // as fallback. Mirrors the i2v synthetic path above so the unified
      // generate-video widget's legacy field names route correctly when
      // dispatched into the t2v path.
      mode: (t2vRaw.mode as string | undefined) ?? (t2vRaw.kling3Mode as string | undefined),
      sound: (t2vRaw.sound as boolean | undefined) ?? (t2vRaw.kling3Sound as boolean | undefined),
      negativePrompt: t2vNegativePrompt,
      cfgScale: t2vRaw.cfgScale as number | undefined,
      aspectRatio: effectiveT2vAspect,
      multiShot: t2vRaw.multiShot as boolean | undefined,
      shots: t2vRaw.shots as
        | Array<{ prompt: string; duration: number }>
        | undefined,
      elements: t2vRaw.elements as
        | Array<{
            name: string;
            description: string;
            type: "image" | "video";
            urls: string[];
          }>
        | undefined,
      seed: t2vRaw.seed as number | undefined,
      // The frame rate as stored, as the orchestrator sends it; the server reads
      // it through `videoFrameRateFor` (a numeric string included).
      ...(typeof t2vRaw.fps === "number" || typeof t2vRaw.fps === "string" ? { fps: t2vRaw.fps } : {}),
      enableTranslation: t2vData.enableTranslation,
      // Seedance Draft renders at 480p only (the server coerces too).
      ...(t2vRaw.draft === true && isSeedanceDraftCapable(t2vProvider)
        ? { resolution: SEEDANCE_DRAFT_RESOLUTION, draft: true }
        : { resolution: (t2vRaw.resolution as string | undefined) ?? (isSeedance2T2V ? uiResolutionFill(t2vProvider) : undefined) }),
      generateAudio: (t2vRaw.generateAudio as boolean | undefined) ?? (isSeedance2T2V ? true : undefined),
      // Trimmed to the caps of a model that refuses an over-limit request (see the image path above).
      referenceImageUrls: t2vSent.images?.length ? t2vSent.images : undefined,
      referenceVideoUrls: t2vSent.videos?.length ? t2vSent.videos : undefined,
      // The rail-caption seat the route reads — the SAME field an API caller
      // fills. Only ships alongside the clips it captions.
      referenceVideoCaptions: t2vSent.videos?.length ? t2vScene3DCaptions?.slice(0, t2vSent.videos.length) : undefined,
      referenceAudioUrls: t2vSent.audio?.length ? t2vSent.audio : undefined,
      webSearch: (t2vRaw.webSearch as boolean | undefined) ?? (isSeedance2T2V ? false : undefined),
      nsfwChecker: t2vRaw.nsfwChecker as boolean | undefined,
      // Kling 4.0: wired characters as named subjects (the same shared grouping
      // payload-builder sends) and the keep-original-sound lever.
      ...(t2vProvider && hasFeature(t2vProvider, "character-subjects")
        ? { characterReferences: wiredSubjectReferences(node, nodes, edges, t2vProvider) }
        : {}),
      keepOriginalSound: t2vRaw.keepOriginalSound as boolean | undefined,
      // Kling 4.0 HDR, only on an HDR run — see the image path above.
      ...(videoRunsHdr(t2vProvider, t2vRaw.dynamicRange) ? { dynamicRange: "hdr" as const } : {}),
      audioSoundtrack: t2vRaw.audioSoundtrack as boolean | undefined,
      // Seedance 2.5 reference task type — see the image path above.
      ...(t2vTaskType ? { referenceTaskType: t2vTaskType } : {}),
    };
    // HDR at a size that does not render it (Kling 4.0 at 720p): refused before the server is called.
    const t2vHdrProblem = videoHdrResolutionProblem(t2vProvider, {
      resolution: (t2vOptions.resolution as string | undefined) ?? (t2vProvider ? uiResolutionFill(t2vProvider) : undefined),
      dynamicRange: t2vRaw.dynamicRange,
      nothingCharged: true,
    });
    if (t2vHdrProblem && t2vProvider) {
      toast.error(nodeRunText(t2vData.label, hdrResolutionText(t2vProvider, t2vHdrProblem)));
      return Promise.reject(new Error(t2vHdrProblem.message));
    }
    setUserPromptTemplate(t2vData.prompt?.trim() || undefined);
    return runTextToVideoGeneration(
      node.id,
      prompt,
      ctx,
      t2vProvider,
      t2vOptions,
      idempotencyKey,
    );
  }

  if (runType === "text-to-speech") {
    const ttsData = expectNodeOf(node, "text-to-speech").data;
    const text = promptOf("text-to-speech");
    if (!text) {
      toast.error(nodeRunError(ttsData.label, "nodeRun.noTextFound"));
      return Promise.reject(new Error("No text"));
    }
    // A one-off clone of a person's voice (decided 2026-11-13) runs only on a model that clones (the model may
    // come from a field mapping), with both recordings and the person's consent. Otherwise the run is refused
    // before any request — never sent without the consent, never dropped for another voice.
    // The consent must be the runner's own (a template's or a copy's is someone else's: decided 2026-11-13).
    const cloneProblem = ttsCloneRunProblem(ttsData.provider || undefined, ttsData, ctx.userId);
    if (cloneProblem) {
      toast.error(nodeRunError(ttsData.label, CLONE_REFUSAL_KEYS[cloneProblem], { models: cloningModelNames() }));
      return Promise.reject(new Error(CLONE_REFUSAL_ERRORS[cloneProblem]));
    }
    const replica = replicaOf(ttsData.replica);
    // The voice the chosen model can speak — the model may come from a field mapping, apart from the voice:
    // the editor's model-switch rule (decided 2026-11-13, `ttsVoiceForModel`), as the server's workflow run applies it.
    const voice = ttsVoiceForModel(ttsData.provider || undefined, ttsData.voiceId);
    const voiceMoved = Boolean(ttsData.voiceId) && voice !== ttsData.voiceId;
    const ttsOptions = {
      ...(ttsData.stability != null && { stability: ttsData.stability }),
      ...(ttsData.similarityBoost != null && {
        similarityBoost: ttsData.similarityBoost,
      }),
      ...(ttsData.style != null && { style: ttsData.style }),
      ...(ttsData.speed != null && { speed: ttsData.speed }),
      ...(ttsData.languageCode && { languageCode: ttsData.languageCode }),
      // Continuity across clips — `node.data` is already field-mapping-resolved here, so a wired Text node's value is what is sent.
      // Only for a model whose sheet stitches (a node switched away from one keeps a mapping the panel no longer shows), and
      // through the one rule the server's exits apply — trimmed, shortened to the cap — so the route never answers 400.
      ...(ttsSupportsStitching(ttsData.provider) ? normalizeTtsNeighbourText(ttsData) : {}),
      // Style direction (Gemini): only what the model takes, as the server's exits read it.
      ...ttsDirectionFor(ttsData.provider, ttsData),
      // The clone: on a model that clones, both recordings in and the consent given (checked above), which the
      // request says (`consent: true`, the route's attestation of the checkbox's sentence).
      ...(replica ? { replica: { ...replica, consent: true as const } } : {}),
      voiceType: voiceMoved ? "premade" : (ttsData.voiceType as "premade" | "custom" | "library" | undefined) || "premade",
      // The file (decided 2026-11-13): only a format the platform offers; none ⇒ the default MP3.
      ...(ttsOutputFormatOf(ttsData.outputFormat) ? { outputFormat: ttsOutputFormatOf(ttsData.outputFormat) } : {}),
    };
    setUserPromptTemplate(ttsData.directText?.trim() || undefined);
    return runTextToSpeechGeneration(
      node.id,
      text,
      ctx,
      voice || undefined,
      ttsData.provider || undefined,
      Object.keys(ttsOptions).length > 0 ? ttsOptions : undefined,
    );
  }

  if (runType === "generate-music") {
    // Manual wins — see gen-image note above.
    const typedPrompt = promptOf("generate-music");
    const d = expectNodeOf(node, "generate-music").data;
    const refUrl = inputs.audioUrl || d.referenceAudioUrl || undefined;
    // Fold connected Sound nodes (music-genre / music-mood / instrumentation
    // / voice-character / voice-delivery) into the prompt and — for minimax —
    // into the typed genre/mood/instrumental fields.
    //
    // IMPORTANT: collect audioStyle BEFORE the prompt-required check —
    // upstream parameter pickers can supply the prompt entirely (e.g. user
    // wires music-genre + music-mood without typing a prompt). Bailing on
    // empty typedPrompt before considering audioStyle.text reproduces the
    // bug where music nodes refuse to run from parameter-only input.
    const audioStyle = collectAudioStyleHints(node, "generate-music", nodes, edges);
    if (!typedPrompt && !audioStyle.text) {
      toast.error(nodeRunError(d.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }
    const composedPrompt = typedPrompt
      ? truncateForField(audioStyle.text, typedPrompt, 2000)
      : audioStyle.text;
    const finalPrompt = typedPrompt
      ? appendField(typedPrompt, composedPrompt)
      : composedPrompt;
    const finalGenre = (d.genre || audioStyle.fields.genre) ?? "";
    const finalMood  = (d.mood  || audioStyle.fields.mood)  ?? "";
    const finalInstrumental = d.instrumental || audioStyle.fields.instrumental || false;
    // MiniMax Music is reference-CONDITIONED — the provider refuses a run with
    // no reference song / voice / instrumental (E006), so say so here instead
    // of spending a round trip to be told. Same refusal the route and the DAG
    // payload-builder make; this one just arrives instantly.
    // The model the node runs — a saved model that is gone runs the default.
    const musicProvider = resolveMusicProvider(d.provider);
    if (musicProvider === "minimax" && !refUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.miniMaxNeedsAReferenceSong"));
      return Promise.reject(new Error("Reference audio required"));
    }
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        generateMusicApi(
          finalPrompt,
          musicProvider,
          d.duration || undefined,
          finalGenre || undefined,
          finalMood || undefined,
          finalInstrumental,
          d.lyrics || undefined,
          refUrl,
          ctx.userId,
          d.modelVersion || undefined,
        ),
      "generatedAudioUrl",
      "Generate Music",
      ctx,
    );
  }

  if (runType === "text-to-audio") {
    // Manual wins — see gen-image note above.
    const typedPrompt = promptOf("text-to-audio");
    const d = expectNodeOf(node, "text-to-audio").data;
    // A node saved without a provider runs the default engine — resolve it
    // here so its SFX levers (loop / prompt influence) are not silently dropped.
    const t2aProvider = d.provider || DEFAULT_TEXT_TO_AUDIO_PROVIDER;
    const sfxOptions =
      t2aProvider === "elevenlabs-sfx"
        ? { loop: d.loop, promptInfluence: d.promptInfluence }
        : undefined;
    // Fold connected Sound nodes (music-genre / music-mood / instrumentation)
    // into the SFX prompt with a 2000-char budget. Collected BEFORE the
    // prompt-required check so upstream parameter pickers can supply the
    // prompt entirely.
    const audioStyle = collectAudioStyleHints(node, "text-to-audio", nodes, edges);
    if (!typedPrompt && !audioStyle.text) {
      toast.error(nodeRunError(d.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }
    const composedPrompt = typedPrompt
      ? truncateForField(audioStyle.text, typedPrompt, 2000)
      : audioStyle.text;
    const finalPrompt = typedPrompt
      ? appendField(typedPrompt, composedPrompt)
      : composedPrompt;
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        textToAudioApi(
          finalPrompt,
          t2aProvider,
          d.duration || undefined,
          ctx.userId,
          sfxOptions,
        ),
      "generatedAudioUrl",
      "Text to Audio",
      ctx,
    );
  }

  if (runType === "audio-isolation") {
    const audioUrl = inputs.audioUrl;
    if (!audioUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "audio-isolation").data.label, "nodeRun.noAudioInputFound"),
      );
      return Promise.reject(new Error("No audio input"));
    }
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () => audioIsolationApi(audioUrl, ctx.userId),
      "generatedAudioUrl",
      "Voice Extractor",
      ctx,
    );
  }

  if (runType === "audio-separation") {
    const d = expectNodeOf(node, "audio-separation").data;
    // Input resolution mirrors audio-isolation (plain audio URL); multi-stem
    // output is written via the extraOutputFields callback like suno-separate.
    const audioUrl = inputs.audioUrl;
    if (!audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioInputFound"));
      return Promise.reject(new Error("No audio input"));
    }
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        audioSeparationApi({
          audioUrl,
          provider: d.provider,
          mode: d.mode || "vocal_instrumental",
          quality: d.quality || "auto",
          prompt: d.prompt,
          outputFormat: d.outputFormat,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Audio Separation",
      ctx,
      (od) => {
        const extra: Record<string, unknown> = {};
        const stemKeys = ["vocalUrl", "instrumentalUrl", "drumsUrl", "bassUrl", "otherUrl", "guitarUrl", "pianoUrl"] as const;
        for (const key of stemKeys) {
          // Always set (undefined clears a stale stem from a prior mode/run).
          extra[key] = (od as Record<string, unknown>)[key];
        }
        return extra;
      },
    );
  }

  if (runType === "text-to-dialogue") {
    const d = expectNodeOf(node, "text-to-dialogue").data;
    // Seed Audio 1.5: one prompt for the whole scene (a wired Prompt wins), its
    // voices from Audio Refs or one scene image from Scene Image — no script.
    if (d.provider === SEED_AUDIO_DIALOGUE_ID) {
      const scene = applyPromptAffixes(
        (inputs.prompt as string | undefined)?.trim() || (d.scenePrompt ?? "").trim(),
        readPromptAffixes(d),
        refMap,
      );
      if (!scene) {
        toast.error(nodeRunError(d.label, "nodeRun.noDialogueLines"));
        return Promise.reject(new Error("No prompt"));
      }
      setUserPromptTemplate(d.scenePrompt?.trim() || undefined);
      const referenceAudioUrls = inputs.referenceAudioUrls?.length ? inputs.referenceAudioUrls : undefined;
      const referenceImageUrl = inputs.referenceImageUrls?.[0];
      return pollJobWithNodeUpdate(
        node.id,
        () => seedAudioDialogueApi({
          prompt: scene,
          ...(referenceAudioUrls ? { referenceAudioUrls } : {}),
          ...(referenceImageUrl ? { referenceImageUrl } : {}),
          ...(d.seedOutputFormat ? { outputFormat: d.seedOutputFormat } : {}),
        }),
        "generatedAudioUrl",
        "Text to Dialogue",
        ctx,
      );
    }
    let dialogue = d.dialogue?.filter((l) => l.text.trim());

    // Auto-fill from connected generate-script if dialogue is empty
    if ((!dialogue || dialogue.length === 0) && inputs.dialogueLines && inputs.dialogueLines.length > 0) {
      dialogue = inputs.dialogueLines.map((line) => ({
        id: crypto.randomUUID(),
        text: line.text,
        voice: (d.dialogue?.[0]?.voice) || "",
        voiceLabel: line.speaker,
      }));
    }

    if (!dialogue || dialogue.length === 0) {
      toast.error(nodeRunError(d.label, "nodeRun.noDialogueLines"));
      return Promise.reject(new Error("No dialogue lines"));
    }
    // A speaker cloned from a person's own voice (decided 2026-11-13) is refused on a model that does not
    // clone, never dropped — before anything else, since its label is no voice of any other model.
    if (dialogueHoldsReplica(d.speakers) && !dialogueTakesReplica(d.provider)) {
      toast.error(nodeRunError(d.label, CLONE_REFUSAL_KEYS.model, { models: cloningModelNames() }));
      return Promise.reject(new Error(CLONE_REFUSAL_ERRORS.model));
    }
    // A clone the script speaks with needs both recordings and the person's consent (a clone no line uses is not sent).
    const dialogueCloneProblem = dialogueCloneRunProblem(d.provider, d.speakers, dialogue.map((l) => l.voice), ctx.userId);
    if (dialogueCloneProblem) {
      toast.error(nodeRunError(d.label, CLONE_REFUSAL_KEYS[dialogueCloneProblem]));
      return Promise.reject(new Error(CLONE_REFUSAL_ERRORS[dialogueCloneProblem]));
    }
    // The voices the chosen model speaks — the model may come from a field mapping, apart from the
    // voices (`node.data` is mapping-resolved here): the editor's model-switch rule, per line. A cloned
    // speaker's label stays on a model that clones.
    const storedVoices = dialogue.map((l) => l.voice);
    const voices = dialogueVoicesForModel(d.provider || undefined, storedVoices, d.speakers);
    // A model that speaks the ElevenLabs voices needs one on every line: a line with none (a Gemini voice
    // the model does not speak, a node switched back from Gemini) is refused before any request — the route
    // refuses it too, and two such lines must not merge into one default voice.
    if (!getDialogueCapabilities(d.provider).voices && voices.some((v) => !v)) {
      toast.error(nodeRunError(d.label, "nodeRun.chooseVoiceForEveryLine"));
      return Promise.reject(new Error("A dialogue line has no voice"));
    }
    const dialogueTemplate = (d.dialogue ?? [])
      .map((l) => l.text)
      .join("\n")
      .trim();
    setUserPromptTemplate(dialogueTemplate || undefined);
    // The run's timings (`output_data.transcript`, a model that returns them):
    // on the node as the bare active-result field every json consumer reads —
    // ALWAYS written, so a run without timings clears an earlier run's — and on
    // the result as its own `transcript`, so switching results switches
    // timings. (The node fields also ride onto the result in poll-job, so a
    // canvas take carries `generatedJson` beside `transcript`; the server lanes
    // write `transcript` alone — lib/json-run-result.ts. Both engines read
    // `transcript` first, then the bare field.)
    const transcriptOf = (od: Record<string, unknown>) => (od.transcript !== undefined ? { transcript: od.transcript } : {});
    // A style per line, a direction per speaker, filler words: only what the model takes (decided 2026-11-12).
    const lines = dialogue.map((l, i) => {
      const styleDirection = dialogueLineStyleFor(d.provider, l.styleDirection);
      return { text: l.text, voice: voices[i]!, ...(styleDirection !== undefined ? { styleDirection } : {}) };
    });
    const speakers = dialogueSpeakersFor(d.provider, d.speakers, storedVoices, voices, ctx.userId);
    const fillerWords = dialogueFillerWordsFor(d.provider, d.fillerWords, voices);
    // The file asked for, only one the model delivers (none: the default MP3; decided 2026-11-13).
    const outputFormat = dialogueOutputFormatFor(d.provider, d.outputFormat);
    const extras = {
      ...(speakers.length > 0 ? { speakers } : {}),
      ...(fillerWords !== undefined ? { fillerWords } : {}),
      ...(outputFormat !== undefined ? { outputFormat } : {}),
    };
    return pollJobWithNodeUpdate(
      node.id,
      () =>
        textToDialogueApi(
          lines,
          ctx.userId,
          d.stability,
          d.languageCode || undefined,
          d.seed,
          d.applyTextNormalization,
          d.provider,
          d.similarityBoost,
          Object.keys(extras).length > 0 ? extras : undefined,
        ),
      "generatedAudioUrl",
      "Text to Dialogue",
      ctx,
      (od) => ({ generatedJson: od.transcript }),
      undefined,
      { resultFields: transcriptOf },
    );
  }

  if (runType === "voice-changer") {
    const d = expectNodeOf(node, "voice-changer").data;
    // Video wins when both are wired (matches the backend + node UI).
    const videoUrl = inputs.videoUrl;
    const audioUrl = inputs.audioUrl;
    if (!videoUrl && !audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioOrVideoInput"));
      return Promise.reject(new Error("No input"));
    }
    if (!d.voiceId) {
      toast.error(nodeRunError(d.label, "nodeRun.noVoiceSelected"));
      return Promise.reject(new Error("No voice selected"));
    }
    setUserPromptTemplate(undefined);

    // Switching modes (audio↔video) drops stale results of the other media
    // type so the node never shows an audio URL in a video element (or vice
    // versa) and the results browser stays single-typed.
    const targetIsVideo = Boolean(videoUrl);
    const curIsVideo = Boolean(d.generatedVideoUrl);
    if (targetIsVideo !== curIsVideo) {
      useWorkflowStore.getState().updateNodeData(node.id, {
        generatedResults: [],
        activeResultIndex: 0,
        generatedVideoUrl: undefined,
        generatedAudioUrl: undefined,
      });
    }

    if (videoUrl) {
      return runProcessingNode(
        node.id,
        () =>
          voiceChangerApi(
            undefined,
            d.voiceId!,
            ctx.userId,
            d.stability,
            d.similarityBoost,
            d.style,
            d.removeBackgroundNoise,
            videoUrl,
            d.model,
          ),
        // Media-typed completion: the backend decides audio-vs-video from the
        // media's ACTUAL streams, so a video-wired run can legitimately deliver
        // audio (an audio-only .mp4 has nothing to remux onto). Video first,
        // audio as the fallback — the poller writes whichever the job produced.
        ["generatedVideoUrl", "generatedAudioUrl"],
        "Voice Changer",
        ctx,
        // Surface the revoiced audio sidecar on the audio output handle.
        (od) => (od.audioUrl ? { generatedAudioUrl: od.audioUrl as string } : {}),
      );
    }
    return runProcessingNode(
      node.id,
      () =>
        voiceChangerApi(
          audioUrl,
          d.voiceId!,
          ctx.userId,
          d.stability,
          d.similarityBoost,
          d.style,
          d.removeBackgroundNoise,
          undefined,
          d.model,
        ),
      "generatedAudioUrl",
      "Voice Changer",
      ctx,
    );
  }

  if (runType === "voice-changer-pro") {
    const d = expectNodeOf(node, "voice-changer-pro").data;
    // Video wins when both are wired (matches voice-changer + backend behaviour).
    const videoUrl = inputs.videoUrl;
    const audioUrl = inputs.audioUrl;
    if (!audioUrl && !videoUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioOrVideoInput2"));
      return Promise.reject(new Error("No input"));
    }
    if (!d.orderedVoices?.length) {
      toast.error(nodeRunError(d.label, "nodeRun.addAtLeastOneVoice"));
      return Promise.reject(new Error("No voices"));
    }
    // All-null = every speaker keeps their original voice — nothing to recast.
    // The route rejects this (≥1 non-null contract); fail fast client-side.
    if (d.orderedVoices.every((v) => v === null)) {
      toast.error(nodeRunError(d.label, "nodeRun.atLeastOneSpeakerNeeds"));
      return Promise.reject(new Error("No recast voices"));
    }
    setUserPromptTemplate(undefined);

    // Switching modes (audio↔video) drops stale results of the other media type
    // so the node never shows an audio URL in a video element (or vice versa).
    const targetIsVideo = Boolean(videoUrl);
    const curIsVideo = Boolean(d.generatedVideoUrl);
    if (targetIsVideo !== curIsVideo) {
      useWorkflowStore.getState().updateNodeData(node.id, {
        generatedResults: [],
        activeResultIndex: 0,
        generatedVideoUrl: undefined,
        generatedAudioUrl: undefined,
      });
    }

    // Video input → backend returns output_data.videoUrl; audio input → audioUrl.
    // Reading the wrong key is why video runs hit "No output URL returned".
    // Send the full per-voice settings; omit undefined fields so the backend
    // applies its defaults (stability 0.5, similarity 0.75, style 0,
    // speakerBoost true, volume 100%).
    const orderedVoicePayload = d.orderedVoices.map((v) => {
      // A null slot means "keep this speaker's original voice" (cloud-plugins
      // orderedVoices contract) — preserve it positionally instead of reading
      // .voiceId off it.
      if (v === null) return null;
      const entry: {
        voiceId: string;
        engine?: "sts" | "v3" | "v4";
        stability?: number;
        similarityBoost?: number;
        style?: number;
        useSpeakerBoost?: boolean;
        volumeMode?: "match" | "normalize" | "manual";
        volume?: number;
        seed?: number;
      } = { voiceId: v.voiceId };
      // Re-speak lane (v3/v4). Dropping it runs the voice on the default
      // speech-to-speech lane at a different price, with no error.
      if (v.engine != null) entry.engine = v.engine;
      if (v.stability != null) entry.stability = v.stability;
      if (v.similarityBoost != null) entry.similarityBoost = v.similarityBoost;
      if (v.style != null) entry.style = v.style;
      if (v.useSpeakerBoost != null) entry.useSpeakerBoost = v.useSpeakerBoost;
      if (v.volumeMode != null) entry.volumeMode = v.volumeMode;
      if (v.volume != null) entry.volume = v.volume;
      if (v.seed != null) entry.seed = v.seed;
      return entry;
    });
    const callVoiceChangerPro = () =>
      voiceChangerProApi(
        audioUrl,
        orderedVoicePayload,
        ctx.userId,
        d.model,
        d.preserveBackground,
        d.removeBackgroundNoise,
        videoUrl,
        d.separationQuality,
        d.voiceFx,
        d.musicVolumeMode,
        d.musicVolume,
      );
    if (videoUrl) {
      // Media-typed completion: the backend decides audio-vs-video from the
      // media's ACTUAL streams, so a video-wired run can legitimately deliver
      // audio (an audio-only .mp4 has nothing to remux onto). Video first,
      // audio as the fallback — the poller writes whichever the job produced.
      return runProcessingNode(
        node.id,
        callVoiceChangerPro,
        ["generatedVideoUrl", "generatedAudioUrl"],
        "Voice Changer Pro",
        ctx,
        // Surface a revoiced audio sidecar on the audio handle when present.
        (od) => (od.audioUrl ? { generatedAudioUrl: od.audioUrl as string } : {}),
      );
    }
    return runProcessingNode(
      node.id,
      callVoiceChangerPro,
      "generatedAudioUrl",
      "Voice Changer Pro",
      ctx,
    );
  }

  if (runType === "dubbing") {
    const d = expectNodeOf(node, "dubbing").data;
    // Source precedence: a panel sourceUrl (ElevenLabs fetches the link) wins
    // over wired inputs; among wired inputs video wins over audio (matches
    // the backend + node UI, mirroring voice-changer).
    // Seed Audio 1.5 dubs a wired video only (no page link, no audio-only source).
    const seedAudio = d.provider === SEED_AUDIO_DUBBING_ID;
    const sourceUrl = seedAudio ? undefined : d.sourceUrl?.trim() || undefined;
    const videoUrl = sourceUrl ? undefined : inputs.videoUrl;
    const audioUrl = seedAudio || sourceUrl || videoUrl ? undefined : inputs.audioUrl;
    if (seedAudio && !videoUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noVideoConnectedUseThe"));
      return Promise.reject(new Error("No video"));
    }
    if (!sourceUrl && !videoUrl && !audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioOrVideoInput3"));
      return Promise.reject(new Error("No input"));
    }
    if (!d.targetLanguage) {
      toast.error(nodeRunError(d.label, "nodeRun.noTargetLanguageSelected"));
      return Promise.reject(new Error("No target language"));
    }
    // The dubbing service fetches a Source link itself: an import of that link,
    // made under the box ticked for it in the node's settings
    // (`node-link-rights.ts`) and confirmed for this request right before it is
    // sent. The pre-run gate stops a run for an unticked box first. A node of a
    // sub-workflow has no box on this canvas (`hasOwnLinkBox`): it sends no
    // confirmation, and the server answers it as any request without one.
    const boxedLink = sourceUrl && hasOwnLinkBox(node) ? sourceUrl : undefined;
    if (boxedLink && !isNodeLinkRightsTicked(node.id, boxedLink)) {
      toast.error(tx("run.videoLinkConfirm", { label: d.label || "Dubbing" }));
      return Promise.reject(new Error("Content rights not confirmed"));
    }
    setUserPromptTemplate(undefined);

    // Switching modes (audio↔video) drops stale results of the other media
    // type so the node never shows an audio URL in a video element (or vice
    // versa) and the results browser stays single-typed. sourceUrl mode is
    // decided server-side (ElevenLabs probes the link) — treat it as
    // potentially-video so a stale audio result never fronts a video dub.
    const targetIsVideo = Boolean(videoUrl || sourceUrl);
    const curIsVideo = Boolean(d.generatedVideoUrl);
    if (targetIsVideo !== curIsVideo) {
      useWorkflowStore.getState().updateNodeData(node.id, {
        generatedResults: [],
        activeResultIndex: 0,
        generatedVideoUrl: undefined,
        generatedAudioUrl: undefined,
      });
    }

    const callApi = async () => {
      const confirmationId = boxedLink ? await confirmNodeLink(node.id, boxedLink) : undefined;
      // Re-apply sync after the confirmation's await so dubbingApi's body build
      // consumes this node's flags, not another parallel executeNode's.
      setForcePrivate(forcePrivate);
      setCurrentNodeId(node.id);
      setUserPromptTemplate(undefined);
      return dubbingApi(
        { audioUrl, videoUrl, sourceUrl },
        d.targetLanguage,
        ctx.userId,
        d.sourceLanguage,
        d.numSpeakers,
        {
          disableVoiceCloning: d.disableVoiceCloning,
          dropBackgroundAudio: d.dropBackgroundAudio,
          startTime: d.startTime,
          endTime: d.endTime,
          highestResolution: d.highestResolution,
          useProfanityFilter: d.useProfanityFilter,
          targetAccent: d.targetAccent,
          watermark: d.watermark,
          ...(confirmationId ? { confirmationId } : {}),
          ...(seedAudio ? { provider: SEED_AUDIO_DUBBING_ID, ...(d.outputFormat ? { outputFormat: d.outputFormat } : {}) } : {}),
        },
      );
    };

    if (targetIsVideo) {
      return runProcessingNode(
        node.id,
        callApi,
        // Media-typed completion: the backend decides audio-vs-video from the
        // media's ACTUAL streams (an audio-only .mp4 delivers audio; a
        // sourceUrl link can turn out to be either). Video first, audio as
        // the fallback — the poller writes whichever the job produced.
        ["generatedVideoUrl", "generatedAudioUrl"],
        "Dubbing",
        ctx,
        // Surface the dubbed-audio sidecar on the audio output handle.
        (od) => (od.audioUrl ? { generatedAudioUrl: od.audioUrl as string } : {}),
      );
    }
    return runProcessingNode(
      node.id,
      callApi,
      "generatedAudioUrl",
      "Dubbing",
      ctx,
    );
  }

  if (runType === "voice-remix") {
    const d = expectNodeOf(node, "voice-remix").data;
    const remixText = inputs.prompt || d.text;
    if (!remixText?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noPreviewTextProvided"));
      return Promise.reject(new Error("No text"));
    }
    // Fold connected Voice Sound nodes (voice-character / voice-delivery)
    // into the voiceDescription field with a 1000-char budget. Collected
    // BEFORE the description-required check so upstream voice pickers can
    // supply the description entirely.
    const audioStyle = collectAudioStyleHints(node, "voice-remix", nodes, edges);
    const userVoiceDesc = (applyPromptAffixes(d.voiceDescription, readPromptAffixes(d), refMap) ?? "").trim();
    if (!userVoiceDesc && !audioStyle.text) {
      toast.error(nodeRunError(d.label, "nodeRun.noVoiceDescriptionProvided"));
      return Promise.reject(new Error("No voice description"));
    }
    const composedVoiceDesc = userVoiceDesc
      ? truncateForField(audioStyle.text, userVoiceDesc, 1000)
      : audioStyle.text;
    const finalVoiceDescription = userVoiceDesc
      ? appendField(userVoiceDesc, composedVoiceDesc)
      : composedVoiceDesc;
    setUserPromptTemplate(d.voiceDescription?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        voiceRemixApi(
          remixText,
          finalVoiceDescription,
          ctx.userId,
        ),
      "generatedAudioUrl",
      "Voice Remix",
      ctx,
    );
  }

  if (runType === "voice-design") {
    const d = expectNodeOf(node, "voice-design").data;
    const designText = inputs.prompt || d.text;
    if (!designText?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noPreviewTextProvided"));
      return Promise.reject(new Error("No text"));
    }
    // Fold connected Voice Sound nodes (voice-character / voice-delivery)
    // into the voiceDescription field with a 1000-char budget. Collected
    // BEFORE the description-required check so upstream voice-character /
    // voice-delivery pickers can supply the description entirely.
    const audioStyle = collectAudioStyleHints(node, "voice-design", nodes, edges);
    const userVoiceDesc = (applyPromptAffixes(d.voiceDescription, readPromptAffixes(d), refMap) ?? "").trim();
    if (!userVoiceDesc && !audioStyle.text) {
      toast.error(nodeRunError(d.label, "nodeRun.noVoiceDescriptionProvided"));
      return Promise.reject(new Error("No voice description"));
    }
    const composedVoiceDesc = userVoiceDesc
      ? truncateForField(audioStyle.text, userVoiceDesc, 1000)
      : audioStyle.text;
    const finalVoiceDescription = userVoiceDesc
      ? appendField(userVoiceDesc, composedVoiceDesc)
      : composedVoiceDesc;
    setUserPromptTemplate(d.voiceDescription?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        voiceDesignApi(
          designText,
          finalVoiceDescription,
          {
            model: d.model,
            loudness: d.loudness,
            guidanceScale: d.guidanceScale,
            seed: d.seed,
            quality: d.quality,
            shouldEnhance: d.shouldEnhance,
          },
          ctx.userId,
        ),
      "generatedAudioUrl",
      "Voice Design",
      ctx,
      (outputData) => ({
        generatedVoiceId: outputData.generatedVoiceId as string | undefined,
      }),
    );
  }

  if (runType === "forced-alignment") {
    const d = expectNodeOf(node, "forced-alignment").data;
    const audioUrl = inputs.audioUrl;
    if (!audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioInputFound"));
      return Promise.reject(new Error("No audio input"));
    }
    const alignTranscript = applyPromptAffixes(inputs.prompt || d.transcript, readPromptAffixes(d), refMap);
    if (!alignTranscript?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noTranscriptProvided"));
      return Promise.reject(new Error("No transcript"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      alignmentResults: undefined,
    });

    setUserPromptTemplate(d.transcript?.trim() || undefined);
    return new Promise<string>((resolve, reject) => {
      forcedAlignmentApi(audioUrl, alignTranscript, ctx.userId)
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.forcedAlignmentStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }

                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — the job still lands in My
                    // Library, but we must not write its result/error to canvas.
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }

                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const alignment = (job.output_data as Record<string, unknown>)?.alignment as Array<{ word: string; start: number; end: number }> | undefined;
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    alignmentResults: alignment ?? [],
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.forcedAlignmentComplete"));
                  resolve(JSON.stringify(alignment ?? []));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Alignment failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.forcedAlignmentFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — don't write a failure to canvas.
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckAlignmentStatus"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("apiErr.startForcedAlignment"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "video-analysis") {
    const d = expectNodeOf(node, "video-analysis").data;
    // Source precedence mirrors the backend: a wired video wins; else a post's
    // link wired into the `video` handle; else the link in node data. At
    // least one must be present.
    const videoUrl = inputs.videoUrl;
    // A wired Social Search post whose video link expired is the source this
    // run was given: refuse it by name rather than analyze the node's own
    // link field instead. Mirrors the backend video-analysis-post-probe.
    if ((inputs.socialPostVideoExpired || inputs.socialPostNoVideo) && !videoUrl && !inputs.videoPageUrl) {
      // Guarded: a run over many posts reports it once, on the node.
      const refusal = nodeRunError(d.label, inputs.socialPostNoVideo ? "nodeRun.socialPostNoVideo" : "nodeRun.socialPostVideoExpired");
      useWorkflowStore.getState().updateNodeData(node.id, { executionStatus: "failed", errorMessage: refusal });
      guardedToast.error(refusal);
      return Promise.reject(new Error(refusal));
    }
    const youtubeUrl = inputs.videoPageUrl ?? (d.youtubeUrl?.trim() || undefined);
    if (!videoUrl && !youtubeUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.connectAVideoOrSet"));
      return Promise.reject(new Error("No video source"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    // Clear any stale result on run start so a prior scene table can't co-render
    // with a fresh running/failed state.
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedJson: undefined,
      currentJobProgress: undefined,
    });

    setUserPromptTemplate(d.analysisFocus?.trim() || undefined);
    return new Promise<string>((resolve, reject) => {
      startVideoAnalysis({
        videoUrl,
        youtubeUrl,
        llmModel: d.llmModel,
        // Fail-safe narrowing mirrors payload-builder: only the literal
        // "combine" is sent; anything else omits the field (worker → choose).
        selectionMode: d.selectionMode === "combine" ? "combine" : undefined,
        // Cast-variations opt-in — same literal-true narrowing as the levers below.
        variations: d.variations === true ? true : undefined,
        // Same narrowing, per lever: only a literal true translates, so a stale
        // truthy value in saved node data can't send anything but a boolean.
        translateSpeechToEnglish: d.translateSpeechToEnglish === true ? true : undefined,
        translateOnScreenTextToEnglish: d.translateOnScreenTextToEnglish === true ? true : undefined,
        analysisFocus: applyPromptAffixes(d.analysisFocus, readPromptAffixes(d), refMap),
        userId: ctx.userId,
      })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.videoAnalysisStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }

                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — the job still lands in My
                    // Library, but we must not write its result/error to canvas.
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }

                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const json = (job.output_data as Record<string, unknown> | undefined)?.json;
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedJson: json,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.videoAnalysisComplete"));
                  resolve(json === undefined ? "" : JSON.stringify(json));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Video analysis failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.videoAnalysisFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — don't write a failure to canvas.
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckVideoAnalysis"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("apiErr.startVideoAnalysis"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "content-recipe") {
    const d = expectNodeOf(node, "content-recipe").data;
    const { updateNodeData } = useWorkflowStore.getState();
    // The material is the text on the `in` wire — or, under a fan-out, this
    // iteration's item (one scraped post). Mirror of payload-builder.
    const source = (overridePrompt ?? inputs.prompt ?? "").trim();
    if (!source) {
      toast.error(nodeRunError(d.label, "nodeRun.contentRecipeNeedsMaterial"));
      return Promise.reject(new Error("No material"));
    }
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedJson: undefined,
      generatedText: undefined,
      runWarnings: undefined,
      currentJobProgress: undefined,
    });
    setUserPromptTemplate(undefined);
    let recipeJobId = "";
    return startContentRecipe({
      source,
      // The `link` wire (a Video URL node's page link) wins over the typed link.
      sourceUrl: inputs.sourceLink ?? (d.sourceUrl?.trim() || undefined),
      focus: d.focus?.trim() || undefined,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      userId: ctx.userId,
    })
      .then(({ jobId }) => {
        recipeJobId = jobId;
        updateNodeData(node.id, { currentJobId: jobId });
        return pollScrapeJobOutput(jobId, node.id, { signal: ctx.signal, budgetMs: 10 * 60_000 });
      })
      .then((output) => {
        // Run discarded/replaced — the job still lands in the library, but its
        // result must not overwrite the node.
        if (shouldAbandonNode(node.id, recipeJobId)) return "";
        // One mapping with the reload recovery (lib/content-run-output.ts).
        const patch = contentRunResultPatch("content-recipe", output);
        if (!patch) throw new Error(tx("nodeRun.contentRecipeFailed"));
        updateNodeData(node.id, { ...patch, currentJobId: undefined, currentJobProgress: undefined });
        guardedToast.success(tx("nodeRun.contentRecipeComplete"));
        return patch.generatedText as string;
      })
      .catch((err: Error) => {
        // Stop → the poll was aborted; the central Stop handler already restored
        // the node, so don't overwrite it with a failure (mirrors the scrapers).
        if (err?.name === "AbortError" || ctx.signal?.aborted) return "";
        if (recipeJobId && shouldAbandonNode(node.id, recipeJobId)) return "";
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err?.message || tx("nodeRun.contentRecipeFailed"),
          ...caughtErrorWords(err),
          currentJobId: undefined,
          currentJobProgress: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("nodeRun.contentRecipeFailed"), { description: err?.message, ...walletOfferToastOptions(err, err?.message) });
        }
        throw err;
      });
  }

  if (runType === "content-ideas") {
    const d = expectNodeOf(node, "content-ideas").data;
    const { updateNodeData } = useWorkflowStore.getState();
    // Every recipe wired into `recipes` arrives folded on inputs.inputs (the
    // fan-in branch of the resolver); brand / language were resolved into data.
    const recipes = (inputs.inputs ?? []).filter((r): r is string => typeof r === "string" && r.trim() !== "");
    if (recipes.length === 0) {
      toast.error(nodeRunError(d.label, "nodeRun.contentIdeasNeedsRecipe"));
      return Promise.reject(new Error("No recipe"));
    }
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedJson: undefined,
      ideaBriefs: undefined,
      generatedText: undefined,
      runWarnings: undefined,
      brandLessons: undefined,
      currentJobProgress: undefined,
    });
    setUserPromptTemplate(undefined);
    let ideasJobId = "";
    return startContentIdeas({
      recipes: recipes.slice(0, CONTENT_IDEAS_MAX_RECIPE_INPUTS),
      brand: d.brand?.trim() || undefined,
      count: clampContentIdeasCount(d.count),
      language: d.language?.trim() || undefined,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      useBrandLessons: d.useBrandLessons === false ? false : undefined,
      userId: ctx.userId,
    })
      .then(({ jobId }) => {
        ideasJobId = jobId;
        updateNodeData(node.id, { currentJobId: jobId });
        return pollScrapeJobOutput(jobId, node.id, { signal: ctx.signal, budgetMs: 15 * 60_000 });
      })
      .then((output) => {
        if (shouldAbandonNode(node.id, ideasJobId)) return "";
        // One brief per idea on ideaBriefs — the list the next node runs on.
        // Same mapping as the reload recovery (lib/content-run-output.ts).
        const patch = contentRunResultPatch("content-ideas", output);
        if (!patch) throw new Error(tx("nodeRun.contentIdeasFailed"));
        updateNodeData(node.id, { ...patch, currentJobId: undefined, currentJobProgress: undefined });
        guardedToast.success(tx("nodeRun.contentIdeasComplete", { count: (patch.ideaBriefs as string[]).length }));
        return patch.generatedText as string;
      })
      .catch((err: Error) => {
        if (err?.name === "AbortError" || ctx.signal?.aborted) return "";
        if (ideasJobId && shouldAbandonNode(node.id, ideasJobId)) return "";
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err?.message || tx("nodeRun.contentIdeasFailed"),
          ...caughtErrorWords(err),
          currentJobId: undefined,
          currentJobProgress: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("nodeRun.contentIdeasFailed"), { description: err?.message, ...walletOfferToastOptions(err, err?.message) });
        }
        throw err;
      });
  }

  // UGC video (Nodaro Cloud only): the canvas twins of the orchestrator's UGC
  // lane — same bodies, same outputs (ugc-execute.ts). No user prompt rides
  // along: the request bodies are the shared wires' alone.
  if (runType === "ugc-creator") {
    setUserPromptTemplate(undefined);
    return executeUgcCreator(node, inputs, ctx, { listIterationIndex });
  }
  if (runType === "ugc-script") {
    setUserPromptTemplate(undefined);
    return executeUgcScript(node, inputs, ctx, { listIterationIndex });
  }
  if (runType === "ugc-clips") {
    setUserPromptTemplate(undefined);
    return executeUgcClips(node, inputs, ctx, { listIterationIndex });
  }
  if (runType === "ugc-clip") {
    setUserPromptTemplate(undefined);
    return executeUgcClip(node, inputs, ctx, { listIterationIndex });
  }
  if (runType === "ugc-cards") {
    setUserPromptTemplate(undefined);
    return executeUgcCards(node, inputs, ctx, { listIterationIndex });
  }
  if (runType === "ugc-finish-clips") {
    setUserPromptTemplate(undefined);
    return executeUgcFinishClips(node, inputs, ctx, { listIterationIndex });
  }

  if (runType === "video-audit") {
    const d = expectNodeOf(node, "video-audit").data;
    // The clip is mandatory — the audit re-WATCHES the footage; there is no
    // YouTube alternative on this node (unlike video-analysis).
    const videoUrl = inputs.videoUrl ?? (d.videoUrl?.trim() || undefined);
    if (!videoUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.connectAVideoToAudit"));
      return Promise.reject(new Error("No video source"));
    }
    // The upstream analysis, when one is wired into the `analysis` handle
    // (video-analysis OR another video-audit — an audited analysis is still an
    // analysis). `undefined` is meaningful: the route's family switch keys off
    // presence, so an unwired handle buys the pricier auto family in which the
    // node runs its own fast analysis first. Never coerce it to null/{}.
    const analysis = inputs.analysis;
    // Wired but empty (the upstream analysis hasn't run yet): refusing beats
    // running, because running would SILENTLY bill the auto family — strictly
    // more than the price the node badge, the canvas total and the run-confirm
    // dialog all quoted from that same wired edge.
    if (analysis === undefined && videoAuditAnalysisWired(node.id, edges)) {
      toast.error(
        nodeRunError(d.label, "nodeRun.theConnectedAnalysisHasNo"),
      );
      return Promise.reject(new Error("Wired analysis has no result"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    // Clear BOTH result surfaces on run start (mirrors video-analysis): a prior
    // corrected payload or disclosure strip must not co-render with a fresh
    // running/failed state.
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedJson: undefined,
      lastAuditReport: undefined,
      currentJobProgress: undefined,
    });

    setUserPromptTemplate(undefined);
    return new Promise<string>((resolve, reject) => {
      runVideoAudit({ videoUrl, analysis, userId: ctx.userId })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.aiAuditStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }

                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — the job still lands in My
                    // Library, but we must not write its result/error to canvas.
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }

                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const output = job.output_data as Record<string, unknown> | undefined;
                  const json = output?.json;
                  // The fix-and-disclose report travels beside the corrected
                  // analysis. Written together so the node can never render a
                  // payload whose disclosure strip belongs to an earlier run.
                  const report = output?.report;
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedJson: json,
                    ...(report && typeof report === "object" ? { lastAuditReport: report } : {}),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.aiAuditComplete"));
                  // Same stringified shape video-analysis resolves with — every
                  // downstream consumer reads an audited analysis identically.
                  resolve(json === undefined ? "" : JSON.stringify(json));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "AI audit failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.aiAuditFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — don't write a failure to canvas.
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckAIAudit"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("apiErr.startAIAudit"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "suno-generate") {
    const d = expectNodeOf(node, "suno-generate").data;
    // Resolve the user prompt + lyrics up front (lyrics is NOW ref-resolved,
    // matching the BE — the FE previously sent `data.lyrics` raw), then hand
    // the custom-mode / connected-picker fold to the shared assembler so the
    // FE run, BE run, and editor preview all emit ONE identical payload.
    // `assembleSunoInput` throws on an empty prompt+hint (throwOnEmpty) —
    // caught below to preserve the existing toast + rejection.
    const userPrompt = applyPromptAffixes(overridePrompt ?? inputs.prompt ?? resolveTextRefs(d.prompt?.trim(), refMap), readPromptAffixes(d), refMap);
    const lyrics = resolveTextRefs(d.lyrics, refMap);
    let result: AssembleSunoResult;
    try {
      result = assembleSunoInput({
        node,
        graph: { nodes, edges },
        userPrompt: userPrompt ?? "",
        lyrics,
        persona: resolvePersona(inputs, d),
        throwOnEmpty: true,
      });
    } catch {
      toast.error(nodeRunError(d.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }
    const midiProblem = sunoMidiIssue(result);
    if (midiProblem) {
      const message = tx(midiProblem === "persona" ? "audiocfg.midiPersona" : midiProblem === "url" ? "audiocfg.midiAddress" : "audiocfg.midiHelp");
      toast.error(message);
      return Promise.reject(new Error(message));
    }
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () => sunoGenerateApi({ ...result, userId: ctx.userId }),
      "generatedAudioUrl",
      "Suno Create Music",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-cover") {
    const d = expectNodeOf(node, "suno-cover").data;
    const prompt = applyPromptAffixes(inputs.prompt ?? resolveTextRefs(d.prompt?.trim(), refMap), readPromptAffixes(d), refMap);
    if (!prompt) {
      toast.error(nodeRunError(d.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }
    // A Video URL node wired in gives the track it fetched under its own
    // content rights box, as the server reads it: its link is never sent.
    const coverTrack = (() => {
      const { nodes: graphNodes, edges: graphEdges } = runGraph();
      return videoLinkTrackInto(node.id, graphNodes, graphEdges);
    })();
    const uploadUrl =
      coverTrack ?? inputs.uploadUrl ?? inputs.audioUrl ?? d.uploadUrl?.trim();
    // A wired Suno track's ids go beside its URL; the server decides which it
    // covers. Today that is always the URL (a cover by id is for ids sent
    // alone, until the server's gate is lifted).
    const coverIds =
      inputs.sunoTaskId && inputs.sunoTrackId
        ? { taskId: inputs.sunoTaskId, audioId: inputs.sunoTrackId }
        : {};
    if (!uploadUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noSourceAudioURLFound"));
      return Promise.reject(new Error("No upload URL"));
    }
    // Any other link to where a video is would be an import with no box to
    // confirm it (`sound-page-links.ts`): the run stops before anything starts.
    if (isSoundPageLink(uploadUrl)) {
      toast.error(tx("run.soundPageLink", { label: d.label }));
      return Promise.reject(new Error("A link to where a video is goes in through a Video URL node"));
    }
    const hasCoverCustomFields = !!(d.style || d.title || d.lyrics);
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoCoverApi({
          ...(d.maxMode === true ? { maxMode: true } : {}),
          prompt,
          uploadUrl,
          ...coverIds,
          model: d.model || undefined,
          lyrics: d.lyrics || undefined,
          style: d.style || undefined,
          title: d.title || undefined,
          negativeStyle: d.negativeStyle || undefined,
          vocalGender: d.vocalGender || undefined,
          customMode: d.customMode ?? hasCoverCustomFields,
          instrumental: d.instrumental ?? false,
          ...resolvePersona(inputs, d),
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Cover",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-extend") {
    const d = expectNodeOf(node, "suno-extend").data;
    const audioId = inputs.sunoTrackId ?? d.audioId?.trim();
    if (!audioId) {
      toast.error(
        nodeRunError(d.label, "nodeRun.noAudioIDFoundConnect"),
      );
      return Promise.reject(new Error("No audio ID"));
    }
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoExtendApi({
          ...(d.maxMode === true ? { maxMode: true } : {}),
          audioId,
          defaultParamFlag: d.defaultParamFlag ?? true,
          prompt: applyPromptAffixes(d.prompt?.trim(), readPromptAffixes(d), refMap) || undefined,
          model: d.model || undefined,
          style: d.style || undefined,
          title: d.title || undefined,
          continueAt: d.continueAt ?? undefined,
          negativeStyle: d.negativeStyle || undefined,
          vocalGender: d.vocalGender || undefined,
          styleWeight: d.styleWeight,
          weirdnessConstraint: d.weirdnessConstraint,
          audioWeight: d.audioWeight,
          ...resolvePersona(inputs, d),
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Extend",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-lyrics") {
    const d = expectNodeOf(node, "suno-lyrics").data;
    const prompt = applyPromptAffixes(inputs.prompt ?? resolveTextRefs(d.prompt?.trim(), refMap), readPromptAffixes(d), refMap);
    if (!prompt) {
      toast.error(nodeRunError(d.label, "nodeRun.noPromptFound"));
      return Promise.reject(new Error("No prompt"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedText: undefined,
      generatedTitle: undefined,
    });

    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return new Promise<string>((resolve, reject) => {
      sunoLyricsApi({ prompt, userId: ctx.userId })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.lyricsGenerationStarted"), {
            description: tx("run.jobIdLine", { id: jobId }),
          });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.progress) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }

                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — the job still lands in My
                    // Library, but we must not write its result/error to canvas.
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }

                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const lyrics = (job.output_data as Record<string, unknown>)
                    ?.lyrics as
                    | Array<{ text: string; title: string }>
                    | undefined;
                  const first = lyrics?.[0];
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedText: first?.text ?? "",
                    generatedTitle: first?.title ?? "",
                    generatedResults: lyrics?.map((l) => ({
                      text: l.text,
                      title: l.title,
                      jobId,
                    })),
                    activeResultIndex: 0,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.lyricsGenerationComplete"));
                  resolve(first?.text ?? "");
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg =
                    job.error_message ?? "Lyrics generation failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.lyricsGenerationFailed"), {
                    description: errMsg,
                  });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — don't write a failure to canvas.
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckLyricsStatus"));
                  reject(err);
                }
              }
            }, 3000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("nodeRun.failedToStartLyricsGeneration"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "suno-separate") {
    const d = expectNodeOf(node, "suno-separate").data;
    // The ids come from the wired Suno source, then the node's typed fields,
    // then the same gated, last-wins upstream walk the resolver and the
    // config panels use (#819) — whatever the panel showed as inherited. The
    // source itself is the rule the server applies too (@nodaro/render-rules
    // suno-separate-source.ts): a task id separates the Suno track, else the
    // wired audio by URL; a blank field (the default data holds "") is no id.
    const { nodes: allNodes, edges: allEdges } = runGraph();
    const upstream = findUpstreamSunoIds(node.id, allNodes, allEdges);
    const source = pickSunoSeparateSource({
      taskIds: [inputs.sunoTaskId, d.taskId, upstream?.taskId],
      audioIds: [inputs.sunoTrackId, d.audioId, upstream?.trackId],
      audioUrl: inputs.audioUrl,
    });
    if (!source) {
      toast.error(
        nodeRunError(d.label, "nodeRun.noAudioForSunoSeparate"),
      );
      return Promise.reject(new Error("No audio to separate"));
    }
    const type = d.type || "separate_vocal";
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoSeparateApi({
          ...source,
          type,
          stemName: type === "split_stem_advanced" ? (d.stemName ?? DEFAULT_SUNO_STEM_NAME) : undefined,
          fallbackToDemucs: d.fallbackToDemucs ?? false,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Separate",
      ctx,
      (od) => sunoSeparateRunOutputFields("suno-separate", od),
    );
  }

  if (runType === "suno-music-video") {
    const d = expectNodeOf(node, "suno-music-video").data;
    const taskId = inputs.sunoTaskId ?? d.taskId?.trim();
    const audioId = inputs.sunoTrackId ?? d.audioId?.trim();
    if (!taskId || !audioId) {
      toast.error(
        nodeRunError(d.label, "nodeRun.missingTaskIdOrAudioIdConnect"),
      );
      return Promise.reject(new Error("Missing taskId/audioId"));
    }
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoMusicVideoApi({
          taskId,
          audioId,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Music Video",
      ctx,
    );
  }

  if (runType === "suno-mashup") {
    const d = expectNodeOf(node, "suno-mashup").data;
    // Mashup needs 2 audio inputs — backend expects uploadUrlList tuple
    const audioUrl1 = inputs.audioUrl ?? (inputs.audioUrls ?? [])[0];
    const audioUrl2 = inputs.audioUrl2 ?? (inputs.audioUrls ?? [])[1];
    if (!audioUrl1 || !audioUrl2) {
      toast.error(nodeRunError(d.label, "nodeRun.connectTwoAudioSourcesFor"));
      return Promise.reject(new Error("Need two audio inputs"));
    }
    // The Vocals choice, as the server's payload builder reads it: the node's
    // lyrics (typed, or the text wired to its Lyrics input) only with "My own
    // lyrics", references resolved like Create Music's. A stored value that is
    // none of the five is refused, as on the server, never run as the default.
    if (sunoMashupVocalsRefusal(d.vocals)) {
      toast.error(nodeRunError(d.label, "nodeRun.mashupVocalsUnknown"));
      return Promise.reject(new Error("Mashup vocals unknown"));
    }
    if (sunoMashupLinesPerTurnRefusal(d.linesPerTurn)) {
      toast.error(nodeRunError(d.label, "nodeRun.mashupLinesPerTurnUnknown"));
      return Promise.reject(new Error("Mashup lines per turn unknown"));
    }
    const vocals = sunoMashupVocalsOf(d.vocals);
    const mashupLyrics = vocals === "lyrics" ? resolveTextRefs(d.lyrics, refMap)?.trim() : undefined;
    if (vocals === "lyrics" && !mashupLyrics) {
      toast.error(nodeRunError(d.label, "nodeRun.mashupLyricsMissing"));
      return Promise.reject(new Error("Mashup lyrics missing"));
    }
    if (mashupLyrics && mashupLyrics.length > SUNO_MASHUP_LYRICS_MAX) {
      toast.error(nodeRunError(d.label, "nodeRun.mashupLyricsTooLong", { max: SUNO_MASHUP_LYRICS_MAX }));
      return Promise.reject(new Error("Mashup lyrics too long"));
    }
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoMashupApi({
          ...(d.maxMode === true ? { maxMode: true } : {}),
          uploadUrlList: [audioUrl1, audioUrl2],
          model: d.model || undefined,
          style: d.style || undefined,
          title: d.title || undefined,
          vocalGender: d.vocalGender || undefined,
          vocals,
          linesPerTurn: sunoMashupLinesPerTurnOf(d.linesPerTurn),
          lyrics: mashupLyrics,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Mashup",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-replace-section") {
    const d = expectNodeOf(node, "suno-replace-section").data;
    const ids = resolveSunoIds(inputs, d as Record<string, unknown>);
    if (!ids) {
      toast.error(
        nodeRunError(d.label, "nodeRun.missingTaskIdOrAudioIdConnect2"),
      );
      return Promise.reject(new Error("Missing taskId/audioId"));
    }
    // Hoisted out of the thunk below deliberately: `promptOf` can REFUSE
    // (§4.6b unresolved `{Label}`), and evaluated inside the thunk that refusal
    // would fire after runProcessingNode has already flipped the node to
    // running — stacking a second, generic failure toast on top of ours. Every
    // other promptOf case resolves before the call; this one now matches.
    const replaceSectionPrompt = promptOf("suno-replace-section");
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoReplaceSectionApi({
          ...(d.maxMode === true ? { maxMode: true } : {}),
          ...(d.model ? { model: d.model } : {}),
          taskId: ids.taskId,
          audioId: ids.audioId,
          infillStartS: d.infillStartS ?? 0,
          infillEndS: d.infillEndS ?? 30,
          prompt: replaceSectionPrompt,
          tags: d.tags?.trim() || "",
          title: d.title?.trim() || undefined,
          fullLyrics: d.fullLyrics?.trim() || undefined,
          negativeTags: d.negativeTags?.trim() || undefined,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Replace Section",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-style-boost") {
    const d = expectNodeOf(node, "suno-style-boost").data;
    // Resolve {Label} refs in the typed content (parity with the Final view + every other prompt node).
    const content = applyPromptAffixes(inputs.prompt ?? resolveTextRefs(d.content?.trim(), refMap), readPromptAffixes(d), refMap);
    if (!content) {
      toast.error(nodeRunError(d.label, "nodeRun.noContentProvided"));
      return Promise.reject(new Error("No content"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedText: undefined,
    });
    setUserPromptTemplate(d.content?.trim() || undefined);
    return sunoStyleBoostApi({ content, userId: ctx.userId })
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          generatedText: result.text,
          generatedResults: [{ url: "", timestamp: new Date().toISOString(), jobId: "" }],
          activeResultIndex: 0,
        });
        guardedToast.success(tx("nodeRun.styleBoostCompleted"));
        return result.text ?? "";
      })
      .catch((err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : "Style boost failed",
        });
        promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        throw err;
      });
  }

  if (runType === "suno-add-instrumental" || runType === "suno-add-vocals") {
    const isVocals = runType === "suno-add-vocals";
    const d = expectNodeOf(node, "suno-add-instrumental", "suno-add-vocals").data;
    const nodeName = isVocals ? "Suno Add Vocals" : "Suno Add Instrumental";
    // The song, as the server's payload reads it (payload-suno-add-track.ts):
    // a wired audio's file first, then a typed link; a wired Suno track's ids
    // (or the ids typed into the node) go beside it, as a pair only.
    const song = sunoAddTrackSong(inputs, d as Record<string, unknown>);
    if (!song) {
      toast.error(nodeRunError(d.label, "nodeRun.noSongForAddTrack"));
      return Promise.reject(new Error("No song"));
    }
    if (song.uploadUrl && isSoundPageLink(song.uploadUrl)) {
      toast.error(tx("run.soundPageLink", { label: d.label }));
      return Promise.reject(new Error("A link to where a video is goes in through a Video URL node"));
    }
    const direction = sunoAddTrackDirection(d);
    if (!isVocals) {
      setUserPromptTemplate(undefined);
      return runProcessingNode(
        node.id,
        () => sunoAddInstrumentalApi({
          ...song, ...direction, model: d.model || undefined, userId: ctx.userId,
          ...(d.maxMode === true ? { maxMode: true } : {}),
        }),
        "generatedAudioUrl",
        nodeName,
        ctx,
        extractSunoOutputFields,
      );
    }
    // Add Vocals: the lyrics or the direction for the voice — a list item or a
    // wired prompt first, else the typed text with its {Label} references resolved (the
    // server reads `resolvedInputs.prompt || resolveRefs(data.prompt)`).
    const typedPrompt = (d as SunoAddVocalsData).prompt?.trim() || undefined;
    const wiredPrompt = overridePrompt ?? inputs.prompt;
    const vocalsPrompt =
      (typeof wiredPrompt === "string" && wiredPrompt.trim() ? wiredPrompt : undefined) ??
      (resolveTextRefs(typedPrompt, refMap)?.trim() || undefined);
    setUserPromptTemplate(typedPrompt);
    return runProcessingNode(
      node.id,
      () =>
        sunoAddVocalsApi({
          ...(d.maxMode === true ? { maxMode: true } : {}),
          ...song,
          ...direction,
          model: d.model || undefined,
          prompt: vocalsPrompt,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      nodeName,
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-convert-wav") {
    const d = expectNodeOf(node, "suno-convert-wav").data;
    // A wired Suno Separate stem with no Suno ids cannot be converted: refused
    // here, as the server's payload refuses it — never the ids typed into the node.
    if (inputs.sunoStemUnavailable) {
      const message = nodeRunError(d.label, inputs.sunoStemUnavailable === "demucs" ? "nodeRun.sunoStemFromDemucs" : "nodeRun.sunoStemNoIds");
      toast.error(message);
      return Promise.reject(new Error(message));
    }
    const ids = resolveSunoIds(inputs, d as Record<string, unknown>);
    if (!ids) {
      toast.error(
        nodeRunError(d.label, "nodeRun.missingTaskIdOrAudioIdConnect2"),
      );
      return Promise.reject(new Error("Missing taskId/audioId"));
    }
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoConvertWavApi({
          taskId: ids.taskId,
          audioId: ids.audioId,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Convert WAV",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "suno-upload-extend") {
    const d = expectNodeOf(node, "suno-upload-extend").data;
    const audioUrl = inputs.audioUrl;
    if (!audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioInputFound"));
      return Promise.reject(new Error("No audio input"));
    }
    setUserPromptTemplate(d.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        sunoUploadExtendApi({
          ...(d.maxMode === true ? { maxMode: true } : {}),
          // Route expects `uploadUrl`, not `audioUrl`.
          uploadUrl: audioUrl,
          // Route requires a numeric continueAt; default to 0 (extend from start).
          continueAt: d.continueAt ?? 0,
          prompt: applyPromptAffixes(d.prompt?.trim(), readPromptAffixes(d), refMap) || undefined,
          model: d.model || undefined,
          style: inputs.prompt || d.style || undefined,
          title: d.title || undefined,
          negativeStyle: d.negativeStyle || undefined,
          vocalGender: d.vocalGender || undefined,
          defaultParamFlag: d.defaultParamFlag ?? true,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Suno Upload Extend",
      ctx,
      extractSunoOutputFields,
    );
  }

  if (runType === "transcribe") {
    let audioUrl = inputs.audioUrl ?? inputs.videoUrl;
    if (!audioUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "transcribe").data.label, "nodeRun.noAudioVideoInputFound"),
      );
      return Promise.reject(new Error("No audio input"));
    }
    const d = expectNodeOf(node, "transcribe").data;
    // The sound of a Video URL node wired in is the track it fetched under its
    // own content rights box, as the server reads it: the link is never
    // fetched again here.
    {
      const { nodes: graphNodes, edges: graphEdges } = runGraph();
      const track = videoLinkTrackInto(node.id, graphNodes, graphEdges);
      if (track) audioUrl = track;
    }
    // Any other link to where a video is would be an import with no box to
    // confirm it (`sound-page-links.ts`): the run stops before anything starts.
    if (isSoundPageLink(audioUrl as string)) {
      toast.error(tx("run.soundPageLink", { label: d.label }));
      return Promise.reject(new Error("A link to where a video is goes in through a Video URL node"));
    }
    // An EXPLICIT word-timings request the selected lane cannot honour is
    // refused HERE — before the node flips to running, before any YouTube audio
    // extraction, and before the API call reserves credits. The lane still runs
    // and BILLS on an incapable engine, handing back `words: []`, so the cost of
    // discovering this downstream is a paid transcription plus a failed
    // captions node. The INFERRED flag below stays capability-aware (it silently
    // degrades instead of refusing) — only an explicit `true` is a promise.
    {
      const refusal = d.wordTimestamps === true
        ? transcribeWordTimestampsRefusal(d.provider)
        : null;
      if (refusal) {
        toast.error(nodeRunText(d.label, refusal));
        return Promise.reject(new Error("Word timings unavailable"));
      }
    }
    // A translation is Nemotron 3.5 Transcribe's alone, into the languages it
    // lists, and never beside an explicit word-timings request: refused here,
    // before anything starts, with the same sentence the route gives.
    {
      const refusal = transcribeTranslationRefusal(d.provider || DEFAULT_TRANSCRIBE_NODE_PROVIDER, d.targetLanguage, d.wordTimestamps === true);
      if (refusal) {
        toast.error(nodeRunText(d.label, refusal));
        return Promise.reject(new Error("Translation unavailable"));
      }
    }
    const transcribeTarget = transcribeTargetLanguageOf(d.targetLanguage);
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedText: undefined,
    });

    return new Promise<string>((resolve, reject) => {
      Promise.resolve(audioUrl as string)
        .then((resolvedAudioUrl) => {
          audioUrl = resolvedAudioUrl;
          // Re-apply sync so transcribeApi's body build consumes the flag
          // before another parallel executeNode can clobber it.
          setForcePrivate(forcePrivate);
          setCurrentNodeId(node.id);
          setUserPromptTemplate(undefined);
          // Word timings only matter when the `json` (Transcript) handle is
          // consumed; the two whisper providers omit them otherwise. Graph-aware
          // default, mirroring payload-builder's server-side check.
          const jsonWired = useWorkflowStore
            .getState()
            .edges.some((e) => e.source === node.id && e.sourceHandle === "json");
          // Resolve the provider the SAME way the backend DAG does. A node
          // authored/imported without a `provider` used to send none, and the
          // route then fell back to its legacy whisper lane — which is no longer
          // in the accepted enum, so the run 400s while the identical node runs
          // fine through the orchestrator. One shared constant, both paths.
          const transcribeProvider = d.provider || DEFAULT_TRANSCRIBE_NODE_PROVIDER;
          return transcribeApi(
            audioUrl,
            transcribeProvider,
            d.language || undefined,
            ctx.userId,
            d.diarize,
            d.tagAudioEvents,
            // INFERRED, not asked for: gate it on what the lane can actually do.
            // On an incapable lane the run degrades to a segments-only
            // transcript (what this node did before word timings existed) rather
            // than being refused by transcribe() after credits reserve. A
            // translation carries none either (and KIE refuses the pair): off
            // while translating, as payload-builder does.
            (jsonWired || d.wordTimestamps) &&
              transcribeLaneSupportsWordTimestamps(transcribeProvider) &&
              transcribeTarget === undefined,
            transcribeTarget,
          );
        })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.transcriptionStarted"), {
            description: tx("run.jobIdLine", { id: jobId }),
          });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }
                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — the job still lands in My
                    // Library, but we must not write its result/error to canvas.
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }
                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const text = job.output_data?.text as string | undefined;
                  const language =
                    (job.output_data?.language as string | undefined) ??
                    "unknown";
                  if (!text) {
                    const errMsg = "No transcript text returned from job";
                    updateNodeData(node.id, {
                      executionStatus: "failed",
                      errorMessage: errMsg,
                      currentJobId: undefined,
                      currentJobProgress: undefined,
                    });
                    guardedToast.error(tx("nodeRun.transcriptionFailed"), {
                      description: errMsg,
                    });
                    reject(new Error(errMsg));
                    return;
                  }
                  const existingResults =
                    ((
                      useWorkflowStore
                        .getState()
                        .nodes.find((n) => n.id === node.id)?.data as Record<
                        string,
                        unknown
                      >
                    )?.generatedResults as
                      | Array<{
                          text: string;
                          language: string;
                          jobId: string;
                          timestamp: string;
                        }>
                      | undefined) ?? [];
                  // The `json` output handle: the normalized Transcript the
                  // worker wrote onto output_data.json. Stored per-result (so
                  // switching the active result carries its own transcript) and
                  // as the bare active-result field `generatedJson` — the field
                  // name every json producer/consumer uses. Parity with `text`.
                  const transcript = job.output_data?.json as Transcript | undefined;
                  const newResult = {
                    text,
                    language,
                    jobId,
                    timestamp: new Date().toISOString(),
                    ...(transcript !== undefined ? { transcript } : {}),
                  };
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedText: text,
                    generatedJson: transcript,
                    generatedResults: [newResult, ...existingResults],
                    activeResultIndex: 0,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.transcriptionComplete"));
                  resolve(text);
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Unknown error";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.transcriptionFailed"), {
                    description: errMsg,
                  });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — don't write a failure to canvas.
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckTranscriptionStatus"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err: unknown) => {
          const errMsg = err instanceof Error ? err.message : "Unknown error";
          updateNodeData(node.id, {
            executionStatus: "failed",
            errorMessage: errMsg,
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            guardedToast.error(tx("nodeRun.transcriptionFailed"), { description: errMsg, ...walletOfferToastOptions(err, errMsg) });
          }
          reject(err);
        });
    });
  }

  if (runType === "image-to-text") {
    const imageUrl = inputs.imageUrl;
    if (!imageUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "image-to-text").data.label, "nodeRun.noImageInputFound"),
      );
      return Promise.reject(new Error("No image input"));
    }
    const itData = expectNodeOf(node, "image-to-text").data;
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedText: undefined,
    });

    setUserPromptTemplate(itData.customPrompt?.trim() || undefined);
    return imageToTextApi(
      imageUrl,
      itData.detailLevel || "detailed",
      applyPromptAffixes(inputs.prompt || itData.customPrompt, readPromptAffixes(itData), refMap) || undefined,
      ctx.userId,
      itData.llmModel,
      itData.reasoningEffort,
    )
      .then((result) => {
        const existingResults =
          nodeOf(
            useWorkflowStore.getState().nodes.find((n) => n.id === node.id),
            "image-to-text",
          )?.data.generatedResults ?? [];
        const newResult = {
          text: result.generatedText,
          jobId: result.jobId,
          timestamp: new Date().toISOString(),
        };
        const newResults = [...existingResults, newResult];
        updateNodeData(node.id, {
          executionStatus: "completed",
          generatedText: result.generatedText,
          generatedResults: newResults,
          activeResultIndex: newResults.length - 1,
          errorMessage: undefined,
        });
        guardedToast.success(tx("nodeRun.imageDescribedSuccessfully"));
        return result.generatedText ?? "";
      })
      .catch((err) => {
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: errMsg,
        });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.imageDescriptionFailed"), { description: errMsg, ...walletOfferToastOptions(err, errMsg) });
        throw err;
      });
  }

  if (runType === "describe-to-picker") {
    const imageUrl = inputs.imageUrl;
    if (!imageUrl) {
      toast.error(nodeRunError(expectNodeOf(node, "describe-to-picker").data.label, "nodeRun.noImageInputFound"));
      return Promise.reject(new Error("No image input"));
    }
    const targetPickers = pickerFanoutTargets(node.id, edges, nodes);
    if (targetPickers.length === 0) {
      toast.error(
        nodeRunError(expectNodeOf(node, "describe-to-picker").data.label, "nodeRun.connectAPickerNodeTo", { pickers: analyzablePickerHint(useLocaleStore.getState().locale) }),
      );
      return Promise.reject(new Error("No picker connected"));
    }
    const dpData = expectNodeOf(node, "describe-to-picker").data;
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, { ...RUN_START_RESET });
    return describeToPickerApi(imageUrl, targetPickers, ctx.userId, dpData.llmModel, dpData.instructions, dpData.reasoningEffort)
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          generatedPickerJson: result.pickerJson,
          generatedPickerRunId: result.jobId,
          generatedGaps: result.gaps,
          errorMessage: undefined,
        });
        guardedToast.success(tx("nodeRun.imageAnalyzed"));
        return JSON.stringify(result.pickerJson);
      })
      .catch((err) => {
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        updateNodeData(node.id, { executionStatus: "failed", errorMessage: errMsg });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.imageAnalysisFailed"), { description: errMsg, ...walletOfferToastOptions(err, errMsg) });
        throw err;
      });
  }

  if (runType === "llm-chat") {
    const chatData = expectNodeOf(node, "llm-chat").data;
    const { updateNodeData } = useWorkflowStore.getState();

    // Template-scoped reference-image guard (folded in from the former
    // ai-writer block). Only fan-out image templates (`requiresImageRef`)
    // need a connected image source — general text use (custom / no template)
    // runs without one.
    const template = getGenerateTextTemplate(chatData.templateId ?? "");
    if (template?.requiresImageRef) {
      const IMG_SRC_TYPES = new Set([
        "generate-image",
        "upload-image",
        "edit-image",
        "image-to-image",
        "modify-image",
        "upscale-image",
        "remove-background",
        "character",
        "object",
        "creature",
        "location",
        "face",
      ]);
      const chatEdges = edges.filter((e) => e.target === node.id);
      const hasImageSource = chatEdges.some((e) => {
        const src = nodes.find((n) => n.id === e.source);
        return src && IMG_SRC_TYPES.has(src.type ?? "");
      });
      if (!hasImageSource) {
        toast.error(
          nodeRunError(chatData.label, "nodeRun.connectAReferenceImageGenerate"),
        );
        return Promise.reject(new Error("No reference image connected"));
      }
    }

    // Typed-primary resolution of BOTH fields via the shared helper — identical
    // precedence + {Label} ref-resolution to the backend node-executor:
    //   userInput:    override (list fan-out) > typed data.userInput > wired prompt
    //   systemPrompt: typed data.systemPrompt > wired systemPrompt
    // NOTE: this intentionally makes overridePrompt (list fan-out per-item value)
    // beat a typed data.userInput — the old FE code let typed win. This matches
    // the backend + every other node type (override always wins).
    const { userInput, systemPrompt } = computeLlmChatFields(node.data as Record<string, unknown>, {
      override: overridePrompt,
      wiredUserInput: typeof inputs.prompt === "string" ? inputs.prompt : undefined,
      wiredSystemPrompt: typeof inputs.systemPrompt === "string" ? inputs.systemPrompt : undefined,
      refMap,
    });
    // Result-record metadata: the fan-out / wired value for this iteration
    // (independent of typed userInput) — preserved verbatim from before the
    // helper migration so the per-result `listValue` keeps its meaning.
    const listValue = overridePrompt || (typeof inputs.prompt === "string" && inputs.prompt.trim() ? inputs.prompt : undefined);

    if (!userInput?.trim()) {
      toast.error(nodeRunError(chatData.label, "nodeRun.noUserPromptProvided"));
      return Promise.reject(new Error("No user prompt"));
    }

    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedText: "",
      activeResultIndex: -1,
    });

    updateNodeData(node.id, {
      lastSystemPrompt: systemPrompt || "",
      lastUserPrompt: userInput,
    });

    setUserPromptTemplate(chatData.userInput?.trim() || undefined);
    return llmChatStream({
      userId: ctx.userId ?? "",
      systemPrompt: systemPrompt || "",
      userInput,
      referenceImageUrls: inputs.referenceImageUrls,
      referenceVideoUrls: inputs.referenceVideoUrls,
      referenceAudioUrls: inputs.referenceAudioUrls,
      // Documents are the node's own links: no node outputs one. Always sent:
      // on a model that reads none the route refuses them, never a silent drop.
      ...(chatData.referenceFileUrls?.length ? { referenceFileUrls: chatData.referenceFileUrls } : {}),
      temperature: chatData.temperature ?? 0.7,
      maxTokens: chatData.maxTokens ?? 2048,
      llmModel: chatData.llmModel,
      reasoningEffort: chatData.reasoningEffort,
      ...llmAdvancedParams(chatData as unknown as Record<string, unknown>),
      // Stop button → aborts this stream mid-flight (cancels the SSE fetch).
      signal: ctx.signal,
      onToken: (token) => {
        const fresh = useWorkflowStore
          .getState()
          .nodes.find((n) => n.id === node.id);
        const prev =
          nodeOf(fresh, "llm-chat")?.data.generatedText ?? "";
        updateNodeData(node.id, { generatedText: prev + token });
      },
    })
      .then((result) => {
        const existingResults =
          nodeOf(
            useWorkflowStore.getState().nodes.find((n) => n.id === node.id),
            "llm-chat",
          )?.data.generatedResults ?? [];
        const newResult = {
          text: result.generatedText,
          jobId: result.jobId,
          timestamp: new Date().toISOString(),
          systemPrompt: systemPrompt || "",
          userPrompt: userInput,
          listValue: listValue || undefined,
          runId: runId ?? "manual",
          // Record what actually produced this result so the node + execution
          // log can show the model and template per result (the config may
          // change between runs). Falls back to the llm-chat default model.
          model: chatData.llmModel || LLM_FEATURE_DEFAULTS["llm-chat"],
          templateId: chatData.templateId || "custom",
        };
        updateNodeData(node.id, {
          executionStatus: "completed",
          generatedText: result.generatedText,
          generatedItems: splitGeneratedItems(result.generatedText),
          generatedResults: [newResult, ...existingResults].slice(0, 10),
          activeResultIndex: 0,
          lastSystemPrompt: systemPrompt || "",
          lastUserPrompt: userInput,
        });
        guardedToast.success(tx("nodeRun.promptCompleted"));
        return result.generatedText ?? "";
      })
      .catch((err: Error) => {
        // User pressed Stop → the stream's fetch was aborted. Not a failure:
        // the Stop handler already restored the node (last result / idle), so
        // don't overwrite it with a "Failed" state or a toast.
        if (err?.name === "AbortError" || ctx.signal?.aborted) {
          return "";
        }
        // The streamed tokens must not stay behind as the node's output:
        // `extractNodeOutput` reads `generatedText` whatever the status, so a
        // cut-off answer (#1588) or any other mid-stream failure would still
        // reach a downstream "Run from here". Put back the last good result,
        // or nothing.
        const lastGood = nodeOf(
          useWorkflowStore.getState().nodes.find((n) => n.id === node.id),
          "llm-chat",
        )?.data.generatedResults?.[0];
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err.message || "Generate Text failed",
          generatedText: lastGood?.text ?? "",
          ...(lastGood ? { activeResultIndex: 0 } : {}),
        });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.promptFailed", { message: err.message }), ...walletOfferToastArgs(err));
        throw err;
      });
  }

  if (runType === "telegram-channel-feed") {
    const d = expectNodeOf(node, "telegram-channel-feed").data;
    const { updateNodeData } = useWorkflowStore.getState();
    const channel = (d.channel || inputs.prompt || "").trim();
    if (!channel) {
      const msg = "Telegram Channel Feed: set a public channel (e.g. @channelname)";
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
      guardedToast.error(msg);
      return Promise.reject(new Error(msg));
    }
    updateNodeData(node.id, { ...RUN_START_RESET });
    const workflowId = useWorkflowStore.getState().workflowId;
    return import("@/lib/api").then(({ telegramChannelFetchApi }) =>
      // The route owns the position (node_cursors): it reads and advances it
      // from the workflow + node ids this call carries. The editor's old
      // cursor rides as a one-shot seed until the node first runs statefully.
      telegramChannelFetchApi({ channel, sinceId: d.lastSeenId, limit: d.limit, mode: "poll", nodeId: node.id })
        .then((res) => {
          updateNodeData(node.id, {
            executionStatus: "completed",
            generatedText: res.text,
            generatedJson: res.posts,
            lastSeenId: res.cursor.stateful ? undefined : (res.latestId ?? undefined),
          });
          if (workflowId) {
            void Promise.all([import("@/lib/query-client"), import("@/lib/query-keys")]).then(([{ queryClient }, { queryKeys }]) =>
              queryClient.invalidateQueries?.({ queryKey: queryKeys.telegramFeed.cursor(workflowId, node.id) }),
            );
          }
          guardedToast.success(res.count > 0 ? tx("nodeRun.readNewPostS", { count: res.count }) : tx("nodeRun.noNewPosts"));
          return res.text ?? "";
        })
        .catch((err: Error) => {
          updateNodeData(node.id, { executionStatus: "failed", errorMessage: err.message || "Failed to read channel" });
          if (!promptCreditsShortfall(err, ctx)) guardedToast.error(err.message || tx("nodeRun.failedToReadChannel"), ...walletOfferToastArgs(err));
          throw err;
        }),
    );
  }

  if (runType === "collection-read") {
    const d = expectNodeOf(node, "collection-read").data;
    const { updateNodeData } = useWorkflowStore.getState();
    if (!d.collectionId) {
      const msg = nodeRunError(d.label, "nodeRun.collectionPickOne");
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
      guardedToast.error(msg);
      return Promise.reject(new Error(msg));
    }
    updateNodeData(node.id, { ...RUN_START_RESET });
    return import("@/lib/api").then(({ collectionReadApi }) =>
      collectionReadApi({
        collectionId: d.collectionId,
        windowAmount: d.windowAmount,
        windowUnit: d.windowUnit,
        limit: d.limit,
        order: d.order,
        textFormat: d.textFormat,
        usage: d.usage,
        nodeId: node.id,
      })
        .then((res) => {
          updateNodeData(node.id, {
            executionStatus: "completed",
            generatedJson: res.records,
            generatedText: res.text,
          });
          guardedToast.success(
            res.count === 0 ? tx("nodeRun.collectionNone") : res.count === 1 ? tx("nodeRun.collectionReadOne") : tx("nodeRun.collectionRead", { count: res.count }),
          );
          return res.text ?? "";
        })
        .catch((err: Error) => {
          updateNodeData(node.id, { executionStatus: "failed", errorMessage: err.message || tx("nodeRun.collectionReadFailed") });
          if (!promptCreditsShortfall(err, ctx)) guardedToast.error(err.message || tx("nodeRun.collectionReadFailed"), ...walletOfferToastArgs(err));
          throw err;
        }),
    );
  }

  if (runType === "inspiration-read" || runType === "competitor-read") {
    const isCompetitor = runType === "competitor-read";
    const d = expectNodeOf(node, "inspiration-read", "competitor-read").data;
    const { updateNodeData } = useWorkflowStore.getState();
    const competitorId = isCompetitor ? (d as CompetitorReadData).competitorId : "";
    if (isCompetitor && !competitorId) {
      const msg = nodeRunError(d.label, "nodeRun.competitorPickOne");
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
      guardedToast.error(msg);
      return Promise.reject(new Error(msg));
    }
    updateNodeData(node.id, { ...RUN_START_RESET });
    const period = {
      period: d.period,
      windowAmount: d.windowAmount,
      windowUnit: d.windowUnit,
      day: d.day,
      timezone: d.timezone,
      limit: d.limit,
      order: d.order,
      platform: d.platform,
      nodeId: node.id,
    };
    return import("@/lib/api").then(({ inspirationReadApi, competitorReadApi }) =>
      (isCompetitor
        ? competitorReadApi({ ...period, competitorId, role: (d as CompetitorReadData).role })
        : inspirationReadApi({ ...period, tag: (d as InspirationReadData).tag }))
        .then((res) => {
          // An empty read writes [] — the card says "no posts" instead of keeping the last run's.
          // A read that did not complete answers with the job alone: nothing to show.
          const posts = Array.isArray(res.posts) ? res.posts : [];
          updateNodeData(node.id, {
            executionStatus: "completed",
            generatedJson: posts,
            generatedText: res.text ?? "",
          });
          guardedToast.success(
            posts.length === 0 ? tx("nodeRun.readerNone") : posts.length === 1 ? tx("nodeRun.readerReadOne") : tx("nodeRun.readerRead", { count: posts.length }),
          );
          return res.text ?? "";
        })
        .catch((err: Error) => {
          updateNodeData(node.id, { executionStatus: "failed", errorMessage: err.message || tx("nodeRun.readerReadFailed") });
          if (!promptCreditsShortfall(err, ctx)) guardedToast.error(err.message || tx("nodeRun.readerReadFailed"), ...walletOfferToastArgs(err));
          throw err;
        }),
    );
  }

  if (runType === "collection-write") {
    const d = expectNodeOf(node, "collection-write").data;
    const { updateNodeData } = useWorkflowStore.getState();
    if (!d.collectionId) {
      const msg = nodeRunError(d.label, "nodeRun.collectionPickOne");
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
      guardedToast.error(msg);
      return Promise.reject(new Error(msg));
    }
    // The item: what reached `in` (JSON text from a json wire, or plain text);
    // the picture and the video wired in ride along as links.
    const item = overridePrompt ?? inputs.prompt;
    // Only a real address rides along as a medium — the wires, and a list row
    // the fan-out read as a media link (mirrors the server's body builder).
    const media: Array<{ type: "image" | "video"; url: string }> = [];
    if (isCollectionUrl(inputs.imageUrl)) media.push({ type: "image", url: inputs.imageUrl });
    if (isCollectionUrl(inputs.videoUrl)) media.push({ type: "video", url: inputs.videoUrl });
    if (isCollectionUrl(overrideMediaUrl) && !media.some((m) => m.url === overrideMediaUrl)) {
      media.push({ type: /\.(mp4|mov|webm)(\?|$)/i.test(overrideMediaUrl) ? "video" : "image", url: overrideMediaUrl });
    }
    const field = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
    // A `{Node}` reference TYPED into one of the four fields resolves to that
    // node's output, as in a caption: `{name || fallback}` gives the fallback
    // when the node has nothing, and an unknown name stays as typed. A value a
    // field mapping wrote is upstream data and is sent untouched: only a field
    // still equal to what the author typed is resolved (#1890). The shared
    // resolver runs even when no upstream node produced anything, so the
    // fallback still applies (resolveTextRefs would skip an empty map). Mirror
    // of the server's body builder (node-executor.ts, collection-write).
    // A resolved value can be far longer than what was typed, so it is held to
    // the route's limit (fitCollectionField, the rule the server applies too).
    const typedField = (key: "title" | "text" | "link" | "dedupeKey") => {
      const value = field(d[key]);
      if (value === undefined || authoredData[key] !== d[key]) return value;
      const resolved = field(resolveNodeRefs(value, refMap));
      return resolved === undefined || resolved === value ? resolved : fitCollectionField(key, resolved);
    };
    updateNodeData(node.id, { ...RUN_START_RESET });
    return import("@/lib/api").then(({ collectionWriteApi }) =>
      collectionWriteApi({
        collectionId: d.collectionId,
        item,
        title: typedField("title"),
        text: typedField("text"),
        link: typedField("link"),
        dedupeKey: typedField("dedupeKey"),
        media,
        markSourceUsed: d.markSourceUsed === true,
        nodeId: node.id,
      })
        .then((res) => {
          const headline = collectionRecordHeadline(res.record);
          updateNodeData(node.id, {
            executionStatus: "completed",
            generatedJson: res.record,
            generatedText: headline,
            lastOutcome: res.outcome,
            lastEvicted: res.evicted,
          });
          // A replay IS the record saved (the same write answered twice); only a duplicate key is "not saved twice".
          guardedToast.success(
            res.outcome === "duplicate"
              ? tx("nodeRun.collectionDuplicate", { name: res.collection.name })
              : tx("nodeRun.collectionSaved", { name: res.collection.name }),
          );
          return JSON.stringify(res.record);
        })
        .catch((err: Error) => {
          updateNodeData(node.id, { executionStatus: "failed", errorMessage: err.message || tx("nodeRun.collectionWriteFailed") });
          if (!promptCreditsShortfall(err, ctx)) guardedToast.error(err.message || tx("nodeRun.collectionWriteFailed"), ...walletOfferToastArgs(err));
          throw err;
        }),
    );
  }

  if (runType === "instagram-scrape") {
    const d = expectNodeOf(node, "instagram-scrape").data;
    const { updateNodeData } = useWorkflowStore.getState();
    const { edges: liveEdges } = runGraph();
    const mode = instagramScrapeMode(d.mode);
    const own = splitInstagramTargets(d.targets, mode);
    const targets = own.length > 0 ? own : splitInstagramTargets(inputs.prompt, mode);
    if (targets.length === 0) {
      const message = tx(mode === "post" ? "cfgext.igPostLinksNeeded" : "cfgext.igTargetsNeeded");
      updateNodeData(node.id, applyInstagramScrapeFailure(message));
      guardedToast.error(message);
      throw new Error(message);
    }
    const videoWired = liveEdges.some((e) => e.source === node.id && e.sourceHandle === "video");
    updateNodeData(node.id, instagramScrapeRunStartPatch(d));
    setUserPromptTemplate(undefined);
    let instagramJobId = "";
    return instagramScrape({
      mode,
      targets,
      count: d.count,
      period: d.period,
      formats: Array.isArray(d.formats) ? d.formats : undefined,
      // No featuredIndex: a run features its FIRST result, and the node resets
      // its featured item to 0 on completion. Sending the saved index made the
      // route feature (and copy the video of) another item than the node shows.
      ingestVideo: videoWired,
      ingestAllVideos: d.ingestAllVideos === true ? true : undefined,
      analyze: d.analyze === true ? true : undefined,
      analysisModel: typeof d.analysisModel === "string" && d.analysisModel ? d.analysisModel : undefined,
      analysisFocus: typeof d.analysisFocus === "string" && d.analysisFocus.trim() ? d.analysisFocus : undefined,
    })
      // The scrape runs past the ~100s edge timeout, so the route answers with a
      // job id and finishes server-side; poll it to completion here.
      .then(({ jobId }) => {
        instagramJobId = jobId;
        return pollScrapeJobOutput(jobId, node.id, { signal: ctx.signal, budgetMs: SCRAPE_POLL_BUDGET_MS });
      })
      .then((output) => {
        const json = output.json;
        // scrapeResultPatch = applyInstagramScrapeResult + the job the payload
        // came from; without that stamp a later reload cannot tell this result
        // is already on the node, and re-applying it resets the featured post.
        const patch = scrapeResultPatch("instagram-scrape", json, instagramJobId) ?? applyInstagramScrapeResult(json);
        updateNodeData(node.id, patch);
        guardedToast.success(patch.lastRunOutcome === "empty" ? tx("nodeRun.instagramCompleted0Posts") : tx("nodeRun.instagramCompleted"));
        return json === undefined ? "" : JSON.stringify(json);
      })
      .catch((err: Error) => {
        // Stop → the poll was aborted; the central Stop handler already restored
        // the node, so don't overwrite it with a failure (mirrors llm-chat).
        if (err?.name === "AbortError" || ctx.signal?.aborted) return "";
        updateNodeData(node.id, { ...applyInstagramScrapeFailure(err.message || "Scrape failed"), ...caughtErrorWords(err) });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.instagramFailed", { message: err.message }), ...walletOfferToastArgs(err));
        throw err;
      });
  }

  if (runType === "social-search") {
    const d = expectNodeOf(node, "social-search").data;
    const { updateNodeData } = useWorkflowStore.getState();
    // ONE request builder with the workflow orchestrator: the wired text (a
    // Text node, a List item) is the query when there is one.
    const request = socialSearchRequestFromNode(d, inputs.prompt);
    if (!request.query) {
      const message = tx("social.queryNeeded");
      updateNodeData(node.id, applySocialSearchFailure(message));
      guardedToast.error(message);
      throw new Error(message);
    }
    updateNodeData(node.id, socialSearchRunStartPatch(d));
    setUserPromptTemplate(undefined);
    let searchJobId = "";
    return socialSearch(request)
      // The search runs in a worker (an X search can take two minutes), so the
      // route answers with a job id; poll it to completion here.
      .then(({ jobId }) => {
        searchJobId = jobId;
        return pollScrapeJobOutput(jobId, node.id, { signal: ctx.signal });
      })
      .then((output) => {
        // The LIVE data: "how many to pass on" may have changed while it ran.
        const live = useWorkflowStore.getState().nodes.find((n) => n.id === node.id)?.data as Record<string, unknown> | undefined;
        const patch = scrapeResultPatch("social-search", output.json, searchJobId, live ?? d) ?? applySocialSearchResult(output.json, d);
        const warnings = Array.isArray(output.warnings) ? (output.warnings as unknown[]).filter((w): w is string => typeof w === "string") : [];
        updateNodeData(node.id, { ...patch, searchWarnings: warnings.length ? warnings : undefined });
        const found = typeof patch.lastRunCount === "number" ? patch.lastRunCount : 0;
        guardedToast.success(
          found === 0 ? tx("nodeRun.socialSearchCompleted0") : found === 1 ? tx("nodeRun.socialSearchCompletedOne") : tx("nodeRun.socialSearchCompleted", { count: found }),
        );
        const chosen = Array.isArray(patch.generatedJson) ? patch.generatedJson : (d.generatedJson ?? []);
        return JSON.stringify(chosen);
      })
      .catch((err: Error) => {
        // Stop → the poll was aborted; the central Stop handler already restored
        // the node, so don't overwrite it with a failure (mirrors instagram-scrape).
        if (err?.name === "AbortError" || ctx.signal?.aborted) return "";
        updateNodeData(node.id, { ...applySocialSearchFailure(err.message || tx("node.scrapeFailed")), ...caughtErrorWords(err) });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.socialSearchFailed", { message: err.message }), ...walletOfferToastArgs(err));
        throw err;
      });
  }

  if (runType === "meta-ads-scrape") {
    const d = expectNodeOf(node, "meta-ads-scrape").data;
    const { updateNodeData } = useWorkflowStore.getState();
    const { edges: liveEdges } = runGraph();
    // Advertiser mode with no picks AND no upstream name would reach the route
    // as an empty page list — a 400 about a field the user never saw. Say the
    // real thing here, before any request. An upstream `in` name is fine: the
    // route resolves it to a Page at run time.
    if (
      metaAdsNodeMode(d.mode) === "advertiser" &&
      metaAdsAdvertisersFrom(d.advertisers).length === 0 &&
      splitMetaAdsAdvertiserNames(inputs.prompt).length === 0
    ) {
      const message = tx("cfgext.metaAdsAdvertiserNeeded");
      updateNodeData(node.id, applyMetaAdsScrapeFailure(message));
      guardedToast.error(message);
      throw new Error(message);
    }
    const videoWired = liveEdges.some((e) => e.source === node.id && e.sourceHandle === "video");
    const params = buildMetaAdsScrapeParams(d, inputs.prompt, { videoWired });

    updateNodeData(node.id, metaAdsScrapeRunStartPatch(d));

    setUserPromptTemplate(undefined);
    let metaAdsJobId = "";
    return metaAdsScrape(params)
      // The scrape, the media copy and the analysis run past the ~100 s edge
      // timeout, so the route answers with a job id and finishes server-side;
      // poll it here (same contract as web-scrape and instagram-scrape).
      .then(({ jobId }) => {
        metaAdsJobId = jobId;
        return pollScrapeJobOutput(jobId, node.id, { signal: ctx.signal, budgetMs: SCRAPE_POLL_BUDGET_MS });
      })
      .then((output) => {
        const json = output.json;
        // Same #765 contract as Web Scrape: an empty run records the outcome
        // and KEEPS the previous good payload; the chain gets THIS run's output.
        const patch = scrapeResultPatch("meta-ads-scrape", json, metaAdsJobId) ?? applyMetaAdsScrapeResult(json);
        updateNodeData(node.id, patch);
        guardedToast.success(
          patch.lastRunOutcome === "empty" ? tx("nodeRun.metaAdsCompleted0Ads") : tx("nodeRun.metaAdsCompleted"),
        );
        return json === undefined ? "" : JSON.stringify(json);
      })
      .catch((err: Error) => {
        // Stop → the poll was aborted; the central Stop handler already restored
        // the node, so don't overwrite it with a failure (mirrors instagram-scrape).
        if (err?.name === "AbortError" || ctx.signal?.aborted) return "";
        updateNodeData(node.id, { ...applyMetaAdsScrapeFailure(err.message || "Scrape failed"), ...caughtErrorWords(err) });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.metaAdsFailed", { message: err.message }), ...walletOfferToastArgs(err));
        throw err;
      });
  }

  // Site Capture: the route answers with a job id and the run polls it (site-capture-execute.ts).
  if (runType === "site-capture") {
    setUserPromptTemplate(undefined);
    return executeSiteCapture(node, inputs, ctx);
  }

  if (runType === "web-scrape") {
    const d = expectNodeOf(node, "web-scrape").data;
    const { updateNodeData } = useWorkflowStore.getState();
    const upstream = inputs.prompt;
    const params = buildWebScrapeParams(d, upstream);

    updateNodeData(node.id, webScrapeRunStartPatch(d));

    setUserPromptTemplate(undefined);
    let scrapeJobId = "";
    return webScrape(params)
      // A site crawl runs for minutes — past the ~100 s edge timeout — so the
      // route answers with a job id and finishes server-side; poll it here.
      .then(({ jobId }) => {
        scrapeJobId = jobId;
        return pollScrapeJobOutput(jobId, node.id, { signal: ctx.signal, budgetMs: SCRAPE_POLL_BUDGET_MS });
      })
      .then((output) => {
        const json = output.json;
        // #765: the patch records success/empty and KEEPS the previous good
        // payload on an empty run — the incident was an empty rerun silently
        // destroying 20 real results. The chain still receives THIS run's
        // actual output below (honest for the executing graph); only the
        // stored node payload is protected.
        const patch = scrapeResultPatch("web-scrape", json, scrapeJobId) ?? applyWebScrapeResult(json);
        updateNodeData(node.id, patch);
        guardedToast.success(
          patch.lastRunOutcome === "empty" ? tx("nodeRun.webScrapeCompleted0Results") : tx("nodeRun.webScrapeCompleted"),
        );
        // Return stringified JSON for callers that expect a string — same coercion
        // getPrimaryOutput uses on the backend.
        return json === undefined ? "" : JSON.stringify(json);
      })
      .catch((err: Error) => {
        // Stop → the poll was aborted; the central Stop handler already restored
        // the node, so don't overwrite it with a failure (mirrors instagram-scrape).
        if (err?.name === "AbortError" || ctx.signal?.aborted) return "";
        // Failed runs record the outcome but never touch generatedJson.
        updateNodeData(node.id, { ...applyWebScrapeFailure(err.message || "Scrape failed"), ...caughtErrorWords(err) });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.webScrapeFailed", { message: err.message }), ...walletOfferToastArgs(err));
        throw err;
      });
  }

  if (runType === "lip-sync") {
    const lsData = expectNodeOf(node, "lip-sync").data;
    const lsProvider = lsData.provider || "kling-avatar";

    // Resolve image URL (for image-input providers)
    let imageUrl: string | undefined = overrideMediaUrl;
    if (!imageUrl && lsData.selectedImageNodeId) {
      const imageNode = nodes.find(
        (n) => n.id === lsData.selectedImageNodeId,
      );
      if (imageNode) {
        imageUrl = extractNodeOutput(imageNode);
      }
    }
    if (!imageUrl) {
      imageUrl = inputs.imageUrl;
    }

    // Resolve video URL (for video-input providers)
    let videoUrl: string | undefined;
    if (lsData.selectedVideoNodeId) {
      const videoNode = nodes.find(
        (n) => n.id === lsData.selectedVideoNodeId,
      );
      if (videoNode) {
        videoUrl = extractNodeOutput(videoNode);
      }
    }
    if (!videoUrl) {
      videoUrl = inputs.videoUrl;
    }

    // Resolve audio URL
    let audioUrl: string | undefined;
    if (lsData.selectedAudioNodeId) {
      const audioNode = nodes.find(
        (n) => n.id === lsData.selectedAudioNodeId,
      );
      if (audioNode) {
        audioUrl = extractNodeOutput(audioNode);
      }
    }
    if (!audioUrl) {
      audioUrl = inputs.audioUrl;
    }

    // Validate required inputs based on provider
    const needsVideo = VIDEO_INPUT_LIP_SYNC_PROVIDERS.has(lsProvider as never);
    const needsImage = !needsVideo && !FLEXIBLE_INPUT_LIP_SYNC_PROVIDERS.has(lsProvider as never);
    const faceUrl = videoUrl || imageUrl;

    if (needsVideo && !videoUrl) {
      toast.error(nodeRunError(lsData.label, "nodeRun.requiresAVideoInput", { provider: lsProvider }));
      return Promise.reject(new Error("No video input"));
    }
    if (needsImage && !imageUrl) {
      toast.error(nodeRunError(lsData.label, "nodeRun.noPortraitImageFound"));
      return Promise.reject(new Error("No portrait image"));
    }
    if (!faceUrl) {
      toast.error(nodeRunError(lsData.label, "nodeRun.noImageOrVideoInput"));
      return Promise.reject(new Error("No face input"));
    }
    if (!audioUrl) {
      toast.error(nodeRunError(lsData.label, "nodeRun.noAudioTrackFound"));
      return Promise.reject(new Error("No audio track"));
    }

    setUserPromptTemplate(lsData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      async () => {
        // Probe the audio duration so kling-avatar(-pro) gets per-second
        // pricing instead of the worst-case 5-min reservation. Use the
        // cached value on node data if present; otherwise probe via
        // HTMLAudioElement metadata and persist the result.
        let audioDurationSec: number | undefined = typeof lsData.audioDurationSec === "number"
          ? lsData.audioDurationSec
          : undefined;
        if (audioDurationSec === undefined && audioUrl) {
          audioDurationSec = await probeAudioDuration(audioUrl);
          if (audioDurationSec !== undefined) {
            useWorkflowStore.getState().updateNodeData(node.id, { audioDurationSec });
          }
        }
        return lipSyncApi(
          needsVideo ? undefined : (imageUrl || undefined),
          audioUrl!,
          applyPromptAffixes(lsData.prompt, readPromptAffixes(lsData), refMap) || (lsData.provider === "longcat-avatar-1-6" ? undefined : "A person talking naturally"),
          lsData.provider || undefined,
          lsData.resolution || undefined,
          ctx.userId,
          {
            videoUrl: videoUrl || undefined,
            audioDurationSec,
            guidanceScale: lsData.guidanceScale,
            inferenceSteps: lsData.inferenceSteps,
            seed: lsData.seed,
            fastMode: lsData.fastMode,
            pads: lsData.pads,
            smooth: lsData.smooth,
            fps: lsData.fps,
            resizeFactor: lsData.resizeFactor,
            enhancer: lsData.enhancer,
            preprocess: lsData.preprocess,
            still: lsData.still,
            poseStyle: lsData.poseStyle,
            expressionScale: lsData.expressionScale,
            enableDynamicDuration: lsData.enableDynamicDuration,
            disableMusicTrack: lsData.disableMusicTrack,
            enableSpeechEnhancement: lsData.enableSpeechEnhancement,
            syncMode: lsData.syncMode,
            temperature: lsData.temperature,
            activeSpeaker: lsData.activeSpeaker,
            // Volcengine video-to-video dubbing
            mode: lsData.mode,
            separateVocal: lsData.separateVocal,
            openScenedet: lsData.openScenedet,
            alignAudio: lsData.alignAudio,
            alignAudioReverse: lsData.alignAudioReverse,
            templStartSeconds: lsData.templStartSeconds,
          },
        );
      },
      "generatedVideoUrl",
      "Lip Sync",
      ctx,
    );
  }

  if (runType === "speech-to-video") {
    const s2vData = expectNodeOf(node, "speech-to-video").data;

    let imageUrl: string | undefined = overrideMediaUrl;
    if (!imageUrl && s2vData.selectedImageNodeId) {
      const imageNode = nodes.find(
        (n) => n.id === s2vData.selectedImageNodeId,
      );
      if (imageNode) {
        imageUrl = extractNodeOutput(imageNode);
      }
    }
    if (!imageUrl) {
      imageUrl = inputs.imageUrl;
    }

    let audioUrl: string | undefined;
    if (s2vData.selectedAudioNodeId) {
      const audioNode = nodes.find(
        (n) => n.id === s2vData.selectedAudioNodeId,
      );
      if (audioNode) {
        audioUrl = extractNodeOutput(audioNode);
      }
    }
    if (!audioUrl) {
      audioUrl = inputs.audioUrl;
    }

    // Manual wins — see gen-image note above.
    let prompt: string = promptOf("speech-to-video");

    if (!imageUrl) {
      toast.error(nodeRunError(s2vData.label, "nodeRun.noImageInputFound"));
      return Promise.reject(new Error("No image input"));
    }
    if (!audioUrl) {
      toast.error(nodeRunError(s2vData.label, "nodeRun.noAudioTrackFound"));
      return Promise.reject(new Error("No audio track"));
    }
    if (!prompt) {
      toast.error(nodeRunError(s2vData.label, "nodeRun.noPromptProvided"));
      return Promise.reject(new Error("No prompt"));
    }
    {
      const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, { surface: "video" });
      if (cinematographyHints.length > 0) {
        prompt = appendPromptHints(prompt, cinematographyHints);
      }
    }
    {
      const identityClause = collectIdentityLockClause(node.id, nodes, edges);
      if (identityClause) prompt = `${prompt} ${identityClause}`;
    }

    // The clip the node shows and is priced on: a saved size, frame count, frame
    // rate or step count the model does not take goes out as the one it renders,
    // as in a workflow run, never as a value the request is refused for.
    const clip = speechToVideoRun({ resolution: s2vData.resolution, numFrames: s2vData.numFrames, fps: s2vData.fps, inferenceSteps: s2vData.inferenceSteps });
    setUserPromptTemplate(s2vData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        speechToVideoApi({
          imageUrl: imageUrl!,
          audioUrl: audioUrl!,
          prompt,
          resolution: clip.resolution,
          negativePrompt: s2vData.negativePrompt || undefined,
          // A stored 0 counts as a value: guidance and shift start there, a
          // frame count, frame rate or step count goes out as the lowest the model takes.
          seed: s2vData.seed ?? undefined,
          numFrames: s2vData.numFrames == null ? undefined : clip.numFrames,
          fps: s2vData.fps == null ? undefined : clip.fps,
          inferenceSteps: clip.inferenceSteps,
          guidanceScale: s2vData.guidanceScale ?? undefined,
          shift: s2vData.shift ?? undefined,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Speech to Video",
      ctx,
    );
  }

  if (runType === "ai-avatar") {
    const aaData = expectNodeOf(node, "ai-avatar").data;

    // Resolve script: wired upstream text takes priority, then node data.
    // Do NOT fold any cinematography/identity hints here — the script is
    // verbatim TTS input and must never contain cinematography prose.
    const script =
      (inputs.script as string | undefined)?.trim() ||
      aaData.script?.trim() ||
      undefined;

    // Resolve audio: wired upstream audio (audio mode).
    const audioUrl =
      (inputs.audioUrl as string | undefined) ||
      aaData.audioUrl ||
      undefined;

    // Resolve source image (image-source mode): wired upstream image takes
    // priority, then node data.
    const avatarSource = aaData.avatarSource ?? "avatar";
    const imageUrl =
      (inputs.imageUrl as string | undefined) ||
      aaData.imageUrl ||
      undefined;

    // Mode-conditional validation
    const speechMode = aaData.speechMode ?? "text";
    if (speechMode === "text") {
      if (!script) {
        toast.error(nodeRunError(aaData.label, "nodeRun.scriptIsRequiredInText"));
        return Promise.reject(new Error("No script"));
      }
      if (!aaData.voiceId) {
        toast.error(nodeRunError(aaData.label, "nodeRun.aVoiceMustBeSelected"));
        return Promise.reject(new Error("No voice"));
      }
    } else {
      if (!audioUrl) {
        toast.error(nodeRunError(aaData.label, "nodeRun.noAudioFoundWireAn"));
        return Promise.reject(new Error("No audio"));
      }
    }

    // Source-conditional validation: avatar mode needs an avatar; image mode
    // needs a source image (wired or uploaded).
    if (avatarSource === "image") {
      if (!imageUrl) {
        toast.error(nodeRunError(aaData.label, "nodeRun.noSourceImageFoundWire"));
        return Promise.reject(new Error("No image"));
      }
    } else if (!aaData.avatarId) {
      toast.error(nodeRunError(aaData.label, "nodeRun.anAvatarMustBeSelected"));
      return Promise.reject(new Error("No avatar"));
    }

    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        runAiAvatar({
          avatarSource,
          // Only send avatarId in avatar mode. In image mode aaData.avatarId is
          // typically "" (default when no avatar was ever picked); the route's
          // Zod schema is `avatarId: z.string().min(1).optional()`, so "" fails
          // validation. Gate it the same way imageUrl is gated below.
          avatarId:    avatarSource === "image" ? undefined : aaData.avatarId,
          imageUrl:    avatarSource === "image" ? imageUrl : undefined,
          speechMode,
          engine:      aaData.engine ?? "avatar-iv",
          resolution:  aaData.resolution ?? "720p",
          aspectRatio: aaData.aspectRatio ?? "16:9",
          caption:     aaData.caption ?? false,
          // Text mode
          script:      speechMode === "text" ? script : undefined,
          voiceId:     speechMode === "text" ? aaData.voiceId : undefined,
          voiceSpeed:  speechMode === "text" ? (aaData.voiceSpeed ?? 1) : undefined,
          // Text-mode voice tuning (only sent in text mode)
          pitch:       speechMode === "text" ? aaData.pitch : undefined,
          volume:      speechMode === "text" ? aaData.volume : undefined,
          locale:      speechMode === "text" ? aaData.locale : undefined,
          ttsEngine:   speechMode === "text" ? aaData.ttsEngine : undefined,
          // Audio mode
          audioUrl:    speechMode === "audio" ? audioUrl : undefined,
          // Video tuning (both modes)
          background:       aaData.background,
          removeBackground: aaData.removeBackground,
          motionPrompt:     aaData.motionPrompt,
          expressiveness:   aaData.expressiveness,
          fit:              aaData.fit,
          outputFormat:     aaData.outputFormat,
          captionStyle:     aaData.captionStyle,
          userId:      ctx.userId,
        }),
      "generatedVideoUrl",
      "AI Avatar",
      ctx,
      // Surface the backend's non-fatal notice (e.g. audio auto-trimmed to the
      // 600s cap) onto the result + node data so the node can show a banner.
      (od) => {
        const warningMessage = od.warningMessage as string | undefined;
        return warningMessage ? { warningMessage } : {};
      },
    );
  }

  if (runType === "cinematic-avatar") {
    const caData = expectNodeOf(node, "cinematic-avatar").data;

    // Generative prompt (unlike ai-avatar's verbatim script): manual wins, then
    // {Label} ref resolution, then wired upstream prompt — mirrors speech-to-video.
    let prompt: string = promptOf("cinematic-avatar");

    // Fold in cinematography hints + identity-lock clause from connected pickers
    // / refs, same as the other generative video nodes.
    {
      const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, { surface: "video" });
      if (cinematographyHints.length > 0) {
        prompt = appendPromptHints(prompt, cinematographyHints);
      }
    }
    {
      const identityClause = collectIdentityLockClause(node.id, nodes, edges);
      if (identityClause) prompt = `${prompt} ${identityClause}`;
    }

    if (!prompt) {
      toast.error(nodeRunError(caData.label, "nodeRun.noPromptProvided"));
      return Promise.reject(new Error("No prompt"));
    }

    const avatarLooks = caData.avatarLooks ?? [];
    if (avatarLooks.length < 1 || avatarLooks.length > 3) {
      toast.error(nodeRunError(caData.label, "nodeRun.select13AvatarLooks"));
      return Promise.reject(new Error("Invalid avatar looks"));
    }

    // Assemble the optional references array from the resolved reference handle
    // inputs (ref-video/ref-audio/ref-image → refVideoUrl/refAudioUrl/refImageUrl,
    // one upstream producer per handle). Duplicate urls are dropped. Empty →
    // references omitted. Caps (≤3 videos, ≤9 images) are enforced backend-side.
    const references: Array<{ type: "video" | "image" | "audio"; url: string }> = [];
    const seenRefUrls = new Set<string>();
    const pushRef = (type: "video" | "image" | "audio", url: string | undefined) => {
      if (!url || seenRefUrls.has(url)) return;
      seenRefUrls.add(url);
      references.push({ type, url });
    };
    pushRef("video", inputs.refVideoUrl);
    pushRef("audio", inputs.refAudioUrl);
    pushRef("image", inputs.refImageUrl);

    setUserPromptTemplate(caData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        runCinematicAvatar({
          prompt,
          avatarLooks,
          duration: caData.autoDuration ? undefined : caData.duration,
          autoDuration: caData.autoDuration,
          aspectRatio: caData.aspectRatio ?? "16:9",
          resolution: caData.resolution ?? "720p",
          enhancePrompt: caData.enhancePrompt,
          references: references.length > 0 ? references : undefined,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Cinematic Avatar",
      ctx,
    );
  }

  if (runType === "motion-transfer") {
    const mtData = node.data as unknown as MotionTransferData;

    // Use resolved inputs from resolveNodeInputs (covers all image/video source types)
    const imageUrl = inputs.imageUrl;
    const videoUrl = inputs.videoUrl;

    if (!imageUrl) {
      toast.error(
        nodeRunError(mtData.label, "nodeRun.noCharacterImageFoundConnect"),
      );
      return Promise.reject(new Error("No character image"));
    }
    if (!videoUrl) {
      toast.error(
        nodeRunError(mtData.label, "nodeRun.noMotionVideoFoundConnect"),
      );
      return Promise.reject(new Error("No motion video"));
    }

    setUserPromptTemplate(mtData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        motionTransferApi(
          imageUrl!,
          videoUrl!,
          applyPromptAffixes(inputs.prompt || mtData.prompt, readPromptAffixes(mtData), refMap) || undefined,
          mtData.characterOrientation || undefined,
          mtData.resolution || undefined,
          ctx.userId,
          mtData.provider || undefined,
          mtData.backgroundSource || undefined,
          mtData.videoDuration || undefined,
          inputs.negativePrompt || mtData.negativePrompt || undefined,
        ),
      "generatedVideoUrl",
      "Motion Transfer",
      ctx,
    );
  }

  if (runType === "video-upscale") {
    const vuData = node.data as unknown as VideoUpscaleData;
    const provider = vuData.provider || "topaz";

    // Seedance 2.5 HD re-renders a Seedance 2.5 DRAFT by its task id; the server
    // checks the draft (owner, model, draft flag, completed) and prices it by
    // the draft's own length, at the size it finishes at: 1080p, or 4K when the
    // node asks for it (decided 2026-12-19). Only a 4K finish names its size,
    // so a 1080p request is the one it always was; a Kling 4.5 Preview HD
    // finish has one size and never sends one.
    if (isDraftFinalizeProvider(provider)) {
      const kieTaskId = resolveUpstreamKieTaskId(node.id, vuData as unknown as Record<string, unknown>);
      if (!kieTaskId) {
        toast.error(nodeRunError(vuData.label, provider === "kling-4-5-preview-hd" ? "vidcfg.klingPreviewDraftHelp" : "nodeRun.seedanceDraftFinalizeOnlyWorksOn"));
        return Promise.reject(new Error("No kieTaskId"));
      }
      const fourK = seedanceFinalizeResolutionOfNode(vuData as unknown as Record<string, unknown>) === "4k";
      setUserPromptTemplate(undefined);
      return runProcessingNode(
        node.id,
        () => videoUpscaleApi(fourK ? { userId: ctx.userId, provider, kieTaskId, targetResolution: "4k" } : { userId: ctx.userId, provider, kieTaskId }),
        "generatedVideoUrl",
        "Upscale Video",
        ctx,
      );
    }

    if (provider === "veo-1080p" || provider === "veo-4k") {
      const kieTaskId = resolveUpstreamKieTaskId(node.id, vuData as unknown as Record<string, unknown>);
      if (!kieTaskId) {
        // VEO upscale re-renders KIE's own VEO task — a URL (uploaded or any other
        // video) cannot feed it. Say what to do, not what is missing (2026-09-09).
        toast.error(nodeRunError(vuData.label, "nodeRun.veoUpscaleOnlyWorksOn"));
        return Promise.reject(new Error("No kieTaskId"));
      }

      setUserPromptTemplate(undefined);
      return runProcessingNode(
        node.id,
        () => videoUpscaleApi({ userId: ctx.userId, provider, kieTaskId }),
        "generatedVideoUrl",
        "Upscale Video",
        ctx,
      );
    }

    // Nodaro Video Upscale - requires videoUrl; the tier the node is set to
    // (a value it does not take is its 1080p, as the server reads it). It has
    // no frame rate or factor. The server measures the clip and refuses one
    // past 60 s / 50 MB, or where it is not offered, before anything is held.
    if (provider === NODARO_VIDEO_UPSCALE_PROVIDER) {
      const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
      if (!videoUrl) {
        toast.error(nodeRunError(vuData.label, "nodeRun.noVideoInputFound"));
        return Promise.reject(new Error("No video input"));
      }
      setUserPromptTemplate(undefined);
      return runProcessingNode(
        node.id,
        () => {
          // Only a mode the node stores EXPLICITLY is sent: an unset node
          // reaches the server with no mode, so the server decides it from the
          // measured clip (Transparent, else Sharp where Transparent cannot
          // serve it) — the rule the node's estimate reads too. The tier is
          // read with the mode the node is set to (unset = transparent, which
          // keeps a 720p; the server coerces it if it falls back to Sharp).
          const explicitMode = isNodaroVideoUpscaleMode(vuData.mode) ? vuData.mode : undefined
          return videoUpscaleApi({
            videoUrl,
            ...(explicitMode ? { mode: explicitMode } : {}),
            targetResolution: nodaroVideoUpscaleModeTierOf(nodaroVideoUpscaleModeOf(vuData.mode), vuData.targetResolution),
            userId: ctx.userId,
            provider,
          })
        },
        "generatedVideoUrl",
        "Upscale Video",
        ctx,
      );
    }

    // Topaz provider - requires videoUrl
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(nodeRunError(vuData.label, "nodeRun.noVideoInputFound"));
      return Promise.reject(new Error("No video input"));
    }

    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () => videoUpscaleApi({
        videoUrl,
        // The target the node is set to; a saved node holding only the old
        // factor sends that instead, which the server maps over the source.
        targetResolution: isTopazVideoResolution(vuData.targetResolution) ? vuData.targetResolution : undefined,
        upscaleFactor: isTopazVideoResolution(vuData.targetResolution) ? undefined : vuData.upscaleFactor || undefined,
        // No frame rate = the source's own; a rate stored as text is read as the quote reads it (`topazTargetFpsOf`).
        targetFps: topazTargetFpsOf(vuData.targetFps),
        userId: ctx.userId,
        provider: "topaz",
      }),
      "generatedVideoUrl",
      "Upscale Video",
      ctx,
    );
  }

  if (runType === "video-depth") {
    const vdData = node.data as unknown as VideoDepthData;
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(nodeRunError(vdData.label, "nodeRun.noVideoInputFound"));
      return Promise.reject(new Error("No video input"));
    }

    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () => videoDepthApi({
        videoUrl,
        provider: vdData.provider,
        modelSize: vdData.modelSize,
        colormap: vdData.colormap,
        resolution: vdData.resolution,
        sideBySide: vdData.sideBySide,
        userId: ctx.userId,
      }),
      "generatedVideoUrl",
      "Video Depth",
      ctx,
    );
  }

  if (runType === "extend-video") {
    const evData = node.data as unknown as ExtendVideoData;
    // The provider the node runs as: a retired id (`seedance-2-extend`) runs as the model it became.
    // A node naming no model runs the default (EXTEND_VIDEO_DEFAULT_PROVIDER), as on the server.
    const runsAs = canonicalVideoProvider(evData.provider || EXTEND_VIDEO_DEFAULT_PROVIDER);
    const extendNegative = inputs.negativePrompt || evData.negativePrompt || undefined;
    // The prompt every prompt-taking branch sends: the manual prompt, the wired
    // cinematography hints and the identity lock, folded by the one step the
    // orchestrator runs (payload-builder.ts `composeExtendPrompt`) against the
    // limit of the model the route clamps for (`extendVideoPromptProvider`, the
    // preview reads it too) — over it, a wired motion picker reads its bare
    // term instead of losing the prompt's tail.
    const foldExtendPrompt = (): string | undefined => {
      const identityClause = collectIdentityLockClause(node.id, nodes, edges);
      const cap = videoPromptCeilingFor(extendVideoPromptProvider(evData.provider), extendNegative);
      return foldVideoPrompt({
        prompt: promptOf("extend-video"),
        hints: collectCinematographyHintEntries(node.id, nodes, edges, { surface: "video" }),
        ...(identityClause ? { identityClause } : {}),
        ...(cap !== undefined ? { cap } : {}),
      });
    };

    // ─── LTX 2.3 Pro path ───────────────────────────────────────────────
    // Replicate-hosted, takes a raw videoUrl + extendMode + duration. No
    // kieTaskId, no prompt requirement (LTX retake takes optional prompt
    // for guidance only). Matches the orchestrator's payload-builder LTX
    // branch (services/workflow-engine/payload-builder.ts case "extend-video"
    // -> LTX branch). The seconds sent are the ones the estimate prices
    // (`ltxExtendDurationSec`, 1–20, 6 when none): a length set on another
    // provider (Seedance 2.5 adds up to 30) is never sent as is.
    if (runsAs === "ltx-2.3-pro") {
      const videoUrl = inputs.videoUrl as string | undefined;
      if (!videoUrl) {
        toast.error(nodeRunError(evData.label, "nodeRun.noUpstreamVideoWireA"));
        return Promise.reject(new Error("No videoUrl for LTX extend"));
      }
      return runProcessingNode(
        node.id,
        () =>
          extendVideo({
            videoUrl,
            provider: "ltx-2.3-pro",
            extendMode: evData.extendMode ?? "end",
            duration: ltxExtendDurationSec(evData.duration),
            userId: ctx.userId,
          }),
        "generatedVideoUrl",
        "Extend Video",
        ctx,
      );
    }

    // ─── Catalog extend path (Seedance 2.5 / 2.0, Kling 4, PixVerse V6) ──
    // URL-based like LTX, but the continuation CONTENT is required — the
    // worker wraps it in the provider's own prompt (PixVerse: as written),
    // generates the continuation (from the source's tail; PixVerse: from the
    // whole source), and stitches source+extension.
    // Mirrors payload-builder's tail and PixVerse branches: the provider is
    // sent as the node names it, so the server runs and prices that model, and
    // the seconds and resolution as that model's estimate prices them —
    // snapped into its window (a length set on Seedance 2.5, up to 30 s, never
    // reaches 2.0's 4–15 s as is), its catalog default when none; a resolution
    // it does not render (480p set on Seedance, then Kling 4 or PixVerse V6
    // picked on the quick strip) as the one it is priced at (Kling 4: 720p;
    // PixVerse V6: the nearest it renders, 540p), which the route would
    // otherwise refuse.
    if (isCatalogExtendProvider(runsAs)) {
      const videoUrl = inputs.videoUrl as string | undefined;
      if (!videoUrl) {
        toast.error(nodeRunError(evData.label, "nodeRun.noUpstreamVideoWireA"));
        return Promise.reject(new Error("No videoUrl for catalog extend"));
      }
      const seedancePrompt = foldExtendPrompt();
      if (!seedancePrompt?.trim()) {
        toast.error(nodeRunError(evData.label, "nodeRun.describeWhatHappensNextIn"));
        return Promise.reject(new Error("No prompt for catalog extend"));
      }
      setUserPromptTemplate(evData.prompt?.trim() || undefined);
      return runProcessingNode(
        node.id,
        () =>
          extendVideo({
            videoUrl,
            prompt: seedancePrompt,
            negativePrompt: extendNegative,
            provider: runsAs,
            duration: pricedOutputDurationSec(runsAs, evData.duration),
            resolution: catalogExtendResolution(runsAs, evData.resolution) as NonNullable<ExtendVideoData["resolution"]>,
            generateAudio: evData.generateAudio,
            userId: ctx.userId,
          }),
        "generatedVideoUrl",
        "Extend Video",
        ctx,
      );
    }

    // ─── Grok path (its own clips only) ─────────────────────────────────
    // Task-based like VEO: the upstream Grok node's task. Mirrors
    // payload-builder's Grok branch: the seconds it adds as its estimate
    // prices them (6 or 10; a stale length at the nearer), the prompt as
    // composed. No resolution is sent — the server prices and runs the
    // source's. A run with no upstream task is still sent: the server refuses
    // it, before anything is reserved, with the message that says what Grok
    // can extend.
    if (isGrokExtendProvider(runsAs)) {
      const grokPrompt = foldExtendPrompt();
      if (!grokPrompt?.trim()) {
        toast.error(nodeRunError(evData.label, "nodeRun.describeWhatHappensNextIn"));
        return Promise.reject(new Error("No prompt for Grok extend"));
      }
      const grokTaskId = resolveUpstreamKieTaskId(node.id, evData as unknown as Record<string, unknown>);
      setUserPromptTemplate(evData.prompt?.trim() || undefined);
      return runProcessingNode(
        node.id,
        () =>
          extendVideo({
            ...(grokTaskId ? { kieTaskId: grokTaskId } : {}),
            prompt: grokPrompt,
            negativePrompt: extendNegative,
            provider: runsAs,
            duration: grokExtendSeconds(evData.duration),
            userId: ctx.userId,
          }),
        "generatedVideoUrl",
        "Extend Video",
        ctx,
      );
    }

    // ─── KIE-based path (veo-extend, runway-extend) ───────────────────
    const kieTaskId = resolveUpstreamKieTaskId(node.id, evData as unknown as Record<string, unknown>);

    if (!kieTaskId) {
      toast.error(nodeRunError(evData.label, "nodeRun.noUpstreamKieTaskIdFoundConnect"));
      return Promise.reject(new Error("No kieTaskId"));
    }

    // Manual wins — see gen-image note above.
    const prompt = foldExtendPrompt();

    setUserPromptTemplate(evData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        extendVideo({
          kieTaskId,
          prompt: prompt || "",
          negativePrompt: extendNegative,
          provider: runsAs,
          // VEO Extend's one tier, Lite, whatever the node stores (a retired or
          // unknown value too): a saved node always runs, as the workflow engine runs it.
          model: evData.provider === "veo-extend" ? veoExtendTier(evData.model) : undefined,
          quality: evData.provider === "runway-extend" ? evData.quality : undefined,
          seeds: evData.provider === "veo-extend" ? evData.seeds : undefined,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Extend Video",
      ctx,
      // The extension's own task, for a VEO or Runway extend after it to continue
      // (`outputKieTaskId`: this node's `kieTaskId` is the task it works on),
      // read under either of its output names (lib/job-output-task.ts).
      (outputData) => runOutputTaskFields("extend-video", outputTaskIdOf(outputData)),
    );
  }

  if (runType === "video-retake") {
    const vrData = node.data as unknown as VideoRetakeData;
    const videoUrl = inputs.videoUrl as string | undefined;
    if (!videoUrl) {
      toast.error(nodeRunError(vrData.label, "nodeRun.noUpstreamVideoWireA"));
      return Promise.reject(new Error("video-retake requires a video input"));
    }
    // Manual prompt wins (mirror extend-video); fall back to text-ref resolution
    // then to the inputs.prompt wired from upstream text/picker sources.
    let prompt: string | undefined = promptOf("video-retake");
    // Look/camera-motion pickers wired to the `look` target handle are
    // parameter nodes (PARAMETER_NODE_TYPES) — the resolver intentionally
    // skips them so they don't overwrite the user's manual prompt. The
    // cinematography helper composes them into structured hint clauses
    // here, matching extend-video / generate-video behavior.
    {
      const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, { surface: "video" });
      if (cinematographyHints.length > 0) {
        prompt = appendPromptHints(prompt, cinematographyHints);
      }
    }
    {
      const identityClause = collectIdentityLockClause(node.id, nodes, edges);
      if (identityClause) prompt = prompt ? `${prompt} ${identityClause}` : identityClause;
    }
    setUserPromptTemplate(vrData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        runVideoRetake({
          videoUrl,
          prompt: prompt || "",
          retakeStartTime: vrData.retakeStartTime,
          retakeDuration: vrData.retakeDuration,
          retakeMode: vrData.retakeMode,
          aspectRatio: vrData.aspectRatio ?? "16:9",
          fps: vrData.fps ?? 25,
          generateAudio: vrData.generateAudio ?? true,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Retake Video",
      ctx,
    );
  }

  if (runType === "reference-sheet") {
    const sheetData = node.data as unknown as ReferenceSheetData;
    // One-click reference sheet. The (kind, DB id) are resolved by the input
    // resolver from the upstream character/object/location node (NOT a wired
    // image URL). Stage A generates any panels the chosen type needs but the
    // entity lacks (off its main image); Stage B composites them into the sheet.
    const entityKind = inputs.entityKind;
    const entityDbId = inputs.entityDbId;
    if (!entityKind || !entityDbId) {
      const errMsg = "Connect a character, object, or location with a main image first";
      useWorkflowStore.getState().updateNodeData(node.id, {
        executionStatus: "failed",
        errorMessage: errMsg,
        currentJobId: undefined,
        currentJobProgress: undefined,
      });
      toast.error(nodeRunText(sheetData.label, errMsg));
      return Promise.reject(new Error(errMsg));
    }
    setUserPromptTemplate(undefined);
    return (async () => {
      // ── Stage A: generate the panels the chosen type needs but the entity
      // lacks (turnarounds/expressions/…) off its main image, so the sheet isn't
      // header-only. Mirrors the Studio Sheet tab — headless, with node-card
      // progress + a cost confirm. Reuses existing panels; tolerates individual
      // panel failures (compose proceeds with whatever landed).
      try {
        await ensureNodeSheetPanels({
          entityKind,
          entityDbId,
          type: sheetData.type,
          flavour: sheetData.flavour,
          ctx,
          nodeId: node.id,
          label: sheetData.label ?? "Reference Sheet",
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Stage A failed";
        if (msg === SHEET_STAGE_A_CANCELLED) {
          // User declined the cost confirm (or aborted) — unwind quietly without
          // painting a failure or charging the assembly fee.
          useWorkflowStore.getState().updateNodeData(node.id, {
            executionStatus: "idle",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          return "";
        }
        if (e instanceof WorkflowStaleError) {
          // Workflow switched mid-Stage-A — unwind the run; do NOT compose.
          throw e;
        }
        if (msg.includes("main image")) {
          // Hard requirement: panels (and the sheet hero) need the main image.
          useWorkflowStore.getState().updateNodeData(node.id, {
            executionStatus: "failed",
            errorMessage: msg,
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          toast.error(nodeRunText(sheetData.label, msg), ...walletOfferToastArgs(e));
          throw e;
        }
        // Any other Stage-A error (e.g. one panel failed) — fall through and
        // compose with whatever panels exist; empty bands are skipped.
      }
      // ── Stage B: composite (the server re-fetches fresh entity state). The
      // `extraOutputFields` callback lifts the clean `panelUrls` onto node data
      // so the `panels` output handle can spread them downstream.
      return pollJobWithNodeUpdate(
        node.id,
        () => generateReferenceSheet({
          type: sheetData.type,
          skin: sheetData.skin,
          flavour: sheetData.flavour,
          entityKind,
          entityDbId,
        }),
        "generatedImageUrl",
        "Reference Sheet",
        ctx,
        (od) => {
          const panels = od.panelUrls;
          return Array.isArray(panels) ? { panelUrls: panels } : {};
        },
      );
    })();
  }

  if (runType === "video-sfx") {
    const sfxData = node.data as unknown as VideoSfxNodeData;
    // `videoUrl` is wired via the typed `video` target handle — never user-typed
    // on the node (see VideoSfxNodeData docstring). Falls back to legacy field
    // for in-progress JSON migrations.
    const videoUrl = (inputs.videoUrl as string | undefined) ?? sfxData.videoUrl;
    if (!videoUrl) {
      toast.error(nodeRunError(sfxData.label, "nodeRun.noVideoConnectedUseThe"));
      return Promise.reject(new Error("No video"));
    }
    // Prompt + negative resolution: upstream-wired handles win; otherwise fall
    // back to node-config text. Mirrors the backend payload-builder for
    // video-sfx (see backend/src/services/workflow-engine/payload-builder.ts).
    const prompt = applyPromptAffixes((inputs.prompt as string | undefined)?.trim() || (sfxData.prompt ?? "").trim(), readPromptAffixes(sfxData), refMap);
    const negativePrompt =
      (inputs.negativePrompt as string | undefined)?.trim()
      || (sfxData.negativePrompt ?? "").trim()
      || undefined;
    // Seed Audio 1.5 makes one soundtrack a run, with up to 6 voices from the Audio Refs handle.
    const seedAudio = sfxData.provider === SEED_AUDIO_V2A_ID;
    const versions = seedAudio ? 1 : Math.max(1, Math.min(4, sfxData.versions ?? 1));
    setUserPromptTemplate(sfxData.prompt?.trim() || undefined);

    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      generatedVideoUrl: undefined,
    });

    return new Promise<string>((resolve, reject) => {
      videoSfx({
        videoUrl,
        prompt: prompt || undefined,
        negativePrompt,
        cfgStrength: sfxData.cfgStrength,
        numSteps: sfxData.numSteps,
        seed: sfxData.seed,
        versions,
        ...(seedAudio
          ? {
              provider: SEED_AUDIO_V2A_ID,
              ...(inputs.referenceAudioUrls?.length ? { referenceAudioUrls: inputs.referenceAudioUrls } : {}),
              ...(sfxData.outputFormat ? { outputFormat: sfxData.outputFormat } : {}),
            }
          : {}),
      })
        .then((res) => {
          // Three response shapes (see videoSfx() docstring in lib/api.ts):
          //   versions === 1            → { jobId }
          //   versions  >  1            → { jobIds: [a, b, ...] }
          //   a repeat of either        → the same, with deduped: true
          // The deduped branch is success — the original click already
          // reserved credits and enqueued the worker. Attach to its job(s)
          // exactly like a fresh response (no error toast).
          const jobIds: ReadonlyArray<string> = res.jobIds && res.jobIds.length > 0
            ? res.jobIds
            : [res.jobId];
          if (jobIds.length === 0) {
            const errMsg = "Video SFX: backend returned no job id";
            updateNodeData(node.id, {
              executionStatus: "failed",
              errorMessage: errMsg,
              currentJobId: undefined,
              currentJobProgress: undefined,
            });
            guardedToast.error(tx("nodeRun.failedToStartVideoSFX"), { description: errMsg });
            reject(new Error(errMsg));
            return;
          }

          if (res.deduped) {
            guardedToast.info(tx("nodeRun.videoSFXAttachedToIn"), {
              description: tx("run.jobIdLine", { id: jobIds[0] }),
            });
          } else {
            guardedToast.info(
              jobIds.length > 1
                ? tx("nodeRun.videoSFXStartedTakes", { count: jobIds.length })
                : tx("nodeRun.videoSFXStarted"),
              { description: tx("run.jobIdLine", { id: jobIds[0] }) },
            );
          }
          // currentJobId tracks the FIRST job so the UI's progress badge has
          // something to show — the per-take aggregate UI is the Studio's
          // problem (the canvas executor only renders a single status pill).
          updateNodeData(node.id, { currentJobId: jobIds[0] });

          // Per-job poll: resolves to { url, thumbnailUrl, jobId } on success,
          // rejects with the job's error_message on failure. Each interval is
          // tracked via ctx so workflow cancel/stale tears them down.
          const pollOne = (jobId: string): Promise<{ url: string; thumbnailUrl?: string; jobId: string }> => {
            return new Promise((res, rej) => {
              let pollFailures = 0;
              const interval = ctx.trackInterval(
                setInterval(async () => {
                  if (ctx.isWorkflowStale()) {
                    ctx.untrackInterval(interval);
                    rej(new WorkflowStaleError());
                    return;
                  }
                  try {
                    const job = await getJobStatusLeanForNode(jobId, node.id);
                    pollFailures = 0;
                    if (job.status === "processing" && job.progress != null) {
                      // Surface the first job's progress only — multi-version
                      // aggregate progress would need a dedicated reducer.
                      if (jobId === jobIds[0]) {
                        updateProgressIfChanged(node.id, job.progress, updateNodeData);
                      }
                    }
                    if (job.status === "completed") {
                      ctx.untrackInterval(interval);
                      const od = (job.output_data ?? {}) as Record<string, unknown>;
                      const url = (od.videoUrl as string | undefined)?.trim();
                      const thumbnailUrl = od.thumbnailUrl as string | undefined;
                      if (!url) {
                        rej(new Error(`Video SFX job ${jobId}: missing videoUrl in output`));
                        return;
                      }
                      res({ url, thumbnailUrl, jobId });
                    } else if (job.status === "failed") {
                      ctx.untrackInterval(interval);
                      rej(failedJobError(job.error_message ?? "Unknown error", job));
                    }
                  } catch (err) {
                    pollFailures++;
                    if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                      ctx.untrackInterval(interval);
                      // Final verification: completion may have raced the
                      // network blip — re-fetch once before giving up.
                      try {
                        const finalJob = await getJobStatusLean(jobId);
                        if (finalJob.status === "completed") {
                          const od = (finalJob.output_data ?? {}) as Record<string, unknown>;
                          const url = (od.videoUrl as string | undefined)?.trim();
                          if (url) {
                            res({ url, thumbnailUrl: od.thumbnailUrl as string | undefined, jobId });
                            return;
                          }
                        }
                        // A take that failed while its status could not be read: its own failure, with its words.
                        if (finalJob.status === "failed") {
                          rej(failedJobError(finalJob.error_message ?? "Unknown error", finalJob));
                          return;
                        }
                      } catch { /* ignore — fall through to failure */ }
                      rej(err instanceof Error ? err : new Error("Video SFX poll failed"));
                    }
                  }
                }, 2000),
              );
            });
          };

          // Fan-out poll. `Promise.all` rejects on first failure, which is the
          // correct DAG semantic — a partial multi-take result isn't a valid
          // downstream input. Successful takes are dropped on the floor on
          // failure; the route already reserved credits for all N and the
          // failed take(s) will be refunded by the worker's standard flow.
          Promise.all(jobIds.map(pollOne))
            .then((results) => {
              if (shouldAbandonNode(node.id, jobIds[0])) {
                // Run discarded/replaced — the jobs still land in My Library,
                // but we must not write their result onto the canvas.
                resolve("");
                return;
              }
              const primary = results[0];
              const newResults: GeneratedResult[] = results.map((r) => ({
                url: r.url,
                thumbnailUrl: r.thumbnailUrl,
                timestamp: new Date().toISOString(),
                jobId: r.jobId,
              }));
              const existingResults =
                ((useWorkflowStore.getState().nodes.find((n) => n.id === node.id)?.data as Record<string, unknown> | undefined)
                  ?.generatedResults as readonly GeneratedResult[] | undefined) ?? [];
              updateNodeData(node.id, {
                executionStatus: "completed",
                generatedVideoUrl: primary.url,
                generatedResults: [...newResults, ...existingResults],
                activeResultIndex: 0,
                currentJobId: undefined,
                currentJobProgress: undefined,
              });
              guardedToast.success(
                results.length > 1 ? tx("nodeRun.videoSFXCompleteTakes", { count: results.length }) : tx("nodeRun.videoSFXComplete"),
              );
              resolve(primary.url);
            })
            .catch((err) => {
              if (shouldAbandonNode(node.id, jobIds[0])) {
                // Run discarded/replaced — don't write a failure onto the canvas.
                resolve("");
                return;
              }
              const errMsg = err instanceof Error ? err.message : "Unknown error";
              updateNodeData(node.id, {
                executionStatus: "failed",
                errorMessage: errMsg,
                ...caughtErrorWords(err),
                currentJobId: undefined,
                currentJobProgress: undefined,
              });
              guardedToast.error(tx("nodeRun.videoSFXFailed"), { description: errMsg, ...walletOfferToastOptions(err, errMsg) });
              reject(err instanceof Error ? err : new Error(errMsg));
            });
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("nodeRun.failedToStartVideoSFX"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "face-swap") {
    const fsData = node.data as unknown as FaceSwapData;
    const faceImageUrl = (inputs.faceImageUrl as string | undefined) ?? (inputs.imageUrl as string | undefined);
    const videoUrl = inputs.videoUrl as string | undefined;
    if (!faceImageUrl) {
      toast.error(nodeRunError(fsData.label, "nodeRun.noFaceImageConnectedUse"));
      return Promise.reject(new Error("No face image"));
    }
    if (!videoUrl) {
      toast.error(nodeRunError(fsData.label, "nodeRun.noVideoConnectedUseThe2"));
      return Promise.reject(new Error("No video"));
    }
    return runProcessingNode(
      node.id,
      () => faceSwapApi({ faceImageUrl, videoUrl, provider: fsData.provider }),
      "generatedVideoUrl",
      "Face Swap",
      ctx,
    );
  }

  if (runType === "video-mask") {
    const vmData = expectNodeOf(node, "video-mask").data;
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(nodeRunError(vmData.label, "nodeRun.noVideoConnectedUseThe"));
      return Promise.reject(new Error("No video"));
    }
    // Prompt: the wired `prompt` handle wins, else the node's own text; then
    // the pre/post affixes. Mirrors the orchestrator's payload-builder
    // `case "video-mask"`.
    const prompt = (applyPromptAffixes((inputs.prompt as string | undefined)?.trim() || (vmData.prompt ?? "").trim(), readPromptAffixes(vmData), refMap) ?? "").trim();
    if (!prompt) {
      toast.error(nodeRunError(vmData.label, "nodeRun.promptIsRequired"));
      return Promise.reject(new Error("No prompt"));
    }
    setUserPromptTemplate(vmData.prompt?.trim() || undefined);
    return runProcessingNode(
      node.id,
      () =>
        videoMaskApi({
          videoUrl,
          prompt,
          threshold: vmData.threshold ?? VIDEO_MASK_LIMITS.THRESHOLD_DEFAULT,
          provider: resolveVideoMaskProvider(vmData.provider),
          holdLastMask: vmData.holdLastMask === true,
          // The orchestrator's reading (payload-builder): a finite number, clamped; anything else is 0 (off).
          minSubjectHeightPct: typeof vmData.minSubjectHeightPct === "number" && Number.isFinite(vmData.minSubjectHeightPct)
            ? Math.min(VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MAX, Math.max(VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MIN, vmData.minSubjectHeightPct))
            : 0,
          maxSubjectHeightPct: typeof vmData.maxSubjectHeightPct === "number" && Number.isFinite(vmData.maxSubjectHeightPct)
            ? Math.min(VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MAX, Math.max(VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MIN, vmData.maxSubjectHeightPct))
            : 0,
          // The orchestrator's reading too: margins clamped to 0–49, all 0 = null (off).
          zone: resolveVideoMaskZone(vmData.zone),
          perShot: vmData.perShot === true,
          // The orchestrator's reading too: 0 (off) unless a positive number, clamped to 1–10 s.
          redetectEverySec: resolveVideoMaskRedetectSec(vmData.redetectEverySec),
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Video Mask",
      ctx,
    );
  }

  if (runType === "generate-mask") {
    const maskData = expectNodeOf(node, "generate-mask").data;
    const imageUrl = inputs.imageUrl as string | undefined;
    const prompt = (applyPromptAffixes(maskData.prompt, readPromptAffixes(maskData), refMap) ?? "").trim();
    if (!imageUrl) {
      toast.error(nodeRunError(maskData.label, "nodeRun.noImageConnectedWireAn"));
      return Promise.reject(new Error("No image"));
    }
    if (!prompt) {
      toast.error(nodeRunError(maskData.label, "nodeRun.promptIsRequired"));
      return Promise.reject(new Error("No prompt"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
    });
    setUserPromptTemplate(undefined);
    // Custom poll loop: this node's `generatedResults` use a bespoke
    // `{ imageUrl, maskUrl }` shape (not the standard `GeneratedResult.url`),
    // and the job's `output_data` returns BOTH the passthrough image URL and
    // the generated mask PNG — neither of which fits `pollJobWithNodeUpdate`'s
    // single-URL contract.
    return new Promise<string>((resolve, reject) => {
      generateMask({ imageUrl, prompt, threshold: maskData.threshold })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.generateMaskStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });
          // A failed job, read by the poll or by its last check after the status went quiet: its
          // sentence and the provider's words on the node, and an error that carries them.
          const failMask = (job: Awaited<ReturnType<typeof getJobStatusLean>>) => {
            const errMsg = job.error_message ?? "Unknown error";
            updateNodeData(node.id, {
              executionStatus: "failed",
              errorMessage: errMsg,
              errorDetail: job.error_detail ?? undefined,
              currentJobId: undefined,
              currentJobProgress: undefined,
              jobConnectionLost: undefined,
            });
            guardedToast.error(tx("nodeRun.generateMaskFailed"), { description: errMsg });
            reject(failedJobError(errMsg, job));
          };
          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }
                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — the job still lands in My
                    // Library, but we must not write its result/error to canvas.
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }
                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const od = (job.output_data ?? {}) as Record<string, unknown>;
                  const outImageUrl = od.imageUrl as string | undefined;
                  const outMaskUrl = od.maskUrl as string | undefined;
                  if (!outImageUrl || !outMaskUrl) {
                    const errMsg = "Generate Mask: missing imageUrl/maskUrl in output";
                    updateNodeData(node.id, {
                      executionStatus: "failed",
                      errorMessage: errMsg,
                      currentJobId: undefined,
                      currentJobProgress: undefined,
                    });
                    guardedToast.error(tx("nodeRun.generateMaskFailed"), { description: errMsg });
                    reject(new Error(errMsg));
                    return;
                  }
                  const existingResults =
                    ((useWorkflowStore.getState().nodes.find((n) => n.id === node.id)?.data as Record<string, unknown> | undefined)
                      ?.generatedResults as Array<{ imageUrl: string; maskUrl: string }> | undefined) ?? [];
                  // The bespoke result shape doesn't carry width/height — the
                  // backend worker only returns { imageUrl, maskUrl } in
                  // output_data and the GenerateMaskData type doesn't model
                  // dimensions on each entry. Skip them per Task 10 spec
                  // ("if dimensions aren't available at write time, skip").
                  const newResult = { imageUrl: outImageUrl, maskUrl: outMaskUrl };
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedImageUrl: outImageUrl,
                    generatedMaskUrl: outMaskUrl,
                    generatedResults: [newResult, ...existingResults],
                    activeResultIndex: 0,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.generateMaskComplete"));
                  resolve(outMaskUrl);
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  failMask(job);
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    // Run discarded/replaced — don't write result/failure to canvas.
                    resolve("");
                    return;
                  }
                  // Final verification: the job may have completed while polling was failing
                  try {
                    const finalJob = await getJobStatusLean(jobId);
                    if (finalJob.status === "completed") {
                      const od = (finalJob.output_data ?? {}) as Record<string, unknown>;
                      const outImageUrl = od.imageUrl as string | undefined;
                      const outMaskUrl = od.maskUrl as string | undefined;
                      if (outImageUrl && outMaskUrl) {
                        const existingResults =
                          ((useWorkflowStore.getState().nodes.find((n) => n.id === node.id)?.data as Record<string, unknown> | undefined)
                            ?.generatedResults as Array<{ imageUrl: string; maskUrl: string }> | undefined) ?? [];
                        const newResult = { imageUrl: outImageUrl, maskUrl: outMaskUrl };
                        updateNodeData(node.id, {
                          executionStatus: "completed",
                          generatedImageUrl: outImageUrl,
                          generatedMaskUrl: outMaskUrl,
                          generatedResults: [newResult, ...existingResults],
                          activeResultIndex: 0,
                          currentJobId: undefined,
                          currentJobProgress: undefined,
                          errorMessage: undefined,
                        });
                        guardedToast.success(tx("nodeRun.generateMaskComplete"));
                        resolve(outMaskUrl);
                        return;
                      }
                    }
                    // The job failed while its status could not be read: that failure, with its words.
                    if (finalJob.status === "failed") {
                      failMask(finalJob);
                      return;
                    }
                  } catch {
                    // ignore — proceed to failure
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckGenerateMask"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("nodeRun.failedToStartGenerateMask"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "image-overlay") {
    const overlayData = expectNodeOf(node, "image-overlay").data;
    const baseUrl = inputs.imageUrl;
    if (!baseUrl) {
      toast.error(nodeRunError(overlayData.label, "nodeRun.noBaseImageConnectedImage"));
      return Promise.reject(new Error("Image Overlay needs a base image"));
    }
    // Wire URLs are keyed by HANDLE index (overlay → 0 … overlay12 → 11) and the
    // settings live on data.layers[i]; a connected handle with no settings
    // runs with the default layer, a settings entry with no wire is skipped.
    // Mirrors backend payload-builder.ts case "image-overlay".
    const dataLayers = Array.isArray(overlayData.layers) ? overlayData.layers : [];
    const wired = inputs.overlayImageUrls ?? [];
    // Mirrors backend payload-builder.ts: a wired picture per handle, or a
    // generated layer (text / qr / shape) carried whole from data.layers[i].
    const slots = Math.min(OVERLAY_MAX_LAYERS, Math.max(wired.length, dataLayers.length));
    const layers = Array.from({ length: slots }, (_, i) => i).flatMap((i) => {
      const cfg = dataLayers[i];
      if (cfg && cfg.kind && cfg.kind !== "image") return [{ ...DEFAULT_OVERLAY_LAYER, ...cfg }];
      const url = wired[i];
      return url ? [{ ...DEFAULT_OVERLAY_LAYER, ...(cfg ?? {}), kind: "image" as const, imageUrl: url }] : [];
    });
    if (layers.length === 0) {
      toast.error(nodeRunError(overlayData.label, "nodeRun.noOverlayImageConnectedOverlay"));
      return Promise.reject(new Error("Image Overlay needs at least one overlay image"));
    }
    // Mirrors backend payload-builder.ts: a QR layer that reads its link from
    // the QR link handle needs something wired there.
    const qrText = (inputs.overlayQrText ?? "").trim();
    if (layers.some((l) => l.kind === "qr" && l.qr?.fromInput) && !qrText) {
      toast.error(nodeRunError(overlayData.label, "nodeRun.aQRLayerReadsIts"));
      return Promise.reject(new Error("Image Overlay: QR link handle not connected"));
    }
    const wiredVariantIds = useWorkflowStore
      .getState()
      .edges.filter((e) => e.source === node.id)
      .map((e) => overlayVariantIdFromHandle(e.sourceHandle))
      .filter((id): id is string => !!id);
    const overlayVariantIds = Array.from(new Set([...(Array.isArray(overlayData.variants) ? overlayData.variants : []), ...wiredVariantIds]));
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        imageOverlayApi({
          imageUrl: baseUrl,
          layers,
          qrText: qrText || undefined,
          canvas: overlayData.canvas,
          baseFit: overlayData.baseFit,
          outputFormat: overlayData.outputFormat,
          variants: overlayVariantIds,
          maskMode: overlayData.maskMode,
          maskSpread: overlayData.maskSpread,
          userId: ctx.userId,
        }),
      "generatedImageUrl",
      "Image Overlay",
      ctx,
      // The extra platform renders ride on the node so the result view can offer them.
      (od) => ({
        overlayVariants: Array.isArray(od.variants) ? od.variants : [],
        generatedMaskUrl: typeof od.maskUrl === "string" ? od.maskUrl : undefined,
        // The output size and the composition that produced it ride on the
        // result so a later change (platform, a moved layer, new text) can tell
        // this result is stale (overlayResultMatches) — also after a reload.
        ...(typeof od.width === "number" && typeof od.height === "number" ? { width: od.width, height: od.height } : {}),
        overlayComposition: overlayCompositionKey(overlayData),
      }),
    );
  }

  if (runType === "video-overlay") {
    const d = expectNodeOf(node, "video-overlay").data;
    // The base is ONLY the resolved `video` handle — never overrideMediaUrl.
    // list-execution passes every row's URL as the override whichever handle
    // the list is wired to, so a List of images fanned into a layer handle
    // would replace the base video (the backend DAG has no override: engine
    // parity, spec §7). A List wired to `video` still fans out: the resolver
    // already puts that row's video into inputs.videoUrl. Same as Image Overlay.
    const baseUrl = inputs.videoUrl;
    if (!baseUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noBaseVideoConnectedVideo"));
      return Promise.reject(new Error("Video Overlay needs a base video"));
    }
    // The ONE assembly both engines run (@nodaro/shared): per slot the wired
    // source — a videoUrl on a slot the resolver read as a video, else an
    // imageUrl — else the layer's own source; a wired slot with no settings is
    // the default corner badge (D2); empty slots dropped; `slot` stamped;
    // presets expanded. Mirrors backend payload-builder.ts case "video-overlay".
    const wired = inputs.overlayImageUrls ?? [];
    const videoSlots = inputs.overlayVideoSlots;
    // A wired layer plan rides in `planLayers` (plan layers first, then the slot layers).
    const request = assembleVideoOverlayRequest({
      videoUrl: baseUrl,
      data: d,
      wiredImageUrls: wired,
      ...(videoSlots ? { wiredVideoSlots: new Set(videoSlots) } : {}),
      planLayers: inputs.layerPlan,
    });
    // An empty plan with no other layer outputs the base unchanged — free, no job (R14).
    const pass = videoOverlayPassThrough({ videoUrl: baseUrl, planWired: inputs.layerPlan !== undefined, layerCount: request.layers.length });
    if (pass && !request.planError) return Promise.resolve(completeAsPassThrough(node.id, pass));
    const verdict = validateVideoOverlayRequest(request);

    if (!verdict.ok) {
      toast.error(nodeRunText(d.label, videoOverlayIssueText(verdict, tx)));
      return Promise.reject(new Error(formatVideoOverlayError(verdict)));
    }
    // Stamped on the result: a later change to the base, a slot's image or any
    // setting marks it "Result (old)" — the node computes the same key, and a
    // backend DAG run stamps it too (payload-builder, one shared function).
    // It also rides on the request (within the route's bound): the worker
    // echoes it into output_data, so a run that lands after a page reload
    // (restore / reconcile read the REST job) reads fresh as well.
    const resultCompositionKey = videoOverlayCompositionKey({ baseUrl, sources: videoOverlaySlotSources(d.layers ?? [], wired), data: d, planLayers: inputs.layerPlan, videoSlots });
    const sentKey = resultCompositionKey.length <= VIDEO_OVERLAY_MAX_COMPOSITION_KEY_LENGTH ? { resultCompositionKey } : {};
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () => videoOverlayApi({ ...request, userId: ctx.userId, ...sentKey }),
      "generatedVideoUrl",
      "Video Overlay",
      ctx,
      // The worker's warnings, output canvas and length ride on the node and the result.
      // ONE mapping with every backend / restore lane (lib/video-overlay-run-output).
      // The canvas key goes AFTER the spread: the job echoes the same key, or
      // none when it was past the route's bound.
      (od) => ({ ...videoOverlayRunOutputFields(od), resultCompositionKey }),
    );
  }

  if (runType === "image-collage") {
    const collageData = expectNodeOf(node, "image-collage").data;
    let imageUrls = inputs.imageUrls ?? [];
    if (imageUrls.length < 2) {
      toast.error(nodeRunError(collageData.label, "nodeRun.needAtLeast2Image"));
      return Promise.reject(new Error("Need at least 2 images"));
    }
    let withSourceIds = inputs.imageUrlsWithSourceIds;
    // User-configured input ordering (config-panel drag list). Unlike
    // combine-videos' clipOrder .find() lookup, a collage source can
    // contribute SEVERAL images through one edge (a List) — so each listed
    // source moves ALL its entries as a contiguous block, and unlisted
    // sources append in edge order. Mirrors backend payload-builder.ts.
    const imageOrder = collageData.imageOrder;
    if (imageOrder?.length && withSourceIds?.length === imageUrls.length) {
      const listed = new Set(imageOrder);
      const ordered = [
        ...imageOrder.flatMap((nodeId) => withSourceIds!.filter((e) => e.nodeId === nodeId)),
        ...withSourceIds!.filter((e) => !listed.has(e.nodeId)),
      ];
      if (ordered.length === imageUrls.length) {
        withSourceIds = ordered;
        imageUrls = ordered.map((e) => e.url);
      }
    }
    // Align the per-SOURCE size hints (imageSizeBySource) to the wire order
    // via the lockstep imageUrlsWithSourceIds. All-auto → omit (no-op).
    // Mirrors backend payload-builder.ts case "image-collage".
    const sizeBySource = collageData.imageSizeBySource;
    let imageSizes: number[] | undefined;
    if (sizeBySource && withSourceIds && withSourceIds.length === imageUrls.length) {
      imageSizes = withSourceIds.map((e) => {
        const v = sizeBySource[e.nodeId];
        return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 3 ? v : 0;
      });
      if (imageSizes.every((s) => s === 0)) imageSizes = undefined;
    }
    // Align the per-SOURCE labels (imageLabelBySource) to the wire order via
    // the same lockstep imageUrlsWithSourceIds as the size hints, so labels
    // follow the imageOrder reorder and a List source's label duplicates onto
    // every image it contributes. All-empty → omit. Mirrors backend
    // payload-builder.ts case "image-collage".
    const labelBySource = collageData.imageLabelBySource;
    let imageLabels: (string | null)[] | undefined;
    if (labelBySource && withSourceIds && withSourceIds.length === imageUrls.length) {
      imageLabels = withSourceIds.map((e) => {
        const l = labelBySource[e.nodeId];
        return typeof l === "string" && l.trim() ? l.trim().slice(0, 80) : null;
      });
      if (imageLabels.every((l) => l === null)) imageLabels = undefined;
    }
    const numbered = collageData.numbered === true ? true : undefined;
    // Only a known corner travels; the route defaults anything absent to top-left.
    const badgePosition =
      collageData.badgePosition === "top-right" || collageData.badgePosition === "top-left"
        ? collageData.badgePosition
        : undefined;
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        imageCollageApi(imageUrls, {
          imageSizes,
          numbered,
          imageLabels,
          badgePosition,
          layout: collageData.layout,
          resolution: collageData.resolution,
          aspectRatio: collageData.aspectRatio,
          gap: collageData.gap,
          backgroundColor: collageData.backgroundColor,
          userId: ctx.userId,
        }),
      "generatedImageUrl",
      "Image Collage",
      ctx,
    );
  }

  if (runType === "combine-videos") {
    const combineData = expectNodeOf(node, "combine-videos").data;
    let videoUrls = inputs.videoUrls ?? [];

    if (combineData.clipOrder?.length) {
      const sourceEntries =
        (inputs.videoUrlsWithSourceIds as Array<{
          nodeId: string;
          url: string;
        }>) ?? [];
      const ordered: string[] = [];
      for (const nodeId of combineData.clipOrder) {
        const entry = sourceEntries.find((e) => e.nodeId === nodeId);
        if (entry) ordered.push(entry.url);
      }
      if (ordered.length >= 2) videoUrls = ordered;
    }

    const single = combineVideosPassThrough(videoUrls);
    if (single) return Promise.resolve(completeAsPassThrough(node.id, single));
    if (videoUrls.length < 2) {
      toast.error(
        nodeRunError(combineData.label, "nodeRun.needAtLeast2Video"),
      );
      return Promise.reject(new Error("Need at least 2 videos"));
    }
    setUserPromptTemplate(undefined);
    const { nodes: combineNodes, edges: combineEdges } = runGraph();
    // One length per CLIP, as the server's run sends it — a Bundle wire carries several.
    const upstreamDurations = combineRunUpstreamDurations(
      videoUrls,
      (inputs.videoUrlsWithSourceIds as Array<{ nodeId: string; url: string }> | undefined) ?? [],
      combineNodes,
      combineEdges,
    );
    return runCombineVideos(
      node.id,
      videoUrls,
      combineData.transition ?? "cut",
      combineData.transitionDuration ?? 0.5,
      combineData.audioMode ?? "crossfade",
      ctx,
      combineData.trimStartFrames,
      combineData.trimEndFrames,
      upstreamDurations,
      combineData.audioCrossfadeCurve,
      combineData.audioCrossfadeDuration,
      combineData.smartCutEnabled,
      clampSmartCutWindow(combineData.smartCutFramesPrev),
      clampSmartCutWindow(combineData.smartCutFramesNext),
      combineData.smartCutMode,
    );
  }

  // Speaker View (C3.2): refused here before anything is sent — the plugin's own
  // refusals from the shared rule, and "not priced yet" should its price be withdrawn (the executor).
  if (runType === "speaker-view") {
    setUserPromptTemplate(undefined);
    return executeSpeakerView(node, inputs, ctx, listRowIndex);
  }

  // Speaker Frames (P3.6): refused here before anything is sent — the plugin's
  // scope from the shared rule (the executor); the route reserves (P3.7).
  if (runType === "speaker-frames") {
    setUserPromptTemplate(undefined);
    return executeSpeakerFrames(node, inputs, ctx);
  }

  // A use-case node (Tighten Episode and the rest): a fresh run on the wired
  // recording, or this run's Continue of its failed run (use-case-executor.ts).
  if (isUseCaseNodeType(node.type)) {
    setUserPromptTemplate(undefined);
    return executeUseCase(node, inputs, ctx, {
      idempotencyKey,
      listDriven: listIterationIndex !== undefined || usecaseListDriven(node, nodes, edges),
      ...(runOptions?.usecaseContinue ? { usecaseContinue: runOptions.usecaseContinue } : {}),
      ...(runId ? { runId } : {}),
    });
  }

  if (runType === "apply-edl") {
    const aeData = expectNodeOf(node, "apply-edl").data;
    // EDL from the wired `edl` handle (a json string) or an inline node config.
    const edlRaw = inputs.edl ?? aeData.edl;
    if (edlRaw === undefined || edlRaw === null || edlRaw === "") {
      toast.error(nodeRunError(aeData.label, "nodeRun.connectAnEDLToThe"));
      return Promise.reject(new Error("apply-edl requires an EDL"));
    }
    const parseMaybe = (v: unknown): unknown => {
      if (typeof v !== "string") return v;
      try { return JSON.parse(v); } catch { return undefined; }
    };
    const edl = parseMaybe(edlRaw);
    const transcript = inputs.transcript !== undefined ? parseMaybe(inputs.transcript) : undefined;
    // The plan clip this iteration cuts (A1b): the clip its list row reads of
    // the Edit Plan behind its `edl` wire, picked by every wire's selector on
    // the way — never the EDL rendered here (Camera Switch can move a clip's
    // outer span). The row only when a list drives it (`listRowIndex`), never
    // the iteration number. The server calls the same rule (applyEdlClipKey);
    // the worker stamps it on the result.
    const { nodes: graphNodes, edges: graphEdges } = runGraph();
    // Run once behind a Camera Switch with one delivered row: that row (`renderLoneRow`).
    const planRow = listRowIndex ?? browserRenderLoneRow(node.id, graphNodes, graphEdges);
    const clipKey = renderPlanClipKey(
      node.id,
      graphNodes,
      graphEdges,
      (planNode) => extractNodeOutputAsList(planNode as WorkflowNode, "edl"),
      planRow,
    );
    // The plan value it cuts (A3-1), only when that is the plan's own value:
    // a render behind Camera Switch is never stamped here (apply-edl-stamps.ts).
    const planBasis = browserRenderPlanBasis(
      node.id,
      graphNodes,
      graphEdges,
      planRow,
    );
    setUserPromptTemplate(undefined);
    return runApplyEdl(
      node.id,
      {
        edl,
        output: aeData.output ?? "video",
        quality: aeData.quality ?? "final",
        crossfadeMs: aeData.crossfadeMs,
        sources: inputs.sources,
        transcript,
        ...(clipKey ? { clipKey } : {}),
        ...(planBasis ? { planBasis } : {}),
      },
      ctx,
    );
  }

  if (runType === "edit-plan") {
    const epData = expectNodeOf(node, "edit-plan").data;
    const parseMaybe = (v: unknown): unknown => {
      if (typeof v !== "string") return v;
      try { return JSON.parse(v); } catch { return undefined; }
    };
    // The plugin coerces an OBJECT transcript — parse the stringified json from
    // the `transcript` handle (or an inline object), never send a raw string.
    const transcript = inputs.transcript !== undefined ? parseMaybe(inputs.transcript) : epData.transcript;
    if (transcript === undefined || transcript === null) {
      toast.error(nodeRunError(epData.label, "nodeRun.connectATranscriptToThe"));
      return Promise.reject(new Error("edit-plan requires a transcript"));
    }
    const silence = inputs.silence !== undefined ? parseMaybe(inputs.silence) : epData.silence;
    // Build the annotated sources array. The source NODE id is the EdlSource id
    // (minted once, never re-derived). Order by the config-panel sourceOrder
    // (listed first, then unlisted in wire order — the combine-videos precedent).
    const wired = inputs.editPlanSources ?? [];
    const order = epData.sourceOrder ?? [];
    const orderedWired = order.length
      ? [
          ...order.flatMap((nid) => wired.filter((w) => w.nodeId === nid)),
          ...wired.filter((w) => !order.includes(w.nodeId)),
        ]
      : wired;
    const sources = orderedWired.map((row) => {
      const c = epData.sourceConfig?.[row.nodeId] ?? {};
      const s: Record<string, unknown> = { id: row.nodeId, url: row.url, kind: editPlanSourceKind(c.kind, row.kind) };
      if (c.role) s.role = c.role;
      if (c.speakers && c.speakers.length > 0) s.speakers = c.speakers;
      if (typeof c.offsetMs === "number") s.offsetMs = c.offsetMs;
      return s;
    });
    if (sources.length === 0) {
      toast.error(nodeRunError(epData.label, "nodeRun.connectTheRecordingSMedia"));
      return Promise.reject(new Error("edit-plan requires at least one source"));
    }
    // B4: audio-sync's offsets (when wired), the master's own offset and the
    // transcript's clock — checked before the POST, so a plan that would
    // render out of sync fails before charging. The backend payload builder
    // runs the same rule (resolveEditPlanSources).
    const planned = resolveEditPlanSources(sources as Array<AudioSyncOffsetSource & Record<string, unknown>>, {
      offsets: inputs.editPlanOffsets,
      transcriptSourceId: inputs.editPlanTranscriptOrigin,
    });
    if (!planned.ok) {
      const labelOf = (id: string) => orderedWired.find((w) => w.nodeId === id)?.label ?? id;
      toast.error(nodeRunText(epData.label, planned.issues.map((i) => editPlanIssueText(i, labelOf)).join("; ")));
      return Promise.reject(new Error(`edit-plan: ${planned.issues.map((i) => describeAudioSyncOffsetIssue(i, labelOf)).join("; ")}`));
    }
    // Stamp the transcript's recording so the plugin's own clock guard sees it.
    const plannedTranscript = planned.transcriptSourceId && typeof transcript === "object"
      ? { ...(transcript as Record<string, unknown>), sourceId: planned.transcriptSourceId }
      : transcript;
    // The mode AS SAVED, never coerced (decided 2026-10-06): POST /v1/edit-plan
    // refuses an unknown or undeclared mode before anything is charged, in the
    // message every lane uses. An absent mode is the node default, tighten.
    const savedMode: unknown = epData.mode === undefined ? "tighten" : epData.mode;
    const mode = parseEditPlanMode(savedMode);
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, { ...RUN_START_RESET, generatedJson: undefined, currentJobProgress: undefined });
    setUserPromptTemplate(epData.instructions?.trim() || undefined);
    return new Promise<string>((resolve, reject) => {
      editPlan({
        mode: mode ?? (typeof savedMode === "string" ? savedMode : JSON.stringify(savedMode) ?? String(savedMode)),
        planTier: asEditPlanTier(epData.planTier),
        transcript: plannedTranscript,
        silence,
        sources: planned.sources,
        instructions: applyPromptAffixes(epData.instructions, readPromptAffixes(epData), refMap),
        styleGuide: epData.styleGuide?.trim() || undefined,
        count: mode === "clips" ? clampEditPlanClipCount(epData.count) : undefined,
        targetDurationSec: mode === "clips" && typeof epData.targetDurationSec === "number" ? epData.targetDurationSec : undefined,
        targetAspect: epData.targetAspect,
        platform: epData.platform?.trim() || undefined,
        userId: ctx.userId,
      })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.editPlanStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });
          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }
                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }
                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  // Unwrap the EDL plan: clips → bare Edl[] (fans out), tighten →
                  // Edl, chapters → { version, chapters }. ONE rule shared with the
                  // backend + reconcile (unwrapEditPlanOutput).
                  const plan = unwrapEditPlanOutput(job.output_data);
                  // A different plan clears the person's review; the same plan
                  // keeps it (decided 2026-10-05). The review the node holds NOW:
                  // generatedJson was reset at run start, the review was not.
                  const heldReview = useWorkflowStore.getState().nodes.find((n) => n.id === node.id)?.data as { editedEdl?: unknown } | undefined;
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    ...editPlanResultPatch(plan, heldReview?.editedEdl),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.editPlanComplete"));
                  resolve(plan === undefined ? "" : JSON.stringify(plan));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Edit plan failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.editPlanFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckEditPlan"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("apiErr.startEditPlan"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "camera-switch") {
    const csData = expectNodeOf(node, "camera-switch").data;
    const parseMaybe = (v: unknown): unknown => {
      if (typeof v !== "string") return v;
      try { return JSON.parse(v); } catch { return undefined; }
    };
    const edl = inputs.edl !== undefined ? parseMaybe(inputs.edl) : csData.edl;
    const transcript = inputs.transcript !== undefined ? parseMaybe(inputs.transcript) : csData.transcript;
    if (!edl || typeof edl !== "object") {
      toast.error(nodeRunError(csData.label, "nodeRun.cameraSwitchConnectEdl"));
      return Promise.reject(new Error("camera-switch requires an edit"));
    }
    if (!transcript || typeof transcript !== "object") {
      toast.error(nodeRunError(csData.label, "nodeRun.connectATranscriptToThe"));
      return Promise.reject(new Error("camera-switch requires a transcript"));
    }
    // Refused before charging (decided 2026-10-03), the same rules the payload
    // builder and the routes apply: one master-clock edit, speaker labels.
    const edlProblem = cameraSwitchEdlProblem(edl);
    if (edlProblem) {
      toast.error(nodeRunError(csData.label, "nodeRun.cameraSwitchOneEdit"));
      return Promise.reject(new Error(edlProblem));
    }
    if (transcriptSpeakerLabels(transcript).length === 0) {
      toast.error(nodeRunError(csData.label, "nodeRun.cameraSwitchNoSpeakers"));
      return Promise.reject(new Error("camera-switch: the transcript has no speaker labels"));
    }
    // A wired Speaker Map that produced nothing, or is not one, is refused (unwired: no change).
    const speakerMapProblem = cameraSwitchSpeakerMapProblem(inputs.speakerMapResult);
    if (speakerMapProblem) {
      toast.error(nodeRunError(csData.label, speakerMapProblem === "empty-speaker-map" ? "nodeRun.cameraSwitchSpeakerMapEmpty" : "nodeRun.cameraSwitchSpeakerMapNotAMap"));
      return Promise.reject(new Error(cameraSwitchSpeakerMapProblemText(speakerMapProblem)));
    }
    const settings = cameraSwitchSettingsPayload(csData, edl, transcript, { speakerMap: inputs.speakerMapResult });
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      currentJobProgress: undefined,
      // The pair is cleared once per run — by a single run, or the batch's
      // FIRST clip. A later clip that fails must not erase a pair an earlier
      // clip wrote: its transcript is what every render of the batch reads.
      ...(listIterationIndex === undefined || listIterationIndex === 0 ? { generatedJson: undefined } : {}),
      // A single run replaces the last per-clip batch: its clips must not fan
      // the next render out again (FAN_OUT_EACH_HANDLES). Inside a batch the
      // list execution writes the new batch when every clip has settled.
      ...(listIterationIndex === undefined ? { __listResults: undefined } : {}),
    });
    return new Promise<string>((resolve, reject) => {
      cameraSwitch({
        edl,
        transcript,
        ...settings,
        userId: ctx.userId,
      })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.cameraSwitchStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });
          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }
                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const out = (job.output_data ?? {}) as { json?: unknown; transcript?: unknown };
                  const pair = { edl: out.json, transcript: out.transcript };
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedJson: pair,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.cameraSwitchComplete"));
                  resolve(out.json === undefined ? "" : JSON.stringify(out.json));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Camera switch failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.cameraSwitchFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("apiErr.startCameraSwitch"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "assemble-narrated-video") {
    const assembleData = expectNodeOf(node, "assemble-narrated-video").data;
    const videoUrls = inputs.videoUrls ?? [];
    const audioUrls = inputs.audioUrls ?? [];

    if (videoUrls.length === 0) {
      toast.error(nodeRunError(assembleData.label, "nodeRun.needAtLeast1Video"));
      return Promise.reject(new Error("Need at least 1 video"));
    }
    // Pairing semantics: block i = video[i] + audio[i] (index-paired, per the
    // `video`/`audio` target handles' connection order). Audio SHORTER than
    // video is valid — trailing blocks are video-only passthrough. Audio
    // LONGER than video is a pre-flight validation error: fail before calling
    // the API instead of silently dropping the extra voice clips.
    if (audioUrls.length > videoUrls.length) {
      toast.error(
        nodeRunError(assembleData.label, "nodeRun.voiceClipsButOnlyVideo", { voiceCount: audioUrls.length, videoCount: videoUrls.length }),
      );
      return Promise.reject(new Error("More audio clips than video clips"));
    }

    const blocks = videoUrls.map((videoUrl, i) => {
      const audioUrl = audioUrls[i];
      return audioUrl ? { videoUrl, audioUrl } : { videoUrl };
    });

    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        assembleNarratedVideo({
          blocks,
          voiceVolume: assembleData.voiceVolume,
          clipAudioVolume: assembleData.clipAudioVolume,
          maxSlowdown: assembleData.maxSlowdown,
          trimStartFrames: assembleData.trimStartFrames,
          trimEndFrames: assembleData.trimEndFrames,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Assemble Narrated Video",
      ctx,
    );
  }

  if (runType === "merge-video-audio") {
    const videoUrl = inputs.videoUrl;
    const audioSources = inputs.audioSources ?? [];
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "merge-video-audio").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    if (audioSources.length === 0) {
      toast.error(
        nodeRunError(expectNodeOf(node, "merge-video-audio").data.label, "nodeRun.noAudioInput"),
      );
      return Promise.reject(new Error("No audio"));
    }
    const d = expectNodeOf(node, "merge-video-audio").data;
    const ts = d.trackSettings ?? {};
    const audioTracks = audioSources.map(
      (s: { url: string; sourceNodeId: string; sourceType?: string }) => {
        const setting = ts[s.sourceNodeId];
        return {
          url: s.url,
          startTime:
            setting?.startTime ?? d.audioOffsets?.[s.sourceNodeId] ?? 0,
          volume: setting?.volume ?? d.voiceoverVolume ?? 100,
          sourceType: s.sourceType as "audio" | "video" | undefined,
        };
      },
    );
    const keepOrig = d.keepOriginalAudio ?? true;
    const origVol = d.originalAudioVolume ?? d.backgroundVolume ?? 30;
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        mergeVideoAudioApi(
          videoUrl,
          audioTracks,
          origVol,
          keepOrig,
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Merge Video & Audio",
      ctx,
    );
  }

  // Replace Audio (Nodaro Cloud): the plugin's run, from the shared request
  // body (replace-audio-execute.ts); a node the body refuses fails before any call.
  if (runType === "replace-audio") {
    setUserPromptTemplate(undefined);
    return executeReplaceAudio(node, { videoUrl: inputs.videoUrl, musicUrls: inputs.musicUrls }, ctx, {
      updateNodeData: (id, patch) => useWorkflowStore.getState().updateNodeData(id, patch),
      poll: pollJobWithNodeUpdate,
      start: replaceAudio,
      toastError: (message) => guardedToast.error(message),
    });
  }

  if (runType === "trim-audio") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl ?? inputs.audioUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "trim-audio").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "trim-audio").data;
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () =>
        trimAudioApi(
          videoUrl,
          d.audioFormat,
          ctx.userId,
          d.startTime as number | undefined,
          d.endTime as number | undefined,
        ),
      "generatedAudioUrl",
      "Trim Audio",
      ctx,
    );
  }

  if (runType === "extract-audio") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(nodeRunError(expectNodeOf(node, "extract-audio").data.label, "nodeRun.noVideoInput"));
      return Promise.reject(new Error("No video"));
    }
    setUserPromptTemplate(undefined);
    return runProcessingNode(
      node.id,
      () => extractAudioApi(videoUrl, ctx.userId),
      "generatedAudioUrl",
      "Extract Audio",
      ctx,
    );
  }

  if (runType === "silence-detect") {
    const d = expectNodeOf(node, "silence-detect").data;
    // Accepts an audio OR a video source (the worker reads the shared audio
    // proxy either way).
    const sourceUrl = overrideMediaUrl ?? inputs.audioUrl ?? inputs.videoUrl;
    if (!sourceUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.connectAnAudioOrVideo"));
      return Promise.reject(new Error("No audio/video source"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    // Clear any stale result so a prior range table can't co-render with a
    // fresh running/failed state (mirrors video-analysis).
    updateNodeData(node.id, { ...RUN_START_RESET, generatedJson: undefined, currentJobProgress: undefined });
    setUserPromptTemplate(undefined);
    return new Promise<string>((resolve, reject) => {
      silenceDetectApi({
        audioUrl: sourceUrl,
        thresholdDb: d.thresholdDb,
        minSilenceMs: d.minSilenceMs,
        padMs: d.padMs,
        allRangesMinMs: d.allRangesMinMs,
        userId: ctx.userId,
      })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.silenceDetectStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }
                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }
                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const json = (job.output_data as Record<string, unknown> | undefined)?.json;
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedJson: json,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.silenceDetectComplete"));
                  resolve(json === undefined ? "" : JSON.stringify(json));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Silence detect failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.silenceDetectFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckSilenceDetect"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("nodeRun.failedToStartSilenceDetect"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "audio-sync") {
    const d = expectNodeOf(node, "audio-sync").data;
    // One row per upstream recording, ordered by the config-panel sourceOrder
    // (listed first, then wire order) — the SAME order the backend payload
    // builder applies. The source NODE id is each recording's id.
    const sources = orderAudioSyncSources(inputs.audioSyncSources ?? [], d.sourceOrder)
      .map((row) => ({ id: row.nodeId, url: row.url }));
    if (sources.length < AUDIO_SYNC_MIN_SOURCES) {
      toast.error(nodeRunError(d.label, "nodeRun.connectAtLeastRecordingsTo", { min: AUDIO_SYNC_MIN_SOURCES }));
      return Promise.reject(new Error("audio-sync requires at least two sources"));
    }
    if (sources.length > AUDIO_SYNC_MAX_SOURCES) {
      toast.error(nodeRunError(d.label, "nodeRun.atMostRecordingsCanBe", { max: AUDIO_SYNC_MAX_SOURCES, count: sources.length }));
      return Promise.reject(new Error("audio-sync takes at most six sources"));
    }
    // A reference whose recording was unwired falls back to the first source,
    // exactly as the backend does for a workflow run.
    const reference = effectiveAudioSyncReference(d.reference, sources.map((s) => s.id));
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, { ...RUN_START_RESET, generatedJson: undefined, currentJobProgress: undefined });
    setUserPromptTemplate(undefined);
    return new Promise<string>((resolve, reject) => {
      audioSyncApi({ sources, reference, userId: ctx.userId })
        .then(({ jobId }) => {
          guardedToast.info(tx("nodeRun.audioSyncStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
          updateNodeData(node.id, { currentJobId: jobId });

          let pollFailures = 0;
          const poll = ctx.trackInterval(
            setInterval(async () => {
              if (ctx.isWorkflowStale()) {
                ctx.untrackInterval(poll);
                reject(new WorkflowStaleError());
                return;
              }
              try {
                const job = await getJobStatusLeanForNode(jobId, node.id);
                pollFailures = 0;
                if (job.status === "processing" && job.progress != null) {
                  updateProgressIfChanged(node.id, job.progress, updateNodeData);
                }
                if (job.status === "completed" || job.status === "failed") {
                  if (shouldAbandonNode(node.id, jobId)) {
                    ctx.untrackInterval(poll);
                    resolve("");
                    return;
                  }
                }
                if (job.status === "completed") {
                  ctx.untrackInterval(poll);
                  const json = (job.output_data as Record<string, unknown> | undefined)?.json;
                  updateNodeData(node.id, {
                    executionStatus: "completed",
                    generatedJson: json,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.success(tx("nodeRun.audioSyncComplete"));
                  resolve(json === undefined ? "" : JSON.stringify(json));
                } else if (job.status === "failed") {
                  ctx.untrackInterval(poll);
                  const errMsg = job.error_message ?? "Audio sync failed";
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: errMsg,
                    errorDetail: job.error_detail ?? undefined,
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                  });
                  guardedToast.error(tx("nodeRun.audioSyncFailed"), { description: errMsg });
                  reject(failedJobError(errMsg, job));
                }
              } catch (err) {
                pollFailures++;
                if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
                  ctx.untrackInterval(poll);
                  if (shouldAbandonNode(node.id, jobId)) {
                    resolve("");
                    return;
                  }
                  updateNodeData(node.id, {
                    executionStatus: "failed",
                    errorMessage: jobGoneMessage(),
                    currentJobId: undefined,
                    currentJobProgress: undefined,
                    jobConnectionLost: undefined,
                  });
                  guardedToast.error(tx("nodeRun.failedToCheckAudioSync"));
                  reject(err);
                }
              }
            }, 2000),
          );
        })
        .catch((err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            currentJobId: undefined,
            currentJobProgress: undefined,
          });
          if (!checkStorageError(err, ctx)) {
            const description = err instanceof Error ? err.message : tx("lib.unknownError");
            guardedToast.error(tx("nodeRun.failedToStartAudioSync"), {
              description,
              ...walletOfferToastOptions(err, description),
            });
          }
          reject(err);
        });
    });
  }

  if (runType === "split-media") {
    const d = expectNodeOf(node, "split-media").data;
    const videoUrl = inputs.videoUrl;
    const audioUrl = inputs.audioUrl;
    const shotsMode = d.mode === "shots";
    if (!videoUrl && !audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noVideoOrAudioInput"));
      return Promise.reject(new Error("No input"));
    }
    // Shots mode cuts a video at its shots: a sound file alone has none, and a
    // separate one is not cut at the video's (the server refuses both the same way).
    if (shotsMode && (!videoUrl || audioUrl)) {
      toast.error(nodeRunError(d.label, videoUrl ? "nodeRun.splitShotsNoAudio" : "nodeRun.noVideoInput"));
      return Promise.reject(new Error(videoUrl ? "Shots mode takes no audio input" : "No video"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, { ...RUN_START_RESET });
    setUserPromptTemplate(undefined);
    return new Promise<string>((resolve, reject) => {
      splitMediaApi(shotsMode
        ? { videoUrl: videoUrl || undefined, mode: "shots", userId: ctx.userId }
        : {
          videoUrl: videoUrl || undefined,
          audioUrl: audioUrl || undefined,
          chunkDuration: d.chunkDuration || 10,
          minPartDuration: d.minPartDuration,
          audioFormat: d.audioFormat || "mp3",
          userId: ctx.userId,
        }).then(({ jobId }) => {
        toast.info(tx("nodeRun.splitIntoChunksStarted"), { description: tx("run.jobIdLine", { id: jobId }) });
        updateNodeData(node.id, { currentJobId: jobId });
        const poll = setInterval(async () => {
          try {
            const job = await getJobStatusLeanForNode(jobId, node.id);
            if (job.progress != null) updateProgressIfChanged(node.id, job.progress, updateNodeData);
            if (job.status === "completed" || job.status === "failed") {
              if (shouldAbandonNode(node.id, jobId)) {
                // Run discarded/replaced — the job still lands in My Library,
                // but we must not write its result/error onto the canvas.
                clearInterval(poll);
                resolve("");
                return;
              }
            }
            if (job.status === "completed") {
              clearInterval(poll);
              const od = job.output_data as Record<string, unknown>;
              const videoUrls = od.videoUrls as string[] | undefined;
              const audioUrls = od.audioUrls as string[] | undefined;
              // The parts stay on the node (its card and results) and reach the
              // next node through its wires — an Each wire runs it once per part.
              // No Upload node per part any more: a long video made hundreds.
              updateNodeData(node.id, {
                executionStatus: "completed",
                generatedVideoUrls: videoUrls,
                generatedAudioUrls: audioUrls,
                generatedShots: Array.isArray(od.shots) ? (od.shots as SplitMediaData["generatedShots"]) : undefined,
                generatedItems: [...(audioUrls ?? []), ...(videoUrls ?? [])],
                currentJobId: undefined,
                currentJobProgress: undefined,
              });

              toast.success(tx("nodeRun.splitIntoChunksCompleteChunks", { count: String(od.chunkCount) }));
              resolve((videoUrls?.[0] ?? audioUrls?.[0]) as string);
            } else if (job.status === "failed") {
              clearInterval(poll);
              updateNodeData(node.id, { executionStatus: "failed", errorMessage: job.error_message ?? "Failed", errorDetail: job.error_detail ?? undefined, currentJobId: undefined });
              toast.error(tx("nodeRun.splitIntoChunksFailed", { error: job.error_message ?? tx("run.unknownError") }));
              reject(failedJobError(job.error_message ?? "Failed", job));
            }
          } catch {
            clearInterval(poll);
            if (shouldAbandonNode(node.id, jobId)) {
              // Run discarded/replaced — don't write a failure to the canvas.
              resolve("");
              return;
            }
            updateNodeData(node.id, { executionStatus: "failed", currentJobId: undefined });
            reject(new Error("Polling failed"));
          }
        }, 2000);
        ctx.trackInterval(poll);
      }).catch((err) => {
        // A credits refusal opens its dialog; the node then keeps its sentence. What a deployment's
        // wallet said when it declined the start is told on the node as the run rejects (executeNode).
        const creditsDialog = promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        updateNodeData(node.id, { executionStatus: "failed", currentJobId: undefined, ...(creditsDialog && err instanceof Error ? { errorMessage: err.message } : {}) });
        reject(err);
      });
    });
  }

  if (runType === "trim-video") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "trim-video").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "trim-video").data;
    setUserPromptTemplate(undefined);
    // The fields of the node's mode only, as the workflow run sends them and the pill prices them
    // (`trimVideoRunFields`): a setting left from another mode never reaches the worker, and an end of 0 is no end.
    const run = trimVideoRunFields(d as unknown as Record<string, unknown>) as {
      trimMode: NonNullable<TrimVideoData["trimMode"]>
      startTime?: number
      endTime?: number
      trimStartFrames?: number
      trimEndFrames?: number
      trimStartSeconds?: number
      trimEndSeconds?: number
      keepFirstSeconds?: number
      keepLastSeconds?: number
      smartLoopCut: boolean
      smartLoopCutLookback?: number
    };
    const { nodes: trimNodes, edges: trimEdges } = runGraph();
    const upstreamDuration = getUpstreamDuration(node.id, trimNodes, trimEdges, runWireDurationReader(trimNodes, trimEdges, videoUrl));
    return runProcessingNode(
      node.id,
      () =>
        trimVideoApi(
          videoUrl,
          run.startTime as number,
          run.endTime,
          ctx.userId,
          d.outputSilentVideo,
          {
            trimStartFrames: run.trimStartFrames,
            trimEndFrames: run.trimEndFrames,
            trimStartSeconds: run.trimStartSeconds,
            trimEndSeconds: run.trimEndSeconds,
            keepFirstSeconds: run.keepFirstSeconds,
            keepLastSeconds: run.keepLastSeconds,
            smartLoopCut: run.smartLoopCut,
            smartLoopCutLookback: run.smartLoopCutLookback,
            losslessKeyframe: run.trimMode !== "smart-loop-cut" && d.losslessKeyframe === true ? true : undefined,
            trimMode: run.trimMode,
            upstreamDuration,
          },
        ),
      "generatedVideoUrl",
      "Trim Video",
      ctx,
      (od) => ({
        generatedSilentVideoUrl: od.videoUrlSilent as string | undefined,
      }),
      undefined,
      // The length of the file the Trim cut, on the result row: what the step after it is handed.
      (od) => runResultIdentity("trim-video", od),
    );
  }

  if (runType === "extract-frame") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "extract-frame").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "extract-frame").data;
    return runProcessingNode(
      node.id,
      () =>
        extractFrameApi(videoUrl, d.mode || "first", d.timestamp || undefined, ctx.userId, {
          frameIndex: d.mode === "frame-index" ? d.frameIndex : undefined,
          framesFromEnd: d.mode === "frame-from-end" ? d.framesFromEnd : undefined,
        }),
      "generatedImageUrl",
      "Extract Frame",
      ctx,
    );
  }

  if (runType === "transcode-video") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "transcode-video").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "transcode-video").data;
    return runProcessingNode(
      node.id,
      () =>
        transcodeVideoApi(
          videoUrl,
          d.codec || undefined,
          d.crf ?? undefined,
          d.resolution || undefined,
          d.audioBitrate || undefined,
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Transcode Video",
      ctx,
    );
  }

  if (runType === "manual-edit") {
    const meData = expectNodeOf(node, "manual-edit").data;
    const mode = meData.mode ?? "bypass";

    // Collect all input assets
    const inputAssets = (inputs.inputAssets as Array<{ nodeId: string; url: string; type: string }>) ?? [];
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;

    // Store assets on node for FreeCut to use
    const { updateNodeData: setNodeData } = useWorkflowStore.getState();
    if (inputAssets.length > 0 || videoUrl) {
      setNodeData(node.id, {
        inputAssets: inputAssets.length > 0 ? inputAssets : videoUrl ? [{ nodeId: "upstream", url: videoUrl, type: "video" as const }] : [],
        inputVideoUrl: videoUrl ?? inputAssets.find(a => a.type === "video")?.url,
      });
    }

    if (mode === "bypass") {
      const outputUrl = videoUrl ?? inputAssets.find(a => a.type === "video")?.url ?? inputAssets[0]?.url;
      if (!outputUrl) {
        toast.error(nodeRunError(meData.label, "nodeRun.noInputAssetsConnected"));
        return Promise.reject(new Error("No input"));
      }
      setNodeData(node.id, { executionStatus: "completed", generatedVideoUrl: outputUrl });
      return Promise.resolve(outputUrl);
    }

    // Wait mode
    if (!videoUrl && inputAssets.length === 0) {
      toast.error(nodeRunError(meData.label, "nodeRun.noInputAssetsConnected"));
      return Promise.reject(new Error("No input"));
    }
    setNodeData(node.id, {
      executionStatus: "awaiting-user",
      errorMessage: undefined,
    });
    guardedToast.info(tx("nodeRun.manualEditRequiredClickOpen"));
    return new Promise<string>((resolve, reject) => {
      pendingManualEdits.set(node.id, { resolve: () => resolve(""), reject });
    });
  }

  if (runType === "speed-ramp") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "speed-ramp").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "speed-ramp").data;
    return runProcessingNode(
      node.id,
      () => speedRampApi(videoUrl, d.speed, d.adjustAudio, ctx.userId, {
        reverse: d.reverse,
        audioMode: d.audioMode,
        quality: d.quality,
        ramps: d.ramps,
      }),
      "generatedVideoUrl",
      "Adjust Speed",
      ctx,
    );
  }

  if (runType === "loop-video") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "loop-video").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    // The one reading of the Loop's settings (its older `loops` count included) every run and quote share.
    const d = loopVideoRunFields(node.data as Record<string, unknown>) as Pick<LoopVideoData, "mode" | "repeatCount" | "targetDuration" | "smartLoopCutBeforeRepeat" | "smartLoopCutLookback">;
    const { nodes: loopNodes, edges: loopEdges } = runGraph();
    const upstreamDuration = getUpstreamDuration(node.id, loopNodes, loopEdges, runWireDurationReader(loopNodes, loopEdges, videoUrl));
    return runProcessingNode(
      node.id,
      () =>
        loopVideoApi(
          videoUrl,
          d.mode ?? "repeat",
          d.repeatCount,
          d.targetDuration,
          ctx.userId,
          {
            smartLoopCutBeforeRepeat: d.smartLoopCutBeforeRepeat,
            smartLoopCutLookback: d.smartLoopCutLookback,
            upstreamDuration,
          },
        ),
      "generatedVideoUrl",
      "Loop Video",
      ctx,
    );
  }

  if (runType === "fade-video") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "fade-video").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "fade-video").data;
    return runProcessingNode(
      node.id,
      () =>
        fadeVideoApi(
          videoUrl,
          d.fadeIn !== false,
          d.fadeInDuration ?? 0.5,
          d.fadeOut !== false,
          d.fadeOutDuration ?? 0.5,
          d.color ?? "black",
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Fade In/Out",
      ctx,
    );
  }

  if (runType === "mask-composite") {
    const d = expectNodeOf(node, "mask-composite").data;
    // The foreground rides the ordinary `video` handle; `background` and
    // `mask-video` are routed by handle in node-input-resolver (mirrors the
    // backend input-resolver + payload-builder `case "mask-composite"`).
    // Pixelate / blur / solid fill from the background: no foreground is required or
    // sent (a wired one, or a media override, is ignored — the override names
    // the foreground, which those fills do not use).
    const settings = resolveMaskCompositeSettings(d);
    const usesForeground = maskCompositeUsesForeground(settings.fill);
    const foregroundUrl = usesForeground ? overrideMediaUrl ?? inputs.videoUrl : undefined;
    const backgroundUrl = inputs.backgroundVideoUrl;
    const maskUrl = inputs.maskUrl;
    if (usesForeground && !foregroundUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.maskCompositeNoForeground"));
      return Promise.reject(new Error("No foreground video"));
    }
    if (!backgroundUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.maskCompositeNoBackground"));
      return Promise.reject(new Error("No background video"));
    }
    if (!maskUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.maskCompositeNoMask"));
      return Promise.reject(new Error("No mask video"));
    }
    return runProcessingNode(
      node.id,
      () =>
        maskCompositeApi({
          ...(foregroundUrl ? { foregroundUrl } : {}),
          backgroundUrl,
          maskUrl,
          ...settings,
          userId: ctx.userId,
        }),
      "generatedVideoUrl",
      "Mask Composite",
      ctx,
    );
  }

  if (runType === "still-to-video") {
    const d = expectNodeOf(node, "still-to-video").data;
    const imageUrl = overrideMediaUrl ?? inputs.imageUrl;
    const audioUrl = inputs.audioUrl;
    if (!imageUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noImageInput"));
      return Promise.reject(new Error("No image"));
    }
    if (!audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioInputTheAudio"));
      return Promise.reject(new Error("No audio"));
    }
    return runProcessingNode(
      node.id,
      () =>
        stillToVideoApi(
          imageUrl,
          audioUrl,
          d.motion ?? "none",
          d.intensity ?? 3,
          d.resolution ?? "1080p",
          d.aspectRatio ?? "16:9",
          d.fps ?? 30,
          d.fit ?? "cover",
          d.padColor ?? "#000000",
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Still to Video",
      ctx,
    );
  }

  if (runType === "slideshow") {
    const d = expectNodeOf(node, "slideshow").data;
    const imageUrls = (inputs.imageUrls as string[] | undefined) ?? [];
    if (imageUrls.length < 2) {
      toast.error(
        imageUrls.length === 1
          ? nodeRunError(d.label, "nodeRun.slideshowNeedsAtLeast2")
          : nodeRunError(d.label, "nodeRun.noImagesWiredFeedA"),
      );
      return Promise.reject(new Error("Not enough images"));
    }
    if (imageUrls.length > 100) {
      toast.error(nodeRunError(d.label, "nodeRun.imagesTheCapIs100", { count: imageUrls.length }));
      return Promise.reject(new Error("Too many images"));
    }
    return runProcessingNode(
      node.id,
      () =>
        slideshowApi(
          imageUrls,
          inputs.audioUrl,
          d.perImageDuration ?? 3,
          resolveSlideshowTransition((inputs.transition as string | undefined) ?? "cut"),
          d.transitionDuration ?? 0.5,
          d.motion ?? "none",
          d.intensity ?? 3,
          d.resolution ?? "1080p",
          d.aspectRatio ?? "16:9",
          d.fps ?? 30,
          d.fit ?? "cover",
          d.padColor ?? "#000000",
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Slideshow",
      ctx,
      (outputData) => ({
        // Disclosure fields — the Case-C factor must be visible ON THE NODE.
        ...(outputData.scaleFactor !== undefined ? { lastScaleFactor: outputData.scaleFactor as number } : {}),
        ...(outputData.appliedTransition !== undefined ? { lastAppliedTransition: outputData.appliedTransition as string } : {}),
        ...(outputData.slideCount !== undefined ? { lastSlideCount: outputData.slideCount as number } : {}),
        ...(outputData.silent !== undefined ? { lastSilent: outputData.silent as boolean } : {}),
      }),
    );
  }

  if (runType === "resize-video") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "resize-video").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "resize-video").data;
    return runProcessingNode(
      node.id,
      () =>
        resizeVideoApi(
          videoUrl,
          d.targetAspect,
          d.method,
          d.padColor || undefined,
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Resize Video",
      ctx,
    );
  }

  if (runType === "social-media-format") {
    const mediaUrl = overrideMediaUrl ?? inputs.videoUrl ?? inputs.imageUrl;
    if (!mediaUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "social-media-format").data.label, "nodeRun.noMediaInput"),
      );
      return Promise.reject(new Error("No media"));
    }
    const d = expectNodeOf(node, "social-media-format").data;
    const spec = PLATFORM_SPECS[d.specKey];
    if (!spec) {
      toast.error(nodeRunError(d.label, "nodeRun.invalidSpecKey", { key: d.specKey }));
      return Promise.reject(new Error("Invalid spec key"));
    }
    const mediaType: "image" | "video" = inputs.videoUrl ? "video" : "image";
    return runProcessingNode(
      node.id,
      () =>
        socialMediaFormatApi(
          mediaUrl,
          mediaType,
          d.specKey,
          spec.width,
          spec.height,
          d.method,
          d.padColor || undefined,
          ctx.userId,
        ),
      "generatedVideoUrl",
      "Social Media Format",
      ctx,
    );
  }

  if (runType === "audio-fx") {
    const d = expectNodeOf(node, "audio-fx").data;
    const audioUrl = overrideMediaUrl ?? inputs.audioUrl;
    if (!audioUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioInput"));
      return Promise.reject(new Error("No audio input"));
    }
    return runProcessingNode(
      node.id,
      () =>
        audioFxApi({
          audioUrl,
          preset: d.preset,
          mix: d.mix,
          delayMs: d.delayMs,
          decay: d.decay,
          eqLow: d.eqLow,
          eqHigh: d.eqHigh,
          userId: ctx.userId,
        }),
      "generatedAudioUrl",
      "Audio FX",
      ctx,
    );
  }

  if (runType === "adjust-volume") {
    const videoUrl = inputs.videoUrl;
    const audioUrl = inputs.audioUrl;
    const inputUrl = overrideMediaUrl ?? videoUrl ?? audioUrl;
    if (!inputUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "adjust-volume").data.label, "nodeRun.noAudioOrVideoInput2"),
      );
      return Promise.reject(new Error("No input"));
    }
    const inputType: "video" | "audio" = videoUrl ? "video" : "audio";
    const outputKey: "generatedVideoUrl" | "generatedAudioUrl" =
      inputType === "video" ? "generatedVideoUrl" : "generatedAudioUrl";
    const d = expectNodeOf(node, "adjust-volume").data;
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, { lastInputType: inputType });
    return runProcessingNode(
      node.id,
      () =>
        adjustVolumeApi(
          inputUrl,
          inputType,
          d.volume,
          d.normalize,
          d.fadeIn,
          d.fadeOut,
          ctx.userId,
        ),
      outputKey,
      "Adjust Volume",
      ctx,
    );
  }

  if (runType === "pitch-tempo") {
    const videoUrl = inputs.videoUrl;
    const audioUrl = inputs.audioUrl;
    const inputUrl = overrideMediaUrl ?? videoUrl ?? audioUrl;
    const d = expectNodeOf(node, "pitch-tempo").data;
    if (!inputUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noAudioOrVideoInput2"));
      return Promise.reject(new Error("No input"));
    }
    // The wire's kind is only a first guess (it picks the pip while the run
    // is in flight): the server decides audio vs video from the media's
    // ACTUAL streams, so a video-wired audio-only file comes back as audio.
    // Accept either output and settle `lastInputType` from the job's own
    // `inputType`, clearing the other medium's stale URL.
    const inputType: "video" | "audio" = videoUrl ? "video" : "audio";
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, { lastInputType: inputType });
    return runProcessingNode(
      node.id,
      () =>
        pitchTempoApi({
          inputUrl,
          inputType,
          semitones: d.semitones,
          tempo: d.tempo,
          preserveFormants: d.preserveFormants,
          userId: ctx.userId,
        }),
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Pitch & Tempo",
      ctx,
      (od) =>
        od.inputType === "video" || (od.videoUrl && !od.audioUrl)
          ? { lastInputType: "video", generatedAudioUrl: undefined }
          : { lastInputType: "audio", generatedVideoUrl: undefined },
    );
  }

  if (runType === "add-captions") {
    const videoUrl = overrideMediaUrl ?? inputs.videoUrl;
    if (!videoUrl) {
      toast.error(
        nodeRunError(expectNodeOf(node, "add-captions").data.label, "nodeRun.noVideoInput"),
      );
      return Promise.reject(new Error("No video"));
    }
    const d = expectNodeOf(node, "add-captions").data;
    // A wired caption plan (spec §6.2): the opening line is Hook Plate, the rest
    // this node's style — the ONE shared composition the DAG engine runs, checked
    // against the route's segment schema before the request. The request carries
    // only videoUrl and segments (no lever can leak into the plate). Nothing
    // timed → the video passes through, free.
    if (inputs.captionPlan !== undefined) {
      const styled = styleCaptionPlan(inputs.captionPlan, node.data as Record<string, unknown>, { segmentsFor: hookPlateCaptionSegments, leverKeys: CAPTION_SEGMENT_LEVER_KEYS });
      if ("error" in styled) {
        toast.error(nodeRunText(d.label, styled.error));
        return Promise.reject(new Error(styled.error));
      }
      const pass = captionPlanPassThrough({ videoUrl, planWired: true, segmentCount: styled.segments.length });
      if (pass) return Promise.resolve(completeAsPassThrough(node.id, pass));
      return runProcessingNode(
        node.id,
        () => addCaptionsApi(videoUrl, "", undefined, undefined, undefined, undefined, undefined, ctx.userId, { segments: styled.segments }),
        "generatedVideoUrl",
        "Add Captions",
        ctx,
      );
    }
    // Wired text first, then the node's OWN `text` — the same precedence the DAG
    // engine uses (payload-builder: `resolvedInputs.prompt || resolveRefs(data.text)`).
    // Reading only `inputs.prompt` dropped the authored text of every imported /
    // agent-written / MCP node (the canvas panel has no text field, but the field
    // is real and the backend honours it), so the run silently burned an
    // auto-transcription instead of the caption the author wrote.
    const text = inputs.prompt || resolveTextRefs(typeof d.text === "string" ? d.text : undefined, refMap) || "";
    // Numeric levers coerced with the SAME helper the DAG engine applies
    // (payload-builder → normalizeCaptionNumericLevers): a node written by an
    // agent / import / template never passed the panel's clamp, so without this
    // the canvas run 400s on a fontSize the orchestrator silently renders at 12
    // — one node, two engines, two answers. A null lever is dropped, never sent.
    const levers: { fontSize?: number; fontWeight?: number; strokeWidth?: number; positionY?: number; maxWordsPerLine?: number } =
      normalizeCaptionNumericLevers({
        fontSize: d.fontSize,
        fontWeight: d.fontWeight,
        strokeWidth: d.strokeWidth,
        positionY: d.positionY,
        maxWordsPerLine: d.maxWordsPerLine,
      });
    // Mirror of the route's superRefine: text, a wired transcript, or
    // auto-transcribe (opt-OUT, worker semantics — undefined means "transcribe
    // the video"). The old guard read the flag opt-IN against a value nothing
    // ever writes, which made every style unrunnable from a bare video (#759).
    const preflightError = addCaptionsPreflight(d, { text, transcript: inputs.transcript });
    if (preflightError) {
      toast.error(preflightError);
      return Promise.reject(new Error("No caption source"));
    }
    return runProcessingNode(
      node.id,
      () =>
        addCaptionsApi(
          videoUrl,
          text,
          d.style,
          d.position,
          levers.fontSize,
          d.color,
          d.backgroundColor as string | undefined,
          ctx.userId,
          {
            autoTranscribe: d.autoTranscribe,
            transcribeProvider: d.transcribeProvider,
            // Transcript wired into the `transcript` handle (resolver output);
            // wordLevel is node data. Matches the DAG payload-builder.
            transcript: inputs.transcript,
            wordLevel: d.wordLevel,
            // Caption look levers. Styling levers apply to every style;
            // addCaptionsApi drops only highlightColor + animate for a static
            // subtitle (KINETIC_ONLY_CAPTION_LEVER_KEYS).
            look: d.look,
            fontFamily: d.fontFamily,
            fontWeight: levers.fontWeight,
            strokeColor: d.strokeColor,
            strokeWidth: levers.strokeWidth,
            highlightColor: d.highlightColor,
            uppercase: d.uppercase,
            positionY: levers.positionY,
            animate: d.animate,
            maxWordsPerLine: levers.maxWordsPerLine,
          },
        ),
      "generatedVideoUrl",
      "Add Captions",
      ctx,
    );
  }

  if (runType === "mix-audio") {
    const mixData = expectNodeOf(node, "mix-audio").data;
    let sourceEntries = inputs.audioUrlsWithSourceIds ?? [];

    // Apply trackOrder to reorder audio inputs
    if (mixData.trackOrder?.length && sourceEntries.length > 1) {
      sourceEntries = applyMediaOrder(
        sourceEntries.map((e) => ({ id: e.nodeId, ...e })),
        mixData.trackOrder,
      ).map((e) => ({ nodeId: e.nodeId, url: e.url }));
    }

    const audioUrls = sourceEntries.map((e) => e.url);
    if (audioUrls.length < 2) {
      toast.error(
        nodeRunError(mixData.label, "nodeRun.needAtLeast2Audio"),
      );
      return Promise.reject(new Error("Need at least 2 audio tracks"));
    }
    const volumes = sourceEntries.map(
      (e) => mixData.trackVolumes?.[e.nodeId] ?? 100,
    );
    // Ducking is keyed by node id on the node; the API wants the key track's
    // index in the final order. A key that is no longer connected is no duck.
    const duckIndex = mixData.duckUnder
      ? sourceEntries.findIndex((e) => e.nodeId === mixData.duckUnder)
      : -1;
    const duck =
      duckIndex >= 0
        ? {
            under: duckIndex,
            ...(typeof mixData.duckAmount === "number" &&
            Number.isFinite(mixData.duckAmount)
              ? { amount: Math.min(100, Math.max(0, mixData.duckAmount)) }
              : {}),
          }
        : undefined;
    const endAt = duck && mixData.endAt === "voice" ? ("voice" as const) : undefined;
    return runProcessingNode(
      node.id,
      () => mixAudioApi(audioUrls, volumes, ctx.userId, duck, endAt),
      "generatedAudioUrl",
      "Mix Audio",
      ctx,
    );
  }

  if (runType === "combine-audio") {
    const combineData = expectNodeOf(node, "combine-audio").data;
    let sourceEntries = inputs.audioUrlsWithSourceIds ?? [];

    // Apply segmentOrder to reorder audio inputs
    if (combineData.segmentOrder?.length && sourceEntries.length > 1) {
      sourceEntries = applyMediaOrder(
        sourceEntries.map((e) => ({ id: e.nodeId, ...e })),
        combineData.segmentOrder,
      ).map((e) => ({ nodeId: e.nodeId, url: e.url }));
    }

    const segments = sourceEntries.map((e) => {
      const settings = combineData.segmentSettings?.[e.nodeId] ?? {};
      return {
        url: e.url,
        ...(settings.startTime != null ? { startTime: settings.startTime } : {}),
        ...(settings.endTime != null ? { endTime: settings.endTime } : {}),
      };
    });
    if (segments.length === 0) {
      toast.error(
        nodeRunError(combineData.label, "nodeRun.needAtLeast1Audio"),
      );
      return Promise.reject(new Error("Need at least 1 audio segment"));
    }
    return runProcessingNode(
      node.id,
      () => combineAudioApi({ segments, userId: ctx.userId }),
      "generatedAudioUrl",
      "Combine Audio",
      ctx,
    );
  }

  if (runType === "video-composer") {
    const d = expectNodeOf(node, "video-composer").data;
    const composerPrompt = inputs.prompt || d.compositionPrompt;
    if (!composerPrompt?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noCompositionPromptSet"));
      return Promise.reject(new Error("No composition prompt"));
    }
    if (!ctx.userId) {
      toast.error(tx("nodeRun.notAuthenticated"));
      return Promise.reject(new Error("Not authenticated"));
    }
    const assets = collectMediaAssets(node, edges, nodes);
    if (assets.length === 0) {
      toast.error(nodeRunError(d.label, "nodeRun.noMediaAssetsConnected"));
      return Promise.reject(new Error("No media assets"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      sceneGraph: undefined,
    });
    return generateSceneGraph({
      prompt: composerPrompt,
      assets,
      fps: d.fps,
      aspectRatio: d.aspectRatio,
      durationSeconds: d.durationSeconds,
      userId: ctx.userId,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    })
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          sceneGraph: result.sceneGraph,
        });
        guardedToast.success(tx("nodeRun.compositionGenerated"));
        return "plan-ready";
      })
      .catch((err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        throw err;
      });
  }

  if (runType === "after-effects") {
    const d = expectNodeOf(node, "after-effects").data;
    const aePrompt = inputs.prompt || d.effectPrompt;
    if (!aePrompt?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noEffectPromptSet"));
      return Promise.reject(new Error("No effect prompt"));
    }
    if (!ctx.userId) {
      toast.error(tx("nodeRun.notAuthenticated"));
      return Promise.reject(new Error("Not authenticated"));
    }
    // Use resolved inputs from resolveNodeInputs (matches backend routing)
    const inputVideoUrl = inputs.videoUrl || d.inputVideoUrl;
    if (!inputVideoUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noVideoInputConnected"));
      return Promise.reject(new Error("No video input"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      effectPlan: undefined,
      inputVideoUrl,
    });
    const aeWidth = d.width ?? 1920;
    const aeHeight = d.height ?? 1080;
    return generateAfterEffects({
      prompt: aePrompt,
      inputVideoUrl,
      fps: d.fps,
      width: aeWidth,
      height: aeHeight,
      durationSeconds: d.durationSeconds,
      userId: ctx.userId,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    })
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          effectPlan: result.effectPlan,
        });
        guardedToast.success(tx("nodeRun.afterEffectsPlanGenerated"));
        return "plan-ready";
      })
      .catch((err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        throw err;
      });
  }

  if (runType === "lottie-overlay") {
    const d = expectNodeOf(node, "lottie-overlay").data;
    // Typed prompt resolves {Node Label} / {variable || default} refs (factory
    // presets lean on the default-value tokens); wired inputs.prompt was
    // already resolved by the generic pass above.
    const loPrompt = inputs.prompt || resolveTextRefs(d.overlayPrompt, refMap);
    if (!loPrompt?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noOverlayPromptSet"));
      return Promise.reject(new Error("No overlay prompt"));
    }
    if (!ctx.userId) {
      toast.error(tx("nodeRun.notAuthenticated"));
      return Promise.reject(new Error("Not authenticated"));
    }
    // Use resolved inputs for video URL (matches backend routing)
    const inputVideoUrl = inputs.videoUrl || d.inputVideoUrl;
    // Lottie assets still need edge iteration for handle-specific collection
    const lottieAssets: Array<{ id: string; url: string; name: string }> = [];
    const loIncomingEdges = edges.filter((e) => e.target === node.id);
    for (const edge of loIncomingEdges) {
      if (edge.targetHandle !== "lottie") continue;
      const sourceNode = nodes.find((n) => n.id === edge.source);
      if (!sourceNode) continue;
      // Pass the sourceHandle so a motion-graphics `lottie` source resolves to
      // its authored Lottie URL (data.lottieUrl) instead of the plan marker
      // (default handle). Mirrors backend input-resolver's lottie routing.
      const output = extractNodeOutput(sourceNode, edge.sourceHandle ?? undefined);
      if (output && (output.startsWith("http") || output.startsWith("/"))) {
        lottieAssets.push({
          id: sourceNode.id,
          url: output,
          name: (sourceNode.data as Record<string, unknown>).label as string ?? "Lottie Asset",
        });
      }
    }
    if (!inputVideoUrl) {
      toast.error(nodeRunError(d.label, "nodeRun.noVideoInputConnected"));
      return Promise.reject(new Error("No video input"));
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      overlayPlan: undefined,
      inputVideoUrl,
    });
    return generateLottieOverlay({
      prompt: loPrompt,
      inputVideoUrl,
      fps: d.fps,
      width: d.width ?? 1920,
      height: d.height ?? 1080,
      durationSeconds: d.durationSeconds,
      lottieAssets: lottieAssets.length > 0 ? lottieAssets : undefined,
      userId: ctx.userId,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    })
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          overlayPlan: result.overlayPlan,
        });
        guardedToast.success(tx("nodeRun.lottieOverlayPlanGenerated"));
        return "plan-ready";
      })
      .catch((err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        throw err;
      });
  }

  if (runType === "3d-title") {
    const d = expectNodeOf(node, "3d-title").data;
    const tdPrompt = applyPromptAffixes(inputs.prompt || d.titlePrompt, readPromptAffixes(d), refMap);
    if (!tdPrompt?.trim()) {
      toast.error(nodeRunError(d.label, "nodeRun.noTitlePromptSet"));
      return Promise.reject(new Error("No title prompt"));
    }
    if (!ctx.userId) {
      toast.error(tx("nodeRun.notAuthenticated"));
      return Promise.reject(new Error("Not authenticated"));
    }
    const tdIncomingEdges = edges.filter((e) => e.target === node.id);
    let backgroundMediaUrl: string | undefined;
    for (const edge of tdIncomingEdges) {
      if (edge.targetHandle === "background") {
        const sourceNode = nodes.find((n) => n.id === edge.source);
        if (sourceNode) {
          const output = extractNodeOutput(sourceNode);
          if (output && (output.startsWith("http") || output.startsWith("/"))) {
            backgroundMediaUrl = output;
            break;
          }
        }
      }
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      titlePlan: undefined,
      backgroundMediaUrl,
    });
    const dims = ASPECT_RATIO_DIMENSIONS[d.aspectRatio] ?? { width: 1920, height: 1080 };
    return generate3DTitle({
      prompt: tdPrompt,
      fps: d.fps,
      aspectRatio: d.aspectRatio,
      width: dims.width,
      height: dims.height,
      durationSeconds: d.durationSeconds,
      backgroundColor: d.backgroundColor,
      backgroundMediaUrl,
      userId: ctx.userId,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    })
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          titlePlan: result.titlePlan,
        });
        guardedToast.success(tx("nodeRun.3dTitlePlanGenerated"));
        return "plan-ready";
      })
      .catch((err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        throw err;
      });
  }

  // ── 3D Scene previz ───────────────────────────────────────────────────
  // Both nodes author a validated `Scene3DPlan` REVISION (they never render);
  // the MP4 comes from a downstream render-video reading the same plan through
  // COMPOSER_PLAN_MAP. Both routes answer `{ jobId }` and finish with
  // `output_data.scenePlan`, so both go through `runScene3DJob`.
  if (runType === "generate-3d-scene") {
    const g3d = expectNodeOf(node, "generate-3d-scene").data;
    // The typed brief with a wired prompt APPENDED (a Video Analysis's
    // breakdown under the author's directions), or placed by `{Label}` — the
    // backend's promptFor("generate-3d-scene", true).
    const g3dPrompt = promptOf("generate-3d-scene", true);
    if (!g3dPrompt.trim()) {
      toast.error(nodeRunError(g3d.label, "nodeRun.noScenePromptSet"));
      return Promise.reject(new Error("No scene prompt"));
    }
    // Before the request, as the orchestrator refuses it: an analysis of a
    // long video outgrows the brief; the video itself on References does not.
    const g3dLength = g3dPrompt.trim().length;
    if (g3dLength > SCENE3D_BRIEF_MAX_CHARS) {
      toast.error(nodeRunError(g3d.label, "nodeRun.scenePromptTooLong", {
        count: formatNumber(g3dLength),
        max: formatNumber(SCENE3D_BRIEF_MAX_CHARS),
      }));
      return Promise.reject(new Error("Scene prompt too long"));
    }
    const g3dRefs = resolveScene3DReferences({
      nodeId: node.id,
      references: g3d.references,
      edges,
      outputOf: (sourceId) => {
        const sourceNode = nodes.find((n) => n.id === sourceId);
        if (!sourceNode) return undefined;
        const output = extractNodeOutput(sourceNode);
        return output === "plan-ready" ? undefined : output;
      },
      roles: g3d.referenceRoles,
      objectIds: g3d.referenceObjectIds,
      isVideoUrl: (url) => VIDEO_URL_RE.test(url),
    });
    // Refuse an over-wired run BEFORE the request — a charged generation that
    // silently ignored half the references is worse than not starting.
    const g3dLimit = checkScene3DReferenceLimit(g3dRefs);
    if (!g3dLimit.ok) {
      toast.error(nodeRunText(g3d.label, g3dLimit.message));
      return Promise.reject(new Error(g3dLimit.message));
    }
    // WHICH lane, from the SHARED resolver — the same call the orchestrator's
    // `payload-builder` makes, so the canvas and a scheduled run of this node
    // reach the same engine. An advanced engine this install does not serve is
    // refused HERE rather than silently becoming a paid Basic run.
    const g3dEngine = resolveScene3DAuthoringEngine({
      requested: g3d.engine,
      availableEngines: scene3DAdvancedEngines(),
    });
    if (!g3dEngine.ok) {
      toast.error(nodeRunText(g3d.label, g3dEngine.message));
      return Promise.reject(new Error(g3dEngine.message));
    }
    const g3dAssets = scene3DInputAssetsForEngine(g3d.inputAssets, g3dEngine.engine);
    // History retains the resolved inputs; live wires stay graph-owned.
    return runScene3DJob({
      nodeId: node.id,
      source: "generate",
      label: "Scene generation",
      ctx,
      // The RAW prompt, not the affixed one: restoring must put back what the
      // user typed, and the affixes are re-applied from the node on the next run.
      context: scene3DRunContext({ ...g3d, engine: g3dEngine.engine ?? "basic" }, g3d.scenePrompt, g3dRefs, planRevisionId(g3d.scenePlan as Record<string, unknown> | undefined)),
      start: () => generate3DScene({
        ...g3dEngine.fields,
        prompt: g3dPrompt,
        ...(g3dAssets.length ? { inputAssets: g3dAssets } : {}),
        durationSeconds: g3d.durationSeconds,
        fps: g3d.fps,
        aspectRatio: g3d.aspectRatio,
        references: g3dRefs.length > 0 ? g3dRefs : undefined,
        ...(g3dEngine.lane === "basic" ? { llmModel: g3d.llmModel, reasoningEffort: g3d.reasoningEffort } : {}),
        userId: ctx.userId,
        nodeId: node.id,
      }),
    });
  }

  // 3D Render Pro — ONE run, two results. It reuses the scene job runner (and
  // with it the stale-completion guard and the revision stack, because the
  // composition it produces is the same kind of revision), and adds the video
  // half through `extraCompletionPatch` so the node also behaves like every
  // other video producer downstream.
  if (runType === "pro-3d-render") {
    const pro = expectNodeOf(node, "pro-3d-render").data;
    const proPrompt = applyPromptAffixes(inputs.prompt || pro.scenePrompt, readPromptAffixes(pro), refMap);
    const proRefs = resolveScene3DReferences({
      nodeId: node.id,
      references: pro.references,
      edges,
      outputOf: (sourceId) => {
        const sourceNode = nodes.find((n) => n.id === sourceId);
        if (!sourceNode) return undefined;
        const output = extractNodeOutput(sourceNode);
        return output === "plan-ready" ? undefined : output;
      },
      roles: pro.referenceRoles,
      objectIds: pro.referenceObjectIds,
      isVideoUrl: (url) => VIDEO_URL_RE.test(url),
    });
    // The scene wired into `scene` wins over the revision this node holds —
    // the same precedence Edit 3D Scene uses, and the same the orchestrator's
    // `resolvePro3DRenderSceneRef` uses, so both engines export the same thing.
    const proScene = resolvePro3DSceneRef(node.id, pro, nodes, edges);
    const proSource = buildPro3DRenderSource({
      inputAssets: pro.inputAssets,
      sourceMode: pro.sourceMode,
      prompt: proPrompt ?? undefined,
      references: proRefs,
      revisionId: proScene?.revisionId,
      sourceJobId: proScene?.sourceJobId,
      editPrompt: pro.editPrompt,
    });
    if (!proSource.ok) {
      toast.error(nodeRunText(pro.label, proSource.message));
      return Promise.reject(new Error(proSource.message));
    }
    if (proSource.source.kind === "prompt") {
      const proLimit = checkScene3DReferenceLimit(proRefs);
      if (!proLimit.ok) {
        toast.error(nodeRunText(pro.label, proLimit.message));
        return Promise.reject(new Error(proLimit.message));
      }
    }
    const proRequest = {
      source: proSource.source,
      engine: pro.engine ?? "blender-cloud",
      ...(pro.quality ? { quality: pro.quality } : {}),
      ...(pro.style ? { style: pro.style } : {}),
      ...(typeof pro.maxRepairPasses === "number" ? { maxRepairPasses: pro.maxRepairPasses } : {}),
      // Withheld for a scene source the user did not ask to re-time: the
      // contract forbids silently overriding a source's own timing, so the
      // fields must be ABSENT rather than sent with the node's defaults.
      ...pro3DRenderTimingOverrides({
        source: proSource.source,
        overrideSourceTiming: pro.overrideSourceTiming === true,
        durationSeconds: pro.durationSeconds,
        fps: pro.fps,
        aspectRatio: pro.aspectRatio,
      }),
      userId: ctx.userId,
      nodeId: node.id,
    };
    return runScene3DJob({
      nodeId: node.id,
      source: "generate",
      label: "3D Render Pro",
      ctx,
      context: scene3DRunContext({ ...pro, engine: proRequest.engine }, pro.scenePrompt, proRefs, planRevisionId(pro.scenePlan as Record<string, unknown> | undefined)),
      // The video half of the same settled job. Written only when the node
      // still points at this run — a superseded result is archived as a
      // revision and must not replace the live node's media either.
      extraCompletionPatch: proMediaCompletionPatch,
      // Quote, then submit the SAME body. Two requests, still ONE paid job:
      // quoting reserves nothing, and the ceiling it returns is stored on the
      // node so the user can see what a run may cost before it starts.
      start: () =>
        startPro3DRender(proRequest, newPro3DIdempotencyKey(), (quote) => {
          useWorkflowStore.getState().updateNodeData(node.id, { lastQuoteMaxCredits: quote.maxCredits });
        }),
    });
  }

  if (runType === "edit-3d-scene") {
    const e3d = expectNodeOf(node, "edit-3d-scene").data;
    // The scene under edit is the one wired into `scene`, falling back to the
    // revision already held on the node (a node re-run after a manual edit).
    const e3dPlan = scene3DEditInput(node.id, e3d.scenePlan as Record<string, unknown> | undefined, nodes, edges);
    if (!e3dPlan) {
      toast.error(nodeRunError(e3d.label, "nodeRun.noSceneConnected"));
      return Promise.reject(new Error("No scene to edit"));
    }
    const e3dRevision = planRevisionId(e3dPlan);
    if (!e3dRevision) {
      toast.error(nodeRunError(e3d.label, "nodeRun.theConnectedSceneHasNo"));
      return Promise.reject(new Error("Scene has no revision id"));
    }
    // The PLAN decides as much as the node does. A v2 scene — everything the
    // advanced engine authors, including a 3D Render Pro composition wired
    // into this input — is refused on the Basic lane rather than posted into a
    // v1 parser that answers with a wall of Zod issues.
    const e3dEngine = resolveScene3DAuthoringEngine({
      requested: e3d.engine,
      plan: e3dPlan,
      availableEngines: scene3DAdvancedEngines(),
    });
    if (!e3dEngine.ok) {
      toast.error(nodeRunText(e3d.label, e3dEngine.message));
      return Promise.reject(new Error(e3dEngine.message));
    }
    const e3dPrompt = applyPromptAffixes(inputs.prompt || e3d.editPrompt, readPromptAffixes(e3d), refMap);
    if (!e3dPrompt?.trim()) {
      toast.error(nodeRunError(e3d.label, "nodeRun.noEditInstructionSet"));
      return Promise.reject(new Error("No edit instruction"));
    }
    const e3dRefs = resolveScene3DReferences({
      nodeId: node.id,
      references: e3d.references,
      edges,
      outputOf: (sourceId) => {
        const sourceNode = nodes.find((n) => n.id === sourceId);
        if (!sourceNode) return undefined;
        const output = extractNodeOutput(sourceNode);
        return output === "plan-ready" ? undefined : output;
      },
      roles: e3d.referenceRoles,
      objectIds: e3d.referenceObjectIds,
      isVideoUrl: (url) => VIDEO_URL_RE.test(url),
    });
    const e3dLimit = checkScene3DReferenceLimit(e3dRefs);
    if (!e3dLimit.ok) {
      toast.error(nodeRunText(e3d.label, e3dLimit.message));
      return Promise.reject(new Error(e3dLimit.message));
    }
    // Adopt the scene being edited locally FIRST: the panel must show what is
    // under edit, and the completion guard compares against THIS revision.
    //
    // Which plan wins is NOT a free choice — `payload-builder.ts`'s
    // `resolveScene3DPlan` resolves upstream-before-own on the backend engine,
    // and the two engines must agree. A local revision the user made on this
    // node therefore stops being ACTIVE here, but it is never lost: it is in
    // `sceneHistory` and one click away in the panel. Say so when the lineage
    // actually diverged (a re-generated upstream), and stay quiet when the
    // local plan simply descends from the scene we are about to edit.
    const e3dLocalRevision = planRevisionId(e3d.scenePlan as Record<string, unknown> | undefined);
    if (
      e3dLocalRevision &&
      e3dLocalRevision !== e3dRevision &&
      !descendsFrom(e3d.scenePlan as Record<string, unknown> | undefined, e3dRevision, e3d.sceneHistory)
    ) {
      guardedToast.info(nodeRunError(e3d.label, "nodeRun.editingTheConnectedScene"), {
        description: tx("nodeRun.yourPreviousRevisionIsKept"),
      });
    }
    useWorkflowStore.getState().updateNodeData(node.id, {
      scenePlan: e3dPlan,
      expectedRevisionId: e3dRevision,
      // Record the adopted upstream revision so "restore what came in" is
      // possible after the edit lands.
      sceneHistory: pushRevision(e3d.sceneHistory, e3dPlan, "upstream", {
        context: { references: e3dRefs, baseRevisionId: e3dLocalRevision },
      }),
    });
    return runScene3DJob({
      nodeId: node.id,
      source: "edit",
      label: "Scene edit",
      ctx,
      context: scene3DRunContext({ ...e3d, engine: e3dEngine.engine ?? "basic" }, e3d.editPrompt, e3dRefs, e3dRevision),
      start: () => edit3DScene({
        ...e3dEngine.fields,
        scenePlan: e3dPlan,
        expectedRevisionId: e3dRevision,
        replaceReferences: e3d.replaceReferences,
        prompt: e3dPrompt,
        references: e3dRefs.length > 0 ? e3dRefs : undefined,
        lockedObjectIds: e3d.lockedObjectIds?.length ? e3d.lockedObjectIds : undefined,
        selectedObjectIds: e3d.selectedObjectIds?.length ? e3d.selectedObjectIds : undefined,
        ...(e3dEngine.lane === "basic" ? { llmModel: e3d.llmModel, reasoningEffort: e3d.reasoningEffort } : {}),
        userId: ctx.userId,
        nodeId: node.id,
      }),
    });
  }

  if (runType === "motion-graphics") {
    const d = expectNodeOf(node, "motion-graphics").data;
    const dims = ASPECT_RATIO_DIMENSIONS[d.aspectRatio] ?? { width: 1920, height: 1080 };
    // Lottie engine runs async (LLM authors a full Lottie doc on the video
    // worker — generate-script precedent). Elements stays synchronous below.
    if (d.engine === "lottie") {
      // Regeneration hint: keep slot names stable across re-runs so existing
      // slotValue overrides survive. Only meaningful when a prior lottie-graphic
      // plan exists on the node.
      const previousSids =
        (d.motionPlan as Record<string, unknown> | undefined)?.planType === "lottie-graphic"
          ? Object.keys(((d.motionPlan as Record<string, unknown>).slots as Record<string, unknown>) ?? {})
          : undefined;
      return runLottiePlanGeneration(node.id, {
        prompt: applyPromptAffixes(inputs.prompt || d.motionPrompt, readPromptAffixes(d), refMap),
        fps: d.fps,
        aspectRatio: d.aspectRatio,
        width: dims.width,
        height: dims.height,
        durationSeconds: d.durationSeconds,
        backgroundColor: d.backgroundColor,
        llmModel: d.llmModel,
        reasoningEffort: d.reasoningEffort,
        ...llmAdvancedParams(d as unknown as Record<string, unknown>),
        previousSids,
      }, ctx);
    }
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      motionPlan: undefined,
    });
    return generateMotionGraphics({
      prompt: applyPromptAffixes(inputs.prompt || d.motionPrompt, readPromptAffixes(d), refMap),
      fps: d.fps,
      aspectRatio: d.aspectRatio,
      width: dims.width,
      height: dims.height,
      durationSeconds: d.durationSeconds,
      backgroundColor: d.backgroundColor,
      userId: ctx.userId!,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    })
      .then((result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          motionPlan: result.motionPlan,
        });
        guardedToast.success(tx("nodeRun.motionGraphicsPlanGenerated"));
        return "plan-ready";
      })
      .catch((err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        promptCreditsShortfall(err, ctx);
        offerNodeWalletStep(node, err, runId);
        throw err;
      });
  }

  if (runType === "composite") {
    const d = expectNodeOf(node, "composite").data;
    const { updateNodeData } = useWorkflowStore.getState();
    updateNodeData(node.id, {
      ...RUN_START_RESET,
      compositePlan: undefined,
    });
    try {
      const dims = ASPECT_RATIO_DIMENSIONS[d.aspectRatio] ?? { width: 1920, height: 1080 };
      const durationInFrames = Math.round(d.durationSeconds * d.fps);

      const incomingEdges = edges.filter((e) => e.target === node.id);
      const handleVideoMap = new Map<string, string>();
      for (const edge of incomingEdges) {
        const sourceNode = nodes.find((n) => n.id === edge.source);
        if (!sourceNode) continue;
        const output = extractNodeOutput(sourceNode);
        if (!output || output === "plan-ready") continue;
        const targetHandle = edge.targetHandle ?? "video1";
        handleVideoMap.set(targetHandle, output);
      }

      if (handleVideoMap.size === 0) {
        throw new Error("No video inputs connected. Connect at least one video to an input handle.");
      }

      const layers: Array<{
        id: string;
        sourceVideo: string;
        position: "fullscreen" | "positioned";
        x: number;
        y: number;
        width: number;
        height: number;
        startFrame: number;
        durationInFrames?: number;
        opacity: number;
        blendMode: "normal" | "multiply" | "screen" | "overlay";
        zIndex: number;
      }> = [];
      const existingLayerMap = new Map(d.layers.map((l) => [l.inputHandle, l]));

      for (const [handle, videoUrl] of handleVideoMap) {
        const existing = existingLayerMap.get(handle);
        if (existing) {
          layers.push({
            id: existing.id,
            sourceVideo: videoUrl,
            position: existing.position,
            x: existing.x ?? 0,
            y: existing.y ?? 0,
            width: existing.width ?? 100,
            height: existing.height ?? 100,
            startFrame: existing.startFrame ?? 0,
            durationInFrames: existing.durationInFrames,
            opacity: existing.opacity,
            blendMode: existing.blendMode,
            zIndex: existing.zIndex ?? 0,
          });
        } else {
          layers.push({
            id: `layer-${handle}-${Date.now()}`,
            sourceVideo: videoUrl,
            position: "fullscreen",
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            startFrame: 0,
            opacity: 1,
            blendMode: "normal",
            zIndex: layers.length,
          });
        }
      }

      layers.sort((a, b) => a.zIndex - b.zIndex);

      const compositePlan = {
        planType: "composite" as const,
        layout: d.layout ?? "custom",
        fps: d.fps,
        width: dims.width,
        height: dims.height,
        durationInFrames,
        backgroundColor: d.backgroundColor,
        layers,
      };

      updateNodeData(node.id, {
        executionStatus: "completed",
        compositePlan,
      });
      guardedToast.success(tx("nodeRun.compositePlanBuilt"));
      return Promise.resolve("");
    } catch (err) {
      updateNodeData(node.id, {
        executionStatus: "failed",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  if (runType === "render-video") {
    const d = expectNodeOf(node, "render-video").data;
    const incomingEdges = edges.filter((e) => e.target === node.id);
    let upstreamPlanType: string | undefined;
    let upstreamPlan: Record<string, unknown> | undefined;
    for (const edge of incomingEdges) {
      const sourceNode = nodes.find((n) => n.id === edge.source);
      if (!sourceNode) continue;
      const composerInfo = COMPOSER_PLAN_MAP[sourceNode.type!];
      if (composerInfo) {
        const nodePlan = (sourceNode.data as Record<string, unknown>)[composerInfo.planField];
        if (nodePlan) {
          // Pass-through: a plan that declares its own planType (e.g. a lottie
          // motion-graphics node emitting "lottie-graphic") wins over the map's
          // static value, so render-video routes to the right renderer.
          upstreamPlanType =
            ((nodePlan as Record<string, unknown>).planType as string | undefined) ?? composerInfo.planType;
          upstreamPlan = nodePlan as Record<string, unknown>;
          break;
        }
      }
    }

    if (upstreamPlan) {
      if (upstreamPlanType === "scene-graph") {
        return runProcessingNode(
          node.id,
          () => renderVideoWithSceneGraph({
            sceneGraph: upstreamPlan!,
            userId: ctx.userId,
          }),
          "generatedVideoUrl",
          "Render Video",
          ctx,
        );
      }
      return runProcessingNode(
        node.id,
        () => renderVideoWithPlan({
          planType: upstreamPlanType!,
          plan: upstreamPlan!,
          userId: ctx.userId,
        }),
        "generatedVideoUrl",
        "Render Video",
        ctx,
      );
    }

    const mediaAssets = collectMediaAssets(node, edges, nodes);
    if (mediaAssets.length === 0) {
      toast.error(nodeRunError(d.label, "nodeRun.noMediaAssetsConnected"));
      return Promise.reject(new Error("No media assets"));
    }
    const autoSceneGraph = buildAutoComposition(
      mediaAssets,
      d.fps,
      d.durationSeconds,
      d.aspectRatio,
      d.backgroundColor,
    );
    return runProcessingNode(
      node.id,
      () => renderVideoWithSceneGraph({
        sceneGraph: autoSceneGraph,
        userId: ctx.userId,
      }),
      "generatedVideoUrl",
      "Render Video",
      ctx,
    );
  }

  if (runType === "character") {
    const charData = expectNodeOf(node, "character").data;
    if (!charData.characterName) {
      toast.error(nodeRunError(charData.label, "nodeRun.noCharacterNameSet"));
      return Promise.reject(new Error("No character name"));
    }
    return runCharacterGeneration(node.id, charData, ctx);
  }

  if (runType === "face") {
    const faceData = expectNodeOf(node, "face").data;
    if (!faceData.faceName) {
      toast.error(nodeRunError(faceData.label, "nodeRun.noFaceNameSet"));
      return Promise.reject(new Error("No face name"));
    }
    const sourceImageUrl = faceData.sourceImageUrl || inputs.imageUrl;
    if (!sourceImageUrl) {
      toast.error(nodeRunError(faceData.label, "nodeRun.noReferencePhotoUploaded"));
      return Promise.reject(new Error("No reference photo"));
    }
    return runFaceGeneration(node.id, { ...faceData, sourceImageUrl }, ctx);
  }

  if (runType === "object") {
    const objData = expectNodeOf(node, "object").data;
    if (!objData.objectName) {
      toast.error(nodeRunError(objData.label, "nodeRun.noObjectNameSet"));
      return Promise.reject(new Error("No object name"));
    }
    // Phase E3/3 — Object Studio auto-attach + seed-prompt context:
    //   attachToObjectId  ← canvas objectDbId (when set, worker appends to
    //                       the existing object's main_image_url / canonical
    //                       description without creating a sibling row)
    //   attachName        ← single-candidate name fed to the worker (so the
    //                       attach path doesn't have to look it up from
    //                       generatedResults later)
    //   seedPromptHint    ← composed from upstream picker(s) wired to the
    //                       `type` handle (animal/vehicle/furniture/weapon/
    //                       material). "" when none wired → the route's
    //                       Studio-gated LLM draft falls back to
    //                       canonical_description per spec Pass 7 F-78.
    //   expectedUpdatedAt ← optimistic-concurrency token from the canvas
    //                       node; the route rejects with 409 if the row
    //                       changed under us (e.g. Studio updated assets
    //                       on another tab between the user clicking Run
    //                       and the row INSERT).
    //   count: 1          ← canvas always generates one candidate; Studio
    //                       multi-candidate UX is a Phase-2 follow-up.
    const seedPromptHint = resolveSeedPromptHint(node, edges, nodes, "object");
    return runObjectGeneration(node.id, objData, ctx, {
      attachToObjectId: objData.objectDbId || undefined,
      attachName: objData.objectName,
      seedPromptHint: seedPromptHint || undefined,
      expectedUpdatedAt: objData.updatedAt,
      count: 1,
    });
  }

  // Animal/Creature single-node Run — a faithful mirror of the object block
  // (auto-attach + seed-prompt + optimistic-concurrency + count:1). The
  // creature `type` handle accepts the same object-type pickers (animal/etc.),
  // so `resolveSeedPromptHint(..., "creature")` reads the same picker set.
  // Reference-sheet asset generation is DEFERRED this phase.
  if (runType === "creature") {
    const creatureData = expectNodeOf(node, "creature").data;
    if (!creatureData.creatureName) {
      toast.error(nodeRunError(creatureData.label, "nodeRun.noCreatureNameSet"));
      return Promise.reject(new Error("No creature name"));
    }
    const seedPromptHint = resolveSeedPromptHint(node, edges, nodes, "creature");
    return runCreatureGeneration(node.id, creatureData, ctx, {
      attachToCreatureId: creatureData.creatureDbId || undefined,
      attachName: creatureData.creatureName,
      seedPromptHint: seedPromptHint || undefined,
      expectedUpdatedAt: creatureData.updatedAt,
      count: 1,
    });
  }

  if (runType === "location") {
    const locData = expectNodeOf(node, "location").data;
    if (!locData.locationName) {
      toast.error(nodeRunError(locData.label, "nodeRun.noLocationNameSet"));
      return Promise.reject(new Error("No location name"));
    }
    const cinematographyHints = collectCinematographyHints(node.id, nodes, edges, {
      excludeTypes: STILL_IMAGE_EXCLUDE_TYPES,
    });
    const augmentedData = cinematographyHints.length > 0
      ? {
          ...locData,
          description: appendPromptHints(locData.description, cinematographyHints),
        }
      : locData;
    return runLocationGeneration(node.id, augmentedData, ctx);
  }

  // Phase 1B.2: SceneNode is the pipeline-managed scene container. Its
  // internal pipeline (keyframe gen → animate → speech → lip_sync → combine)
  // is driven by the pipeline orchestrator (POST /v1/pipelines), NOT the
  // workflow DAG worker. For Phase 1B.2 the DAG treats it as a no-op success
  // leaf — the composite_video / last_frame / audio_track outputs are
  // populated by the pipeline orchestrator in Phase 1C and extracted by
  // execution-graph.ts. Mirrors the generative-pipeline pattern below.
  if (runType === "scene") {
    return Promise.resolve("");
  }

  if (runType === "teleport-send" || runType === "teleport-receive") {
    // Passthrough: extract upstream output directly (same pattern as combine-text)
    const { updateNodeData } = useWorkflowStore.getState()
    const { nodes: currentNodes, edges: currentEdges } = runGraph()
    const incomingEdges = currentEdges.filter((e) => e.target === node.id)
    let value = ""
    for (const edge of incomingEdges) {
      const src = currentNodes.find((n) => n.id === edge.source)
      if (!src) continue
      const output = extractNodeOutput(src, edge.sourceHandle ?? undefined)
      if (output) { value = output; break }
    }
    updateNodeData(node.id, { result: value, executionStatus: "completed" })
    return Promise.resolve(value)
  }

  if (runType === "router") {
    const { updateNodeData } = useWorkflowStore.getState()
    const { nodes: currentNodes, edges: currentEdges } = runGraph()
    const routerData = expectNodeOf(node, "router").data
    const mode = routerData.mode ?? "radio"
    const routes = routerData.routes ?? []

    // Resolve upstream input (passthrough) — skip the dedicated variables handle
    const incomingEdges = currentEdges.filter((e) => e.target === node.id && e.targetHandle !== VARIABLES_HANDLE_ID)
    let inputValue: string | undefined
    for (const edge of incomingEdges) {
      const src = currentNodes.find((n) => n.id === edge.source)
      if (!src) continue
      const output = extractNodeOutput(src, edge.sourceHandle ?? undefined)
      if (output) { inputValue = output; break }
    }

    let activeRoutes: string[]
    if (mode === "conditional") {
      const groups = routerData.conditionGroups ?? []
      if (groups.length === 0) {
        activeRoutes = []
      } else {
        const parsed = tryParseJson(inputValue ?? "")
        const raw = inputValue ?? ""
        const variables = buildConditionVariables(node.id, currentEdges, currentNodes, (n) => extractNodeOutput(n))
        const opts = { variables }
        const union = new Set<string>()
        for (const group of groups) {
          if (!group.routeIds?.length) continue
          const logic = group.conditionLogic === "OR" ? "OR" : "AND"
          if (evaluateConditionGroup(parsed, raw, group.conditions ?? [], logic, undefined, opts)) {
            for (const id of group.routeIds) union.add(id)
          }
        }
        activeRoutes = routes.filter((r) => union.has(r.id)).map((r) => r.id)
      }
    } else {
      activeRoutes = routes.filter((r) => r.active).map((r) => r.id)
    }

    const routeOutputs: Record<string, string | undefined> = {}
    for (const route of routes) {
      routeOutputs[route.id] = activeRoutes.includes(route.id) ? (inputValue ?? "gate") : undefined
    }

    updateNodeData(node.id, {
      activeRoutes,
      routeOutputs,
      result: activeRoutes.length > 0 ? "routed" : undefined,
      executionStatus: "completed",
    })
    return Promise.resolve("")
  }

  if (runType === "combine-text") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const combineData = expectNodeOf(node, "combine-text").data;
    const sep = resolveSeparator(combineData.separator, combineData.customSeparator, {
      combineSpacing: true,
    });

    const incomingEdges = currentEdges.filter((e) => e.target === node.id);
    const textParts: string[] = [];

    for (const edge of incomingEdges) {
      const sourceNode = currentNodes.find((n) => n.id === edge.source);
      if (!sourceNode) continue;

      const srcData = sourceNode.data as Record<string, unknown>;
      const listResults = srcData.__listResults as string[] | undefined;

      if (listResults && listResults.length > 0) {
        for (const item of listResults) {
          if (item?.trim()) textParts.push(item.trim());
        }
        continue;
      }

      // Fallback: accumulated generatedResults from multiple manual runs
      const genResults = srcData.generatedResults as
        | Array<{ url?: string; text?: string }>
        | undefined;
      if (genResults && genResults.length > 1) {
        for (const r of genResults) {
          const val = r.url || r.text || "";
          if (val.trim()) textParts.push(val.trim());
        }
        continue;
      }

      const output = extractNodeOutput(sourceNode);
      if (output?.trim()) textParts.push(output.trim());
    }

    const combinedText = textParts.join(sep);
    updateNodeData(node.id, {
      combinedText,
      executionStatus: "completed",
    });
    return Promise.resolve("");
  }

  if (runType === "split-text") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const splitData = expectNodeOf(node, "split-text").data;
    const separator = resolveSeparator(splitData.separator, splitData.customSeparator);

    const incomingEdges = currentEdges.filter((e) => e.target === node.id);
    let inputText = "";

    for (const edge of incomingEdges) {
      const sourceNode = currentNodes.find((n) => n.id === edge.source);
      if (!sourceNode) continue;
      const output = extractNodeOutput(sourceNode);
      if (output) inputText += output;
    }

    // Fall back to resolved upstream prompt or node data (matches backend split-text)
    if (!inputText) {
      inputText = inputs.prompt || (splitData.text as string) || "";
    }

    if (!inputText) {
      updateNodeData(node.id, {
        executionStatus: "failed",
        errorMessage: "No input text received",
      });
      return Promise.resolve("");
    }

    let parts = separator ? inputText.split(separator) : [inputText];

    if (splitData.trimWhitespace !== false) {
      parts = parts.map((p) => p.trim());
    }
    if (splitData.removeEmpty !== false) {
      parts = parts.filter((p) => p.length > 0);
    }

    updateNodeData(node.id, {
      splitResults: parts,
      executionStatus: "completed",
      errorMessage: undefined,
      __listResults: [...parts],
      __listTotal: parts.length,
    });
    return Promise.resolve("");
  }

  if (runType === "extract-field") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const extractData = expectNodeOf(node, "extract-field").data;
    const path = (extractData.field ?? "").trim();

    // Find the single upstream edge on `in`.
    const rawInEdge = currentEdges.find((e) => e.target === node.id && e.targetHandle === "in")
      ?? currentEdges.find((e) => e.target === node.id);
    if (!rawInEdge) {
      updateNodeData(node.id, { extractedText: "", executionStatus: "completed" });
      return Promise.resolve("");
    }
    const inEdge = resolveSourceThroughConnectedList(rawInEdge, currentNodes, currentEdges);
    const src = currentNodes.find((n) => n.id === inEdge.source);
    if (!src) {
      updateNodeData(node.id, { extractedText: "", executionStatus: "completed" });
      return Promise.resolve("");
    }

    // Prefer structured json from the source node's data (web-scrape's
    // generatedJson; an Edit Plan's plan as the person's review leaves it).
    let value: unknown = sourceJsonOf(src, inEdge.sourceHandle);

    // A node unit's look pip is read as a plain wire reads it — the active
    // take's own JSON — and nothing else: a take that holds none extracts
    // nothing, never the pip's list nor another output (the server's
    // executeExtractField stops there too).
    if (value === undefined && unitSourceJsonOf(src, inEdge.sourceHandle, "take")) {
      updateNodeData(node.id, { extractedText: "", executionStatus: "completed" });
      return Promise.resolve("");
    }

    // When upstream is a list-producing node (filter-list / deduplicate /
    // merge-lists / split-text), iterate over the FULL list so the path
    // evaluates per-item. Without this, Extract Field would silently read only
    // listResults[0] via extractNodeOutput and produce inconsistent counts
    // whenever upstream order shifted between runs. Mirrors backend
    // executeExtractField's `output.listResults` branch. sourceHandle is
    // forwarded so selector picked/rest route correctly through to the
    // field-evaluation list.
    if (value === undefined) {
      const listItems = extractNodeOutputAsList(src, inEdge.sourceHandle ?? undefined);
      if (listItems && listItems.length > 0) {
        const spread = spreadJsonArrayIfSingleton(listItems);
        value = spread.map((item) => tryParseJson(item));
      }
    }

    // Fall back to the upstream's text output (for text-prompt, llm-chat, etc.) and JSON.parse it.
    if (value === undefined) {
      const text = extractNodeOutput(src, inEdge.sourceHandle ?? undefined);
      if (typeof text !== "string" || text.length === 0) {
        updateNodeData(node.id, { extractedText: "", executionStatus: "completed" });
        return Promise.resolve("");
      }
      try {
        value = JSON.parse(text);
      } catch {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: "Input is not valid JSON",
        });
        return Promise.reject(new Error("Input is not valid JSON"));
      }
    }

    const raw = evaluateJsonPath(value ?? null, path);
    const strings = stringifyPathResults(raw);
    const joined = strings.join("\n");
    const outputType = extractData.outputType ?? "text";
    updateNodeData(node.id, {
      extractedText: joined,
      executionStatus: "completed",
      __listResults: outputType === "list" ? strings : undefined,
      // The same list with ONE ENTRY PER ARRAY ELEMENT ("" where the element has
      // no value), so two Extract Field lists cut from the same array stay row-
      // aligned in a fan-out. A separate channel on purpose: __listResults is the
      // public list every item:N / range / Bundle / list node indexes, and must
      // not grow holes. Mirrors backend executeExtractField.
      __alignedListResults: outputType === "list" ? alignedFieldList(value ?? null, path) : undefined,
      generatedJson: outputType === "json" ? raw : undefined,
    });
    return Promise.resolve(joined);
  }

  if (runType === "json-process") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const jpData = expectNodeOf(node, "json-process").data;

    const rawInEdge = currentEdges.find((e) => e.target === node.id && e.targetHandle === "in")
      ?? currentEdges.find((e) => e.target === node.id);
    if (!rawInEdge) {
      updateNodeData(node.id, { processedResult: null, executionStatus: "completed" });
      return Promise.resolve("");
    }
    const inEdge = resolveSourceThroughConnectedList(rawInEdge, currentNodes, currentEdges);
    const src = currentNodes.find((n) => n.id === inEdge.source);
    if (!src) {
      updateNodeData(node.id, { processedResult: null, executionStatus: "completed" });
      return Promise.resolve("");
    }

    let input: unknown = sourceJsonOf(src, inEdge.sourceHandle);
    if (input === undefined) {
      const text = extractNodeOutput(src, inEdge.sourceHandle ?? undefined);
      if (typeof text !== "string" || text.length === 0) {
        updateNodeData(node.id, { processedResult: null, executionStatus: "completed" });
        return Promise.resolve("");
      }
      try {
        input = JSON.parse(text);
      } catch {
        input = text;
      }
    }

    const expression = jpData.mode === "advanced"
      ? (jpData.expression ?? ".")
      : buildExpressionFromVisual({
          inputPath: jpData.inputPath ?? "",
          filters: jpData.filters ?? [],
          projections: jpData.projections ?? [],
        });

    const result = evaluateJsonExpression(input, expression);
    if (!result.ok) {
      updateNodeData(node.id, {
        executionStatus: "failed",
        errorMessage: result.error,
      });
      return Promise.reject(new Error(result.error));
    }

    const processedResult = result.value;
    const listResults = jsonResultToList(processedResult);

    updateNodeData(node.id, {
      processedResult,
      __listResults: listResults,
      executionStatus: "completed",
      errorMessage: undefined,
    });
    return Promise.resolve(listResults[0] ?? "");
  }

  if (runType === "filter-list") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const filterData = expectNodeOf(node, "filter-list").data;
    const items = collectUpstreamListItemsFrontend(node.id, currentEdges, currentNodes);
    const effectiveConditions = (filterData.conditions ?? []).filter((c) => c && c.operator);
    const logic = filterData.conditionLogic === "OR" ? "OR" : "AND";
    const variables = buildConditionVariables(node.id, currentEdges, currentNodes, (n) => extractNodeOutput(n));
    // Condition values are constant across items — resolve once up-front.
    const resolvedConditions = effectiveConditions.map((c) => ({
      ...c,
      value: resolveConditionValue(c.value ?? "", c.valueType, undefined, variables),
    }));
    const opts = { caseSensitive: filterData.caseSensitive };
    const filtered = resolvedConditions.length === 0
      ? items
      : items.filter((item) => {
        const parsed = tryParseJson(item);
        const results = resolvedConditions.map((c) => evaluateCondition(parsed, item, c, undefined, opts));
        return logic === "OR" ? results.some(Boolean) : results.every(Boolean);
      });
    updateNodeData(node.id, {
      listResults: filtered,
      __listResults: filtered,
      __listTotal: filtered.length,
      executionStatus: "completed",
      errorMessage: undefined,
    });
    return Promise.resolve(filtered[0] ?? "");
  }

  if (runType === "deduplicate") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const dedupData = expectNodeOf(node, "deduplicate").data;
    const path = (dedupData.field ?? "").trim();
    const items = collectUpstreamListItemsFrontend(node.id, currentEdges, currentNodes);

    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const item of items) {
      let key: string;
      if (path === "") {
        key = item;
      } else {
        const parsed = tryParseJson(item);
        const matches = evaluateJsonPath(parsed, path);
        const first = matches.length > 0 ? matches[0] : undefined;
        key = first === undefined || first === null
          ? ""
          : typeof first === "string" ? first : JSON.stringify(first);
      }
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    updateNodeData(node.id, {
      listResults: deduped,
      __listResults: deduped,
      __listTotal: deduped.length,
      executionStatus: "completed",
      errorMessage: undefined,
    });
    return Promise.resolve(deduped[0] ?? "");
  }

  if (runType === "merge-lists") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const mergeData = expectNodeOf(node, "merge-lists").data;
    const mode = mergeData.mode === "zip" ? "zip" : "concat";

    const items = mode === "zip"
      ? zipMergeLists(collectUpstreamListsPerEdgeFrontend(node.id, currentEdges, currentNodes))
      : collectUpstreamListItemsFrontend(node.id, currentEdges, currentNodes);

    let merged = items;
    if (mergeData.deduplicate === true) {
      const seen = new Set<string>();
      merged = [];
      for (const item of items) {
        if (seen.has(item)) continue;
        seen.add(item);
        merged.push(item);
      }
    }

    updateNodeData(node.id, {
      listResults: merged,
      __listResults: merged,
      __listTotal: merged.length,
      executionStatus: "completed",
      errorMessage: undefined,
    });
    return Promise.resolve(merged[0] ?? "");
  }

  if (runType === "sort-list") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const sortData = expectNodeOf(node, "sort-list").data;
    const items = collectUpstreamListItemsFrontend(node.id, currentEdges, currentNodes);
    const sorted = sortListItems(items, {
      field: sortData.field ?? "",
      sortType: sortData.sortType ?? "auto",
      direction: sortData.direction ?? "asc",
    });
    updateNodeData(node.id, {
      listResults: sorted,
      __listResults: sorted,
      __listTotal: sorted.length,
      executionStatus: "completed",
      errorMessage: undefined,
    });
    return Promise.resolve(sorted[0] ?? "");
  }

  if (runType === "selector") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const selectorData = expectNodeOf(node, "selector").data;
    // Default to item-mode when config is missing — mirrors backend
    // inline-executor.ts:executeSelector. Without this, imported / migrated
    // workflow JSON that pre-dates the config field would spread undefined
    // into an empty object, runSelector's switch falls to default, and the
    // node silently returns { picked: [], rest: items.slice() } — a hard
    // mismatch with backend semantics.
    const config = selectorData.config ?? { mode: "item" as const };
    const items = collectUpstreamListItemsFrontend(node.id, currentEdges, currentNodes);
    const variables = buildConditionVariables(node.id, currentEdges, currentNodes, (n) => extractNodeOutput(n));
    const resolvedConfig = resolveSelectorRefs(config, undefined, variables);
    const { picked, rest } = runSelector(items, resolvedConfig);
    updateNodeData(node.id, {
      pickedResults: picked,
      __pickedResults: picked,
      __pickedTotal: picked.length,
      restResults: rest,
      __restResults: rest,
      __restTotal: rest.length,
      executionStatus: "completed",
      errorMessage: undefined,
    });
    return Promise.resolve(picked[0] ?? "");
  }

  // Reduce (fan-in) — aggregate N upstream branch results into a single value
  // via a pluggable strategy (concat, pick-best-llm, first-non-empty, vote,
  // count, merge-json, …). The resolver routes upstream listResults into
  // `inputs.inputs` via the FAN_IN_NODE_TYPES branch in node-input-resolver.ts.
  if (runType === "reduce") {
    const reduceData = expectNodeOf(node, "reduce").data;
    const { updateNodeData } = useWorkflowStore.getState();
    const reduceInputs = inputs.inputs ?? [];

    updateNodeData(node.id, {
      ...RUN_START_RESET,
      __upstreamCount: reduceInputs.length,
    });

    return executeReduce({
      strategyId: reduceData.strategyId,
      strategyConfig: reduceData.strategyConfig ?? {},
      inputs: reduceInputs,
    })
      .then((result) => {
        // Truncate persisted snapshot so a 1000-item × long-URL run doesn't
        // bloat the workflow JSON. 50 items × 500 chars each is plenty for
        // the Inputs-tab UI but bounded at ~25KB worst case.
        const persistedInputs = reduceInputs
          .slice(0, 50)
          .map((s: string) => (typeof s === "string" && s.length > 500 ? s.slice(0, 500) + "…" : s));
        // If the chosen index falls outside the truncation window, drop it so
        // the UI doesn't silently fail to highlight any item (zero-based,
        // window = [0, 49]).
        const persistedMeta =
          result.meta?.selectedIndex !== undefined && result.meta.selectedIndex >= persistedInputs.length
            ? { ...result.meta, selectedIndex: undefined }
            : result.meta;
        updateNodeData(node.id, {
          executionStatus: "completed",
          errorMessage: undefined,
          result: result.output,
          currentJobId: result.jobId,
          lastInputs: persistedInputs,
          lastMeta: persistedMeta,
        });
        return result.output ?? "";
      })
      .catch((err: Error) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err.message || "Reduce failed",
        });
        if (!promptCreditsShortfall(err, ctx)) guardedToast.error(tx("nodeRun.reduceFailed", { message: err.message }), ...walletOfferToastArgs(err));
        throw err;
      });
  }

  // Preview — collect upstream values and pass through
  if (runType === "preview") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();

    const prevData = expectNodeOf(node, "preview").data;
    updateNodeData(node.id, { ...RUN_START_RESET });

    const { ordered, itemOrder } = collectPreviewItems(node.id, currentNodes, currentEdges, prevData);

    updateNodeData(node.id, {
      previewItems: ordered,
      itemOrder,
      executionStatus: "completed",
    });
    return Promise.resolve("");
  }

  // Webhook Output — collect upstream data and POST to configured URL
  if (runType === "webhook-output") {
    const { updateNodeData } = useWorkflowStore.getState();
    const { nodes: currentNodes, edges: currentEdges } = runGraph();
    const whData = node.data as Record<string, unknown>;
    const url = (whData.url as string)?.trim();
    const params = (whData.params as Array<{ id: string; name: string; type: string }>) ?? [];
    // A stored credential rides as its id; the server resolves it for the
    // workflow owner and answers a body-less receipt (plan D7 / D10).
    const credentialId =
      typeof whData.credentialId === "string" && whData.credentialId.trim() ? whData.credentialId.trim() : undefined;

    if (!url) {
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: "No webhook URL configured" });
      return Promise.resolve("");
    }

    // Build payload from upstream connections
    const payload: Record<string, unknown> = {};
    const incomingEdges = currentEdges.filter((e) => e.target === node.id);

    if (params.length > 0) {
      for (const param of params) {
        const edge = incomingEdges.find((e) => e.targetHandle === param.id);
        if (!edge) continue;
        const sourceNode = currentNodes.find((n) => n.id === edge.source);
        if (!sourceNode) continue;
        const output = extractNodeOutput(sourceNode);
        if (output) payload[param.name] = output;
      }
    } else {
      for (const edge of incomingEdges) {
        const sourceNode = currentNodes.find((n) => n.id === edge.source);
        if (!sourceNode) continue;
        const output = extractNodeOutput(sourceNode);
        if (output) payload[sourceNode.type ?? "data"] = output;
      }
    }

    updateNodeData(node.id, { ...RUN_START_RESET });
    return import("@/lib/api").then(({ sendWebhookOutput }) =>
      sendWebhookOutput({ url, payload, ...(credentialId ? { credentialId } : {}) }).then(
        (result) => {
          updateNodeData(node.id, {
            executionStatus: "completed",
            currentJobId: result.jobId,
            webhookSuccess: result.success,
            webhookStatusCode: result.statusCode,
            webhookResponseBody: result.responseBody,
          });
          return "";
        },
        (err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            errorMessage: err instanceof Error ? err.message : "Webhook send failed",
          });
          return "";
        },
      ),
    );
  }

  // Telegram Reply runs on the SERVER only: a private plugin sends it, and a
  // reply's chat comes from the run that a Telegram message started. The Run
  // entry points route it to Run from here (SERVER_RUN_ONLY_TYPES); a path
  // that still lands here says so instead of resolving silently.
  if (runType === "telegram-account-send") {
    const msg = tx("tgsend.serverOnly");
    useWorkflowStore.getState().updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
    toast.error(msg);
    return Promise.reject(new Error(msg));
  }

  // Social Media Post — publish to connected platform
  if (
    runType === "instagram-post" ||
    runType === "tiktok-post" ||
    runType === "youtube-upload" ||
    runType === "linkedin-post" ||
    runType === "x-post" ||
    runType === "facebook-post" ||
    runType === "telegram-post" ||
    // The unified node covers every connected network; without it here, Run
    // fell through every branch to the terminal empty resolve — no API call,
    // no error, node stuck "pending" forever.
    runType === "publish-social"
  ) {
    const { updateNodeData } = useWorkflowStore.getState();
    const d = expectNodeOf(node, ...SOCIAL_POST_TYPES).data;

    // Telegram needs an explicit target chat — fail BEFORE credits/API with a
    // human message (the backend's mid-publish error is jargon by comparison).
    // Keyed on the PLATFORM, not the node type: `publish-social` reaches
    // Telegram too, and type-only scoping silently reopened the burned-run bug
    // PR #218 fixed.
    if ((runType === "telegram-post" || d.platform === "telegram") && !(d.chatId || "").trim()) {
      const msg = "Telegram Post: Chat ID is required — e.g. @yourchannel (add the bot to it as admin)";
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
      toast.error(msg);
      return Promise.reject(new Error(msg));
    }

    // TikTok needs the person's own choice of who sees the post (its rules
    // forbid a default), so stop here rather than after credits are held.
    const tiktokProblem = isTiktokPost(runType, d.platform) ? tiktokPostProblem(d) : null;
    if (tiktokProblem) {
      const msg = tx(tiktokProblem);
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: msg });
      toast.error(msg);
      return Promise.reject(new Error(msg));
    }

    const mediaUrl = overrideMediaUrl ?? inputs.videoUrl ?? inputs.imageUrl ?? inputs.audioUrl;

    // Typed-primary caption resolution via the shared helper — identical to the
    // backend node-executor (NODE_PROMPT_CANDIDATE_FIELDS maps each per-platform
    // type → ["caption"], so node.type keys correctly). override carries list
    // fan-out. The FE resolver routes social text upstreams into `inputs.prompt`
    // (never `inputs.caption`), so that's the wired source. `|| undefined`
    // preserves the prior "no caption" semantics (helper returns "" when unset).
    const resolvedCaption =
      computeNodePrompt(node.type, node.data as Record<string, unknown>, {
        wired: typeof inputs.prompt === "string" ? inputs.prompt : undefined,
        override: overridePrompt,
        refMap,
      }) || undefined;

    // Auto-detect Telegram action and collect all connected media
    let action = d.action;
    let mediaItems: Array<{ type: "photo" | "video"; url: string }> | undefined;
    if (d.platform === "telegram") {
      const items: Array<{ type: "photo" | "video"; url: string }> = [];
      if (inputs.imageUrl) items.push({ type: "photo", url: inputs.imageUrl });
      if (inputs.videoUrl) items.push({ type: "video", url: inputs.videoUrl });

      if (items.length >= 2) {
        action = "send-media-group";
        mediaItems = items;
      } else if (items.length === 1) {
        action = items[0].type === "video" ? "send-video" : "send-photo";
      } else if (inputs.audioUrl) {
        // Audio-only message (Telegram has no media-group with audio) — send it
        // as an audio file. mediaUrl already falls back to audioUrl above.
        action = "send-audio";
      } else {
        action = "send-message";
      }
    } else if (action === "post-carousel" && inputs.mediaItems?.length) {
      mediaItems = inputs.mediaItems;
    }

    updateNodeData(node.id, { ...RUN_START_RESET });

    return import("@/lib/api").then(({ socialPublishApi }) =>
      socialPublishApi({
        platform: d.platform,
        action,
        connectionId: d.connectionId,
        mediaUrl,
        mediaItems,
        caption: resolvedCaption,
        title: d.title || undefined,
        description: d.description || undefined,
        tags: d.tags,
        privacy: d.privacy,
        tiktok: isTiktokPost(runType, d.platform) ? d.tiktok : undefined,
        aiGenerated: d.aiGenerated,
        madeForKids: d.madeForKids,
        categoryId: d.categoryId,
        chatId: d.chatId,
      }).then(
        (result) => {
          const prev = (d.generatedResults ?? []) as readonly GeneratedResult[];
          updateNodeData(node.id, {
            executionStatus: "completed",
            currentJobId: result.jobId,
            // The post's link ("View post") and id: the mapping every lane shares (lib/social-post-run.ts).
            ...socialPostRunFields(node.type, result),
            generatedResults: [{
              jobId: result.jobId,
              url: result.platformPostUrl ?? "",
              timestamp: new Date().toISOString(),
            }, ...prev],
          });
          return result.platformPostUrl ?? "";
        },
        (err) => {
          updateNodeData(node.id, {
            executionStatus: "failed",
            errorMessage: err instanceof Error ? err.message : "Social publish failed",
          });
          throw err;
        },
      ),
    );
  }

  // Save to Storage — upload upstream media to R2
  if (runType === "save-to-storage") {
    const { updateNodeData } = useWorkflowStore.getState();
    const d = expectNodeOf(node, "save-to-storage").data;
    const mediaUrl = overrideMediaUrl ?? inputs.videoUrl ?? inputs.imageUrl ?? inputs.audioUrl;
    const mediaType =
      mediaUrl === inputs.videoUrl ? "video"
      : mediaUrl === inputs.imageUrl ? "image"
      : mediaUrl === inputs.audioUrl ? "audio"
      : inputs.videoUrl ? "video"
      : inputs.imageUrl ? "image"
      : inputs.audioUrl ? "audio"
      : undefined;

    if (!mediaUrl) {
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: "No media input connected" });
      return Promise.resolve("");
    }

    updateNodeData(node.id, { ...RUN_START_RESET });

    return saveToStorageApi({
      mediaUrl,
      filename: d.filename || undefined,
      mediaType,
    }).then(
      (result) => {
        const prev = (expectNodeOf(node, "save-to-storage").data.generatedResults ?? []) as readonly GeneratedResult[];
        updateNodeData(node.id, {
          executionStatus: "completed",
          currentJobId: result.jobId,
          savedUrl: result.url,
          generatedResults: [{
            jobId: result.jobId,
            url: result.url,
            timestamp: new Date().toISOString(),
          }, ...prev],
        });
        return result.url ?? "";
      },
      (err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : "Save to storage failed",
        });
        return "";
      },
    );
  }

  // QA Check — evaluate content quality via AI
  if (runType === "qa-check") {
    const { updateNodeData } = useWorkflowStore.getState();
    const d = expectNodeOf(node, "qa-check").data;
    const content = overridePrompt ?? inputs.prompt ?? "";

    if (!content) {
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: "No content input connected" });
      return Promise.resolve("");
    }

    updateNodeData(node.id, { ...RUN_START_RESET });

    return qaCheckApi({
      content,
      checkType: d.checkType || "content",
      provider: d.provider || "claude",
      threshold: d.threshold ?? 0.7,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    }).then(
      (result) => {
        updateNodeData(node.id, {
          executionStatus: "completed",
          currentJobId: result.jobId,
          score: result.score,
          approved: result.approved,
          reason: result.reason,
        });
        return result.reason ?? "";
      },
      (err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : "QA check failed",
        });
        return "";
      },
    );
  }

  if (runType === "image-critic") {
    const { updateNodeData } = useWorkflowStore.getState();
    const d = expectNodeOf(node, "image-critic").data;

    const imageUrl = inputs.imageUrl;
    if (!imageUrl) {
      updateNodeData(node.id, { executionStatus: "failed", errorMessage: "No image input connected" });
      return Promise.resolve("");
    }

    const usesPrompt = d.mode === "prompt-adherence" || d.mode === "all";
    const resolvedPrompt = applyPromptAffixes(inputs.prompt ?? d.prompt, readPromptAffixes(d), refMap);

    if (usesPrompt && resolvedPrompt && resolvedPrompt.trim().length > 0) {
      setUserPromptTemplate(resolvedPrompt);
    } else {
      setUserPromptTemplate(undefined);
    }

    updateNodeData(node.id, { ...RUN_START_RESET });

    return imageCriticApi({
      imageUrl,
      referenceImageUrl: inputs.referenceImageUrl,
      prompt: resolvedPrompt,
      mode: d.mode,
      threshold: d.threshold ?? 0.7,
      llmModel: d.llmModel,
      reasoningEffort: d.reasoningEffort,
      ...llmAdvancedParams(d as unknown as Record<string, unknown>),
    }).then(
      async (result) => {
        // Dedup short-circuit: credit-guard answers a repeat under the same key { jobId, deduped: true }.
        let payload: {
          jobId: string;
          score: number;
          approved: boolean;
          feedback: string;
          details: ImageCriticData["details"];
        };
        if ((result as { deduped?: true }).deduped === true) {
          const job = await getJobStatusLeanForNode(result.jobId, node.id);
          const od = (job?.output_data ?? {}) as Record<string, unknown>;
          payload = {
            jobId: result.jobId,
            score: (od.score as number | undefined) ?? 0,
            approved: (od.approved as boolean | undefined) ?? false,
            feedback: (od.feedback as string | undefined) ?? "",
            details: (od.details as ImageCriticData["details"]) ?? {},
          };
        } else {
          payload = {
            jobId: result.jobId,
            score: result.score,
            approved: result.approved,
            feedback: result.feedback,
            details: result.details as ImageCriticData["details"],
          };
        }
        updateNodeData(node.id, {
          executionStatus: "completed",
          currentJobId: payload.jobId,
          score: payload.score,
          approved: payload.approved,
          feedback: payload.feedback,
          details: payload.details,
        });
        return payload.feedback ?? "";
      },
      (err) => {
        updateNodeData(node.id, {
          executionStatus: "failed",
          errorMessage: err instanceof Error ? err.message : "Image critic failed",
        });
        return "";
      },
    );
  }

  // Component — delegates to the component executor (runs published app via backend)
  if (runType === "component") {
    return import("./component-executor").then(({ executeComponent }) =>
      executeComponent(node, inputs, ctx, runId),
    )
  }

  // Sub-Workflow — delegates to the sub-workflow executor
  if (runType === "sub-workflow") {
    return import("./sub-workflow-executor").then(({ executeSubWorkflow }) =>
      executeSubWorkflow(node, ctx).then(() => ""),
    )
  }

  // Generative Pipeline — runs via the pipeline orchestrator, not the DAG.
  // The config panel's "Run" button triggers POST /v1/pipelines. From the DAG
  // perspective the node is a leaf that produces a final_video asset only
  // once the pipeline completes. For Phase 1A the DAG treats it as a no-op
  // success, surfacing the existing pipeline_id (if any) without making API
  // calls of its own.
  if (runType === "generative-pipeline") {
    return Promise.resolve("")
  }

  // Group / Collect — non-executable aggregators.
  // Their outputs are computed at resolve-time via extractNodeOutput
  // (computeGroupBuckets / computeCollectBuckets), no jobs created.
  if (runType === "group" || runType === "collect") {
    return Promise.resolve("")
  }

  return Promise.resolve("");
}

/**
 * The wired characters a `character-subjects` model (Kling 4.0) takes as named
 * subjects — the grouping payload-builder sends — with each Character node's
 * own clip (`subjectVideoUrl`) as its video subject on a model that takes one.
 * Only Generate Video carries video subjects; the older Image to Video / Text
 * to Video nodes send their characters' images only, as the workflow run does
 * (decided 2026-11-13).
 */
function wiredSubjectReferences(
  consumer: WorkflowNode,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  provider: string,
) {
  // Generate Video reaches the i2v / t2v paths re-typed, marked `__appendWired`;
  // a node that arrives here unmarked is an older Image / Text to Video node.
  const fromGenerateVideo = consumer.type === "generate-video" || (consumer.data as Record<string, unknown> | undefined)?.__appendWired === true;
  const clips = fromGenerateVideo && videoCharacterVideoCap(provider) > 0
    ? wiredCharacterVideoUrls(consumer.id, nodes, edges)
    : undefined;
  return characterReferencesFromWired(expandWiredCharacterRefsForVideo(consumer.id, nodes, edges), clips)
    .slice(0, videoCharacterRefCap(provider));
}
