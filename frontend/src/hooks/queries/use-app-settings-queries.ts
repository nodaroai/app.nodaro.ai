import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { isCommunity } from "@/lib/edition"
import { queryKeys } from "@/lib/query-keys"
import { getAuthHeaders } from "@/lib/api"

export interface AppSettings {
  readonly ai_provider: "replicate" | "kie"
  readonly cost_markup_percent: number
  /** Per-service margin overrides (identifier-prefix -> percent); replaces the global markup for matching identifiers. */
  readonly service_margin_percent?: Readonly<Record<string, number>>
  readonly carousel_video_autoplay: boolean
  readonly apps_page_video_autoplay: boolean
  /** The copilot runtime pause. True = serving turns. Absent row reads as true. */
  readonly copilot_enabled: boolean
  /** Content rights: whether a link import without a confirmation is refused. Absent row reads as false. */
  readonly content_rights_required: boolean
  /** Which tier a new copilot thread starts on. Empty string = compiled default. */
  readonly copilot_default_tier: string
  /** Admin per-tier cap overrides: tier -> { maxIterations, maxToolCalls, wallClockMinutes }. */
  readonly copilot_tier_caps: Record<string, { maxIterations?: number; maxToolCalls?: number; wallClockMinutes?: number }>
  readonly featured_app_ids: readonly string[]
  readonly featured_apps_limit: number
  readonly apps_auto_scroll_seconds: number
  /** Marketing-email consent prompt knobs (Cloud-only). Absent on non-cloud. */
  readonly consent_enabled?: boolean
  readonly consent_cadence_hours?: number
  readonly consent_max_asks?: number
  readonly consent_withdrawn_cadence_hours?: number
  readonly consent_login_definition?: "session" | "app_open"
  readonly consent_text?: string
  readonly consent_version?: number
  readonly signup_grant_enabled?: boolean
  readonly signup_grant_monthly_limit?: number
  readonly signupCreditBudget?: { monthStart: string; issued: number; grant: number }
  /** Welcome credits opt-in switch (Cloud-only). Absent on non-cloud. */
  readonly welcome_offer_enabled?: boolean
  /** Free credits per organisation (Cloud-only): other accounts a company domain may hold, and extra public mail providers. */
  readonly signup_grant_domain_others_max?: number
  readonly signup_grant_public_email_domains?: readonly string[]
  /** Where the sign-in window's "email me" box starts unticked (Cloud-only): the saved two-letter country codes; empty = none saved. */
  readonly welcome_email_optin_off_countries?: readonly string[]
  /** The built-in list in force while none is saved (the admin read's `defaults`). */
  readonly welcome_email_optin_builtin_countries?: readonly string[]
  /** Internal founder-notification knobs (Cloud-only). Absent on non-cloud. */
  readonly notify_digest_enabled?: boolean
  readonly notify_digest_hour?: number
  readonly notify_milestones_enabled?: boolean
  readonly notify_every_signup_enabled?: boolean
  readonly notify_welcome_offer_enabled?: boolean
  readonly notify_credits_digest_enabled?: boolean
  readonly notify_credit_purchases_enabled?: boolean
  readonly notify_auto_recharge_enabled?: boolean
  readonly notify_purchase_lock_enabled?: boolean
  readonly notify_weekly_summary_enabled?: boolean
  readonly notify_weekly_summary_language?: "en" | "he"
  readonly notify_slack_webhook_url?: string
  /** Whether a model losing money on every run is switched off automatically (Cloud-only). Absent row reads as true. */
  readonly cost_shortfall_auto_pause_enabled?: boolean
  /** Whether the credits of a text run whose server stopped before its usage was recorded are returned (Cloud-only). On only for a stored `true`. */
  readonly metered_sweep_return_unknown_cost?: boolean
  /** Admin -> user email: sends allowed per admin per UTC day (Cloud-only). */
  readonly admin_messages_daily_limit?: number
}

const DEFAULT_SETTINGS: AppSettings = {
  ai_provider: "kie",
  cost_markup_percent: 0,
  carousel_video_autoplay: true,
  apps_page_video_autoplay: true,
  copilot_enabled: true,
  content_rights_required: false,
  copilot_default_tier: "",
  copilot_tier_caps: {},
  featured_app_ids: [],
  featured_apps_limit: 20,
  apps_auto_scroll_seconds: 4,
}

