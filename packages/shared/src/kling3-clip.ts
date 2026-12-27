/**
 * The clip a Kling 3.0 run renders: its length and its sound, from the four
 * settings that decide them. ONE rule, read by the runner (the request it
 * sends), by every price of such a run (the editor's, the server's estimate,
 * the workflow run's hold, both routes and their quote) and by everything that
 * judges how long the clip is (a step after it, the free-credit limits, a
 * published app's listing), so what a node shows and is charged for is what it
 * runs.
 *
 * This file imports nothing on purpose: the length readers
 * (`video-duration.ts`) are read by the model catalog, which the model table
 * (`model-constants.ts`) is built on.
 */

/** Kling 3.0 (KIE `kling-3.0/video`). */
export const KLING_3_PROVIDER = "kling-3.0"

/** The shortest and the longest clip Kling 3.0 renders, and the length of a run that names none: the catalog's own (`MODEL_CATALOG["kling-3.0"]`, held equal by this rule's test). */
export const KLING_3_MIN_CLIP_SEC = 3
export const KLING_3_MAX_CLIP_SEC = 15
export const KLING_3_DEFAULT_CLIP_SEC = 5

/** The settings that decide the clip, as a node or a request carries them (unvalidated). */
export interface Kling3ClipSettings {
  /** Multi-shot mode. */
  readonly multiShot?: unknown
  /** The shots, each with its `duration` in seconds. Read only while multi-shot is on. */
  readonly shots?: unknown
  /** The run's own length, in seconds. */
  readonly duration?: unknown
  /** Sound on or off; on when not set. */
  readonly sound?: unknown
}

/** What a Kling 3.0 run renders ({@link kling3Clip}). */
export interface Kling3Clip {
  /** Its length, in seconds. */
  readonly durationSec: number
  readonly sound: boolean
  /** Its length is its shots' lengths added up. */
  readonly fromShots: boolean
  /** Why its shots cannot be rendered, in words for the person running it. A run with one is refused before anything is held. */
  readonly problem?: string
}

/** A shot's length as a number, however it was stored; 0 when it has none. */
function shotLengthSec(shot: unknown): number {
  const stored = (shot as { readonly duration?: unknown } | null | undefined)?.duration
  const sec = typeof stored === "string" ? parseFloat(stored) : stored
  return typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? sec : 0
}

/** The run's own length: a number as it is, a string's whole seconds, the default when it has none. */
function ownLengthSec(duration: unknown): number {
  const sec = typeof duration === "string" ? parseInt(duration, 10) || KLING_3_DEFAULT_CLIP_SEC : duration
  return typeof sec === "number" && !Number.isNaN(sec) ? sec : KLING_3_DEFAULT_CLIP_SEC
}

/** Why stored shots that are not a list cannot be rendered: only a workflow written outside the editor can hold them. */
const SHOTS_NOT_A_LIST = "The shots could not be read. They must be a list, each shot with a prompt and a length in seconds."

function shotsProblem(lengths: readonly number[], totalSec: number): string | undefined {
  const unset = lengths.indexOf(0)
  if (unset >= 0) return `Shot ${unset + 1} has no length. Give every shot a length in seconds.`
  if (totalSec >= KLING_3_MIN_CLIP_SEC && totalSec <= KLING_3_MAX_CLIP_SEC) return undefined
  const seconds = Number(totalSec.toFixed(2))
  return `The shots add up to ${seconds} ${seconds === 1 ? "second" : "seconds"}. A Kling 3.0 video is ${KLING_3_MIN_CLIP_SEC} to ${KLING_3_MAX_CLIP_SEC} seconds long in total, so change the shots' lengths.`
}

/**
 * The clip a Kling 3.0 run renders:
 * - multi-shot on, with shots: the shots' lengths added up, always with sound.
 *   The run's own length is not read;
 * - multi-shot on, with no shots: the run's own length, always with sound;
 * - multi-shot off: the run's own length, with sound unless it is turned off.
 *   Shots it still carries change nothing.
 *
 * A shot without a length, shots that add up to less than 3 or more than 15
 * seconds, and shots that are not a list carry a `problem`: every run refuses
 * them before it holds anything.
 */
export function kling3Clip(settings: Kling3ClipSettings): Kling3Clip {
  const multiShot = Boolean(settings.multiShot)
  const sound = multiShot || Boolean(settings.sound ?? true)
  const own = { durationSec: ownLengthSec(settings.duration), sound, fromShots: false }
  const shots = multiShot ? settings.shots ?? [] : []
  if (!Array.isArray(shots)) return { ...own, problem: SHOTS_NOT_A_LIST }
  if (shots.length === 0) return own
  const lengths = shots.map(shotLengthSec)
  const durationSec = lengths.reduce((sum, sec) => sum + sec, 0)
  const problem = shotsProblem(lengths, durationSec)
  return { durationSec, sound, fromShots: true, ...(problem ? { problem } : {}) }
}

/**
 * A video run's settings, saying the clip it renders: for a Kling 3.0 run with
 * multi-shot on, `duration` is its shots' total and `sound` is on
 * ({@link kling3Clip}); its other settings are kept. Every other run (another
 * model with multi-shot left in its settings included) gets the same object
 * back.
 */
export function kling3SettingsAsRun<T extends Kling3ClipSettings>(provider: unknown, settings: T): T {
  if (provider !== KLING_3_PROVIDER || !settings.multiShot) return settings
  const clip = kling3Clip(settings)
  return { ...settings, sound: clip.sound, ...(clip.fromShots ? { duration: clip.durationSec } : {}) }
}
