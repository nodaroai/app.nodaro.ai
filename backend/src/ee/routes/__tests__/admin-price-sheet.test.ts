/**
 * The admin price sheet's routes (ee/routes/admin-price-sheet.ts): the sheet,
 * the price list's history, a revert of a recorded change, and "follow the
 * seeded price again". Data only: no route refuses a price for what it is.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import type { PluginPriceSheet, PluginPriceSheetRow } from "@/lib/private-plugins/types.js"
import type { PriceSheetRow } from "@/ee/billing/price-sheet.js"
import type { PriceSheet } from "@/ee/billing/price-sheet-read.js"

const ADMIN = "00000000-0000-4000-8000-000000000002"
const CHANGE = "00000000-0000-4000-8000-0000000000c1"

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  rowsError: null as unknown,
  change: null as Record<string, unknown> | null,
  changes: [] as Array<Record<string, unknown>>,
  historyError: null as unknown,
  rpc: [] as Array<[string, Record<string, unknown>]>,
  rpcAnswer: { data: null as unknown, error: null as unknown },
  /** Answers given before rpcAnswer, one per call, in order. */
  rpcQueue: [] as Array<{ data: unknown; error: unknown }>,
  gates: [] as string[],
  floors: {} as Record<string, number>,
  /** Models on the alternate route, with the base price the route lists for each (undefined: listed at none). */
  routed: {} as Record<string, number | undefined>,
}))

vi.mock("@/lib/supabase.js", () => {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const name of ["select", "order", "limit", "eq", "or"]) chain[name] = () => chain
    chain.range = async (from: number) => ({ data: from === 0 ? h.rows : [], error: h.rowsError })
    chain.maybeSingle = async () => (h.historyError ? { data: null, error: h.historyError } : { data: h.change, error: null })
    chain.then = (resolve: (v: unknown) => void) => resolve(h.historyError ? { data: null, error: h.historyError } : { data: h.changes, error: null })
    if (table !== "model_pricing" && table !== "model_pricing_changes") throw new Error(`unexpected table ${table}`)
    return chain
  }
  return {
    supabase: {
      from: vi.fn(from),
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        h.rpc.push([fn, args])
        return h.rpcQueue.shift() ?? h.rpcAnswer
      }),
    },
  }
})
vi.mock("@/ee/billing/credits.js", () => ({
  STATIC_CREDIT_COSTS: { "model:5s:720p": 80 },
  invalidateModelPricingCache: vi.fn(),
  getChargedPriceTable: async () => {
    const table = { base: () => undefined, charge: (_id: string, base: number) => Math.ceil((base * 110) / 100) }
    return { ...table, base: (id: string) => h.routed[id], routes: (id: string) => id in h.routed, unrouted: table }
  },
}))
vi.mock("@/ee/billing/plans.js", () => ({
  readBillingPlans: async () => ({
    ok: true,
    plans: { data: [{ id: "standard", name: "Standard", prices: { monthly: { credits: { amount: 11000, per: "month" } }, yearly: null } }], topUps: [] },
  }),
}))
vi.mock("@/lib/private-plugins/services-registry.js", () => ({
  getPluginServices: () => ({ alternateRoutes: { priceFloor: (id: string) => h.floors[id] ?? null } }),
}))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async () => { h.gates.push("requireAdmin") },
}))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({
  requirePlatformOperator: async () => { h.gates.push("requirePlatformOperator") },
}))

const { adminPriceSheetRoutes } = await import("../admin-price-sheet.js")
const { isModelSwitchedOff, __resetModelSwitchForTests } = await import("@/lib/model-switch.js")

let app: FastifyInstance

beforeEach(async () => {
  h.rows = []
  h.rowsError = null
  h.change = null
  h.changes = []
  h.historyError = null
  h.rpc = []
  h.rpcAnswer = { data: null, error: null }
  h.rpcQueue = []
  h.gates = []
  h.floors = {}
  h.routed = {}
  __resetModelSwitchForTests([])
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => { req.userId = ADMIN })
  await app.register(adminPriceSheetRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  __resetModelSwitchForTests()
})

