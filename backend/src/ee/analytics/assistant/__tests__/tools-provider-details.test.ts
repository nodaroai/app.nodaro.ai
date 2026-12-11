/**
 * The admin's assistant where provider details are hidden (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts): its tools leave out what the admin's screens leave
 * out there (what runs cost the platform, what is worked out from it, the checks
 * held to the invoices), and neither the guide nor a description speaks of it.
 * Unset, every guide, description and answer is the one served before. Same
 * harness as tools.test.ts.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ID = "33333333-3333-4333-8333-333333333333"

const h = vi.hoisted(() => ({
  read: {
    readAtRisk: vi.fn(),
    readChecks: vi.fn(),
    readExperimentsOf: vi.fn(async () => []),
    readHealthDays: vi.fn(async () => []),
    readHealthOf: vi.fn(),
    readNewestRuns: vi.fn(),
    readNumbers: vi.fn(),
  },
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: vi.fn(),
    from: () => {
      const chain = { select: () => chain, eq: () => chain, ilike: () => chain, limit: async () => ({ data: [{ id: ID, email: null }], error: null }) }
      return chain
    },
  },
}))
vi.mock("../../read.js", () => h.read)
vi.mock("../../orgs.js", () => ({ readOrganization: vi.fn(), readOrganizations: vi.fn(async () => []) }))
vi.mock("../../store.js", () => ({ readExperiment: async () => ({ key: "next-action-2", before: null }) }))
vi.mock("../../weekly/store.js", () => ({ readPeople: vi.fn(), countPeople: vi.fn(), readSummary: vi.fn(), readWeeks: vi.fn(async () => []) }))
vi.mock("../../weekly/drill.js", () => ({ readFailures: vi.fn(), readLastThings: vi.fn(), readTimeline: vi.fn() }))

const { numbersServer } = await import("../tools.js")
const { GUIDE, GUIDE_WITHOUT_COST } = await import("../guide.js")

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function restore(): void {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
}

function setHidden(hidden: boolean): void {
  if (hidden) process.env.HIDE_PROVIDER_DETAILS = "true"
  else delete process.env.HIDE_PROVIDER_DETAILS
}

async function client() {
  const server = numbersServer()
  const [a, b] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: "test", version: "1" })
  await Promise.all([server.connect(a), c.connect(b)])
  return c
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await (await client()).callTool({ name, arguments: args })) as { content: { text: string }[] }
  const text = res.content[0]!.text
  return { text, json: () => JSON.parse(text) }
}

/** The four descriptions that speak of cost, as they were before the variable. */
const DESCRIPTIONS_BEFORE = {
  numbers_checks: "What the numbers were checked against (the payment provider's totals, provider invoices, who really left), whether each check held, and how the last nightly runs went.",
  source_value: "Per source customers first came from: sign-ups, payers, net revenue, what their runs cost, value per payer, ad spend, cost per payer and months to pay back. Plus the totals.",
  revenue: "Monthly plan revenue and how it moved (new, expansion, contraction, churn, failed payments, net revenue retention), every month's money after fees, refunds and disputes, and what its runs cost.",
  customers_at_risk: "Accounts at risk of leaving, the ones worth most first, with the main reason and the next best action. Accounts are ids with a link to their page.",
}

const SOURCE = {
  source: "direct", signedUp: 10, payers: 2, paid: 100, net: 90, cost: 30, payersCost: 20, freeCost: 10, value: 60,
  valuePerSignup: 6, valuePerPayer: 30, marginPerPayer: 35, spend: 40, payersOfSpend: 2, costPerPayer: 20, paybackMonths: 1.5, neverPaysBack: false,
}
const TOTALS = { customers: 10, payers: 2, net: 90, cost: 30, value: 60, spend: 40 }
const MONEY = [{ month: "2026-11", currency: "usd", paymentsMinor: 10_000, returnedMinor: 0, disputedMinor: 0, feesMinor: 300, netMinor: 9_700, payments: 2 }]
const NUMBERS = { asOf: "2026-11-28", sources: { sources: [SOURCE], totals: TOTALS }, revenue: { currency: "usd", months: [] }, money: MONEY, costs: [{ month: "2026-11", usd: 30 }] }
const CHECKS = [
  { name: "revenue", period: "2026-11", ok: true },
  { name: "model-cost", period: "2026-11", ok: true, detail: { lanes: [{ lane: "kie", ours: 30, invoice: 30 }] } },
  { name: "cost-agrees", period: "28 days", ok: true },
]
const HEALTH = {
  userId: ID, asOf: "2026-11-28", score: 30, stage: "active", risk: "high", reasons: [], mainReason: null,
  nextAction: { kind: "win-back", label: { en: "Send a win-back message", he: "x" } }, lastActiveOn: "2026-11-08", reachedAha: false, valueUsd: 12.5, netUsd: 20, source: "direct",
}

