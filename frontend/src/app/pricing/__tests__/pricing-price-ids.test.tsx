import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

/**
 * The pricing page's figures are the platform's: the pricing page's answer
 * (GET /v1/billing/pricing-page), and the plans list's (GET /v1/billing/plans)
 * at once while it is on its way, where it cannot be read or where it lists
 * no plan. Both are asked by checkout's rule: on a deployment that does not
 * sell to its users, a signed-in visitor still asks (its billing account may
 * buy); a refusal says what the server said. A plan's button, and the `?plan=`
 * checkout after sign-in, buy the price id of the answer the price shown is
 * from. Nobody is left without a button the page gave them.
 */

const session = vi.hoisted(() => ({ user: null as { id: string } | null }))
const plansState = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
const pricingState = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
const { mockUseBillingPlans, mockUsePricingPageData, mockStartCheckout, mockStartLoadCheckout, mockToastError } = vi.hoisted(() => ({
  mockUseBillingPlans: vi.fn(),
  mockUsePricingPageData: vi.fn(),
  mockStartCheckout: vi.fn(),
  mockStartLoadCheckout: vi.fn(),
  mockToastError: vi.fn(),
}))

vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: session.user, loading: false }) }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: {}, isLoading: false }) }))
vi.mock("@/ee/hooks/queries/use-billing-queries", () => ({
  useSubscription: () => ({ data: undefined, isLoading: false }),
  useFirstMonthEligible: () => ({ data: undefined }),
  useChangePlanMutation: () => ({ mutateAsync: vi.fn() }),
  useBillingPlans: (...args: unknown[]) => {
    mockUseBillingPlans(...args)
    return plansState.value
  },
  usePricingPageData: (...args: unknown[]) => {
    mockUsePricingPageData(...args)
    return pricingState.value
  },
}))
vi.mock("@/ee/hooks/queries/use-credits-queries", () => ({ useUserCredits: () => ({ data: undefined }) }))
vi.mock("@/lib/checkout", () => ({ openStripePage: vi.fn(), startCheckout: mockStartCheckout, startLoadCheckout: mockStartLoadCheckout }))
vi.mock("sonner", () => ({ toast: { error: mockToastError, success: vi.fn(), info: vi.fn() } }))

import { BillingPlansError, PricingPageUnreadableError } from "@/lib/api"
import PricingPage from "../page"
import { ANSWERED, ON_ITS_WAY, PRICING_PAGE } from "./pricing-page.fixture"

const NOT_SELLING = { surface: { billing: { costTab: "inherit" as const, sidebarCard: "inherit" as const, selfServe: false } } }
const LISTED = {
  data: [
    { id: "free", name: "Free", prices: null, signupCredits: 300, parallelism: 2, storageBytes: 1 },
    {
      id: "basic",
      name: "Basic",
      prices: {
        monthly: { amount: 12, currency: "USD", priceId: "price_TestBasicM", credits: { amount: 4500, per: "month" } },
        yearly: { amount: 120, currency: "USD", priceId: "price_TestBasicY", perMonth: 10, credits: { amount: 4500, per: "month" } },
      },
      signupCredits: null,
      parallelism: 2,
      storageBytes: 1,
    },
  ],
  topUps: [],
  topUpRange: { min: 5, max: 500, currency: "USD" },
}
const plansAnswer = (data: unknown) => ({ data, isPending: false, isLoading: false, isFetching: false, error: null })
const PLANS_NOT_ASKED = { data: undefined, isPending: true, isLoading: false, isFetching: false, error: null }
const PLANS_FAILED = { data: undefined, isPending: false, isLoading: false, isFetching: false, error: new BillingPlansError(503) }
const PAGE_NOT_ASKED = { data: undefined, isLoading: false, isFetching: false, isError: false, error: null }
const CANNOT_READ = { data: undefined, isLoading: false, isFetching: false, isError: true, error: new PricingPageUnreadableError("timeout") }
const REFUSED = new BillingPlansError(403, "self_serve_disabled", "This deployment does not sell credits to its users.")

