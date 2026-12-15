/**
 * Which switchable task types the alternate route takes, per model and per
 * environment: the `app_settings` row `video_route_task_types`,
 * `{ [model]: { [taskType]: { environments: string[] } } }`, written by the
 * admin's video-route switches. Staging and production share one database, so
 * one row holds every environment's answer, and each reads its own.
 *
 * - No row: the route takes none of them anywhere (an edit stays on the
 *   default supplier, as before the row existed).
 * - A row listing this environment for a model and a task type: the route
 *   takes that pair here, and nothing else.
 * - This environment's name is `getRuntimeEnv()` (lib/runtime-env.ts): the
 *   name every routed run's stamp carries (lib/video-route-decision.ts), and on
 *   Railway the one the deployment records in `engine_environments`. A process
 *   that names no environment (`getRuntimeEnv()` answers its default) is
 *   listed nowhere.
 * - A malformed row is off for every pair, with one warning per read of the
 *   rows, never a throw.
 *
 * Read through the kept settings (`getAppSettings`), never the table per call.
 * The host claims `videoRouteTaskTypes` (lib/private-plugins/types.ts): it has
 * this switch. The claim turns nothing on.
 */
import { z } from "zod"
import { VIDEO_ROUTE_TASK_TYPES_KEY, getAppSettings, settingsReadFailed } from "./app-settings.js"
import { DEFAULT_RUNTIME_ENV, getRuntimeEnv } from "./runtime-env.js"

export { VIDEO_ROUTE_TASK_TYPES_KEY } from "./app-settings.js"

/** One switch: the environments it is on in, by name. */
export interface VideoRouteEnvironments {
  environments: string[]
}

/** The stored row: model, then task type, then where the route takes it. */
export type VideoRouteTaskTypes = Record<string, Record<string, VideoRouteEnvironments>>

/** One switch as stored. A field beyond `environments` is left out, so a later build may add one. */
export const videoRouteEnvironmentsSchema: z.ZodType<VideoRouteEnvironments> = z.object({ environments: z.array(z.string()) })

/** The whole `video_route_task_types` row. */
export const videoRouteTaskTypesSchema: z.ZodType<VideoRouteTaskTypes> = z.record(z.string(), z.record(z.string(), videoRouteEnvironmentsSchema))

/**
 * The stored row as the readers take it: the row when it has the contract's
 * shape; null when there is none (never saved) and when it is malformed, then
 * with one warning. Never throws.
 */
export function parseVideoRouteTaskTypes(value: unknown, warn: (msg: string) => void = (msg) => console.warn(msg)): VideoRouteTaskTypes | null {
  if (value === undefined || value === null) return null
  const parsed = videoRouteTaskTypesSchema.safeParse(value)
  if (parsed.success) return parsed.data
  warn(`[video-route] the ${VIDEO_ROUTE_TASK_TYPES_KEY} row is malformed, so the alternate route takes no switchable task type in any environment: ${parsed.error.issues[0]?.message ?? "not the stored shape"}`)
  return null
}

/** This environment's name for the route's switches, or null when it names none (`getRuntimeEnv()`'s default). */
export function videoRouteEnvironmentHere(): string | null {
  const env = getRuntimeEnv()
  return env && env !== DEFAULT_RUNTIME_ENV ? env : null
}

/** Whether a switch lists this environment: never, when it names none. */
export function listsVideoRouteEnvironmentHere(entry: VideoRouteEnvironments | undefined): boolean {
  const env = videoRouteEnvironmentHere()
  return env !== null && entry !== undefined && entry.environments.includes(env)
}

// The last stored value judged, and the answer: the kept settings hand the same value until the rows are read again,
// so a malformed row warns once per read of the rows, not once per question. Never trusted past that value.
let lastJudged: { raw: unknown; row: VideoRouteTaskTypes | null } | null = null

function taskTypesOf(raw: unknown): VideoRouteTaskTypes | null {
  if (lastJudged === null || lastJudged.raw !== raw) lastJudged = { raw, row: parseVideoRouteTaskTypes(raw) }
  return lastJudged.row
}

/**
 * Whether the alternate route takes `taskType` for `model` in this
 * environment. False with no task type, no row, a malformed row, no
 * environment name, another environment listed, or a failed read of the
 * settings. Never throws.
 */
export async function videoRouteTakesTaskTypeHere(model: string, taskType: string | undefined): Promise<boolean> {
  if (taskType === undefined || videoRouteEnvironmentHere() === null) return false
  try {
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return false
    const row = taskTypesOf(settings.video_route_task_types)
    if (row === null || !Object.hasOwn(row, model)) return false
    const byTaskType = row[model]
    if (byTaskType === undefined || !Object.hasOwn(byTaskType, taskType)) return false
    return listsVideoRouteEnvironmentHere(byTaskType[taskType])
  } catch {
    return false
  }
}
