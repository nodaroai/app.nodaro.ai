import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

/**
 * On Nodaro's own sites the sign-in page sits under the shared site header,
 * as every other Nodaro product's does, and says what Flow is in place of the
 * logo the header already carries. A deployment with a header of its own, or
 * none, and a sign-in pop-up keep the page as it was (its markup without the
 * header is held byte for byte by login-free-credits.test.tsx).
 */

const header = vi.hoisted(() => ({ mode: null as "default" | "white-label" | null }))
vi.mock("@/lib/shared-header", () => ({ useSharedHeaderMode: () => header.mode }))
vi.mock("@/components/layout/site-header-slot", () => ({
  SiteHeaderSlot: (props: { publicPage?: boolean }) => <div data-testid="site-header" data-public={String(props.publicPage === true)} />,
}))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  isCloud: () => true,
  hasCredits: () => false,
}))
const signInWithGoogle = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: null, loading: false, signInWithGoogle, signInWithEmail: vi.fn() }),
}))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}))
vi.mock("@/lib/surface-selectors", async (orig) => ({
  ...(await orig<typeof import("@/lib/surface-selectors")>()),
  surfaceAuthMethods: () => ["google"],
}))

import LoginPage from "../login/page"

beforeEach(() => {
  header.mode = null
  signInWithGoogle.mockClear()
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ providers: [] }) }) as Response))
})
afterEach(() => vi.unstubAllGlobals())

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/login?redirect=%2Fprojects"]}>
        <LoginPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await act(async () => {})
}

describe("the sign-in page under Nodaro's site header", () => {
  it("shows the header (as a public page), what Flow is, and one Google button", async () => {
    header.mode = "default"
    await open()
    expect(screen.getByTestId("site-header")).toHaveAttribute("data-public", "true")
    expect(screen.getByRole("heading", { level: 1, name: "Visual workflows for AI content creation" })).toBeInTheDocument()
    expect(screen.getByText("Connect models on a canvas, from prompt to final cut")).toBeInTheDocument()
    expect(screen.getByText("The leading image, video and audio models in one place")).toBeInTheDocument()
    expect(screen.getByText("Automate workflows and publish straight to your social accounts")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Get started free" })).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull()
    // No title of its own over the button: the header's sign-in window carries one.
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull()
  })

  it("its button opens the header's sign-in window, and starts no sign-in of its own", async () => {
    header.mode = "default"
    const asked: unknown[] = []
    const take = (event: Event) => {
      asked.push((event as CustomEvent).detail)
      event.preventDefault()
    }
    window.addEventListener("nodaro:open-sign-in", take)
    try {
      await open()
      fireEvent.click(screen.getByRole("button", { name: "Get started free" }))
      await act(async () => {})
      expect(asked).toEqual([{ reason: "action" }])
      expect(signInWithGoogle).not.toHaveBeenCalled()
      expect(screen.getByRole("button", { name: "Get started free" })).toBeEnabled()
    } finally {
      window.removeEventListener("nodaro:open-sign-in", take)
    }
  })

  it("a header that does not take the ask: the button goes to Google as before", async () => {
    header.mode = "default"
    await open()
    fireEvent.click(screen.getByRole("button", { name: "Get started free" }))
    await act(async () => {})
    expect(signInWithGoogle).toHaveBeenCalledTimes(1)
  })

  it("without the site header the button never asks for the window", async () => {
    const asked = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener("nodaro:open-sign-in", asked)
    try {
      await open()
      fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }))
      await act(async () => {})
      expect(asked).not.toHaveBeenCalled()
      expect(signInWithGoogle).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener("nodaro:open-sign-in", asked)
    }
  })

  it("no header: the page as it was", async () => {
    await open()
    expect(screen.queryByTestId("site-header")).toBeNull()
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument()
    expect(screen.queryByText("Connect models on a canvas, from prompt to final cut")).toBeNull()
    expect(screen.getByRole("heading", { level: 2, name: "Sign in" })).toBeInTheDocument()
  })

  it("a deployment's own header is never shown on it", async () => {
    header.mode = "white-label"
    await open()
    expect(screen.queryByTestId("site-header")).toBeNull()
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument()
  })

  it("never in a sign-in pop-up", async () => {
    header.mode = "default"
    vi.stubGlobal("opener", {})
    await open()
    expect(screen.queryByTestId("site-header")).toBeNull()
  })
})
