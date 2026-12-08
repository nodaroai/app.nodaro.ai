/**
 * `tk.adminPricing` (ee/billing/admin-pricing.ts): a plugin's admin page reads
 * and saves the price list and its markups through the same functions as
 * Admin → Models and Admin → Settings, and reads the offers on sale.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const ACTOR = "00000000-0000-4000-8000-0000000000a1"
const ROW_ID = (id: string) => `00000000-0000-4000-8000-${id.length.toString().padStart(12, "0")}`

const h = vi.hoisted(() => ({
  pricing: new Map<string, { id: string; credit_cost: number; is_enabled: boolean; tier_restriction: string | null; admin_locked?: boolean }>(),
  writes: [] as Array<Record<string, unknown>>,
  settingsRows: new Map<string, { id: string; value: unknown }>(),
  audits: [] as Array<Record<string, unknown>>,
  upserts: [] as Array<Record<string, unknown>>,
  failSettingsRead: false,
  failPricingUpdate: null as string | null,
  settings: { cost_markup_percent: 10, service_margin_percent: {} as Record<string, number> } as Record<string, unknown>,
  readFailed: false,
  operator: true,
  plans: null as unknown,
}))

vi.mock("@/lib/supabase.js", () => {
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = []
    let inFilter: { col: string; vals: unknown[] } | null = null
    let patch: Record<string, unknown> | null = null
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = (col: string, v: unknown) => { filters.push([col, v]); return chain }
    chain.in = (col: string, vals: unknown[]) => { inFilter = { col, vals }; return chain }
    chain.update = (p: Record<string, unknown>) => { patch = p; return chain }
    chain.insert = (row: Record<string, unknown>) => {
      if (table === "admin_actions") h.audits.push(row)
      return { then: (resolve: (v: unknown) => void) => resolve({ error: null }) }
    }
    chain.upsert = (row: { key: string; value: unknown }) => {
      h.upserts.push(row as Record<string, unknown>)
      const existing = h.settingsRows.get(row.key)
      const id = existing?.id ?? `00000000-0000-4000-8000-${String(h.settingsRows.size + 100).padStart(12, "0")}`
      h.settingsRows.set(row.key, { id, value: row.value })
      return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) }
    }
    const key = () => filters.find(([c]) => c === "key")?.[1] as string
    const ident = () => filters.find(([c]) => c === "model_identifier")?.[1] as string
    chain.maybeSingle = async () => {
      if (table === "app_settings") {
        if (h.failSettingsRead) return { data: null, error: { message: "connection reset" } }
        const row = h.settingsRows.get(key())
        return { data: row ? { ...row } : null, error: null }
      }
      const row = h.pricing.get(ident())
      return { data: row ? { ...row } : null, error: null }
    }
    chain.single = async () => {
      // model_pricing update … select().single()
      const id = ident()
      if (h.failPricingUpdate === id) return { data: null, error: { message: "write refused" } }
      const row = h.pricing.get(id)
      if (!row) return { data: null, error: { code: "PGRST116", message: "no row" } }
      const next = { ...row, ...(patch ?? {}) } as typeof row
      h.pricing.set(id, next)
      return { data: { model_identifier: id, ...next }, error: null }
    }
    chain.then = (resolve: (v: unknown) => void) => {
      const rows = [...h.pricing.entries()].filter(([id]) => !inFilter || inFilter.vals.includes(id)).map(([id]) => ({ model_identifier: id }))
      resolve({ data: rows, error: null })
    }
    return chain
  }
  // The one write of the admin routes (model-pricing-write.ts → admin_write_model_pricing):
  // an update of an existing row, locked when the save changes its price.
  const rpc = async (fn: string, args: { p_op: string; p_identifier: string; p_fields: Record<string, unknown>; p_lock_on_price_change: boolean; p_actor: string; p_source: string }) => {
    h.writes.push({ fn, ...args })
    const id = args.p_identifier
    if (h.failPricingUpdate === id) return { data: null, error: { code: "XX000", message: "write refused" } }
    const row = h.pricing.get(id)
    if (!row) return { data: null, error: null }
    const changesPrice = "credit_cost" in args.p_fields && args.p_fields.credit_cost !== row.credit_cost
    const next = { ...row, ...args.p_fields, admin_locked: args.p_lock_on_price_change && changesPrice ? true : row.admin_locked } as typeof row
    h.pricing.set(id, next)
    return { data: { model_identifier: id, ...next }, error: null }
  }
  return { supabase: { from: vi.fn(from), rpc: vi.fn(rpc) } }
})
const settingsCache = vi.hoisted(() => ({ invalidate: vi.fn() }))
vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: async () => h.settings,
  settingsReadFailed: () => h.readFailed,
  invalidateSettingsCache: settingsCache.invalidate,
}))
const pricingCache = vi.hoisted(() => ({ invalidate: vi.fn() }))
vi.mock("@/ee/billing/credits.js", () => ({
  invalidateModelPricingCache: pricingCache.invalidate,
  // The platform's own seeded row of one id (an admin edit of the live row never moves it).
  STATIC_CREDIT_COSTS: { "seedance-2-5:8s:720p": 90 },
  // The charged price table as the default path reads it: rows, marked up at the settings in force.
  getChargedPriceTable: async () => {
    const { applyServiceMarkup } = await import("../service-margin.js")
    const table = {
      base: (id: string) => h.pricing.get(id)?.credit_cost,
      charge: (id: string, base: number) => applyServiceMarkup(base, h.settings as never, id),
    }
    // A model on the route lists the route's price; the default path is `unrouted`.
    return { base: (id: string) => (id.startsWith("routed:") ? 999 : table.base(id)), charge: table.charge, unrouted: table }
  },
}))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({ isPlatformOperator: vi.fn(async () => h.operator) }))
vi.mock("@/ee/billing/plans.js", () => ({ readBillingPlans: vi.fn(async () => h.plans) }))

const { adminPricingGet, adminPricingSet, adminPricingMarkupOf, adminPricingSetMarkup, adminPricingOffers } = await import("../admin-pricing.js")
const { isPlatformOperator } = await import("../../middleware/require-platform-operator.js")

const row = (credit_cost: number, id = "x") => ({ id: ROW_ID(id), credit_cost, is_enabled: true, tier_restriction: null })

beforeEach(() => {
  h.pricing = new Map([
    ["seedance-2-5:8s:720p", row(100, "a")],
    ["seedance-2-5:10s:720p", row(125, "bb")],
    ["seedance-2-5:8s:1080p", row(220, "ccc")],
  ])
  h.settingsRows = new Map([
    ["cost_markup_percent", { id: "00000000-0000-4000-8000-000000000201", value: 10 }],
    ["service_margin_percent", { id: "00000000-0000-4000-8000-000000000202", value: { "seedance-2-5:8s:1080p": 20 } }],
  ])
  h.settings = { cost_markup_percent: 10, service_margin_percent: { "seedance-2-5:8s:1080p": 20 } }
  h.audits = []
  h.writes = []
  h.upserts = []
  h.failSettingsRead = false
  h.failPricingUpdate = null
  h.readFailed = false
  h.operator = true
  h.plans = null
  settingsCache.invalidate.mockClear()
  pricingCache.invalidate.mockClear()
  vi.mocked(isPlatformOperator).mockClear()
})

async function refusal(p: Promise<unknown>): Promise<{ name: string; statusCode: number; body: { error: { code: string; message: string } } }> {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(Error)
  return err as never
}

describe("get: base and charged credits, as the default path prices them", () => {
  it("reads each id's row and its charge at the markup in force; an id priced nowhere is left out", async () => {
    expect(await adminPricingGet(["seedance-2-5:8s:720p", "seedance-2-5:8s:1080p", "no-such-id"])).toEqual([
      // `defaultCostUsd`: the default provider's figure for the send each id prices (admin-pricing-default-cost.test.ts).
      { id: "seedance-2-5:8s:720p", baseCredits: 100, chargedCredits: 110, seededBaseCredits: 90, defaultCostUsd: expect.closeTo(2.52, 10) },
      { id: "seedance-2-5:8s:1080p", baseCredits: 220, chargedCredits: 264, defaultCostUsd: expect.closeTo(6.32, 10) },
    ])
  })

  it("reads the default price even for a model the route lists, and refuses settings it could not read", async () => {
    h.pricing.set("routed:8s", row(40, "r"))
    expect(await adminPricingGet(["routed:8s"])).toEqual([{ id: "routed:8s", baseCredits: 40, chargedCredits: 44 }])
    h.readFailed = true
    await expect(adminPricingGet(["seedance-2-5:8s:720p"])).rejects.toThrow(/settings/)
  })

  it("asks for at most 1,000 ids, each a string", async () => {
    expect((await refusal(adminPricingGet(Array.from({ length: 1001 }, (_, i) => `m:${i}`)))).statusCode).toBe(400)
    expect((await refusal(adminPricingGet([42 as unknown as string]))).statusCode).toBe(400)
  })
})

describe("set: base credits saved as Admin → Models saves them", () => {
  it("updates each row, drops the price caches and files an audit row per row as the admin", async () => {
    await adminPricingSet([{ id: "seedance-2-5:8s:720p", baseCredits: 120 }, { id: "seedance-2-5:10s:720p", baseCredits: 150 }], ACTOR)
    expect(h.pricing.get("seedance-2-5:8s:720p")?.credit_cost).toBe(120)
    expect(h.pricing.get("seedance-2-5:10s:720p")?.credit_cost).toBe(150)
    expect(pricingCache.invalidate).toHaveBeenCalled()
    expect(isPlatformOperator).toHaveBeenCalledWith(ACTOR, "tk.adminPricing.set")
    expect(h.audits).toEqual([
      expect.objectContaining({ admin_user_id: ACTOR, action: "model_pricing_update", target_type: "model_pricing", target_id: ROW_ID("a"), payload: expect.objectContaining({ identifier: "seedance-2-5:8s:720p", before: expect.objectContaining({ credit_cost: 100 }), after: expect.objectContaining({ credit_cost: 120 }) }) }),
      expect.objectContaining({ admin_user_id: ACTOR, target_id: ROW_ID("bb"), payload: expect.objectContaining({ identifier: "seedance-2-5:10s:720p" }) }),
    ])
    // Through the one write of the admin routes: filed in the price list's history as the
    // admin's own save, and each row locked against later seeds (its price changed).
    expect(h.writes).toEqual([
      expect.objectContaining({ fn: "admin_write_model_pricing", p_op: "update", p_identifier: "seedance-2-5:8s:720p", p_fields: { credit_cost: 120 }, p_lock_on_price_change: true, p_actor: ACTOR, p_source: "admin" }),
      expect.objectContaining({ p_identifier: "seedance-2-5:10s:720p", p_fields: { credit_cost: 150 }, p_source: "admin" }),
    ])
    expect(h.pricing.get("seedance-2-5:8s:720p")?.admin_locked).toBe(true)
  })

  it("refuses an actor the admin routes would refuse, before anything is read or saved", async () => {
    h.operator = false
    const err = await refusal(adminPricingSet([{ id: "seedance-2-5:8s:720p", baseCredits: 1 }], ACTOR))
    expect(err).toMatchObject({ name: "PluginHttpError", statusCode: 403, body: { error: { code: "forbidden" } } })
    expect(h.pricing.get("seedance-2-5:8s:720p")?.credit_cost).toBe(100)
    expect(h.audits).toEqual([])
  })

  it("refuses what Admin → Models refuses: a fraction, a negative, an id twice; nothing is saved", async () => {
    for (const changes of [
      [{ id: "seedance-2-5:8s:720p", baseCredits: 1.5 }],
      [{ id: "seedance-2-5:8s:720p", baseCredits: -1 }],
      [{ id: "seedance-2-5:8s:720p", baseCredits: 1 }, { id: "seedance-2-5:8s:720p", baseCredits: 2 }],
      [{ id: "", baseCredits: 1 }],
    ]) {
      expect((await refusal(adminPricingSet(changes, ACTOR))).body.error.code).toBe("validation_error")
    }
    expect(h.audits).toEqual([])
  })

  it("an id with no price-list row is refused by name, and nothing is saved", async () => {
    const err = await refusal(adminPricingSet([{ id: "seedance-2-5:8s:720p", baseCredits: 120 }, { id: "not-a-row", baseCredits: 5 }], ACTOR))
    expect(err).toMatchObject({ statusCode: 404, body: { error: { code: "not_found" } } })
    expect(err.body.error.message).toContain("not-a-row")
    expect(h.pricing.get("seedance-2-5:8s:720p")?.credit_cost).toBe(100)
  })

  it("a database failure part way names what was saved and what was not", async () => {
    h.failPricingUpdate = "seedance-2-5:10s:720p"
    await expect(adminPricingSet([{ id: "seedance-2-5:8s:720p", baseCredits: 120 }, { id: "seedance-2-5:10s:720p", baseCredits: 150 }], ACTOR))
      .rejects.toThrow(/seedance-2-5:8s:720p.*saved.*seedance-2-5:10s:720p/s)
    expect(h.pricing.get("seedance-2-5:8s:720p")?.credit_cost).toBe(120)
  })
})

describe("markupOf: the percent in force, and the key it is kept under", () => {
  it("the global markup, or the longest service-margin prefix that covers the id", async () => {
    expect(await adminPricingMarkupOf("seedance-2-5:8s:720p")).toEqual({ percent: 10, key: "cost_markup_percent", source: "global" })
    expect(await adminPricingMarkupOf("seedance-2-5:8s:1080p")).toEqual({ percent: 20, key: "seedance-2-5:8s:1080p", source: "service" })
    h.settings = { ...h.settings, service_margin_percent: { "seedance-2-5": 15, "seedance-2-5:8s:1080p": 20 } }
    expect(await adminPricingMarkupOf("seedance-2-5:10s:720p")).toEqual({ percent: 15, key: "seedance-2-5", source: "service" })
  })

  it("never answers a fallback for settings it could not read", async () => {
    h.readFailed = true
    await expect(adminPricingMarkupOf("seedance-2-5:8s:720p")).rejects.toThrow(/settings/)
  })
})

describe("setMarkup: the same settings Admin → Settings edits", () => {
  it("a service-margin key is added to the map, the other keys kept, audited with what it replaced", async () => {
    await adminPricingSetMarkup("seedance-2-5:10s:720p", 12, ACTOR)
    expect(h.settingsRows.get("service_margin_percent")?.value).toEqual({ "seedance-2-5:8s:1080p": 20, "seedance-2-5:10s:720p": 12 })
    expect(h.upserts[0]).toMatchObject({ key: "service_margin_percent", updated_by: ACTOR })
    expect(settingsCache.invalidate).toHaveBeenCalled()
    expect(h.audits).toEqual([{
      admin_user_id: ACTOR, action: "markup_update", target_type: "app_setting", target_id: "00000000-0000-4000-8000-000000000202",
      payload: { setting: "service_margin_percent", key: "seedance-2-5:10s:720p", before: null, after: 12 },
    }])
  })

  it("an existing key's percent is replaced; the global key saves the global markup", async () => {
    await adminPricingSetMarkup("seedance-2-5:8s:1080p", 25, ACTOR)
    expect(h.settingsRows.get("service_margin_percent")?.value).toEqual({ "seedance-2-5:8s:1080p": 25 })
    expect(h.audits[0]).toMatchObject({ payload: { before: 20, after: 25 } })
    await adminPricingSetMarkup("cost_markup_percent", 11, ACTOR)
    expect(h.settingsRows.get("cost_markup_percent")?.value).toBe(11)
    expect(h.audits[1]).toMatchObject({ target_id: "00000000-0000-4000-8000-000000000201", payload: { setting: "cost_markup_percent", key: "cost_markup_percent", before: 10, after: 11 } })
  })

  it("null removes a service-margin key (its ids go back to the broader markup); the global markup cannot be removed", async () => {
    await adminPricingSetMarkup("seedance-2-5:8s:1080p", null, ACTOR)
    expect(h.settingsRows.get("service_margin_percent")?.value).toEqual({})
    expect(h.audits[0]).toMatchObject({ payload: { key: "seedance-2-5:8s:1080p", before: 20, after: null } })
    await expect(adminPricingSetMarkup("cost_markup_percent", null, ACTOR)).rejects.toThrow(/cannot be removed/)
  })

  it("refuses what the admin's rule refuses, and an actor the admin routes refuse", async () => {
    expect((await refusal(adminPricingSetMarkup("seedance-2-5", 501, ACTOR))).body.error).toMatchObject({ code: "validation_error" })
    expect((await refusal(adminPricingSetMarkup("cost_markup_percent", -1, ACTOR))).body.error.message).toMatch(/between 0 and 500/)
    expect((await refusal(adminPricingSetMarkup("  ", 10, ACTOR))).body.error.code).toBe("validation_error")
    h.operator = false
    expect((await refusal(adminPricingSetMarkup("seedance-2-5", 10, ACTOR))).statusCode).toBe(403)
    expect(h.upserts).toEqual([])
  })

  it("never writes the map over a read that failed (other keys would be lost)", async () => {
    h.failSettingsRead = true
    await expect(adminPricingSetMarkup("seedance-2-5", 10, ACTOR)).rejects.toThrow(/could not be read/)
    expect(h.upserts).toEqual([])
  })
})

describe("offers: every plan and pack on sale, as checkout charges them", () => {
  const usd = (amount: number) => ({ amount, currency: "USD" })
  const plans = () => ({
    ok: true,
    plans: {
      data: [
        { id: "free", prices: null, signupCredits: 300 },
        {
          id: "standard",
          prices: {
            monthly: { ...usd(29), priceId: "price_m", credits: { amount: 11000, per: "month" } },
            yearly: { ...usd(288), priceId: "price_y", perMonth: 24, credits: { amount: 11000, per: "month" } },
          },
        },
        { id: "pro", prices: { monthly: null, yearly: { ...usd(588), priceId: "price_py", perMonth: 49, credits: { amount: 23000, per: "month" } } } },
      ],
      topUps: [
        { id: "topup-10", credits: 3300, price: usd(10) },
        { id: "topup-25", credits: 8500, price: null },
        { id: "topup-50", credits: 17500, price: { amount: 50, currency: "EUR" } },
      ],
      topUpRange: { min: 5, max: 1000, currency: "USD" },
    },
  })

  it("lists each plan's monthly and yearly price with the credits it grants, then each pack; nothing unsellable", async () => {
    h.plans = plans()
    expect(await adminPricingOffers()).toEqual([
      { id: "standard:monthly", kind: "plan", interval: "monthly", usd: 29, usdPerMonth: 29, credits: 11000, creditsPerMonth: 11000 },
      { id: "standard:yearly", kind: "plan", interval: "yearly", usd: 288, usdPerMonth: 24, credits: 132000, creditsPerMonth: 11000 },
      { id: "pro:yearly", kind: "plan", interval: "yearly", usd: 588, usdPerMonth: 49, credits: 276000, creditsPerMonth: 23000 },
      { id: "topup-10", kind: "pack", usd: 10, credits: 3300 },
    ])
  })

  it("throws when the offers cannot be read: never an empty list on a guess", async () => {
    h.plans = { ok: false, code: "stripe_not_configured" }
    await expect(adminPricingOffers()).rejects.toThrow(/stripe_not_configured/)
  })
})
