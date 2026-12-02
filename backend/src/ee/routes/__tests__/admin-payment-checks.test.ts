import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * Admin → Payment checks, through the real admin gate over the payment-guard
 * tables in memory: who may read the list, what it holds, and releasing a lock.
 */

const ADMIN_ID = "00000000-0000-4000-8000-00000000a001"
const MEMBER_ID = "00000000-0000-4000-8000-00000000a002"

const mocks = vi.hoisted(() => ({ invalidateAccessBlocks: vi.fn() }))

vi.mock("../../../lib/supabase.js", async () => (await import("../../billing/payment-guard/__tests__/harness.js")).supabaseModule())
vi.mock("../../../lib/config.js", () => ({ config: { STRIPE_SECRET_KEY: "sk_test_x", SUPABASE_SERVICE_ROLE_KEY: "k" } }))
vi.mock("../../../lib/access-blocks.js", () => ({ invalidateAccessBlocks: mocks.invalidateAccessBlocks }))
vi.mock("../../../lib/admin-check.js", () => ({ checkIsAdmin: async (userId: string) => userId === "00000000-0000-4000-8000-00000000a001" }))

import {
  BUYER,
  ENV,
  FAKE_VOCABULARY,
  NOW,
  OTHER,
  db,
  dropFakePolicy,
  hoursAgo,
  resetDb,
  rows,
  storedCheck,
  storedLock,
  useFakePolicy,
} from "../../billing/payment-guard/__tests__/harness.js"
import { adminPaymentChecksRoutes } from "../admin-payment-checks.js"

const LOCK = "00000000-0000-4000-8000-0000000010c1"
let app: FastifyInstance

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  resetDb()
  useFakePolicy()
  vi.stubEnv("RUNTIME_ENV", ENV)
  mocks.invalidateAccessBlocks.mockClear()
  db.tables.profiles = [
    { id: BUYER, email: "dana@example.com", created_at: hoursAgo(2) },
    { id: OTHER, email: "noam@example.com", created_at: hoursAgo(2000) },
  ]
  db.tables.admin_actions = []
  app = Fastify()
  // Stands in for the auth hook: the caller's account, as the session names it.
  app.addHook("onRequest", async (req) => {
    const caller = req.headers["x-caller"]
    if (typeof caller === "string") req.userId = caller
  })
  await app.register(adminPaymentChecksRoutes)
})

afterEach(async () => {
  await app.close()
  dropFakePolicy()
  vi.useRealTimers()
})

type ListBody = {
  data: { ready: boolean; truncated: boolean; counts: Record<string, number>; purchases: Array<Record<string, unknown>>; vocabulary: unknown }
}

const list = async (query = "", caller: string | null = ADMIN_ID) => {
  const res = await app.inject({ method: "GET", url: `/v1/admin/payment-checks${query}`, headers: caller ? { "x-caller": caller } : {} })
  return { status: res.statusCode, body: res.json() as ListBody }
}

const release = (id: string, caller: string | null = ADMIN_ID) =>
  app.inject({ method: "POST", url: `/v1/admin/purchase-locks/${id}/release`, headers: caller ? { "x-caller": caller } : {} })

describe("who may use it", () => {
  it("an admin only: nobody signed out, and no other account", async () => {
    expect((await list("", null)).status).toBe(401)
    expect((await list("", MEMBER_ID)).status).toBe(403)
    expect((await release(LOCK, null)).statusCode).toBe(401)
    expect((await release(LOCK, MEMBER_ID)).statusCode).toBe(403)
  })
})

