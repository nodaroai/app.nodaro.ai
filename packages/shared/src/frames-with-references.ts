/**
 * A video run that sends its frames (a start frame, an end frame) TOGETHER with
 * reference images, on a model that renders such a run apart from its others:
 * Kling 3 Omni. It is a render of its own with a price of its own, so the price
 * id, the choice of who renders it and the estimates all ask the ONE rule here.
 *
 * What counts is what the run SENDS. A run whose frames are delivered as
 * reference images (`frameDelivery: "reference"`, as long as they fit beside
 * the run's own) sends references alone, and is not one of these.
 */
import { FRAMES_WITH_REFERENCES_APART_PROVIDERS, VIDEO_REF_LIMITS_BY_PROVIDER, videoProviderTakesReferenceDelivery } from "./model-constants.js"
import { FRAME_DELIVERIES, resolveFrameDelivery } from "./video-frame-fit.js"

/** The part a price id carries for a run that sends frames and reference images together (`kling-3-omni:frame-refs:5s:720p`). */
export const FRAME_REFS_PRICE_PART = "frame-refs"

/** Whether `provider` prices a run that sends frames and reference images together apart from its other runs. */
export function pricesFramesWithReferencesApart(provider: string | undefined): boolean {
  return provider !== undefined && FRAMES_WITH_REFERENCES_APART_PROVIDERS.has(provider)
}

/** The pictures of a run, counted before its frame delivery is applied. */
export interface VideoRunPictureCounts {
  /** Its frames: a start frame, an end frame, or both. */
  readonly frames: number
  /** Its own reference images. */
  readonly referenceImages: number
  /** Its frame delivery setting, unvalidated. */
  readonly frameDelivery?: unknown
}

/**
 * Whether a run of `provider` sends frames and reference images together, on a
 * model that prices such a run apart. The frames of a `reference` delivery are
 * references, unless the model's picture limit has no room for them beside the
 * run's own: they then stay frames, as the request is built
 * (`planFrameDelivery`, `@nodaro/prompts`).
 */
export function sendsFramesWithReferences(provider: string | undefined, run: VideoRunPictureCounts): boolean {
  if (provider === undefined || !pricesFramesWithReferencesApart(provider)) return false
  if (!(run.frames > 0) || !(run.referenceImages > 0)) return false
  const delivery = resolveFrameDelivery({
    provider,
    requested: FRAME_DELIVERIES.find((d) => d === run.frameDelivery),
    supportsReferenceImages: videoProviderTakesReferenceDelivery(provider),
  })
  if (delivery === "frame") return true
  const limit = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images
  return limit !== undefined && run.referenceImages + run.frames > limit
}

/** The picture fields of a video request, or of a job's data, unvalidated. */
export interface VideoPictureRequest {
  readonly provider?: string
  readonly imageUrl?: unknown
  readonly endFrameUrl?: unknown
  readonly referenceImageUrls?: unknown
  readonly frameDelivery?: unknown
}

/** {@link sendsFramesWithReferences}, read off a request's own fields. An empty address is no picture. */
export function requestSendsFramesWithReferences(request: VideoPictureRequest): boolean {
  const references: readonly unknown[] = Array.isArray(request.referenceImageUrls) ? request.referenceImageUrls : []
  return sendsFramesWithReferences(request.provider, {
    frames: [request.imageUrl, request.endFrameUrl].filter(Boolean).length,
    referenceImages: references.filter(Boolean).length,
    frameDelivery: request.frameDelivery,
  })
}
