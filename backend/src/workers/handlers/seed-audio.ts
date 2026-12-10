/**
 * Seed Audio 1.5 jobs: the worker half of the four providers (KIE, see
 * `providers/kie/seed-audio.ts`). Each node's own handler hands a job here
 * when its `provider` is a Seed Audio id; nothing else reaches this file.
 *
 *  - dialogue (Text to Dialogue): one audio file, held at 60 s and charged for
 *    the seconds it delivers, up or down from the hold;
 *  - video to audio (Video SFX): the soundtrack laid over the input video
 *    (replacing its sound), charged at the measured video's row (the hold);
 *  - dubbing (Dubbing): the dubbed speech laid over the input video, charged
 *    at the measured video's row (the hold);
 *  - separation (Audio Separation): one file per track, mapped onto the node's
 *    handles (speaker → vocals, music → instrumental, sound effects → other),
 *    charged for the tracks it delivers.
 *
 * A worker crash fails and refunds the run rather than being recovered from
 * the provider task: a separation's tracks and a laid-over video are not one
 * URL the reconcile could deliver.
 */
import { dirname } from "node:path"
import {
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_SEPARATION_ID,
  SEED_AUDIO_V2A_ID,
  type SeedAudioOutputFormat,
} from "@nodaro/shared/models"
import { separationOutputFields } from "./seed-audio-separation-fields.js"
import { runSeedAudio, type SeedAudioResult, type SeedAudioTrack } from "../../providers/kie/seed-audio.js"
import { probeMediaFormatAndDuration, cleanupWorkDir } from "../../providers/video/ffmpeg-utils.js"
import { mergeVideoAudio } from "../../providers/video/merge-video-audio.js"
import { uploadToR2 } from "../../lib/storage.js"
import { runPostProcessing } from "../../lib/post-processing-error.js"
import { storedVideoFields, type StoredVideo } from "../../lib/video-result-store.js"
import { seedAudioDialogueChargeId, seedAudioSeparationChargeId } from "../../lib/seed-audio-checks.js"
import {
  buildProviderMeta,
  commitJobCredits,
  commitJobCreditsAtActualPrice,
  createAssetFromJob,
  generateAndUploadThumbnail,
  markJobCompleted,
  setJobProgress,
  shouldSaveJobResult,
  watermarkLocalVideoAndUpload,
  withProgressRamp,
  type JobContext,
} from "../shared.js"

type ProgressJob = { updateProgress: (p: number) => Promise<void> }

function audioExt(format: SeedAudioOutputFormat | undefined): "mp3" | "wav" {
  return format === "wav" ? "wav" : "mp3"
}

/** Commit the run at `chargeId` (up or down from the hold), or the hold itself when they agree or no charge is known. */
async function settleAt(ctx: JobContext, heldId: string | undefined, chargeId: string | undefined): Promise<void> {
  if (chargeId === undefined || chargeId === heldId) {
    await commitJobCredits(ctx.usageLogId, ctx.jobId)
    return
  }
  await commitJobCreditsAtActualPrice(ctx.usageLogId, ctx.jobId, chargeId)
}

/**
 * Store one delivered track in the job's key family: the job's own slot when
 * it is the run's one result, else `<jobId>-<part>` (as the stem splitters do).
 */
async function storeTrack(track: SeedAudioTrack, ctx: JobContext, part?: string): Promise<string> {
  // POST-PROVIDER: KIE delivered (and billed) the audio; a storage failure is post-delivery.
  return runPostProcessing(() => part === undefined
    ? uploadToR2(track.url, ctx.jobId, "audio", ctx.jobUserId)
    : uploadToR2(track.url, `${ctx.jobId}-${part}`, "audio", ctx.jobUserId))
}

async function measuredSeconds(url: string): Promise<number | undefined> {
  try {
    const probe = await probeMediaFormatAndDuration(url)
    return typeof probe.durationSec === "number" && probe.durationSec > 0 ? probe.durationSec : undefined
  } catch {
    return undefined
  }
}

// ─── Dialogue ───────────────────────────────────────────────────────────────

export interface SeedAudioDialogueJob {
  readonly prompt: string
  readonly referenceAudioUrls?: readonly string[]
  readonly referenceImageUrl?: string
  readonly outputFormat?: SeedAudioOutputFormat
  /** The row the run held (`seed-audio-1-5:60s`). */
  readonly bucketKey?: string
}

export async function runSeedAudioDialogueJob(job: ProgressJob, ctx: JobContext, d: SeedAudioDialogueJob): Promise<void> {
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 80 }, () =>
    runSeedAudio(SEED_AUDIO_DIALOGUE_ID, d),
  )
  const audioUrl = await storeTrack(result.tracks[0]!, ctx)
  // Charged for the seconds delivered: the stored file's length.
  const deliveredSec = await measuredSeconds(audioUrl)
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: {
      audioUrl,
      format: audioExt(d.outputFormat),
      ...(deliveredSec !== undefined ? { durationSec: deliveredSec } : {}),
      ...buildProviderMeta({ providerMs: result.providerMs, kieTaskId: result.taskId }),
    },
    provider: SEED_AUDIO_DIALOGUE_ID,
    ...(result.cost !== undefined ? { provider_cost: result.cost } : {}),
  })
  if (!ok) return
  // The delivered length's row, a hair past a row forgiven as on every measured charge.
  const chargeId = seedAudioDialogueChargeId(deliveredSec)
  if (deliveredSec === undefined) console.warn(`[seed-audio] job ${ctx.jobId}: the delivered dialogue could not be measured — committing the hold`)
  await settleAt(ctx, d.bucketKey, chargeId)
  await createAssetFromJob(ctx.jobId, ctx.jobUserId)
  console.log(`[worker] Job ${ctx.jobId} completed (seed-audio dialogue, ${deliveredSec?.toFixed(1) ?? "?"} s): ${audioUrl}`)
}

