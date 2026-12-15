/**
 * L1#10 — Migration linter.
 *
 * Catches three classes of bug at PR time, before they hit production:
 *
 *   1. **Non-idempotent DDL** — `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE
 *      ADD COLUMN`, etc. without `IF NOT EXISTS`. A failed/partial migration
 *      followed by a retry then errors with "table already exists" instead
 *      of completing.
 *
 *   2. **Profiles RLS recursion footgun** — `CREATE POLICY ... ON profiles
 *      ... USING (... SELECT FROM profiles ...)` causes infinite recursion
 *      because the policy itself triggers profile reads. CLAUDE.md flags
 *      this as a hard rule. Use the `is_admin()` SECURITY DEFINER function
 *      instead.
 *
 *   3. **Non-idempotent model_pricing INSERTs** — every `INSERT INTO
 *      model_pricing` MUST end with `ON CONFLICT (model_identifier) DO
 *      NOTHING`. Without this, the migration fails on retry (after a partial
 *      run) and admins lose the ability to override pre-existing prices.
 *
 *   4. **A price written past an admin's lock** — from migration 901 on, a
 *      migration changes an existing row's `credit_cost` only through
 *      `seed_model_price(id, credits)`, which leaves a row an admin locked
 *      alone. An `UPDATE model_pricing SET credit_cost …`, an `ON CONFLICT
 *      … DO UPDATE SET credit_cost …` or a `MERGE INTO model_pricing` would
 *      overwrite the admin's price.
 *
 *   5. **A lock no admin set** — from migration 901 on, no migration sets or
 *      clears `model_pricing.admin_locked` itself (901 included): a row is
 *      locked only by an admin's price change made after it, and unlocked only
 *      by the admin's "follow the seeded price again". Prices an admin set
 *      before 901 start unlocked.
 *
 *   6. **A price row deleted** — after migration 901, a migration that deletes
 *      a `model_pricing` row (`DELETE FROM model_pricing`, `TRUNCATE`) is
 *      flagged unless it is allowlisted with its reason: a delete erases a
 *      price an admin set, lock and all, and the next seed of the id brings
 *      the platform's price back.
 *
 * Older migrations may legitimately violate these rules (predate the
 * convention) and are allowlisted explicitly. Going forward, any new
 * migration must comply or be added to the allowlist with a rationale.
 */

import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { pricingMigrationStatements } from "../../scripts/lib/pricing-migration-sql.js"

const REPO_ROOT = join(__dirname, "..", "..", "..")
const MIGRATIONS_DIR = join(REPO_ROOT, "supabase/migrations")

const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort()

/**
 * Migrations that legitimately violate one of the linter rules. Each entry
 * MUST have a comment naming WHICH rule and WHY. Add new entries only when
 * compliance is genuinely impossible (almost never — IF NOT EXISTS is
 * additive in Postgres).
 */
const IDEMPOTENCY_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  // L1#10-allowlist: pre-existing migrations that pre-date the IF-NOT-EXISTS
  // convention. Each has already been applied to production DBs successfully;
  // adding IF [NOT] EXISTS would not change the runtime semantics. Going
  // forward (newer migration numbers), the linter enforces the convention.
  "001_initial_schema.sql",
  "002_add_role_column.sql",
  "004_characters_table.sql",
  "024_critical_security_fixes.sql",
  "025_medium_high_fixes.sql",
  "034_admin_stats_rpc_and_gallery_index.sql",
  "039_workflow_thumbnail.sql",
  "041_api_tokens.sql",
  "042_social_connections.sql",
  "044_published_apps.sql",
  "045_app_analytics.sql",
  "074_kie_credit_snapshots.sql",
  "078_model_execution_stats.sql",
  "083_app_monetization.sql",
  "091_node_defaults.sql",
  "093_developer_apps.sql",
  "094_mcp_dev_apps_kind.sql",
  "095_mcp_trigger_type.sql",
  "096_mcp_dynamic_tool_index.sql",
  // The `is_forked` re-assert is inside a DO/EXCEPTION block that catches
  // `undefined_column` — the bare ADD COLUMN only runs when the column is
  // genuinely missing. Idempotent by design; the regex-based linter can't
  // see through the PL/pgSQL wrapper.
  "132_phase_1b4_schema.sql",
])

