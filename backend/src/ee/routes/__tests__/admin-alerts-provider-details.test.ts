/**
 * Admin -> Alerts where the deployment hides its provider details
 * (`HIDE_PROVIDER_DETAILS`).
 *
 * What must hold, hidden: the `cost_overrun` kind (what generations cost the
 * platform) is not there for any alerts route. The list leaves those alerts
 * out in the query (the total counts only what is served); a create or an edit
 * naming the kind is refused exactly as an unknown kind is, with a sentence
 * that names only the kinds offered; an edit or a delete of an existing one
 * matches nothing. The platform's text in a served alert names no provider.
 * And with the variable unset (or false / 0 / blank), every answer and every
 * query is as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock("@/ee/billing/credits.js", () => ({ invalidateModelPricingCache: vi.fn() }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(true) }))
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))

import { supabase } from "@/lib/supabase.js"
import { adminRoutes } from "../admin.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const ALERT_ID = "00000000-0000-4000-8000-000000000010"

/** A chainable, thenable query stub that records every call made on it, in order. */
function chain(result: Record<string, unknown>) {
  const calls: Array<[string, unknown[]]> = []
  const obj: Record<string, any> = { calls }
  for (const m of ["select", "eq", "neq", "order", "range", "insert", "update", "delete", "single"]) {
    obj[m] = vi.fn((...args: unknown[]) => {
      calls.push([m, args])
      return obj
    })
  }
  obj.then = (resolve: (v: unknown) => void) => Promise.resolve({ error: null, ...result }).then(resolve)
  return obj
}

const ROWS = [
  { id: ALERT_ID, alert_type: "cost_overrun", severity: "high", message: "kie spend over the threshold", threshold: 100, is_enabled: true },
  { id: "00000000-0000-4000-8000-000000000011", alert_type: "credit_low", severity: "low", message: "A user is low on credits", threshold: 50, is_enabled: true },
]

let app: FastifyInstance
let query: ReturnType<typeof chain>

function answer(result: Record<string, unknown>): void {
  query = chain(result)
  vi.mocked(supabase.from).mockReturnValue(query as never)
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv("HIDE_PROVIDER_DETAILS", undefined)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = USER_ID
  })
  await app.register(async (instance) => {
    await adminRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  vi.unstubAllEnvs()
})

const list = () => app.inject({ method: "GET", url: "/v1/admin/alerts" })
const create = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/v1/admin/alerts", payload })
const edit = (payload: Record<string, unknown>) => app.inject({ method: "PUT", url: `/v1/admin/alerts/${ALERT_ID}`, payload })
const remove = () => app.inject({ method: "DELETE", url: `/v1/admin/alerts/${ALERT_ID}` })

describe.each([undefined, "", "false", "0"])("alerts with HIDE_PROVIDER_DETAILS=%s: as before", (value) => {
  beforeEach(() => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
  })

  it("lists every kind, its query and its answer as before, byte for byte", async () => {
    answer({ data: ROWS, count: 2 })
    const res = await list()
    expect(res.statusCode).toBe(200)
    expect(query.calls).toEqual([
      ["select", ["*", { count: "exact" }]],
      ["order", ["created_at", { ascending: false }]],
      ["range", [0, 49]],
    ])
    expect(res.body).toBe(JSON.stringify({ data: ROWS, total: 2, limit: 50, offset: 0 }))
  })

  it("creates a cost alert, and refuses an unknown kind naming all three", async () => {
    answer({ data: { id: ALERT_ID, alert_type: "cost_overrun" } })
    expect((await create({ alertType: "cost_overrun", threshold: 100 })).statusCode).toBe(200)
    expect(query.insert).toHaveBeenCalledWith({ alert_type: "cost_overrun", threshold: 100, user_id: USER_ID, is_enabled: true })
    const unknown = await create({ alertType: "nope", threshold: 100 })
    expect(unknown.statusCode).toBe(400)
    expect(unknown.json().error.message).toBe('alertType: Invalid option: expected one of "cost_overrun"|"credit_low"|"usage_spike"')
  })

  it("edits and deletes by id alone", async () => {
    answer({ data: { id: ALERT_ID, alert_type: "cost_overrun", threshold: 200 } })
    expect((await edit({ alertType: "cost_overrun", threshold: 200 })).statusCode).toBe(200)
    expect(query.calls).toEqual([
      ["update", [{ alert_type: "cost_overrun", threshold: 200 }]],
      ["eq", ["id", ALERT_ID]],
      ["select", []],
      ["single", []],
    ])
    answer({})
    expect((await remove()).body).toBe(JSON.stringify({ success: true }))
    expect(query.calls).toEqual([
      ["delete", []],
      ["eq", ["id", ALERT_ID]],
    ])
  })
})

