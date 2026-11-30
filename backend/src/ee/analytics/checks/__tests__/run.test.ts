import { describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ kinds: [] as string[][] }))
vi.mock("../../../../lib/supabase.js", () => ({ supabase: {} }))
vi.mock("../../sync-state.js", () => ({
  kindReadAt: async (...kinds: string[]) => {
    h.kinds.push(kinds)
    return Date.parse("2026-11-28T02:30:00Z")
  },
}))

const { runChecks } = await import("../run.js")
type ChecksDeps = import("../run.js").ChecksDeps
type ReadRequest = import("../../paged-read.js").ReadRequest
type SourceRow = import("../../paged-read.js").SourceRow

const NOW = Date.parse("2026-11-28T02:30:00Z")

const tables: Record<string, SourceRow[]> = {
  stripe_balance_entries: [{ id: "t1", reporting_category: "charge", amount_minor: 1_000, fee_minor: 59, net_minor: 941, currency: "usd", source_id: "ch_1", created_at: "2026-11-10T00:00:00Z" }],
  stripe_charges: [
    { id: "ch_1", payment_intent_id: "pi_1", amount_minor: 1_000, refunded_minor: 0, paid: true, status: "succeeded", created_at: "2026-11-10T00:00:00Z" },
    // A second plan bought by mistake, which the app cancels and gives back at once.
    { id: "ch_twice", payment_intent_id: "pi_twice", amount_minor: 1_200, refunded_minor: 1_200, paid: true, status: "succeeded", created_at: "2026-11-10T00:00:00Z" },
    { id: "ch_2", payment_intent_id: "pi_2", amount_minor: 500, paid: false, status: "failed", created_at: "2026-11-10T00:00:00Z" },
    { id: "ch_old", payment_intent_id: "pi_old", amount_minor: 500, paid: true, status: "succeeded", created_at: "2026-02-10T00:00:00Z" },
  ],
  transactions: [{ id: "x", stripe_transaction_id: "pi_1" }],
  model_days: [
    { day: "2026-11-03", lane: "kie", account: "customer", cost_usd: "10" },
    { day: "2026-11-03", lane: "kie", account: "none", cost_usd: "0.5" },
    { day: "2026-11-04", lane: "kie", account: "internal", cost_usd: "0.5" },
    { day: "2026-09-04", lane: "kie", account: "customer", cost_usd: "3" },
    { day: "2026-11-28", lane: "kie", account: "customer", cost_usd: "0" },
  ],
  provider_invoices: [{ month: "2026-11-01", lane: "kie", usd: "11.10" }],
  // One more run of today ended between the two counts.
  customer_days: [{ user_id: "u1", day: "2026-11-03", cost_usd: "10" }, { user_id: "staff", day: "2026-11-04", cost_usd: "0.5" }, { user_id: "u1", day: "2026-11-28", cost_usd: "0.5" }],
}

const risk = { holds: null, bands: [], moments: [], byScore: [], highAgainstRest: { a: { count: 0, of: 0, share: null, sure: null }, b: { count: 0, of: 0, share: null, sure: null }, difference: null, sure: null, p: null } }

const deps = (over: Partial<ChecksDeps> = {}): ChecksDeps => ({
  now: NOW,
  results: { revenue: { currency: "usd", until: "2026-11-28T02:30:00Z", months: [], listMonthlyMinor: 0, liveMonthlyMinor: 0 }, risk } as ChecksDeps["results"],
  stripe: { client: {} as never, apiKey: "sk_live_x" },
  read: async (request: ReadRequest) => (tables[request.source] ?? []).filter((r) => {
    const first = String(r[request.order[0] ?? ""] ?? "")
    return (request.since == null || first >= request.since) && (request.until == null || first < request.until)
  }),
  creditSums: async () => ({ changed_at: "2026-07-30T00:00:00Z", ledger_used: 100, held: 1_000 }),
  totals: async (from) => (from === Date.UTC(2026, 10, 1) / 1000 ? [{ category: "charge", currency: "usd", count: 1, grossMinor: 1_000, feeMinor: 59, netMinor: 941 }] : []),
  dataEnd: async () => Date.parse("2026-11-27T00:00:00Z") / 1000,
  balanceReadAt: async () => NOW,
  paymentsReadAt: async () => NOW,
  ...over,
})

