import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyReply } from "fastify"

const mocks = vi.hoisted(() => ({ notifyLinkedPurchaseRefused: vi.fn(async (..._args: unknown[]) => true) }))

vi.mock("../../../../lib/supabase.js", async () => (await import("./harness.js")).supabaseModule())
vi.mock("../../../../lib/config.js", () => ({ config: { STRIPE_SECRET_KEY: "sk_live_x", SUPABASE_SERVICE_ROLE_KEY: "k" } }))
vi.mock("../../../notifications/purchase-lock-notify.js", () => ({ notifyLinkedPurchaseRefused: mocks.notifyLinkedPurchaseRefused }))
vi.mock("../../../lib/account-blocking.js", () => ({ blockRefusal: async () => null }))

import { BUYER, ENV, NOW, OTHER, TEST_LINK, db, dropFakePolicy, resetDb, rows, signal, storedLock, useFakePolicy } from "./harness.js"
import { PURCHASE_LOCKED_BODY, refuseLockedPurchase } from "../gate.js"
import { ACCOUNT_LOCKED } from "../rules.js"

function reply() {
  const sent = { status: 0, body: null as unknown }
  const r = {
    status(code: number) {
      sent.status = code
      return r
    },
    send(body: unknown) {
      sent.body = body
      return r
    },
  }
  return { reply: r as unknown as FastifyReply, sent }
}

/** The refusal is recorded off the request path: let it land. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 10))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  resetDb()
  useFakePolicy()
  vi.stubEnv("RUNTIME_ENV", ENV)
  mocks.notifyLinkedPurchaseRefused.mockClear()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  dropFakePolicy()
  vi.useRealTimers()
})

describe("a request to buy", () => {
  it("goes on when nobody is locked", async () => {
    const { reply: r, sent } = reply()
    expect(await refuseLockedPurchase(BUYER, "plan", r)).toBe(false)
    expect(sent.status).toBe(0)
    await settled()
    expect(rows("payment_checks")).toHaveLength(0)
  })

  it("from a locked account is refused, kept for the admin, and says nothing of why", async () => {
    db.tables.purchase_locks = [storedLock({ id: "mine" })]
    const { reply: r, sent } = reply()
    expect(await refuseLockedPurchase(BUYER, "credits", r)).toBe(true)
    expect(sent).toEqual({ status: 403, body: PURCHASE_LOCKED_BODY })
    expect(JSON.stringify(sent.body)).not.toMatch(/card|stripe|fraud|device|network|rule/i)
    await settled()
    expect(rows("payment_checks")).toHaveLength(1)
    expect(rows("payment_checks")[0]).toMatchObject({
      user_id: BUYER,
      kind: "request",
      product: "credits",
      outcome: "refused",
      lock_id: "mine",
      livemode: true,
      steps: [{ question: ACCOUNT_LOCKED, answer: true }],
    })
    expect(mocks.notifyLinkedPurchaseRefused).not.toHaveBeenCalled()
  })

  it("from an account the policy links to a locked one is refused, and the founders hear of it once", async () => {
    db.tables.purchase_locks = [storedLock({ id: "theirs", user_id: OTHER })]
    db.tables.signup_signals = [signal(BUYER, { browser_key: "b1" }), signal(OTHER, { browser_key: "b1" })]
    for (let i = 0; i < 3; i++) {
      const { reply: r, sent } = reply()
      expect(await refuseLockedPurchase(BUYER, "plan", r)).toBe(true)
      expect(sent).toEqual({ status: 403, body: PURCHASE_LOCKED_BODY })
      await settled()
    }
    expect(rows("payment_checks")[0]).toMatchObject({ user_id: BUYER, kind: "request", lock_id: "theirs" })
    expect(mocks.notifyLinkedPurchaseRefused).toHaveBeenCalledTimes(1)
    expect(mocks.notifyLinkedPurchaseRefused).toHaveBeenCalledWith(BUYER, OTHER, TEST_LINK)
  })

  it("from an account sharing a sign-up with a locked one goes on while no policy is registered", async () => {
    dropFakePolicy()
    db.tables.purchase_locks = [storedLock({ id: "theirs", user_id: OTHER })]
    db.tables.signup_signals = [signal(BUYER, { browser_key: "b1" }), signal(OTHER, { browser_key: "b1" })]
    expect(await refuseLockedPurchase(BUYER, "plan", reply().reply)).toBe(false)
  })

  it("asked again within ten minutes writes no second row", async () => {
    db.tables.purchase_locks = [storedLock({ id: "mine" })]
    for (let i = 0; i < 4; i++) {
      await refuseLockedPurchase(BUYER, "plan", reply().reply)
      await settled()
    }
    expect(rows("payment_checks")).toHaveLength(1)
  })

  it("asked again after ten minutes writes another row", async () => {
    db.tables.purchase_locks = [storedLock({ id: "mine" })]
    await refuseLockedPurchase(BUYER, "plan", reply().reply)
    await settled()
    vi.setSystemTime(new Date(NOW.getTime() + 11 * 60_000))
    await refuseLockedPurchase(BUYER, "plan", reply().reply)
    await settled()
    expect(rows("payment_checks")).toHaveLength(2)
  })

  it("to open the billing portal is refused the same way, and kept with no product", async () => {
    db.tables.purchase_locks = [storedLock({ id: "mine" })]
    const { reply: r, sent } = reply()
    expect(await refuseLockedPurchase(BUYER, null, r)).toBe(true)
    expect(sent).toEqual({ status: 403, body: PURCHASE_LOCKED_BODY })
    await settled()
    expect(rows("payment_checks")[0]).toMatchObject({ kind: "request", product: null, outcome: "refused", lock_id: "mine" })
  })

  it("goes on when the lock cannot be read", async () => {
    db.failReads = new Set(["purchase_locks"])
    const { reply: r, sent } = reply()
    expect(await refuseLockedPurchase(BUYER, "plan", r)).toBe(false)
    expect(sent.status).toBe(0)
  })

  it("is refused even when the refusal cannot be kept", async () => {
    db.tables.purchase_locks = [storedLock({ id: "mine" })]
    db.failReads = new Set(["payment_checks"])
    const { reply: r, sent } = reply()
    expect(await refuseLockedPurchase(BUYER, "plan", r)).toBe(true)
    expect(sent.status).toBe(403)
    await settled()
    expect(rows("payment_checks")).toHaveLength(0)
  })
})
