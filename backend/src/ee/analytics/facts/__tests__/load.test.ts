// @test-watches supabase/migrations/*_analytics_results.sql
import { describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ rpc: async (_name: string, _args: unknown): Promise<{ data: unknown; error: { message: string } | null }> => ({ data: null, error: null }) }))
vi.mock("../../../../lib/supabase.js", () => ({ supabase: { rpc: (name: string, args: unknown) => h.rpc(name, args) } }))
vi.mock("../../known-names.js", () => ({ namesToCount: async () => [] }))

const { loadFacts } = await import("../load.js")
const { firstTouchKeys } = await import("../sources.js")
const { countCustomerDays, refreshDays, refreshRanges, unsettledFrom, FIRST_DAY, REFRESH_DAYS } = await import("../refresh.js")
const { keptSince, monthsKeptSince, visitsSinceOf, visitsKnownFrom, withoutVisits, dayNumber } = await import("../types.js")
const { KEEP_DAYS } = await import("../../warehouse/types.js")
const { day } = await import("../../models/__tests__/fixtures.js")
type ReadRequest = import("../../paged-read.js").ReadRequest
type SourceRow = import("../../paged-read.js").SourceRow

const NOW = Date.parse("2026-11-28T02:30:00Z")

const profile = (id: string, over: Record<string, unknown> = {}): SourceRow => ({
  id, created_at: "2026-08-01T00:00:00Z", tier: "basic", subscription_tier: "free", role: "user", email: `${id}@example.com`, total_credits: 1_000,
  subscription_credits: 900, subscription_ended_at: null, ...over,
})

const readSources = async (ids: readonly string[]) => new Map(ids.filter((id) => id === "u1").map((id) => [id, "organic-search:google"]))
const readCosts = async () => [
  { month: "2026-11", account: "customer", usd: "10.5" }, { month: "2026-11", account: "none", usd: "1.004" }, { month: "2026-11", account: "internal", usd: "300" }, { month: "2026-10", account: "customer", usd: "2" },
]

function reader(rows: Record<string, SourceRow[]>) {
  const asked: ReadRequest[] = []
  return { asked, read: async (request: ReadRequest) => { asked.push(request); return rows[request.source] ?? [] } }
}

const full = {
  profiles: [profile("u1"), profile("u2", { tier: null, total_credits: null }), profile("staff", { role: "admin" }), profile("own", { email: "x@nodaro.ai" })],
  customer_days: [
    { user_id: "u1", day: "2026-11-02", runs: 3, succeeded: 2, failed: 1, cost_usd: "0.250000", wait_ms: 1000 },
    { user_id: "u1", day: "2026-11-01", runs: 1, succeeded: 1 },
    { user_id: "staff", day: "2026-11-01", runs: 9 },
  ],
  stripe_balance_entries: [
    { id: "t1", reporting_category: "charge", amount_minor: 1_200, fee_minor: 65, net_minor: 1_135, currency: "usd", source_id: "ch_1", created_at: "2026-11-01T00:00:00Z" },
    { id: "t2", reporting_category: "charge", amount_minor: 10_000, fee_minor: 320, net_minor: 9_680, currency: "usd", source_id: "ch_org", created_at: "2026-11-02T00:00:00Z" },
    { id: "t3", reporting_category: "charge", amount_minor: 5_900, fee_minor: 200, net_minor: 5_700, currency: "usd", source_id: "ch_own", created_at: "2026-11-03T00:00:00Z" },
    { id: "t4", reporting_category: "charge", amount_minor: 1_200, fee_minor: 65, net_minor: 1_135, currency: "usd", source_id: "ch_gone", created_at: "2026-11-04T00:00:00Z" },
  ],
  stripe_charges: [{ id: "ch_1", customer_id: "cus_1" }, { id: "ch_org", customer_id: "cus_org" }, { id: "ch_own", customer_id: "cus_own" }, { id: "ch_gone", customer_id: "cus_gone" }],
  stripe_customers: [{ stripe_customer_id: "cus_1", user_id: "u1", org_id: null }, { stripe_customer_id: "cus_org", user_id: null, org_id: "org1" }, { stripe_customer_id: "cus_own", user_id: "staff", org_id: null }],
  organizations: [{ id: "org1", owner_user_id: "u2" }],
  stripe_invoices: [
    { id: "in_1", customer_id: "cus_1", subscription_id: "sub_1", status: "paid", attempted: true, amount_remaining_minor: 0, created_at: "2026-11-15T00:00:00Z" },
    { id: "in_own", customer_id: "cus_own", subscription_id: "sub_own", status: "paid", attempted: true, amount_remaining_minor: 0, created_at: "2026-11-15T00:00:00Z" },
  ],
  stripe_invoice_lines: ["1", "own"].map((x) => ({
    id: `il_${x}`, invoice_id: `in_${x}`, subscription_id: `sub_${x}`, price_id: "price_1", currency: "usd", amount_minor: 1_200, discount_minor: 0, proration: false,
    period_start: "2026-11-15T00:00:00Z", period_end: "2026-12-15T00:00:00Z", created_at: "2026-11-15T00:00:00Z",
  })),
  stripe_subscription_states: ["1", "own"].map((x) => ({
    id: `sub_${x}`, customer_id: `cus_${x}`, status: "active", price_id: "price_1", monthly_minor: 1_200, currency: "usd", interval: "month", current_period_start: "2026-11-15T00:00:00Z",
    current_period_end: "2026-12-15T00:00:00Z", cancel_at_period_end: false, cancel_at: null, ended_at: null, cancel_reason: null,
  })),
  stripe_events: [{ id: "evt_1", type: "customer.subscription.updated", subscription_id: "sub_1", price_id: "price_1", monthly_minor: 1_200, previous_price_id: "price_2", created_at: "2026-11-20T00:00:00Z" }],
  ad_spend: [{ month: "2026-11-01", source: "google", usd: "120.50" }],
  user_consents: [{ user_id: "u1", kind: "marketing_email", status: "granted" }, { user_id: "u2", kind: "marketing_email", status: "withdrawn" }],
}

