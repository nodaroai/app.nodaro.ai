// @test-watches supabase/migrations/*.sql
import { describe, expect, it } from "vitest"
import { latestDefinition as latest } from "./migration-functions.js"
import { TOPUP_VALIDITY_DAYS } from "../topup-validity.js"

// What the platform states of a top-up grant's validity (TOPUP_VALIDITY_DAYS,
// the pricing page's facts) is what the database writes: every function that
// writes a top-up grant, as the database runs it (the migration that defines it
// last), sets its expiry this many days after the grant.

/** Every function that writes a top-up grant with an expiry (topup-validity-90-days.test.ts names the same). */
const GRANT_WRITERS = ["add_topup_credits", "grant_topup_credits_idempotent", "admin_adjust_credits"] as const

describe("the stated validity of credits bought separately", () => {
  it("is a whole number of days", () => {
    expect(Number.isInteger(TOPUP_VALIDITY_DAYS) && TOPUP_VALIDITY_DAYS > 0).toBe(true)
  })

  it.each(GRANT_WRITERS)("is the interval %s writes, as the database runs it", (name) => {
    const { file, sql } = latest(name)
    expect(sql, `${name} (last defined in ${file})`).toMatch(new RegExp(`interval '${TOPUP_VALIDITY_DAYS} days'`, "i"))
  })
})
