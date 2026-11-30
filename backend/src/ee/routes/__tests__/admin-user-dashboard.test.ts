import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const fake = vi.hoisted(() => {
  type Result = { data: unknown; error: { code?: string; message: string } | null; count?: number | null }
  type Call = { table: string; columns: string; head: boolean; filters: Array<[string, string, unknown]>; range: [number, number] | null }
  const state = {
    /** table → answer for a select; a function sees the call. */
    tables: new Map<string, (call: Call) => Result>(),
    calls: [] as Call[],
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
  return { state, supabase: { from } }
})

const admin = vi.hoisted(() => ({ allow: true, auth: "jwt" }))
const edition = vi.hoisted(() => ({ credits: true }))

vi.mock("@/lib/supabase.js", () => ({ supabase: fake.supabase }))
vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), hasCredits: () => edition.credits }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!admin.allow) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))

import { adminUserDashboardRoutes } from "../admin-user-dashboard.js"

const USER = "33333333-3333-4333-8333-333333333333"
const MISSING_TABLE = { code: "42P01", message: "relation does not exist" }
const recent = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * 60_000).toISOString()

async function build(): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { authKind: admin.auth })
  })
  await app.register(adminUserDashboardRoutes)
  await app.ready()
  return app
}

function knownUser() {
  fake.state.tables.set("profiles", () => ({ data: { id: USER, email: "Ada@Example.com", subscription_credits: 0, topup_credits: 0 }, error: null }))
}

