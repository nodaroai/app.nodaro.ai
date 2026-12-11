/**
 * The customer numbers where provider details are hidden (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts): the provider invoices are not registered (404), and
 * no answer carries what runs cost the platform, what is worked out from it, the
 * checks held to the invoices, or a provider's name. Unset, every answer is the
 * one served before the variable existed. Same harness as admin-analytics.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  read: {
    readAtRisk: vi.fn(async (_q: unknown) => ({}) as unknown),
    readChecks: vi.fn(async () => [] as unknown[]),
    readExperimentsOf: vi.fn(async () => []),
    readHealthDays: vi.fn(async () => []),
    readHealthOf: vi.fn(async (_ids: readonly string[]) => ({}) as unknown),
    readNewestRuns: vi.fn(async () => [] as unknown[]),
    readNumbers: vi.fn(async () => ({}) as unknown),
  },
  inputs: { readAmounts: vi.fn(async (_b: unknown) => [{ month: "2026-11", of: "kie", usd: 10, updatedAt: "2026-11-30" }]), saveAmount: vi.fn(async (_b: unknown, _a: unknown, _by: string) => {}) },
  store: {
    readExperiment: vi.fn(async () => ({ key: "next-action-1", controlShare: 0.5, startedOn: null, endedOn: null, before: null })),
    saveExperiment: vi.fn(async (_s: unknown, _by: string) => {}),
    readResult: vi.fn(async () => null as unknown),
  },
  exportPerson: vi.fn(async (_id: string) => ({}) as unknown),
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))
vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("@/ee/analytics/read.js", () => ({ ...h.read, MAX_HEALTH_IDS: 200 }))
vi.mock("@/ee/analytics/inputs.js", async (original) => ({ ...(await original<object>()), ...h.inputs, AD_SPEND: { table: "ad_spend" }, PROVIDER_INVOICES: { table: "provider_invoices" } }))
vi.mock("@/ee/analytics/store.js", () => h.store)
vi.mock("@/ee/analytics/cron.js", () => ({ runAnalytics: vi.fn() }))
vi.mock("@/ee/analytics/runs-here.js", () => ({ runsHere: () => true }))
vi.mock("@/ee/analytics/warehouse/export-person.js", () => ({ exportPerson: h.exportPerson }))
vi.mock("@/ee/analytics/warehouse/source-reader.js", () => ({ readCreditUnitChange: async () => null }))
vi.mock("@/ee/analytics/sync-state.js", () => ({ wholeWarehouseTables: async () => new Set<string>() }))

import { adminAnalyticsRoutes } from "../admin-analytics.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function restore(): void {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
}

const ID = "33333333-3333-4333-8333-333333333333"

const SOURCE = {
  source: "direct", signedUp: 10, payers: 2, paid: 100, net: 90, cost: 30, payersCost: 20, freeCost: 10, value: 60,
  valuePerSignup: 6, valuePerPayer: 30, marginPerPayer: 35, spend: 40, payersOfSpend: 2, costPerPayer: 20, paybackMonths: 1.5, neverPaysBack: false,
}
const SOURCE_SHOWN_EITHER_WAY = { source: "direct", signedUp: 10, payers: 2, paid: 100, net: 90, spend: 40, payersOfSpend: 2, costPerPayer: 20 }
const TOTALS = { customers: 10, payers: 2, net: 90, cost: 30, value: 60, spend: 40 }
const NUMBERS = {
  overview: { customers: 10 },
  aha: null,
  sources: { sources: [SOURCE], totals: TOTALS },
  retention: null,
  revenue: { currency: "usd", until: "2026-11-28T00:00:00.000Z", months: [], listMonthlyMinor: null, liveMonthlyMinor: 0 },
  money: [{ month: "2026-11", currency: "usd", paymentsMinor: 10_000, returnedMinor: 0, disputedMinor: 0, feesMinor: 300, netMinor: 9_700, payments: 2 }],
  costs: [{ month: "2026-11", usd: 30 }],
  risk: null,
  experiment: null,
  asOf: "2026-11-28",
  computedAt: "2026-11-28T03:00:00Z",
}
const CHECKS = [
  { name: "revenue", period: "2026-11", ok: true, ours: 100, theirs: 100, detail: {}, checkedAt: "2026-11-28T03:00:00Z" },
  { name: "model-cost", period: "2026-11", ok: true, ours: 30, theirs: 30, detail: { lanes: [{ lane: "kie", ours: 30, invoice: 30 }] }, checkedAt: "2026-11-28T03:00:00Z" },
  { name: "cost-agrees", period: "28 days", ok: true, ours: 30, theirs: 30, detail: {}, checkedAt: "2026-11-28T03:00:00Z" },
]
const RUNS = [{
  id: "r", status: "partial", started_at: "2026-11-28T02:30:00Z", finished_at: null, started_by: "schedule",
  steps: [
    { step: "money", status: "ok", ms: 3, detail: { rows: 2 } },
    {
      step: "checks", status: "failed", ms: 5,
      problem: "model-cost: the kie lane could not be read; revenue: the totals differ; by a cent",
      detail: { passed: 3, notYet: 1, failed: 2, which: "model-cost 2026-11, revenue 2026-11" },
    },
    { step: "warehouse", status: "failed", ms: 7, problem: "the kie task list could not be read" },
  ],
}]
/** A night whose checks step failed only on checks of what runs cost. */
const COST_ONLY_RUNS = [{
  id: "r2", status: "partial", started_at: "2026-11-29T02:30:00Z", finished_at: "2026-11-29T02:40:00Z", started_by: "schedule",
  steps: [
    { step: "money", status: "ok", ms: 3, detail: { rows: 2 } },
    { step: "checks", status: "failed", ms: 5, problem: "model-cost: the kie lane could not be read", detail: { passed: 4, notYet: 0, failed: 1, which: "model-cost 2026-11" } },
  ],
}]
const HEALTH ={ userId: ID, asOf: "2026-11-28", score: 40, stage: "active", risk: "medium", reasons: [], mainReason: null, nextAction: { kind: "none", label: { en: "x", he: "x" } }, lastActiveOn: null, reachedAha: null, valueUsd: 60, netUsd: 90, source: "direct" }
const { valueUsd: _value, ...HEALTH_WITHOUT_VALUE } = HEALTH
const EXPORT = {
  personId: ID,
  madeAt: "2026-11-28T03:00:00Z",
  tables: [
    { table: "jobs", description: "runs", readFrom: "app", truncated: false, rows: [{ id: "j1", status: "completed", provider: "kie", asked_provider: "kie", provider_cost_usd: 0.4, credits_charged: 10 }] },
    { table: "payments", description: "payments", readFrom: "app", truncated: false, rows: [{ id: "p1", amount_usd: 12 }] },
    { table: "customer_days", description: "days", readFrom: "app", truncated: false, rows: [{ user_id: ID, day: "2026-11-27", runs: 3, cost_usd: 1.2 }] },
  ],
}