describe("GET /v1/admin/payment-checks", () => {
  beforeEach(() => {
    db.tables.purchase_locks = [storedLock({ id: LOCK })]
    db.tables.payment_checks = [
      storedCheck({ purchase_ref: "pi_locked", amount_minor: 1200, product: "plan", outcome: "locked", rule: "test_rule", refused_by: "other", lock_id: LOCK, occurred_at: hoursAgo(1) }),
      storedCheck({ purchase_ref: "pi_paid", user_id: OTHER, amount_minor: 2900, product: "plan", succeeded: true, outcome: "paid", occurred_at: hoursAgo(3) }),
      storedCheck({ purchase_ref: "pi_old", user_id: OTHER, amount_minor: 1000, product: "credits", occurred_at: hoursAgo(200) }),
      storedCheck({ purchase_ref: "pi_staging", runtime_env: "staging", occurred_at: hoursAgo(1) }),
    ]
  })

  it("lists this install's purchases, newest first, with the account and the lock", async () => {
    const { status, body } = await list()
    expect(status).toBe(200)
    expect(body.data.ready).toBe(true)
    expect(body.data.purchases.map((p) => p.ref)).toEqual(["pi_locked", "pi_paid", "pi_old"])
    expect(body.data.purchases[0]).toMatchObject({ email: "dana@example.com", outcome: "locked", lock: { id: LOCK, active: true } })
    expect(body.data.counts).toEqual({ all: 3, paid: 1, locked: 1, refused: 0, declined: 1 })
  })

  it("bounds the period, searches and narrows", async () => {
    const since = encodeURIComponent(hoursAgo(48))
    expect((await list(`?from=${since}`)).body.data.purchases.map((p) => p.ref)).toEqual(["pi_locked", "pi_paid"])
    expect((await list("?q=noam")).body.data.purchases.map((p) => p.ref)).toEqual(["pi_paid", "pi_old"])
    expect((await list("?q=29")).body.data.purchases.map((p) => p.ref)).toEqual(["pi_paid"])
    const locked = await list("?outcome=locked")
    expect(locked.body.data.purchases.map((p) => p.ref)).toEqual(["pi_locked"])
    expect(locked.body.data.counts.all).toBe(3)
  })

  it("refuses filters it cannot read", async () => {
    expect((await list("?from=yesterday-ish")).status).toBe(400)
    expect((await list("?outcome=everything")).status).toBe(400)
  })

  it("says the tables are not there yet instead of failing", async () => {
    db.missingTables = new Set(["payment_checks", "purchase_locks"])
    const { status, body } = await list()
    expect(status).toBe(200)
    expect(body.data).toMatchObject({ ready: false, purchases: [], counts: { all: 0 } })
    expect(body.data.vocabulary).toEqual(FAKE_VOCABULARY)
  })

  it("carries the registered policy's own words and chart, to draw each path with", async () => {
    const { body } = await list()
    expect(body.data.vocabulary).toEqual(FAKE_VOCABULARY)
  })

  describe("where each buyer came from", () => {
    const visit = (over: Record<string, unknown>) => ({
      id: `vs-${Math.random()}`, user_id: BUYER, started_at: hoursAgo(5), channel: "organic-search", source: "google", country: "KZ", device: "desktop", site: "nodaro.ai", landing_path: "/", ...over,
    })

    it("is the buyer's first tracked visit: its country, device, channel and source", async () => {
      db.tables.visitor_sessions = [
        visit({ started_at: hoursAgo(2), channel: "direct", source: null, country: "US", device: "mobile" }),
        visit({}),
        visit({ user_id: "someone-else", started_at: hoursAgo(50), country: "FR" }),
      ]
      const { body } = await list()
      const byRef = Object.fromEntries(body.data.purchases.map((p) => [p.ref, p.arrival]))
      expect(byRef.pi_locked).toEqual({ country: "KZ", device: "desktop", channel: "organic-search", source: "google" })
      // No tracked visit of that account.
      expect(byRef.pi_paid).toBeNull()
    })

    it("is left out, and the list still answers, when the visits cannot be read or are not there", async () => {
      db.tables.visitor_sessions = [visit({})]
      db.failReads = new Set(["visitor_sessions"])
      const failed = await list()
      expect(failed.status).toBe(200)
      expect(failed.body.data.purchases.map((p) => p.arrival)).toEqual([null, null, null])

      db.failReads = new Set()
      db.missingTables = new Set(["visitor_sessions"])
      const missing = await list()
      expect(missing.status).toBe(200)
      expect(missing.body.data.purchases.map((p) => p.arrival)).toEqual([null, null, null])
    })
  })

  it("carries no words while no policy is registered, and still lists what is on record", async () => {
    dropFakePolicy()
    const { status, body } = await list()
    expect(status).toBe(200)
    expect(body.data.vocabulary).toBeNull()
    expect(body.data.purchases.map((p) => p.ref)).toEqual(["pi_locked", "pi_paid", "pi_old"])
    db.missingTables = new Set(["payment_checks"])
    expect((await list()).body.data).toMatchObject({ ready: false, vocabulary: null })
  })
})

describe("POST /v1/admin/purchase-locks/:id/release", () => {
  beforeEach(() => {
    db.tables.purchase_locks = [storedLock({ id: LOCK })]
  })

  it("ends the lock, records who did it, and refreshes the block lists", async () => {
    const res = await release(LOCK)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { lockId: LOCK, userId: BUYER, released: true } })
    expect(rows("purchase_locks")[0]).toMatchObject({ released_by: ADMIN_ID })
    expect(rows("purchase_locks")[0]?.released_at).not.toBeNull()
    expect(rows("admin_actions")[0]).toMatchObject({ admin_user_id: ADMIN_ID, action: "purchase_lock_release", target_type: "user", target_id: BUYER })
    expect(mocks.invalidateAccessBlocks).toHaveBeenCalledTimes(1)
  })

  it("answers 404 for a lock that is not open", async () => {
    await release(LOCK)
    const again = await release(LOCK)
    expect(again.statusCode).toBe(404)
    expect(again.json()).toMatchObject({ error: { code: "not_found" } })
  })

  it("answers 400 for an id that is not one", async () => {
    expect((await release("not-an-id")).statusCode).toBe(400)
  })
})
