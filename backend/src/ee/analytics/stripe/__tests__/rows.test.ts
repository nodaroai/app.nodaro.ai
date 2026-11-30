import { describe, expect, it } from "vitest"
import type Stripe from "stripe"
import { balanceEntryRow, chargeRow, codeOf, disputeRow, eventRow, idOf, invoiceLineRow, invoiceRow, monthlyMinor, refundRow, subscriptionRow } from "../rows.js"

const AT = 1_785_000_000
const ISO = new Date(AT * 1000).toISOString()

/** Everything personal Stripe sends beside what is kept. */
const PERSONAL = {
  description: "A gift for Dana", receipt_email: "dana@example.com", receipt_url: "https://pay.stripe.com/r/secret",
  billing_details: { name: "Dana Levi", email: "dana@example.com", phone: "+972", address: { line1: "1 Herzl St" } },
  payment_method_details: { card: { last4: "4242", fingerprint: "fp_1" } }, metadata: { note: "call Dana" },
  customer_email: "dana@example.com", customer_name: "Dana Levi", customer_address: { line1: "1 Herzl St" },
  failure_message: "Dana's card was declined.", hosted_invoice_url: "https://invoice.stripe.com/i/secret", statement_descriptor: "NODARO DANA",
}

const asStripe = <T>(value: unknown): T => value as T

const charge = asStripe<Stripe.Charge>({
  ...PERSONAL, id: "ch_1", object: "charge", amount: 1000, amount_refunded: 200, currency: "usd", customer: { id: "cus_1", email: "dana@example.com" },
  payment_intent: "pi_1", status: "failed", paid: false, disputed: false, failure_code: "card_declined",
  outcome: { reason: "insufficient_funds", seller_message: "The bank declined Dana's card." }, created: AT,
})

const invoice = asStripe<Stripe.Invoice>({
  ...PERSONAL, id: "in_1", object: "invoice", customer: "cus_1", parent: { subscription_details: { subscription: "sub_1" } }, status: "open",
  billing_reason: "subscription_cycle", amount_due: 1200, amount_paid: 0, amount_remaining: 1200, total: 1200, currency: "usd", attempt_count: 2, attempted: true,
  next_payment_attempt: AT + 60, status_transitions: { paid_at: null }, created: AT,
  payments: { data: [{ status: "open", payment: { type: "payment_intent", payment_intent: "pi_first" } }, { status: "paid", payment: { type: "payment_intent", payment_intent: "pi_paid" } }] },
})

const line = asStripe<Stripe.InvoiceLineItem>({
  id: "il_1", amount: 1200, currency: "usd", description: "1 x Basic for Dana", quantity: 1, subscription: null,
  parent: { type: "subscription_item_details", subscription_item_details: { subscription: "sub_1", proration: false }, invoice_item_details: null },
  discount_amounts: [{ amount: 200, discount: "di_1" }, { amount: 100, discount: "di_2" }],
  period: { start: AT, end: AT + 2_592_000 }, pricing: { type: "price_details", price_details: { price: "price_1", product: "prod_1" } },
})

const subscription = asStripe<Stripe.Subscription>({
  ...PERSONAL, id: "sub_1", object: "subscription", customer: "cus_1", status: "active", currency: "usd", created: AT, cancel_at_period_end: true, cancel_at: AT + 9,
  canceled_at: AT + 5, ended_at: null, trial_end: null, pause_collection: null, cancellation_details: { reason: "cancellation_requested", feedback: "too_expensive", comment: "I lost my job" },
  items: { data: [{ price: { id: "price_1", unit_amount: 12_000, recurring: { interval: "year", interval_count: 1 } }, quantity: 1, current_period_start: AT, current_period_end: AT + 31_536_000 }] },
})