let app: FastifyInstance
let authKind = "jwt"

async function build(hidden: boolean): Promise<void> {
  if (hidden) process.env.HIDE_PROVIDER_DETAILS = "true"
  else delete process.env.HIDE_PROVIDER_DETAILS
  app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { userId: "admin-1", authKind })
  })
  await app.register(adminAnalyticsRoutes)
  await app.ready()
}

const get = (url: string) => app.inject({ method: "GET", url })

beforeEach(() => {
  vi.clearAllMocks()
  authKind = "jwt"
  h.read.readNumbers.mockResolvedValue(NUMBERS)
  h.read.readChecks.mockResolvedValue(CHECKS)
  h.read.readNewestRuns.mockResolvedValue(RUNS)
  h.read.readAtRisk.mockResolvedValue({ asOf: "2026-11-28", total: 1, rows: [{ ...HEALTH, email: "a@example.com", fullName: "A", tier: "pro", createdAt: "2026-01-01T00:00:00Z" }] })
  h.read.readHealthOf.mockResolvedValue({ [ID]: HEALTH })
  h.exportPerson.mockResolvedValue(EXPORT)
})

afterEach(async () => {
  await app.close()
  restore()
})

describe("the provider invoices", () => {
  it("unset: read and saved as before", async () => {
    await build(false)
    expect((await get("/v1/admin/analytics/provider-invoices")).json()).toEqual({ data: [{ month: "2026-11", of: "kie", usd: 10, updatedAt: "2026-11-30" }] })
    const saved = await app.inject({ method: "PUT", url: "/v1/admin/analytics/provider-invoices", payload: { month: "2026-11", of: "kie", usd: 5 } })
    expect(saved.json()).toEqual({ data: { saved: true } })
  })

  it("hidden: not registered (404), and nothing is read or saved", async () => {
    await build(true)
    expect((await get("/v1/admin/analytics/provider-invoices")).statusCode).toBe(404)
    const saved = await app.inject({ method: "PUT", url: "/v1/admin/analytics/provider-invoices", payload: { month: "2026-11", of: "kie", usd: 5 } })
    expect(saved.statusCode).toBe(404)
    expect(h.inputs.readAmounts).not.toHaveBeenCalled()
    expect(h.inputs.saveAmount).not.toHaveBeenCalled()
    // The ad spend stays.
    expect((await get("/v1/admin/analytics/ad-spend")).statusCode).toBe(200)
  })
})

