import { getJobId } from "../../lib/job-cancellation.js"
import { beginPlannedVideoSegment, markVideoSendStarted } from "../../lib/video-send-start.js"
/**
 * KIE.ai Video Provider
 *
 * Implements ImageToVideoProvider, TextToVideoProvider, VideoToVideoProvider,
 * MotionTransferProvider, and LipSyncProvider interfaces. (Topaz video upscale
 * moved to Replicate 2026-10-25 — providers/replicate/topaz.ts.)
 * Extracted from services/kie-ai.ts.
 */

// @reads-none reads only the trimmed media it renders into a work dir
import type {
  ImageToVideoProvider,
  TextToVideoProvider,
  VideoToVideoProvider,
  MotionTransferProvider,
  LipSyncProvider,
  LipSyncOptions,
  VideoLipSyncOptions,
  SpeechToVideoProvider,
  ProviderResult,
  ProviderOptions,
  ReconcileOpts,
} from "../provider.interface.js"
import { snapToNearestDuration, FRAME_MODE_ADAPTIVE_ONLY_ASPECT, supportsAutoVideoDuration, listedSeedanceTaskType, seedanceTaskTypeFitsMedia, type DeclaredSeedanceTaskType, isSeedance2Provider, isMinimaxH3Provider, normalizeMinimaxH3Resolution, isGeminiOmniProvider, geminiOmniRenderResolution, isHappyWanProvider, editSourceProblem, speaksWan3Request, normalizeWan3Resolution, isViduQ4Provider, normalizeViduQ4Resolution, isKling3OmniProvider, isKling4RunnerProvider, isGrokVideo15Provider, videoStartFrameOnlyResolution, videoStartFrameOnlyMessage, isVeoProvider, videoProviderReferenceSyntax, applyVideoNegativePrompt, applyVideoAudioToggle, DEFAULT_VIDEO_PROVIDER, SEEDANCE_2_REF_LIMITS, VIDEO_REF_LIMITS_BY_PROVIDER, videoReferenceRunDurationSec } from "@nodaro/shared/models"
import { VIDEO_DURATION_AUTO, isAutoVideoDuration, getModel, isSeedanceDraftCapable, SEEDANCE_DRAFT_RESOLUTION, isVideoAutoAspectToken, videoAutoAspectRunsAt } from "@nodaro/shared/model-catalog"
import { getLipSyncMaxAudioSeconds, infinitalkResolution, motionTransferResolution, speechToVideoRun, wanVideoEditAskedSeconds, type SpeechToVideoResolution } from "@nodaro/shared/credits"
import { videoCharacterClipsBilledAsReferenceVideo, videoCharacterRefProblem, videoCharacterVoiceCap } from "@nodaro/shared/video"
import { resolveSeedance2Inputs, resolveGeminiOmniI2vInputs, resolveVeoI2vInputs, placeFramesAfterReferences } from "@nodaro/prompts/assembly"
import { wanRun, type WanRun, grokImagineResolution, hailuoRender, isHailuoSizedProvider, kling3RenderMode, isSeedanceV1Provider, isWan27VideoProvider, normalizeWan27VideoResolution, isGeminiOmniPerSecondProvider, isPixverseV6MaxProvider, isLtx25Provider, isMagi2Provider, isMuseVideo2Provider, pricedOutputDurationSec, type Ltx25Provider, QUEUED_VIDEO_TO_VIDEO_JOB_PROVIDER, geminiOmniEditSec } from "@nodaro/shared/models"
import { GEMINI_OMNI_12_MAX_IMAGES, GEMINI_OMNI_12_RATE_USD_PER_SEC, buildGeminiOmni12Request, geminiOmni12AsksAuto, geminiOmni12DurationSec, geminiOmni12FixedAspect, geminiOmni12FrameAspect, geminiOmni12Resolution, geminiOmni12SendsRealFrames, prepareGeminiOmniSource } from "./gemini-omni-12.js"
import {
  createSanitizedError,
  runKieTask,
  runVeoTask,
  MAX_POLL_ATTEMPTS_VIDEO,
  MAX_POLL_ATTEMPTS_LIP_SYNC_LONG,
} from "./client.js"
import { listedClipKieCredits } from "./listed-clip-credits.js"
import { ALEPH_SEND, KIE_VIDEO_SEND, LUMA_MODIFY_SEND, RUNWAY_GENERATE_SEND, afterRouteSend, type KieSendCheck } from "./content-check-fields.js"
import { imageInputSizeProblem, type ImageInputLimits } from "./image-input-limits.js"
import { snapAspectRatioToken } from "../video/aspect-ratio.js"
import { geminiOmniInputProblem } from "../../lib/gemini-omni-inputs.js"
import { SEEDANCE_2_DEFAULT_ASPECT, resolveCatalogAspect } from "../../lib/seedance-request-shape.js"
import { deriveKieEgressDimensions } from "./egress-dimensions.js"
import { resolveOmniCharacterIds, forgetOmniCharacters, isInvalidOmniCharacterError, isInvalidOmniAudioError } from "./omni-character.js"
import { kling3Generate } from "./kling3-client.js"
import { KLING_3_OMNI_MAX_REFERENCE_IMAGES, buildKling3OmniRequest, kling3OmniPictureProblem } from "./kling3-omni.js"
import { kling3OmniRender } from "../kling3-omni-render.js"
import { buildKling4Request } from "./kling4.js"
import { buildGrokVideo15Request } from "./grok-video-15.js"
import { buildPixverseV7Request } from "./pixverse-v7.js"
import { heldReferenceSec } from "./default-send-cost.js"
import { buildPixverseV6MaxRequest } from "./pixverse-v6-max.js"
import { buildLtx25AudioRequest, buildLtx25Request } from "./ltx-2-5.js"
import { buildMagi2Request, magi2CostUsd } from "./magi-2.js"
import { probeMagi2FrameAspect } from "./magi-2-frame-aspect.js"
import { buildMuseVideo2Request, museVideo2CostUsd, museVideo2DurationSec, museVideo2PreviousVideoOf } from "./muse-video-2.js"
import { probeMuseVideo2FrameAspect } from "./muse-video-2-frame-aspect.js"
import { probeMuseVideo2PreviousVideoAspect } from "./muse-video-2-previous-video-aspect.js"
import { ROUTED_IMAGE_FORMATS, routedMediaBody } from "./routed-media.js"
import { kling3OmniKieCredits } from "./kling-cost.js"
import { kling4CostUsd } from "./kling4-cost.js"
import { runRunwayTask, runAlephTask } from "./runway-client.js"
import { runLumaModifyTask } from "./luma-client.js"
import {
  KIE_VIDEO_MODELS,
  KIE_TEXT_TO_VIDEO_MODELS,
  KIE_VIDEO_TO_VIDEO_MODELS,
  KIE_MOTION_TRANSFER_MODELS,
  KIE_LIP_SYNC_MODELS,
  KIE_SPEECH_TO_VIDEO_MODELS,
  KIE_CREDIT_USD,
  VIDU_Q4_REFERENCE_MODEL,
  kieModelAcceptsResolution,
  type KieModelConfig,
} from "./models.js"
import { kieCreditsUsd, kieRecordedCost, type KieRecordedCost } from "./billed-cost.js"
import { kling3CostUsd } from "./kling3-cost.js"
import { applyWan27VideoParams, wan27VideoCostUsd } from "./wan-2-7-video.js"
import { seedanceV1Levers } from "./seedance-v1.js"
import { wanListedCostUsd } from "./wan-cost.js"
import { logCreditAudit, extractCreditFields } from "../../lib/credit-audit.js"
import { downloadFile, runFfmpeg, getVideoDuration, createWorkDir, cleanupWorkDir } from "../video/ffmpeg-utils.js"
import { uploadJobScratchBuffer } from "../../lib/job-scratch.js"
import { mp3EncodeArgs } from "../video/mp3-encode.js"
import { lipSyncRateModelOf, type LipSyncInputRule } from "../../lib/lip-sync-inputs.js"
import { probeImageSource } from "../../lib/image-source-probe.js"
import { LIP_SYNC_TRIM_MARGIN_SEC, prepareRateLipSyncAudio } from "./lip-sync-audio.js"
import { ensureVideoFitsSize, KLING_4_REF_VIDEO_LIMIT } from "./reference-video-size.js"
import { prepareReferenceAudioUrls } from "./reference-audio-convert.js"
import { reencodeReferenceVideo, reencodeReferenceVideos } from "./reference-video-reencode.js"
import { fetchOwnMedia } from "../../lib/fetch-own-media.js"
import { withHeifDecodeFallback } from "../../utils/heif-decode.js"
import { originalCdnImageUrl } from "../../lib/cdn-original-url.js"
import { imageHasMetadata } from "../../lib/image-metadata.js"
import { labelInputFailure, urlForLog, type InputStep } from "./input-label.js"
import { pictureShapeSentence } from "./aspect-ratio-sentence.js"
import { displayedSize, planImageSize } from "../../lib/image-min-size.js"
import { isSendDefault, takeAlternateRoute, type AlternateRouteRun } from "../../lib/alternate-route.js"
import { routeOnlyFailure } from "../../lib/route-only-models.js"
import { assertDefaultRunAllowed } from "../../lib/default-run-gate.js"
import { kling45Request, kling45ReferencePictures, KLING_45_PREVIEW_MAX_PICTURES } from "./kling45.js"
import { defaultSendCostUsd, kling45CostUsd, happywanSendCostUsd, measuredReferenceSec, sendOutputSec, wan3SendCostUsd, type DefaultSendFacts } from "./default-send-cost.js"
import { isRoutableVideoModel } from "../../lib/video-route-policy.js"
import { stopFinishesStartedRun } from "@nodaro/render-rules"
import { buildWan3Request, WAN_3_AUTO_DURATION, WAN_3_DEFAULT_DURATION_SEC } from "./wan-3.js"
import { applyMinimaxH3Params, minimaxH3TaskModel } from "./minimax-h3-request.js"
import { defaultSendGateBody, geminiOmni12RoutedBody, grokVideo15RoutedBody, kling4RoutedBody, wan3RequestRoutedBody } from "./routed-bodies.js"
import { join } from "node:path"
import { longRenderPollAttempts } from "./long-render.js"
import { readFile } from "node:fs/promises"
import sharp from "sharp"
import {
  isSeedance2EditModeInput,
  isSeedance2EditModeRejection,
  providerErrorText,
  seedance2EditModeResendInput,
  SEEDANCE_2_EDIT_MODE_PARAMS,
  SEEDANCE_TASK_TYPE_WIRE_KEY,
} from "./seedance-edit-mode.js"

function mapAspectRatio(_provider: string, aspectRatio: string): string {
  return aspectRatio
}

/**
 * Aspect ratios we forward to KIE for happyhorse-ref2v — catalog-derived (the
 * picker's single source), so the runtime allowlist cannot drift from the UI.
 * Ref2V is the only HappyHorse mode on the i2v path with a native aspect_ratio
 * param (i2v proper infers AR from the input image, so it
 * must NOT be sent one — the 1.1 schema rejects unknown params). Off-set values
 * (stale "adaptive"/"Auto" from an SDK caller) are dropped so KIE falls back to
 * its 16:9 default instead of 422ing.
 */
const HAPPYHORSE_REF2V_ASPECT_RATIOS = new Set<string>([
  ...(getModel("happyhorse-ref2v")?.aspectRatios ?? []),
])

/**
 * `KIE_SEEDANCE_25_OUTPUT_FORMAT` — the container we ask Seedance 2.5 for.
 *
 * `mov` is H.264 **yuv444p** + **PCM** audio; ModelArk recommends it as both
 * input and output for edit/extension rounds because it keeps colour and
 * brightness consistent across joins (reproduced on KIE 2026-08-29: every mov
 * join carried roughly half the luma drop of the mp4 joins). Anything other
 * than the exact string `mov` — unset, `mp4`, junk — resolves to `mp4`, which
 * is KIE's own default and is sent as NO field at all, so the payload stays
 * byte-identical to today.
 *
 * Read at call time (never cached at module load) so a Railway variable change
 * takes effect on the next job instead of the next deploy.
 *
 * Seedance 2.0 has no `output_format` field on KIE — only 2.5 gets it.
 */
export function seedance25OutputFormat(): "mp4" | "mov" {
  return process.env.KIE_SEEDANCE_25_OUTPUT_FORMAT === "mov" ? "mov" : "mp4"
}

/**
 * Merge Seedance 2.0 options into the KIE payload (I2V + T2V).
 *
 * Delegates the three mutually-exclusive KIE input modes (first-frame /
 * first-last-frame / reference) to the shared `resolveSeedance2Inputs` resolver,
 * then writes/deletes the frame + reference keys and appends the resolver's
 * frame prompt suffix. Frames ride along in reference mode (moved into
 * reference_image_urls after the user's own images) instead of being rejected
 * when a multimodal reference is present.
 *
 * NB: generate_audio is set by applyVideoAudioToggle (the shared neutral-intent
 * dispatcher) at the call sites, BEFORE this runs — so the Studio `sound`
 * toggle reaches Seedance 2 too, not just the legacy `generateAudio` key.
 * Reference audio beside a first frame (audio-driven lip-sync) is reference
 * media like any other: the resolver moves the frame into
 * `reference_image_urls`, after the user's own images, and the run goes out in
 * reference mode beside the audio.
 */
export function applySeedance2Params(
  input: Record<string, unknown>,
  options: ProviderOptions | undefined,
  provider?: string,
): void {
  // Passthrough params (unchanged behavior).
  input.web_search = options?.webSearch ?? false
  if (options?.nsfwChecker !== undefined) input.nsfw_checker = options.nsfwChecker
  if (options?.aspectRatio) input.aspect_ratio = options.aspectRatio
  if (options?.resolution) input.resolution = options.resolution
  if (input.duration !== undefined) input.duration = Number(input.duration)
  // Seedance Draft: KIE rejects any resolution but 480p on a draft. The routes
  // and the workflow engine already priced and sent 480p; pinning it here too
  // keeps a direct caller (the plugin toolkit) from asking for a draft KIE
  // would refuse.
  if (options?.draft === true && isSeedanceDraftCapable(provider)) {
    input.draft = true
    input.resolution = SEEDANCE_DRAFT_RESOLUTION
  }

  // Unified input resolution: pick the KIE mode, order reference_image_urls, and
  // emit the frame prompt suffix. video.ts is the single chokepoint every run
  // path (single-node route + orchestrator worker) flows through, so appending
  // the suffix here applies it exactly once.
  //
  // Limits are the PROVIDER's own (2026-08-15): Seedance 2.5 takes the same
  // three input kinds at 30/10/10 where 2.0 stops at 9/3/3 — without this the
  // 2.5 caps were silently squeezed to 2.0's. Spread over the 2.0 defaults so
  // a map entry with partial fields can never yield an undefined cap.
  const limits = {
    ...SEEDANCE_2_REF_LIMITS,
    ...(provider ? (VIDEO_REF_LIMITS_BY_PROVIDER[provider] ?? {}) : {}),
  }
  const resolved = resolveSeedance2Inputs({
    prompt: typeof input.prompt === "string" ? input.prompt : undefined,
    firstFrameUrl: typeof input.first_frame_url === "string" ? input.first_frame_url : undefined,
    lastFrameUrl: typeof input.last_frame_url === "string" ? input.last_frame_url : undefined,
    refImageUrls: options?.referenceImageUrls,
    refVideoUrls: options?.referenceVideoUrls,
    refAudioUrls: options?.referenceAudioUrls,
    limits,
  })

  if (resolved.firstFrameUrl) input.first_frame_url = resolved.firstFrameUrl
  else delete input.first_frame_url
  if (resolved.lastFrameUrl) input.last_frame_url = resolved.lastFrameUrl
  else delete input.last_frame_url

  if (resolved.referenceImageUrls.length > 0) input.reference_image_urls = resolved.referenceImageUrls
  else delete input.reference_image_urls
  if (resolved.referenceVideoUrls.length > 0) input.reference_video_urls = resolved.referenceVideoUrls
  else delete input.reference_video_urls
  if (resolved.referenceAudioUrls.length > 0) input.reference_audio_urls = resolved.referenceAudioUrls
  else delete input.reference_audio_urls

  // Aspect snap. Both route Zod enums are a FLAT union of every ratio any video
  // model supports (4:5, 5:4, 9:21 on both; "Auto" on generate-video), and a
  // FieldMapping can inject `aspectRatio` at run time after every UI guard is
  // gone — so an off-enum ratio reaches KIE, which rejects the task
  // synchronously ("Invalid aspect ratio setting", app-reports P1). Snapping
  // here mirrors applyMinimaxH3Params: decided AFTER the resolver, because only
  // it knows whether a frame survived into frame mode.
  //
  // "adaptive" is IN the seedance enum (NATIVE_ADAPTIVE_ASPECT) and is left
  // alone; "Auto" is the unified node's provider-agnostic token and has no
  // provider meaning, so it becomes adaptive when there is something to match
  // and the fixed default otherwise.
  const resolvedAspect = resolveCatalogAspect(
    provider,
    typeof input.aspect_ratio === "string" ? input.aspect_ratio : undefined,
    {
      hasVisualInput: Boolean(
        resolved.firstFrameUrl ||
        resolved.lastFrameUrl ||
        resolved.referenceImageUrls.length > 0 ||
        resolved.referenceVideoUrls.length > 0,
      ),
      fallback: SEEDANCE_2_DEFAULT_ASPECT,
    },
  )
  if (resolvedAspect !== undefined) input.aspect_ratio = resolvedAspect

  // Start-frame modes on some models (Seedance 2.5) reject every explicit aspect
  // ratio with a 422 — see FRAME_MODE_ADAPTIVE_ONLY_ASPECT. Coerce AFTER the
  // resolver, because only it knows whether a frame survived into frame mode (a
  // frame can be demoted into reference_image_urls, where ratios stay legal).
  // Lossless: with a start frame, "adaptive" IS the frame's own aspect.
  if (
    provider &&
    FRAME_MODE_ADAPTIVE_ONLY_ASPECT.has(provider) &&
    resolved.firstFrameUrl &&
    input.aspect_ratio !== undefined &&
    input.aspect_ratio !== "adaptive"
  ) {
    input.aspect_ratio = "adaptive"
  }

  // Container selection is 2.5-only and CALLER-driven: `output_format` does not
  // exist on KIE's `bytedance/seedance-2` schema, and a caller whose raw KIE
  // bytes ARE the deliverable must never receive mov (storage stamps every
  // provider video `.mp4`/`video/mp4`, so mov bytes under that key would be an
  // unplayable result). Deliberately NOT read from the env here — the lever is
  // consulted by the seedance extend worker, whose deliverable is re-encoded by
  // the stitch, and passed in as `options.outputFormat` (as is a t2v child
  // job's own request, which its parent re-encodes). `mp4` is KIE's default
  // and is sent as no field, keeping the mp4 payload byte-identical.
  if (provider === "seedance-2-5" && options?.outputFormat === "mov") {
    input.output_format = "mov"
  }

  // The declared reference task type: decided AFTER the resolver, because only
  // it knows whether the body became a multimodal reference task.
  const referenceTaskType = seedanceTaskTypeForBody(input, options, provider)
  if (referenceTaskType !== undefined) input[SEEDANCE_TASK_TYPE_WIRE_KEY] = referenceTaskType

  if (resolved.promptSuffix) {
    const base = typeof input.prompt === "string" ? input.prompt : ""
    input.prompt = base ? `${base}\n\n${resolved.promptSuffix}` : resolved.promptSuffix
  }
}

/**
 * The `omni_reference_task_type` a prepared Seedance body carries, or
 * `undefined` for none — the last line of defence behind the routes, which
 * already resolved the declaration before pricing (`resolveSeedanceTaskType`).
 * Read off the body as it will be sent, after `resolveSeedance2Inputs` chose
 * its mode and the aspect ratio was snapped, and only when every condition
 * holds:
 *   - the model's catalog `referenceTaskTypes` lists the value
 *     (`listedSeedanceTaskType`: an unknown model, `auto` and junk are none);
 *   - no `first_frame_url` — KIE refuses the field on a text-only body and in
 *     both frame modes ("only supported in multimodal reference tasks");
 *   - the body's `reference_*_urls` are the media the type needs
 *     (`seedanceTaskTypeFitsMedia`, the resolver's own rule): `edit` and
 *     `extend` need `reference_video_urls`, `reference` any reference media;
 *   - the body is in the type's shape: `edit` in the edit shape (`adaptive`
 *     and -1, {@link isSeedance2EditModeInput}), `extend` at `adaptive`. A
 *     request through the routes always is (the resolver forced it); a caller
 *     that skipped them (a plugin queueing free-form job data) may not be, and
 *     the provider refuses such a body, so the field is left off and one
 *     warning is logged.
 * No option → no field, so the body stays byte-identical to today's.
 */
function seedanceTaskTypeForBody(
  input: Record<string, unknown>,
  options: ProviderOptions | undefined,
  provider: string | undefined,
): DeclaredSeedanceTaskType | undefined {
  const taskType = listedSeedanceTaskType(provider, options?.referenceTaskType)
  if (taskType === undefined) return undefined
  if (input.first_frame_url !== undefined) return undefined
  const count = (key: string): number => {
    const urls = input[key]
    return Array.isArray(urls) ? urls.length : 0
  }
  const media = {
    imageCount: count("reference_image_urls"),
    videoCount: count("reference_video_urls"),
    audioCount: count("reference_audio_urls"),
  }
  if (!seedanceTaskTypeFitsMedia(taskType, media)) return undefined
  const inShape =
    taskType === "edit" ? isSeedance2EditModeInput(input)
    : taskType === "extend" ? input.aspect_ratio === "adaptive"
    : true
  if (!inShape) {
    console.warn(
      `[KIE.ai] ${provider}: not declaring reference task type "${taskType}": the body is not in its shape (aspect_ratio=${String(input.aspect_ratio)}, duration=${String(input.duration)}; ${taskType === "edit" ? "edit needs adaptive and -1" : "extend needs adaptive"}). Sending it undeclared.`,
    )
    return undefined
  }
  return taskType
}

export { isSeedance2EditModeRejection, SEEDANCE_2_EDIT_MODE_PARAMS }

/**
 * Submit a KIE video task, retrying ONCE if Seedance rejected it as an edit.
 *
 * The single chokepoint both standard createTask paths (i2v + t2v) use, so the
 * Seedance edit-mode recovery cannot be half-wired. Every other provider gets
 * plain {@link runKieTask} behaviour: the retry is gated on the provider AND on
 * the provider's own words.
 *
 * Returns the payload that actually produced the video (`sentInput`) so the
 * caller's credit audit reports the duration KIE billed, not the one we first
 * asked for.
 */
/**
 * Every send of a routable model (`isRoutableVideoModel`: every model on the
 * shared routable list) states its route context — the job it runs for
 * (`routeJob`), or that it has no row of its own (`routeRowless`) — so a
 * routed job can never reach the default upstream through a lane that forgot
 * to say whose run it is. The send sites are pinned by
 * `__tests__/video-route-send-sites.test.ts`; this is the run-time alarm.
 */
function warnIfRouteContextMissing(provider: string, reconcileOpts: ReconcileOpts | undefined): void {
  if (!isRoutableVideoModel(provider) || reconcileOpts?.routeJob || reconcileOpts?.routeRowless || reconcileOpts?.routeToken) return
  console.error(`[ALERT] a ${provider} send states no route context (routeJob / routeRowless); it takes the default route`)
}

/**
 * The upstream options of a send on the DEFAULT route, after its bookkeeping:
 * the route keys (`routeJob`, … — the alternate route's opt-in, read before
 * this call) are taken off and never ride on to the upstream call, and a
 * routable model's send is marked started on its job (the stop rule's
 * `video_send_started_at`, serialized with a cancel) or, for a rowless segment
 * of a plugin's run, begins its planned segment on the parent job. First of
 * all, the run's saved routing may keep it off the default provider
 * (lib/default-run-gate.ts): then nothing is sent and the run fails with its
 * hold returned. `body` is the request about to be sent.
 */
async function defaultRouteSendOpts(
  provider: string,
  reconcileOpts: ReconcileOpts | undefined,
  body: Readonly<Record<string, unknown>>,
  facts?: DefaultSendFacts,
): Promise<Omit<ReconcileOpts, "routeJob" | "routeRowless" | "routeToken" | "routeSegmentKey">> {
  await assertDefaultRunAllowed({ provider, reconcileOpts, body, ...(facts ? { facts } : {}) })
  const { routeJob, routeRowless, routeToken: _routeToken, routeSegmentKey: _routeSegmentKey, ...upstreamOpts } = reconcileOpts ?? {}
  // Marked for every model on the shared routable list (`stopFinishesStartedRun`):
  // a stop after this mark finishes the run, and a resumed run adopts the job
  // instead of sending it again. Any other model's send is not marked here.
  if (routeJob && stopFinishesStartedRun(provider)) await markVideoSendStarted(routeJob.jobId)
  const parentJobId = routeRowless && stopFinishesStartedRun(provider) ? getJobId() : undefined
  if (parentJobId) await beginPlannedVideoSegment(parentJobId)
  return upstreamOpts
}

/** The poll budget of a run: its model's render budget when it declares one and covers the run (`long-render.ts`), else the standard ceiling. */
function videoTaskAttemptBudget(provider: string, input: Record<string, unknown>, options: ProviderOptions | undefined, edit = false): number {
  return longRenderPollAttempts(provider, input, MAX_POLL_ATTEMPTS_VIDEO, { referenceVideoSec: options?.referenceVideoDurationsSec, edit })
}

/** The poll budget of a bespoke runner's send (the same rule, with no edit context). */
function kieVideoPollAttempts(modelKey: string, input: Record<string, unknown>): number {
  return longRenderPollAttempts(modelKey, input, MAX_POLL_ATTEMPTS_VIDEO)
}

async function runVideoTaskWithSeedanceEditRetry(
  provider: string,
  taskModel: string,
  input: Record<string, unknown>,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  /** What the request sends (the content check's request hook). The edit resend is the same request: it goes with the texts the first send was prepared with. */
  contentCheck: KieSendCheck,
): Promise<Awaited<ReturnType<typeof runKieTask>> & { sentInput: Record<string, unknown> }> {
  const upstreamOpts = await defaultRouteSendOpts(provider, reconcileOpts, input, { referenceVideoSec: options?.referenceVideoDurationsSec })
  const meta = (payload: Record<string, unknown>) => ({
    ...upstreamOpts,
    modelKey: provider,
    dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(payload) },
  })

  try {
    const first = await runKieTask(taskModel, input, contentCheck, videoTaskAttemptBudget(provider, input, options), options?.onProgress, meta(input))
    return { ...first, sentInput: input }
  } catch (err) {
    const message = providerErrorText(err)
    if (
      !isSeedance2Provider(provider) ||
      !isSeedance2EditModeRejection(message) ||
      isSeedance2EditModeInput(input)
    ) {
      throw err
    }
    // Never mutate the caller's payload — the retry is a new body, the
    // undeclared edit shape (a declared task type is dropped: the provider
    // overrode it).
    const editInput = seedance2EditModeResendInput(input)
    console.warn(
      `[KIE.ai] ${provider} rejected this run as a video EDIT — ratio and duration must follow the source clip. Resubmitting once with ${JSON.stringify(SEEDANCE_2_EDIT_MODE_PARAMS)}. Provider said: ${message}`,
    )
    // No job or task id is in scope here: the client's "Task … FAILED" line
    // above names the task when the rejection came from a poll.
    const declared = input[SEEDANCE_TASK_TYPE_WIRE_KEY]
    if (declared !== undefined) {
      console.warn(
        `[KIE.ai] ${provider}: dropped the declared reference task type "${String(declared)}" from the resubmit — the provider ran the request as an edit`,
      )
    }
    const retried = await runKieTask(taskModel, editInput, contentCheck, videoTaskAttemptBudget(provider, editInput, options, true), options?.onProgress, meta(editInput))
    return { ...retried, sentInput: editInput }
  }
}


// MiniMax Hailuo 3's body (pure, shared with admission): minimax-h3-request.ts.
export { applyMinimaxH3Params, minimaxH3TaskModel }

/**
 * What the generic createTask branch of Image to Video and Text to Video
 * records as a run's provider cost (`jobs.provider_cost`) and its basis: what
 * the provider billed for the task when its record states it, for every model on the
 * branch (MiniMax Hailuo 3 first, decided 2026-11-22: a catalog figure
 * misstates a run whose price follows its length and resolution), else what the
 * provider lists for the clip the request asked for ({@link listedClipKieCredits},
 * marked as computed), or the model's catalog figure, marked as a list figure.
 */
function recordedGenericVideoCost(
  rawRecordInfo: Parameters<typeof kieRecordedCost>[0],
  catalogCost: number,
  provider: string,
  sent: Readonly<Record<string, unknown>>,
): KieRecordedCost {
  const listed = listedClipKieCredits(provider, sent)
  return kieRecordedCost(rawRecordInfo, listed === undefined ? catalogCost : kieCreditsUsd(listed), listed === undefined ? "list_price" : "formula")
}

