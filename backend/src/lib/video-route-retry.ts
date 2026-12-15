/**
 * Whether a routed run that failed for a reason of the second supplier's is
 * sent once more on the default supplier, per environment: the `app_settings`
 * row `video_route_retry`, `{ environments: string[] }`, written by the
 * admin's video-route switches beside `video_route_task_types`.
 *
 * - No row: the retry runs nowhere (a failed routed run is failed and
 *   refunded, as before the row existed).
 * - A row listing this environment: it runs here. The name is the one the
 *   route's other switch reads (`videoRouteEnvironmentHere`,
 *   lib/video-route-task-types.ts): `getRuntimeEnv()`, the name every routed
 *   run's stamp carries, so a run retries only where its own environment is
 *   listed. A process that names no environment is listed nowhere.
 * - A malformed row is off, with one warning per read of the rows, never a
 *   throw.
 *
 * Read through the kept settings (`getAppSettings`), never the table per call.
 */
import { VIDEO_ROUTE_RETRY_KEY, getAppSettings, settingsReadFailed } from "./app-settings.js"
import { listsVideoRouteEnvironmentHere, videoRouteEnvironmentHere, videoRouteEnvironmentsSchema, type VideoRouteEnvironments } from "./video-route-task-types.js"

export { VIDEO_ROUTE_RETRY_KEY } from "./app-settings.js"

/** The stored row: the environments the retry runs in. */
export type VideoRouteRetry = VideoRouteEnvironments

/** The whole `video_route_retry` row. A field beyond `environments` is left out, so a later build may add one. */
export const videoRouteRetrySchema = videoRouteEnvironmentsSchema

/**
 * The stored row as the reader takes it: the row when it has the contract's
 * shape; null when there is none (never saved) and when it is malformed, then
 * with one warning. Never throws.
 */
export function parseVideoRouteRetry(value: unknown, warn: (msg: string) => void = (msg) => console.warn(msg)): VideoRouteRetry | null {
  if (value === undefined || value === null) return null
  const parsed = videoRouteRetrySchema.safeParse(value)
  if (parsed.success) return parsed.data
  warn(`[video-route] the ${VIDEO_ROUTE_RETRY_KEY} row is malformed, so the retry on the default supplier runs in no environment: ${parsed.error.issues[0]?.message ?? "not the stored shape"}`)
  return null
}

// The last stored value judged, and the answer: the kept settings hand the same value until the rows are read again,
// so a malformed row warns once per read of the rows, not once per question. Never trusted past that value.
let lastJudged: { raw: unknown; row: VideoRouteRetry | null } | null = null

function retryOf(raw: unknown): VideoRouteRetry | null {
  if (lastJudged === null || lastJudged.raw !== raw) lastJudged = { raw, row: parseVideoRouteRetry(raw) }
  return lastJudged.row
}

/**
 * Whether the retry on the default supplier runs in this environment. False
 * with no row, a malformed row, no environment name, another environment
 * listed, or a failed read of the settings. Never throws.
 */
export async function videoRouteRetryHere(): Promise<boolean> {
  if (videoRouteEnvironmentHere() === null) return false
  try {
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return false
    const row = retryOf(settings.video_route_retry)
    return row !== null && listsVideoRouteEnvironmentHere(row)
  } catch {
    return false
  }
}
