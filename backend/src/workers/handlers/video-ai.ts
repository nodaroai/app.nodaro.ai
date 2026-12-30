import { markVideoSendStarted } from "../../lib/video-send-start.js"
import type { ProviderCostBasis } from "../../lib/job-cost-basis.js"
// @reads-none reads only the media it renders or extracts into work dirs
import { dirname } from "node:path"
import { supabase } from "../../lib/supabase.js"
import {
  IMAGE_TO_VIDEO_DEFAULT_PROVIDER, LIP_SYNC_DEFAULT_PROVIDER, MOTION_TRANSFER_DEFAULT_PROVIDER, TEXT_TO_VIDEO_DEFAULT_PROVIDER,
  VIDEO_RETAKE_MODEL, QUEUED_VIDEO_TO_VIDEO_PROVIDER, VIDEO_UPSCALE_DEFAULT_PROVIDER, VOICED_VIDEO_DEFAULT_PROVIDER,
} from "./default-models.js"
import { uploadToR2 } from "../../lib/storage.js"
import { storeVideoAsIs, type StoredVideo } from "../../lib/video-result-store.js"
import {
  imageToVideo,
  textToVideo,
  videoToVideo,
  lipSync,
  lipSyncVideo,
  motionTransfer,
  videoUpscale,
  speechToVideo,
} from "../../providers/index.js"
import { KIE_LIP_SYNC_MODELS } from "../../providers/kie/models.js"
import type { ProgressCallback, ProviderResult } from "../../providers/provider.interface.js"
import { runVeoExtendTask, runVeo1080pTask, runVeo4kTask, KieError, isUpstreamKieFailure } from "../../providers/kie/client.js"

import { runRunwayExtendTask } from "../../providers/kie/runway-client.js"
import { replicateLipSync } from "../../providers/replicate/lip-sync.js"
import { falLipSync } from "../../providers/fal/lip-sync.js"
import { falTopazRheaUpscale } from "../../providers/fal/topaz-rhea.js"
import { readRheaRunFields } from "../../lib/topaz-rhea-plan.js"
import { deliverRheaOutput } from "../../lib/topaz-rhea-delivery.js"
import { falGeminiOmniExtend, GEMINI_OMNI_EXTEND_KEY_COVERAGE, GEMINI_OMNI_EXTEND_SENT_REQUEST_KEY, geminiOmniExtendSentRequestOf, type GeminiOmniExtendSentRequest } from "../../providers/fal/gemini-omni-extend.js"
import { falGeminiOmniExtendCostUsd } from "../../providers/fal/pricing.js"
import { requireProviderKey } from "../../providers/provider-keys.js"
import { extendSourceAspectProblem, displayVideoSize } from "../../lib/extend-source-shape.js"
import { geminiOmniExtendResolution, isGeminiOmniExtendProvider, seedanceExtend4kSourceProblem } from "@nodaro/render-rules"
import { prepareLipSyncAudio } from "../../providers/kie/lip-sync-audio.js"
import { lipSyncAudioPricingOf, lipSyncModelLabel } from "../../lib/lip-sync-inputs.js"
import { providersCanFetchOwnMedia } from "../../lib/own-media-reachability.js"
import { replicateFaceSwap } from "../../providers/replicate/face-swap.js"
import { runGroundedSam } from "../../providers/replicate/grounded-sam.js"
import {
  runLtxTextToVideo,
  runLtxImageToVideo,
  runLtxAudioToVideo,
  runLtxExtend,
  runLtxRetake,
} from "../../providers/replicate/ltx-video.js"
import { config } from "../../lib/config.js"
import { loopTrimAddonCreditsFor } from "../../lib/loop-trim-addon.js"
import {
  canonicalVideoProvider,
  FAL_LIP_SYNC_PROVIDERS,
  REPLICATE_LIP_SYNC_PROVIDERS,
  retiredLipSyncProviderName,
  SEEDANCE_2_EXTEND_STITCH,
  SEEDANCE_LIP_SYNC_PROVIDERS,
  resolveSeedanceTaskType,
  getDialogueCapabilities,
  dialogueProviderOf,
  isVeoProvider,
  isSeedanceExtendProvider,
  isPixverseExtendProvider,
  isGrokExtendProvider,
  getVideoAudioCapability,
  videoAudioIntent,
  type VideoAudioRequest,
  type VideoUpscaleProvider
} from "@nodaro/shared/models"
import { SEEDANCE_LIP_SYNC_SECONDS, isDrivingAudioLipSyncProvider, isLipSyncChargedAtRunCost, isSeedanceLipSyncProvider, seedanceLipSyncResolution, grokExtendSeconds, ltxExtendDurationSec, ltxRetakeDurationSec, pixverseExtendCreditId, pixverseExtendQuality, tailExtendResolution, usdToCredits } from "@nodaro/shared/credits"
import { faceSwapSettle } from "../../lib/face-swap-input.js"
import { isAutoVideoDuration, ttsSupportsAudioTags, isDraftFinalizeProvider } from "@nodaro/shared/model-catalog"
import type { CharacterVoiceSpec, DialogueLine, ResolvedDialogueVoiceLine } from "@nodaro/shared/pipeline"
import type { VideoCharacterReference, FrameFit, FrameDelivery } from "@nodaro/shared/video"
import { mergeVideoAudio } from "../../providers/video/merge-video-audio.js"
import { drivingAudioUrlOf, layDrivingAudioIfSilent } from "../../lib/driving-audio-lay.js"
import { extendTailPicture, extensionPictureSeconds, pictureSecondsOf, SQUARE_PIXEL_PICTURE_FILTER, stitchExtension, type ExtendStitchResult } from "../../providers/video/extend-stitch.js"
import { compareOpening, returnedChargedSec } from "../../providers/video/extend-joined-return.js"
import { readJoinedAnswer, saidMatch } from "../../providers/video/extend-joined-match.js"
import { sourceEndingSearch } from "../../providers/video/extend-join-search.js"
import { stitchRate } from "../../providers/video/extend-stitch-args.js"
import { cutNativeExtension, nativeExtensionCutStartSec, pictureStartOffsetSec } from "../../providers/video/native-extension-cut.js"
import { runPixverseExtend } from "../../providers/kie/pixverse-extend.js"
import { runGrokExtend, type GrokExtendSeconds } from "../../providers/kie/grok-extend.js"
import { resolveGrokExtendSource, type GrokExtendSource } from "../../lib/grok-extend-source.js"
import { probeMatched, probeMatchedOrThrow } from "../../providers/video/matched-encode.js"
import { repeatClipForLine } from "../../providers/video/repeat-clip.js"
import { extractTailToFile } from "../../providers/video/extract-tail.js"
import { extractFrame } from "../../providers/video/extract-frame.js"
import { resolveSourceMatchedAspect } from "../../providers/video/source-matched-aspect.js"
import {
  extendSourceTooShortMessage,
  extensionTooShort,
  extensionTooShortMessage,
  isTailRecipeProvider,
  tailCutSec,
  tailRecipeSeconds,
  TAIL_RECIPES,
  type TailRecipeStitch,
} from "../../lib/extend-recipe.js"
import { isExtendChargedBySecondsSent, returnedSecondsBaseCredits, seedanceExtendHeldSourceSec, sentChargedExtendBaseCredits } from "../../lib/seedance-extend-credits.js"
import { EXTEND_TASK_KINDS, extendResumeOnly, extendResumesProviderTask } from "../../lib/extend-sent-task.js"
import { extendTaskHook, forgetExtendTask, keepExtendSentRecord, pollExtendTask, resumeExtendTask } from "../../lib/extend-provider-task.js"
import { extendVideoStoresTaskOn } from "../../lib/extend-video-stores-task-setting.js"
import { declaredJobBudgetMs } from "../../lib/job-budget.js"
import { creditIdBaseCredits } from "../../lib/credit-id-base.js"
import { pixverseExtendSeconds } from "../../lib/extend-native.js"
import { cutChainedMovTail, findChainedMovReference, isMovUrl } from "../../lib/seedance-extend-mov-chain.js"
import { jobFileObjectId, rawExtensionObjectId } from "../../lib/job-output-keys.js"
import { clearRawExtensionUrl, deleteUnnamedDeliveredObject, deliveredKeepsKey, discardIfNeverRecorded, discardJustStored, isLastAttempt, recordStoredObjectAndCharge, storeBeginTime } from "../../lib/job-server-output.js"
import { isFinalAttemptOfRunningJob, JobCancelledError } from "../../lib/job-cancellation.js"
import { discardFailedRunCopies } from "../../lib/discard-job-copies.js"
import { seedance25OutputFormat } from "../../providers/kie/video.js"
import { runSeedanceDraftFinalize } from "../../providers/kie/seedance-draft.js"
import { finalizeRoutedDraft } from "../../lib/alternate-route.js"
import { ALTERNATE_ROUTE_REF_PREFIX, routedProviderUsed } from "../../lib/alternate-route-request.js"
import { getPluginServices } from "../../lib/private-plugins/services-registry.js"
import { seedance25CostUsd, seedance25FlashCostUsd } from "../../providers/kie/seedance-cost.js"
import { kling4CostUsd } from "../../providers/kie/kling4-cost.js"
import { happywanSendCostUsd, wan3SendCostUsd } from "../../providers/kie/default-send-cost.js"
import { museVideo2CostUsd } from "../../providers/kie/muse-video-2.js"
import { measureSeedanceDraftRenderSec, draftRenderOutputData, positiveSeconds, seedanceDraftFinalizeQueuedBilledSec, seedanceDraftFinalizeQueuedResolution } from "../../lib/seedance-draft-finalize.js"
import { generateVideoAudioMergeRecipe, voiceTrackMuxRecipe, draftAudioMuxMergeArgs, draftAudioMuxOutputData, readDraftAudioMux, type DraftAudioMux } from "../../lib/seedance-draft-audio.js"
import { applyDraftAudioMux, draftAudioWarningOutputData } from "../../lib/seedance-draft-audio-apply.js"
import { addVoiceLineIfSilent, voicedVideoOf, voiceLineOutputData } from "../../lib/lip-sync-voice-line.js"
import {
  cleanupWorkDir,
  COMBINE_DELIVERY_CRF,
  createWorkDir,
  downloadFile,
  stripAudio,
} from "../../providers/video/ffmpeg-utils.js"
import { unitRateBaseCredits } from "../../lib/credit-base-cost.js"
import { TOPAZ_VIDEO_UNIT_CREDIT_ID } from "@nodaro/render-rules"
import type { DeclaredSeedanceTaskType, TopazVideoResolution, VideoRunReferenceInputs } from "@nodaro/shared/models"
import { requestSendsFramesWithReferences, videoRunReferenceInputsOf, NATIVE_ADAPTIVE_ASPECT, isHappyWanProvider, isKling4RunnerProvider, isWan3Provider, normalizeWan3Resolution, pricedOutputDurationSec, videoHdrResolution, supportsAutoVideoDuration, isNodaroVideoUpscaleTier, NODARO_VIDEO_UPSCALE_PROVIDER, nodaroVideoUpscaleQueuedModeOf, TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER, isMuseVideo2Provider } from "@nodaro/shared/models"
import { veoExtendTier } from "@nodaro/shared/models"
import { runHouseModelTask } from "../../lib/house-models.js"
import { houseModelTiming } from "../../lib/house-model-timeouts.js"
import { deliverHouseModelRun } from "../../lib/house-model-delivery.js"
import { applySmartLoopCutLocal, type LocalVideo } from "../../providers/video/apply-smart-loop-cut.js"
import { join } from "node:path"
import { readFile } from "node:fs/promises"
import { uploadBufferToR2, mediaObjectKey, getR2ObjectSize } from "../../lib/storage.js"
import { uploadJobScratchFile } from "../../lib/job-scratch.js"
import { PostProcessingError, runPostProcessing } from "../../lib/post-processing-error.js"
import { rewriteForContentPolicy } from "../../lib/content-policy-rewrite.js"
import { extractAudioTrack } from "../../providers/video/extract-audio-track.js"
import { tenBitJoinSource } from "../../providers/video/editing-source.js"
import { probeVideoSource } from "../../providers/video/ffmpeg-utils.js"
import { extendClipDownloadMaxMs } from "../../providers/video/ffmpeg-timeouts.js"
import { queuedPromptText } from "../../lib/queued-prompt-text.js"
import { directVoiceChanger } from "../../providers/elevenlabs/voice-changer.js"
import { directElevenLabsTTS, stripAudioTags } from "../../providers/elevenlabs/direct-tts.js"
import { directElevenLabsDialogue } from "../../providers/elevenlabs/direct-dialogue.js"
import { planVoicedDialogue, spokenLineDirective, voicedRequestAsRun, voicesTheVoicedVideoSends } from "../../lib/voiced-dialogue-lines.js"
import { appendToVideoPrompt } from "../../lib/video-prompt-ceiling.js"
import { voicedSpeechProvider } from "../../lib/voiced-dialogue-model.js"
import { assertVoicesAllowed } from "../../lib/voice-lock.js"

/**
 * VEO3 / VEO3.1 always produce a video with background audio per KIE's
 * docs (no native sound-off flag). When the user passes `sound: false`,
 * we honour intent by stream-copying the video and dropping the audio
 * track. Cheap (no re-encode). The result stays on LOCAL disk (decided
 * 2026-11-22): the store reads it directly, so no unwatermarked copy is ever
 * stored at a key anyone could derive. A local `source` is read in place and
 * its folder removed; the caller removes the returned one.
 */
async function stripAudioLocal(source: string | LocalVideo, jobId: string): Promise<LocalVideo> {
  // POST-PROVIDER: `source` is the delivered VEO result; download/strip
  // failures are post-delivery → PostProcessingError (refund skipped).
  return runPostProcessing(async () => {
    const workDir = await createWorkDir("veo3-strip-audio")
    try {
      const inputPath = typeof source === "string" ? join(workDir, "in.mp4") : source.path
      if (typeof source === "string") await downloadFile(source, inputPath)
      const outputPath = join(workDir, "out.mp4")
      await stripAudio(inputPath, outputPath)
      if (typeof source !== "string") await cleanupWorkDir(source.dir)
      return { path: outputPath, dir: workDir }
    } catch (err) {
      await cleanupWorkDir(workDir)
      throw err
    }
  })
}

import {
  buildProviderMeta,
  commitJobCredits,
  markJobCompleted,
  uploadVideoMaybeWatermark,
  watermarkLocalVideoAndUpload,
  generateAndUploadThumbnail,
  setJobProgress,
  startProgressRamp,
  withProgressRamp,
  type HandlerFn,
} from "../shared.js"
import { measureSeedance2Settle, type Seedance2Settle } from "../../lib/seedance2-ref-video-settle.js"
import { claimJobFinalize, finalizeJobWithMedia } from "../../lib/job-finalize.js"
import { holdingFinalizeClaim, isFinalizeClaimLost } from "../../lib/finalize-claim-hold.js"
import { handleAiAvatar } from "./heygen-avatar.js"
import { handleCinematicAvatar } from "./heygen-cinematic.js"
import { handleBeebleSwitchX } from "./beeble-switchx.js"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { uploadSwapWithSourceAudio } from "./face-swap-audio.js"
import { faceSwapFaceImage } from "../../lib/face-swap-face-image.js"
import { DeterministicJobError, isDeterministicJobError } from "../../lib/deterministic-job-error.js"
import { isContentCheckBlocked } from "../../lib/content-check-send.js"
import {
  providerKindForVideoModel,
  providerKindForLipSyncModel,
  providerKindForVideoToVideoModel,
} from "../../lib/reconcile/provider-kind.js"
import type { ProviderKind } from "../../lib/reconcile/types.js"
import { applyFrameFitAndDelivery } from "../../lib/video-frame-dispatch.js"
import { withRunningVideoProvider } from "../../services/workflow-engine/normalize-node-types.js"

/**
 * Lightricks LTX 2.3 dispatch.
 *
 * Submits a Replicate prediction (one model id per variant — the `task` field
 * in the input switches behavior between text/image/audio inputs) and waits
 * synchronously via `replicate.wait()` for terminal state. On success,
 * uploads the resulting video to R2 (with watermark when applicable),
 * generates a thumbnail, and finalises the job row.
 *
 * The payload-builder (`services/workflow-engine/payload-builder.ts`) emits
 * a flat snake_case shape that mirrors the LTX provider's input fields, so
 * we can forward each field directly without re-deriving the task.
 *
 * `jobType` distinguishes the i2v ("image-to-video") vs t2v ("text-to-video")
 * caller so finalize records the right job type — matches the surrounding
 * handler that invoked us.
 *
 * Returns true when the LTX path handled the job (caller must return early);
 * false when the provider is not LTX (caller continues with default routing).
 */
async function dispatchLtxIfRequested(
  job: { data: unknown; updateProgress: (p: number) => Promise<void> },
  ctx: { jobId: string; jobUserId: string | undefined; shouldWatermark: boolean },
  jobType: "image-to-video" | "text-to-video",
): Promise<boolean> {
  const d = job.data as Record<string, unknown>
  const provider = d.provider as string | undefined
  if (provider !== "ltx-2.3-pro" && provider !== "ltx-2.3-fast") return false
  const variant: "ltx-2.3-pro" | "ltx-2.3-fast" = provider

  const task = (d.task as "text_to_video" | "image_to_video" | "audio_to_video" | undefined) ?? "text_to_video"
  const reconcileOpts = {
    onTaskCreated: makeOnTaskCreated(ctx.jobId, providerKindForVideoModel(variant)),
  }
  const common = {
    variant,
    prompt: (d.prompt as string | undefined) ?? "",
    resolution: d.resolution as "1080p" | "2k" | "4k",
    duration: d.duration as number,
    aspectRatio: d.aspect_ratio as "16:9" | "9:16",
    fps: d.fps as 24 | 25 | 48 | 50,
    generateAudio: (d.generate_audio as boolean | undefined) ?? true,
    cameraMotion: (d.camera_motion as
      | "dolly_in" | "dolly_out" | "dolly_left" | "dolly_right"
      | "jib_up" | "jib_down" | "static" | "focus_shift" | "none") ?? "none",
    reconcileOpts,
  }

  // Best-effort progress nudge so the widget shows movement; we ramp toward
  // 90% during the long Replicate wait, then snap to 100% on upload.
  await setJobProgress(job, ctx.jobId, 5)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 85 })

  console.log(
    `[worker] ltx ${ctx.jobId} (variant: ${variant}, task: ${task})`,
  )

  let result
  try {
    if (task === "audio_to_video" && variant === "ltx-2.3-pro") {
      result = await runLtxAudioToVideo({ ...common, variant, audio: d.audio as string })
    } else if (task === "image_to_video") {
      // LTX bypasses the router, so the frame fit has to be applied here or a
      // start frame reaches Replicate at whatever size the user uploaded.
      // Delivery never switches on LTX (no reference-image support), so this is
      // the fit alone.
      const shaped = await applyFrameFitAndDelivery({
        model: variant,
        imageUrl: d.image as string,
        endFrameUrl: d.last_frame_image as string | undefined,
        prompt: common.prompt,
        options: { resolution: common.resolution, aspectRatio: common.aspectRatio, frameFit: d.frameFit as FrameFit | undefined },
      })
      result = await runLtxImageToVideo({
        ...common,
        image: shaped.imageUrl as string,
        lastFrameImage: shaped.endFrameUrl,
      })
    } else {
      result = await runLtxTextToVideo(common)
    }
  } finally {
    ramp.stop()
  }

  const storedVideo = await uploadVideoMaybeWatermark(
    result.videoUrl,
    ctx.jobId,
    ctx.jobUserId,
    ctx.shouldWatermark,
  )
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType,
    result: {
      url: result.videoUrl,
      cost: result.cost,
      providerUsed: variant,
      // LTX 2.3 is priced by its OUTPUT — the official per-(band × seconds)
      // tiers in STATIC_CREDIT_COSTS / model_pricing — and the reservation
      // already names that tier (`ltx-2.3-<v>:<band>:<s>s`, credit-identifiers
      // ltxPricedTier). It is NOT a GPU-time provider: `result.cost` is
      // predict_time × a per-second GPU rate, a small fraction of the tier, so
      // a metered commit charged 8 of a 264-credit hold (prod 2026-10-28).
      // Commit the reserved tier, as every fixed/composite-priced provider does.
      meteredCost: false,
    },
    video: storedVideo,
    extraOutputData: { thumbnailUrl: thumbUrl },
  })
  if (ok) {
    console.log(
      `[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${variant}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`,
    )
  }
  return true
}

/**
 * A render's result with the cost KIE billed for it, from the seconds its
 * charge was measured from (`measureSeedance2Settle`):
 *  - Seedance 2.5 and Seedance 2.5 Flash (each at its own rates): those
 *    seconds — or, for a run with no reference video and a fixed duration,
 *    that duration;
 *  - Kling 4.0 / Kling 4.0 Flash with a reference video: output + the longer
 *    of output and the reference clips, the seconds the charge bills (the
 *    runner cannot see the clips' lengths and reports only the 2 × output
 *    floor);
 *  - Wan 3.0 / Prime with a reference video: the requested output + the
 *    reference clips' seconds (`wan3SendCostUsd`), the seconds the charge bills.
 *  - HappyWan / Prime with a reference video or an automatic length: the
 *    output (requested, or delivered for an automatic length) + the clips'
 *    seconds at their own rate (`happywanSendCostUsd`).
 * A result that is the task's own bill (`costBasis: "provider_bill"`, its
 * record stated it) is kept as it is, for every model; a figure derived here is
 * marked `formula`.
 * Recorded only: finalize hands `result.cost` to the commit, where neither the
 * reserved tier nor the measured `meteredBaseCredits` reads it. Shared by the
 * i2v and t2v lanes.
 *
 * Unchanged: every other model; a result with no cost of its own (a relayed
 * run, billed to the far end's account); and a length that could not be
 * measured, which keeps the adapter's figure.
 */
function withMeasuredRenderCost<R extends { cost: number | null; routedVia?: string; costBasis?: ProviderCostBasis }>(
  result: R,
  run: {
    provider: string
    resolution: string | undefined
    draft: boolean | undefined
    referenceVideoUrls: readonly unknown[] | undefined
    /** The request's own duration (Auto = -1). */
    duration: unknown
    /** The run's dynamic range (`"hdr"` on an HDR run): its add-on is part of the cost. */
    dynamicRange: unknown
    settle: Seedance2Settle
  },
): R {
  // An alternate route's run (lib/alternate-route.ts) carries that route's own
  // figure: the default upstream's rates do not describe it.
  if (result.routedVia) return result
  if (typeof result.cost !== "number") return result
  // The task's own bill (its record stated it) is kept, whatever the model.
  if (result.costBasis === "provider_bill") return result
  const derived = (cost: number): R => ({ ...result, cost, costBasis: "formula" })
  const hasVideoRef = Array.isArray(run.referenceVideoUrls) && run.referenceVideoUrls.length > 0
  if (isKling4RunnerProvider(run.provider)) {
    const seconds = run.settle.seconds
    if (!hasVideoRef || !seconds) return result
    return derived(kling4CostUsd({ provider: run.provider, resolution: run.resolution, dynamicRange: run.dynamicRange, hasVideoRef, outputSec: seconds.outputSec, inputSec: seconds.inputSec }))
  }
  if (isWan3Provider(run.provider)) {
    // A run with reference video(s) is billed its requested output plus the clips' seconds.
    const seconds = run.settle.seconds
    if (!hasVideoRef || !seconds) return result
    const outputSec = pricedOutputDurationSec(run.provider, typeof run.duration === "number" || typeof run.duration === "string" ? run.duration : undefined)
    const cost = wan3SendCostUsd(run.provider, normalizeWan3Resolution(run.resolution), outputSec, seconds.inputSec)
    return cost === null ? result : derived(cost)
  }
  if (isHappyWanProvider(run.provider)) {
    // Billed its output (the requested length, or for an automatic length the
    // whole seconds it delivered, as the charge bills them — the settlement's
    // `outputSec`) plus the clips' seconds; a fixed-length run with no clip is
    // the runner's own figure.
    const seconds = run.settle.seconds
    const auto = isAutoVideoDuration(run.duration) && supportsAutoVideoDuration(run.provider)
    if ((!hasVideoRef && !auto) || !seconds) return result
    const outputSec = auto
      ? seconds.outputSec
      : pricedOutputDurationSec(run.provider, typeof run.duration === "number" || typeof run.duration === "string" ? run.duration : undefined)
    // The HDR rate only where the run renders HDR (`videoHdrResolution`: the
    // model has it, the run asks it, at a size it renders it at), as sent.
    const hdr = videoHdrResolution(run.provider, run.resolution, run.dynamicRange) !== undefined ? "hdr" : undefined
    const cost = happywanSendCostUsd(run.provider, normalizeWan3Resolution(run.resolution, run.provider), outputSec, seconds.inputSec, hdr)
    return cost === null ? result : derived(cost)
  }
  if (isMuseVideo2Provider(run.provider)) {
    // An automatic length is costed at its longest by the runner; its
    // delivered whole seconds (the settlement's) are what it bills.
    const seconds = run.settle.seconds
    if (!isAutoVideoDuration(run.duration) || !seconds) return result
    return derived(museVideo2CostUsd(seconds.outputSec))
  }
  if (run.provider !== "seedance-2-5" && run.provider !== "seedance-2-5-flash") return result
  const fixedSec = hasVideoRef ? undefined : positiveSeconds(run.duration)
  const outputSec = run.settle.seconds?.outputSec ?? fixedSec
  if (outputSec === undefined) return result
  const inputSec = run.settle.seconds?.inputSec ?? 0
  // Each model at its own KIE rates: Flash never reads 2.5's (and has no draft).
  if (run.provider === "seedance-2-5-flash") {
    return derived(seedance25FlashCostUsd({ resolution: run.resolution, hasVideoRef, outputSec, inputSec }))
  }
  return derived(seedance25CostUsd({ resolution: run.resolution, draft: run.draft === true, hasVideoRef, outputSec, inputSec }))
}

