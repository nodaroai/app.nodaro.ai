import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const fake = vi.hoisted(() => {
  type Result = { data: unknown; error: { code?: string; message: string } | null }
  const state = {
    rpcs: new Map<string, (args: Record<string, unknown>) => Result>(),
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    /** profiles select → answer, by the columns asked for. */
    profiles: null as null | ((columns: string) => Result),
  }
  const supabase = {
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args })
      const handler = state.rpcs.get(fn)
      return Promise.resolve(handler ? handler(args) : { data: null, error: null })
    },
    from: (table: string) => ({
      select: (columns: string) => ({
        in: () => Promise.resolve(table === "profiles" && state.profiles ? state.profiles(columns) : { data: [], error: null }),
      }),
    }),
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

import { adminJourneySourcesRoutes, signupRangeOf, __clearSourceGroupsCache } from "../admin-journey-sources.js"

const USER_A = "33333333-3333-4333-8333-333333333333"
const USER_B = "44444444-4444-4444-8444-444444444444"
const MISSING = { data: null, error: { code: "PGRST202", message: "Could not find the function" } }

const GROUPS = [
  { slug: null, visit_channel: null, visit_source: null, signed_up: 40, paid: 1, eligible: 40, active: 6, revenue: [] },
  { slug: "chatgpt-com", visit_channel: null, visit_source: null, signed_up: 2, paid: 1, eligible: 2, active: 1, revenue: [{ currency: "usd", amount: 24, customers: 1 }] },
  { slug: "ai-assistant", visit_channel: "ai-assistant", visit_source: "chatgpt", signed_up: 3, paid: 0, eligible: 0, active: 0, revenue: [] },
  { slug: "ai-assistant", visit_channel: "ai-assistant", visit_source: "claude", signed_up: 1, paid: 0, eligible: 0, active: 0, revenue: [] },
]

async function build(): Promise<FastifyInstance> {
  const app = Fastify()
  await app.register(adminJourneySourcesRoutes)
  await app.ready()
  return app
}

describe("signupRangeOf", () => {
  it("leaves an open end open and refuses a range that runs backwards", () => {
    expect(signupRangeOf(undefined, undefined)).toEqual({ from: null, to: null })
    expect(signupRangeOf("2026-11-01T00:00:00Z", undefined)).toEqual({ from: "2026-11-01T00:00:00.000Z", to: null })
    expect(signupRangeOf("2026-11-02T00:00:00Z", "2026-11-01T00:00:00Z")).toBeNull()
  })
})

