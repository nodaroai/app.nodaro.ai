import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const store = vi.hoisted(() => ({
  upsertSession: vi.fn().mockResolvedValue({ rejected: false, userId: null }),
  insertPageviews: vi.fn().mockResolvedValue(undefined),
  linkVisitor: vi.fn().mockResolvedValue(2),
  hasVisits: vi.fn().mockResolvedValue(true),
  recordJourneyEvent: vi.fn().mockResolvedValue(true),
  refreshTouches: vi.fn().mockResolvedValue(undefined),
  touchSession: vi.fn().mockResolvedValue(true),
}))
vi.mock("@/ee/journey/store.js", () => store)
const profile = vi.hoisted(() => ({ createdAt: new Date().toISOString() }))
vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["from", "select", "eq"]) chain[m] = vi.fn(() => chain)
  chain.maybeSingle = vi.fn(async () => ({ data: { created_at: profile.createdAt }, error: null }))
  return { supabase: chain }
})

import rateLimit from "@fastify/rate-limit"
import { journeyRoutes, signInKind, visitUserOf } from "../journey.js"
import { rateLimitKeyGenerator } from "../../../lib/rate-limit-key.js"

const VISITOR = "11111111-1111-4111-8111-111111111111"
const SESSION = "22222222-2222-4222-8222-222222222222"
const USER = "33333333-3333-4333-8333-333333333333"

async function build(userId: string | null = null): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    if (userId) {
      req.userId = userId
      req.authKind = "jwt"
    }
  })
  await app.register(journeyRoutes)
  await app.ready()
  return app
}

/** A person's browser: the collector drops a batch whose User-Agent is a program's. */
const BROWSER = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" }

describe("POST /v1/journey/collect", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    vi.clearAllMocks()
    app = await build()
  })
  afterEach(async () => {
    await app.close()
  })

  it("stores the visit with how it arrived, and its Nodaro pages only", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/journey/collect",
      headers: { "cf-ipcountry": "IL", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148" },
      payload: {
        visitorId: VISITOR,
        sessionId: SESSION,
        consent: true,
        arrival: { landingUrl: "https://nodaro.ai/?utm_source=google&utm_medium=cpc&utm_campaign=journey-test", referrer: "https://www.google.com/" },
        pages: [
          { url: "https://nodaro.ai/?utm_source=google", title: "Nodaro" },
          { url: "https://evil.example/" },
          { url: "https://nodaro.ai/pricing" },
        ],
      },
    })
    expect(res.statusCode).toBe(204)
    expect(store.upsertSession).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: SESSION,
      visitorId: VISITOR,
      userId: null,
      country: "IL",
      device: "mobile",
      pageviews: 2,
      arrival: expect.objectContaining({ channel: "paid-search", utmCampaign: "journey-test" }),
    }))
    const rows = store.insertPageviews.mock.calls[0]?.[3] as Array<{ path: string }>
    expect(rows.map((r) => r.path)).toEqual(["/", "/pricing"])
  })

  it("writes no page into a visit of another browser", async () => {
    store.upsertSession.mockResolvedValueOnce({ rejected: true, userId: null })
    await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] } })
    expect(store.insertPageviews).not.toHaveBeenCalled()
  })

  it("files the pages under the account the visit belongs to", async () => {
    store.upsertSession.mockResolvedValueOnce({ rejected: false, userId: USER })
    await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] } })
    expect(store.insertPageviews.mock.calls[0]?.[2]).toBe(USER)
  })

  it("keeps no title of an app page", async () => {
    await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://app.nodaro.ai/editor", title: "My secret project" }, { url: "https://nodaro.ai/", title: "Nodaro" }] } })
    const rows = store.insertPageviews.mock.calls[0]?.[3] as Array<{ title: string | null }>
    expect(rows.map((r) => r.title)).toEqual([null, "Nodaro"])
  })

  it("drops a batch without consent, or a malformed one, and still answers 204", async () => {
    for (const payload of [
      { visitorId: VISITOR, sessionId: SESSION, consent: false, pages: [] },
      { visitorId: "nope", sessionId: SESSION, consent: true, pages: [] },
    ]) {
      const res = await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload })
      expect(res.statusCode).toBe(204)
    }
    expect(store.upsertSession).not.toHaveBeenCalled()
  })

  it("drops a crawler's or an automated browser's batch, and still answers 204", async () => {
    const agents = [
      undefined,
      "curl/8.6.0",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    ]
    for (const agent of agents) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/journey/collect",
        headers: agent ? { "user-agent": agent } : {},
        payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] },
      })
      expect(res.statusCode).toBe(204)
    }
    expect(store.upsertSession).not.toHaveBeenCalled()
    expect(store.touchSession).not.toHaveBeenCalled()
  })

  it("never fails the page when the write fails", async () => {
    store.upsertSession.mockRejectedValueOnce(new Error("db down"))
    const res = await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] } })
    expect(res.statusCode).toBe(204)
  })

  it("files a signed-in visitor's visit under the account", async () => {
    await app.close()
    app = await build(USER)
    await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] } })
    expect(store.upsertSession).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }))
  })

  it("files a tool's batch under nobody: an app's token or a personal API token is not the person browsing", async () => {
    for (const authKind of ["app_token", "api_token"] as const) {
      vi.clearAllMocks()
      await app.close()
      app = Fastify()
      app.addHook("preHandler", async (req) => {
        req.userId = USER
        req.authKind = authKind
      })
      await app.register(journeyRoutes)
      await app.ready()
      const res = await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] } })
      expect(res.statusCode, authKind).toBe(204)
      expect(store.upsertSession, authKind).toHaveBeenCalledWith(expect.objectContaining({ userId: null }))
      expect(store.insertPageviews.mock.calls[0]?.[2], authKind).toBeNull()
    }
  })
})

