/**
 * What Replicate bills per second of a Kling 3 Omni render
 * (`kwaivgi/kling-v3-omni-video`), in thousandths of a USD, by resolution
 * (standard = 720p, pro = 1080p) and sound: the model's own page, read
 * 2026-12-25. The credit rows (ee/billing/kling-pricing.ts) and the cost a job
 * records are both built from these figures.
 */
import { KLING_3_OMNI_PROVIDER, kling3OmniResolution, pricedOutputDurationSec, videoAudioPricedOn, type VideoAudioRequest } from "@nodaro/shared/models"

const KLING_3_OMNI_USD_THOUSANDTHS_PER_SEC = {
  "720p": { silent: 168, audio: 224 },
  "1080p": { silent: 224, audio: 280 },
} as const

/** The settings of a request that decide a Kling 3 Omni render. */
export type Kling3OmniRequest = VideoAudioRequest & { readonly duration?: number | string; readonly resolution?: unknown }

/**
 * What a Kling 3 Omni request renders, from the functions its credit identifier
 * is built with. The runner sends exactly this, so a run is priced at what it
 * is sent, and a run recovered after its worker died costs the same.
 */
export function kling3OmniRender(request: Kling3OmniRequest): { readonly resolution: "720p" | "1080p"; readonly sound: boolean; readonly seconds: number } {
  return {
    resolution: kling3OmniResolution(request.resolution),
    sound: videoAudioPricedOn(KLING_3_OMNI_PROVIDER, request),
    seconds: pricedOutputDurationSec(KLING_3_OMNI_PROVIDER, request.duration),
  }
}

/** The USD of a Kling 3 Omni render of `seconds`. */
export function kling3OmniCostUsd(resolution: "720p" | "1080p", sound: boolean, seconds: number): number {
  const rate = KLING_3_OMNI_USD_THOUSANDTHS_PER_SEC[resolution]
  return ((sound ? rate.audio : rate.silent) * seconds) / 1000
}
