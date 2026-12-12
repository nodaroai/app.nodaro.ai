import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  here: true,
  moneyAt: null as number | null,
  tables: {} as Record<string, unknown>,
  rpc: {} as Record<string, unknown>,
  rpcCalls: [] as [string, unknown][],
  updates: [] as [string, unknown][],
  pages: {} as Record<string, Record<string, unknown>[]>,
}))

vi.mock("../../../lib/supabase.js", () => {
  const from = (table: string) => {
    const builder: Record<string, unknown> = {}
    let updating = false
    for (const m of ["select", "eq", "in", "gte", "order", "limit", "lt", "neq"]) builder[m] = () => builder
    builder.update = (row: unknown) => { updating = true; h.updates.push([table, row]); return builder }
    const answer = () => ({ data: updating ? null : (h.tables[table] ?? null), error: null })
    builder.maybeSingle = async () => {
      const { data } = answer()
      return { data: Array.isArray(data) ? (data[0] ?? null) : data, error: null }
    }
    builder.then = (resolve: (v: unknown) => unknown) => resolve(answer())
    return builder
  }
  return { supabase: { from, rpc: async (name: string, args: unknown) => { h.rpcCalls.push([name, args]); return { data: h.rpc[name] ?? null, error: null } } } }
})

vi.mock("../runs-here.js", () => ({ runsHere: () => h.here }))
vi.mock("../sync-state.js", () => ({
  moneyReadAt: async () => h.moneyAt,
  // A plan stands as these two say: the other kinds may have been read last long before.
  kindReadAt: async (...kinds: string[]) => (kinds.join() === "subscriptions,invoices" ? h.moneyAt : 0),
}))
vi.mock("../known-names.js", () => ({ named: (_: unknown, name: string) => name, readNames: async () => ({ kinds: new Set(), models: new Set() }), OTHER_NAME: "other" }))
vi.mock("../paged-read.js", async (original) => ({
  ...(await original<object>()),
  readAll: async ({ source }: { source: string }) => h.pages[source] ?? [],
}))

const { healthView, readAtRisk, readNumbers, readChecks } = await import("../read.js")
const { readOrganization, readOrganizations } = await import("../orgs.js")
const { liveHealth } = await import("../live.js")
const { customerOverview, readCustomerOverview } = await import("../overview.js")

const ID = "33333333-3333-4333-8333-333333333333"
const NOW = Date.parse("2026-11-28T12:00:00Z")

const row = (over: Record<string, unknown> = {}) => ({
  user_id: ID, as_of: "2026-11-28", score: 30, stage: "active" as const, risk: "high" as const,
  reasons: [{ rule: "recency", points: -20, text: { en: "Last active 20 days ago.", he: "לפני 20 ימים" } }, { rule: "paying", points: 10, text: { en: "Pays.", he: "משלם" } }],
  next_action: "win-back", last_active_on: "2026-11-08", reached_aha: false, value_usd: "12.50", net_usd: "20.00", source: "direct", ...over,
})

beforeEach(() => {
  h.here = true
  h.moneyAt = null
  h.tables = {}
  h.rpc = {}
  h.rpcCalls.length = 0
  h.updates.length = 0
  h.pages = {}
})

describe("how an account is doing, as it is read", () => {
  it("has its main worry and its next action in both languages", () => {
    const view = healthView(row())
    expect(view).toMatchObject({ score: 30, risk: "high", valueUsd: 12.5, netUsd: 20, source: "direct", mainReason: { rule: "recency" }, nextAction: { kind: "win-back", label: { en: "Send a win-back message" } } })
  })

  it("has no worry when nothing took points, and no action it does not know", () => {
    expect(healthView(row({ reasons: null, next_action: "constructor", value_usd: null, net_usd: null }))).toMatchObject({ mainReason: null, nextAction: { kind: "none" }, valueUsd: null, netUsd: null })
  })
})

