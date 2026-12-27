import { isVeoProvider, videoRunDeclaresReferenceMode, VIDEO_REFERENCE_GENERATION_TYPE } from "@nodaro/shared/models"

/** What an image-lane video request sends, as the place that builds it holds it. */
export interface ImageLaneVideoRequest {
  /** The mode the request names itself, when it names one. */
  readonly generationType?: string
  /** The start frame the user gave (wired or sent), never a picture a prompt mention put in the empty slot. */
  readonly imageUrl?: string | null
  readonly referenceImageUrls?: ReadonlyArray<string | null | undefined> | null
  /** A node's own reference mode (`veoMode: "reference"`). */
  readonly asksForReferenceMode?: boolean
}

/**
 * The `generationType` an image-lane request is sent with: the one it names,
 * else, on a VEO model, reference mode exactly when the shared rule says the
 * request declares it (`videoRunDeclaresReferenceMode`). Both the direct route
 * and the workflow's Image to Video payload take it from here, so the same
 * frames and pictures are sent the same way on each (decided 2026-12-27).
 * Every other model reads no such mode and gets none.
 */
export function imageLaneGenerationType(provider: string | undefined, request: ImageLaneVideoRequest): string | undefined {
  if (request.generationType) return request.generationType
  if (!isVeoProvider(provider ?? "")) return undefined
  const declares = videoRunDeclaresReferenceMode({
    hasStartFrame: typeof request.imageUrl === "string" && request.imageUrl.length > 0,
    referenceImageCount: (request.referenceImageUrls ?? []).filter(Boolean).length,
    asksForReferenceMode: request.asksForReferenceMode === true,
  })
  return declares ? VIDEO_REFERENCE_GENERATION_TYPE : undefined
}
