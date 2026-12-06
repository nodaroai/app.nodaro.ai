/**
 * The admin price sheet's figures (ee/billing/price-sheet.ts, plan-yields.ts):
 * per price-list row its base, charged and seeded price, the lock, a figure a
 * loaded plugin reports, and how many of that result each plan's monthly
 * credits give. Data only: nothing here refuses or changes a save.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  plans: null as unknown,
  plansThrow: false,
  services: {} as Record<string, unknown>,
}))

vi.mock("@/ee/billing/plans.js", () => ({
  readBillingPlans: vi.fn(async () => {
    if (h.plansThrow) throw new Error("stripe down")
    return h.plans
  }),
}))
vi.mock("@/ee/billing/stripe-config.js", () => ({ TIER_CREDITS: { free: 300, basic: 4500, standard: 11000 } }))
vi.mock("@/lib/private-plugins/services-registry.js", () => ({ getPluginServices: () => h.services }))
vi.mock("@/ee/billing/credits.js", () => ({}))

const { planMonthlyCredits, planYields } = await import("../plan-yields.js")
const { priceFloorOf, priceSheetRows } = await import("../price-sheet.js")

const plan = (id: string, name: string, monthly: number | null, yearly: number | null) => ({
  id,
  name,
  prices: {
    monthly: monthly === null ? null : { amount: 1, currency: "USD", priceId: `${id}-m`, credits: { amount: monthly, per: "month" } },
    yearly: yearly === null ? null : { amount: 1, currency: "USD", priceId: `${id}-y`, perMonth: 1, credits: { amount: yearly, per: "month" } },
  },
})

beforeEach(() => {
  h.plans = null
  h.plansThrow = false
  h.services = {}
})

describe("planYields: plan credits ÷ charged price, rounded down", () => {
  const plans = [{ id: "basic", name: "Basic", monthlyCredits: 4500 }, { id: "standard", name: "Standard", monthlyCredits: 11000 }]

  it("counts whole results per plan", () => {
    expect(planYields(539, plans)).toEqual({ basic: 8, standard: 20 })
    // The worked example of docs/features/admin-price-history.md: 11,000 a month at 550 a result.
    expect(planYields(550, plans)).toEqual({ basic: 8, standard: 20 })
    expect(planYields(4500, plans)).toEqual({ basic: 1, standard: 2 })
    expect(planYields(4501, plans)).toEqual({ basic: 0, standard: 2 })
  })

  it("a free or unknown price has no count", () => {
    expect(planYields(0, plans)).toEqual({ basic: null, standard: null })
    expect(planYields(null, plans)).toEqual({ basic: null, standard: null })
    expect(planYields(Number.NaN, plans)).toEqual({ basic: null, standard: null })
  })
})

describe("planMonthlyCredits", () => {
  it("the paid plans on sale, each with the credits it grants per month (the free plan's grant is not monthly)", async () => {
    h.plans = { ok: true, plans: { data: [{ id: "free", name: "Free", prices: null }, plan("basic", "Basic", 4500, 4500), plan("standard", "Standard", null, 11000)], topUps: [] } }
    expect(await planMonthlyCredits()).toEqual({
      plans: [{ id: "basic", name: "Basic", monthlyCredits: 4500 }, { id: "standard", name: "Standard", monthlyCredits: 11000 }],
      source: "on-sale",
    })
  })

  it("the plan tiers' own credits when the plans on sale cannot be read here, and says so", async () => {
    h.plans = { ok: false, code: "stripe_not_configured" }
    const tiers = { plans: [{ id: "basic", name: "basic", monthlyCredits: 4500 }, { id: "standard", name: "standard", monthlyCredits: 11000 }], source: "tiers" }
    expect(await planMonthlyCredits()).toEqual(tiers)
    h.plansThrow = true
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await planMonthlyCredits()).toEqual(tiers)
    warn.mockRestore()
  })
})

describe("priceFloorOf: a figure a loaded plugin reports, display only", () => {
  it("nothing without a plugin, or one without the member", () => {
    expect(priceFloorOf("a")).toBeNull()
    h.services = { alternateRoutes: {} }
    expect(priceFloorOf("a")).toBeNull()
  })

  it("the plugin's figure; a throw or anything but a finite number of 0 or more says nothing", () => {
    const answers: Record<string, unknown> = { a: 412.5, b: -1, c: Number.POSITIVE_INFINITY, d: "12", e: null }
    h.services = { alternateRoutes: { priceFloor: (id: string) => {
      if (id === "boom") throw new Error("no")
      return answers[id]
    } } }
    expect(priceFloorOf("a")).toBe(412.5)
    for (const id of ["b", "c", "d", "e", "boom"]) expect(priceFloorOf(id)).toBeNull()
  })
})

describe("priceSheetRows", () => {
  const prices = {
    base: (id: string) => (id === "a" ? 100 : undefined),
    // A markup of 10%, rounded up in whole numbers, as the charged price table marks a base up.
    charge: (_id: string, base: number) => Math.ceil((base * 110) / 100),
  }
  const plans = [{ id: "basic", name: "Basic", monthlyCredits: 4500 }]

  /** What the id "a" prices, as the catalog's reader would say it. */
  const A_WHAT = {
    modelId: "a", modelName: "Model A", kind: "video" as const, seconds: 10, resolution: "1080p", quality: null,
    withReference: false, withAudio: false, unit: { kind: "result" as const }, clean: true,
  }
  const noWhat = () => null

  it("each row's base, charged, seeded price, lock, reported figure, plan yields, and what its id prices", () => {
    const rows = priceSheetRows({
      rows: [
        { model_identifier: "a", credit_cost: 90, is_enabled: true, category: "video", admin_locked: true },
        { model_identifier: "b", credit_cost: 0, is_enabled: false, category: null },
        { model_identifier: 7, credit_cost: 1 },
      ],
      prices: prices as never,
      seeded: (id) => (id === "a" ? 80 : undefined),
      floor: (id) => (id === "a" ? 95 : null),
      what: (id) => (id === "a" ? A_WHAT : null),
      plans,
    })
    expect(rows).toEqual([
      // The row as read now is what is marked up (90, not the cached table's 100).
      { id: "a", category: "video", what: A_WHAT, isEnabled: true, baseCredits: 90, chargedCredits: 99, routed: false, routeBaseCredits: null, seededBaseCredits: 80, adminLocked: true, floorCredits: 95, yields: { basic: 45 } },
      // A database without migration 901 has no lock column: nothing reads as locked there. An id of no model in the catalog names none.
      { id: "b", category: null, what: null, isEnabled: false, baseCredits: 0, chargedCredits: 0, routed: false, routeBaseCredits: null, seededBaseCredits: null, adminLocked: false, floorCredits: null, yields: { basic: null } },
    ])
  })

  it("a price below the reported figure is shown as it is, never changed", () => {
    const [row] = priceSheetRows({ rows: [{ model_identifier: "a", credit_cost: 10 }], prices: prices as never, seeded: () => undefined, floor: () => 500, what: noWhat, plans })
    expect(row).toMatchObject({ baseCredits: 10, chargedCredits: 11, floorCredits: 500 })
  })

  it("a model on the alternate route is charged the route's price: its counts follow that price, and the row keeps its own", () => {
    // The route lists "r" at 300 base; the default path would charge the row's 90.
    const routedTable = {
      base: (id: string) => (id === "r" ? 300 : undefined),
      charge: (_id: string, base: number) => Math.ceil((base * 110) / 100),
      routes: (id: string) => id === "r" || id === "gone",
      unrouted: prices,
    }
    const rows = priceSheetRows({
      rows: [
        { model_identifier: "r", credit_cost: 90 },
        { model_identifier: "gone", credit_cost: 90 },
        { model_identifier: "a", credit_cost: 90 },
      ],
      prices: routedTable as never,
      seeded: () => undefined,
      floor: () => null,
      what: noWhat,
      plans,
    })
    expect(rows[0]).toMatchObject({ id: "r", baseCredits: 90, chargedCredits: 330, routed: true, routeBaseCredits: 300, yields: { basic: 13 } })
    // A routed model whose route lists no price for the id: no charged price and no count, never the row's.
    expect(rows[1]).toMatchObject({ id: "gone", chargedCredits: null, routed: true, routeBaseCredits: null, yields: { basic: null } })
    expect(rows[2]).toMatchObject({ id: "a", chargedCredits: 99, routed: false })
  })
})
