/**
 * Film cost ESTIMATION for the studio preview.
 *
 * Display guidance only: an approximate "this film will cost ≈ N credits", so
 * the user can see cost before committing to a length + model. The ACTUAL
 * charge is computed per job at generation time; this module never bills.
 *
 * Every price is READ from the model's own `MODEL_CATALOG` row, under the id a
 * film's shot reserves (`buildVideoCreditModelIdentifier` with no resolution
 * named, as `pipelineAnimateShot` calls it), so a reprice or a new id shape
 * reaches the estimate by itself. The fixed parts are held to the pipeline's
 * own reservation by backend/src/ee/pipelines/__tests__/film-estimate-parity.test.ts.
 *
 * Cost structure of a Story→Video film:
 *   total = BASE  (duration-independent planning + assembly)
 *         + perShot × shotCount   (the variable, model-driven bulk)
 * where a shot = one keyframe image + one video clip + one video-critic pass,
 * and shotCount ≈ ceil(duration / clipSeconds) for the chosen model. A film
 * with lip sync on adds one lip sync per shot (`filmLipSyncLineCost`).
 */

import { buildVideoCreditModelIdentifier } from "./credit-identifiers.js"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "./image-model-roles.js"
import { buildLipSyncCreditId, lipSyncPricedLengths, pickLipSyncPricedLength } from "./lip-sync-pricing.js"
import { MODEL_CATALOG } from "./model-catalog.js"
import { canonicalVideoProvider, getVideoAudioCapability } from "./model-constants.js"
import { VIDEO_CRITIC_RESERVED_CREDITS_PER_SHOT } from "./pipeline-defaults.js"

/**
 * Duration-independent overhead, in credits: the script/showrunner LLM chain,
 * the music timeline, the editor, the final merge and the storyboard check.
 * The fixed line items of `estimateUpfrontCredits`
 * (backend/src/ee/pipelines/credits.ts).
 */
export const FILM_BASE_CREDITS = 450

/** The listed price of a catalog id, 0 when the catalog lists none (the tests fail on it). */
function catalogCredits(model: string, creditId: string): number {
  return MODEL_CATALOG[model]?.pricing.find((row) => row.identifier === creditId)?.credits ?? 0
}

/** The credit id of a shot's keyframe: the platform's general image model, as an unpinned film draws it. */
export const FILM_KEYFRAME_CREDIT_ID: string = IMAGE_MODEL_ROLE_DEFAULTS.general

/** Per-shot keyframe image. */
export const KEYFRAME_CREDITS_PER_SHOT: number = catalogCredits(FILM_KEYFRAME_CREDIT_ID, FILM_KEYFRAME_CREDIT_ID)
/** Per-shot Video Critic pass, in its default first_last frame mode. */
export const VIDEO_CRITIC_CREDITS_PER_SHOT: number = VIDEO_CRITIC_RESERVED_CREDITS_PER_SHOT.first_last

export interface VideoClipCost {
  /** The clip's listed price at the model's default settings. */
  readonly credits: number
  /** Representative clip length in seconds for shot-count estimation. */
  readonly clipSeconds: number
  /** The id that price is listed under. */
  readonly creditId: string
}

/** The clip length each user-pinnable video model is estimated at. */
const FILM_CLIP_SECONDS: Readonly<Record<string, number>> = {
  "kling-turbo": 5,
  "kling": 5,
  "kling-3.0": 5,
  "seedance-2": 8,
  "seedance-2-fast": 8,
  "seedance-2-mini": 8,
  "seedance-2-5": 8,
  "veo3_lite": 6,
  "minimax": 6,
  "hailuo-standard": 6,
  "wan-turbo": 5,
  "bytedance-lite": 5,
  "bytedance-pro": 5,
}

/** The credit cost of one clip on each user-pinnable video model, read from its catalog row. */
export const VIDEO_CLIP_CREDITS: Record<string, VideoClipCost> = Object.fromEntries(
  Object.entries(FILM_CLIP_SECONDS).map(([model, clipSeconds]) => {
    const creditId = buildVideoCreditModelIdentifier(model, clipSeconds, undefined, "image-to-video")
    return [model, { credits: catalogCredits(model, creditId), clipSeconds, creditId }]
  }),
)

/**
 * Fallback when no model is pinned (Auto — the Scene Director picks per scene)
 * or the model isn't in the table. kling-turbo is the cheap, common default
 * the engine gravitates to, so it's a reasonable "≈" anchor.
 */
export const DEFAULT_VIDEO_CLIP_COST: VideoClipCost = VIDEO_CLIP_CREDITS["kling-turbo"]!

/** The clip a film on `videoModel` is estimated at, and whether the model is one the table knows. A retired model reads as the model it runs as. */
export function filmClipCost(videoModel?: string): { clip: VideoClipCost; known: boolean } {
  const model = videoModel === undefined ? undefined : (canonicalVideoProvider(videoModel) as string)
  const clip = model && Object.hasOwn(VIDEO_CLIP_CREDITS, model) ? VIDEO_CLIP_CREDITS[model] : undefined
  return { clip: clip ?? DEFAULT_VIDEO_CLIP_COST, known: clip !== undefined }
}

