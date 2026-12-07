import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * The product an account signed up through: its earliest non-default project's
 * `app_slug` ("app" for one without), else — no project yet — the tool, else
 * the site, its sign-up page reported (profiles.signup_*, migration 912), else
 * "unknown". The account funnel files accounts by the same rule
 * (funnel_account_facts, migration 912).
 */

interface Project { user_id: string; app_slug: string | null; is_default: boolean | null; created_at: string }
interface Profile { id: string; signup_tool: string | null; signup_site: string | null }

const db = vi.hoisted(() => ({
  projects: [] as Project[],
  profiles: [] as Profile[],
  fail: new Set<string>(),
  reads: [] as string[],
}))

vi.mock("../../../lib/supabase.js", () => {
  function query(table: "projects" | "profiles") {
    const filters: Array<(row: Record<string, unknown>) => boolean> = []
    let limit = Infinity
    const rows = () => {
      db.reads.push(table)
      if (db.fail.has(table)) return { data: null, error: { message: `${table} down` } }
      const all = (db[table] as unknown as Array<Record<string, unknown>>)
        .filter((r) => filters.every((f) => f(r)))
        .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))
      return { data: all.slice(0, limit), error: null }
    }
    const chain = {
      select: () => chain,
      eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), chain),
      in: (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), chain),
      not: (col: string, _op: "is", v: unknown) => (filters.push((r) => r[col] !== v), chain),
      order: () => chain,
      limit: (n: number) => ((limit = n), chain),
      maybeSingle: async () => {
        const res = rows()
        return res.error ? res : { data: res.data![0] ?? null, error: null }
      },
      then: (resolve: (v: unknown) => unknown) => resolve(rows()),
    }
    return chain
  }
  return { supabase: { from: (table: "projects" | "profiles") => query(table) } }
})

import { signupProduct, signupProductOf, signupProductsFor } from "../signup-product.js"

const U = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

beforeEach(() => {
  db.projects = []
  db.profiles = []
  db.fail = new Set()
  db.reads = []
})

describe("signupProductOf — the one rule", () => {
  it("a project names the product, whatever the account signed up on", () => {
    expect(signupProductOf({ appSlug: "recast" }, { tool: "image-upscaler", site: "tools.nodaro.ai" })).toBe("recast")
    expect(signupProductOf({ appSlug: null }, { tool: "image-upscaler", site: "tools.nodaro.ai" })).toBe("app")
  })

  it("no project: the tool, else the site, else unknown", () => {
    expect(signupProductOf(null, { tool: "image-upscaler", site: "tools.nodaro.ai" })).toBe("image-upscaler")
    expect(signupProductOf(null, { tool: null, site: "studio.nodaro.ai" })).toBe("studio.nodaro.ai")
    expect(signupProductOf(null, { tool: null, site: null })).toBe("unknown")
    expect(signupProductOf(null, null)).toBe("unknown")
  })
})

describe("signupProduct", () => {
  it("reads the earliest non-default project and asks nothing else", async () => {
    db.projects = [
      { user_id: U(1), app_slug: "studio", is_default: false, created_at: "2026-12-02T00:00:00Z" },
      { user_id: U(1), app_slug: "recast", is_default: false, created_at: "2026-12-01T00:00:00Z" },
      { user_id: U(1), app_slug: "voice", is_default: true, created_at: "2026-11-30T00:00:00Z" },
    ]
    db.profiles = [{ id: U(1), signup_tool: "image-upscaler", signup_site: "tools.nodaro.ai" }]
    expect(await signupProduct(U(1))).toBe("recast")
    expect(db.reads).toEqual(["projects"])
  })

  it("no project yet: where it signed up", async () => {
    db.profiles = [
      { id: U(1), signup_tool: "image-upscaler", signup_site: "tools.nodaro.ai" },
      { id: U(2), signup_tool: null, signup_site: "studio.nodaro.ai" },
      { id: U(3), signup_tool: null, signup_site: null },
    ]
    expect(await signupProduct(U(1))).toBe("image-upscaler")
    expect(await signupProduct(U(2))).toBe("studio.nodaro.ai")
    expect(await signupProduct(U(3))).toBe("unknown")
    expect(await signupProduct(U(4))).toBe("unknown")
  })

  it("a failed read is unknown, as before", async () => {
    db.fail.add("projects")
    expect(await signupProduct(U(1))).toBe("unknown")
    db.fail = new Set(["profiles"])
    db.profiles = [{ id: U(1), signup_tool: "image-upscaler", signup_site: null }]
    expect(await signupProduct(U(1))).toBe("unknown")
  })
})

describe("signupProductsFor", () => {
  it("one read of the projects, one of the profiles of those without one", async () => {
    db.projects = [
      { user_id: U(1), app_slug: null, is_default: false, created_at: "2026-12-01T00:00:00Z" },
      { user_id: U(2), app_slug: "voice", is_default: false, created_at: "2026-12-01T00:00:00Z" },
      { user_id: U(3), app_slug: "studio", is_default: true, created_at: "2026-12-01T00:00:00Z" },
    ]
    db.profiles = [
      { id: U(1), signup_tool: "image-upscaler", signup_site: "tools.nodaro.ai" },
      { id: U(3), signup_tool: "image-upscaler", signup_site: "tools.nodaro.ai" },
      { id: U(4), signup_tool: null, signup_site: "nodaro.ai" },
    ]
    const got = await signupProductsFor([U(1), U(2), U(3), U(4), U(5)])
    expect(Object.fromEntries(got)).toEqual({ [U(1)]: "app", [U(2)]: "voice", [U(3)]: "image-upscaler", [U(4)]: "nodaro.ai", [U(5)]: "unknown" })
    expect(db.reads).toEqual(["projects", "profiles"])
  })

  it("everyone with a project: the profiles are not read", async () => {
    db.projects = [{ user_id: U(1), app_slug: "voice", is_default: false, created_at: "2026-12-01T00:00:00Z" }]
    expect(Object.fromEntries(await signupProductsFor([U(1)]))).toEqual({ [U(1)]: "voice" })
    expect(db.reads).toEqual(["projects"])
  })

  it("a failed read is unknown for whom it would have named, as before", async () => {
    db.fail.add("projects")
    expect(Object.fromEntries(await signupProductsFor([U(1)]))).toEqual({ [U(1)]: "unknown" })
    db.fail = new Set(["profiles"])
    db.projects = [{ user_id: U(1), app_slug: "voice", is_default: false, created_at: "2026-12-01T00:00:00Z" }]
    db.profiles = [{ id: U(2), signup_tool: "image-upscaler", signup_site: null }]
    expect(Object.fromEntries(await signupProductsFor([U(1), U(2)]))).toEqual({ [U(1)]: "voice", [U(2)]: "unknown" })
  })

  it("no one asked, nothing read", async () => {
    expect((await signupProductsFor([])).size).toBe(0)
    expect(db.reads).toEqual([])
  })
})
