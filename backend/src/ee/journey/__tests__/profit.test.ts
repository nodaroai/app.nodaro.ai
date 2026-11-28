import { describe, it, expect } from "vitest"
import type { DashboardJobRow, LedgerRow, PaymentRow } from "../dashboard-reads.js"
import { liveSetOf } from "../payment-liveness.js"
import { buildProfitView, costOf, creditsReceived, earliest, firstPaymentAt, freeCreditCost, moneyIn, outcomeOf, periodRange, trendStart } from "../profit.js"

const NOW = Date.parse("2026-11-28T12:00:00.000Z")
const START = "2026-11-01T00:00:00.000Z"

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

const job = (over: Partial<DashboardJobRow> & { id: string }): DashboardJobRow => ({
  created_at: "2026-11-10T00:00:00.000Z",
  job_type: "generate-image",
  status: "completed",
  completed_at: null,
  provider_cost: 0.1,
  parent_job_id: null,
  ...over,
})

const ledger = (over: Partial<LedgerRow> & { id: string; source: string; amount: number }): LedgerRow => ({
  created_at: "2026-11-10T00:00:00.000Z",
  balance_after: 0,
  job_id: null,
  ...over,
})

const live = liveSetOf([{ once_key: "paid:pi_live", at: "2026-11-10T00:00:00.000Z", props: { category: "credit_pack" } }], START)

describe("periods", () => {
  it("this month runs from the first to now; last month is the whole calendar month", () => {
    expect(periodRange("this-month", NOW)).toEqual({ from: "2026-11-01T00:00:00.000Z", to: "2026-11-28T12:00:00.000Z" })
    expect(periodRange("last-month", NOW)).toEqual({ from: "2026-10-01T00:00:00.000Z", to: "2026-11-01T00:00:00.000Z" })
    expect(periodRange("all", NOW).from).toBeNull()
  })

  it("the trend starts five months before this one; all time wins over it", () => {
    expect(trendStart(NOW)).toBe("2026-06-01T00:00:00.000Z")
    expect(trendStart(Date.parse("2026-02-10T00:00:00.000Z"))).toBe("2025-09-01T00:00:00.000Z")
    expect(earliest("2026-11-01T00:00:00.000Z", "2026-06-01T00:00:00.000Z")).toBe("2026-06-01T00:00:00.000Z")
    expect(earliest(null, "2026-06-01T00:00:00.000Z")).toBeNull()
  })
})

describe("moneyIn", () => {
  it("counts every payment not known to be test, flags the unproven part, and sums refunds", () => {
    const money = moneyIn(
      [
        pay({ id: "1", stripe_transaction_id: "pi_live", created_at: "2026-11-10T00:00:00.000Z", amount_usd: "19.99" }),
        pay({ id: "2", stripe_transaction_id: "cs_test_a1", created_at: "2026-11-11T00:00:00.000Z", amount_usd: 50 }),
        pay({ id: "3", stripe_transaction_id: "pi_old", created_at: "2026-10-20T00:00:00.000Z", amount_usd: 5 }),
        // After tracking started, with no step: the step may not have been written. Counted, flagged.
        pay({ id: "5", stripe_transaction_id: "pi_nostep", created_at: "2026-11-11T00:00:00.000Z", amount_usd: 7 }),
        // A refund is keyed by its refund id, which never has a payment step.
        pay({ id: "4", type: "refund", stripe_transaction_id: "re_3Abc", created_at: "2026-11-12T00:00:00.000Z", amount_usd: -5 }),
        pay({ id: "6", type: "refund", stripe_transaction_id: "du_1Xy", created_at: "2026-11-13T00:00:00.000Z", amount_usd: -2 }),
      ],
      live,
      { from: null, to: new Date(NOW).toISOString() },
    )
    expect(money).toEqual({ revenue: 31.99, revenueUnverified: 12, refunds: 7, testPaymentsExcluded: 1 })
  })
})

