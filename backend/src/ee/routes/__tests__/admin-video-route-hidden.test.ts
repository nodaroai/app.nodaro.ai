import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * Where a deployment hides its provider details (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts), app.ts registers `adminVideoRouteHoldRoutes` in
 * place of the video route page: a held settlement waits for a decision alone
 * (nothing sweeps it, and its user's reservation stays reserved until it is
 * made), so the held runs stay listed (read only) and the decision stays — for
 * the configured platform operators only, with or without a deployment payer,
 * and answered without the page. Everyone else (another admin included), and a
 * caller whose standing cannot be read, gets the server's own not-found
 * answer, exactly as for a route that does not exist. With the variable unset
 * the page's own route still answers the decision with the page beside it,
 * and the list is not registered.
 */
const h = vi.hoisted(() => ({
  admin: true,
  adminThrows: false,
  payer: false,
  emails: {} as Record<string, string>,
  audits: [] as Record<string, unknown>[],
  ledger: [] as Array<Record<string, unknown>>,
  recover: vi.fn(async (_jobId: string) => true),
  previews: {} as Record<string, { credits: number | null; billedUsd: number | null; quotedUsd: number | null; usedQuote: boolean; anomalous: boolean; routeId: string | undefined }>,
}))

vi.mock("@/lib/video-route-schema.js", () => ({
  videoRouteSchemaState: async () => ({ status: "whole", missing: [], checkInstalled: true }),
}))
vi.mock("@/lib/video-route-resolve.js", () => ({
  resolveRouteLedger: async () => ({ readable: true, resolved: 0, billed: 0 }),
}))
vi.mock("../../billing/video-route-settlement.js", () => ({
  recoverRoutedSettlement: h.recover,
  previewRoutedSettlement: async (jobId: string) => h.previews[jobId] ?? { credits: null, billedUsd: null, quotedUsd: null, usedQuote: false, anomalous: false, routeId: undefined },
  RoutedSettleHeld: class RoutedSettleHeld extends Error {},
}))
vi.mock("@/lib/video-route-host.js", () => ({ HOST_ROUTES_PER_MODEL: true }))
vi.mock("@/lib/deployment-payer.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/deployment-payer.js")>()),
  deploymentPayerActive: () => h.payer,
}))

vi.mock("@/lib/supabase.js", () => ({
  RUNTIME_ENV_NAMEABLE: true,
  supabase: {
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { email: h.emails[id] ?? null, app_metadata: {} } }, error: null }),
      },
    },
    from: (table: string) => {
      if (table === "admin_actions") return { insert: async (row: Record<string, unknown>) => (h.audits.push(row), { error: null }) }
      if (table === "jobs") {
        const q: Record<string, unknown> = {}
        for (const m of ["select", "gte", "not", "eq", "order"]) q[m] = () => q
        q.limit = async () => ({ data: [], error: null })
        return q
      }
      if (table === "video_route_ledger") {
        const where: Record<string, unknown> = {}
        let patch: Record<string, unknown> | null = null
        const anyOf: Record<string, unknown[]> = {}
        const matching = () => h.ledger.filter((r) => Object.entries(where).every(([c, v]) => (r[c] ?? null) === v) && Object.entries(anyOf).every(([c, vs]) => vs.includes(r[c])))
        const q: Record<string, unknown> = {}
        q.eq = (c: string, v: unknown) => ((where[c] = v), q)
        q.is = (c: string, v: null) => ((where[c] = v), q)
        q.in = (c: string, vs: unknown[]) => ((anyOf[c] = vs), q)
        q.order = () => q
        q.update = (row: Record<string, unknown>) => ((patch = row), q)
        q.limit = async () => ({ data: matching(), error: null })
        q.select = () => {
          if (!patch) return q
          const rows = matching()
          for (const r of rows) Object.assign(r, patch)
          return Promise.resolve({ data: rows.map((r) => ({ id: r.id })), error: null })
        }
        return q
      }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      // Nothing saved: every setting reads as its default.
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "is", "in", "order"]) chain[m] = () => chain
      chain.maybeSingle = async () => ({ data: null, error: null })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({
  invalidateSettingsCache: () => {},
  getAppSettings: async () => ({ cost_markup_percent: 0, service_margin_percent: {} }),
}))
vi.mock("../../billing/credits.js", () => ({
  getChargedPriceTable: async () => ({ base: () => undefined, charge: (_id: string, b: number) => b }),
}))
vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: async () => {
    if (h.adminThrows) throw new Error("adminship unreadable")
    return h.admin
  },
}))

