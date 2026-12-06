/**
 * The admin price sheet's routes (ee/routes/admin-price-sheet.ts): the sheet,
 * one price as it would be charged at a price being typed, the price list's
 * history, a revert of a recorded change, and "follow the seeded price
 * again". Data only: no route refuses a price for what it is.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import type { PluginPriceSheet, PluginPriceSheetRow, PluginPriceSheetWhat } from "@/lib/private-plugins/types.js"
import type { PriceSheetRow } from "@/ee/billing/price-sheet.js"
import type { PriceSheet } from "@/ee/billing/price-sheet-read.js"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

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
  /** A loaded plugin's service of the words beside the prices; null: no plugin offers one. */
  priceSheet: null as { list?: (ask: unknown) => Promise<unknown>; open?: (ask: unknown) => Promise<unknown> } | null,
  /** Whether the operator gate lets the viewer through. */
  operator: true,
}))

vi.mock("@/lib/supabase.js", () => {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    let asked: unknown
    for (const name of ["select", "order", "limit", "or"]) chain[name] = () => chain
    chain.eq = (_column: string, value: unknown) => {
      asked = value
      return chain
    }
    chain.range = async (from: number) => ({ data: from === 0 ? h.rows : [], error: h.rowsError })
    chain.maybeSingle = async () => {
      // One row of the price list, by its id.
      if (table === "model_pricing") return h.rowsError ? { data: null, error: h.rowsError } : { data: h.rows.find((r) => r.model_identifier === asked) ?? null, error: null }
      return h.historyError ? { data: null, error: h.historyError } : { data: h.change, error: null }
    }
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
  getPluginServices: () => ({
    alternateRoutes: { priceFloor: (id: string) => h.floors[id] ?? null },
    ...(h.priceSheet ? { priceSheet: h.priceSheet } : {}),
  }),
}))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async () => { h.gates.push("requireAdmin") },
}))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({
  requirePlatformOperator: async () => { h.gates.push("requirePlatformOperator") },
  isPlatformOperator: async () => h.operator,
}))

