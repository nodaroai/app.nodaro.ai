import {
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_LIMITS,
  SEED_AUDIO_NEEDS_SPOKEN_LINE,
  SEED_AUDIO_SEPARATION_ID,
  checkRefAudioRules,
  seedAudioCreditId,
  seedAudioPromptHasSpokenLine,
  seedAudioSeparationHeldCreditId,
  type RefAudioProbe,
  type SeedAudioId,
} from "@nodaro/shared/models"
import { CLIP_PRICE_GRACE_SEC } from "@nodaro/shared/media"
import { readProbeSource } from "../providers/video/ffmpeg-utils.js"
import { probeLinkRefusal, type ProbeLinkRefusalCode } from "../providers/video/probe-guard.js"
import { probeClipLengthSec } from "./video-utility-probe.js"
import { PRE_CHARGE_PROBE_TIMEOUT_MS } from "./pre-charge-probe-bounds.js"
import { providersCanFetchOwnMedia } from "./own-media-reachability.js"
import { probeImageSource } from "./image-source-probe.js"
import { judgeUnnamedVoices } from "./voice-policy.js"

/**
 * Seed Audio 1.5: every limit the model states, checked on every door that
 * starts a run (the routes, the workflow run) BEFORE anything is held — the
 * prompt's spoken line, the reference voices, the scene image's exclusivity,
 * the input video's and the input audio's length and size, the video's
 * container, frame rate and picture size — and the price row the run
 * holds, read from the measured length (`@nodaro/shared` seed-audio.ts).
 *
 * A probe that fails refuses the run, never prices a guess: a host that could
 * not be looked up for now, or a read that ran out of time, is the retryable
 * 503 every measuring route answers (`probeLinkRefusal`); anything else a 400.
 */

export type SeedAudioRefusal = {
  readonly ok: false
  readonly code:
    | "validation_error"
    | "invalid_media_duration"
    | "media_duration_out_of_range"
    | "audio_format_unsupported"
    | "audio_too_short"
    | "audio_too_long"
    | "audio_total_too_long"
    | ProbeLinkRefusalCode
  readonly message: string
}

/** The dialogue row a delivery of `deliveredSec` is charged at: its length less the 0.05 s a hair past a row is forgiven. */
export function seedAudioDialogueChargeId(deliveredSec: number | undefined): string | undefined {
  if (!(typeof deliveredSec === "number" && deliveredSec > 0)) return undefined
  return seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, Math.max(Number.MIN_VALUE, deliveredSec - CLIP_PRICE_GRACE_SEC))
}

/** A request's probe bounds: each read at most PRE_CHARGE_PROBE_TIMEOUT_MS, all of them before `deadlineAt`. */
export interface SeedAudioProbeBounds {
  readonly deadlineAt?: number
}

/** One read's time: its own bound cut to what is left of the deadline; a deadline already past fails as timed out. */
function probeTimeoutMs(bounds: SeedAudioProbeBounds): number {
  if (bounds.deadlineAt === undefined) return PRE_CHARGE_PROBE_TIMEOUT_MS
  const left = bounds.deadlineAt - Date.now()
  if (left <= 0) throw Object.assign(new Error("seed audio probe: out of time"), { timedOut: true })
  return Math.min(PRE_CHARGE_PROBE_TIMEOUT_MS, left)
}

interface SeedAudioFileProbe {
  readonly formatNames: readonly string[]
  readonly durationSec?: number
  readonly sizeBytes?: number
  readonly width?: number
  readonly height?: number
  readonly fps?: number
}

const positive = (v: unknown): number | undefined => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : Number.NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** ffprobe's `num/den` frame rate, or undefined. */
function frameRate(v: unknown): number | undefined {
  if (typeof v !== "string") return undefined
  const [num, den] = v.split("/").map(Number)
  if (num === undefined || den === undefined || !(den > 0)) return undefined
  return positive(num / den)
}

/**
 * ONE ffprobe read of a file the model limits — its container, length and
 * size and, for a video, its first picture's size and frame rate — under the
 * pre-charge bounds. A field the file does not state is absent, never guessed.
 */
