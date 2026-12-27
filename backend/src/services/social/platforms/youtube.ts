import { NotPublishedError } from "../providers/types.js"
import type { PlatformPublisher, PublishRequest, PublishResult } from "./index.js"
import { publishSteps, UPLOAD_TIMEOUT_MS, type PublishSteps } from "./publish-steps.js"

const NETWORK = "YouTube"
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"
/** Held in memory while it uploads, so far below YouTube's own limit. */
const VIDEO_MAX_BYTES = 500_000_000
/** One part of the upload. YouTube takes multiples of 256 KB. */
const PART_BYTES = 8 * 1024 * 1024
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
 * Send the video in parts. Only the part that ends the file creates the video,
 * so it alone can have an unknown outcome. Returns YouTube's last answer.
 */
async function sendVideo(steps: PublishSteps, uploadUrl: string, bytes: Buffer): Promise<Response> {
  let from = 0
  for (;;) {
    const to = Math.min(from + PART_BYTES, bytes.length)
    const init: RequestInit = {
      method: "PUT",
      headers: { "Content-Type": "video/*", "Content-Range": `bytes ${from}-${to - 1}/${bytes.length}` },
      body: new Uint8Array(bytes.subarray(from, to)),
      redirect: "manual",
    }
    const opts = { timeoutMs: UPLOAD_TIMEOUT_MS, alsoOk: MORE_EXPECTED }
    const res = to === bytes.length ? await steps.callToPost(uploadUrl, init, opts) : await steps.callBefore(uploadUrl, init, opts)
    if (res.status !== MORE_EXPECTED) return res
    const stored = storedBytes(res)
    if (stored <= from) throw new NotPublishedError("YouTube stopped taking the video. Nothing was posted. Try again in a few minutes.")
    from = stored
  }
}

export const youtubePublisher: PlatformPublisher = {
  async publish(accessToken: string, request: PublishRequest, metadata: Record<string, unknown>): Promise<PublishResult> {
    const steps = publishSteps(NETWORK, metadata)
    const { bytes } = await steps.download(request.mediaUrl, VIDEO_MAX_BYTES)

    const opened = await steps.callBefore(UPLOAD, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Upload-Content-Type": "video/*",
        "X-Upload-Content-Length": String(bytes.length),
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
      }),
    })
    const uploadUrl = opened.headers.get("location")
    if (!uploadUrl) {
      throw new NotPublishedError("YouTube did not open the upload. Nothing was posted. Try again in a few minutes.")
    }

    const sent = await sendVideo(steps, uploadUrl, bytes)
    // Created: an unreadable answer must not look like an upload that failed.
    const { id } = (await sent.json().catch(() => ({}))) as { id?: string }
    return {
      success: true,
      ...(id ? { platformPostId: id, platformPostUrl: `https://www.youtube.com/watch?v=${id}` } : {}),
    }
  },
}