/**
 * The result finalize records: a run an alternate route made names the
 * supplier its plugin names for the route id it ran on (`routedProviderUsed`),
 * like `kie` or `fal` on any other run; every other result is passed as it is.
 */
function withRouteProvider<R extends { routedVia?: string; providerUsed: string }>(result: R): R {
  return result.routedVia ? { ...result, providerUsed: routedProviderUsed(getPluginServices().alternateRoutes, result.routedVia) } : result
}

/**
 * THE provider cost a lane records for a result: a routed run's (it carries
 * `routedVia`) is the route's own billed figure, untouched — settlement
 * charges from it and factors rise from it; any other result's is `derive()`,
 * the default supplier's rates. Every lane that rewrites a result's cost goes
 * through here (`__tests__/routed-provider-cost.test.ts`).
 */
function laneProviderCost(result: { cost?: number | null; routedVia?: string }, derive: () => number | null): number | null {
  return result.routedVia ? (result.cost ?? null) : derive()
}

/**
 * The provider cost of a Seedance Lip Sync run (an 8-second clip, no reference
 * video, at the resolution sent): Seedance 2.5 and 2.5 Flash at their own KIE
 * rates. Any other model, a run whose adapter reported no cost (relayed), or a
 * resolution not known keeps the adapter's figure.
 */
function seedanceLipSyncProviderCost(cost: number | null, provider: string, resolution: string | undefined): number | null {
  if (typeof cost !== "number" || resolution === undefined) return cost
  if (provider === "seedance-2-5-flash") {
    return seedance25FlashCostUsd({ resolution, hasVideoRef: false, outputSec: SEEDANCE_LIP_SYNC_SECONDS, inputSec: 0 })
  }
  if (provider === "seedance-2-5") {
    return seedance25CostUsd({ resolution, draft: false, hasVideoRef: false, outputSec: SEEDANCE_LIP_SYNC_SECONDS, inputSec: 0 })
  }
  return cost
}

/** VEO direct-4K generates the base at 1080p, then chains get-4k-video (see
 *  {@link chainVeoBaseTo4k}). KIE's generate endpoint has no "4k" resolution. */
const VEO_4K_BASE_RESOLUTION = "1080p"

/**
 * Chain a completed VEO base generation into KIE's get-4k-video (`runVeo4kTask`)
 * and return the 4K URL. Shared by the i2v + t2v handlers when the user picks 4K:
 * the base runs at {@link VEO_4K_BASE_RESOLUTION}, then upscales here within the
 * same job (reserved at the `<model>:4k` composite price).
 *
 * Crash-window note: on a worker crash BETWEEN the base generation and this call,
 * reconcile finalizes the 1080p base (graceful degradation), not the 4K —
 * acceptable for the rare window; the alternative is full 4K-aware reconcile.
 */
async function chainVeoBaseTo4k(
  result: { url: string; kieTaskId?: string },
  job: { updateProgress: (p: number) => Promise<void> },
  jobId: string,
  /** False on the voiced lane, which registers no provider call for reconcile: it would complete the job without its voice. */
  registerTask = true,
): Promise<string> {
  if (!result.kieTaskId) {
    throw new Error("VEO 4K requested but the base generation returned no KIE task id")
  }
  console.log(`[worker] VEO 4K — upscaling base task ${result.kieTaskId} for job ${jobId}`)
  await setJobProgress(job, jobId, 50)
  const { resultJson } = await runVeo4kTask(result.kieTaskId, 0, registerTask ? {
    onTaskCreated: makeOnTaskCreated(jobId, "kie-veo"),
  } : undefined)
  const url = resultJson.resultUrls?.[0]
  if (!url) throw new Error("VEO 4K succeeded but no URL found")
  return url
}

/**
 * Whether a VEO clip is asked for without sound, under either name a request
 * carries it. The model takes no sound setting and always makes the sound, so
 * the delivered clip has it taken off.
 */
const isVeoAskedSilent = (provider: string | undefined, asked: VideoAudioRequest): boolean =>
  isVeoProvider(provider) && videoAudioIntent(provider, asked) === false

/**
 * Cuts a delivered take at its closest loop point, as both image-to-video lanes
 * do. Non-fatal: a cut that fails keeps the take as it came, and its add-on
 * comes off the commit. Exactly one of the two add-on amounts is ever non-zero,
 * and neither is settled here (review finding F7, see `handleImageToVideo`).
 */
async function cutTakeToLoop(
  takeUrl: string,
  loopTrim: { enabled: boolean; framesToTest?: number; quality?: "lossless" | "precise" },
  run: { jobId: string; provider: string; duration: number | undefined; outputSilent: boolean; referenceRun: VideoRunReferenceInputs },
): Promise<{ trimmed?: LocalVideo; addonToCharge: number; addonToRefund: number }> {
  // Same sizing as the route's reservation — Auto is priced at the model's ceiling, and a reference run on a model that renders it at one length on that length.
  const addonCredits = loopTrimAddonCreditsFor(loopTrim, run.provider, run.duration, run.referenceRun)
  const lookbackFrames = loopTrim.framesToTest ?? 16
  const quality = loopTrim.quality ?? "precise"
  try {
    console.log(`[worker] Job ${run.jobId} smart-loop-cut (quality=${quality}, framesToTest=${lookbackFrames})`)
    const trimmed = await applySmartLoopCutLocal(takeUrl, { lookbackFrames, quality, outputSilent: run.outputSilent ? true : undefined })
    return { trimmed, addonToCharge: addonCredits, addonToRefund: 0 }
  } catch (err) {
    console.warn(`[worker] smart-loop-cut failed for job ${run.jobId}; keeping un-trimmed output:`, err)
    return { addonToCharge: 0, addonToRefund: addonCredits }
  }
}

/**
 * An audio-to-video job's laid-on render, stored once (the job's media), or
 * undefined: not such a job, or the render has its sound (store it as usual).
 * POST-PROVIDER: the render is paid for; an R2 failure skips the refund.
 */
async function layDrivingAudioForJob(
  renderUrl: string,
  data: { audioToVideo?: boolean; referenceAudioUrls?: string[] },
  ctx: Parameters<HandlerFn>[1],
  /** The render already on local disk (a loop cut, a sound strip). */
  renderPath?: string,
): Promise<StoredVideo | undefined> {
  const audioUrl = drivingAudioUrlOf(data)
  if (!audioUrl) return undefined
  const laid = await runPostProcessing(() => layDrivingAudioIfSilent({
    videoUrl: renderUrl, ...(renderPath ? { videoPath: renderPath } : {}), audioUrl, jobId: ctx.jobId, userId: ctx.jobUserId, watermark: ctx.shouldWatermark,
  })).catch((err: unknown) => {
    // A cancel stays a cancel, as from the store itself.
    const cause = (err as { cause?: unknown } | null)?.cause
    throw cause instanceof JobCancelledError ? cause : err
  })
  return laid.kind === "stored" ? laid.stored : undefined
}

/**
 * A run's shots in the provider's format. Shots that are not a list are none:
 * a Kling 3.0 multi-shot run of them is refused before it is queued
 * (`kling3Clip`), so here they are only left over on a node that reads no shots.
 */
function multiPromptOf(shots: Array<{ prompt: string; duration: number }> | undefined) {
  return Array.isArray(shots) ? shots.map((s) => ({ prompt: s.prompt, duration: s.duration })) : undefined
}

const handleImageToVideo: HandlerFn = async function handleImageToVideo(job, ctx) {
  // A retired model in a queued job (any producer: a pipeline shot, an older
  // job) runs as the model it became — the one its credit id was priced on.
  const { imageUrl, endFrameUrl, audioUrl, prompt, provider, generateAudio, duration, mode, sound, negativePrompt, motionPrompt, cfgScale, aspectRatio, multiShot, shots, elements, resolution, grokMode, videoSize, seed, cameraFixed, referenceImageUrls, referenceVideoUrls, referenceAudioUrls, characterReferences, keepOriginalSound, dynamicRange, webSearch, nsfwChecker, generationType, loopTrim, frameFit, frameDelivery, enableTranslation, videoTrimStart, videoTrimEnd, refVideoDurationsSec, draft, outputFormat, referenceTaskType, fps, audioToVideo } = withRunningVideoProvider({ data: job.data }).data as {
    jobId: string
    /** The frame rate, carried only for a model with a frame-rate setting
     *  (LTX 2.5, resolved by `resolveVideoRequestNorm`); absent otherwise. */
    fps?: number
    audioToVideo?: boolean
    /** Seedance 2.5 container, set by the route only for a child job
     *  (`seedance25OutputFormatFor`); absent = mp4. */
    outputFormat?: "mov"
    /** Seedance Draft: render a 480p draft the 1080p finalize can re-render. */
    draft?: boolean
    /** Seedance 2.5: the reference task type the route resolved before pricing
     *  (`resolveVideoRequestNorm`); absent = none declared. Passed to the
     *  provider as given — the KIE adapter decides whether the body takes it. */
    referenceTaskType?: DeclaredSeedanceTaskType
    imageUrl?: string
    endFrameUrl?: string
    audioUrl?: string
    prompt?: string
    provider?: string
    generateAudio?: boolean
    duration?: number
    mode?: string
    sound?: boolean
    negativePrompt?: string
    motionPrompt?: string
    cfgScale?: number
    aspectRatio?: string
    multiShot?: boolean
    shots?: Array<{ prompt: string; duration: number }>
    elements?: Array<{ name: string; description: string; type: "image" | "video"; urls: string[] }>
    resolution?: string
    grokMode?: string
    videoSize?: string
    seed?: number
    cameraFixed?: boolean
    referenceImageUrls?: string[]
    referenceVideoUrls?: string[]
    referenceAudioUrls?: string[]
    /** Identity inputs (Gemini Omni `character_ids` after the provider mints them). */
    characterReferences?: VideoCharacterReference[]
    /** Kling 4.0: keep the reference videos' own sound. */
    keepOriginalSound?: boolean
    dynamicRange?: string
    /** Start/end frame handling; absent = platform defaults. */
    frameFit?: FrameFit
    frameDelivery?: FrameDelivery
    /** The reservation's ffprobe of `referenceVideoUrls` (a failed probe is
     *  NaN, or null once through JSON) — the settlement reads it instead of
     *  probing again. */
    refVideoDurationsSec?: Array<number | null>
    webSearch?: boolean
    nsfwChecker?: boolean
    generationType?: string
    loopTrim?: {
      enabled: boolean
      framesToTest?: number
      quality?: "lossless" | "precise"
    }
    enableTranslation?: boolean
    videoTrimStart?: number
    videoTrimEnd?: number
  }

  // LTX 2.3 short-circuits the i2v router — it has its own Replicate
  // prediction shape (single model id, `task` discriminator in input) and
  // finalises synchronously via `replicate.wait()` inside the dispatcher,
  // not through the KIE poll loop.
  if (await dispatchLtxIfRequested(job, ctx, "image-to-video")) return

  console.log(`[worker] image-to-video ${ctx.jobId} (provider: ${provider ?? IMAGE_TO_VIDEO_DEFAULT_PROVIDER})${endFrameUrl ? " [with end frame]" : ""}${audioUrl ? " [with audio]" : ""}`)

  // Map frontend shots/elements to provider format for Kling 3.0
  const multiPrompt = multiPromptOf(shots)
  const klingElements = elements?.map((el) => ({
    name: el.name,
    description: el.description,
    ...(el.type === "image" ? { element_input_urls: el.urls } : { element_input_video_urls: el.urls }),
  }))

  // Create progress callback that updates the job record in the database.
  // Routed through setJobProgress so the monotonic guard suppresses the
  // brief backwards jitter when KIE briefly reports a value below where
  // the ramp has already pushed the bar.
  const onProgress: ProgressCallback = async (progress: number) => {
    console.log(`[worker] Job ${ctx.jobId} progress: ${progress}%`)
    await setJobProgress(job, ctx.jobId, progress)
  }

  // Fallback ramp for providers that DON'T expose live progress through
  // KIE's progress field (Seedance, some Wan / Hailuo variants). The
  // ramp climbs linearly to `cap`, then asymptotically toward ~95 — so
  // the bar keeps moving for the full provider duration instead of
  // freezing at `cap` and snapping at the end.
  await setJobProgress(job, ctx.jobId, 5)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 35 })

  const resolvedI2vProvider = provider ?? IMAGE_TO_VIDEO_DEFAULT_PROVIDER
  const onTaskCreated = makeOnTaskCreated(
    ctx.jobId,
    // A Kling 4.0 run at 4K or in HDR, and a long MAGI-2 run, is its own, slower kind (kie-long-video).
    providerKindForVideoModel(resolvedI2vProvider, { resolution, dynamicRange, duration }),
  )
  // VEO direct-4K: KIE's generate endpoint has no "4k" — 4K is produced by
  // chaining get-4k-video off the base task (see chainVeoBaseTo4k below).
  const wantsVeo4k = resolution === "4k" && isVeoProvider(provider)
  const baseResolution = wantsVeo4k ? VEO_4K_BASE_RESOLUTION : resolution
  // `outputFormat` only when the route honoured mov (Seedance 2.5, a child
  // job): the mp4 options stay key-for-key what they were. This lane never
  // rewords a refused prompt (that retry is the text-to-video worker's).
  const wantsMov = outputFormat === "mov" && resolvedI2vProvider === "seedance-2-5"
  let result
  try {
    result = await imageToVideo(imageUrl, resolvedI2vProvider, prompt, duration, endFrameUrl, { onProgress, mode, sound, negativePrompt, motionPrompt, cfgScale, aspectRatio, multiShots: multiShot, multiPrompt, klingElements, resolution: baseResolution, ...(fps !== undefined ? { fps } : {}), ...(audioToVideo === true ? { audioToVideo: true } : {}), grokMode, seed, cameraFixed, generateAudio, referenceImageUrls, referenceVideoUrls, ...(refVideoDurationsSec ? { referenceVideoDurationsSec: refVideoDurationsSec } : {}), referenceAudioUrls, characterReferences, keepOriginalSound, dynamicRange, webSearch, nsfwChecker, generationType, frameFit, frameDelivery, enableTranslation, videoTrimStart, videoTrimEnd, draft, ...(referenceTaskType ? { referenceTaskType } : {}), ...(wantsMov ? { outputFormat: "mov" as const } : {}) }, { onTaskCreated, routeJob: { jobId: ctx.jobId, jobType: "image-to-video" } })
  } finally {
    ramp.stop()
  }

  // Don't write a backward milestone here — KIE (or the ramp) may have
  // already reported 80–90%+, and writing 40% would visibly regress the bar.
  // The upload milestone below (90%) advances past whatever was reported.

  let providerOutputUrl = result.url

  // Seedance reference-video runs were reserved at a WORST CASE (an edit
  // renders the source clip's length, a style run the requested duration —
  // and only the provider knows which). Measure what was actually delivered,
  // from the RAW provider output before any post-process, and let finalize
  // settle to it. `undefined` = not such a run, or unmeasurable → the
  // reservation is committed as before. The same measurement prices the
  // render's recorded provider cost (Seedance 2.5).
  const settle = await measureSeedance2Settle({
    provider: resolvedI2vProvider,
    resolution,
    outputUrl: result.url,
    referenceVideoUrls,
    refVideoDurationsSec,
    characterReferences,
    duration,
    // The type the route declared (the hold it sized): absent = none.
    referenceTaskType,
    dynamicRange,
    jobId: ctx.jobId,
  })
  const meteredBaseCredits = settle.baseCredits
  const recorded = withMeasuredRenderCost(result, { provider: resolvedI2vProvider, resolution, draft, referenceVideoUrls, duration, dynamicRange, settle })
  // A Seedance DRAFT records its RAW take length — before the loop-cut / audio
  // merge below — because the 1080p finalize re-renders (and bills) that take.
  const draftRenderSec = await measureSeedanceDraftRenderSec({ draft, provider: resolvedI2vProvider, outputUrl: result.url })

  // VEO direct-4K: chain the base task into get-4k-video, swapping in the 4K result.
  if (wantsVeo4k) providerOutputUrl = await chainVeoBaseTo4k(result, job, ctx.jobId)

  // Generic smart-loop-cut post-process. Runs for any provider when
  // loopTrim.enabled. Failures are non-fatal: keep the un-trimmed output
  // and take only the addon credits off the commit (the i2v base credits
  // stay charged).
  //
  // On SUCCESS the addon must be CHARGED (we spent the compute). The success
  // commit goes through finalizeJobWithMedia -> commitJobCredits with the
  // provider USD cost, which reconciles actual ≈ base and would otherwise
  // refund the addon — so we forward it as extraNonProviderCredits below.
  //
  // On FAILURE the addon is NOT settled here (review finding F7). Committing
  // the hold without it before finalize flips `usage_logs.status` out of
  // `reserved`, and EVERY result-gate rejection — a block, a reviewer reject,
  // the hold-TTL expiry, the owner's cancel — refunds through
  // `refundReservedCreditsForJob`, which only iterates `reserved` logs. The
  // early commit turned all four into silent no-ops (while the expiry message
  // still told the user their credits had been refunded), so the user paid the
  // FULL base video price for an output that was never delivered. It is
  // forwarded as `loopTrimAddonRefundCredits` instead: finalize applies it
  // only after the completion CAS wins, and parks it in
  // `held_completion_fields` so approve CAN replay the same settlement (the
  // replay itself lives in `lib/job-policy-review.ts`).
  let loopTrimAddonToCharge = 0
  let loopTrimAddonToRefund = 0
  // A post-processed take kept on local disk (the loop cut, the sound strip):
  // the store reads it directly, and its folder goes once the job is done with
  // it, on every way out (decided 2026-11-22: no intermediate is ever stored).
  let localOutput: LocalVideo | undefined
  const audioMerge = audioUrl ? generateVideoAudioMergeRecipe(audioUrl, generateAudio) : undefined
  let finalVideo: StoredVideo
  try {
  if (loopTrim?.enabled) {
    const cut = await cutTakeToLoop(providerOutputUrl, loopTrim, { jobId: ctx.jobId, provider: resolvedI2vProvider, duration, outputSilent: sound === false, referenceRun: videoRunReferenceInputsOf({ referenceImageUrls, generationType, imageUrl, endFrameUrl, frameDelivery }, "image-to-video") })
    localOutput = cut.trimmed
    loopTrimAddonToCharge = cut.addonToCharge
    loopTrimAddonToRefund = cut.addonToRefund
  }

  // Skipped with an audio of its own to lay on: the merge below decides what
  // becomes of the clip's sound.
  if (!audioUrl && isVeoAskedSilent(provider, { sound, generateAudio })) {
    console.log(`[worker] VEO without sound — stripping audio from output for job ${ctx.jobId}`)
    localOutput = await stripAudioLocal(localOutput ?? providerOutputUrl, ctx.jobId)
  }


  // Store the generated video. With an audio merge to follow, the provider's
  // file is merged straight from where it was delivered and only the merge is
  // stored (watermarked when the run is): nothing unmerged is stored beside it
  // (decided 2026-11-22 — the earlier raw copy at the job's bare key was never
  // named by the job's output, so no expiry found it, and on a watermarked run
  // it was the unwatermarked picture at a key anyone could derive).
  //
  // A MOV the provider actually returned (decided by the result, never the
  // request alone — the text-to-video lane's rule) is kept as it is, `.mov`:
  // its parent re-encodes it, and the browser-safe transcode would undo the
  // very container it asked for. A watermarked run, or one with an audio merge
  // to follow, takes the browser-safe path as before.
  // Audio-to-video: a render that came back silent gets its driving clip laid
  // on and is stored once, through the funnel, watermarked when the job is
  // (lib/driving-audio-lay.ts) — that stored video is the job's media.
  const drivingAudioLaid = await layDrivingAudioForJob(providerOutputUrl, { audioToVideo, referenceAudioUrls }, ctx, localOutput?.path)
  if (audioMerge?.kind === "audio-track") {
    // ONE recipe, so a Seedance draft's 1080p finalize can re-apply exactly this mux.
    console.log(`[worker] Merging audio into video for job ${ctx.jobId}`)
    const mergedPath = await mergeVideoAudio({
      ...draftAudioMuxMergeArgs(drivingAudioLaid?.videoUrl ?? providerOutputUrl, audioMerge),
      ...(localOutput && !drivingAudioLaid ? { videoPath: localOutput.path } : {}),
      // The provider's picture is copied as it is (10-bit, HDR, HEVC: Kling
      // 4.0), so the merged file keeps it as the stored original beside its
      // preview (decided 2026-11-22: the steps that finish a generation keep 10-bit).
      keepPicture: true,
    })
    await setJobProgress(job, ctx.jobId, 95)
    try {
      finalVideo = await watermarkLocalVideoAndUpload(mergedPath, `${ctx.jobId}-merged`, ctx.jobUserId, ctx.shouldWatermark)
    } finally {
      await cleanupWorkDir(dirname(mergedPath))
    }
  } else {
    finalVideo = drivingAudioLaid
      ? drivingAudioLaid
      : localOutput
      ? await watermarkLocalVideoAndUpload(localOutput.path, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
      : wantsMov && isMovUrl(providerOutputUrl) && !ctx.shouldWatermark
        ? await storeVideoAsIs({ url: providerOutputUrl }, { jobId: ctx.jobId, userId: ctx.jobUserId, ext: "mov" })
        : await uploadVideoMaybeWatermark(providerOutputUrl, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
    await setJobProgress(job, ctx.jobId, 90)
  }
  } finally {
    if (localOutput) await cleanupWorkDir(localOutput.dir)
  }
  const postProcessed = localOutput !== undefined
  const finalVideoUrl = finalVideo.videoUrl

  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(finalVideoUrl, ctx.jobId, ctx.jobUserId)

  // The settlement measured the provider's take. The stored video has its length
  // when nothing after it changed the length: the watermark re-encode and the
  // upload keep it, a loop cut or an audio merge may not. Otherwise finalize
  // measures the stored file itself, if the run records a length.
  const deliveredVideoSec = providerOutputUrl === result.url && !postProcessed && !audioMerge ? settle.deliveredSec : undefined

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "image-to-video",
    result: withRouteProvider(recorded),
    video: finalVideo,
    // Charge the loop-trim addon on top of provider cost when smart-loop-cut
    // succeeded; take it OFF the commit when it failed. Exactly one of these
    // is ever non-zero.
    extraNonProviderCredits: loopTrimAddonToCharge,
    loopTrimAddonRefundCredits: loopTrimAddonToRefund,
    meteredBaseCredits,
    ...(deliveredVideoSec !== undefined && { deliveredVideoSec }),
    extraOutputData: {
      thumbnailUrl: thumbUrl,
      ...buildProviderMeta(result),
      ...draftRenderOutputData(draftRenderSec),
      // A draft records the mux its finalize must re-apply (null = none).
      ...draftAudioMuxOutputData(draft, resolvedI2vProvider, audioMerge),
    },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${finalVideoUrl} (provider: ${result.providerUsed}, cost: $${recorded.cost?.toFixed(6) ?? "N/A"})`)
}

const handleVideoToVideo: HandlerFn = async function handleVideoToVideo(job, ctx) {
  const {
    videoUrl, prompt, provider, duration, resolution, audio, multiShots,
    aspectRatio, seed, referenceImageUrl,
    negativePrompt, videoEditDuration, audioSetting, promptExtend, videoToVideoBilledSeconds,
  } = job.data as {
    jobId: string
    videoUrl: string
    prompt?: string
    provider?: string
    duration?: string
    resolution?: string
    audio?: boolean
    multiShots?: boolean
    aspectRatio?: string
    seed?: number
    referenceImageUrl?: string
    negativePrompt?: string
    videoEditDuration?: string
    audioSetting?: "auto" | "origin"
    promptExtend?: boolean
    videoToVideoBilledSeconds?: number
  }
  // A queued job with no provider is a Wan 2.6 job (default-models.ts).
  const resolvedV2vProvider = provider ?? QUEUED_VIDEO_TO_VIDEO_PROVIDER
  console.log(`[worker] video-to-video ${ctx.jobId} (provider: ${resolvedV2vProvider})`)

  const v2vOnTaskCreated = makeOnTaskCreated(
    ctx.jobId,
    providerKindForVideoToVideoModel(resolvedV2vProvider),
  )
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => videoToVideo(videoUrl, resolvedV2vProvider, prompt, {
      duration,
      resolution,
      audio,
      multiShots,
      aspectRatio,
      seed,
      referenceImageUrl,
      negativePrompt,
      videoEditDuration,
      audioSetting,
      promptExtend,
      videoToVideoBilledSeconds,
    }, { onTaskCreated: v2vOnTaskCreated }),
  )
  await setJobProgress(job, ctx.jobId, 50)

  const storedVideo = await uploadVideoMaybeWatermark(result.url, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "video-to-video",
    result,
    video: storedVideo,
    extraOutputData: { thumbnailUrl: thumbUrl, ...buildProviderMeta(result) },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${result.providerUsed}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`)
}