function pricingPage(path = "/pricing") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PricingPage />
    </MemoryRouter>,
  )
}

const card = (name: string) => screen.getByText(name).parentElement as HTMLElement

beforeEach(() => {
  session.user = null
  plansState.value = plansAnswer(undefined)
  pricingState.value = ANSWERED
  for (const mock of [mockUseBillingPlans, mockUsePricingPageData, mockStartCheckout, mockStartLoadCheckout, mockToastError]) mock.mockReset()
  mockStartCheckout.mockResolvedValue(undefined)
  mockStartLoadCheckout.mockResolvedValue(undefined)
})

afterEach(() => {
  delete window.__NODARO_RUNTIME__
})

describe("who asks", () => {
  it("on a deployment that does not sell to its users, a signed-in visitor still asks (its billing account may buy), for the prices and for the figures", () => {
    window.__NODARO_RUNTIME__ = NOT_SELLING
    session.user = { id: "u1" }
    pricingPage()
    expect(mockUseBillingPlans).toHaveBeenLastCalledWith({ when: true })
    expect(mockUsePricingPageData).toHaveBeenLastCalledWith({ when: true })
  })

  it("a guest there does not ask, and is asked to sign in where the cards are, with a way to load credits, never told purchasing is unavailable", () => {
    window.__NODARO_RUNTIME__ = NOT_SELLING
    plansState.value = PLANS_NOT_ASKED
    pricingState.value = PAGE_NOT_ASKED
    pricingPage()
    expect(mockUseBillingPlans).toHaveBeenLastCalledWith({ when: false })
    expect(mockUsePricingPageData).toHaveBeenLastCalledWith({ when: false })
    expect(screen.getByText("Sign in to see the plans and their prices.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Load credits" })).toBeTruthy()
    expect(screen.queryByText("Purchasing isn't available right now. Try again in a moment.")).toBeNull()
  })

  it("a refusal shows the server's own words, not a retry hint", () => {
    window.__NODARO_RUNTIME__ = NOT_SELLING
    session.user = { id: "u1" }
    plansState.value = { ...PLANS_FAILED, error: REFUSED }
    pricingState.value = { ...CANNOT_READ, error: REFUSED }
    pricingPage()
    expect(screen.getByRole("status")).toHaveTextContent("This deployment does not sell credits to its users.")
    expect(screen.queryByText("Purchasing isn't available right now. Try again in a moment.")).toBeNull()
  })
})

