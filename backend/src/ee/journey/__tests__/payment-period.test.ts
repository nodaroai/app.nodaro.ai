import { describe, expect, it } from "vitest"
import { paymentPeriod } from "../payment-period.js"

const range = { from: "2026-01-10T00:00:00Z", to: "2026-01-12T00:00:00Z" }
const earlier = "2025-01-01T00:00:00Z"
const account = (id: string, created_at = earlier) => ({ id, created_at, role: "user", email: "" })
const pay = (user_id: string, id: string, created_at = range.from) => ({
  user_id,
  stripe_transaction_id: id,
  type: id.startsWith("in_") ? "subscription" : "topup",
  status: "completed",
  amount_usd: 12,
  created_at,
})
const invoice = (id: string, paid_at = range.from, billing_reason = "subscription_create") => ({
  id,
  status: "paid",
  amount_paid_minor: 1200,
  paid_at,
  billing_reason,
})
const empty = { payments: [], profiles: [], invoices: [], events: [], charges: [] }
describe("payment dates", () => {
  it("counts older signups despite a prior top-up, combines the live event and invoice once, and separates repeats", () => {
    expect(
      paymentPeriod(range, {
        profiles: [account("a"), account("b"), account("c", range.from), account("d")],
        payments: [
          pay("a", "in_1"),
          pay("a", "pi_old", earlier),
          pay("b", "in_2"),
          pay("a", "in_1"),
          pay("b", "pi_now"),
          pay("c", "in_new"),
          pay("d", "in_repeat"),
          pay("d", "in_old", earlier),
          pay("a", "in_renew"),
        ],
        invoices: [
          invoice("in_1"),
          invoice("in_new"),
          invoice("in_repeat"),
          invoice("in_old", earlier),
          invoice("in_renew", range.from, "subscription_cycle"),
        ],
        events: ["1", "2"].map((n) => ({
          user_id: n === "1" ? "a" : "b",
          once_key: "paid:in_" + n,
          at: range.from,
          props: { variant: "subscription_create" },
        })),
        charges: ["pi_old", "pi_now"].map((payment_intent_id) => ({ payment_intent_id, status: "succeeded", paid: true })),
      })
    ).toEqual({ firstSubscribers: 3, earlierSignups: 2, recentSignups: 1, repeatPayments: 2, topUps: 1, unverified: 0 })
  })
  it("uses paid time, excludes the end boundary, and never calls a plan change a first sale", () => {
    expect(
      paymentPeriod(range, {
        ...empty,
        profiles: [account("x")],
        payments: [pay("x", "in_a", range.to), pay("x", "in_b")],
        invoices: [invoice("in_a", range.from, "subscription_update"), invoice("in_b", range.to)],
      })
    ).toMatchObject({ repeatPayments: 1, firstSubscribers: 0 })
  })
  it("excludes internal, test, failed, zero and unverified payments", () => {
    expect(
      paymentPeriod(range, {
        ...empty,
        profiles: [account("x"), { ...account("a"), role: "super_admin" }, { ...account("b"), email: "b@nodaro.ai" }],
        payments: [
          pay("a", "cs_live_a"),
          pay("b", "cs_live_b"),
          pay("x", "cs_test_x"),
          pay("x", "fake_x"),
          pay("x", "pi_unknown"),
          { ...pay("x", "cs_live_f"), status: "failed" },
          { ...pay("x", "cs_live_z"), amount_usd: 0 },
        ],
      })
    ).toMatchObject({ topUps: 0, unverified: 1 })
  })
})
