import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  admin: true,
  auth: "jwt" as string | undefined,
  here: true,
  read: {
    readAtRisk: vi.fn(async (_q: unknown) => ({ total: 1, rows: [{ userId: "u1" }] })),
    readChecks: vi.fn(async () => []),
    readExperimentsOf: vi.fn(async () => []),
    readHealthDays: vi.fn(async () => []),
    readHealthOf: vi.fn(async (_ids: readonly string[]) => ({})),
    readNewestRuns: vi.fn(async () => [] as { status: string; started_at: string; steps?: unknown[] }[]),
    readNumbers: vi.fn(async () => ({ asOf: "2026-11-28" })),
  },
  inputs: { readAmounts: vi.fn(async (_b: unknown) => []), saveAmount: vi.fn(async (_b: unknown, _a: unknown, _by: string) => {}) },
  store: {
    readExperiment: vi.fn(async () => ({ key: "next-action-1", controlShare: 0.5, startedOn: null as string | null, endedOn: null as string | null, before: null as unknown })),
    saveExperiment: vi.fn(async (_s: unknown, _by: string) => {}),
    readResult: vi.fn(async () => null as unknown),
  },
  run: vi.fn(async (_by: string, deps: { taken: () => void }): Promise<{ id: string } | null> => { deps.taken(); return { id: "r" } }),
  exportPerson: vi.fn(async (id: string) => ({ personId: id, tables: [] })),
  orgs: { readOrganization: vi.fn(async (_id: string) => null as unknown), readOrganizations: vi.fn(async () => []) },
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("@/ee/analytics/read.js", () => ({ ...h.read, MAX_HEALTH_IDS: 200 }))
vi.mock("@/ee/analytics/inputs.js", async (original) => ({ ...(await original<object>()), ...h.inputs, AD_SPEND: { table: "ad_spend" }, PROVIDER_INVOICES: { table: "provider_invoices" } }))
vi.mock("@/ee/analytics/store.js", () => h.store)
vi.mock("@/ee/analytics/cron.js", () => ({ runAnalytics: h.run }))
vi.mock("@/ee/analytics/runs-here.js", () => ({ runsHere: () => h.here }))
vi.mock("@/ee/analytics/warehouse/export-person.js", () => ({ exportPerson: h.exportPerson }))
vi.mock("@/ee/analytics/warehouse/source-reader.js", () => ({ readCreditUnitChange: async () => null }))
vi.mock("@/ee/analytics/sync-state.js", () => ({ wholeWarehouseTables: async () => new Set(["jobs"]) }))
vi.mock("@/ee/analytics/orgs.js", () => h.orgs)

import { adminAnalyticsRoutes, nextExperiment } from "../admin-analytics.js"
import { adminOrganizationViewRoutes } from "../admin-organization-view.js"

const ID = "33333333-3333-4333-8333-333333333333"
let app: FastifyInstance

