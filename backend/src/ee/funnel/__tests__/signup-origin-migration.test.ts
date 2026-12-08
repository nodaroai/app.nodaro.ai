// @test-watches supabase/migrations/.sequence supabase/migrations/*.sql supabase/tests/signup-origin.behavior.sql
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { definitionsIn, latestDefinition, readMigration } from "../../billing/__tests__/migration-functions.js"

/**
 * Migration 912: where an account signed up (profiles.signup_*), and the
 * account funnel filing an account with no project under the tool, else the
 * site, it signed up on. What it COUNTS is proven against a real Postgres in
 * supabase/tests/signup-origin.behavior.sql (CI: Migration Behavior); these pin
 * the text to 891's function and to the grants every admin read has.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..")
const FILE = "912_signup_origin.sql"
const sql = readMigration(FILE)
const code = sql.replace(/--.*$/gm, "")
const SIG = "public\\.funnel_account_facts\\(timestamptz, timestamptz, integer, uuid\\[\\]\\)"

/** The statements, comments removed and every run of whitespace one space. */
const flat = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim()

describe("migration 912 — where an account signed up", () => {
  it("bumps .sequence to at least its number", () => {
    expect(Number(readFileSync(join(ROOT, "supabase/migrations/.sequence"), "utf8").trim())).toBeGreaterThanOrEqual(912)
  })

  it("bounds its lock wait and adds four nullable columns, idempotently", () => {
    expect(code).toMatch(/^SET LOCAL lock_timeout = '2s';/m)
    const alter = code.match(/ALTER TABLE public\.profiles[^;]*;/)?.[0] ?? ""
    for (const [column, type] of [["signup_site", "text"], ["signup_page_kind", "text"], ["signup_tool", "text"], ["signup_origin_at", "timestamptz"]]) {
      expect(alter, column).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${column} ${type}[,;]`))
    }
    // Nullable, no default, no constraint: adding them rewrites and scans nothing on profiles.
    expect(alter).not.toMatch(/NOT NULL|DEFAULT|CHECK|REFERENCES/)
    expect([...code.matchAll(/\bALTER TABLE\b/g)]).toHaveLength(1)
  })

  it("is the function the database runs", () => {
    expect(latestDefinition("funnel_account_facts").file).toBe(FILE)
  })

  it("is 891's function but for the product: the cohort reads the two columns and an account with no project falls back to them", () => {
    const before = definitionsIn(readMigration("891_funnel_accounts.sql"), "funnel_account_facts")
    expect(before).toHaveLength(1)
    const after = definitionsIn(sql, "funnel_account_facts")
    expect(after).toHaveLength(1)
    const oldProduct = "CASE WHEN fp.has IS NULL THEN 'unknown' ELSE coalesce(fp.app_slug, 'app') END,"
    const newProduct = "CASE WHEN fp.has IS NULL THEN coalesce(c.signup_tool, c.signup_site, 'unknown') ELSE coalesce(fp.app_slug, 'app') END,"
    const oldCohort = "OR p.welcome_offer_seen_at IS NOT NULL) AS offer_shown FROM public.profiles p"
    const newCohort = "OR p.welcome_offer_seen_at IS NOT NULL) AS offer_shown, p.signup_tool, p.signup_site FROM public.profiles p"
    const was = flat(before[0]!)
    expect(was).toContain(oldProduct)
    expect(was).toContain(oldCohort)
    expect(flat(after[0]!)).toBe(was.replace(oldProduct, newProduct).replace(oldCohort, newCohort))
  })

  it("stays plain SQL, so the planner still reads it into the funnel's queries", () => {
    const facts = definitionsIn(sql, "funnel_account_facts")[0]!
    expect(facts).toMatch(/LANGUAGE sql\s+STABLE\s+AS \$\$/)
    expect(facts).not.toMatch(/SECURITY DEFINER|SET search_path/)
  })

  it("only the server may call it", () => {
    for (const role of ["PUBLIC", "anon", "authenticated"]) {
      expect(code, role).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${SIG} FROM ${role};`))
    }
    expect(code).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION ${SIG} TO service_role;`))
    expect([...code.matchAll(/\bGRANT\b/g)]).toHaveLength(1)
  })

  it("has a behavioral proof of the fallback, the products list and who may write", () => {
    const proof = readFileSync(join(ROOT, "supabase/tests/signup-origin.behavior.sql"), "utf8")
    expect(proof).toContain("'image-upscaler studio.nodaro.ai unknown recast app'")
    expect(proof).toContain(`'["app", "image-upscaler", "recast", "studio.nodaro.ai", "unknown"]'`)
    expect(proof).toContain("has_column_privilege('authenticated', 'public.profiles', 'signup_site', 'UPDATE')")
  })
})
