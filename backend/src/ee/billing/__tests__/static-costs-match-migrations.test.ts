// @test-watches supabase/migrations/*.sql frontend/src/nodes/** backend/src/nodes/**
/**
 * STATIC_CREDIT_COSTS HOLDS WHAT THE MIGRATIONS SEED.
 *
 * `model_pricing` is the price a run is charged; `STATIC_CREDIT_COSTS` is what
 * every surface that cannot read the database prices from — the editor's
 * estimates, the public docs, the MCP tool descriptions, the generated skills,
 * and the fallback when the table read fails. The two used to be kept equal
 * by hand, and drifted: a 2026-09-06 regeneration of the video-analysis and
 * video-audit buckets moved 28 static rows up by 1–5 credits with no
 * migration, so for five weeks every one of those surfaces quoted a price no
 * run was charged.
 *
 * This suite replays `supabase/migrations/` in order — an insert seeds a row
 * that is absent (or overwrites it under `DO UPDATE SET credit_cost =
 * EXCLUDED.credit_cost`), an update, a `seed_model_price` call (migration 901:
 * the seeded value, whether or not an admin's lock keeps the live row) or a
 * delete acts on the rows it names — and
 * holds every static id to the value the LAST migration that touched it left.
 * A reprice therefore ships as a migration AND the static row together, or
 * not at all. (An admin may still price a row differently at runtime; the
 * docs track that in `docs-price-settings.json`'s `charged` snapshot.)
 *
 * A statement the replay cannot read exactly (a derived `UPDATE … FROM`, an
 * `INSERT … SELECT` that builds its ids, a value that is an expression) makes
 * the ids it reaches UNKNOWN, and an unknown id is never compared. That set is
 * pinned below, so a new SQL shape fails here, loudly, instead of quietly
 * shrinking coverage. A ROW-LIST insert (`./model-pricing-row-list.ts`: an
 * `INSERT … SELECT` over a literal VALUES list whose ids and prices are those
 * literals, its other columns read from rows the table holds) is read exactly,
 * as the VALUES insert it prices like.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { RETIRED_VIDEO_PROVIDERS } from "@nodaro/shared/models"
import { rowListInsert } from "./model-pricing-row-list.js"

const MIGRATIONS_DIR = join(__dirname, "..", "..", "..", "..", "..", "supabase", "migrations")

type Value = number | "unknown"

/** Splits SQL into statements on `;`, outside quotes, comments and `$…$` bodies. */
function splitStatements(sql: string): string[] {
  const out: string[] = []
  let cur = ""
  let quoted = false
  let dollar: string | null = null
  for (let i = 0; i < sql.length; ) {
    const ch = sql[i]!
    if (!quoted && !dollar && ch === "-" && sql[i + 1] === "-") {
      const nl = sql.indexOf("\n", i)
      i = nl < 0 ? sql.length : nl
      continue
    }
    if (!quoted && !dollar && ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2)
      i = end < 0 ? sql.length : end + 2
      continue
    }
    if (!quoted) {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64))
      if (tag) {
        if (dollar === null) dollar = tag[0]
        else if (dollar === tag[0]) dollar = null
        cur += tag[0]
        i += tag[0].length
        continue
      }
    }
    if (!dollar && ch === "'") quoted = !quoted
    if (!quoted && !dollar && ch === ";") {
      if (cur.trim()) out.push(cur.trim())
      cur = ""
      i++
      continue
    }
    cur += ch
    i++
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** The top-level `( … )` tuples of a VALUES list, each split into its values. */
function tuples(values: string): string[][] {
  const out: string[][] = []
  let depth = 0
  let quoted = false
  let cur = ""
  let row: string[] = []
  for (const ch of values) {
    if (ch === "'") quoted = !quoted
    if (!quoted && ch === "(") {
      depth++
      if (depth === 1) {
        cur = ""
        row = []
        continue
      }
    }
    if (!quoted && ch === ")") {
      depth--
      if (depth === 0) {
        row.push(cur.trim())
        out.push(row)
        continue
      }
    }
    if (depth >= 1) {
      if (!quoted && depth === 1 && ch === ",") {
        row.push(cur.trim())
        cur = ""
        continue
      }
      cur += ch
    }
  }
  return out
}