describe("alerts where provider details are hidden", () => {
  beforeEach(() => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
  })

  it("leaves the cost alerts out in the query, and names no provider in what it serves", async () => {
    answer({ data: [ROWS[1], { ...ROWS[1], message: "replicate is slow to answer" }], count: 2 })
    const res = await list()
    expect(res.statusCode).toBe(200)
    expect(query.calls).toEqual([
      ["select", ["*", { count: "exact" }]],
      ["neq", ["alert_type", "cost_overrun"]],
      ["order", ["created_at", { ascending: false }]],
      ["range", [0, 49]],
    ])
    const body = res.json()
    expect(body.total).toBe(2)
    expect(body.data[0]).toStrictEqual(ROWS[1])
    expect(body.data[1].message).toBe("The provider is slow to answer")
  })

  it("refuses to create a cost alert exactly as it refuses an unknown kind, never naming it", async () => {
    answer({ data: null })
    const cost = await create({ alertType: "cost_overrun", threshold: 100 })
    const unknown = await create({ alertType: "nope", threshold: 100 })
    expect(cost.statusCode).toBe(400)
    expect(cost.json()).toStrictEqual(unknown.json())
    expect(cost.json().error.code).toBe("validation_error")
    expect(cost.body).not.toContain("cost_overrun")
    expect(query.insert).not.toHaveBeenCalled()
  })

  it("still creates the kinds it offers", async () => {
    answer({ data: { id: ALERT_ID, alert_type: "credit_low" } })
    const res = await create({ alertType: "credit_low", threshold: 50 })
    expect(res.statusCode).toBe(200)
    expect(query.insert).toHaveBeenCalledWith({ alert_type: "credit_low", threshold: 50, user_id: USER_ID, is_enabled: true })
  })

  it("refuses an edit to the cost kind as an unknown kind, and finds no existing cost alert to edit", async () => {
    answer({ data: null })
    const toCost = await edit({ alertType: "cost_overrun" })
    const toUnknown = await edit({ alertType: "nope" })
    expect(toCost.statusCode).toBe(400)
    expect(toCost.json()).toStrictEqual(toUnknown.json())
    expect(toCost.body).not.toContain("cost_overrun")
    expect(query.update).not.toHaveBeenCalled()

    // An existing cost alert is not matched: the database answers no row, and so does the route.
    answer({ data: null, error: { code: "PGRST116", message: "no rows" } })
    const res = await edit({ isEnabled: true })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
    expect(query.calls).toEqual([
      ["update", [{ is_enabled: true }]],
      ["eq", ["id", ALERT_ID]],
      ["neq", ["alert_type", "cost_overrun"]],
      ["select", []],
      ["single", []],
    ])
  })

  it("deletes no cost alert", async () => {
    answer({})
    expect((await remove()).json()).toStrictEqual({ success: true })
    expect(query.calls).toEqual([
      ["delete", []],
      ["eq", ["id", ALERT_ID]],
      ["neq", ["alert_type", "cost_overrun"]],
    ])
  })
})
