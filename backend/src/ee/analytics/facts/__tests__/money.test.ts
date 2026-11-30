import { describe, expect, it } from "vitest"
import { customerLinks, isActivity, kindOfCategory, liveMonthlyMinor, moneyEntries, paidLines, paidUntil, planChanges, planFacts, subscriptionEnds, type BalanceRow, type EventRow, type InvoiceRow, type LineRow, type SubscriptionState } from "../money.js"

const NOW = Date.parse("2026-11-28T00:00:00Z")

const balance = (over: Partial<BalanceRow>): BalanceRow => ({
  id: "txn_1", reporting_category: "charge", amount_minor: 1_200, fee_minor: 65, net_minor: 1_135, currency: "usd", source_id: "ch_1", created_at: "2026-11-01T00:00:00Z", ...over,
})

const links = {
  charges: [{ id: "ch_1", customer_id: "cus_1" }, { id: "ch_gone", customer_id: "cus_gone" }],
  refunds: [{ id: "re_1", charge_id: "ch_1" }],
  disputes: [{ id: "dp_1", charge_id: "ch_1" }],
  customers: [{ stripe_customer_id: "cus_1", user_id: "u1" }],
}

describe("whose money it is", () => {
  it("is the account of the charge, of the charge refunded and of the charge disputed", () => {
    const entries = moneyEntries({
      ...links,
      balance: [balance({}), balance({ id: "t2", reporting_category: "refund", source_id: "re_1" }), balance({ id: "t3", reporting_category: "dispute", source_id: "dp_1" })],
    })
    expect(entries.map((e) => [e.kind, e.customerId])).toEqual([["payment", "u1"], ["refund", "u1"], ["dispute", "u1"]])
  })

  it("is nobody's for a fee of the account itself, or once the account is gone", () => {
    const entries = moneyEntries({ ...links, balance: [balance({ reporting_category: "fee", source_id: null }), balance({ source_id: "ch_gone" }), balance({ source_id: "ch_unknown" })] })
    expect(entries.map((e) => e.customerId)).toEqual([null, null, null])
  })

  it("is an organization's owner's, when the organization pays", () => {
    const organizations = [{ id: "org1", owner_user_id: "u2" }, { id: "org2", owner_user_id: null }]
    const customers = [{ stripe_customer_id: "cus_1", user_id: "u1", org_id: null }, { stripe_customer_id: "cus_2", user_id: null, org_id: "org1" }, { stripe_customer_id: "cus_3", user_id: null, org_id: "org2" }, { stripe_customer_id: "cus_4", user_id: null, org_id: null }]
    expect(customerLinks(customers, organizations).map((c) => [c.stripe_customer_id, c.user_id])).toEqual([["cus_1", "u1"], ["cus_2", "u2"], ["cus_3", null], ["cus_4", null]])
  })

  it("leaves out money that only moved: to the bank, between accounts, lent", () => {
    for (const category of ["payout", "payout_reversal", "topup", "transfer", "advance_funding", "financing_paydown"]) expect(isActivity(category), category).toBe(false)
    for (const category of ["charge", "refund", "dispute", "fee", "network_cost", "other_adjustment", "tax"]) expect(isActivity(category), category).toBe(true)
    expect(moneyEntries({ ...links, balance: [balance({ reporting_category: "payout" })] })).toEqual([])
  })

  it("sorts Stripe's categories into payments, what went back and the rest", () => {
    expect(["charge", "refund", "refund_failure", "dispute", "dispute_reversal", "fee", "tax"].map(kindOfCategory)).toEqual(["payment", "refund", "refund", "dispute", "dispute", "other", "other"])
  })
})

const invoice = (over: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id: "in_1", customer_id: "cus_1", subscription_id: "sub_1", status: "paid", billing_reason: "subscription_cycle", attempted: true, amount_remaining_minor: 0,
  created_at: "2026-11-01T00:00:00Z", ...over,
})
const lineRow = (over: Partial<LineRow> = {}): LineRow => ({
  invoice_id: "in_1", subscription_id: null, price_id: "price_1", currency: "usd", amount_minor: 1_200, discount_minor: 200, proration: false,
  period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", created_at: "2026-11-01T00:00:00Z", ...over,
})

