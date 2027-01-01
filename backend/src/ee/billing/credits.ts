import { writerQuote } from "./video-prompt-price.js"
import { estimatedImageRun, stillVideoCredits, STILL_VIDEO_RATE, wiredImageCount, type ImageRunGraph, movedToCalendar } from "@nodaro/render-rules"
import { isMissingFunctionError } from "../../lib/postgrest-errors.js"
import { retryCreditTransaction } from "./credit-transaction-retry.js"
import { BALANCE_FIGURE_COLUMNS, balanceFiguresOf } from "./balance-figures.js"
import { pluginServicesLoaded } from "../../lib/private-plugins/services-registry.js"
import { routableExtendSource, routedEstimateRun, routedPriceOfAllItems } from "./routed-estimate-inputs.js"
import { routedWorkflowVideoAddonBase } from "../../lib/loop-trim-addon.js"
import {
  usdToCredits,
  buildLipSyncCreditId,
  isPerSecondLipSyncProvider,
  referenceAudioLipSyncCreditId,
  lipSyncAudioRateOf,
  takesDrivingAudio,
  drivingAudioQuoteId,
  isDrivingAudioLipSyncProvider,
  drivingAudioLipSyncResolution,
  lipSyncEstimateSeconds,
  TEXT_TO_AUDIO_SFX_CREDIT_IDS,
  textToAudioCreditId,
  LTX_EXTEND_PER_SECOND_CREDIT_ID,
  ltxExtendDurationSec,
  LTX_RETAKE_PER_SECOND_CREDIT_ID,
  ltxRetakeDurationSec,
  videoSfxCreditId,
  videoSfxQuoteCreditId,
  VIDEO_SFX_PRICING,
  VIDEO_UTIL_PRICING,
  speakerViewCreditId,
  buildCreditModelIdentifier,
  buildVideoCreditModelIdentifier,
  seedanceVideoEditCreditId,
  catalogExtendCreditId,
  grokExtendCreditId,
  grokExtendWiredSourceResolution,
  motionTransferEstimatePrice,
  motionTransferRateOf,
  motionTransferEstimateSeconds,
  motionTransferBaseCharge,
  isClipPricedV2vProvider,
  videoToVideoEstimatePrice,
  videoToVideoSentResolution,
  AUDIO_ISOLATION_RATE_ID,
  audioIsolationEstimateUnits,
  VOICE_CHANGER_RATE_ID,
  voiceChangerEstimateUnits,
  AI_AVATAR_DURATION_BUCKETS,
  type AiAvatarEngine,
  type AiAvatarResolution,
  CINEMATIC_MIN_DURATION_SEC,
  CINEMATIC_MAX_DURATION_SEC,
  cinematicCreditId,
  resolveCinematicCreditId,
  type CinematicResolution,
  VIDEO_ANALYSIS_DURATION_BUCKETS,
  VIDEO_ANALYSIS_MAX_DURATION_SEC,
  VIDEO_ANALYSIS_BUCKET_CREDITS, SMART_SHORT_PRICES, smartAnalysisSpan,
  buildVideoAnalysisCreditId,
  VIDEO_AUDIT_BUCKET_CREDITS,
  buildVideoAuditCreditId,
  resolveStoredTier,
  sunoCreditType,
  sunoMashupCreditId,
  resolveTopazUpscale,
  imageOverlayCredits,
  contentRecipeCreditId,
  contentIdeasCreditId,
  PITCH_TEMPO_PRICING,
  parsePitchTempoCreditId,
  pitchTempoBaseCredits,
  pitchTempoQuoteCreditId,
  NEMOTRON_TRANSCRIBE_ID,
  NEMOTRON_TRANSCRIBE_PRICING,
  parseNemotronTranscribeCreditId,
  nemotronTranscribeBaseCredits,
  nemotronTranscribeQuoteCreditId,
  ADD_CAPTIONS_KINETIC_CREDIT_ID,
  parseAddCaptionsNemotronCreditId,
  addCaptionsNemotronBaseCredits,
  addCaptionsNemotronQuoteCreditId,
  videoGenerationCreditId,
  videoHdrAddonCreditId,
  parseUnitQuoteCreditId,
  VIDEO_OVERLAY_PRICING,
  videoOverlayVideoUnits,
  geminiOmniExtendQuoteCreditId,
  estimatedAutoSourceResolution,
  speechToVideoRun,
} from "@nodaro/shared/credits"
import {
  videoMaskCreditId,
  videoFaceMeshCreditId,
  resolveVideoMaskProvider,
  maskCompositeUnits,
  videoDepthCreditId,
  resolveVideoDepthProvider,
  VIDEO_DEPTH_LIMITS,
} from "@nodaro/shared/media"
import { HANDLE_PORT_SEPARATOR } from "@nodaro/shared/apps"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { pricedAsId } from "../../lib/retired-price-id.js"
import { claimAnalysisOffer } from "../lib/analysis-offers.js"
import { COVERED_METADATA_KEY, coveredMarkOf, type CoveredMark } from "../../lib/covered-step.js"
import { aiAvatarCreditIdOf, switchXQuoteCreditId } from "../../lib/probed-credit-ids.js"
import { nodaroTransparentAvailable } from "../../lib/nodaro-transparent-available.js"
import { estimatedCaptionEngine } from "../../lib/add-captions-transcription.js"
import { defaultEdgeOutputMode, renderNodeOf, isRenderNodeType, withRunOverrides, transcribeNodeReturnsWords, nodeAspectRatio, autoSourcePricingOfNode } from "@nodaro/shared/nodes"
import {
  MUSIC_CREDIT_ID,
  dialogueProviderOf,
  DEFAULT_TRANSCRIBE_NODE_PROVIDER,
  isSeedanceVideoEditProvider,
  videoToVideoProviderOf,
  isCatalogExtendProvider,
  isGrokExtendProvider,
  isMinimaxH3Provider,
  canonicalVideoProvider,
  sunoSeparateCreditId,
  sunoMashupVocalsOf,
  audioSoundtrackActive,
  applyDefaultVideoSelection,
  NODARO_VIDEO_UPSCALE_PROVIDER,
  isNodaroVideoUpscaleMode,
  TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER,
  seedAudioPriceRows,
  seedAudioCreditId,
  seedAudioQuoteCreditId,
  SEED_AUDIO_LADDERS,
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_V2A_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_SEPARATION_ID,
  wanRun,
} from "@nodaro/shared/models"
import {
  CAMERA_SWITCH_CREDIT_ID,
  EDIT_PLAN_MAX_MINUTES,
  EDIT_PLAN_MODES,
  EDIT_PLAN_TIERS,
  buildEditPlanCreditId,
  asEditPlanMode,
  asEditPlanTier,
  type EditPlanTier,
  editPlanRateCreditId,
  editPlanFlatCreditId,
  editPlanMinutesBaseCredits,
  parseEditPlanMinutesCreditId,
  editPlanReserveCreditId,
} from "@nodaro/shared/edl"
import { UGC_NODE_TYPES, ugcKeptOutputs } from "@nodaro/shared/ugc"
import { trySettleManagedJob, trySettleManagedJobOrReadLog, type SettledLogRead } from "./managed-job-settlement.js"
import { capAtHold, chargeForSettle, recordAgentRunOverHold } from "./agent-run-cap.js"
import {
  chargedVideoOutputLength,
  generatedVoiceLength,
  knownLength,
  videoOutputLength,
  wireKindOf,
  type InputLength,
  type WireInput,
  type WireLength,
} from "../../lib/video-output-length.js"
import { generateVideoProCapSec as generateVideoProCapSecOfEnv } from "../../lib/generate-video-pro-length.js"
import { registeredUgcClipCeilingSec } from "../../lib/private-plugins/ugc-clip-ceiling-registry.js"
import { previewStopsForListing, previewStopsWhenEnabled } from "../../lib/preview-stop-rule.js"
import { ugcGraphVideos, ugcRunSetVideos, ugcVideoEstimate } from "./ugc-run-set.js"
import { UgcListingUnpricedError, UgcPartUnpricedError } from "./ugc-listing-unpriced.js"
import { refuseListingAboveCreditLimit } from "../../lib/listing-price-limit.js"
import { replaceAudioNodeCreditId } from "@nodaro/render-rules"
import { pricesOfRuns, triesOfOneEstimate, type SettingsTries, walksOfOneEstimate, type PromptWalks, picturesByRow, longestTakes, showingTakes, takesByRow, withoutWires, type ValueInRun, AI_AVATAR_PLANNED_CLIP_SLACK_SEC, aiAvatarAudioSourceId, aiAvatarPlaysAudio, aiAvatarQuoteCreditId, EXTEND_VIDEO_DEFAULT_PROVIDER, LIP_SYNC_DEFAULT_PROVIDER, NEMOTRON_WIRE_READ_OPTIONS, lipSyncAudioSourceId, LIP_SYNC_AUDIO_WIRE_READ_OPTIONS, lipSyncRateQuoteSeconds, MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC, type MeasuredInputStepType, RECORDING_SOURCE_TYPES, measuredWireLengthSec, type MeasuredWireLengthOptions, recordingLengthSec, bypassTeleports, withNamedHandles, keptLengthWire, expandUseCaseNodes, usecaseFanOutRefused, USE_CASE_FEE_STATIC_CREDITS, withUseCaseMembers, inlineEdlMinutes, LENGTH_PRICED_UTILITY_TYPES, trimVideoCutsFixedWindow, nodeProviders, nodeRepeats, oncePerGraph, providersOfRun, renderFinalRunSet, resolveApplyEdlEstimateLength, runWireFps, runWireLengthSec, videoDepthClipSec, videoMaskClipSec, videoSfxClipSec, maskCompositeLeadSec, videoOverlayBaseSec, videoOverlayQuotesVideo, resolveApplyEdlEstimateMinutes, resolveEditPlanEpisodeSec, resolveEditPlanEstimateDurationSec, resolveGraphOrigin, mediaLengthSecOf, withoutMediaLength, withoutMediaShape, renderEstimateCreditId, speakerViewPriceTier, type SpeakerViewWireSettings, SPEAKER_FRAMES_CEILING_BLOCKS, SPEAKER_FRAMES_CREDIT_ID, SPEAKER_FRAMES_CREDITS_PER_BLOCK, speakerFramesEstimateBlocks, ugcChains, ugcFiguresPerNode, ugcSumPerNode, type UgcEstimateInput, dubbingQuotedMinutes, dubbingSourceHandle, DUBBING_MAX_SPAN_MINUTES, TOPAZ_VIDEO_UNIT_CREDIT_ID, topazVideoQuoteUnits, topazWiredSource, type UseCaseViewerFlags, forwardedVideoLengthSec, nodaroImageUpscaleCreditId, nodaroVideoUpscaleCreditId, nodaroVideoUpscaleEstimateUnits, nodaroVideoUpscaleRefusesLength, nodaroVideoUpscaleTierOf, nodaroVideoUpscaleModeCreditId, nodaroVideoUpscaleModeEstimateUnits, nodaroVideoUpscaleModeTierOf, nodaroVideoUpscaleDecidedMode, topazRheaCreditId, topazRheaEstimateUnits, topazRheaTargetOf, extendSourceEstimateSec, geminiOmniExtendEstimateSource, geminiOmniExtendResolution, isGeminiOmniExtendProvider, isSeedanceExtendPricedBySecondsSent, seedanceExtend4kSourceProblem, seedanceExtendPrice, seedanceExtendRateCreditId, SEEDANCE_EXTEND_SENT_PRICED_PROVIDER, measuringStepReadOptions, measuredInputStepId, type MeasuringStepId, type VideoUtilityStepType, appListItemLimit, generateVideoQuoteLane, withSettingsWired as withWiredSettings, type GraphRuns, type RunGroup, type UseCaseChain, type VideoRunStart, quotesFramesWithReferences } from "@nodaro/render-rules"
import { editPlanPerMinuteActive } from "../../lib/private-plugins/edit-plan-per-minute.js"
import { supabase } from "../../lib/supabase.js"
import { plainEntityCreditIdentifier, workflowEntityCreditIdentifier } from "../../lib/entity-credit-identifier.js"
import { ReserveRpcError, reservePrefixOf } from "../../lib/reserve-errors.js"
import { refuseBlockedReservation } from "../../lib/access-blocks.js"
import type { FreeGrantState } from "./signup-grant.js"
import { authorizeExternalReservation, deliverExternalWalletSettlements, externalWalletActive } from "./external-wallet.js"
// Track A. `allowanceEnforcementActive()` is the step-8 flip (an active payer
// AND `billing.allowances === "enforce"`); `deploymentPayerActive()` gates the
// settlement-lane cache invalidation so mainline issues no extra read. Both
// answer FALSE on a deployment with no `billing.payerAccount`, which is what
// keeps every branch below inert there.
import { allowanceEnforcementActive, deploymentPayerActive, payerCoverage } from "../../lib/deployment-payer.js"
import { attemptAutoRecharge, autoRechargeTargetFor } from "./auto-recharge.js"
import { applyOrgEntitlements, effectiveTierOf, payerProfileId, spendGates } from "./org-entitlements.js"
import { modelAvailabilityRefusal } from "./model-availability.js"
import { freeVideoModelRefusal, freeVideoRefusal, isVideoModelId, type FreeVideoLimits, type FreeVideoRequest } from "./free-video-limits.js"
import { hasPurchaseOnRecord } from "./purchase-on-record.js"
import type { FirstRemakeOfferBalanceField } from "../lib/first-remake-offer.js"
import { getFreeVideoLimits } from "../lib/free-video-config.js"
import type { BillingContext } from "../../lib/billing-context.js"
import { hasCredits, llmMeteredPricing } from "../../lib/config.js"
import { parseMeteredLlmId } from "./metered-llm-id.js"
import { LlmUnpricedModelError, llmChargeId, llmEstimateBaseCredits, llmUsageBaseCredits } from "./llm-metered.js"
import { LLM_TYPICAL_USAGE } from "./llm-typical-usage.js"
// The model a Generate Script run resolves (a legacy script provider maps to one) — the DAG step's own rule.
import { resolveScriptModelId, type ScriptProvider } from "../../providers/script/script-model-id.js"
import { offeredAppSettings } from "../../lib/app-setting-corrections.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { forgetModelPricingVersion, modelPricingVersion } from "./model-pricing-version.js"
import { APPLY_EDL_CREDITS_PER_OUTPUT_MINUTE, APPLY_EDL_PROXY_CREDITS_PER_OUTPUT_MINUTE } from "../../lib/apply-edl-plan.js"
import { SPEAKER_VIEW_CREDITS_PER_OUTPUT_MINUTE } from "../../lib/speaker-view-plan.js"
import { AUDIO_SYNC_CREDIT_COSTS, audioSyncCreditId } from "../../lib/audio-sync-credit-id.js"
import { FREE_TIER_RESTRICTIONS, TIER_STORAGE_LIMITS } from "./stripe-config.js"
import { PIPELINE_ACCEPTED_SCRIPT_LLMS } from "@nodaro/shared/pipeline"
import { captionRoutesToRemotion, captionsNeedTranscription } from "@nodaro/shared/captions"
import { getLlmModel, getLlmTier, defaultReasoningEffort, llmDefaultsFeature, LLM_FEATURE_DEFAULTS, buildLlmCreditIdentifier, llmPriceKey, motionGraphicsFeature, resolveVideoAnalysisModel, DEFAULT_VIDEO_ANALYSIS_MODEL, type LlmFeature } from "@nodaro/shared/llm-models"
import { FLUX2_RES_MP, MODEL_CATALOG, SEEDANCE_DRAFT_FINALIZE_PROVIDER, seedanceDraftFinalizeCreditId, seedanceDraftFinalizeResolutionOf, type Flux2Model, type SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"
import { renderVideoCreditId, scene3DRenderTierCredits } from "@nodaro/shared/scene3d"
import { META_ADS_SCRAPE_CREDIT_COSTS, metaAdsScrapeCreditIdFromNode, INSTAGRAM_SCRAPE_CREDIT_COSTS, instagramScrapeCreditIdFromNode, SCRAPE_ANALYSIS_FEATURE, scrapeAnalysisPriceParts, SOCIAL_SEARCH_CREDIT_COSTS, socialSearchCreditIdFromNode, COMPETITOR_SCAN_CREDIT_COSTS, SCAN_PAGE_CREDIT_COSTS } from "@nodaro/shared/social"
import { countRefModalityEdges, firstSentImageSize, getEffectiveProviders, nodeIsMasked, referenceModalityForHandle, wiredImageSize } from "@nodaro/shared/workflow"
// Provider-$ cost formulas — CORE lib (not @nodaro/shared, an irrevocably
// published Apache package). See the 2026-07-06 public-flip IP audit, S5.
import { flux2BaseCredits } from "../../lib/pricing/flux2-cost.js"
import { gptImage26StaticCosts } from "./gpt-image-2-6-pricing.js"
import { minimaxH3ImageStaticCosts } from "./minimax-h3-image-pricing.js"
import { seedream55StaticCosts } from "./seedream-5-5-pricing.js"
import { klingImage4StaticCosts } from "./kling-image-4-pricing.js"
import { flux3KleinStaticCosts } from "./flux-3-klein-pricing.js"
import { ideogram46DevStaticCosts } from "./ideogram-4-6-dev-pricing.js"
import { kling45PreviewStaticCosts } from "./kling-45-preview-pricing.js"
import { klingStaticCosts } from "./kling-pricing.js"
import { lipSyncPerSecondStaticCosts } from "./lip-sync-per-second-pricing.js"
import { defaultImageModelForNode, imageFormatLeversOf, isFlux3Klein, isIdeogram46Dev, isPricedPerInputImage, isKlingImage4, imageResolutionFor8K, klingImage4SetCount, maskedEditResolution, resolutionAtAspectRatio, type SourceImageSize } from "@nodaro/shared/model-catalog"
import { AI_AVATAR_RATE_USD_PER_SEC, aiAvatarHoldCredits } from "../../lib/pricing/ai-avatar-cost.js"
import { applyServiceMarkup } from "./service-margin.js"
import { MEASURED_VIDEO_UTILITY_JOBS, videoUtilityEstimateBody, videoUtilityEstimateUnits } from "../../lib/video-utility-credits.js"
import { priceMarginKey, speechUnitRowServed } from "../../lib/speech-credits.js"
import { wholeRequestQuoteOf } from "./whole-request-quotes.js"
import { isRoutedListingId as isRoutedListingIdRead, modelOfPriceId, routedListedPrice, routedListingRefusal, routedWholeRunOf as routedWholeRunRead, type RoutedListing, type WholeRunReader } from "./video-route-listing.js"
import { isRouteCannotTakeRequestError, RouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"
import { anyModelRouted } from "../../lib/video-route-policy.js"
import { routeListingSource } from "../../lib/alternate-route-prices.js"
import { routeChoicesNow, type RouteChoicesNow } from "../../lib/route-choices.js"
import { routeTaskTypeSwitchesForEveryModel } from "../../lib/video-route-task-type-switches.js"
import { hiddenRouteChoiceGraphRefusal, routeOnlyGraphRefusal } from "../../lib/route-choice-refusal.js"
import { HOST_ROUTES_PER_MODEL } from "../../lib/video-route-host.js"
import { seedanceDraftFinalizeEstimateCredits, seedanceFinalizeDraftQuoteOf, seedanceRefVideoEstimateCredits } from "./seedance-ref-video-estimate.js"
import { refVideoClipSources, unpricedWiredClip } from "./seedance-ref-video-estimate-input.js"
import { uploadClipSec, withUploadClipLengths } from "./upload-clip-lengths.js"
import { textLinesIn, textsThatFillLists, withLinesInEach } from "./listing-text-lines.js"
import { appFieldDomains, listingCeiling, listingChoiceCount, listingFieldDomains, listingOpenListKeys, listingOpenModelDomains, listingOpenValueNodeIds, listingTurns, partwiseMax, withRunValues, type AppRuns, type ListingReach } from "./listing-range.js"
import { EVERY_MIX_OF_AT_MOST, inputsLeftEmpty, LEFT_OUT_NODES_PRICED_AT_MOST, leftOutPlan, mixesOf, mostOverPictures, nodeOfOne, oneOf, type FurtherItemPrice, type LeftOutGroup, type LeftOutPlan, type LeftShort, type ListedRun, type PictureGraph, type PricedGroup, SHORT_LISTS_NODES_READ_AT_MOST, SHORT_LISTS_NODES_READ_AT_ONCE, type StartsByRow } from "./listing-left-out-pictures.js"
import type { LeftOutChoices } from "@nodaro/render-rules"
import { dubbingModelIdentifier } from "../../lib/dubbing-model.js"
import { quoteBaseCredits } from "../../lib/credit-base-cost.js"
import { listColumnMediaType, uiResolutionFill } from "@nodaro/shared/video"
import { UNIT_QUOTE_MAX_UNITS, parseRateQuoteCreditId, pricedExtendRunQuote } from "../../lib/unit-quote-rates.js"
import { SPEECH_NODE_TYPES, llmScriptChars, speechEstimate, speechEstimateChars, speechScriptTraits, upstreamSpeechText, type ExposedTextCaps } from "../../lib/speech-estimate.js"
import { withSavedLines } from "../../lib/template-saved-lines.js"
import { exposedMediaNodeIds } from "../../lib/exposed-text-caps.js"
import { usecaseFeesTotal } from "./use-case-fees.js"
import { getWelcomeOfferConfig } from "../lib/welcome-offer-config.js"
import { ConsentRequiredError } from "../lib/consent-required.js"
import { CINEMATIC_RATE_USD_PER_SEC, cinematicHoldCredits } from "../../lib/pricing/cinematic-avatar-cost.js"
// Node units (tools/units/README.md): each unit's price.ee.ts, through the ee
// aggregate, so core never imports a price. STATIC_CREDIT_COSTS and
// CREDIT_COSTS are the legacy tables below ∪ every unit's rows and credit id.
import { UNIT_PRICES } from "../nodes/_generated/prices.js"
import { composeRecord, unitStaticCosts } from "../../lib/unit-compose.js"
import { videoNodeAsRun } from "../../lib/video-run-levers.js"
import { MINIMAX_H3_ID, minimaxH3EstimateBaseCredits } from "./minimax-h3-price.js"
import type { SentPictures } from "./known-video-runs.js"
import { minimaxH3PicturesByRow, type PicturesByRow } from "./minimax-h3-wired-pictures.js"
import { videoProEstimateCredits, withEditedVideos, type EditedVideos } from "./video-pro-node-estimate.js"
import type { PricedProRun } from "./video-route-planned.js"
import { heldNodeOutput } from "../../services/workflow-engine/output-extractor.js"
import { serverRunsOf, serverVideoRunsOf, videoRunStartsOf, videoWireSourcesOf, type HandedOn } from "../../services/workflow-engine/video-run-start.js"
// Every saved sentence that names a credit figure, or advises a purchase, is worded there, in the deployment's own terms where it has them.
import {
  appCreditsShortfallMessage,
  dailyLimitMessage,
  freePoolShortfallMessage,
  freeTierDailyLimitMessage,
  insufficientCreditsMessage,
  reservationFailedMessage,
  storageLimitMessage,
} from "../../lib/stated-credit-messages.js"

// ── Flux 2 per-MP×ref static costs (generated from flux2BaseCredits formula) ──
// Identifier format: `<model>:<mp>MP:<n>ref` (e.g. `flux-2-max:2MP:1ref`)
// These are base credits (markup is applied once at lookup via getAppSettings).
const FLUX2_STATIC: Record<string, number> = {}
for (const m of ["flux-2-klein", "flux-2-pro", "flux-2-max"] as Flux2Model[]) {
  for (const mp of FLUX2_RES_MP) {
    for (let r = 0; r <= 8; r++) {
      FLUX2_STATIC[`${m}:${mp}MP:${r}ref`] = flux2BaseCredits(m, Number(mp), r)
    }
  }
}

// ── AI Avatar (HeyGen) duration-bucketed reserve holds ──
// 60 ids: 2 engines × 3 resolutions × 10 buckets (5/10/15/30/60/120/240/360/600/900s).
// The stored value is the base credit amount; the admin-configured markup applies at read time.
// getModelCreditCostFromDB applies the admin markup (configurable) to this stored value
// at RESERVE time, and the reserve buckets UP (true clip ≤ bucket ceiling), so
// reserved ≥ metered-actual already (they're EQUAL at the bucket ceiling, where
// both derive from the same base). The old padded hold double-buffered
// on top of the runtime markup — the user-reported over-reservation. The actual
// charge is recomputed at job completion by commitJobCredits/computeActualCredits
// from the provider's real USD cost; commit_credits refunds any surplus.
// A missing id causes a hard 503 `price_not_configured` at runtime.
const AI_AVATAR_STATIC: Record<string, number> = {}
for (const engine of Object.keys(AI_AVATAR_RATE_USD_PER_SEC) as AiAvatarEngine[]) {
  for (const resolution of Object.keys(AI_AVATAR_RATE_USD_PER_SEC[engine]) as AiAvatarResolution[]) {
    for (const bucketSec of AI_AVATAR_DURATION_BUCKETS) {
      const id = `heygen-${engine}:${resolution}:${bucketSec}s`
      AI_AVATAR_STATIC[id] = aiAvatarHoldCredits(engine, resolution, bucketSec)
    }
  }
}

// ── Cinematic Avatar (HeyGen `type:"cinematic_avatar"`) exact-duration holds ──
// 24 ids: 2 resolutions × 12 durations (4..15s). Duration is a USER PARAMETER
// (known at submit), so the reserve id encodes the EXACT requested duration —
// no bucketing. The stored value is the base credit amount;
// the admin markup is applied to this stored value at RESERVE time, so the
// reserved tier equals the metered actual (same exact duration, same base).
// A missing id causes a hard 503 `price_not_configured` at runtime.
const CINEMATIC_STATIC: Record<string, number> = {}
for (const resolution of Object.keys(CINEMATIC_RATE_USD_PER_SEC) as CinematicResolution[]) {
  for (let d = CINEMATIC_MIN_DURATION_SEC; d <= CINEMATIC_MAX_DURATION_SEC; d++) {
    CINEMATIC_STATIC[cinematicCreditId(resolution, d)] = cinematicHoldCredits(resolution, d)
  }
}

// ── Video Analysis (Gemini vision) duration-bucketed reserve holds ──
// The credit numbers ARE the precomputed VIDEO_ANALYSIS_BUCKET_CREDITS table in
// @nodaro/shared (the public prices). The $-derived formula + measured-rate
// constants that GENERATE them are private, in @nodaroai/cloud-plugins
// (in the plugin repo), with a CI cross-check against this same
// shared table so the numbers can't silently drift.
// Per model: a bare id `video-analysis:<model>` (= the 600s unknown-duration
// ceiling) + one composite per bucket `video-analysis:<model>:<bucket>s`.
// The models mirror the catalog's video-analysis entries (model-catalog.ts)
// and the model_pricing rows (migrations 247+248, then each tier's own) —
// extend all of them together when another video+audio model ships.
//
// Current values are deliberately NOT listed here — this comment hand-copied
// them once and then sat stale through five repricings (last caught 2026-08-03,
// task A3: the block still quoted pre-6fps-rebase, pre-redenomination numbers
// and never mentioned `smart` at all). Read the live numbers from
// VIDEO_ANALYSIS_BUCKET_CREDITS in `@nodaro/shared` (video-analysis-pricing.ts),
// `/admin/models`, or `GET /v1/credits/model-cost`.
// `mixed` is the shared credit family for BOTH mixed analysis tiers
// (`mixed` + `mixed-fast` — variants of one engine plan; internals live in
// the private analysis plugin); videoAnalysisCreditSegment maps the sentinels.
// ── Pipeline-pinnable script LLMs — BARE model ids, not feature composites ──
// `create-pipeline.ts`'s tier guard calls `checkCreditsWithProfile` with the
// bare pinned id (alongside pinned image/video model ids, which ARE priced), so
// it lands in `getModelCreditBaseCost` — and the 2026-05 hard-fail policy throws
// `PriceNotConfiguredError` on any unconfigured identifier. An unpriced pinnable
// id therefore turns "pick this Script LLM" into a 500 instead of a pipeline.
// Derived from the shared allowlist × each model's registry tier so ADDING a
// pinnable model cannot reintroduce the gap (guarded by hard-fail-coverage.test).
// The ACCEPTED list, not just the offered one: a saved pipeline still pinned to
// a model the picker no longer offers reaches the same gate.
// Gate-only: the pin check never deducts — the stage's real charge rides the
// generate-script / llm-chat feature identifiers and their tier composites.
const PINNABLE_SCRIPT_LLM_STATIC: Record<string, number> = Object.fromEntries(
  PIPELINE_ACCEPTED_SCRIPT_LLMS.map((id) => {
    const tier = getLlmTier(id) // dash-form ids resolve via the registry's alias fallback
    // Gate-only sentinel values at the current credit base (never deducted —
    // the stage's real charge rides the feature identifiers). Scaled x10 with
    // the re-denomination so they stay consistent with model_pricing; the
    // parity check compares them.
    return [id, tier === "economy" ? 10 : tier === "premium" ? 30 : 20]
  }),
)

const VIDEO_ANALYSIS_STATIC: Record<string, number> = {}
// Model-backed tiers plus the two engine-plan SENTINELS that own credit rows
// (`mixed` and `smart`). `mixed-fast` is absent because it shares `mixed`'s credit
// family, so its colon ids are never built.
for (const model of ["gemini-3.8-flash", "gemini-3-flash", "gemini-3.6-flash", "gemini-3.1-pro", "gemini-4-carbon", "mixed", "smart"]) {
  // Bare per-model id (`video-analysis:<model>`) = the unknown-duration ceiling
  // (600s). buildVideoAnalysisCreditId NEVER produces this id — it always appends
  // a `:<bucket>s` suffix; the bare id exists in STATIC only because MODEL_CATALOG
  // lists `video-analysis:<model>` as each model's base pricing row.
  VIDEO_ANALYSIS_STATIC[`video-analysis:${model}`] =
    VIDEO_ANALYSIS_BUCKET_CREDITS[buildVideoAnalysisCreditId(model, VIDEO_ANALYSIS_MAX_DURATION_SEC)]!
  for (const bucketSec of VIDEO_ANALYSIS_DURATION_BUCKETS) {
    VIDEO_ANALYSIS_STATIC[`video-analysis:${model}:${bucketSec}s`] =
      VIDEO_ANALYSIS_BUCKET_CREDITS[buildVideoAnalysisCreditId(model, bucketSec)]!
  }
}

// ── Video Audit ("AI Audit", video-audit node) duration-bucketed reserve
// holds — sibling of VIDEO_ANALYSIS_STATIC above, same generator-authoritative
// table (VIDEO_AUDIT_BUCKET_CREDITS in @nodaro/shared), same bucket ladder.
// Two FAMILIES instead of per-model: `video-audit` (an analysis was already
// wired in — re-audits it) and `video-audit:auto` (no analysis wired — the
// node auto-runs a fast analysis first). Unlike video-analysis's per-model
// bare ids (always `video-analysis:<model>`, never colliding with the bare
// node-type string), the base family's bare form IS the literal node type
// (`video-audit`, no suffix) — by design (see video-analysis-pricing.ts):
// `estimateWorkflowCredits`'s STATIC_CREDIT_COSTS[node.type] fallback for a
// video-audit node with no more specific composite therefore resolves to
// this same value, matching the DB row migration 302 seeds for the bare
// `video-audit` identifier (no separate cross-family max is minted here).
const VIDEO_AUDIT_STATIC: Record<string, number> = {}
for (const analysisProvided of [true, false]) {
  const family = analysisProvided ? "video-audit" : "video-audit:auto"
  // Bare per-family id = the unknown-duration ceiling (600s). buildVideoAuditCreditId
  // NEVER produces this id on its own — it always appends a `:<bucket>s` suffix; the
  // bare id exists in STATIC only because MODEL_CATALOG lists it as the family's base
  // pricing row (mirrors VIDEO_ANALYSIS_STATIC's per-model bare-id rationale above).
  VIDEO_AUDIT_STATIC[family] =
    VIDEO_AUDIT_BUCKET_CREDITS[buildVideoAuditCreditId({ analysisProvided, durationSec: VIDEO_ANALYSIS_MAX_DURATION_SEC })]!
  for (const bucketSec of VIDEO_ANALYSIS_DURATION_BUCKETS) {
    VIDEO_AUDIT_STATIC[`${family}:${bucketSec}s`] =
      VIDEO_AUDIT_BUCKET_CREDITS[buildVideoAuditCreditId({ analysisProvided, durationSec: bucketSec })]!
  }
}

// ── Edit Plan (podcast editing, edit-plan node) — per source minute × tier,
// plus a flat component on `clips` and `trailer` (trailer reuses the clips
// flat, decided 2026-09-23).
// Cloud-EXCLUSIVE + relayed: billing happens on the connected cloud account, so
// these are the DB-down fallback (a seeded model_pricing row wins at runtime).
//
// PRICE ROWS (decided 2026-10-07): ONE rate row and ONE flat row per mode ×
// tier — `edit-plan:<mode>:<tier>:per-minute` and `edit-plan:<mode>:<tier>:flat`
// (migration 484; tighten and chapters have a flat of 0). Every id a run
// reserves, `edit-plan:<mode>:<tier>:<N>m`, costs flat + rate × N from those two
// rows (`editPlanMinutesBase`), whether N is a started-minute count (a plugin
// that declares `supports().editPlanPerMinute`) or one of the old
// 15/30/60/90/120/180-minute steps (an older plugin, and this app's reserve on
// one). No id is stored per minute or per step: migration 484 deletes the 72
// step rows (migrations 432 + 465), whose values were this formula at the step,
// so a retune of the rate or flat row moves the listing, every estimate and
// every reserve together. The id scheme lives in @nodaro/shared and must match
// the plugin's `pricing.ts`.
//
// PRICING STATUS — FINALIZED, value-based launch defaults (admin-retunable in
// /admin/models through the rate and flat rows).
type EditPlanTierT = EditPlanTier
// Finalized launch default (admin-retunable): credits per SOURCE-minute, by tier.
const EDIT_PLAN_CREDITS_PER_MINUTE_BY_TIER: Readonly<Record<EditPlanTierT, number>> = {
  economy: 2,
  standard: 4,
  premium: 8,
}
// Finalized launch default (admin-retunable): flat component added to `clips`
// and `trailer` (the scoring/hook pass over the whole transcript); tighten and
// chapters have no flat term.
const EDIT_PLAN_CLIPS_FLAT_BY_TIER: Readonly<Record<EditPlanTierT, number>> = {
  economy: 10,
  standard: 20,
  premium: 40,
}
/** The modes that carry the flat term: clips, and trailer at the clips flat. */
const EDIT_PLAN_FLAT_MODES: ReadonlySet<string> = new Set(["clips", "trailer"])
const EDIT_PLAN_STATIC: Record<string, number> = {}
for (const mode of EDIT_PLAN_MODES) {
  for (const tier of EDIT_PLAN_TIERS) {
    EDIT_PLAN_STATIC[editPlanRateCreditId(mode, tier)] = EDIT_PLAN_CREDITS_PER_MINUTE_BY_TIER[tier]
    EDIT_PLAN_STATIC[editPlanFlatCreditId(mode, tier)] = EDIT_PLAN_FLAT_MODES.has(mode) ? EDIT_PLAN_CLIPS_FLAT_BY_TIER[tier] : 0
  }
}
// Bare fallback = the MAX any id can cost (= premium clips or trailer at 180
// minutes = 1480): the unknown-mode-AND-unknown-duration id feeds a pre-run
// balance gate, so it must bound every reservable id (mirrors the
// video-analysis bare-id rationale + the plugin).
EDIT_PLAN_STATIC["edit-plan"] = Math.max(
  ...EDIT_PLAN_MODES.flatMap((mode) =>
    EDIT_PLAN_TIERS.map((tier) =>
      editPlanMinutesBaseCredits(
        EDIT_PLAN_STATIC[editPlanFlatCreditId(mode, tier)]!,
        EDIT_PLAN_STATIC[editPlanRateCreditId(mode, tier)]!,
        EDIT_PLAN_MAX_MINUTES,
      ),
    ),
  ),
)

/**
 * The base price of an `edit-plan:<mode>:<tier>:<N>m` id, from its mode/tier's
 * flat and rate rows read through `rowOf` (the caller's own lookup: a single
 * row read, the whole-table price table, or the static table), or `undefined`
 * when `identifier` is not such an id or a row is priced nowhere. ONE formula
 * for every lookup, so the listing, the estimates and the reserve cannot drift.
 */
function editPlanMinutesBase(identifier: string, rowOf: (id: string) => number | undefined): number | undefined {
  const parsed = parseEditPlanMinutesCreditId(identifier)
  if (!parsed) return undefined
  const flat = rowOf(editPlanFlatCreditId(parsed.mode, parsed.tier))
  const rate = rowOf(editPlanRateCreditId(parsed.mode, parsed.tier))
  if (flat === undefined || rate === undefined) return undefined
  return editPlanMinutesBaseCredits(flat, rate, parsed.minutes)
}

/**
 * The base price of a `pitch-tempo:<N>m` id (Pitch & Tempo, per started input
 * minute — decided 2026-10-12): the `pitch-tempo` rate row × N, read through
 * `rowOf`, or `undefined` when `identifier` is not such an id or the rate row is
 * priced nowhere. Never a row of its own, like the Edit Plan minutes ids.
 */
function pitchTempoMinutesBase(identifier: string, rowOf: (id: string) => number | undefined): number | undefined {
  const parsed = parsePitchTempoCreditId(identifier)
  if (!parsed) return undefined
  const rate = rowOf(PITCH_TEMPO_PRICING.RATE_CREDIT_ID)
  return rate === undefined ? undefined : pitchTempoBaseCredits(rate, parsed.minutes)
}

/**
 * The base price of a `nemotron-3-5-transcribe:<N>m` id (Nemotron 3.5
 * Transcribe, per started minute of the file — decided 2026-11-12): the
 * four-minute rate row × N ÷ 4, rounded up once, read through `rowOf`, or
 * `undefined` when `identifier` is not such an id or the rate row is priced
 * nowhere. Never a row of its own, like the Pitch & Tempo minutes ids.
 */
function nemotronTranscribeMinutesBase(identifier: string, rowOf: (id: string) => number | undefined): number | undefined {
  const parsed = parseNemotronTranscribeCreditId(identifier)
  if (!parsed) return undefined
  const rate = rowOf(NEMOTRON_TRANSCRIBE_PRICING.RATE_CREDIT_ID)
  return rate === undefined ? undefined : nemotronTranscribeBaseCredits(rate, parsed.minutes)
}

/**
 * The base price of an `add-captions:kinetic:nemotron:<N>m` id (Add Captions
 * transcribing on Nemotron 3.5 Transcribe — decided 2026-11-13): the kinetic
 * row plus Nemotron's per-minute base for N minutes (its four-minute rate row
 * × N ÷ 4, rounded up once), one base marked up once; `undefined` when
 * `identifier` is not such an id or either row is priced nowhere. Never a row
 * of its own.
 */
function addCaptionsNemotronMinutesBase(identifier: string, rowOf: (id: string) => number | undefined): number | undefined {
  const parsed = parseAddCaptionsNemotronCreditId(identifier)
  if (!parsed) return undefined
  const kinetic = rowOf(ADD_CAPTIONS_KINETIC_CREDIT_ID)
  const rate = rowOf(NEMOTRON_TRANSCRIBE_PRICING.RATE_CREDIT_ID)
  if (kinetic === undefined || rate === undefined) return undefined
  return addCaptionsNemotronBaseCredits(kinetic, rate, parsed.minutes)
}

/**
 * Every id priced from rate rows rather than a row of its own: Edit Plan,
 * Pitch & Tempo, Nemotron 3.5 Transcribe (and Add Captions on it), and a
 * whole-request quote (`./whole-request-quotes.ts` — N units of a per-unit
 * rate, a speech request, a whole Voice Changer Pro convert), each read
 * through `rowOf` with the request's own pricing rule.
 */
function rateCompositeBase(identifier: string, rowOf: (id: string) => number | undefined): number | undefined {
  return editPlanMinutesBase(identifier, rowOf) ??
    pitchTempoMinutesBase(identifier, rowOf) ??
    nemotronTranscribeMinutesBase(identifier, rowOf) ??
    addCaptionsNemotronMinutesBase(identifier, rowOf) ??
    wholeRequestQuoteOf(identifier)?.base(rowOf)
}

// ============================================================
// Types
// ============================================================

/**
 * Spend-surface facts the guard threads into a credit check. `billingContext`
 * (P14) may carry a workspace payer, which swaps the profile-derived gates
 * for the org entitlement grade — see `org-entitlements.ts`, including the
 * scope rule: only a path that actually reserves may thread a context.
 */
export interface CreditCheckSurface {
  webFreeMode?: boolean
  communityInstance?: boolean
  billingContext?: BillingContext
  /** The run's video parameters, when it generates video: judged against the
   *  free-credit video limits (`free-video-limits.ts`) under free-tier semantics. */
  video?: FreeVideoRequest
  /**
   * A covered step (`lib/covered-step.ts`): a pack already paid for it, so it
   * reserves and settles nothing. Only what refuses the MODEL is asked (an
   * admin's disable, the tier and free-video limits) — never a balance, an
   * allowance or a day's spend, which the pack's own charge was held to.
   */
  covered?: boolean
  /**
   * The run is the video step of a Video Remake job (`video-remake-child.ts`,
   * verified by the guard): the free-credit video limits are not asked of it.
   * Everything else is, as for any run: the admin's switch, the tier
   * restriction, the balance, the day's spend.
   */
  freeVideoLimitsLifted?: boolean
  /**
   * "First Remake on us" (migration 684): the cover a step of the account's
   * covered Video Remake run may draw on (`firstRemakeCoverAvailable`). It is
   * never in the pools, so the balance check counts it beside them for that
   * run's own steps only — as reserve_credits will let them draw on it.
   */
  firstRemakeCover?: number
}

export interface CreditCheckResult {
  allowed: boolean
  error?: string
  balance?: number
  required?: number
  dailyLimit?: number
  dailySpent?: number
  subscriptionCredits?: number
  topupCredits?: number
  watermark?: boolean
  /** App credits allowance shortage (only set when app run is blocked for free users) */
  appCreditsAllowance?: number
  /** Pool-aware web block (D1 v2): the free pool can't cover a payg web run —
   *  the guard answers with the subscription_required modal, not a 402. */
  subscriptionRequired?: boolean
  /** Set when the refusal is the free-credit video limits (the guard answers
   *  with its own code, so the client names the limit, not a balance), or the
   *  admin switch on the model's pricing row (`model_pricing.is_enabled`): a
   *  403 `model_disabled`, never a 402 — no purchase can lift it, and a 402
   *  reads as "out of credits" on every client. */
  code?: "free_video_limit" | "model_disabled"
}

export interface UserBalance {
  smartAnalysis?: boolean
  /** The free-credit video limits (`@nodaro/shared/free-video-limits`),
   *  present only when they apply to this account: it never paid. The editor,
   *  and any app on the SDK, locks the options the credit preflight would refuse. */
  freeVideoLimits?: FreeVideoLimits
  total: number
  subscription: number
  topup: number
  dailySpent: number
  dailyLimit: number | null
  monthlyAllocation: number
  /** Stored tier (billing identity). Kept for back-compat — display should use effectiveTier. */
  tier: string
  /** Derived tier: "payg" when stored-free with net lifetime top-ups > 0. */
  effectiveTier: string
  features: Record<string, unknown>
  periodEnd: string | null
  /** Credits earned for app usage (free tier only — earned by running flows) */
  appCreditsAllowance: number
  /**
   * Free signup grant state. 'withheld' means the account works but the grant
   * did not land — the client shows the activation path. Absent until the
   * gate's column exists (a dev deploy can run ahead of the migration).
   */
  freeGrantState?: FreeGrantState
  /**
   * Present only with `freeGrantState: 'withheld'`, when the withhold is for a
   * claim that showed no browser and no device and nothing else: the client
   * may say "free credits need a regular browser — reload", because a keyed
   * reload judges the account again. Never names a rule.
   */
  freeGrantNotice?: "browser_unmeasured"
  /**
   * Welcome-credits opt-in state. PRESENT only while the offer is switched on
   * (app_settings.welcome_offer_enabled) — absent means "no popup, no banner,
   * no block". `popupDue`: the popup should open by itself now (decided by
   * the server, `welcome-popup-rule.ts`). `popupSeen`: `!popupDue`, kept for
   * clients released before `popupDue`.
   * `consentPending`: the account was granted through the extension and still
   * owes the email consent — the web apps block creation until it is given.
   * `credits`: what a claim grants (the signup grant's own amount, the figure
   * the claim route answers with), so no client has to hard-code it.
   */
  welcomeOffer?: { popupDue: boolean; popupSeen: boolean; consentPending: boolean; credits: number }
  /** "First Remake on us" (ee/lib/first-remake-offer.ts): present only while
   *  the account never paid and has not used the offer — the Video Remake
   *  page offers only the runs it covers (`allowed`) while it is present. */
  firstRemakeOffer?: FirstRemakeOfferBalanceField
  /**
   * When the account's first generation completed (its earliest completed job
   * that is no step of another job, `ee/lib/first-generation.ts`), ISO-8601 UTC. `null`: none yet. ABSENT: not
   * known (the read failed) — never read absent as `null`, or a failed read
   * followed by a good one looks like a first generation happening now.
   */
  firstGenerationAt?: string | null
  /** Per-user deployment allowance in RAW credits; null when no allowance applies
   *  (no payer, or the caller IS the payer — which holds the real credits, not
   *  an allocation — or the figure was unavailable). NOT null merely because
   *  enforcement is off: the allowance is visible from the moment a payer
   *  exists (the ruling in `deployment-allowance-service.ts`), and refusing a
   *  run is a separate switch. Absent on mainline — `total` is never
   *  overloaded to mean this (D12).
   *
   *  `enforced` IS that separate switch (`allowanceEnforcementActive()`, i.e.
   *  `billing.allowances === "enforce"`). It travels because the browser has no
   *  other way to ask: `billing.allowances` is stripped from /config.js. A
   *  client that GATES a run must consult it — `remaining` is a display figure
   *  until it is true — while a client that only DISPLAYS the allowance ignores
   *  it. */
  allowance?: { granted: number; remaining: number; enforced: boolean } | null
  externalWallet?: { available: number | null }
}

export interface ReserveResult {
  routedRunToken?: string
  usageLogId: string
  creditsReserved: number
  watermark: boolean
  /**
   * The reserve was a replay of a hold made before: a SIDE hold's key
   * (`options.sideHold`, migration 554, with what that hold recorded so far in
   * `sideLedger`), or a job's once-per-job reservation (`options.oncePerJob`).
   */
  replayed?: boolean
  sideLedger?: unknown
}

export interface StorageLimitResult {
  allowed: boolean
  error?: string
  usedBytes: number
  limitBytes: number
}

/**
 * Pre-fetched profile shape for checkCreditsWithProfile.
 * Must include credit-related columns.
 */
export interface CreditProfile {
  tier?: string | null
  subscription_tier?: string | null
  /**
   * REQUIRED (not optional): the payg derivation needs it, and a producer
   * whose SELECT forgot the column must fail to compile — `?? 0` here would
   * silently deactivate payg (the exact regression the shared helper's
   * required-field shape exists to prevent).
   */
  lifetime_topup_credits: number
  subscription_credits?: number | null
  topup_credits?: number | null
  daily_spent_credits?: number | null
  last_daily_reset?: string | null
  app_credits_allowance?: number | null
}

/**
 * Pre-fetched profile shape for checkStorageLimitWithProfile.
 * Must include storage columns + the tier trio for the effective-tier
 * fallback (see CreditProfile.lifetime_topup_credits on why it's required).
 */
export interface StorageProfile {
  tier?: string | null
  subscription_tier?: string | null
  lifetime_topup_credits: number
  storage_used_bytes?: number | null
  storage_limit_bytes?: number | null
}

// ============================================================
// Errors
// ============================================================

// The class lives in a leaf module (price-not-configured.ts) so the routed
// pricing modules this one loads can throw it without importing it back.
import { PriceNotConfiguredError } from "./price-not-configured.js"
import { registeredRoutedNodeEstimators, type RoutedNodeEstimateArgs } from "./routed-node-estimators.js"
export { PriceNotConfiguredError }

// ============================================================
// Fallback Static Credit Costs (used when model_pricing table doesn't exist)
// ============================================================

/**
 * The base Remotion render, and the ladder above it.
 *
 * A 3D scene render is priced by FRAME SIZE (`@nodaro/shared`
 * `scene3d-render-pricing`): every frame that fit under the old 1920 px cap
 * keeps this flat price on the bare `render-video` id, and the two composites
 * below only ever describe frames the 2560 px cap newly made renderable. They
 * are DERIVED, never typed twice — repricing the base render moves the whole
 * ladder, which is the property a hand-written pair of numbers loses the first
 * time somebody edits one of them.
 */
const RENDER_VIDEO_BASE_CREDITS = 50

/**
 * ElevenLabs sound effects (Text to Audio) are priced by the length asked
 * for: BASE credits per whole second (the requested length rounded up, 1–30 s;
 * a request with no length is billed as 5 s). One row per second, derived
 * here from the shared id list so a row cannot be typed wrong — the migration
 * that seeds them (457) is value-checked against this table.
 */
const ELEVENLABS_SFX_CREDITS_PER_SECOND = 1
const ELEVENLABS_SFX_PER_SECOND_ROWS: Record<string, number> = Object.fromEntries(
  TEXT_TO_AUDIO_SFX_CREDIT_IDS.map((id, i) => [id, (i + 1) * ELEVENLABS_SFX_CREDITS_PER_SECOND]),
)

/**
 * Video Depth Anything (the Video Depth node's fal provider) is priced per
 * whole second of the input clip (decided 2026-11-03): BASE credits per second
 * of the probed length, rounded up, 1–300 s (the provider's cap; a longer clip
 * is refused before anything is reserved). fal bills the model by the second
 * of video with no minimum (providers/fal/pricing.ts), 20 credits a second at
 * CREDIT_BASE_USD. One row per second, `video-depth-anything:1s` … `:300s`,
 * derived from the very id a run reserves (`videoDepthCreditId`) so a row
 * cannot be typed wrong — the migration that seeds them (590) is value-checked
 * against this table. The bare row is the 300 s ceiling.
 */
const VIDEO_DEPTH_ANYTHING_CREDITS_PER_SECOND = 20
const VIDEO_DEPTH_ANYTHING_PER_SECOND_ROWS: Record<string, number> = Object.fromEntries(
  Array.from({ length: VIDEO_DEPTH_LIMITS.FAL_MAX_SECONDS }, (_, i) => [
    videoDepthCreditId("video-depth-anything", i + 1),
    (i + 1) * VIDEO_DEPTH_ANYTHING_CREDITS_PER_SECOND,
  ]),
)

/**
 * Depth Anything per frame (the Video Depth node's Replicate provider) is priced
 * per whole second of the input clip too (decided 2026-11-04): BASE credits per
 * second of the probed length, rounded up, 1–80 s (the provider's cap; a longer
 * clip is refused before anything is reserved). One row per second,
 * `depth-anything-frames:1s` … `:80s`, seeded by migration 595 and value-checked
 * against this table. The bare row is the 80 s price, repriced by the same
 * migration. No run reaches the older `:120s` and `:300s` rows, both past the
 * cap; they stay at the values migration 502 seeded.
 */
const DEPTH_ANYTHING_FRAMES_CREDITS_PER_SECOND = 2
const DEPTH_ANYTHING_FRAMES_PER_SECOND_ROWS: Record<string, number> = Object.fromEntries(
  Array.from({ length: VIDEO_DEPTH_LIMITS.REPLICATE_MAX_SECONDS }, (_, i) => [
    videoDepthCreditId("depth-anything-frames", i + 1),
    (i + 1) * DEPTH_ANYTHING_FRAMES_CREDITS_PER_SECOND,
  ]),
)

/**
 * Seedance 2.5 Extend's rate rows (decided 2026-11-12, @nodaro/render-rules
 * `seedance-extend-pricing.ts`): a run is charged per second of (source
 * seconds sent + seconds added), and the per-second rates (42.5 / 95 / 237.5,
 * and 387.5 at 4K since 2026-11-25) are not whole credits, so each resolution's row is the price of TWO seconds
 * and a run is the row × (sent + added) ÷ 2, rounded up once.
 * extend-price-rows.test.ts holds them to the seedance-2-5 reference-video
 * rate, so a reprice of the -ref rows fails it until these follow (with a
 * migration).
 */
const SEEDANCE_25_EXTEND_RATE_ROWS: Readonly<Record<string, number>> = {
  "seedance-2-5-extend:480p:per-2s": 85,
  "seedance-2-5-extend:720p:per-2s": 190,
  "seedance-2-5-extend:1080p:per-2s": 475,
  // 4K (decided 2026-11-25): two seconds of the 4K -ref rate.
  // Offered only on a source that is already 4K (short side 2160 or more).
  "seedance-2-5-extend:4k:per-2s": 775,
}

/**
 * Seedance 2.5 Flash Extend's rate rows (decided 2026-11-16): priced by the
 * same rule as Seedance 2.5 Extend's (the run's seconds sent and added, each
 * row the price of two seconds), at Seedance 2.5 Flash's own reference-video
 * rate — two seconds of its `seedance-2-5-flash:<N>s:<res>-ref` rate, rounded
 * up to a whole credit (57.5 → 58, 127.5 → 128). 480p and 720p only: Flash
 * renders no 1080p. extend-price-rows.test.ts holds them to the Flash -ref
 * rows, so a reprice of those fails it until these follow (with a migration).
 * No earlier per-length rows: no client was ever built naming one.
 */
const SEEDANCE_25_FLASH_EXTEND_RATE_ROWS: Readonly<Record<string, number>> = {
  "seedance-2-5-flash-extend:480p:per-2s": 58,
  "seedance-2-5-flash-extend:720p:per-2s": 128,
}

/**
 * HappyWan Extend's and HappyWan Prime Extend's rate rows (decided
 * 2026-12-10): priced by Seedance 2.5 Extend's rule (the run's seconds sent
 * and added, each row the price of two seconds ADDED), at each model's own
 * per-second rate (HappyWan 25 / 50 / 100 a second, kept when HappyWan's own
 * generation was repriced; Prime 50 / 100.5 / 201, raised on its own — both
 * decided 2026-12-10). Prime counts a second sent as 0.6 of a second added
 * (`SEEDANCE_EXTEND_SENT_SECOND_WEIGHT`); HappyWan bills both alike.
 */
const HAPPYWAN_EXTEND_RATE_ROWS: Readonly<Record<string, number>> = {
  "happywan-extend:480p:per-2s": 50,
  "happywan-extend:720p:per-2s": 100,
  "happywan-extend:1080p:per-2s": 200,
  "happywan-prime-extend:480p:per-2s": 100,
  "happywan-prime-extend:720p:per-2s": 201,
  "happywan-prime-extend:1080p:per-2s": 402,
  // 4K (decided 2026-12-19, migration 975): only on a source that is already
  // 4K (`seedanceExtend4kSourceProblem`), a second sent counting 0.608 of one
  // added (`SEEDANCE_EXTEND_SENT_SECOND_WEIGHT_AT`).
  "happywan-prime-extend:4k:per-2s": 733,
}

/**
 * Muse Video 2.0 Extend's rate row (decided 2026-12-20): Seedance 2.5
 * Extend's row shape, the price of two seconds ADDED at Muse Video 2.0's own
 * generation rate (15 a second at 720p, its only size). A second sent counts
 * as a second added (`MUSE_EXTEND_BILLS_SOURCE_SECONDS`, decided 2026-12-20),
 * so a run is this row × (its seconds sent + added) ÷ 2: 15 credits a second
 * of video sent and added.
 */
const MUSE_EXTEND_RATE_ROWS: Readonly<Record<string, number>> = {
  "muse-video-2-extend:720p:per-2s": 30,
}

/**
 * Seedance 2.6 Flash Extend's rate rows (decided 2026-12-21, lowered 2026-12-27; served only by a
 * route): Seedance 2.5 Flash Extend's rule — the run's seconds sent and added
 * — at Seedance 2.6 Flash's own reference-video rate per exact second (20.68
 * credits a second at 720p, 41.545 at 1080p). The rates are not whole
 * credits, so each row is the price of 2,000 seconds (`seedanceExtendRateSeconds`)
 * and a run is the row × its seconds ÷ 2,000, rounded up once: +8 s on a 10 s
 * tail at 720p is ceil(18 × 20.68) = 373. A run never bills under
 * ceil(5/3 × the seconds added) (`refVideoMinBilledSec`, in
 * `seedanceExtendUnits`). 720p and 1080p, the sizes Flash renders; the same
 * figures as Flash's reference-video rate rows below.
 */
const SEEDANCE_26_FLASH_EXTEND_RATE_ROWS: Readonly<Record<string, number>> = {
  "seedance-2-6-flash-extend:720p:per-2000s": 41360,
  "seedance-2-6-flash-extend:1080p:per-2000s": 83090,
}

/**
 * Seedance 2.5 Extend's earlier per-length rows, `seedance-2-5-extend:<N>s:<res>`
 * (N = each length the catalog offers, 4–30 s, at 480p / 720p / 1080p). No run
 * of ours is priced on them, but a client built on an earlier `@nodaro/shared`
 * still names one to quote a run (decided 2026-11-13): each is the MOST a run
 * of that length can cost — the whole 10-second window sent, its resolution's
 * rate row × (10 + N) ÷ 2, rounded up once — so such a quote is never below
 * the charge. Computed through the rule every lane prices a run with
 * (`seedanceExtendPrice`, the source not known), never typed; migration 643
 * sets the model_pricing rows to the same figures
 * (static-costs-match-migrations.test.ts).
 */
const SEEDANCE_25_EXTEND_FULL_WINDOW_ROWS: Readonly<Record<string, number>> = Object.fromEntries(
  (MODEL_CATALOG[SEEDANCE_EXTEND_SENT_PRICED_PROVIDER]?.durations ?? []).flatMap((seconds) =>
    // Only the resolutions those clients knew: 4K arrived after them (2026-11-25),
    // so no earlier client names a 4K per-length row.
    (MODEL_CATALOG[SEEDANCE_EXTEND_SENT_PRICED_PROVIDER]?.resolutions ?? []).filter((resolution) => resolution !== "4k").map((resolution) => {
      const price = seedanceExtendPrice({ provider: SEEDANCE_EXTEND_SENT_PRICED_PROVIDER, duration: seconds, resolution, sourcePictureSec: undefined })
      const rate = SEEDANCE_25_EXTEND_RATE_ROWS[price.rateId]
      if (rate === undefined) throw new Error(`Seedance 2.5 Extend: no rate row ${price.rateId}`)
      return [`${SEEDANCE_EXTEND_SENT_PRICED_PROVIDER}:${seconds}s:${resolution}`, quoteBaseCredits(rate, price.units)] as const
    }),
  ),
)

/**
 * Gemini Omni Flash 1.2 Extend's rows (decided 2026-11-17, @nodaro/render-rules
 * `gemini-omni-extend-pricing.ts`): 5 credits per second of the source sent
 * (at every resolution), and per second added 15 / 42 / 63 / 125 at 360p /
 * 720p / 1080p / 4K (decided 2026-11-17). A run is (sent × the first) + (added × its resolution's),
 * rounded up to the next 10 once, then marked up once; its whole-run quote id
 * (`geminiOmniExtendQuoteCreditId`) is priced from these same two rows
 * (whole-request-quotes.ts), so it has no rows of its own.
 * `extend-price-rows.test.ts` holds the rows to these figures and compares
 * every run they price with the provider figure recorded for it
 * (`falGeminiOmniExtendCostUsd`).
 */
const GEMINI_OMNI_EXTEND_RATE_ROWS: Readonly<Record<string, number>> = {
  "gemini-omni-flash-1-2-extend:source:per-second": 5,
  "gemini-omni-flash-1-2-extend:360p:per-second": 15,
  "gemini-omni-flash-1-2-extend:720p:per-second": 42,
  "gemini-omni-flash-1-2-extend:1080p:per-second": 63,
  "gemini-omni-flash-1-2-extend:4k:per-second": 125,
}

/**
 * Seedance 2.5 at 4K, per second (4–30 s): no reference video, and the `-ref`
 * rate of a run with one — added 2026-11-25 (KIE native 4K, released
 * 2026-11-19), the generation ladder's conversion ceil(rate × seconds / 4) × 10
 * of KIE's 251 / 155 cr/s. A const of its own so the 4K finish of a draft
 * ({@link SEEDANCE_25_HD_4K_ROWS}) is priced from these very rows.
 */
const SEEDANCE_25_4K_ROWS: Readonly<Record<string, number>> = {
  // 4K no video ref (/s) — added 2026-11-25 (KIE native 4K, released 2026-11-19)
  "seedance-2-5:4s:4k":    2510,
  "seedance-2-5:5s:4k":    3140,
  "seedance-2-5:6s:4k":    3770,
  "seedance-2-5:7s:4k":    4400,
  "seedance-2-5:8s:4k":    5020,
  "seedance-2-5:9s:4k":    5650,
  "seedance-2-5:10s:4k":   6280,
  "seedance-2-5:11s:4k":   6910,
  "seedance-2-5:12s:4k":   7530,
  "seedance-2-5:13s:4k":   8160,
  "seedance-2-5:14s:4k":   8790,
  "seedance-2-5:15s:4k":   9420,
  "seedance-2-5:16s:4k":   10040,
  "seedance-2-5:17s:4k":   10670,
  "seedance-2-5:18s:4k":   11300,
  "seedance-2-5:19s:4k":   11930,
  "seedance-2-5:20s:4k":   12550,
  "seedance-2-5:21s:4k":   13180,
  "seedance-2-5:22s:4k":   13810,
  "seedance-2-5:23s:4k":   14440,
  "seedance-2-5:24s:4k":   15060,
  "seedance-2-5:25s:4k":   15690,
  "seedance-2-5:26s:4k":   16320,
  "seedance-2-5:27s:4k":   16950,
  "seedance-2-5:28s:4k":   17570,
  "seedance-2-5:29s:4k":   18200,
  "seedance-2-5:30s:4k":   18830,
  // 4K with video ref (/s)
  "seedance-2-5:4s:4k-ref":   1550,
  "seedance-2-5:5s:4k-ref":   1940,
  "seedance-2-5:6s:4k-ref":   2330,
  "seedance-2-5:7s:4k-ref":   2720,
  "seedance-2-5:8s:4k-ref":   3100,
  "seedance-2-5:9s:4k-ref":   3490,
  "seedance-2-5:10s:4k-ref":  3880,
  "seedance-2-5:11s:4k-ref":  4270,
  "seedance-2-5:12s:4k-ref":  4650,
  "seedance-2-5:13s:4k-ref":  5040,
  "seedance-2-5:14s:4k-ref":  5430,
  "seedance-2-5:15s:4k-ref":  5820,
  "seedance-2-5:16s:4k-ref":  6200,
  "seedance-2-5:17s:4k-ref":  6590,
  "seedance-2-5:18s:4k-ref":  6980,
  "seedance-2-5:19s:4k-ref":  7370,
  "seedance-2-5:20s:4k-ref":  7750,
  "seedance-2-5:21s:4k-ref":  8140,
  "seedance-2-5:22s:4k-ref":  8530,
  "seedance-2-5:23s:4k-ref":  8920,
  "seedance-2-5:24s:4k-ref":  9300,
  "seedance-2-5:25s:4k-ref":  9690,
  "seedance-2-5:26s:4k-ref":  10080,
  "seedance-2-5:27s:4k-ref":  10470,
  "seedance-2-5:28s:4k-ref":  10850,
  "seedance-2-5:29s:4k-ref":  11240,
  "seedance-2-5:30s:4k-ref":  11630,
}

/**
 * Seedance 2.5 HD (from draft) at 4K (decided 2026-12-19): a draft's 4K finish
 * costs what a 4K generation of the same length costs — each
 * `seedance-2-5-hd:{N}s:4k[-ref]` row IS the generation's
 * `seedance-2-5:{N}s:4k[-ref]` row, derived here so the two cannot drift. As
 * at 1080p, a `-ref` row is the per-second rate of a draft made with a
 * reference video, billed on input + output seconds
 * (`seedanceDraftFinalizeRefBaseCredits`). Migration 980 seeds the same
 * figures (static-costs-match-migrations.test.ts).
 */
const SEEDANCE_25_HD_4K_ROWS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(SEEDANCE_25_4K_ROWS).map(([id, credits]) => [id.replace(/^seedance-2-5:/, `${SEEDANCE_DRAFT_FINALIZE_PROVIDER}:`), credits] as const),
)

export const STATIC_CREDIT_COSTS: Record<string, number> = composeRecord("STATIC_CREDIT_COSTS", {
  // Credits = ceil(kieCredits / 4) at 0% markup.
  // Markup % is configurable in admin settings (app_settings.cost_markup_percent).
  // Base entries = default/cheapest setting. Composite entries = specific setting.
  //
  // ── Image Generation ──
  "nano-banana": 10,
  "nano-banana-2": 20,             // (1K default)
  "nano-banana-2:2K": 50,
  "nano-banana-2:4K": 50,
  "nano-banana-2-lite": 10,        // 1K only, flat
  "nano-banana-2-1": 10,           // (1K default)
  "nano-banana-2-1:2K": 20,
  "nano-banana-2-1:4K": 30,
  "nano-banana-3": 20,             // (1K default)
  "nano-banana-3:2K": 22,
  "nano-banana-3:4K": 31,
  "nano-banana-3:8K": 61,
  "nano-banana-pro": 45,          // (1K/2K default)
  "nano-banana-pro:4K": 60,
  "flux": 13,                     // (1K default)
  "flux:2K": 20,
  "grok": 10,
  "grok-2": 10,                   // Grok Imagine Image 2.0 t2i ($0.02)
  "gpt-image": 10,                // (medium default)
  "gpt-image:high": 60,
  // GPT Image 2 — KIE 6/10/16 cr at 1K/2K/4K.
  "gpt-image-2": 15,              // 1K default
  "gpt-image-2:2K": 25,
  "gpt-image-2:4K": 40,
  // GPT Image 2.5 (Flare + Sunburst) — the same KIE rates.
  "gpt-image-2-5-flare": 15,            // 1K default
  "gpt-image-2-5-flare:2K": 25,
  "gpt-image-2-5-flare:4K": 40,
  "gpt-image-2-5-sunburst": 15,            // 1K default
  "gpt-image-2-5-sunburst:2K": 25,
  "gpt-image-2-5-sunburst:4K": 40,
  // GPT Image 2.6: Flare and Sunburst per quality, size and input image, and a
  // GIF by band of frames or an SVG by level (measured 2026-11-09 and
  // 2026-11-10, see gpt-image-2-6-pricing.ts), Economy flat at 1K.
  ...gptImage26StaticCosts(),
  // Economy's GIF runs on this flat row, UNMEASURED: KIE's Economy failed every
  // request when 2.6 shipped, so no GIF of it was ever billed. Measure a real
  // Economy GIF (each frame count it takes) and give it rows of its own before
  // the two Economy ids are switched back on at /admin/models (migration 611).
  "gpt-image-2-6-economy": 13,
  "gpt-image-2-6-economy-i2i": 13,
  "reference-sheet:assembly": 40, // Flat sheet-assembly fee; per-panel gen priced separately (bare provider key)
  "reference-sheet:assembly-motion": 60, // Flat FFmpeg-assembly fee for motion sheets; motion clips priced separately by the motion routes
  "imagen4": 20,
  "imagen4-fast": 10,
  "imagen4-ultra": 30,
  "qwen": 10,
  "seedream": 16,
  "seedream:high": 40,            // estimated (4K)
  "seedream-5-lite": 14,
  "seedream-5-lite:high": 50,     // estimated (4K)
  "seedream-5-pro": 18,           // (basic / 1K default)
  "seedream-5-pro:high": 60,      // high / 2K
  "seedream-5-flash": 10,         // 1K / 2K flat (KIE size lever, no composites)
  "muse-image-2": 2,              // 1K / 2K flat, references free (served only by a route, decided 2026-12-21)
  // MiniMax H3 Image: by size (1K and 2K the same) and, on an edit, by
  // reference image, both ids (see minimax-h3-image-pricing.ts).
  ...minimaxH3ImageStaticCosts(),
  // Seedream 5.5: per size, and an edit per input image too (seedream-5-5-pricing.ts).
  ...seedream55StaticCosts(),
  // Kling Image 4.0: by size, by input item and, for a set, by image, both
  // ids (see kling-image-4-pricing.ts).
  ...klingImage4StaticCosts(),
  "flux-flex": 35,                // (1K default)
  "flux-flex:2K": 60,
  "z-image": 2,
  "flux-kontext": 13,
  "flux-kontext-max": 25,
  // FLUX 3 Klein: per size alone, the same on both ids (flux-3-klein-pricing.ts).
  ...flux3KleinStaticCosts(),
  // Ideogram 4.6 Dev: per size alone, the same on both ids (ideogram-4-6-dev-pricing.ts).
  ...ideogram46DevStaticCosts(),
  // ── Replicate "Open" (uncensored) — run direct via Replicate, not KIE ──
  // Base rows (representative default-resolution 0-ref) — for admin display and
  // single-node runs where no :MP:ref composite is available yet.
  // Per-MP×ref composites are spread below via FLUX2_STATIC.
  // DERIVED from the same formula as the composites below, at each model's
  // default resolution — never hand-written. These were literals (1/3/7) that
  // the x10 re-denomination hand-multiplied to 10/30/70, which amplified the
  // rounding error they already carried at the old coarse credit scale: the
  // formula and migration 288's DB rows both say 3/23/70 for these exact
  // defaults. Deriving keeps the fallback honest through any future reprice.
  "flux-2-klein": flux2BaseCredits("flux-2-klein", 1, 0),  // default 1MP 0ref — BFL Flux 2 9B Klein via Replicate
  "kontext-multi": 30,            // multi-image-kontext-pro via Replicate
  "flux-fill": 30,                // FLUX Fill Pro (masked inpainting) via Replicate
  "flux-2-pro": flux2BaseCredits("flux-2-pro", 2, 0),      // default 2MP 0ref — BFL Flux 2 Pro via Replicate
  "flux-2-max": flux2BaseCredits("flux-2-max", 2, 0),      // default 2MP 0ref — BFL Flux 2 Max via Replicate
  // Full per-MP×ref grid for Flux 2 family (108 entries, see flux2BaseCredits formula).
  // Identifier format: `<model>:<mp>MP:<n>ref` (mp ∈ {0.5,1,2,4}, n ∈ 0..8).
  ...FLUX2_STATIC,
  // AI Avatar (HeyGen) — 42 duration-bucketed reserve holds (2 engines × 3 resolutions × 7 buckets (30/60/120/240/360/600/900s)).
  // Format: `heygen-<engine>:<resolution>:<bucketSec>s`  e.g. `heygen-avatar-iv:720p:60s`.
  // Hold; actual charge metered at commit, surplus refunded.
  ...AI_AVATAR_STATIC,
  // Cinematic Avatar (HeyGen) — 24 exact-duration reserve holds (2 resolutions × 12 durations 4..15s).
  // Format: `cinematic-avatar:<resolution>:<durationSec>s`  e.g. `cinematic-avatar:720p:10s`.
  // Hold; actual charge metered at commit, surplus refunded.
  // Rate is an UNCONFIRMED estimate — confirm via a paid run per audit-credits ship-gate.
  ...CINEMATIC_STATIC,
  // ── Video Analysis (Gemini vision, duration-bucketed) — PROVISIONAL (Task 18a) ──
  // Node-type bare = estimate fallback ONLY (STATIC_CREDIT_COSTS[node.type] in
  // estimateWorkflowCredits; never reserved). Pinned to the DEFAULT tier
  // model's 10-min ceiling (gemini-3.1-pro @ 600s = 11). Per-model bares +
  // per-model duration composites are read from the shared table above
  // (VIDEO_ANALYSIS_STATIC); see that block for the PROVISIONAL/Gate-0.5 (18b)
  // reconciliation note.
  // The MAX of the whole table, not the default tier at the ceiling bucket: the
  // default (pro) tops out at 120 while `mixed` reaches 200, so "default model,
  // longest video" is itself an under-quote. This id is the unknown-model AND
  // unknown-duration fallback, so it has to bound every row — it feeds a pre-run
  // balance gate, and a gate that under-quotes protects nothing. Pinned by
  // `video-analysis-catalog-sync.test.ts` and written by migration 277.
  "video-analysis": Math.max(...Object.values(VIDEO_ANALYSIS_BUCKET_CREDITS)),
  ...VIDEO_ANALYSIS_STATIC,
  ...SMART_SHORT_PRICES,
  // ── Video Audit ("AI Audit") — duration-bucketed, two families (analysis
  // wired vs auto-run). See VIDEO_AUDIT_STATIC above; values are the
  // precomputed VIDEO_AUDIT_BUCKET_CREDITS table in @nodaro/shared, written to
  // model_pricing by migration 302.
  ...VIDEO_AUDIT_STATIC,
  // ── Edit Plan (podcast editing) — FINALIZED (see the EDIT_PLAN_STATIC
  // block above). The bare `edit-plan` id plus one rate and one flat row per
  // mode × tier (migration 484); every `:<N>m` id is priced from those two
  // rows (`editPlanMinutesBase`), never stored. The DB rows win at runtime.
  ...EDIT_PLAN_STATIC,
  // ── Camera Switch (podcast B5) — FLAT per run (decided 2026-10-03):
  // deterministic code plus a length probe per camera, no model. A clips
  // fan-out runs it once per clip. Written to model_pricing by migration 448.
  [CAMERA_SWITCH_CREDIT_ID]: 10,
  "flux-lora-character": 20,      // flux-dev-lora inference via Replicate. Internal-only id selected by payload-builder when a single trained @character is mentioned.
  "character-lora-training": 1500, // Replicate ostris/flux-dev-lora-trainer (1000 steps, one-shot). Refunded by webhook on failure/cancel.
  // ── Image Editing ──
  "recraft-upscale": 2,
  "recraft-remove-bg": 3,
  "nano-banana-edit": 10,
  "topaz-image-upscale": 25,      // (2K default)
  "topaz-image-upscale:4K": 50,
  "topaz-image-upscale:8K": 100,
  // Nodaro Image Upscale — by the OUTPUT's total pixels (@nodaro/render-rules
  // nodaro-image-upscale-pricing.ts, written to model_pricing by migration 627).
  // The bare id is the hold when the image's size cannot be read before the
  // run (the top tier's price), settled to the delivered output's tier.
  "nodaro-image-upscale:2K": 4,         // output up to 4,194,304 px (2048²)
  "nodaro-image-upscale:4K": 10,        // up to 16,777,216 px (4096²)
  "nodaro-image-upscale:8K": 30,        // up to 67,108,864 px (8192²)
  "nodaro-image-upscale": 30,           // the hold
  // Nano Banana 3 Upscale — by its target size (`targetResolution`, 2K by
  // default), the same as Nano Banana 3's own rows at those sizes (decided
  // 2026-12-19). Written to model_pricing by migration 981.
  "nano-banana-3-upscale": 22,          // 2K default
  "nano-banana-3-upscale:4K": 31,
  "nano-banana-3-upscale:8K": 61,
  // Grok Imagine 2 task-chained ops (prior grok-2 task_id, not an image URL)
  "grok-2-edit": 10,
  "grok-2-i2i": 10, // segment(free) + edit chain — same provider cost as t2i              // prompt/region edit ($0.02)
  "grok-2-segment": 0,            // segment map is FREE upstream
  // ── Image-to-Image ──
  "flux-i2i": 60,                 // (1K default)
  "flux-i2i:2K": 60,
  "flux-pro-i2i": 13,             // (1K default)
  "flux-pro-i2i:2K": 20,
  "grok-i2i": 10,
  "gpt-image-i2i": 10,            // (medium default)
  "gpt-image-i2i:high": 60,
  "gpt-image-2-i2i": 15,          // 1K default
  "gpt-image-2-i2i:2K": 25,
  "gpt-image-2-i2i:4K": 40,
  // GPT Image 2.5 i2i — same ladder as the t2i siblings.
  "gpt-image-2-5-flare-i2i": 15,             // 1K default
  "gpt-image-2-5-flare-i2i:2K": 25,
  "gpt-image-2-5-flare-i2i:4K": 40,
  "gpt-image-2-5-sunburst-i2i": 15,             // 1K default
  "gpt-image-2-5-sunburst-i2i:2K": 25,
  "gpt-image-2-5-sunburst-i2i:4K": 40,
  "ideogram-edit": 45,            // (BALANCED default)
  "ideogram-edit:TURBO": 30,
  "ideogram-edit:QUALITY": 60,
  "ideogram-remix": 45,           // (BALANCED default)
  "ideogram-remix:TURBO": 30,
  "ideogram-remix:QUALITY": 60,
  "ideogram-v3": 18,              // (BALANCED default)
  "ideogram-v3:TURBO": 18,
  "ideogram-v3:QUALITY": 18,
  "qwen-i2i": 10,
  "qwen-edit": 13,
  "seedream-edit": 16,
  "seedream-edit:high": 40,       // estimated (4K)
  "seedream-5-lite-i2i": 14,
  "seedream-5-lite-i2i:high": 50, // estimated (4K)
  "seedream-5-pro-i2i": 19,       // (basic / 1K default)
  "seedream-5-pro-i2i:high": 60,  // high / 2K
  "seedream-5-flash-i2i": 10,     // 1K / 2K flat (KIE size lever, no composites)
  "muse-image-2-i2i": 2,          // 1K / 2K flat, input images free (served only by a route, decided 2026-12-21)
  // ── Video Generation (I2V / T2V) ──
  "minimax": 150,                 // (6s, 1080p)
  // `veo3` (VEO 3.1 Quality) and `veo3.1` (VEO 3.1 Fast) were retired by KIE on
  // 2026-12-09: their ids are priced as veo3_lite (RETIRED_VIDEO_PROVIDERS).
  "veo3_lite": 75,               // (VEO 3.1 Lite @ 720p)
  "veo3_lite:1080p": 90,         // (VEO 3.1 Lite @ 1080p)
  // Direct-4K generation (base 1080p → chained get-4k-video). Base cost, NO markup
  // (admin panel applies markup). KIE: ceil(KIE_cr/4). docs.kie.ai VEO 3.1 4K.
  "veo3_lite:4k": 380,           // (VEO 3.1 Lite @ 4K)
  // Kling 2.5 Turbo Pro, Kling 2.6, Kling AI Avatar (and Pro), Kling 3 Omni:
  // every row, from the providers' rates (kling-pricing.ts).
  ...klingStaticCosts(),
  // ── Kling 3.0 (KIE kling-3.0/video) ──
  //    ONE ROW PER SECOND across 3-15s at each mode — std (720p), pro (1080p),
  //    4K — each with an `:audio` twin (the native-audio switch is
  //    cost-affecting, AUDIO_ADDON_PROVIDERS): credits = KIE cr/s × seconds ×
  //    2.5, rounded UP to the next 10 (the per-second ladder rule). KIE cr/s
  //    (kie.ai/kling-3-0, read 2026-12-02; a 5s 1080p run without audio billed
  //    101): 15.1 / 20.2 / 75.5 without audio, 22.7 / 30.2 / 75.5 with it. The
  //    mode is kling3PricedResolution's (the run's `mode`, else its
  //    resolution). The bare id is the DEFAULT render (5s 1080p with audio).
  //    Machine-generated with its seed migration (`*_kling_3_reprice.sql`) —
  //    never edit one value by hand.
  "kling-3.0": 380,               // (5s 1080p with audio, the default render)
  "kling-3.0:3s:720p": 120, "kling-3.0:4s:720p": 160, "kling-3.0:5s:720p": 190, "kling-3.0:6s:720p": 230, "kling-3.0:7s:720p": 270,
  "kling-3.0:8s:720p": 310, "kling-3.0:9s:720p": 340, "kling-3.0:10s:720p": 380, "kling-3.0:11s:720p": 420, "kling-3.0:12s:720p": 460,
  "kling-3.0:13s:720p": 500, "kling-3.0:14s:720p": 530, "kling-3.0:15s:720p": 570,
  "kling-3.0:3s:720p:audio": 180, "kling-3.0:4s:720p:audio": 230, "kling-3.0:5s:720p:audio": 290, "kling-3.0:6s:720p:audio": 350, "kling-3.0:7s:720p:audio": 400,
  "kling-3.0:8s:720p:audio": 460, "kling-3.0:9s:720p:audio": 520, "kling-3.0:10s:720p:audio": 570, "kling-3.0:11s:720p:audio": 630, "kling-3.0:12s:720p:audio": 690,
  "kling-3.0:13s:720p:audio": 740, "kling-3.0:14s:720p:audio": 800, "kling-3.0:15s:720p:audio": 860,
  "kling-3.0:3s:1080p": 160, "kling-3.0:4s:1080p": 210, "kling-3.0:5s:1080p": 260, "kling-3.0:6s:1080p": 310, "kling-3.0:7s:1080p": 360,
  "kling-3.0:8s:1080p": 410, "kling-3.0:9s:1080p": 460, "kling-3.0:10s:1080p": 510, "kling-3.0:11s:1080p": 560, "kling-3.0:12s:1080p": 610,
  "kling-3.0:13s:1080p": 660, "kling-3.0:14s:1080p": 710, "kling-3.0:15s:1080p": 760,
  "kling-3.0:3s:1080p:audio": 230, "kling-3.0:4s:1080p:audio": 310, "kling-3.0:5s:1080p:audio": 380, "kling-3.0:6s:1080p:audio": 460, "kling-3.0:7s:1080p:audio": 530,
  "kling-3.0:8s:1080p:audio": 610, "kling-3.0:9s:1080p:audio": 680, "kling-3.0:10s:1080p:audio": 760, "kling-3.0:11s:1080p:audio": 840, "kling-3.0:12s:1080p:audio": 910,
  "kling-3.0:13s:1080p:audio": 990, "kling-3.0:14s:1080p:audio": 1060, "kling-3.0:15s:1080p:audio": 1140,
  "kling-3.0:3s:4k": 570, "kling-3.0:4s:4k": 760, "kling-3.0:5s:4k": 950, "kling-3.0:6s:4k": 1140, "kling-3.0:7s:4k": 1330,
  "kling-3.0:8s:4k": 1510, "kling-3.0:9s:4k": 1700, "kling-3.0:10s:4k": 1890, "kling-3.0:11s:4k": 2080, "kling-3.0:12s:4k": 2270,
  "kling-3.0:13s:4k": 2460, "kling-3.0:14s:4k": 2650, "kling-3.0:15s:4k": 2840,
  "kling-3.0:3s:4k:audio": 570, "kling-3.0:4s:4k:audio": 760, "kling-3.0:5s:4k:audio": 950, "kling-3.0:6s:4k:audio": 1140, "kling-3.0:7s:4k:audio": 1330,
  "kling-3.0:8s:4k:audio": 1510, "kling-3.0:9s:4k:audio": 1700, "kling-3.0:10s:4k:audio": 1890, "kling-3.0:11s:4k:audio": 2080, "kling-3.0:12s:4k:audio": 2270,
  "kling-3.0:13s:4k:audio": 2460, "kling-3.0:14s:4k:audio": 2650, "kling-3.0:15s:4k:audio": 2840,
  // Grok Imagine, from text (`grok`) or an image (`grok-i2v`): one row per clip
  // it renders, length (6 or 10 s) x size. A run that names no size is priced at
  // the one it renders (grokImagineResolution: text 720p, image 480p).
  "grok-i2v:6s:480p": 40, "grok-i2v:6s:720p": 70, "grok-i2v:6s:1080p": 120,
  "grok-i2v:10s:480p": 60, "grok-i2v:10s:720p": 120, "grok-i2v:10s:1080p": 200,
  // The ids without a size (saved work, older clients): an image run that names none, 480p.
  // A 15 s request renders the longest clip offered, 10 s.
  "grok-i2v": 40, "grok-i2v:6s": 40, "grok-i2v:10s": 60, "grok-i2v:15s": 60,
  // ── Grok Imagine Video 1.5 (KIE) — per-second billing at 480p / 720p / 1080p. ──
  // KIE 2.4 / 4.5 / 8 cr/s, with no per-image or per-frame part (repriced
  // 2026-11-11 to KIE's current rates; the in-between frames are free).
  // credits = ceil(KIE_rate × seconds / 4) × 10, one row per second. The bare id
  // is the 8s @480p row (KIE's default render).
  "grok-imagine-video-1.5": 50,
  // 480p (KIE 2.4 cr/s)
  "grok-imagine-video-1.5:1s:480p": 10,
  "grok-imagine-video-1.5:2s:480p": 20,
  "grok-imagine-video-1.5:3s:480p": 20,
  "grok-imagine-video-1.5:4s:480p": 30,
  "grok-imagine-video-1.5:5s:480p": 30,
  "grok-imagine-video-1.5:6s:480p": 40,
  "grok-imagine-video-1.5:7s:480p": 50,
  "grok-imagine-video-1.5:8s:480p": 50,
  "grok-imagine-video-1.5:9s:480p": 60,
  "grok-imagine-video-1.5:10s:480p": 60,
  "grok-imagine-video-1.5:11s:480p": 70,
  "grok-imagine-video-1.5:12s:480p": 80,
  "grok-imagine-video-1.5:13s:480p": 80,
  "grok-imagine-video-1.5:14s:480p": 90,
  "grok-imagine-video-1.5:15s:480p": 90,
  // 720p (KIE 4.5 cr/s)
  "grok-imagine-video-1.5:1s:720p": 20,
  "grok-imagine-video-1.5:2s:720p": 30,
  "grok-imagine-video-1.5:3s:720p": 40,
  "grok-imagine-video-1.5:4s:720p": 50,
  "grok-imagine-video-1.5:5s:720p": 60,
  "grok-imagine-video-1.5:6s:720p": 70,
  "grok-imagine-video-1.5:7s:720p": 80,
  "grok-imagine-video-1.5:8s:720p": 90,
  "grok-imagine-video-1.5:9s:720p": 110,
  "grok-imagine-video-1.5:10s:720p": 120,
  "grok-imagine-video-1.5:11s:720p": 130,
  "grok-imagine-video-1.5:12s:720p": 140,
  "grok-imagine-video-1.5:13s:720p": 150,
  "grok-imagine-video-1.5:14s:720p": 160,
  "grok-imagine-video-1.5:15s:720p": 170,
  // 1080p (KIE 8 cr/s)
  "grok-imagine-video-1.5:1s:1080p": 20,
  "grok-imagine-video-1.5:2s:1080p": 40,
  "grok-imagine-video-1.5:3s:1080p": 60,
  "grok-imagine-video-1.5:4s:1080p": 80,
  "grok-imagine-video-1.5:5s:1080p": 100,
  "grok-imagine-video-1.5:6s:1080p": 120,
  "grok-imagine-video-1.5:7s:1080p": 140,
  "grok-imagine-video-1.5:8s:1080p": 160,
  "grok-imagine-video-1.5:9s:1080p": 180,
  "grok-imagine-video-1.5:10s:1080p": 200,
  "grok-imagine-video-1.5:11s:1080p": 220,
  "grok-imagine-video-1.5:12s:1080p": 240,
  "grok-imagine-video-1.5:13s:1080p": 260,
  "grok-imagine-video-1.5:14s:1080p": 280,
  "grok-imagine-video-1.5:15s:1080p": 300,
  // ── Seedance 2.0 — per-second billing, resolution × video-ref dimensions ──
  // One row a second, 4-15s, on this model, Fast and Mini alike (decided 2026-12-25).
  // Bare id: the run that names no lever, 8s at 720p with no reference video
  "seedance-2": 820,
  // 480p no video ref (/s)
  "seedance-2:4s:480p": 190,
  "seedance-2:5s:480p": 240,
  "seedance-2:6s:480p": 290,
  "seedance-2:7s:480p": 340,
  "seedance-2:8s:480p": 380,
  "seedance-2:9s:480p": 430,
  "seedance-2:10s:480p": 480,
  "seedance-2:11s:480p": 530,
  "seedance-2:12s:480p": 570,
  "seedance-2:13s:480p": 620,
  "seedance-2:14s:480p": 670,
  "seedance-2:15s:480p": 720,
  // 480p with video ref (/s)
  "seedance-2:4s:480p-ref": 120,
  "seedance-2:5s:480p-ref": 150,
  "seedance-2:6s:480p-ref": 180,
  "seedance-2:7s:480p-ref": 210,
  "seedance-2:8s:480p-ref": 230,
  "seedance-2:9s:480p-ref": 260,
  "seedance-2:10s:480p-ref": 290,
  "seedance-2:11s:480p-ref": 320,
  "seedance-2:12s:480p-ref": 350,
  "seedance-2:13s:480p-ref": 380,
  "seedance-2:14s:480p-ref": 410,
  "seedance-2:15s:480p-ref": 440,
  // 720p no video ref (/s)
  "seedance-2:4s:720p": 410,
  "seedance-2:5s:720p": 520,
  "seedance-2:6s:720p": 620,
  "seedance-2:7s:720p": 720,
  "seedance-2:8s:720p": 820,
  "seedance-2:9s:720p": 930,
  "seedance-2:10s:720p": 1030,
  "seedance-2:11s:720p": 1130,
  "seedance-2:12s:720p": 1230,
  "seedance-2:13s:720p": 1340,
  "seedance-2:14s:720p": 1440,
  "seedance-2:15s:720p": 1540,
  // 720p with video ref (/s)
  "seedance-2:4s:720p-ref": 250,
  "seedance-2:5s:720p-ref": 320,
  "seedance-2:6s:720p-ref": 380,
  "seedance-2:7s:720p-ref": 440,
  "seedance-2:8s:720p-ref": 500,
  "seedance-2:9s:720p-ref": 570,
  "seedance-2:10s:720p-ref": 630,
  "seedance-2:11s:720p-ref": 690,
  "seedance-2:12s:720p-ref": 750,
  "seedance-2:13s:720p-ref": 820,
  "seedance-2:14s:720p-ref": 880,
  "seedance-2:15s:720p-ref": 940,
  // 1080p — authoritative KIE rate is /s (no video) / 62 (with video)
  // ~2.49× the 720p rate (the original 1.5× estimate under-billed ~40%; KIE pricing
  // page verified 2026-06-25).
  "seedance-2:4s:1080p":  1020,
  "seedance-2:5s:1080p": 1280,
  "seedance-2:6s:1080p": 1530,
  "seedance-2:7s:1080p": 1790,
  "seedance-2:8s:1080p":  2040,
  "seedance-2:9s:1080p": 2300,
  "seedance-2:10s:1080p": 2550,
  "seedance-2:11s:1080p": 2810,
  "seedance-2:12s:1080p":  3060,
  "seedance-2:13s:1080p": 3320,
  "seedance-2:14s:1080p": 3570,
  "seedance-2:15s:1080p":  3830,   // → ceil
  // 1080p with video ref (/s)
  "seedance-2:4s:1080p-ref":   620,
  "seedance-2:5s:1080p-ref": 780,
  "seedance-2:6s:1080p-ref": 930,
  "seedance-2:7s:1080p-ref": 1090,
  "seedance-2:8s:1080p-ref":  1240,
  "seedance-2:9s:1080p-ref": 1400,
  "seedance-2:10s:1080p-ref": 1550,
  "seedance-2:11s:1080p-ref": 1710,
  "seedance-2:12s:1080p-ref":  1860,
  "seedance-2:13s:1080p-ref": 2020,
  "seedance-2:14s:1080p-ref": 2170,
  "seedance-2:15s:1080p-ref":  2330, // → ceil
  // 4K (/s no video / 128 with video) — full seedance-2 only.
  "seedance-2:4s:4k": 2080,
  "seedance-2:5s:4k": 2600,
  "seedance-2:6s:4k": 3120,
  "seedance-2:7s:4k": 3640,
  "seedance-2:8s:4k": 4160,
  "seedance-2:9s:4k": 4680,
  "seedance-2:10s:4k": 5200,
  "seedance-2:11s:4k": 5720,
  "seedance-2:12s:4k": 6240,
  "seedance-2:13s:4k": 6760,
  "seedance-2:14s:4k": 7280,
  "seedance-2:15s:4k": 7800,
  "seedance-2:4s:4k-ref": 1280,
  "seedance-2:5s:4k-ref": 1600,
  "seedance-2:6s:4k-ref": 1920,
  "seedance-2:7s:4k-ref": 2240,
  "seedance-2:8s:4k-ref": 2560,
  "seedance-2:9s:4k-ref": 2880,
  "seedance-2:10s:4k-ref": 3200,
  "seedance-2:11s:4k-ref": 3520,
  "seedance-2:12s:4k-ref": 3840,
  "seedance-2:13s:4k-ref": 4160,
  "seedance-2:14s:4k-ref": 4480,
  "seedance-2:15s:4k-ref": 4800,
  // ── Seedance 2.0 Fast — same matrix, lower rates ──
  "seedance-2-fast": 500,
  // 480p no video ref (/s)
  "seedance-2-fast:4s:480p": 120,
  "seedance-2-fast:5s:480p": 150,
  "seedance-2-fast:6s:480p": 180,
  "seedance-2-fast:7s:480p": 210,
  "seedance-2-fast:8s:480p": 240,
  "seedance-2-fast:9s:480p": 270,
  "seedance-2-fast:10s:480p": 300,
  "seedance-2-fast:11s:480p": 330,
  "seedance-2-fast:12s:480p": 360,
  "seedance-2-fast:13s:480p": 390,
  "seedance-2-fast:14s:480p": 410,
  "seedance-2-fast:15s:480p": 440,
  // 480p with video ref (/s)
  "seedance-2-fast:4s:480p-ref": 70,
  "seedance-2-fast:5s:480p-ref": 90,
  "seedance-2-fast:6s:480p-ref": 110,
  "seedance-2-fast:7s:480p-ref": 120,
  "seedance-2-fast:8s:480p-ref": 140,
  "seedance-2-fast:9s:480p-ref": 160,
  "seedance-2-fast:10s:480p-ref": 170,
  "seedance-2-fast:11s:480p-ref": 190,
  "seedance-2-fast:12s:480p-ref": 210,
  "seedance-2-fast:13s:480p-ref": 230,
  "seedance-2-fast:14s:480p-ref": 240,
  "seedance-2-fast:15s:480p-ref": 260,
  // 720p no video ref (/s)
  "seedance-2-fast:4s:720p": 250,
  "seedance-2-fast:5s:720p": 310,
  "seedance-2-fast:6s:720p": 380,
  "seedance-2-fast:7s:720p": 440,
  "seedance-2-fast:8s:720p": 500,
  "seedance-2-fast:9s:720p": 560,
  "seedance-2-fast:10s:720p": 620,
  "seedance-2-fast:11s:720p": 690,
  "seedance-2-fast:12s:720p": 750,
  "seedance-2-fast:13s:720p": 810,
  "seedance-2-fast:14s:720p": 870,
  "seedance-2-fast:15s:720p": 930,
  // 720p with video ref (/s)
  "seedance-2-fast:4s:720p-ref": 150,
  "seedance-2-fast:5s:720p-ref": 190,
  "seedance-2-fast:6s:720p-ref": 230,
  "seedance-2-fast:7s:720p-ref": 270,
  "seedance-2-fast:8s:720p-ref": 300,
  "seedance-2-fast:9s:720p-ref": 340,
  "seedance-2-fast:10s:720p-ref": 380,
  "seedance-2-fast:11s:720p-ref": 420,
  "seedance-2-fast:12s:720p-ref": 450,
  "seedance-2-fast:13s:720p-ref": 490,
  "seedance-2-fast:14s:720p-ref": 530,
  "seedance-2-fast:15s:720p-ref": 570,
  // The price of 2,000 seconds: 29.25 a second at 480p and 62 at 720p, 17 and
  // 37.5 with a reference video. A run priced by the second (a reference
  // video's seconds with its own, Generate Video Pro, Edit Video Pro) reads its
  // rate here (`videoSecondRateRow`), since the rows above are rounded up.
  "seedance-2-fast:480p:per-2000s": 58500,
  "seedance-2-fast:480p-ref:per-2000s": 34000,
  "seedance-2-fast:720p:per-2000s": 124000,
  "seedance-2-fast:720p-ref:per-2000s": 75000,
  // NOTE: seedance-2-fast has NO 1080p tier — KIE sells it at 480p/720p only
  // (verified KIE pricing page 2026-06-25, 4 SKUs). The full seedance-2 has 1080p/4K.
  // ── Seedance 2.0 Mini — budget tier, 480p/720p only, per-second × video-ref ──
  // Bare id: 8s at 720p with no reference video
  "seedance-2-mini": 170,
  // 480p no video ref (/s)
  "seedance-2-mini:4s:480p": 40,
  "seedance-2-mini:5s:480p": 50,
  "seedance-2-mini:6s:480p": 60,
  "seedance-2-mini:7s:480p": 70,
  "seedance-2-mini:8s:480p": 80,
  "seedance-2-mini:9s:480p": 90,
  "seedance-2-mini:10s:480p": 100,
  "seedance-2-mini:11s:480p": 110,
  "seedance-2-mini:12s:480p": 120,
  "seedance-2-mini:13s:480p": 130,
  "seedance-2-mini:14s:480p": 140,
  "seedance-2-mini:15s:480p": 150,
  // 480p with video ref (/s)
  "seedance-2-mini:4s:480p-ref": 30,
  "seedance-2-mini:5s:480p-ref": 30,
  "seedance-2-mini:6s:480p-ref": 40,
  "seedance-2-mini:7s:480p-ref": 50,
  "seedance-2-mini:8s:480p-ref": 50,
  "seedance-2-mini:9s:480p-ref": 60,
  "seedance-2-mini:10s:480p-ref": 60,
  "seedance-2-mini:11s:480p-ref": 70,
  "seedance-2-mini:12s:480p-ref": 80,
  "seedance-2-mini:13s:480p-ref": 80,
  "seedance-2-mini:14s:480p-ref": 90,
  "seedance-2-mini:15s:480p-ref": 90,
  // 720p no video ref (/s)
  "seedance-2-mini:4s:720p": 90,
  "seedance-2-mini:5s:720p": 110,
  "seedance-2-mini:6s:720p": 130,
  "seedance-2-mini:7s:720p": 150,
  "seedance-2-mini:8s:720p": 170,
  "seedance-2-mini:9s:720p": 190,
  "seedance-2-mini:10s:720p": 210,
  "seedance-2-mini:11s:720p": 230,
  "seedance-2-mini:12s:720p": 250,
  "seedance-2-mini:13s:720p": 270,
  "seedance-2-mini:14s:720p": 290,
  "seedance-2-mini:15s:720p": 310,
  // 720p with video ref (/s)
  "seedance-2-mini:4s:720p-ref": 50,
  "seedance-2-mini:5s:720p-ref": 70,
  "seedance-2-mini:6s:720p-ref": 80,
  "seedance-2-mini:7s:720p-ref": 90,
  "seedance-2-mini:8s:720p-ref": 100,
  "seedance-2-mini:9s:720p-ref": 120,
  "seedance-2-mini:10s:720p-ref": 130,
  "seedance-2-mini:11s:720p-ref": 140,
  "seedance-2-mini:12s:720p-ref": 150,
  "seedance-2-mini:13s:720p-ref": 170,
  "seedance-2-mini:14s:720p-ref": 180,
  "seedance-2-mini:15s:720p-ref": 190,
  // The price of 2,000 seconds, as on Fast: 9.5 a second at 480p and 20.5 at
  // 720p, 6 and 12.5 with a reference video.
  "seedance-2-mini:480p:per-2000s": 19000,
  "seedance-2-mini:480p-ref:per-2000s": 12000,
  "seedance-2-mini:720p:per-2000s": 41000,
  "seedance-2-mini:720p-ref:per-2000s": 25000,
  // ── Seedance 2.5 — per-second billing, resolution × video-ref, 4-30s ──
  // KIE rates (kie.ai/model/bytedance/seedance-2-5, 2026-08-08), KIE cr/s:
  //   480p 28 no-video-ref / 17 with-video-ref; 720p 63 / 38; 1080p 158 / 95;
  //   4K 251 / 155 (1080p tier added 2026-08-17, at these rates since
  //   2026-11-04; native 4K added 2026-11-25, probe-verified 2026-11-22).
  // Nodaro = ceil(rate x duration / 4) x 10 — the same credit conversion the
  // rest of the Seedance 2 family and minimax-h3 use. The 480p, 720p and
  // 1080p no-video-ref rows (and the bare id) are a fixed price list since
  // migration 913, no longer derived from these rates.
  //
  // ONE TIER PER SECOND (4-30), as on the 2.0 family (4-15): the tier
  // lookup snaps UP and falls back to the LAST tier, so a coarse ladder over a
  // 30s range would reserve the 15s price for a 30s render — and commit_credits
  // only ever refunds a surplus, it can never collect an upward delta.
  //
  // "with video ref" is CHEAPER per second because KIE bills it as
  // rate x (input + output) seconds instead of rate x output. The full billed
  // span is reserved by seedance2RefVideoBaseCredits, which derives its
  // per-second rate from the 8s "-ref" composite below.
  //
  // Base fallback = 8s/720p/no-ref, the model's real KIE default (480p would
  // under-reserve an intent-less request; see PRICING_DEFAULT_RESOLUTION).
  "seedance-2-5": 861,
  // 480p no video ref (/s)
  "seedance-2-5:4s:480p":   196,
  "seedance-2-5:5s:480p":   240,
  "seedance-2-5:6s:480p":   294,
  "seedance-2-5:7s:480p":   338,
  "seedance-2-5:8s:480p":   381,
  "seedance-2-5:9s:480p":   436,
  "seedance-2-5:10s:480p":   480,
  "seedance-2-5:11s:480p":   534,
  "seedance-2-5:12s:480p":   578,
  "seedance-2-5:13s:480p":   621,
  "seedance-2-5:14s:480p":   676,
  "seedance-2-5:15s:480p":  720,
  "seedance-2-5:16s:480p":  763,
  "seedance-2-5:17s:480p":  818,
  "seedance-2-5:18s:480p":  861,
  "seedance-2-5:19s:480p":  916,
  "seedance-2-5:20s:480p":  960,
  "seedance-2-5:21s:480p":  1003,
  "seedance-2-5:22s:480p":  1058,
  "seedance-2-5:23s:480p":  1101,
  "seedance-2-5:24s:480p":  1145,
  "seedance-2-5:25s:480p":  1200,
  "seedance-2-5:26s:480p":  1243,
  "seedance-2-5:27s:480p":  1287,
  "seedance-2-5:28s:480p":  1341,
  "seedance-2-5:29s:480p":  1385,
  "seedance-2-5:30s:480p":  1440,
  // 480p with video ref (/s)
  "seedance-2-5:4s:480p-ref":   170,
  "seedance-2-5:5s:480p-ref":   220,
  "seedance-2-5:6s:480p-ref":   260,
  "seedance-2-5:7s:480p-ref":   300,
  "seedance-2-5:8s:480p-ref":   340,
  "seedance-2-5:9s:480p-ref":   390,
  "seedance-2-5:10s:480p-ref":   430,
  "seedance-2-5:11s:480p-ref":   470,
  "seedance-2-5:12s:480p-ref":   510,
  "seedance-2-5:13s:480p-ref":   560,
  "seedance-2-5:14s:480p-ref":   600,
  "seedance-2-5:15s:480p-ref":   640,
  "seedance-2-5:16s:480p-ref":   680,
  "seedance-2-5:17s:480p-ref":   730,
  "seedance-2-5:18s:480p-ref":   770,
  "seedance-2-5:19s:480p-ref":   810,
  "seedance-2-5:20s:480p-ref":   850,
  "seedance-2-5:21s:480p-ref":   900,
  "seedance-2-5:22s:480p-ref":   940,
  "seedance-2-5:23s:480p-ref":   980,
  "seedance-2-5:24s:480p-ref":  1020,
  "seedance-2-5:25s:480p-ref":  1070,
  "seedance-2-5:26s:480p-ref":  1110,
  "seedance-2-5:27s:480p-ref":  1150,
  "seedance-2-5:28s:480p-ref":  1190,
  "seedance-2-5:29s:480p-ref":  1240,
  "seedance-2-5:30s:480p-ref":  1280,
  // 720p no video ref (/s)
  "seedance-2-5:4s:720p":   436,
  "seedance-2-5:5s:720p":   534,
  "seedance-2-5:6s:720p":   643,
  "seedance-2-5:7s:720p":  752,
  "seedance-2-5:8s:720p":  861,
  "seedance-2-5:9s:720p":  971,
  "seedance-2-5:10s:720p":  1069,
  "seedance-2-5:11s:720p":  1178,
  "seedance-2-5:12s:720p":  1287,
  "seedance-2-5:13s:720p":  1396,
  "seedance-2-5:14s:720p":  1505,
  "seedance-2-5:15s:720p":  1603,
  "seedance-2-5:16s:720p":  1712,
  "seedance-2-5:17s:720p":  1821,
  "seedance-2-5:18s:720p":  1931,
  "seedance-2-5:19s:720p":  2040,
  "seedance-2-5:20s:720p":  2138,
  "seedance-2-5:21s:720p":  2247,
  "seedance-2-5:22s:720p":  2356,
  "seedance-2-5:23s:720p":  2465,
  "seedance-2-5:24s:720p":  2574,
  "seedance-2-5:25s:720p":  2672,
  "seedance-2-5:26s:720p":  2781,
  "seedance-2-5:27s:720p":  2891,
  "seedance-2-5:28s:720p":  3000,
  "seedance-2-5:29s:720p":  3109,
  "seedance-2-5:30s:720p":  3207,
  // 720p with video ref (/s)
  "seedance-2-5:4s:720p-ref":   380,
  "seedance-2-5:5s:720p-ref":   480,
  "seedance-2-5:6s:720p-ref":   570,
  "seedance-2-5:7s:720p-ref":   670,
  "seedance-2-5:8s:720p-ref":   760,
  "seedance-2-5:9s:720p-ref":   860,
  "seedance-2-5:10s:720p-ref":   950,
  "seedance-2-5:11s:720p-ref":  1050,
  "seedance-2-5:12s:720p-ref":  1140,
  "seedance-2-5:13s:720p-ref":  1240,
  "seedance-2-5:14s:720p-ref":  1330,
  "seedance-2-5:15s:720p-ref":  1430,
  "seedance-2-5:16s:720p-ref":  1520,
  "seedance-2-5:17s:720p-ref":  1620,
  "seedance-2-5:18s:720p-ref":  1710,
  "seedance-2-5:19s:720p-ref":  1810,
  "seedance-2-5:20s:720p-ref":  1900,
  "seedance-2-5:21s:720p-ref":  2000,
  "seedance-2-5:22s:720p-ref":  2090,
  "seedance-2-5:23s:720p-ref":  2190,
  "seedance-2-5:24s:720p-ref":  2280,
  "seedance-2-5:25s:720p-ref":  2380,
  "seedance-2-5:26s:720p-ref":  2470,
  "seedance-2-5:27s:720p-ref":  2570,
  "seedance-2-5:28s:720p-ref":  2660,
  "seedance-2-5:29s:720p-ref":  2760,
  "seedance-2-5:30s:720p-ref":  2850,
  // 1080p no video ref (/s) — added 2026-08-17 (KIE 1080P release)
  "seedance-2-5:4s:1080p":  1058,
  "seedance-2-5:5s:1080p":  1320,
  "seedance-2-5:6s:1080p":  1581,
  "seedance-2-5:7s:1080p":  1854,
  "seedance-2-5:8s:1080p":  2116,
  "seedance-2-5:9s:1080p":  2378,
  "seedance-2-5:10s:1080p":  2640,
  "seedance-2-5:11s:1080p":  2901,
  "seedance-2-5:12s:1080p":  3163,
  "seedance-2-5:13s:1080p":  3425,
  "seedance-2-5:14s:1080p":  3698,
  "seedance-2-5:15s:1080p":  3960,
  "seedance-2-5:16s:1080p":  4221,
  "seedance-2-5:17s:1080p":  4483,
  "seedance-2-5:18s:1080p":  4745,
  "seedance-2-5:19s:1080p":  5007,
  "seedance-2-5:20s:1080p":  5269,
  "seedance-2-5:21s:1080p":  5541,
  "seedance-2-5:22s:1080p":  5803,
  "seedance-2-5:23s:1080p":  6065,
  "seedance-2-5:24s:1080p":  6327,
  "seedance-2-5:25s:1080p":  6589,
  "seedance-2-5:26s:1080p": 6851,
  "seedance-2-5:27s:1080p": 7123,
  "seedance-2-5:28s:1080p": 7385,
  "seedance-2-5:29s:1080p": 7647,
  "seedance-2-5:30s:1080p": 7909,
  // 1080p with video ref (/s)
  "seedance-2-5:4s:1080p-ref":   950,
  "seedance-2-5:5s:1080p-ref":  1190,
  "seedance-2-5:6s:1080p-ref":  1430,
  "seedance-2-5:7s:1080p-ref":  1670,
  "seedance-2-5:8s:1080p-ref":  1900,
  "seedance-2-5:9s:1080p-ref":  2140,
  "seedance-2-5:10s:1080p-ref":  2380,
  "seedance-2-5:11s:1080p-ref":  2620,
  "seedance-2-5:12s:1080p-ref":  2850,
  "seedance-2-5:13s:1080p-ref":  3090,
  "seedance-2-5:14s:1080p-ref":  3330,
  "seedance-2-5:15s:1080p-ref":  3570,
  "seedance-2-5:16s:1080p-ref":  3800,
  "seedance-2-5:17s:1080p-ref":  4040,
  "seedance-2-5:18s:1080p-ref":  4280,
  "seedance-2-5:19s:1080p-ref":  4520,
  "seedance-2-5:20s:1080p-ref":  4750,
  "seedance-2-5:21s:1080p-ref":  4990,
  "seedance-2-5:22s:1080p-ref":  5230,
  "seedance-2-5:23s:1080p-ref":  5470,
  "seedance-2-5:24s:1080p-ref":  5700,
  "seedance-2-5:25s:1080p-ref":  5940,
  "seedance-2-5:26s:1080p-ref":  6180,
  "seedance-2-5:27s:1080p-ref":  6420,
  "seedance-2-5:28s:1080p-ref":  6650,
  "seedance-2-5:29s:1080p-ref":  6890,
  "seedance-2-5:30s:1080p-ref":  7130,
  // 4K (/s), no video ref and with one — added 2026-11-25: SEEDANCE_25_4K_ROWS
  // (a const of its own, so the 4K finish of a draft is priced from it).
  ...SEEDANCE_25_4K_ROWS,
  // ── Seedance 2.5 Flash — per-second billing, resolution × video-ref, 4-30s ──
  // KIE rates (kie.ai/model/bytedance/seedance-2-5-flash), KIE cr/s:
  //   480p 18.5 no-video-ref / 11.5 with-video-ref; 720p 41 / 25.5 (no 1080p).
  // Nodaro = ceil(rate x duration / 4) x 10 — the Seedance 2.5 conversion, at
  // Flash's OWN rates (every row derived from them, never scaled from 2.5's).
  // One tier per second for the same reason as 2.5. "with video ref" rows carry
  // the per-second rate seedance2RefVideoBaseCredits reads from the 8s `-ref`
  // row; the billed span is input + output seconds.
  //
  // Base fallback = 8s/720p/no-ref, KIE's default resolution with the 8s the
  // provider config always sends (PRICING_DEFAULT_RESOLUTION).
  "seedance-2-5-flash": 820,
  // 480p no video ref (/s)
  "seedance-2-5-flash:4s:480p": 190,
  "seedance-2-5-flash:5s:480p": 240,
  "seedance-2-5-flash:6s:480p": 280,
  "seedance-2-5-flash:7s:480p": 330,
  "seedance-2-5-flash:8s:480p": 370,
  "seedance-2-5-flash:9s:480p": 420,
  "seedance-2-5-flash:10s:480p": 470,
  "seedance-2-5-flash:11s:480p": 510,
  "seedance-2-5-flash:12s:480p": 560,
  "seedance-2-5-flash:13s:480p": 610,
  "seedance-2-5-flash:14s:480p": 650,
  "seedance-2-5-flash:15s:480p": 700,
  "seedance-2-5-flash:16s:480p": 740,
  "seedance-2-5-flash:17s:480p": 790,
  "seedance-2-5-flash:18s:480p": 840,
  "seedance-2-5-flash:19s:480p": 880,
  "seedance-2-5-flash:20s:480p": 930,
  "seedance-2-5-flash:21s:480p": 980,
  "seedance-2-5-flash:22s:480p": 1020,
  "seedance-2-5-flash:23s:480p": 1070,
  "seedance-2-5-flash:24s:480p": 1110,
  "seedance-2-5-flash:25s:480p": 1160,
  "seedance-2-5-flash:26s:480p": 1210,
  "seedance-2-5-flash:27s:480p": 1250,
  "seedance-2-5-flash:28s:480p": 1300,
  "seedance-2-5-flash:29s:480p": 1350,
  "seedance-2-5-flash:30s:480p": 1390,
  // 480p with video ref (/s)
  "seedance-2-5-flash:4s:480p-ref": 120,
  "seedance-2-5-flash:5s:480p-ref": 150,
  "seedance-2-5-flash:6s:480p-ref": 180,
  "seedance-2-5-flash:7s:480p-ref": 210,
  "seedance-2-5-flash:8s:480p-ref": 230,
  "seedance-2-5-flash:9s:480p-ref": 260,
  "seedance-2-5-flash:10s:480p-ref": 290,
  "seedance-2-5-flash:11s:480p-ref": 320,
  "seedance-2-5-flash:12s:480p-ref": 350,
  "seedance-2-5-flash:13s:480p-ref": 380,
  "seedance-2-5-flash:14s:480p-ref": 410,
  "seedance-2-5-flash:15s:480p-ref": 440,
  "seedance-2-5-flash:16s:480p-ref": 460,
  "seedance-2-5-flash:17s:480p-ref": 490,
  "seedance-2-5-flash:18s:480p-ref": 520,
  "seedance-2-5-flash:19s:480p-ref": 550,
  "seedance-2-5-flash:20s:480p-ref": 580,
  "seedance-2-5-flash:21s:480p-ref": 610,
  "seedance-2-5-flash:22s:480p-ref": 640,
  "seedance-2-5-flash:23s:480p-ref": 670,
  "seedance-2-5-flash:24s:480p-ref": 690,
  "seedance-2-5-flash:25s:480p-ref": 720,
  "seedance-2-5-flash:26s:480p-ref": 750,
  "seedance-2-5-flash:27s:480p-ref": 780,
  "seedance-2-5-flash:28s:480p-ref": 810,
  "seedance-2-5-flash:29s:480p-ref": 840,
  "seedance-2-5-flash:30s:480p-ref": 870,
  // 720p no video ref (/s)
  "seedance-2-5-flash:4s:720p": 410,
  "seedance-2-5-flash:5s:720p": 520,
  "seedance-2-5-flash:6s:720p": 620,
  "seedance-2-5-flash:7s:720p": 720,
  "seedance-2-5-flash:8s:720p": 820,
  "seedance-2-5-flash:9s:720p": 930,
  "seedance-2-5-flash:10s:720p": 1030,
  "seedance-2-5-flash:11s:720p": 1130,
  "seedance-2-5-flash:12s:720p": 1230,
  "seedance-2-5-flash:13s:720p": 1340,
  "seedance-2-5-flash:14s:720p": 1440,
  "seedance-2-5-flash:15s:720p": 1540,
  "seedance-2-5-flash:16s:720p": 1640,
  "seedance-2-5-flash:17s:720p": 1750,
  "seedance-2-5-flash:18s:720p": 1850,
  "seedance-2-5-flash:19s:720p": 1950,
  "seedance-2-5-flash:20s:720p": 2050,
  "seedance-2-5-flash:21s:720p": 2160,
  "seedance-2-5-flash:22s:720p": 2260,
  "seedance-2-5-flash:23s:720p": 2360,
  "seedance-2-5-flash:24s:720p": 2460,
  "seedance-2-5-flash:25s:720p": 2570,
  "seedance-2-5-flash:26s:720p": 2670,
  "seedance-2-5-flash:27s:720p": 2770,
  "seedance-2-5-flash:28s:720p": 2870,
  "seedance-2-5-flash:29s:720p": 2980,
  "seedance-2-5-flash:30s:720p": 3080,
  // 720p with video ref (/s)
  "seedance-2-5-flash:4s:720p-ref": 260,
  "seedance-2-5-flash:5s:720p-ref": 320,
  "seedance-2-5-flash:6s:720p-ref": 390,
  "seedance-2-5-flash:7s:720p-ref": 450,
  "seedance-2-5-flash:8s:720p-ref": 510,
  "seedance-2-5-flash:9s:720p-ref": 580,
  "seedance-2-5-flash:10s:720p-ref": 640,
  "seedance-2-5-flash:11s:720p-ref": 710,
  "seedance-2-5-flash:12s:720p-ref": 770,
  "seedance-2-5-flash:13s:720p-ref": 830,
  "seedance-2-5-flash:14s:720p-ref": 900,
  "seedance-2-5-flash:15s:720p-ref": 960,
  "seedance-2-5-flash:16s:720p-ref": 1020,
  "seedance-2-5-flash:17s:720p-ref": 1090,
  "seedance-2-5-flash:18s:720p-ref": 1150,
  "seedance-2-5-flash:19s:720p-ref": 1220,
  "seedance-2-5-flash:20s:720p-ref": 1280,
  "seedance-2-5-flash:21s:720p-ref": 1340,
  "seedance-2-5-flash:22s:720p-ref": 1410,
  "seedance-2-5-flash:23s:720p-ref": 1470,
  "seedance-2-5-flash:24s:720p-ref": 1530,
  "seedance-2-5-flash:25s:720p-ref": 1600,
  "seedance-2-5-flash:26s:720p-ref": 1660,
  "seedance-2-5-flash:27s:720p-ref": 1730,
  "seedance-2-5-flash:28s:720p-ref": 1790,
  "seedance-2-5-flash:29s:720p-ref": 1850,
  "seedance-2-5-flash:30s:720p-ref": 1920,
  // ── Seedance 2.6 and 2.6 Flash — served only by a route (catalog `routeOnly`, decided 2026-12-21) ──
  // One row per second, 4-30s, at each size each model renders: seconds × the
  // model's credits a second, rounded UP to a whole credit. Seedance 2.6:
  // 107.5 / 264.5 / 429.5 a second at 720p / 1080p / 4K; Flash: 34.715 / 69.8
  // at 720p / 1080p. A run with a reference video is priced per exact BILLED
  // second (decided 2026-12-21: 2.6 64.3175 / 159.1235 / 264.3145; Flash
  // 20.68 / 41.545), input + output seconds, never under ceil(5/3 × output)
  // (`refVideoMinBilledSec`): seedance2RefVideoBaseCredits reads the
  // `<model>:<res>-ref:per-2000s` row, the price of 2,000 billed seconds (the
  // rates are not whole credits), × the billed seconds ÷ 2,000, rounded up
  // once. The `<N>s:<res>-ref` twins are the run ids, each ceil(N × that rate).
  // The bare ids are the default render (8s 720p). Change these only with
  // their model_pricing migration.
  "seedance-2-6:720p-ref:per-2000s": 128635,
  "seedance-2-6:1080p-ref:per-2000s": 318247,
  "seedance-2-6:4k-ref:per-2000s": 528629,
  "seedance-2-6-flash:720p-ref:per-2000s": 41360,
  "seedance-2-6-flash:1080p-ref:per-2000s": 83090,
  "seedance-2-6": 860,
  // seedance-2-6 720p no video ref
  "seedance-2-6:4s:720p": 430, "seedance-2-6:5s:720p": 538, "seedance-2-6:6s:720p": 645, "seedance-2-6:7s:720p": 753, "seedance-2-6:8s:720p": 860,
  "seedance-2-6:9s:720p": 968, "seedance-2-6:10s:720p": 1075, "seedance-2-6:11s:720p": 1183, "seedance-2-6:12s:720p": 1290, "seedance-2-6:13s:720p": 1398,
  "seedance-2-6:14s:720p": 1505, "seedance-2-6:15s:720p": 1613, "seedance-2-6:16s:720p": 1720, "seedance-2-6:17s:720p": 1828, "seedance-2-6:18s:720p": 1935,
  "seedance-2-6:19s:720p": 2043, "seedance-2-6:20s:720p": 2150, "seedance-2-6:21s:720p": 2258, "seedance-2-6:22s:720p": 2365, "seedance-2-6:23s:720p": 2473,
  "seedance-2-6:24s:720p": 2580, "seedance-2-6:25s:720p": 2688, "seedance-2-6:26s:720p": 2795, "seedance-2-6:27s:720p": 2903, "seedance-2-6:28s:720p": 3010,
  "seedance-2-6:29s:720p": 3118, "seedance-2-6:30s:720p": 3225,
  // seedance-2-6 720p with video ref, per billed second
  "seedance-2-6:4s:720p-ref": 258, "seedance-2-6:5s:720p-ref": 322, "seedance-2-6:6s:720p-ref": 386, "seedance-2-6:7s:720p-ref": 451, "seedance-2-6:8s:720p-ref": 515,
  "seedance-2-6:9s:720p-ref": 579, "seedance-2-6:10s:720p-ref": 644, "seedance-2-6:11s:720p-ref": 708, "seedance-2-6:12s:720p-ref": 772, "seedance-2-6:13s:720p-ref": 837,
  "seedance-2-6:14s:720p-ref": 901, "seedance-2-6:15s:720p-ref": 965, "seedance-2-6:16s:720p-ref": 1030, "seedance-2-6:17s:720p-ref": 1094, "seedance-2-6:18s:720p-ref": 1158,
  "seedance-2-6:19s:720p-ref": 1223, "seedance-2-6:20s:720p-ref": 1287, "seedance-2-6:21s:720p-ref": 1351, "seedance-2-6:22s:720p-ref": 1415, "seedance-2-6:23s:720p-ref": 1480,
  "seedance-2-6:24s:720p-ref": 1544, "seedance-2-6:25s:720p-ref": 1608, "seedance-2-6:26s:720p-ref": 1673, "seedance-2-6:27s:720p-ref": 1737, "seedance-2-6:28s:720p-ref": 1801,
  "seedance-2-6:29s:720p-ref": 1866, "seedance-2-6:30s:720p-ref": 1930,
  // seedance-2-6 1080p no video ref
  "seedance-2-6:4s:1080p": 1058, "seedance-2-6:5s:1080p": 1323, "seedance-2-6:6s:1080p": 1587, "seedance-2-6:7s:1080p": 1852, "seedance-2-6:8s:1080p": 2116,
  "seedance-2-6:9s:1080p": 2381, "seedance-2-6:10s:1080p": 2645, "seedance-2-6:11s:1080p": 2910, "seedance-2-6:12s:1080p": 3174, "seedance-2-6:13s:1080p": 3439,
  "seedance-2-6:14s:1080p": 3703, "seedance-2-6:15s:1080p": 3968, "seedance-2-6:16s:1080p": 4232, "seedance-2-6:17s:1080p": 4497, "seedance-2-6:18s:1080p": 4761,
  "seedance-2-6:19s:1080p": 5026, "seedance-2-6:20s:1080p": 5290, "seedance-2-6:21s:1080p": 5555, "seedance-2-6:22s:1080p": 5819, "seedance-2-6:23s:1080p": 6084,
  "seedance-2-6:24s:1080p": 6348, "seedance-2-6:25s:1080p": 6613, "seedance-2-6:26s:1080p": 6877, "seedance-2-6:27s:1080p": 7142, "seedance-2-6:28s:1080p": 7406,
  "seedance-2-6:29s:1080p": 7671, "seedance-2-6:30s:1080p": 7935,
  // seedance-2-6 1080p with video ref, per billed second
  "seedance-2-6:4s:1080p-ref": 637, "seedance-2-6:5s:1080p-ref": 796, "seedance-2-6:6s:1080p-ref": 955, "seedance-2-6:7s:1080p-ref": 1114, "seedance-2-6:8s:1080p-ref": 1273,
  "seedance-2-6:9s:1080p-ref": 1433, "seedance-2-6:10s:1080p-ref": 1592, "seedance-2-6:11s:1080p-ref": 1751, "seedance-2-6:12s:1080p-ref": 1910, "seedance-2-6:13s:1080p-ref": 2069,
  "seedance-2-6:14s:1080p-ref": 2228, "seedance-2-6:15s:1080p-ref": 2387, "seedance-2-6:16s:1080p-ref": 2546, "seedance-2-6:17s:1080p-ref": 2706, "seedance-2-6:18s:1080p-ref": 2865,
  "seedance-2-6:19s:1080p-ref": 3024, "seedance-2-6:20s:1080p-ref": 3183, "seedance-2-6:21s:1080p-ref": 3342, "seedance-2-6:22s:1080p-ref": 3501, "seedance-2-6:23s:1080p-ref": 3660,
  "seedance-2-6:24s:1080p-ref": 3819, "seedance-2-6:25s:1080p-ref": 3979, "seedance-2-6:26s:1080p-ref": 4138, "seedance-2-6:27s:1080p-ref": 4297, "seedance-2-6:28s:1080p-ref": 4456,
  "seedance-2-6:29s:1080p-ref": 4615, "seedance-2-6:30s:1080p-ref": 4774,
  // seedance-2-6 4k no video ref
  "seedance-2-6:4s:4k": 1718, "seedance-2-6:5s:4k": 2148, "seedance-2-6:6s:4k": 2577, "seedance-2-6:7s:4k": 3007, "seedance-2-6:8s:4k": 3436,
  "seedance-2-6:9s:4k": 3866, "seedance-2-6:10s:4k": 4295, "seedance-2-6:11s:4k": 4725, "seedance-2-6:12s:4k": 5154, "seedance-2-6:13s:4k": 5584,
  "seedance-2-6:14s:4k": 6013, "seedance-2-6:15s:4k": 6443, "seedance-2-6:16s:4k": 6872, "seedance-2-6:17s:4k": 7302, "seedance-2-6:18s:4k": 7731,
  "seedance-2-6:19s:4k": 8161, "seedance-2-6:20s:4k": 8590, "seedance-2-6:21s:4k": 9020, "seedance-2-6:22s:4k": 9449, "seedance-2-6:23s:4k": 9879,
  "seedance-2-6:24s:4k": 10308, "seedance-2-6:25s:4k": 10738, "seedance-2-6:26s:4k": 11167, "seedance-2-6:27s:4k": 11597, "seedance-2-6:28s:4k": 12026,
  "seedance-2-6:29s:4k": 12456, "seedance-2-6:30s:4k": 12885,
  // seedance-2-6 4k with video ref, per billed second
  "seedance-2-6:4s:4k-ref": 1058, "seedance-2-6:5s:4k-ref": 1322, "seedance-2-6:6s:4k-ref": 1586, "seedance-2-6:7s:4k-ref": 1851, "seedance-2-6:8s:4k-ref": 2115,
  "seedance-2-6:9s:4k-ref": 2379, "seedance-2-6:10s:4k-ref": 2644, "seedance-2-6:11s:4k-ref": 2908, "seedance-2-6:12s:4k-ref": 3172, "seedance-2-6:13s:4k-ref": 3437,
  "seedance-2-6:14s:4k-ref": 3701, "seedance-2-6:15s:4k-ref": 3965, "seedance-2-6:16s:4k-ref": 4230, "seedance-2-6:17s:4k-ref": 4494, "seedance-2-6:18s:4k-ref": 4758,
  "seedance-2-6:19s:4k-ref": 5022, "seedance-2-6:20s:4k-ref": 5287, "seedance-2-6:21s:4k-ref": 5551, "seedance-2-6:22s:4k-ref": 5815, "seedance-2-6:23s:4k-ref": 6080,
  "seedance-2-6:24s:4k-ref": 6344, "seedance-2-6:25s:4k-ref": 6608, "seedance-2-6:26s:4k-ref": 6873, "seedance-2-6:27s:4k-ref": 7137, "seedance-2-6:28s:4k-ref": 7401,
  "seedance-2-6:29s:4k-ref": 7666, "seedance-2-6:30s:4k-ref": 7930,
  "seedance-2-6-flash": 278,
  // seedance-2-6-flash 720p no video ref
  "seedance-2-6-flash:4s:720p": 139, "seedance-2-6-flash:5s:720p": 174, "seedance-2-6-flash:6s:720p": 209, "seedance-2-6-flash:7s:720p": 244, "seedance-2-6-flash:8s:720p": 278,
  "seedance-2-6-flash:9s:720p": 313, "seedance-2-6-flash:10s:720p": 348, "seedance-2-6-flash:11s:720p": 382, "seedance-2-6-flash:12s:720p": 417, "seedance-2-6-flash:13s:720p": 452,
  "seedance-2-6-flash:14s:720p": 487, "seedance-2-6-flash:15s:720p": 521, "seedance-2-6-flash:16s:720p": 556, "seedance-2-6-flash:17s:720p": 591, "seedance-2-6-flash:18s:720p": 625,
  "seedance-2-6-flash:19s:720p": 660, "seedance-2-6-flash:20s:720p": 695, "seedance-2-6-flash:21s:720p": 730, "seedance-2-6-flash:22s:720p": 764, "seedance-2-6-flash:23s:720p": 799,
  "seedance-2-6-flash:24s:720p": 834, "seedance-2-6-flash:25s:720p": 868, "seedance-2-6-flash:26s:720p": 903, "seedance-2-6-flash:27s:720p": 938, "seedance-2-6-flash:28s:720p": 973,
  "seedance-2-6-flash:29s:720p": 1007, "seedance-2-6-flash:30s:720p": 1042,
  // seedance-2-6-flash 720p with video ref, per billed second
  "seedance-2-6-flash:4s:720p-ref": 83, "seedance-2-6-flash:5s:720p-ref": 104, "seedance-2-6-flash:6s:720p-ref": 125, "seedance-2-6-flash:7s:720p-ref": 145, "seedance-2-6-flash:8s:720p-ref": 166,
  "seedance-2-6-flash:9s:720p-ref": 187, "seedance-2-6-flash:10s:720p-ref": 207, "seedance-2-6-flash:11s:720p-ref": 228, "seedance-2-6-flash:12s:720p-ref": 249, "seedance-2-6-flash:13s:720p-ref": 269,
  "seedance-2-6-flash:14s:720p-ref": 290, "seedance-2-6-flash:15s:720p-ref": 311, "seedance-2-6-flash:16s:720p-ref": 331, "seedance-2-6-flash:17s:720p-ref": 352, "seedance-2-6-flash:18s:720p-ref": 373,
  "seedance-2-6-flash:19s:720p-ref": 393, "seedance-2-6-flash:20s:720p-ref": 414, "seedance-2-6-flash:21s:720p-ref": 435, "seedance-2-6-flash:22s:720p-ref": 455, "seedance-2-6-flash:23s:720p-ref": 476,
  "seedance-2-6-flash:24s:720p-ref": 497, "seedance-2-6-flash:25s:720p-ref": 517, "seedance-2-6-flash:26s:720p-ref": 538, "seedance-2-6-flash:27s:720p-ref": 559, "seedance-2-6-flash:28s:720p-ref": 580,
  "seedance-2-6-flash:29s:720p-ref": 600, "seedance-2-6-flash:30s:720p-ref": 621,
  // seedance-2-6-flash 1080p no video ref
  "seedance-2-6-flash:4s:1080p": 280, "seedance-2-6-flash:5s:1080p": 349, "seedance-2-6-flash:6s:1080p": 419, "seedance-2-6-flash:7s:1080p": 489, "seedance-2-6-flash:8s:1080p": 559,
  "seedance-2-6-flash:9s:1080p": 629, "seedance-2-6-flash:10s:1080p": 698, "seedance-2-6-flash:11s:1080p": 768, "seedance-2-6-flash:12s:1080p": 838, "seedance-2-6-flash:13s:1080p": 908,
  "seedance-2-6-flash:14s:1080p": 978, "seedance-2-6-flash:15s:1080p": 1047, "seedance-2-6-flash:16s:1080p": 1117, "seedance-2-6-flash:17s:1080p": 1187, "seedance-2-6-flash:18s:1080p": 1257,
  "seedance-2-6-flash:19s:1080p": 1327, "seedance-2-6-flash:20s:1080p": 1396, "seedance-2-6-flash:21s:1080p": 1466, "seedance-2-6-flash:22s:1080p": 1536, "seedance-2-6-flash:23s:1080p": 1606,
  "seedance-2-6-flash:24s:1080p": 1676, "seedance-2-6-flash:25s:1080p": 1745, "seedance-2-6-flash:26s:1080p": 1815, "seedance-2-6-flash:27s:1080p": 1885, "seedance-2-6-flash:28s:1080p": 1955,
  "seedance-2-6-flash:29s:1080p": 2025, "seedance-2-6-flash:30s:1080p": 2094,
  // seedance-2-6-flash 1080p with video ref, per billed second
  "seedance-2-6-flash:4s:1080p-ref": 167, "seedance-2-6-flash:5s:1080p-ref": 208, "seedance-2-6-flash:6s:1080p-ref": 250, "seedance-2-6-flash:7s:1080p-ref": 291, "seedance-2-6-flash:8s:1080p-ref": 333,
  "seedance-2-6-flash:9s:1080p-ref": 374, "seedance-2-6-flash:10s:1080p-ref": 416, "seedance-2-6-flash:11s:1080p-ref": 457, "seedance-2-6-flash:12s:1080p-ref": 499, "seedance-2-6-flash:13s:1080p-ref": 541,
  "seedance-2-6-flash:14s:1080p-ref": 582, "seedance-2-6-flash:15s:1080p-ref": 624, "seedance-2-6-flash:16s:1080p-ref": 665, "seedance-2-6-flash:17s:1080p-ref": 707, "seedance-2-6-flash:18s:1080p-ref": 748,
  "seedance-2-6-flash:19s:1080p-ref": 790, "seedance-2-6-flash:20s:1080p-ref": 831, "seedance-2-6-flash:21s:1080p-ref": 873, "seedance-2-6-flash:22s:1080p-ref": 914, "seedance-2-6-flash:23s:1080p-ref": 956,
  "seedance-2-6-flash:24s:1080p-ref": 998, "seedance-2-6-flash:25s:1080p-ref": 1039, "seedance-2-6-flash:26s:1080p-ref": 1081, "seedance-2-6-flash:27s:1080p-ref": 1122, "seedance-2-6-flash:28s:1080p-ref": 1164,
  "seedance-2-6-flash:29s:1080p-ref": 1205, "seedance-2-6-flash:30s:1080p-ref": 1247,
  // ── Seedance 2.5 HD (from draft) — the 1080p finalize of a Seedance 2.5 draft
  // (its 4K finish follows these rows) ──
  // Per-second rows over the draft's OUTPUT length (4-30s), same conversion
  // as the generation ladder above: ceil(rate x seconds / 4) x 10. The `-ref`
  // twin is the rate of a draft that had a reference VIDEO; such a run bills
  // input + output seconds, reserved by seedanceDraftFinalizeRefBaseCredits from
  // the 8s `-ref` row (the generation lane's exact rule). KIE rates (paid probes
  // 2026-10-12, model bytedance/seedance-2-5-draft), KIE cr/s: 158 no-video-ref,
  // 95 with-video-ref on input + output — the 1080p generation rate in both
  // shapes. Bare id = 8s no-ref, the generation ladder's default length.
  "seedance-2-5-hd": 3160,
  "seedance-2-5-hd:4s": 1580,
  "seedance-2-5-hd:5s": 1980,
  "seedance-2-5-hd:6s": 2370,
  "seedance-2-5-hd:7s": 2770,
  "seedance-2-5-hd:8s": 3160,
  "seedance-2-5-hd:9s": 3560,
  "seedance-2-5-hd:10s": 3950,
  "seedance-2-5-hd:11s": 4350,
  "seedance-2-5-hd:12s": 4740,
  "seedance-2-5-hd:13s": 5140,
  "seedance-2-5-hd:14s": 5530,
  "seedance-2-5-hd:15s": 5930,
  "seedance-2-5-hd:16s": 6320,
  "seedance-2-5-hd:17s": 6720,
  "seedance-2-5-hd:18s": 7110,
  "seedance-2-5-hd:19s": 7510,
  "seedance-2-5-hd:20s": 7900,
  "seedance-2-5-hd:21s": 8300,
  "seedance-2-5-hd:22s": 8690,
  "seedance-2-5-hd:23s": 9090,
  "seedance-2-5-hd:24s": 9480,
  "seedance-2-5-hd:25s": 9880,
  "seedance-2-5-hd:26s": 10270,
  "seedance-2-5-hd:27s": 10670,
  "seedance-2-5-hd:28s": 11060,
  "seedance-2-5-hd:29s": 11460,
  "seedance-2-5-hd:30s": 11850,
  "seedance-2-5-hd:4s-ref": 950,
  "seedance-2-5-hd:5s-ref": 1190,
  "seedance-2-5-hd:6s-ref": 1430,
  "seedance-2-5-hd:7s-ref": 1670,
  "seedance-2-5-hd:8s-ref": 1900,
  "seedance-2-5-hd:9s-ref": 2140,
  "seedance-2-5-hd:10s-ref": 2380,
  "seedance-2-5-hd:11s-ref": 2620,
  "seedance-2-5-hd:12s-ref": 2850,
  "seedance-2-5-hd:13s-ref": 3090,
  "seedance-2-5-hd:14s-ref": 3330,
  "seedance-2-5-hd:15s-ref": 3570,
  "seedance-2-5-hd:16s-ref": 3800,
  "seedance-2-5-hd:17s-ref": 4040,
  "seedance-2-5-hd:18s-ref": 4280,
  "seedance-2-5-hd:19s-ref": 4520,
  "seedance-2-5-hd:20s-ref": 4750,
  "seedance-2-5-hd:21s-ref": 4990,
  "seedance-2-5-hd:22s-ref": 5230,
  "seedance-2-5-hd:23s-ref": 5470,
  "seedance-2-5-hd:24s-ref": 5700,
  "seedance-2-5-hd:25s-ref": 5940,
  "seedance-2-5-hd:26s-ref": 6180,
  "seedance-2-5-hd:27s-ref": 6420,
  "seedance-2-5-hd:28s-ref": 6650,
  "seedance-2-5-hd:29s-ref": 6890,
  "seedance-2-5-hd:30s-ref": 7130,
  // ── Seedance 2.5 HD (from draft) at 4K (decided 2026-12-19) — the 4K
  // generation rows, derived: SEEDANCE_25_HD_4K_ROWS. ──
  ...SEEDANCE_25_HD_4K_ROWS,
  // ── MiniMax Hailuo 3 — per-second billing at two resolution rates, 2K
  // (default) and 768P ──
  // One seeded tier per allowed second (4-15s); bare ids are the 2K rate (the
  // same ids as before the lever), ":768p" appends the cheaper tier.
  // Reference-video runs bill unit × (input + output) seconds AT THE SELECTED
  // resolution's rate, and input images beyond the first 5 add 10 credits
  // each — both reserved via the minimax-h3-credits computeCredits hook, NOT
  // via extra composites. Reference audio is free.
  // Base fallback = 6s @2K (the KIE default duration + resolution).
  "minimax-h3": 200,
  "minimax-h3:4s": 130,
  "minimax-h3:5s": 170,
  "minimax-h3:6s": 200,
  "minimax-h3:7s": 230,
  "minimax-h3:8s": 260,
  "minimax-h3:9s": 300,
  "minimax-h3:10s": 330,
  "minimax-h3:11s": 360,
  "minimax-h3:12s": 390,
  "minimax-h3:13s": 430,
  "minimax-h3:14s": 460,
  "minimax-h3:15s": 490,
  "minimax-h3:4s:768p": 80,
  "minimax-h3:5s:768p": 100,
  "minimax-h3:6s:768p": 120,
  "minimax-h3:7s:768p": 140,
  "minimax-h3:8s:768p": 160,
  "minimax-h3:9s:768p": 180,
  "minimax-h3:10s:768p": 200,
  "minimax-h3:11s:768p": 220,
  "minimax-h3:12s:768p": 240,
  "minimax-h3:13s:768p": 260,
  "minimax-h3:14s:768p": 280,
  "minimax-h3:15s:768p": 300,
  // ── Gemini Omni Video (KIE) —; Nodaro. Lowercase 4k. ──
  // 720p carries no resolution in its ids; :vref is a video edit, priced on the
  // seconds of its source clip (:vref:<N>s, 1-10 s), and at the longest, 10 s, when nobody could read them (:vref).
  "gemini-omni-video": 180,
  "gemini-omni-video:4": 90,
  "gemini-omni-video:6": 140,
  "gemini-omni-video:8": 180,
  "gemini-omni-video:10": 230,
  "gemini-omni-video:1080p:4": 100,
  "gemini-omni-video:1080p:6": 150,
  "gemini-omni-video:1080p:8": 200,
  "gemini-omni-video:1080p:10": 250,
  "gemini-omni-video:4k:4": 220,
  "gemini-omni-video:4k:6": 330,
  "gemini-omni-video:4k:8": 440,
  "gemini-omni-video:4k:10": 550,
  "gemini-omni-video:vref": 230,
  "gemini-omni-video:1080p:vref": 250,
  "gemini-omni-video:4k:vref": 550,
  "gemini-omni-video:vref:1s": 30, "gemini-omni-video:vref:2s": 50, "gemini-omni-video:vref:3s": 70, "gemini-omni-video:vref:4s": 90, "gemini-omni-video:vref:5s": 120,
  "gemini-omni-video:vref:6s": 140, "gemini-omni-video:vref:7s": 160, "gemini-omni-video:vref:8s": 180, "gemini-omni-video:vref:9s": 210, "gemini-omni-video:vref:10s": 230,
  "gemini-omni-video:1080p:vref:1s": 30, "gemini-omni-video:1080p:vref:2s": 50, "gemini-omni-video:1080p:vref:3s": 80, "gemini-omni-video:1080p:vref:4s": 100, "gemini-omni-video:1080p:vref:5s": 130,
  "gemini-omni-video:1080p:vref:6s": 150, "gemini-omni-video:1080p:vref:7s": 180, "gemini-omni-video:1080p:vref:8s": 200, "gemini-omni-video:1080p:vref:9s": 230, "gemini-omni-video:1080p:vref:10s": 250,
  "gemini-omni-video:4k:vref:1s": 60, "gemini-omni-video:4k:vref:2s": 110, "gemini-omni-video:4k:vref:3s": 170, "gemini-omni-video:4k:vref:4s": 220, "gemini-omni-video:4k:vref:5s": 280,
  "gemini-omni-video:4k:vref:6s": 330, "gemini-omni-video:4k:vref:7s": 390, "gemini-omni-video:4k:vref:8s": 440, "gemini-omni-video:4k:vref:9s": 500, "gemini-omni-video:4k:vref:10s": 550,
  // ── Gemini Omni Flash (KIE google/gemini-omni-flash-1-1) — sibling of
  //    gemini-omni-video: same request shape, the same 4/6/8/10s ladder and
  //    the same price for the same clip, row for row. ──
  "gemini-omni-flash": 180,
  "gemini-omni-flash:4": 90,
  "gemini-omni-flash:6": 140,
  "gemini-omni-flash:8": 180,
  "gemini-omni-flash:10": 230,
  "gemini-omni-flash:1080p:4": 100,
  "gemini-omni-flash:1080p:6": 150,
  "gemini-omni-flash:1080p:8": 200,
  "gemini-omni-flash:1080p:10": 250,
  "gemini-omni-flash:4k:4": 220,
  "gemini-omni-flash:4k:6": 330,
  "gemini-omni-flash:4k:8": 440,
  "gemini-omni-flash:4k:10": 550,
  "gemini-omni-flash:vref": 230,
  "gemini-omni-flash:1080p:vref": 250,
  "gemini-omni-flash:4k:vref": 550,
  "gemini-omni-flash:vref:1s": 30, "gemini-omni-flash:vref:2s": 50, "gemini-omni-flash:vref:3s": 70, "gemini-omni-flash:vref:4s": 90, "gemini-omni-flash:vref:5s": 120,
  "gemini-omni-flash:vref:6s": 140, "gemini-omni-flash:vref:7s": 160, "gemini-omni-flash:vref:8s": 180, "gemini-omni-flash:vref:9s": 210, "gemini-omni-flash:vref:10s": 230,
  "gemini-omni-flash:1080p:vref:1s": 30, "gemini-omni-flash:1080p:vref:2s": 50, "gemini-omni-flash:1080p:vref:3s": 80, "gemini-omni-flash:1080p:vref:4s": 100, "gemini-omni-flash:1080p:vref:5s": 130,
  "gemini-omni-flash:1080p:vref:6s": 150, "gemini-omni-flash:1080p:vref:7s": 180, "gemini-omni-flash:1080p:vref:8s": 200, "gemini-omni-flash:1080p:vref:9s": 230, "gemini-omni-flash:1080p:vref:10s": 250,
  "gemini-omni-flash:4k:vref:1s": 60, "gemini-omni-flash:4k:vref:2s": 110, "gemini-omni-flash:4k:vref:3s": 170, "gemini-omni-flash:4k:vref:4s": 220, "gemini-omni-flash:4k:vref:5s": 280,
  "gemini-omni-flash:4k:vref:6s": 330, "gemini-omni-flash:4k:vref:7s": 390, "gemini-omni-flash:4k:vref:8s": 440, "gemini-omni-flash:4k:vref:9s": 500, "gemini-omni-flash:4k:vref:10s": 550,
  // ── Gemini Omni Flash 1.2 (KIE google/gemini-omni-flash-1-2) — per second of
  // video at 4 / 9 / 10 / 22 KIE cr/s (360p / 720p / 1080p / 4K). Base = KIE
  // credits × 2.5, rounded up to the next 10. A video edit bills the same rows
  // over the source clip's length. Migration 612 seeds the same rows.
  "gemini-omni-flash-1-2": 180,   // (8s 720p default render)
  "gemini-omni-flash-1-2:3s:360p": 30, "gemini-omni-flash-1-2:4s:360p": 40, "gemini-omni-flash-1-2:5s:360p": 50, "gemini-omni-flash-1-2:6s:360p": 60, "gemini-omni-flash-1-2:7s:360p": 70, "gemini-omni-flash-1-2:8s:360p": 80, "gemini-omni-flash-1-2:9s:360p": 90,
  "gemini-omni-flash-1-2:10s:360p": 100, "gemini-omni-flash-1-2:11s:360p": 110, "gemini-omni-flash-1-2:12s:360p": 120, "gemini-omni-flash-1-2:13s:360p": 130, "gemini-omni-flash-1-2:14s:360p": 140, "gemini-omni-flash-1-2:15s:360p": 150,
  "gemini-omni-flash-1-2:3s:720p": 70, "gemini-omni-flash-1-2:4s:720p": 90, "gemini-omni-flash-1-2:5s:720p": 120, "gemini-omni-flash-1-2:6s:720p": 140, "gemini-omni-flash-1-2:7s:720p": 160, "gemini-omni-flash-1-2:8s:720p": 180, "gemini-omni-flash-1-2:9s:720p": 210,
  "gemini-omni-flash-1-2:10s:720p": 230, "gemini-omni-flash-1-2:11s:720p": 250, "gemini-omni-flash-1-2:12s:720p": 270, "gemini-omni-flash-1-2:13s:720p": 300, "gemini-omni-flash-1-2:14s:720p": 320, "gemini-omni-flash-1-2:15s:720p": 340,
  "gemini-omni-flash-1-2:3s:1080p": 80, "gemini-omni-flash-1-2:4s:1080p": 100, "gemini-omni-flash-1-2:5s:1080p": 130, "gemini-omni-flash-1-2:6s:1080p": 150, "gemini-omni-flash-1-2:7s:1080p": 180, "gemini-omni-flash-1-2:8s:1080p": 200, "gemini-omni-flash-1-2:9s:1080p": 230,
  "gemini-omni-flash-1-2:10s:1080p": 250, "gemini-omni-flash-1-2:11s:1080p": 280, "gemini-omni-flash-1-2:12s:1080p": 300, "gemini-omni-flash-1-2:13s:1080p": 330, "gemini-omni-flash-1-2:14s:1080p": 350, "gemini-omni-flash-1-2:15s:1080p": 380,
  "gemini-omni-flash-1-2:3s:4k": 170, "gemini-omni-flash-1-2:4s:4k": 220, "gemini-omni-flash-1-2:5s:4k": 280, "gemini-omni-flash-1-2:6s:4k": 330, "gemini-omni-flash-1-2:7s:4k": 390, "gemini-omni-flash-1-2:8s:4k": 440, "gemini-omni-flash-1-2:9s:4k": 500,
  "gemini-omni-flash-1-2:10s:4k": 550, "gemini-omni-flash-1-2:11s:4k": 610, "gemini-omni-flash-1-2:12s:4k": 660, "gemini-omni-flash-1-2:13s:4k": 720, "gemini-omni-flash-1-2:14s:4k": 770, "gemini-omni-flash-1-2:15s:4k": 830,
  // ── Wan 3.0 (KIE wan/3-0-video) and Wan 3.0 Prime (wan/3-0-video-prime) ──
  //    True per-second billing at three published resolution rates. Nodaro
  //    credits = ceil(KIE cr/s × duration ÷ 4) × 10 — the same conversion as
  //    happyhorse and minimax-h3 (CREDIT_BASE_USD 0.002 makes 1 KIE credit 2.5
  //    Nodaro credits, rounded up to the next 10). KIE cr/s at 480P/720P/1080P:
  //    wan-3 8 / 16 / 32, wan-3-prime 12.2 / 25.2 / 50.4.
  //    Prime is KIE's HIGH-SPEED tier (faster turnaround, higher rate) — NOT a
  //    quality tier.
  //    ONE ROW PER SECOND across 2-30s rather than a coarse ladder: the tier
  //    lookup snaps UP and falls back to the LAST tier, and commit_credits only
  //    ever refunds a surplus — a coarse ladder would price a 30s render at a
  //    shorter tier permanently.
  //    The bare id is the DEFAULT render (5s @ 720p): the duration falls back to
  //    the global 5s and the resolution to PRICING_DEFAULT_RESOLUTION["wan-3"] =
  //    "720p" (@nodaro/shared), which is what runWan3 sends when the request
  //    omits `resolution`. KIE's own default is 1080P — the provider layer pins
  //    720P so the rendered tier equals the billed tier.
  //    A run with reference VIDEO(s) bills the output seconds PLUS the clips'
  //    total seconds, at these same rows: the row of ceil(output + clips)
  //    seconds (at most 30, the input + output cap), held from the probed
  //    clips and settled on delivery (seedance2-ref-video-credits.ts,
  //    `billsReferenceVideoOnOutputLadder`). So there is no "-ref" dimension.
  //    wan-3 (not Prime) was repriced by migration 913: 34.2 credits per
  //    second at 720p, half that at 480p and twice it at 1080p, each row
  //    rounded so its charged price rounds up, never down.
  "wan-3": 171,                   // (5s 720p default render)
  // 480p
  "wan-3:2s:480p": 34, "wan-3:3s:480p": 51, "wan-3:4s:480p": 69, "wan-3:5s:480p": 86, "wan-3:6s:480p": 103,
  "wan-3:7s:480p": 121, "wan-3:8s:480p": 138, "wan-3:9s:480p": 155, "wan-3:10s:480p": 171, "wan-3:11s:480p": 189,
  "wan-3:12s:480p": 206, "wan-3:13s:480p": 223, "wan-3:14s:480p": 241, "wan-3:15s:480p": 258, "wan-3:16s:480p": 275,
  "wan-3:17s:480p": 292, "wan-3:18s:480p": 310, "wan-3:19s:480p": 327, "wan-3:20s:480p": 343, "wan-3:21s:480p": 361,
  "wan-3:22s:480p": 378, "wan-3:23s:480p": 395, "wan-3:24s:480p": 412, "wan-3:25s:480p": 430, "wan-3:26s:480p": 447,
  "wan-3:27s:480p": 464, "wan-3:28s:480p": 481, "wan-3:29s:480p": 499, "wan-3:30s:480p": 515,
  // 720p
  "wan-3:2s:720p": 69, "wan-3:3s:720p": 103, "wan-3:4s:720p": 138, "wan-3:5s:720p": 171, "wan-3:6s:720p": 206,
  "wan-3:7s:720p": 241, "wan-3:8s:720p": 275, "wan-3:9s:720p": 310, "wan-3:10s:720p": 343, "wan-3:11s:720p": 378,
  "wan-3:12s:720p": 412, "wan-3:13s:720p": 447, "wan-3:14s:720p": 481, "wan-3:15s:720p": 515, "wan-3:16s:720p": 550,
  "wan-3:17s:720p": 584, "wan-3:18s:720p": 619, "wan-3:19s:720p": 653, "wan-3:20s:720p": 687, "wan-3:21s:720p": 721,
  "wan-3:22s:720p": 756, "wan-3:23s:720p": 791, "wan-3:24s:720p": 825, "wan-3:25s:720p": 859, "wan-3:26s:720p": 893,
  "wan-3:27s:720p": 928, "wan-3:28s:720p": 962, "wan-3:29s:720p": 997, "wan-3:30s:720p": 1031,
  // 1080p
  "wan-3:2s:1080p": 138, "wan-3:3s:1080p": 206, "wan-3:4s:1080p": 275, "wan-3:5s:1080p": 343, "wan-3:6s:1080p": 412,
  "wan-3:7s:1080p": 481, "wan-3:8s:1080p": 550, "wan-3:9s:1080p": 619, "wan-3:10s:1080p": 687, "wan-3:11s:1080p": 756,
  "wan-3:12s:1080p": 825, "wan-3:13s:1080p": 893, "wan-3:14s:1080p": 962, "wan-3:15s:1080p": 1031, "wan-3:16s:1080p": 1100,
  "wan-3:17s:1080p": 1169, "wan-3:18s:1080p": 1237, "wan-3:19s:1080p": 1306, "wan-3:20s:1080p": 1374, "wan-3:21s:1080p": 1443,
  "wan-3:22s:1080p": 1512, "wan-3:23s:1080p": 1581, "wan-3:24s:1080p": 1650, "wan-3:25s:1080p": 1718, "wan-3:26s:1080p": 1787,
  "wan-3:27s:1080p": 1856, "wan-3:28s:1080p": 1924, "wan-3:29s:1080p": 1993, "wan-3:30s:1080p": 2061,
  "wan-3-prime": 320,             // (5s 720p default render)
  // 480p — ceil(12.2 × s ÷ 4) × 10
  "wan-3-prime:2s:480p": 70, "wan-3-prime:3s:480p": 100, "wan-3-prime:4s:480p": 130, "wan-3-prime:5s:480p": 160, "wan-3-prime:6s:480p": 190,
  "wan-3-prime:7s:480p": 220, "wan-3-prime:8s:480p": 250, "wan-3-prime:9s:480p": 280, "wan-3-prime:10s:480p": 310, "wan-3-prime:11s:480p": 340,
  "wan-3-prime:12s:480p": 370, "wan-3-prime:13s:480p": 400, "wan-3-prime:14s:480p": 430, "wan-3-prime:15s:480p": 460, "wan-3-prime:16s:480p": 490,
  "wan-3-prime:17s:480p": 520, "wan-3-prime:18s:480p": 550, "wan-3-prime:19s:480p": 580, "wan-3-prime:20s:480p": 610, "wan-3-prime:21s:480p": 650,
  "wan-3-prime:22s:480p": 680, "wan-3-prime:23s:480p": 710, "wan-3-prime:24s:480p": 740, "wan-3-prime:25s:480p": 770, "wan-3-prime:26s:480p": 800,
  "wan-3-prime:27s:480p": 830, "wan-3-prime:28s:480p": 860, "wan-3-prime:29s:480p": 890, "wan-3-prime:30s:480p": 920,
  // 720p — ceil(25.2 × s ÷ 4) × 10
  "wan-3-prime:2s:720p": 130, "wan-3-prime:3s:720p": 190, "wan-3-prime:4s:720p": 260, "wan-3-prime:5s:720p": 320, "wan-3-prime:6s:720p": 380,
  "wan-3-prime:7s:720p": 450, "wan-3-prime:8s:720p": 510, "wan-3-prime:9s:720p": 570, "wan-3-prime:10s:720p": 630, "wan-3-prime:11s:720p": 700,
  "wan-3-prime:12s:720p": 760, "wan-3-prime:13s:720p": 820, "wan-3-prime:14s:720p": 890, "wan-3-prime:15s:720p": 950, "wan-3-prime:16s:720p": 1010,
  "wan-3-prime:17s:720p": 1080, "wan-3-prime:18s:720p": 1140, "wan-3-prime:19s:720p": 1200, "wan-3-prime:20s:720p": 1260, "wan-3-prime:21s:720p": 1330,
  "wan-3-prime:22s:720p": 1390, "wan-3-prime:23s:720p": 1450, "wan-3-prime:24s:720p": 1520, "wan-3-prime:25s:720p": 1580, "wan-3-prime:26s:720p": 1640,
  "wan-3-prime:27s:720p": 1710, "wan-3-prime:28s:720p": 1770, "wan-3-prime:29s:720p": 1830, "wan-3-prime:30s:720p": 1890,
  // 1080p — ceil(50.4 × s ÷ 4) × 10
  "wan-3-prime:2s:1080p": 260, "wan-3-prime:3s:1080p": 380, "wan-3-prime:4s:1080p": 510, "wan-3-prime:5s:1080p": 630, "wan-3-prime:6s:1080p": 760,
  "wan-3-prime:7s:1080p": 890, "wan-3-prime:8s:1080p": 1010, "wan-3-prime:9s:1080p": 1140, "wan-3-prime:10s:1080p": 1260, "wan-3-prime:11s:1080p": 1390,
  "wan-3-prime:12s:1080p": 1520, "wan-3-prime:13s:1080p": 1640, "wan-3-prime:14s:1080p": 1770, "wan-3-prime:15s:1080p": 1890, "wan-3-prime:16s:1080p": 2020,
  "wan-3-prime:17s:1080p": 2150, "wan-3-prime:18s:1080p": 2270, "wan-3-prime:19s:1080p": 2400, "wan-3-prime:20s:1080p": 2520, "wan-3-prime:21s:1080p": 2650,
  "wan-3-prime:22s:1080p": 2780, "wan-3-prime:23s:1080p": 2900, "wan-3-prime:24s:1080p": 3030, "wan-3-prime:25s:1080p": 3150, "wan-3-prime:26s:1080p": 3280,
  "wan-3-prime:27s:1080p": 3410, "wan-3-prime:28s:1080p": 3530, "wan-3-prime:29s:1080p": 3660, "wan-3-prime:30s:1080p": 3780,
  // ── HappyWan (KIE happywan/video) and HappyWan Prime (happywan/video-prime) ──
  //    A different model from Wan 3.0. Per-second billing at three resolution
  //    rates (decided 2026-12-09, repriced 2026-12-10): credits = a rate per
  //    second × seconds, each row rounded UP to a whole credit. Rates at
  //    480p/720p/1080p: happywan 26.6 / 55.6 / 125, happywan-prime 49.8 / 103.6 / 233.
  //    ONE ROW PER SECOND across 2-45s: the tier lookup snaps UP and falls back
  //    to the LAST tier, and commit_credits only ever refunds a surplus.
  //    The bare id is the DEFAULT render (5s @ 720p): PRICING_DEFAULT_RESOLUTION
  //    = "720p" (@nodaro/shared), which runWan3 always sends (KIE's own default
  //    is 1080P). An automatic length (`-1`) holds the 45s row and settles on
  //    the delivered seconds.
  //    A run with reference VIDEO(s) bills the clips' seconds on top of the
  //    output's own row, as a part of their own (`billsReferenceVideoInputPart`,
  //    seedance2-ref-video-credits.ts): HappyWan at these same rows, rounded up
  //    to a whole second; Prime "at a separate input-video rate", the
  //    `happywan-prime-ref-video` rows below (29.88 / 62.16 / 139.8 a second). Not
  //    a "-ref" dimension: output + clips reach 90 s, past the 45 s rows.
  //    Machine-generated with migrations 934, 939 and 975 (4K, its HDR add-on) — never edit one value by hand.
  "happywan": 278,            // (5s 720p default render)
  // 480p — 26.6 per second
  "happywan:2s:480p": 54, "happywan:3s:480p": 80, "happywan:4s:480p": 107, "happywan:5s:480p": 133, "happywan:6s:480p": 160,
  "happywan:7s:480p": 187, "happywan:8s:480p": 213, "happywan:9s:480p": 240, "happywan:10s:480p": 266, "happywan:11s:480p": 293,
  "happywan:12s:480p": 320, "happywan:13s:480p": 346, "happywan:14s:480p": 373, "happywan:15s:480p": 399, "happywan:16s:480p": 426,
  "happywan:17s:480p": 453, "happywan:18s:480p": 479, "happywan:19s:480p": 506, "happywan:20s:480p": 532, "happywan:21s:480p": 559,
  "happywan:22s:480p": 586, "happywan:23s:480p": 612, "happywan:24s:480p": 639, "happywan:25s:480p": 665, "happywan:26s:480p": 692,
  "happywan:27s:480p": 719, "happywan:28s:480p": 745, "happywan:29s:480p": 772, "happywan:30s:480p": 798, "happywan:31s:480p": 825,
  "happywan:32s:480p": 852, "happywan:33s:480p": 878, "happywan:34s:480p": 905, "happywan:35s:480p": 931, "happywan:36s:480p": 958,
  "happywan:37s:480p": 985, "happywan:38s:480p": 1011, "happywan:39s:480p": 1038, "happywan:40s:480p": 1064, "happywan:41s:480p": 1091,
  "happywan:42s:480p": 1118, "happywan:43s:480p": 1144, "happywan:44s:480p": 1171, "happywan:45s:480p": 1197,
  // 720p — 55.6 per second
  "happywan:2s:720p": 112, "happywan:3s:720p": 167, "happywan:4s:720p": 223, "happywan:5s:720p": 278, "happywan:6s:720p": 334,
  "happywan:7s:720p": 390, "happywan:8s:720p": 445, "happywan:9s:720p": 501, "happywan:10s:720p": 556, "happywan:11s:720p": 612,
  "happywan:12s:720p": 668, "happywan:13s:720p": 723, "happywan:14s:720p": 779, "happywan:15s:720p": 834, "happywan:16s:720p": 890,
  "happywan:17s:720p": 946, "happywan:18s:720p": 1001, "happywan:19s:720p": 1057, "happywan:20s:720p": 1112, "happywan:21s:720p": 1168,
  "happywan:22s:720p": 1224, "happywan:23s:720p": 1279, "happywan:24s:720p": 1335, "happywan:25s:720p": 1390, "happywan:26s:720p": 1446,
  "happywan:27s:720p": 1502, "happywan:28s:720p": 1557, "happywan:29s:720p": 1613, "happywan:30s:720p": 1668, "happywan:31s:720p": 1724,
  "happywan:32s:720p": 1780, "happywan:33s:720p": 1835, "happywan:34s:720p": 1891, "happywan:35s:720p": 1946, "happywan:36s:720p": 2002,
  "happywan:37s:720p": 2058, "happywan:38s:720p": 2113, "happywan:39s:720p": 2169, "happywan:40s:720p": 2224, "happywan:41s:720p": 2280,
  "happywan:42s:720p": 2336, "happywan:43s:720p": 2391, "happywan:44s:720p": 2447, "happywan:45s:720p": 2502,
  // 1080p — 125 per second
  "happywan:2s:1080p": 250, "happywan:3s:1080p": 375, "happywan:4s:1080p": 500, "happywan:5s:1080p": 625, "happywan:6s:1080p": 750,
  "happywan:7s:1080p": 875, "happywan:8s:1080p": 1000, "happywan:9s:1080p": 1125, "happywan:10s:1080p": 1250, "happywan:11s:1080p": 1375,
  "happywan:12s:1080p": 1500, "happywan:13s:1080p": 1625, "happywan:14s:1080p": 1750, "happywan:15s:1080p": 1875, "happywan:16s:1080p": 2000,
  "happywan:17s:1080p": 2125, "happywan:18s:1080p": 2250, "happywan:19s:1080p": 2375, "happywan:20s:1080p": 2500, "happywan:21s:1080p": 2625,
  "happywan:22s:1080p": 2750, "happywan:23s:1080p": 2875, "happywan:24s:1080p": 3000, "happywan:25s:1080p": 3125, "happywan:26s:1080p": 3250,
  "happywan:27s:1080p": 3375, "happywan:28s:1080p": 3500, "happywan:29s:1080p": 3625, "happywan:30s:1080p": 3750, "happywan:31s:1080p": 3875,
  "happywan:32s:1080p": 4000, "happywan:33s:1080p": 4125, "happywan:34s:1080p": 4250, "happywan:35s:1080p": 4375, "happywan:36s:1080p": 4500,
  "happywan:37s:1080p": 4625, "happywan:38s:1080p": 4750, "happywan:39s:1080p": 4875, "happywan:40s:1080p": 5000, "happywan:41s:1080p": 5125,
  "happywan:42s:1080p": 5250, "happywan:43s:1080p": 5375, "happywan:44s:1080p": 5500, "happywan:45s:1080p": 5625,
  "happywan-prime": 518,      // (5s 720p default render)
  // 480p — 49.8 per second
  "happywan-prime:2s:480p": 100, "happywan-prime:3s:480p": 150, "happywan-prime:4s:480p": 200, "happywan-prime:5s:480p": 249, "happywan-prime:6s:480p": 299,
  "happywan-prime:7s:480p": 349, "happywan-prime:8s:480p": 399, "happywan-prime:9s:480p": 449, "happywan-prime:10s:480p": 498, "happywan-prime:11s:480p": 548,
  "happywan-prime:12s:480p": 598, "happywan-prime:13s:480p": 648, "happywan-prime:14s:480p": 698, "happywan-prime:15s:480p": 747, "happywan-prime:16s:480p": 797,
  "happywan-prime:17s:480p": 847, "happywan-prime:18s:480p": 897, "happywan-prime:19s:480p": 947, "happywan-prime:20s:480p": 996, "happywan-prime:21s:480p": 1046,
  "happywan-prime:22s:480p": 1096, "happywan-prime:23s:480p": 1146, "happywan-prime:24s:480p": 1196, "happywan-prime:25s:480p": 1245, "happywan-prime:26s:480p": 1295,
  "happywan-prime:27s:480p": 1345, "happywan-prime:28s:480p": 1395, "happywan-prime:29s:480p": 1445, "happywan-prime:30s:480p": 1494, "happywan-prime:31s:480p": 1544,
  "happywan-prime:32s:480p": 1594, "happywan-prime:33s:480p": 1644, "happywan-prime:34s:480p": 1694, "happywan-prime:35s:480p": 1743, "happywan-prime:36s:480p": 1793,
  "happywan-prime:37s:480p": 1843, "happywan-prime:38s:480p": 1893, "happywan-prime:39s:480p": 1943, "happywan-prime:40s:480p": 1992, "happywan-prime:41s:480p": 2042,
  "happywan-prime:42s:480p": 2092, "happywan-prime:43s:480p": 2142, "happywan-prime:44s:480p": 2192, "happywan-prime:45s:480p": 2241,
  // 720p — 103.6 per second
  "happywan-prime:2s:720p": 208, "happywan-prime:3s:720p": 311, "happywan-prime:4s:720p": 415, "happywan-prime:5s:720p": 518, "happywan-prime:6s:720p": 622,
  "happywan-prime:7s:720p": 726, "happywan-prime:8s:720p": 829, "happywan-prime:9s:720p": 933, "happywan-prime:10s:720p": 1036, "happywan-prime:11s:720p": 1140,
  "happywan-prime:12s:720p": 1244, "happywan-prime:13s:720p": 1347, "happywan-prime:14s:720p": 1451, "happywan-prime:15s:720p": 1554, "happywan-prime:16s:720p": 1658,
  "happywan-prime:17s:720p": 1762, "happywan-prime:18s:720p": 1865, "happywan-prime:19s:720p": 1969, "happywan-prime:20s:720p": 2072, "happywan-prime:21s:720p": 2176,
  "happywan-prime:22s:720p": 2280, "happywan-prime:23s:720p": 2383, "happywan-prime:24s:720p": 2487, "happywan-prime:25s:720p": 2590, "happywan-prime:26s:720p": 2694,
  "happywan-prime:27s:720p": 2798, "happywan-prime:28s:720p": 2901, "happywan-prime:29s:720p": 3005, "happywan-prime:30s:720p": 3108, "happywan-prime:31s:720p": 3212,
  "happywan-prime:32s:720p": 3316, "happywan-prime:33s:720p": 3419, "happywan-prime:34s:720p": 3523, "happywan-prime:35s:720p": 3626, "happywan-prime:36s:720p": 3730,
  "happywan-prime:37s:720p": 3834, "happywan-prime:38s:720p": 3937, "happywan-prime:39s:720p": 4041, "happywan-prime:40s:720p": 4144, "happywan-prime:41s:720p": 4248,
  "happywan-prime:42s:720p": 4352, "happywan-prime:43s:720p": 4455, "happywan-prime:44s:720p": 4559, "happywan-prime:45s:720p": 4662,
  // 1080p — 233 per second
  "happywan-prime:2s:1080p": 466, "happywan-prime:3s:1080p": 699, "happywan-prime:4s:1080p": 932, "happywan-prime:5s:1080p": 1165, "happywan-prime:6s:1080p": 1398,
  "happywan-prime:7s:1080p": 1631, "happywan-prime:8s:1080p": 1864, "happywan-prime:9s:1080p": 2097, "happywan-prime:10s:1080p": 2330, "happywan-prime:11s:1080p": 2563,
  "happywan-prime:12s:1080p": 2796, "happywan-prime:13s:1080p": 3029, "happywan-prime:14s:1080p": 3262, "happywan-prime:15s:1080p": 3495, "happywan-prime:16s:1080p": 3728,
  "happywan-prime:17s:1080p": 3961, "happywan-prime:18s:1080p": 4194, "happywan-prime:19s:1080p": 4427, "happywan-prime:20s:1080p": 4660, "happywan-prime:21s:1080p": 4893,
  "happywan-prime:22s:1080p": 5126, "happywan-prime:23s:1080p": 5359, "happywan-prime:24s:1080p": 5592, "happywan-prime:25s:1080p": 5825, "happywan-prime:26s:1080p": 6058,
  "happywan-prime:27s:1080p": 6291, "happywan-prime:28s:1080p": 6524, "happywan-prime:29s:1080p": 6757, "happywan-prime:30s:1080p": 6990, "happywan-prime:31s:1080p": 7223,
  "happywan-prime:32s:1080p": 7456, "happywan-prime:33s:1080p": 7689, "happywan-prime:34s:1080p": 7922, "happywan-prime:35s:1080p": 8155, "happywan-prime:36s:1080p": 8388,
  "happywan-prime:37s:1080p": 8621, "happywan-prime:38s:1080p": 8854, "happywan-prime:39s:1080p": 9087, "happywan-prime:40s:1080p": 9320, "happywan-prime:41s:1080p": 9553,
  "happywan-prime:42s:1080p": 9786, "happywan-prime:43s:1080p": 10019, "happywan-prime:44s:1080p": 10252, "happywan-prime:45s:1080p": 10485,
  // 4K — 424.4 per second (decided 2026-12-19, migration 975)
  "happywan-prime:2s:4k": 849, "happywan-prime:3s:4k": 1274, "happywan-prime:4s:4k": 1698, "happywan-prime:5s:4k": 2122, "happywan-prime:6s:4k": 2547,
  "happywan-prime:7s:4k": 2971, "happywan-prime:8s:4k": 3396, "happywan-prime:9s:4k": 3820, "happywan-prime:10s:4k": 4244, "happywan-prime:11s:4k": 4669,
  "happywan-prime:12s:4k": 5093, "happywan-prime:13s:4k": 5518, "happywan-prime:14s:4k": 5942, "happywan-prime:15s:4k": 6366, "happywan-prime:16s:4k": 6791,
  "happywan-prime:17s:4k": 7215, "happywan-prime:18s:4k": 7640, "happywan-prime:19s:4k": 8064, "happywan-prime:20s:4k": 8488, "happywan-prime:21s:4k": 8913,
  "happywan-prime:22s:4k": 9337, "happywan-prime:23s:4k": 9762, "happywan-prime:24s:4k": 10186, "happywan-prime:25s:4k": 10610, "happywan-prime:26s:4k": 11035,
  "happywan-prime:27s:4k": 11459, "happywan-prime:28s:4k": 11884, "happywan-prime:29s:4k": 12308, "happywan-prime:30s:4k": 12732, "happywan-prime:31s:4k": 13157,
  "happywan-prime:32s:4k": 13581, "happywan-prime:33s:4k": 14006, "happywan-prime:34s:4k": 14430, "happywan-prime:35s:4k": 14854, "happywan-prime:36s:4k": 15279,
  "happywan-prime:37s:4k": 15703, "happywan-prime:38s:4k": 16128, "happywan-prime:39s:4k": 16552, "happywan-prime:40s:4k": 16976, "happywan-prime:41s:4k": 17401,
  "happywan-prime:42s:4k": 17825, "happywan-prime:43s:4k": 18250, "happywan-prime:44s:4k": 18674, "happywan-prime:45s:4k": 19098,
  // 480p — 29.88 per second
  "happywan-prime-ref-video:2s:480p": 60, "happywan-prime-ref-video:3s:480p": 90, "happywan-prime-ref-video:4s:480p": 120, "happywan-prime-ref-video:5s:480p": 150, "happywan-prime-ref-video:6s:480p": 180,
  "happywan-prime-ref-video:7s:480p": 210, "happywan-prime-ref-video:8s:480p": 240, "happywan-prime-ref-video:9s:480p": 269, "happywan-prime-ref-video:10s:480p": 299, "happywan-prime-ref-video:11s:480p": 329,
  "happywan-prime-ref-video:12s:480p": 359, "happywan-prime-ref-video:13s:480p": 389, "happywan-prime-ref-video:14s:480p": 419, "happywan-prime-ref-video:15s:480p": 449, "happywan-prime-ref-video:16s:480p": 479,
  "happywan-prime-ref-video:17s:480p": 508, "happywan-prime-ref-video:18s:480p": 538, "happywan-prime-ref-video:19s:480p": 568, "happywan-prime-ref-video:20s:480p": 598, "happywan-prime-ref-video:21s:480p": 628,
  "happywan-prime-ref-video:22s:480p": 658, "happywan-prime-ref-video:23s:480p": 688, "happywan-prime-ref-video:24s:480p": 718, "happywan-prime-ref-video:25s:480p": 747, "happywan-prime-ref-video:26s:480p": 777,
  "happywan-prime-ref-video:27s:480p": 807, "happywan-prime-ref-video:28s:480p": 837, "happywan-prime-ref-video:29s:480p": 867, "happywan-prime-ref-video:30s:480p": 897, "happywan-prime-ref-video:31s:480p": 927,
  "happywan-prime-ref-video:32s:480p": 957, "happywan-prime-ref-video:33s:480p": 987, "happywan-prime-ref-video:34s:480p": 1016, "happywan-prime-ref-video:35s:480p": 1046, "happywan-prime-ref-video:36s:480p": 1076,
  "happywan-prime-ref-video:37s:480p": 1106, "happywan-prime-ref-video:38s:480p": 1136, "happywan-prime-ref-video:39s:480p": 1166, "happywan-prime-ref-video:40s:480p": 1196, "happywan-prime-ref-video:41s:480p": 1226,
  "happywan-prime-ref-video:42s:480p": 1255, "happywan-prime-ref-video:43s:480p": 1285, "happywan-prime-ref-video:44s:480p": 1315, "happywan-prime-ref-video:45s:480p": 1345,
  // 720p — 62.16 per second
  "happywan-prime-ref-video:2s:720p": 125, "happywan-prime-ref-video:3s:720p": 187, "happywan-prime-ref-video:4s:720p": 249, "happywan-prime-ref-video:5s:720p": 311, "happywan-prime-ref-video:6s:720p": 373,
  "happywan-prime-ref-video:7s:720p": 436, "happywan-prime-ref-video:8s:720p": 498, "happywan-prime-ref-video:9s:720p": 560, "happywan-prime-ref-video:10s:720p": 622, "happywan-prime-ref-video:11s:720p": 684,
  "happywan-prime-ref-video:12s:720p": 746, "happywan-prime-ref-video:13s:720p": 809, "happywan-prime-ref-video:14s:720p": 871, "happywan-prime-ref-video:15s:720p": 933, "happywan-prime-ref-video:16s:720p": 995,
  "happywan-prime-ref-video:17s:720p": 1057, "happywan-prime-ref-video:18s:720p": 1119, "happywan-prime-ref-video:19s:720p": 1182, "happywan-prime-ref-video:20s:720p": 1244, "happywan-prime-ref-video:21s:720p": 1306,
  "happywan-prime-ref-video:22s:720p": 1368, "happywan-prime-ref-video:23s:720p": 1430, "happywan-prime-ref-video:24s:720p": 1492, "happywan-prime-ref-video:25s:720p": 1554, "happywan-prime-ref-video:26s:720p": 1617,
  "happywan-prime-ref-video:27s:720p": 1679, "happywan-prime-ref-video:28s:720p": 1741, "happywan-prime-ref-video:29s:720p": 1803, "happywan-prime-ref-video:30s:720p": 1865, "happywan-prime-ref-video:31s:720p": 1927,
  "happywan-prime-ref-video:32s:720p": 1990, "happywan-prime-ref-video:33s:720p": 2052, "happywan-prime-ref-video:34s:720p": 2114, "happywan-prime-ref-video:35s:720p": 2176, "happywan-prime-ref-video:36s:720p": 2238,
  "happywan-prime-ref-video:37s:720p": 2300, "happywan-prime-ref-video:38s:720p": 2363, "happywan-prime-ref-video:39s:720p": 2425, "happywan-prime-ref-video:40s:720p": 2487, "happywan-prime-ref-video:41s:720p": 2549,
  "happywan-prime-ref-video:42s:720p": 2611, "happywan-prime-ref-video:43s:720p": 2673, "happywan-prime-ref-video:44s:720p": 2736, "happywan-prime-ref-video:45s:720p": 2798,
  // 1080p — 139.8 per second
  "happywan-prime-ref-video:2s:1080p": 280, "happywan-prime-ref-video:3s:1080p": 420, "happywan-prime-ref-video:4s:1080p": 560, "happywan-prime-ref-video:5s:1080p": 699, "happywan-prime-ref-video:6s:1080p": 839,
  "happywan-prime-ref-video:7s:1080p": 979, "happywan-prime-ref-video:8s:1080p": 1119, "happywan-prime-ref-video:9s:1080p": 1259, "happywan-prime-ref-video:10s:1080p": 1398, "happywan-prime-ref-video:11s:1080p": 1538,
  "happywan-prime-ref-video:12s:1080p": 1678, "happywan-prime-ref-video:13s:1080p": 1818, "happywan-prime-ref-video:14s:1080p": 1958, "happywan-prime-ref-video:15s:1080p": 2097, "happywan-prime-ref-video:16s:1080p": 2237,
  "happywan-prime-ref-video:17s:1080p": 2377, "happywan-prime-ref-video:18s:1080p": 2517, "happywan-prime-ref-video:19s:1080p": 2657, "happywan-prime-ref-video:20s:1080p": 2796, "happywan-prime-ref-video:21s:1080p": 2936,
  "happywan-prime-ref-video:22s:1080p": 3076, "happywan-prime-ref-video:23s:1080p": 3216, "happywan-prime-ref-video:24s:1080p": 3356, "happywan-prime-ref-video:25s:1080p": 3495, "happywan-prime-ref-video:26s:1080p": 3635,
  "happywan-prime-ref-video:27s:1080p": 3775, "happywan-prime-ref-video:28s:1080p": 3915, "happywan-prime-ref-video:29s:1080p": 4055, "happywan-prime-ref-video:30s:1080p": 4194, "happywan-prime-ref-video:31s:1080p": 4334,
  "happywan-prime-ref-video:32s:1080p": 4474, "happywan-prime-ref-video:33s:1080p": 4614, "happywan-prime-ref-video:34s:1080p": 4754, "happywan-prime-ref-video:35s:1080p": 4893, "happywan-prime-ref-video:36s:1080p": 5033,
  "happywan-prime-ref-video:37s:1080p": 5173, "happywan-prime-ref-video:38s:1080p": 5313, "happywan-prime-ref-video:39s:1080p": 5453, "happywan-prime-ref-video:40s:1080p": 5592, "happywan-prime-ref-video:41s:1080p": 5732,
  "happywan-prime-ref-video:42s:1080p": 5872, "happywan-prime-ref-video:43s:1080p": 6012, "happywan-prime-ref-video:44s:1080p": 6152, "happywan-prime-ref-video:45s:1080p": 6291,
  // 4K — 258 per second (decided 2026-12-19, migration 975)
  "happywan-prime-ref-video:2s:4k": 516, "happywan-prime-ref-video:3s:4k": 774, "happywan-prime-ref-video:4s:4k": 1032, "happywan-prime-ref-video:5s:4k": 1290, "happywan-prime-ref-video:6s:4k": 1548,
  "happywan-prime-ref-video:7s:4k": 1806, "happywan-prime-ref-video:8s:4k": 2064, "happywan-prime-ref-video:9s:4k": 2322, "happywan-prime-ref-video:10s:4k": 2580, "happywan-prime-ref-video:11s:4k": 2838,
  "happywan-prime-ref-video:12s:4k": 3096, "happywan-prime-ref-video:13s:4k": 3354, "happywan-prime-ref-video:14s:4k": 3612, "happywan-prime-ref-video:15s:4k": 3870, "happywan-prime-ref-video:16s:4k": 4128,
  "happywan-prime-ref-video:17s:4k": 4386, "happywan-prime-ref-video:18s:4k": 4644, "happywan-prime-ref-video:19s:4k": 4902, "happywan-prime-ref-video:20s:4k": 5160, "happywan-prime-ref-video:21s:4k": 5418,
  "happywan-prime-ref-video:22s:4k": 5676, "happywan-prime-ref-video:23s:4k": 5934, "happywan-prime-ref-video:24s:4k": 6192, "happywan-prime-ref-video:25s:4k": 6450, "happywan-prime-ref-video:26s:4k": 6708,
  "happywan-prime-ref-video:27s:4k": 6966, "happywan-prime-ref-video:28s:4k": 7224, "happywan-prime-ref-video:29s:4k": 7482, "happywan-prime-ref-video:30s:4k": 7740, "happywan-prime-ref-video:31s:4k": 7998,
  "happywan-prime-ref-video:32s:4k": 8256, "happywan-prime-ref-video:33s:4k": 8514, "happywan-prime-ref-video:34s:4k": 8772, "happywan-prime-ref-video:35s:4k": 9030, "happywan-prime-ref-video:36s:4k": 9288,
  "happywan-prime-ref-video:37s:4k": 9546, "happywan-prime-ref-video:38s:4k": 9804, "happywan-prime-ref-video:39s:4k": 10062, "happywan-prime-ref-video:40s:4k": 10320, "happywan-prime-ref-video:41s:4k": 10578,
  "happywan-prime-ref-video:42s:4k": 10836, "happywan-prime-ref-video:43s:4k": 11094, "happywan-prime-ref-video:44s:4k": 11352, "happywan-prime-ref-video:45s:4k": 11610,
  // HappyWan Prime HDR (decided 2026-12-19, migration 975): its OWN add-on
  //    line on the OUTPUT seconds only, beside the clip's 4K row, as Kling
  //    4.0's (`videoHdrAddonCreditId`, catalog `hdr`): 66.6 per second,
  //    rounded up. Never on the reference clips' input part.
  // 4K — 66.6 per second
  "happywan-prime-hdr:2s:4k": 134, "happywan-prime-hdr:3s:4k": 200, "happywan-prime-hdr:4s:4k": 267, "happywan-prime-hdr:5s:4k": 333, "happywan-prime-hdr:6s:4k": 400,
  "happywan-prime-hdr:7s:4k": 467, "happywan-prime-hdr:8s:4k": 533, "happywan-prime-hdr:9s:4k": 600, "happywan-prime-hdr:10s:4k": 666, "happywan-prime-hdr:11s:4k": 733,
  "happywan-prime-hdr:12s:4k": 800, "happywan-prime-hdr:13s:4k": 866, "happywan-prime-hdr:14s:4k": 933, "happywan-prime-hdr:15s:4k": 999, "happywan-prime-hdr:16s:4k": 1066,
  "happywan-prime-hdr:17s:4k": 1133, "happywan-prime-hdr:18s:4k": 1199, "happywan-prime-hdr:19s:4k": 1266, "happywan-prime-hdr:20s:4k": 1332, "happywan-prime-hdr:21s:4k": 1399,
  "happywan-prime-hdr:22s:4k": 1466, "happywan-prime-hdr:23s:4k": 1532, "happywan-prime-hdr:24s:4k": 1599, "happywan-prime-hdr:25s:4k": 1665, "happywan-prime-hdr:26s:4k": 1732,
  "happywan-prime-hdr:27s:4k": 1799, "happywan-prime-hdr:28s:4k": 1865, "happywan-prime-hdr:29s:4k": 1932, "happywan-prime-hdr:30s:4k": 1998, "happywan-prime-hdr:31s:4k": 2065,
  "happywan-prime-hdr:32s:4k": 2132, "happywan-prime-hdr:33s:4k": 2198, "happywan-prime-hdr:34s:4k": 2265, "happywan-prime-hdr:35s:4k": 2331, "happywan-prime-hdr:36s:4k": 2398,
  "happywan-prime-hdr:37s:4k": 2465, "happywan-prime-hdr:38s:4k": 2531, "happywan-prime-hdr:39s:4k": 2598, "happywan-prime-hdr:40s:4k": 2664, "happywan-prime-hdr:41s:4k": 2731,
  "happywan-prime-hdr:42s:4k": 2798, "happywan-prime-hdr:43s:4k": 2864, "happywan-prime-hdr:44s:4k": 2931, "happywan-prime-hdr:45s:4k": 2997,
  // ── Vidu Q4 (KIE vidu-q4/image-to-video + vidu-q4/reference-to-video) ──
  //    ONE per-second ladder for both endpoints and for audio on or off:
  //    credits = the tier's per-second base rate × seconds, rounded UP to the
  //    next 10 (the minimax-h3 / seedance-2-5 rule). Base per second:
  //    540p 18, 720p 38, 1080p 48, 2k 76, 4k 156.
  //    ONE ROW PER SECOND across 3-16s — the tier lookup snaps UP and falls back
  //    to the LAST tier, and commit_credits only ever refunds a surplus.
  //    The bare id is the DEFAULT render (5s @ 720p): PRICING_DEFAULT_RESOLUTION
  //    ["vidu-q4"] = "720p" (@nodaro/shared), the tier runViduQ4 sends when the
  //    request omits `resolution`. No "-ref" and no ":audio" dimension.
  //    Machine-generated with migration 533 — never edit one value by hand.
  "vidu-q4": 190,                 // (5s 720p default render)
  // 540p
  "vidu-q4:3s:540p": 60, "vidu-q4:4s:540p": 80, "vidu-q4:5s:540p": 90, "vidu-q4:6s:540p": 110, "vidu-q4:7s:540p": 130,
  "vidu-q4:8s:540p": 150, "vidu-q4:9s:540p": 170, "vidu-q4:10s:540p": 180, "vidu-q4:11s:540p": 200, "vidu-q4:12s:540p": 220,
  "vidu-q4:13s:540p": 240, "vidu-q4:14s:540p": 260, "vidu-q4:15s:540p": 270, "vidu-q4:16s:540p": 290,
  // 720p
  "vidu-q4:3s:720p": 120, "vidu-q4:4s:720p": 160, "vidu-q4:5s:720p": 190, "vidu-q4:6s:720p": 230, "vidu-q4:7s:720p": 270,
  "vidu-q4:8s:720p": 310, "vidu-q4:9s:720p": 350, "vidu-q4:10s:720p": 380, "vidu-q4:11s:720p": 420, "vidu-q4:12s:720p": 460,
  "vidu-q4:13s:720p": 500, "vidu-q4:14s:720p": 540, "vidu-q4:15s:720p": 570, "vidu-q4:16s:720p": 610,
  // 1080p
  "vidu-q4:3s:1080p": 150, "vidu-q4:4s:1080p": 200, "vidu-q4:5s:1080p": 240, "vidu-q4:6s:1080p": 290, "vidu-q4:7s:1080p": 340,
  "vidu-q4:8s:1080p": 390, "vidu-q4:9s:1080p": 440, "vidu-q4:10s:1080p": 480, "vidu-q4:11s:1080p": 530, "vidu-q4:12s:1080p": 580,
  "vidu-q4:13s:1080p": 630, "vidu-q4:14s:1080p": 680, "vidu-q4:15s:1080p": 720, "vidu-q4:16s:1080p": 770,
  // 2k
  "vidu-q4:3s:2k": 230, "vidu-q4:4s:2k": 310, "vidu-q4:5s:2k": 380, "vidu-q4:6s:2k": 460, "vidu-q4:7s:2k": 540,
  "vidu-q4:8s:2k": 610, "vidu-q4:9s:2k": 690, "vidu-q4:10s:2k": 760, "vidu-q4:11s:2k": 840, "vidu-q4:12s:2k": 920,
  "vidu-q4:13s:2k": 990, "vidu-q4:14s:2k": 1070, "vidu-q4:15s:2k": 1140, "vidu-q4:16s:2k": 1220,
  // 4k
  "vidu-q4:3s:4k": 470, "vidu-q4:4s:4k": 630, "vidu-q4:5s:4k": 780, "vidu-q4:6s:4k": 940, "vidu-q4:7s:4k": 1100,
  "vidu-q4:8s:4k": 1250, "vidu-q4:9s:4k": 1410, "vidu-q4:10s:4k": 1560, "vidu-q4:11s:4k": 1720, "vidu-q4:12s:4k": 1880,
  "vidu-q4:13s:4k": 2030, "vidu-q4:14s:4k": 2190, "vidu-q4:15s:4k": 2340, "vidu-q4:16s:4k": 2500,
  // ── MAGI-2 (KIE magi-2/text-to-video + image-to-video + reference-to-video) ──
  //    ONE per-second ladder for all three task models, for sound on or off and
  //    whatever references a run carries: credits = 40 × seconds of output
  //    video (repriced 2026-11-30, migration 881 — the listed price of a run on
  //    the alternate route, which bills a run's output seconds only: reference
  //    images, videos and audio add nothing). 1080p is the only resolution.
  //    ONE ROW PER SECOND across 4-30s — the tier lookup snaps UP and falls back
  //    to the LAST tier. The bare id is the DEFAULT render (5s @ 1080p, the
  //    catalog's defaultDuration). Change these only with their model_pricing
  //    migration.
  "magi-2": 200,                  // (5s 1080p default render)
  "magi-2:4s:1080p": 160, "magi-2:5s:1080p": 200, "magi-2:6s:1080p": 240, "magi-2:7s:1080p": 280, "magi-2:8s:1080p": 320,
  "magi-2:9s:1080p": 360, "magi-2:10s:1080p": 400, "magi-2:11s:1080p": 440, "magi-2:12s:1080p": 480, "magi-2:13s:1080p": 520,
  "magi-2:14s:1080p": 560, "magi-2:15s:1080p": 600, "magi-2:16s:1080p": 640, "magi-2:17s:1080p": 680, "magi-2:18s:1080p": 720,
  "magi-2:19s:1080p": 760, "magi-2:20s:1080p": 800, "magi-2:21s:1080p": 840, "magi-2:22s:1080p": 880, "magi-2:23s:1080p": 920,
  "magi-2:24s:1080p": 960, "magi-2:25s:1080p": 1000, "magi-2:26s:1080p": 1040, "magi-2:27s:1080p": 1080, "magi-2:28s:1080p": 1120,
  "magi-2:29s:1080p": 1160, "magi-2:30s:1080p": 1200,
  // ── Muse Video 2.0 (KIE muse/video-2-0, decided 2026-12-19) ──
  //    ONE per-second ladder at 720p (its only size): credits = 15 × seconds of
  //    output video, 4-30s, whatever references a run carries (they are not
  //    billed) and sound always on. The bare id is the DEFAULT render (10s @
  //    720p). An automatic length (-1) is held at 30s and settled on the
  //    delivered whole seconds. Change these only with their model_pricing
  //    migration.
  "muse-video-2": 150,            // (10s 720p default render)
  "muse-video-2:4s:720p": 60, "muse-video-2:5s:720p": 75, "muse-video-2:6s:720p": 90, "muse-video-2:7s:720p": 105, "muse-video-2:8s:720p": 120,
  "muse-video-2:9s:720p": 135, "muse-video-2:10s:720p": 150, "muse-video-2:11s:720p": 165, "muse-video-2:12s:720p": 180, "muse-video-2:13s:720p": 195,
  "muse-video-2:14s:720p": 210, "muse-video-2:15s:720p": 225, "muse-video-2:16s:720p": 240, "muse-video-2:17s:720p": 255, "muse-video-2:18s:720p": 270,
  "muse-video-2:19s:720p": 285, "muse-video-2:20s:720p": 300, "muse-video-2:21s:720p": 315, "muse-video-2:22s:720p": 330, "muse-video-2:23s:720p": 345,
  "muse-video-2:24s:720p": 360, "muse-video-2:25s:720p": 375, "muse-video-2:26s:720p": 390, "muse-video-2:27s:720p": 405, "muse-video-2:28s:720p": 420,
  "muse-video-2:29s:720p": 435, "muse-video-2:30s:720p": 450,
  // ── Kling 4.0 (KIE kling-4.0/reference-to-video + kling-4.0/keyframe-to-video) ──
  //    Two ids, one per endpoint, ONE ROW PER SECOND across 3-30s at 720p /
  //    1080p (4K below): credits = KIE cr/s × seconds × 2.5, rounded UP to the next 10
  //    (the wan-3 / gemini-omni rule). KIE cr/s: 28.5 @720p, 42.5 @1080p on
  //    both endpoints. `kling-4` adds `-ref` rows for a run with a reference
  //    VIDEO, from KIE's with-video rate (17 / 25.5 cr/s): they price one
  //    second of BILLED duration — the reservation scales the 8s row ÷ 8 by
  //    output + max(output, input seconds) (ee/billing/seedance2-ref-video-credits.ts).
  //    The bare ids are the DEFAULT render (5s @ 720p). Audio is always on and
  //    priced in. Machine-generated with migration 556 — never edit one value by hand.
  "kling-4": 360,         // (5s 720p default render)
  "kling-4:3s:720p": 220, "kling-4:4s:720p": 290, "kling-4:5s:720p": 360, "kling-4:6s:720p": 430, "kling-4:7s:720p": 500,
  "kling-4:8s:720p": 570, "kling-4:9s:720p": 650, "kling-4:10s:720p": 720, "kling-4:11s:720p": 790, "kling-4:12s:720p": 860,
  "kling-4:13s:720p": 930, "kling-4:14s:720p": 1000, "kling-4:15s:720p": 1070, "kling-4:16s:720p": 1140, "kling-4:17s:720p": 1220,
  "kling-4:18s:720p": 1290, "kling-4:19s:720p": 1360, "kling-4:20s:720p": 1430, "kling-4:21s:720p": 1500, "kling-4:22s:720p": 1570,
  "kling-4:23s:720p": 1640, "kling-4:24s:720p": 1710, "kling-4:25s:720p": 1790, "kling-4:26s:720p": 1860, "kling-4:27s:720p": 1930,
  "kling-4:28s:720p": 2000, "kling-4:29s:720p": 2070, "kling-4:30s:720p": 2140,
  "kling-4:3s:1080p": 320, "kling-4:4s:1080p": 430, "kling-4:5s:1080p": 540, "kling-4:6s:1080p": 640, "kling-4:7s:1080p": 750,
  "kling-4:8s:1080p": 850, "kling-4:9s:1080p": 960, "kling-4:10s:1080p": 1070, "kling-4:11s:1080p": 1170, "kling-4:12s:1080p": 1280,
  "kling-4:13s:1080p": 1390, "kling-4:14s:1080p": 1490, "kling-4:15s:1080p": 1600, "kling-4:16s:1080p": 1700, "kling-4:17s:1080p": 1810,
  "kling-4:18s:1080p": 1920, "kling-4:19s:1080p": 2020, "kling-4:20s:1080p": 2130, "kling-4:21s:1080p": 2240, "kling-4:22s:1080p": 2340,
  "kling-4:23s:1080p": 2450, "kling-4:24s:1080p": 2550, "kling-4:25s:1080p": 2660, "kling-4:26s:1080p": 2770, "kling-4:27s:1080p": 2870,
  "kling-4:28s:1080p": 2980, "kling-4:29s:1080p": 3090, "kling-4:30s:1080p": 3190,
  "kling-4:3s:720p-ref": 130, "kling-4:4s:720p-ref": 170, "kling-4:5s:720p-ref": 220, "kling-4:6s:720p-ref": 260, "kling-4:7s:720p-ref": 300,
  "kling-4:8s:720p-ref": 340, "kling-4:9s:720p-ref": 390, "kling-4:10s:720p-ref": 430, "kling-4:11s:720p-ref": 470, "kling-4:12s:720p-ref": 510,
  "kling-4:13s:720p-ref": 560, "kling-4:14s:720p-ref": 600, "kling-4:15s:720p-ref": 640, "kling-4:16s:720p-ref": 680, "kling-4:17s:720p-ref": 730,
  "kling-4:18s:720p-ref": 770, "kling-4:19s:720p-ref": 810, "kling-4:20s:720p-ref": 850, "kling-4:21s:720p-ref": 900, "kling-4:22s:720p-ref": 940,
  "kling-4:23s:720p-ref": 980, "kling-4:24s:720p-ref": 1020, "kling-4:25s:720p-ref": 1070, "kling-4:26s:720p-ref": 1110, "kling-4:27s:720p-ref": 1150,
  "kling-4:28s:720p-ref": 1190, "kling-4:29s:720p-ref": 1240, "kling-4:30s:720p-ref": 1280,
  "kling-4:3s:1080p-ref": 200, "kling-4:4s:1080p-ref": 260, "kling-4:5s:1080p-ref": 320, "kling-4:6s:1080p-ref": 390, "kling-4:7s:1080p-ref": 450,
  "kling-4:8s:1080p-ref": 510, "kling-4:9s:1080p-ref": 580, "kling-4:10s:1080p-ref": 640, "kling-4:11s:1080p-ref": 710, "kling-4:12s:1080p-ref": 770,
  "kling-4:13s:1080p-ref": 830, "kling-4:14s:1080p-ref": 900, "kling-4:15s:1080p-ref": 960, "kling-4:16s:1080p-ref": 1020, "kling-4:17s:1080p-ref": 1090,
  "kling-4:18s:1080p-ref": 1150, "kling-4:19s:1080p-ref": 1220, "kling-4:20s:1080p-ref": 1280, "kling-4:21s:1080p-ref": 1340, "kling-4:22s:1080p-ref": 1410,
  "kling-4:23s:1080p-ref": 1470, "kling-4:24s:1080p-ref": 1530, "kling-4:25s:1080p-ref": 1600, "kling-4:26s:1080p-ref": 1660, "kling-4:27s:1080p-ref": 1730,
  "kling-4:28s:1080p-ref": 1790, "kling-4:29s:1080p-ref": 1850, "kling-4:30s:1080p-ref": 1920,
  "kling-4-keyframes": 360,  // (5s 720p default render)
  "kling-4-keyframes:3s:720p": 220, "kling-4-keyframes:4s:720p": 290, "kling-4-keyframes:5s:720p": 360, "kling-4-keyframes:6s:720p": 430, "kling-4-keyframes:7s:720p": 500,
  "kling-4-keyframes:8s:720p": 570, "kling-4-keyframes:9s:720p": 650, "kling-4-keyframes:10s:720p": 720, "kling-4-keyframes:11s:720p": 790, "kling-4-keyframes:12s:720p": 860,
  "kling-4-keyframes:13s:720p": 930, "kling-4-keyframes:14s:720p": 1000, "kling-4-keyframes:15s:720p": 1070, "kling-4-keyframes:16s:720p": 1140, "kling-4-keyframes:17s:720p": 1220,
  "kling-4-keyframes:18s:720p": 1290, "kling-4-keyframes:19s:720p": 1360, "kling-4-keyframes:20s:720p": 1430, "kling-4-keyframes:21s:720p": 1500, "kling-4-keyframes:22s:720p": 1570,
  "kling-4-keyframes:23s:720p": 1640, "kling-4-keyframes:24s:720p": 1710, "kling-4-keyframes:25s:720p": 1790, "kling-4-keyframes:26s:720p": 1860, "kling-4-keyframes:27s:720p": 1930,
  "kling-4-keyframes:28s:720p": 2000, "kling-4-keyframes:29s:720p": 2070, "kling-4-keyframes:30s:720p": 2140,
  "kling-4-keyframes:3s:1080p": 320, "kling-4-keyframes:4s:1080p": 430, "kling-4-keyframes:5s:1080p": 540, "kling-4-keyframes:6s:1080p": 640, "kling-4-keyframes:7s:1080p": 750,
  "kling-4-keyframes:8s:1080p": 850, "kling-4-keyframes:9s:1080p": 960, "kling-4-keyframes:10s:1080p": 1070, "kling-4-keyframes:11s:1080p": 1170, "kling-4-keyframes:12s:1080p": 1280,
  "kling-4-keyframes:13s:1080p": 1390, "kling-4-keyframes:14s:1080p": 1490, "kling-4-keyframes:15s:1080p": 1600, "kling-4-keyframes:16s:1080p": 1700, "kling-4-keyframes:17s:1080p": 1810,
  "kling-4-keyframes:18s:1080p": 1920, "kling-4-keyframes:19s:1080p": 2020, "kling-4-keyframes:20s:1080p": 2130, "kling-4-keyframes:21s:1080p": 2240, "kling-4-keyframes:22s:1080p": 2340,
  "kling-4-keyframes:23s:1080p": 2450, "kling-4-keyframes:24s:1080p": 2550, "kling-4-keyframes:25s:1080p": 2660, "kling-4-keyframes:26s:1080p": 2770, "kling-4-keyframes:27s:1080p": 2870,
  "kling-4-keyframes:28s:1080p": 2980, "kling-4-keyframes:29s:1080p": 3090, "kling-4-keyframes:30s:1080p": 3190,
  // ── Kling 4.0 at 4K, and the HDR add-on (decided 2026-11-22) ──
  //    4K on both ids by the same ladder rule (KIE 99 cr/s), and `kling-4`'s
  //    `-ref` rate at 4K (59 cr/s, priced on output + max(output, input
  //    seconds) like the other `-ref` rows). HDR (1080p and 4K only) is its
  //    OWN add-on line, `kling-4-hdr:<N>s:<res>`, on the OUTPUT seconds only
  //    and shared by both ids (KIE 8.5 cr/s at 1080p, 14 at 4K): it never rides
  //    the `-ref` ladder, and a reference-video settle keeps it
  //    (`videoHdrAddonCreditId`). Machine-generated with its seed migration
  //    (`*_kling_4_4k_hdr_pricing.sql`) — never edit one value by hand.
  "kling-4:3s:4k": 750, "kling-4:4s:4k": 990, "kling-4:5s:4k": 1240, "kling-4:6s:4k": 1490, "kling-4:7s:4k": 1740,
  "kling-4:8s:4k": 1980, "kling-4:9s:4k": 2230, "kling-4:10s:4k": 2480, "kling-4:11s:4k": 2730, "kling-4:12s:4k": 2970,
  "kling-4:13s:4k": 3220, "kling-4:14s:4k": 3470, "kling-4:15s:4k": 3720, "kling-4:16s:4k": 3960, "kling-4:17s:4k": 4210,
  "kling-4:18s:4k": 4460, "kling-4:19s:4k": 4710, "kling-4:20s:4k": 4950, "kling-4:21s:4k": 5200, "kling-4:22s:4k": 5450,
  "kling-4:23s:4k": 5700, "kling-4:24s:4k": 5940, "kling-4:25s:4k": 6190, "kling-4:26s:4k": 6440, "kling-4:27s:4k": 6690,
  "kling-4:28s:4k": 6930, "kling-4:29s:4k": 7180, "kling-4:30s:4k": 7430,
  "kling-4:3s:4k-ref": 450, "kling-4:4s:4k-ref": 590, "kling-4:5s:4k-ref": 740, "kling-4:6s:4k-ref": 890, "kling-4:7s:4k-ref": 1040,
  "kling-4:8s:4k-ref": 1180, "kling-4:9s:4k-ref": 1330, "kling-4:10s:4k-ref": 1480, "kling-4:11s:4k-ref": 1630, "kling-4:12s:4k-ref": 1770,
  "kling-4:13s:4k-ref": 1920, "kling-4:14s:4k-ref": 2070, "kling-4:15s:4k-ref": 2220, "kling-4:16s:4k-ref": 2360, "kling-4:17s:4k-ref": 2510,
  "kling-4:18s:4k-ref": 2660, "kling-4:19s:4k-ref": 2810, "kling-4:20s:4k-ref": 2950, "kling-4:21s:4k-ref": 3100, "kling-4:22s:4k-ref": 3250,
  "kling-4:23s:4k-ref": 3400, "kling-4:24s:4k-ref": 3540, "kling-4:25s:4k-ref": 3690, "kling-4:26s:4k-ref": 3840, "kling-4:27s:4k-ref": 3990,
  "kling-4:28s:4k-ref": 4130, "kling-4:29s:4k-ref": 4280, "kling-4:30s:4k-ref": 4430,
  "kling-4-keyframes:3s:4k": 750, "kling-4-keyframes:4s:4k": 990, "kling-4-keyframes:5s:4k": 1240, "kling-4-keyframes:6s:4k": 1490, "kling-4-keyframes:7s:4k": 1740,
  "kling-4-keyframes:8s:4k": 1980, "kling-4-keyframes:9s:4k": 2230, "kling-4-keyframes:10s:4k": 2480, "kling-4-keyframes:11s:4k": 2730, "kling-4-keyframes:12s:4k": 2970,
  "kling-4-keyframes:13s:4k": 3220, "kling-4-keyframes:14s:4k": 3470, "kling-4-keyframes:15s:4k": 3720, "kling-4-keyframes:16s:4k": 3960, "kling-4-keyframes:17s:4k": 4210,
  "kling-4-keyframes:18s:4k": 4460, "kling-4-keyframes:19s:4k": 4710, "kling-4-keyframes:20s:4k": 4950, "kling-4-keyframes:21s:4k": 5200, "kling-4-keyframes:22s:4k": 5450,
  "kling-4-keyframes:23s:4k": 5700, "kling-4-keyframes:24s:4k": 5940, "kling-4-keyframes:25s:4k": 6190, "kling-4-keyframes:26s:4k": 6440, "kling-4-keyframes:27s:4k": 6690,
  "kling-4-keyframes:28s:4k": 6930, "kling-4-keyframes:29s:4k": 7180, "kling-4-keyframes:30s:4k": 7430,
  "kling-4-hdr:3s:1080p": 70, "kling-4-hdr:4s:1080p": 90, "kling-4-hdr:5s:1080p": 110, "kling-4-hdr:6s:1080p": 130, "kling-4-hdr:7s:1080p": 150,
  "kling-4-hdr:8s:1080p": 170, "kling-4-hdr:9s:1080p": 200, "kling-4-hdr:10s:1080p": 220, "kling-4-hdr:11s:1080p": 240, "kling-4-hdr:12s:1080p": 260,
  "kling-4-hdr:13s:1080p": 280, "kling-4-hdr:14s:1080p": 300, "kling-4-hdr:15s:1080p": 320, "kling-4-hdr:16s:1080p": 340, "kling-4-hdr:17s:1080p": 370,
  "kling-4-hdr:18s:1080p": 390, "kling-4-hdr:19s:1080p": 410, "kling-4-hdr:20s:1080p": 430, "kling-4-hdr:21s:1080p": 450, "kling-4-hdr:22s:1080p": 470,
  "kling-4-hdr:23s:1080p": 490, "kling-4-hdr:24s:1080p": 510, "kling-4-hdr:25s:1080p": 540, "kling-4-hdr:26s:1080p": 560, "kling-4-hdr:27s:1080p": 580,
  "kling-4-hdr:28s:1080p": 600, "kling-4-hdr:29s:1080p": 620, "kling-4-hdr:30s:1080p": 640,
  "kling-4-hdr:3s:4k": 110, "kling-4-hdr:4s:4k": 140, "kling-4-hdr:5s:4k": 180, "kling-4-hdr:6s:4k": 210, "kling-4-hdr:7s:4k": 250,
  "kling-4-hdr:8s:4k": 280, "kling-4-hdr:9s:4k": 320, "kling-4-hdr:10s:4k": 350, "kling-4-hdr:11s:4k": 390, "kling-4-hdr:12s:4k": 420,
  "kling-4-hdr:13s:4k": 460, "kling-4-hdr:14s:4k": 490, "kling-4-hdr:15s:4k": 530, "kling-4-hdr:16s:4k": 560, "kling-4-hdr:17s:4k": 600,
  "kling-4-hdr:18s:4k": 630, "kling-4-hdr:19s:4k": 670, "kling-4-hdr:20s:4k": 700, "kling-4-hdr:21s:4k": 740, "kling-4-hdr:22s:4k": 770,
  "kling-4-hdr:23s:4k": 810, "kling-4-hdr:24s:4k": 840, "kling-4-hdr:25s:4k": 880, "kling-4-hdr:26s:4k": 910, "kling-4-hdr:27s:4k": 950,
  "kling-4-hdr:28s:4k": 980, "kling-4-hdr:29s:4k": 1020, "kling-4-hdr:30s:4k": 1050,
  // Kling 4.5 Preview: one row per second at 480p and 1080p, and its draft's
  // 1080p finish, from KIE's rate (kling-45-preview-pricing.ts).
  ...kling45PreviewStaticCosts(),
  // ── Kling 4.0 Flash (KIE kling-4.0/flash-reference-to-video + flash-keyframe-to-video) ──
  //    ONE id over both endpoints (picked by what is wired), ONE ROW PER SECOND
  //    across 3-20s at 720p (its only tier): credits = KIE cr/s × seconds × 2.5,
  //    rounded UP to the next 10 (the Kling 4.0 rule). KIE cr/s: 17 on both
  //    endpoints. `-ref` rows for a run with a reference VIDEO, from KIE's
  //    with-video rate (11.3 cr/s): they price one second of BILLED duration —
  //    the reservation scales the 8s row ÷ 8 by output + max(output, input
  //    seconds) (ee/billing/seedance2-ref-video-credits.ts). The rounded 8s row
  //    (230) is deliberate. The bare id is the DEFAULT render (5s @ 720p).
  //    Audio is always on and priced in. Machine-generated with its seed
  //    migration (`*_kling_4_flash_pricing.sql`) — never edit one value by hand.
  "kling-4-flash": 220,   // (5s 720p default render)
  "kling-4-flash:3s:720p": 130, "kling-4-flash:4s:720p": 170, "kling-4-flash:5s:720p": 220, "kling-4-flash:6s:720p": 260, "kling-4-flash:7s:720p": 300,
  "kling-4-flash:8s:720p": 340, "kling-4-flash:9s:720p": 390, "kling-4-flash:10s:720p": 430, "kling-4-flash:11s:720p": 470, "kling-4-flash:12s:720p": 510,
  "kling-4-flash:13s:720p": 560, "kling-4-flash:14s:720p": 600, "kling-4-flash:15s:720p": 640, "kling-4-flash:16s:720p": 680, "kling-4-flash:17s:720p": 730,
  "kling-4-flash:18s:720p": 770, "kling-4-flash:19s:720p": 810, "kling-4-flash:20s:720p": 850,
  "kling-4-flash:3s:720p-ref": 90, "kling-4-flash:4s:720p-ref": 120, "kling-4-flash:5s:720p-ref": 150, "kling-4-flash:6s:720p-ref": 170, "kling-4-flash:7s:720p-ref": 200,
  "kling-4-flash:8s:720p-ref": 230, "kling-4-flash:9s:720p-ref": 260, "kling-4-flash:10s:720p-ref": 290, "kling-4-flash:11s:720p-ref": 320, "kling-4-flash:12s:720p-ref": 340,
  "kling-4-flash:13s:720p-ref": 370, "kling-4-flash:14s:720p-ref": 400, "kling-4-flash:15s:720p-ref": 430, "kling-4-flash:16s:720p-ref": 460, "kling-4-flash:17s:720p-ref": 490,
  "kling-4-flash:18s:720p-ref": 510, "kling-4-flash:19s:720p-ref": 540, "kling-4-flash:20s:720p-ref": 570,
  // PixVerse V7 — output and Fusion video seconds together.
  "pixverse-v7": 710,
  "pixverse-v7:3s:480p": 60,
  "pixverse-v7:4s:480p": 80,
  "pixverse-v7:5s:480p": 90,
  "pixverse-v7:6s:480p": 110,
  "pixverse-v7:7s:480p": 130,
  "pixverse-v7:8s:480p": 150,
  "pixverse-v7:9s:480p": 170,
  "pixverse-v7:10s:480p": 180,
  "pixverse-v7:11s:480p": 200,
  "pixverse-v7:12s:480p": 220,
  "pixverse-v7:13s:480p": 240,
  "pixverse-v7:14s:480p": 260,
  "pixverse-v7:15s:480p": 270,
  "pixverse-v7:16s:480p": 290,
  "pixverse-v7:17s:480p": 310,
  "pixverse-v7:18s:480p": 330,
  "pixverse-v7:19s:480p": 350,
  "pixverse-v7:20s:480p": 360,
  "pixverse-v7:21s:480p": 380,
  "pixverse-v7:22s:480p": 400,
  "pixverse-v7:23s:480p": 420,
  "pixverse-v7:24s:480p": 440,
  "pixverse-v7:25s:480p": 450,
  "pixverse-v7:26s:480p": 470,
  "pixverse-v7:27s:480p": 490,
  "pixverse-v7:28s:480p": 510,
  "pixverse-v7:29s:480p": 530,
  "pixverse-v7:30s:480p": 540,
  "pixverse-v7:31s:480p": 560,
  "pixverse-v7:32s:480p": 580,
  "pixverse-v7:33s:480p": 600,
  "pixverse-v7:34s:480p": 620,
  "pixverse-v7:35s:480p": 630,
  "pixverse-v7:36s:480p": 650,
  "pixverse-v7:37s:480p": 670,
  "pixverse-v7:38s:480p": 690,
  "pixverse-v7:39s:480p": 710,
  "pixverse-v7:40s:480p": 720,
  "pixverse-v7:41s:480p": 740,
  "pixverse-v7:42s:480p": 760,
  "pixverse-v7:43s:480p": 780,
  "pixverse-v7:44s:480p": 800,
  "pixverse-v7:45s:480p": 810,
  "pixverse-v7:46s:480p": 830,
  "pixverse-v7:47s:480p": 850,
  "pixverse-v7:48s:480p": 870,
  "pixverse-v7:49s:480p": 890,
  "pixverse-v7:50s:480p": 900,
  "pixverse-v7:51s:480p": 920,
  "pixverse-v7:52s:480p": 940,
  "pixverse-v7:53s:480p": 960,
  "pixverse-v7:54s:480p": 980,
  "pixverse-v7:55s:480p": 990,
  "pixverse-v7:56s:480p": 1010,
  "pixverse-v7:57s:480p": 1030,
  "pixverse-v7:58s:480p": 1050,
  "pixverse-v7:59s:480p": 1070,
  "pixverse-v7:60s:480p": 1080,
  "pixverse-v7:61s:480p": 1100,
  "pixverse-v7:62s:480p": 1120,
  "pixverse-v7:63s:480p": 1140,
  "pixverse-v7:64s:480p": 1160,
  "pixverse-v7:65s:480p": 1170,
  "pixverse-v7:66s:480p": 1190,
  "pixverse-v7:67s:480p": 1210,
  "pixverse-v7:68s:480p": 1230,
  "pixverse-v7:69s:480p": 1250,
  "pixverse-v7:70s:480p": 1260,
  "pixverse-v7:71s:480p": 1280,
  "pixverse-v7:72s:480p": 1300,
  "pixverse-v7:73s:480p": 1320,
  "pixverse-v7:74s:480p": 1340,
  "pixverse-v7:75s:480p": 1350,
  "pixverse-v7:76s:480p": 1370,
  "pixverse-v7:77s:480p": 1390,
  "pixverse-v7:78s:480p": 1410,
  "pixverse-v7:79s:480p": 1430,
  "pixverse-v7:80s:480p": 1440,
  "pixverse-v7:81s:480p": 1460,
  "pixverse-v7:82s:480p": 1480,
  "pixverse-v7:83s:480p": 1500,
  "pixverse-v7:84s:480p": 1520,
  "pixverse-v7:85s:480p": 1530,
  "pixverse-v7:86s:480p": 1550,
  "pixverse-v7:87s:480p": 1570,
  "pixverse-v7:88s:480p": 1590,
  "pixverse-v7:89s:480p": 1610,
  "pixverse-v7:90s:480p": 1620,
  "pixverse-v7:3s:720p": 110,
  "pixverse-v7:4s:720p": 150,
  "pixverse-v7:5s:720p": 180,
  "pixverse-v7:6s:720p": 220,
  "pixverse-v7:7s:720p": 250,
  "pixverse-v7:8s:720p": 290,
  "pixverse-v7:9s:720p": 320,
  "pixverse-v7:10s:720p": 360,
  "pixverse-v7:11s:720p": 400,
  "pixverse-v7:12s:720p": 430,
  "pixverse-v7:13s:720p": 470,
  "pixverse-v7:14s:720p": 500,
  "pixverse-v7:15s:720p": 540,
  "pixverse-v7:16s:720p": 570,
  "pixverse-v7:17s:720p": 610,
  "pixverse-v7:18s:720p": 640,
  "pixverse-v7:19s:720p": 680,
  "pixverse-v7:20s:720p": 710,
  "pixverse-v7:21s:720p": 750,
  "pixverse-v7:22s:720p": 790,
  "pixverse-v7:23s:720p": 820,
  "pixverse-v7:24s:720p": 860,
  "pixverse-v7:25s:720p": 890,
  "pixverse-v7:26s:720p": 930,
  "pixverse-v7:27s:720p": 960,
  "pixverse-v7:28s:720p": 1000,
  "pixverse-v7:29s:720p": 1030,
  "pixverse-v7:30s:720p": 1070,
  "pixverse-v7:31s:720p": 1110,
  "pixverse-v7:32s:720p": 1140,
  "pixverse-v7:33s:720p": 1180,
  "pixverse-v7:34s:720p": 1210,
  "pixverse-v7:35s:720p": 1250,
  "pixverse-v7:36s:720p": 1280,
  "pixverse-v7:37s:720p": 1320,
  "pixverse-v7:38s:720p": 1350,
  "pixverse-v7:39s:720p": 1390,
  "pixverse-v7:40s:720p": 1420,
  "pixverse-v7:41s:720p": 1460,
  "pixverse-v7:42s:720p": 1500,
  "pixverse-v7:43s:720p": 1530,
  "pixverse-v7:44s:720p": 1570,
  "pixverse-v7:45s:720p": 1600,
  "pixverse-v7:46s:720p": 1640,
  "pixverse-v7:47s:720p": 1670,
  "pixverse-v7:48s:720p": 1710,
  "pixverse-v7:49s:720p": 1740,
  "pixverse-v7:50s:720p": 1780,
  "pixverse-v7:51s:720p": 1820,
  "pixverse-v7:52s:720p": 1850,
  "pixverse-v7:53s:720p": 1890,
  "pixverse-v7:54s:720p": 1920,
  "pixverse-v7:55s:720p": 1960,
  "pixverse-v7:56s:720p": 1990,
  "pixverse-v7:57s:720p": 2030,
  "pixverse-v7:58s:720p": 2060,
  "pixverse-v7:59s:720p": 2100,
  "pixverse-v7:60s:720p": 2130,
  "pixverse-v7:61s:720p": 2170,
  "pixverse-v7:62s:720p": 2210,
  "pixverse-v7:63s:720p": 2240,
  "pixverse-v7:64s:720p": 2280,
  "pixverse-v7:65s:720p": 2310,
  "pixverse-v7:66s:720p": 2350,
  "pixverse-v7:67s:720p": 2380,
  "pixverse-v7:68s:720p": 2420,
  "pixverse-v7:69s:720p": 2450,
  "pixverse-v7:70s:720p": 2490,
  "pixverse-v7:71s:720p": 2530,
  "pixverse-v7:72s:720p": 2560,
  "pixverse-v7:73s:720p": 2600,
  "pixverse-v7:74s:720p": 2630,
  "pixverse-v7:75s:720p": 2670,
  "pixverse-v7:76s:720p": 2700,
  "pixverse-v7:77s:720p": 2740,
  "pixverse-v7:78s:720p": 2770,
  "pixverse-v7:79s:720p": 2810,
  "pixverse-v7:80s:720p": 2840,
  "pixverse-v7:81s:720p": 2880,
  "pixverse-v7:82s:720p": 2920,
  "pixverse-v7:83s:720p": 2950,
  "pixverse-v7:84s:720p": 2990,
  "pixverse-v7:85s:720p": 3020,
  "pixverse-v7:86s:720p": 3060,
  "pixverse-v7:87s:720p": 3090,
  "pixverse-v7:88s:720p": 3130,
  "pixverse-v7:89s:720p": 3160,
  "pixverse-v7:90s:720p": 3200,
  "pixverse-v7:3s:1080p": 220,
  "pixverse-v7:4s:1080p": 290,
  "pixverse-v7:5s:1080p": 360,
  "pixverse-v7:6s:1080p": 430,
  "pixverse-v7:7s:1080p": 500,
  "pixverse-v7:8s:1080p": 570,
  "pixverse-v7:9s:1080p": 640,
  "pixverse-v7:10s:1080p": 710,
  "pixverse-v7:11s:1080p": 790,
  "pixverse-v7:12s:1080p": 860,
  "pixverse-v7:13s:1080p": 930,
  "pixverse-v7:14s:1080p": 1000,
  "pixverse-v7:15s:1080p": 1070,
  "pixverse-v7:16s:1080p": 1140,
  "pixverse-v7:17s:1080p": 1210,
  "pixverse-v7:18s:1080p": 1280,
  "pixverse-v7:19s:1080p": 1350,
  "pixverse-v7:20s:1080p": 1420,
  "pixverse-v7:21s:1080p": 1500,
  "pixverse-v7:22s:1080p": 1570,
  "pixverse-v7:23s:1080p": 1640,
  "pixverse-v7:24s:1080p": 1710,
  "pixverse-v7:25s:1080p": 1780,
  "pixverse-v7:26s:1080p": 1850,
  "pixverse-v7:27s:1080p": 1920,
  "pixverse-v7:28s:1080p": 1990,
  "pixverse-v7:29s:1080p": 2060,
  "pixverse-v7:30s:1080p": 2130,
  "pixverse-v7:31s:1080p": 2210,
  "pixverse-v7:32s:1080p": 2280,
  "pixverse-v7:33s:1080p": 2350,
  "pixverse-v7:34s:1080p": 2420,
  "pixverse-v7:35s:1080p": 2490,
  "pixverse-v7:36s:1080p": 2560,
  "pixverse-v7:37s:1080p": 2630,
  "pixverse-v7:38s:1080p": 2700,
  "pixverse-v7:39s:1080p": 2770,
  "pixverse-v7:40s:1080p": 2840,
  "pixverse-v7:41s:1080p": 2920,
  "pixverse-v7:42s:1080p": 2990,
  "pixverse-v7:43s:1080p": 3060,
  "pixverse-v7:44s:1080p": 3130,
  "pixverse-v7:45s:1080p": 3200,
  "pixverse-v7:46s:1080p": 3270,
  "pixverse-v7:47s:1080p": 3340,
  "pixverse-v7:48s:1080p": 3410,
  "pixverse-v7:49s:1080p": 3480,
  "pixverse-v7:50s:1080p": 3550,
  "pixverse-v7:51s:1080p": 3630,
  "pixverse-v7:52s:1080p": 3700,
  "pixverse-v7:53s:1080p": 3770,
  "pixverse-v7:54s:1080p": 3840,
  "pixverse-v7:55s:1080p": 3910,
  "pixverse-v7:56s:1080p": 3980,
  "pixverse-v7:57s:1080p": 4050,
  "pixverse-v7:58s:1080p": 4120,
  "pixverse-v7:59s:1080p": 4190,
  "pixverse-v7:60s:1080p": 4260,
  "pixverse-v7:61s:1080p": 4340,
  "pixverse-v7:62s:1080p": 4410,
  "pixverse-v7:63s:1080p": 4480,
  "pixverse-v7:64s:1080p": 4550,
  "pixverse-v7:65s:1080p": 4620,
  "pixverse-v7:66s:1080p": 4690,
  "pixverse-v7:67s:1080p": 4760,
  "pixverse-v7:68s:1080p": 4830,
  "pixverse-v7:69s:1080p": 4900,
  "pixverse-v7:70s:1080p": 4970,
  "pixverse-v7:71s:1080p": 5050,
  "pixverse-v7:72s:1080p": 5120,
  "pixverse-v7:73s:1080p": 5190,
  "pixverse-v7:74s:1080p": 5260,
  "pixverse-v7:75s:1080p": 5330,
  "pixverse-v7:76s:1080p": 5400,
  "pixverse-v7:77s:1080p": 5470,
  "pixverse-v7:78s:1080p": 5540,
  "pixverse-v7:79s:1080p": 5610,
  "pixverse-v7:80s:1080p": 5680,
  "pixverse-v7:81s:1080p": 5760,
  "pixverse-v7:82s:1080p": 5830,
  "pixverse-v7:83s:1080p": 5900,
  "pixverse-v7:84s:1080p": 5970,
  "pixverse-v7:85s:1080p": 6040,
  "pixverse-v7:86s:1080p": 6110,
  "pixverse-v7:87s:1080p": 6180,
  "pixverse-v7:88s:1080p": 6250,
  "pixverse-v7:89s:1080p": 6320,
  "pixverse-v7:90s:1080p": 6390,
  "pixverse-v7:3s:2k": 410,
  "pixverse-v7:4s:2k": 540,
  "pixverse-v7:5s:2k": 670,
  "pixverse-v7:6s:2k": 810,
  "pixverse-v7:7s:2k": 940,
  "pixverse-v7:8s:2k": 1070,
  "pixverse-v7:9s:2k": 1210,
  "pixverse-v7:10s:2k": 1340,
  "pixverse-v7:11s:2k": 1470,
  "pixverse-v7:12s:2k": 1610,
  "pixverse-v7:13s:2k": 1740,
  "pixverse-v7:14s:2k": 1870,
  "pixverse-v7:15s:2k": 2010,
  "pixverse-v7:16s:2k": 2140,
  "pixverse-v7:17s:2k": 2270,
  "pixverse-v7:18s:2k": 2410,
  "pixverse-v7:19s:2k": 2540,
  "pixverse-v7:20s:2k": 2670,
  "pixverse-v7:21s:2k": 2810,
  "pixverse-v7:22s:2k": 2940,
  "pixverse-v7:23s:2k": 3080,
  "pixverse-v7:24s:2k": 3210,
  "pixverse-v7:25s:2k": 3340,
  "pixverse-v7:26s:2k": 3480,
  "pixverse-v7:27s:2k": 3610,
  "pixverse-v7:28s:2k": 3740,
  "pixverse-v7:29s:2k": 3880,
  "pixverse-v7:30s:2k": 4010,
  "pixverse-v7:31s:2k": 4140,
  "pixverse-v7:32s:2k": 4280,
  "pixverse-v7:33s:2k": 4410,
  "pixverse-v7:34s:2k": 4540,
  "pixverse-v7:35s:2k": 4680,
  "pixverse-v7:36s:2k": 4810,
  "pixverse-v7:37s:2k": 4940,
  "pixverse-v7:38s:2k": 5080,
  "pixverse-v7:39s:2k": 5210,
  "pixverse-v7:40s:2k": 5340,
  "pixverse-v7:41s:2k": 5480,
  "pixverse-v7:42s:2k": 5610,
  "pixverse-v7:43s:2k": 5750,
  "pixverse-v7:44s:2k": 5880,
  "pixverse-v7:45s:2k": 6010,
  "pixverse-v7:46s:2k": 6150,
  "pixverse-v7:47s:2k": 6280,
  "pixverse-v7:48s:2k": 6410,
  "pixverse-v7:49s:2k": 6550,
  "pixverse-v7:50s:2k": 6680,
  "pixverse-v7:51s:2k": 6810,
  "pixverse-v7:52s:2k": 6950,
  "pixverse-v7:53s:2k": 7080,
  "pixverse-v7:54s:2k": 7210,
  "pixverse-v7:55s:2k": 7350,
  "pixverse-v7:56s:2k": 7480,
  "pixverse-v7:57s:2k": 7610,
  "pixverse-v7:58s:2k": 7750,
  "pixverse-v7:59s:2k": 7880,
  "pixverse-v7:60s:2k": 8010,
  "pixverse-v7:61s:2k": 8150,
  "pixverse-v7:62s:2k": 8280,
  "pixverse-v7:63s:2k": 8420,
  "pixverse-v7:64s:2k": 8550,
  "pixverse-v7:65s:2k": 8680,
  "pixverse-v7:66s:2k": 8820,
  "pixverse-v7:67s:2k": 8950,
  "pixverse-v7:68s:2k": 9080,
  "pixverse-v7:69s:2k": 9220,
  "pixverse-v7:70s:2k": 9350,
  "pixverse-v7:71s:2k": 9480,
  "pixverse-v7:72s:2k": 9620,
  "pixverse-v7:73s:2k": 9750,
  "pixverse-v7:74s:2k": 9880,
  "pixverse-v7:75s:2k": 10020,
  "pixverse-v7:76s:2k": 10150,
  "pixverse-v7:77s:2k": 10280,
  "pixverse-v7:78s:2k": 10420,
  "pixverse-v7:79s:2k": 10550,
  "pixverse-v7:80s:2k": 10680,
  "pixverse-v7:81s:2k": 10820,
  "pixverse-v7:82s:2k": 10950,
  "pixverse-v7:83s:2k": 11090,
  "pixverse-v7:84s:2k": 11220,
  "pixverse-v7:85s:2k": 11350,
  "pixverse-v7:86s:2k": 11490,
  "pixverse-v7:87s:2k": 11620,
  "pixverse-v7:88s:2k": 11750,
  "pixverse-v7:89s:2k": 11890,
  "pixverse-v7:90s:2k": 12020,

  // ── PixVerse V6 Max (KIE pixverse-v6-max/image-to-video + /text-to-video) ──
  //    ONE id over both endpoints (a start frame picks image-to-video), ONE ROW
  //    PER SECOND across 1-15s at each quality (360p / 540p / 720p / 1080p),
  //    each with an `:audio` twin (the native-audio switch is cost-affecting,
  //    AUDIO_ADDON_PROVIDERS): credits = KIE cr/s × seconds × 2.5, rounded UP to
  //    the next 10 (the per-second ladder rule). KIE cr/s, both endpoints:
  //    4.8 / 7.2 / 8.8 / 17.6 without audio, 7.2 / 8.8 / 12 / 22.4 with it.
  //    The bare id is the DEFAULT render (5s @ 720p with audio — a request that
  //    names no audio setting renders and bills audio on). Machine-generated
  //    with its seed migration (`*_pixverse_v6_max_pricing.sql`) — never edit
  //    one value by hand.
  "pixverse-v6-max": 150,   // (5s 720p with audio, the default render)
  "pixverse-v6-max:1s:360p": 20, "pixverse-v6-max:2s:360p": 30, "pixverse-v6-max:3s:360p": 40, "pixverse-v6-max:4s:360p": 50, "pixverse-v6-max:5s:360p": 60,
  "pixverse-v6-max:6s:360p": 80, "pixverse-v6-max:7s:360p": 90, "pixverse-v6-max:8s:360p": 100, "pixverse-v6-max:9s:360p": 110, "pixverse-v6-max:10s:360p": 120,
  "pixverse-v6-max:11s:360p": 140, "pixverse-v6-max:12s:360p": 150, "pixverse-v6-max:13s:360p": 160, "pixverse-v6-max:14s:360p": 170, "pixverse-v6-max:15s:360p": 180,
  "pixverse-v6-max:1s:540p": 20, "pixverse-v6-max:2s:540p": 40, "pixverse-v6-max:3s:540p": 60, "pixverse-v6-max:4s:540p": 80, "pixverse-v6-max:5s:540p": 90,
  "pixverse-v6-max:6s:540p": 110, "pixverse-v6-max:7s:540p": 130, "pixverse-v6-max:8s:540p": 150, "pixverse-v6-max:9s:540p": 170, "pixverse-v6-max:10s:540p": 180,
  "pixverse-v6-max:11s:540p": 200, "pixverse-v6-max:12s:540p": 220, "pixverse-v6-max:13s:540p": 240, "pixverse-v6-max:14s:540p": 260, "pixverse-v6-max:15s:540p": 270,
  "pixverse-v6-max:1s:720p": 30, "pixverse-v6-max:2s:720p": 50, "pixverse-v6-max:3s:720p": 70, "pixverse-v6-max:4s:720p": 90, "pixverse-v6-max:5s:720p": 110,
  "pixverse-v6-max:6s:720p": 140, "pixverse-v6-max:7s:720p": 160, "pixverse-v6-max:8s:720p": 180, "pixverse-v6-max:9s:720p": 200, "pixverse-v6-max:10s:720p": 220,
  "pixverse-v6-max:11s:720p": 250, "pixverse-v6-max:12s:720p": 270, "pixverse-v6-max:13s:720p": 290, "pixverse-v6-max:14s:720p": 310, "pixverse-v6-max:15s:720p": 330,
  "pixverse-v6-max:1s:1080p": 50, "pixverse-v6-max:2s:1080p": 90, "pixverse-v6-max:3s:1080p": 140, "pixverse-v6-max:4s:1080p": 180, "pixverse-v6-max:5s:1080p": 220,
  "pixverse-v6-max:6s:1080p": 270, "pixverse-v6-max:7s:1080p": 310, "pixverse-v6-max:8s:1080p": 360, "pixverse-v6-max:9s:1080p": 400, "pixverse-v6-max:10s:1080p": 440,
  "pixverse-v6-max:11s:1080p": 490, "pixverse-v6-max:12s:1080p": 530, "pixverse-v6-max:13s:1080p": 580, "pixverse-v6-max:14s:1080p": 620, "pixverse-v6-max:15s:1080p": 660,
  "pixverse-v6-max:1s:360p:audio": 20, "pixverse-v6-max:2s:360p:audio": 40, "pixverse-v6-max:3s:360p:audio": 60, "pixverse-v6-max:4s:360p:audio": 80, "pixverse-v6-max:5s:360p:audio": 90,
  "pixverse-v6-max:6s:360p:audio": 110, "pixverse-v6-max:7s:360p:audio": 130, "pixverse-v6-max:8s:360p:audio": 150, "pixverse-v6-max:9s:360p:audio": 170, "pixverse-v6-max:10s:360p:audio": 180,
  "pixverse-v6-max:11s:360p:audio": 200, "pixverse-v6-max:12s:360p:audio": 220, "pixverse-v6-max:13s:360p:audio": 240, "pixverse-v6-max:14s:360p:audio": 260, "pixverse-v6-max:15s:360p:audio": 270,
  "pixverse-v6-max:1s:540p:audio": 30, "pixverse-v6-max:2s:540p:audio": 50, "pixverse-v6-max:3s:540p:audio": 70, "pixverse-v6-max:4s:540p:audio": 90, "pixverse-v6-max:5s:540p:audio": 110,
  "pixverse-v6-max:6s:540p:audio": 140, "pixverse-v6-max:7s:540p:audio": 160, "pixverse-v6-max:8s:540p:audio": 180, "pixverse-v6-max:9s:540p:audio": 200, "pixverse-v6-max:10s:540p:audio": 220,
  "pixverse-v6-max:11s:540p:audio": 250, "pixverse-v6-max:12s:540p:audio": 270, "pixverse-v6-max:13s:540p:audio": 290, "pixverse-v6-max:14s:540p:audio": 310, "pixverse-v6-max:15s:540p:audio": 330,
  "pixverse-v6-max:1s:720p:audio": 30, "pixverse-v6-max:2s:720p:audio": 60, "pixverse-v6-max:3s:720p:audio": 90, "pixverse-v6-max:4s:720p:audio": 120, "pixverse-v6-max:5s:720p:audio": 150,
  "pixverse-v6-max:6s:720p:audio": 180, "pixverse-v6-max:7s:720p:audio": 210, "pixverse-v6-max:8s:720p:audio": 240, "pixverse-v6-max:9s:720p:audio": 270, "pixverse-v6-max:10s:720p:audio": 300,
  "pixverse-v6-max:11s:720p:audio": 330, "pixverse-v6-max:12s:720p:audio": 360, "pixverse-v6-max:13s:720p:audio": 390, "pixverse-v6-max:14s:720p:audio": 420, "pixverse-v6-max:15s:720p:audio": 450,
  "pixverse-v6-max:1s:1080p:audio": 60, "pixverse-v6-max:2s:1080p:audio": 120, "pixverse-v6-max:3s:1080p:audio": 170, "pixverse-v6-max:4s:1080p:audio": 230, "pixverse-v6-max:5s:1080p:audio": 280,
  "pixverse-v6-max:6s:1080p:audio": 340, "pixverse-v6-max:7s:1080p:audio": 400, "pixverse-v6-max:8s:1080p:audio": 450, "pixverse-v6-max:9s:1080p:audio": 510, "pixverse-v6-max:10s:1080p:audio": 560,
  "pixverse-v6-max:11s:1080p:audio": 620, "pixverse-v6-max:12s:1080p:audio": 680, "pixverse-v6-max:13s:1080p:audio": 730, "pixverse-v6-max:14s:1080p:audio": 790, "pixverse-v6-max:15s:1080p:audio": 840,
  // ── LTX 2.5 Fast / Pro (KIE ltx/2-5-{fast,pro}-text-to-video + -image-to-video) ──
  //    ONE id per tier over both endpoints (a start frame picks image-to-video),
  //    one row per length each tier renders at each resolution: credits = KIE
  //    cr/s × seconds × 2.5, rounded UP to the next 10 (the per-second ladder
  //    rule). KIE cr/s, both endpoints and every frame rate: Fast 10.8 / 15.6 /
  //    22.8 at 720p / 1080p / 1440p (1440p: 6-10s only), Pro 14.4 / 20.4 at
  //    720p / 1080p. The bare id is the DEFAULT render (10s @ 1080p, the
  //    schemas' own). Machine-generated with its seed migration
  //    (`*_ltx_2_5_pricing.sql`) — never edit one value by hand.
  "ltx-2.5-fast": 390,   // (10s 1080p, the default render)
  "ltx-2.5-pro": 510,    // (10s 1080p, the default render)
  "ltx-2.5-fast:6s:720p": 170, "ltx-2.5-fast:8s:720p": 220, "ltx-2.5-fast:10s:720p": 270, "ltx-2.5-fast:12s:720p": 330, "ltx-2.5-fast:14s:720p": 380,
  "ltx-2.5-fast:16s:720p": 440, "ltx-2.5-fast:18s:720p": 490, "ltx-2.5-fast:20s:720p": 540,
  "ltx-2.5-fast:6s:1080p": 240, "ltx-2.5-fast:8s:1080p": 320, "ltx-2.5-fast:10s:1080p": 390, "ltx-2.5-fast:12s:1080p": 470, "ltx-2.5-fast:14s:1080p": 550,
  "ltx-2.5-fast:16s:1080p": 630, "ltx-2.5-fast:18s:1080p": 710, "ltx-2.5-fast:20s:1080p": 780,
  "ltx-2.5-fast:6s:1440p": 350, "ltx-2.5-fast:8s:1440p": 460, "ltx-2.5-fast:10s:1440p": 570,
  // LTX 2.5 Fast audio-to-video: the clip is as long as its audio, priced on the
  //    measured length rounded up to a whole second — one row per whole second the
  //    even rows above do not cover (2-20 s at 720p / 1080p, 2-10 s at 1440p), by
  //    the same rule. Machine-generated with its seed migration.
  "ltx-2.5-fast:2s:720p": 60, "ltx-2.5-fast:3s:720p": 90, "ltx-2.5-fast:4s:720p": 110, "ltx-2.5-fast:5s:720p": 140, "ltx-2.5-fast:7s:720p": 190, "ltx-2.5-fast:9s:720p": 250,
  "ltx-2.5-fast:11s:720p": 300, "ltx-2.5-fast:13s:720p": 360, "ltx-2.5-fast:15s:720p": 410, "ltx-2.5-fast:17s:720p": 460, "ltx-2.5-fast:19s:720p": 520,
  "ltx-2.5-fast:2s:1080p": 80, "ltx-2.5-fast:3s:1080p": 120, "ltx-2.5-fast:4s:1080p": 160, "ltx-2.5-fast:5s:1080p": 200, "ltx-2.5-fast:7s:1080p": 280, "ltx-2.5-fast:9s:1080p": 360,
  "ltx-2.5-fast:11s:1080p": 430, "ltx-2.5-fast:13s:1080p": 510, "ltx-2.5-fast:15s:1080p": 590, "ltx-2.5-fast:17s:1080p": 670, "ltx-2.5-fast:19s:1080p": 750,
  "ltx-2.5-fast:2s:1440p": 120, "ltx-2.5-fast:3s:1440p": 180, "ltx-2.5-fast:4s:1440p": 230, "ltx-2.5-fast:5s:1440p": 290, "ltx-2.5-fast:7s:1440p": 400, "ltx-2.5-fast:9s:1440p": 520,
  "ltx-2.5-pro:6s:720p": 220, "ltx-2.5-pro:8s:720p": 290, "ltx-2.5-pro:10s:720p": 360,
  "ltx-2.5-pro:6s:1080p": 310, "ltx-2.5-pro:8s:1080p": 410, "ltx-2.5-pro:10s:1080p": 510,
  // Wan 2.6 and Wan 2.2 Turbo: one row per length and resolution, the run
  // `wanRun` (@nodaro/shared) sends. Wan 2.6 Flash adds its `:audio` twins. The
  // bare ids are each model's default render; the length-only ids are its 720p
  // rows, kept for requests made before the resolution was priced.
  "wan-i2v": 180,                 // (5s 720p default)
  "wan-i2v:5s": 180,
  "wan-i2v:10s": 350,
  "wan-i2v:15s": 530,
  "wan-i2v:5s:720p": 180, "wan-i2v:10s:720p": 350, "wan-i2v:15s:720p": 530,
  "wan-i2v:5s:1080p": 270, "wan-i2v:10s:1080p": 530, "wan-i2v:15s:1080p": 790,
  "wan-turbo": 100,               // (5s, 480p I2V default)
  "wan-turbo:5s:480p": 100, "wan-turbo:5s:720p": 200,
  // Hailuo 2.3 Pro / 2.3 / 02 Standard: per clip by length and resolution (hailuoRender).
  // The bare id is the default render, 6s at 768P; `:6s` / `:10s` alone is 768P.
  "hailuo-2.3-pro": 120,
  "hailuo-2.3-pro:6s": 120,
  "hailuo-2.3-pro:10s": 230,
  "hailuo-2.3-pro:6s:1080p": 200, // 1080P renders 6s only
  "hailuo-2.3": 80,
  "hailuo-2.3:6s": 80,
  "hailuo-2.3:10s": 130,
  "hailuo-2.3:6s:1080p": 130,     // 1080P renders 6s only
  "hailuo-standard": 80,
  "hailuo-standard:6s": 80,
  "hailuo-standard:10s": 130,
  "hailuo-standard:6s:512p": 30,  // image-to-video only
  "hailuo-standard:10s:512p": 50, // image-to-video only
  // ── Seedance v1 (KIE bytedance/v1-*) ──
  //    One row per length (5 / 10 s) and resolution, the same from text or from
  //    an image, each rounded UP to the next 10. The resolution is
  //    seedanceV1RenderResolution's (an unnamed one is 480p from an image and
  //    720p from text on Lite / Pro, 720p on Pro Fast). The bare ids are the
  //    default render from an image, 5 s.
  "bytedance-lite": 30,
  "bytedance-lite:5s:480p": 30, "bytedance-lite:10s:480p": 50, "bytedance-lite:5s:720p": 60, "bytedance-lite:10s:720p": 120, "bytedance-lite:5s:1080p": 130, "bytedance-lite:10s:1080p": 250,
  "bytedance-pro": 60,
  "bytedance-pro:5s:480p": 60, "bytedance-pro:10s:480p": 120, "bytedance-pro:5s:720p": 130, "bytedance-pro:10s:720p": 260, "bytedance-pro:5s:1080p": 300, "bytedance-pro:10s:1080p": 590,
  "bytedance-pro-fast": 60,
  "bytedance-pro-fast:5s:720p": 60, "bytedance-pro-fast:10s:720p": 110, "bytedance-pro-fast:5s:1080p": 120, "bytedance-pro-fast:10s:1080p": 240,
  "kling-master": 400,            // (5s fallback)
  // Kling Master duration-tiered pricing
  "kling-master:5s": 400,
  "kling-master:10s": 800,
  // ── Lightricks LTX 2.3 (Replicate) — official pricing from replicate.com/lightricks/ltx-2.3-{pro,fast} ──
  // Per-second of output video: Pro (1080p/2k/4k), Fast
  // Formula: per second × duration → cr/sec: Pro Fast
  // Pro: text/image/audio→video, 1080p/2k/4k, durations s. Base = 1080p:6s.
  "ltx-2.3-pro": 240,             // default = 1080p:6s
  "ltx-2.3-pro:1080p:6s": 240,    // → ceil = 30
  "ltx-2.3-pro:1080p:8s": 320,
  "ltx-2.3-pro:1080p:10s": 400,
  "ltx-2.3-pro:2k:6s": 480,
  "ltx-2.3-pro:2k:8s": 640,
  "ltx-2.3-pro:2k:10s": 800,
  "ltx-2.3-pro:4k:6s": 960,
  "ltx-2.3-pro:4k:8s": 1280,
  "ltx-2.3-pro:4k:10s": 1600,
  // Fast: text/image→video, 1080p/2k/4k, durations 6–20s (1080p only past 10s). Base = 1080p:6s.
  "ltx-2.3-fast": 180,            // default = 1080p:6s
  "ltx-2.3-fast:1080p:6s": 180,   // ceil = ceil(22.5)
  "ltx-2.3-fast:1080p:8s": 240,
  "ltx-2.3-fast:1080p:10s": 300,
  "ltx-2.3-fast:1080p:12s": 360,
  "ltx-2.3-fast:1080p:14s": 420,
  "ltx-2.3-fast:1080p:16s": 480,
  "ltx-2.3-fast:1080p:18s": 540,
  "ltx-2.3-fast:1080p:20s": 600,
  "ltx-2.3-fast:2k:6s": 360,      // ceil = 45
  "ltx-2.3-fast:2k:8s": 480,
  "ltx-2.3-fast:2k:10s": 600,
  "ltx-2.3-fast:4k:6s": 720,      // = 90
  "ltx-2.3-fast:4k:8s": 960,
  "ltx-2.3-fast:4k:10s": 1200,
  // LTX extend + retake (Pro only, 1080p): per-second × duration at credit-guard time.
  // 5 cr/sec matches Pro:1080p rate (extend output is at the input's resolution; retake is locked 1080p).
  "ltx-2.3-pro-extend:per-second": 40,
  // (The retired `seedance-2-extend` id has no rows: it is priced as
  //  seedance-2-5-extend, and migration 648 removed the rows it once had.)
  // ── Seedance 2.5 Extend — charged per second of (source seconds sent +
  //    seconds added): its two-second rate rows, and the earlier per-length
  //    rows, each now the most a run of its length costs (both above
  //    STATIC_CREDIT_COSTS). ──
  ...SEEDANCE_25_EXTEND_RATE_ROWS,
  ...SEEDANCE_25_EXTEND_FULL_WINDOW_ROWS,
  ...SEEDANCE_25_FLASH_EXTEND_RATE_ROWS,
  ...HAPPYWAN_EXTEND_RATE_ROWS,
  ...MUSE_EXTEND_RATE_ROWS,
  ...SEEDANCE_26_FLASH_EXTEND_RATE_ROWS,
  ...GEMINI_OMNI_EXTEND_RATE_ROWS,
  // ── Seedance 2.0 Extend — one row per second added (4–15s) × resolution,
  //    held to the seedance-2 reference-video price the same way. ──
  "seedance-2-0-extend:4s:480p": 173,
  "seedance-2-0-extend:5s:480p": 202,
  "seedance-2-0-extend:6s:480p": 230,
  "seedance-2-0-extend:7s:480p": 259,
  "seedance-2-0-extend:8s:480p": 288,
  "seedance-2-0-extend:9s:480p": 317,
  "seedance-2-0-extend:10s:480p": 345,
  "seedance-2-0-extend:11s:480p": 374,
  "seedance-2-0-extend:12s:480p": 403,
  "seedance-2-0-extend:13s:480p": 432,
  "seedance-2-0-extend:14s:480p": 460,
  "seedance-2-0-extend:15s:480p": 489,
  "seedance-2-0-extend:4s:720p": 375,
  "seedance-2-0-extend:5s:720p": 438,
  "seedance-2-0-extend:6s:720p": 500,
  "seedance-2-0-extend:7s:720p": 563,
  "seedance-2-0-extend:8s:720p": 625,
  "seedance-2-0-extend:9s:720p": 688,
  "seedance-2-0-extend:10s:720p": 750,
  "seedance-2-0-extend:11s:720p": 813,
  "seedance-2-0-extend:12s:720p": 875,
  "seedance-2-0-extend:13s:720p": 938,
  "seedance-2-0-extend:14s:720p": 1000,
  "seedance-2-0-extend:15s:720p": 1063,
  "seedance-2-0-extend:4s:1080p": 930,
  "seedance-2-0-extend:5s:1080p": 1085,
  "seedance-2-0-extend:6s:1080p": 1240,
  "seedance-2-0-extend:7s:1080p": 1395,
  "seedance-2-0-extend:8s:1080p": 1550,
  "seedance-2-0-extend:9s:1080p": 1705,
  "seedance-2-0-extend:10s:1080p": 1860,
  "seedance-2-0-extend:11s:1080p": 2015,
  "seedance-2-0-extend:12s:1080p": 2170,
  "seedance-2-0-extend:13s:1080p": 2325,
  "seedance-2-0-extend:14s:1080p": 2480,
  "seedance-2-0-extend:15s:1080p": 2635,
  // ── Kling 4 Extend — one row per second added (3–30s) × resolution,
  //    held to the kling-4 reference-video price the same way (the 3 s tail
  //    it sends never bills: Kling bills the seconds added plus the longer of
  //    those and its reference). ──
  "kling-4-extend:3s:720p": 255,
  "kling-4-extend:4s:720p": 340,
  "kling-4-extend:5s:720p": 425,
  "kling-4-extend:6s:720p": 510,
  "kling-4-extend:7s:720p": 595,
  "kling-4-extend:8s:720p": 680,
  "kling-4-extend:9s:720p": 765,
  "kling-4-extend:10s:720p": 850,
  "kling-4-extend:11s:720p": 935,
  "kling-4-extend:12s:720p": 1020,
  "kling-4-extend:13s:720p": 1105,
  "kling-4-extend:14s:720p": 1190,
  "kling-4-extend:15s:720p": 1275,
  "kling-4-extend:16s:720p": 1360,
  "kling-4-extend:17s:720p": 1445,
  "kling-4-extend:18s:720p": 1530,
  "kling-4-extend:19s:720p": 1615,
  "kling-4-extend:20s:720p": 1700,
  "kling-4-extend:21s:720p": 1785,
  "kling-4-extend:22s:720p": 1870,
  "kling-4-extend:23s:720p": 1955,
  "kling-4-extend:24s:720p": 2040,
  "kling-4-extend:25s:720p": 2125,
  "kling-4-extend:26s:720p": 2210,
  "kling-4-extend:27s:720p": 2295,
  "kling-4-extend:28s:720p": 2380,
  "kling-4-extend:29s:720p": 2465,
  "kling-4-extend:30s:720p": 2550,
  "kling-4-extend:3s:1080p": 383,
  "kling-4-extend:4s:1080p": 510,
  "kling-4-extend:5s:1080p": 638,
  "kling-4-extend:6s:1080p": 765,
  "kling-4-extend:7s:1080p": 893,
  "kling-4-extend:8s:1080p": 1020,
  "kling-4-extend:9s:1080p": 1148,
  "kling-4-extend:10s:1080p": 1275,
  "kling-4-extend:11s:1080p": 1403,
  "kling-4-extend:12s:1080p": 1530,
  "kling-4-extend:13s:1080p": 1658,
  "kling-4-extend:14s:1080p": 1785,
  "kling-4-extend:15s:1080p": 1913,
  "kling-4-extend:16s:1080p": 2040,
  "kling-4-extend:17s:1080p": 2168,
  "kling-4-extend:18s:1080p": 2295,
  "kling-4-extend:19s:1080p": 2423,
  "kling-4-extend:20s:1080p": 2550,
  "kling-4-extend:21s:1080p": 2678,
  "kling-4-extend:22s:1080p": 2805,
  "kling-4-extend:23s:1080p": 2933,
  "kling-4-extend:24s:1080p": 3060,
  "kling-4-extend:25s:1080p": 3188,
  "kling-4-extend:26s:1080p": 3315,
  "kling-4-extend:27s:1080p": 3443,
  "kling-4-extend:28s:1080p": 3570,
  "kling-4-extend:29s:1080p": 3698,
  "kling-4-extend:30s:1080p": 3825,
  // ── PixVerse V6 Extend (KIE pixverse-v6/extend) — one row per second added
  //    (1–15 s) at each quality (360p / 540p / 720p / 1080p), each with a
  //    `:audio` twin (the sound switch changes the price); no bare id. Each
  //    row is the seconds added × the quality's per-second base, rounded up to
  //    the next 10 (the per-second ladder rule). Machine-generated with its
  //    seed migration (`642_extend_pixverse_v6_pricing.sql`) — never edit one
  //    value by hand; pixverse-v6-extend-pricing.test.ts holds the ladder. ──
  "pixverse-v6-extend:1s:360p": 10, "pixverse-v6-extend:2s:360p": 20, "pixverse-v6-extend:3s:360p": 30, "pixverse-v6-extend:4s:360p": 40, "pixverse-v6-extend:5s:360p": 50,
  "pixverse-v6-extend:6s:360p": 60, "pixverse-v6-extend:7s:360p": 70, "pixverse-v6-extend:8s:360p": 80, "pixverse-v6-extend:9s:360p": 90, "pixverse-v6-extend:10s:360p": 100,
  "pixverse-v6-extend:11s:360p": 110, "pixverse-v6-extend:12s:360p": 120, "pixverse-v6-extend:13s:360p": 130, "pixverse-v6-extend:14s:360p": 140, "pixverse-v6-extend:15s:360p": 150,
  "pixverse-v6-extend:1s:540p": 20, "pixverse-v6-extend:2s:540p": 30, "pixverse-v6-extend:3s:540p": 50, "pixverse-v6-extend:4s:540p": 60, "pixverse-v6-extend:5s:540p": 70,
  "pixverse-v6-extend:6s:540p": 90, "pixverse-v6-extend:7s:540p": 100, "pixverse-v6-extend:8s:540p": 120, "pixverse-v6-extend:9s:540p": 130, "pixverse-v6-extend:10s:540p": 140,
  "pixverse-v6-extend:11s:540p": 160, "pixverse-v6-extend:12s:540p": 170, "pixverse-v6-extend:13s:540p": 190, "pixverse-v6-extend:14s:540p": 200, "pixverse-v6-extend:15s:540p": 210,
  "pixverse-v6-extend:1s:720p": 20, "pixverse-v6-extend:2s:720p": 40, "pixverse-v6-extend:3s:720p": 60, "pixverse-v6-extend:4s:720p": 80, "pixverse-v6-extend:5s:720p": 90,
  "pixverse-v6-extend:6s:720p": 110, "pixverse-v6-extend:7s:720p": 130, "pixverse-v6-extend:8s:720p": 150, "pixverse-v6-extend:9s:720p": 170, "pixverse-v6-extend:10s:720p": 180,
  "pixverse-v6-extend:11s:720p": 200, "pixverse-v6-extend:12s:720p": 220, "pixverse-v6-extend:13s:720p": 240, "pixverse-v6-extend:14s:720p": 260, "pixverse-v6-extend:15s:720p": 270,
  "pixverse-v6-extend:1s:1080p": 40, "pixverse-v6-extend:2s:1080p": 80, "pixverse-v6-extend:3s:1080p": 110, "pixverse-v6-extend:4s:1080p": 150, "pixverse-v6-extend:5s:1080p": 180,
  "pixverse-v6-extend:6s:1080p": 220, "pixverse-v6-extend:7s:1080p": 260, "pixverse-v6-extend:8s:1080p": 290, "pixverse-v6-extend:9s:1080p": 330, "pixverse-v6-extend:10s:1080p": 360,
  "pixverse-v6-extend:11s:1080p": 400, "pixverse-v6-extend:12s:1080p": 440, "pixverse-v6-extend:13s:1080p": 470, "pixverse-v6-extend:14s:1080p": 510, "pixverse-v6-extend:15s:1080p": 540,
  "pixverse-v6-extend:1s:360p:audio": 20, "pixverse-v6-extend:2s:360p:audio": 30, "pixverse-v6-extend:3s:360p:audio": 50, "pixverse-v6-extend:4s:360p:audio": 60, "pixverse-v6-extend:5s:360p:audio": 70,
  "pixverse-v6-extend:6s:360p:audio": 90, "pixverse-v6-extend:7s:360p:audio": 100, "pixverse-v6-extend:8s:360p:audio": 120, "pixverse-v6-extend:9s:360p:audio": 130, "pixverse-v6-extend:10s:360p:audio": 140,
  "pixverse-v6-extend:11s:360p:audio": 160, "pixverse-v6-extend:12s:360p:audio": 170, "pixverse-v6-extend:13s:360p:audio": 190, "pixverse-v6-extend:14s:360p:audio": 200, "pixverse-v6-extend:15s:360p:audio": 210,
  "pixverse-v6-extend:1s:540p:audio": 20, "pixverse-v6-extend:2s:540p:audio": 40, "pixverse-v6-extend:3s:540p:audio": 60, "pixverse-v6-extend:4s:540p:audio": 80, "pixverse-v6-extend:5s:540p:audio": 90,
  "pixverse-v6-extend:6s:540p:audio": 110, "pixverse-v6-extend:7s:540p:audio": 130, "pixverse-v6-extend:8s:540p:audio": 150, "pixverse-v6-extend:9s:540p:audio": 170, "pixverse-v6-extend:10s:540p:audio": 180,
  "pixverse-v6-extend:11s:540p:audio": 200, "pixverse-v6-extend:12s:540p:audio": 220, "pixverse-v6-extend:13s:540p:audio": 240, "pixverse-v6-extend:14s:540p:audio": 260, "pixverse-v6-extend:15s:540p:audio": 270,
  "pixverse-v6-extend:1s:720p:audio": 30, "pixverse-v6-extend:2s:720p:audio": 50, "pixverse-v6-extend:3s:720p:audio": 80, "pixverse-v6-extend:4s:720p:audio": 100, "pixverse-v6-extend:5s:720p:audio": 120,
  "pixverse-v6-extend:6s:720p:audio": 150, "pixverse-v6-extend:7s:720p:audio": 170, "pixverse-v6-extend:8s:720p:audio": 200, "pixverse-v6-extend:9s:720p:audio": 220, "pixverse-v6-extend:10s:720p:audio": 240,
  "pixverse-v6-extend:11s:720p:audio": 270, "pixverse-v6-extend:12s:720p:audio": 290, "pixverse-v6-extend:13s:720p:audio": 320, "pixverse-v6-extend:14s:720p:audio": 340, "pixverse-v6-extend:15s:720p:audio": 360,
  "pixverse-v6-extend:1s:1080p:audio": 50, "pixverse-v6-extend:2s:1080p:audio": 100, "pixverse-v6-extend:3s:1080p:audio": 140, "pixverse-v6-extend:4s:1080p:audio": 190, "pixverse-v6-extend:5s:1080p:audio": 230,
  "pixverse-v6-extend:6s:1080p:audio": 280, "pixverse-v6-extend:7s:1080p:audio": 330, "pixverse-v6-extend:8s:1080p:audio": 370, "pixverse-v6-extend:9s:1080p:audio": 420, "pixverse-v6-extend:10s:1080p:audio": 460,
  "pixverse-v6-extend:11s:1080p:audio": 510, "pixverse-v6-extend:12s:1080p:audio": 560, "pixverse-v6-extend:13s:1080p:audio": 600, "pixverse-v6-extend:14s:1080p:audio": 650, "pixverse-v6-extend:15s:1080p:audio": 690,
  // ── Grok Extend (KIE grok-imagine/extend) — Grok extends only its own clips,
  //    by 6 or 10 seconds, and bills the seconds it adds at the SOURCE's
  //    resolution: one row per length added × source resolution (480p /
  //    720p); no bare id. Seeded by `645_extend_grok_pricing.sql` at the same
  //    values; grok-extend-pricing.test.ts holds them. ──
  "grok-extend:6s:480p": 40, "grok-extend:6s:720p": 70, "grok-extend:10s:480p": 60, "grok-extend:10s:720p": 120,
  "ltx-2.3-pro-retake:per-second": 40,
  "runway-kie": 30,               // (5s, 720p)
  // ── Video Extend ──
  // VEO Extend runs on VEO 3.1 Lite, one flat price per extension; a request
  // on its retired `fast` or `quality` tier runs, and is priced, as Lite
  // (`RETIRED_VEO_EXTEND_TIERS`, @nodaro/shared). Seeded by
  // `953_veo_extend_lite.sql` at the same value.
  "veo-extend": 75,
  "runway-extend": 320,           // (Runway extend)
  // ── VEO Upscale ──
  "veo-1080p": 20,                // (VEO 3.1 1080p)
  "veo-4k": 380,                  // (VEO 3.1 4K)
  // ── Video-to-Video / Motion ──
  "wan": 270,                     // (V2V 5s 1080p default)
  "wan:5s:720p": 180, "wan:10s:720p": 350,
  "wan:5s:1080p": 270, "wan:10s:1080p": 530,
  "wan-flash": 80,                // (Flash V2V 5s 1080p default, no audio)
  "wan-flash:5s:720p": 50, "wan-flash:10s:720p": 100,
  "wan-flash:5s:1080p": 80, "wan-flash:10s:1080p": 150,
  "wan-flash:5s:720p:audio": 100, "wan-flash:10s:720p:audio": 200,
  "wan-flash:5s:1080p:audio": 150, "wan-flash:10s:1080p:audio": 300,
  // Wan 2.7 VideoEdit (`wanVideoEditCreditId`) — ONE ROW PER SECOND of the clip
  // it delivers, 2-10s, at the size it renders (1080p unless the run asks for
  // 720p). Generated with migration 999115 — never edit one value by hand. The
  // bare id (5s 1080p) and the per-4s rows (four seconds) are the ids of
  // earlier runs: none is charged them now.
  "wan-videoedit": 300,
  "wan-videoedit:720p:per-4s": 160,
  "wan-videoedit:1080p:per-4s": 240,
  "wan-videoedit:2s:720p": 80, "wan-videoedit:3s:720p": 120, "wan-videoedit:4s:720p": 160, "wan-videoedit:5s:720p": 200, "wan-videoedit:6s:720p": 240,
  "wan-videoedit:7s:720p": 280, "wan-videoedit:8s:720p": 320, "wan-videoedit:9s:720p": 360, "wan-videoedit:10s:720p": 400,
  "wan-videoedit:2s:1080p": 120, "wan-videoedit:3s:1080p": 180, "wan-videoedit:4s:1080p": 240, "wan-videoedit:5s:1080p": 300, "wan-videoedit:6s:1080p": 360,
  "wan-videoedit:7s:1080p": 420, "wan-videoedit:8s:1080p": 480, "wan-videoedit:9s:1080p": 540, "wan-videoedit:10s:1080p": 600,
  "wan-t2v": 270,                // (T2V 5s 1080p default)
  "wan-t2v:5s:720p": 180, "wan-t2v:10s:720p": 350, "wan-t2v:15s:720p": 530,
  "wan-t2v:5s:1080p": 270, "wan-t2v:10s:1080p": 530, "wan-t2v:15s:1080p": 790,
  "wan-turbo-t2v": 200,           // (T2V 5s 720p default)
  "wan-turbo-t2v:5s:480p": 100, "wan-turbo-t2v:5s:720p": 200,
  // Wan 2.7 T2I — one price per image at 1K, 2K and 4K (the provider's own is flat)
  "wan-2.7": 12,
  "wan-2.7:2K": 12,
  "wan-2.7:4K": 12,

  // Wan 2.7 Pro T2I — one price per image at 1K, 2K and 4K, as above
  "wan-2.7-pro": 30,
  "wan-2.7-pro:2K": 30,
  "wan-2.7-pro:4K": 30,

  // Wan 2.7 I2V / T2V (KIE wan/2-7-image-to-video, wan/2-7-text-to-video) —
  // ONE ROW PER SECOND across 2-15s at each size, one rate on both ids, by the
  // per-second ladder rule (rounded UP to the next 10). The size is
  // normalizeWan27VideoResolution's: 1080p unless the run asks for 720p. The
  // bare id is the DEFAULT render (5s 1080p). Generated with migration 999017 —
  // never edit one value by hand.
  "wan-2.7-i2v": 300,           // (5s 1080p, the default render)
  "wan-2.7-i2v:2s:720p": 80, "wan-2.7-i2v:3s:720p": 120, "wan-2.7-i2v:4s:720p": 160, "wan-2.7-i2v:5s:720p": 200, "wan-2.7-i2v:6s:720p": 240,
  "wan-2.7-i2v:7s:720p": 280, "wan-2.7-i2v:8s:720p": 320, "wan-2.7-i2v:9s:720p": 360, "wan-2.7-i2v:10s:720p": 400, "wan-2.7-i2v:11s:720p": 440,
  "wan-2.7-i2v:12s:720p": 480, "wan-2.7-i2v:13s:720p": 520, "wan-2.7-i2v:14s:720p": 560, "wan-2.7-i2v:15s:720p": 600,
  "wan-2.7-i2v:2s:1080p": 120, "wan-2.7-i2v:3s:1080p": 180, "wan-2.7-i2v:4s:1080p": 240, "wan-2.7-i2v:5s:1080p": 300, "wan-2.7-i2v:6s:1080p": 360,
  "wan-2.7-i2v:7s:1080p": 420, "wan-2.7-i2v:8s:1080p": 480, "wan-2.7-i2v:9s:1080p": 540, "wan-2.7-i2v:10s:1080p": 600, "wan-2.7-i2v:11s:1080p": 660,
  "wan-2.7-i2v:12s:1080p": 720, "wan-2.7-i2v:13s:1080p": 780, "wan-2.7-i2v:14s:1080p": 840, "wan-2.7-i2v:15s:1080p": 900,
  "wan-2.7-t2v": 300,           // (5s 1080p, the default render)
  "wan-2.7-t2v:2s:720p": 80, "wan-2.7-t2v:3s:720p": 120, "wan-2.7-t2v:4s:720p": 160, "wan-2.7-t2v:5s:720p": 200, "wan-2.7-t2v:6s:720p": 240,
  "wan-2.7-t2v:7s:720p": 280, "wan-2.7-t2v:8s:720p": 320, "wan-2.7-t2v:9s:720p": 360, "wan-2.7-t2v:10s:720p": 400, "wan-2.7-t2v:11s:720p": 440,
  "wan-2.7-t2v:12s:720p": 480, "wan-2.7-t2v:13s:720p": 520, "wan-2.7-t2v:14s:720p": 560, "wan-2.7-t2v:15s:720p": 600,
  "wan-2.7-t2v:2s:1080p": 120, "wan-2.7-t2v:3s:1080p": 180, "wan-2.7-t2v:4s:1080p": 240, "wan-2.7-t2v:5s:1080p": 300, "wan-2.7-t2v:6s:1080p": 360,
  "wan-2.7-t2v:7s:1080p": 420, "wan-2.7-t2v:8s:1080p": 480, "wan-2.7-t2v:9s:1080p": 540, "wan-2.7-t2v:10s:1080p": 600, "wan-2.7-t2v:11s:1080p": 660,
  "wan-2.7-t2v:12s:1080p": 720, "wan-2.7-t2v:13s:1080p": 780, "wan-2.7-t2v:14s:1080p": 840, "wan-2.7-t2v:15s:1080p": 900,

  // HappyHorse 1.1 (t2v / i2v / ref2v) — true per-second billing, published on
  // kie.ai/happyhorse-1-1: 22.5 KIE cr/s @720p, 29 KIE cr/s @1080p, identical
  // across all three modes. Seeded per (duration × resolution) like
  // grok-imagine-video-1.5; base fallback = 5s @720p.
  "happyhorse": 282,        // (5s 720p fallback)
  // 720p — ceil(22.5 × s ÷ 4)
  "happyhorse:3s:720p": 170, "happyhorse:4s:720p": 230, "happyhorse:5s:720p": 290,
  "happyhorse:6s:720p": 340, "happyhorse:7s:720p": 400, "happyhorse:8s:720p": 450,
  "happyhorse:9s:720p": 510, "happyhorse:10s:720p": 570, "happyhorse:11s:720p": 620,
  "happyhorse:12s:720p": 680, "happyhorse:13s:720p": 740, "happyhorse:14s:720p": 790,
  "happyhorse:15s:720p": 850,
  // 1080p — ceil(29 × s ÷ 4)
  "happyhorse:3s:1080p":   220, "happyhorse:4s:1080p": 290, "happyhorse:5s:1080p": 370,
  "happyhorse:6s:1080p":   440, "happyhorse:7s:1080p": 510, "happyhorse:8s:1080p": 580,
  "happyhorse:9s:1080p":   660, "happyhorse:10s:1080p": 730, "happyhorse:11s:1080p": 800,
  "happyhorse:12s:1080p":   870, "happyhorse:13s:1080p": 950, "happyhorse:14s:1080p": 1020,
  "happyhorse:15s:1080p":  1090,
  "happyhorse-i2v": 282,    // (5s 720p fallback)
  "happyhorse-i2v:3s:720p": 170, "happyhorse-i2v:4s:720p": 230, "happyhorse-i2v:5s:720p": 290,
  "happyhorse-i2v:6s:720p": 340, "happyhorse-i2v:7s:720p": 400, "happyhorse-i2v:8s:720p": 450,
  "happyhorse-i2v:9s:720p": 510, "happyhorse-i2v:10s:720p": 570, "happyhorse-i2v:11s:720p": 620,
  "happyhorse-i2v:12s:720p": 680, "happyhorse-i2v:13s:720p": 740, "happyhorse-i2v:14s:720p": 790,
  "happyhorse-i2v:15s:720p": 850,
  "happyhorse-i2v:3s:1080p":   220, "happyhorse-i2v:4s:1080p": 290, "happyhorse-i2v:5s:1080p": 370,
  "happyhorse-i2v:6s:1080p":   440, "happyhorse-i2v:7s:1080p": 510, "happyhorse-i2v:8s:1080p": 580,
  "happyhorse-i2v:9s:1080p":   660, "happyhorse-i2v:10s:1080p": 730, "happyhorse-i2v:11s:1080p": 800,
  "happyhorse-i2v:12s:1080p":   870, "happyhorse-i2v:13s:1080p": 950, "happyhorse-i2v:14s:1080p": 1020,
  "happyhorse-i2v:15s:1080p":  1090,
  "happyhorse-ref2v": 282,  // (5s 720p fallback)
  "happyhorse-ref2v:3s:720p": 170, "happyhorse-ref2v:4s:720p": 230, "happyhorse-ref2v:5s:720p": 290,
  "happyhorse-ref2v:6s:720p": 340, "happyhorse-ref2v:7s:720p": 400, "happyhorse-ref2v:8s:720p": 450,
  "happyhorse-ref2v:9s:720p": 510, "happyhorse-ref2v:10s:720p": 570, "happyhorse-ref2v:11s:720p": 620,
  "happyhorse-ref2v:12s:720p": 680, "happyhorse-ref2v:13s:720p": 740, "happyhorse-ref2v:14s:720p": 790,
  "happyhorse-ref2v:15s:720p": 850,
  "happyhorse-ref2v:3s:1080p":   220, "happyhorse-ref2v:4s:1080p": 290, "happyhorse-ref2v:5s:1080p": 370,
  "happyhorse-ref2v:6s:1080p":   440, "happyhorse-ref2v:7s:1080p": 510, "happyhorse-ref2v:8s:1080p": 580,
  "happyhorse-ref2v:9s:1080p":   660, "happyhorse-ref2v:10s:1080p": 730, "happyhorse-ref2v:11s:1080p": 800,
  "happyhorse-ref2v:12s:1080p":   870, "happyhorse-ref2v:13s:1080p": 950, "happyhorse-ref2v:14s:1080p": 1020,
  "happyhorse-ref2v:15s:1080p":  1090,
  // HappyHorse Edit stays on the 1.0 endpoint (1.1 has no video-edit mode).
  // Charged per started half-second of the clip it edits (decided 2026-11-18,
  // `videoToVideoClipPrice`, @nodaro/shared): the size's row below is the price
  // of FOUR clip seconds, and a run is charged row × half-seconds ÷ 8, rounded
  // up once. The size priced is the size sent: 720p unless the request names
  // 1080p. Seeded by migration 671. The flat row stays for history and for the
  // code a migration reaches before it.
  "happyhorse-edit": 350,
  "happyhorse-edit:720p:per-4s": 560,
  "happyhorse-edit:1080p:per-4s": 960,
  "luma-modify": 320,             // (not in KIE pricing data)
  "runway-aleph": 350,             // (V2V conversion)
  "topaz-video": 190,             // retired KIE flat row (pre-2026-10-25 usage logs)
  // Topaz video upscale on Replicate (decided 2026-10-25): one Topaz unit as
  // Replicate bills it. A run HOLDS its output-gigapixel ceiling in units
  // (@nodaro/render-rules topazVideoHoldUnits) and is charged the units
  // Replicate reports, never above the hold. Seeded by migration 563.
  "topaz-video:per-unit": 40,
  // Nodaro Video Upscale (decided 2026-11-11): per second of the clip, 3.75 /
  // 7.5 / 15 base credits a second at 1080p / 2K / 4K. Each row is the price of
  // FOUR seconds (whole credits); a run is charged row × billed seconds ÷ 4,
  // rounded up once (@nodaro/render-rules nodaro-video-upscale-pricing.ts).
  // The hold is the charge. Seeded by migration 632.
  "nodaro-video-upscale:1080p:per-4s": 15,
  "nodaro-video-upscale:2k:per-4s": 30,
  "nodaro-video-upscale:4k:per-4s": 60,
  // Topaz Rhea (decided 2026-11-24): per second of the clip by the target's
  // size (@nodaro/render-rules topaz-rhea-pricing.ts). Each row is the price of
  // ONE second; a run is charged row × billed seconds, and the hold is the
  // charge. Seeded by migration 701.
  "topaz-rhea:720p:per-sec": 5,
  "topaz-rhea:1080p:per-sec": 10,
  "topaz-rhea:4k:per-sec": 30,
  // Nodaro Video Upscale, Transparent mode (decided 2026-11-24): its own rows,
  // per second of the clip by tier; 2K seeded at 4K's rate, its own row so it
  // can be retuned. A run is charged row × its exact length (1/64 s steps),
  // rounded up once; the hold is the charge. Seeded by migration 701.
  "nodaro-video-upscale:transparent:720p:per-sec": 5,
  "nodaro-video-upscale:transparent:1080p:per-sec": 10,
  "nodaro-video-upscale:transparent:2k:per-sec": 30,
  "nodaro-video-upscale:transparent:4k:per-sec": 30,
  // ── Motion Transfer (per second of the driving video) ──
  // Every model and size, per second of the driving video as the server reads
  // it (decided 2026-11-18): each row is the price of four seconds; a run is
  // charged this × billed seconds ÷ 4, rounded up once (`motionTransferPrice`).
  // Wan Animate Move is charged at its 720p rate whatever size it names. Seeded
  // by migrations 668 (Kling 3.0 720p) and 670 (the rest). The tier rows below
  // stay for history and for the code a migration reaches before it; Wan
  // Animate's flat rows are its floor (`motionTransferChargedPrice`).
  "kling-3.0-motion:720p:per-4s": 228,
  "kling-3.0-motion:1080p:per-4s": 302,
  "motion-transfer:720p:per-4s": 126,
  "motion-transfer:1080p:per-4s": 203,
  "wan-animate-replace:480p:per-4s": 60,
  "wan-animate-replace:580p:per-4s": 95,
  "wan-animate-replace:720p:per-4s": 125,
  "wan-animate-move:720p:per-4s": 125,
  // Kling 3.0 720p: /sec
  "kling-3.0-motion": 300,        // 10s default
  "kling-3.0-motion:5s": 150,
  "kling-3.0-motion:10s": 300,
  "kling-3.0-motion:15s": 450,
  "kling-3.0-motion:30s": 900,
  // Kling 3.0 1080p: /sec
  "kling-3.0-motion:1080p": 500,  // 10s default
  "kling-3.0-motion:1080p:5s": 250,
  "kling-3.0-motion:1080p:10s": 500,
  "kling-3.0-motion:1080p:15s": 750,
  "kling-3.0-motion:1080p:30s": 1500,
  // Kling 2.6 720p: /sec
  "motion-transfer": 150,         // 10s default:, (Kling 2.6 720p)
  "kling-motion": 150,            // alias
  "motion-transfer:5s": 80,
  "motion-transfer:10s": 150,
  "motion-transfer:15s": 230,
  "motion-transfer:30s": 450,
  // Kling 2.6 1080p: /sec
  "motion-transfer:1080p": 230,   // 10s default
  "motion-transfer:1080p:5s": 120,
  "motion-transfer:1080p:10s": 230,
  "motion-transfer:1080p:15s": 340,
  "motion-transfer:1080p:30s": 680,
  // Wan Animate (Move + Replace) — the flat price by size, now each size's FLOOR
  "wan-animate-move": 255,         // (480p default, actual from audit)
  "wan-animate-move:580p": 330,    // (interpolated from audit)
  "wan-animate-move:720p": 410,    // (actual from audit)
  "wan-animate-replace": 255,      // (480p default, same as move)
  "wan-animate-replace:580p": 330, // (interpolated)
  "wan-animate-replace:720p": 410, // (same as move)
  // ── Lip Sync ──
  // Kling AI Avatar and Avatar Pro: one row per whole second (klingStaticCosts above).
  // Volcengine and InfiniTalk: one row per whole second too, every row of each
  // (lip-sync-per-second-pricing.ts).
  ...lipSyncPerSecondStaticCosts(),
  // OmniHuman 1.5 — /sec → ceil(27×s/4). Bare = worst-case 60s
  // (reserved on unknown-duration workflow runs; reconciled down by the worker).
  "omnihuman-1-5": 4050,
  "omnihuman-1-5:15s": 1020,
  "omnihuman-1-5:30s": 2030,
  "omnihuman-1-5:60s": 4050,
  "longcat-avatar-1-6:480p:per-second": 15,
  "longcat-avatar-1-6:720p:per-second": 30,
  // OmniHuman 2.0 — ONE row: the base per second of audio. A run is charged
  // this × its billed seconds (the audio rounded up to a whole second, at
  // least 4; `lipSyncBilledSeconds`), rounded up once and marked up once
  // (`unitRateBaseCredits` → the guard's / the run's markup). Never bucketed.
  "omnihuman-2-0:per-second": 35,
  // HeyGen Lipsync Precision + Sync Lipsync 2 Pro (Replicate, video-input dubbing).
  // Billed per second of output; bucketed via buildLipSyncCreditId.
  // Base (markup applies at read time): credits. lip-sync
  // sets no meteredCost, so the worker commits the reserved bucket as the charge.
  "heygen-lipsync-precision": 10010,      // bare = 300s ceiling
  "heygen-lipsync-precision:15s": 510,    // 15s ×
  "heygen-lipsync-precision:30s": 1010,   // 30s ×
  "heygen-lipsync-precision:60s": 2010,   // 60s ×
  "heygen-lipsync-precision:120s": 4010,  // 120s ×
  "heygen-lipsync-precision:300s": 10010, // 300s × — 5-min ceiling
  "lipsync-2-pro": 12490,                 // bare = 300s ceiling
  "lipsync-2-pro:15s": 630,               // 15s ×
  "lipsync-2-pro:30s": 1250,              // 30s ×
  "lipsync-2-pro:60s": 2500,              // 60s ×
  "lipsync-2-pro:120s": 5000,             // 120s ×
  "lipsync-2-pro:300s": 12490,            // 300s × — 5-min ceiling
  // Sync Lipsync v3 (fal.ai). /min, billed per output second
  // bucketed via buildLipSyncCreditId. Base: credits =
  // . lip-sync sets no meteredCost, so the
  // reserved bucket is committed verbatim as the charge.
  "sync-lipsync-v3": 20000,               // bare = 300s ceiling
  "sync-lipsync-v3:15s": 1000,            // 15s ×
  "sync-lipsync-v3:30s": 2000,            // 30s ×
  "sync-lipsync-v3:60s": 4000,            // 60s ×
  "sync-lipsync-v3:120s": 8000,           // 120s ×
  "sync-lipsync-v3:300s": 20000,          // 300s × — 5-min ceiling
  // Video Depth — fal Video Depth Anything + Replicate Depth Anything (run per
  // frame), priced by the probed clip length via videoDepthCreditId; each bare
  // id is the provider's longest clip. The reserved row is committed verbatim as the charge.
  // Video Depth Anything: one row per whole second of the clip, `:1s` … `:300s`
  // (VIDEO_DEPTH_ANYTHING_PER_SECOND_ROWS above).
  "video-depth-anything": VIDEO_DEPTH_LIMITS.FAL_MAX_SECONDS * VIDEO_DEPTH_ANYTHING_CREDITS_PER_SECOND, // bare = 300s ceiling
  ...VIDEO_DEPTH_ANYTHING_PER_SECOND_ROWS,
  // Depth Anything (per frame): one row per whole second of the clip, `:1s` …
  // `:80s` (DEPTH_ANYTHING_FRAMES_PER_SECOND_ROWS above). Its cap is 80 s, so no
  // run reaches `:120s` or `:300s`.
  "depth-anything-frames": VIDEO_DEPTH_LIMITS.REPLICATE_MAX_SECONDS * DEPTH_ANYTHING_FRAMES_CREDITS_PER_SECOND, // bare = 80s ceiling
  ...DEPTH_ANYTHING_FRAMES_PER_SECOND_ROWS,
  "depth-anything-frames:120s": 240,
  "depth-anything-frames:300s": 600,
  // ── Replicate MMAudio (video-sfx node) ──
  // BASE credits (pre-markup). creditGuard applies cost_markup_percent at request time.
  "replicate-mmaudio":       10,  // base/legacy default (8s bucket)
  "replicate-mmaudio:8s":    10,
  "replicate-mmaudio:15s":   10,
  "replicate-mmaudio:30s":   20,
  "replicate-mmaudio:60s":   30,
  "replicate-mmaudio:120s":  50,
  "replicate-mmaudio:300s": 110,
  "hailuo-avatar": 190,           // estimated (not in KIE pricing data)
  // ── Audio / TTS / Music ──
  "elevenlabs-v3": 30,             // direct ElevenLabs API — flat per request; the price with length pricing off
  "elevenlabs-v4": 30,             // same flat price as v3 (parity, decided 2026-10-05)
  "elevenlabs-v4-turbo": 15,      // the fast v4 at Turbo v2.5 parity (decided 2026-10-06); flat per request where length pricing is off
  "elevenlabs-turbo": 15,         // flat per request (NOT per 1K chars — that scaling never existed)
  "elevenlabs-multilingual": 30,  // flat per request (NOT per 1K chars)
  "elevenlabs": 15,               // alias for turbo
  // Length-based speech pricing (decided 2026-10-06): the price of ONE started
  // 100 characters, read by lib/speech-credits.ts while
  // SPEECH_LENGTH_PRICING_ENABLED is on; a request is at least
  // SPEECH_FLOOR_UNITS (8) units. The flat rows above stay as they are: they
  // are what a run costs with the flag off and what every client that knows
  // nothing of length pricing shows. Values are re-derived from
  // lib/pricing/elevenlabs-speech-cost.ts by speech-unit-pricing.test.ts —
  // never hand-edited alone. The legacy `elevenlabs` alias has no row: it
  // prices on turbo's (speechUnitCreditId).
  "elevenlabs-v3:per-100-chars": 4,
  "elevenlabs-v4:per-100-chars": 4,
  "elevenlabs-v4-turbo:per-100-chars": 2,
  "elevenlabs-turbo:per-100-chars": 2,
  "elevenlabs-multilingual:per-100-chars": 4,
  // Google's Gemini speech on KIE (decided 2026-11-12, provisional until
  // re-measured on staging): base = KIE's measured cost per 1,000 characters
  // × 2.5, rounded up (1.46 / 2.13 / 5.05 / 6.27 KIE credits). A whole-credit
  // row cannot hold a rate under one credit per 100 characters, so these are
  // quoted per 1,000 (`:per-1k-chars`, `TtsCapabilities.ratePer1kChars`): the
  // same count (started 100s, at least 8), a request = its hundreds × the row
  // ÷ 10, rounded up once. The flat row (length pricing off) is the price of
  // 1,000 characters.
  "gemini-3-8-flash-lite-tts": 4,
  "gemini-3-8-flash-tts": 6,
  "gemini-3-1-flash-tts": 13,
  "gemini-2-5-pro-tts": 16,
  "gemini-3-8-flash-lite-tts:per-1k-chars": 4,
  "gemini-3-8-flash-tts:per-1k-chars": 6,
  "gemini-3-1-flash-tts:per-1k-chars": 13,
  "gemini-2-5-pro-tts:per-1k-chars": 16,
  // Sound effects are priced by the length asked for: one row per whole second
  // (`elevenlabs-sfx:1s` … `:30s`, ELEVENLABS_SFX_PER_SECOND_ROWS below), picked
  // by `textToAudioCreditId` on every path. The bare row is the no-duration
  // default (billed as 5 s) for any caller that still names the engine alone.
  "elevenlabs-sfx": 5 * ELEVENLABS_SFX_CREDITS_PER_SECOND,
  ...ELEVENLABS_SFX_PER_SECOND_ROWS,
  // Seed Audio 1.5 (KIE): four models priced per second of output, one row per
  // billed length (`seed-audio-1-5:<n>s` and the -v2a / -dubbing / -separation
  // ladders), derived from the shared ladders so a row cannot be typed wrong;
  // migration 937 seeds the same values. Rates and holds: @nodaro/shared seed-audio.ts.
  ...seedAudioPriceRows(),
  // Replicate disabled
  // "tangoflux": 4, // Replicate SFX, estimated
  "suno": 30,                     // (V4) — base
  "suno-v4_5": 30,                // (V4.5) — own row since 2026-11-12, the price its runs had under the operation's row
  "suno-v4_5all": 30,             // (V4.5 All) — same
  "suno-v4_5plus": 30,            // (V4.5+) — same
  "suno-v5": 30,                  // (V5)
  "suno-v5_5": 30,                // (V5.5)
  "suno-v6_1": 30,
  "suno-v6_1_wild": 30,
  "suno-v6": 30,                  // (V6 — the default; 12 KIE credits, same as every prior version)
  "suno-v6_wild": 30,             // (V6 Wild)
  "suno-v6_mini": 30,             // (V6 Mini)
  "suno-generate": 30,            // (fallback key for a version with no row in SUNO_VERSION_CREDIT_KEYS)
  "suno-cover": 30,
  "suno-extend": 30,
  "suno-lyrics": 10,
  "suno-separate": 40,            // matches model_pricing (mig 059); held by re-baseline (unclear)
  "suno-separate-stem": 130,      // base
  "suno-separate-single": 80,     // one instrument (split_stem_advanced; mig 545)
  "audio-separation": 30,         // Demucs (ryan5453) on Replicate, fixed reserved tier (Auto/Fast)
  "audio-separation:best": 80,    // htdemucs_ft (~4× compute), fixed reserved tier
  "audio-separation:stems": 60,   // htdemucs_6s (6-stem, heavier than base) — conservative estimate, tune via audit-credits
  "suno-music-video": 10,         // matches model_pricing (mig 059)
  // Song Mashup, one row per Vocals choice (mig 904, `sunoMashupCreditId`):
  // the two songs' own words (the default, the bare id), one song's, music
  // only, or the person's own lyrics.
  "suno-mashup": 65,
  "suno-mashup:song1": 60,
  "suno-mashup:song2": 60,
  "suno-mashup:music-only": 54,
  "suno-mashup:lyrics": 54,
  "suno-replace-section": 20,
  "suno-style-boost": 10,
  "suno-add-instrumental": 30,
  "suno-add-vocals": 30,
  "suno-convert-wav": 10,
  "suno-upload-extend": 30,
  "suno-generate:max": 60,
  "suno-cover:max": 60,
  "suno-extend:max": 60,
  "suno-mashup:max": 95,
  "suno-add-vocals:max": 60,
  "suno-add-instrumental:max": 60,
  "suno-upload-extend:max": 60,
  "suno-replace-section:max": 33,
  "suno-mashup:song1:max": 90,
  "suno-mashup:song2:max": 90,
  "suno-mashup:lyrics:max": 84,
  "suno-mashup:music-only:max": 84,

  "suno-voice-create": 200,       // One-time persona creation (validate + generate); KIE does not publish pricing — flat conservative default
  // Replicate disabled
  // "musicgen": 7,                 // Replicate Meta MusicGen
  // "lyria": 7,                    // Replicate Google Lyria 2
  // "bark": 7,                     // Replicate Suno Bark
  "elevenlabs-isolation": 74,     // /sec, variable; ~148s avg = (from audit)
  // Audio Isolation, per started 10 seconds of its audio as the server reads it
  // (decided 2026-11-18): a run is charged this × its units, at least one, up to
  // 30 minutes (`audioIsolationUnits`). Seeded by migration 678. The two rows
  // above and the `audio-isolation` alias stay for the code a migration reaches before it.
  "elevenlabs-isolation:per-10s": 10,
  // Both Replicate transcription lanes are LIVE again — the canvas Transcribe
  // node has offered them since #768 and /v1/transcribe accepts all three
  // engines, so a commented-out row here is a 503 price_not_configured on a
  // legal request. Values read from the production model_pricing rows
  // (2026-09-21); migration 288 seeded 40 and the table was tuned up from there.
  "whisper": 40,                  // Replicate openai/whisper — no word timings (BASE price, = migration 288; the service markup is applied on top at read time)
  "incredibly-fast-whisper": 40,  // Replicate fast whisper — word timings on request (BASE price, = migration 288)
  "elevenlabs-stt": 22,           // avg (from audit)
  // Nemotron 3.5 Transcribe (KIE) — per STARTED minute of the file, any
  // option (decided 2026-11-12). The RATE row prices FOUR minutes (0.75 a
  // minute fits no whole-credit row); a run reserves
  // `nemotron-3-5-transcribe:<N>m` (N = 1..60), priced as this row × N ÷ 4
  // rounded up once (`nemotronTranscribeMinutesBase`), never stored. The bare
  // engine id is the 60-minute maximum (45 = 3 × 60 ÷ 4): never what a run
  // reserves (the route and the workflow run measure the file first), it bounds
  // any path that would name the engine alone. Migration 636.
  "nemotron-3-5-transcribe:per-4m": 3,
  "nemotron-3-5-transcribe": 45,
  "elevenlabs-dialogue": 25,     // direct ElevenLabs API; flat per request, whatever the length (the price with length pricing off)
  "elevenlabs-dialogue:per-100-chars": 4, // one started 100 characters across lines (decided 2026-10-06)
  "elevenlabs-dialogue-v4": 25,  // direct ElevenLabs API; the same flat price as v3 dialogue, per request
  "elevenlabs-dialogue-v4:per-100-chars": 4, // as v3 dialogue: one started 100 characters across lines (decided 2026-10-06)
  "elevenlabs-voice-changer": 40,  // ElevenLabs speech-to-speech: the voiced-video add-on and the film pipeline's revoice, flat
  // Voice Changer, per started 10 seconds of the audio it revoices as the server
  // reads it (decided 2026-11-22): a run is charged this × its units, at least
  // one, up to 5 minutes (`voiceChangerUnits`). Seeded by migration 681. The
  // flat row above stays for the add-on and the pipeline, which still charge it.
  "elevenlabs-voice-changer:per-10s": 10,
  // ElevenLabs dubbing (async) — PER MINUTE of the dubbed span (route
  // computeCredits: the started minutes x this base, min 1 minute; the 30-minute
  // ceiling when un-probeable). 260 per minute since 2026-11-22 (was 40). The
  // model_pricing row is the same per-minute base (migration 682).
  "elevenlabs-dubbing": 260,
  "elevenlabs-dubbing-v2": usdToCredits(2.2),
  "elevenlabs-voice-remix": 40,    // ElevenLabs voice remix/preview
  "elevenlabs-voice-design": 50,   // ElevenLabs voice design (full controls)
  "elevenlabs-forced-alignment": 30, // ElevenLabs forced alignment
  // ── Speech-to-Video ── (per second of the clip, speechToVideoRun; a bare id is the default 5 s run)
  "speech-to-video": 150,
  "speech-to-video:580p": 230,
  "speech-to-video:720p": 300,
  "speech-to-video:480p:3s": 90,
  "speech-to-video:480p:4s": 120,
  "speech-to-video:480p:5s": 150,
  "speech-to-video:480p:6s": 180,
  "speech-to-video:480p:7s": 210,
  "speech-to-video:480p:8s": 240,
  "speech-to-video:480p:9s": 270,
  "speech-to-video:480p:10s": 300,
  "speech-to-video:580p:3s": 140,
  "speech-to-video:580p:4s": 180,
  "speech-to-video:580p:5s": 230,
  "speech-to-video:580p:6s": 270,
  "speech-to-video:580p:7s": 320,
  "speech-to-video:580p:8s": 360,
  "speech-to-video:580p:9s": 410,
  "speech-to-video:580p:10s": 450,
  "speech-to-video:720p:3s": 180,
  "speech-to-video:720p:4s": 240,
  "speech-to-video:720p:5s": 300,
  "speech-to-video:720p:6s": 360,
  "speech-to-video:720p:7s": 420,
  "speech-to-video:720p:8s": 480,
  "speech-to-video:720p:9s": 540,
  "speech-to-video:720p:10s": 600,
  // ── Processing ──
  "topaz": 120,                     // processing
  "ffmpeg": 10,
  "render-video": RENDER_VIDEO_BASE_CREDITS,            // Remotion compute
  // 3D scene renders past 1920 px on the longest side — 1.5x for a
  // 2560x1440-class frame, 2.5x for a square 2560x2560 one.
  "render-video:3d-large": scene3DRenderTierCredits(RENDER_VIDEO_BASE_CREDITS, "large"),
  "render-video:3d-xlarge": scene3DRenderTierCredits(RENDER_VIDEO_BASE_CREDITS, "xlarge"),
  // Replicate disabled
  // "runway": 20, // Replicate, typical
  // "pika": 20, // Replicate, typical
  // ── LLM (standard tier = base entry, economy = 0.5x min 1, premium = 3x) ──
  "prompt-helper": 7,            // standard
  "prompt-helper:economy": 1,
  "prompt-helper:premium": 7,    // base (Opus 4.7)
  "ai-writer": 4,                // standard (base)
  "ai-writer:economy": 1,
  "ai-writer:premium": 2,        // Opus 4.7
  "llm-chat": 2,                 // standard (base)
  "llm-chat:economy": 1,
  "llm-chat:premium": 6,         // Opus 4.7
  // Workflow Copilot turn: RESERVATION CEILING, not a price. The turn is
  // metered (commitJobCredits metered=true → actual model usage × the
  // identifier's service rate) and `commit_credits` can only refund surplus,
  // so the loop keeps its spend under this ceiling. Single identifier: the
  // copilot runs one model; tiers are not exposed.
  "workflow-copilot": 900,
  // The model ladder's reservation ceilings (migration 344) — the turn still
  // commits METERED actuals; these only scale what is reserved up front.
  "workflow-copilot:economy": 300,
  "workflow-copilot:premium": 2700,
  "translate": 10,                // internal utility (replicate i2i prompt translation)
  "translate:economy": 10,
  "translate:premium": 10,
  "scene-graph-ai": 30,          // standard
  "scene-graph-ai:economy": 10,
  "scene-graph-ai:premium": 40,
  "video-composer": 30,          // standard
  "video-composer:economy": 10,
  "video-composer:premium": 40,
  "after-effects": 20,           // standard
  "after-effects:economy": 10,
  "after-effects:premium": 20,
  "lottie-overlay": 5,          // standard
  "lottie-overlay:economy": 10,
  "lottie-overlay:premium": 20,
  "3d-title": 20,                // standard
  "3d-title:economy": 10,
  "3d-title:premium": 40,
  "motion-graphics": 10,         // standard
  "motion-graphics:economy": 10,
  "motion-graphics:premium": 30,
  "motion-graphics-lottie": 33,         // standard (Sonnet 4.6, ~3K in + 4K out)
  "motion-graphics-lottie:economy": 1,
  "motion-graphics-lottie:premium": 80, // Opus 4.7 at the lottie token profile
  // Scene3D previz authoring (generate-3d-scene / edit-3d-scene). Priced on
  // scene-graph-ai's ladder — the closest analogue: one structured scene
  // description in, one structured scene graph out.
  "3d-scene": 30,                // standard
  "3d-scene:economy": 10,
  "3d-scene:premium": 40,
  // The DETERMINISTIC edit lane: the caller sent `operations`, they are applied
  // by `applyScene3DEditOperations` in-process and no model is ever called. It
  // still gets an identifier (and a job row) so the wire contract, the job
  // history and the refund machinery are identical on both lanes — the price is
  // just zero. Spelled with a hyphen, not `3d-scene:ops`, so it can never be
  // mistaken for a tier suffix that `buildLlmCreditIdentifier` produces.
  "3d-scene-ops": 0,
  ...PINNABLE_SCRIPT_LLM_STATIC,
  "composite": 0,
  "sub-workflow": 0,
  // ── Inline / control nodes — pure in-process logic, no provider cost (0cr).
  //    These mirror node-executor.ts INLINE_NODES. The 2026-05 hard-fail pricing
  //    policy (getModelCreditBaseCost) throws on ANY unconfigured identifier, so
  //    every free inline node needs an explicit 0 entry — otherwise a pipeline
  //    path that prices the node by its bare type stalls with
  //    PriceNotConfiguredError (prod 2026-05-27: shot-list scene generation hit
  //    bare "split-text"). composite / router / sub-workflow are covered nearby.
  "combine-text": 0,
  "split-text": 0,
  "extract-field": 0,
  "json-process": 0,
  "filter-list": 0,
  "deduplicate": 0,
  "merge-lists": 0,
  "sort-list": 0,
  "selector": 0,
  "webhook-output": 0,
  "preview": 0,
  "teleport-send": 0,
  "teleport-receive": 0,
  // ── Choose Best (reduce) — strategy-tiered pricing ──
  // Pure logic strategies are free; pick-best-llm pays for an AI judge call and
  // its price follows the chosen judge model's tier like every other LLM node
  // (buildLlmCreditIdentifier over the "reduce:pick-best-llm" feature id):
  // economy → :economy, standard → bare, premium → :premium. The composite key
  // is built from the node's `data.strategyId` (+ strategyConfig.llmModel) via
  // the CREDIT_COSTS["reduce"] resolver below. There is no base "reduce" entry —
  // the route always reads strategyId and resolves to a composite identifier.
  "reduce:pick-best-llm": 10,
  "reduce:pick-best-llm:economy": 3,
  "reduce:pick-best-llm:premium": 25,
  "reduce:concat": 0,
  "reduce:first-non-empty": 0,
  "reduce:count": 0,
  "reduce:vote": 0,
  "reduce:merge-json": 0,
  // ── Node types (additional entries for workflow estimation by node.type) ──
  "generate-script": 20,
  "generate-script:economy": 10,
  "generate-script:premium": 30,
  // ── Video Director (HyperFrames Phase 1) — fixed model: claude-sonnet-4.6 (standard) ──
  // No :economy/:premium composites — the authoring model is not user-selectable.
  // Math: ~6K input × /M + ~8K output × /M = → × → ceil = 9
  "video-director": 90,
  "generate-image": 20,
  "edit-image": 20,
  "image-to-image": 20,
  "modify-image": 20,
  "upscale-image": 10,
  "remove-background": 10,
  // Bare-id fallback reserves (fire only when no duration-composite matches).
  // Re-sized 2026-07-30 to cover observed composite actuals (29-47 cr) — the
  // old 25 sat below the real worst case. Commit meters down to actual.
  "image-to-video": 500,
  "video-to-video": 250,
  "text-to-video": 500,
  "text-to-speech": 30,
  "generate-music": 180,
  "text-to-audio": 30,
  "lip-sync": 130,
  // LatentSync (Replicate). The bucket of the audio's length is the run's
  // HOLD and the most it is charged (decided 2026-11-22: the price shown); the
  // charge is what the run used (`isLipSyncChargedAtRunCost`: the worker
  // commits the provider's cost as base credits, marked up and releasing the
  // rest of the hold). Rows: 40 credits plus 4 per second of the bucket — a run has a
  // part that does not grow with its length (measured on real runs: clips of
  // 8 to 13 s settled at 56 to 63 base credits).
  // The bare row is the single price from before the buckets, and no run
  // holds it any more. It is NOT raised to the 300 s ceiling in this change:
  // a migration reaches the database before the code that reads the bucket
  // rows is live, and until then a run is still charged the bare row as it is.
  // Raise it (row + migration) in a later release.
  "latentsync": 7,
  "latentsync:15s": 100,
  "latentsync:30s": 160,
  "latentsync:60s": 280,
  "latentsync:120s": 520,
  "latentsync:300s": 1240,                // 5-min ceiling
  "wav2lip": 10,
  "video-retalking": 200,
  "sadtalker": 50,
  "video-upscale": 150,
  // Video Depth's node-type row: a display and estimate fallback only, never
  // reserved (a run reserves its clip's own `<provider>:<n>s` row). 300 is the
  // price of 15 s of Video Depth Anything, no longer its cheapest row (1 s is
  // 20); value-checked against migration 502, so changing it takes a migration.
  "video-depth": 300,
  "extend-video": 400,
  // LTX 2.3 Pro retake — fallback for node-registry display and any
  // defensive lookups when the route's computeCredits hook isn't reached.
  // Real reservation uses `ltx-2.3-pro-retake:per-second × retakeDuration`.
  "video-retake": 1000,
  // Face Swap (Replicate, billed by GPU time): the least a run is charged; a
  // run whose processing cost more is charged what it cost (`faceSwapSettle`).
  // 119 since 2026-11-22 (was 130; migration 682): with Face Swap's own pricing
  // setting in Admin, the price shown stays where it was.
  "roop-face-swap": 119,
  "generate-mask": 50,             // adirik/grounded-sam (Replicate) — segmentation mask
  // ── Video Mask (SAM 3.1 / SAM 3 on fal, video-mask node) — one row per model
  // and clip length at the 30 fps basis (`videoMaskCreditId` in @nodaro/shared;
  // a faster clip is priced proportionally longer). BASE credits =
  // usdToCredits(provider cost at the bucket's top length, billed per
  // 1,800-frame chunk the way the worker sends it); creditGuard applies the
  // markup. The bare id is the ceiling row (never reserved — every run
  // measures its clip).
  "video-mask": 2825,
  "sam-3.1-video:5s": 50,
  "sam-3.1-video:10s": 95,
  "sam-3.1-video:15s": 145,
  "sam-3.1-video:30s": 285,
  "sam-3.1-video:60s": 565,
  "sam-3.1-video:90s": 850,
  "sam-3.1-video:120s": 1130,
  "sam-3.1-video:180s": 1695,
  "sam-3.1-video:240s": 2260,
  "sam-3.1-video:300s": 2825,
  "sam-3-video:5s": 25,
  "sam-3-video:10s": 48,
  "sam-3-video:15s": 73,
  "sam-3-video:30s": 143,
  "sam-3-video:60s": 283,
  "sam-3-video:90s": 425,
  "sam-3-video:120s": 565,
  "sam-3-video:180s": 848,
  "sam-3-video:240s": 1130,
  "sam-3-video:300s": 1413,
  // Mask Composite: local ffmpeg, ONE pricing unit = 5 s of the result
  // (`maskCompositeUnits`), like the video-utility nodes' CREDIT_UNIT.
  "mask-composite": 10,
  // Mask Erase (an internal step of a trend face mask's marks): local ffmpeg,
  // ONE pricing unit = 5 s of the mask (`maskEraseUnits`), the video-utility unit.
  "mask-erase": 10,
  // Mask Outline (an internal step of a trend face mask's role outlines): local
  // drawing, ONE pricing unit = 5 s of the clip (`maskOutlineUnits`), the video-utility unit.
  "mask-outline": 10,
  // Video Face Mesh (an internal step of Video Remake's face masking): local
  // drawing, ONE base credit per second of the clip's bucket at the 30 fps
  // basis (`videoFaceMeshCreditId` in @nodaro/shared; a run past 300 s, Video
  // Mask's own cap, is refused).
  "video-face-mesh:5s": 5,
  "video-face-mesh:10s": 10,
  "video-face-mesh:15s": 15,
  "video-face-mesh:30s": 30,
  "video-face-mesh:60s": 60,
  "video-face-mesh:120s": 120,
  "video-face-mesh:300s": 300,
  "transcribe": 10,
  // ── Web Scrape (Apify + direct RSS) ──
  "web-scrape": 20,
  "web-scrape:google-search": 30,
  "web-scrape:content-crawler": 10,
  "web-scrape:content-crawler:site": 50,
  "web-scrape:instagram": 10,
  "web-scrape:tiktok": 10,
  "web-scrape:rss": 10,
  // ── Site Capture (POST /v1/site-capture, MCP capture_site): flat per capture ──
  "site-capture": 10,
  // Meta Ads scraper: 1 credit per REQUESTED ad, rounded up to a tier of
  // count × sources, plus the optional per-ad analysis multiples and their
  // per-ad settlement rows (packages/shared/src/meta-ads-scrape.ts is the
  // formula AND the table — one source for this fallback, the frontend
  // badge and the docs; the bare id is the pre-Zod guard fallback).
  // Migrations 428 + 429.
  ...META_ADS_SCRAPE_CREDIT_COSTS,
  // Instagram scraper: 1 credit per requested post, tiered on count × sources,
  // + the same analysis multiples (packages/shared is the table). Migration 433.
  ...INSTAGRAM_SCRAPE_CREDIT_COSTS,
  // Social Search: per page of up to 20 results (20 / 40 / 60 posts), the same
  // on every platform. Cloud-only — a private plugin runs the search; these
  // are the public prices it is billed at (packages/shared social-search.ts is
  // the table).
  ...SOCIAL_SEARCH_CREDIT_COSTS,
  // Competitor scan: one Social Search page per search the scan runs
  // (competitor-scan:<n> = n pages). Cloud-only, like Social Search
  // (packages/shared competitors.ts is the table). Migration 447. Kept for a
  // plugin that still reserves them; scans are now charged per page:
  ...COMPETITOR_SCAN_CREDIT_COSTS,
  // A brand's or a topic's scan: one row per Social Search page it runs,
  // summed (competitor-scan:per-page, topic-scan:per-page). Migration 664.
  ...SCAN_PAGE_CREDIT_COSTS,
  "qa-check": 20,
  "qa-check:economy": 10,
  "qa-check:premium": 40,
  // ── Video utilities priced per unit (Trim / Loop / Combine / Assemble
  //    Narrated Video). A run is charged units × the node's own row (its
  //    `model_pricing` row, else this value) on both paths — the route's
  //    computeCredits and the workflow run's override, one mapping in
  //    lib/video-utility-credits.ts through `unitRateBaseCredits` — so its
  //    quote (the row × units) is its charge. Each row is ONE unit and mirrors
  //    VIDEO_UTIL_PRICING.CREDIT_UNIT, the unit the estimators count in
  //    (pinned by video-utility-credits.test.ts).
  "combine-videos": 10,
  // apply-edl — render an EDL into ONE media file (local ffmpeg, no provider
  // cost). Priced PER MINUTE of rendered output: the route's computeCredits and
  // the DAG's applyEdlCreditOverride both reserve `this × ceil(edlDurationMs/
  // 60000)`. The bare row here is the estimator fallback (1-minute floor).
  // Value is the single source of truth `APPLY_EDL_CREDITS_PER_OUTPUT_MINUTE`
  // (lib/apply-edl-plan.ts); the model_pricing row (migration 431) mirrors it.
  // Decided 2026-10-04: the final stays at 10.
  // One row per render QUALITY, for a video and an audio output alike: every
  // site takes the id from `applyEdlCreditId(quality)` (@nodaro/shared).
  "apply-edl": APPLY_EDL_CREDITS_PER_OUTPUT_MINUTE,
  // The preview (`quality: "proxy"`) — its own, lower per-minute rate,
  // decided 2026-10-05. Value is `APPLY_EDL_PROXY_CREDITS_PER_OUTPUT_MINUTE`
  // (lib/apply-edl-plan.ts); migration 454 seeded the row, 455 reprices it. The proxy < final guard
  // reads these code values, not the admin rows, so the two model_pricing rows
  // are retuned together (the node docs say so).
  "apply-edl:proxy": APPLY_EDL_PROXY_CREDITS_PER_OUTPUT_MINUTE,
  // speaker-view — an edit rendered with its speakers on screen (the cloud
  // plugin's renderer over core's EDL timeline). Priced PER MINUTE of output
  // in two tiers by how many speakers it composites at once, decided
  // 2026-10-10: 1–2 tiles and no zoom on `speaker-view` (10) /
  // `speaker-view:proxy` (2), 3–6 tiles or any zoom on `speaker-view:complex`
  // (12) / `speaker-view:complex:proxy` (3). Every site takes the id from
  // `speakerViewCreditId(quality, tier)` (@nodaro/shared); the values are
  // `SPEAKER_VIEW_CREDITS_PER_OUTPUT_MINUTE` (lib/speaker-view-plan.ts), the
  // model_pricing rows mirror them.
  ...SPEAKER_VIEW_CREDITS_PER_OUTPUT_MINUTE,
  // speaker-frames — where each speaker's face is, per camera (the cloud
  // plugin's YuNet detection, no vendor). Priced per started BLOCK of 1,000
  // sampled frames, decided 2026-10-16: one rate for every footage class.
  // The route's computeCredits and the DAG's speakerFramesCreditOverride both
  // reserve `this × max(1, ⌈frames ÷ 1,000⌉)` from the server-counted scope
  // (lib/speaker-frames-plan.ts); the bare row is the estimators' one-block
  // floor. Value is `SPEAKER_FRAMES_CREDITS_PER_BLOCK` (@nodaro/render-rules);
  // the model_pricing row (migration 530) mirrors it.
  [SPEAKER_FRAMES_CREDIT_ID]: SPEAKER_FRAMES_CREDITS_PER_BLOCK,
  // Image Collage — composites N images into one 2K/4K image (local ffmpeg,
  // no provider cost). Priced by resolution. Base + resolution composites;
  // the single-node route uses computeCredits, workflow runs reserve the
  // composite via the payload-builder modelIdentifier. See migration 244.
  "image-collage": 20,
  "image-collage:2K": 20,
  "image-collage:4K": 40,
  // Image Overlay — places up to 12 image layers (logo, badge, cut-out) on a
  // base image with sharp (local compute, no provider cost). Flat: a banner
  // and a 4K poster cost the same to composite. See migration 394.
  // Base only — the route / orchestrator / canvas add IMAGE_OVERLAY_VARIANT_CREDITS
  // per extra platform render via imageOverlayCredits (@nodaro/shared).
  "image-overlay": 10,
  // Assemble Narrated Video — fits N ordered (clip, voice) blocks into one
  // MP4 via ffmpeg (local compute, no external provider cost). ONE unit (see
  // the video-utility rows above): a run is 3 units + 1 per 6 blocks
  // (assembleNarratedVideoCredits), on the route and the workflow run alike.
  "assemble-narrated-video": 10,
  "merge-video-audio": 20,
  "add-captions": 30,
  "add-captions:kinetic": 50,
  "resize-video": 20,
  "trim-audio": 10,
  // Silence Detect — one local ffmpeg `silencedetect` pass over the audio
  // proxy, no external provider. Flat 10cr, the scale of its local-ffmpeg
  // siblings (seeded at 1 by migration 430 — a ×10 re-denomination slip,
  // corrected by migration 439). Keyless; community works.
  "silence-detect": 10,
  // Podcast pack (decided 2026-11-18): one rate per started 15 seconds of the
  // original recording, every tool chosen in the pack included (its steps hold
  // 0, lib/covered-step.ts). A pack of N units is quoted whole as
  // `podcast-pack:per-15s:<N>u`. Migration 673.
  "podcast-pack:per-15s": 20,
  // Audio Sync — measures 2–6 recordings' clock offsets (local ffmpeg decode +
  // in-process cross-correlation, no provider). Priced PER SOURCE ALIGNED to
  // the reference: `audio-sync:<n>src` = 10 × (n − 1) — 2 sources 10 … 6
  // sources 50 (decided 2026-09-25). Composites only (no bare row): every lane
  // names a composite through `audioSyncCreditId` (lib/audio-sync-credit-id.ts),
  // the single source of these rows; migration 443 mirrors them. Keyless.
  ...AUDIO_SYNC_CREDIT_COSTS,
  "split-media": 20,
  "extract-audio": 10,
  "mix-audio": 20,
  "combine-audio": 10,
  "adjust-volume": 10,
  "audio-fx": 20,                  // Demucs-free FFmpeg audio effects (reverb/EQ/echo)
  // Pitch & Tempo (ffmpeg rubberband) — the RATE row: credits per started
  // input minute. A run reserves `pitch-tempo:<N>m` (N = 1..30), priced as
  // this row × N (`pitchTempoMinutesBase`), never stored. Migration 500.
  "pitch-tempo": 20,
  "trim-video": 10,
  "extract-frame": 10,
  "speed-ramp": 20,
  "speed-ramp:smooth": 50, // motion-compensated interpolation (minterpolate) — 5-20x slower than fast
  "loop-video": 10,
  "fade-video": 10,
  // Video Overlay — timed image and video layers over a video in one local
  // FFmpeg pass (no provider cost). An image-only run: flat, whatever the layer
  // count or length. A run with a video layer: ONE pricing unit = 5 s of the
  // output (the base's length, `videoOverlayVideoUnits`), like Mask Composite.
  "video-overlay": 20,
  "video-overlay:video": 10,
  // Still to Video: one minute at 720p. Scale the charged rate by length and resolution.
  "still-to-video": 0, // legacy flat row for older workers
  "still-to-video:minute": 1,
  // Slideshow remains free.
  "slideshow": 0,
  "transcode-video": 10,
  "audio-isolation": 80,          // alias for elevenlabs-isolation
  // node-type fallback — reachable only when the dialogue model's own row is unpriced; equals the default dialogue model's flat row
  "text-to-dialogue": 25,
  "image-to-text": 3,
  "image-to-text:economy": 1,
  "image-to-text:premium": 4,
  // Describe to Picker — repriced 2026-10-20 from a production cost audit
  // (migration 546). The analyzer's prompt is a rendered catalog legend, so a
  // read is ~35k input tokens on Opus 5.5, ~53k on Fable 5, ~20k on Gemini
  // 3.8 Flash (jobs.output_data.usage, ~130 runs since 2026-10-01). The rows
  // were flat 10 (charged 11 ≈ $0.07) while a read cost the platform ~$0.007
  // on Gemini 3.8 Flash, ~$0.035 on Sonnet 5.5 and ~$0.075 on an Opus-class
  // model on KIE. Each rung is set for ≥ 25% headroom over its worst-case
  // cost at the lowest credit value ($0.0025): charged 11 / 20 / 40 at the
  // deployment's 10% markup (base × 1.1, rounded up). Fable 5 ($0.60–0.90 a
  // read) is withheld from the node (DESCRIBE_TO_PICKER_WITHHELD_MODELS).
  // The default read moved to Gemini 3.8 Flash the same day.
  "describe-to-picker": 18,
  "describe-to-picker:economy": 10,
  "describe-to-picker:premium": 36,
  // The direct rung is set EXPLICITLY (charged 150), not derived from premium
  // × LLM_PREMIUM_DIRECT_MULTIPLIER: a read on Anthropic's own API — Advanced
  // mode, or any Claude effort (Opus 5.5 at high, the former default) — cost
  // $0.17–0.28 on Opus 5.5 at the direct rates, which the 2.5× rule (90,
  // charged 99 ≈ $0.25) does not cover. Listed in
  // LLM_PREMIUM_DIRECT_EXPLICIT so the rung guard knows it is a decision.
  "describe-to-picker:premium-direct": 136,
  // Text to Picker (POST /v1/text-to-picker) — its OWN feature id since the
  // same audit (migration 546; it billed describe-to-picker's rungs before).
  // Its default run analyzes EVERY picker — ~99k input tokens over the family
  // batches (the route's own header) — so describe-to-picker's rows did not
  // cover it: ~$0.035 on Gemini 3.8 Flash (KIE), ~$0.09 on Sonnet 5.5 (KIE),
  // ~$0.18 on an Opus-class model (KIE) and ~$0.44 on Opus 5.5 on Anthropic's
  // own API, against 11 / 150 charged. Each rung is set for ≥ 25% headroom
  // over its worst-case cost at $0.0025 a credit: charged 18 / 46 / 90 / 220
  // (base × 1.1, rounded up). The direct rung is stated
  // (LLM_PREMIUM_DIRECT_EXPLICIT), not the 2.5× derivation (203, charged 224
  // ≈ $0.56 — covers it, but a stated row keeps the basis with the price).
  "text-to-picker:economy": 16,
  "text-to-picker": 41,
  "text-to-picker:premium": 81,
  "text-to-picker:premium-direct": 200,
  // POST /v1/llm/structured — its own feature id, not llm-chat's: a rendered
  // catalog legend as the system prompt is several times a chat turn. Priced
  // at describe-to-picker's rungs: the same legend-sized read on the same
  // models (migration 358 seeded it flat at 10; repriced with describe-to-
  // picker in migration 546 — the premium-direct row stated, see
  // LLM_PREMIUM_DIRECT_EXPLICIT). Fable 5 is withheld from it too.
  "llm-structured": 18,
  "llm-structured:economy": 10,
  "llm-structured:premium": 36,
  "llm-structured:premium-direct": 136,
  "image-critic": 20,
  "image-critic:economy": 10,
  "image-critic:premium": 40,
  // Content Recipe — one structured call over one post, flat per call by the
  // model's tier (owner decision 2026-10-01). Cloud-only: the private plugin
  // runs it; these are the public prices it is billed at.
  "content-recipe:economy": 5,
  "content-recipe": 20,
  "content-recipe:premium": 35,
  // UGC Script (Cloud only): one flat price per run, however many rewrites it takes; refunded when it fails.
  "ugc-script": 20,
  // UGC Clip (Cloud only): admitted with a computed ceiling (creditOverride) that replaces this row; the
  // row exists only so the price read before the override never throws. Never charged, never shown
  // (the estimate prices UGC through the plugin seam).
  "ugc-clip": 0,
  // UGC Creator / UGC Clips / UGC Cards (Cloud only): free nodes. Their paid steps run as their own jobs
  // (images, readings, clips, alignment), each priced under its own row. These 0 rows match the editor's
  // cold-cache fallbacks (NODE_CREDIT_COSTS, frontend-credit-fallback-parity.test.ts), as sub-workflow's does.
  "ugc-creator": 0,
  "ugc-clips": 0,
  "ugc-cards": 0,
  // UGC Finish (Cloud only): a free node. Its paid step (a video cut from one recorded speech) is the plugin's
  // finish job, priced under that job's own row; any other video passes through with no job.
  "ugc-finish-clips": 0,
  // Content Ideas — charged per batch of up to five ideas (owner decision
  // 2026-10-02): 1–5 ideas bill the base id, 6–10 the `:10` id at two batches.
  // The count rule lives in @nodaro/shared content-recipe-ideas.ts.
  "content-ideas:economy": 10,
  "content-ideas": 35,
  "content-ideas:premium": 50,
  "content-ideas:10:economy": 20,
  "content-ideas:10": 70,
  "content-ideas:10:premium": 100,
  "character": 20,
  "object": 20,
  "location": 20,
  "voice-changer": 40,
  // Per MINUTE of stem audio per speech-to-speech slot, prorated per second (the plugin
  // route/handler read this unit through ee/billing/voice-changer-pro-credits.ts;
  // its siblings -analyze/-export/-respeak are seeded by the plugin and rowed
  // by migration 427).
  "voice-changer-pro": 60,
  // The plugin's own seeds (staticCreditCosts(), registered over these on
  // load) — repeated here at the same values so migration 427's rows are not
  // ghosts and ee/billing/voice-changer-pro-credits.ts prices without the
  // plugin loaded (tests, previews). Keep the four pairs equal.
  "voice-changer-pro-analyze": 12,   // per MINUTE of clip, prorated per second (voice-changer-pro-pricing.ts)
  "voice-changer-pro-export": 1,     // flat: a stream-copy remux
  "voice-changer-pro-respeak": 30,   // per started 1K re-spoken chars (elevenlabs-v3 parity)
  // The FLOOR of the metered translate step ("Re-speak in another language"):
  // the step reserves a per-tier ceiling from its source characters and
  // commits the translation model's measured usage, never below this row.
  // The per-tier ceilings live in ee/billing/voice-changer-pro-credits.ts.
  "voice-changer-pro-translate": 2,
  // Video Remake's per-second fee rates (the cast-swap plugin): BASE credits
  // per second, admin-tunable rows the plugin reads through
  // `tk.http.unitRatePrice` (decided 2026-11-03). Seeded by migration 591 and
  // repeated here at the same values, so its rows are not ghosts and a host
  // without them prices the same. Keep the two pairs equal.
  "cast-swap:per-second": 2,
  "cast-swap-full-quality:per-second": 4,
  // Replace Audio (the cloud plugin): BASE credits per run, by its mode and
  // whether its music is made from a prompt. Seeded by migration 675 and
  // repeated here at the same values (the plugin's floors are these too), so
  // its rows are not ghosts and a host without them prices the same.
  "replace-audio": 150,
  "replace-audio:prompt": 180,
  "replace-audio:replace-all": 50,
  "replace-audio:replace-all:prompt": 80,
  "generate-video-pro": 100,       // multi-segment stitch fee-base (flat, on top of per-second segment cost — see ee/billing/generate-video-pro-credits.ts)
  "edit-video-pro": 100,           // replace-span bridge fee-base (flat, on top of per-second ref-rate segment cost — see ee/billing/edit-video-pro-credits.ts)
  "dubbing": 80,
  "voice-remix": 40,
  "voice-design": 50,
  "forced-alignment": 30,
  "social-media-format": 20,
  "social-publish": 10,
  "instagram-post": 10,
  "tiktok-post": 10,
  "youtube-upload": 10,
  "linkedin-post": 10,
  "x-post": 10,
  "facebook-post": 10,
  "telegram-post": 10,
  "publish-social": 10,
  // Telegram Reply — one message to the run's owner, flat (owner decision
  // 2026-10-02). Cloud-only: the private plugin sends it.
  "telegram-account-send": 10,
  "telegram-channel-feed": 10,
  // Collections (migration 462 / pricing rows 463): free — the plan's caps, not credits, bound them.
  "collection-write": 0,
  "collection-read": 0,
  // Read Inspiration / Read Competitor (pricing rows 485): free — they read what the account already holds.
  "inspiration-read": 0,
  "competitor-read": 0,
  "save-to-storage": 0,
  "router": 0,
  "component": 0,               // Component node itself is free; inner nodes have their own costs
  // ── Generative Pipeline (Story-to-Video) ──
  // Pipeline orchestration is variable-cost — the upfront estimate is set per run.
  // These are FALLBACK costs the credit-guard uses when an estimate isn't supplied
  // (defensive — the route always supplies one). Number chosen as the median Phase 1A
  // Stage 1-only run (Detection + Showrunner + 2 critics ≈ 30 credits).
  "pipeline-orchestration": 300,
  "pipeline-orchestration:stage_1_only": 300,
  // The editor's GenerativePipelineConfig + node-toolbar call POST
  // /v1/credits/model-costs with the node-type slug ("generative-pipeline")
  // to display the credit estimate. Without an entry here OR a DB row the
  // lookup throws PriceNotConfiguredError → 503. The actual per-run cost
  // is computed by estimateUpfrontCredits (duration × format × mode), so
  // this static row is a UI display fallback only — it's NOT the value
  // charged at run time.
  "generative-pipeline": 300,
  // Phase 2 (granular-pipeline-control): per-call Showrunner refine of a
  // single scene from the ScriptPanel "Regenerate this scene" button.
  // Charged per click — flat 3 credits (1 LLM call, single-SceneSpec emit,
  // actual cost @ Sonnet 4.6 + buffer).
  "regenerate-scene": 30,
  // ── Scene-Context Helpers (Phase 1B.3, §6.11) ──
  // Per-call LLM micro-actions invoked from a SceneNode's context panel.
  // Reserve/refund via backend/src/ee/pipelines/scene-helper-credits.ts.
  // DB source-of-truth: supabase/migrations/130_seed_scene_helper_pricing.sql.
  "scene-helper:audit_prompt": 10,
  "scene-helper:improve_prompt": 20,
  "scene-helper:generate_motion": 10,
  "scene-helper:optimize_for_model": 20,
  "scene-helper:add_broll": 20,
  "scene-helper:bridge_to_next_scene": 20,
  "scene-helper:anchor_scene_style": 20,
  // Phase 1C.1 vision-keyframe helpers — DB row in migration 134.
  // Audit Images: 1 Sonnet vision call per shot (≤8 shots). 3cr covers the
  // amortized average. Validate Match Cut: 1 Sonnet vision call with 2 images.
  // Fix Continuity: 1 Sonnet vision call + (conditional) image regen via
  // pipelineGenerateImage; 4cr covers the critic + 1cr buffer over the cheap
  // image_model regen (e.g. nano-banana). All 3 entries are added together
  // so the credit-pricing-migration-sync REVERSE-direction test stays green
  // (migration 134 seeds all 3 model_pricing rows in one statement).
  "scene-helper:audit_images": 10,
  "scene-helper:fix_continuity": 10,
  "scene-helper:validate_match_cut": 10,
  // Phase 1C.2 Stage 7 sub-steps — DB rows in migration 135.
  // Editor LLM: one Sonnet vision call per pipeline (3cr). Beat-grid extract:
  // pure FFmpeg/aubio post-process, no LLM/provider cost (0cr). Music timeline:
  // 4cr covers the Suno gen wrapper overhead (the Suno cost is reserved
  // separately via the Suno worker). Final merge: 3cr for the FFmpeg combine
  // pass with cut decisions + music overlay. FreeCut export: pure JSON
  // generation, no provider cost (0cr).
  "pipeline-editor-llm": 30,
  "pipeline-beat-grid-extract": 0,
  "pipeline-music-timeline": 40,
  "pipeline-final-merge": 30,
  "pipeline-freecut-export": 0,
  // ── Beeble SwitchX relight — 30-frame-block × resolution reserve holds ──
  // 17 ids: bare (= 240f/1080p worst-case) + 8 block tiers (30/60/90/120/150/
  // 180/210/240, SWITCHX_FRAME_TIERS) × 2 resolutions (720/1080p). ANCHORED to
  // Beeble's published rate 2026-06-26 (developer.beeble.ai/pricing): metered per
  // 30-frame block — 720p f, 1080p f — committed verbatim. BASE
  // (no platform margin): block credits = blockUSD / @720p, 15 @1080p.
  // Tiers are 30-frame multiples so each snaps to the exact block Beeble bills
  // (ceil(frames/30)). Mirrors migration 241 rows (credit-pricing-migration-sync).
  "beeble-switchx": 1200,
  "beeble-switchx:30f:1080p": 150,
  "beeble-switchx:30f:720p": 50,
  "beeble-switchx:60f:1080p": 300,
  "beeble-switchx:60f:720p": 100,
  "beeble-switchx:90f:1080p": 450,
  "beeble-switchx:90f:720p": 150,
  "beeble-switchx:120f:1080p": 600,
  "beeble-switchx:120f:720p": 200,
  "beeble-switchx:150f:1080p": 750,
  "beeble-switchx:150f:720p": 250,
  "beeble-switchx:180f:1080p": 900,
  "beeble-switchx:180f:720p": 300,
  "beeble-switchx:210f:1080p": 1050,
  "beeble-switchx:210f:720p": 350,
  "beeble-switchx:240f:1080p": 1200,
  "beeble-switchx:240f:720p": 400,
}, unitStaticCosts(UNIT_PRICES))

/**
 * The `premium-direct` rung (decided 2026-10-08): what a PREMIUM model costs
 * when the call runs on the vendor's own API — Advanced mode, or a reasoning
 * effort on a model whose effort only works there (`llmServesDirect` in
 * @nodaro/shared). The direct lane bills ~2.5× the aggregator per token, and a
 * premium model had no rung above it, so its direct call cost the same as its
 * aggregator call. Every tier-priced LLM feature gets one, DERIVED from its own
 * premium price so a new feature or a repriced premium can't leave it stale —
 * unless the feature is in {@link LLM_PREMIUM_DIRECT_EXPLICIT}, whose rung is
 * a stated row with its own cost basis. The seed migration (490) applied the
 * same multiplier to the live prices.
 */
export const LLM_PREMIUM_DIRECT_MULTIPLIER = 2.5

/**
 * Features whose `premium-direct` row is SET, not derived: the multiplier
 * understates what their direct call costs, so the row carries a measured
 * basis instead (the comment on its STATIC_CREDIT_COSTS entry). Each maps to
 * the migration that states the row, so the rung guard can hold the static
 * row to it; the derivation loop below never overwrites a stated row (`??=`).
 */
export const LLM_PREMIUM_DIRECT_EXPLICIT: Readonly<Record<string, { migration: string; reason: string }>> = {
  "describe-to-picker": {
    migration: "546_describe_to_picker_reprice.sql",
    reason: "a legend-sized read on Anthropic's own API costs well over 2.5× its aggregator read (production cost audit, 2026-10-20)",
  },
  "llm-structured": {
    migration: "546_describe_to_picker_reprice.sql",
    reason: "the same legend-sized read as describe-to-picker, on the caller's own schema and system prompt — priced at its rungs (production cost audit, 2026-10-20)",
  },
  "text-to-picker": {
    migration: "546_describe_to_picker_reprice.sql",
    reason: "an all-picker text read is ~99k input tokens; its direct rung is stated on the measured Opus 5.5 cost (production cost audit, 2026-10-20)",
  },
}

/**
 * The features whose credit id is built by `buildLlmCreditIdentifier` with the
 * caller's model, effort AND Advanced flag — the only ones a direct call can
 * reach `premium-direct` on. Explicit, so a new tier-priced id is a decision:
 * the guard test fails until it is listed here or in NO_DIRECT_RUNG.
 */
export const LLM_DIRECT_RUNG_FEATURES: readonly string[] = [
  "prompt-helper", "ai-writer", "llm-chat", "translate", "scene-graph-ai", "video-composer",
  "after-effects", "lottie-overlay", "3d-title", "motion-graphics", "motion-graphics-lottie",
  "3d-scene", "reduce:pick-best-llm", "generate-script", "qa-check", "image-to-text",
  "describe-to-picker", "text-to-picker", "llm-structured", "image-critic", "content-recipe", "content-ideas",
  "content-ideas:10",
]

/**
 * Tier-priced ids that get NO direct rung, each with its reason. A prefix
 * entry (ending ":") covers every id under it.
 *  - workflow-copilot: reservation CEILINGS on a metered, always-direct loop.
 *  - the social scrapers' per-ad analysis tiers: their ids are not built by
 *    `buildLlmCreditIdentifier` but by the social module, which reads the same
 *    rung (`llmCreditRung`) and carries its OWN premium-direct rows for a
 *    model served direct (a `directOnly` one — the routes send no effort and
 *    no Advanced flag). Held to the multiplier below by a billing test.
 */
export const NO_DIRECT_RUNG: readonly string[] = [
  "workflow-copilot",
  "meta-ads-analysis",
  "instagram-analysis",
  "meta-ads-scrape:",
  "instagram-scrape:",
]

/** Every `X` with both an `X:economy` and an `X:premium` price — the ids that
 *  bill in tiers. Exported for the guard test. */
export function llmTierPricedFeatures(costs: Readonly<Record<string, number>> = STATIC_CREDIT_COSTS): string[] {
  return Object.keys(costs)
    .filter((id) => id.endsWith(":premium") && !id.endsWith(":premium-direct"))
    .map((id) => id.slice(0, -":premium".length))
    .filter((feature) => `${feature}:economy` in costs)
}

for (const feature of LLM_DIRECT_RUNG_FEATURES) {
  STATIC_CREDIT_COSTS[`${feature}:premium-direct`] ??= Math.ceil(
    STATIC_CREDIT_COSTS[`${feature}:premium`]! * LLM_PREMIUM_DIRECT_MULTIPLIER,
  )
}

/**
 * Additive registration hook for private-plugin static credit costs. Called
 * by the private-plugins loader (`backend/src/lib/private-plugins/load.ts`)
 * once per loaded plugin that declares `staticCreditCosts()` — e.g. a future
 * born-private plugin needing a STATIC_CREDIT_COSTS fallback entry the core
 * app doesn't ship with.
 *
 * Merges into STATIC_CREDIT_COSTS WITHOUT overwriting existing keys: a
 * plugin can only ADD pricing for identifiers core doesn't already know
 * about, never override a core-defined (or another plugin's already
 * registered) price. No-op for any key that already exists — idempotent to
 * call more than once with the same map.
 */
export function registerStaticCreditCosts(costs: Record<string, number>): void {
  for (const [identifier, creditCost] of Object.entries(costs)) {
    if (!(identifier in STATIC_CREDIT_COSTS)) {
      STATIC_CREDIT_COSTS[identifier] = creditCost
    }
  }
}

// ============================================================
// Composite Credit Identifier Resolvers (per-node-type)
// ============================================================
//
// Node-type → resolver(data) → composite identifier string.
//
// When a node's credit cost depends on a runtime config field (e.g. Reduce's
// `strategyId`) the route's `creditGuard` resolver calls into this map to
// build the composite key, which is then looked up in `STATIC_CREDIT_COSTS`
// (or the `model_pricing` DB table) the same way provider+quality composites
// like `gpt-image:high` are resolved.
//
// Image/video providers historically build their composites via
// `buildCreditModelIdentifier()` / `buildVideoCreditModelIdentifier()` in
// `@nodaro/shared` (kept there because frontend mirrors the logic). This
// `CREDIT_COSTS` map is for node-type-level resolvers that don't fit that
// provider+quality shape — anything where the node's *strategy* or *mode*
// drives the price.

/**
 * The id a metered LLM node is PRICED under for a run estimate (A5/§8.5): the
 * price key `<feature>:<model>[:direct | :effort-<level>]` (`llmPriceKey`), which the charged
 * price table answers with the model's typical-usage estimate — never a tier
 * row. An unset model is the feature's default (`llmDefaultsFeature`). Under
 * the rollback (`!llmMeteredPricing()`) the tier id, exactly as before. The
 * DAG's own reservation of a metered node is its hold (`computeLlmMeteredHold`,
 * node-executor), not this id.
 */
function meteredLlmNodeId(
  feature: string,
  model: string | undefined,
  reasoningEffort: string | undefined,
  advancedMode: boolean,
  tierId: () => string,
): string {
  if (!llmMeteredPricing()) return tierId()
  const modelId = model || LLM_FEATURE_DEFAULTS[llmDefaultsFeature(feature) as LlmFeature]
  return modelId ? llmPriceKey(feature, modelId, reasoningEffort, advancedMode) : tierId()
}

/** The one metered LLM call a node's run makes, as its route or DAG step resolves it. */
interface MeteredNodeCall {
  readonly feature: string
  /** As stored; unset = the feature's default (`meteredLlmPriceKeyOf`). */
  readonly modelId: string | undefined
  readonly reasoningEffort: string | undefined
  readonly advancedMode: boolean
}

/** Node types whose run makes ONE metered call under their own feature, reading `llmModel`. */
const METERED_LLM_NODE_FEATURES: Readonly<Record<string, string>> = {
  "llm-chat": "llm-chat",
  // Video Composer reserves through the scene-graph-ai route.
  "video-composer": "scene-graph-ai",
  "describe-to-picker": "describe-to-picker",
  "after-effects": "after-effects",
  "lottie-overlay": "lottie-overlay",
  "3d-title": "3d-title",
  "qa-check": "qa-check",
  "image-to-text": "image-to-text",
  "image-critic": "image-critic",
  // The 3D scene nodes author through the 3d-scene feature (payload-builder).
  "generate-3d-scene": "3d-scene",
  "edit-3d-scene": "3d-scene",
}

/** Choose Best's AI judge strategy — the only Choose Best strategy that makes a call. */
const CHOOSE_BEST_JUDGE_STRATEGY = "pick-best-llm"

/**
 * The metered LLM call a node's run makes, or null when it makes none (a
 * logic strategy, a deterministic 3D edit) or is not metered (Content Recipe
 * and Ideas stay on their tiers until their plugin meters; Workflow Copilot is
 * D4). PURE — it never reads the rollback switch: what bills metered is the
 * node's shape; WHETHER metered pricing is on is the caller's question.
 * Mirrors the run: the route / payload-builder's model resolution per type.
 */
function meteredNodeCall(node: { type: string; data?: Record<string, unknown> }): MeteredNodeCall | null {
  const data = node.data ?? {}
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
  const own = (feature: string, modelId = str(data.llmModel)): MeteredNodeCall => ({
    feature,
    modelId,
    reasoningEffort: str(data.reasoningEffort),
    advancedMode: data.advancedMode === true,
  })
  switch (node.type) {
    // Generate Script: the model the DAG step resolves — a legacy script
    // provider maps to its model (`resolveScriptModelId`).
    case "generate-script":
      return own("generate-script", resolveScriptModelId(str(data.provider) as ScriptProvider | undefined, str(data.llmModel)))
    // Motion Graphics: the engine decides the feature (lottie is the worker's
    // motion-graphics-lottie call, elements the motion-graphics route's).
    case "motion-graphics":
      return own(motionGraphicsFeature(str(data.engine)))
    // A deterministic Edit 3D Scene reaches no model (the free `3d-scene-ops` row).
    case "edit-3d-scene":
      return Array.isArray(data.operations) ? null : own("3d-scene")
    // Choose Best: only the AI judge calls a model, the one in its strategy
    // config — and with no effort or Advanced lever (CREDIT_COSTS["reduce"]).
    case "reduce": {
      if (data.strategyId !== CHOOSE_BEST_JUDGE_STRATEGY) return null
      const config = data.strategyConfig as { llmModel?: unknown } | undefined
      return { feature: "reduce:pick-best-llm", modelId: str(config?.llmModel), reasoningEffort: undefined, advancedMode: false }
    }
    default: {
      const feature = METERED_LLM_NODE_FEATURES[node.type]
      return feature ? own(feature) : null
    }
  }
}

/** The price key of a call: the model as stored, else its feature's default (`meteredLlmNodeId`'s rule). */
function meteredLlmPriceKeyOf(call: MeteredNodeCall): string | null {
  const modelId = call.modelId || LLM_FEATURE_DEFAULTS[llmDefaultsFeature(call.feature) as LlmFeature]
  return modelId ? llmPriceKey(call.feature, modelId, call.reasoningEffort, call.advancedMode) : null
}

/**
 * A scrape's per-item AI analysis, billed metered (B5, `reserveFixedPlusLlmCalls`
 * in the Meta Ads and Instagram routes): the scrape's own fixed id (no
 * analysis suffix), plus `items` calls under the analysis feature's price key.
 * Null for a scrape without analysis, and for every other node. PURE.
 */
function meteredScrapeAnalysis(node: { type: string; data?: Record<string, unknown> }): { fixedId: string; key: string; items: number } | null {
  // The one rule the server and the editor price a scrape's analysis by (`@nodaro/shared/social`).
  const parts = scrapeAnalysisPriceParts(node)
  return parts ? { fixedId: parts.fixedId, key: llmPriceKey(SCRAPE_ANALYSIS_FEATURE, parts.analysisModel), items: parts.items } : null
}

/** {@link meteredScrapeAnalysis} while metered pricing is on; null under the rollback. */
function meteredScrapeAnalysisOf(node: { type: string; data?: Record<string, unknown> }): ReturnType<typeof meteredScrapeAnalysis> {
  // The shape first: the switch is read only for a node that IS metered (as `meteredLlmIdOf`).
  const analysis = meteredScrapeAnalysis(node)
  return analysis && llmMeteredPricing() ? analysis : null
}

/**
 * THE predicate every estimate surface reads (Task 12): the metered LLM price
 * key a node's run is priced under — its call's key, or a scrape's analysis
 * key — or null when the node bills no metered call. Always null under the
 * rollback (`!llmMeteredPricing()`), when nothing is metered. A node with a
 * key is an ESTIMATE (`≈`): charged its actual usage after the run.
 */
export function meteredLlmKeyOfNode(node: { type: string; data?: Record<string, unknown> }): string | null {
  // The shape first: the switch is read only for a node that IS metered (as `meteredLlmIdOf`).
  const call = meteredNodeCall(node)
  const key = call ? meteredLlmPriceKeyOf(call) : (meteredScrapeAnalysis(node)?.key ?? null)
  return key && llmMeteredPricing() ? key : null
}

/**
 * The refusal a run of `nodes` would meet at a metered LLM call whose model has
 * no price on its lane (R51): the first such call — on the graph as the run
 * executes it (a use-case node's built chain; a wired Settings input may set a
 * model) and, given `runNodeIds`, among the nodes the run executes — else
 * null. The same predicate and price rule as every estimate
 * (`meteredLlmKeyOfNode`, the price table's estimate). A run entry point asks
 * it BEFORE it enqueues anything, so no fixed node runs and is charged ahead of
 * the call the run would then refuse mid-graph. Null under the rollback; the
 * switch is read only for a node that is metered.
 */
export function unpricedMeteredLlmOfRun(
  nodes: ReadonlyArray<EstimateNode>,
  edges?: ReadonlyArray<EstimateEdge>,
  runNodeIds?: ReadonlySet<string>,
): LlmUnpricedModelError | null {
  const uc = expandUseCaseNodes(nodes, edges ?? [], undefined)
  const graph = uc.expanded ? uc.nodes : nodes
  const wires = uc.expanded ? uc.edges : edges
  const runs = runNodeIds && uc.expanded ? withUseCaseMembers(runNodeIds, uc.members) : runNodeIds
  for (const node of graph) {
    if (runs && !(node.id && runs.has(node.id))) continue
    // A frozen node does not run: it hands on what it holds and makes no call.
    if ((node.data as { skipped?: unknown } | undefined)?.skipped === true) continue
    const key = meteredLlmKeyOfNode(withWiredSettings(node, graph, wires))
    const metered = key ? parseMeteredLlmId(key) : null
    if (!metered) continue
    try {
      meteredLlmEstimateBase(metered)
    } catch (err) {
      if (err instanceof LlmUnpricedModelError) return err
      throw err
    }
  }
  return null
}

/**
 * Does a run of `nodes` hold a metered LLM call's ESTIMATE — a node it
 * executes (given `runNodeIds`: among those; a use-case node's built chain
 * included, a wired Settings input read) that makes a metered call, so its
 * figure is charged the call's actual usage and shown `≈N`? The same
 * predicate every estimate reads (`meteredLlmKeyOfNode`) on the graph walk
 * `unpricedMeteredLlmOfRun` makes. Always false under the rollback.
 *
 * `pricedLines`: the run estimate's own lines (`estimateRunSetCredits`' tally),
 * when the caller priced the run. A part priced elsewhere is read through its
 * line's flag, never re-derived: a UGC video's creator check, and its clips'
 * reading when the plugin meters it, are the parts its quote flags
 * (`estimateUgcPart`, R58) — the same answer the figure was summed from.
 */
export function runHoldsMeteredLlmEstimate(
  nodes: ReadonlyArray<EstimateNode>,
  edges?: ReadonlyArray<EstimateEdge>,
  runNodeIds?: ReadonlySet<string>,
  pricedLines?: Iterable<NodeEstimate>,
): boolean {
  for (const line of pricedLines ?? []) if (line.estimate) return true
  const uc = expandUseCaseNodes(nodes, edges ?? [], undefined)
  const graph = uc.expanded ? uc.nodes : nodes
  const wires = uc.expanded ? uc.edges : edges
  const runs = runNodeIds && uc.expanded ? withUseCaseMembers(runNodeIds, uc.members) : runNodeIds
  return graph.some((node) => {
    if (runs && !(node.id && runs.has(node.id))) return false
    // A frozen node does not run: it makes no call.
    if ((node.data as { skipped?: unknown } | undefined)?.skipped === true) return false
    return meteredLlmKeyOfNode(withWiredSettings(node, graph, wires)) !== null || componentHoldsMeteredEstimate(node)
  })
}

/**
 * Does this node's run make a metered LLM call (its own, or a scrape's
 * analysis) — the shape {@link meteredLlmKeyOfNode} keys, whatever the rollback
 * switch says. For a tool that must find such nodes in either state (the
 * stored-listing backfill, which also restores tier figures under the rollback).
 */
export function nodeMakesMeteredLlmCall(node: { type: string; data?: Record<string, unknown> }): boolean {
  return meteredNodeCall(node) !== null || meteredScrapeAnalysis(node) !== null
}

/**
 * The price key an untouched node of `type` (no data: every model and lever at
 * its default) runs under, whether or not metered pricing is on — null for a
 * type with no metered call by default. For a surface that states the HOSTED
 * figure whatever this process's switch says (the generated skills); a request
 * surface asks {@link meteredLlmKeyOfNode}.
 */
export function meteredLlmDefaultKeyOfType(type: string): string | null {
  const call = meteredNodeCall({ type, data: {} })
  return call ? meteredLlmPriceKeyOf(call) : null
}

/**
 * Node types whose UNTOUCHED run makes no metered call but which offer one as
 * an option — Choose Best, whose AI judge strategy is a metered call while
 * every other strategy is free — with the data that picks it. What a price
 * surface states for such a type (`GET /v1/nodes`, the generated skills):
 * free up to the option's estimate. Never read by a run or an estimate of a
 * real node, which price the node as it is set (`meteredLlmKeyOfNode`).
 */
const METERED_LLM_OPTION_DATA: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  reduce: { strategyId: CHOOSE_BEST_JUDGE_STRATEGY },
}

/**
 * The price key of the metered call a node of `type` OFFERS (its option at
 * every default — Choose Best's judge on its default model), whatever the
 * rollback switch says; null for a type with no such option. Its feature is
 * the key's (`parseMeteredLlmId`).
 */
export function meteredLlmOptionKeyOfType(type: string): string | null {
  const data = METERED_LLM_OPTION_DATA[type]
  const call = data ? meteredNodeCall({ type, data: { ...data } }) : null
  return call ? meteredLlmPriceKeyOf(call) : null
}

/**
 * A metered price key's estimate charged at `settings`, WHATEVER the rollback
 * switch says (a parsed key, its typical call on the lane it names, marked up
 * once at its charge id — the figure `chargedPriceTableFrom` lists for it
 * while metered pricing is on). Undefined for any other id and for a model
 * with no price on its lane. For text that states the hosted deployment's
 * price (`statedPrices`); a request surface reads the price table, which
 * follows the switch.
 */
export function meteredLlmEstimateIgnoringSwitch(identifier: string, settings: Parameters<typeof applyServiceMarkup>[1]): number | undefined {
  const parsed = parseMeteredLlmId(identifier)
  const base = parsed ? meteredLlmListedBase(parsed) : undefined
  return parsed && base !== undefined ? applyServiceMarkup(quoteBaseCredits(base, 1), settings, llmChargeId(parsed.feature, parsed.modelId)) : undefined
}

export const CREDIT_COSTS: Record<string, (data: Record<string, unknown>) => string> = composeRecord<(data: Record<string, unknown>) => string>("CREDIT_COSTS", {
  // Choose Best (reduce): composite key = `reduce:<strategyId>`; the AI judge
  // additionally tiers by its model (strategyConfig.llmModel). Default to
  // `concat` (the cheapest pure-logic strategy) when strategyId is absent.
  // Mirrors reduceCreditIdentifier in routes/reduce.ts so the workflow
  // estimator and the route bill the same id.
  "reduce": (data) => {
    const d = data as { strategyId?: string; strategyConfig?: { llmModel?: unknown } }
    const strategyId = d.strategyId ?? "concat"
    if (strategyId !== "pick-best-llm") return `reduce:${strategyId}`
    const model = typeof d.strategyConfig?.llmModel === "string" ? d.strategyConfig.llmModel : undefined
    return meteredLlmNodeId("reduce:pick-best-llm", model, undefined, false, () => buildLlmCreditIdentifier("reduce:pick-best-llm", model))
  },

  // AI Avatar (HeyGen): the id the creditGuard holds (`aiAvatarCreditIdOf`):
  // an estimate measures no audio, and never reads a length the node's data carries.
  "ai-avatar": (data) => aiAvatarCreditIdOf(data),

  // Cinematic Avatar (HeyGen): delegates to resolveCinematicCreditId — exact
  // (resolution, duration) id, same logic the creditGuard preHandler uses.
  "cinematic-avatar": (data) => resolveCinematicCreditId(data),

  // Beeble SwitchX relight: the `beeble-switchx:<tier>f:<res>p` composite; an
  // estimate probes no frames, so the top tier at the node's frame size, as a
  // workflow run holds it (`switchXQuoteCreditId`), never a count the node's
  // data carries.
  "switchx": (data) => switchXQuoteCreditId(data),

  // Render Video: a 3D scene render is priced by FRAME SIZE, so the id depends
  // on the plan the node carries. Same `renderVideoCreditId` the route guard
  // and the orchestrator's payload builder call, so an estimate and the charge
  // can only ever name the same row. A node whose plan arrives from an
  // upstream composer has none in `data` and resolves to the flat id — the
  // honest answer for an estimate, and never the charge (the route re-resolves
  // from the request body it is actually about to run).
  "render-video": (data) => renderVideoCreditId(data),

  // Audio Sync: `audio-sync:<n>src` from a request-shaped record's `sources`
  // array (the route body / the job's input_data) — the same builder the route
  // guard, its reservation and the payload builder use. No array → the
  // 6-source ceiling (never under-quote).
  "audio-sync": (data) => audioSyncCreditId(Array.isArray(data.sources) ? data.sources.length : Number.NaN),

  // Camera Switch: flat — one id whatever the request carries.
  "camera-switch": () => CAMERA_SWITCH_CREDIT_ID,

  // Replace Audio (the Nodaro Cloud plugin): flat per mode and music source. The
  // plugin registers the floors (staticCreditCosts) and prices the run it
  // measures: a keep-speech run on a video with no sound is charged as replace-all.
  "replace-audio": (data) => replaceAudioNodeCreditId(data),

  // Speaker Frames: one id whatever the request carries; the blocks are the
  // reserve's quantity (lib/speaker-frames-plan.ts), never the id.
  "speaker-frames": () => SPEAKER_FRAMES_CREDIT_ID,

  // Speaker View: the row of a request-shaped record's quality and price tier
  // (the route body / the job's input_data: `edl`, `transcript` and the wire
  // settings) — the same rule the plugin's route and the payload builder price
  // with. No readable edit → the dearer tier (never under-quote).
  "speaker-view": (data) =>
    speakerViewCreditId(data.quality, speakerViewPriceTier({ edl: data.edl, transcript: data.transcript, settings: data as SpeakerViewWireSettings })),

  // Video Depth: `<provider>:<n>s` from a request-shaped record (the job's
  // input_data, stamped by the input gate with `provider` + `duration_seconds`)
  // — the same videoDepthCreditId the route guard, the orchestrator stamp and
  // the estimator use (a row per whole second). No duration → the provider's
  // highest reachable row (fal :300s, Replicate :80s — it refuses clips over
  // 80 s; never under-quote).
  "video-depth": (data) => videoDepthCreditId(resolveVideoDepthProvider(data.provider), Number(data.duration_seconds)),
// A unit with a creditId resolver (price.ee.ts); a flat-priced unit has none and reserves the row of its type.
}, Object.fromEntries(Object.entries(UNIT_PRICES).flatMap(([type, p]) => {
  const creditId = p.creditId
  return creditId ? [[type, (data: Record<string, unknown>) => creditId(data)]] : []
})))

// ============================================================
// Helper Functions
// ============================================================

/**
 * Check if credit system is disabled (community or business edition)
 */
function creditsDisabled(): boolean {
  return !hasCredits()
}

/**
 * Check if daily_spent_credits needs resetting (new UTC day).
 * Returns the effective daily spent value (0 if reset needed).
 * Uses atomic RPC with FOR UPDATE lock to prevent race conditions at midnight.
 */
async function getEffectiveDailySpent(
  userId: string,
  currentDailySpent: number,
  lastReset: string | null
): Promise<number> {
  const todayUTC = new Date().toISOString().slice(0, 10)
  const lastResetDay = lastReset ? lastReset.slice(0, 10) : null

  if (lastResetDay !== todayUTC) {
    // Atomic reset via RPC (FOR UPDATE lock prevents race at midnight)
    const { data, error } = await supabase.rpc("reset_daily_spent_if_needed", {
      p_user_id: userId,
    })
    if (!error && data !== null && data !== undefined) {
      return data as number
    }
    // Fallback: non-atomic reset if RPC not available
    await supabase
      .from("profiles")
      .update({
        daily_spent_credits: 0,
        last_daily_reset: new Date().toISOString().slice(0, 10),
      })
      .eq("id", userId)
    return 0
  }

  return currentDailySpent
}

// ============================================================
// TTL Cache — reusable map with time-based expiration
// ============================================================

class TtlCache<T> {
  private readonly entries = new Map<string, T>()
  private expiresAt = 0

  constructor(private readonly ttlMs: number) {}

  get(key: string): T | undefined {
    if (Date.now() >= this.expiresAt) {
      this.entries.clear()
      return undefined
    }
    return this.entries.get(key)
  }

  set(key: string, value: T): void {
    if (Date.now() >= this.expiresAt) {
      this.entries.clear()
      this.expiresAt = Date.now() + this.ttlMs
    }
    this.entries.set(key, value)
  }

  invalidate(): void {
    this.entries.clear()
    this.expiresAt = 0
  }
}

// ── Model pricing cache (60s TTL) ──

export interface ModelPricing {
  creditCost: number
  isEnabled: boolean
  tierRestriction: string | null
}

/**
 * The metered LLM id `identifier` names, or null — always null under the
 * rollback (`!llmMeteredPricing()`), so every metered id is then unresolved
 * (`PriceNotConfiguredError`, absent from the price table).
 */
function meteredLlmIdOf(identifier: string): ReturnType<typeof parseMeteredLlmId> {
  // Parsed first: the switch is read only for an id that IS metered, so every
  // other lookup is untouched by it.
  const parsed = parseMeteredLlmId(identifier)
  return parsed && llmMeteredPricing() ? parsed : null
}

/**
 * A metered price id with the calls it prices: a metered key (one call), or a
 * scrape's whole analysis — `<meta-ads-analysis:<model>>:<N>u`
 * (`scrapeAnalysisQuoteId`, `@nodaro/shared/social`), N calls, the one metered
 * charge held per item (`reserveFixedPlusLlmCalls`). Priced as that run is
 * held: the key's estimate × N rounded up ONCE, marked up ONCE at the call's
 * charge id, so a client's quote equals the server's estimate exactly. N is a
 * whole count of calls. Null for every other id, and under the rollback.
 */
function meteredLlmCallsOf(identifier: string): { metered: NonNullable<ReturnType<typeof parseMeteredLlmId>>; calls: number } | null {
  const metered = meteredLlmIdOf(identifier)
  if (metered) return { metered, calls: 1 }
  const quote = parseUnitQuoteCreditId(identifier)
  if (!quote || !Number.isInteger(quote.units) || quote.units > UNIT_QUOTE_MAX_UNITS) return null
  const rate = meteredLlmIdOf(quote.rateId)
  return rate && rate.feature === SCRAPE_ANALYSIS_FEATURE ? { metered: rate, calls: quote.units } : null
}

const modelPricingCache = new TtlCache<ModelPricing>(60_000)

/**
 * The price a credit check or a reservation uses: `creditOverride` when given
 * (with the identifier's own switches), else its charged row.
 *
 * A metered LLM id resolves ONLY here, and only with a positive override (its
 * hold): the switches are its feature's bare row's (an admin disabling the
 * feature or restricting its tier still wins), the price the hold. With no
 * override, or one ≤ 0, it is refused (`PriceNotConfiguredError`, A1) — never a
 * free reservation.
 */
async function pricingWithOverride(modelIdentifier: string, creditOverride: number | undefined): Promise<ModelPricing> {
  const metered = meteredLlmIdOf(modelIdentifier)
  if (metered) {
    if (creditOverride === undefined || !Number.isFinite(creditOverride) || creditOverride <= 0) {
      throw new PriceNotConfiguredError(modelIdentifier)
    }
    const bare = await getModelCreditBaseCost(metered.feature)
    return { isEnabled: bare.isEnabled, tierRestriction: bare.tierRestriction, creditCost: creditOverride }
  }
  const dbPricing = await getModelCreditCostFromDB(modelIdentifier)
  return creditOverride !== undefined ? { ...dbPricing, creditCost: creditOverride } : dbPricing
}

/**
 * The price list's version the price caches were filled at
 * (model-pricing-version.ts); undefined until it was first read.
 */
let pricingCachesVersion: number | undefined
/** Moves on every drop of the price caches: a row read it overtook is used once, never cached. */
let pricingCachesGeneration = 0

function dropPricingCaches(): void {
  pricingCachesGeneration += 1
  modelPricingCache.invalidate()
  pricingRowReads.clear()
  pricingRowsCache.invalidate()
  pricingRowsInflight = null
}

/**
 * Drops the price caches when the price list moved since they were filled
 * (any process wrote `model_pricing`: migration 901's version). A version that
 * cannot be read leaves them on their 60 s TTL, as before the version existed;
 * caches filled while it could not be read are read again once it can.
 */
async function followModelPricingVersion(): Promise<void> {
  const current = await modelPricingVersion()
  if (current === null || current === pricingCachesVersion) return
  pricingCachesVersion = current
  dropPricingCaches()
}

/**
 * Invalidate the model pricing cache (e.g. after admin updates model_pricing
 * table). Other processes follow within about a second, through the price
 * list's version.
 */
export function invalidateModelPricingCache(): void {
  dropPricingCaches()
  forgetModelPricingVersion()
}

/**
 * Returns the PRE-MARKUP base cost for a model (cached 60s).
 *
 * Use this when the caller will apply markup separately (e.g. routes
 * composing dbCost + addon via the creditGuard computeCredits hook).
 * For most callers, prefer getModelCreditCostFromDB which returns
 * post-markup values matching what the user is charged.
 *
 * **Throws `PriceNotConfiguredError`** if the identifier has no row in the
 * `model_pricing` table AND no entry in `STATIC_CREDIT_COSTS`. Per the
 * 2026-05 hard-fail policy, pricing misconfig must fail loudly — we no
 * longer silently default to 1 credit (which leaked revenue on missing
 * entries like `seedance-2:8s:1080p-ref`).
 */
export async function getModelCreditBaseCost(modelIdentifier: string): Promise<ModelPricing> {
  // A retired video model's id is priced as the id of the model it runs as.
  const pricedAs = pricedAsId(modelIdentifier)
  if (pricedAs !== modelIdentifier) return getModelCreditBaseCost(pricedAs)

  // A metered LLM id (A1) has NO price of its own — its hold is the
  // reservation's override and its usage the charge — so every price lookup
  // FAILS CLOSED on it: a caller that would read a price here (a settle at a
  // charged price, a quote, `GET /v1/credits/model-cost`) must never see 0.
  // Only a reservation or credit check carrying a positive hold resolves one
  // (`pricingWithOverride`). Asked before the cache, so the rollback switch is
  // read every time (under the rollback the id is simply unknown, as before).
  if (meteredLlmIdOf(modelIdentifier)) throw new PriceNotConfiguredError(modelIdentifier)

  await followModelPricingVersion()
  const cached = modelPricingCache.get(modelIdentifier)
  if (cached) return cached
  // A price built from rows read now is cached only while no drop overtook it.
  const generation = pricingCachesGeneration
  const keep = (priced: ModelPricing): ModelPricing => {
    if (generation === pricingCachesGeneration) modelPricingCache.set(modelIdentifier, priced)
    return priced
  }

  // Edit Plan `:<N>m` ids are priced from their mode/tier's flat and rate rows
  // (decided 2026-10-07), never a row of their own. The rate row carries the
  // switch an admin flips (enabled, tier restriction).
  const minutes = parseEditPlanMinutesCreditId(modelIdentifier)
  if (minutes) {
    const rate = await getModelCreditBaseCost(editPlanRateCreditId(minutes.mode, minutes.tier))
    const flat = await getModelCreditBaseCost(editPlanFlatCreditId(minutes.mode, minutes.tier))
    return keep({ ...rate, creditCost: editPlanMinutesBaseCredits(flat.creditCost, rate.creditCost, minutes.minutes) })
  }

  // Pitch & Tempo `:<N>m` ids are priced from the `pitch-tempo` rate row × N
  // (decided 2026-10-12); the rate row carries the admin switch.
  const pitchTempo = parsePitchTempoCreditId(modelIdentifier)
  if (pitchTempo) {
    const rate = await getModelCreditBaseCost(PITCH_TEMPO_PRICING.RATE_CREDIT_ID)
    return keep({ ...rate, creditCost: pitchTempoBaseCredits(rate.creditCost, pitchTempo.minutes) })
  }

  // Nemotron 3.5 Transcribe `:<N>m` ids are priced from the four-minute rate
  // row × N ÷ 4, rounded up once (decided 2026-11-12); the rate row carries the
  // admin switch.
  const nemotron = parseNemotronTranscribeCreditId(modelIdentifier)
  if (nemotron) {
    const rate = await getModelCreditBaseCost(NEMOTRON_TRANSCRIBE_PRICING.RATE_CREDIT_ID)
    return keep({ ...rate, creditCost: nemotronTranscribeBaseCredits(rate.creditCost, nemotron.minutes) })
  }

  // Add Captions on Nemotron 3.5 Transcribe (`add-captions:kinetic:nemotron:<N>m`,
  // decided 2026-11-13): the kinetic row plus Nemotron's per-minute base, one
  // charge. Off when either row is off (an admin who disables Nemotron, or the
  // Remotion render, disables this); Nemotron's tier restriction first.
  const captionsNemotron = parseAddCaptionsNemotronCreditId(modelIdentifier)
  if (captionsNemotron) {
    const kinetic = await getModelCreditBaseCost(ADD_CAPTIONS_KINETIC_CREDIT_ID)
    const rate = await getModelCreditBaseCost(NEMOTRON_TRANSCRIBE_PRICING.RATE_CREDIT_ID)
    return keep({
      creditCost: addCaptionsNemotronBaseCredits(kinetic.creditCost, rate.creditCost, captionsNemotron.minutes),
      isEnabled: kinetic.isEnabled && rate.isEnabled,
      tierRestriction: rate.tierRestriction ?? kinetic.tierRestriction,
    })
  }

  // A whole-request quote — a speech request of N units
  // (`<model>:per-100-chars:<N>u`), N units of a per-unit rate (`<rateId>:<N>u`)
  // or a whole Voice Changer Pro convert (`voice-changer-pro:<slots>`) — is
  // priced from its rows by the request's own rule (./whole-request-quotes.ts):
  // the base its guard reserves. It carries the switches of the row its guard
  // checks. Not cached under its own id (the ids are unbounded); the rows are.
  const quote = wholeRequestQuoteOf(modelIdentifier)
  if (quote) {
    const rows = new Map<string, ModelPricing>()
    await Promise.all(quote.rows.map(async (id) => rows.set(id, await getModelCreditBaseCost(id))))
    const creditCost = quote.base((id) => rows.get(id)?.creditCost)
    const gate = rows.get(quote.gateRow)
    if (creditCost === undefined || !gate) throw new PriceNotConfiguredError(modelIdentifier)
    return { ...gate, creditCost }
  }

  // Concurrent misses for one id share one row read: a cold quote asks many prices at once.
  const pending = pricingRowReads.get(modelIdentifier)
  if (pending) return pending
  const read = readPricingRow(modelIdentifier).then(keep).finally(() => {
    if (pricingRowReads.get(modelIdentifier) === read) pricingRowReads.delete(modelIdentifier)
  })
  pricingRowReads.set(modelIdentifier, read)
  return read
}

/** The row reads under way, by id (`getModelCreditBaseCost`). */
const pricingRowReads = new Map<string, Promise<ModelPricing>>()

// Dev can run the new binary before the seed migration. Mirror only that
// migration's conditional updates so a 30s quote cannot outrank a 60s one.
// A locked or custom row always wins.
const previousSmartSeeds = new Map([
  ["video-analysis:smart:60s", 416], ["video-analysis:smart:180s", 508],
  ["video-analysis:smart:360s", 1280], ["video-analysis:smart:600s", 2097],
  ["video-analysis:smart", 2097], ["video-analysis", 2097],
])
function seededCost(id: string, cost: number, locked?: boolean | null): number {
  return locked === false && previousSmartSeeds.get(id) === cost ? STATIC_CREDIT_COSTS[id] ?? cost : cost
}

/** One id's `model_pricing` row, else its `STATIC_CREDIT_COSTS` entry; neither is `PriceNotConfiguredError`. The caller caches it. */
async function readPricingRow(modelIdentifier: string): Promise<ModelPricing> {
  const { data, error } = await supabase
    .from("model_pricing")
    .select("credit_cost, is_enabled, tier_restriction, admin_locked")
    .eq("model_identifier", modelIdentifier)
    .single()

  let base: ModelPricing
  if (error || !data) {
    const staticCost = STATIC_CREDIT_COSTS[modelIdentifier]
    if (staticCost === undefined) {
      console.error(
        `[credits] PriceNotConfiguredError: unknown model identifier "${modelIdentifier}" — ` +
          `no row in model_pricing AND no STATIC_CREDIT_COSTS entry. ` +
          `This is a misconfiguration — see CLAUDE.md "Provider Enum Sync" steps 7 + 9.`,
      )
      throw new PriceNotConfiguredError(modelIdentifier)
    }
    base = { creditCost: staticCost, isEnabled: true, tierRestriction: null }
  } else {
    base = { creditCost: seededCost(modelIdentifier, data.credit_cost, data.admin_locked), isEnabled: data.is_enabled, tierRestriction: data.tier_restriction }
  }
  return base
}

/**
 * Get credit cost for a model from database, falling back to static costs.
 * Base costs are cached for 60s. The markup from admin settings is applied on
 * top via `applyServiceMarkup` (integer-domain ceil, see service-margin.ts),
 * where markup is the identifier's per-service margin when one is configured
 * (`service_margin_percent`, longest prefix wins) and the global
 * `cost_markup_percent` otherwise — see ee/billing/service-margin.ts.
 * Both DB values and STATIC_CREDIT_COSTS represent base costs at 0% markup.
 */
export async function getModelCreditCostFromDB(identifier: string): Promise<ModelPricing> {
  // Priced, and marked up, as the id it runs as (a retired video model's).
  const modelIdentifier = pricedAsId(identifier)
  const base = await getModelCreditBaseCost(modelIdentifier)
  // Apply markup from admin settings (cached 60s separately)
  const settings = await getAppSettings()
  const span = smartAnalysisSpan(modelIdentifier)
  if (span) {
    const amounts = new Map(await Promise.all(span.rows.map(async key =>
      [key, (await getModelCreditCostFromDB(key)).creditCost] as const)))
    const creditCost = span.base(key => amounts.get(key))
    if (creditCost === undefined) throw new PriceNotConfiguredError(modelIdentifier)
    return { ...base, creditCost }
  }
  const creditCost = applyServiceMarkup(base.creditCost, settings, priceMarginKey(modelIdentifier))
  return creditCost === base.creditCost ? base : { ...base, creditCost }
}

// ── Charged price table (60s TTL) ──

/**
 * Every price at once, for the surfaces that list many: `GET /v1/models`, MCP
 * `list_models`, `GET /v1/nodes` and the workflow estimates.
 *
 * The batch twin of `getModelCreditCostFromDB`, and it has to stay that: a
 * listed price that differs from the Run button is the bug this exists to fix
 * (listed 150, charged 165). Same rule, so a price reads the same on every
 * surface: a `model_pricing` row wins, `STATIC_CREDIT_COSTS` is the fallback,
 * and `applyServiceMarkup` marks the base up ONCE for its identifier.
 */
export interface ChargedPriceTable {
  /** The base credits for `identifier`: its `model_pricing` row, else its
   *  `STATIC_CREDIT_COSTS` entry, else undefined (priced nowhere). */
  base(identifier: string): number | undefined
  /** `baseCredits` marked up once for `identifier`, exactly as a reservation
   *  is: `creditGuard` marks a computed total (Image Overlay's per-platform
   *  price, a per-second rate × seconds) up once at the route's identifier. */
  charge(identifier: string, baseCredits: number): number
  /** Whether an Edit Plan run is charged per started minute here (the loaded
   *  plugin's `supports().editPlanPerMinute`, decided 2026-10-07): an estimate
   *  then quotes `edit-plan:<mode>:<tier>:<N>m` for the source's N started
   *  minutes, else the step its length rounds up to. Absent = steps. */
  readonly editPlanPerMinute?: boolean
  /** Uploaded-clip lengths a workflow estimate probed, by URL (NaN = unreadable;
   *  `upload-clip-lengths.ts`): a Seedance reference-video run prices its clips
   *  from these and Video Depth its source clip, and a clip not here at the
   *  node's worst case. */
  readonly uploadClipSec?: ReadonlyMap<string, number>
  /** The picture inputs filled before the run starts, by an app's user, a template's cloner or the workflow a
   *  component runs in: a video that starts from one is priced from a picture, though the saved graph holds none.
   *  A List, a prompt or a port of a component (`ComponentHandle.id`) among them is filled in (`runsGiven`). */
  readonly givenPictureIds?: ReadonlySet<string>
  /** The Lists whose rows an app's user or a component's caller writes: each row counts as an item, though it is blank now.
   *  An app's are among `givenPictureIds` too: its user writes them, where a component's caller leaves its creator's. */
  readonly writtenListIds?: ReadonlySet<string>
  /** The "up to" of a listing: the Lists whose user may leave them with one item. A node of several models then runs on
   *  each of them (`providersOfRun`), which may cost more than its other runs do on its own. */
  readonly shortenedListIds?: ReadonlySet<string>
  /** And how often each node runs at least, where one pricing stands for runs that make more of some nodes than its own graph does. */
  readonly runsAtLeast?: ReadonlyMap<string, number>
  /**
   * The "up to" of a listing whose user can leave pictures out (`listingPricer`): each video is priced at the dearest
   * of the run given them all and the runs without its own wires in one of these `sets`, as often as all its wires run
   * it; and each in `byRow` with as many rows as two of its lists share from reference images alone, or from text.
   * `lists`: the wires of the user's Lists, when the pricing stands for the runs without some of them too, which then
   * hold back no further item of another List (`furtherItemsIn`).
   */
  readonly leftOutPictures?: { readonly sets: ReadonlyArray<ReadonlySet<EstimateEdge>>; readonly byRow: StartsByRow; readonly lists?: ReadonlySet<EstimateEdge> }
  /** Seedance drafts that already exist, which a run-set estimate's run
   *  finalizes (decided 2026-11-12; `withExistingSeedanceDrafts`): each one's
   *  exact finalize price by its provider task id, and the task a node that
   *  does not run hands on from an earlier run's state. */
  /** True for an id whose model the admin routed but whose price the route does not list: refused
   *  (`RouteCannotTakeRequestError`, reason from `routeRefusal`) wherever it is estimated, never a node-type row or 0. */
  refuses?(identifier: string): boolean
  /** Why `refuses` is true for an id (lib/video-route-refusal.ts): the route cannot take the model here (`unavailable`), else `other`. */
  routeRefusal?(identifier: string): "unavailable" | "other" | undefined
  /** True for an id whose model the admin routed (its listed price is the route's, as it is: a `-ref` row is a whole-run price, never a per-second rate). */
  routes?(identifier: string): boolean
  /** A routed node's price for this request (`estimateRoutedNode`), where this process can quote it. */
  routedNode?(args: RoutedNodeEstimateArgs): { kind: "route"; credits: number; alsoDefault?: true } | { kind: "default" } | { kind: "listed" } | null
  /** What a Generate Video Pro or Edit Video Pro run holds where the admin routed its model for the service; undefined where it holds its default price. */
  routedProRun?(run: PricedProRun): number | undefined
  /** The videos the graph's Edit Video Pro nodes cut into, read off their files (`withEditedVideos`), by node id: a node not here is priced at the most its edit can hold. */
  readonly editedVideos?: EditedVideos
  /** The same table with no routing (the default prices), for a node admission keeps on the default route. */
  readonly unrouted?: ChargedPriceTable
  /**
   * The choices each model is not offered right now (lib/route-choices.ts): a node whose run
   * makes one is refused wherever it is estimated (`route_cannot_take_request`,
   * `choice_not_offered`), as its run's admission refuses it. Absent: nothing hidden.
   */
  readonly routeChoices?: RouteChoicesNow
  /** A listing's table (`listingPricer`): what it prices is run later, with what an app's users give it. */
  readonly listing?: true
  /**
   * A listing's table (`listingPricer`) carries the hidden choices here instead of in
   * `routeChoices`: a node whose run makes one is priced with the route set aside (the
   * default price, or the route's listed price for its id when higher), never refused.
   */
  readonly listedHiddenChoices?: RouteChoicesNow
  readonly seedanceDrafts?: {
    readonly stateTaskIdOf?: (nodeId: string) => string | undefined
    /** By `existingDraftPriceKey` (the task id, and the finish's size). */
    readonly credits: ReadonlyMap<string, number>
  }
}

/**
 * The exact price of finalizing the Seedance draft with this provider task id
 * at a size (1080p unless named, decided 2026-12-19), as the finalize's own
 * gate prices it for the run's user — undefined when the gate refuses it or it
 * cannot be priced (`existingDraftFinalizePricer`).
 */
export type ExistingDraftFinalizePricer = (taskId: string, resolution?: SeedanceDraftFinalizeSize) => Promise<number | undefined>

/** The key an existing draft's finalize price is kept under: its task id, at 4K prefixed with the size. */
export function existingDraftPriceKey(taskId: string, resolution: SeedanceDraftFinalizeSize): string {
  return resolution === "4k" ? `4k:${taskId}` : taskId
}

/** What a run-set estimate is told about the Seedance drafts its run finalizes without making them. */
export interface ExistingSeedanceDrafts {
  /** The user's own drafts, priced exactly (`existingDraftFinalizePricer(userId)`). */
  readonly priceOf: ExistingDraftFinalizePricer
  /** The task a node that does not run again hands on from an earlier run's state (an app's Retry). */
  readonly stateTaskIdOf?: (nodeId: string) => string | undefined
}

/**
 * The price a user pays for `units` of `identifier` (1 by default), or
 * undefined when it is priced nowhere. Units multiply the base BEFORE the
 * markup, as a route that computes its price reserves it (a per-second rate ×
 * seconds, rounded up to a whole credit, marked up once). Units may be
 * fractional — a retake window is set to the frame.
 */
export function chargedCredits(prices: ChargedPriceTable, identifier: string, units = 1): number | undefined {
  const prompt = writerQuote(identifier)
  if (prompt !== undefined) return prompt
  const base = prices.base(identifier)
  return base === undefined ? undefined : prices.charge(identifier, quoteBaseCredits(base, units))
}

/**
 * `model_pricing` read whole. A page is the next rows after the last one read,
 * never a fixed offset: PostgREST caps a response at the project's `max_rows`
 * (1000 by default, lower if configured) WITHOUT an error, so fixed-size pages
 * would silently skip everything past the cap on each page.
 */
async function readModelPricingRows(): Promise<ReadonlyMap<string, number> | null> {
  const rows = new Map<string, number>()
  for (let from = 0; ; ) {
    const { data, error } = await supabase
      .from("model_pricing")
      .select("model_identifier, credit_cost, admin_locked")
      .order("model_identifier", { ascending: true })
      .range(from, from + 999)
    if (error) {
      console.error("[credits] Failed to read model_pricing for the price table:", error.message)
      return null
    }
    const page = (data ?? []) as Array<{ model_identifier: string; credit_cost: unknown; admin_locked?: boolean }>
    for (const row of page) {
      if (typeof row.credit_cost === "number") rows.set(row.model_identifier, seededCost(row.model_identifier, row.credit_cost, row.admin_locked))
    }
    if (page.length === 0) return rows
    from += page.length
  }
}

const pricingRowsCache = new TtlCache<ReadonlyMap<string, number>>(60_000)
let pricingRowsInflight: Promise<ReadonlyMap<string, number> | null> | null = null

async function modelPricingRows(): Promise<ReadonlyMap<string, number>> {
  await followModelPricingVersion()
  const cached = pricingRowsCache.get("all")
  if (cached) return cached
  const generation = pricingCachesGeneration
  if (!pricingRowsInflight) {
    const started = readModelPricingRows().finally(() => {
      if (pricingRowsInflight === started) pricingRowsInflight = null
    })
    pricingRowsInflight = started
  }
  const rows = await pricingRowsInflight
  // A failed read prices from STATIC_CREDIT_COSTS alone, as a failed single
  // lookup does, but is not cached: the next request reads the table again.
  if (!rows) return new Map()
  // Rows a drop overtook are used once, never cached.
  if (generation === pricingCachesGeneration) pricingRowsCache.set("all", rows)
  return rows
}


export async function getChargedPriceTable(): Promise<ChargedPriceTable> {
  const [rows, settings, editPlanPerMinute, choices] = await Promise.all([modelPricingRows(), getAppSettings(), editPlanPerMinuteActive(), routeChoicesNow()])
  const listing = routedListingOf(settings, choices)
  // A node's own request is priced as its admission would hold it, where this
  // process can quote (it loaded the route); elsewhere the listing stands.
  const estimators = listing ? registeredRoutedNodeEstimators() : undefined
  // This environment's switches (a HappyWan edit the route takes only where it is switched on),
  // read once here and handed to each node's sync estimate, as admission reads them for its run.
  const switches = estimators ? await routeTaskTypeSwitchesForEveryModel() : undefined
  // An extend run named by its seconds is answered with the route's own quote of it where this
  // process can ask the route (decided 2026-12-25); elsewhere the listed row prices its units.
  // (One log for every id this table answers: a route that throws writes one line, not one per id.)
  const lookupLog = { logged: new Set<string>() }
  const routed: RoutedListing | undefined = listing && estimators && pluginServicesLoaded()
    ? { ...listing, extendRun: (run) => estimators.routedExtendRunBase({ run, settings, view: listing.view, fallsBackToDefault: choices.fallsBackToDefault, switches, choices, log: lookupLog }) }
    : listing
  // The choices a model is not offered right now ride on the table, so every estimate refuses a node that makes one.
  const table = { ...chargedPriceTableFrom(rows, settings, editPlanPerMinute, routed), routeChoices: choices }
  if (!routed) return table
  // Not registered (a process that never loaded the admission module): the listing stands, the safe figure.
  if (!estimators) return { ...table, unrouted: chargedPriceTableFrom(rows, settings, editPlanPerMinute) }
  const { estimateRoutedNode, listedRoutedNode } = estimators
  const view = routed.view
  return {
    ...table,
    unrouted: chargedPriceTableFrom(rows, settings, editPlanPerMinute),
    // Where this process cannot quote (the standalone orchestrator loads no route), the
    // admin's choice for the node's own service still decides: the default price where
    // admission keeps it on the default route, the published listing (the safe figure)
    // where it routes — never the default per-second rate of a routed model.
    routedNode: pluginServicesLoaded()
      ? (args: Parameters<NonNullable<ChargedPriceTable["routedNode"]>>[0]) => estimateRoutedNode({ ...args, settings, view, fallsBackToDefault: choices.fallsBackToDefault, switches })
      : (args: Parameters<NonNullable<ChargedPriceTable["routedNode"]>>[0]) => listedRoutedNode({ ...args, settings, switches }),
    routedProRun: (run) => estimators.routedProRunCredits({
      run, settings, fallsBackToDefault: choices.fallsBackToDefault,
      ...(pluginServicesLoaded() ? {} : { listedCredits: (id: string) => listedChargeOrThrow(table, id) }),
    }),
  }
}

/** An id's listed price; an id priced nowhere, or that the route does not take, is refused. */
function listedChargeOrThrow(prices: ChargedPriceTable, identifier: string): number {
  const credits = meteredChargedOrThrow(prices, identifier)
  if (credits === undefined) throw new PriceNotConfiguredError(identifier)
  return credits
}

/**
 * What the price table needs to list a routed model's prices
 * (video-route-pricing.ts): undefined — no routed listing at all — unless the
 * admin routed some model (the shipped state lists every price as before).
 */
/**
 * How the routed listing reads a whole-run id: the price lookups' own readers,
 * handed to it on every call (video-route-listing.ts `WholeRunReader`), so one
 * reading decides the default price and the route's.
 */
const WHOLE_RUN_READER: WholeRunReader = { rate: parseRateQuoteCreditId, extendRun: pricedExtendRunQuote, base: quoteBaseCredits }

/** A whole run of a rate a route can price, as a listing id names it (video-route-listing.ts `routedWholeRunOf`, with the price lookups' readers). */
export function routedWholeRunOf(priceId: string): ReturnType<typeof routedWholeRunRead> {
  return routedWholeRunRead(WHOLE_RUN_READER, priceId)
}

/** Whether a listing id is one a route can price: a routed price id, or a whole run of one. */
export function isRoutedListingId(priceId: string): boolean {
  return isRoutedListingIdRead(WHOLE_RUN_READER, priceId)
}

function routedListingOf(settings: Awaited<ReturnType<typeof getAppSettings>>, choices?: RouteChoicesNow): RoutedListing | undefined {
  // Only a build that also admits, runs and settles a routed job lists its price.
  if (!HOST_ROUTES_PER_MODEL || !anyModelRouted(settings.video_route_policy)) return undefined
  // One source per environment: this process's route, or the copy the API published (lib/alternate-route-prices.ts).
  const { view, pricesUsd } = routeListingSource(settings.video_route_listing, modelOfPriceId)
  return {
    policy: settings.video_route_policy, view, pricesUsd, factors: settings.video_route_price_factors,
    // An id the route lists no price for, on a model it does not take exclusively, lists the default price (lib/route-choices.ts).
    ...(choices ? { fallsBackToDefault: choices.fallsBackToDefault } : {}),
  }
}

/**
 * The price table over given `model_pricing` rows and pricing settings — what
 * `getChargedPriceTable` builds from the database. Pure, so a check that holds
 * a figure to the charged price (the public docs' prices,
 * `__tests__/docs-charged-prices.test.ts`) prices it with this same rule
 * rather than a copy of it.
 */
export function chargedPriceTableFrom(
  rows: ReadonlyMap<string, number>,
  settings: Parameters<typeof applyServiceMarkup>[1],
  editPlanPerMinute?: boolean,
  /** A routed model's listed prices (video-route-pricing.ts); undefined = none routed. */
  routed?: RoutedListing,
): ChargedPriceTable {
  return {
    refuses: (asked) => {
      const listed = routedListedPrice(routed, pricedAsId(asked), WHOLE_RUN_READER)
      return listed.routed && listed.base === undefined
    },
    routes: (asked) => routedListedPrice(routed, pricedAsId(asked), WHOLE_RUN_READER).routed,
    routeRefusal: (asked) => routedListingRefusal(routed, pricedAsId(asked), WHOLE_RUN_READER),
    editPlanPerMinute,
    // A speech `:per-100-chars` row is served only while length pricing is on
    // (lib/speech-credits.ts): its absence is how a client learns the flag.
    // A retired video model's id is priced, and marked up, as the id it runs
    // as (`pricedAsId`), as the single lookup prices it.
    base: (asked) => {
      const identifier = pricedAsId(asked)
      // A metered LLM id is the feature's typical call on the model's primary
      // lane (`:direct` = Advanced mode) — an estimate, never a row. A model
      // with no price there is simply not listed.
      const metered = meteredLlmCallsOf(identifier)
      if (metered) {
        const one = meteredLlmListedBase(metered.metered)
        return one === undefined ? undefined : quoteBaseCredits(one, metered.calls)
      }
      if (!speechUnitRowServed(identifier)) return undefined
      // A model the admin put on the alternate route lists the ROUTE's price
      // (never the default one; an id the route does not list is not listed).
      const listed = routedListedPrice(routed, identifier, WHOLE_RUN_READER)
      if (listed.routed) return listed.base
      const rowOf = (id: string) => rows.get(id) ?? STATIC_CREDIT_COSTS[id]
      return rateCompositeBase(identifier, rowOf) ?? rowOf(identifier)
    },
    // A speech length price is marked up at its model, as its reservation is;
    // a metered LLM id at its charge id (`:direct` is the same charge).
    charge: (asked, baseCredits) => {
      const identifier = pricedAsId(asked)
      const span = smartAnalysisSpan(identifier)
      if (span) {
        const row = (id: string) => rows.get(id) ?? STATIC_CREDIT_COSTS[id]
        if (span.base(row) === baseCredits) {
          const charged = span.base(id => applyServiceMarkup(row(id)!, settings, id))
          if (charged !== undefined) return charged
        }
      }
      const metered = meteredLlmCallsOf(identifier)?.metered
      const key = metered ? llmChargeId(metered.feature, metered.modelId) : priceMarginKey(identifier)
      return applyServiceMarkup(baseCredits, settings, key)
    },
  }
}

/**
 * The effort a parsed metered key's call runs at, as `llmPriceKey` built it:
 * none on the direct lane (`:direct` is the Advanced pin, priced there); on a
 * model whose price depends on the effort (`effortPriced`) exactly the one the
 * key names — its key always says it, so a key with none sends none, and the
 * feature's default is never applied on top; on every other model the default
 * effort of the feature it borrows its defaults from (`llmDefaultsFeature`).
 */
function meteredKeyEffort(metered: NonNullable<ReturnType<typeof parseMeteredLlmId>>): string | undefined {
  if (metered.lane === "direct") return undefined
  if (getLlmModel(metered.modelId)?.effortPriced) return metered.reasoningEffort
  return defaultReasoningEffort(llmDefaultsFeature(metered.feature), metered.modelId)
}

/** A metered price key's estimate in base credits: the feature's typical call
 *  on the lane it runs on — `:direct` pinned direct — at the effort the key
 *  stands for (`meteredKeyEffort`), as `llmPriceKey` and the run read it.
 *  Throws `LlmUnpricedModelError`. */
function meteredLlmEstimateBase(metered: NonNullable<ReturnType<typeof parseMeteredLlmId>>): number {
  return llmEstimateBaseCredits(metered.feature, metered.modelId, meteredKeyEffort(metered), metered.lane === "direct")
}

/** {@link meteredLlmEstimateBase}, or undefined for a model with no price on its lane: a price
 *  table lists such a key nowhere (never at 0). */
function meteredLlmListedBase(metered: NonNullable<ReturnType<typeof parseMeteredLlmId>>): number | undefined {
  try {
    return meteredLlmEstimateBase(metered)
  } catch (err) {
    if (err instanceof LlmUnpricedModelError) return undefined
    throw err
  }
}

/**
 * The metered LLM price key `identifier` names (`<feature>:<model>[:direct | :effort-<level>]`,
 * `llmPriceKey` in `@nodaro/shared/llm-models`), or null — for every other id,
 * and for every id under the rollback (`!llmMeteredPricing()`), when metered
 * keys are priced nowhere. The switch is read only for an id that parses.
 */
export function meteredLlmPriceKey(identifier: string): ReturnType<typeof parseMeteredLlmId> {
  return meteredLlmIdOf(identifier)
}

/** What a metered price key is quoted: its estimate, charged — or why it has none. */
export type MeteredLlmQuote =
  | { kind: "estimate"; credits: number }
  | { kind: "unpriced"; error: LlmUnpricedModelError }

/**
 * The quote for a metered LLM price key, or null when `identifier` is not one
 * (see {@link meteredLlmPriceKey}). The estimate is the figure the price table
 * lists for it (`chargedPriceTableFrom`), marked up by `prices` at its charge
 * id; a model with no rate on the lane it would be served on is `unpriced`
 * (never 0). The single resolver `GET /v1/credits/model-cost` and
 * `POST /v1/credits/model-costs` answer metered keys from.
 */
export function meteredLlmQuote(prices: ChargedPriceTable, identifier: string): MeteredLlmQuote | null {
  const quoted = meteredLlmCallsOf(identifier)
  if (!quoted) return null
  let base: number
  try {
    base = meteredLlmEstimateBase(quoted.metered)
  } catch (err) {
    if (err instanceof LlmUnpricedModelError) return { kind: "unpriced", error: err }
    throw err
  }
  return { kind: "estimate", credits: prices.charge(identifier, quoteBaseCredits(base, quoted.calls)) }
}

/** Is `identifier` an id {@link meteredLlmQuote} answers (a metered key, or a scrape's whole analysis)? */
export function isMeteredLlmQuoteId(identifier: string): boolean {
  return meteredLlmCallsOf(identifier) !== null
}

// ── Tier config cache (60s TTL) ──

interface TierConfig {
  daily_credit_limit: number | null
  monthly_credits: number | null
  features: Record<string, unknown> | null
}

const tierConfigCache = new TtlCache<TierConfig>(60_000)

async function getTierConfig(tier: string): Promise<TierConfig> {
  const cached = tierConfigCache.get(tier)
  if (cached) return cached

  const { data } = await supabase
    .from("tier_config")
    .select("daily_credit_limit, monthly_credits, features")
    .eq("tier", tier)
    .single()

  const result: TierConfig = {
    daily_credit_limit: data?.daily_credit_limit ?? null,
    monthly_credits: data?.monthly_credits ?? null,
    features: (data?.features as Record<string, unknown>) ?? null,
  }

  tierConfigCache.set(tier, result)
  return result
}

// ============================================================
// Track A — settlement-time balance invalidation (D12 rider)
// ============================================================

/**
 * The requester a settlement should invalidate, or null.
 *
 * `commitCredits` / `refundCredits` are handed a usage-log id and nothing
 * else, so the person whose allowance is moving has to be read back off the
 * row. Two properties matter:
 *
 *  - MAINLINE ISSUES NO QUERY. `deploymentPayerActive()` is false on every
 *    deployment with no `billing.payerAccount`, and this returns null before
 *    touching the database — settlement stays exactly the shape it has today.
 *  - IT NEVER THROWS. A cache invalidation must not be able to stop money
 *    from settling, so a failed read degrades to "invalidate nothing" (the
 *    balance is then up to 15 s stale, a display lag) rather than to an
 *    unsettled reservation.
 *
 * `on_behalf_of` is NULL on the payer's own runs, which need no invalidation
 * here: the payer's balance is the real pool and is invalidated by the routes
 * that move it.
 */
async function settlementRequester(usageLogId: string): Promise<string | null> {
  if (!deploymentPayerActive()) return null
  try {
    const { data } = await supabase
      .from("usage_logs")
      .select("on_behalf_of")
      .eq("id", usageLogId)
      .maybeSingle()
    return ((data as { on_behalf_of?: string | null } | null)?.on_behalf_of) ?? null
  } catch {
    return null
  }
}

/**
 * True when this `usage_logs` row's reservation is ALSO held in the deployment
 * allowance ledger, so only the SQL functions can settle it.
 *
 * The pair is exactly what migration 382 branches on (382:689 for commit,
 * 382:855 for refund): `metadata.payer.allowance_enforced` STAMPED AT RESERVE
 * TIME, and a non-null `on_behalf_of`. Both halves are load-bearing:
 *
 *  - The flag, not `on_behalf_of` alone (D4). A row reserved BEFORE the
 *    `billing.allowances` flip carries attribution but never bumped a ledger;
 *    refusing to settle it would strand an ordinary row for no reason.
 *  - `on_behalf_of`, not the flag alone: the ledger is keyed on it, and the
 *    payer's own runs carry neither.
 */
function holdsEnforcedAllowance(row: { metadata?: unknown; on_behalf_of?: string | null } | null): boolean {
  if (!row) return false
  const payer = (row.metadata as { payer?: { allowance_enforced?: unknown } } | null)?.payer
  return payer?.allowance_enforced === true && row.on_behalf_of != null
}

/**
 * Drop a requester's cached balance. Reached through `await import` because a
 * static `ee/billing -> ee/routes` edge closes a cycle (`routes/credits.ts`
 * imports this module); `signup-grant.ts:51` is the precedent. A null
 * requester — every mainline call — does nothing and imports nothing.
 */
const RESERVATION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * JOB BACK-POINTER. Every reservation `reserveCredits` makes against a job
 * links that job to it (`jobs.usage_log_id`), here, once, for every lane —
 * the route guard, the workflow engine, pipeline worker jobs, the internal
 * `POST /v1/credits/reserve`, social publish, the final merge. Before, only the
 * route guard and the workflow engine wrote the link themselves, so a job
 * reserved anywhere else read `credit_status` / `credits_charged` null on
 * `GET /v1/jobs` and the MCP job tools although its hold was taken, and the
 * video worker (which reads its usage log off the row) never committed or
 * refunded it.
 *
 * `job-once` reservations need none of this: `reserve_job_credits` writes the
 * link inside its own transaction (migration 391).
 *
 * Only an EMPTY link is filled: a job that already points at a reservation
 * keeps it (a lane that re-reserves writes its own link, as it always has).
 * Scoped to the requester's own job; a job id that is not a UUID (the internal
 * reserve route accepts any string) names no job row and is skipped. Never
 * throws — the money has moved; a lost link is logged, not a failed run.
 * Pinned by `__tests__/reserve-links-job.test.ts`.
 */
async function linkJobToReservation(jobId: string, userId: string, usageLogId: string): Promise<void> {
  if (!RESERVATION_UUID.test(jobId) || !RESERVATION_UUID.test(usageLogId)) return
  try {
    const { error } = await supabase
      .from("jobs")
      .update({ usage_log_id: usageLogId })
      .eq("id", jobId)
      .eq("user_id", userId)
      .is("usage_log_id", null)
    if (error) console.error(`[credits] could not link job ${jobId} to reservation ${usageLogId}:`, error.message)
  } catch (err) {
    console.error(`[credits] could not link job ${jobId} to reservation ${usageLogId}:`, (err as Error).message)
  }
}

async function invalidateRequesterBalance(requester: string | null): Promise<void> {
  if (!requester) return
  try {
    const { invalidateBalanceCache } = await import("./balance-cache.js")
    invalidateBalanceCache(requester)
  } catch (err) {
    console.warn(`[credits] balance-cache invalidation failed for ${requester}:`, (err as Error).message)
  }
}

// ============================================================
// Credits Service
// ============================================================

/**
 * What a metered settle did (`commitCredits(…, { collectOverHold: true })`).
 * `charged` is the `usage_logs.credits_charged` the settle wrote: the hold
 * plus what was collected over it (on a workspace row, the actual — the
 * workspace's 351 clamp records it and absorbs `shortfall` as variance).
 */
export interface CommitOutcome {
  charged: number
  collectedOverHold: number
  shortfall: number
}

export class CreditsService {
  /**
   * Log a credit transaction (never throws -- errors are logged silently)
   */
  static async logTransaction(params: {
    userId: string
    amount: number
    /** `"org"` = a workspace-paid row (P14): the money moved in the workspace
     *  budget, never the personal pools. The personal-history views filter
     *  these out; the org reporting joins on them (P15). */
    creditType: "subscription" | "topup" | "org"
    source: "subscription_created" | "subscription_renewal" | "one_time_purchase" | "admin_adjustment" | "usage" | "org_usage" | "refund" | "stripe_refund" | "expiry" | "signup_grant" | "first_remake_cover"
    description?: string
    jobId?: string
    stripeTransactionId?: string
    adminUserId?: string
    balanceAfter: number
    /** Set together on workspace-paid rows only (migration 351 columns). */
    workspaceId?: string
    orgId?: string
  }): Promise<boolean> {
    try {
      const { error } = await supabase
        .from("credit_transactions")
        .insert({
          user_id: params.userId,
          amount: params.amount,
          credit_type: params.creditType,
          source: params.source,
          description: params.description || null,
          job_id: params.jobId || null,
          stripe_transaction_id: params.stripeTransactionId || null,
          admin_user_id: params.adminUserId || null,
          balance_after: params.balanceAfter,
          // Conditional so every existing personal caller's insert shape is
          // byte-identical (and never trips 42703 on a DB before 351).
          ...(params.workspaceId ? { workspace_id: params.workspaceId } : {}),
          ...(params.orgId ? { org_id: params.orgId } : {}),
        })
      if (error) {
        console.error("[credits] Failed to log transaction:", error)
        return false
      }
      return true
    } catch (err) {
      console.error("[credits] Failed to log transaction:", err)
      return false
    }
  }

  /**
   * Admin: adjust a user's credits (add or remove)
   */
  static async adminAdjustCredits(params: {
    userId: string
    amount: number
    creditType: "subscription" | "topup"
    description: string
    adminUserId: string
  }): Promise<{ newBalance: number }> {
    if (creditsDisabled()) {
      return { newBalance: 999999 }
    }

    const field = params.creditType === "subscription" ? "subscription_credits" : "topup_credits"
    const otherField = params.creditType === "subscription" ? "topup_credits" : "subscription_credits"

    // Atomic update using SQL expression to avoid TOCTOU race condition.
    // GREATEST ensures credits never go below 0.
    const { data: updated, error: updateError } = await retryCreditTransaction(() => supabase
      .rpc("admin_adjust_credits" as string, {
        p_user_id: params.userId,
        p_field: field,
        p_amount: params.amount,
      }))

    // Fallback if RPC doesn't exist yet: use read-then-write (existing behavior)
    let newValue: number
    let otherValue: number
    if (updateError && !isMissingFunctionError(updateError)) throw new Error(`Failed to adjust credits: ${updateError.message}`)
    if (updateError) {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("subscription_credits, topup_credits")
        .eq("id", params.userId)
        .single()

      if (profileError || !profile) {
        throw new Error("User profile not found")
      }

      const currentValue = ((profile as Record<string, unknown>)[field] ?? 0) as number
      newValue = Math.max(0, currentValue + params.amount)
      otherValue = ((profile as Record<string, unknown>)[otherField] ?? 0) as number

      const { error: fallbackError } = await supabase
        .from("profiles")
        .update({ [field]: newValue })
        .eq("id", params.userId)

      if (fallbackError) {
        throw new Error(`Failed to update credits: ${fallbackError.message}`)
      }
    } else {
      // RPC returns the new values
      const result = updated as Record<string, number> | null
      newValue = (result?.[field] ?? 0) as number
      otherValue = (result?.[otherField] ?? 0) as number
    }

    const newTotal = newValue + otherValue

    await CreditsService.logTransaction({
      userId: params.userId,
      amount: params.amount,
      creditType: params.creditType,
      source: "admin_adjustment",
      description: params.description,
      adminUserId: params.adminUserId,
      balanceAfter: newTotal,
    })

    return { newBalance: newTotal }
  }

  /**
   * Check if user has sufficient credits (read-only check).
   * Enforces free tier restrictions: blocked models, daily credit cap.
   * Returns allowed: true for self-hosted mode.
   */
  static async checkCredits(
    userId: string,
    modelIdentifier: string,
    isAppRun?: boolean,
    creditOverride?: number,
    surface?: CreditCheckSurface,
  ): Promise<CreditCheckResult> {
    // Self-hosted: always allow
    if (creditsDisabled()) {
      return { allowed: true, balance: 999999, watermark: false }
    }

    // Check the same account reserveCredits will debit. Workflow preflights
    // carry the resolved deployment context but do not pass through the route
    // guard, which already loads the payer's profile. The requester still owns
    // the job and remains the identity passed to the shared credit check.
    const profileUserId = payerProfileId(userId, surface?.billingContext)
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("tier, subscription_tier, lifetime_topup_credits, subscription_credits, topup_credits, daily_spent_credits, last_daily_reset, app_credits_allowance")
      .eq("id", profileUserId)
      .single()

    if (profileError || !profile) {
      return {
        allowed: false,
        error: "User profile not found",
      }
    }

    // `creditOverride` lets a caller (e.g. the orchestrator's Seedance 2
    // ref-video reservation) preflight the EXACT amount it will reserve, not the
    // base DB cost — so a balance between base and scaled never passes preflight
    // then fails at reserve.
    return CreditsService.checkCreditsWithProfile(userId, profile as CreditProfile, modelIdentifier, isAppRun, creditOverride, surface)
  }

  /**
   * Check credits using a pre-fetched profile (avoids extra DB query).
   * The profile must include: tier, subscription_tier, subscription_credits,
   * topup_credits, daily_spent_credits, last_daily_reset.
   */
  static async checkCreditsWithProfile(
    userId: string,
    profile: CreditProfile,
    modelIdentifier: string,
    isAppRun?: boolean,
    creditOverride?: number,
    surface?: CreditCheckSurface,
  ): Promise<CreditCheckResult> {
    if (creditsDisabled()) {
      return { allowed: true, balance: 999999, watermark: false }
    }

    // When a route supplies a dynamic credit override, use it for the
    // creditCost while still respecting the DB row's isEnabled +
    // tierRestriction (admins disabling a model still wins).
    // A metered LLM id resolves only with its hold as the override (A1).
    const pricing = await pricingWithOverride(modelIdentifier, creditOverride)

    const userTier = effectiveTierOf(profile)
    // Pool-aware web spending (D1 v2): on consumer surfaces a payg account
    // spends its FREE pool only, under full free-tier semantics — the topup
    // pool is invisible here and stays redeemable via the developer surfaces.
    //
    // P14: a workspace payer swaps every profile-derived gate for the org
    // entitlement grade — through the ONE helper both spend sites share, so
    // the preflight and the reservation can never disagree. Without a
    // workspace context the gates are the pre-P14 derivation, verbatim.
    // `spendGates` is also what the UGC quote decides a model under.
    const gates = spendGates(userTier, surface ?? {})
    const webFree = gates.webFree
    const isFree = gates.freeSemantics
    const watermark = gates.watermarkable && FREE_TIER_RESTRICTIONS.watermark

    // The admin switch, then the tier restriction (from model_pricing table),
    // then the free-tier blocklist — through the ONE helper the UGC quote
    // also refuses with. A workspace payer is gated at the org grade
    // (`tierForGates`, and no free-tier semantics), not the member's personal
    // tier — a free-tier student's class run may use what the class may use.
    // A disabled model's refusal carries no watermark, as before.
    const unavailable = modelAvailabilityRefusal(modelIdentifier, pricing, gates)
    if (unavailable) {
      return unavailable.reason === "disabled"
        ? { allowed: false, error: unavailable.error, code: "model_disabled" }
        : { allowed: false, error: unavailable.error, watermark }
    }

    // An account that never paid generates video only within the free limits:
    // no Kling (Kling 4.0 Flash aside), Seedance 2.5, upscaling or extension, the lowest resolution, a
    // short clip (free-video-limits.ts). Anyone who ever bought credits or a
    // plan is not limited (owner decisions 2026-10-14) — the effective tier,
    // and, for a stored-free account, a purchase on record (a cancelled
    // subscriber is stored free again). A caller with the request's video
    // parameters is judged in full; otherwise only the reserved model id's
    // model-level locks apply (a lane that names no `provider`, e.g. the
    // upscale route's default Topaz, is still seen).
    // A Video Remake job's own video step is not limited (`freeVideoLimitsLifted`):
    // the run is open to every account, and its price is its own gate.
    if (isFree && userTier === "free" && surface?.freeVideoLimitsLifted !== true) {
      const limits = await getFreeVideoLimits()
      const base = modelIdentifier.split(":")[0] ?? ""
      const refusal = surface?.video
        ? freeVideoRefusal(surface.video, limits)
        : isVideoModelId(base) ? freeVideoModelRefusal(base, limits) : null
      if (refusal && !(await hasPurchaseOnRecord(payerProfileId(userId, surface?.billingContext)))) {
        return { allowed: false, error: refusal.error, watermark, code: "free_video_limit" }
      }
    }

    // A covered step costs this payer nothing: no balance, allowance or day's
    // spend can refuse it (the pack that paid for it was held to them).
    if (surface?.covered) return { allowed: true, required: 0, watermark }

    // Calculate total balance. In web-free mode the topup pool is excluded —
    // it never spends on a consumer surface.
    const pools = spendableBalance(profile, webFree)
    const { subscriptionCredits, topupCredits } = pools
    // A covered first Remake run's own step may also draw on its cover (684).
    const totalBalance = pools.totalBalance + Math.max(0, surface?.firstRemakeCover ?? 0)

    // Check if user has enough credits. BYPASSED for a workspace payer: the
    // personal pools are not what pays, and headroom is the reserve RPC's
    // atomic job (`FOR UPDATE` on the budget row) — a zero-balance member
    // doing class work must not be refused for a balance they don't need.
    if (gates.personalBalance && totalBalance < pricing.creditCost) {
      return {
        allowed: false,
        error: webFree
          ? freePoolShortfallMessage(pricing.creditCost, totalBalance)
          : insufficientCreditsMessage(pricing.creditCost, totalBalance, { payerPool: surface?.billingContext?.payer === "deployment" }),
        balance: totalBalance,
        required: pricing.creditCost,
        subscriptionCredits,
        topupCredits,
        watermark,
        subscriptionRequired: webFree,
      }
    }

    // App run check: free tier users with no topup must have earned enough app
    // allowance. Payg web-free users are exempt — they left the allowance
    // economy at first purchase (mirrors the RPC's v_lifetime gate). A
    // workspace payer is outside the allowance economy entirely
    // (`appAllowance` false — the class budget pays, nothing is "earned").
    if (isAppRun && gates.appAllowance && isFree && !webFree && topupCredits === 0) {
      const appAllowance = profile.app_credits_allowance ?? 0
      if (appAllowance < pricing.creditCost) {
        return {
          allowed: false,
          error: appCreditsShortfallMessage(appAllowance, pricing.creditCost),
          balance: totalBalance,
          required: pricing.creditCost,
          appCreditsAllowance: appAllowance,
          watermark,
        }
      }
    }

    // Free tier: daily credit cap (dailyCreditCap null = cap disabled, the
    // state since 2026-08-17 — total exposure is bounded by the one-time
    // signup grant, TIER_CREDITS.free). When a cap is set, connected community instances
    // are exempt (founder decision D2: don't interrupt the first evening) —
    // their per-instance monthly cap guards run in the credit guard.
    if (isFree && !surface?.communityInstance) {
      const dailyCap = FREE_TIER_RESTRICTIONS.dailyCreditCap
      if (dailyCap !== null) {
        const dailySpent = await getEffectiveDailySpent(
          userId,
          profile.daily_spent_credits ?? 0,
          profile.last_daily_reset ?? null
        )

        if (dailySpent >= dailyCap) {
          return {
            allowed: false,
            error: freeTierDailyLimitMessage(dailyCap, dailySpent),
            balance: totalBalance,
            required: pricing.creditCost,
            dailyLimit: dailyCap,
            dailySpent,
            watermark,
          }
        }

        return {
          allowed: true,
          balance: totalBalance,
          required: pricing.creditCost,
          subscriptionCredits,
          topupCredits,
          dailyLimit: dailyCap,
          dailySpent,
          watermark,
        }
      }

      return {
        allowed: true,
        balance: totalBalance,
        required: pricing.creditCost,
        subscriptionCredits,
        topupCredits,
        watermark,
      }
    }

    // Paid tiers: check daily limit from tier_config if configured.
    // Use getEffectiveDailySpent (same as the free branch) so the counter is
    // reset on a new UTC day — reading raw daily_spent_credits would compare
    // today's first request against yesterday's spend and falsely 402-block,
    // even though the authoritative reserve_credits RPC resets it correctly.
    // A workspace payer skips the whole block (`dailyCapOff`): class work is
    // never personally day-capped, and the two reads would be paid for an
    // answer nothing consumes.
    let dailyLimit: number | undefined
    let dailySpent: number | undefined
    if (!gates.dailyCapOff) {
      const tierConfig = await getTierConfig(userTier)
      dailyLimit = surface?.communityInstance
        ? undefined
        : tierConfig.daily_credit_limit ?? undefined
      dailySpent = await getEffectiveDailySpent(
        userId,
        profile.daily_spent_credits ?? 0,
        profile.last_daily_reset ?? null
      )

      if (dailyLimit !== undefined && dailySpent + pricing.creditCost > dailyLimit) {
        return {
          allowed: false,
          error: dailyLimitMessage(dailyLimit, dailySpent),
          balance: totalBalance,
          required: pricing.creditCost,
          dailyLimit,
          dailySpent,
          watermark,
        }
      }
    }

    return {
      allowed: true,
      balance: totalBalance,
      required: pricing.creditCost,
      subscriptionCredits,
      topupCredits,
      dailyLimit,
      dailySpent,
      watermark,
    }
  }

  /**
   * Reserve credits atomically using reserve_credits RPC.
   * Single RPC call: deducts credits (subscription first, then topup),
   * increments daily_spent, and creates usage_log — all in one transaction.
   */
  static async reserveCredits(
    userId: string,
    jobId: string,
    modelIdentifier: string,
    providerCostUsd: number,
    displayCostUsd: number,
    options?: {
      watermarkOverride?: boolean
      isAppRun?: boolean
      creditOverride?: number
      skipAutoRecharge?: boolean
      webFreeMode?: boolean
      communityInstance?: boolean
      billingContext?: BillingContext
      oncePerJob?: boolean
      routedRun?: { token: string; env: string }
      /** Welcome credits opt-in: ONLY the route guard sets this, and only for
       *  an extension-origin request (`consentBlockExempt`). Every other
       *  reservation for an account that still owes its consent is refused. */
      consentPendingAllowed?: boolean
      /**
       * A metered LLM SIDE hold for `jobId` (migration 554,
       * `ee/billing/llm-side-hold-impl.ts`): reserved through
       * `reserve_llm_side_hold`, which checks the job is live and owned by
       * the payer's requester, writes a usage log with NO job (so nothing
       * keyed on the job's holds can reach it), its `llm_side_holds` row and
       * its ledger line in one transaction. `jobs` is never written. `key`
       * makes it idempotent per job (a replay returns the same hold).
       */
      sideHold?: { key?: string }
      /**
       * The pack that paid for this step (`lib/covered-step.ts`): it reserves
       * 0 credits whatever its price, through the zero-cost branch, and its
       * usage log records the pack and the price it would have had
       * (`metadata.covered`), which every settle above the hold reads. Never
       * with `oncePerJob` or `sideHold`.
       */
      analysisPromptSource?: string
      covered?: string
    },
  ): Promise<ReserveResult> {
    // A blocked account reserves nothing, on any lane — FIRST, ahead of the
    // self-hosted skip, the zero-cost branch and the payer swap below (the
    // requester is the one blocked, not the account that pays).
    await refuseBlockedReservation(userId)

    // Self-hosted: skip reservation
    if (creditsDisabled()) {
      return { usageLogId: "self-hosted-skip", creditsReserved: 0, watermark: false }
    }

    const { watermarkOverride, isAppRun, creditOverride } = options ?? {}
    // P14: the resolved payer, carried from the lane's ONE resolve point.
    // Workspace ⇒ the RPC's workspace branch pays (p_workspace_id below) and
    // the org entitlement grade replaces every profile-derived gate.
    const ws = options?.billingContext?.payer === "workspace" ? options.billingContext : undefined
    // Deployment payer (item 9): the DEBIT user becomes the payer account
    // — the RPC's ordinary personal branch runs against the payer's pools —
    // while the positional `userId` (the requester) keeps owning the job.
    const dep = options?.billingContext?.payer === "deployment" ? options.billingContext : undefined
    const debitUserId = dep ? dep.payerId : userId

    // Get credit cost: route-supplied override or DB lookup.
    // A metered LLM id reserves its hold (a positive override) or nothing —
    // never a free 0-credit row through the zero-cost branch below (A1).
    let pricing = await pricingWithOverride(modelIdentifier, creditOverride)
    // Fetch tier once — needed for the atomic daily cap below, and (unless
    // overridden) for the watermark decision. Under a deployment payer this
    // is the PAYER's row: its grade is what the entitlement gates ran on at
    // resolve, and the requester's tier prices nothing here.
    // Welcome credits opt-in: while the offer is on, the same row carries the
    // consent-pending mark (the column exists only from migration 426, so it
    // is asked for only behind the flag; a deployment payer's row is never
    // consent-gated).
    const welcomeOffer = dep ? { enabled: false } : await getWelcomeOfferConfig()
    const { data: tierProfile } = (await supabase
      .from("profiles")
      .select("tier, subscription_tier, lifetime_topup_credits" + (welcomeOffer.enabled ? ", welcome_consent_pending" : ""))
      .eq("id", debitUserId)
      .single()) as unknown as {
      data: {
        tier: string | null
        subscription_tier: string | null
        lifetime_topup_credits: number
        welcome_consent_pending?: boolean | null
      } | null
    }
    // THE funnel for the consent block: every spend — route guard, the
    // orchestrator's worker-queued nodes, pipelines, publish workers —
    // reserves here, so an account that still owes its consent cannot spend
    // anywhere. Only the route guard may lift it, for an extension-origin
    // request. Same message the guard's 403 carries, so a node that fails
    // here says the same thing the popup does.
    if (welcomeOffer.enabled && tierProfile?.welcome_consent_pending === true && !options?.consentPendingAllowed) {
      throw new ConsentRequiredError()
    }
    const userTier = tierProfile ? effectiveTierOf(tierProfile) : "free"
    // Pool-aware web spending (D1 v2): resolved against payg-ness here so the
    // surface flag can be threaded from any web-origin caller unconditionally.
    // P14: the same helper the preflight uses swaps these gates for the org
    // grade under a workspace payer — the two sites can never disagree.
    const derivedWebFree = Boolean(options?.webFreeMode) && userTier === "payg"
    const gates = applyOrgEntitlements(
      { userTier, webFree: derivedWebFree },
      options?.billingContext,
    )
    const webFree = gates.webFree
    // The PERSONAL watermark derivation — what the zero-cost path must use
    // (no entitlement override without payment: the RPC's workspace guards
    // never ran there), and the personal payer's answer everywhere.
    const personalWatermark = watermarkOverride !== undefined
      ? watermarkOverride
      : ((userTier === "free" || derivedWebFree) && FREE_TIER_RESTRICTIONS.watermark)
    // A workspace payer never watermarks — the entitlement grade decides, and
    // it outranks even an explicit watermarkOverride (a stale personal-derived
    // override from a caller must not watermark class work). A deployment
    // payer rides the same rule: its grade (watermark: false, literal-typed)
    // decides, not the requester's free tier.
    const watermark = ws || dep ? (gates.watermarkable && FREE_TIER_RESTRICTIONS.watermark) : personalWatermark

    // Daily credit cap, enforced atomically inside reserve_credits (closes the
    // TOCTOU the read-only creditGuard preHandler left open). Free tier uses
    // FREE_TIER_RESTRICTIONS.dailyCreditCap (null since 2026-08-17 = no cap);
    // paid tiers use their configured daily_credit_limit (null = no cap).
    // Web-free payg runs ride the free cap — they ARE free-tier spending.
    // Workspace payer: no personal cap at all (`dailyCapOff`) — the RPC's
    // budget/member-cap guards are the ceiling, atomically.
    const dailyLimit: number | null = gates.dailyCapOff
      ? null
      : options?.communityInstance
        ? null // D2: connected community instances ride uncapped days
        : (userTier === "free" || webFree)
          ? FREE_TIER_RESTRICTIONS.dailyCreditCap
          : (await getTierConfig(userTier)).daily_credit_limit

    // Skip deduction for zero-cost models. The workspace payer is recorded in
    // METADATA ONLY — deliberately not in the top-level workspace_id/org_id
    // columns, because those are settlement DISPATCH KEYS: commit_credits and
    // refund_credits branch on `usage_logs.workspace_id` (migration 351), and
    // this reservation never passed a single workspace guard (membership,
    // suspension, budget — all live in the RPC branch that never ran). A
    // stamped column here would let a later metered commit debit the
    // workspace budget with no reserve-side authorization. The ENTITLEMENTS
    // stay personal-derived too (`personalWatermark`) — no override without
    // payment.
    const covered = options?.covered
    if (covered && (options?.oncePerJob || options?.sideHold)) throw new Error("A covered step holds nothing: it takes no job-once or side hold")
    if ((options?.oncePerJob || options?.sideHold) && pricing.creditCost <= 0) throw new Error("Job reservations require positive configured credits")
    if (!ws && !dep && !covered && !options?.sideHold && !options?.oncePerJob && pricing.creditCost > 0
        && options?.analysisPromptSource) {
      const creditCost = await claimAnalysisOffer(userId, jobId, pricing.creditCost, options?.analysisPromptSource)
      pricing = { ...pricing, creditCost }
    }
    if (pricing.creditCost === 0 || covered) {
      const { data: usageLog } = await supabase
        .from("usage_logs")
        .insert({
          user_id: userId,
          job_id: jobId,
          action: modelIdentifier,
          provider: "reserved",
          credits_used: 0,
          cost_usd: providerCostUsd,
          // The RPC's own INSERT names `on_behalf_of` (migration 382, D5);
          // this bypass never reaches the RPC, so it must write the same
          // column itself or the row is money-less but also attribution-less.
          ...(dep ? { on_behalf_of: userId } : {}),
          metadata: {
            status: "reserved",
            display_cost_usd: displayCostUsd,
            // Mirrors the RPC's payer shape (migration 351) minus
            // `member_spend` — no spend row was touched, nothing to reverse.
            ...(ws ? { payer: { kind: "workspace", workspace_id: ws.workspaceId, org_id: ws.orgId } } : {}),
            // `allowance_enforced: false` is load-bearing, not decoration.
            // `commit_credits` and `refund_credits` branch on
            // `COALESCE((metadata->'payer'->>'allowance_enforced')::BOOLEAN, FALSE)`
            // (D4), so a missing key already reads as false — but writing it
            // explicitly is what makes the shape identical to the RPC's, and a
            // bypass row that ever said `true` would settle against a
            // reservation that never happened. Zero credits were reserved
            // here; nothing can ever be reversed.
            ...(dep ? { payer: { kind: "deployment", account: dep.payerId, allowance_enforced: false } } : {}),
            // A covered step: the pack that paid, and the step's own price (what the pack cost us).
            ...(covered ? { [COVERED_METADATA_KEY]: { by: covered, credits: pricing.creditCost } satisfies CoveredMark } : {}),
          },
        })
        .select("id")
        .single()

      if (usageLog?.id) await linkJobToReservation(jobId, userId, usageLog.id as string)
      return {
        usageLogId: usageLog?.id ?? "log-failed",
        creditsReserved: 0,
        // Workspace keeps the personal derivation ("no override without
        // payment" — the RPC's workspace guards never ran on a free row). A
        // DEPLOYMENT payer's grade applies even here: it is boot
        // configuration, not per-request authorization — there is no guard
        // whose absence would make the override unearned, and a white-label
        // instance must not watermark a free-tier requester's zero-cost job.
        watermark: dep ? watermark : personalWatermark,
      }
    }

    if (options?.sideHold) {
      // The side-hold lane (554): reserve_credits' own payer arguments, so
      // every gate the RPC runs applies; plus the job it is for and the key.
      const { data: sideData, error: sideError } = await supabase.rpc("reserve_llm_side_hold", {
        p_user_id: debitUserId,
        p_credits: pricing.creditCost,
        p_job_id: jobId,
        p_charge_id: modelIdentifier,
        p_hold_key: options.sideHold.key ?? null,
        p_is_app_run: isAppRun ?? false,
        p_daily_limit: dailyLimit,
        p_web_free_mode: webFree,
        ...(ws ? { p_workspace_id: ws.workspaceId } : {}),
        ...(dep && userId !== dep.payerId
          ? { p_on_behalf_of: userId, p_enforce_allowance: allowanceEnforcementActive() }
          : {}),
      })
      if (sideError) {
        console.error("[credits] reserve_llm_side_hold RPC failed:", sideError.message)
        const refusalPrefix = reservePrefixOf(sideError.message)
        if (refusalPrefix) throw new ReserveRpcError(refusalPrefix, sideError.message)
        throw new Error(reservationFailedMessage(sideError.message, { payerPool: Boolean(dep && userId !== dep.payerId) }))
      }
      const side = sideData as { usageLogId?: unknown; creditsReserved?: unknown; replayed?: unknown; ledger?: unknown } | null
      // A replay answers the hold its key already names, whatever it was reserved at (a reprice between
      // the attempts must not turn a retry into a second hold); a new hold, exactly the amount asked.
      if (!side || typeof side.usageLogId !== "string" || typeof side.replayed !== "boolean"
        || typeof side.creditsReserved !== "number" || !Number.isInteger(side.creditsReserved) || side.creditsReserved <= 0
        || (!side.replayed && side.creditsReserved !== pricing.creditCost)) {
        throw new Error("Side hold reservation response could not be verified")
      }
      // The debit and its ledger line are already written by the RPC; the
      // job's `usage_log_id` is never linked (no linkJobToReservation).
      if (!side.replayed) await authorizeExternalReservation(side.usageLogId, userId)
      if (dep) await invalidateRequesterBalance(userId)
      const rechargeTarget = autoRechargeTargetFor(userId, options.billingContext)
      if (!side.replayed && !options.skipAutoRecharge && rechargeTarget) void attemptAutoRecharge(rechargeTarget)
      return {
        usageLogId: side.usageLogId,
        creditsReserved: side.creditsReserved,
        // A side hold never decides a watermark: the job's own reservation does.
        watermark: false,
        replayed: side.replayed,
        ...(side.ledger != null ? { sideLedger: side.ledger } : {}),
      }
    }

    // Atomic reservation via single RPC (deducts credits + increments daily
    // spent + creates usage log). `p_workspace_id` (P14) routes the RPC into
    // its workspace branch — membership, suspension, member cap and budget
    // headroom under FOR UPDATE. The key is spread conditionally so the
    // personal call's wire shape stays byte-identical to pre-P14.
    const { data: reserveData, error: reserveError } = await supabase.rpc(options?.routedRun ? "reserve_video_route_credits" : options?.oncePerJob ? "reserve_job_credits" : "reserve_credits", {
      ...(options?.routedRun ? { p_run_token: options.routedRun.token, p_env: options.routedRun.env } : {}),
      p_user_id: debitUserId,
      p_credits: pricing.creditCost,
      p_job_id: jobId,
      p_model_identifier: modelIdentifier,
      p_provider_cost_usd: providerCostUsd,
      p_display_cost_usd: displayCostUsd,
      p_is_app_run: isAppRun ?? false,
      p_daily_limit: dailyLimit,
      p_web_free_mode: webFree,
      ...(options?.oncePerJob ? { p_watermark: watermark } : {}),
      ...(ws ? { p_workspace_id: ws.workspaceId } : {}),
      // Track A / D3 — TWO switches, spread conditionally so the personal
      // call's wire shape stays byte-identical (both parameters are trailing
      // and DEFAULTED in 382, so even a database that has the new function
      // behaves exactly as before when they are absent).
      //
      // `p_on_behalf_of` is ATTRIBUTION: the RPC writes the requester into
      // `usage_logs.on_behalf_of` in its own INSERT. `p_enforce_allowance` is
      // ENFORCEMENT and is the ONLY thing in this track that can refuse a
      // generation; it stays false until the overlay flips
      // `billing.allowances` to "enforce".
      //
      // The payer's own run passes NEITHER (D13). 382 exempts it too
      // (`p_on_behalf_of <> p_user_id`), but leaning on that would make the
      // payer's runs depend on a SQL condition rather than on the fact that
      // the payer simply has no allowance — it owns the pool.
      ...(dep && userId !== dep.payerId
        ? { p_on_behalf_of: userId, p_enforce_allowance: allowanceEnforcementActive() }
        : {}),
    })

    if (reserveError) {
      console.error("[credits] reserve_credits RPC failed:", reserveError.message)
      // A known refusal keeps its identity (anchored prefix survives as a
      // typed error, raw text only in .raw for logs); anything else stays a
      // real fault. String-wrapping here is how prefixes used to die before
      // any catch could match them anchored (P14 review, W3).
      const refusalPrefix = reservePrefixOf(reserveError.message)
      if (refusalPrefix) throw new ReserveRpcError(refusalPrefix, reserveError.message)
      throw new Error(reservationFailedMessage(reserveError.message, { payerPool: Boolean(dep && userId !== dep.payerId) }))
    }

    if (options?.oncePerJob) {
      const result = reserveData as { usageLogId?: unknown; creditsReserved?: unknown; watermark?: unknown; replayed?: unknown; routedRunToken?: unknown } | null
      if (!result || typeof result.usageLogId !== "string" || result.creditsReserved !== pricing.creditCost
        || typeof result.watermark !== "boolean" || typeof result.replayed !== "boolean"
        || (options.routedRun && (typeof result.routedRunToken !== "string" || !result.routedRunToken))) {
        throw new Error("Job reservation response could not be verified")
      }
      // The SQL boundary already persisted the job pointer and debit ledger.
      // Returning here prevents the legacy post-RPC writes from duplicating it.
      if (pricing.creditCost > 0) await authorizeExternalReservation(result.usageLogId, userId)
      if (dep) await invalidateRequesterBalance(userId)
      const rechargeTarget = autoRechargeTargetFor(userId, options.billingContext)
      if (!result.replayed && !options.skipAutoRecharge && rechargeTarget) void attemptAutoRecharge(rechargeTarget)
      return { usageLogId: result.usageLogId, creditsReserved: pricing.creditCost, watermark: result.watermark, replayed: result.replayed,
        ...(typeof result.routedRunToken === "string" ? { routedRunToken: result.routedRunToken } : {}) }
    }
    const usageLogId = reserveData

    if (!usageLogId) {
      console.error("[credits] reserve_credits returned null usage log ID")
      if (externalWalletActive()) throw new Error("External wallet requires a durable local reservation")
      return { usageLogId: "log-failed", creditsReserved: pricing.creditCost, watermark }
    }

    await authorizeExternalReservation(usageLogId, userId)
    await linkJobToReservation(jobId, userId, usageLogId as string)

    // The post-hoc `on_behalf_of` UPDATE that used to live here is GONE (D5).
    // Migration 382's `reserve_credits` names the column in its OWN insert, so
    // attribution is now written in the same transaction as the debit instead
    // of by a second statement that could fail on its own — which it did,
    // loudly, on any database that predated migration 362, leaving rows whose
    // money moved but whose attribution did not. Re-adding a write here would
    // be a redundant UPDATE on a row the RPC already stamped.
    //
    // The requester's cached balance must be dropped, though: under a payer
    // that read carries the requester's ALLOWANCE, and a 15-second stale
    // sidebar shows credits they no longer have. Reached through `await
    // import` because a static ee/billing -> ee/routes edge closes a cycle
    // (routes/credits.ts imports this module); `signup-grant.ts:51` is the
    // precedent.
    if (dep) await invalidateRequesterBalance(userId)

    // Fetch usage_log metadata (from_sub/from_topup) for accurate creditType,
    // and current user balance for accurate balanceAfter (C3 + H6 fix).
    // Workspace payer: SKIPPED — the money moved in the workspace budget, the
    // personal pools are untouched, and the ledger row is org-shaped below.
    let creditType: "subscription" | "topup" | "org" = ws ? "org" : "subscription"
    let balanceAfter = 0
    if (!ws) {
      try {
        const [{ data: usageLog }, { data: balanceProfile }] = await Promise.all([
          supabase
            .from("usage_logs")
            .select("metadata")
            .eq("id", usageLogId)
            .single(),
          supabase
            .from("profiles")
            .select("subscription_credits, topup_credits")
            // The DEBIT user's pools — under a deployment payer the money
            // moved on the payer account, and a requester-keyed balanceAfter
            // would report a pool this reservation never touched.
            .eq("id", debitUserId)
            .single(),
        ])
        const meta = usageLog?.metadata as Record<string, unknown> | null
        const fromSub = (meta?.from_sub as number) ?? 0
        const fromTopup = (meta?.from_topup as number) ?? 0
        if (fromTopup > 0 && fromSub === 0) {
          creditType = "topup"
        }
        if (balanceProfile) {
          balanceAfter = (balanceProfile.subscription_credits ?? 0) + (balanceProfile.topup_credits ?? 0)
        }
      } catch {
        // Non-critical: fall back to defaults if fetch fails
      }
    }

    // Log credit transaction. Org rows carry the workspace/org pair and
    // `credit_type: 'org'` — never a personal-shaped debit row for money that
    // didn't move personally (the personal-history views filter on this; P15
    // joins on it). `balance_after: 0` matches the RPC's own org-row
    // convention (migration 351 omits it → column default) — the personal
    // balance did not move, and the workspace budget lives in
    // workspace_budgets, not here.
    await CreditsService.logTransaction({
      // The ledger row belongs to whoever's money moved: the payer account
      // under a deployment payer (its transactions page is the instance
      // owner's audit trail; the requester's shows nothing — their balance
      // did not move), the requester otherwise.
      userId: debitUserId,
      amount: -pricing.creditCost,
      creditType,
      // org_usage (a 351 CHECK value, prepared for exactly these rows) so
      // org usage is distinguishable from personal usage by source as well
      // as by the pair — P15's reporting convention starts here.
      source: ws ? "org_usage" : "usage",
      description: dep
        ? `Job ${jobId}: ${modelIdentifier} (on behalf of ${userId})`
        : `Job ${jobId}: ${modelIdentifier}`,
      jobId,
      balanceAfter,
      ...(ws ? { workspaceId: ws.workspaceId, orgId: ws.orgId } : {}),
    })

    // Successful reserve = the only place balances DECREASE — fire the
    // auto-recharge check (best-effort, never blocks). Third-party-app
    // attributed operations are excluded via skipAutoRecharge. WHICH account
    // may be recharged (none for a workspace payer; the payer account, and
    // only for in-app work, for a deployment payer) is autoRechargeTargetFor's
    // invariant, not a call-site decision.
    const rechargeTarget = autoRechargeTargetFor(userId, options?.billingContext)
    if (!options?.skipAutoRecharge && rechargeTarget) {
      void attemptAutoRecharge(rechargeTarget)
    }
    return { usageLogId: usageLogId as string, creditsReserved: pricing.creditCost, watermark }
  }

  /** {@link trySettleManagedCredits}, also handing back the log the same read found (a routed settle decides from it). */
  static async trySettleManagedCreditsOrReadLog(usageLogId: string): Promise<{ managed: true } | { managed: false; log: SettledLogRead | null }> {
    if (creditsDisabled() || usageLogId === "self-hosted-skip") return { managed: false, log: null }
    const requester = await settlementRequester(usageLogId)
    try { return await trySettleManagedJobOrReadLog(usageLogId) }
    finally { await invalidateRequesterBalance(requester); void deliverExternalWalletSettlements(usageLogId) }
  }

  /** Detect opt-in settlement before callers reprice or overwrite actual costs. */
  static async trySettleManagedCredits(usageLogId: string): Promise<boolean> {
    if (creditsDisabled() || usageLogId === "self-hosted-skip") return false
    const requester = await settlementRequester(usageLogId)
    try { return await trySettleManagedJob(usageLogId) }
    finally { await invalidateRequesterBalance(requester); void deliverExternalWalletSettlements(usageLogId) }
  }

  /**
   * Settle managed jobs from their saved decision; legacy rows retain the
   * existing commit RPC. Deployment-payer allowance invalidation wraps both.
   *
   * `collectOverHold: true` (metered LLM settles only) settles through
   * `commit_credits_metered` and returns its {@link CommitOutcome}; without it
   * the RPC and its payload are exactly the pre-metered `commit_credits` call.
   */
  static async commitCredits(
    usageLogId: string,
    actualCredits?: number,
    opts?: { collectOverHold?: boolean; routedJobId?: string },
  ): Promise<CommitOutcome | void> {
    if (creditsDisabled() || usageLogId === "self-hosted-skip") return
    const requester = await settlementRequester(usageLogId)
    try {
      const read = await trySettleManagedJobOrReadLog(usageLogId)
      if (read.managed) return
      if (opts?.collectOverHold) return await CreditsService.settleCommitMetered(usageLogId, actualCredits, opts.routedJobId)
      // A job of an agent-started editor run (ee/billing/agent-run-cap.ts): a
      // plain commit given an actual above its hold would take the rest from a
      // workspace budget or a deployment allowance, so it is sent the hold. Read
      // from the managed check's own read of the log (no read of its own).
      const plain = read.log?.agentRun && actualCredits !== undefined ? capAtHold(read.log.credits_used, actualCredits) : null
      if (plain?.kind === "hold-unknown") {
        console.error(`[credits] commit of an agent-started run's usage log ${usageLogId}: its hold could not be read — row left reserved for retry`)
        return
      }
      await CreditsService.settleCommit(usageLogId, plain?.kind === "capped" ? plain.charge : actualCredits)
      if (plain?.kind === "capped") await recordAgentRunOverHold(usageLogId, { asked: plain.asked, hold: plain.hold, charged: plain.charge })
    } finally {
      await invalidateRequesterBalance(requester)
      void deliverExternalWalletSettlements(usageLogId)
    }
  }

  /**
   * The metered settle (migration 551): charges the ACTUAL, collecting any
   * overrun beyond the hold from the payer's available balance; what cannot
   * be collected is logged as an `uncollected_overrun` anomaly by the RPC.
   *
   * There is deliberately NO TS fallback. Flipping the row to committed, or
   * retrying through plain `commit_credits` (which records an actual above the
   * hold and moves no pool), would silently under-collect. A failed RPC leaves
   * the row `reserved` and loud — billing-04/H22's trade — and returns
   * undefined. Who settles it then: a sync metered job is left non-terminal by
   * its caller, and the reconcile sync sweep (`sweepStaleSyncJob`, after the
   * kind's threshold) retries the settle every tick — at the actual the
   * row's ledger records (R59), the hold whole only when that cannot be
   * priced — bumping `reconcile_attempts`; at `METERED_SWEEP_MAX_ATTEMPTS` (5) it
   * charges the hold through plain `commit_credits` (actual = hold), confirms
   * it by re-reading the log, and files an app report (D10). A billed metered
   * hold is never refunded by the sweep; an unbilled one is.
   */
  private static async settleCommitMetered(
    usageLogId: string,
    actualCredits?: number,
    routedJobId?: string,
  ): Promise<CommitOutcome | undefined> {
    // A covered step (lib/covered-step.ts) collects nothing over its 0 hold:
    // its pack paid. The ONE place an overrun can be collected, so the ONE
    // place the mark is read for it. A failed read leaves the row reserved
    // and loud, as a failed RPC does — never a collect it may not make.
    const { data: log, error: logError } = await supabase.from("usage_logs").select("metadata, credits_used").eq("id", usageLogId).maybeSingle()
    if (logError) {
      console.error(`[credits] the metered settle could not read usage log ${usageLogId} — row left reserved for retry:`, logError.message)
      return undefined
    }
    const row = log as { metadata?: unknown; credits_used?: unknown } | null
    const covered = coveredMarkOf(row?.metadata)
    if (covered && !routedJobId) {
      await CreditsService.settleCommit(usageLogId, 0)
      return { charged: 0, collectedOverHold: 0, shortfall: 0 }
    }
    // A job of an agent-started editor run (ee/billing/agent-run-cap.ts) is
    // never charged more than its hold: read from the same row, here for the
    // same reason as the cover. A run's hold whose size cannot be read is left
    // reserved and loud, never settled at a figure that may collect over it.
    const run = covered ? null : chargeForSettle(row, actualCredits)
    if (run?.kind === "hold-unknown") {
      console.error(`[credits] the metered settle of an agent-started run's usage log ${usageLogId} could not read its hold — row left reserved for retry`)
      return undefined
    }
    const charge = run?.charge
    // billing-payer-ok: the RPC reads the payer from the usage_logs row (mig 551 → 351/382/434 branches) — this wrapper relays the log id; there is no TS fallback
    const { data, error } = await supabase.rpc(routedJobId ? "commit_video_route_credits" : "commit_credits_metered", {
      ...(routedJobId ? { p_job_id: routedJobId } : {}),
      p_usage_log_id: usageLogId,
      p_actual_credits: covered ? 0 : charge,
    })
    if (error) {
      console.error(
        `[credits] commit_credits_metered RPC failed for usage log ${usageLogId} — row left reserved for RPC retry:`,
        error.message,
      )
      return undefined
    }
    const receipt = data as Record<string, unknown> | null
    const charged = receipt?.charged
    const collected = receipt?.collected_over_hold
    const shortfall = receipt?.shortfall
    if (!Number.isInteger(charged) || !Number.isInteger(collected) || !Number.isInteger(shortfall)) {
      console.error(
        `[credits] commit_credits_metered returned no settle receipt for usage log ${usageLogId}:`,
        JSON.stringify(data),
      )
      return undefined
    }
    if (run?.kind === "capped") await recordAgentRunOverHold(usageLogId, { asked: run.asked, hold: run.hold, charged: charged as number })
    return {
      charged: charged as number,
      collectedOverHold: collected as number,
      shortfall: shortfall as number,
    }
  }

  private static async settleCommit(
    usageLogId: string,
    actualCredits?: number
  ): Promise<void> {

    // Try RPC first
    // billing-payer-ok: the RPC reads the payer from the usage_logs row (mig 351) — this wrapper relays the log id; the TS fallback below REFUSES workspace-payer rows (billing-04/H22)
    const { error: rpcError } = await supabase.rpc("commit_credits", {
      p_usage_log_id: usageLogId,
      p_actual_credits: actualCredits,
    })

    if (!rpcError) return

    // Fallback: manual commit. Update the canonical `status` column (the same
    // column the SQL `commit_credits`/`refund_credits` functions use), guarded
    // by status='reserved' so a concurrent commit/refund can't double-fire.
    console.warn("[credits] commit_credits RPC failed, using fallback:", rpcError.message)

    // PAYER-AWARE (billing-04/H22): a workspace-paid row may NOT be settled
    // here — flipping it to committed without moving the workspace budget's
    // reserved → spent would strand the class's headroom with nothing able
    // to reconcile it (refund refuses non-reserved rows). Leave it reserved
    // and loud; a later retry of the RPC is the only correct settlement.
    const { data: payerRow, error: payerError } = await supabase
      .from("usage_logs")
      .select("workspace_id, metadata, on_behalf_of, credits_used")
      .eq("id", usageLogId)
      .maybeSingle()
    // An unread payer is not a personal payer: the row may be workspace-paid,
    // external-wallet or allowance-enforced, where this flip would mark it
    // committed without moving the budget behind it — the strand the checks
    // below refuse (billing-04/H22). Unreadable or missing: left reserved and
    // loud for a later RPC retry, exactly as those refusals.
    if (payerError || !payerRow) {
      console.error(
        `[credits] commit fallback REFUSED for usage log ${usageLogId}: its payer could not be read (${payerError?.message ?? "no row"}) — row left reserved for RPC retry`,
      )
      return
    }
    if (payerRow?.workspace_id || payerRow?.metadata?.external_wallet === true) {
      console.error(
        `[credits] commit fallback REFUSED for workspace-paid usage log ${usageLogId} — row left reserved for RPC retry`,
      )
      return
    }

    // ALLOWANCE-AWARE (Track A): the deployment analogue of the case above, and
    // it strands quota the same way. An enforced reservation lives in TWO
    // places — the payer's pools and `deployment_user_allowances.reserved_
    // credits` — and only `commit_credits` moves the second (382:689). Flipping
    // the status here would settle the money and leave the requester's reserved
    // credits held forever: both SQL settlers key on `status = 'reserved'`, and
    // `commitReservedCreditsForJob`/`refundReservedCreditsForJob` only ever
    // fetch reserved rows, so nothing in the codebase could release it
    // afterwards — the sole repair being a manual correction grant from the
    // billing account. Left `reserved`, ONE later `commit_credits(id)` still
    // heals money and allowance together: a recoverable strand, which is the
    // trade billing-04/H22 already made above.
    // "First Remake on us" (684): a hold that drew on the cover is settled by
    // the RPC alone (it gives the unused part back to the cover and counts
    // what the cover paid); left reserved here, the RPC retry heals it.
    if (Number((payerRow?.metadata as Record<string, unknown> | null)?.from_cover ?? 0) > 0) {
      console.error(`[credits] commit fallback REFUSED for a first-Remake covered usage log ${usageLogId} — row left reserved for RPC retry`)
      return
    }
    if (holdsEnforcedAllowance(payerRow)) {
      console.error(
        `[credits] commit fallback REFUSED for allowance-enforced usage log ${usageLogId} — row left reserved for RPC retry`,
      )
      return
    }

    // The fallback refunds no surplus, so what the payer was charged is the
    // whole hold: `credits_charged` says so (the RPC writes it; a fallback
    // that left it NULL made the row read as never charged).
    const hold = (payerRow as { credits_used?: unknown } | null)?.credits_used
    const { error } = await supabase
      .from("usage_logs")
      .update({ status: "committed", ...(typeof hold === "number" ? { credits_charged: hold } : {}) })
      .eq("id", usageLogId)
      .eq("status", "reserved")

    if (error) {
      console.error("[credits] Failed to commit credits:", error)
    }
  }

  /**
   * Refund reserved credits after job failure
   * Updates usage_log status to 'refunded' and restores credits
   *
   * Same Track A wrapper as {@link commitCredits}, and the case that matters
   * most: a refund gives the requester's allowance back for free (the ledger
   * is reserved/spent, not derived from log status), so a stale sidebar here
   * shows a user less than they have and can talk them out of a retry.
   */
  static async refundCredits(usageLogId: string): Promise<void> {
    if (creditsDisabled() || usageLogId === "self-hosted-skip") return
    const requester = await settlementRequester(usageLogId)
    try {
      if (await trySettleManagedJob(usageLogId)) return
      await CreditsService.settleRefund(usageLogId)
    } finally {
      await invalidateRequesterBalance(requester)
      void deliverExternalWalletSettlements(usageLogId)
    }
  }

  private static async settleRefund(usageLogId: string): Promise<void> {

    // Try RPC first
    // billing-payer-ok: the RPC reads the payer from the usage_logs row (mig 351) — this wrapper relays the log id; the TS fallback below REFUSES workspace-payer rows (billing-04/H22)
    const { error: rpcError } = await supabase.rpc("refund_credits", {
      p_usage_log_id: usageLogId,
    })

    if (!rpcError) return

    // Fallback: manual refund
    console.warn("[credits] refund_credits RPC failed, using fallback:", rpcError.message)

    // Get the usage log to find credits to refund
    const { data: usageLog, error: logError } = await supabase
      .from("usage_logs")
      .select("user_id, job_id, credits_used, status, metadata, workspace_id, on_behalf_of")
      .eq("id", usageLogId)
      .single()

    if (logError || !usageLog) {
      console.error("[credits] Usage log not found for refund:", usageLogId)
      return
    }

    // PAYER-AWARE (billing-04/H22): a workspace-paid row must NEVER be
    // settled by this fallback. Its metadata carries no from_sub/from_topup
    // by construction, so the zero-split branch below would MINT the class's
    // money into the member's personal topup pool — and flipping the status
    // would strand the workspace's reserved headroom unreconcilably. Leave
    // the row reserved and loud; only the RPC can settle a workspace payer.
    if ((usageLog as { workspace_id?: string | null }).workspace_id || usageLog.metadata?.external_wallet === true) {
      console.error(
        `[credits] refund fallback REFUSED for workspace-paid usage log ${usageLogId} — row left reserved for RPC retry`,
      )
      return
    }
    // "First Remake on us" (684): the cover's share of a hold must go back to
    // the cover, never to the pools — and its zero pool split would send the
    // whole hold to the top-up pool here. Only the RPC refunds such a row.
    if (Number((usageLog.metadata as Record<string, unknown> | null)?.from_cover ?? 0) > 0) {
      console.error(`[credits] refund fallback REFUSED for a first-Remake covered usage log ${usageLogId} — row left reserved for RPC retry`)
      return
    }

    // ALLOWANCE-AWARE (Track A): the worst case of the whole fallback. The
    // requester's `reserved_credits` was bumped by `reserve_credits` and only
    // `refund_credits` releases it (382:855). This fallback restores the
    // PAYER's pools correctly and never touches the ledger — so a job that
    // failed and was fully refunded would still have consumed the requester's
    // quota, permanently: the status is now 'refunded', both SQL settlers
    // require 'reserved', and nothing anywhere recomputes
    // `deployment_user_allowances.reserved_credits`. Every recurrence subtracts
    // again. Leave it reserved and loud instead; `refund_credits(id)` on a
    // later retry releases money and quota in one transaction.
    if (holdsEnforcedAllowance(usageLog as { metadata?: unknown; on_behalf_of?: string | null })) {
      console.error(
        `[credits] refund fallback REFUSED for allowance-enforced usage log ${usageLogId} — row left reserved for RPC retry`,
      )
      return
    }

    // Only `reserved` rows are eligible to refund. Already-committed or
    // already-refunded rows must not be touched (mirrors the SQL function's
    // `WHERE id = ? AND status = 'reserved'` guard).
    if (usageLog.status !== "reserved") {
      console.warn(`[credits] Skipping refund — usage log ${usageLogId} status is "${usageLog.status}"`)
      return
    }

    // Atomic claim: flip status reserved → refunded conditionally. If two
    // callers race here, exactly one matches a row; the other gets `null` and
    // returns without touching balances. Done BEFORE any credit restoration
    // so the balance mutation is gated behind a single-winner mutex.
    const { data: claimed, error: claimError } = await supabase
      .from("usage_logs")
      .update({ status: "refunded" })
      .eq("id", usageLogId)
      .eq("status", "reserved")
      .select("id")
      .maybeSingle()

    if (claimError) {
      console.error("[credits] Failed to claim refund slot:", usageLogId, claimError.message)
      return
    }
    if (!claimed) {
      console.warn("[credits] Refund slot already claimed (concurrent caller):", usageLogId)
      return
    }

    // Past this point we are the sole refunder; safe to restore balances.
    const meta = usageLog.metadata as Record<string, unknown> | null
    const fromSub = (meta?.from_sub as number) ?? 0
    const fromTopup = (meta?.from_topup as number) ?? 0

    // Restore subscription credits if any were deducted from that pool
    if (fromSub > 0) {
      const { error: subError } = await supabase.rpc("add_subscription_credits", {
        p_user_id: usageLog.user_id,
        p_credits: fromSub,
      })
      if (subError) {
        console.error("[credits] add_subscription_credits RPC failed for refund:", usageLogId, subError.message)
      }
    }

    // Restore topup credits if any were deducted from that pool
    if (fromTopup > 0) {
      const { error: topupError } = await supabase.rpc("add_topup_credits", {
        p_user_id: usageLog.user_id,
        p_credits: fromTopup,
      })
      if (topupError) {
        console.error("[credits] add_topup_credits RPC failed for refund:", usageLogId, topupError.message)
      }
    }

    // Fallback: if metadata didn't record pool split, restore all to topup
    if (fromSub === 0 && fromTopup === 0 && usageLog.credits_used > 0) {
      const { error: fallbackError } = await supabase.rpc("add_topup_credits", {
        p_user_id: usageLog.user_id,
        p_credits: usageLog.credits_used,
      })
      if (fallbackError) {
        console.error("[credits] Fallback add_topup_credits RPC failed:", usageLogId, fallbackError.message)
      }
    }

    // Determine creditType for transaction log based on which pool was dominant
    const refundCreditType: "subscription" | "topup" =
      fromSub > 0 && fromTopup === 0 ? "subscription" : "topup"

    // The refund line names the job — a metered SIDE hold's log carries none
    // (554: it is no reservation OF the job), so its row in llm_side_holds does.
    let refundJobId: string | undefined = usageLog.job_id ?? undefined
    if (!refundJobId && (usageLog.metadata as Record<string, unknown> | null)?.reservation_mode === "side") {
      const { data: side } = await supabase.from("llm_side_holds" as "assets").select("job_id").eq("usage_log_id", usageLogId).maybeSingle()
      const sideJob = (side as { job_id?: unknown } | null)?.job_id
      if (typeof sideJob === "string") refundJobId = sideJob
    }
    await CreditsService.logTransaction({
      userId: usageLog.user_id,
      amount: usageLog.credits_used,
      creditType: refundCreditType,
      source: "refund",
      description: "Refund for failed job",
      jobId: refundJobId,
      balanceAfter: 0,
    })
  }

  /**
   * Check if user is within their storage limit.
   * Returns allowed: true for self-hosted mode.
   */
  static async checkStorageLimit(userId: string): Promise<StorageLimitResult> {
    if (creditsDisabled()) {
      return { allowed: true, usedBytes: 0, limitBytes: Number.MAX_SAFE_INTEGER }
    }

    const { data: profile, error } = await supabase
      .from("profiles")
      .select("tier, subscription_tier, lifetime_topup_credits, storage_used_bytes, storage_limit_bytes")
      .eq("id", userId)
      .single()

    if (error || !profile) {
      return { allowed: false, error: "User profile not found", usedBytes: 0, limitBytes: 0 }
    }

    return CreditsService.checkStorageLimitWithProfile(profile as unknown as StorageProfile)
  }

  /**
   * Check storage limit using a pre-fetched profile (avoids extra DB query).
   * The profile must include: storage_used_bytes, storage_limit_bytes.
   */
  static checkStorageLimitWithProfile(profile: StorageProfile): StorageLimitResult {
    if (creditsDisabled()) {
      return { allowed: true, usedBytes: 0, limitBytes: Number.MAX_SAFE_INTEGER }
    }

    const usedBytes = profile.storage_used_bytes ?? 0
    const tier = effectiveTierOf(profile)
    const dbLimit = profile.storage_limit_bytes ?? 0
    const tierLimit = TIER_STORAGE_LIMITS[tier] ?? TIER_STORAGE_LIMITS.free
    // Use tier-based limit when DB has no value or the stale 500MB default (524288000)
    const limitBytes = dbLimit > 0 && dbLimit !== 524288000 ? dbLimit : tierLimit

    if (usedBytes >= limitBytes) {
      const usedGB = (usedBytes / (1024 * 1024 * 1024)).toFixed(1)
      const limitGB = (limitBytes / (1024 * 1024 * 1024)).toFixed(1)
      return {
        allowed: false,
        error: storageLimitMessage(usedGB, limitGB),
        usedBytes,
        limitBytes,
      }
    }

    return { allowed: true, usedBytes, limitBytes }
  }

  /**
   * Get user's current balance and tier info
   */
  static async getBalance(userId: string): Promise<UserBalance> {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select(`
        ${BALANCE_FIGURE_COLUMNS},
        tier,
        subscription_tier,
        lifetime_topup_credits,
        daily_spent_credits,
        last_daily_reset,
        current_period_end
      `)
      .eq("id", userId)
      .single()

    if (error || !profile) {
      // Return default values if profile not found
      return {
        total: 0,
        subscription: 0,
        topup: 0,
        dailySpent: 0,
        dailyLimit: null,
        monthlyAllocation: 0,
        tier: "free",
        effectiveTier: "free",
        features: {},
        periodEnd: null,
        appCreditsAllowance: 0,
      }
    }

    // SPLIT deliberately (do not merge back into one variable):
    //  - storedTier gates the subscriptions/Stripe self-heal branch below and
    //    is what gets WRITTEN into subscriptions.tier — "payg" must never
    //    reach that table, and effective-gating would fire pointless Stripe
    //    lookups on every payg balance poll.
    //  - effectiveTier drives entitlement display: tier_config lookup and
    //    the daily-limit branch (payg's row has NULL = uncapped).
    const storedTier = resolveStoredTier({
      tier: profile.tier ?? null,
      subscription_tier: profile.subscription_tier ?? null,
    })
    const effectiveTier = effectiveTierOf(profile)

    // Get tier configuration (cached)
    const tierConfig = await getTierConfig(effectiveTier)

    // For free tier, use FREE_TIER_RESTRICTIONS.dailyCreditCap
    const dailyLimit = effectiveTier === "free"
      ? FREE_TIER_RESTRICTIONS.dailyCreditCap
      : (tierConfig.daily_credit_limit ?? null)

    // Reset daily spent if it's a new UTC day (otherwise stale value shows in UI)
    const dailySpent = await getEffectiveDailySpent(
      userId,
      profile.daily_spent_credits ?? 0,
      profile.last_daily_reset as string | null
    )

    // Read current_period_end: DB first, then Stripe API as self-healing fallback
    let periodEnd: string | null = profile.current_period_end ?? null
    if (storedTier !== "free") {
      const { data: sub } = await supabase
        .from("subscriptions")
        .select("current_period_end, stripe_subscription_id")
        .eq("user_id", userId)
        .eq("status", "active")
        .order("current_period_end", { ascending: false })
        .limit(1)
        .single()
      if (sub?.current_period_end) {
        periodEnd = sub.current_period_end
      }

      // Self-heal: if period end is stale (past), fetch directly from Stripe
      const isPast = !periodEnd || new Date(periodEnd).getTime() < Date.now()
      if (isPast && hasCredits()) {
        try {
          const { data: custRow } = await supabase
            .from("stripe_customers")
            .select("stripe_customer_id")
            .eq("user_id", userId)
            .single()
          if (custRow?.stripe_customer_id) {
            // Refreshes only a subscription this account was granted; never
            // creates a row or marks an ungranted one active (subscription-self-heal.ts).
            const { syncGrantedSubscriptionFromStripe } = await import("./subscription-self-heal.js")
            const synced = await syncGrantedSubscriptionFromStripe({
              userId,
              stripeCustomerId: custRow.stripe_customer_id,
              tierFor: () => storedTier,
            })
            if (synced.outcome === "synced") {
              periodEnd = synced.periodEnd
              await supabase
                .from("profiles")
                .update({ current_period_end: synced.periodEnd })
                .eq("id", userId)
            }
          }
        } catch (err) {
          // Non-critical: log and continue with stale/null periodEnd
          console.warn("[credits] Stripe subscription self-heal failed:", err)
        }
      }
    }

    const own: UserBalance = {
      // Every credit figure comes from here: a cached balance is checked against the same ones.
      ...balanceFiguresOf(profile),
      dailySpent,
      dailyLimit,
      monthlyAllocation: tierConfig.monthly_credits ?? 0,
      tier: storedTier,
      effectiveTier,
      features: (tierConfig.features as Record<string, unknown>) ?? {},
      periodEnd,
    }

    // Under a deployment payer every user runs at the payer account's grade
    // (decided 2026-11-08, lib/deployment-payer.ts `payerCoverage`). So the PLAN
    // fields report that grade, with the deployment grade's terms: no daily cap,
    // like every spend site under a payer (`applyOrgEntitlements`). The figures
    // stay the user's own: balance, allocation and period. The Stripe self-heal
    // above ran on the user's own stored tier, and nothing here writes.
    const covered = payerCoverage()
    if (!covered) return own
    const plan = covered.tier === effectiveTier ? tierConfig : await getTierConfig(covered.tier)
    return {
      ...own,
      tier: covered.storedTier,
      effectiveTier: covered.tier,
      features: (plan.features as Record<string, unknown>) ?? {},
      dailyLimit: null,
    }
  }

  /**
   * Quick eligibility check for app runs (free-tier users only).
   * Returns null if eligible, or an error object if blocked.
   * Paid/topped-up users always pass.
   */
  static async checkAppRunEligibility(userId: string): Promise<{
    allowed: boolean
    error?: string
    appCreditsAllowance?: number
  }> {
    if (creditsDisabled()) return { allowed: true }
    // Under a deployment payer the run is the deployment's prepaid work. The
    // app-credit allowance economy is off there, whatever the payer account's
    // grade, exactly as at the spend sites (`applyOrgEntitlements`' deployment
    // branch: `appAllowance: false`). Every user there is stored on the free
    // tier, so asking their own row would refuse every app run on the instance
    // (decided 2026-11-08).
    if (payerCoverage()) return { allowed: true }

    const { data: profile } = await supabase
      .from("profiles")
      .select("tier, subscription_tier, lifetime_topup_credits, topup_credits, app_credits_allowance")
      .eq("id", userId)
      .single()

    if (!profile) return { allowed: true } // fail open — per-node check will catch

    const userTier = effectiveTierOf(profile as unknown as { tier: string | null; subscription_tier: string | null; lifetime_topup_credits: number })
    if (userTier !== "free") return { allowed: true }

    const topup = (profile.topup_credits as number) ?? 0
    if (topup > 0) return { allowed: true }

    const allowance = (profile.app_credits_allowance as number) ?? 0
    if (allowance <= 0) {
      return {
        allowed: false,
        error: "You need app credits to run this app. Earn them by running flows in the editor, or upgrade your plan.",
        appCreditsAllowance: allowance,
      }
    }

    return { allowed: true, appCreditsAllowance: allowance }
  }

  /**
   * Does the payer's spendable balance cover `credits`? The same pools the
   * reservation reads: the payer's profile (a deployment payer's row, else the
   * requester's), the subscription pool plus the top-up pool, the top-up pool
   * excluded on a web surface for a pay-as-you-go account (`webFreeMode`).
   * A workspace payer is never refused here: its personal pools are not what
   * pays, and the headroom is the reserve RPC's atomic job. A profile that
   * cannot be read passes (the per-node reservation refuses, as
   * `checkAppRunEligibility` does). With credits disabled it passes.
   * A refusal on a web surface's free pool says so (`subscriptionRequired`,
   * as `checkRunSetCredits` does): `balance` is then that pool alone, the case
   * the credit guard answers with the subscription ask rather than a balance.
   * A deployment payer's refusal carries NO balance (`payerPool`): the pool is
   * the operator's, and a caller that is never handed it cannot state it to the
   * requester (`checkRunSetCredits` withholds it as `available: null`, the
   * credit guard as `DEPLOYMENT_OUT_OF_CREDITS`).
   */
  static async checkBalanceCovers(
    userId: string,
    credits: number,
    billingContext?: BillingContext,
    webFreeMode?: boolean,
  ): Promise<{ ok: true } | { ok: false; balance: number; subscriptionRequired?: true } | { ok: false; payerPool: true }> {
    if (creditsDisabled()) return { ok: true }

    const { data: profile } = await supabase
      .from("profiles")
      .select("tier, subscription_tier, lifetime_topup_credits, subscription_credits, topup_credits")
      .eq("id", payerProfileId(userId, billingContext))
      .single()
    if (!profile) return { ok: true }

    const gates = spendGates(
      effectiveTierOf(profile as unknown as { tier: string | null; subscription_tier: string | null; lifetime_topup_credits: number }),
      { webFreeMode, billingContext },
    )
    if (!gates.personalBalance) return { ok: true }

    const balance = ((profile.subscription_credits as number | null) ?? 0) + (gates.webFree ? 0 : ((profile.topup_credits as number | null) ?? 0))
    if (balance >= credits) return { ok: true }
    if (billingContext?.payer === "deployment") return { ok: false, payerPool: true }
    return { ok: false, balance, ...(gates.webFree ? { subscriptionRequired: true as const } : {}) }
  }

  /**
   * Get credit cost for a specific model — the single PUBLIC lookup
   * (`GET /v1/credits/model-cost`). A speech `:per-100-chars` row is refused
   * while length pricing is off, exactly as an id priced nowhere is: the
   * reservation seams read `getModelCreditBaseCost` and are not affected.
   */
  /**
   * What `reserveCredits` will hold for `modelIdentifier` with this override
   * (`pricingWithOverride`, the reservation's own pricing): a metered hold's
   * figure, a route's computed price, or the id's charged price. For a lane
   * that must know the hold before it is made (an agent-started editor run's
   * job, claimed against its quote first: editor-agent/run-job-binding.ts).
   */
  static async reservationCredits(modelIdentifier: string, creditOverride: number | undefined): Promise<number> {
    return (await pricingWithOverride(modelIdentifier, creditOverride)).creditCost
  }

  static async getModelCreditCost(modelIdentifier: string): Promise<number> {
    const prompt = writerQuote(modelIdentifier)
    if (prompt !== undefined) return prompt
    if (!speechUnitRowServed(modelIdentifier)) throw new PriceNotConfiguredError(modelIdentifier)
    const pricing = await getModelCreditCostFromDB(modelIdentifier)
    return pricing.creditCost
  }

  /**
   * What a run of this workflow will be charged, reading node data for
   * variable-cost nodes. Mirrors the frontend getModelIdentifier() logic for
   * composite model identifiers, and prices every node the way its
   * reservation will: `model_pricing` over `STATIC_CREDIT_COSTS`, marked up
   * once per node (`getChargedPriceTable`).
   */
  static async estimateWorkflowCredits(
    nodes: ReadonlyArray<EstimateNode>,
    /** The workflow's edges, when the caller has them. Some prices are a GRAPH
     *  fact (does an edge feed add-captions a timed caption source?). Without
     *  edges the estimator assumes the pricier answer — never under-quote. */
    rawEdges?: ReadonlyArray<EstimateEdge>,
    options?: WorkflowEstimateOptions,
  ): Promise<number> {
    // A saved graph, as a plain run reads it: a saved run-only field (a stale
    // use-case continuation) is dropped, as the engine drops it.
    return estimateRunGraphCredits(asSavedGraph(nodes), rawEdges, options)
  }

  /**
   * The same estimate at `STATIC_CREDIT_COSTS`' base prices, with no database
   * read and no markup. Nothing a user sees should quote it — it pins which
   * identifier each node is estimated at. Prices `nodes` as the graph a run
   * EXECUTES (its overrides, a use-case continuation included, already merged).
   */
  static estimateWorkflowBaseCredits(
    nodes: ReadonlyArray<EstimateNode>,
    edges?: ReadonlyArray<EstimateEdge>,
    options?: WorkflowEstimateOptions & { readonly editPlanPerMinute?: boolean },
  ): number {
    return sumWorkflowEstimate(nodes, edges, staticBasePrices(options?.editPlanPerMinute), options)
  }

  /**
   * The listing (`estimateWorkflowListingCredits`) at `STATIC_CREDIT_COSTS`'
   * base prices, with no database read, no markup and no UGC seam. Nothing a
   * user sees quotes it: it pins which identifier each node is listed at.
   */
  static estimateWorkflowBaseListing(
    nodes: ReadonlyArray<EstimateNode>,
    edges: ReadonlyArray<EstimateEdge> | undefined,
    publishType: ListingPublishType,
    options?: BaseListingOptions & { readonly editPlanPerMinute?: boolean },
  ): AppListingEstimate {
    return CreditsService.estimateWorkflowListingAt(staticBasePrices(options?.editPlanPerMinute), nodes, edges, publishType, options)
  }

  /**
   * The listing at a given price table, with no database read and no UGC
   * seam: the same rules as `estimateWorkflowListingCredits`, each node
   * charged by `prices`. A built-in template's stored price is this at the
   * hosted deployment's charged prices (`template-card-prices.ts`).
   */
  static estimateWorkflowListingAt(
    prices: ChargedPriceTable,
    nodes: ReadonlyArray<EstimateNode>,
    edges: ReadonlyArray<EstimateEdge> | undefined,
    publishType: ListingPublishType,
    options?: BaseListingOptions,
    /** Told each priced node's parts, by the part it is summed into. */
    onNode?: ListingTally,
  ): AppListingEstimate {
    const { nodes: graph, edges: wires } = asListedGraph(nodes, edges)
    const flags = usecaseExpandFlags(options)
    const openValues = listingOpenValues(options, graph)
    const split = atOnce(listingEstimate(graph, wires ?? [], prices, publishType, undefined, options?.speechTextCaps, options?.replaceableMediaNodeIds, openValues, itemInputsOf(publishType, options?.exposedListNodeIds, openValues, graph, wires ?? []), flags, undefined, onNode))
    return listingHoldsMeteredEstimate(graph, wires, flags, undefined) ? { ...split, estimate: true } : split
  }

  /**
   * The run estimate (`estimateWorkflowBaseCredits`) at a given price table,
   * with no database read and no UGC seam, told each priced node's figure:
   * what a check holds a listing priced at that table to, step by step.
   * Prices `nodes` as the graph a run EXECUTES (its overrides already merged).
   */
  static estimateWorkflowCreditsAt(
    prices: ChargedPriceTable,
    nodes: ReadonlyArray<EstimateNode>,
    edges: ReadonlyArray<EstimateEdge> | undefined,
    options?: WorkflowEstimateOptions,
    onNode?: NodeTally,
  ): number {
    return sumWorkflowEstimate(nodes, edges, prices, options, undefined, onNode)
  }
}

/** A listing's tally: one priced node's fixed and per-minute credits, in the part they are summed into, and its runs. */
export type ListingTally = (nodeId: string, part: "preview" | "final", fixed: number, perMinute: number, runs?: ListedRuns) => void

/** How often a listing counts a node as run, and what the dearest of those runs costs. */
export interface ListedRuns {
  readonly count: number
  readonly dearest: number
  /** What they cost together where none of them is on a row that its user leaves blank. */
  readonly noneBlank: number
}

/**
 * The nodes whose value a listing's app user types with no domain the range
 * can enumerate (decided 2026-11-12): the caller's set, else the app's exposed
 * free-text and unbounded-number inputs (`listingOpenValueNodeIds`, from its
 * settings) and every exposed text input (`speechTextCaps`' nodes, the ones a
 * caller without the settings still has). A length a mapping from one of them
 * decides is listed as open, as a replaced recording is listed with no length.
 */
function listingOpenValues(
  options: { readonly openValueNodeIds?: ReadonlySet<string>; readonly speechTextCaps?: ExposedTextCaps; readonly snapshotSettings?: Record<string, unknown> | null } | undefined,
  nodes: ReadonlyArray<EstimateNode>,
): ReadonlySet<string> {
  if (options?.openValueNodeIds) return options.openValueNodeIds
  const typed = Object.keys(options?.speechTextCaps ?? {}).map((key) => key.slice(0, key.lastIndexOf(":")))
  return new Set([...listingOpenValueNodeIds(options?.snapshotSettings, nodes), ...typed])
}

/**
 * The inputs a listing names the price of one more item of: the Lists its user fills, and in an app the texts they type
 * that fill one, a line at a time (`textsThatFillLists`). A template has none: its cloner edits the workflow itself.
 */
function itemInputsOf(
  publishType: ListingPublishType,
  exposedListNodeIds: ReadonlySet<string> | undefined,
  openValueNodeIds: ReadonlySet<string>,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
): ReadonlySet<string> | undefined {
  const texts = publishType === "app" ? textsThatFillLists(openValueNodeIds, nodes, edges) : new Set<string>()
  return texts.size > 0 ? new Set([...(exposedListNodeIds ?? []), ...texts]) : exposedListNodeIds
}

/** The Lists among such inputs, or the texts. */
const itemInputsOfType = (type: "list" | "text-prompt", nodes: ReadonlyArray<EstimateNode>, itemInputIds: ReadonlySet<string> | undefined): ReadonlySet<string> | undefined =>
  itemInputIds && new Set(nodes.flatMap((n) => (n.id && n.type === type && itemInputIds.has(n.id) ? [n.id] : [])))

/** What a listing priced without the database is given (`estimateWorkflowListingAt`). */
type BaseListingOptions = {
  readonly replaceableMediaNodeIds?: ReadonlySet<string>
  /** The nodes whose value the app's user types with no enumerable domain; absent: read off `speechTextCaps` (`listingOpenValues`). */
  readonly openValueNodeIds?: ReadonlySet<string>
  readonly exposedListNodeIds?: ReadonlySet<string>
  readonly speechTextCaps?: ExposedTextCaps
  /** A general user may use Speaker Map (`ListingEstimateOptions.multicam`):
   *  a use-case node lists on every recording it reads and its Master audio.
   *  Absent: its first recording only. */
  readonly multicam?: boolean
  /** A general user's Speaker Frames answer (`ListingEstimateOptions.framesWithheld`):
   *  an `auto` framing source lists as the even split. Absent: following faces. */
  readonly framesWithheld?: boolean
}

/**
 * What a workflow estimate quotes. A RUN estimate (the default) quotes what
 * one run executes, so the preview stop rule leaves out what a Preview render
 * gates. A WHOLE-GRAPH estimate (`scope: "whole-graph"`) counts every node,
 * whatever the stop rule's flag says (decided 2026-10-05): it is a listing's
 * preview part (`estimateWorkflowListingCredits`, which stores the figure at
 * publish).
 */
export type WorkflowEstimateOptions = {
  scope?: "run" | "whole-graph"
  /** EVERY exposed text input of a published app, "<nodeId>:<field>" → its
   *  character limit, or null when it has none (built at publish from the
   *  presentation items). A limit caps the ceiling an unknown speech text is
   *  priced at; an exposed field without one makes a node's stored text UNKNOWN
   *  (it is a placeholder the app user replaces); an absent key means the field
   *  is not exposed and a literal text is priced exactly. Never shrinks a
   *  literal, unexposed text. */
  speechTextCaps?: ExposedTextCaps
  /** A run of a SUBSET (Render final, a continued run): price only these
   *  nodes. The rest of the graph is still the context a price reads (a
   *  wired setting, a caption source, the stop rule's closure). */
  runNodeIds?: ReadonlySet<string>
  /** Use-case nodes of the run priced by the caller, not by their chain: one
   *  that resumes a failed attempt (lib/use-case/resume-credits.ts). Their
   *  chain and fee stay out of the sum; they still run, so every price that
   *  reads the run set reads them as running. */
  pricedElsewhereNodeIds?: ReadonlySet<string>
  /** The run's viewer may use Speaker Map (`usecaseMulticamAvailable`): a
   *  use-case node is priced on every recording it reads and its Master audio,
   *  as the run reads them. Absent: its first recording only, as before
   *  multicam (decided 2026-10-19). */
  multicam?: boolean
  /** Speaker Frames is withheld from the run's viewer (`usecaseViewerEstimateFor`):
   *  a use-case node's `auto` framing source is priced as its run reads it,
   *  the even split. Absent: available — `auto` priced following faces
   *  (decided 2026-10-20). */
  framesWithheld?: boolean
  /** A run that finalizes Seedance drafts that already exist (decided
   *  2026-11-12): each such finalize is priced exactly, as its gate prices it,
   *  never at the provider's bare row. Absent: priced as before. */
  existingDrafts?: ExistingSeedanceDrafts
  /** A run that goes on from an earlier one: what that run left the nodes this one does not make, which says how often
   *  the steps after them run. Absent: what the graph holds. */
  handedOn?: HandedOn
  /** The inputs of a component that are given (`componentRunOf`), by `ComponentHandle.id`: the workflow that uses
   *  the component fills them before the run starts, with a picture or with words. Absent: what the graph holds. */
  givenInputIds?: ReadonlySet<string>
}

/**
 * The expansion's viewer flags from an estimate's options: only the `true`
 * ones, and none at all (`undefined`) when neither is set — a graph priced
 * for a viewer who reads the node as before is expanded exactly as before.
 */
function usecaseExpandFlags(flags: UseCaseViewerFlags | undefined): UseCaseViewerFlags | undefined {
  if (!flags?.multicam && !flags?.framesWithheld) return undefined
  return { ...(flags.multicam ? { multicam: true } : {}), ...(flags.framesWithheld ? { framesWithheld: true } : {}) }
}

/**
 * A listing in two parts (decided 2026-10-06), for an app, a component and a
 * template alike:
 *
 * - PREVIEW — the WHOLE graph, every node at its saved settings (each render
 *   set to Preview at Preview). The creator's fee applies to this part.
 * - FINAL — each Render final: the render at Final and everything after it,
 *   run outside the app run without the fee. A node after two Preview renders
 *   is counted in each of their finals. An app with no Preview render has
 *   none; a component never stops at a Preview, so its final part is 0.
 *
 * Never under-quote: with the preview stop rule off an app run executes the
 * whole graph at Preview and the fee applies to all of it, and a final never
 * stops at a later Preview; staging and production share one database, so
 * the stored listing cannot follow the flag. With the flag on, a run leaves
 * the tail for its final, and a final stops at a later Preview, so both parts
 * can over-quote (accepted). Revisit when production turns the flag on.
 * Each part is FIXED credits plus credits PER MINUTE of the episode (decided
 * 2026-10-07): a part whose price follows a recording whose length is not
 * known when it is listed (an Edit Plan's planning pass, a tighten's render)
 * lists that part per minute, never at the 180-minute maximum and never at a
 * guessed length. A listing with no such part has 0 per minute and reads
 * exactly as before. A node is counted once per run it makes (`runsGiven`:
 * clips, list items, ideas, repeats), each of several providers at its own price.
 * A recording the app user or a template's cloner replaces has no known
 * length, whatever sample the creator saved (review F2, decided 2026-10-07):
 * its length-dependent parts list per minute.
 *
 * Stored and priced by `lib/app-listing-price.ts`.
 */
export interface AppListingEstimate {
  /** The preview part's fixed credits. */
  readonly preview: number
  /** The final part's fixed credits. */
  readonly final: number
  /** The preview part's credits per minute of the episode (0 when none). */
  readonly previewPerMinute: number
  /** The final part's credits per minute of the episode (0 when none). */
  readonly finalPerMinute: number
  /** The preview part's credits per item beyond the creator's saved count, for
   *  a List the app's user fills (decided 2026-10-07), or per line of a text of
   *  theirs that fills one (absent when none). A part per minute that a further
   *  item adds is folded in at 180 minutes. */
  readonly previewPerItem?: number
  /** The final part's credits per further item (absent when none). */
  readonly finalPerItem?: number
  /** The listing holds a metered LLM call's ESTIMATE (Task 12, R47): charged its
   *  actual usage, so it is shown `≈N`. Absent for a fixed price, and always
   *  under the tier-pricing rollback. Stored as `estimated_credits_is_estimate`. */
  readonly estimate?: true
}

/**
 * Does a listing hold a metered estimate — a metered LLM call's (Task 12, R47)
 * or a Topaz video upscale's hold (charged the units it uses)? A node of
 * the graph — of a use-case node's built chain, as the listing prices it — that
 * makes a metered call (`meteredLlmKeyOfNode`, as it runs: a wired Settings
 * input may set its model), or a UGC part flagged one. Never under the
 * rollback. A node the UGC part prices is read through that part's flag.
 */
function listingHoldsMeteredEstimate(
  graph: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  flags: UseCaseViewerFlags | undefined,
  ugc: { skip: (node: EstimateNode) => boolean; perNode: ReadonlyMap<string, NodeEstimate> } | undefined,
): boolean {
  if ([...(ugc?.perNode.values() ?? [])].some((line) => line.estimate)) return true
  const uc = expandUseCaseNodes(graph, edges ?? [], flags)
  const nodes = uc.expanded ? uc.nodes : graph
  const wires = uc.expanded ? uc.edges : edges
  return nodes.some((n) => !ugc?.skip(n) && (
    meteredLlmKeyOfNode(withWiredSettings(n, nodes, wires)) !== null ||
    componentHoldsMeteredEstimate(n) ||
    // A Topaz video upscale is metered too: quoted at its hold, charged the units it uses.
    // A Nodaro Video Upscale is priced by the clip's length, which a listing cannot read.
    // A Topaz Rhea upscale is priced by the clip's length too.
    (n.type === "video-upscale" && (isTopazVideoUpscaleNode(n) || isNodaroVideoUpscaleNode(n) || isTopazRheaVideoUpscaleNode(n)))
  ))
}

/** What is being listed: an app, a component (never stops at a Preview), or a template. */
export type ListingPublishType = "app" | "component" | "template"

/** `STATIC_CREDIT_COSTS` as a price table: the base prices, unmarked. */
const STATIC_BASE_PRICES: ChargedPriceTable = {
  base: (identifier) => {
    // A metered LLM key (while metered pricing is on): its typical-usage
    // estimate, unmarked — what the charged table lists before the markup.
    const metered = meteredLlmIdOf(identifier)
    if (metered) return meteredLlmListedBase(metered)
    return rateCompositeBase(identifier, (id) => STATIC_CREDIT_COSTS[id]) ?? STATIC_CREDIT_COSTS[identifier]
  },
  charge: (_identifier, baseCredits) => baseCredits,
}

/** The price table of a run that has these inputs filled before it starts too. */
const withGivenPictures = (prices: ChargedPriceTable, inputs: ReadonlySet<string> | undefined): ChargedPriceTable =>
  inputs?.size ? { ...prices, givenPictureIds: new Set([...(prices.givenPictureIds ?? []), ...inputs]) } : prices

/** The price table of a listing whose user writes the rows of these Lists: in an app they fill in every one it was saved with. */
const withWrittenLists = (prices: ChargedPriceTable, lists: ReadonlySet<string> | undefined, publishType: ListingPublishType): ChargedPriceTable =>
  ({ ...(publishType === "app" ? withGivenPictures(prices, lists) : prices), writtenListIds: lists })

/** The static base prices, charged per started minute for Edit Plan when asked. */
const staticBasePrices = (editPlanPerMinute: boolean | undefined): ChargedPriceTable =>
  editPlanPerMinute ? { ...STATIC_BASE_PRICES, editPlanPerMinute: true } : STATIC_BASE_PRICES

/**
 * A SAVED graph as a plain run reads it: its saved run-only fields (a use-case
 * node's continuation, set only by a run's own override) dropped — the shared
 * funnel (`withRunOverrides`, no overrides), the engine's rule. Every entry
 * that prices a saved graph reads it through this; the run-graph pricers
 * (`estimateRunGraphCredits`, `estimateRunSetCredits`, the base estimate) are
 * handed the run's graph with its overrides already merged.
 */
function asSavedGraph(nodes: ReadonlyArray<EstimateNode>): EstimateNode[] {
  return withRunOverrides(nodes as ReadonlyArray<EstimateNode & { id: string }>, undefined)
}

/**
 * A saved graph as its listing reads it ({@link asSavedGraph}). One written through the API can hold what no run reads:
 * a wire that names no node at one of its ends is none, and a model that is no name, models or sizes that are no list, or
 * a repeat that is no number, is not set.
 */
function asListedGraph(savedNodes: ReadonlyArray<EstimateNode>, savedEdges: ReadonlyArray<EstimateEdge> | undefined) {
  const isOdd = ([field, value]: readonly [string, unknown]) => {
    if (field === "provider" || field === "llmModel") return typeof value !== "string"
    if (field === "providers" || field === "variants") return !Array.isArray(value)
    return field === "repeatCount" && Number.isNaN(Number(value))
  }
  const nodes = asSavedGraph(savedNodes).map((n) => {
    const settings = Object.entries(n.data ?? {})
    return settings.some(isOdd) ? { ...n, data: Object.fromEntries(settings.filter((setting) => !isOdd(setting))) } : n
  })
  return { nodes, edges: savedEdges?.filter((e) => typeof e.source === "string" && typeof e.target === "string") }
}

/**
 * How the runs of an app start from its saved graph: a length, a size or a shape its user is not offered moves to one
 * they are, on the app's page and by the server alike (`offeredAppSettings`).
 */
function appRunsOf(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge> | undefined, settings: Record<string, unknown> | null | undefined): AppRuns {
  const { valuesOfEach, leftAlone } = offeredAppSettings({ nodes: listingGateNodes(nodes), wires: listingGateEdges(edges ?? []), settings })
  return { nodesOf: (values) => withRunValues(nodes, valuesOfEach(values)), leftAlone }
}

/** The run estimate of the graph a run EXECUTES (overrides merged): `estimateWorkflowCredits`' core. */
async function estimateRunGraphCredits(
  nodes: ReadonlyArray<EstimateNode>,
  rawEdges: ReadonlyArray<EstimateEdge> | undefined,
  options: WorkflowEstimateOptions | undefined,
  /** Told each priced node's figure (the detailed estimate's tally). */
  onNode?: NodeTally,
): Promise<number> {
  return (await estimateRunGraphFigures(nodes, rawEdges, options, onNode)).credits
}

/** A run's two figures: the price every surface quotes, and what the run holds (its balance check's figure). */
export interface RunFigures {
  readonly credits: number
  /** The price, with each UGC part at what it holds while its clips render (`holdParts`). */
  readonly hold: number
}

/** `estimateRunGraphCredits`, with what the run holds beside its price. */
async function estimateRunGraphFigures(
  nodes: ReadonlyArray<EstimateNode>,
  rawEdges: ReadonlyArray<EstimateEdge> | undefined,
  options: WorkflowEstimateOptions | undefined,
  onNode?: NodeTally,
): Promise<RunFigures> {
  // Priced on the graph the run executes: a Teleport pair passes on exactly
  // what entered it (@nodaro/render-rules teleport-bypass.ts).
  const edges = rawEdges && bypassTeleports(nodes, withNamedHandles(rawEdges))
  // Without a credit system nothing is charged, so there is no price table
  // to read: the figure stays the static one these editions always showed.
  // With one, the uploaded reference clips of a Seedance reference-video
  // run are probed (cached per URL), as its reservation probes them.
  const rerunIds = runRerunIds(nodes, options?.runNodeIds)
  const prices = hasCredits()
    ? await withExistingSeedanceDrafts(await withLengthPricedUploads(await getChargedPriceTable(), nodes, edges, undefined, rerunIds), nodes, edges, rerunIds, options?.existingDrafts)
    : STATIC_BASE_PRICES
  // UGC graphs (Cloud only): the clip model and length live in the plugin, so the UGC part is priced through
  // its seam (spec 6.8). The UGC nodes, and the nodes downstream of UGC Clip that the seam's figure already
  // counts as its fixed lines, stay out of the per-node sum; they stay IN the graph the sum reads, so the
  // preview stop rule still sees every wire.
  // A run of a subset prices only the UGC parts of the nodes it executes.
  const ugc = await ugcPartOf(nodes, edges, options?.runNodeIds, undefined, undefined, () => {
    const { nodeRuns } = runsGiven(nodes, edges, rerunIds, options?.givenInputIds, options?.handedOn)
    return (n) => runsOfNode(n, nodeRuns)
  })
  if (onNode) for (const [id, figure] of ugc?.perNode ?? []) onNode(id, figure.credits, figure.estimate)
  const rest = sumWorkflowEstimate(nodes, edges, prices, options, ugc?.skip, onNode)
  return { credits: rest + (ugc?.credits ?? 0), hold: rest + (ugc?.hold ?? 0) }
}

/** The nodes a priced run executes: its run set, else every node that is not frozen (`sumWorkflowEstimate`'s reading). */
function runRerunIds(nodes: ReadonlyArray<EstimateNode>, runNodeIds: ReadonlySet<string> | undefined): ReadonlySet<string> {
  return runNodeIds ?? new Set(nodes.flatMap((n) => (n.id && !isFrozenNode(n) ? [n.id] : [])))
}

/**
 * The price table with the exact finalize price of every Seedance draft the
 * run finalizes without making it (decided 2026-11-12): a run that only
 * finalizes a draft that already exists is priced as its finalize's gate
 * prices that draft (`existingDrafts.priceOf`, the caller's — it knows the
 * user), never at the provider's bare row. A draft the gate refuses is left
 * out: the run refuses it too, and the finalize is priced as before.
 */
async function withExistingSeedanceDrafts(
  prices: ChargedPriceTable,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  existing: ExistingSeedanceDrafts | undefined,
): Promise<ChargedPriceTable> {
  if (!existing || !edges) return prices
  const options = { stateTaskIdOf: existing.stateTaskIdOf }
  // Each draft at each size it is finalized at (one node may finish it at 1080p, another at 4K).
  const asked = new Map(nodes.flatMap((n) => {
    const quote = seedanceFinalizeDraftQuoteOf(n, nodes, edges, rerunIds, options)
    return quote?.kind === "existing" ? [[existingDraftPriceKey(quote.taskId, quote.resolution), quote] as const] : []
  }))
  const priced = await Promise.all([...asked].map(async ([key, { taskId, resolution }]) => [key, await existing.priceOf(taskId, resolution)] as const))
  const credits = new Map(priced.flatMap(([key, c]) => (c === undefined ? [] : [[key, c] as const])))
  return { ...prices, seedanceDrafts: { ...options, credits } }
}

/** A detailed estimate's tally: one priced node's credits, and whether they are a metered estimate. */
export type NodeTally = (nodeId: string, credits: number, estimate: boolean) => void

/** One node's line in a detailed estimate. */
export interface NodeEstimate {
  readonly credits: number
  /** A metered LLM call's estimate (charged its actual usage after the run): shown `≈`. */
  readonly estimate: boolean
}

/**
 * A workflow estimate with its lines (Task 12, spec §8.5): the total
 * (`credits`, always `estimateWorkflowCredits`' figure — the same sum, told
 * each line as it adds it), whether ANY line is a metered LLM estimate
 * (`estimate`, the `≈` every surface shows), and each priced node's figure by
 * id (`perNode`; a use-case node's chain by its steps' ids, its fee under its
 * own id). The total is the metered estimates plus the fixed prices — never a
 * hold or a ceiling. Under the rollback nothing is an estimate.
 */
export interface DetailedWorkflowEstimate {
  readonly credits: number
  readonly estimate: boolean
  readonly perNode: Record<string, NodeEstimate>
}

/** A tally that adds each line to `perNode` (a node priced twice — two runs, two providers — adds up). */
function detailedTally(): { onNode: NodeTally; perNode: Record<string, NodeEstimate> } {
  const perNode: Record<string, NodeEstimate> = {}
  return {
    perNode,
    onNode: (id, credits, estimate) => {
      const prev = perNode[id]
      perNode[id] = { credits: (prev?.credits ?? 0) + credits, estimate: (prev?.estimate ?? false) || estimate }
    },
  }
}

function sumWorkflowEstimate(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  table: ChargedPriceTable,
  options: WorkflowEstimateOptions | undefined,
  /** Nodes priced elsewhere (the UGC seam): read as part of the graph, never summed. */
  skip?: (node: EstimateNode) => boolean,
  /** Told each priced node's figure, when a detailed estimate is asked for. */
  onNode?: NodeTally,
): number {
  const prices = withGivenPictures(table, options?.givenInputIds)
  // A use-case node is priced as the chain it builds, wired to its real
  // source, plus its fee (decided 2026-10-13): the one expansion every
  // estimator shares. The expanded graph holds no use-case node.
  const uc = expandUseCaseNodes(nodes, edges ?? [], usecaseExpandFlags(options))
  if (uc.expanded) {
    const runSet = options?.runNodeIds
    const opts = runSet ? { ...options, runNodeIds: withUseCaseMembers(runSet, uc.members) } : options
    // A node the caller prices (a resumed attempt): its chain is read, still
    // running, but never summed, and its fee is the caller's too.
    const elsewhere = options?.pricedElsewhereNodeIds
    const elsewhereMembers = new Set([...(elsewhere ?? [])].flatMap((id) => [...(uc.members.get(id) ?? [])]))
    const innerSkip = elsewhereMembers.size > 0 ? (n: EstimateNode) => (!!n.id && elsewhereMembers.has(n.id)) || (skip?.(n) ?? false) : skip
    // Without the caller's wiring, nothing is known to feed a use-case node: the
    // rest of the graph keeps the no-wiring reading (the pricier answer) and
    // each chain is priced on its own wires.
    const inner = new Set([...uc.members.values()].flat())
    const steps = edges
      ? sumWorkflowEstimate(uc.nodes, uc.edges, prices, opts, innerSkip, onNode)
      : sumWorkflowEstimate(uc.nodes.filter((n) => !(n.id && inner.has(n.id))), undefined, prices, opts, innerSkip, onNode) +
        sumWorkflowEstimate(uc.nodes.filter((n) => !!n.id && inner.has(n.id)), uc.edges, prices, opts, innerSkip, onNode)
    const reruns = runSet ?? new Set(nodes.flatMap((n) => (n.id && !isFrozenNode(n) ? [n.id] : [])))
    const fees = uc.fees.filter((f) => (!runSet || runSet.has(f.nodeId)) && !elsewhere?.has(f.nodeId))
    const feeOf = (id: string) => usecaseFeeCredits(prices, id)
    const { nodeRuns } = runsGiven(nodes, edges, reruns, prices.givenPictureIds, options?.handedOn)
    const runsOf = (n: EstimateNode) => runsOfNode(n, nodeRuns)
    // A fee is a fixed price, each one the node's own line (the total adds them one by one).
    if (onNode) for (const f of fees) onNode(f.nodeId, usecaseFeesTotal([f], feeOf, nodes, runsOf), false)
    return steps + usecaseFeesTotal(fees, feeOf, nodes, runsOf)
  }
  // A run stops at a Preview render: what it gates runs only after Render
  // final, so the estimate of this run leaves it out (the stop rule, through
  // its rollout flag — off, nothing is left out). Without edges the closure is
  // unknown, and the estimate keeps every node — never under-quote. A listing
  // estimate never asks the rule: it prices the whole graph.
  const wholeGraph = options?.scope === "whole-graph"
  const previewGated = edges && !wholeGraph
    ? previewStopsWhenEnabled(
        // Every feed the rule follows rides along: Group membership
        // (`parentId`) on the nodes, and the wire's handle and mode on the
        // edges — the same graph the editor's estimate hands it.
        nodes.flatMap((n) => (n.id ? [{ id: n.id, type: n.type, data: n.data, parentId: n.parentId }] : [])),
        edges.flatMap((e) =>
          e.source
            ? [{ source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data: e.data }]
            : [],
        ),
      ).gatedNodeIds
    : new Set<string>()
  const runNodeIds = options?.runNodeIds
  // The nodes the run executes (a frozen node hands on what it holds): a
  // planner among them re-plans, so a render after it follows the episode;
  // one outside them hands on its saved plan, whose length is exact. The
  // editor's estimate passes its executable set the same way.
  const rerunIds = runNodeIds ?? new Set(nodes.flatMap((n) => (n.id && !isFrozenNode(n) ? [n.id] : [])))
  return sumEstimatedNodes(nodes, edges, prices, (node) => {
    if (runNodeIds && !(node.id && runNodeIds.has(node.id))) return false
    if (node.id && previewGated.has(node.id)) return false
    return !skip?.(node)
  }, rerunIds, options?.speechTextCaps, onNode, options?.handedOn)
}

/** One run's fee of a use-case node, at its pricing row (the static figure when it is priced nowhere): the one lookup every quote reads. */
export function usecaseFeeCredits(prices: ChargedPriceTable, creditId: string): number {
  return chargedCredits(prices, creditId) ?? USE_CASE_FEE_STATIC_CREDITS
}

/** A frozen node (`data.skipped`) does not run: it hands on what it holds. */
const isFrozenNode = (n: EstimateNode): boolean => (n.data as { skipped?: unknown } | undefined)?.skipped === true

/**
 * The run estimate of the nodes `include` keeps: each node once per run it
 * makes (`runsGiven`: a clips plan's clips, a List's items, a Content Ideas'
 * ideas and other Each wires, times the Repeat count), each of several
 * providers at its own price, an Apply EDL render at the minutes it will
 * render (`graphPricingUnits`). The same rules the listing reads
 * (`sumListingParts`) and the editor's estimate reads, so a run estimate is
 * the listing at the 180-minute cap and the editor's figure for the same
 * graph (decided 2026-10-07).
 */
function sumEstimatedNodes(
  nodes: ReadonlyArray<EstimateNode>,
  /** Undefined when the caller has no wiring: a price that is a graph fact assumes the pricier answer. */
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  include: (node: EstimateNode) => boolean,
  /** The nodes the priced run executes (see `sumWorkflowEstimate`). */
  rerunIds: ReadonlySet<string>,
  /** The app's exposed text inputs, when the caller has them (see `WorkflowEstimateOptions.speechTextCaps`). */
  speechTextCaps?: ExposedTextCaps,
  /** Told each priced node's figure (`estimateWorkflowCreditsDetailed`). */
  onNode?: NodeTally,
  /** What an earlier run left the nodes this one does not make (see `WorkflowEstimateOptions.handedOn`). */
  handedOn?: HandedOn,
): number {
  const counted = runsGiven(nodes, edges, rerunIds, prices.givenPictureIds, handedOn)
  const wires = runWireReadersOf(nodes, edges, rerunIds, counted)
  const unitsOf: UnitsOf = (n, wired) => graphPricingUnits(n, nodes, wired, rerunIds, wires.measuredSec)
  const showing = lengthsShowing(nodes, (shown) => {
    const read = runWireReadersOf(shown, edges, rerunIds, counted)
    return { nodes: shown, read, unitsOf: (n, wired) => graphPricingUnits(n, shown, wired, rerunIds, read.measuredSec) }
  })
  return nodes.reduce((sum, node) => {
    if (!include(node)) return sum
    const runs = runsOfNode(node, wires.nodeRuns)
    if (runs === 0) return sum
    const credits = sumOfRuns(pricedRuns(node, runs, nodes, edges, prices, speechTextCaps, unitsOf, wires, rerunIds, showing))
    // Its line is an estimate when the node is priced at a metered call — as
    // it runs: a wired Settings input may set the model, never the type — or
    // is a Component whose published price holds one (`componentHoldsMeteredEstimate`).
    onNode?.(node.id ?? node.type, credits, meteredLlmKeyOfNode(withWiredSettings(node, nodes, edges)) !== null || componentHoldsMeteredEstimate(node))
    return sum + credits
  }, 0)
}

/**
 * A Component node whose published price holds a metered LLM call's estimate:
 * the flag the editor stores beside the price it read from the component's
 * listing (`estimatedCreditsIsEstimate`, the listing's R47 flag) — its inner
 * LLM call is charged its actual usage, so the line is `≈`. Only while metered
 * pricing is on (the gate the listing's flag is served under,
 * `listingEstimateFlag`).
 */
function componentHoldsMeteredEstimate(node: EstimateNode): boolean {
  return node.type === "component" && (node.data as { estimatedCreditsIsEstimate?: unknown } | undefined)?.estimatedCreditsIsEstimate === true && llmMeteredPricing()
}

/** The units a node is priced by (`graphPricingUnits`), with these wires into it: a run whose list is blank has no wire there. */
type UnitsOf = (node: EstimateNode, edges: ReadonlyArray<EstimateEdge> | undefined) => number

/** How the lengths of a graph are read whose cards show other takes than they do. */
interface ShownLengths {
  readonly nodes: ReadonlyArray<EstimateNode>
  readonly read: Pick<RunWireReaders, "sec" | "measuredSec" | "knownSec" | "fps" | "trimFps">
  readonly unitsOf: UnitsOf
}
/** By the takes that a group of runs gets (`RunGroup.takes`). */
type LengthsShowing = (takes: ReadonlyMap<string, number>) => ShownLengths

/** The most such graphs of one estimate. Past them the runs are priced on the longest takes of all. */
const GRAPHS_SHOWN_AT_MOST = 64

function lengthsShowing(nodes: ReadonlyArray<EstimateNode>, readOf: (shown: ReadonlyArray<EstimateNode>) => ShownLengths): LengthsShowing {
  const made = new Map<string, ShownLengths>()
  let longest: ShownLengths | undefined
  return (takes) => {
    const key = [...takes].join(" ")
    const known = made.get(key)
    if (known) return known
    if (made.size >= GRAPHS_SHOWN_AT_MOST) return (longest ??= readOf(showingTakes(nodes, longestTakes(nodes))))
    const shown = readOf(showingTakes(nodes, takes))
    made.set(key, shown)
    return shown
  }
}

/** So many runs of a node, each at the same price. */
interface PricedRuns {
  readonly runs: number
  readonly credits: number
}

const sumOfRuns = (priced: readonly PricedRuns[]): number => priced.reduce((sum, { runs, credits }) => sum + runs * credits, 0)

/**
 * All `runs` of a node: those that get the same inputs at the price of one of them,
 * times how many they are (`pricesOfRuns`). A run whose row of a list is blank has no
 * wire there, and a setting that a list fills in is the run's own. One that its model
 * refuses is never charged; where it refuses them all, so is the node.
 */
function pricedRuns(
  node: EstimateNode,
  runs: number,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  speechTextCaps: ExposedTextCaps | undefined,
  unitsOf: UnitsOf,
  wires: RunWireReaders,
  rerunIds: ReadonlySet<string>,
  /** The graph for a run that gets another take than the one a card shows. */
  showing: LengthsShowing,
  /** What every run of a video starts from, whatever its row brings. */
  start?: VideoRunStart,
): readonly PricedRuns[] {
  const { id } = node
  const startingFrom = (from: VideoRunStart | undefined): RunWireReaders["videoRuns"] => (asked) => (asked === id && from ? { ...wires.videoRuns(id)!, start: from } : wires.videoRuns(asked))
  const pictures = id === undefined || !edges ? undefined : picturesByRow({ ...node, id }, { ...imageGraphOf(id, nodes, edges, rerunIds, wires.itemsOnWire), walks: wires.walks }, wires.valueOnWire)
  const sent = id === undefined || !edges || pictures ? undefined : h3PicturesOf(node, nodes, edges, prices, wires, rerunIds)
  const takes = id === undefined || !edges || pictures ? undefined : takesByRow(id, nodes, listingGateEdges(edges), runs, wires.valueOnWire)
  const alike = pictures?.alike ?? ((sent || takes) && ((row: number | undefined) => JSON.stringify([sent?.on(row), takes?.alike(row)])))
  const told = id === undefined || !edges ? [] : wires.groups(id, alike)
  const groups = takes?.on(told) ?? told
  if (id === undefined || !edges || groups.length === 0) {
    return [{ runs, credits: oneRunCredits(node, runs, nodes, edges, prices, speechTextCaps, unitsOf, start ? { ...wires, videoRuns: startingFrom(start) } : wires, rerunIds) }]
  }
  const { provider } = videoNodeAsRun(withWiredSettings(node, nodes, edges)).data ?? {}
  let refusal: unknown
  let isPriced = false
  // The runs that lack the same wires share one graph: what is remembered of a graph is kept by its wires.
  const wiresOf: WiresMade = { places: new Map(), byLack: new Map() }
  const credits = pricesOfRuns(groups, provider, (group) => {
    const run = asRunOf(group, node, edges, wiresOf)
    const row = pictures?.rowOf(group.row)
    const shown = group.takes && showing(group.takes)
    const ofGroup: RunWireReaders = {
      ...wires,
      ...(shown && { sec: shown.read.sec, measuredSec: shown.read.measuredSec, knownSec: shown.read.knownSec, fps: shown.read.fps, trimFps: shown.read.trimFps }),
      ...(row !== undefined && { inRun: (wire) => wires.valueOnWire(wire, row) }),
      ...(sent && { h3Pictures: group.rest ? sent.atMost : sent.on(group.row) }),
      ...(group.sent && { picturesSent: (asked: string | undefined, ofRow?: number) => (asked === id ? group.sent : wires.picturesSent(asked, ofRow)) }),
      videoRuns: startingFrom(start ?? group.start),
    }
    try {
      const price = oneRunCredits(run.node, runs, shown?.nodes ?? nodes, run.edges, prices, speechTextCaps, shown?.unitsOf ?? unitsOf, ofGroup, rerunIds)
      isPriced = true
      return price
    } catch (err) {
      refusal = err
      return refusedIsFree(err) ?? 0
    }
  }, wires.tries)
  if (!isPriced && refusal !== undefined) throw refusal
  return groups.map((group, i) => ({ runs: group.runs, credits: credits[i]! }))
}

/** The graph around an image node, as its pictures are counted. */
const imageGraphOf = (nodeId: string, nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>, rerunIds: ReadonlySet<string> | undefined, itemsOnWire: GraphRuns["itemsOnWire"]): ImageRunGraph =>
  ({ nodeId, nodes: listingGateNodes(nodes), edges: listingGateEdges(edges), rerunIds, itemsOnWire })

/** The graphs made of one node's for its runs, by the wires each lacks. `places`: a number for each such wire. */
interface WiresMade {
  readonly places: Map<EstimateEdge, number>
  readonly byLack: Map<string, ReadonlyArray<EstimateEdge>>
}

/** A node and the wires into it as the runs of a group have them. The last is what was made for the node's other groups. */
function asRunOf({ empty, settings }: RunGroup, node: EstimateNode, edges: ReadonlyArray<EstimateEdge>, { places, byLack }: WiresMade): { readonly node: EstimateNode; readonly edges: ReadonlyArray<EstimateEdge> } {
  const fields = Object.keys(settings)
  if (node.id === undefined || (fields.length === 0 && empty.size === 0)) return { node, edges }
  const gone: ReadonlySet<EstimateEdge> = empty
  const filled = new Set(fields.map((field) => `field-${field}`))
  const { fieldMappings, ...data } = node.data ?? {}
  const mapped = Object.entries((fieldMappings ?? {}) as Record<string, unknown>).filter(([field]) => !(field in settings))
  const placeOf = (wire: EstimateEdge): number => {
    const place = places.get(wire) ?? places.size
    places.set(wire, place)
    return place
  }
  const lack = `${[...empty].map(placeOf).sort((a, b) => a - b).join()} ${[...filled].sort().join()}`
  const made = byLack.get(lack)
  const wires = made ?? withoutWires(listingGateEdges(edges), node.id, (edge) => gone.has(edge) || filled.has(edge.targetHandle ?? ""))
  if (!made) {
    gateGraphs.add(wires)
    byLack.set(lack, wires)
  }
  return {
    node: fields.length === 0 ? node : { ...node, data: { ...data, ...settings, ...(mapped.length > 0 && { fieldMappings: Object.fromEntries(mapped) }) } },
    edges: wires,
  }
}

/**
 * One of the runs of a node that makes `runs`: each of several providers at
 * its own price where the run reads them (`providersOfRun`), else the node at
 * its own. The run estimate and the listing both price a node's run through
 * this.
 */
function oneRunCredits(
  node: EstimateNode,
  runs: number,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  speechTextCaps: ExposedTextCaps | undefined,
  unitsOf: UnitsOf,
  /** How a run estimate reads the video on a wire (`runWireReadersOf`). */
  wires: RunWireReaders,
  /** The nodes the priced run executes: a render's price tier reads its graph through them. */
  rerunIds: ReadonlySet<string>,
): number {
  const variants = providersOfRun(node, nodes, edges, runs)?.map((provider) => ({ ...node, data: { ...(node.data ?? {}), provider } })) ?? [node]
  return variants.reduce((t, v) => t + estimateNodeCredits(v, nodes, edges, prices, speechTextCaps, unitsOf, wires, rerunIds), 0)
}

/** The length, in seconds, of the video on a wire when a run is estimated; undefined when not known. */
type WireSecOf = (sourceId: string | undefined) => number | undefined

/** The frame rate of the video on a wire when a run is estimated; undefined when not known (the 30 fps basis). */
type WireFpsOf = (sourceId: string | undefined) => number | undefined

/**
 * The length, in seconds, of the video on a wire into a step whose run
 * measures it (Mask Composite, Video Overlay), with that step's slack on each
 * clip a node makes in the run; undefined when not known (the step's cap).
 */
type MeasuredWireSecOf = (
  sourceId: string | undefined,
  /** The measuring step: its slack and its reading are its row's (`measuringStepReadOptions`), the only way a step reads the walk. */
  step: MeasuringStepId,
  /** What one step's reading adds (Lip Sync: a re-run voice at its earlier take, a minimum; on a per-second model, a recording at its decoded length). */
  extra?: Pick<MeasuredWireLengthOptions, "voiceTakeAsMinimum" | "decodedAudioLength">,
) => number | undefined

/** How a run estimate reads what is on a wire: a video's length, its measured length, the length the graph knows and its frame rate, and whether a picture arrives. */
interface RunWireReaders {
  readonly sec: WireSecOf
  readonly measuredSec: MeasuredWireSecOf
  /** Only a length the graph knows (a recording, a take's record): the measured walk's `knownOnly` reading. */
  readonly knownSec: WireSecOf
  readonly fps: WireFpsOf
  /**
   * The rate a Trim's or a Combine Videos' frame trims are quoted at (decided
   * 2026-11-14: the clip's real rate where the graph knows it, else no frames
   * cut): `fps`, except that a listing reads none from a recording the app
   * user replaces — their file's rate is not the sample's.
   */
  readonly trimFps: WireFpsOf
  /**
   * The runs of a Generate Video node (`serverVideoRunsOf`): how many its lists
   * make, and what they start from. A wire whose source holds no picture, and
   * makes none in this run, is no picture. One supplied before the run starts
   * counts: by an app's user, a template's cloner, or the workflow a component
   * runs in.
   */
  readonly videoRuns: GraphRuns["videoRuns"]
  /** The most pictures the runs of a video node send, by the same reading: of the run on a row, or of them all. */
  readonly picturesSent: GraphRuns["picturesSent"]
  /** How often a node runs (`runsOfNode`). */
  readonly nodeRuns: GraphRuns["nodeRuns"]
  /** How many items a wire hands a node that takes them all in one run. */
  readonly itemsOnWire: GraphRuns["itemsOnWire"]
  /** How many runs a wire makes of the node it enters by itself. */
  readonly runsOnWire: GraphRuns["runsOnWire"]
  /** The runs of a node by what they get (`asRunOf`). */
  readonly groups: GraphRuns["groups"]
  readonly valueOnWire: GraphRuns["valueOnWire"]
  /** Of the runs of one group: what a wire gives them, where that tells how many pictures they send. */
  readonly inRun?: ValueInRun
  /** And the pictures each of them sends on MiniMax H3. */
  readonly h3Pictures?: SentPictures
  /** How many ways of setting its nodes this estimate still tries (`pricesOfRuns`). */
  readonly tries: SettingsTries
  /** How far it still reads what the prompts of its runs mention (`promptMentionsByRow`). */
  readonly walks: PromptWalks
}

/** The wire readings of a run estimate, over one graph and one run set. */
function runWireReadersOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  /** The runs of that graph (`runsGiven`). */
  runs: GraphRuns,
  /** A listing's app inputs typed with no enumerable domain (`listingOpenValues`); a run estimate has none. */
  openSourceIds?: ReadonlySet<string>,
  /** A listing's media the app user replaces: no frame trim is read at their sample's rate. */
  replacedMediaIds: ReadonlySet<string> = new Set(),
): RunWireReaders {
  const fps = runWireFpsOf(nodes, edges)
  const trimFps = replacedMediaIds.size === 0 ? fps : runWireFpsOf(withoutReplacedShape(nodes, replacedMediaIds), edges)
  return { tries: triesOfOneEstimate(), walks: walksOfOneEstimate(), sec: runWireLengthOf(nodes, edges, rerunIds), measuredSec: measuredWireLengthOf(nodes, edges, rerunIds, openSourceIds), knownSec: knownWireLengthOf(nodes, edges, rerunIds, openSourceIds), fps, trimFps, ...runs }
}

/**
 * The runs of a graph's nodes (`serverRunsOf`) whose `given` inputs are filled before it starts: a picture in each, words
 * in a prompt saved without any, in a port of a component what the port is for, and in a List a value in every cell of
 * the rows it was saved with. How many of those there are says whether its pictures run a video, each as what its run
 * starts from, or a single one goes where its wire lands.
 */
function runsGiven(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  given: ReadonlySet<string> = new Set(),
  handedOn?: HandedOn,
): GraphRuns {
  const written = new Set<string>()
  const filled = given.size === 0 ? nodes : nodes.map((n) => {
    const data = filledIn(n, given)
    if (!data) return n
    written.add(n.id!)
    return { ...n, data }
  })
  return serverRunsOf(listingGateNodes(written.size === 0 ? nodes : filled), edges && listingGateEdges(edges), rerunIds, (id) => given.has(id) && !written.has(id), undefined, handedOn)
}

/** What a node holds once the run's `given` inputs are filled in, where that is more than one picture on each of its outputs. */
function filledIn({ id, type, data }: EstimateNode, given: ReadonlySet<string>): Record<string, unknown> | undefined {
  if (!id) return undefined
  if (type === "sub-workflow-input" && !given.has(id)) return withPortsFilledIn(id, data, given)
  if (!given.has(id)) return undefined
  if (type === "list") return withEveryCell(data)
  return type === "text-prompt" ? { ...data, text: String(data?.text ?? "").trim() || WRITTEN_IN } : undefined
}

/** A Sub-workflow Input's data with a value in each port that is `given` (`ComponentHandle.id`), beside those the run is known to bring it. Undefined where none is. */
function withPortsFilledIn(id: string, data: Record<string, unknown> | undefined, given: ReadonlySet<string>): Record<string, unknown> | undefined {
  const ports: readonly ({ readonly id?: unknown; readonly mediaType?: unknown } | null)[] = Array.isArray(data?.ports) ? data.ports : []
  const filled = ports.flatMap((port) => (port && given.has(`${id}${HANDLE_PORT_SEPARATOR}${port.id}`) ? [[port.id, NOT_WRITTEN_YET[String(port.mediaType)] ?? WRITTEN_IN] as const] : []))
  if (filled.length === 0) return undefined
  return { ...data, __injectedPortValues: { ...Object.fromEntries(filled), ...(data?.__injectedPortValues as Record<string, unknown> | undefined) } }
}

/** How often a node runs, by its graph's `nodeRuns`: as often as its Repeat says where the wires into it are not known. */
const runsOfNode = (node: EstimateNode, nodeRuns: GraphRuns["nodeRuns"]): number => nodeRuns(node.id)?.count ?? nodeRepeats(node.type, node.data)

/** A wire as the counter reads one: one that names no source brings nothing. */
const asCounted = (wire: EstimateEdge) => ({ ...wire, source: wire.source ?? "" })

/** A graph whose recordings the app user replaces say nothing of their file's size or rate (`withoutMediaShape`). */
function withoutReplacedShape(nodes: ReadonlyArray<EstimateNode>, replacedMediaIds: ReadonlySet<string>): EstimateNode[] {
  return nodes.map((n) => (n.id && replacedMediaIds.has(n.id) ? { ...n, data: withoutMediaShape(n.data) } : n))
}

/**
 * A run estimate's read of the video a MEASURING step is given
 * (`measuredWireLengthSec`, shared with the editor's quote): a render at its
 * estimated length, a recording at the length its run forwards, a node outside
 * the run at the take it hands on, and a node the run executes at the length
 * it will produce at its settings (a generation at its model's rendered
 * length, an Extend Video at its source plus what it adds, every other
 * producer by its length rule), plus the step's slack once on each clip a
 * node makes on the way. Frozen nodes never count as running. Unknown is `undefined`:
 * the step's cap. The deployment's Generate Video Pro cap is its env's, and a
 * UGC Clip is planned at the longest clip of the models its plugin registered
 * (`registeredUgcClipCeilingSec`; none: the catalog's longest clip).
 */
function measuredWireLengthOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  openSourceIds?: ReadonlySet<string>,
): MeasuredWireSecOf {
  if (!edges) return () => undefined
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const generateVideoProCapSec = generateVideoProCapSecOfEnv()
  const ugcClipCeilingSec = registeredUgcClipCeilingSec()
  const readBy = lengthsReadBy()
  // The step's row last: nothing a caller passes sets a slack or a reading.
  return (sourceId, step, extra) => measuredWireLengthSec(sourceId, gateNodes, gateEdges, rerunIds, { generateVideoProCapSec, ugcClipCeilingSec, openSourceIds, lengthsRead: readBy(step, extra), ...extra, ...measuringStepReadOptions(step) })
}

/** What each way of reading a graph's lengths has read of it so far: a chain of thousands is walked once, not once per step. */
function lengthsReadBy(): (step: MeasuringStepId, extra: Parameters<MeasuredWireSecOf>[2]) => Map<string, number | undefined> {
  const reads = new Map<string, Map<string, number | undefined>>()
  return (step, extra) => {
    const reading = JSON.stringify([step, extra?.voiceTakeAsMinimum, extra?.decodedAudioLength])
    const read = reads.get(reading) ?? new Map<string, number | undefined>()
    reads.set(reading, read)
    return read
  }
}

/** The length the graph KNOWS a wire's clip is (a recording, a take's record), over the same graph as {@link measuredWireLengthOf}; nothing planned. */
function knownWireLengthOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  openSourceIds?: ReadonlySet<string>,
): WireSecOf {
  if (!edges) return () => undefined
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const lengthsRead = new Map<string, number | undefined>()
  return (sourceId) => measuredWireLengthSec(sourceId, gateNodes, gateEdges, rerunIds, { openSourceIds, knownOnly: true, lengthsRead })
}

/**
 * A run estimate's read of a wire's frame rate (`runWireFps`, shared with the
 * editor's estimate): the rate its origin (through teleports, as
 * `runWireLengthSec` reads the length) declares — an upload's `fps`, while it
 * holds a file — carried through Trim, Loop and a Combine Videos whose clips
 * share one rate. Only Video Mask is priced by it (`videoMaskClipSec`, the
 * rule billing charges by); every other step reads seconds only.
 */
function runWireFpsOf(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge> | undefined): WireFpsOf {
  if (!edges) return () => undefined
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const read = new Map<string, number | undefined>()
  return (sourceId) => runWireFps(sourceId, gateNodes, gateEdges, read)
}

/**
 * A run estimate's read of a wire's video length (`runWireLengthSec`, shared
 * with the editor's estimate): a render's output at the render's estimated
 * minutes and a chain of Trim / Loop / Combine Videos / Video SFX at the
 * length each passes on, so a Combine Videos on a render is priced at the
 * render's length, as the listing prices it (decided 2026-10-07). A
 * RECORDING (an upload, a Video URL — `RECORDING_SOURCE_TYPES`) at the length
 * the run forwards from it (`forwardedVideoLengthSec`, the read input-resolver
 * hands Trim / Loop / Combine Videos their charged length with), so the
 * estimate prices an uploaded clip at its real length, not the fallback. Any
 * other source (a generation) is not read here. An audio recording is read
 * at the length its upload recorded (`recordingLengthSec`). Unknown is
 * `undefined`, and each step stands at its own fallback. Every step whose run
 * measures its input reads the measured walk instead (`measuredWireLengthOf`):
 * Mask Composite, Video Overlay, Trim / Loop / Combine Videos, Video SFX,
 * Video Mask, Video Depth, Pitch & Tempo, Dubbing and Topaz Video Upscale;
 * Video Face Mesh and Assemble Narrated Video still read this one.
 */
function runWireLengthOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
): WireSecOf {
  if (!edges) return () => undefined
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const read = new Map<string, number | undefined>()
  return (sourceId) => runWireLengthSec(sourceId, gateNodes, gateEdges, rerunIds, { otherSec: recordedSourceSec }, read)
}

/** A run estimate's own read of a source that is neither a render nor a length-priced step: a recording's length, else none. */
const recordedSourceSec = (origin: { type?: string | null; data?: unknown }): number | undefined =>
  RECORDING_SOURCE_TYPES.has(origin.type ?? "") ? recordingLengthSec(origin) : undefined

/**
 * The wires into `node`, each with the number of CLIPS it hands the node in
 * one run: a Bundle wire (a fan-in) every clip its source hands on
 * (`itemsOnWire`: every run of a fanned-out source, every item of a list),
 * any other wire one. Trim / Loop / Combine Videos / Assemble Narrated Video
 * are priced by these, as the run accumulates every clip into them (decided
 * 2026-10-13) — per wire, by count, never clip by clip, so a price costs the
 * same however many clips a wire stands for.
 */
function fanInClipGroups(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  itemsOnWire: GraphRuns["itemsOnWire"],
): Array<{ readonly edge: EstimateEdge; readonly clips: number }> {
  if (node.id === undefined || !edges) return []
  return edges
    .filter((e) => e.target === node.id)
    .map((e) => ({ edge: e, clips: itemsOnWire(asCounted(e)) }))
}

/**
 * The length of the audio an AI Avatar's run plays (`aiAvatarAudioSourceId`:
 * the last wired `audio`, else the selected node), as the measured walk reads
 * it with the step's slack (`AI_AVATAR_PLANNED_CLIP_SLACK_SEC`) — the editor's
 * reading — or undefined: not in audio mode, no audio node, or a length
 * nothing knows before the run (the 120-second default, a minimum).
 */
function aiAvatarAudioSecOf(node: EstimateNode, nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge> | undefined, measuredSec: MeasuredWireSecOf): number | undefined {
  if (!aiAvatarPlaysAudio(node.data)) return undefined
  const source = aiAvatarAudioSourceId(node, nodes, edges)
  return source === undefined ? undefined : measuredSec(source, "ai-avatar")
}


/**
 * What the graph says of an image node's pictures, as the estimate reads it:
 * how many are wired, the wired photo's recorded size, the first picture the
 * run sends when the graph makes it certain, and whether a mask is wired.
 * The estimate's one derivation (`estimateNodeCredits` reads it), exported so
 * a test can hold the estimate's id to the id the server run holds for the
 * same graph.
 */
export function imageNodeGraphFacts(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  /** How many values one wire brings one run, by the estimate's own count. */
  itemsOnWire: GraphRuns["itemsOnWire"],
  /** The nodes the run executes: a wired picture one of them makes again has no size yet. */
  rerunIds?: ReadonlySet<string>,
  /** The node with the settings wired into it, as its run reads them (unset: the node as stored). */
  priced: EstimateNode = node,
  /** What a wire gives the one run that is asked about; unset for the run with the most pictures. */
  inRun?: ValueInRun,
  /** What the estimate may still read of its nodes' prompts. */
  walks?: PromptWalks,
): { imageRefsWired?: number; imageInputGraph?: ImageRunGraph; sourceImage?: SourceImageSize; firstSentImage?: SourceImageSize; masked?: boolean } {
  // An image node and its graph: its pictures (Kling Image 4.0: its input items) are counted as its run sends them.
  const imageGraph = edges && node.id ? { ...imageGraphOf(node.id, nodes, edges, rerunIds, itemsOnWire), inRun, walks } : undefined
  return {
    // Counted as the estimate counts them (`wiredImageCount`): the pictures of a wired character, place, group or bundle as the run sends them.
    imageRefsWired: imageGraph && wiredImageCount({ id: imageGraph.nodeId, type: node.type, data: priced.data }, imageGraph),
    imageInputGraph: imageGraph,
    // A masked edit on a model that follows its photo is priced at the photo's size, when its source records it.
    // Neither reader is handed a lookup of stored files' sizes. `firstSentImage` reads no size from the graph's
    // own data (a size a workflow carries is whatever its writer put there), so it is unknown on every estimate
    // made here and an edit on "auto" priced by its source is quoted at the larger size. `sourceImage`, for a
    // masked edit, is still the size the wired node states in its data (the size drawn), as it always was.
    sourceImage: edges && node.id ? wiredImageSize(node.id, nodes, edges) : undefined,
    // The first picture the run sends, when the graph makes it certain: an edit on "auto" that renders its source at its own size is priced by it.
    firstSentImage: edges && node.id ? firstSentImageSize(node.id, priced.data as Record<string, unknown> | undefined, nodes, edges, rerunIds) : undefined,
    masked: node.id ? nodeIsMasked(node.id, node.data, edges) : undefined,
  }
}

/** One node's estimate, priced as a run of it would be (`sumEstimatedNodes`' term). */
function estimateNodeCredits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  speechTextCaps: ExposedTextCaps | undefined,
  unitsOf: UnitsOf,
  wires: RunWireReaders,
  rerunIds: ReadonlySet<string>,
): number {
  const { sec: wireSec, fps: wireFps } = wires
  // The steps whose run measures its input before it reserves (Video SFX, Video
  // Mask, Video Depth, Pitch & Tempo, Dubbing, Topaz): each wire through the
  // measured walk the editor's quote reads, with that step's slack.
  const measuredFor = (type: MeasuredInputStepType): WireSecOf => (sourceId) => wires.measuredSec(sourceId, measuredInputStepId(type, node.data?.provider))
  const nemotronWireSec: WireSecOf = (sourceId) => wires.measuredSec(sourceId, "nemotron", { voiceTakeAsMinimum: NEMOTRON_WIRE_READ_OPTIONS.voiceTakeAsMinimum })
  // A parameter node (Provider, Duration, a picker) is read, never run: no
  // job, no charge. A Provider's data names a model ("veo3_lite"), which the
  // lookups below would otherwise price as a run of that model. The editor's
  // estimate already counts executable nodes only.
  if (PARAMETER_NODE_TYPES.has(node.type)) return 0
  // Its post was moved to the workflow's Calendar step: it runs and publishes nothing.
  if (movedToCalendar({ type: node.type, data: node.data })) return 0
  // A run of a model served only by a route that its route cannot carry (a step the model is not
  // run on, a setting its route request has no field for; lib/route-only-gate.ts): refused here as
  // its hold refuses it, before any pricing below reads the node — by every estimate, a listing's
  // included (it never runs anywhere, so a publish whose saved settings make it is refused, and a
  // choice that makes it is left out).
  const routeOnly = routeOnlyGraphRefusal({ nodes, edges, judge: [node] })
  if (routeOnly) throw routeOnly
  // Nodaro Video Upscale on a clip the graph KNOWS is past its 60-second
  // limit (an upload, a measured Library clip, a take's record): the run is
  // refused before anything is held (`video_too_long`), so no estimate prices
  // it (decided 2026-11-12) — it adds nothing here, as the editor leaves it out
  // of its totals and its pill shows no figure (`nodaroVideoUpscaleRefusesLength`,
  // the one rule all three read). A PLANNED length past it is quoted at the
  // limit by the units below: an upper bound is no proof of a refusal.
  if (node.type === "video-upscale") {
    const runs = withWiredSettings(node, nodes, edges)
    if (isNodaroVideoUpscaleNode(runs) && nodaroVideoUpscaleRefusesLength(videoUpscaleWireSec(node, edges, wires.knownSec))) return 0
  }
  // Gemini Omni Flash 1.2 Extend (decided 2026-11-17): the whole-run quote id
  // of the run on the source the graph knows (`geminiOmniExtendEstimateSource`,
  // the editor's reading: its length, never below what the hold counts, else
  // the whole 10 s window; its size, which caps the tier), priced from its two
  // rows by the rule its hold reads (whole-request-quotes.ts).
  if (node.type === "extend-video") {
    const wired = withWiredSettings(node, nodes, edges ?? [])
    const data = wired.data ?? {}
    // Seedance 2.5 Extend at 4K of a source the graph knows is under 4K: the
    // run is refused before anything is held (decided 2026-11-25), so it is
    // priced nowhere — the rule the editor's estimate reads too.
    if (edges && node.id) {
      const provider = canonicalVideoProvider(String(data.provider ?? EXTEND_VIDEO_DEFAULT_PROVIDER))
      const frame = geminiOmniExtendEstimateSource({ id: node.id }, listingGateNodes(nodes), listingGateEdges(edges), rerunIds).frame
      if (frame && seedanceExtend4kSourceProblem(provider, data.resolution, frame)) return 0
    }
    if (isGeminiOmniExtendProvider(canonicalVideoProvider(String(data.provider ?? EXTEND_VIDEO_DEFAULT_PROVIDER)))) {
      const source = edges && node.id ? geminiOmniExtendEstimateSource({ id: node.id }, listingGateNodes(nodes), listingGateEdges(edges), rerunIds) : {}
      const duration = typeof data.duration === "number" || typeof data.duration === "string" ? data.duration : undefined
      const resolution = geminiOmniExtendResolution(data.resolution, source.frame)
      const credits = chargedCredits(prices, geminiOmniExtendQuoteCreditId({ sourcePictureSec: source.sourcePictureSec, duration, resolution }))
      if (credits !== undefined) return credits
    }
  }
  // Image Overlay is base + 2 per extra platform render — the shared formula,
  // marked up once as a whole, the way its route's creditGuard reserves it.
  if (node.type === "image-overlay") {
    return prices.charge("image-overlay", imageOverlayCredits((node.data?.variants as unknown[] | undefined)))
  }
  // Mask Composite: its one-unit row × one unit per started 5 s of the result
  // (its leading video's length — the foreground's `video` wire, or the
  // `background-video` wire with a pixelate / blur / solid fill — as the measured walk
  // reads it, the editor's own reading; else the 300-second cap: an upper bound
  // on what the run measures). Marked up once as a whole, the way the route's
  // creditGuard and the workflow run reserve it (`unitRateBaseCredits`).
  if (node.type === "mask-composite") {
    const credits = chargedCredits(prices, "mask-composite", maskCompositeUnits(maskCompositeLeadSecOf(node, edges, wires.measuredSec)))
    if (credits !== undefined) return credits
  }
  // Video Overlay that can carry a video layer (`videoOverlayQuotesVideo`, the
  // rule the editor quotes by): the `video-overlay:video` row × one unit per
  // started 5 s of its base (its `video` wire's length as the measured walk
  // reads it, else the 60 s cap — the run measures the base before it
  // reserves). Marked up once as a whole, the way the route's creditGuard and
  // the workflow run reserve it. An image-only node falls through to its flat row.
  if (node.type === "video-overlay") {
    const credits = videoOverlayVideoCredits(node, nodes, edges, prices, wires.measuredSec)
    if (credits !== undefined) return credits
  }
  // Dubbing: its language's per-minute row × the started minutes of the span
  // (the window, else the source's length as the measured walk reads it),
  // marked up once as a whole — what the dubbing route and the workflow run
  // reserve. A span the graph does not tell quotes one minute: the run
  // measures the source before it reserves.
  // (Seed Audio 1.5 dubbing is priced per second of its video, by `getNodeModelIdentifier`.)
  if (node.type === "dubbing" && (node.data as Record<string, unknown> | undefined)?.provider !== SEED_AUDIO_DUBBING_ID) {
    const priced = withWiredSettings(node, nodes, edges)
    const data = priced.data ?? {}
    const credits = chargedCredits(prices, dubbingModelIdentifier(data.targetLanguage), dubbingQuotedMinutes(data, dubbingSourceSecOf(priced, edges, measuredFor("dubbing"))))
    if (credits !== undefined) return credits
  }
  // Trim / Loop / Combine / Assemble Narrated Video are priced per unit of
  // what they make — the same unit count the route and the workflow run
  // charge (lib/video-utility-credits.ts), each unit at the node's own row,
  // marked up once as a whole.
  // Each wire with the clips it hands the node: a Bundle wire from a fanned-out
  // source (List → Trim on Each → Combine on Bundle) hands it every run's clip.
  if (videoUtilityEstimateBody(node) !== undefined) {
    // Trim, Loop and Combine Videos are charged the length their run measures
    // (lib/video-utility-length.ts), so each wire is read by the measured walk
    // the editor's quote reads (`measuredWireLengthSec`: a clip a node makes
    // in the run at its planned length plus the slack, a node outside the run
    // at its take, an upload at its measured length). A clip nothing can size
    // stands at the estimators' 8-second fallback, a minimum. Frame trims at
    // each clip's rate where the graph knows it (`runWireFps`), else none
    // cut: the bound (decided 2026-11-14).
    const clipWires = fanInClipGroups(node, edges, wires.itemsOnWire).map(({ edge: e, clips }) => ({
      sec: MEASURED_VIDEO_UTILITY_JOBS.has(node.type) ? wires.measuredSec(e.source, node.type as VideoUtilityStepType) : wireSec(e.source),
      fps: wires.trimFps(e.source),
      count: clips,
      targetHandle: e.targetHandle,
    }))
    const units = videoUtilityEstimateUnits(node, clipWires)
    const credits = units === undefined ? undefined : chargedCredits(prices, node.type, units)
    if (credits !== undefined) return credits
  }
  const priced = videoNodeAsRun(withWiredSettings(node, nodes, edges))
  if (node.type === "still-to-video") {
    const seconds = audioIsolationWireSecOf(node, edges, (id) => wires.measuredSec(id, "audio-isolation"))
    return stillVideoCredits(chargedCredits(prices, STILL_VIDEO_RATE) ?? 2, priced.data?.resolution, seconds ?? 60)
  }
  // A scrape with AI analysis while metered pricing is on (B5): its fixed
  // scrape plus each requested item's analysis at the analysis model's
  // estimate, marked up once as a whole — what the route holds and then
  // charges at the actual (`reserveFixedPlusLlmCalls`).
  const scrape = meteredScrapeAnalysisOf(priced)
  if (scrape) {
    // An unpriced analysis model throws (R49): never the tier composite below.
    const calls = meteredChargedOrThrow(prices, scrape.key, scrape.items)
    const fixed = chargedCredits(prices, scrape.fixedId)
    if (fixed !== undefined && calls !== undefined) return fixed + calls
  }
  // Text to Speech / Text to Dialogue by length (decided 2026-10-06): the
  // model's :per-100-chars row × started hundreds of the text the run will
  // send, at least 8 units — the id and the units from ONE call, so they can
  // never flip apart. A connected text follows the edge one hop (a literal
  // Text node is exact; an exposed Text input's limit caps it). Undefined
  // while the flag is off: the flat row below, byte for byte.
  const speech = speechEstimate(priced.type, priced.data ?? {}, upstreamSpeechText(priced, nodes, edges ?? [], speechTextCaps ?? {}))
  if (speech) return (chargedCredits(prices, speech.quoteId) ?? chargedCredits(prices, node.type) ?? 0)
  // A choice the node's model is not offered right now (lib/route-choices.ts), made by the request
  // its run sends (its settings, unset ones as its admission fills them, and what is wired into it):
  // refused here as its run's admission refuses it, never priced as if it ran.
  if (prices.routeChoices) {
    const hidden = hiddenRouteChoiceGraphRefusal({ nodes, edges, judge: [node] }, prices.routeChoices)
    if (hidden) throw hidden
  }
  // A listing (an app's or a template's published price): a node that makes a choice hidden right
  // now is priced with the route set aside — the default provider's price, or the route's listed
  // price for its id when the route lists one and it is higher — so a publish is never refused for
  // it, its "up to" never leaves it out, and it lists no less than either way it can run once offered.
  if (prices.listedHiddenChoices && prices.unrouted && hiddenRouteChoiceGraphRefusal({ nodes, edges, judge: [node] }, prices.listedHiddenChoices)) {
    const aside = estimateNodeCredits(node, nodes, edges, prices.unrouted, speechTextCaps, unitsOf, wires, rerunIds)
    const run = routedEstimateRun(node, nodes, edges, prices, rerunIds)
    const id = run ? getNodeModelIdentifier({ ...priced, data: { ...priced.data, provider: run.run.provider } }, {}) : undefined
    const listed = id !== undefined && prices.routes?.(id) === true ? chargedCredits(prices, id) : undefined
    return Math.max(aside, listed ?? 0)
  }
  // Generate Video Pro and Edit Video Pro: the closed form their run reserves with.
  const proRun = videoProEstimateCredits(priced, edges, prices, codeRowBase)
  if (proRun !== undefined) return proRun
  // A model the admin routed: the request its run sends — built from the
  // node's settings by the very builder the workflow run sends
  // (lib/video-run-levers.ts: a Video to Video edit in the edit's shape, an
  // extend with its source, the model a node that names none runs) — priced as
  // its admission holds it: the route's quote (a whole run, never a row's
  // units), the default price where admission keeps it on the default route,
  // or admission's own refusal. A request not concrete yet keeps the listed
  // price. Its reference clips are read as a ROUTED run bills them
  // (`routedRunBillsReferenceVideoSeconds`: not MAGI-2's, priced on its output alone).
  let routedListed = false
  const routedRun = prices.routedNode ? routedEstimateRun(node, nodes, edges, prices, rerunIds) : undefined
  if (prices.routedNode && routedRun) {
    const routedId = getNodeModelIdentifier({ ...priced, data: { ...priced.data, provider: routedRun.run.provider } }, {})
    routedListed = prices.routes?.(routedId) === true
    const routedPrice = routedPriceOfAllItems(prices.routedNode, { ...routedRun, priceId: routedId }, node, edges, wires.itemsOnWire)
    // Some of the requests the run may send are declined by a route that falls back (lib/route-choices.ts):
    // the most of the route's quote and the default price, each as admission would hold it.
    if (routedPrice?.kind === "route" && routedPrice.alsoDefault && prices.unrouted) {
      return Math.max(routedPrice.credits, estimateNodeCredits(node, nodes, edges, prices.unrouted, speechTextCaps, unitsOf, wires, rerunIds))
    }
    if (routedPrice?.kind === "route") return routedPrice.credits
    if (routedPrice?.kind === "default" && prices.unrouted) return estimateNodeCredits(node, nodes, edges, prices.unrouted, speechTextCaps, unitsOf, wires, rerunIds)
    // Listed (no route loaded here to quote): the listed row, with the run's own
    // add-on riding on it, as on the route's quote (a seamless-loop trim).
    const addon = routedPrice?.kind === "listed" ? routedWorkflowVideoAddonBase(routedRun.run.jobType, routedRun.run.levers) : 0
    const listed = addon > 0 ? chargedCredits(prices, routedId) : undefined
    if (listed !== undefined) return listed + prices.charge(routedId, addon)
  }
  // A Seedance run with reference video(s) is billed input + output seconds:
  // priced as the reservation prices it, from the clips' probed lengths (the
  // worst case for a clip the estimate cannot know).
  // A Kling 4.0 HDR run's add-on (its own row on the output seconds), carried
  // on whichever price follows: the reference-video quote or the clip's row,
  // each marked up once with it, as the run holds it.
  const hdrBase = videoHdrEstimateBaseCredits(priced, prices)
  // (A routed model's `-ref` row is a whole-run price: never the per-second formula below.)
  const refVideo = routedListed ? undefined : seedanceRefVideoEstimateCredits(node, nodes, edges, prices, hdrBase)
  if (refVideo !== undefined) return refVideo
  // A Seedance 2.5 HD finalize of a draft this run makes: priced at the length
  // the draft's run reserves for (decided 2026-11-12) — the shared rule the
  // editor's Run total reads. A draft that exists, or none wired: as before.
  const finalize = seedanceDraftFinalizeEstimateCredits(node, nodes, edges, rerunIds, prices)
  if (finalize !== undefined) return finalize
  // Motion Transfer on Wan Animate: never below its flat row for the size (the run's own floor rule).
  const motionFloor = node.type === "motion-transfer" ? motionTransferFloorCredits(node, nodes, edges, prices, unitsOf(node, edges)) : undefined
  if (motionFloor !== undefined) return motionFloor
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = edges && listingGateEdges(edges)
  const videoRuns = node.type === "generate-video" ? wires.videoRuns(node.id) : undefined
  const modelId = getNodeModelIdentifier(priced, {
    renderCreditId: renderEstimateCreditId(priced, gateNodes, gateEdges, rerunIds),
    timedCaptionSourceWired: timedCaptionSourceWired(node, nodes, edges),
    audioSyncSourceCount: audioSyncWiredSourceCount(node, edges),
    editPlan: node.type === "edit-plan" ? { sourceSec: editPlanSourceSecOf(node, nodes, edges), perMinute: prices.editPlanPerMinute === true } : undefined,
    videoSfxSec: node.type === "video-sfx" ? videoSfxClipSecOf(node, edges, measuredFor("video-sfx")) : undefined,
    videoDepthSec: node.type === "video-depth" ? videoDepthClipSecOf(node, nodes, edges, measuredFor("video-depth"), prices) : undefined,
    // Motion Transfer: its `video` wire (the driving video) by the measured walk, with its slack.
    motionTransferSec: node.type === "motion-transfer" ? motionTransferVideoSecOf(node, edges, measuredFor("motion-transfer")) : undefined,
    // Video to Video on HappyHorse Edit / Wan 2.7 VideoEdit: its `video` wire by the wire-length walk, with its slack.
    videoToVideoSec: node.type === "video-to-video" ? videoToVideoClipSecOf(node, edges, measuredFor("video-to-video")) : undefined,
    pitchTempoSec: node.type === "pitch-tempo" ? pitchTempoInputSecOf(node, edges, measuredFor("pitch-tempo")) : undefined,
    // AI Avatar in audio mode: the audio its run plays (`aiAvatarAudioSourceId`) by the measured walk, with its slack.
    aiAvatarAudioSec: node.type === "ai-avatar" ? aiAvatarAudioSecOf(priced, nodes, edges, wires.measuredSec) : undefined,
    // Lip Sync on a model priced by a length bucket: its audio wire as OmniHuman 2.0's is read (graphPricingUnits), an AAC recording at its decoded length.
    lipSyncAudioSec: node.type === "lip-sync"
      ? lipSyncAudioWireSecOf(node, nodes, edges, (sourceId) => wires.measuredSec(sourceId, "lip-sync", LIP_SYNC_AUDIO_WIRE_READ_OPTIONS))
      : undefined,
    // Transcribe and Add Captions on Nemotron 3.5: their wire as the editor reads it, the measured walk with no slack
    // (the hold forgives a second) and a voice made again in the run at its take, a minimum (NEMOTRON_WIRE_READ_OPTIONS).
    transcribeSec: node.type === "transcribe" ? transcribeInputSecOf(node, edges, nemotronWireSec) : undefined,
    addCaptionsVideoSec: node.type === "add-captions" ? addCaptionsVideoSecOf(node, edges, nemotronWireSec) : undefined,
    addCaptionsSourceWired: node.type === "add-captions" ? addCaptionsSourceKnownWired(node, nodes, edges) : undefined,
    videoMaskSec: node.type === "video-mask" ? videoMaskClipSecOf(node, edges, measuredFor("video-mask"), wireFps) : undefined,
    // Video Face Mesh (the Cast Swap engine's quote graph): its `video` wire as a run estimate reads it (not the
    // measured walk: it is not one of the steps moved onto it), priced as Video Mask's (the 30 fps basis).
    videoFaceMeshSec: node.type === "video-face-mesh" ? videoMaskClipSecOf(node, edges, wireSec, wireFps) : undefined,
    videoRefWired: videoRefWired(priced, edges, nodes),
    videoStart: videoRuns?.start,
    framesWithReferences: quotesFramesWithReferences(priced.data?.provider as string | undefined, priced, wires.picturesSent),
    // Audio-to-video (LTX 2.5 Fast): its first audio wire, read as Lip Sync's audio wire is read.
    ...drivingAudioWireOf(priced, edges, (sourceId) => wires.measuredSec(sourceId, "lip-sync", LIP_SYNC_AUDIO_WIRE_READ_OPTIONS)),
    // An image node's pictures, as its run sends them: how many, their graph, the wired photo's size, the first one sent, a mask.
    ...imageNodeGraphFacts(node, nodes, edges, wires.itemsOnWire, rerunIds, priced, wires.inRun, wires.walks),
    // A node unit priced by the inputs it is sent: which of its inputs carry a wire.
    wiredInputs: edges && node.id ? wiredInputIdsOf(edges, node.id) : undefined,
    // Grok Extend: the clip its source made, when the source does not make a new one in this run (else its setting).
    grokExtendSourceResolution: node.type === "extend-video" ? grokExtendWiredSourceResolution(node.id, nodes, edges, rerunIds) : undefined,
    // Nodaro Video Upscale: the mode its run is priced and run in, from what the graph knows of its clip.
    nodaroVideoUpscaleMode: node.type === "video-upscale" && isNodaroVideoUpscaleNode(priced) ? nodaroEstimateMode(node, nodes, edges, rerunIds, (sourceId) => wires.measuredSec(sourceId, "video-upscale:rhea")) : undefined,
  })
  // An LLM Chat node that says how large its call is (`data.expectedUsage`, a plugin's quote graph): that call on
  // the model's primary lane, never below the feature's typical one (each token count floored at it, so the field
  // can only raise a quote). Without it (or invalid): as before.
  if (hdrBase > 0) {
    const clipBase = prices.base(modelId)
    if (clipBase !== undefined) return prices.charge(modelId, quoteBaseCredits(clipBase + hdrBase, unitsOf(node, edges)))
  }
  // MiniMax H3 with reference clips, or with more pictures than come free: what its run holds for them, marked up at its row.
  const h3Base = routedListed || prices.refuses?.(modelId) ? undefined : minimaxH3NodeBaseCredits(priced, nodes, edges, prices, rerunIds, wires)
  if (h3Base !== undefined) return prices.charge(modelId, h3Base)
  const sized = node.type === "llm-chat" ? expectedLlmUsageOf(priced.data) : null
  if (sized) {
    const credits = meteredUsageCredits(prices, modelId, sized, unitsOf(node, edges))
    if (credits !== undefined) return credits
  }
  return (meteredChargedOrThrow(prices, modelId, unitsOf(node, edges)) ?? chargedCredits(prices, node.type) ?? 0)
}

/**
 * The HDR add-on's BASE credits for a Generate Video node an estimate prices
 * (Kling 4.0 with HDR on, decided 2026-11-22): its row
 * (`videoHdrAddonCreditId`) at the node's length and the size it runs at (its
 * resolution, else the model's UI fill). 0 for every other node, an SDR one,
 * or HDR at a size the run refuses.
 */
function videoHdrEstimateBaseCredits(node: EstimateNode, prices: ChargedPriceTable): number {
  if (node.type !== "generate-video") return 0
  const data = node.data ?? {}
  const { provider, duration } = applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined })
  const resolution = (data.resolution as string | undefined) ?? uiResolutionFill(provider)
  const id = videoHdrAddonCreditId(provider, duration, resolution, data.dynamicRange)
  return id === undefined ? 0 : prices.base(id) ?? 0
}

/** The code's row of an id, never an admin's price: where a run reads its rates a second and its flat fees. */
const codeRowBase = (identifier: string): number | undefined => STATIC_CREDIT_COSTS[identifier]

const NO_PICTURES: SentPictures = { startFrame: false, endFrame: false, pictures: 0 }

/** The pictures each run of a node sends on MiniMax H3, which charges for those past the free ones; undefined where none sends more, or no run is on that model. */
function h3PicturesOf(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  { valueOnWire, itemsOnWire, runsOnWire, groups, walks }: RunWireReaders,
  rerunIds: ReadonlySet<string>,
): PicturesByRow | undefined {
  const { id, data } = node
  if (id === undefined) return undefined
  const { provider } = videoNodeAsRun(withWiredSettings(node, nodes, edges)).data ?? {}
  // A model that only the run knows may be this one.
  const models = [provider, ...(getEffectiveProviders(data ?? {}) ?? []), ...groups(id).flatMap(({ settings, rest }) => [...("provider" in settings ? [settings.provider] : []), ...(rest?.settings.provider ?? [])].map((model) => model ?? MINIMAX_H3_ID))]
  if (!models.some((model) => typeof model === "string" && isMinimaxH3Provider(model))) return undefined
  const given = filledIds(prices)
  return minimaxH3PicturesByRow({ ...node, data: { ...data, provider: MINIMAX_H3_ID } }, nodes, listingGateEdges(edges), {
    videoRunsIn: (graph, drawn) => runsGiven(graph, drawn, rerunIds, given).videoRuns,
    wires: { valueOnWire, itemsOnWire, runsOnWire },
    walks,
    rerunIds,
    givenIds: given,
  })
}

/**
 * The BASE credits a video generation node on MiniMax H3 holds beyond its row
 * (`minimaxH3EstimateBaseCredits`): the seconds of its reference clips and the
 * pictures past the free ones, as many as its run sends. Undefined for any
 * other node, and where its row is the whole price.
 */
function minimaxH3NodeBaseCredits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  rerunIds: ReadonlySet<string>,
  wires: RunWireReaders,
): number | undefined {
  if (!edges || !node.id || !isMinimaxH3Provider(node.data?.provider as string | undefined)) return undefined
  const wired = routedEstimateRun(node, nodes, edges, prices, rerunIds)
  if (!wired) return undefined
  return minimaxH3EstimateBaseCredits({
    duration: wired.run.levers.duration,
    resolution: wired.run.levers.resolution,
    ...(wires.h3Pictures ?? h3PicturesOf(node, nodes, edges, prices, wires, rerunIds)?.on(undefined) ?? NO_PICTURES),
    sounds: wired.audioRefCount,
    clipsSec: wired.clipsSec,
    unknownClips: wired.unknownClips,
  }, codeRowBase)
}

/** The largest call an `llm-chat` node's `expectedUsage` may name (tokens): past it, the node is priced as before. */
export const EXPECTED_LLM_USAGE_MAX = { inputTokens: 2_000_000, outputTokens: 131_072 } as const

/**
 * An `llm-chat` node's own expected call size (`data.expectedUsage: { inputTokens, outputTokens }`, the
 * `llmChatEstimateUsage` capability): both positive integers within {@link EXPECTED_LLM_USAGE_MAX}, each floored at
 * the feature's typical call (`LLM_TYPICAL_USAGE["llm-chat"]`: it can only raise a quote); null when it is absent or
 * not that shape (the node is then priced at the feature's typical call, as before).
 */
export function expectedLlmUsageOf(data: unknown): { inputTokens: number; outputTokens: number } | null {
  const u = (data as { expectedUsage?: unknown } | undefined)?.expectedUsage
  if (typeof u !== "object" || u === null) return null
  const { inputTokens, outputTokens } = u as { inputTokens?: unknown; outputTokens?: unknown }
  const ok = (n: unknown, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max
  if (!ok(inputTokens, EXPECTED_LLM_USAGE_MAX.inputTokens) || !ok(outputTokens, EXPECTED_LLM_USAGE_MAX.outputTokens)) return null
  // Floored at the typical call: any caller may write the field into a node, and it may only raise a quote.
  const typical = LLM_TYPICAL_USAGE["llm-chat"]
  return { inputTokens: Math.max(typical.inputTokens, inputTokens), outputTokens: Math.max(typical.outputTokens, outputTokens) }
}

/**
 * A metered LLM key's charged credits for a call of `usage` tokens: the call on the lane the key runs on
 * (`:direct` pinned direct; a bare key at its feature's default effort, as `meteredLlmEstimateBase`), marked up at
 * the call's charge id. Undefined for a key that is not metered (the rollback, a flat row): priced as before.
 * Throws `LlmUnpricedModelError` for a model with no price on its lane, as every metered estimate does.
 */
function meteredUsageCredits(
  prices: ChargedPriceTable,
  identifier: string,
  usage: { inputTokens: number; outputTokens: number },
  units = 1,
): number | undefined {
  const metered = meteredLlmIdOf(identifier)
  if (!metered) return undefined
  return prices.charge(identifier, quoteBaseCredits(llmUsageBaseCredits(usage, metered.modelId, meteredKeyEffort(metered), metered.lane === "direct"), units))
}

/**
 * `chargedCredits`, failing CLOSED for a metered LLM key (R49): a model with no
 * price on the lane it runs on THROWS `LlmUnpricedModelError` — never the bare
 * node-type row, never 0, so every estimate surface refuses it
 * (`llm_model_unpriced`) as its run would be refused. Every other id: as
 * `chargedCredits` (undefined when priced nowhere).
 */
function meteredChargedOrThrow(prices: ChargedPriceTable, identifier: string, units = 1): number | undefined {
  const credits = chargedCredits(prices, identifier, units)
  if (credits !== undefined) return credits
  // A routed model's id the route does not list: refused, as its admission
  // would be, saying why (lib/video-route-refusal.ts) — never a configuration gap.
  if (prices.refuses?.(identifier)) {
    throw new RouteCannotTakeRequestError(identifier, prices.routeRefusal?.(identifier) ?? "other", "not-listed")
  }
  const metered = meteredLlmIdOf(identifier)
  if (!metered) return undefined
  meteredLlmEstimateBase(metered) // throws LlmUnpricedModelError for the unpriced lane
  throw new PriceNotConfiguredError(identifier)
}

/**
 * The input length a Pitch & Tempo is priced at when a run is estimated: the
 * first wire whose length the measured walk knows (`wireSec`, the editor's
 * reading: an upload's, a render's output, a node outside the run at its take,
 * a node that runs at the length it will produce plus the container slack), at
 * most the 30 minutes a run accepts. Undefined when unknown: the 30-minute id
 * stands in (`pitchTempoQuoteCreditId`) — a run measures the real file before
 * it reserves, so no run is charged more.
 */
function pitchTempoInputSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const sec = edges.filter((e) => e.target === node.id).map((e) => wireSec(e.source)).find((v) => v !== undefined)
  return sec === undefined ? undefined : Math.min(sec, PITCH_TEMPO_PRICING.MAX_DURATION_SEC)
}

/**
 * The file length a Transcribe on a length-priced engine (Nemotron 3.5
 * Transcribe, per started minute) is priced at when a run is estimated: its
 * audio wire's length as the measured walk reads it (`NEMOTRON_WIRE_READ_OPTIONS`,
 * the editor's reading), at most the 60 minutes a run accepts. Undefined when unknown: the 60-minute id stands in
 * (`nemotronTranscribeQuoteCreditId`) — a run measures the real file before it
 * reserves, so no run is charged more.
 */
function transcribeInputSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const sec = edges.filter((e) => e.target === node.id).map((e) => wireSec(e.source)).find((v) => v !== undefined)
  return sec === undefined ? undefined : Math.min(sec, NEMOTRON_TRANSCRIBE_PRICING.MAX_DURATION_SEC)
}

/**
 * The video length an Add Captions on Nemotron 3.5 Transcribe (priced per
 * started minute of the video) is quoted at: its video wire's length as the
 * measured walk reads it (`NEMOTRON_WIRE_READ_OPTIONS`, the editor's reading),
 * the longest of its `in` wires, at most the 60 minutes a run accepts. Undefined when
 * unknown: the 60-minute id stands in — a run measures the real video first.
 */
function addCaptionsVideoSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const lengths = edges
    .filter((e) => e.target === node.id && (e.targetHandle === "in" || e.targetHandle == null))
    .map((e) => wireSec(e.source))
    .filter((v): v is number => v !== undefined)
  return lengths.length === 0 ? undefined : Math.min(Math.max(...lengths), NEMOTRON_TRANSCRIBE_PRICING.MAX_DURATION_SEC)
}

/**
 * Does the graph KNOW a wire replaces this Add Captions node's own
 * transcription — a Transcript on `transcript` (one with no words is refused
 * before the run), a caption plan on `captionPlan` (whose run carries no engine
 * of its own), or a Transcribe node wired in whose run returns WORD timings
 * (the run's resolver hands the node those words, and only when there are
 * some: `transcribeNodeReturnsWords`)? A wordless Transcribe hands it text,
 * which a kinetic style only falls back on, so it still transcribes. Unknown
 * (no edges, no id) answers FALSE, unlike `timedCaptionSourceWired`: here the
 * unknown side is the dearer one (the node transcribes).
 */
function addCaptionsSourceKnownWired(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
): boolean {
  if (!edges || !node.id) return false
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return edges.some((e) => {
    if (e.target !== node.id) return false
    if (e.targetHandle === "transcript" || e.targetHandle === "captionPlan") return true
    const source = byId.get(e.source ?? "")
    if (source?.type !== "transcribe") return false
    const jsonWired = edges.some((x) => x.source === source.id && x.sourceHandle === "json")
    return transcribeNodeReturnsWords(source.data, jsonWired)
  })
}

/**
 * The source length a Dubbing is priced at when a run is estimated: its
 * source wire's length as the measured walk reads it (`wireSec`, the editor's
 * reading — `video` wins over `audio`, as the node dubs; a `sourceUrl`
 * replaces both and is measured by the run): an upload's, an audio upload's
 * recorded length, a node outside the run at its take, a node that runs at the
 * length it will produce plus the container slack — never a length a node
 * that runs merely stores. Undefined when unknown.
 */
function dubbingSourceSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  const handle = dubbingSourceHandle(node.data ?? {}, inputs.map((e) => e.targetHandle))
  const wire = handle === undefined ? undefined : inputs.find((e) => e.targetHandle === handle)
  return wire === undefined ? undefined : wireSec(wire.source)
}

/**
 * A Video Overlay's run estimate on the video row, or undefined for a node the
 * shared rule quotes as image-only (`videoOverlayQuotesVideo`): its flat row
 * then prices it. Units from its base's wire (`videoOverlayBaseSec`), the cap
 * when not known (`videoOverlayVideoUnits`).
 */
function videoOverlayVideoCredits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  measuredSec: MeasuredWireSecOf,
): number | undefined {
  const self = { id: node.id ?? "", type: node.type, data: node.data }
  if (!videoOverlayQuotesVideo(self, listingGateNodes(nodes), listingGateEdges(edges ?? []))) return undefined
  const inputs = node.id === undefined ? [] : (edges ?? []).filter((e) => e.target === node.id)
  const units = videoOverlayVideoUnits(videoOverlayBaseSec(inputs, inputs.map((e) => measuredSec(e.source, "video-overlay"))))
  return chargedCredits(prices, VIDEO_OVERLAY_PRICING.VIDEO_CREDIT_ID, units)
}

/**
 * The length of the audio a Lip Sync priced by its audio's length is driven
 * by when a run is estimated: the audio a SERVER run of it plays
 * (`lipSyncAudioSourceId`, decided 2026-11-13: the last wired `audio`, else
 * the dropdown-selected node), as the measured walk reads it (`wireSec`) — an
 * upload at its recorded length, a node outside the run at its take, a node
 * that runs at the length it will produce plus the container slack. The run
 * measures the real audio before it holds. Undefined when unknown — never a
 * length the Lip Sync node itself carries.
 */
function lipSyncAudioWireSecOf(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  const source = lipSyncAudioSourceId(node, nodes, edges)
  return source === undefined ? undefined : wireSec(source)
}

/**
 * The length a Mask Composite is priced at when a run is estimated: its
 * leading video's wire (`maskCompositeLeadSec`, @nodaro/render-rules), read by
 * the measured walk with Mask Composite's slack on each clip a node makes.
 */
function maskCompositeLeadSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  measuredSec: MeasuredWireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  return maskCompositeLeadSec(node.data, inputs, inputs.map((e) => measuredSec(e.source, "mask-composite")))
}

/**
 * The clip length a Video SFX is priced at when a run is estimated: its
 * `video` wire's length as the measured walk reads it (`wireSec`, the editor's
 * reading: a render's output, a recording, a node outside the run at its take,
 * a node that runs at the length it will produce plus the container slack), at
 * most the 300 seconds a run accepts (`videoSfxClipSec`). Undefined when no
 * wire's length is known: the 300-second row stands in
 * (`videoSfxQuoteCreditId`), the most a run can be charged.
 */
function videoSfxClipSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  return videoSfxClipSec(inputs, inputs.map((e) => wireSec(e.source)))
}


/**
 * The length of the clip a Video to Video's `video` wire brings, as `wireSec`
 * reads it (the wire-length walk); undefined when the graph does not know it.
 */
function videoToVideoClipSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const wire = edges.find((e) => e.target === node.id && e.targetHandle === "video")
  return wire === undefined ? undefined : wireSec(wire.source)
}

/**
 * The length of the driving video a Motion Transfer's `video` wire brings, as
 * `wireSec` reads it (the walk the server estimate shares); undefined when the graph does not
 * know it (the estimate then quotes the most the run can be charged).
 */
function motionTransferVideoSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const wire = edges.find((e) => e.target === node.id && e.targetHandle === "video")
  return wire === undefined ? undefined : wireSec(wire.source)
}

/**
 * A Motion Transfer on a model with a floor (Wan Animate), as its run is
 * charged (`motionTransferBaseCharge`, @nodaro/shared, the rule the route and
 * the workflow run read): the larger of its rate row × `units` (rounded up
 * once) and its floor row, compared as base credits, marked up once at the row
 * that won. Undefined for a model with no floor, or when a row is priced
 * nowhere: priced as every other node then (its rate row × the units).
 */
function motionTransferFloorCredits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  units: number,
): number | undefined {
  const data = withWiredSettings(node, nodes, edges ?? []).data ?? {}
  const rate = motionTransferRateOf(typeof data.provider === "string" && data.provider !== "" ? data.provider : "kling", data.resolution)
  if (rate.floorId === undefined) return undefined
  const charged = motionTransferBaseCharge({ creditId: rate.rateId, units, floorId: rate.floorId }, (id) => prices.base(id))
  if (charged.baseCredits === undefined || prices.base(rate.floorId) === undefined) return undefined
  return prices.charge(charged.creditId, charged.baseCredits)
}

/**
 * The length of the audio an Audio Isolation's `audio` wire brings, as
 * `wireSec` reads it (the walk the server estimate shares); undefined when the graph does not
 * know it (the estimate then quotes the 30-minute cap).
 */
function audioIsolationWireSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const wire = edges.find((e) => e.target === node.id && (e.targetHandle === "audio" || e.targetHandle == null))
  return wire === undefined ? undefined : wireSec(wire.source)
}

/**
 * The length of the audio a Voice Changer revoices, as `wireSec` reads it (the
 * walk the server estimate shares): its `video` wire's when one is wired (a
 * video wins, as the run does), else its `audio` wire's; undefined when the
 * graph does not know it (the estimate then quotes the 5-minute cap).
 */
function voiceChangerWireSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  const wire = inputs.find((e) => e.targetHandle === "video") ?? inputs.find((e) => e.targetHandle === "audio" || e.targetHandle == null)
  return wire === undefined ? undefined : wireSec(wire.source)
}

/**
 * The PRICED length a Video Mask is quoted at when a run is estimated: the
 * clip its `video` wire brings (`wireSec`: the measured walk for Video Mask,
 * the editor's reading; a run estimate's wire reading for Video Face Mesh), at
 * the 30 fps basis when its wire carries a frame rate (`videoMaskClipSec` —
 * `videoMaskBilledSeconds`, the rule a run is charged by), so a faster clip is
 * quoted the row its run is charged. Undefined when no length is known: the
 * longest row.
 */
function videoMaskClipSecOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
  wireFps: WireFpsOf,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  return videoMaskClipSec(inputs, inputs.map((e) => wireSec(e.source)), inputs.map((e) => wireFps(e.source)))
}

/**
 * The clip length a Video Depth is priced at when a run is estimated: its
 * `video` wire's length as the measured walk reads it (`wireSec`, the editor's
 * reading: a render's output, a recording, a node outside the run at its take,
 * a node that runs at the length it will produce plus the container slack),
 * else the first wire with a known length (`videoDepthClipSec`). With no such
 * length, an uploaded source clip is priced at its probed length
 * (`withUploadClipLengths`), as the run's reservation measures it. Undefined
 * when neither is known: the provider's highest reachable row stands in, the
 * most a run can be charged.
 */
function videoDepthClipSecOf(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
  prices: ChargedPriceTable,
): number | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  return videoDepthClipSec(inputs, inputs.map((e) => wireSec(e.source))) ?? uploadClipSec(prices, videoDepthSource(node, nodes, edges))
}

/**
 * The node wired into a Video Depth node's `video` input, else its first wire's
 * source — the clip the run measures. Undefined when nothing is wired.
 */
function videoDepthSource(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
): EstimateNode | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  const wire = inputs.find((e) => e.targetHandle === "video") ?? inputs[0]
  return wire && nodes.find((n) => n.id === wire.source)
}

/**
 * The upstream nodes whose clip length prices a node of the graph before the
 * run — Seedance reference clips and Video Depth's source, and, where a model
 * is routed (`prices.routedNode`), the source of an extend a route may take,
 * which its routed run bills as a reference video. The estimate's pre-pass
 * probes the uploads among them (`withUploadClipLengths`).
 */
function lengthPricedUploads(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  routed: boolean,
): Array<EstimateNode | undefined> {
  return [
    ...refVideoClipSources(nodes, edges),
    ...nodes.flatMap((n) => (n.type === "video-depth" ? [videoDepthSource(n, nodes, edges)] : [])),
    ...(routed ? nodes.map((n) => routableExtendSource(n, nodes, edges)) : []),
  ]
}

/** `prices` with the lengths of the graph's length-priced uploads (`lengthPricedUploads`) and the videos its Edit Video Pro nodes cut into, except `replaceable` ones. */
function withLengthPricedUploads(
  prices: ChargedPriceTable,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  replaceable?: ReadonlySet<string>,
  /** The nodes the priced run makes again: any other hands on the take it keeps. */
  rerunIds: ReadonlySet<string> = runRerunIds(nodes, undefined),
): Promise<ChargedPriceTable> {
  return withUploadClipLengths(prices, lengthPricedUploads(nodes, edges, prices.routedNode !== undefined), replaceable)
    .then((read) => withEditedVideos(read, nodes, edges, rerunIds, replaceable))
}

/**
 * An Edit Plan node's master source length in seconds, read the way the editor
 * and the reserve read it (`resolveEditPlanEstimateDurationSec`: the declared
 * master, else the first wired source, through teleports). Undefined without
 * an id or edges, or when the source's length is unknown: the 180-minute
 * maximum is then quoted — never under the reserve.
 */
function editPlanSourceSecOf(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
): number | undefined {
  if (!node.id || !edges) return undefined
  return resolveEditPlanEstimateDurationSec({ id: node.id, type: node.type, data: node.data }, listingGateNodes(nodes), listingGateEdges(edges))
}

/** A listed node's credits: fixed, and per minute of the episode. */
interface ListingParts {
  readonly fixed: number
  readonly perMinute: number
}

const NO_PARTS: ListingParts = { fixed: 0, perMinute: 0 }

/**
 * Edit Plan's two parts from its price rows (decided 2026-10-07): the flat row
 * fixed, the rate row per minute, read from the live rows so an admin retune is
 * listed as charged. Each is marked up at the 180-minute id (the same prefix a
 * reserve's margin matches). `undefined` when a row is missing: the caller
 * lists the ceiling, as before.
 *
 * Exact per started minute when the plugin charges that way
 * (`supports().editPlanPerMinute`). On a plugin that still reserves the
 * 15/30/60/90/120/180-minute step, a run between steps is charged above this,
 * and the public "never quotes less" sentences name that exception.
 */
function editPlanListingParts(prices: ChargedPriceTable, mode: string, tier: string): ListingParts | undefined {
  const m = asEditPlanMode(mode)
  const t = asEditPlanTier(tier)
  const hiId = buildEditPlanCreditId(m, t, EDIT_PLAN_MAX_MINUTES * 60)
  const flat = prices.base(editPlanFlatCreditId(m, t))
  const rate = prices.base(editPlanRateCreditId(m, t))
  if (flat === undefined || rate === undefined) return undefined
  // Up to a whole credit, never down.
  const whole = (x: number) => Math.ceil(x - 1e-9)
  return { fixed: whole(flat) > 0 ? prices.charge(hiId, whole(flat)) : 0, perMinute: prices.charge(hiId, whole(rate)) }
}

// The steps charged by the length of the video they are given (decided
// 2026-10-07): Trim, Loop and Combine Videos (`videoUtilityUnits` × the
// node's row, per 5 seconds of output) and Video SFX (a row per clip length, at most 300 s:
// on any recording the user replaces it lists that last row, fixed). The
// editor's and the run estimate's stand-in length is the 8-second fallback,
// which a listing cannot use for a recording it does not know. Each also
// passes a length on to the step after it, as does every other video producer
// (`VIDEO_OUTPUT_LENGTH_RULES`), so a chain of them on the episode lists per
// minute of it too. The set of steps and their pass-on rule live in
// `@nodaro/render-rules`, where the run estimates read them; the registry reads
// the same rule.

// The recording node types a listing reads a length from — the uploads an app
// exposes and the Video URL (YouTube or any link) node, which the user replaces
// the same way (decided 2026-10-07) — and how a run estimate reads one
// (`RECORDING_SOURCE_TYPES`, `recordingLengthSec`) are `@nodaro/render-rules`':
// the measured walk the editor shares reads a recording the same way. Pitch &
// Tempo on an uploaded audio is then quoted at its own minutes, not at the
// unknown-length bound.

/**
 * The replaced recordings that ARE the episode the per-minute figure counts:
 * those wired (through teleports) into an Edit Plan's sources or a Transcribe
 * node, else the only replaced recording (a Video URL counts only when no
 * upload or audio recording is replaced beside it). A second recording the user gives
 * (Trailer + Formats' intro card) is not the episode: the listing has no unit
 * for its length, so Trim, Loop and Combine Videos on it stay at the
 * estimators' fallback length, a documented exception (decided 2026-10-07).
 */
function episodeRecordingIds(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  replacedMediaIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const typeOf = new Map(gateNodes.map((n) => [n.id, n.type]))
  const replacedRecordings = [...replacedMediaIds].filter((id) => RECORDING_SOURCE_TYPES.has(typeOf.get(id) ?? ""))
  const episode = new Set<string>()
  for (const e of gateEdges) {
    const target = typeOf.get(e.target)
    if (!((target === "edit-plan" && e.targetHandle === "sources") || target === "transcribe")) continue
    const origin = resolveGraphOrigin(gateNodes.find((n) => n.id === e.source), gateNodes, gateEdges)
    if (origin && replacedRecordings.includes(origin.id)) episode.add(origin.id)
  }
  if (episode.size === 0) {
    // The only replaced recording is the episode. A Video URL is a reference more
    // often than a recording, so it never takes that slot from an upload or audio
    // recording: the fallback counts those first, and a link is the episode on its
    // own only when it is the one replaced recording (decided 2026-10-07).
    const files = replacedRecordings.filter((id) => typeOf.get(id) !== "youtube-video")
    const only = files.length > 0 ? files : replacedRecordings
    if (only.length === 1) episode.add(only[0]!)
  }
  return episode
}

/**
 * How long the video on a wire is, when a listing can say (decided 2026-10-07):
 * the episode recording the app user or the cloner replaces is 60 seconds per
 * minute of the episode; a recording the user cannot replace is its own known
 * length; a render's output is the render's own estimated length, per minute of
 * the episode when the render's is (`resolveApplyEdlEstimateLength`, the rule
 * the render itself is listed by); and every other video producer is its
 * length rule (`VIDEO_OUTPUT_LENGTH_RULES`, lib/video-output-length.ts): a
 * generation its configured duration, a pass-through step its input's length,
 * an extension its input plus what it adds, an audio-driven step the audio's
 * capped at what its run accepts, each read by the functions its run prices
 * with and never below the length the next step's run reads off the node.
 * A second recording the user replaces, or a producer no rule can bound, is
 * `"unknown"`: Trim, Loop and Combine Videos stand at the estimators' fallback
 * length for it, Video SFX at its 300-second row. `undefined` for a node that
 * is not media (or a cycle).
 */
function wireInputLength(
  sourceId: string | undefined,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  replacedMediaIds: ReadonlySet<string>,
  episodeIds: ReadonlySet<string>,
  rerunIds: ReadonlySet<string>,
  /** An app's exposed text inputs: a generated voice's script is bounded by the limit of the input that feeds it. */
  speechTextCaps: ExposedTextCaps | undefined,
  /**
   * The wire is read for a step CHARGED by the length it is handed (Trim, Loop,
   * Combine Videos — a video-utility job): a Video to Video Seedance edit, there
   * and through any chain to it, at the most it can make
   * (`chargedVideoOutputLength`). Every other reader reads it by its rule.
   */
  chargedByLength = false,
  /** The lengths of the steps already read, each once however many wires lead to it. One still being read is unknown: a cycle stops at the fallback. */
  read: Map<string, WireLength> = new Map(),
): WireLength {
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const resolved = resolveGraphOrigin(gateNodes.find((n) => n.id === sourceId), gateNodes, gateEdges)
  if (!resolved) return undefined
  // A wired Settings input (Duration, Provider) is part of what the run generates and charges
  // with, exactly as the node's own estimate reads it.
  const origin = withWiredSettings(resolved, gateNodes, gateEdges)
  if (isRenderNodeType(origin.type)) {
    const render = resolveApplyEdlEstimateLength(origin, gateNodes, gateEdges, rerunIds)
    // A trailer to the second (its 40 s); any other render in whole minutes.
    return { fixedSec: render.fixedSec ?? render.fixedMinutes * 60, perEpisodeSec: render.perEpisodeMinute * 60 }
  }
  if (RECORDING_SOURCE_TYPES.has(origin.type ?? "")) {
    if (episodeIds.has(origin.id)) return { fixedSec: 0, perEpisodeSec: 60 }
    if (replacedMediaIds.has(origin.id)) return "unknown"
    const known = mediaLengthSecOf(origin.data as Record<string, unknown> | undefined)
    // A link the user cannot replace and that carries no length (it is read at download): no bound.
    return known === undefined ? (origin.type === "youtube-video" ? "unknown" : undefined) : { fixedSec: known, perEpisodeSec: 0 }
  }
  // A generated voice: the length its script takes, when the listing can read the script.
  if (SPEECH_NODE_TYPES.has(origin.type ?? "")) return listedVoiceLength(origin, nodes, edges, speechTextCaps)
  if (read.has(origin.id)) return read.get(origin.id)
  read.set(origin.id, undefined)
  const inputs: WireInput[] = gateEdges
    .filter((e) => e.target === origin.id)
    .map((e) => ({
      sourceId: e.source,
      handle: e.targetHandle,
      kind: wireKindOf(resolveGraphOrigin(gateNodes.find((n) => n.id === e.source), gateNodes, gateEdges)?.type),
      length: wireInputLength(e.source, nodes, edges, replacedMediaIds, episodeIds, rerunIds, speechTextCaps, chargedByLength, read),
    }))
  const length = (chargedByLength ? chargedVideoOutputLength(origin, inputs) : undefined) ?? videoOutputLength(origin, inputs)
  // A step outside the video registry that keeps one input's length (a Mix
  // Audio that ends with its voice — `keptLengthWire`, the rule the run walks
  // read, decided 2026-10-16): that input's length.
  const kept = length === "no-rule" ? keptLengthWire(origin, gateNodes, gateEdges) : undefined
  const made = length !== "no-rule" ? length : inputs.find((i) => i.sourceId === kept?.source)?.length
  read.set(origin.id, made)
  return made
}

/**
 * How long a generated voice (Text to Speech, Text to Dialogue) is listed at:
 * the seconds its script takes to read, when the listing can read the script
 * (`generatedVoiceLength`), else no bound. The listing's own knowledge: a run
 * estimate reads such a voice as unknown.
 */
function listedVoiceLength(
  origin: EstimateNode & { readonly id: string },
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  speechTextCaps: ExposedTextCaps | undefined,
): WireLength {
  // Seed Audio 1.5's scene on Text to Dialogue: up to 180 s, its length unknown before it runs.
  if (origin.type === "text-to-dialogue" && (origin.data as Record<string, unknown> | undefined)?.provider === SEED_AUDIO_DIALOGUE_ID) {
    return { fixedSec: SEED_AUDIO_LADDERS[SEED_AUDIO_DIALOGUE_ID].maxSec, perEpisodeSec: 0 }
  }
  const ctx = upstreamSpeechText(origin, nodes, edges, speechTextCaps ?? {})
  const script = speechEstimateChars(origin.type as string, origin.data ?? {}, ctx)
  // A script an LLM node writes at run time: at most what that node can write (decided 2026-10-07).
  const llmChars = script.exact ? undefined : llmScriptChars(origin.type as string, origin.data ?? {}, ctx)
  return generatedVoiceLength({ ...script, ...(llmChars !== undefined ? { chars: llmChars, bounded: true } : {}), ...speechScriptTraits(origin.type as string, origin.data ?? {}, ctx) })
}

/**
 * The listing's read of the clips a step charged the length its run measures
 * is given (Trim, Loop, Combine Videos, Video SFX, Pitch & Tempo, Dubbing — the
 * listed steps with parts of their own): the measured walk the run estimate
 * and the editor's quote share (`measuredWireLengthSec`, with the step's slack
 * on each clip a node makes — {@link listingMeasuredSlackOf} —, a length an
 * app user types with no bound read as open), over the graph the listing's
 * length rules read (a replaced recording's sample removed), knowing what only
 * the listing knows: a generated voice at the length its script takes
 * (`listedVoiceLength`).
 */
function listingUtilityWireSecOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  rerunIds: ReadonlySet<string>,
  openSourceIds: ReadonlySet<string> | undefined,
  speechTextCaps: ExposedTextCaps | undefined,
): MeasuredWireSecOf {
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  const generateVideoProCapSec = generateVideoProCapSecOfEnv()
  const ugcClipCeilingSec = registeredUgcClipCeilingSec()
  const knownLengthSec = (origin: { id: string; type?: string | null; data?: unknown }): number | undefined =>
    SPEECH_NODE_TYPES.has(origin.type ?? "")
      ? knownLength(listedVoiceLength({ id: origin.id, type: origin.type ?? "", data: origin.data as Record<string, unknown> | undefined }, nodes, edges, speechTextCaps))?.fixedSec
      : undefined
  const readBy = lengthsReadBy()
  return (sourceId, step, extra) =>
    measuredWireLengthSec(sourceId, gateNodes, gateEdges, rerunIds, {
      generateVideoProCapSec,
      ugcClipCeilingSec,
      openSourceIds,
      knownLengthSec,
      lengthsRead: readBy(step, extra),
      ...extra,
      // The step's row last: nothing a caller passes sets a slack or a reading.
      ...measuringStepReadOptions(step),
    })
}

/**
 * The measuring step a listed step whose run measures its clips reads them as
 * (Trim, Loop and Combine Videos; Video SFX, Pitch & Tempo and Dubbing: its
 * row of `MEASURING_STEP_ALLOWANCES`, slack and reading), or undefined for a
 * step the listing reads by its own rule.
 */
function listingMeasuringStepOf(type: string, provider?: unknown): MeasuringStepId | undefined {
  if (MEASURED_VIDEO_UTILITY_JOBS.has(type)) return type as VideoUtilityStepType
  return Object.hasOwn(MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC, type) ? measuredInputStepId(type as MeasuredInputStepType, provider) : undefined
}

/**
 * A length-priced utility's listed parts (decided 2026-10-07), from the same
 * estimator its run is charged with, evaluated at the length each input wire
 * has (`wireInputLength`; a wire the listing knows no length for at the
 * estimators' fallback, as in a run estimate): fixed = the price of an episode of no length; per
 * minute = the steepest rise per minute over 1..180 minutes, so the listing at
 * any length is never below the charge (each estimator only grows with its
 * input). Video SFX on any recording the user replaces is the exception: a
 * run refuses a clip over 5 minutes, so it is listed at its 300-second row,
 * fixed (decided 2026-10-07). `undefined` when no input's length is known to
 * the listing: the caller prices the node as a run estimate does.
 *
 * Trim, Loop, Combine Videos, Video SFX and Pitch & Tempo are charged the
 * length their run measures, so a wire whose length does not follow the
 * episode is listed at the measured walk's length (`measuredSec`,
 * `listingUtilityWireSecOf`, with the step's slack: the reading the run
 * estimate and the editor's quote share, plus what only the listing knows); a
 * wire the walk cannot size keeps the listing's own reading.
 */
function utilityListingParts(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  replacedMediaIds: ReadonlySet<string>,
  rerunIds: ReadonlySet<string>,
  itemsOnWire: GraphRuns["itemsOnWire"],
  speechTextCaps: ExposedTextCaps | undefined,
  /** The listing's measured walk (`listingUtilityWireSecOf`): the steps a run charges the length it measures read their clips through it. */
  measuredSec?: MeasuredWireSecOf,
): ListingParts | undefined {
  // Each wire with the clips it hands the node (a Bundle from a fanned-out source counts each clip), as the run
  // estimate reads it: priced per wire, by count.
  const groups = fanInClipGroups(node, edges, itemsOnWire)
  const incoming = groups.map((g) => g.edge)
  const episodeIds = episodeRecordingIds(nodes, edges, replacedMediaIds)
  const step = listingMeasuringStepOf(node.type, node.data?.provider)
  // A video-utility job (Trim, Loop, Combine Videos): where the measured walk cannot size a clip, the listing's
  // own reading takes a Video to Video Seedance edit at the most it can make (`chargedVideoOutputLength`).
  const chargedByLength = videoUtilityEstimateBody(node) !== undefined
  const wires = incoming.map((e): WireLength => {
    const listed = wireInputLength(e.source, nodes, edges, replacedMediaIds, episodeIds, rerunIds, speechTextCaps, chargedByLength)
    // A length that follows the episode is listed per minute of it, as before.
    if (!measuredSec || step === undefined || (knownLength(listed)?.perEpisodeSec ?? 0) > 0) return listed
    const sec = measuredSec(e.source, step)
    return sec !== undefined ? { fixedSec: sec, perEpisodeSec: 0 } : listed
  })
  const videoWire = incoming.findIndex((e) => e.targetHandle === "video")
  const videoSfxWire = videoWire >= 0 ? wires[videoWire] : wires.find((l) => l !== undefined)
  // Video SFX refuses a clip over 300 s, so on a recording the user replaces —
  // the episode or any other — its 300-second row is the most any run is
  // charged: listed as that row, fixed (decided 2026-10-07).
  if (node.type === "video-sfx" && (videoSfxWire === "unknown" || (knownLength(videoSfxWire)?.perEpisodeSec ?? 0) > 0)) {
    const maxId = videoSfxCreditId(VIDEO_SFX_PRICING.MAX_DURATION_SEC)
    const maxBase = prices.base(maxId)
    return maxBase === undefined ? undefined : { fixed: prices.charge(maxId, maxBase), perMinute: 0 }
  }
  const lengths = wires.map(knownLength)
  if (lengths.every((l) => l === undefined)) return undefined
  // A Trim's or a Combine Videos' frame trims at each clip's rate where the graph knows it — never a replaced
  // recording's sample rate — else none cut, the bound (decided 2026-11-14).
  const trimFpsOf = runWireFpsOf(withoutReplacedShape(nodes, replacedMediaIds), edges)
  const clipRates = incoming.map((e) => trimFpsOf(e.source))
  const videoSfxLength = knownLength(videoSfxWire)
  const secAt = (l: InputLength | undefined, minutes: number) => (l ? l.fixedSec + l.perEpisodeSec * minutes : undefined)
  // The base price of a run when the episode is `minutes` long, and the id it is charged at.
  // Whether some length follows the episode: then the listing is per minute of it.
  const perEpisode = lengths.some((l) => (l?.perEpisodeSec ?? 0) > 0)
  const priceAt = (minutes: number): { id: string; base: number } | undefined => {
    if (node.type === "pitch-tempo") {
      // Per started minute of its one media input, at most the 30 minutes a
      // run accepts (a longer input is refused, never charged).
      const sec = secAt(lengths.find((l) => l !== undefined), minutes)
      const id = pitchTempoQuoteCreditId(sec === undefined ? undefined : Math.min(sec, PITCH_TEMPO_PRICING.MAX_DURATION_SEC))
      const base = prices.base(id)
      return base === undefined ? undefined : { id, base }
    }
    if (node.type === "video-sfx") {
      // The length is the video wire's, not the first wire's: Video SFX also
      // takes a prompt and a negative prompt (inputs prompt, negative, video).
      const sec = secAt(videoSfxLength, minutes)
      const id = videoSfxQuoteCreditId(sec === undefined ? undefined : Math.min(sec, VIDEO_SFX_PRICING.MAX_DURATION_SEC))
      const base = prices.base(id)
      return base === undefined ? undefined : { id, base }
    }
    const body = videoUtilityEstimateBody(node)
    if (!body) return undefined
    // A Trim's fixed window on a length that follows the episode (a recording the user replaces) is listed at
    // its window whatever the recording (`trimVideoCutsFixedWindow`): cut at a shorter recording its price stops
    // rising, which the steepest rise per minute would over-state. On a fixed length (a generation, a sample
    // upload) the window is cut at that length, as the estimate, the pill and the charge cut it.
    const fixedWindow = node.type === "trim-video" && perEpisode && trimVideoCutsFixedWindow(body)
    // Each unit at the node's own row, the price its run reserves (`unitRateBaseCredits`).
    const units = videoUtilityEstimateUnits(node, groups.map((g, i) => ({
      sec: fixedWindow ? undefined : secAt(lengths[i], minutes),
      fps: clipRates[i],
      count: g.clips,
      targetHandle: g.edge.targetHandle,
    })))
    const unit = prices.base(node.type)
    return units === undefined || unit === undefined ? undefined : { id: node.type, base: quoteBaseCredits(unit, units) }
  }
  const zero = priceAt(0)
  if (!zero) return undefined
  if (!perEpisode) return { fixed: prices.charge(zero.id, zero.base), perMinute: 0 }
  let rate = 0
  let chargeId = zero.id
  for (let m = 1; m <= EDIT_PLAN_MAX_MINUTES; m++) {
    const at = priceAt(m)
    if (!at) return undefined
    rate = Math.max(rate, Math.ceil((at.base - zero.base) / m))
    chargeId = at.id
  }
  return { fixed: prices.charge(zero.id, zero.base), perMinute: rate > 0 ? prices.charge(chargeId, rate) : 0 }
}

/**
 * The part of a node's listed price that follows the episode's length, when
 * the episode is not known: an Apply EDL render whose length is per minute of
 * it (`resolveApplyEdlEstimateLength`), an Edit Plan whose source length is
 * unknown. `undefined` for every other node, and for these once the length is
 * known: the caller prices it fixed, as a run estimate would.
 */
/**
 * A Dubbing's listed parts, from the length its source wire has to the listing
 * (`wireInputLength`; a length that does not follow the episode read by the
 * measured walk the run estimate and the editor's quote share, `measuredSec`,
 * when it can size it): a recording the user cannot replace at its own length;
 * the episode recording per minute of the episode (the steepest rise over
 * 1..180 minutes of its started-minute price, so the listing at any length is
 * never below the charge, the 30-minute cap included); any other recording the
 * user replaces at the 30 minutes a dub may cover, fixed — the most a run of
 * it is charged (a Start/End window caps each of these, as it caps the run).
 * `undefined` when nothing is wired or the listing knows no length for the
 * wire: the caller prices the node as a run estimate does.
 */
function dubbingListingParts(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  replacedMediaIds: ReadonlySet<string>,
  rerunIds: ReadonlySet<string>,
  speechTextCaps: ExposedTextCaps | undefined,
  /** The listing's measured walk (`listingUtilityWireSecOf`). */
  measuredSec?: MeasuredWireSecOf,
): ListingParts | undefined {
  const data = withWiredSettings(node, nodes, edges).data ?? {}
  const inputs = edges.filter((e) => e.target === node.id)
  const handle = dubbingSourceHandle(data, inputs.map((e) => e.targetHandle))
  const wire = handle === undefined ? undefined : inputs.find((e) => e.targetHandle === handle)
  if (!wire) return undefined
  const listed = wireInputLength(wire.source, nodes, edges, replacedMediaIds, episodeRecordingIds(nodes, edges, replacedMediaIds), rerunIds, speechTextCaps)
  // A length that follows the episode is listed per minute of it; any other the measured walk sizes is read by it.
  const walked = measuredSec && (knownLength(listed)?.perEpisodeSec ?? 0) === 0 ? measuredSec(wire.source, "dubbing") : undefined
  const length: WireLength = walked !== undefined ? { fixedSec: walked, perEpisodeSec: 0 } : listed
  if (length === undefined) return undefined
  const rate = dubbingModelIdentifier(data.targetLanguage)
  const at = (sec: number) => chargedCredits(prices, rate, dubbingQuotedMinutes(data, sec))
  if (length === "unknown") {
    const most = at(DUBBING_MAX_SPAN_MINUTES * 60)
    return most === undefined ? undefined : { fixed: most, perMinute: 0 }
  }
  const zero = at(length.fixedSec)
  if (zero === undefined) return undefined
  if (length.perEpisodeSec <= 0) return { fixed: zero, perMinute: 0 }
  let perMinute = 0
  for (let m = 1; m <= EDIT_PLAN_MAX_MINUTES; m++) {
    const price = at(length.fixedSec + length.perEpisodeSec * m)
    if (price === undefined) return undefined
    perMinute = Math.max(perMinute, Math.ceil((price - zero) / m))
  }
  return { fixed: zero, perMinute }
}

function lengthDependentParts(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  rerunIds: ReadonlySet<string>,
  /** How many clips a wire hands a step that joins them. */
  itemsOnWire: GraphRuns["itemsOnWire"],
  replacedMediaIds: ReadonlySet<string> = new Set(),
  speechTextCaps?: ExposedTextCaps,
  /** The listing's measured walk, for the steps that read it (Trim, Loop, Combine Videos, Video SFX, Pitch & Tempo, Dubbing). */
  measuredSec?: MeasuredWireSecOf,
): ListingParts | undefined {
  if (!node.id) return undefined
  const self = { id: node.id, type: node.type, data: node.data }
  if (LENGTH_PRICED_UTILITY_TYPES.has(node.type)) return utilityListingParts(node, nodes, edges, prices, replacedMediaIds, rerunIds, itemsOnWire, speechTextCaps, measuredSec)
  if (node.type === "dubbing") return dubbingListingParts(node, nodes, edges, prices, replacedMediaIds, rerunIds, speechTextCaps, measuredSec)
  if (isRenderNodeType(node.type)) {
    const length = resolveApplyEdlEstimateLength(self, listingGateNodes(nodes), listingGateEdges(edges), rerunIds)
    if (length.perEpisodeMinute === 0) return undefined
    const wired = withWiredSettings(node, nodes, edges)
    const id = getNodeModelIdentifier(wired, { renderCreditId: renderEstimateCreditId(wired, listingGateNodes(nodes), listingGateEdges(edges), rerunIds) })
    const perMinute = chargedCredits(prices, id, length.perEpisodeMinute)
    if (perMinute === undefined) return undefined
    return { fixed: length.fixedMinutes > 0 ? chargedCredits(prices, id, length.fixedMinutes) ?? 0 : 0, perMinute }
  }
  if (node.type === "edit-plan") {
    if (resolveEditPlanEpisodeSec(self, listingGateNodes(nodes), listingGateEdges(edges)) !== undefined) return undefined
    const data = withWiredSettings(node, nodes, edges).data ?? {}
    return editPlanListingParts(prices, String(data.mode ?? ""), String(data.planTier ?? ""))
  }
  return undefined
}

/** A run its model refuses is never charged: undefined for what it costs. Any other error is thrown on. */
const refusedIsFree = (err: unknown): undefined => {
  if (!isRouteCannotTakeRequestError(err)) throw err
  return undefined
}

/** What a run costs, or undefined when its model refuses it. */
function unlessRefused<T>(price: () => T): T | undefined {
  try {
    return price()
  } catch (err) {
    return refusedIsFree(err)
  }
}

/** What a listing prices a graph with, beside its prices: the inputs its user fills. */
type FilledInputs = Pick<ChargedPriceTable, "givenPictureIds" | "writtenListIds" | "runsAtLeast">
const filledIds = ({ givenPictureIds, writtenListIds }: FilledInputs): ReadonlySet<string> => new Set([...(givenPictureIds ?? []), ...(writtenListIds ?? [])])

/** How many times a listing counts a node of a graph as run: as the run estimate does (`runsOfNode`), and no less than `runsAtLeast`. */
const listedRuns = ({ nodeRuns }: GraphRuns, { runsAtLeast }: FilledInputs) => (node: EstimateNode): number =>
  Math.max(runsOfNode(node, nodeRuns), runsAtLeast?.get(node.id ?? "") ?? 0)

/** The same, of a graph with every input its user fills filled in: a row its creator left blank in a List of their own makes no run. */
const listedRunsOf = (nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge> | undefined, rerunIds: ReadonlySet<string>, filled: FilledInputs) =>
  listedRuns(runsGiven(nodes, edges, rerunIds, filledIds(filled)), filled)

/** Whether a wire runs the node it lands on once per item it hands on: as set on the wire, else as its source does by default. */
function runsPerItemIn(nodes: ReadonlyArray<EstimateNode>): (wire: EstimateEdge) => boolean {
  const typeOf = new Map(nodes.map((n) => [n.id, n.type] as const))
  return ({ source, sourceHandle, data }) =>
    ((data as { outputMode?: unknown } | null | undefined)?.outputMode ?? defaultEdgeOutputMode(typeOf.get(source), sourceHandle)) === "each"
}

/** The wires of the lists that stand beside each other on a video, of which the longest runs it. */
function listsBeside(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>): ReadonlyArray<EstimateEdge> {
  const perItem = runsPerItemIn(nodes)
  const lists = new Map(nodes.flatMap((n): Array<[string, EstimateEdge[]]> => (n.id && n.type === "generate-video" ? [[n.id, []]] : [])))
  for (const e of edges) if (lists.has(e.target) && perItem(e)) lists.get(e.target)!.push(e)
  return [...lists.values()].filter((wires) => wires.length > 1).flat()
}

/** The dearest of these runs. */
const dearestOf = (priced: readonly PricedRuns[]): number => priced.reduce((most, { credits }) => Math.max(most, credits), 0)

/** The most that `made` of these runs cost together: all of them, any past them as the dearest, or the dearest of them where they are more. */
function dearestRuns(priced: readonly PricedRuns[], made: number): number {
  let left = made
  const first = [...priced].sort((a, b) => b.credits - a.credits).reduce((sum, { runs, credits }) => {
    const taken = Math.min(left, runs)
    left -= taken
    return sum + taken * credits
  }, 0)
  return first + left * dearestOf(priced)
}

/**
 * A listing's readings of a run's wires, where the audio that drives a Lip Sync is read by the listing's own walk
 * (`listingUtilityWireSecOf`): a voice made in the run at the length its script takes, on every model, not only those
 * priced by a rate per second. A voice whose script the listing cannot bound stays unknown, at the longest a run takes.
 */
const withListedVoices = (read: RunWireReaders, listedSec: MeasuredWireSecOf): RunWireReaders => ({
  ...read,
  measuredSec: (sourceId, step, extra) => (step === "lip-sync" ? listedSec : read.measuredSec)(sourceId, step, extra),
})

/**
 * The listed parts of the nodes `include` keeps: each node's fixed and
 * per-minute credits, times every run the node makes (`listedRunsOf`, the
 * editor's own rule: a clips plan's clips, a List's items, a Content Ideas'
 * ideas and other Each wires, times the Repeat count), each of several
 * providers at its own price (decided 2026-10-07).
 *
 * A List the app's user fills lists a price per further item, and Trim /
 * Loop / Combine Videos / Video SFX on the episode recording, a render's
 * output, or the output of ANY other video producer list by its length
 * (`utilityListingParts`; each producer's own rule, `VIDEO_OUTPUT_LENGTH_RULES`
 * in lib/video-output-length.ts, pinned by video-output-length.test.ts for every
 * member of `VIDEO_PRODUCER_TYPES`). What still lists below the charge is a
 * length-priced step on a video the listing cannot bound: a second recording
 * the user replaces, such as an intro card, and the producers
 * `UNBOUNDED_LENGTH_REASONS` names (Video SFX on any of them: the 300-second
 * row). The public "never quotes less" sentences name them (pinned by
 * listing-fan-outs.test.ts and listing-length-priced-utilities.test.ts).
 */
function sumListingParts(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  include: (node: EstimateNode) => boolean,
  rerunIds: ReadonlySet<string>,
  speechTextCaps: ExposedTextCaps | undefined,
  /** Sources whose recording the app user or the cloner replaces: priced with no length. */
  replacedMediaIds: ReadonlySet<string>,
  /** Nodes whose value the app user types with no enumerable domain: a length mapped from one is open. */
  openValueNodeIds: ReadonlySet<string> | undefined,
  /** Told each priced node's parts (times the runs it makes), when a caller asks. */
  onNode?: (nodeId: string, fixed: number, perMinute: number, runs: ListedRuns | undefined) => void,
): ListingParts {
  // The graph the length rules read: a replaced source's sample length removed
  // (`withoutMediaLength`), so a render or plan that follows it lists per minute.
  const lengthNodes = nodes.map((n) => (n.id && replacedMediaIds.has(n.id) ? { ...n, data: withoutMediaLength(n.data) } : n))
  const utilityWireSec = listingUtilityWireSecOf(lengthNodes, edges, rerunIds, openValueNodeIds, speechTextCaps)
  const filled = filledIds(prices)
  // How many clips a wire hands on goes by their length too.
  let joined: GraphRuns | undefined
  const itemsOnWire: GraphRuns["itemsOnWire"] = (wire) => (joined ??= runsGiven(lengthNodes, edges, rerunIds, filled)).itemsOnWire(wire)
  /** The runs of a node on these wires, priced: of a video from what each starts from there, or all of them from `start`. */
  const runsOn = (kept: ReadonlyArray<EstimateEdge>, start?: VideoRunStart) => {
    const counted = runsGiven(nodes, kept, rerunIds, filled)
    const wires: RunWireReaders = { ...withListedVoices(runWireReadersOf(lengthNodes, kept, rerunIds, counted, openValueNodeIds, replacedMediaIds), utilityWireSec), itemsOnWire }
    // The listing's own measured walk (a generated voice by its script, as Pitch & Tempo and Dubbing read it).
    const unitsOf: UnitsOf = (n, wired) => graphPricingUnits(n, lengthNodes, wired, rerunIds, utilityWireSec, replacedMediaIds)
    // Several providers on one node: each its run reads, at its own price
    // (`providersOfRun`), as the run estimate and the editor's estimate sum them.
    const showing = lengthsShowing(lengthNodes, (shown) => {
      const wireSec = listingUtilityWireSecOf(shown, edges, rerunIds, openValueNodeIds, speechTextCaps)
      return {
        nodes: shown,
        read: withListedVoices(runWireReadersOf(shown, kept, rerunIds, counted, openValueNodeIds, replacedMediaIds), wireSec),
        unitsOf: (n, wired) => graphPricingUnits(n, shown, wired, rerunIds, wireSec, replacedMediaIds),
      }
    })
    const priced = (node: EstimateNode, runs: number) => pricedRuns(node, runs, nodes, kept, prices, speechTextCaps, unitsOf, wires, rerunIds, showing, start)
    return { counted, priced }
  }
  const { counted, priced: pricedAsDrawn } = runsOn(edges)
  const runsOf = listedRuns(counted, prices)
  // The runs that leave a video without some of its pictures: one its model refuses is never charged.
  const { sets = [], byRow } = prices.leftOutPictures ?? {}
  const listById = new Map(byRow ? nodes.map((n) => [n.id, n] as const) : [])
  const itemsIn = (listId: string) => listItemCount(listById.get(listId)?.data)
  /** All runs of a video may be without the pictures of one set. */
  const withoutASet = sets.map((gone) => ({ targets: new Set([...gone].map((e) => e.target)), ...runsOn(edges.filter((e) => !gone.has(e))) }))
  /** And as many as may be on a row that is blank for it, each as if it started from less. */
  const onBlankRows = (["images", "text"] as const).flatMap((start) => (byRow?.[start].size ? [{ rowsOf: byRow[start], ...runsOn(edges, start) }] : []))
  const readsShortened = prices.shortenedListIds?.size ? reachesIn(nodes, edges)(prices.shortenedListIds) : undefined
  /** What a node's runs are listed at: no less than those of a user who leaves one item in the List behind them. */
  const allRuns = (node: EstimateNode, runs: number): { readonly credits: number; readonly dearest: number; readonly noneBlank: number } => {
    const { id = "" } = node
    const oneItem = nodeRepeats(node.type, node.data)
    /** So many runs, with as many as may be without some pictures where those cost more. */
    const atMost = (made: number) => {
      const given = pricedAsDrawn(node, made)
      const all = dearestRuns(given, made)
      const asMostOf = [{ credits: all, dearest: dearestOf(given) }]
      for (const { targets, priced } of withoutASet) {
        const without = targets.has(id) ? unlessRefused(() => priced(node, made)) : undefined
        if (without) asMostOf.push({ credits: dearestRuns(without, made), dearest: dearestOf(without) })
      }
      const noneBlank = Math.max(...asMostOf.map(({ credits }) => credits))
      for (const { rowsOf, priced } of onBlankRows) {
        const rows = rowsOf.get(id)?.(itemsIn) ?? 0
        if (rows < ROWS_WITH_A_BLANK || made < ROWS_WITH_A_BLANK * oneItem) continue
        const blank = unlessRefused(() => priced(node, made))
        if (!blank) continue
        // The groups of a node are the same whatever they start from: what each run costs more on such a row.
        const more = given.map(({ runs: ofGroup, credits }, i) => ({ runs: ofGroup, credits: Math.max(0, (blank[i]?.credits ?? 0) - credits) }))
        asMostOf.push({ credits: all + dearestRuns(more, Math.min(made, rows * oneItem)), dearest: dearestOf(blank) })
      }
      return { credits: Math.max(...asMostOf.map(({ credits }) => credits)), dearest: Math.max(...asMostOf.map(({ dearest }) => dearest)), noneBlank }
    }
    const listed = atMost(runs)
    return readsShortened?.has(id) && nodeProviders(node.type, node.data) ? { ...listed, credits: Math.max(listed.credits, atMost(oneItem).credits) } : listed
  }
  return nodes.reduce<ListingParts>((sum, node, i) => {
    if (!include(node)) return sum
    const runs = runsOf(node)
    if (runs === 0) return sum
    const byLength = lengthDependentParts(lengthNodes[i]!, lengthNodes, edges, prices, rerunIds, itemsOnWire, replacedMediaIds, speechTextCaps, utilityWireSec)
    const listed = byLength ? undefined : allRuns(node, runs)
    const parts = byLength ? { fixed: byLength.fixed * runs, perMinute: byLength.perMinute * runs } : { fixed: listed!.credits, perMinute: 0 }
    onNode?.(node.id ?? node.type, parts.fixed, parts.perMinute, listed && { count: runs, dearest: listed.dearest, noneBlank: listed.noneBlank })
    return { fixed: sum.fixed + parts.fixed, perMinute: sum.perMinute + parts.perMinute }
  }, NO_PARTS)
}

/**
 * How many of its price row an estimate quotes a node at, in its graph: an
 * Apply EDL render at the minutes it will render (`resolveApplyEdlEstimateMinutes`,
 * `@nodaro/render-rules` — the one rule the editor's estimate reads too,
 * decided 2026-10-07), every other node as `estimatePricingUnits` does. The
 * run estimate (`sumEstimatedNodes`) and the listing (`sumListingParts`)
 * both read it. Before this the run estimate priced every render at the
 * one-minute floor, under the editor's estimate of the same graph (a Trailer
 * at 2 minutes, a Tighten of an episode of unknown length at the 180-minute
 * ceiling), so a precheck could pass a run whose render reserve was refused.
 *
 * `rerunIds` are the nodes the priced run executes: a plan among them
 * re-plans, so its mode decides the length (an unknown episode at the
 * 180-minute cap); a saved plan outside them hands on its own length, which
 * is exact. A render with no id cannot be placed in the graph and quotes the
 * ceiling — never under-quote.
 *
 * These are the render's minutes at the 180-minute cap; the listing itself
 * lists a length that follows the episode per minute (`lengthDependentParts`).
 * Both estimates multiply by the runs a node makes (`runsOfNode`).
 */
export function graphPricingUnits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  /** Undefined when the caller sent no wiring: unknown, so never the one-minute floor. */
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  /** The measured walk a Topaz upscale's video is read by (the caller's, with an app listing's open inputs); else one over this graph and run set. */
  measuredSec: MeasuredWireSecOf = measuredWireLengthOf(nodes, edges, rerunIds),
  /** Sources whose recording the app user replaces (a listing's): a Topaz upscale reads no size or rate from their sample. */
  replacedMediaIds: ReadonlySet<string> = new Set(),
): number {
  // Speaker Frames: the blocks of the edit wired in when it is known now; a
  // length not known before the run, 180 min on each camera the run will
  // frame (at most 6); else the 180 min × 6 cameras ceiling
  // (`speakerFramesEstimateBlocks`, the one rule the editor reads too). No
  // wiring sent: the ceiling, unless the node's own edit gives the frames.
  if (node.type === "speaker-frames") {
    const self = { id: node.id ?? "", type: node.type, data: node.data }
    if (edges === undefined || !node.id) {
      const inline = node.data?.edl
      return inline === undefined || inline === null || inline === "" ? SPEAKER_FRAMES_CEILING_BLOCKS : speakerFramesEstimateBlocks(self, [], [], rerunIds)
    }
    return speakerFramesEstimateBlocks(self, listingGateNodes(nodes), listingGateEdges(edges), rerunIds)
  }
  // Topaz video upscale: the units its hold reads (`topazVideoQuoteUnits`, the
  // editor's rule) — its target over the length its video wire gives as the
  // measured walk reads it (a node that runs at the length it will produce plus
  // one frame of slack, the hold counting the video stream's frames), and the
  // clip's known frame and declared rate (`topazWiredSource`: "Same as source"
  // and an old factor read them; a recording an app's user replaces says
  // nothing of their file); unknown, a 10-second clip, 16:9, 30 fps. The run
  // measures the real clip before it reserves (lib/topaz-video-plan.ts).
  if (node.type === "video-upscale" && isTopazVideoUpscaleNode(node)) {
    const wired = withWiredSettings(node, nodes, edges ?? [])
    const sec = edges && node.id
      ? edges.filter((e) => e.target === node.id).map((e) => measuredSec(e.source, "video-upscale:topaz")).find((v) => v !== undefined)
      : undefined
    const source = edges && node.id ? topazWiredSource(node.id, listingGateNodes(nodes), listingGateEdges(edges), rerunIds, replacedMediaIds) : {}
    return topazVideoQuoteUnits(wired.data ?? {}, sec, source)
  }
  // Lip Sync on a model charged per second of its audio (OmniHuman 2.0): the
  // billed seconds of its `audio` wire as the measured walk reads it (0.1 s
  // slack on audio made in the run, a quarter second after a Dubbing or an
  // Audio Isolation; a voice made again in the run at the take
  // it holds, a minimum; in a listing, a voice by its script; an AAC recording
  // at its decoded length, a frame past its record: `LIP_SYNC_AUDIO_WIRE_READ_OPTIONS`)
  // — or, not known, the editor's minimum (decided 2026-11-14): the 15-second
  // stand-in, or with no audio to play the length the node measured at its last
  // run (`lipSyncRateQuoteSeconds`, the editor's own rule). The run measures the
  // real audio — its decoded samples — before it reserves (lib/lip-sync-inputs.ts)
  // and charges it.
  if (node.type === "lip-sync") {
    const wired = withWiredSettings(node, nodes, edges ?? [])
    const rate = lipSyncAudioRateOf(wired.data?.provider, wired.data?.resolution)
    if (rate) {
      const source = lipSyncAudioSourceId(node, nodes, edges)
      const sec = source === undefined ? undefined : measuredSec(source, "lip-sync", rate.centiseconds ? { ...LIP_SYNC_AUDIO_WIRE_READ_OPTIONS, decodedAudioLength: "aac-frames" } : LIP_SYNC_AUDIO_WIRE_READ_OPTIONS)
      return lipSyncRateQuoteSeconds(rate, sec, source !== undefined, node.data)
    }
  }
  // Motion Transfer (every model and size per second): its four-second rate
  // row × the billed seconds ÷ 4, at the length its `video` wire gives as the
  // walk reads it (with its slack), else the most its orientation runs
  // (`motionTransferEstimateSeconds`, the editor's rule too). The run reads the
  // real video before it holds anything. A Wan Animate floor is applied where
  // the price table is at hand (`motionTransferFloorCredits`).
  if (node.type === "motion-transfer") {
    const data = withWiredSettings(node, nodes, edges ?? []).data ?? {}
    const provider = typeof data.provider === "string" && data.provider !== "" ? data.provider : "kling"
    const rate = motionTransferRateOf(provider, data.resolution)
    const sec = motionTransferVideoSecOf(node, edges, (sourceId) => measuredSec(sourceId, "motion-transfer"))
    return motionTransferEstimateSeconds(provider, data.characterOrientation, sec) / rate.rateSeconds
  }
  // Video to Video on HappyHorse Edit / Wan 2.7 VideoEdit, at the length its
  // `video` wire gives as the wire-length walk reads it, else the model's
  // longest clip — the rule getNodeModelIdentifier read for the id. HappyHorse
  // Edit: its rate row × the billed seconds ÷ 4. Wan 2.7 VideoEdit: the row of
  // its seconds, once.
  if (node.type === "video-to-video") {
    const data = withWiredSettings(node, nodes, edges ?? []).data ?? {}
    const provider = data.provider
    if (isClipPricedV2vProvider(provider)) {
      const sec = videoToVideoClipSecOf(node, edges, (sourceId) => measuredSec(sourceId, measuredInputStepId("video-to-video", provider)))
      return videoToVideoEstimatePrice(provider, videoToVideoSentResolution(provider, data.v2vResolution), data.videoEditDuration, sec).units ?? 1
    }
  }
  // Audio Isolation: one per-10-second unit per started ten seconds of the
  // audio its `audio` wire gives as the shared wire-length walk reads it (with its
  // slack), else the 30-minute cap's 180 (`audioIsolationEstimateUnits`, the
  // editor's rule too). The run reads the real audio before it holds anything.
  if (node.type === "audio-isolation") {
    return audioIsolationEstimateUnits(audioIsolationWireSecOf(node, edges, (sourceId) => measuredSec(sourceId, "audio-isolation")))
  }
  // Voice Changer: one per-10-second unit per started ten seconds of the audio
  // it revoices — its `video` wire's when one is wired, else its `audio`
  // wire's — as the shared wire-length walk reads it (with its slack), else the
  // 5-minute cap's 30 (`voiceChangerEstimateUnits`, the editor's rule too). The
  // run reads the real audio before it holds anything.
  if (node.type === "voice-changer") {
    return voiceChangerEstimateUnits(voiceChangerWireSecOf(node, edges, (sourceId) => measuredSec(sourceId, "voice-changer")))
  }
  // Nodaro Video Upscale: its tier's four-second row × the billed seconds ÷ 4,
  // at the length its video wire gives as the measured walk reads it, with
  // Topaz's one frame of slack on a clip a node makes (the run bills the clip
  // it measures, rounded up to a whole second), else the estimate's 10 s — a
  // minimum, as Topaz's; at most the 60-second limit, the most a run bills;
  // billed as a run bills it (`nodaroVideoUpscaleEstimateUnits`). A clip the
  // graph knows is past the limit is left out by `estimateNodeCredits` before
  // it asks for units.
  // Topaz Rhea: its target's one-second row × the billed seconds, at the
  // length its video wire gives as the measured walk reads it (with its slack
  // on a clip a node makes), else the estimate's 10 s; billed as a run bills
  // it (`topazRheaEstimateUnits`). The run measures the real clip before it
  // holds anything, and the hold is the charge.
  if (node.type === "video-upscale" && isTopazRheaVideoUpscaleNode(node)) {
    return topazRheaEstimateUnits(videoUpscaleWireSec(node, edges, (sourceId) => measuredSec(sourceId, "video-upscale:rhea")))
  }
  // Its mode (`nodaroEstimateMode`, the run's own decision) picks the rule:
  // sharp as above; transparent the exact length in 1/64 s steps, as Topaz
  // Rhea bills it (the measuring step of the rule it bills by).
  if (node.type === "video-upscale" && isNodaroVideoUpscaleNode(node)) {
    const mode = nodaroEstimateMode(node, nodes, edges, rerunIds, (sourceId) => measuredSec(sourceId, "video-upscale:rhea"))
    const step = mode === "sharp" ? "video-upscale:nodaro" : "video-upscale:rhea"
    return nodaroVideoUpscaleModeEstimateUnits(mode, videoUpscaleWireSec(node, edges, (sourceId) => measuredSec(sourceId, step)))
  }
  // Extend Video on Seedance 2.5: (seconds sent + seconds added) ÷ 2 of its
  // two-second row — the source's last 10 s at the length the graph knows it
  // (`extendSourceEstimateSec`, the editor's reading too: an upload's, a made
  // generation's recorded length), the whole window while it does not. The
  // run measures the source before it holds anything.
  if (node.type === "extend-video") {
    const data = withWiredSettings(node, nodes, edges ?? []).data ?? {}
    const extendProvider = canonicalVideoProvider(String(data.provider ?? EXTEND_VIDEO_DEFAULT_PROVIDER))
    if (isSeedanceExtendPricedBySecondsSent(extendProvider)) {
      const sourceSec = edges && node.id
        ? extendSourceEstimateSec({ id: node.id }, listingGateNodes(nodes), listingGateEdges(edges), rerunIds)
        : undefined
      return seedanceExtendPrice({ provider: extendProvider, duration: data.duration, resolution: data.resolution, sourcePictureSec: sourceSec }).units
    }
  }
  if (!isRenderNodeType(node.type)) return estimatePricingUnits(withWiredSettings(node, nodes, edges ?? []))
  if (!node.id) return EDIT_PLAN_MAX_MINUTES
  // No wiring sent (the route's `edges` omitted): the render may be wired to
  // an episode-long edit, so it quotes the ceiling unless its own inline EDL
  // gives a length — "unknown → the pricier answer", as an add-captions'
  // timed-source check reads it. `[]` is a real answer: nothing wired.
  if (edges === undefined) return inlineEdlMinutes(node.data) ?? EDIT_PLAN_MAX_MINUTES
  return resolveApplyEdlEstimateMinutes({ id: node.id, type: node.type, data: node.data }, listingGateNodes(nodes), listingGateEdges(edges), rerunIds)
}

/**
 * The UGC part of a graph that has a UGC Clip (Cloud only), with the nodes its
 * figure already counts — every caller of the per-node sum skips them, the run
 * estimate and the listing alike. `null` when there is none.
 */
async function ugcPartOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  /** A run of a subset: only the parts of these nodes are priced (`estimateUgcPart`). Absent: the whole graph. */
  runNodeIds?: ReadonlySet<string>,
  /** Answers already asked for, by input (`UgcAnswerMemo`): a listing's choices share them. */
  memo?: UgcAnswerMemo,
  /** A listing's reading: a failed estimate throws `UgcPartUnpricedError` instead of counting 0. */
  strict?: boolean,
  /** Asked where there is a video to price: how often the priced run runs a node, where the caller knows more of it than the graph says. */
  runsOf?: () => (node: EstimateNode) => number,
): Promise<{ credits: number; hold: number; skip: (node: EstimateNode) => boolean; perNode: ReadonlyMap<string, NodeEstimate> } | null> {
  if (!hasCredits() || !nodes.some((n) => n.type === "ugc-clip")) return null
  const ugc = await estimateUgcPart(nodes, edges, runNodeIds, memo, strict, runsOf)
  return {
    credits: ugc.credits,
    hold: ugc.hold,
    skip: (n) => UGC_NODE_TYPES.has(n.type) || (n.id !== undefined && ugc.covered.has(n.id)),
    perNode: ugc.perNode,
  }
}

/**
 * The UGC part of a graph, priced through the plugin seam with no payer
 * (`ESTIMATE_CALLER`): the same figure for every caller of `estimateWorkflowCredits`.
 * One estimate per UGC video (`ugcChains`: one per UGC Clips node, each read
 * through its own wires), and each node the video prices at its own part, so
 * two videos are two videos; a node two videos share counts once, at the larger
 * figure (`ugcSumPerNode`). Every other Combine Videos, Video Overlay or Add
 * Captions stays in the per-node sum. A script or creator that hands on what it
 * keeps makes no call and adds nothing.
 *
 * A run of a subset (`runNodeIds`: a Render final, a run of named nodes, a
 * continue-from-failed) prices only the parts of the nodes it executes, read as
 * the editor's run price reads them (`ugcRunSetVideos`: a script, creator or
 * clips that already ran and are not re-executed add nothing; each part times
 * the runs of the node that executes it). `covered` stays every member of every
 * video: the per-node sum leaves them out either way.
 */
/**
 * The estimate's answers already asked for, keyed by the input (its keys sorted): a listing prices
 * many choices whose UGC videos often share an input, and each is asked once.
 */
type UgcAnswerMemo = Map<string, Promise<Awaited<ReturnType<typeof import("../lib/ugc-estimate.js")["estimateUgcRun"]>>>>

const ugcInputKey = (input: object): string => JSON.stringify(input, Object.keys(input).sort())

async function estimateUgcPart(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  runNodeIds?: ReadonlySet<string>,
  memo?: UgcAnswerMemo,
  strict?: boolean,
  runsOf?: () => (node: EstimateNode) => number,
): Promise<{ credits: number; hold: number; covered: ReadonlySet<string>; perNode: ReadonlyMap<string, NodeEstimate> }> {
  // The same reading the editor's run price uses.
  const covered = new Set(ugcChains(nodes, edges).flatMap((c) => c.members.map((m) => m.id)))
  /** The input being asked when the estimate failed: a listing names the choice it stands for. */
  let asking: UgcEstimateInput | undefined
  try {
    // ee -> ee, dynamic only so that this module's graph does not load the quote module on every import.
    const { estimateUgcRun } = await import("../lib/ugc-estimate.js")
    const { ESTIMATE_CALLER } = await import("../lib/ugc-quote.js")
    // Each video to price: its estimate's input and the parts it prices.
    const videos = runNodeIds ? ugcRunSetVideos(nodes, edges, runNodeIds, { runsOf: runsOf?.() }) : ugcGraphVideos(nodes, edges, { runsOf: runsOf?.() })
    const figures: Array<{ id: string; credits: number }> = []
    const holdFigures: Array<{ id: string; credits: number }> = []
    // The nodes whose part the answer marks an estimate (`estimateParts`, the quote's own rule — R58:
    // a clip's reading only when the plugin meters it; the creator check whenever it is metered).
    const estimated = new Set<string>()
    for (const video of videos) {
      const ask = (input: UgcEstimateInput) => {
        asking = input
        if (!memo) return estimateUgcRun(ESTIMATE_CALLER, input)
        const key = ugcInputKey(input)
        const asked = memo.get(key) ?? estimateUgcRun(ESTIMATE_CALLER, input)
        memo.set(key, asked)
        return asked
      }
      const r = await ugcVideoEstimate(video.inputs, ask)
      for (const m of video.parts) {
        figures.push({ id: m.id, credits: r.parts[m.part] * m.runs })
        holdFigures.push({ id: m.id, credits: r.holdParts[m.part] * m.runs })
        // A part that costs something (the editor's rule); never under the rollback (no metered key is priced then; the answer says so too).
        if (r.parts[m.part] > 0 && r.estimateParts?.includes(m.part) && llmMeteredPricing()) estimated.add(m.id)
      }
    }
    const perNode = new Map([...ugcFiguresPerNode(figures)].map(([id, credits]) => [id, { credits, estimate: estimated.has(id) }] as const))
    return { credits: ugcSumPerNode(figures), hold: ugcSumPerNode(holdFigures), covered, perNode }
  } catch (err) {
    // A listing never prices a video it could not price as free: it is refused, naming the choice.
    if (strict) throw new UgcPartUnpricedError(asking, { cause: err })
    console.warn("[estimate] UGC estimate unavailable; UGC nodes counted as 0", err instanceof Error ? err.message : err)
    return { credits: 0, hold: 0, covered, perNode: new Map() }
  }
}

const listingGateNodes = oncePerGraph((nodes: ReadonlyArray<EstimateNode>) =>
  nodes.flatMap((n) => (n.id ? [{ id: n.id, type: n.type, data: n.data, parentId: n.parentId, partOf: n.partOf }] : [])))
type GateEdge = EstimateEdge & { readonly source: string }
const isGateGraph = (edges: ReadonlyArray<EstimateEdge>): edges is GateEdge[] => gateGraphs.has(edges)
const gateGraphs = new WeakSet<ReadonlyArray<EstimateEdge>>()
/** One graph reads as one array, and one that it is read as reads as itself: a wire stays the same object in all of them. */
const listingGateEdges = oncePerGraph((edges: ReadonlyArray<EstimateEdge>): GateEdge[] => {
  if (isGateGraph(edges)) return edges
  const read = edges.flatMap((e): GateEdge[] =>
    e.source ? [{ source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, data: e.data }] : [])
  gateGraphs.add(read)
  return read
})

/**
 * The listing's two parts (`AppListingEstimate`), an upper bound whatever the
 * stop rule's flag says (the listing never asks it). The preview part is the
 * whole graph at its saved settings. Each render the run executes at Preview
 * has its Render final: the render's whole Render final set
 * (`renderFinalRunSet`, what the app runner's Render final runs) with the
 * render at Final and every other render at its saved settings — never cut
 * short at a later render still at Preview. With the flag off a final does
 * not stop there, and the runner's card offers Render final on every render
 * whose take is a Preview, so a node after two Preview renders (in a chain,
 * or fed by both) runs in each of their finals and is priced in each (review
 * round 3, decided 2026-10-06). With the flag on a final stops at a later
 * Preview and that node runs once; the listing then over-quotes by it
 * (accepted; revisit when production turns the flag on).
 */
function* listingEstimate(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  table: ChargedPriceTable,
  publishType: ListingPublishType,
  /** Nodes priced elsewhere (the UGC seam): read as part of the graph, never summed. */
  skip?: (node: EstimateNode) => boolean,
  /** The app's exposed text inputs: an exposed speech text is a ceiling, not the placeholder. */
  speechTextCaps?: ExposedTextCaps,
  /** An app's or component's exposed media inputs (`exposedMediaNodeIds`). A
   *  template, and a call without them, replaces every upload node: never under-quote. */
  replaceableMediaNodeIds?: ReadonlySet<string>,
  /** The nodes whose value the app's user types with no enumerable domain (`listingOpenValues`): a length mapped from one is open. */
  openValueNodeIds?: ReadonlySet<string>,
  /** The inputs one more item of which is priced: an app's or component's Lists its user fills, an app's texts that fill one (`itemInputsOf`). */
  itemInputIds?: ReadonlySet<string>,
  /** A general user's answers (`usecaseViewerForEveryone`): Speaker Map, Speaker Frames. */
  viewer?: UseCaseViewerFlags,
  /**
   * What one further item of each of those adds to the UGC part (priced through its seam, so
   * outside the per-node sum `skip` leaves it out of): added to that input's per-item figure.
   */
  ugcPerItem?: ReadonlyMap<string, number>,
  /** Told each priced node's parts (a use-case node's chain by its steps' ids, its fee under its own id). */
  onNode?: ListingTally,
  /** Told each input's price per further item, at each count it is read at: the listing names the largest. */
  onItem?: (item: FurtherItemPrice) => void,
  /** Nodes the caller has a price for, left out of the sums; a further item is priced with them all the same. */
  isKnown?: (node: EstimateNode) => boolean,
): InSteps<AppListingEstimate> {
  const written = table.writtenListIds || publishType === "template" ? table : withWrittenLists(table, itemInputsOfType("list", nodes, itemInputIds), publishType)
  // The pictures an app's user or a template's cloner replaces are given. A component is given only the inputs it names (its
  // table's own): whoever uses it cannot reach an upload it does not name, so one its creator left empty stays empty.
  const prices = publishType === "component" ? written : withGivenPictures(written, replacedIn(nodes, publishType, replaceableMediaNodeIds))
  // A use-case node lists as the chain it builds (decided 2026-10-13): the
  // preview part is what its run executes (a review-on node stops at its
  // proxy render) plus its fee; each Render final is its whole chain's, the
  // render at final and what follows it, with no fee. Its recordings are a
  // general user's run's (decided 2026-10-20): several only with `multicam`.
  // The expanded graphs below hold no use-case node, so they need no flag.
  const uc = expandUseCaseNodes(nodes, edges, usecaseExpandFlags(viewer))
  if (uc.expanded) {
    // The tally hears the run's preview part and the whole chain's final part, as they are summed.
    const run = yield* listingEstimate(uc.nodes, uc.edges, prices, publishType, skip, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, itemInputIds, undefined, ugcPerItem, onNode && ((id, part, fixed, perMinute) => part === "preview" && onNode(id, part, fixed, perMinute)), undefined, isKnown)
    const whole = expandUseCaseNodes(nodes, edges, { chain: "whole", ...usecaseExpandFlags(viewer) })
    const wholeItems: FurtherItemPrice[] = []
    const finals = yield* listingEstimate(whole.nodes, whole.edges, prices, publishType, skip, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, itemInputIds, undefined, undefined, onNode && ((id, part, fixed, perMinute) => part === "final" && onNode(id, part, fixed, perMinute)), onItem && ((item) => wholeItems.push(item)), isKnown)
    // Each fee counts once per run its node makes (a List's items, Each wires, repeats).
    const reruns = new Set(nodes.flatMap((n) => (n.id && !isFrozenNode(n) ? [n.id] : [])))
    const runsAsSaved = listedRunsOf(nodes, edges, reruns, prices)
    const feesOf = (which: typeof uc.fees, runsOf: (node: EstimateNode) => number) => usecaseFeesTotal(which, (id) => usecaseFeeCredits(prices, id), nodes, runsOf)
    // A further item of an app's List adds its chain's steps and, when it feeds a use-case node, its fee.
    // A List that fans out a use-case node the engines refuse to fan out (one
    // with review on, or one whose own result is a list) lists no such figure:
    // a run of more than one item is refused before it starts (`usecaseFanOutRefused`).
    // So it is with a text that fills such a List.
    const refusedInputs = new Set(
      [...(publishType !== "template" ? itemInputIds ?? [] : [])].filter((inputId) => fansOutRefusedUseCase(inputId, nodes, edges, reruns)),
    )
    const listedInputs = refusedInputs.size > 0 ? new Set([...itemInputIds!].filter((id) => !refusedInputs.has(id))) : itemInputIds
    let previewPerItem = refusedInputs.size > 0 ? 0 : (run.previewPerItem ?? 0)
    const finalPerItem =
      refusedInputs.size > 0
        ? (yield* listingEstimate(whole.nodes, whole.edges, prices, publishType, skip, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, listedInputs)).finalPerItem
        : finals.finalPerItem
    if (publishType !== "template" && listedInputs?.size) {
      const { itemsOf } = furtherItemsIn(nodes, edges, publishType, prices)
      const feeOf = new Map<string, number>()
      for (const inputId of listedInputs) {
        yield
        const items = yield* itemsOf(inputId)
        if (items) feeOf.set(inputId, Math.max(...items.steps.map(({ from }) => feesOf(uc.fees, items.runsWith(from + 1)) - feesOf(uc.fees, items.runsWith(from)))))
      }
      const steps = yield* furtherItemCredits(feeOf.keys(), uc.nodes, uc.edges, prices, publishType, skip, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, ugcPerItem, onItem && ((item) => item.part === "preview" && onItem({ ...item, credits: item.credits + feeOf.get(item.listId)! })))
      for (const [listId, { preview }] of steps) previewPerItem = Math.max(previewPerItem, preview + feeOf.get(listId)!)
    }
    if (onItem) for (const item of wholeItems) if (item.part === "final" && !refusedInputs.has(item.listId)) onItem(item)
    if (onNode) for (const f of uc.fees) onNode(f.nodeId, "preview", feesOf([f], runsAsSaved), 0)
    return {
      preview: run.preview + feesOf(uc.fees, runsAsSaved),
      previewPerMinute: run.previewPerMinute,
      final: finals.final,
      finalPerMinute: finals.finalPerMinute,
      ...(previewPerItem > 0 ? { previewPerItem } : {}),
      ...(finalPerItem ? { finalPerItem } : {}),
    }
  }
  const parts = listingParts(nodes, edges, prices, publishType, (n) => skip?.(n) === true || isKnown?.(n) === true, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, onNode)
  if (publishType === "template" || !itemInputIds?.size) return parts
  // Several such inputs list the largest — never below any one's item.
  const perItem = [...(yield* furtherItemCredits(itemInputIds, nodes, edges, prices, publishType, skip, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, ugcPerItem, onItem)).values()]
  const previewPerItem = Math.max(0, ...perItem.map(({ preview }) => preview))
  const finalPerItem = Math.max(0, ...perItem.map(({ final }) => final))
  return previewPerItem > 0 || finalPerItem > 0 ? { ...parts, previewPerItem, finalPerItem } : parts
}

/** A computation that stops where the server's other requests may have a turn. */
type InSteps<T> = Generator<void, T>

/** All of it, at once. */
function atOnce<T>(steps: InSteps<T>): T {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** All of it, with a turn at each of its stops. */
async function takingTurns<T>(steps: InSteps<T>, takeTurn: () => Promise<void>): Promise<T> {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    await takeTurn()
  }
}

/** What one pricing of a graph was told of each node (`ListingTally`), by part and node. */
type ToldOfNodes = Map<string, { readonly fixed: number; readonly perMinute: number; readonly runs?: ListedRuns }>
const tellInto = (told: ToldOfNodes): ListingTally => (nodeId, part, fixed, perMinute, runs) => {
  const before = told.get(`${part}:${nodeId}`)
  told.set(`${part}:${nodeId}`, {
    fixed: (before?.fixed ?? 0) + fixed,
    perMinute: (before?.perMinute ?? 0) + perMinute,
    // A node in several Render finals runs in each.
    ...(runs && { runs: { count: runs.count + (before?.runs?.count ?? 0), dearest: Math.max(runs.dearest, before?.runs?.dearest ?? 0), noneBlank: runs.noneBlank + (before?.runs?.noneBlank ?? 0) } }),
  })
}

/**
 * What a further item of each List the app's user fills adds to the listing
 * (decided 2026-10-07), or a further line of a text of theirs that fills one:
 * the saved items are in its parts; each further one is priced at the runs it
 * adds, each at the dearest that a further row can make, or at the difference it
 * makes where that is more, at the counts `furtherItemsIn` reads it at, of which
 * the listing names the largest. Only the nodes that may read the input are
 * priced (it costs nothing itself): every other costs the same at any count of
 * it. All the inputs are priced from the one graph as saved.
 */
function* furtherItemCredits(
  listIds: Iterable<string>,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  publishType: ListingPublishType,
  skip: ((node: EstimateNode) => boolean) | undefined,
  speechTextCaps: ExposedTextCaps | undefined,
  replaceableMediaNodeIds: ReadonlySet<string> | undefined,
  openValueNodeIds: ReadonlySet<string> | undefined,
  ugcPerItem: ReadonlyMap<string, number> | undefined,
  onItem: ((item: FurtherItemPrice) => void) | undefined,
): InSteps<ReadonlyMap<string, { readonly preview: number; readonly final: number }>> {
  const { itemsOf, fedBy } = furtherItemsIn(nodes, edges, publishType, prices)
  // With exactly so many items: what a shorter List may cost is in the parts it is added to.
  const table = { ...prices, shortenedListIds: undefined }
  const pricedOn = (graph: ReadonlyArray<EstimateNode>, fed: ReadonlySet<string>): ToldOfNodes => {
    const told: ToldOfNodes = new Map()
    listingParts(graph, edges, table, publishType, (n) => n.id === undefined || n.type === "list" || !fed.has(n.id) || skip?.(n) === true, speechTextCaps, replaceableMediaNodeIds, openValueNodeIds, tellInto(told))
    return told
  }
  const ids = [...listIds]
  let asSaved: ToldOfNodes | undefined
  const perItem = new Map<string, { readonly preview: number; readonly final: number }>()
  for (const listId of ids) {
    yield
    const list = yield* itemsOf(listId)
    if (!list) continue
    const [first] = list.steps
    // One step may begin where another ended: a count is priced once.
    const priced = new Map<number, ToldOfNodes>()
    const at = function* (count: number): InSteps<ToldOfNodes> {
      const graph = list.withItems(count)
      if (graph === nodes) return (asSaved ??= pricedOn(nodes, fedBy(ids)))
      const known = priced.get(count)
      if (known) return known
      yield
      const told = pricedOn(graph, list.fed)
      priced.set(count, told)
      return told
    }
    const creditsOf = (told: ToldOfNodes, key: string) => (told.get(key)?.fixed ?? 0) + (told.get(key)?.perMinute ?? 0) * EDIT_PLAN_MAX_MINUTES
    // What each item adds between two counts of them.
    const added = function* (step: number, from: number, to: number): InSteps<{ readonly preview: number; readonly final: number }> {
      const [one, two, over] = [yield* at(from), yield* at(to), list.everyRowAt === undefined ? undefined : yield* at(list.everyRowAt)]
      /** One more run may be on any row of the lists beside this one: it counts as the dearest of them, or as what the items between the two counts add where that is more. */
      const moreOf = (key: string) => {
        const [ranBefore, runs] = [one.get(key)?.runs, two.get(key)?.runs]
        const perRun = Math.max(runs?.dearest ?? 0, over?.get(key)?.runs?.dearest ?? 0)
        // From the third row on one may be blank: a listing that counts it is held to the dearest of its runs, not to what all rows together may cost more from there.
        const more = ranBefore && runs ? runs.noneBlank - ranBefore.noneBlank : creditsOf(two, key) - creditsOf(one, key)
        return Math.max(more, runs ? Math.max(0, runs.count - (ranBefore?.count ?? 0)) * perRun : -Infinity)
      }
      const more = (part: "preview" | "final") => Math.ceil([...list.fed].reduce((sum, id) => sum + moreOf(`${part}:${id}`), 0) / (to - from))
      // The UGC part is the app run's (the preview part): what one more item adds to it.
      const [preview, final] = [more("preview") + (ugcPerItem?.get(listId) ?? 0), more("final")]
      onItem?.({ listId, step, part: "preview", credits: preview })
      onItem?.({ listId, step, part: "final", credits: final })
      return { preview, final }
    }
    const most = { preview: 0, final: 0 }
    for (const [step, from, to] of [
      ...list.steps.map(({ step, from }) => [step, from, from + 1] as const),
      ...list.reached.map((count) => [count, first!.from, count] as const),
    ]) {
      const { preview, final } = yield* added(step, from, to)
      most.preview = Math.max(most.preview, preview)
      most.final = Math.max(most.final, final)
    }
    perItem.set(listId, most)
  }
  return perItem
}

/**
 * Asked of some nodes, answers with them and every other whose price may turn
 * on them: along the wires, between a group and its members, and from a node a
 * setting is mapped from to the node that holds the mapping. More than a price
 * reads, never less: a listing prices only these where nothing else changed.
 */
function reachesIn(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>): (ids: Iterable<string>) => ReadonlySet<string> {
  const readers = new Map<string, string[]>()
  const reads = (reader: string | undefined, source: unknown) => {
    if (reader === undefined || typeof source !== "string") return
    const known = readers.get(source)
    if (known) known.push(reader)
    else readers.set(source, [reader])
  }
  for (const e of edges) reads(e.target, e.source)
  for (const { id, parentId, data } of nodes) {
    reads(parentId ?? undefined, id)
    reads(id, parentId)
    for (const mapping of Object.values((data?.fieldMappings ?? {}) as Record<string, { readonly sourceNodeId?: unknown } | null | undefined>)) reads(id, mapping?.sourceNodeId)
  }
  return (ids) => {
    const reached = new Set(ids)
    // The set grows while it is walked.
    for (const id of reached) for (const reader of readers.get(id) ?? []) reached.add(reader)
    return reached
  }
}

/** The most items a list beside a List its user fills, or a text, may have for that one to be priced as it outgrows it: lists made of lists reach millions. */
const LONGEST_LIST_OUTGROWN = 10_000
/** Of the nodes that a List outgrows at counts of their own, at how many counts they are looked for. */
const OUTGROWN_APART_AT_MOST = 3

/** A count of a List's items that one more is priced from. */
interface FurtherItemStep {
  /** The step its price is compared by over the runs of a listing (`FurtherItemPrice`). */
  readonly step: number
  readonly from: number
}

/** How many rows a video has at least of which one is blank in a list that runs it: such a list holds two values or more. */
const ROWS_WITH_A_BLANK = 3

/** Where a further item of one List is priced (`furtherItemsIn`). */
interface FurtherItems {
  /** The graph with so many items in the List: the graph itself at as many as it was saved with. */
  readonly withItems: (count: number) => ReadonlyArray<EstimateNode>
  /** How often a node of that graph is listed as run. */
  readonly runsWith: (count: number) => (node: EstimateNode) => number
  readonly steps: ReadonlyArray<FurtherItemStep>
  readonly reached: ReadonlyArray<number>
  /** With so many items its rows have stood beside each row of the lists it runs a node with; unset where the steps read them all. */
  readonly everyRowAt?: number
  /** The List and every node that may read it. */
  readonly fed: ReadonlySet<string>
}

/**
 * Where one further item of each List the app's user fills is priced: from its
 * saved items (at least one: an empty List runs its fan-out once), and, where a
 * longer list beside it hides that step, once it has outgrown that list. A node
 * two lists feed runs once per item of the longer one: until then an item of
 * the shorter one adds nothing, from then on each adds a run. One more is
 * priced after the last of them: a run on a row of its own may cost less than
 * the ones before it, or more. `everyRowAt` is where its rows have stood beside
 * every row of the Lists it runs a node with, for the dearest run of them all.
 *
 * A wire may bring a node only some of the List's rows, so that no one count
 * runs all of them again: the first five beside a list of three, or those from
 * the third row on. Those it can run again are priced together, from the count
 * where the last of them starts to; one that has stopped by then, or that only
 * every so many rows run, from a count of its own. A List that its app's page
 * stops at or below the length of the list beside it (`appListItemLimit`) never
 * outgrows it there, so that node keeps the other list's runs. A component's
 * caller may wire in a list of any length, up to `LONGEST_LIST_OUTGROWN` here.
 *
 * A video may cost more a run before it is run more often: once its prompts are
 * as many as the pictures beside them, a run is one of the prompts, and its
 * picture a reference instead of what it starts from. `reached` names those
 * counts; the items that lead up to one share what it adds. Not looked for: a
 * shorter list with a blank row that starts over beside a blank one of this.
 *
 * A text of the user's that fills a List is asked about as that List is, its
 * lines for the items (`textLinesIn`): no page stops it.
 *
 * Every input of a graph is asked about on its own, the others as saved: what
 * is read of the graph with all of them so is read once. A graph of thousands of
 * nodes is read at a dozen counts for one input: another request may have a turn
 * between two of them.
 */
function furtherItemsIn(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  publishType: ListingPublishType,
  /** The pictures the graph is priced with: the inputs its user fills, and the Lists of theirs some of the runs it stands for go without. */
  pictures: FilledInputs & Pick<ChargedPriceTable, "leftOutPictures"> = {},
): {
  readonly itemsOf: (inputId: string) => InSteps<FurtherItems | undefined>
  /** These nodes and every one that may read them. */
  readonly fedBy: (ids: Iterable<string>) => ReadonlySet<string>
} {
  const fedBy = reachesIn(nodes, edges)
  const reruns = runRerunIds(nodes, undefined)
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const))
  const isVideo = (id: string) => nodeById.get(id)?.type === "generate-video"
  /** The runs each node of a graph makes; how many rows that hold a value run a video, and what it starts from in them, given its user's pictures and without. */
  const read = (graph: ReadonlyArray<EstimateNode>) => {
    const listed = listedRunsOf(graph, edges, reruns, pictures)
    let ofVideos: ReadonlyArray<GraphRuns["videoRuns"]> | undefined
    const videoRuns = () => (ofVideos ??= [new Set<EstimateEdge>(), ...(pictures.leftOutPictures?.sets ?? [])].map((gone) =>
      runsGiven(graph, edges.filter((e) => !gone.has(e)), reruns, pictures.givenPictureIds).videoRuns))
    const counted = new Map<string | undefined, number>()
    const runsOf = (node: EstimateNode): number => {
      const count = counted.get(node.id) ?? listed(node)
      counted.set(node.id, count)
      return count
    }
    return {
      runsOf,
      runs: (id: string): number => runsOf(nodeById.get(id)!),
      filledRows: (id: string) => videoRuns()[0]!(id)?.count ?? 1,
      starts: (id: string) => videoRuns().map((runsOfVideo) => runsOfVideo(id)?.start).join(),
    }
  }
  /** The Lists wired into these nodes start over at counts of their own: after how many rows they all do so together. One that a text fills has the text's own. */
  const itemsToMeetEveryRow = (inputId: string, isText: boolean, fed: ReadonlySet<string>): number => {
    const beside = new Set(edges.flatMap((e) => (e.source && e.source !== inputId && !(isText && fed.has(e.source)) && fed.has(e.target) && nodeById.get(e.source)?.type === "list" ? [e.source] : [])))
    const counts = new Set([...beside].map((id) => Math.max(1, listItemCount(nodeById.get(id)!.data))))
    const common = (a: number, b: number): number => (b === 0 ? a : common(b, a % b))
    // One list alone is read to its end where this List outgrows it.
    return counts.size < 2 ? 0 : [...counts].reduce((all, count) => Math.min(LONGEST_LIST_OUTGROWN, (all * count) / common(all, count)), 1)
  }
  let asSaved: ReturnType<typeof read> | undefined
  const linesOf = textLinesIn(nodes, edges)
  const itemsOf = function* (inputId: string): InSteps<FurtherItems | undefined> {
    const input = nodeById.get(inputId)
    const lines = input?.type === "text-prompt" ? linesOf(inputId) : undefined
    if (!input || (input.type !== "list" && !lines)) return undefined
    // One more line costs the same however many there are, once they outgrow the lists beside them and the rows saved in its own.
    const itemsHeld = lines ? Math.min(lines.held, Math.max(LONGEST_LIST_OUTGROWN, lines.rowsSaved)) : listItemCount(input.data)
    const saved = Math.max(1, itemsHeld)
    const graphs = new Map<number, ReadonlyArray<EstimateNode>>(lines ? [] : [[itemsHeld, nodes]])
    const withItems = (count: number) => {
      const graph = graphs.get(count) ?? lines?.withLines(count) ?? nodes.map((n) => (n.id === inputId ? { ...n, data: withListItemCount(n.data, count) } : n))
      graphs.set(count, graph)
      return graph
    }
    const reads = new Map<number, ReturnType<typeof read>>()
    const readAt = (count: number) => {
      const graph = withItems(count)
      const known = reads.get(count) ?? (graph === nodes ? (asSaved ??= read(nodes)) : read(graph))
      reads.set(count, known)
      return known
    }
    const most = publishType === "app" && !lines ? appListItemLimit(input.data) : Infinity
    const fed = fedBy([inputId])
    const { byRow } = pictures.leftOutPictures ?? {}
    const mayBeBlankInARow = byRow !== undefined && [...byRow.images.keys(), ...byRow.text.keys()].some((id) => fed.has(id))
    /** A count, and the one after it while the List takes an item more than that. */
    const andTheNext = (from: number) => (from + 2 <= most ? [from, from + 1] : [from])
    const priced = (outgrown?: number, reached: ReadonlyArray<number> = [], apart: ReadonlyArray<number> = []): FurtherItems => {
      const last = outgrown ?? saved
      // Rows without some of a video's pictures count from the third on (`sumListingParts`): the two items that lead up to it share that.
      const leadsUp = saved === 1 && last < ROWS_WITH_A_BLANK && mayBeBlankInARow && most >= ROWS_WITH_A_BLANK
      const counts = leadsUp
        ? [saved, ...(most > ROWS_WITH_A_BLANK ? [ROWS_WITH_A_BLANK] : [])]
        : [...(outgrown === undefined ? [] : [saved]), ...andTheNext(last)]
      const together = itemsToMeetEveryRow(inputId, lines !== undefined, fed)
      return {
        withItems,
        runsWith: (count) => readAt(count).runsOf,
        ...(together > last + 1 && { everyRowAt: Math.min(most, together, LONGEST_LIST_OUTGROWN) }),
        steps: [...counts.map((from, step) => ({ step, from })), ...[...new Set(apart.flatMap(andTheNext))].filter((from) => !counts.includes(from)).map((from) => ({ step: -from, from }))],
        reached: leadsUp ? [...reached, ROWS_WITH_A_BLANK] : reached,
        fed,
      }
    }
    // The nodes it feeds that a further item does not run again.
    const [now, next] = [readAt(saved), readAt(saved + 1)]
    const held = [...fed].filter((id) => id !== inputId && nodeById.has(id) && next.runs(id) <= now.runs(id))
    if (held.length === 0) return priced()

    /** How many items run a node, each as often as its Repeat says: a step of a use-case node, with that node. */
    const itemsBehind = (id: string): number => {
      const { partOf } = nodeById.get(id)!
      const runner = (partOf?.node ?? nodeById.get(id)) as EstimateNode
      return Math.ceil(now.runsOf(runner) / nodeRepeats(runner.type, runner.data))
    }
    // Those that enough of its items do: another list sets how often they run until then. One that gathers them all never does.
    const readUpTo = Math.min(most, LONGEST_LIST_OUTGROWN + 1)
    const full = readAt(readUpTo)
    // A node another of the user's Lists runs too: in a run without that one, this List may set how often it runs.
    const freed = new Set([...(pictures.leftOutPictures?.lists ?? [])].flatMap((e) => (e.source === inputId ? [] : [e.target])))
    const mayOutgrow = held.filter((id) => full.runs(id) > now.runs(id) || (freed.has(id) && itemsBehind(id) <= LONGEST_LIST_OUTGROWN))
    const isRunAgain = (id: string, from: number) => readAt(from + 1).runs(id) > readAt(from).runs(id)
    // Of a node's lists the longest runs it: this one sets how often once it is as long as the others.
    const level = Math.max(saved, Math.min(LONGEST_LIST_OUTGROWN, Math.max(2, ...mayOutgrow.map(itemsBehind))))
    const outgrown = mayOutgrow.filter((id) => isRunAgain(id, level))
    /** The fewest of its items from which one more has run every one of these more often than now: with as many as are read, all do. */
    const fewestThatRun = function* (ids: ReadonlyArray<string>): InSteps<number> {
      const runsAll = (count: number) => {
        const then = readAt(count)
        return ids.every((id) => then.runs(id) > now.runs(id))
      }
      let [fewer, more] = [saved, readUpTo]
      // The lists beside it are short, most often: longer and longer Lists are read, not half of the longest.
      for (let count = Math.max(saved, level) + 1; count < more; count *= 2) {
        yield
        if (runsAll(count)) more = count
        else fewer = count
      }
      while (more - fewer > 1) {
        yield
        const between = Math.floor((fewer + more) / 2)
        if (runsAll(between)) more = between
        else fewer = between
      }
      return fewer
    }
    const apart: number[] = []
    let left = mayOutgrow.filter((id) => !outgrown.includes(id) && full.runs(id) > now.runs(id))
    while (left.length > 0 && apart.length < OUTGROWN_APART_AT_MOST) {
      const from = yield* fewestThatRun(left)
      apart.push(from)
      left = left.filter((id) => !isRunAgain(id, from))
    }
    // The list with the most values sets what a run is, so one with blank rows gives way before this List is as long.
    const videos = held.filter(isVideo)
    const reached = [...new Set(videos.flatMap((id) => [now.filledRows(id), now.filledRows(id) + 1, itemsBehind(id)]))].filter((count) => {
      if (count <= saved + 1 || count > Math.min(most, LONGEST_LIST_OUTGROWN)) return false
      const then = readAt(count)
      return videos.some((id) => then.starts(id) !== now.starts(id))
    })
    if (outgrown.length === 0) return priced(undefined, reached, apart)
    // The item it outgrows them with may start the runs over too: those that lead up to it share that, and one more is priced after it.
    const startsOver = reached.includes(level + 1) && outgrown.some((id) => isVideo(id) && readAt(level).starts(id) !== readAt(level + 1).starts(id))
    return priced(startsOver ? level + 1 : level, reached, apart)
  }
  return { itemsOf, fedBy }
}

/** The columns of a List. One of the oldest has none: it holds one text, an item per line. */
const listColumnsOf = (data: Record<string, unknown> | undefined): ReadonlyArray<{ readonly handleId?: unknown; readonly connectedSourceId?: unknown } | null> =>
  Array.isArray(data?.columns) ? data.columns : []

/** A List's items as a run iterates them: its rows, or the lines of its one text when it has no columns. */
function listItemCount(data: Record<string, unknown> | undefined): number {
  const items = typeof data?.items === "string" && listColumnsOf(data).length === 0 ? data.items.split("\n").map((x) => x.trim()).filter(Boolean) : []
  if (items.length > 0) return items.length
  return Array.isArray(data?.rows) ? data.rows.length : 0
}

/** How many items a List holds, and each of its columns: none in one that a wire filled last time, which a run clears first. */
function cellsHeld(data: Record<string, unknown> | undefined): (handleId?: string | null) => number {
  const rows: readonly unknown[] = Array.isArray(data?.rows) ? data.rows : []
  const all = listItemCount(data)
  const inColumn = new Map<unknown, number>()
  for (const [i, column] of listColumnsOf(data).entries()) {
    if (column?.handleId && !inColumn.has(column.handleId)) inColumn.set(column.handleId, column.connectedSourceId ? 0 : rows.filter((row) => cellOf(row, i)).length)
  }
  return (handleId) => (handleId ? inColumn.get(handleId) : undefined) ?? all
}

/**
 * Does List `inputId`, or a text of the user's that fills one, fan out a use-case node both engines refuse to run once
 * per item (`usecaseFanOutRefused`: review on, or its own result is a list)? Asked of how often
 * it runs with one item and with more, never of reachability: a node the List
 * reaches through a step that gathers its items (a Combine) runs once, and is
 * never refused. A frozen node never runs.
 */
function fansOutRefusedUseCase(
  inputId: string,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  rerunIds: ReadonlySet<string>,
): boolean {
  const lines = textLinesIn(nodes, edges)(inputId)
  // The rows saved in a List are there at any number of lines: only a line past them is one more.
  const several = lines ? 1 + Math.min(LONGEST_LIST_OUTGROWN, nodes.reduce((most, n) => (n.type === "list" ? Math.max(most, listItemCount(n.data)) : most), 1)) : 2
  const runsWith = (count: number) =>
    runsGiven(lines?.withLines(count) ?? nodes.map((n) => (n.id === inputId ? { ...n, data: withListItemCount(n.data, count) } : n)), edges, rerunIds, new Set([inputId])).nodeRuns
  const [one, more] = [runsWith(1), runsWith(several)]
  return nodes.some((n) => n.id !== undefined && !isFrozenNode(n) && usecaseFanOutRefused(n) && runsOfNode(n, more) > runsOfNode(n, one))
}

/** What stands for words not written yet. */
const WRITTEN_IN = "written in"
/** What stands for a value not written yet, in a column of pictures, clips or sound. */
const NOT_WRITTEN_YET: Readonly<Record<string, string>> = { image: "https://given/picture.png", video: "https://given/clip.mp4", audio: "https://given/sound.mp3" }

/** Each List's data as {@link withEveryCell} fills it in: a listing asks for it at every pricing. */
const FILLED_IN = new WeakMap<Record<string, unknown>, Record<string, unknown>>()

/** What a row of a List holds in one of its columns. */
const cellOf = (row: unknown, i: number): string => (Array.isArray(row) && typeof row[i] === "string" ? row[i].trim() : "")

/**
 * A List's data with every cell of its rows written in, and at least one row: its own values, and in a blank cell one
 * like the others of its column, else what the column holds.
 */
function withEveryCell(data: Record<string, unknown> | undefined): Record<string, unknown> {
  const columns = listColumnsOf(data)
  if (!data || columns.length === 0) return data ?? {}
  const known = FILLED_IN.get(data)
  if (known) return known
  const rows: unknown[] = Array.isArray(data.rows) ? data.rows : []
  const like = columns.map((column, i) => rows.map((row) => cellOf(row, i)).find(Boolean) ?? NOT_WRITTEN_YET[listColumnMediaType("list", data, column?.handleId as string) ?? ""] ?? WRITTEN_IN)
  const filled = { ...data, rows: (rows.length > 0 ? rows : [[]]).map((row) => like.map((value, i) => cellOf(row, i) || value)) }
  FILLED_IN.set(data, filled)
  return filled
}

/** A List's data without the cells saved in some of its columns. A row that held a value is a row still: past the columns it says so. */
const withBlankColumns = (data: Record<string, unknown> | undefined, isBlank: (handleId: unknown) => boolean): Record<string, unknown> => {
  const columns = listColumnsOf(data)
  const rows: unknown[] = Array.isArray(data?.rows) ? data.rows : []
  return { ...data, rows: rows.map((row) => (Array.isArray(row) ? [...columns.map((column, i) => (isBlank(column?.handleId) ? "" : row[i])), columns.some((column, i) => !column?.connectedSourceId && cellOf(row, i)) ? WRITTEN_IN : ""] : row)) }
}

/** A List's data before anyone fills it. */
const withNoItems = (data: Record<string, unknown> | undefined): Record<string, unknown> => ({ ...data, rows: [], items: "" })

/** A List's data holding `count` items: its own, then copies of its last (or a placeholder, blank where a column takes a picture, a clip or sound). */
function withListItemCount(data: Record<string, unknown> | undefined, count: number): Record<string, unknown> {
  const d = data ?? {}
  const columns = listColumnsOf(d)
  const items = typeof d.items === "string" && columns.length === 0 ? d.items.split("\n").map((x) => x.trim()).filter(Boolean) : []
  const rows: unknown[] = Array.isArray(d.rows) ? d.rows : []
  if (items.length === 0 && (rows.length > 0 || columns.length > 0)) {
    const last = rows.at(-1) ?? columns.map((column) => (listColumnMediaType("list", d, column?.handleId as string) ? "" : "item"))
    return { ...d, items: "", rows: Array.from({ length: count }, (_, i) => rows[i] ?? last) }
  }
  return { ...d, items: Array.from({ length: count }, (_, i) => items[i] ?? items[items.length - 1] ?? `item ${i + 1}`).join("\n") }
}

/** A graph whose user leaves these short. A run reads the first wire into a List's column alone: one that brings nothing leaves it to its own cells. */
function leftShort(nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>, short: readonly LeftShort[]): { readonly nodes: ReadonlyArray<EstimateNode>; readonly wires: ReadonlyArray<EstimateEdge> } {
  const oneItemIn = new Set(short.flatMap(({ of, pip }) => (pip === undefined ? [of] : [])))
  const empty = new Set(short.flatMap(({ of, pip }) => (pip === undefined ? [] : [of])))
  const blank = new Set(short.flatMap((one) => [...one.blank]))
  const lists = new Set(blank.size > 0 ? nodes.flatMap((n) => (n.type === "list" ? [n.id] : [])) : [])
  const leftBlank = new Set<string>()
  const isGone = (e: EstimateEdge) => {
    const column = oneOf(e.target, e.targetHandle ?? "")
    if (blank.has(e) && lists.has(e.target)) leftBlank.add(column)
    return blank.has(e) || leftBlank.has(column)
  }
  return {
    nodes: short.length === 0 ? nodes : nodes.map((n) => {
      if (n.id && oneItemIn.has(n.id)) return { ...n, data: withListItemCount(n.data, 1) }
      // An empty input is as none in its Group.
      return n.id && n.parentId && empty.has(n.id) ? { ...n, parentId: undefined } : n
    }),
    wires: blank.size > 0 ? edges.filter((e) => !isGone(e)) : edges,
  }
}

/** What a video's runs count as beside how many they are, by what they start from: the dearer, the more. */
const STARTS_DEARER: Readonly<Record<VideoRunStart, number>> = { frame: 0, images: 0.25, text: 0.5 }
/** The most a model charges for a run from pictures as references or from text, in runs from a frame: fewer of those may cost more. */
const FRAME_RUNS_FOR_ONE = 2.7

/** The mixes of what a run's user may leave short that run a node more often than all its creator saved, or as often from something dearer. */
interface ShortLists {
  /** All of them. Absent when what may be left short is much and there are some. */
  readonly every?: ReadonlyArray<readonly LeftShort[]>
  /** A few that between them run every node as often as any of those does. */
  readonly most: ReadonlyArray<readonly LeftShort[]>
  /** Those most runs, of the nodes that such a mix runs more often. */
  readonly runsAtMost: ReadonlyMap<string, number>
  /** The runs short of all the rest, with the Lists a further item of which runs a node in them that it does not beside the others' items. */
  readonly further: ReadonlyMap<readonly LeftShort[], ReadonlySet<string>>
}

/**
 * The runs in which an app's or a component's user leaves something short and a node then runs more often: one item in
 * some of an app's Lists (`lists`), or an input left empty (`emptied`, {@link inputsLeftEmpty}). A list that comes
 * through a Text Prompt runs a node only while none on the node's own wires has more than one item, and the first of
 * several such lists hides the next; a List hands on what a wire brings its column, and only without that the cells
 * saved in it. One list alone says how many runs a node makes, so a mix that leaves one of the inputs as it was saved,
 * or none, holds the most of each; those that hide nothing of each other's are then left so together. They are read
 * without the wires that bring the user's pictures (`leftOut`) too: a List whose pictures are left out runs nothing
 * with them, as one of one item does.
 *
 * A further line of a text that fills a List (`texts`) is asked about as a further item of a List is.
 *
 * Each graph asked about is read a few times for every List and every input, unless its lists run its nodes as those of
 * one before did. Past `SHORT_LISTS_NODES_READ_AT_ONCE` the mixes tried by then stand for the rest of them, and past
 * `SHORT_LISTS_NODES_READ_AT_MOST` in all those of the first graph for every other.
 */
function shortListsIn(drawn: ReadonlyArray<EstimateEdge>, lists: ReadonlySet<string>, texts: ReadonlySet<string>, emptied: readonly LeftShort[], filled: FilledInputs, takeTurn: () => Promise<void>): (nodes: ReadonlyArray<EstimateNode>, leftOut?: ReadonlySet<EstimateEdge>) => Promise<ShortLists> {
  const known = new Map<string, ShortLists>()
  const firstFound = new Map<string, ShortLists>()
  let nodesRead = 0
  return async (nodes, leftOut) => {
    const edges = leftOut ? drawn.filter((e) => !leftOut.has(e)) : drawn
    const items = new Map(nodes.flatMap((n) => (n.id && lists.has(n.id) ? [[n.id, listItemCount(n.data)] as const] : [])))
    const long = [...items].filter(([, count]) => count > 1).sort(([, a], [, b]) => b - a)
    const all: readonly LeftShort[] = [...long.map(([of]) => ({ of, blank: new Set<EstimateEdge>() })), ...emptied]
    if (all.length === 0) return { every: [], most: [], runsAtMost: new Map(), further: new Map() }
    const reruns = runRerunIds(nodes, undefined)
    const reaches = reachesIn(nodes, edges)
    const fed = reaches([...items.keys(), ...texts, ...emptied.map(({ of }) => of)])
    /** By node; and by the wire of a list that another hides on a video, which runs it where that one's pictures are left out. */
    type Runs = ReadonlyMap<string | EstimateEdge, { readonly count: number; readonly fromFrame?: boolean }>
    const runsIn = async (graph: ReadonlyArray<EstimateNode>, short: readonly LeftShort[] = []): Promise<Runs> => {
      await takeTurn()
      nodesRead += graph.length
      const run = leftShort(graph, edges, short)
      const read = runsGiven(run.nodes, run.wires, reruns, filledIds(filled))
      const runsOf = listedRuns(read, filled)
      const ofNode = (n: EstimateNode) => {
        // As many runs of a video, or fewer, may start from less: from the cells saved in a List, or from one picture as a reference.
        const start = n.type === "generate-video" ? read.videoRuns(n.id)?.start ?? "text" : undefined
        return start ? { count: runsOf(n) + STARTS_DEARER[start], fromFrame: start === "frame" } : { count: runsOf(n) }
      }
      const ofNodes = run.nodes.flatMap((n) => (n.id && fed.has(n.id) ? [[n.id, ofNode(n)] as const] : []))
      const beside = emptied.length > 0 ? listsBeside(run.nodes, run.wires) : []
      return new Map<string | EstimateEdge, ReturnType<typeof ofNode>>([...ofNodes, ...beside.map((wire) => [wire, { count: read.runsOnWire(asCounted(wire)) }] as const)])
    }
    const moreIn = (runs: Runs, than: Runs) => [...runs].filter(([id, { count, fromFrame }]) => {
      const before = than.get(id)
      return count > (before?.count ?? 0) || (fromFrame === false && before?.fromFrame === true && count * FRAME_RUNS_FOR_ONE > before.count)
    })
    const without = JSON.stringify(drawn.flatMap((e, i) => (leftOut?.has(e) ? [i] : [])))
    const atFirst = firstFound.get(without)
    if (atFirst && nodesRead > SHORT_LISTS_NODES_READ_AT_MOST) return atFirst
    const [saved, shortest] = [await runsIn(nodes), await runsIn(nodes, all)]
    // The Lists hold what their creator saved in every graph, and a list hidden with all of it short is hidden in any mix.
    const key = JSON.stringify([[...saved], [...shortest], without])
    const before = known.get(key)
    if (before) return before

    const readBefore = nodesRead
    const hasRoom = () => nodesRead - readBefore < SHORT_LISTS_NODES_READ_AT_ONCE
    const few = all.length <= EVERY_MIX_OF_AT_MOST
    /** All short but one input: no column that its own value fills is blank then. */
    const allBut = (inputId: string) => {
      const fedByIt = reaches([inputId])
      return all.filter(({ of, pip }) => of !== inputId && !(pip !== undefined && fedByIt.has(of)))
    }
    /** One List as it was saved beside the others at one item, or one input alone empty beside them all: another left empty may bring back a longer list than either. */
    const alone = (one: LeftShort) => all.filter((other) => (other === one ? one.pip !== undefined : other.pip === undefined))
    /** Each is made as it is tried: of many inputs they are too many to hold. */
    function* mixes(): Iterable<readonly LeftShort[]> {
      yield all
      if (few) return yield* mixesOf(all).filter((mix) => mix.length < all.length)
      for (const inputId of new Set(all.map(({ of }) => of))) yield allBut(inputId)
      if (emptied.length > 0) for (const one of all) yield alone(one)
    }
    const runsAtMost = new Map<string, number>()
    /** The first mix that runs each node as often as any does. */
    const mostIn = new Map<string, readonly LeftShort[]>()
    const every: Array<readonly LeftShort[]> = []
    for (const mix of mixes()) {
      if (mix.length === 0) continue
      if (!hasRoom()) break
      const runs = mix === all ? shortest : await runsIn(nodes, mix)
      const more = moreIn(runs, saved)
      if (more.length === 0) continue
      every.push(mix)
      for (const [id, { count }] of more) {
        if (typeof id !== "string" || count <= (runsAtMost.get(id) ?? 0)) continue
        runsAtMost.set(id, count)
        mostIn.set(id, mix)
      }
    }
    const most: Array<readonly LeftShort[]> = []
    /** The mixes of the nodes left, and in how many of them each is left short. */
    let mixesLeft = new Set(mostIn.values())
    const inMixes = new Map<LeftShort, number>()
    const count = (mix: readonly LeftShort[], by: number) => mix.forEach((one) => inMixes.set(one, (inMixes.get(one) ?? 0) + by))
    for (const mix of mixesLeft) count(mix, 1)
    for (let left = [...mostIn]; left.length > 0;) {
      const [[, first]] = left as [(typeof left)[number]]
      // Short of what every one of them is; the first of them alone where what the others keep hides its list.
      const together = all.filter((one) => inMixes.get(one) === mixesLeft.size)
      const runs = mixesLeft.size === 1 || !hasRoom() ? undefined : await runsIn(nodes, together)
      const isHeld = ([id]: (typeof left)[number]) => (runs?.get(id)?.count ?? 0) >= runsAtMost.get(id)!
      const holdsSome = runs !== undefined && left.some(isHeld)
      most.push(holdsSome ? together : first)
      left = left.filter((node) => (holdsSome ? !isHeld(node) : node[1] !== first))
      const still = new Set(left.map(([, mix]) => mix))
      for (const mix of mixesLeft) if (!still.has(mix)) count(mix, -1)
      mixesLeft = still
    }
    /** All short but the columns of their Lists; and no more than the Lists. */
    const [handedOn, atOneItem] = [all.filter(({ of, pip }) => pip === undefined || !items.has(of)), emptied.length > 0 ? all.filter(({ pip }) => pip === undefined) : all]
    const further = new Map<readonly LeftShort[], Set<string>>()
    /** Adds an input to each of these runs in which the most it takes (`full`) runs a node more often than beside the others' items. */
    const addFurther = async (inputId: string, full: ReadonlyArray<EstimateNode>, ways: Iterable<readonly LeftShort[]>) => {
      const [fedByIt, asDrawn] = [reaches([inputId]), await runsIn(full)]
      const ran = new Set<string>()
      for (const short of ways) {
        const more = moreIn(await runsIn(full, short.filter(({ of, pip }) => of !== inputId || pip !== undefined)), asDrawn).flatMap(([id]) => (typeof id === "string" && fedByIt.has(id) && !ran.has(id) ? [id] : []))
        if (more.length === 0) continue
        for (const id of more) ran.add(id)
        further.set(short, (further.get(short) ?? new Set()).add(inputId))
      }
    }
    for (const [listId, count] of items) {
      if (!hasRoom()) break
      const others = allBut(listId)
      if (others.length === 0) continue
      const full = nodes.map((n) => (n.id === listId ? { ...n, data: withListItemCount(n.data, Math.max(count, appListItemLimit(n.data))) } : n))
      // An input left empty may bring back cells that hide this List's items, or those of its own column.
      const fillsIt = few ? emptied.filter(({ blank }) => [...blank].some((e) => e.target === listId)) : []
      // Its count is set where a further item is priced, whatever it is left at: one run does for every List whose items reach a node in it.
      await addFurther(listId, full, new Set([fillsIt.length > 0 ? [...atOneItem, ...fillsIt] : atOneItem, others.filter(({ pip }) => pip !== undefined).length === emptied.length ? all : few ? others : handedOn]))
    }
    const linesOf = textLinesIn(nodes, edges)
    /** A text left empty has no further line: one run does for them all where each has one. */
    const withEveryText = handedOn.filter(({ of }) => !texts.has(of))
    for (const textId of texts) {
      if (!hasRoom()) break
      const [lines, others] = [linesOf(textId), allBut(textId)]
      if (!lines || others.length === 0) continue
      // No page stops it: as many lines as outgrow what runs a node most often.
      const longest = [...saved.values()].reduce((most, { count }) => Math.max(most, Math.floor(count)), lines.held)
      await addFurther(textId, lines.withLines(1 + Math.min(longest, LONGEST_LIST_OUTGROWN)), [atOneItem, few ? others : withEveryText].filter((short) => short.length > 0))
    }
    const found: ShortLists = { ...((few || every.length === 0) && { every }), most, runsAtMost: new Map([...runsAtMost].map(([id, runs]) => [id, Math.floor(runs)])), further }
    known.set(key, found)
    if (!atFirst) firstFound.set(without, found)
    return found
  }
}

/**
 * The recordings and pictures an app user or a template's cloner replaces with
 * their own (review F2, decided 2026-10-07): the creator's sample length is not theirs.
 */
const replacedIn = (nodes: ReadonlyArray<EstimateNode>, publishType: ListingPublishType, replaceableMediaNodeIds: ReadonlySet<string> | undefined): ReadonlySet<string> =>
  publishType !== "template" && replaceableMediaNodeIds ? replaceableMediaNodeIds : exposedMediaNodeIds(null, nodes)

/** The listing's parts for the graph as saved (see `listingEstimate`), `prices` with the pictures its user is asked for given. */
function listingParts(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  prices: ChargedPriceTable,
  publishType: ListingPublishType,
  skip?: (node: EstimateNode) => boolean,
  speechTextCaps?: ExposedTextCaps,
  replaceableMediaNodeIds?: ReadonlySet<string>,
  /** The nodes whose value the app's user types with no enumerable domain: a length mapped from one is open. */
  openValueNodeIds?: ReadonlySet<string>,
  onNode?: ListingTally,
): AppListingEstimate {
  const replaced = replacedIn(nodes, publishType, replaceableMediaNodeIds)
  const frozen = (n: EstimateNode) => (n.data as { skipped?: unknown } | undefined)?.skipped === true
  // The run a listing prices re-runs every node but a frozen one, which hands
  // on what it holds. A plan re-plans on the run's own recording in the
  // preview part AND in each Render final (review F1, decided 2026-10-07): an
  // app's Render final renders the plan the app user's Preview run just made,
  // never the creator's saved one.
  const reruns = new Set(nodes.flatMap((n) => (n.id && !frozen(n) ? [n.id] : [])))
  // The preview part is the whole graph at its saved settings — never only
  // the run up to each Preview: a flag-off app run executes all of it, with
  // the fee (see AppListingEstimate). Revisit when production turns the flag on.
  const preview = sumListingParts(nodes, edges, prices, (n) => !skip?.(n), reruns, speechTextCaps, replaced, openValueNodeIds, onNode && ((id, fixed, perMinute, runs) => onNode(id, "preview", fixed, perMinute, runs)))
  // A component runs inside its caller's run and never stops at a Preview.
  if (publishType === "component") return { preview: preview.fixed, final: 0, previewPerMinute: preview.perMinute, finalPerMinute: 0 }
  const gateNodes = listingGateNodes(nodes)
  const gateEdges = listingGateEdges(edges)
  let final = NO_PARTS
  // Every render the run executes at Preview (gated or not: with the flag off
  // a run executes them all, and each take is offered its Render final).
  for (const renderId of previewStopsForListing(gateNodes, gateEdges).previewRenderIds) {
    const runSet = renderFinalRunSet(renderId, gateNodes, gateEdges)
    const atFinal = nodes.map((n) => (n.id === renderId ? { ...n, data: { ...(n.data ?? {}), quality: "final" } } : n))
    const parts = sumListingParts(atFinal, edges, prices, (n) => !!n.id && runSet.has(n.id) && !frozen(n) && !skip?.(n), reruns, speechTextCaps, replaced, openValueNodeIds, onNode && ((id, fixed, perMinute, runs) => onNode(id, "final", fixed, perMinute, runs)))
    final = { fixed: final.fixed + parts.fixed, perMinute: final.perMinute + parts.perMinute }
  }
  return { preview: preview.fixed, final: final.fixed, previewPerMinute: preview.perMinute, finalPerMinute: final.perMinute }
}

/**
 * How many of its price row a node's run is charged: the seconds an LTX 2.3
 * Pro extend adds (its row is per second — the same product the route's guard
 * and the workflow run reserve, lib/ltx-extend-credits.ts), else one.
 */
/**
 * Nodaro Video Upscale's mode for an estimate, decided as the run decides it
 * (`nodaroVideoUpscaleDecidedMode`) from what the graph knows of the wired
 * clip: its frame and rate (`topazWiredSource`) and its length. An explicit
 * mode is kept; no mode is Transparent unless the known clip cannot be served
 * by it (then Sharp); a clip the graph does not know is Transparent, and the
 * run's own plan decides once it is measured, before anything is held. Where
 * this install cannot run Transparent at all, no mode is Sharp, as the run's
 * plan decides it.
 */
function nodaroEstimateMode(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  wireSec?: WireSecOf,
): "transparent" | "sharp" {
  const data = withWiredSettings(node, nodes, edges ?? []).data ?? {}
  if (isNodaroVideoUpscaleMode(data.mode)) return data.mode
  const source = edges && node.id ? topazWiredSource(node.id, listingGateNodes(nodes), listingGateEdges(edges), rerunIds) : {}
  const sec = wireSec ? videoUpscaleWireSec(node, edges, wireSec) : undefined
  const clip = source.frame
    ? { ...source.frame, ...(source.fps !== undefined ? { fps: source.fps } : {}), ...(sec !== undefined ? { sec } : {}) }
    : undefined
  // Whether this install can run Transparent is the run's own reading (`nodaroTransparentAvailable`, which
  // the plan asks too), so the estimate never quotes a mode the run swaps.
  return nodaroVideoUpscaleDecidedMode(data.mode, clip, data.targetResolution, nodaroTransparentAvailable())
}

/** A Video Upscale node on Topaz Rhea. */
function isTopazRheaVideoUpscaleNode(node: EstimateNode): boolean {
  return node.data?.provider === TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER
}

/** A Video Upscale node on Nodaro Video Upscale. */
function isNodaroVideoUpscaleNode(node: EstimateNode): boolean {
  return node.data?.provider === NODARO_VIDEO_UPSCALE_PROVIDER
}

/** The length of the clip a Video Upscale node's wires give, when a run estimate knows it. */
function videoUpscaleWireSec(node: EstimateNode, edges: ReadonlyArray<EstimateEdge> | undefined, wireSec: WireSecOf): number | undefined {
  return edges && node.id
    ? edges.filter((e) => e.target === node.id).map((e) => wireSec(e.source ?? "")).find((v) => v !== undefined)
    : undefined
}

/** A Video Upscale node on Topaz (the node's default provider). */
function isTopazVideoUpscaleNode(node: EstimateNode): boolean {
  const provider = node.data?.provider
  return provider === undefined || provider === "" || provider === "topaz"
}

function estimatePricingUnits(node: EstimateNode): number {
  const data = node.data ?? {}
  if (node.type === "extend-video" && data.provider === "ltx-2.3-pro") return ltxExtendDurationSec(data.duration)
  // Video Retake: the seconds of the replaced window (lib/ltx-retake-credits.ts).
  if (node.type === "video-retake") return ltxRetakeDurationSec(data.retakeDuration)
  return 1
}

/**
 * Compute composite model identifier from a workflow node for credit estimation.
 * Mirrors frontend getModelIdentifier() in config-panels/helpers.ts.
 */
/** The shape `estimateWorkflowCredits` reads a node in. Exported so every caller
 *  passes the estimator's OWN type instead of re-declaring a structural copy at
 *  the call site — a copy cannot be widened (an `id`, an `edges` parameter)
 *  without someone noticing every place that still omits it. */
export type EstimateNode = { id?: string; type: string; data?: Record<string, unknown>; parentId?: string | null; readonly partOf?: UseCaseChain }
/** Ditto for an edge: the fields a price can depend on, and those the preview
 *  stop rule follows (`sourceHandle`, `data.outputMode`). */
export type EstimateEdge = { source?: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }

/** The ids of node `nodeId`'s inputs that carry a wire (each edge into it names its target handle). */
function wiredInputIdsOf(edges: ReadonlyArray<EstimateEdge>, nodeId: string): ReadonlySet<string> {
  return new Set(edges.flatMap((e) => (e.target === nodeId && typeof e.targetHandle === "string" && e.targetHandle !== "" ? [e.targetHandle] : [])))
}

/**
 * Does an edge feed this add-captions node a TIMED caption source — a Transcript
 * on its `transcript` handle, or a transcribe node wired straight in? That makes
 * the render Remotion (add-captions:kinetic) whatever the node's own data says.
 * UNKNOWN (no edges passed, or a node without an id) answers TRUE: the estimate
 * may over-quote, it must never under-quote.
 */
function timedCaptionSourceWired(node: EstimateNode, nodes: ReadonlyArray<EstimateNode>, edges?: ReadonlyArray<EstimateEdge>): boolean {
  if (node.type !== "add-captions") return false
  if (!edges || !node.id) return true
  const typeById = new Map(nodes.map((n) => [n.id, n.type]))
  return edges.some(
    (e) => e.target === node.id && (e.targetHandle === "transcript" || typeById.get(e.source ?? "") === "transcribe"),
  )
}

/**
 * How many distinct upstream nodes feed this audio-sync node's `sources`
 * handle — the count its price is read at (`audio-sync:<n>src`). UNKNOWN (no
 * edges passed, or a node without an id) answers NaN, which
 * `audioSyncCreditId` reads as the 6-source ceiling: the estimate may
 * over-quote, it must never under-quote. Distinct by source node, because the
 * source node id IS the audio-sync source id (the run keeps one row per node).
 */
function audioSyncWiredSourceCount(node: EstimateNode, edges?: ReadonlyArray<EstimateEdge>): number | undefined {
  if (node.type !== "audio-sync") return undefined
  if (!edges || !node.id) return Number.NaN
  const sources = new Set<string>()
  let anonymous = 0
  for (const e of edges) {
    if (e.target !== node.id || e.targetHandle !== "sources") continue
    if (e.source) sources.add(e.source)
    else anonymous++
  }
  return sources.size + anonymous
}

/**
 * Is a reference VIDEO wired into this node — a GRAPH fact (an edge into a
 * reference-video handle, the same `countRefModalityEdges` the run counts),
 * never node data. A video generation node with one is priced on the cheaper
 * `-ref` ladder, so UNKNOWN (no edges, a node without an id) answers false:
 * the estimate may over-quote, it must never under-quote.
 */
/**
 * Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): whether an audio clip is wired into a video
 * generation node of such a model, and the length a run estimate knows for the first one (the clip
 * the run measures). Not such a node, or no edges: nothing (the node's own data decides).
 */
function drivingAudioWireOf(
  node: EstimateNode,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  wireSec: WireSecOf,
): { drivingAudioWired?: boolean; drivingAudioSec?: number } {
  if (!edges || !node.id) return {}
  if (node.type !== "generate-video" && node.type !== "image-to-video" && node.type !== "text-to-video") return {}
  const provider = applyDefaultVideoSelection({ provider: node.data?.provider as string | undefined, duration: node.data?.duration as number | string | undefined }).provider
  if (!takesDrivingAudio(provider)) return {}
  const first = edges.find((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === "audio")
  if (!first) return { drivingAudioWired: false }
  return { drivingAudioWired: true, drivingAudioSec: wireSec(first.source) }
}

function videoRefWired(node: EstimateNode, edges?: ReadonlyArray<EstimateEdge>, nodes: ReadonlyArray<EstimateNode> = []): boolean {
  if (!edges || !node.id) return false
  // A wired clip that is also a Kling 4.0 or Flash character's clip goes as the
  // character only, and is no reference video to the price (decided 2026-11-14).
  // (the same edges `countRefModalityEdges` counts).
  const videoWires = edges.filter((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === "video")
  if (videoWires.some((e) => !unpricedWiredClip(node, nodes, edges, e.source))) return true
  // A Kling 4.0 audio soundtrack is sent as a reference video (audio-soundtrack.ts).
  const data = node.data ?? {}
  return audioSoundtrackActive({
    provider: applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined }).provider,
    audioSoundtrack: typeof data.audioSoundtrack === "boolean" ? data.audioSoundtrack : undefined,
    audioRefCount: countRefModalityEdges(edges, node.id, "audio"),
  })
}

export function getNodeModelIdentifier(
  rawNode: EstimateNode,
  graph: {
    timedCaptionSourceWired?: boolean
    audioSyncSourceCount?: number
    /** Edit Plan: the master source's known length (undefined = unknown) and
     *  whether the run is charged per started minute (decided 2026-10-07). */
    editPlan?: { readonly sourceSec: number | undefined; readonly perMinute: boolean }
    /** Video SFX: the input clip's length a run estimate knows (undefined = an unmeasured clip). */
    videoSfxSec?: number
    /** Lip Sync: the length of the audio its `audio` wire gives a run estimate (undefined = not known). */
    lipSyncAudioSec?: number
    /** AI Avatar in audio mode: the length of the audio its run plays, as a run estimate reads it (undefined = not known: the 120-second default). */
    aiAvatarAudioSec?: number
    /** A render: the id its graph prices it on (`renderEstimateCreditId`). */
    renderCreditId?: string
    /** Video Depth: the input clip's length a run estimate knows (undefined = an unmeasured clip). */
    videoDepthSec?: number
    /** Motion Transfer: its driving video's length a run estimate knows (undefined = not known: the most its orientation runs). */
    motionTransferSec?: number
    /** Video to Video on a clip-priced model: its clip's length a run estimate knows (undefined = not known: the model's longest clip). */
    videoToVideoSec?: number
    /** Pitch & Tempo: the input's length a run estimate knows (undefined = the one-minute id). */
    pitchTempoSec?: number
    /** Transcribe on Nemotron 3.5 Transcribe: the file's length a run estimate knows (undefined = the 60-minute id). */
    transcribeSec?: number
    /** Add Captions on Nemotron 3.5 Transcribe: its video's length a run estimate knows (undefined = the 60-minute id). */
    addCaptionsVideoSec?: number
    /** Add Captions: the graph KNOWS a wire replaces its own transcription (a transcript, a caption plan, or a
     *  Transcribe node that returns word timings wired in). Undefined or false = the node's own data decides (an
     *  unknown graph transcribes). */
    addCaptionsSourceWired?: boolean
    /** Video Mask: the input clip's length a run estimate knows (undefined = not known yet). */
    videoMaskSec?: number
    /** Video Face Mesh: the input clip's PRICED length a run estimate knows (the 30 fps basis; undefined = not known yet). */
    videoFaceMeshSec?: number
    /** A video generation node with a reference video wired (a GRAPH fact; undefined = unknown → the plain ladder). */
    videoRefWired?: boolean
    /** Generate Video: what its run starts from (`videoRunStarts`, a GRAPH fact; undefined = the wiring is not known). */
    videoStart?: VideoRunStart
    /** A video generation node whose run sends its frames together with reference images, on a model that prices such a run apart (`quotesFramesWithReferences`, a GRAPH fact). */
    framesWithReferences?: boolean
    /** Audio-to-video (LTX 2.5 Fast): an audio clip is wired (a GRAPH fact; undefined = unknown → the node's own length). */
    drivingAudioWired?: boolean
    /** …and the length a run estimate knows for it (undefined = not known: the longest clip the run can hold). */
    drivingAudioSec?: number
    /** Reference images wired into an image node (a GRAPH fact; undefined = unknown → the node's own list). */
    imageRefsWired?: number
    /** The node and its graph, for a model that counts input items (Kling Image 4.0; a GRAPH fact). */
    imageInputGraph?: ImageRunGraph
    /** The size of the photo wired into an image node, as its source node records it (a GRAPH fact). */
    sourceImage?: SourceImageSize
    /** The size of the FIRST picture the run sends, when the graph makes that picture certain
     *  (`firstSentImageSize`, a GRAPH fact): what an edit on "auto" that renders its source at
     *  the source's own size is priced by. Undefined = not known → the larger size the run holds. */
    firstSentImage?: SourceImageSize
    /** The node carries an inpainting mask, its own or wired (a GRAPH fact; undefined = its own `maskUrl` only). */
    masked?: boolean
    /** Grok Extend: the resolution of the source wired in, when the graph says for sure (a GRAPH fact,
     *  `grokExtendWiredSourceResolution`; undefined = unknown → the dearer 720p row). */
    grokExtendSourceResolution?: string
    /** Nodaro Video Upscale: the mode the estimate decided from the wired clip (`nodaroEstimateMode`); absent, read from the node (unknown clip: no mode is Transparent). */
    nodaroVideoUpscaleMode?: "transparent" | "sharp"
    /** The ids of the node's inputs that carry a wire (a GRAPH fact; undefined = unknown), for a node unit priced by the inputs it is sent. */
    wiredInputs?: ReadonlySet<string>
  } = {},
): string {
  // A retired video model is quoted as the model it runs as — what the run reserves —
  // and a video generation naming none as the default one it runs on.
  const node = videoNodeAsRun(rawNode)
  const nodeType = node.type
  const data = node.data ?? {}

  // A metered LLM node (A5/§8.5, Task 12): its price key, which the charged
  // price table answers with the model's typical-usage estimate — the same
  // key the editor quotes (`llmNodePriceIds`). The rollback never reaches
  // this: every branch below is today's id, byte for byte.
  // (A scrape's metered analysis is priced on top of its fixed scrape by the
  // estimate itself: `estimateNodeCredits`.)
  const meteredCall = meteredNodeCall(node)
  const meteredKey = meteredCall && llmMeteredPricing() ? meteredLlmPriceKeyOf(meteredCall) : null
  if (meteredKey) return meteredKey

  // A node unit priced by its settings (its price.ee.ts `creditId`): the row
  // its run is charged, by the unit's own rule, handed the node's wired inputs
  // when the graph is known — as the editor's estimate hands them
  // (frontend/src/lib/unit-price-ids.ts) — so the server and the editor quote
  // one row, the run's. Without the rule a unit fell through to its bare row
  // whatever its settings. A flat-priced unit names no rule and keeps its row.
  const unitCreditId = UNIT_PRICES[nodeType]?.creditId
  if (unitCreditId) return unitCreditId(data, graph.wiredInputs)

  // Audio Sync: priced per source aligned to the reference — a GRAPH fact (how
  // many recordings are wired into `sources`), counted by the caller from the
  // edges. No count (no graph context) → the 6-source ceiling. The same builder
  // the route and the payload builder reserve through.
  if (nodeType === "audio-sync") return audioSyncCreditId(graph.audioSyncSourceCount ?? Number.NaN)

  // Edit Plan: mode × tier × duration bucket, the same id the run reserves
  // (payload-builder). The node has no `provider`, so without this branch it fell
  // through to the bare `edit-plan` id — the table MAXIMUM (premium clips, 180m)
  // whatever it runs. No recording length is known here → the node's own
  // mode × tier at the ceiling bucket: never under the reservation. Mirrors the
  // editor's getModelIdentifier.
  //
  // With the graph (decided 2026-10-07): the master source's known length, in
  // started minutes when the plugin charges per started minute, else the step
  // it rounds up to — the id the run reserves for that source
  // (`editPlanReserveCreditId`, the same builder the reserve and the editor use).
  if (nodeType === "edit-plan") {
    return editPlanReserveCreditId(asEditPlanMode(data.mode), asEditPlanTier(data.planTier), graph.editPlan?.sourceSec, graph.editPlan?.perMinute === true)
  }

  // AI Writer always uses "ai-writer"
  if (nodeType === "ai-writer") return "ai-writer"

  // Generate Music reserves on the music id whatever the model (the route and
  // the payload builder both do); the model id "minimax" is the MiniMax VIDEO price.
  if (nodeType === "generate-music") return MUSIC_CREDIT_ID

  // Video Composer reserves on the scene-graph-ai rows (its route builds the
  // id from the same three levers), not on the video-composer ones.
  if (nodeType === "video-composer") {
    const llmModel = data.llmModel as string | undefined
    const reasoningEffort = data.reasoningEffort as string | undefined
    return buildLlmCreditIdentifier("scene-graph-ai", llmModel, reasoningEffort, data.advancedMode === true)
  }

  // LLM Chat uses tiered credit identifier based on selected model. Reasoning
  // effort and advanced mode are passed through too — actual billing bumps a
  // tier on clamped xhigh/max effort and again on advanced mode
  // (buildLlmCreditIdentifier's 3rd and 4th args), so omitting either here
  // would make the pre-run estimate understate the reservation.
  if (nodeType === "llm-chat") {
    const llmModel = data.llmModel as string | undefined
    const reasoningEffort = data.reasoningEffort as string | undefined
    return buildLlmCreditIdentifier("llm-chat", llmModel, reasoningEffort, data.advancedMode === true)
  }

  // Describe to Picker: the model and effort the route resolves — the stored
  // model, else the analyzer's default (Gemini 3.8 Flash at Auto since
  // 2026-10-20, reserving economy on the aggregator), and the stored effort,
  // else the model's recipe effort when it has one (Opus 5.5 at high, decided
  // 2026-10-09, which runs on Anthropic's own API and reserves premium-direct).
  // Mirrors the editor's getModelIdentifier; the bare node-type row it used
  // to fall to quoted the standard rung whatever the model.
  if (nodeType === "describe-to-picker") {
    const llmModel = data.llmModel as string | undefined
    const reasoningEffort = (data.reasoningEffort as string | undefined) ?? defaultReasoningEffort("describe-to-picker", llmModel)
    return buildLlmCreditIdentifier("describe-to-picker", llmModel || LLM_FEATURE_DEFAULTS["describe-to-picker"], reasoningEffort, data.advancedMode === true)
  }

  // Choose Best: the id its route reserves (`CREDIT_COSTS["reduce"]`, the
  // strategy's; the AI judge its model's tier). The bare node type is priced
  // nowhere, so a judge used to be estimated at 0 while its run billed the tier.
  if (nodeType === "reduce") return CREDIT_COSTS["reduce"]!(data)

  // AI Avatar (HeyGen): the bucket its run holds (`aiAvatarQuoteCreditId`, the
  // editor's own id): the script's estimated length in text mode; in audio
  // mode the bucket of the audio its run plays as the measured walk reads it
  // (`aiAvatarAudioSec`), else the 120-second default, a minimum. The bare
  // node type is priced nowhere, so its run estimate, the credit check before
  // a run and an app's listing used to price it at 0.
  if (nodeType === "ai-avatar") return aiAvatarQuoteCreditId(data, graph.aiAvatarAudioSec)
  // Cinematic Avatar (HeyGen): the exact (resolution, duration) id its run holds
  // (`resolveCinematicCreditId`, the editor's own; Auto at the 15 s ceiling).
  // SwitchX (Beeble): the 240-frame worst-case tier at its frame size
  // (`switchXQuoteCreditId`, the editor's own and the workflow run's hold; the
  // route measures the clip and holds its own tier, at most this). The bare
  // node types are priced nowhere, so both used to be estimated at 0.
  if (nodeType === "cinematic-avatar") return CREDIT_COSTS["cinematic-avatar"]!(data)
  if (nodeType === "switchx") return CREDIT_COSTS["switchx"]!(data)

  // Content Recipe / Content Ideas: the same ids the plugin route and the
  // orchestrator reserve — the EFFECTIVE model's tier (an unset model is the
  // economy default, never the bare id) and, for ideas, the count bucket.
  if (nodeType === "content-recipe") {
    return contentRecipeCreditId(data.llmModel, data.reasoningEffort as string | undefined)
  }
  if (nodeType === "content-ideas") {
    return contentIdeasCreditId(data.count, data.llmModel, data.reasoningEffort as string | undefined)
  }

  // Suno: the ROUTE contract decides which operations are version-priced.
  // `sunoCreditType` gates on the operation, so passing the node type (which
  // IS the operation key) is correct for every Suno node — version-priced ones
  // get suno-v5/suno-v5_5, flat ones get their own key back. suno-separate is
  // excluded because its own branch below is a different axis (stem vs vocal).
  // Song Mashup is priced by its Vocals choice, never its version.
  if (nodeType === "suno-mashup") {
    return sunoMashupCreditId(sunoMashupVocalsOf(data.vocals), data.maxMode)
  }
  if (nodeType.startsWith("suno-") && nodeType !== "suno-separate") {
    return sunoCreditType(data.model as string | undefined, nodeType, data.maxMode)
  }

  // Suno separate: each mode has its own price (the shared rule)
  if (nodeType === "suno-separate") {
    return sunoSeparateCreditId(data.type)
  }

  // Audio separation (Demucs): "best" quality costs more
  if (nodeType === "audio-separation") {
    // Seed Audio 1.5: three tracks of the longest audio it takes (the most a default split can hold); a run measures the audio.
    if (data.provider === SEED_AUDIO_SEPARATION_ID) return seedAudioQuoteCreditId(SEED_AUDIO_SEPARATION_ID, undefined)
    return (data.quality as string) === "best" ? "audio-separation:best" : "audio-separation"
  }

  // Meta Ads scraper: 1 credit per requested ad, tiered on count × sources —
  // the same builder the route's guard + reservation use, so the pre-run
  // estimate never under-quotes a multi-page scrape (page urls are stored one
  // per line on the node).
  if (nodeType === "meta-ads-scrape") {
    // ONE identifier (packages/shared) from count × sources × analysis, the
    // same builder the route's guard + reservation use — this quote can never
    // say one source (or no analysis) while the reservation bills otherwise.
    return metaAdsScrapeCreditIdFromNode(data)
  }

  if (nodeType === "instagram-scrape") {
    return instagramScrapeCreditIdFromNode(data)
  }

  // Social Search: the page count the run reserves (one page per 20 posts) —
  // the same builder the orchestrator's payload and the plugin route use.
  if (nodeType === "social-search") {
    return socialSearchCreditIdFromNode(data)
  }

  // AI Audit: the credit FAMILY is a GRAPH fact (is an analysis wired into the
  // `analysis` target?), which this node-only resolver cannot see. Quote the
  // pricier `auto` family, mirroring the frontend's no-edge-context default —
  // an estimate may over-quote, it must NEVER under-quote (this feeds published
  // apps' advertised price and the monetization base). The bare `video-audit`
  // key stays at the re-audit ceiling for catalog/DB parity; it is simply never
  // what an estimate quotes.
  if (nodeType === "video-audit") return "video-audit:auto"

  // Video Analysis: duration-bucketed pricing. Mirror payload-builder's
  // `case "video-analysis"` (single source of truth = buildVideoAnalysisCreditId),
  // minus the graph-only resolvedInputs.videoDuration this pre-execution estimate
  // can't see: bucket from data.probedYoutube ONLY when URL-bound to the effective
  // youtubeUrl; else the <model>:600s ceiling. videoUrl wins over youtubeUrl.
  if (nodeType === "video-analysis") {
    const videoUrl = data.videoUrl as string | undefined
    const youtubeUrl = videoUrl ? undefined : (data.youtubeUrl as string | undefined)
    const probed = data.probedYoutube as { url: string; durationSec: number } | undefined
    const durationSec =
      youtubeUrl && probed && probed.url === youtubeUrl ? probed.durationSec : undefined
    return buildVideoAnalysisCreditId(
      resolveVideoAnalysisModel(data.llmModel as string | undefined),
      durationSec,
    )
  }

  // Add Captions: the price follows the RENDERER, via the same predicate the
  // route's credit id, payload-builder's reservation and the worker's dispatch
  // all use — a styled / timed / transcribed / segmented caption is a Remotion
  // render (`add-captions:kinetic`), a plain-text subtitle is the cheap FFmpeg
  // burn. Without this branch every caption node quoted the FFmpeg price for a
  // Remotion render. `text` is read from node data only: this pre-execution
  // estimate cannot see a wired upstream text, and an absent/empty `text`
  // correctly yields kinetic — an estimate may OVER-quote, it must never
  // under-quote (it feeds published apps' advertised price).
  if (nodeType === "add-captions") {
    // `text` proves the cheap FFmpeg burn only when it is LITERAL: a `{Label}`
    // reference can resolve to nothing at run time, which flips the render to
    // transcription → Remotion. And a wired timed source (a graph fact this
    // node-only view gets from `graph`) always means Remotion.
    const rawText = typeof data.text === "string" ? data.text : undefined
    const literalText = rawText && !/\{[^{}]+\}/.test(rawText) ? rawText : undefined
    // On Nemotron 3.5 Transcribe a render that transcribes is ONE charge, the
    // Remotion render plus the video's minutes (decided 2026-11-13): the
    // `:<N>m` id its run holds from the measured video, quoted at the length
    // the graph knows, else at 60 minutes. Only when the run would transcribe
    // (the shared predicate the route, the DAG and the worker ask) — a node
    // that brings its own captions, transcript or static text, or one the
    // graph KNOWS is fed a transcript or a caption plan, is the plain render.
    // An unknown graph transcribes: an estimate may over-quote, never under.
    // A node that names no engine is quoted on the one its run will take
    // (`estimatedCaptionEngine`: where models are restricted, the first offered — the run's own resolver).
    const engine = estimatedCaptionEngine(data.transcribeProvider ?? data.transcribe_provider)
    if (
      engine === NEMOTRON_TRANSCRIBE_ID &&
      graph.addCaptionsSourceWired !== true &&
      captionsNeedTranscription({
        style: (data.captionStyle ?? data.style) as string | undefined,
        text: literalText,
        captions: Array.isArray(data.captions) ? (data.captions as unknown[]) : undefined,
        transcript: data.transcript,
        segments: Array.isArray(data.segments) ? (data.segments as Array<{ text?: unknown; captions?: unknown[] }>) : undefined,
        auto_transcribe: (data.autoTranscribe ?? data.auto_transcribe) as boolean | undefined,
      })
    ) {
      return addCaptionsNemotronQuoteCreditId(graph.addCaptionsVideoSec)
    }
    return captionRoutesToRemotion({
      style: (data.captionStyle ?? data.style) as string | undefined,
      text: literalText,
      segments: Array.isArray(data.segments) ? (data.segments as unknown[]) : undefined,
      transcript: graph.timedCaptionSourceWired ? {} : data.transcript,
      captions: Array.isArray(data.captions) ? (data.captions as unknown[]) : undefined,
      look: data.look,
      fontFamily: data.fontFamily,
      fontWeight: data.fontWeight,
      strokeColor: data.strokeColor,
      strokeWidth: data.strokeWidth,
      uppercase: data.uppercase,
      positionY: data.positionY,
      maxWordsPerLine: data.maxWordsPerLine,
    })
      ? "add-captions:kinetic"
      : "add-captions"
  }

  // Transcribe reserves on the ENGINE (payload-builder → DEFAULT_TRANSCRIBE_NODE_PROVIDER
  // when the node names none), never on the bare node-type key — which priced a
  // provider-less node at the generic `transcribe` row while the run reserved the
  // engine's. An estimate may over-quote, never under-quote.
  if (nodeType === "transcribe") {
    const engine = (typeof data.provider === "string" && data.provider) || DEFAULT_TRANSCRIBE_NODE_PROVIDER
    // Nemotron 3.5 Transcribe is priced per started minute of the file: the
    // `:<N>m` id its run reserves from the measured file, quoted at the length
    // the graph tells, else at 60 minutes (the most a run is charged).
    if (engine === NEMOTRON_TRANSCRIBE_ID) return nemotronTranscribeQuoteCreditId(graph.transcribeSec)
    return engine
  }

  // Video Retake: priced per second of the replaced window — the per-second
  // row, which sumWorkflowEstimate multiplies by the seconds (estimatePricingUnits).
  if (nodeType === "video-retake") return LTX_RETAKE_PER_SECOND_CREDIT_ID

  // Text to Audio: a price row per whole second of requested audio (no
  // duration = 5 s), on the engine the run uses — the default when the node
  // names none. ABOVE the `!provider` bail: a provider-less node reserves on
  // the default engine's row, never the bare node-type fallback.
  if (nodeType === "text-to-audio") return textToAudioCreditId(data.provider as string | undefined, data.duration)

  // Video SFX: a price row per input-clip length, chosen when the run measures
  // the clip. Before a run, a clip whose length the graph tells (a render's
  // output, a chain of length-priced steps, an upload) is quoted at that
  // length's row, at most 300 seconds, as the listing lists it (decided
  // 2026-10-07); any other clip at the 300-second row, the most a run that
  // measures it can be charged (decided 2026-10-13).
  if (nodeType === "video-sfx" && data.provider === SEED_AUDIO_V2A_ID) return seedAudioQuoteCreditId(SEED_AUDIO_V2A_ID, graph.videoSfxSec)
  if (nodeType === "video-sfx") return videoSfxQuoteCreditId(graph.videoSfxSec)

  // Video Depth: a price row per provider and whole second of the input clip,
  // after `pricedClipSeconds`, chosen when the run measures the clip
  // (lib/video-depth-input.ts). Before a run, a clip
  // whose length the graph tells is quoted at that length's row; any other
  // clip at the provider's highest reachable row (fal 300 s, Replicate 80 s) —
  // the most a run can be charged, since a clip the provider cannot take is
  // refused before anything is reserved.
  // The provider resolves as the run resolves it (unset/unknown → the default).
  if (nodeType === "video-depth") return videoDepthCreditId(resolveVideoDepthProvider(data.provider), graph.videoDepthSec)
  // Pitch & Tempo: per started minute of its input (decided 2026-10-12) —
  // `pitch-tempo:<N>m`, the id the route and the workflow run reserve from the
  // measured file. Before a run: the length the graph tells, else 30 minutes —
  // the most a run is charged, since it refuses a file it cannot measure.
  if (nodeType === "pitch-tempo") return pitchTempoQuoteCreditId(graph.pitchTempoSec)

  // Video Mask: a price row per clip length, chosen when the run measures the
  // clip (at its real frame rate). Before a run, a clip whose length the graph
  // tells is quoted at that length's row at the 30 fps basis; any other clip at
  // the longest row (an upper bound — the run is charged its measured row).
  if (nodeType === "video-mask") return videoMaskCreditId(graph.videoMaskSec, resolveVideoMaskProvider(data.provider))

  // Video Face Mesh (an internal step of the Cast Swap engine, priced in its
  // quote graph): the `video-face-mesh:<n>s` row for the clip's priced length,
  // as the route charges it (lib/video-face-mesh-length.ts); a clip whose
  // length the graph does not tell at the longest row.
  if (nodeType === "video-face-mesh") return videoFaceMeshCreditId(graph.videoFaceMeshSec)

  // A render (Apply EDL, Speaker View): the per-minute row its registry entry
  // names for the render's quality (and, priced in tiers, the tier its graph
  // tells — `renderCreditId`, read by the caller from the graph) — the id the
  // route and the workflow run reserve on. With no graph, a tiered render
  // names its dearer row. (Mirrors the frontend getModelIdentifier.)
  const render = renderNodeOf(nodeType)
  if (render) return graph.renderCreditId ?? render.creditId(data.quality, data.output)

  // Text to Dialogue reserves on its dialogue model's own row — the route's
  // guard and the payload builder both call dialogueProviderOf, so a node with
  // no (or an unknown) provider is quoted as the v3 dialogue it runs as. ABOVE
  // the `!provider` bail, which priced it at the node-type row.
  // Seed Audio 1.5 on Text to Dialogue: held at 60 s (charged for what it delivers).
  if (nodeType === "text-to-dialogue" && data.provider === SEED_AUDIO_DIALOGUE_ID) return seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, undefined)
  // Seed Audio 1.5 dubbing: its video's row; before a run, the 360-second row (the most a run can be charged).
  if (nodeType === "dubbing" && data.provider === SEED_AUDIO_DUBBING_ID) return seedAudioQuoteCreditId(SEED_AUDIO_DUBBING_ID, undefined)
  if (nodeType === "text-to-dialogue") return dialogueProviderOf(data.provider)

  // Topaz video upscale (the node's default provider) holds per unit — its
  // units: graphPricingUnits. Above the `!provider` bail: no provider IS Topaz.
  if (nodeType === "video-upscale" && isTopazVideoUpscaleNode(node)) return TOPAZ_VIDEO_UNIT_CREDIT_ID
  // Nodaro Video Upscale: its tier's four-second row; its units (the clip's
  // billed seconds ÷ 4): graphPricingUnits.
  if (nodeType === "video-upscale" && isNodaroVideoUpscaleNode(node)) {
    // No graph-decided mode: as the run decides it before the clip is known (Sharp where Transparent cannot run here).
    const mode = graph.nodaroVideoUpscaleMode ?? nodaroVideoUpscaleDecidedMode(data.mode, undefined, data.targetResolution, nodaroTransparentAvailable())
    return nodaroVideoUpscaleModeCreditId(mode, nodaroVideoUpscaleModeTierOf(mode, data.targetResolution))
  }
  // Topaz Rhea: its target's one-second row (unset = 1080p; a target it does
  // not take is refused by the run, priced here at 1080p's row); its units
  // (the clip's billed seconds): graphPricingUnits.
  if (nodeType === "video-upscale" && isTopazRheaVideoUpscaleNode(node)) return topazRheaCreditId(topazRheaTargetOf(data.targetResolution) ?? "1080p")
  // Seedance 2.5 HD at 4K (decided 2026-12-19), where no draft prices it: the
  // 8-second 4K row, as the bare provider row is the 8-second 1080p one.
  if (nodeType === "video-upscale" && data.provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER && seedanceDraftFinalizeResolutionOf(data.targetResolution) === "4k") {
    return seedanceDraftFinalizeCreditId(8, false, undefined, "4k")
  }

  // Lip Sync on a model charged per second of its audio (OmniHuman 2.0): its
  // one-second row, which the estimate multiplies by the seconds
  // (graphPricingUnits). It has no bare row and no buckets.
  // A model priced by a length bucket (Kling AI Avatar, InfiniTalk at its size,
  // OmniHuman 1.5, the dubbing models; decided 2026-11-13): the bucket of the
  // audio its wire gives (`lipSyncAudioSec`, the length the run measures and
  // holds), else the model's largest bucket — the most a run can hold, so an
  // estimate never quotes below the run. A node naming no model runs the
  // default one.
  if (nodeType === "lip-sync") {
    const rate = lipSyncAudioRateOf(data.provider, data.resolution)
    if (rate) return rate.rateId
    const lipSyncModel = typeof data.provider === "string" && data.provider !== "" ? data.provider : LIP_SYNC_DEFAULT_PROVIDER
    if (isPerSecondLipSyncProvider(lipSyncModel)) return buildLipSyncCreditId(lipSyncModel, graph.lipSyncAudioSec, data.resolution)
    // The Seedance 2 family (the plain 8-second row) and MiniMax Hailuo 3
    // (`minimax-h3:8s`): the row the run holds (decided 2026-11-16).
    const referenceAudioId = referenceAudioLipSyncCreditId(lipSyncModel, data.resolution)
    if (referenceAudioId) return referenceAudioId
    // An audio-to-video model (LTX 2.5 Fast, decided 2026-11-23): the row of its voice's length by the
    // run's own rule, else the longest clip it can hold at its resolution (one row: the whole price).
    if (isDrivingAudioLipSyncProvider(lipSyncModel)) {
      return drivingAudioQuoteId({ provider: lipSyncModel, resolution: drivingAudioLipSyncResolution(lipSyncModel, data.resolution), audioSec: graph.lipSyncAudioSec })
    }
  }

  // Audio Isolation (decided 2026-11-18): its per-10-second row, which every
  // estimate multiplies by the units (graphPricingUnits). Above the `!provider`
  // bail: the node names no model.
  if (nodeType === "still-to-video") return STILL_VIDEO_RATE
  if (nodeType === "audio-isolation") return AUDIO_ISOLATION_RATE_ID

  // Voice Changer (decided 2026-11-22): its per-10-second row, which every
  // estimate multiplies by the units (graphPricingUnits). Above the `!provider`
  // bail: the node names its speech-to-speech `model`, never a provider.
  if (nodeType === "voice-changer") return VOICE_CHANGER_RATE_ID

  // Motion Transfer (decided 2026-11-18): its per-second rate row, multiplied
  // by the units of its driving video's length as the graph gives it, else of
  // the most its orientation runs (graphPricingUnits) — never the node's own
  // `videoDuration`. A Wan Animate floor is applied by the estimate, which has
  // the price table (`motionTransferFloorCredits`). Above the `!provider`
  // bail: a node naming no model runs Kling 2.6.
  if (nodeType === "motion-transfer") {
    return motionTransferEstimatePrice(typeof data.provider === "string" && data.provider !== "" ? data.provider : "kling", data.resolution, data.characterOrientation, graph.motionTransferSec).creditId
  }

  // Speech to Video runs one model and names none: the row of the clip its
  // resolution, frames and frame rate make, as the run is held.
  // Face Swap runs one model and names none: the row its run is held at (`FACE_SWAP_CREDIT_ID`, lib/face-swap-input.ts).
  if (nodeType === "face-swap") return "roop-face-swap"

  if (nodeType === "speech-to-video") return speechToVideoRun({ resolution: data.resolution, numFrames: data.numFrames, fps: data.fps }).creditId

  // A node naming no model whose default is priced per input image: the node-type
  // row would quote below what the run reserves. An Extend Video node naming no
  // provider runs on the node's default (`EXTEND_VIDEO_DEFAULT_PROVIDER`, the
  // payload builder's too) and is quoted as that run, never the node-type row.
  const nodeDefault = data.provider ? undefined : defaultImageModelForNode(nodeType, data.aspectRatio as string | undefined)
  // A Video to Video node naming no model runs the default (Seedance 2.5 edit,
  // `videoToVideoProviderOf`, the payload builder's too) and is quoted as that run.
  const provider = (nodeType === "video-to-video" ? videoToVideoProviderOf(data.provider) : data.provider as string | undefined)
    ?? (nodeType === "extend-video" ? EXTEND_VIDEO_DEFAULT_PROVIDER : undefined)
    ?? (nodeDefault && isPricedPerInputImage(nodeDefault) ? nodeDefault : undefined)
  if (!provider) return nodeType

  // An entity node on FLUX 3 Klein or Ideogram 4.6 Dev: the job carries no
  // size and only its own source image, so it is quoted on the id the run
  // reserves (the payload builder's own: the model's default size, the edit id
  // with a source), never on a stored size it does not send. Every other model
  // keeps the generic quote below, which may quote above the run, never below it.
  if (typeof data.provider === "string" && (isFlux3Klein(provider) || isIdeogram46Dev(provider))) {
    if (nodeType === "character" || nodeType === "location") return workflowEntityCreditIdentifier(data)
    if (nodeType === "face" || nodeType === "object" || nodeType === "creature") {
      return plainEntityCreditIdentifier(provider, typeof data.sourceImageUrl === "string" && data.sourceImageUrl.length > 0 ? 1 : 0)
    }
  }

  // Extend-video: VEO Extend has one price, its Lite tier's, whatever tier the
  // node names (a retired `fast` / `quality` runs as Lite): the bare id below.

  // Extend-video: LTX 2.3 Pro is priced per second added — the per-second row,
  // which sumWorkflowEstimate multiplies by the seconds (estimatePricingUnits).
  if (nodeType === "extend-video" && provider === "ltx-2.3-pro") return LTX_EXTEND_PER_SECOND_CREDIT_ID

  // Extend-video: Seedance 2.5 is charged per second sent and added — its
  // resolution's two-second row, which the estimate multiplies by the run's
  // units (graphPricingUnits). Every other catalog extend provider (Seedance
  // 2.0, Kling 4, PixVerse V6) is priced on its own rows (seconds added ×
  // resolution; PixVerse's `:audio` with its sound on). All through the one
  // builder the route and the workflow run reserve with — the estimate must
  // follow the reservation or the quote lies. A retired id
  // (`seedance-2-extend`) is quoted as the provider it runs as.
  const catalogExtend = nodeType === "extend-video" ? canonicalVideoProvider(provider) : undefined
  if (isSeedanceExtendPricedBySecondsSent(catalogExtend)) return seedanceExtendRateCreditId(data.resolution, catalogExtend)
  if (isCatalogExtendProvider(catalogExtend)) {
    const duration = typeof data.duration === "number" || typeof data.duration === "string" ? data.duration : undefined
    const resolution = typeof data.resolution === "string" ? data.resolution : undefined
    const generateAudio = typeof data.generateAudio === "boolean" ? data.generateAudio : undefined
    return catalogExtendCreditId(catalogExtend, duration, resolution, generateAudio)
  }
  // Extend-video on Grok: the seconds added at the SOURCE's resolution, which
  // the run reads off its source's job. A quote knows it only when the graph
  // says for sure (the 480p clip a wired Grok Imagine node made, or one set to
  // 480p that makes its clip in the run); otherwise the dearer 720p row. Never
  // a resolution the node names.
  if (isGrokExtendProvider(catalogExtend)) return grokExtendCreditId(data.duration, graph.grokExtendSourceResolution)


  // Video to Video, Seedance EDIT lane: Seedance has no v2v endpoint, so this
  // lane dispatches a text-to-video job in edit shape and reserves on the
  // reference-video ladder at the model's longest clip. ONE shared builder with
  // the reservation (payload-builder.ts) and both frontend quote sites. The
  // hasVideoRef flag IS known here without seeing the edges — unlike the
  // generic video branch below, the source clip is this node's whole reason to
  // exist, so the edit lane always carries exactly one reference video. Without
  // this branch the estimate falls through to the bare `seedance-2-5` key (the
  // 8s 720p row), under-quoting every longer or higher-resolution edit — and an
  // estimate may over-quote but must NEVER under-quote (it feeds published
  // apps' advertised price).
  if (nodeType === "video-to-video" && isSeedanceVideoEditProvider(provider)) {
    return seedanceVideoEditCreditId(provider, data.v2vResolution as string | undefined, data.draft === true)
  }

  // Video to Video on HappyHorse Edit / Wan 2.7 VideoEdit (decided 2026-11-18):
  // the row of its clip's length as the graph gives it (`videoToVideoSec`, the
  // length the run reads), else the model's longest clip; a rate row is
  // multiplied by its units (graphPricingUnits).
  if (nodeType === "video-to-video" && isClipPricedV2vProvider(provider)) {
    return videoToVideoEstimatePrice(provider, videoToVideoSentResolution(provider, data.v2vResolution), data.videoEditDuration, graph.videoToVideoSec).creditId
  }

  // Video to Video on Wan 2.6 / Wan 2.6 Flash: the row of the run the node's settings send.
  if (nodeType === "video-to-video") {
    const wan = wanRun(provider, "video-to-video", { duration: data.v2vDuration, resolution: data.v2vResolution, audio: data.audio })
    if (wan) return wan.creditId
  }

  // Video nodes with duration/audio-based variable pricing.
  // `resolution` is forwarded so a resolution-priced family (wan-3, seedance-2,
  // happyhorse, ...) is ESTIMATED at the tier the node is configured for.
  // Without it the identifier collapses to the provider's default tier —
  // wan-3-prime at 1080p would quote 320 against a real 630, and the estimate
  // is what a published app advertises. Ignored by every provider with no
  // resolution axis. The shared builder applies the resolution fill and the
  // Seedance Draft rule the run applies (the editor quotes through the same
  // one). The reference-video flag is a GRAPH fact — a wired reference-video
  // edge, counted by the caller; unknown (no edges) quotes the plain ladder,
  // the dearer row, so the estimate never under-quotes.
  // Audio-to-video (LTX 2.5 Fast with an audio clip wired): the row of the clip's length, by the run's
  // own rule (`drivingAudioRun`), or the longest the run can hold when the length is not known.
  if ((nodeType === "image-to-video" || nodeType === "text-to-video" || nodeType === "generate-video") && graph.drivingAudioWired === true && takesDrivingAudio(provider)) {
    return drivingAudioQuoteId({ provider, resolution: data.resolution, fps: data.fps, audioSec: graph.drivingAudioSec })
  }
  if (nodeType === "image-to-video" || nodeType === "text-to-video") {
    return videoGenerationCreditId({
      provider,
      duration: data.duration as number | string | undefined,
      sound: (data.sound ?? data.kling3Sound) as boolean | undefined,
      generateAudio: data.generateAudio as boolean | undefined,
      nodeType: nodeType as "image-to-video" | "text-to-video",
      mode: (data.mode ?? data.kling3Mode ?? data.videoSize) as string | undefined,
      resolution: data.resolution as string | undefined,
      draft: data.draft === true,
      hasVideoRef: graph.videoRefWired === true,
      framesWithReferences: graph.framesWithReferences === true,
      fps: data.fps,
      multiShot: data.multiShot,
      shots: data.shots,
    })
  }

  // Unified generate-video node — mode dispatch (i2v vs t2v) happens at
  // execution time based on the wiring shape. The estimate reads the lane from
  // the wiring by the run's own rule (`generateVideoQuoteLane`), so it names the
  // row the reservation in payload-builder computes from the resolved inputs.
  if (nodeType === "generate-video") {
    return videoGenerationCreditId({
      provider,
      duration: data.duration as number | string | undefined,
      sound: (data.sound ?? data.kling3Sound) as boolean | undefined,
      generateAudio: data.generateAudio as boolean | undefined,
      nodeType: generateVideoQuoteLane(provider, graph.videoStart),
      mode: (data.mode ?? data.kling3Mode ?? data.videoSize) as string | undefined,
      resolution: data.resolution as string | undefined,
      draft: data.draft === true,
      hasVideoRef: graph.videoRefWired === true,
      framesWithReferences: graph.framesWithReferences === true,
      fps: data.fps,
      multiShot: data.multiShot,
      shots: data.shots,
    })
  }


  // Topaz's billed lever is the upscale FACTOR (resolveTopazUpscale); the
  // legacy `targetResolution` on stored node data is mapped forward by the
  // same resolver the route and the worker use, so the estimate the editor
  // shows is the tier that will actually be reserved and rendered.
  if (provider === "topaz-image-upscale") {
    const { creditTier } = resolveTopazUpscale({
      upscaleFactor: data.upscaleFactor as string | undefined,
      targetResolution: data.targetResolution as string | undefined,
    })
    return buildCreditModelIdentifier(provider, undefined, undefined, undefined, creditTier)
  }

  // Nodaro Image Upscale is priced by the OUTPUT's size: the wired photo's recorded
  // size × the factor, as the run reads it (`nodaroImageUpscaleCreditId`, the one
  // sizing every lane uses). A photo whose size the graph does not record —
  // or an output the run will refuse — is quoted at the hold the run reserves.
  if (provider === "nodaro-image-upscale") return nodaroImageUpscaleCreditId(graph.sourceImage, data.upscaleFactor)

  // Image/edit nodes with quality/resolution variable pricing. The input images
  // reach the id for a model priced per image. The size is the one the run
  // renders at its ratio (GPT Image 2.5: 1K only at 27:16, 16:27, 9:8 and 8:9);
  // a masked edit on a model that follows its photo (GPT Image 2.6 Flare and
  // Sunburst) is priced at the size nearest the photo when its size is known.
  const masked = graph.masked ?? (typeof data.maskUrl === "string" && data.maskUrl.length > 0)
  // The model the run goes to with the images wired into the node, and how many of them its price counts.
  const { model, images } = estimatedImageRun(nodeType, provider, data, graph.imageRefsWired ?? 0, graph.imageInputGraph)
  // An edit on "auto" of a model whose auto renders the source at its own size
  // (Ideogram 4.6 Dev) is priced by that image: its size when the graph
  // records it, else the larger size the run holds. Unset on a node whose
  // dropdown shows Auto is "auto" (`nodeAspectRatio`, the payload builder's).
  const autoSourcePricing = autoSourcePricingOfNode(nodeType)
  const followedSize = (masked ? maskedEditResolution(provider, data, graph.sourceImage) : undefined)
    // Only on a node whose run prices it so (`autoSourcePricingOfNode`); a node
    // whose run reads no picture holds the larger size whatever the graph records.
    ?? (autoSourcePricing === undefined ? undefined : estimatedAutoSourceResolution(
      provider,
      { aspectRatio: nodeAspectRatio(nodeType, data.aspectRatio), resolution: data.resolution },
      images,
      autoSourcePricing === "measured" ? graph.firstSentImage : undefined,
    ))
  return buildCreditModelIdentifier(
    model,
    data.quality as string | undefined,
    // "8K" on a model that does not list it: priced at the size its run is sent at, its largest (the catalog snap).
    followedSize ?? (typeof data.resolution === "string" ? resolutionAtAspectRatio(model, data.aspectRatio, imageResolutionFor8K(model, data.resolution) ?? data.resolution) : undefined),
    data.renderingSpeed as string | undefined,
    data.targetResolution as string | undefined,
    images,
    // A GIF's band of frames and an SVG's level, on a model they price (GPT Image 2.6).
    imageFormatLeversOf(data),
    // A set's images, on a model that makes sets (Kling Image 4.0); a masked
    // edit returns one picture.
    masked ? undefined : klingImage4SetCount(data.imageSetCount),
  )
}

/**
 * `estimateWorkflowCredits` with its lines (`DetailedWorkflowEstimate`): the
 * same total — the same sum, told each line as it adds it — whether any line
 * is a metered LLM estimate, and each priced node's figure. For a surface that
 * shows the figure `≈` (`POST /v1/credits/estimate-workflow`); every other
 * caller keeps the number.
 */
export async function estimateWorkflowCreditsDetailed(
  nodes: ReadonlyArray<EstimateNode>,
  edges?: ReadonlyArray<EstimateEdge>,
  options?: WorkflowEstimateOptions,
): Promise<DetailedWorkflowEstimate> {
  const { onNode, perNode } = detailedTally()
  const credits = await estimateRunGraphCredits(asSavedGraph(nodes), edges, options, onNode)
  return { credits, estimate: Object.values(perNode).some((line) => line.estimate), perNode }
}

/** What a run of this workflow will be charged — see `CreditsService.estimateWorkflowCredits`. */
export function estimateWorkflowCredits(
  nodes: ReadonlyArray<EstimateNode>,
  edges?: ReadonlyArray<EstimateEdge>,
  /** A surface that describes an app's inputs BEFORE the user types passes the
   *  exposed text inputs (`speechTextCaps`); a run whose inputs are already
   *  merged onto the nodes passes nothing. */
  options?: WorkflowEstimateOptions,
): Promise<number> {
  return CreditsService.estimateWorkflowCredits(nodes, edges, options)
}

/**
 * What a run of a SUBSET of this workflow will be charged: the nodes in
 * `runNodeIds`, priced on `nodes` (the graph the run executes, its overrides
 * applied) — an agent's Render final quote (decided 2026-10-06).
 */
export async function estimateRunSetCredits(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  runNodeIds: ReadonlySet<string>,
  /** Use-case nodes of the run the caller prices itself (`WorkflowEstimateOptions.pricedElsewhereNodeIds`). */
  pricedElsewhereNodeIds?: ReadonlySet<string>,
  /** What the run's viewer may use (`WorkflowEstimateOptions.multicam` / `.framesWithheld`, `usecaseViewerEstimateFor`). */
  viewer?: UseCaseViewerFlags,
  /** Told each priced node's figure and whether it is a metered estimate (its UGC parts' flags included). */
  onNode?: NodeTally,
  /** Seedance drafts the run finalizes without making them (`WorkflowEstimateOptions.existingDrafts`). */
  existingDrafts?: ExistingSeedanceDrafts,
): Promise<number> {
  return (await estimateRunSetFigures(nodes, edges, runNodeIds, pricedElsewhereNodeIds, viewer, onNode, existingDrafts)).credits
}

/**
 * `estimateRunSetCredits`, with what the run holds beside its price: the figure a
 * balance check of the run compares (a UGC clip is reserved at its hold while it
 * renders), so a check never passes a run whose reservation would then fail.
 */
export function estimateRunSetFigures(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  runNodeIds: ReadonlySet<string>,
  pricedElsewhereNodeIds?: ReadonlySet<string>,
  viewer?: UseCaseViewerFlags,
  onNode?: NodeTally,
  /** Seedance drafts the run finalizes without making them (`WorkflowEstimateOptions.existingDrafts`). */
  existingDrafts?: ExistingSeedanceDrafts,
  /** What the run it goes on from left the nodes this one does not make (`WorkflowEstimateOptions.handedOn`). */
  handedOn?: HandedOn,
): Promise<RunFigures> {
  // The run's graph, its overrides (a Render final's continuation) merged: never re-read as a saved graph.
  return estimateRunGraphFigures(nodes, edges, {
    runNodeIds,
    ...(pricedElsewhereNodeIds && pricedElsewhereNodeIds.size > 0 ? { pricedElsewhereNodeIds } : {}),
    ...usecaseExpandFlags(viewer),
    ...(existingDrafts ? { existingDrafts } : {}),
    ...(handedOn ? { handedOn } : {}),
  }, onNode)
}

/**
 * A run set's estimate WITHOUT its UGC part: the UGC nodes, and the nodes a UGC video's estimate
 * counts as its own (`ugcChains` members), are read as part of the graph and never summed. For a
 * caller that prices the UGC part of the run set itself — an app run's Retry, whose UGC Clip is
 * priced from the clips it will actually render (ee/lib/app-run-resume-price.ts). Everything else as
 * `estimateRunSetCredits` prices it.
 */
export async function estimateRunSetCreditsWithoutUgc(
  nodes: ReadonlyArray<EstimateNode>,
  rawEdges: ReadonlyArray<EstimateEdge>,
  runNodeIds: ReadonlySet<string>,
  /** What the run's viewer may use (`WorkflowEstimateOptions.multicam` / `.framesWithheld`). */
  viewer?: UseCaseViewerFlags,
  /** Seedance drafts the run finalizes without making them (`WorkflowEstimateOptions.existingDrafts`). */
  existingDrafts?: ExistingSeedanceDrafts,
  /** What the run it goes on from left the nodes this one does not make (`WorkflowEstimateOptions.handedOn`). */
  handedOn?: HandedOn,
): Promise<number> {
  const edges = bypassTeleports(nodes, withNamedHandles(rawEdges))
  const prices = hasCredits()
    ? await withExistingSeedanceDrafts(await withLengthPricedUploads(await getChargedPriceTable(), nodes, edges, undefined, runNodeIds), nodes, edges, runNodeIds, existingDrafts)
    : STATIC_BASE_PRICES
  const covered = new Set(ugcChains(nodes, edges).flatMap((c) => c.members.map((m) => m.id)))
  return sumWorkflowEstimate(nodes, edges, prices, { runNodeIds, ...usecaseExpandFlags(viewer), ...(handedOn ? { handedOn } : {}) }, (n) => UGC_NODE_TYPES.has(n.type) || (n.id !== undefined && covered.has(n.id)))
}

/**
 * What a run can spend from a payer's personal pools. In web-free mode the
 * topup pool is excluded — it never spends on a consumer surface. The ONE
 * derivation both the per-model check (`checkCreditsWithProfile`) and the
 * run-set check below read, so the two can never disagree about a balance.
 */
function spendableBalance(
  profile: { subscription_credits?: number | null; topup_credits?: number | null },
  webFree: boolean,
): { subscriptionCredits: number; topupCredits: number; totalBalance: number } {
  const subscriptionCredits = profile.subscription_credits ?? 0
  const topupCredits = webFree ? 0 : (profile.topup_credits ?? 0)
  return { subscriptionCredits, topupCredits, totalBalance: subscriptionCredits + topupCredits }
}

/** Whether a payer can cover a run set — see {@link checkRunSetCredits}. */
export interface RunSetCreditsCheck {
  sufficient: boolean
  required: number
  /**
   * What the payer can spend, for the caller to see. `null` when it is not
   * theirs to see (a deployment payer: the operator's pool stays private, as
   * in the credit guard) or not what pays (a workspace budget, whose headroom
   * is the reservation's to judge).
   */
  available: number | null
  /** Why it is refused; only when `sufficient` is false. */
  message?: string
  /**
   * Refused on a consumer surface where a payg account spends its free pool
   * only (web-free mode) — the credit guard answers that with the
   * subscription ask, not a plain 402. Only present (true) on such a refusal.
   */
  subscriptionRequired?: true
}

/** The credit guard's own words for it (credit-guard-impl.ts): the operator is the fixer. */
export const DEPLOYMENT_OUT_OF_CREDITS = "This deployment is out of credits. Contact your administrator."

/**
 * Can the payer cover a run set priced at `required` credits? Asked BEFORE an
 * execution row exists — an agent's Render final (decided 2026-10-06) — so a
 * run that cannot finish is refused with a 402 rather than started, charged
 * for its first node, and failed at the render's own reservation.
 *
 * Balance only, on the gates the reservation uses (`spendGates`, the payer's
 * profile through `payerProfileId`). Model availability, daily caps and the
 * allowance stay with each node's own preflight in the executor. A workspace
 * payer passes: its budget's ceiling is the reserve RPC's atomic check, as in
 * `checkCreditsWithProfile`. Throws when the payer's profile cannot be read —
 * the caller refuses rather than run unchecked.
 */
export async function checkRunSetCredits(
  userId: string,
  required: number,
  surface: CreditCheckSurface,
): Promise<RunSetCreditsCheck> {
  if (creditsDisabled()) return { sufficient: true, required, available: null }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("tier, subscription_tier, lifetime_topup_credits, subscription_credits, topup_credits")
    .eq("id", payerProfileId(userId, surface.billingContext))
    .single()
  if (error || !profile) throw new Error("The payer's credit profile could not be read")

  const gates = spendGates(effectiveTierOf(profile as CreditProfile), surface)
  if (!gates.personalBalance) return { sufficient: true, required, available: null }

  const { totalBalance } = spendableBalance(profile as CreditProfile, gates.webFree)
  const deployment = surface.billingContext?.payer === "deployment"
  const available = deployment ? null : totalBalance
  if (totalBalance >= required) return { sufficient: true, required, available }
  return {
    sufficient: false,
    required,
    available,
    ...(gates.webFree ? { subscriptionRequired: true as const } : {}),
    message: deployment
      ? DEPLOYMENT_OUT_OF_CREDITS
      : gates.webFree
        ? freePoolShortfallMessage(required, totalBalance)
        : insufficientCreditsMessage(required, totalBalance),
  }
}

/**
 * The listing STORED at publish — a published app's, component's or
 * template's listed price and an app's `base_estimated_credits`, on every
 * publish and republish — in two parts (`AppListingEstimate`, decided
 * 2026-10-06): the preview part, the whole graph at its saved settings, which
 * the creator's fee applies to; and the final part, each Render final, which
 * it does not (0 for a component). ONE function for every listing: the
 * preview stop rule shapes run estimates only, never the listing (decided
 * 2026-10-05). Every publish path calls this, never `estimateWorkflowCredits`
 * — a guard test (`__tests__/listing-estimate-sites.test.ts`) fails the build
 * otherwise. A listing with a figure past what its columns hold is refused
 * here (`ListingPriceTooLargeError`, `lib/listing-price-limit.ts`).
 */
export async function estimateWorkflowListingCredits(
  savedNodes: ReadonlyArray<EstimateNode>,
  rawEdges: ReadonlyArray<EstimateEdge> | undefined,
  options: ListingEstimateOptions & {
    /** The published snapshot's settings: given, the listing also carries its
     *  `ceiling` — the "up to" over the exposed fields (`estimateWorkflowListingRange`). */
    readonly snapshotSettings?: Record<string, unknown> | null
    /** An app's publish: a choice its model's video route refuses is left out of the "up to" and returned
     *  in `leftOutChoices`, for the version to store and every run to refuse (`listingCeiling`). Absent:
     *  such a choice refuses the listing. The saved settings refused refuse it either way. */
    readonly leaveOutRefusedChoices?: boolean
  },
): Promise<AppListingEstimate & { readonly ceiling?: AppListingEstimate; readonly leftOutChoices?: LeftOutChoices | null }> {
  // A saved graph (a stale use-case continuation dropped), priced on the graph
  // the run executes (teleport pairs bypassed, in `listingPricer`).
  const listed = asListedGraph(savedNodes, rawEdges)
  const { edges } = listed
  // A template's voice that an AI text node writes for: at the line saved in it, not at the most that node can write.
  const nodes = options.publishType === "template" ? withSavedLines(listed.nodes, edges, options.speechTextCaps) : listed.nodes
  // A figure past what a listed price can be stored at refuses the listing, before anything is
  // written (decided 2026-12-24) — one check for every publish path and backfill, all of which list here.
  if (options.snapshotSettings !== undefined) {
    const { floor, ceiling, leftOut } = await estimateWorkflowListingRange(nodes, edges, options)
    return refuseListingAboveCreditLimit({ ...floor, ceiling, leftOutChoices: leftOut })
  }
  return refuseListingAboveCreditLimit(await (await listingPricer(nodes, edges, options)).saved(nodes))
}

/** What a listing estimate is asked for (see `estimateWorkflowListingCredits`). */
export type ListingEstimateOptions = {
    readonly publishType: ListingPublishType
    /** The app's exposed text inputs (`speechTextCaps`) — a publish path prices
     *  the graph BEFORE the app user's inputs exist, so an exposed speech text
     *  is a ceiling, not the author's placeholder. */
    readonly speechTextCaps?: ExposedTextCaps
    /** An app's or component's exposed media inputs (`exposedMediaNodeIds`):
     *  a recording the app user replaces is priced with no length. A template
     *  replaces every upload node, whatever is passed. */
    readonly replaceableMediaNodeIds?: ReadonlySet<string>
    /** The nodes whose value the app's user types with no enumerable domain —
     *  free text, an unbounded number (`listingOpenValueNodeIds`): a length a
     *  mapping from one decides is open. Absent: read off `snapshotSettings`
     *  and `speechTextCaps` (`listingOpenValues`). */
    readonly openValueNodeIds?: ReadonlySet<string>
    /** An app's or component's List inputs (`exposedListNodeIds`): priced per
     *  further item beyond the saved count. Ignored for a template. */
    readonly exposedListNodeIds?: ReadonlySet<string>
    /** A component's picture inputs (`componentPictureInputIds`): a Sub-workflow
     *  Input's port and an exposed Upload Image alike. Listed as given in the
     *  "from", and as left empty in the "up to" where that run costs more (an
     *  upload left empty keeps the picture its creator saved in it). */
    readonly pictureInputNodeIds?: ReadonlySet<string>
    /** A component's text inputs (`componentTextInputIds`), listed as its picture
     *  inputs are: with words in each, and left empty (a Text Prompt left empty
     *  keeps the words its creator saved in it). */
    readonly textInputNodeIds?: ReadonlySet<string>
    /** A listing is shown to everyone, so it is a GENERAL user's run (decided
     *  2026-10-20): every listing site passes `usecaseViewerForEveryone(nodes)`
     *  (this flag and `framesWithheld`) — a use-case node lists on several
     *  recordings only while Speaker Map is available to users, never by who
     *  publishes it. Absent: its first
     *  recording only. (Passed in, not read here: the availability modules
     *  import the node registry, which imports this module.) */
    readonly multicam?: boolean
    /** A general user's Speaker Frames answer (`usecaseViewerForEveryone`, decided
     *  2026-10-20): an `auto` framing source lists as the even split while
     *  Speaker Frames is withheld from users. Absent: following faces. */
    readonly framesWithheld?: boolean
}

/**
 * The runs of a graph that leave out pictures its user is asked for (`leftOutPlan`): `leftEmpty` is one of the `inputs`
 * as such a run holds it. A List among them is asked about column by column: a run may fill one and leave another blank.
 */
function leftOutPlanOf(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge>,
  inputs: ReadonlySet<string>,
  leftEmpty: (input: EstimateNode) => EstimateNode,
  /** How many times the listing prices the graph: at its saved settings, and at each choice of its fields. */
  pricings: number,
  /** The Lists whose rows its user writes. */
  writtenListIds: ReadonlySet<string> = new Set(),
  /** The texts whose lines they are (`textsThatFillLists`). */
  writtenTextIds: ReadonlySet<string> = new Set(),
): LeftOutPlan | undefined {
  if (!nodes.some((n) => n.id && inputs.has(n.id))) return undefined
  const reachedFrom = reachesIn(nodes, edges)
  // A row that a List of the user's leaves blank beside another column of it is blank in a column it fills: the cells
  // saved there come back only where it hands on none, which is a run of its own (`inputsLeftEmpty`).
  const ofTheirLists = reachedFrom(nodes.flatMap((n) => (n.id && n.type === "list" && inputs.has(n.id) && listColumnsOf(n.data).length > 1 ? [n.id] : [])))
  const filledByThem = new Set(edges.flatMap((e) => (e.source && ofTheirLists.has(e.source) ? [oneOf(e.target, e.targetHandle ?? "")] : [])))
  const graph = listingGateNodes(nodes.map((n) => {
    if (n.id && inputs.has(n.id)) return leftEmpty(n)
    return n.id && n.type === "list" && ofTheirLists.has(n.id) ? { ...n, data: withBlankColumns(n.data, (handleId) => filledByThem.has(oneOf(n.id!, `${handleId}_in`))) } : n
  }))
  const nodeById = new Map(graph.map((n) => [n.id, n] as const))
  const reruns = runRerunIds(nodes, undefined)
  const columnsOf = new Map(graph.flatMap((n): Array<[string, string[]]> => {
    const columns = n.type === "list" && inputs.has(n.id) ? listColumnsOf(n.data).flatMap((column) => (typeof column?.handleId === "string" ? [column.handleId] : [])) : []
    return columns.length > 0 ? [[n.id, columns]] : []
  }))
  const inColumns = (id: string): readonly string[] => columnsOf.get(id)?.map((column) => oneOf(id, column)) ?? [id]
  // Asked about video after video on the same wires: a graph is read once for all of them. Each run of a video is the video with wires of its own.
  const startsIn = (read: typeof graph, rowsToCome?: (listId: string) => number | undefined): PictureGraph["startOf"] => {
    let last: { readonly wires: ReadonlyArray<EstimateEdge>; readonly isGiven: (inputId: string) => boolean; readonly startOf: ReturnType<typeof videoRunStartsOf> } | undefined
    return (videoId, wires, isGiven) => {
      if (last?.wires !== wires || last.isGiven !== isGiven) {
        const runs = [...new Set(wires.map((e) => e.target))].flatMap((id) => {
          const video = nodeById.has(id) ? undefined : nodeById.get(nodeOfOne(id))
          return video ? [{ ...video, id, parentId: undefined }] : []
        })
        last = { wires, isGiven, startOf: videoRunStartsOf([...read, ...runs], listingGateEdges(wires), reruns, (id) => inColumns(id).some(isGiven), rowsToCome) }
      }
      return last.startOf(videoId)
    }
  }
  const videos = new Set(graph.flatMap((n) => (n.type === "generate-video" ? [n.id] : [])))
  const isInput = (id: string) => inputs.has(nodeOfOne(id))
  const notAList = (id: string) => isInput(id) && !columnsOf.has(nodeOfOne(id))
  // Behind a Text Prompt a List is read with the rows it was saved with, though its user may write more. So is one on any
  // wire that a text of theirs fills.
  const written = new Set(graph.flatMap((n) => (writtenListIds.has(n.id) ? [n.id] : [])))
  let longer: PictureGraph["startOf"] | undefined
  const withLongerLists = () => {
    const runsOf = serverVideoRunsOf(graph, listingGateEdges(edges), reruns, isInput)
    const longest = Math.max(1, ...[...videos].map((id) => runsOf(id)?.count ?? 1))
    const ofLines = withLinesInEach(graph, edges, writtenTextIds, 1 + Math.min(longest, LONGEST_LIST_OUTGROWN))
    return startsIn(listingGateNodes(ofLines), (listId) => (written.has(listId) ? longest + 1 : undefined))
  }
  const firstOlder = new Map(edges.filter((e) => e.targetHandle === "in" && columnsOf.has(e.target)).reverse().map((e) => [e.target, e] as const))
  /** The columns of a List that read a wire into it: the one its handle names; every one, for the first on the older `in`. */
  const columnsReading = (wire: EstimateEdge): readonly string[] => {
    const columns = columnsOf.get(wire.target)
    if (!columns) return [wire.target]
    if (wire.targetHandle === "in") return firstOlder.get(wire.target) === wire ? inColumns(wire.target) : []
    return wire.targetHandle?.endsWith("_in") ? [oneOf(wire.target, wire.targetHandle.slice(0, -"_in".length))] : []
  }
  /** A wire as it leaves the List's one column, or fills those that read it. */
  const byColumn = (wire: EstimateEdge) => listingGateEdges([wire]).flatMap((e) => {
    const columns = columnsOf.get(e.source)
    const source = columns ? oneOf(e.source, columns.find((column) => column === e.sourceHandle) ?? columns[0]!) : e.source
    return columnsReading(wire).map((target) => ({ ...e, source, target }))
  })
  const sourcesOf = videoWireSourcesOf(graph.flatMap((n) => inColumns(n.id).map((id) => ({ ...n, id }))), edges.flatMap(byColumn), reruns)
  const savedAs = new Map(nodes.map((n) => [n.id, n.data] as const))
  // The first of several wires into one column fills it.
  const intoColumn = new Map([...edges].reverse().map((e) => [oneOf(e.target, e.targetHandle ?? ""), e] as const))
  /** The rows of a List that hold a value, read once however many wires leave it. */
  const rowsHeld = new Map<string, readonly unknown[]>()
  const rowsHeldIn = (listId: string): readonly unknown[] => {
    const data = savedAs.get(listId)
    const rows = rowsHeld.get(listId) ?? (Array.isArray(data?.rows) ? data.rows : []).filter((row) => listColumnsOf(data).some((_, i) => cellOf(row, i)))
    rowsHeld.set(listId, rows)
    return rows
  }
  const blankIn: PictureGraph["blankIn"] = (wire) => {
    const behind = new Set([wire])
    const lists: Array<string | number> = []
    // The set grows while it is walked: a column hands on its own cells, or those of the column that fills it.
    for (const { source = "", sourceHandle } of behind) {
      if (nodeById.get(source)?.type !== "list") continue
      const fills = intoColumn.get(oneOf(source, `${sourceHandle}_in`))
      if (fills) behind.add(fills)
      const columns = listColumnsOf(savedAs.get(source))
      if (columns.length < 2) continue
      if (inputs.has(source) || writtenListIds.has(source)) {
        lists.push(source)
        continue
      }
      const column = Math.max(0, columns.findIndex((one) => one?.handleId === sourceHandle))
      const rows = rowsHeldIn(source)
      const values = rows.filter((row) => cellOf(row, column)).length
      if (values > 1 && values < rows.length) lists.push(rows.length)
    }
    return lists
  }
  /** Read with the Lists among the inputs filled in whole: the rows each was saved with, and `least` of them. */
  const onRows = (least: number) => {
    const inRows = (data: EstimateNode["data"]) => withEveryCell(withListItemCount(data, Math.max(least, listItemCount(data))))
    let starts: PictureGraph["startOf"] | undefined
    return (videoId: string, wires: ReadonlyArray<EstimateEdge>) =>
      (starts ??= startsIn(graph.map((n) => (columnsOf.has(n.id) ? { ...n, data: inRows(savedAs.get(n.id)) } : n))))(videoId, wires, notAList)
  }
  return leftOutPlan({
    edges,
    videos,
    inputs: new Set([...inputs].flatMap(inColumns)),
    startOf: startsIn(graph),
    ...(columnsOf.size > 0 && { startOnRows: onRows(1), startOnSeveral: onRows(2) }),
    ...(written.size + writtenTextIds.size > 0 && { startOnLongerLists: (videoId, wires) => (longer ??= withLongerLists())(videoId, wires, isInput) }),
    sourcesOf: (wire) => byColumn(wire).flatMap((e) => [...sourcesOf(e)]),
    runsPerItem: runsPerItemIn(nodes),
    blankIn,
    writtenLists: new Set([...writtenListIds, ...writtenTextIds]),
    reachedFrom,
  }, nodes.length * pricings)
}

/**
 * The most each node costs over several pricings of a graph, each figure on its own, summed: no less than any one of
 * them. `add` takes one pricing, asked with the tally it is told by, and what it holds beside its nodes (the UGC part).
 */
function dearestOfEachNode() {
  const pricings: Array<{ readonly listing: AppListingEstimate; readonly beside: number; readonly nodes: ToldOfNodes }> = []
  const most = (part: "preview" | "final", figure: "fixed" | "perMinute") => {
    const each = new Map<string, number>()
    for (const { nodes } of pricings) for (const [id, told] of nodes) if (id.startsWith(`${part}:`)) each.set(id, Math.max(each.get(id) ?? 0, told[figure]))
    return [...each.values()].reduce((sum, credits) => sum + credits, 0)
  }
  return {
    add: async (beside = 0, price: (onNode: ListingTally) => Promise<AppListingEstimate>) => {
      const nodes: ToldOfNodes = new Map()
      const listing = await price(tellInto(nodes))
      pricings.push({ listing, beside, nodes })
    },
    listing: (): AppListingEstimate => ({
      ...partwiseMax(pricings.map(({ listing }) => listing)),
      preview: most("preview", "fixed") + Math.max(0, ...pricings.map(({ beside }) => beside)),
      previewPerMinute: most("preview", "perMinute"),
      final: most("final", "fixed"),
      finalPerMinute: most("final", "perMinute"),
    }),
  }
}

/**
 * The listing's price table and rules, prepared once (the price table, the
 * probed reference clips, the UGC seam): `saved` prices the saved graph (the
 * listing, the range's floor); `choice` prices one choice's graph for the
 * range's ceiling, its UGC part asked through the seam for THAT graph (a
 * script's exposed length or language moves it), every answer asked once.
 */
async function listingPricer(
  nodes: ReadonlyArray<EstimateNode>,
  rawEdges: ReadonlyArray<EstimateEdge> | undefined,
  /** With the published snapshot's settings when the caller has them: its free-text inputs are open values (`listingOpenValues`). */
  options: ListingEstimateOptions & { readonly snapshotSettings?: Record<string, unknown> | null },
  /** How many choices it is asked to price beside the saved settings. */
  choices = 0,
): Promise<{
  readonly saved: (graph: ReadonlyArray<EstimateNode>) => Promise<AppListingEstimate>
  /** The most a run at the saved settings costs, whether or not its user gives the pictures the app asks for. */
  readonly savedAtMost: (graph: ReadonlyArray<EstimateNode>) => Promise<AppListingEstimate>
  readonly choice: (graph: ReadonlyArray<EstimateNode>) => Promise<AppListingEstimate>
}> {
  // Priced on the graph the run executes (teleport pairs bypassed), as above.
  const edges = rawEdges && bypassTeleports(nodes, withNamedHandles(rawEdges))
  // An upload the app user replaces (every upload of a template, or of a call
  // that names none) is not probed: its Seedance reference-video price stays
  // the worst case, as the listing's other length prices do.
  const replaced = options.publishType === "template" || !options.replaceableMediaNodeIds
    ? new Set(nodes.flatMap((n) => (n.id && n.type === "upload-video" ? [n.id] : [])))
    : options.replaceableMediaNodeIds
  // A listing prices every choice as if it were offered: a choice hidden right now (lib/route-choices.ts)
  // follows the live state — refused at run while hidden, offered again without a republish — so the
  // listed price (and its "up to") never leaves it out, and a publish is never refused for it nor stores
  // it. Such a node is priced with the route set aside (`listedHiddenChoices`, estimateNodeCredits).
  const given = withGivenPictures(hasCredits()
    ? await (async () => {
        const table = await getChargedPriceTable()
        return withLengthPricedUploads({ ...table, listing: true, routeChoices: undefined, listedHiddenChoices: table.routeChoices }, nodes, edges, replaced)
      })()
    : STATIC_BASE_PRICES, options.pictureInputNodeIds)
  // The app inputs its user types with no enumerable domain: a length mapped from one is open.
  const openValues = listingOpenValues(options, nodes)
  const readsAWire = new Set(edges?.map((e) => e.target))
  /** Where an app's user writes words, or whoever uses a component. */
  const written = options.publishType === "app" ? openValues : options.textInputNodeIds
  const prompts = new Set(nodes.flatMap((n) => (n.id && written?.has(n.id) && (n.type === "text-prompt" || n.type === "sub-workflow-input") && !readsAWire.has(n.id) ? [n.id] : [])))
  const itemInputs = itemInputsOf(options.publishType, options.exposedListNodeIds, openValues, nodes, edges ?? [])
  const itemTexts = itemInputsOfType("text-prompt", nodes, itemInputs)
  const prices = options.publishType === "template" ? given : withWrittenLists(withGivenPictures(given, prompts), options.exposedListNodeIds, options.publishType)
  const takeTurn = listingTurns()
  const memo: UgcAnswerMemo = new Map()
  /** A graph and its wires as a run finds them, the inputs whose further items are priced in it (`itemInputsOf`), and its runs without pictures of its user's. */
  interface PlannedRun {
    readonly nodes: ReadonlyArray<EstimateNode>
    readonly wires: ReadonlyArray<EstimateEdge> | undefined
    readonly itemsOf: ReadonlySet<string> | undefined
    readonly leftOut?: LeftOutPlan
  }
  const asDrawn = (graph: ReadonlyArray<EstimateNode>): PlannedRun => ({ nodes: graph, wires: edges, itemsOf: itemInputs })
  // The UGC part of a graph, priced through its seam, in the preview part (it is the app run's), and
  // for each List the app's user fills (or text that fills one), what one further item adds to it (a UGC node
  // it fans out runs once more), for that input's per-item figure, as a run with more items charges it.
  const ugcOf = async (run: PlannedRun, where: "saved" | "choice") => {
    try {
      return await ugcOfGraph(run)
    } catch (err) {
      // The UGC part could not be priced (an estimate that failed, or a failure before any was asked):
      // the listing is refused, naming the choice — never listed at 0, never a raw error.
      if (err instanceof UgcPartUnpricedError) throw new UgcListingUnpricedError(where, err.input, { cause: err.cause })
      throw new UgcListingUnpricedError(where, undefined, { cause: err })
    }
  }
  const ugcOfGraph = async ({ nodes: graph, wires: drawn }: PlannedRun) => {
    const ugc = await ugcPartOf(graph, drawn, undefined, memo, true, () => listedRunsOf(graph, drawn, runRerunIds(graph, undefined), prices))
    const perItem = new Map<string, number>()
    if (ugc && options.publishType !== "template") {
      const { itemsOf } = furtherItemsIn(graph, drawn ?? [], options.publishType, prices)
      for (const inputId of itemInputs ?? []) {
        await takeTurn()
        const items = await takingTurns(itemsOf(inputId), takeTurn)
        for (const { from } of items?.steps ?? []) {
          const one = await ugcPartOf(items!.withItems(from), drawn, undefined, memo, true, () => items!.runsWith(from))
          const two = await ugcPartOf(items!.withItems(from + 1), drawn, undefined, memo, true, () => items!.runsWith(from + 1))
          const step = (two?.credits ?? 0) - (one?.credits ?? 0)
          if (step > (perItem.get(inputId) ?? 0)) perItem.set(inputId, step)
        }
      }
    }
    return { ugc, perItem }
  }
  type UgcAnswer = Awaited<ReturnType<typeof ugcOfGraph>>
  const priceWith = async ({ nodes: graph, wires, itemsOf }: PlannedRun, { ugc, perItem }: UgcAnswer, table = prices, onNode?: ListingTally): Promise<AppListingEstimate> => {
    const split = await takingTurns(listingEstimate(graph, wires ?? [], table, options.publishType, ugc?.skip, options.speechTextCaps, options.replaceableMediaNodeIds, openValues, itemsOf, usecaseExpandFlags(options), perItem, onNode), takeTurn)
    const estimate = listingHoldsMeteredEstimate(graph, wires, usecaseExpandFlags(options), ugc ?? undefined)
    return { ...split, preview: split.preview + (ugc?.credits ?? 0), ...(estimate ? { estimate: true as const } : {}) }
  }
  // The user of an app or a component can leave a picture it asks for empty: a video that would start from it
  // runs from text, which some models charge more for. The "up to" prices those runs too (one its model
  // refuses is never charged). A template's cloner fills theirs in.
  const isComponent = options.publishType === "component"
  const pictureInputs: ReadonlySet<string> = isComponent
    // The inputs it names, and no other upload or List: whoever uses it cannot reach the creator's own.
    ? options.pictureInputNodeIds ?? new Set()
    : new Set([...nodes.flatMap((n) => (n.id && n.type === "upload-image" && replaced.has(n.id) ? [n.id] : [])), ...(options.exposedListNodeIds ?? [])])
  // An app's user can clear the picture its creator saved in an input; a component's input left empty keeps it.
  const leftEmpty = (n: EstimateNode): EstimateNode => (isComponent ? n : { ...n, data: n.type === "list" ? withNoItems(n.data) : {} })
  const givenAll: ChargedPriceTable = { ...withGivenPictures(prices, pictureInputs), shortenedListIds: options.exposedListNodeIds }
  const drawnIds = new Set(nodes.map((n) => n.id))
  /** The Lists an app's user may give fewer items than its creator saved. */
  const appLists: ReadonlySet<string> = isComponent ? new Set() : options.exposedListNodeIds ?? new Set()
  /** What its user may leave empty: a component's input that holds a picture or words keeps them. */
  const mayBeEmpty = new Set(nodes.flatMap(({ id, type, data = {} }) => {
    if (!id) return []
    if (!isComponent) return replaced.has(id) || appLists.has(id) || prompts.has(id) ? [id] : []
    return (pictureInputs.has(id) || prompts.has(id)) && !heldNodeOutput({ id, type, data }, undefined) ? [id] : []
  }))
  const inputsIn = new Map<string, string[]>()
  for (const { id, type, parentId } of nodes) {
    if (!id || !parentId || type === "list" || type === "group" || !mayBeEmpty.has(id)) continue
    const beside = inputsIn.get(parentId)
    if (beside) beside.push(id)
    else inputsIn.set(parentId, [id])
  }
  const typeOf = new Map(nodes.map((n) => [n.id, n.type] as const))
  const itemsHeld = new Map(nodes.flatMap((n) => (n.id && n.type === "list" ? [[n.id, cellsHeld(n.data)] as const] : [])))
  const emptied = inputsLeftEmpty(edges ?? [], (id) => typeOf.get(id), mayBeEmpty, (listId, column) => itemsHeld.get(listId)?.(column) ?? 0, (id) => inputsIn.get(id) ?? [])
  const shortLists = shortListsIn(edges ?? [], appLists, itemTexts ?? new Set(), emptied, isComponent ? givenAll : withGivenPictures(givenAll, replaced), takeTurn)
  const runShortOf = (graph: ReadonlyArray<EstimateNode>, short: readonly LeftShort[], itemsOf: ReadonlySet<string> = new Set()): PlannedRun => ({ ...leftShort(graph, edges ?? [], short), itemsOf })
  /**
   * The runs of one graph that its most is read from: with all its creator saved, and with some of what its user is asked
   * for left short. `oneByOne` are all that differ, each with its pictures left out; absent when they are too many to
   * price, or are not asked for (`tellsApart`).
   */
  const planOf = async (graph: ReadonlyArray<EstimateNode>, tellsApart = true): Promise<{ readonly saved: PlannedRun; readonly oneByOne?: ReadonlyArray<PlannedRun> }> => {
    const planned = (run: PlannedRun): PlannedRun => ({ ...run, leftOut: leftOutPlanOf(run.nodes, run.wires ?? [], pictureInputs, leftEmpty, 1 + choices, options.exposedListNodeIds, itemTexts) })
    const saved = planned(asDrawn(graph))
    if (!tellsApart || (saved.leftOut && !saved.leftOut.together)) return { saved }
    // Beside the user's pictures and without them: a List of one picture may run a node as often as none does, for more.
    const runs = new Map<string, { readonly short: readonly LeftShort[]; readonly itemsOf: ReadonlySet<string> }>()
    for (const leftOut of saved.leftOut ? [saved.leftOut.wires, undefined] : [undefined]) {
      const { every, further } = await shortLists(graph, leftOut)
      if (!every) return { saved }
      for (const [short, itemsOf] of [...every.map((mix) => [mix, new Set<string>()] as const), ...further]) {
        const key = JSON.stringify(short.map(({ of, pip }) => [of, pip]))
        runs.set(key, { short, itemsOf: new Set([...(runs.get(key)?.itemsOf ?? []), ...itemsOf]) })
      }
    }
    const oneByOne = [saved]
    for (const { short, itemsOf } of runs.values()) {
      await takeTurn()
      oneByOne.push(planned(runShortOf(graph, short, itemsOf)))
    }
    const pricings = oneByOne.reduce((sum, { leftOut }) => sum + 1 + (leftOut?.pricings ?? 0), -1)
    const isFew = oneByOne.every(({ leftOut }) => !leftOut || leftOut.together) && pricings * graph.length * (1 + choices) <= LEFT_OUT_NODES_PRICED_AT_MOST
    return isFew ? { saved, oneByOne } : { saved }
  }
  /** The most such a run costs, whichever pictures it is given. */
  const mostGiven = async (planned: PlannedRun, ugc: UgcAnswer): Promise<AppListingEstimate> => {
    const { nodes: graph, wires: drawn, itemsOf: lists, leftOut } = planned
    if (!leftOut?.together || !drawn) return priceWith(planned, ugc, givenAll)
    const table = { ...givenAll, leftOutPictures: { sets: leftOut.apart, byRow: leftOut.byRow } }
    /** The run without these wires: all of it, or the nodes and the Lists of a group alone. */
    const listed = async (gone?: ReadonlySet<EstimateEdge>, group?: Pick<LeftOutGroup, "reaches" | "lists">): Promise<ListedRun> => {
      const items: FurtherItemPrice[] = []
      const wires = gone ? drawn.filter((e) => !gone.has(e)) : drawn
      // A step of a use-case node's chain has an id of its own, and is always priced.
      const isKnown = group && ((n: EstimateNode) => drawnIds.has(n.id) && !group.reaches.has(n.id!))
      const itemsOf = group ? new Set([...group.lists].filter((id) => lists?.has(id))) : lists
      const listing = await takingTurns(listingEstimate(graph, wires, table, options.publishType, ugc.ugc?.skip, options.speechTextCaps, options.replaceableMediaNodeIds, openValues, itemsOf, usecaseExpandFlags(options), ugc.perItem, undefined, (item) => items.push(item), isKnown), takeTurn)
      return { listing: { ...listing, preview: listing.preview + (ugc.ugc?.credits ?? 0) }, items }
    }
    const whole = await listed()
    const groups: PricedGroup[] = []
    for (const group of leftOut.together) {
      await takeTurn()
      const { listing } = await listed(undefined, { reaches: group.reaches, lists: new Set() })
      const runs: ListedRun[] = []
      for (const gone of group.runs) {
        await takeTurn()
        const run = await listed(gone, group).catch(refusedIsFree)
        if (run) runs.push(run)
      }
      groups.push({ given: listing, runs })
    }
    return mostOverPictures(whole, groups)
  }
  const savedPlan = options.publishType === "template" || !edges ? undefined : await planOf(nodes)
  const atMost = async (graph: ReadonlyArray<EstimateNode>, ugc: UgcAnswer, where: "saved" | "choice"): Promise<AppListingEstimate> => {
    await takeTurn()
    if (!savedPlan) return priceWith(asDrawn(graph), ugc)
    // A choice may change how many items a list has, and with it which list runs a video. The choices are compared with
    // each other: none is told apart when the saved settings are not.
    const plan = graph === nodes ? savedPlan : await planOf(graph, savedPlan.oneByOne !== undefined)
    const askedFor = (run: PlannedRun) => (run === plan.saved ? ugc : ugcOf(run, where))
    if (plan.oneByOne) {
      const listings: AppListingEstimate[] = []
      for (const run of plan.oneByOne) {
        await takeTurn()
        const price = mostGiven(run, await askedFor(run))
        const listing = run === plan.saved ? await price : await price.catch(refusedIsFree)
        if (listing) listings.push(listing)
      }
      return partwiseMax(listings)
    }
    // Too many to price one at a time: every node by itself, each video at its dearest, in the mix that runs it most often.
    const { leftOut } = plan.saved
    const table = leftOut ? { ...givenAll, leftOutPictures: { sets: leftOut.byItself, byRow: leftOut.byRow, lists: leftOut.lists } } : givenAll
    const { most, runsAtMost, further } = await shortLists(graph)
    // As many of those mixes as there is room to price. Where that is not all, each node is taken in them as often as any mix runs it.
    const room = Math.max(1, Math.floor(LEFT_OUT_NODES_PRICED_AT_MOST / (graph.length * (1 + choices))))
    const inMixes = most.slice(0, room).map((short) => runShortOf(graph, short))
    const mixTable = most.length > room ? { ...table, runsAtLeast: runsAtMost } : table
    const told = dearestOfEachNode()
    for (const run of [plan.saved, ...inMixes, ...[...further].map(([short, itemsOf]) => runShortOf(graph, short, itemsOf))]) {
      await takeTurn()
      const asked = await askedFor(run)
      const added = told.add(asked.ugc?.credits, (onNode) => priceWith(run, asked, inMixes.includes(run) ? mixTable : table, onNode))
      await (run === plan.saved ? added : added.catch(refusedIsFree))
    }
    return told.listing()
  }
  const saved = await ugcOf(asDrawn(nodes), "saved")
  return {
    saved: (graph) => priceWith(asDrawn(graph), saved),
    savedAtMost: (graph) => atMost(graph, saved, "saved"),
    // A graph with no UGC video asks nothing and prices as before.
    choice: async (graph) => atMost(graph, await ugcOf(asDrawn(graph), "choice"), "choice"),
  }
}

/**
 * A listing as a RANGE (decided 2026-10-14): `floor` is the listing at the
 * saved settings (`estimateWorkflowListingCredits`, as it always was; an app's
 * as its runs start from them, `appRunsOf`); `ceiling`
 * the most a run can cost over the choices the app's user has — every exposed
 * field of `snapshotSettings`' presentation, priced per combination through the
 * same listing rules (`listing-range.ts`, bounded and documented there), with
 * a list output whose count the user types counted at the most a run makes. A
 * listing whose choices cannot move a price has `ceiling` equal to `floor`.
 */
export async function estimateWorkflowListingRange(
  savedNodes: ReadonlyArray<EstimateNode>,
  savedEdges: ReadonlyArray<EstimateEdge> | undefined,
  options: ListingEstimateOptions & {
    /** The published snapshot's settings: its presentation's exposed fields are the choices. */
    readonly snapshotSettings?: Record<string, unknown> | null
    /** Leave a choice the route refuses out of the ceiling, returned in `leftOut` (see `estimateWorkflowListingCredits`). */
    readonly leaveOutRefusedChoices?: boolean
  },
): Promise<{ floor: AppListingEstimate; ceiling: AppListingEstimate; leftOut: LeftOutChoices | null }> {
  const { nodes: saved, edges } = asListedGraph(savedNodes, savedEdges)
  const runs = options.publishType === "app" ? appRunsOf(saved, edges, options.snapshotSettings) : undefined
  const nodes = runs ? runs.nodesOf({}) : saved
  // A list output whose count the app's user types (object names as free text) is counted at the most
  // a run makes, in the "up to" only (decided 2026-12-25): the floor below stays at the saved settings.
  // A model typed the same way is priced under each model its unit runs, exactly or not at all
  // (`ListingTooManyChoicesError`: more combinations than a listing prices).
  const openValues = listingOpenValues(options, nodes)
  const openListKeys = listingOpenListKeys(options.snapshotSettings, nodes, edges, openValues)
  const domains = [...listingOpenModelDomains(nodes, openListKeys), ...(runs ? await appFieldDomains(options.snapshotSettings, nodes, runs) : listingFieldDomains(options.snapshotSettings, nodes))]
  const reach: ListingReach = {
    reachedFrom: reachesIn(nodes, edges ?? []),
    inputs: [
      ...(options.replaceableMediaNodeIds ?? []), ...(options.pictureInputNodeIds ?? []), ...(options.textInputNodeIds ?? []),
      ...(itemInputsOf(options.publishType, options.exposedListNodeIds, openValues, nodes, bypassTeleports(nodes, withNamedHandles(edges ?? []))) ?? []),
    ],
  }
  const price = await listingPricer(nodes, edges, options, listingChoiceCount(domains, openListKeys, reach))
  const floor = await price.saved(nodes)
  // A combination a route refuses because it makes a choice hidden right now is never stored as left out:
  // it follows the live state (lib/route-choices.ts), refused while hidden and offered again once served.
  const choices = hasCredits() ? await routeChoicesNow() : undefined
  const { ceiling, leftOut } = await listingCeiling(nodes, domains, await price.savedAtMost(nodes), price.choice, {
    leaveOutRefused: options.leaveOutRefusedChoices === true,
    openListKeys,
    reach,
    runs,
    ...(choices ? { liveHidden: (graph: ReadonlyArray<EstimateNode>) => hiddenRouteChoiceGraphRefusal({ nodes: graph, edges }, choices) !== null } : {}),
  })
  return { floor, ceiling, leftOut }
}