const { adminVideoRouteHoldRoutes, adminVideoRouteRoutes } = await import("../admin-video-route.js")
const { getRuntimeEnv } = await import("../../../lib/runtime-env.js")

const OPERATOR = "00000000-0000-4000-8000-0000000000ad"
const OPERATOR_EMAIL = "operator@example.test"
const OTHER_ADMIN = "00000000-0000-4000-8000-0000000000ae"
const JOB = "00000000-0000-4000-8000-0000000000b1"
const URL = "/v1/admin/video-route"
const HOLD_URL = `${URL}/holds/${JOB}`

const UNBILLED_JOB = "00000000-0000-4000-8000-0000000000b2"
const held = () => ({ id: 1, job_id: JOB, env: getRuntimeEnv(), kind: "settle", state: "hold", decision: null, credits: 900, billed_usd: "1.8", quoted_usd: "0.2", note: "9x", detail: { heldAt: "2026-11-26T12:00:00Z" }, created_at: "2026-11-26T11:00:00Z", updated_at: "2026-11-27T00:00:00Z" })
/** A run the route never billed: settled at its quote, or released. */
const unbilled = () => ({ id: 2, job_id: UNBILLED_JOB, env: getRuntimeEnv(), kind: "settle", state: "unbilled", decision: null, credits: null, billed_usd: null, quoted_usd: "0.3", note: null, detail: {}, created_at: "2026-11-27T09:00:00Z", updated_at: "2026-11-27T09:00:00Z" })
const wouldCharge = (credits: number | null) => { h.previews[JOB] = { credits, billedUsd: 1.8, quotedUsd: 0.2, usedQuote: false, anomalous: true, routeId: "r1" } }

const ORIGINAL_OPERATORS = process.env.PLATFORM_OPERATOR_EMAILS
const ORIGINAL_OWNER = process.env.PLATFORM_OWNER_EMAIL

/** An app with the same caller hook as the real one, and `routes` (or none). */
async function appWith(routes?: (app: FastifyInstance) => Promise<void>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  if (routes) await app.register(routes)
  await app.ready()
  return app
}

const decide = (app: FastifyInstance, payload: Record<string, unknown>, user = OPERATOR) =>
  app.inject({ method: "POST", url: HOLD_URL, headers: { "x-user": user }, payload })

const HOLDS_URL = `${URL}/holds`
const listHolds = (app: FastifyInstance, user: string | null = OPERATOR) =>
  app.inject({ method: "GET", url: HOLDS_URL, headers: user === null ? {} : { "x-user": user } })

let app: FastifyInstance

beforeEach(async () => {
  h.admin = true
  h.adminThrows = false
  h.payer = false
  // The host names one operator; every other admin's account carries another address.
  process.env.PLATFORM_OPERATOR_EMAILS = OPERATOR_EMAIL
  h.emails = { [OPERATOR]: OPERATOR_EMAIL, [OTHER_ADMIN]: "admin@example.test" }
  h.audits = []
  h.ledger = [held()]
  h.previews = {}
  h.recover.mockReset().mockResolvedValue(true)
  app = await appWith(adminVideoRouteHoldRoutes)
})

afterEach(async () => {
  await app.close()
  if (ORIGINAL_OPERATORS === undefined) delete process.env.PLATFORM_OPERATOR_EMAILS
  else process.env.PLATFORM_OPERATOR_EMAILS = ORIGINAL_OPERATORS
  if (ORIGINAL_OWNER === undefined) delete process.env.PLATFORM_OWNER_EMAIL
  else process.env.PLATFORM_OWNER_EMAIL = ORIGINAL_OWNER
})