const { adminPriceSheetRoutes } = await import("../admin-price-sheet.js")
const { isModelSwitchedOff, __resetModelSwitchForTests } = await import("@/lib/model-switch.js")
// Loaded once, before any test: its module graph is large, and a first load inside a test would count against that test's time.
const { adminPricingSheet } = await import("@/ee/billing/admin-pricing.js")
const { _resetBesideViewersForTests } = await import("@/ee/billing/price-sheet-beside.js")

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
  h.priceSheet = null
  h.operator = true
  _resetBesideViewersForTests()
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
          // An id of no model in the catalog names none.
          id: "model:5s:720p", category: "video", what: null, isEnabled: true, baseCredits: 500, chargedCredits: 550, routed: false, routeBaseCredits: null,
          seededBaseCredits: 80, adminLocked: true, floorCredits: 520, yields: { standard: 20 },
        }],
        // No plugin offers words beside the prices.
        beside: null,
      },
    })
  })

  describe("the words a plugin offers beside the prices (`beside`)", () => {
    const words = (en: string) => ({ en, he: `${en} (he)` })
    // Made-up figures and names: the sheet draws whatever it is given and knows nothing of what it means.
    const answer = () => ({
      columns: [{ key: "column-a", label: words("Column A") }],
      openTitle: words("Figures beside the price"),
      lines: {
        "model:5s:720p": { pays: words("Value 2"), cells: { "column-a": { value: words("Value 1") } }, mark: { tone: "good", label: words("Mark Y") } },
        "not-a-row": { pays: words("9") },
      },
    })
    const sheet = () => app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })

    beforeEach(() => {
      h.rows = [{ model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, category: "video", admin_locked: true }]
    })

    it("asks the plugin with every row at its saved price and the viewer, and answers its words cleaned, beside the unchanged rows", async () => {
      const list = vi.fn(async () => answer())
      h.priceSheet = { list }
      const data = (await sheet()).json().data
      expect(list).toHaveBeenCalledTimes(1)
      expect(list).toHaveBeenCalledWith({
        actorUserId: ADMIN,
        rows: [{ id: "model:5s:720p", category: "video", what: null, baseCredits: 500, chargedCredits: 550, routed: false, routeBaseCredits: null, seededBaseCredits: 80 }],
      })
      expect(data.beside).toEqual({
        columns: [{ key: "column-a", label: words("Column A") }],
        openTitle: words("Figures beside the price"),
        // A line of an id the sheet does not list is dropped.
        lines: { "model:5s:720p": { pays: words("Value 2"), cells: { "column-a": { value: words("Value 1") } }, mark: { tone: "good", label: words("Mark Y") } } },
      })
      expect(data.rows).toHaveLength(1)
      expect(data.rows[0]).toMatchObject({ id: "model:5s:720p", baseCredits: 500, chargedCredits: 550, floorCredits: null })
    })

    it("a plugin that fails, answers nothing usable, or a viewer the operator gate does not let through: the sheet answers as without one", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      h.priceSheet = { list: async () => { throw new Error("unreadable") } }
      expect((await sheet()).json().data).toMatchObject({ beside: null, rows: [{ id: "model:5s:720p" }] })
      h.priceSheet = { list: async () => "nonsense" }
      const res = await sheet()
      expect(res.statusCode).toBe(200)
      expect(res.json().data.beside).toBeNull()
      const list = vi.fn(async () => answer())
      h.priceSheet = { list }
      h.operator = false
      // The gate's verdict is kept a minute per viewer: a new verdict is a new minute.
      _resetBesideViewersForTests()
      expect((await sheet()).json().data.beside).toBeNull()
      expect(list).not.toHaveBeenCalled()
      warn.mockRestore()
    })
  })

  it("says what each id prices: the catalog's model by name, and the request read from the id's parts", async () => {
    const video = Object.values(MODEL_CATALOG).find((m) => m.kind === "video" && m.modes.includes("t2v"))
    if (!video) throw new Error("the catalog has no video model")
    h.rows = [
      { model_identifier: `${video.id}:10s:1080p`, credit_cost: 500, is_enabled: true, category: "video" },
      { model_identifier: `${video.id}:10s:no-such-part`, credit_cost: 500, is_enabled: true, category: "video" },
    ]
    const rows = (await app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })).json().data.rows
    expect(rows[0].what).toEqual({
      modelId: video.id, modelName: video.label, kind: "video", seconds: 10, resolution: "1080p", quality: null,
      withReference: false, withAudio: false, unit: { kind: "result" }, clean: true,
    })
    // A part that is not known: the model is still named, and the request is not read as whole.
    expect(rows[1].what).toMatchObject({ modelId: video.id, modelName: video.label, seconds: 10, clean: false })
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

