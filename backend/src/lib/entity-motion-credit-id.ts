import type { FastifyRequest } from "fastify"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { videoDefaultResolution } from "@nodaro/shared/models"

/**
 * The credit id of an entity motion clip (Location, Object and Creature
 * motion): image-to-video from the entity's picture, with no resolution setting.
 *
 * A clip with a length is priced at that length. One with none is priced on
 * the model's plain id, unless the model catalog declares the resolution the
 * model renders when none is named (`videoDefaultResolution`): then at that
 * resolution and the model's own default length, which is what its request is
 * sent with.
 */
export function entityMotionCreditId(provider: string, duration?: number): string {
  if (duration === undefined && videoDefaultResolution(provider) === undefined) return provider
  return buildVideoCreditModelIdentifier(provider, duration, undefined, "image-to-video")
}

/**
 * An entity motion clip as the free-credit video limits judge it: what the
 * clip RENDERS, never what the request says. No motion route has a resolution
 * setting, so the clip renders the model's own default; `duration` is the
 * length the route sends, none on a route without that setting (the model's
 * own). Each motion route's credit guard puts it on `req.freeVideoRequest`, so
 * the limits judge the clip that is made.
 */
export function entityMotionFreeVideoRequest(provider: string, duration?: number): NonNullable<FastifyRequest["freeVideoRequest"]> {
  return { provider, duration: duration ?? null, resolution: videoDefaultResolution(provider) ?? null, videoSize: null, resolutionFixed: true }
}
