import { useEffect, useState, useSyncExternalStore } from "react"
import type { PanelLang } from "@/ee/lib/admin-panels-types"
import { createPanelSession, type PanelSession, type PanelSnapshot } from "./panel-session"

/**
 * A panel page's session with its route, for as long as the page shows that
 * route (give the page a `key` per panel: a new route is a new session). It
 * opens on `firstView` where the page's address names one (read once, when
 * the session starts: give the page a `key` per view named too). A
 * language change re-asks the current view in the new language. A change
 * still waiting for its pause is sent when the page goes away: on unmount
 * (another admin page), and on `pagehide` (the tab closed or reloaded), at
 * once and best effort, as a request that outlives the page (its failure is
 * told to nobody: the page is gone).
 */
export function usePanelSession(route: string, lang: PanelLang, firstView?: string): PanelSnapshot & { readonly session: PanelSession } {
  const [session] = useState(() => createPanelSession(route, lang, undefined, firstView))
  useEffect(() => {
    session.start()
    const leave = () => session.flushOnLeave()
    window.addEventListener("pagehide", leave)
    return () => {
      window.removeEventListener("pagehide", leave)
      session.dispose()
    }
  }, [session])
  useEffect(() => {
    session.setLanguage(lang)
  }, [session, lang])
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  return { ...snapshot, session }
}
