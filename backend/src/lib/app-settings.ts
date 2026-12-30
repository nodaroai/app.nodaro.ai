import { markSettingsReadFailed, settingsReadFailed } from "./app-settings-read-status.js"
export { settingsReadFailed } from "./app-settings-read-status.js"
import type { ModelMakerId } from "@nodaro/shared/model-catalog"
import { supabase } from "./supabase.js"
import { appSettingsChangedSince, appSettingsVersion, forgetAppSettingsVersion } from "./app-settings-version.js"
import type { GalleryWordEntry } from "./gallery-word-filter.js"
import { MODEL_MAKER_LOGOS_KEY, parseModelMakerLogos } from "./maker-logo-settings.js"
import { PROVIDER_SAFETY_OVERRIDES_KEY, parseProviderSafetyOverrides } from "./provider-safety-settings.js"
import { NODARO_MOTION_MASKING_KEY, parseNodaroMotionMasking, type NodaroMotionMasking } from "./nodaro-motion-masking.js"
import { NODARO_MOTION_PROMPT_PARTS_KEY, parseNodaroMotionPromptParts, type NodaroMotionPromptParts } from "./nodaro-motion-prompt-parts.js"
import { NODARO_MOTION_MOTION_KEY, parseNodaroMotionMotion, type NodaroMotionMotion } from "./nodaro-motion-motion.js"
import { NODARO_MOTION_STYLE_KEY, parseNodaroMotionStyle, type NodaroMotionStyle } from "./nodaro-motion-style.js"
import { VIDEO_REMAKE_DEFAULTS_KEY, parseVideoRemakeDefaults, type VideoRemakeDefaults } from "./video-remake-defaults.js"
import { START_KEYS, parseVideoRemakeFormStart, type VideoRemakeFormStart } from "./video-remake-form-start.js"
import { VIDEO_REMAKE_OFFER_KEY, parseVideoRemakeOffer, type VideoRemakeOffer } from "./video-remake-offer.js"
import { VIDEO_REMAKE_TOOLS_SHOWN_KEY, parseVideoRemakeToolsShown, type VideoRemakeToolsShown } from "./video-remake-tools-shown.js"
import { NODARO_MOTION_PROMPT_WORDING_KEY, parseNodaroMotionPromptWording, type NodaroMotionPromptWording } from "./nodaro-motion-prompt-wording.js"
import { NODARO_MOTION_STYLE_ONLY_KEY, parseNodaroMotionStyleOnly, type NodaroMotionStyleOnly } from "./nodaro-motion-style-only.js"
import { NODARO_MOTION_NO_PERSON_KEY, parseNodaroMotionNoPerson, type NodaroMotionNoPerson } from "./nodaro-motion-no-person.js"
import { NODARO_MOTION_PRECISE_ART_STYLE_KEY, parseNodaroMotionPreciseArtStyle, type NodaroMotionPreciseArtStyle } from "./nodaro-motion-precise-art-style.js"
import { NODARO_MOTION_PRECISE_STYLE_ROUTE_KEY, parseNodaroMotionPreciseStyleRoute, type NodaroMotionPreciseStyleRoute } from "./nodaro-motion-precise-style-route.js"
import { NODARO_MOTION_PRECISE_UPSCALE_KEY, parseNodaroMotionPreciseUpscale, type NodaroMotionPreciseUpscale } from "./cast-swap-prism-precise-upscale.js"
import { NODARO_MOTION_ADVANCED_KEY, parseNodaroMotionAdvanced, type NodaroMotionAdvanced } from "./nodaro-motion-advanced.js"
import { NODARO_MOTION_CUSTOM_STYLE_KEY, parseNodaroMotionCustomStyle, type NodaroMotionCustomStyle } from "./nodaro-motion-custom-style.js"
import { NODARO_MOTION_PLAN_ROLES_KEY, parseNodaroMotionPlanRoles, type NodaroMotionPlanRoles } from "./nodaro-motion-plan-roles.js"
import { NODARO_MOTION_PREVIZ_KEY, parseNodaroMotionPreviz, type NodaroMotionPreviz } from "./nodaro-motion-previz.js"
import { NODARO_MOTION_SHOT_LOCK_KEY, parseNodaroMotionShotLock, type NodaroMotionShotLock } from "./nodaro-motion-shot-lock.js"
import { NODARO_MOTION_SHOT_LIST_FPS_KEY, parseNodaroMotionShotListFps, type NodaroMotionShotListFps } from "./nodaro-motion-shot-list-fps.js"
import { NODARO_MOTION_FLASH_OFFER_KEY, parseNodaroMotionFlashOffer, type NodaroMotionFlashOffer } from "./nodaro-motion-flash-offer.js"
import { videoRoutePolicyKey, videoRoutePriceFactorsKey, parseVideoRoutePolicy, parseVideoRoutePriceFactors, type VideoRoutePolicy, type VideoRoutePriceFactors } from "./video-route-policy.js"
import { CONTENT_CHECK_REPLACEMENTS_KEY, contentCheckSettingsApplyReplacement, contentCheckSettingsKey, defaultContentCheckSettings, forgetCurrentContentCheckSettings, isContentCheckSettingsKey, noteCurrentContentCheckSettings, parseContentCheckSettings, type ContentCheckSettings } from "./content-check-settings.js"
import { NODARO_MOTION_FACE_GROW_KEY, parseNodaroMotionFaceGrow, type NodaroMotionFaceGrow } from "./nodaro-motion-face-grow-setting.js"
import { NODARO_MOTION_STEPS_KEY, parseNodaroMotionSteps, type NodaroMotionSteps } from "./nodaro-motion-steps.js"
import { NODARO_MOTION_PULSE_AUDIO_KEY, parseNodaroMotionPulseAudio, type CastSwapPulseAudio } from "./cast-swap-pulse-audio.js"
import {
  NODARO_MOTION_PRISM_REFERENCE_AUDIO_KEY,
  parseNodaroMotionPrismReferenceAudio,
  type CastSwapPrismReferenceAudio,
} from "./cast-swap-prism-reference-audio.js"
import {
  NODARO_MOTION_PULSE_REFERENCE_AUDIO_KEY,
  parseNodaroMotionPulseReferenceAudio,
  type CastSwapPulseReferenceAudio,
} from "./cast-swap-pulse-reference-audio.js"
import {
  GALLERY_BANNED_EMAIL_PATTERNS_KEY,
  GALLERY_BANNED_USERS_KEY,
  GALLERY_BLOCKED_WORDS_KEY,
  parseGalleryBannedUsers,
  parseGalleryEmailPatterns,
  parseGalleryWordEntries,
  type GalleryBannedEmailPattern,
  type GalleryBannedUser,
} from "./gallery-moderation-settings.js"
import {
  DEFAULT_REPEAT_INFRINGER_POLICY,
  REPEAT_INFRINGER_POLICY_KEY,
  parseRepeatInfringerPolicy,
  type RepeatInfringerPolicy,
} from "./repeat-infringer-policy.js"

