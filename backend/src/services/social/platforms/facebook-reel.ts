import { displayedFrame } from "../../../lib/displayed-frame.js"
import { probeVideoSource } from "../../../providers/video/ffmpeg-utils.js"
import { NotPublishedError } from "../providers/types.js"
import { GraphRefusedError, GraphRetryLaterError, graphRefusal } from "./graph-error.js"
import type { PublishResult } from "./index.js"
import { publishSteps, type UploadState } from "./publish-steps.js"

/**
 * A Page reel labeled as made with AI. Facebook has that label for reels only:
 * its calls for ordinary videos and photos take none.
 *
 * The reel is opened, Facebook reads the file by its link, and the last call
 * publishes it. Everything before that call posted nothing.
 */

/** The version whose reference lists `is_ai_generated` for a reel. */
const GRAPH = "https://graph.facebook.com/v27.0"
const UPLOAD = "https://rupload.facebook.com/video-upload/v27.0"
const NETWORK = "Facebook"
const LABEL = "Facebook reel failed"

/** What Facebook takes as a reel. */
const REEL = { minSec: 3, maxSec: 90, minWidth: 540, minHeight: 960, shape: 9 / 16, shapeSlack: 0.02 } as const

const PROBE_TIMEOUT_MS = 30_000
const POLL_MS = 3_000
/** The file has arrived, whatever Facebook is still doing with it. */
const ARRIVED: ReadonlySet<string> = new Set(["upload_complete", "processing", "ready"])
const FAILED: ReadonlySet<string> = new Set(["error", "expired", "upload_failed"])

/** Whether Facebook would take this video as a reel. One that cannot be measured is not one. */
export async function fitsReel(url: string): Promise<boolean> {
  try {
    const probe = await probeVideoSource(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    const { width, height } = displayedFrame(probe)
    const seconds = probe.durationSeconds
    return (
      seconds >= REEL.minSec && seconds <= REEL.maxSec &&
      width >= REEL.minWidth && height >= REEL.minHeight &&
      Math.abs(width / height - REEL.shape) <= REEL.shapeSlack
    )
  } catch {
    return false
  }
}

interface Reel {
  readonly pageId: string
  readonly token: string
  readonly videoUrl: string
  readonly caption: string
}

interface VideoStatus {
  readonly status?: { readonly video_status?: string; readonly processing_phase?: { readonly error?: { readonly message?: string } } }
}

/** One call. A 4xx posted nothing, in Facebook's own words; anything else is left to the caller. */
async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (res.ok) return (await res.json()) as T
  const text = await res.text().catch(() => "")
  if (res.status >= 400 && res.status < 500) throw graphRefusal(LABEL, res.status, text)
  throw new Error(`${LABEL}: ${text || `HTTP ${res.status}`}`)
}

/** A call made before the reel is published: whatever goes wrong, nothing was posted. */
async function callBefore<T>(url: string, init: RequestInit): Promise<T> {
  try {
    return await call<T>(url, init)
  } catch (err) {
    if (err instanceof GraphRefusedError || err instanceof GraphRetryLaterError) throw err
    throw new NotPublishedError(`Could not hand the video to ${NETWORK}. Nothing was posted. Try again in a few minutes.`)
  }
}

const json = (body: Record<string, unknown>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
})

function stateOf({ status }: VideoStatus): UploadState {
  const now = status?.video_status ?? ""
  if (ARRIVED.has(now)) return { state: "ready" }
  if (FAILED.has(now)) return { state: "failed", reason: status?.processing_phase?.error?.message }
  return { state: "processing", waitMs: POLL_MS }
}

export async function publishReel(reel: Reel, metadata: Record<string, unknown>): Promise<PublishResult> {
  const steps = publishSteps(NETWORK, metadata)
  const reels = `${GRAPH}/${reel.pageId}/video_reels`

  const { video_id: videoId } = await callBefore<{ video_id?: string }>(reels, json({ upload_phase: "start", access_token: reel.token }))
  if (!videoId) throw new NotPublishedError(`${NETWORK} did not open the upload. Nothing was posted. Try again in a few minutes.`)

  const authorization = `OAuth ${reel.token}`
  await callBefore(`${UPLOAD}/${videoId}`, { method: "POST", headers: { Authorization: authorization, file_url: reel.videoUrl } })
  const check = async (): Promise<UploadState> =>
    stateOf(await callBefore<VideoStatus>(`${GRAPH}/${videoId}?fields=status`, { headers: { Authorization: authorization } }))
  await steps.waitUntilReady(await check(), check)

  await call(reels, json({
    upload_phase: "finish",
    video_id: videoId,
    video_state: "PUBLISHED",
    description: reel.caption,
    is_ai_generated: true,
    access_token: reel.token,
  }))
  return { success: true, platformPostId: videoId, platformPostUrl: `https://www.facebook.com/reel/${videoId}` }
}