describe("loadFacts", () => {
  it("reads the customers, never the company's own accounts, and keeps no email", async () => {
    const facts = await loadFacts(NOW, { read: reader(full).read, readSources, readCosts })
    expect(facts.customers.map((c) => c.id)).toEqual(["u1", "u2"])
    expect(JSON.stringify(facts)).not.toContain("example.com")
    expect(facts.customers[0]).toEqual({ id: "u1", createdAt: "2026-08-01T00:00:00Z", tier: "basic", creditsLeft: 1_000, source: "organic-search:google", subscriptionEndedAt: null })
    expect(facts.customers[1]).toMatchObject({ tier: "free", source: "unknown", creditsLeft: null })
  })

  it("gives each customer their days, oldest first, as numbers", async () => {
    const facts = await loadFacts(NOW, { read: reader(full).read, readSources, readCosts })
    expect([...facts.days.keys()]).toEqual(["u1"])
    expect(facts.days.get("u1")!.map((d) => [d.day, d.runs, d.costUsd, d.visits])).toEqual([["2026-11-01", 1, 0, 0], ["2026-11-02", 3, 0.25, 0]])
  })

  it("gives whose money it is, the plan as it stands, what was spent and who may be written to", async () => {
    const facts = await loadFacts(NOW, { read: reader(full).read, readSources, readCosts })
    expect(facts.money[0]).toMatchObject({ customerId: "u1", kind: "payment", netMinor: 1_135 })
    expect([...facts.paidUntil]).toEqual([["u1", "2026-12-15"]])
    expect(facts.changes).toEqual([{ subscription: "sub_1", at: "2026-11-20T00:00:00Z", monthlyMinor: 1_200 }])
    expect(facts.plans.get("u1")).toMatchObject({ paid: true, renewsOn: "2026-12-15", usedShare: 0.8 })
    expect(facts.spend).toEqual([{ source: "google", month: "2026-11", usd: 120.5 }])
    expect([...facts.consented]).toEqual(["u1"])
    expect(facts).toMatchObject({ today: "2026-11-28", now: NOW })
  })

  it("leaves the company's own accounts out of the money as out of the cost, and keeps accounts that are gone in both", async () => {
    const facts = await loadFacts(NOW, { read: reader(full).read, readSources, readCosts })
    expect(facts.money.map((m) => [m.customerId, m.netMinor])).toEqual([["u1", 1_135], ["u2", 9_680], [null, 1_135]])
    expect(facts.lines.map((l) => l.customer)).toEqual(["cus_1"])
    expect(facts.states.map((s) => s.id)).toEqual(["sub_1"])
    expect(facts.ends.map((e) => e.subscription)).toEqual(["sub_1"])
    expect(facts.costs).toEqual([{ month: "2026-10", usd: 2 }, { month: "2026-11", usd: 11.5 }])
  })

  it("says until when the payments were read, and how plans stood then", async () => {
    expect((await loadFacts(NOW, { read: reader(full).read, readSources, readCosts })).moneyAt).toBe(NOW)
    // Read three weeks ago, before the plan of the 15th was paid for its month: nothing is told of it since.
    const moneyAt = Date.parse("2026-11-16T02:30:00Z")
    const old = await loadFacts(NOW, { read: reader(full).read, readSources, readCosts, moneyAt })
    expect(old.moneyAt).toBe(moneyAt)
    expect(old.plans.get("u1")).toMatchObject({ paid: true })
    // A clock ahead of ours says nothing of tomorrow.
    expect((await loadFacts(NOW, { read: reader(full).read, readSources, readCosts, moneyAt: NOW + 60_000 })).moneyAt).toBe(NOW)
  })

  it("has a plan as plans and their invoices say it stood, whatever else was read before them", async () => {
    const DAY = 86_400_000
    const moneyAt = NOW - 12 * DAY
    const renewal = (id: string, at: number) => ({ id: `in_${id}`, customer_id: `cus_${id}`, subscription_id: `sub_${id}`, status: "open", billing_reason: "subscription_cycle", attempted: true, amount_remaining_minor: 1_200, created_at: new Date(at).toISOString() })
    const failed = async (at: number, dates: { plansAt?: number; invoicesAt?: number }) => {
      const rows = { ...full, stripe_invoices: [renewal("1", at)] }
      const facts = await loadFacts(NOW, { read: reader(rows).read, readSources, readCosts, moneyAt, ...dates })
      return [facts.moneyAt, facts.plansAt, facts.invoicesAt, facts.plans.get("u1")!.paymentFailed]
    }
    // A renewal that failed counts for thirty days: until when its invoice was read, if that was before the plan was.
    expect(await failed(NOW - 30 * DAY - 500, { plansAt: NOW, invoicesAt: NOW - 1_000 })).toEqual([moneyAt, NOW, NOW - 1_000, true])
    expect(await failed(NOW - 30 * DAY - 1_500, { plansAt: NOW, invoicesAt: NOW - 1_000 })).toEqual([moneyAt, NOW, NOW - 1_000, false])
    expect(await failed(NOW - 30 * DAY - 500, { plansAt: NOW - 1_000, invoicesAt: NOW })).toEqual([moneyAt, NOW - 1_000, NOW, true])
    expect(await failed(NOW - 30 * DAY - 500, { plansAt: NOW, invoicesAt: NOW })).toEqual([moneyAt, NOW, NOW, false])
    // Where nothing is said of them, they were read with the rest.
    expect(await failed(NOW - 40 * DAY, {})).toEqual([moneyAt, moneyAt, moneyAt, true])
  })

  it("knows what the days that are no longer kept came to", async () => {
    const { asked, read } = reader({ ...full, customer_old_days: [{ user_id: "u1", runs: "1200", succeeded: "900", cost_usd: "31.250000" }] })
    const facts = await loadFacts(NOW, { read, readSources, readCosts })
    expect(facts.oldDays.get("u1")).toEqual({ runs: 1_200, succeeded: 900, costUsd: 31.25 })
    expect(facts.oldDays.get("u2")).toBeUndefined()
    expect(asked.find((a) => a.source === "customer_old_days")!.order).toEqual(["user_id"])
  })

  it("gives an organization's payments to its owner", async () => {
    const facts = await loadFacts(NOW, { read: reader(full).read, readSources, readCosts })
    expect(facts.money.find((m) => m.grossMinor === 10_000)!.customerId).toBe("u2")
  })

  it("reads each table in an order that is unique, so paging never skips a row", async () => {
    const { asked, read } = reader(full)
    await loadFacts(NOW, { read, readSources, readCosts })
    for (const request of asked) expect(request.order.length, request.source).toBeGreaterThan(0)
    expect(asked.find((a) => a.source === "customer_days")!.order).toEqual(["user_id", "day"])
  })
})