describe("POST /v1/journey/collect: its limit", () => {
  const batch = { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [{ url: "https://nodaro.ai/" }] }

  it("counts after the auth hook: a signed-in visitor on their own, guests and made-up bearers by their network", async () => {
    const app = Fastify()
    await app.register(rateLimit, { global: false, keyGenerator: rateLimitKeyGenerator })
    // Stands in for the auth hook: a session it resolved, anything else a guest.
    app.addHook("preHandler", async (req) => {
      if (req.headers.authorization === "Bearer session") {
        req.userId = USER
        req.authKind = "jwt"
      }
    })
    await app.register(journeyRoutes)
    await app.ready()
    const post = (authorization?: string) =>
      app.inject({ method: "POST", url: "/v1/journey/collect", headers: authorization ? { ...BROWSER, authorization } : BROWSER, payload: batch })
    for (let i = 0; i < 60; i++) expect((await post("Bearer session")).statusCode).toBe(204)
    expect((await post("Bearer session")).statusCode).toBe(429)
    // The guests of the same network have a bucket of their own, which a made-up bearer shares.
    for (let i = 0; i < 59; i++) expect((await post()).statusCode).toBe(204)
    expect((await post("Bearer made-up")).statusCode).toBe(204)
    expect((await post("Bearer made-up-again")).statusCode).toBe(429)
    await app.close()
  })
})

describe("visitUserOf", () => {
  it("is the account of a signed-in browser session only", () => {
    expect(visitUserOf({ authKind: "jwt", userId: USER })).toBe(USER)
    expect(visitUserOf({ authKind: "app_token", userId: USER })).toBeNull()
    expect(visitUserOf({ authKind: "api_token", userId: USER })).toBeNull()
    expect(visitUserOf({ authKind: "billing_key", userId: USER })).toBeNull()
    expect(visitUserOf({ authKind: "internal", userId: USER })).toBeNull()
    expect(visitUserOf({ authKind: undefined, userId: undefined })).toBeNull()
  })
})

