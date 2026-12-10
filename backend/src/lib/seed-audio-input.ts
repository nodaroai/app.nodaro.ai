import {
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_LADDERS,
  SEED_AUDIO_SEPARATION_ID,
  SEED_AUDIO_V2A_ID,
  isSeedAudioDubbingLanguage,
  seedAudioCreditId,
  type SeedAudioId,
} from "@nodaro/shared/models"
import { safeUrlSchema } from "./url-validator.js"
import {
  checkSeedAudioSceneImage,
  checkSeedAudioVoices,
  measureSeedAudioSeparationInput,
  measureSeedAudioVideo,
  seedAudioPromptProblem,
  seedAudioReferenceProblem,
  seedAudioVoiceLockProblem,
} from "./seed-audio-checks.js"

/**
 * The workflow run's twin of the Seed Audio routes' pre-handlers: for a job
 * whose `provider` is a Seed Audio id, check what the model refuses and
 * measure what it is priced on, and stamp the row it holds (`bucketKey`) and
 * the measured length on the payload — BEFORE input_data is written and
 * before anything is reserved (the worker reads the jobs row). A refusal
 * leaves no jobs row. Any other job is left untouched.
 */

/** The Seed Audio id a job runs on, by its job name and `provider`; undefined for any other job. */
export function seedAudioJobId(jobName: string, payload: Record<string, unknown>): SeedAudioId | undefined {
  const provider = payload.provider
  if (jobName === "text-to-dialogue" && provider === SEED_AUDIO_DIALOGUE_ID) return SEED_AUDIO_DIALOGUE_ID
  if (jobName === "video-sfx" && provider === SEED_AUDIO_V2A_ID) return SEED_AUDIO_V2A_ID
  if (jobName === "dubbing" && provider === SEED_AUDIO_DUBBING_ID) return SEED_AUDIO_DUBBING_ID
  if (jobName === "audio-separation" && provider === SEED_AUDIO_SEPARATION_ID) return SEED_AUDIO_SEPARATION_ID
  return undefined
}

type Refusal = { readonly code: string; readonly message: string }

function urls(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && u.length > 0) : []
}

/** A reference voice or scene image that is not a link to a public host (a local path, a private address): its refusal. */
function unsafeReference(payload: Record<string, unknown>): string | undefined {
  const voices = urls(payload.referenceAudioUrls)
  const badVoice = voices.findIndex((u) => !safeUrlSchema.safeParse(u).success)
  if (badVoice >= 0) return `Reference voice ${badVoice + 1} is not a link Seed Audio 1.5 can read.`
  const image = payload.referenceImageUrl
  if (typeof image === "string" && image.length > 0 && !safeUrlSchema.safeParse(image).success) {
    return "The scene image is not a link Seed Audio 1.5 can read."
  }
  return undefined
}

export async function stampSeedAudioInput(jobName: string, payload: Record<string, unknown>): Promise<Refusal | undefined> {
  const id = seedAudioJobId(jobName, payload)
  if (!id) return undefined

  // Raw workflow JSON reaches here without a route's Zod: only an http(s) link
  // to a public host is probed, and a voice or scene image that is not one is refused.
  const unsafe = unsafeReference(payload)
  if (unsafe) return { code: "validation_error", message: unsafe }

  if (id === SEED_AUDIO_DIALOGUE_ID || id === SEED_AUDIO_V2A_ID) {
    const locked = seedAudioVoiceLockProblem()
    if (locked) return { code: "voice_not_available", message: locked }
    const promptProblem = seedAudioPromptProblem(payload.prompt, true)
    if (promptProblem) return { code: "validation_error", message: promptProblem }
    const refProblem = seedAudioReferenceProblem(id, urls(payload.referenceAudioUrls), payload.referenceImageUrl)
    if (refProblem) return { code: "validation_error", message: refProblem }
    const voices = await checkSeedAudioVoices(id, urls(payload.referenceAudioUrls))
    if (voices) return { code: voices.code, message: voices.message }
  }

  if (id === SEED_AUDIO_DIALOGUE_ID) {
    const image = await checkSeedAudioSceneImage(payload.referenceImageUrl)
    if (image) return { code: image.code, message: image.message }
    // The length is the model's: held at the ladder's default, charged for what it delivers.
    payload.bucketKey = seedAudioCreditId(id, SEED_AUDIO_LADDERS[id].defaultSec)
    return undefined
  }

  if (id === SEED_AUDIO_DUBBING_ID && !isSeedAudioDubbingLanguage(payload.targetLanguage)) {
    return { code: "validation_error", message: `Seed Audio 1.5 cannot dub into "${String(payload.targetLanguage ?? "")}".` }
  }

  if (id === SEED_AUDIO_V2A_ID || id === SEED_AUDIO_DUBBING_ID) {
    const videoUrl = typeof payload.videoUrl === "string" ? payload.videoUrl : ""
    if (!safeUrlSchema.safeParse(videoUrl).success) {
      return { code: "invalid_media_duration", message: "Connect a video: Seed Audio 1.5 needs one." }
    }
    const measured = await measureSeedAudioVideo(id, videoUrl)
    if (!measured.ok) return { code: measured.code, message: measured.message }
    payload.durationSec = measured.durationSec
    payload.bucketKey = measured.creditId
    return undefined
  }

  // Separation.
  const promptProblem = seedAudioPromptProblem(payload.prompt, false)
  if (promptProblem) return { code: "validation_error", message: promptProblem }
  const audioUrl = typeof payload.audioUrl === "string" ? payload.audioUrl : ""
  if (!safeUrlSchema.safeParse(audioUrl).success) {
    return { code: "invalid_media_duration", message: "Connect an audio track: Seed Audio 1.5 needs one." }
  }
  const measured = await measureSeedAudioSeparationInput(audioUrl)
  if (!measured.ok) return { code: measured.code, message: measured.message }
  payload.durationSec = measured.durationSec
  payload.bucketKey = measured.creditId
  return undefined
}

/** The row a stamped Seed Audio payload reserves; undefined for any other job. */
export function seedAudioReserveId(jobName: string, payload: Record<string, unknown>): string | undefined {
  return seedAudioJobId(jobName, payload) && typeof payload.bucketKey === "string" ? payload.bucketKey : undefined
}