describe("the figures the page shows", () => {
  it("are the platform's: each plan's name, price, struck price, credits and yearly saving, and the recommended plan", () => {
    pricingPage()
    const pro = card("Pro")
    expect(within(pro).getByText("$49")).toBeTruthy()
    expect(within(pro).getByText("$59")).toBeTruthy()
    expect(within(pro).getByText("23,000")).toBeTruthy()
    expect(within(pro).getByText("$588/YR · SAVE $120")).toBeTruthy()
    expect(within(pro).getByText("● RECOMMENDED")).toBeTruthy()
    expect(screen.getAllByText("● RECOMMENDED")).toHaveLength(1)
    expect(within(card("Business")).getByText("$1,308/YR · SAVE $240")).toBeTruthy()
  })

  it("say what else a plan includes only where the platform says it", () => {
    pricingPage()
    const basic = card("Basic")
    expect(within(basic).getByText("No watermark")).toBeTruthy()
    expect(within(basic).getByText("Runs at once: 4")).toBeTruthy()
    expect(within(basic).getByText("10 GB storage")).toBeTruthy()
    expect(within(basic).getByText("All models unlocked")).toBeTruthy()
    expect(within(basic).queryByText("Private creations")).toBeNull()
    expect(within(card("Standard")).getByText("Private creations")).toBeTruthy()
  })

  it("badge only the whole months yearly billing saves on every plan (Business saves 240 of 1,548: one month)", () => {
    pricingPage()
    expect(screen.getByText("1 MONTH FREE")).toBeTruthy()
  })

  it("a plan sold billed monthly only says so under the yearly switch, and can be bought", () => {
    const [first, ...rest] = PRICING_PAGE.plans
    pricingState.value = { ...ANSWERED, data: { ...PRICING_PAGE, plans: [{ ...first!, yearly: null }, ...rest] } }
    session.user = { id: "u1" }
    pricingPage()
    const basic = card("Basic")
    expect(within(basic).getByText("$12")).toBeTruthy()
    expect(within(basic).getByText("BILLED MONTHLY")).toBeTruthy()
    fireEvent.click(within(basic).getByRole("button", { name: "Subscribe" }))
    expect(mockStartCheckout).toHaveBeenCalledWith({ priceId: first!.monthly!.priceId, mode: "subscription" })
  })

  it("follow the billing switch: monthly prices, billed monthly", () => {
    pricingPage()
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }))
    const pro = card("Pro")
    expect(within(pro).getByText("$59")).toBeTruthy()
    expect(within(pro).queryByText("$49")).toBeNull()
    expect(within(pro).getByText("BILLED MONTHLY")).toBeTruthy()
  })

  it("say how long bought credits are valid as the platform states it", () => {
    pricingPage()
    expect(screen.getByText("no subscription · valid for 90 days · used after your monthly allocation")).toBeTruthy()
    expect(screen.getByText("credits valid for 90 days")).toBeTruthy()
  })

  it("say another validity when the platform states another", () => {
    pricingState.value = { ...ANSWERED, data: { ...PRICING_PAGE, facts: { ...PRICING_PAGE.facts, packValidityDays: 365 } } }
    pricingPage()
    expect(screen.getByText("credits valid for 365 days")).toBeTruthy()
  })

  it("are the plans list's at once while the pricing page is on its way, and the full answer's once it comes", () => {
    pricingState.value = ON_ITS_WAY
    plansState.value = plansAnswer(LISTED)
    const view = pricingPage()
    const basic = card("Basic")
    expect(within(basic).getByText("$10")).toBeTruthy()
    expect(within(basic).getByRole("button", { name: "Subscribe" })).toBeEnabled()
    expect(within(basic).queryByText("No watermark")).toBeNull()
    pricingState.value = ANSWERED
    view.rerender(
      <MemoryRouter initialEntries={["/pricing"]}>
        <PricingPage />
      </MemoryRouter>,
    )
    expect(within(card("Basic")).getByText("No watermark")).toBeTruthy()
    expect(screen.getByText("Pro")).toBeTruthy()
  })

  it("are the plans list's where the pricing page cannot be read (late, or in another shape), saying nothing it does not state", () => {
    pricingState.value = CANNOT_READ
    plansState.value = plansAnswer(LISTED)
    pricingPage()
    const basic = card("Basic")
    expect(within(basic).getByText("$10")).toBeTruthy()
    expect(within(basic).getByText("$12")).toBeTruthy()
    expect(within(basic).getByText("4,500")).toBeTruthy()
    expect(within(basic).getByText("Runs at once: 2")).toBeTruthy()
    expect(within(basic).queryByText("No watermark")).toBeNull()
    expect(screen.getByText("no subscription · used after your monthly allocation")).toBeTruthy()
    expect(screen.queryByText(/valid for/)).toBeNull()
  })

  it("are the plans list's where the pricing page lists no plan; where neither does, the page says no plan is on sale", () => {
    pricingState.value = { ...ANSWERED, data: { ...PRICING_PAGE, plans: [] } }
    plansState.value = plansAnswer(LISTED)
    const view = pricingPage()
    expect(within(card("Basic")).getByText("$10")).toBeTruthy()
    view.unmount()
    plansState.value = plansAnswer({ ...LISTED, data: [] })
    pricingPage()
    expect(screen.getByRole("status")).toHaveTextContent("No plans are on sale right now.")
  })

  it("are none while both are on their way, and the page says it is loading", () => {
    pricingState.value = ON_ITS_WAY
    plansState.value = { data: undefined, isPending: true, isLoading: true, isFetching: true, error: null }
    pricingPage()
    expect(screen.getByRole("status")).toHaveTextContent("Loading…")
    expect(screen.queryByText("Basic")).toBeNull()
  })
})

