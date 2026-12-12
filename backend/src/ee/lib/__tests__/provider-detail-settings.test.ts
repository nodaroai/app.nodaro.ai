/**
 * The settings hidden with provider details (ee/lib/provider-detail-settings.ts),
 * held to the keys the modules that own them build, so a renamed key cannot
 * slip out of the list unseen.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

const { isProviderDetailSetting, PROVIDER_DETAIL_SETTINGS } = await import("../provider-detail-settings.js")
const { videoRoutePolicyKey, videoRoutePriceFactorsKey } = await import("@/lib/video-route-policy.js")
const { videoRouteSpendDaysKey } = await import("@/lib/video-route-policy-store.js")
const { VIDEO_ROUTE_LISTING_KEY } = await import("@/lib/alternate-route-prices.js")
const { ACCOUNT_ROW_KEY } = await import("@/ee/billing/video-route-account.js")
const { contentCheckSettingsKey, CONTENT_CHECK_REPLACEMENTS_KEY } = await import("@/lib/content-check-settings.js")
const { PROVIDER_SAFETY_OVERRIDES_KEY } = await import("@/lib/provider-safety-settings.js")
const { NODARO_CONNECT_SETTINGS_KEY } = await import("@/lib/nodaro-connect.js")
const { LANE_LIVE_WAIT_KEY, LANE_QUEUE_TIMEOUT_KEY, LANES_ENFORCED_KEY } = await import("@/lib/concurrency-lanes/settings-keys.js")
const { NODARO_MOTION_PRECISE_STYLE_ROUTE_KEY } = await import("@/lib/nodaro-motion-precise-style-route.js")

describe("isProviderDetailSetting", () => {
  it("hides every key that names a provider, a cost or a route, as its own module builds it", () => {
    const hidden = [
      "ai_provider", "cost_markup_percent", "service_margin_percent", "cost_shortfall_auto_pause_enabled",
      "nodaro_provider_prefs", "provider_key_overrides", PROVIDER_SAFETY_OVERRIDES_KEY, NODARO_CONNECT_SETTINGS_KEY,
      videoRoutePolicyKey("production"), videoRoutePriceFactorsKey("staging"), videoRouteSpendDaysKey("production"),
      VIDEO_ROUTE_LISTING_KEY, ACCOUNT_ROW_KEY, "video_route_alerts:production", "video_route_alerts:plugin:production",
      contentCheckSettingsKey("production"), contentCheckSettingsKey("staging"),
    ]
    for (const key of hidden) expect(isProviderDetailSetting(key), key).toBe(true)
  })

  it("keeps the settings that tell none of it", () => {
    const kept = [
      LANES_ENFORCED_KEY, LANE_QUEUE_TIMEOUT_KEY, LANE_LIVE_WAIT_KEY, CONTENT_CHECK_REPLACEMENTS_KEY, NODARO_MOTION_PRECISE_STYLE_ROUTE_KEY,
      "copilot_enabled", "notify_slack_webhook_url", "model_maker_logos", "featured_app_ids", "free_video_limits",
    ]
    for (const key of kept) expect(isProviderDetailSetting(key), key).toBe(false)
  })

  it("gives every entry its reason", () => {
    const reasons = [...Object.values(PROVIDER_DETAIL_SETTINGS.keys), ...Object.values(PROVIDER_DETAIL_SETTINGS.prefixes)]
    expect(reasons.length).toBeGreaterThan(0)
    for (const reason of reasons) expect(reason.trim().length).toBeGreaterThan(10)
  })
})