describe("GET /v1/admin/model-pricing/sheet", () => {
  it("every row with its charged and seeded price, lock, reported figure and plan yields", async () => {
    h.rows = [{ model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, category: "video", admin_locked: true }]
    h.floors = { "model:5s:720p": 520 }
    const res = await app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })
    expect(res.statusCode).toBe(200)
    expect(h.gates).toEqual(["requireAdmin"])
    expect(res.json()).toEqual({
      data: {
        plans: [{ id: "standard", name: "Standard", monthlyCredits: 11000 }],
        plansFrom: "on-sale",
        rows: [{
          id: "model:5s:720p", category: "video", isEnabled: true, baseCredits: 500, chargedCredits: 550, routed: false, routeBaseCredits: null,
          seededBaseCredits: 80, adminLocked: true, floorCredits: 520, yields: { standard: 20 },
        }],
      },
    })
  })

  it("a model on the alternate route lists the route's price and its counts, marked routed; the row keeps its own", async () => {
    h.rows = [{ model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, category: "video" }]
    h.routed = { "model:5s:720p": 1000 }
    const [row] = (await app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })).json().data.rows
    expect(row).toMatchObject({ baseCredits: 500, chargedCredits: 1100, routed: true, routeBaseCredits: 1000, yields: { standard: 10 } })
  })

  it("a failed read of the price list is an error with a general sentence, never a partial sheet or the database's words", async () => {
    h.rowsError = { message: "boom: relation detail" }
    const res = await app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
    expect(res.body).not.toContain("boom")
  })
})

describe("tk.adminPricing.sheet (ee/billing/admin-pricing.ts): the sheet a plugin reads", () => {
  it("is exactly what the route answers, routed rows and plans included: the two read through one function", async () => {
    const { adminPricingSheet } = await import("@/ee/billing/admin-pricing.js")
    h.rows = [
      { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, category: "video", admin_locked: true },
      { model_identifier: "other:1080p", credit_cost: 40, is_enabled: false, category: "image" },
    ]
    h.routed = { "model:5s:720p": 1000 }
    h.floors = { "other:1080p": 30 }
    const route = (await app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })).json().data
    const sheet = await adminPricingSheet()
    expect(sheet).toEqual(route)
    expect(sheet.rows.map((r) => [r.id, r.routed, r.chargedCredits])).toEqual([["model:5s:720p", true, 1100], ["other:1080p", false, 44]])
  })

  it("throws, never a partial sheet, when the price list cannot be read", async () => {
    const { adminPricingSheet } = await import("@/ee/billing/admin-pricing.js")
    h.rowsError = { message: "connection reset" }
    await expect(adminPricingSheet()).rejects.toThrow(/tk\.adminPricing\.sheet: the price list could not be read \(connection reset\)/)
  })

  it("is the contract's PluginPriceSheet, field for field (the plugin mirrors that type)", () => {
    expectTypeOf<PluginPriceSheetRow>().toEqualTypeOf<PriceSheetRow>()
    expectTypeOf<PluginPriceSheet>().toEqualTypeOf<PriceSheet>()
  })
})

