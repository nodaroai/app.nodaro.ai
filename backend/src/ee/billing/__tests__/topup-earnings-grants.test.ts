// @test-watches supabase/migrations/*.sql
import { describe, it, expect } from "vitest"
import { definedFunctionNames, latestDefinition, migrationFiles, readMigration } from "./migration-functions.js"

// A creator's earnings are top-up grants with no expiry date (migration 907),
// so the expiry sweep counts what was spent of them and matches spending
// oldest grant first. The grant is written by a trigger on the ledger row
// every earning credited writes, so these hold that row to the crediting.
// supabase/tests/topup-earnings-grants.behavior.sql proves the behavior on a
// real database: the real earnings function, the sweep, the backfill.

const MIGRATION_907 = migrationFiles.find((f) => f.startsWith("907_"))!
const sql = readMigration(MIGRATION_907)

describe("a creator's earnings are grants with no expiry date (migration 907)", () => {
  it("a trigger on the ledger writes a grant, source earnings, no expiry date, for each earning credited", () => {
    expect(sql).toMatch(/CREATE OR REPLACE TRIGGER record_earnings_topup_grant AFTER INSERT ON public\.credit_transactions/)
    expect(sql).toMatch(/WHEN \(NEW\.source = 'app_earnings' AND NEW\.credit_type = 'topup' AND NEW\.amount > 0\)/)
    const fn = latestDefinition("record_earnings_topup_grant").sql
    expect(fn).toMatch(/SECURITY DEFINER SET search_path = ''/)
    expect(fn).toMatch(/INSERT INTO public\.topup_grants[\s\S]*'earnings'[\s\S]*'infinity'/)
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.record_earnings_topup_grant() FROM PUBLIC,anon,authenticated")
  })

  it("the trigger is created before the backfill reads, so no earning falls between the two", () => {
    expect(sql.indexOf("CREATE OR REPLACE TRIGGER")).toBeLessThan(sql.indexOf("INSERT INTO public.topup_grants(user_id,amount,source,granted_at,expires_at)\n  SELECT"))
  })

  it("'earnings' joins the grant sources, every earlier source kept", () => {
    expect(sql).toMatch(/CHECK \(source IN \('purchase', 'system', 'admin', 'grandfather', 'earnings'\)\)/)
  })

  it("the backfill: earnings records after top-up grants began, one grant per account, never twice, never a guess", () => {
    expect(sql).toMatch(/min\(granted_at\) INTO v_start FROM public\.topup_grants WHERE source = 'grandfather'/)
    expect(sql).toMatch(/IF v_start IS NULL THEN[\s\S]*RAISE NOTICE[\s\S]*RETURN;/)
    expect(sql).toMatch(/sum\(e\.total_earned\), 'earnings', max\(e\.created_at\), 'infinity'/)
    expect(sql).toMatch(/e\.created_at > v_start/)
    expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM public\.topup_grants AS g WHERE g\.user_id = e\.creator_id AND g\.source = 'earnings'\)/)
    expect(sql).toMatch(/GROUP BY e\.creator_id/)
  })

  it("907 changes no existing grant: it adds grants and replaces a check, nothing else", () => {
    expect(sql).not.toMatch(/UPDATE\s+(?:public\.)?topup_grants/i)
    expect(sql).not.toMatch(/DELETE\s+FROM\s+(?:public\.)?topup_grants/i)
    expect(sql).not.toMatch(/FUNCTION (?:public\.)?expire_topup_credits/)
  })

  it("only the earnings function credits earnings, and each credit writes the ledger row the trigger reads, of the same amount", () => {
    const crediting = definedFunctionNames().filter((name) => /total_earnings\s*=\s*total_earnings\s*\+/.test(latestDefinition(name).sql))
    expect(crediting).toEqual(["process_app_monetization"])
    const body = latestDefinition("process_app_monetization").sql
    const credits = [...body.matchAll(/SET topup_credits = topup_credits \+ (\w+),\s*total_earnings = total_earnings \+ \1/g)]
    expect(credits.length).toBeGreaterThan(0)
    for (const credit of credits) {
      // From the credit to the end of its branch: the creator's ledger row of that amount is written there.
      const after = body.slice((credit.index ?? 0) + credit[0].length)
      const branch = after.slice(0, after.search(/\bRETURN\b/))
      const rows = [...branch.matchAll(/INSERT INTO credit_transactions[^;]*;/g)].map((m) => m[0])
      expect(rows.some((row) => new RegExp(`p_creator_id,\\s*${credit[1]},\\s*'topup',\\s*'app_earnings'`).test(row)), `the creator's ledger row of ${credit[1]}`).toBe(true)
    }
  })
})
