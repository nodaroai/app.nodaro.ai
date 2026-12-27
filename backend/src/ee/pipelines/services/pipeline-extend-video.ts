import type { SupabaseClient } from "@supabase/supabase-js"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { isSeedance2Provider, pricedOutputDurationSec, veoExtendTier, videoDefaultResolution, type VeoExtendRequestTier } from "@nodaro/shared/models"
import { getAppSettings } from "../../../lib/app-settings.js"
import { probeRefVideoDurations } from "../../../lib/ref-video-probe.js"
import { seedance2RefVideoBaseCreditsFromDurations } from "../../billing/seedance2-ref-video-credits.js"
import { applyServiceMarkup } from "../../billing/service-margin.js"
import { runPipelineWorkerJob } from "./_run-worker-job.js"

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
 * Seedance 2 (and seedance-2-fast) take a different route: they have no
 * native extension primitive, but they accept a multi-video style reference
 * (`reference_video_urls`, up to 3 per `SEEDANCE_2_REF_LIMITS`) alongside
 * `first_frame_url` in the same call. We send the prior clip as the video
 * ref + the prior last_frame as the first_frame_url + an explicit "continue
 * seamlessly" prompt amendment — closest analog to true extension Seedance 2
 * supports today. NOT frame-perfect — the model still synthesizes new frames
 * rather than continuing the prior clip's exact dynamics — but far better
 * than pure last-frame chaining because the model sees the prior video as a
 * motion/style reference.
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
   *  workaround. Required for `seedance-2` / `seedance-2-fast`. */
  priorClipUrl?: string
  /** R2 URL of the prior clip's extracted last frame (Continuity Method 1).
   *  Used by Seedance 2 as `first_frame_url` for boundary continuity. Required
   *  for `seedance-2` / `seedance-2-fast`. */
  priorLastFrameUrl?: string
  /** Motion / continuation prompt for the extended segment. */
  prompt: string
  /** Video model — a VEO 3.1 id (VEO Extend), or "seedance-2" /
   *  "seedance-2-fast" (i2v + reference_video_urls workaround). */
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
 * The models whose continuation is priced as any run with a reference video:
 * the prior clip's seconds and the new shot's. A model not listed is priced at
 * its row.
 *
 * Beside each, the most its continuation costs: base credits by the new shot's
 * length, the price a shot of that length has always had, so a longer prior
 * clip never raises it.
 */
const CONTINUATION_CEILINGS: Readonly<Record<string, ReadonlyArray<{ upToSec: number; baseCredits: number }>>> = {
  "seedance-2": [{ upToSec: 4, baseCredits: 250 }, { upToSec: 8, baseCredits: 500 }, { upToSec: 12, baseCredits: 750 }, { upToSec: 15, baseCredits: 940 }],
  "seedance-2-fast": [{ upToSec: 4, baseCredits: 200 }, { upToSec: 8, baseCredits: 400 }, { upToSec: 12, baseCredits: 600 }, { upToSec: 15, baseCredits: 750 }],
  "seedance-2-mini": [{ upToSec: 4, baseCredits: 130 }, { upToSec: 8, baseCredits: 250 }, { upToSec: 12, baseCredits: 380 }, { upToSec: 15, baseCredits: 470 }],
}

/**
 * The BASE credits a continuation holds on one of those models, from the
 * measured seconds of the clip it continues: the rule every reference-video run
 * is held at (`seedance2RefVideoBaseCreditsFromDurations`; a clip that cannot be
 * measured counts as the longest the model takes), up to the model's ceiling
 * for the shot's length. Undefined for a model that holds its row. Exported for
 * its test.
 */
export function continuationBaseCredits(model: string, durationSec: number, priorClipSec: readonly number[]): number | undefined {
  const steps = CONTINUATION_CEILINGS[model]
  if (!steps) return undefined
  const outputDurationSec = pricedOutputDurationSec(model, durationSec)
  const billed = seedance2RefVideoBaseCreditsFromDurations({
    provider: model,
    // The request names no resolution, so it renders the model's default.
    resolution: videoDefaultResolution(model) ?? "720p",
    outputDurationSec,
    requestedDuration: durationSec,
    referenceTaskType: undefined,
    durationsSec: priorClipSec,
  })
  const ceiling = steps.find((step) => outputDurationSec <= step.upToSec) ?? steps[steps.length - 1]!
  return Math.min(billed, ceiling.baseCredits)
}

/**
 * What a continuation on one of those models holds, and the measurement it was
 * priced on. That rides the job, so the settlement reads the same seconds when
 * it charges what was delivered and returns the rest; it never charges above
 * the hold.
 */
async function continuationHold(
  model: string,
  durationSec: number,
  priorClipUrl: string,
  modelIdentifier: string,
): Promise<{ creditOverride: number; refVideoDurationsSec: number[] } | undefined> {
  if (!(model in CONTINUATION_CEILINGS)) return undefined
  const refVideoDurationsSec = await probeRefVideoDurations({ provider: model, referenceVideoUrls: [priorClipUrl] })
  const base = continuationBaseCredits(model, durationSec, refVideoDurationsSec)
  if (base === undefined) return undefined
  return { creditOverride: applyServiceMarkup(base, await getAppSettings(), modelIdentifier), refVideoDurationsSec }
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
 * tradeoff.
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
    // hasVideoRef=true → credit identifier gets `-ref` suffix (e.g.
    // `seedance-2:8s:720p-ref`), which is the cheaper rate Seedance 2 uses
    // when a reference video is attached.
    const modelIdentifier = buildVideoCreditModelIdentifier(
      model,
      effectiveDuration,
      /* sound */ undefined,
      "image-to-video",
      /* mode/videoSize */ undefined,
      /* resolution */ undefined,
      /* hasVideoRef */ true,
    )
    const hold = await continuationHold(model, effectiveDuration, priorClipUrl, modelIdentifier)
    const measured = hold ? { refVideoDurationsSec: hold.refVideoDurationsSec } : {}
    return runPipelineWorkerJob({
      supabase,
      pipelineId,
      pipelineEntityId,
      userId,
      inputData: {
        type: "image-to-video",
        provider: model,
        prompt: augmentedPrompt,
        imageUrl: priorLastFrameUrl,
        referenceVideoUrls: [priorClipUrl],
        duration: effectiveDuration,
        ...measured,
        ...(seeds !== undefined ? { seed: seeds } : {}),
        ...(shotId !== undefined ? { shot_id: shotId } : {}),
      },
      queueName: "videoQueue",
      jobName: "image-to-video",
      buildPayload: (jobId, usageLogId) => ({
        jobId,
        imageUrl: priorLastFrameUrl,
        prompt: augmentedPrompt,
        provider: model,
        duration: effectiveDuration,
        referenceVideoUrls: [priorClipUrl],
        ...measured,
        ...(seeds !== undefined ? { seed: seeds } : {}),
        usageLogId,
      }),
      modelIdentifier,
      creditOverride: hold?.creditOverride,
      assetType: "video",
      pickOutputUrl: (output) =>
        (output.videoUrl as string | undefined) ?? (output.url as string | undefined),
      missingOutputError: "seedance-2 video_continuation job completed without videoUrl in output_data",
    })
  }

  // Only VEO 3.1 (`veo3_lite`, and the retired ids that run as it) is routed through VEO Extend.
  if (!model.startsWith("veo")) {
    throw new Error(
      `pipelineExtendVideo: unsupported model '${model}' for Method 3 (only VEO 3.1 / seedance-2 / seedance-2-fast are wired).`,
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
