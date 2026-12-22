import { describe, it, expect, vi, afterEach } from "vitest"

/**
 * Which Stripe prices this deployment sells. A live key (or none) is today's
 * catalogue, id for id, unless the deployment names the live prices of a
 * Stripe account of its own in STRIPE_CATALOG. A test-mode key sells the test catalogue the
 * deployment names in STRIPE_TEST_CATALOG, checked whole before it is used;
 * anything else falls back to the live ids (which test mode cannot sell, so a
 * mistake shows as "unavailable", never as a wrong charge).
 */

const LIVE_BASIC_MONTHLY = "price_1T8T2r6EOX16l3P8KLqPT0Gp"
const LIVE_PACK_10 = "price_1T8T5M6EOX16l3P85i5sCtUs"

const TEST_CATALOG = {
  products: {
    basic: { productId: "prod_TestBasic", monthly: "price_TestBasicM", yearly: "price_TestBasicY" },
    standard: { productId: "prod_TestStandard", monthly: "price_TestStandardM", yearly: "price_TestStandardY" },
    pro: { productId: "prod_TestPro", monthly: "price_TestProM", yearly: "price_TestProY" },
    business: { productId: "prod_TestBusiness", monthly: "price_TestBusinessM", yearly: "price_TestBusinessY" },
  },
  retired: { price_TestBasicOldY: { plan: "basic", interval: "yearly" } },
  topUps: { price_TestPack10: 3300, price_TestPack25: 8500, price_TestPack50: 17500, price_TestPack100: 36000 },
}

async function catalogModule() {
  return await import("../stripe-catalog.js")
}

describe("resolveStripeCatalog", () => {
  it("a live key, or none, sells today's catalogue id for id", async () => {
    const { resolveStripeCatalog, LIVE_STRIPE_CATALOG } = await catalogModule()
    for (const secretKey of ["sk_live_x", "", undefined, "rk_live_x"]) {
      const catalog = resolveStripeCatalog({ secretKey, testCatalog: JSON.stringify(TEST_CATALOG) })
      expect(catalog).toBe(LIVE_STRIPE_CATALOG)
    }
    expect(LIVE_STRIPE_CATALOG.products.basic.monthly).toBe(LIVE_BASIC_MONTHLY)
    expect(LIVE_STRIPE_CATALOG.topUps[LIVE_PACK_10]).toBe(3300)
    expect(LIVE_STRIPE_CATALOG.firstMonth).toEqual({ pro: "9Y2ajGIY", business: "abj62WYq" })
  })

  it("a live key sells the deployment's own live catalogue when it names one", async () => {
    const { resolveStripeCatalog } = await catalogModule()
    for (const secretKey of ["sk_live_x", "rk_live_x"]) {
      const catalog = resolveStripeCatalog({ secretKey, testCatalog: undefined, liveCatalog: JSON.stringify(TEST_CATALOG) })
      expect(catalog.products.pro.yearly).toBe("price_TestProY")
      expect(catalog.topUps).toEqual(TEST_CATALOG.topUps)
    }
  })

  it("a test-mode key never sells a live catalogue, and a live key never a test one", async () => {
    const { resolveStripeCatalog, LIVE_STRIPE_CATALOG } = await catalogModule()
    const warn = vi.fn()
    expect(resolveStripeCatalog({ secretKey: "sk_test_x", testCatalog: undefined, liveCatalog: JSON.stringify(TEST_CATALOG) }, warn)).toBe(LIVE_STRIPE_CATALOG)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no STRIPE_TEST_CATALOG"))
    expect(resolveStripeCatalog({ secretKey: "sk_live_x", testCatalog: JSON.stringify(TEST_CATALOG), liveCatalog: "" })).toBe(LIVE_STRIPE_CATALOG)
  })

  it("a live key with an own catalogue that is not whole keeps the platform's live ids, with a warning", async () => {
    const { resolveStripeCatalog, LIVE_STRIPE_CATALOG } = await catalogModule()
    const badLadder = { ...TEST_CATALOG, topUps: { price_TestPack10: 3300, price_TestPack25: 9999, price_TestPack50: 17500, price_TestPack100: 36000 } }
    for (const liveCatalog of ["{ not json", JSON.stringify(badLadder)]) {
      const warn = vi.fn()
      expect(resolveStripeCatalog({ secretKey: "sk_live_x", testCatalog: undefined, liveCatalog }, warn)).toBe(LIVE_STRIPE_CATALOG)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("STRIPE_CATALOG"))
    }
  })

  it("a test-mode key sells the test catalogue it is given", async () => {
    const { resolveStripeCatalog } = await catalogModule()
    const catalog = resolveStripeCatalog({ secretKey: "sk_test_x", testCatalog: JSON.stringify(TEST_CATALOG) })
    expect(catalog.products.pro.yearly).toBe("price_TestProY")
    expect(catalog.topUps).toEqual(TEST_CATALOG.topUps)
    expect(catalog.retired).toEqual(TEST_CATALOG.retired)
  })

  it("a restricted test-mode key (rk_test_) is test mode too", async () => {
    const { resolveStripeCatalog } = await catalogModule()
    const catalog = resolveStripeCatalog({ secretKey: "rk_test_x", testCatalog: JSON.stringify(TEST_CATALOG) })
    expect(catalog.products.pro.yearly).toBe("price_TestProY")
  })

  it("a test-mode key without a valid test catalogue keeps the live ids, with a warning", async () => {
    const { resolveStripeCatalog, LIVE_STRIPE_CATALOG } = await catalogModule()
    const badLadder = { ...TEST_CATALOG, topUps: { price_TestPack10: 3300, price_TestPack25: 9999, price_TestPack50: 17500, price_TestPack100: 36000 } }
    const missingPlan = { ...TEST_CATALOG, products: { ...TEST_CATALOG.products, business: undefined } }
    const reusedId = { ...TEST_CATALOG, retired: { price_TestProY: { plan: "pro", interval: "yearly" } } }
    for (const testCatalog of [undefined, "", "{ not json", JSON.stringify(badLadder), JSON.stringify(missingPlan), JSON.stringify(reusedId)]) {
      const warn = vi.fn()
      expect(resolveStripeCatalog({ secretKey: "sk_test_x", testCatalog }, warn)).toBe(LIVE_STRIPE_CATALOG)
      expect(warn).toHaveBeenCalledTimes(1)
    }
  })
})

