import { getAppSettings } from "../../lib/app-settings.js"
import { settingsReadFailed } from "../../lib/app-settings-read-status.js"
import { RouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"

/**
 * A failed settings read cannot authorize a supplier or a price. A successful read with no policy can.
 * Refused as `unavailable` (lib/video-route-refusal.ts): the model cannot run until the settings read again.
 */
export async function getVideoRouteSettings(priceId: string) {
  const settings = await getAppSettings()
  if (settingsReadFailed(settings)) throw new RouteCannotTakeRequestError(priceId, "unavailable", "routing-settings-unread")
  return settings
}
