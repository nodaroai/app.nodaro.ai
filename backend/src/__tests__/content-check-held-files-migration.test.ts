// @test-watches supabase/migrations/*.sql backend/src/lib/content-check-hold.ts
/**
 * A blocked result's held files (migration 945, decided 2026-12-09), pinned
 * on the SQL itself:
 *  1. the hold's columns are the server's alone: 945 revokes them from the
 *     client roles and no migration grants them back;
 *  2. the migration takes its locks under a bounded `lock_timeout`, adds its
 *     CHECKs NOT VALID and never validates them (no scan under its lock on a
 *     table live checks write to), and adds its columns bare (no rewrite);
 *  3. the states the code writes are the states the CHECK admits, and the
 *     sweeps' partial index holds exactly the states they read.
 *  4. the sweeps' index is built in a migration of its own (946), never under
 *     945's ACCESS EXCLUSIVE lock.
 * Its behaviour against real Postgres is `supabase/tests/content-check-held-files.behavior.sql`.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const MIGRATIONS = join(__dirname, "..", "..", "..", "supabase", "migrations")
const m945 = (): string => readFileSync(join(MIGRATIONS, "945_content_check_held_files.sql"), "utf8")
const m946 = (): string => readFileSync(join(MIGRATIONS, "946_content_check_held_files_index.sql"), "utf8")
/** The SQL without its comments. */
const code = (sql: string): string => sql.replace(/--[^\n]*/g, "")
const NEW_COLUMNS = ["held_state", "held_sources", "held_purged_at", "held_attempt_at"]

describe("migration 945 keeps the hold server-only and takes no long lock", () => {
  it("revokes the new columns from every client role, and no migration grants a hold column back", () => {
    expect(code(m945())).toContain(
      "REVOKE SELECT (held_state, held_sources, held_purged_at, held_attempt_at), INSERT (held_state, held_sources, held_purged_at, held_attempt_at),\n  UPDATE (held_state, held_sources, held_purged_at, held_attempt_at) ON public.content_checks FROM PUBLIC, anon, authenticated;",
    )
    const grants = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .flatMap((f) =>
        [...code(readFileSync(join(MIGRATIONS, f), "utf8")).matchAll(/GRANT\s+[^;]*ON\s+(?:TABLE\s+)?public\.content_checks\s+TO\s+([^;]+);/gi)]
          .filter((m) => !/^\s*service_role\s*$/i.test(m[1]!))
          .map((m) => `${f}: ${m[0]}`),
      )
    expect(grants).toEqual([])
  })

  it("bounds its locks, adds its CHECKs NOT VALID and never validates them, and adds its columns bare", () => {
    const sql = code(m945())
    expect(sql.trimStart().startsWith("SET LOCAL lock_timeout = '5s';")).toBe(true)
    expect(sql).not.toMatch(/VALIDATE\s+CONSTRAINT/i)
    const checks = [...sql.matchAll(/ADD CONSTRAINT (\w+)\s+CHECK \(([\s\S]*?)\) NOT VALID;/g)].map((m) => m[1])
    expect(checks).toEqual(["content_checks_held_state", "content_checks_held_sources_array", "content_checks_held_named"])
    expect(sql.match(/ADD CONSTRAINT/g)).toHaveLength(3)
    for (const column of NEW_COLUMNS) expect(sql).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${column} `))
    // A constant default only: no volatile default that would rewrite the table.
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS held_state text NOT NULL DEFAULT 'none';/)
    expect(sql).not.toMatch(/ALTER COLUMN|SET NOT NULL|USING /i)
  })

  it("admits exactly the states the code writes", () => {
    expect(code(m945())).toContain("CHECK (held_state IN ('none', 'pending', 'held', 'purged')) NOT VALID;")
    const hold = readFileSync(join(__dirname, "..", "lib", "content-check-hold.ts"), "utf8")
    expect(hold).toMatch(/export type HeldState = "none" \| "pending" \| "held" \| "purged"/)
  })

  it("reads no row under the ALTERs' lock: the sweeps' index is its own migration, the only statement there", () => {
    expect(code(m945())).not.toMatch(/CREATE\s+(UNIQUE\s+)?INDEX/i)
    const index = code(m946())
    expect(index.trimStart().startsWith("SET LOCAL lock_timeout = '5s';")).toBe(true)
    expect(index).toMatch(/CREATE INDEX IF NOT EXISTS content_checks_held_sweep\s+ON public\.content_checks \(runtime_env, held_until\)\s+WHERE held_state IN \('pending', 'held'\);/)
    expect(index).not.toMatch(/ALTER|UPDATE|INSERT|DELETE|VALIDATE/i)
  })
})
