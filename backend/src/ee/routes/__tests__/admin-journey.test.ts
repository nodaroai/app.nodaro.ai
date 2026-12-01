import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const fake = vi.hoisted(() => {
  type Result = { data: unknown; error: { code?: string; message: string } | null }
  type Call = { table: string; columns: string; filters: Array<[string, ...unknown[]]> }
  const state = {
    /** table → answer for a select; a function sees the call. */
    tables: new Map<string, (call: Call) => Result>(),
    rpcs: new Map<string, (args: Record<string, unknown>) => Result>(),
    calls: [] as Call[],
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  }
  function from(table: string) {
    const call: Call = { table, columns: "", filters: [] }
    const answer = (): Result => {
      state.calls.push(call)
      const fn = state.tables.get(table)
      return fn ? fn(call) : { data: [], error: null }
    }
    const builder: Record<string, unknown> = {}
    const chain = (name: string) => (...args: unknown[]) => {
      if (name === "select") call.columns = String(args[0] ?? "")
      else call.filters.push([name, ...args])
      return builder
    }
    for (const m of ["select", "eq", "in", "not", "order", "limit"]) builder[m] = chain(m)
    builder.maybeSingle = () => Promise.resolve(answer())
    builder.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject)
    return builder
  }
  const supabase = {
    from,
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args })
      const handler = state.rpcs.get(fn)
      return Promise.resolve(handler ? handler(args) : { data: null, error: null })
    },
  }
  return { state, supabase }
})

const admin = vi.hoisted(() => ({ allow: true, auth: "jwt" }))
const estimate = vi.hoisted(() => ({ fn: vi.fn().mockResolvedValue(["ai video generator"]) }))

vi.mock("@/lib/supabase.js", () => ({ supabase: fake.supabase }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!admin.allow) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/journey/estimated-queries.js", () => ({ estimatedQueries: () => estimate.fn }))
const internal = vi.hoisted(() => ({ ids: ["11111111-1111-4111-8111-111111111111"] as string[], reads: 0 }))
vi.mock("@/ee/analytics/facts/refresh.js", () => ({
  readInternalAccounts: async () => {
    internal.reads += 1
    return internal.ids
  },
}))

import { adminJourneyRoutes, rangeOf, __clearFunnelCache } from "../admin-journey.js"

const USER = "33333333-3333-4333-8333-333333333333"
const SESSION_A = "22222222-2222-4222-8222-222222222222"
const SESSION_B = "44444444-4444-4444-8444-444444444444"

const session = (over: Record<string, unknown>) => ({
  id: SESSION_A,
  started_at: "2026-11-26T07:14:00.000Z",
  last_seen_at: "2026-11-26T07:30:00.000Z",
  site: "nodaro.ai",
  landing_path: "/ai-video-generator",
  referrer_host: "google.com",
  utm_source: "google",
  utm_medium: "cpc",
  utm_campaign: "journey-test",
  utm_term: "ai video",
  gclid: "abc",
  click_id_kind: "gclid",
  channel: "paid-search",
  source: "google",
  country: "IL",
  device: "desktop",
  pageview_count: 3,
  ...over,
})

async function build(): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { authKind: admin.auth })
  })
  await app.register(adminJourneyRoutes)
  await app.ready()
  return app
}

