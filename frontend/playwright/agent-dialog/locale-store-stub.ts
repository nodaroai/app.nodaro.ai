/**
 * `@/lib/locale-store` as the browser check builds it (vite.config.ts aliases it here): the language is the page's
 * `lang` query, English or Hebrew, fixed for the page's life.
 */
import { create } from "zustand"

export type { LocaleId } from "@nodaro/shared/i18n"

const locale = new URLSearchParams(location.search).get("lang") === "he" ? "he" : "en"

export const useLocaleStore = create<{ readonly locale: "en" | "he" }>(() => ({ locale }))
