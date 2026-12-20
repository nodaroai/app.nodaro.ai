/**
 * Muse Video 2.0 request bodies — pure, no I/O.
 *
 * ONE Nodaro id (`muse-video-2`) over ONE KIE task model (`muse/video-2-0`,
 * docs.kie.ai/market/muse/video-2-0, read 2026-12-19). The model has no frame
 * field: text alone, or any mix of up to 20 reference images, 5 reference
 * videos (30 s together) and 5 reference audio clips, each named in the prompt
 * as `@Image1` / `@Video1` / `@Audio1` (numbered in array order,
 * case-sensitive).
 *
 * A start frame is OFFERED (decided 2026-12-19) as a reference image: it joins
 * the reference images after the caller's own (`placeFramesAfterReferences`,
 * the platform convention, so the caller's image N stays their Nth reference)
 * and the prompt names it as the opening frame ("Use @Image3 as the opening
 * (first) frame of the video."), the form KIE's own doc gives. It guides the
 * clip; it is not guaranteed to be its exact first frame. With nothing else
 * wired it is `@Image1`. At the 20-image cap the frame is kept and trailing
 * caller images are dropped. There is no end frame: one a request carries is
 * not sent (the catalog has no `end-frame` feature, so the editor offers none).
 *
 * The platform writes its mentions `@image_N` / `@video_N` / `@audio_N`; the
 * builder respells every mention into the model's form
 * (`mediaOrdinalsFor("@ImageN")`), and a mention of a reference the body does
 * not send loses its `@`.
 *
 * The body is an explicit allow-list ({@link MUSE_VIDEO_2_FIELDS}), never a
 * spread of `extraParams` or of the caller's options:
 *   - `prompt` (1-32,000; an empty one is sent as the platform's default motion
 *     text, and the frame line is fitted inside the cap),
 *   - `reference_images` / `reference_videos` / `reference_audios` (only when
 *     non-empty),
 *   - `ratio` (a declared shape, or `auto`; a run that names none follows its
 *     frame's measured shape, else 16:9),
 *   - `resolution` (always `720p`, the only value),
 *   - `duration` (an INTEGER, 4-30, or `-1`: the model picks the length).
 * No seed, no negative prompt and no sound lever (its clips carry their sound).
 * `nsfw_checker` (default false) is declared as a safety lever and never sent.
 *
 * `previous_video` is Extend Video's, never a generation's (decided
 * 2026-12-20): the clip the model continues, sent only by the extend recipe
 * (`muse-video-2-extend`, which declares `extend`; {@link museVideo2PreviousVideoOf}).
 * It is not a reference video: it takes no `@Video` name (the prompt calls it
 * "the previous video"), and the other reference media may ride beside it.
 */
import { MUSE_VIDEO_2_RESOLUTION, VIDEO_REF_LIMITS_BY_PROVIDER, videoProviderReferenceSyntax } from "@nodaro/shared/models"
import { getModel } from "@nodaro/shared/model-catalog"
import { mediaOrdinalsFor, placeFramesAfterReferences } from "@nodaro/prompts/assembly"
import { closestAspectRatio, snapAspectRatioToken } from "../video/aspect-ratio.js"
import { respellMediaMentions } from "./image-mentions.js"
import { KIE_CREDIT_USD, MUSE_VIDEO_2_TASK_MODEL } from "./models.js"

/** The Nodaro id. */
export const MUSE_VIDEO_2_PROVIDER = "muse-video-2"

/** The shape a run sends when it names none and no frame is measured (the schema's default). */
export const MUSE_VIDEO_2_DEFAULT_ASPECT = "16:9"

/** The model's own pick of the shape (from the prompt). */
export const MUSE_VIDEO_2_AUTO_ASPECT = "auto"

/** The length a run sends when it names none (the schema's default). */
export const MUSE_VIDEO_2_DEFAULT_DURATION_SEC = 10

/** The automatic length: the model picks it (KIE `duration: -1`). */
export const MUSE_VIDEO_2_AUTO_DURATION = -1

/** The prompt sent when the caller's is empty — the schema requires one character at least. */
export const MUSE_VIDEO_2_DEFAULT_PROMPT = "smooth cinematic motion"

/** The longest prompt the model takes (`maxLength`). */
export const MUSE_VIDEO_2_PROMPT_MAX = 32000