const numberOf = (v: string): Value => (/^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : "unknown")
const stringOf = (v: string): string | null => /^'(.*)'$/s.exec(v)?.[1] ?? null
const likeToRegExp = (pattern: string) =>
  new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`)

/** `model_identifier = 'x'` or `model_identifier IN ('x', …)`, else null. */
function namedIds(where: string): string[] | null {
  const eq = /^\s*model_identifier\s*=\s*'([^']+)'\s*$/is.exec(where)
  if (eq) return [eq[1]!]
  const list = /^\s*model_identifier\s+IN\s*\(([^)]*)\)\s*$/is.exec(where)
  if (list) return [...list[1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!)
  return null
}

/**
 * The reprices of a `seed_model_price` statement (migration 901): each call
 * names an id and its credits, literally (`SELECT public.seed_model_price('id', 5)`,
 * several calls in one SELECT), or from a literal VALUES list
 * (`SELECT public.seed_model_price(v.id, v.credits) FROM (VALUES ('id', 5), …) AS v(id, credits)`).
 * The replay holds STATIC_CREDIT_COSTS to the SEEDED value, so it applies a
 * seed whether or not the database leaves a locked row alone. A third argument
 * (`seed_model_price('id', 5, 4)`, or a third VALUES column) moves the row only
 * from that price, as a guarded UPDATE does. Null when the statement calls no
 * seed; `unreadable` when it calls one the replay cannot read.
 */
function seedCalls(st: string): Array<{ id: string; cost: Value; onlyIf?: Value }> | "unreadable" | null {
  if (!/\bseed_model_price\s*\(/i.test(st)) return null
  // Grants and comments name the function without calling it.
  if (/^(?:GRANT|REVOKE|COMMENT|DROP)\b/i.test(st)) return null
  if (!/^SELECT\b/i.test(st)) return "unreadable"
  const listed = /seed_model_price\s*\(\s*(\w+)\.(\w+)\s*,\s*(\w+)\.(\w+)\s*(?:,\s*(\w+)\.(\w+)\s*)?\)[\s\S]*?\bFROM\s*\(\s*VALUES\s*([\s\S]*?)\)\s*AS\s+(\w+)\s*\(([^)]*)\)/i.exec(st)
  if (listed) {
    const [, idAlias, idCol, costAlias, costCol, guardAlias, guardCol, values, alias, aliasColumns] = listed
    if (idAlias !== alias || costAlias !== alias || (guardAlias !== undefined && guardAlias !== alias)) return "unreadable"
    const cols = aliasColumns!.split(",").map((c) => c.trim().toLowerCase())
    const idAt = cols.indexOf(idCol!.toLowerCase())
    const costAt = cols.indexOf(costCol!.toLowerCase())
    const guardAt = guardCol === undefined ? -1 : cols.indexOf(guardCol.toLowerCase())
    if (idAt < 0 || costAt < 0 || (guardCol !== undefined && guardAt < 0)) return "unreadable"
    const out: Array<{ id: string; cost: Value; onlyIf?: Value }> = []
    for (const row of tuples(values!)) {
      const id = stringOf(row[idAt] ?? "")
      if (!id) return "unreadable"
      out.push({ id, cost: numberOf(row[costAt] ?? ""), ...(guardAt >= 0 ? { onlyIf: numberOf(row[guardAt] ?? "") } : {}) })
    }
    return out
  }
  const calls = [...st.matchAll(/seed_model_price\s*\(([^)]*)\)/gi)]
  const out: Array<{ id: string; cost: Value; onlyIf?: Value }> = []
  for (const call of calls) {
    const literal = /^\s*'([^']+)'\s*,\s*(-?\d+)\s*(?:,\s*(-?\d+)\s*)?$/.exec(call[1]!)
    if (!literal) return "unreadable"
    out.push({ id: literal[1]!, cost: Number(literal[2]), ...(literal[3] !== undefined ? { onlyIf: Number(literal[3]) } : {}) })
  }
  return out
}

/** One seeded row, as the database applies it under its statement's `ON CONFLICT` clause (empty: none). */
function seed(rows: Map<string, Value>, id: string, value: Value, conflict: string): void {
  const overwrites = /DO\s+UPDATE/i.test(conflict) && /credit_cost\s*=\s*EXCLUDED\.credit_cost/i.test(conflict)
  const setsOther = /DO\s+UPDATE/i.test(conflict) && !overwrites && /credit_cost\s*=/i.test(conflict)
  if (!rows.has(id) || !conflict || overwrites) rows.set(id, value)
  else if (setsOther) rows.set(id, "unknown")
}

/** The final `model_pricing` value of every id the migrations leave, in migration order. */
function replayModelPricing(files: { name: string; sql: string }[]): Map<string, Value> {
  const rows = new Map<string, Value>()
  /** Every existing id a statement could reach: named literally, by a quoted LIKE pattern, or by `~ 'regex'`. */
  const reached = (st: string) => {
    const quoted = [...st.matchAll(/'([^']+)'/g)].map((m) => m[1]!)
    const regexes = [...st.matchAll(/~\s*'([^']+)'/g)].map((m) => new RegExp(m[1]!))
    return [...rows.keys()].filter(
      (id) =>
        quoted.includes(id) ||
        quoted.some((q) => q.includes("%") && likeToRegExp(q).test(id)) ||
        regexes.some((r) => r.test(id)),
    )
  }
  for (const { sql } of files) {
    for (const st of splitStatements(sql)) {
      // A function, trigger or policy is created here, not run: it changes no price.
      if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|TRIGGER|POLICY)\b/i.test(st)) continue
      // A reprice through seed_model_price (901): an existing row moves to the seeded value.
      const seeds = seedCalls(st)
      if (seeds === "unreadable") {
        for (const id of reached(st)) rows.set(id, "unknown")
        continue
      }
      if (seeds) {
        for (const { id, cost, onlyIf } of seeds) {
          const current = rows.get(id)
          if (current === undefined) continue
          // A guarded seed moves the row only from the price it names.
          if (onlyIf === undefined || current === onlyIf) rows.set(id, cost)
          else if (current === "unknown" || onlyIf === "unknown") rows.set(id, "unknown")
        }
        continue
      }
      if (!/model_pricing/i.test(st)) continue
      const insert = /^INSERT\s+INTO\s+(?:public\.)?model_pricing\s*\(([^)]*)\)\s*VALUES([\s\S]*?)(ON\s+CONFLICT[\s\S]*)?$/i.exec(st)
      if (insert) {
        const cols = insert[1]!.split(",").map((c) => c.trim().toLowerCase())
        const idAt = cols.indexOf("model_identifier")
        const costAt = cols.indexOf("credit_cost")
        const conflict = insert[3] ?? ""
        for (const row of tuples(insert[2]!)) {
          const id = stringOf(row[idAt] ?? "")
          if (!id) continue
          seed(rows, id, costAt >= 0 ? numberOf(row[costAt] ?? "") : "unknown", conflict)
        }
        continue
      }
      // A row-list insert: literal ids and prices, its other columns read from the table (590).
      const rowList = rowListInsert(st)
      if (rowList) {
        for (const { id, cost } of rowList.rows) seed(rows, id, cost, rowList.conflict)
        continue
      }
      const update = /^UPDATE\s+(?:public\.)?model_pricing(?:\s+(?:AS\s+)?\w+)?\s+SET\s+([\s\S]*?)(?:\s+WHERE\s+([\s\S]*))?$/i.exec(st)
      if (update) {
        const cost = /credit_cost\s*=\s*([^,]+?)\s*(?:,|$)/i.exec(update[1]!)
        if (!cost) continue
        const value = numberOf(cost[1]!.trim())
        const where = update[2] ?? ""
        const named = namedIds(where)
        if (named) {
          for (const id of named) if (rows.has(id)) rows.set(id, value)
          continue
        }
        // A guarded reprice: `… AND credit_cost = <old>` moves the row only from that value
        // (`<>` sets it wherever it is not already the new one — the same as setting it).
        const guarded = /^\s*model_identifier\s*=\s*'([^']+)'\s+AND\s+credit_cost\s*(=|<>)\s*(\d+)\s*$/is.exec(where)
        if (guarded) {
          const [, id, op, from] = guarded
          const current = rows.get(id!)
          if (current === undefined) continue
          if (op === "<>" || current === Number(from)) rows.set(id!, value)
          else if (current === "unknown") rows.set(id!, "unknown")
          continue
        }
        const like = /^\s*model_identifier\s+I?LIKE\s+'([^']+)'\s*$/is.exec(where)
        const targets = like ? [...rows.keys()].filter((id) => likeToRegExp(like[1]!).test(id)) : where === "" ? [...rows.keys()] : reached(st)
        for (const id of targets) rows.set(id, like ? value : "unknown")
        continue
      }
      const del = /^DELETE\s+FROM\s+(?:public\.)?model_pricing(?:\s+WHERE\s+([\s\S]*))?$/i.exec(st)
      if (del) {
        const named = namedIds(del[1] ?? "")
        for (const id of named ?? reached(st)) rows.delete(id)
        continue
      }
      // DDL, grants and policies change no price; anything else that names rows makes them unknown.
      if (/^(?:SELECT|COMMENT|CREATE\s+(?:UNIQUE\s+)?INDEX|CREATE\s+TABLE|ALTER|GRANT|REVOKE|DROP|BEGIN|COMMIT)\b/i.test(st)) continue
      for (const id of reached(st)) rows.set(id, "unknown")
    }
  }
  return rows
}

const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10) || a.localeCompare(b))
  .map((name) => ({ name, sql: readFileSync(join(MIGRATIONS_DIR, name), "utf8") }))
const seeded = replayModelPricing(files)

/**
 * Ids no migration states as a number: migration 490 derives every
 * `:premium-direct` LLM rung from its `:premium` row in SQL
 * (`CEIL(premium.credit_cost * 2.5)`), so the replay cannot know them.
 */
const DERIVED_IN_SQL = /:premium-direct$/

describe("STATIC_CREDIT_COSTS equals the latest migration-seeded model_pricing value", () => {
  it("every id a migration seeds with a number carries that number in STATIC_CREDIT_COSTS", () => {
    const drift: string[] = []
    let compared = 0
    for (const [id, value] of seeded) {
      const row = STATIC_CREDIT_COSTS[id]
      if (value === "unknown" || typeof row !== "number") continue
      compared++
      if (row !== value) drift.push(`${id}: STATIC_CREDIT_COSTS ${row}, latest migration ${value}`)
    }
    expect(drift, "a reprice ships the migration and the static row together").toEqual([])
    // The replay reads (nearly) the whole table; a parser that silently stopped matching would compare nothing.
    expect(compared).toBeGreaterThan(1500)
  })

  it("a retired video model keeps no price row: no migration leaves one and STATIC_CREDIT_COSTS holds none", () => {
    // A retired id is priced as the model it runs as (`pricedAsId`): a row under its own
    // spelling is never read, and would only list a stale price on /admin/models.
    const retired = (id: string) => Object.keys(RETIRED_VIDEO_PROVIDERS).some((r) => id === r || id.startsWith(`${r}:`))
    expect([...seeded.keys()].filter(retired), "model_pricing rows a migration leaves").toEqual([])
    expect(Object.keys(STATIC_CREDIT_COSTS).filter(retired), "STATIC_CREDIT_COSTS rows").toEqual([])
  })

  it("the ids the replay cannot read are exactly the SQL-derived rungs", () => {
    const unknown = [...seeded].filter(([, v]) => v === "unknown").map(([id]) => id)
    expect(unknown.filter((id) => !DERIVED_IN_SQL.test(id)), "a new SQL shape the replay cannot read — teach it, do not skip").toEqual([])
    expect(unknown.length).toBeGreaterThan(0)
  })

  it("the replay applies inserts, conflicts, updates and deletes in order", () => {
    const sql = [
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 1), ('b', 2) ON CONFLICT DO NOTHING;",
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 9) ON CONFLICT (model_identifier) DO NOTHING;",
      "INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled) VALUES ('b', 3, true) ON CONFLICT (model_identifier) DO UPDATE SET credit_cost = EXCLUDED.credit_cost;",
      "UPDATE model_pricing SET credit_cost = 5 WHERE model_identifier = 'a';",
      "UPDATE model_pricing SET credit_cost = 7 WHERE model_identifier = 'absent';",
      "UPDATE model_pricing SET credit_cost = 8 WHERE model_identifier = 'b' AND credit_cost = 2;",
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('e', 10);",
      "UPDATE model_pricing SET credit_cost = 20 WHERE model_identifier = 'e' AND credit_cost = 10;",
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('c:1', 4), ('c:2', 4);",
      "DELETE FROM model_pricing WHERE model_identifier LIKE 'c:%';",
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('d', 6); -- a comment; with a semicolon",
      "UPDATE model_pricing AS x SET credit_cost = CEIL(y.credit_cost * 2)::int FROM model_pricing AS y WHERE x.model_identifier IN ('d');",
    ].join("\n")
    const out = replayModelPricing([{ name: "001_x.sql", sql }])
    expect(Object.fromEntries(out)).toEqual({ a: 5, b: 3, d: "unknown", e: 20 })
  })

  it("the replay applies seed_model_price reprices to the rows that exist, literal or from a VALUES list", () => {
    const sql = [
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 1), ('b', 2), ('c', 3), ('d', 4) ON CONFLICT DO NOTHING;",
      // Created, not run: no price moves.
      "CREATE OR REPLACE FUNCTION public.seed_model_price(p_identifier TEXT, p_credits INTEGER) RETURNS BOOLEAN LANGUAGE plpgsql AS $$ BEGIN UPDATE public.model_pricing AS mp SET credit_cost = p_credits WHERE mp.model_identifier = p_identifier; RETURN true; END $$;",
      "REVOKE ALL ON FUNCTION public.seed_model_price(TEXT, INTEGER) FROM PUBLIC;",
      "SELECT public.seed_model_price('a', 10);",
      "SELECT seed_model_price('b', 20), seed_model_price('absent', 99);",
      "SELECT public.seed_model_price(v.id, v.credits) FROM (VALUES ('c', 30), ('d', 40)) AS v(id, credits);",
    ].join("\n")
    const out = replayModelPricing([{ name: "001_x.sql", sql }])
    expect(Object.fromEntries(out)).toEqual({ a: 10, b: 20, c: 30, d: 40 })
  })

  it("a guarded seed moves a row only from the price it names, literal or from a VALUES list", () => {
    const sql = [
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 1), ('b', 2), ('c', 3), ('d', 4) ON CONFLICT DO NOTHING;",
      "DROP FUNCTION IF EXISTS public.seed_model_price(TEXT, INTEGER);",
      "SELECT public.seed_model_price('a', 10, 1), public.seed_model_price('b', 20, 99);",
      "SELECT public.seed_model_price(v.id, v.credits, v.was) FROM (VALUES ('c', 30, 3), ('d', 40, 0)) AS v(id, credits, was);",
    ].join("\n")
    expect(Object.fromEntries(replayModelPricing([{ name: "001_x.sql", sql }]))).toEqual({ a: 10, b: 2, c: 30, d: 4 })
  })

  it("a seed_model_price call the replay cannot read makes the rows it names unknown", () => {
    const sql = [
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('a', 1) ON CONFLICT DO NOTHING;",
      "SELECT public.seed_model_price('a', 1 + 1);",
    ].join("\n")
    expect(Object.fromEntries(replayModelPricing([{ name: "001_x.sql", sql }]))).toEqual({ a: "unknown" })
  })

  it("a row-list insert seeds its literal prices under its conflict rule, whatever it reads from the table", () => {
    const sql = [
      "INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('f:15s', 300) ON CONFLICT DO NOTHING;",
      "INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, category)",
      "SELECT r.model_identifier, r.credit_cost, CASE WHEN b.model_identifier IS NULL THEN true ELSE b.is_enabled END, b.category",
      "FROM (VALUES ('f:1s', 20, 'f:15s'), ('f:15s', 999, 'f:15s'), ('f:16s', 320, 'f:30s')) AS r(model_identifier, credit_cost, bucket)",
      "LEFT JOIN public.model_pricing AS b ON b.model_identifier = r.bucket",
      "ON CONFLICT (model_identifier) DO NOTHING;",
      // Builds its ids from rows the table holds: not a row list, so what it reaches is unknown.
      "INSERT INTO model_pricing (model_identifier, credit_cost) SELECT base.model_identifier || ':x', base.credit_cost FROM model_pricing AS base CROSS JOIN (VALUES ('x')) AS t(n) WHERE base.model_identifier = 'f:16s' ON CONFLICT (model_identifier) DO NOTHING;",
    ].join("\n")
    const out = replayModelPricing([{ name: "001_x.sql", sql }])
    expect(Object.fromEntries(out)).toEqual({ "f:15s": 300, "f:1s": 20, "f:16s": "unknown" })
  })
})