describe("GET /v1/admin/model-pricing/changes", () => {
  it("answers a page of the history", async () => {
    h.changes = [{ id: CHANGE, model_identifier: "a", changed_at: "2026-12-04T03:55:00+00:00" }]
    const res = await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes?identifier=a&limit=10" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: h.changes, next: null })
    expect(h.gates).toEqual(["requireAdmin"])
  })

  it("a bad limit or cursor is a 400; a database without the history yet is a 503", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes?limit=0" })).statusCode).toBe(400)
    expect((await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes?cursor=nope" })).statusCode).toBe(400)
    h.historyError = { code: "42P01", message: "relation does not exist" }
    const res = await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes" })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("not_available")
  })
})

describe("POST /v1/admin/model-pricing/changes/:changeId/revert", () => {
  const recorded = {
    id: CHANGE, model_identifier: "model:5s:720p", change_kind: "updated",
    old_credit_cost: 500, new_credit_cost: 300, old_is_enabled: false, new_is_enabled: true,
    old_tier_restriction: null, new_tier_restriction: null, old_admin_locked: false, new_admin_locked: true,
    category: "video", source: "admin", changed_by: ADMIN, reason: null, reverts: null, changed_at: "2026-12-04T03:55:00+00:00",
  }

  it("puts back what the change moved, recorded as a revert of that change, as the money gate allows", async () => {
    h.change = recorded
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: false, _kept: [] }, error: null }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert`, payload: { reason: "back" } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: false }, reverted: CHANGE, outcome: "reverted", kept: [] })
    expect(h.gates).toEqual(["requirePlatformOperator"])
    expect(h.rpc).toEqual([["admin_write_model_pricing", {
      p_op: "update", p_identifier: "model:5s:720p", p_row_id: null,
      p_fields: { credit_cost: 500, is_enabled: false },
      p_lock_on_price_change: true, p_actor: ADMIN, p_source: "revert", p_reason: "back", p_reverts: CHANGE,
      // Each column goes back only while it still holds what the change left in it.
      p_expected: { credit_cost: 300, is_enabled: true },
    }]])
    // The switch it put back hides the model here at once.
    expect(isModelSwitchedOff("model:5s:720p")).toBe(true)
  })

  it("a price change undone after the model was switched off since: the switch is not touched, here or in the row", async () => {
    // Day 1: 300 -> 200, the switch on throughout. Since then the model was switched off (another change).
    h.change = { ...recorded, old_credit_cost: 300, new_credit_cost: 200, old_is_enabled: true, new_is_enabled: true, old_tier_restriction: null, new_tier_restriction: null }
    __resetModelSwitchForTests(["model:5s:720p"])
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 300, is_enabled: false, tier_restriction: "pro" }, error: null }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(200)
    expect(h.rpc[0]?.[1]).toMatchObject({ p_op: "update", p_fields: { credit_cost: 300 } })
    expect(isModelSwitchedOff("model:5s:720p")).toBe(true)
  })

  it("a column changed again since the change is kept, and the answer names it", async () => {
    h.change = recorded
    // The database left the switch: it was changed again since the change being undone.
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, _kept: ["is_enabled"] }, error: null }
    __resetModelSwitchForTests([])
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.json()).toEqual({ data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true }, reverted: CHANGE, outcome: "reverted", kept: ["is_enabled"] })
    // The switch it did not set is not noted here.
    expect(isModelSwitchedOff("model:5s:720p")).toBe(false)
  })

  it("an update of a row deleted since creates the row again as it was before the change, and says so", async () => {
    h.change = recorded
    h.rpcQueue = [{ data: null, error: null }]
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: false }, error: null }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ outcome: "recreated", reverted: CHANGE, data: { credit_cost: 500 } })
    expect(h.rpc[1]?.[1]).toMatchObject({
      p_op: "insert", p_fields: { credit_cost: 500, is_enabled: false, tier_restriction: null, category: "video" }, p_source: "revert", p_reverts: CHANGE,
    })
  })

  it("a row deleted since that somebody created again meanwhile is left as it is, and the answer says so", async () => {
    h.change = recorded
    // The update finds no row; the insert finds one created meanwhile, and writes nothing.
    h.rpcQueue = [{ data: null, error: null }, { data: null, error: null }]
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ outcome: "exists", reverted: null, message: "This price was created again meanwhile: nothing was changed." })
    expect(h.rpc.map(([, args]) => args.p_op)).toEqual(["update", "insert"])
  })

  it("an undo of a change that moved only the price, after the price changed again, undid nothing and says so (never 'undone')", async () => {
    h.change = { ...recorded, old_is_enabled: true, new_is_enabled: true }
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 420, _kept: ["credit_cost"] }, error: null }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ outcome: "nothing", reverted: null, kept: ["credit_cost"], message: "Nothing was undone: what the change moved has changed again since." })
  })

  it("two admins undo the same change: the first undoes it, the second is told nothing was undone", async () => {
    h.change = { ...recorded, old_is_enabled: true, new_is_enabled: true }
    // The database checks under the row's lock: the first finds the price the change left, the second finds it back already.
    h.rpcQueue = [
      { data: { model_identifier: "model:5s:720p", credit_cost: 500, _kept: [] }, error: null },
      { data: { model_identifier: "model:5s:720p", credit_cost: 500, _kept: ["credit_cost"] }, error: null },
    ]
    const first = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    const second = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(first.json()).toMatchObject({ outcome: "reverted", reverted: CHANGE, kept: [] })
    expect(second.json()).toMatchObject({ outcome: "nothing", reverted: null, kept: ["credit_cost"] })
    // Both asked with the price the change left: only the database tells them apart.
    expect(h.rpc.map(([, args]) => args.p_expected)).toEqual([{ credit_cost: 300 }, { credit_cost: 300 }])
  })

  it("a change that moved nothing an undo puts back says so, and writes nothing", async () => {
    h.change = { ...recorded, old_credit_cost: 300, new_credit_cost: 300, old_is_enabled: true, new_is_enabled: true }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ outcome: "nothing", reverted: null, message: "Nothing to undo: this change moved nothing an undo puts back." })
    expect(h.rpc).toEqual([])
  })

  it("a write that fails answers a general sentence and logs the database's", async () => {
    h.change = recorded
    h.rpcAnswer = { data: null, error: { code: "XX000", message: "deadlock detected on model_pricing" } }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("deadlock")
  })

  it("an unknown change is a 404 and nothing is written; a malformed id a 400", async () => {
    expect((await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })).statusCode).toBe(404)
    expect((await app.inject({ method: "POST", url: "/v1/admin/model-pricing/changes/nope/revert" })).statusCode).toBe(400)
    expect(h.rpc).toEqual([])
  })

  it("a revert of a change that created the row deletes it", async () => {
    h.change = { ...recorded, change_kind: "created", old_credit_cost: null, old_is_enabled: null, old_admin_locked: null }
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p" }, error: null }
    const res = await app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert` })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: null, reverted: CHANGE, outcome: "reverted", kept: [] })
    expect(h.rpc[0]?.[1]).toMatchObject({ p_op: "delete", p_source: "revert", p_reverts: CHANGE })
  })
})

