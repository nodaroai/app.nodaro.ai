/**
 * The price list's admin routes (`/v1/admin/model-pricing`) where the
 * deployment hides its provider details (`HIDE_PROVIDER_DETAILS`): the routes
 * work in charged prices only (ee/billing/charged-price-entry.ts). The list and
 * every saved row carry what a run is charged in `credit_cost`, never the
 * stored price before the markup, and no provider cost; a price sent is a
 * charged price, stored as the price whose charge it is exactly, refused (400)
 * where no stored price is charged exactly it or where the platform sets it.
 * With the variable unset, the same fixtures answer exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ROW_ID = "11111111-1111-4111-8111-111111111111"

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  written: null as Record<string, unknown> | null,
  write: vi.fn(),
  stored: null as Record<string, unknown> | null,
  routed: {} as Record<string, number | undefined>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      // `not(column, "like", "%<end>")` leaves out the rows whose id ends so, as PostgREST does.
      const excluded: string[] = []
      const listed = () => h.rows.filter((row) => !excluded.some((end) => String((row as { model_identifier?: unknown }).model_identifier).endsWith(end)))
      const chain = {
        select: () => chain,
        order: () => chain,
        eq: () => chain,
        not: (_column: string, _operator: string, pattern: string) => (excluded.push(pattern.replace(/^%/, "")), chain),
        range: async () => ({ data: listed(), error: null, count: listed().length }),
        maybeSingle: async () => ({ data: h.stored, error: null }),
      }
      return chain
    },
  },
}))
vi.mock("@/ee/billing/model-pricing-write.js", () => ({
  writeModelPricing: async (...args: unknown[]) => (h.write(...args), { ok: true, row: h.written }),
}))
vi.mock("@/ee/billing/credits.js", () => ({
  invalidateModelPricingCache: vi.fn(),
  // Charged at the stored price + 10%, rounded up; a routed model at its route's price.
  getChargedPriceTable: async () => {
    const table = { base: () => undefined, charge: (_id: string, base: number) => Math.ceil((base * 110) / 100) }
    return { ...table, base: (id: string) => h.routed[id], routes: (id: string) => id in h.routed, unrouted: table }
  },
  chargedPriceTableFrom: (rows: ReadonlyMap<string, number>) => ({ base: (id: string) => rows.get(id), charge: (_id: string, base: number) => base }),
}))
vi.mock("@/lib/model-switch.js", () => ({ noteModelSwitch: () => {} }))
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({ requirePlatformOperator: async () => {}, isPlatformOperator: async () => true }))

import { adminModelPricingRoutes } from "../admin-model-pricing.js"
import { PRICE_SET_BY_PLATFORM } from "@/ee/billing/charged-price-entry.js"

const hide = (): void => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

const ROW = {
  id: ROW_ID,
  model_identifier: "flux",
  display_name: "Flux",
  provider_cost_usd: 0.04,
  credit_cost: 10,
  is_enabled: true,
  tier_restriction: "free",
  category: "image",
}
const { provider_cost_usd: _cost, ...ROW_WITHOUT_COST } = ROW

let app: FastifyInstance

beforeEach(async () => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
  h.rows = [ROW]
  h.written = ROW
  h.stored = null
  h.routed = { "video-model-a": 100 }
  h.write.mockReset()
  app = Fastify({ logger: false })
  await app.register(adminModelPricingRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  vi.unstubAllEnvs()
})

const list = () => app.inject({ method: "GET", url: "/v1/admin/model-pricing" })
const upsert = (creditCost = 10, modelIdentifier = "flux") =>
  app.inject({ method: "POST", url: "/v1/admin/model-pricing", payload: { modelIdentifier, displayName: "Flux", category: "image", creditCost } })
const toggle = () => app.inject({ method: "PUT", url: `/v1/admin/model-pricing/${ROW_ID}/toggle`, payload: { isEnabled: true } })
const writtenFields = () => (h.write.mock.calls.at(-1)?.[0] as { fields?: Record<string, unknown> } | undefined)?.fields

/** A price id named for a lane (`premium-direct`: a premium model on its maker's own API). */
const LANE_ROW = { ...ROW, id: "lane-row", model_identifier: "llm-chat:premium-direct", category: "llm" }

