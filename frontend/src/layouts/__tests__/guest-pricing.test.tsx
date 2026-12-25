import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import { createMemoryRouter, RouterProvider } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

/** The one page a sign-in-only deployment may open to visitors: its pricing page, where its settings say so. */
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null, loading: false }) }))
vi.mock("@/hooks/use-load-user-settings", () => ({ useLoadUserSettings: () => {} }))
vi.mock("@/hooks/use-surface-availability-loader", () => ({ useSurfaceAvailabilityLoader: () => {} }))
vi.mock("@/hooks/use-embed-session-handoff", () => ({ useEmbedSessionHandoff: () => ({ awaitingHandoff: false }), isEmbedded: () => false }))

import DashboardLayout from "../dashboard-layout"

const open = async (path: string, billing: Record<string, unknown>) => {
  ;(window as unknown as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__ = {
    surface: { auth: { methods: ["sso"], ssoLabel: "Continue with Acme" }, billing: { costTab: "inherit", sidebarCard: "inherit", ...billing } },
  }
  const router = createMemoryRouter(
    [
      { element: <DashboardLayout />, children: [{ path: "/pricing", element: <p>the prices</p> }, { path: "/projects", element: <p>the projects</p> }] },
      { path: "/login", element: <p>the login page</p> },
    ],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  ;(window as unknown as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__ = undefined
})

describe("the pricing page, signed out", () => {
  it("opens where the deployment says so, with its way in and nothing else of the app", async () => {
    const router = await open("/pricing", { selfServe: true, publicPricing: true })
    expect(await screen.findByText("the prices")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Continue with Acme" }).getAttribute("href")).toBe("/login?redirect=/pricing")
    expect(screen.queryByRole("navigation")).toBeNull()
    expect(router.state.location.pathname).toBe("/pricing")
  })

  it.each([
    ["the setting is absent", "/pricing", { selfServe: true }],
    ["the deployment sells nothing to its users", "/pricing", { selfServe: false, publicPricing: true }],
    ["it is any other page", "/projects", { selfServe: true, publicPricing: true }],
  ])("sends to sign-in when %s", async (_why, path, billing) => {
    const router = await open(path, billing)
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
    expect(screen.queryByText("the prices")).toBeNull()
  })
})