const PROFILES_RECURSION_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  // L1#10-allowlist: legacy migrations that had the profiles RLS recursion
  // pattern. Both have been REPLACED by migration 032_consolidate_rls_and_indexes,
  // which uses the is_admin() SECURITY DEFINER helper instead. The historical
  // policies in these files are no longer in effect — DROP POLICY in 032
  // removed them. Allowlisted because the SQL still appears in the
  // append-only migration history.
  "002_add_role_column.sql",
  "024_critical_security_fixes.sql",
])

const MODEL_PRICING_INSERT_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  // Add only when the migration intentionally uses ON CONFLICT DO UPDATE
  // (rare — typically for re-pricing after a documented sale).
])

/** Strip /* … *​/ comments and -- comments from SQL before scanning. */
function stripComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "") // /* block */
    .replace(/--[^\n]*/g, "")         // -- line
}

// ---------------------------------------------------------------------------
// Sanity check
// ---------------------------------------------------------------------------

describe("migration walk sanity", () => {
  it("found at least 50 migration files", () => {
    expect(MIGRATION_FILES.length).toBeGreaterThanOrEqual(50)
  })
})

// ---------------------------------------------------------------------------
// Test 0 — no UTF-8 BOM.
//
// A leading BOM (EF BB BF) is invisible in most editors but Postgres rejects
// it: a fresh `supabase db push` of the file dies with "syntax error at or
// near ﻿" (SQLSTATE 42601) at statement 0. It never surfaces on an
// incrementally-migrated project (the file was recorded applied before a BOM
// ever crept in) — only on a FRESH apply of the whole chain: a new hosted
// tenant's first bootstrap (caught 214_entity_boards.sql on a customer
// deployment's), a self-host install, community-e2e. The self-host runner
// (backend/scripts/run-migrations.mjs) strips it defensively, but
// `supabase db push` — the cloud + CI migrate path — does not, so the file
// itself must be clean. Read raw bytes: a utf8 read would decode the BOM to a
// U+FEFF the naked eye still can't see.
// ---------------------------------------------------------------------------

