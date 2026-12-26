import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

/**
 * A plan picked on the pricing page by a visitor outlives the identity
 * provider's sign-in, the only one a deployment that opens its pricing page
 * may have: the app goes on to that plan's checkout.
 */
const signInWithOAuth = vi.hoisted(() => vi.fn(async () => ({ error: null })))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { signInWithOAuth } }) }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ signInWithGoogle: vi.fn(), signInWithEmail: vi.fn() }) }))
vi.mock("@/lib/surface-selectors", async (orig) => ({
  ...(await orig<typeof import("@/lib/surface-selectors")>()),
  surfaceAuthMethods: () => ["sso"],
  surfaceAuthSsoLabel: () => "Continue with Acme",
}))

import LoginPage from "../login/page"
import { takePendingPlanPath } from "@/lib/plan-link"

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.includes("/v1/sso/providers") ? { providers: [{ id: "acme", kind: "oidc", label: "Acme" }] } : { hasUsers: true }),
    })),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe("signing in through the identity provider after picking a plan", () => {
  it.each([
    ["/login?plan=pro&cycle=monthly", "/pricing?plan=pro&cycle=monthly"],
    ["/login", null],
  ])("from %s, the app then opens %s", async (entry, then) => {
    render(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[entry]}>
        <LoginPage />
      </MemoryRouter></QueryClientProvider>,
    )
    await userEvent.setup().click(await screen.findByRole("button", { name: "Continue with Acme" }))
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalled())
    expect(takePendingPlanPath()).toBe(then)
  })
})
