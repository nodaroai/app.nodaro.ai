import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryDb } from "../../../test/memory-tables.js"

/** A new customer's first month: who takes the coupon, decided on the server. */
const state = vi.hoisted(() => ({ db: { tables: {} } as MemoryDb, plans: { ok: true } as unknown, fail: false }))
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
vi.mock("../plans.js", () => ({ readBillingPlans: async () => state.plans }))

import { firstMonthCouponFor } from "../first-month.js"

const payment = (over: Record<string, unknown> = {}) => ({ id: "t", user_id: "u", type: "subscription", amount_usd: 47, ...over })

beforeEach(() => {
  state.fail = false
  state.db = { tables: { transactions: [] } }
  state.plans = { ok: true, plans: { data: [{ id: "starter", prices: { monthly: {} } }, { id: "pro", prices: { monthly: { firstMonth: { amount: 47, couponId: "first_pro" } } } }] } }
})

describe("firstMonthCouponFor", () => {
  it("is the plan's coupon for an account that never paid for a plan, billed monthly", async () => {
    expect(await firstMonthCouponFor("u", "pro", "monthly")).toBe("first_pro")
    state.db.tables.transactions = [payment({ type: "topup" }), payment({ user_id: "other" })]
    expect(await firstMonthCouponFor("u", "pro", "monthly")).toBe("first_pro")
  })
  it("is none on yearly billing, on a plan without one, and while the plans cannot be read", async () => {
    expect(await firstMonthCouponFor("u", "pro", "yearly")).toBeNull()
    expect(await firstMonthCouponFor("u", "starter", "monthly")).toBeNull()
    state.plans = { ok: false, code: "plan_prices_unavailable" }
    expect(await firstMonthCouponFor("u", "pro", "monthly")).toBeNull()
  })
  it("never comes back: the first month itself, then cancelled, is a paid plan", async () => {
    state.db.tables.transactions = [payment()]
    expect(await firstMonthCouponFor("u", "pro", "monthly")).toBeNull()
  })
  it("guesses nothing when the payments cannot be read", async () => {
    state.fail = true
    await expect(firstMonthCouponFor("u", "pro", "monthly")).rejects.toThrow(/could not be read/)
  })
})