const handleTextToVideo: HandlerFn = async function handleTextToVideo(job, ctx) {
  // A retired model in a queued job runs as the model it became.
  const { prompt, provider, duration, mode, sound, negativePrompt, cfgScale, aspectRatio, multiShot, shots, elements, removeWatermark, seed, characterIdList, resolution, generateAudio, referenceImageUrls, referenceVideoUrls, referenceAudioUrls, characterReferences, keepOriginalSound, dynamicRange, webSearch, nsfwChecker, enableTranslation, contentPolicyRewrite: allowContentPolicyRewrite, refVideoDurationsSec, draft, outputFormat, referenceTaskType, fps, audioToVideo } = withRunningVideoProvider({ data: job.data }).data as {
    /** The frame rate, carried only for a model with a frame-rate setting (LTX 2.5); absent otherwise. */
    fps?: number
    audioToVideo?: boolean
    jobId: string
    /** Seedance 2.5 container, set by the route only for a child job
     *  (`seedance25OutputFormatFor`); absent = mp4. */
    outputFormat?: "mov"
    /** Seedance Draft — see the image-to-video payload above. */
    draft?: boolean
    /** See the image-to-video payload above. */
    referenceTaskType?: DeclaredSeedanceTaskType
    prompt: string
    provider?: string
    duration?: number
    mode?: string
    sound?: boolean
    negativePrompt?: string
    cfgScale?: number
    aspectRatio?: string
    multiShot?: boolean
    shots?: Array<{ prompt: string; duration: number }>
    elements?: Array<{ name: string; description: string; type: "image" | "video"; urls: string[] }>
    removeWatermark?: boolean
    seed?: number
    characterIdList?: string[]
    resolution?: string
    generateAudio?: boolean
    referenceImageUrls?: string[]
    referenceVideoUrls?: string[]
    referenceAudioUrls?: string[]
    /** See the image-to-video payload above. */
    characterReferences?: VideoCharacterReference[]
    /** See the image-to-video payload above. */
    keepOriginalSound?: boolean
    dynamicRange?: string
    /** See the image-to-video payload above. */
    refVideoDurationsSec?: Array<number | null>
    webSearch?: boolean
    nsfwChecker?: boolean
    enableTranslation?: boolean
    /** `false` = a copyright refusal fails the job instead of being retried
     *  once with a reworded prompt. Absent / true = the retry below. */
    contentPolicyRewrite?: boolean
  }

  // LTX 2.3 short-circuits the t2v router — same prediction-shape rationale
  // as the i2v handler above. Covers both `text_to_video` and (Pro-only)
  // `audio_to_video` tasks; payload-builder emits jobName "text-to-video"
  // for both.
  if (await dispatchLtxIfRequested(job, ctx, "text-to-video")) return

  console.log(`[worker] text-to-video ${ctx.jobId} (provider: ${provider ?? TEXT_TO_VIDEO_DEFAULT_PROVIDER})${removeWatermark ? " [remove watermark]" : ""}`)

  // Map frontend shots/elements to provider format for Kling 3.0
  const multiPrompt = multiPromptOf(shots)
  const klingElements = elements?.map((el) => ({
    name: el.name,
    description: el.description,
    ...(el.type === "image" ? { element_input_urls: el.urls } : { element_input_video_urls: el.urls }),
  }))

  // Same fallback ramp as i2v — covers t2v providers that don't expose
  // KIE progress (Seedance, some Wan / Hailuo) so the widget shows
  // movement instead of pinning at 0%.
  await setJobProgress(job, ctx.jobId, 5)
  const t2vRamp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 40 })
  const resolvedT2vProvider = provider ?? TEXT_TO_VIDEO_DEFAULT_PROVIDER
  const t2vOnTaskCreated = makeOnTaskCreated(
    ctx.jobId,
    providerKindForVideoModel(resolvedT2vProvider, { resolution, dynamicRange, duration }),
  )
  // VEO direct-4K: run the base at VEO_4K_BASE_RESOLUTION, then chain get-4k-video below.
  const wantsVeo4k = resolution === "4k" && isVeoProvider(provider)
  const baseResolution = wantsVeo4k ? VEO_4K_BASE_RESOLUTION : resolution
  // Extracted to a const so the content-policy retry below resubmits with
  // byte-identical options — only the prompt text differs between the two
  // textToVideo calls.
  // `outputFormat` only when the route honoured mov (Seedance 2.5, a child
  // job): the mp4 options stay key-for-key what they were.
  const wantsMov = outputFormat === "mov" && resolvedT2vProvider === "seedance-2-5"
  const t2vOpts = { mode, sound, negativePrompt, cfgScale, multiShots: multiShot, multiPrompt, klingElements, seed, resolution: baseResolution, ...(fps !== undefined ? { fps } : {}), ...(audioToVideo === true ? { audioToVideo: true } : {}), generateAudio, referenceImageUrls, referenceVideoUrls, ...(refVideoDurationsSec ? { referenceVideoDurationsSec: refVideoDurationsSec } : {}), referenceAudioUrls, characterReferences, keepOriginalSound, dynamicRange, webSearch, nsfwChecker, enableTranslation, draft, ...(referenceTaskType ? { referenceTaskType } : {}), contentPolicyRewrite: allowContentPolicyRewrite, ...(wantsMov ? { outputFormat: "mov" as const } : {}) }
  let result
  // Content-policy rewrite-once (Task A2, 2026-08-03): a `contentPolicy`-
  // classified KieError (see classifyContentPolicy in providers/kie/client.ts)
  // means the identical prompt will fail again deterministically on a bare
  // retry, so this rewrites ONCE via an LLM (rewriteForContentPolicy) and
  // resubmits with the rewritten text. Any other error, a null rewrite, or a
  // second flagged failure all propagate untouched — fail-fast refund
  // semantics via isUpstreamFailure are unaffected. Sibling of the private
  // plugin repo's GVP rewrite-once (Task P5) — see content-policy-rewrite.ts's
  // header for the hand-sync contract.
  let contentPolicyRewrite: { original: string; rewritten: string } | undefined
  // `routeJob`: this job may take a plugin's alternate route (lib/alternate-route.ts).
  const t2vReconcile = { onTaskCreated: t2vOnTaskCreated, routeJob: { jobId: ctx.jobId, jobType: "text-to-video" as const } }
  try {
    try {
      result = await textToVideo(prompt, resolvedT2vProvider, duration, aspectRatio, t2vOpts, t2vReconcile)
    } catch (err) {
      // W4/M-19b: allow-list the ONE class the rewriter can actually help.
      // The rewrite prompt (lib/content-policy-rewrite.ts) is copyright-aware
      // only, so every other class is a no-op that burns an LLM call and a
      // paid retry. This was a deny-list naming a single excluded class, which
      // let SAFETY blocks through — and the moderation-vocabulary widening in
      // providers/kie/client.ts (log pull §11.3) makes safety blocks far more
      // common. A new class added later is excluded by default, which is the
      // safe direction for a paid retry.
      if (!(err instanceof KieError) || err.contentPolicyClass !== "copyright") throw err
      // The caller opted out: the refusal stands, unreworded.
      if (allowContentPolicyRewrite === false) throw err
      const rewritten = await rewriteForContentPolicy(prompt)
      if (!rewritten) throw err
      // A second send of this job: on a routed job it runs on the same route, freshly quoted.
      result = await textToVideo(rewritten, resolvedT2vProvider, duration, aspectRatio, t2vOpts, { ...t2vReconcile, routeJob: { ...t2vReconcile.routeJob, send: 2 } })
      contentPolicyRewrite = { original: prompt, rewritten }
    }
  } finally {
    t2vRamp.stop()
  }

  // Don't write a backward milestone — the ramp may already be at 80–90%+
  // for long generations. The 100% write after upload will advance past it.

  // VEO3 / VEO3.1: KIE has no native audio toggle, so honour `sound: false`
  // by stripping the audio track post-generation (cheap stream copy).
  let providerOutputUrl = result.url

  // Seedance reference-video runs: settle to the delivered clip (see the
  // image-to-video handler above for why the reservation is a worst case),
  // and record the render's provider cost from the same measurement.
  const settle = await measureSeedance2Settle({
    provider: resolvedT2vProvider,
    resolution,
    outputUrl: result.url,
    referenceVideoUrls,
    refVideoDurationsSec,
    characterReferences,
    duration,
    referenceTaskType,
    dynamicRange,
    jobId: ctx.jobId,
  })
  const meteredBaseCredits = settle.baseCredits
  const recorded = withMeasuredRenderCost(result, { provider: resolvedT2vProvider, resolution, draft, referenceVideoUrls, duration, dynamicRange, settle })
  // Seedance DRAFT: record the raw take length the 1080p finalize bills.
  const draftRenderSec = await measureSeedanceDraftRenderSec({ draft, provider: resolvedT2vProvider, outputUrl: result.url })

  // VEO direct-4K: chain into 4K BEFORE the sound-strip below, so stripping
  // operates on the 4K output (reserved at the `<model>:4k` composite).
  if (wantsVeo4k) providerOutputUrl = await chainVeoBaseTo4k(result, job, ctx.jobId)

  let stripped: LocalVideo | undefined
  if (isVeoAskedSilent(provider, { sound, generateAudio })) {
    console.log(`[worker] VEO without sound — stripping audio from t2v output for job ${ctx.jobId}`)
    // Kept on local disk and stored from there (decided 2026-11-22).
    stripped = await stripAudioLocal(providerOutputUrl, ctx.jobId)
  }

  // A MOV the provider actually returned (decided by the result, never the
  // request alone: a relayed run's far end may answer mp4) is kept as it is,
  // `.mov` / `video/quicktime` — its parent re-encodes it, and the browser-
  // safe transcode would undo the very container it asked for. A watermarked
  // run re-encodes in the watermark step, which writes an honest mp4.
  // Audio-to-video: a silent render's laid-on file, stored once through the funnel (lib/driving-audio-lay.ts), is the job's media.
  let storedVideo: StoredVideo
  try {
    const drivingAudioLaid = await layDrivingAudioForJob(providerOutputUrl, { audioToVideo, referenceAudioUrls }, ctx, stripped?.path)
    storedVideo = drivingAudioLaid
      ? drivingAudioLaid
      : stripped
      ? await watermarkLocalVideoAndUpload(stripped.path, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
      : wantsMov && isMovUrl(providerOutputUrl) && !ctx.shouldWatermark
        ? await storeVideoAsIs({ url: providerOutputUrl }, { jobId: ctx.jobId, userId: ctx.jobUserId, ext: "mov" })
        : await uploadVideoMaybeWatermark(providerOutputUrl, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  } finally {
    if (stripped) await cleanupWorkDir(stripped.dir)
  }
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  // The settlement measured the provider's take: the stored video's length (the
  // watermark re-encode and the upload keep it) unless a post-process (VEO's 4K
  // chain or sound strip) replaced the file.
  const deliveredVideoSec = providerOutputUrl === result.url && !stripped ? settle.deliveredSec : undefined

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "text-to-video",
    result: withRouteProvider(recorded),
    video: storedVideo,
    meteredBaseCredits,
    ...(deliveredVideoSec !== undefined && { deliveredVideoSec }),
    extraOutputData: {
      thumbnailUrl: thumbUrl,
      ...buildProviderMeta(result),
      ...(contentPolicyRewrite && { contentPolicyRewrite }),
      ...draftRenderOutputData(draftRenderSec),
      // This lane muxes nothing after the provider renders (the VEO sound strip
      // never applies to a draft-capable model): a draft records null.
      ...draftAudioMuxOutputData(draft, resolvedT2vProvider, undefined),
    },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${result.providerUsed}, cost: $${recorded.cost?.toFixed(6) ?? "N/A"})`)
}

const handleLipSync: HandlerFn = async function handleLipSync(job, ctx) {
  const {
    imageUrl, videoUrl, audioUrl, prompt, provider, resolution,
    audioDurationSec,
    guidanceScale, inferenceSteps, seed, fastMode,
    pads, smooth, fps, resizeFactor,
    enhancer, preprocess, still, poseStyle, expressionScale,
    enableDynamicDuration, disableMusicTrack, enableSpeechEnhancement,
    syncMode, temperature, activeSpeaker,
    mode, separateVocal, openScenedet, alignAudio, alignAudioReverse, templStartSeconds,
    lipSyncBilledSeconds, padAudioToSec, repeatClipToLine,
    audioToVideo, referenceAudioUrls, duration,
  } = job.data as {
    jobId: string
    imageUrl?: string
    videoUrl?: string
    audioUrl: string
    prompt?: string
    provider?: string
    resolution?: string
    audioDurationSec?: number
    guidanceScale?: number
    inferenceSteps?: number
    seed?: number
    fastMode?: boolean
    pads?: string
    smooth?: boolean
    fps?: number
    resizeFactor?: number
    enhancer?: string
    preprocess?: string
    still?: boolean
    poseStyle?: number
    expressionScale?: number
    enableDynamicDuration?: boolean
    disableMusicTrack?: boolean
    enableSpeechEnhancement?: boolean
    syncMode?: string
    temperature?: number
    activeSpeaker?: boolean
    // Volcengine video-to-video dubbing
    mode?: "lite" | "basic"
    separateVocal?: boolean
    openScenedet?: boolean
    alignAudio?: boolean
    alignAudioReverse?: boolean
    templStartSeconds?: number
    // A model priced by its audio's length: the seconds the run was held for
    // (whole seconds, or the bucket of a model priced in tiers).
    lipSyncBilledSeconds?: number
    // A film shot's line: the length of the clip it is laid on, which shorter audio is followed by silence up to.
    padAudioToSec?: number
    // A film shot's line: a line longer than that clip is sent with the clip repeated to its end.
    repeatClipToLine?: boolean
    // An audio-to-video model (LTX 2.5 Fast): the server's stamp — the voice as the first reference
    // audio, and the length to send (the measured voice less the margin).
    audioToVideo?: boolean
    referenceAudioUrls?: string[]
    duration?: number
  }

  const resolvedProvider = provider ?? LIP_SYNC_DEFAULT_PROVIDER
  console.log(`[worker] lip-sync ${ctx.jobId} (provider: ${resolvedProvider})`)

  // Lip-sync providers (KIE Kling Avatar / InfiniTalk, Replicate models,
  // Seedance i2v with audio ref) all run long KIE/Replicate tasks. Wrap
  // in a single ramp so the widget bar moves regardless of which branch
  // we take.
  await setJobProgress(job, ctx.jobId, 5)
  const lipSyncRamp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 45 })

  let resultUrl: string
  let resultCost: number | null = null
  /** Where `resultCost` came from (`ProviderResult.costBasis`); undefined: not stated. */
  let resultCostBasis: ProviderCostBasis | undefined
  let resultProviderUsed: string = resolvedProvider
  // The full ProviderResult (was `Parameters<typeof buildProviderMeta>[0]`,
  // which is a Pick that drops the relay pair): `buildProviderMeta` accepts it
  // unchanged, and the rebuilt finalize literal below can read the two
  // migration-383 fields off it. Left undefined by the fal branch.
  let resultMeta: ProviderResult | undefined = undefined
  // Set by the lane that sends the voice line as REFERENCE audio (below): its
  // delivered clip is probed and, when silent, given the caller's voice line.
  let voiceSentAsReference = false

  try {

  // Pick the right ProviderKind per branch. Replicate lip-sync runs on
  // Replicate predictions; Seedance routes through KIE's i2v provider;
  // KIE-native lip-sync (kling-avatar*, infinitalk) uses its own poll budget.
  // A retired model (RETIRED_LIP_SYNC_PROVIDERS) ran on Replicate: the route
  // and the workflow build refuse it, so only a job queued before it was
  // retired reaches here, and it runs as it was paid for.
  const onReplicate = REPLICATE_LIP_SYNC_PROVIDERS.has(resolvedProvider as never) || retiredLipSyncProviderName(resolvedProvider) !== undefined
  let lipSyncKind: ProviderKind
  if (onReplicate) {
    lipSyncKind = "replicate-prediction"
  } else if (FAL_LIP_SYNC_PROVIDERS.has(resolvedProvider as never)) {
    // fal queue jobs reconcile via the "fal-request" kind (tags the row so the
    // reconcile cron can recover/refund a crashed mid-poll fal job).
    lipSyncKind = "fal-request"
  } else if (SEEDANCE_LIP_SYNC_PROVIDERS.has(resolvedProvider as never) || isDrivingAudioLipSyncProvider(resolvedProvider)) {
    lipSyncKind = providerKindForVideoModel(resolvedProvider, { resolution: isSeedanceLipSyncProvider(resolvedProvider) ? seedanceLipSyncResolution(resolvedProvider, resolution) : resolution })
  } else {
    lipSyncKind = providerKindForLipSyncModel(resolvedProvider)
  }
  const lipSyncOnTaskCreated = makeOnTaskCreated(ctx.jobId, lipSyncKind)

  // A model priced by a length BUCKET (Kling AI Avatar, InfiniTalk, OmniHuman
  // 1.5, the dubbing models — decided 2026-11-13): the run was held on the price
  // check's measurement of the caller's URL, so whatever lane runs it is sent
  // OUR copy of that audio, never the caller's URL — downloaded once here,
  // decoded by the price check's own decode, refused (failed and refunded,
  // nothing sent) when it now bills a bigger bucket than was held, and
  // encoded to MP3 from exactly the samples counted, cut under the model's
  // maximum when it plays past it (`prepareLipSyncAudio`, the per-second-rate
  // model's own path). A job carrying no held seconds was not priced from its
  // audio here (queued before this rule): it runs as it was priced. A
  // per-second-rate model (OmniHuman 2.0) prepares its audio inside its
  // provider, as before.
  // On an install whose storage no outside provider can fetch (no publicly
  // reachable media host — the community edition's default, decided
  // 2026-11-13) our copy would be a link the provider cannot open, so every
  // lane runs as before: the caller's own link, and the KIE lane's own trim.
  // A film shot's clip is sent as it is there too, so on a model that ends its
  // result with the clip, a longer line is heard only up to the clip's end.
  const bucketPricing = lipSyncAudioPricingOf(resolvedProvider, resolution)
  let sendAudioUrl = audioUrl
  let sendVideoUrl = videoUrl
  let audioPrepared = false
  if (bucketPricing?.kind === "bucket" && lipSyncBilledSeconds !== undefined && providersCanFetchOwnMedia()) {
    const prepared = await prepareLipSyncAudio(audioUrl, bucketPricing, lipSyncModelLabel(resolvedProvider), lipSyncBilledSeconds, padAudioToSec)
    sendAudioUrl = prepared.url
    audioPrepared = true
    // A film's line that outlasts its shot's clip (`padAudioToSec`, as the hold
    // measured it): the clip is repeated to the end of what is sent, so no word
    // is lost. The copy failing fails the run before any provider is asked, as
    // the audio's own preparation does.
    if (repeatClipToLine && videoUrl && padAudioToSec !== undefined && prepared.sentSec > padAudioToSec) {
      sendVideoUrl = await repeatClipForLine(videoUrl, prepared.sentSec, lipSyncModelLabel(resolvedProvider))
    }
  }

  if (onReplicate) {
    // Replicate path
    const faceUrl = sendVideoUrl || imageUrl
    if (!faceUrl) throw new Error("No face input (imageUrl or videoUrl) provided")

    const { videoUrl: outUrl, cost } = await replicateLipSync(
      resolvedProvider,
      faceUrl,
      sendAudioUrl,
      { guidanceScale, inferenceSteps, seed, pads, smooth, fps, resizeFactor, enhancer, preprocess, still, poseStyle, expressionScale, enableDynamicDuration, disableMusicTrack, enableSpeechEnhancement, syncMode, temperature, activeSpeaker, ...(videoUrl ? {} : { faceIsImage: true }) },
      { onTaskCreated: lipSyncOnTaskCreated },
    )
    resultUrl = outUrl
    resultCost = cost
    resultProviderUsed = `replicate:${resolvedProvider}`
  } else if (isDrivingAudioLipSyncProvider(resolvedProvider)) {
    // LTX 2.5 Fast (decided 2026-11-23): Generate Video's audio-to-video run with the portrait as its
    // start frame, run only from the server's stamp (the length the measuring step priced and sends). A job
    // without it was never priced so: it fails, and is refunded — the length is never guessed here.
    if (!imageUrl) throw new Error(`${resolvedProvider} lip-sync requires an image (face/portrait)`)
    if (audioToVideo !== true || !(typeof duration === "number" && duration > 0) || !referenceAudioUrls?.[0]) {
      throw new Error(`${resolvedProvider} lip-sync job carries no measured voice; it was not priced as an audio-to-video run`)
    }
    const result = await imageToVideo(
      imageUrl,
      resolvedProvider,
      prompt || "A person speaking naturally",
      duration,
      undefined,
      { audioToVideo: true, referenceAudioUrls: [referenceAudioUrls[0]], resolution, ...(typeof seed === "number" ? { seed } : {}) },
      { onTaskCreated: lipSyncOnTaskCreated, routeJob: { jobId: ctx.jobId, jobType: "lip-sync" } },
    )
    resultUrl = result.url
    // What the runner records: the rate on the seconds sent.
    resultCost = result.cost
    resultCostBasis = result.costBasis
    resultProviderUsed = result.providerUsed
    resultMeta = result
  } else if (SEEDANCE_LIP_SYNC_PROVIDERS.has(resolvedProvider as never)) {
    // The Seedance 2 family and MiniMax Hailuo 3 — multimodal video models
    // that do native phoneme-level lip sync (8+ languages) when fed
    // reference_audio_urls alongside a first_frame_url image. We route through
    // the i2v provider and pass the audio as a reference; the model produces a
    // cinematic talking-head video whose lips follow the voice line.
    if (!imageUrl) {
      throw new Error(`${resolvedProvider} lip-sync requires an image (face/portrait)`)
    }
    voiceSentAsReference = true
    const seedanceLipSyncSentResolution = isSeedanceLipSyncProvider(resolvedProvider)
      ? seedanceLipSyncResolution(resolvedProvider, resolution)
      : undefined
    const result = await imageToVideo(
      imageUrl,
      resolvedProvider,
      prompt || "A person speaking naturally",
      SEEDANCE_LIP_SYNC_SECONDS, // the length its price id names (seedanceLipSyncCreditId), and what a routed quote is made on
      undefined, // endFrameUrl — not used in lip-sync mode
      {
        referenceAudioUrls: [audioUrl],
        // The Seedance 2 family sends the resolution it was priced at
        // (`seedanceLipSyncResolution`, decided 2026-11-16: a 1080p asked of
        // Seedance 2 Fast renders 720p, as it is billed). MiniMax Hailuo 3
        // keeps its own rule.
        resolution: seedanceLipSyncSentResolution ?? resolution ?? "720p",
        // generateAudio: false — we already have the voice; the model must
        // not synthesise another one. The reference audio only drives the
        // lips: the clip that comes back does NOT reliably carry it (measured
        // 2026-11-17 on delivered results: Seedance 2 at 480p and 720p and
        // Seedance 2.5 Flash at 480p each returned one video stream and no
        // audio stream). So the delivered clip is probed after the run and,
        // when it has no audio stream, the caller's voice line is laid on it
        // (`addVoiceLineIfSilent`, decided 2026-11-17).
        generateAudio: false,
      },
      // `routeJob`: this job may run on the route the admin chose (lib/alternate-route.ts).
      { onTaskCreated: lipSyncOnTaskCreated, routeJob: { jobId: ctx.jobId, jobType: "lip-sync" } },
    )
    resultUrl = result.url
    // Seedance 2.5 and 2.5 Flash: what KIE bills an 8-second run with no
    // reference video, at the resolution sent (the adapter reports a nominal
    // figure). The Seedance 2.0 models have no cost helper yet and keep it.
    // The task's own bill, when its record stated it, is kept as it is.
    if (result.costBasis === "provider_bill") {
      resultCost = result.cost
      resultCostBasis = result.costBasis
    } else {
      resultCost = laneProviderCost(result, () => seedanceLipSyncProviderCost(result.cost, resolvedProvider, seedanceLipSyncSentResolution))
      resultCostBasis = result.routedVia ? result.costBasis : resultCost !== result.cost ? "formula" : result.costBasis
    }
    resultProviderUsed = withRouteProvider(result).providerUsed
    resultMeta = result
  } else if (FAL_LIP_SYNC_PROVIDERS.has(resolvedProvider as never)) {
    // fal.ai path (sync-lipsync-v3) — video+audio → video dubbing via the fal
    // queue API. faceUrl can be a video OR an image; the worker already accepts
    // both. audioDurationSec drives per-second credit bucketing (reserved at the
    // route); here it only feeds the anomaly/display cost. activeSpeaker → fal
    // options.active_speaker_detection (auto-detect, v3) — see falLipSync.
    const faceUrl = sendVideoUrl || imageUrl
    if (!faceUrl) throw new Error("Lip-sync requires a video or image input")
    const out = await falLipSync(
      resolvedProvider,
      faceUrl,
      sendAudioUrl,
      { syncMode, audioDurationSec, activeSpeaker, ...(videoUrl ? {} : { faceIsImage: true }) },
      { onTaskCreated: lipSyncOnTaskCreated },
    )
    resultUrl = out.videoUrl
    resultCost = out.cost
    resultProviderUsed = "fal"
  } else if (KIE_LIP_SYNC_MODELS[resolvedProvider]?.inputKind === "video") {
    // KIE video-to-video dubbing (volcengine) — video_url + audio_url + mode +
    // optional toggles, NO prompt. Reconciles via the standard "kie-lip-sync"
    // kind (set above). audioDurationSec selects the longer poll budget for
    // >30s runs; the held seconds are what its provider cost is listed at.
    if (!sendVideoUrl) throw new Error("Volcengine lip sync requires a video input (videoUrl)")
    const result = await lipSyncVideo(
      sendVideoUrl,
      sendAudioUrl,
      resolvedProvider,
      { mode, separateVocal, openScenedet, alignAudio, alignAudioReverse, templStartSeconds, ...(lipSyncBilledSeconds !== undefined ? { billedSeconds: lipSyncBilledSeconds } : {}), ...(audioPrepared ? { audioPrepared } : {}) },
      audioDurationSec,
      { onTaskCreated: lipSyncOnTaskCreated },
    )
    resultUrl = result.url
    resultCost = result.cost
    resultCostBasis = result.costBasis
    resultProviderUsed = result.providerUsed
    resultMeta = result
  } else {
    // KIE path (existing) — audioDurationSec drives per-second pricing for
    // kling-avatar(-pro) and selects the longer poll budget for >30s runs.
    const result = await lipSync(
      imageUrl!,
      sendAudioUrl,
      resolvedProvider,
      prompt,
      resolution,
      audioDurationSec,
      { onTaskCreated: lipSyncOnTaskCreated },
      { fastMode, seed, ...(lipSyncBilledSeconds !== undefined ? { billedSeconds: lipSyncBilledSeconds } : {}), ...(audioPrepared ? { audioPrepared } : {}) },
    )
    resultUrl = result.url
    resultCost = result.cost
    resultCostBasis = result.costBasis
    resultProviderUsed = result.providerUsed
    resultMeta = result
  }
  } finally {
    lipSyncRamp.stop()
  }

  await setJobProgress(job, ctx.jobId, 50)

  // A lip sync always carries the voice it was given (decided 2026-11-17). On
  // the lane that sent the voice as reference audio, the DELIVERED clip
  // decides: one with no audio stream gets the caller's voice line (picture
  // copied, voice from 0, fitted to the picture's length) and that file is
  // what is stored; one that already has audio is stored as it came, and so
  // is one that could not be probed (fail-open, `voiceLineProbeFailed`). A
  // failed mux or upload is a plain error — a clip known to be silent is never
  // delivered, the job fails with a refund — and a retry recovers the saved
  // provider task (the reconcile runs this same step), so the provider is
  // never called a second time.
  const voiceLine = voiceSentAsReference
    ? await addVoiceLineIfSilent({ videoUrl: resultUrl, voiceUrl: audioUrl, jobId: ctx.jobId, userId: ctx.jobUserId, watermark: ctx.shouldWatermark })
    : undefined
  // An audio-to-video model (LTX 2.5 Fast): a silent render gets the voice laid on and is stored once —
  // Generate Video's own step (lib/driving-audio-lay.ts), the one the reconcile runs too.
  const drivingAudioLaid = await layDrivingAudioForJob(resultUrl, { audioToVideo, referenceAudioUrls }, ctx)
  const storedVideo = voicedVideoOf(voiceLine) ?? drivingAudioLaid ?? await uploadVideoMaybeWatermark(resultUrl, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  // A model charged what its run used (LatentSync, decided 2026-11-18): the
  // provider's cost for THIS run, marked up once, is the charge, and the bucket
  // it held is the most it is charged — the price shown before the run (decided
  // 2026-11-22), the rest of the hold released. Only with a cost in hand: a run
  // that reports none settles at its hold.
  const runCostBase = isLipSyncChargedAtRunCost(resolvedProvider) && typeof resultCost === "number" && resultCost > 0
    ? usdToCredits(resultCost)
    : undefined

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "lip-sync",
    ...(runCostBase !== undefined ? { meteredBaseCredits: runCostBase } : {}),
    result: {
      url: resultUrl,
      cost: resultCost,
      ...(resultCostBasis && { costBasis: resultCostBasis }),
      providerUsed: resultProviderUsed,
      // Relay provenance (spec §8.2 lane 1, migration 383): this literal is
      // rebuilt from flattened locals, so the pair the NodaroCloud video
      // provider set on the ProviderResult only reaches finalize if it is
      // carried by hand. Absent on every vendor-direct branch (and on fal,
      // which leaves `resultMeta` undefined) ⇒ no key, no column written.
      ...(resultMeta?.relayJobId && { relayJobId: resultMeta.relayJobId, relayCredits: resultMeta.relayCredits ?? null }),
    },
    video: storedVideo,
    // `voiceLineMuxed`: the voice on the stored clip was put there by the
    // platform. `voiceLineProbeFailed`: the clip could not be checked for audio.
    extraOutputData: { thumbnailUrl: thumbUrl, ...buildProviderMeta(resultMeta), ...voiceLineOutputData(voiceLine) },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${resultProviderUsed}, cost: $${resultCost?.toFixed(6) ?? "N/A"})`)
}

