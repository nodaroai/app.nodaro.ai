/**
 * Video Remake's Motion setting, per engine — how a DIRECT run with
 * `style: "motion"` prepares its clip and words its prompt. Set by an admin
 * for the whole deployment, never by the person running it. A trend run keeps
 * its own trend's setting; a Precise direct run uses `nodaro_motion_masking`.
 *
 * The `app_settings` row `nodaro_motion_motion`:
 * `{ "nodaro-prism"?: Entry, "nodaro-pulse"?: Entry }`, keyed by Video
 * Remake's PUBLIC engine ids, each entry
 * `{ masking?: FaceMasking (source "faces" | "full-depth"), promptStyle?: "precise" | "flexible" }`.
 *
 * - `masking`: on an engine with the shot list (`castSwap.shotList`, every
 *   Cast Swap engine from 0.425.0) a Flex run is always Full depth with a shot
 *   list — this masking when it is a Full depth that is on (its scene made to
 *   carry a shot list, `shotListFlexMasking`), else, left out or a masking
 *   saved before that rule (Faces hidden, Off), the engine's default: Full
 *   depth with its scene from a description. Such a stored value is still
 *   accepted and kept as it is; the admin page shows it as ignored. On an
 *   engine before the shot list, left out was the engine's Precise masking
 *   (`nodaro_motion_masking`), on one video. Keep people is a trend's alone,
 *   and marks are a trend's stored mask's alone.
 * - `promptStyle` left out: `"flexible"`.
 * - No row, or an engine left out: Full depth with its scene from a
 *   description, the Flexible prompt.
 *
 * A row keyed by the earlier ids (`"motion-pro"`, `"motion-lite"`) reads as
 * the new ones (`parseByEngine`). Who reads it: the Cast Swap engine, through
 * `tk.settings.nodaroMotionMotion()` (advertised as
 * `tk.capabilities.nodaroMotionMotion`), which answers each entry under both
 * its current and its earlier key (`withEarlierEngineKeys`). Written only by
 * `PUT /v1/admin/video-remake/motion` (ee/routes), through
 * `nodaro-motion-motion-store.ts`. This module is pure (no database).
 */
import { z } from "zod"
import { CAST_SWAP_PROMPT_STYLES, type CastSwapPromptStyle } from "@nodaro/render-rules"
import type { CastSwapStyle } from "@nodaro/shared/models"
import { refusedWhereNoFlex } from "./video-remake-defaults.js"
import {
  depthColormapSent,
  faceMaskingMotionSchema,
  faceMaskingOn,
  fillNoneOn,
  faceMaskingSourceOf,
  faceMeshOn,
  fullDepthSceneOf,
  type FaceMasking,
  type FaceMaskingDepthColormap,
  type FaceMaskingScene,
} from "./cast-swap-face-masking.js"
import { byEngineSchema, parseByEngine, withEarlierEngineKeys, type ByEngine, type ByEngineForPlugin, type EngineEntryRefusals } from "./nodaro-motion-engine-keys.js"

export const NODARO_MOTION_MOTION_KEY = "nodaro_motion_motion"

/** A Motion run's masking: a face mask, or full depth (never keep people). */
export type NodaroMotionMotionMasking = FaceMasking & { source?: "faces" | "full-depth" }

/** One engine's Motion setting (each key left out takes its default, above). */
export interface NodaroMotionMotionEntry {
  masking?: NodaroMotionMotionMasking
  promptStyle?: CastSwapPromptStyle
}

/** The saved setting: one entry per engine an admin saved. */
export type NodaroMotionMotion = ByEngine<NodaroMotionMotionEntry>

/** What `tk.settings.nodaroMotionMotion()` answers: each entry under its current and its earlier key. */
export type NodaroMotionMotionForPlugin = ByEngineForPlugin<NodaroMotionMotionEntry>

/** A Motion run's prompt style when the setting names none. */
export const NODARO_MOTION_MOTION_DEFAULT_PROMPT_STYLE: CastSwapPromptStyle = "flexible"

/** One engine's entry: strict; its masking as `faceMaskingMotionSchema` takes it. */
export const nodaroMotionMotionEntrySchema = z.strictObject({
  masking: faceMaskingMotionSchema.optional(),
  promptStyle: z.enum(CAST_SWAP_PROMPT_STYLES).optional(),
}) as unknown as z.ZodType<NodaroMotionMotionEntry>

/** What an admin saves: strict (an unknown engine or key is refused). */
export const nodaroMotionMotionSchema: z.ZodType<NodaroMotionMotion> = byEngineSchema(nodaroMotionMotionEntrySchema)

/**
 * Per engine, why it takes no Flex setting (400 `flex_engine`: this Motion
 * setting, and the engine's Flex prompt parts), or null where it runs Flex
 * (`ENGINE_RUNS_FLEX`, the one fact). Nodaro Wave runs Precise only in this stage.
 */
export const FLEX_REFUSED_FOR: EngineEntryRefusals = refusedWhereNoFlex((name) => `${name} runs Precise only for now, so it takes no Flex settings.`)

/** Whether an engine's Motion entry sets anything (an empty one is the defaults). */
export function motionEntrySetsAnything(entry: NodaroMotionMotionEntry): boolean {
  return entry.masking !== undefined || entry.promptStyle !== undefined
}

/** The setting with each entry also under its earlier key (a fresh copy): what the toolkit answers. */
export function withEarlierMotionKeys(motion: NodaroMotionMotion): NodaroMotionMotionForPlugin {
  return withEarlierEngineKeys(motion)
}

