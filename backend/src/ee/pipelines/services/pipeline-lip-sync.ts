import type { SupabaseClient } from "@supabase/supabase-js"
import { MINIMAX_H3_LIP_SYNC_CREDIT_ID, buildLipSyncCreditId, isDrivingAudioLipSyncProvider, isSeedanceLipSyncProvider, lipSyncPricedLengths, seedanceLipSyncCreditId, seedanceLipSyncResolution } from "@nodaro/shared/credits"
import { isMinimaxH3Provider } from "@nodaro/shared/models"
import { runPipelineWorkerJob } from "./_run-worker-job.js"

export interface PipelineLipSyncArgs {
  supabase: SupabaseClient
  pipelineId: string
  /** Entity to attribute the lip-synced video asset to (typically the SceneNode). */
  pipelineEntityId?: string
  userId: string
  /** Source video URL — the shot's already-animated clip. Most providers
   *  (LatentSync / the dubbing models / Seedance 2) prefer video input. */
  videoUrl?: string
  /** Source image URL — alternative to videoUrl for portrait-style providers
   *  like Kling Avatar / OmniHuman. */
  imageUrl?: string
  /** Dialogue audio URL — output of pipelineGenerateSpeech. */
  audioUrl: string
  /** Pipeline default: Kling Avatar 2.0 — best mouth shape per backend/CLAUDE.md. */
  provider?: string
  resolution?: "480p" | "720p" | "1080p"
  /** Audio duration in seconds — the seconds a model priced by the second
   *  (Kling Avatar, Volcengine, InfiniTalk) is charged for. Missing values fall
   *  back to the longest audio the model takes. */
  audioDurationSec?: number
}

export interface PipelineLipSyncResult {
  jobId: string
  assetId: string | null
  /** R2 URL of the lip-synced video. */
  assetUrl: string
  creditsSpent: number
}

/**
 * Lip-syncs an audio track onto a video / portrait via the existing lip-sync
 * worker. Used by the SceneNode internal pipeline (step 5) when
 * `lipsync_enabled` is true and the shot has a `dialogue_line`. The output
 * replaces the shot's original animated clip in the per-scene combine step.
 *
 * Same pattern as pipelineGenerateImage. Credit identifier construction
 * mirrors routes/lip-sync.ts (Kling Avatar, Volcengine and InfiniTalk use
 * buildLipSyncCreditId for the speech's own second; the seedance-2 family uses
 * compound suffixes).
 */
export async function pipelineLipSync(
  args: PipelineLipSyncArgs,
): Promise<PipelineLipSyncResult> {
  const {
    supabase,
    pipelineId,
    pipelineEntityId,
    userId,
    videoUrl,
    imageUrl,
    audioUrl,
    provider = "kling-avatar",
    resolution,
    audioDurationSec,
  } = args

  if (!videoUrl && !imageUrl) {
    throw new Error("pipelineLipSync requires either videoUrl or imageUrl")
  }

  const { modelIdentifier, resolution: sentResolution } = pipelineLipSyncPricing(provider, resolution, audioDurationSec)

  return runPipelineWorkerJob({
    supabase,
    pipelineId,
    pipelineEntityId,
    userId,
    inputData: {
      videoUrl,
      imageUrl,
      audioUrl,
      provider,
      resolution: sentResolution,
      audioDurationSec,
      type: "lip-sync",
    },
    queueName: "videoQueue",
    jobName: "lip-sync",
    buildPayload: (jobId, usageLogId) => ({
      jobId,
      imageUrl,
      videoUrl,
      audioUrl,
      provider,
      resolution: sentResolution,
      audioDurationSec,
      usageLogId,
    }),
    modelIdentifier,
    assetType: "video",
    pickOutputUrl: (output) =>
      (output.videoUrl as string | undefined) ?? (output.url as string | undefined),
    missingOutputError: "lip-sync job completed without videoUrl in output_data",
  })
}

/**
 * The credit id a pipeline Lip Sync run reserves and the resolution it sends —
 * the route's own rule (routes/lip-sync.ts). minimax-h3 reserves the 2K-rate
 * 8s composite (the lip-sync surface never sends H3's own 768P tier, and KIE
 * renders 2K when the param is omitted). The Seedance family is priced on its
 * plain 8-second row at the resolution it sends (`seedanceLipSyncCreditId`,
 * decided 2026-11-16), and sends that resolution.
 */
export function pipelineLipSyncPricing(
  provider: string,
  resolution: string | undefined,
  audioDurationSec: number | undefined,
): { modelIdentifier: string; resolution: string | undefined } {
  // An audio-to-video model (LTX 2.5 Fast) is priced on its voice as the server reads it before the hold,
  // which this step does not do: it is not offered here (refused before anything is held).
  if (isDrivingAudioLipSyncProvider(provider)) throw new Error(`${provider} is not available for the pipeline's lip sync step. Pick another Lip Sync model.`)
  if (isMinimaxH3Provider(provider)) return { modelIdentifier: MINIMAX_H3_LIP_SYNC_CREDIT_ID, resolution }
  if (isSeedanceLipSyncProvider(provider)) {
    return { modelIdentifier: seedanceLipSyncCreditId(provider, resolution), resolution: seedanceLipSyncResolution(provider, resolution) }
  }
  // A model with a row for every whole second of audio (Kling Avatar, Volcengine, InfiniTalk at its size): the speech's own.
  if (lipSyncPricedLengths(provider)[0] === 1) {
    return { modelIdentifier: buildLipSyncCreditId(provider, audioDurationSec, resolution), resolution }
  }
  return { modelIdentifier: provider, resolution }
}
