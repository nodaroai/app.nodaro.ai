import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { VIDEO_ROUTE_RETRY_KEY, VIDEO_ROUTE_TASK_TYPES_KEY, invalidateSettingsCache } from "../../lib/app-settings.js"
import { invalidateConsentConfigCache } from "../lib/consent-config.js"
import { WELCOME_OFFER_ENABLED_KEY, invalidateWelcomeOfferConfigCache } from "../lib/welcome-offer-config.js"
import { signupCreditBudget } from "../billing/signup-credit-budget.js"
import { invalidateSignupGrantConfigCache } from "../lib/signup-grant-config.js"
import { emailOffCountriesError, invalidateEmailOptInConfigCache, WELCOME_EMAIL_OFF_COUNTRIES_KEY } from "../lib/email-optin-config.js"
import { EMAIL_OFF_DEFAULT_COUNTRIES } from "../lib/consent-region.js"
import { invalidateSiteStepConfigCache, SITE_STEPS_OFF_COUNTRIES_KEY, SITE_STEPS_UNIQUE_PERIODS_KEY, siteStepOffCountriesError } from "../lib/site-step-config.js"
import { invalidateNotifyConfigCache } from "../notifications/notify-config.js"
import {
  ADMIN_MESSAGES_DAILY_LIMIT_KEY,
  ADMIN_MESSAGES_DAILY_LIMIT_MAX,
  ADMIN_MESSAGES_DAILY_LIMIT_MIN,
  invalidateAdminMessageConfigCache,
} from "../lib/admin-message-config.js"
import { isSlackWebhookValid } from "../notifications/slack-client.js"
import { MODEL_MAKER_LOGOS_KEY, modelMakerLogosError } from "../../lib/maker-logo-settings.js"
import { LANE_LIVE_WAIT_KEY, LANE_QUEUE_TIMEOUT_KEY, LANES_ENFORCED_KEY } from "../../lib/concurrency-lanes/settings-keys.js"
import { REPEAT_INFRINGER_POLICY_KEY } from "../../lib/repeat-infringer-policy.js"
import { PROVIDER_SAFETY_OVERRIDES_KEY } from "../../lib/provider-safety-settings.js"
import { CONTENT_CHECK_REPLACEMENTS_KEY, contentCheckSettingsKey } from "../../lib/content-check-settings.js"
import { START_KEYS } from "../../lib/video-remake-form-start.js"
import { VIDEO_REMAKE_OFFER_KEY } from "../../lib/video-remake-offer.js"
import { VIDEO_REMAKE_TOOLS_SHOWN_KEY } from "../../lib/video-remake-tools-shown.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { markupSettingError } from "../billing/service-margin.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { isProviderDetailSetting } from "../lib/provider-detail-settings.js"

const updateSettingBody = z.object({
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.unknown()), z.record(z.string(), z.unknown())]),
})

/** The settings this route refuses, and the route that sets each. */
const DEDICATED_SETTING_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  [LANES_ENFORCED_KEY]: "PUT /v1/admin/lanes/enforced",
  [LANE_QUEUE_TIMEOUT_KEY]: "PUT /v1/admin/lanes/settings",
  [LANE_LIVE_WAIT_KEY]: "PUT /v1/admin/lanes/settings",
  [REPEAT_INFRINGER_POLICY_KEY]: "PUT /v1/admin/repeat-infringer-policy",
  [PROVIDER_SAFETY_OVERRIDES_KEY]: "PUT /v1/admin/provider-safety",
  // Set by the content check's save alone, and never cleared.
  [CONTENT_CHECK_REPLACEMENTS_KEY]: "PUT /v1/admin/content-check/settings",
  // Its route takes listed ids and recorded environments only, and audits what it replaced.
  ...Object.fromEntries(Object.values(START_KEYS).map((key) => [key, "PUT /v1/admin/video-remake/form-start"])),
  [VIDEO_REMAKE_OFFER_KEY]: "PUT /v1/admin/video-remake/offer",
  [VIDEO_REMAKE_TOOLS_SHOWN_KEY]: "PUT /v1/admin/video-remake/tools-shown",
  // A row with one malformed entry reads as never saved (every switch off): saved validated, both together.
  [VIDEO_ROUTE_TASK_TYPES_KEY]: "PUT /v1/admin/video-routes/switches",
  [VIDEO_ROUTE_RETRY_KEY]: "PUT /v1/admin/video-routes/switches",
})

/**
 * Settings kept one row per runtime environment, refused by the prefix their
 * keys share. The content check's: validated against the installed checker,
 * compare-and-set, audited before the change, and an operator's alone.
 */
