import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PLANS_ON_SALE } from "@/ee/lib/__tests__/plans-on-sale.fixture"

/**
 * The billing page's two ways to load credits read the range, the packs and
 * the rate from the deployment's list, and an auto-recharge saved under an
 * earlier, smaller minimum stays as it is.
 */

const { mockLoad, mockGet, mockUpdate } = vi.hoisted(() => ({ mockLoad: vi.fn(), mockGet: vi.fn(), mockUpdate: vi.fn() }))

vi.mock("@/lib/checkout", () => ({ startLoadCheckout: mockLoad }))
vi.mock("@/ee/hooks/queries/use-billing-queries", () => ({ useBillingPlans: () => ({ data: PLANS_ON_SALE, isLoading: false }) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getAutoRecharge: mockGet,
  updateAutoRecharge: mockUpdate,
}))

import { BuyPacksSection } from "@/ee/components/billing/BuyPacksSection"
import { AutoRechargeCard } from "../AutoRechargeCard"

const saved = { enabled: true, thresholdCredits: 1000, amountUsd: 10, failureCount: 0, lastAttemptAt: null, hasSavedCard: true }

beforeEach(() => {
  vi.useFakeTimers()
  for (const mock of [mockLoad, mockGet, mockUpdate]) mock.mockReset()
  mockLoad.mockResolvedValue(undefined)
  mockUpdate.mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

describe("BuyPacksSection", () => {
  it("shows the packs on sale and loads a custom amount only inside the range", async () => {
    render(<BuyPacksSection />)
    expect(screen.getAllByRole("button").map((b) => /\$(\d+)(?!\.)/.exec(b.textContent ?? "")?.[1]).filter(Boolean)).toEqual(["25", "75", "150"])
    const field = screen.getByRole("textbox")
    const load = screen.getByRole("button", { name: "Load credits" })
    fireEvent.change(field, { target: { value: "10" } })
    expect(load).toBeDisabled()
    expect(screen.getByText("$25–$1,000, whole amounts")).toBeTruthy()
    fireEvent.change(field, { target: { value: "50" } })
    expect(screen.getByText(/16,500/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(load)
    })
    expect(mockLoad).toHaveBeenCalledWith(50)
  })
})

describe("AutoRechargeCard with a saved amount under today's minimum", () => {
  async function card() {
    mockGet.mockResolvedValue(saved)
    render(<AutoRechargeCard />)
    await act(async () => {})
    const [threshold, amount] = screen.getAllByRole("textbox")
    return { threshold: threshold!, amount: amount! }
  }
  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1000)))

  it("reads as active, with the credits it really buys, and writes nothing by itself", async () => {
    await card()
    await settle()
    expect(screen.getByText(/3,200/)).toBeTruthy()
    expect(screen.getByText(/Active/)).toBeTruthy()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it("keeps the amount when its threshold changes, and takes no other amount under the minimum", async () => {
    const { threshold, amount } = await card()
    fireEvent.change(threshold, { target: { value: "2000" } })
    await settle()
    expect(mockUpdate).toHaveBeenLastCalledWith({ enabled: true, thresholdCredits: 2000, amountUsd: 10 })
    fireEvent.change(amount, { target: { value: "20" } })
    await settle()
    expect(mockUpdate).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/\$25–\$1,000/)).toBeTruthy()
  })

  it("can always be turned off", async () => {
    const { amount } = await card()
    fireEvent.change(amount, { target: { value: "3" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("switch"))
    })
    expect(mockUpdate).toHaveBeenCalledWith({ enabled: false })
  })
})