// ─── Video to audio, dubbing: audio laid over the video ────────────────────

export interface SeedAudioVideoJob {
  readonly videoUrl: string
  readonly prompt?: string
  readonly referenceAudioUrls?: readonly string[]
  readonly targetLanguage?: string
  readonly outputFormat?: SeedAudioOutputFormat
}

async function runOverVideo(
  job: ProgressJob,
  ctx: JobContext,
  id: typeof SEED_AUDIO_V2A_ID | typeof SEED_AUDIO_DUBBING_ID,
  d: SeedAudioVideoJob,
): Promise<{ result: SeedAudioResult; audioUrl: string; videoUrl: string; stored: StoredVideo; thumbnailUrl: string | null }> {
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 70 }, () => runSeedAudio(id, d))
  const audioUrl = await storeTrack(result.tracks[0]!, ctx, "audio")
  await setJobProgress(job, ctx.jobId, 80)
  // POST-PROVIDER: KIE delivered (and billed) the audio. The new sound replaces
  // the video's own (a soundtrack, a dub), laid over the picture as it came, and
  // the result is stored through the watermark step like every generated video.
  const stored = await runPostProcessing(async () => {
    const mergedPath = await mergeVideoAudio({
      videoUrl: d.videoUrl,
      audioTracks: [{ url: audioUrl, startTime: 0, volume: 100, sourceType: "audio" }],
      keepOriginalAudio: false,
    })
    try {
      return await watermarkLocalVideoAndUpload(mergedPath, ctx.jobId, ctx.jobUserId, ctx.shouldWatermark)
    } finally {
      await cleanupWorkDir(dirname(mergedPath))
    }
  })
  const videoUrl = stored.videoUrl
  const thumbnailUrl = await generateAndUploadThumbnail(videoUrl, ctx.jobId, ctx.jobUserId)
  return { result, audioUrl, videoUrl, stored, thumbnailUrl }
}

/** Video SFX on Seed Audio 1.5: a soundtrack (speech, effects, music) for the video, charged at the measured video's row. */
export async function runSeedAudioV2aJob(job: ProgressJob, ctx: JobContext, d: SeedAudioVideoJob): Promise<void> {
  const { result, audioUrl, videoUrl, stored, thumbnailUrl } = await runOverVideo(job, ctx, SEED_AUDIO_V2A_ID, d)
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { ...storedVideoFields(stored), audioUrl, thumbnailUrl, ...buildProviderMeta({ providerMs: result.providerMs, kieTaskId: result.taskId }) },
    provider: SEED_AUDIO_V2A_ID,
    ...(result.cost !== undefined ? { provider_cost: result.cost } : {}),
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  await createAssetFromJob(ctx.jobId, ctx.jobUserId)
  console.log(`[worker] Job ${ctx.jobId} completed (seed-audio video to audio): ${videoUrl}`)
}

/** Dubbing on Seed Audio 1.5: the dubbed speech over the video, charged at the measured video's row. */
export async function runSeedAudioDubbingJob(job: ProgressJob, ctx: JobContext, d: SeedAudioVideoJob): Promise<void> {
  const { result, audioUrl, videoUrl, stored, thumbnailUrl } = await runOverVideo(job, ctx, SEED_AUDIO_DUBBING_ID, d)
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: {
      ...storedVideoFields(stored),
      audioUrl,
      thumbnailUrl,
      targetLanguage: d.targetLanguage,
      ...buildProviderMeta({ providerMs: result.providerMs, kieTaskId: result.taskId }),
    },
    provider: SEED_AUDIO_DUBBING_ID,
    ...(result.cost !== undefined ? { provider_cost: result.cost } : {}),
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  await createAssetFromJob(ctx.jobId, ctx.jobUserId)
  console.log(`[worker] Job ${ctx.jobId} completed (seed-audio dubbing → ${d.targetLanguage}): ${videoUrl}`)
}

// ─── Separation ─────────────────────────────────────────────────────────────

export interface SeedAudioSeparationJob {
  readonly audioUrl: string
  readonly prompt?: string
  readonly outputFormat?: SeedAudioOutputFormat
  readonly bucketKey?: string
  /** The input's measured length (the route or the workflow run). */
  readonly durationSec?: number
}

export async function runSeedAudioSeparationJob(job: ProgressJob, ctx: JobContext, d: SeedAudioSeparationJob): Promise<void> {
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 80 }, () =>
    runSeedAudio(SEED_AUDIO_SEPARATION_ID, d),
  )
  const stored = await Promise.all(
    result.tracks.map(async (t, i) => ({ url: await storeTrack(t, ctx, `track-${i + 1}`), ...(t.layer ? { layer: t.layer } : {}) })),
  )
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { ...separationOutputFields(stored), ...buildProviderMeta({ providerMs: result.providerMs, kieTaskId: result.taskId }) },
    provider: SEED_AUDIO_SEPARATION_ID,
    ...(result.cost !== undefined ? { provider_cost: result.cost } : {}),
  })
  if (!ok) return
  // Charged for the tracks delivered: each is as long as the input.
  await settleAt(ctx, d.bucketKey, seedAudioSeparationChargeId(d.durationSec, stored.length))
  console.log(`[worker] Job ${ctx.jobId} completed (seed-audio separation): ${stored.length} track(s)`)
}