describe("the rows kept of Stripe's objects", () => {
  it("keep a balance movement and its fee", () => {
    expect(balanceEntryRow(asStripe({ ...PERSONAL, id: "txn_1", type: "charge", reporting_category: "charge", status: "available", amount: 1000, fee: 59, net: 941, currency: "USD", source: "ch_1", created: AT, available_on: AT }))).toEqual({
      id: "txn_1", type: "charge", reporting_category: "charge", status: "available", amount_minor: 1000, fee_minor: 59, net_minor: 941, currency: "usd", source_id: "ch_1", created_at: ISO, available_at: ISO,
    })
  })

  it("keep a failed charge with its reason codes", () => {
    expect(chargeRow(charge)).toEqual({
      id: "ch_1", customer_id: "cus_1", payment_intent_id: "pi_1", status: "failed", paid: false, disputed: false, amount_minor: 1000, refunded_minor: 200,
      currency: "usd", failure_code: "card_declined", decline_code: "insufficient_funds", created_at: ISO,
    })
  })

  it("keep a refund and a dispute with their reasons, not the evidence", () => {
    expect(refundRow(asStripe({ ...PERSONAL, id: "re_1", charge: "ch_1", payment_intent: "pi_1", status: "succeeded", amount: 200, currency: "usd", reason: "requested_by_customer", created: AT }))).toEqual({
      id: "re_1", charge_id: "ch_1", payment_intent_id: "pi_1", status: "succeeded", amount_minor: 200, currency: "usd", reason: "requested_by_customer", failure_reason: null, created_at: ISO,
    })
    expect(disputeRow(asStripe({ ...PERSONAL, id: "dp_1", charge: "ch_1", payment_intent: null, status: "needs_response", amount: 1000, currency: "usd", reason: "fraudulent", evidence: { customer_name: "Dana" }, created: AT }))).toEqual({
      id: "dp_1", charge_id: "ch_1", payment_intent_id: null, status: "needs_response", amount_minor: 1000, currency: "usd", reason: "fraudulent", created_at: ISO,
    })
  })

  it("keep an invoice that was not paid, with the payment that paid it when there is one", () => {
    expect(invoiceRow(invoice)).toMatchObject({ id: "in_1", subscription_id: "sub_1", payment_intent_id: "pi_paid", status: "open", attempt_count: 2, amount_remaining_minor: 1200, paid_at: null })
    expect(invoiceRow(asStripe({ ...invoice, payments: undefined })).payment_intent_id).toBeNull()
  })

  it("keep what an invoice charged for and when, not its words", () => {
    expect(invoiceLineRow(invoice, line)).toEqual({
      id: "il_1", invoice_id: "in_1", subscription_id: "sub_1", price_id: "price_1", amount_minor: 1200, discount_minor: 300, currency: "usd", quantity: 1, proration: false,
      period_start: ISO, period_end: new Date((AT + 2_592_000) * 1000).toISOString(), created_at: ISO,
    })
  })

  it("keep why a subscription was cancelled as codes, never what the person wrote", () => {
    const row = subscriptionRow(subscription)
    expect(row).toMatchObject({ id: "sub_1", monthly_minor: 1000, cancel_at_period_end: true, cancel_reason: "cancellation_requested", cancel_feedback: "too_expensive", collection_paused: false })
    expect(JSON.stringify(row)).not.toContain("job")
  })

  it("keep an event as what happened to what", () => {
    expect(eventRow(asStripe({ id: "evt_1", type: "customer.subscription.updated", created: AT, data: { object: subscription, previous_attributes: { status: "trialing" } } }))).toEqual({
      id: "evt_1", type: "customer.subscription.updated", object_kind: "subscription", object_id: "sub_1", customer_id: "cus_1", subscription_id: "sub_1",
      amount_minor: null, currency: "usd", status: "active", previous_status: "trialing", reason: "cancellation_requested", price_id: "price_1", monthly_minor: 1000, previous_price_id: null, created_at: ISO,
    })
    expect(eventRow(asStripe({ id: "evt_2", type: "invoice.payment_failed", created: AT, data: { object: invoice } }))).toMatchObject({ object_kind: "invoice", subscription_id: "sub_1", amount_minor: 1200, status: "open" })
    expect(eventRow(asStripe({ id: "evt_3", type: "customer.updated", created: AT, data: { object: { id: "cus_1", object: "customer", email: "dana@example.com", name: "Dana" } } }))).toMatchObject({ customer_id: "cus_1", amount_minor: null })
  })

  it("keep the price a subscription was moved from, and to", () => {
    const previous_attributes = { items: { object: "list", data: [{ id: "si_1", price: { id: "price_pro", unit_amount: 5_900, recurring: { interval: "month", interval_count: 1 } } }] }, plan: { id: "price_pro" } }
    expect(eventRow(asStripe({ id: "evt_4", type: "customer.subscription.updated", created: AT, data: { object: subscription, previous_attributes } }))).toMatchObject({
      subscription_id: "sub_1", price_id: "price_1", monthly_minor: 1000, previous_price_id: "price_pro",
    })
    // Other objects have no plan of their own.
    expect(eventRow(asStripe({ id: "evt_5", type: "invoice.paid", created: AT, data: { object: invoice } }))).toMatchObject({ price_id: null, monthly_minor: null, previous_price_id: null })
  })

  it("never keep anything personal, whatever Stripe sends beside it", () => {
    const rows = [chargeRow(charge), invoiceRow(invoice), invoiceLineRow(invoice, line), subscriptionRow(subscription), eventRow(asStripe({ id: "evt_1", type: "charge.failed", created: AT, data: { object: charge } }))]
    expect(JSON.stringify(rows)).not.toMatch(/dana|levi|herzl|4242|fp_1|secret|example\.com|declined\.|972/i)
  })

  it("refuse an object without an id, a time or a currency rather than keep half of it", () => {
    expect(() => chargeRow(asStripe({ ...charge, id: "" }))).toThrow(/without an id/)
    expect(() => chargeRow(asStripe({ ...charge, created: null }))).toThrow(/without a time/)
    expect(() => chargeRow(asStripe({ ...charge, currency: "dollars" }))).toThrow(/without a currency/)
  })
})

describe("what counts as a code or an id", () => {
  it("is a word, never a sentence", () => {
    expect(codeOf("card_declined")).toBe("card_declined")
    expect(codeOf("Your card was declined.")).toBeNull()
    expect(codeOf(null)).toBeNull()
  })

  it("is the id of a reference, sent as an id or as the object", () => {
    expect(idOf("cus_1")).toBe("cus_1")
    expect(idOf({ id: "cus_2", email: "x@y.z" })).toBe("cus_2")
    expect(idOf("someone@example.com")).toBeNull()
    expect(idOf(undefined)).toBeNull()
  })
})

describe("what a price brings in a month", () => {
  it.each([
    [1200, 1, "month", 1, 1200],
    [12_000, 1, "year", 1, 1000],
    [1200, 3, "month", 1, 3600],
    [3000, 1, "month", 3, 1000],
    [700, 1, "week", 1, 3044],
    [1200, 1, null, 1, null],
    [null, 1, "month", 1, null],
    [1200, 1, "month", 0, null],
  ])("%s × %s per %s (every %s) is %s", (unit, quantity, interval, count, monthly) => {
    expect(monthlyMinor(unit, quantity, interval, count)).toBe(monthly)
  })
})
