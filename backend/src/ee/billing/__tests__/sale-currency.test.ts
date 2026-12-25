import { afterEach, describe, expect, it, vi } from "vitest"
import { resolveStripeCatalog, LIVE_STRIPE_CATALOG } from "../stripe-catalog.js"

/**
 * A deployment that sells in a currency of its own: the catalogue names it with
 * the packs' amounts, and every charge, grant and sentence follows.
 */
const plan = (id: string) => ({ productId: `prod_${id}`, monthly: `price_${id}M`, yearly: `price_${id}Y` })
const CATALOG = {
  products: { basic: plan("basic"), starter: plan("starter"), standard: plan("standard"), pro: plan("pro"), business: plan("business") },
  topUps: { price_p1: 8000, price_p2: 25000, price_p3: 52000 },
  currency: "ils",
  packs: [
    { amount: 93, credits: 8000 },
    { amount: 277, credits: 25000 },
    { amount: 553, credits: 52000 },
  ],
}

function read(over: Record<string, unknown> = {}) {
  const warnings: string[] = []
  const catalog = resolveStripeCatalog({ secretKey: "sk_test_x", testCatalog: JSON.stringify({ ...CATALOG, ...over }) }, (m) => warnings.push(m))
  return { catalog, used: catalog !== LIVE_STRIPE_CATALOG, warnings }
}

describe("a catalogue's own currency", () => {
  it("is taken with the packs' amounts in it", () => {
    const { catalog, used, warnings } = read()
    expect(used).toBe(true)
    expect(warnings).toEqual([])
    expect(catalog.currency).toBe("ils")
    expect(catalog.packs).toEqual([
      { usd: 93, credits: 8000 },
      { usd: 277, credits: 25000 },
      { usd: 553, credits: 52000 },
    ])
  })

  it.each([
    ["no packs", { packs: undefined }],
    ["other credits than the packs on sale", { packs: [{ amount: 93, credits: 9000 }, CATALOG.packs[1], CATALOG.packs[2]] }],
    ["a pack missing", { packs: CATALOG.packs.slice(0, 2) }],
    ["a larger pack that costs less", { packs: [{ amount: 300, credits: 8000 }, CATALOG.packs[1], CATALOG.packs[2]] }],
    ["a larger pack dearer per credit", { packs: [CATALOG.packs[0], { amount: 400, credits: 25000 }, { amount: 900, credits: 52000 }] }],
    ["a currency without two decimals", { currency: "jpy" }],
    ["amounts without a currency", { currency: undefined }],
    ["amounts beside the dollar", { currency: "usd" }],
  ])("is refused with %s, and nothing of it is sold", (_why, over) => {
    const { used, warnings } = read(over)
    expect(used).toBe(false)
    expect(warnings).toHaveLength(1)
  })

  it("a dollar catalogue stays exactly as it was", () => {
    const { catalog, used } = read({ currency: undefined, packs: undefined })
    expect(used).toBe(true)
    expect(catalog).not.toHaveProperty("currency")
    expect(catalog).not.toHaveProperty("packs")
  })
})

describe("loading credits in that currency", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  async function load(catalog: unknown) {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    vi.stubEnv("STRIPE_TEST_CATALOG", JSON.stringify(catalog))
    vi.resetModules()
    return import("../load-rate.js")
  }

  it("charges it, and each pack's amount buys exactly the pack", async () => {
    const rate = await load(CATALOG)
    expect(rate.LOAD_CURRENCY).toBe("ils")
    expect(CATALOG.packs.map(({ amount }) => rate.creditsForLoadUsd(amount))).toEqual([8000, 25000, 52000])
    expect(rate.creditsForLoadSession(93, { loadRate: "starter" })).toBe(8000)
  })

  it("moves the smallest and largest amount with it", async () => {
    const rate = await load(CATALOG)
    expect([rate.MIN_LOAD_USD, rate.MAX_LOAD_USD]).toEqual([19, 3686])
    expect(() => rate.creditsForLoadUsd(3687)).toThrow(/out of bounds/)
    expect(rate.loadAmountRule(93)).toBe("amountUsd must be a whole amount in ILS between 93 and 3686")
    expect(rate.loadMoney(93)).toBe("₪93")
  })

  it("sizes a payment by the currency it was paid in, never by the one sold now", async () => {
    const rate = await load(CATALOG)
    expect(rate.creditsForPaid(93, "ils", { loadRate: "starter" })).toBe(8000)
    // A page opened before the switch, paid after it.
    expect(rate.creditsForPaid(25, "usd", { loadRate: "starter" })).toBe(8000)
    expect(() => rate.creditsForPaid(93, "eur", { loadRate: "starter" })).toThrow(rate.LoadCurrencyError)
  })

  it("never reads shekels as dollars on a server that sells in dollars", async () => {
    const rate = await load({ products: CATALOG.products, topUps: CATALOG.topUps })
    expect(rate.creditsForPaid(25, "USD", { loadRate: "starter" })).toBe(8000)
    expect(() => rate.creditsForPaid(93, "ils", { loadRate: "starter" })).toThrow(rate.LoadCurrencyError)
  })

  it("leaves the dollar's amounts and words alone", async () => {
    const rate = await load({ products: CATALOG.products, topUps: CATALOG.topUps })
    expect([rate.LOAD_CURRENCY, rate.MIN_LOAD_USD, rate.MAX_LOAD_USD]).toEqual(["usd", 5, 1000])
    expect(rate.creditsForLoadUsd(25)).toBe(8000)
    expect([rate.loadMoney(25), rate.loadMoney(12.5), rate.loadMoney(-12.5, "always"), rate.loadMoney(1200, "always")]).toEqual(["$25", "$12.50", "-$12.50", "$1200.00"])
    expect(rate.loadAmountRule(25)).toBe("amountUsd must be a whole dollar amount between 25 and 1000")
  })
})