describe("POST /v1/admin/models/:identifier/pricing/follow-seeded", () => {
  it("clears the lock and returns the row to its seeded price, recorded as the admin's unlock", async () => {
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 80, admin_locked: false }, error: null }
    const res = await app.inject({ method: "POST", url: "/v1/admin/models/model:5s:720p/pricing/follow-seeded", payload: { reason: "back to the list" } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { model_identifier: "model:5s:720p", credit_cost: 80, admin_locked: false }, seededCredits: 80 })
    expect(h.gates).toEqual(["requirePlatformOperator"])
    expect(h.rpc).toEqual([["admin_write_model_pricing", {
      p_op: "update", p_identifier: "model:5s:720p", p_row_id: null, p_fields: { admin_locked: false, credit_cost: 80 },
      p_lock_on_price_change: false, p_actor: ADMIN, p_source: "unlock", p_reason: "back to the list", p_reverts: null,
    }]])
  })

  it("an id the platform seeds no price for keeps its price and is unlocked; a missing row is a 404", async () => {
    h.rpcAnswer = { data: { model_identifier: "plugin-only", credit_cost: 40, admin_locked: false }, error: null }
    const res = await app.inject({ method: "POST", url: "/v1/admin/models/plugin-only/pricing/follow-seeded" })
    expect(res.json().seededCredits).toBeNull()
    expect(h.rpc[0]?.[1]).toMatchObject({ p_fields: { admin_locked: false } })
    h.rpcAnswer = { data: null, error: null }
    expect((await app.inject({ method: "POST", url: "/v1/admin/models/nope/pricing/follow-seeded" })).statusCode).toBe(404)
  })
})
