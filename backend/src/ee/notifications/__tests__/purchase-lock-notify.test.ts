import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  standby: false,
  cfg: { slackWebhookUrl: "https://hooks.slack.com/services/T/B/x", purchaseLockAlertsEnabled: true },
  sendSlack: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
  emails: {} as Record<string, string>,
}))

vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: (_column: string, id: string) => ({ maybeSingle: async () => ({ data: mocks.emails[id] ? { email: mocks.emails[id] } : null }) }),
      }),
    }),
  },
}))
vi.mock("../../../lib/config.js", () => ({ config: { PUBLIC_URL: "https://app.example.test/" } }))
vi.mock("../notify-config.js", () => ({ getNotifyConfig: async () => mocks.cfg }))
vi.mock("../slack-client.js", () => ({ sendSlack: mocks.sendSlack }))
vi.mock("../founder-notify.js", () => ({ isStandbySender: () => mocks.standby }))

import { linkedRefusalText, notifyLinkedPurchaseRefused, notifyPurchaseLock, purchaseLockText, type PurchaseLockAlert } from "../purchase-lock-notify.js"

/** The policy's sentence for the rule that locked, as a registered policy hands it over. */
const POLICY_SENTENCE = "the test rule matched"

const alert = (over: Partial<PurchaseLockAlert> = {}): PurchaseLockAlert => ({
  userId: "u1",
  reason: POLICY_SENTENCE,
  product: "plan",
  amountMinor: 1200,
  currency: "usd",
  succeeded: false,
  refusedBy: "bank",
  cardBrand: "amex",
  cardLast4: "0005",
  freezeSpending: false,
  effects: { sessionsClosed: 0, upgradeCancelled: false },
  sameNameAccounts: 0,
  ...over,
})

const posted = () => (mocks.sendSlack.mock.calls[0]![1] as { text: string }).text

beforeEach(() => {
  mocks.standby = false
  mocks.cfg = { slackWebhookUrl: "https://hooks.slack.com/services/T/B/x", purchaseLockAlertsEnabled: true }
  mocks.emails = { u1: "dana@example.com", u2: "locked@example.com" }
  mocks.sendSlack.mockClear()
})

describe("the lock message", () => {
  it("names the account, the policy's reason, what was being bought and the card's last four", () => {
    const text = purchaseLockText(alert(), "dana@example.com")
    expect(text.split("\n")[0]).toBe(`:lock: Purchase lock — dana@example.com: ${POLICY_SENTENCE}.`)
    expect(text).toContain("a plan for $12.00 with amex ••••0005; declined by the bank")
    expect(text).toContain("Purchases paused.")
    expect(text).toContain("https://app.example.test/admin/payment-checks")
  })

  it("gives no reason when the policy gave none", () => {
    const text = purchaseLockText(alert({ reason: null }), "dana@example.com")
    expect(text.split("\n")[0]).toBe(":lock: Purchase lock — dana@example.com.")
  })

  it("says what the lock did, and when the name is on other locked accounts", () => {
    const text = purchaseLockText(
      alert({ succeeded: true, refusedBy: null, freezeSpending: true, effects: { sessionsClosed: 2, upgradeCancelled: true }, sameNameAccounts: 2 }),
      "dana@example.com",
    )
    expect(text).toContain("the payment went through")
    expect(text).toContain("closed 2 open payment pages, cancelled a pending plan change, froze spending")
    expect(text).toContain("The same cardholder name is on 2 other locked accounts.")
  })

  it("names an attempt with no card, and a payment in another currency", () => {
    const text = purchaseLockText(alert({ cardLast4: null, cardBrand: null, currency: "eur", amountMinor: 990, product: "credits", refusedBy: null }), "dana@example.com")
    expect(text).toContain("Buying credits for 9.90 EUR with no card on record; failed.")
  })

  it("shows Slack's control characters literally, from the policy's sentence and the account alike", async () => {
    mocks.emails = { u1: "<!channel>@example.com" }
    expect(await notifyPurchaseLock(alert({ reason: "<!here> & <https://evil.example|click>", cardBrand: "<b>" }))).toBe(true)
    const text = posted()
    expect(text).toContain("&lt;!channel&gt;@example.com: &lt;!here&gt; &amp; &lt;https://evil.example|click&gt;.")
    expect(text).toContain("&lt;b&gt; ••••0005")
    expect(text).not.toMatch(/<!|<https/)
  })
})

describe("sending", () => {
  it("posts to the founders' webhook, with no link previews", async () => {
    expect(await notifyPurchaseLock(alert())).toBe(true)
    expect(mocks.sendSlack).toHaveBeenCalledTimes(1)
    expect(mocks.sendSlack.mock.calls[0]![0]).toBe("https://hooks.slack.com/services/T/B/x")
    expect(mocks.sendSlack.mock.calls[0]![1]).toMatchObject({ noUnfurl: true })
    expect(posted()).toContain(`dana@example.com: ${POLICY_SENTENCE}.`)
  })

  it("stays quiet when the admin turned the switch off", async () => {
    mocks.cfg = { ...mocks.cfg, purchaseLockAlertsEnabled: false }
    expect(await notifyPurchaseLock(alert())).toBe(false)
    expect(await notifyLinkedPurchaseRefused("u1", "u2", "test_link")).toBe(false)
    expect(mocks.sendSlack).not.toHaveBeenCalled()
  })

  it("stays quiet with no webhook, and on the standby install", async () => {
    mocks.cfg = { ...mocks.cfg, slackWebhookUrl: "" }
    expect(await notifyPurchaseLock(alert())).toBe(false)
    expect(await notifyLinkedPurchaseRefused("u1", "u2", "test_link")).toBe(false)
    mocks.cfg = { ...mocks.cfg, slackWebhookUrl: "https://hooks.slack.com/services/T/B/x" }
    mocks.standby = true
    expect(await notifyPurchaseLock(alert())).toBe(false)
    expect(mocks.sendSlack).not.toHaveBeenCalled()
  })

  it("never throws", async () => {
    mocks.sendSlack.mockRejectedValueOnce(new Error("slack is down"))
    await expect(notifyPurchaseLock(alert())).resolves.toBe(false)
    mocks.sendSlack.mockRejectedValueOnce(new Error("slack is down"))
    await expect(notifyLinkedPurchaseRefused("u1", "u2", "test_link")).resolves.toBe(false)
  })
})

describe("a linked account refused", () => {
  it("names both accounts, and not how the policy linked them", async () => {
    const text = linkedRefusalText("new@example.com", "locked@example.com", "test_link")
    expect(text).toContain("new@example.com tried to buy while linked to the locked account locked@example.com.")
    expect(text).not.toContain("test_link")
    expect(text).toContain("https://app.example.test/admin/payment-checks")
    expect(await notifyLinkedPurchaseRefused("u1", "u2", "test_link")).toBe(true)
    expect(posted()).toContain("dana@example.com tried to buy while linked to the locked account locked@example.com.")
    expect(posted()).not.toContain("test_link")
  })

  it("names an account it cannot find by its id", async () => {
    mocks.emails = {}
    expect(await notifyLinkedPurchaseRefused("u1", "u2", "test_link")).toBe(true)
    expect(posted()).toContain("u1 tried to buy while linked to the locked account u2.")
  })
})
