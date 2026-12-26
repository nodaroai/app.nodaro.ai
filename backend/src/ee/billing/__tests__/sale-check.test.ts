import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A load and an auto-recharge name an amount and a currency, never a Stripe
 * price: with the wrong catalogue in force they would charge shekels saved as
 * dollars. The packs' Stripe prices are what says the catalogue is this account's.
 */
const stripe = vi.hoisted(() => ({ retrieve: vi.fn() }))
vi.mock("@/ee/billing/stripe-client.js", () => ({ getStripe: () => ({ prices: { retrieve: stripe.retrieve } }) }))

const plan = (id: string) => ({ productId: `prod_${id}`, monthly: `price_${id}M`, yearly: `price_${id}Y` })
const ILS = {
  products: { basic: plan("basic"), starter: plan("starter"), standard: plan("standard"), pro: plan("pro"), business: plan("business") },
  topUps: { price_p1: 8000, price_p2: 25000, price_p3: 52000 },
  currency: "ils",
  packs: [{ amount: 93, credits: 8000 }, { amount: 277, credits: 25000 }, { amount: 553, credits: 52000 }],
}
const SOLD: Record<string, number> = { price_p1: 9300, price_p2: 27700, price_p3: 55300 }
const missing = () => Object.assign(new Error("No such price"), { code: "resource_missing" })

async function load(catalog: string) {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
  vi.stubEnv("STRIPE_TEST_CATALOG", catalog)
  vi.resetModules()
  return import("../sale-check.js")
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  // This account holds the shekel prices, and no other.
  stripe.retrieve.mockImplementation(async (id: string) => {
    if (!(id in SOLD)) throw missing()
    return { currency: "ils", unit_amount: SOLD[id] }
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("loadsSellable", () => {
  it("sells where Stripe holds the packs as this server charges them, asking once", async () => {
    const { loadsSellable } = await load(JSON.stringify(ILS))
    expect(await loadsSellable()).toBe("sells")
    expect(await loadsSellable()).toBe("sells")
    expect(stripe.retrieve).toHaveBeenCalledTimes(3)
  })

  it.each([
    ["a catalogue that was refused", "{ not json"],
    ["no catalogue at all, as on a service started without it", ""],
    ["dollar amounts left beside another currency", JSON.stringify({ ...ILS, packs: [{ amount: 25, credits: 8000 }, { amount: 75, credits: 25000 }, { amount: 150, credits: 52000 }] })],
  ])("does not sell with %s", async (_why, catalog) => {
    const { loadsSellable } = await load(catalog)
    expect(await loadsSellable()).toBe("differs")
  })

  it("says so, and keeps nothing, when Stripe cannot be asked", async () => {
    const { loadsSellable } = await load(JSON.stringify(ILS))
    stripe.retrieve.mockRejectedValue(new Error("network"))
    expect(await loadsSellable()).toBe("unread")
    stripe.retrieve.mockImplementation(async (id: string) => ({ currency: "ils", unit_amount: SOLD[id] }))
    expect(await loadsSellable()).toBe("sells")
  })
})

describe("a pack with two prices", () => {
  it("is sold when one of them is the ladder's, whichever is listed first", async () => {
    const { loadsSellable } = await load(JSON.stringify({ ...ILS, topUps: { price_old: 8000, ...ILS.topUps } }))
    stripe.retrieve.mockImplementation(async (id: string) => ({ currency: "ils", unit_amount: SOLD[id] ?? 8000 }))
    expect(await loadsSellable()).toBe("sells")
  })
})

describe("planPriceSellable", () => {
  it("refuses it too where the catalogue forgot to name its currency", async () => {
    const { planPriceSellable } = await load(JSON.stringify({ products: ILS.products, topUps: ILS.topUps }))
    stripe.retrieve.mockResolvedValueOnce({ currency: "ils", unit_amount: 21800 })
    expect(await planPriceSellable("price_proM")).toBe("differs")
  })

  it("asks nothing about the platform's own prices", async () => {
    const { planPriceSellable } = await load("")
    expect(await planPriceSellable("price_1T8Swg6EOX16l3P8NNctdzT3")).toBe("sells")
    expect(stripe.retrieve).not.toHaveBeenCalled()
  })

  it("refuses a plan price in another currency than the one sold in", async () => {
    const { planPriceSellable } = await load(JSON.stringify(ILS))
    stripe.retrieve.mockResolvedValueOnce({ currency: "usd", unit_amount: 5900 })
    expect(await planPriceSellable("price_proM")).toBe("differs")
    stripe.retrieve.mockResolvedValueOnce({ currency: "ils", unit_amount: 21800 })
    expect(await planPriceSellable("price_proM")).toBe("sells")
  })
})
