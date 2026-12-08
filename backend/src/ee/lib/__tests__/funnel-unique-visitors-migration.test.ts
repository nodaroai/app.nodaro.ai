// @test-watches supabase/migrations/*_funnel_unique_visitors.sql
/**
 * Unique visitors per week and month (the migration `NNN_funnel_unique_visitors.sql`):
 * an account's active days, the count of signed-out browsers per period, and
 * the admin funnel's read of both. The behaviour proof
 * (`supabase/tests/funnel-unique-visitors.behavior.sql`) runs the migration on
 * a real Postgres in CI; this file holds what must stay true of its text: the
 * count table holds no key of a browser, and nothing is open to a client role.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const HERE = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = join(HERE, "../../../../../supabase/migrations")

function migration(): string {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_funnel_unique_visitors\.sql$/.test(f))
  expect(files, "exactly one NNN_funnel_unique_visitors.sql").toHaveLength(1)
  // Statements only: comments removed, so prose can never satisfy a check.
  return readFileSync(join(MIGRATIONS, files[0]!), "utf8").replace(/--.*$/gm, "")
}

function tableBody(code: string, table: string): string {
  const m = new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(code)
  expect(m, `CREATE TABLE IF NOT EXISTS public.${table}`).not.toBeNull()
  return m![1]!
}

const columnsOf = (body: string): string[] =>
  body.split("\n").map((l) => l.trim()).filter((l) => /^[a-z_]+ (date|text|uuid|bigint)\b/.test(l)).map((l) => l.split(" ")[0]!)

const FUNCTIONS = [
  "public.note_account_active(date, text, uuid)",
  "public.bump_site_unique(text, date, text, date)",
  "public.funnel_unique_periods(text, date, date, uuid[])",
]

describe("the funnel_unique_visitors migration", () => {
  it("counts a period's browsers and holds nothing that names one", () => {
    expect(columnsOf(tableBody(migration(), "site_unique_counts"))).toEqual(["period", "start_day", "env", "first_day", "count"])
  })

  it("keeps an account's days by day, environment and account, and deletes them with the account", () => {
    const body = tableBody(migration(), "account_active_days")
    expect(columnsOf(body)).toEqual(["day", "env", "user_id"])
    expect(body).toContain("REFERENCES auth.users (id) ON DELETE CASCADE")
    expect(body).toContain("PRIMARY KEY (day, env, user_id)")
  })

  it("is closed to every client role: RLS on both tables, and each function for the service role alone", () => {
    const code = migration()
    for (const table of ["account_active_days", "site_unique_counts"]) {
      expect(code).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`)
      expect(code).toContain(`REVOKE ALL ON public.${table} FROM PUBLIC, anon, authenticated;`)
    }
    expect(code).not.toMatch(/CREATE POLICY/)
    for (const fn of FUNCTIONS) {
      for (const role of ["PUBLIC", "anon", "authenticated"]) expect(code).toContain(`REVOKE EXECUTE ON FUNCTION ${fn} FROM ${role};`)
      expect(code).toContain(`GRANT EXECUTE ON FUNCTION ${fn} TO service_role;`)
    }
  })
})