describe("GET /v1/admin/analytics/numbers", () => {
  it("unset: the numbers, every check and the runs' own words, exactly as read", async () => {
    await build(false)
    const { data } = (await get("/v1/admin/analytics/numbers")).json()
    expect(data.numbers).toEqual(NUMBERS)
    expect(data.checks).toEqual(CHECKS)
    expect(data.runs).toEqual(RUNS)
  })

  it("hidden: no cost by month, sources without their cost, no cost checks, no provider named in a run's words", async () => {
    await build(true)
    const { data } = (await get("/v1/admin/analytics/numbers")).json()
    const { costs: _costs, ...rest } = NUMBERS
    expect(data.numbers).toEqual({ ...rest, sources: { sources: [SOURCE_SHOWN_EITHER_WAY], totals: { customers: 10, payers: 2, net: 90, spend: 40 } } })
    expect(data.checks.map((c: { name: string }) => c.name)).toEqual(["revenue"])
    expect(data.runs[0].steps).toEqual([
      RUNS[0]!.steps[0],
      { step: "checks", status: "failed", ms: 5, problem: "revenue: the totals differ; by a cent", detail: { failed: 1, which: "revenue 2026-11" } },
      { step: "warehouse", status: "failed", ms: 7, problem: "the provider task list could not be read" },
    ])
    const served = JSON.stringify(data).toLowerCase()
    for (const word of ["kie", "model-cost", "cost-agrees"]) expect(served).not.toContain(word)
  })

  it("hidden, to a key: how each run went, as before", async () => {
    await build(true)
    authKind = "api_token"
    const { data } = (await get("/v1/admin/analytics/numbers")).json()
    expect(data.runs[0].steps).toEqual(RUNS[0]!.steps.map(({ step, status, ms }) => ({ step, status, ms })))
  })

  it("unset: a night whose checks failed only on what runs cost, as read, to an admin and to a key", async () => {
    h.read.readNewestRuns.mockResolvedValue(COST_ONLY_RUNS)
    await build(false)
    expect((await get("/v1/admin/analytics/numbers")).json().data.runs).toEqual(COST_ONLY_RUNS)
    authKind = "api_token"
    const [run] = (await get("/v1/admin/analytics/numbers")).json().data.runs
    expect(run.status).toBe("partial")
    expect(run.steps).toEqual(COST_ONLY_RUNS[0]!.steps.map(({ step, status, ms }) => ({ step, status, ms })))
  })

  it("hidden: a night whose checks failed only on what runs cost went well, to an admin and to a key", async () => {
    h.read.readNewestRuns.mockResolvedValue(COST_ONLY_RUNS)
    await build(true)
    const [shown] = (await get("/v1/admin/analytics/numbers")).json().data.runs
    expect(shown.status).toBe("ok")
    expect(shown.steps).toEqual([COST_ONLY_RUNS[0]!.steps[0], { step: "checks", status: "ok", ms: 5, detail: { failed: 0, which: null } }])
    authKind = "api_token"
    const [toKey] = (await get("/v1/admin/analytics/numbers")).json().data.runs
    expect(toKey.status).toBe("ok")
    expect(toKey.steps).toEqual([{ step: "money", status: "ok", ms: 3 }, { step: "checks", status: "ok", ms: 5 }])
  })
})

