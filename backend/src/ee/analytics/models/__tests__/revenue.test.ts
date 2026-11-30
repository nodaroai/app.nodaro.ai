import { describe, expect, it } from "vitest"
import { addsUp, moneyMonths, monthlyByPrice, RecurringRevenue, revenueMonths, type PaidLine, type PlanChange, type SubscriptionEnd } from "../revenue.js"
import type { MoneyEntry } from "../value.js"

const NOW = Date.parse("2026-11-28T12:00:00Z")

const line = (over: Partial<PaidLine> & { from: string; to: string }): PaidLine => ({
  customer: "cus_1", subscription: "sub_1", price: "price_basic", currency: "usd", amountMinor: 1_200, discountMinor: 0, proration: false, invoicedAt: over.from, ...over,
})

/** A monthly plan paid from a month on, so many times. */
function paidMonthly(customer: string, fromMonth: number, times: number, over: Partial<PaidLine> = {}): PaidLine[] {
  return Array.from({ length: times }, (_, i) =>
    line({ customer, subscription: `sub_${customer}`, from: new Date(Date.UTC(2026, fromMonth - 1 + i, 15)).toISOString(), to: new Date(Date.UTC(2026, fromMonth + i, 15)).toISOString(), ...over }))
}

const NO_ENDS: SubscriptionEnd[] = []
const end = (over: Partial<SubscriptionEnd> & { subscription: string }): SubscriptionEnd => ({ endedAt: null, paymentFailed: false, active: true, paused: false, price: null, monthlyMinor: null, ...over })
const months = (lines: PaidLine[], ends: SubscriptionEnd[] = NO_ENDS, now = NOW, changes: PlanChange[] = []) => revenueMonths(new RecurringRevenue(lines, ends, changes), now)
const monthOf = (months: ReturnType<typeof revenueMonths>, month: string) => months.find((m) => m.month === month)!

describe("what a plan brings in a month", () => {
  it("is a monthly price as it is and a yearly one over twelve", () => {
    const prices = monthlyByPrice([
      line({ from: "2026-02-01T00:00:00Z", to: "2026-03-01T00:00:00Z" }),
      line({ price: "price_year", amountMinor: 12_000, from: "2026-02-01T00:00:00Z", to: "2027-02-01T00:00:00Z" }),
    ])
    expect(prices.get("price_basic")).toBe(1_200)
    expect(prices.get("price_year")).toBe(1_000)
  })

  it("is what the price list says, whatever one buyer's code took off", () => {
    const prices = monthlyByPrice([line({ amountMinor: 600, discountMinor: 600, from: "2026-02-01T00:00:00Z", to: "2026-03-01T00:00:00Z" })])
    expect(prices.get("price_basic")).toBe(1_200)
  })

  it("is the newest price paid, and never a piece of a period", () => {
    const prices = monthlyByPrice([
      line({ amountMinor: 1_500, from: "2026-06-01T00:00:00Z", to: "2026-07-01T00:00:00Z" }),
      line({ amountMinor: 1_200, from: "2026-02-01T00:00:00Z", to: "2026-03-01T00:00:00Z" }),
      line({ amountMinor: 300, proration: true, from: "2026-06-20T00:00:00Z", to: "2026-07-01T00:00:00Z" }),
    ])
    expect(prices.get("price_basic")).toBe(1_500)
  })
})