const handleSpeechToVideo: HandlerFn = async function handleSpeechToVideo(job, ctx) {
  const { imageUrl, audioUrl, prompt, resolution, negativePrompt, seed, numFrames, fps, inferenceSteps, guidanceScale, shift } = job.data as {
    jobId: string
    imageUrl: string
    audioUrl: string
    prompt: string
    resolution?: string
    negativePrompt?: string
    seed?: number
    numFrames?: number
    fps?: number
    inferenceSteps?: number
    guidanceScale?: number
    shift?: number
  }
  console.log(`[worker] speech-to-video ${ctx.jobId} (resolution: ${resolution ?? "480p"})`)

  // Through the capability router, not a direct KieVideoProvider construction
  // (#644): a local KIE key still wins the chain walk exactly as before, a
  // keyless CONNECTED install now reaches the cloud, and a keyless
  // unconnected one gets the router's actionable missing-key message.
  const s2vOnTaskCreated = makeOnTaskCreated(ctx.jobId, "kie-standard")
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => speechToVideo(imageUrl, audioUrl, prompt, resolution, {
      negativePrompt,
      seed,
      numFrames,
      fps,
      inferenceSteps,
      guidanceScale,
      shift,
    }, { onTaskCreated: s2vOnTaskCreated }),
  )
  await setJobProgress(job, ctx.jobId, 50)

  const storedVideo = await uploadVideoMaybeWatermark(result.url, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "image-to-video",
    result,
    video: storedVideo,
    extraOutputData: { thumbnailUrl: thumbUrl, ...buildProviderMeta(result) },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${result.providerUsed}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`)
}

const handleMotionTransfer: HandlerFn = async function handleMotionTransfer(job, ctx) {
  const { imageUrl, videoUrl, prompt, negativePrompt, characterOrientation, resolution, provider, backgroundSource } = job.data as {
    jobId: string
    imageUrl: string
    videoUrl: string
    prompt?: string
    negativePrompt?: string
    characterOrientation?: "image" | "video"
    resolution?: "480p" | "580p" | "720p" | "1080p"
    provider?: string
    backgroundSource?: "input_video" | "input_image"
  }
  const mtProvider = provider ?? MOTION_TRANSFER_DEFAULT_PROVIDER
  console.log(`[worker] motion-transfer ${ctx.jobId} (provider: ${mtProvider}, orientation: ${characterOrientation ?? "image"}, resolution: ${resolution ?? "720p"})`)

  const onProgress: ProgressCallback = async (progress: number) => {
    console.log(`[worker] Job ${ctx.jobId} motion-transfer progress: ${progress}%`)
    await setJobProgress(job, ctx.jobId, progress)
  }

  const mtOnTaskCreated = makeOnTaskCreated(ctx.jobId, "kie-standard")
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => motionTransfer(
      imageUrl,
      videoUrl,
      mtProvider,
      prompt,
      {
        onProgress,
        characterOrientation: characterOrientation ?? "image",
        resolution: resolution ?? "720p",
        provider: mtProvider,
        backgroundSource,
        negativePrompt,
      },
      { onTaskCreated: mtOnTaskCreated },
    ),
  )
  await setJobProgress(job, ctx.jobId, 50)

  const storedVideo = await uploadVideoMaybeWatermark(result.url, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "motion-transfer",
    result,
    video: storedVideo,
    extraOutputData: { thumbnailUrl: thumbUrl, ...buildProviderMeta(result) },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${result.providerUsed}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`)
}

/**
 * Nodaro Video Upscale, a house model (decided 2026-11-11): the run of exactly
 * what was measured and priced — the stored clip, the tier, the billed seconds
 * — happens behind the house-model seam (lib/house-models.ts), on the poll
 * cadence and budget of its row in house-model-timeouts.ts, and its result is
 * delivered by the lane's ONE delivery (`deliverHouseModelRun`, the same the
 * reconcile calls): never this handler's own finalize. The clip's one
 * measurement (its stored size) goes to the run as its input facts. A failure
 * is rethrown unchanged: the seam marks what is final (failed and refunded
 * now) and what is left for the reconcile to read again.
 */
async function runNodaroVideoUpscale(job: Parameters<HandlerFn>[0], ctx: Parameters<HandlerFn>[1]): Promise<void> {
  const request = job.data as Record<string, unknown>
  const { videoUrl, tier, billedSec, sourceSizeBytes } = request
  if (
    typeof videoUrl !== "string" || !isNodaroVideoUpscaleTier(tier) ||
    typeof billedSec !== "number" || typeof sourceSizeBytes !== "number"
  ) {
    throw new DeterministicJobError("Couldn't read the video to upscale.")
  }
  const run = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 90 }, () => runHouseModelTask(
    NODARO_VIDEO_UPSCALE_PROVIDER,
    { videoUrl, tier, billedSec },
    { jobId: ctx.jobId, ...houseModelTiming(NODARO_VIDEO_UPSCALE_PROVIDER), inputFacts: { [videoUrl]: { bytes: sourceSizeBytes } } },
  ))
  const { ok } = await deliverHouseModelRun({
    id: NODARO_VIDEO_UPSCALE_PROVIDER,
    jobId: ctx.jobId,
    jobType: "video-upscale",
    job: request,
    ...run,
    claimant: "worker",
  })
  if (ok) console.log(`[worker] Job ${ctx.jobId} completed (provider: ${NODARO_VIDEO_UPSCALE_PROVIDER})`)
}

/**
 * A Topaz Rhea run on fal (decided 2026-11-24): the `topaz-rhea` provider, and
 * Nodaro Video Upscale's transparent mode. It runs exactly what the route or
 * the workflow run measured and priced — the clip, the factor and the billed
 * seconds (`readRheaRunFields`). The fal request id is persisted before the
 * wait (`fal-rhea`, whose threshold outlasts the wait), so the reconcile reads
 * the same request only when this worker cannot. The delivery runs under the
 * finalize claim, taken before it and kept fresh while it runs, so the worker
 * and the reconcile cron never both do the delivery work; the job completes
 * and is charged once either way. The engine's file is brought to the planned frame (black
 * padding cropped, a dropped soundtrack laid back on: lib/topaz-rhea-delivery.ts,
 * the same delivery the reconcile runs), then stored with the account's
 * watermark rule. Charged its hold: the price depends on nothing the run
 * reports. The provider cost is recorded from the listed rate of its target.
 */
/** Where a Rhea run keeps its submitted request's id on its queue job (job data only; never the stored request). */
const UPSCALE_REQUEST_ID_KEY = "upscaleRequestId"

/** Keep the submitted request's id on the job for a retry: tried three times, then best effort (the run goes on either way). */
async function keepUpscaleRequestId(job: Parameters<HandlerFn>[0], jobId: string, requestId: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await job.updateData({ ...(job.data as Record<string, unknown>), [UPSCALE_REQUEST_ID_KEY]: requestId })
      return
    } catch (err) {
      if (attempt >= 3) {
        console.warn(`[worker] Job ${jobId}: upscale request ${requestId} not kept on the job for a retry:`, err)
        return
      }
    }
  }
}

/** Forget a request the engine answered as failed, so a retry submits a new one. A failed write never replaces the engine's error. */
async function forgetUpscaleRequestId(job: Parameters<HandlerFn>[0], jobId: string): Promise<void> {
  try {
    const { [UPSCALE_REQUEST_ID_KEY]: _forgotten, ...rest } = job.data as Record<string, unknown>
    await job.updateData(rest)
  } catch (err) {
    console.warn(`[worker] Job ${jobId}: the failed upscale request was not cleared from the job:`, err)
  }
}

