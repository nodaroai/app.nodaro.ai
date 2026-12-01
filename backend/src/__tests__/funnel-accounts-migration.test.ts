// @test-watches supabase/migrations/.sequence supabase/migrations/891_funnel_accounts.sql supabase/migrations/797_journey_sources.sql supabase/migrations/871_analytics_counting.sql supabase/tests/funnel-accounts.behavior.sql backend/src/ee/analytics/weekly/run.ts
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Migration 891: the account funnel counts every account's path from sign-up to payment from the
 * account records. These pin the SQL to the rules it shares with other code (the live-payment rule
 * of 797, the weekly summary's week) and to the grants every admin read has. What it COUNTS is
 * proven against a real Postgres in supabase/tests/funnel-accounts.behavior.sql (CI: Migration
 * Behavior).
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "../../..")
const read = (path: string) => readFileSync(join(ROOT, path), "utf8")
/** The statements, comments removed. */
const code = read("supabase/migrations/891_funnel_accounts.sql").replace(/--.*$/gm, "")
const sources = read("supabase/migrations/797_journey_sources.sql").replace(/--.*$/gm, "")
const proof = read("supabase/tests/funnel-accounts.behavior.sql")

/** The body of `CREATE OR REPLACE FUNCTION public.<fn>(` up to its closing `$$`, then the statement end. */
function fnBody(fn: string): string {
  const at = code.search(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`))
  expect(at, `${fn} is defined`).toBeGreaterThanOrEqual(0)
  const rest = code.slice(at)
  const open = rest.indexOf("$$")
  const close = rest.indexOf("$$", open + 2)
  return rest.slice(0, rest.indexOf(";", close) + 1)
}

const SIGNATURES = {
  funnel_account_facts: "timestamptz, timestamptz, integer, uuid[]",
  funnel_accounts: "timestamptz, timestamptz, integer, uuid[], text",
  funnel_account_weeks: "timestamptz, timestamptz, integer, uuid[]",
  funnel_steps_since: "",
} as const

describe("migration 891 — the account funnel", () => {
  it("bumps .sequence to at least its number (migration-versions holds it equal to the highest)", () => {
    expect(Number(read("supabase/migrations/.sequence").trim())).toBeGreaterThanOrEqual(891)
  })

  it("bounds its lock wait", () => {
    expect(code).toMatch(/^SET LOCAL lock_timeout = '2s';/m)
  })

  it("the two reads run as their owner with an empty search_path; the facts stay plain SQL so the planner reads them in", () => {
    for (const fn of ["funnel_accounts", "funnel_account_weeks", "funnel_steps_since"]) {
      expect(fnBody(fn)).toMatch(/LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''\s+AS \$\$/)
    }
    // A SECURITY DEFINER or SET clause would stop the planner from inlining it, and every account's runs would be read in full.
    const facts = fnBody("funnel_account_facts")
    expect(facts).toMatch(/LANGUAGE sql\s+STABLE\s+AS \$\$/)
    expect(facts).not.toMatch(/SECURITY DEFINER|SET search_path/)
  })

  it("names every table and function by its schema (the callers' search_path is empty)", () => {
    for (const fn of Object.keys(SIGNATURES)) {
      const body = fnBody(fn)
      const inner = body.slice(body.indexOf("$$") + 2, body.lastIndexOf("$$"))
      for (const m of inner.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z_0-9.]*)(?=[\s(])/gi)) {
        const name = m[1]!
        // A CTE of the same statement, or a LATERAL subquery.
        if (["cohort", "everyone", "f", "revenue", "LATERAL"].includes(name)) continue
        expect(name, `${fn}: ${name}`).toMatch(/^public\./)
      }
    }
  })

  it("only the server may call them", () => {
    for (const [fn, sig] of Object.entries(SIGNATURES)) {
      const esc = `public\\.${fn}\\(${sig.replace(/[[\]]/g, "\\$&")}\\)`
      for (const role of ["PUBLIC", "anon", "authenticated"]) {
        expect(code, `${fn} revoked from ${role}`).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${esc} FROM ${role};`))
      }
      expect(code, `${fn} granted to the server`).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION ${esc} TO service_role;`))
    }
    expect([...code.matchAll(/\bGRANT\b/g)]).toHaveLength(Object.keys(SIGNATURES).length)
  })

  it("counts revenue by the rule the sources table counts payments by (797)", () => {
    const rule = [
      "once_key LIKE 'paid:%'",
      "once_key NOT LIKE 'paid:ledger:%'",
      "coalesce(e.props ->> 'backfilled', 'false') <> 'true'",
    ]
    for (const part of rule) expect(sources, `797 still says ${part}`).toContain(part)
    // In the revenue and in from when revenue is counted only: a payment backfilled from the ledger is still a payment.
    for (const part of rule) expect(code.split(part).length - 1, part).toBe(2)
    for (const fn of ["funnel_accounts", "funnel_steps_since"]) {
      for (const part of rule) expect(fnBody(fn), `${fn}: ${part}`).toContain(part)
    }
    expect(fnBody("funnel_account_facts")).toContain("min(e.at) FILTER (WHERE e.name = 'paid') AS paid_at")
  })

  it("a first generation is the first thing the account asked for, by 871's rule, found without reading all its runs", () => {
    const facts = fnBody("funnel_account_facts")
    // The account's jobs in time order, each asked of the counted runs by its id, the first that counts. A sub-step,
    // a workflow's step and a film's step are never asked for alone (871), so they are passed over before the lookup.
    expect(facts).toMatch(
      /FROM public\.jobs j\s+WHERE j\.user_id = c\.id AND j\.created_at >= c\.created_at\s+AND j\.parent_job_id IS NULL AND j\.workflow_execution_id IS NULL AND j\.pipeline_id IS NULL\s+AND coalesce\(\(SELECT r\.asked FROM public\.analytics_counted_runs\(\) r WHERE r\.run = j\.id LIMIT 1\), false\)\s+ORDER BY j\.created_at\s+LIMIT 1/,
    )
    // A run whose job was deleted, read from the deleted runs themselves, not through the whole union.
    expect(facts).toMatch(
      /FROM public\.analytics_deleted_runs d\s+WHERE d\.user_id = c\.id AND d\.asked AND d\.created_at >= c\.created_at/,
    )
    // The rest of 871's `asking`: the workflow runs it asked for, the films no workflow started, the deleted asks.
    expect(facts).toMatch(
      /FROM public\.workflow_executions w\s+WHERE w\.user_id = c\.id AND w\.created_at >= c\.created_at\s+AND public\.analytics_is_asked\(w\.is_component_execution, w\.trigger_type\)/,
    )
    expect(facts).toMatch(/FROM public\.pipelines fl\s+WHERE fl\.user_id = c\.id AND fl\.created_at >= c\.created_at AND fl\.workflow_execution_id IS NULL/)
    expect(facts).toMatch(/FROM public\.analytics_deleted_asks a\s+WHERE a\.user_id = c\.id AND a\.asked_at >= c\.created_at/)
    // 871 still asks by these rules.
    const counting = read("supabase/migrations/871_analytics_counting.sql")
    expect(counting).toContain("AND public.analytics_is_asked(e.is_component_execution, e.trigger_type)")
    expect(counting).toMatch(/FROM public\.pipelines f\s+WHERE f\.created_at >= v_from AND f\.created_at < v_to AND f\.workflow_execution_id IS NULL/)
    expect(counting).toContain("FROM public.analytics_deleted_asks a")
    expect(counting).toContain("j.parent_job_id IS NULL AND p.run IS NULL AND j.workflow_execution_id IS NULL AND j.pipeline_id IS NULL")
    // A min() over all of the account's counted runs reads every one of them.
    expect(facts).not.toMatch(/FROM public\.analytics_counted_runs\(\) r\s+WHERE r\.(?:run IS NULL|user_id)/)
  })

  it("counts the accounts whose window has not ended", () => {
    expect(fnBody("funnel_accounts")).toContain("'unfinished', count(*) FILTER (WHERE f.until > now())")
  })

  it("widens the weeks to whole weeks, Monday to Monday in Israel time", () => {
    const weeks = fnBody("funnel_account_weeks")
    expect(weeks).toContain("date_trunc('week', p_from AT TIME ZONE 'Asia/Jerusalem') AT TIME ZONE 'Asia/Jerusalem'")
    expect(weeks).toContain("(date_trunc('week', p_to AT TIME ZONE 'Asia/Jerusalem') + interval '7 days') AT TIME ZONE 'Asia/Jerusalem'")
  })

  it("says from when each journey step is written, read through (name, at)", () => {
    const since = fnBody("funnel_steps_since")
    for (const name of ["pricing_opened", "checkout_started", "paid"]) {
      expect(since).toContain(`'${name}', (SELECT min(e.at) FROM public.journey_events e WHERE e.name = '${name}')`)
    }
    expect(since).toMatch(/'revenue', \(\s+SELECT e\.at\s+FROM public\.journey_events e\s+WHERE e\.name = 'paid'/)
  })

  it("the window is N times 24 hours, whatever the session's time zone", () => {
    expect(fnBody("funnel_account_facts")).toContain("p.created_at + make_interval(hours => 24 * greatest(coalesce(p_window_days, 0), 0)) AS until")
    expect(code).not.toMatch(/make_interval\(days/)
  })

  it("a sign-up week starts on Monday in the time zone of the weekly summary", () => {
    const zone = /const TIME_ZONE = "([^"]+)"/.exec(read("backend/src/ee/analytics/weekly/run.ts"))?.[1]
    expect(zone).toBe("Asia/Jerusalem")
    expect(fnBody("funnel_account_facts")).toContain(`date_trunc('week', c.created_at AT TIME ZONE '${zone}')::date`)
  })

  it("the behavior proof covers the decided cases", () => {
    for (const label of [
      "signed up: the four of the range, not ours, not one from before",
      "granted, withheld, not taken, first generation, pricing, checkout, paid",
      "a test-mode checkout and a sub-step count for nothing",
      "revenue: the live payments of the window only, not the ledger backfill, not from before the range",
      "ever: the same",
      "a payment backfilled from the ledger is a payment, with no revenue of its own",
      "only who signed up on recast",
      "within one day: A''s grant on its first day is not inside it",
      "each sign-up week, Monday in Israel time",
      "the week turns at midnight in Israel, not in UTC",
      "a checkout with no live mark is counted",
      "a deleted run that was asked for is a first generation",
      "a component run, a scheduled run and a film a workflow started are not a first generation",
      "an app run counts as a first generation",
      "a workflow run by hand counts as a first generation",
      "a film no workflow started counts as a first generation",
      "a deleted ask counts as a first generation",
      "a deleted run counts only when it was asked for",
      "whole weeks: a range from a Wednesday counts that week''s Monday and Tuesday sign-ups",
      "whole weeks: a range ending on a Monday in Israel adds no week",
      "unfinished: the accounts whose window has not ended",
      "since: no pricing step yet, the first checkout, the first payment of any kind, the first live payment",
      "a clock change does not stretch the window",
      "a range nobody signed up in: every count 0, no revenue, no products, no weeks",
      "no list of our accounts is an empty one",
      "nobody but the server may ask",
    ]) {
      expect(proof, label).toContain(label)
    }
    expect(proof).toContain("ALL BEHAVIOR ASSERTIONS PASSED")
  })
})