describe("who is at risk", () => {
  it("is asked of the database as a page, and names them", async () => {
    h.rpc.analytics_at_risk = { total: 41, rows: [{ ...row(), email: "a@b.c", full_name: "A", tier: "basic", created_at: "2026-08-01T00:00:00Z" }] }
    const page = await readAtRisk({ risks: ["high"], search: "", page: 2, pageSize: 20 })
    expect(h.rpcCalls[0]).toEqual(["analytics_at_risk", { p_risks: ["high"], p_search: null, p_limit: 20, p_offset: 40, p_from: null, p_to: null, p_source: null }])
    await readAtRisk({ risks: ["high"], from: "2026-11-01T00:00:00Z", to: "2026-11-08T00:00:00Z", source: "direct", page: 0, pageSize: 20 })
    expect(h.rpcCalls[1]![1]).toMatchObject({ p_from: "2026-11-01T00:00:00Z", p_to: "2026-11-08T00:00:00Z", p_source: "direct" })
    expect(page).toMatchObject({ total: 41, asOf: null, rows: [{ userId: ID, email: "a@b.c", tier: "basic", score: 30 }] })
    h.tables.analytics_results = { as_of: "2026-11-28", computed_at: "", data: {} }
    expect((await readAtRisk({ risks: ["high"], page: 0, pageSize: 20 })).asOf).toBe("2026-11-28")
  })

  it("where provider details are hidden, is a page of those who paid most first, so neither order nor page tells what anyone is worth", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    try {
      await readAtRisk({ risks: ["high"], page: 2, pageSize: 20 })
      expect(h.rpcCalls[0]).toEqual(["analytics_at_risk", { p_risks: ["high"], p_search: null, p_limit: 20, p_offset: 40, p_from: null, p_to: null, p_source: null, p_order: "net" }])
    } finally {
      vi.unstubAllEnvs()
    }
    // Unset, the call is the one the function took before it had an order.
    await readAtRisk({ risks: ["high"], page: 2, pageSize: 20 })
    expect(h.rpcCalls[1]![1]).not.toHaveProperty("p_order")
  })
})

describe("the company's numbers", () => {
  it("are empty before the first run", async () => {
    expect(await readNumbers()).toMatchObject({ asOf: null, overview: null, revenue: null })
  })

  it("are the newest night's, by name", async () => {
    h.tables.analytics_results = [{ as_of: "2026-11-28", name: "overview", data: { customers: 3 }, computed_at: "2026-11-28T02:31:00Z" }]
    expect(await readNumbers()).toMatchObject({ asOf: "2026-11-28", computedAt: "2026-11-28T02:31:00Z", overview: { customers: 3 }, aha: null })
  })

  it("come with how the checks went, as numbers", async () => {
    h.tables.analytics_checks = [{ name: "revenue", period: "2026-11", ok: true, ours: "9.41", theirs: "9.41", detail: {}, checked_at: "2026-11-28T02:32:00Z" }]
    expect(await readChecks()).toEqual([{ name: "revenue", period: "2026-11", ok: true, ours: 9.41, theirs: 9.41, detail: {}, checkedAt: "2026-11-28T02:32:00Z" }])
  })
})