export async function probeSeedAudioFile(url: string, bounds: SeedAudioProbeBounds, video: boolean): Promise<SeedAudioFileProbe> {
  const timeoutMs = probeTimeoutMs(bounds)
  const entries = video
    ? ["-select_streams", "v:0", "-show_entries", "format=format_name,duration,size:stream=width,height,avg_frame_rate,r_frame_rate"]
    : ["-show_entries", "format=format_name,duration,size"]
  const output = await readProbeSource(
    url,
    (input, probe) => probe.run(["-v", "error", ...probe.inputArgs, ...entries, "-of", "json", input], { timeoutMs }),
    { downloadTimeoutMs: timeoutMs },
  )
  const parsed = JSON.parse(output) as {
    format?: { format_name?: string; duration?: string; size?: string }
    streams?: { width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string }[]
  }
  const stream = parsed.streams?.[0]
  const durationSec = positive(parsed.format?.duration)
  const sizeBytes = positive(parsed.format?.size)
  const width = positive(stream?.width)
  const height = positive(stream?.height)
  const fps = frameRate(stream?.avg_frame_rate) ?? frameRate(stream?.r_frame_rate)
  return {
    formatNames: (parsed.format?.format_name ?? "").split(",").map((n) => n.trim()).filter((n) => n.length > 0),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(fps !== undefined ? { fps } : {}),
  }
}

const MB = 1024 * 1024

/**
 * Seed Audio 1.5 speaks in voices the platform cannot judge (ones it picks, or
 * clones of the reference voices it is given), so a voice lock refuses its
 * speaking models — dialogue and video to audio — as it refuses a dub. No
 * lock: undefined.
 */
export const SEED_AUDIO_VOICE_LOCK_MESSAGE = "Seed Audio 1.5 speech is not available on this deployment."
export function seedAudioVoiceLockProblem(): string | undefined {
  return judgeUnnamedVoices().allowed ? undefined : SEED_AUDIO_VOICE_LOCK_MESSAGE
}

/** A prompt the model refuses: none, too long, or no quoted line to speak (dialogue, video to audio). */
export function seedAudioPromptProblem(prompt: unknown, needsSpokenLine: boolean): string | undefined {
  const text = typeof prompt === "string" ? prompt.trim() : ""
  if (needsSpokenLine && text.length === 0) return "Seed Audio 1.5 needs a prompt."
  if (text.length > SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS) {
    return `The prompt is ${text.length} characters; Seed Audio 1.5 takes at most ${SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS}.`
  }
  if (needsSpokenLine && !seedAudioPromptHasSpokenLine(text)) return SEED_AUDIO_NEEDS_SPOKEN_LINE
  return undefined
}

/** The reference voices and the scene image, as the model takes them (dialogue, video to audio). */
export function seedAudioReferenceProblem(
  id: SeedAudioId,
  referenceAudioUrls: readonly unknown[] | undefined,
  referenceImageUrl: unknown,
): string | undefined {
  const voices = (referenceAudioUrls ?? []).filter((u) => typeof u === "string" && u.length > 0)
  if (voices.length > SEED_AUDIO_LIMITS.VOICE_REFS_MAX) {
    return `Seed Audio 1.5 takes at most ${SEED_AUDIO_LIMITS.VOICE_REFS_MAX} reference voices; ${voices.length} were connected.`
  }
  const hasImage = typeof referenceImageUrl === "string" && referenceImageUrl.length > 0
  if (hasImage && id !== "seed-audio-1-5") return "Only Seed Audio 1.5 dialogue takes a scene image."
  if (hasImage && voices.length > 0) return "Seed Audio 1.5 takes reference voices or a scene image, not both: disconnect one."
  return undefined
}

/**
 * Probe the reference voices and check them against the model's rule (2–30 s
 * and 15 MB each, 180 s together, MP3 / WAV or converted). Every probe runs
 * under the pre-charge bounds; a read that ran out of time is the retryable
 * refusal, never a pass.
 */
export async function checkSeedAudioVoices(
  id: SeedAudioId,
  urls: readonly unknown[] | undefined,
  bounds: SeedAudioProbeBounds = {},
): Promise<SeedAudioRefusal | undefined> {
  const voices = (urls ?? []).filter((u): u is string => typeof u === "string" && u.length > 0).slice(0, SEED_AUDIO_LIMITS.VOICE_REFS_MAX)
  if (voices.length === 0) return undefined
  const settled = await Promise.allSettled(voices.map((u) => probeSeedAudioFile(u, bounds, false)))
  for (const r of settled) {
    if (r.status === "rejected") {
      const refused = probeLinkRefusal(r.reason)
      if (refused) return { ok: false, ...refused }
    }
  }
  const tooBig = settled.findIndex((r) => r.status === "fulfilled" && (r.value.sizeBytes ?? 0) > SEED_AUDIO_LIMITS.VOICE_REF_MAX_BYTES)
  if (tooBig >= 0) {
    return { ok: false, code: "validation_error", message: `Reference voice ${tooBig + 1} is over ${SEED_AUDIO_LIMITS.VOICE_REF_MAX_BYTES / MB} MB; Seed Audio 1.5 takes voices up to that size.` }
  }
  const probes: RefAudioProbe[] = settled.map((r) => (r.status === "fulfilled"
    ? { formatNames: [...r.value.formatNames], ...(r.value.durationSec !== undefined ? { durationSec: r.value.durationSec } : {}) }
    : {}))
  const verdict = checkRefAudioRules(id, probes, { canConvert: providersCanFetchOwnMedia() })
  return verdict.ok ? undefined : { ok: false, code: verdict.code, message: verdict.message }
}

