/**
 * The content check's settings: one `app_settings` row PER ENVIRONMENT
 * (`content_check_settings:<env>`, `getRuntimeEnv()`), because staging and
 * production share one database and a save on one must never change the
 * other. Read through `getAppSettings()`, so every process sees a save within
 * about a second.
 *
 * Everything defaults to off. The platform's part is the hooks' modes, the
 * suppliers' switches and the default provider's own request mode; `checker` holds the checker's own settings, which the
 * platform reads only against the fields the checker declares
 * (`resolveCheckerSettings` in `content-check.ts`) and never interprets.
 *
 * Read field by field: a field that does not parse falls back to its default
 * on its own, so one bad value never drops the rest of the row.
 */
import { z } from "zod"
import { getRuntimeEnv } from "./runtime-env.js"
import { contentCheckModeAppliesReplacement, isContentCheckSettingMode, type ContentCheckHook, type ContentCheckSettingMode, type ContentCheckSupplier } from "./content-check.js"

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

/** The suppliers' settings, keyed as stored. */
export interface ContentCheckSupplierSwitches {
  readonly alternateRoute: boolean
  readonly fal: boolean
  readonly replicate: boolean
  /**
   * The default provider's request mode (decided 2026-12-10), its own: the
   * request hook's mode never applies to it. `off` on every deployment until
   * an admin sets it, a stored row without it included. Its results are never
   * checked, whatever the result hook's mode.
   */
  readonly kie: ContentCheckSettingMode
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
  return { request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} }
}

const modeSchema = z.custom<ContentCheckSettingMode>(isContentCheckSettingMode)

/**
 * The shape a save must have (the admin route). `kie` may be left out: a page
 * from before it existed saves without it, and the stored mode is kept
 * ({@link settingsOfSave}).
 */
export const contentCheckSettingsSchema = z.object({
  request: modeSchema,
  result: modeSchema,
  suppliers: z.object({ alternateRoute: z.boolean(), fal: z.boolean(), replicate: z.boolean(), kie: modeSchema.optional() }),
  checker: z.record(z.string(), z.unknown()),
})

/** A save as the admin route reads it. */
export type ContentCheckSettingsSave = z.infer<typeof contentCheckSettingsSchema>

/** The settings a save writes: what it asks, with the default provider's mode, when it leaves it out, kept as `stored` has it. */
export function settingsOfSave(asked: ContentCheckSettingsSave, stored: ContentCheckSettings): ContentCheckSettings {
  return { ...asked, suppliers: { ...asked.suppliers, kie: asked.suppliers.kie ?? stored.suppliers.kie } }
}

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
      // A row saved before the mode existed reads it as off; so does any value that is not a mode word
      // (a boolean form of it was never released: `true` reads off too, never a mode).
      kie: storedMode(switches.kie, defaults.suppliers.kie),
    },
    checker: isPlainObject(raw.checker) ? { ...raw.checker } : defaults.checker,
  }
}

/** Whether these settings put a hook (or the default provider's requests) in a mode that sends the checker's answered texts. */
export function contentCheckSettingsApplyReplacement(settings: ContentCheckSettings): boolean {
  return (
    contentCheckModeAppliesReplacement(settings.request) ||
    contentCheckModeAppliesReplacement(settings.result) ||
    contentCheckModeAppliesReplacement(settings.suppliers.kie)
  )
}

/**
 * The content check's settings as this process last read or confirmed them
 * (`getAppSettings`), trusted for as long as a read would answer the same
 * without asking the database again (the settings version's own window, about
 * a second): what lets a send that is off skip the check with no `await`
 * (`kieSendInert`, lib/content-check-send.ts). A save in this process forgets
 * them at once; past the window, a send reads the settings as before.
 */
let current: { readonly settings: ContentCheckSettings; readonly until: number } | null = null

/**
 * How long settings read or confirmed current are trusted: the settings
 * version's own window (`APP_SETTINGS_VERSION_MEMO_MS`, held equal by this
 * module's tests), within which a read would answer from memory anyway.
 */
export const CURRENT_CONTENT_CHECK_SETTINGS_MS = 1_000

/** Called by `getAppSettings` whenever it reads the settings or confirms its kept copy current. */
export function noteCurrentContentCheckSettings(settings: ContentCheckSettings, forMs = CURRENT_CONTENT_CHECK_SETTINGS_MS): void {
  current = { settings, until: Date.now() + forMs }
}

/** Called when this process saves a setting (`invalidateSettingsCache`). */
export function forgetCurrentContentCheckSettings(): void {
  current = null
}

/** The settings a read would answer now with no read of its own, or null when that is not known. */
export function currentContentCheckSettings(): ContentCheckSettings | null {
  return current !== null && Date.now() < current.until ? current.settings : null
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
    case "kie":
      return settings.suppliers.kie !== "off"
  }
}

/**
 * The mode `hook` runs in for `supplier` (none named: the hook's own mode).
 * The default provider's requests run in its own mode and its results never
 * run (decided 2026-12-10); every other supplier runs in the hook's mode while
 * its switch is on.
 */
export function hookModeFor(settings: ContentCheckSettings, hook: ContentCheckHook, supplier?: ContentCheckSupplier): ContentCheckSettingMode {
  if (supplier === "kie") return hook === "request" ? settings.suppliers.kie : "off"
  if (supplier !== undefined && !supplierChecked(settings, supplier)) return "off"
  return settings[hook]
}