describe("the paid lines of plans", () => {
  it("are what was paid after what was taken off, with the plan of the invoice", () => {
    expect(paidLines([invoice()], [lineRow()])).toEqual([{
      customer: "cus_1", subscription: "sub_1", price: "price_1", currency: "usd", amountMinor: 1_000, discountMinor: 200, proration: false,
      from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", invoicedAt: "2026-11-01T00:00:00Z",
    }])
  })

  it("leave out what was not paid, is of no plan, or pays for no stretch of time", () => {
    expect(paidLines([invoice({ status: "open" })], [lineRow()])).toEqual([])
    expect(paidLines([invoice({ subscription_id: null })], [lineRow()])).toEqual([])
    expect(paidLines([invoice()], [lineRow({ period_end: "2026-11-01T00:00:00Z" })])).toEqual([])
    expect(paidLines([invoice()], [lineRow({ invoice_id: "in_other" })])).toEqual([])
  })
})

const state = (over: Partial<SubscriptionState> = {}): SubscriptionState => ({
  id: "sub_1", customer_id: "cus_1", status: "active", price_id: "price_1", monthly_minor: 1_200, currency: "usd", interval: "month",
  current_period_start: "2026-11-15T00:00:00Z", current_period_end: "2026-12-15T00:00:00Z",
  cancel_at_period_end: false, cancel_at: null, ended_at: null, cancel_reason: null, collection_paused: false, ...over,
})

describe("how plans ended", () => {
  it("says when, and whether a payment failed or payment is paused", () => {
    expect(subscriptionEnds([state(), state({ id: "s2", ended_at: "2026-10-01T00:00:00Z", status: "canceled", cancel_reason: "payment_failed" }), state({ id: "s3", status: "past_due" }), state({ id: "s4", collection_paused: true })])).toEqual([
      { subscription: "sub_1", endedAt: null, paymentFailed: false, active: true, paused: false, price: "price_1", monthlyMinor: 1_200 },
      { subscription: "s2", endedAt: "2026-10-01T00:00:00Z", paymentFailed: true, active: false, paused: false, price: "price_1", monthlyMinor: 1_200 },
      { subscription: "s3", endedAt: null, paymentFailed: true, active: false, paused: false, price: "price_1", monthlyMinor: 1_200 },
      { subscription: "s4", endedAt: null, paymentFailed: false, active: true, paused: true, price: "price_1", monthlyMinor: 1_200 },
    ])
  })
})

