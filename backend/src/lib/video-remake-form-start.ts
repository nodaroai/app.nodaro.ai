import { NODARO_MOTION_ENGINES } from "@nodaro/shared/models"
import { z } from "zod"
import { videoRemakeDefaultStylesOf } from "./video-remake-defaults.js"

/** Only the initial selection in the browser. A direct run never reads this setting. */
export const VIDEO_REMAKE_FORM_START_KEY = "video_remake_form_start"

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
