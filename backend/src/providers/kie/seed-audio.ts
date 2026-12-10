/**
 * Seed Audio 1.5 on KIE (ByteDance): four market models, each a
 * `POST /api/v1/jobs/createTask` then record-info, each answering one audio
 * file (separation: one file per track) in `resultJson.resultUrls`.
 * Docs: https://docs.kie.ai/market/bytedance/seed-audio-1-5-text-to-audio.md
 * (and -video-to-audio, -video-dubbing, -audio-separation).
 *
 * Wire notes (`providers/kie/CLAUDE.md`):
 *  - every input is allow-listed per model: a field the model does not use is
 *    a 422 ("an empty string also counts as sent"), so each body below names
 *    only its model's fields and leaves out an empty one;
 *  - dialogue takes reference voices OR one scene image, never both;
 *  - `output_format` is `mp3` (the default, left out) or `wav`;
 *  - a separation's `resultObject.layers_data` names each track (`speaker`,
 *    `sfx`, `bgm`) in the order of `resultUrls`;
 *  - output links expire after 14 days: the worker stores them at once.
 *
 * Every limit a file states (length, size, container, frame rate, picture
 * size) is refused before the hold (`lib/seed-audio-checks.ts`); what a file
 * does not state is left to the model. The builders below are the last stop
 * for the pairs KIE refuses.
 */
import {
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_KIE_MODELS,
  SEED_AUDIO_LIMITS,
  SEED_AUDIO_SEPARATION_ID,
  SEED_AUDIO_V2A_ID,
  isSeedAudioDubbingLanguage,
  type SeedAudioId,
  type SeedAudioOutputFormat,
} from "@nodaro/shared/models"
import { createSanitizedError, runKieTask, MAX_POLL_ATTEMPTS_VIDEO } from "./client.js"
import { SOUND_ONLY_SEND } from "./content-check-fields.js"
import { KIE_CREDIT_USD } from "./models.js"
import { kieTaskCreditsConsumed } from "./image-cost.js"
import { prepareReferenceAudioUrls } from "./reference-audio-convert.js"
import type { ReconcileOpts } from "../provider.interface.js"

/** What a Seed Audio run asks for. Each model reads only its own fields. */
export interface SeedAudioRequest {
  /** Dialogue, video to audio: the scene, with every spoken line in double quotes. Separation: the tracks wanted (optional). */
  readonly prompt?: string
  /** Dialogue, video to audio: up to 6 reference voices, referred to in the prompt in this order. */
  readonly referenceAudioUrls?: readonly string[]
  /** Dialogue only, never with voices: one image of the scene. */
  readonly referenceImageUrl?: string
  /** Video to audio, dubbing: the video. */
  readonly videoUrl?: string
  /** Separation: the audio to split. */
  readonly audioUrl?: string
  /** Dubbing: the language to dub into. */
  readonly targetLanguage?: string
  readonly outputFormat?: SeedAudioOutputFormat
}

function nonEmpty(v: string | undefined): v is string {
  return typeof v === "string" && v.trim().length > 0
}

function outputFormatField(format: SeedAudioOutputFormat | undefined): Record<string, unknown> {
  // `mp3` is KIE's default: left out, so the body is the plainest the model takes.
  return format === "wav" ? { output_format: "wav" } : {}
}

/** The allow-listed `input` body `id` takes. Throws on what KIE would refuse. */
export function buildSeedAudioInput(id: SeedAudioId, req: SeedAudioRequest): Record<string, unknown> {
  const voices = (req.referenceAudioUrls ?? []).filter(nonEmpty)
  if (voices.length > SEED_AUDIO_LIMITS.VOICE_REFS_MAX) {
    throw new Error(`Seed Audio 1.5 takes at most ${SEED_AUDIO_LIMITS.VOICE_REFS_MAX} reference voices.`)
  }
  const prompt = req.prompt?.trim()
  if (prompt && prompt.length > SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS) {
    throw new Error(`Seed Audio 1.5 takes a prompt of at most ${SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS} characters.`)
  }
  switch (id) {
    case SEED_AUDIO_DIALOGUE_ID: {
      if (!prompt) throw new Error("Seed Audio 1.5 needs a prompt.")
      if (voices.length > 0 && nonEmpty(req.referenceImageUrl)) {
        throw new Error("Seed Audio 1.5 takes reference voices or a scene image, not both.")
      }
      return {
        prompt,
        ...(voices.length > 0 ? { reference_audio_urls: voices } : {}),
        ...(nonEmpty(req.referenceImageUrl) ? { reference_image_url: req.referenceImageUrl } : {}),
        ...outputFormatField(req.outputFormat),
      }
    }
    case SEED_AUDIO_V2A_ID: {
      if (!prompt) throw new Error("Seed Audio 1.5 needs a prompt.")
      if (!nonEmpty(req.videoUrl)) throw new Error("Seed Audio 1.5 needs a video.")
      return {
        prompt,
        video_url: req.videoUrl,
        ...(voices.length > 0 ? { reference_audio_urls: voices } : {}),
        ...outputFormatField(req.outputFormat),
      }
    }
    case SEED_AUDIO_DUBBING_ID: {
      if (!nonEmpty(req.videoUrl)) throw new Error("Seed Audio 1.5 needs a video to dub.")
      if (!isSeedAudioDubbingLanguage(req.targetLanguage)) {
        throw new Error(`Seed Audio 1.5 cannot dub into "${String(req.targetLanguage)}".`)
      }
      return { video_url: req.videoUrl, target_language: req.targetLanguage, ...outputFormatField(req.outputFormat) }
    }
    case SEED_AUDIO_SEPARATION_ID: {
      if (!nonEmpty(req.audioUrl)) throw new Error("Seed Audio 1.5 needs audio to separate.")
      return { audio_url: req.audioUrl, ...(prompt ? { prompt } : {}), ...outputFormatField(req.outputFormat) }
    }
  }
}

