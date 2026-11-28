import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("@/ee/notifications/signup-product.js", () => ({ signupProductsFor: vi.fn() }))

import { parseArgs, stepsOf } from "../backfill-journey.js"

const PROFILE = { id: "u1", created_at: "2026-01-01T10:00:00Z" }

describe("stepsOf", () => {
  it("an account with no ledger rows only signed up", () => {
    expect(stepsOf(PROFILE, "app", [])).toEqual([
      { user_id: "u1", name: "signup", at: PROFILE.created_at, props: { backfilled: true, site: "app" }, once_key: "signup:u1" },
    ])
  })

  it("reads the welcome credits and every purchase from the ledger, once each", () => {
    const rows = stepsOf(PROFILE, null, [
      { id: "t1", user_id: "u1", source: "signup_grant", created_at: "2026-01-01T10:01:00Z" },
      { id: "t2", user_id: "u1", source: "topup", created_at: "2026-01-02T10:00:00Z" },
      { id: "t3", user_id: "u1", source: "subscription_created", created_at: "2026-01-03T10:00:00Z" },
      { id: "t4", user_id: "u1", source: "admin_adjustment", created_at: "2026-01-04T10:00:00Z" },
    ])
    expect(rows.map((r) => [r.name, r.once_key])).toEqual([
      ["signup", "signup:u1"],
      ["credits_claimed", "credits_claimed:u1"],
      ["paid", "paid:ledger:t2"],
      ["paid", "paid:ledger:t3"],
    ])
    expect(rows.every((r) => r.props.backfilled === true)).toBe(true)
  })
})

describe("stepsOf from the moment the journey started", () => {
  it("leaves the ledger rows the live code records alone", () => {
    const rows = stepsOf(PROFILE, null, [
      { id: "t1", user_id: "u1", source: "topup", created_at: "2026-01-02T10:00:00Z" },
      { id: "t2", user_id: "u1", source: "topup", created_at: "2026-02-02T10:00:00Z" },
    ], "2026-02-01T00:00:00Z")
    expect(rows.map((r) => r.once_key)).toEqual(["signup:u1", "paid:ledger:t1"])
  })
})

describe("parseArgs", () => {
  it("is a dry run unless --apply", () => {
    expect(parseArgs([])).toEqual({ apply: false, limit: null })
    expect(parseArgs(["--apply", "--limit", "50"])).toEqual({ apply: true, limit: 50 })
    expect(parseArgs(["--limit", "x"])).toEqual({ apply: false, limit: null })
  })
})
