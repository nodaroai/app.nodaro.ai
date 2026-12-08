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
import { isContentCheckSettingMode, type ContentCheckSettingMode, type ContentCheckSupplier } from "./content-check.js"

export function contentCheckSettingsKey(env = getRuntimeEnv()): string {
  return `content_check_settings:${env}`
}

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

/** Reads a stored row tolerantly: every field that does not parse is its default. */
export function parseContentCheckSettings(raw: unknown): ContentCheckSettings {
  const defaults = defaultContentCheckSettings()
  if (!isPlainObject(raw)) return defaults
  const switches = isPlainObject(raw.suppliers) ? raw.suppliers : {}
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback)
  return {
    request: isContentCheckSettingMode(raw.request) ? raw.request : defaults.request,
    result: isContentCheckSettingMode(raw.result) ? raw.result : defaults.result,
    suppliers: {
      alternateRoute: flag(switches.alternateRoute, defaults.suppliers.alternateRoute),
      fal: flag(switches.fal, defaults.suppliers.fal),
      replicate: flag(switches.replicate, defaults.suppliers.replicate),
    },
    checker: isPlainObject(raw.checker) ? { ...raw.checker } : defaults.checker,
  }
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