describe("GET /v1/admin/model-pricing/sheet/price", () => {
  const ID = "model:5s:720p"
  const ask = (query: string) => app.inject({ method: "GET", url: `/v1/admin/model-pricing/sheet/price?${query}` })

  it("what a run would be charged at the price typed, and what each plan's credits give at it, for an admin; nothing is written", async () => {
    h.rows = [{ model_identifier: ID, credit_cost: 500, is_enabled: true, category: "video" }]
    const res = await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)
    expect(res.statusCode).toBe(200)
    expect(h.gates).toEqual(["requireAdmin"])
    // 300 marked up as a run is: 330; 11,000 a month gives 33 of them. The row's own 500 is not what is weighed.
    // No plugin offers words beside the open price.
    expect(res.json()).toEqual({ data: { id: ID, baseCredits: 300, chargedCredits: 330, routed: false, yields: { standard: 33 }, open: null } })
    expect(h.rpc).toEqual([])
  })

  describe("the words a plugin offers beside the open price (`open`)", () => {
    const words = (en: string) => ({ en, he: `${en} (he)` })
    const answer = () => ({
      sub: words("All per 5 seconds."),
      pays: words("Note 4"),
      paysFigure: words("Value 4"),
      figures: [{ label: words("Column A"), value: words("Value 1"), note: words("Note A") }],
      mark: { tone: "bad", title: words("Mark Z"), text: words("Note Z.") },
    })

    it("asks the plugin with the row at the price typed, what it is charged there, the saved price and the viewer, and answers its words cleaned", async () => {
      h.rows = [{ model_identifier: ID, credit_cost: 500, is_enabled: true, category: "video" }]
      const open = vi.fn(async () => ({ ...answer(), extra: "dropped", figures: [...answer().figures, { label: "not words" }] }))
      h.priceSheet = { open }
      const data = (await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)).json().data
      expect(open).toHaveBeenCalledTimes(1)
      expect(open).toHaveBeenCalledWith({
        actorUserId: ADMIN,
        // The price typed and what a run would be charged at it; the row's own category and seeded price.
        row: { id: ID, category: "video", what: null, baseCredits: 300, chargedCredits: 330, routed: false, routeBaseCredits: null, seededBaseCredits: 80 },
        saved: { baseCredits: 500, chargedCredits: 550 },
      })
      expect(data).toEqual({ id: ID, baseCredits: 300, chargedCredits: 330, routed: false, yields: { standard: 33 }, open: answer() })
    })

    it("a model on the alternate route is weighed at the route's price, typed and saved alike", async () => {
      h.rows = [{ model_identifier: ID, credit_cost: 500 }]
      h.routed = { [ID]: 1000 }
      const open = vi.fn(async () => answer())
      h.priceSheet = { open }
      await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)
      expect(open).toHaveBeenCalledWith({
        actorUserId: ADMIN,
        row: { id: ID, category: null, what: null, baseCredits: 300, chargedCredits: 1100, routed: true, routeBaseCredits: 1000, seededBaseCredits: 80 },
        saved: { baseCredits: 500, chargedCredits: 1100 },
      })
    })

    it("a plugin that fails, or a viewer the operator gate does not let through: the price answers as without one", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      h.rows = [{ model_identifier: ID, credit_cost: 500 }]
      h.priceSheet = { open: async () => { throw new Error("unreadable") } }
      const failed = await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)
      expect(failed.statusCode).toBe(200)
      expect(failed.json().data).toEqual({ id: ID, baseCredits: 300, chargedCredits: 330, routed: false, yields: { standard: 33 }, open: null })
      const open = vi.fn(async () => answer())
      h.priceSheet = { open }
      h.operator = false
      // The gate's verdict is kept a minute per viewer: a new verdict is a new minute.
      _resetBesideViewersForTests()
      expect((await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)).json().data.open).toBeNull()
      expect(open).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it("an id with no row is a 404 before the plugin is asked", async () => {
      const open = vi.fn(async () => answer())
      h.priceSheet = { open }
      expect((await ask("identifier=nope&baseCredits=10")).statusCode).toBe(404)
      expect(open).not.toHaveBeenCalled()
    })
  })

  it("a model on the alternate route is charged the route's price whatever is typed", async () => {
    h.rows = [{ model_identifier: ID, credit_cost: 500 }]
    h.routed = { [ID]: 1000 }
    const typed = (await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)).json().data
    expect(typed).toEqual({ id: ID, baseCredits: 300, chargedCredits: 1100, routed: true, yields: { standard: 10 }, open: null })
    // A route that lists no price for the id: no charged price and no count, never the typed one.
    h.routed = { [ID]: undefined }
    expect((await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)).json().data).toMatchObject({ chargedCredits: null, routed: true, yields: { standard: null } })
  })

  it("a price of 0 is charged 0 and has no count", async () => {
    h.rows = [{ model_identifier: ID, credit_cost: 500 }]
    expect((await ask(`identifier=${encodeURIComponent(ID)}&baseCredits=0`)).json().data).toEqual({ id: ID, baseCredits: 0, chargedCredits: 0, routed: false, yields: { standard: null }, open: null })
  })

  it("an id with no row in the price list is a 404", async () => {
    const res = await ask("identifier=nope&baseCredits=10")
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("an id or a price that is not one is a 400: nothing is guessed", async () => {
    h.rows = [{ model_identifier: ID, credit_cost: 500 }]
    const id = `identifier=${encodeURIComponent(ID)}`
    for (const query of [
      "baseCredits=10",
      "identifier=&baseCredits=10",
      `identifier=${"x".repeat(201)}&baseCredits=10`,
      id,
      `${id}&baseCredits=`,
      `${id}&baseCredits=-1`,
      `${id}&baseCredits=1.5`,
      `${id}&baseCredits=1e3`,
      `${id}&baseCredits=abc`,
      `${id}&baseCredits=2147483648`,
    ]) {
      const res = await ask(query)
      expect(res.statusCode, query).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    }
    // The column's own limit is a price like any other.
    expect((await ask(`${id}&baseCredits=2147483647`)).statusCode).toBe(200)
  })

  it("a failed read of the price list answers a general sentence, never the database's words", async () => {
    h.rowsError = { message: "boom: relation detail" }
    const res = await ask("identifier=a&baseCredits=10")
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("boom")
  })
})