async function runRheaUpscale(job: Parameters<HandlerFn>[0], ctx: Parameters<HandlerFn>[1], providerUsed: string): Promise<void> {
  const data = job.data as Record<string, unknown>
  const videoUrl = data.videoUrl
  const run = readRheaRunFields(data)
  if (typeof videoUrl !== "string" || !run) throw new DeterministicJobError("Couldn't read the video to upscale.")
  // A request this job already submitted (kept on the job right after submit)
  // is polled again, never submitted twice. Only a request the engine answered
  // as failed is forgotten, so a retry of THAT submits a new one.
  const prior = typeof data[UPSCALE_REQUEST_ID_KEY] === "string" ? (data[UPSCALE_REQUEST_ID_KEY] as string) : undefined
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, "fal-rhea")
  // A resumed request restamps the row (its kind and the wait's start): the
  // pickup put it back on the pre-task sentinel, and this attempt's own wait
  // must be covered by the kind's threshold, never the first attempt's.
  if (prior) await onTaskCreated(prior)
  let result: Awaited<ReturnType<typeof falTopazRheaUpscale>>
  try {
    result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 85 }, () => falTopazRheaUpscale({
      videoUrl,
      upscaleFactor: run.upscaleRatio,
      target: run.upscaleRateTier,
      billedSec: run.upscaleBilledSec,
      reconcileOpts: { onTaskCreated },
      ...(prior ? { resumeRequestId: prior } : {}),
      onSubmitted: (requestId) => keepUpscaleRequestId(job, ctx.jobId, requestId),
    }))
  } catch (err) {
    if (prior !== undefined || typeof (job.data as Record<string, unknown>)[UPSCALE_REQUEST_ID_KEY] === "string") {
      if ((err as { ended?: unknown } | null)?.ended === true) await forgetUpscaleRequestId(job, ctx.jobId)
    }
    throw err
  }
  await setJobProgress(job, ctx.jobId, 90)
  // The finalize claim BEFORE the delivery (download, encode, upload), held
  // fresh while it runs: a reconcile that reached this run is delivering it,
  // so this worker stops here; one that reaches it later skips the row. (The
  // claim is re-entrant per claimant name, so a second "worker" finalizer is
  // not kept off by it; the job still completes once and is charged once.)
  const claim = await claimJobFinalize(ctx.jobId, "worker")
  if (!claim.won) {
    console.log(`[worker] Job ${ctx.jobId}: its upscale is being delivered by another finalizer; left to it`)
    return
  }
  let delivered: Awaited<ReturnType<typeof deliverRheaOutput<StoredVideo>>>
  try {
    delivered = await holdingFinalizeClaim(ctx.jobId, "worker", claim.ts, (hold) => deliverRheaOutput({
      outputUrl: result.url,
      expected: { width: run.upscaleFrameWidth, height: run.upscaleFrameHeight },
      sourceUrl: videoUrl,
      jobId: ctx.jobId,
      // Stored only while the claim is still this worker's.
      store: async (localPath) => {
        hold.assertHeld()
        return watermarkLocalVideoAndUpload(localPath, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
      },
    }), { stopOnLoss: true })
  } catch (err) {
    // Another finalizer took the claim mid-delivery: it delivers; this one stops without storing or finalizing.
    if (isFinalizeClaimLost(err)) {
      console.log(`[worker] Job ${ctx.jobId}: the finalize claim was taken mid-delivery; left to the finalizer that holds it`)
      return
    }
    throw err
  }
  const r2Url = delivered.stored.videoUrl
  await setJobProgress(job, ctx.jobId, 100)
  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "video-upscale",
    result: { url: result.url, cost: result.cost, providerUsed, providerMs: result.providerMs },
    video: delivered.stored,
    // The stored file's own frame, probed, never the plan's.
    extraOutputData: { thumbnailUrl: thumbUrl, width: delivered.width, height: delivered.height },
  })
  if (ok) console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${providerUsed}, ×${run.upscaleRatio})`)
}

const handleVideoUpscale: HandlerFn = async function handleVideoUpscale(job, ctx) {
  const { videoUrl, upscaleFactor, targetResolution, targetFps, provider, kieTaskId, draftAudioMux, draftNsfwChecker, draftVideoUrl, draftHasRefVideo } = job.data as {
    jobId: string
    videoUrl?: string
    /** Legacy relative lever — mapped onto a target over the clip's size. */
    upscaleFactor?: "1" | "2" | "4"
    /** Topaz target, resolved by the route / workflow run before it priced the run. */
    targetResolution?: TopazVideoResolution
    targetFps?: number
    provider?: VideoUpscaleProvider
    kieTaskId?: string
    /** Seedance draft finalize: the mux the draft got after rendering (from the source job). */
    draftAudioMux?: unknown
    /** The draft's own filter choice (`nsfwChecker`), kept by its finalize. */
    draftNsfwChecker?: unknown
    /** Seedance draft finalize: the stored draft clip (audio-copy fallback). */
    draftVideoUrl?: string
    /** Seedance draft finalize: whether the draft had a reference video. */
    draftHasRefVideo?: boolean
    /** Seedance draft finalize, route only (queue only): the seconds its charge bills. A
     *  workflow run carries the draft's `draftOutputSec` / `draftRefVideoDurationsSec`
     *  instead, and the seconds are derived from those (`seedanceDraftFinalizeQueuedBilledSec`). */
    draftBilledSec?: unknown
  }
  const upscaleProvider = provider ?? VIDEO_UPSCALE_DEFAULT_PROVIDER
  console.log(`[worker] video-upscale ${ctx.jobId} (provider: ${upscaleProvider})`)
  // Nodaro Video Upscale runs the mode its job was priced in: transparent on
  // the Rhea lane, sharp behind the house-model seam.
  if (upscaleProvider === NODARO_VIDEO_UPSCALE_PROVIDER) {
    // A queued job names its mode (every enqueue writes the resolved one); a job
    // queued before modes existed names none and is the pre-change shape: Sharp.
    return nodaroVideoUpscaleQueuedModeOf((job.data as Record<string, unknown>).mode) === "transparent"
      ? runRheaUpscale(job, ctx, NODARO_VIDEO_UPSCALE_PROVIDER)
      : runNodaroVideoUpscale(job, ctx)
  }
  if (upscaleProvider === TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER) return runRheaUpscale(job, ctx, TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER)

  // Wrap each branch in a progress ramp — none of these (VEO upscale,
  // Topaz, etc.) reliably surface live progress; without the ramp the
  // bar pins for the whole upscale duration.
  // The relay half of the topaz branch's ProviderResult, captured out of the
  // ramp closure the way lip-sync captures `resultMeta`: the lambda returns a
  // URL (three branches, three different providers), so without this the pair
  // is discarded with the rest of the result. NodaroCloud serves the topaz
  // branch only — the two VEO branches are KIE-direct and leave it undefined.
  let upscaleMeta: ProviderResult | undefined
  // The draft finalize's result, kept the same way: it carries the render's cost.
  // A draft the route made carries `routedVia`: its job records the supplier the route names, as every routed run does.
  let finalizeMeta: (Awaited<ReturnType<typeof runSeedanceDraftFinalize>> & { readonly routedVia?: string }) | undefined
  const outputUrl: string = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    async () => {
      // Per-branch provider_kind: each upscale path polls a DIFFERENT KIE
      // endpoint, so the reconcile dispatcher needs the right kind to pick
      // the matching `pollX` function. Wiring all three through
      // `kie-standard` (the old default) sent reconcile to
      // `/api/v1/jobs/recordInfo` for VEO 4K / 1080p tasks that live on
      // `/api/v1/veo/record-info` / `/api/v1/veo/get-1080p-video` — every
      // stuck row got force-failed after 18 wrong-endpoint polls.
      if (isDraftFinalizeProvider(upscaleProvider)) {
        // Seedance draft finalize: the route / workflow run validated the
        // draft (owner, model, draft flag, completed) and stamped ITS task id.
        if (!kieTaskId) throw new DeterministicJobError("Seedance 2.5 HD needs the draft's task id — finalize a completed Seedance 2.5 draft.")
        const onProgress: ProgressCallback = async (progress: number) => {
          await setJobProgress(job, ctx.jobId, progress)
        }
        // The seconds the charge bills (the route's, or derived from a workflow
        // run's draft fields): the render records what the provider bills for
        // them. None usable records no cost; working them out never fails the run.
        const billedSec = await seedanceDraftFinalizeQueuedBilledSec(job.data).catch((err: unknown) => {
          console.warn(`[worker] video-upscale ${ctx.jobId}: could not read the finalize's billed seconds; no provider cost is recorded:`, err)
          return undefined
        })
        // A draft the alternate route made is finalized on that route, by the
        // job's signed decision (lib/alternate-route.ts) — never sent here.
        if (kieTaskId.startsWith(ALTERNATE_ROUTE_REF_PREFIX)) {
          const routed = await finalizeRoutedDraft(ctx.jobId)
          finalizeMeta = { url: routed.url, ...(typeof routed.cost === "number" ? { cost: routed.cost } : {}), ...(routed.routedVia ? { routedVia: routed.routedVia } : {}) }
          return routed.url
        }
        if (upscaleProvider === "kling-4-5-preview-hd") throw new DeterministicJobError("This draft requires its original route.")
        // The size it was held at: 1080p, or 4K (decided 2026-12-19). A 4K finish
        // waits as a 4K render of its take does, and is recorded as a long render
        // so the reconcile never races the live poll; 1080p runs as it always did.
        const finishResolution = seedanceDraftFinalizeQueuedResolution(job.data)
        const renderSec = positiveSeconds((job.data as Record<string, unknown>).draftTakeSec) ?? positiveSeconds((job.data as Record<string, unknown>).draftOutputSec)
        await markVideoSendStarted(ctx.jobId)
        const result = await runSeedanceDraftFinalize(kieTaskId, {
          onProgress,
          reconcile: { onTaskCreated: makeOnTaskCreated(ctx.jobId, finishResolution === "4k" ? "kie-long-video" : "kie-seedance-draft") },
          nsfwChecker: draftNsfwChecker === true,
          ...(billedSec !== undefined ? { billing: { billedSec, hasRefVideo: draftHasRefVideo === true } } : {}),
          ...(finishResolution === "4k" ? { resolution: finishResolution, ...(renderSec !== undefined ? { renderSec } : {}) } : {}),
        })
        finalizeMeta = result
        return result.url
      } else if (upscaleProvider === "veo-1080p" && kieTaskId) {
        const veo1080OnTaskCreated = makeOnTaskCreated(ctx.jobId, "kie-veo-1080p")
        const result = await runVeo1080pTask(kieTaskId, 0, { onTaskCreated: veo1080OnTaskCreated })
        return result.url
      } else if (upscaleProvider === "veo-4k" && kieTaskId) {
        const veo4kOnTaskCreated = makeOnTaskCreated(ctx.jobId, "kie-veo")
        const { resultJson } = await runVeo4kTask(kieTaskId, 0, { onTaskCreated: veo4kOnTaskCreated })
        const url = resultJson.resultUrls?.[0]
        if (!url) throw new Error("VEO 4K succeeded but no URL found")
        return url
      } else {
        if (!videoUrl) throw new Error("videoUrl is required for Topaz upscale")
        // Topaz runs on Replicate (since 2026-10-25): the prediction id is
        // persisted so the reconcile cron polls Replicate, never KIE.
        const topazOnTaskCreated = makeOnTaskCreated(ctx.jobId, "replicate-prediction")
        const onProgress: ProgressCallback = async (progress: number) => {
          console.log(`[worker] Job ${ctx.jobId} video-upscale progress: ${progress}%`)
          await setJobProgress(job, ctx.jobId, progress)
        }
        const result = await videoUpscale(
          videoUrl,
          "topaz",
          {
            ...(upscaleFactor !== undefined ? { upscaleFactor } : {}),
            ...(targetResolution !== undefined ? { targetResolution } : {}),
            ...(targetFps !== undefined ? { targetFps } : {}),
          },
          { onProgress },
          { onTaskCreated: topazOnTaskCreated },
        )
        upscaleMeta = result
        return result.url
      }
    },
  )
  await setJobProgress(job, ctx.jobId, 50)

  // A Seedance draft finalize re-applies the draft's post-render audio mux
  // (a merged audioUrl, a voiced lane's dialogue track) to the finished render,
  // so the HD keeps the draft's sound. Every other upscale: unchanged.
  const finalizeMux = isDraftFinalizeProvider(upscaleProvider) ? readDraftAudioMux(draftAudioMux) : undefined
  const muxed = finalizeMux
    ? await applyDraftAudioMux({ videoUrl: outputUrl, mux: finalizeMux, draftVideoUrl, jobId: ctx.jobId, userId: ctx.jobUserId, watermark: ctx.shouldWatermark })
    : undefined
  // Topaz delivers HEVC 10-bit: the file is kept as the original and its
  // browser-safe preview is encoded at the visually lossless CRF — the user
  // paid for detail. A 4K Seedance finish is HEVC 10-bit too: kept as the
  // original beside a browser-safe preview, as a 4K Seedance 2.5 generation is.
  // Every other upscaler here delivers H.264, which is uploaded as delivered
  // (the preview is made only for a file a browser may not play).
  const isTopaz = upscaleProvider === "topaz"
  const storedVideo = muxed?.stored ?? (isTopaz
    ? await uploadVideoMaybeWatermark(outputUrl, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark, { crf: COMBINE_DELIVERY_CRF })
    : await uploadVideoMaybeWatermark(outputUrl, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark))
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  // Topaz is metered: charged the units Replicate reports at the unit's own
  // price row, never above the hold (the route / workflow run reserved a
  // ceiling from the clip's output gigapixels). No reported units = the hold.
  const meteredBaseCredits = isTopaz && upscaleMeta?.billedUnits !== undefined
    ? await unitRateBaseCredits(TOPAZ_VIDEO_UNIT_CREDIT_ID, upscaleMeta.billedUnits)
    : undefined

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "video-upscale",
    ...(meteredBaseCredits !== undefined ? { meteredBaseCredits } : {}),
    // A draft the route finalized records the supplier its plugin names and
    // tells the funnel the route made it (decided 2026-12-10, as a routed
    // extend does); any other run records `upscaleProvider` as before.
    result: withRouteProvider({
      url: outputUrl,
      // Topaz: Replicate's bill for the run (recorded; the charge is the units above).
      // A draft finalize: what the provider bills for its render (recorded; the
      // charge is the reserved row). VEO: none. A routed draft: the route's own figure.
      cost: isTopaz ? upscaleMeta?.cost ?? null : finalizeMeta?.cost ?? null,
      ...(!isTopaz && finalizeMeta?.costBasis && { costBasis: finalizeMeta.costBasis }),
      providerUsed: upscaleProvider,
      ...(finalizeMeta?.routedVia ? { routedVia: finalizeMeta.routedVia } : {}),
      // Same rebuilt-literal carry as lip-sync above, same reason.
      ...(upscaleMeta?.relayJobId && { relayJobId: upscaleMeta.relayJobId, relayCredits: upscaleMeta.relayCredits ?? null }),
    }),
    video: storedVideo,
    // The finalize's audio could not be re-applied: the render is delivered
    // (and charged) silent, with a visible warning on the result.
    extraOutputData: {
      thumbnailUrl: thumbUrl,
      ...(muxed ? draftAudioWarningOutputData(muxed) : {}),
    },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${upscaleProvider})`)
}

type ExtendJob = Parameters<HandlerFn>[0]
type ExtendCtx = Parameters<HandlerFn>[1]
type TailProvider = keyof typeof TAIL_RECIPES

/** What a tail-recipe run's last steps read of the run that made its extension. */
interface TailExtensionRun {
  readonly provider: TailProvider
  /** The model the continuation was generated on. */
  readonly genModel: string
  /** The source the run continues: the url the run named. */
  readonly sourceUrl: string
  /** The source's local copy, the stitch's source. */
  readonly srcLocal: string
  /** The sent tail's local copy, when this attempt cut it (Gemini Omni Flash 1.2 measures it). */
  readonly tailPath?: string
  /** The seconds the run adds, its billed seconds. */
  readonly extSeconds: number
  /** The seconds of the source's end that were sent. */
  readonly sentSec: number
  /** The resolution the continuation was asked at. */
  readonly genResolution: string
  /** The sent tail's picture, when measured (Gemini Omni Flash 1.2). */
  readonly sentPictureSec?: number
  /** What the run that made the clip was sent: its resolution, added seconds and source length. */
  readonly ranResolution: string
  readonly ranAddedSec: number
  readonly ranSourcePictureSec: number
}

/** The generated extension: its url and what the provider reported for it. */
interface TailExtensionClip {
  readonly url: string
  readonly cost?: number | null
  readonly relayJobId?: string
  readonly relayCredits?: number | null
  /** Set when an alternate route made the extension (lib/alternate-route.ts). */
  readonly routedVia?: string
  /** Where `cost` came from (`ProviderResult.costBasis`); undefined: not stated. */
  readonly costBasis?: ProviderCostBasis
}

/**
 * A tail-recipe run's steps after its extension exists, the same whether this
 * attempt sent it or picked up the task an earlier attempt stored
 * (`resumeTailExtension`): the raw MOV kept for the chain, the stitch onto the
 * source, the settlement and the delivery. `copies` names what this run
 * stored that its caller discards if the run fails after.
 */
async function finishTailExtension(
  job: ExtendJob,
  ctx: ExtendCtx,
  run: TailExtensionRun,
  gen: TailExtensionClip,
  copies: { rawCopyUrl?: string },
): Promise<void> {
  const { provider, genModel, sourceUrl, srcLocal, tailPath, extSeconds, sentSec, genResolution, ranResolution, ranAddedSec, ranSourcePictureSec } = run
  const recipe = TAIL_RECIPES[provider]
  let sentPictureSec = run.sentPictureSec
  // A mov extension is worth keeping: it is the next extension's reference,
  // and KIE's own URL expires long before then. Stored as `<jobId>-raw`
  // (`rawExtensionObjectId`): in the job's own family, so the job's expiry
  // deletes it with the job (a later extend cuts what it sends from it
  // into its own scratch folder before it generates) —
  // but never the job's bare key, which stays reserved for the stitched
  // deliverable (an object sitting there could be mistaken for the result).
  // A stored provider task is only ever finished through these steps, never
  // delivered raw (lib/extend-sent-task.ts).
  // A copy failure only breaks the chain (the next extend falls back to the
  // tail) — it must not fail a job whose deliverable is the stitch.
  //
  // A WATERMARKED run (decided 2026-11-22): the extension is the
  // unwatermarked picture, so nothing the owner can read may name it —
  // not output_data, which every API read returns to the owner (all but its
  // top-level `__` keys; browser roles read no column of it since migration
  // 867, only a job's id, owner and status).
  // The mov is kept at an unguessable key in the job's family
  // (`jobFileObjectId`) and recorded only in `jobs.server_output`
  // (lib/job-server-output.ts, granted to no browser role), with its bytes,
  // so the chain still reads it, the sweeps find it and its charge is
  // given back when it goes; the provider's temporary url is never
  // recorded at all. The clean clip stays the next extension's reference,
  // so a chain carries no logo (decided 2026-11-24).
  //
  // A ROUTED run (decided 2026-12-10): the url the route handed back is its
  // own signed download address, which would show the owner where the run
  // went. It is never recorded either: the output names the raw clip only
  // when it is our own copy (a mov, above), and the completion funnel leaves
  // any other link of a routed run out (lib/routed-output-links.ts).
  const serverOnly = ctx.shouldWatermark
  const routed = typeof gen.routedVia === "string" && gen.routedVia !== ""
  let rawExtensionUrl: string | undefined = serverOnly || routed ? undefined : gen.url
  // This attempt's raw clip is the only one the record may name (decided
  // 2026-11-23): an earlier attempt's reference is cleared before this
  // attempt copies its own (or keeps none), so a completed job never
  // chains from another attempt's clip.
  // A clear that does not land (after its retries) would leave the earlier
  // clip named if this attempt keeps none: the attempt is retried instead,
  // except on its last, where it goes on (and says so).
  if (serverOnly && !(await clearRawExtensionUrl(ctx.jobId))) {
    if (!(await isLastAttempt(ctx.jobId, isFinalAttemptOfRunningJob()))) {
      throw new PostProcessingError(`job ${ctx.jobId}: an earlier attempt's raw clip reference could not be cleared`)
    }
    console.warn(`[worker] Job ${ctx.jobId}: an earlier attempt's raw clip reference could not be cleared on the last attempt; going on`)
  }
  // When this store began, by the database's clock (a server-only copy's record needs it).
  const rawBegunAt = isMovUrl(gen.url) && serverOnly ? await storeBeginTime() : undefined
  if (isMovUrl(gen.url) && (!serverOnly || rawBegunAt !== undefined)) {
    try {
      const rawId = serverOnly ? jobFileObjectId(ctx.jobId, "raw") : rawExtensionObjectId(ctx.jobId)
      const stored = await storeVideoAsIs({ url: gen.url }, {
        jobId: rawId,
        // A server-only copy is charged once, on its record, below.
        userId: serverOnly ? undefined : ctx.jobUserId,
        ext: "mov",
      })
      if (serverOnly) {
        const key = mediaObjectKey(rawId, "video", "mov")
        const recorded = await recordStoredObjectAndCharge({
          jobId: ctx.jobId, key, bytes: await getR2ObjectSize(key), begunAt: rawBegunAt!, patch: { rawExtensionUrl: stored.videoUrl },
        })
        if (recorded.outcome === "ended" || recorded.outcome === "unrecorded") {
          // Cancelled or failed meanwhile, or its record did not land: the copy must not exist.
          await discardJustStored(ctx.jobId, key, recorded.outcome)
          if (recorded.outcome === "ended") throw new JobCancelledError(ctx.jobId)
        } else if (recorded.outcome === "unknown") {
          // Whether it was recorded cannot be told: discarded unless a record names it.
          await discardIfNeverRecorded(ctx.jobId, key)
        } else if (recorded.outcome === "delivered" && (await deliveredKeepsKey(ctx.jobId, key)) !== "named") {
          // The job is already delivered (or its row is gone) without this
          // copy, whose key no one can guess: deleted (decided 2026-11-23).
          await deleteUnnamedDeliveredObject(ctx.jobId, key)
        }
        // A recorded copy is the record's: its delete on a failure is the
        // failure funnel's, never this run's own discard below.
      } else {
        if (stored.videoUrl !== gen.url) copies.rawCopyUrl = stored.videoUrl
        rawExtensionUrl = stored.videoUrl
      }
    } catch (err) {
      if (err instanceof JobCancelledError) throw err
      console.warn(`[worker] Job ${ctx.jobId}: raw mov copy failed, chain not extended:`, err)
    }
  }

  // The stitch (`stitchExtension`, the recipe's boundary options). Seedance
  // 2.0's extension was generated FROM the source's last frame, so this is
  // exactly the continuation case the smart cut solves — PSNR-match the
  // source's last frames against the extension's first frames and cut at
  // the closest pair (duplicate plays once, motion continues); the fixed
  // SEEDANCE_2_EXTEND_STITCH trims remain the FALLBACK for boundaries where
  // no genuine match is found (or the search fails). Seedance 2.5's
  // declared extension is new footage only: no search, nothing trimmed.
  // Hard cut + a sound crossfade at the join; the result has the source's
  // size, frame rate and picture quality. It reads the source's prep copy
  // and the extension, downloaded into the stitch's own folder, removed
  // once the result is uploaded, on success and failure. A stitch failure
  // fails the job (full refund) — never deliver the bare extension (or the
  // bare source) as the result.
  const stitchDir = await createWorkDir("extend-stitch")
  let stitchedVideo: StoredVideo
  let stitchBoundary: ExtendStitchResult["boundary"]
  // The returned file's picture, measured, when the model may answer with the sent clip as well (its charge and provider cost).
  let returnedClip: { readonly returnedSec: number | undefined } | undefined
  try {
    const generatedPath = join(stitchDir, isMovUrl(gen.url) ? "extension.mov" : "extension.mp4")
    // A followed recipe's extension is fetched under the short-clip ceiling its
    // job budget counts at the run's size (`extendClipDownloadMaxMs`: 22 minutes
    // at 4K, 15 otherwise); any other recipe's as before.
    if (extendResumesProviderTask(provider)) await downloadFile(gen.url, generatedPath, { ceilingMs: extendClipDownloadMaxMs(genResolution) })
    else await downloadFile(gen.url, generatedPath)
    // An extension with less than half the seconds the run is billed for
    // (`extensionTooShort`), no picture included, fails the run before
    // anything is encoded: final on this attempt and refunded in full, so
    // neither the source alone nor the source with the short extension is
    // delivered, and no retry generates (and pays for) another
    // (deterministic-job-error.ts). Only a file the probe READ is judged
    // so: a probe that failed throws a plain error, which is retried
    // (`extensionPictureSeconds`).
    // A model that returns the clip it was sent with the new seconds
    // after it (`returnsSentClip`, Gemini Omni Flash 1.2): its new seconds
    // are its picture less the sent tail's, cut from where the tail's
    // picture ends on its timeline (`nativeExtensionCutStartSec`, as
    // PixVerse V6's are cut at the source's), the sound kept.
    // A model whose answer may be either (Muse Video 2.0,
    // `mayReturnSentClip`, decided 2026-12-20): read from its opening frames
    // against the tail that was sent (`compareOpening`), its length breaking
    // a tie; where a smart-cut matcher is registered, an answer the frames do
    // not settle is read by where the source's last frame turns up in it, and
    // a sent-clip-first answer is cut after the answer's copy of that frame
    // (`readJoinedAnswer`, decided 2026-12-21). A sent-clip-first answer gives
    // up only its new seconds, joined as Gemini Omni Flash 1.2's are; a
    // new-only answer is joined as it is. The source is kept whole either way.
    let extensionPath = generatedPath
    let extensionSec = await extensionPictureSeconds(generatedPath)
    let stitchJoin: TailRecipeStitch = recipe.stitch
    if (recipe.mayReturnSentClip !== undefined) {
      // The tail's picture rule, and the memory a picture of the source's size
      // is admitted at (`launch`, above 1080p): every comparison below decodes the tail.
      const tailPicture = extendTailPicture(await probeMatched(srcLocal))
      // The tail that was sent: this attempt's cut, or (a resumed run) cut again
      // from the source the same way, so its frames are the ones the model saw.
      const sentTail = tailPath ?? await extractTailToFile(srcLocal, sentSec, { measureFrom: "picture", ...tailPicture })
      const sentMeasuredSec = pictureSecondsOf(await probeMatchedOrThrow(sentTail)) ?? sentSec
      const returnedProbe = await probeMatchedOrThrow(generatedPath)
      const returnedSec = pictureSecondsOf(returnedProbe)
      const fps = stitchRate(returnedProbe).fps
      // Its opening against the two ends of the tail that was sent. A
      // comparison or a search that cannot run reads nothing: the reading
      // goes on without it, and it is logged; never a retry, which would
      // generate (and pay for) the extension again.
      let comparison: Awaited<ReturnType<typeof compareOpening>> | undefined
      if (returnedSec) {
        try {
          comparison = await compareOpening(generatedPath, sentTail, stitchDir, tailPicture.launch)
        } catch (err) {
          console.error(`[ALERT] extend-video ${ctx.jobId} ${provider}: the answer's opening could not be compared with the clip sent, so its length decides:`, err)
        }
      }
      const search = returnedSec ? sourceEndingSearch({ tailPath: sentTail, answerPath: generatedPath, workDir: stitchDir, launch: tailPicture.launch }) : undefined
      const answer = await readJoinedAnswer({
        comparison, search, returnedSec, fps, sentSec: sentMeasuredSec, addedSec: extSeconds, newOnlyPastSec: recipe.mayReturnSentClip.newOnlyPastSec,
      })
      const { reading, cut } = answer
      returnedClip = { returnedSec }
      const secs = (n: number | undefined): string => (n === undefined ? "none" : `${n.toFixed(3)}s`)
      const dB = (n: number): string => `${n.toFixed(1)} dB`
      const said = `returned ${secs(returnedSec)} for ${secs(sentMeasuredSec)} sent and ${extSeconds}s added at ${fps.toFixed(3)} fps` +
        (comparison ? `, opening ${dB(comparison.openingDb)} against the sent clip's first frame and ${dB(comparison.continuationDb)} against its last` : "") +
        (answer.verdict ? `, the source's last frame at the answer's start: ${saidMatch(answer.atStart)}; around the join: ${saidMatch(answer.atJoin)}` : "")
      const by = reading.decidedBy === "smart cut" ? "the smart cut" : `its ${reading.decidedBy}`
      const read = `read by ${by} as ${reading.carriesSentClip ? "the sent clip followed by the new seconds" : "the new seconds alone"}`
      if (reading.lengthAgrees) console.log(`[worker] extend-video ${ctx.jobId} ${provider}: ${said}; ${read}`)
      else console.error(`[ALERT] extend-video ${ctx.jobId} ${provider}: ${said}; ${read}, which its length does not fit`)
      for (const alert of answer.alerts) console.error(`[ALERT] extend-video ${ctx.jobId} ${provider}: ${alert}`)
      extensionSec = reading.newSec
      if (reading.carriesSentClip) {
        if (extensionTooShort(extensionSec, extSeconds)) {
          throw new DeterministicJobError(extensionTooShortMessage(extensionSec, extSeconds))
        }
        if (cut?.by === "match") {
          console.log(`[worker] extend-video ${ctx.jobId} ${provider}: cut after the answer's ${saidMatch(answer.atJoin)}, at ${secs(cut.keptFromSec)} rather than the ${secs(sentMeasuredSec)} sent (the frame there: ${saidMatch(answer.atExpected)})`)
        }
        extensionPath = await cutNativeExtension(generatedPath, nativeExtensionCutStartSec(returnedProbe, cut?.startSec ?? sentMeasuredSec), stitchDir, { sound: true })
        stitchJoin = recipe.mayReturnSentClip.sentClipStitch
      }
    }
    if (recipe.returnsSentClip === true) {
      // Gemini Omni Flash 1.2 read it before the request was sent (or
      // kept it with the request a retry picked up).
      if (sentPictureSec === undefined && tailPath === undefined) throw new Error(`Extend: job ${ctx.jobId} has no sent tail to measure`)
      sentPictureSec ??= pictureSecondsOf(await probeMatchedOrThrow(tailPath!))
      if (!sentPictureSec) throw new Error(`Extend: the sent tail of job ${ctx.jobId} has no picture`)
      const generatedProbe = await probeMatched(generatedPath)
      const cutStartSec = nativeExtensionCutStartSec(generatedProbe, sentPictureSec)
      const newSec = extensionSec === undefined ? undefined : extensionSec - sentPictureSec
      const secs = (n: number | undefined): string => (n === undefined ? "none" : `${n.toFixed(3)}s`)
      console.log(
        `[worker] extend-video ${ctx.jobId} ${provider} cut: sent ${secs(sentPictureSec)}, returned ${secs(extensionSec)} ` +
          `(sound: ${generatedProbe.audioCodec ? "yes" : "no"}), new ${secs(newSec)}, cut from ${secs(cutStartSec)}, billed ${ranAddedSec}s`,
      )
      if (extensionTooShort(newSec, ranAddedSec)) {
        throw new DeterministicJobError(extensionTooShortMessage(newSec, ranAddedSec))
      }
      extensionPath = await cutNativeExtension(generatedPath, cutStartSec, stitchDir, { sound: true })
      extensionSec = newSec
    }
    if (extensionTooShort(extensionSec, extSeconds)) {
      throw new DeterministicJobError(extensionTooShortMessage(extensionSec, extSeconds))
    }
    // The preview as before, or its kept original when both clips are 10-bit (decided 2026-11-22).
    const sourcePath = await tenBitJoinSource({ sourceUrl, givenPath: srcLocal, extensionPath, dir: stitchDir, keep: !ctx.shouldWatermark })
    // Two 10-bit clips are joined in 10-bit HEVC on an unwatermarked run (decided 2026-11-22).
    const stitched = await stitchExtension({ sourcePath, extensionPath, workDir: stitchDir, ...stitchJoin, keepTenBit: !ctx.shouldWatermark })
    stitchBoundary = stitched.boundary
    await setJobProgress(job, ctx.jobId, 85)

    stitchedVideo = await watermarkLocalVideoAndUpload(
      stitched.outputPath,
      ctx.jobId,
      ctx.jobUserId,
      ctx.shouldWatermark,
    )
  } finally {
    await cleanupWorkDir(stitchDir)
  }
  await setJobProgress(job, ctx.jobId, 100)
  const stitchedR2Url = stitchedVideo.videoUrl

  const stitchedThumbUrl = await generateAndUploadThumbnail(stitchedR2Url, ctx.jobId, ctx.jobUserId)
  // Seedance 2.5 is charged per second sent and added, on the source
  // measured here: a hold made without the source's length (the route's
  // probe failed, so it held the whole 10 s window) settles down to it.
  // Never above the hold. Seedance 2.0 commits its row. A price that cannot
  // be read here (the price table unreachable) commits the hold as made,
  // rather than failing a run whose deliverable is already stored.
  // Muse Video 2.0 (decided 2026-12-20): held for the seconds sent and
  // added, charged for the seconds its answer holds (the new seconds, and the
  // sent clip's when it came back with them, read by the container-overhang
  // rule), never above that hold: an answer longer than the hold covers is
  // charged at the hold, and logged. When the price of the seconds returned
  // cannot be read after the hold's own price was, the run is charged that
  // price (the seconds sent and added, on the source measured here), never
  // above the hold, and the log says so.
  let meteredBaseCredits: number | undefined
  if (isExtendChargedBySecondsSent(provider)) {
    try {
      meteredBaseCredits = await sentChargedExtendBaseCredits({ provider, duration: ranAddedSec, resolution: ranResolution, sourcePictureSec: ranSourcePictureSec })
    } catch (err) {
      console.warn(`[worker] Job ${ctx.jobId}: ${provider} price not read, committing the hold as made:`, err)
    }
    if (meteredBaseCredits !== undefined && returnedClip !== undefined && !isGeminiOmniExtendProvider(provider)) {
      const chargedSec = returnedChargedSec(returnedClip.returnedSec)
      try {
        const returnedBase = await returnedSecondsBaseCredits({ provider, resolution: ranResolution, returnedSec: chargedSec })
        if (returnedBase > meteredBaseCredits) {
          console.error(`[ALERT] extend-video ${ctx.jobId} ${provider}: its answer of ${chargedSec}s comes to ${returnedBase} base credits, more than the ${meteredBaseCredits} its ${ranAddedSec}s added and seconds sent were held for; charged at the hold`)
        }
        meteredBaseCredits = Math.min(meteredBaseCredits, returnedBase)
      } catch (err) {
        console.warn(`[worker] Job ${ctx.jobId}: ${provider} price of the ${chargedSec}s returned not read, charged for the ${ranAddedSec}s added and the seconds sent (${meteredBaseCredits} base credits, never above the hold):`, err)
      }
    }
  }
  // What KIE bills a Seedance 2.5 Flash extension, recorded as the job's
  // provider cost: Flash's reference-video rate over the seconds sent and
  // the seconds added. A result with no cost of its own (a relayed run)
  // keeps it. Seedance 2.5 Extend still records the adapter's figure.
  // Gemini Omni Flash 1.2's fal bill, by the rates measured on its
  // endpoint (the queue client does not surface fal's billable units):
  // the seconds added at its resolution, the clip sent, its thinking.
  // Muse Video 2.0: KIE bills the seconds it returns, the sent clip's too when
  // it comes back with them (decided 2026-12-20), so a cost the task's record
  // does not state is the returned picture's seconds at its rate, never the
  // seconds asked. A relayed result has no provider cost of its own (`cost:
  // null`, the far end billed the run) and keeps none, as Seedance 2.5
  // Flash's does; a resumed task whose record states no bill (also `cost:
  // null`, but KIE's own task) is still worked out.
  const relayedWithoutCost = gen.relayJobId !== undefined && typeof gen.cost !== "number"
  const museReturnedCost = genModel === "muse-video-2" && !relayedWithoutCost && gen.costBasis !== "provider_bill" && returnedClip?.returnedSec !== undefined
    ? museVideo2CostUsd(returnedChargedSec(returnedClip.returnedSec))
    : undefined
  const providerCost = laneProviderCost(gen, () => genModel === "seedance-2-5-flash" && typeof gen.cost === "number"
    ? seedance25FlashCostUsd({ resolution: genResolution, hasVideoRef: true, inputSec: sentSec, outputSec: extSeconds })
    : recipe.transport === "fal"
      ? falGeminiOmniExtendCostUsd({ resolution: ranResolution, sentSec: sentPictureSec ?? sentSec, addedSec: ranAddedSec })
      : museReturnedCost ?? gen.cost ?? null)
  const { ok: seedanceOk } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "extend-video",
    ...(meteredBaseCredits !== undefined ? { meteredBaseCredits } : {}),
    // A routed run records the supplier its plugin names (`withRouteProvider`),
    // as a routed generation does, and carries `routedVia` to the completion
    // funnel; any other run records the extend's own provider id, as before.
    result: withRouteProvider({
      url: stitchedR2Url,
      cost: providerCost,
      // Muse Video 2.0's recorded cost says where it came from: the task's own
      // bill (a resumed run's poll states it too), else the returned seconds.
      ...(genModel === "muse-video-2" && !routed
        ? museReturnedCost !== undefined ? { costBasis: "formula" as const } : gen.costBasis !== undefined ? { costBasis: gen.costBasis } : {}
        : {}),
      providerUsed: provider,
      ...(routed ? { routedVia: gen.routedVia } : {}),
      // Same rebuilt-literal carry as lip-sync (:868) and video-upscale
      // (:1060), same reason: `gen` IS the RouteResult from the capability
      // router, and on a keyless connected install the chain is
      // [nodaro] — both seedance-2 models are in the cloud provider's
      // image-to-video list. Dropping the pair here left jobs.relay_job_id /
      // relay_credits NULL for a generation the far end really reserved
      // credits for: a self-host settling on relay_credits billed it at zero,
      // and the row carried no provenance for support to follow.
      ...(gen.relayJobId && { relayJobId: gen.relayJobId, relayCredits: gen.relayCredits ?? null }),
    }),
    video: stitchedVideo,
    extraOutputData: {
      thumbnailUrl: stitchedThumbUrl,
      // Gemini Omni Flash 1.2: the tier the new seconds were generated and
      // charged at (never above the source's, decided 2026-11-17).
      ...(isGeminiOmniExtendProvider(provider) ? { resolution: ranResolution } : {}),
      // Raw (unstitched) extension clip — provenance/debug, AND the mov
      // the next extension in this chain cuts its reference from (on a
      // watermarked run in jobs.server_output only, above; on a routed run
      // only our own copy).
      ...(rawExtensionUrl !== undefined ? { rawExtensionUrl } : {}),
      // Where the stitch actually cut (smart-cut decision + PSNR), in the
      // shape combineVideos reported it: one boundary, its fields in its order.
      smartCuts: [{
        boundary: 0,
        prevClipEndTrimFrames: stitchBoundary.trimEndFrames,
        nextClipStartTrimFrames: stitchBoundary.trimStartFrames,
        psnrDb: stitchBoundary.psnrDb,
        matched: stitchBoundary.matched,
        searchedPrevFrames: stitchBoundary.searchedPrevFrames,
        searchedNextFrames: stitchBoundary.searchedNextFrames,
      }],
    },
  })
  if (seedanceOk) {
    console.log(
      `[worker] Job ${ctx.jobId} completed: ${stitchedR2Url} (provider: ${provider}, cost: $${gen.cost?.toFixed(6) ?? "N/A"})`,
    )
  }
}

