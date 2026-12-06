// @test-watches supabase/migrations/*.sql
import { describe, it, expect } from "vitest"
import { definitionsIn, latestDefinition as latest, migrationFiles as files, readMigration as read } from "./migration-functions.js"

// Credits bought separately (top-up credits) are valid for 90 days from
// migration 906 on, and credits already bought keep the date they were given.
// A grant's expiry is written on the grant when it is made
// (topup_grants.expires_at, migration 314), so the rule lives in the
// functions that write a grant: whichever migration defines each one LAST
// is what the database runs. supabase/tests/topup-validity-90-days.behavior.sql
// proves the same on a real database. (A creator's earnings are grants with no
// expiry date, written by migration 907's trigger: topup-earnings-grants.test.ts.)

/** Every function that writes a top-up grant with an expiry: purchases, carryover into top-up (and the refund's fallback), an admin's grant. */
const GRANT_WRITERS = ["add_topup_credits", "grant_topup_credits_idempotent", "admin_adjust_credits"] as const

const MIGRATION_906 = files.find((f) => f.startsWith("906_"))!

describe("credits bought separately are valid for 90 days (migration 906)", () => {
  it.each(GRANT_WRITERS)("%s, as the database runs it, writes a 90-day expiry and never 12 months", (name) => {
    const { file, sql } = latest(name)
    expect(sql, `${name} (last defined in ${file})`).toMatch(/INSERT INTO (?:public\.)?topup_grants/)
    expect(sql, `${name} (last defined in ${file})`).toMatch(/interval '90 days'/i)
    expect(sql, `${name} (last defined in ${file})`).not.toMatch(/12 months|1 year|365 days/i)
  })

  it("no grant-writing function anywhere writes 12 months in a migration after 906", () => {
    for (const file of files.filter((f) => f > MIGRATION_906)) {
      for (const name of GRANT_WRITERS) {
        for (const def of definitionsIn(read(file), name)) expect(def, `${name} in ${file}`).not.toMatch(/12 months/i)
      }
    }
  })

  it("credits already bought keep their date: 906 reads, updates and deletes no existing grant, and leaves the sweep as it is", () => {
    const sql = read(MIGRATION_906)
    expect(sql).not.toMatch(/UPDATE\s+(?:public\.)?topup_grants/i)
    expect(sql).not.toMatch(/DELETE\s+FROM\s+(?:public\.)?topup_grants/i)
    expect(sql).not.toMatch(/TRUNCATE/i)
    expect(sql).not.toMatch(/FROM\s+(?:public\.)?topup_grants/i)
    expect(sql).not.toMatch(/FUNCTION (?:public\.)?expire_topup_credits/)
  })

  it("906 replaces each function with the same signature, its own search_path, and its privileges restated", () => {
    const sql = read(MIGRATION_906)
    expect(sql).toContain("FUNCTION add_topup_credits(p_user_id UUID, p_credits INTEGER)")
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION add_topup_credits(UUID, INTEGER) FROM authenticated, anon")
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.grant_topup_credits_idempotent(uuid,integer,text,decimal) FROM PUBLIC,anon,authenticated")
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.grant_topup_credits_idempotent(uuid,integer,text,decimal) TO service_role")
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.admin_adjust_credits(uuid,text,integer) FROM PUBLIC,anon,authenticated")
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.admin_adjust_credits(uuid,text,integer) TO service_role")
    for (const name of GRANT_WRITERS) {
      const [def] = definitionsIn(sql, name)
      expect(def, name).toBeDefined()
      expect(def!.split("$$")[0], `${name} restates its search_path`).toMatch(/SET search_path = (?:public|'')/)
    }
  })

  it("each body is the one it replaces with only its interval changed", () => {
    const sql = read(MIGRATION_906)
    for (const name of GRANT_WRITERS) {
      const before = [...files].reverse().filter((f) => f < MIGRATION_906).map((f) => definitionsIn(read(f), name)).find((defs) => defs.length > 0)!
      const previous = before[before.length - 1]!
      const [now] = definitionsIn(sql, name)
      expect(now!.replace(/(interval) '90 days'/gi, "$1 '12 months'"), name).toBe(previous)
    }
  })
})
