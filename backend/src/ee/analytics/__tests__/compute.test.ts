import { describe, expect, it } from "vitest"
import { compute, type ComputeInput } from "../compute.js"
import type { Facts } from "../facts/load.js"
import type { Customer, CustomerDay } from "../facts/types.js"
import { FIRST_EXPERIMENT } from "../models/experiment.js"
import { before, day, good } from "../models/__tests__/fixtures.js"

const TODAY = "2026-11-28"
const NOW = Date.parse(`${TODAY}T02:30:00Z`)

const customer = (id: string, over: Partial<Customer> = {}): Customer => ({
  id, createdAt: "2026-08-01T00:00:00Z", tier: "free", creditsLeft: 100, source: "google", subscriptionEndedAt: null, ...over,
})

const facts = (over: Partial<Facts> = {}): Facts => ({
  now: NOW, today: TODAY, moneyAt: NOW, plansAt: NOW, invoicesAt: NOW, customers: [], days: new Map<string, CustomerDay[]>(), oldDays: new Map(), visitsSince: null, money: [], lines: [], ends: [], changes: [], states: [],
  paidUntil: new Map(), costs: [], plans: new Map(), spend: [], consented: new Set(), ...over,
})

const run = (f: Facts, experiment: ComputeInput["experiment"] = { settings: FIRST_EXPERIMENT, members: [] }) => compute({ facts: f, experiment })

const people = facts({
  customers: [customer("active"), customer("gone", { source: "youtube" }), customer("fresh", { createdAt: `${before(TODAY, 2)}T10:00:00Z` })],
  days: new Map([
    ["active", [12, 9, 6, 3, 1].map((d) => ({ ...good(TODAY, d, 2), userId: "active", costUsd: 0.5 }))],
    ["gone", [{ ...good(TODAY, 80), userId: "gone", costUsd: 0.1 }]],
  ]),
  money: [{ customerId: "active", at: "2026-10-01T00:00:00Z", kind: "payment", currency: "usd", grossMinor: 1_000, feeMinor: 59, netMinor: 941 }],
  plans: new Map([["active", { paid: true, renewsOn: "2026-12-01", creditsRenewOn: "2026-12-01", endsOn: null, paymentFailed: false, usedShare: 0.4 }]]),
  lines: [{
    customer: "cus_a", subscription: "sub_a", price: "price_1", currency: "usd", amountMinor: 1_000, discountMinor: 200, proration: false,
    from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", invoicedAt: "2026-11-01T00:00:00Z",
  }],
  states: [{
    id: "sub_a", customer_id: "cus_a", status: "active", price_id: "price_1", monthly_minor: 1_200, currency: "usd", interval: "month",
    current_period_start: "2026-11-01T00:00:00Z", current_period_end: "2026-12-01T00:00:00Z", cancel_at_period_end: false, cancel_at: null, ended_at: null, cancel_reason: null, collection_paused: false,
  }],
  costs: [{ month: "2026-10", usd: 12.5 }],
  consented: new Set(["fresh"]),
})