/**
 * How the nodaro.ai credential participates in routing (4b, founder
 * decisions 2026-08-18). Written by the post-connect choice dialog; absent
 * row = legacy behavior (scope "all", precedence "local") so existing
 * connected installs keep routing exactly as before until they choose.
 *
 * - scope "all": nodaro serves every capability it covers.
 *   precedence "nodaro"  -> nodaro FIRST — "ignore my other providers".
 *   precedence "local"   -> local keys first, nodaro fills the gaps
 *                           (the pre-4b OAuth semantics).
 * - scope "exclusives": nodaro serves ONLY the exclusive nodes; commodity
 *   capabilities behave as if the credential did not exist.
 */
export interface NodaroProviderPrefs {
  scope: "all" | "exclusives"
  precedence: "nodaro" | "local"
}

export interface AppSettings {
  ai_provider: "replicate" | "kie"
  cost_markup_percent: number
  /**
   * Per-service margin overrides: identifier-prefix -> percent. A matched
   * prefix REPLACES the global cost_markup_percent for that identifier
   * (see ee/billing/service-margin.ts). Data-driven on purpose — which
   * services carry their own margin lives only in the DB, never in code.
   */
  service_margin_percent: Record<string, number>
  carousel_video_autoplay: boolean
  apps_page_video_autoplay: boolean
  featured_app_ids: string[]
  featured_apps_limit: number
  apps_auto_scroll_seconds: number
  /** null = no explicit choice stored — callers apply the legacy default. */
  nodaro_provider_prefs: NodaroProviderPrefs | null
  /** Runtime pause for the Workflow Copilot (on top of the COPILOT_ENABLED env kill switch). Default true. */
  copilot_enabled: boolean
  /** Which tier a NEW copilot thread starts on. Absent = the compiled default. */
  copilot_default_tier: string | null
  /** Admin overrides for per-tier caps (minutes + counts). Absent fields fall back to compiled defaults. */
  copilot_tier_caps: Record<string, unknown> | null
  /** Words an admin barred from the public gallery, with translations and exceptions. */
  gallery_blocked_words: GalleryWordEntry[]
  /** Creators whose work never reaches the public gallery. */
  gallery_banned_users: GalleryBannedUser[]
  /** Email patterns whose accounts are all blocked from the public gallery. */
  gallery_banned_email_patterns: GalleryBannedEmailPattern[]
  /**
   * The makers whose mark this deployment publishes (maker-logo-settings.ts).
   * A declaration only: `maker-logos.ts` serves an address once storage holds
   * the file too. Default (and on a read failure): none.
   */
  model_maker_logos: ModelMakerId[]
  /**
   * Video Remake's face masking per engine (nodaro-motion-masking.ts), for
   * direct runs. null = never saved (no masking). Each engine's entry is
   * validated on its own; an invalid one is dropped.
   */
  nodaro_motion_masking: NodaroMotionMasking | null
  /**
   * Video Remake's prompt part overrides per engine and style
   * (nodaro-motion-prompt-parts.ts), for direct runs. null = never saved (the
   * engine's defaults). Each engine's entry is validated on its own; an
   * invalid one is dropped.
   */
  nodaro_motion_prompt_parts: NodaroMotionPromptParts | null
  /**
   * Video Remake's Motion setting per engine (nodaro-motion-motion.ts), for
   * direct runs with `style: "motion"`. null = never saved (Full depth with
   * its scene from a description, the Flexible prompt). Each engine's entry
   * is validated on its own; an invalid one is dropped.
   */
  nodaro_motion_motion: NodaroMotionMotion | null
  /**
   * The audio of every DIRECT Nodaro Pulse run (cast-swap-pulse-audio.ts).
   * null = never saved (or not a value this app knows): the original audio.
   */
  nodaro_motion_pulse_audio: CastSwapPulseAudio | null
  /**
   * The reference audio ("audio in") of every DIRECT Nodaro Pulse run, a mode
   * and a pitch shift per output resolution, only the resolutions off the
   * default (cast-swap-pulse-reference-audio.ts: a resolution left out follows
   * the Pulse audio out). null = never saved (or not a value this app knows):
   * the default at every resolution.
   */
  nodaro_motion_pulse_reference_audio: CastSwapPulseReferenceAudio | null
  /**
   * The reference audio of every DIRECT Nodaro Prism run, a mode and a
   * pitch shift per output resolution, as stored (cast-swap-prism-reference-audio.ts:
   * an id where one says the value; a plain id saved earlier reads as that id
   * at every resolution). null = never saved (or not a value this app knows):
   * the default, the full mix at +4.
   */
  nodaro_motion_prism_reference_audio: CastSwapPrismReferenceAudio | null
  /**
   * Video Remake's preparation steps per engine (nodaro-motion-steps.ts), for
   * direct runs. null = never saved (today's run). Each engine's entry is
   * validated on its own; an invalid or empty one is dropped.
   */
  nodaro_motion_steps: NodaroMotionSteps | null
  /**
   * Video Remake's Style choice per engine (nodaro-motion-style.ts), for
   * direct runs: the engines whose style an admin forced. null = never saved
   * (people choose). Each engine's choice is validated on its own; an invalid
   * one is dropped.
   */
  nodaro_motion_style: NodaroMotionStyle | null
  video_remake_defaults?: VideoRemakeDefaults | null
  video_remake_form_start?: VideoRemakeFormStart | null
  video_remake_api_start?: VideoRemakeFormStart | null
  video_remake_mcp_start?: VideoRemakeFormStart | null
  /**
   * Where Video Remake offers its `listed` engines and choices
   * (video-remake-offer.ts): per id, the environments that offer it. Read only
   * through `offeredVideoRemakeEngines` / `offeredVideoRemakeChoices`
   * (cast-swap-engines.ts). Absent or null = never saved (offered nowhere).
   */
  video_remake_offer?: VideoRemakeOffer | null
  /** Which engines and choices Nodaro Tools shows, per environment (video-remake-tools-shown.ts). Never what a run may name. */
  video_remake_tools_shown?: VideoRemakeToolsShown | null
  /**
   * Video Remake's Flex prompt wording per engine
   * (nodaro-motion-prompt-wording.ts), for direct runs: the engines an admin
   * put on the new wording. null = never saved (the current wording). Each
   * engine's wording is validated on its own; an invalid one is dropped.
   */
  nodaro_motion_prompt_wording: NodaroMotionPromptWording | null
  /**
   * Video Remake's style-only setting per engine (nodaro-motion-style-only.ts),
   * for direct style-only runs: each engine's path and engine-prompt step where
   * an admin changed them. null = never saved (the original path, the template).
   * Each engine's entry is validated on its own; an invalid one is dropped.
   */
  nodaro_motion_style_only: NodaroMotionStyleOnly | null
  /**
   * Video Remake's setting for a Precise run with an art style per engine
   * (nodaro-motion-precise-art-style.ts): each engine's opener where an admin
   * changed it. null = never saved ("restyle"). Each engine's entry is
   * validated on its own; an invalid one is dropped.
   */
  nodaro_motion_precise_art_style: NodaroMotionPreciseArtStyle | null
  /**
   * Video Remake's no-person setting per engine (nodaro-motion-no-person.ts):
   * the engines an admin switched off, whose direct Precise runs with no
   * pictured person do not send the source clip. null = never saved (on for
   * every engine). Each engine's entry is validated on its own; an invalid one
   * is dropped.
   */
  nodaro_motion_no_person: NodaroMotionNoPerson | null
  /**
   * Whether a direct Nodaro Prism Precise run with an art style runs as
   * Flex, and the accounts that skip it (nodaro-motion-precise-style-route.ts).
   * null = never saved (routing on, nobody bypassed). Read field by field.
   */
  nodaro_motion_precise_style_route: NodaroMotionPreciseStyleRoute | null
  /**
   * Per output resolution, whether a direct Nodaro Prism Precise run sends its
   * take to Topaz video upscale, and at which size (cast-swap-prism-precise-upscale.ts).
   * null = never saved (every resolution at its default). Read resolution by resolution.
   */
  nodaro_motion_precise_upscale: NodaroMotionPreciseUpscale | null
  /**
   * Whether a Video Remake page shows its Advanced options (Prepare
   * references and the pre-prompt; nodaro-motion-advanced.ts): one switch for
   * the whole page. null = never saved, or not a value this app knows: hidden.
   * A page option only: no run or quote reads it.
   */
  nodaro_motion_advanced: NodaroMotionAdvanced | null
  /**
   * Video Remake's custom style (the style in the person's own words;
   * nodaro-motion-custom-style.ts): the admin's own choice of whether it is
   * offered, and the instructions and model of its two LLM steps. null = never
   * saved: the deployment's default decides whether it is offered, and the
   * engine's defaults run. Read field by field.
   */
  nodaro_motion_custom_style: NodaroMotionCustomStyle | null
  /**
   * Video Remake's roles planned from the prompt
   * (nodaro-motion-plan-roles.ts): the admin's own choice of whether it is
   * offered, and the instructions and model of its planning step. null = never
   * saved: the deployment's default decides whether it is offered, and the
   * engine's defaults run. Read field by field.
   */
  nodaro_motion_plan_roles: NodaroMotionPlanRoles | null
  /**
   * Video Remake's 3D previz clips (nodaro-motion-previz.ts): the admin's own
   * choice of whether a run may state `clipKind: "previz"`. null = never
   * saved: the deployment's default decides. Read field by field.
   */
  nodaro_motion_previz: NodaroMotionPreviz | null
  /**
   * Video Remake's shot lock per engine (nodaro-motion-shot-lock.ts): only
   * the engines whose direct runs carry the line. null = never saved: off
   * everywhere.
   */
  nodaro_motion_shot_lock: NodaroMotionShotLock | null
  /**
   * Video Remake's shot-list frame rate (nodaro-motion-shot-list-fps.ts): the
   * admin's own choice of how many frames a second the model that writes a
   * shot list is shown. null = never saved: the engine's default. Read field
   * by field.
   */
  nodaro_motion_shot_list_fps: NodaroMotionShotListFps | null
  /**
   * Video Remake's Offer Flash per engine (nodaro-motion-flash-offer.ts): only
   * the engines whose Flash choice every user may pick. null = never saved:
   * offered nowhere. (The retired flash-model test's row is read by nothing.)
   */
  nodaro_motion_flash_offer: NodaroMotionFlashOffer | null
  /** Video Remake's face grow per engine (`nodaro_motion_face_grow`, nodaro-motion-face-grow-setting.ts); null = never saved (no engine grows). */
  nodaro_motion_face_grow: NodaroMotionFaceGrow | null
  /**
   * Whether a link import without a content rights confirmation is refused
   * (lib/content-rights.ts). Off by default: the server records a
   * confirmation when one arrives and refuses nothing, until every client
   * sends one and an admin turns this on. HARD BLOCKER before turning it on:
   * a run's own download of a video link (`video-link-fetch-deps.ts`) sends
   * no confirmation yet, so every API, MCP, SDK and published-app run of a
   * Video URL node would fail with it on. That lane is a later change.
   */
  content_rights_required: boolean
  /**
   * The repeat-infringer policy (repeat-infringer-policy.ts): the measure an
   * administrator takes at each count of an account's infringements, and the
   * window they are counted over. Absent or unreadable: the default.
   */
  rights_repeat_infringer_policy: RepeatInfringerPolicy
  /** What an admin changed about provider content filters (lib/provider-safety.ts); empty = none. */
  provider_safety_overrides: Record<string, Record<string, boolean | number | string>>
  /**
   * Whether a model whose jobs keep being charged less than its provider cost is switched off
   * automatically (ee/billing/cost-shortfall-sweep.ts). Default true; off, the
   * cost-shortfall jobs are still recorded and alerted, nothing is switched off.
   */
  cost_shortfall_auto_pause_enabled: boolean
  /**
   * Whether the live reconcile sweep returns, at its attempt cap, the hold of a
   * metered text-model run whose call started and whose cost was never
   * recorded (`METERED_SWEEP_RETURN_UNKNOWN_COST_KEY`, read through
   * {@link meteredSweepReturnsUnknownCost}), and whether the cancel of such a
   * run that was already dead returns it too. Only a stored `true` is on;
   * absent, any other value, or a read that failed: off — that hold is then
   * charged whole at the cap, as before.
   */
  metered_sweep_return_unknown_cost?: boolean
  signup_grant_enabled?: boolean
  signup_grant_monthly_limit?: number
  /**
   * Which route each routable video model takes, per service
   * (video-route-policy.ts). Absent / null = never saved: every model on the
   * default route.
   */
  video_route_policy?: VideoRoutePolicy | null
  /** The routed price's correction factors (video-route-policy.ts). Absent = none (every factor 1). */
  video_route_price_factors?: VideoRoutePriceFactors
  /** What each environment's route lists, as its API published it (lib/alternate-route-prices.ts). Raw; read per environment. */
  video_route_listing?: unknown
  /**
   * The environments where the alternate route takes each switchable model and
   * task type ({@link VIDEO_ROUTE_TASK_TYPES_KEY}). Raw: read, and judged, only
   * by `videoRouteTakesTaskTypeHere` (lib/video-route-task-types.ts). Absent =
   * never saved: the route takes none of them anywhere.
   */
  video_route_task_types?: unknown
  /**
   * The environments where a routed run that failed is sent once more on the
   * default supplier ({@link VIDEO_ROUTE_RETRY_KEY}). Raw: read, and judged,
   * only by `videoRouteRetryHere` (lib/video-route-retry.ts). Absent = never
   * saved: it runs nowhere.
   */
  video_route_retry?: unknown
  /** The content check's settings for this environment (content-check-settings.ts). No row: everything off. */
  content_check_settings: ContentCheckSettings
  /** Whether a hook of any environment sharing this database was ever saved in a mode that sends answered texts (CONTENT_CHECK_REPLACEMENTS_KEY, or such a mode in any environment's row now). Absent: never. */
  content_check_replacements_applied?: boolean
}