describe("stripe-config under a deployment with a Stripe account of its own", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("a live key with STRIPE_CATALOG sells that account's prices, every table following it", async () => {
    vi.resetModules()
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_x")
    vi.stubEnv("STRIPE_CATALOG", JSON.stringify(TEST_CATALOG))
    const cfg = await import("../stripe-config.js")
    expect(cfg.STRIPE_PRODUCTS.basic.monthly).toBe("price_TestBasicM")
    expect(cfg.ON_SALE_PRICE_TO_PLAN[LIVE_BASIC_MONTHLY]).toBeUndefined()
    expect(cfg.TOP_UPS).toEqual(TEST_CATALOG.topUps)
    expect(cfg.getOrgPack("org-10")).toEqual({ priceId: "price_TestPack10", credits: 3300, usd: 10 })
  })
})

describe("stripe-config under a test-mode deployment", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("every price table and the org packs follow the test catalogue, (id, credits) pair for pair", async () => {
    vi.resetModules()
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    vi.stubEnv("STRIPE_TEST_CATALOG", JSON.stringify(TEST_CATALOG))
    const cfg = await import("../stripe-config.js")
    expect(cfg.STRIPE_PRODUCTS.basic.monthly).toBe("price_TestBasicM")
    expect(cfg.ON_SALE_PRICE_TO_PLAN.price_TestBusinessY).toEqual({ plan: "business", interval: "yearly" })
    expect(cfg.ON_SALE_PRICE_TO_PLAN[LIVE_BASIC_MONTHLY]).toBeUndefined()
    expect(cfg.PRICE_TO_PLAN.price_TestBasicOldY).toEqual({ plan: "basic", interval: "yearly" })
    expect(cfg.TOP_UPS).toEqual(TEST_CATALOG.topUps)
    for (const pack of Object.values(cfg.ORG_TOP_UPS)) expect(cfg.TOP_UPS[pack.priceId], pack.priceId).toBe(pack.credits)
    expect(cfg.getOrgPack("org-10")).toEqual({ priceId: "price_TestPack10", credits: 3300, usd: 10 })
  })

  it("a live deployment sells Starter, Pro and Business and the three packs; the former plans and packs stay mapped", async () => {
    vi.resetModules()
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_x")
    vi.stubEnv("STRIPE_TEST_CATALOG", JSON.stringify(TEST_CATALOG))
    const cfg = await import("../stripe-config.js")
    expect(cfg.STRIPE_PRODUCTS.basic).toEqual({ productId: "prod_U6gPUNpvVGjE2f", monthly: LIVE_BASIC_MONTHLY, yearly: "price_1UW3116EOX16l3P8cfayw1lX" })
    expect(cfg.STRIPE_PRODUCTS.starter).toEqual({ productId: "prod_Vq7d9PPsk0sASq", monthly: "price_1UoROU6EOX16l3P8JZVf2Y8h", yearly: "price_1UoXtE6EOX16l3P8dAEC4eQG" })
    expect(cfg.ON_SALE_PRICE_TO_PLAN).toEqual({
      price_1UoROU6EOX16l3P8JZVf2Y8h: { plan: "starter", interval: "monthly" },
      price_1UoXtE6EOX16l3P8dAEC4eQG: { plan: "starter", interval: "yearly" },
      price_1T8Swg6EOX16l3P8NNctdzT3: { plan: "pro", interval: "monthly" },
      price_1T8Syr6EOX16l3P8z92jaRh6: { plan: "pro", interval: "yearly" },
      price_1T92U26EOX16l3P8fDbjHHi7: { plan: "business", interval: "monthly" },
      price_1T8T0s6EOX16l3P8VRjmbJhr: { plan: "business", interval: "yearly" },
    })
    expect(cfg.ORG_TOP_UPS).toEqual({
      "org-25": { priceId: "price_1UoTFu6EOX16l3P8n7kRjVWT", credits: 8000, usd: 25 },
      "org-75": { priceId: "price_1UoTGN6EOX16l3P8thewqGg6", credits: 25000, usd: 75 },
      "org-150": { priceId: "price_1UoTGr6EOX16l3P83crNKxco", credits: 52000, usd: 150 },
    })
    expect(cfg.RETIRED_PRICE_TO_PLAN).toEqual({
      price_1T92PK6EOX16l3P8f7VcNi21: { plan: "basic", interval: "yearly" },
      [LIVE_BASIC_MONTHLY]: { plan: "basic", interval: "monthly" },
      price_1UW3116EOX16l3P8cfayw1lX: { plan: "basic", interval: "yearly" },
      price_1T8T1m6EOX16l3P8TuFGxcZr: { plan: "standard", interval: "monthly" },
      price_1T8T266EOX16l3P8g39cb6jm: { plan: "standard", interval: "yearly" },
    })
    // A renewal of a former plan still grants its credits, and a former pack being paid still grants its own.
    expect(cfg.TIER_CREDITS[cfg.getTierFromPriceId(LIVE_BASIC_MONTHLY)]).toBe(4500)
    expect(cfg.TIER_CREDITS[cfg.getTierFromPriceId("price_1T8T266EOX16l3P8g39cb6jm")]).toBe(11000)
    expect([LIVE_PACK_10, "price_1T8T5k6EOX16l3P8a1goDXGm", "price_1T8T5w6EOX16l3P8mNU7sLkU", "price_1T8T6B6EOX16l3P8CmcSaJyR"].map(cfg.getTopupCredits)).toEqual([3300, 8500, 17500, 36000])
  })
})

