import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

/**
 * The sign-in page is the funnel's "a sign-in was offered" step on the app
 * itself (Cloud only): once per mount, for a visitor known to be signed out,
 * and only once the page is shown.
 */

const sendSiteStep = vi.hoisted(() => vi.fn())
vi.mock("@/ee/lib/site-step", () => ({ sendSiteStep }))
const edition = vi.hoisted(() => ({ credits: true, cloud: true }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  isCloud: () => edition.cloud,
  hasCredits: () => edition.credits,
}))
const account = vi.hoisted(() => ({
  user: null as { id: string } | null,
  loading: false,
  google: vi.fn(async () => {}),
  email: vi.fn(async (_email: string, _password: string) => {}),
}))
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: account.user, loading: account.loading, signInWithGoogle: account.google, signInWithEmail: account.email }),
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
  edition.cloud = true
  account.user = null
  account.loading = false
  account.google = vi.fn(async () => {})
  account.email = vi.fn(async () => {})
  prerender.held = []
  prerender.prerendering = false
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ providers: [] }) }) as Response))
})
afterEach(() => vi.unstubAllGlobals())

const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function page(at = "/login") {
  return (
    <QueryClientProvider client={queries}>
      <MemoryRouter initialEntries={[at]}>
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
    const shown = () => sendSiteStep.mock.calls.filter(([step]) => step.mark === "signin_shown")
    await waitFor(() => expect(shown()).toHaveLength(2))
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

/**
 * What followed the offer: a try (with the way), an error (with its kind), or
 * the page left with no try. Each is one count with no identifier.
 */
describe("login page — what followed the sign-in offer", () => {
  const sent = () => sendSiteStep.mock.calls.map(([step]) => `${step.mark}:${step.reason}`)
  const shown = () => waitFor(() => expect(sent()).toContain("signin_shown:app-login-page"))
  const fill = () => {
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@example.com" } })
    fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: "secret-1" } })
  }
  const submit = () => fireEvent.submit(document.querySelector("form")!)

  it("counts a Google press as a try, and nothing more when it goes through", async () => {
    render(page())
    await shown()
    fireEvent.click(screen.getByRole("button", { name: /google/i }))
    await waitFor(() => expect(sent()).toContain("signin_tried:google"))
    await settle()
    expect(sent().filter((s) => s.startsWith("signin_error"))).toEqual([])
  })

  it("counts a refused password as a try and an error", async () => {
    account.email = vi.fn(async () => {
      throw Object.assign(new Error("Invalid login credentials"), { code: "invalid_credentials" })
    })
    // The address and password form is the one a deployment with its own accounts shows.
    edition.cloud = false
    render(page())
    await shown()
    fill()
    submit()
    await waitFor(() => expect(sent()).toContain("signin_error:wrong-password"))
    expect(sent()).toContain("signin_tried:password")
  })

  it("names the kind of error: no connection", async () => {
    account.email = vi.fn(async () => {
      throw new TypeError("Failed to fetch")
    })
    edition.cloud = false
    render(page())
    await shown()
    fill()
    submit()
    await waitFor(() => expect(sent()).toContain("signin_error:network"))
  })

  it("counts a Google sign-in that could not start as the provider's refusal", async () => {
    account.google = vi.fn(async () => {
      throw new Error("provider said no")
    })
    render(page())
    await shown()
    fireEvent.click(screen.getByRole("button", { name: /google/i }))
    await waitFor(() => expect(sent()).toContain("signin_error:provider-refused"))
    expect(sent()).toContain("signin_tried:google")
  })

  it("counts a return from a refused sign-in of a blocked account as an error", async () => {
    render(page("/login?blocked=1"))
    await waitFor(() => expect(sent()).toContain("signin_error:blocked"))
  })

  it("counts the page left with no try, once, and not after a try", async () => {
    const view = render(page())
    await shown()
    window.dispatchEvent(new Event("pagehide"))
    await waitFor(() => expect(sent()).toContain("signin_closed:app-login-page"))
    view.unmount()
    await settle()
    expect(sent().filter((s) => s.startsWith("signin_closed"))).toHaveLength(1)

    sendSiteStep.mockClear()
    const again = render(page())
    await shown()
    fireEvent.click(screen.getByRole("button", { name: /google/i }))
    await waitFor(() => expect(sent()).toContain("signin_tried:google"))
    again.unmount()
    await settle()
    expect(sent().filter((s) => s.startsWith("signin_closed"))).toEqual([])
  })

  it("counts leaving by another page of the app as left with no try", async () => {
    const view = render(page())
    await shown()
    view.unmount()
    await waitFor(() => expect(sent()).toContain("signin_closed:app-login-page"))
  })

  it("leaves the closing to the window that opened the sign-in popup", async () => {
    vi.stubGlobal("opener", {})
    const view = render(page())
    await shown()
    view.unmount()
    await settle()
    expect(sent().filter((s) => s.startsWith("signin_closed"))).toEqual([])
  })

  it("sends none of them on an edition without credits", async () => {
    edition.credits = false
    const view = render(page())
    await settle()
    fireEvent.click(screen.getByRole("button", { name: /google/i }))
    view.unmount()
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
  })
})
