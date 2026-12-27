import { withoutVideoRouteSecrets } from "../public-job-data.js"
import { isRouteTaskId, noteRoutedPluginJob, pluginOutputToWrite, withRouteValuesRestored, withoutRouteHeld } from "./routed-plugin-output.js"
import { assemblyRecoveryColumns } from "../video-assembly-manifest.js"
import { rowlessRouteTaskOf } from "../video-route-decision.js"
import { rowlessSegmentDone } from "../alternate-route.js"
import { recordRouteTaskOutcome, routeCompletedAtOf, routeCostBasisOf, verifiedReportedUsd } from "../video-route-ledger.js"
import { getPluginServices as getPluginServicesForRoute } from "./services-registry.js"
import { HOST_ROUTES_PER_MODEL } from "../video-route-host.js"
import { retainVideo, readRetainedVideo, copyRetainedVideo } from "../retained-videos.js"
import { retainJobVideo, readRetainedJobVideos } from "../retained-job-videos.js"
import { readRetainedVideoCopies, recordRetainedVideoCopy } from "../retained-video-copies.js"
import { retainImage, readRetainedImage, copyRetainedImage } from "../retained-images.js"
import { retainJobImage, readRetainedJobImages } from "../retained-job-images.js"
import { recordRetainedImageCopy, readRetainedImageCopies } from "../retained-image-copies.js"
import { readPublicVideoFrame } from "../public-video-frame.js"
import { ensureMediaProxy } from "../../services/media-proxy.js"
import { proxyFrameToSourceMs } from "../../services/media-proxy-span-map.js"
import { detectFaces } from "../../services/face-detect/detect-faces.js"
import { detectFacesInImage } from "../../services/face-detect/detect-faces-image.js"
import { withPluginMemorySlot } from "./memory-slot.js"
import { isStorageConfigured } from "../storage.js"
import { deleteKeyRecordingFailure } from "../storage-delete.js"
import { createSceneRenderingToolkit } from "./scene3d-render-toolkit.js"
import { completeStructuredMetered } from "./llm-metered.js"
import { FFMPEG_MEMBER_LANES, LLM_MEMBER_LANES, MEDIA_MEMBER_LANES, PROVIDER_MEMBER_LANES, withMemberSlots, withSideHoldSlot } from "./toolkit-lanes.js"
import { createSSEStream } from "../sse.js"
import { applyPromptPolicies } from "../prompt-policy.js"
import { directVoiceChanger } from "../../providers/elevenlabs/voice-changer.js"
import { directElevenLabsTTS } from "../../providers/elevenlabs/direct-tts.js"
import { hostTtsCapabilities } from "./tts-capabilities-toolkit.js"
import { runSeedanceDraftFinalize } from "../../providers/kie/seedance-draft.js"
import { seedanceDraftFinalizeBaseCredits } from "../seedance-draft-finalize.js"
import { unitRatePrice } from "../credit-base-cost.js"
import { seedanceDraftFinalizeBillableSec, seedanceDraftFinalizeCreditId } from "@nodaro/shared/model-catalog"
import { createScene3DArtifactToolkit } from "./scene3d-artifact-toolkit.js"
import { createScene3DPlaybackToolkit } from "./scene3d-playback-toolkit.js"
import { createDurableScene3DStageJournal } from "./scene3d-stage-storage.js"
import { ReplicateAudioSeparationProvider } from "../../providers/replicate/audio-separation.js"
import { extractAudio } from "../../providers/video/extract-audio.js"
import {
  createWorkDir,
  cleanupWorkDir,
  downloadFile,
  probeVideoSource,
  runFfprobeReadingLinks,
  getVideoDuration,
  probeMediaDuration,
  probeMediaStreams,
  needsTranscode,
  COMBINE_DELIVERY_CRF,
  needsContainerRemux,
} from "../../providers/video/ffmpeg-utils.js"
import { remuxToMp4ReadingLinks, runFfmpegCaptureReadingLinks, runFfmpegReadingLinks, transcodeToBrowserSafeReadingLinks, withPluginLocalInput } from "../../providers/video/ffmpeg-reading-links.js"
import { mp3EncodeArgs, mp3GraphEncodeArgs } from "../../providers/video/mp3-encode.js"
import { YtUrlNotAllowedError } from "../../providers/video/youtube-video.js"
import { socialPostOf } from "../../providers/video/social-post-video.js"
import { assertPluginLinkAllowed, pluginDownloadSocialPostVideo, pluginDownloadYouTubeVideo, pluginProbeSocialPostVideo, pluginYtMetadataProbe } from "./toolkit-downloads.js"
import { trimVideo as trimVideoCore } from "../../providers/video/trim-video.js"
import { removeAudio } from "../../providers/video/remove-audio.js"
import { PITCH_SHIFT_MAX_SEMITONES, pitchTempo } from "../../providers/video/pitch-tempo.js"
import { mixAudio } from "../../providers/video/mix-audio.js"
import { mergeVideoAudio } from "../../providers/video/merge-video-audio.js"
import { applyAudioFx } from "../../providers/video/audio-fx.js"
import { applyImageWatermark } from "../../utils/watermark.js"
import {
  uploadBufferToR2,
  uploadFileToR2,
  uploadFileWithKeyToR2,
  r2Url,
  getR2ObjectSize,
  downloadR2ObjectToFile,
  readR2ObjectBuffer,
  r2KeyFromOurUrl,
  mediaObjectKey,
  copyRecastObject,
} from "../storage.js"
import { reserveStorageIfWithinLimit, refundStorage } from "../../utils/file-validation.js"
import { storeImportedImageBuffer } from "../media-import.js"
import { markProviderCallStart, markProviderCallStartIfLive } from "../reconcile/persistence.js"
import { sendInternalError } from "../http-errors.js"
import { runPostProcessing } from "../post-processing-error.js"
import { uploadJobScratchFile } from "../job-scratch.js"
import { storeProDeliveryClip } from "../pro-delivery-store.js"
import { storeVideoAsIs, storedVideoFields, storeVideoResult } from "../video-result-store.js"
import {
  markJobCompletedDetailed,
  setJobProgress,
  withProgressRamp,
  commitJobCredits,
  refundJobCredits,
  requestJobStop,
  generateAndUploadThumbnail,
} from "../../workers/shared.js"
import { supabase } from "../supabase.js"
import { jobsFailureTextFor } from "../provider-words-readers.js"
import { isRelayOwnedObject } from "../asset-delete.js"
import { markJobFailed } from "../job-failure.js"
import { IN_FLIGHT_JOB_STATUSES } from "../job-status.js"
import { redactProviderDetail } from "../provider-error-detail.js"
import { adminOnlyDetail } from "../admin-only-detail.js"
import { config } from "../config.js"
import { redis } from "../queue.js"
import { acquireLease, LEASE_KEY_PREFIX, releaseLease, renewLease } from "../redis-lease.js"
import {
  deleteAccountSecret,
  getAccountSecret,
  listAccountSecrets,
  openAccountSecret,
  updateAccountSecret,
  upsertAccountSecret,
} from "../plugin-account-secrets.js"
import { requestPluginDaemon } from "../plugin-daemons/client.js"
import { checkIsAdmin } from "../admin-check.js"
import { videoQueue } from "../queue.js"
import { checkPayerCanAfford, creditGuard, reserveCreditsForJob, reserveCreditsForJobOnce } from "../../middleware/credit-guard.js"
import { sentReserveRefusalOf } from "../sent-reserve-refusal.js"
import { safeUrlSchema, YOUTUBE_HOSTS, hostnameMatchesAllowlist } from "../url-validator.js"
import { safeFetch } from "../safe-fetch.js"
import { safeFetchBytes } from "../safe-fetch-bytes.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../request-helpers.js"
import { extractMcpClient } from "../extract-mcp-client.js"
import { buildJobInputData } from "../job-input-data.js"
import { formatZodError } from "../zod-error.js"
import { warmCompletedJobVideo } from "../warm-video-copies.js"
import { billingPairColumns, insertJobIdempotent, insertStampedJobIdempotent } from "../insert-job.js"
import { isGenerationSessionNotFound } from "../generation-session-error.js"
import { CLIENT_ORIGIN_RULE, isInvalidClientOrigin } from "../client-origin-error.js"
import { jobBlockOf, jobBlockedBody } from "../job-policy.js"
import { firePluginTrigger, listActivePluginTriggers } from "../plugin-triggers.js"
import { readJobExecution } from "./job-execution.js"
import { sendTelegramBotTextFor } from "./social-toolkit.js"
import { requestJobSource, stampedSourceColumns } from "../stamped-job-source.js"
import { assemblyIntermediateId, getJobId, getJobUserId, throwIfJobCancelled } from "../job-cancellation.js"
import { assertOwnDeferredChild, resolveDeferredChild } from "../deferred-child-settlement.js"
import { releaseOwnRun } from "../run-release.js"
import { isOurCdnUrl } from "../cdn-host.js"
import { jobFileObjectId } from "../job-output-keys.js"
import { hasCredits, hasOrganizations, llmMeteredPricing } from "../config.js"
import { providerDetailsHidden } from "../provider-details.js"
import { LlmSpend, reserveLlmCall, settleLlmJob, type LlmReserveResult } from "../llm-billing.js"
import { reserveLlmSideHold, sideCreditsFor, sideHoldFor, sideHoldPayerOf, sideHoldsAvailable } from "../llm-side-hold.js"
import { appBaseUrl } from "../deployment-urls.js"
import { voiceLockActive } from "../voice-policy.js"
import { surfaceAllowsLinkImports } from "../surface-profile.js"
import { deniedCapabilityForUser } from "../availability-viewer.js"
import { FILM_PIPELINE_FEATURE } from "../availability-override.js"
import { deniedNodeRejectionMessage, nodeNotAvailableError } from "../surface-deny.js"
import { judgeVoice, VoiceNotAvailableError, voiceNotAvailableBody } from "../voice-gender.js"
import { getAppSettings, settingsReadFailed } from "../app-settings.js"
import { withEarlierMaskingKeys } from "../nodaro-motion-masking.js"
import { withFaceGrowMerged } from "../nodaro-motion-face-grow-setting.js"
import {
  loadedEngineDrawsFaceMesh,
  withDepthBlurFor,
  withDepthColormapFor,
  withDepthModelSizeFor,
  withFaceMeshFor,
  withFaceMeshMinFaceHeightFor,
  withFaceMeshPartsFor,
  withBlurStrengthFor,
  withFaceGrowFor,
  withFillNoneFor,
  withFillSolidFor,
  withHeadCoverFor,
  withMaskModelAutoFor,
  withMaskModelFor,
  type FaceMasking,
} from "../cast-swap-face-masking.js"
import { engineDrawsFaceMeshLayers, withFaceMeshLayersFor } from "../cast-swap-face-mesh-layers.js"
import { getPluginSupports } from "./supports-registry.js"
import { withEarlierPromptPartKeys } from "../nodaro-motion-prompt-parts.js"
import { withEarlierMotionKeys } from "../nodaro-motion-motion.js"
import { styleForPlugin } from "../nodaro-motion-style.js"
import { promptWordingForPlugin } from "../nodaro-motion-prompt-wording.js"
import { engineTakesStyleOnly, styleOnlyForPlugin } from "../nodaro-motion-style-only.js"
import { engineTakesPreciseArtStyle, preciseArtStyleForPlugin } from "../nodaro-motion-precise-art-style.js"
import { engineTakesNoPersonSourceClip, noPersonForPlugin } from "../nodaro-motion-no-person.js"
import { engineRoutesPreciseStyle, preciseStyleRouteForPlugin } from "../nodaro-motion-precise-style-route.js"
import { enginePreciseUpscale } from "../video-remake-upscale-choice.js"
import { customStyleForPlugin, engineTakesCustomStyle } from "../nodaro-motion-custom-style.js"
import { customStyleOfferedByDefault } from "../nodaro-motion-custom-style-default.js"
import { engineTakesPlanRoles, engineTakesPlanRolesReview, planRolesForPlugin } from "../nodaro-motion-plan-roles.js"
import { planRolesOfferedByDefault } from "../nodaro-motion-plan-roles-default.js"
import { engineTakesPreviz, previzForPlugin } from "../nodaro-motion-previz.js"
import { previzOfferedByDefault } from "../nodaro-motion-previz-default.js"
import { engineTakesShotLock, shotLockForPlugin } from "../nodaro-motion-shot-lock.js"
import { engineTakesShotListFps, shotListFpsForPlugin } from "../nodaro-motion-shot-list-fps.js"
import { geminiKeySet } from "../llm/anthropic-availability.js"
import { engineTakesFlashChoices, flashOfferForPlugin } from "../nodaro-motion-flash-offer.js"
import { styleRoutesForEngine } from "../nodaro-motion-precise-style-route-engine.js"
import { anyStepsSet, stepsForLoadedEngine, withEarlierStepsKeys } from "../nodaro-motion-steps.js"
import { loadedEngineTakesSteps } from "../cast-swap-steps.js"
import { KieVideoProvider } from "../../providers/kie/video.js"
import { routeOnlyProvider } from "../../providers/route-only/index.js"
import { hasNoDefaultProvider, routeOnlyFailure } from "../route-only-models.js"
import { videoUpscale, editImage, generateImage } from "../../providers/router.js"
import { assertExact2xAligned, fetchImageBuffer } from "./plate-gate.js"
import { pollKieTask, isUpstreamKieFailure } from "../../providers/kie/client.js"
import { sunoGenerate, sunoCreditType } from "../../providers/kie/suno-client.js"
import { combineVideos as combineVideosCore } from "../../providers/video/combine-videos.js"
import { extractTailToFile } from "../../providers/video/extract-tail.js"
import { APPLY_EDL_LABEL, renderEdlTimeline } from "../../providers/video/edl-timeline.js"
import { DeterministicJobError } from "../deterministic-job-error.js"
import { ROUTED_RESULT_NOT_STORED_MESSAGE } from "../routed-output-links.js"
import { llmCompleteStructured } from "../llm-client.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { type LlmReasoningEffort, getLlmModel } from "@nodaro/shared/llm-models"
import { ENTITY_TABLE, type EntityNodeKind } from "@nodaro/shared/entities"
import { WORKSPACE_HEADER_LOWER } from "@nodaro/shared/organizations"
import { LANE_LEASE_HEADER } from "../concurrency-lanes/request-scope.js"
import { LANE_PARENT_HEADER } from "../concurrency-lanes/lane-parent.js"
import { keepStepsOfRun, STEP_OF_RUN_HEADER } from "../step-of-run.js"
import { DEFAULT_SUNO_MODEL, billsReferenceVideoSeconds, canonicalVideoProvider, videoDefaultResolution } from "@nodaro/shared/models"
import { pluginVideoAudioRequest } from "@nodaro/render-rules"
import { WORKFLOW_ACCESS_COLS, loadWorkflowFor, loadStudioEditableCopySource } from "../workflow-route-access.js"
import { writeCompatible } from "../compatible-workflow-writes.js"
import { canChangeWorkflowVisibility } from "../workflow-access.js"
import { changesStudioPublishFlag } from "../studio-audience.js"
import { requireScope, type Scope } from "../scopes.js"
import { entityOwnerFilter } from "../mcp/tools/_entity-scope.js"
import { waitForJob } from "../mcp/tools/_wait-for-job.js"
import { jobOutputWordsShown, redactPrivateJobOutput, TRASHED_JOB_COLUMN } from "../public-job-data.js"
import { jobRowWithoutProviderNames } from "../provider-words.js"
import { RESTRICTED_ASSET_COLUMN } from "../content-restrictions-column.js"
import { assertParentJobId, hostRequestGrantOf, withJobSubmissionContext } from "../job-submission-context.js"
import type { ProviderCapability, ProviderOptions, ReconcileOpts } from "../../providers/provider.interface.js"
import { defaultProviderOf } from "../../providers/serving-provider.js"
import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"
import { promises as fs } from "node:fs"
import type { ZodType } from "zod"
import type { PluginEdlTimelineOptions, PluginEdlTimelineResult, PluginRoutedRunPricing } from "./types.js"
import { PluginHttpError } from "./types.js"
import type { PluginBillingContext, PluginCapabilities, PluginEntityRead, PluginEntityTable, PluginInternalRequestOptions, PluginJobErrorHint, PluginOwnedJobRow, PluginOwnedRawJob } from "./types.js"
import type { PluginDownloadFileOptions, PluginUploadFileOptions, PluginFfmpegToolkit, PluginLlmToolkit, PluginMediaToolkit, PluginProviderRef, PluginProvidersToolkit } from "./types.js"
import type { PluginToolkit, PluginLlmRequest, PluginLlmSpend, PluginLlmSideHoldPayer, PluginLlmSideHoldToolkit, PluginLlmMultimodalRequest, PluginVideoGenOptions, PluginVideoGenResult, PluginImageGenOptions, PluginImageGenResult, PluginMusicGenOptions, PluginMusicGenResult, PipelineSnapshot } from "./types.js"
import { applyFrameFitAndDelivery } from "../video-frame-dispatch.js"

/**
 * Assembles the real `PluginToolkit` dependency-injection surface handed to
 * every private plugin (`@nodaroai/cloud-plugins`, loaded by `load.ts`).
 *
 * Every member below is a direct reference (or a thin wrap) to this app's own
 * CORE modules — no plugin ever imports an app path directly; it only ever
 * sees the shape declared in `./types.js`. This file is itself core
 * (`backend/src/lib/private-plugins/`) and must never statically import from
 * `ee/` (enforced by `tools/check-ee-imports.mjs`) — `creditGuard`/
 * `reserveCreditsForJob` come from the core `middleware/credit-guard.ts`
 * shim, which only reaches `ee/` via a runtime-gated dynamic `import()`, not
 * a static one; `http.computeGenerateVideoProPricing` below does the same
 * (mirrors `middleware/credit-guard.ts` and `load.ts`'s
 * `applyStaticCreditCosts`/`applyPipelinePrompts`).
 *
 * See `.superpowers/sdd/task-9-report.md` for the Task 9 member -> source
 * traceability table, and `.superpowers/sdd/task-8-report.md` for the Task 8
 * additions (generate-video-pro: `providers.textToVideo`/`imageToVideo`/
 * `getVideoTaskStatus`, `ffmpeg.combineVideos`/`extractTail`,
 * `media.uploadVideoMaybeWatermark`, `storage.uploadVideoFromUrl`,
 * `jobs.clearReconcileSentinel`/`throwIfJobCancelled`/`updateJobCheckpoint`/
 * `readJobCheckpoint`, `http.insertJobWithIdempotencyKey`/
 * `computeGenerateVideoProPricing`, and the whole `llm` group).
 */

/**
 * Adapts `PluginVideoGenOptions`/`PluginImageGenOptions`' `onTaskCreated`
 * (return type `void | Promise<void>`, per the contract) into
 * `ReconcileOpts.onTaskCreated` (return type strictly `Promise<void>`, per
 * `provider.interface.ts`) — the two aren't directly assignable, since a
 * callback that might return plain `void` doesn't satisfy a slot the KIE
 * client always awaits as a promise. Returns `undefined` (omitting
 * `reconcileOpts` entirely) when there's no callback — never wires
 * `makeOnTaskCreated` (spec §6: `provider_task_id` is never written by this
 * path; only the plugin's own checkpoint is).
 */
function toReconcileOpts(
  options: { onTaskCreated?: (taskId: string) => void | Promise<void> } | undefined,
): ReconcileOpts | undefined {
  const onTaskCreated = options?.onTaskCreated
  if (!onTaskCreated) return undefined
  return {
    onTaskCreated: async (taskId: string) => {
      await onTaskCreated(taskId)
    },
  }
}

/**
 * A toolkit VIDEO send's options: {@link toReconcileOpts}, stating that the
 * call has no job row of its own (`routeRowless`, providers/provider.interface.ts)
 * — it runs inside its parent's job, so it takes the default route.
 */
function toVideoReconcileOpts(
  options: { onTaskCreated?: (taskId: string) => void | Promise<void>; routeToken?: string; routeSegmentKey?: string } | undefined,
): ReconcileOpts {
  const onTaskCreated = options?.onTaskCreated
  // A route task id handed to the plugin marks its job as one that used the
  // route, so the toolkit holds what it stores (./routed-plugin-output.ts).
  const noting = onTaskCreated
    ? {
        ...options,
        onTaskCreated: (taskId: string) => {
          if (isRouteTaskId(taskId)) noteRoutedPluginJob(getJobId())
          return onTaskCreated(taskId)
        },
      }
    : options
  return { ...toReconcileOpts(noting), routeRowless: true, ...(options?.routeToken ? { routeToken: options.routeToken } : {}), ...(options?.routeSegmentKey ? { routeSegmentKey: options.routeSegmentKey } : {}) }
}

/** A routed segment's result names what the route billed (`PluginVideoGenResult.routed`). */
function withRouted(result: { url: string; kieTaskId?: string; routedVia?: string; cost?: number | null; routedCredits?: number | null }): PluginVideoGenResult {
  // The route's own link goes to the plugin; what the plugin stores of it is held (./routed-plugin-output.ts).
  if (result.routedVia) noteRoutedPluginJob(getJobId())
  return {
    url: result.url,
    taskId: result.kieTaskId,
    ...(result.routedVia ? { routed: { costUsd: result.cost ?? null, chargedCredits: result.routedCredits ?? null } } : {}),
  }
}

