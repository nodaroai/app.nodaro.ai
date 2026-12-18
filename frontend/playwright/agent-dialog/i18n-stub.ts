/**
 * `@/lib/i18n` as the browser check builds it (vite.config.ts aliases it here): the real English and Hebrew
 * dictionaries, the real number formatting and rich-text placeholders, and nothing of the app's language machinery
 * (no other language, no deployment overrides, no provider-name hiding), so the check's page reaches the dialog's own
 * code and its strings, not the whole app.
 */
import { useLocaleStore } from "@/lib/locale-store"
import { en, type MessageKey } from "@/lib/i18n/en"
import { he } from "@/lib/i18n/he"

export { formatNumber } from "@/lib/i18n/format"
export { interpolateNodes } from "@/lib/i18n/interpolate-nodes"
export type { MessageKey }

const DICTS: Readonly<Record<string, Partial<Record<MessageKey, string>>>> = { en, he }

/** `{name}` placeholders, as the app's own `t` fills them. */
function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`))
}

export function useT(): (key: MessageKey, vars?: Record<string, string | number>) => string {
  const locale = useLocaleStore((s) => s.locale)
  return (key, vars) => interpolate(DICTS[locale]?.[key] ?? en[key] ?? key, vars)
}