/** KIE's rate: 6 KIE credits per second of video at 720p (read 2026-12-19). */
export const MUSE_VIDEO_2_KIE_CREDITS_PER_SEC = 6

/** The keys the body may carry — the allow-list the tests hold the builder to. */
export const MUSE_VIDEO_2_FIELDS = [
  "prompt", "reference_images", "reference_videos", "reference_audios", "previous_video", "ratio", "resolution", "duration",
] as const

/**
 * The previous video a run continues: the first reference video of a run that
 * declares `extend` (only Extend Video's recipe does: the catalog lists it
 * under `recipeTaskTypes`, so a generation's request never resolves to it),
 * else none. One rule for the send and the gate's body.
 */
export function museVideo2PreviousVideoOf(opts: { referenceTaskType?: string; referenceVideoUrls?: readonly (string | undefined)[] } | undefined): string | undefined {
  if (opts?.referenceTaskType !== "extend") return undefined
  return present(opts.referenceVideoUrls)[0]
}

/** The USD KIE bills for a run of `seconds` (references add nothing). */
export function museVideo2CostUsd(seconds: number): number {
  return MUSE_VIDEO_2_KIE_CREDITS_PER_SEC * seconds * KIE_CREDIT_USD
}

/** The six fixed shapes (the declared ratios without `auto`). */
function fixedShapes(): string[] {
  return (getModel(MUSE_VIDEO_2_PROVIDER)?.aspectRatios ?? []).filter((r) => r !== MUSE_VIDEO_2_AUTO_ASPECT)
}

const asksAuto = (requested: string | undefined): boolean => requested?.trim().toLowerCase() === MUSE_VIDEO_2_AUTO_ASPECT

/** True when `requested` names a shape: `auto`, a declared ratio, or one that snaps onto one ("5:4"). */
export function museVideo2NamesShape(requested: string | undefined): boolean {
  return asksAuto(requested) || snapAspectRatioToken(requested?.trim(), fixedShapes()) !== undefined
}

/**
 * The declared ratio nearest a frame of `width` × `height` pixels, or
 * undefined when the size is not known. A run whose request names no shape
 * follows its start frame with it, as MAGI-2's does.
 */
export function museVideo2FrameAspect(width: number | undefined, height: number | undefined): string | undefined {
  if (!width || !height) return undefined
  return closestAspectRatio(width, height, fixedShapes())
}

/**
 * The `ratio` a run sends: `auto` as asked; a declared ratio as it is, an
 * off-list one ("5:4") on the nearest; a request that names none (absent,
 * `adaptive`) at the frame's measured shape when there is one, else 16:9.
 */
export function resolveMuseVideo2Aspect(requested: string | undefined, frameAspectRatio?: string): string {
  if (asksAuto(requested)) return MUSE_VIDEO_2_AUTO_ASPECT
  return snapAspectRatioToken(requested?.trim(), fixedShapes()) ?? frameAspectRatio ?? MUSE_VIDEO_2_DEFAULT_ASPECT
}

/** The length a run sends: `-1` as asked, else the asked length (its default when none) snapped to 4-30. */
export function museVideo2DurationSec(requested: number | undefined, allowed: readonly number[]): number {
  if (requested === MUSE_VIDEO_2_AUTO_DURATION) return MUSE_VIDEO_2_AUTO_DURATION
  const asked = requested !== undefined && Number.isFinite(requested) && requested > 0 ? requested : MUSE_VIDEO_2_DEFAULT_DURATION_SEC
  if (allowed.length === 0) return Math.round(asked)
  return allowed.reduce((best, d) => (Math.abs(d - asked) < Math.abs(best - asked) ? d : best), allowed[0]!)
}

/** `base` and the frame line, inside the prompt cap: the caller's text is cut, the line kept whole. */
function withFrameLine(base: string, suffix: string): string {
  if (!suffix) return base.slice(0, MUSE_VIDEO_2_PROMPT_MAX)
  const room = MUSE_VIDEO_2_PROMPT_MAX - suffix.length - 2
  const kept = room > 0 ? base.slice(0, room) : ""
  return kept ? `${kept}\n\n${suffix}` : suffix.slice(0, MUSE_VIDEO_2_PROMPT_MAX)
}

const present = (urls: readonly (string | undefined)[] | undefined): string[] =>
  (urls ?? []).filter((u): u is string => typeof u === "string" && u.trim().length > 0)

