import { useState, useEffect, useRef } from "react"
import { hasCredits } from "@/lib/edition"
import { useLocation, useNavigate, Outlet } from "react-router-dom"
import { Loader2 } from "lucide-react"
import { AppSidebar, MobileHeader, NAV_ITEMS } from "@/components/layout/app-sidebar"
import { usePageTitle } from "@/components/layout/page-title"
import { SkipToContent } from "@/components/layout/skip-to-content"
import { FreeGrantBannerSlot } from "@/components/layout/free-grant-banner-slot"
import { ConsentGateSlot } from "@/components/layout/consent-gate-slot"
import { WelcomeOfferPopupSlot } from "@/components/layout/welcome-offer-popup-slot"
import { SiteHeaderSlot } from "@/components/layout/site-header-slot"
import { useSharedHeaderMode, useSharedHeaderMounted } from "@/lib/shared-header"
import { SidebarProvider } from "@/components/layout/sidebar-context"
import { useLoadUserSettings } from "@/hooks/use-load-user-settings"
import { useAuth } from "@/hooks/use-auth"
import { useEmbedSessionHandoff, isEmbedded } from "@/hooks/use-embed-session-handoff"
import { useSurfaceAvailabilityLoader } from "@/hooks/use-surface-availability-loader"
import { loadScene3DProAvailability } from "@/lib/scene3d-pro-availability"
import { watchEditPlanModes } from "@/lib/edit-plan-modes"
import { getAuthHeaders } from "@/lib/api"
import { PENDING_PLAN_KEY, takePendingPlanPath } from "@/lib/plan-link"
import { whenActivated } from "@/lib/prerender"
import { isEditorPath, isPricingPath, loginPathFor } from "./dashboard-paths"
import { GuestPricingShell } from "./guest-pricing-shell"
import { surfacePublicPricing } from "@/lib/surface-selectors"

