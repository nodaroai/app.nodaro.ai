/**
 * Per-service margin resolution.
 *
 * The global `cost_markup_percent` admin setting applies one margin to every
 * priced identifier. Some services warrant their own margin instead — the
 * admin sets those in the `service_margin_percent` setting, a map of
 * identifier-prefix → percent (e.g. `{ "some-service": 30 }`), edited in the
 * admin panel and stored in `app_settings`.
 *
 * DELIBERATELY DATA-DRIVEN: this module contains no service names and no
 * percentages — which services carry their own margin, and how much, is
 * runtime configuration living only in the database. Keep it that way.
 *
 * Semantics:
 * - A prefix matches an identifier when they are equal or the identifier
 *   continues with a `:` composite separator (`"svc"` matches `"svc"` and
 *   `"svc:10s"`, never `"svc-other"`).
 * - The LONGEST matching prefix wins, so `"svc:pro"` can carry a different
 *   margin than the broader `"svc"`.
 * - A matched margin REPLACES the global markup for that identifier (override,
 *   not stacking) — the configured number IS the service's margin.
 * - No match → the global `cost_markup_percent` applies unchanged.
 */
import type { AppSettings } from "../../lib/app-settings.js"
import { pricedAsId } from "../../lib/retired-price-id.js"

/** Settings slice this module needs; `service_margin_percent` tolerated absent
 *  (older cached shapes, partial test doubles) and treated as empty. */
type MarginSettings = Pick<AppSettings, "cost_markup_percent"> &
  Partial<Pick<AppSettings, "service_margin_percent">>

/**
 * True when `prefix` covers `identifier` on a `:` boundary. A `*` segment of
 * the prefix stands for exactly one segment of the identifier, so one key can
 * name, say, every length of a model at one resolution (`model:*:720p`).
 */
export function serviceMarginPrefixMatches(identifier: string, prefix: string): boolean {
  if (!prefix.includes("*")) return identifier === prefix || identifier.startsWith(`${prefix}:`)
  const want = prefix.split(":")
  const have = identifier.split(":")
  return have.length >= want.length && want.every((part, i) => part === "*" || part === have[i])
}

/** How specific a matching key is: more segments first, then fewer `*`. */
function specificity(prefix: string): [number, number] {
  const parts = prefix.split(":")
  return [parts.length, parts.filter((p) => p !== "*").length]
}

function moreSpecific(a: string, b: string): boolean {
  const [sa, na] = specificity(a)
  const [sb, nb] = specificity(b)
  return sa !== sb ? sa > sb : na > nb
}

/** The app setting that holds the global markup, and the key `markupInForce` names for it. */
export const GLOBAL_MARKUP_KEY = "cost_markup_percent"
/** The app setting that holds the per-service margins (identifier-prefix → percent). */
export const SERVICE_MARGIN_KEY = "service_margin_percent"
/** The highest markup an admin may save, globally or for a service. */
export const MAX_MARKUP_PERCENT = 500

/**
 * The markup in force for `modelIdentifier`, and where it is kept: the
 * most specific matching `service_margin_percent` prefix (`key` = that prefix,
 * `source: "service"`), else the global markup (`key` = `cost_markup_percent`,
 * `source: "global"`). A retired video model's id is marked up as the id it
 * runs as (`pricedAsId`), here, where every markup is decided: a quote, a
 * route's reservation (at the request's raw id) and the settle (at the usage
 * log's raw action) then agree.
 */
export function markupInForce(
  settings: MarginSettings,
  modelIdentifier: string,
): { readonly percent: number; readonly key: string; readonly source: "global" | "service" } {
  const identifier = pricedAsId(modelIdentifier)
  let matched: { prefix: string; percent: number } | null = null
  for (const [prefix, percent] of Object.entries(settings.service_margin_percent ?? {})) {
    if (!serviceMarginPrefixMatches(identifier, prefix)) continue
    // The most specific key wins (for keys with no `*`, the longest: the same order as before).
    if (!matched || moreSpecific(prefix, matched.prefix)) matched = { prefix, percent }
  }
  return matched
    ? { percent: matched.percent, key: matched.prefix, source: "service" }
    : { percent: settings.cost_markup_percent, key: GLOBAL_MARKUP_KEY, source: "global" }
}

/** The markup percent to apply for `modelIdentifier` ({@link markupInForce}'s percent). */
export function effectiveMarkupPercent(
  settings: MarginSettings,
  modelIdentifier: string,
): number {
  return markupInForce(settings, modelIdentifier).percent
}

/**
 * Why `value` cannot be saved as the markup setting `key` (the admin's own
 * rule, shared by `PUT /v1/admin/settings/:key` and `tk.adminPricing`), or null
 * when it can — and for any setting that is not a markup.
 */
export function markupSettingError(key: string, value: unknown): string | null {
  const percentOk = (pct: unknown) => typeof pct === "number" && Number.isFinite(pct) && pct >= 0 && pct <= MAX_MARKUP_PERCENT
  if (key === GLOBAL_MARKUP_KEY) {
    return typeof value === "number" && value >= 0 && value <= MAX_MARKUP_PERCENT ? null : `cost_markup_percent must be a number between 0 and ${MAX_MARKUP_PERCENT}`
  }
  if (key !== SERVICE_MARGIN_KEY) return null
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "service_margin_percent must be an object of identifier-prefix -> percent"
  return Object.entries(value).some(([prefix, pct]) => prefix.trim().length === 0 || !percentOk(pct))
    ? `each service margin needs a non-empty prefix and a percent between 0 and ${MAX_MARKUP_PERCENT}`
    : null
}

/**
 * `base` credits marked up by `percent`, rounded UP to a whole credit — THE
 * single markup-rounding formula for the whole platform.
 *
 * Integer-domain on purpose. `Math.ceil(base * (1 + percent / 100))` rounds a
 * float that IEEE-754 can land a hair ABOVE the true value (e.g. 720 × 1.10 =
 * 792.0000000000001 → ceil 793), over-charging by a full credit whenever the
 * exact product is already an integer. `ceil(base * (100 + percent) / 100)`
 * keeps the multiply in integers (72000 + 7200 = 79200, /100 = 792 → ceil 792).
 * Percent is admin-validated to [0, 500], so `percent <= 0` (and `base <= 0`)
 * are the only no-op cases.
 *
 * Reserve, guard, DAG override, per-service margin, the metered settlement, and
 * the anomaly-detector's "actual" all route through this one function, so a
 * reservation can never round differently from the settlement that trues it up
 * — a drift that would manufacture phantom credit anomalies.
 */
export function applyMarkupPercent(base: number, percent: number): number {
  return percent > 0 && base > 0 ? Math.ceil((base * (100 + percent)) / 100) : base
}

/**
 * `baseCredits` marked up ONCE at `modelIdentifier`'s effective percent — the
 * single formula a reservation and the settlement that trues it up must share.
 * `credit-guard-impl.ts` applies it to every route reservation; the DAG's
 * credit overrides and `commitJobCredits`'s count-based branch call this, so a
 * per-service margin can never be applied at reserve and forgotten at commit
 * (which would silently eat the refund a measured settlement exists to give).
 */
export function applyServiceMarkup(
  baseCredits: number,
  settings: MarginSettings,
  modelIdentifier: string,
): number {
  return applyMarkupPercent(baseCredits, effectiveMarkupPercent(settings, modelIdentifier))
}