/**
 * Picks/renames `PluginVideoGenOptions`'s fields onto the real
 * `ProviderOptions` shape `KieVideoProvider` expects. `aspectRatio` is only
 * set when the caller passes one explicitly — `textToVideo` has its own
 * positional `aspectRatio` param and never needs it here; `imageToVideo` has
 * no positional slot and reads it exclusively via `options.aspectRatio` (the
 * KIE i2v generic path otherwise infers aspect ratio from the input image).
 */
export function toProviderOptions(options: PluginVideoGenOptions | undefined, aspectRatio?: string): ProviderOptions {
  return {
    resolution: options?.resolution,
    // The audio fields, through the ONE mapping Generate Video Pro prices its
    // segments from (`gvpSegmentAudio`): what a segment renders is what it costs.
    ...pluginVideoAudioRequest(options?.generateAudio),
    referenceImageUrls: options?.referenceImageUrls,
    referenceVideoUrls: options?.referenceVideoUrls,
    referenceAudioUrls: options?.referenceAudioUrls,
    frameFit: options?.frameFit,
    frameDelivery: options?.frameDelivery,
    ...(options?.draft === true ? { draft: true } : {}),
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
  }
}

/**
 * The provider a plugin's video render is sent through: KIE's, or, for a
 * model served only by a route (`routeOnly`, decided 2026-12-21), its own
 * (providers/route-only), which hands the render to the route the run's
 * signed decision names and never to a default provider
 * (lib/route-only-models.ts, `plugin-render`).
 */
export function pluginVideoProviderFor(model: string): Pick<KieVideoProvider, "textToVideo" | "imageToVideo"> {
  return hasNoDefaultProvider(model) ? routeOnlyProvider : new KieVideoProvider()
}

/** `tk.providers.textToVideo` — wraps `KieVideoProvider#textToVideo` (`providers/kie/video.ts:1059`). */
async function pluginTextToVideo(
  prompt: string,
  model: string,
  durationSec: number,
  aspectRatio: string,
  options?: PluginVideoGenOptions,
): Promise<PluginVideoGenResult> {
  // A retired video model (RETIRED_VIDEO_PROVIDERS) runs as the model it became.
  const sent = canonicalVideoProvider(model) as string
  const result = await pluginVideoProviderFor(sent).textToVideo(
    prompt,
    sent,
    durationSec,
    aspectRatio,
    toProviderOptions(options),
    toVideoReconcileOpts(options),
  )
  return withRouted(result)
}

/** `tk.providers.imageToVideo` — wraps `KieVideoProvider#imageToVideo` (`providers/kie/video.ts`). */
async function pluginImageToVideo(
  imageUrl: string,
  prompt: string,
  rawModel: string,
  durationSec: number,
  aspectRatio: string,
  options?: PluginVideoGenOptions,
): Promise<PluginVideoGenResult> {
  // A retired video model (RETIRED_VIDEO_PROVIDERS) runs as the model it became.
  const model = canonicalVideoProvider(rawModel) as string
  // Frames are shaped here too: this path calls the KIE provider DIRECTLY, so
  // the router's fit/delivery step never runs for a plugin render (gvp, recast,
  // studio). Same call, same defaults — see lib/video-frame-dispatch.ts.
  const shaped = await applyFrameFitAndDelivery({
    model,
    imageUrl,
    endFrameUrl: options?.endFrameUrl,
    prompt,
    options: toProviderOptions(options, aspectRatio),
  })
  const result = await pluginVideoProviderFor(model).imageToVideo(
    shaped.imageUrl,
    shaped.prompt,
    model,
    durationSec,
    // The FINAL segment of a generate-video-pro run may carry the user's
    // closing frame (plugin contract PluginVideoGenOptions.endFrameUrl) —
    // positional here, where the Seedance-2 input resolver turns it into the
    // closing-frame reference hint. Undefined for every other segment.
    shaped.endFrameUrl,
    shaped.options,
    toVideoReconcileOpts(options),
  )
  return withRouted(result)
}

/**
 * `tk.providers.generateImage` — wraps `generateImage` (`providers/router.ts`)
 * for the gvp keyframes anchor lever (ADDITIVE 2026-08-03). Option fields map
 * onto the router's snake_case `extraParams` exactly like
 * `workers/handlers/image-ai.ts`'s composition (unset fields omitted; an
 * empty bag passed as `undefined`). Cost fields stay app-internal; the
 * provider task id rides back as `taskId` (`RouteResult.kieTaskId` — image-
 * lane providers don't populate it today, so engines checkpoint via
 * `onTaskCreated`).
 */
export async function pluginGenerateImage(
  prompt: string,
  model: string,
  options?: PluginImageGenOptions,
): Promise<PluginImageGenResult> {
  // A model served only by a route runs only on a job the route was decided for: never here.
  if (hasNoDefaultProvider(model)) throw routeOnlyFailure(model, "plugin-render", "a plugin's image render has no route decision")
  const { aspectRatio, resolution, negativePrompt } = options ?? {}
  const extraParams: Record<string, unknown> = {
    ...(aspectRatio && { aspect_ratio: aspectRatio }),
    ...(resolution && { resolution }),
    ...(negativePrompt && { negative_prompt: negativePrompt }),
  }
  const result = await generateImage(
    prompt,
    model,
    options?.referenceImageUrls,
    Object.keys(extraParams).length > 0 ? extraParams : undefined,
    toReconcileOpts(options),
  )
  return { url: result.url, taskId: result.kieTaskId }
}

/** Suno's documented ceilings for the model this wrapper pins (DEFAULT_SUNO_MODEL = V6, custom
 *  mode): style 1000, title 80, lyrics/prompt 5000, duration 10–360s
 *  (docs.kie.ai/suno-api/generate-music). Trimmed rather than rejected — the
 *  caller is a render pipeline mid-flight, and a track trimmed by a character
 *  beats a run that dies on a validation error. */
const SUNO_CUSTOM_STYLE_MAX = 1000
const SUNO_CUSTOM_TITLE_MAX = 80
const SUNO_CUSTOM_LYRICS_MAX = 5000
const SUNO_DURATION_MIN = 10
const SUNO_DURATION_MAX = 360

/**
 * `tk.providers.generateMusic` — wraps `sunoGenerate`
 * (`providers/kie/suno-client.ts`) reduced to ONE track for the gvp
 * keyframes music lane (ADDITIVE 2026-08-04). Instrumental defaults ON
 * (voices live in the video; the score is post-muxed under them). Suno
 * returns up to two takes — the first track wins; an empty result throws so
 * the caller's non-fatal music guard can degrade to a silent mux rather than
 * shipping a broken URL.
 *
 * TWO MODES (custom added 2026-08-19). Without a `title` this is the original
 * DESCRIPTION mode: `prompt` is a brief, the model invents the song, and the
 * provider ignores `duration`. With a `title` AND `style` it is CUSTOM mode,
 * where `prompt` is the EXACT LYRICS, `style` is the musical description, and
 * `duration` is honoured (V6 family only, per the send-gate in sunoGenerate).
 *
 * WHY IT MATTERS: description mode with `instrumental: false` makes Suno
 * invent lyrics ABOUT the brief — a scat-ensemble recast briefed with
 * "singers swaying and tapping feet" came back singing "step-step sway on
 * through … feet go tap" in English. Non-lexical vocals (scat, vocables) can
 * only be reproduced by handing the syllables over as lyrics.
 *
 * A title WITHOUT a style stays in description mode: custom mode requires
 * both, and sending a request the provider will refuse would turn a
 * best-effort score into a failed one.
 *
 * THE PROMPT POLICY: the plugin runs `tk.prompts.applyPolicies` over its music
 * prompt once, at its own boundary, and hands the vocal gender and negative
 * style the policy returned in `vocalGender` / `negativeStyle`. They are
 * forwarded as the platform's own Suno worker forwards a policed assembly
 * (`workers/handlers/suno.ts`: an empty negative is none), in both modes. This
 * member applies no policy of its own, so nothing is policed twice; an older
 * plugin sends neither and its request is unchanged.
 */
async function pluginGenerateMusic(
  prompt: string,
  options?: PluginMusicGenOptions,
): Promise<PluginMusicGenResult> {
  const style = options?.style?.trim()
  const title = options?.title?.trim()
  const custom = !!(title && style)
  const duration = options?.durationSec
  const result = await sunoGenerate(
    {
      prompt: custom ? prompt.slice(0, SUNO_CUSTOM_LYRICS_MAX) : prompt,
      model: DEFAULT_SUNO_MODEL,
      customMode: custom,
      instrumental: options?.instrumental !== false,
      ...(style ? { style: custom ? style.slice(0, SUNO_CUSTOM_STYLE_MAX) : style } : {}),
      ...(custom && title ? { title: title.slice(0, SUNO_CUSTOM_TITLE_MAX) } : {}),
      ...(custom && typeof duration === "number" && Number.isFinite(duration)
        ? { duration: Math.min(SUNO_DURATION_MAX, Math.max(SUNO_DURATION_MIN, Math.round(duration))) }
        : {}),
      ...(options?.negativeStyle ? { negativeStyle: options.negativeStyle } : {}),
      ...(options?.vocalGender ? { vocalGender: options.vocalGender } : {}),
    },
    // Thread OUR Nodaro key so the egress seam attributes this billed create
    // (model is pinned to DEFAULT_SUNO_MODEL → its version key); spread keeps any onTaskCreated.
    { ...toReconcileOpts(options), modelKey: sunoCreditType(DEFAULT_SUNO_MODEL, "suno-generate") },
  )
  const track = result.tracks[0]
  if (!track?.audioUrl) {
    throw new Error("music generation returned no track")
  }
  return {
    url: track.audioUrl,
    ...(typeof track.duration === "number" && Number.isFinite(track.duration) ? { durationSec: track.duration } : {}),
    taskId: result.taskId,
  }
}

/**
 * `tk.providers.getVideoTaskStatus` — wraps the single-shot KIE record-info
 * poll the reconcile cron uses: `pollKieTask(taskId, 1)`
 * (`providers/kie/client.ts`), the same call `lib/reconcile/kie.ts`'s
 * `singlePoll` makes for `provider_kind: "kie-standard"` rows. A `KieError`
 * with `isUpstreamFailure` set (`isUpstreamKieFailure`, same module) maps to
 * `"failed"`; any other rejection (still generating, network blip, or the
 * single-attempt timeout) maps to `"processing"`.
 *
 * `contentPolicy` rides the failed state when the KieError carries the flag
 * (same stamp `isContentPolicyError` duck-types on live throws) — the gvp
 * chain's resume then rewrites the checkpointed prompt before its one
 * remaining attempt instead of resubmitting the identical bytes the
 * deterministic screen just rejected (2026-08-16, run 499deba8: a deploy
 * restart mid-segment turned a rewritable rejection into a doomed identical
 * resubmit). Emitted only when true — plugins predating the field see the
 * exact wire shape they always did.
 */
async function getVideoTaskStatus(
  taskId: string,
): Promise<{ state: "processing" | "succeeded" | "failed"; videoUrl?: string; contentPolicy?: boolean; routed?: { costUsd: number | null; chargedCredits: number | null } }> {
  // A routed segment's id is the route's own: read through the route, never the default upstream.
  const routed = rowlessRouteTaskOf(taskId)
  if (routed) {
    // A resume reading the route's task: what the plugin stores of it is held (./routed-plugin-output.ts).
    noteRoutedPluginJob(getJobId())
    const service = getPluginServicesForRoute().alternateRoutes
    if (!service) return { state: "processing" }
    try {
      const polled = await service.poll(routed.routeId, routed.taskRef)
      if (polled.state === "done") {
        if (!polled.resultUrl) return { state: "processing" }
        // A resumed segment's cost goes on its parent's route ledger, as the send's does: the
        // route's verified bill; an estimate is recorded beside it and never charged.
        const parentJobId = getJobId()
        const cost = typeof polled.providerCostUsd === "number" && Number.isFinite(polled.providerCostUsd) && polled.providerCostUsd >= 0 ? polled.providerCostUsd : null
        const estimated = typeof polled.estimatedCostUsd === "number" && Number.isFinite(polled.estimatedCostUsd) && polled.estimatedCostUsd >= 0 ? polled.estimatedCostUsd : null
        const chargedCredits = parentJobId && routed.segmentKey ? await rowlessSegmentDone(parentJobId, routed.segmentKey, routed.taskRef, cost, estimated, routeCostBasisOf(polled), routeCompletedAtOf(polled)) : null
        return { state: "succeeded", videoUrl: polled.resultUrl, routed: { costUsd: verifiedReportedUsd(polled), chargedCredits } }
      }
      if (polled.state === "failed" || polled.state === "expired") {
        // How the resumed segment ended goes on its parent's ledger (not billed).
        const parentJobId = getJobId()
        if (parentJobId && routed.segmentKey) await recordRouteTaskOutcome(parentJobId, 1, routed.segmentKey, routed.taskRef, polled.state)
        return { state: "failed" }
      }
      return { state: "processing" }
    } catch {
      return { state: "processing" }
    }
  }
  try {
    const { resultJson } = await pollKieTask(taskId, 1)
    const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    return { state: "succeeded", videoUrl }
  } catch (err) {
    if (isUpstreamKieFailure(err)) {
      const contentPolicy = !!err && typeof err === "object" && (err as { contentPolicy?: unknown }).contentPolicy === true
      return contentPolicy ? { state: "failed", contentPolicy: true } : { state: "failed" }
    }
    return { state: "processing" }
  }
}

/**
 * `tk.ffmpeg.combineVideos` — wraps core `combineVideos`
 * (`providers/video/combine-videos.ts:183`), which returns a LOCAL path
 * inside its own temp dir, and adapts it to the contract's always-an-R2-URL
 * member. Defaults mirror the route's Zod schema (`routes/combine-videos.ts`)
 * for the fields the contract leaves optional. No `jobId` reaches this
 * member (see the `types.ts` doc comment) — the upload key is minted here,
 * in the RUNNING job's family (`jobFileObjectId(getJobId(), …)`: the job
 * whose handler called the toolkit), so that job's expiry finds the file
 * (decided 2026-10-08). Outside a job the key is random, as before.
 */
async function combineVideosToUrl(options: {
  videoUrls: string[]
  transition: string
  transitionDuration?: number
  audioMode?: "keep" | "crossfade" | "remove"
  audioCrossfadeCurve?: string
  trimStartFrames?: number
  trimEndFrames?: number
  targetWidth?: number
  targetHeight?: number
  smartCut?: { enabled: boolean; framesFromPrev: number; framesFromNext: number; boundaryMask?: readonly boolean[]; mode?: "best-pair" | "preroll-keep-prev" | "preroll-keep-next" }
  transitions?: ReadonlyArray<{ index: number; transition: string; duration: number }>
  edgeFades?: { in?: number; out?: number }
}): Promise<string> {
  const { outputPath: localPath } = await combineVideosCore({
    videoUrls: options.videoUrls,
    transition: options.transition,
    transitionDuration: options.transitionDuration ?? 0.5,
    audioMode: options.audioMode ?? "crossfade",
    audioCrossfadeCurve: options.audioCrossfadeCurve,
    trimStartFrames: options.trimStartFrames ?? 0,
    trimEndFrames: options.trimEndFrames ?? 0,
    targetWidth: options.targetWidth,
    targetHeight: options.targetHeight,
    smartCut: options.smartCut,
    // Per-boundary seam devices and film-edge fades — forwarded verbatim (no
    // default): absent on both sides is the byte-identical path.
    transitions: options.transitions,
    edgeFades: options.edgeFades,
  })
  try {
    return await uploadFileToR2(localPath, assemblyIntermediateId() ?? jobFileObjectId(getJobId(), "combine"), "video")
  } finally {
    // combineVideos uses its own temp dir structure (not cleanupWorkDir-
    // compatible) — mirrors workers/handlers/ffmpeg.ts's handleCombineVideos.
    await fs.rm(dirname(localPath), { recursive: true, force: true }).catch(() => {})
  }
}

/** A plugin's timeline label names its work dir, logs and R2 checkpoint
 *  prefix (`<label>-cache/`): a short slug — lowercase words of letters and
 *  digits joined by single hyphens, a letter first, at most 40 characters. */
const PLUGIN_TIMELINE_LABEL = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const PLUGIN_TIMELINE_LABEL_MAX = 40

/**
 * The plugin's own render label, required (decided 2026-10-06) so a plugin's
 * checkpoints and logs never mix with Apply EDL's `apply-edl-cache/`. No
 * default: a missing, malformed or borrowed label is a pure function of the
 * call, so it is a `DeterministicJobError` (failed + refunded now, never
 * retried) thrown before any download or render.
 */
function assertPluginTimelineLabel(label: unknown): asserts label is string {
  const shown = typeof label === "string" ? `"${label}"` : String(label)
  if (typeof label !== "string" || label.length > PLUGIN_TIMELINE_LABEL_MAX || !PLUGIN_TIMELINE_LABEL.test(label)) {
    throw new DeterministicJobError(
      `renderEdlTimeline: label ${shown} must be the plugin's own short slug (e.g. "speaker-view"): ` +
        `lowercase letters and digits in words joined by single hyphens, a letter first, at most ${PLUGIN_TIMELINE_LABEL_MAX} characters`,
    )
  }
  if (label === APPLY_EDL_LABEL) {
    throw new DeterministicJobError(
      `renderEdlTimeline: label "${label}" is Apply EDL's own — a plugin passes its own label (e.g. "speaker-view") so its checkpoints never mix with ${APPLY_EDL_LABEL}-cache/`,
    )
  }
}

/**
 * `tk.ffmpeg.renderEdlTimeline` — the EDL timeline with the plugin's picture
 * (`providers/video/edl-timeline.ts`), then the plain upload + thumbnail core
 * Apply EDL's handler does (`workers/handlers/ffmpeg.ts`), then the local
 * cleanup. Checkpoints stay on (keyed by `jobId`, so a retry resumes).
 */