describe("the night's checks", () => {
  it("hold last month's and this month's revenue to the payment provider's own totals", async () => {
    const { checks, problems } = await runChecks(deps())
    expect(problems).toEqual([])
    expect(checks.filter((c) => c.name === "revenue")).toEqual([
      { name: "revenue", period: "2026-10", ok: true, ours: 0, theirs: 0, detail: { until: "2026-11-01T00:00:00.000Z", differences: [] } },
      { name: "revenue", period: "2026-11", ok: true, ours: 9.41, theirs: 9.41, detail: { until: "2026-11-27T00:00:00.000Z", differences: [] } },
    ])
  })

  it("hold revenue no further than it was read: after nights that could not, the provider has more than was told", async () => {
    const asked: [number, number][] = []
    const until = async (readAt: string | null) => {
      asked.length = 0
      const { checks } = await runChecks(deps({
        balanceReadAt: async () => (readAt === null ? null : Date.parse(readAt)),
        totals: async (from, to) => { asked.push([from, to]); return [] },
      }))
      return checks.filter((c) => c.name === "revenue").map((c) => [c.period, (c.detail as { until: string }).until])
    }
    expect(await until("2026-11-20T02:30:00Z")).toEqual([["2026-10", "2026-11-01T00:00:00.000Z"], ["2026-11", "2026-11-20T02:30:00.000Z"]])
    expect(asked[1]).toEqual([Date.UTC(2026, 10, 1) / 1000, Date.parse("2026-11-20T02:30:00Z") / 1000])
    // Not read since the month began: there is nothing of it to hold.
    expect(await until("2026-10-30T02:30:00Z")).toEqual([["2026-10", "2026-10-30T02:30:00.000Z"]])
    expect(await until(null)).toEqual([])
  })

  it("look for every payment that went through, not for failed or very old ones, nor for one given back whole", async () => {
    const { checks } = await runChecks(deps())
    expect(checks.find((c) => c.name === "payments")).toMatchObject({ ok: true, ours: 1, theirs: 1 })
  })

  it("look for a payment only once what was paid, and what it was paid for, were read since, and the app had time to write it", async () => {
    const read = deps().read!
    const charge = (id: string, at: string) => ({ id, payment_intent_id: `pi_${id}`, amount_minor: 2_900, refunded_minor: 0, paid: true, status: "succeeded", created_at: at })
    const looked = async (readAt: number | null, at: string) => {
      const { checks } = await runChecks(deps({ paymentsReadAt: async () => readAt, read: async (request) => (request.source === "stripe_charges" ? [charge("ch_new", at)] : read(request)) }))
      const check = checks.find((c) => c.name === "payments")
      return check && [check.ok, check.theirs]
    }
    expect(await looked(NOW, "2026-11-27T10:00:00Z")).toEqual([false, 1])
    // The invoices were read last the night before it: which of the app's rows is its cannot be known.
    expect(await looked(Date.parse("2026-11-27T02:30:00Z"), "2026-11-27T10:00:00Z")).toEqual([null, 0])
    // A moment ago: the app may be writing it.
    expect(await looked(NOW, "2026-11-28T02:00:00Z")).toEqual([null, 0])
    expect(await looked(null, "2026-11-27T10:00:00Z")).toBeUndefined()
    // Read so long ago that none of those days is looked for.
    expect(await looked(NOW - 120 * 86_400_000 + 3_600_000, "2026-07-31T00:00:00Z")).toBeUndefined()
    expect(await looked(NOW - 120 * 86_400_000 + 3_600_001, "2026-07-31T02:30:00Z")).toEqual([false, 1])
  })

  it("ask until when each was read of the kinds they are held to", async () => {
    h.kinds = []
    const { balanceReadAt: _balance, paymentsReadAt: _payments, ...bare } = deps()
    await runChecks(bare)
    expect(h.kinds).toEqual(expect.arrayContaining([["balance"], ["charges", "invoices"]]))
  })

  it("hold each month's model cost to what was invoiced", async () => {
    const { checks } = await runChecks(deps())
    const cost = checks.filter((c) => c.name === "model-cost")
    expect(cost.map((c) => [c.period, c.ok])).toEqual([["2026-09", null], ["2026-10", null], ["2026-11", true]])
    expect(cost[2]).toMatchObject({ ours: 11, theirs: 11.1 })
  })

  it("hold an older month to its invoices again once they were entered, changed or taken away since, and to nothing else", async () => {
    const at = (month: string) => `${month}-01`
    const stored = (period: string, ok: boolean | null, theirs: number | null, checked_at = "2026-11-01T02:30:00Z") => ({ name: "model-cost", period, ok, theirs, checked_at })
    const invoice = (month: string, usd: string, updated_at = "2026-10-20T00:00:00Z") => ({ month: at(month), lane: "kie", usd, updated_at })
    const read = deps().read!
    const asked: string[] = []
    const rows: Record<string, SourceRow[]> = {
      ...tables,
      analytics_checks: [
        stored("2026-03", true, 5), stored("2026-04", true, 5), stored("2026-05", true, 5), stored("2026-06", null, null), stored("2026-07", null, null), stored("2026-08", true, 5),
        { name: "risk", period: "now", ok: null, theirs: null, checked_at: "2026-11-01T02:30:00Z" },
      ],
      provider_invoices: [
        // Never compared; the same as it was compared; changed since to another sum; to another provider's of the same sum.
        invoice("2026-02", "4"), invoice("2026-03", "5"), invoice("2026-04", "6"), invoice("2026-05", "5", "2026-11-20T00:00:00Z"),
        // Entered since it was looked for; none of July's; August's was taken away.
        invoice("2026-06", "3"),
        ...tables.provider_invoices!,
      ],
      model_days: [{ day: "2026-06-30", lane: "kie", account: "customer", cost_usd: "3" }, ...tables.model_days!],
    }
    const { checks, problems } = await runChecks(deps({
      read: async (request) => {
        if (request.source === "model_days") asked.push(`${request.since} ${request.until}`)
        const of = rows[request.source]
        return of === undefined ? read(request) : of.filter((r) => {
          const first = String(r[request.order[0] ?? ""] ?? "")
          return (request.since == null || first >= request.since) && (request.until == null || first < request.until)
        })
      },
    }))
    expect(problems).toEqual([])
    expect(checks.filter((c) => c.name === "model-cost").map((c) => [c.period, c.ok])).toEqual([
      ["2026-02", false], ["2026-04", false], ["2026-05", false], ["2026-06", true], ["2026-08", null], ["2026-09", null], ["2026-10", null], ["2026-11", true],
    ])
    expect(asked).toContain("2026-06-01 2026-07-01")
    expect(asked).not.toContain("2026-03-01 2026-04-01")
  })

  it("count the same cost two ways, of whole days and accounts that are there, and the old credits in the new unit", async () => {
    const { checks } = await runChecks(deps())
    expect(checks.find((c) => c.name === "cost-agrees")).toMatchObject({ ok: true, ours: 10.5, theirs: 10.5, detail: { withoutAccountUsd: 0.5 } })
    expect(checks.find((c) => c.name === "old-credits")).toMatchObject({ ok: true, ours: 1_000, theirs: 1_000 })
  })

  it("ask nothing of the payment provider where there is no live account, and still make the rest", async () => {
    const { checks } = await runChecks(deps({ stripe: null }))
    const names = checks.map((c) => c.name)
    expect(names).not.toContain("revenue")
    expect(names).not.toContain("payments")
    expect(names).toContain("risk")
  })

  it("go on when one cannot be made, and say which", async () => {
    const { checks, problems } = await runChecks(deps({ totals: async () => { throw new Error("no answer") } }))
    expect(problems).toEqual(["revenue: no answer"])
    expect(checks.map((c) => c.name)).toContain("payments")
  })

  it("skip a month the payment provider's report has nothing of yet", async () => {
    const { checks } = await runChecks(deps({ now: Date.parse("2026-12-01T02:30:00Z"), dataEnd: async () => Date.parse("2026-11-30T00:00:00Z") / 1000 }))
    expect(checks.filter((c) => c.name === "revenue").map((c) => c.period)).toEqual(["2026-11"])
  })
})