describe("until when a plan was paid for", () => {
  const lines = paidLines([invoice(), invoice({ id: "in_2", customer_id: "cus_gone" })], [lineRow(), lineRow({ invoice_id: "in_2" }), lineRow({ amount_minor: 0, discount_minor: 0, period_end: "2027-12-01T00:00:00Z" })])

  it("is the end of what was paid for, of each account there is", () => {
    expect([...paidUntil(lines, [], links.customers)]).toEqual([["u1", "2026-12-01"]])
  })

  it("is what was paid for last, of a plan that became a smaller one: a year that became a month is paid for a month", () => {
    const year = { ...lines[0]!, from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z" }
    const month = { ...lines[0]!, from: "2026-10-01T00:00:00Z", to: "2026-11-01T00:00:00Z" }
    expect([...paidUntil([year, month], [], links.customers)]).toEqual([["u1", "2026-11-01"]])
    expect([...paidUntil([month, year], [], links.customers)]).toEqual([["u1", "2026-11-01"]])
    // Two that began together (a plan and what was added to it) go as far as the later; another plan of theirs as far as it goes.
    expect([...paidUntil([month, { ...month, to: "2026-11-15T00:00:00Z" }], [], links.customers)]).toEqual([["u1", "2026-11-15"]])
    expect([...paidUntil([year, month, { ...month, subscription: "sub_2", to: "2026-12-24T00:00:00Z" }], [], links.customers)]).toEqual([["u1", "2026-12-24"]])
    // A year that became a month whose first a code took all of: the year was left, and the month was not paid.
    expect([...paidUntil([year, { ...month, amountMinor: 0, discountMinor: 1_200 }], [], links.customers)]).toEqual([["u1", "2026-10-01"]])
    // Nothing was paid for what a code took all of.
    expect([...paidUntil([month, { ...month, amountMinor: 0, from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" }], [], links.customers)]).toEqual([["u1", "2026-11-01"]])
  })

  it("is the day the plan ended, when that came first", () => {
    expect([...paidUntil(lines, subscriptionEnds([state({ ended_at: "2026-11-20T08:00:00Z", status: "canceled" })]), links.customers)]).toEqual([["u1", "2026-11-20"]])
  })
})

describe("the changes of plan", () => {
  const event = (over: Partial<EventRow> = {}): EventRow => ({
    type: "customer.subscription.updated", subscription_id: "sub_1", price_id: "price_2", monthly_minor: 1_200, previous_price_id: "price_1", created_at: "2026-11-10T00:00:00Z", ...over,
  })

  it("are the updates that moved a subscription to another price, and no other update", () => {
    expect(planChanges([event()])).toEqual([{ subscription: "sub_1", at: "2026-11-10T00:00:00Z", monthlyMinor: 1_200 }])
    const others = [event({ previous_price_id: null }), event({ previous_price_id: "price_2" }), event({ type: "customer.subscription.created" }), event({ subscription_id: null }), event({ monthly_minor: null })]
    expect(planChanges(others)).toEqual([])
  })
})

describe("what the running plans bring in a month", () => {
  it("leaves out one whose payment is paused", () => {
    expect(liveMonthlyMinor([state(), state({ id: "s2", monthly_minor: 5_900, collection_paused: true })], "usd")).toBe(1_200)
  })

  it("is the active ones in the currency asked about", () => {
    expect(liveMonthlyMinor([state(), state({ id: "s2", monthly_minor: 5_900 }), state({ id: "s3", status: "past_due" }), state({ id: "s4", currency: "eur" }), state({ id: "s5", monthly_minor: null })], "usd")).toBe(7_100)
  })
})

describe("an account's plan as it stands", () => {
  const facts = (states: SubscriptionState[], invoices: InvoiceRow[] = [], lines: LineRow[] = []) =>
    planFacts({ states, invoices, lines: paidLines(invoices, lines), customers: links.customers, credits: new Map([["u1", { allotment: 4_500, left: 900 }]]), now: NOW }).get("u1")

  it("renews, and says how much of its credits were used", () => {
    expect(facts([state()])).toEqual({ paid: true, renewsOn: "2026-12-15", creditsRenewOn: "2026-12-15", endsOn: null, paymentFailed: false, usedShare: 0.8 })
  })

  it("has its credits every month of a year, so the next ones are a month's turn away and not the year's end", () => {
    const year = { interval: "year", current_period_start: "2026-06-30T10:00:00Z", current_period_end: "2027-06-30T10:00:00Z" }
    expect(facts([state(year)])).toMatchObject({ renewsOn: "2027-06-30", creditsRenewOn: "2026-11-30" })
    expect(facts([state({ ...year, current_period_start: "2025-12-05T00:00:00Z", current_period_end: "2026-12-05T00:00:00Z" })])).toMatchObject({ creditsRenewOn: "2026-12-05" })
    expect(facts([state({ ...year, cancel_at_period_end: true })])).toMatchObject({ renewsOn: null, creditsRenewOn: null })
  })

  it("is set to end, so it does not renew", () => {
    expect(facts([state({ cancel_at_period_end: true })])).toMatchObject({ renewsOn: null, endsOn: "2026-12-15" })
    expect(facts([state({ cancel_at: "2027-01-01T00:00:00Z" })])).toMatchObject({ endsOn: "2027-01-01" })
  })

  it("has a failed payment while its invoice is open and was tried, or Stripe says it is late", () => {
    expect(facts([state()], [invoice({ status: "open", amount_remaining_minor: 1_200, created_at: "2026-11-20T00:00:00Z" })])).toMatchObject({ paymentFailed: true })
    expect(facts([state()], [invoice({ status: "open", attempted: false, amount_remaining_minor: 1_200, created_at: "2026-11-20T00:00:00Z" })])).toMatchObject({ paymentFailed: false })
    expect(facts([state()], [invoice({ status: "open", amount_remaining_minor: 1_200, created_at: "2026-09-20T00:00:00Z" })])).toMatchObject({ paymentFailed: false })
    expect(facts([state({ status: "past_due" })])).toMatchObject({ paid: false, paymentFailed: true })
  })

  it("did not fail because of a plan that ended with an unpaid renewal, once another was bought and paid", () => {
    const old = state({ id: "sub_old", status: "canceled", ended_at: "2026-11-18T00:00:00Z", cancel_reason: "payment_failed" })
    const unpaid = invoice({ id: "in_old", subscription_id: "sub_old", status: "open", amount_remaining_minor: 1_200, created_at: "2026-11-12T00:00:00Z" })
    expect(facts([old, state()], [unpaid, invoice()])).toMatchObject({ paid: true, paymentFailed: false })
  })

  it("is none while its first payment has not gone through, or never did: there is nothing to end", () => {
    for (const status of ["incomplete", "incomplete_expired"]) {
      expect(facts([state({ status })], [invoice({ status: "open", billing_reason: "subscription_create", amount_remaining_minor: 1_200, created_at: "2026-11-27T20:00:00Z" })]), status).toBeUndefined()
    }
    // Beside one that runs, it says nothing of it.
    expect(facts([state(), state({ id: "s2", status: "incomplete" })], [invoice({ subscription_id: "s2", status: "open", billing_reason: "subscription_create", amount_remaining_minor: 5_900, created_at: "2026-11-27T20:00:00Z" })])).toMatchObject({ paid: true, paymentFailed: false })
  })

  it("did not fail to be paid because a bigger plan was not paid for: the plan goes on", () => {
    expect(facts([state()], [invoice({ status: "open", billing_reason: "subscription_update", amount_remaining_minor: 4_700, created_at: "2026-11-27T20:00:00Z" })])).toMatchObject({ paid: true, paymentFailed: false })
  })

  it("is not paid for while payment is paused, in a trial, or with a code that takes all of it off", () => {
    expect(facts([state({ collection_paused: true })])).toMatchObject({ paid: false })
    expect(facts([state({ status: "trialing" })])).toMatchObject({ paid: false })
    const month = (from: string, to: string, over: Partial<LineRow> = {}) => lineRow({ period_start: `${from}T00:00:00Z`, period_end: `${to}T00:00:00Z`, discount_minor: 0, ...over })
    const october = month("2026-10-15", "2026-11-15")
    const november = month("2026-11-15", "2026-12-15", { invoice_id: "in_2" })
    const free = { discount_minor: 1_200 }
    expect(facts([state()], [invoice(), invoice({ id: "in_2" })], [october, { ...november, ...free }])).toMatchObject({ paid: false })
    expect(facts([state()], [invoice(), invoice({ id: "in_2" })], [{ ...october, ...free }, november])).toMatchObject({ paid: true })
    // Another subscription's free month is not its, and before its invoice is there nothing says that it costs nothing.
    expect(facts([state()], [invoice(), invoice({ id: "in_2", subscription_id: "other" })], [october, { ...november, ...free }])).toMatchObject({ paid: true })
    expect(facts([state()], [invoice()], [{ ...october, ...free }])).toMatchObject({ paid: true })
  })

  it("is paid for by somebody who moved to a smaller plan, whose renewal is less than what they are given back", () => {
    // What was left of the bigger plan is given back on the renewal's invoice, which so comes to less than nothing.
    const renewal = invoice({ id: "in_2" })
    const lines = [
      lineRow({ amount_minor: 5_900, discount_minor: 0, period_start: "2026-10-15T00:00:00Z", period_end: "2026-11-15T00:00:00Z" }),
      lineRow({ invoice_id: "in_2", amount_minor: -5_310, discount_minor: 0, proration: true, period_start: "2026-10-18T00:00:00Z", period_end: "2026-11-15T00:00:00Z" }),
      lineRow({ invoice_id: "in_2", amount_minor: 1_080, discount_minor: 0, proration: true, period_start: "2026-10-18T00:00:00Z", period_end: "2026-11-15T00:00:00Z" }),
      lineRow({ invoice_id: "in_2", amount_minor: 1_200, discount_minor: 0, period_start: "2026-11-15T00:00:00Z", period_end: "2026-12-15T00:00:00Z" }),
    ]
    expect(facts([state()], [invoice(), renewal], lines)).toMatchObject({ paid: true })
    // Given back at once, in the middle of the month: what stays is still more than nothing.
    const at_once = [
      lineRow({ amount_minor: 5_900, discount_minor: 0, period_start: "2026-11-15T00:00:00Z", period_end: "2026-12-15T00:00:00Z" }),
      lineRow({ invoice_id: "in_2", amount_minor: -3_300, discount_minor: 0, proration: true, period_start: "2026-11-27T00:00:00Z", period_end: "2026-12-15T00:00:00Z" }),
      lineRow({ invoice_id: "in_2", amount_minor: 700, discount_minor: 0, proration: true, period_start: "2026-11-27T00:00:00Z", period_end: "2026-12-15T00:00:00Z" }),
    ]
    expect(facts([state()], [invoice(), invoice({ id: "in_2", billing_reason: "subscription_update" })], at_once)).toMatchObject({ paid: true })
  })

  it("is paid for by somebody who had a first month free and moved to a yearly plan", () => {
    const lines = [
      lineRow({ amount_minor: 1_200, discount_minor: 1_200, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z" }),
      lineRow({ invoice_id: "in_2", amount_minor: 12_000, discount_minor: 0, period_start: "2026-11-10T00:00:00Z", period_end: "2027-11-10T00:00:00Z" }),
    ]
    const invoices = [invoice({ billing_reason: "subscription_create" }), invoice({ id: "in_2", billing_reason: "subscription_update" })]
    expect(facts([state({ interval: "year", current_period_start: "2026-11-10T00:00:00Z", current_period_end: "2027-11-10T00:00:00Z" })], invoices, lines)).toMatchObject({ paid: true })
  })

  it("is, of two that are paid, the one that goes on, and then the one that lasts longer", () => {
    const ends = state({ id: "s2", cancel_at_period_end: true, current_period_end: "2026-12-20T00:00:00Z" })
    for (const both of [[state(), ends], [ends, state()]]) expect(facts(both)).toMatchObject({ paid: true, renewsOn: "2026-12-15", endsOn: null })
    const later = state({ id: "s3", current_period_end: "2026-12-28T00:00:00Z" })
    for (const both of [[state(), later], [later, state()]]) expect(facts(both)).toMatchObject({ renewsOn: "2026-12-28" })
    const endsLater = { ...ends, id: "s4", current_period_end: "2026-12-30T00:00:00Z" }
    for (const both of [[ends, endsLater], [endsLater, ends]]) expect(facts(both)).toMatchObject({ renewsOn: null, endsOn: "2026-12-30" })
  })

  it("is the paid one of two, then the running one, and none once it ended", () => {
    expect(facts([state(), state({ id: "s2", status: "unpaid" })])).toMatchObject({ paid: true })
    expect(facts([state(), state({ id: "s2", status: "trialing" })])).toMatchObject({ paid: true })
    expect(facts([state(), state({ id: "s2", status: "past_due" })])).toMatchObject({ paid: true, paymentFailed: false })
    expect(facts([state({ status: "unpaid" }), state({ id: "s2", status: "trialing", current_period_end: "2026-12-01T00:00:00Z" })])).toMatchObject({ paid: false, renewsOn: "2026-12-01" })
    expect(facts([state({ status: "canceled", ended_at: "2026-10-01T00:00:00Z" })])).toBeUndefined()
  })
})