describe("an organization", () => {
  const answer = {
    organization: { id: ID, name: "Studio", slug: "studio", kind: "team", status: "active", created_at: "2026-09-01T00:00:00Z", owner: { user_id: "o1", email: "o@x.y", full_name: null } },
    credits: { left: 1100, unallocated: 500, purchased: 2000, allocated: 1500 },
    invited: 2,
    spent: { last_30: 900, before_30: 300 },
    members: [
      { user_id: "o1", role: "owner", status: "active", joined_at: "2026-09-01T00:00:00Z", email: "o@x.y", full_name: null, last_active_on: "2026-11-27", runs_30: 10, visits_30: 4, credits_30: 900, score: 80, risk: "low", stage: "active" },
      { user_id: "m1", role: "member", status: "active", joined_at: "2026-09-02T00:00:00Z", email: "m@x.y", full_name: "M", last_active_on: "2026-10-20", runs_30: 0, visits_30: 0, credits_30: 0, score: 10, risk: "high", stage: "active" },
      { user_id: "m2", role: "member", status: "suspended", joined_at: "2026-09-02T00:00:00Z", email: null, full_name: null, last_active_on: "2026-11-27", runs_30: 1, visits_30: 0, credits_30: 0, score: null, risk: null, stage: null },
    ],
    workspaces: [{ id: "w1", name: "Ads", archived_at: null, members: 2, allocated_credits: 1500, reserved_credits: 0, spent_credits: 900, credits_30: 900 }],
  }

  it("says who is active, how many seats are in use, what it spent and how it is doing", async () => {
    h.rpc.analytics_organization = answer
    const view = (await readOrganization(ID, "2026-11-28"))!
    expect(view).toMatchObject({ name: "Studio", owner: { email: "o@x.y" }, invited: 2, spend: { last30: 900, before30: 300 }, credits: { left: 1100, unallocated: 500 }, health: { seats: 2, seatsInUse: 1, seatsKnown: false, membersAtRisk: 1 } })
    // What its workspaces were given and did not spend is there to spend: at this pace it lasts over a month.
    expect(view.health.reasons.map((r) => r.rule)).not.toContain("credits")
    expect(view.members.map((m) => m.seatInUse)).toEqual([true, false, false])
    expect(h.rpcCalls[0]).toEqual(["analytics_organization", { p_org: ID, p_today: "2026-11-28" }])
  })

  it("is nothing when there is none by that id, and is listed in one line", async () => {
    expect(await readOrganization(ID, "2026-11-28")).toBeNull()
    h.rpc.analytics_organizations = [{ id: ID, name: "Studio", kind: "team", status: "active", created_at: "2026-09-01T00:00:00Z", members: 2, in_use: 1, spent_30: 900, credits_left: null }]
    const line = { id: ID, name: "Studio", kind: "team", status: "active", createdAt: "2026-09-01T00:00:00Z", seats: 2, seatsInUse: 1, seatsKnown: false, spent30: 900, creditsLeft: null }
    expect(await readOrganizations("2026-11-28")).toEqual([line])
    // Once visits were kept on all of the thirty days, who was not here is known too.
    h.tables.analytics_results = { as_of: "2026-11-28", computed_at: "", data: { visitsSince: "2026-10-01" } }
    expect((await readOrganizations("2026-11-28"))[0]!.seatsKnown).toBe(true)
  })
})