/**
 * The scene image of a dialogue run: under 10 MB, 300-6000 px a side, an
 * aspect ratio of 0.4-2.5. An image whose size could not be read passes (the
 * model is the last word); one read outside a limit is refused.
 */
export async function checkSeedAudioSceneImage(url: unknown): Promise<SeedAudioRefusal | undefined> {
  if (typeof url !== "string" || url.length === 0) return undefined
  const probe = await probeImageSource(url)
  const L = SEED_AUDIO_LIMITS
  if (probe.sizeBytes !== undefined && probe.sizeBytes >= L.SCENE_IMAGE_MAX_BYTES) {
    return { ok: false, code: "validation_error", message: "Seed Audio 1.5 takes a scene image under 10 MB." }
  }
  const size = probe.size
  if (!size) return undefined
  const { width, height } = size
  if (Math.min(width, height) < L.SCENE_IMAGE_MIN_SIDE_PX || Math.max(width, height) > L.SCENE_IMAGE_MAX_SIDE_PX) {
    return {
      ok: false,
      code: "validation_error",
      message: `The scene image is ${width}×${height}; Seed Audio 1.5 takes ${L.SCENE_IMAGE_MIN_SIDE_PX} to ${L.SCENE_IMAGE_MAX_SIDE_PX} pixels a side.`,
    }
  }
  const aspect = width / height
  if (aspect < L.SCENE_IMAGE_MIN_ASPECT || aspect > L.SCENE_IMAGE_MAX_ASPECT) {
    return {
      ok: false,
      code: "validation_error",
      message: `The scene image's shape (${width}×${height}) is outside what Seed Audio 1.5 takes: width over height from ${L.SCENE_IMAGE_MIN_ASPECT} to ${L.SCENE_IMAGE_MAX_ASPECT}.`,
    }
  }
  return undefined
}

export type SeedAudioMeasure =
  | { readonly ok: true; readonly durationSec: number; readonly creditId: string }
  | SeedAudioRefusal

/**
 * Measure the input video of a video-to-audio or dubbing run (4–360 s) and
 * name the row it is held and charged at: its length less the 0.05 s a hair
 * past a row is forgiven.
 */
export async function measureSeedAudioVideo(
  id: SeedAudioId,
  videoUrl: string,
  bounds: { readonly deadlineAt?: number } = {},
): Promise<SeedAudioMeasure> {
  let seconds: number
  try {
    seconds = await probeClipLengthSec(videoUrl, {
      reading: "container",
      timeoutMs: PRE_CHARGE_PROBE_TIMEOUT_MS,
      ...(bounds.deadlineAt !== undefined ? { deadlineAt: bounds.deadlineAt } : {}),
    })
  } catch (err) {
    const refused = probeLinkRefusal(err)
    if (refused) return { ok: false, ...refused }
    return { ok: false, code: "invalid_media_duration", message: "Could not read the video. The file may be corrupted or an unsupported format." }
  }
  const range = rangeProblem(seconds, SEED_AUDIO_LIMITS.VIDEO_MIN_SEC, SEED_AUDIO_LIMITS.VIDEO_MAX_SEC, "video")
  if (range) return range
  const shape = await checkSeedAudioVideoShape(videoUrl, bounds)
  if (shape) return shape
  return { ok: true, durationSec: seconds, creditId: seedAudioCreditId(id, Math.max(Number.MIN_VALUE, seconds - CLIP_PRICE_GRACE_SEC)) }
}

/** The tolerance on a frame rate a container states a hair off its nominal one (59.94 for 60, 11.99 for 12). */
const FPS_TOLERANCE = 0.1

/**
 * The input video's container (MP4 / MOV), size (200 MB), frame rate (12–60)
 * and picture size (about 480p–1080p in pixels). A field the file does not
 * state passes (the model is the last word); one stated outside a limit is
 * refused. A read that failed for a reason of the link's own is its refusal;
 * any other failure passes, since the length was already read.
 */
