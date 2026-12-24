import { describe, expect, it, vi } from "vitest"
import { canIssueSignupGrant, signupMonth } from "../signup-credit-budget.js"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("../stripe-config.js", () => ({ TIER_CREDITS: { free: 300 } }))

describe("signup credit budget", () => {
  it.each([
    ["2026-12-31T21:59:59Z", "2026-12-01"],
    ["2026-12-31T22:00:00Z", "2027-01-01"],
    ["2026-06-30T20:59:59Z", "2026-06-01"],
    ["2026-06-30T21:00:00Z", "2026-07-01"],
  ])("uses Israel midnight at %s", (instant, start) => {
    expect(signupMonth(new Date(instant))).toBe(start)
  })

  it("requires a whole grant and a known counter", () => {
    const budget = { monthStart: "2026-12-01", issued: 600, grant: 300 }
    expect(canIssueSignupGrant(900, budget)).toBe(true)
    expect(canIssueSignupGrant(899, budget)).toBe(false)
    expect(canIssueSignupGrant(0, { ...budget, issued: 0 })).toBe(false)
    expect(canIssueSignupGrant(1000, null)).toBe(false)
  })
})
