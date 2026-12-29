import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/** GET /v1/admin/journey/chain: the accounts of a range as one chain, in order. */
vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./admin-funnel-fakes.js")).fakeSupabase }))
vi.mock("@/ee/middleware/require-admin.js", async () => ({ requireAdmin: (await import("./admin-funnel-fakes.js")).fakeRequireAdmin }))
vi.mock("@/ee/analytics/facts/refresh.js", async () => ({ readInternalAccounts: (await import("./admin-funnel-fakes.js")).fakeReadInternalAccounts }))

import { adminFunnelRoutes } from "../admin-funnel.js"
import { __clearFunnelCache } from "../../journey/funnel-reads.js"
import { admin, internal, resetFakes, state } from "./admin-funnel-fakes.js"

const URL = "/v1/admin/journey/chain?from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z"
const answer = {
  signed_up: 400,
  unfinished: 30,
  own: { credits_granted: 300, first_generation: 180, pricing_opened: 90, checkout_started: 20, paid: 9 },
  chain: { credits_granted: 300, first_generation: 170, pricing_opened: 60, checkout_started: 12, paid: 6 },
  chain_ever: { credits_granted: 320, first_generation: 200, pricing_opened: 70, checkout_started: 15, paid: 8 },
}
const longAgo = { pricing_opened: "2026-01-01T00:00:00+00:00", checkout_started: "2026-01-01T00:00:00+00:00", paid: "2026-01-01T00:00:00+00:00", revenue: "2026-01-01T00:00:00+00:00" }
const counts = (steps: Array<{ count: number }>) => steps.map((s) => s.count)

describe("GET /v1/admin/journey/chain", () => {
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

  it("gates the separate payment totals, validates dates, and fails closed on a ledger error", async () => {
    const url = URL.replace("/chain", "/payments")
    admin.allow = false
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(403)
    admin.allow = true
    expect((await app.inject({ method: "GET", url: "/v1/admin/journey/payments?from=yesterday" })).statusCode).toBe(400)
    expect(state.calls).toEqual([])
    state.tables.set("transactions", () => ({ data: null, error: { message: "read failed" } }))
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(500)
    state.tables.set("transactions", () => ({ data: [], error: null }))
    expect((await app.inject({ method: "GET", url })).json()).toMatchObject({ firstSubscribers: 0, topUps: 0 })
  })

  it("refuses a non-admin", async () => {
    admin.allow = false
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.statusCode).toBe(403)
    expect(state.rpcCalls).toEqual([])
  })

  it("refuses a window, a range or a moment that is not one", async () => {
    for (const url of [`${URL}&window=5`, "/v1/admin/journey/chain?from=2026-12-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z", `${URL}&asOf=yesterday`]) {
      const res = await app.inject({ method: "GET", url })
      expect(res.statusCode).toBe(400)
    }
    expect(state.rpcCalls).toEqual([])
  })

  it("reads the accounts now, our own left out, and gives the chain in order beside each step on its own", async () => {
    state.rpcs.set("funnel_steps_since", () => ({ data: longAgo, error: null }))
    state.rpcs.set("funnel_account_chain", () => ({ data: answer, error: null }))
    const res = await app.inject({ method: "GET", url: `${URL}&window=14&product=voice` })
    expect(res.statusCode).toBe(200)
    expect(state.rpcCalls.find((c) => c.fn === "funnel_account_chain")?.args).toEqual({
      p_from: "2026-11-01T00:00:00.000Z", p_to: "2026-12-01T00:00:00.000Z", p_window_days: 14, p_internal: internal.ids, p_product: "voice", p_as_of: null,
    })
    const body = res.json()
    expect(body).toMatchObject({ unavailable: false, window: 14, asOf: null, unfinished: 30 })
    expect(body.steps.map((s: { key: string }) => s.key)).toEqual(["signed_up", "credits_granted", "first_generation", "pricing_opened", "checkout_started", "paid"])
    expect(counts(body.steps)).toEqual([400, 300, 170, 60, 12, 6])
    expect(counts(body.ever)).toEqual([400, 320, 200, 70, 15, 8])
    expect(counts(body.own)).toEqual([400, 300, 180, 90, 20, 9])
    expect(body.biggestDrop).toMatchObject({ from: "credits_granted", to: "first_generation", lost: 130 })
  })

  it("reads the accounts as they stood at an earlier moment, cached apart from now", async () => {
    state.rpcs.set("funnel_account_chain", () => ({ data: answer, error: null }))
    const res = await app.inject({ method: "GET", url: `${URL}&asOf=${encodeURIComponent("2026-12-03T10:00:00+02:00")}` })
    await app.inject({ method: "GET", url: URL })
    expect(res.json().asOf).toBe("2026-12-03T08:00:00.000Z")
    const calls = state.rpcCalls.filter((c) => c.fn === "funnel_account_chain")
    expect(calls.map((c) => c.args.p_as_of)).toEqual(["2026-12-03T08:00:00.000Z", null])
  })

  it("counts a step of the chain only from when every step before it is counted", async () => {
    // Pricing is recorded from inside the range, checkout and payments from before it: in the chain
    // a checkout is behind the pricing, so it too is counted only since then. On its own it is whole.
    state.rpcs.set("funnel_steps_since", () => ({
      data: { pricing_opened: "2026-11-10T00:00:00+00:00", checkout_started: "2026-01-01T00:00:00+00:00", paid: "2026-11-20T00:00:00+00:00", revenue: null },
      error: null,
    }))
    state.rpcs.set("funnel_account_chain", () => ({ data: answer, error: null }))
    const body = (await app.inject({ method: "GET", url: URL })).json()
    const cover = (steps: Array<{ key: string; coverage: string; measuredFrom: string | null }>) =>
      Object.fromEntries(steps.map((s) => [s.key, s.coverage === "since" ? s.measuredFrom : s.coverage]))
    expect(cover(body.steps)).toEqual({
      signed_up: "whole", credits_granted: "whole", first_generation: "whole",
      pricing_opened: "2026-11-10T00:00:00.000Z", checkout_started: "2026-11-10T00:00:00.000Z", paid: "2026-11-20T00:00:00.000Z",
    })
    expect(cover(body.own)).toMatchObject({ checkout_started: "whole", paid: "2026-11-20T00:00:00.000Z" })
    // The drop is between the steps counted over the whole range only.
    expect(body.biggestDrop).toMatchObject({ from: "credits_granted", to: "first_generation" })
  })

  it("answers unavailable before migration 911", async () => {
    state.rpcs.set("funnel_account_chain", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
    const res = await app.inject({ method: "GET", url: URL })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ unavailable: true })
  })
})