async function fetchAppSettings(): Promise<AppSettings> {
  if (isCommunity()) return DEFAULT_SETTINGS
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`/v1/admin/settings`, { headers: authHeaders })
  if (!res.ok) return DEFAULT_SETTINGS
  const data = await res.json()
  const settings = data.settings as Record<string, unknown>
  return {
    ai_provider: (settings.ai_provider as "replicate" | "kie") ?? "kie",
    cost_markup_percent: (settings.cost_markup_percent as number) ?? 0,
    carousel_video_autoplay: (settings.carousel_video_autoplay as boolean) ?? true,
    apps_page_video_autoplay: (settings.apps_page_video_autoplay as boolean) ?? true,
    copilot_enabled: (settings.copilot_enabled as boolean) ?? true,
    content_rights_required: (settings.content_rights_required as boolean | undefined) ?? false,
    copilot_default_tier: (settings.copilot_default_tier as string) ?? "",
    copilot_tier_caps: (settings.copilot_tier_caps && typeof settings.copilot_tier_caps === "object"
      ? settings.copilot_tier_caps
      : {}) as AppSettings["copilot_tier_caps"],
    featured_app_ids: (Array.isArray(settings.featured_app_ids) ? settings.featured_app_ids : []) as string[],
    featured_apps_limit: (settings.featured_apps_limit as number) ?? 20,
    apps_auto_scroll_seconds: (settings.apps_auto_scroll_seconds as number) ?? 4,
    consent_enabled: (settings.consent_enabled as boolean | undefined) ?? false,
    consent_cadence_hours: (settings.consent_cadence_hours as number | undefined) ?? 24,
    consent_max_asks: (settings.consent_max_asks as number | undefined) ?? 5,
    consent_withdrawn_cadence_hours: (settings.consent_withdrawn_cadence_hours as number | undefined) ?? 720,
    consent_login_definition: (settings.consent_login_definition as "session" | "app_open" | undefined) ?? "session",
    consent_text: (settings.consent_text as string | undefined) ?? "",
    consent_version: (settings.consent_version as number | undefined) ?? 1,
    signup_grant_enabled: settings.signup_grant_enabled !== false,
    welcome_offer_enabled: (settings.welcome_offer_enabled as boolean | undefined) ?? false,
    signup_grant_domain_others_max: (settings.signup_grant_domain_others_max as number | undefined) ?? 0,
    signup_grant_public_email_domains: Array.isArray(settings.signup_grant_public_email_domains)
      ? (settings.signup_grant_public_email_domains as unknown[]).filter((d): d is string => typeof d === "string")
      : [],
    welcome_email_optin_off_countries: Array.isArray(settings.welcome_email_optin_off_countries)
      ? (settings.welcome_email_optin_off_countries as unknown[]).filter((c): c is string => typeof c === "string")
      : [],
    notify_digest_enabled: (settings.notify_digest_enabled as boolean | undefined) ?? true,
    notify_digest_hour: (settings.notify_digest_hour as number | undefined) ?? 8,
    notify_milestones_enabled: (settings.notify_milestones_enabled as boolean | undefined) ?? true,
    notify_every_signup_enabled: (settings.notify_every_signup_enabled as boolean | undefined) ?? false,
    notify_welcome_offer_enabled: (settings.notify_welcome_offer_enabled as boolean | undefined) ?? false,
    notify_credits_digest_enabled: (settings.notify_credits_digest_enabled as boolean | undefined) ?? true,
    notify_credit_purchases_enabled: (settings.notify_credit_purchases_enabled as boolean | undefined) ?? true,
    notify_auto_recharge_enabled: (settings.notify_auto_recharge_enabled as boolean | undefined) ?? true,
    notify_purchase_lock_enabled: (settings.notify_purchase_lock_enabled as boolean | undefined) ?? true,
    notify_weekly_summary_enabled: (settings.notify_weekly_summary_enabled as boolean | undefined) ?? true,
    notify_weekly_summary_language: settings.notify_weekly_summary_language === "en" ? "en" : "he",
    notify_slack_webhook_url: (settings.notify_slack_webhook_url as string | undefined) ?? "",
    admin_messages_daily_limit: (settings.admin_messages_daily_limit as number | undefined) ?? 50,
  }
}

export function useAppSettings() {
  return useQuery({
    queryKey: queryKeys.appSettings.all,
    queryFn: fetchAppSettings,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    placeholderData: DEFAULT_SETTINGS,
  })
}


export function useUpdateSettingMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ key, value }: { key: string; value: unknown }) => {
      const res = await fetch(`/v1/admin/settings/${key}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ value }),
      })
      if (!res.ok) throw new Error("Failed to update setting")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.appSettings.all })
      qc.invalidateQueries({ queryKey: queryKeys.admin.settings() })
    },
  })
}
