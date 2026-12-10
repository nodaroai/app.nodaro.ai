// @test-watches supabase/migrations/*_site_step_signin_outcomes.sql supabase/migrations/*_site_step_counts.sql
/**
 * The counts table takes the three marks of what followed a sign-in offer
 * (a try, an error, the window closed with no try), and the admin's read
 * answers them per reason. The marks the table accepts are the ones the
 * admin's view knows: a mark added to one and not the other is refused by the
 * database, or never read.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { SITE_MARKS } from "../../journey/site-steps-view.js"
import { SITE_STEP_MARKS } from "../../routes/site-step.js"

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "../../../../../supabase/migrations")

function migration(): string {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_site_step_signin_outcomes\.sql$/.test(f))
  expect(files, "exactly one NNN_site_step_signin_outcomes.sql").toHaveLength(1)
  // Statements only: comments removed, so prose can never satisfy a check.
  return readFileSync(join(MIGRATIONS, files[0]!), "utf8").replace(/--.*$/gm, "")
}

const OUTCOMES = ["signin_tried", "signin_error", "signin_closed"]

describe("the sign-in outcomes migration", () => {
  it("lets the table take exactly the marks the admin's view reads", () => {
    const listed = /ADD CONSTRAINT site_step_counts_mark_check\s+CHECK \(mark IN \(([^)]*)\)\) NOT VALID;/.exec(migration())
    expect(listed).not.toBeNull()
    const marks = listed![1]!.split(",").map((m) => m.trim().replace(/^'|'$/g, ""))
    expect([...marks].sort()).toEqual([...SITE_MARKS].sort())
    for (const mark of [...SITE_STEP_MARKS, ...OUTCOMES]) expect(marks, mark).toContain(mark)
  })

  it("replaces the check in one transaction: dropped, added NOT VALID, then validated", () => {
    const code = migration()
    const drop = code.indexOf("DROP CONSTRAINT IF EXISTS site_step_counts_mark_check")
    const add = code.indexOf("ADD CONSTRAINT site_step_counts_mark_check")
    const validate = code.indexOf("VALIDATE CONSTRAINT site_step_counts_mark_check")
    expect(drop).toBeGreaterThanOrEqual(0)
    expect(add).toBeGreaterThan(drop)
    expect(validate).toBeGreaterThan(add)
    expect(code).toMatch(/SET LOCAL lock_timeout = '2s';/)
  })

  it("answers the outcomes per reason, signed out, summed over the sites, and stays the server's alone", () => {
    const code = migration()
    expect(code).toMatch(/CREATE OR REPLACE FUNCTION public\.site_step_sums\(/)
    for (const key of ["'totals'", "'signin_reasons'", "'signin_outcome_reasons'"]) expect(code, key).toContain(key)
    expect(code).toContain("c.site <> '*' AND c.audience = 'out' AND c.mark IN ('signin_tried', 'signin_error', 'signin_closed')")
    expect(code).toMatch(/SECURITY DEFINER\s+SET search_path = ''/)
    for (const role of ["PUBLIC", "anon", "authenticated"]) {
      expect(code, role).toContain(`REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM ${role};`)
    }
    expect(code).toContain("GRANT EXECUTE ON FUNCTION public.site_step_sums(text, date, date) TO service_role;")
    expect(code).not.toMatch(/^\s*GRANT\s[^;]*\bTO\s+(anon|authenticated|PUBLIC)\b/im)
  })
})
