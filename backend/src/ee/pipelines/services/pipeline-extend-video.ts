import type { SupabaseClient } from "@supabase/supabase-js"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { isSeedance2Provider, pricedOutputDurationSec, veoExtendTier, type VeoExtendRequestTier } from "@nodaro/shared/models"
import { probeAndCheckRefVideoDurations, probeRefVideoDurations } from "../../../lib/ref-video-probe.js"
import { continuedShotCredits } from "../shot-continuation-price.js"
import { assertPipelineJobPayable, runPipelineWorkerJob } from "./_run-worker-job.js"
import { PIPELINE_EXTRACT_FRAME_PRICE_ID } from "./pipeline-extract-frame.js"

/**
 * Args for `pipelineExtendVideo` — the Method 3 (video_continuation) wrapper.
 *
 * KIE's VEO Extend endpoint REQUIRES the original `kieTaskId` of the prior
 * VEO generation (videos must have been generated through VEO 3.1 itself —
 * extension by raw URL is NOT supported per
 * https://docs.kie.ai/veo3-api/extend-video.md). The caller (scene-internal
 * pipeline's animate dispatcher) is responsible for resolving the prior
 * shot's `jobs.output_data.kieTaskId` and passing it through.
 *
 * The Seedance 2 family takes a different route: it has no native extension
 * primitive, but it accepts a multi-video style reference
 * (`reference_video_urls`, up to 3 per `SEEDANCE_2_REF_LIMITS`) alongside
 * `first_frame_url` in the same call. We send the prior clip as the video
 * ref + the prior last_frame as the first_frame_url + an explicit "continue
 * seamlessly" prompt amendment — closest analog to true extension Seedance 2
 * supports today. NOT frame-perfect — the model still synthesizes new frames
 * rather than continuing the prior clip's exact dynamics — but far better
 * than pure last-frame chaining because the model sees the prior video as a
 * motion/style reference. The clip's seconds are billed with the new shot's
 * own, so the shot holds what any run with that reference video holds.
 */
export interface PipelineExtendVideoArgs {
  supabase: SupabaseClient
  pipelineId: string
  pipelineEntityId?: string
  userId: string
  /** KIE taskId of the prior VEO clip (output_data.kieTaskId on its jobs row).
   *  Required for VEO 3.1 (`veo3_lite`). Unused by the Seedance 2 path. */
  priorClipKieTaskId?: string
  /** R2 URL of the prior clip — used by Seedance 2's `reference_video_urls`
   *  workaround. Required for the Seedance 2 family. */
  priorClipUrl?: string
  /** R2 URL of the prior clip's extracted last frame (Continuity Method 1).
   *  Used by Seedance 2 as `first_frame_url` for boundary continuity. Required
   *  for the Seedance 2 family. Where it is still to be cut from the clip, what
   *  cuts it (`pipelineExtractFrame`): it is charged on its own, so it is cut
   *  only once the shot is known to be one that can be made and paid for. */
  priorLastFrameUrl?: string | (() => Promise<string>)
  /** The shot's spoken line, already in the character's voice: the Seedance 2
   *  family speaks it in the clip it makes. Never sent to VEO Extend, which
   *  takes no audio. */
  referenceAudioUrls?: ReadonlyArray<string>
  /** Motion / continuation prompt for the extended segment. */
  prompt: string
  /** Video model — a VEO 3.1 id (VEO Extend), or a member of the Seedance 2
   *  family (i2v + reference_video_urls workaround). */
  model: string
  /** Optional duration for the extended segment (Seedance 2 honours this;
   *  VEO Extend is fixed at 8s per KIE's spec). */
  duration?: number
  /** Optional VEO Extend tier: Lite, the one served (and the default); a
   *  retired tier (`fast`, `quality`) runs, and is priced, as Lite. */
  veoModelVariant?: VeoExtendRequestTier
  /** Optional seed (10000–99999). */
  seeds?: number
  /** Optional shot_id, for the jobs row's input_data trail. */
  shotId?: string
}

