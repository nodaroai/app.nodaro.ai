// @test-watches supabase/migrations/909_pricing_page_content.sql supabase/migrations/.sequence
/**
 * Migration 909 (the pricing page's content and its history): who may read
 * and write each table, the trigger that records every save, and the usage
 * function the starting values read. supabase/tests/pricing-page-content.behavior.sql
 * proves the same on a real database.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = join(__dirname, "..", "..", "..")
const SQL = readFileSync(join(ROOT, "supabase/migrations/909_pricing_page_content.sql"), "utf8")
  .replace(/--[^\n]*/g, "")
  .replace(/\s+/g, " ")

describe("migration 909: the pricing page's content", () => {
  it("is the sequence's number", () => {
    expect(Number(readFileSync(join(ROOT, "supabase/migrations/.sequence"), "utf8").trim())).toBeGreaterThanOrEqual(909)
  })

  it.each(["pricing_page_content", "pricing_page_content_changes"])("%s has row level security, and admins read it through is_admin()", (table) => {
    expect(SQL).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`)
    expect(SQL).toMatch(new RegExp(`CREATE POLICY "[^"]+" ON public\\.${table} FOR SELECT USING \\(public\\.is_admin\\(\\)\\);`))
    for (const role of ["PUBLIC", "anon", "authenticated", "service_role"]) expect(SQL).toContain(`REVOKE ALL ON public.${table} FROM ${role};`)
  })

  it("lets only the service write the content, and nobody but the trigger write the history", () => {
    expect(SQL).toContain("GRANT SELECT, INSERT, UPDATE ON public.pricing_page_content TO service_role;")
    expect(SQL).toContain("GRANT SELECT ON public.pricing_page_content_changes TO service_role;")
    expect(SQL).not.toMatch(/GRANT [^;]*(INSERT|UPDATE|DELETE)[^;]* ON public\.pricing_page_content_changes/)
    expect(SQL).not.toMatch(/GRANT [^;]*(INSERT|UPDATE|DELETE)[^;]* ON public\.pricing_page_content TO (anon|authenticated)/)
  })

  it("records every insert and update of the content, as the table's owner, with a fixed search path", () => {
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.pricing_page_record_change\(\) RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''/)
    expect(SQL).toContain("DROP TRIGGER IF EXISTS pricing_page_record_change ON public.pricing_page_content;")
    expect(SQL).toMatch(/CREATE TRIGGER pricing_page_record_change AFTER INSERT OR UPDATE ON public\.pricing_page_content FOR EACH ROW/)
    // Every write is a save: nothing skips a write that sends the same content again.
    expect(SQL).not.toMatch(/IS NOT DISTINCT FROM/)
  })

  it("keeps one row per environment (staging and production share the database), with no foreign key that could fail a save", () => {
    expect(SQL).toContain("runtime_env TEXT PRIMARY KEY CHECK (runtime_env <> '')")
    expect(SQL).toContain("CREATE TABLE IF NOT EXISTS public.pricing_page_content_changes ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(), runtime_env TEXT NOT NULL,")
    expect(SQL).toContain("INSERT INTO public.pricing_page_content_changes (runtime_env, old_content, new_content, changed_by, changed_at)")
    expect(SQL).not.toMatch(/REFERENCES/)
  })

  it("counts only finished top-level jobs of customers on this environment's prices", () => {
    expect(SQL).toContain("AND j.parent_job_id IS NULL")
    expect(SQL).toContain("AND s.stripe_price_id = ANY (p_price_ids)")
  })

  it("lets only the service run the usage medians", () => {
    const fn = "public.pricing_page_usage_medians(TIMESTAMPTZ, TEXT[], TEXT[], TEXT[], TEXT[])"
    for (const role of ["PUBLIC", "anon", "authenticated"]) expect(SQL).toContain(`REVOKE ALL ON FUNCTION ${fn} FROM ${role};`)
    expect(SQL).toContain(`GRANT EXECUTE ON FUNCTION ${fn} TO service_role;`)
    expect(SQL).toMatch(/pricing_page_usage_medians\([^)]*\) RETURNS TABLE \(customers INTEGER, median_images DOUBLE PRECISION, median_videos DOUBLE PRECISION\) LANGUAGE sql STABLE SET search_path = ''/)
  })
})
