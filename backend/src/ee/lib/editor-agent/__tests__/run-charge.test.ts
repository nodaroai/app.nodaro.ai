// The balance an agent's Edit with AI quote is checked against. (What a run really charged: run-settle.test.ts.)
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  credits: true,
  check: vi.fn(),
  billing: vi.fn(),
  webBlock: false,
}))

vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), hasCredits: () => h.credits }))
vi.mock("@/ee/billing/credits.js", () => ({ checkRunSetCredits: h.check }))
vi.mock("@/lib/billing-context.js", () => ({ requestBillingContext: h.billing }))
vi.mock("@/ee/lib/payg-surface-guard.js", () => ({ paygWebBlockEnabled: () => h.webBlock }))

const { quoteBalanceOf } = await import("../run-charge.js")

const ME = "00000000-0000-4000-8000-000000000001"

beforeEach(() => {
  h.credits = true
  h.check.mockReset()
  h.billing.mockReset()
  h.webBlock = false
})

describe("the balance a quote is checked against", () => {
  it("is read on the surface the run's jobs are charged on: the person's browser session, under its payer", async () => {
    h.webBlock = true
    h.billing.mockResolvedValue({ payer: "personal", userId: ME })
    h.check.mockResolvedValue({ sufficient: false, required: 60, available: 40 })
    expect(await quoteBalanceOf(ME, 60)).toEqual({ available: 40, sufficient: false })
    expect(h.billing).toHaveBeenCalledWith({ userId: ME, isAppRun: false, internal: false })
    expect(h.check).toHaveBeenCalledWith(ME, 60, { billingContext: { payer: "personal", userId: ME }, webFreeMode: true })
  })

  it("says nothing when it cannot be told, or without credits", async () => {
    h.billing.mockRejectedValue(new Error("down"))
    expect(await quoteBalanceOf(ME, 60)).toEqual({ available: null, sufficient: null })
    h.credits = false
    expect(await quoteBalanceOf(ME, 60)).toEqual({ available: null, sufficient: null })
  })
})