/** Put a Wan run's length and resolution on its request. Wan Turbo makes 5-second clips only and has no length of its own to name. */
function applyWanRun(input: Record<string, unknown>, provider: string, run: WanRun): void {
  if (provider !== "wan-turbo") input.duration = String(run.durationSec)
  input.resolution = run.resolution
}

// Audio-duration cap per lip-sync provider (seconds).
// Kling AI Avatar 2.0 raised its limit to 5min (May 2026). InfiniTalk still
// enforces a 15s cap upstream. Subtract a small safety margin so ffprobe /
// KIE.ai rounding never trips the upstream rejection — the margin a bucketed
// model's prepared copy is cut by too (`LIP_SYNC_TRIM_MARGIN_SEC`).
function lipSyncAudioCapFor(provider: string): number {
  return getLipSyncMaxAudioSeconds(provider) - LIP_SYNC_TRIM_MARGIN_SEC
}

/**
 * Build the KIE `input` object for a lip-sync request from the model config.
 * Pure + exported for unit testing. Most avatars send `prompt` + a verbatim
 * `resolution`; per-model configs can remap the resolution param/value
 * (OmniHuman → `output_resolution` "720"|"1080") and opt into pe_fast_mode/seed.
 */
export function buildLipSyncInput(
  modelConfig: KieModelConfig,
  args: {
    imageUrl: string
    audioUrl: string
    prompt?: string
    resolution?: string
    options?: LipSyncOptions
  },
): Record<string, unknown> {
  // The image under the model's own key: a string for most avatars, a
  // one-element array where the schema takes a list (OmniHuman 2.0's
  // `image_urls`).
  const imageKey = modelConfig.imageParam ?? "image_url"
  const input: Record<string, unknown> = {
    ...(modelConfig.extraParams ?? {}),
    [imageKey]: modelConfig.imageAsList ? [args.imageUrl] : args.imageUrl,
    audio_url: args.audioUrl,
  }

  // Preserve an omitted performance direction for models that accept it.
  // A schema with a shorter limit gets the prompt cut to it (code points, as a
  // JSON-schema maxLength counts) rather than a refusal after the hold.
  const prompt = args.prompt || "A person speaking naturally"
  if (args.prompt || !modelConfig.optionalLipSyncPrompt) input.prompt = modelConfig.maxPromptChars !== undefined
    ? Array.from(prompt).slice(0, modelConfig.maxPromptChars).join("")
    : prompt

  // Resolution: per-model param name + value mapping (OmniHuman uses
  // output_resolution "720"|"1080"; others send `resolution` verbatim).
  if (modelConfig.resolutionParam) {
    const mapped = args.resolution
      ? (modelConfig.resolutionMap?.[args.resolution] ?? modelConfig.defaultResolution)
      : modelConfig.defaultResolution
    if (mapped) input[modelConfig.resolutionParam] = mapped
  } else if (args.resolution) {
    input.resolution = args.resolution
  }

  // Optional per-model levers.
  if (modelConfig.supportsFastMode && args.options?.fastMode !== undefined) {
    input.pe_fast_mode = args.options.fastMode
  }
  if (modelConfig.supportsSeed && args.options?.seed !== undefined && args.options.seed >= 0) {
    input.seed = args.options.seed
  }

  // A schema that takes a fixed set of keys (OmniHuman 2.0: image_urls,
  // audio_url, prompt, enable_watermark) is sent exactly those: a resolution
  // or any other lever a node carried for another model never reaches it.
  if (modelConfig.inputFields) {
    const allowed = new Set(modelConfig.inputFields)
    return Object.fromEntries(Object.entries(input).filter(([key]) => allowed.has(key)))
  }
  return input
}

/**
 * The whole seconds of audio a lip-sync run is billed for: those it is held
 * for, or, from a caller that names none (a pipeline step that priced its own
 * speech), its audio's measured length up to the model's cap. Undefined when
 * nobody measured it.
 */
function lipSyncListedSeconds(provider: string, heldSeconds: number | undefined, audioSec: number | undefined): number | undefined {
  return heldSeconds ?? (audioSec ? Math.ceil(Math.min(audioSec, lipSyncAudioCapFor(provider))) : undefined)
}

/** What KIE bills for `billedSeconds` of a model priced per second of output, in USD (KIE credits × `KIE_CREDIT_USD`). */
export function lipSyncKieCostUsd(kieCreditsPerSecond: number, billedSeconds: number): number {
  return Math.round(kieCreditsPerSecond * billedSeconds * KIE_CREDIT_USD * 1_000_000) / 1_000_000
}

/** The ffmpeg arguments that cut an audio file to its first `maxSeconds` as a 192 kb/s MP3. */
export function lipSyncAudioTrimArgs(inputPath: string, outputPath: string, maxSeconds: number): string[] {
  return ["-i", inputPath, ...mp3EncodeArgs({ cut: { duration: maxSeconds }, bitrate: "192k" }), "-y", outputPath]
}

/**
 * If audio exceeds the model's max duration, trim it with FFmpeg
 * and upload the trimmed version to R2. Returns the (possibly new) audio URL.
 */
async function ensureAudioDuration(
  audioUrl: string,
  maxSeconds: number,
): Promise<string> {
  let workDir: string | undefined
  try {
    workDir = await createWorkDir("lip-sync-trim")
    // Extract extension from URL (before query params), default to mp3
    const ext = audioUrl.split("?")[0].match(/\.(mp3|wav|m4a|ogg|aac|flac)$/i)?.[1]?.toLowerCase() ?? "mp3"
    const inputPath = join(workDir, `input.${ext}`)
    const outputPath = join(workDir, `trimmed.mp3`)

    console.log(`[KIE.ai] Downloading audio for duration check: ${audioUrl.substring(0, 120)}...`)
    await downloadFile(audioUrl, inputPath)
    const duration = await getVideoDuration(inputPath)
    console.log(`[KIE.ai] Audio duration: ${duration.toFixed(1)}s (limit: ${maxSeconds}s)`)

    if (duration <= maxSeconds) {
      return audioUrl
    }

    console.log(
      `[KIE.ai] Audio duration (${duration.toFixed(1)}s) exceeds ${maxSeconds}s limit — trimming`
    )

    // Always output as mp3 for maximum compatibility with KIE API
    await runFfmpeg(lipSyncAudioTrimArgs(inputPath, outputPath, maxSeconds))

    const trimmedBuffer = await readFile(outputPath)
    // A provider input: the running job's scratch folder, emptied when the job ends.
    const trimmedUrl = await uploadJobScratchBuffer(trimmedBuffer, "lip-sync-trimmed", "mp3", "audio/mpeg")
    console.log(`[KIE.ai] Trimmed audio uploaded: ${trimmedUrl}`)
    return trimmedUrl
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[KIE.ai] Audio trim failed: ${msg}`)
    throw new Error(
      `Lip sync requires audio ≤ ${maxSeconds}s. Auto-trim failed: ${msg}`
    )
  } finally {
    if (workDir) await cleanupWorkDir(workDir)
  }
}

// Max input video duration (seconds) for motion-transfer models.
// KIE.ai Kling 2.6/3.0 motion control enforces 3–30s; use 29.5s safety margin.
const MOTION_TRANSFER_MAX_VIDEO_SECONDS = 29.5

/**
 * If video exceeds the max duration, trim it with FFmpeg
 * and upload the trimmed version to R2. Returns the (possibly new) video URL.
 */
async function ensureVideoDuration(
  videoUrl: string,
  maxSeconds: number,
): Promise<string> {
  let workDir: string | undefined
  try {
    workDir = await createWorkDir("motion-trim")
    const ext = videoUrl.split("?")[0].match(/\.(mp4|mov|mkv|webm)$/i)?.[1]?.toLowerCase() ?? "mp4"
    const inputPath = join(workDir, `input.${ext}`)
    const outputPath = join(workDir, `trimmed.mp4`)

    console.log(`[KIE.ai] Downloading video for duration check: ${videoUrl.substring(0, 120)}...`)
    await downloadFile(videoUrl, inputPath)
    const duration = await getVideoDuration(inputPath)
    console.log(`[KIE.ai] Video duration: ${duration.toFixed(1)}s (limit: ${maxSeconds}s)`)

    if (duration <= maxSeconds) {
      return videoUrl
    }

    console.log(
      `[KIE.ai] Video duration (${duration.toFixed(1)}s) exceeds ${maxSeconds}s limit — trimming`
    )

    await runFfmpeg([
      "-i", inputPath,
      "-t", String(maxSeconds),
      "-c:v", "libx264", "-preset", "fast", "-crf", "18",
      "-c:a", "aac", "-b:a", "128k",
      "-y",
      outputPath,
    ])

    const trimmedBuffer = await readFile(outputPath)
    // A provider input: the running job's scratch folder, emptied when the job ends.
    const trimmedUrl = await uploadJobScratchBuffer(trimmedBuffer, "motion-trimmed", "mp4", "video/mp4")
    console.log(`[KIE.ai] Trimmed video uploaded: ${trimmedUrl}`)
    return trimmedUrl
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[KIE.ai] Video trim failed: ${msg}`)
    throw new Error(
      `Motion transfer requires video ≤ ${maxSeconds}s. Auto-trim failed: ${msg}`
    )
  } finally {
    if (workDir) await cleanupWorkDir(workDir)
  }
}

// Accepted image formats per provider family (from KIE API docs).
// Kling 3.0 (both I2V and motion control) only accepts JPEG/PNG — NOT WebP.
// Kling 4.0 neither: its docs name no format, but KIE fails a task with a WebP
// reference ("Unsupported file format. Images must be JPG or PNG.").
// Most other models accept JPEG/PNG/WebP.
const JPEG_PNG_ONLY = new Set(["jpeg", "png"])
const JPEG_PNG_WEBP = new Set(["jpeg", "png", "webp"])

// Providers that only accept JPEG/PNG (no WebP).
// Kling 2.6 motion control also rejects WebP but its I2V endpoint accepts it.
// Motion-transfer always goes through this check; I2V only for kling-3.0 and wan-i2v.
// Kling 4.0 Flash takes the same treatment as Kling 4.0: its schemas state no
// image format, so it is held to its family's rule rather than probed.
const JPEG_PNG_ONLY_PROVIDERS = new Set(["kling-3.0", "kling-3-omni", "kling-4", "kling-4-keyframes", "kling-4-flash", "kling-4-5-preview"])

// Of those, the ones that get a WebP as a PNG rather than a JPEG: a WebP is
// already lossy, so a PNG adds no further loss and keeps its transparency.
const WEBP_AS_PNG_PROVIDERS = new Set(["kling-3-omni", "kling-4", "kling-4-keyframes", "kling-4-flash", "kling-4-5-preview"])

// Max image file size (10 MB per KIE docs, applies to all models)
const IMAGE_MAX_BYTES = 10 * 1024 * 1024

/**
 * The ONE input-image failure whose cause the user can actually act on, so it
 * gets a real message instead of the generic "please try again" fallback —
 * wrong advice for a file that will fail identically on every retry. The HTTP
 * download failure stays generic on purpose: that one IS often transient.
 */
function unreadableImageError(context: string) {
  return createSanitizedError(
    "Could not read image metadata — unsupported image file",
    context,
    false,
    false,
    {
      userSafeMessage:
        "The input image could not be read (unsupported or corrupt file). Upload a PNG, JPEG, WebP, HEIC or AVIF image.",
    },
  )
}

/** The portrait formats OmniHuman 2.0 reads, as sharp names them (lipSync). */
const OMNIHUMAN_PORTRAIT_FORMATS: Set<string> = new Set(["jpeg", "png", "webp", "gif", "tiff"])

/**
 * The portrait a per-second lip-sync model is sent: the caller's own URL when
 * it already meets the model's minimum side (or its size cannot be read from
 * its header — the price check refused an unreadable one), else an enlarged
 * copy from {@link ensureImageForProvider}.
 */
async function omnihumanPortraitUrl(imageUrl: string, provider: string, rule: LipSyncInputRule): Promise<string> {
  const { image } = rule
  const probe = await probeImageSource(imageUrl)
  if (!probe.size) return imageUrl
  const plan = planImageSize(probe.size.width, probe.size.height, {
    minSide: image.minSide,
    maxSide: image.maxSide,
    minRatio: image.minRatio,
    maxRatio: image.maxRatio,
  })
  if (plan.kind !== "enlarge") return imageUrl
  return ensureImageForProvider(imageUrl, provider, {
    context: "Lip sync generation",
    inputLabel: "portrait image",
    acceptedFormats: OMNIHUMAN_PORTRAIT_FORMATS,
    minDimension: image.minSide,
    maxDimension: image.maxSide,
    minAspectRatio: image.minRatio,
    maxAspectRatio: image.maxRatio,
    // The model's own cap ("under 30 MB"), not the 10 MB default.
    maxBytes: image.maxBytes - 1,
  })
}

/** A model's name for a sentence the user reads: its catalog label, else its id. */
function providerLabel(provider: string): string {
  return getModel(provider)?.label ?? provider
}

interface ImageConstraints {
  /** Human-readable context for error messages */
  context: string
  /** Override accepted formats (defaults to provider-based lookup) */
  acceptedFormats?: Set<string>
  /**
   * Minimum pixel dimension (width AND height must be >= this). A smaller
   * picture is ENLARGED to it, its shape kept (lib/image-min-size.ts), and
   * refused only when no copy of its shape fits `maxDimension` and the ratio
   * bounds too, or when `preserveGeometry` holds its pixel grid.
   */
  minDimension?: number
  /** Minimum aspect ratio (width/height) */
  minAspectRatio?: number
  /** Maximum aspect ratio (width/height) */
  maxAspectRatio?: number
  /** Allow edge padding for free-standing references only. */
  padReference?: boolean
  /**
   * Re-encode to JPEG even when the source format is otherwise accepted.
   * Drops the alpha channel and shrinks the file — needed for the MiniMax/Hailuo
   * backend, which 500s on large RGBA PNGs despite the docs only listing a 10MB cap.
   */
  forceJpeg?: boolean
  /** Downscale (preserving aspect ratio) so neither side exceeds this many pixels. */
  maxDimension?: number
  /** The largest file sent, in bytes (default {@link IMAGE_MAX_BYTES}, 10 MB). */
  maxBytes?: number
  /**
   * The sides, pixel count and shape the model's API takes
   * (`KieModelConfig.inputImageLimits`, image-input-limits.ts). A picture
   * outside them is refused with a sentence naming the limit, never resized.
   * Its shape bounds join `minAspectRatio` / `maxAspectRatio` (those win when
   * both are set).
   */
  inputLimits?: ImageInputLimits
  /**
   * Re-encode losslessly (WebP if the SKU accepts it, else PNG) rather than to
   * JPEG, falling back to the JPEG ladder only if the lossless result exceeds
   * the size cap. Set by lanes whose product promise is fidelity — image edit
   * and upscale — where a lossy, alpha-flattening re-encode of the SOURCE
   * would degrade exactly what the user is paying the SKU to preserve.
   * Ignored when `forceJpeg` is set.
   */
  preferLossless?: boolean
  /**
   * Never change the pixel grid on our own initiative (skips the >10 MB
   * fallback downscale). Set when the caller has something aligned to the
   * source dimensions — an inpainting mask — that a silent resize would
   * de-align.
   */
  preserveGeometry?: boolean
  /**
   * Which input this is, for the log line and `error_detail` when its
   * preparation fails ("reference image #2", "start frame"). Default:
   * "image".
   */
  inputLabel?: string
  /**
   * Always send a copy of our own, re-encoded in an accepted format, even when
   * the file needs nothing (a JPEG or PNG keeps its format; anything else is
   * converted as usual): set when the receiver judges the file by its LINK and
   * this link names a format it refuses (an alternate-route send, for every
   * model it carries: `routedSendConverts` in `routed-media.ts`).
   */
  reencode?: boolean
}

/**
 * Ensure the image is in a format/size accepted by the target provider.
 *
 * - Kling 3.0: JPEG/PNG only (auto-converts WebP/GIF to JPEG)
 * - Kling 4.0: JPEG/PNG only (auto-converts WebP to PNG, GIF to JPEG)
 * - Wan 2.6 I2V: min 256×256px
 * - Kling 2.6 motion: min 300px, aspect ratio 2:5–5:2
 * - Hailuo/MiniMax I2V: re-encode to JPEG (drops alpha) — backend 500s on large RGBA PNGs
 * - All KIE I2V: longest side capped (caller passes maxDimension, currently 2048px)
 * - All: max 10 MB (progressive JPEG compression + resize), or the caller's `maxBytes`
 * - A model's declared input limits (`inputLimits`): refused outside them, never resized
 *
 * Returns the original URL if no processing is needed, or a new R2 URL.
 *
 * Shared by BOTH KIE lanes. The video lanes (i2v frames, reference images,
 * motion) have called it since 2026-08; the IMAGE lanes (`image.ts::editImage`)
 * joined in 2026-09 after "file type not supported" reached users verbatim from
 * topaz and recraft (app-reports §11.3, P5). Exported rather than copied so
 * there stays exactly ONE place that decides what a provider will accept.
 */
export async function ensureImageForProvider(
  inputUrl: string,
  provider: string,
  constraints?: ImageConstraints,
): Promise<string> {
  // A CDN display rendition (`/cdn-cgi/image/…`, often AVIF and downscaled)
  // is never the input: its original file is (lib/cdn-original-url.ts).
  const imageUrl = originalCdnImageUrl(inputUrl)
  const label = constraints?.inputLabel ?? "image"
  if (imageUrl !== inputUrl) {
    console.log(`[KIE.ai] input ${label}: a CDN display rendition, using its original ${urlForLog(imageUrl)}`)
  }
  // Each failure names the input and the step it failed at; the error itself
  // is rethrown unchanged (input-label.ts).
  let step: InputStep = "download"
  try {
    return await prepareImageForProvider(imageUrl, provider, constraints, (next) => {
      step = next
    })
  } catch (err) {
    labelInputFailure(err, label, imageUrl, step)
    throw err
  }
}

// Scale before extending so even a panorama stays within the pixel budget.
// Round the canvas outwards: 941 × 0.4 needs 377 pixels, not 376.
function planReferencePadding(
  shown: { width: number; height: number }, min: number, max: number, minSide: number, maxSide: number,
) {
  const long = Math.max(shown.width, shown.height)
  const scale = Math.min(maxSide, Math.max(minSide, long)) / long
  const innerWidth = Math.max(1, Math.round(shown.width * scale))
  const innerHeight = Math.max(1, Math.round(shown.height * scale))
  const width = Math.max(innerWidth, minSide, Math.ceil(innerHeight * min))
  const height = Math.max(innerHeight, minSide, Math.ceil(innerWidth / max))
  const left = Math.floor((width - innerWidth) / 2)
  const top = Math.floor((height - innerHeight) / 2)
  return {
    width, height, innerWidth, innerHeight,
    edges: { left, right: width - innerWidth - left, top, bottom: height - innerHeight - top, extendWith: "copy" as const },
  }
}

/**
 * A refusal of the picture against a model's declared input limits
 * (`ImageConstraints.inputLimits`) depends on the picture alone, so a retry
 * fails the same way: marked final (`lib/deterministic-job-error.ts`), the job
 * fails and is refunded on its first attempt (decided 2026-12-19).
 */
function finalInputRefusal<E extends Error>(err: E): E & { deterministic: true } {
  return Object.assign(err, { deterministic: true as const })
}

async function prepareImageForProvider(
  imageUrl: string,
  provider: string,
  constraints: ImageConstraints | undefined,
  at: (step: InputStep) => void,
): Promise<string> {
  const acceptedFormats = constraints?.acceptedFormats
    ?? (JPEG_PNG_ONLY_PROVIDERS.has(provider) ? JPEG_PNG_ONLY : JPEG_PNG_WEBP)

  const context = constraints?.context ?? "Video generation"
  const maxBytes = constraints?.maxBytes ?? IMAGE_MAX_BYTES

  // Download and inspect the image. safeFetch (DNS+IP gate at connect time)
  // because imageUrl is user-supplied and the bytes are decoded/processed
  // server-side — raw fetch here is an SSRF read-oracle (safeUrlSchema is
  // only a syntactic gate and cannot see what a hostname resolves to).
  //
  // Through `fetchOwnMedia`, so a 404/5xx from OUR OWN media host — a
  // contradiction, since we wrote the object — costs a short bounded pause
  // instead of the whole job. Two production i2v runs died here on a
  // `cdn.nodaro.ai` 404 with credits already reserved (app-reports lane G,
  // 2026-09-04). Third-party and provider URLs are untouched: their 404 is an
  // answer, not a blip.
  const res = await fetchOwnMedia(imageUrl, { timeoutMs: 30_000 })
  if (!res.ok) {
    throw createSanitizedError(
      `Failed to download image: HTTP ${res.status}`,
      context
    )
  }
  // The body read is part of the download: undici's "terminated" and the
  // 30 s timeout's abort usually land here, after the headers.
  const buffer = Buffer.from(await res.arrayBuffer())
  at("decode")
  // sharp THROWS on a buffer it cannot parse ("Input buffer contains
  // unsupported image format") rather than returning empty metadata, so
  // without this catch the raw library string escaped to the user and the
  // guard below was unreachable for the commonest corrupt-file case.
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>
  try {
    meta = await sharp(buffer).metadata()
  } catch {
    throw unreadableImageError(context)
  }
  const format = meta.format // "jpeg" | "png" | "webp" | "gif" | "tiff" | ...
  const width = meta.width ?? 0
  const height = meta.height ?? 0

  if (!format || !width || !height) {
    throw unreadableImageError(context)
  }

  at("check")
  // The picture as the provider will see it: `.rotate()` below applies its
  // EXIF orientation, so a quarter-turned photo's sides are swapped.
  const shown = displayedSize(width, height, meta.orientation)

  // The model's declared limits on sides and pixels: refused, never resized.
  const limits = constraints?.inputLimits
  const sizeProblem = limits ? imageInputSizeProblem(shown.width, shown.height, limits, providerLabel(provider)) : undefined
  if (sizeProblem) {
    throw finalInputRefusal(createSanitizedError(
      `${provider} refuses an input of ${shown.width}×${shown.height} (limits ${JSON.stringify(limits)})`,
      context,
      false,
      false,
      { userSafeMessage: sizeProblem },
    ))
  }

  const maxDim = constraints?.maxDimension
  // Aspect ratio bounds: the caller's, else the model's declared ones.
  const minAspectRatio = constraints?.minAspectRatio ?? limits?.minAspectRatio
  const maxAspectRatio = constraints?.maxAspectRatio ?? limits?.maxAspectRatio
  const min = minAspectRatio ?? 0
  const max = maxAspectRatio ?? Infinity
  const ratio = shown.width / shown.height
  const outside = ratio < min || ratio > max
  const padding = outside && constraints?.padReference && !constraints.preserveGeometry
    ? planReferencePadding(shown, min, max, constraints.minDimension ?? 1, maxDim ?? Infinity)
    : undefined
  if (outside && !padding) {
    const refusal = createSanitizedError(
      `${provider} requires aspect ratio between ${min.toFixed(1)}:1 and ${max.toFixed(1)}:1 (got ${shown.width}:${shown.height})`,
      context,
      false,
      false,
      { userSafeMessage: pictureShapeSentence(shown.width, shown.height, min, max) },
    )
    throw limits ? finalInputRefusal(refusal) : refusal
  }

  // A picture under the model's minimum side is ENLARGED to it, its shape kept
  // (lib/image-min-size.ts) — refused only when no copy of its shape fits
  // under the maximum side too, or when the caller has something aligned to
  // its pixel grid (`preserveGeometry`: an inpainting mask) that a resize
  // would de-align.
  const sizePlan = planImageSize(padding?.width ?? shown.width, padding?.height ?? shown.height, {
    minSide: constraints?.minDimension,
    maxSide: maxDim,
    minRatio: minAspectRatio,
    maxRatio: maxAspectRatio,
  }, providerLabel(provider))
  if (sizePlan.kind === "refuse") {
    throw createSanitizedError(
      `${provider} requires images at least ${constraints?.minDimension}×${constraints?.minDimension}px (got ${shown.width}×${shown.height}; ${sizePlan.reason})`,
      context,
      false,
      false,
      { userSafeMessage: sizePlan.message },
    )
  }
  if (sizePlan.kind === "enlarge" && constraints?.preserveGeometry === true) {
    throw createSanitizedError(
      `${provider} requires images at least ${constraints.minDimension}×${constraints.minDimension}px (got ${shown.width}×${shown.height}; its pixel grid is held)`,
      context,
      false,
      false,
      {
        userSafeMessage:
          `${providerLabel(provider)} needs a picture at least ${constraints.minDimension} pixels on each side; this one is ` +
          `${shown.width}×${shown.height}, and it cannot be enlarged here because its mask is drawn to its exact size. ` +
          `Use a larger picture and mask.`,
      },
    )
  }
  const enlargeTo = sizePlan.kind === "enlarge" ? sizePlan : undefined
  // PROBE PENDING (app-reports §11.3, P5 — the two seedance-2-5 i2v rows).
  // Those two runs DID pass through here and still came back "File type not
  // supported", so either the rejected input was not this image, or the format
  // `sharp` reports is accepted by name while the FILE still is not — an
  // animated webp (`meta.pages > 1`), a CMYK jpeg (`meta.space === "cmyk"`) or
  // a 16-bit png (`meta.depth === "ushort"`). Deciding between those needs the
  // production URLs behind those two job ids; the probe could not be run in
  // this session (see the PR body). If it comes back showing an
  // accepted-format-but-still-rejected file, the fix is to OR that property
  // into the condition below and pin it with a fixture in
  // __tests__/image-format-normalize.test.ts — not to widen the format set.
  const needsConversion =
    !acceptedFormats.has(format) || (constraints?.forceJpeg === true && format !== "jpeg")
  const needsCompress = buffer.length > maxBytes
  const needsEnlarge = enlargeTo !== undefined
  const needsResize = !needsEnlarge && maxDim !== undefined && (width > maxDim || height > maxDim)
  // A file that needs nothing still goes as a copy of our own when its link is refused (`reencode`).
  const needsRelink = constraints?.reencode === true && !needsConversion

  // Embedded metadata (Content Credentials, EXIF, XMP, text chunks) never
  // reaches a provider: a model can refuse an input image because of it, and
  // it was never ours to forward. Every re-encode below writes none of it, so
  // this only adds a pass for a file that needed nothing else (lib/image-metadata.ts).
  const needsStrip = !needsConversion && imageHasMetadata(buffer, format)

  if (!padding && !needsConversion && !needsCompress && !needsResize && !needsStrip && !needsEnlarge && !needsRelink) {
    return imageUrl
  }

  const webpAsPng = format === "webp" && WEBP_AS_PNG_PROVIDERS.has(provider)

  console.log(
    `[KIE.ai] Image preprocessing for ${provider}: format=${format}, size=${(buffer.length / 1024 / 1024).toFixed(1)}MB, ${width}×${height}` +
    `${needsConversion ? ` → converting to ${webpAsPng ? "PNG" : "JPEG"}${acceptedFormats.has(format) ? " (forced)" : ` (${format} not accepted)`}` : ""}` +
    `${needsResize ? ` → downscaling to ≤${maxDim}px` : ""}` +
    `${enlargeTo ? ` → enlarging to ${enlargeTo.width}×${enlargeTo.height} (minimum side ${constraints?.minDimension}px)` : ""}` +
    `${needsCompress ? ` → compressing (>${maxBytes / 1024 / 1024}MB)` : ""}` +
    `${needsStrip ? " → stripping metadata" : ""}` +
    `${needsRelink ? " → re-encoding (its link names a format the receiver refuses)" : ""}`
  )

  // Base pipeline. `.rotate()` FIRST: re-encoding drops EXIF, so an
  // orientation-tagged photo (every HEIC/AVIF off a phone, and plenty of
  // TIFFs) would otherwise be handed to the provider sideways — the pixels
  // survive, the orientation tag does not. Same one-word fix the repo already
  // made in lib/anthropic-image.ts:34. Then either enlarge a picture under the
  // model's minimum side to the planned size (lanczos3, shape kept — the plan
  // has already checked it fits the maximum), or cap the longest side,
  // preserving aspect ratio. Never both: an enlarged picture fits the cap.
  //
  // sharp reads every HEIF header but cannot decode a 10-bit AVIF or any HEIC
  // (utils/heif-decode.ts), so the encodes below run on a source it CAN decode:
  // the file itself when sharp manages, else ffmpeg's decode of it. An encode
  // that still fails is the unreadable-file error, never the raw libheif text
  // ("bad seek to …" was a production Kling 4 job's whole error, 2026-10-25).
  at("decode")
  let source: Buffer = buffer
  if (format === "heif") {
    try {
      source = await withHeifDecodeFallback(buffer, async (input) => {
        await sharp(input).raw().toBuffer()
        return input
      })
    } catch {
      throw unreadableImageError(context)
    }
  }
  at("encode")
  const encode = async (image: sharp.Sharp): Promise<Buffer> => {
    try {
      return await image.toBuffer()
    } catch {
      throw unreadableImageError(context)
    }
  }
  const pipeline = () => {
    const s = sharp(source).rotate()
    if (padding) return s.resize(padding.innerWidth, padding.innerHeight, { fit: "fill" }).extend(padding.edges)
    if (enlargeTo) return s.resize(enlargeTo.width, enlargeTo.height, { fit: "fill", kernel: "lanczos3" })
    return maxDim !== undefined
      ? s.resize(maxDim, maxDim, { fit: "inside", withoutEnlargement: true })
      : s
  }

  // Metadata, or a picture under the minimum side, was the only reason to
  // touch the file: re-encode it in its own format (PNG stays lossless and
  // keeps its alpha), so the pass costs the input nothing a provider would
  // see. Over the size cap it takes the ladder.
  if (!padding && (needsStrip || needsEnlarge || needsRelink) && !needsConversion && !needsResize && !needsCompress && (format === "png" || format === "jpeg" || format === "webp")) {
    const stripped = await encode(
      format === "png"
        ? pipeline().png()
        : format === "webp"
          ? pipeline().webp(constraints?.preferLossless === true ? { lossless: true } : { quality: 95 })
          : pipeline().jpeg({ quality: 95, mozjpeg: true }),
    )
    if (stripped.length <= maxBytes) {
      at("upload")
      const ext = format === "jpeg" ? "jpg" : format
      const strippedUrl = await uploadJobScratchBuffer(stripped, needsEnlarge ? "provider-enlarged" : needsStrip ? "provider-stripped" : "provider-converted", ext, `image/${format}`)
      console.log(`[KIE.ai] Image ${needsEnlarge ? "enlarged" : needsStrip ? "metadata stripped" : "re-encoded"} (${format}): ${(stripped.length / 1024 / 1024).toFixed(1)}MB → ${strippedUrl.substring(0, 80)}...`)
      return strippedUrl
    }
  }

  // Lossless first, where the lane asked for it and the SKU will take it, or
  // where the provider takes a WebP as a PNG (`WEBP_AS_PNG_PROVIDERS`).
  // JPEG is lossy, drops alpha and re-compresses exactly the detail an
  // image-EDIT or UPSCALE lane was hired to preserve — normalising the format
  // must not quietly cost the user the fidelity they are paying for. WebP is
  // preferred over PNG: alpha-capable and usually much smaller, so it clears
  // the size cap more often. `forceJpeg` always wins — it exists precisely to
  // drop alpha for the Hailuo/MiniMax backend. If the lossless result does not
  // fit under the cap we fall through to the JPEG ladder unchanged, so this
  // can only ever improve on the old behaviour, never fail where it succeeded.
  const losslessFormat: "webp" | "png" | null =
    (padding || constraints?.preferLossless === true || webpAsPng) && constraints?.forceJpeg !== true
      ? acceptedFormats.has("webp")
        ? "webp"
        : acceptedFormats.has("png")
          ? "png"
          : null
      : null

  if (losslessFormat) {
    const lossless = losslessFormat === "webp"
      ? await encode(pipeline().webp({ lossless: true }))
      : await encode(pipeline().png({ compressionLevel: 9 }))
    if (lossless.length <= maxBytes) {
      at("upload")
      const losslessUrl = await uploadJobScratchBuffer(lossless, "provider-converted", losslessFormat, `image/${losslessFormat}`)
      console.log(
        `[KIE.ai] Image converted losslessly to ${losslessFormat}: ${(lossless.length / 1024 / 1024).toFixed(1)}MB → ${losslessUrl.substring(0, 80)}...`
      )
      return losslessUrl
    }
    console.log(
      `[KIE.ai] Lossless ${losslessFormat} is ${(lossless.length / 1024 / 1024).toFixed(1)}MB (> ${maxBytes / 1024 / 1024}MB) — falling back to JPEG`
    )
  }

  // Convert to JPEG — good balance of compatibility and compression
  let quality = 90
  let converted = await encode(pipeline().jpeg({ quality, mozjpeg: true }))

  // If still over 10 MB, progressively lower quality
  while (converted.length > maxBytes && quality > 50) {
    quality -= 10
    converted = await encode(pipeline().jpeg({ quality, mozjpeg: true }))
  }

  // If still over limit after quality reduction, resize down further.
  // GEOMETRY HAZARD: this is the only step that changes the pixel grid without
  // the caller asking for it, so anything the caller has already aligned TO
  // that grid (an inpainting mask — `editImage` forwards `mask_url` verbatim
  // and does NOT re-run ensureMaskDimensions) would silently de-align and the
  // provider would edit the wrong region. `preserveGeometry` opts out: we ship
  // the ladder's best effort and let the provider reject an oversized file
  // honestly, rather than return a confidently wrong edit.
  if (converted.length > maxBytes && !padding && constraints?.preserveGeometry !== true) {
    // The width `.rotate().resize(newWidth)` scales: the UPRIGHT picture's,
    // after the enlarge or after the cap on its longer side.
    const cappedScale = maxDim !== undefined ? Math.min(1, maxDim / Math.max(shown.width, shown.height)) : 1
    const effectiveWidth = enlargeTo ? enlargeTo.width : Math.round(shown.width * cappedScale)
    let newWidth = Math.round(effectiveWidth * Math.sqrt(maxBytes / converted.length))
    // Never back under the model's minimum side (the cap is met at a lower
    // JPEG quality long before a picture that small would need it).
    const minSide = constraints?.minDimension
    if (minSide) {
      const shortAt = (w: number) => Math.min(w, (w * shown.height) / shown.width)
      if (shortAt(newWidth) < minSide) newWidth = Math.ceil((minSide * shown.width) / Math.min(shown.width, shown.height) - 1e-9)
    }
    converted = await encode(sharp(source)
      .rotate()
      .resize(newWidth)
      .jpeg({ quality: 80, mozjpeg: true }))
  }

  // A converted INPUT is disposable once the provider has fetched it: the
  // running job's scratch folder (`lib/job-scratch.ts`), emptied when the job
  // ends, never beside user media.
  at("upload")
  const newUrl = await uploadJobScratchBuffer(converted, "provider-converted", "jpg", "image/jpeg")
  console.log(
    `[KIE.ai] Image converted: ${(converted.length / 1024 / 1024).toFixed(1)}MB → ${newUrl.substring(0, 80)}...`
  )
  return newUrl
}

