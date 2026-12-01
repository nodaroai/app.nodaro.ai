import { useState, useEffect } from "react"
import { TOUCH_PHONE_QUERY } from "@/lib/phone-layout"

// The editor's phone layout: a touch screen under 900 px wide, or a phone held
// sideways at any width (lib/phone-layout.ts, decided 2026-11-30). A coarse
// pointer either way, so a desktop window resized narrow keeps the desktop editor.
export const MOBILE_QUERY = TOUCH_PHONE_QUERY

export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches,
  )

  useEffect(() => {
    const mql = window.matchMedia(MOBILE_QUERY)
    setIsMobile(mql.matches)
    function onChange(e: MediaQueryListEvent): void {
      setIsMobile(e.matches)
    }
    mql.addEventListener("change", onChange)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return isMobile
}
