import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const fake = vi.hoisted(() => {
  type Page = { data: unknown[] | null; error: { code?: string; message: string } | null }
  const state = {
    tables: [] as string[],
    calls: [] as unknown[][],
    pages: [] as Page[],
  }
  function query(): Record<string, (...args: unknown[]) => unknown> {
    const q: Record<string, (...args: unknown[]) => unknown> = {}
    for (const method of ["select", "eq", "gte", "lte", "order"]) {
      q[method] = (...args: unknown[]) => {
        state.calls.push([method, ...args])
        return q
      }
    }
    q.range = (from: unknown, to: unknown) => {
      state.calls.push(["range", from, to])
      return Promise.resolve(state.pages.shift() ?? { data: [], error: null })
    }
    return q
  }
  const supabase = {
    from: (table: string) => {
      state.tables.push(table)
      return query()
    },
  }
  return { state, supabase }
})

const admin = vi.hoisted(() => ({ allow: true }))

vi.mock("@/lib/supabase.js", () => ({ supabase: fake.supabase }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!admin.allow) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))

import { adminConsentCountsRoutes } from "../admin-consent-counts.js"

let app: FastifyInstance

beforeEach(async () => {
  fake.state.tables.length = 0
  fake.state.calls.length = 0
  fake.state.pages.length = 0
  admin.allow = true
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T23:30:00Z") })
  app = Fastify({ logger: false })
  await app.register(adminConsentCountsRoutes)
  await app.ready()
})

afterEach(async () => {
  vi.useRealTimers()
  await app.close()
})

const get = (query = "") => app.inject({ method: "GET", url: `/v1/admin/consent/counts${query}` })

describe("GET /v1/admin/consent/counts", () => {
  it("sums the rows of every day and country into one count per popup, version and event", async () => {
    fake.state.pages.push({
      data: [
        { mode: "in", version: 1, event: "shown", count: 10 },
        { mode: "in", version: 1, event: "shown", count: 5 },
        { mode: "in", version: 2, event: "accept", count: "3" },
        { mode: "no", version: 2, event: "browsed", count: 7 },
        { mode: "in", version: 1, event: "accept", count: 4 },
      ],
      error: null,
    })
    const res = await get("?from=2026-11-01&to=2026-11-30")
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      unavailable: false,
      from: "2026-11-01",
      to: "2026-11-30",
      env: "production",
      rows: [
        { mode: "in", version: 1, event: "accept", count: 4 },
        { mode: "in", version: 1, event: "shown", count: 15 },
        { mode: "in", version: 2, event: "accept", count: 3 },
        { mode: "no", version: 2, event: "browsed", count: 7 },
      ],
    })
    // One query per page, each of this table alone.
    expect(new Set(fake.state.tables)).toEqual(new Set(["consent_counts"]))
  })

  it("reads only the environment and the days asked for, in a total order", async () => {
    await get("?from=2026-11-01&to=2026-11-30&env=staging")
    expect(fake.state.calls).toContainEqual(["select", "mode, version, event, count"])
    expect(fake.state.calls).toContainEqual(["eq", "env", "staging"])
    expect(fake.state.calls).toContainEqual(["gte", "day", "2026-11-01"])
    expect(fake.state.calls).toContainEqual(["lte", "day", "2026-11-30"])
    const order = fake.state.calls.filter((c) => c[0] === "order").map((c) => c[1])
    expect(order.slice(0, 5)).toEqual(["day", "version", "mode", "country", "event"])
  })

  it("reads on past a page of 1000 rows", async () => {
    fake.state.pages.push({ data: Array.from({ length: 1000 }, () => ({ mode: "in", version: 2, event: "shown", count: 1 })), error: null })
    fake.state.pages.push({ data: [{ mode: "in", version: 2, event: "shown", count: 1 }], error: null })
    const res = await get()
    expect(res.json().rows).toEqual([{ mode: "in", version: 2, event: "shown", count: 1001 }])
    expect(fake.state.calls.filter((c) => c[0] === "range")).toEqual([
      ["range", 0, 999],
      ["range", 1000, 1999],
      ["range", 1001, 2000],
    ])
  })

  it("reads production's last 30 days by default, today included, by the UTC date", async () => {
    const res = await get()
    // 2 November to 1 December: thirty days, both ends counted.
    expect(res.json()).toMatchObject({ unavailable: false, from: "2026-11-02", to: "2026-12-01", env: "production", rows: [] })
    expect(fake.state.calls).toContainEqual(["eq", "env", "production"])
  })

  it("refuses a non-admin", async () => {
    admin.allow = false
    const res = await get()
    expect(res.statusCode).toBe(403)
    expect(fake.state.tables).toEqual([])
  })

  it("says the counts are not available before the table reaches the database", async () => {
    for (const code of ["PGRST205", "42P01"]) {
      fake.state.pages.push({ data: null, error: { code, message: "relation \"public.consent_counts\" does not exist" } })
      const res = await get()
      expect(res.statusCode, code).toBe(200)
      expect(res.json(), code).toEqual({ unavailable: true })
    }
  })

  it("fails on any other read error", async () => {
    fake.state.pages.push({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } })
    expect((await get()).statusCode).toBe(500)
  })

  it("refuses a day that is not a date, an environment it does not keep, or a range that runs backwards", async () => {
    for (const query of ["?from=yesterday", "?from=2026-13-01", "?from=2026-11-31", "?to=2026-1-5", "?env=local", "?from=2026-11-30&to=2026-11-01"]) {
      const res = await get(query)
      expect(res.statusCode, query).toBe(400)
      expect(res.json().error.code, query).toBe("validation_error")
    }
    expect(fake.state.tables).toEqual([])
  })
})