// The runners' snap IS the pricing funnel's snap (`pricedOutputDurationSec`
// applies the same function to the catalog's `durations`), so the length a
// request is charged at and the length it renders cannot disagree.
function snapToAllowedDuration(requested: number, allowed: number[]): number {
  return snapToNearestDuration(requested, allowed)
}

/**
 * VEO 3.1 reference-to-video accepts exactly ONE duration.
 *
 * The tier advertises 4 / 6 / 8s (`allowedDurations`) and that is true for
 * TEXT_2_VIDEO and FIRST_AND_LAST_FRAMES_2_VIDEO — but the moment the call
 * carries reference ingredients, KIE refuses anything else outright: "Invalid
 * duration. Veo 3.1 reference-to-video currently only supports 8-second
 * generation." (prod job 2026-09-06: veo3_lite, 4s, one character reference —
 * the run died at createTask after the reservation).
 *
 * COERCE, DON'T REJECT. VEO bills a FLAT price per generation across 4/6/8s —
 * the catalog and `STATIC_CREDIT_COSTS` composite VEO on RESOLUTION only
 * (`:1080p`, `:4k`), never on duration — so the length the user gets costs
 * them exactly what the requested one would have, while refusing costs them
 * the run. Same doctrine as `normalizeModelInput`: coerce an unsupported lever
 * to the one the model actually has.
 *
 * THE LENGTH IS THE CATALOG'S (`referenceRunDurationSec`, read through
 * `videoReferenceRunDurationSec`), never a number in this file: every client
 * reads the same field to show the length such a run delivers.
 * `providers/__tests__/reference-run-length-source.test.ts` fails a provider
 * file that pins one of its own, and a model that declares the field with no
 * runner reading it.
 *
 * The duration a VEO call may actually send: the catalog's length in reference
 * mode (the caller's request snapped to the tier's allowed set on a model that
 * declares none), else that snap. Shared by the i2v and t2v entry points so
 * neither can drift from the other.
 */
function veoDurationFor(
  provider: string,
  generationType: string | undefined,
  requested: number | undefined,
  allowed: number[] | undefined,
): number | undefined {
  const referenceRunSec = generationType === "REFERENCE_2_VIDEO" ? videoReferenceRunDurationSec(provider) : undefined
  if (referenceRunSec !== undefined) {
    if (requested !== undefined && requested !== referenceRunSec) {
      console.log(
        `[KIE.ai] VEO reference-to-video supports ${referenceRunSec}s only — running the requested ${requested}s at ${referenceRunSec}s (same price)`
      )
    }
    return referenceRunSec
  }
  return requested ? snapToAllowedDuration(requested, allowed ?? []) : undefined
}

// Longest-side cap for Seedance 2 reference images — the same 2048px ceiling the
// i2v start/end frames use (no Seedance 2 input needs a larger image).
const SEEDANCE_2_REF_MAX_DIMENSION = 2048

/**
 * The image cap of a runner that seats references by the Seedance 2 rule
 * (`resolveSeedance2Inputs`) at the model's own limits over the 2.0 defaults —
 * the very `limits` Wan 3.0 / HappyWan (`buildWan3Request`), Vidu Q4, MAGI-2
 * (`magi2Limits`) and the Seedance 2 family (`applySeedance2Params`) pass it.
 */
function seedanceRuleImageCap(provider: string): number {
  return { ...SEEDANCE_2_REF_LIMITS, ...(VIDEO_REF_LIMITS_BY_PROVIDER[provider] ?? {}) }.images
}

/**
 * Normalize a Seedance 2 run's user `referenceImageUrls` through the SAME
 * `ensureImageForProvider` pipeline the i2v start/end frames go through (2048px
 * longest-side cap + JPEG re-encode for the Hailuo/MiniMax family) BEFORE handing
 * them to `applySeedance2Params`.
 *
 * Seedance 2 builds `reference_image_urls` via the shared resolver inside the
 * (synchronous) `applySeedance2Params`, so the async size-normalization can't
 * live there — it must run at the i2v/t2v call site and feed the processed URLs
 * in. The start/end frames the resolver later MOVES into the reference pool are
 * ALREADY processed (they arrive as `effectiveImageUrl`/`effectiveEndFrameUrl`),
 * so this only touches the raw user references — no double-processing.
 *
 * Returns the original `options` unchanged when there are no references to
 * process, so the common no-reference path stays allocation-free.
 *
 * `keep` is how many references the caller's runner can keep — the image cap
 * its own resolver runs at — and the ones past it are never downloaded
 * (decided 2026-12-09: a dead link past the cap failed a run that would never
 * have sent it). Every runner that passes a number keeps the first references
 * up to that cap (`placeFramesAfterReferences`, frames taking seats from the
 * end), so the cut drops none it keeps. A blank entry fails its download
 * either way, so a run that succeeds today keeps exactly the same images.
 * `"all"` is for a runner whose rule is not "the first N": Gemini Omni's
 * caller-assembled list is refused over its quota, never cut.
 */
async function normalizeReferenceImages(
  provider: string,
  options: ProviderOptions | undefined,
  keep: number | "all",
): Promise<ProviderOptions | undefined> {
  const listed = options?.referenceImageUrls
  if (!listed || listed.length === 0) return options
  const refs = keep === "all" ? listed : listed.slice(0, keep)
  if (refs.length < listed.length) {
    console.log(`[KIE.ai] ${provider}: ${listed.length - refs.length} reference image(s) past the ${keep}-image cap not fetched`)
  }
  const constraints: ImageConstraints = {
    context: "Video generation",
    maxDimension: provider === "pixverse-v7" ? 4096 : SEEDANCE_2_REF_MAX_DIMENSION,
  }
  // Seedance 2's models are `bytedance/*`, so forceJpeg is never set here today;
  // mirror the i2v frame rule anyway so a future Hailuo-backed Seedance variant
  // stays correct without a separate edit.
  const modelConfig = KIE_VIDEO_MODELS[provider] ?? KIE_TEXT_TO_VIDEO_MODELS[provider]
  if (modelConfig?.model.startsWith("hailuo/")) constraints.forceJpeg = true
  const processed = await Promise.all(
    refs.map((u, i) => ensureImageForProvider(u, provider, { ...constraints, inputLabel: `reference image #${i + 1}` })),
  )
  return { ...options, referenceImageUrls: processed }
}

/**
 * Swap a prepared Seedance 2 body's `reference_video_urls` for re-encoded
 * copies (`reference-video-reencode.ts`: a clip Seedance produced, sent as
 * it came, is returned near-unedited). Runs AFTER `applySeedance2Params`, so
 * exactly the clips that go on the wire are encoded (none the resolver
 * dropped past a cap), and BEFORE the task is created, so the edit-mode
 * resubmit sends the same copies without a second encode. A body with no
 * reference video is left as it is. Returns each copy's source, so a routed
 * send that must fit a copy to the route's smaller limit encodes it from the
 * source rather than from the copy ({@link takeRoute}).
 */
async function reencodeSeedanceReferenceVideos(input: Record<string, unknown>, provider: string): Promise<ReadonlyMap<string, string>> {
  const urls = input.reference_video_urls
  if (!Array.isArray(urls) || urls.length === 0) return new Map()
  const copies = await reencodeReferenceVideos(urls as string[], provider)
  input.reference_video_urls = copies
  return new Map(copies.map((copy, i) => [copy, String(urls[i])]))
}

/**
 * Reference audio in a format the model does not take, converted to MP3 first
 * (Seedance 2.5 Flash: WAV or MP3 only, decided 2026-11-16 —
 * `reference-audio-convert.ts`). Every other model's audio goes as it came.
 */
async function convertSeedanceReferenceAudio(input: Record<string, unknown>, provider: string): Promise<void> {
  const urls = input.reference_audio_urls
  if (!Array.isArray(urls) || urls.length === 0) return
  input.reference_audio_urls = await prepareReferenceAudioUrls(provider, urls as string[])
}

/**
 * Kling 3.0 element images go through the same preparation as its frames
 * (JPEG/PNG, 2048px cap, no embedded metadata). Element videos are untouched.
 */
async function prepareKlingElementImages(
  elements: ProviderOptions["klingElements"],
): Promise<ProviderOptions["klingElements"]> {
  if (!elements?.length) return elements
  return Promise.all(
    elements.map(async (el) =>
      el.element_input_urls?.length
        ? {
            ...el,
            element_input_urls: await Promise.all(
              el.element_input_urls.map((u, i) =>
                ensureImageForProvider(u, "kling-3.0", {
                  context: "Video generation",
                  maxDimension: 2048,
                  inputLabel: `element "${el.name}" image #${i + 1}`,
                }),
              ),
            ),
          }
        : el,
    ),
  )
}

/** Shared helper for Kling 3.0 calls from both imageToVideo and textToVideo. */
async function runKling3(
  modelConfig: { allowedDurations?: number[] },
  prompt: string,
  duration: number | undefined,
  aspectRatio: string,
  options: ProviderOptions | undefined,
  imageUrls?: string[],
  reconcileOpts?: ReconcileOpts,
): Promise<ProviderResult> {
  const snappedDuration = duration
    ? snapToAllowedDuration(duration, modelConfig.allowedDurations ?? [])
    : 5
  // Kling 3.0 is cost-affecting (AUDIO_ADDON_PROVIDERS) — keep it on the canonical
  // `sound` lever ONLY, the same flag the `:audio` surcharge reads, so the model
  // and the credit charge can never diverge. Default on. (Mirrors the affectsCost
  // gate in applyVideoAudioToggle for the generic path.)
  const sound = options?.sound ?? true
  // The run's mode, else the resolution it asks for (720p → std, 4K) — the
  // same function its credit identifier is priced through.
  const mode = kling3RenderMode(options?.mode, options?.resolution)
  const result = await kling3Generate({
    prompt,
    imageUrls,
    sound,
    duration: String(snappedDuration),
    mode,
    aspectRatio,
    multiShots: options?.multiShots,
    multiPrompt: options?.multiPrompt,
    klingElements: await prepareKlingElementImages(options?.klingElements),
    motionPrompt: options?.motionPrompt,
    onProgress: options?.onProgress,
  }, { ...reconcileOpts, modelKey: "kling-3.0", dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions({ audio: sound, resolution: mode, duration: Number(snappedDuration) }) } })

  // What KIE lists for the task as it was sent (the shots' sum and sound on
  // for a multi-shot run): the figure recorded when the task's own record
  // states no bill, and the audit's expectation.
  const listedUsd = kling3CostUsd(mode, result.sound, result.durationSec)
  logCreditAudit({
    modelKey: "kling-3.0",
    expectedKieCredits: listedUsd / KIE_CREDIT_USD,
    modelConfig: { duration: result.durationSec, sound: result.sound, mode },
    notes: `kling-3.0 ${result.durationSec}s ${result.sound ? "audio" : "no-audio"} ${mode}`,
  })

  return { url: result.videoUrl, ...kieRecordedCost(result.rawRecordInfo, listedUsd, "formula") }
}

/** Aspect ratios KIE accepts for a Gemini Omni SKU. Sourced from MODEL_CATALOG
 *  so this can't drift from the dropdown the user actually sees. */
function geminiOmniAspectRatios(modelKey: string): readonly string[] {
  return getModel(modelKey)?.aspectRatios ?? ["16:9", "9:16"]
}

/**
 * Resolve the aspect_ratio Gemini Omni will accept — ALWAYS a value, never
 * omitted.
 *
 * Unlike every other KIE video model (which defaults aspect_ratio server-side
 * when it's absent), gemini-omni-video hard-rejects a missing one with
 * `422 "Aspect ratio only supports [16:9, 9:16]"`. The video config panels
 * render `data.aspectRatio || "16:9"` — a DISPLAY-only default that is never
 * written to node data — so a node whose dropdown the user never touched
 * arrived here with `undefined` and every single run failed (prod job
 * e6dd780e, 2026-07-28). This is the one choke point both the single-node
 * route and the orchestrator pass through, so fixing it here also covers
 * API / SDK / MCP / imported-workflow callers.
 *
 * Off-list ratios (the route's Zod enum allows 1:1 / 4:3 / 21:9 / …) snap to
 * the nearest supported one instead of 422-ing; non-ratio tokens ("Auto",
 * "adaptive") and a missing value fall back to landscape — the same value the
 * config panel displays, so what the user sees is what gets rendered.
 */
function resolveGeminiOmniAspect(modelKey: string, requested: string | undefined): string {
  return snapAspectRatioToken(requested, geminiOmniAspectRatios(modelKey)) ?? "16:9"
}

/** What KIE bills per second of Gemini Omni Video and Flash 1.1, in KIE credits
 *  (its price list, read 2026-12-24): the length made, or the length of the
 *  video edited. The credit rows (`gemini-omni-video:…`, `gemini-omni-flash:…`,
 *  ee/billing/credits.ts) follow it. */
const GEMINI_OMNI_KIE_CREDITS_PER_SEC: Readonly<Record<string, number>> = { "720p": 9, "1080p": 10, "4k": 22 }

/** The listed cost of a run, recorded when the task's own record states no bill. `editedSec`: the seconds of a video edit. */
function geminiOmniTierCostUsd(resolution: string, durationSec: number, editedSec: number | undefined): number {
  return kieCreditsUsd(GEMINI_OMNI_KIE_CREDITS_PER_SEC[resolution]! * (editedSec ?? durationSec))
}

/** What KIE bills per second of a Speech to Video clip, in KIE credits (its
 *  price list, read 2026-12-24). The credit rows (`speech-to-video:<res>:<N>s`) follow it. */
const SPEECH_TO_VIDEO_KIE_CREDITS_PER_SEC: Readonly<Record<SpeechToVideoResolution, number>> = { "480p": 12, "580p": 18, "720p": 24 }

/** Shared helper for Gemini Omni Video and Flash 1.1 calls from both imageToVideo and textToVideo.
 *  Standard market endpoint; multimodal input + native audio. Callers compute the
 *  per-method `prompt` / `imageUrls` / `aspectRatioValue`; everything else is identical.
 *  Defensively validates duration / resolution / trim-window / video-count here because
 *  this is the single choke point both the single-node route AND the orchestrator reach. */