const DEDICATED_SETTING_PREFIXES: ReadonlyArray<{ readonly prefix: string; readonly route: string }> = Object.freeze([
  { prefix: contentCheckSettingsKey(""), route: "PUT /v1/admin/content-check/settings" },
])

/** The route that sets `key` when this one refuses it, or undefined. */
function dedicatedRouteOf(key: string): string | undefined {
  if (Object.hasOwn(DEDICATED_SETTING_ROUTES, key)) return DEDICATED_SETTING_ROUTES[key]
  return DEDICATED_SETTING_PREFIXES.find((p) => key.startsWith(p.prefix))?.route
}

const settingKeyParams = z.object({
  key: z.string().min(1),
})

const settingNotFound = (key: string) => ({ error: { code: "not_found", message: `Setting '${key}' not found` } })

/**
 * Whether `key` is served here: where provider details are hidden, a setting
 * that tells which provider serves a generation, what it costs the platform or
 * how generations are routed (ee/lib/provider-detail-settings.ts) is answered
 * as a setting that does not exist.
 */
const isServed = (key: string): boolean => !(providerDetailsHidden() && isProviderDetailSetting(key))

export async function adminSettingsRoutes(app: FastifyInstance) {
  // Get all settings
  app.get("/v1/admin/settings", { preHandler: requireAdmin }, async (req, reply) => {
    const { data, error } = await supabase
      .from("app_settings")
      .select("key, value, updated_at")
      .order("key")

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    // Transform to key-value object
    const settings: Record<string, unknown> = {}
    for (const row of data ?? []) {
      if (!isServed(row.key)) continue
      settings[row.key] = row.value
    }

    // The built-in value a setting stands for while no row is stored, where
    // an edit must start from the real value (a list that replaces it whole).
    const defaults = { [WELCOME_EMAIL_OFF_COUNTRIES_KEY]: [...EMAIL_OFF_DEFAULT_COUNTRIES] }

    const budget = await signupCreditBudget()
    return { settings, defaults, ...(budget ? { signupCreditBudget: budget } : {}) }
  })

  // Get single setting by key
  app.get("/v1/admin/settings/:key", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = settingKeyParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid key",
        },
      })
    }

    const { key } = parsed.data
    if (!isServed(key)) return reply.status(404).send(settingNotFound(key))

    const { data, error } = await supabase
      .from("app_settings")
      .select("key, value, updated_at")
      .eq("key", key)
      .single()

    if (error) {
      if (error.code === "PGRST116") {
        return reply.status(404).send(settingNotFound(key))
      }
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    return {
      key: data.key,
      value: data.value,
      updatedAt: data.updated_at,
    }
  })

  // Update setting (upsert)
  app.put("/v1/admin/settings/:key", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const paramsResult = settingKeyParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid key",
        },
      })
    }
    // Before the value is looked at, so nothing in the answer tells such a setting exists.
    if (!isServed(paramsResult.data.key)) return reply.status(404).send(settingNotFound(paramsResult.data.key))

    const bodyResult = updateSettingBody.safeParse(req.body)
    if (!bodyResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: bodyResult.error.issues[0]?.message ?? "Invalid value",
        },
      })
    }

    const { key } = paramsResult.data
    const { value } = bodyResult.data

    // Some settings have their own routes. Concurrency lanes: the switch is a
    // map with one key per runtime environment, changed through a merge that
    // keeps the other environment's key, its preconditions and the wake on off;
    // the two waiting limits have ranges a stray value here would silently
    // miss. The repeat-infringer policy: validated as a ladder, audited with
    // what it replaced, and set by an administrator in the app, not only by
    // the platform operators this route admits.
    const dedicatedRoute = dedicatedRouteOf(key)
    if (dedicatedRoute) {
      return reply.status(400).send({
        error: { code: "validation_error", message: `${key} is set through ${dedicatedRoute}` },
      })
    }

    // Validate specific settings
    if (key === "ai_provider") {
      if (typeof value !== "string" || value !== "kie") {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "ai_provider must be 'kie'",
          },
        })
      }
    }

    // The markups (`cost_markup_percent`, `service_margin_percent`): one rule, shared with
    // the plugin toolkit's saves (ee/billing/service-margin.ts `markupSettingError`).
    const markupError = markupSettingError(key, value)
    if (markupError) {
      return reply.status(400).send({
        error: { code: "validation_error", message: markupError },
      })
    }

    if (
      key === "carousel_video_autoplay" ||
      key === "apps_page_video_autoplay" ||
      // The copilot's runtime pause. `copilotEnabled()` in routes/copilot.ts
      // reads this and stops serving turns when it is false; a non-boolean
      // written here would be read tolerantly as "on" and the off switch would
      // silently not work, which is the one thing an emergency stop must not do.
      key === "copilot_enabled" ||
      // Content rights: whether a link import without a confirmation is refused
      // (lib/content-rights.ts). Read tolerantly as "off" when not a boolean.
      key === "content_rights_required" ||
      // Whether a model losing money on every run is switched off
      // automatically (ee/billing/cost-shortfall-sweep.ts). Read as "on" unless a
      // boolean is stored, so a non-boolean would silently leave it on.
      key === "cost_shortfall_auto_pause_enabled"
    ) {
      if (typeof value !== "boolean") {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: `${key} must be a boolean`,
          },
        })
      }
    }

    if (key === "copilot_default_tier") {
      if (value !== "economy" && value !== "standard" && value !== "premium") {
        return reply.status(400).send({
          error: { code: "validation_error", message: "copilot_default_tier must be economy, standard or premium" },
        })
      }
    }

    if (key === "copilot_tier_caps") {
      // Shape only — the runtime resolver (`tier-settings.ts`) is what CLAMPS
      // every number and DERIVES the hard timeout, so a value that passes this
      // can still never wedge a turn or invert the stop-timer pair. This guard
      // just refuses a payload that is not a map of tiers to number fields.
      const tiers = ["economy", "standard", "premium"]
      const fields = ["maxIterations", "maxToolCalls", "wallClockMinutes"]
      const ok =
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.entries(value as Record<string, unknown>).every(
          ([tier, caps]) =>
            tiers.includes(tier) &&
            caps !== null &&
            typeof caps === "object" &&
            !Array.isArray(caps) &&
            Object.entries(caps as Record<string, unknown>).every(
              ([f, v]) => fields.includes(f) && typeof v === "number" && Number.isFinite(v),
            ),
        )
      if (!ok) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "copilot_tier_caps must map economy/standard/premium to { maxIterations, maxToolCalls, wallClockMinutes } numbers",
          },
        })
      }
    }

    // `metered_sweep_return_unknown_cost` (lib/app-settings.ts
    // METERED_SWEEP_RETURN_UNKNOWN_COST_KEY): read as on only when `true` is
    // stored, so a typo would silently stay off; refused here instead.
    if (key === "consent_enabled" || key === "signup_grant_enabled" || key === WELCOME_OFFER_ENABLED_KEY || key === SITE_STEPS_UNIQUE_PERIODS_KEY || key === "metered_sweep_return_unknown_cost") {
      if (typeof value !== "boolean") {
        return reply.status(400).send({
          error: { code: "validation_error", message: `${key} must be a boolean` },
        })
      }
    }

    if (key === "signup_grant_monthly_limit") {
      if (value !== "unlimited" && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "Enter a non-negative whole number of credits or unlimited." },
        })
      }
      if (value !== "unlimited" && !(await signupCreditBudget())) {
        return reply.status(503).send({
          error: { code: "unavailable", message: "The monthly signup credit counter is unavailable. No limit was saved." },
        })
      }
    }

    // Where the sign-in window's "email me" box starts unticked. A value the
    // reader cannot take would fall back to the built-in list, so a typo is
    // refused here rather than read as a different list.
    if (key === WELCOME_EMAIL_OFF_COUNTRIES_KEY) {
      const problem = emailOffCountriesError(value)
      if (problem) {
        return reply.status(400).send({ error: { code: "validation_error", message: problem } })
      }
    }

    // Where the visitor steps of the sites are not counted. A value the reader
    // cannot take would count everywhere, so a typo is refused here.
    if (key === SITE_STEPS_OFF_COUNTRIES_KEY) {
      const problem = siteStepOffCountriesError(value)
      if (problem) {
        return reply.status(400).send({ error: { code: "validation_error", message: problem } })
      }
    }

    if (key === "consent_login_definition") {
      if (value !== "session" && value !== "app_open") {
        return reply.status(400).send({
          error: { code: "validation_error", message: "consent_login_definition must be 'session' or 'app_open'" },
        })
      }
    }

    if (key === "consent_text") {
      if (typeof value !== "string" || value.trim().length === 0 || value.length > 500) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "consent_text must be a non-empty string up to 500 characters" },
        })
      }
    }

    if (key === "consent_cadence_hours" || key === "consent_withdrawn_cadence_hours") {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 8760) {
        return reply.status(400).send({
          error: { code: "validation_error", message: `${key} must be a number of hours between 0 and 8760` },
        })
      }
    }

    if (key === "consent_max_asks") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 50) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "consent_max_asks must be an integer between 1 and 50" },
        })
      }
    }

    if (key === "consent_version") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "consent_version must be an integer >= 1" },
        })
      }
    }

    // Internal founder notifications (see ee/notifications/). Slack, one channel.
    if (
      key === "notify_digest_enabled" ||
      key === "notify_milestones_enabled" ||
      key === "notify_every_signup_enabled" ||
      key === "notify_welcome_offer_enabled" ||
      key === "notify_credits_digest_enabled" ||
      key === "notify_credit_purchases_enabled" ||
      key === "notify_auto_recharge_enabled" ||
      key === "notify_purchase_lock_enabled" ||
      key === "notify_weekly_summary_enabled"
    ) {
      if (typeof value !== "boolean") {
        return reply.status(400).send({
          error: { code: "validation_error", message: `${key} must be a boolean` },
        })
      }
    }

    if (key === "notify_weekly_summary_language" && value !== "en" && value !== "he") {
      return reply.status(400).send({
        error: { code: "validation_error", message: "notify_weekly_summary_language must be \"en\" or \"he\"" },
      })
    }

    if (key === "notify_digest_hour") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 23) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "notify_digest_hour must be an integer between 0 and 23 (Asia/Jerusalem)" },
        })
      }
    }

    if (key === "notify_slack_webhook_url") {
      // Empty string = notifications off (dormant). A non-empty value MUST be a
      // real Slack incoming-webhook URL — a typo here would fail silently forever.
      if (typeof value !== "string" || (value.trim() !== "" && !isSlackWebhookValid(value))) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "notify_slack_webhook_url must be empty or a valid https://hooks.slack.com/services/... URL",
          },
        })
      }
    }

    // Admin -> user email: how many one admin may send per UTC day. An
    // out-of-range or non-integer value would be ignored by the reader and
    // silently leave the limit at the compiled default, so refuse it here
    // rather than accept a number that does nothing.
    if (key === ADMIN_MESSAGES_DAILY_LIMIT_KEY) {
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < ADMIN_MESSAGES_DAILY_LIMIT_MIN ||
        value > ADMIN_MESSAGES_DAILY_LIMIT_MAX
      ) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: `${ADMIN_MESSAGES_DAILY_LIMIT_KEY} must be an integer between ${ADMIN_MESSAGES_DAILY_LIMIT_MIN} and ${ADMIN_MESSAGES_DAILY_LIMIT_MAX} (0 disables sending)`,
          },
        })
      }
    }

    // The makers whose mark this deployment publishes on GET /v1/models. Refuse
    // what the reader would silently drop, so a typo never passes as declared.
    // No storage check here on purpose: the read side publishes an address only
    // once the file exists (lib/maker-logos.ts), so declaring first is safe.
    if (key === MODEL_MAKER_LOGOS_KEY) {
      const problem = modelMakerLogosError(value)
      if (problem) {
        return reply.status(400).send({
          error: { code: "validation_error", message: problem },
        })
      }
    }

    if (key === "featured_app_ids") {
      if (!Array.isArray(value) || !value.every((v: unknown) => typeof v === "string")) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "featured_app_ids must be an array of strings",
          },
        })
      }
    }

    if (key === "featured_apps_limit") {
      if (typeof value !== "number" || value < 1 || value > 50) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "featured_apps_limit must be a number between 1 and 50",
          },
        })
      }
    }

    if (key === "apps_auto_scroll_seconds") {
      if (typeof value !== "number" || value < 0 || value > 60) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "apps_auto_scroll_seconds must be a number between 0 and 60 (0 to disable)",
          },
        })
      }
    }

    const { data, error } = await supabase
      .from("app_settings")
      .upsert(
        {
          key,
          value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      )
      .select("key, value, updated_at")
      .single()

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    // Invalidate cached settings so changes take effect immediately
    invalidateSettingsCache()
    invalidateConsentConfigCache()
    invalidateWelcomeOfferConfigCache()
    invalidateSignupGrantConfigCache()
    invalidateEmailOptInConfigCache()
    invalidateSiteStepConfigCache()
    invalidateNotifyConfigCache()
    invalidateAdminMessageConfigCache()

    return {
      key: data.key,
      value: data.value,
      updatedAt: data.updated_at,
    }
  })
}
