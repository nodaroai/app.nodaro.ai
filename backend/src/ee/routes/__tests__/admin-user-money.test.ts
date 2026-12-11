import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const fake = vi.hoisted(() => {
  type Result = { data: unknown; error: { code?: string; message: string } | null; count?: number | null }
  type Call = { table: string; columns: string; head: boolean; filters: Array<[string, string, unknown]>; range: [number, number] | null }
  const state = {
    /** table → answer for a select; a function sees the call. */
    tables: new Map<string, (call: Call) => Result>(),
    calls: [] as Call[],
    /** What the database answers of the payment provider's money (analytics_person_money). */
    provider: { data: null, error: { code: "PGRST202", message: "no function" } } as Result,
  }
  function from(table: string) {
    const call: Call = { table, columns: "", head: false, filters: [], range: null }
    const answer = (): Result => {
      state.calls.push(call)
      const fn = state.tables.get(table)
      const result = fn ? fn(call) : { data: call.head ? null : [], error: null, count: call.head ? 0 : null }
      if (call.range && Array.isArray(result.data)) return { ...result, data: result.data.slice(call.range[0], call.range[1] + 1) }
      return result
    }
    const builder: Record<string, unknown> = {}
    const chain = (name: string) => (...args: unknown[]) => {
      if (name === "select") {
        call.columns = String(args[0] ?? "")
        call.head = (args[1] as { head?: boolean } | undefined)?.head === true
      } else if (name === "range") call.range = [Number(args[0]), Number(args[1])]
      else call.filters.push([name, String(args[0]), args[1]])
      return builder
    }
    for (const m of ["select", "eq", "neq", "in", "is", "not", "like", "gt", "gte", "lt", "lte", "order", "limit", "range"]) builder[m] = chain(m)
    builder.maybeSingle = () => {
      const r = answer()
      return Promise.resolve(Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r)
    }
    builder.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject)
    return builder
  }
  return { state, supabase: { from, rpc: async () => state.provider } }
})

const admin = vi.hoisted(() => ({ allow: true, auth: "jwt" }))
const edition = vi.hoisted(() => ({ credits: true }))
const stripe = vi.hoisted(() => ({ list: vi.fn(), customer: "cus_A1" as string | null }))

vi.mock("@/lib/supabase.js", () => ({ supabase: fake.supabase }))
vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), hasCredits: () => edition.credits }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!admin.allow) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/billing/stripe-client.js", () => ({ getStripe: () => ({ invoices: { list: stripe.list } }) }))
vi.mock("@/ee/billing/stripe-customer.js", () => ({ stripeCustomerIdOf: async () => stripe.customer }))

import { adminUserMoneyRoutes } from "../admin-user-money.js"

const USER = "33333333-3333-4333-8333-333333333333"

async function build(): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { authKind: admin.auth })
  })
  await app.register(adminUserMoneyRoutes)
  await app.ready()
  return app
}

/** A moment of the current UTC month. */
const day = (d: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), d)).toISOString()
}

function knownUser() {
  fake.state.tables.set("profiles", () => ({ data: { id: USER }, error: null }))
}

