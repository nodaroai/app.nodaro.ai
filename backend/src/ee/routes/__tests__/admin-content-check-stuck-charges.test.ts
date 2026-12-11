/**
 * Admin → Content Check's stuck charges (decided 2026-12-10): the list of kept
 * charges whose settle has not landed, and an admin's two actions on one —
 * settle it now, or refund it.
 *
 * What must hold:
 *  - the list is any admin's (like the page's other reads) and says whether the
 *    caller may act; the two actions move money, so they take the platform
 *    operator's gate (the real one here): on a deployment-payer instance an admin
 *    who is not a configured operator is refused;
 *  - only on a deployment with credits (404 elsewhere);
 *  - every action's audit row is written BEFORE it acts, and an audit row that
 *    cannot be written stops the action (503, nothing done);
 *  - "settle now" runs the same idempotent settle the sweep runs, "refund" the
 *    refund that sets the deliberate-refund precedence first;
 *  - the list carries ids, times, figures and a reason code — no text, no media;
 *  - where provider details are hidden, no answer says a settle waits on the
 *    alternate route (`routed` is answered as `pending`; the audit keeps it);
 *  - a check of another environment, or an unknown one, is 404; ids and bodies are validated.
 */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const OPERATOR_EMAIL = "operator@example.test"

const h = vi.hoisted(() => ({
  admin: true,
  credits: true,
  payer: false,
  email: "operator@example.test",
  order: [] as string[],
  auditFails: false,
  charge: { jobId: "00000000-0000-4000-8000-0000000000a1", chargeKept: null, inGrace: false } as { jobId: string; chargeKept: boolean | null; inGrace: boolean } | null,
  rows: [] as unknown[],
}))

vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), hasCredits: () => h.credits }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: h.email, app_metadata: {} } }, error: null }) } },
  },
}))
// The real platform-operator gate, on what it reads: adminship, whether a deployment payer is active, and the account's email.
vi.mock("@/lib/admin-check.js", () => ({ checkIsAdmin: async () => h.admin }))
vi.mock("@/lib/deployment-payer.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), deploymentPayerActive: () => h.payer }))
vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => {} }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (code: number) => { send: (body: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/lib/content-check-stuck-charges.js", () => ({
  listStuckCharges: vi.fn(async () => h.rows),
  readStuckCharge: vi.fn(async () => h.charge),
  recordStuckChargeAction: vi.fn(async (_admin: string, action: string) => {
    h.order.push(`audit:${action}`)
    if (h.auditFails) throw new Error("Could not write the audit row")
  }),
  recordStuckChargeOutcome: vi.fn(async (_admin: string, action: string, _job: string, _check: string, outcome: string) => {
    h.order.push(`outcome:${action}:${outcome}`)
  }),
}))
const settleFn = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/lib/deferred-child-settlement.js", () => ({ settleFinalizedJobCredits: settleFn }))
const money = vi.hoisted(() => ({
  keepBlockedCharge: vi.fn(async (..._a: unknown[]) => (h.order.push("settle"), "kept")),
  refundKeptCharge: vi.fn(async (..._a: unknown[]) => (h.order.push("refund"), "refunded")),
}))
vi.mock("@/lib/content-check-charge.js", () => money)

import { recordStuckChargeAction, recordStuckChargeOutcome } from "@/ee/lib/content-check-stuck-charges.js"
import { adminContentCheckRoutes } from "../admin-content-check.js"

const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const CHECK = "00000000-0000-4000-8000-0000000000c1"
const JOB = "00000000-0000-4000-8000-0000000000a1"

let app: FastifyInstance

