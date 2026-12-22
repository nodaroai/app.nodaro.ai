import { NODARO_MOTION_ENGINES, type NodaroMotionEngine } from "@nodaro/shared/models"
import { z } from "zod"
import type { AppSettings } from "./app-settings.js"
import { engineTakesStyleChoice, styleChoices } from "./nodaro-motion-style.js"
import type { PluginSupports } from "./private-plugins/types.js"
import { videoRemakeDefaultStylesOf } from "./video-remake-defaults.js"

/** One independently saved row per caller. A browser-only save from an older admin stays browser-only. */
export const START_KEYS = {
  browser: "video_remake_form_start",
  mcp: "video_remake_mcp_start",
  api: "video_remake_api_start",
} as const
export type VideoRemakeSurface = keyof typeof START_KEYS

const selection = z.strictObject({
  engine: z.enum(NODARO_MOTION_ENGINES),
  style: z.enum(["precise", "motion"]),
})

export type VideoRemakeFormStart = z.infer<typeof selection>
export const BASE_FORM_START: VideoRemakeFormStart = { engine: "nodaro-wave", style: "precise" }

// Read even a setting saved on a deployment with more modes. The public answer
// enforces the capabilities and forced styles of the package serving the form.
export function parseVideoRemakeFormStart(value: unknown): VideoRemakeFormStart | null {
  return selection.safeParse(value).data ?? null
}

export const videoRemakeFormStartSchema = selection.refine(
  ({ engine, style }) => videoRemakeDefaultStylesOf(engine).includes(style),
  { path: ["style"], message: "This engine supports Precise only." },
)

export function configuredStart(settings: AppSettings, surface: VideoRemakeSurface): VideoRemakeFormStart {
  return settings[START_KEYS[surface]] ?? BASE_FORM_START
}

/** A missing selection leaves the existing Prism fallback and its own run defaults in place. */
export function offeredStart(
  saved: VideoRemakeFormStart,
  engines: readonly NodaroMotionEngine[],
  styles: Partial<Record<NodaroMotionEngine, unknown>>,
): VideoRemakeFormStart | undefined {
  if (!engines.includes(saved.engine)) return undefined
  const forced = styles[saved.engine]
  const style = forced === "precise" || !videoRemakeDefaultStylesOf(saved.engine).includes("motion")
    ? "precise" : forced === "flex" ? "motion" : saved.style
  return { engine: saved.engine, style }
}

export function requestStart(
  settings: AppSettings,
  surface: "mcp" | "api",
  engines: readonly NodaroMotionEngine[],
  cs: PluginSupports["castSwap"],
): VideoRemakeFormStart | undefined {
  const styles = styleChoices(engineTakesStyleChoice(cs) ? settings.nodaro_motion_style : null)
  return offeredStart(configuredStart(settings, surface), engines, styles)
}
