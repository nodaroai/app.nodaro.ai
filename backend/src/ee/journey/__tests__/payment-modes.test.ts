import { beforeEach, describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import type { PaymentRow } from "../dashboard-reads.js"
import { livenessOf, liveSetOf } from "../payment-liveness.js"
import { moneyIn } from "../profit.js"
import { __clearPaymentModes, keyMode, MAX_LOOKUPS, modeOfRefusal, readPaymentModes } from "../payment-modes.js"

const missing = (mode: string) =>
  Object.assign(new Error(`No such payment_intent: 'pi_x'; a similar object exists in ${mode} mode, but a ${mode === "test" ? "live" : "test"} mode key was used to make this request.`), {
    code: "resource_missing",
  })

const row = (id: string, over: Partial<PaymentRow> = {}): PaymentRow =>
  ({ id: `t-${id}`, stripe_transaction_id: id, type: "topup", amount_usd: "20", credits_granted: 100, tier: null, status: "completed", created_at: "2026-11-10T10:00:00Z", receipt_url: null, ...over }) as PaymentRow

const retrieve = vi.fn<(id: string) => Promise<unknown>>()
const stripe = { paymentIntents: { retrieve }, invoices: { retrieve }, charges: { retrieve }, refunds: { retrieve } } as unknown as Stripe
const NONE = liveSetOf([], null)
const KEY = "sk_live_x"

beforeEach(() => {
  __clearPaymentModes()
  retrieve.mockReset()
})

describe("keyMode and modeOfRefusal", () => {
  it("read a key's mode, and a refusal's", () => {
    expect([keyMode("sk_live_a"), keyMode("rk_live_a"), keyMode("sk_test_a"), keyMode(""), keyMode(undefined)]).toEqual([true, true, false, null, null])
    expect(modeOfRefusal(missing("test"))).toBe(false)
    expect(modeOfRefusal(missing("live"))).toBe(true)
    expect(modeOfRefusal(Object.assign(new Error("No such payment_intent"), { code: "resource_missing" }))).toBeNull()
    expect(modeOfRefusal(new Error("timeout, similar object exists in test mode"))).toBeNull()
  })
})

describe("readPaymentModes", () => {
  it("tells a test payment from a real one, and the test one is no revenue", async () => {
    retrieve.mockImplementation(async (id) => {
      if (id === "pi_staff") throw missing("test")
      return { id }
    })
    const payments = [row("pi_real"), row("pi_staff"), row("re_staff", { type: "refund" })]
    retrieve.mockImplementation(async (id) => {
      if (id.endsWith("staff")) throw missing("test")
      return { id }
    })
    const live = { ...NONE, modes: await readPaymentModes(payments, NONE, KEY, () => stripe) }
    expect(payments.map((p) => livenessOf(p, live))).toEqual(["live", "test", "test"])
    expect(moneyIn(payments, live, { from: null, to: "2026-12-01T00:00:00Z" })).toEqual({ revenue: 20, revenueUnverified: 0, refunds: 0, testPaymentsExcluded: 2 })
  })

  it("a row written by hand as a test is no payment, and is not asked about", async () => {
    const modes = await readPaymentModes([row("test_1")], NONE, KEY, () => stripe)
    expect(modes.size).toBe(0)
    expect(retrieve).not.toHaveBeenCalled()
    expect(livenessOf(row("test_1"), NONE)).toBe("test")
  })

  it("under a test key an object it finds is test, and one in live mode is live", async () => {
    retrieve.mockImplementation(async (id) => {
      if (id === "in_live") throw missing("live")
      return { id }
    })
    const modes = await readPaymentModes([row("in_live"), row("pi_test")], NONE, "sk_test_x", () => stripe)
    expect([...modes]).toEqual([
      ["in_live", true],
      ["pi_test", false],
    ])
  })

  it("asks once per payment, and never about one already known", async () => {
    retrieve.mockResolvedValue({})
    const known = liveSetOf([{ once_key: "paid:pi_step", props: {} } as never], null)
    const payments = [row("pi_step"), row("cs_test_a"), row("pi_new"), row("du_dispute", { type: "refund" })]
    await readPaymentModes(payments, known, KEY, () => stripe)
    const again = await readPaymentModes(payments, known, KEY, () => stripe)
    expect(retrieve.mock.calls.map((c) => c[0])).toEqual(["pi_new"])
    expect(again.get("pi_new")).toBe(true)
  })

  it("asks once when several parts of the dashboard ask at the same time", async () => {
    retrieve.mockImplementation(() => new Promise((done) => setTimeout(() => done({}), 5)))
    const payments = [row("pi_a"), row("pi_b")]
    const all = await Promise.all([1, 2, 3].map(() => readPaymentModes(payments, NONE, KEY, () => stripe)))
    expect(retrieve).toHaveBeenCalledTimes(2)
    expect(all.every((m) => m.size === 2)).toBe(true)
  })

  it("leaves a payment unverified when Stripe does not say, keeps nothing, and stops after a batch with no answer", async () => {
    retrieve.mockRejectedValue(new Error("connect timeout"))
    const payments = Array.from({ length: 30 }, (_, i) => row(`pi_${i}`))
    expect((await readPaymentModes(payments, NONE, KEY, () => stripe)).size).toBe(0)
    expect(retrieve).toHaveBeenCalledTimes(8)
    expect(livenessOf(payments[0]!, NONE)).toBe("unverified")
  })

  it("is bounded, and asks nothing without a key", async () => {
    retrieve.mockResolvedValue({})
    const payments = Array.from({ length: 100 }, (_, i) => row(`pi_${i}`))
    await readPaymentModes(payments, NONE, KEY, () => stripe)
    expect(retrieve).toHaveBeenCalledTimes(MAX_LOOKUPS)
    __clearPaymentModes()
    retrieve.mockClear()
    const stripeOf = vi.fn()
    await readPaymentModes(payments, NONE, "", stripeOf as never)
    expect(stripeOf).not.toHaveBeenCalled()
  })
})
