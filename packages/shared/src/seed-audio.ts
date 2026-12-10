/**
 * Seed Audio 1.5 (ByteDance, served by KIE): four models, each a provider on
 * a node that already exists. One module for their ids, their limits and
 * their prices, read by the routes, the workflow run, the workers, the
 * editor and the estimates alike.
 *
 * | Our id                       | KIE model                                   | Node             |
 * |------------------------------|---------------------------------------------|------------------|
 * | `seed-audio-1-5`             | `bytedance/seed-audio-1-5-text-to-audio`    | Text to Dialogue |
 * | `seed-audio-1-5-v2a`         | `bytedance/seed-audio-1-5-video-to-audio`   | Video SFX        |
 * | `seed-audio-1-5-dubbing`     | `bytedance/seed-audio-1-5-video-dubbing`    | Dubbing          |
 * | `seed-audio-1-5-separation`  | `bytedance/seed-audio-1-5-audio-separation` | Audio Separation |
 *
 * Prices are per second of output, one `model_pricing` row per billed length
 * (`<id>:<n>s`), each the per-second rate below times the seconds, rounded UP
 * to a whole credit. Base credits, as the price table seeds them:
 *  - dialogue: 1.125 a second, held at 60 s (the model states no length up
 *    front) and charged for the seconds it delivers, 1–180 s;
 *  - video to audio: 6.75 a second of the input video (the soundtrack is as
 *    long as the video), 4–360 s;
 *  - dubbing: 4.5 a second of the input video, 4–360 s;
 *  - separation: 0.375 a second of every track it returns, added up, in
 *    started blocks of 10 track-seconds; held at three tracks (the split it
 *    makes when no prompt describes others) and charged for the tracks it
 *    delivers.
 */

/** Our provider ids — each IS its catalog id and the base of its credit ids. */
export const SEED_AUDIO_DIALOGUE_ID = "seed-audio-1-5" as const
export const SEED_AUDIO_V2A_ID = "seed-audio-1-5-v2a" as const
export const SEED_AUDIO_DUBBING_ID = "seed-audio-1-5-dubbing" as const
export const SEED_AUDIO_SEPARATION_ID = "seed-audio-1-5-separation" as const

export const SEED_AUDIO_IDS = [
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_V2A_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_SEPARATION_ID,
] as const
export type SeedAudioId = typeof SEED_AUDIO_IDS[number]

/** KIE's model name for each of our ids. */
export const SEED_AUDIO_KIE_MODELS: Readonly<Record<SeedAudioId, string>> = {
  [SEED_AUDIO_DIALOGUE_ID]: "bytedance/seed-audio-1-5-text-to-audio",
  [SEED_AUDIO_V2A_ID]: "bytedance/seed-audio-1-5-video-to-audio",
  [SEED_AUDIO_DUBBING_ID]: "bytedance/seed-audio-1-5-video-dubbing",
  [SEED_AUDIO_SEPARATION_ID]: "bytedance/seed-audio-1-5-audio-separation",
}

export function isSeedAudioId(value: unknown): value is SeedAudioId {
  return typeof value === "string" && (SEED_AUDIO_IDS as readonly string[]).includes(value)
}

/** The file every Seed Audio model returns: MP3 (the default) or WAV. */
export const SEED_AUDIO_OUTPUT_FORMATS = ["mp3", "wav"] as const
export type SeedAudioOutputFormat = typeof SEED_AUDIO_OUTPUT_FORMATS[number]
export const DEFAULT_SEED_AUDIO_OUTPUT_FORMAT: SeedAudioOutputFormat = "mp3"