/**
 * The app_settings row that switches on the live reconcile sweep's return of a
 * metered text-model run's hold when its call started and its cost was never
 * recorded (`lib/reconcile/sync-sweep.ts`), and the same return by the cancel
 * of a run that was already dead (`lib/cancel-dead-text-call.ts`). Off unless
 * it holds `true`. Switched by a platform operator on the admin settings page
 * (`PUT /v1/admin/settings/:key`).
 * One row for every environment that shares the database, so they all flip
 * at once. Switch it on only once the analytics lane function
 * (`analytics_run_lane`) maps `anthropic-sync-heartbeat` as it maps
 * `anthropic-sync` (migration 993): while it is on, text runs carry that kind,
 * and are otherwise filed under an unknown lane in the admin numbers.
 */
export const METERED_SWEEP_RETURN_UNKNOWN_COST_KEY = "metered_sweep_return_unknown_cost"

/**
 * The alternate route's switch per model and task type: `{ [model]: { [taskType]:
 * { environments: string[] } } }`, one row every environment on the database
 * reads, each for its own name. Kept here, not in its reader's module, so this
 * file imports nothing that imports it back.
 */
export const VIDEO_ROUTE_TASK_TYPES_KEY = "video_route_task_types"

/** The retry on the default supplier of a failed routed run: `{ environments: string[] }`, read like the row above. */
export const VIDEO_ROUTE_RETRY_KEY = "video_route_retry"