beforeEach(() => {
  vi.clearAllMocks()
  h.read.readNumbers.mockResolvedValue(NUMBERS)
  h.read.readChecks.mockResolvedValue(CHECKS)
  h.read.readNewestRuns.mockResolvedValue([{ id: "r", status: "ok", started_at: "2026-11-28T02:30:00Z", finished_at: null, started_by: "schedule", steps: [{ step: "checks", status: "ok", ms: 5, detail: { failed: 0, which: null } }] }])
  h.read.readAtRisk.mockResolvedValue({ total: 1, rows: [{ ...HEALTH, email: null, fullName: null, tier: "pro", createdAt: "2026-06-01T00:00:00Z" }] })
  h.read.readHealthOf.mockResolvedValue({ [ID]: HEALTH })
})

afterEach(restore)

describe("unset", () => {
  it("gives the guide and the descriptions as they were", async () => {
    setHidden(false)
    const c = await client()
    expect(c.getInstructions()).toBe(GUIDE)
    const { tools } = await c.listTools()
    for (const [name, description] of Object.entries(DESCRIPTIONS_BEFORE)) expect(tools.find((t) => t.name === name)?.description, name).toBe(description)
    expect(JSON.parse((await call("guide")).text)).toBe(GUIDE)
  })

  it("answers with what runs cost and what is worked out from it", async () => {
    setHidden(false)
    expect((await call("revenue")).json()).toEqual({ asOf: "2026-11-28", recurring: NUMBERS.revenue, moneyByMonth: MONEY, modelCostByMonth: NUMBERS.costs })
    expect((await call("source_value")).json()).toEqual({ asOf: "2026-11-28", sources: [{ ...SOURCE, name: "Direct" }], totals: TOTALS })
    expect((await call("numbers_checks")).json().checks).toEqual(CHECKS)
    expect((await call("customers_at_risk")).json().customers[0].valueUsd).toBe(12.5)
    expect((await call("customer", { account: ID })).json().valueUsd).toBe(12.5)
  })
})

describe("hidden", () => {
  it("gives a guide and descriptions that do not speak of what runs cost", async () => {
    setHidden(true)
    const c = await client()
    expect(c.getInstructions()).toBe(GUIDE_WITHOUT_COST)
    expect(JSON.parse((await call("guide")).text)).toBe(GUIDE_WITHOUT_COST)
    const { tools } = await c.listTools()
    for (const t of tools) expect(t.description, t.name).not.toMatch(/runs cost|invoice|worth most|pay back/i)
  })

  it("answers without what runs cost the platform, what is worked out from it, or the checks held to it", async () => {
    setHidden(true)
    expect((await call("revenue")).json()).toEqual({ asOf: "2026-11-28", recurring: NUMBERS.revenue, moneyByMonth: MONEY })
    expect((await call("source_value")).json()).toEqual({
      asOf: "2026-11-28",
      sources: [{ source: "direct", signedUp: 10, payers: 2, paid: 100, net: 90, spend: 40, payersOfSpend: 2, costPerPayer: 20, name: "Direct" }],
      totals: { customers: 10, payers: 2, net: 90, spend: 40 },
    })
    const checks = await call("numbers_checks")
    expect(checks.json().checks).toEqual([CHECKS[0]])
    expect(checks.text.toLowerCase()).not.toContain("kie")
    const atRisk = (await call("customers_at_risk")).json().customers[0]
    expect(atRisk).not.toHaveProperty("valueUsd")
    expect(atRisk.netUsd).toBe(20)
    const one = (await call("customer", { account: ID })).json()
    expect(one).not.toHaveProperty("valueUsd")
    expect(one).toMatchObject({ account: ID, netUsd: 20, scores: [], experiments: [] })
  })

  it("tells the customers at risk in the order they are served: the ones who paid most first", async () => {
    setHidden(true)
    const { tools } = await (await client()).listTools()
    expect(tools.find((t) => t.name === "customers_at_risk")?.description).toContain("the ones who paid most first")
  })

  it("points to no warehouse, which keeps what was copied before; the guide as written still does", () => {
    expect(GUIDE).toContain("analytics warehouse")
    expect(GUIDE_WITHOUT_COST).not.toMatch(/warehouse/i)
  })
})

describe("a night whose checks failed only on what runs cost", () => {
  const NIGHT = [{
    id: "r", status: "partial", started_at: "2026-11-28T02:30:00Z", finished_at: "2026-11-28T02:40:00Z", started_by: "schedule",
    steps: [
      { step: "money", status: "ok", ms: 3, detail: { rows: 2 } },
      { step: "checks", status: "failed", ms: 5, problem: "cost-agrees: by a cent", detail: { passed: 4, notYet: 0, failed: 1, which: "cost-agrees 28 days" } },
    ],
  }]

  it("unset: how it went, as kept", async () => {
    setHidden(false)
    h.read.readNewestRuns.mockResolvedValue(NIGHT)
    const [run] = (await call("numbers_checks")).json().runs
    expect(run.status).toBe("partial")
    expect(run.steps).toEqual([{ step: "money", status: "ok", ms: 3 }, { step: "checks", status: "failed", ms: 5 }])
  })

  it("hidden: went well, and so did its checks step", async () => {
    setHidden(true)
    h.read.readNewestRuns.mockResolvedValue(NIGHT)
    const [run] = (await call("numbers_checks")).json().runs
    expect(run.status).toBe("ok")
    expect(run.steps).toEqual([{ step: "money", status: "ok", ms: 3 }, { step: "checks", status: "ok", ms: 5 }])
  })
})
