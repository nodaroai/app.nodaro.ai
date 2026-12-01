/**
 * The admin menu: the company's own numbers are in it where there are any, and
 * not where a deployment pays for everybody on it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

const h = vi.hoisted(() => ({ payer: false }))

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

import AdminLayout from "../admin-layout"

const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"))

const renderLayout = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/admin"]}>
        <AdminLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  )

beforeEach(() => {
  h.payer = false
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