/** One track of a finished run: its URL and, for a separation, what it holds. */
export interface SeedAudioTrack {
  readonly url: string
  /** Separation: `speaker`, `sfx`, `bgm` or the model's own name for a prompted track. */
  readonly layer?: string
}

export interface SeedAudioResult {
  readonly tracks: readonly SeedAudioTrack[]
  /** KIE's `creditsConsumed` for the task, when it says. */
  readonly kieCredits?: number
  /** What it cost us in USD (KIE's own figure). */
  readonly cost?: number
  readonly providerMs?: number
  readonly taskId?: string
}

/** A finished task's `resultJson` → its tracks, in order. Throws a sanitized error when it names none. */
export function seedAudioTracksOf(resultJson: unknown, label: string): SeedAudioTrack[] {
  const rj = (resultJson ?? {}) as { resultUrls?: unknown; resultObject?: { layers_data?: unknown } }
  const urls = Array.isArray(rj.resultUrls) ? rj.resultUrls.filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u)) : []
  if (urls.length === 0) throw createSanitizedError("Seed Audio task succeeded but returned no audio", label)
  const layers = Array.isArray(rj.resultObject?.layers_data) ? rj.resultObject!.layers_data as unknown[] : []
  return urls.map((url, i) => {
    const layer = layers[i]
    return typeof layer === "string" && layer.length > 0 ? { url, layer } : { url }
  })
}

/** KIE credits → USD; undefined for none. */
export function seedAudioKieCostUsd(kieCredits: number | undefined): number | undefined {
  return kieCredits === undefined ? undefined : Math.round(kieCredits * KIE_CREDIT_USD * 1e6) / 1e6
}

const LABELS: Readonly<Record<SeedAudioId, string>> = {
  [SEED_AUDIO_DIALOGUE_ID]: "Dialogue generation",
  [SEED_AUDIO_V2A_ID]: "Video sound generation",
  [SEED_AUDIO_DUBBING_ID]: "Dubbing",
  [SEED_AUDIO_SEPARATION_ID]: "Audio separation",
}

/**
 * Run one Seed Audio task on KIE and read its tracks. Reference voices in a
 * format the model does not take are converted to MP3 first
 * (`VIDEO_REF_AUDIO_RULES`, the same conversion the video models use).
 */
export async function runSeedAudio(
  id: SeedAudioId,
  req: SeedAudioRequest,
  reconcileOpts?: ReconcileOpts,
): Promise<SeedAudioResult> {
  const voices = await prepareReferenceAudioUrls(id, (req.referenceAudioUrls ?? []).filter(nonEmpty))
  const input = buildSeedAudioInput(id, { ...req, referenceAudioUrls: voices })
  const { resultJson, rawRecordInfo, providerMs, taskId } = await runKieTask(
    SEED_AUDIO_KIE_MODELS[id],
    input,
    SOUND_ONLY_SEND,
    MAX_POLL_ATTEMPTS_VIDEO,
    undefined,
    { ...reconcileOpts, modelKey: id },
  )
  const tracks = seedAudioTracksOf(resultJson, LABELS[id])
  const kieCredits = kieTaskCreditsConsumed(rawRecordInfo)
  const cost = seedAudioKieCostUsd(kieCredits)
  return {
    tracks,
    ...(kieCredits !== undefined ? { kieCredits } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(providerMs !== undefined ? { providerMs } : {}),
    ...(taskId ? { taskId } : {}),
  }
}