describe("admin journey sources routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    fake.state.rpcs.clear()
    fake.state.rpcCalls.length = 0
    fake.state.profiles = null
    admin.allow = true
    __clearSourceGroupsCache()
    app = await build()
  })
  afterEach(async () => {
    await app.close()
  })

  describe("GET /v1/admin/journey/sources", () => {
    it("refuses a non-admin", async () => {
      admin.allow = false
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/sources" })
      expect(res.statusCode).toBe(403)
    })

    it("refuses a range that runs backwards", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/sources?from=2026-11-10T00:00:00Z&to=2026-11-01T00:00:00Z" })
      expect(res.statusCode).toBe(400)
    })

    it("counts each source once, old slugs with new ones, over the sign-up range", async () => {
      fake.state.rpcs.set("journey_source_groups", () => ({ data: GROUPS, error: null }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/sources?from=2026-11-01T00:00:00Z" })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(fake.state.rpcCalls[0]).toEqual({ fn: "journey_source_groups", args: { p_from: "2026-11-01T00:00:00.000Z", p_to: null } })
      expect(body.total).toBe(46)
      expect(body.sources.map((s: { key: string; users: number }) => [s.key, s.users])).toEqual([
        ["ai-assistant:chatgpt", 5],
        ["ai-assistant:claude", 1],
        ["unknown", 40],
      ])
      expect(body.sources[0].revenue).toEqual([{ currency: "usd", amount: 24, customers: 1 }])
    })

    it("says unavailable before the migration", async () => {
      fake.state.rpcs.set("journey_source_groups", () => MISSING)
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/sources" })
      expect(res.json()).toEqual({ unavailable: true })
    })
  })

  describe("GET /v1/admin/journey/sources/members", () => {
    it("asks for the raw groups of the key, in the table's sort and page", async () => {
      fake.state.rpcs.set("journey_source_groups", () => ({ data: GROUPS, error: null }))
      fake.state.rpcs.set("journey_source_members", () => ({ data: { ids: [USER_A, USER_B], total: 5 }, error: null }))
      const res = await app.inject({
        method: "GET",
        url: "/v1/admin/journey/sources/members?key=ai-assistant:chatgpt&sortBy=total_credits&sortDir=asc&page=1&pageSize=2&search=bob",
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: false, ids: [USER_A, USER_B], total: 5 })
      const call = fake.state.rpcCalls.find((c) => c.fn === "journey_source_members")!
      expect(call.args).toEqual({
        p_from: null,
        p_to: null,
        p_groups: [
          { slug: "chatgpt-com", visit_channel: null, visit_source: null },
          { slug: "ai-assistant", visit_channel: "ai-assistant", visit_source: "chatgpt" },
        ],
        p_search: "bob",
        p_sort: "total_credits",
        p_desc: false,
        p_limit: 2,
        p_offset: 2,
      })
    })

    it("a key with no accounts in the range answers empty without asking", async () => {
      fake.state.rpcs.set("journey_source_groups", () => ({ data: GROUPS, error: null }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/sources/members?key=email" })
      expect(res.json()).toEqual({ unavailable: false, ids: [], total: 0 })
      expect(fake.state.rpcCalls.some((c) => c.fn === "journey_source_members")).toBe(false)
    })

    it.each(["unassigned:facebook ads", "paid-social:fb+ig", "referral:50% off", "referral:news/site"])("accepts a raw source key: %s", async (key) => {
      fake.state.rpcs.set("journey_source_groups", () => ({
        data: [{ slug: key.split(":")[0], visit_channel: key.split(":")[0], visit_source: key.slice(key.indexOf(":") + 1), signed_up: 2, paid: 0, eligible: 0, active: 0, revenue: [] }],
        error: null,
      }))
      fake.state.rpcs.set("journey_source_members", () => ({ data: { ids: [USER_A], total: 1 }, error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/journey/sources/members?key=${encodeURIComponent(key)}` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: false, ids: [USER_A], total: 1 })
      // The key itself never reaches the database: only the matching raw groups, as a JSON parameter.
      const call = fake.state.rpcCalls.find((c) => c.fn === "journey_source_members")!
      expect(Object.values(call.args)).not.toContain(key)
    })

    it.each(["", "a".repeat(121), "direct\u0000x", "direct\nx"])("refuses a key that is empty, too long or has control characters", async (key) => {
      const res = await app.inject({ method: "GET", url: `/v1/admin/journey/sources/members?key=${encodeURIComponent(key)}` })
      expect(res.statusCode).toBe(400)
    })

    it("refuses an unknown sort", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/sources/members?key=direct&sortBy=password" })
      expect(res.statusCode).toBe(400)
    })
  })

  describe("GET /v1/admin/journey/first-touches", () => {
    it("classifies each account's first touch and passes its last touch", async () => {
      fake.state.rpcs.set("journey_user_first_touch", () => ({
        data: [
          { id: USER_A, slug: "perplexity-ai", visit_channel: null, visit_source: null, last: "direct" },
          { id: USER_B, slug: null, visit_channel: null, visit_source: null, last: null },
        ],
        error: null,
      }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/journey/first-touches?ids=${USER_A},${USER_B}` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({
        unavailable: false,
        users: {
          [USER_A]: { first: { channel: "ai-assistant", source: "perplexity", key: "ai-assistant:perplexity" }, last: "direct" },
          [USER_B]: { first: null, last: null },
        },
      })
      expect(fake.state.rpcCalls[0]!.args).toEqual({ p_user_ids: [USER_A, USER_B] })
    })

    it("refuses ids that are not uuids", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/first-touches?ids=nope" })
      expect(res.statusCode).toBe(400)
    })

    it("before the migration, reads the profile columns and classifies old slugs the same way", async () => {
      fake.state.rpcs.set("journey_user_first_touch", () => MISSING)
      fake.state.profiles = () => ({
        data: [
          { id: USER_A, first_touch_channel: "chatgpt-com", last_touch_channel: "direct" },
          { id: USER_B, first_touch_channel: "organic-search", last_touch_channel: null },
        ],
        error: null,
      })
      const res = await app.inject({ method: "GET", url: `/v1/admin/journey/first-touches?ids=${USER_A},${USER_B}` })
      expect(res.json()).toEqual({
        unavailable: false,
        users: {
          [USER_A]: { first: { channel: "ai-assistant", source: "chatgpt", key: "ai-assistant:chatgpt" }, last: "direct" },
          [USER_B]: { first: { channel: "organic-search", source: null, key: "organic-search" }, last: null },
        },
      })
    })

    it("says unavailable when not even the profile columns exist", async () => {
      fake.state.rpcs.set("journey_user_first_touch", () => MISSING)
      fake.state.profiles = () => ({ data: null, error: { code: "42703", message: "column does not exist" } })
      const res = await app.inject({ method: "GET", url: `/v1/admin/journey/first-touches?ids=${USER_A}` })
      expect(res.json()).toEqual({ unavailable: true, users: {} })
    })
  })
})
