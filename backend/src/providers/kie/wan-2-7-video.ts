import { normalizeWan27VideoResolution, videoDefaultDurationSec } from "@nodaro/shared/models"

import { kieCreditsUsd } from "./billed-cost.js"

/** What KIE bills per second of a Wan 2.7 video, in KIE credits, by size: one rate on image-to-video, text-to-video and VideoEdit (kie.ai/wan-2-7-video, read 2026-12-25). */
export const WAN_27_VIDEO_KIE_CREDITS_PER_SEC: Readonly<Record<"720p" | "1080p", number>> = { "720p": 16, "1080p": 24 }

/** The KIE credits listed for `seconds` of Wan 2.7 video at `resolution`. */
export function wan27VideoKieCredits(resolution: unknown, seconds: number): number {
  return WAN_27_VIDEO_KIE_CREDITS_PER_SEC[normalizeWan27VideoResolution(resolution)] * seconds
}

/** The USD KIE lists for that clip: what a job records when its task's record states no bill. */
export function wan27VideoCostUsd(resolution: unknown, seconds: number): number {
  return kieCreditsUsd(wan27VideoKieCredits(resolution, seconds))
}

/**
 * Pins the two levers a Wan 2.7 image- or text-to-video run is priced by onto
 * its request: the size through `normalizeWan27VideoResolution` (the function
 * the credit identifier reads) and, when the run names no length, the model's
 * default one. Both are KIE's own defaults, so an omitted lever renders as it did.
 */
export function applyWan27VideoParams(input: Record<string, unknown>, resolution: unknown): void {
  input.resolution = normalizeWan27VideoResolution(resolution)
  input.duration ??= String(videoDefaultDurationSec("wan-2.7-i2v"))
}
