import { useSyncExternalStore } from "react"
import { useLocaleStore } from "@/lib/locale-store"
import type { PanelLang } from "./admin-panels-types"

/**
 * The language plugin admin panels are shown in (the page's "עברית | English"
 * switch), remembered in this browser. Until the admin picks one it follows the
 * app's own language: Hebrew when the app is in Hebrew, English otherwise. The
 * nav's panel titles and every panel page read the same value.
 */
const STORAGE_KEY = "nodaro-admin-panel-lang"

let current: PanelLang | null = null
const listeners = new Set<() => void>()

function stored(): PanelLang | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === "he" || value === "en" ? value : null
  } catch {
    return null
  }
}

/** The language panels are shown in now. */
export function panelLanguage(): PanelLang {
  if (current === null) current = stored() ?? (useLocaleStore.getState().locale === "he" ? "he" : "en")
  return current
}

/** Switches every panel (and the nav's panel titles) to `lang`, and remembers it. */
export function setPanelLanguage(lang: PanelLang): void {
  current = lang
  try {
    window.localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    // Storage refused (a private window): the choice lasts until the page reloads.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePanelLanguage(): readonly [PanelLang, (lang: PanelLang) => void] {
  const lang = useSyncExternalStore(subscribe, panelLanguage, panelLanguage)
  return [lang, setPanelLanguage] as const
}

/** Test seam: forget the language read, so the next read asks storage again. */
export function _resetPanelLanguageForTests(): void {
  current = null
}