async function renderEdlTimelineToUrl(opts: PluginEdlTimelineOptions): Promise<PluginEdlTimelineResult> {
  // `opts` comes from plugin code: the type requires a label, the runtime
  // still checks it (an untyped or older plugin can omit it).
  const label: unknown = opts.label
  assertPluginTimelineLabel(label)
  const output = opts.output === "audio" ? "audio" : "video"
  const { outputPath, durationMs } = await renderEdlTimeline({
    edl: opts.edl,
    output,
    quality: opts.quality === "proxy" ? "proxy" : "final",
    jobId: opts.jobId,
    jobUserId: opts.jobUserId,
    label,
    ...(opts.picture ? { picture: opts.picture } : {}),
    ...(opts.speakerRegions ? { speakerRegions: opts.speakerRegions } : {}),
    ...(opts.regionFor ? { regionFor: opts.regionFor } : {}),
    ...(opts.canvas ? { canvas: opts.canvas } : {}),
    ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
  })
  try {
    const url = await uploadFileToR2(outputPath, opts.jobId, output, opts.jobUserId)
    const thumbnailUrl = output === "video" ? await generateAndUploadThumbnail(url, opts.jobId, opts.jobUserId) : null
    return { url, thumbnailUrl, durationMs }
  } finally {
    await fs.rm(dirname(outputPath), { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * `tk.ffmpeg.extractTail` — downloads `url` to a temp file, re-encodes its
 * last `seconds` via `extractTailToFile` (`providers/video/extract-tail.ts`),
 * and uploads the result to R2.
 */
async function rehostUpscaledVideo(url: string): Promise<string> {
  const workDir = await createWorkDir("rehost-video")
  try {
    const inputPath = join(workDir, "input.mp4")
    await downloadFile(url, inputPath)
    // In the running job's family, never the bare job id (the final deliverable's key).
    // Through the funnel, browser-safe at the upscale's CRF; the url alone is returned, so no original is kept.
    const stored = await storeVideoResult({ path: inputPath }, {
      jobId: jobFileObjectId(getJobId(), "upscaled"),
      userId: undefined,
      watermark: false,
      crf: COMBINE_DELIVERY_CRF,
      original: "never",
    })
    return stored.videoUrl
  } finally {
    await cleanupWorkDir(workDir)
  }
}

async function extractTailToUrl(url: string, seconds: number, jobId: string): Promise<string> {
  // One line of observability per cut (job dbf95612 post-mortem: the actual
  // `seconds` that reached this function in production was unknowable from
  // the logs — this is the line that would have answered it instantly).
  console.log(`[extract-tail] ${jobId}: last ${seconds}s of ${url}`)
  const workDir = await createWorkDir("extract-tail")
  try {
    const inputPath = join(workDir, "input.mp4")
    await downloadFile(url, inputPath)
    const tailPath = await extractTailToFile(inputPath, seconds)
    return await uploadFileToR2(tailPath, jobId, "video")
  } finally {
    await cleanupWorkDir(workDir)
  }
}

/**
 * `tk.ffmpeg.trimVideo` — re-encoding cut of [startSec, endSec) via core
 * `trimVideo` (`providers/video/trim-video.ts`), uploaded to R2. `opts.crf`
 * threads to the new TrimVideoOptions.crf (default 23; edit-video-pro cuts
 * at 18). Cleanup mirrors combineVideosToUrl (core leaves its work dir).
 */
async function trimVideoToUrl(
  url: string,
  startSec: number,
  endSec: number | undefined,
  jobId: string,
  opts?: { crf?: number },
): Promise<string> {
  const { videoPath } = await trimVideoCore({
    videoUrl: url,
    startTime: startSec,
    ...(endSec !== undefined ? { endTime: endSec } : {}),
    ...(opts?.crf !== undefined ? { crf: opts.crf } : {}),
  })
  try {
    return await uploadFileToR2(videoPath, jobId, "video")
  } finally {
    await fs.rm(dirname(videoPath), { recursive: true, force: true }).catch(() => {})
  }
}

/** `tk.ffmpeg.probeVideoMeta` — mirrors `probeVideoSource`, field rename only.
 *  `fps` rides along only when the probe reports a usable (positive, finite)
 *  constant rate, and `videoDurationSec` (the video stream's own duration)
 *  only when it reports a usable one; otherwise each is absent, which a
 *  plugin reads as "unknown". */
async function probeVideoMeta(
  url: string,
): Promise<{ durationSec: number; width: number; height: number; fps?: number; videoDurationSec?: number }> {
  const { width, height, durationSeconds, fps, videoDurationSeconds } = await probeVideoSource(url)
  const usable = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
  return {
    width,
    height,
    durationSec: durationSeconds,
    ...(usable(fps) ? { fps } : {}),
    ...(usable(videoDurationSeconds) ? { videoDurationSec: videoDurationSeconds } : {}),
  }
}

/**
 * `tk.jobs.updateJobCheckpoint` — read-merge-write on `jobs.output_data`.
 * Shallow merge only: a patch key REPLACES the existing key wholesale (no
 * deep merge), matching every other `output_data` writer in this codebase
 * (e.g. `workers/shared.ts`'s `markJobCompleted`). The read step's error is
 * checked BEFORE the merge — a silently-ignored transient read failure would
 * otherwise treat existing output_data as `{}` and the write below would
 * clobber it wholesale.
 */
async function updateJobCheckpoint(jobId: string, patch: Record<string, unknown>): Promise<void> {
  const { data, error } = await supabase.from("jobs").select("output_data, input_data").eq("id", jobId).single()
  if (error) {
    throw new Error(`Failed to read checkpoint for job ${jobId}: ${error.message}`)
  }
  const existing = (data?.output_data as Record<string, unknown> | null) ?? {}
  // A run that used the route: its route links and task ids are held where
  // the owner cannot read them, and given back on the checkpoint's read
  // (./routed-plugin-output.ts). Every other run is written as before.
  const merged = withoutVideoRouteSecrets({ ...withRouteValuesRestored(existing), ...patch })
  await supabase
    .from("jobs")
    .update({ output_data: pluginOutputToWrite(jobId, merged, { request: data?.input_data, stored: existing }) })
    .eq("id", jobId)
}

/**
 * `tk.jobs.readJobCheckpoint` — read-only counterpart of `updateJobCheckpoint`:
 * the checkpoint as the plugin wrote it, the route values a routed run's
 * writes held put back (./routed-plugin-output.ts).
 */
async function readJobCheckpoint(jobId: string): Promise<Record<string, unknown> | null> {
  const { data } = await supabase.from("jobs").select("output_data").eq("id", jobId).single()
  return withRouteValuesRestored((data?.output_data as Record<string, unknown> | null) ?? null)
}

/** Server-only storage for Recast's pre-watermark remux input. */
async function storeRecastAudioBase(args: {
  gvpJobId: string
  userId: string
  baseUrl: string
}): Promise<void> {
  const { error } = await supabase.from("recast_audio_bases").upsert({
    gvp_job_id: args.gvpJobId,
    user_id: args.userId,
    base_url: args.baseUrl,
    updated_at: new Date().toISOString(),
  }, { onConflict: "gvp_job_id" })
  if (error) throw new Error(`Failed to store private Recast audio base: ${error.message}`)
}

async function readRecastAudioBase(args: {
  gvpJobId: string
  userId: string
}): Promise<string | null> {
  const { data, error } = await supabase
    .from("recast_audio_bases")
    .select("base_url")
    .eq("gvp_job_id", args.gvpJobId)
    .eq("user_id", args.userId)
    .maybeSingle()
  if (error) throw new Error(`Failed to read private Recast audio base: ${error.message}`)
  return typeof data?.base_url === "string" && data.base_url.length > 0 ? data.base_url : null
}

async function clearRecastAudioBase(args: {
  gvpJobId: string
  userId: string
  baseUrl: string
}): Promise<void> {
  const { error } = await supabase
    .from("recast_audio_bases")
    .delete()
    .eq("gvp_job_id", args.gvpJobId)
    .eq("user_id", args.userId)
    .eq("base_url", args.baseUrl)
  if (error) throw new Error(`Failed to clear private Recast audio base: ${error.message}`)
}

/** Stable V2 transport retries must resolve before stale-revision checks. */
async function findJobByIdempotencyKey(
  userId: string,
  idempotencyKey: string,
): Promise<{
  id: string
  status: string
  input_data: Record<string, unknown> | null
  output_data: Record<string, unknown> | null
  privateUgcAdmission?: unknown
  error_message: string | null
} | null> {
  const { data, error } = await supabase
    .from("jobs")
    .select("id,status,input_data,output_data,error_message,privateUgcAdmission:metadata->ugcClipAdmission")
    .eq("user_id", userId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle()
  if (error) {
    throw new Error(`Failed to read idempotent job: ${error.message}`)
  }
  if (!data) return null
  // Its failure text as the plugin's reader, never an admin one, reads it (lib/provider-words-readers.ts).
  const judged = (await jobsFailureTextFor([data as Record<string, unknown>], PLUGIN_READER))[0] ?? data
  return {
    id: data.id as string,
    ...(data.privateUgcAdmission != null ? { privateUgcAdmission: data.privateUgcAdmission } : {}),
    status: data.status as string,
    input_data: (data.input_data as Record<string, unknown> | null) ?? null,
    // Without the values a routed run's writes held (only the checkpoint read gives them back: ./routed-plugin-output.ts).
    output_data: withoutRouteHeld((data.output_data as Record<string, unknown> | null) ?? null),
    error_message: (judged.error_message as string | null) ?? null,
  }
}

async function claimRecastRescore(args: {
  recastId: string
  childJobId: string
  userId: string
  gvpJobId: string
  expectedAudioRevision: string
  pendingRescore: Record<string, unknown>
}): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc("claim_recast_rescore", {
    p_recast_id: args.recastId,
    p_child_job_id: args.childJobId,
    p_user_id: args.userId,
    p_gvp_job_id: args.gvpJobId,
    p_expected_audio_revision: args.expectedAudioRevision,
    p_pending_rescore: args.pendingRescore,
  })
  if (error) throw new Error(`claim_recast_rescore failed: ${error.message}`)
  return (data ?? { ok: false, reason: "unknown" }) as Record<string, unknown>
}

async function clearRecastRescoreClaim(args: {
  recastId: string
  childJobId: string
  userId: string
}): Promise<boolean> {
  const { data, error } = await supabase.rpc("clear_recast_rescore_claim", {
    p_recast_id: args.recastId,
    p_child_job_id: args.childJobId,
    p_user_id: args.userId,
  })
  if (error) throw new Error(`clear_recast_rescore_claim failed: ${error.message}`)
  return data === true
}

/**
 * Publication RPCs are transactionally atomic but their HTTP response is not:
 * the database can commit and the connection can disappear before PostgREST
 * returns. Retry the exact idempotent call once so a committed first attempt is
 * observed as success and an uncommitted transport failure can simply execute.
 */
async function retryBooleanPublicationRpc(
  name: string,
  invoke: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<boolean> {
  let detail = "unknown error"
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { data, error } = await invoke()
      if (!error) return data === true
      detail = error.message
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(`${name} failed after an exact retry: ${detail}`)
}

async function publishLegacyRecastRescore(args: {
  recastId: string
  childJobId: string
  userId: string
  gvpJobId: string
  resultUrl: string
  rescore: Record<string, unknown>
}): Promise<boolean> {
  return retryBooleanPublicationRpc(
    "publish_legacy_recast_rescore",
    () => supabase.rpc("publish_legacy_recast_rescore", {
      p_recast_id: args.recastId,
      p_child_job_id: args.childJobId,
      p_user_id: args.userId,
      p_gvp_job_id: args.gvpJobId,
      p_result_url: args.resultUrl,
      p_rescore: args.rescore,
    }),
  )
}

async function publishRecastRescore(args: {
  recastId: string
  childJobId: string
  userId: string
  gvpJobId: string
  expectedAudioRevision: string
  resultUrl: string
  audio: Record<string, unknown>
  rescore: Record<string, unknown>
}): Promise<boolean> {
  return retryBooleanPublicationRpc(
    "publish_recast_rescore",
    () => supabase.rpc("publish_recast_rescore", {
      p_recast_id: args.recastId,
      p_child_job_id: args.childJobId,
      p_user_id: args.userId,
      p_gvp_job_id: args.gvpJobId,
      p_expected_audio_revision: args.expectedAudioRevision,
      p_result_url: args.resultUrl,
      p_audio: args.audio,
      p_rescore: args.rescore,
    }),
  )
}

/**
 * `tk.jobs.markJobCompleted` — plugins pass the job's OUTPUT PAYLOAD
 * (`{ videoUrl, pro: checkpoint }`), NOT jobs-table columns. This wrapper
 * read-merges the payload into `output_data` (same shallow-merge semantics
 * and read-error handling as `updateJobCheckpoint` above) and completes
 * through the core CAS (`workers/shared.ts` `markJobCompleted`, which spreads
 * its `fields` as UPDATE COLUMNS). Registering the core function here RAW was
 * the bug that left every gvp/evp completion unrecorded: PostgREST rejected
 * the payload keys as unknown columns ("Could not find the 'pro' column of
 * 'jobs' in the schema cache"), the resulting `false` read as
 * cancelled-mid-flight, and a fully-generated job rotted in
 * status=processing until the reconcile sweep failed+refunded it
 * (jobs 1e209599, dbf95612 — the latter with a finished stitch in hand).
 * A transient read failure THROWS (retryable via the handler's stitch-retry /
 * next BullMQ attempt) rather than returning false — false means "skip the
 * credit commit", which is wrong for a delivered output.
 */
function jsonContains(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected)
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && actual.length === expected.length
      && expected.every((value, index) => jsonContains(actual[index], value))
  }
  if (actual === null || typeof actual !== "object" || Array.isArray(actual)) return false
  const actualRecord = actual as Record<string, unknown>
  return Object.entries(expected as Record<string, unknown>)
    .every(([key, value]) => Object.prototype.hasOwnProperty.call(actualRecord, key)
      && jsonContains(actualRecord[key], value))
}

/** The completed job's video, warmed on the CDN for its first viewer; never fails the completion. */
function warmAfterCompletion(jobType: unknown, output: Record<string, unknown>): void {
  try {
    warmCompletedJobVideo(jobType, output)
  } catch {
    /* a warm-up is best effort */
  }
}

async function pluginMarkJobCompleted(
  jobId: string,
  output: Record<string, unknown>,
  extraColumns?: Record<string, unknown>,
): Promise<boolean> {
  const { data, error } = await supabase.from("jobs").select("output_data, input_data, job_type, user_id, should_watermark").eq("id", jobId).single()
  if (error) {
    throw new Error(`Failed to read output_data for job ${jobId}: ${error.message}`)
  }
  const existing = (data?.output_data as Record<string, unknown> | null) ?? {}
  // A run that used the route: its route links and task ids are held where the owner cannot read them (./routed-plugin-output.ts).
  const merged = withoutVideoRouteSecrets({ ...withRouteValuesRestored(existing), ...output })
  const nextOutput = pluginOutputToWrite(jobId, merged, { request: (data as { input_data?: unknown } | null)?.input_data, stored: existing })
  // A routed run whose result is not a file of this install is never
  // completed (and charged) without it: final, failed and refunded by the
  // plugin's failure path (as the completion funnel does, lib/job-finalize.ts).
  const heldResult = (["videoUrl", "imageUrl", "audioUrl"] as const).filter((key) => typeof merged[key] === "string" && nextOutput[key] === undefined)
  if (heldResult.length > 0) {
    console.error(`[private-plugins] job ${jobId}: a routed run's result (${heldResult.join(", ")}) is not a file of this install's storage; not completed`)
    throw new DeterministicJobError(ROUTED_RESULT_NOT_STORED_MESSAGE)
  }
  // A finished video the clients play: its CDN light copies are warmed for the first viewer (never awaited).
  const jobType = (data as { job_type?: unknown } | null)?.job_type
  // `output` merges into output_data; `extraColumns` (optional) spread as real
  // jobs-table COLUMNS (video-analysis writes provider_cost this way). markJobCompleted
  // spreads its `fields` as UPDATE columns, so output_data + extraColumns land together.
  const outcome = await markJobCompletedDetailed(jobId, {
    output_data: nextOutput,
    ...(extraColumns ?? {}),
    ...assemblyRecoveryColumns(jobId, jobType, nextOutput, data?.user_id, data?.should_watermark),
  })
  if (outcome === "completed") {
    warmAfterCompletion(jobType, nextOutput)
    return true
  }

  // A POLICY outcome is unambiguous and already written: `blocked` failed the
  // row and refunded (D19) — or, a content check's block of a job with a ready
  // managed charge, kept that charge (decided 2026-12-09: the managed settle
  // then refuses a settle of the failed job at 0) — `held` parked it at `pending_review` with the
  // credits still reserved. Return the plugin's "skip the commit" answer
  // straight away — the ambiguity probe below would read a `pending_review` row
  // and throw "still live" into the worker catch, which is exactly how a hold
  // would turn itself into a retry loop.
  if (outcome === "blocked" || outcome === "held") return false

  // `lost_race` intentionally covers both a terminal CAS loss and a PostgREST
  // error. Resolve that ambiguity before a plugin deletes staged media or skips
  // settlement. An exact completed payload means the UPDATE committed and only
  // its response was lost; a still-live row is retryable infrastructure
  // failure, never a cancellation.
  const { data: terminal, error: terminalError } = await supabase
    .from("jobs")
    .select("status,output_data")
    .eq("id", jobId)
    .single()
  if (terminalError) {
    throw new Error(`Failed to verify completion outcome for job ${jobId}: ${terminalError.message}`)
  }
  const terminalRow = terminal as {
    status?: unknown
    output_data?: unknown
  } | null
  const { deliveryMode, videoUrl: _firstClip, assemblyInputsPending: _pending, ...delivered } = nextOutput
  const recovered = deliveryMode === "separate_clips" && Array.isArray(delivered.unassembledClips) &&
    (terminalRow?.output_data as { deliveryMode?: unknown } | null)?.deliveryMode === "simple_cuts" &&
    jsonContains(terminalRow?.output_data, delivered)
  if (terminalRow?.status === "completed" && (jsonContains(terminalRow.output_data, nextOutput) || recovered)) {
    warmAfterCompletion(jobType, nextOutput)
    return true
  }
  // IN_FLIGHT, not a hand-rolled list: `pending_review` is in-flight (D14), and
  // a job parked on a reviewer is emphatically still live. Reading it as
  // terminal would answer a silent `false`, which a plugin takes as
  // "cancelled — delete the staged media".
  if ((IN_FLIGHT_JOB_STATUSES as readonly string[]).includes(String(terminalRow?.status))) {
    throw new Error(`Job ${jobId} is still live after its completion CAS failed`)
  }
  return false
}

/**
 * `tk.jobs.clearReconcileSentinel` — nulls the reconcile sentinel fields so
 * the cron doesn't treat an in-flight pro-engine run as a stale pickup.
 * Precedent: `workers/handlers/ffmpeg.ts:482-497` (add-captions→render
 * handoff, same two-field update).
 */
async function clearReconcileSentinel(jobId: string): Promise<void> {
  await supabase
    .from("jobs")
    .update({ provider_kind: null, provider_call_started_at: null })
    .eq("id", jobId)
}

/**
 * `tk.jobs.readJob` — narrow jobs-row read for the seed lane. Returns the
 * job's id/status/user_id/output_data/error_message, or null when the row is
 * absent. `output_data` (and `user_id`/`error_message`) normalize to null when
 * unset so the shape is exactly the contract's.
 *
 * `job_type` + `input_data` (2026-07-21, gvp stop/continue): the continue
 * route validates the parent's type and rebuilds the run payload from its
 * input — additive-optional in the contract mirror, so a plugin built
 * against the widened surface runtime-guards their presence.
 *
 * WHAT `job_type` ACTUALLY CONTAINS (read this before writing a guard on it):
 * for anything the video worker has picked up, the BULLMQ QUEUE NAME — the
 * pickup CAS in `workers/video-worker.ts` OVERWRITES the column with
 * `job.name` unconditionally (it is not a backfill of a null column; the
 * gallery allowlists depend on the rewrite). So `row.job_type !== "<the type
 * my route admitted>"` is correct ONLY for a lane that inserts and enqueues
 * under the SAME string — which is exactly what generate-video-pro does on
 * purpose. A lane that admits X and enqueues Y must accept BOTH spellings, or
 * its own parent-validation will 400 every real job once a worker touches it.
 * That is the failure that left the Scene3D advanced preview lane dark for a
 * day (private plugins PR #467). Before pickup the column still holds what the
 * inserter wrote, so a guard that accepts only the queue name is wrong in the
 * other direction — accept the pair.
 */
type PluginJobRow = {
  id: string
  status: string
  user_id: string | null
  output_data: Record<string, unknown> | null
  error_message: string | null
  job_type?: string
  input_data?: Record<string, unknown> | null
}

const JOB_ROW_COLUMNS = "id,status,user_id,output_data,error_message,job_type,input_data"

function toPluginJobRow(data: unknown): PluginJobRow {
  const row = data as {
    id: string
    status: string
    user_id: string | null
    output_data: Record<string, unknown> | null
    error_message: string | null
    job_type: string
    input_data: Record<string, unknown> | null
  }
  return {
    id: row.id,
    status: row.status,
    user_id: row.user_id ?? null,
    // Without the values a routed run's writes held (only the checkpoint read gives them back: ./routed-plugin-output.ts).
    output_data: withoutRouteHeld(row.output_data ?? null),
    error_message: row.error_message ?? null,
    job_type: row.job_type,
    input_data: row.input_data ?? null,
  }
}

async function readJob(jobId: string): Promise<PluginJobRow | null> {
  const { data } = await supabase.from("jobs").select(JOB_ROW_COLUMNS).eq("id", jobId).maybeSingle()
  if (!data) return null
  return toPluginJobRow(await pluginReadOf(data))
}

/**
 * Who a plugin's job reads are read for: a reader who is not an admin (a
 * plugin shows its owner what it reads). These reads hand rows to a caller,
 * so a record that cannot be read withholds, as on any read.
 */
const PLUGIN_READER = Object.freeze({ isAdmin: false })

/**
 * A job row as a plugin reads it: a failed job's failure text as a reader who
 * is not an admin reads it: a job whose request the content check answered
 * keeps it for admins (lib/provider-words-readers.ts).
 */
async function pluginReadOf(data: unknown): Promise<unknown> {
  const [judged] = await jobsFailureTextFor([data as Record<string, unknown>], PLUGIN_READER)
  return judged ?? data
}

/**
 * The prompt funnel for a prompt a plugin assembled. A content-guard refusal
 * (the funnel's one throw) reaches the plugin as the sendable `PluginHttpError`
 * every other host refusal is, carrying the block as its cause, so a job
 * handler is still failed for good and refunded.
 */
function policeForPlugin(assembly: Parameters<typeof applyPromptPolicies>[0]): ReturnType<typeof applyPromptPolicies> {
  try {
    return applyPromptPolicies({ ...assembly })
  } catch (err) {
    throw pluginHttpRefusalOf(err) ?? err
  }
}

/**
 * The `PluginHttpError` for a refusal of the request itself, or null for any
 * other failure. Each status + body is exactly the one `sendInternalError`
 * (`lib/http-errors.ts`) answers for the same error, so a plugin route refuses
 * like a core route does.
 */
function pluginHttpRefusalOf(err: unknown): PluginHttpError | null {
  if (isGenerationSessionNotFound(err)) {
    return new PluginHttpError(404, { error: { code: "not_found", message: err.message } }, err)
  }
  if (isInvalidClientOrigin(err)) {
    return new PluginHttpError(400, {
      error: { code: "validation_error", message: err.message, issues: [{ path: "origin", message: CLIENT_ORIGIN_RULE }] },
    }, err)
  }
  const blocked = jobBlockOf(err)
  if (blocked) return new PluginHttpError(422, jobBlockedBody({ userMessage: blocked.message }), err)
  return null
}

/**
 * A plugin's new job row with its output held as every toolkit write holds a
 * routed run's (./routed-plugin-output.ts): a row copied from one that used
 * the route (a fork of a run) keeps its route links and task ids out of the
 * owner's reach. Decided by what the row itself holds; any other row is
 * inserted exactly as given.
 */
function withRouteValuesHeldOnInsert<R extends Record<string, unknown>>(row: R): R {
  const output = row.output_data
  if (output === null || typeof output !== "object" || Array.isArray(output)) return row
  const held = pluginOutputToWrite(null, output as Record<string, unknown>, { request: row.input_data })
  return held === output ? row : { ...row, output_data: held }
}

/**
 * `tk.http.insertJobWithProvenance` — `insertJobIdempotent` for a plugin
 * route: the request's session, origin, surface and payer pair are stamped and
 * the job-policy gate runs, exactly as for a core route's job. A refusal of the
 * request becomes a sendable `PluginHttpError`; anything else is re-thrown.
 */
async function insertJobWithProvenance(
  req: FastifyRequest,
  row: Record<string, unknown> & { user_id: string },
  idempotencyKey: string | null | undefined,
): Promise<{ id: string; created: boolean }> {
  try {
    const result = await insertJobIdempotent<{ id: string }>(req, withRouteValuesHeldOnInsert(row), idempotencyKey)
    return { id: result.row.id, created: result.created }
  }
  catch (err) {
    throw pluginHttpRefusalOf(err) ?? err
  }
}

/**
 * `tk.http.insertJobWithIdempotencyKey` — the plugin contract's own insert
 * lane. The row is the plugin's: the calling surface (when `req` is given,
 * `requestJobSource`: a surface server code vouched for on an internal hop,
 * an MCP tool's, else the request's own) goes UNDER it, so the plugin's own
 * columns win, as in
 * `insertJob`; the P14 payer pair from `billingContext` goes OVER it, the ONE
 * exception to caller-wins, as in `withJobProvenance`. No session or origin is
 * stamped: that is `insertJobWithProvenance`. A new row of a request the engine
 * made is kept as a step of its run, as in `insertJob`.
 *
 * The row passes the same request gate as every other job
 * (`insertStampedJobIdempotent`) before it exists. A refusal rejects with the
 * `PluginHttpError` the provenance funnel throws for it (422 job_blocked);
 * anything else (the database) is re-thrown unchanged.
 */
async function insertJobWithIdempotencyKey(
  data: Record<string, unknown> & { user_id: string },
  idempotencyKey: string | null | undefined,
  billingContext?: PluginBillingContext,
  req?: FastifyRequest,
): Promise<{ id: string; created: boolean }> {
  // Never a parent's surface: this lane stamps no `parent_job_id`, and a row
  // that carried its parent's surface without it would read as a top-level job
  // of that caller everywhere a child is told apart by its parent (an app's
  // spend cap, webhooks, the lists). A child request on this lane records the
  // hop, `internal`, as it always has.
  const surface = req ? stampedSourceColumns(requestJobSource(req)) : {}
  const row = withRouteValuesHeldOnInsert({ ...surface, ...data, ...billingPairColumns(billingContext) })
  try {
    const result = await insertStampedJobIdempotent<{ id: string }>(row, idempotencyKey)
    if (req && result.created) await keepStepsOfRun(req, [result.row.id])
    return { id: result.row.id, created: result.created }
  }
  catch (err) {
    throw pluginHttpRefusalOf(err) ?? err
  }
}

/**
 * The typed error `tk.jobs.readJobStrict` throws when the DATABASE failed.
 * A plugin cannot import this class across the boundary, so it identifies it
 * the way it identifies `JobStopRequestedError`: by `.name === "JobReadError"`
 * (and `.retryable === true`, `.code === "job_read_failed"`). The message is
 * the one a caller may show: it says the READ failed, never that the job is
 * missing, and carries none of the database's own text.
 */
export class JobReadError extends Error {
  readonly retryable = true
  readonly code = "job_read_failed"
  constructor() {
    super("Could not read the job just now (the database did not answer). Try again in a moment.")
    this.name = "JobReadError"
  }
}

/**
 * `tk.jobs.readJobStrict` — `readJob`'s twin that tells a database ERROR apart
 * from a row that is genuinely absent. `readJob` drops the Supabase error and
 * returns null, so a blip reads as "no such job" (a 404, or "not your tracks")
 * and the caller blames the user for an outage. This returns null ONLY when the
 * query succeeded and found no row; on an error it logs the detail server-side
 * and throws a `JobReadError` (retryable).
 *
 * Additive on purpose: `readJob` is unchanged, so a plugin built before this
 * member behaves exactly as before. A plugin feature-detects it
 * (`tk.jobs.readJobStrict ?? tk.jobs.readJob`), and an older host without it
 * leaves the plugin on `readJob`.
 */
async function readJobStrict(jobId: string): Promise<PluginJobRow | null> {
  const { data, error } = await supabase.from("jobs").select(JOB_ROW_COLUMNS).eq("id", jobId).maybeSingle()
  // 22P02 = invalid_text_representation: `jobs.id` is a UUID, so a malformed id
  // (`not-a-uuid` in a path param) can match no row. That is a client error, and
  // the right answer is "absent" (a 404) — NOT a retryable outage a client would
  // loop on. Every other database error is still an honest, retryable failure.
  if (error?.code === "22P02") return null
  if (error) {
    console.error(`[private-plugins/jobs] readJobStrict(${jobId}) database error:`, error.message)
    throw new JobReadError()
  }
  if (!data) return null
  return toPluginJobRow(await pluginReadOf(data))
}

/**
 * `tk.jobs.markJobFailed` — route-side CAS fail for SYNCHRONOUS priced routes
 * (first consumer: `/v1/recast/revise`, which has no worker to own its
 * failure path). Flips only LIVE rows — the same live-status gate as the
 * worker failure paths (`workers/video-worker.ts`) so a concurrent
 * completion/cancel is never clobbered — and reports whether WE flipped it
 * (the caller refunds only on true, mirroring the worker's only-if-we-flipped
 * refund discipline).
 */
async function pluginMarkJobFailed(jobId: string, errorMessage: string, detail?: string | null): Promise<boolean> {
  // The BODY moves to the one failure writer; `tk.jobs.markJobFailed`'s surface
  // (and its refund-only-on-true contract above) is unchanged, so no plugin
  // contract bump. `redactProviderDetail(undefined)` is coalesced to null on
  // purpose: this writer has always written the column unconditionally, and
  // omitting the key would mean "leave whatever is there" instead.
  // A plugin's detail is its own, written for operators: kept for admins
  // (lib/admin-only-detail.ts, decided 2026-12-13).
  return markJobFailed(jobId, {
    error_message: errorMessage,
    error_detail: adminOnlyDetail(redactProviderDetail(detail)),
  })
}

/**
 * `tk.jobs.markJobFailedWithOutput` — the same CAS fail, keeping a structured
 * result on the failed row.
 *
 * `output_data` rides the one failure writer's `extra` passthrough, so the
 * status flip, the live-status CAS, the 500-character message slice and the
 * `completed_at` stamp are the SAME statement a plain failure makes — there is
 * no second failure writer here, which is the property `lib/job-failure.ts`
 * exists to keep.
 *
 * Its one consumer is a Pro 3D scene whose draft was refused by the visual
 * reviewer and RETAINED: the row stays `failed` under `SCENE_QUALITY_FAILED`
 * and points at the revision, delivery, poster and findings report the run
 * published before it settled. The producer never puts a media URL in here.
 */
async function pluginMarkJobFailedWithOutput(jobId: string, errorMessage: string,
  outputData: Record<string, unknown>, detail?: string | null): Promise<boolean> {
  // A run that used the route: its route links and task ids are held where
  // the owner cannot read them, as every toolkit write holds them
  // (./routed-plugin-output.ts). The stored row is read for the request and
  // for what earlier writes held; a read that fails leaves the decision to
  // what is written and what this process handed the job.
  type StoredRow = { output_data?: unknown; input_data?: unknown }
  let row: StoredRow | null = null
  try {
    const { data } = await supabase.from("jobs").select("output_data, input_data").eq("id", jobId).maybeSingle()
    row = (data as StoredRow | null) ?? null
  } catch {
    row = null
  }
  return markJobFailed(jobId, {
    error_message: errorMessage,
    // Kept for admins, as `pluginMarkJobFailed`'s.
    error_detail: adminOnlyDetail(redactProviderDetail(detail)),
    extra: { output_data: pluginOutputToWrite(jobId, withoutVideoRouteSecrets(outputData), { request: row?.input_data, stored: row?.output_data }) },
  })
}

/**
 * `tk.jobs.refundJobCredits` — exposes the worker-layer refund to routes.
 * Falsy usageLogId no-ops (the reserve never landed / was already aborted);
 * a plain string reason always refunds (`workers/shared.ts` treats a string
 * as carrying no post-delivery signal — correct for pre-provider revise
 * failures, the only kind a synchronous route produces).
 */
async function pluginRefundJobCredits(usageLogId: string, jobId: string, reason: string): Promise<void> {
  if (!usageLogId) return
  await refundJobCredits(usageLogId, jobId, reason)
}

/**
 * `tk.jobs.hasWaivingRecastRun` — the recast direction gate's re-take waiver
 * predicate as ONE dedicated query. Deliberately NOT the generic select
 * mirror: the predicate needs six filters plus an OR, and `maybeSingle()`
 * would ERROR on any user with ≥2 completed runs — hence `.limit(1)`.
 * Waives iff a completed recast PLANNING row (never `recast-revise` rows —
 * a paid revise must not disarm the gate) exists for this user + workflow +
 * analysis, AND it either predates the gate cutover or itself carried
 * direction.
 */
async function hasWaivingRecastRun(q: {
  userId: string
  workflowId: string
  analysisJobId: string
  cutoverIso: string
}): Promise<boolean> {
  const { data } = await supabase
    .from("jobs")
    .select("id")
    .eq("user_id", q.userId)
    .eq("workflow_id", q.workflowId)
    .eq("app_slug", "recast")
    .eq("status", "completed")
    .eq("input_data->>type", "recast")
    .eq("input_data->>analysisJobId", q.analysisJobId)
    .or(`created_at.lt.${q.cutoverIso},input_data->direction.not.is.null`)
    .limit(1)
  return Array.isArray(data) && data.length > 0
}

/**
 * `tk.pipelines.getSnapshot` — user-scoped status/progress read for a seeded
 * run. Three reads: the ownership-scoped `pipelines` row (`.eq("user_id",
 * userId)` → null on a foreign caller or a missing id, since the service-role
 * client bypasses RLS — same enforcement `routes/pipelines.ts`'s
 * `GET /v1/pipelines/:id` applies), the `pipeline_stages` list ordered by
 * `stage_order` (mirrors `ee/pipelines/engine.ts`'s stage read), and — only
 * when a final asset exists — the `assets.r2_url` lookup that resolves
 * `final_output_asset_id` → a public `finalOutputUrl` (the same asset-id → URL
 * resolution the pipeline stages use, e.g. `locations.ts`'s `assetUrlForId`).
 * Field mapping matches `PipelineSnapshot` (camelCase keys).
 *
 * Error handling mirrors `routes/pipelines.ts`'s `GET /v1/pipelines/:id`
 * (500-on-error vs 404-on-missing): a DB fault on the PRIMARY pipelines read
 * THROWS so the consuming route can surface a 500 — swallowing it to `null`
 * would be indistinguishable from not-found/ownership-fail (a transient fault
 * would read as a spurious "not found" under status polling). The follow-up
 * stages / asset reads degrade gracefully (empty stages / null URL) but log
 * the swallowed error so the partial degradation stays observable.
 */
async function getPipelineSnapshot(
  pipelineId: string,
  userId: string,
): Promise<PipelineSnapshot | null> {
  const { data: pipelineData, error: pipelineError } = await supabase
    .from("pipelines")
    .select(
      "id,status,current_stage,spent_credits,reserved_credits,upfront_credit_estimate,final_output_asset_id,failure_reason,current_progress_message",
    )
    .eq("id", pipelineId)
    .eq("user_id", userId)
    .maybeSingle()
  if (pipelineError) {
    throw new Error(
      `Failed to read pipeline snapshot for ${pipelineId}: ${pipelineError.message}`,
    )
  }
  if (!pipelineData) return null
  const pipeline = pipelineData as {
    id: string
    status: string
    current_stage: string | null
    spent_credits: number | null
    reserved_credits: number | null
    upfront_credit_estimate: number | null
    final_output_asset_id: string | null
    failure_reason: string | null
    current_progress_message: string | null
  }

  const { data: stages, error: stagesError } = await supabase
    .from("pipeline_stages")
    .select("stage_name, status")
    .eq("pipeline_id", pipelineId)
    .order("stage_order", { ascending: true })
  if (stagesError) {
    // Non-fatal: return the snapshot with an empty stage list rather than
    // failing the whole read — but log so the blanked list is observable.
    console.error(
      `[private-plugins/pipelines] Failed to read stages for pipeline ${pipelineId}:`,
      stagesError.message,
    )
  }
  const stageRows = (stages ?? []) as Array<{ stage_name: string; status: string }>

  let finalOutputUrl: string | null = null
  if (pipeline.final_output_asset_id) {
    // restricted-read: the column is read and a restricted output answers no address, below
    const { data: asset, error: assetError } = await supabase
      .from("assets")
      // fileless-read: the pipeline's final output by id; a row with no address answers no finalOutputUrl, below
      .select(`r2_url, ${RESTRICTED_ASSET_COLUMN}`)
      .eq("id", pipeline.final_output_asset_id)
      .maybeSingle()
    if (assetError) {
      // Non-fatal: leave finalOutputUrl null rather than failing the read —
      // but log so the missing URL is observable.
      console.error(
        `[private-plugins/pipelines] Failed to resolve final output URL for pipeline ${pipelineId}:`,
        assetError.message,
      )
    }
    const finalAsset = asset as { r2_url: string | null; restricted_at?: string | null } | null
    finalOutputUrl = finalAsset?.restricted_at ? null : (finalAsset?.r2_url ?? null)
  }

  return {
    id: pipeline.id,
    status: pipeline.status,
    currentStage: pipeline.current_stage ?? null,
    stages: stageRows.map((s) => ({ stageName: s.stage_name, status: s.status })),
    spentCredits: pipeline.spent_credits ?? 0,
    reservedCredits: pipeline.reserved_credits ?? 0,
    upfrontCreditEstimate: pipeline.upfront_credit_estimate ?? 0,
    finalOutputUrl,
    failureReason: pipeline.failure_reason ?? null,
    progressMessage: pipeline.current_progress_message ?? null,
  }
}

/**
 * Which table each library kind is stored in.
 *
 * The contract names the four kinds as the TABLES they are (`"creatures"`),
 * because that is the vocabulary a route reads and writes; core's own map is
 * keyed by the singular node kind. This is the two-line bridge between them,
 * and it exists so the query below can index core's map LITERALLY —
 * `entity-scope-guard` recognises `.from(ENTITY_TABLE[…])` and a bare
 * variable is invisible to it (skipped, not approved).
 */
const PLUGIN_ENTITY_KIND: Record<PluginEntityTable, EntityNodeKind> = {
  characters: "character",
  locations: "location",
  objects: "object",
  creatures: "creature",
}

/**
 * `tk.entities.listOwned` — the caller's own rows of one library kind.
 *
 * The read carries the caller's ordering and cap because it hands back a
 * resolved array: a caller cannot re-bound rows it has already been given, so
 * an unbounded read here would be an unbounded read forever.
 */
async function listOwnedEntities(
  userId: string,
  kind: PluginEntityTable,
  columns: string,
  read: PluginEntityRead,
): Promise<Array<Record<string, unknown>>> {
  const { data, error } = await entityOwnerFilter(
    supabase
      .from(ENTITY_TABLE[PLUGIN_ENTITY_KIND[kind]])
      .select(columns)
      .order(read.orderBy, { ascending: read.ascending })
      .limit(read.limit),
    userId,
  )
  if (error) throw new Error(`Failed to read the ${kind} library: ${error.message}`)
  return (data ?? []) as unknown as Array<Record<string, unknown>>
}

/**
 * `tk.jobs.readJobsOwnedBy` — the status of these jobs, for this user.
 *
 * The owner predicate is part of the query, never a post-filter, so an id the
 * caller does not own is simply not in the answer and "not yours" and "does
 * not exist" stay the same fact.
 */
async function readJobsOwnedBy(
  userId: string,
  jobIds: readonly string[],
): Promise<PluginOwnedJobRow[]> {
  const ids = [...new Set(jobIds)].filter((id) => id.length > 0)
  if (ids.length === 0) return []

  const { data, error } = await supabase
    .from("jobs")
    .select("id, status, output_data, error_message, error_hint")
    .in("id", ids)
    .eq("user_id", userId)
    // A job in the Trash (migration 561) is not in the answer, like one that
    // is not the caller's: what a plugin shows its owner never names a deleted job.
    .is(TRASHED_JOB_COLUMN, null)
  if (error) throw new Error(`Failed to read jobs: ${error.message}`)

  // Their failure text as a reader who is not an admin reads it: one read for them all (pluginReadOf).
  // What the plugin shows its owner names no provider where the deployment
  // hides them: the failure text and the output's notices, never a status, a
  // result or a key, so the plugin finds every result and task where it was
  // stored (lib/provider-words.ts, lib/public-job-data.ts `jobOutputWordsShown`).
  const judged = await jobsFailureTextFor((data ?? []) as unknown as Array<Record<string, unknown>>, PLUGIN_READER)
  return judged.map(jobRowWithoutProviderNames).map((raw) => ({
    id: raw.id as string,
    status: (raw.status as string) ?? "pending",
    // `output_data` can carry server-only fields (a remux base, `__` resume
    // checkpoints), and a landed result is persisted on a document that can
    // later be shared by link.
    output_data: jobOutputWordsShown(redactPrivateJobOutput(
      (raw.output_data as Record<string, unknown> | null) ?? null,
    )),
    error_message: (raw.error_message as string | null) ?? null,
    // The user-safe failure verdict (migration 376) — a plugin reads a child's
    // failure class here rather than guessing it from `error_message`.
    error_hint: (raw.error_hint as PluginJobErrorHint | null | undefined) ?? null,
  }))
}

const OWNED_RAW_JOB_COLUMNS = "id,status,input_data,output_data,created_at,completed_at,error_hint"

/**
 * `tk.jobs.readOwnedJob` — one job, for its owner, with `input_data` and
 * `output_data` RAW (server-only `__` keys included). Server-side only: unlike
 * `readJobsOwnedBy`, nothing is redacted, because the caller acts on the job's
 * hidden inputs and never returns them.
 *
 * The owner predicate is part of the query, so "not yours" and "does not
 * exist" stay the same null. A malformed id (22P02) is absent too; any other
 * database error throws `JobReadError`, like `readJobStrict`.
 */
async function readOwnedJob(jobId: string, userId: string): Promise<PluginOwnedRawJob | null> {
  const { data, error } = await supabase
    .from("jobs")
    .select(OWNED_RAW_JOB_COLUMNS)
    .eq("id", jobId)
    .eq("user_id", userId)
    // A job in the Trash (migration 561) reads as absent, like one that is not theirs.
    .is(TRASHED_JOB_COLUMN, null)
    .maybeSingle()
  if (error?.code === "22P02") return null
  if (error) {
    console.error(`[private-plugins/jobs] readOwnedJob(${jobId}) database error:`, error.message)
    throw new JobReadError()
  }
  if (!data) return null
  const row = data as unknown as Record<string, unknown>
  return {
    id: row.id as string,
    status: row.status as string,
    input_data: (row.input_data as Record<string, unknown> | null) ?? {},
    // Without the values a routed run's writes held (only the checkpoint read gives them back: ./routed-plugin-output.ts).
    output_data: withoutRouteHeld((row.output_data as Record<string, unknown> | null) ?? null),
    created_at: row.created_at as string,
    completed_at: (row.completed_at as string | null) ?? null,
    error_hint: (row.error_hint as PluginJobErrorHint | null | undefined) ?? null,
  }
}

/** Trusted submission records are available only through an owner-scoped read. */
async function readJobSubmissionsOwnedBy(userId: string, jobIds: ReadonlyArray<string>) {
  const ids = [...new Set(jobIds)].filter((id) => id.length > 0)
  if (!ids.length) return []
  const { data, error } = await supabase.from("jobs").select("id, submission_context").eq("user_id", userId).in("id", ids)
  if (error) throw new Error("Failed to read job submission records")
  return (data ?? []).flatMap((row) => row.submission_context && typeof row.submission_context === "object" && !Array.isArray(row.submission_context)
    ? [{ id: row.id as string, submission_context: row.submission_context as Record<string, unknown> }] : [])
}


/**
 * `tk.http.internalRequest` — a plugin route reaching another `/v1` route.
 *
 * The same shape and the same trust model as `lib/mcp/internal-request.ts`,
 * with the caller's id added: the outer route has a `userId` but no JWT it
 * could replay. A caller's headers never carry identity, billing or transport
 * ({@link callerHeaders}): those come only from the typed options, and a body
 * always goes out as JSON. The payload's `userId` is pinned to `opts.userId`
 * ({@link pinPayloadToCaller}), so the body cannot pick the identity either.
 * The request acts as `opts.userId` and nobody else. (MCP's `mcpInject` and
 * the trend routes' `engineRequest` do not pin the body: on those hops a body
 * `userId` still decides the identity, so server code composes those bodies
 * and never relays a caller's `userId`.)
 *
 * Provenance is opt-in ({@link pluginSubmissionScope}): the job the route
 * creates carries only the `origin` / `sessionId` declared in
 * `opts.provenance`, held to the outer caller's grant; a payload's are
 * ignored, and a `workerRequest` child (a parent job) carries neither.
 *
 * A refusal of the options themselves (a payload that cannot be checked, a
 * `request` of another user) is a 400 `PluginHttpError`, and nothing is sent.
 */

/**
 * The body an internal request sends, with its identity pinned to the caller.
 *
 * The auth hook reads an internal request's user from `body.userId` before
 * the `x-internal-user-id` header, so a payload that carries a `userId` — a
 * plugin forwarding a record its own caller supplied, say — would otherwise
 * decide whom the request acts as. Here the payload is serialized exactly as
 * light-my-request would put it on the wire (so a `toJSON`, a getter or a
 * class instance is checked as the route will see it), and a top-level
 * `userId` that is not the caller's is replaced by the caller's. A payload
 * without one gets none added and one that already names the caller is left
 * alone, so every legitimate body goes out byte-identical. The caller's
 * object is never mutated.
 *
 * Only a JSON-serializable object can be checked. A string, a Buffer, a typed
 * array or a stream is sent raw and parsed by whatever content type rides with
 * it (JSON, form-encoded), so it is refused rather than sent unchecked; so is a
 * FormData, URLSearchParams or Blob, which would otherwise go out as `{}`. The
 * refusal is a 400 `PluginHttpError` (`validation_error`), shaped like the
 * toolkit's other refusals of a bad option.
 */
export function pinPayloadToCaller(payload: object, userId: string): object {
  const refuse = () => {
    const message = "tk.http.internalRequest: payload must be a plain object (a string, Buffer, typed array or stream cannot be checked for the caller's identity)"
    return new PluginHttpError(400, { error: { code: "validation_error", message } }, new Error(message))
  }
  if (
    typeof payload !== "object" || payload === null || Buffer.isBuffer(payload) || ArrayBuffer.isView(payload)
    || payload instanceof ArrayBuffer || typeof (payload as { pipe?: unknown }).pipe === "function"
    || NON_JSON_BODY_TAGS.has(Object.prototype.toString.call(payload))
  ) throw refuse()
  const json = JSON.stringify(payload) as string | undefined
  if (json === undefined) throw refuse()
  const wire = JSON.parse(json) as unknown
  if (typeof wire !== "object" || wire === null) throw refuse()
  if (!Array.isArray(wire) && Object.hasOwn(wire, "userId") && (wire as Record<string, unknown>).userId !== userId) {
    (wire as Record<string, unknown>).userId = userId
  }
  return wire
}

/** Bodies that are not JSON (they would serialize to `{}`), refused like a string. */
const NON_JSON_BODY_TAGS: ReadonlySet<string> = new Set(["[object FormData]", "[object URLSearchParams]", "[object Blob]", "[object File]"])

/** A header name as a literal piece of a pattern. */
const literalHeader = (name: string): string => name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// The lane headers name a slot a caller holds or a coordinator a child belongs
// to, and the step header the run a call is made for: only the host's own
// internal callers set them, never plugin code.
const HOST_OWNED_HEADER = new RegExp(
  `^(x-internal-.*|x-app-run|x-web-free-mode|${WORKSPACE_HEADER_LOWER}|${literalHeader(LANE_LEASE_HEADER)}|${literalHeader(LANE_PARENT_HEADER)}|${literalHeader(STEP_OF_RUN_HEADER)}|authorization|cookie|content-type|content-length|host)$`,
  "i",
)

/**
 * A caller's extra headers, without any the request's identity, billing or
 * transport rests on. Who the request acts as, which workspace pays, whether
 * it is an app run or a free-mode surface, and how its body is framed and
 * parsed are decided by the typed options and this module alone; a header of
 * the same name, in any letter case, is dropped rather than left to race the
 * one set here. What remains (an `idempotency-key`, say) passes through.
 */
// A worker job's import rights are its route's (`importRightsOf`,
// workers/shared.ts): the way the caller came in, the connected app and grant
// it came through, the lane a run's own job is recorded in, and the request a
// run's dub spends its confirmation under (one request across its jobs would
// let one confirmation open several imports). A plugin enqueues jobs with
// free-form data, so these keys are dropped from it as the host-owned headers
// are from its requests: a plugin cannot name a way in it does not have.
// (`confirmationId` stays: a confirmation is checked against the job's owner,
// so it names nothing a plugin could forge.)
const IMPORT_WAY_IN_JOB_KEYS: ReadonlySet<string> = new Set(["importVia", "importAppId", "importAuthorizationId", "importLane", "importRequestId"])

/** A plugin's job data as the queue receives it: without the import way-in keys only a route sets. */
export function pluginJobData(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([name]) => !IMPORT_WAY_IN_JOB_KEYS.has(name)))
}

export function callerHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  if (!headers) return {}
  // Lower-cased the way the request is built (light-my-request lower-cases
  // names with toLowerCase, which folds some non-ASCII letters to ASCII), so
  // the check sees the name the route will.
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !HOST_OWNED_HEADER.test(name.toLowerCase())),
  )
}

