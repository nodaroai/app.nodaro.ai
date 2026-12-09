/**
 * Gemini Omni Flash 1.2 request bodies — pure, no I/O (the runner's media
 * steps and the provider client live in gemini-omni-12.ts, which builds every
 * body it sends through {@link buildGeminiOmni12RequestWith}). Admission reads
 * this module too (ee/billing/video-route-request.ts), so the request an
 * alternate route is asked about is built by the runner's own rules without
 * loading the provider client.
 *
 * One KIE id, four modes, picked by the inputs sent
 * (docs.kie.ai/market/google/gemini-omni-flash-1-2):
 *
 *   - text or reference images: `image_urls`, `duration` 3-15
 *   - first frame: `first_frame_url`, `duration` 3-15, no other image
 *   - first and last frame: both URLs, `duration` 3-10, no other image
 *   - video edit: `video_list` (one plain URL, up to 15 s), NO `duration`
 *
 * It shares the family's routing but not 1.1's wire: no `audio_ids`, `seeds`
 * (10000-99999) instead of `seed`, an integer `duration`, and a source clip with
 * no trim window. `character_ids` (max 2, outside the image quota) go only in
 * the reference and video-edit modes — never beside a first or last frame
 * (decided 2026-11-17). The body is an explicit allow-list.
 *
 * The frames follow the Seedance rule: only frames wired, they go in as real
 * frames; anything else wired, they join `image_urls` after the caller's own
 * images and the prompt names them. The second form also carries a first +
 * last pair past the 10 s that the real-frames mode allows.
 */
import { imageBindingFor, placeFramesAfterReferences } from "@nodaro/prompts/assembly"
import { VIDEO_REF_LIMITS_BY_PROVIDER, snapToNearestDuration, videoProviderReferenceSyntax } from "@nodaro/shared/models"
import { getModel } from "@nodaro/shared/model-catalog"
import { snapAspectRatioToken } from "../video/aspect-ratio.js"
import { respellImageMentions } from "./image-mentions.js"

/** Our id for this model: its catalog entry says how the prompt names images. */
const MODEL_KEY = "gemini-omni-flash-1-2"
/** Most images in `image_urls`. */
export const GEMINI_OMNI_12_MAX_IMAGES = 6
const MAX_IMAGES = GEMINI_OMNI_12_MAX_IMAGES
/** images + {@link VIDEO_QUOTA_UNITS} for a source video must stay within this. */
const INPUT_QUOTA = 7
const VIDEO_QUOTA_UNITS = 2
/** Most `character_ids`; they do not count toward {@link INPUT_QUOTA}. */
const MAX_CHARACTERS = VIDEO_REF_LIMITS_BY_PROVIDER[MODEL_KEY]?.characters ?? 0
/** The real first + last frame mode's longest clip. */
const FIRST_LAST_MAX_SEC = 10
const SEED_MIN = 10000
const SEED_MAX = 99999

/** The length a run renders when it asks none (or 0, or the -1 "model chooses" sentinel). */
export const GEMINI_OMNI_12_DEFAULT_DURATION_SEC = 8

/** The length a run asking `requested` seconds renders: the default when it asks none, snapped to `allowed`. */
export function geminiOmni12DurationSec(requested: number | undefined, allowed: readonly number[]): number {
  return snapToNearestDuration(requested !== undefined && requested > 0 ? requested : GEMINI_OMNI_12_DEFAULT_DURATION_SEC, [...allowed])
}

/**
 * The resolution a run is sent at: the asked one when the model's catalog
 * entry lists it (the dropdown's own source), else 720p — a tier asked off the
 * list renders as the default rather than failing at the API.
 */
export function geminiOmni12Resolution(modelKey: string, requested: string | undefined): string {
  const listed = getModel(modelKey)?.resolutions ?? ["720p", "1080p", "4k"]
  return requested && listed.includes(requested) ? requested : "720p"
}

/** Whether the run asks the model to choose its shape ("auto"). */
export function geminiOmni12AsksAuto(requested: string | undefined): boolean {
  return requested?.trim().toLowerCase() === "auto"
}

/**
 * The ratio a run that does not ask "auto" is sent at: the asked one snapped to
 * the model's catalog ratios, else landscape (16:9) — the value the config
 * panel displays. Never omitted: the model refuses a body without one.
 */
export function geminiOmni12FixedAspect(modelKey: string, requested: string | undefined): string {
  return snapAspectRatioToken(requested, getModel(modelKey)?.aspectRatios ?? ["16:9", "9:16"]) ?? "16:9"
}

