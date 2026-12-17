import { LANGUAGES } from "@nodaro/shared/i18n"

/** A locale id as the platform ships it ("pt-br" → "pt-BR"), or undefined. Read lazily: some suites mock the i18n entry empty. */
export function canonicalLocaleId(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined
  const lower = v.trim().toLowerCase()
  return (LANGUAGES ?? []).find((l) => l.id.toLowerCase() === lower)?.id
}
