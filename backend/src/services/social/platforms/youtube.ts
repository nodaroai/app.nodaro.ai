import { BadBodyError, NotPublishedError } from "../providers/types.js"
import type { PlatformPublisher, PublishRequest, PublishResult, SubmissionHooks } from "./index.js"
import { publishSteps, UPLOAD_TIMEOUT_MS, type PublishSteps } from "./publish-steps.js"
import { bufferSource, openVideoSource, type VideoSource } from "./video-source.js"
import { readThumbnail, setThumbnail } from "./youtube-thumbnail.js"

const NETWORK = "YouTube"
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"
/** The part that declares a paid promotion. Unsent, the video declares neither that it is one nor that it is not. */
const PAID_PART = ",paidProductPlacementDetails"
/** Read and sent a part at a time. */
const VIDEO_MAX_BYTES = 5 * 1024 ** 3
/** The most that is held in memory (a server that serves only whole files), and that is posted while a request waits. */
const WHOLE_VIDEO_MAX_BYTES = 500_000_000
/** Enough for the largest video at 2 MB a second. */
const UPLOAD_BUDGET_MS = 45 * 60_000
const PART_TRIES = 3
const PART_RETRY_WAIT_MS = 2_000
/** YouTube's answer to a part when it waits for more. */
const MORE_EXPECTED = 308
const TITLE_MAX = 100
const DESCRIPTION_MAX_BYTES = 5000
/** People & Blogs, the category YouTube itself falls back to. */
const DEFAULT_CATEGORY = "22"

/** YouTube refuses the whole upload when a title or a description holds an angle bracket. */
function withoutAngleBrackets(text: string): string {
  return text.replace(/[<>]/g, "")
}

/** At most `max` characters, never cutting one in half. */
function cut(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")
}

/** At most `max` UTF-8 bytes, never cutting a character in half. */
function cutBytes(text: string, max: number): string {
  const bytes = Buffer.from(text, "utf8")
  if (bytes.length <= max) return text
  let end = max
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1
  return bytes.subarray(0, end).toString("utf8")
}

export function youtubeTitle(request: PublishRequest): string {
  return cut(withoutAngleBrackets(request.title || request.caption || "").trim() || "Untitled", TITLE_MAX)
}

/** How many bytes YouTube says it holds: "bytes=0-N", or no header when it holds none. */
function storedBytes(res: Response): number {
  const last = /-(\d+)$/.exec(res.headers.get("range") ?? "")?.[1]
  return last === undefined ? 0 : Number(last) + 1
}

/**
 * Send a part that does not end the file. One dropped connection must not cost
 * a long upload: YouTube is asked what it has stored, and the part is sent
 * again only when it stored none of it.
 */
async function sendPart(steps: PublishSteps, uploadUrl: string, init: RequestInit, from: number, size: number): Promise<Response> {
  const ask: RequestInit = { method: "PUT", headers: { "Content-Range": `bytes */${size}` }, redirect: "manual" }
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await steps.callBefore(uploadUrl, init, { timeoutMs: UPLOAD_TIMEOUT_MS, alsoOk: MORE_EXPECTED })
    } catch (err) {
      if (!(err instanceof NotPublishedError) || attempt === PART_TRIES) throw err
    }
    await new Promise((resolve) => setTimeout(resolve, PART_RETRY_WAIT_MS))
    try {
      const now = await steps.callBefore(uploadUrl, ask, { alsoOk: MORE_EXPECTED })
      if (storedBytes(now) > from) return now
    } catch (err) {
      if (!(err instanceof NotPublishedError)) throw err
    }
  }
}

/** The video, read in parts where its server allows it. */
async function openVideo(steps: PublishSteps, url: string | undefined, callerWaits: boolean): Promise<VideoSource> {
  const inParts = url ? await openVideoSource(url, NETWORK, steps.timeFor) : null
  if (!inParts) return bufferSource((await steps.download(url, WHOLE_VIDEO_MAX_BYTES)).bytes)
  if (inParts.size > VIDEO_MAX_BYTES) throw new BadBodyError("This video is too large. The limit is 5 GB.")
  if (callerWaits && inParts.size > WHOLE_VIDEO_MAX_BYTES) {
    throw new BadBodyError("This video is over 500 MB, too large to post right away. Schedule it on the calendar and it goes out by itself.")
  }
  return inParts
}