describe("GET /v1/admin/analytics/sources", () => {
  it("unset: each source with its cost, value and payback", async () => {
    await build(false)
    const { data } = (await get("/v1/admin/analytics/sources")).json()
    expect(data.sources).toEqual([SOURCE])
    expect(data.totals).toEqual(TOTALS)
  })

  it("hidden: each source and the totals without anything worked out from what runs cost", async () => {
    await build(true)
    const { data } = (await get("/v1/admin/analytics/sources")).json()
    expect(data).toEqual({
      asOf: "2026-11-28", computedAt: "2026-11-28T03:00:00Z", until: "2026-11-28T00:00:00.000Z",
      sources: [SOURCE_SHOWN_EITHER_WAY], totals: { customers: 10, payers: 2, net: 90, spend: 40 }, retention: null,
    })
  })
})

describe("an account's value", () => {
  it("unset: at risk, health and the account carry the value", async () => {
    await build(false)
    expect((await get("/v1/admin/analytics/at-risk")).json().data.rows[0].valueUsd).toBe(60)
    expect((await get(`/v1/admin/analytics/health?ids=${ID}`)).json()).toEqual({ data: { [ID]: HEALTH } })
    expect((await get(`/v1/admin/analytics/customers/${ID}`)).json().data.health).toEqual(HEALTH)
  })

  it("hidden: none carries the value; what it paid stays", async () => {
    await build(true)
    const row = (await get("/v1/admin/analytics/at-risk")).json().data.rows[0]
    expect(row).not.toHaveProperty("valueUsd")
    expect(row.netUsd).toBe(90)
    expect((await get(`/v1/admin/analytics/health?ids=${ID}`)).json()).toEqual({ data: { [ID]: HEALTH_WITHOUT_VALUE } })
    expect((await get(`/v1/admin/analytics/customers/${ID}`)).json().data.health).toEqual(HEALTH_WITHOUT_VALUE)
  })
})

describe("GET /v1/admin/analytics/customers/:id/export", () => {
  it("unset: every column, as read", async () => {
    await build(false)
    expect(JSON.parse((await get(`/v1/admin/analytics/customers/${ID}/export`)).body)).toEqual(EXPORT)
  })

  it("hidden: without the columns that name a provider or say what a run cost the platform", async () => {
    await build(true)
    const body = JSON.parse((await get(`/v1/admin/analytics/customers/${ID}/export`)).body)
    expect(body.tables[0].rows).toEqual([{ id: "j1", status: "completed", credits_charged: 10 }])
    expect(body.tables[1]).toEqual(EXPORT.tables[1])
    expect(body.tables[2].rows).toEqual([{ user_id: ID, day: "2026-11-27", runs: 3 }])
    expect({ ...body, tables: [] }).toEqual({ ...EXPORT, tables: [] })
  })
})