describe("where neither answer can be read", () => {
  beforeEach(() => {
    pricingState.value = CANNOT_READ
    plansState.value = PLANS_FAILED
  })

  it("a signed-in visitor is told purchasing is unavailable, and can still load any amount", async () => {
    session.user = { id: "u1" }
    pricingPage()
    expect(screen.getByRole("status")).toHaveTextContent("Purchasing isn't available right now. Try again in a moment.")
    expect(screen.queryByText("Basic")).toBeNull()
    fireEvent.change(screen.getByRole("textbox", { name: "Load any whole amount" }), { target: { value: "40" } })
    fireEvent.click(screen.getByRole("button", { name: "Load credits" }))
    expect(mockStartLoadCheckout).toHaveBeenCalledWith(40)
  })

  it("a guest is asked to sign in, without promising a grant", () => {
    pricingPage()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
    expect(screen.queryByText("Try everything for free — no credit card.")).toBeNull()
    expect(screen.queryByRole("button", { name: "Start Free" })).toBeNull()
    expect(document.body.textContent).not.toMatch(/\d+ free credits/)
  })
})

describe("what a plan's button buys", () => {
  beforeEach(() => {
    session.user = { id: "u1" }
  })

  it("the price id of the pricing page's answer when its price is shown, whatever the plans list says", () => {
    plansState.value = plansAnswer(LISTED)
    pricingPage()
    fireEvent.click(within(card("Basic")).getByRole("button", { name: "Subscribe" }))
    expect(mockStartCheckout).toHaveBeenCalledWith({ priceId: "price_basic_y", mode: "subscription" })
  })

  it("the price id of the plans list when its price is shown", () => {
    pricingState.value = CANNOT_READ
    plansState.value = plansAnswer(LISTED)
    pricingPage()
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }))
    fireEvent.click(within(card("Basic")).getByRole("button", { name: "Subscribe" }))
    expect(mockStartCheckout).toHaveBeenCalledWith({ priceId: "price_TestBasicM", mode: "subscription" })
  })
})

describe("the ?plan= checkout after sign-in", () => {
  beforeEach(() => {
    session.user = { id: "u1" }
  })

  it("is not used up by a cached failure being fetched again: it opens once the answer arrives, at the price id shown", () => {
    pricingState.value = { ...CANNOT_READ, isFetching: true }
    plansState.value = { ...PLANS_FAILED, isFetching: true }
    const { rerender } = pricingPage("/pricing?plan=basic")
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockStartCheckout).not.toHaveBeenCalled()
    pricingState.value = ANSWERED
    plansState.value = plansAnswer(LISTED)
    rerender(
      <MemoryRouter initialEntries={["/pricing?plan=basic"]}>
        <PricingPage />
      </MemoryRouter>,
    )
    expect(mockStartCheckout).toHaveBeenCalledWith({ priceId: "price_basic_y", mode: "subscription" })
  })

  it("checks out the plans list's price id where the pricing page cannot be read", () => {
    pricingState.value = CANNOT_READ
    plansState.value = plansAnswer(LISTED)
    pricingPage("/pricing?plan=basic")
    expect(mockStartCheckout).toHaveBeenCalledWith({ priceId: "price_TestBasicY", mode: "subscription" })
  })

  it("opens the period the plan was picked in: a monthly price never becomes a yearly checkout", () => {
    pricingState.value = CANNOT_READ
    plansState.value = plansAnswer(LISTED)
    pricingPage("/pricing?plan=basic&cycle=monthly")
    expect(mockStartCheckout).toHaveBeenCalledTimes(1)
    expect(mockStartCheckout).toHaveBeenCalledWith({ priceId: "price_TestBasicM", mode: "subscription" })
  })

  it("a ?plan= that is no paid plan on sale opens nothing and says nothing", () => {
    plansState.value = plansAnswer(LISTED)
    pricingPage("/pricing?plan=free")
    pricingPage("/pricing?plan=enterprise")
    expect(mockStartCheckout).not.toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })
})
