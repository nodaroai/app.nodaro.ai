import { NODARO_MOTION_ENGINES, type NodaroMotionEngine } from "@nodaro/shared/models"
import { z } from "zod"
import { byEngineSchema, parseByEngine } from "./nodaro-motion-engine-keys.js"
import type { VideoRemakeResolutions } from "./video-remake-delivered-resolution.js"
import type { VideoRemakeQualityOffered } from "./video-remake-quality.js"
import { VIDEO_REMAKE_DELIVERED_SIZES, VIDEO_REMAKE_QUALITIES } from "./video-remake-values.js"

export const VIDEO_REMAKE_DEFAULTS_KEY = "video_remake_defaults"

const entrySchema = z.strictObject({
  style: z.enum(["precise", "motion"]).optional(),
  quality: z.enum(VIDEO_REMAKE_QUALITIES).optional(),
  resolution: z.enum(VIDEO_REMAKE_DELIVERED_SIZES).optional(),
})

export type VideoRemakeDefaults = Partial<Record<NodaroMotionEngine, z.infer<typeof entrySchema>>>

export const videoRemakeDefaultsSchema = byEngineSchema(entrySchema)

export function parseVideoRemakeDefaults(value: unknown): VideoRemakeDefaults | null {
  return parseByEngine(value, VIDEO_REMAKE_DEFAULTS_KEY, entrySchema, (message) => console.warn(message))
}

/** A missing size or quality keeps the engine's usual behavior. */
export function videoRemakeDefaultsOf(stored: VideoRemakeDefaults | null | undefined): VideoRemakeDefaults {
  return {
    "nodaro-prism": { style: "motion", ...stored?.["nodaro-prism"] },
    "nodaro-pulse": { style: "precise", ...stored?.["nodaro-pulse"] },
  }
}

/** Only advertise defaults the loaded engine can actually offer. */
export function offeredVideoRemakeDefaults(
  stored: VideoRemakeDefaults | null | undefined,
  resolutions: VideoRemakeResolutions,
  quality: VideoRemakeQualityOffered,
): VideoRemakeDefaults {
  const defaults = videoRemakeDefaultsOf(stored)
  for (const engine of NODARO_MOTION_ENGINES) {
    const entry = defaults[engine]!
    if (entry.resolution && !resolutions[engine]?.includes(entry.resolution)) delete entry.resolution
    if (!quality[engine]?.length) delete entry.quality
  }
  return defaults
}
