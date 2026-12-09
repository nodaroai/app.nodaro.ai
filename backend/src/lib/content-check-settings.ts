/**
 * The content check's settings: one `app_settings` row PER ENVIRONMENT
 * (`content_check_settings:<env>`, `getRuntimeEnv()`), because staging and
 * production share one database and a save on one must never change the
 * other. Read through `getAppSettings()`, so every process sees a save within
 * about a second.
 *
 * Everything defaults to off. The platform's part is the hooks' modes and the
 * suppliers' switches; `checker` holds the checker's own settings, which the
 * platform reads only against the fields the checker declares
 * (`resolveCheckerSettings` in `content-check.ts`) and never interprets.
 *
 * Read field by field: a field that does not parse falls back to its default
 * on its own, so one bad value never drops the rest of the row.
 */
import { z } from "zod"
import { getRuntimeEnv } from "./runtime-env.js"
import { contentCheckModeAppliesReplacement, isContentCheckSettingMode, type ContentCheckSettingMode, type ContentCheckSupplier } from "./content-check.js"

const SETTINGS_KEY_PREFIX = "content_check_settings:"

export function contentCheckSettingsKey(env = getRuntimeEnv()): string {
  return `${SETTINGS_KEY_PREFIX}${env}`
}

/** Whether `key` names the content check's settings row of some environment (this one or another sharing the database). */
export function isContentCheckSettingsKey(key: unknown): boolean {
  return typeof key === "string" && key.startsWith(SETTINGS_KEY_PREFIX)
}

/**
 * One row for the whole database (every environment that shares it): set to
 * `true` by the save that first puts a hook of any environment in a mode
 * that sends the checker's answered texts, and never cleared. While it is not
 * set, no request in this database went out with answered texts, so nothing
 * asks the check's record whether one did (`content-check-replaced.ts`).
 * Written only by that save (`ee/lib/content-check-admin.ts`); the generic
 * settings route refuses the key. A settings row of any environment that puts
 * a hook in such a mode counts as the mark too (`lib/app-settings.ts`): a row
 * written some other way is never read as "none sent".
 */
export const CONTENT_CHECK_REPLACEMENTS_KEY = "content_check_replacements_applied"

/** The suppliers' switches, keyed as stored. */
export interface ContentCheckSupplierSwitches {
  readonly alternateRoute: boolean
  readonly fal: boolean
  readonly replicate: boolean
}

export interface ContentCheckSettings {
  /** The request hook's mode. */
  readonly request: ContentCheckSettingMode
  /** The result hook's mode. */
  readonly result: ContentCheckSettingMode
  /** Which suppliers' runs are checked at all. */
  readonly suppliers: ContentCheckSupplierSwitches
  /** The checker's own settings, as saved. */
  readonly checker: Readonly<Record<string, unknown>>
}

/** A fresh default (everything off) each call: never a shared object a caller could change. */
export function defaultContentCheckSettings(): ContentCheckSettings {
  return { request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false }, checker: {} }
}

const modeSchema = z.custom<ContentCheckSettingMode>(isContentCheckSettingMode)

/** The shape a save must have (the admin route of a later change). */
export const contentCheckSettingsSchema = z.object({
  request: modeSchema,
  result: modeSchema,
  suppliers: z.object({ alternateRoute: z.boolean(), fal: z.boolean(), replicate: z.boolean() }),
  checker: z.record(z.string(), z.unknown()),
})

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * A stored hook mode as this build reads it: a mode it knows as itself; a
 * mode it does not know (saved by a newer build) as `record`; anything else
 * (absent, not a word) as `fallback`. A newer mode always turns a check on, so
 * a build that predates it still checks and records rather than skipping the
 * check. `record` never sends a replacement and never stops a run on a failing
 * answer, but it does stop one where every mode does: on a severe answer, and
 * on a check that cannot answer when the checker declares that such a check
 * stops the run.
 */
function storedMode(value: unknown, fallback: ContentCheckSettingMode): ContentCheckSettingMode {
  if (isContentCheckSettingMode(value)) return value
  return typeof value === "string" && /^[a-z][a-z_-]{0,39}$/.test(value) ? "record" : fallback
}

/** Reads a stored row tolerantly: every field that does not parse is its default. */
export function parseContentCheckSettings(raw: unknown): ContentCheckSettings {
  const defaults = defaultContentCheckSettings()
  if (!isPlainObject(raw)) return defaults
  const switches = isPlainObject(raw.suppliers) ? raw.suppliers : {}
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback)
  return {
    request: storedMode(raw.request, defaults.request),
    result: storedMode(raw.result, defaults.result),
    suppliers: {
      alternateRoute: flag(switches.alternateRoute, defaults.suppliers.alternateRoute),
      fal: flag(switches.fal, defaults.suppliers.fal),
      replicate: flag(switches.replicate, defaults.suppliers.replicate),
    },
    checker: isPlainObject(raw.checker) ? { ...raw.checker } : defaults.checker,
  }
}

/** Whether these settings put either hook in a mode that sends the checker's answered texts. */
export function contentCheckSettingsApplyReplacement(settings: ContentCheckSettings): boolean {
  return contentCheckModeAppliesReplacement(settings.request) || contentCheckModeAppliesReplacement(settings.result)
}

/** Whether runs to `supplier` are checked at all. */
export function supplierChecked(settings: ContentCheckSettings, supplier: ContentCheckSupplier): boolean {
  switch (supplier) {
    case "alternate-route":
      return settings.suppliers.alternateRoute
    case "fal":
      return settings.suppliers.fal
    case "replicate":
      return settings.suppliers.replicate
  }
}
