// @test-watches supabase/migrations/*_consent_counts.sql supabase/migrations/.sequence
/**
 * The privacy popup's counts table: one row per day, environment, version,
 * popup, country and event, holding only a count. Nobody is in it: no
 * account, no address, no identifier of a browser. Written by one function
 * the server calls with the service role, and read by the server alone.
 *
 * The behaviour proof (`supabase/tests/consent-counts.behavior.sql`) runs the
 * migration on a real Postgres in CI (the checks, the bump, the grants). This
 * file holds the shape the readers rely on.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { CONSENT_COUNT_EVENTS } from "../consent-count.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = join(HERE, "../../../../../supabase/migrations")

function migration(): { file: string; code: string } {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_consent_counts\.sql$/.test(f))
  expect(files, "exactly one NNN_consent_counts.sql").toHaveLength(1)
  const file = files[0]!
  // Statements only: comments removed, so prose can never satisfy a check.
  const code = readFileSync(join(MIGRATIONS, file), "utf8").replace(/--.*$/gm, "")
  return { file, code }
}

/** The body of `CREATE TABLE IF NOT EXISTS public.consent_counts ( … );`. */
function tableBody(code: string): string {
  const m = /CREATE TABLE IF NOT EXISTS public\.consent_counts \(([\s\S]*?)\n\);/.exec(code)
  expect(m, "CREATE TABLE IF NOT EXISTS public.consent_counts").not.toBeNull()
  return m![1]!
}

const SIGNATURE = "public.bump_consent_count(date, text, smallint, text, text, text)"

describe("the consent_counts migration", () => {
  it("keys a count by day, environment, version, popup, country and event, and holds nothing else", () => {
    const body = tableBody(migration().code)
    expect(body).toMatch(/PRIMARY KEY \(day, env, version, mode, country, event\)/)
    for (const column of ["day date NOT NULL", "env text NOT NULL", "version smallint NOT NULL", "mode text NOT NULL", "country text NOT NULL", "event text NOT NULL", "count bigint NOT NULL DEFAULT 0"]) {
      expect(body, column).toContain(column)
    }
    const columns = body
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("PRIMARY KEY"))
      .map((line) => line.split(/\s+/)[0])
    expect(columns).toEqual(["day", "env", "version", "mode", "country", "event", "count"])
  })

  it("accepts only the two environments, the counted popups, a version from 1 to 99 and a two-letter country or ??", () => {
    const body = tableBody(migration().code)
    expect(body).toMatch(/CHECK \(env IN \('production', 'staging'\)\)/)
    expect(body).toMatch(/CHECK \(mode IN \('in', 'no'\)\)/)
    expect(body).toMatch(/CHECK \(version BETWEEN 1 AND 99\)/)
    expect(body).toMatch(/CHECK \(country ~ '\^\[A-Z\]\{2\}\$' OR country = '\?\?'\)/)
    expect(body).toMatch(/CHECK \(event IN \('shown', 'accept', 'reject', 'custom-measure', 'custom-none', 'browsed', 'welcome'\)\)/)
  })

  it("takes exactly the events the count route accepts", () => {
    const listed = /CHECK \(event IN \(([^)]*)\)\)/.exec(tableBody(migration().code))
    expect(listed).not.toBeNull()
    const events = listed![1]!.split(",").map((e) => e.trim().replace(/^'|'$/g, ""))
    expect(events).toEqual([...CONSENT_COUNT_EVENTS])
  })

  it("is the server's alone: RLS on, no policy, nothing granted to a client role", () => {
    const { code } = migration()
    expect(code).toMatch(/ALTER TABLE public\.consent_counts ENABLE ROW LEVEL SECURITY;/)
    expect(code).toMatch(/REVOKE ALL ON public\.consent_counts FROM PUBLIC, anon, authenticated;/)
    expect(code).not.toMatch(/CREATE POLICY/i)
    expect(code).not.toMatch(/^\s*GRANT\s[^;]*\bTO\s+(anon|authenticated|PUBLIC)\b/im)
  })

  it("adds one to a count in one statement, run with the owner's rights and a fixed search path", () => {
    const { code } = migration()
    const fn = /CREATE OR REPLACE FUNCTION public\.bump_consent_count\(([\s\S]*?)\$\$;/.exec(code)
    expect(fn, "CREATE OR REPLACE FUNCTION public.bump_consent_count").not.toBeNull()
    const text = fn![1]!
    expect(text).toMatch(/p_day date,\s*p_env text,\s*p_version smallint,\s*p_mode text,\s*p_country text,\s*p_event text/)
    expect(text).toMatch(/RETURNS void/)
    expect(text).toMatch(/SECURITY DEFINER/)
    expect(text).toMatch(/SET search_path = public, pg_temp/)
    expect(text).toMatch(/INSERT INTO public\.consent_counts AS c \(day, env, version, mode, country, event, count\)/)
    expect(text).toMatch(/ON CONFLICT \(day, env, version, mode, country, event\)\s*DO UPDATE SET count = c\.count \+ 1/)
  })

  it("lets only the service role run it", () => {
    const { code } = migration()
    for (const role of ["PUBLIC", "anon", "authenticated"]) {
      expect(code, role).toContain(`REVOKE EXECUTE ON FUNCTION ${SIGNATURE} FROM ${role};`)
    }
    expect(code).toContain(`GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO service_role;`)
  })

  it("is plain statements that can run again: no transaction-local setting, every create guarded", () => {
    const { code } = migration()
    expect(code).not.toMatch(/SET LOCAL/i)
    expect(code).not.toMatch(/\bDO\s+\$/)
    expect(code).not.toMatch(/CREATE TABLE (?!IF NOT EXISTS)/)
    expect(code).not.toMatch(/CREATE FUNCTION/)
  })

  it("takes a number the sequence has reached", () => {
    const { file } = migration()
    const sequence = Number(readFileSync(join(MIGRATIONS, ".sequence"), "utf8").trim())
    expect(Number(file.slice(0, 3))).toBeLessThanOrEqual(sequence)
    expect(Number(file.slice(0, 3))).toBeGreaterThan(883)
  })
})