describe("costs", () => {
  it.each([
    ["completed", "succeeded"],
    ["failed", "failed"],
    ["cancelled", "failed"],
    ["processing", "open"],
    [null, "open"],
  ] as const)("%s → %s", (status, outcome) => {
    expect(outcomeOf(status)).toBe(outcome)
  })

  it("splits the cost by outcome, reading stored decimals", () => {
    const split = costOf([
      job({ id: "a", provider_cost: "0.25" }),
      job({ id: "b", status: "failed", provider_cost: 0.1 }),
      job({ id: "c", status: "processing", provider_cost: null }),
    ])
    expect(split).toEqual({ succeeded: 0.25, failed: 0.1, open: 0, total: 0.35 })
  })

  it("free-credit cost is the cost of the jobs before the first real payment", () => {
    const jobs = [job({ id: "a", created_at: "2026-11-05T00:00:00.000Z", provider_cost: 0.2 }), job({ id: "b", created_at: "2026-11-15T00:00:00.000Z", provider_cost: 0.3 })]
    const first = firstPaymentAt([pay({ id: "1", stripe_transaction_id: "pi_live", created_at: "2026-11-10T00:00:00.000Z" }), pay({ id: "2", stripe_transaction_id: "cs_test_b2", created_at: "2026-11-02T00:00:00.000Z" })], live)
    expect(first).toBe("2026-11-10T00:00:00.000Z")
    expect(freeCreditCost(jobs, first)).toBe(0.2)
    expect(freeCreditCost(jobs, null)).toBe(0.5)
  })
})

describe("creditsReceived", () => {
  it("files incoming credits by origin and never counts a run's refund", () => {
    expect(
      creditsReceived([
        ledger({ id: "1", source: "subscription_renewal", amount: 4000 }),
        ledger({ id: "2", source: "one_time_purchase", amount: 1000 }),
        ledger({ id: "3", source: "signup_grant", amount: 150 }),
        ledger({ id: "4", source: "admin_adjustment", amount: 20 }),
        ledger({ id: "5", source: "refund", amount: 30, job_id: "j" }),
        ledger({ id: "6", source: "usage", amount: -40 }),
      ]),
    ).toEqual({ plan: 4000, topUps: 1000, freeGrant: 150, other: 20 })
  })
})

describe("buildProfitView", () => {
  it("puts the period together: revenue, cost, profit, credits, per medium and a six-month trend", () => {
    const view = buildProfitView({
      period: "this-month",
      now: NOW,
      payments: [pay({ id: "1", stripe_transaction_id: "pi_live", created_at: "2026-11-10T00:00:00.000Z", amount_usd: 20 })],
      live,
      jobs: [
        job({ id: "img", created_at: "2026-11-09T00:00:00.000Z", provider_cost: 0.5 }),
        job({ id: "vid", job_type: "image-to-video", created_at: "2026-11-12T00:00:00.000Z", provider_cost: 2, status: "failed" }),
        job({ id: "old", created_at: "2026-09-12T00:00:00.000Z", provider_cost: 1 }),
      ],
      charges: new Map([["img", 10], ["vid", 0], ["old", 10]]),
      ledger: [ledger({ id: "1", source: "one_time_purchase", amount: 2000 })],
      truncated: false,
    })
    expect(view.revenue).toBe(20)
    expect(view.fees).toBeNull()
    expect(view.cost).toEqual({ succeeded: 0.5, failed: 2, open: 0, total: 2.5 })
    expect(view.freeCreditCost).toBe(0.5)
    expect(view.freeCreditCostBasis).toBe("jobs-before-first-payment")
    expect(view.profit).toBe(17.5)
    expect(view.credits).toEqual({ received: { plan: 0, topUps: 2000, freeGrant: 0, other: 0 }, used: 10 })
    expect(view.byKind.find((k) => k.kind === "video")).toEqual({ kind: "video", count: 1, credits: 0, cost: 2 })
    expect(view.trend.map((m) => m.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"])
    expect(view.trend[3]).toEqual({ month: "2026-09", revenue: 0, refunds: 0, cost: 1 })
    expect(view.trend[5]).toEqual({ month: "2026-11", revenue: 20, refunds: 0, cost: 2.5 })
  })
})

describe("an account that has not paid", () => {
  it("says the free-credit cost is all of it, not an approximation", () => {
    const view = buildProfitView({
      period: "this-month",
      now: NOW,
      payments: [],
      live,
      jobs: [job({ id: "img", created_at: "2026-11-09T00:00:00.000Z", provider_cost: 0.5 })],
      charges: new Map(),
      ledger: [],
      truncated: false,
    })
    expect(view.freeCreditCost).toBe(0.5)
    expect(view.freeCreditCostBasis).toBe("not-paid-yet")
  })
})
