import { supabase } from "../../lib/supabase.js"
import { appSettingsChangedSince, appSettingsVersion, forgetAppSettingsVersion } from "../../lib/app-settings-version.js"

/**
 * The places where the visitor steps of the Nodaro sites are not counted
 * (`POST /v1/site/step`, ee/routes/site-step.ts): one `app_settings` row,
 * `site_steps_off_countries`, a list of two-letter ISO 3166 codes, where `"*"`
 * stands for every place. Read with a 60 s cache and dropped at once on a
 * settings change, the same shape as `email-optin-config.ts`.
 *
 * A second row, `site_steps_unique_periods`, turns on the count of different
 * signed-out browsers per week and month (ee/funnel/unique.ts): `true` is on;
 * no row, or any other value, is off (the default), since that count keeps a
 * visitor's key for longer than a day and a deployment must choose it.
 *
 * No row, an empty list or a value that is not such a list counts everywhere
 * (the default). A failed read keeps the last good list; a cold cache falls
 * back to the default. Never throws.
 */
export interface SiteStepConfig {
  offCountries: readonly string[]
  /** Whether different signed-out browsers are counted per week and month. Off unless the admin turned it on. */
  uniquePeriods?: boolean
}

export const SITE_STEPS_UNIQUE_PERIODS_KEY = "site_steps_unique_periods"

export const SITE_STEPS_OFF_COUNTRIES_KEY = "site_steps_off_countries"

/** The entry that turns counting off in every place. */
export const EVERY_PLACE = "*"

const DEFAULTS: SiteStepConfig = { offCountries: [], uniquePeriods: false }
const CACHE_TTL_MS = 60_000
const ERROR_RETRY_MS = 5_000
const MAX_COUNTRIES = 300
const CODE = /^[A-Z]{2}$/

let cached: SiteStepConfig | null = null
let cachedAt = 0
let cachedVersion: number | null = null
let inflight: Promise<SiteStepConfig> | null = null

/** The list in capitals, or null when it is not a list of codes and `"*"`. An empty list is a list. */
export function parseSiteStepOffCountries(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length > MAX_COUNTRIES) return null
  const codes: string[] = []
  for (const entry of value) {
    if (typeof entry !== "string") return null
    const code = entry.trim().toUpperCase()
    if (code !== EVERY_PLACE && !CODE.test(code)) return null
    codes.push(code)
  }
  return codes
}

/**
 * The admin write's check. Null when it passes: a list of codes, `["*"]`
 * (off everywhere) or `[]` (counted everywhere, as with no row).
 */
export function siteStepOffCountriesError(value: unknown): string | null {
  return parseSiteStepOffCountries(value)
    ? null
    : `${SITE_STEPS_OFF_COUNTRIES_KEY} must be a list of up to ${MAX_COUNTRIES} two-letter country codes (ISO 3166), or ["*"] for every place`
}

/** Whether a visitor in this country is left uncounted. An unknown country is off only under `"*"`. */
export function isSiteStepOffIn(config: SiteStepConfig, country: string | null): boolean {
  if (config.offCountries.includes(EVERY_PLACE)) return true
  return country !== null && config.offCountries.includes(country)
}

export async function getSiteStepConfig(): Promise<SiteStepConfig> {
  try {
    const hit = cached
    if (hit && Date.now() - cachedAt < CACHE_TTL_MS && !(await appSettingsChangedSince(cachedVersion)) && cached === hit) return hit
    if (inflight) return await inflight
    inflight = refresh()
    try {
      return await inflight
    } finally {
      inflight = null
    }
  } catch {
    return cached ?? DEFAULTS
  }
}

type Read = { ok: true; config: SiteStepConfig } | { ok: false }

async function readRow(): Promise<Read> {
  try {
    const rowOf = (key: string) => supabase.from("app_settings").select("key, value").eq("key", key).maybeSingle()
    const [off, unique] = await Promise.all([rowOf(SITE_STEPS_OFF_COUNTRIES_KEY), rowOf(SITE_STEPS_UNIQUE_PERIODS_KEY)])
    if (off.error || unique.error) return { ok: false }
    const list = parseSiteStepOffCountries((off.data as { value?: unknown } | null)?.value)
    const uniquePeriods = (unique.data as { value?: unknown } | null)?.value === true
    return { ok: true, config: { offCountries: list ?? DEFAULTS.offCountries, uniquePeriods } }
  } catch {
    return { ok: false }
  }
}

async function refresh(): Promise<SiteStepConfig> {
  // The version before the row, so a row is never filed under a newer version than it was read at.
  const version = await appSettingsVersion()
  const read = await readRow()
  if (read.ok) {
    cached = read.config
    cachedAt = Date.now()
    cachedVersion = version
    return cached
  }
  const fallback = cached ?? DEFAULTS
  cached = fallback
  cachedAt = Date.now() - CACHE_TTL_MS + ERROR_RETRY_MS
  cachedVersion = version
  return fallback
}

/** Tests and the admin write path: forget the cached row. */
export function invalidateSiteStepConfigCache(): void {
  cached = null
  cachedAt = 0
  cachedVersion = null
  forgetAppSettingsVersion()
}
