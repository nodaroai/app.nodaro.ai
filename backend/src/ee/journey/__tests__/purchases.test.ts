import { describe, it, expect } from "vitest"
import type { PaymentRow } from "../dashboard-reads.js"
import { liveSetOf } from "../payment-liveness.js"
import { buildPurchasesView, kindOfPayment, type InvoiceFacts } from "../purchases.js"

const pay = (over: Partial<PaymentRow> & { id: string; created_at: string }): PaymentRow => ({
  stripe_transaction_id: null,
  type: "topup",
  amount_usd: 10,
  credits_granted: 1000,
  tier: null,
  status: "completed",
  receipt_url: null,
  ...over,
})

const live = liveSetOf(
  [
    { once_key: "paid:pi_auto", at: "2026-11-21T00:00:00.000Z", props: { category: "auto_recharge" } },
    { once_key: "paid:pi_pack", at: "2026-11-22T00:00:00.000Z", props: { category: "credit_pack" } },
    { once_key: "paid:in_plan", at: "2026-11-23T00:00:00.000Z", props: { category: "subscription" } },
  ],
  "2026-11-20T00:00:00.000Z",
)

const invoice: InvoiceFacts = {
  id: "in_plan",
  number: "A-0001",
  status: "paid",
  hostedUrl: "https://invoice.stripe.com/i/x",
  pdfUrl: "https://pay.stripe.com/invoice/x/pdf",
  description: "Creator plan",
  livemode: true,
}

describe("kindOfPayment", () => {
  it.each([
    [{ type: "subscription", stripe_transaction_id: "in_plan" }, "plan"],
    [{ type: "topup", stripe_transaction_id: "pi_auto" }, "auto-recharge"],
    [{ type: "topup", stripe_transaction_id: "pi_pack" }, "credits"],
    [{ type: "topup", stripe_transaction_id: "pi_before_journey" }, "credits"],
    [{ type: "refund", stripe_transaction_id: "pi_pack" }, "refund"],
  ] as const)("%o → %s", (row, kind) => {
    expect(kindOfPayment(row, live)).toBe(kind)
  })
})

