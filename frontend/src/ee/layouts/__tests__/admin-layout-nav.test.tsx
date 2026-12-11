/**
 * The admin menu: the company's own numbers are in it where there are any, and
 * not where a deployment pays for everybody on it; the pages of provider
 * details are in it only once the deployment is known to show them (from
 * /config.js at the first render, else from the surface), and so is the
 * provider alerts banner's request; the panels the server's plugins declare
 * come after the fixed entries.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { AdminPanelEntry } from "@/ee/lib/admin-panels-types"

const h = vi.hoisted(() => ({
  payer: false,
  hidden: false,
  surfaceLoading: false,
  panels: [] as AdminPanelEntry[],
  /** Each render of the provider alerts banner, with whether it may ask for the alerts. */
  banner: [] as boolean[],
}))

vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
  isCloud: () => true,
  isFeatureEnabled: () => true,
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u-1", email: "admin@x.test" }, isAdmin: true, loading: false, roleLoaded: true, signOut: () => undefined }) }))
// The surface only: whether the provider details are hidden is read from it, and from /config.js, by the real hooks.
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({ surface: { deploymentPayer: h.payer, ...(h.hidden ? { providerDetailsHidden: true } : {}) }, isLoading: h.surfaceLoading }),
}))
vi.mock("@/hooks/queries/use-gallery-queries", () => ({ useGalleryReportCount: () => ({ data: 0 }) }))
vi.mock("@/ee/hooks/queries/use-admin-complaints-queries", () => ({ useAdminComplaintCount: () => ({ data: 0 }) }))
vi.mock("@/ee/lib/review-api", () => ({ listHeldJobs: async () => ({ total: 0 }) }))
vi.mock("@/ee/components/admin/provider-alerts-banner", () => ({
  ProviderAlertsBanner: ({ enabled }: { enabled: boolean }) => {
    h.banner.push(enabled)
    return null
  },
}))
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }))
vi.mock(import("@/ee/lib/admin-panels-api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listAdminPanels: async () => h.panels,
}))

import AdminLayout from "../admin-layout"
import { ADMIN_PANELS_KEY } from "@/ee/hooks/queries/use-admin-panels"
import { setPanelLanguage } from "@/ee/lib/admin-panel-language"

const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"))

/**
 * The panels are in the query cache before the first paint (as the server's
 * list, which is fresh for minutes): the menu draws them at once, so no test
 * waits on a fetch to settle on a slow host.
 */
const renderLayout = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(ADMIN_PANELS_KEY, h.panels)
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/admin"]}>
        <AdminLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  h.payer = false
  h.hidden = false
  h.surfaceLoading = false
  h.panels = []
  h.banner = []
  setPanelLanguage("en")
})

/** The pages that name a provider, what it cost or the routing between providers. */
const PROVIDER_DETAIL_PAGES = [
  "/admin/video-route",
  "/admin/kie-credits",
  "/admin/credit-audit",
  "/admin/motion-price-check",
  "/admin/provider-safety",
  "/admin/credit-anomalies",
]

describe("the admin menu where the deployment hides its provider details", () => {
  it("lists every page of provider details where they are shown, with the provider alerts banner asking for its alerts", async () => {
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    expect(hrefs()).toEqual(expect.arrayContaining(PROVIDER_DETAIL_PAGES))
    expect(h.banner.length).toBeGreaterThan(0)
    expect(h.banner.every((enabled) => enabled)).toBe(true)
  })

  it("lists none of them, keeps the others, and has no provider alerts banner", async () => {
    h.hidden = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    const shown = hrefs()
    for (const page of PROVIDER_DETAIL_PAGES) expect(shown).not.toContain(page)
    expect(shown).toEqual(expect.arrayContaining(["/admin/users", "/admin/jobs", "/admin/models", "/admin/content-check", "/admin/numbers"]))
    expect(h.banner).toEqual([])
  })

  it("leaves out both the provider pages and the company's numbers where both apply", async () => {
    h.hidden = true
    h.payer = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    const shown = hrefs()
    for (const page of [...PROVIDER_DETAIL_PAGES, "/admin/numbers", "/admin/weekly"]) expect(shown).not.toContain(page)
  })

  it("asks for no provider alert until the surface has said whether they are hidden", async () => {
    h.surfaceLoading = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    expect(h.banner.length).toBeGreaterThan(0)
    expect(h.banner.some((enabled) => enabled)).toBe(false)
  })

  it("lists none of them, not even for a moment, until the surface has said whether they are hidden", async () => {
    h.surfaceLoading = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    const shown = hrefs()
    for (const page of PROVIDER_DETAIL_PAGES) expect(shown).not.toContain(page)
    expect(shown).toEqual(expect.arrayContaining(["/admin/users", "/admin/jobs", "/admin/content-check"]))
  })
})

