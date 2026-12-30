import { BadBodyError } from "../providers/types.js"
import { FIRST_COMMENT_ACTION } from "../actions.js"
import { X_MAX_PHOTOS } from "../post-rules.js"
import type { PlatformPublisher, PublishRequest, PublishResult } from "./index.js"
import { publishSteps, UPLOAD_TIMEOUT_MS, type PublishMedia, type PublishSteps, type UploadState } from "./publish-steps.js"
import { X_PHOTO_MAX_BYTES } from "../photo-limits.js"

/**
 * X (Twitter), API v2. A still picture is uploaded in one call; a video or a
 * GIF in parts, and X then processes it. The media upload needs the `media`
 * scope, which an account connected before it was requested does not have.
 */

const NETWORK = "X"
const API = "https://api.x.com/2"
const UPLOAD = `${API}/media/upload`
const GIF_MAX_BYTES = 15_000_000
const VIDEO_MAX_BYTES = 500_000_000
/** X takes up to 8 MB in one part. */
const PART_BYTES = 4 * 1024 * 1024
const DEFAULT_WAIT_SECONDS = 5
const SEVERAL = `A post on X can have up to ${X_MAX_PHOTOS} pictures, or one GIF or video.`
const UPLOAD_CALL = {
  timeoutMs: UPLOAD_TIMEOUT_MS,
  forbiddenHint: "If this X account was connected before media posting was added, reconnect it in Integrations.",
}

interface XUpload {
  data?: {
    id?: string
    processing_info?: { state?: string; check_after_secs?: number }
  }
}

function uploadState(upload: XUpload): UploadState {
  const info = upload.data?.processing_info
  if (!info || info.state === "succeeded") return { state: "ready" }
  if (info.state === "failed") return { state: "failed" }
  return { state: "processing", waitMs: Math.max(1, info.check_after_secs ?? DEFAULT_WAIT_SECONDS) * 1000 }
}

function idOf(upload: XUpload): string {
  const id = upload.data?.id
  if (!id) throw new BadBodyError("X did not accept the file. Nothing was posted.")
  return id
}

function filePart(bytes: Buffer, contentType: string): Blob {
  return new Blob([new Uint8Array(bytes)], { type: contentType })
}

async function uploadPicture(steps: PublishSteps, auth: Record<string, string>, media: PublishMedia): Promise<string> {
  const form = new FormData()
  form.append("media", filePart(media.bytes, media.contentType), "picture")
  form.append("media_category", "tweet_image")
  return idOf(await steps.jsonBefore<XUpload>(UPLOAD, { method: "POST", headers: auth, body: form }, UPLOAD_CALL))
}

async function uploadInParts(steps: PublishSteps, auth: Record<string, string>, media: PublishMedia): Promise<string> {
  const { bytes, contentType } = media
  const id = idOf(
    await steps.jsonBefore<XUpload>(
      `${UPLOAD}/initialize`,
      {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({
          media_type: contentType,
          total_bytes: bytes.length,
          media_category: contentType === "image/gif" ? "tweet_gif" : "tweet_video",
        }),
      },
      UPLOAD_CALL,
    ),
  )

  for (let part = 0; part * PART_BYTES < bytes.length; part++) {
    const form = new FormData()
    form.append("segment_index", String(part))
    form.append("media", filePart(bytes.subarray(part * PART_BYTES, (part + 1) * PART_BYTES), contentType), "part")
    await steps.callBefore(`${UPLOAD}/${id}/append`, { method: "POST", headers: auth, body: form }, UPLOAD_CALL)
  }

  const finished = await steps.jsonBefore<XUpload>(`${UPLOAD}/${id}/finalize`, { method: "POST", headers: auth })
  await steps.waitUntilReady(uploadState(finished), async () =>
    uploadState(await steps.jsonBefore<XUpload>(`${UPLOAD}?command=STATUS&media_id=${id}`, { headers: auth })),
  )
  return id
}

