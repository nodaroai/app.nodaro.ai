import { describe, expect, it } from "vitest"
import type { Customer } from "../../facts/types.js"
import { customerValues as valuesOf, sourceValues, valueTotals, type MoneyEntry, type ValueInput } from "../value.js"

const TODAY = "2026-11-28"

const customerValues = (input: Omit<ValueInput, "paidUntil"> & Partial<ValueInput>) => valuesOf({ paidUntil: new Map(), ...input })

const customer = (id: string, source = "google", over: Partial<Customer> = {}): Customer => ({
  id, createdAt: "2026-08-01T00:00:00Z", tier: "free", creditsLeft: 0, source, subscriptionEndedAt: null, ...over,
})

const entry = (customerId: string | null, over: Partial<MoneyEntry> = {}): MoneyEntry => ({
  customerId, at: "2026-08-28T10:00:00Z", kind: "payment", currency: "usd", grossMinor: 1_200, feeMinor: 65, netMinor: 1_135, ...over,
})

describe("what a customer is worth", () => {
  it("is what stayed of what they paid, less what their runs cost", () => {
    const [v] = customerValues({
      customers: [customer("u1")],
      money: [entry("u1"), entry("u1", { at: "2026-09-28T10:00:00Z" }), entry("u1", { kind: "refund", grossMinor: -500, feeMinor: 0, netMinor: -500, at: "2026-10-01T00:00:00Z" })],
      costs: new Map([["u1", 4.321]]),
    })
    expect(v).toEqual({
      id: "u1", source: "google", signedUpOn: "2026-08-01", paid: 24, returned: 5, fees: 1.3, net: 17.7, cost: 4.32, value: 13.38, payments: 2,
      firstPaidOn: "2026-08-28", lastPaidOn: "2026-09-28", paidUntil: "2026-10-28",
    })
  })

  it("lasts until the plan ends, when that is later than a month after the payment", () => {
    const [v] = customerValues({ customers: [customer("u1")], money: [entry("u1")], costs: new Map(), paidUntil: new Map([["u1", "2027-08-28"]]) })
    expect(v!.paidUntil).toBe("2027-08-28")
    expect(customerValues({ customers: [customer("u1")], money: [], costs: new Map(), paidUntil: new Map([["u1", "2027-08-28"]]) })[0]!.paidUntil).toBeNull()
  })

  it("counts a lost dispute and its fee against them", () => {
    const [v] = customerValues({ customers: [customer("u1")], money: [entry("u1"), entry("u1", { kind: "dispute", grossMinor: -1_200, feeMinor: 1_500, netMinor: -2_700 })], costs: new Map() })
    expect(v).toMatchObject({ paid: 12, returned: 12, net: -15.65 })
  })

  it("is what they cost when they never paid", () => {
    const [v] = customerValues({ customers: [customer("u1")], money: [], costs: new Map([["u1", 2]]) })
    expect(v).toMatchObject({ net: 0, value: -2, payments: 0, firstPaidOn: null })
  })

  it("leaves out money in another currency rather than add it up wrong", () => {
    const [v] = customerValues({ customers: [customer("u1")], money: [entry("u1", { currency: "eur" })], costs: new Map() })
    expect(v).toMatchObject({ net: 0, payments: 0 })
  })

  it("gives nobody the money of an account that is gone", () => {
    const values = customerValues({ customers: [customer("u1")], money: [entry(null), entry("gone")], costs: new Map() })
    expect(values[0]!.net).toBe(0)
  })
})