export default function DashboardLayout() {
  const { user, loading: authLoading } = useAuth()
  const userId = user?.id
  const location = useLocation()
  const navigate = useNavigate()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // When embedded (e.g. studio.nodaro.ai's pricing iframe), a trusted parent
  // hands us the Supabase session via postMessage — hold the login redirect
  // while that's in flight instead of flashing /login.
  const { awaitingHandoff } = useEmbedSessionHandoff()

  // Load user prompt templates into workflow store on app init
  useLoadUserSettings()

  // Check if we're in the editor - sidebar starts collapsed but can be expanded
  const isEditor = isEditorPath(location.pathname)

  // When this app is rendered inside a cross-origin iframe (e.g. studio.nodaro.ai
  // embeds /billing or /pricing as a chromeless modal), drop the app chrome
  // (sidebar + mobile header) so only the page content shows. The session is
  // still adopted via useEmbedSessionHandoff above, so auth-gated pages work.
  const embedded = isEmbedded()

  // Redirect unauthenticated users to login (unless an embed session handoff
  // is still pending — see useEmbedSessionHandoff). A link opened signed out
  // comes back after sign-in; a session that ends mid-use does not (see
  // loginPathFor).
  const guestPricing = !embedded && !authLoading && !user && !awaitingHandoff && isPricingPath(location.pathname) && surfacePublicPricing()
  const wasSignedIn = useRef(false)
  useEffect(() => {
    if (user) wasSignedIn.current = true
  }, [user])
  useEffect(() => {
    if (!authLoading && !user && !awaitingHandoff && !guestPricing) {
      // Once the page is shown (lib/prerender.ts): a prerendered page must not move.
      return whenActivated(() =>
        navigate(loginPathFor(location.pathname + location.search, wasSignedIn.current), { replace: true }),
      )
    }
  }, [authLoading, user, awaitingHandoff, guestPricing, navigate, location.pathname, location.search])

  // B5: fetch the effective node/model availability once per session — the
  // admin runtime override can't ride the static /config.js profile, so the
  // picker / model-dropdown filters read this fetched set (the profile's own
  // lists are their pre-fetch fallback; the backend refuses denied types regardless).
  // The same loader every runner page outside the dashboard calls.
  useSurfaceAvailabilityLoader()

  // Engine readiness for 3D Render Pro — the picker hides the node until the
  // install answers "yes". Same authenticated, once-per-session shape as the
  // availability fetch above.
  // Keyed on WHO is signed in, never the user object: every auth event hands a
  // new object for the same account, and with a session the server had ended
  // those events came in a burst, each one asking again (about 50 refused
  // reads in 2 seconds, production 2026-12-08).
  useEffect(() => {
    if (!authLoading && userId) void loadScene3DProAvailability(getAuthHeaders)
  }, [authLoading, userId])

  // Which Edit Plan modes the server plans — the panel greys out Trailer until
  // the answer says so. Unlike the fetches above, this answer can change
  // mid-session (a connected self-host follows nodaro.ai's), so the watcher
  // also refreshes a stale answer when the window regains focus.
  useEffect(() => {
    if (authLoading || !userId) return
    return watchEditPlanModes(getAuthHeaders)
  }, [authLoading, userId])

  // After OAuth login, check for a pending plan selection and redirect to pricing.
  // Not from a prerendered page nobody has seen yet: it would spend the key.
  useEffect(() => whenActivated(() => {
    // Nothing to buy without billing — a leftover key would navigate to a
    // page this edition doesn't serve.
    if (!hasCredits()) {
      localStorage.removeItem(PENDING_PLAN_KEY)
      return
    }
    const pendingPlan = takePendingPlanPath()
    if (pendingPlan) {
      navigate(pendingPlan, { replace: true })
    }
  }), [])

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [location.pathname])

  // The shared site header replaces the sidebar's own chrome (one gate for the
  // layout, the sidebar and the editor toolbar).
  const headerMode = useSharedHeaderMode()
  const sharedHeader = headerMode !== null
  // The hosted header draws its own skip link as its first element; a second,
  // identical stop right before it helps nobody, so the app's steps aside once
  // the header has drawn (a loading or failed header keeps the app's).
  const hostedHeaderDrawn = useSharedHeaderMounted() && headerMode === "default"
  usePageTitle(location.pathname, NAV_ITEMS)

  if (guestPricing) return <GuestPricingShell><Outlet /></GuestPricingShell>

  // Show loading state while checking auth
  if (authLoading || !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const sidebar = !embedded && (
    <AppSidebar
      defaultCollapsed={isEditor}
      isMobileOpen={mobileMenuOpen}
      onMobileClose={() => setMobileMenuOpen(false)}
    />
  )
  const column = (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* The app's phone bar, on non-editor pages (and never when embedded):
          its own when no shared header draws; under the hosted header (which
          has no slot for it) the drawer button's home, without a second logo.
          A white-label header's phone rows hold the button themselves. */}
      {!isEditor && !embedded && headerMode !== "white-label" && (
        <MobileHeader onMenuClick={() => setMobileMenuOpen(true)} showLogo={headerMode === null} />
      )}
      {/* Withheld free grant → activation path. Self-hiding; cloud only. */}
      {!embedded && <FreeGrantBannerSlot />}
      {/* The editor paints its own canvas ground; every other page gets the
          ambient wash (globals.css .page-ambient) under its content. */}
      {/* The target of the skip link: focusable from script, never a Tab stop.
          Off the editor (whose phone header is the compact row, with no bar),
          its end clears the shared header's fixed phone bottom bar: the header
          publishes its height, 0 on a wide screen and without the header. */}
      <main
        id="main"
        tabIndex={-1}
        className={isEditor ? "flex-1 overflow-auto focus:outline-none" : "flex-1 overflow-auto page-ambient pb-[var(--ns-bottom-bar-h,0px)] focus:outline-none"}
      >
        <Outlet />
      </main>
    </div>
  )

  return (
    <SidebarProvider defaultCollapsed={isEditor} onOpenMobileMenu={() => setMobileMenuOpen(true)}>
      {/* First Tab stop on every signed-in page, the editor included: past the
          sidebar and header (WCAG 2.4.1). The editor's canvas takes Tab for
          Add Node only once the canvas was clicked (canvas-tab-intent.ts), so
          a keyboard user reaches this first. Focus moves by script, so the
          address gains no #main and Back is unchanged. */}
      {!hostedHeaderDrawn && <SkipToContent />}
      {sharedHeader ? (
        // The shared site header (Cloud, lib/shared-header.ts) above the
        // sidebar row; the row takes the rest of the screen.
        <div className="flex h-screen flex-col bg-background">
          <SiteHeaderSlot
            compact={isEditor}
            onOpenMenu={() => setMobileMenuOpen(true)}
            onHeaderOverlay={() => setMobileMenuOpen(false)}
            drawerOpen={mobileMenuOpen}
          />
          <div className="flex min-h-0 flex-1">
            {sidebar}
            {column}
          </div>
        </div>
      ) : (
        <div className="flex h-screen bg-background">
          {sidebar}

          {column}
        </div>
      )}
      {/* Marketing-email consent nag (Cloud-only, self-hiding, never in an embed). */}
      <ConsentGateSlot />
      {/* Welcome credits popup: once on first visit, and on a refused create (Cloud-only, self-hiding).
          Under the shared site header its own dialog owns both (one listener
          for the consent ask, never two dialogs), so the app's stays out. */}
      {!sharedHeader && <WelcomeOfferPopupSlot />}
    </SidebarProvider>
  )
}
