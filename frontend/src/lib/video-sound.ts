/**
 * The sound of a video node, read as its run reads it. A node can hold a sound
 * under three names: `generateAudio`, `sound`, and `kling3Sound` (the older name
 * of `sound`). Which one a model's run reads first is the shared rule's
 * (`videoAudioIntent`), and a name another model's switch left on the node may
 * come before the one this model's switch writes.
 */
import { getVideoAudioCapability, isVeoProvider, videoAudioIntent, type VideoAudioRequest } from "@nodaro/shared/models"

/** The sound names a node can hold. */
export interface VideoSoundSettings extends VideoAudioRequest {
  readonly kling3Sound?: boolean
}

/**
 * Whether a clip of this model is made with or without sound by these names, with it unless it is turned off: the
 * model has a switch, or, on VEO, its run takes the sound off. Kling 2.6 and 3.0 read `sound` alone.
 */
export function hasVideoSoundSwitch(provider: string | undefined): boolean {
  const { field } = getVideoAudioCapability(provider)
  return isVeoProvider(provider) || (field !== undefined && field !== "sound")
}

/** The sound a node asks of `provider`; undefined where it asks for none, and the model's own default runs. */
export function videoSoundAsked(provider: string | undefined, data: object): boolean | undefined {
  const { sound, kling3Sound, generateAudio } = data as VideoSoundSettings
  return videoAudioIntent(provider, { sound: sound ?? kling3Sound, generateAudio })
}

/** Whether a node's run has sound, on a model that has it unless it is turned off. */
export function videoSoundOn(provider: string | undefined, data: object): boolean {
  return videoSoundAsked(provider, data) ?? true
}

/** The node types whose run reads `generateAudio` alone, with sound unless it is turned off. */
const READ_GENERATE_AUDIO_ALONE: ReadonlySet<string> = new Set(["generate-video-pro", "edit-video-pro", "video-retake"])

/**
 * What a Generate Audio switch of a node shows: the sound its run makes. On a model whose sound this switch does not
 * set, the value stored for it (`stored`).
 */
export function videoSoundShown(nodeType: string | undefined, data: Readonly<Record<string, unknown>>, stored: unknown = data.generateAudio): unknown {
  if (nodeType && READ_GENERATE_AUDIO_ALONE.has(nodeType)) return stored ?? true
  const provider = typeof data.provider === "string" && data.provider ? data.provider : "seedance-2-fast"
  return hasVideoSoundSwitch(provider) ? videoSoundOn(provider, data) : stored
}

/** A sound choice on such a model, under one name: the others are emptied, so none is read in its place. */
export function videoSoundPatch(on: boolean | undefined) {
  return { generateAudio: on, sound: undefined, kling3Sound: undefined }
}

/** Settings to lay over a node that runs `provider`, the sound they say written as a choice of it; settings that say none are left as they are. */
export function withVideoSoundChoice(provider: string | undefined, settings: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const asked = hasVideoSoundSwitch(provider) ? videoSoundAsked(provider, settings) : undefined
  return asked === undefined ? settings : { ...settings, ...videoSoundPatch(asked) }
}