describe("POST /v1/journey/collect: heartbeat", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    vi.clearAllMocks()
    app = await build()
  })
  afterEach(async () => {
    await app.close()
  })

  it("moves the visit on to the last interaction, and counts no page", async () => {
    const activeAt = Date.now() - 60_000
    const res = await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [], activeAt } })
    expect(res.statusCode).toBe(204)
    expect(store.touchSession).toHaveBeenCalledWith(SESSION, VISITOR, new Date(activeAt).toISOString())
    expect(store.upsertSession).not.toHaveBeenCalled()
    expect(store.insertPageviews).not.toHaveBeenCalled()
  })

  it("never moves a visit past the server's own time", async () => {
    const before = Date.now()
    await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [], activeAt: before + 6 * 60 * 60 * 1000 } })
    const at = Date.parse(store.touchSession.mock.calls[0]![2] as string)
    expect(at).toBeLessThanOrEqual(Date.now())
  })

  it("does not believe a clock a day off", async () => {
    const before = Date.now()
    await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [], activeAt: before + 3 * 24 * 60 * 60 * 1000 } })
    const at = Date.parse(store.touchSession.mock.calls[0]![2] as string)
    expect(at).toBeGreaterThanOrEqual(before)
    expect(at).toBeLessThan(before + 60_000)
  })

  it("drops a batch with neither pages nor a heartbeat", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [] } })
    expect(res.statusCode).toBe(204)
    expect(store.touchSession).not.toHaveBeenCalled()
    expect(store.upsertSession).not.toHaveBeenCalled()
  })

  it("never fails the page when the heartbeat write fails", async () => {
    store.touchSession.mockRejectedValueOnce(new Error("db down"))
    const res = await app.inject({ method: "POST", url: "/v1/journey/collect", headers: BROWSER, payload: { visitorId: VISITOR, sessionId: SESSION, consent: true, pages: [], activeAt: Date.now() } })
    expect(res.statusCode).toBe(204)
  })
})

describe("signInKind", () => {
  it("is a signup only for an account made in the last day", () => {
    const now = Date.parse("2026-11-27T10:00:00Z")
    expect(signInKind("2026-11-27T09:50:00Z", now)).toBe("signup")
    expect(signInKind("2026-11-26T11:00:00Z", now)).toBe("signup")
    expect(signInKind("2026-11-26T09:00:00Z", now)).toBe("login")
    expect(signInKind(null, now)).toBe("login")
  })
})

describe("POST /v1/journey/identify", () => {
  it("an older account's sign-in is a login, whatever the client says", async () => {
    vi.clearAllMocks()
    profile.createdAt = "2020-01-01T00:00:00Z"
    const app = await build(USER)
    await app.inject({ method: "POST", url: "/v1/journey/identify", payload: { visitorId: VISITOR, kind: "signup" } })
    expect(store.recordJourneyEvent).toHaveBeenCalledWith(USER, "login")
    expect(store.recordJourneyEvent).not.toHaveBeenCalledWith(USER, "signup")
    await app.close()
  })

  it("moves the browser's visits to the account and records a new account's sign-in as its signup", async () => {
    vi.clearAllMocks()
    profile.createdAt = new Date().toISOString()
    const app = await build(USER)
    const res = await app.inject({ method: "POST", url: "/v1/journey/identify", payload: { visitorId: VISITOR } })
    expect(res.json()).toEqual({ linked: true })
    expect(store.linkVisitor).toHaveBeenCalledWith(VISITOR, USER)
    expect(store.recordJourneyEvent).toHaveBeenCalledWith(USER, "signup")
    expect(store.refreshTouches).toHaveBeenCalledWith(USER)
    await app.close()
  })

  it("says the browser is not linked when nothing of it is stored, and records no sign-in", async () => {
    vi.clearAllMocks()
    store.linkVisitor.mockResolvedValueOnce(0)
    store.hasVisits.mockResolvedValueOnce(false)
    const app = await build(USER)
    const res = await app.inject({ method: "POST", url: "/v1/journey/identify", payload: { visitorId: VISITOR } })
    expect(res.json()).toEqual({ linked: false })
    expect(store.recordJourneyEvent).not.toHaveBeenCalled()
    await app.close()
  })

  it("a browser whose visits are all another account's is linked: there is nothing to ask again", async () => {
    vi.clearAllMocks()
    store.linkVisitor.mockResolvedValueOnce(0)
    const app = await build(USER)
    const res = await app.inject({ method: "POST", url: "/v1/journey/identify", payload: { visitorId: VISITOR } })
    expect(res.json()).toEqual({ linked: true })
    await app.close()
  })

  it("says so when the write fails, and never fails the page", async () => {
    vi.clearAllMocks()
    store.linkVisitor.mockRejectedValueOnce(new Error("db down"))
    const app = await build(USER)
    const res = await app.inject({ method: "POST", url: "/v1/journey/identify", payload: { visitorId: VISITOR } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ linked: false })
    await app.close()
  })

  it("needs a signed-in session", async () => {
    const app = await build(null)
    const res = await app.inject({ method: "POST", url: "/v1/journey/identify", payload: { visitorId: VISITOR, kind: "signup" } })
    expect(res.statusCode).toBe(401)
    await app.close()
  })
})