describe("migrations have no UTF-8 BOM", () => {
  it.each(MIGRATION_FILES)("%s — no leading UTF-8 byte-order mark", (filename) => {
    const buf = readFileSync(join(MIGRATIONS_DIR, filename))
    const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
    expect(
      hasBom,
      `Migration ${filename} starts with a UTF-8 BOM (EF BB BF). Postgres rejects it on a fresh \`supabase db push\` ("syntax error at or near ﻿", SQLSTATE 42601 at statement 0). Strip it:\n  perl -i -pe 's/^\\xEF\\xBB\\xBF//' supabase/migrations/${filename}`,
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Test 1 — non-idempotent DDL.
// ---------------------------------------------------------------------------

describe("migrations are idempotent (DDL uses IF [NOT] EXISTS)", () => {
  it.each(MIGRATION_FILES)(
    "%s — CREATE TABLE / CREATE INDEX / CREATE TRIGGER / CREATE FUNCTION uses IF NOT EXISTS / OR REPLACE",
    (filename) => {
      if (IDEMPOTENCY_ALLOWLIST.has(filename)) return
      const sql = stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))

      // Each problematic statement on its own line.
      const violations: string[] = []

      // CREATE TABLE without IF NOT EXISTS
      for (const m of sql.matchAll(/\bCREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)([^\s(]+)/gi)) {
        violations.push(`CREATE TABLE ${m[1]} → use "CREATE TABLE IF NOT EXISTS"`)
      }
      // CREATE INDEX without IF NOT EXISTS
      for (const m of sql.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS|CONCURRENTLY\s+IF\s+NOT\s+EXISTS)([^\s(]+)/gi)) {
        violations.push(`CREATE INDEX ${m[1]} → use "CREATE INDEX IF NOT EXISTS"`)
      }
      // CREATE TRIGGER without DROP IF EXISTS first OR OR REPLACE (Postgres
      // doesn't support OR REPLACE for triggers; the convention is
      // DROP TRIGGER IF EXISTS preceding).
      for (const m of sql.matchAll(/\bCREATE\s+TRIGGER\s+(\S+)/gi)) {
        const trgName = m[1]
        const dropPattern = new RegExp(
          `DROP\\s+TRIGGER\\s+IF\\s+EXISTS\\s+${trgName.replace(/[$()*+./?[\\\]^{|}-]/g, "\\$&")}\\b`,
          "i",
        )
        if (!dropPattern.test(sql)) {
          violations.push(`CREATE TRIGGER ${trgName} → precede with "DROP TRIGGER IF EXISTS ${trgName} ON …"`)
        }
      }
      // CREATE FUNCTION without OR REPLACE
      for (const m of sql.matchAll(/\bCREATE\s+(?!OR\s+REPLACE\s+)FUNCTION\s+(\S+)/gi)) {
        violations.push(`CREATE FUNCTION ${m[1]} → use "CREATE OR REPLACE FUNCTION"`)
      }
      // ALTER TABLE ADD COLUMN without IF NOT EXISTS
      for (const m of sql.matchAll(/\bALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS)(\S+)/gi)) {
        violations.push(`ALTER TABLE … ADD COLUMN ${m[1]} → use "ADD COLUMN IF NOT EXISTS"`)
      }
      // ALTER TABLE DROP COLUMN without IF EXISTS
      for (const m of sql.matchAll(/\bALTER\s+TABLE\s+\S+\s+DROP\s+COLUMN\s+(?!IF\s+EXISTS)(\S+)/gi)) {
        violations.push(`ALTER TABLE … DROP COLUMN ${m[1]} → use "DROP COLUMN IF EXISTS"`)
      }

      expect(
        violations,
        `Migration ${filename} has non-idempotent DDL. Re-running this migration after a partial failure will error. Either fix the statements (preferred) or add "${filename}" to IDEMPOTENCY_ALLOWLIST in this test with a comment explaining why compliance is impossible.\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
      ).toEqual([])
    },
  )
})

// ---------------------------------------------------------------------------
// Test 2 — profiles RLS recursion footgun.
// ---------------------------------------------------------------------------

describe("migrations don't introduce profiles RLS recursion", () => {
  it.each(MIGRATION_FILES)(
    "%s — CREATE POLICY ON profiles does not query profiles inside USING/WITH CHECK",
    (filename) => {
      if (PROFILES_RECURSION_ALLOWLIST.has(filename)) return
      const sql = stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))

      // Find each CREATE POLICY ... ON profiles ... statement.
      const policyMatches = sql.matchAll(
        /CREATE\s+POLICY\s+[^;]+\s+ON\s+(?:public\.)?profiles[\s\S]+?;/gi,
      )

      const violations: string[] = []
      for (const m of policyMatches) {
        const stmt = m[0]
        // Look for `FROM profiles` or `JOIN profiles` inside this policy.
        // The is_admin() helper is OK (SECURITY DEFINER bypasses RLS).
        if (/\b(FROM|JOIN)\s+(?:public\.)?profiles\b/i.test(stmt)) {
          // Get a snippet for the error message
          const snippet = stmt.slice(0, 80).replace(/\s+/g, " ")
          violations.push(`Policy queries profiles: "${snippet}…"`)
        }
      }

      expect(
        violations,
        `Migration ${filename} creates a policy ON profiles that queries profiles in USING/WITH CHECK — INFINITE RECURSION risk. Use the is_admin() SECURITY DEFINER helper instead. CLAUDE.md flags this as a hard rule. If genuinely safe, add "${filename}" to PROFILES_RECURSION_ALLOWLIST with rationale.\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
      ).toEqual([])
    },
  )
})

// ---------------------------------------------------------------------------
// Test 2b — membership-table RLS recursion (the same footgun, new tables).
//
// A policy ON organization_members that queries organization_members to ask
// "is the caller an org admin?" recurses exactly like the profiles case. The
// SECURITY DEFINER helpers org_role() / workspace_role() exist for this.
// Greenfield tables, so there is no allowlist: any hit is a bug.
// Scope: direct self-reference only. Mutual recursion (a policy on
// organization_members reading workspace_members while the reverse also
// holds) is not detected — keep every cross-membership read inside the
// SECURITY DEFINER helpers and this rule stays sufficient.
// ---------------------------------------------------------------------------

const SELF_RECURSION_TABLES = ["organization_members", "workspace_members"] as const

describe("migrations don't introduce membership-table RLS recursion", () => {
  it.each(MIGRATION_FILES)(
    "%s — CREATE POLICY ON a membership table does not query that table inside USING/WITH CHECK",
    (filename) => {
      const sql = stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))

      const violations: string[] = []
      for (const table of SELF_RECURSION_TABLES) {
        const policyMatches = sql.matchAll(
          new RegExp(`CREATE\\s+POLICY\\s+[^;]+?\\s+ON\\s+(?:public\\.)?${table}\\b[\\s\\S]+?;`, "gi"),
        )
        const selfQuery = new RegExp(`\\b(FROM|JOIN)\\s+(?:public\\.)?${table}\\b`, "i")
        for (const m of policyMatches) {
          if (selfQuery.test(m[0])) {
            const snippet = m[0].slice(0, 80).replace(/\s+/g, " ")
            violations.push(`Policy on ${table} queries ${table}: "${snippet}…"`)
          }
        }
      }

      expect(
        violations,
        `Migration ${filename} creates a policy ON a membership table that queries the same table in USING/WITH CHECK — INFINITE RECURSION risk. Use the org_role() / workspace_role() SECURITY DEFINER helpers instead.\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
      ).toEqual([])
    },
  )
})

// ---------------------------------------------------------------------------
// Test 3 — INSERT INTO model_pricing must use ON CONFLICT DO NOTHING.
// ---------------------------------------------------------------------------

describe("model_pricing INSERTs are idempotent", () => {
  it.each(MIGRATION_FILES)(
    "%s — every INSERT INTO model_pricing has ON CONFLICT DO NOTHING",
    (filename) => {
      if (MODEL_PRICING_INSERT_ALLOWLIST.has(filename)) return
      const sql = stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))

      // Match each INSERT INTO ...model_pricing... statement (case-insensitive).
      // Capture from `INSERT INTO ... model_pricing` to the next `;`. The
      // table itself, never a table whose name starts with it
      // (model_pricing_changes, model_pricing_version: migration 901).
      const inserts = sql.matchAll(
        /INSERT\s+INTO\s+(?:public\.)?model_pricing\b[\s\S]*?;/gi,
      )

      const violations: string[] = []
      for (const m of inserts) {
        const stmt = m[0]
        // Acceptable forms: ON CONFLICT (model_identifier) DO NOTHING
        //                   ON CONFLICT DO NOTHING
        //                   ON CONFLICT ... DO UPDATE  (intentional override)
        if (!/ON\s+CONFLICT[\s\S]+?DO\s+(NOTHING|UPDATE)/i.test(stmt)) {
          const snippet = stmt.slice(0, 90).replace(/\s+/g, " ")
          violations.push(`INSERT without ON CONFLICT: "${snippet}…"`)
        }
      }

      expect(
        violations,
        `Migration ${filename} has an INSERT INTO model_pricing without ON CONFLICT DO NOTHING (or DO UPDATE). On migration retry (or when the row was seeded by an earlier migration), this errors with "duplicate key violation" — admins lose the ability to override pre-seeded prices. Add "ON CONFLICT (model_identifier) DO NOTHING" before the trailing semicolon.\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
      ).toEqual([])
    },
  )
})