/**
 * Whether the live sweep returns a cost-unknown metered hold at its cap: the
 * {@link METERED_SWEEP_RETURN_UNKNOWN_COST_KEY} row, read through
 * {@link getAppSettings} (its kept copy, trusted while the settings version
 * it was read at is current and for 60 s at most). A read that fails — an
 * error, or a throw — is OFF, never on. Never throws.
 */
export async function meteredSweepReturnsUnknownCost(): Promise<boolean> {
  try {
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return false
    return settings.metered_sweep_return_unknown_cost === true
  } catch {
    return false
  }
}

// The settings are kept in memory so a job does not read every row each time.
// The kept copy is trusted while the app_settings version it was read at is
// still current (app-settings-version.ts: a save through ANY process moves it,
// and every process sees that within about a second), and for 60 s at most:
// the safety net, and the whole rule while the version cannot be read.
let cachedSettings: AppSettings | null = null
let cacheTimestamp = 0
let cachedVersion: number | null = null
/** How long a kept copy of the settings is trusted at most (the whole rule while the version cannot be read). */
export const APP_SETTINGS_CACHE_TTL_MS = 60_000
const CACHE_TTL_MS = APP_SETTINGS_CACHE_TTL_MS

// Stampede protection: if a refresh is in-flight, share the promise
let inflight: Promise<AppSettings> | null = null
// Moves with every invalidateSettingsCache(): a read it overtook is not kept.
let cacheGeneration = 0

