import { contentCheckSettingsKey } from "../../lib/content-check-settings.js"
import { PROVIDER_SAFETY_OVERRIDES_KEY } from "../../lib/provider-safety-settings.js"

/**
 * The `app_settings` rows that tell which provider serves a generation, what a
 * generation costs the platform, or that generations are routed between
 * providers. Where provider details are hidden (lib/provider-details.ts) the
 * admin settings routes serve none of them: the list leaves them out, and a
 * read or a write of one answers as a setting that does not exist. Nothing here
 * changes what runs: the rows are still read where they are used.
 *
 * One list, each entry with why it is hidden.
 */
export const PROVIDER_DETAIL_SETTINGS = Object.freeze({
  /** Settings by their whole key. */
  keys: Object.freeze({
    ai_provider: "names the provider generations run on",
    cost_markup_percent: "the markup over what a generation costs the platform",
    service_margin_percent: "the margin per service over what it costs the platform",
    cost_shortfall_auto_pause_enabled: "the rule that pauses a model whose cost to the platform passes its price",
    nodaro_provider_prefs: "which of two providers serves a generation both can serve",
    provider_key_overrides: "which provider keys are switched on or off",
    [PROVIDER_SAFETY_OVERRIDES_KEY]: "the content-filter parameters sent to each provider",
    nodaro_cloud_connection: "the upstream platform this install runs generations on, and its credential",
  } as Readonly<Record<string, string>>),
  /** Settings by the prefix their keys share (a row per runtime environment, or a family of rows). */
  prefixes: Object.freeze({
    video_route_: "the alternate video route: its policy, price factors, alerts, spend, listing and account",
    route_service_: "a private plugin's route service: the suppliers it routes to, their rates and its price mapping",
    "pricing_mirror:": "a private plugin's price and routing pull: the source it pulls from, the routing it applied and the prices it raised",
    [contentCheckSettingsKey("")]: "names the suppliers each content check runs on",
  } as Readonly<Record<string, string>>),
})

/** Whether `key` is one of the settings hidden with provider details. */
export function isProviderDetailSetting(key: string): boolean {
  if (Object.hasOwn(PROVIDER_DETAIL_SETTINGS.keys, key)) return true
  return Object.keys(PROVIDER_DETAIL_SETTINGS.prefixes).some((prefix) => key.startsWith(prefix))
}