beforeEach(async () => {
  vi.stubEnv("PLATFORM_OPERATOR_EMAILS", OPERATOR_EMAIL)
  h.admin = true
  h.credits = true
  h.payer = false
  h.email = OPERATOR_EMAIL
  h.order = []
  h.auditFails = false
  h.charge = { jobId: JOB, chargeKept: null, inGrace: false }
  h.rows = []
  vi.clearAllMocks()
  app = Fastify()
  app.decorateRequest("userId", null as unknown as string)
  app.addHook("onRequest", async (req) => {
    req.userId = ADMIN
  })
  await app.register(adminContentCheckRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  vi.unstubAllEnvs()
})

const act = (what: "settle" | "refund", payload: unknown = {}, check = CHECK) =>
  app.inject({ method: "POST", url: `/v1/admin/content-check/stuck-charges/${check}/${what}`, payload: payload as Record<string, unknown> })

describe("GET /v1/admin/content-check/stuck-charges", () => {
  it("lists the open kept charges: ids, times, figures and a reason code, nothing else", async () => {
    h.rows = [{ checkId: CHECK, jobId: JOB, blockedAt: "2026-12-10T08:00:00.000Z", ageMinutes: 125, holdCredits: 40, attempts: 3, lastReason: "settle_not_landed", nextRetryAt: "2026-12-10T10:35:00.000Z" }]
    const res = await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges?limit=20" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { rows: h.rows, canAct: true } })
  })

  it("says whether the caller may act: not an admin who is not an operator on a deployment-payer instance", async () => {
    h.payer = true
    h.email = "another-admin@example.test"
    const res = await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges" })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.canAct).toBe(false)
    h.email = OPERATOR_EMAIL
    expect((await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges" })).json().data.canAct).toBe(true)
  })

  it("is refused to a non-admin, absent without credits, and validated", async () => {
    h.admin = false
    expect((await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges" })).statusCode).toBe(403)
    h.admin = true
    h.credits = false
    expect((await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges" })).statusCode).toBe(404)
    h.credits = true
    expect((await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges?limit=0" })).statusCode).toBe(400)
    expect((await app.inject({ method: "GET", url: "/v1/admin/content-check/stuck-charges?prompt=x" })).statusCode).toBe(400)
  })
})

describe("POST /v1/admin/content-check/stuck-charges/:checkId/{settle,refund}", () => {
  it.each([["settle", "content_check_charge_settle", "kept"], ["refund", "content_check_charge_refund", "refunded"]] as const)(
    "%s: the audit row first, then the action, and its outcome",
    async (what, action, outcome) => {
      const res = await act(what)
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ data: { outcome } })
      expect(h.order).toEqual([`audit:${action}`, what, `outcome:${action}:${outcome}`])
      expect(recordStuckChargeAction).toHaveBeenCalledWith(ADMIN, action, JOB, CHECK)
      expect(recordStuckChargeOutcome).toHaveBeenCalledWith(ADMIN, action, JOB, CHECK, outcome)
    },
  )

  it("move money, so they are the platform operator's: on a deployment-payer instance an admin who is not an operator is refused", async () => {
    h.payer = true
    h.email = "another-admin@example.test"
    for (const what of ["settle", "refund"] as const) {
      const res = await act(what)
      expect(res.statusCode, what).toBe(403)
      expect(res.json().error.code).toBe("operator_required")
    }
    expect(recordStuckChargeAction).not.toHaveBeenCalled()
    expect(money.keepBlockedCharge).not.toHaveBeenCalled()
    expect(money.refundKeptCharge).not.toHaveBeenCalled()
    // A configured operator may act.
    h.email = OPERATOR_EMAIL
    expect((await act("settle")).statusCode).toBe(200)
    expect((await act("refund")).statusCode).toBe(200)
    expect(h.order).toEqual([
      "audit:content_check_charge_settle", "settle", "outcome:content_check_charge_settle:kept",
      "audit:content_check_charge_refund", "refund", "outcome:content_check_charge_refund:refunded",
    ])
  })

  it("settle now runs the same settle the sweep runs, with finalize's own step-5 settle", async () => {
    await act("settle")
    expect(money.keepBlockedCharge).toHaveBeenCalledWith(JOB, CHECK, { settle: settleFn })
  })

  it("only an open charge past its grace: a closed one, or one blocked less than five minutes ago, is refused with why", async () => {
    h.charge = { jobId: JOB, chargeKept: true, inGrace: false }
    for (const what of ["settle", "refund"] as const) {
      const res = await act(what)
      expect(res.statusCode).toBe(409)
      expect(res.json().error).toEqual({ code: "charge_closed", message: "This charge is already settled: it was kept." })
    }
    h.charge = { jobId: JOB, chargeKept: false, inGrace: false }
    expect((await act("refund")).json().error.message).toBe("This charge is already closed: it was not kept.")
    h.charge = { jobId: JOB, chargeKept: null, inGrace: true }
    const young = await act("settle")
    expect(young.statusCode).toBe(409)
    expect(young.json().error.code).toBe("charge_in_grace")
    expect(recordStuckChargeAction).not.toHaveBeenCalled()
    expect(money.keepBlockedCharge).not.toHaveBeenCalled()
    expect(money.refundKeptCharge).not.toHaveBeenCalled()
  })

  it("settle now on a charge an earlier decision refunded says so, and its outcome row names it", async () => {
    money.keepBlockedCharge.mockImplementationOnce(async () => (h.order.push("settle"), "refunded-by-earlier-decision"))
    const res = await act("settle")
    expect(res.json()).toEqual({ data: { outcome: "refunded-by-earlier-decision" } })
    expect(recordStuckChargeOutcome).toHaveBeenCalledWith(ADMIN, "content_check_charge_settle", JOB, CHECK, "refunded-by-earlier-decision")
  })

  it("a settle still waiting on the alternate route is answered as such where provider details are shown", async () => {
    for (const value of [undefined, "", "false", "0"]) {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
      money.keepBlockedCharge.mockImplementationOnce(async () => (h.order.push("settle"), "routed"))
      const res = await act("settle")
      expect(res.statusCode).toBe(200)
      expect(res.body).toBe(JSON.stringify({ data: { outcome: "routed" } }))
    }
  })

  it("where provider details are hidden, that settle is answered as one not landed yet; its outcome row keeps what it found", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    money.keepBlockedCharge.mockImplementationOnce(async () => (h.order.push("settle"), "routed"))
    const res = await act("settle")
    expect(res.statusCode).toBe(200)
    expect(res.json()).toStrictEqual({ data: { outcome: "pending" } })
    expect(res.body).not.toContain("routed")
    expect(recordStuckChargeOutcome).toHaveBeenCalledWith(ADMIN, "content_check_charge_settle", JOB, CHECK, "routed")
    // Every other outcome is answered as it is.
    for (const outcome of ["kept", "pending", "refunded-by-earlier-decision", "charged-nothing"]) {
      money.keepBlockedCharge.mockImplementationOnce(async () => (h.order.push("settle"), outcome))
      expect((await act("settle")).json()).toStrictEqual({ data: { outcome } })
    }
    expect((await act("refund")).json()).toStrictEqual({ data: { outcome: "refunded" } })
  })

  it("an audit row that cannot be written stops the action: 503, nothing done", async () => {
    h.auditFails = true
    for (const what of ["settle", "refund"] as const) {
      const res = await act(what)
      expect(res.statusCode).toBe(503)
      expect(res.json().error.code).toBe("audit_unavailable")
    }
    expect(money.keepBlockedCharge).not.toHaveBeenCalled()
    expect(money.refundKeptCharge).not.toHaveBeenCalled()
  })

  it("is refused to a non-admin, absent without credits; an unknown check is 404; ids and bodies are validated", async () => {
    h.admin = false
    expect((await act("refund")).statusCode).toBe(403)
    h.admin = true
    h.credits = false
    expect((await act("refund")).statusCode).toBe(404)
    h.credits = true
    h.charge = null
    expect((await act("settle")).statusCode).toBe(404)
    h.charge = { jobId: JOB, chargeKept: null, inGrace: false }
    expect((await act("settle", {}, "not-a-uuid")).statusCode).toBe(400)
    expect((await act("refund", { amount: 5 })).statusCode).toBe(400)
    expect(money.keepBlockedCharge).not.toHaveBeenCalled()
    expect(money.refundKeptCharge).not.toHaveBeenCalled()
    expect(recordStuckChargeAction).not.toHaveBeenCalled()
  })
})