async function internalRequest(app: FastifyInstance, opts: PluginInternalRequestOptions & { parentJobId?: string }) {
  // Both checks run before anything is sent; a throw here is the call's rejection.
  const payload = opts.payload !== undefined ? pinPayloadToCaller(opts.payload, opts.userId) : undefined
  return withJobSubmissionContext(pluginSubmissionScope(opts), () => app.inject({
    method: opts.method,
    url: opts.url,
    headers: {
      ...callerHeaders(opts.headers),
      "x-internal-orchestrator-secret": config.INTERNAL_ORCHESTRATOR_SECRET,
      "x-internal-user-id": opts.userId,
      ...(opts.workspaceId ? { [WORKSPACE_HEADER_LOWER]: opts.workspaceId } : {}),
      // A body is always read as JSON; a bodyless request carries no content
      // type (the JSON parser refuses an empty body).
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(payload !== undefined ? { payload } : {}),
  }))
}

/**
 * The submission scope of a plugin's internal request, built field by field
 * from what the contract declares — never a spread of the plugin's options,
 * so no undeclared key (a `source`, a `grant`, a trust flag) reaches it.
 *
 * `trustedPluginCaller` is pinned here and only here: plugin code is trusted,
 * so a route it reaches may let it name its own child job as a source
 * (`mayUseChildJobAsSource`). MCP's `mcpInject` and the trend routes'
 * `engineRequest` never set it.
 *
 * The outer caller's grant is derived from the plugin route's own `request`
 * (`hostRequestGrantOf`, read BEFORE the new scope replaces the outer one):
 * only a request object the host itself received, by the credential its auth
 * hook recorded, names one. It is carried on, so the reached route holds the
 * caller to it. A declared `sessionId` rides only when that grant is known; a
 * child job (a parent) carries no provenance at all.
 */
function pluginSubmissionScope(opts: PluginInternalRequestOptions & { parentJobId?: string }) {
  const request = opts.request
  if (request && request.userId !== opts.userId) {
    // A bad option, refused as the toolkit refuses a request: shaped to be
    // sent (a 400), never a 500 — and nothing is sent.
    const message = "internalRequest: `request` belongs to another user than `userId`"
    throw new PluginHttpError(400, { error: { code: "validation_error", message } }, new Error(message))
  }
  const grant = request ? hostRequestGrantOf(request) : undefined
  const declared = opts.parentJobId === undefined ? opts.provenance : undefined
  const origin = typeof declared?.origin === "string" ? declared.origin : undefined
  const sessionId = grant !== undefined && typeof declared?.sessionId === "string" ? declared.sessionId : undefined
  return {
    userId: opts.userId,
    method: opts.method,
    url: opts.url,
    ...(opts.jobSubmission ? { jobSubmission: opts.jobSubmission } : {}),
    ...(opts.parentJobId !== undefined ? { parentJobId: opts.parentJobId } : {}),
    trustedPluginCaller: true,
    ...(origin !== undefined || sessionId !== undefined
      ? { provenance: { ...(origin !== undefined ? { origin } : {}), ...(sessionId !== undefined ? { sessionId } : {}) } }
      : {}),
    ...(grant !== undefined ? { grant } : {}),
  }
}

/**
 * `tk.http.workerRequest` — `internalRequest` against the app the host binds
 * (`BuildToolkitOptions.workerApp`). `parentJobId` rides into the submission
 * scope through `withJobSubmissionContext`, never into a header or the body.
 */
function workerRequestVia(workerApp: () => Promise<FastifyInstance>) {
  return async (opts: PluginInternalRequestOptions & { parentJobId?: string }) => {
    // Refuse a malformed id before the worker builds its app for nothing.
    if (opts.parentJobId !== undefined) assertParentJobId(opts.parentJobId)
    return internalRequest(await workerApp(), opts)
  }
}

/** The most images one `completeStructured` call carries (`llmStructuredImages`). */
const MAX_STRUCTURED_IMAGES = 5

/**
 * A `completeStructured` request's `imageUrls`, checked: at most 5 links, each
 * an https link on this deployment's own media host (`isOurCdnUrl`: the
 * R2_PUBLIC_URL origin or the exact R2_PUBLIC_FALLBACK_DOMAIN host). The call
 * is unmetered and the link is handed to a model lane that fetches it, so it
 * can never name an arbitrary host. A bad list is refused, never trimmed.
 */
export function structuredImageUrls(imageUrls: unknown): string[] {
  if (imageUrls === undefined) return []
  if (!Array.isArray(imageUrls) || imageUrls.length > MAX_STRUCTURED_IMAGES) {
    throw new Error(`tk.llm.completeStructured: imageUrls must be a list of at most ${MAX_STRUCTURED_IMAGES} links`)
  }
  return imageUrls.map((url) => {
    if (typeof url !== "string" || !isOurCdnUrl(url, config.R2_PUBLIC_URL ?? "", config.R2_PUBLIC_FALLBACK_DOMAIN ?? "")) {
      throw new Error("tk.llm.completeStructured: every imageUrls entry must be an https link on this deployment's own media host")
    }
    return url
  })
}

function assertNotLeaseKey(key: string): void {
  if (key.startsWith(LEASE_KEY_PREFIX)) throw new Error(`keys under "${LEASE_KEY_PREFIX}" belong to tk.redis.lease`)
}

/**
 * A Video Remake masking setting as this process's Cast Swap engine is
 * answered it (`tk.settings`): the face mesh only for an engine that draws it
 * (`withFaceMeshFor`), and the depth colormap, the depth model size, the
 * depth blur, the face mesh's parts (or its layers), Full depth's smallest face with mesh
 * lines and the face grow only where they change what is drawn AND the engine declares them —
 * else no key, exactly the setting before each existed. The fill `"none"`
 * first (`withFillNoneFor`): to an engine that cannot draw it (or the face
 * mesh) the whole entry is `{ mode: "off" }`, never a blur. The fill
 * `"solid"` to an engine that does not list it (`castSwap.maskFills`) goes
 * without the key, so that engine's default blur still covers the faces
 * (`withFillSolidFor`), and a blur above what the engine takes
 * (`castSwap.blurStrengthPctMax`, else 5 %) goes as that heaviest blur
 * (`withBlurStrengthFor`): an older engine's strict schema would refuse the
 * whole entry for either, and that engine would mask nothing. The mask
 * step's model only when it is not the default and the engine lists it
 * (`castSwap.maskModels`, `withMaskModelFor`), and its conditional mode only
 * to an engine that resolves it (`castSwap.maskModelAuto`,
 * `withMaskModelAutoFor`); else no key (the default model). The wide head
 * cover only to an engine that lists it (`castSwap.headCovers`,
 * `withHeadCoverFor`); else no key (every head as found). A new object.
 */
function forLoadedEngine<T extends FaceMasking>(m: T, drawsFaceMesh: boolean, cs: ReturnType<typeof getPluginSupports>["castSwap"]): T {
  const fill = withHeadCoverFor(withMaskModelAutoFor(withMaskModelFor(withBlurStrengthFor(withFillSolidFor(withFillNoneFor(m, cs, drawsFaceMesh), cs), cs), cs), cs), cs)
  const parts = withFaceMeshPartsFor(withDepthBlurFor(withDepthModelSizeFor(withDepthColormapFor(withFaceMeshFor(fill, drawsFaceMesh), cs), cs), cs), cs)
  return withFaceGrowFor(withFaceMeshMinFaceHeightFor(withFaceMeshLayersFor(parts, cs), cs), cs)
}

/**
 * Additive capability markers (`PluginCapabilities`). Frozen module constant:
 * every member is a static fact about this build, so there is nothing to
 * compute per toolkit. Add a member here WITH the feature it describes.
 */
const HOST_CAPABILITIES: PluginCapabilities = Object.freeze({
  // Per-model routing of the alternate route (lib/video-route-decision.ts): admission-time
  // decisions with service and kind, holds from `quote`, settlement from the billed cost, no fallback.
  alternateRouteV2: HOST_ROUTES_PER_MODEL,
  // The host holds and settles a plugin's routed run end to end (PluginRoutedRunPricing).
  routedRuns: HOST_ROUTES_PER_MODEL,
  // Image jobs are offered to the route service's image members (lib/image-route.ts).
  alternateImageRoute: true,
  // `alternateRoutes.routeChoices` is read: what the route cannot serve of a model it runs exclusively is hidden and refused (lib/route-choices.ts).
  routeChoices: true,
  // A `{ default: true, watch }` platform answer keeps the run on the default provider and has it reported (lib/platform-run-watch.ts).
  platformRunReports: true,
  // `tk.adminVideoRoute`: the per-model routing choices, read and changed with the admin page's rules.
  adminVideoRoute: true,
  // The alternate route's switch per model, task type and environment (lib/video-route-task-types.ts): this host has
  // it. With no `video_route_task_types` row it takes no switchable task type anywhere.
  videoRouteTaskTypes: true,
  // A routed 4K finish of a Seedance 2.5 draft is read for its whole render (lib/route-finish-budget.ts) under a job
  // budget long enough for it (lib/job-budget.ts): the route may take one.
  readsRouted4kFinishToEnd: true,
  // tk.adminPricing (where credits exist): the price list, its markups and the offers on sale (ee/billing/admin-pricing.ts).
  adminPricing: true,
  // tk.operatorAlerts: a plugin files an internal alert in the admin's list, deduplicated by key (ee/billing/video-route-alerts.ts).
  operatorAlerts: true,
  // tk.foundersSlack: a plugin posts to the founders' Slack channel through the host's webhook, deduplicated and rate-limited (ee/notifications/plugin-founders-slack.ts).
  foundersSlack: true,
  // tk.providers.defaultFor: the provider of the platform's own chain that runs a model, named (providers/serving-provider.ts).
  providerDefaults: true,
  // tk.providers.balance (where credits exist): the default provider's balance as last read (ee/billing/default-provider-balance.ts).
  providerBalance: true,
  // tk.adminPricing.sheet (where credits exist): the admin price sheet, from its route's own read (ee/billing/price-sheet-read.ts).
  adminPriceSheet: true,
  // The price sheet asks `PluginServices.priceSheet` for the words beside its prices (ee/billing/price-sheet-beside.ts), where credits exist.
  adminPriceSheetBeside: true,
  // `jobs.throwIfJobCancelled({ finishStartedVideo: true })`: a stop lets the started video finish (lib/stop-rule.ts).
  proStopFinishesSegment: true,
  // `markJobCompleted` accepts a run delivered as simple cuts or as its separate clips, and retries the assembly in the background.
  proDeliveryFallback: true,
  // Video Remake's Quality choice (lib/video-remake-quality.ts): this host reads `quality: "full" | "economy"` where it
  // reads the run (the first-Remake offer covers only the Economy run) and reads its answers. The engine honours the
  // choice only on a host that says so; on an older one it refuses the two values, as before the choice.
  castSwapQuality: true,
  mixAudioDuck: true,
  audioFxLossless: true,
  seedanceDraft: true,
  voiceChangerProRespeakSlotArgs: true,
  internalRequestProvenance: true,
  nodaroMotionMasking: true,
  seedanceRefVideoQuote: true,
  nodaroMotionPromptParts: true,
  nodaroMotionMotion: true,
  nodaroMotionSteps: true,
  // tk.settings.nodaroMotionStyle(): the admin's Style choice per Video Remake engine.
  nodaroMotionStyle: true,
  // tk.settings.nodaroMotionPromptWording(): the admin's Flex prompt wording per Video Remake engine.
  nodaroMotionPromptWording: true,
  // tk.settings.nodaroMotionStyleOnly(): the admin's style-only setting (path, engine prompt) per Video Remake engine.
  nodaroMotionStyleOnly: true,
  // tk.settings.nodaroMotionPreciseArtStyle(): the admin's opener for a Precise run with an art style per Video Remake engine.
  nodaroMotionPreciseArtStyle: true,
  // tk.settings.nodaroMotionNoPerson(): whether a direct Precise run with no pictured person sends its source clip, per Video Remake engine.
  nodaroMotionNoPerson: true,
  // A safety-block error_hint carries `subject: "prompt"` or `"audio"` when the provider's own words named the prompt or blamed the generated audio (lib/safety-block.ts).
  errorHintPromptSubject: true,
  // tk.settings.nodaroMotionPreciseStyleRoute(): whether a direct Prism Precise run with an art style runs as Flex, and who skips it.
  nodaroMotionPreciseStyleRoute: true,
  // tk.settings.nodaroMotionPreciseUpscale(): per output resolution, the Topaz target a direct Prism Precise run's take
  // is upscaled to before it is scaled back and delivered ("off": none).
  nodaroMotionPreciseUpscale: true,
  // tk.settings.nodaroMotionCustomStyle(): whether this deployment offers Video Remake's custom style (resolved here), and the admin's two LLM steps.
  nodaroMotionCustomStyle: true,
  // tk.settings.nodaroMotionPlanRoles(): whether this deployment offers Video Remake's roles planned from the prompt (resolved here), and the admin's planning step.
  nodaroMotionPlanRoles: true,
  // tk.settings.nodaroMotionPreviz(): whether this deployment accepts Video Remake's 3D previz clips (resolved here).
  nodaroMotionPreviz: true,
  // tk.settings.nodaroMotionShotLock(): the admin's shot lock per Video Remake engine.
  nodaroMotionShotLock: true,
  // tk.settings.nodaroMotionShotListFps(): the admin's frame rate for the clip a Video Remake shot list is written from;
  // the chat route carries that rate (`referenceVideoFps`, with `referenceVideoUrls` and `advancedMode`, on a Gemini model).
  nodaroMotionShotListFps: true,
  // tk.settings.nodaroMotionFlashOffer(): the admin's Offer Flash per Video Remake engine (whether every user may pick
  // its Flash choice). The retired admin-only flash-model test is no longer advertised, so no engine reads it.
  nodaroMotionFlashOffer: true,
  jobLanes: true,
  // tk.jobs.waitForJob leaves the time the awaited job waits for a slot
  // (`queued`) out of the plugin's timeout (`queueAware` below).
  queueAwareWait: true,
  // A plugin's keyed chat child call answers its first answer, never runs
  // twice and charges once (`lib/llm-chat-keyed.ts`).
  llmChatIdempotency: true,
  // POST /v1/video-scene-cuts answers a clip's measured scene cuts to a
  // child of the platform's own jobs (routes/video-scene-cuts.ts).
  videoSceneCuts: true,
  // The workflow estimate prices an llm-chat node at its own `data.expectedUsage` (ee/billing/credits.ts
  // `expectedLlmUsageOf`).
  llmChatEstimateUsage: true,
  // POST /v1/llm-chat/generate holds a plugin child call at most at its `holdCapCredits`, its charge unchanged
  // (lib/llm-hold-cap.ts).
  llmChatHoldCap: true,
  // POST /v1/video-face-mesh draws only the parts a child asks for (`parts`: the eye and lip outlines, or the lip
  // outline) and answers them (routes/video-face-mesh.ts).
  videoFaceMeshParts: true,
  // POST /v1/video-face-mesh also draws parts "contours" (the face oval, brows, nose, eyes and lips; no wireframe).
  videoFaceMeshContours: true,
  // POST /v1/video-face-mesh also takes `layers` (any set of the wireframe, eyes, lips, contours, irises and bold
  // lines) in place of `parts`, and answers them as `output_data.layers`.
  videoFaceMeshLayers: true,
  // POST /v1/mask-composite takes `faceGrowPct` from a child (the face mask widened onto the face's own skin before
  // the render) and answers `output_data.faceGrow` (routes/mask-composite.ts, providers/video/mask-face-grow.ts).
  maskCompositeFaceGrow: true,
  // POST /v1/mask-composite takes `headCover` from a child (the heads of the tracks named covered with a plain rounded
  // shape sized from each face) and answers `output_data.headCover` (routes/mask-composite.ts, providers/video/mask-head-cover.ts).
  maskCompositeHeadCover: true,
  // POST /v1/mask-composite and POST /v1/video-face-mesh take `workingCopy: true` from a child: the output video
  // encoded near-lossless for the next step (lib/working-copy-request.ts, providers/video/working-copy-encode.ts).
  workingCopyEncode: true,
  // POST /v1/video-mask takes `tracks` (one track per subject, in its output) and POST /v1/mask-erase takes
  // `eraseTracks` (whole subjects dropped by a point on one frame): providers/video/video-mask-tracks.ts.
  videoMaskTracks: true,
  // tk.media.pitchTempo takes -24..24 semitones, half steps included, in one pass (providers/video/pitch-tempo.ts
  // `PITCH_SHIFT_MAX_SEMITONES`).
  pitchTempoTwoOctaves: true,
  // /v1/generate-video takes `referenceTaskType` for Seedance 2.5 (lib/video-request-norm.ts resolves it).
  seedanceReferenceTaskType: true,
  // Video Remake's engine ids nodaro-prism / nodaro-pulse are read and answered (every earlier id still read):
  // a plugin answers them only where this is set.
  nodaroEngineIds: true,
  // Video Remake offers each engine and choice only where the deployment says so, and refuses any other by every
  // id it is named by, 503 engine_unavailable, before the plugin's route (middleware/nodaro-motion-engine.ts): a
  // plugin admits happywan and nodaro-wave-prime only where this is set.
  videoRemakeOffer: true,
  // Video Remake: the /v1/video-remake prefix beside /v1/cast-swap in every route-keyed gate, guard and hook
  // (lib/video-remake-paths.ts): a plugin registers its /v1/video-remake routes only where this is set.
  videoRemake: true,
  // /v1/generate-video takes `deferSettlement` from a plugin's own child (answered `settlementDeferred: true`): its
  // reservation stays held after it completes until tk.jobs.settleDeferredChild / releaseDeferredChild, or the
  // host's sweep, resolves it (lib/deferred-child-settlement.ts).
  deferredChildSettlement: true,
  // /v1/video-upscale takes `deferSettlement` too (providers "topaz" and "topaz-rhea", answered `settlementDeferred:
  // true`), under the "delivered" rule: the host charges such a child only when its run's completion lists it in
  // `__deliveredHeldChildren` (lib/deferred-child-request.ts), and releases it otherwise.
  deferredUpscaleSettlement: true,
  // tk.llm.completeStructured takes `imageUrls` (at most 5 https links), sent as image parts on the direct lane.
  llmStructuredImages: true,
  // tk.ffmpeg.downloadFile takes `{ timeoutMs?, signal? }`: a hard total and an abort signal.
  downloadFileBounds: true,
  // tk.storage.uploadFileToR2 takes `{ uncounted: true }`: never charged to, never given back to, anyone's storage.
  uncountedUploads: true,
  // The admin site's panel renderer (frontend/src/ee/components/admin/panels/, shipped with this build): input cells,
  // rows kept by `key` and blocks by `id`, every change sent before any other request with `changedAll`.
  panelInputCells: true,
  // The same renderer draws a `sticky` table in its own scrolling frame, its header row in sight.
  panelStickyTables: true,
  // The same renderer draws the layouts of the panels' approved designs: cards side by side (`detail-cards`), a
  // line of text with fields inside it (`sentence`), links to a block of the view (`jumps`), a group of buttons
  // one of them chosen (a `choice` field), a field whose label only a screen reader reads (`labelHidden`), and a
  // picked file's name sent beside its text (a file field's `nameField`).
  panelDetailCards: true,
  panelSentences: true,
  panelJumps: true,
  panelChoices: true,
  panelHiddenLabels: true,
  panelFileNames: true,
  // And what the screens' approved designs draw beyond those: an inner screen's back link and no language switch,
  // a heading block, chips in a table cell and words beside its text, a framed cell, a row action's style, a radio
  // option's chip, a framed detail card with bold values, a caption only a screen reader reads, a boxed checkbox,
  // and a wide text field.
  panelInnerScreens: true,
  panelHeadings: true,
  panelCellChips: true,
  panelCellAsides: true,
  panelSelectedCells: true,
  panelRowActionStyles: true,
  panelOptionChips: true,
  panelSelectedCards: true,
  panelHiddenCaptions: true,
  panelBoxedCheckboxes: true,
  panelWideFields: true,
  panelLineGroups: true,
  panelTextFlow: true,
  panelLineEnds: true,
  panelWidthHints: true,
  panelLineFiles: true,
  panelChipsWhole: true,
  panelColumnWidths: true,
  panelBoxFrames: true,
  panelCellSubLines: true,
  panelLineLinks: true,
  panelColumns: true,
  panelDialogs: true,
  // And the looks the approved designs draw that the first options could not say: an outlined button in a tone,
  // a number field's width, an alert with a stripe along its side, a table with no frame of its own inside a
  // card, and small detail cards.
  panelButtonTones: true,
  panelNumberWidths: true,
  panelStripeBoxes: true,
  panelTableFrames: true,
  panelCompactCards: true,
})

/** `tk.storage.uploadFileToR2`: only the option a plugin may set reaches `uploadFileToR2`. */
function pluginUploadFileToR2(
  filePath: string,
  jobId: string,
  type?: "image" | "video" | "audio",
  trackUserId?: string,
  opts?: PluginUploadFileOptions,
): Promise<string> {
  return uploadFileToR2(filePath, jobId, type, trackUserId, opts?.uncounted === true ? { uncounted: true } : {})
}

/**
 * `tk.providers.defaultFor`: the provider the router would pick for the model
 * on the platform's own chain, named as the registry names it. Anything no
 * provider of the chain runs (an unknown capability or model, a value that is
 * not a name) answers null.
 */
async function pluginDefaultProviderFor(capability: string, model: string): Promise<PluginProviderRef | null> {
  if (typeof capability !== "string" || typeof model !== "string" || capability === "" || model === "") return null
  const info = await defaultProviderOf(capability as ProviderCapability, model)
  return info ? { id: info.id, label: info.name } : null
}

/** `tk.ffmpeg.downloadFile`: only the bounds a plugin may set reach `downloadFile`. */
function pluginDownloadFile(url: string, dest: string, opts?: PluginDownloadFileOptions): Promise<void> {
  return downloadFile(url, dest, {
    ...(typeof opts?.timeoutMs === "number" ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts?.signal ? { signal: opts.signal } : {}),
  })
}

export interface BuildToolkitOptions {
  /**
   * `"daemon"` — the toolkit the plugin daemon host (`plugin-daemons.ts`)
   * hands its daemons: the only one whose `accountSecrets` can encrypt and
   * decrypt. Every other process builds the default, which cannot. A guard
   * test pins the daemon host as the only caller.
   */
  role?: "daemon"
  /**
   * The app `tk.http.workerRequest` reaches. `load.ts` binds the API app in
   * the API process and the worker passes `getWorkerApp` (`worker-app.ts`).
   * Absent → no `workerRequest` member. Injected rather than imported: the
   * toolkit must not depend on `app.ts`, which loads the plugins.
   */
  workerApp?: () => Promise<FastifyInstance>
}

/** `tk.foundersSlack` for one plugin: its messages' keys are deduplicated under its name. */
function foundersSlackFor(pluginName: string): NonNullable<PluginToolkit["foundersSlack"]> {
  return {
    post: async (message) => (await import("../../ee/notifications/plugin-founders-slack.js")).postPluginFoundersSlack(message, pluginName),
  }
}

/**
 * The toolkit as one plugin receives it (`load.ts`): the same members, with
 * the ones that act in the plugin's own name bound to it. A toolkit with no
 * such member (a test's stand-in) is handed over as it is.
 */
export function toolkitForPlugin(tk: PluginToolkit, pluginName: string): PluginToolkit {
  return tk.foundersSlack ? { ...tk, foundersSlack: foundersSlackFor(pluginName) } : tk
}

export function buildToolkit(opts: BuildToolkitOptions = {}): PluginToolkit {
  const sceneArtifacts = createScene3DArtifactToolkit()
  // Queue and asset authorization modules join the graph only when this lane runs.
  // Loading them during plugin boot creates an access-check/plugin-loader cycle.
  let sceneRenderer: Promise<NonNullable<PluginToolkit["sceneRendering"]>> | undefined
  const renderScenes = () => sceneRenderer ??= import("./scene3d-render-store.js")
    .then(({ createSceneRenderPorts }) => createSceneRenderingToolkit(createSceneRenderPorts()))
  return {
    sceneArtifacts,
    sceneRendering: {
      submit: async (...args) => (await renderScenes()).submit(...args),
      status: async (...args) => (await renderScenes()).status(...args),
      cancel: async (...args) => (await renderScenes()).cancel(...args),
    },
    scenePlayback: sceneArtifacts ? createScene3DPlaybackToolkit(sceneArtifacts) : undefined,
    stages: createDurableScene3DStageJournal(),
    // Each provider / ffmpeg / media / llm member holds one concurrency slot of
    // its lane for its whole call (toolkit-lanes.ts).
    providers: withMemberSlots<PluginProvidersToolkit>("providers", {
      directVoiceChanger,
      // Voice `text` with one ElevenLabs voice and store it under the job's key. `opts.voiceType`
      // is accepted for the contract and not forwarded: `directElevenLabsTTS` falls back to a
      // default voice only when `allowDefaultVoiceFallback` is set, which this member never
      // sets — a missing voice fails the step (SP6 §7).
      textToSpeech: async (text, opts) => {
        const audio = await directElevenLabsTTS(text, opts.voiceId, opts.model, opts.languageCode ? { languageCode: opts.languageCode } : {})
        const audioUrl = await uploadBufferToR2(audio, mediaObjectKey(opts.jobId, "audio", "mp3"), "audio/mpeg", opts.userId)
        return { audioUrl, durationSec: await probeMediaDuration(audioUrl) }
      },
      // The host's speech-model capability sheet, from THIS app's catalog —
      // a plugin never reads model capability from its own lagging pin.
      ttsCapabilities: hostTtsCapabilities,
      // Exposed as a plain function per the contract; the real capability is
      // a class method (`AudioSeparationProvider` interface implementation),
      // so this wraps a fresh instance per call — the class itself carries
      // no per-instance state (concurrency throttling lives in
      // module-level state inside audio-separation.ts).
      separateAudio: (audioUrl, opts, reconcileOpts) =>
        new ReplicateAudioSeparationProvider().separateAudio(audioUrl, opts, reconcileOpts),
      textToVideo: pluginTextToVideo,
      imageToVideo: pluginImageToVideo,
      generateImage: pluginGenerateImage,
      generateMusic: pluginGenerateMusic,
      // Provider-routed video enhancement (Topaz by default at the routing
      // layer). The gvp tail-restoration lever calls this on a 2-5s tail —
      // the contract exposes only (url, model, factor); reconcile/progress
      // hooks stay app-internal. Topaz takes an absolute target since it
      // moved to Replicate: the factor is mapped over the clip's own size
      // (resolveTopazVideoTarget), at the clip's own frame rate.
      // Topaz delivers HEVC 10-bit, which a video model may refuse as a
      // reference clip (KIE's Topaz delivered H.264), so the result is
      // re-hosted as browser-safe H.264 at the delivery CRF first.
      videoUpscale: async (videoUrl, model, upscaleFactor) => {
        const r = await videoUpscale(videoUrl, model, upscaleFactor !== undefined ? { upscaleFactor } : undefined)
        return { url: await rehostUpscaledVideo(r.url) }
      },
      finalizeSeedanceDraft: async (draftTaskId, options) => {
        const r = await runSeedanceDraftFinalize(draftTaskId, {
          reconcile: options?.onTaskCreated ? { onTaskCreated: async (id) => { await options.onTaskCreated?.(id) } } : undefined,
        })
        return { url: r.url, taskId: r.kieTaskId }
      },
      // IDENTITY PLATE (gvp stage 3, 2026-08-02): fixed-2x Topaz image
      // enhancement with the exact-same-frame guarantee — verify 2x dims +
      // pixel alignment (plate-gate.ts), then host the VERIFIED bytes on R2 so
      // the plugin gets a durable, gate-passed URL. Any provider drift (crop/
      // pad/resolution snap) rejects here and the plugin's non-fatal guard
      // drops the plate for that boundary.
      imageUpscale: async (imageUrl, model) => {
        // Source fetch doubles as a readability preflight: the gate needs
        // these bytes anyway, and an unreadable anchor should fail here
        // before a provider task is spent on it.
        const src = await fetchImageBuffer(imageUrl)
        // KIE's market ingest can fail transiently on a seconds-old object
        // and the failure sticks to that exact URL for a window (2026-08-03:
        // 422 "Field required" replayed for ~2h while Seedance ingested the
        // same URL fine). Retry once under a fresh query nonce — the CDN
        // serves identical bytes, KIE sees a new cache key. Safe here because
        // this lane only ever receives our own bare R2/CDN URLs.
        let r: Awaited<ReturnType<typeof editImage>>
        try {
          r = await editImage(imageUrl, model)
        } catch (err) {
          console.warn(
            `[private-plugins/imageUpscale] first attempt failed (${err instanceof Error ? err.message : String(err)}) — retrying under a fresh nonce`,
          )
          const sep = imageUrl.includes("?") ? "&" : "?"
          r = await editImage(`${imageUrl}${sep}n=${randomUUID().replace(/-/g, "").slice(0, 8)}`, model)
        }
        if (!r.url) throw new Error("image upscale returned no url")
        const ups = await fetchImageBuffer(r.url)
        const gate = await assertExact2xAligned(src, ups)
        const ext = gate.format === "jpeg" ? "jpg" : gate.format
        // In the running job's family, like the combine result above
        // (decided 2026-10-08); random outside a job.
        return { url: await uploadBufferToR2(ups, `images/${jobFileObjectId(getJobId(), "plate")}.${ext}`, `image/${gate.format}`) }
      },
      getVideoTaskStatus,
      // The contract narrows `downloadYouTubeVideo`'s opts to {url,outPath,
      // maxFilesizeBytes?, confirmationId?}. Its `hardening` (raw yt-dlp
      // arguments among them) stays internal: a plugin reaches the hardened
      // lane only through `downloadSocialPostVideo`, whatever it passes here.
      // Both downloads pass the import gate first, and both probes the
      // deployment's switch for links (toolkit-downloads.ts).
      downloadYouTubeVideo: pluginDownloadYouTubeVideo,
      ytMetadataProbe: pluginYtMetadataProbe,
      YtUrlNotAllowedError,
      socialPostVideoUrl: (url: string) => socialPostOf(url)?.url ?? null,
      probeSocialPostVideo: pluginProbeSocialPostVideo,
      downloadSocialPostVideo: pluginDownloadSocialPostVideo,
      // Who runs a model on the platform's own chain: the router's walk, nothing run (providers/serving-provider.ts).
      defaultFor: pluginDefaultProviderFor,
      // The default provider's balance as last read (ee/billing/default-provider-balance.ts): Cloud only, loaded on use.
      ...(hasCredits()
        ? { balance: async () => (await import("../../ee/billing/default-provider-balance.js")).defaultProviderBalance() }
        : {}),
    }, PROVIDER_MEMBER_LANES),
    ffmpeg: withMemberSlots<PluginFfmpegToolkit>("ffmpeg", {
      // A link the plugin hands ffmpeg (`-i <link>`) is read through the probe guard; local paths run as given.
      runFfmpeg: runFfmpegReadingLinks,
      runFfmpegCapture: runFfmpegCaptureReadingLinks,
      createWorkDir,
      cleanupWorkDir,
      downloadFile: pluginDownloadFile,
      combineVideos: combineVideosToUrl,
      extractTail: extractTailToUrl,
      renderEdlTimeline: renderEdlTimelineToUrl,
      trimVideo: trimVideoToUrl,
      probeVideoMeta,
      // A link the plugin hands ffprobe is read through the probe guard.
      runFfprobe: runFfprobeReadingLinks,
      // A local path is held to a plugin run's local-input rule (a plain file; a list naming no link).
      getVideoDuration: withPluginLocalInput(getVideoDuration),
      probeMediaDuration,
      probeMediaStreams,
      needsTranscode: withPluginLocalInput(needsTranscode),
      // A link input is read through the probe guard; local paths run as given.
      transcodeToBrowserSafe: transcodeToBrowserSafeReadingLinks,
      needsContainerRemux,
      remuxToMp4: remuxToMp4ReadingLinks,
      // The host's MP3 encode builders (mp3-encode.ts): pure, so a plugin's own MP3 encodes end as the host's do.
      mp3EncodeArgs,
      mp3GraphEncodeArgs,
    }, FFMPEG_MEMBER_LANES),
    media: withMemberSlots<PluginMediaToolkit>("media", {
      readPublicVideoFrame,
      ensureMediaProxy,
      proxyFrameToSourceMs,
      detectFaces,
      // One still picture (https, guarded download), the same session and hold.
      detectFacesInImage,
      // The plugin's own image work, admitted like an ffmpeg launch (slot + memory).
      withMemorySlot: withPluginMemorySlot,
      extractAudio,
      removeAudio: ({ videoUrl }) => removeAudio({ videoUrl, workDirPrefix: "cast-swap" }),
      // A pitch shift only, up to two octaves either way in one pass (`pitchTempoTwoOctaves`); a
      // PitchTempoInputError reaches the plugin unchanged.
      pitchTempo: async ({ audioUrl, semitones }) => {
        const { outputPath } = await pitchTempo({ audioUrl, semitones, tempo: 1, preserveFormants: true, maxSemitones: PITCH_SHIFT_MAX_SEMITONES })
        return { audioPath: outputPath }
      },
      mixAudio,
      mergeVideoAudio,
      applyAudioFx,
      applyImageWatermark,
      // The string-returning member cannot hand an original back, so it keeps none (`original: "never"`).
      storeProDeliveryClip,
      uploadVideoMaybeWatermark: async (url, jobId, userId, watermark) =>
        (await storeVideoResult({ url }, { jobId, userId, watermark, original: "never" })).videoUrl,
      // The whole funnel: the original kept beside the preview, every field returned for the plugin to write.
      storeVideoResult: async (url, jobId, userId, watermark) =>
        storedVideoFields(await storeVideoResult({ url }, { jobId, userId, watermark })),
    }, MEDIA_MEMBER_LANES),
    storage: {
      retainImage, readRetainedImage, copyRetainedImage, canRetainImages: isStorageConfigured(),
      retainJobImage, readRetainedJobImages,
      retainVideo, readRetainedVideo, copyRetainedVideo, canRetainVideos: isStorageConfigured(),
      retainJobVideo, readRetainedJobVideos, readRetainedVideoCopies, recordRetainedVideoCopy,
      recordRetainedImageCopy, readRetainedImageCopies,
      uploadBufferToR2,
      uploadFileToR2: pluginUploadFileToR2,
      runPostProcessing,
      // Exactly four arguments: the job id is always the running job's
      // (`getJobId()`), never one a plugin names.
      uploadJobScratchFile: (filePath, name, ext, contentType) => uploadJobScratchFile(filePath, name, ext, contentType),
      // Mirrors `uploadToR2` (`lib/storage.ts`) narrowed to video.
      // Stored as delivered (a per-segment copy, never the deliverable): the funnel's as-is door.
      uploadVideoFromUrl: async (url, jobId, trackUserId) =>
        (await storeVideoAsIs({ url }, { jobId, userId: trackUserId, ext: "mp4" })).videoUrl,
      uploadFileWithKeyToR2,
      r2Url,
      getR2ObjectSize,
      downloadR2ObjectToFile,
      readR2ObjectBuffer,
      // THE RELAY DELETE RULE (spec §9.3, D18, invariant 9). A plugin is handed
      // a key and asked to delete it; under the shared-bucket passthrough that
      // key can name an object our RELAY TARGET created, whose own job row
      // still points at it. The raw `deleteFromR2` gave every plugin a way
      // around the fence the four first-party delete paths honour, so the
      // toolkit hands out the FENCED one. Inert without a relay target: the
      // predicate returns false before issuing any query.
      deleteFromR2: async (key: string) => {
        if (await isRelayOwnedObject(null, key)) {
          console.warn(
            `[plugin-toolkit] keeping R2 object ${key}: created by our relay target — ` +
              "the bytes are the far end's to delete",
          )
          return
        }
        // A failed delete is recorded for the retry pass, then rethrown to the plugin.
        await deleteKeyRecordingFailure(key, "plugin")
      },
      r2KeyFromOurUrl,
      storeImportedImageBuffer,
      mediaObjectKey,
      copyRecastObject,
      reserveStorage: reserveStorageIfWithinLimit,
      refundStorage,
    },
    jobs: {
      readJobExecution,
      readJobsOwnedBy,
      readOwnedJob,
      readJobSubmissionsOwnedBy,
      // Queue-aware: the awaited job's queued time is not the plugin's timeout,
      // and is credited to the job the plugin runs for (its own clocks).
      waitForJob: (opts) => waitForJob({ ...opts, queueAware: true }),
      storeRecastAudioBase,
      readRecastAudioBase,
      clearRecastAudioBase,
      findJobByIdempotencyKey,
      claimRecastRescore,
      clearRecastRescoreClaim,
      publishLegacyRecastRescore,
      publishRecastRescore,
      markJobCompleted: pluginMarkJobCompleted,
      checkpointReservedJob: async (input) => {
        if (!hasCredits()) throw new Error("Job settlement is unavailable on this edition")
        const { checkpointJobSettlement } = await import("../../ee/billing/managed-job-settlement.js")
        return checkpointJobSettlement(input)
      },
      settleCheckpointedJob: async (usageLogId) => {
        if (!hasCredits()) throw new Error("Job settlement is unavailable on this edition")
        const { CreditsService } = await import("../../ee/billing/credits.js")
        return CreditsService.trySettleManagedCredits(usageLogId)
      },
      settleReservedJob: async (input) => {
        if (!hasCredits()) throw new Error("Job settlement is unavailable on this edition")
        const { settleReservedJob } = await import("../../ee/billing/job-reservation-settlement.js")
        return settleReservedJob(input)
      },
      setJobProgress,
      withProgressRamp,
      commitJobCredits,
      // A routed run's parent (PluginRoutedRunPricing): the host charges it from its route ledger.
      ...(hasCredits() ? {
        prepareRoutedRunSettlement: async (usageLogId: string, jobId: string, token: string, opts?: { waiveFee?: boolean; anchorsGenerated?: number; nonVideoChargedCredits?: number }) => {
          const { prepareRoutedRunSettlement } = await import("../../ee/billing/video-route-runs.js")
          await prepareRoutedRunSettlement(usageLogId, jobId, token, opts)
        },
        settleRoutedRun: async (usageLogId: string, jobId: string, token: string, opts?: { waiveFee?: boolean; anchorsGenerated?: number; nonVideoChargedCredits?: number }) => {
          const { settleRoutedRunJob } = await import("../../ee/billing/video-route-runs.js")
          const { RoutedSettleRetry } = await import("../../ee/billing/video-route-receipt.js")
          try {
            await settleRoutedRunJob(usageLogId, jobId, token, opts)
          } catch (err) {
            // A settlement left pending (no verified bill yet, a read that failed) or held for an
            // admin is not a failed run: the job is completed and delivered, and its ledger is
            // marked for the settlement sweep. Thrown on, it would fail the handler after the
            // completion and send a finished job back to the queue for another run.
            if (!(err instanceof RoutedSettleRetry)) throw err
            console.warn(`[video-route] job ${jobId}: its routed settlement is pending (${err.message}); the settlement sweep retries it`)
          }
        },
      } : {}),
      clearReconcileSentinel,
      throwIfJobCancelled,
      updateJobCheckpoint,
      readJobCheckpoint,
      // `kind` is narrowed to the reconcile `ProviderKind` union at the call
      // boundary — the video-analysis handler only ever passes `"pre-task"`
      // (a valid member); the cast keeps the contract's `string` param without
      // importing the union type here. The stream heartbeat's own kind is
      // refused by the stamps themselves (persistence.ts): no plugin can make a
      // job's hold returnable without a heartbeat.
      markProviderCallStart: (jobId, kind) =>
        markProviderCallStart(jobId, kind as Parameters<typeof markProviderCallStart>[1]),
      markProviderCallStartIfLive: (jobId, kind) =>
        markProviderCallStartIfLive(jobId, kind as Parameters<typeof markProviderCallStartIfLive>[1]),
      readJob,
      readJobStrict,
      requestJobStop,
      markJobFailed: pluginMarkJobFailed,
      markJobFailedWithOutput: pluginMarkJobFailedWithOutput,
      refundJobCredits: pluginRefundJobCredits,
      hasWaivingRecastRun,
      // The running job (`getJobId()`, the handler's own) may settle or release only its own children.
      settleDeferredChild: async (childJobId) => {
        await assertOwnDeferredChild(getJobId(), childJobId, getJobUserId())
        return resolveDeferredChild(childJobId, "settled", { by: "plugin" })
      },
      releaseDeferredChild: async (childJobId, reason) => {
        await assertOwnDeferredChild(getJobId(), childJobId, getJobUserId())
        return resolveDeferredChild(childJobId, "released", { reason: typeof reason === "string" ? reason : "", by: "plugin" })
      },
      // The running job (`getJobId()`) may release only its own run (lib/run-release.ts).
      releaseRun: (reason) => releaseOwnRun(getJobId(), getJobUserId(), reason),
    },
    http: {
      // Dynamic import keeps the core/ee boundary (see computeGenerateVideoProPricing below).
      priceUgcCalls: async (caller, calls) => {
        if (!hasCredits()) throw new Error("UGC pricing needs Nodaro Cloud")
        const { priceUgcCalls } = await import("../../ee/lib/ugc-quote.js")
        return priceUgcCalls(caller, calls)
      },
      supabase,
      internalRequest,
      ...(opts.workerApp ? { workerRequest: workerRequestVia(opts.workerApp) } : {}),
      checkWaveSource: async (...args) => (await import("../video-remake-depth-check.js")).checkWaveSource(...args),
      supportsJobSubmissionContext: true,
      // Deprecated in a request handler (types.ts): kept for a plugin built
      // before `enqueueJob`, and for a path with no request in hand.
      videoQueue: { add: (name, data, queueOpts) => videoQueue.add(name, pluginJobData(data), queueOpts) },
      // A plugin route's job, queued through the helpers every core route
      // uses (lib/enqueue-route-job.ts): a job the queue refuses is failed
      // from `pending` with its key released, refunded, and answered 500.
      // Loaded on first use, like the toolkit's other request-time lanes.
      enqueueJob: async (req, reply, jobId, name, data, queueOpts) => {
        const { enqueueRouteJob } = await import("../enqueue-route-job.js")
        await enqueueRouteJob(req, reply, jobId, () => videoQueue.add(name, pluginJobData(data), queueOpts))
      },
      enqueueJobs: async (req, reply, jobs) => {
        const { enqueueRouteJobs } = await import("../enqueue-route-job.js")
        await enqueueRouteJobs(req, reply, jobs.map((job) => ({
          jobId: job.jobId,
          enqueue: () => videoQueue.add(job.name, pluginJobData(job.data), job.opts),
        })))
      },
      creditGuard,
      reserveCreditsForJob,
      reserveCreditsForJobOnce,
      // The refusal a reservation answered the reply with, for the route's own record of it.
      sentReserveRefusal: sentReserveRefusalOf,
      // A routed run (PluginRoutedRunPricing): held at its signed quote, its send token bound to the job.
      ...(hasCredits() ? {
        quoteUgcRoutedClip: async (args) => {
          const { quoteUgcRoutedClip } = await import("../../ee/billing/video-route-ugc.js")
          return quoteUgcRoutedClip(args)
        },
        reserveRoutedRun: async (req: FastifyRequest, reply: FastifyReply, jobId: string, route: PluginRoutedRunPricing) => {
          const { reserveRoutedRun } = await import("../../ee/billing/video-route-runs.js")
          return reserveRoutedRun(req, reply, jobId, route)
        },
      } : {}),
      // Cloud only: absent (not a throwing stub) where there is no credit
      // system, so a plugin feature-detects it with `?.`.
      ...(hasCredits() ? { checkPayerCanAfford } : {}),
      applyCreditMarkup: async (modelIdentifier, baseCredits) => {
        if (!Number.isFinite(baseCredits) || baseCredits < 0) {
          throw new Error("Dynamic credit quote must be a finite non-negative number")
        }
        if (!hasCredits() || baseCredits === 0) return baseCredits
        const { applyServiceMarkup } = await import("../../ee/billing/service-margin.js")
        return applyServiceMarkup(baseCredits, await getAppSettings(), modelIdentifier)
      },
      safeUrlSchema,
      extractWorkflowId,
      extractNodeId,
      extractForcePrivate,
      extractMcpClient,
      buildJobInputData,
      formatZodError,
      safeFetch,
      safeFetchBytes,
      // Both insert lanes ask the request gate (lib/insert-job.ts); see each function.
      insertJobWithIdempotencyKey,
      insertJobWithProvenance,
      computeVoiceChangerProPricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeVoiceChangerProPricing requires a Cloud-edition build")
        }
        const { computeVoiceChangerProPricing: computePricing } = await import(
          "../../ee/billing/voice-changer-pro-credits.js"
        )
        return computePricing(args)
      },
      computeVoiceChangerProTranslatePricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeVoiceChangerProTranslatePricing requires a Cloud-edition build")
        }
        const { computeVoiceChangerProTranslatePricing: computePricing } = await import(
          "../../ee/billing/voice-changer-pro-credits.js"
        )
        return computePricing(args)
      },
      computeVoiceChangerProAnalyzePricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeVoiceChangerProAnalyzePricing requires a Cloud-edition build")
        }
        const { computeVoiceChangerProAnalyzePricing: computePricing } = await import(
          "../../ee/billing/voice-changer-pro-credits.js"
        )
        return computePricing(args)
      },
      // The per-unit charge lanes in this repo price through `unitRateBaseCredits`
      // (lib/credit-base-cost.ts); a plugin route reserves through this same
      // composition, so its charge reads the row its quote reads.
      unitRatePrice: async (rateId, units) => {
        if (!hasCredits()) throw new Error("unitRatePrice requires a Cloud-edition build")
        if (typeof rateId !== "string" || rateId.length === 0) throw new Error("unitRatePrice: rateId must be a non-empty string")
        if (!Number.isFinite(units) || units < 0) throw new Error("unitRatePrice: units must be a finite non-negative number")
        return unitRatePrice(rateId, units)
      },
      // Dynamic import keeps the core/ee boundary: this file (core) may not
      // statically import `ee/` (tools/check-ee-imports.mjs). Gated on
      // hasCredits() so the import is never even attempted outside Cloud —
      // mirrors middleware/credit-guard.ts's creditGuard() shim and
      // load.ts's applyStaticCreditCosts()/applyPipelinePrompts().
      computeSeedanceDraftFinalizePricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeSeedanceDraftFinalizePricing requires a Cloud-edition build")
        }
        const refVideoDurationsSec = args.refVideoDurationsSec ?? []
        const hasRefVideo = refVideoDurationsSec.length > 0
        const outputSec = seedanceDraftFinalizeBillableSec(args.draftDurationSec)
        // A plugin's finalize is the 1080p one (the 4K finish, decided 2026-12-19, is priced by its own ids).
        const creditId = seedanceDraftFinalizeCreditId(outputSec, hasRefVideo)
        const ref = await seedanceDraftFinalizeBaseCredits({ hasRefVideo, outputSec, refVideoDurationsSec, creditId })
        if (ref !== undefined) return { creditId, baseCredits: ref }
        const { getModelCreditBaseCost } = await import("../../ee/billing/credits.js")
        return { creditId, baseCredits: (await getModelCreditBaseCost(creditId)).creditCost }
      },
      // The reservation's own rule and markup (ee/billing/seedance2-ref-video-quote.ts),
      // loaded only on Cloud — core may not statically import ee/.
      quoteSeedanceRefVideo: async (args) => {
        if (!hasCredits()) throw new Error("quoteSeedanceRefVideo requires a Cloud-edition build")
        if (!billsReferenceVideoSeconds(args.provider)) {
          throw new Error(`quoteSeedanceRefVideo: "${args.provider}" is not a model whose price follows its reference clips`)
        }
        if (!Array.isArray(args.durationsSec) || args.durationsSec.length === 0) {
          throw new Error("quoteSeedanceRefVideo: durationsSec must name at least one reference clip")
        }
        // A run whose body names no resolution renders, and is held at, the model's own default.
        const request = { ...args, resolution: args.resolution ?? videoDefaultResolution(args.provider) }
        // A model the admin routed for this service is quoted as its child's
        // admission will hold it (the route's quote); else the default quote.
        const { routedRefVideoHoldQuote } = await import("../../ee/billing/video-route-admission.js")
        const routed = await routedRefVideoHoldQuote(request)
        if (routed) return routed
        const { seedance2RefVideoChargedHoldQuote } = await import("../../ee/billing/seedance2-ref-video-quote.js")
        return seedance2RefVideoChargedHoldQuote(request)
      },
      computeGenerateVideoProPricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeGenerateVideoProPricing requires a Cloud-edition build")
        }
        const { computeGenerateVideoProPricing: computePricing } = await import(
          "../../ee/billing/generate-video-pro-credits.js"
        )
        const pricing = await computePricing(args)
        // A model the admin routed for this service: the run's routed pricing
        // and the token its segments are sent with (PluginRoutedRunPricing).
        const { routedGenerateVideoProPricing } = await import("../../ee/billing/video-route-planned.js")
        const route = args.planOnly || args.existingReservation ? undefined : await routedGenerateVideoProPricing(pricing, args)
        return route ? { ...pricing, route } : pricing
      },
      computeEditVideoProPricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeEditVideoProPricing requires a Cloud-edition build")
        }
        const { computeEditVideoProPricing: computePricing } = await import(
          "../../ee/billing/edit-video-pro-credits.js"
        )
        const pricing = await computePricing(args)
        // A model the admin routed for Edit Video Pro: the run's routed pricing (PluginRoutedRunPricing).
        const { routedEditVideoProPricing } = await import("../../ee/billing/video-route-admission.js")
        const route = await routedEditVideoProPricing(args.provider, pricing)
        return route ? { ...pricing, route } : pricing
      },
      computeGenerateVideoProContinuationPricing: async (args) => {
        if (!hasCredits()) {
          throw new Error("computeGenerateVideoProContinuationPricing requires a Cloud-edition build")
        }
        const { computeGenerateVideoProContinuationPricing: computePricing } = await import(
          "../../ee/billing/generate-video-pro-credits.js"
        )
        const pricing = await computePricing(args)
        // A continuation of a routed run's model: on the route, at its own quote for the
        // segments it re-renders (PluginRoutedRunPricing), exactly as a first run would be.
        const { routedContinuationPricing } = await import("../../ee/billing/video-route-admission.js")
        const route = await routedContinuationPricing(args, pricing)
        return route ? { ...pricing, route } : pricing
      },
      sendInternalError,
      hostnameMatchesAllowlist,
      youtubeHosts: YOUTUBE_HOSTS,
    },
    llm: withMemberSlots<PluginLlmToolkit>("llm", {
      isKnownModel: (modelId: string) => getLlmModel(modelId) !== undefined,
      completeStructuredMetered,
      remixShots: async input => {
        const { readRemixShots } = await import("../remix-shot-writer.js")
        return readRemixShots({ ...input, imageUrls: structuredImageUrls(input.imageUrls) })
      },
      // Adapts PluginLlmRequest {model, system?, prompt, maxTokens?} to
      // lib/llm-client.ts's LlmRequest and unwraps StructuredLlmOutput<T> to
      // the contract's bare Promise<T>.
      completeStructured: async <T>(
        req: PluginLlmRequest,
        schema: unknown,
        opts?: { schemaName?: string; maxRetries?: number },
      ): Promise<T> => {
        const images = structuredImageUrls(req.imageUrls)
        const result = await llmCompleteStructured(
          {
            modelId: req.model,
            system: req.system ?? "",
            // With images (`llmStructuredImages`): the prompt, then each image as its own part.
            messages: [{
              role: "user",
              content: images.length > 0
                ? [{ type: "text", text: req.prompt }, ...images.map((url) => ({ type: "image" as const, url }))]
                : req.prompt,
            }],
            maxTokens: req.maxTokens,
            // Forward pinned sampling (video-analysis grader pins temperature 0 for
            // a deterministic judge). deriveParams gates on `!== undefined`, so 0
            // survives; an unset field stays vendor-default as before.
            temperature: req.temperature,
            topP: req.topP,
            // The contract keeps this a loose string (no cross-repo type
            // identity); effectiveReasoningEffort ignores anything outside the
            // ladder, so an unknown value degrades to vendor-default, not a 400.
            reasoningEffort: req.reasoningEffort as LlmReasoningEffort | undefined,
            // Unset by default — this text-only path serves gvp/evp planners
            // and film-studio doctrine, which keep the registry's cost-aware
            // routing. Only a caller that must not touch KIE pins a lane. A
            // call with images is pinned direct: the proxied lane can lose an
            // image silently and answer about nothing.
            requireLane: req.requireLane ?? (images.length > 0 ? "direct" : undefined),
            // ON unless the caller opts out: a failure that reported no usage cost nothing,
            // so re-dialling it once is free. Independent of `opts.maxRetries`, which counts
            // re-asking a provider that already answered — and billed.
            retryStreamOnError: req.retryStreamOnError,
          },
          schema as ZodType<T>,
          opts,
        )
        return result.output
      },
      // Multimodal variant — a per-window `[{video},{text}]` turn, returning
      // BOTH the validated output AND the summed providerCost (video-analysis
      // accumulates per-window cost). PluginLlmContentBlock is a subset of the
      // core LlmContentBlock union, so `req.messages` assigns to LlmMessage[].
      completeStructuredMultimodal: async <T>(
        req: PluginLlmMultimodalRequest,
        schema: unknown,
        opts?: { schemaName?: string; maxRetries?: number },
      ): Promise<{ output: T; providerCost?: number }> => {
        const result = await llmCompleteStructured(
          {
            modelId: req.model,
            system: req.system ?? "",
            messages: req.messages,
            maxTokens: req.maxTokens,
            temperature: req.temperature,
            topP: req.topP,
            // Multimodal callers can request thinking depth too. Omitting this
            // pinned every video-analysis roll to the vendor default no matter
            // what it passed; `effectiveReasoningEffort` clamps unknown values.
            reasoningEffort: req.reasoningEffort as LlmReasoningEffort | undefined,
            timeoutMs: req.timeoutMs,
            // Video-analysis is direct-ONLY. This is the analysis lane (see the
            // contract docstring), so it defaults to the direct Google API and
            // takes no KIE fallback: falling back would silently swap real
            // media parts for KIE's `image_url` URL-smuggling hack and return
            // differently-grounded analysis instead of an error. A caller that
            // genuinely wants the aggregator passes `requireLane: "kie"`.
            requireLane: req.requireLane ?? "direct",
            ...(req.model === "gemini-4-neon" && req.requireLane === "direct"
              ? { analysisOutput: req.analysisRoute?.reason === "lite" ? "json" as const : "schema" as const }
              : {}),
            analysisRoute: req.analysisRoute,
            // Media fail-open guard — only the caller knows how much media it
            // sent, so the floor rides the request. See the contract docstring.
            minPromptTokens: req.minPromptTokens,
            // See the text-only sibling above: transport retry, not validation retry.
            retryStreamOnError: req.retryStreamOnError,
          },
          schema as ZodType<T>,
          opts,
        )
        // `lane` + `attempts` let a metered plugin record the call (`tk.llmBilling`).
        return {
          output: result.output,
          providerCost: result.providerCost,
          ...(result.lane !== undefined ? { lane: result.lane } : {}),
          ...(result.attempts ? { attempts: result.attempts } : {}),
        }
      },
    }, LLM_MEMBER_LANES),
    llmBilling: {
      meteredPricing: () => llmMeteredPricing(),
      // The contract types are structural mirrors of the host's (feature is a
      // loose string across repos; the reserve refuses one that is not metered).
      reserve: (req, reply, jobId, args) =>
        reserveLlmCall(req, reply, jobId, args as Parameters<typeof reserveLlmCall>[3]),
      // The contract's request is the LlmRequest shape with a loose `reasoningEffort`
      // string (no cross-repo type identity); the registry clamps an unknown one.
      newSpend: () => new LlmSpend() as unknown as PluginLlmSpend,
      settle: (jobId, reserve, spend) => {
        if (!(spend instanceof LlmSpend)) throw new Error("toolkit.llmBilling.settle: the spend must come from newSpend()")
        return settleLlmJob(jobId, reserve as LlmReserveResult, spend)
      },
      // Metered SIDE holds (lib/llm-side-hold.ts, migration 554): reserved,
      // started and settled from a worker; never touch the job's billing.
      side: {
        available: () => sideHoldsAvailable(),
        payerOf: (req) => sideHoldPayerOf(req) as PluginLlmSideHoldPayer,
        holdFor: (args) => sideHoldFor(args as Parameters<typeof sideHoldFor>[0]),
        creditsFor: (chargeId, spend) => {
          if (!(spend instanceof LlmSpend)) throw new Error("toolkit.llmBilling.side.creditsFor: the spend must come from newSpend()")
          return sideCreditsFor(chargeId, spend)
        },
        // The payer's context is opaque to the plugin and checked by the host
        // (another user's or a malformed one is refused).
        // The reading's llm slot is taken BEFORE the hold is reserved (toolkit-lanes.ts).
        reserve: withSideHoldSlot(async (args) =>
          (await reserveLlmSideHold(args as Parameters<typeof reserveLlmSideHold>[0])) as unknown as Awaited<ReturnType<PluginLlmSideHoldToolkit["reserve"]>>,
        () => sideHoldsAvailable()),
      },
    },
    // The deployment's prompt policy for prompts a plugin assembles itself.
    // Delegates at CALL time (a policy registered after this toolkit was built
    // still applies) and hands the registry a copy, so a policy that edits its
    // argument never reaches the plugin's own object.
    prompts: {
      applyPolicies: (assembly) => policeForPlugin(assembly),
    },
    pipelines: {
      // Core (`lib/private-plugins/`) may not STATICALLY import `ee/`
      // (tools/check-ee-imports.mjs) — each method reaches the seed lane via a
      // runtime dynamic import() inside its body, mirroring load.ts's
      // applyPipelinePrompts()/applyStaticCreditCosts() and the
      // http.computeGenerateVideoProPricing shim above. No hasCredits() gate:
      // tk.pipelines is only ever called by a loaded Cloud plugin, and the
      // seed lane guards its own prompt availability internally.
      createSeeded: async (input) => {
        // A seeded pipeline is the film pipeline: refused where this
        // deployment withholds it from the user, before anything is created
        // or reserved — the REST and MCP doors' 403 `node_not_available`
        // (lib/film-pipeline-availability.ts), sendable as it is, as
        // `voices.assertAllowed` sends its refusal.
        const withheld = await deniedCapabilityForUser(FILM_PIPELINE_FEATURE, undefined, input.userId)
        if (withheld) {
          const message = deniedNodeRejectionMessage([withheld])
          throw new PluginHttpError(403, { error: { code: "node_not_available", message } }, nodeNotAvailableError([withheld]))
        }
        const { createSeededPipeline } = await import("../../ee/pipelines/seed-pipeline.js")
        return createSeededPipeline(supabase, input)
      },
      estimateSeeded: async (input) => {
        const { estimateSeededPipelineCredits } = await import("../../ee/pipelines/credits.js")
        return estimateSeededPipelineCredits(supabase, input)
      },
      getSnapshot: getPipelineSnapshot,
    },
    features: {
      organizations: hasOrganizations(),
      scene3dAdvanced: hasCredits() && config.SCENE3D_ADVANCED_ENABLED,
      scene3dLocal: hasCredits() && config.SCENE3D_ADVANCED_ENABLED && config.SCENE3D_LOCAL_ENABLED,
      providerDetailsHidden: providerDetailsHidden(),
    },
    capabilities: HOST_CAPABILITIES,
    settings: {
      // A copy: the cached settings are shared by every reader in this process.
      // A failed read throws, never answers null: null means "never saved"
      // (no masking), and a database hiccup must not silently unmask runs.
      nodaroMotionMasking: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_masking: the app settings could not be read")
        const masking = settings.nodaro_motion_masking
        // Under the current AND the earlier keys (a transition shim: a plugin up to
        // 0.397.0 reads only "motion-pro" / "motion-lite"), each a fresh copy.
        // The face mesh only to an engine that draws it, and only as `true`: an older
        // engine's strict schema would refuse the whole entry, and that engine would mask nothing.
        // The depth colormap likewise: only a map the engine declares (`castSwap.depthColormaps`), and only
        // where it changes what is drawn; else no key (the source's default). The depth model size, the depth
        // blur and the face mesh's parts the same way (`castSwap.depthModelSizes`, `castSwap.depthBlur` /
        // `castSwap.depthFillBlur`, `castSwap.faceMeshParts`): only where they change what is drawn, and only to an
        // engine that declares them. A fill "none" entry to an engine without `castSwap.maskFillNone` (or the face
        // mesh) is `{ mode: "off" }`: the faces as filmed, never a blur. A fill "solid" to an engine without it in
        // `castSwap.maskFills` goes without the fill (its default blur), and a blur above `castSwap.blurStrengthPctMax`
        // (else 5 %) as that heaviest blur. The mask step's model only when it is not the default and the engine lists
        // it in `castSwap.maskModels`, and its conditional mode only to an engine with `castSwap.maskModelAuto`; else no
        // key (the default model).
        if (!masking) return null
        const draws = loadedEngineDrawsFaceMesh()
        const cs = getPluginSupports().castSwap
        // The face grow lives in its own row (an older build must still read the masking row): merged in here,
        // then sent only where it grows and the engine declares it (`withFaceGrowFor`, in `forLoadedEngine`).
        const grown = withFaceGrowMerged(masking, settings.nodaro_motion_face_grow)
        return Object.fromEntries(
          Object.entries(withEarlierMaskingKeys(grown)).map(([engine, m]) => [engine, m && forLoadedEngine(m, draws, cs)]),
        ) as ReturnType<typeof withEarlierMaskingKeys>
      },
      // Same rules: a failed read throws (null would put every direct run back on the defaults).
      nodaroMotionPromptParts: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_prompt_parts: the app settings could not be read")
        const parts = settings.nodaro_motion_prompt_parts
        // Under the current AND the earlier keys, each a fresh copy (the masking setting's shim).
        return parts ? withEarlierPromptPartKeys(parts) : null
      },
      // Same rules: a failed read throws (null would put every Motion run back on the defaults).
      nodaroMotionMotion: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_motion: the app settings could not be read")
        const motion = settings.nodaro_motion_motion
        // Under the current AND the earlier keys, each a fresh copy (the masking setting's shim).
        // Each entry's masking with the face mesh, the depth colormap and model size, the depth blur, the face mesh's parts and
        // Full depth's smallest face with mesh lines only for an engine that draws them (the masking read's rules, `forLoadedEngine`).
        if (!motion) return null
        const draws = loadedEngineDrawsFaceMesh()
        const cs = getPluginSupports().castSwap
        return Object.fromEntries(
          Object.entries(withEarlierMotionKeys(motion)).map(([engine, entry]) => [
            engine,
            entry?.masking ? { ...entry, masking: forLoadedEngine(entry.masking, draws, cs) } : entry,
          ]),
        ) as ReturnType<typeof withEarlierMotionKeys>
      },
      // Same rules: a failed read throws. Null when never saved, AND to an engine that does not
      // take steps (`castSwap.steps`): it never asks, and must never be given admin doctrine it would drop.
      // `clipBody` only to an engine that also declares `castSwap.clipBodySheet`, `shotList` only to one that declares
      // `castSwap.shotList`, `styleRefs` only to one that declares `castSwap.styleRefs`, a shot list style's `speech` only
      // to one that declares `castSwap.shotListSpeech`; an entry left empty is dropped.
      nodaroMotionSteps: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_steps: the app settings could not be read")
        const steps = settings.nodaro_motion_steps
        if (!steps || !loadedEngineTakesSteps()) return null
        const sent = stepsForLoadedEngine(steps)
        if (!anyStepsSet(sent)) return null
        // Under the current AND the earlier keys, each a fresh copy (the masking setting's shim).
        return withEarlierStepsKeys(sent)
      },
      // Same rules: a failed read throws (null would let people choose a style an admin forced).
      // Null when never saved or nothing is forced; else each forced engine's choice under its
      // current AND its earlier key (the masking setting's shim).
      nodaroMotionStyle: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_style: the app settings could not be read")
        return styleForPlugin(settings.nodaro_motion_style)
      },
      // Same rules: a failed read throws (null would put every direct Flex run back on the current wording).
      // Null when never saved or every engine is current; else each engine on the new wording under its
      // current AND its earlier key (the masking setting's shim).
      nodaroMotionPromptWording: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_prompt_wording: the app settings could not be read")
        return promptWordingForPlugin(settings.nodaro_motion_prompt_wording)
      },
      // Same rules: a failed read throws (null would send every style-only run down the original path).
      // Null when never saved or nothing differs from the defaults, AND to an engine that does not
      // declare `castSwap.styleOnly` (it refuses style-only runs, so it never asks); else each changed
      // engine under its current AND its earlier key (the masking setting's shim).
      nodaroMotionStyleOnly: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_style_only: the app settings could not be read")
        if (!engineTakesStyleOnly(getPluginSupports().castSwap)) return null
        return styleOnlyForPlugin(settings.nodaro_motion_style_only)
      },
      // Same rules: a failed read throws (null would give every Precise art-style run the default opener).
      // Null when never saved or nothing differs from the default, AND to an engine that does not declare
      // `castSwap.preciseArtStyle` (it refuses an art style on a Precise run, so it never asks); else each
      // changed engine under its current AND its earlier key (the masking setting's shim).
      nodaroMotionPreciseArtStyle: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_precise_art_style: the app settings could not be read")
        if (!engineTakesPreciseArtStyle(getPluginSupports().castSwap)) return null
        return preciseArtStyleForPlugin(settings.nodaro_motion_precise_art_style)
      },
      // Same rules: a failed read throws (null would read as on for every engine).
      // Null when never saved or nothing is switched off, AND to an engine that does not declare
      // `castSwap.noPersonSourceClip`; else each changed engine under its current AND its earlier key
      // (the masking setting's shim).
      nodaroMotionNoPerson: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_no_person: the app settings could not be read")
        if (!engineTakesNoPersonSourceClip(getPluginSupports().castSwap)) return null
        return noPersonForPlugin(settings.nodaro_motion_no_person)
      },
      // Same rules: a failed read throws (the engine reads that as its default, with an alert). Null when never
      // saved or nothing differs from the defaults (routing on, nobody bypassed), AND to an engine that does not
      // declare `castSwap.preciseStyleRoute` (it never asks); else what differs, a copy.
      nodaroMotionPreciseStyleRoute: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_precise_style_route: the app settings could not be read")
        const cs = getPluginSupports().castSwap
        if (!engineRoutesPreciseStyle(cs)) return null
        // The per-style map only to an engine that reads it; any other gets the photographic path in its place
        // when every Filmed style is kept Precise in it (`styleRoutesForEngine`).
        const route = styleRoutesForEngine(preciseStyleRouteForPlugin(settings.nodaro_motion_precise_style_route), cs)
        // Its face mesh layers only to an engine that draws them (one that does not would ignore them): else no key,
        // and the routed run draws the Flex masking's lines, as before the key existed.
        if (!route || route.faceMeshLayers === undefined || engineDrawsFaceMeshLayers(cs)) return route
        const { faceMeshLayers: _layers, ...rest } = route
        return Object.keys(rest).length > 0 ? rest : null
      },
      // Same rules: a failed read throws (the engine reads that as off, with an alert). Null only to an engine that
      // does not declare `castSwap.preciseUpscale` (it never asks). Otherwise ALWAYS the effective value, never saved
      // included: each resolution's stored choice, else its default (a fresh object the plugin may change). Every
      // resolution "off" while this deployment does not run Topaz (its model withheld or its credit row switched off,
      // topaz-video-availability.ts; per-account restrictions are the child's credit guard's, not this answer's).
      nodaroMotionPreciseUpscale: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_precise_upscale: the app settings could not be read")
        // The one resolver the delivered sizes (GET /v1/video-remake/style-choice `resolutions`) share, so the two never drift.
        return enginePreciseUpscale(settings.nodaro_motion_precise_upscale, getPluginSupports().castSwap)
      },
      // Same rules: a failed read throws (the engine reads that as not offered, with an alert). Null only to an
      // engine that does not declare `castSwap.customStyle` (it never asks). Otherwise ALWAYS an object, never
      // saved included: the engine reads null as not offered, and `enabled` is resolved here (the admin's saved
      // choice, else this deployment's default: on for Nodaro's own, off under a white-label surface profile).
      nodaroMotionCustomStyle: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_custom_style: the app settings could not be read")
        if (!engineTakesCustomStyle(getPluginSupports().castSwap)) return null
        return customStyleForPlugin(settings.nodaro_motion_custom_style, customStyleOfferedByDefault())
      },
      // Same rules again: a failed read throws (the engine reads that as not offered, with an alert). Null only to
      // an engine that does not declare `castSwap.planRoles` (it never asks). Otherwise ALWAYS an object, never
      // saved included, with `enabled` resolved here (the admin's saved choice, else this deployment's default:
      // on for Nodaro's own, off under a white-label surface profile).
      nodaroMotionPlanRoles: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_plan_roles: the app settings could not be read")
        const cs = getPluginSupports().castSwap
        if (!engineTakesPlanRoles(cs)) return null
        // The step's review mode only to an engine that reads it (`castSwap.planRolesReview`).
        return planRolesForPlugin(settings.nodaro_motion_plan_roles, planRolesOfferedByDefault(), engineTakesPlanRolesReview(cs))
      },
      // Same rules again: a failed read throws (the engine reads that as not accepted, with an alert). Null only to
      // an engine that does not declare `castSwap.previz` (it never asks). Otherwise ALWAYS an object, never saved
      // included, with `enabled` resolved here (the admin's saved choice, else this deployment's default: on for
      // Nodaro's own, off under a white-label surface profile).
      nodaroMotionPreviz: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_previz: the app settings could not be read")
        if (!engineTakesPreviz(getPluginSupports().castSwap)) return null
        return previzForPlugin(settings.nodaro_motion_previz, previzOfferedByDefault())
      },
      // Same rules: a failed read throws (null would take the line out of every direct run). Null when never saved or
      // every engine is off, AND to an engine that does not declare `castSwap.shotLock` (it never asks); else each
      // engine that is on under its current AND its earlier keys (the masking setting's shim). An entry by run type
      // only to an engine that declares `castSwap.shotLockRunTypes`: any other reads only "on", so it is left out.
      nodaroMotionShotLock: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_shot_lock: the app settings could not be read")
        if (!engineTakesShotLock(getPluginSupports().castSwap)) return null
        return shotLockForPlugin(settings.nodaro_motion_shot_lock, getPluginSupports().castSwap)
      },
      // Same rules: a failed read throws (the engine then asks for its own default, with an alert). Null to an engine
      // that does not declare `castSwap.shotListFps` (it never asks). Otherwise ALWAYS an object: `fps` when an admin
      // chose a rate, none while the engine's default decides, and `fps: 1` (the clip as before) on a deployment that
      // cannot serve a call carrying a rate (it rides only on the model provider's own API: no key for it here).
      nodaroMotionShotListFps: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_shot_list_fps: the app settings could not be read")
        if (!engineTakesShotListFps(getPluginSupports().castSwap)) return null
        return shotListFpsForPlugin(settings.nodaro_motion_shot_list_fps, geminiKeySet())
      },
      // Offer Flash: each engine whose Flash choice every user may pick ("on"), by its public id. Null when it was
      // never saved or every engine is off, AND to an engine that does not declare `castSwap.flashChoices` (it never
      // asks). A failed settings read throws: the engine then refuses the Flash choice (never a silent base run).
      nodaroMotionFlashOffer: async () => {
        const settings = await getAppSettings()
        if (settingsReadFailed(settings)) throw new Error("nodaro_motion_flash_offer: the app settings could not be read")
        if (!engineTakesFlashChoices(getPluginSupports().castSwap)) return null
        return flashOfferForPlugin(settings.nodaro_motion_flash_offer)
      },
    },
    deployment: { publicUrl: appBaseUrl() },
    redis: {
      url: config.REDIS_URL,
      // Keys under the lease namespace are writable only through `lease` below —
      // a kv write there could forge or wipe another holder's lease.
      kv: {
        get: (key) => redis.get(key),
        set: async (key, value, ttlSeconds) => {
          assertNotLeaseKey(key)
          if (ttlSeconds === undefined) await redis.set(key, value)
          else await redis.set(key, value, "EX", ttlSeconds)
        },
        del: async (...keys) => {
          keys.forEach(assertNotLeaseKey)
          return redis.del(...keys)
        },
        incr: async (key) => {
          assertNotLeaseKey(key)
          return redis.incr(key)
        },
        expire: async (key, seconds) => {
          assertNotLeaseKey(key)
          return redis.expire(key, seconds)
        },
        ttl: (key) => redis.ttl(key),
      },
      lease: { acquire: acquireLease, renew: renewLease, release: releaseLease },
    },
    accountSecrets: {
      list: listAccountSecrets,
      get: getAccountSecret,
      update: updateAccountSecret,
      delete: deleteAccountSecret,
      // The store's only encrypt/decrypt sites — the daemon host's toolkit only.
      ...(opts.role === "daemon" ? { upsert: upsertAccountSecret, open: openAccountSecret } : {}),
    },
    daemons: { request: (input) => requestPluginDaemon(input) },
    // Starting runs for any owner's trigger rows is the daemon host's alone.
    ...(opts.role === "daemon" ? { triggers: { listActive: listActivePluginTriggers, fire: firePluginTrigger } } : {}),
    sse: { create: (req, reply) => createSSEStream(req, reply) },
    social: { sendTelegramBotText: sendTelegramBotTextFor },
    // The deployment's voice lock for the voices a plugin route sends: the
    // verdict the speech routes give (lib/voice-gender.ts), read at call time.
    // No lock: an allow, nothing read.
    voices: {
      isLocked: () => voiceLockActive(),
      assertAllowed: async (voiceId, opts) => {
        const verdict = await judgeVoice(voiceId, { userId: opts.userId })
        if (!verdict.allowed) throw new PluginHttpError(400, voiceNotAvailableBody(), new VoiceNotAvailableError(verdict.reason))
      },
    },
    // The deployment's switch for links to outside content, for the links a
    // plugin route fetches or hands to a provider itself (lib/link-imports.ts),
    // the same answer the platform's own import routes give.
    imports: {
      linksAllowed: () => surfaceAllowsLinkImports(),
      assertLinkAllowed: assertPluginLinkAllowed,
    },
    db: supabase,
    workflows: {
      writeCompatible,
      accessCols: WORKFLOW_ACCESS_COLS,
      // As stored unless the plugin asks (types.ts `loadWorkflowFor`): the
      // core loaders resolve saved result ids by default, which a plugin call
      // that only judges the row would pay for and throw away.
      loadWorkflowFor: (req, reply, userId, workflowId, min, cols, failureMessage, opts) =>
        loadWorkflowFor(req, reply, userId, workflowId, min, cols, failureMessage, { resolveResultIds: false, ...opts }),
      canChangeVisibility: canChangeWorkflowVisibility,
      supportsEditableCopySharing: true,
      loadStudioEditableCopySource: (req, reply, userId, workflowId, min, cols, failureMessage, opts) =>
        loadStudioEditableCopySource(req, reply, userId, workflowId, min, cols, failureMessage, { resolveResultIds: false, ...opts }),
      changesStudioPublishFlag,
    },
    entities: { listOwned: listOwnedEntities },
    // The per-model routing choices (ee/billing/video-route-admin-model.ts); loaded on use.
    adminVideoRoute: {
      get: async () => (await import("../../ee/billing/video-route-admin-model.js")).readRoutedModels(),
      setModel: async (model, setting, actorUserId) =>
        (await import("../../ee/billing/video-route-admin-model.js")).setRoutedModel(model, setting, actorUserId),
    },
    // An internal alert in the admin's list, beside the host's own (ee/billing/video-route-alerts.ts); loaded on use.
    operatorAlerts: {
      record: async (alert) => (await import("../../ee/billing/video-route-alerts.js")).recordPluginOperatorAlert(alert),
    },
    // A message to the founders' Slack channel through the host's own webhook, deduplicated and rate-limited (ee/notifications/plugin-founders-slack.ts); loaded on use.
    // The loader binds each plugin's name onto it (`toolkitForPlugin`); unbound, its keys share one unnamed scope.
    foundersSlack: foundersSlackFor(""),
    auth: {
      workflowAccess: async (userId, workflowId) =>
        (await import("../workflow-access.js")).workflowAccess(userId, workflowId),
      isPlatformAdmin: checkIsAdmin,
      // `required` is `string` on the contract — the scope union is core's to
      // grow, and a structural mirror that pinned it would make every new
      // scope a contract change. Narrowed back here, at the one wiring site.
      requireScope: (granted, required) => requireScope(granted, required as Scope),
      // Throws on a lookup failure rather than returning null: null means
      // "this user holds no platform role", and a plugin gating on a SPECIFIC
      // role (`=== "super_admin"`) fails closed on that, but one gating the
      // other way would not. A database outage must not read as an answer.
      // Uncached, unlike its `isPlatformAdmin` sibling, which goes through
      // admin-check's 5-minute cache and its invalidation — ask for the
      // boolean unless the exact role matters.
      platformRole: async (userId) => {
        const { data, error } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle()
        if (error) throw new Error(`platformRole lookup failed: ${error.message}`)
        return (data?.role as string | undefined) ?? null
      },
      // The GoTrue record, result shape and all: a plugin that ports an app
      // module reading `supabase.auth.admin.getUserById` keeps that module's
      // own error handling. Service role only — nothing here is reachable
      // from a request without the plugin choosing to read it.
      getUserById: (userId) => supabase.auth.admin.getUserById(userId),
    },
    // Organization money-in (E2/P13). Dynamic ee imports on purpose: the
    // toolkit is core, and core may not statically import ee/ — the same shim
    // shape as credit-guard. The plugin `?.`-guards this member (additive
    // contract rule), so an older host simply has no org checkout.
    // Gated on hasCredits(): only a Cloud build has Stripe wiring — leaving
    // the member absent on Business/Community makes the plugin's own
    // `billing_unavailable` 503 the honest answer instead of a raw Stripe
    // failure from a host that was never meant to sell anything.
    ...(hasCredits()
      ? {
          billing: {
            createOrgPackCheckout: async (orgId: string, actorUserId: string, packId: string) => {
              const { createOrgPackCheckout } = await import("../../ee/billing/org-customer.js")
              return createOrgPackCheckout(orgId, actorUserId, packId)
            },
            getOrgCustomerPortalUrl: async (orgId: string, actorUserId?: string) => {
              const { getOrgCustomerPortalUrl } = await import("../../ee/billing/org-customer.js")
              return getOrgCustomerPortalUrl(orgId, actorUserId)
            },
          },
          // The price list, its markups and the offers on sale, read and saved as the admin's own
          // pricing pages do (ee/billing/admin-pricing.ts). Same Cloud-only gate and ee/ shim as `billing`.
          adminPricing: {
            get: async (priceIds: readonly string[]) => (await import("../../ee/billing/admin-pricing.js")).adminPricingGet(priceIds),
            set: async (changes: ReadonlyArray<{ id: string; baseCredits: number }>, actorUserId: string) =>
              (await import("../../ee/billing/admin-pricing.js")).adminPricingSet(changes, actorUserId),
            markupOf: async (priceId: string) => (await import("../../ee/billing/admin-pricing.js")).adminPricingMarkupOf(priceId),
            setMarkup: async (key: string, percent: number, actorUserId: string) =>
              (await import("../../ee/billing/admin-pricing.js")).adminPricingSetMarkup(key, percent, actorUserId),
            offers: async () => (await import("../../ee/billing/admin-pricing.js")).adminPricingOffers(),
            sheet: async () => (await import("../../ee/billing/admin-pricing.js")).adminPricingSheet(),
          },
        }
      : {}),
  }
}