export async function getAppSettings(): Promise<AppSettings> {
  // Return cached settings if still valid: inside the TTL, and no save since
  const cached = cachedSettings
  if (cached && Date.now() - cacheTimestamp < CACHE_TTL_MS && !(await appSettingsChangedSince(cachedVersion))) {
    // A save in this process while the version was checked dropped the copy.
    if (cachedSettings === cached) {
      // Confirmed current: a read in the version's own window would answer the same (content-check-settings.ts).
      noteCurrentContentCheckSettings(cached.content_check_settings)
      return cached
    }
  }

  // If another call is already refreshing, await it
  if (inflight) return inflight

  const refresh = refreshSettings()
  inflight = refresh
  try {
    return await refresh
  } finally {
    if (inflight === refresh) inflight = null
  }
}

async function refreshSettings(): Promise<AppSettings> {
  // The version BEFORE the rows: rows newer than their version only cost one
  // more read later, while rows older than it would be trusted as current.
  const version = await appSettingsVersion()
  const generation = cacheGeneration
  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value")

  if (error) {
    console.error("[getAppSettings] Error fetching settings:", error.message)
    // Return defaults on error
    const fallback: AppSettings = { ai_provider: "replicate", cost_markup_percent: 0, service_margin_percent: {}, carousel_video_autoplay: true, apps_page_video_autoplay: true, featured_app_ids: [], featured_apps_limit: 20, apps_auto_scroll_seconds: 4, nodaro_provider_prefs: null, copilot_enabled: true, copilot_default_tier: null, copilot_tier_caps: null, gallery_blocked_words: [], gallery_banned_users: [], gallery_banned_email_patterns: [], model_maker_logos: [], nodaro_motion_masking: null, nodaro_motion_prompt_parts: null, nodaro_motion_motion: null, nodaro_motion_pulse_audio: null, nodaro_motion_pulse_reference_audio: null, nodaro_motion_prism_reference_audio: null, nodaro_motion_steps: null, nodaro_motion_style: null, nodaro_motion_prompt_wording: null, nodaro_motion_style_only: null, nodaro_motion_precise_art_style: null, nodaro_motion_no_person: null, nodaro_motion_precise_style_route: null, nodaro_motion_precise_upscale: null, nodaro_motion_advanced: null, nodaro_motion_custom_style: null, nodaro_motion_plan_roles: null, nodaro_motion_previz: null, nodaro_motion_shot_lock: null, nodaro_motion_shot_list_fps: null, nodaro_motion_flash_offer: null, nodaro_motion_face_grow: null, content_rights_required: false, rights_repeat_infringer_policy: DEFAULT_REPEAT_INFRINGER_POLICY, provider_safety_overrides: {}, cost_shortfall_auto_pause_enabled: true, content_check_settings: defaultContentCheckSettings() }
    markSettingsReadFailed(fallback)
    return fallback
  }

  const settings: AppSettings = {
    ai_provider: "replicate",
    cost_markup_percent: 0,
    service_margin_percent: {},
    carousel_video_autoplay: true,
    apps_page_video_autoplay: true,
    featured_app_ids: [],
    featured_apps_limit: 20,
    apps_auto_scroll_seconds: 4,
    nodaro_provider_prefs: null,
    copilot_enabled: true,
    copilot_default_tier: null,
    copilot_tier_caps: null,
    gallery_blocked_words: [],
    gallery_banned_users: [],
    gallery_banned_email_patterns: [],
    model_maker_logos: [],
    nodaro_motion_masking: null,
    nodaro_motion_prompt_parts: null,
    nodaro_motion_motion: null,
    nodaro_motion_pulse_audio: null,
    nodaro_motion_pulse_reference_audio: null,
    nodaro_motion_prism_reference_audio: null,
    nodaro_motion_steps: null,
    nodaro_motion_style: null,
    nodaro_motion_prompt_wording: null,
    nodaro_motion_style_only: null,
    nodaro_motion_precise_art_style: null,
    nodaro_motion_no_person: null,
    nodaro_motion_precise_style_route: null,
    nodaro_motion_precise_upscale: null,
    nodaro_motion_advanced: null,
    nodaro_motion_custom_style: null,
    nodaro_motion_plan_roles: null,
    nodaro_motion_previz: null,
    nodaro_motion_shot_lock: null,
    nodaro_motion_shot_list_fps: null,
    nodaro_motion_flash_offer: null,
    nodaro_motion_face_grow: null,
    content_rights_required: false,
    rights_repeat_infringer_policy: DEFAULT_REPEAT_INFRINGER_POLICY,
    provider_safety_overrides: {},
    cost_shortfall_auto_pause_enabled: true,
    content_check_settings: defaultContentCheckSettings(),
  }

  for (const row of data ?? []) {
    if (row.key === "content_rights_required" && typeof row.value === "boolean") {
      settings.content_rights_required = row.value
      continue
    }
    if (row.key === REPEAT_INFRINGER_POLICY_KEY) {
      settings.rights_repeat_infringer_policy = parseRepeatInfringerPolicy(row.value)
      continue
    }
    if (row.key === PROVIDER_SAFETY_OVERRIDES_KEY) {
      settings.provider_safety_overrides = parseProviderSafetyOverrides(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_MASKING_KEY) {
      settings.nodaro_motion_masking = parseNodaroMotionMasking(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_MOTION_KEY) {
      settings.nodaro_motion_motion = parseNodaroMotionMotion(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PULSE_AUDIO_KEY) {
      settings.nodaro_motion_pulse_audio = parseNodaroMotionPulseAudio(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_STYLE_KEY) {
      settings.nodaro_motion_style = parseNodaroMotionStyle(row.value)
      continue
    }
    if (row.key === VIDEO_REMAKE_DEFAULTS_KEY) {
      settings.video_remake_defaults = parseVideoRemakeDefaults(row.value)
      continue
    }
    const startKey: unknown = row.key
    if (startKey === START_KEYS.browser || startKey === START_KEYS.api || startKey === START_KEYS.mcp) {
      settings[startKey] = parseVideoRemakeFormStart(row.value)
      continue
    }
    if (row.key === VIDEO_REMAKE_OFFER_KEY) {
      settings.video_remake_offer = parseVideoRemakeOffer(row.value)
      continue
    }
    if (row.key === VIDEO_REMAKE_TOOLS_SHOWN_KEY) {
      settings.video_remake_tools_shown = parseVideoRemakeToolsShown(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PROMPT_WORDING_KEY) {
      settings.nodaro_motion_prompt_wording = parseNodaroMotionPromptWording(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_STYLE_ONLY_KEY) {
      settings.nodaro_motion_style_only = parseNodaroMotionStyleOnly(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PRECISE_ART_STYLE_KEY) {
      settings.nodaro_motion_precise_art_style = parseNodaroMotionPreciseArtStyle(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_NO_PERSON_KEY) {
      settings.nodaro_motion_no_person = parseNodaroMotionNoPerson(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PRECISE_STYLE_ROUTE_KEY) {
      settings.nodaro_motion_precise_style_route = parseNodaroMotionPreciseStyleRoute(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PRECISE_UPSCALE_KEY) {
      settings.nodaro_motion_precise_upscale = parseNodaroMotionPreciseUpscale(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_ADVANCED_KEY) {
      settings.nodaro_motion_advanced = parseNodaroMotionAdvanced(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_CUSTOM_STYLE_KEY) {
      settings.nodaro_motion_custom_style = parseNodaroMotionCustomStyle(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PLAN_ROLES_KEY) {
      settings.nodaro_motion_plan_roles = parseNodaroMotionPlanRoles(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PREVIZ_KEY) {
      settings.nodaro_motion_previz = parseNodaroMotionPreviz(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_SHOT_LOCK_KEY) {
      settings.nodaro_motion_shot_lock = parseNodaroMotionShotLock(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_SHOT_LIST_FPS_KEY) {
      settings.nodaro_motion_shot_list_fps = parseNodaroMotionShotListFps(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_FLASH_OFFER_KEY) {
      settings.nodaro_motion_flash_offer = parseNodaroMotionFlashOffer(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_FACE_GROW_KEY) {
      settings.nodaro_motion_face_grow = parseNodaroMotionFaceGrow(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_STEPS_KEY) {
      settings.nodaro_motion_steps = parseNodaroMotionSteps(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PULSE_REFERENCE_AUDIO_KEY) {
      settings.nodaro_motion_pulse_reference_audio = parseNodaroMotionPulseReferenceAudio(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PRISM_REFERENCE_AUDIO_KEY) {
      settings.nodaro_motion_prism_reference_audio = parseNodaroMotionPrismReferenceAudio(row.value)
      continue
    }
    if (row.key === NODARO_MOTION_PROMPT_PARTS_KEY) {
      settings.nodaro_motion_prompt_parts = parseNodaroMotionPromptParts(row.value)
      continue
    }
    if (row.key === MODEL_MAKER_LOGOS_KEY) {
      settings.model_maker_logos = parseModelMakerLogos(row.value)
      continue
    }
    if (row.key === GALLERY_BLOCKED_WORDS_KEY) {
      settings.gallery_blocked_words = parseGalleryWordEntries(row.value)
      continue
    }
    if (row.key === GALLERY_BANNED_EMAIL_PATTERNS_KEY) {
      settings.gallery_banned_email_patterns = parseGalleryEmailPatterns(row.value)
      continue
    }
    if (row.key === GALLERY_BANNED_USERS_KEY) {
      settings.gallery_banned_users = parseGalleryBannedUsers(row.value)
      continue
    }
    if (row.key === videoRoutePolicyKey()) {
      settings.video_route_policy = parseVideoRoutePolicy(row.value)
      continue
    }
    if (isContentCheckSettingsKey(row.key)) {
      // This environment's row is its settings; any environment's row that puts a hook in a mode
      // that sends answered texts counts as the database's mark too (one written without it).
      const stored = parseContentCheckSettings(row.value)
      if (row.key === contentCheckSettingsKey()) settings.content_check_settings = stored
      if (contentCheckSettingsApplyReplacement(stored)) settings.content_check_replacements_applied = true
      continue
    }
    if (row.key === CONTENT_CHECK_REPLACEMENTS_KEY) {
      if (row.value === true) settings.content_check_replacements_applied = true
      continue
    }
    if (row.key === "video_route_listing") {
      settings.video_route_listing = row.value
      continue
    }
    if (row.key === VIDEO_ROUTE_TASK_TYPES_KEY) {
      settings.video_route_task_types = row.value
      continue
    }
    if (row.key === VIDEO_ROUTE_RETRY_KEY) {
      settings.video_route_retry = row.value
      continue
    }
    if (row.key === videoRoutePriceFactorsKey()) {
      settings.video_route_price_factors = parseVideoRoutePriceFactors(row.value)
      continue
    }
    if (row.key === "signup_grant_monthly_limit") {
      if (row.value !== "unlimited") {
        settings.signup_grant_monthly_limit = Number.isSafeInteger(row.value) && row.value >= 0 ? row.value : 0
      }
      continue
    }
    if (row.key === "signup_grant_enabled") {
      settings.signup_grant_enabled = row.value === true
      continue
    }
    if (row.key === METERED_SWEEP_RETURN_UNKNOWN_COST_KEY) {
      settings.metered_sweep_return_unknown_cost = row.value === true
      continue
    }
    if (row.key === "cost_shortfall_auto_pause_enabled" && typeof row.value === "boolean") {
      settings.cost_shortfall_auto_pause_enabled = row.value
      continue
    }
    if (row.key === "copilot_enabled" && typeof row.value === "boolean") {
      settings.copilot_enabled = row.value
      continue
    }
    if (row.key === "copilot_default_tier" && typeof row.value === "string") {
      settings.copilot_default_tier = row.value
      continue
    }
    if (row.key === "copilot_tier_caps" && row.value && typeof row.value === "object" && !Array.isArray(row.value)) {
      settings.copilot_tier_caps = row.value as Record<string, unknown>
      continue
    }
    if (row.key === "ai_provider" && typeof row.value === "string") {
      settings.ai_provider = row.value as "replicate" | "kie"
    } else if (row.key === "cost_markup_percent" && typeof row.value === "number") {
      settings.cost_markup_percent = row.value
    } else if (row.key === "service_margin_percent" && row.value && typeof row.value === "object" && !Array.isArray(row.value)) {
      const margins: Record<string, number> = {}
      for (const [prefix, pct] of Object.entries(row.value as Record<string, unknown>)) {
        if (prefix.length > 0 && typeof pct === "number" && Number.isFinite(pct) && pct >= 0 && pct <= 500) {
          margins[prefix] = pct
        }
      }
      settings.service_margin_percent = margins
    } else if (row.key === "carousel_video_autoplay" && typeof row.value === "boolean") {
      settings.carousel_video_autoplay = row.value
    } else if (row.key === "apps_page_video_autoplay" && typeof row.value === "boolean") {
      settings.apps_page_video_autoplay = row.value
    } else if (row.key === "featured_app_ids" && Array.isArray(row.value)) {
      settings.featured_app_ids = row.value as string[]
    } else if (row.key === "featured_apps_limit" && typeof row.value === "number") {
      settings.featured_apps_limit = row.value
    } else if (row.key === "apps_auto_scroll_seconds" && typeof row.value === "number") {
      settings.apps_auto_scroll_seconds = row.value
    } else if (row.key === "nodaro_provider_prefs" && row.value && typeof row.value === "object" && !Array.isArray(row.value)) {
      const v = row.value as { scope?: unknown; precedence?: unknown }
      if (
        (v.scope === "all" || v.scope === "exclusives") &&
        (v.precedence === "nodaro" || v.precedence === "local")
      ) {
        settings.nodaro_provider_prefs = { scope: v.scope, precedence: v.precedence }
      }
    }
  }

  // Update cache — unless this process saved a setting while the rows were
  // being read (they may predate the save): then they serve this call only.
  if (generation === cacheGeneration) {
    cachedSettings = settings
    cacheTimestamp = Date.now()
    cachedVersion = version
    noteCurrentContentCheckSettings(settings.content_check_settings)
  }

  return settings
}

/**
 * Calculate display cost with markup applied
 * @param providerCost - The raw cost from the API response
 * @param markupPercent - The markup percentage (e.g., 20 for a 20% markup; default 0)
 * @returns The display cost with markup applied
 */
export function calculateDisplayCost(providerCost: number, markupPercent: number): number {
  return providerCost * (1 + markupPercent / 100)
}

/**
 * Invalidate this process's settings cache (call after updating settings).
 * The next read on this process reads the rows at once, and every other
 * app_settings cache here checks the version at once. Other processes need
 * nothing from this: the database moved the version with the write.
 */
export function invalidateSettingsCache(): void {
  cacheGeneration += 1
  cachedSettings = null
  cacheTimestamp = 0
  cachedVersion = null
  inflight = null
  forgetAppSettingsVersion()
  forgetCurrentContentCheckSettings()
}

/**
 * Persist the nodaro.ai routing prefs (4b). Lives here — not in the route —
 * because app_settings is instance-global config that genuinely requires the
 * service-role client, and lib/ is the sanctioned home for those writes
 * (routes are tenant-scope linted). Invalidates this process's settings
 * cache; the others see the write through the app_settings version.
 */
export async function saveNodaroProviderPrefs(prefs: NodaroProviderPrefs): Promise<void> {
  const { error } = await supabase
    .from("app_settings")
    .upsert({ key: "nodaro_provider_prefs", value: prefs }, { onConflict: "key" })
  if (error) throw new Error(error.message)
  invalidateSettingsCache()
}
