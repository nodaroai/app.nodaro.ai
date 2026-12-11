// UI-string i18n for the app chrome. Deliberately tiny and free of an i18n library:
// it reuses the existing locale-store (the same setting that localizes picker
// catalogs) so ONE language choice drives both. English is the canonical key
// set; every other locale is a partial map that falls back to English, then to
// the raw key.
import { useMemo } from "react"
import { useLocaleStore } from "@/lib/locale-store"
import { providerDetailsHiddenNow, providerSafeCopy, useProviderDetailsHiddenFromCache } from "@/lib/provider-details-cache"
import type { LocaleId } from "@nodaro/shared/i18n"
import { en, type MessageKey, type ChromeDict } from "./en"
import { DICTS } from "./dicts"
import { stringOverride } from "./overrides"

export {
  CHROME_COMPLETE_RATIO,
  chromeCoverage,
  isChromeComplete,
  isOfferedLocale,
  languageMenuRows,
  offeredLanguages,
} from "./offered-locales"

export { formatDate, formatDateTime, formatNumber, formatTime, uiLocale } from "./format"
export { interpolateNodes } from "./interpolate-nodes"

/** Locale ids that have a registered chrome dict (empty or not). */
export function registeredChromeLocales(): LocaleId[] {
  return Object.keys(DICTS) as LocaleId[]
}

/** Interpolate {name}-style placeholders. */
function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  )
}

export type TFunction = (key: MessageKey, vars?: Record<string, string | number>) => string

/**
 * The label of a known id — `labels` maps each id to its message key — or the
 * id itself when the table does not know it (a value from an older or newer
 * plan). Type the table as `Record<TheUnion, MessageKey>` so a new id without a
 * label fails tsc.
 */
export function labelOf<K extends string>(labels: Readonly<Record<K, MessageKey>>, id: string, t: TFunction): string {
  return Object.hasOwn(labels, id) ? t(labels[id as K]) : id
}

/**
 * The text `locale` has of its own for `key`: the deployment's override
 * (`strings.flow` in the surface profile, see ./overrides.ts), else the
 * locale's dictionary entry; undefined when it has neither, and the caller
 * falls back to English. Ask this, never `DICTS` directly, whether a locale
 * "has its own text", so an override counts wherever a translation does.
 */
export function localeText(locale: LocaleId, key: MessageKey): string | undefined {
  return stringOverride(locale, key) ?? DICTS[locale]?.[key]
}

/**
 * The message as this deployment shows it. One that hides its provider details
 * reads its copy without the hidden providers' names (lib/provider-names.ts);
 * the placeholders' values are the caller's and pass as given.
 */
function message(
  locale: LocaleId,
  key: MessageKey,
  vars: Record<string, string | number> | undefined,
  providerDetailsHidden: boolean,
): string {
  const s = localeText(locale, key) ?? stringOverride("en", key) ?? en[key] ?? key
  return interpolate(providerSafeCopy(s, providerDetailsHidden), vars)
}

/**
 * Resolve a message for a given locale (pure — for tests + non-hook callers):
 * the locale's own text, else English (the deployment's English override
 * included), else the raw key. With no overrides configured, and the provider
 * details shown, this is exactly `DICTS[locale]?.[key] ?? en[key] ?? key`.
 */
export function translate(locale: LocaleId, key: MessageKey, vars?: Record<string, string | number>): string {
  return message(locale, key, vars, providerDetailsHiddenNow())
}

/**
 * The app's translation hook. `const t = useT()` then `t("nav.projects")`.
 * Re-renders when the user switches language, and when the deployment's
 * provider-details setting arrives with the billing surface (after the first
 * paint), so no copy drawn before it keeps a name the deployment hides.
 */
export function useT(): TFunction {
  const locale = useLocaleStore((s) => s.locale)
  const providerDetailsHidden = useProviderDetailsHiddenFromCache()
  return useMemo<TFunction>(
    () => (key, vars) => message(locale, key, vars, providerDetailsHidden),
    [locale, providerDetailsHidden],
  )
}

/**
 * Non-hook translation for imperative call sites — toasts, event handlers, and
 * plain (non-component) modules like the workflow execution engine. Reads the
 * CURRENT locale from the store at call time, so it reflects the live language
 * choice; do NOT cache its result across a language switch.
 */
export function tx(key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(useLocaleStore.getState().locale, key, vars)
}

/**
 * Localized relative-time string ("just now", "3h ago") in the CURRENT locale.
 * The single source of truth for relative timestamps — do NOT reimplement it
 * per page (an English-only copy is how mixed-language rows like "נמחק 3h ago"
 * shipped). Non-hook, so it works in plain render helpers; reads the live
 * locale via tx(), so don't cache its result across a language switch.
 */
export function formatRelative(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  const min = Math.floor(ms / 60_000)
  if (min < 1) return tx("time.justNow")
  if (min < 60) return tx("time.minAgo", { n: min })
  const hr = Math.floor(min / 60)
  if (hr < 24) return tx("time.hrAgo", { n: hr })
  const d = Math.floor(hr / 24)
  if (d < 30) return tx("time.dayAgo", { n: d })
  const mo = Math.floor(d / 30)
  return tx(mo === 1 ? "time.moAgoOne" : "time.moAgo", { n: mo })
}

export type { MessageKey, ChromeDict }
