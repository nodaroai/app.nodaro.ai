/** The deployment's sales tax: read from its Stripe tax rate, put on every Checkout, never sold without. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ retrieve: vi.fn(), create: vi.fn(), config: { STRIPE_TAX_RATE: "" } }))
vi.mock("../../../lib/config.js", () => ({ config: h.config }))
vi.mock("../stripe-client.js", () => ({
  getStripe: () => ({ taxRates: { retrieve: h.retrieve }, checkout: { sessions: { create: h.create } }, customers: { update: vi.fn() } }),
}))

const { __resetSalesTaxForTests, readSalesTax, SalesTaxUnavailableError, taxCentsOn, withSalesTax } = await import("../sales-tax.js")
const { createCheckoutSession } = await import("../stripe-english.js")

const RATE = { id: "txr_1", active: true, inclusive: false, percentage: 18, display_name: "VAT" }
const VAT = { id: "txr_1", label: "VAT", percent: 18 }
const PURCHASE = { mode: "payment" as const, line_items: [{ price: "price_1", quantity: 1 }] }

beforeEach(() => {
  __resetSalesTaxForTests()
  h.config.STRIPE_TAX_RATE = "txr_1"
  h.retrieve.mockReset().mockResolvedValue(RATE)
  h.create.mockReset().mockResolvedValue({ id: "cs_1" })
})
afterEach(() => vi.useRealTimers())

describe("readSalesTax", () => {
  it("unset: no tax, and Stripe is not asked", async () => {
    h.config.STRIPE_TAX_RATE = " "
    expect(await readSalesTax()).toBeNull()
    expect(h.retrieve).not.toHaveBeenCalled()
  })

  it("answers the rate's own name and percentage, read once and again after five minutes", async () => {
    vi.useFakeTimers()
    expect(await readSalesTax()).toEqual(VAT)
    expect(await readSalesTax()).toEqual(VAT)
    expect(h.retrieve).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5 * 60_000 + 1)
    await readSalesTax()
    expect(h.retrieve).toHaveBeenCalledTimes(2)
  })

  it.each([
    ["archived", { active: false }],
    ["included in the price", { inclusive: true }],
    ["zero", { percentage: 0 }],
  ])("refuses a rate that is %s", async (_why, change) => {
    h.retrieve.mockResolvedValue({ ...RATE, ...change })
    await expect(readSalesTax()).rejects.toThrow(SalesTaxUnavailableError)
  })

  it("a rate Stripe does not answer for is an error, never no tax", async () => {
    h.retrieve.mockRejectedValue(new Error("down"))
    await expect(readSalesTax()).rejects.toThrow(SalesTaxUnavailableError)
  })
})

describe("the tax on a charge", () => {
  it("is rounded to the cent", () => {
    expect([4700, 5900, 12900, 1900].map((cents) => taxCentsOn(cents, VAT))).toEqual([846, 1062, 2322, 342])
    expect(taxCentsOn(4700, null)).toBe(0)
  })

  it("goes on each line of a purchase, and on the whole subscription of a plan", () => {
    expect(withSalesTax(PURCHASE, VAT).line_items).toEqual([{ price: "price_1", quantity: 1, tax_rates: ["txr_1"] }])
    const plan = withSalesTax({ ...PURCHASE, mode: "subscription", subscription_data: { metadata: { userId: "u" } } }, VAT)
    expect(plan.subscription_data).toEqual({ metadata: { userId: "u" }, default_tax_rates: ["txr_1"] })
    expect(plan.line_items).toEqual(PURCHASE.line_items)
    expect(withSalesTax(PURCHASE, null)).toBe(PURCHASE)
  })

  it("every Checkout carries it, and none opens when it cannot be read", async () => {
    await createCheckoutSession(PURCHASE)
    expect(h.create.mock.calls[0]![0].line_items[0].tax_rates).toEqual(["txr_1"])
    __resetSalesTaxForTests()
    h.retrieve.mockRejectedValue(new Error("down"))
    await expect(createCheckoutSession(PURCHASE)).rejects.toThrow(SalesTaxUnavailableError)
    expect(h.create).toHaveBeenCalledTimes(1)
  })
})