describe("where accounts came from", () => {
  it("is the key the Users and Funnel pages use, two hundred accounts at a time", async () => {
    const read = vi.fn(async (ids: readonly string[]) => ids.slice(0, 3).map((id, i) => ({
      id, slug: ["organic-search", "chatgpt-com", null][i] ?? null, visit_channel: i === 0 ? "organic-search" : null, visit_source: i === 0 ? "google" : null,
    })))
    const keys = await firstTouchKeys(Array.from({ length: 450 }, (_, i) => `u${i}`), read)
    expect(read.mock.calls.map(([ids]) => ids.length)).toEqual([200, 200, 50])
    expect([keys.get("u0"), keys.get("u1"), keys.get("u2")]).toEqual(["organic-search:google", "ai-assistant:chatgpt", "unknown"])
  })
})

describe("what is no longer kept", () => {
  it("is nothing until the first day anything was run on is older than it is kept", () => {
    expect(keptSince("2026-11-28")).toBeNull()
    expect(monthsKeptSince("2026-11-28")).toBeNull()
    expect(keptSince("2027-02-02")).toBeNull()
  })

  it("is what is older than the days are kept, of months every one that is not whole", () => {
    expect(keptSince("2027-02-03")).toBe("2025-01-02")
    expect(monthsKeptSince("2027-02-03")).toBe("2025-02-01")
    expect(keptSince("2028-01-03")).toBe("2025-12-02")
    expect(monthsKeptSince("2028-01-03")).toBe("2026-01-01")
    expect(keptSince("2027-03-05")).toBe("2025-02-01")
    expect(monthsKeptSince("2027-03-05")).toBe("2025-02-01")
  })

  it("is as many days as the database removes them after", async () => {
    const { readdirSync, readFileSync } = await import("node:fs")
    const dir = new URL("../../../../../../supabase/migrations/", import.meta.url)
    const file = readdirSync(dir).find((f) => f.endsWith("_analytics_results.sql"))!
    expect(readFileSync(new URL(file, dir), "utf8")).toContain(`v_behavior date := p_today - ${KEEP_DAYS.behavior};`)
  })
})