/**
 * The Lip Sync model a film gives a shot its spoken line with. A film has the
 * shot's own clip, so it is a model that takes a clip and a new voice: it moves
 * the lips and keeps the rest of the picture.
 */
export const FILM_LIP_SYNC_PROVIDER = "latentsync"

export interface FilmLipSyncLineCost {
  /** The longest line, in seconds, that this price is for in a shot of the estimate's length. A longer line or shot has the price of its own length. */
  readonly seconds: number
  /** The id the lip sync of such a line is held under. */
  readonly creditId: string
  /** The listed price of that id: the most such a line is charged. A model charged what its run used (`isLipSyncChargedAtRunCost`) can charge less. */
  readonly credits: number
  /**
   * The spoken lines a film on this video model lip-syncs: `all` of them, only
   * those of a character who has no voice (`unvoiced`: the model is given the
   * voice and moves the lips itself), or `none` (the model says the lines).
   */
  readonly lines: "all" | "unvoiced" | "none"
}

/**
 * The price a lip sync of `audioSeconds` of audio is held under on `provider`, a
 * model with a price row per length (`isPerSecondLipSyncProvider`), and the
 * longest audio that price is for: the end of the length tier it falls in, or
 * its own whole second on a model with a row for each. Such a model's catalog
 * entry lists only some of its seconds: one it leaves out is counted at the
 * listed price of one second.
 */
export function lipSyncLineCost(provider: string, audioSeconds: number): Pick<FilmLipSyncLineCost, "seconds" | "creditId" | "credits"> {
  const seconds = pickLipSyncPricedLength(provider, audioSeconds)
  const creditId = buildLipSyncCreditId(provider, seconds)
  const pricedBySecond = lipSyncPricedLengths(provider)[0] === 1
  const credits = catalogCredits(provider, creditId) || (pricedBySecond ? seconds * catalogCredits(provider, buildLipSyncCreditId(provider, 1)) : 0)
  return { seconds, creditId, credits }
}

/** What one spoken line costs in a film on `videoModel` with lip sync on: the lip sync is held at the longer of the line and its shot. */
export function filmLipSyncLineCost(videoModel?: string): FilmLipSyncLineCost {
  const { mode } = getVideoAudioCapability(videoModel === undefined ? undefined : (canonicalVideoProvider(videoModel) as string))
  return {
    ...lipSyncLineCost(FILM_LIP_SYNC_PROVIDER, filmClipCost(videoModel).clip.clipSeconds),
    lines: mode === "native_speech" ? "none" : mode === "audio_driven" ? "unvoiced" : "all",
  }
}

export interface FilmCreditEstimate {
  /** Total estimated credits for the whole film. */
  readonly totalCredits: number
  /** Fixed base portion (planning + assembly). */
  readonly baseCredits: number
  /** Variable portion (shots × per-shot). */
  readonly variableCredits: number
  /** Estimated number of shots (clips) generated. */
  readonly shotCount: number
  /** Average credits per second of film (totalCredits / duration). */
  readonly creditsPerSecond: number
  /** Whether a known model drove the estimate (false = Auto/fallback). */
  readonly modelKnown: boolean
}

/**
 * Estimate the credit cost of a Story→Video film of `durationSeconds` rendered
 * with `videoModel`. Approximate, for the studio's cost preview only.
 * `priceOf` gives the price an id is charged at where the caller knows it (the
 * editor's price table); without it, or for an id it does not know, the listed
 * price is used. With `lipSync` on, every shot is counted with a spoken line
 * that is lip-synced, on a video model whose lines all are
 * (`filmLipSyncLineCost`): the script is not written yet, and a shot holds one
 * line at most.
 */
export function estimateFilmCredits(
  durationSeconds: number,
  videoModel?: string,
  priceOf?: (creditId: string) => number | undefined,
  options?: { readonly lipSync?: boolean },
): FilmCreditEstimate {
  const seconds = Math.max(1, Math.round(durationSeconds))
  const { clip, known } = filmClipCost(videoModel)

  const shotCount = Math.max(1, Math.ceil(seconds / clip.clipSeconds))
  const line = options?.lipSync ? filmLipSyncLineCost(videoModel) : undefined
  const lipSyncPerShot = line?.lines === "all" ? (priceOf?.(line.creditId) ?? line.credits) : 0
  const perShot =
    lipSyncPerShot +
    (priceOf?.(clip.creditId) ?? clip.credits) + (priceOf?.(FILM_KEYFRAME_CREDIT_ID) ?? KEYFRAME_CREDITS_PER_SHOT) + VIDEO_CRITIC_CREDITS_PER_SHOT
  const variableCredits = shotCount * perShot
  const totalCredits = FILM_BASE_CREDITS + variableCredits

  return {
    totalCredits,
    baseCredits: FILM_BASE_CREDITS,
    variableCredits,
    shotCount,
    creditsPerSecond: Math.round((totalCredits / seconds) * 10) / 10,
    modelKnown: known,
  }
}