describe("admin user money routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    fake.state.tables.clear()
    fake.state.calls.length = 0
    fake.state.provider = { data: null, error: { code: "PGRST202", message: "no function" } }
    admin.allow = true
    edition.credits = true
    stripe.list.mockReset()
    stripe.customer = "cus_A1"
    app = await build()
  })
  afterEach(async () => {
    await app.close()
  })

  it("is not there without credits (404), like every credit route", async () => {
    edition.credits = false
    const community = await build()
    for (const path of ["profit", "purchases"]) {
      expect((await community.inject({ method: "GET", url: `/v1/admin/users/${USER}/${path}` })).statusCode).toBe(404)
    }
    await community.close()
  })

  it.each(["api_token", "app_token", "internal"])("answers no person's money to an admin's %s", async (auth) => {
    admin.auth = auth
    for (const path of ["profit", "purchases"]) {
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/${path}` })
      expect([path, res.statusCode, res.json().error.code]).toEqual([path, 403, "in_app_only"])
    }
    admin.auth = "jwt"
  })

  describe("GET /v1/admin/users/:id/profit", () => {

    it("refuses a non-admin", async () => {
      admin.allow = false
      expect((await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit` })).statusCode).toBe(403)
    })

    it.each(["/v1/admin/users/x/profit", `/v1/admin/users/${USER}/profit?period=year`])("refuses %s", async (url) => {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(400)
    })

    it("answers 404 for an unknown account", async () => {
      fake.state.tables.set("profiles", () => ({ data: null, error: null }))
      expect((await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit` })).statusCode).toBe(404)
    })

    it("adds up the period's money, cost and credits, with fees unknown", async () => {
      knownUser()
      fake.state.tables.set("transactions", () => ({
        data: [{ id: "t1", stripe_transaction_id: "pi_live", type: "topup", amount_usd: "20.00", credits_granted: 2000, tier: null, status: "completed", created_at: day(1), receipt_url: null }],
        error: null,
      }))
      fake.state.tables.set("journey_events", () => ({ data: [{ once_key: "paid:pi_live", at: day(1), props: { category: "credit_pack" } }], error: null }))
      fake.state.tables.set("jobs", () => ({ data: [{ id: "j1", job_type: "generate-image", status: "completed", created_at: day(1), completed_at: null, provider_cost: "0.5", parent_job_id: null }], error: null }))
      fake.state.tables.set("usage_logs", () => ({ data: [{ id: "u1", job_id: "j1", created_at: day(1), status: "committed", credits_used: 10, credits_charged: 10 }], error: null }))
      fake.state.tables.set("credit_transactions", () => ({ data: [{ id: "c1", created_at: day(1), amount: 2000, source: "one_time_purchase", balance_after: 2000, job_id: null }], error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=this-month` })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body).toMatchObject({ period: "this-month", revenue: 20, fees: null, profitExcludesFees: true, cost: { succeeded: 0.5, total: 0.5 }, profit: 19.5 })
      expect(body.credits).toEqual({ received: { plan: 0, topUps: 2000, freeGrant: 0, other: 0 }, used: 10 })
      expect(body.trend).toHaveLength(6)
      // The tracking start is the first live payment step, never the first visit.
      expect(fake.state.calls.some((c) => c.table === "visitor_sessions")).toBe(false)
      const start = fake.state.calls.find((c) => c.table === "journey_events" && c.filters.some(([op]) => op === "like"))!
      expect(start.filters).toContainEqual(["not", "once_key", "like"])
    })

    it("takes the fees from what Stripe itself has, and says whether the payments are the same there", async () => {
      knownUser()
      fake.state.tables.set("transactions", () => ({
        data: [{ id: "t1", stripe_transaction_id: "pi_live", type: "topup", amount_usd: "20.00", credits_granted: 2000, tier: null, status: "completed", created_at: day(1), receipt_url: null }],
        error: null,
      }))
      const until = new Date().toISOString()
      const row = { currency: "usd", paid_minor: 2000, returned_minor: 0, fees_minor: 88, net_minor: 1912 }
      fake.state.provider = { data: { until, period: [row], all: [row] }, error: null }
      const body = (await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=this-month` })).json()
      expect(body).toMatchObject({ revenue: 20, fees: 0.88, profitExcludesFees: true, provider: { until, recorded: 20, provider: 20, matches: true } })
      expect(body.feesNote).toContain(until.slice(0, 10))
    })

    it("answers without the fees when they cannot be read", async () => {
      knownUser()
      const body = (await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=this-month` })).json()
      expect(body).toMatchObject({ fees: null, provider: null })
      expect(body.feesNote).toContain("not here yet")
    })

    it("counts a refund and a payment with no step, flagging the unproven revenue", async () => {
      knownUser()
      fake.state.tables.set("transactions", () => ({
        data: [
          { id: "t1", stripe_transaction_id: "pi_nostep", type: "topup", amount_usd: 20, credits_granted: 2000, tier: null, status: "completed", created_at: day(1), receipt_url: null },
          { id: "t2", stripe_transaction_id: "re_1", type: "refund", amount_usd: -5, credits_granted: -500, tier: null, status: "completed", created_at: day(1), receipt_url: null },
        ],
        error: null,
      }))
      const body = (await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=this-month` })).json()
      expect(body).toMatchObject({ revenue: 20, revenueUnverified: 20, refunds: 5, netRevenue: 15, testPaymentsExcluded: 0 })
    })

    it("answers zeros, not a 500, before the journey tables exist", async () => {
      knownUser()
      for (const t of ["journey_events", "visitor_sessions"]) fake.state.tables.set(t, () => ({ data: null, error: { code: "42P01", message: "missing" } }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=all` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ revenue: 0, cost: { total: 0 } })
    })

    describe("where provider details are hidden (HIDE_PROVIDER_DETAILS)", () => {
      const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
      afterEach(() => {
        if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
        else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
      })

      /** The fields of the answer that come from what the account's jobs cost the platform. */
      const COST_FIELDS = ["cost", "freeCreditCost", "freeCreditCostBasis", "profit", "profitExcludesFees"]
      const SHAPE = [
        "unavailable", "period", "from", "to", "currency", "revenue", "revenueUnverified", "refunds", "testPaymentsExcluded", "fees", "feesNote", "provider",
        "netRevenue", "cost", "freeCreditCost", "freeCreditCostBasis", "profit", "profitExcludesFees", "credits", "byKind", "trend", "truncated",
      ]

      function paidAndRan(): void {
        knownUser()
        fake.state.tables.set("transactions", () => ({
          data: [{ id: "t1", stripe_transaction_id: "pi_live", type: "topup", amount_usd: "20.00", credits_granted: 2000, tier: null, status: "completed", created_at: day(1), receipt_url: null }],
          error: null,
        }))
        fake.state.tables.set("journey_events", () => ({ data: [{ once_key: "paid:pi_live", at: day(1), props: { category: "credit_pack" } }], error: null }))
        fake.state.tables.set("jobs", () => ({ data: [{ id: "j1", job_type: "generate-image", status: "completed", created_at: day(1), completed_at: null, provider_cost: "0.5", parent_job_id: null }], error: null }))
        fake.state.tables.set("usage_logs", () => ({ data: [{ id: "u1", job_id: "j1", created_at: day(1), status: "committed", credits_used: 10, credits_charged: 10 }], error: null }))
        fake.state.tables.set("credit_transactions", () => ({ data: [{ id: "c1", created_at: day(1), amount: 2000, source: "one_time_purchase", balance_after: 2000, job_id: null }], error: null }))
      }

      const profitOf = async () => {
        const { to: _to, ...rest } = (await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=this-month` })).json()
        return rest as Record<string, unknown> & { byKind: Record<string, unknown>[]; trend: Record<string, unknown>[] }
      }

      it("unset: the cost, the free credits' cost and the profit, in today's shape", async () => {
        delete process.env.HIDE_PROVIDER_DETAILS
        paidAndRan()
        const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/profit?period=this-month` })
        const body = res.json()
        expect(Object.keys(body)).toEqual(SHAPE)
        expect(body).toMatchObject({ cost: { succeeded: 0.5, failed: 0, open: 0, total: 0.5 }, profit: 19.5, profitExcludesFees: true })
        expect(body.byKind.find((k: { kind: string }) => k.kind === "image")).toEqual({ kind: "image", count: 1, credits: 10, cost: 0.5 })
        for (const month of body.trend) expect(Object.keys(month)).toEqual(["month", "revenue", "refunds", "cost"])
      })

      it.each(["", "false", "0"])("HIDE_PROVIDER_DETAILS=%j: byte for byte the answer unset gives", async (value) => {
        // One moment for both answers: the period's end is read off the clock.
        vi.useFakeTimers({ toFake: ["Date"] })
        try {
          vi.setSystemTime(new Date("2026-12-11T12:00:00.000Z"))
          paidAndRan()
          const url = `/v1/admin/users/${USER}/profit?period=this-month`
          vi.stubEnv("HIDE_PROVIDER_DETAILS", undefined)
          const unset = (await app.inject({ method: "GET", url })).body
          vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
          const off = (await app.inject({ method: "GET", url })).body
          expect(off).toBe(unset)
          expect(JSON.parse(off)).toMatchObject({ cost: { total: 0.5 }, freeCreditCost: 0, profit: 19.5, profitExcludesFees: true })
        } finally {
          vi.useRealTimers()
          vi.unstubAllEnvs()
        }
      })

      it("hidden: what the account paid and its credits, nothing its jobs cost the platform", async () => {
        paidAndRan()
        process.env.HIDE_PROVIDER_DETAILS = "true"
        const hidden = await profitOf()
        delete process.env.HIDE_PROVIDER_DETAILS
        const shown = await profitOf()
        const kept = Object.fromEntries(Object.entries(shown).filter(([key]) => !COST_FIELDS.includes(key)))
        expect(hidden).toEqual({
          ...kept,
          byKind: shown.byKind.map(({ cost: _cost, ...row }) => row),
          trend: shown.trend.map(({ cost: _cost, ...month }) => month),
        })
        expect(Object.keys(hidden)).toEqual(SHAPE.filter((key) => key !== "to" && !COST_FIELDS.includes(key)))
        expect(hidden).toMatchObject({ revenue: 20, netRevenue: 20, credits: { received: { plan: 0, topUps: 2000, freeGrant: 0, other: 0 }, used: 10 } })
      })
    })
  })

  describe("GET /v1/admin/users/:id/purchases", () => {
    it("refuses a non-admin and a bad id", async () => {
      admin.allow = false
      expect((await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/purchases` })).statusCode).toBe(403)
      admin.allow = true
      expect((await app.inject({ method: "GET", url: "/v1/admin/users/x/purchases" })).statusCode).toBe(400)
    })

    it("lists the purchases with their invoice and Stripe links", async () => {
      knownUser()
      fake.state.tables.set("transactions", () => ({
        data: [{ id: "t1", stripe_transaction_id: "in_1", type: "subscription", amount_usd: 29, credits_granted: 4000, tier: "creator", status: "completed", created_at: day(1), receipt_url: null }],
        error: null,
      }))
      fake.state.tables.set("subscriptions", () => ({
        data: [{ id: "s", stripe_subscription_id: "sub_1", tier: "creator", status: "active", created_at: day(1), current_period_start: day(1), current_period_end: null }],
        error: null,
      }))
      stripe.list.mockResolvedValue({
        data: [{ id: "in_1", status: "paid", number: "N-1", created: 1, total: 2900, currency: "usd", livemode: true, invoice_pdf: "https://pay.stripe.com/pdf", hosted_invoice_url: "https://invoice.stripe.com/i", description: null, lines: { data: [{ description: "Creator plan" }] } }],
      })
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/purchases` })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.purchases[0]).toMatchObject({ kind: "plan", amount: 29, description: "Creator plan", documentUrl: "https://invoice.stripe.com/i", stripeUrl: "https://dashboard.stripe.com/invoices/in_1" })
      expect(body.customer.stripeUrl).toBe("https://dashboard.stripe.com/customers/cus_A1")
      expect(body.subscription).toMatchObject({ id: "sub_1", boughtAt: day(1), stripeUrl: "https://dashboard.stripe.com/subscriptions/sub_1" })
      expect(body.invoicesUnavailable).toBe(false)
    })

    it("still lists the stored payments when Stripe cannot be read", async () => {
      knownUser()
      fake.state.tables.set("transactions", () => ({
        data: [{ id: "t1", stripe_transaction_id: "pi_1", type: "topup", amount_usd: 10, credits_granted: 1000, tier: null, status: "completed", created_at: day(1), receipt_url: "https://pay.stripe.com/receipts/r" }],
        error: null,
      }))
      stripe.list.mockRejectedValue(new Error("stripe down"))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/purchases` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ invoicesUnavailable: true, purchases: [{ kind: "credits", documentUrl: "https://pay.stripe.com/receipts/r" }] })
    })

    it("answers an empty list for an account that never paid", async () => {
      knownUser()
      stripe.customer = null
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/purchases` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ purchases: [], customer: null, subscription: null })
      expect(stripe.list).not.toHaveBeenCalled()
    })
  })
})