describe("what a source is worth", () => {
  const values = customerValues({
    customers: [customer("a"), customer("b"), customer("c"), customer("d", "youtube")],
    money: [entry("a", { at: "2026-08-28T00:00:00Z" }), entry("a", { at: "2026-09-28T00:00:00Z" }), entry("a", { at: "2026-10-28T00:00:00Z" }), entry("b", { at: "2026-11-27T00:00:00Z" })],
    costs: new Map([["a", 3], ["b", 1], ["c", 2], ["d", 1]]),
  })

  it("adds up its customers, and what it cost to bring one who paid", () => {
    const google = sourceValues(values, [{ source: "google", month: "2026-08", usd: 10 }, { source: "google", month: "2026-09", usd: 6 }], TODAY).find((s) => s.source === "google")!
    expect(google).toMatchObject({ signedUp: 3, payers: 2, paid: 48, net: 45.4, cost: 6, value: 39.4, valuePerSignup: 13.13, valuePerPayer: 19.7, spend: 16, costPerPayer: 8 })
    // The payers' own runs apart from what the free accounts cost.
    expect(google).toMatchObject({ payersCost: 4, freeCost: 2, marginPerPayer: 20.7 })
  })

  it("says how many months until that comes back, from what the payers leave a month", () => {
    const google = sourceValues(values, [{ source: "google", month: "2026-08", usd: 16 }], TODAY).find((s) => s.source === "google")!
    // Payers a (three months) and b (counted as one) left 41.40 in about four payer months.
    expect(google.paybackMonths!).toBeGreaterThan(0.7)
    expect(google.paybackMonths!).toBeLessThan(0.9)
    expect(google.neverPaysBack).toBe(false)
  })

  it("divides what was spent by who signed up in the months it was spent in", () => {
    // Ten payers from before anything was spent, and two of November, when $600 was.
    const customers = [...Array.from({ length: 10 }, (_, i) => customer(`old${i}`)), ...[0, 1].map((i) => customer(`new${i}`, "google", { createdAt: "2026-11-05T00:00:00Z" }))]
    const money = customers.map((c) => entry(c.id, { at: c.id.startsWith("new") ? "2026-11-06T00:00:00Z" : "2026-08-28T00:00:00Z" }))
    const google = sourceValues(customerValues({ customers, money, costs: new Map() }), [{ source: "google", month: "2026-11", usd: 600 }, { source: "google", month: "2026-03", usd: 0 }], TODAY)[0]!
    expect(google).toMatchObject({ payers: 12, payersOfSpend: 2, spend: 600, costPerPayer: 300 })
  })

  it("does not go on counting months of somebody who stopped, nor promise what they will not bring", () => {
    // Twelve dollars once, ten months ago, on twenty that were spent: $11.35 came and nothing will.
    const once = customerValues({ customers: [customer("a", "google", { createdAt: "2026-01-05T00:00:00Z" })], money: [entry("a", { at: "2026-01-28T00:00:00Z" })], costs: new Map() })
    const spend = [{ source: "google", month: "2026-01", usd: 20 }]
    expect(sourceValues(once, spend, TODAY)[0]).toMatchObject({ costPerPayer: 20, neverPaysBack: true, paybackMonths: null })
    // While it lasted it looked like two months.
    expect(sourceValues(once, spend, "2026-02-10")[0]).toMatchObject({ neverPaysBack: false, paybackMonths: 1.8 })
    // Somebody who stopped after it came back did pay it back.
    expect(sourceValues(once, [{ source: "google", month: "2026-01", usd: 10 }], TODAY)[0]).toMatchObject({ neverPaysBack: false, paybackMonths: 0.9 })
  })

  it("says so when it never comes back", () => {
    const losing = customerValues({ customers: [customer("a")], money: [entry("a")], costs: new Map([["a", 50]]) })
    expect(sourceValues(losing, [{ source: "google", month: "2026-08", usd: 10 }], TODAY)[0]).toMatchObject({ neverPaysBack: true, paybackMonths: null })
  })

  it("has no cost of bringing anyone where nothing was entered, or nobody paid", () => {
    expect(sourceValues(values, [], TODAY).find((s) => s.source === "google")).toMatchObject({ spend: null, costPerPayer: null, paybackMonths: null })
    expect(sourceValues(values, [{ source: "youtube", month: "2026-08", usd: 10 }], TODAY).find((s) => s.source === "youtube")).toMatchObject({ spend: 10, payers: 0, costPerPayer: null })
  })

  it("shows a source money was spent on that brought nobody", () => {
    expect(sourceValues(values, [{ source: "tiktok", month: "2026-08", usd: 10 }], TODAY).find((s) => s.source === "tiktok")).toMatchObject({ signedUp: 0, valuePerSignup: null, spend: 10 })
  })

  it("comes out the same in total as customer by customer", () => {
    const totals = valueTotals(sourceValues(values, [{ source: "google", month: "2026-08", usd: 16 }], TODAY))
    expect(totals).toEqual({ customers: 4, payers: 2, net: 45.4, cost: 7, value: 38.4, spend: 16 })
  })

  it("puts the best source first", () => {
    expect(sourceValues(values, [], TODAY).map((s) => s.source)).toEqual(["google", "youtube"])
  })
})