describe("the admin menu where /config.js says whether the deployment hides its provider details", () => {
  /** /config.js as start.sh writes it at boot. */
  const WRITTEN = { apiUrl: "https://app.example.com", supabaseAnonKey: "anon" }

  afterEach(() => {
    delete window.__NODARO_RUNTIME__
  })

  it("lists none of their pages and has no provider alerts banner from the first render where it says they are hidden", async () => {
    window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
    h.surfaceLoading = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    const shown = hrefs()
    for (const page of PROVIDER_DETAIL_PAGES) expect(shown).not.toContain(page)
    expect(h.banner).toEqual([])
  })

  it("keeps them out where it says they are hidden and the surface could not be read", async () => {
    window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    for (const page of PROVIDER_DETAIL_PAGES) expect(hrefs()).not.toContain(page)
    expect(h.banner).toEqual([])
  })

  it("lists them and asks for the provider alerts from the first render where it was written without saying so", async () => {
    window.__NODARO_RUNTIME__ = WRITTEN
    h.surfaceLoading = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    expect(hrefs()).toEqual(expect.arrayContaining(PROVIDER_DETAIL_PAGES))
    expect(h.banner.length).toBeGreaterThan(0)
    expect(h.banner.every((enabled) => enabled)).toBe(true)
  })
})

describe("the admin menu", () => {
  it("has the company's numbers and the weekly summary", async () => {
    renderLayout()
    await screen.findByRole("link", { name: /Numbers/ })
    expect(hrefs()).toEqual(expect.arrayContaining(["/admin/users", "/admin/numbers", "/admin/weekly"]))
  })

  it("has the payment checks, where there are payments", async () => {
    renderLayout()
    expect(await screen.findByRole("link", { name: /Payment checks/ })).toHaveAttribute("href", "/admin/payment-checks")
  })

  it("has neither where a deployment pays for everybody", async () => {
    h.payer = true
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    expect(hrefs()).not.toContain("/admin/numbers")
    expect(hrefs()).not.toContain("/admin/weekly")
  })
})

describe("the plugin panels in the admin menu", () => {
  const PANELS: AdminPanelEntry[] = [
    { id: "first", title: { en: "First panel", he: "לוח ראשון" }, route: "/v1/admin/first" },
    { id: "second", title: { en: "Second panel" }, route: "/v1/admin/second" },
  ]

  it("appends one entry per panel the server lists, after the fixed ones", async () => {
    h.panels = PANELS
    renderLayout()
    expect(await screen.findByRole("link", { name: "First panel" })).toHaveAttribute("href", "/admin/panels/first")
    expect(screen.getByRole("link", { name: "Second panel" })).toHaveAttribute("href", "/admin/panels/second")
    expect(hrefs().slice(-2)).toEqual(["/admin/panels/first", "/admin/panels/second"])
  })

  it("titles them in the language chosen on the panel pages (English where a panel has no Hebrew title)", async () => {
    h.panels = PANELS
    setPanelLanguage("he")
    renderLayout()
    expect(await screen.findByRole("link", { name: "לוח ראשון" })).toHaveAttribute("href", "/admin/panels/first")
    expect(screen.getByRole("link", { name: "Second panel" })).toBeInTheDocument()
  })

  it("marks a panel the server lists as new with 'New' beside its title, in the panels' language, and no other", async () => {
    h.panels = [{ ...PANELS[0]!, isNew: true }, PANELS[1]!]
    renderLayout()
    const first = await screen.findByRole("link", { name: /First panel/ })
    expect(within(first).getByText("New")).toBeInTheDocument()
    expect(within(screen.getByRole("link", { name: /Second panel/ })).queryByText("New")).toBeNull()
  })

  it("says 'חדש' beside a new panel in Hebrew", async () => {
    h.panels = [{ ...PANELS[0]!, isNew: true }]
    setPanelLanguage("he")
    renderLayout()
    expect(within(await screen.findByRole("link", { name: /לוח ראשון/ })).getByText("חדש")).toBeInTheDocument()
  })

  it("has none, and no error, when the server lists none", async () => {
    renderLayout()
    await screen.findByRole("link", { name: /Users/ })
    expect(hrefs().filter((href) => href?.startsWith("/admin/panels/"))).toEqual([])
  })
})
