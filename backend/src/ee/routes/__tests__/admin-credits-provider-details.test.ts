/**
 * Admin -> Models (`GET /v1/admin/models`, `PUT /v1/admin/models/:identifier/pricing`)
 * where the deployment hides its provider details (`HIDE_PROVIDER_DETAILS`):
 * the page works in charged prices only (ee/billing/charged-price-entry.ts).
 *  - GET: every row's `credit_cost` is what a run is charged, never the stored
 *    price before the markup, with `price_editable`, no provider cost, and the
 *    rows in charged-price order;
 *  - PUT: the price typed is a charged price, stored as the price whose charge
 *    is exactly it; one no stored price is charged exactly is a 400 naming the
 *    nearest prices that can be; a price the platform sets is a 400 too,
 *    unless it is sent as it is charged now;
 *  - an error sentence names no provider.
 * With the variable unset, the same fixtures answer exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ADMIN_UUID = "00000000-0000-4000-8000-000000000002"

const mockFrom = vi.fn()
const mockRpc = vi.fn()
const h = vi.hoisted(() => ({ routed: {} as Record<string, number | undefined> }))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (req: { userId?: string }, reply: { status: (code: number) => { send: (body: unknown) => void } }) => {
    if (req.userId !== ADMIN_UUID) reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({
  requirePlatformOperator: async () => {},
  isPlatformOperator: async () => true,
}))
vi.mock("@/ee/billing/credits.js", () => ({
  CreditsService: { getBalance: vi.fn(), adminAdjustCredits: vi.fn(), logTransaction: vi.fn().mockResolvedValue(true) },
  invalidateModelPricingCache: vi.fn(),
  // Charged at the stored price + 10%, rounded up; a routed model at its route's price.
  getChargedPriceTable: async () => {
    const table = { base: () => undefined, charge: (_id: string, base: number) => Math.ceil((base * 110) / 100) }
    return { ...table, base: (id: string) => h.routed[id], routes: (id: string) => id in h.routed, unrouted: table }
  },
  chargedPriceTableFrom: (rows: ReadonlyMap<string, number>) => ({ base: (id: string) => rows.get(id), charge: (_id: string, base: number) => base }),
}))
vi.mock("@/ee/routes/credits.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false), invalidateAdminCache: vi.fn() }))
vi.mock("@/middleware/credit-guard.js", () => ({ creditGuard: () => async () => {}, reserveCreditsForJob: vi.fn() }))
vi.mock("@/lib/account-measures.js", () => ({ suspensionEndsAt: async () => null }))

import { adminCreditsRoutes } from "../admin-credits.js"
import { PRICE_SET_BY_PLATFORM } from "@/ee/billing/charged-price-entry.js"

const hide = (): void => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

/** Two price-list rows as the table holds them, priciest first. */
const ROWS = [
  { id: "11111111-1111-4111-8111-111111111111", model_identifier: "flux", provider_cost_usd: 0.04, credit_cost: 10, is_enabled: true, tier_restriction: null, category: "image" },
  { id: "22222222-2222-4222-8222-222222222222", model_identifier: "nano-banana", provider_cost_usd: 0.02, credit_cost: 4, is_enabled: true, tier_restriction: null, category: "image" },
]
/** A model on the alternate route (stored price 1, charged its route's 110) and one whose route has no price. */
const ROUTED_ROWS = [
  { id: "33333333-3333-4333-8333-333333333333", model_identifier: "video-model-a", provider_cost_usd: 0.5, credit_cost: 1, is_enabled: true, tier_restriction: null, category: "video" },
  { id: "44444444-4444-4444-8444-444444444444", model_identifier: "video-model-b", provider_cost_usd: null, credit_cost: 2, is_enabled: true, tier_restriction: null, category: "video" },
]
const withoutCost = ({ provider_cost_usd: _cost, ...row }: (typeof ROWS)[number]) => row

