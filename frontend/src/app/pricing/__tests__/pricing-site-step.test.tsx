import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

/**
 * The pricing page is the funnel's "pricing opened" step on the app itself
 * (Cloud only): once per mount, carrying the session so the server also notes
 * the account's own pricing step.
 */

const sendSiteStep = vi.hoisted(() => vi.fn())
vi.mock("@/ee/lib/site-step", () => ({ sendSiteStep }))
const edition = vi.hoisted(() => ({ credits: true }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => edition.credits }))
const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null, loading: false, token: "tok" as string | null }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: auth.user, loading: auth.loading }) }))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: auth.token ? { access_token: auth.token } : null } }) },
  }),
}))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: {}, isLoading: false }) }))
vi.mock("@/ee/hooks/queries/use-billing-queries", () => ({
  useSubscription: () => ({ data: undefined, isLoading: false }),
  useFirstMonthEligible: () => ({ data: undefined }),
  useChangePlanMutation: () => ({ mutateAsync: vi.fn() }),
  useBillingPlans: () => ({ data: undefined, isPending: false, isLoading: false, isFetching: false, error: null }),
  usePricingPageData: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
}))
vi.mock("@/ee/hooks/queries/use-credits-queries", () => ({ useUserCredits: () => ({ data: undefined }) }))
vi.mock("@/lib/checkout", () => ({ openStripePage: vi.fn(), startCheckout: vi.fn(), startLoadCheckout: vi.fn() }))
vi.mock("../topup-section", () => ({ TopupSection: () => null }))

import PricingPage from "../page"

const page = () => (
  <MemoryRouter initialEntries={["/pricing"]}>
    <PricingPage />
  </MemoryRouter>
)

async function settle() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  sendSiteStep.mockClear()
  edition.credits = true
  auth.user = { id: "u1" }
  auth.loading = false
  auth.token = "tok"
})

describe("pricing page — the pricing-opened step", () => {
  it("sends one pricing_open with the session per mount, through re-renders", async () => {
    const view = render(page())
    await waitFor(() => expect(sendSiteStep).toHaveBeenCalledTimes(1))
    expect(sendSiteStep).toHaveBeenCalledWith({ mark: "pricing_open", signedIn: true }, "tok")
    view.rerender(page())
    await settle()
    expect(sendSiteStep).toHaveBeenCalledTimes(1)
  })

  it("waits for the account state", async () => {
    auth.loading = true
    const view = render(page())
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
    auth.loading = false
    view.rerender(page())
    await waitFor(() => expect(sendSiteStep).toHaveBeenCalledTimes(1))
  })

  it("sends without a token when there is no session", async () => {
    auth.user = null
    auth.token = null
    render(page())
    await waitFor(() => expect(sendSiteStep).toHaveBeenCalledTimes(1))
    expect(sendSiteStep).toHaveBeenCalledWith({ mark: "pricing_open", signedIn: false }, undefined)
  })

  it("sends nothing on an edition without credits", async () => {
    edition.credits = false
    render(page())
    await settle()
    expect(sendSiteStep).not.toHaveBeenCalled()
  })
})
