/**
 * Which of Video Remake's engines and per-run choices Nodaro Tools SHOWS
 * (pure), per environment. Only what the Tools pages list: what a run may name
 * is the offer's to say (video-remake-offer.ts), so the API, the SDK
 * and the MCP tools take every offered engine whatever is shown here.
 *
 * The row (`video_remake_tools_shown`) holds, per environment name, the ids
 * shown there. An environment it does not name shows
 * `VIDEO_REMAKE_TOOLS_SHOWN_DEFAULT`: Nodaro Wave alone.
 *
 * Answered by `GET /v1/video-remake/style-choice` as `toolsShown`; written only
 * by `PUT /v1/admin/video-remake/tools-shown`. Not a stored settings section.
 */
import { VIDEO_REMAKE_CHOICES, type NodaroMotionEngine, type VideoRemakeChoiceId } from "@nodaro/shared/models"
import { z } from "zod"
import { VIDEO_REMAKE_OFFER_IDS, type VideoRemakeOfferId } from "./video-remake-offer.js"

export const VIDEO_REMAKE_TOOLS_SHOWN_KEY = "video_remake_tools_shown"

/** What an environment shows until an admin saves a choice for it. */
export const VIDEO_REMAKE_TOOLS_SHOWN_DEFAULT: readonly VideoRemakeOfferId[] = Object.freeze(["nodaro-wave"] as const)

/** The row: per environment name, the ids shown there. */
export type VideoRemakeToolsShown = Record<string, VideoRemakeOfferId[]>

const isId = (value: unknown): value is VideoRemakeOfferId => (VIDEO_REMAKE_OFFER_IDS as readonly unknown[]).includes(value)

/**
 * The stored row, read: an unknown id is dropped, and an environment left with
 * none is dropped too (it then shows the default). Anything that is not an
 * object reads as never saved (null). Never throws. New objects.
 */
export function parseVideoRemakeToolsShown(value: unknown, warn: (msg: string) => void = (msg) => console.warn(msg)): VideoRemakeToolsShown | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "object" || Array.isArray(value)) {
    warn(`[${VIDEO_REMAKE_TOOLS_SHOWN_KEY}] not an object; read as never saved`)
    return null
  }
  const entries: [string, VideoRemakeOfferId[]][] = []
  for (const [env, raw] of Object.entries(value)) {
    const listed: unknown[] = Array.isArray(raw) ? raw : []
    const ids = VIDEO_REMAKE_OFFER_IDS.filter((id) => listed.includes(id))
    if (!listed.every(isId) || ids.length === 0) warn(`[${VIDEO_REMAKE_TOOLS_SHOWN_KEY}] "${env}" names an unknown id, or none`)
    if (ids.length > 0) entries.push([env, ids])
  }
  return Object.fromEntries(entries)
}

/** The ids an environment shows: its saved ones, else the default. */
export function toolsShownIn(row: VideoRemakeToolsShown | null | undefined, env: string): readonly VideoRemakeOfferId[] {
  return row && Object.hasOwn(row, env) ? row[env] : VIDEO_REMAKE_TOOLS_SHOWN_DEFAULT
}

/** What Tools shows, each list in its table's order. */
export interface ToolsShownAnswer {
  readonly engines: readonly NodaroMotionEngine[]
  readonly choices: readonly VideoRemakeChoiceId[]
}

/**
 * What Tools shows of what is offered here, or null for "everything offered":
 * a deployment with no name of its own (a self-hosted or local install), and
 * one where nothing shown is offered (an empty model list is never the answer).
 * A choice is shown only beside its engine.
 */
export function toolsShownOf(
  row: VideoRemakeToolsShown | null | undefined,
  offered: ToolsShownAnswer,
  env: string | undefined,
): ToolsShownAnswer | null {
  if (env === undefined) return null
  const shown = toolsShownIn(row, env)
  const engines = offered.engines.filter((engine) => shown.includes(engine))
  if (engines.length === 0) return null
  const choices = VIDEO_REMAKE_CHOICES.filter((choice) => engines.includes(choice.engine) && offered.choices.includes(choice.id) && shown.includes(choice.id)).map((choice) => choice.id)
  return { engines, choices }
}

const ENVIRONMENT_NAME = /^[a-z0-9-]{1,40}$/

/** Whether every choice in a list has its engine there too. */
const choicesHaveEngines = (ids: readonly string[]): boolean => VIDEO_REMAKE_CHOICES.every((choice) => !ids.includes(choice.id) || ids.includes(choice.engine))
const hasEngine = (ids: readonly string[]): boolean => VIDEO_REMAKE_OFFER_IDS.some((id) => ids.includes(id) && !VIDEO_REMAKE_CHOICES.some((choice) => choice.id === id))

/** What the admin route saves: per environment, at least one engine, and a choice only with its engine. */
export const videoRemakeToolsShownSchema = z.record(
  z.string().regex(ENVIRONMENT_NAME),
  z
    .array(z.enum(VIDEO_REMAKE_OFFER_IDS as [VideoRemakeOfferId, ...VideoRemakeOfferId[]]))
    .max(VIDEO_REMAKE_OFFER_IDS.length)
    .refine(hasEngine, "Tick at least one engine for each environment.")
    .refine(choicesHaveEngines, "A choice is shown only beside its engine: tick the engine too."),
)
