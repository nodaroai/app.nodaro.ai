// @test-watches supabase/migrations/.sequence supabase/migrations/*.sql supabase/tests/analytics-facts.behavior.sql
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { HEARTBEAT_SYNC_KIND } from "../lib/reconcile/types.js"

/**
 * Migration 993: the analytics files a streamed text call the stream heartbeat
 * watched (its row's kind is HEARTBEAT_SYNC_KIND, written only while the app
 * setting `metered_sweep_return_unknown_cost` is on) under the same lane as
 * `anthropic-sync`. These pin the file to the function it replaces — 870's body,
 * with that one line added — and pin every later definition of the function to
 * keep mapping the kind. What the function returns is proven against a real
 * Postgres in supabase/tests/analytics-facts.behavior.sql (CI: Migration Behavior).
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "../../..")
const MIGRATIONS = join(ROOT, "supabase/migrations")
const read = (name: string) => readFileSync(join(MIGRATIONS, name), "utf8")

/** `CREATE OR REPLACE FUNCTION public.analytics_run_lane(` up to its closing `$$;`, or null. */
function runLaneFunction(sql: string): string | null {
  const at = sql.indexOf("CREATE OR REPLACE FUNCTION public.analytics_run_lane(")
  if (at < 0) return null
  const rest = sql.slice(at)
  const open = rest.indexOf("$$")
  const close = rest.indexOf("$$", open + 2)
  return rest.slice(0, close + 3)
}

/** Every top-level migration that defines the function, in the order they apply. */
const definitions = readdirSync(MIGRATIONS)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .sort((a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]))
  .map((f) => ({ file: f, fn: runLaneFunction(read(f)) }))
  .filter((d): d is { file: string; fn: string } => d.fn !== null)

const PLAIN = "    WHEN p_provider_kind = 'anthropic-sync' THEN 'text-models'"
const WATCHED = `    WHEN p_provider_kind = '${HEARTBEAT_SYNC_KIND}' THEN 'text-models'`

describe("migration 993 — the analytics lane of a streamed call the stream heartbeat watched", () => {
  it("bumps .sequence to at least its number", () => {
    expect(Number(read(".sequence").trim())).toBeGreaterThanOrEqual(993)
  })

  it("replaces the function's only earlier definition, 870's", () => {
    const files = definitions.map((d) => d.file)
    expect(files.slice(0, 2)).toEqual(["870_analytics_facts.sql", "993_analytics_watched_stream_lane.sql"])
  })

  it("is 870's body exactly, with one line added after the anthropic-sync one, mapping the watched kind the same way", () => {
    const before = definitions.find((d) => d.file === "870_analytics_facts.sql")!.fn.split("\n")
    const after = definitions.find((d) => d.file === "993_analytics_watched_stream_lane.sql")!.fn.split("\n")
    const at = before.indexOf(PLAIN)
    expect(at).toBeGreaterThan(0)
    expect(after).toEqual([...before.slice(0, at + 1), WATCHED, ...before.slice(at + 1)])
  })

  it("the latest definition of the function — this one or any later — maps the watched kind as it maps anthropic-sync", () => {
    const latest = definitions.at(-1)!.fn
    expect(latest).toContain(PLAIN)
    expect(latest).toContain(WATCHED)
  })

  it("the behaviour proof asks the function about the watched kind", () => {
    const proof = readFileSync(join(ROOT, "supabase/tests/analytics-facts.behavior.sql"), "utf8")
    expect(proof).toContain(`analytics_run_lane('${HEARTBEAT_SYNC_KIND}', NULL)`)
  })
})
