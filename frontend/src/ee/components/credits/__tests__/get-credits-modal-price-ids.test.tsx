import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { PLANS_ON_SALE } from "@/ee/lib/__tests__/plans-on-sale.fixture"

/**
 * The Get Credits dialog offers what the deployment's own list sells
 * (GET /v1/billing/plans): its plans, packs and prices, and checks out only
 * the prices it names. The list is asked for only while the dialog is open: it
 * is mounted, closed, on every published app and presentation.
 */

const { mockUseBillingPlans, mockStartCheckout, mockStartLoadCheckout } = vi.hoisted(() => ({
  mockUseBillingPlans: vi.fn(),
  mockStartCheckout: vi.fn(),
  mockStartLoadCheckout: vi.fn(),
}))

vi.mock("@/lib/surface-selectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/surface-selectors")>()),
  surfaceBillingSelfServe: () => true,
}))
vi.mock("@/ee/hooks/queries/use-billing-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/hooks/queries/use-billing-queries")>()),
  useBillingPlans: (...args: unknown[]) => mockUseBillingPlans(...args),
}))
vi.mock("@/lib/checkout", () => ({ startCheckout: mockStartCheckout, startLoadCheckout: mockStartLoadCheckout }))

import { GetCreditsModal } from "../GetCreditsModal"

const UNAVAILABLE = "Purchasing isn't available right now. Try again in a moment."
const open = (tier: string) => render(<GetCreditsModal open onClose={() => {}} tier={tier} balance={0} required={10} />)
const subscribeButtons = () => screen.queryAllByRole("button", { name: "Subscribe" }) as HTMLButtonElement[]

beforeEach(() => {
  mockUseBillingPlans.mockReset()
  mockUseBillingPlans.mockReturnValue({ data: PLANS_ON_SALE, isLoading: false })
  mockStartCheckout.mockReset()
  mockStartLoadCheckout.mockReset()
})

describe("GetCreditsModal and the deployment's price list", () => {
  it("asks for the list only while it is open", () => {
    const { rerender } = render(<GetCreditsModal open={false} onClose={() => {}} tier="free" balance={0} required={10} />)
    expect(mockUseBillingPlans).toHaveBeenLastCalledWith({ when: false })
    rerender(<GetCreditsModal open onClose={() => {}} tier="free" balance={0} required={10} />)
    expect(mockUseBillingPlans).toHaveBeenLastCalledWith({ when: true })
  })

  it("offers the plans on sale, and checks out the price shown: a monthly-only plan its monthly price", async () => {
    open("free")
    expect(subscribeButtons()).toHaveLength(3)
    for (const gone of ["Basic", "Standard"]) expect(screen.queryByText(gone)).toBeNull()
    expect(screen.getByText("$19/mo")).toBeTruthy()
    fireEvent.click(subscribeButtons()[0]!)
    expect(mockStartCheckout).toHaveBeenLastCalledWith({ priceId: "price_starter_m", mode: "subscription" })
    fireEvent.click(subscribeButtons()[1]!)
    expect(mockStartCheckout).toHaveBeenLastCalledWith({ priceId: "price_pro_y", mode: "subscription" })
  })

  it("offers a subscriber of a plan no longer sold only the plans that give more", () => {
    open("standard")
    expect(screen.queryByText("Starter")).toBeNull()
    expect(subscribeButtons()).toHaveLength(2)
  })

  it("sells the packs on sale, each as a load of its price", () => {
    open("free")
    for (const gone of ["$10", "$50", "$100"]) expect(screen.queryByText(gone)).toBeNull()
    fireEvent.click(screen.getByText("$75").closest("button")!)
    expect(mockStartLoadCheckout).toHaveBeenCalledWith(75)
  })

  it("with no list, offers nothing to buy and says why", () => {
    mockUseBillingPlans.mockReturnValue({ data: undefined, isLoading: false })
    open("free")
    expect(document.body.querySelector(".animate-spin")).toBeNull()
    expect(subscribeButtons()).toHaveLength(0)
    expect(screen.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0)
  })
})
