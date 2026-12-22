import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryDb } from "../../../test/memory-tables.js"

/** A new customer's first month: who takes the coupon, decided on the server. */
const state = vi.hoisted(() => ({ db: { tables: {} } as MemoryDb, plans: { ok: true } as unknown, unread: false, fail: false }))
vi.mock("../../../lib/supabase.js", async () => {
  const { memorySupabase } = await import("../../../test/memory-tables.js")
  return {
    supabase: {
      from: (table: string) => {
        if (!state.fail) return memorySupabase(state.db).from(table)
        const chain: Record<string, unknown> = {}
        for (const step of ["select", "eq", "gt"]) chain[step] = () => chain
        chain.limit = async () => ({ data: null, error: { message: "timeout" } })
        return chain
      },
    },
  }
})
vi.mock("../plans.js", () => ({ readBillingPlans: async () => state.plans, firstMonthUnread: () => state.unread }))

import { firstMonthFor, firstMonthTerms, FirstMonthUnavailableError } from "../first-month.js"

const payment = (over: Record<string, unknown> = {}) => ({ id: "t", user_id: "u", type: "subscription", amount_usd: 47, ...over })

beforeEach(() => {
  state.fail = false
  state.unread = false
  state.db = { tables: { transactions: [] } }
  state.plans = { ok: true, plans: { data: [{ id: "starter", prices: { monthly: {} } }, { id: "pro", prices: { monthly: { amount: 59, currency: "USD", firstMonth: { amount: 47, couponId: "first_pro" } } } }] } }
})

describe("firstMonthFor", () => {
  it("is the plan's coupon for an account that never paid for a plan, billed monthly", async () => {
    expect(await firstMonthFor("u", "pro", "monthly")).toMatchObject({ couponId: "first_pro" })
    state.db.tables.transactions = [payment({ type: "topup" }), payment({ user_id: "other" })]
    expect(await firstMonthFor("u", "pro", "monthly")).toMatchObject({ couponId: "first_pro" })
  })
  it("says both prices beside the pay button: today's, and the one the plan renews at", async () => {
    const terms = (await firstMonthFor("u", "pro", "monthly"))?.terms
    expect(terms).toContain("You pay $47 today for your first month")
    expect(terms).toContain("renews automatically at $59 per month")
    expect(firstMonthTerms({ amount: 47.5, couponId: "c" }, { amount: 129, currency: "USD" })).toContain("$47.50 today")
  })
  it("with sales tax, the sentence states what the card is charged", () => {
    const terms = firstMonthTerms({ amount: 47, couponId: "c" }, { amount: 59, currency: "USD" }, { id: "txr_1", label: "VAT", percent: 18 })
    expect(terms).toContain("$55.46 (including 18% VAT) today")
    expect(terms).toContain("$69.62 (including 18% VAT) per month")
  })
  it("is none on yearly billing and on a plan without one", async () => {
    expect(await firstMonthFor("u", "pro", "yearly")).toBeNull()
    expect(await firstMonthFor("u", "starter", "monthly")).toBeNull()
  })
  it("sells nothing at the full price to a new customer while the offer cannot be read; anyone else goes on", async () => {
    state.unread = true
    for (const plans of [{ ok: false, code: "plan_prices_unavailable" }, { ok: true, plans: { data: [{ id: "pro", prices: { monthly: { amount: 59, currency: "USD" } } }] } }]) {
      state.plans = plans
      state.db.tables.transactions = []
      await expect(firstMonthFor("u", "pro", "monthly")).rejects.toBeInstanceOf(FirstMonthUnavailableError)
      state.db.tables.transactions = [payment()]
      expect(await firstMonthFor("u", "pro", "monthly")).toBeNull()
    }
  })
  it("never comes back: the first month itself, then cancelled, is a paid plan", async () => {
    state.db.tables.transactions = [payment()]
    expect(await firstMonthFor("u", "pro", "monthly")).toBeNull()
  })
  it("guesses nothing when the payments cannot be read", async () => {
    state.fail = true
    await expect(firstMonthFor("u", "pro", "monthly")).rejects.toThrow(/could not be read/)
  })
})