describe("counting the days again", () => {
  it("counts the last four weeks, today too", () => {
    const ranges = refreshRanges("2026-11-28", null)
    expect([ranges[0]!.from, ranges.at(-1)!.to]).toEqual(["2026-11-01", "2026-11-29"])
    expect(REFRESH_DAYS).toBeLessThan(30)
  })

  it("counts a week at a time and without gaps, from the beginning the first time", () => {
    const ranges = refreshRanges("2026-11-28", FIRST_DAY)
    expect(ranges[0]!.from).toBe(FIRST_DAY)
    expect(ranges.at(-1)!.to).toBe("2026-11-29")
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]!.from).toBe(ranges[i - 1]!.to)
    for (const r of ranges) expect(dayNumber(r.to) - dayNumber(r.from)).toBeLessThanOrEqual(7)
  })

  it("goes on where a first count stopped, and always counts the last four weeks", () => {
    expect(refreshRanges("2026-11-28", "2026-06-01")[0]!.from).toBe("2026-06-01")
    expect(refreshRanges("2026-11-28", "2026-11-27")[0]!.from).toBe("2026-11-01")
    // Nights that did not count for longer than four weeks: from the day of the last one that did.
    expect(refreshRanges("2026-11-28", "2026-10-11").map((r) => r.from)[0]).toBe("2026-10-11")
  })

  it("goes back, after nights that did not count, to the days the first of them would have counted again", () => {
    // Every night: no more than the four weeks.
    expect(refreshRanges("2026-11-28", unsettledFrom("2026-11-27", "2026-11-28"))[0]!.from).toBe("2026-11-01")
    // The day after: the same days as that night, and one more.
    expect(unsettledFrom("2026-11-27", "2026-11-28")).toBe(refreshRanges("2026-11-28", null)[0]!.from)
    // Five nights without: what was not settled then, and everything since.
    expect(refreshRanges("2026-11-28", unsettledFrom("2026-11-22", "2026-11-28"))[0]!.from).toBe("2026-10-27")
    // Five weeks: of the days that were counted then no further back than what was deleted meanwhile is kept, or they would be counted with more than there was.
    expect(unsettledFrom("2026-10-26", "2026-11-28")).toBe("2026-10-25")
    // Longer: every day nobody counted, the one they stopped on too, of which only the night was.
    expect(unsettledFrom("2026-10-24", "2026-11-28")).toBe("2026-10-24")
    expect(refreshRanges("2026-11-28", unsettledFrom("2026-09-28", "2026-11-28"))[0]!.from).toBe("2026-09-28")
  })

  it("first finds the steps of another run's inside that were not kept as they were made, and then counts", async () => {
    const calls: [string, Record<string, unknown>][] = []
    h.rpc = async (name, args) => {
      calls.push([name, args as Record<string, unknown>])
      return { data: name === "analytics_refresh_customer_days" ? 7 : null, error: null }
    }
    expect(await countCustomerDays("2026-11-01", "2026-11-08")).toBe(7)
    expect(await countCustomerDays("2026-11-01", "2026-11-08", "u1")).toBe(7)
    expect(calls.map(([name]) => name)).toEqual(["analytics_place_steps", "analytics_refresh_customer_days", "analytics_place_steps", "analytics_refresh_customer_days"])
    expect(calls[0]![1]).toEqual({ p_from: "2026-11-01", p_to: "2026-11-08" })
    expect(calls[2]![1]).toEqual({ p_from: "2026-11-01", p_to: "2026-11-08", p_user: "u1" })
    expect(calls[1]![1]).not.toHaveProperty("p_user")
    expect(calls[3]![1]).toMatchObject({ p_user: "u1" })
    // Without the first, the second would count the steps too.
    h.rpc = async (name) => ({ data: null, error: name === "analytics_place_steps" ? { message: "no" } : null })
    await expect(countCustomerDays("2026-11-01", "2026-11-08")).rejects.toThrow("analytics_place_steps failed: no")
  })

  it("adds up what each range counted, and says how far it got", async () => {
    const customers = vi.fn(async () => 10)
    const models = vi.fn(async () => 4)
    const counted = vi.fn(async () => {})
    expect(await refreshDays("2026-11-28", null, { customers, models, counted })).toEqual({ customerDays: 40, modelDays: 16 })
    expect(customers).toHaveBeenCalledWith("2026-11-01", "2026-11-08")
    expect(counted.mock.calls).toEqual([["2026-11-08"], ["2026-11-15"], ["2026-11-22"], ["2026-11-29"]])
    const fails = vi.fn(async (from: string) => { if (from === "2026-11-15") throw new Error("too long"); return 1 })
    counted.mockClear()
    await expect(refreshDays("2026-11-28", null, { customers: fails, models, counted })).rejects.toThrow("too long")
    expect(counted.mock.calls).toEqual([["2026-11-08"], ["2026-11-15"]])
  })
})