describe("admin journey routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    fake.state.tables.clear()
    fake.state.rpcs.clear()
    fake.state.calls.length = 0
    fake.state.rpcCalls.length = 0
    admin.allow = true
    internal.reads = 0
    estimate.fn.mockClear()
    __clearFunnelCache()
    app = await build()
  })
  afterEach(async () => {
    await app.close()
  })

  describe("GET /v1/admin/users/:id/journey", () => {
    it("refuses a non-admin", async () => {
      admin.allow = false
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/journey` })
      expect(res.statusCode).toBe(403)
    })

    it.each(["api_token", "app_token", "internal"])("refuses an admin's %s: it is one person's visits", async (auth) => {
      admin.auth = auth
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/journey` })
      admin.auth = "jwt"
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe("in_app_only")
    })

    it("refuses an id that is not a uuid", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/admin/users/nope/journey" })
      expect(res.statusCode).toBe(400)
    })

    it("answers 404 for an unknown account", async () => {
      fake.state.tables.set("profiles", () => ({ data: null, error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/journey` })
      expect(res.statusCode).toBe(404)
    })

    it("builds the journey: arrival, exact term from the ad, timing and visits", async () => {
      fake.state.tables.set("profiles", () => ({
        data: { id: USER, email: "a@example.com", created_at: "2026-11-26T07:22:00.000Z", first_touch_channel: "paid-search", first_touch_at: null, last_touch_channel: "direct", last_touch_at: null },
        error: null,
      }))
      fake.state.tables.set("visitor_sessions", () => ({
        data: [session({}), session({ id: SESSION_B, started_at: "2026-11-26T09:02:00.000Z", channel: "direct", utm_term: null, gclid: null, click_id_kind: null })],
        error: null,
      }))
      fake.state.tables.set("pageviews", () => ({
        data: [
          { session_id: SESSION_A, at: "2026-11-26T07:14:00.000Z", site: "nodaro.ai", path: "/ai-video-generator", title: null },
          { session_id: SESSION_B, at: "2026-11-26T09:02:00.000Z", site: "nodaro.ai", path: "/pricing", title: "Pricing" },
        ],
        error: null,
      }))
      fake.state.tables.set("journey_events", () => ({
        data: [
          { session_id: SESSION_A, at: "2026-11-26T07:22:00.000Z", name: "signup", props: {} },
          { session_id: null, at: "2026-11-26T09:06:00.000Z", name: "paid", props: { amount: 12, currency: "usd", variant: "basic" } },
        ],
        error: null,
      }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/journey` })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.unavailable).toBe(false)
      expect(body.arrival).toMatchObject({ channel: "paid-search", campaign: "journey-test", landingPath: "/ai-video-generator" })
      expect(body.search).toEqual({ term: "ai video", fromAd: true })
      expect(body.estimatedQueries).toBeNull()
      expect(estimate.fn).not.toHaveBeenCalled()
      expect(body.where).toEqual({ country: "IL", device: "desktop" })
      expect(body.timing).toMatchObject({ visits: 2, signupAfterMs: 8 * 60_000, paidAfterMs: 112 * 60_000 })
      expect(body.paid).toEqual({ amount: 12, currency: "usd", item: "basic" })
      expect(body.user.lastTouch).toEqual({ channel: "direct", at: null })
      // The payment names no visit: it lands in the visit that started before it.
      expect(body.visits[1].items.map((i: { kind: string; name?: string }) => i.name ?? i.kind)).toEqual(["page", "paid"])
      expect(body.visits[0].items.map((i: { kind: string; name?: string }) => i.name ?? i.kind)).toEqual(["page", "signup"])
    })

    it("asks Search Console only for an organic Google arrival", async () => {
      fake.state.tables.set("profiles", () => ({ data: { id: USER, email: null, created_at: "2026-11-26T08:00:00.000Z", first_touch_channel: null, first_touch_at: null }, error: null }))
      fake.state.tables.set("visitor_sessions", () => ({
        data: [session({ channel: "organic-search", utm_term: null, gclid: null, click_id_kind: null, utm_medium: null, utm_campaign: null })],
        error: null,
      }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/journey` })
      const body = res.json()
      expect(estimate.fn).toHaveBeenCalledWith({ site: "nodaro.ai", landingPath: "/ai-video-generator", at: "2026-11-26T07:14:00.000Z" })
      expect(body.search).toBeNull()
      expect(body.estimatedQueries).toEqual(["ai video generator"])
    })

    it("reads the profile without last touch before migration 795", async () => {
      fake.state.tables.set("profiles", (call) =>
        call.columns.includes("last_touch")
          ? { data: null, error: { code: "42703", message: "column does not exist" } }
          : { data: { id: USER, email: null, created_at: "2026-11-26T08:00:00.000Z", first_touch_channel: "direct", first_touch_at: null }, error: null },
      )
      fake.state.tables.set("visitor_sessions", () => ({ data: null, error: { code: "42P01", message: "relation does not exist" } }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/journey` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: true })
    })
  })

  describe("GET /v1/admin/journey/funnel", () => {
    const answer = {
      visitors: 10_000, signed_up: 800, credits_claimed: 560, first_generation: 230, checkout_started: 46, paid: 23,
      revenue: [{ currency: "usd", amount: 412 }],
      sources: ["google"], campaigns: ["journey-test"], landings: ["/"],
    }

    it("passes the filters to the database and builds the view", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: answer, error: null }))
      fake.state.rpcs.set("journey_channel_mix", (args) => ({
        data: String(args.p_to) === "2026-11-26T00:00:00.000Z"
          ? [{ channel: "organic-search", visitors: 6000, paid: 5 }, { channel: "paid-search", visitors: 1000, paid: 50 }, { channel: "ai-assistant", visitors: 400, paid: 2 }]
          : [{ channel: "organic-search", visitors: 5800, paid: 4 }, { channel: "ai-assistant", visitors: 200, paid: 1 }],
        error: null,
      }))
      const res = await app.inject({
        method: "GET",
        url: "/v1/admin/journey/funnel?from=2026-10-27T00:00:00.000Z&to=2026-11-26T00:00:00.000Z&channel=organic-social,paid-social&source=google",
      })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      const funnelCall = fake.state.rpcCalls.find((c) => c.fn === "journey_funnel")
      expect(funnelCall?.args).toMatchObject({ p_channels: ["organic-social", "paid-social"], p_source: "google", p_campaign: null, p_landing: null })
      expect(body.steps.map((s: { count: number }) => s.count)).toEqual([10_000, 800, 560, 230, 46, 23])
      expect(body.biggestDrop).toMatchObject({ from: "visitors", to: "signed_up", lost: 9200 })
      expect(body.revenue).toEqual([{ currency: "usd", amount: 412 }])
      expect(body.cards.bestPaying.channel).toBe("paid-search")
      expect(body.cards.mostVisitors.channel).toBe("organic-search")
      expect(body.cards.fastestGrowing).toMatchObject({ channel: "ai-assistant", ratio: 2 })
      expect(body.options.campaigns).toEqual(["journey-test"])
    })

    it("refuses a malformed channel or a reversed range", async () => {
      for (const url of [
        "/v1/admin/journey/funnel?channel=Not%20A%20Slug",
        "/v1/admin/journey/funnel?from=2026-11-26T00:00:00.000Z&to=2026-11-01T00:00:00.000Z",
        "/v1/admin/journey/funnel?from=yesterday",
      ]) {
        const res = await app.inject({ method: "GET", url })
        expect(res.statusCode).toBe(400)
      }
    })

    it("says from when visits are recorded: the first production visit", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: answer, error: null }))
      fake.state.tables.set("visitor_sessions", () => ({ data: [{ started_at: "2026-11-20T08:00:00.000Z" }], error: null }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/funnel" })
      expect(res.statusCode).toBe(200)
      expect(res.json().visitsSince).toBe("2026-11-20T08:00:00.000Z")
      const read = fake.state.calls.find((c) => c.table === "visitor_sessions")
      expect(read?.columns).toBe("started_at")
      expect(read?.filters).toEqual([
        ["not", "site", "like", "next.%"],
        ["order", "started_at", { ascending: true }],
        ["limit", 1],
      ])
    })

    it("reads the first visit once, not on every funnel", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: answer, error: null }))
      fake.state.tables.set("visitor_sessions", () => ({ data: [{ started_at: "2026-11-20T08:00:00.000Z" }], error: null }))
      await app.inject({ method: "GET", url: "/v1/admin/journey/funnel" })
      await app.inject({ method: "GET", url: "/v1/admin/journey/funnel?source=google" })
      expect(fake.state.calls.filter((c) => c.table === "visitor_sessions")).toHaveLength(1)
    })

    it("answers visitsSince null with no visit yet", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: answer, error: null }))
      fake.state.tables.set("visitor_sessions", () => ({ data: [], error: null }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/funnel" })
      expect(res.json().visitsSince).toBeNull()
    })

    it("answers visitsSince null before the table exists", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: answer, error: null }))
      fake.state.tables.set("visitor_sessions", () => ({ data: null, error: { code: "PGRST205", message: "Could not find the table" } }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/funnel" })
      expect(res.statusCode).toBe(200)
      expect(res.json().visitsSince).toBeNull()
    })

    it("keeps the funnel when the first visit cannot be read", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: answer, error: null }))
      fake.state.tables.set("visitor_sessions", () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/funnel" })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.visitsSince).toBeNull()
      expect(body.steps.map((s: { count: number }) => s.count)).toEqual([10_000, 800, 560, 230, 46, 23])
    })

    it("answers unavailable before migration 796", async () => {
      fake.state.rpcs.set("journey_funnel", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/funnel" })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: true })
    })
  })

  describe("GET /v1/admin/journey/accounts", () => {
    const accounts = {
      signed_up: 400, credits_granted: 300, credits_withheld: 12, offer_not_taken: 40,
      first_generation: 180, pricing_opened: 0, checkout_started: 20, paid: 9,
      ever: { credits_granted: 320, credits_withheld: 12, offer_not_taken: 30, first_generation: 210, pricing_opened: 0, checkout_started: 26, paid: 14 },
      revenue: [{ currency: "usd", amount: 180 }],
      products: ["app", "voice"],
    }
    const weeks = [{ week: "2026-10-05", signed_up: 90, credits_granted: 70, first_generation: 40, checkout_started: 5, paid: 2 }]
    const URL = "/v1/admin/journey/accounts?from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z"
    const longAgo = { pricing_opened: "2026-01-01T00:00:00+00:00", checkout_started: "2026-01-01T00:00:00+00:00", paid: "2026-01-01T00:00:00+00:00", revenue: "2026-01-01T00:00:00+00:00" }
    const recent = { pricing_opened: null, checkout_started: "2026-11-29T10:00:00+00:00", paid: "2025-06-01T00:00:00+00:00", revenue: "2026-11-29T11:00:00+00:00" }

    it("refuses a non-admin", async () => {
      admin.allow = false
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(403)
      expect(fake.state.rpcCalls).toEqual([])
      expect(internal.reads).toBe(0)
    })

    it.each(["3", "5", "60", "week"])("refuses window=%s", async (w) => {
      const res = await app.inject({ method: "GET", url: `${URL}&window=${w}` })
      expect(res.statusCode).toBe(400)
      expect(fake.state.rpcCalls).toEqual([])
    })

    it("refuses a reversed range or a malformed product", async () => {
      for (const url of [
        "/v1/admin/journey/accounts?from=2026-12-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z",
        `${URL}&product=${encodeURIComponent("a b;")}`,
        `${URL}&product=VOICE`,
        `${URL}&product=my_app`,
      ]) {
        const res = await app.inject({ method: "GET", url })
        expect(res.statusCode).toBe(400)
      }
      expect(fake.state.rpcCalls).toEqual([])
    })

    it("reads the company's own accounts once for every funnel key", async () => {
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      await app.inject({ method: "GET", url: `${URL}&window=7` })
      await app.inject({ method: "GET", url: `${URL}&window=30&product=voice` })
      expect(fake.state.rpcCalls.filter((c) => c.fn === "funnel_accounts")).toHaveLength(2)
      expect(internal.reads).toBe(1)
    })

    it("passes the window, the product and the company's own accounts, and builds the view", async () => {
      fake.state.rpcs.set("funnel_steps_since", () => ({ data: longAgo, error: null }))
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      fake.state.rpcs.set("funnel_account_weeks", () => ({ data: weeks, error: null }))
      const res = await app.inject({ method: "GET", url: `${URL}&window=14&product=voice` })
      expect(res.statusCode).toBe(200)
      const funnel = fake.state.rpcCalls.find((c) => c.fn === "funnel_accounts")
      expect(funnel?.args).toEqual({
        p_from: "2026-11-01T00:00:00.000Z", p_to: "2026-12-01T00:00:00.000Z", p_window_days: 14, p_internal: internal.ids, p_product: "voice",
      })
      const byWeek = fake.state.rpcCalls.find((c) => c.fn === "funnel_account_weeks")
      expect(byWeek?.args).toEqual({
        p_from: "2026-11-01T00:00:00.000Z", p_to: "2026-12-01T00:00:00.000Z", p_window_days: 14, p_internal: internal.ids,
      })
      const body = res.json()
      expect(body.unavailable).toBe(false)
      expect(body.window).toBe(14)
      expect(body.steps.map((s: { count: number }) => s.count)).toEqual([400, 300, 180, 0, 20, 9])
      expect(body.steps[1]).toMatchObject({ withheld: 12, offerNotTaken: 40 })
      expect(body.ever.map((s: { count: number }) => s.count)).toEqual([400, 320, 210, 0, 26, 14])
      expect(body.products).toEqual(["app", "voice"])
      expect(body.weeks).toEqual([
        { week: "2026-10-05", signedUp: 90, creditsGranted: 70, firstGeneration: 40, checkoutStarted: 5, paid: 2, finished: true },
      ])
      expect(body.biggestDrop).toMatchObject({ from: "first_generation", to: "pricing_opened" })
    })

    it("says from when each journey step is counted, and how many accounts have not had the whole window", async () => {
      fake.state.rpcs.set("funnel_steps_since", () => ({ data: recent, error: null }))
      fake.state.rpcs.set("funnel_accounts", () => ({ data: { ...accounts, unfinished: 41 }, error: null }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.stepsSince).toEqual({
        pricing_opened: null, checkout_started: "2026-11-29T10:00:00.000Z", paid: "2025-06-01T00:00:00.000Z", revenue: "2026-11-29T11:00:00.000Z",
      })
      const coverage = Object.fromEntries(body.steps.map((s: { key: string; coverage: string; measuredFrom: string | null }) => [s.key, [s.coverage, s.measuredFrom]]))
      expect(coverage).toEqual({
        signed_up: ["whole", null],
        credits_granted: ["whole", null],
        first_generation: ["whole", null],
        pricing_opened: ["none", null],
        checkout_started: ["since", "2026-11-29T10:00:00.000Z"],
        paid: ["whole", "2025-06-01T00:00:00.000Z"],
      })
      expect(body.revenueMeasured).toEqual({ coverage: "since", measuredFrom: "2026-11-29T11:00:00.000Z" })
      expect(body.unfinished).toBe(41)
      // Compared over the steps counted in full only: first generation 180 → paid 9.
      expect(body.biggestDrop).toMatchObject({ from: "first_generation", to: "paid", lost: 171 })
    })

    it("reads from when the steps are written once, not on every funnel", async () => {
      fake.state.rpcs.set("funnel_steps_since", () => ({ data: recent, error: null }))
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      await app.inject({ method: "GET", url: `${URL}&window=7` })
      await app.inject({ method: "GET", url: `${URL}&window=30` })
      expect(fake.state.rpcCalls.filter((c) => c.fn === "funnel_steps_since")).toHaveLength(1)
    })

    it("keeps the funnel when from when the steps are written cannot be read, and says it is not known", async () => {
      fake.state.rpcs.set("funnel_steps_since", () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }))
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.stepsSince).toBeNull()
      expect(body.steps.filter((s: { coverage: string }) => s.coverage === "unknown").map((s: { key: string }) => s.key)).toEqual([
        "pricing_opened", "checkout_started", "paid",
      ])
      expect(body.revenueMeasured).toEqual({ coverage: "unknown", measuredFrom: null })
      expect(body.steps.map((s: { count: number }) => s.count)).toEqual([400, 300, 180, 0, 20, 9])
    })

    it("lists only the products it accepts, so a listed product can always be picked", async () => {
      fake.state.rpcs.set("funnel_accounts", () => ({ data: { ...accounts, products: ["app", "My App", "my_app", "voice"] }, error: null }))
      const res = await app.inject({ method: "GET", url: URL })
      const listed: string[] = res.json().products
      expect(listed).toEqual(["app", "voice"])
      for (const p of listed) {
        fake.state.rpcCalls.length = 0
        __clearFunnelCache()
        const picked = await app.inject({ method: "GET", url: `${URL}&product=${encodeURIComponent(p)}` })
        expect(picked.statusCode).toBe(200)
      }
    })

    it("defaults to a 7-day window and every product; an empty product is every product", async () => {
      await app.inject({ method: "GET", url: `${URL}&product=` })
      expect(fake.state.rpcCalls.find((c) => c.fn === "funnel_accounts")?.args).toMatchObject({ p_window_days: 7, p_product: null })
    })

    it("caches per window and product", async () => {
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      await app.inject({ method: "GET", url: `${URL}&window=7` })
      await app.inject({ method: "GET", url: `${URL}&window=7` })
      await app.inject({ method: "GET", url: `${URL}&window=30` })
      await app.inject({ method: "GET", url: `${URL}&window=30&product=voice` })
      expect(fake.state.rpcCalls.filter((c) => c.fn === "funnel_accounts")).toHaveLength(3)
    })

    it("answers unavailable when the weekly function is missing", async () => {
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      fake.state.rpcs.set("funnel_account_weeks", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: true })
    })

    it("answers unavailable before migration 891", async () => {
      fake.state.rpcs.set("funnel_accounts", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: true })
    })
  })

  describe("GET /v1/admin/journey/touches", () => {
    it("answers each account's first and last touch", async () => {
      fake.state.tables.set("profiles", () => ({ data: [{ id: USER, first_touch_channel: "paid-search", last_touch_channel: null }], error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/journey/touches?ids=${USER}` })
      expect(res.json()).toEqual({ unavailable: false, users: { [USER]: { first: "paid-search", last: null } } })
    })

    it("refuses a list that is not uuids", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/touches?ids=a,b" })
      expect(res.statusCode).toBe(400)
    })
  })
})

describe("rangeOf", () => {
  const now = Date.parse("2026-11-26T12:00:00.000Z")
  it("defaults to the last 30 days, with the 30 before them", () => {
    expect(rangeOf(undefined, undefined, now)).toEqual({
      from: "2026-10-27T12:00:00.000Z",
      to: "2026-11-26T12:00:00.000Z",
      previousFrom: "2026-09-27T12:00:00.000Z",
    })
  })
  it("refuses more than a year", () => {
    expect(rangeOf("2024-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", now)).toBeNull()
  })
})