export async function checkSeedAudioVideoShape(videoUrl: string, bounds: SeedAudioProbeBounds = {}): Promise<SeedAudioRefusal | undefined> {
  let probe: SeedAudioFileProbe
  try {
    probe = await probeSeedAudioFile(videoUrl, bounds, true)
  } catch (err) {
    const refused = probeLinkRefusal(err)
    return refused ? { ok: false, ...refused } : undefined
  }
  const L = SEED_AUDIO_LIMITS
  if (probe.formatNames.length > 0 && !probe.formatNames.some((f) => f === "mp4" || f === "mov")) {
    return { ok: false, code: "validation_error", message: "Seed Audio 1.5 takes an MP4 or MOV video." }
  }
  if (probe.sizeBytes !== undefined && probe.sizeBytes > L.VIDEO_MAX_BYTES) {
    return { ok: false, code: "validation_error", message: `The video is over ${L.VIDEO_MAX_BYTES / MB} MB; Seed Audio 1.5 takes videos up to that size.` }
  }
  if (probe.fps !== undefined && (probe.fps < L.VIDEO_MIN_FPS - FPS_TOLERANCE || probe.fps > L.VIDEO_MAX_FPS + FPS_TOLERANCE)) {
    return { ok: false, code: "validation_error", message: `The video runs at ${Math.round(probe.fps * 100) / 100} fps; Seed Audio 1.5 takes ${L.VIDEO_MIN_FPS} to ${L.VIDEO_MAX_FPS} fps.` }
  }
  if (probe.width !== undefined && probe.height !== undefined) {
    const pixels = probe.width * probe.height
    if (pixels < L.VIDEO_MIN_PIXELS || pixels > L.VIDEO_MAX_PIXELS) {
      return { ok: false, code: "validation_error", message: `The video is ${probe.width}×${probe.height}; Seed Audio 1.5 takes about 480p to 1080p.` }
    }
  }
  return undefined
}

/**
 * Measure the audio of a separation run (MP3 / WAV, 2–360 s) and name the row
 * it is HELD at: three tracks of it (the split the model makes with no
 * prompt). The worker charges the tracks it delivers.
 */
export async function measureSeedAudioSeparationInput(audioUrl: string, bounds: SeedAudioProbeBounds = {}): Promise<SeedAudioMeasure> {
  let probe: SeedAudioFileProbe
  try {
    probe = await probeSeedAudioFile(audioUrl, bounds, false)
  } catch (err) {
    const refused = probeLinkRefusal(err)
    if (refused) return { ok: false, ...refused }
    return { ok: false, code: "invalid_media_duration", message: "Could not read the audio. The file may be corrupted or an unsupported format." }
  }
  const formats = probe.formatNames
  if (formats.length > 0 && !formats.some((f) => f === "mp3" || f === "wav")) {
    return { ok: false, code: "audio_format_unsupported", message: "Seed Audio 1.5 separates MP3 or WAV audio only." }
  }
  if (probe.sizeBytes !== undefined && probe.sizeBytes > SEED_AUDIO_LIMITS.SEPARATION_MAX_BYTES) {
    return { ok: false, code: "validation_error", message: `The audio is over ${SEED_AUDIO_LIMITS.SEPARATION_MAX_BYTES / MB} MB; Seed Audio 1.5 separates files up to that size.` }
  }
  const seconds = probe.durationSec ?? 0
  const range = rangeProblem(seconds, SEED_AUDIO_LIMITS.SEPARATION_MIN_SEC, SEED_AUDIO_LIMITS.SEPARATION_MAX_SEC, "audio")
  if (range) return range
  return { ok: true, durationSec: seconds, creditId: seedAudioSeparationHeldCreditId(Math.max(Number.MIN_VALUE, seconds - CLIP_PRICE_GRACE_SEC)) }
}

function rangeProblem(seconds: number, minSec: number, maxSec: number, what: "video" | "audio"): SeedAudioRefusal | undefined {
  if (!(seconds > 0)) {
    return { ok: false, code: "invalid_media_duration", message: `The ${what} has no detectable duration. The file may be corrupted or an unsupported format.` }
  }
  if (seconds < minSec - CLIP_PRICE_GRACE_SEC || seconds > maxSec + CLIP_PRICE_GRACE_SEC) {
    return {
      ok: false,
      code: "media_duration_out_of_range",
      message: `The ${what} is ${Math.round(seconds * 10) / 10} seconds; Seed Audio 1.5 takes ${minSec} to ${maxSec} seconds.`,
    }
  }
  return undefined
}

/**
 * The row a finished separation is charged at: every returned track is as long
 * as the input, so the track-seconds are the tracks times the input's length.
 */
export function seedAudioSeparationChargeId(inputSec: number | undefined, tracks: number): string | undefined {
  if (!(typeof inputSec === "number" && inputSec > 0) || !(tracks > 0)) return undefined
  return seedAudioCreditId(SEED_AUDIO_SEPARATION_ID, Math.max(Number.MIN_VALUE, inputSec - CLIP_PRICE_GRACE_SEC) * tracks)
}
