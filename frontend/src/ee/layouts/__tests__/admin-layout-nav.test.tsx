/**
 * The admin menu: the company's own numbers are in it where there are any, and
 * not where a deployment pays for everybody on it; the panels the server's
 * plugins declare come after the fixed entries.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { AdminPanelEntry } from "@/ee/lib/admin-panels-types"

const h = vi.hoisted(() => ({ payer: false, panels: [] as AdminPanelEntry[] }))

vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
  hasCredits: () => true,
  isCloud: () => true,
  isFeatureEnabled: () => true,
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u-1", email: "admin@x.test" }, isAdmin: true, loading: false, roleLoaded: true, signOut: () => undefined }) }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: h.payer }, isLoading: false }) }))
vi.mock("@/hooks/queries/use-gallery-queries", () => ({ useGalleryReportCount: () => ({ data: 0 }) }))
vi.mock("@/ee/hooks/queries/use-admin-complaints-queries", () => ({ useAdminComplaintCount: () => ({ data: 0 }) }))
vi.mock("@/ee/lib/review-api", () => ({ listHeldJobs: async () => ({ total: 0 }) }))
vi.mock("@/ee/components/admin/provider-alerts-banner", () => ({ ProviderAlertsBanner: () => null }))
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
  h.panels = []
  setPanelLanguage("en")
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