/** `model_pricing` read page by page: the rows on the first page, then an empty one (or `error` on the first). */
function pricingTable(rows: unknown[], error: { message: string } | null = null): void {
  mockFrom.mockImplementation(() => {
    const chain = {
      select: () => chain,
      order: () => chain,
      range: async (from: number) => (error ? { data: null, error } : { data: from === 0 ? rows : [], error: null }),
    }
    return chain
  })
}

/** Any table the save reads or writes; a `model_pricing` read answers `row` (or `error`). */
function quietTables(row: Record<string, unknown> | null = null, error: { message: string } | null = null): void {
  mockFrom.mockImplementation((table: string) => {
    const chain: Record<string, unknown> = {}
    for (const name of ["select", "insert", "update", "eq", "in", "is", "order", "range"]) chain[name] = () => chain
    const answer = async () => (table === "model_pricing" ? { data: error ? null : row, error } : { data: null, error: null })
    chain.single = answer
    chain.maybeSingle = answer
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null })
    return chain
  })
}

/** Every number in an answer, wherever it sits. */
function numbersIn(value: unknown, found: Set<number> = new Set()): Set<number> {
  if (typeof value === "number") found.add(value)
  else if (Array.isArray(value)) for (const item of value) numbersIn(item, found)
  else if (value && typeof value === "object") for (const item of Object.values(value)) numbersIn(item, found)
  return found
}

let app: FastifyInstance

beforeEach(async () => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
  vi.clearAllMocks()
  mockFrom.mockReset()
  mockRpc.mockReset()
  h.routed = { "video-model-a": 100, "video-model-b": undefined }
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = ADMIN_UUID
  })
  await app.register(async (instance) => {
    await adminCreditsRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  vi.unstubAllEnvs()
})

const getModels = () => app.inject({ method: "GET", url: "/v1/admin/models" })
const putPricing = (payload: Record<string, unknown>, identifier = "flux") => app.inject({ method: "PUT", url: `/v1/admin/models/${identifier}/pricing`, payload })

describe("GET /v1/admin/models", () => {
  it("unset: every row as the table holds it, what the platform pays included, byte for byte", async () => {
    pricingTable([...ROWS, ...ROUTED_ROWS])
    const res = await getModels()
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe(JSON.stringify([...ROWS, ...ROUTED_ROWS]))
  })

  it("hidden: charged prices only, in charged-price order, each saying whether it is typed here", async () => {
    hide()
    pricingTable([...ROWS, ...ROUTED_ROWS])
    const res = await getModels()
    expect(res.statusCode).toBe(200)
    const charged = (row: Record<string, unknown>, credit_cost: number | null, price_editable: boolean) => {
      const { provider_cost_usd: _cost, ...rest } = row
      return { ...rest, credit_cost, price_editable }
    }
    expect(res.json()).toStrictEqual([
      charged(ROUTED_ROWS[0]!, 110, false),
      charged(ROWS[0]!, 11, true),
      charged(ROWS[1]!, 5, true),
      charged(ROUTED_ROWS[1]!, null, false),
    ])
    // The columns as the table holds them, in their order, with whether the price is typed here last.
    expect(Object.keys(res.json()[0])).toEqual(["id", "model_identifier", "credit_cost", "is_enabled", "tier_restriction", "category", "price_editable"])
    expect(res.body).not.toMatch(/provider_cost|[bB]aseCredits|markup|routed/)
    // No stored price, and no route's price before the markup.
    const numbers = numbersIn(res.json())
    for (const stored of [10, 4, 1, 2, 100]) expect(numbers.has(stored)).toBe(false)
  })

  it("a failed read: the database's sentence unset, without a provider's name hidden", async () => {
    pricingTable([], { message: "replicate refused the read" })
    expect((await getModels()).json()).toEqual({ error: "replicate refused the read" })
    hide()
    const res = await getModels()
    expect(res.statusCode).toBe(500)
    expect(res.json().error).not.toMatch(/replicate/i)
  })
})

