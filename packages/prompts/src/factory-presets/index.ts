import { T2I_TO_I2I_VARIANT } from "@nodaro/shared/models"
import { ownEntry } from "../own-entry.js"
import type { FactoryPreset } from "./types.js"
import { stylizedSubjectFor, editsFor } from "./shared-image.js"
import { GENERATE_IMAGE_PRESETS } from "./generate-image.js"
import { GENERATE_VIDEO_PRESETS } from "./generate-video.js"
import { GENERATE_MUSIC_PRESETS, SUNO_GENERATE_PRESETS } from "./music.js"
import { TEXT_TO_SPEECH_PRESETS, VOICE_DESIGN_PRESETS, VOICE_CHANGER_PRESETS } from "./voice.js"
import { TEXT_TO_AUDIO_PRESETS } from "./sfx.js"
import { LLM_CHAT_PRESETS, GENERATE_SCRIPT_PRESETS, IMAGE_TO_TEXT_PRESETS } from "./text.js"
import { VIDEO_TO_VIDEO_PRESETS, ADD_CAPTIONS_PRESETS, COMBINE_VIDEOS_PRESETS } from "./video-edit.js"
import { SWITCHX_PRESETS } from "./switchx.js"
import { MOTION_GRAPHICS_PRESETS } from "./motion-graphics.js"
import { LOTTIE_OVERLAY_PRESETS } from "./lottie-overlay.js"

export type { FactoryPreset, FactoryPresetGroup, PresetReference, PresetSheet, PresetSheetPanel } from "./types.js"
export { groupFactoryPresets } from "./types.js"
export type { PresetShelf } from "./shelves.js"
export { PRESET_SHELF_ORDER, presetShelf, presetShelfRank } from "./shelves.js"
export { MAX_PRESET_REFERENCES, presetMinReferences } from "./references.js"
export {
  FACTORY_PRESET_PREVIEW_FILES,
  FACTORY_PRESET_PREVIEW_LARGE_FILES,
  FACTORY_PRESET_PREVIEW_SIZES,
  PRESET_PREVIEW_LARGE_WIDTH,
  PRESET_PREVIEW_PATH,
  PRESET_PREVIEW_WIDTH,
  factoryPresetPreviewSize,
  factoryPresetPreviewSrcSet,
  factoryPresetPreviewUrl,
} from "./previews.js"
export type { PresetPreviewLargeFile } from "./previews.js"

/**
 * A shared preset as Modify Image takes it. Modify Image always works from a source photo, so its
 * provider list names a model's image-to-image id where the model has a separate one
 * (`seedream-5-pro` → `seedream-5-pro-i2i`). The shared catalogs may carry the text-to-image id
 * Generate Image takes — its route switches to that same image-to-image model once a photo is
 * connected. Providers with no separate image-to-image id are left as they are.
 */
function forModifyImage(p: FactoryPreset): FactoryPreset {
  const provider = p.data.provider
  const imageToImage = typeof provider === "string" ? T2I_TO_I2I_VARIANT[provider] : undefined
  return imageToImage ? { ...p, data: { ...p.data, provider: imageToImage } } : p
}

/** System/factory presets shipped with the app. Assembled here in the original
 *  single-file key order; each value lives in its per-domain module. */
export const FACTORY_PRESETS: Readonly<Record<string, readonly FactoryPreset[]>> = {
  "generate-image": GENERATE_IMAGE_PRESETS,

  // modify-image shares the Stylized Subject + Edits catalogs with generate-image
  // (single source of truth in STYLIZED_SUBJECT / IMAGE_EDITS). modify-image is
  // slated for deprecation in favor of generate-image — when removed, drop this key.
  "modify-image": [...stylizedSubjectFor("modify-image"), ...editsFor("modify-image")].map(forModifyImage),
  "generate-video": GENERATE_VIDEO_PRESETS,
  "text-to-speech": TEXT_TO_SPEECH_PRESETS,
  "text-to-audio": TEXT_TO_AUDIO_PRESETS,
  "generate-music": GENERATE_MUSIC_PRESETS,
  "suno-generate": SUNO_GENERATE_PRESETS,
  "llm-chat": LLM_CHAT_PRESETS,
  "generate-script": GENERATE_SCRIPT_PRESETS,
  "image-to-text": IMAGE_TO_TEXT_PRESETS,
  "voice-design": VOICE_DESIGN_PRESETS,
  "video-to-video": VIDEO_TO_VIDEO_PRESETS,
  "switchx": SWITCHX_PRESETS,
  "voice-changer": VOICE_CHANGER_PRESETS,
  "add-captions": ADD_CAPTIONS_PRESETS,
  "combine-videos": COMBINE_VIDEOS_PRESETS,
  "motion-graphics": MOTION_GRAPHICS_PRESETS,
  "lottie-overlay": LOTTIE_OVERLAY_PRESETS,
}

/** The catalog for `nodeType`, or an empty one — also for a name that is an
 *  Object.prototype member (`constructor`), which is no catalog of ours. */
export function getFactoryPresets(nodeType: string): readonly FactoryPreset[] {
  return ownEntry(FACTORY_PRESETS, nodeType) ?? []
}