describe("the night's numbers", () => {
  it("say how every customer is doing, and what each is worth", () => {
    const { health } = run(people)
    expect(health.map((h) => [h.userId, h.health.stage, h.health.risk])).toEqual([["active", "active", "low"], ["gone", "left", null], ["fresh", "new", "high"]])
    expect(health[0]!.valueUsd).toBe(6.91)
    expect(health[1]!.valueUsd).toBe(-0.1)
  })

  it("say how many there are of each", () => {
    expect(run(people).results.overview).toEqual({
      customers: 3, newIn30Days: 1, activeIn30Days: 1, neverRan: 1, everPaid: 1, payingNow: 1, visitsSince: null,
      stages: { new: 1, active: 1, left: 1 }, risks: { high: 1, medium: 0, low: 1 },
    })
  })

  it("say what the runs of each month cost, also of accounts that are gone since", () => {
    expect(run(people).results.costs).toEqual([{ month: "2026-10", usd: 12.5 }])
  })

  it("say what the paid plans bring after a code, and by the price list to check it", () => {
    const { revenue, overview } = run(people).results
    expect(revenue.months.at(-1)).toMatchObject({ endMinor: 1_000, payersEnd: 1 })
    expect(revenue).toMatchObject({ listMonthlyMinor: 1_200, liveMonthlyMinor: 1_200 })
    expect(overview.payingNow).toBe(1)
  })

  it("hold the plans to the price list at the moment they were read, or their invoices some minutes after them", () => {
    const plans = Date.parse("2026-11-28T02:33:00Z")
    const invoices = Date.parse("2026-11-28T02:36:00Z")
    const at = (over: Partial<Facts>) => run({ ...people, moneyAt: plans, plansAt: plans, invoicesAt: invoices, ...over }).results.revenue
    // Bought after the plans were read: its invoice is there, and it is in the list at the second moment alone.
    const bought = { ...people.lines[0]!, customer: "cus_b", subscription: "sub_b", from: "2026-11-28T02:34:00Z", to: "2026-12-28T02:34:00Z", invoicedAt: "2026-11-28T02:34:00Z" }
    expect(at({ lines: [...people.lines, bought] })).toMatchObject({ listMonthlyMinor: 1_200, liveMonthlyMinor: 1_200 })
    // Bought while they were read: in the plans, and in the list at the second moment alone.
    expect(at({ lines: [...people.lines, bought], states: [...people.states, { ...people.states[0]!, id: "sub_b", customer_id: "cus_b" }] })).toMatchObject({ listMonthlyMinor: 2_400, liveMonthlyMinor: 2_400 })
    // A cent of rounding is no other moment.
    expect(at({ lines: [...people.lines, bought], states: [...people.states, { ...people.states[0]!, id: "sub_b", customer_id: "cus_b", monthly_minor: 1_199 }] })).toMatchObject({ listMonthlyMinor: 2_400, liveMonthlyMinor: 2_399 })
    // Nor is it where one was bought after the plans were read.
    expect(at({ lines: [...people.lines, bought], states: [{ ...people.states[0]!, monthly_minor: 1_199 }] })).toMatchObject({ listMonthlyMinor: 1_200, liveMonthlyMinor: 1_199 })
    // Ended while they were read: in neither at the second.
    const ends = [{ subscription: "sub_a", endedAt: "2026-11-28T02:33:30Z", paymentFailed: false, active: false, paused: false, price: "price_1", monthlyMinor: 1_200 }]
    expect(at({ ends, states: [{ ...people.states[0]!, status: "canceled", ended_at: "2026-11-28T02:33:30Z" }] })).toMatchObject({ listMonthlyMinor: 0, liveMonthlyMinor: 0 })
    // What agrees at neither does not agree.
    expect(at({ states: [{ ...people.states[0]!, monthly_minor: 5_900 }] })).toMatchObject({ listMonthlyMinor: 1_200, liveMonthlyMinor: 5_900 })
    // Invoices read before the plans were say nothing of them.
    expect(at({ invoicesAt: plans - 86_400_000, states: [...people.states, { ...people.states[0]!, id: "sub_b", customer_id: "cus_b" }] })).toMatchObject({ listMonthlyMinor: null, liveMonthlyMinor: 2_400 })
  })

  it("say of the payments only until when they were read: a renewal nobody read is nobody's leaving", () => {
    // Three weeks of nights that could not read them; the plan was paid until 1 December.
    const later = Date.parse("2026-12-20T02:30:00Z")
    const read = Date.parse("2026-11-28T02:30:00Z")
    const { revenue, overview, sources } = run({ ...people, now: later, today: "2026-12-20", moneyAt: read, plansAt: read, invoicesAt: read }).results
    expect(revenue.until).toBe("2026-11-28T02:30:00.000Z")
    expect(revenue.months.map((m) => m.month)).toEqual(["2026-11"])
    expect(revenue.months.at(-1)).toMatchObject({ endMinor: 1_000, payersEnd: 1, payersLeft: 0 })
    expect(revenue).toMatchObject({ listMonthlyMinor: 1_200, liveMonthlyMinor: 1_200 })
    expect(overview.payingNow).toBe(1)
    // Nor is a source told to never pay back, since nobody of it pays now: until then they did.
    const spent = { ...people, spend: [{ source: "google", month: "2026-08", usd: 500 }], paidUntil: new Map([["active", "2026-12-01"]]) }
    const google = (f: Facts) => run(f).results.sources.sources.find((s) => s.source === "google")!
    expect(google({ ...spent, now: later, today: "2026-12-20", moneyAt: read })).toMatchObject({ neverPaysBack: false, paybackMonths: expect.any(Number) })
    // Where they were read that day, and nobody paid since, it is so.
    expect(google({ ...spent, now: later, today: "2026-12-20", moneyAt: later })).toMatchObject({ neverPaysBack: true, paybackMonths: null })
    expect(sources.totals.payers).toBe(1)
  })

  it("count an account's days that are no longer kept: what it cost, and that it ran", () => {
    const old = { runs: 900, succeeded: 700, costUsd: 40 }
    const { health, results } = run({ ...people, oldDays: new Map([["active", old], ["fresh", old]]) })
    expect(health.find((h) => h.userId === "active")!.valueUsd).toBe(-33.09)
    expect(results.sources.totals.cost).toBeCloseTo(run(people).results.sources.totals.cost + 80, 2)
    expect(run(people).results.overview.neverRan).toBe(1)
    expect(results.overview.neverRan).toBe(0)
  })

  it("ask of nobody's first days that are no longer kept", () => {
    // Two and a half years on: whoever signed up before the kept days is in no cohort, and not told to have missed the step that goes with staying.
    const today = "2028-06-15"
    const now = Date.parse(`${today}T02:30:00Z`)
    const old = customer("old", { createdAt: "2026-01-10T00:00:00Z" })
    const kept = Array.from({ length: 60 }, (_, i) => customer(`c${i}`, { createdAt: "2027-08-03T00:00:00Z" }))
    const days = new Map([
      ["old", [{ ...good(today, 3), userId: "old" }]],
      // Half of them came on a second day, stayed and paid.
      ...kept.map((c, i) => [c.id, i < 30 ? [10, 20].map((n) => ({ ...day(`2027-08-${n === 10 ? "03" : "05"}`, { runs: 1, succeeded: 1 }), userId: c.id })) : [{ ...day("2027-08-03", { runs: 1, succeeded: 1 }), userId: c.id }]] as const),
    ])
    const money = kept.slice(0, 30).map((c) => ({ customerId: c.id, at: "2027-09-01T00:00:00Z", kind: "payment" as const, currency: "usd", grossMinor: 1_000, feeMinor: 0, netMinor: 1_000 }))
    const { health, results } = run(facts({ now, today, moneyAt: now, customers: [old, ...kept], days, money }))
    expect(results.aha.people).toBe(60)
    expect(results.aha.moment).toBe("second-day")
    expect(results.retention.byMonth.map((r) => r.key)).toEqual(["2027-08"])
    expect(results.retention.all.people).toBe(60)
    expect(health.find((h) => h.userId === "old")!.reachedAha).toBeNull()
    expect(health.find((h) => h.userId === "c59")!.reachedAha).toBe(false)
  })

  it("add up the same by source as customer by customer", () => {
    const { health, results } = run(people)
    expect(results.sources.totals.value).toBeCloseTo(health.reduce((sum, h) => sum + h.valueUsd, 0), 2)
    expect(results.sources.sources.map((s) => s.source)).toEqual(["google", "youtube"])
  })

  it("enter nobody in an experiment that has not started, and the right people in one that has", () => {
    expect(run(people).entering).toEqual([])
    const started = { settings: { ...FIRST_EXPERIMENT, startedOn: TODAY }, members: [] }
    const { entering, results } = run(people, started)
    expect(entering.map((m) => [m.userId, m.action, m.reachable])).toEqual([["fresh", "help-first-result", true]])
    // Who already ran something today enters another day.
    const ran = { ...people, days: new Map([...people.days, ["fresh", [{ ...day(TODAY, { runs: 1, failed: 1, failedInARow: 1 }), userId: "fresh" }]]]) }
    expect(run(ran, started).entering).toEqual([])
    expect(results.experiment).toMatchObject({ members: 1, counted: 0, verdict: "running" })
  })

  it("are there for nobody at all", () => {
    const { health, results } = run(facts())
    expect(health).toEqual([])
    expect(results).toMatchObject({ overview: { customers: 0 }, retention: { byMonth: [] }, money: [], risk: { moments: [], holds: null }, revenue: { months: [], listMonthlyMinor: 0, liveMonthlyMinor: 0 } })
  })

  it("hold no person: only counts and sums are kept of a night", () => {
    const named = facts({ customers: [customer("person-1"), customer("person-2")], days: new Map([["person-1", [{ ...good(TODAY, 1), userId: "person-1" }]]]) })
    const started = { settings: { ...FIRST_EXPERIMENT, startedOn: TODAY }, members: [] }
    expect(JSON.stringify(run(named, started).results)).not.toContain("person-")
  })

  it("count a visit as being here", () => {
    const visitor = facts({ customers: [customer("v")], days: new Map([["v", [day(before(TODAY, 2), { userId: "v", visits: 1 })]]]) })
    expect(run(visitor).results.overview).toMatchObject({ activeIn30Days: 1, neverRan: 1 })
  })
})
