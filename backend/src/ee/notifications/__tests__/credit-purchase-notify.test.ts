import { describe, it, expect, vi, beforeEach } from "vitest"
import type Stripe from "stripe"

const profile = vi.hoisted(() => ({ row: { email: "buyer@example.com", role: "user" } as Record<string, unknown> }))
vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["from", "select", "eq", "order", "limit"]) chain[m] = vi.fn(() => chain)
  chain.maybeSingle = vi.fn(async () => ({ data: profile.row, error: null }))
  return { supabase: chain }
})
vi.mock("@/ee/notifications/notify-config.js", () => ({ getNotifyConfig: vi.fn() }))
vi.mock("@/ee/notifications/slack-client.js", () => ({ sendSlack: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/ee/notifications/journey-source.js", () => ({ sourceLineFor: vi.fn(async () => "Source: Paid search · google") }))
vi.mock("@/lib/config.js", () => ({ config: { PUBLIC_URL: "https://app.nodaro.ai" } }))

import { notifyCreditPurchaseNow } from "../credit-purchase-notify.js"
import { getNotifyConfig } from "../notify-config.js"
import { sendSlack } from "../slack-client.js"

const USER = "8a1f3c2e-0b4d-4e6f-9a7b-1c2d3e4f5a6b"
const CONFIG = {
  digestEnabled: true,
  digestHour: 8,
  milestonesEnabled: true,
  everySignupEnabled: false,
  welcomeOfferEnabled: false,
  creditsDigestEnabled: true,
  creditPurchasesEnabled: true,
  autoRechargeAlertsEnabled: true,
  purchaseLockAlertsEnabled: true,
  weeklySummaryEnabled: true,
  weeklySummaryLanguage: "he" as const,
  slackWebhookUrl: "https://hooks.slack.com/services/T0/B0/secret",
}
const once = { claimOnce: vi.fn(async () => true) }

function packEvent(livemode = true): Stripe.Event {
  return {
    id: "evt_1",
    type: "checkout.session.completed",
    livemode,
    data: { object: { id: "cs_1", mode: "payment", payment_status: "paid", payment_intent: "pi_1", amount_total: 2500, currency: "usd", metadata: { userId: USER, topupPriceId: "price_pack" } } },
  } as unknown as Stripe.Event
}

function autoRechargeEvent(): Stripe.Event {
  return {
    id: "evt_2",
    type: "payment_intent.succeeded",
    livemode: true,
    data: { object: { id: "pi_auto", amount_received: 1000, currency: "usd", metadata: { kind: "auto_recharge", userId: USER } } },
  } as unknown as Stripe.Event
}

function lastMessage(): { text: string; blocks: Array<Record<string, unknown>> } {
  return vi.mocked(sendSlack).mock.calls[0]?.[1] as { text: string; blocks: Array<Record<string, unknown>> }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getNotifyConfig).mockResolvedValue({ ...CONFIG })
  once.claimOnce.mockResolvedValue(true)
  profile.row = { email: "buyer@example.com", role: "user" }
})

describe("notifyCreditPurchaseNow", () => {
  it("posts a credit pack with its amount, where the buyer came from, and the treasure picture", async () => {
    await expect(notifyCreditPurchaseNow(packEvent(), once)).resolves.toBe(true)
    const msg = lastMessage()
    expect(msg.text).toBe(":moneybag: Credits purchased — buyer@example.com: $25.00 (credit pack)")
    expect((msg.blocks[0]?.text as { text: string }).text).toContain("Source: Paid search")
    expect(String(msg.blocks[1]?.image_url)).toBe("https://app.nodaro.ai/notifications/credits-purchased.jpg")
  })

  it("marks an auto-recharge as one, with its own picture", async () => {
    await notifyCreditPurchaseNow(autoRechargeEvent(), once)
    const msg = lastMessage()
    expect(msg.text).toBe(":battery: Auto-recharge — buyer@example.com: $10.00 (auto-recharge)")
    expect(String(msg.blocks[1]?.image_url)).toMatch(/auto-recharge\.jpg$/)
  })

  it("leaves auto-recharges out when that switch is off, and keeps the purchases", async () => {
    vi.mocked(getNotifyConfig).mockResolvedValue({ ...CONFIG, autoRechargeAlertsEnabled: false })
    await expect(notifyCreditPurchaseNow(autoRechargeEvent(), once)).resolves.toBe(false)
    await expect(notifyCreditPurchaseNow(packEvent(), once)).resolves.toBe(true)
  })

  it("posts nothing with the purchases switch off, no webhook, a test payment, or a staff account", async () => {
    vi.mocked(getNotifyConfig).mockResolvedValue({ ...CONFIG, creditPurchasesEnabled: false })
    await expect(notifyCreditPurchaseNow(packEvent(), once)).resolves.toBe(false)
    vi.mocked(getNotifyConfig).mockResolvedValue({ ...CONFIG, slackWebhookUrl: "" })
    await expect(notifyCreditPurchaseNow(packEvent(), once)).resolves.toBe(false)
    vi.mocked(getNotifyConfig).mockResolvedValue({ ...CONFIG })
    await expect(notifyCreditPurchaseNow(packEvent(false), once)).resolves.toBe(false)
    profile.row = { email: "someone@nodaro.ai", role: "user" }
    await expect(notifyCreditPurchaseNow(packEvent(), once)).resolves.toBe(false)
    expect(sendSlack).not.toHaveBeenCalled()
  })

  it("posts a payment once, however often Stripe sends it", async () => {
    once.claimOnce.mockResolvedValue(false)
    await expect(notifyCreditPurchaseNow(packEvent(), once)).resolves.toBe(false)
    expect(sendSlack).not.toHaveBeenCalled()
  })

  it("is not a credit purchase for a subscription invoice", async () => {
    const invoice = {
      id: "evt_3",
      type: "invoice.paid",
      livemode: true,
      data: { object: { id: "in_1", amount_paid: 2900, currency: "usd", billing_reason: "subscription_create", parent: { subscription_details: { metadata: { userId: USER } } } } },
    } as unknown as Stripe.Event
    await expect(notifyCreditPurchaseNow(invoice, once)).resolves.toBe(false)
  })
})
