// @test-watches supabase/migrations/*_site_step_counts.sql supabase/migrations/.sequence
/**
 * The site steps' counts table: one row per day, environment, site, audience,
 * mark, service, reason, country and device, holding only a count. Nobody is
 * in it: no account, no address, no identifier of a browser (the once-a-day
 * uniqueness lives in Redis, for 48 hours). Written by one function the server
 * calls with the service role, and read by the server alone. The same
 * migration lets a 'pricing_opened' journey step be written, and adds the
 * per-service read of the account funnel.
 *
 * The behaviour proof (`supabase/tests/site-step-counts.behavior.sql`) runs
 * the migration on a real Postgres in CI (the checks, the bump, the services
 * read, the grants). This file holds the shape the readers rely on.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const HERE = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = join(HERE, "../../../../../supabase/migrations")

function migration(): { file: string; code: string } {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_site_step_counts\.sql$/.test(f))
  expect(files, "exactly one NNN_site_step_counts.sql").toHaveLength(1)
  const file = files[0]!
  // Statements only: comments removed, so prose can never satisfy a check.
  const code = readFileSync(join(MIGRATIONS, file), "utf8").replace(/--.*$/gm, "")
  return { file, code }
}

/** The body of `CREATE TABLE IF NOT EXISTS public.site_step_counts ( … );`. */
function tableBody(code: string): string {
  const m = /CREATE TABLE IF NOT EXISTS public\.site_step_counts \(([\s\S]*?)\n\);/.exec(code)
  expect(m, "CREATE TABLE IF NOT EXISTS public.site_step_counts").not.toBeNull()
  return m![1]!
}

