import { describe, it, expect } from "vitest"
import { countsAsRevenue, liveSetOf, livenessOf, stripeDashboardUrl, stripeLinkFor, unverifiedWhy } from "../payment-liveness.js"

const START = "2026-11-20T00:00:00.000Z"

describe("liveSetOf / livenessOf", () => {
  const live = liveSetOf(
    [
      { once_key: "paid:pi_live1", at: "2026-11-22T00:00:00.000Z", props: { category: "auto_recharge" } },
      { once_key: "paid:in_live2", at: "2026-11-23T00:00:00.000Z", props: { category: "subscription" } },
      { once_key: "paid:ledger:abc", at: "2026-10-01T00:00:00.000Z", props: { backfilled: true } },
      { once_key: "paid:pi_old", at: "2026-10-01T00:00:00.000Z", props: { backfilled: true } },
      { once_key: null, at: "2026-11-23T00:00:00.000Z", props: null },
    ],
    START,
  )

  it("keeps the payment ids of live steps, never a backfilled one", () => {
    expect([...live.categories.keys()].sort()).toEqual(["in_live2", "pi_live1"])
    expect(live.categories.get("pi_live1")).toBe("auto_recharge")
  })

  it.each([
    ["pi_live1", "2026-11-22T00:00:00.000Z", "live", null],
    // No step after the first one was recorded: the step may have failed to write. Counted, flagged.
    ["pi_nostep", "2026-11-22T00:00:00.000Z", "unverified", "no-record"],
    ["pi_older", "2026-11-01T00:00:00.000Z", "unverified", "before-tracking"],
    [null, "2026-11-25T00:00:00.000Z", "unverified", "no-record"],
    // A checkout session id names its own mode.
    ["cs_test_a1", "2026-11-25T00:00:00.000Z", "test", null],
    ["cs_live_a1", "2026-11-25T00:00:00.000Z", "live", null],
  ] as const)("%s at %s is %s (%s)", (id, at, expected, why) => {
    expect(livenessOf({ stripe_transaction_id: id, created_at: at }, live)).toBe(expected)
    expect(unverifiedWhy({ stripe_transaction_id: id, created_at: at }, live)).toBe(why)
  })

  it("never calls a payment test without positive evidence", () => {
    expect(countsAsRevenue(livenessOf({ stripe_transaction_id: "pi_x", created_at: "2026-11-25T00:00:00.000Z" }, live))).toBe(true)
    expect(livenessOf({ stripe_transaction_id: "pi_x", created_at: "2026-11-25T00:00:00.000Z" }, live, false)).toBe("test")
    expect(livenessOf({ stripe_transaction_id: "pi_x", created_at: "2026-11-25T00:00:00.000Z" }, live, true)).toBe("live")
  })

  it("cannot tell anything before the journey recorded a live payment", () => {
    const none = liveSetOf([], null)
    expect(livenessOf({ stripe_transaction_id: "pi_x", created_at: "2026-11-25T00:00:00.000Z" }, none)).toBe("unverified")
    expect(unverifiedWhy({ stripe_transaction_id: "pi_x", created_at: "2026-11-25T00:00:00.000Z" }, none)).toBe("before-tracking")
  })

  it("never reads a refund by payment steps: unverified unless known test", () => {
    const refund = { stripe_transaction_id: "re_3Abc", created_at: "2026-11-25T00:00:00.000Z", type: "refund" }
    expect(livenessOf(refund, live)).toBe("unverified")
    expect(unverifiedWhy(refund, live)).toBe("refund")
    expect(livenessOf({ ...refund, stripe_transaction_id: "du_1" }, live)).toBe("unverified")
    expect(livenessOf(refund, live, false)).toBe("test")
  })
})

describe("stripeDashboardUrl", () => {
  it.each([
    ["pi_3AbC", false, "https://dashboard.stripe.com/payments/pi_3AbC"],
    ["in_1XyZ", false, "https://dashboard.stripe.com/invoices/in_1XyZ"],
    ["sub_9Q", false, "https://dashboard.stripe.com/subscriptions/sub_9Q"],
    ["cus_Q1", true, "https://dashboard.stripe.com/test/customers/cus_Q1"],
    ["cs_test_a1", true, "https://dashboard.stripe.com/test/checkout/sessions/cs_test_a1"],
    ["admin-comp", false, null],
    ["xx_unknown", false, null],
    [null, false, null],
  ] as const)("%s (test %s) → %s", (id, test, url) => {
    expect(stripeDashboardUrl(id, test)).toBe(url)
  })

  it("falls back to the customer when the object has no page", () => {
    expect(stripeLinkFor("admin-comp", "cus_Q1", false)).toBe("https://dashboard.stripe.com/customers/cus_Q1")
    expect(stripeLinkFor("admin-comp", null, false)).toBeNull()
    expect(stripeLinkFor("re_3Abc", "cus_Q1", false)).toBe("https://dashboard.stripe.com/customers/cus_Q1")
  })
})