/** One picture of several: X takes no video or GIF beside them. */
async function uploadOneOfSeveral(steps: PublishSteps, auth: Record<string, string>, url: string): Promise<string> {
  const media = await steps.download(url, X_PHOTO_MAX_BYTES)
  if (!media.contentType.startsWith("image/") || media.contentType === "image/gif") throw new BadBodyError(SEVERAL)
  return uploadPicture(steps, auth, media)
}

async function uploadMedia(steps: PublishSteps, auth: Record<string, string>, url: string): Promise<string> {
  const media = await steps.download(url, VIDEO_MAX_BYTES)
  if (media.contentType.startsWith("video/")) return uploadInParts(steps, auth, media)
  if (!media.contentType.startsWith("image/")) throw new BadBodyError("X can only post a picture, a GIF or a video.")

  const isGif = media.contentType === "image/gif"
  const limit = isGif ? GIF_MAX_BYTES : X_PHOTO_MAX_BYTES
  if (media.bytes.length > limit) {
    throw new BadBodyError(`X takes a ${isGif ? "GIF" : "picture"} of up to ${limit / 1_000_000} MB. This one is larger.`)
  }
  return isGif ? uploadInParts(steps, auth, media) : uploadPicture(steps, auth, media)
}

async function uploadAll(steps: PublishSteps, auth: Record<string, string>, urls: readonly string[]): Promise<string[]> {
  if (urls.length <= 1) return Promise.all(urls.map((url) => uploadMedia(steps, auth, url)))
  const ids: string[] = []
  for (const url of urls) ids.push(await uploadOneOfSeveral(steps, auth, url))
  return ids
}

/** Created: an unreadable answer must not look like a post that failed. */
async function createdPost(res: Response): Promise<PublishResult> {
  const created = (await res.json().catch(() => ({}))) as { data?: { id?: string } }
  const postId = created.data?.id
  return {
    success: true,
    ...(postId ? { platformPostId: postId, platformPostUrl: `https://x.com/i/status/${postId}` } : {}),
  }
}

export const xPublisher: PlatformPublisher = {
  async publish(accessToken: string, request: PublishRequest, metadata: Record<string, unknown>): Promise<PublishResult> {
    const items = request.mediaItems ?? []
    // A comment is sent only by `comment`, under its post.
    if (request.action === FIRST_COMMENT_ACTION) throw new BadBodyError("A first comment cannot be posted by itself.")
    if (items.length > 1 && (items.length > X_MAX_PHOTOS || items.some((item) => item.type !== "photo"))) throw new BadBodyError(SEVERAL)
    const oneUrl = request.mediaUrl ?? items[0]?.url
    const urls = items.length > 1 ? items.map((item) => item.url) : oneUrl ? [oneUrl] : []
    const text = request.caption?.trim() ?? ""
    if (!text && urls.length === 0) throw new BadBodyError("A post on X needs text, a picture or a video.")

    const steps = publishSteps(NETWORK, metadata)
    const auth = { Authorization: `Bearer ${accessToken}` }
    const mediaIds = await uploadAll(steps, auth, urls)
    const { replySettings } = request
    const res = await steps.callToPost(`${API}/tweets`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(text ? { text } : {}),
        ...(mediaIds.length > 0 ? { media: { media_ids: mediaIds }, made_with_ai: request.aiGenerated !== false } : {}),
        ...(request.paidPromotion === true ? { paid_partnership: true } : {}),
        ...(replySettings && replySettings !== "everyone" ? { reply_settings: replySettings } : {}),
      }),
    })
    return createdPost(res)
  },

  /** On X a comment is a post that replies to another. */
  async comment(accessToken, { postId, text }, metadata) {
    const res = await publishSteps(NETWORK, metadata).callToPost(
      `${API}/tweets`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text, reply: { in_reply_to_tweet_id: postId } }),
      },
      { what: "comment" },
    )
    return createdPost(res)
  },
}