export interface PipelineExtendVideoResult {
  jobId: string
  assetId: string | null
  /** R2 URL of the extended clip. */
  assetUrl: string
  creditsSpent: number
}

/**
 * Method 3 — video continuation. Thin wrapper around the existing
 * `/v1/extend-video` worker route via `runPipelineWorkerJob`. The worker
 * handler (handleExtendVideo in `workers/handlers/video-ai.ts`) does the
 * real KIE call + uploads to R2 + writes `output_data.{videoUrl,kieTaskId}`
 * — we just create the job, enqueue, and poll like every other pipeline
 * service wrapper.
 *
 * Seedance 2 routes through the standard image-to-video worker instead of
 * VEO Extend, with `first_frame_url=priorLastFrameUrl` and
 * `reference_video_urls=[priorClipUrl]`. See the interface doc above for the
 * tradeoff. The prior clip is measured before anything is held: one the model
 * does not take is refused there, and its seconds are part of the hold and,
 * on the job, of what the settlement charges.
 */
export async function pipelineExtendVideo(
  args: PipelineExtendVideoArgs,
): Promise<PipelineExtendVideoResult> {
  const {
    supabase,
    pipelineId,
    pipelineEntityId,
    userId,
    priorClipKieTaskId,
    priorClipUrl,
    priorLastFrameUrl,
    referenceAudioUrls,
    prompt,
    model,
    duration,
    veoModelVariant,
    seeds,
    shotId,
  } = args

  // ─── Seedance 2 — i2v + reference_video_urls workaround ──────────────────
  // Why: Seedance 2 has no native video-extension param, but it accepts a
  // multi-video style reference (`reference_video_urls`, up to 3) AND
  // `first_frame_url` in the same call (see backend/src/providers/kie/video.ts
  // `applySeedance2Params` lines 60-74 — both fields are set on the same
  // payload). Combining the prior clip (motion/style context) + prior
  // last_frame (boundary continuity) + an explicit "continue seamlessly"
  // prompt amendment is the closest analog to true extension Seedance 2
  // supports. NOT frame-perfect — the model still synthesizes new frames
  // rather than continuing the prior clip's exact dynamics.
  if (isSeedance2Provider(model)) {
    if (!priorLastFrameUrl) {
      throw new Error(
        `${model} video_continuation: priorLastFrameUrl is required (prior shot's last_frame must be extracted first)`,
      )
    }
    if (!priorClipUrl) {
      throw new Error(
        `${model} video_continuation: priorClipUrl is required`,
      )
    }
    const augmentedPrompt = `${prompt.trim()} Continue seamlessly from the previous clip, matching its motion, lighting, and style.`
    const effectiveDuration = duration && duration > 0 ? Math.max(1, Math.round(duration)) : pricedOutputDurationSec(model, undefined)
    const referenceVideoUrls = [priorClipUrl]
    const clip = await probeAndCheckRefVideoDurations({
      provider: model,
      referenceVideoUrls,
      outputDurationSec: pricedOutputDurationSec(model, effectiveDuration),
    })
    if (!clip.ok) throw new Error(`${model} video_continuation: ${clip.message}`)
    // Measured by the check only on a model with bounds of its own; an
    // unreadable clip stays NaN, which the hold counts as the longest one.
    const refVideoDurationsSec = clip.durationsSec ?? (await probeRefVideoDurations({ provider: model, referenceVideoUrls }))
    // On the job row and in its payload alike: the settlement reads the hold's
    // own measurement there.
    const sent = {
      referenceVideoUrls,
      refVideoDurationsSec,
      ...(referenceAudioUrls && referenceAudioUrls.length > 0 ? { referenceAudioUrls: [...referenceAudioUrls] } : {}),
    }
    // hasVideoRef=true → the id gets the `-ref` suffix (`seedance-2:8s:720p-ref`),
    // the rate with a reference video; `creditOverride` is that rate over every
    // second billed, the prior clip's included.
    const modelIdentifier = buildVideoCreditModelIdentifier(
      model,
      effectiveDuration,
      /* sound */ undefined,
      "image-to-video",
      /* mode/videoSize */ undefined,
      /* resolution */ undefined,
      /* hasVideoRef */ true,
    )
    const creditOverride = await continuedShotCredits({
      videoModel: model,
      durationSec: effectiveDuration,
      clipSec: refVideoDurationsSec[0] ?? Number.NaN,
    })
    const jobName = "image-to-video"
    const inputFrom = (imageUrl: string) => ({
      type: "image-to-video",
      provider: model,
      prompt: augmentedPrompt,
      imageUrl,
      duration: effectiveDuration,
      ...sent,
      ...(seeds !== undefined ? { seed: seeds } : {}),
      ...(shotId !== undefined ? { shot_id: shotId } : {}),
    })
    let startFrameUrl: string
    if (typeof priorLastFrameUrl === "string") {
      startFrameUrl = priorLastFrameUrl
    } else {
      // The clip stands for the frame it ends on: the checks read only that the
      // shot starts on a picture.
      await assertPipelineJobPayable(
        { supabase, pipelineId, userId, jobName, modelIdentifier, creditOverride, inputData: inputFrom(priorClipUrl) },
        PIPELINE_EXTRACT_FRAME_PRICE_ID,
      )
      startFrameUrl = await priorLastFrameUrl()
    }
    return runPipelineWorkerJob({
      supabase,
      pipelineId,
      pipelineEntityId,
      userId,
      inputData: inputFrom(startFrameUrl),
      queueName: "videoQueue",
      jobName,
      buildPayload: (jobId, usageLogId) => ({
        jobId,
        imageUrl: startFrameUrl,
        prompt: augmentedPrompt,
        provider: model,
        duration: effectiveDuration,
        ...sent,
        ...(seeds !== undefined ? { seed: seeds } : {}),
        usageLogId,
      }),
      modelIdentifier,
      creditOverride,
      assetType: "video",
      pickOutputUrl: (output) =>
        (output.videoUrl as string | undefined) ?? (output.url as string | undefined),
      missingOutputError: "seedance-2 video_continuation job completed without videoUrl in output_data",
    })
  }

  // Only VEO 3.1 (`veo3_lite`, and the retired ids that run as it) is routed through VEO Extend.
  if (!model.startsWith("veo")) {
    throw new Error(
      `pipelineExtendVideo: unsupported model '${model}' for Method 3 (only VEO 3.1 and the Seedance 2 family are wired).`,
    )
  }

  if (!priorClipKieTaskId) {
    throw new Error(
      `pipelineExtendVideo: VEO Extend requires priorClipKieTaskId (the prior VEO clip's KIE taskId).`,
    )
  }

  const provider = "veo-extend" as const
  // VEO Extend runs on Lite whatever tier was asked for, at its one price
  // (mirrors `/v1/extend-video`'s `resolveExtendVideoIdentifier`).
  const veoModel = veoExtendTier(veoModelVariant)
  const modelIdentifier = provider

  return runPipelineWorkerJob({
    supabase,
    pipelineId,
    pipelineEntityId,
    userId,
    inputData: {
      type: "extend-video",
      provider,
      kieTaskId: priorClipKieTaskId,
      prompt,
      model: veoModel,
      ...(seeds !== undefined ? { seeds } : {}),
      ...(shotId !== undefined ? { shot_id: shotId } : {}),
    },
    queueName: "videoQueue",
    jobName: "extend-video",
    buildPayload: (jobId, usageLogId) => ({
      jobId,
      kieTaskId: priorClipKieTaskId,
      prompt,
      provider,
      model: veoModel,
      ...(seeds !== undefined ? { seeds } : {}),
      usageLogId,
    }),
    modelIdentifier,
    assetType: "video",
    pickOutputUrl: (output) =>
      (output.videoUrl as string | undefined) ?? (output.url as string | undefined),
    missingOutputError: "extend-video job completed without videoUrl in output_data",
  })
}