/**
 * A followed tail recipe picked again with the provider task an earlier
 * attempt stored (decided 2026-12-10): never sent again. The task is polled
 * for the run's own budget, then the source is fetched again and the run
 * finishes as a sent one does (`finishTailExtension`), from what the run kept
 * on its job before the send (`lib/extend-sent-task.ts`). A task the provider
 * failed is taken off the job, so the retry sends afresh, as a failed send's
 * retry does, except on a job the reconcile queued again only to finish its
 * task, which has nothing to send from: its retries read the same failure and
 * it fails, refunded.
 */
async function resumeTailExtension(job: ExtendJob, ctx: ExtendCtx, provider: TailProvider, taskId: string): Promise<void> {
  const record = await resumeExtendTask(ctx.jobId, taskId)
  // Written before the send, so never missing beside a stored task: a job
  // that holds one without it is not finished from a guess.
  if (!record || record.provider !== provider) throw new DeterministicJobError(`Extend: job ${ctx.jobId} holds task ${taskId} without what its run needs to finish it`)
  console.log(`[worker] extend-video ${ctx.jobId} (provider: ${provider}) resumes task ${taskId}`)
  await setJobProgress(job, ctx.jobId, 10)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 75 })
  let polled: { url: string; cost: number | null; costBasis?: ProviderCostBasis }
  try {
    polled = await pollExtendTask(taskId, record)
  } catch (err) {
    if (isUpstreamKieFailure(err) && !extendResumeOnly(job.data)) await forgetExtendTask(ctx.jobId, taskId)
    throw err
  } finally {
    ramp.stop()
  }
  const prepDir = await createWorkDir("extend-prep")
  const copies: { rawCopyUrl?: string } = {}
  try {
    const srcLocal = join(prepDir, "source.mp4")
    await downloadFile(record.sourceUrl, srcLocal)
    await finishTailExtension(job, ctx, {
      provider,
      genModel: record.genModel,
      sourceUrl: record.sourceUrl,
      srcLocal,
      extSeconds: record.addedSec,
      sentSec: record.sentSec,
      genResolution: record.resolution,
      ranResolution: record.resolution,
      ranAddedSec: record.addedSec,
      ranSourcePictureSec: record.pictureSec,
    }, polled, copies)
  } catch (err) {
    await discardFailedRunCopies(ctx.jobId, ctx.jobUserId, [copies.rawCopyUrl])
    throw err
  } finally {
    await cleanupWorkDir(prepDir)
  }
}

const handleExtendVideo: HandlerFn = async function handleExtendVideo(job, ctx) {
  const d = job.data as Record<string, unknown>
  // A retired id runs as the provider it became (`seedance-2-extend` → `seedance-2-5-extend`).
  const provider = canonicalVideoProvider(d.provider as string)

  // ─── LTX 2.3 Pro extend ────────────────────────────────────────────────
  // Synchronous `replicate.wait()` — the prediction id is persisted on the
  // job row by makeOnTaskCreated so the 20-min reconcile cron acts as a
  // safety net if the worker process dies mid-wait.
  if (provider === "ltx-2.3-pro") {
    console.log(`[worker] extend-video ${ctx.jobId} (provider: ltx-2.3-pro)`)
    await setJobProgress(job, ctx.jobId, 5)
    const ltxExtendRamp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 85 })
    let ltxExtendResult
    try {
      ltxExtendResult = await runLtxExtend({
        variant: "ltx-2.3-pro",
        video: d.video as string,
        // The seconds the run was priced for — the route and the workflow run
        // already send this reading; repeating it here keeps a hand-queued
        // job on the same 1-20 whole seconds.
        duration: ltxExtendDurationSec(d.duration),
        extendMode: (d.extend_mode as "start" | "end" | undefined) ?? "end",
        reconcileOpts: {
          onTaskCreated: makeOnTaskCreated(ctx.jobId, providerKindForVideoModel("ltx-2.3-pro")),
        },
      })
    } finally {
      ltxExtendRamp.stop()
    }
    const ltxExtendStored = await uploadVideoMaybeWatermark(
      ltxExtendResult.videoUrl,
      ctx.jobId,
      ctx.jobUserId,
      ctx.shouldWatermark,
    )
    const ltxExtendR2Url = ltxExtendStored.videoUrl
    await setJobProgress(job, ctx.jobId, 100)
    const ltxExtendThumbUrl = await generateAndUploadThumbnail(
      ltxExtendR2Url,
      ctx.jobId,
      ctx.jobUserId,
    )
    const { ok: ltxExtendOk } = await finalizeJobWithMedia({
      jobId: ctx.jobId,
      jobType: "extend-video",
      result: {
        url: ltxExtendResult.videoUrl,
        cost: ltxExtendResult.cost,
        providerUsed: "ltx-2.3-pro",
        // Priced by output tier, never GPU time — see the main LTX finalize above.
        meteredCost: false,
      },
      video: ltxExtendStored,
      extraOutputData: { thumbnailUrl: ltxExtendThumbUrl },
    })
    if (ltxExtendOk) {
      console.log(
        `[worker] Job ${ctx.jobId} completed: ${ltxExtendR2Url} (provider: ltx-2.3-pro, cost: $${ltxExtendResult.cost?.toFixed(6) ?? "N/A"})`,
      )
    }
    return
  }

  // ─── Tail-recipe stitch extend (Seedance 2.5 / 2.0, Kling 4) ───────────
  // Extends ANY video by URL: generate the continuation on the provider's own
  // model (`TAIL_RECIPES`, lib/extend-recipe.ts) from the source's last
  // seconds as the @video_1 reference, then stitch source+extension into one
  // clip. Seedance 2.5 (the provider guide's recipe): the last 10 s, declared
  // as an extension, no start image, a hard cut at the source's end. Seedance
  // 2.0 (the 2026-07-12 spike's recipe) and Kling 4: the source's LAST FRAME
  // as the first-frame anchor through the i2v transport, with the recipe's
  // prompt, then a smart stitch (PSNR boundary matching; the fixed trims are
  // the no-match fallback).
  if (isTailRecipeProvider(provider)) {
    // A followed recipe picked again with the provider task it stored (the
    // worker hands it over, `isFollowedExtendTaskRow`): resumed from that task
    // — polled, stitched and delivered — and never sent again (decided
    // 2026-12-10). A routed run's task (the route's kind) re-attaches through
    // its send below instead, as before.
    if (ctx.providerTask && EXTEND_TASK_KINDS.has(ctx.providerTask.kind ?? "") && extendResumesProviderTask(provider)) {
      return resumeTailExtension(job, ctx, provider, ctx.providerTask.id)
    }
    // A job queued again only to finish its task carries no request to send:
    // final, refunded in full (the same on every attempt).
    if (extendResumeOnly(job.data)) throw new DeterministicJobError(`Extend: job ${ctx.jobId} was queued to finish its task, and holds none`)
    const recipe = TAIL_RECIPES[provider]
    const { video: sourceUrl, prompt: userPrompt, duration, resolution, generateAudio, referenceImageUrls } = job.data as {
      jobId: string
      video: string
      prompt: string
      duration?: number
      resolution?: string
      generateAudio?: boolean
      /** Route-assembled user refs (anchor-budgeted) — seats @image_1…N. */
      referenceImageUrls?: string[]
    }
    // Seedance 2.5 / 2.5 Flash, Gemini Omni Flash 1.2: the source length its
    // hold was priced on, when the route or the workflow run measured it
    // (`seedanceExtendHeldSourceSec`).
    const heldSourceSec = isExtendChargedBySecondsSent(provider) ? seedanceExtendHeldSourceSec(job.data as Record<string, unknown>) : undefined
    console.log(`[worker] extend-video ${ctx.jobId} (provider: ${provider})`)
    // A recipe generated on fal (Gemini Omni Flash 1.2) needs fal's key: an
    // install without one is refused here, before the source is fetched, with
    // the missing-key sentence every fal lane uses (no relay route covers it).
    if (recipe.transport === "fal") requireProviderKey(config.FAL_KEY, "FAL_KEY", undefined, GEMINI_OMNI_EXTEND_KEY_COVERAGE)

    // The job's provider picks the model the continuation is generated on;
    // the credit id is the provider's own row (`tailExtendCreditId`), so
    // reserve and generation can't diverge.
    const genModel = recipe.genModel
    // The seconds the run is priced for — the funnel the credit id reads
    // (the provider's catalog default when unset) — held in the recipe's
    // window (Seedance 2.0: 4–15s, Seedance 2.5: 4–30s, Kling 4: 3–30s): what
    // the route queued.
    const extSeconds = tailRecipeSeconds(provider, duration)

    // The extension must match the SOURCE's shape or the stitch crops it
    // (`stitchExtension` scales it to cover the source's frame).
    // seedance-2 natively accepts aspect_ratio "adaptive" (adopts the
    // reference video's ratio — live-verified: 720×1280 ref → 496×864 out),
    // so this resolves without a probe round-trip; providers without a
    // native token would ffprobe + snap to the closest catalog ratio.
    // fal's extend takes no aspect ratio: it keeps the clip's own 16:9 or 9:16.
    const aspectRatio = recipe.transport === "fal" ? undefined : await resolveSourceMatchedAspect(genModel, sourceUrl)

    await setJobProgress(job, ctx.jobId, 5)

    // The @video_1 reference is the source's last `recipe.tailSec` seconds (a
    // source with less picture sends all of it, `tailCutSec`, down to the
    // model's shortest reference, `recipe.minSourceSec`), measured from the
    // PICTURE's end (the sound may run past the last frame). Seedance 2.0
    // (spike-validated 2026-07-12; Kling 4 alike, with a 3 s tail): a 2 s
    // tail, and the source's LAST FRAME anchors the extension as its first frame (i2v
    // transport), so the continuation starts pixel-adjacent to the boundary
    // and the smart-stitch reliably finds+drops the duplicate. Seedance 2.5
    // (the provider guide's recipe, decided 2026-11-12): a 10 s tail declared
    // as an extension, no start image — the model continues the clip it
    // watched with new footage only.
    //
    // On 2.5, a source that is a previous 2.5 extension of ours, its raw mov
    // kept: the reference is that mov's last seconds instead
    // (`cutChainedMovTail`), in its own container, pixel format and PCM — the
    // tail cut here is re-encoded to 4:2:0, which throws away exactly the
    // colour fidelity `output_format: "mov"` was requested for. Nothing found
    // (a foreign source, a first extension, an mp4 chain), a mov shorter than
    // the seconds sent (it cannot stand in for the source's last seconds) or a
    // failed cut (the source's clip already expired, say) falls back to the
    // tail, the transport that works today.
    //
    // The source's local copy is the stitch's source too, so the prep folder
    // stays until the stitch has read it, and is removed on every way out
    // (the `finally` below).
    const prepDir = await createWorkDir("extend-prep")
    // The raw copy below is named only in a COMPLETED job's output, which is
    // how expiry finds a job's files: a run that fails after it discards it
    // on the way out (`discardFailedRunCopies`), or it would stay in storage,
    // on the user's quota, for good.
    const copies: { rawCopyUrl?: string } = {}
    try {
      const srcLocal = join(prepDir, "source.mp4")
      // The url the run named, as it always was: the tail sent to the model and
      // every check read it. Only a 10-bit join reads the source's kept original
      // (`tenBitJoinSource`, below).
      await downloadFile(sourceUrl, srcLocal)
      // A source whose picture is shorter than the provider floor
      // (`recipe.minSourceSec`, the floor the route refuses at) yields a tail
      // KIE will 400-reject after ~90s of queueing — fail fast with a clear
      // message.
      const srcProbe = await probeVideoSource(srcLocal)
      // The source's length as this run reads it: its picture as downloaded —
      // on Seedance 2.5, at most the length its hold was priced on, so a link
      // that answered the hold's probe with a shorter file than it serves now
      // is sent (and charged) only what was held. A held length is measured
      // the same way (the picture's), so on a stable link the two agree.
      const measuredSec = srcProbe.videoDurationSeconds ?? srcProbe.durationSeconds
      const pictureSec = heldSourceSec === undefined ? measuredSec : Math.min(measuredSec, heldSourceSec)
      if (pictureSec < recipe.minSourceSec) throw new Error(extendSourceTooShortMessage(provider, pictureSec))
      // A shape the engine does not continue (Gemini Omni Flash 1.2: 16:9 or
      // 9:16 only) is refused again here — the route's and the workflow run's
      // probes are best effort — final and refunded in full: the same source
      // is refused on every attempt.
      // The picture's DISPLAY size (its sample aspect ratio applied): an
      // anamorphic clip that plays as 16:9 is taken as 16:9.
      const displaySize = displayVideoSize(srcProbe)
      const shapeProblem = extendSourceAspectProblem(provider, displaySize.width, displaySize.height)
      if (shapeProblem) throw new DeterministicJobError(shapeProblem)
      // Seedance 2.5 Extend at 4K continues only a source that is already 4K
      // (decided 2026-11-25): refused again here, final and refunded in full,
      // for a source the route's or the workflow run's probe could not read.
      const below4k = seedanceExtend4kSourceProblem(provider, resolution, { width: srcProbe.width, height: srcProbe.height })
      if (below4k) throw new DeterministicJobError(below4k)
      // The seconds of the source cut and sent: the recipe's tail, or all of a
      // shorter picture (a Seedance 2.5 run is charged for them, settled below).
      const sentSec = tailCutSec(provider, pictureSec)
      // An HDR, full-range or odd-size source's tail, and so the last frame
      // taken from it below, goes through the stitch's own conversion
      // (`extendTailPicture`): the result shows the source in SDR, limited
      // range, at even sides, so the model continues that picture and the seam
      // matches; any other source's picture is cut as it always was, and so is
      // a chained MOV reference (Seedance's own SDR clip). The cut is admitted
      // at the memory a picture of the source's size needs (above 1080p, more
      // than the default; 4K when its size is not read).
      // A model that takes reference videos only at some sizes and frame rates
      // (Seedance 2.5 Flash) gets the tail fitted to them by the provider's
      // reference-video re-encode, as every reference video it is sent.
      const tailPicture = extendTailPicture(await probeMatched(srcLocal))
      // Gemini Omni Flash 1.2 reads the stored size as the shape: an
      // anamorphic source (taken by the shape it plays at) is sent with
      // square pixels at that shape. Every other engine's cut is as it was.
      const squarePixels = isGeminiOmniExtendProvider(provider) && srcProbe.sampleAspectRatio !== undefined ? SQUARE_PIXEL_PICTURE_FILTER : undefined
      const tailFilter = [tailPicture.pictureFilter, squarePixels].filter((f): f is string => !!f).join(",")
      const tailPath = await extractTailToFile(srcLocal, sentSec, { measureFrom: "picture", ...tailPicture, ...(tailFilter ? { pictureFilter: tailFilter } : {}) })
      // Generation inputs only, never the deliverable: the tail, the frame and
      // a chained cut go to the job's scratch folder (`lib/job-scratch.ts`),
      // emptied when the job ends, and count against no one's quota.
      const tailUrl = await uploadJobScratchFile(tailPath, "extend-tail", "mp4", "video/mp4", ctx.jobId)
      // The opening image of an anchored recipe (Seedance 2.0, Kling 4): the
      // last frame of the tail IS the source's last frame; the tail is already
      // on R2, so the frame-exact extractor can read it directly. Seedance 2.5
      // sends none.
      let lastFrameUrl: string | undefined
      if (recipe.startImage) {
        const frame = await extractFrame({ videoUrl: tailUrl, mode: "last" })
        lastFrameUrl = await uploadJobScratchFile(frame.imagePath, "extend-last-frame", "png", "image/png", ctx.jobId)
        await cleanupWorkDir(dirname(frame.imagePath))
      }
      let chainTailUrl: string | undefined
      // MOV chaining is the recipe's (`movChain`: Seedance 2.5 only; Flash renders MP4 only).
      const chainedMovUrl = recipe.movChain === true ? await findChainedMovReference(sourceUrl, ctx.jobUserId) : undefined
      if (chainedMovUrl) {
        try {
          const cutPath = await cutChainedMovTail(chainedMovUrl, sentSec, prepDir, { coverSec: sentSec, ceilingMs: extendClipDownloadMaxMs(tailExtendResolution(provider, resolution)) })
          chainTailUrl = await uploadJobScratchFile(cutPath, "extend-chain-tail", "mov", "video/quicktime", ctx.jobId)
        } catch (err) {
          console.warn(`[worker] Job ${ctx.jobId}: chained mov cut failed, extending from the tail:`, err)
        }
      }
      await setJobProgress(job, ctx.jobId, 10)

      const kiePrompt = recipe.prompt(userPrompt, extSeconds)
      const referenceVideoUrl = chainTailUrl ?? tailUrl
      // `mp4` is KIE's default and is sent as no field at all, so the mp4
      // payload stays byte-identical to today.
      const outputFormat = recipe.movChain === true ? seedance25OutputFormat() : "mp4"
      // The resolution the run was priced at (`tailExtendResolution`, the
      // credit id's own reading): one the model offers, else 720p — a job
      // naming any other can never render above the row it reserved.
      // Gemini Omni Flash 1.2 (decided 2026-11-17): never above the SOURCE's
      // tier, since the delivered clip keeps the source's size
      // (`geminiOmniExtendResolution`); it settles at the tier that ran.
      const genResolution = isGeminiOmniExtendProvider(provider)
        ? geminiOmniExtendResolution(resolution, displaySize)
        : tailExtendResolution(provider, resolution)
      // The seconds of the tail actually sent, as measured on the cut (Gemini
      // Omni Flash 1.2's cut point and its recorded provider cost).
      let sentPictureSec: number | undefined
      // What the run that made the clip was sent: this attempt's values, or,
      // for a request a retry picks up, the ones kept with its id.
      let ranResolution = genResolution
      let ranAddedSec = extSeconds
      let ranSourcePictureSec = pictureSec

      // A recipe generated through its model's own send stores the provider's
      // task on the job as soon as the provider returns it (decided
      // 2026-12-10), so a worker that dies after the send leaves a job its
      // re-pick finishes from that task (`resumeTailExtension`: polled,
      // stitched, delivered), never sent again. The task's result is the RAW
      // extension, not the deliverable, so what the rest of the run needs is
      // kept on the job first (`keepExtendSentRecord`), and every reader of
      // the task finishes it through this handler, never through a generic
      // recovery that would deliver it unstitched (lib/extend-sent-task.ts).
      // A record that could not be kept passes no hook: the run goes on as
      // before, and a re-pick sends again. Gemini Omni Flash 1.2 (fal) keeps
      // its request on the queue entry instead (below).
      // The task is stored under its model's own kind at the resolution and
      // seconds sent (the extend recipe keeps the set length), the kind its
      // poll and the reconcile's thresholds read; a kind the extend's readers
      // do not know (`EXTEND_TASK_KINDS`) stores nothing, so no task of this
      // lane can reach a recovery that would deliver it unstitched.
      // Only where `EXTEND_VIDEO_STORES_TASK` is on (off by default: the
      // readers ship first, the writers are turned on after them): off, no
      // record is read or written and the send passes no hook, as before.
      let sentTaskId: string | undefined
      const taskKind = providerKindForVideoModel(genModel, { resolution: genResolution, duration: extSeconds })
      // The record keeps the text this job's pickup judged (`queuedPromptText`), for a requeue's pickup to judge the same.
      const queuedPrompt = queuedPromptText(job.data as Record<string, unknown>)
      const storesTask = extendVideoStoresTaskOn() && extendResumesProviderTask(provider) && EXTEND_TASK_KINDS.has(taskKind) && await keepExtendSentRecord(ctx.jobId, {
        provider, genModel, sourceUrl, pictureSec, sentSec, addedSec: extSeconds, resolution: genResolution,
        ...(typeof queuedPrompt === "string" && queuedPrompt.length > 0 ? { prompt: queuedPrompt } : {}),
      })
      const taskHook = storesTask ? { onTaskCreated: extendTaskHook(ctx.jobId, taskKind, (id) => { sentTaskId = id }) } : {}

      const seedanceRamp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 75 })
      let gen: TailExtensionClip
      try {
        if (recipe.transport === "fal") {
          // Gemini Omni Flash 1.2 on fal (no reconcile hook: its result is the raw clip too): the
          // tail as the clip to continue, the prompt as written, the seconds
          // and the resolution the run is priced at. fal returns the tail with
          // the new seconds after it; the cut below keeps the new seconds.
          // A retry of this job polls the request it already submitted (its
          // id kept on the job right after submit), never starting a second
          // billed generation. Only a request fal answered as failed
          // (`requestEnded`) is forgotten, so its retry submits a new one; a
          // poll that got no answer or ran out keeps it, and is polled again.
          const prior = geminiOmniExtendSentRequestOf(job.data)
          if (prior) {
            // Cut, settle and record by the run that made the clip, not by
            // this attempt's second reading of the source.
            sentPictureSec = prior.sentPictureSec
            ranResolution = prior.resolution
            ranAddedSec = prior.addedSec
            ranSourcePictureSec = prior.sourcePictureSec
          } else {
            sentPictureSec = pictureSecondsOf(await probeMatchedOrThrow(tailPath))
            if (!sentPictureSec) throw new Error(`Extend: the sent tail of job ${ctx.jobId} has no picture`)
          }
          const sentNow: Omit<GeminiOmniExtendSentRequest, "falRequestId"> = { sentPictureSec, resolution: genResolution, addedSec: extSeconds, sourcePictureSec: pictureSec }
          try {
            const fal = await falGeminiOmniExtend(
              { prompt: kiePrompt, videoUrl: tailUrl, durationSec: extSeconds, resolution: genResolution },
              {
                ...(prior ? { resumeRequestId: prior.falRequestId } : {}),
                // Kept with what was sent, tried up to three times. Best
                // effort after that: a write that keeps failing must not
                // abandon a request fal is already running (the poll goes on;
                // only a retry of this attempt would then submit again).
                onSubmitted: async (falRequestId) => {
                  for (let attempt = 1; ; attempt++) {
                    try {
                      await job.updateData({ ...(job.data as Record<string, unknown>), [GEMINI_OMNI_EXTEND_SENT_REQUEST_KEY]: { falRequestId, ...sentNow } })
                      return
                    } catch (err) {
                      if (attempt >= 3) {
                        console.warn(`[worker] Job ${ctx.jobId}: fal request ${falRequestId} not kept on the job for a retry:`, err)
                        return
                      }
                    }
                  }
                },
              },
            )
            gen = { url: fal.videoUrl, cost: null }
          } catch (err) {
            if (!isDeterministicJobError(err) && (err as { requestEnded?: unknown } | null)?.requestEnded === true && geminiOmniExtendSentRequestOf(job.data)) {
              // A failed write here must never replace fal's own error.
              try {
                const { [GEMINI_OMNI_EXTEND_SENT_REQUEST_KEY]: _forgotten, ...rest } = job.data as Record<string, unknown>
                await job.updateData(rest)
              } catch (forgetErr) {
                console.warn(`[worker] Job ${ctx.jobId}: the failed fal request was not cleared from the job:`, forgetErr)
              }
            }
            throw err
          }
        } else if (lastFrameUrl !== undefined) {
          gen = await imageToVideo(lastFrameUrl, genModel, kiePrompt, extSeconds, undefined, {
            resolution: genResolution,
            // Seedance's own levers: the sound switch and the user's references
            // (route-assembled; the shared seedance resolver seats them as
            // @image_1…N and appends the last-frame anchor after them, so their
            // prompt ordinals hold). Kling 4.0's sound is always on and its
            // extend takes no references of the user's (the route refuses them).
            ...(isSeedanceExtendProvider(provider)
              ? { generateAudio: generateAudio ?? true, ...(referenceImageUrls?.length ? { referenceImageUrls } : {}) }
              : {}),
            referenceVideoUrls: [referenceVideoUrl],
            aspectRatio,
            ...(outputFormat === "mov" ? { outputFormat } : {}),
          }, { ...taskHook, routeJob: { jobId: ctx.jobId, jobType: "extend-video" } })
        } else {
          // No start image: the reference task type the recipe declares, through
          // the platform's one resolver — `extend` keeps the set length and
          // runs at "adaptive" (the source's own shape), and is sent only when
          // the request has the reference video it needs.
          const task = resolveSeedanceTaskType({
            provider: genModel,
            requested: recipe.referenceTaskType,
            // The recipe declares it: a type the model takes only from Extend
            // Video (HappyWan's `extend`, its catalog `recipeTaskTypes`) counts.
            recipe: true,
            referenceImageCount: referenceImageUrls?.length ?? 0,
            referenceAudioCount: 0,
            referenceVideoSec: [sentSec],
            aspectRatio,
            duration: extSeconds,
          })
          // A model with no "match the input" ratio (Muse Video 2.0, decided
          // 2026-12-20) is sent the source's measured ratio, which the
          // declaration's "adaptive" would otherwise replace with its default.
          const sendAspect = NATIVE_ADAPTIVE_ASPECT[genModel] !== undefined ? task.aspectRatio : (aspectRatio ?? task.aspectRatio)
          gen = await textToVideo(kiePrompt, genModel, task.duration, sendAspect, {
            resolution: genResolution,
            generateAudio: generateAudio ?? true,
            // User references (route-assembled) ride as @image_1…N.
            ...(referenceImageUrls?.length ? { referenceImageUrls } : {}),
            referenceVideoUrls: [referenceVideoUrl],
            aspectRatio: sendAspect,
            ...(task.taskType ? { referenceTaskType: task.taskType } : {}),
            ...(outputFormat === "mov" ? { outputFormat } : {}),
          }, { ...taskHook, routeJob: { jobId: ctx.jobId, jobType: "extend-video" } })
        }
      } catch (err) {
        // A task the provider failed is taken off the job, so the retry sends
        // afresh, as before (a failed task is not billed). A task still
        // running, or a send that never answered, stays for the re-pick.
        if (sentTaskId !== undefined && isUpstreamKieFailure(err)) await forgetExtendTask(ctx.jobId, sentTaskId)
        throw err
      } finally {
        seedanceRamp.stop()
      }

      await finishTailExtension(job, ctx, {
        provider, genModel, sourceUrl, srcLocal, tailPath, extSeconds, sentSec, genResolution,
        sentPictureSec, ranResolution, ranAddedSec, ranSourcePictureSec,
      }, gen, copies)
      return
    } catch (err) {
      await discardFailedRunCopies(ctx.jobId, ctx.jobUserId, [copies.rawCopyUrl])
      throw err
    } finally {
      await cleanupWorkDir(prepDir)
    }
  }

  // ─── Native extend: PixVerse V6 ───────────────────────────────────────
  // Extends ANY video by URL on PixVerse's own extend, which takes the whole
  // source and returns the whole clip: the source, re-rendered at PixVerse's
  // quality (and frame rate), then the new seconds. The deliverable keeps the
  // user's ORIGINAL source: only PixVerse's new seconds are cut from its clip
  // (by time, at the source's picture length — `cutNativeExtension`) and
  // joined to it by the extend stitch, with the same smart cut as the other
  // extends (no trims when it finds no match: the new seconds follow the
  // source's last frame), then the new part's leading repeats dropped (it can
  // open on a brief hold; `dropLeadingRepeats`).
  if (isPixverseExtendProvider(provider)) {
    const { video: sourceUrl, prompt: userPrompt, duration, resolution, generateAudio } = job.data as {
      jobId: string
      video: string
      prompt: string
      duration?: number
      resolution?: string
      generateAudio?: boolean
    }
    // The seconds, quality and sound the run is priced at (the route and the
    // workflow run queue these readings; repeated here so a hand-queued job
    // can never render above the row it reserved).
    const extSeconds = pixverseExtendSeconds(duration)
    const quality = pixverseExtendQuality(resolution)
    const sound = generateAudio !== false
    console.log(`[worker] extend-video ${ctx.jobId} (provider: ${provider}, ${extSeconds}s ${quality}${sound ? " with sound" : ""})`)
    await setJobProgress(job, ctx.jobId, 5)

    // The source's local copy is the stitch's source, and its picture length
    // is where PixVerse's new seconds begin; the folder is removed on every
    // way out (the `finally` below).
    const prepDir = await createWorkDir("extend-prep")
    try {
      const srcLocal = join(prepDir, "source.mp4")
      // The url the run named, as it always was; only a 10-bit join reads its
      // kept original (`tenBitJoinSource`, below).
      await downloadFile(sourceUrl, srcLocal)
      // Measured as the stitch measures a picture (`pictureSecondsOf`). A
      // probe that FAILED (timed out, could not start) says nothing about the
      // source: its plain error is retried. One that read the file and found
      // no picture fails the run now, final and refunded in full: the same
      // file fails the same way on every attempt.
      const sourceSec = pictureSecondsOf(await probeMatchedOrThrow(srcLocal))
      if (!sourceSec) throw new DeterministicJobError("Extend: the source video has no picture to extend")
      await setJobProgress(job, ctx.jobId, 10)

      const pixverseRamp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 75 })
      let gen
      try {
        // NO onTaskCreated on purpose: the KIE task's result is PixVerse's
        // whole clip, NOT the deliverable. Persisting it would let the
        // reconcile cron finalize this job with that clip (the tail recipes
        // store theirs with a reader of their own, lib/extend-sent-task.ts).
        // If the worker dies mid-wait, BullMQ's stalled-job recovery re-runs
        // the handler.
        gen = await runPixverseExtend({ videoUrl: sourceUrl, prompt: userPrompt, durationSec: extSeconds, quality, sound })
      } finally {
        pixverseRamp.stop()
      }

      const stitchDir = await createWorkDir("extend-stitch")
      let stitchedVideo: StoredVideo
      let stitchBoundary: ExtendStitchResult["boundary"]
      // Whether the new part the run delivers has sound (its cut's probe below).
      let newPartHasSound = false
      try {
        const pixversePath = join(stitchDir, "pixverse.mp4")
        await downloadFile(gen.url, pixversePath)
        // PixVerse's new seconds: its clip's picture less the source's. Less
        // than half the seconds the run is billed for (`extensionTooShort`),
        // none at all included, fails the run before anything is cut or
        // encoded: final on this attempt and refunded in full, so neither the
        // source alone nor the source with the short extension is delivered,
        // and no retry generates (and pays for) another. A probe that FAILED
        // throws a plain error, which is retried (`extensionPictureSeconds`).
        const pixverseSec = await extensionPictureSeconds(pixversePath)
        const newSec = pixverseSec === undefined ? undefined : pixverseSec - sourceSec
        // Where the new seconds start on PixVerse's timeline, and whether its
        // clip has sound — logged with the lengths before anything is refused
        // or cut, so a run's log shows where PixVerse's new part began.
        const pixverseProbe = await probeMatched(pixversePath)
        const cutStartSec = nativeExtensionCutStartSec(pixverseProbe, sourceSec)
        const secs = (n: number | undefined): string => (n === undefined ? "none" : `${n.toFixed(3)}s`)
        console.log(
          `[worker] extend-video ${ctx.jobId} PixVerse cut: source ${secs(sourceSec)}, PixVerse clip ${secs(pixverseSec)} ` +
            `(sound: ${pixverseProbe.audioCodec ? "yes" : "no"}), new ${secs(newSec)}, cut from ${secs(cutStartSec)} ` +
            `(picture offset ${secs(pictureStartOffsetSec(pixverseProbe))}), billed ${extSeconds}s`,
        )
        if (extensionTooShort(newSec, extSeconds)) {
          throw new DeterministicJobError(extensionTooShortMessage(newSec, extSeconds))
        }
        // With the sound off the cut keeps no sound, whatever PixVerse returned,
        // and the stitch pads the new seconds with silence.
        const newPartPath = await cutNativeExtension(pixversePath, cutStartSec, stitchDir, { sound })
        // Whether that new part has sound is what a sound-on run is charged by
        // (settled below), so it is read on the cut itself, by a probe that
        // throws when it fails: a probe that could not read the cut says
        // nothing about its sound, so it is a plain error, retried like any
        // transient failure, never a settle at the silent row. A sound-off cut
        // is silent by construction and is not probed.
        if (sound) newPartHasSound = Boolean((await probeMatchedOrThrow(newPartPath)).audioCodec)
        // The stitch keeps the source's size (rounded down to even), frame
        // rate and picture quality, and covers and crops the new part to the
        // source's frame. The join is matched as the other extends' are (8 × 8,
        // no trims without a match), then the new part's leading repeats are
        // dropped and counted in its start trim; a hard cut and a short sound
        // blend at the join. The billed seconds and the short-extension rule
        // above are what PixVerse returned, before any of this.
        const stitched = await stitchExtension({
          // The preview as before, or its kept original when both clips are 10-bit (decided 2026-11-22).
          sourcePath: await tenBitJoinSource({ sourceUrl, givenPath: srcLocal, extensionPath: newPartPath, dir: stitchDir, keep: !ctx.shouldWatermark }),
          extensionPath: newPartPath,
          workDir: stitchDir,
          smartCut: { framesFromPrev: 8, framesFromNext: 8 },
          fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
          audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
          dropLeadingRepeats: true,
          // Two 10-bit clips are joined in 10-bit HEVC on an unwatermarked run (decided 2026-11-22).
          keepTenBit: !ctx.shouldWatermark,
        })
        stitchBoundary = stitched.boundary
        await setJobProgress(job, ctx.jobId, 85)
        stitchedVideo = await watermarkLocalVideoAndUpload(stitched.outputPath, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
      } finally {
        await cleanupWorkDir(stitchDir)
      }
      await setJobProgress(job, ctx.jobId, 100)
      const stitchedR2Url = stitchedVideo.videoUrl

      const stitchedThumbUrl = await generateAndUploadThumbnail(stitchedR2Url, ctx.jobId, ctx.jobUserId)
      // Charged for the sound it delivers: a run whose sound was on (held at
      // the sound row) but whose new part has none delivers silent new
      // seconds, so it settles at the silent row of its seconds and quality;
      // the rest of the hold is refunded at commit. Every other run commits
      // the row it reserved. A silent row that cannot be priced here commits
      // the hold as made, rather than failing a delivered run.
      const silentBaseCredits = sound && !newPartHasSound
        ? await creditIdBaseCredits(pixverseExtendCreditId(extSeconds, quality, false))
        : undefined
      if (silentBaseCredits !== undefined) {
        console.log(`[worker] extend-video ${ctx.jobId}: sound on but PixVerse returned none, settling at the silent row`)
      }
      const { ok: pixverseOk } = await finalizeJobWithMedia({
        jobId: ctx.jobId,
        jobType: "extend-video",
        ...(silentBaseCredits !== undefined ? { meteredBaseCredits: silentBaseCredits } : {}),
        result: { url: stitchedR2Url, cost: null, providerUsed: provider },
        video: stitchedVideo,
        extraOutputData: {
          thumbnailUrl: stitchedThumbUrl,
          // PixVerse's whole clip (KIE's own URL) — provenance/debug only;
          // never on a watermarked run, whose output names no unwatermarked file.
          ...(ctx.shouldWatermark ? {} : { rawExtensionUrl: gen.url }),
          // Where the stitch cut, in combineVideos' shape: its start trim counts
          // the leading repeats dropped after the cut too.
          smartCuts: [{
            boundary: 0,
            prevClipEndTrimFrames: stitchBoundary.trimEndFrames,
            nextClipStartTrimFrames: stitchBoundary.trimStartFrames,
            psnrDb: stitchBoundary.psnrDb,
            matched: stitchBoundary.matched,
            searchedPrevFrames: stitchBoundary.searchedPrevFrames,
            searchedNextFrames: stitchBoundary.searchedNextFrames,
          }],
        },
      })
      if (pixverseOk) console.log(`[worker] Job ${ctx.jobId} completed: ${stitchedR2Url} (provider: ${provider})`)
      return
    } finally {
      await cleanupWorkDir(prepDir)
    }
  }

  // ─── Native extend: Grok (its own clips only) ─────────────────────────
  // Grok extends one of its OWN clips by the source's task (checked, before
  // the reservation, by the route or the workflow run: the task id it matched,
  // the source's picture length and resolution ride on the job). It returns
  // the source — its own render of it — with the new seconds joined on, and
  // that clip IS the deliverable, stored as it is: nothing of the user's is
  // cut, stitched or re-encoded here (the shared upload re-encodes it only to
  // add the free-tier watermark, or when its codec is not browser-safe). Its new seconds are what it returns
  // beyond the source's picture; under half the billed seconds fails the run
  // (`extensionTooShort`), final and refunded in full, before anything is
  // stored.
  if (isGrokExtendProvider(provider)) {
    const d = job.data as { kieTaskId?: string; prompt: string; duration?: number | string; resolution?: string; sourceSec?: number }
    // The seconds the run is priced at (6 or 10; the route and the workflow
    // run queue this reading; repeated so a hand-queued job holds to it).
    const extSeconds = grokExtendSeconds(d.duration) as GrokExtendSeconds
    // The checked source. A job queued without it (none is, today) is checked
    // here by the same rule, and fails — refunded — on a source Grok cannot
    // extend, the same on every attempt.
    let source: Extract<GrokExtendSource, { ok: true }>
    if (typeof d.sourceSec === "number" && Number.isFinite(d.sourceSec) && d.sourceSec > 0 && typeof d.kieTaskId === "string" && (d.resolution === "480p" || d.resolution === "720p")) {
      source = { ok: true, sourceSec: d.sourceSec, resolution: d.resolution, taskId: d.kieTaskId.trim() }
    } else {
      const checked = await resolveGrokExtendSource({ taskId: d.kieTaskId ?? "", userId: ctx.jobUserId ?? "" })
      if (!checked.ok) throw new DeterministicJobError(checked.message)
      source = checked
    }
    console.log(`[worker] extend-video ${ctx.jobId} (provider: ${provider}, ${extSeconds}s from a ${source.resolution} source of ${source.sourceSec.toFixed(3)}s)`)
    await setJobProgress(job, ctx.jobId, 5)

    const grokRamp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 75 })
    let gen
    try {
      // Its task IS persisted (as VEO's extend): the task's result is the
      // deliverable as it is, so a reconcile finalize after a worker death
      // delivers the same clip. The source's resolution is named to the
      // egress seam: the body carries none (Grok bills at the source's).
      gen = await runGrokExtend(
        { taskId: source.taskId, prompt: d.prompt, extendAtSec: source.sourceSec, extendSec: extSeconds, sourceResolution: source.resolution },
        { onTaskCreated: makeOnTaskCreated(ctx.jobId, providerKindForVideoModel(provider)), dimensions: { resolution: source.resolution } },
      )
    } finally {
      grokRamp.stop()
    }

    // Grok's clip is measured, then stored as it is (the same file); the
    // folder is removed on every way out.
    const workDir = await createWorkDir("extend-grok")
    let storedVideo: StoredVideo
    try {
      const grokPath = join(workDir, "grok.mp4")
      await downloadFile(gen.url, grokPath)
      // Grok's new seconds: its clip's picture less the source's. A probe that
      // FAILED throws a plain error, which is retried (`extensionPictureSeconds`).
      const grokSec = await extensionPictureSeconds(grokPath)
      const newSec = grokSec === undefined ? undefined : grokSec - source.sourceSec
      const secs = (n: number | undefined): string => (n === undefined ? "none" : `${n.toFixed(3)}s`)
      console.log(`[worker] extend-video ${ctx.jobId} Grok clip ${secs(grokSec)}: source ${secs(source.sourceSec)}, new ${secs(newSec)}, billed ${extSeconds}s`)
      if (extensionTooShort(newSec, extSeconds)) {
        throw new DeterministicJobError(extensionTooShortMessage(newSec, extSeconds))
      }
      await setJobProgress(job, ctx.jobId, 85)
      storedVideo = await watermarkLocalVideoAndUpload(grokPath, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
    } finally {
      await cleanupWorkDir(workDir)
    }
    const r2Url = storedVideo.videoUrl
    await setJobProgress(job, ctx.jobId, 100)

    const grokThumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)
    const { ok: grokOk } = await finalizeJobWithMedia({
      jobId: ctx.jobId,
      jobType: "extend-video",
      // Recorded as a grok-extend run with the extension's own task: never a
      // Grok Imagine source, so it is never taken as one to extend again (KIE
      // extends only a text- or image-to-video task). No task on its output
      // for a node after it to extend.
      result: { url: gen.url, cost: gen.cost, costBasis: gen.costBasis, providerUsed: provider, kieTaskId: gen.kieTaskId, ...(gen.providerMs !== undefined ? { providerMs: gen.providerMs } : {}) },
      video: storedVideo,
      extraOutputData: { thumbnailUrl: grokThumbUrl },
    })
    if (grokOk) console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${provider})`)
    return
  }

  const { kieTaskId, prompt, model, seeds, quality } = job.data as {
    jobId: string
    kieTaskId: string
    prompt: string
    provider: "veo-extend" | "runway-extend"
    // VEO's tier: Lite, or (a job queued before the move) a retired tier that runs as Lite.
    model?: string
    seeds?: number
    quality?: "720p" | "1080p"
  }
  console.log(`[worker] extend-video ${ctx.jobId} (provider: ${provider})`)

  // Both extend providers run a long KIE task — wrap in a ramp so the
  // widget bar moves while we wait.
  const extendKind: ProviderKind = provider === "veo-extend" ? "kie-veo" : "kie-runway"
  const extendOnTaskCreated = makeOnTaskCreated(ctx.jobId, extendKind)
  const extendResult = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    async (): Promise<{ url: string; taskId: string | undefined }> => {
      if (provider === "veo-extend") {
        const { resultJson, taskId } = await runVeoExtendTask(kieTaskId, prompt, veoExtendTier(model), seeds, { onTaskCreated: extendOnTaskCreated })
        const url = resultJson.resultUrls?.[0]
        if (!url) throw new Error("VEO extend succeeded but no URL found")
        return { url, taskId }
      } else {
        const { resultJson, taskId } = await runRunwayExtendTask(kieTaskId, prompt, quality ?? "720p", { onTaskCreated: extendOnTaskCreated })
        const url = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
        if (!url) throw new Error("Runway extend succeeded but no URL found")
        return { url, taskId }
      }
    },
  )
  const videoUrl: string = extendResult.url
  const newTaskId: string | undefined = extendResult.taskId
  await setJobProgress(job, ctx.jobId, 50)

  const storedVideo = await uploadVideoMaybeWatermark(videoUrl, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "extend-video",
    result: { url: videoUrl, cost: null, providerUsed: provider },
    video: storedVideo,
    extraOutputData: {
      thumbnailUrl: thumbUrl,
      ...(newTaskId && { kieTaskId: newTaskId }),
    },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${provider})`)
}