async function runGeminiOmni(
  modelConfig: { model: string; cost: number; allowedDurations?: number[]; requiresDuration?: boolean },
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: string,
  prompt: string,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  imageUrls: string[],
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const videoUrls = options?.referenceVideoUrls ?? []
  // One source clip, and the pictures within the input places it leaves: refused
  // over that, never cut here. The routes and the workflow run ask the same rule
  // before anything is held. Any start frame is already inside `imageUrls`.
  const inputProblem = geminiOmniInputProblem({ provider: modelKey, imageCount: imageUrls.length, videoCount: videoUrls.length, hasStartFrame: false })
  if (inputProblem) throw createSanitizedError(inputProblem, "Video generation")
  const videoConnected = videoUrls.length > 0
  // Character references (the dedicated identity input → `character_ids`). A
  // caller-assembled list, validated here for the same reason the inputs above
  // are: this is the single choke point both routes and the worker reach. A
  // start frame is rejected by the caller (see the backstop in imageToVideo) —
  // by the time we are here the frame, if any, is already inside `imageUrls`.
  const characterRefs = options?.characterReferences ?? []
  if (characterRefs.length > 0) {
    const problem = videoCharacterRefProblem({
      provider: modelKey,
      characterReferences: characterRefs,
      imageCount: imageUrls.length,
      videoCount: videoUrls.length,
      hasStartFrame: false,
    })
    if (problem) throw createSanitizedError(`Gemini Omni: ${problem.message}`, "Video generation")
  }
  // The resolution the credit id was built from: one the model lists, else (a
  // non-UI caller sending "2k"/"480p"/"4K", or none) 720p rather than a failure at the API.
  const resolution = geminiOmniRenderResolution(modelKey, options?.resolution)
  let videoList: Array<Record<string, unknown>> | undefined
  let editedSec: number | undefined
  if (videoConnected) {
    // KIE bills an edit for the length of the video it is given, so the clip is
    // cut to the stretch to edit and that whole clip is edited: the seconds sent
    // are the ones the run is priced on (`geminiOmniEditSec`). Where KIE cannot
    // fetch our cut, the clip's own link goes out with that stretch named.
    const source = await prepareGeminiOmniSource(modelKey, videoUrls[0]!, { start: options?.videoTrimStart, end: options?.videoTrimEnd }, logLabel, options?.referenceVideoDurationsSec?.[0])
    editedSec = geminiOmniEditSec(modelKey, source.billedSec)
    videoList = [{ url: source.url, start: source.startSec, ends: source.startSec + editedSec }]
  }
  // The length the run is priced at, read once: it feeds both the KIE payload and the per-tier cost below.
  const snappedDuration = pricedOutputDurationSec(modelKey, duration)
  // The listed cost of this run (resolution × length), for a task whose record states no bill.
  const tierCostUsd = geminiOmniTierCostUsd(resolution, snappedDuration, editedSec)
  // Mint (or fetch cached) character ids BEFORE the task body is built. A
  // failure here fails the job honestly — never a silent fallback to
  // `image_urls`, which is exactly the loose-reference behavior (a different
  // face) this input exists to replace.
  const characterMeta = { modelKey }
  let characters = characterRefs.length > 0 ? await resolveOmniCharacterIds(characterRefs, characterMeta) : null
  // Voice personas ride the task's `audio_ids` too (not only the character
  // create's): that is what makes the persona drive the speech. They are a
  // separate input — never counted against the 7-unit quota above. The shared
  // rule already capped DISTINCT voices before any paid create; this re-checks
  // the resolved ids, the thing that actually ships.
  const assertAudioIds = (audioIds: readonly string[] | undefined): string[] => {
    const unique = [...new Set(audioIds ?? [])]
    const cap = videoCharacterVoiceCap(modelKey)
    if (unique.length > cap) {
      throw createSanitizedError(
        `Gemini Omni: a video takes at most ${cap} distinct character voices; got ${unique.length}`,
        "Video generation",
      )
    }
    return unique
  }
  if (characters) assertAudioIds(characters.audioIds)
  const buildGeminiInput = (characterIds: readonly string[] | undefined, audioIds: readonly string[] = []): Record<string, unknown> => ({
    prompt,
    resolution,
    // Mandatory — see resolveGeminiOmniAspect. Never make this conditional again.
    aspect_ratio: resolveGeminiOmniAspect(modelKey, aspectRatioValue),
    // V2V auto-determines duration from the clip; for t2v/i2v send the snapped tier so the
    // value sent to KIE matches the tier the credit identifier billed. A model whose schema
    // lists `duration` as REQUIRED (gemini-omni-flash) gets it in EVERY body — KIE ignores
    // it alongside a video_list, but rejects the task outright when it is missing.
    ...(videoList
      ? { video_list: videoList, ...(modelConfig.requiresDuration ? { duration: String(snappedDuration) } : {}) }
      : { duration: String(snappedDuration) }),
    ...(imageUrls.length ? { image_urls: imageUrls } : {}),
    // De-duplicated: two identical references resolve to one id, and KIE's
    // tolerance for the same id twice is undocumented.
    ...(characterIds?.length ? { character_ids: [...new Set(characterIds)] } : {}),
    ...(audioIds.length ? { audio_ids: [...new Set(audioIds)] } : {}),
    // Omit the -1 "random" sentinel (and any negative); only forward real seeds.
    ...(options?.seed != null && options.seed >= 0 ? { seed: options.seed } : {}),
  })
  const submitGemini = (geminiInput: Record<string, unknown>) => {
    console.log(`[KIE.ai] ${logLabel} input:`, JSON.stringify(geminiInput, null, 2))
    return runKieTask(
      modelConfig.model, geminiInput, KIE_VIDEO_SEND, kieVideoPollAttempts(modelKey, geminiInput), options?.onProgress,
      { ...reconcileOpts, modelKey, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(geminiInput) } },
    )
  }
  let run
  try {
    run = await submitGemini(buildGeminiInput(characters?.ids, characters?.audioIds))
  } catch (err) {
    // KIE documents no validity period for a character id. When it rejects a
    // CACHED id as invalid/expired, recreate ONCE and resubmit — a fresh id
    // that is rejected is not retried (that would be a loop on a real error).
    if (characters && characters.fromCache.some(Boolean) && (isInvalidOmniCharacterError(err) || isInvalidOmniAudioError(err))) {
      console.warn(`[KIE.ai] ${logLabel}: cached character/voice id rejected; recreating once`)
      // Drop and recreate ONLY the cache-served ids: a reference minted fresh in
      // this very run is not stale, and the plain resolve below finds it in the
      // cache it was just written to (one create per dead id, none for new ones).
      await forgetOmniCharacters(characterRefs.filter((_, i) => characters!.fromCache[i]))
      characters = await resolveOmniCharacterIds(characterRefs, characterMeta)
      assertAudioIds(characters.audioIds)
      run = await submitGemini(buildGeminiInput(characters.ids, characters.audioIds))
    } else {
      throw err
    }
  }
  const { resultJson, taskId: gTaskId, providerMs, rawRecordInfo } = run
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(gTaskId && { kieTaskId: gTaskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Gemini Omni Flash 1.2 — the request comes from `buildGeminiOmni12Request`
 * (gemini-omni-12.ts). The frames arrive already normalized by imageToVideo;
 * the references are normalized here. A source clip is cut to what KIE takes
 * before the body is built, and the run's provider cost is the per-second rate
 * over the seconds KIE bills: the clip's on an edit, the requested ones otherwise.
 */
async function runGeminiOmni12(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: string,
  prompt: string,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  startFrameUrl: string | undefined,
  endFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  // The routes refuse these first; this is the backstop for worker/DAG payloads.
  const characterProblem = videoCharacterRefProblem({
    provider: modelKey,
    characterReferences: options?.characterReferences,
    imageCount: options?.referenceImageUrls?.length ?? 0,
    videoCount: options?.referenceVideoUrls?.length ?? 0,
    hasStartFrame: !!startFrameUrl,
    hasEndFrame: !!endFrameUrl,
  })
  if (characterProblem) throw createSanitizedError(`${logLabel}: ${characterProblem.message}`, "Video generation")
  const videoUrls = options?.referenceVideoUrls ?? []
  const inputProblem = geminiOmniInputProblem({ provider: modelKey, imageCount: options?.referenceImageUrls?.length ?? 0, videoCount: videoUrls.length, hasStartFrame: !!startFrameUrl })
  if (inputProblem) throw createSanitizedError(inputProblem, "Video generation")
  const source = videoUrls[0]
    ? await prepareGeminiOmniSource(modelKey, videoUrls[0], { start: options?.videoTrimStart, end: options?.videoTrimEnd }, logLabel, options?.referenceVideoDurationsSec?.[0])
    : undefined
  const normalized = await normalizeReferenceImages(modelKey, options, GEMINI_OMNI_12_MAX_IMAGES)
  const durationSec = geminiOmni12DurationSec(duration, modelConfig.allowedDurations ?? [])
  const resolution = geminiOmni12Resolution(modelKey, options?.resolution)
  const isAuto = geminiOmni12AsksAuto(aspectRatioValue)
  const hasReferenceImages = (normalized?.referenceImageUrls ?? []).some((u) => !!u)
  const realFrames = geminiOmni12SendsRealFrames({ startFrameUrl, endFrameUrl, durationSec, hasReferenceImages, hasSourceVideo: !!source })
  const aspectRatio = !isAuto
    ? geminiOmni12FixedAspect(modelKey, aspectRatioValue)
    : realFrames && startFrameUrl ? await geminiOmni12FrameAspect(modelKey, startFrameUrl, logLabel) : "auto"
  // Character ids, minted (or read from the cache) the way 1.1 mints them,
  // after every refusal above and before the body is built. A failure fails the
  // job — never a fallback to `image_urls`. Voices were refused above (no
  // `audio_ids` on this model), so none is ever minted here.
  const characterRefs = options?.characterReferences ?? []
  const characterMeta = { modelKey }
  let characters = characterRefs.length > 0 ? await resolveOmniCharacterIds(characterRefs, characterMeta) : null
  const buildRequest = (characterIds: readonly string[] | undefined) => buildGeminiOmni12Request({
    // The schema refuses an empty prompt; a node with nothing typed reaches here as "".
    prompt: prompt?.trim() ? prompt : "smooth cinematic motion",
    durationSec,
    resolution,
    aspectRatio,
    seed: options?.seed,
    startFrameUrl,
    endFrameUrl,
    referenceImageUrls: normalized?.referenceImageUrls,
    sourceVideoUrl: source?.url,
    ...(characterIds?.length ? { characterIds } : {}),
  })
  const { mode, input, droppedRefImages } = buildRequest(characters?.ids)
  if (droppedRefImages > 0) console.log(`[KIE.ai] ${logLabel}: dropped ${droppedRefImages} trailing reference image(s) to fit the input limit`)
  const tierCostUsd = (GEMINI_OMNI_12_RATE_USD_PER_SEC[resolution] ?? 0) * (source?.billedSec ?? durationSec)

  // A plugin's alternate route may run this request instead (lib/alternate-route.ts),
  // in the route request's words (`geminiOmni12RoutedBody`: character ids or a seed
  // keep the run off the route); else the default request goes out as `route.body`.
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey,
    taskModel: modelConfig.model,
    body: input,
    reconcileOpts,
    routedBody: async () => geminiOmni12RoutedBody(input),
  })
  if ("result" in route) return route.result
  const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
  // The gate's view of the body (`defaultSendGateBody`): the one the recovery's resend of a saved default request hands it too.
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, modelConfig.model, sendBody))
  const submit = (body: Record<string, unknown>) => {
    console.log(`[KIE.ai] ${logLabel} (${mode}) input:`, JSON.stringify(body, null, 2))
    return runKieTask(
      modelConfig.model, body, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, body), options?.onProgress,
      { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(body) } },
    )
  }
  let run
  try {
    run = await submit(sendBody)
  } catch (err) {
    // As on 1.1: a CACHED id KIE rejects is forgotten, recreated ONCE and the
    // task resubmitted; a fresh id that is rejected is a real error.
    if (characters && characters.fromCache.some(Boolean) && isInvalidOmniCharacterError(err)) {
      console.warn(`[KIE.ai] ${logLabel}: cached character id rejected; recreating once`)
      // This model's own cache scope (`characterIdScope`): a recreate never touches another model's entry.
      await forgetOmniCharacters(characterRefs.filter((_, i) => characters!.fromCache[i]), modelKey)
      characters = await resolveOmniCharacterIds(characterRefs, characterMeta)
      const rebuilt = buildRequest(characters.ids).input
      // The resubmit carries the prompt the first send carried (the content check's answer, when it gave one).
      run = await submit(sendBody === input ? rebuilt : { ...rebuilt, prompt: sendBody.prompt })
    } else {
      throw err
    }
  }
  const { resultJson, taskId, providerMs, rawRecordInfo } = run
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (cost: $${tierCostUsd.toFixed(4)})`)
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Shared runner for the Wan 3.0 family (wan-3 / wan-3-prime) and HappyWan
 * (happywan / happywan-prime, which speaks the same request:
 * `speaksWan3Request`), reached from BOTH imageToVideo and textToVideo. The body comes from the pure `buildWan3Request`
 * (wan-3.ts: integer duration, uppercase resolution, the `audio` lever, frames
 * vs references), after the reference images are size-normalized and the
 * length snapped here.
 *
 * The default tier is 5s @ 720P — deliberately NOT KIE's own 1080P default,
 * which would silently render (and under-bill) the top tier. This fallback is
 * the mechanism that keeps render == billed: `modelConfig.extraParams` is
 * declarative only, because only the generic builder spreads it and this runner
 * is dispatched before it.
 *
 * The alternate route may run the prepared request instead (`takeRoute`, as on
 * every routed send), built from the same body in the route request's words
 * (`wan3RequestRoutedBody`); the default request below is unchanged, and its
 * gate is handed the view the recovery's resend hands it (`defaultSendGateBody`).
 *
 * HappyWan takes an automatic length (`duration: -1`, the model picks it, held
 * at the longest), sent as asked; its cost is the output at the longest until
 * the worker re-prices it on what was delivered (`withMeasuredRenderCost`).
 */
async function runWan3(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: string,
  prompt: string,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  firstFrameUrl: string | undefined,
  lastFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  // Case-insensitive normalize; an unknown or absent value pins the 720P default
  // tier, so the render can never exceed the tier the credit identifier billed
  // (billing collapses through the SAME shared default).
  const resolution = normalizeWan3Resolution(options?.resolution, modelKey)
  // A missing / 0 / -1 request takes the documented 5s default. Guarded rather
  // than `?? 5` so a falsy 0 can't snap to the bottom of the 2..30 ladder, and
  // the model-chosen `-1` sentinel is deliberately not exposed.
  // An automatic length goes as asked only on a model that offers one (HappyWan).
  const auto = duration === WAN_3_AUTO_DURATION && supportsAutoVideoDuration(modelKey)
  const requested = duration !== undefined && duration > 0 ? duration : WAN_3_DEFAULT_DURATION_SEC
  const snapped = auto ? WAN_3_AUTO_DURATION : snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && snapped !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
  }

  // Backstop: an edit takes the one clip it edits. Every route and the
  // workflow run refuse several before credits are reserved (decided 2026-12-09).
  const editProblem = editSourceProblem(modelKey, options?.referenceTaskType, options?.referenceVideoUrls?.length ?? 0)
  if (editProblem) throw createSanitizedError(`${logLabel}: ${editProblem}`, "Video generation")

  // Reference images are size-normalized first (the builder is synchronous);
  // the frame URLs the caller passes are already normalized by imageToVideo.
  const normalizedOptions = await normalizeReferenceImages(modelKey, options, seedanceRuleImageCap(modelKey))
  const { input, droppedRefImages, imageCap } = buildWan3Request({
    modelKey,
    prompt,
    durationSec: snapped,
    resolution: options?.resolution,
    aspectRatio: aspectRatioValue,
    dynamicRange: options?.dynamicRange,
    firstFrameUrl,
    lastFrameUrl,
    referenceImageUrls: normalizedOptions?.referenceImageUrls,
    referenceVideoUrls: normalizedOptions?.referenceVideoUrls,
    referenceAudioUrls: normalizedOptions?.referenceAudioUrls,
    audio: { sound: options?.sound, generateAudio: options?.generateAudio },
    seed: options?.seed,
    omitSeed: modelConfig.omitSeed,
    referenceTaskType: options?.referenceTaskType,
  })
  if (droppedRefImages > 0) {
    console.log(`[KIE.ai] ${logLabel}: dropped ${droppedRefImages} trailing reference image(s) to fit the ${imageCap}-image cap`)
  }
  // Reference audio in a format the model does not take goes as an MP3 copy of
  // our own, on the default send and the routed one alike (HappyWan's
  // `VIDEO_REF_AUDIO_RULES` row says `convertsTo`; its gate admits such a clip
  // on that promise). Wan 3.0 declares no conversion: its clips go as they came.
  await convertSeedanceReferenceAudio(input, modelKey)

  // The send's cost by the rule the default send's cost check reads too
  // (default-send-cost.ts): the output plus the reference clips' seconds,
  // rounded up and capped as the charge bills them, where their lengths are
  // known. The task's own bill, when its record states one, replaces it below;
  // a clip whose length is not known here is priced in by the worker from the
  // settlement's measurement (`withMeasuredRenderCost`).
  const wan3Facts: DefaultSendFacts = { referenceVideoSec: options?.referenceVideoDurationsSec }
  const referenceSec = measuredReferenceSec(input, wan3Facts) ?? 0
  const tierCostUsd = (isHappyWanProvider(modelKey)
    ? happywanSendCostUsd(modelKey, resolution, sendOutputSec(modelKey, input) ?? snapped, referenceSec, input.dynamic_range)
    : wan3SendCostUsd(modelKey, resolution, snapped, referenceSec)) ?? modelConfig.cost

  console.log(`[KIE.ai] ${logLabel} input:`, JSON.stringify(input, null, 2))
  // A plugin's alternate route may run this request instead (lib/alternate-route.ts),
  // in the route request's words; else the default request goes out as `route.body`.
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey,
    taskModel: modelConfig.model,
    body: input,
    reconcileOpts,
    routedBody: async () => wan3RequestRoutedBody(modelKey, input),
  })
  if ("result" in route) return route.result
  const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
  // The gate's view of the body (`defaultSendGateBody`): the one the recovery's resend of a saved default request hands it too.
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, modelConfig.model, sendBody), wan3Facts)
  // Polled on its model's budget with the clips' measured lengths: an edit (`reference_task_type: "edit"`,
  // `duration: -1`) renders its source's length, so it is sized on that clip, not on the model's longest.
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    modelConfig.model, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), videoTaskAttemptBudget(modelKey, sendBody, options), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(sendBody) } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  // The task's own bill when its record states one (reference seconds and all),
  // else the tier's output-seconds figure.
  const recorded = kieRecordedCost(rawRecordInfo, tierCostUsd, "formula")
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (cost: $${recorded.cost.toFixed(4)}${recorded.costBasis === "provider_bill" ? ", from the task's record" : ""})`)
  return {
    url: videoUrl,
    ...recorded,
    ...(taskId && { kieTaskId: taskId }),
    ...(providerMs !== undefined && { providerMs }),
  }
}

/**
 * Provider per-second rate (USD) for Vidu Q4 by WIRE resolution tier, reported
 * as ProviderResult.cost so the credit-commit / audit path records the tier that
 * actually rendered. Both endpoints bill the same rate. The USER-facing charge
 * is the seeded (duration × resolution) composite, not this.
 */
const VIDU_Q4_RATE_USD_PER_SEC: Record<string, number> = {
  "540p": 0.036, "720p": 0.076, "1080p": 0.096, "2k": 0.152, "4k": 0.312,
}

/** The reference-to-video aspect ratio: a declared ratio passes through, anything
 *  else (absent, "Auto", "adaptive", an off-list ratio) lands on the nearest
 *  declared ratio or the 16:9 default. The image-to-video body takes none. */
function resolveViduQ4Aspect(modelKey: string, requested: string | undefined): string {
  const token = requested?.trim()
  const declared = getModel(modelKey)?.aspectRatios ?? []
  if (token && declared.includes(token)) return token
  return (token ? snapAspectRatioToken(token, declared) : undefined) ?? "16:9"
}

/**
 * Builder for Vidu Q4, reached from imageToVideo only (the model has no
 * text-to-video). ONE Nodaro id over two KIE endpoints, chosen by the inputs:
 *   - a start frame and no references → `vidu-q4/image-to-video`
 *     `{ image_url, prompt?, duration, resolution, audio }` — no aspect ratio,
 *     the output inherits the frame's shape;
 *   - any reference image or reference audio → `vidu-q4/reference-to-video`
 *     `{ prompt, reference_image_urls, reference_audio_urls?, aspect_ratio,
 *     duration, resolution, audio }`. A wired start frame cannot ride this body
 *     as a frame, so `resolveSeedance2Inputs` demotes it into the reference
 *     images (after the caller's own, ordinals unchanged) and binds it in prose.
 *
 * Both schemas are `additionalProperties: false`, so the body is built from an
 * explicit allow-list — never by spreading `extraParams` or options (no seed, no
 * negative prompt, no end frame). `duration` is an INTEGER and `resolution` the
 * lowercase enum from `normalizeViduQ4Resolution`, whose 720p fallback is the
 * tier the bare credit identifier bills.
 *
 * `prompt` is the USER's prompt (no platform default): optional on the frame
 * endpoint and omitted when empty; required on the reference endpoint. The
 * routes and the payload builder refuse an empty reference-mode prompt before
 * any credits are reserved — the throw here is the backstop.
 */
async function runViduQ4(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: string,
  prompt: string | undefined,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  firstFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const resolution = normalizeViduQ4Resolution(options?.resolution)
  const requested = duration !== undefined && duration > 0 ? duration : 5
  const snapped = snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && snapped !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
  }

  // Reference images are size-normalized first (the resolver is synchronous);
  // the start frame the caller passes is already normalized by imageToVideo.
  // No reference VIDEO lane exists on either endpoint: `videos: 0` overrides
  // the Seedance base so nothing can reach the wire as reference_video_urls.
  const normalizedOptions = await normalizeReferenceImages(modelKey, options, seedanceRuleImageCap(modelKey))
  const limits = { ...SEEDANCE_2_REF_LIMITS, ...(VIDEO_REF_LIMITS_BY_PROVIDER[modelKey] ?? {}), videos: 0 }
  const userPrompt = prompt?.trim() ? prompt : undefined
  const resolved = resolveSeedance2Inputs({
    prompt: userPrompt,
    firstFrameUrl,
    refImageUrls: normalizedOptions?.referenceImageUrls,
    refAudioUrls: normalizedOptions?.referenceAudioUrls,
    limits,
  })
  if (resolved.droppedRefImages > 0) {
    console.log(
      `[KIE.ai] ${logLabel}: dropped ${resolved.droppedRefImages} trailing reference image(s) to fit the ${limits.images}-image cap`,
    )
  }

  const input: Record<string, unknown> = {
    // INTEGER on purpose — the generic createTask path sends a string.
    duration: snapped,
    resolution,
    // KIE's own default is `true`; sent explicitly so the audit log and
    // deriveKieEgressDimensions see the value that actually rendered.
    audio: true,
  }
  applyVideoAudioToggle(input, modelKey, options)

  let taskModel = modelConfig.model
  if (resolved.mode === "reference") {
    if (!userPrompt) {
      throw createSanitizedError(`${logLabel}: a prompt is required when reference images or audio are connected`, "Video generation")
    }
    if (resolved.referenceImageUrls.length === 0) {
      throw createSanitizedError(`${logLabel}: reference audio needs a start frame or at least one reference image`, "Video generation")
    }
    taskModel = VIDU_Q4_REFERENCE_MODEL
    input.prompt = resolved.promptSuffix ? `${userPrompt}\n\n${resolved.promptSuffix}` : userPrompt
    input.reference_image_urls = resolved.referenceImageUrls
    if (resolved.referenceAudioUrls.length > 0) input.reference_audio_urls = resolved.referenceAudioUrls
    input.aspect_ratio = resolveViduQ4Aspect(modelKey, aspectRatioValue)
  } else {
    if (!resolved.firstFrameUrl) {
      throw createSanitizedError(`${logLabel}: a start frame or at least one reference image is required`, "Video generation")
    }
    input.image_url = resolved.firstFrameUrl
    if (userPrompt) input.prompt = userPrompt
  }

  const rate = VIDU_Q4_RATE_USD_PER_SEC[resolution]
  const tierCostUsd = rate !== undefined ? rate * snapped : modelConfig.cost

  console.log(`[KIE.ai] ${logLabel} (${taskModel}) input:`, JSON.stringify(input, null, 2))
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    taskModel, input, KIE_VIDEO_SEND, kieVideoPollAttempts(modelKey, input), options?.onProgress,
    { ...reconcileOpts, modelKey, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Kling 4.5 Preview (`kling45.ts`): text, a start frame (and an end frame), or,
 * with any reference picture, the model's reference request (decided
 * 2026-12-27), where a wired frame rides after the caller's pictures. Every
 * frame and picture is sent as JPEG or PNG, each side at least 300 px, shape
 * 0.4 to 2.5, within our 2048 px cap; of a list longer than the request takes,
 * only the pictures it keeps are fetched. A run with pictures is the default
 * provider's whatever the model's routing says (the route takes none for this
 * model): its routed form names it a reference run, which the route's gates read.
 */
async function runKling45(
  model: string, prompt: string, durationSec: number | undefined, aspectRatio: string | undefined,
  start: string | undefined, end: string | undefined, options: ProviderOptions | undefined, reconcileOpts: ReconcileOpts | undefined,
): Promise<ProviderResult> {
  const modelKey = "kling-4-5-preview"
  const picture = (url: string | undefined, inputLabel: string) => url && ensureImageForProvider(url, modelKey, {
    context: "Video generation", maxDimension: 2048, minDimension: 300, minAspectRatio: 0.4, maxAspectRatio: 2.5, inputLabel,
  })
  const frames = (start ? 1 : 0) + (end ? 1 : 0)
  const listed = kling45ReferencePictures(options?.referenceImageUrls)
  // The frames keep their seats (`placeFramesAfterReferences`): the pictures past the rest are never fetched.
  const kept = listed.slice(0, Math.max(0, KLING_45_PREVIEW_MAX_PICTURES - frames))
  const [firstFrameUrl, lastFrameUrl, ...referenceImageUrls] = await Promise.all([
    picture(start || undefined, "first frame"), picture(end || undefined, "last frame"),
    ...kept.map((u, i) => picture(u, `reference image #${i + 1}`)),
  ])
  const { body, routed, requiresRoute, taskModel = model, droppedReferenceImages } = kling45Request({
    prompt, durationSec, aspectRatio, firstFrameUrl: firstFrameUrl || undefined, lastFrameUrl: lastFrameUrl || undefined,
    referenceImageUrls: referenceImageUrls as string[],
    resolution: options?.resolution, draft: options?.draft, generateAudio: options?.generateAudio ?? options?.sound,
  })
  // Left out here before any fetch, plus any the request builder itself had to leave out. The panel says the same before the run.
  const leftOut = listed.length - kept.length + droppedReferenceImages
  if (leftOut > 0) {
    console.log(`[KIE.ai] ${modelKey}: ${leftOut} trailing reference image(s) left out to fit the ${KLING_45_PREVIEW_MAX_PICTURES}-picture cap`)
  }
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({ provider: modelKey, taskModel, body, reconcileOpts, routedBody: async () => routed })
  if ("result" in route) return route.result
  if (requiresRoute) throw createSanitizedError("Draft or silent generation is unavailable for this request", "Video generation")
  const sendBody = { ...route.body }
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, taskModel, sendBody))
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    taskModel, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, sendBody), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(sendBody) } },
  )
  const url = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!url) throw createSanitizedError("Kling 4.5 Preview returned no video", "Video generation")
  return { url, ...kieRecordedCost(rawRecordInfo, kling45CostUsd(body), "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Kling 3 Omni (`kling-3-omni`), reached from imageToVideo only. The body is
 * built by the pure `buildKling3OmniRequest` (kling3-omni.ts), which picks the
 * endpoint by the run's pictures; what no endpoint takes is refused before any
 * picture is fetched. The length, size and sound are the render its credit
 * identifier names (`kling3OmniRender`). The pictures come RAW and are prepared
 * here, once, under the model's own limits (each side at least 300 px, ratio
 * 0.4-2.5, JPEG or PNG): a frame outside the ratio is refused, a reference
 * image is padded to it.
 */
async function runKling3Omni(
  prompt: string | undefined,
  duration: number | undefined,
  aspectRatio: string | undefined,
  startFrameUrl: string | undefined,
  endFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
): Promise<ProviderResult> {
  const modelKey = "kling-3-omni"
  const references = options?.referenceImageUrls ?? []
  const problem = kling3OmniPictureProblem({ startFrameUrl, endFrameUrl, referenceImageUrls: references })
  if (problem) throw createSanitizedError(`Kling 3 Omni: ${problem}`, "Video generation")

  const constraints: ImageConstraints = {
    context: "Video generation",
    maxDimension: 2048,
    minDimension: 300,
    minAspectRatio: 0.4,
    maxAspectRatio: 2.5,
  }
  const frame = (url: string | undefined, inputLabel: string): Promise<string> | undefined =>
    url ? ensureImageForProvider(url, modelKey, { ...constraints, inputLabel }) : undefined
  const [start, end, ...referenceImageUrls] = await Promise.all([
    frame(startFrameUrl, "start frame"),
    frame(endFrameUrl, "end frame"),
    ...references.slice(0, KLING_3_OMNI_MAX_REFERENCE_IMAGES).map((url, i) =>
      ensureImageForProvider(url, modelKey, { ...constraints, padReference: true, inputLabel: `reference image #${i + 1}` })),
  ])

  const render = kling3OmniRender({ ...options, duration })
  const { model, input } = buildKling3OmniRequest({
    // The endpoints require a prompt.
    prompt: prompt?.trim() ? prompt : "smooth cinematic motion",
    startFrameUrl: start,
    endFrameUrl: end,
    referenceImageUrls: referenceImageUrls as string[],
    aspectRatio,
    render,
  })
  const listedUsd = kieCreditsUsd(kling3OmniKieCredits(render.resolution, render.sound, render.seconds))

  console.log(`[KIE.ai] Kling 3 Omni (${model}) input:`, JSON.stringify(input, null, 2))
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    model, input, KIE_VIDEO_SEND, kieVideoPollAttempts(modelKey, input), options?.onProgress,
    { ...reconcileOpts, modelKey, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) throw createSanitizedError("Kling 3 Omni task succeeded but no URL found", "Video generation")
  console.log(`[KIE.ai] Kling 3 Omni completed: ${videoUrl}`)
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, listedUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Kling 4.0 — every id (`kling-4` reference-to-video, `kling-4-keyframes`
 * keyframe-to-video, `kling-4-flash` over Flash's two endpoints). The body is
 * built by the pure `buildKling4Request` (kling4.ts), which maps the
 * platform's `@image_N` / `@audio_N` numbering and wired characters onto
 * Kling's names, picks Flash's endpoint, and drops the `@` from any mention the
 * body does not declare (KIE 422s an undeclared one). Images are normalized
 * AFTER the build: the builder matches character seats by the raw URLs.
 */
async function runKling4(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: "kling-4" | "kling-4-keyframes" | "kling-4-flash",
  prompt: string,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  startFrameUrl: string | undefined,
  endFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const requested = duration !== undefined && duration > 0 ? duration : 5
  const snapped = snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && snapped !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
  }
  const { model, input, notes } = buildKling4Request({
    provider: modelKey,
    prompt,
    durationSec: snapped,
    resolution: options?.resolution,
    aspectRatio: aspectRatioValue,
    startFrameUrl,
    endFrameUrl,
    referenceImageUrls: options?.referenceImageUrls,
    referenceVideoUrls: options?.referenceVideoUrls,
    referenceAudioUrls: options?.referenceAudioUrls,
    characterReferences: options?.characterReferences,
    keepOriginalSound: options?.keepOriginalSound,
    dynamicRange: options?.dynamicRange,
  })
  for (const note of notes) console.log(`[KIE.ai] ${logLabel}: ${note}`)
  if (typeof input.prompt !== "string" || !input.prompt.trim()) {
    throw createSanitizedError(`${logLabel}: a prompt is required`, "Video generation")
  }

  // Every image the body carries goes through the same normalization as a
  // frame (KIE: each side 300-65536 px, aspect 0.4-2.5; our 2048 px cap).
  const constraints: ImageConstraints = {
    context: "Video generation",
    maxDimension: 2048,
    minDimension: 300,
    minAspectRatio: 0.4,
    maxAspectRatio: 2.5,
  }
  // Each input is prepared under its own name (kind and 1-based number), so a
  // failure says which one it was (input-label.ts).
  const norm = (u: string, inputLabel: string): Promise<string> =>
    ensureImageForProvider(u, modelKey, { ...constraints, inputLabel: `${logLabel} ${inputLabel}` })
  const normList = (v: unknown, kind: string, padReference = false): Promise<string[]> | undefined =>
    Array.isArray(v) ? Promise.all((v as string[]).map((u, i) => ensureImageForProvider(u, modelKey, {
      ...constraints, padReference, inputLabel: `${logLabel} ${kind} #${i + 1}`,
    }))) : undefined
  const one = (v: unknown, kind: string): Promise<string> | undefined => (typeof v === "string" ? norm(v, kind) : undefined)
  // Reference videos too: Kling fails an over-size clip (not its shape) with a
  // bare "Generation failed" after accepting the task (reference-video-size.ts).
  const videoList = (v: unknown): Promise<string[]> | undefined =>
    Array.isArray(v)
      ? Promise.all((v as string[]).map((u, i) =>
        ensureVideoFitsSize(u, KLING_4_REF_VIDEO_LIMIT, "Video generation", logLabel, `reference video #${i + 1}`)))
      : undefined
  const [imageUrls, keyframeUrls, firstFrame, lastFrame, videoUrls] = await Promise.all([
    normList(input.image_urls, "reference image", modelKey === "kling-4"),
    normList(input.keyframe_urls, "keyframe"),
    one(input.first_frame_url, "first frame"),
    one(input.last_frame_url, "last frame"),
    videoList(input.video_urls),
  ])
  if (videoUrls) input.video_urls = videoUrls
  if (imageUrls) input.image_urls = imageUrls
  if (keyframeUrls) input.keyframe_urls = keyframeUrls
  if (firstFrame) input.first_frame_url = firstFrame
  if (lastFrame) input.last_frame_url = lastFrame
  if (Array.isArray(input.elements)) {
    input.elements = await Promise.all(
      (input.elements as Array<{ image_urls?: string[]; video_url?: string } & Record<string, unknown>>).map(async (el, e) =>
        // A video subject's clip gets a reference video's size treatment; an
        // image subject's images a reference image's.
        typeof el.video_url === "string"
          ? { ...el, video_url: await ensureVideoFitsSize(el.video_url, KLING_4_REF_VIDEO_LIMIT, "Video generation", logLabel, `element ${e + 1} video`) }
          : { ...el, image_urls: await Promise.all((el.image_urls ?? []).map((u, i) => norm(u, `element ${e + 1} image #${i + 1}`))) },
      ),
    )
  }

  // Provider cost (audit / provider_cost only — the user's charge is the seeded
  // composite), from the one Kling rate table (kling4-cost.ts). A reference-video
  // run bills output + max(output, input seconds), and the runner cannot see the
  // clips' lengths: it reports the floor (input ≤ output), and the worker
  // records the full figure from the seconds the charge settles on.
  const billedVideoSubjects = videoCharacterClipsBilledAsReferenceVideo(modelKey)
  const hasVideoElement = Array.isArray(input.elements) && (input.elements as Array<Record<string, unknown>>).some((el) => typeof el.video_url === "string")
  // The body's video elements flag `videoInput`; where the model bills a video
  // subject as an image subject (Kling 4.0 and Flash) and no reference video
  // rides along, the run is no video-input run.
  const videoInputOverride = !billedVideoSubjects && hasVideoElement && !Array.isArray(input.video_urls) ? { videoInput: undefined } : {}
  const tierCostUsd = kling4CostUsd({
    provider: modelKey,
    resolution: input.resolution as string,
    dynamicRange: input.dynamic_range,
    // A video subject is video input only where the model bills it as a
    // reference video (`videoCharactersBillAsReferenceVideo`, set on no model
    // today); Kling 4.0 and Flash bill it as an image subject (measured,
    // decided 2026-11-14).
    hasVideoRef: Array.isArray(input.video_urls) || (billedVideoSubjects && hasVideoElement),
    outputSec: snapped,
    inputSec: 0,
  })

  console.log(`[KIE.ai] ${logLabel} (${model}) input:`, JSON.stringify(input, null, 2))
  // A plugin's alternate route may run this request instead (lib/alternate-route.ts),
  // in the route request's words (`kling4RoutedBody`: a setting it cannot carry —
  // subjects, voices, HDR, a kept original sound — keeps the run off the route);
  // else the default request goes out as `route.body`.
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey,
    taskModel: model,
    body: input,
    reconcileOpts,
    routedBody: async () => kling4RoutedBody(model, input),
  })
  if ("result" in route) return route.result
  const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
  // The gate's view of the body (`defaultSendGateBody`): the one the recovery's resend of a saved default request hands it too.
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, model, sendBody))
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    // 4K and HDR render slower: polled for the model's render budget (long-render.ts).
    model, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, sendBody), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(sendBody), ...videoInputOverride } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Grok Imagine Video 1.5's provider rate (USD/s) by WIRE resolution: 2.4 / 4.5 /
 * 8 KIE cr/s at 480p / 720p / 1080p, no per-image part (KIE's price list, read
 * 2026-11-11; $0.005 per KIE credit). Audit / provider_cost only — the USER
 * charge is the seeded per-second composite.
 */