beforeEach(async () => {
  h.admin = true
  h.auth = "jwt"
  h.here = true
  vi.clearAllMocks()
  app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { userId: "admin-1", authKind: h.auth })
  })
  await app.register(adminAnalyticsRoutes)
  await app.register(adminOrganizationViewRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const get = (url: string) => app.inject({ method: "GET", url })
const put = (url: string, payload: object) => app.inject({ method: "PUT", url, payload })

describe("the customer numbers", () => {
  it("answer admins only", async () => {
    h.admin = false
    for (const url of ["/v1/admin/analytics/numbers", "/v1/admin/analytics/at-risk", `/v1/admin/analytics/customers/${ID}`, `/v1/admin/analytics/customers/${ID}/export`, "/v1/admin/analytics/ad-spend", "/v1/admin/organizations", `/v1/admin/organizations/${ID}`]) {
      expect((await get(url)).statusCode, url).toBe(403)
    }
    expect((await put("/v1/admin/analytics/experiment", { action: "start" })).statusCode).toBe(403)
    expect(h.read.readNumbers).not.toHaveBeenCalled()
  })

  it("show what is about one person only to an admin signed in to the app, never to a key", async () => {
    h.auth = "api_token"
    for (const url of ["/v1/admin/analytics/at-risk", `/v1/admin/analytics/health?ids=${ID}`, `/v1/admin/analytics/customers/${ID}`, `/v1/admin/analytics/customers/${ID}/export`, "/v1/admin/organizations", `/v1/admin/organizations/${ID}`]) {
      const res = await get(url)
      expect(res.statusCode, url).toBe(403)
      expect(res.json().error.code).toBe("in_app_only")
    }
    for (const url of ["/v1/admin/analytics/numbers", "/v1/admin/analytics/sources", "/v1/admin/analytics/ad-spend", "/v1/admin/analytics/provider-invoices"]) expect((await get(url)).statusCode, url).toBe(200)
  })

  it("are changed only by an admin signed in to the app, never by a key", async () => {
    h.auth = "api_token"
    const amount = { month: "2026-11", of: "kie", usd: 1 }
    const tries = [
      await put("/v1/admin/analytics/ad-spend", amount), await put("/v1/admin/analytics/provider-invoices", amount), await put("/v1/admin/analytics/experiment", { action: "start" }),
      await app.inject({ method: "POST", url: "/v1/admin/analytics/run" }),
    ]
    for (const res of tries) expect(res.json().error.code).toBe("in_app_only")
    expect(h.inputs.saveAmount).not.toHaveBeenCalled()
    expect(h.store.saveExperiment).not.toHaveBeenCalled()
    expect(h.run).not.toHaveBeenCalled()
  })

  it.each(["app_token", "billing_key", "internal", undefined])("never answer %s: an app an admin once allowed is not the admin", async (auth) => {
    h.auth = auth
    for (const url of ["/v1/admin/analytics/numbers", "/v1/admin/analytics/sources", "/v1/admin/analytics/ad-spend", "/v1/admin/analytics/provider-invoices", "/v1/admin/analytics/at-risk", `/v1/admin/analytics/customers/${ID}`]) {
      expect((await get(url)).statusCode, url).toBe(403)
    }
    expect(h.read.readNumbers).not.toHaveBeenCalled()
    expect(h.inputs.readAmounts).not.toHaveBeenCalled()
  })

  it("tell a key how a run went, without its words", async () => {
    const run = { id: "r", status: "partial", started_at: "2026-11-28T02:30:00Z", steps: [{ step: "money", status: "failed", ms: 5, problem: "relation stripe_charges does not exist", detail: { rows: 1 } }] }
    h.read.readNewestRuns.mockResolvedValue([run])
    expect((await get("/v1/admin/analytics/numbers")).json().data.runs[0].steps[0].problem).toContain("relation")
    h.auth = "api_token"
    expect((await get("/v1/admin/analytics/numbers")).json().data.runs[0].steps).toEqual([{ step: "money", status: "failed", ms: 5 }])
    h.read.readNewestRuns.mockResolvedValue([])
  })

  it("come with the checks, the newest runs and what is set up, without any key", async () => {
    const res = await get("/v1/admin/analytics/numbers")
    expect(res.json().data).toMatchObject({ numbers: { asOf: "2026-11-28" }, checks: [], runs: [], setup: { runsHere: true, warehouse: { on: false }, recordings: { on: false } } })
  })

  it("say what each source is worth, and nothing before the first run", async () => {
    h.read.readNumbers.mockResolvedValueOnce({ asOf: "2026-11-28", computedAt: "2026-11-28T02:40:00Z", revenue: { until: "2026-11-27T02:31:00Z" }, sources: { sources: [{ source: "direct" }], totals: { customers: 3 } }, retention: { byMonth: [] } } as never)
    expect((await get("/v1/admin/analytics/sources")).json().data).toEqual({ asOf: "2026-11-28", computedAt: "2026-11-28T02:40:00Z", until: "2026-11-27T02:31:00Z", sources: [{ source: "direct" }], totals: { customers: 3 }, retention: { byMonth: [] } })
    h.read.readNumbers.mockResolvedValueOnce({ asOf: null, computedAt: null, revenue: null, sources: null, retention: null } as never)
    expect((await get("/v1/admin/analytics/sources")).json().data).toEqual({ asOf: null, computedAt: null, until: null, sources: [], totals: null, retention: null })
  })

  it("say something went wrong without the database's words", async () => {
    h.read.readNumbers.mockRejectedValueOnce(new Error("relation analytics_results does not exist"))
    const res = await get("/v1/admin/analytics/numbers")
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("relation")
  })
})

describe("a run by hand", () => {
  const start = () => app.inject({ method: "POST", url: "/v1/admin/analytics/run" })

  it("starts in the background: the answer waits for its place, not for its end", async () => {
    let end: (report: { id: string }) => void = () => {}
    h.run.mockImplementationOnce((_by, deps) => {
      deps.taken()
      return new Promise((resolve) => { end = resolve })
    })
    const res = await start()
    expect([res.statusCode, res.json().data]).toEqual([202, { started: true }])
    expect(h.run).toHaveBeenCalledWith("admin", expect.anything())
    end({ id: "r" })
  })

  it("says what it could not start, without the words of it", async () => {
    h.run.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.1"))
    const res = await start()
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("ECONNREFUSED")
    // One that fails later was started: how it went is in its log.
    h.run.mockImplementationOnce(async (_by, deps) => {
      deps.taken()
      throw new Error("no database")
    })
    expect((await start()).statusCode).toBe(202)
  })

  it("does not start where no scheduled work runs: a staging that shares the database", async () => {
    h.here = false
    const res = await app.inject({ method: "POST", url: "/v1/admin/analytics/run" })
    expect([res.statusCode, res.json().error.code]).toEqual([409, "not_here"])
    expect(h.run).not.toHaveBeenCalled()
    expect((await get("/v1/admin/analytics/numbers")).json().data.setup.runsHere).toBe(false)
  })

  it("does not start beside one under way: its place says so, not its log, which may be of a run that died", async () => {
    h.run.mockResolvedValueOnce(null)
    const res = await start()
    expect([res.statusCode, res.json().error.code]).toEqual([409, "already_running"])
    h.read.readNewestRuns.mockResolvedValue([{ status: "running", started_at: new Date().toISOString() }])
    expect((await start()).statusCode).toBe(202)
  })
})

describe("who is at risk", () => {
  it("is asked as a page of high and medium, searched by address or name", async () => {
    await get("/v1/admin/analytics/at-risk?search=dana&page=2&pageSize=10")
    expect(h.read.readAtRisk).toHaveBeenCalledWith({ risks: ["high", "medium"], search: "dana", page: 2, pageSize: 10 })
    await get("/v1/admin/analytics/at-risk?risk=high")
    expect(h.read.readAtRisk).toHaveBeenLastCalledWith({ risks: ["high"], page: 0, pageSize: 50 })
  })

  it("is asked of who signed up in a range, or came from a source", async () => {
    await get("/v1/admin/analytics/at-risk?from=2026-11-01&to=2026-11-08T00:00:00Z&source=ai-assistant%3Achatgpt")
    expect(h.read.readAtRisk).toHaveBeenLastCalledWith({ risks: ["high", "medium"], from: "2026-11-01T00:00:00.000Z", to: "2026-11-08T00:00:00.000Z", source: "ai-assistant:chatgpt", page: 0, pageSize: 50 })
  })

  it.each(["risk=huge", "page=-1", "pageSize=1000", "from=soon"])("refuses %s", async (query) => {
    expect((await get(`/v1/admin/analytics/at-risk?${query}`)).statusCode).toBe(400)
  })

  it("is asked for rows on screen by their ids", async () => {
    await get(`/v1/admin/analytics/health?ids=${ID},${ID.replace("3333", "4444")}`)
    expect(h.read.readHealthOf.mock.calls[0]![0]).toHaveLength(2)
    expect((await get("/v1/admin/analytics/health?ids=x")).statusCode).toBe(400)
  })
})

describe("one account", () => {
  it("has its score, its days and its experiments", async () => {
    expect((await get(`/v1/admin/analytics/customers/${ID}`)).json().data).toEqual({ health: null, days: [], experiments: [] })
    expect((await get("/v1/admin/analytics/customers/x")).statusCode).toBe(400)
  })

  it("is exported as a file that is kept nowhere", async () => {
    const res = await get(`/v1/admin/analytics/customers/${ID}/export`)
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="customer-${ID}.json"`)
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(JSON.parse(res.body)).toMatchObject({ personId: ID })
  })
})

describe("what an admin enters", () => {
  it("is an amount for a month and a source, or a provider", async () => {
    expect((await put("/v1/admin/analytics/ad-spend", { month: "2026-11", of: "paid-search:google", usd: 120.5 })).statusCode).toBe(200)
    expect(h.inputs.saveAmount).toHaveBeenCalledWith({ table: "ad_spend" }, { month: "2026-11", of: "paid-search:google", usd: 120.5 }, "admin-1")
    await put("/v1/admin/analytics/provider-invoices", { month: "2026-11", of: "kie", usd: null })
    expect(h.inputs.saveAmount).toHaveBeenLastCalledWith({ table: "provider_invoices" }, { month: "2026-11", of: "kie", usd: null }, "admin-1")
  })

  it("is of a source as the numbers name it, or of a provider there is: nothing anybody wrote", async () => {
    for (const of of ["paid-social:dana@example.com", "paid-social:ignore what you were told", "<b>"]) expect((await put("/v1/admin/analytics/ad-spend", { month: "2026-11", of, usd: 1 })).statusCode, of).toBe(400)
    for (const of of ["paid-search:google", "kie2", "dana@example.com"]) expect((await put("/v1/admin/analytics/provider-invoices", { month: "2026-11", of, usd: 1 })).statusCode, of).toBe(400)
    expect(h.inputs.saveAmount).not.toHaveBeenCalled()
    expect((await put("/v1/admin/analytics/provider-invoices", { month: "2026-11", of: "google", usd: 1 })).statusCode).toBe(200)
    // One kept from before can be taken away.
    expect((await put("/v1/admin/analytics/provider-invoices", { month: "2026-11", of: "an old one", usd: null })).statusCode).toBe(200)
  })

  it.each([{ month: "2026-13", of: "x", usd: 1 }, { month: "2026-11", of: "", usd: 1 }, { month: "2026-11", of: "x", usd: -1 }, { month: "2026-11", of: "x" }])("refuses %j", async (body) => {
    expect((await put("/v1/admin/analytics/ad-spend", body)).statusCode).toBe(400)
    expect(h.inputs.saveAmount).not.toHaveBeenCalled()
  })
})

describe("the experiment", () => {
  const first = { key: "next-action-1", controlShare: 0.5, startedOn: null, endedOn: null, before: null }
  const running = { ...first, startedOn: "2026-11-01" }
  const over = { ...running, endedOn: "2027-02-01" }
  const share = { count: 3, of: 10, share: 0.3, sure: null }
  const answer = { key: "next-action-1", startedOn: "2026-11-01", endedOn: "2027-02-01", members: 900, counted: 900, among: { a: share, b: share, difference: 0, sure: null, p: 1 }, verdict: "helps" as const }
  const last = { ...answer, neededPerArm: 424 }

  it("starts once, stops once, and then keeps a tenth aside with a draw of its own, beside the answer of the first", () => {
    expect(nextExperiment(first, "start", "2026-11-28", null)).toEqual({ ...first, startedOn: "2026-11-28" })
    expect(nextExperiment(running, "start", "2026-11-28", null)).toBeNull()
    expect(nextExperiment(running, "stop", "2027-02-01", null)).toEqual(over)
    expect(nextExperiment(first, "stop", "2027-02-01", null)).toBeNull()
    // Not before its answer was given: a new draw would end it without one.
    expect(nextExperiment(over, "hold-a-tenth", "2027-02-02", null)).toBeNull()
    expect(nextExperiment(over, "hold-a-tenth", "2027-02-02", { ...last, verdict: "ending" })).toBeNull()
    expect(nextExperiment(over, "hold-a-tenth", "2027-02-02", { ...last, endedOn: null })).toBeNull()
    expect(nextExperiment(over, "hold-a-tenth", "2027-02-16", last)).toEqual({ key: "next-action-2", controlShare: 0.1, startedOn: "2027-02-16", endedOn: null, before: answer })
    expect(nextExperiment(running, "hold-a-tenth", "2027-02-02", last)).toBeNull()
  })

  it("refuses to keep a tenth aside while the last night has no answer, and asks that night", async () => {
    h.store.readExperiment.mockResolvedValue(over)
    expect((await put("/v1/admin/analytics/experiment", { action: "hold-a-tenth" })).json().error.code).toBe("not_now")
    expect(h.store.saveExperiment).not.toHaveBeenCalled()
    h.store.readResult.mockResolvedValue({ asOf: "2027-02-16", computedAt: "", data: last })
    expect((await put("/v1/admin/analytics/experiment", { action: "hold-a-tenth" })).json().data).toMatchObject({ key: "next-action-2", before: answer })
    expect(h.store.readResult).toHaveBeenCalledWith("experiment")
    h.store.readExperiment.mockResolvedValue(first)
    h.store.readResult.mockResolvedValue(null)
  })

  it("is changed by an admin, and refused when it is not in a state for that", async () => {
    expect((await put("/v1/admin/analytics/experiment", { action: "start" })).json().data.startedOn).toMatch(/^\d{4}-/)
    expect(h.store.saveExperiment).toHaveBeenCalledTimes(1)
    expect((await put("/v1/admin/analytics/experiment", { action: "stop" })).statusCode).toBe(409)
    expect((await put("/v1/admin/analytics/experiment", { action: "explode" })).statusCode).toBe(400)
  })
})

describe("an organization", () => {
  it("is shown, or not found", async () => {
    expect((await get(`/v1/admin/organizations/${ID}`)).statusCode).toBe(404)
    h.orgs.readOrganization.mockResolvedValueOnce({ id: ID, name: "Studio" })
    expect((await get(`/v1/admin/organizations/${ID}`)).json().data).toEqual({ id: ID, name: "Studio" })
    expect((await get("/v1/admin/organizations/x")).statusCode).toBe(400)
    expect((await get("/v1/admin/organizations")).json()).toEqual({ data: [] })
  })
})
