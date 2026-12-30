import type { SupabaseClient } from "@supabase/supabase-js"
import { checkLipSyncInputs, lipSyncAudioPricingOf, lipSyncModelLabel } from "../../../lib/lip-sync-inputs.js"
import { LIP_SYNC_RUN_MEASURE_SLOT_WAIT_MS } from "../../../lib/lip-sync-download-slots.js"
import { lipSyncNeedsPortrait } from "../../../lib/lip-sync-portrait.js"
import { probeVideoStreamDurationSource } from "../../../providers/video/ffmpeg-utils.js"
import { PIPELINE_LIP_SYNC_PROVIDER, pipelineLipSyncPricing, shotLipSyncAudioSec } from "../shot-lip-sync-price.js"
import { runPipelineWorkerJob } from "./_run-worker-job.js"

export interface PipelineLipSyncArgs {
  supabase: SupabaseClient
  pipelineId: string
  /** Entity to attribute the lip-synced video asset to (typically the SceneNode). */
  pipelineEntityId?: string
  userId: string
  /** The shot's own clip: what a model that gives a clip a new voice takes. */
  videoUrl?: string
  /** A portrait picture, for a model that animates one (Kling AI Avatar,
   *  OmniHuman): such a model is refused a clip alone. */
  imageUrl?: string
  /** Dialogue audio URL — output of pipelineGenerateSpeech. */
  audioUrl: string
  /** Defaults to the film's own Lip Sync model. */
  provider?: string
  resolution?: "480p" | "720p" | "1080p"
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
 * Same pattern as pipelineGenerateImage, with the price check every Lip Sync
 * run has (`checkLipSyncInputs`): a model priced by the length of its audio is
 * held for the seconds measured here, before anything is held. A run that
 * cannot be measured, or that its model cannot take, is refused there: nothing
 * is charged and the shot stays as it is.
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
    provider = PIPELINE_LIP_SYNC_PROVIDER,
    resolution,
  } = args

  if (!videoUrl && !imageUrl) {
    throw new Error("pipelineLipSync requires either videoUrl or imageUrl")
  }
  const animatesPortrait = lipSyncNeedsPortrait(provider)
  if (animatesPortrait && !imageUrl) {
    throw new Error(`${lipSyncModelLabel(provider)} animates a portrait image, so the shot's clip alone is not enough.`)
  }

  const measured =
    lipSyncAudioPricingOf(provider, resolution)?.kind === "bucket"
      ? await measureShotAudio({ provider, audioUrl, clipUrl: animatesPortrait ? undefined : videoUrl, userId })
      : undefined
  const { modelIdentifier, resolution: sentResolution, billedSeconds } = pipelineLipSyncPricing(provider, resolution, measured?.audioDurationSec)
  // On the job row and in its payload alike, as the route's own runs carry it:
  // a job rebuilt from its row is still held to what was measured.
  const sent = {
    videoUrl,
    imageUrl,
    audioUrl,
    provider,
    resolution: sentResolution,
    ...measured,
    ...(billedSeconds !== undefined ? { lipSyncBilledSeconds: billedSeconds } : {}),
  }

  return runPipelineWorkerJob({
    supabase,
    pipelineId,
    pipelineEntityId,
    userId,
    inputData: { ...sent, type: "lip-sync" },
    queueName: "videoQueue",
    jobName: "lip-sync",
    buildPayload: (jobId, usageLogId) => ({ jobId, ...sent, usageLogId }),
    modelIdentifier,
    assetType: "video",
    pickOutputUrl: (output) =>
      (output.videoUrl as string | undefined) ?? (output.url as string | undefined),
    missingOutputError: "lip-sync job completed without videoUrl in output_data",
  })
}

/**
 * The audio a model priced by its length is sent for a shot, from the line as
 * the run itself will decode it and the shot's clip: how long it plays, and,
 * with a clip, the clip's length. The worker follows a shorter line with silence
 * up to it, and repeats the clip to the end of a longer one (`repeatClipToLine`).
 */
async function measureShotAudio(args: {
  provider: string
  audioUrl: string
  clipUrl: string | undefined
  userId: string
}): Promise<{ audioDurationSec: number; padAudioToSec?: number; repeatClipToLine?: true }> {
  const { provider, audioUrl, clipUrl, userId } = args
  const clipSec = clipUrl ? await probeVideoStreamDurationSource(clipUrl) : undefined
  // A film's shots ask at once and nobody holds a connection open on them: they wait for a slot as a workflow run does.
  const line = await checkLipSyncInputs({ provider, audioUrl, imageUrl: undefined, userId, slotWaitMs: LIP_SYNC_RUN_MEASURE_SLOT_WAIT_MS })
  if (!line?.ok) throw new Error(line?.message ?? `${lipSyncModelLabel(provider)}: the line could not be measured.`)
  return clipSec === undefined
    ? { audioDurationSec: line.audioSec }
    : { audioDurationSec: shotLipSyncAudioSec({ speechSec: line.audioSec, clipSec }), padAudioToSec: clipSec, repeatClipToLine: true }
}
