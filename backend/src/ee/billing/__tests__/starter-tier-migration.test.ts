// @test-watches supabase/migrations/*_starter_tier.sql
/**
 * The Starter tier's migration: tier_config's credits are the code's
 * (TIER_CREDITS), a profile may hold every tier the plans sell, and nothing an
 * existing subscriber has is touched.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { PLAN_KEYS } from "../stripe-catalog.js"
import { TIER_CREDITS } from "../stripe-config.js"

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "../../../../../supabase/migrations")
const file = readdirSync(MIGRATIONS).find((name) => /^\d{3}_starter_tier\.sql$/.test(name))!
const code = readFileSync(join(MIGRATIONS, file), "utf8").replace(/--.*$/gm, "")

describe("the Starter tier's migration", () => {
  it("grants what the code grants", () => {
    const credits = /SELECT 'starter', (\d+), NULL, \d+, t\.features FROM tier_config AS t WHERE t\.tier = 'standard'/.exec(code)?.[1]
    expect(Number(credits)).toBe(TIER_CREDITS.starter)
  })

  it("lets a profile hold every plan, free and enterprise", () => {
    const allowed = [.../CHECK \(tier IN \(([^)]*)\)\)/.exec(code)![1]!.matchAll(/'([a-z]+)'/g)].map((m) => m[1])
    expect(allowed.sort()).toEqual([...PLAN_KEYS, "free", "enterprise"].sort())
  })

  it("changes no row there is", () => {
    expect(code).not.toMatch(/\b(UPDATE|DELETE)\b/)
    expect(code.match(/ON CONFLICT \(tier\) DO NOTHING/g)).toHaveLength(2)
  })
})