describe("unset: as before", () => {
  it("the list carries every row as the table holds it, byte for byte", async () => {
    expect((await list()).body).toBe(JSON.stringify({ data: [ROW], total: 1, limit: 100, offset: 0 }))
  })

  it("a price id named for a lane is listed and counted as any other", async () => {
    h.rows = [ROW, LANE_ROW]
    expect((await list()).body).toBe(JSON.stringify({ data: [ROW, LANE_ROW], total: 2, limit: 100, offset: 0 }))
  })

  it("a save stores the price sent; a save and a switch answer the row as written", async () => {
    expect((await upsert()).body).toBe(JSON.stringify({ data: ROW }))
    expect(writtenFields()).toStrictEqual({ display_name: "Flux", category: "image", credit_cost: 10, is_enabled: true, tier_restriction: "free" })
    expect(Object.keys(writtenFields()!)).toEqual(["display_name", "category", "credit_cost", "is_enabled", "tier_restriction"])
    expect((await toggle()).body).toBe(JSON.stringify({ data: ROW }))
  })
})

describe("hidden", () => {
  beforeEach(hide)

  it("a price id named for a lane is neither listed nor counted: its name tells that calls are routed", async () => {
    h.rows = [ROW, LANE_ROW]
    const res = await list()
    expect(res.json().total).toBe(1)
    expect(res.body).not.toContain("premium-direct")
  })

  it("the list carries charged prices only, each saying whether it is typed here", async () => {
    const res = await list()
    expect(res.body).not.toMatch(/provider_cost_usd/)
    expect(res.json()).toStrictEqual({ data: [{ ...ROW_WITHOUT_COST, credit_cost: 11, price_editable: true }], total: 1, limit: 100, offset: 0 })
    expect(Object.keys(res.json().data[0])).toEqual(["id", "model_identifier", "display_name", "credit_cost", "is_enabled", "tier_restriction", "category", "price_editable"])
    // The stored price is nowhere in the answer.
    expect(res.body).not.toMatch(/\b10\b/)
  })

  it("a save stores the price whose charge was sent, and answers the row as charged", async () => {
    h.written = { ...ROW, credit_cost: 9 }
    const saved = await upsert(10)
    expect(saved.statusCode).toBe(200)
    expect(writtenFields()).toStrictEqual({ display_name: "Flux", category: "image", credit_cost: 9, is_enabled: true, tier_restriction: "free" })
    expect(saved.json()).toStrictEqual({ data: { ...ROW_WITHOUT_COST, credit_cost: 10, price_editable: true } })
    expect(saved.body).not.toMatch(/provider_cost_usd|\b9\b/)
  })

  it("a price no stored price is charged exactly is a 400 with the nearest prices, and nothing is written", async () => {
    const res = await upsert(12)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toStrictEqual({
      error: {
        code: "validation_error",
        message: "A price of exactly 12 credits cannot be charged here. The nearest prices are 11 and 13 credits.",
        nearest: { below: 11, above: 13 },
      },
    })
    expect(h.write).not.toHaveBeenCalled()
  })

  it("a price the platform sets is a 400 that does not say why, and nothing is written", async () => {
    h.stored = { credit_cost: 5 }
    const res = await upsert(50, "video-model-a")
    expect(res.statusCode).toBe(400)
    expect(res.json()).toStrictEqual({ error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } })
    expect(res.body).not.toMatch(/rout/i)
    expect(h.write).not.toHaveBeenCalled()
  })

  it("a price the platform sets, sent as charged now, is left as it is and the rest is saved", async () => {
    h.stored = { credit_cost: 5 }
    h.written = { ...ROW, model_identifier: "video-model-a", credit_cost: 5 }
    const res = await upsert(110, "video-model-a")
    expect(res.statusCode).toBe(200)
    expect(writtenFields()).toStrictEqual({ display_name: "Flux", category: "image", is_enabled: true, tier_restriction: "free" })
    expect(res.json().data).toStrictEqual({ ...ROW_WITHOUT_COST, model_identifier: "video-model-a", credit_cost: 110, price_editable: false })
  })

  it("a switch still writes, and answers the row as charged", async () => {
    const switched = await toggle()
    expect(switched.statusCode).toBe(200)
    expect(switched.json()).toStrictEqual({ data: { ...ROW_WITHOUT_COST, credit_cost: 11, price_editable: true } })
  })
})
