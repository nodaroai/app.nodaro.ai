import { discardPhotoCopies, photoCopyWithin, type FitOptions, type FittedRequest } from "./photo-fit.js"
import type { PublishRequest } from "./platforms/index.js"
import { BadBodyError } from "./providers/types.js"
import { TIKTOK_MAX_PHOTOS } from "./post-rules.js"

/**
 * TikTok's picture posts. TikTok downloads each picture itself, from an address
 * on our own verified domain, and takes only JPEG or WebP up to 1080p. So every
 * picture is sent as a JPEG copy of the right size, kept in the publish job's
 * scratch folder until TikTok has finished with it (`execute-publish.ts`).
 */

/** 1080p, whichever way the picture stands. */
const SHORT_SIDE = 1080
const LONG_SIDE = 1920

const photosOf = (request: PublishRequest): string[] =>
  request.mediaItems?.length ? request.mediaItems.map((item) => item.url) : request.mediaUrl ? [request.mediaUrl] : []

/** A post of pictures, not of a video. */
export const isTiktokPhotoPost = (request: PublishRequest): boolean =>
  request.action === "post-image" && (request.mediaItems ?? []).every((item) => item.type === "photo")

export const tiktokPhotoUrls = (request: PublishRequest): string[] => (isTiktokPhotoPost(request) ? photosOf(request) : [])

/** The request with a copy TikTok takes in place of each picture, and those copies. */
export async function tiktokPhotoCopies(request: PublishRequest, jobId: string, opts: FitOptions = {}): Promise<FittedRequest> {
  const urls = photosOf(request)
  if (urls.length === 0) throw new BadBodyError("A TikTok post needs a video or pictures.")
  if (urls.length > TIKTOK_MAX_PHOTOS) throw new BadBodyError(`A TikTok post can have up to ${TIKTOK_MAX_PHOTOS} pictures.`)
  const copies: string[] = []
  try {
    for (const url of urls) copies.push(await photoCopyWithin(url, { shortSide: SHORT_SIDE, longSide: LONG_SIDE }, jobId, opts))
  } catch (err) {
    await discardPhotoCopies(copies, jobId)
    throw err
  }
  return { request: { ...request, mediaUrl: undefined, mediaItems: copies.map((url) => ({ type: "photo", url })) }, copies }
}
