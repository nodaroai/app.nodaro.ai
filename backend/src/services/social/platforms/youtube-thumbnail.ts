import type { PublishSteps } from "./publish-steps.js"
import { stillJpeg } from "../photo-fit.js"

/**
 * The picture YouTube shows for a video. It is read before the upload opens
 * and set once the video exists, so nothing here ever fails a post: what goes
 * wrong becomes a sentence for the person.
 */

const SET_THUMBNAIL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId="
const THUMBNAIL_MAX_BYTES = 50_000_000
const TAKEN_AS_IS: ReadonlySet<string> = new Set(["image/jpeg", "image/png"])
/** The video is what matters: a slow picture must not use up its time. */
const READ_TIMEOUT_MS = 30_000
const TRIES = 2
const RETRY_WAIT_MS = 3_000

const UNREADABLE = "The video is on YouTube, but the thumbnail picture could not be used, so YouTube picked one from the video."
const NOT_VERIFIED =
  "The video is on YouTube without your thumbnail. YouTube takes a thumbnail only from a channel with a verified phone number: verify it at youtube.com/verify, then add the picture in YouTube Studio."
const NOT_TAKEN = "The video is on YouTube, but YouTube did not take the thumbnail. You can add the picture in YouTube Studio."

export type Thumbnail = { readonly bytes: Buffer; readonly contentType: string } | "unreadable"

/** The picture as YouTube takes it: JPEG and PNG as they are, anything else as a JPEG. */
export async function readThumbnail(steps: PublishSteps, url: string): Promise<Thumbnail> {
  try {
    const { bytes, contentType } = await steps.download(url, THUMBNAIL_MAX_BYTES, READ_TIMEOUT_MS)
    if (TAKEN_AS_IS.has(contentType)) return { bytes, contentType }
    return { bytes: await stillJpeg(bytes), contentType: "image/jpeg" }
  } catch (err) {
    console.warn("[youtube] could not read a thumbnail:", err instanceof Error ? err.message : err)
    return "unreadable"
  }
}

/** Set the thumbnail. Returns what to tell the person when YouTube shows another one, or undefined. */
export async function setThumbnail(steps: PublishSteps, accessToken: string, videoId: string | undefined, picture: Thumbnail): Promise<string | undefined> {
  if (picture === "unreadable") return UNREADABLE
  if (!videoId) return NOT_TAKEN
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await steps.callBefore(
        SET_THUMBNAIL + encodeURIComponent(videoId),
        {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": picture.contentType },
          body: new Uint8Array(picture.bytes),
        },
        { alsoOk: 403 },
      )
      return res.status === 403 ? NOT_VERIFIED : undefined
    } catch (err) {
      console.warn("[youtube] could not set a thumbnail:", err instanceof Error ? err.message : err)
      if (attempt === TRIES) return NOT_TAKEN
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS))
    }
  }
}
