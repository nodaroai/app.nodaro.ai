import { NODARO_MOTION_ENGINE_NAMES, NODARO_MOTION_ENGINES, type NodaroMotionEngine } from "@nodaro/shared/models"
import { waveModesEnabled } from "./video-remake-wave.js"
import { z } from "zod"
import { parseByEngine, type EngineEntryRefusals } from "./nodaro-motion-engine-keys.js"
import type { VideoRemakeResolutions } from "./video-remake-delivered-resolution.js"
import type { VideoRemakeQualityOffered } from "./video-remake-quality.js"
import { VIDEO_REMAKE_DELIVERED_SIZES, VIDEO_REMAKE_QUALITIES } from "./video-remake-values.js"

export const VIDEO_REMAKE_DEFAULTS_KEY = "video_remake_defaults"

/**
 * Whether each engine runs Flex (`style: "motion"`) at all: the engine's own fact, never a stored setting's. One that
 * runs Precise only (Nodaro Wave) is answered and defaulted `"precise"` whatever is stored for it. Typed over every
 * engine, so a new one does not compile until it states its own.
 */
export const ENGINE_RUNS_FLEX: { readonly [engine in NodaroMotionEngine]: boolean } = {
  "nodaro-prism": true,
  "nodaro-pulse": true,
  get "nodaro-wave"() { return waveModesEnabled() },
}

/**
 * A refusal per engine read from `ENGINE_RUNS_FLEX`: `why(name)` on an engine that runs no Flex, null on one that
 * does. The Flex settings' and the forced style's refusals are built with it, so the fact lives in one place.
 */
export function refusedWhereNoFlex(why: (engineName: string) => string): EngineEntryRefusals {
  const refusal = (engine: NodaroMotionEngine) => ENGINE_RUNS_FLEX[engine] ? null : why(NODARO_MOTION_ENGINE_NAMES[engine])
  return {
    get "nodaro-prism"() { return refusal("nodaro-prism") },
    get "nodaro-pulse"() { return refusal("nodaro-pulse") },
    get "nodaro-wave"() { return refusal("nodaro-wave") },
  }
}

const STYLES = ["precise", "motion"] as const

/** One engine's entry; `styles` the styles it runs. */
const entrySchemaOf = (styles: readonly ["precise", ...("precise" | "motion")[]]) =>
  z.strictObject({
    style: z.enum(styles).optional(),
    quality: z.enum(VIDEO_REMAKE_QUALITIES).optional(),
    resolution: z.enum(VIDEO_REMAKE_DELIVERED_SIZES).optional(),
  })

/** What a stored entry is read as, for any engine (a style an engine does not run is read, then answered as its fact). */
const entrySchema = entrySchemaOf(STYLES)

type VideoRemakeDefaultsEntry = z.infer<typeof entrySchema>

export type VideoRemakeDefaults = Partial<Record<NodaroMotionEngine, VideoRemakeDefaultsEntry>>

/** Each engine's style when nothing is saved for it: typed over every engine, so a new one does not compile until it states its own. */
const BASE_STYLE: { readonly [engine in NodaroMotionEngine]: NonNullable<VideoRemakeDefaultsEntry["style"]> } = {
  "nodaro-prism": "motion",
  "nodaro-pulse": "precise",
  "nodaro-wave": "precise",
}

/** The styles an engine's default may take: Precise and Flex, or Precise alone on an engine that runs no Flex. */
export function videoRemakeDefaultStylesOf(engine: NodaroMotionEngine): readonly ["precise", ...("precise" | "motion")[]] {
  return ENGINE_RUNS_FLEX[engine] ? STYLES : ["precise"]
}

/** What the admin saves: an entry for any engine (each optional), with only a style the engine runs; nothing else. */
export const videoRemakeDefaultsSchema = z.strictObject(
  Object.fromEntries(
    NODARO_MOTION_ENGINES.map((engine) => [engine, entrySchema.refine(
      (entry) => entry.style !== "motion" || ENGINE_RUNS_FLEX[engine],
      { path: ["style"], message: "This engine supports Precise only." },
    ).optional()]),
  ) as {
    [engine in NodaroMotionEngine]: z.ZodOptional<typeof entrySchema>
  },
) as unknown as z.ZodType<VideoRemakeDefaults>

export function parseVideoRemakeDefaults(value: unknown): VideoRemakeDefaults | null {
  return parseByEngine(value, VIDEO_REMAKE_DEFAULTS_KEY, entrySchema, (message) => console.warn(message))
}

/**
 * Every engine's defaults, in `NODARO_MOTION_ENGINES`' order: its base style, the saved choices over it, and
 * `"precise"` on an engine that runs Precise only whatever is saved. A missing size or quality keeps the engine's
 * usual behavior. New objects.
 */
export function videoRemakeDefaultsOf(stored: VideoRemakeDefaults | null | undefined): Record<NodaroMotionEngine, VideoRemakeDefaultsEntry> {
  return Object.fromEntries(
    NODARO_MOTION_ENGINES.map((engine) => {
      const entry: VideoRemakeDefaultsEntry = { style: BASE_STYLE[engine], ...stored?.[engine] }
      return [engine, ENGINE_RUNS_FLEX[engine] ? entry : { ...entry, style: "precise" }]
    }),
  ) as Record<NodaroMotionEngine, VideoRemakeDefaultsEntry>
}

/**
 * The Run defaults as a save stores them, a set holds them and an export writes them: each engine's entry as
 * `videoRemakeDefaultsOf` reads it, left out where it is only the engine's base (its base style and nothing else).
 * So a row or a set names an engine only once an admin set something for it, and a save that left a newer engine
 * alone never writes its key (the platform before it checks a set strictly and refuses a key it does not know).
 * Every reader fills the base back (`videoRemakeDefaultsOf`), so no answer changes. A new object.
 */
export function storedVideoRemakeDefaults(defaults: VideoRemakeDefaults | null | undefined): VideoRemakeDefaults {
  const all = videoRemakeDefaultsOf(defaults)
  const out: VideoRemakeDefaults = {}
  for (const engine of NODARO_MOTION_ENGINES) {
    const set = Object.entries(all[engine]).filter(([key, value]) => value !== undefined && !(key === "style" && value === BASE_STYLE[engine]))
    if (set.length > 0) out[engine] = all[engine]
  }
  return out
}

/**
 * Only advertise defaults the loaded engine can actually offer: the engines
 * given (every engine unless told; the style-choice answer gives the ones
 * offered here), each without a size or quality not offered. New objects.
 */
export function offeredVideoRemakeDefaults(
  stored: VideoRemakeDefaults | null | undefined,
  resolutions: VideoRemakeResolutions,
  quality: VideoRemakeQualityOffered,
  engines: readonly NodaroMotionEngine[] = NODARO_MOTION_ENGINES,
): VideoRemakeDefaults {
  const all = videoRemakeDefaultsOf(stored)
  const out: VideoRemakeDefaults = {}
  for (const engine of engines) {
    const entry = { ...all[engine] }
    if (entry.resolution && !resolutions[engine]?.includes(entry.resolution)) delete entry.resolution
    if (!quality[engine]?.length) delete entry.quality
    out[engine] = entry
  }
  return out
}