const handleVideoRetake: HandlerFn = async function handleVideoRetake(job, ctx) {
  const d = job.data as Record<string, unknown>
  console.log(`[worker] video-retake ${ctx.jobId} (provider: ${VIDEO_RETAKE_MODEL})`)
  // Best-effort progress nudge so the widget bar moves while the long
  // Replicate wait blocks. The 20-min reconcile cron is the safety net
  // if this worker dies mid-wait — the prediction id is persisted by
  // makeOnTaskCreated before we begin waiting.
  await setJobProgress(job, ctx.jobId, 5)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 5, cap: 85 })
  let result
  try {
    result = await runLtxRetake({
      variant: VIDEO_RETAKE_MODEL,
      video: d.video as string,
      prompt: (d.prompt as string | undefined) ?? "",
      retakeStartTime: d.retake_start_time as number,
      // The seconds the run was priced for (at least 2) — the route and the
      // workflow run send this same reading.
      retakeDuration: ltxRetakeDurationSec(d.retake_duration),
      retakeMode: d.retake_mode as "replace_audio" | "replace_video" | "replace_audio_and_video",
      resolution: "1080p",
      aspectRatio: (d.aspect_ratio as "16:9" | "9:16" | undefined) ?? "16:9",
      fps: (d.fps as 24 | 25 | 48 | 50 | undefined) ?? 25,
      generateAudio: (d.generate_audio as boolean | undefined) ?? true,
      cameraMotion: (d.camera_motion as
        | "dolly_in" | "dolly_out" | "dolly_left" | "dolly_right"
        | "jib_up" | "jib_down" | "static" | "focus_shift" | "none"
        | undefined) ?? "none",
      reconcileOpts: {
        onTaskCreated: makeOnTaskCreated(ctx.jobId, providerKindForVideoModel("ltx-2.3-pro")),
      },
    })
  } finally {
    ramp.stop()
  }

  const storedVideo = await uploadVideoMaybeWatermark(
    result.videoUrl,
    ctx.jobId,
    ctx.jobUserId,
    ctx.shouldWatermark,
  )
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)
  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "video-retake",
    result: {
      url: result.videoUrl,
      cost: result.cost,
      providerUsed: "ltx-2.3-pro",
    },
    video: storedVideo,
    extraOutputData: { thumbnailUrl: thumbUrl },
  })
  if (ok) {
    console.log(
      `[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ltx-2.3-pro, cost: $${result.cost?.toFixed(6) ?? "N/A"})`,
    )
  }
}

const handleFaceSwap: HandlerFn = async function handleFaceSwap(job, ctx) {
  const { faceImageUrl, videoUrl } = job.data as {
    jobId: string
    faceImageUrl?: string
    videoUrl?: string
  }
  // A missing input fails the same way on every attempt: refuse it now (the
  // worker fails and refunds on this attempt) with a message the user can act
  // on, instead of letting the provider crash on `undefined` three times.
  if (!faceImageUrl?.trim()) {
    throw new DeterministicJobError("Face Swap needs a face image: connect one to its Face input.")
  }
  if (!videoUrl?.trim()) {
    throw new DeterministicJobError("Face Swap needs a video: connect one to its Video input.")
  }
  console.log(`[worker] face-swap ${ctx.jobId}`)

  // A large, transparent or sideways face photo failed the swap model: it is
  // sent as an upright JPEG of a size the model handles.
  const faceToSend = await faceSwapFaceImage(faceImageUrl, ctx.jobId)
  const faceSwapOnTaskCreated = makeOnTaskCreated(ctx.jobId, "replicate-prediction")
  const { videoUrl: outputUrl, cost } = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, () =>
    replicateFaceSwap(faceToSend, videoUrl, { onTaskCreated: faceSwapOnTaskCreated }),
  )
  await setJobProgress(job, ctx.jobId, 50)

  // The swap comes back without sound: put the source clip's audio back on it.
  const storedVideo = await uploadSwapWithSourceAudio(outputUrl, videoUrl, ctx)
  const r2Url = storedVideo.videoUrl
  await setJobProgress(job, ctx.jobId, 100)

  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "video-to-video",
    // `cost` is what Replicate billed for the prediction, recorded as
    // provider_cost. Within the row the run commits its reservation (the least
    // it is charged); past it, what the run cost is charged, collected above
    // the hold (`faceSwapSettle`, decided 2026-11-22).
    result: { url: outputUrl, cost, providerUsed: "roop", ...(await faceSwapSettle(cost)) },
    video: storedVideo,
    extraOutputData: { thumbnailUrl: thumbUrl },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
}

