/**
 * `@nodaro/shared/model-catalog` — The model catalog (capability sheets + pricing rows) and the lookups derived from it.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/shared`.
 */
export * from "../seedance-draft.js"
export { isFlux2Model, FLUX2_RES_MP } from "../flux2-pricing.js"
export {
  GPT_IMAGE_2_6_DEFAULT_QUALITY,
  GPT_IMAGE_2_6_DEFAULT_RESOLUTION,
  GPT_IMAGE_2_6_DEFAULT_SVG_LEVEL,
  GPT_IMAGE_2_6_GIF_BANDS,
  GPT_IMAGE_2_6_GIF_DEFAULT_FRAMES,
  GPT_IMAGE_2_6_MAX_INPUT_IMAGES,
  GPT_IMAGE_2_6_METERED_QUALITY,
  GPT_IMAGE_2_6_QUALITIES,
  GPT_IMAGE_2_6_RESOLUTIONS,
  GPT_IMAGE_2_6_SVG_LEVELS,
  GPT_IMAGE_2_6_TIERED_I2I,
  GPT_IMAGE_2_6_TIERED_T2I,
  gptImage26EstimatedImages,
  gptImage26GifBand,
  gptImage26PricedFormat,
  imageFormatLeversOf,
  gptImage26SentImages,
  isGptImage26AutoRun,
  isGptImage26I2i,
  isGptImage26Tiered,
} from "../gpt-image-2-6.js"
export type { GptImage26GifBand, GptImage26PricedFormat, GptImage26SvgLevel, ImageFormatLevers } from "../gpt-image-2-6.js"
export {
  MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION,
  MINIMAX_H3_IMAGE_I2I,
  MINIMAX_H3_IMAGE_MAX_INPUT_IMAGES,
  MINIMAX_H3_IMAGE_RESOLUTIONS,
  MINIMAX_H3_IMAGE_T2I,
  isMinimaxH3Image,
  isMinimaxH3ImageI2i,
  minimaxH3ImageCreditId,
} from "../minimax-h3-image.js"
export type { MinimaxH3ImageModel, MinimaxH3ImageResolution } from "../minimax-h3-image.js"
export {
  SEEDREAM_5_5_BY_NAME_ONLY_RESOLUTIONS,
  SEEDREAM_5_5_DEFAULT_RESOLUTION,
  SEEDREAM_5_5_I2I,
  SEEDREAM_5_5_MAX_INPUT_IMAGES,
  SEEDREAM_5_5_MIN_PROMPT_CHARS,
  SEEDREAM_5_5_NATIVE_AUTO_RESOLUTIONS,
  SEEDREAM_5_5_RESOLUTIONS,
  SEEDREAM_5_5_T2I,
  isSeedream55,
  isSeedream55I2i,
  seedream55Resolution,
} from "../seedream-5-5.js"
export type { Seedream55Model, Seedream55Resolution } from "../seedream-5-5.js"
export {
  KLING_IMAGE_4_ASPECT_RATIOS,
  KLING_IMAGE_4_DEFAULT_RESOLUTION,
  KLING_IMAGE_4_I2I,
  KLING_IMAGE_4_MAX_INPUT_ITEMS,
  KLING_IMAGE_4_MAX_PICTURES,
  KLING_IMAGE_4_MAX_PROMPT_CHARS,
  KLING_IMAGE_4_RESOLUTIONS,
  KLING_IMAGE_4_SET_MAX,
  KLING_IMAGE_4_SET_MIN,
  KLING_IMAGE_4_SUBJECT_DESCRIPTION_MAX,
  KLING_IMAGE_4_SUBJECT_MAX_VIEWS,
  KLING_IMAGE_4_SUBJECT_MIN_VIEWS,
  KLING_IMAGE_4_T2I,
  isKlingImage4,
  isKlingImage4I2i,
  klingImage4CreditId,
  klingImage4Resolution,
  klingImage4SetCount,
} from "../kling-image-4.js"
export type { KlingImage4Model, KlingImage4Resolution } from "../kling-image-4.js"
export {
  FLUX_3_KLEIN_DEFAULT_RESOLUTION,
  FLUX_3_KLEIN_I2I,
  FLUX_3_KLEIN_MAX_INPUT_IMAGES,
  FLUX_3_KLEIN_RESOLUTIONS,
  FLUX_3_KLEIN_T2I,
  flux3KleinCreditId,
  flux3KleinResolution,
  isFlux3Klein,
  isFlux3KleinI2i,
} from "../flux-3-klein.js"
export type { Flux3KleinModel, Flux3KleinResolution } from "../flux-3-klein.js"
export {
  IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
  IDEOGRAM_4_6_DEV_I2I,
  IDEOGRAM_4_6_DEV_I2I_RATIOS,
  IDEOGRAM_4_6_DEV_LARGE_RESOLUTION,
  IDEOGRAM_4_6_DEV_MAX_INPUT_IMAGES,
  IDEOGRAM_4_6_DEV_MAX_REFERENCE_IMAGES,
  IDEOGRAM_4_6_DEV_OUTPUT_SIZES,
  IDEOGRAM_4_6_DEV_RATIOS,
  IDEOGRAM_4_6_DEV_RESOLUTIONS,
  IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS,
  IDEOGRAM_4_6_DEV_SIDE_MULTIPLE,
  IDEOGRAM_4_6_DEV_T2I,
  ideogram46DevCreditId,
  ideogram46DevIsLarge,
  ideogram46DevOutputSize,
  ideogram46DevPricedLarge,
  ideogram46DevRatio,
  ideogram46DevResolution,
  isIdeogram46Dev,
  isIdeogram46DevI2i,
} from "../ideogram-4-6-dev.js"
export type { Ideogram46DevModel, Ideogram46DevRatio, Ideogram46DevResolution } from "../ideogram-4-6-dev.js"
// The models priced by the input images a run sends, and how a run's images are counted.
export {
  isPricedPerInputImage,
  isPricedPerInputImageEdit,
  imageToImageSentImages,
  priceReadsInputImages,
  pricedEstimatedImages,
  pricedSentImages,
  type ImageInputGraph,
} from "../input-image-pricing.js"
export {
  klingImage4EstimatedItems,
  klingImage4ItemsFromSubjects,
  type ImageInputGraphEdge,
  type ImageInputGraphNode,
} from "../kling-image-4-items.js"
export type { Flux2Model } from "../flux2-pricing.js"
// Model catalog (single source of truth for MCP `list_models` and the
// frontend config-panel registries).
export {
  imageResolutionFor8K,
  MODEL_CATALOG,
  MODEL_RECOMMENDATIONS,
  // The companies behind the models (`maker` on every entry but one offered
  // under the deployment's own label, `ownLabel`; the wire's `maker`).
  MODEL_MAKERS,
  isModelMakerId,
  modelMakerOf,
  SPEECH_UNIT_PRICE_NOTE,
  SPEECH_PER_1K_PRICE_NOTE,
  listModels,
  groupByFamily,
  groupByKindAndFamily,
  MODEL_KINDS,
  getModel,
  validateModelInput,
  // Frontend picker derivers
  getAspectRatioOptions,
  getResolutionOptions,
  getQualityOptions,
  getDurationsForModel,
  getCreditRange,
  hasFeature,
  modelsWithFeature,
  modelTakesSeed,
  durationsByMode,
  resolutionOptionsByKind,
  aspectRatioOptionsByKind,
  qualityOptionsByKind,
  backgroundOptionsByKind,
  outputFormatOptionsByKind,
  svgLevelOptionsByKind,
  IMAGE_OUTPUT_FORMAT_LABELS,
  IMAGE_SVG_LEVEL_LABELS,
  IMAGE_GIF_FRAME_SIZE,
  TRANSPARENT_OUTPUT_FORMATS,
  defaultOutputFormatOf,
  MASKLESS_OUTPUT_FORMATS,
  MODEL_INPUT_ADJUSTMENT_FIELDS,
  creditRangesAll,
  modelIdsByKindMode,
  buildModelMenu,
  normalizeModelInput,
  GROK_IMAGINE_RESOLUTIONS,
  videoRunLevers,
  normalizeVideoRequestParams,
  videoFrameRateFor,
  videoDurationsAt,
  fitAspectRatioToModel,
  defaultResolutionFor,
  nearestCatalogAspectRatio,
  autoAspectNeedsSourceImage,
  nativeAutoAspectRefusedAt,
  ratioForRefusedNativeAuto,
  maskEditMatchesSource,
  sourceImageSizeNeeded,
  autoRendersSourceSize,
  autoSourcePricedResolution,
  autoSizeSettledCreditId,
  resolutionNearestSource,
  maskedEditResolution,
  isAutoAspectToken,
  isVideoAutoAspectToken,
  videoAutoAspectRunsAt,
  resolutionsAtAspectRatio,
  resolutionAtAspectRatio,
  videoAspectRatioThatRenders,
  pictureOnlyAspectRatioAt,
  videoRunSendsPicture,
  videoEditResolutions,
} from "../model-catalog.js"
export type {
  NormalizedVideoRequest,
  ModelCatalogEntry,
  ModelCatalogEntryFields,
  ModelKind,
  ModelMaker,
  ModelMakerId,
  ModelMode,
  ModelRecommendation,
  ModelValidationIssue,
  PriceVariant,
  ValidationField,
  LabeledOption,
  ModelMenuOption,
  ModelInputAdjustment,
  ModelInputAdjustmentField,
  NormalizedModelInput,
  ModelInputContext,
  SourceImageSize,
  TtsCapabilities,
  TtsDirectionSheet,
  TtsSettingLever,
} from "../model-catalog.js"
export type { ImageVideoReferenceFormat, ImageVideoReferenceSpec } from "../model-catalog.js"
// A video as a reference for an image model (Nano Banana 3): the one refusal rule.
export {
  IMAGE_VIDEO_REFERENCE_MAX,
  imageVideoReferenceLimit,
  imageVideoReferenceModels,
  imageVideoReferenceOf,
  imageVideoReferenceProblem,
} from "../image-video-reference.js"
export type { ImageVideoReferenceFile, ImageVideoReferenceProblem, ImageVideoReferenceProblemCode } from "../image-video-reference.js"
export type { TtsNamedVoice, GeminiTtsVoiceGroup } from "../gemini-tts.js"
// Speech-model capability lookups (derive from `ModelCatalogEntry.tts` above).
export {
  TTS_PROVIDER_ALIASES,
  TTS_FALLBACK_PROVIDER,
  canonicalTtsProvider,
  getTtsCapabilities,
  ttsSupportsAudioTags,
  ttsSupportsSsmlBreaks,
  ttsSupportsStitching,
  ttsHasLever,
  ttsLanguageCodes,
  ttsSupportsTimestamps,
  ttsNamedVoices,
  ttsAcceptsVoice,
  ttsNamedVoiceFor,
  ttsVoiceForModel,
  ttsDirection,
  ttsAngleTags,
  ttsDirectionFor,
  ttsDirectionProblem,
  ttsTakesReplica,
  replicaModels,
  replicaOf,
  ttsReplicaProblem,
  replicaConsentProblem,
} from "../tts-capabilities.js"
export type { TtsDirectionValues } from "../tts-capabilities.js"
// Per-model safety-filter retry/fallback policy (derives from
// `ModelCatalogEntry.safetyFilter` above).
export { safetyRetryPolicy } from "../safety-retry-policy.js"
export {
  IMAGE_MODEL_ROLE_DEFAULTS,
  IMAGE_MODEL_RATIO_FALLBACKS,
  defaultImageModel,
  defaultImageModelForNode,
  imageModelDrawsRatio,
} from "../image-model-roles.js"
export type { ImageModelRole } from "../image-model-roles.js"
export type { SafetyRetryPolicy } from "../safety-retry-policy.js"
export { VIDEO_DURATION_AUTO, isAutoVideoDuration } from "../video-duration-auto.js"
// Video Upscale's target resolution per provider, coerced from the catalog
// (`resolutions` / `defaultResolution`) on every lane.
export {
  VIDEO_UPSCALE_RESOLUTIONS,
  videoUpscaleModelOf,
  videoUpscaleResolutionsFor,
  normalizeVideoUpscaleResolution,
} from "../video-upscale-params.js"
export type { VideoUpscaleResolution, NormalizedVideoUpscaleResolution } from "../video-upscale-params.js"
