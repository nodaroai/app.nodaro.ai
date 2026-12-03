import { useEffect, useState, useSyncExternalStore } from "react"
import type { PanelLang } from "@/ee/lib/admin-panels-types"
import { createPanelSession, type PanelSession, type PanelSnapshot } from "./panel-session"

/**
 * A panel page's session with its route, for as long as the page shows that
 * route (give the page a `key` per panel: a new route is a new session). A
 * language change re-asks the current view in the new language.
 */
export function usePanelSession(route: string, lang: PanelLang): PanelSnapshot & { readonly session: PanelSession } {
  const [session] = useState(() => createPanelSession(route, lang))
  useEffect(() => {
    session.start()
    return () => session.dispose()
  }, [session])
  useEffect(() => {
    session.setLanguage(lang)
  }, [session, lang])
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  return { ...snapshot, session }
}
