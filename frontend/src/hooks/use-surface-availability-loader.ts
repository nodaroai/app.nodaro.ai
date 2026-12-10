/**
 * Load this viewer's availability answer (`GET /v1/surface/availability`,
 * `loadSurfaceAvailability`) once auth has settled, and drop it on sign-out.
 *
 * Every page that prices or offers what the deployment runs calls this — the
 * dashboard (the editor) and the pages that run a workflow outside it: a
 * published app (`/app/:slug`), its embed, a shared presentation. Without the
 * answer such a page priced by the static profile alone: a Nodaro Video
 * Upscale node with no mode was quoted in Transparent on an install that
 * cannot run Transparent, while the run takes Sharp (`models.deniedModes`,
 * read by `nodaroTransparentRunsHere`). The route needs a signed-in viewer, so
 * a signed-out one is not asked (and cannot run either).
 *
 * Read again while the page stays open (the choices a model is not offered
 * right now change while it is open; the server reads them live): when the
 * window regains focus or the page is shown again (at most every
 * `SURFACE_AVAILABILITY_FOCUS_GAP_MS`), every `SURFACE_AVAILABILITY_REFRESH_MS`
 * while it is shown, and at once after a refusal for such a choice
 * (`noteRouteChoiceRefused`, lib/api.ts). The answer standing stays until the
 * new one lands.
 *
 * Light on purpose: the availability module is already in every runner's
 * bundle (the live estimate reads it), and `getAuthHeaders` is the one the
 * runners already use for their own calls.
 */
import { useEffect } from "react"
import { useAuth } from "@/hooks/use-auth"
import { getAuthHeaders } from "@/lib/api"
import { loadSurfaceAvailability, resetSurfaceAvailability } from "@/lib/surface-availability"

/** How long a page keeps an answer before it asks again while it is shown (the hidden choices
 *  of a model change while a page stays open; the server reads them live). */
export const SURFACE_AVAILABILITY_REFRESH_MS = 5 * 60_000
/** The least time between two reads a page's focus (or the timer) starts; a refusal asks at once. */
export const SURFACE_AVAILABILITY_FOCUS_GAP_MS = 30_000

export function useSurfaceAvailabilityLoader(): void {
  const { user, loading: authLoading } = useAuth()
  // Keyed on who the viewer is: the answer is per viewer (an admin's includes
  // nodes their users must not be offered), so it is dropped on sign-out and
  // on a change of account instead of lingering until — or unless — the next
  // fetch lands. Never on the user object: every auth event hands a new one
  // for the same account, and each used to ask again (a burst of events on a
  // session the server had ended asked about 50 times in 2 seconds).
  const userId = user?.id
  useEffect(() => {
    if (authLoading) return
    if (userId) void loadSurfaceAvailability(getAuthHeaders, userId)
    else resetSurfaceAvailability()
  }, [authLoading, userId])
  useEffect(() => {
    if (authLoading || !userId) return
    let readAt = Date.now()
    const readAgain = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      if (Date.now() - readAt < SURFACE_AVAILABILITY_FOCUS_GAP_MS) return
      readAt = Date.now()
      void loadSurfaceAvailability(getAuthHeaders, userId)
    }
    const onFocus = () => readAgain()
    const onVisible = () => readAgain()
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisible)
    const timer = window.setInterval(readAgain, SURFACE_AVAILABILITY_REFRESH_MS)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisible)
      window.clearInterval(timer)
    }
  }, [authLoading, userId])
}