describe("PUT /v1/admin/models/:identifier/pricing", () => {
  beforeEach(() => {
    quietTables()
  })

  it("unset: the price sent is stored as sent, the saved row as written, byte for byte", async () => {
    mockRpc.mockResolvedValue({ data: { ...ROWS[0], credit_cost: 12 }, error: null })
    const res = await putPricing({ creditCost: 12 })
    expect(res.statusCode).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith("admin_write_model_pricing", expect.objectContaining({ p_fields: { credit_cost: 12 } }))
    expect(res.body).toBe(JSON.stringify({ ...ROWS[0], credit_cost: 12 }))
  })

  it("hidden: the charged price typed is stored as the price whose charge it is, and answered as charged", async () => {
    hide()
    mockRpc.mockResolvedValue({ data: { ...ROWS[0], credit_cost: 10 }, error: null })
    const res = await putPricing({ creditCost: 11, isEnabled: true })
    expect(res.statusCode).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith("admin_write_model_pricing", expect.objectContaining({ p_fields: { credit_cost: 10, is_enabled: true } }))
    expect(res.json()).toStrictEqual({ ...withoutCost(ROWS[0]!), credit_cost: 11, price_editable: true })
    expect(res.body).not.toMatch(/provider_cost/)
  })

  it("hidden: a price no stored price is charged exactly is a 400 with the nearest prices, and nothing is saved", async () => {
    hide()
    const res = await putPricing({ creditCost: 12 })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toStrictEqual({
      error: {
        code: "validation_error",
        message: "A price of exactly 12 credits cannot be charged here. The nearest prices are 11 and 13 credits.",
        nearest: { below: 11, above: 13 },
      },
    })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it("hidden: a price the platform sets is a 400 that does not say why, and nothing is saved", async () => {
    hide()
    quietTables({ credit_cost: 1 })
    const res = await putPricing({ creditCost: 120 }, "video-model-a")
    expect(res.statusCode).toBe(400)
    expect(res.json()).toStrictEqual({ error: { code: "validation_error", message: PRICE_SET_BY_PLATFORM } })
    expect(res.body).not.toMatch(/rout/i)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it("hidden: a price the platform sets, sent as charged now, leaves the price alone and saves the rest", async () => {
    hide()
    quietTables({ credit_cost: 1 })
    mockRpc.mockResolvedValue({ data: { ...ROUTED_ROWS[0], is_enabled: false }, error: null })
    const res = await putPricing({ creditCost: 110, isEnabled: false }, "video-model-a")
    expect(res.statusCode).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith("admin_write_model_pricing", expect.objectContaining({ p_fields: { is_enabled: false } }))
    const { provider_cost_usd: _cost, ...row } = ROUTED_ROWS[0]!
    expect(res.json()).toStrictEqual({ ...row, credit_cost: 110, is_enabled: false, price_editable: false })
  })

  it("hidden: a save with no price is saved as sent", async () => {
    hide()
    mockRpc.mockResolvedValue({ data: { ...ROWS[0], is_enabled: false }, error: null })
    const res = await putPricing({ isEnabled: false })
    expect(res.statusCode).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith("admin_write_model_pricing", expect.objectContaining({ p_fields: { is_enabled: false } }))
    expect(res.json().credit_cost).toBe(11)
  })

  it("hidden: a row that cannot be read is a general 500", async () => {
    hide()
    quietTables(null, { message: "replicate read failed" })
    const res = await putPricing({ creditCost: 110 }, "video-model-a")
    expect(res.statusCode).toBe(500)
    expect(res.json()).toStrictEqual({ error: { code: "internal_error", message: "The price could not be saved just now. Try again." } })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it("a failed save: the database's sentence unset, without a provider's name hidden", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "kie price feed refused the write" } })
    expect((await putPricing({ creditCost: 12 })).json()).toEqual({ error: "kie price feed refused the write" })
    hide()
    const res = await putPricing({ creditCost: 11 })
    expect(res.statusCode).toBe(500)
    expect(res.json().error).not.toMatch(/kie/i)
  })
})
