import { normalizeVideoRequestParams } from "@nodaro/shared/model-catalog"
import { KLING_3_PROVIDER, kling3Clip, kling3RenderMode, videoAudioPricedOn, type Kling3Clip, type Kling3Mode } from "@nodaro/shared/models"

/**
 * What the Kling 2.6 and Kling 3.0 controls read and write, in the settings
 * panel and in the director window. A run takes a node's size from `mode`, else
 * the older `kling3Mode`, and only with neither from `resolution`; its sound
 * from `sound`, else the older `kling3Sound`. The controls read them in that
 * order and write the name read first, so they show what the node runs and a
 * choice always takes effect. The older name is emptied: a node says each once.
 */
interface KlingNodeSettings {
  readonly mode?: unknown
  readonly kling3Mode?: unknown
  readonly resolution?: string
  readonly sound?: boolean
  readonly kling3Sound?: boolean
  readonly duration?: unknown
  readonly multiShot?: unknown
  readonly shots?: unknown
}

/** The nodes these controls set up. Not Motion Transfer: its Kling 3.0 run reads a `resolution` and none of the names below. */
export const KLING_VIDEO_NODE_TYPES: ReadonlySet<string> = new Set(["image-to-video", "text-to-video", "generate-video"])

/** What a Kling 3.0 node's run renders: its size, and its clip (length, sound, and why its shots cannot make one). */
export function kling3NodeRun(data: object): { readonly mode: Kling3Mode; readonly clip: Kling3Clip } {
  const settings = data as KlingNodeSettings
  const { resolution } = normalizeVideoRequestParams(KLING_3_PROVIDER, { resolution: settings.resolution })
  return {
    mode: kling3RenderMode(settings.mode ?? settings.kling3Mode, resolution),
    clip: kling3Clip({ ...settings, sound: settings.sound ?? settings.kling3Sound }),
  }
}

/** Each Kling 3.0 size, written as a resolution. */
export const KLING_3_SIZE_LABEL: Readonly<Record<Kling3Mode, string>> = { std: "720P", pro: "1080P", "4K": "4K" }

/** A size choice on a Kling 3.0 node. `resolution` follows it, but for 4K, which the model has as a mode only. */
export function kling3SizePatch(mode: Kling3Mode) {
  return { mode, kling3Mode: undefined, ...(mode === "4K" ? {} : { resolution: KLING_3_SIZE_LABEL[mode] }) }
}

/** Whether a Kling 2.6 node's run has sound: only when it is turned on. */
export function kling26SoundOn(data: object): boolean {
  const { sound, kling3Sound } = data as KlingNodeSettings
  return videoAudioPricedOn("kling", { sound: sound ?? kling3Sound })
}

/** A sound choice on a Kling 2.6 or a Kling 3.0 node. */
export function klingSoundPatch(on: boolean) {
  return { sound: on, kling3Sound: undefined }
}

/**
 * A preset's settings, with its size and sound in the names a run reads first,
 * so they win over the ones the node has: a preset saved with the older names,
 * or with a Kling 3.0 size that is only a `resolution`. A node's settings are
 * read the same way to compare the two. Settings with no size and no sound,
 * and another node's settings, are left as they are.
 */
export function withKlingRunNames(saved: Readonly<Record<string, unknown>>, nodeType: string | undefined): Readonly<Record<string, unknown>> {
  if (nodeType === undefined || !KLING_VIDEO_NODE_TYPES.has(nodeType)) return saved
  const { kling3Mode, kling3Sound, ...settings } = saved
  const sized = settings.provider === KLING_3_PROVIDER && settings.resolution != null
  const mode = settings.mode ?? kling3Mode ?? (sized ? kling3NodeRun(settings).mode : undefined)
  const sound = settings.sound ?? kling3Sound
  return { ...settings, ...(mode == null ? {} : { mode }), ...(sound == null ? {} : { sound }) }
}