describe("a catalogue that sells Starter", () => {
  const WITH_STARTER = {
    ...TEST_CATALOG,
    products: { ...TEST_CATALOG.products, starter: { productId: "prod_TestStarter", monthly: "price_TestStarterM" } },
    firstMonth: { pro: "first_pro", business: "first_business" },
    topUps: { ...TEST_CATALOG.topUps, price_TestPack25: 8000, price_TestPack75: 25000, price_TestPack150: 52000 },
  }
  afterEach(() => {
    vi.doUnmock("../../../lib/config.js")
    vi.doUnmock("../stripe-client.js")
    vi.doUnmock("../../../lib/concurrency-lanes/sizes.js")
    vi.doUnmock("../../lib/free-plan-video-limits.js")
    vi.unstubAllEnvs()
    vi.resetModules()
  })
  async function load(coupons: Record<string, unknown>) {
    vi.resetModules()
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    vi.stubEnv("STRIPE_TEST_CATALOG", JSON.stringify(WITH_STARTER))
    const real = await vi.importActual<typeof import("../../../lib/config.js")>("../../../lib/config.js")
    vi.doMock("../../../lib/config.js", () => ({ ...real, config: { ...real.config, STRIPE_SECRET_KEY: "sk_test_x" } }))
    vi.doMock("../../../lib/concurrency-lanes/sizes.js", () => ({ lastMirroredEnforced: () => false }))
    vi.doMock("../../lib/free-plan-video-limits.js", () => ({ freePlanVideoLimits: async () => ({ enabled: true, maxSeconds: 4 }) }))
    const usd: Record<string, number> = { StarterM: 19, BasicM: 12, BasicY: 120, StandardM: 29, StandardY: 288, ProM: 59, ProY: 588, BusinessM: 129, BusinessY: 1308, Pack10: 10, Pack25: 25, Pack50: 50, Pack75: 75, Pack100: 100, Pack150: 150 }
    vi.doMock("../stripe-client.js", () => ({
      getStripe: () => ({
        prices: { retrieve: async (id: string) => ({ id, active: true, currency: "usd", unit_amount: usd[id.replace("price_Test", "")]! * 100, recurring: id.includes("Pack") ? null : { interval: id.endsWith("Y") ? "year" : "month", interval_count: 1 } }) },
        coupons: { retrieve: async (id: string) => coupons[id] ?? Promise.reject(new Error("No such coupon")) },
      }),
    }))
    return { cfg: await import("../stripe-config.js"), plans: await import("../plans.js"), packs: await import("../packs-on-sale.js"), rate: await import("../load-rate.js") }
  }
  const coupon = (off: number, over: Record<string, unknown> = {}) => ({ valid: true, duration: "once", amount_off: off * 100, currency: "usd", ...over })

  it("sells Starter, Pro and Business; Basic and Standard are never sold again and keep renewing with their credits", async () => {
    const { cfg } = await load({})
    expect(cfg.PLANS_ON_SALE).toEqual(["starter", "pro", "business"])
    expect(cfg.ON_SALE_PRICE_TO_PLAN.price_TestStarterM).toEqual({ plan: "starter", interval: "monthly" })
    for (const id of ["price_TestBasicM", "price_TestBasicY", "price_TestStandardM", "price_TestStandardY"]) {
      expect(cfg.ON_SALE_PRICE_TO_PLAN[id], id).toBeUndefined()
      expect(cfg.PRICE_TO_PLAN[id], id).toBeDefined()
    }
    expect(cfg.TIER_CREDITS[cfg.getTierFromPriceId("price_TestBasicM")]).toBe(4500)
    expect(cfg.TIER_CREDITS.starter).toBe(7000)
  })

  it("sells packs of 25, 75 and 150 and nothing under 25, at their own rate", async () => {
    const { cfg, plans, packs, rate } = await load({})
    expect(packs.PACKS_ON_SALE).toEqual([{ usd: 25, credits: 8000 }, { usd: 75, credits: 25000 }, { usd: 150, credits: 52000 }])
    const read = await plans.readBillingPlans()
    if (!read.ok) throw new Error(read.code)
    expect(read.plans.topUps.map((pack) => pack.id)).toEqual(["topup-25", "topup-75", "topup-150"])
    expect(read.plans.topUpRange).toEqual({ min: 25, max: 1000, currency: "USD" })
    for (const id of ["price_TestPack25", "price_TestPack75", "price_TestPack150"]) expect(packs.packOnSale(id), id).toBe(true)
    expect(Object.keys(cfg.ORG_TOP_UPS)).toEqual(["org-25", "org-75", "org-150"])
    for (const id of ["price_TestPack10", "price_TestPack50", "price_TestPack100", "price_unknown"]) expect(packs.packOnSale(id), id).toBe(false)
    // A smaller recharge saved before is still charged and granted.
    expect(rate.creditsForLoadUsd(10)).toBe(3200)
    // More money never buys a worse rate, and no amount is a better rate than a monthly plan.
    let before = 0
    for (let usd = rate.MIN_LOAD_USD; usd <= rate.MAX_LOAD_USD; usd++) {
      const each = rate.creditsForLoadUsd(usd) / usd
      expect(each, String(usd)).toBeGreaterThanOrEqual(before - 0.05)
      expect(each, String(usd)).toBeLessThan(7000 / 19)
      before = each
    }
  })

  it("a catalogue with Starter needs a price for each new pack", async () => {
    const { resolveStripeCatalog, LIVE_STRIPE_CATALOG } = await catalogModule()
    const warn = vi.fn()
    const testCatalog = JSON.stringify({ ...WITH_STARTER, topUps: TEST_CATALOG.topUps })
    expect(resolveStripeCatalog({ secretKey: "sk_test_x", testCatalog }, warn)).toBe(LIVE_STRIPE_CATALOG)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("8000 credits, 25000 credits, 52000 credits"))
  })

  it("answers the first month as the price less its coupon, on the two plans alone, and the plans off sale apart", async () => {
    const { plans } = await load({ first_pro: coupon(12), first_business: coupon(82) })
    const read = await plans.readBillingPlans()
    if (!read.ok) throw new Error(read.code)
    expect(read.plans.data.map((p) => p.id)).toEqual(["free", "starter", "pro", "business"])
    expect(read.plans.offSale?.map((p) => p.id)).toEqual(["basic", "standard"])
    expect(read.plans.data.map((p) => p.prices?.monthly?.firstMonth?.amount)).toEqual([undefined, undefined, 47, 47])
    expect(read.plans.data[1]!.prices).toMatchObject({ monthly: { amount: 19, credits: { amount: 7000, per: "month" } }, yearly: null })
  })

  it.each([
    ["repeats", coupon(12, { duration: "forever" })],
    ["is a percent", coupon(0, { amount_off: null, percent_off: 20 })],
    ["leaves nothing to pay", coupon(59)],
    ["is in another currency", coupon(12, { currency: "eur" })],
    ["is used up", coupon(12, { valid: false })],
  ])("offers no first month by a coupon that %s", async (_why, bad) => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { plans } = await load({ first_pro: bad })
    const read = await plans.readBillingPlans()
    if (!read.ok) throw new Error(read.code)
    for (const plan of read.plans.data) expect(plan.prices?.monthly?.firstMonth).toBeUndefined()
  })
})