describe("the held-settlement decision, where provider details are hidden", () => {
  it("serves no page: the page and its edits answer not found", async () => {
    for (const [method, url] of [["GET", URL], ["PUT", URL], ["POST", `${URL}/revert`], ["PUT", `${URL}/factors`], ["GET", "/v1/admin/video-routes/switches"], ["PUT", "/v1/admin/video-routes/switches"]] as const) {
      const res = await app.inject({ method, url, headers: { "x-user": OPERATOR }, payload: method === "GET" ? undefined : {} })
      expect(res.statusCode, `${method} ${url}`).toBe(404)
    }
  })

  it("decides for a platform operator, answered without the page", async () => {
    wouldCharge(900)
    const res = await decide(app, { decision: "confirm", expectedChargedCredits: 900 })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { decided: { jobId: JOB, decision: "confirmed", settled: true, chargedCredits: null, heldForTotal: false } } })
    expect(h.ledger[0]).toMatchObject({ state: "retry", decision: "confirmed", decided_by: OPERATOR })
    expect(h.audits.at(-1)).toMatchObject({ action: "confirm_video_route_hold", target_id: JOB, admin_user_id: OPERATOR })
    expect(h.recover.mock.calls).toEqual([[JOB]])
  })

  it("answers a total that moved without the page too", async () => {
    wouldCharge(1500)
    const res = await decide(app, { decision: "confirm", expectedChargedCredits: 900 })
    expect(res.statusCode).toBe(409)
    expect(res.json().data).toEqual({ changed: { jobId: JOB, expectedChargedCredits: 900, wouldCharge: 1500, totalAnomalous: true } })
    expect(h.recover).not.toHaveBeenCalled()
  })

  it("answers anyone else exactly as a server without the route does, and decides nothing", async () => {
    const bare = await appWith()
    const expected = await decide(bare, { decision: "reject" }, "00000000-0000-4000-8000-000000000001")
    await bare.close()
    h.admin = false
    const refused = await decide(app, { decision: "reject" }, "00000000-0000-4000-8000-000000000001")
    expect(refused.statusCode).toBe(404)
    expect(refused.json()).toEqual(expected.json())
    expect(refused.headers["content-type"]).toBe(expected.headers["content-type"])
    // Signed out, the same.
    const anonymous = await app.inject({ method: "POST", url: HOLD_URL, payload: { decision: "reject" } })
    expect(anonymous.statusCode).toBe(404)
    expect(h.ledger[0]).toMatchObject({ state: "hold", decision: null })
    expect(h.audits).toEqual([])
    expect(h.recover).not.toHaveBeenCalled()
  })

  it("answers not found when the caller's standing cannot be read", async () => {
    h.adminThrows = true
    const res = await decide(app, { decision: "reject" })
    expect(res.statusCode).toBe(404)
    expect(h.ledger[0]).toMatchObject({ state: "hold", decision: null })
    expect(h.audits).toEqual([])
  })

  it("with no deployment payer, another admin is answered not found too: no probe tells it whether a job was routed", async () => {
    // The probe: a confirm at a total no run reaches, answered 409 (total changed, wrong decision,
    // nothing held) by a route that admitted every admin, and telling which.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      wouldCharge(900)
      const bare = await appWith()
      const expected = await decide(bare, { decision: "confirm", expectedChargedCredits: 2147483647 }, OTHER_ADMIN)
      await bare.close()
      const probe = await decide(app, { decision: "confirm", expectedChargedCredits: 2147483647 }, OTHER_ADMIN)
      expect(probe.statusCode).toBe(404)
      expect(probe.json()).toEqual(expected.json())
      // Nothing held is answered the same.
      h.ledger = []
      expect((await decide(app, { decision: "reject" }, OTHER_ADMIN)).statusCode).toBe(404)
      expect(h.audits).toEqual([])
      expect(h.recover).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it("with no operator named, nobody decides, the deployment's owner included: every admin is answered not found", async () => {
    delete process.env.PLATFORM_OPERATOR_EMAILS
    // The owner may be one of a customer's own people: the fallback the money gate reads does not count here.
    process.env.PLATFORM_OWNER_EMAIL = OPERATOR_EMAIL
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect((await decide(app, { decision: "reject" })).statusCode).toBe(404)
      expect(h.ledger[0]).toMatchObject({ state: "hold", decision: null })
      expect(h.audits).toEqual([])
    } finally {
      error.mockRestore()
    }
  })

  it("on a deployment-payer instance, only a configured operator's account decides; another admin is answered not found", async () => {
    h.payer = true
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      expect((await decide(app, { decision: "reject" }, OTHER_ADMIN)).statusCode).toBe(404)
      expect(h.ledger[0]).toMatchObject({ state: "hold", decision: null })
      const res = await decide(app, { decision: "reject" })
      expect(res.statusCode).toBe(200)
      expect(res.json().data.decided).toMatchObject({ jobId: JOB, decision: "rejected" })
    } finally {
      warn.mockRestore()
    }
  })
})