export interface GeminiOmni12RequestArgs {
  prompt: string
  durationSec: number
  /** Already one of the model's resolutions. */
  resolution: string
  /** Already one of the model's ratios. */
  aspectRatio: string
  seed?: number
  startFrameUrl?: string
  endFrameUrl?: string
  referenceImageUrls?: readonly (string | undefined)[]
  /** The source clip, already within KIE's limit. */
  sourceVideoUrl?: string
  /**
   * Minted character ids (`resolveOmniCharacterIds`), already checked against
   * the cap. KIE takes none beside a first or last frame, so a request carrying
   * both is refused here (the routes and the runner refuse it first).
   */
  characterIds?: readonly string[]
}

export type GeminiOmni12Mode = "reference" | "first-frame" | "first-last-frame" | "video-edit"

export interface GeminiOmni12Request {
  mode: GeminiOmni12Mode
  input: Record<string, unknown>
  /** Trailing caller references dropped to keep the frames inside the image cap. */
  droppedRefImages: number
}

/**
 * Whether a request goes out with real frames: only frames wired, with a start
 * frame (KIE has no last-frame-only mode), and first + last within its 10 s.
 */
export function geminiOmni12SendsRealFrames(args: {
  startFrameUrl?: string
  endFrameUrl?: string
  durationSec: number
  hasReferenceImages: boolean
  hasSourceVideo: boolean
}): boolean {
  return !args.hasSourceVideo && !args.hasReferenceImages && !!args.startFrameUrl
    && (!args.endFrameUrl || args.durationSec <= FIRST_LAST_MAX_SEC)
}

/**
 * The body for `rawArgs`. `refuse` makes the error a request the model cannot
 * take is refused with (the runner's: its user-safe provider error; elsewhere a
 * plain Error).
 */
export function buildGeminiOmni12RequestWith(rawArgs: GeminiOmni12RequestArgs, refuse: (message: string) => Error = (m) => new Error(m)): GeminiOmni12Request {
  // The model addresses its images in plain words (`image 1`), so a mention
  // written in the platform's spelling (`@image_1`) is respelled, in every mode.
  const args = { ...rawArgs, prompt: respellImageMentions(rawArgs.prompt, imageBindingFor(videoProviderReferenceSyntax(MODEL_KEY)).ordinal) }
  const refs = (args.referenceImageUrls ?? []).filter((u): u is string => typeof u === "string" && u.trim().length > 0)
  const { startFrameUrl, endFrameUrl, sourceVideoUrl, durationSec, seed } = args
  // De-duplicated: two identical references resolve to one id.
  const characterIds = [...new Set((args.characterIds ?? []).filter((id) => typeof id === "string" && id.length > 0))]
  if (characterIds.length > MAX_CHARACTERS) {
    throw refuse(`Gemini Omni Flash 1.2 takes at most ${MAX_CHARACTERS} characters; got ${characterIds.length}`)
  }
  if (characterIds.length > 0 && (startFrameUrl || endFrameUrl)) {
    throw refuse("Gemini Omni Flash 1.2 takes no characters beside a start or end frame")
  }
  const base = {
    resolution: args.resolution,
    aspect_ratio: args.aspectRatio,
    ...(seed !== undefined && Number.isInteger(seed) && seed >= SEED_MIN && seed <= SEED_MAX ? { seeds: seed } : {}),
  }

  if (geminiOmni12SendsRealFrames({ startFrameUrl, endFrameUrl, durationSec, hasReferenceImages: refs.length > 0, hasSourceVideo: !!sourceVideoUrl })) {
    return {
      mode: endFrameUrl ? "first-last-frame" : "first-frame",
      input: {
        prompt: args.prompt,
        ...base,
        duration: durationSec,
        first_frame_url: startFrameUrl,
        ...(endFrameUrl ? { last_frame_url: endFrameUrl } : {}),
      },
      droppedRefImages: 0,
    }
  }

  const placed = placeFramesAfterReferences({
    prompt: args.prompt,
    firstFrameUrl: startFrameUrl,
    lastFrameUrl: endFrameUrl,
    refImageUrls: refs,
    imageCap: Math.min(MAX_IMAGES, INPUT_QUOTA - (sourceVideoUrl ? VIDEO_QUOTA_UNITS : 0)),
    syntax: videoProviderReferenceSyntax(MODEL_KEY),
    bindIdentities: true,
  })
  return {
    mode: sourceVideoUrl ? "video-edit" : "reference",
    input: {
      prompt: placed.promptSuffix ? `${args.prompt}\n\n${placed.promptSuffix}` : args.prompt,
      ...base,
      ...(sourceVideoUrl ? { video_list: [sourceVideoUrl] } : { duration: durationSec }),
      ...(placed.imageUrls.length > 0 ? { image_urls: placed.imageUrls } : {}),
      ...(characterIds.length > 0 ? { character_ids: characterIds } : {}),
    },
    droppedRefImages: placed.droppedRefImages,
  }
}