describe("how an account is doing right now", () => {
  const profile = { id: ID, created_at: "2026-08-01T00:00:00Z", tier: "basic", subscription_tier: null, role: "user", email: "a@b.c", total_credits: 40, subscription_credits: 0 }
  const day = (on: string, over: Record<string, unknown> = {}) => ({ user_id: ID, day: on, asked: over.runs ?? 1, runs: 1, succeeded: 1, ...over })

  it("counts its days again, uses the same rules, and keeps the score in place of last night's", async () => {
    h.tables.profiles = profile
    h.tables.analytics_results = { as_of: "2026-11-28", computed_at: "", data: { moment: null, candidate: "second-day" } }
    h.tables.customer_health_days = { score: 64 }
    h.pages = {
      customer_days: [day("2026-11-20"), day("2026-11-27")],
      stripe_customers: [{ stripe_customer_id: "cus_1", user_id: ID }],
      stripe_subscription_states: [{ id: "s", customer_id: "cus_1", status: "active", price_id: "p", monthly_minor: 1200, currency: "usd", interval: "month", current_period_start: "2026-11-15T00:00:00Z", current_period_end: "2026-12-15T00:00:00Z", cancel_at_period_end: true, cancel_at: null, ended_at: null, cancel_reason: null }],
    }
    const live = (await liveHealth(ID, NOW))!
    // First the steps of another run's inside, then the days.
    expect(h.rpcCalls.slice(0, 2).map(([name]) => name)).toEqual(["analytics_place_steps", "analytics_refresh_customer_days"])
    for (const [, args] of h.rpcCalls.slice(0, 2)) expect(args).toMatchObject({ p_user: ID, p_from: "2026-11-01", p_to: "2026-11-29" })
    expect(live).toMatchObject({ weekAgo: 64, reachedAha: true, aha: "second-day", health: { risk: "high", lastActiveOn: "2026-11-27", nextAction: { kind: "save-cancel" } } })
    expect(h.updates).toEqual([["customer_health", expect.objectContaining({ as_of: "2026-11-28", score: live.health.score, next_action: "save-cancel" })]])
  })

  it("has the plan as the payments were read, as the night does: nights without them take nothing back", async () => {
    h.tables.profiles = profile
    h.pages = {
      customer_days: [day("2026-11-27")],
      stripe_customers: [{ stripe_customer_id: "cus_1", user_id: ID }],
      stripe_subscription_states: [{ id: "s", customer_id: "cus_1", status: "active", price_id: "p", monthly_minor: 1200, currency: "usd", interval: "month", current_period_start: "2026-10-15T00:00:00Z", current_period_end: "2026-11-15T00:00:00Z", cancel_at_period_end: false, cancel_at: null, ended_at: null, cancel_reason: null }],
      // A renewal that failed 39 days ago, and 21 days before the payments were read last.
      stripe_invoices: [{ id: "in_1", customer_id: "cus_1", subscription_id: "s", status: "open", billing_reason: "subscription_cycle", attempted: true, amount_remaining_minor: 1200, created_at: "2026-10-20T00:00:00Z" }],
    }
    const failed = async () => (await liveHealth(ID, NOW))!.health.reasons.some((r) => r.rule === "payment")
    expect(await failed()).toBe(false)
    h.moneyAt = Date.parse("2026-11-10T02:30:00Z")
    expect(await failed()).toBe(true)
  })

  it("counts and keeps nothing where the numbers are not made", async () => {
    h.here = false
    h.tables.profiles = profile
    h.pages = { customer_days: [day("2026-11-27")] }
    expect((await liveHealth(ID, NOW))!.health.lastActiveOn).toBe("2026-11-27")
    expect(h.rpcCalls.map(([name]) => name)).not.toContain("analytics_refresh_customer_days")
    expect(h.updates).toEqual([])
  })

  it("says nothing of a week ago when no score was kept then: today's plan is not last week's", async () => {
    h.tables.profiles = profile
    h.pages = { customer_days: [day("2026-11-20")] }
    expect((await liveHealth(ID, NOW))!.weekAgo).toBeNull()
  })

  it("counts visits only from when they were kept, as the night does", async () => {
    h.tables.profiles = profile
    const visited = Array.from({ length: 10 }, (_, i) => day(`2026-11-${String(17 + i)}`, { runs: 0, succeeded: 0, visits: 1 }))
    h.pages = { customer_days: [day("2026-11-04"), day("2026-11-06"), ...visited] }
    const trend = async (visitsSince: string | null) => {
      h.tables.analytics_results = { as_of: "2026-11-28", computed_at: "", data: { moment: null, candidate: null, visitsSince } }
      return (await liveHealth(ID, NOW))!.health.reasons.find((r) => r.rule === "trend")?.points
    }
    expect(await trend("2026-11-17")).toBe(-15)
    expect(await trend("2026-09-01")).toBe(5)
  })

  it("is shown on the dashboard in its own shape, with the step that goes with staying and the experiments", async () => {
    h.tables.profiles = profile
    h.tables.analytics_results = { as_of: "2026-11-28", computed_at: "", data: { moment: null, candidate: "second-day" } }
    h.tables.experiment_members = [{ experiment: "next-action-1", arm: "control", entered_on: "2026-11-01", action: "win-back" }]
    h.tables.analytics_settings = { value: { key: "next-action-1", controlShare: 0.5, startedOn: "2026-11-01", endedOn: null } }
    h.tables.customer_health_days = [{ day: "2026-11-20", score: 64, risk: "low", stage: "active" }]
    h.rpc.analytics_failed_runs = { total: 1, runs: [{ id: "j1", user_id: ID, at: "2026-11-27T10:00:00Z", kind: "generate-video", model: "model-a", error: "the provider timed out on a private prompt" }] }
    h.pages = { customer_days: [day("2026-11-27", { runs: 5, succeeded: 0, failed: 5, failed_in_a_row: 5 })] }
    const overview = (await readCustomerOverview(ID, NOW))!
    expect(overview.health.reasons[0]).toEqual({ rule: expect.any(String), points: expect.any(Number), text: expect.any(String), textHe: expect.stringMatching(/[\u0590-\u05FF]/) })
    expect(overview.health.nextAction).toMatchObject({ kind: expect.any(String), label: expect.any(String), labelHe: expect.any(String) })
    expect(overview.aha).toEqual({ step: "second-day", words: { en: "Ran something on a second day", he: expect.any(String) }, reached: false, proven: false })
    expect(overview.experiments).toEqual([{ experiment: "next-action-1", arm: "control", enteredOn: "2026-11-01", action: "win-back", running: true }])
    // Stopped, it is still running for who entered less than fourteen days ago, and over for the rest.
    const runningOf = async (enteredOn: string) => {
      h.tables.analytics_settings = { value: { key: "next-action-1", controlShare: 0.5, startedOn: "2026-11-01", endedOn: "2026-11-25" } }
      h.tables.experiment_members = [{ experiment: "next-action-1", arm: "control", entered_on: enteredOn, action: "win-back" }]
      return (await readCustomerOverview(ID, NOW))!.experiments[0]!.running
    }
    expect([await runningOf("2026-11-24"), await runningOf("2026-11-01")]).toEqual([true, false])
    expect(overview.health.days).toEqual([{ day: "2026-11-20", score: 64 }])
    // A reason about failures says which runs failed, by their id; never the error's own words.
    expect(overview.health.failedRuns).toEqual([{ id: "j1", at: "2026-11-27T10:00:00Z", model: "model-a", kind: "Generate video", ran: { name: "generate-video", label: "Generate video" }, what: { en: "No result came in time", he: expect.any(String) } }])
    expect(JSON.stringify(overview)).not.toContain("private prompt")
  })

  it("asks for no failed runs when nothing is said of failures", async () => {
    h.tables.profiles = profile
    h.pages = { customer_days: [day("2026-11-27", { succeeded: 3, runs: 3 })] }
    expect((await readCustomerOverview(ID, NOW))!.health.failedRuns).toEqual([])
    expect(h.rpcCalls.map(([name]) => name)).not.toContain("analytics_failed_runs")
  })

  it("names no score of a week ago for an account that did not exist then", () => {
    const health = { score: 40, stage: "new" as const, risk: "medium" as const, reasons: [], nextAction: { kind: "none" as const, label: { en: "", he: "" } }, lastActiveOn: null, leftNow: false }
    const live = { health, weekAgo: null, reachedAha: null, aha: null }
    expect(customerOverview({ live, proven: false, experiments: [], days: [], failedRuns: [] }).health).toMatchObject({ weekAgo: null, change: null })
  })

  it("keeps no score of one of the company's own accounts, and is nothing for an account that is not there", async () => {
    h.tables.profiles = { ...profile, role: "admin" }
    expect(await liveHealth(ID, NOW)).not.toBeNull()
    expect(h.updates).toEqual([])
    h.tables.profiles = null
    expect(await liveHealth(ID, NOW)).toBeNull()
  })
})
