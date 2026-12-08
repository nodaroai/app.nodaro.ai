// @test-watches supabase/migrations/.sequence supabase/migrations/891_funnel_accounts.sql supabase/migrations/911_funnel_account_chain.sql supabase/tests/funnel-account-chain.behavior.sql
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Migration 911: the account funnel as one chain, in order. These pin its SQL
 * to the one rule it shares with migration 891 (what a first generation is)
 * and to the grants every admin read has. What it COUNTS is proven against a
 * real Postgres in supabase/tests/funnel-account-chain.behavior.sql (CI:
 * Migration Behavior).
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "../../..")
/** The statements, comments removed. */
const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/--.*$/gm, "")
const code = read("supabase/migrations/911_funnel_account_chain.sql")
const facts = read("supabase/migrations/891_funnel_accounts.sql")
const proof = readFileSync(join(ROOT, "supabase/tests/funnel-account-chain.behavior.sql"), "utf8")

const flat = (sql: string) => sql.replace(/\s+/g, " ").trim()

/** From `SELECT least(` to the parenthesis that closes it. */
function leastOf(sql: string): string {
  const at = sql.indexOf("SELECT least(")
  expect(at, "SELECT least(").toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let i = sql.indexOf("(", at); i < sql.length; i++) {
    if (sql[i] === "(") depth++
    else if (sql[i] === ")" && --depth === 0) return sql.slice(at, i + 1)
  }
  throw new Error("least( is never closed")
}

const SIGNATURES = {
  funnel_first_asked: "uuid, timestamptz",
  funnel_account_chain: "timestamptz, timestamptz, integer, uuid[], text, timestamptz",
} as const

describe("migration 911 — the account funnel as one chain", () => {
  it("bumps .sequence to at least its number", () => {
    expect(Number(readFileSync(join(ROOT, "supabase/migrations/.sequence"), "utf8").trim())).toBeGreaterThanOrEqual(911)
  })

  it("bounds its lock wait", () => {
    expect(code).toMatch(/^SET LOCAL lock_timeout = '2s';/m)
  })

  it("reads a first generation by the rule of migration 891, word for word", () => {
    // 891 reads it per account of a range (c.id, from c.created_at); 911 for one account from a moment.
    const theirs = flat(leastOf(facts)).replaceAll("c.id", "p_user").replaceAll("c.created_at", "p_since")
    expect(flat(leastOf(code))).toBe(theirs)
  })

  it("the chain runs as its owner with an empty search_path, and names every table and function by its schema", () => {
    const at = code.indexOf("CREATE OR REPLACE FUNCTION public.funnel_account_chain(")
    const body = code.slice(at)
    expect(body).toMatch(/LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''\s+AS \$\$/)
    for (const m of code.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z_0-9.]*)(?=[\s(])/gi)) {
      const name = m[1]!
      // A CTE of the same statement, a LATERAL subquery, or the roles of a REVOKE.
      if (["f", "g", "c", "LATERAL", "PUBLIC", "anon", "authenticated"].includes(name)) continue
      expect(name).toMatch(/^public\./)
    }
  })

  it("is for the service role alone", () => {
    for (const [fn, args] of Object.entries(SIGNATURES)) {
      for (const role of ["PUBLIC", "anon", "authenticated"]) {
        expect(code).toContain(`REVOKE ALL ON FUNCTION public.${fn}(${args}) FROM ${role};`)
      }
      expect(code).toContain(`GRANT EXECUTE ON FUNCTION public.${fn}(${args}) TO service_role;`)
    }
  })

  it("has a behaviour proof that holds the two readings of a first generation together", () => {
    expect(proof).toContain("funnel_first_asked() is funnel_account_facts().generated_at for every account")
    expect(proof).toContain("ALL BEHAVIOR ASSERTIONS PASSED")
  })
})
