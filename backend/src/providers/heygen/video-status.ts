/**
 * HeyGen video status: GET /v3/videos/{video_id}, the one read both video
 * flows (ai-avatar and cinematic-avatar) poll until a render finishes.
 *
 * HeyGen retired GET /v1/video_status.get: it answers HTTP 410
 * `endpoint_retired` and names this address as the replacement. Both pollers
 * read through here, so the address and the shape of its answer live in one
 * place.
 *
 * What changed in the answer: there is no `code` / `message` wrapper;
 * `waiting` became `pending`; the failure reason moved from `error` to
 * `failure_message` (with a machine code in `failure_code`). `duration` is
 * still fractional seconds, the same number the v1 answer gave for the same
 * video, so billing reads it unchanged.
 */

import { heygenFetch, HeygenError } from "./client.js"
import type { RawVideoDetail, RawVideoDetailResponse } from "./types.js"

/** The one label every status read is recorded under: its path carries the video id. */
export const VIDEO_STATUS_OPERATION = "heygen/v3/videos/{video_id}"

export interface HeygenVideoStatus {
  status: RawVideoDetail["status"]
  /** Set once completed. Signed and EXPIRING: re-host it at once. */
  videoUrl?: string
  /** Fractional seconds, set once completed. */
  durationSec?: number
  /** Why it failed, when status is "failed" and HeyGen said. */
  error?: string
}

/**
 * Reads one video's status. Throws `HeygenError` when HeyGen answers with an
 * error (an unknown id is a 404 `video_not_found`) or with no video at all.
 */
export async function getVideoStatus(videoId: string): Promise<HeygenVideoStatus> {
  const { data } = await heygenFetch<RawVideoDetailResponse>(
    `/v3/videos/${encodeURIComponent(videoId)}`,
    undefined,
    { modelKey: null, operation: VIDEO_STATUS_OPERATION },
  )
  if (!data) {
    throw new HeygenError("HeyGen returned no video status")
  }
  return {
    status: data.status,
    videoUrl: data.video_url || undefined,
    durationSec: data.duration ?? undefined,
    error: data.failure_message || data.failure_code || undefined,
  }
}
