/**
 * What a Wan 2.6, Wan 2.6 Flash or Wan 2.2 Turbo run renders, and the credit
 * row it is charged. ONE reading, {@link wanRun}, shared by the KIE runner
 * (which sends its length, resolution and sound) and by every price (the
 * routes, the workflow run, the estimates, the editor): what is charged is what
 * is sent, for a setting that was named, left out or not offered alike.
 */
import { bandPixels, nearestResolutionBand } from "./model-catalog.js"
import { snapToNearestDuration } from "./model-constants.js"

export type WanRunLane = "image-to-video" | "text-to-video" | "video-to-video"

export interface WanRun {
  /** The length sent and charged, in seconds. */
  readonly durationSec: number
  /** The resolution sent and charged. */
  readonly resolution: "480p" | "720p" | "1080p"
  /** The clip is made with sound: Wan 2.6 Flash only (absent on a model without the setting). */
  readonly audio?: boolean
  /** The run's price row, `<head>:<N>s:<resolution>[:audio]`. */
  readonly creditId: string
}

interface WanRunSpec {
  readonly head: string
  readonly durations: readonly number[]
  readonly resolutions: readonly WanRun["resolution"][]
  /** Rendered when the request names no resolution. */
  readonly defaultResolution: WanRun["resolution"]
  /** The sound setting moves the price. */
  readonly audioPriced?: boolean
}

const WAN_26_RESOLUTIONS = ["720p", "1080p"] as const
const WAN_TURBO_RESOLUTIONS = ["480p", "720p"] as const

const WAN_I2V: WanRunSpec = { head: "wan-i2v", durations: [5, 10, 15], resolutions: WAN_26_RESOLUTIONS, defaultResolution: "720p" }
const WAN_T2V: WanRunSpec = { head: "wan-t2v", durations: [5, 10, 15], resolutions: WAN_26_RESOLUTIONS, defaultResolution: "1080p" }
const WAN_V2V: WanRunSpec = { head: "wan", durations: [5, 10], resolutions: WAN_26_RESOLUTIONS, defaultResolution: "1080p" }
const WAN_FLASH_V2V: WanRunSpec = { head: "wan-flash", durations: [5, 10], resolutions: WAN_26_RESOLUTIONS, defaultResolution: "1080p", audioPriced: true }
const WAN_TURBO_I2V: WanRunSpec = { head: "wan-turbo", durations: [5], resolutions: WAN_TURBO_RESOLUTIONS, defaultResolution: "480p" }
const WAN_TURBO_T2V: WanRunSpec = { head: "wan-turbo-t2v", durations: [5], resolutions: WAN_TURBO_RESOLUTIONS, defaultResolution: "720p" }

/**
 * `wan-i2v` only starts from an image and `wan` only from text, so each is read
 * by its id whatever generation lane is named; Wan Turbo is one id for both.
 */
function wanRunSpec(provider: string, lane: WanRunLane): WanRunSpec | undefined {
  if (lane === "video-to-video") return provider === "wan" ? WAN_V2V : provider === "wan-flash" ? WAN_FLASH_V2V : undefined
  if (provider === "wan-i2v") return WAN_I2V
  if (provider === "wan") return WAN_T2V
  if (provider === "wan-turbo") return lane === "text-to-video" ? WAN_TURBO_T2V : WAN_TURBO_I2V
  return undefined
}

/**
 * The run `provider` makes on `lane` of these settings (unvalidated: anything
 * the model does not offer is what it renders instead), or undefined for a
 * model that is not one of these. No length is 5 seconds, and no resolution the
 * lane's own default; a length or a resolution off the model's list is the
 * nearest one on it (480p, on a model of 720p and 1080p, is 720p); sound is on
 * only when it is `true`.
 */
export function wanRun(
  provider: string,
  lane: WanRunLane,
  settings: { readonly duration?: unknown; readonly resolution?: unknown; readonly audio?: unknown },
): WanRun | undefined {
  const spec = wanRunSpec(provider, lane)
  if (!spec) return undefined
  const asked = typeof settings.duration === "string" ? parseInt(settings.duration, 10) : settings.duration
  const durationSec = typeof asked === "number" && asked > 0 ? snapToNearestDuration(asked, spec.durations) : spec.durations[0]!
  const named = typeof settings.resolution === "string" ? settings.resolution.trim().toLowerCase() : undefined
  const resolution = named !== undefined && bandPixels(named) !== undefined
    ? nearestResolutionBand(named, spec.resolutions)
    : spec.defaultResolution
  const row = `${spec.head}:${durationSec}s:${resolution}`
  if (!spec.audioPriced) return { durationSec, resolution, creditId: row }
  const audio = settings.audio === true
  return { durationSec, resolution, audio, creditId: audio ? `${row}:audio` : row }
}