/**
 * The tolerant read of the stored row (`parseByEngine`): an earlier key read
 * as the current one, each engine's entry validated on its own, an invalid
 * one dropped with a warning (that engine then takes the defaults). Not an
 * object reads as never saved (null).
 */
export function parseNodaroMotionMotion(
  value: unknown,
  warn: (msg: string) => void = (msg) => console.warn(msg),
): NodaroMotionMotion | null {
  return parseByEngine(value, NODARO_MOTION_MOTION_KEY, nodaroMotionMotionEntrySchema, warn)
}

/** How a direct run of a style words its prompt and prepares its clip, as the engine's prompt parts route is asked. */
export interface DirectRunPromptShape {
  promptStyle: CastSwapPromptStyle
  source: "faces" | "full-depth"
  /** Full depth only, resolved. */
  scene?: FaceMaskingScene
}

/**
 * The masking a direct Flex run uses on an engine with the shot list
 * (`castSwap.shotList`: Flex = Full depth + shot list), as the engine resolves
 * it: the Motion setting's Full depth with its shot list always made (a scene
 * of "original" becomes "description-and-original", "none" "description"),
 * else — none set, Faces hidden, or Off — Full depth with its scene from a
 * description (the engine's default).
 */
export function shotListFlexMasking(masking: FaceMasking | undefined): FaceMasking {
  if (!masking || !faceMaskingOn(masking) || faceMaskingSourceOf(masking) !== "full-depth") return { mode: "always", source: "full-depth", scene: "description" }
  const scene = fullDepthSceneOf(masking)
  if (scene === "original") return { ...masking, scene: "description-and-original" }
  if (scene === "none") return { ...masking, scene: "description" }
  return masking
}

/**
 * A direct run's prompt shape: Precise — the Precise prompt on a face mask;
 * Motion — the engine's Motion setting (`entry`; left out = the Precise
 * masking with the Flexible prompt). On an engine with the shot list
 * (`opts.shotList`), Motion is always Full depth with a shot list
 * (`shotListFlexMasking`).
 */
export function directRunPromptShape(
  style: CastSwapStyle,
  entry: NodaroMotionMotionEntry | undefined,
  opts: { readonly shotList?: boolean } = {},
): DirectRunPromptShape {
  if (style === "precise") return { promptStyle: "precise", source: "faces" }
  const masking = opts.shotList ? shotListFlexMasking(entry?.masking) : entry?.masking
  const source = masking && faceMaskingSourceOf(masking) === "full-depth" ? "full-depth" : "faces"
  const scene = masking ? fullDepthSceneOf(masking) : null
  return {
    promptStyle: entry?.promptStyle ?? NODARO_MOTION_MOTION_DEFAULT_PROMPT_STYLE,
    source,
    ...(scene ? { scene } : {}),
  }
}

/**
 * Whether a direct run of this engine and style draws the face mesh: Precise
 * — the engine's masking setting (`preciseMasking`, `nodaro_motion_masking`);
 * Motion — the Motion setting's own masking (`entry.masking`), else (none
 * there) the same Precise masking it falls back to; on an engine with the
 * shot list (`opts.shotList`), Motion's Full depth (`shotListFlexMasking`).
 * On and `faceMesh: true`.
 */
export function directRunDrawsFaceMesh(
  style: CastSwapStyle,
  entry: NodaroMotionMotionEntry | undefined,
  preciseMasking: FaceMasking | undefined,
  opts: { readonly shotList?: boolean } = {},
): boolean {
  const masking = directRunMasking(style, entry, preciseMasking, opts)
  return !!masking && faceMaskingOn(masking) && faceMeshOn(masking)
}

/**
 * The masking a direct run of this engine and style is drawn with: Precise —
 * the engine's masking setting (`preciseMasking`); Motion — the Motion
 * setting's own masking, else the Precise one; on an engine with the shot
 * list, Motion's Full depth (`shotListFlexMasking`).
 */
function directRunMasking(
  style: CastSwapStyle,
  entry: NodaroMotionMotionEntry | undefined,
  preciseMasking: FaceMasking | undefined,
  opts: { readonly shotList?: boolean },
): FaceMasking | undefined {
  return style === "motion" && opts.shotList ? shotListFlexMasking(entry?.masking) : style === "motion" && entry?.masking ? entry.masking : preciseMasking
}

/**
 * What a direct run's prompt-parts request says of its depth look
 * (`PromptPartsRequest.depthColormap`): the colormap its masking draws its
 * depth with when it is not the source's default (`depthColormapSent`, the
 * masking on), with `maskFill: "depth"` on a Faces hidden depth fill; and
 * `maskFill: "none"` on a setting whose fill is none (`fillNoneOn`: no depth
 * is drawn there, the engine words the fill-none mesh line); nothing
 * otherwise (the request as before).
 */
export function directRunDepthLook(
  style: CastSwapStyle,
  entry: NodaroMotionMotionEntry | undefined,
  preciseMasking: FaceMasking | undefined,
  opts: { readonly shotList?: boolean } = {},
): { depthColormap?: FaceMaskingDepthColormap; maskFill?: "depth" | "none" } {
  const masking = directRunMasking(style, entry, preciseMasking, opts)
  if (fillNoneOn(masking)) return { maskFill: "none" }
  const depthColormap = masking && faceMaskingOn(masking) ? depthColormapSent(masking) : undefined
  if (!depthColormap) return {}
  return { depthColormap, ...(faceMaskingSourceOf(masking!) === "faces" ? { maskFill: "depth" as const } : {}) }
}