describe("what a customer brings at a moment", () => {
  const at = (lines: PaidLine[], when: string, ends = NO_ENDS) => new RecurringRevenue(lines, ends).at(Date.parse(when)).get("cus_1") ?? 0

  it("is what they paid for then, and nothing before or after", () => {
    const lines = [line({ from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" })]
    expect(at(lines, "2026-05-09T00:00:00Z")).toBe(0)
    expect(at(lines, "2026-05-10T00:00:00Z")).toBe(1_200)
    expect(at(lines, "2026-06-09T23:00:00Z")).toBe(1_200)
    expect(at(lines, "2026-06-10T00:00:00Z")).toBe(0)
  })

  it("is the new plan's full price from the day it was changed, whatever the piece of it cost", () => {
    const lines = [
      line({ from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" }),
      line({ price: "price_pro", amountMinor: 2_900, proration: true, from: "2026-05-25T00:00:00Z", to: "2026-06-10T00:00:00Z" }),
      line({ price: "price_pro", amountMinor: 5_900, from: "2026-06-10T00:00:00Z", to: "2026-07-10T00:00:00Z" }),
    ]
    expect(at(lines, "2026-05-20T00:00:00Z")).toBe(1_200)
    expect(at(lines, "2026-05-26T00:00:00Z")).toBe(5_900)
    expect(at(lines, "2026-06-20T00:00:00Z")).toBe(5_900)
  })

  it("is the last plan to begin, also where one that was left goes on for longer: a year that became a month", () => {
    const year = line({ price: "price_year", amountMinor: 12_000, from: "2026-02-01T00:00:00Z", to: "2027-02-01T00:00:00Z" })
    const month = line({ amountMinor: 1_200, from: "2026-05-01T00:00:00Z", to: "2026-06-01T00:00:00Z" })
    expect(at([year], "2026-08-01T00:00:00Z")).toBe(1_000)
    expect(at([year, month], "2026-04-01T00:00:00Z")).toBe(1_000)
    expect(at([year, month], "2026-05-20T00:00:00Z")).toBe(1_200)
    // The month was not renewed: the rest of the year was given back, and pays for nothing.
    expect(at([year, month], "2026-08-01T00:00:00Z")).toBe(0)
    expect(months([year, month], NO_ENDS, Date.parse("2026-08-10T00:00:00Z")).at(-1)).toMatchObject({ payersEnd: 0, endMinor: 0 })
    // Of two that began together it is the one that was invoiced last.
    const changed = line({ price: "price_pro", amountMinor: 5_900, from: "2026-05-01T00:00:00Z", to: "2026-06-01T00:00:00Z", invoicedAt: "2026-05-01T00:05:00Z" })
    expect(at([month, changed], "2026-05-20T00:00:00Z")).toBe(5_900)
  })

  it("is worked out from the piece when the plan was never paid for whole", () => {
    const lines = [line({ price: "price_x", amountMinor: 3_000, proration: true, from: "2026-05-01T00:00:00Z", to: "2026-05-16T05:15:00Z" })]
    expect(at(lines, "2026-05-02T00:00:00Z")).toBe(6_000)
  })

  it("is nothing once the subscription ended, even inside a period that was paid", () => {
    const lines = [line({ from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" })]
    expect(at(lines, "2026-05-30T00:00:00Z", [end({ subscription: "sub_1", endedAt: "2026-05-20T00:00:00Z" })])).toBe(0)
  })

  it("is what they pay after a code, in a piece of a period too, and by the price list without it", () => {
    const lines = [
      line({ price: "price_pro", amountMinor: 5_900, from: "2026-04-10T00:00:00Z", to: "2026-05-10T00:00:00Z", subscription: "sub_other", customer: "cus_2" }),
      line({ amountMinor: 960, discountMinor: 240, from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" }),
      line({ price: "price_pro", amountMinor: 1_000, discountMinor: 1_000, proration: true, from: "2026-05-25T00:00:00Z", to: "2026-06-10T00:00:00Z" }),
    ]
    expect(at(lines, "2026-05-20T00:00:00Z")).toBe(960)
    expect(at(lines, "2026-05-26T00:00:00Z")).toBe(2_950)
    const revenue = new RecurringRevenue(lines, NO_ENDS)
    expect(revenue.listAt(Date.parse("2026-05-20T00:00:00Z"))).toBe(1_200)
    expect(revenue.listAt(Date.parse("2026-05-26T00:00:00Z"))).toBe(5_900)
  })

  it("is nothing for a code that takes all of it off, and the price list's without it", () => {
    const period = { from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" }
    const lines = [line(period), line({ ...period, customer: "cus_2", subscription: "sub_2", price: "price_pro", amountMinor: 0, discountMinor: 5_900 })]
    const revenue = new RecurringRevenue(lines, NO_ENDS)
    const moment = Date.parse("2026-05-20T00:00:00Z")
    expect([...revenue.at(moment)]).toEqual([["cus_1", 1_200]])
    expect(revenue.listAt(moment)).toBe(7_100)
    expect(revenue.paidBefore("cus_2", moment)).toBe(false)
    expect(months([lines[1]!], NO_ENDS, moment)).toEqual([])
  })

  it("by the price list leaves out one whose payment is paused, as the running plans do; what was paid for it counts until it is over", () => {
    const period = { from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" }
    const lines = [line(period), line({ ...period, customer: "cus_2", subscription: "sub_2" })]
    const revenue = new RecurringRevenue(lines, [end({ subscription: "sub_1" }), end({ subscription: "sub_2", paused: true })])
    expect(revenue.listAt(Date.parse("2026-05-20T00:00:00Z"))).toBe(1_200)
    expect(revenue.at(Date.parse("2026-05-20T00:00:00Z")).get("cus_2")).toBe(1_200)
    expect(revenue.at(Date.parse("2026-06-20T00:00:00Z")).get("cus_2")).toBeUndefined()
  })

  it("is the subscription's own price when nobody ever paid for it whole", () => {
    const lines = [line({ price: "price_business", amountMinor: 7_144, proration: true, from: "2026-05-25T00:00:00Z", to: "2026-06-10T00:00:00Z" })]
    const revenue = new RecurringRevenue(lines, [end({ subscription: "sub_1", price: "price_business", monthlyMinor: 14_100 })])
    expect(revenue.listAt(Date.parse("2026-05-26T00:00:00Z"))).toBe(14_100)
    expect(at(lines, "2026-05-26T00:00:00Z", [end({ subscription: "sub_1", price: "price_business", monthlyMinor: 14_100 })])).toBe(14_100)
  })

  it("is what a piece was really charged at, when a code is taken off it without saying so", () => {
    const whole = line({ customer: "cus_2", subscription: "sub_2", price: "price_pro", amountMinor: 5_900, from: "2026-04-10T00:00:00Z", to: "2026-05-10T00:00:00Z" })
    const piece = (amountMinor: number) => line({ price: "price_pro", amountMinor, proration: true, from: "2026-05-25T00:00:00Z", to: "2026-06-10T00:00:00Z" })
    expect(at([whole, piece(1_523)], "2026-05-26T00:00:00Z")).toBe(2_897)
    // A month is not always as long: that is no code.
    expect(at([whole, piece(3_045)], "2026-05-26T00:00:00Z")).toBe(5_900)
    expect(at([whole, piece(3_400)], "2026-05-26T00:00:00Z")).toBe(5_900)
  })

  it("adds up two subscriptions and leaves out credits and other currencies", () => {
    const period = { from: "2026-05-10T00:00:00Z", to: "2026-06-10T00:00:00Z" }
    const lines = [line(period), line({ ...period, subscription: "sub_2", amountMinor: 2_900 }), line({ ...period, subscription: "sub_3", amountMinor: -500 }), line({ ...period, subscription: "sub_4", currency: "eur" })]
    expect(at(lines, "2026-05-20T00:00:00Z")).toBe(4_100)
  })
})

describe("a plan that was changed", () => {
  const PRO = { price: "price_pro", amountMinor: 5_900 }
  const paidPro = line({ ...PRO, from: "2026-11-02T00:00:00Z", to: "2026-12-02T00:00:00Z" })
  const before = line({ ...PRO, from: "2026-10-02T00:00:00Z", to: "2026-11-02T00:00:00Z" })
  const basic = line({ customer: "cus_2", subscription: "sub_2", from: "2026-10-05T00:00:00Z", to: "2026-11-05T00:00:00Z" })
  const toBasic: PlanChange = { subscription: "sub_1", at: "2026-11-10T09:00:00Z", monthlyMinor: 1_200 }
  const now = end({ subscription: "sub_1", price: "price_basic", monthlyMinor: 1_200 })
  const on = (when: string, lines: PaidLine[], changes: PlanChange[] = [], ends: SubscriptionEnd[] = [now]) => new RecurringRevenue(lines, ends, changes).at(Date.parse(when)).get("cus_1") ?? 0

  it("to a smaller one counts from the day it was changed, long before it is invoiced", () => {
    expect(on("2026-11-09T00:00:00Z", [before, paidPro, basic], [toBasic])).toBe(5_900)
    expect(on("2026-11-28T12:00:00Z", [before, paidPro, basic], [toBasic])).toBe(1_200)
    const november = months([before, paidPro, basic], [now], NOW, [toBasic]).at(-1)!
    expect(november).toMatchObject({ month: "2026-11", startMinor: 7_100, contractionMinor: 4_700 })
    expect(addsUp(november)).toBe(true)
  })

  it("stays as it was said once the renewal invoiced it", () => {
    // The renewal's invoice has the smaller plan's piece from the day of the change.
    const renewal = [
      line({ proration: true, amountMinor: 880, from: "2026-11-10T09:00:00Z", to: "2026-12-02T00:00:00Z", invoicedAt: "2026-12-02T01:00:00Z" }),
      line({ from: "2026-12-02T00:00:00Z", to: "2027-01-02T00:00:00Z", invoicedAt: "2026-12-02T01:00:00Z" }),
    ]
    const lines = [before, paidPro, basic, ...renewal]
    expect(on("2026-11-09T00:00:00Z", lines, [toBasic])).toBe(5_900)
    expect(on("2026-11-28T12:00:00Z", lines, [toBasic])).toBe(1_200)
    expect(on("2026-12-05T00:00:00Z", lines, [toBasic])).toBe(1_200)
  })

  it("of a year, to a smaller one, is not the old price until the year is over", () => {
    const year = line({ price: "price_pro_year", amountMinor: 58_800, from: "2026-01-15T00:00:00Z", to: "2027-01-15T00:00:00Z" })
    const basicYear = end({ subscription: "sub_1", price: "price_basic_year", monthlyMinor: 1_000 })
    // Stripe's log keeps thirty days: what it no longer has is told from the subscription itself.
    expect(on("2026-11-28T00:00:00Z", [year], [], [basicYear])).toBe(1_000)
    const closed = months([year], [basicYear])
    expect(closed.filter((m) => m.contractionMinor > 0)).toEqual([])
  })

  it("by a buyer with a code is what the code leaves of the smaller one", () => {
    const halfPrice = line({ ...PRO, amountMinor: 2_950, discountMinor: 2_950, from: "2026-11-02T00:00:00Z", to: "2026-12-02T00:00:00Z" })
    const toStandard: PlanChange = { subscription: "sub_1", at: "2026-11-10T09:00:00Z", monthlyMinor: 2_900 }
    const standard = end({ subscription: "sub_1", price: "price_standard", monthlyMinor: 2_900 })
    expect(on("2026-11-09T00:00:00Z", [halfPrice], [toStandard], [standard])).toBe(2_950)
    expect(on("2026-11-28T00:00:00Z", [halfPrice], [toStandard], [standard])).toBe(1_450)
    // By the price list it is the smaller plan's whole price.
    expect(new RecurringRevenue([halfPrice], [standard], [toStandard]).listAt(Date.parse("2026-11-28T00:00:00Z"))).toBe(2_900)
  })

  it("to a bigger one counts when it was paid for, not when it was asked for", () => {
    const bigger: PlanChange = { subscription: "sub_1", at: "2026-11-10T09:00:00Z", monthlyMinor: 12_900 }
    expect(on("2026-11-28T00:00:00Z", [before, paidPro], [bigger], [end({ subscription: "sub_1", price: "price_business", monthlyMinor: 12_900 })])).toBe(5_900)
  })
})

describe("a renewal that is not paid yet", () => {
  const lines = [line({ from: "2026-10-28T11:30:00Z", to: "2026-11-28T11:30:00Z" })]

  it("is not somebody who left, in the hours Stripe waits with it", () => {
    expect(months(lines, [end({ subscription: "sub_1" })]).at(-1)).toMatchObject({ churnMinor: 0, endMinor: 1_200 })
  })

  it("is one once it is late, or Stripe says so", () => {
    expect(months(lines, [end({ subscription: "sub_1" })], NOW + 86_400_000).at(-1)).toMatchObject({ churnMinor: 1_200, endMinor: 0 })
    expect(months(lines, [end({ subscription: "sub_1", active: false, paymentFailed: true })]).at(-1)).toMatchObject({ failedPaymentMinor: 1_200, endMinor: 0 })
  })
})

describe("month by month", () => {
  it("is empty when nothing was ever paid", () => {
    expect(months([])).toEqual([])
  })

  it("says who is new, who stayed and who left", () => {
    const all = months([...paidMonthly("cus_a", 5, 4), ...paidMonthly("cus_b", 6, 1)])
    expect(monthOf(all, "2026-05")).toMatchObject({ startMinor: 0, newMinor: 1_200, endMinor: 1_200, netRetention: null, payersEnd: 1 })
    expect(monthOf(all, "2026-06")).toMatchObject({ startMinor: 1_200, newMinor: 1_200, endMinor: 2_400, netRetention: 1 })
    // cus_b paid until 15 July; cus_a until 15 September.
    expect(monthOf(all, "2026-07")).toMatchObject({ startMinor: 2_400, churnMinor: 1_200, endMinor: 1_200, netRetention: 0.5, grossRetention: 0.5, payersLeft: 1 })
    expect(monthOf(all, "2026-09")).toMatchObject({ churnMinor: 1_200, endMinor: 0, netRetention: 0 })
  })

  it("tells growing from shrinking, and over one from under it", () => {
    const up = [...paidMonthly("cus_a", 5, 1), ...paidMonthly("cus_a", 6, 2, { price: "price_pro", amountMinor: 5_900 })]
    expect(monthOf(months(up), "2026-06")).toMatchObject({ expansionMinor: 4_700, netRetention: 4.9167, grossRetention: 1 })
    const down = [...paidMonthly("cus_a", 5, 1, { price: "price_pro", amountMinor: 5_900 }), ...paidMonthly("cus_a", 6, 2)]
    expect(monthOf(months(down), "2026-06")).toMatchObject({ contractionMinor: 4_700, netRetention: 0.2034, grossRetention: 0.2034 })
  })

  it("knows somebody who came back from somebody new", () => {
    expect(monthOf(months([...paidMonthly("cus_a", 5, 1), ...paidMonthly("cus_a", 9, 2)]), "2026-09")).toMatchObject({ newMinor: 0, returnedMinor: 1_200 })
  })

  it("tells a failed payment from leaving", () => {
    const ends = [end({ subscription: "sub_cus_a", endedAt: "2026-07-16T00:00:00Z", paymentFailed: true, active: false })]
    expect(monthOf(months(paidMonthly("cus_a", 5, 2), ends), "2026-07")).toMatchObject({ churnMinor: 0, failedPaymentMinor: 1_200 })
  })

  it("does not call leaving a failed payment because of a plan from long before", () => {
    // April's payment failed; in August they ended another plan themselves.
    const lines = [...paidMonthly("cus_a", 3, 1), ...paidMonthly("cus_a", 6, 2, { subscription: "sub_later" })]
    const ends = [end({ subscription: "sub_cus_a", endedAt: "2026-04-16T00:00:00Z", paymentFailed: true, active: false }), end({ subscription: "sub_later", endedAt: "2026-08-10T00:00:00Z", active: false })]
    expect(monthOf(months(lines, ends), "2026-04")).toMatchObject({ failedPaymentMinor: 1_200, churnMinor: 0 })
    expect(monthOf(months(lines, ends), "2026-08")).toMatchObject({ failedPaymentMinor: 0, churnMinor: 1_200 })
  })

  it("ends the month that is not over now", () => {
    expect(months(paidMonthly("cus_a", 11, 1)).at(-1)).toMatchObject({ month: "2026-11", open: true, endMinor: 1_200 })
  })

  it("always adds up", () => {
    const lines = [...paidMonthly("cus_a", 3, 6), ...paidMonthly("cus_b", 4, 2), ...paidMonthly("cus_b", 8, 3, { price: "price_pro", amountMinor: 5_900 }), ...paidMonthly("cus_c", 5, 7, { price: "p", amountMinor: 2_900 })]
    for (const m of months(lines, [end({ subscription: "sub_cus_c", endedAt: "2026-10-02T00:00:00Z", paymentFailed: true, active: false })])) expect(addsUp(m), m.month).toBe(true)
  })
})

describe("what came in", () => {
  const entry = (over: Partial<MoneyEntry>): MoneyEntry => ({ customerId: null, at: "2026-11-03T00:00:00Z", kind: "payment", currency: "usd", grossMinor: 1_200, feeMinor: 65, netMinor: 1_135, ...over })

  it("is payments, less what went back, was disputed and was taken", () => {
    expect(moneyMonths([
      entry({}), entry({ at: "2026-10-30T00:00:00Z" }),
      entry({ kind: "refund", grossMinor: -500, feeMinor: 0, netMinor: -500 }),
      entry({ kind: "dispute", grossMinor: -1_200, feeMinor: 1_500, netMinor: -2_700 }),
      entry({ kind: "other", grossMinor: -30, feeMinor: 0, netMinor: -30 }),
    ])).toEqual([
      { month: "2026-10", currency: "usd", paymentsMinor: 1_200, returnedMinor: 0, disputedMinor: 0, feesMinor: 65, netMinor: 1_135, payments: 1 },
      { month: "2026-11", currency: "usd", paymentsMinor: 1_200, returnedMinor: 500, disputedMinor: 1_200, feesMinor: 1_595, netMinor: -2_095, payments: 1 },
    ])
  })

  it("keeps currencies apart and always adds up", () => {
    const came = moneyMonths([entry({}), entry({ currency: "eur" }), entry({ kind: "refund", grossMinor: -100, feeMinor: -5, netMinor: -95 })])
    expect(came.map((m) => m.currency)).toEqual(["eur", "usd"])
    for (const m of came) expect(m.paymentsMinor - m.returnedMinor - m.disputedMinor - m.feesMinor).toBe(m.netMinor)
  })
})
