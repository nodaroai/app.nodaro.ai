/**
 * The admin price sheet (ee/routes/admin-price-sheet.ts) where the deployment
 * hides its provider details (`HIDE_PROVIDER_DETAILS`): it works in charged
 * prices only (ee/billing/charged-price-entry.ts, price-sheet-charged.ts).
 *
 * What must hold, hidden:
 *  - no answer carries a stored price (before the markup), a seeded stored
 *    price, a markup, the alternate route's mark or price, or a floor: the
 *    sheet, the open price, the history and every price-list row are in
 *    charged prices, and the plugin is never asked for its words;
 *  - the open price is weighed at a charged price; one that cannot be charged
 *    exactly answers the nearest prices that can be;
 *  - an undo of a price is guarded by the charged price shown, and puts back
 *    the stored price the history line was charged from;
 *  - a price the platform sets (here, a model on the alternate route) is read
 *    only: an undo or a "follow the seeded price" of it answers 400, with a
 *    sentence that never says why;
 *  - the sheet a plugin reads (`tk.adminPricing.sheet`) stays complete.
 * And with the variable unset, the same fixtures answer exactly as before,
 * byte for byte.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ADMIN = "00000000-0000-4000-8000-000000000002"
const CHANGE = "00000000-0000-4000-8000-0000000000c1"
/** A model on the alternate route: its price is set by the platform. */
const ID = "model:5s:720p"
/** A model priced by its own row: its price is typed. */
const PLAIN = "other:1080p"

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  changes: [] as Array<Record<string, unknown>>,
  change: null as Record<string, unknown> | null,
  rpcAnswer: { data: null as unknown, error: null as unknown },
  floors: {} as Record<string, number>,
  routed: {} as Record<string, number | undefined>,
  priceSheet: null as { list?: (ask: unknown) => Promise<unknown>; open?: (ask: unknown) => Promise<unknown> } | null,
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
    chain.range = async (from: number) => ({ data: from === 0 ? h.rows : [], error: null })
    chain.maybeSingle = async () =>
      table === "model_pricing" ? { data: h.rows.find((r) => r.model_identifier === asked) ?? null, error: null } : { data: h.change, error: null }
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: h.changes, error: null })
    if (table !== "model_pricing" && table !== "model_pricing_changes") throw new Error(`unexpected table ${table}`)
    return chain
  }
  return { supabase: { from: vi.fn(from), rpc: vi.fn(async () => h.rpcAnswer) } }
})
vi.mock("@/ee/billing/credits.js", () => ({
  STATIC_CREDIT_COSTS: { "model:5s:720p": 80, "other:1080p": 30 },
  invalidateModelPricingCache: vi.fn(),
  getChargedPriceTable: async () => {
    const table = { base: () => undefined, charge: (_id: string, base: number) => Math.ceil((base * 110) / 100) }
    return { ...table, base: (id: string) => h.routed[id], routes: (id: string) => id in h.routed, unrouted: table }
  },
  // The table's rule for a row alone: every id here is priced by its own row.
  chargedPriceTableFrom: (rows: ReadonlyMap<string, number>) => ({ base: (id: string) => rows.get(id), charge: (_id: string, base: number) => base }),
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
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({ requirePlatformOperator: async () => {}, isPlatformOperator: async () => true }))

const { adminPriceSheetRoutes } = await import("../admin-price-sheet.js")
const { __resetModelSwitchForTests } = await import("@/lib/model-switch.js")
const { adminPricingSheet } = await import("@/ee/billing/admin-pricing.js")
const { _resetBesideViewersForTests } = await import("@/ee/billing/price-sheet-beside.js")
const { PRICE_SET_BY_PLATFORM } = await import("@/ee/billing/charged-price-entry.js")
const { supabase } = await import("@/lib/supabase.js")
const rpc = supabase.rpc as unknown as Mock

const hide = (): void => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

const words = (en: string) => ({ en, he: `${en} (he)` })
// Made-up words: the sheet draws whatever it is given and knows nothing of what it means.
const BESIDE = {
  columns: [{ key: "column-a", label: words("Column A") }],
  openTitle: words("Figures beside the price"),
  lines: { [ID]: { pays: words("Value 2"), cells: { "column-a": { value: words("Value 1") } }, mark: { tone: "good", label: words("Mark Y") } } },
}
const OPEN = {
  sub: words("All per 5 seconds."),
  pays: words("Note 4"),
  paysFigure: words("Value 4"),
  figures: [{ label: words("Column A"), value: words("Value 1"), note: words("Note A") }],
  mark: { tone: "bad", title: words("Mark Z"), text: words("Note Z.") },
}

/** A routed model with a reported floor beside a plain one. */
const ROWS = [
  { model_identifier: ID, credit_cost: 500, is_enabled: true, category: "video", admin_locked: true },
  { model_identifier: PLAIN, credit_cost: 40, is_enabled: false, category: "image" },
]
/** A saved row as the price list holds it, its provider cost included. */
const SAVED_ROW = { model_identifier: ID, credit_cost: 80, provider_cost_usd: 0.12, admin_locked: false }
const { provider_cost_usd: _cost, ...SAVED_ROW_WITHOUT_COST } = SAVED_ROW
/** The stored prices of the fixtures (before the markup) and the seeded ones: none may reach a hidden answer. */
const STORED_FIGURES = [500, 40, 80, 30]

type Words = (ask: unknown) => Promise<unknown>

let app: FastifyInstance
let list: Mock<Words>
let open: Mock<Words>

beforeEach(async () => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
  h.rows = ROWS
  h.changes = []
  h.change = null
  h.rpcAnswer = { data: null, error: null }
  h.floors = { [PLAIN]: 30 }
  h.routed = { [ID]: 1000 }
  rpc.mockClear()
  list = vi.fn<Words>(async () => BESIDE)
  open = vi.fn<Words>(async () => OPEN)
  h.priceSheet = { list, open }
  _resetBesideViewersForTests()
  __resetModelSwitchForTests([])
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = ADMIN
  })
  await app.register(adminPriceSheetRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  __resetModelSwitchForTests()
  vi.unstubAllEnvs()
})

