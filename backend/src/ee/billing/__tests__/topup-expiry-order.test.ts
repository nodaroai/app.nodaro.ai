// @test-watches supabase/migrations/*.sql
import { describe, it, expect } from "vitest"
import { definitionsIn, latestDefinition, migrationFiles, readMigration } from "./migration-functions.js"

// The expiry sweep counts what was spent against the grants that expire
// soonest (migration 908): with grants of 90 days, 12 months and none (a
// creator's earnings), counting against the oldest would expire a newer
// short grant the customer spent as much as. The rules of migration 314's
// header hold for the replaced function. supabase/tests/topup-expiry-soonest-first
// .behavior.sql proves the behavior on a real database.

const MIGRATION_908 = migrationFiles.find((f) => f.startsWith("908_"))!

describe("the expiry sweep counts spending against what expires soonest (migration 908)", () => {
  it("expire_topup_credits, as the database runs it, orders the grants by expiry, then grant date", () => {
    const { file, sql } = latestDefinition("expire_topup_credits")
    expect(file).toBe(MIGRATION_908)
    expect(sql).toMatch(/ORDER BY expires_at ASC, granted_at ASC, id ASC/)
    expect(sql).toContain("FOR UPDATE")
  })

  it("keeps 314's rules: its search_path, its revokes, and it never touches the payg tier or the purchase ledger", () => {
    const sql = readMigration(MIGRATION_908)
    const [body] = definitionsIn(sql, "expire_topup_credits")
    expect(body!.split("$$")[0]).toContain("SET search_path = public")
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION expire_topup_credits(UUID) FROM PUBLIC")
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION expire_topup_credits(UUID) FROM authenticated, anon")
    expect(body).not.toContain("lifetime_topup_credits")
    expect(body).not.toMatch(/INSERT INTO transactions|UPDATE transactions/)
  })

  it("is 314's body with only its order changed, and writes no grant's date or amount", () => {
    const [before] = definitionsIn(readMigration(migrationFiles.find((f) => f.startsWith("314_"))!), "expire_topup_credits")
    const [now] = definitionsIn(readMigration(MIGRATION_908), "expire_topup_credits")
    const code = (s: string) => s.replace(/--[^\n]*/g, "").replace(/\s+/g, " ")
    expect(code(now!).replace("ORDER BY expires_at ASC, granted_at ASC, id ASC", "ORDER BY granted_at ASC, id ASC")).toBe(code(before!))
    const outside = readMigration(MIGRATION_908).replace(now!, "")
    expect(outside).not.toMatch(/UPDATE\s+(?:public\.)?topup_grants|DELETE\s+FROM\s+(?:public\.)?topup_grants/i)
  })
})
