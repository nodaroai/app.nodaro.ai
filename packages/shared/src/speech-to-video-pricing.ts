/**
 * The one reading of a Speech to Video run's levers: what the run sends and
 * the credit id it is priced on, so a price never names a clip the run does
 * not ask for. The clip lasts the frames sent divided by the frame rate, and
 * it is priced by that length, rounded up to a whole second:
 * `speech-to-video:<resolution>:<N>s`. A frame rate above the default 16 makes
 * a shorter clip of the same frames and is priced as 16 a second
 * ({@link SpeechToVideoRun.pricedSec}). The ids with no length
 * (`speech-to-video`, `:580p`, `:720p`) are the default run's price.
 */
export const SPEECH_TO_VIDEO_RESOLUTIONS = ["480p", "580p", "720p"] as const
export type SpeechToVideoResolution = (typeof SPEECH_TO_VIDEO_RESOLUTIONS)[number]

/** Frames go in steps of 4; the node offers 40 to 80. */
export const SPEECH_TO_VIDEO_FRAMES = { min: 40, max: 80, step: 4, default: 80 } as const
export const SPEECH_TO_VIDEO_FPS = { min: 8, max: 24, default: 16 } as const
/** The inference steps the model takes. They refine the clip: neither its length nor its price follows them. */
export const SPEECH_TO_VIDEO_STEPS = { min: 2, max: 40 } as const
/** The priced lengths, in whole seconds: 40 frames at 16 a second (or more) to 80 at 8. */
export const SPEECH_TO_VIDEO_SECONDS = { min: 3, max: 10 } as const

export interface SpeechToVideoRun {
  readonly resolution: SpeechToVideoResolution
  readonly numFrames: number
  readonly fps: number
  /** The inference steps the run sends; undefined when it names none, and the model uses its own. */
  readonly inferenceSteps?: number
  /**
   * The seconds the run is priced on: the clip's length, and never less than
   * its frames make at the model's own 16 a second, the count a clip's seconds
   * can be billed by whatever rate it plays at.
   */
  readonly pricedSec: number
  /** {@link pricedSec}, rounded up to the whole second of the credit id. */
  readonly seconds: number
  readonly creditId: string
}

function whole(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN
  return Number.isFinite(n) ? Math.round(n) : undefined
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** The run a Speech to Video request makes. A lever left out (or unreadable) is the default, one off the list the nearest the model takes. */
export function speechToVideoRun(levers: { resolution?: unknown; numFrames?: unknown; fps?: unknown; inferenceSteps?: unknown }): SpeechToVideoRun {
  const resolution = SPEECH_TO_VIDEO_RESOLUTIONS.find((r) => r === levers.resolution) ?? "480p"
  const { min, max, step } = SPEECH_TO_VIDEO_FRAMES
  const numFrames = clamp(Math.round((whole(levers.numFrames) ?? SPEECH_TO_VIDEO_FRAMES.default) / step) * step, min, max)
  const fps = clamp(whole(levers.fps) ?? SPEECH_TO_VIDEO_FPS.default, SPEECH_TO_VIDEO_FPS.min, SPEECH_TO_VIDEO_FPS.max)
  const steps = whole(levers.inferenceSteps)
  const inferenceSteps = steps === undefined ? undefined : clamp(steps, SPEECH_TO_VIDEO_STEPS.min, SPEECH_TO_VIDEO_STEPS.max)
  const pricedSec = numFrames / Math.min(fps, SPEECH_TO_VIDEO_FPS.default)
  const seconds = Math.ceil(pricedSec)
  return { resolution, numFrames, fps, inferenceSteps, pricedSec, seconds, creditId: `speech-to-video:${resolution}:${seconds}s` }
}
