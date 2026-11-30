import { create } from "zustand"
import { useLocaleStore } from "@/lib/locale-store"

/**
 * The customer numbers are read in English or in Hebrew, whatever the app's own
 * language: one choice for every one of these screens, kept on this browser.
 * Until somebody chooses, it is the app's language (Hebrew, else English).
 */

export type Lang = "en" | "he"

export interface Words {
  readonly en: string
  readonly he: string
}

const STORAGE_KEY = "nodaro-admin-numbers-language"

function stored(): Lang | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === "en" || value === "he" ? value : null
  } catch {
    return null
  }
}

interface LanguageStore {
  readonly chosen: Lang | null
  readonly choose: (lang: Lang) => void
}

const useLanguageStore = create<LanguageStore>((set) => ({
  chosen: stored(),
  choose: (lang) => {
    try {
      localStorage.setItem(STORAGE_KEY, lang)
    } catch {
      // Private mode or blocked storage: the choice lasts the page's life.
    }
    set({ chosen: lang })
  },
}))

/** For tests: forgets the choice, as a browser that never chose; or as one that chose this. */
export function __forgetLanguage(chosen: Lang | null = null): void {
  useLanguageStore.setState({ chosen })
}

export interface NumbersLanguage {
  readonly lang: Lang
  readonly dir: "ltr" | "rtl"
  readonly choose: (lang: Lang) => void
  /** The words of the language shown. */
  readonly say: (words: Words) => string
}

export function useNumbersLanguage(): NumbersLanguage {
  const chosen = useLanguageStore((s) => s.chosen)
  const choose = useLanguageStore((s) => s.choose)
  const appLocale = useLocaleStore((s) => s.locale)
  const lang: Lang = chosen ?? (appLocale === "he" ? "he" : "en")
  return { lang, dir: lang === "he" ? "rtl" : "ltr", choose, say: (words) => words[lang] }
}

const NAMES: readonly { readonly lang: Lang; readonly name: string }[] = [
  { lang: "he", name: "עברית" },
  { lang: "en", name: "English" },
]

/** עברית | English. */
export function LanguageToggle() {
  const { lang, choose, say } = useNumbersLanguage()
  return (
    <div role="group" aria-label={say({ en: "Language", he: "שפה" })} className="inline-flex flex-none rounded-lg border bg-background p-0.5">
      {NAMES.map((n) => (
        <button
          key={n.lang}
          type="button"
          lang={n.lang}
          aria-pressed={lang === n.lang}
          onClick={() => choose(n.lang)}
          className={`rounded-md px-3 py-1 text-sm transition-colors ${lang === n.lang ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
        >
          {n.name}
        </button>
      ))}
    </div>
  )
}