describe("the held settlements' list, where provider details are hidden", () => {
  it("lists every held run for a platform operator, read only, each with what its decision needs", async () => {
    h.ledger = [held(), unbilled()]
    wouldCharge(900)
    const before = JSON.stringify(h.ledger)
    const res = await listHolds(app)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      data: {
        holds: [
          { jobId: JOB, kind: "anomaly", credits: 900, billedUsd: 1.8, quotedUsd: 0.2, note: "9x", heldAt: "2026-11-26T12:00:00Z", wouldCharge: 900, wouldLose: null, totalAnomalous: true, decisions: ["confirm", "reject"] },
          { jobId: UNBILLED_JOB, kind: "unbilled", credits: null, billedUsd: null, quotedUsd: 0.3, note: null, heldAt: "2026-11-27T09:00:00Z", wouldCharge: null, wouldLose: null, totalAnomalous: false, decisions: ["quote", "reject"] },
        ],
      },
    })
    // Read only: nothing decided, nothing settled, nothing written.
    expect(JSON.stringify(h.ledger)).toBe(before)
    expect(h.audits).toEqual([])
    expect(h.recover).not.toHaveBeenCalled()
  })

  it("each entry is the page's own (the same read and previews), with the decisions its kind takes", async () => {
    h.ledger = [held(), unbilled()]
    wouldCharge(900)
    const page = await appWith(adminVideoRouteRoutes)
    try {
      const shown = (await page.inject({ method: "GET", url: URL, headers: { "x-user": OPERATOR } })).json().data.holds as unknown[]
      const listed = (await listHolds(app)).json().data.holds as Array<Record<string, unknown>>
      expect(listed.map(({ decisions: _decisions, ...entry }) => entry)).toEqual(shown)
    } finally {
      await page.close()
    }
  })

  it("names the decision a kind takes as the decision route takes it: any other is refused there", async () => {
    h.ledger = [held(), unbilled()]
    wouldCharge(900)
    const listed = (await listHolds(app)).json().data.holds as Array<{ jobId: string; decisions: string[] }>
    const anomaly = listed.find((hold) => hold.jobId === JOB)!
    const other = ["confirm", "quote", "reject"].filter((d) => !anomaly.decisions.includes(d))
    expect(other).toEqual(["quote"])
    const refused = await decide(app, { decision: "quote", expectedChargedCredits: 900 })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error.code).toBe("wrong_decision")
    const unbilledRefused = await app.inject({ method: "POST", url: `${URL}/holds/${UNBILLED_JOB}`, headers: { "x-user": OPERATOR }, payload: { decision: "confirm", expectedChargedCredits: 1 } })
    expect(unbilledRefused.json().error.code).toBe("wrong_decision")
    expect(h.audits).toEqual([])
  })

  it("answers anyone else exactly as a server without the route does", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const bare = await appWith()
      const expected = await listHolds(bare, OTHER_ADMIN)
      await bare.close()
      expect(expected.statusCode).toBe(404)
      // Another admin, with no deployment payer and with one.
      for (const payer of [false, true]) {
        h.payer = payer
        const refused = await listHolds(app, OTHER_ADMIN)
        expect(refused.statusCode).toBe(404)
        expect(refused.json()).toEqual(expected.json())
        expect(refused.headers["content-type"]).toBe(expected.headers["content-type"])
      }
      // Not an admin at all, and signed out.
      h.admin = false
      expect((await listHolds(app, "00000000-0000-4000-8000-000000000001")).json()).toEqual(expected.json())
      expect((await listHolds(app, null)).statusCode).toBe(404)
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it("answers not found when the caller's standing cannot be read, or no operator is named (the owner included)", async () => {
    h.adminThrows = true
    expect((await listHolds(app)).statusCode).toBe(404)
    h.adminThrows = false
    delete process.env.PLATFORM_OPERATOR_EMAILS
    process.env.PLATFORM_OWNER_EMAIL = OPERATOR_EMAIL
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect((await listHolds(app)).statusCode).toBe(404)
    } finally {
      error.mockRestore()
    }
  })
})

describe("the held-settlement decision with the variable unset", () => {
  it("registers no list of its own: the page lists the held runs", async () => {
    const page = await appWith(adminVideoRouteRoutes)
    const bare = await appWith()
    try {
      const expected = await listHolds(bare)
      const res = await listHolds(page)
      expect(res.statusCode).toBe(404)
      expect(res.json()).toEqual(expected.json())
    } finally {
      await page.close()
      await bare.close()
    }
  })

  it("is answered by the page's own route, with the page beside it", async () => {
    const page = await appWith(adminVideoRouteRoutes)
    try {
      wouldCharge(900)
      const res = await decide(page, { decision: "confirm", expectedChargedCredits: 900 })
      expect(res.statusCode).toBe(200)
      const view = (await page.inject({ method: "GET", url: URL, headers: { "x-user": OPERATOR } })).json().data as Record<string, unknown>
      expect(Object.keys(res.json().data)).toEqual([...Object.keys(view), "decided"])
      expect(res.json().data.decided).toEqual({ jobId: JOB, decision: "confirmed", settled: true, chargedCredits: null, heldForTotal: false })
      // Its refusals are the admin gate's, as before.
      h.admin = false
      expect((await decide(page, { decision: "reject" })).statusCode).toBe(403)
    } finally {
      await page.close()
    }
  })
})