/** `CREATE OR REPLACE FUNCTION public.<fn>(` up to the end of its statement. */
function fnBody(code: string, fn: string): string {
  const at = code.search(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`))
  expect(at, `${fn} is defined`).toBeGreaterThanOrEqual(0)
  const rest = code.slice(at)
  const open = rest.indexOf("$$")
  const close = rest.indexOf("$$", open + 2)
  return rest.slice(0, rest.indexOf(";", close) + 1)
}

const KEY = ["day", "env", "site", "audience", "mark", "service", "reason", "country", "device"]
/** The marks of the `/v1/site/step` contract, the sign-up join's own, and the visitor-days the per-network cap held back. */
const MARKS = ["visit", "signin_shown", "pricing_open", "service_open", "service_touch", "generate_blocked", "resumed_run", "signup", "held_back"]
const BUMP = "public.bump_site_step(date, text, text, text, text, text, text, text, text)"
const SERVICES = "public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[])"
const SUMS = "public.site_step_sums(text, date, date)"
const FIRST_DAYS = "public.site_step_first_days(text)"
const CONSENTED = "public.funnel_consented_visitor_days(timestamptz, timestamptz)"
const READS = [SERVICES, SUMS, FIRST_DAYS, CONSENTED]

describe("the site_step_counts migration", () => {
  it("keys a count by every dimension, and holds nothing else", () => {
    const body = tableBody(migration().code)
    expect(body).toMatch(new RegExp(`PRIMARY KEY \\(${KEY.join(", ")}\\)`))
    const columns = body
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("PRIMARY KEY"))
      .map((line) => line.split(/\s+/)[0])
    expect(columns).toEqual([...KEY, "count"])
    expect(body).toContain("count bigint NOT NULL DEFAULT 0")
    for (const col of ["service text NOT NULL DEFAULT ''", "reason text NOT NULL DEFAULT ''", "country text NOT NULL DEFAULT '??'", "device text NOT NULL DEFAULT ''"]) {
      expect(body, col).toContain(col)
    }
  })

  it("accepts only the two environments, the two audiences and the contract's marks", () => {
    const body = tableBody(migration().code)
    expect(body).toMatch(/CHECK \(env IN \('production', 'staging'\)\)/)
    expect(body).toMatch(/CHECK \(audience IN \('out', 'in'\)\)/)
    const listed = /CHECK \(mark IN \(([^)]*)\)\)/.exec(body)
    expect(listed).not.toBeNull()
    expect(listed![1]!.split(",").map((m) => m.trim().replace(/^'|'$/g, ""))).toEqual(MARKS)
  })

  it("takes a site, a service and a reason only in the contract's shape", () => {
    const body = tableBody(migration().code)
    expect(body).toContain("CHECK (site ~ '^[a-z0-9.*-]{1,60}$')")
    for (const col of ["service", "reason"]) {
      expect(body, col).toContain(`CHECK (${col} IN ('', '*') OR ${col} ~ '^[a-z0-9][a-z0-9-]{0,39}$')`)
    }
    expect(body).toContain("CHECK (country ~ '^[A-Z]{2}$' OR country = '??')")
    expect(body).toContain("CHECK (device IN ('', 'desktop', 'mobile', 'tablet'))")
  })

  it("is the server's alone: RLS on, no policy, nothing granted to a client role", () => {
    const { code } = migration()
    expect(code).toMatch(/ALTER TABLE public\.site_step_counts ENABLE ROW LEVEL SECURITY;/)
    expect(code).toMatch(/REVOKE ALL ON public\.site_step_counts FROM PUBLIC, anon, authenticated;/)
    expect(code).not.toMatch(/CREATE POLICY/i)
    expect(code).not.toMatch(/^\s*GRANT\s[^;]*\bTO\s+(anon|authenticated|PUBLIC)\b/im)
  })

  it("adds one to a count in one statement, run with the owner's rights and a fixed search path", () => {
    const text = fnBody(migration().code, "bump_site_step")
    expect(text).toMatch(/p_day date,\s*p_env text,\s*p_site text,\s*p_audience text,\s*p_mark text,\s*p_service text,\s*p_reason text,\s*p_country text,\s*p_device text/)
    expect(text).toMatch(/RETURNS void/)
    expect(text).toMatch(/SECURITY DEFINER/)
    expect(text).toMatch(/SET search_path = public, pg_temp/)
    expect(text).toMatch(new RegExp(`INSERT INTO public\\.site_step_counts AS c \\(${KEY.join(", ")}, count\\)`))
    expect(text).toMatch(new RegExp(`ON CONFLICT \\(${KEY.join(", ")}\\)\\s*DO UPDATE SET count = c\\.count \\+ 1`))
  })

  it("lets a pricing_opened journey step be written, and keeps every step the check had", () => {
    const { code } = migration()
    expect(code).toMatch(/ALTER TABLE public\.journey_events DROP CONSTRAINT IF EXISTS journey_events_name_check;/)
    const add = /ALTER TABLE public\.journey_events ADD CONSTRAINT journey_events_name_check CHECK \(name IN \(([\s\S]*?)\)\) NOT VALID;/.exec(code)
    expect(add, "the check is added NOT VALID").not.toBeNull()
    const names = add![1]!.split(",").map((n) => n.trim().replace(/^'|'$/g, ""))
    expect(names).toEqual(["signup", "login", "credits_claimed", "first_generation", "checkout_started", "paid", "onboarding_answer", "pricing_opened"])
    expect(code).toMatch(/ALTER TABLE public\.journey_events VALIDATE CONSTRAINT journey_events_name_check;/)
  })

  it("counts the services per account from the runs the account asked for, through its own index", () => {
    const text = fnBody(migration().code, "funnel_service_runs")
    expect(text).toMatch(/LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''\s+AS \$\$/)
    expect(text).toMatch(/p\.id <> ALL \(coalesce\(p_internal, '\{\}'\)\)/)
    // The run's origin is the service; whether it was asked for is said in analytics_counted_runs() alone.
    expect(text).toContain("j.input_data ->> 'origin'")
    expect(text).toMatch(/public\.analytics_counted_runs\(\) r WHERE r\.run = j\.id/)
    expect(text).toMatch(/r\.asked/)
    expect(text).toMatch(/j\.user_id = c\.id AND j\.created_at >= c\.created_at AND j\.created_at < c\.until/)
  })

  it("sums the admin reads in the database, each run with the owner's rights and an empty search path", () => {
    const { code } = migration()
    for (const fn of ["site_step_sums", "site_step_first_days", "funnel_consented_visitor_days"]) {
      const text = fnBody(code, fn)
      // One value: a set returned through PostgREST is cut at its row cap.
      expect(text, fn).toMatch(/RETURNS (jsonb|bigint)\s+LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''\s+AS \$\$/)
    }
    const sums = fnBody(code, "site_step_sums")
    expect(sums).toMatch(/sum\(c\.count\)/)
    expect(sums).toMatch(/GROUP BY c\.audience, c\.mark, c\.service, c\.reason/)
    expect(sums).toMatch(/c\.site <> '\*' AND c\.audience = 'out' AND c\.mark = 'signin_shown'/)
    expect(fnBody(code, "site_step_first_days")).toMatch(/min\(c\.day\)[\s\S]*GROUP BY c\.mark/)
    expect(code).toMatch(/CREATE INDEX IF NOT EXISTS idx_site_step_counts_env_mark_day ON public\.site_step_counts \(env, mark, day\);/)
    const consented = fnBody(code, "funnel_consented_visitor_days")
    expect(consented).toContain("count(DISTINCT (s.visitor_id, (s.started_at AT TIME ZONE 'UTC')::date))")
    expect(consented).toContain("s.site NOT LIKE 'next.%'")
  })

  it("lets only the service role run its functions", () => {
    const { code } = migration()
    for (const sig of [BUMP, ...READS]) {
      for (const role of ["PUBLIC", "anon", "authenticated"]) {
        expect(code, `${sig} ${role}`).toContain(`REVOKE EXECUTE ON FUNCTION ${sig} FROM ${role};`)
      }
      expect(code, sig).toContain(`GRANT EXECUTE ON FUNCTION ${sig} TO service_role;`)
    }
    expect([...code.matchAll(/\bGRANT\b/g)]).toHaveLength(1 + READS.length)
  })

  it("bounds its lock wait and can run again: every create guarded", () => {
    const { code } = migration()
    expect(code).toMatch(/^SET LOCAL lock_timeout = '2s';/m)
    expect(code).not.toMatch(/\bDO\s+\$/)
    expect(code).not.toMatch(/CREATE TABLE (?!IF NOT EXISTS)/)
    expect(code).not.toMatch(/CREATE FUNCTION/)
  })

  it("takes a number the sequence has reached", () => {
    const { file } = migration()
    const sequence = Number(readFileSync(join(MIGRATIONS, ".sequence"), "utf8").trim())
    expect(Number(file.slice(0, 3))).toBeLessThanOrEqual(sequence)
    expect(Number(file.slice(0, 3))).toBeGreaterThan(889)
  })
})