const handleGenerateMask: HandlerFn = async function handleGenerateMask(job, ctx) {
  const { imageUrl, prompt, threshold } = job.data as {
    jobId: string
    imageUrl: string
    prompt: string
    threshold?: number
  }
  console.log(`[worker] generate-mask ${ctx.jobId}: "${prompt}" (threshold: ${threshold ?? 0.3})`)

  // Grounded SAM doesn't expose live progress — wrap in a ramp so the widget
  // bar moves while the segmentation runs.
  const maskOnTaskCreated = makeOnTaskCreated(ctx.jobId, "replicate-prediction")
  const maskOutputUrl = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 80 }, () =>
    runGroundedSam(imageUrl, prompt, threshold ?? 0.3, config.REPLICATE_API_TOKEN, { onTaskCreated: maskOnTaskCreated }),
  )
  await setJobProgress(job, ctx.jobId, 85)

  // Upload the mask PNG to R2. Masks are intermediate artifacts (consumed by a
  // downstream inpainting node), not gallery content — never watermark them or
  // a watermark overlay would corrupt the binary mask.
  // POST-PROVIDER: `maskOutputUrl` is the delivered grounded-sam result — an R2
  // upload failure here is post-delivery, so skip the refund.
  const maskUrl = await runPostProcessing(() => uploadToR2(maskOutputUrl, ctx.jobId, "image", ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)

  // generate-mask outputs a {imageUrl, maskUrl} pair, not the standard single
  // imageUrl. Use markJobCompleted directly here rather than finalize — the
  // dispatch by jobType in finalize would mis-shape the output_data for masks.
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { imageUrl, maskUrl },
    provider: "grounded-sam",
    provider_cost: null,
  })
  if (!ok) return

  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: mask=${maskUrl}`)
}

// ── Voiced video (character-voice orchestration) ─────────────────────────────
// One job, one combined reservation. Two modes, chosen by the model's audio
// capability (the route already gated this via videoModelCanSpeakDialogue):
//   audio_driven (Seedance 2) -> synthesise the dialogue track (direct ElevenLabs
//     TTS for a single voice; direct dialogue on the cast's dialogue model for
//     multi-speaker, any voice mix), feed it as reference audio, model lip-syncs.
//   native_speech (VEO)       -> bake the line during generation, then revoice the
//     baked audio to the primary character voice (keeps the music/SFX bed).
// The voice chain NEVER hard-fails the clip: a synth failure degrades to a plain
// clip and a revoice failure to the clip's own speech, each with a `voiceWarning`;
// if no voice resolves for the mode the plain clip generates. A clip delivered
// without its character voice is not charged for one: finalize takes the audio
// addon off the commit (`voicedAudioAddonRefundCredits`). No provider
// call is registered for reconcile: a worker crash re-runs the whole chain on
// BullMQ retry (credits reserve-once / commit-once; only the provider spend
// repeats), with the 30-min pre-task sync-sweep as the fail+refund backstop. A
// distinct job NAME ("voiced-video") drives handler dispatch; the row keeps
// job_type via the worker CAS, but finalize/asset both key off the passed
// jobType + output_data, so the deliverable is always handled as a video.

// Which lines are voiced, and the total-text cap that trims them (the chosen
// dialogue model's capability sheet), come from `planVoicedDialogue`
// (lib/voiced-dialogue-lines.ts) — the SAME reading the generate-video route
// priced the audio add-on from, never a worker-local copy (a hand-kept cap
// literal here once drifted from the route's). The model is the one the route
// forwarded (`dialogueProvider`), passed back in as given; an unset or unknown
// one reads as v3 dialogue.

/** Whether the Nodaro Cloud connection is what runs `model` here (a community install with no key of its own for it). */
async function isRelayedImageToVideo(model: string): Promise<boolean> {
  const { defaultProviderOf } = await import("../../providers/serving-provider.js")
  return (await defaultProviderOf("image-to-video", model))?.id === "nodaro"
}

/**
 * The clip a voiced run delivers, made as the unvoiced lane makes it: a VEO 4K
 * run's base taken up to 4K, then the loop trim the run asked for.
 */
interface VoicedTake {
  /** Where the clip was delivered (a VEO 4K run's: its 4K file). */
  readonly url: string
  /** The clip on local disk once a step of ours changed it (the loop cut, a sound strip): read in place of `url`; its folder is the handler's to remove. */
  readonly local?: LocalVideo
  /** The loop trim's add-on: charged when the cut ran, off the commit when it failed. */
  readonly loopTrimToCharge: number
  readonly loopTrimToRefund: number
}

/** What a voice laid on a take is merged with: a changed take's local file, the voice cut (or padded) to its picture, so a loop stays one. */
function localTakeMergeArgs(take: VoicedTake): { videoPath?: string; fitAudioToVideo?: true } {
  return take.local ? { videoPath: take.local.path, fitAudioToVideo: true } : {}
}

/**
 * Revoice a generated clip to `voiceId` (extract -> speech-to-speech -> remux), keeping the bed.
 * The sound is read from the clip as the provider delivered it (`spokenUrl`) and laid on `take`'s
 * picture: a 4K copy runs as long, and a loop cut only shortens the end.
 */
async function revoiceClipToR2(
  job: Parameters<HandlerFn>[0],
  ctx: Parameters<HandlerFn>[1],
  spokenUrl: string,
  take: VoicedTake,
  voiceId: string,
): Promise<StoredVideo> {
  const { audioPath, workDir } = await extractAudioTrack(spokenUrl)
  let revoicedR2: string
  try {
    const src = await readFile(audioPath)
    const revoiced = await withProgressRamp(job, ctx.jobId, { start: 55, cap: 80 },
      () => directVoiceChanger(src, voiceId, { removeBackgroundNoise: false }))
    // POST-PROVIDER: speech-to-speech already delivered (billed) — skip refund on R2 fail.
    revoicedR2 = await runPostProcessing(() => uploadBufferToR2(revoiced, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId))
  } finally {
    await cleanupWorkDir(workDir)
  }
  const mergedPath = await mergeVideoAudio({
    videoUrl: take.url,
    ...localTakeMergeArgs(take),
    audioTracks: [{ url: revoicedR2, startTime: 0, volume: 100, sourceType: "audio" }],
    keepOriginalAudio: false,
    // The provider's picture as it is: kept as the original beside its preview.
    keepPicture: true,
  })
  const out = await watermarkLocalVideoAndUpload(mergedPath, `${ctx.jobId}-revoiced`, ctx.jobUserId, ctx.shouldWatermark)
  await cleanupWorkDir(dirname(mergedPath))
  return out
}

/**
 * Mux a ready voice track into a (silent) generated clip, replacing any model
 * audio, then watermark+upload. Used by the audio_driven path: Seedance 2 with
 * `generate_audio:false` outputs a SILENT video (the reference audio only drove
 * lip MOTION), so the synthesised voice must be muxed back in — otherwise
 * `voiceApplied:true` ships a silent clip. Mirrors `revoiceClipToR2`'s tail.
 */
async function mergeVoiceTrackToR2(
  ctx: Parameters<HandlerFn>[1],
  take: VoicedTake,
  audioUrl: string,
): Promise<StoredVideo> {
  // The provider's picture as it is: kept as the original beside its preview.
  const mergedPath = await mergeVideoAudio({ ...draftAudioMuxMergeArgs(take.url, voiceTrackMuxRecipe(audioUrl)), keepPicture: true, ...localTakeMergeArgs(take) })
  const out = await watermarkLocalVideoAndUpload(mergedPath, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
  await cleanupWorkDir(dirname(mergedPath))
  return out
}

/**
 * Synthesise the resolved dialogue into ONE reference-audio track (R2 URL) for the
 * audio_driven (Seedance) path. Genuine multi-speaker goes through the direct
 * ElevenLabs dialogue API in ONE call, on the cast's dialogue model — the one the
 * route chose and reserved (`dialogueProvider`: v3 dialogue unless every voice
 * names a speech model with one shared dialogue twin; a job enqueued before the
 * model travelled with it runs v3 dialogue). Per-line voice resolution means ANY
 * voice mix works (premade names, library UUIDs, clones); the old KIE proxy's
 * premade-names-only limit (and its degrade-to-primary-voice fallback) is gone
 * with the proxy itself. A single voice stays on direct TTS: it honours the
 * voice's own `ttsProvider` (turbo/multilingual/v3/v4).
 */
/** The `jobs.output_data` key a voiced run keeps its synthesised track under until it completes (a re-pick reuses it). */
const VOICED_TRACK_CHECKPOINT_KEY = "voicedTrackUrl"

/** The voiced track this job already made (an earlier attempt), or undefined. A read that fails makes none (it is made again). */
async function savedVoicedTrack(jobId: string): Promise<string | undefined> {
  try {
    const { data } = await supabase.from("jobs").select("output_data").eq("id", jobId).maybeSingle()
    const url = ((data as { output_data?: Record<string, unknown> | null } | null)?.output_data ?? {})[VOICED_TRACK_CHECKPOINT_KEY]
    return typeof url === "string" && url.length > 0 ? url : undefined
  } catch {
    return undefined
  }
}

/** Saves the synthesised track on the live row (merge onto its output_data; best effort). */
async function saveVoicedTrack(jobId: string, url: string): Promise<void> {
  try {
    const { data, error } = await supabase.from("jobs").select("output_data").eq("id", jobId).maybeSingle()
    if (error) return
    const existing = ((data as { output_data?: Record<string, unknown> | null } | null)?.output_data) ?? {}
    await supabase.from("jobs").update({ output_data: { ...existing, [VOICED_TRACK_CHECKPOINT_KEY]: url } }).eq("id", jobId).in("status", ["pending", "processing"])
  } catch {
    // A re-pick then makes it again.
  }
}

async function synthesizeDialogueTrack(
  ctx: Parameters<HandlerFn>[1],
  resolved: ResolvedDialogueVoiceLine[],
  voices: readonly CharacterVoiceSpec[],
  languageCode: string | undefined,
  dialogueProvider: string | undefined,
): Promise<string> {
  const distinctVoices = new Set(resolved.map((r) => r.voice))
  if (distinctVoices.size > 1) {
    // Genuine multi-speaker, any voice mix → direct dialogue (one call) on the
    // model the route reserved; `dialogueProviderOf` is the funnel's own
    // default rule, spelled here so the egress key and the bill agree.
    // Audio only: the per-shot split by the model's timings is its own later
    // design (spec phase 4); the transcript is not read here.
    const { audio: buf } = await directElevenLabsDialogue(
      resolved.map((r) => ({ text: r.text, voice: r.voice })),
      { provider: dialogueProviderOf(dialogueProvider), ...(languageCode ? { languageCode } : {}) },
    )
    return runPostProcessing(() =>
      uploadBufferToR2(buf, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId),
    )
  }
  // Single voice → direct ElevenLabs TTS (supports library/custom by id;
  // premade names resolve too). Honour the voice's ttsProvider.
  // (A Gemini model, which speaks only its own named voices, is not offered on this lane: voicedSpeechProvider.)
  const ttsProvider = voicedSpeechProvider(voices[0]?.ttsProvider)
  const joined = resolved.map((r) => r.text).join(" ")
  const processed = ttsSupportsAudioTags(ttsProvider) ? joined : stripAudioTags(joined)
  const buf = await directElevenLabsTTS(processed, resolved[0]!.voice, ttsProvider, {
    allowDefaultVoiceFallback: true,
  })
  return runPostProcessing(() =>
    uploadBufferToR2(buf, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId),
  )
}

const handleVoicedVideo: HandlerFn = async function handleVoicedVideo(job, ctx) {
  // A retired video model (RETIRED_VIDEO_PROVIDERS) runs as the model it
  // became, as on the image-to-video and text-to-video handlers.
  const d = withRunningVideoProvider({ data: job.data }).data as {
    jobId: string
    imageUrl?: string
    endFrameUrl?: string
    prompt?: string
    provider?: string
    duration?: number
    resolution?: string
    aspectRatio?: string
    seed?: number
    negativePrompt?: string
    /** Kling 3.0's quality mode, read by its price: std / pro / 4K. */
    mode?: string
    sound?: boolean
    generateAudio?: boolean
    referenceImageUrls?: string[]
    /** Wired reference videos / audio ride along exactly as on an unvoiced
     *  run (#1396); on an audio_driven model the synthesised dialogue track
     *  takes the audio-reference slot. */
    referenceVideoUrls?: string[]
    referenceAudioUrls?: string[]
    /** The reservation's ffprobe of `referenceVideoUrls` — the settlement
     *  prices the input side from it (see the image-to-video handler). */
    refVideoDurationsSec?: Array<number | null>
    /** Seedance Draft — see the image-to-video payload above. */
    draft?: boolean
    /** See the image-to-video payload above: Seedance 2.5 is audio_driven, so
     *  a voiced run can carry reference videos and a declared task type. */
    referenceTaskType?: DeclaredSeedanceTaskType
    /** VEO's mode, as the route resolved it; sent only on a run with no start frame (`carriedOptions` below). */
    generationType?: string
    /** Start/end frame handling; absent = the platform default. */
    frameFit?: FrameFit
    loopTrim?: { enabled: boolean; framesToTest?: number; quality?: "lossless" | "precise" }
    languageCode?: string
    characterVoices?: CharacterVoiceSpec[]
    dialogue?: DialogueLine[]
    voicedAudioAddon?: number
    /** The voice's part of the hold, as the guard priced it: what comes off when the clip is delivered without its voice. Absent on jobs enqueued before it travelled → `voicedAudioAddon`. */
    voicedAudioAddonHeld?: number
    /** The dialogue model the route reserved for a multi-speaker track (`DIALOGUE_PROVIDERS`); absent on jobs enqueued before it travelled → v3 dialogue. */
    dialogueProvider?: string
  }
  const provider = d.provider ?? VOICED_VIDEO_DEFAULT_PROVIDER
  const audioAddon = d.voicedAudioAddon ?? 0
  // The run as it renders (the route settled it with the same rule before it was priced): a spoken
  // clip's sound is on, and an end frame the model cannot take on this run is left out.
  const asRun = voicedRequestAsRun(d, provider)
  const endFrameUrl = asRun.endFrameUrl
  // Every provider call below carries these, like `draft`; absent = no key. VEO's mode is named only
  // with no start frame: beside one, the runner seats the frames after the references and names the
  // mode they need itself, where a references-only mode would leave them out.
  const carriedOptions = {
    ...(d.referenceTaskType ? { referenceTaskType: d.referenceTaskType } : {}),
    ...(d.generationType && !d.imageUrl ? { generationType: d.generationType } : {}),
    ...(d.frameFit ? { frameFit: d.frameFit } : {}),
  }
  // VEO direct-4K, as on the unvoiced lane: a 1080p base, taken up to 4K below (chainVeoBaseTo4k).
  // The Nodaro Cloud connection is asked for 4K itself: it makes both steps, and answers no KIE task to go on from.
  const wantsVeo4k = d.resolution === "4k" && isVeoProvider(provider) && !(await isRelayedImageToVideo(provider))
  const baseResolution = wantsVeo4k ? VEO_4K_BASE_RESOLUTION : d.resolution
  const mode = getVideoAudioCapability(provider).mode

  const dialogueModel = dialogueProviderOf(d.dialogueProvider)
  // B4c: the voice lock's backstop, before anything is generated: every voice
  // this run will speak in (`voicesTheVoicedVideoSends`, the same reading the
  // route judged), as the job's user. Here and not inside the voice chain,
  // whose failures degrade to a silent or baked clip after the video is paid
  // for: a refusal fails the job instead, finally (failed and refunded on this
  // attempt). No lock: nothing is read.
  await assertVoicesAllowed(voicesTheVoicedVideoSends({ ...d, dialogueProvider: dialogueModel }, provider), { userId: ctx.jobUserId })
  const plan = planVoicedDialogue({ ...d, dialogueProvider: dialogueModel })
  const voices = d.characterVoices ?? []
  const primaryVoiceId = voices[0]?.voiceId
  const resolved = plan.lines
  if (plan.dropped > 0) {
    console.warn(`[worker] voiced-video ${ctx.jobId}: dropped ${plan.dropped} dialogue line(s) over the ${getDialogueCapabilities(dialogueModel).maxChars}-char dialogue cap`)
  }

  console.log(`[worker] voiced-video ${ctx.jobId} (provider: ${provider}, mode: ${mode}, lines: ${resolved.length})`)
  await setJobProgress(job, ctx.jobId, 5)

  let result: Awaited<ReturnType<typeof imageToVideo>> | undefined
  let finalVideo: StoredVideo | undefined
  let voiceApplied = false
  let voiceWarning: string | undefined
  // The voice track muxed onto an audio-driven clip — a draft records it so
  // its 1080p finalize re-applies the same mux.
  let voiceTrackMux: DraftAudioMux | undefined
  // The clip the run delivers, and what a loop trim made of it.
  let take: VoicedTake | undefined
  const takeOf = async (delivered: { url: string; kieTaskId?: string }, outputSilent: boolean): Promise<VoicedTake> => {
    const url = wantsVeo4k ? await chainVeoBaseTo4k(delivered, job, ctx.jobId, false) : delivered.url
    const cut = d.loopTrim?.enabled ? await cutTakeToLoop(url, d.loopTrim, { jobId: ctx.jobId, provider, duration: d.duration, outputSilent, referenceRun: videoRunReferenceInputsOf(d, "image-to-video") }) : undefined
    return { url, local: cut?.trimmed, loopTrimToCharge: cut?.addonToCharge ?? 0, loopTrimToRefund: cut?.addonToRefund ?? 0 }
  }
  const storeTake = (made: VoicedTake): Promise<StoredVideo> => made.local
    ? watermarkLocalVideoAndUpload(made.local.path, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
    : uploadVideoMaybeWatermark(made.url, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)

  // `routeJob`: this job may run on the route the admin chose (lib/alternate-route.ts).
  const voicedRoute = { routeJob: { jobId: ctx.jobId, jobType: "voiced-video" as const } }
  if (mode === "audio_driven" && resolved.length > 0) {
    // Synthesise the dialogue track (voiceType-aware) -> reference audio -> lip-sync.
    // Any failure in this chain degrades to a plain silent clip below rather than
    // hard-failing the job (the Studio-reported contract violation).
    try {
      // A re-picked job reuses the track it already paid for (saved on the row
      // once made), never synthesising — and billing — the speech a second time.
      const trackUrl = (await savedVoicedTrack(ctx.jobId)) ?? await withProgressRamp(job, ctx.jobId, { start: 5, cap: 30 },
        async () => {
          const made = await synthesizeDialogueTrack(ctx, resolved, voices, d.languageCode, d.dialogueProvider)
          await saveVoicedTrack(ctx.jobId, made)
          return made
        })
      result = await withProgressRamp(job, ctx.jobId, { start: 30, cap: 85 },
        () => imageToVideo(d.imageUrl, provider, d.prompt, d.duration, endFrameUrl,
          { referenceAudioUrls: [trackUrl], generateAudio: false, draft: d.draft, ...carriedOptions, resolution: baseResolution, aspectRatio: d.aspectRatio, seed: d.seed, negativePrompt: d.negativePrompt, referenceImageUrls: d.referenceImageUrls, referenceVideoUrls: d.referenceVideoUrls },
          voicedRoute))
      // Seedance 2 ran with generate_audio:false → the clip is SILENT; the
      // reference audio only drove lip motion. Mux the SAME synthesised track in
      // so the delivered video actually carries the voice (a bare upload of
      // result.url shipped a silent clip with voiceApplied:true). Inside the try
      // so a mux failure still degrades to the plain-clip fallback below.
      const made = take = await takeOf(result, false)
      finalVideo = await withProgressRamp(job, ctx.jobId, { start: 85, cap: 95 },
        () => mergeVoiceTrackToR2(ctx, made, trackUrl))
      voiceApplied = true
      voiceTrackMux = voiceTrackMuxRecipe(trackUrl)
    } catch (err) {
      if (err && typeof err === "object" && ("routedFailure" in err || ["AlternateRoutePendingError", "DrainAbortError", "JobCancelledError", "JobStopRequestedError"].includes((err as Error).name))) throw err
      // A content-check block is final: the silent clip would send the same
      // request again, to be refused again.
      if (isContentCheckBlocked(err)) throw err
      console.warn(`[worker] voiced-video ${ctx.jobId}: audio_driven voice chain failed — falling back to a silent clip: ${err instanceof Error ? err.message : String(err)}`)
      voiceWarning = "voice_chain_failed"
      result = undefined
      finalVideo = undefined
    } finally {
      if (take?.local) await cleanupWorkDir(take.local.dir)
    }
  } else if (mode === "native_speech" && primaryVoiceId) {
    // Bake the line during generation (VEO speaks + lip-syncs), then revoice it.
    // If ONLY the revoice fails, keep the baked clip (it spoke, just not in the
    // exact saved voice) rather than discarding a paid-for generation.
    const spoken = spokenLineDirective({ ...d, dialogueProvider: dialogueModel }, provider)
    const veoPrompt = spoken
      ? appendToVideoPrompt(d.prompt, "\n\n", spoken, {
          provider,
          negativePrompt: d.negativePrompt,
          framesWithReferences: requestSendsFramesWithReferences({ provider, imageUrl: d.imageUrl, endFrameUrl, referenceImageUrls: d.referenceImageUrls }),
          referenceImages: d.referenceImageUrls?.length ?? 0,
        })
      : (d.prompt ?? "")
    // With its sound on, as the route priced the run (`voicedRequestAsRun`).
    const { sound, generateAudio } = asRun
    result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 55 },
      () => imageToVideo(d.imageUrl, provider, veoPrompt, d.duration, endFrameUrl,
        { generateAudio, sound, mode: d.mode, draft: d.draft, ...carriedOptions, resolution: baseResolution, aspectRatio: d.aspectRatio, seed: d.seed, negativePrompt: d.negativePrompt, referenceImageUrls: d.referenceImageUrls, referenceVideoUrls: d.referenceVideoUrls, referenceAudioUrls: d.referenceAudioUrls },
        voicedRoute))
    take = await takeOf(result, false)
    try {
      finalVideo = await revoiceClipToR2(job, ctx, result.url, take, primaryVoiceId)
      voiceApplied = true
    } catch (err) {
      console.warn(`[worker] voiced-video ${ctx.jobId}: revoice failed — keeping the model's baked audio: ${err instanceof Error ? err.message : String(err)}`)
      voiceWarning = "revoice_failed"
      finalVideo = await storeTake(take)
    } finally {
      if (take.local) await cleanupWorkDir(take.local.dir)
    }
  }

  if (!result || !finalVideo || !take) {
    // No voice resolvable for this mode, OR the audio_driven voice chain failed
    // above -> plain clip, its sound as the request asks. The reserved audio
    // addon comes off the commit below (voiceApplied=false).
    if (!voiceWarning) {
      console.warn(`[worker] voiced-video ${ctx.jobId}: no voice resolved (mode=${mode}); generating without voice`)
    }
    result = await withProgressRamp(job, ctx.jobId, { start: 30, cap: 90 },
      () => imageToVideo(d.imageUrl, provider, d.prompt, d.duration, endFrameUrl,
        { generateAudio: d.generateAudio, sound: d.sound, mode: d.mode, draft: d.draft, ...carriedOptions, resolution: baseResolution, aspectRatio: d.aspectRatio, seed: d.seed, negativePrompt: d.negativePrompt, referenceImageUrls: d.referenceImageUrls, referenceVideoUrls: d.referenceVideoUrls, referenceAudioUrls: d.referenceAudioUrls },
        // A second send of this job (the plain clip): on a routed job, the same route, freshly quoted.
        { routeJob: { ...voicedRoute.routeJob, send: 2 } }))
    take = await takeOf(result, d.sound === false)
    try {
      if (isVeoAskedSilent(provider, d)) take = { ...take, local: await stripAudioLocal(take.local ?? take.url, ctx.jobId) }
      finalVideo = await storeTake(take)
    } finally {
      if (take.local) await cleanupWorkDir(take.local.dir)
    }
    voiceApplied = false
  }

  // A Seedance reference-video run was reserved at its worst case (an edit
  // renders the source clip's length); settle to the RAW clip the provider
  // delivered — before the voice mux / revoice — exactly as the unvoiced
  // handlers do. `undefined` = not such a run, or unmeasurable → the
  // reservation is committed.
  const settle = await measureSeedance2Settle({
    provider,
    resolution: d.resolution,
    outputUrl: result.url,
    referenceVideoUrls: d.referenceVideoUrls,
    refVideoDurationsSec: d.refVideoDurationsSec,
    characterReferences: (d as { characterReferences?: unknown }).characterReferences,
    duration: d.duration,
    referenceTaskType: d.referenceTaskType,
    // No HDR here: the voiced lane runs only a model that speaks dialogue, and
    // Kling 4.0 (the one model with HDR) does not, so this lane is never HDR.
    dynamicRange: undefined,
    jobId: ctx.jobId,
  })
  const meteredBaseCredits = settle.baseCredits
  // That measurement is the stored video's length (the upload and its
  // watermark keep it) only when no voice was muxed onto it and no step of ours
  // changed the clip; otherwise finalize measures the stored file, if the run
  // records a length.
  const deliveredVideoSec = voiceApplied || take.local || take.url !== result.url ? undefined : settle.deliveredSec
  // Seedance DRAFT: the raw take length (before the voice mux) the finalize bills.
  const draftRenderSec = await measureSeedanceDraftRenderSec({ draft: d.draft, provider, outputUrl: result.url })

  await setJobProgress(job, ctx.jobId, 95)
  const thumbUrl = await generateAndUploadThumbnail(finalVideo.videoUrl, ctx.jobId, ctx.jobUserId)
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "image-to-video",
    // Wan 3.0 and HappyWan record their reference seconds here as on the unvoiced lanes; every other model as before.
    result: isWan3Provider(provider) || isHappyWanProvider(provider)
      ? withMeasuredRenderCost(result, { provider, resolution: d.resolution, draft: d.draft, referenceVideoUrls: d.referenceVideoUrls, duration: d.duration, dynamicRange: undefined, settle })
      : result,
    video: finalVideo,
    // The run pays for the steps it delivered: an addon that ran is charged on
    // top of the clip, one that did not comes OFF the commit, which would
    // otherwise keep the whole hold (settled by finalize, never here: F7).
    extraNonProviderCredits: (voiceApplied ? audioAddon : 0) + take.loopTrimToCharge,
    loopTrimAddonRefundCredits: take.loopTrimToRefund,
    voicedAudioAddonRefundCredits: voiceApplied ? 0 : d.voicedAudioAddonHeld ?? audioAddon,
    meteredBaseCredits,
    ...(deliveredVideoSec !== undefined && { deliveredVideoSec }),
    extraOutputData: {
      thumbnailUrl: thumbUrl,
      voiceApplied,
      ...(voiceWarning ? { voiceWarning } : {}),
      ...buildProviderMeta(result),
      ...draftRenderOutputData(draftRenderSec),
      ...draftAudioMuxOutputData(d.draft, provider, voiceApplied ? voiceTrackMux : undefined),
    },
  })
  if (!ok) return
  console.log(`[worker] voiced-video ${ctx.jobId} completed (voiceApplied=${voiceApplied}${voiceWarning ? `, warning=${voiceWarning}` : ""}): ${finalVideo.videoUrl}`)
}

// A followed recipe's run may outlast the default ceilings (decided
// 2026-12-10): declared THROUGH the job-budget registry (`lib/job-budget.ts`),
// never computed here, so the heartbeat and the workflow's node agree on how
// long it may run; every other provider declares none.
handleExtendVideo.livenessBudgetMs = (job) => declaredJobBudgetMs("extend-video", job.data)
// A route-made Seedance 2.5 draft's 4K finish reads its long render past the
// default ceilings (decided 2026-12-22): declared through the same registry;
// every other upscale declares none.
handleVideoUpscale.livenessBudgetMs = (job) => declaredJobBudgetMs("video-upscale", job.data)

export const videoAIHandlers: Record<string, HandlerFn> = {
  "image-to-video": handleImageToVideo,
  "voiced-video": handleVoicedVideo,
  "video-to-video": handleVideoToVideo,
  "text-to-video": handleTextToVideo,
  "lip-sync": handleLipSync,
  "speech-to-video": handleSpeechToVideo,
  "motion-transfer": handleMotionTransfer,
  "video-upscale": handleVideoUpscale,
  "extend-video": handleExtendVideo,
  "video-retake": handleVideoRetake,
  "face-swap": handleFaceSwap,
  "generate-mask": handleGenerateMask,
  "ai-avatar": handleAiAvatar,
  "cinematic-avatar": handleCinematicAvatar,
  "switchx": handleBeebleSwitchX,
}
