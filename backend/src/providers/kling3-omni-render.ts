/**
 * What a Kling 3 Omni request renders: its length, resolution and sound. The
 * model runs in two places (`kie/kling3-omni.ts`, and `replicate/video.ts` for a
 * run with frames and reference images together), and both send exactly this,
 * read by the functions its credit identifier is built with. So a run is priced
 * at what it is sent wherever it runs, and a run recovered after its worker died
 * costs the same.
 */
import { KLING_3_OMNI_PROVIDER, kling3OmniResolution, pricedOutputDurationSec, videoAudioPricedOn, type VideoAudioRequest } from "@nodaro/shared/models"

/** The settings of a request that decide a Kling 3 Omni render. */
export type Kling3OmniRequest = VideoAudioRequest & { readonly duration?: number | string; readonly resolution?: unknown }

export interface Kling3OmniRender {
  readonly resolution: "720p" | "1080p"
  readonly sound: boolean
  readonly seconds: number
}

export function kling3OmniRender(request: Kling3OmniRequest): Kling3OmniRender {
  return {
    resolution: kling3OmniResolution(request.resolution),
    sound: videoAudioPricedOn(KLING_3_OMNI_PROVIDER, request),
    seconds: pricedOutputDurationSec(KLING_3_OMNI_PROVIDER, request.duration),
  }
}