const sheet = () => app.inject({ method: "GET", url: "/v1/admin/model-pricing/sheet" })
const priceAt = (query: string) => app.inject({ method: "GET", url: `/v1/admin/model-pricing/sheet/price?${query}` })
const openPrice = () => priceAt(`identifier=${encodeURIComponent(ID)}&baseCredits=300`)

/** Every key and every number in an answer, wherever it sits. */
function walk(value: unknown, keys: Set<string> = new Set(), numbers: Set<number> = new Set()): { keys: Set<string>; numbers: Set<number> } {
  if (typeof value === "number") numbers.add(value)
  else if (Array.isArray(value)) for (const item of value) walk(item, keys, numbers)
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      keys.add(key)
      walk(item, keys, numbers)
    }
  }
  return { keys, numbers }
}

/** What no hidden answer may carry: a stored or seeded price, the route, a floor, a markup, a cost. */
function expectChargedOnly(body: string): void {
  expect(body).not.toMatch(/[bB]aseCredits|routed|routeBase|floorCredits|beside|markup|margin|provider_cost/)
  const { numbers } = walk(JSON.parse(body))
  for (const stored of STORED_FIGURES) expect(numbers.has(stored)).toBe(false)
}

const ROUTED_ROW = {
  id: ID, category: "video", what: null, isEnabled: true, baseCredits: 500, chargedCredits: 1100, routed: true, routeBaseCredits: 1000,
  seededBaseCredits: 80, adminLocked: true, floorCredits: null, yields: { standard: 10 },
}
const PLAIN_ROW = {
  id: PLAIN, category: "image", what: null, isEnabled: false, baseCredits: 40, chargedCredits: 44, routed: false, routeBaseCredits: null,
  seededBaseCredits: 30, adminLocked: false, floorCredits: 30, yields: { standard: 250 },
}