describe("buildPurchasesView", () => {
  const view = buildPurchasesView({
    payments: [
      pay({ id: "p1", stripe_transaction_id: "pi_pack", created_at: "2026-11-22T00:00:00.000Z", receipt_url: "https://pay.stripe.com/receipts/r1" }),
      pay({ id: "p2", type: "subscription", tier: "creator", stripe_transaction_id: "in_plan", created_at: "2026-11-23T00:00:00.000Z", amount_usd: "29.00", credits_granted: 4000 }),
      pay({ id: "p3", stripe_transaction_id: "pi_nostep", created_at: "2026-11-24T00:00:00.000Z" }),
      pay({ id: "p4", type: "refund", stripe_transaction_id: "re_3Abc", created_at: "2026-11-25T00:00:00.000Z", amount_usd: -10, credits_granted: -1000 }),
    ],
    live,
    invoices: new Map([[invoice.id, invoice]]),
    invoicesUnavailable: false,
    customerId: "cus_A1",
    subscription: { stripe_subscription_id: "sub_S1", tier: "creator", status: "active", created_at: "2026-11-23T00:00:00.000Z", current_period_start: "2026-11-23T00:00:00.000Z", current_period_end: "2026-12-23T00:00:00.000Z" },
    truncated: false,
  })

  it("lists newest first with kinds, amounts, documents and exact Stripe links", () => {
    expect(view.purchases.map((p) => [p.id, p.kind, p.amount, p.status])).toEqual([
      ["p4", "refund", -10, "refunded"],
      ["p3", "credits", 10, "paid"],
      ["p2", "plan", 29, "paid"],
      ["p1", "credits", 10, "paid"],
    ])
    const plan = view.purchases.find((p) => p.id === "p2")!
    expect(plan.description).toBe("Creator plan")
    expect(plan.documentUrl).toBe(invoice.hostedUrl)
    expect(plan.pdfUrl).toBe(invoice.pdfUrl)
    expect(plan.stripeUrl).toBe("https://dashboard.stripe.com/invoices/in_plan")
    const pack = view.purchases.find((p) => p.id === "p1")!
    expect(pack.description).toBe("1,000 credits")
    expect(pack.documentUrl).toBe("https://pay.stripe.com/receipts/r1")
    expect(pack.stripeUrl).toBe("https://dashboard.stripe.com/payments/pi_pack")
  })

  it("flags a payment with no live record as unverified, linked to the live dashboard", () => {
    const unproven = view.purchases.find((p) => p.id === "p3")!
    expect(unproven.liveness).toBe("unverified")
    expect(unproven.unverifiedWhy).toBe("no-record")
    expect(unproven.stripeUrl).toBe("https://dashboard.stripe.com/payments/pi_nostep")
  })

  it("links a refund to the customer, never under /test/ unless the account is known test", () => {
    const refund = view.purchases.find((p) => p.id === "p4")!
    expect(refund.liveness).toBe("unverified")
    expect(refund.unverifiedWhy).toBe("refund")
    expect(refund.stripeUrl).toBe("https://dashboard.stripe.com/customers/cus_A1")
  })

  it("links a test-mode payment, and the refunds of a test-only customer, under /test/", () => {
    const testOnly = buildPurchasesView({
      payments: [
        pay({ id: "t1", stripe_transaction_id: "cs_test_a1", created_at: "2026-11-24T00:00:00.000Z" }),
        pay({ id: "t2", type: "refund", stripe_transaction_id: "re_9", created_at: "2026-11-25T00:00:00.000Z", amount_usd: -10 }),
      ],
      live,
      invoices: new Map(),
      invoicesUnavailable: false,
      customerId: "cus_T1",
      subscription: null,
      truncated: false,
    })
    expect(testOnly.purchases.map((p) => [p.id, p.liveness, p.stripeUrl])).toEqual([
      ["t2", "test", "https://dashboard.stripe.com/test/customers/cus_T1"],
      ["t1", "test", "https://dashboard.stripe.com/test/checkout/sessions/cs_test_a1"],
    ])
    expect(testOnly.customer?.stripeUrl).toBe("https://dashboard.stripe.com/test/customers/cus_T1")
  })

  it("reads an invoice's own livemode", () => {
    const testInvoice = { ...invoice, id: "in_t", livemode: false }
    const v = buildPurchasesView({
      payments: [pay({ id: "i1", type: "subscription", stripe_transaction_id: "in_t", created_at: "2026-11-24T00:00:00.000Z" })],
      live,
      invoices: new Map([[testInvoice.id, testInvoice]]),
      invoicesUnavailable: false,
      customerId: null,
      subscription: null,
      truncated: false,
    })
    expect(v.purchases[0]).toMatchObject({ liveness: "test", stripeUrl: "https://dashboard.stripe.com/test/invoices/in_t" })
  })

  it("links the customer and the current plan, with the day it was bought", () => {
    expect(view.customer).toEqual({ id: "cus_A1", stripeUrl: "https://dashboard.stripe.com/customers/cus_A1" })
    expect(view.subscription).toMatchObject({ id: "sub_S1", boughtAt: "2026-11-23T00:00:00.000Z", renewsAt: "2026-12-23T00:00:00.000Z", stripeUrl: "https://dashboard.stripe.com/subscriptions/sub_S1" })
  })

  it("answers an account that never paid with an empty list", () => {
    const none = buildPurchasesView({ payments: [], live, invoices: new Map(), invoicesUnavailable: false, customerId: null, subscription: null, truncated: false })
    expect(none.purchases).toEqual([])
    expect(none.customer).toBeNull()
    expect(none.subscription).toBeNull()
  })
})