describe("GET /v1/billing/plans under a test-mode deployment", () => {
  afterEach(() => {
    vi.doUnmock("../../../lib/config.js")
    vi.doUnmock("../stripe-client.js")
    vi.doUnmock("../../../lib/concurrency-lanes/sizes.js")
    vi.doUnmock("../../lib/free-video-config.js")
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("lists the test catalogue's prices and packs", async () => {
    vi.resetModules()
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    vi.stubEnv("STRIPE_TEST_CATALOG", JSON.stringify(TEST_CATALOG))
    // The plans route asks config for the key (no key, nothing to quote).
    const real = await vi.importActual<typeof import("../../../lib/config.js")>("../../../lib/config.js")
    vi.doMock("../../../lib/config.js", () => ({ ...real, config: { ...real.config, STRIPE_SECRET_KEY: "sk_test_x" } }))
    vi.doMock("../../../lib/concurrency-lanes/sizes.js", () => ({ lastMirroredEnforced: () => false, lanesEnforced: async () => false }))
    // The free plan's video limits are read from the settings table: only that read is replaced.
    const settings = await vi.importActual<typeof import("../../lib/free-video-config.js")>("../../lib/free-video-config.js")
    vi.doMock("../../lib/free-video-config.js", () => ({ ...settings, getFreeVideoLimits: async () => ({ enabled: true, maxSeconds: 4 }) }))
    const packUsd: Record<string, number> = { price_TestPack10: 10, price_TestPack25: 25, price_TestPack50: 50, price_TestPack100: 100 }
    vi.doMock("../stripe-client.js", () => ({
      getStripe: () => ({
        prices: {
          retrieve: async (id: string) => {
            const yearly = id.endsWith("Y")
            const isPack = id in packUsd
            return {
              id,
              object: "price",
              active: true,
              currency: "usd",
              unit_amount: isPack ? packUsd[id] * 100 : yearly ? 12 * 900 : 1099,
              recurring: isPack ? null : { interval: yearly ? "year" : "month", interval_count: 1 },
              product: "prod_Test",
            }
          },
        },
      }),
    }))
    const { readBillingPlans } = await import("../plans.js")
    const result = await readBillingPlans()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const basic = result.plans.data.find((plan) => plan.id === "basic")
    expect(basic?.prices?.monthly?.priceId).toBe("price_TestBasicM")
    expect(basic?.prices?.yearly?.priceId).toBe("price_TestBasicY")
    const priced = result.plans.topUps.filter((pack) => pack.price !== null)
    expect(priced.length).toBe(4)
  })
})
