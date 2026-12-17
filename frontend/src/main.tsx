import "./globals.css"
// Wire i18n sidecar loaders into @nodaro/shared at startup. Must run BEFORE
// any picker that calls useLocalizedCatalog; mounted at the top of the
// entry file so the registry is populated before React mounts.
import "@/lib/i18n-bootstrap"
// The deployment's curated picker catalogs. Kicked off here, NOT awaited: first
// paint must not wait on the network (a deployment that curates nothing pays a
// ~60-byte cached GET and never blocks; one that does re-renders its pickers
// through subscribeCatalogPacks the moment the registration lands). Safety
// never depended on this — the server refuses foreign ids on every run lane.
import { bootstrapCatalogs } from "@/lib/catalog-bootstrap"
// Rendered look previews (Cloud only; a self-hosted install keeps the drawn ones).
import { bootstrapLookPreviews } from "@/lib/look-previews-bootstrap"
// Which sibling site (e.g. a community's chat) the user arrived from — read
// from the referrer before anything navigates. See lib/sibling-origin.ts.
import { rememberSiblingOrigin } from "@/lib/sibling-origin"
// A deployment that gives the app's pages a host of their own carries a
// browser's saved settings over to it, once. Inert anywhere else. See lib/storage-bridge-import.ts.
import { importLegacyStorage } from "@/lib/storage-bridge-import"
import { installRefusedSessionCheck } from "@/lib/session-auth"

rememberSiblingOrigin()

// Auto-reload on stale chunks after deployment.
// Vite fires this when any preloaded JS/CSS dep returns 404.
// Clear the flag on successful load so the next deploy can trigger a reload.
sessionStorage.removeItem("chunk-reload")
window.addEventListener("vite:preloadError", () => {
  const reloaded = sessionStorage.getItem("chunk-reload")
  if (!reloaded) {
    sessionStorage.setItem("chunk-reload", "1")
    window.location.reload()
  }
})

// Backstop: prevent browser back from exiting the app on mobile.
// Push a /projects entry at the bottom of the history stack so back
// always has somewhere to go within the app.
//
// Standalone routes are exempt: they are opened from a shared or bookmarked
// link, often by someone with no account, and rewriting the entry underneath
// them makes the address bar disagree with what is on screen — so a refresh or
// a copied link lands on /projects instead of the thing they were sent.
const STANDALONE_ROUTES = ["/present/", "/view/", "/app/", "/embed/", "/tutorials/"]
// Read all three parts BEFORE the replace below: once the entry is rewritten to
// /projects, window.location no longer carries the query or the hash, and the
// re-pushed entry silently lost them — a pasted /templates?category=… link
// opened filtered (the router had already read the original URL) with a bare
// address bar, and a reload dropped the filter.
const { pathname: path, search: landingSearch, hash: landingHash } = window.location
if (
  window.history.length <= 2 &&
  path !== "/projects" &&
  !STANDALONE_ROUTES.some((prefix) => path.startsWith(prefix))
) {
  window.history.replaceState(null, "", "/projects")
  window.history.pushState(null, "", path + landingSearch + landingHash)
}

import { StrictMode, Suspense } from "react"
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry"
import { createRoot } from "react-dom/client"
import { RouterProvider } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "@/components/theme-provider"
import { PickerUiLocaleBridge } from "@/components/picker-ui-locale-bridge"
import { AppDirectionProvider, I18nHtmlDir, applyDocumentLocale } from "@/components/i18n-html-dir"
import { BrandDocumentHead } from "@/components/brand-document-head"
import { AppToaster } from "@/components/app-toaster"
import { AccessBlockedScreen } from "@/components/access-blocked-screen"
import { AccessibilityMenuRoot } from "@/components/accessibility/accessibility-menu-root"
import { applySavedPreferences } from "@/lib/accessibility-preferences"
import { queryClient, registerWalletOfferToastArgs } from "@/lib/query-client"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { router } from "./router"

const ReactQueryDevtools = lazy(() =>
  import("@tanstack/react-query-devtools").then((m) => ({
    default: m.ReactQueryDevtools,
  }))
)

void bootstrapCatalogs()
// The query client's own failure toast tells a deployment wallet's reason and offer, like every other.
registerWalletOfferToastArgs(walletOfferToastArgs)
importLegacyStorage()
// A 401 to a plain fetch that carried the session's token is confirmed with the auth server (lib/session-auth.ts).
installRefusedSessionCheck()
bootstrapLookPreviews()
// The viewer's accessibility choices apply before the first paint (the shared
// choices on a shared-header build, this browser's elsewhere).
applySavedPreferences()
// So does the language: a right-to-left page is right-to-left from the first frame.
applyDocumentLocale()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AppDirectionProvider>
          <I18nHtmlDir />
          <BrandDocumentHead />
          <PickerUiLocaleBridge>
            <RouterProvider router={router} />
          </PickerUiLocaleBridge>
          <AppToaster />
          <AccessibilityMenuRoot router={router} />
          {/* A blocked account or network: one notice over every page. */}
          <AccessBlockedScreen />
        </AppDirectionProvider>
      </ThemeProvider>
      {import.meta.env.DEV && (
        <Suspense fallback={null}>
          <ReactQueryDevtools initialIsOpen={false} />
        </Suspense>
      )}
    </QueryClientProvider>
  </StrictMode>,
)
