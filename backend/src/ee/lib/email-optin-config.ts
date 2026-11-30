import { supabase } from "../../lib/supabase.js"
import { appSettingsChangedSince, appSettingsVersion, forgetAppSettingsVersion } from "../../lib/app-settings-version.js"
import { EMAIL_OFF_DEFAULT_COUNTRIES } from "./consent-region.js"

/**
 * The countries where the "email me" box starts unticked: one `app_settings`
 * row, `welcome_email_optin_off_countries` (two-letter ISO 3166 codes), read
 * with a 60 s cache, the same shape as `signup-grant-config.ts`. It replaces
 * the built-in list (`EMAIL_OFF_DEFAULT_COUNTRIES`) so the list can change
 * without a release. No row, an empty list or a value that is not a list of
 * codes is the built-in list; a failed read keeps the last good list, and a
 * cold cache falls back to the built-in one. Never throws.
 */
export interface EmailOptInConfig {
  offCountries: readonly string[]
}

export const WELCOME_EMAIL_OFF_COUNTRIES_KEY = "welcome_email_optin_off_countries"

const DEFAULTS: EmailOptInConfig = { offCountries: EMAIL_OFF_DEFAULT_COUNTRIES }
const CACHE_TTL_MS = 60_000
const ERROR_RETRY_MS = 5_000
const MAX_COUNTRIES = 300
const CODE = /^[A-Z]{2}$/

let cached: EmailOptInConfig | null = null
let cachedAt = 0
let cachedVersion: number | null = null
let inflight: Promise<EmailOptInConfig> | null = null

function codesOf(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_COUNTRIES) return null
  const codes: string[] = []
  for (const entry of value) {
    if (typeof entry !== "string") return null
    const code = entry.trim().toUpperCase()
    if (!CODE.test(code)) return null
    codes.push(code)
  }
  return codes
}

/** The admin's list in capitals, or null when it is empty or not a list of codes (the built-in list applies). */
export function parseEmailOffCountries(value: unknown): readonly string[] | null {
  const codes = codesOf(value)
  return codes && codes.length > 0 ? codes : null
}

/**
 * The admin write's check: a list of one or more codes. Null when it passes.
 * An empty list is refused: it would read as the built-in list, never as the
 * "no country" it looks like. To go back to the built-in list, save it (the
 * settings page fills it in).
 */
export function emailOffCountriesError(value: unknown): string | null {
  const codes = codesOf(value)
  return codes && codes.length > 0
    ? null
    : `${WELCOME_EMAIL_OFF_COUNTRIES_KEY} must be a list of one to ${MAX_COUNTRIES} two-letter country codes (ISO 3166)`
}

export async function getEmailOptInConfig(): Promise<EmailOptInConfig> {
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

type Read = { ok: true; config: EmailOptInConfig } | { ok: false }

async function readRow(): Promise<Read> {
  try {
    const { data, error } = await supabase.from("app_settings").select("key, value").eq("key", WELCOME_EMAIL_OFF_COUNTRIES_KEY).maybeSingle()
    if (error) return { ok: false }
    const list = parseEmailOffCountries((data as { value?: unknown } | null)?.value)
    return { ok: true, config: list ? { offCountries: list } : DEFAULTS }
  } catch {
    return { ok: false }
  }
}

async function refresh(): Promise<EmailOptInConfig> {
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
export function invalidateEmailOptInConfigCache(): void {
  cached = null
  cachedAt = 0
  cachedVersion = null
  forgetAppSettingsVersion()
}