const GROK_VIDEO_15_RATE_USD_PER_SEC: Record<"480p" | "720p" | "1080p", number> = {
  "480p": 0.012,
  "720p": 0.0225,
  "1080p": 0.04,
}

/**
 * Grok Imagine Video 1.5 (`grok-imagine-video-1.5`). The body is built by the
 * pure `buildGrokVideo15Request` (grok-video-15.ts) from the RAW frame URLs, so
 * one picture wired as the start and end frame is recognised as a loop before
 * normalization could turn it into two different uploads. Every image the body
 * carries is normalized AFTER the build, each distinct URL once (a loop image,
 * or a start image that also rides `image_urls`, stays one URL).
 */
async function runGrokVideo15(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: "grok-imagine-video-1.5",
  prompt: string,
  duration: number | undefined,
  startFrameUrl: string | undefined,
  endFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const requested = duration !== undefined && duration > 0 ? duration : 8
  const snapped = snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && snapped !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
  }
  const { input, notes } = buildGrokVideo15Request({
    prompt,
    durationSec: snapped,
    resolution: options?.resolution,
    aspectRatio: options?.aspectRatio,
    startFrameUrl,
    endFrameUrl,
    inBetweenFrameUrls: options?.referenceImageUrls,
  })
  for (const note of notes) console.log(`[KIE.ai] ${logLabel}: ${note}`)
  const ignored = [
    (options?.referenceVideoUrls?.length ?? 0) > 0 ? "reference videos" : undefined,
    (options?.referenceAudioUrls?.length ?? 0) > 0 ? "reference audio" : undefined,
    (options?.characterReferences?.length ?? 0) > 0 ? "character references" : undefined,
  ].filter(Boolean)
  if (ignored.length > 0) console.log(`[KIE.ai] ${logLabel}: ignored ${ignored.join(", ")} — this model takes none`)
  // Backstop: every route refuses a run with no start image before credits are
  // reserved (the workflow run moves a lone end frame into the start slot).
  if (typeof input.first_frame_url !== "string" && typeof input.loop_url !== "string") {
    throw createSanitizedError(`${logLabel}: a start frame is required`, "Video generation")
  }
  // Backstop for the start-frame-only rule (1080p takes a start frame alone):
  // every route and the workflow run refuse it before credits are reserved,
  // judged by `videoStartFrameOnlyProblem` — read here off the body itself.
  const startFrameOnlyTier = videoStartFrameOnlyResolution(modelKey, input.resolution as string)
  if (startFrameOnlyTier && (typeof input.last_frame_url === "string" || typeof input.loop_url === "string" || Array.isArray(input.keyframes))) {
    throw createSanitizedError(`${logLabel}: ${videoStartFrameOnlyMessage(modelKey, startFrameOnlyTier)}`, "Video generation")
  }

  // Each distinct image once, under its own name (input-label.ts), with the
  // i2v constraints every KIE frame gets (our 2048 px cap).
  const constraints: ImageConstraints = { context: "Video generation", maxDimension: 2048 }
  const normalized = new Map<string, Promise<string>>()
  const norm = (u: string, inputLabel: string): Promise<string> => {
    let p = normalized.get(u)
    if (!p) {
      p = ensureImageForProvider(u, modelKey, { ...constraints, inputLabel: `${logLabel} ${inputLabel}` })
      normalized.set(u, p)
    }
    return p
  }
  const one = async (key: string, inputLabel: string): Promise<void> => {
    const v = input[key]
    if (typeof v === "string") input[key] = await norm(v, inputLabel)
  }
  const imageUrls = Array.isArray(input.image_urls) ? (input.image_urls as string[]) : undefined
  const keyframes = Array.isArray(input.keyframes) ? (input.keyframes as Array<{ url: string; timestamp_s: number }>) : undefined
  await Promise.all([
    one("first_frame_url", "first frame"),
    one("loop_url", "loop frame"),
    one("last_frame_url", "last frame"),
    imageUrls
      ? Promise.all(imageUrls.map((u) => norm(u, "first frame"))).then((urls) => { input.image_urls = urls })
      : undefined,
    keyframes
      ? Promise.all(keyframes.map(async (k, i) => ({
          url: await norm(k.url, `in-between frame #${i + 1}`),
          timestamp_s: k.timestamp_s,
        }))).then((frames) => { input.keyframes = frames })
      : undefined,
  ])

  const resolution = input.resolution as "480p" | "720p" | "1080p"
  const tierCostUsd = GROK_VIDEO_15_RATE_USD_PER_SEC[resolution] * snapped

  console.log(`[KIE.ai] ${logLabel} (${modelConfig.model}) input:`, JSON.stringify(input, null, 2))
  // A plugin's alternate route may run this request instead (lib/alternate-route.ts),
  // in the route request's words (`grokVideo15RoutedBody`: a loop as the same picture
  // at both ends, the in-between frames as `keyframes`); else the default request
  // goes out as `route.body`.
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey,
    taskModel: modelConfig.model,
    body: input,
    reconcileOpts,
    routedBody: async () => grokVideo15RoutedBody(input),
  })
  if ("result" in route) return route.result
  const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
  // The gate's view of the body (`defaultSendGateBody`): the one the recovery's resend of a saved default request hands it too.
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, modelConfig.model, sendBody))
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    modelConfig.model, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, sendBody), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(sendBody) } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  // What KIE should bill (the tier cost in KIE credits) beside what it reports,
  // so a staging run measures the rate this model is priced from.
  logCreditAudit({
    modelKey,
    expectedKieCredits: Math.round((tierCostUsd / 0.005) * 10) / 10,
    modelConfig: { duration: snapped, resolution, provider: modelKey, keyframes: keyframes?.length ?? 0 },
    rawResponseSample: rawRecordInfo,
    actualKieCredits: extractCreditFields(rawRecordInfo)?.credits as number | undefined,
    notes: `i2v grok-imagine-video-1.5 ${resolution}`,
  })
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * PixVerse V6 Max's provider rate (USD/s) by WIRE quality and audio state, the
 * same on both endpoints: 4.8 / 7.2 / 8.8 / 17.6 KIE cr/s without audio and
 * 7.2 / 8.8 / 12 / 22.4 with it, at 360p / 540p / 720p / 1080p (KIE's product
 * pages and price list, read 2026-11-11; $0.005 per KIE credit). Audit /
 * provider_cost only — the USER charge is the seeded per-second composite.
 */
const PIXVERSE_V6_MAX_RATE_USD_PER_SEC: Record<"360p" | "540p" | "720p" | "1080p", { readonly silent: number; readonly audio: number }> = {
  "360p": { silent: 0.024, audio: 0.036 },
  "540p": { silent: 0.036, audio: 0.044 },
  "720p": { silent: 0.044, audio: 0.06 },
  "1080p": { silent: 0.088, audio: 0.112 },
}

