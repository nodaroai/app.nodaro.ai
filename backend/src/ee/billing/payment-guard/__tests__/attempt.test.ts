import { describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"

vi.mock("../../../../lib/config.js", () => ({ config: { SUPABASE_SERVICE_ROLE_KEY: "test-key" } }))
vi.mock("../../stripe-client.js", () => ({ getStripe: () => ({}) }))

import { attemptFromEvent, cardKeyOf, cardholderKeyOf, productOf } from "../attempt.js"

const card = { fingerprint: "fp_1", brand: "visa", last4: "4242" }

function failedEvent(over: Record<string, unknown> = {}): Stripe.Event {
  return {
    id: "evt_failed",
    type: "payment_intent.payment_failed",
    livemode: true,
    created: 1_796_000_000,
    data: {
      object: {
        id: "pi_1",
        customer: "cus_1",
        amount: 1200,
        currency: "usd",
        metadata: {},
        latest_charge: "ch_latest",
        last_payment_error: {
          code: "card_declined",
          decline_code: "generic_decline",
          charge: "ch_failed",
          payment_method: { card, billing_details: { name: "Dana Cohen" } },
        },
        ...over,
      },
    },
  } as unknown as Stripe.Event
}

function paidEvent(over: Record<string, unknown> = {}): Stripe.Event {
  return {
    id: "evt_paid",
    type: "payment_intent.succeeded",
    livemode: true,
    created: 1_796_000_100,
    data: { object: { id: "pi_2", customer: "cus_1", amount: 2900, currency: "usd", metadata: {}, latest_charge: "ch_paid", ...over } },
  } as unknown as Stripe.Event
}

const charge = (over: Record<string, unknown> = {}) =>
  ({ id: "ch_failed", outcome: { type: "issuer_declined", reason: "insufficient_funds" }, ...over }) as unknown as Stripe.Charge

describe("what was being bought", () => {
  it("is credits when the payment belongs to no invoice", () => {
    expect(productOf(null)).toBe("credits")
  })
  it("is a plan on a subscription's first invoice and an upgrade on a plan change", () => {
    expect(productOf({ billingReason: "subscription_create" })).toBe("plan")
    expect(productOf({ billingReason: "subscription_update" })).toBe("upgrade")
  })
  it("is nothing the customer started on a renewal or any other invoice", () => {
    expect(productOf({ billingReason: "subscription_cycle" })).toBeNull()
    expect(productOf({ billingReason: "manual" })).toBeNull()
    expect(productOf({ billingReason: null })).toBeNull()
  })
})

describe("a failed attempt", () => {
  it("the bank declined", () => {
    const attempt = attemptFromEvent(failedEvent(), charge(), null)
    expect(attempt).toMatchObject({
      eventId: "evt_failed",
      customerId: "cus_1",
      paymentIntentId: "pi_1",
      chargeId: "ch_failed",
      product: "credits",
      amountMinor: 1200,
      succeeded: false,
      refusedBy: "bank",
      failureCode: "card_declined",
      declineCode: "insufficient_funds",
      cardBrand: "visa",
      cardLast4: "4242",
    })
    expect(attempt?.cardKey).toBe(cardKeyOf("fp_1"))
    expect(attempt?.cardholderKey).toBe(cardholderKeyOf("Dana Cohen"))
  })

  it("refused by Stripe itself", () => {
    const attempt = attemptFromEvent(failedEvent(), charge({ outcome: { type: "blocked", reason: "highest_risk_level" } }), null)
    expect(attempt?.refusedBy).toBe("stripe")
    expect(attempt?.declineCode).toBe("highest_risk_level")
  })

  it("with no charge to read is refused by neither", () => {
    const attempt = attemptFromEvent(failedEvent(), null, null)
    expect(attempt?.refusedBy).toBe("other")
    expect(attempt?.chargeId).toBe("ch_failed")
    expect(attempt?.declineCode).toBe("generic_decline")
  })
})

describe("a paid attempt", () => {
  it("reads its card from the charge", () => {
    const paid = charge({ id: "ch_paid", outcome: { type: "authorized" }, payment_method_details: { card }, billing_details: { name: "Dana Cohen" } })
    const attempt = attemptFromEvent(paidEvent(), paid, { billingReason: "subscription_create" })
    expect(attempt).toMatchObject({ succeeded: true, refusedBy: null, product: "plan", chargeId: "ch_paid", cardLast4: "4242" })
    expect(attempt?.cardKey).toBe(cardKeyOf("fp_1"))
  })
})

describe("what is not an attempt", () => {
  it("a renewal", () => {
    expect(attemptFromEvent(failedEvent(), charge(), { billingReason: "subscription_cycle" })).toBeNull()
  })
  it("an auto-recharge the card on file made", () => {
    expect(attemptFromEvent(failedEvent({ metadata: { kind: "auto_recharge" } }), charge(), null)).toBeNull()
  })
  it("a payment of no customer", () => {
    expect(attemptFromEvent(failedEvent({ customer: null }), charge(), null)).toBeNull()
  })
  it("any other event", () => {
    const other = { ...failedEvent(), type: "invoice.paid" } as unknown as Stripe.Event
    expect(attemptFromEvent(other, charge(), null)).toBeNull()
  })
})

describe("the digests", () => {
  it("never carry the fingerprint or the name", () => {
    expect(cardKeyOf("fp_1")).not.toContain("fp_1")
    expect(cardholderKeyOf("Dana Cohen")).not.toMatch(/dana|cohen/i)
  })
  it("read one name the same whatever its case, accents or spacing", () => {
    expect(cardholderKeyOf("  DANA   cohen ")).toBe(cardholderKeyOf("Dana Cohen"))
    expect(cardholderKeyOf("José Núñez")).toBe(cardholderKeyOf("jose nunez"))
    expect(cardholderKeyOf("Dana Cohen")).not.toBe(cardholderKeyOf("Dana Levi"))
  })
  it("are nothing for nothing", () => {
    expect(cardKeyOf(null)).toBeNull()
    expect(cardholderKeyOf("  ")).toBeNull()
  })
  it("keep only four digits of a card", () => {
    const odd = failedEvent({ last_payment_error: { code: "card_declined", payment_method: { card: { ...card, last4: "42424242" } } } })
    expect(attemptFromEvent(odd, charge(), null)?.cardLast4).toBeNull()
  })
})
