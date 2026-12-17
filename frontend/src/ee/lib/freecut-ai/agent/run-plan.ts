/**
 * The plan an agent names for an Edit with AI run (`run_quote` / `run_start`),
 * read again here, whatever the server already checked: its steps are the
 * panel's own abilities, each setting comes only with its step and within the
 * panel's bounds, and its texts follow the rule of every text an agent sends to
 * be shown (`crew/shown-text.ts`). A plan, never words: the run takes it as
 * given, without reading a request (`runAiEdit` `plan`).
 *
 * What the person sees as the run's request is the cards' own words for its
 * steps, in their language: the request their own clicks on those cards would
 * have written.
 */
import { ABILITY_PHRASE, LAYOUT_WIDE_PHRASE } from "../abilities"
import { BROLL_MAX_SHOTS, BROLL_MIN_SHOTS } from "../run/broll"
import { PICTURE_MAX_SHOTS } from "../run/picture"
import { TITLE_MAX, TITLE_MIN } from "../run/titles"
import { DEFAULT_PARAMS } from "../request-reading"
import { TITLE_LOOKS, type TitleLook } from "../title-style"
import { EDIT_STEPS, LOOKS, SPEAKER_LAYOUT_KINDS, type EditPlan, type EditStep, type Look, type SpeakerLayoutKind } from "../edit-plan"
import { shownText } from "../crew/shown-text"
import type { MessageKey } from "@/lib/i18n"
import { MUSIC_STYLE_MAX, PICTURE_INSTRUCTION_MAX, PICTURE_WHAT_MAX } from "./run-plan-caps"

/** The longest texts an agent's plan carries (the server's bounds). */
export { MUSIC_STYLE_MAX, PICTURE_INSTRUCTION_MAX, PICTURE_WHAT_MAX }
const CLIPS_MAX = 6

export interface AgentRunPlan {
  readonly steps: readonly EditStep[]
  readonly musicStyle?: string
  readonly look?: Look
  readonly picture?: { readonly instruction: string; readonly what?: string }
  readonly pictureShots?: number
  readonly clips?: number
  readonly layout?: SpeakerLayoutKind
  readonly brollCount?: number
  readonly titleCount?: number
  readonly titleLook?: TitleLook
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const count = (value: unknown, min: number, max: number): number | undefined | null =>
  value === undefined ? undefined : Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : null
const oneOf = <T extends string>(value: unknown, list: readonly T[]): T | undefined | null =>
  value === undefined ? undefined : typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null

/** Each setting, and the step it is taken with. */
const SETTING_STEP: Readonly<Record<string, EditStep>> = {
  musicStyle: "music",
  look: "color",
  picture: "picture",
  pictureShots: "picture",
  clips: "clips",
  layout: "layout",
  brollCount: "broll",
  titleCount: "titles",
  titleLook: "titles",
}

/** An agent's plan as the panel takes it, its steps in the cards' order; null when it is not one. */
export function readRunPlan(value: unknown): AgentRunPlan | null {
  if (!isRecord(value) || !Array.isArray(value.steps) || value.steps.length === 0) return null
  const named = value.steps
  if (!named.every((step) => typeof step === "string" && (EDIT_STEPS as readonly string[]).includes(step)) || new Set(named).size !== named.length) return null
  const steps = EDIT_STEPS.filter((step) => named.includes(step))
  if (Object.keys(value).some((key) => key !== "steps" && (!(key in SETTING_STEP) || (value[key] !== undefined && !steps.includes(SETTING_STEP[key]!))))) return null
  const musicStyle = value.musicStyle === undefined ? undefined : shownText(value.musicStyle, MUSIC_STYLE_MAX)
  const picture = value.picture === undefined ? undefined : isRecord(value.picture) ? value.picture : null
  const instruction = picture ? shownText(picture.instruction, PICTURE_INSTRUCTION_MAX) : null
  const what = picture && picture.what !== undefined ? shownText(picture.what, PICTURE_WHAT_MAX) : undefined
  const look = oneOf(value.look, LOOKS)
  const layout = oneOf(value.layout, SPEAKER_LAYOUT_KINDS)
  const titleLook = oneOf(value.titleLook, TITLE_LOOKS)
  const pictureShots = count(value.pictureShots, 1, PICTURE_MAX_SHOTS)
  const clips = count(value.clips, 1, CLIPS_MAX)
  const brollCount = count(value.brollCount, BROLL_MIN_SHOTS, BROLL_MAX_SHOTS)
  const titleCount = count(value.titleCount, TITLE_MIN, TITLE_MAX)
  if ([musicStyle, look, layout, titleLook, pictureShots, clips, brollCount, titleCount, what].includes(null)) return null
  // A picture change with nothing to change is no picture change.
  if ((picture !== undefined && !instruction) || (steps.includes("picture") && !instruction)) return null
  return {
    steps,
    ...(musicStyle ? { musicStyle } : {}),
    ...(look ? { look } : {}),
    ...(instruction ? { picture: { instruction, ...(what ? { what } : {}) } } : {}),
    ...(pictureShots ? { pictureShots } : {}),
    ...(clips ? { clips } : {}),
    ...(layout ? { layout } : {}),
    ...(brollCount ? { brollCount } : {}),
    ...(titleCount ? { titleCount } : {}),
    ...(titleLook ? { titleLook } : {}),
  }
}

/** The plan the run takes: the steps given, the settings as named, the panel's own defaults for the rest. */
export function editPlanOf(plan: AgentRunPlan, steps: readonly EditStep[] = plan.steps): EditPlan {
  return {
    steps,
    params: {
      musicStyle: plan.musicStyle ?? DEFAULT_PARAMS.musicStyle,
      picture: plan.picture ? { instruction: plan.picture.instruction, what: plan.picture.what ?? null } : null,
      look: plan.look ?? DEFAULT_PARAMS.look,
      clips: plan.clips ?? DEFAULT_PARAMS.clips,
      layout: plan.layout ?? DEFAULT_PARAMS.layout,
    },
    reply: null,
    cannot: [],
  }
}

/** The run's request as the person sees it: each step's card words, in their language, in the cards' order. */
export function planWords(plan: AgentRunPlan, steps: readonly EditStep[], say: (key: MessageKey) => string): string {
  return steps.map((step) => say(step === "layout" && plan.layout === "side" ? LAYOUT_WIDE_PHRASE : ABILITY_PHRASE[step])).join(say("common.listComma"))
}
