/**
 * The plan of an Edit with AI run an agent asks for: the abilities it names
 * (the panel's cards, by id) and the few settings each takes. A plan, never
 * free words: the panel runs it as given, without the paid reading of a
 * request, so its quote says exactly what the run will do and costs nothing.
 *
 * Every setting is taken only with its step (`look` only with `color`, and so
 * on), and its bounds are the panel's own. The editor's own lists (steps,
 * looks, layouts, title looks) and bounds live in the panel's code
 * (`frontend/src/ee/lib/freecut-ai/`), which this server may not import: they
 * are restated here once, and `__tests__/run-plan.test.ts` holds each equal to
 * its owner.
 *
 * The three texts an agent writes are held to the rule of every text an agent
 * sends to be shown (`command-args.ts` `shownText`: printable, visible, no
 * letter drawn as nothing, no web address though a media file name may
 * appear): the music style and what the picture change touches are shown to
 * the person; the picture change's instruction goes to the video model, and
 * through the job route's own content checks, as the person's own words do.
 *
 * The video is named by its media id in the editor (from the timeline the
 * agent read), never by an address: the panel maps it to the file it runs on.
 */
import { createHash } from "node:crypto"
import { z } from "zod"
import { shownText } from "./command-args.js"
import { EDITOR_ID_PATTERN } from "./show.js"

/** Everything Edit with AI can do to a video, in the order the panel's cards show them. */
export const EDIT_STEPS = [
  "pauses",
  "fillers",
  "mistakes",
  "captions",
  "music",
  "broll",
  "titles",
  "picture",
  "color",
  "zoom",
  "phone",
  "layout",
  "cameras",
  "clips",
  "trailer",
  "chapters",
] as const
export type EditStep = (typeof EDIT_STEPS)[number]

/** The colour looks, the speaker layouts ("side" keeps the wide frame; the others are made for a phone) and the looks of texts on screen. */
export const LOOKS = ["warm", "cool", "vivid", "bw"] as const
export const SPEAKER_LAYOUTS = ["stacked", "side", "grid", "pip"] as const
export const TITLE_LOOKS = ["outline", "clean", "sticker"] as const

/** The panel's own bounds for the counts a plan may set. */
export const CLIPS_MIN = 1
export const CLIPS_MAX = 6
export const BROLL_MIN = 1
export const BROLL_MAX = 40
export const TITLES_MIN = 1
export const TITLES_MAX = 20
export const PICTURE_SHOTS_MIN = 1
export const PICTURE_SHOTS_MAX = 6

/** The longest texts an agent's plan may carry. */
export const MUSIC_STYLE_MAX = 200
export const PICTURE_WHAT_MAX = 80
export const PICTURE_INSTRUCTION_MAX = 300

/** Each setting, and the step it is taken with. */
export const SETTING_STEP = {
  musicStyle: "music",
  look: "color",
  picture: "picture",
  pictureShots: "picture",
  clips: "clips",
  layout: "layout",
  brollCount: "broll",
  titleCount: "titles",
  titleLook: "titles",
} as const satisfies Record<string, EditStep>

const count = (min: number, max: number) => z.number().int().min(min).max(max)

export const runPlan = z
  .object({
    steps: z.array(z.enum(EDIT_STEPS)).min(1).max(EDIT_STEPS.length),
    musicStyle: shownText(MUSIC_STYLE_MAX).optional(),
    look: z.enum(LOOKS).optional(),
    picture: z.object({ instruction: shownText(PICTURE_INSTRUCTION_MAX), what: shownText(PICTURE_WHAT_MAX).optional() }).strict().optional(),
    pictureShots: count(PICTURE_SHOTS_MIN, PICTURE_SHOTS_MAX).optional(),
    clips: count(CLIPS_MIN, CLIPS_MAX).optional(),
    layout: z.enum(SPEAKER_LAYOUTS).optional(),
    brollCount: count(BROLL_MIN, BROLL_MAX).optional(),
    titleCount: count(TITLES_MIN, TITLES_MAX).optional(),
    titleLook: z.enum(TITLE_LOOKS).optional(),
  })
  .strict()
  .superRefine((plan, ctx) => {
    if (new Set(plan.steps).size !== plan.steps.length) ctx.addIssue({ code: "custom", path: ["steps"], message: "each step once" })
    for (const [setting, step] of Object.entries(SETTING_STEP)) {
      if (plan[setting as keyof typeof SETTING_STEP] !== undefined && !plan.steps.includes(step)) {
        ctx.addIssue({ code: "custom", path: [setting], message: `${setting} is taken only with the ${step} step` })
      }
    }
    // A picture change with nothing to change is no picture change.
    if (plan.steps.includes("picture") && plan.picture === undefined) {
      ctx.addIssue({ code: "custom", path: ["picture"], message: "the picture step needs picture.instruction: what to change in the picture" })
    }
  })
export type RunPlan = z.infer<typeof runPlan>

/** A video named by its media id in the editor (from the timeline), never by an address. */
export const runVideo = z.string().regex(EDITOR_ID_PATTERN, "the video's media id in the editor (from editor_get_timeline)")

/** The plan as the run takes it: its steps in the cards' order, its settings as given. */
export function normalizedPlan(plan: RunPlan): RunPlan {
  const steps = EDIT_STEPS.filter((step) => plan.steps.includes(step))
  const settings = Object.fromEntries(Object.entries(plan).filter(([key, value]) => key !== "steps" && value !== undefined))
  return { ...settings, steps } as RunPlan
}

/** JSON with its keys in one order at every depth, so one plan always hashes alike. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`
  }
  return JSON.stringify(value)
}

/**
 * What binds a quote to its plan: the SHA-256 of the plan as the run takes it
 * and the video it was asked for (null: the panel's own). A start must send
 * the same two, or its quote is refused (`quote_mismatch`).
 */
export function planHash(plan: RunPlan, video: string | null): string {
  return createHash("sha256").update(canonical({ plan: normalizedPlan(plan), video })).digest("hex")
}