describe("GET /v1/admin/model-pricing/sheet", () => {
  it("unset: every row with its route mark, route price and floor, and the plugin's words beside them, byte for byte", async () => {
    const res = await sheet()
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(res.body).toBe(JSON.stringify({ data: { plans: data.plans, plansFrom: data.plansFrom, rows: [ROUTED_ROW, PLAIN_ROW], beside: BESIDE } }))
    expect(list).toHaveBeenCalledTimes(1)
  })

  it("hidden: charged prices only, whether each is typed here, and the plugin is never asked", async () => {
    const plain = (await sheet()).json().data
    hide()
    const res = await sheet()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toStrictEqual({
      data: {
        prices: "charged",
        plans: plain.plans,
        plansFrom: plain.plansFrom,
        rows: [
          { id: ID, category: "video", what: null, isEnabled: true, chargedCredits: 1100, seededChargedCredits: null, adminLocked: true, priceEditable: false, yields: { standard: 10 } },
          { id: PLAIN, category: "image", what: null, isEnabled: false, chargedCredits: 44, seededChargedCredits: 33, adminLocked: false, priceEditable: true, yields: { standard: 250 } },
        ],
      },
    })
    expectChargedOnly(res.body)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it("hidden: the sheet a plugin reads stays complete, stored prices, routed rows and floors included", async () => {
    hide()
    const read = await adminPricingSheet()
    expect(read.rows).toEqual([ROUTED_ROW, PLAIN_ROW])
  })
})

describe("GET /v1/admin/model-pricing/sheet/price", () => {
  it("unset: the price at the price typed with its route mark and the plugin's words", async () => {
    const res = await openPrice()
    expect(res.body).toBe(JSON.stringify({ data: { id: ID, baseCredits: 300, chargedCredits: 1100, routed: true, yields: { standard: 10 }, open: OPEN } }))
    expect(open).toHaveBeenCalledTimes(1)
  })

  it("hidden: weighed at a charged price typed, with its plan yields and nothing else", async () => {
    hide()
    const res = await priceAt(`identifier=${encodeURIComponent(PLAIN)}&chargedCredits=44`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toStrictEqual({ data: { id: PLAIN, chargedCredits: 44, yields: { standard: 250 }, nearest: null } })
    expectChargedOnly(res.body)
    expect(open).not.toHaveBeenCalled()
  })

  it("hidden: a price that cannot be charged exactly answers the nearest ones that can, and no yields", async () => {
    hide()
    const res = await priceAt(`identifier=${encodeURIComponent(PLAIN)}&chargedCredits=45`)
    expect(res.json()).toStrictEqual({ data: { id: PLAIN, chargedCredits: 45, yields: { standard: null }, nearest: { below: 44, above: 46 } } })
  })

  it("hidden: a stored price is never weighed", async () => {
    hide()
    for (const query of [`identifier=${encodeURIComponent(PLAIN)}&baseCredits=40`, `identifier=${encodeURIComponent(PLAIN)}&baseCredits=40&chargedCredits=44`]) {
      const res = await priceAt(query)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    }
  })

  it("hidden: a price the platform sets is not typed here, and the answer does not say why", async () => {
    hide()
    const res = await priceAt(`identifier=${encodeURIComponent(ID)}&chargedCredits=1100`)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toStrictEqual({ error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } })
    expect(res.body).not.toMatch(/rout/i)
  })

  it("hidden: an id the price list does not have is a 404", async () => {
    hide()
    expect((await priceAt("identifier=nothing-here&chargedCredits=10")).statusCode).toBe(404)
  })
})

describe("GET /v1/admin/model-pricing/changes", () => {
  const change = (id: string, oldCost: number | null, newCost: number | null, reason: string | null) => ({
    id: CHANGE, model_identifier: id, change_kind: "updated", old_credit_cost: oldCost, new_credit_cost: newCost,
    changed_at: "2026-12-04T03:55:00+00:00", source: "admin", reason,
  })

  it("unset: a page of the history as recorded, byte for byte", async () => {
    h.changes = [change(PLAIN, 40, 50, "Follows the replicate price"), change(ID, 500, 300, null)]
    const res = await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes" })
    expect(res.body).toBe(JSON.stringify({ data: h.changes, next: null }))
  })

  it("hidden: each price as charged under today's rule, said on every line; none for a price the platform sets", async () => {
    hide()
    h.changes = [change(PLAIN, 40, 50, null), change(ID, 500, 300, null), change(PLAIN, null, 40, "Back to the list")]
    const res = await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes" })
    expect(res.json()).toStrictEqual({
      data: [
        { ...change(PLAIN, 44, 55, null), charged_at_current_rule: true },
        { ...change(ID, null, null, null), charged_at_current_rule: true },
        { ...change(PLAIN, null, 44, "Back to the list"), charged_at_current_rule: true },
      ],
      next: null,
    })
    expectChargedOnly(res.body)
  })

  it("hidden: a change's reason names no provider", async () => {
    hide()
    h.changes = [change(PLAIN, 40, 50, "Follows the replicate price")]
    const { data } = (await app.inject({ method: "GET", url: "/v1/admin/model-pricing/changes" })).json()
    expect(data[0].reason).not.toMatch(/replicate/i)
    expect(data[0].reason.length).toBeGreaterThan(0)
  })
})

describe("writes: undo and follow the seeded price", () => {
  const recorded = (id: string, oldCost: number, newCost: number, more: Record<string, unknown> = {}) => ({
    id: CHANGE, model_identifier: id, change_kind: "updated", old_credit_cost: oldCost, new_credit_cost: newCost, old_is_enabled: true, new_is_enabled: true,
    old_tier_restriction: null, new_tier_restriction: null, old_admin_locked: false, new_admin_locked: true,
    category: "video", source: "admin", changed_by: ADMIN, reason: null, reverts: null, changed_at: "2026-12-04T03:55:00+00:00", ...more,
  })
  const revert = (payload: Record<string, unknown> = {}) => app.inject({ method: "POST", url: `/v1/admin/model-pricing/changes/${CHANGE}/revert`, payload })
  const followSeeded = (id: string) => app.inject({ method: "POST", url: `/v1/admin/models/${encodeURIComponent(id)}/pricing/follow-seeded`, payload: {} })
  const sentFields = () => (rpc.mock.calls.at(-1)?.[1] as { p_fields?: unknown } | undefined)?.p_fields
  const sentExpected = () => (rpc.mock.calls.at(-1)?.[1] as { p_expected?: unknown } | undefined)?.p_expected

  beforeEach(() => {
    h.change = recorded(ID, 500, 300)
    h.rpcAnswer = { data: { ...SAVED_ROW, _kept: [] }, error: null }
  })

  it("unset: the row as written, its provider cost included, byte for byte", async () => {
    expect((await revert()).body).toBe(JSON.stringify({ data: SAVED_ROW, reverted: CHANGE, outcome: "reverted", kept: [] }))
    expect((await followSeeded(ID)).body).toBe(JSON.stringify({ data: SAVED_ROW, seededCredits: 80 }))
  })

  it("unset: a price the platform would set is undone as before (nothing is refused)", async () => {
    expect((await revert({ scope: "price", ifCurrentCredits: 300 })).statusCode).toBe(200)
    expect(sentFields()).toEqual({ credit_cost: 500 })
    expect(sentExpected()).toEqual({ credit_cost: 300 })
  })

  it("hidden: an undo puts back the stored price the line was charged from, the row answered in charged prices", async () => {
    hide()
    h.change = recorded(PLAIN, 40, 50)
    h.rpcAnswer = { data: { model_identifier: PLAIN, credit_cost: 40, provider_cost_usd: 0.12, admin_locked: true, _kept: [] }, error: null }
    const res = await revert()
    expect(sentFields()).toEqual({ credit_cost: 40 })
    expect(res.json()).toStrictEqual({
      data: { model_identifier: PLAIN, credit_cost: 44, admin_locked: true, price_editable: true },
      reverted: CHANGE,
      outcome: "reverted",
      kept: [],
    })
    expectChargedOnly(res.body)
  })

  it("hidden: an undo of the price alone is guarded by the stored price whose charge was shown", async () => {
    hide()
    h.change = recorded(PLAIN, 40, 50)
    h.rpcAnswer = { data: { model_identifier: PLAIN, credit_cost: 40, admin_locked: true, _kept: [] }, error: null }
    const res = await revert({ scope: "price", ifCurrentCredits: 55 })
    expect(res.statusCode).toBe(200)
    expect(sentFields()).toEqual({ credit_cost: 40 })
    expect(sentExpected()).toEqual({ credit_cost: 50 })
    expect(res.json().data.credit_cost).toBe(44)
  })

  it("hidden: a price shown that no stored price is charged: the price changed meanwhile, nothing written", async () => {
    hide()
    h.change = recorded(PLAIN, 40, 50)
    const res = await revert({ scope: "price", ifCurrentCredits: 45 })
    expect(res.json()).toStrictEqual({ data: null, reverted: null, outcome: "nothing", kept: ["credit_cost"], message: "The price changed meanwhile: it was not put back." })
    expect(rpc).not.toHaveBeenCalled()
  })

  it("hidden: the price shown already the one before the change: nothing to undo", async () => {
    hide()
    h.change = recorded(PLAIN, 40, 50)
    const res = await revert({ scope: "price", ifCurrentCredits: 44 })
    expect(res.json()).toMatchObject({ outcome: "nothing", message: "Nothing to undo: the price is already what it was before this change." })
    expect(rpc).not.toHaveBeenCalled()
  })

  it("hidden: a price the platform sets is not undone, whole or alone, and nothing is written", async () => {
    hide()
    for (const payload of [{}, { scope: "price", ifCurrentCredits: 1100 }]) {
      const res = await revert(payload)
      expect(res.statusCode).toBe(400)
      expect(res.json()).toStrictEqual({ error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } })
      expect(res.body).not.toMatch(/rout/i)
    }
    expect(rpc).not.toHaveBeenCalled()
  })

  it("hidden: a change that only switched a platform-priced model is undone; its row in charged prices", async () => {
    hide()
    h.change = recorded(ID, 500, 500, { old_is_enabled: true, new_is_enabled: false })
    h.rpcAnswer = { data: { model_identifier: ID, credit_cost: 500, is_enabled: true, provider_cost_usd: 0.12, _kept: [] }, error: null }
    const res = await revert()
    expect(sentFields()).toEqual({ is_enabled: true })
    expect(res.json().data).toStrictEqual({ model_identifier: ID, credit_cost: 1100, is_enabled: true, price_editable: false })
    expectChargedOnly(res.body)
  })

  it("hidden: following the seeded price answers it as charged", async () => {
    hide()
    h.rpcAnswer = { data: { model_identifier: PLAIN, credit_cost: 30, provider_cost_usd: 0.12, admin_locked: false, _kept: [] }, error: null }
    const res = await followSeeded(PLAIN)
    expect(sentFields()).toEqual({ admin_locked: false, credit_cost: 30 })
    expect(res.json()).toStrictEqual({ data: { model_identifier: PLAIN, credit_cost: 33, admin_locked: false, price_editable: true }, seededCredits: 33 })
    expect(res.body).not.toMatch(/[bB]aseCredits|provider_cost/)
  })

  it("hidden: a price the platform sets does not follow a seeded price here", async () => {
    hide()
    const res = await followSeeded(ID)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toStrictEqual({ error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } })
    expect(rpc).not.toHaveBeenCalled()
  })
})