describe("from when visits are known", () => {
  it("is the first whole day: the one after the first with any", () => {
    expect(visitsSinceOf([[day("2026-11-20", { runs: 1 })], [day("2026-11-22", { visits: 2 }), day("2026-11-23", { visits: 1 })]])).toBe("2026-11-23")
    expect(visitsSinceOf([[day("2026-11-20", { runs: 1 })]])).toBeNull()
  })

  it("says whether a stretch that began on a day had them", () => {
    expect(visitsKnownFrom(dayNumber("2026-11-23"), "2026-11-23")).toBe(true)
    expect(visitsKnownFrom(dayNumber("2026-11-22"), "2026-11-23")).toBe(false)
    expect(visitsKnownFrom(dayNumber("2026-11-22"), null)).toBe(false)
    expect(visitsKnownFrom(dayNumber("2026-11-22"), undefined)).toBe(true)
  })

  it("leaves the runs of a day and takes its visits", () => {
    const days = [day("2026-11-20", { runs: 1, visits: 2, visitSeconds: 60 }), day("2026-11-21", { visits: 1 }), day("2026-11-22", { runs: 2 })]
    expect(withoutVisits(days).map((d) => [d.day, d.runs, d.visits, d.visitSeconds])).toEqual([["2026-11-20", 1, 0, 0], ["2026-11-22", 2, 0, 0]])
  })
})