// ---------------------------------------------------------------------------
// Test 4 — from migration 901 on, an existing row's price moves only through
// seed_model_price, which leaves a row an admin locked alone.
// ---------------------------------------------------------------------------

/** The migration that brings `model_pricing.admin_locked` and `seed_model_price` (it defines them, so it is not held to this rule). */
const PRICE_LOCK_MIGRATION = 901

/**
 * Later migrations that may write `credit_cost` another way, each with the
 * reason (for example one that redefines `seed_model_price` itself). Add only
 * when the write can never move a price an admin locked.
 */
const PRICE_WRITE_ALLOWLIST: ReadonlySet<string> = new Set<string>([])

const migrationNumber = (filename: string): number => Number.parseInt(filename, 10)

/** Whether the SET list of an UPDATE (or an ON CONFLICT … DO UPDATE) assigns credit_cost. */
function setsCreditCost(setList: string): boolean {
  return /(?:^|,)\s*(?:\w+\.)?credit_cost\s*=/i.test(setList) || /\(\s*[^)]*\bcredit_cost\b[^)]*\)\s*=/i.test(setList)
}

/** Each statement of `sql` (comments stripped) that writes an existing model_pricing row's credit_cost without seed_model_price. */
function lockBypassingPriceWrites(sql: string): string[] {
  const found: string[] = []
  const snippet = (s: string) => s.slice(0, 90).replace(/\s+/g, " ")
  for (const m of sql.matchAll(/\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?model_pricing\b(?:\s+(?:AS\s+)?(?!SET\b)\w+)?\s+SET\b([\s\S]*?)(?=\bWHERE\b|\bFROM\b|\bRETURNING\b|;|$)/gi)) {
    if (setsCreditCost(m[1]!)) found.push(`UPDATE sets credit_cost: "${snippet(m[0])}…"`)
  }
  for (const m of sql.matchAll(/INSERT\s+INTO\s+(?:public\.)?model_pricing\b[\s\S]*?(?:;|$)/gi)) {
    const doUpdate = /ON\s+CONFLICT[\s\S]*?DO\s+UPDATE\s+SET\b([\s\S]*?)(?=\bWHERE\b|\bRETURNING\b|;|$)/i.exec(m[0])
    if (doUpdate && setsCreditCost(doUpdate[1]!)) found.push(`ON CONFLICT DO UPDATE sets credit_cost: "${snippet(m[0])}…"`)
  }
  for (const m of sql.matchAll(/\bMERGE\s+INTO\s+(?:public\.)?model_pricing\b[^;]*/gi)) {
    found.push(`MERGE INTO model_pricing: "${snippet(m[0])}…"`)
  }
  return found
}