/**
 * Send the video in parts. Only the part that ends the file creates the video,
 * so it alone can have an unknown outcome. Returns YouTube's last answer.
 */
async function sendVideo(steps: PublishSteps, uploadUrl: string, video: VideoSource): Promise<Response> {
  let from = 0
  for (;;) {
    const bytes = await video.part(from)
    const to = from + bytes.length
    const init: RequestInit = {
      method: "PUT",
      headers: { "Content-Type": "video/*", "Content-Range": `bytes ${from}-${to - 1}/${video.size}` },
      body: new Uint8Array(bytes),
      redirect: "manual",
    }
    const opts = { timeoutMs: UPLOAD_TIMEOUT_MS, alsoOk: MORE_EXPECTED }
    const res = to === video.size ? await steps.callToPost(uploadUrl, init, opts) : await sendPart(steps, uploadUrl, init, from, video.size)
    if (res.status !== MORE_EXPECTED) return res
    const stored = storedBytes(res)
    if (stored <= from) throw new NotPublishedError("YouTube stopped taking the video. Nothing was posted. Try again in a few minutes.")
    from = stored
  }
}

const videoUrl = (id: string): string => `https://www.youtube.com/watch?v=${id}`
const THUMBNAIL_UNKNOWN = "The video is published, but its thumbnail may not have been set. Check it on YouTube."

export const youtubePublisher: PlatformPublisher = {
  async publish(accessToken: string, request: PublishRequest, metadata: Record<string, unknown>): Promise<PublishResult> {
    const { submittedPostId, onSubmitted } = metadata as SubmissionHooks
    const takesThumbnail = Boolean(request.thumbnailUrl) && request.action !== "upload-short"
    // Uploaded by a run that was cut off after it: never upload it again.
    if (submittedPostId) {
      return {
        success: true,
        platformPostId: submittedPostId,
        platformPostUrl: videoUrl(submittedPostId),
        ...(takesThumbnail ? { warning: THUMBNAIL_UNKNOWN } : {}),
      }
    }
    const steps = publishSteps(NETWORK, metadata, UPLOAD_BUDGET_MS)
    const video = await openVideo(steps, request.mediaUrl, metadata.publishDeadlineMs !== undefined)
    // YouTube shows its own picture for a Short.
    const thumbnail = takesThumbnail ? await readThumbnail(steps, request.thumbnailUrl!) : null

    const paid = request.paidPromotion === true
    const opened = await steps.callBefore(paid ? UPLOAD + PAID_PART : UPLOAD, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Upload-Content-Type": "video/*",
        "X-Upload-Content-Length": String(video.size),
      },
      body: JSON.stringify({
        snippet: {
          title: youtubeTitle(request),
          description: cutBytes(withoutAngleBrackets(request.description || request.caption || ""), DESCRIPTION_MAX_BYTES),
          tags: request.tags ?? [],
          categoryId: request.categoryId ?? DEFAULT_CATEGORY,
        },
        status: {
          privacyStatus: request.privacy || "private",
          selfDeclaredMadeForKids: request.madeForKids === true,
          containsSyntheticMedia: request.aiGenerated !== false,
        },
        ...(paid ? { paidProductPlacementDetails: { hasPaidProductPlacement: true } } : {}),
      }),
    })
    const uploadUrl = opened.headers.get("location")
    if (!uploadUrl) {
      throw new NotPublishedError("YouTube did not open the upload. Nothing was posted. Try again in a few minutes.")
    }

    const sent = await sendVideo(steps, uploadUrl, video)
    // Created: an unreadable answer must not look like an upload that failed.
    const { id } = (await sent.json().catch(() => ({}))) as { id?: string }
    // Kept before the thumbnail, which can take a minute: the video is already out.
    if (id) await onSubmitted?.(id).catch(() => {})
    const warning = thumbnail ? await setThumbnail(steps, accessToken, id, thumbnail) : undefined
    return {
      success: true,
      ...(id ? { platformPostId: id, platformPostUrl: videoUrl(id) } : {}),
      ...(warning ? { warning } : {}),
    }
  },
}