describe("tk.adminPricing.sheet (ee/billing/admin-pricing.ts): the sheet a plugin reads", () => {
  it("is exactly what the route answers, routed rows and plans included: the two read through one function", async () => {
    h.rows = [
      { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, category: "video", admin_locked: true },
      { model_identifier: "other:1080p", credit_cost: 40, is_enabled: false, category: "image" },
    ]
    h.routed = { "model:5s:720p": 1000 }
    h.floors = { "other:1080p": 30 }
    const { beside, ...route } = (await app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })).json().data
    const sheet = await adminPricingSheet()
    // The route adds only the words a plugin offers beside the prices, which are not the sheet's own.
    expect(sheet).toEqual(route)
    expect(beside).toBeNull()
    expect(sheet).not.toHaveProperty("beside")
    expect(sheet.rows.map((r) => [r.id, r.routed, r.chargedCredits])).toEqual([["model:5s:720p", true, 1100], ["other:1080p", false, 44]])
  })

  it("never asks a plugin for its words: a plugin that reads the sheet to answer them would be asked again without end", async () => {
    const list = vi.fn(async () => null)
    const open = vi.fn(async () => null)
    h.priceSheet = { list, open }
    h.rows = [{ model_identifier: "model:5s:720p", credit_cost: 500 }]
    await adminPricingSheet()
    expect(list).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it("throws, never a partial sheet, when the price list cannot be read", async () => {
    h.rowsError = { message: "connection reset" }
    await expect(adminPricingSheet()).rejects.toThrow(/tk\.adminPricing\.sheet: the price list could not be read \(connection reset\)/)
  })

  it("is the contract's PluginPriceSheet, field for field (the plugin mirrors that type)", () => {
    // `what` came after the sheet did: a host from before it leaves the key out, so the contract has it optional
    // (a plugin must not read it unguarded), and this host always answers it.
    expectTypeOf<PluginPriceSheetRow["what"]>().toEqualTypeOf<PluginPriceSheetWhat | null | undefined>()
    expectTypeOf<Required<PluginPriceSheetRow>>().toEqualTypeOf<PriceSheetRow>()
    expectTypeOf<Omit<PluginPriceSheet, "rows">>().toEqualTypeOf<Omit<PriceSheet, "rows">>()
    expectTypeOf<PriceSheet>().toExtend<PluginPriceSheet>()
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

describe("POST /v1/admin/model-pricing/changes/:changeId/revert, the price alone (scope \"price\")", () => {
  // An old change: 500 -> 300, which also switched the model on. The price has moved again since.
  const old = {
    id: CHANGE, model_identifier: "model:5s:720p", change_kind: "updated",
    old_credit_cost: 500, new_credit_cost: 300, old_is_enabled: false, new_is_enabled: true,
    old_tier_restriction: "pro", new_tier_restriction: null, old_admin_locked: false, new_admin_locked: true,
    category: "video", source: "admin", changed_by: ADMIN, reason: null, reverts: null, changed_at: "2026-11-20T03:55:00+00:00",
  }
  const undo = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert`, payload })

  it("puts the price back to what it was before an old change, while the price is still the one the admin saw; the switch and the plan limit are not written", async () => {
    h.change = old
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, admin_locked: true, _kept: [] }, error: null }
    const res = await undo({ scope: "price", ifCurrentCredits: 420, reason: "back" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: true, admin_locked: true }, reverted: CHANGE, outcome: "reverted", kept: [] })
    expect(h.gates).toEqual(["requirePlatformOperator"])
    expect(h.rpc).toEqual([["admin_write_model_pricing", {
      p_op: "update", p_identifier: "model:5s:720p", p_row_id: null,
      // Only the price, though the change moved the switch and the plan limit too.
      p_fields: { credit_cost: 500 },
      p_lock_on_price_change: true, p_actor: ADMIN, p_source: "revert", p_reason: "back", p_reverts: CHANGE,
      // The database writes only while the price is still the 420 the admin saw (not the 300 the change left).
      p_expected: { credit_cost: 420 },
    }]])
    // The switch is not this undo's: nothing is noted of it here.
    expect(isModelSwitchedOff("model:5s:720p")).toBe(false)
  })

  it("a screen that is behind: the price is no longer the one the admin saw, so nothing is written and the answer says so with the price as it is", async () => {
    h.change = old
    // The database finds 450 where the admin saw 420, and leaves it.
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 450, _kept: ["credit_cost"] }, error: null }
    const res = await undo({ scope: "price", ifCurrentCredits: 420 })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      data: { model_identifier: "model:5s:720p", credit_cost: 450 }, reverted: null, outcome: "nothing", kept: ["credit_cost"],
      message: "The price changed meanwhile: it was not put back.",
    })
  })

  it("needs the price the admin saw: without it, or with one that is not a price, a 400 and nothing is read or written", async () => {
    h.change = old
    for (const payload of [
      { scope: "price" },
      { scope: "price", ifCurrentCredits: -1 },
      { scope: "price", ifCurrentCredits: 1.5 },
      { scope: "price", ifCurrentCredits: "420" },
      { scope: "everything", ifCurrentCredits: 420 },
      // The price seen guards an undo of the price alone: it is never dropped unread from another undo.
      { ifCurrentCredits: 420 },
    ]) {
      const res = await undo(payload)
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    }
    expect(h.rpc).toEqual([])
  })

  it("a change that moved no price, and a price already what it was before the change: nothing is written, and each says why", async () => {
    h.change = { ...old, old_credit_cost: 300, new_credit_cost: 300 }
    const still = await undo({ scope: "price", ifCurrentCredits: 420 })
    expect(still.json()).toMatchObject({ data: null, reverted: null, outcome: "nothing", kept: [], message: "Nothing to undo: this change moved nothing an undo puts back." })
    h.change = old
    const there = await undo({ scope: "price", ifCurrentCredits: 500 })
    expect(there.json()).toMatchObject({ data: null, reverted: null, outcome: "nothing", kept: [], message: "Nothing to undo: the price is already what it was before this change." })
    expect(h.rpc).toEqual([])
  })

  it("a row deleted since is created again as it was before the change, and says so", async () => {
    h.change = old
    h.rpcQueue = [{ data: null, error: null }]
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: false }, error: null }
    const res = await undo({ scope: "price", ifCurrentCredits: 420 })
    expect(res.json()).toMatchObject({ outcome: "recreated", reverted: CHANGE, data: { credit_cost: 500 } })
    expect(h.rpc.map(([, args]) => args.p_op)).toEqual(["update", "insert"])
  })

  it("an undo with no scope is unchanged: what the change moved goes back, each part while it holds what the change left", async () => {
    h.change = old
    h.rpcAnswer = { data: { model_identifier: "model:5s:720p", credit_cost: 500, is_enabled: false, _kept: [] }, error: null }
    await undo({})
    expect(h.rpc[0]?.[1]).toMatchObject({ p_fields: { credit_cost: 500, is_enabled: false, tier_restriction: "pro" }, p_expected: { credit_cost: 300, is_enabled: true, tier_restriction: null } })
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