describe("admin user dashboard routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    fake.state.tables.clear()
    fake.state.calls.length = 0
    admin.allow = true
    edition.credits = true
    app = await build()
  })
  afterEach(async () => {
    await app.close()
  })

  it.each(["api_token", "app_token", "internal"])("answers nothing of one person to an admin's %s", async (auth) => {
    admin.auth = auth
    for (const path of ["overview", "visits"]) {
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/${path}` })
      expect([path, res.statusCode, res.json().error.code]).toEqual([path, 403, "in_app_only"])
    }
    admin.auth = "jwt"
  })

  describe("GET /v1/admin/users/:id/visits", () => {
    it("refuses a non-admin", async () => {
      admin.allow = false
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/visits` })
      expect(res.statusCode).toBe(403)
    })

    it.each([`/v1/admin/users/nope/visits`, `/v1/admin/users/${USER}/visits?days=5`, `/v1/admin/users/${USER}/visits?days=all,7`])("refuses %s", async (url) => {
      const res = await app.inject({ method: "GET", url })
      expect(res.statusCode).toBe(400)
    })

    it("answers 404 for an unknown account", async () => {
      fake.state.tables.set("profiles", () => ({ data: null, error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/visits` })
      expect(res.statusCode).toBe(404)
    })

    it("lists the visits with what was made in each, from the period asked for", async () => {
      knownUser()
      fake.state.tables.set("visitor_sessions", () => ({
        data: [{ id: "s1", started_at: recent(30), last_seen_at: recent(10), channel: "organic-search", source: "google", site: "nodaro.ai", landing_path: "/", pageview_count: 4 }],
        error: null,
      }))
      fake.state.tables.set("jobs", () => ({ data: [{ id: "j1", job_type: "image-to-video", status: "completed", created_at: recent(20), completed_at: null, provider_cost: 1, parent_job_id: null }], error: null }))
      fake.state.tables.set("usage_logs", () => ({ data: [{ id: "u1", job_id: "j1", created_at: recent(20), status: "committed", credits_used: 40, credits_charged: 35 }], error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/visits?days=7` })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.unavailable).toBe(false)
      expect(body.visits).toHaveLength(1)
      expect(body.visits[0]).toMatchObject({ id: "s1", durationSeconds: 1200, pageCount: 4, made: { video: 1 }, creditsSpent: 35 })
      expect(body.summary).toMatchObject({ visits: 1, totalSeconds: 1200, creditsSpent: 35 })
      const visitsCall = fake.state.calls.find((c) => c.table === "visitor_sessions")!
      expect(visitsCall.filters.some(([op, col]) => op === "gte" && col === "started_at")).toBe(true)
    })

    it("answers an empty list, not a 500, before the journey tables exist", async () => {
      knownUser()
      fake.state.tables.set("visitor_sessions", () => ({ data: null, error: MISSING_TABLE }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/visits?days=all` })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ unavailable: true, from: null, visits: [] })
    })
  })

  describe("GET /v1/admin/users/:id/overview", () => {
    it("refuses a non-admin and a bad id", async () => {
      admin.allow = false
      expect((await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })).statusCode).toBe(403)
      admin.allow = true
      expect((await app.inject({ method: "GET", url: "/v1/admin/users/x/overview" })).statusCode).toBe(400)
    })

    it("answers 404 for an unknown account", async () => {
      fake.state.tables.set("profiles", () => ({ data: null, error: null }))
      expect((await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })).statusCode).toBe(404)
    })

    it("puts the consent, the jobs summary, the milestones and the health together", async () => {
      knownUser()
      fake.state.tables.set("user_consents", () => ({
        data: { status: "granted", granted_at: recent(600), declined_at: null, withdrawn_at: null, stopped_at: null, times_shown: 2, last_shown_at: recent(600), consent_version: 3, source_app: "app", loops_dirty: true },
        error: null,
      }))
      fake.state.tables.set("jobs", (call) =>
        call.head
          ? { data: null, error: null, count: call.filters.some(([, col]) => col === "status") ? 1 : 4 }
          : { data: [{ id: "j1", job_type: "generate-image", status: "completed", created_at: recent(60), completed_at: recent(59), provider_cost: 0.1, parent_job_id: null }], error: null },
      )
      fake.state.tables.set("share_links", () => ({ data: { created_at: recent(30) }, error: null }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.consent).toMatchObject({ status: "granted", timesShown: 2, consentVersion: 3, syncPending: true })
      expect(body.jobs.allTime).toMatchObject({ total: 4, failed: 1 })
      expect(body.jobs.adminJobsPath).toBe("/admin/jobs?user=ada%40example.com")
      expect(body.milestones.madeSomething.reached).toBe(true)
      expect(body.milestones.sharedResult.reached).toBe(true)
      expect(body.milestones.usedFreeCredits).toEqual({ reached: false, at: null })
      expect(typeof body.health.score).toBe("number")
      expect(body.health.nextAction).toHaveProperty("kind")
      expect(body.health.weekAgo).toHaveProperty("score")
    })

    it("reads a heavy account by counts and limited queries: never the whole job or usage list", async () => {
      knownUser()
      fake.state.tables.set("jobs", (call) =>
        call.head
          ? { data: null, error: null, count: 65_000 }
          : { data: [{ id: "j1", job_type: "generate-image", status: "completed", created_at: recent(60), completed_at: recent(59), provider_cost: 0.1, parent_job_id: null }], error: null },
      )
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })
      expect(res.statusCode).toBe(200)
      expect(fake.state.calls.some((c) => c.table === "usage_logs")).toBe(false)
      const rowReads = fake.state.calls.filter((c) => c.table === "jobs" && !c.head)
      for (const c of rowReads) {
        const limit = c.filters.find(([op]) => op === "limit")
        const size = c.range ? c.range[1] - c.range[0] + 1 : limit ? Number(limit[1]) : Number.POSITIVE_INFINITY
        // A bounded read asks one row past its maximum, to tell whether it was cut.
        expect(size).toBeLessThanOrEqual(501)
      }
      expect(res.json().health.reasons.map((r: { text: string }) => r.text)).toContain("65,000 results succeeded in the last 7 days.")
    })

    it("asks for the first success directly, so failures before it never hide it", async () => {
      knownUser()
      fake.state.tables.set("jobs", (call) => {
        if (call.head) return { data: null, error: null, count: 0 }
        const wantsSuccess = call.filters.some(([op, col, v]) => op === "eq" && col === "status" && v === "completed")
        return wantsSuccess
          ? { data: [{ job_type: "generate-image", created_at: "2026-11-01T10:00:00.000Z", completed_at: "2026-11-01T10:01:00.000Z" }], error: null }
          : { data: [{ id: "f1", job_type: "generate-image", status: "failed", created_at: recent(900), completed_at: null, provider_cost: 0, parent_job_id: null }], error: null }
      })
      const body = (await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })).json()
      expect(body.milestones.madeSomething).toEqual({ reached: true, at: "2026-11-01T10:01:00.000Z" })
      expect(body.health.reasons.map((r: { rule: string }) => r.rule)).not.toContain("never")
    })

    it("does not count visits from before signing up as coming back", async () => {
      fake.state.tables.set("profiles", () => ({ data: { id: USER, email: "a@b.c", created_at: "2026-11-20T10:00:00.000Z", subscription_credits: 0, topup_credits: 0 }, error: null }))
      fake.state.tables.set("visitor_sessions", (call) => {
        const since = call.filters.find(([op, col]) => op === "gte" && col === "started_at")
        const rows = [
          { id: "v1", started_at: "2026-11-18T10:00:00.000Z" },
          { id: "v2", started_at: "2026-11-20T09:00:00.000Z" },
        ].filter((r) => !since || r.started_at >= String(since[2]))
        return { data: rows, error: null }
      })
      const body = (await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })).json()
      expect(body.milestones.cameBack).toEqual({ reached: false, at: null })
    })

    it("tolerates tables that are not in this database yet", async () => {
      knownUser()
      for (const t of ["user_consents", "visitor_sessions", "journey_events", "share_links", "invitations"]) fake.state.tables.set(t, () => ({ data: null, error: MISSING_TABLE }))
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })
      expect(res.statusCode).toBe(200)
      expect(res.json().consent.status).toBe("never-asked")
    })

    it("leaves the free-credit milestone out without credits", async () => {
      edition.credits = false
      knownUser()
      const res = await app.inject({ method: "GET", url: `/v1/admin/users/${USER}/overview` })
      expect(res.statusCode).toBe(200)
      expect(res.json().milestones).not.toHaveProperty("usedFreeCredits")
    })
  })
})