describe("model_pricing prices move only through seed_model_price (from migration 901)", () => {
  it("the rule reads the shapes that would overwrite an admin's price, and lets the seed through", () => {
    const flagged = (sql: string) => lockBypassingPriceWrites(stripComments(sql)).length
    expect(flagged("UPDATE model_pricing SET credit_cost = 5 WHERE model_identifier = 'a';")).toBe(1)
    expect(flagged("UPDATE public.model_pricing AS mp SET is_enabled = true, credit_cost = 5 WHERE mp.model_identifier = 'a';")).toBe(1)
    expect(flagged("UPDATE model_pricing SET (credit_cost, is_enabled) = (5, true) WHERE model_identifier = 'a';")).toBe(1)
    expect(flagged("INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 5) ON CONFLICT (model_identifier) DO UPDATE SET credit_cost = EXCLUDED.credit_cost;")).toBe(1)
    expect(flagged("MERGE INTO model_pricing AS t USING src ON t.model_identifier = src.id WHEN MATCHED THEN UPDATE SET credit_cost = src.c;")).toBeGreaterThan(0)
    // What stays allowed: the seed, a new id (DO NOTHING never touches a row that exists), a switch, a guard that only reads the price.
    expect(flagged("SELECT public.seed_model_price('a', 5);")).toBe(0)
    expect(flagged("INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 5) ON CONFLICT (model_identifier) DO NOTHING;")).toBe(0)
    expect(flagged("UPDATE model_pricing SET is_enabled = false WHERE model_identifier = 'a' AND credit_cost = 5;")).toBe(0)
    expect(flagged("INSERT INTO model_pricing (model_identifier, credit_cost, category) VALUES ('a', 5, 'video') ON CONFLICT (model_identifier) DO UPDATE SET category = EXCLUDED.category;")).toBe(0)
    expect(flagged("UPDATE model_pricing_changes SET reason = 'x' WHERE credit_cost = 1;")).toBe(0)
  })

  it("the pricing migration generator writes the allowed shape: a new id with DO NOTHING, an existing row through the seed", () => {
    const flagged = (sql: string) => lockBypassingPriceWrites(stripComments(sql))
    const known = pricingMigrationStatements({ identifier: "it's:5s", newCredits: 120, oldCredits: 100 })
    expect(flagged(known)).toEqual([])
    expect(known).toContain("ON CONFLICT (model_identifier) DO NOTHING;")
    expect(known).toContain("SELECT public.seed_model_price('it''s:5s', 120, 100);")
    expect(pricingMigrationStatements({ identifier: "a", newCredits: 5, oldCredits: null })).toContain("SELECT public.seed_model_price('a', 5);")
    // An old price missing from the sheet is not a failure: the row is repriced from whatever unlocked price it holds.
    expect(pricingMigrationStatements({ identifier: "a", newCredits: 5 })).toContain("SELECT public.seed_model_price('a', 5);")
    expect(() => pricingMigrationStatements({ identifier: "a", newCredits: 1.5, oldCredits: null })).toThrow()
  })

  it("the lock migration is where the rule starts", () => {
    expect(MIGRATION_FILES.some((f) => migrationNumber(f) === PRICE_LOCK_MIGRATION && /model_pricing_history_and_lock/.test(f))).toBe(true)
  })

  it("every later migration writes an existing row's credit_cost only through seed_model_price", () => {
    const violations = MIGRATION_FILES.filter((f) => migrationNumber(f) > PRICE_LOCK_MIGRATION && !PRICE_WRITE_ALLOWLIST.has(f)).flatMap((filename) =>
      lockBypassingPriceWrites(stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))).map((v) => `${filename}: ${v}`),
    )
    expect(
      violations,
      `A migration writes model_pricing.credit_cost past an admin's lock. Reprice an existing row with "SELECT public.seed_model_price('<id>', <credits>);" (it leaves a row an admin locked alone, and records the change as a seed); seed a NEW id with "INSERT INTO model_pricing … ON CONFLICT (model_identifier) DO NOTHING".\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
    ).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Test 5 — from migration 901 on (901 included), no migration sets or clears
// model_pricing.admin_locked itself: the lock is an admin's act.
// ---------------------------------------------------------------------------

/** Migrations that may write `admin_locked` themselves, each with the reason. Add only with the owner's decision recorded beside it. */
const LOCK_WRITE_ALLOWLIST: ReadonlySet<string> = new Set<string>([])

/**
 * `sql` without the bodies of the functions it defines: a function's body runs
 * when something calls it (an admin's write), not when the migration runs. A
 * `DO` block's body runs right there, in the migration, and is kept: a body is
 * dropped only where it follows `AS` (`CREATE FUNCTION … AS $$ … $$`).
 */
function withoutDollarQuotedBodies(sql: string): string {
  return sql.replace(/\bAS\s+\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$/gi, () => "AS ''")
}

/** Each top-level statement of `sql` (comments stripped) that writes model_pricing.admin_locked. */
function lockWrites(sql: string): string[] {
  const found: string[] = []
  const top = withoutDollarQuotedBodies(sql)
  const snippet = (s: string) => s.slice(0, 90).replace(/\s+/g, " ")
  for (const m of top.matchAll(/\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?model_pricing\b(?:\s+(?:AS\s+)?(?!SET\b)\w+)?\s+SET\b([\s\S]*?)(?=\bWHERE\b|\bFROM\b|\bRETURNING\b|;|$)/gi)) {
    if (/\badmin_locked\b/i.test(m[1]!)) found.push(`UPDATE sets admin_locked: "${snippet(m[0])}…"`)
  }
  for (const m of top.matchAll(/INSERT\s+INTO\s+(?:public\.)?model_pricing\b[\s\S]*?(?:;|$)/gi)) {
    if (/\badmin_locked\b/i.test(m[0])) found.push(`INSERT writes admin_locked: "${snippet(m[0])}…"`)
  }
  for (const m of top.matchAll(/\bMERGE\s+INTO\s+(?:public\.)?model_pricing\b[^;]*/gi)) {
    if (/\badmin_locked\b/i.test(m[0])) found.push(`MERGE writes admin_locked: "${snippet(m[0])}…"`)
  }
  return found
}

describe("no migration locks or unlocks a price itself (from migration 901 on)", () => {
  it("the rule reads a migration's own statements, never the body of a function it defines", () => {
    const flagged = (sql: string) => lockWrites(stripComments(sql)).length
    expect(flagged("UPDATE public.model_pricing AS mp SET admin_locked = true WHERE mp.id IN (SELECT 1);")).toBe(1)
    expect(flagged("UPDATE model_pricing SET credit_cost = 5, admin_locked = false WHERE model_identifier = 'a';")).toBe(1)
    expect(flagged("INSERT INTO model_pricing (model_identifier, credit_cost, admin_locked) VALUES ('a', 5, true) ON CONFLICT (model_identifier) DO NOTHING;")).toBe(1)
    expect(flagged("CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE public.model_pricing SET admin_locked = true; END $$;")).toBe(0)
    expect(flagged("CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $body$ BEGIN UPDATE model_pricing SET admin_locked = true; END $body$;")).toBe(0)
    expect(flagged("ALTER TABLE public.model_pricing ADD COLUMN IF NOT EXISTS admin_locked BOOLEAN NOT NULL DEFAULT false;")).toBe(0)
    expect(flagged("UPDATE model_pricing SET is_enabled = false WHERE admin_locked;")).toBe(0)
    // A DO block runs in the migration itself: its body is read.
    expect(flagged("DO $$ BEGIN UPDATE public.model_pricing SET admin_locked = true WHERE credit_cost > 0; END $$;")).toBe(1)
  })

  it("no migration from 901 on writes admin_locked outside an admin's write", () => {
    const violations = MIGRATION_FILES.filter((f) => migrationNumber(f) >= PRICE_LOCK_MIGRATION && !LOCK_WRITE_ALLOWLIST.has(f)).flatMap((filename) =>
      lockWrites(stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))).map((v) => `${filename}: ${v}`),
    )
    expect(
      violations,
      `A migration sets or clears model_pricing.admin_locked itself. The lock is set only by an admin's price change (admin_write_model_pricing) and cleared only by the admin's "follow the seeded price again"; prices set before migration 901 start unlocked.\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
    ).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Test 6 — after migration 901, a migration deletes a model_pricing row only
// when it is allowlisted with its reason.
// ---------------------------------------------------------------------------

/**
 * Later migrations that may delete price rows, each with its reason (a model
 * retired from the platform whose rows no run can use). A delete erases a
 * price an admin set, lock and all.
 */
const PRICE_DELETE_ALLOWLIST: ReadonlyMap<string, string> = new Map<string, string>([
  ["951_retire_veo_3_1_fast_and_quality.sql", "VEO 3.1 Fast (veo3.1) and Quality (veo3) were retired by the provider on 2026-12-09; their ids run and are priced as veo3_lite, so no run reads these rows"],
  ["953_veo_extend_lite.sql", "VEO Extend's Quality tier (veo-extend:quality) was retired by the provider on 2026-12-09; a request naming it runs and is priced as Lite on the bare veo-extend row, so no run reads this row"],
])

/** Each top-level statement of `sql` (comments stripped) that deletes model_pricing rows. A function body runs when it is called, not here. */
function priceRowDeletes(sql: string): string[] {
  const top = withoutDollarQuotedBodies(sql)
  const snippet = (s: string) => s.slice(0, 90).replace(/\s+/g, " ")
  // A TRUNCATE names a list of tables: the price list anywhere in it counts.
  const truncatesPriceList = (list: string) =>
    list.split(",").some((table) => /^\s*(?:ONLY\s+)?(?:public\.)?model_pricing\s*\*?\s*$/i.test(table.replace(/\b(?:RESTART|CONTINUE)\s+IDENTITY\b|\b(?:CASCADE|RESTRICT)\b/gi, "")))
  return [
    ...[...top.matchAll(/\bDELETE\s+FROM\s+(?:ONLY\s+)?(?:public\.)?model_pricing\b[^;]*/gi)].map((m) => `DELETE: "${snippet(m[0])}…"`),
    ...[...top.matchAll(/\bTRUNCATE\s+(?:TABLE\s+)?([^;]*)/gi)].filter((m) => truncatesPriceList(m[1]!)).map((m) => `TRUNCATE: "${snippet(m[0])}…"`),
  ]
}

describe("model_pricing rows are deleted only with a reason (after migration 901)", () => {
  it("the rule reads a delete or a truncate of the price list, never of its history, nor inside a function body", () => {
    const flagged = (sql: string) => priceRowDeletes(stripComments(sql)).length
    expect(flagged("DELETE FROM model_pricing WHERE model_identifier = 'a';")).toBe(1)
    expect(flagged("DELETE FROM public.model_pricing WHERE model_identifier LIKE 'old-%';")).toBe(1)
    expect(flagged("TRUNCATE public.model_pricing;")).toBe(1)
    // Anywhere in a TRUNCATE's list of tables.
    expect(flagged("TRUNCATE TABLE public.jobs, public.model_pricing, public.usage_logs RESTART IDENTITY CASCADE;")).toBe(1)
    expect(flagged("TRUNCATE public.jobs, ONLY model_pricing;")).toBe(1)
    expect(flagged("TRUNCATE public.model_pricing_changes, public.jobs;")).toBe(0)
    expect(flagged("DELETE FROM model_pricing_changes WHERE true;")).toBe(0)
    expect(flagged("CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.model_pricing WHERE false; END $$;")).toBe(0)
    // A DO block runs in the migration itself: a delete in it counts.
    expect(flagged("DO $$ BEGIN DELETE FROM public.model_pricing WHERE model_identifier = 'gone'; END $$;")).toBe(1)
  })

  it("every allowlisted migration names its reason, and still deletes something", () => {
    for (const [filename, reason] of PRICE_DELETE_ALLOWLIST) {
      expect(reason.trim().length, `${filename} has no reason`).toBeGreaterThan(10)
      expect(MIGRATION_FILES, `${filename} is allowlisted but does not exist`).toContain(filename)
      expect(priceRowDeletes(stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))).length, `${filename} deletes no price row any more`).toBeGreaterThan(0)
    }
  })

  it("no migration after 901 deletes a price row unless allowlisted", () => {
    const violations = MIGRATION_FILES.filter((f) => migrationNumber(f) > PRICE_LOCK_MIGRATION && !PRICE_DELETE_ALLOWLIST.has(f)).flatMap((filename) =>
      priceRowDeletes(stripComments(readFileSync(join(MIGRATIONS_DIR, filename), "utf8"))).map((v) => `${filename}: ${v}`),
    )
    expect(
      violations,
      `A migration deletes model_pricing rows. A delete erases a price an admin set, lock and all. If the rows must go (a model retired from the platform), add the migration to PRICE_DELETE_ALLOWLIST with its reason.\n\n${violations.map((v) => `  • ${v}`).join("\n")}`,
    ).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The one write of the admin routes (migration 901) takes a row's lock the way
// every other writer does: an UPDATE first. An upsert that INSERTed first and
// updated after could wait on another writer in the opposite order.
// ---------------------------------------------------------------------------

describe("admin_write_model_pricing locks a row as every other writer does", () => {
  it("an upsert UPDATEs first and INSERTs only when no row matched", () => {
    const sql = readFileSync(join(MIGRATIONS_DIR, "901_model_pricing_history_and_lock.sql"), "utf8").replace(/\r\n/g, "\n")
    const fn = /CREATE OR REPLACE FUNCTION public\.admin_write_model_pricing\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/.exec(sql)?.[1] ?? ""
    expect(fn, "the function is in migration 901").not.toBe("")
    const writes = fn.slice(fn.indexOf("END IF;", fn.indexOf("IF p_op = 'delete' THEN")))
    const update = writes.indexOf("UPDATE public.model_pricing AS mp")
    const insert = writes.indexOf("INSERT INTO public.model_pricing AS mp")
    expect(update).toBeGreaterThan(-1)
    expect(insert).toBeGreaterThan(-1)
    expect(update, "the UPDATE comes before the INSERT").toBeLessThan(insert)
  })
})