/** The languages Seed Audio dubs into (KIE's `target_language`). The source speech must be Chinese or English. */
export const SEED_AUDIO_DUBBING_LANGUAGES = [
  { code: "zh", label: "Chinese" },
  { code: "en", label: "English" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "de", label: "German" },
  { code: "fr", label: "French" },
  { code: "pt-BR", label: "Portuguese (Brazil)" },
  { code: "pt-PT", label: "Portuguese (Portugal)" },
  { code: "es-ES", label: "Spanish (Spain)" },
  { code: "es-MX", label: "Spanish (Mexico)" },
  { code: "it", label: "Italian" },
  { code: "ru", label: "Russian" },
  { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" },
  { code: "tr", label: "Turkish" },
  { code: "sv", label: "Swedish" },
  { code: "fi", label: "Finnish" },
  { code: "da", label: "Danish" },
  { code: "no", label: "Norwegian" },
  { code: "cs", label: "Czech" },
  { code: "hu", label: "Hungarian" },
  { code: "el", label: "Greek" },
  { code: "ro", label: "Romanian" },
  { code: "ar", label: "Arabic" },
  { code: "hi", label: "Hindi" },
  { code: "th", label: "Thai" },
  { code: "id", label: "Indonesian" },
  { code: "vi", label: "Vietnamese" },
  { code: "ms", label: "Malay" },
  { code: "fil", label: "Filipino" },
] as const
export type SeedAudioDubbingLanguage = typeof SEED_AUDIO_DUBBING_LANGUAGES[number]["code"]
export const SEED_AUDIO_DUBBING_LANGUAGE_CODES: readonly SeedAudioDubbingLanguage[] =
  SEED_AUDIO_DUBBING_LANGUAGES.map((l) => l.code)

export function isSeedAudioDubbingLanguage(value: unknown): value is SeedAudioDubbingLanguage {
  return typeof value === "string" && (SEED_AUDIO_DUBBING_LANGUAGE_CODES as readonly string[]).includes(value)
}

/** The model's own limits (KIE's schema), refused before anything is held. */
export const SEED_AUDIO_LIMITS = {
  /** `prompt`, every model that takes one. */
  PROMPT_MAX_CHARS: 10_000,
  /** Reference voices (dialogue, video to audio): MP3 / WAV, 2–30 s and 15 MB each, 180 s together. */
  VOICE_REFS_MAX: 6,
  VOICE_REF_MIN_SEC: 2,
  VOICE_REF_MAX_SEC: 30,
  VOICE_REF_MAX_BYTES: 15 * 1024 * 1024,
  VOICE_REFS_TOTAL_MAX_SEC: 180,
  /** The scene image (dialogue only, never with voices): under 10 MB, 300–6000 px a side, aspect 0.4–2.5. */
  SCENE_IMAGE_MAX_BYTES: 10 * 1024 * 1024,
  SCENE_IMAGE_MIN_SIDE_PX: 300,
  SCENE_IMAGE_MAX_SIDE_PX: 6000,
  SCENE_IMAGE_MIN_ASPECT: 0.4,
  SCENE_IMAGE_MAX_ASPECT: 2.5,
  /** The input video (video to audio, dubbing): MP4 / MOV, 4–360 s, 200 MB, 12–60 fps, about 480p–1080p. */
  VIDEO_MIN_SEC: 4,
  VIDEO_MAX_SEC: 360,
  VIDEO_MAX_BYTES: 200 * 1024 * 1024,
  VIDEO_MIN_FPS: 12,
  VIDEO_MAX_FPS: 60,
  VIDEO_MIN_PIXELS: 407_696,
  VIDEO_MAX_PIXELS: 2_086_876,
  /** The audio to separate: MP3 / WAV, 2–360 s, 90 MB. */
  SEPARATION_MIN_SEC: 2,
  SEPARATION_MAX_SEC: 360,
  SEPARATION_MAX_BYTES: 90 * 1024 * 1024,
} as const

/**
 * The words a dialogue or soundtrack prompt must speak: the model refuses a
 * prompt with no quoted line ("prompts with only music or sound effects are
 * rejected"). Straight, curly, low-high („…“), angle («…») or corner (「…」) quotes
 * around at least one character.
 */
export function seedAudioPromptHasSpokenLine(prompt: string): boolean {
  return /["“„«][^"“”„«»]+["”“»]/.test(prompt) || /[「『][^「」『』]+[」』]/.test(prompt)
}

/** The sentence every door answers a prompt with no quoted line. */
export const SEED_AUDIO_NEEDS_SPOKEN_LINE =
  'Seed Audio 1.5 needs at least one line to speak, in double quotes (for example: Woman: "Come in."). A prompt with only music or sound effects is refused.'

// ─── Prices ──────────────────────────────────────────────────────────────────

/** One model's per-second price ladder. */
export interface SeedAudioLadder {
  /** The id the rows are named after (`<id>:<n>s`). */
  readonly id: SeedAudioId
  /** BASE credits a second (separation: a second of track). */
  readonly perSecond: number
  /** The length one row covers: 1 s, or 10 track-seconds for separation. */
  readonly stepSec: number
  /** The longest billed length, in seconds. */
  readonly maxSec: number
  /** The length a run is held at when its length is not known before it runs (dialogue, separation's default). */
  readonly defaultSec: number
}

export const SEED_AUDIO_LADDERS: Readonly<Record<SeedAudioId, SeedAudioLadder>> = {
  [SEED_AUDIO_DIALOGUE_ID]: { id: SEED_AUDIO_DIALOGUE_ID, perSecond: 1.125, stepSec: 1, maxSec: 180, defaultSec: 60 },
  [SEED_AUDIO_V2A_ID]: { id: SEED_AUDIO_V2A_ID, perSecond: 6.75, stepSec: 1, maxSec: 360, defaultSec: 10 },
  [SEED_AUDIO_DUBBING_ID]: { id: SEED_AUDIO_DUBBING_ID, perSecond: 4.5, stepSec: 1, maxSec: 360, defaultSec: 10 },
  // 360 s of audio split into up to six tracks.
  [SEED_AUDIO_SEPARATION_ID]: { id: SEED_AUDIO_SEPARATION_ID, perSecond: 0.375, stepSec: 10, maxSec: 2160, defaultSec: 180 },
}

/** The tracks a separation is held at: the dialogue / sound effects / music split it makes with no prompt. */
export const SEED_AUDIO_SEPARATION_DEFAULT_TRACKS = 3

/** The billed length for `sec` seconds on a ladder: started steps, at least one step, at most the ladder's top. */
export function seedAudioBilledSeconds(ladder: SeedAudioLadder, sec: number | null | undefined): number {
  const known = typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? sec : ladder.defaultSec
  const steps = Math.max(1, Math.ceil((known - 1e-9) / ladder.stepSec))
  return Math.min(ladder.maxSec, steps * ladder.stepSec)
}

/** The price row for `sec` seconds of output (an unknown length: the ladder's default). */
export function seedAudioCreditId(id: SeedAudioId, sec: number | null | undefined): string {
  return `${id}:${seedAudioBilledSeconds(SEED_AUDIO_LADDERS[id], sec)}s`
}

/** BASE credits for `billedSec` on a ladder: the per-second rate times the seconds, rounded up. */
export function seedAudioBaseCredits(ladder: SeedAudioLadder, billedSec: number): number {
  return Math.ceil(ladder.perSecond * billedSec - 1e-9)
}

/** Every row of every ladder, with its BASE credits — what the static table and the seed migration hold. */
export function seedAudioPriceRows(): Record<string, number> {
  const rows: Record<string, number> = {}
  for (const ladder of Object.values(SEED_AUDIO_LADDERS)) {
    // The bare id is the default hold's row.
    rows[ladder.id] = seedAudioBaseCredits(ladder, seedAudioBilledSeconds(ladder, ladder.defaultSec))
    for (let sec = ladder.stepSec; sec <= ladder.maxSec; sec += ladder.stepSec) {
      rows[`${ladder.id}:${sec}s`] = seedAudioBaseCredits(ladder, sec)
    }
  }
  return rows
}

/** The seconds of a `<id>:<n>s` row, or undefined for any other id. */
export function parseSeedAudioCreditId(creditId: string): { id: SeedAudioId; sec: number } | undefined {
  const m = /^(seed-audio-1-5(?:-v2a|-dubbing|-separation)?):(\d+)s$/.exec(creditId)
  if (!m || !isSeedAudioId(m[1])) return undefined
  return { id: m[1], sec: Number(m[2]) }
}

/**
 * The row an estimate before a run names, from the input's length when the
 * graph tells it: dialogue its 60-second hold; video to audio and dubbing the
 * video's row, else the 360-second row (the most a run that measures the video
 * can be charged); separation three tracks of the audio, else three tracks of
 * the longest audio it takes.
 */
export function seedAudioQuoteCreditId(id: SeedAudioId, inputSec: number | null | undefined): string {
  const known = typeof inputSec === "number" && Number.isFinite(inputSec) && inputSec > 0 ? inputSec : undefined
  if (id === SEED_AUDIO_DIALOGUE_ID) return seedAudioCreditId(id, undefined)
  if (id === SEED_AUDIO_SEPARATION_ID) {
    return seedAudioSeparationHeldCreditId(known ?? SEED_AUDIO_LIMITS.SEPARATION_MAX_SEC)
  }
  return seedAudioCreditId(id, known ?? SEED_AUDIO_LIMITS.VIDEO_MAX_SEC)
}

/** The row a separation of an input `inputSec` long is held at: three tracks of it. */
export function seedAudioSeparationHeldCreditId(inputSec: number | null | undefined): string {
  const known = typeof inputSec === "number" && Number.isFinite(inputSec) && inputSec > 0 ? inputSec : undefined
  return seedAudioCreditId(
    SEED_AUDIO_SEPARATION_ID,
    known === undefined ? undefined : known * SEED_AUDIO_SEPARATION_DEFAULT_TRACKS,
  )
}