export interface MuseVideo2RequestArgs {
  /** The composed prompt; an empty one is sent as {@link MUSE_VIDEO_2_DEFAULT_PROMPT}. */
  prompt: string
  /** 4-30, or {@link MUSE_VIDEO_2_AUTO_DURATION} (see {@link museVideo2DurationSec}). */
  durationSec: number
  aspectRatio?: string
  /**
   * The declared ratio nearest the start frame's shape ({@link museVideo2FrameAspect}),
   * also a frame the dispatch step already moved into the references. Read
   * only when `aspectRatio` names no shape: the clip then follows the frame.
   */
  frameAspectRatio?: string
  /** The start frame (already normalized): sent as a reference image, named as the opening frame. */
  startFrameUrl?: string
  /** Not sent: the model takes no end frame. Reported back as `endFrameDropped`. */
  endFrameUrl?: string
  referenceImageUrls?: readonly string[]
  referenceVideoUrls?: readonly string[]
  referenceAudioUrls?: readonly string[]
  /**
   * Extend Video's clip to continue ({@link museVideo2PreviousVideoOf}), sent
   * as `previous_video`. Not counted among the reference videos and given no
   * `@Video` name: the run's reference videos are the others.
   */
  previousVideoUrl?: string
}

export interface MuseVideo2Request {
  /** The KIE task model to create the task under. */
  model: typeof MUSE_VIDEO_2_TASK_MODEL
  input: Record<string, unknown>
  /** Caller reference images left out past the 20-image cap (the frame kept). */
  droppedRefImages: number
  /** An end frame the request carried and the body does not send. */
  endFrameDropped: boolean
}

/** The model's reference caps (20 images / 5 videos / 5 audio). */
function museLimits(): { images: number; videos: number; audio: number } {
  const row = VIDEO_REF_LIMITS_BY_PROVIDER[MUSE_VIDEO_2_PROVIDER]
  return { images: row?.images ?? 20, videos: row?.videos ?? 5, audio: row?.audio ?? 5 }
}

export function buildMuseVideo2Request(args: MuseVideo2RequestArgs): MuseVideo2Request {
  const limits = museLimits()
  const syntax = videoProviderReferenceSyntax(MUSE_VIDEO_2_PROVIDER)
  const userPrompt = args.prompt.trim() ? args.prompt : MUSE_VIDEO_2_DEFAULT_PROMPT
  const startFrameUrl = args.startFrameUrl?.trim() ? args.startFrameUrl : undefined
  const placed = placeFramesAfterReferences({
    prompt: userPrompt,
    firstFrameUrl: startFrameUrl,
    refImageUrls: present(args.referenceImageUrls),
    imageCap: limits.images,
    syntax,
  })
  const previousVideoUrl = args.previousVideoUrl?.trim() ? args.previousVideoUrl : undefined
  const videos = present(args.referenceVideoUrls).filter((u) => u !== previousVideoUrl).slice(0, limits.videos)
  const audios = present(args.referenceAudioUrls).slice(0, limits.audio)

  const names = mediaOrdinalsFor(syntax)
  const respelled = respellMediaMentions(userPrompt, {
    image: { spell: names.image, count: placed.imageUrls.length },
    ...(names.video ? { video: { spell: names.video, count: videos.length } } : {}),
    ...(names.audio ? { audio: { spell: names.audio, count: audios.length } } : {}),
  })

  const input: Record<string, unknown> = { prompt: withFrameLine(respelled, placed.promptSuffix) }
  if (placed.imageUrls.length > 0) input.reference_images = placed.imageUrls
  if (videos.length > 0) input.reference_videos = videos
  if (audios.length > 0) input.reference_audios = audios
  if (previousVideoUrl) input.previous_video = previousVideoUrl
  // A frame measured: the clip follows its shape unless the request names one.
  input.ratio = resolveMuseVideo2Aspect(args.aspectRatio, args.frameAspectRatio)
  input.resolution = MUSE_VIDEO_2_RESOLUTION
  // INTEGER on purpose — the generic createTask path sends a string.
  input.duration = args.durationSec
  return {
    model: MUSE_VIDEO_2_TASK_MODEL,
    input,
    droppedRefImages: placed.droppedRefImages,
    endFrameDropped: !!args.endFrameUrl?.trim(),
  }
}
