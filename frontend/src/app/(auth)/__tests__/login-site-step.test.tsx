import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

/**
 * The sign-in page is the funnel's "a sign-in was offered" step on the app
 * itself (Cloud only): once per mount, for a visitor known to be signed out,
 * and only once the page is shown.
 */

const sendSiteStep = vi.hoisted(() => vi.fn())
vi.mock("@/ee/lib/site-step", () => ({ sendSiteStep }))
const edition = vi.hoisted(() => ({ credits: true }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  isCloud: () => true,
  hasCredits: () => edition.credits,
}))
const account = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false }))
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: account.user, loading: account.loading, signInWithGoogle: vi.fn(), signInWithEmail: vi.fn() }),
}))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}))
const prerender = vi.hoisted(() => ({ held: [] as Array<() => void>, prerendering: false }))
vi.mock("@/lib/prerender", () => ({
  whenActivated: (run: () => void) => {
    if (!prerender.prerendering) {
      run()
      return () => {}
    }
    prerender.held.push(run)
    return () => {}
  },
}))

import LoginPage from "../login/page"

beforeEach(() => {
  sendSiteStep.mockClear()
  edition.credits = true
  account.user = null
  account.loading = false
  prerender.held = []
  prerender.prerendering = false
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ providers: [] }) }) as Response))
})
afterEach(() => vi.unstubAllGlobals())

const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function page() {
  return (
    <QueryClientProvider client={queries}>
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

async function settle() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe("login page — the sign-in-offered step", () => {
  it("sends one signin_shown with reason app-login-page per mount, through re-renders", async () => {
    const view = render(page())
    await waitFor(() => expect(sendSiteStep).toHaveBeenCalledTimes(1))
    expect(sendSiteStep).toHaveBeenCalledWith({ mark: "signin_shown", reason: "app-login-page", signedIn: false })
    view.rerender(page())
    await settle()
    expect(sendSiteStep).toHaveBeenCalledTimes(1)
    view.unmount()
    render(page())
    await waitFor(() => expect(sendSiteStep).toHaveBeenCalledTimes(2))
  })

  it("waits for the account state, and sends nothing for a signed-in visitor", async () => {
    account.loading = true
    const view = render(page())
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
    account.loading = false
    account.user = { id: "u1" }
    view.rerender(page())
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
  })

  it("sends nothing on an edition without credits", async () => {
    edition.credits = false
    render(page())
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
  })

  it("a prerendered page sends only once it is shown", async () => {
    prerender.prerendering = true
    render(page())
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
    for (const run of prerender.held) run()
    await waitFor(() => expect(sendSiteStep).toHaveBeenCalledTimes(1))
  })
})
