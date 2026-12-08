import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/** GET /v1/admin/journey/accounts: every account that signed up in a range. */
vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./admin-funnel-fakes.js")).fakeSupabase }))
vi.mock("@/ee/middleware/require-admin.js", async () => ({ requireAdmin: (await import("./admin-funnel-fakes.js")).fakeRequireAdmin }))
vi.mock("@/ee/analytics/facts/refresh.js", async () => ({ readInternalAccounts: (await import("./admin-funnel-fakes.js")).fakeReadInternalAccounts }))

import { adminFunnelRoutes } from "../admin-funnel.js"
import { __clearFunnelCache } from "../../journey/funnel-reads.js"
import { admin, apply, internal, resetFakes, state } from "./admin-funnel-fakes.js"

const fake = { state, apply }

describe("admin funnel routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    resetFakes()
    __clearFunnelCache()
    app = Fastify()
    await app.register(adminFunnelRoutes)
    await app.ready()
  })
  afterEach(async () => {
    await app.close()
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
        // A database before migration 898 answers no pricing column: not counted, never 0.
        { week: "2026-10-05", signedUp: 90, creditsGranted: 70, firstGeneration: 40, pricingOpened: null, checkoutStarted: 5, paid: 2, finished: true },
      ])
      expect(body.biggestDrop).toMatchObject({ from: "first_generation", to: "pricing_opened" })
    })

    it("gives each week's opened pricing once the database answers it", async () => {
      fake.state.rpcs.set("funnel_steps_since", () => ({ data: longAgo, error: null }))
      fake.state.rpcs.set("funnel_accounts", () => ({ data: accounts, error: null }))
      fake.state.rpcs.set("funnel_account_weeks", () => ({ data: [{ ...weeks[0], pricing_opened: 12 }, { ...weeks[0], week: "2026-10-12", pricing_opened: 0 }], error: null }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.json().weeks.map((w: { pricingOpened: number | null }) => w.pricingOpened)).toEqual([12, 0])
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
      // A site an account with no project signed up on is a product too (migration 912).
      fake.state.rpcs.set("funnel_accounts", () => ({ data: { ...accounts, products: ["app", "My App", "my_app", "tools.nodaro.ai", "voice"] }, error: null }))
      const res = await app.inject({ method: "GET", url: URL })
      const listed: string[] = res.json().products
      expect(listed).toEqual(["app", "tools.nodaro.ai", "voice"])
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
})