async function runPixverseV7(
  prompt: string, duration: number | undefined, aspect: string | undefined, start: string | undefined,
  options: ProviderOptions | undefined, reconcileOpts: ReconcileOpts | undefined,
): Promise<ProviderResult> {
  const modelKey = "pixverse-v7"
  const normalized = await normalizeReferenceImages(modelKey, options, "all")
  const { model, input, quality } = buildPixverseV7Request(prompt, duration, aspect, start, normalized)
  const referenceSec = heldReferenceSec(modelKey, input, { referenceVideoSec: options?.referenceVideoDurationsSec })
  const seconds = Number(input.duration) + Math.ceil(referenceSec - 1e-9)
  const rate = ({ "480p": 7.2, "720p": 14.2, "1080p": 28.4, "2k": 53.4 } as Record<string, number>)[quality]!
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey, taskModel: model, body: input, reconcileOpts,
    routedBody: async () => defaultSendGateBody(modelKey, model, input),
  })
  if ("result" in route) return route.result
  const sendBody = { ...route.body }
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, model, sendBody), {
    referenceVideoSec: options?.referenceVideoDurationsSec,
  })
  const dimensions = { ...deriveKieEgressDimensions(sendBody), resolution: quality }
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    model, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, sendBody), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...dimensions } },
  )
  const url = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!url) throw createSanitizedError("PixVerse V7 returned no video", "Video generation")
  return { url, ...kieRecordedCost(rawRecordInfo, seconds * rate * KIE_CREDIT_USD, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * PixVerse V6 Max (`pixverse-v6-max`) on both lanes. The body is built by the
 * pure `buildPixverseV6MaxRequest` (pixverse-v6-max.ts), which picks the
 * endpoint: image-to-video when a start frame is passed (already normalized by
 * imageToVideo's shared frame step — 10 MB, 2048 px, JPEG/PNG/WebP, inside
 * KIE's 20 MB / 10,000 px / JPG-PNG-WebP limits), text-to-video otherwise.
 */
async function runPixverseV6Max(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: "pixverse-v6-max",
  prompt: string,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  startFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const requested = duration !== undefined && duration > 0 ? duration : 5
  const snapped = snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && snapped !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
  }
  const { model, input } = buildPixverseV6MaxRequest({
    prompt,
    durationSec: snapped,
    resolution: options?.resolution,
    aspectRatio: aspectRatioValue,
    startFrameUrl,
    // Both audio fields: the Generate Video Pro engine sends `generateAudio` only.
    audio: { sound: options?.sound, generateAudio: options?.generateAudio },
    seed: options?.seed,
  })
  const ignored = [
    (options?.referenceImageUrls?.length ?? 0) > 0 ? "reference images" : undefined,
    (options?.referenceVideoUrls?.length ?? 0) > 0 ? "reference videos" : undefined,
    (options?.referenceAudioUrls?.length ?? 0) > 0 ? "reference audio" : undefined,
    (options?.characterReferences?.length ?? 0) > 0 ? "character references" : undefined,
  ].filter(Boolean)
  if (ignored.length > 0) console.log(`[KIE.ai] ${logLabel}: ignored ${ignored.join(", ")} — this model takes none`)

  const quality = input.quality as "360p" | "540p" | "720p" | "1080p"
  const withAudio = input.generate_audio_switch === true
  const rate = PIXVERSE_V6_MAX_RATE_USD_PER_SEC[quality]
  const tierCostUsd = (withAudio ? rate.audio : rate.silent) * snapped

  console.log(`[KIE.ai] ${logLabel} (${model}) input:`, JSON.stringify(input, null, 2))
  // The resolution dimension is named here: the wire calls it `quality`, a key
  // the shared reader leaves alone (on an image lane `quality` is not a size).
  const dimensions = { ...deriveKieEgressDimensions(input), resolution: quality }
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    model, input, KIE_VIDEO_SEND, kieVideoPollAttempts(modelKey, input), options?.onProgress,
    { ...reconcileOpts, modelKey, dimensions: { ...reconcileOpts?.dimensions, ...dimensions } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  // What KIE should bill (the tier cost in KIE credits) beside what it reports,
  // so a staging run measures the rate this model is priced from.
  logCreditAudit({
    modelKey,
    expectedKieCredits: Math.round((tierCostUsd / KIE_CREDIT_USD) * 10) / 10,
    modelConfig: { duration: snapped, resolution: quality, provider: modelKey, audio: withAudio },
    rawResponseSample: rawRecordInfo,
    actualKieCredits: extractCreditFields(rawRecordInfo)?.credits as number | undefined,
    notes: `${startFrameUrl ? "i2v" : "t2v"} pixverse-v6-max ${quality}${withAudio ? " audio" : ""}`,
  })
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * LTX 2.5's provider rate (USD/s) by tier and WIRE resolution, the same on both
 * endpoints and at every frame rate: Fast 10.8 / 15.6 / 22.8 KIE cr/s at 720p /
 * 1080p / 1440p, Pro 14.4 / 20.4 cr/s at 720p / 1080p (KIE's price list, read
 * 2026-11-22; $0.005 per KIE credit). Audit / provider_cost only — the USER
 * charge is the seeded per-second composite.
 */
export const LTX_2_5_RATE_USD_PER_SEC: Readonly<Record<Ltx25Provider, Readonly<Record<string, number>>>> = {
  "ltx-2.5-fast": { "720p": 0.054, "1080p": 0.078, "1440p": 0.114 },
  "ltx-2.5-pro": { "720p": 0.072, "1080p": 0.102 },
}

/** The provider cost (USD) of one LTX 2.5 run as sent: its tier's rate at the wire resolution × the seconds sent. */
export function ltx25CostUsd(provider: Ltx25Provider, resolution: string, seconds: number): number {
  const rate = LTX_2_5_RATE_USD_PER_SEC[provider][resolution] ?? LTX_2_5_RATE_USD_PER_SEC[provider]["1080p"]!
  return rate * seconds
}

/**
 * LTX 2.5 (`ltx-2.5-fast`, `ltx-2.5-pro`) on both lanes. The body is built by
 * the pure `buildLtx25Request` (ltx-2-5.ts), which picks the endpoint:
 * image-to-video when a start frame is passed (already normalized by
 * imageToVideo's shared frame step — 10 MB, 2048 px, JPEG/PNG/WebP, inside
 * KIE's 10 MB / JPG-PNG-WEBP limits), text-to-video otherwise.
 */
async function runLtx25(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: Ltx25Provider,
  prompt: string,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  startFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  // Audio-to-video (Fast, a run the platform measured and priced as one): the audio endpoint, the
  // measured length sent as it is (never snapped up — the schema refuses a length past the audio).
  const drivingAudioUrl = options?.audioToVideo === true ? options.referenceAudioUrls?.[0] : undefined
  if (options?.audioToVideo === true && (!drivingAudioUrl || modelKey !== "ltx-2.5-fast" || !(duration !== undefined && duration > 0))) {
    throw createSanitizedError(`${logLabel}: an audio-to-video run needs LTX 2.5 Fast, its audio clip and its measured length`, "Video generation")
  }
  let model: string
  let input: Record<string, unknown>
  if (drivingAudioUrl) {
    ;({ model, input } = buildLtx25AudioRequest({
      provider: modelKey,
      prompt,
      audioUrl: drivingAudioUrl,
      durationSec: duration!,
      resolution: options?.resolution,
      fps: options?.fps,
      startFrameUrl,
      seed: options?.seed,
    }))
  } else {
    const requested = duration !== undefined && duration > 0 ? duration : pricedOutputDurationSec(modelKey, undefined)
    const snapped = snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
    if (duration !== undefined && duration > 0 && snapped !== duration) {
      console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
    }
    ;({ model, input } = buildLtx25Request({
      provider: modelKey,
      prompt,
      durationSec: snapped,
      resolution: options?.resolution,
      fps: options?.fps,
      aspectRatio: aspectRatioValue,
      startFrameUrl,
      seed: options?.seed,
    }))
    if (input.duration !== snapped) {
      console.log(`[KIE.ai] ${logLabel}: ${snapped}s is not rendered at ${String(input.resolution)} / ${String(input.fps)} fps, sent ${String(input.duration)}s`)
    }
  }
  const ignored = [
    (options?.referenceImageUrls?.length ?? 0) > 0 ? "reference images" : undefined,
    (options?.referenceVideoUrls?.length ?? 0) > 0 ? "reference videos" : undefined,
    !drivingAudioUrl && (options?.referenceAudioUrls?.length ?? 0) > 0 ? "reference audio" : undefined,
    (options?.characterReferences?.length ?? 0) > 0 ? "character references" : undefined,
  ].filter(Boolean)
  if (ignored.length > 0) console.log(`[KIE.ai] ${logLabel}: ignored ${ignored.join(", ")} — this model takes none`)

  const resolution = input.resolution as string
  const seconds = input.duration as number
  const tierCostUsd = ltx25CostUsd(modelKey, resolution, seconds)

  console.log(`[KIE.ai] ${logLabel} (${model}) input:`, JSON.stringify(input, null, 2))
  const dimensions = { ...deriveKieEgressDimensions(input), resolution }
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    model, input, KIE_VIDEO_SEND, kieVideoPollAttempts(modelKey, input), options?.onProgress,
    { ...reconcileOpts, modelKey, dimensions: { ...reconcileOpts?.dimensions, ...dimensions } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  // What KIE should bill (the tier cost in KIE credits) beside what it reports,
  // so a staging run measures the rate this model is priced from.
  logCreditAudit({
    modelKey,
    expectedKieCredits: Math.round((tierCostUsd / KIE_CREDIT_USD) * 10) / 10,
    modelConfig: { duration: seconds, resolution, provider: modelKey },
    rawResponseSample: rawRecordInfo,
    actualKieCredits: extractCreditFields(rawRecordInfo)?.credits as number | undefined,
    notes: `${drivingAudioUrl ? "a2v" : startFrameUrl ? "i2v" : "t2v"} ${modelKey} ${resolution} ${String(input.fps)}fps`,
  })
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/** A lane's run handed to {@link takeRoute}: the route's run, and each re-encoded reference video's source. */
interface RoutedVideoRun extends AlternateRouteRun {
  readonly referenceVideoSources?: ReadonlyMap<string, string>
}

/**
 * What {@link takeRoute} answers: the route's result, or the body the default
 * send goes out with — the lane's own prepared request, or, after a fallback
 * whose content check answered its texts, that request with the answered
 * texts. A lane sends `body`, never its own prepared request.
 */
type RouteTake = { readonly result: ProviderResult } | { readonly body: Readonly<Record<string, unknown>>; readonly answeredByRoute?: true }

/** The image formats a routed send gives every image (`routed-media.ts`). */
const ROUTED_IMAGES: Set<string> = new Set(ROUTED_IMAGE_FORMATS)

/**
 * Hand a prepared video request to the alternate route (lib/alternate-route.ts):
 * the ONLY way a lane here calls `takeAlternateRoute` (held by
 * `__tests__/routed-media-send.test.ts`). A ROUTED send is built from the
 * lane's own routed body (`run.routedBody`, else its prepared body) with its
 * media in the formats the route takes, for every model it carries, by the
 * same decision admission asked the route with (`routed-media.ts`): every
 * frame and reference image as JPEG or PNG within the default send's 2048 px
 * cap, a copy of our own of any image or audio clip whose link names another
 * format (an M4A voice, a WebP frame), and every reference video and
 * `output_format` exactly as the default send has them (a Video Remake MOV is
 * the clip it prepared) — except a reference video larger than the route
 * takes, encoded again within its limit, and a reference audio clip larger
 * than the route takes, sent as an MP3 copy of its whole length. The default request — the
 * legacy consult and a fallback — is never changed, except that a fallback after the content
 * check answered its texts goes out with them (`RouteTake.body`).
 */
async function takeRoute(run: RoutedVideoRun): Promise<RouteTake> {
  const { routedBody, referenceVideoSources, ...rest } = run
  const answer = await takeAlternateRoute({
    ...rest,
    routedBody: async () => routedMediaBody(routedBody ? await routedBody() : run.body, {
      image: (url, { label, reencode }) => ensureImageForProvider(url, run.provider, {
        context: "Video generation",
        acceptedFormats: ROUTED_IMAGES,
        maxDimension: SEEDANCE_2_REF_MAX_DIMENSION,
        inputLabel: label,
        reencode,
      }),
      // Audio was converted by its bytes on the default body where the model has a rule; a clip
      // whose link names another format (an M4A voice, an MP3 at a `.m4a` link), or one larger than
      // the route takes (a long WAV), goes as an MP3 copy of its whole length.
      audio: (urls, converts) => prepareReferenceAudioUrls(run.provider, urls, converts),
      // The size of a reference video or audio clip, read to fit it to the route's limits.
      // Loaded on a routed send only: the size probe reaches the store and the media client.
      size: async (url) => (await import("../../lib/media-byte-size.js")).mediaByteSize(url),
      // A reference video larger than the route takes: encoded again within its limit, from the
      // clip's source when the default send already made a copy of it (one generation, not two).
      video: (url, { label, maxBytes }) => reencodeReferenceVideo(referenceVideoSources?.get(url) ?? url, run.provider, label, maxBytes),
    }),
  })
  if (answer === null) return { body: run.body }
  // The texts the route's check answered: the default send carries them and is not checked again (`afterRouteSend`).
  if (isSendDefault(answer)) return { body: answer.defaultBody, answeredByRoute: true }
  return { result: answer }
}

/**
 * The send of a video model served only by a route (`routeOnly`, decided
 * 2026-12-21; providers/route-only): its request handed to the route through
 * {@link takeRoute}, so its media go in the route's formats by the same
 * decision admission asked the route with. It has no default provider, so
 * every answer but the route's result fails the run, its credits returned
 * (lib/route-only-models.ts): the body it would go out with is never sent.
 */
export async function sendRouteOnlyVideo(run: AlternateRouteRun): Promise<ProviderResult> {
  const take = await takeRoute(run)
  if ("result" in take) return take.result
  throw routeOnlyFailure(run.provider, "send-not-taken", "the route did not take the run", run.reconcileOpts?.routeJob?.jobId)
}

/**
 * The body a ROUTED MAGI-2 send is built from: the default builder's request
 * with frames seated as references (`framesAsReferences`) — the default body
 * itself when nothing moves (text, or references already wired, whose audio
 * was converted on it). Its media are put in the route's formats by
 * {@link takeRoute}, as on every routed send.
 */
async function magi2RoutedBody(
  requestArgs: Omit<Parameters<typeof buildMagi2Request>[0], "framesAsReferences">,
  defaultTaskModel: string,
  defaultBody: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const routed = buildMagi2Request({ ...requestArgs, framesAsReferences: true })
  return routed.model === defaultTaskModel ? { ...defaultBody } : routed.input
}

/**
 * MAGI-2 — ONE Nodaro id over three KIE task models (text / image / reference
 * to video). The body and the task model come from the pure
 * `buildMagi2Request` (magi-2.ts); this runner prepares the media first:
 * reference images through the shared size normalization (the frames the
 * caller passes are already normalized by imageToVideo), and reference audio
 * that is not WAV or MP3 converted to MP3 (`reference-audio-convert.ts`,
 * `VIDEO_REF_AUDIO_RULES["magi-2"]`). Reference videos go as they came: their
 * container (MP4 / MOV), length and count were checked before the hold.
 *
 * The alternate route may run the prepared request instead (the send site,
 * as on the Seedance paths: `takeRoute`). A routed send is built as
 * the route takes it — no frame: a wired frame joins the reference images
 * (`framesAsReferences`, the rule admission prices), and every image goes as
 * JPEG or PNG, frames and references alike — and only for a routed send
 * (`routedBody`). The default request below is unchanged.
 */
async function runMagi2(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: string,
  prompt: string | undefined,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  startFrameUrl: string | undefined,
  endFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const requested = duration !== undefined && duration > 0 ? duration : pricedOutputDurationSec(modelKey, undefined)
  const snapped = snapToAllowedDuration(requested, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && snapped !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${snapped}s`)
  }
  const normalizedOptions = await normalizeReferenceImages(modelKey, options, seedanceRuleImageCap(modelKey))
  // A reference run needs an aspect ratio. When the request names none and a
  // frame is wired, the clip follows the frame's shape (decided 2026-11-27) —
  // also a frame the dispatch step moved into the references (a "reference"
  // delivery, `deliveredFrameUrls`). A frame that cannot be measured leaves the
  // 16:9 default; it never fails the run.
  const delivered = options?.deliveredFrameUrls
  const frameAspectRatio = await probeMagi2FrameAspect(startFrameUrl ?? endFrameUrl ?? delivered?.start ?? delivered?.end, aspectRatioValue)
  const requestArgs = {
    prompt: prompt ?? "",
    durationSec: snapped,
    aspectRatio: aspectRatioValue,
    frameAspectRatio,
    startFrameUrl,
    endFrameUrl,
    referenceImageUrls: normalizedOptions?.referenceImageUrls,
    referenceVideoUrls: normalizedOptions?.referenceVideoUrls,
    referenceAudioUrls: normalizedOptions?.referenceAudioUrls,
    sound: options?.sound,
    generateAudio: options?.generateAudio,
  }
  const { model, input, droppedRefImages } = buildMagi2Request(requestArgs)
  if (droppedRefImages > 0) {
    console.log(`[KIE.ai] ${logLabel}: dropped ${droppedRefImages} trailing reference image(s) to fit the 10-image cap`)
  }
  if ((options?.characterReferences?.length ?? 0) > 0) {
    console.log(`[KIE.ai] ${logLabel}: ignored character references — this model takes none`)
  }
  await convertSeedanceReferenceAudio(input, modelKey)

  const tierCostUsd = magi2CostUsd(snapped)
  console.log(`[KIE.ai] ${logLabel} (${model}) input:`, JSON.stringify(input, null, 2))
  // A plugin's alternate route may run this request instead (lib/alternate-route.ts),
  // built as the route takes it (see above); else the default request goes out as `route.body`.
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey,
    taskModel: model,
    body: input,
    reconcileOpts,
    routedBody: () => magi2RoutedBody(requestArgs, model, input),
  })
  if ("result" in route) return route.result
  const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
  // (The default body: MAGI-2's routed body converts media, which a question must never do.)
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, sendBody)
  // A long clip renders past the standard poll ceiling: polled for its length (long-render.ts).
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    model, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, sendBody), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(sendBody) } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (tier cost: $${tierCostUsd.toFixed(4)})`)
  // What KIE should bill beside what it reports, so a staging run measures the rate.
  logCreditAudit({
    modelKey,
    expectedKieCredits: Math.round((tierCostUsd / KIE_CREDIT_USD) * 10) / 10,
    modelConfig: { duration: snapped, resolution: input.resolution, provider: modelKey },
    rawResponseSample: rawRecordInfo,
    actualKieCredits: extractCreditFields(rawRecordInfo)?.credits as number | undefined,
    notes: `${model} ${modelKey} ${String(input.resolution)}`,
  })
  return { url: videoUrl, ...kieRecordedCost(rawRecordInfo, tierCostUsd, "formula"), ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

/**
 * Muse Video 2.0 (`muse-video-2`) on both lanes — ONE KIE task model. The body
 * comes from the pure `buildMuseVideo2Request` (muse-video-2.ts): the start
 * frame (already normalized by imageToVideo) rides as a reference image after
 * the caller's own and is named as the opening frame; the mentions are
 * respelled to `@Image1` / `@Video1` / `@Audio1`. Reference images go through
 * the shared size normalization first; reference videos and audio go as they
 * came (KIE takes MP4 / MOV, and WAV / MP3 / OGG / FLAC / M4A). A run that
 * names no shape follows its frame's measured shape, as MAGI-2's does.
 * Extend Video's run (it declares `extend`) sends its clip as the model's
 * previous video and follows that clip's measured shape.
 *
 * The alternate route may run the prepared request instead (the send site:
 * `takeRoute`), in the route request's words (`museVideo2RoutedBody`, through
 * `defaultSendGateBody`); admission builds the same body with the same calls
 * (ee/billing/video-route-request.ts).
 */
async function runMuseVideo2(
  modelConfig: KieModelConfig,
  /** OUR Nodaro key (NOT modelConfig.model, the KIE id) for the egress seam. */
  modelKey: string,
  prompt: string | undefined,
  duration: number | undefined,
  aspectRatioValue: string | undefined,
  startFrameUrl: string | undefined,
  endFrameUrl: string | undefined,
  options: ProviderOptions | undefined,
  reconcileOpts: ReconcileOpts | undefined,
  logLabel: string,
): Promise<ProviderResult> {
  const sent = museVideo2DurationSec(duration, modelConfig.allowedDurations ?? [])
  if (duration !== undefined && duration > 0 && sent !== duration) {
    console.log(`[KIE.ai] ${logLabel}: duration ${duration}s not allowed, snapped to ${sent}s`)
  }
  const normalizedOptions = await normalizeReferenceImages(modelKey, options, seedanceRuleImageCap(modelKey))
  // Extend Video's clip to continue, sent as the model's previous video (the
  // recipe declares `extend`); a generation sends none.
  const previousVideoUrl = museVideo2PreviousVideoOf(options)
  // A frame the dispatch step already moved into the references (a "reference"
  // delivery) is measured too: the clip follows the frame either way. An
  // extension follows the clip it continues.
  const frameAspectRatio = previousVideoUrl
    ? await probeMuseVideo2PreviousVideoAspect(previousVideoUrl, aspectRatioValue)
    : await probeMuseVideo2FrameAspect(startFrameUrl ?? options?.deliveredFrameUrls?.start, aspectRatioValue)
  const { model, input, droppedRefImages, endFrameDropped } = buildMuseVideo2Request({
    prompt: prompt ?? "",
    durationSec: sent,
    aspectRatio: aspectRatioValue,
    frameAspectRatio,
    startFrameUrl,
    endFrameUrl,
    referenceImageUrls: normalizedOptions?.referenceImageUrls,
    referenceVideoUrls: normalizedOptions?.referenceVideoUrls,
    referenceAudioUrls: normalizedOptions?.referenceAudioUrls,
    ...(previousVideoUrl ? { previousVideoUrl } : {}),
  })
  if (droppedRefImages > 0) {
    console.log(`[KIE.ai] ${logLabel}: dropped ${droppedRefImages} trailing reference image(s) to fit the 20-image cap`)
  }
  if (endFrameDropped) console.log(`[KIE.ai] ${logLabel}: the end frame is not sent — this model takes none`)
  if ((options?.characterReferences?.length ?? 0) > 0) {
    console.log(`[KIE.ai] ${logLabel}: ignored character references — this model takes none`)
  }
  // The send's cost by the rule the default send's cost check reads too
  // (default-send-cost.ts): an automatic length at the longest clip, as it is
  // held. The task's own bill, when its record states one, replaces it below.
  const tierCostUsd = defaultSendCostUsd(modelKey, input) ?? modelConfig.cost
  console.log(`[KIE.ai] ${logLabel} input:`, JSON.stringify(input, null, 2))
  // A plugin's alternate route may run this request instead (lib/alternate-route.ts),
  // in the route request's words; else the default request goes out as `route.body`.
  warnIfRouteContextMissing(modelKey, reconcileOpts)
  const route = await takeRoute({
    provider: modelKey,
    taskModel: model,
    body: input,
    reconcileOpts,
    routedBody: async () => defaultSendGateBody(modelKey, model, input),
  })
  if ("result" in route) return route.result
  const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
  // The gate's view of the body (`defaultSendGateBody`): the one the recovery's resend of a saved default request hands it too.
  const upstreamOpts = await defaultRouteSendOpts(modelKey, reconcileOpts, defaultSendGateBody(modelKey, model, sendBody))
  const { resultJson, taskId, providerMs, rawRecordInfo } = await runKieTask(
    model, sendBody, afterRouteSend(route, KIE_VIDEO_SEND), kieVideoPollAttempts(modelKey, sendBody), options?.onProgress,
    { ...upstreamOpts, modelKey, dimensions: { ...upstreamOpts.dimensions, ...deriveKieEgressDimensions(sendBody) } },
  )
  const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
  if (!videoUrl) {
    throw createSanitizedError(`${logLabel} task succeeded but no URL found`, "Video generation")
  }
  // What KIE should bill beside what it reports, so a staging run measures the rate.
  logCreditAudit({
    modelKey,
    expectedKieCredits: Math.round((tierCostUsd / KIE_CREDIT_USD) * 10) / 10,
    modelConfig: { duration: sendBody.duration, resolution: sendBody.resolution, provider: modelKey },
    rawResponseSample: rawRecordInfo,
    actualKieCredits: extractCreditFields(rawRecordInfo)?.credits as number | undefined,
    notes: `${model} ${modelKey} ${String(sendBody.resolution)} ${Array.isArray(sendBody.reference_images) ? "refs" : "text"}`,
  })
  const recorded = kieRecordedCost(rawRecordInfo, tierCostUsd, "formula")
  console.log(`[KIE.ai] ${logLabel} completed: ${videoUrl} (cost: $${recorded.cost.toFixed(4)}${recorded.costBasis === "provider_bill" ? ", from the task's record" : ""})`)
  return { url: videoUrl, ...recorded, ...(taskId && { kieTaskId: taskId }), ...(providerMs !== undefined && { providerMs }) }
}

export class KieVideoProvider
  implements
    ImageToVideoProvider,
    TextToVideoProvider,
    VideoToVideoProvider,
    MotionTransferProvider,
    LipSyncProvider,
    SpeechToVideoProvider
{
  async imageToVideo(
    imageUrl: string | undefined,
    prompt?: string,
    model?: string,
    duration?: number,
    endFrameUrl?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const provider = model ?? DEFAULT_VIDEO_PROVIDER
    // Auto (-1) means nothing to a model that does not declare it. Neutralised
    // HERE, once, so every bespoke request builder below (Kling 3.0, Runway,
    // Gemini Omni, Wan 3 …) sees "no duration" and renders its default — a
    // per-builder guard is one a new builder forgets, and an unguarded snap
    // turns -1 into the SHORTEST clip.
    if (isAutoVideoDuration(duration) && !supportsAutoVideoDuration(provider)) duration = undefined
    const modelConfig = KIE_VIDEO_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `does not support video provider: ${provider}`,
        "Video generation"
      )
    }

    // Per-provider negative-prompt routing — for providers that don't
    // accept `negative_prompt` natively, append "Avoid: <text>" to the
    // user prompt so the negative intent still reaches the model.
    const { prompt: effectivePrompt, nativeNegativePrompt } =
      applyVideoNegativePrompt(prompt, options?.negativePrompt, provider)

    console.log(
      `[KIE.ai] ========== VIDEO GENERATION REQUEST ==========`
    )
    console.log(`[KIE.ai] Provider: ${provider}`)
    console.log(`[KIE.ai] Model: ${modelConfig.model}`)
    console.log(`[KIE.ai] Image URL: ${imageUrl}`)
    console.log(
      `[KIE.ai] Prompt: "${prompt ?? "(default: smooth cinematic motion)"}"`
    )
    console.log(
      `[KIE.ai] Duration requested: ${duration ?? "(default)"}`
    )
    console.log(
      `[KIE.ai] End frame URL: ${endFrameUrl ?? "(none)"}`
    )
    console.log(`[KIE.ai] Model config:`)
    console.log(
      `  - allowedDurations: ${JSON.stringify(modelConfig.allowedDurations)}`
    )
    console.log(
      `  - extraParams: ${JSON.stringify(modelConfig.extraParams ?? {})}`
    )
    console.log(
      `  - imageParam: ${modelConfig.imageParam ?? "image"}`
    )
    console.log(
      `  - supportsEndFrame: ${modelConfig.supportsEndFrame ?? false}`
    )
    console.log(
      `[KIE.ai] ==============================================`
    )

    // A start frame (or end frame) together with character references is not
    // supported on Gemini Omni: the routes 400 this combination first; this is
    // the backstop for callers that bypass them (worker / orchestrator payloads)
    // — and it sits BEFORE the frame download so nothing is fetched for a doomed
    // request. Never drop one silently.
    if (isGeminiOmniProvider(provider) && (imageUrl || endFrameUrl) && (options?.characterReferences ?? []).length > 0) {
      throw createSanitizedError(
        `Gemini Omni (${provider}): character references cannot be combined with a start or end frame`,
        "Video generation",
      )
    }

    // Grok Imagine Video 1.5 — bespoke builder (grok-video-15.ts): explicit
    // allow-list body, integer duration, frames on their own fields. Placed
    // BEFORE the frame normalization below and handed the RAW frames: the
    // builder recognises one picture wired as both ends (a loop) by its URL,
    // and the runner normalizes each distinct image once after the build.
    if (isGrokVideo15Provider(provider)) {
      return runGrokVideo15(
        modelConfig,
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        imageUrl,
        endFrameUrl,
        options,
        reconcileOpts,
        `Grok Imagine Video 1.5 (${provider})`,
      )
    }

    // Kling 3 Omni — bespoke builder (kling3-omni.ts), handed the RAW frames: the
    // runner refuses pictures no endpoint takes together before fetching any of
    // them, then prepares each one under the model's own limits.
    if (isKling3OmniProvider(provider)) {
      return runKling3Omni(effectivePrompt, duration, options?.aspectRatio, imageUrl, endFrameUrl, options, reconcileOpts)
    }

    // Normalize input frames before handing them to KIE — see ensureImageForProvider.
    // The Hailuo/MiniMax backend returns "internal error" on large RGBA PNGs even
    // though its docs only list a 10MB cap, so re-encode those to JPEG; cap every
    // i2v input at 2048px regardless. VEO and Runway-KIE go straight through (own
    // endpoints, and they reference `imageUrl`/`endFrameUrl` directly below).
    let effectiveImageUrl = imageUrl
    let effectiveEndFrameUrl = endFrameUrl
    const usesRawImageUrls = isVeoProvider(provider) || provider === "runway-kie"
    // Hoisted so the reference-image merge below can reuse the SAME constraints —
    // a raw, oversize/RGBA reference image otherwise bypasses normalization and
    // triggers an upstream 400/500 on multi-reference i2v (grok-i2v, happyhorse-ref2v).
    const i2vConstraints: ImageConstraints = { context: "Video generation", maxDimension: 2048 }
    if (provider === "pixverse-v7") {
      const fusion = options?.referenceImageUrls?.length || options?.referenceVideoUrls?.length || options?.referenceAudioUrls?.length
      i2vConstraints.maxDimension = fusion ? 4096 : 10000
      i2vConstraints.maxBytes = (fusion ? 10 : 20) * 1024 * 1024
    }
    if (provider === "wan-i2v") i2vConstraints.minDimension = 256
    // HappyHorse 1.1 documented input floors — reject early with a clear message
    // instead of an opaque KIE 422: i2v needs both dims ≥300px AND aspect within
    // 1:2.5–2.5:1; ref2v needs the shortest side ≥400px.
    if (provider === "happyhorse-i2v") {
      i2vConstraints.minDimension = 300
      i2vConstraints.minAspectRatio = 0.4
      i2vConstraints.maxAspectRatio = 2.5
    }
    if (provider === "happyhorse-ref2v") i2vConstraints.minDimension = 400
    // Wan 3.0 documented input contract (HappyWan documents the same): each
    // side [240, 8000] px, aspect ratio ≤ 8:1 (the 2048px cap above already
    // satisfies the upper side bound, and the module-level 10MB byte cap is
    // stricter than Wan's 20MB and HappyWan's 30MB).
    if (speaksWan3Request(provider)) {
      i2vConstraints.minDimension = 240
      i2vConstraints.minAspectRatio = 0.125
      i2vConstraints.maxAspectRatio = 8
    }
    // MiniMax H3 documented input floors — reject early with a clear message
    // instead of an opaque KIE 422: sides 256-5760px, aspect within 0.4-2.5
    // (the 2048px cap already satisfies the upper side bound).
    if (isMinimaxH3Provider(provider)) {
      i2vConstraints.minDimension = 256
      i2vConstraints.minAspectRatio = 0.4
      i2vConstraints.maxAspectRatio = 2.5
    }
    if (modelConfig.model.startsWith("hailuo/")) i2vConstraints.forceJpeg = true
    if (!usesRawImageUrls) {
      const [normImage, normEnd] = await Promise.all([
        imageUrl ? ensureImageForProvider(imageUrl, provider, { ...i2vConstraints, inputLabel: "start frame" }) : imageUrl,
        endFrameUrl ? ensureImageForProvider(endFrameUrl, provider, { ...i2vConstraints, inputLabel: "end frame" }) : endFrameUrl,
      ])
      effectiveImageUrl = normImage
      effectiveEndFrameUrl = normEnd
    }

    // Kling 3.0 uses the unified createTask/getTaskDetail endpoints
    if (provider === "kling-3.0") {
      const imageUrls = (effectiveEndFrameUrl && !options?.multiShots)
        ? [effectiveImageUrl!, effectiveEndFrameUrl]
        : [effectiveImageUrl!]
      return runKling3(
        modelConfig,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio ?? "16:9",
        options,
        imageUrls,
        reconcileOpts,
      )
    }

    // VEO 3.1 uses a special API endpoint
    if (isVeoProvider(provider)) {
      let imageUrls: string[]
      let veoGenerationType = options?.generationType
      let veoPrompt = effectivePrompt ?? "smooth cinematic motion"
      // How many reference INGREDIENTS this VEO SKU can carry, read from the
      // catalog-bound map rather than the hard-coded 3 this branch used to
      // assume. 0 (absent from the map) means the SKU has no
      // reference-to-video mode at all: KIE serves REFERENCE_2_VIDEO on Fast
      // and Lite only and answers Quality with "Reference to video only
      // supports the Veo Fast model and Veo Lite model." — a 422 AFTER the
      // credits are reserved. Reading the declared capacity here (rather than
      // trusting the caller) is what makes that unreachable from EVERY entry
      // point: the editor dims the handle, but the orchestrator, the REST API
      // and an imported workflow all hand `referenceImageUrls` straight
      // through, and this is the only thing between them and the provider.
      const veoRefSlots = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 0
      const veoRefsRequested = options?.referenceImageUrls?.filter(Boolean).length ?? 0
      if (veoRefsRequested > 0 && veoRefSlots === 0) {
        console.log(
          `[KIE.ai] VEO ${provider}: ${veoRefsRequested} reference image(s) ignored — this SKU has no reference-to-video mode (Fast/Lite only); running plain frame mode`,
        )
        // Never send the flag without ingredients: a REFERENCE_2_VIDEO call
        // carrying frame URLs is the 422 this guard exists to prevent.
        if (veoGenerationType === "REFERENCE_2_VIDEO") veoGenerationType = undefined
      }
      // A picture is an entry with something in it: an entry that is only
      // whitespace takes no seat, the same reading as the counting rule
      // (`videoRunReferenceInputsOf`, `@nodaro/shared/models`).
      const veoRefUrls = (options?.referenceImageUrls ?? []).filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      if (veoRefSlots > 0 && veoRefUrls.length > 0 && (options?.generationType === "REFERENCE_2_VIDEO" || !imageUrl)) {
        // Reference mode with the pictures alone: no anchor prepend, no
        // binding. Either the caller declared it (the t2v-style explicit
        // path), or the call carries pictures and NO start frame, whatever
        // mode it names: a start frame the dispatch step delivered as a
        // reference (`frameDelivery: "reference"`, lib/video-frame-dispatch.ts)
        // arrives this way, already among the pictures and named in the
        // prompt. There is no frame to send, so frame mode would send a list
        // holding an empty seat; and the length below must be the reference
        // run's, the one counted for a run with pictures.
        imageUrls = veoRefUrls.slice(0, veoRefSlots)
        veoGenerationType = "REFERENCE_2_VIDEO"
      } else if (veoRefSlots > 0 && imageUrl && veoRefUrls.length > 0) {
        // ANCHORED CALL WITH IDENTITY REFS: VEO's single ≤3 imageUrls array
        // makes frames and reference ingredients mutually exclusive, so the
        // resolver flips the call to REFERENCE_2_VIDEO under the platform
        // frame-slot convention — the caller's refs first (their @image_N),
        // the start and end frame after them, prose-bound as the opening /
        // closing frame (requested rather than pixel-guaranteed, the same
        // accepted trade as seedance-2's reference mode). At the 3-seat cap
        // the frames are kept and trailing refs drop.
        const resolved = resolveVeoI2vInputs({
          prompt: effectivePrompt,
          firstFrameUrl: imageUrl,
          ...(endFrameUrl ? { endFrameUrl } : {}),
          refImageUrls: veoRefUrls,
        })
        imageUrls = resolved.imageUrls
        veoGenerationType = resolved.generationType
        if (resolved.promptSuffix) veoPrompt = `${veoPrompt}\n\n${resolved.promptSuffix}`
        if (resolved.droppedRefImages > 0) {
          console.log(`[KIE.ai] VEO ${provider}: dropped ${resolved.droppedRefImages} trailing reference image(s) to keep the frames within the 3-ingredient cap`)
        }
      } else {
        // Frames only. Never a list with an empty seat: a call with no start
        // frame sends the frames it has.
        imageUrls = [imageUrl, endFrameUrl].filter((u): u is string => typeof u === "string" && u.length > 0)
        // Nothing to send at all is refused here, as a failed run: this lane
        // has no picture, and it must not turn into a text-to-video run.
        if (imageUrls.length === 0) {
          throw createSanitizedError(`VEO ${provider}: the image-to-video lane was given no start frame, end frame or reference image`, "Video generation")
        }
      }
      // AFTER the resolver above, deliberately: `resolveVeoI2vInputs` can FLIP
      // an anchored call to REFERENCE_2_VIDEO, and it is the wire mode actually
      // sent — not the caller's request — that decides the legal duration.
      const snappedDuration = veoDurationFor(provider, veoGenerationType, duration, modelConfig.allowedDurations)
      const veoResult = await runVeoTask(
        modelConfig.model,
        veoPrompt,
        imageUrls,
        {
          aspectRatio: options?.aspectRatio,
          seed: options?.seed,
          generationType: veoGenerationType,
          resolution: options?.resolution,
          enableTranslation: options?.enableTranslation,
          duration: snappedDuration,
        },
        { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions({ resolution: options?.resolution, duration: snappedDuration }) } },
      )

      const videoUrl =
        veoResult.resultJson.resultUrls?.[0] ?? veoResult.resultJson.videoUrl
      if (!videoUrl) {
        throw createSanitizedError(
          "VEO video task succeeded but no URL found",
          "Video generation"
        )
      }

      const veoRecorded = kieRecordedCost(veoResult.rawRecordInfo, modelConfig.cost, "list_price")
      console.log(
        `[KIE.ai] VEO Video completed: ${videoUrl} (cost: $${veoRecorded.cost.toFixed(4)}, ${veoRecorded.costBasis})`
      )
      return {
        url: videoUrl,
        ...veoRecorded,
        kieTaskId: veoResult.taskId,
        seed: veoResult.seed,
        fallbackFlag: veoResult.fallbackFlag,
        providerMs: veoResult.providerMs,
      }
    }

    // Runway KIE uses a special API endpoint
    if (provider === "runway-kie") {
      const snapped = duration
        ? snapToAllowedDuration(duration, modelConfig.allowedDurations ?? [])
        : 5
      const runwayInput: Record<string, unknown> = {
        ...(modelConfig.extraParams ?? {}),
        prompt: effectivePrompt ?? "smooth cinematic motion",
        duration: snapped,
        imageUrl,
      }
      const { resultJson, taskId: runwayTaskId } = await runRunwayTask(runwayInput, RUNWAY_GENERATE_SEND, { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(runwayInput) } })
      const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!videoUrl) {
        throw createSanitizedError(
          "Runway video task succeeded but no URL found",
          "Video generation"
        )
      }
      console.log(
        `[KIE.ai] Runway Video completed: ${videoUrl} (cost: $${modelConfig.cost.toFixed(4)})`
      )
      return { url: videoUrl, cost: modelConfig.cost, costBasis: "list_price", kieTaskId: runwayTaskId }
    }

    // Gemini Omni Flash 1.2 — its own request builder (gemini-omni-12.ts). MUST
    // stay above the family branch below, which sends 1.1's wire.
    if (isGeminiOmniPerSecondProvider(provider)) {
      return runGeminiOmni12(
        modelConfig,
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        effectiveEndFrameUrl,
        options,
        reconcileOpts,
        `Gemini Omni 1.2 (${provider})`,
      )
    }

    // Gemini Omni family (pro + flash) — multimodal input + native audio.
    // imageToVideo has no top-level aspectRatio param (unlike textToVideo);
    // read from options only. Family-keyed, never a literal id: every branch
    // below is model-agnostic and each SKU's own KIE id, resolution list,
    // aspect list, input quota and tier cost are looked up per model.
    if (isGeminiOmniProvider(provider)) {
      // With a start frame the references are cut to the model's input quota
      // (`resolveGeminiOmniI2vInputs` keeps the first ones); without one the
      // list goes whole and `runGeminiOmni` refuses it over the quota, so it is
      // never cut here.
      options = await normalizeReferenceImages(
        provider,
        options,
        effectiveImageUrl ? (VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? "all") : "all",
      )
      // With a start frame, the list is OURS to describe and budget
      // (resolveGeminiOmniI2vInputs): image 1 is bound as the opening frame
      // and the rest as identity references — a multimodal model treats an
      // unbound image list as loose context, which rendered a different cast
      // per keyframes part with the refs attached (recast, 2026-08-14) — and
      // trailing refs drop to fit KIE's 7-input quota instead of tripping
      // runGeminiOmni's hard reject (that reject stays as the backstop for
      // the caller-assembled textToVideo list).
      if (effectiveImageUrl) {
        const resolved = resolveGeminiOmniI2vInputs({
          prompt: effectivePrompt,
          firstFrameUrl: effectiveImageUrl,
          refImageUrls: options?.referenceImageUrls,
          videoConnected: (options?.referenceVideoUrls ?? []).length > 0,
          // Budget against THIS SKU's own input quota (both are 7 today).
          provider,
        })
        if (resolved.droppedRefImages > 0) {
          console.log(
            `[KIE.ai] Gemini Omni (${provider}): dropped ${resolved.droppedRefImages} trailing reference image(s) to fit the input quota`,
          )
        }
        const basePrompt = effectivePrompt ?? "smooth cinematic motion"
        return runGeminiOmni(
          modelConfig,
          provider,
          resolved.promptSuffix ? `${basePrompt}\n\n${resolved.promptSuffix}` : basePrompt,
          duration,
          options?.aspectRatio,
          resolved.imageUrls,
          options,
          reconcileOpts,
          `Gemini Omni (${provider})`,
        )
      }
      const imageUrls = (options?.referenceImageUrls ?? []).filter((u): u is string => !!u)
      return runGeminiOmni(
        modelConfig,
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio,
        imageUrls,
        options,
        reconcileOpts,
        `Gemini Omni (${provider})`,
      )
    }

    // Wan 3.0 family and HappyWan — bespoke builder (integer duration, uppercase
    // resolution, `audio` lever, frames-vs-references assembly). MUST stay above
    // the generic createTask path: that path would send `duration: "5"` and a
    // lowercase resolution, both of which the Wan schema rejects.
    if (speaksWan3Request(provider)) {
      options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      return runWan3(
        modelConfig,
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        effectiveEndFrameUrl,
        options,
        reconcileOpts,
        `Wan 3 (${provider})`,
      )
    }

    // Kling 4.0 — bespoke builder (kling4.ts): explicit allow-list bodies,
    // integer duration, Kling's own material names. Frames are passed RAW: the
    // runner normalizes every image after the build. MUST stay above the
    // generic createTask path.
    if (provider === "kling-4-5-preview") return runKling45(modelConfig.model, effectivePrompt ?? "", duration, options?.aspectRatio, imageUrl, endFrameUrl, options, reconcileOpts)
    if (isKling4RunnerProvider(provider)) {
      return runKling4(
        modelConfig,
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio,
        imageUrl,
        endFrameUrl,
        options,
        reconcileOpts,
        `Kling 4.0 (${provider})`,
      )
    }

    // Vidu Q4 — bespoke builder (two endpoints by inputs, integer duration,
    // `audio` lever, no aspect ratio on the frame body). MUST stay above the
    // generic createTask path, which would spread extraParams and send a string
    // duration into an additionalProperties:false schema. The end frame has no
    // home on either endpoint (the catalog declares no end-frame, so the editor
    // offers none) and is not forwarded.
    if (isViduQ4Provider(provider)) {
      if (effectiveEndFrameUrl) {
        console.log(`[KIE.ai] Vidu Q4: end frame ignored — neither Vidu Q4 endpoint accepts one`)
      }
      options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      return runViduQ4(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        options,
        reconcileOpts,
        `Vidu Q4 (${provider})`,
      )
    }

    if (provider === "pixverse-v7") {
      return runPixverseV7(effectivePrompt ?? "", duration, options?.aspectRatio, effectiveImageUrl, options, reconcileOpts)
    }

    // PixVerse V6 Max — bespoke builder (pixverse-v6-max.ts): an allow-listed
    // body with an integer duration, `quality` and the audio switch. MUST stay
    // above the generic createTask path, which would spread extraParams and send
    // a string duration. The start frame is the one normalized above; neither
    // endpoint takes an end frame (the catalog declares none, so the editor
    // offers none), so it is not forwarded. With no start frame the run takes
    // the text-to-video endpoint under the t2v config.
    if (isPixverseV6MaxProvider(provider)) {
      if (effectiveEndFrameUrl) {
        console.log(`[KIE.ai] PixVerse V6 Max: end frame ignored — neither endpoint accepts one`)
      }
      return runPixverseV6Max(
        effectiveImageUrl ? modelConfig : (KIE_TEXT_TO_VIDEO_MODELS[provider] ?? modelConfig),
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        options,
        reconcileOpts,
        `PixVerse V6 Max (${provider})`,
      )
    }

    // LTX 2.5 — bespoke builder (ltx-2-5.ts): an allow-listed body with an
    // integer duration, the resolution and the frame rate. MUST stay above the
    // generic createTask path. The start frame is the one normalized above;
    // neither endpoint takes an end frame (the catalog declares none, so the
    // editor offers none), so it is not forwarded. With no start frame the run
    // takes the text-to-video endpoint under the t2v config.
    if (isLtx25Provider(provider)) {
      if (effectiveEndFrameUrl) {
        console.log(`[KIE.ai] LTX 2.5: end frame ignored — neither endpoint accepts one`)
      }
      return runLtx25(
        effectiveImageUrl ? modelConfig : (KIE_TEXT_TO_VIDEO_MODELS[provider] ?? modelConfig),
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        options,
        reconcileOpts,
        `LTX 2.5 (${provider})`,
      )
    }

    // MAGI-2 — bespoke builder (magi-2.ts): three task models picked by what is
    // wired, explicit allow-list bodies with an integer duration. MUST stay above
    // the generic createTask path. The frames are the ones normalized above; a
    // run with neither frame nor reference takes the text-to-video config.
    if (isMagi2Provider(provider)) {
      return runMagi2(
        effectiveImageUrl || effectiveEndFrameUrl ? modelConfig : (KIE_TEXT_TO_VIDEO_MODELS[provider] ?? modelConfig),
        provider,
        effectivePrompt,
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        effectiveEndFrameUrl,
        options,
        reconcileOpts,
        `MAGI-2 (${provider})`,
      )
    }

    // Muse Video 2.0 — bespoke builder (muse-video-2.ts): one task model, the
    // start frame a reference image named as the opening frame. MUST stay above
    // the generic createTask path. A run with no frame takes the text-to-video config.
    if (isMuseVideo2Provider(provider)) {
      return runMuseVideo2(
        effectiveImageUrl ? modelConfig : (KIE_TEXT_TO_VIDEO_MODELS[provider] ?? modelConfig),
        provider,
        effectivePrompt,
        duration,
        options?.aspectRatio,
        effectiveImageUrl,
        effectiveEndFrameUrl,
        options,
        reconcileOpts,
        `Muse Video 2.0 (${provider})`,
      )
    }

    // Standard createTask endpoint for other providers
    const input: Record<string, unknown> = {
      ...(modelConfig.extraParams ?? {}),
      prompt: effectivePrompt ?? "smooth cinematic motion",
    }

    // Handle image parameter - different models use different param names
    const imageParamName = modelConfig.imageParam ?? "image"
    console.log(
      `[KIE.ai] Using image parameter: ${imageParamName}`
    )

    // Only set the image param when we actually have a start frame URL.
    // Seedance 2 reference-only mode omits first_frame_url intentionally.
    if (effectiveImageUrl) {
      if (imageParamName === "image_urls" || imageParamName === "input_urls" || imageParamName === "reference_image") {
        // Array format for kling, grok, seedance, wan-i2v, happyhorse-i2v, happyhorse-ref2v
        input[imageParamName] = [effectiveImageUrl]
      } else {
        // Single URL format for hailuo, kling-turbo, bytedance, wan-turbo, kling-master, wan-2.7-i2v
        input[imageParamName] = effectiveImageUrl
      }
    }

    // Merge reference images for models that support multi-image input. Normalize
    // each ref through the SAME i2v constraints as the primary frame (2048px cap,
    // JPEG re-encode for the hailuo family) — otherwise a raw oversize/RGBA ref
    // reaches KIE unprocessed and 400/500s on a common multi-reference path. VEO/
    // runway-kie reference raw URLs via their own endpoints (mirrors the start frame).
    if (modelConfig.maxRefImages && options?.referenceImageUrls?.length) {
      // Only the first `maxRefImages` can be kept (placeFramesAfterReferences
      // below keeps the first ones), so the ones past it are never downloaded
      // (decided 2026-12-09).
      const fetched = options.referenceImageUrls.slice(0, modelConfig.maxRefImages)
      if (!usesRawImageUrls && fetched.length < options.referenceImageUrls.length) {
        console.log(`[KIE.ai] ${provider}: ${options.referenceImageUrls.length - fetched.length} reference image(s) past the ${modelConfig.maxRefImages}-image cap not fetched`)
      }
      const refs = usesRawImageUrls
        ? options.referenceImageUrls
        : await Promise.all(
            fetched.map((u, i) => ensureImageForProvider(u, provider, { ...i2vConstraints, inputLabel: `reference image #${i + 1}` })),
          )
      // Platform frame-slot convention (a maxRefImages model carries frame and
      // references in ONE list): the caller's refs first (their image token N
      // is their Nth reference), the start frame after them, bound in the
      // provider's OWN syntax (Grok `@image(n)`, HappyHorse `[Image N]`); at
      // the cap the frame is kept and trailing refs drop. A bare list (refs
      // without a frame) is the caller's to describe and stays unbound.
      const placed = placeFramesAfterReferences({
        prompt: typeof input.prompt === "string" ? input.prompt : undefined,
        firstFrameUrl: effectiveImageUrl,
        refImageUrls: refs,
        imageCap: modelConfig.maxRefImages,
        syntax: videoProviderReferenceSyntax(provider),
        bindIdentities: true,
      })
      input[imageParamName] = placed.imageUrls
      if (placed.droppedRefImages > 0) {
        console.log(`[KIE.ai] ${provider}: dropped ${placed.droppedRefImages} trailing reference image(s) to keep the start frame within the ${modelConfig.maxRefImages}-image cap`)
      }
      if (placed.promptSuffix) {
        const base = typeof input.prompt === "string" ? input.prompt : ""
        input.prompt = base ? `${base}\n\n${placed.promptSuffix}` : placed.promptSuffix
      }
    }

    // Override duration if provided. Auto (-1) is not a length to snap: a
    // provider that takes it gets KIE's own sentinel, any other provider keeps
    // its render default (the snap would otherwise turn -1 into the SHORTEST
    // allowed clip).
    if (isAutoVideoDuration(duration)) {
      if (supportsAutoVideoDuration(provider)) input.duration = VIDEO_DURATION_AUTO
    } else if (duration) {
      const snapped = snapToAllowedDuration(duration, modelConfig.allowedDurations ?? [])
      if (snapped !== duration) {
        console.log(`[KIE.ai] Duration ${duration}s not allowed, snapped to ${snapped}s (allowed: ${JSON.stringify(modelConfig.allowedDurations)})`)
      }
      input.duration = String(snapped)
    }

    if (effectiveEndFrameUrl) {
      if (isSeedance2Provider(provider) || isMinimaxH3Provider(provider) || provider === "wan-2.7-i2v") {
        input.last_frame_url = effectiveEndFrameUrl
      } else if (provider === "kling-turbo") {
        input.tail_image_url = effectiveEndFrameUrl
      } else if (provider === "minimax" || provider === "hailuo-standard" || provider === "bytedance-lite") {
        input.end_image_url = effectiveEndFrameUrl
      } else {
        input.end_frame = effectiveEndFrameUrl
      }
    }

    // Native audio toggle — map the model-agnostic intent onto whichever field
    // THIS model reads (Kling: `sound`, Seedance/Seedance-2: `generate_audio`),
    // via the VIDEO_AUDIO_CAPABILITY table. Single dispatch point so the toggle
    // is never silently dropped on a model whose lever isn't `sound`.
    applyVideoAudioToggle(input, provider, options)
    // Native negative_prompt for providers in NATIVE_NEGATIVE_VIDEO_PROVIDERS
    // (Kling family / Wan family). For everyone else the negative was already
    // injected into `effectivePrompt` above as "Avoid: …", so we don't send
    // a native field they'd ignore.
    if (nativeNegativePrompt) {
      input.negative_prompt = nativeNegativePrompt
    }
    if (options?.cfgScale !== undefined) {
      input.cfg_scale = options.cfgScale
    }

    // Resolution override for models that ACTUALLY declare the lever (or whose
    // params adapter reads input.resolution — RESOLUTION_CONSUMING_PARAM_ADAPTERS).
    // A SKU with neither must not receive the key at all: KIE keys its market
    // operation by (model, resolution, duration) and answers "Operation not
    // found" for an unregistered triple (app-reports 11.3). This site also gains
    // the `!isSeedance2Provider` exclusion the t2v site already had — inert in
    // practice, since applySeedance2Params re-sets the value from
    // options.resolution a few lines below.
    if (options?.resolution && !isSeedance2Provider(provider) && kieModelAcceptsResolution(provider, modelConfig)) {
      input.resolution = options.resolution
    }

    // Hailuo 2.3, 2.3 Pro, 02 Standard: the length and resolution the run is
    // priced at, both always named (KIE requires them).
    const hailuoClip = isHailuoSizedProvider(provider) ? hailuoRender(provider, { resolution: options?.resolution, duration }) : undefined
    if (hailuoClip) {
      input.resolution = hailuoClip.resolution
      input.duration = String(hailuoClip.durationSec)
    }

    // Seedance v1: the length and resolution its credit identifier priced.
    if (isSeedanceV1Provider(provider)) Object.assign(input, seedanceV1Levers(provider, "image-to-video", duration, options?.resolution))

    // Grok Imagine renders the size its price is read from, named or not.
    if (provider === "grok-i2v") {
      input.resolution = grokImagineResolution("image-to-video", options?.resolution)
    }
    // Wan 2.6 and Wan Turbo send the run they are charged for, whatever was left out.
    const wan = wanRun(provider, "image-to-video", { duration, resolution: options?.resolution })
    if (wan) applyWanRun(input, provider, wan)

    // Grok I2V mode (fun/normal/spicy)
    if (options?.grokMode && provider === "grok-i2v") {
      input.mode = options.grokMode
    }

    // Seed for deterministic generation (Wan Turbo, Bytedance Lite/Pro).
    // Skipped for models whose schema rejects unknown params (omitSeed) —
    // e.g. HappyHorse 1.1 dropped seed with additionalProperties: false.
    if (!modelConfig.omitSeed && options?.seed !== undefined && options.seed >= 0) {
      input.seed = options.seed
    }

    // Camera fixed / fixed lens
    if (options?.cameraFixed !== undefined) {
      if (provider === "bytedance-lite" || provider === "bytedance-pro") {
        input.camera_fixed = options.cameraFixed
      }
    }

    // HappyHorse 1.1 Ref2V — forward aspect_ratio when it's in the model's
    // catalog set (previously dropped silently and KIE always rendered 16:9).
    // happyhorse-i2v deliberately gets nothing: its schema has no aspect_ratio
    // (inferred from the input image) and rejects unknown params.
    if (provider === "happyhorse-ref2v" && options?.aspectRatio && HAPPYHORSE_REF2V_ASPECT_RATIOS.has(options.aspectRatio)) {
      input.aspect_ratio = options.aspectRatio
    }

    // Each re-encoded reference video's source, for a routed send that must fit one to the route.
    let referenceVideoSources: ReadonlyMap<string, string> | undefined
    if (isSeedance2Provider(provider)) {
      // Size-normalize the user's reference images (2048px cap + Hailuo JPEG
      // re-encode) BEFORE the resolver assembles reference_image_urls — the
      // resolver/applySeedance2Params is synchronous, so this async step runs
      // here. The frame URLs the resolver moves into the pool are already
      // processed (effectiveImageUrl/effectiveEndFrameUrl), so they're not
      // touched again.
      const seedance2Options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      applySeedance2Params(input, seedance2Options, provider)
      // Reference videos go re-encoded, never as the file they came in.
      referenceVideoSources = await reencodeSeedanceReferenceVideos(input, provider)
      await convertSeedanceReferenceAudio(input, provider)
    }

    if (isMinimaxH3Provider(provider)) {
      // Same 2048px-cap normalization pipeline as Seedance 2 (the frames were
      // already processed into effectiveImageUrl/effectiveEndFrameUrl above).
      const h3Options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      applyMinimaxH3Params(input, h3Options)
    }

    // Wan Turbo specific params
    if (provider === "wan-turbo") {
      if (options?.acceleration !== undefined) {
        input.acceleration = options.acceleration
      }
      if (options?.enablePromptExpansion !== undefined) {
        input.enable_prompt_expansion = options.enablePromptExpansion
      }
    }

    // Hailuo prompt_optimizer
    if (options?.promptOptimizer !== undefined && (provider === "hailuo-standard" || provider === "minimax")) {
      input.prompt_optimizer = options.promptOptimizer
    }

    // Wan 2.7: the size and length its credit identifier is priced at, always sent.
    if (isWan27VideoProvider(provider)) applyWan27VideoParams(input, options?.resolution)

    console.log(
      `[KIE.ai] Final input:`,
      JSON.stringify(input, null, 2)
    )

    // MiniMax H3 exposes one KIE model per input mode — swap the task model
    // to the reference-to-video endpoint when the resolver produced refs.
    const taskModel = isMinimaxH3Provider(provider)
      ? minimaxH3TaskModel(modelConfig.model, input)
      : modelConfig.model
    // A plugin's alternate route may run this prepared request instead
    // (lib/alternate-route.ts); else it is sent here as `route.body`.
    warnIfRouteContextMissing(provider, reconcileOpts)
    const route = await takeRoute({ provider, taskModel, body: input, reconcileOpts, referenceVideoSources })
    if ("result" in route) return route.result
    const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
    const { resultJson, rawRecordInfo, taskId: kieTaskId, providerMs, sentInput } =
      await runVideoTaskWithSeedanceEditRetry(provider, taskModel, sendBody, options, reconcileOpts, afterRouteSend(route, KIE_VIDEO_SEND))

    const videoUrl =
      resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!videoUrl) {
      throw createSanitizedError(
        "video task succeeded but no URL found",
        "Video generation"
      )
    }

    const i2vCost = recordedGenericVideoCost(rawRecordInfo, modelConfig.cost, provider, sentInput)
    console.log(
      `[KIE.ai] Video completed: ${videoUrl} (cost: $${i2vCost.cost.toFixed(4)}, ${i2vCost.costBasis})`
    )

    // Audit log for standard I2V path
    logCreditAudit({
      modelKey: provider,
      expectedKieCredits: listedClipKieCredits(provider, sentInput) ?? modelConfig.credits,
      modelConfig: { duration: sentInput.duration ?? sentInput.n_frames, sound: sentInput.sound, provider },
      rawResponseSample: rawRecordInfo,
      actualKieCredits: extractCreditFields(rawRecordInfo)?.credits as number | undefined,
      notes: `i2v-standard ${provider}`,
    })

    return { url: videoUrl, ...i2vCost, ...(kieTaskId && { kieTaskId }), ...(providerMs !== undefined && { providerMs }) }
  }

  async textToVideo(
    prompt: string,
    model?: string,
    duration?: number,
    aspectRatio?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const provider = model ?? DEFAULT_VIDEO_PROVIDER
    // Auto (-1) means nothing to a model that does not declare it. Neutralised
    // HERE, once, so every bespoke request builder below (Kling 3.0, Runway,
    // Gemini Omni, Wan 3 …) sees "no duration" and renders its default — a
    // per-builder guard is one a new builder forgets, and an unguarded snap
    // turns -1 into the SHORTEST clip.
    if (isAutoVideoDuration(duration) && !supportsAutoVideoDuration(provider)) duration = undefined
    const modelConfig = KIE_TEXT_TO_VIDEO_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `does not support text-to-video provider: ${provider}`,
        "Video generation"
      )
    }

    // Per-provider negative-prompt routing — see imageToVideo above.
    const { prompt: effectivePromptOrUndefined, nativeNegativePrompt } =
      applyVideoNegativePrompt(prompt, options?.negativePrompt, provider)
    const effectivePrompt = effectivePromptOrUndefined ?? prompt

    console.log(
      `[KIE.ai] Generating text-to-video with provider: ${provider}, model: ${modelConfig.model}`
    )
    console.log(`[KIE.ai] Prompt: "${prompt}"`)
    console.log(
      `[KIE.ai] Duration: ${duration ?? "(default)"}, Aspect ratio: ${aspectRatio ?? "(default)"}`
    )

    // Kling 3.0 uses unified createTask endpoint (no start image for text-to-video)
    if (provider === "kling-3.0") {
      return runKling3(
        modelConfig,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio ?? "16:9",
        options,
        undefined,
        reconcileOpts,
      )
    }

    // VEO 3.1 uses a special API endpoint
    if (isVeoProvider(provider)) {
      // Defensive REFERENCE_2_VIDEO (mirrors the Gemini Omni t2v handler):
      // the unified node dispatches ref-only runs (no start frame) down the
      // t2v path with referenceImageUrls forwarded — pass them as VEO
      // imageUrls with an explicit REFERENCE_2_VIDEO generationType so the
      // refs condition the output (a bare single image would otherwise be
      // misread as an IMAGE_2_VIDEO start frame).
      // Slice to the SKU's DECLARED capacity, not a hard-coded 3: a VEO SKU
      // with no reference-to-video mode (Quality — see the i2v branch) slices
      // to 0, so `veoGenerationType` stays undefined, the run remains a plain
      // t2v instead of a guaranteed 422, and `veoDurationFor` therefore takes
      // its NON-reference branch and honours the requested length.
      const veoRefSlots = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 0
      const veoRefUrls = (options?.referenceImageUrls ?? []).filter((u): u is string => !!u).slice(0, veoRefSlots)
      if (veoRefSlots === 0 && (options?.referenceImageUrls?.filter(Boolean).length ?? 0) > 0) {
        console.log(
          `[KIE.ai] VEO ${provider}: reference image(s) ignored — this SKU has no reference-to-video mode (Fast/Lite only)`,
        )
      }
      const veoGenerationType = veoRefUrls.length > 0 ? "REFERENCE_2_VIDEO" : undefined
      const snappedDuration = veoDurationFor(provider, veoGenerationType, duration, modelConfig.allowedDurations)
      const veoResult = await runVeoTask(
        modelConfig.model,
        effectivePrompt,
        veoRefUrls.length > 0 ? veoRefUrls : undefined,
        {
          aspectRatio: aspectRatio ?? options?.aspectRatio,
          seed: options?.seed,
          ...(veoGenerationType ? { generationType: veoGenerationType } : {}),
          resolution: options?.resolution,
          enableTranslation: options?.enableTranslation,
          duration: snappedDuration,
        },
        { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions({ resolution: options?.resolution, duration: snappedDuration }) } },
      )

      const videoUrl =
        veoResult.resultJson.resultUrls?.[0] ?? veoResult.resultJson.videoUrl
      if (!videoUrl) {
        throw createSanitizedError(
          "VEO text-to-video task succeeded but no URL found",
          "Video generation"
        )
      }

      const veoRecorded = kieRecordedCost(veoResult.rawRecordInfo, modelConfig.cost, "list_price")
      console.log(
        `[KIE.ai] VEO Text-to-video completed: ${videoUrl} (cost: $${veoRecorded.cost.toFixed(4)}, ${veoRecorded.costBasis})`
      )
      return {
        url: videoUrl,
        ...veoRecorded,
        kieTaskId: veoResult.taskId,
        seed: veoResult.seed,
        fallbackFlag: veoResult.fallbackFlag,
        providerMs: veoResult.providerMs,
      }
    }

    // Runway KIE uses a special API endpoint
    if (provider === "runway-kie") {
      const snapped = duration
        ? snapToAllowedDuration(duration, modelConfig.allowedDurations ?? [])
        : 5
      const runwayInput: Record<string, unknown> = {
        ...(modelConfig.extraParams ?? {}),
        prompt: effectivePrompt,
        duration: snapped,
        ...(aspectRatio && { aspectRatio }),
      }
      const { resultJson, taskId: runwayTaskId } = await runRunwayTask(runwayInput, RUNWAY_GENERATE_SEND, { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(runwayInput) } })
      const videoUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!videoUrl) {
        throw createSanitizedError(
          "Runway text-to-video task succeeded but no URL found",
          "Video generation"
        )
      }
      console.log(
        `[KIE.ai] Runway Text-to-video completed: ${videoUrl} (cost: $${modelConfig.cost.toFixed(4)})`
      )
      return { url: videoUrl, cost: modelConfig.cost, costBasis: "list_price", kieTaskId: runwayTaskId }
    }

    // Gemini Omni Flash 1.2 — same request builder as its image lane. MUST stay
    // above the family branch below, which sends 1.1's wire.
    if (isGeminiOmniPerSecondProvider(provider)) {
      return runGeminiOmni12(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        undefined,
        options,
        reconcileOpts,
        `Gemini Omni 1.2 t2v (${provider})`,
      )
    }

    // Gemini Omni family (pro + flash) — text-to-video (defensive V2V/I2V if
    // refs present). Family-keyed so a sibling SKU inherits the whole branch.
    if (isGeminiOmniProvider(provider)) {
      // The caller-assembled list goes whole: `runGeminiOmni` refuses it over
      // the model's input quota, it never keeps the first ones.
      options = await normalizeReferenceImages(provider, options, "all")
      const imageUrls = (options?.referenceImageUrls ?? []).filter((u): u is string => !!u)
      return runGeminiOmni(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        imageUrls,
        options,
        reconcileOpts,
        `Gemini Omni t2v (${provider})`,
      )
    }

    // Kling 4.0 — both endpoints run image-less (reference-to-video with no
    // materials, or with references alone; keyframe-to-video with in-between
    // frames alone or none). Same bespoke runner as the i2v path.
    if (provider === "kling-4-5-preview") return runKling45(modelConfig.model, effectivePrompt ?? "", duration, aspectRatio ?? options?.aspectRatio, undefined, undefined, options, reconcileOpts)
    if (isKling4RunnerProvider(provider)) {
      return runKling4(
        modelConfig,
        provider,
        effectivePrompt ?? "smooth cinematic motion",
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        undefined,
        options,
        reconcileOpts,
        `Kling 4.0 t2v (${provider})`,
      )
    }

    // Wan 3.0 family — bespoke builder, same reasons as the i2v path. Image-less
    // runs (including reference-video-only runs) are dispatched here by the
    // unified Generate Video node, so the resolver picks reference mode when
    // refs are wired and the degenerate no-input mode when they are not.
    // HappyWan speaks the same request (`speaksWan3Request`).
    if (speaksWan3Request(provider)) {
      options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      return runWan3(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        undefined,
        options,
        reconcileOpts,
        `Wan 3 t2v (${provider})`,
      )
    }

    // LTX 2.5 — the same bespoke builder as its image lane, on the
    // text-to-video endpoint (no start frame). MUST stay above the generic
    // createTask path.
    if (isLtx25Provider(provider)) {
      return runLtx25(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        options,
        reconcileOpts,
        `LTX 2.5 t2v (${provider})`,
      )
    }

    // MAGI-2 — the same bespoke builder as its image lane: no frame, so the
    // text-to-video task model, or the reference model when references are
    // wired. MUST stay above the generic createTask path.
    if (isMagi2Provider(provider)) {
      return runMagi2(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        undefined,
        options,
        reconcileOpts,
        `MAGI-2 t2v (${provider})`,
      )
    }

    if (provider === "pixverse-v7") {
      return runPixverseV7(effectivePrompt, duration, aspectRatio ?? options?.aspectRatio, undefined, options, reconcileOpts)
    }

    // Muse Video 2.0 — the same bespoke builder as its image lane, with no frame.
    if (isMuseVideo2Provider(provider)) {
      return runMuseVideo2(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        undefined,
        options,
        reconcileOpts,
        `Muse Video 2.0 t2v (${provider})`,
      )
    }

    // PixVerse V6 Max — the same bespoke builder as its image lane, on the
    // text-to-video endpoint (no start frame). MUST stay above the generic
    // createTask path.
    if (isPixverseV6MaxProvider(provider)) {
      return runPixverseV6Max(
        modelConfig,
        provider,
        effectivePrompt,
        duration,
        aspectRatio ?? options?.aspectRatio,
        undefined,
        options,
        reconcileOpts,
        `PixVerse V6 Max t2v (${provider})`,
      )
    }

    // Standard createTask endpoint for other providers
    const input: Record<string, unknown> = {
      ...(modelConfig.extraParams ?? {}),
      prompt: effectivePrompt,
    }

    // Override duration if provided. Auto (-1) is not a length to snap: a
    // provider that takes it gets KIE's own sentinel, any other provider keeps
    // its render default (the snap would otherwise turn -1 into the SHORTEST
    // allowed clip).
    if (isAutoVideoDuration(duration)) {
      if (supportsAutoVideoDuration(provider)) input.duration = VIDEO_DURATION_AUTO
    } else if (duration) {
      const snapped = snapToAllowedDuration(duration, modelConfig.allowedDurations ?? [])
      if (snapped !== duration) {
        console.log(`[KIE.ai] Duration ${duration}s not allowed, snapped to ${snapped}s (allowed: ${JSON.stringify(modelConfig.allowedDurations)})`)
      }
      input.duration = String(snapped)
    }

    // Override aspect ratio if provided
    if (aspectRatio) {
      const ratioKey = modelConfig.aspectRatioParam ?? "aspect_ratio"
      input[ratioKey] = mapAspectRatio(provider, aspectRatio)
    }

    // Native audio toggle — neutral intent → the model's own field (Kling
    // `sound` / Seedance `generate_audio`) via VIDEO_AUDIO_CAPABILITY. Same
    // single dispatch point the i2v path uses.
    applyVideoAudioToggle(input, provider, options)
    // Native negative_prompt for providers in NATIVE_NEGATIVE_VIDEO_PROVIDERS.
    // Non-native providers got "Avoid: …" injected into `effectivePrompt` above.
    if (nativeNegativePrompt) {
      input.negative_prompt = nativeNegativePrompt
    }
    if (options?.cfgScale !== undefined) {
      input.cfg_scale = options.cfgScale
    }

    // Only override a resolution the SKU actually has (or whose params adapter
    // is waiting for it — see RESOLUTION_CONSUMING_PARAM_ADAPTERS). Seedance
    // handles its own via options.resolution; a model with neither must not
    // receive the key at all, because KIE keys its market operation by
    // (model, resolution, duration) and answers "Operation not found" for an
    // unregistered triple (app-reports 11.3).
    if (options?.resolution && !isSeedance2Provider(provider) && kieModelAcceptsResolution(provider, modelConfig)) {
      input.resolution = options.resolution
    }
    // Wan 2.6 and Wan Turbo send the run they are charged for, whatever was left out.
    const wan = wanRun(provider, "text-to-video", { duration, resolution: options?.resolution })
    if (wan) applyWanRun(input, provider, wan)

    // Seedance v1: the length and resolution its credit identifier priced.
    if (isSeedanceV1Provider(provider)) Object.assign(input, seedanceV1Levers(provider, "text-to-video", duration, options?.resolution))

    // Hailuo 02 Standard from text: the length it is priced at, always named.
    // Its endpoint takes no resolution and renders 768P, the size it is priced at.
    const hailuoClip = isHailuoSizedProvider(provider) ? hailuoRender(provider, { duration, textOnly: true }) : undefined
    if (hailuoClip) input.duration = String(hailuoClip.durationSec)

    // Grok Imagine renders the size its price is read from, named or not.
    if (provider === "grok") {
      input.resolution = grokImagineResolution("text-to-video", options?.resolution)
    }

    // Each re-encoded reference video's source, for a routed send that must fit one to the route.
    let referenceVideoSources: ReadonlyMap<string, string> | undefined
    if (isSeedance2Provider(provider)) {
      // Size-normalize the user's reference images before the resolver runs —
      // same rationale as the i2v path (applySeedance2Params is synchronous).
      const seedance2Options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      applySeedance2Params(input, seedance2Options, provider)
      // Reference videos go re-encoded, never as the file they came in.
      referenceVideoSources = await reencodeSeedanceReferenceVideos(input, provider)
      await convertSeedanceReferenceAudio(input, provider)
    }

    if (isMinimaxH3Provider(provider)) {
      // Same rationale as the i2v path (applyMinimaxH3Params is synchronous;
      // reference images ride the shared 2048px-cap normalization first).
      // With references wired, the task model swaps to reference-to-video.
      const h3Options = await normalizeReferenceImages(provider, options, seedanceRuleImageCap(provider))
      applyMinimaxH3Params(input, h3Options)
    }

    // Wan 2.7: the size and length its credit identifier is priced at, always sent.
    if (isWan27VideoProvider(provider)) applyWan27VideoParams(input, options?.resolution)

    console.log(
      `[KIE.ai] Final input:`,
      JSON.stringify(input, null, 2)
    )

    // MiniMax H3: refs wired into a t2v run swap onto reference-to-video.
    const t2vTaskModel = isMinimaxH3Provider(provider)
      ? minimaxH3TaskModel(modelConfig.model, input)
      : modelConfig.model
    // See the image-to-video path: an alternate route may run it instead.
    warnIfRouteContextMissing(provider, reconcileOpts)
    const route = await takeRoute({ provider, taskModel: t2vTaskModel, body: input, reconcileOpts, referenceVideoSources })
    if ("result" in route) return route.result
    const sendBody: Record<string, unknown> = route.body === input ? input : { ...route.body }
    const { resultJson, taskId: kieTaskId, providerMs, rawRecordInfo, sentInput } =
      await runVideoTaskWithSeedanceEditRetry(provider, t2vTaskModel, sendBody, options, reconcileOpts, afterRouteSend(route, KIE_VIDEO_SEND))

    const videoUrl =
      resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!videoUrl) {
      throw createSanitizedError(
        "text-to-video task succeeded but no URL found",
        "Video generation"
      )
    }

    const t2vCost = recordedGenericVideoCost(rawRecordInfo, modelConfig.cost, provider, sentInput)
    console.log(
      `[KIE.ai] Text-to-video completed: ${videoUrl} (cost: $${t2vCost.cost.toFixed(4)})`
    )

    return { url: videoUrl, ...t2vCost, ...(kieTaskId && { kieTaskId }), ...(providerMs !== undefined && { providerMs }) }
  }

  async videoToVideo(
    videoUrl: string,
    prompt?: string,
    model?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    // No model = a job queued before the default moved off Wan 2.6: this lane
    // has no Seedance entry (a Seedance edit runs as text-to-video).
    const provider = model ?? QUEUED_VIDEO_TO_VIDEO_JOB_PROVIDER
    const modelConfig = KIE_VIDEO_TO_VIDEO_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `does not support video-to-video provider: ${provider}`,
        "Video generation"
      )
    }

    console.log(
      `[KIE.ai] ========== VIDEO-TO-VIDEO GENERATION REQUEST ==========`
    )
    console.log(`[KIE.ai] Provider: ${provider}`)
    console.log(`[KIE.ai] Model: ${modelConfig.model}`)
    console.log(`[KIE.ai] Video URL: ${videoUrl}`)
    console.log(
      `[KIE.ai] Prompt: "${prompt ?? "(default: continue this video smoothly)"}"`
    )
    console.log(
      `[KIE.ai] ==============================================`
    )

    // Per-provider negative-prompt routing — see imageToVideo above.
    const { prompt: promptWithMaybeNegative, nativeNegativePrompt } =
      applyVideoNegativePrompt(prompt, options?.negativePrompt, provider)
    const finalPrompt =
      promptWithMaybeNegative ?? "continue this video with smooth cinematic motion"

    // Runway Aleph uses a special API endpoint
    if (provider === "runway-aleph") {
      const alephInput: Record<string, unknown> = {
        prompt: finalPrompt,
        videoUrl,
      }
      if (options?.aspectRatio) {
        alephInput.aspectRatio = options.aspectRatio
      }
      if (options?.seed !== undefined && options.seed >= 0) {
        alephInput.seed = options.seed
      }
      if (options?.referenceImageUrl) {
        alephInput.referenceImage = options.referenceImageUrl
      }
      const { resultJson, taskId: alephTaskId } = await runAlephTask(alephInput, ALEPH_SEND, { ...reconcileOpts, modelKey: provider })
      const outputUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!outputUrl) {
        throw createSanitizedError(
          "Runway Aleph task succeeded but no URL found",
          "Video generation"
        )
      }
      console.log(
        `[KIE.ai] Runway Aleph completed: ${outputUrl} (cost: $${modelConfig.cost.toFixed(4)})`
      )
      return { url: outputUrl, cost: modelConfig.cost, costBasis: "list_price", kieTaskId: alephTaskId }
    }

    // Luma Modify uses a special API endpoint
    if (provider === "luma-modify") {
      const { resultJson, rawRecordInfo } = await runLumaModifyTask({
        prompt: finalPrompt,
        videoUrl,
      }, LUMA_MODIFY_SEND, { ...reconcileOpts, modelKey: provider })
      const outputUrl = resultJson.resultUrls?.[0]
      if (!outputUrl) {
        throw createSanitizedError(
          "Luma Modify task succeeded but no URL found",
          "Video generation"
        )
      }
      const { cost, costBasis } = kieRecordedCost(rawRecordInfo, modelConfig.cost, "list_price")
      console.log(
        `[KIE.ai] Luma Modify completed: ${outputUrl} (cost: $${cost.toFixed(4)})`
      )
      return { url: outputUrl, cost, costBasis }
    }

    // HappyHorse Video Edit takes ONE video as a string `video_url` ("URL of the
    // input video (one video)" — happyhorse/video-edit schema); only
    // `reference_image` is an array (0–5). Sent as a one-element array, KIE
    // refused every run at createTask: `[422] video_url is required`
    // (prod 2026-10-28).
    if (provider === "happyhorse-edit") {
      const input: Record<string, unknown> = {
        ...(modelConfig.extraParams ?? {}),
        prompt: finalPrompt,
        video_url: videoUrl,
      }
      if (options?.referenceImageUrl) {
        input.reference_image = [options.referenceImageUrl]
      }
      if (options?.resolution) {
        input.resolution = options.resolution
      }
      console.log(`[KIE.ai] HappyHorse Edit input:`, JSON.stringify(input, null, 2))
      const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
        modelConfig.model,
        input,
        KIE_VIDEO_SEND,
        MAX_POLL_ATTEMPTS_VIDEO,
        options?.onProgress,
        { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
      )
      const outputUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!outputUrl) {
        throw createSanitizedError("HappyHorse Edit task succeeded but no URL found", "Video generation")
      }
      const { cost, costBasis } = kieRecordedCost(rawRecordInfo, modelConfig.cost, "list_price")
      console.log(`[KIE.ai] HappyHorse Edit completed: ${outputUrl} (cost: $${cost.toFixed(4)})`)
      return { url: outputUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
    }

    // Wan 2.7 VideoEdit — single video_url string, optional reference_image
    if (provider === "wan-videoedit") {
      const input: Record<string, unknown> = {
        ...(modelConfig.extraParams ?? {}),
        prompt: finalPrompt,
        video_url: videoUrl,
        resolution: normalizeWan27VideoResolution(options?.resolution),
      }
      if (nativeNegativePrompt) input.negative_prompt = nativeNegativePrompt
      if (options?.aspectRatio) input.aspect_ratio = options.aspectRatio
      // 0 = the whole clip, 2-10 = target seconds: read as the run was priced.
      input.duration = wanVideoEditAskedSeconds(options?.videoEditDuration)
      if (options?.audioSetting) input.audio_setting = options.audioSetting
      if (options?.promptExtend !== undefined) input.prompt_extend = options.promptExtend
      if (options?.seed !== undefined && options.seed >= 0) input.seed = options.seed
      if (options?.referenceImageUrl) input.reference_image = options.referenceImageUrl

      console.log(`[KIE.ai] Wan VideoEdit input:`, JSON.stringify(input, null, 2))
      const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
        modelConfig.model,
        input,
        KIE_VIDEO_SEND,
        MAX_POLL_ATTEMPTS_VIDEO,
        options?.onProgress,
        { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
      )
      const outputUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!outputUrl) {
        throw createSanitizedError(
          "Wan VideoEdit task succeeded but no URL found in response",
          "Video generation"
        )
      }
      const seconds = options?.videoToVideoBilledSeconds
      const { cost, costBasis } = kieRecordedCost(
        rawRecordInfo,
        seconds !== undefined ? wan27VideoCostUsd(input.resolution, seconds) : modelConfig.cost,
        seconds !== undefined ? "formula" : "list_price",
      )
      console.log(
        `[KIE.ai] Wan VideoEdit completed: ${outputUrl} (cost: $${cost.toFixed(4)})`
      )
      return { url: outputUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
    }

    // Standard createTask endpoint for Wan V2V providers (Wan 2.6, Wan Flash).
    // Both are reference-to-video: the clip is a reference for its subject and
    // the result is a new clip, not an edit of this one.
    const input: Record<string, unknown> = {
      ...(modelConfig.extraParams ?? {}),
      prompt: finalPrompt,
      video_urls: [videoUrl], // Standard V2V models use video_urls array
    }

    // Wan / Wan Flash send the run they are charged for (`wanRun`): a length,
    // resolution or sound the request left out is stated too.
    const wan = wanRun(provider, "video-to-video", { duration: options?.duration, resolution: options?.resolution, audio: options?.audio })
    if (wan) applyWanRun(input, provider, wan)
    // Wan Flash specific params
    if (provider === "wan-flash") {
      // Always stated: a request that leaves the audio setting out is refused
      // at task creation, so "no audio" is sent as `audio: false`.
      input.audio = wan?.audio === true
      if (options?.multiShots !== undefined) {
        input.multi_shots = options.multiShots
      }
    }

    console.log(
      `[KIE.ai] Final input:`,
      JSON.stringify(input, null, 2)
    )

    const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
      modelConfig.model,
      input,
      KIE_VIDEO_SEND,
      MAX_POLL_ATTEMPTS_VIDEO,
      options?.onProgress,
      { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
    )

    const outputUrl =
      resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!outputUrl) {
      throw createSanitizedError(
        "V2V task succeeded but no URL found",
        "Video generation"
      )
    }

    const { cost, costBasis } = kieRecordedCost(rawRecordInfo, wan ? wanListedCostUsd(wan) : modelConfig.cost, "list_price")
    console.log(
      `[KIE.ai] V2V completed: ${outputUrl} (cost: $${cost.toFixed(4)})`
    )

    return { url: outputUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
  }

  async motionTransfer(
    imageUrl: string,
    videoUrl: string,
    prompt?: string,
    options?: ProviderOptions & {
      characterOrientation?: "image" | "video"
      resolution?: "480p" | "580p" | "720p" | "1080p"
      provider?: string
      backgroundSource?: "input_video" | "input_image"
      negativePrompt?: string
    },
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const provider = options?.provider ?? "kling"
    const modelConfig = KIE_MOTION_TRANSFER_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `Motion transfer model not configured for provider: ${provider}`,
        "Motion transfer"
      )
    }

    // Per-provider negative-prompt routing — Kling 2.6 / 3.0 accept
    // `negative_prompt` natively; Wan Animate Move/Replace doesn't, so the
    // negative gets injected into the prompt as "Avoid: …" instead.
    const { prompt: effectivePrompt, nativeNegativePrompt } =
      applyVideoNegativePrompt(prompt, options?.negativePrompt, provider)

    const characterOrientation =
      options?.characterOrientation ?? "image"
    const resolution = options?.resolution ?? "720p"

    // Auto-convert image format/size if needed (Kling 2.6/3.0: JPEG/PNG only; all: max 10MB)
    const motionConstraints: ImageConstraints = { context: "Motion transfer" }
    // Kling 2.6 motion control rejects WebP (even though Kling 2.6 I2V accepts it)
    if (provider === "kling" || provider === "kling-3.0") {
      motionConstraints.acceptedFormats = JPEG_PNG_ONLY
    }
    if (provider === "kling") {
      motionConstraints.minDimension = 300
      motionConstraints.minAspectRatio = 2 / 5
      motionConstraints.maxAspectRatio = 5 / 2
    }
    const effectiveImageUrl = await ensureImageForProvider(imageUrl, provider, { ...motionConstraints, inputLabel: "character image" })

    console.log(
      `[KIE.ai] ========== MOTION TRANSFER REQUEST ==========`
    )
    console.log(`[KIE.ai] Provider: ${provider}`)
    console.log(`[KIE.ai] Model: ${modelConfig.model}`)
    console.log(
      `[KIE.ai] Image URL (character source): ${effectiveImageUrl}${effectiveImageUrl !== imageUrl ? " (converted)" : ""}`
    )
    console.log(
      `[KIE.ai] Video URL (motion source): ${videoUrl}`
    )
    console.log(`[KIE.ai] Prompt: "${prompt ?? "(none)"}"`)
    console.log(
      `[KIE.ai] Character orientation: ${characterOrientation}`
    )
    console.log(`[KIE.ai] Resolution: ${resolution}`)
    console.log(
      `[KIE.ai] ==============================================`
    )

    // Kling 3.0 Motion Control — uses createTask with mode + character_orientation
    if (provider === "kling-3.0") {
      // Auto-trim video if it exceeds the 30-second motion-transfer limit
      const effectiveVideoUrl = await ensureVideoDuration(videoUrl, MOTION_TRANSFER_MAX_VIDEO_SECONDS)

      // motion-control uses "720p"/"1080p" (same as kling-2.6/motion-control),
      // NOT "std"/"pro" (which is for kling-3.0/video generation)
      const motionMode = resolution === "1080p" ? "1080p" : "720p"

      const input: Record<string, unknown> = {
        input_urls: [effectiveImageUrl],
        video_urls: [effectiveVideoUrl],
        character_orientation: characterOrientation,
        mode: motionMode,
      }

      // Always send background_source explicitly — KIE defaults to input_image if omitted
      input.background_source = options?.backgroundSource ?? "input_video"

      if (effectivePrompt) {
        input.prompt = effectivePrompt
      }
      if (nativeNegativePrompt) {
        input.negative_prompt = nativeNegativePrompt
      }

      console.log(
        `[KIE.ai] Kling 3.0 Motion Transfer Request:`,
        JSON.stringify(input, null, 2)
      )

      // `mode` here is the resolution tier ("720p"/"1080p", a real 20→40 cr/sec
      // lever), NOT the generic `mode` the helper deliberately ignores. Synthesize
      // `{ resolution: mode }` at the call site (mirrors runKling3), so the tier
      // reaches the egress decorator; the body's `video_urls` still surfaces
      // videoInput generically.
      const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
        modelConfig.model,
        input,
        KIE_VIDEO_SEND,
        MAX_POLL_ATTEMPTS_VIDEO,
        options?.onProgress,
        { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions({ ...input, resolution: motionMode }) } },
      )

      const outputUrl =
        resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!outputUrl) {
        throw createSanitizedError(
          "Kling 3.0 Motion transfer task succeeded but no URL found",
          "Motion transfer"
        )
      }

      const { cost, costBasis } = kieRecordedCost(rawRecordInfo, modelConfig.cost, "list_price")
      console.log(
        `[KIE.ai] Kling 3.0 Motion transfer completed: ${outputUrl} (cost: $${cost.toFixed(4)})`
      )

      return { url: outputUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
    }

    // Wan 2.2 Animate (Move/Replace) — standard createTask
    // Input: image_url (string) + video_url (string) + resolution + optional prompt
    if (provider === "wan-animate-move" || provider === "wan-animate-replace") {
      // The size the shared rule runs it at (`motionTransferResolution`, the rule the
      // route, the workflow run and every price read): Move runs at 720p only, so a
      // 480p / 580p job (an older queued one included) is sent at 720p; Replace keeps
      // the size it names. A job naming none is sent at 480p, as before.
      const wanResolution = motionTransferResolution(provider, options?.resolution ?? "480p").resolution
      const input: Record<string, unknown> = {
        image_url: effectiveImageUrl,
        video_url: videoUrl,
        resolution: wanResolution,
      }

      // Wan Animate doesn't accept `negative_prompt` natively — the helper
      // already injected "Avoid: …" into `effectivePrompt`. Send whatever
      // prompt we have (positive + injected negative) so the model can act
      // on it. KIE silently ignores unknown fields, so providers that don't
      // act on `prompt` won't error out.
      if (effectivePrompt) {
        input.prompt = effectivePrompt
      }

      console.log(
        `[KIE.ai] Wan Animate ${provider === "wan-animate-move" ? "Move" : "Replace"} Request:`,
        JSON.stringify(input, null, 2)
      )

      const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
        modelConfig.model,
        input,
        KIE_VIDEO_SEND,
        MAX_POLL_ATTEMPTS_VIDEO,
        options?.onProgress,
        { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
      )

      const outputUrl =
        resultJson.resultUrls?.[0] ?? resultJson.videoUrl
      if (!outputUrl) {
        throw createSanitizedError(
          `Wan Animate task succeeded but no URL found`,
          "Motion transfer"
        )
      }

      const { cost, costBasis } = kieRecordedCost(rawRecordInfo, modelConfig.cost, "list_price")
      console.log(
        `[KIE.ai] Wan Animate completed: ${outputUrl} (cost: $${cost.toFixed(4)})`
      )

      return { url: outputUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
    }

    // Kling 2.6 Motion Control — original behavior
    // NOTE: Field is "mode" not "resolution" per KIE.ai API docs
    // Auto-trim video if it exceeds the 30-second motion-transfer limit
    const effectiveVideoUrl = await ensureVideoDuration(videoUrl, MOTION_TRANSFER_MAX_VIDEO_SECONDS)

    const input: Record<string, unknown> = {
      input_urls: [effectiveImageUrl], // Array of image URLs (character reference)
      video_urls: [effectiveVideoUrl], // Array of video URLs (motion source)
      character_orientation: characterOrientation,
      mode: resolution, // KIE.ai uses "mode" for resolution (720p/1080p)
    }

    // Add optional prompt if provided
    if (effectivePrompt) {
      input.prompt = effectivePrompt
    }
    if (nativeNegativePrompt) {
      input.negative_prompt = nativeNegativePrompt
    }

    console.log(
      `[KIE.ai] Motion Transfer Request:`,
      JSON.stringify(input, null, 2)
    )

    // `input.mode` is the resolution tier ("720p"/"1080p", a real 20→40 cr/sec
    // lever), NOT the generic `mode` the helper ignores. Synthesize
    // `{ resolution }` at the call site (mirrors runKling3) so the tier reaches
    // the decorator; `video_urls` still surfaces videoInput generically.
    const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
      modelConfig.model,
      input,
      KIE_VIDEO_SEND,
      MAX_POLL_ATTEMPTS_VIDEO,
      options?.onProgress,
      { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions({ ...input, resolution }) } },
    )

    const outputUrl =
      resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!outputUrl) {
      throw createSanitizedError(
        "Motion transfer task succeeded but no URL found",
        "Motion transfer"
      )
    }

    const { cost, costBasis } = kieRecordedCost(rawRecordInfo, modelConfig.cost, "list_price")
    console.log(
      `[KIE.ai] Motion transfer completed: ${outputUrl} (cost: $${cost.toFixed(4)})`
    )

    return { url: outputUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
  }

  async lipSync(
    imageUrl: string,
    audioUrl: string,
    prompt?: string,
    model?: string,
    resolution?: string,
    audioDurationSec?: number,
    reconcileOpts?: ReconcileOpts,
    options?: LipSyncOptions,
  ): Promise<ProviderResult> {
    const provider = model ?? "kling-avatar"
    const modelConfig = KIE_LIP_SYNC_MODELS[provider]
    if (!modelConfig) {
      throw createSanitizedError(
        `does not support lip-sync provider: ${provider}`,
        "Lip sync generation"
      )
    }

    console.log(
      `[KIE.ai] Generating lip sync video with ${modelConfig.model}`
    )
    console.log(
      `[KIE.ai] Image: ${imageUrl}, Audio: ${audioUrl}`
    )

    // A model charged per second of its audio at a rate (OmniHuman 2.0): the
    // audio is downloaded once under the byte cap, its decoded length held to
    // the seconds the run was priced at, ALWAYS encoded to MP3 (padded to the
    // minimum when shorter, cut to the maximum when a hair past it), the encode measured and held too,
    // and the model is sent OUR stored encode, never the caller's URL
    // (lip-sync-audio.ts: price and send the same bytes). A model priced by a
    // length bucket arrives with its audio already prepared the same way by
    // the worker (`audioPrepared`). Every other model (or a bucketed job
    // queued unpriced): auto-trim to the provider's upstream cap (300s for
    // kling-avatar(-pro), 15s for infinitalk).
    const rateModel = lipSyncRateModelOf(provider, resolution)
    const prepared = rateModel
      ? await prepareRateLipSyncAudio(audioUrl, rateModel.rate, rateModel.rule, getModel(provider)?.label ?? provider, options?.billedSeconds)
      : undefined
    const effectiveAudioUrl = prepared?.url ?? (options?.audioPrepared ? audioUrl : await ensureAudioDuration(audioUrl, lipSyncAudioCapFor(provider)))
    // After the audio (its refusals are the price check's, and come first),
    // the portrait. One that already fits is sent exactly as given, as before:
    // no download, no re-encode (OmniHuman reads GIF and TIFF, and an animated
    // GIF must not be flattened). Only a portrait under the model's minimum
    // side — measured from its header, as the price check did — goes through
    // the one input step every KIE image takes, to be enlarged to it (rotated
    // upright, metadata stripped, its own format where the model reads it).
    const effectiveImageUrl = rateModel && !rateModel.rule.strictPortrait ? await omnihumanPortraitUrl(imageUrl, provider, rateModel.rule) : imageUrl

    const input = buildLipSyncInput(modelConfig, {
      imageUrl: effectiveImageUrl,
      audioUrl: effectiveAudioUrl,
      prompt,
      // InfiniTalk: the resolution its price row was read by.
      resolution: provider === "infinitalk" ? infinitalkResolution(resolution) : resolution,
      options,
    })

    // Long-audio kling-avatar runs can take "tens of minutes" per KIE's
    // 2026-05-11 upgrade notes — extend the poll budget for those providers.
    // We use the long budget whenever the requested audio exceeds 30s so
    // shorter runs still fail fast.
    const isLongCapableProvider = provider === "kling-avatar" || provider === "kling-avatar-pro" || prepared !== undefined
    const longAudioSec = prepared?.measuredSec ?? audioDurationSec
    const usesLongBudget = isLongCapableProvider && (longAudioSec === undefined || longAudioSec > 30)
    const pollAttempts = usesLongBudget ? MAX_POLL_ATTEMPTS_LIP_SYNC_LONG : MAX_POLL_ATTEMPTS_VIDEO
    if (audioDurationSec !== undefined) {
      console.log(`[KIE.ai] Lip-sync audio duration: ${audioDurationSec.toFixed(1)}s, poll budget: ${pollAttempts}`)
    }

    const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
      modelConfig.model,
      input,
      KIE_VIDEO_SEND,
      pollAttempts,
      undefined,
      { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
    )

    const videoUrl =
      resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!videoUrl) {
      throw createSanitizedError(
        "lip sync task succeeded but no URL found",
        "Lip sync generation"
      )
    }

    // The task's bill when its record states it. Else a per-second model's
    // provider cost is what the provider bills for the audio it is sent (its own
    // rounding: the hair past a whole second the run forgives is the
    // platform's), never the flat display anchor. Kling AI Avatar's and
    // InfiniTalk's audio arrives already prepared: the seconds the run is held
    // for, or, on a job that names none (queued before they were carried), the
    // length it states. InfiniTalk's anchor is its larger size, so a length
    // nobody measured is listed at the longest audio it takes, at the size sent.
    const perSecond = input.resolution === "480p" ? modelConfig.lowResolutionCreditsPerAudioSecond ?? modelConfig.kieCreditsPerAudioSecond : modelConfig.kieCreditsPerAudioSecond
    const sentSeconds = prepared?.providerBilledSeconds ?? lipSyncListedSeconds(provider, options?.billedSeconds, audioDurationSec)
      ?? (provider === "infinitalk" ? getLipSyncMaxAudioSeconds(provider) : undefined)
    const perSecondUsd = sentSeconds !== undefined && perSecond !== undefined ? lipSyncKieCostUsd(perSecond, sentSeconds) : undefined
    const { cost, costBasis } = perSecondUsd !== undefined
      ? kieRecordedCost(rawRecordInfo, perSecondUsd, "formula")
      : kieRecordedCost(rawRecordInfo, modelConfig.cost, "list_price")
    console.log(
      `[KIE.ai] Lip sync completed: ${videoUrl} (cost: $${cost.toFixed(4)})`
    )

    return { url: videoUrl, cost, costBasis, ...(providerMs !== undefined && { providerMs }) }
  }

  /**
   * Video-to-video lip-sync (AI dubbing) for KIE models whose config sets
   * `inputKind: "video"` (e.g. volcengine). Distinct from `lipSync()`, which is
   * image+audio and requires a prompt — this path sends `video_url` + `audio_url`
   * + `mode` and the optional dubbing toggles, and NEVER a prompt. Audio is
   * auto-trimmed to the provider cap; the run is charged for the seconds of its
   * audio (`<provider>:<N>s`).
   */
  async lipSyncVideo(
    videoUrl: string,
    audioUrl: string,
    opts: VideoLipSyncOptions,
    model?: string,
    audioDurationSec?: number,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const provider = model ?? "volcengine-lipsync"
    const modelConfig = KIE_LIP_SYNC_MODELS[provider]
    if (!modelConfig || modelConfig.inputKind !== "video") {
      throw createSanitizedError(
        `does not support video lip-sync provider: ${provider}`,
        "Lip sync generation"
      )
    }

    console.log(`[KIE.ai] Generating video lip-sync (dubbing) with ${modelConfig.model}`)
    console.log(`[KIE.ai] Video: ${videoUrl}, Audio: ${audioUrl}`)

    // Our prepared copy (already measured, held and cut under the cap by the
    // worker) is sent as it is; else auto-trim to the provider's upstream cap
    // (300s for volcengine).
    const effectiveAudioUrl = opts.audioPrepared ? audioUrl : await ensureAudioDuration(audioUrl, lipSyncAudioCapFor(provider))

    const input: Record<string, unknown> = {
      ...(modelConfig.extraParams ?? {}),
      mode: opts.mode ?? "lite",
      video_url: videoUrl,
      audio_url: effectiveAudioUrl,
    }
    // Optional toggles — only send when explicitly set. Mode-gated levers
    // (align_* in lite, open_scenedet in basic) are passed through as provided;
    // the config UI only surfaces the applicable set and upstream ignores the rest.
    if (opts.separateVocal !== undefined) input.separate_vocal = opts.separateVocal
    if (opts.openScenedet !== undefined) input.open_scenedet = opts.openScenedet
    if (opts.alignAudio !== undefined) input.align_audio = opts.alignAudio
    if (opts.alignAudioReverse !== undefined) input.align_audio_reverse = opts.alignAudioReverse
    if (opts.templStartSeconds !== undefined) input.templ_start_seconds = opts.templStartSeconds

    // Dubbing output length follows the audio — use the long poll budget when
    // audio exceeds 30s (matches kling-avatar's long-run handling).
    const usesLongBudget = audioDurationSec === undefined || audioDurationSec > 30
    const pollAttempts = usesLongBudget ? MAX_POLL_ATTEMPTS_LIP_SYNC_LONG : MAX_POLL_ATTEMPTS_VIDEO
    if (audioDurationSec !== undefined) {
      console.log(`[KIE.ai] Lip-sync audio duration: ${audioDurationSec.toFixed(1)}s, poll budget: ${pollAttempts}`)
    }

    const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
      modelConfig.model,
      input,
      KIE_VIDEO_SEND,
      pollAttempts,
      undefined,
      { ...reconcileOpts, modelKey: provider, dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
    )

    const outUrl = resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!outUrl) {
      throw createSanitizedError(
        "lip sync task succeeded but no URL found",
        "Lip sync generation"
      )
    }

    // The task's bill when its record states it, else the provider's rate for the audio sent (as `lipSync` does).
    const perSecond = modelConfig.kieCreditsPerAudioSecond
    const sentSeconds = lipSyncListedSeconds(provider, opts.billedSeconds, audioDurationSec)
    const listedUsd = perSecond !== undefined && sentSeconds !== undefined ? lipSyncKieCostUsd(perSecond, sentSeconds) : undefined
    const recorded = kieRecordedCost(rawRecordInfo, listedUsd ?? modelConfig.cost, listedUsd !== undefined ? "formula" : "list_price")
    console.log(`[KIE.ai] Video lip-sync completed: ${outUrl} (cost: $${recorded.cost.toFixed(4)})`)
    return { url: outUrl, ...recorded, ...(providerMs !== undefined && { providerMs }) }
  }

  async speechToVideo(
    imageUrl: string,
    audioUrl: string,
    prompt: string,
    resolution?: string,
    options?: {
      negativePrompt?: string
      seed?: number
      numFrames?: number
      fps?: number
      inferenceSteps?: number
      guidanceScale?: number
      shift?: number
      onProgress?: (progress: number) => Promise<void>
    },
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    const modelConfig = KIE_SPEECH_TO_VIDEO_MODELS["wan-s2v"]
    if (!modelConfig) {
      throw createSanitizedError(
        "Speech-to-video model not configured",
        "Speech-to-video generation"
      )
    }

    console.log(
      `[KIE.ai] ========== SPEECH-TO-VIDEO REQUEST ==========`
    )
    console.log(`[KIE.ai] Model: ${modelConfig.model}`)
    console.log(`[KIE.ai] Image URL: ${imageUrl}`)
    console.log(`[KIE.ai] Audio URL: ${audioUrl}`)
    console.log(`[KIE.ai] Prompt: "${prompt}"`)
    console.log(`[KIE.ai] Resolution: ${resolution ?? "480p"}`)
    console.log(
      `[KIE.ai] ==============================================`
    )

    const input: Record<string, unknown> = {
      ...(modelConfig.extraParams ?? {}),
      image_url: imageUrl,
      audio_url: audioUrl,
      prompt,
    }

    // The clip the run is priced on (`speechToVideoRun`): its resolution, frames
    // and frame rate are always sent, so an omitted lever renders the priced length.
    const run = speechToVideoRun({ resolution, numFrames: options?.numFrames, fps: options?.fps, inferenceSteps: options?.inferenceSteps })
    input.resolution = run.resolution
    input.num_frames = run.numFrames
    input.frames_per_second = run.fps

    // Optional advanced params
    if (options?.negativePrompt) {
      input.negative_prompt = options.negativePrompt
    }
    if (options?.seed !== undefined && options.seed >= 0) {
      input.seed = options.seed
    }
    if (run.inferenceSteps !== undefined) {
      input.num_inference_steps = run.inferenceSteps
    }
    if (options?.guidanceScale !== undefined) {
      input.guidance_scale = options.guidanceScale
    }
    if (options?.shift !== undefined) {
      input.shift = options.shift
    }

    console.log(
      `[KIE.ai] Final input:`,
      JSON.stringify(input, null, 2)
    )

    const { resultJson, providerMs, rawRecordInfo } = await runKieTask(
      modelConfig.model,
      input,
      KIE_VIDEO_SEND,
      MAX_POLL_ATTEMPTS_VIDEO,
      options?.onProgress,
      { ...reconcileOpts, modelKey: "wan-s2v", dimensions: { ...reconcileOpts?.dimensions, ...deriveKieEgressDimensions(input) } },
    )

    const videoUrl =
      resultJson.resultUrls?.[0] ?? resultJson.videoUrl
    if (!videoUrl) {
      throw createSanitizedError(
        "speech-to-video task succeeded but no URL found",
        "Speech-to-video generation"
      )
    }

    const recorded = kieRecordedCost(rawRecordInfo, kieCreditsUsd(SPEECH_TO_VIDEO_KIE_CREDITS_PER_SEC[run.resolution] * run.pricedSec), "formula")
    console.log(
      `[KIE.ai] Speech-to-video completed: ${videoUrl} (cost: $${recorded.cost.toFixed(4)})`
    )

    return { url: videoUrl, ...recorded, ...(providerMs !== undefined && { providerMs }) }
  }
}

