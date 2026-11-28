import { describe, it, expect, vi } from "vitest"
import type Stripe from "stripe"
import type { FastifyRequest } from "fastify"
import { deviceCategoryOf, gaVisitIdsOf, gaVisitMetadata } from "../visit-ids.js"
import { checkoutVisitMetadata } from "../checkout-visit.js"
import { purchaseOfStripeEvent, type PurchaseFacts } from "../purchase-event.js"
import { missingVisit, paymentTimestampMicros, purchasePayload } from "../report-purchase.js"

const USER = "8a1f3c2e-0b4d-4e6f-9a7b-1c2d3e4f5a6b"
const CLIENT = "1234567890.1700000000"
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15"
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/120 Safari/537.36"
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"

function facts(overrides: Partial<PurchaseFacts> = {}): PurchaseFacts {
  return {
    transactionId: "pi_1",
    amountMinor: 2500,
    currency: "USD",
    item: { id: "price_pack", name: "Credit pack", category: "credit_pack" },
    userId: USER,
    gaClientId: CLIENT,
    gaSessionId: "1700000500",
    country: null,
    device: null,
    occurredAtMs: null,
    ...overrides,
  }
}

function request(headers: Record<string, string>): { req: FastifyRequest; warn: ReturnType<typeof vi.fn> } {
  const warn = vi.fn()
  return { req: { headers, log: { warn } } as unknown as FastifyRequest, warn }
}

describe("deviceCategoryOf", () => {
  it("files phones, tablets and computers as GA4 does", () => {
    expect(deviceCategoryOf(IPHONE)).toBe("mobile")
    expect(deviceCategoryOf(ANDROID_PHONE)).toBe("mobile")
    expect(deviceCategoryOf(IPAD)).toBe("tablet")
    expect(deviceCategoryOf(ANDROID_TABLET)).toBe("tablet")
    expect(deviceCategoryOf(WINDOWS)).toBe("desktop")
  })

  it("says nothing without a browser's User-Agent", () => {
    expect(deviceCategoryOf(undefined)).toBeNull()
    expect(deviceCategoryOf("")).toBeNull()
    expect(deviceCategoryOf("curl/8.4.0")).toBeNull()
  })
})

describe("the visit's country and device on the payment", () => {
  it("round-trip through Stripe metadata", () => {
    const metadata = gaVisitMetadata({ gaClientId: CLIENT, country: "il", device: "mobile" })
    expect(metadata).toEqual({ ga_client_id: CLIENT, ga_country: "IL", ga_device: "mobile" })
    expect(gaVisitIdsOf(metadata)).toMatchObject({ clientId: CLIENT, country: "IL", device: "mobile" })
  })

  it("drop a value that is not a country or a device", () => {
    expect(gaVisitMetadata({ country: "XX" })).toEqual({})
    expect(gaVisitMetadata({ country: "T1" })).toEqual({})
    expect(gaVisitIdsOf({ ga_country: "Israel", ga_device: "fridge" })).toMatchObject({ country: null, device: null })
  })
})

describe("checkoutVisitMetadata", () => {
  it("takes the country from the edge and the device from the browser", () => {
    const { req, warn } = request({ "cf-ipcountry": "IL", "user-agent": IPHONE })
    expect(checkoutVisitMetadata(req, { gaClientId: CLIENT, gaSessionId: "1700000500" }, "checkout")).toEqual({
      ga_client_id: CLIENT,
      ga_session_id: "1700000500",
      ga_country: "IL",
      ga_device: "mobile",
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it("still opens a checkout without the ids, and says where it came from", () => {
    const { req, warn } = request({ origin: "https://nodaro.ai", "user-agent": WINDOWS })
    expect(checkoutVisitMetadata(req, {}, "checkout")).toEqual({ ga_device: "desktop" })
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ where: "checkout", origin: "https://nodaro.ai" }), expect.stringContaining("Unassigned"))
  })
})

describe("the purchase reaches GA4 where and when it happened", () => {
  it("carries the payment's time, country and device", () => {
    const now = 1_800_000_000_000
    const payload = purchasePayload(facts({ country: "IL", device: "mobile", occurredAtMs: now - 60_000 }), now)
    expect(payload).toMatchObject({
      timestamp_micros: (now - 60_000) * 1000,
      user_location: { country_id: "IL" },
      device: { category: "mobile" },
    })
  })

  it("leaves them out when unknown", () => {
    const payload = purchasePayload(facts())
    expect(payload).not.toHaveProperty("timestamp_micros")
    expect(payload).not.toHaveProperty("user_location")
    expect(payload).not.toHaveProperty("device")
  })

  it("never stamps a time GA4 would refuse", () => {
    const now = 1_800_000_000_000
    expect(paymentTimestampMicros(now - 2 * 60 * 60 * 1000, now)).toBe((now - 2 * 60 * 60 * 1000) * 1000)
    expect(paymentTimestampMicros(now - 80 * 60 * 60 * 1000, now)).toBeNull()
    expect(paymentTimestampMicros(now + 1000, now)).toBeNull()
    expect(paymentTimestampMicros(null, now)).toBeNull()
  })

  it("reads the payment's time from the Stripe event", () => {
    const event = {
      id: "evt_1",
      type: "checkout.session.completed",
      livemode: true,
      created: 1_800_000_000,
      data: {
        object: {
          id: "cs_1", mode: "payment", payment_status: "paid", payment_intent: "pi_1", amount_total: 2500, currency: "usd",
          metadata: { userId: USER, topupPriceId: "price_pack", ga_client_id: CLIENT, ga_country: "DE", ga_device: "desktop" },
        },
      },
    } as unknown as Stripe.Event
    expect(purchaseOfStripeEvent(event)).toMatchObject({ occurredAtMs: 1_800_000_000_000, country: "DE", device: "desktop" })
  })

  it("a renewal keeps no country or device of the original visit", () => {
    const event = {
      id: "evt_2",
      type: "invoice.paid",
      livemode: true,
      data: {
        object: {
          id: "in_1", amount_paid: 2900, currency: "usd", billing_reason: "subscription_cycle",
          parent: { subscription_details: { subscription: "sub_1", metadata: { userId: USER, ga_client_id: CLIENT, ga_country: "DE", ga_device: "desktop" } } },
        },
      },
    } as unknown as Stripe.Event
    expect(purchaseOfStripeEvent(event)).toMatchObject({ country: null, device: null })
  })
})

describe("missingVisit", () => {
  it("is a browser purchase that came without its visit", () => {
    expect(missingVisit(facts({ gaClientId: null }))).toBe(true)
    expect(missingVisit(facts({ gaClientId: null, item: { id: "subscription", name: "Subscription", category: "subscription", variant: "subscription_create" } }))).toBe(true)
  })

  it("is never a renewal, a plan change or an auto-recharge", () => {
    expect(missingVisit(facts())).toBe(false)
    expect(missingVisit(facts({ gaClientId: null, item: { id: "subscription", name: "Subscription", category: "subscription", variant: "subscription_cycle" } }))).toBe(false)
    expect(missingVisit(facts({ gaClientId: null, item: { id: "auto-recharge", name: "Credit auto-recharge", category: "auto_recharge" } }))).toBe(false)
  })
})