// =====================================================================
// Phase 1C.3 — Method 3: Video Extension (provider wrappers)
// =====================================================================

/**
 * Method 3 inputs (v4.1 spec §5.13.6) for the Seedance wrapper below. A VEO
 * continuation does not go through a wrapper here: it runs as an Extend Video
 * job (`pipelineExtendVideo` → the extend-video worker → `runVeoExtendTask`).
 */
export interface KieExtendVideoArgs {
  /** Required for Seedance — URL of the prior clip. (Currently unsupported
   *  by KIE — see kieExtendVideoSeedance below.) */
  priorClipUrl?: string
  /** Motion / continuation prompt for the extended segment. */
  prompt: string
  /** Optional duration (provider-snapped). */
  duration?: number
}

export interface KieExtendVideoResult {
  url: string
  cost?: number
  kieTaskId: string
  providerMs?: number
}

/**
 * Seedance 2 video extension via THIS wrapper — unsupported (kept as the
 * Shot List Critic's planning-time gate for pipeline video_continuation).
 *
 * NOTE (2026-06 spike): Seedance 2 DOES continue videos through
 * `reference_video_urls` + the bare temporal template ("Generate the content
 * after Video 1: ..."), returning extension-only output with continued audio
 * — validated end-to-end in a
 * provider spike. The platform
 * ships that as the `seedance-2-extend` provider on the extend-video node
 * (worker-side template + trim-stitch in workers/handlers/video-ai.ts);
 * route pipeline work there instead of through this single-call wrapper.
 *
 * Still throws `provider_not_available:seedance-2-extend` so the Shot List
 * Critic (Section H) flags shots requesting Seedance-based video_continuation
 * until the pipeline is wired to the extend-video flow.
 */
export async function kieExtendVideoSeedance(
  _args: KieExtendVideoArgs,
): Promise<KieExtendVideoResult> {
  throw createSanitizedError(
    "provider_not_available:seedance-2-extend — Seedance 2 does not expose a video-extension parameter (reference_video_urls is style-only, not continuation). Use VEO 3.1 for Method 3.",
    "Video extension",
  )
}
