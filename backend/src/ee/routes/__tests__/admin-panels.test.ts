import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ADMIN_UUID = "00000000-0000-4000-8000-000000000002"
const USER_UUID = "00000000-0000-4000-8000-000000000001"

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (
    req: { userId?: string },
    reply: { status: (code: number) => { send: (body: unknown) => unknown } },
  ) => {
    if (req.userId !== ADMIN_UUID) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
    }
  },
}))

import { adminPanelsRoutes, registerProviderDetailsPanelRefusal } from "../admin-panels.js"
import { _resetPluginAdminPanelsForTests, setPluginAdminPanels } from "@/lib/private-plugins/admin-panels-registry.js"

let app: FastifyInstance

beforeEach(async () => {
  _resetPluginAdminPanelsForTests()
  app = Fastify()
  app.addHook("preHandler", async (req) => {
    const userId = req.headers["x-user-id"]
    if (typeof userId === "string") req.userId = userId
  })
  await app.register(adminPanelsRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  _resetPluginAdminPanelsForTests()
  vi.unstubAllEnvs()
})

const list = (userId?: string) =>
  app.inject({ method: "GET", url: "/v1/admin/panels", headers: userId ? { "x-user-id": userId } : {} })

describe("GET /v1/admin/panels", () => {
  it("lists the panels the plugins declared, in order", async () => {
    setPluginAdminPanels([
      { id: "first", title: { en: "First", he: "ראשון" }, route: "/v1/admin/first/panel" },
      { id: "second", title: { en: "Second" }, route: "/v1/admin/second" },
    ])
    const res = await list(ADMIN_UUID)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      data: [
        { id: "first", title: { en: "First", he: "ראשון" }, route: "/v1/admin/first/panel" },
        { id: "second", title: { en: "Second" }, route: "/v1/admin/second" },
      ],
    })
  })

  it("says which panels are marked new, and says nothing of it for the others", async () => {
    setPluginAdminPanels([
      { id: "fresh", title: { en: "Fresh" }, route: "/v1/admin/fresh", isNew: true },
      { id: "old", title: { en: "Old" }, route: "/v1/admin/old", isNew: false },
      { id: "plain", title: { en: "Plain" }, route: "/v1/admin/plain" },
    ])
    expect((await list(ADMIN_UUID)).json()).toEqual({
      data: [
        { id: "fresh", title: { en: "Fresh" }, route: "/v1/admin/fresh", isNew: true },
        { id: "old", title: { en: "Old" }, route: "/v1/admin/old" },
        { id: "plain", title: { en: "Plain" }, route: "/v1/admin/plain" },
      ],
    })
  })

  it("answers an empty list when no plugin declares a panel", async () => {
    const res = await list(ADMIN_UUID)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: [] })
  })

  it("is for admins only", async () => {
    setPluginAdminPanels([{ id: "first", title: { en: "First" }, route: "/v1/admin/first" }])
    expect((await list(USER_UUID)).statusCode).toBe(403)
    expect((await list()).statusCode).toBe(403)
  })

  it("is never cached by a browser or a proxy", async () => {
    const res = await list(ADMIN_UUID)
    expect(res.headers["cache-control"]).toBe("no-store")
  })
})

// ---------------------------------------------------------------------------
// A panel marked `providerDetails`, where the deployment hides its provider
// details (HIDE_PROVIDER_DETAILS, lib/provider-details.ts)
// ---------------------------------------------------------------------------

const MARKED = { id: "route-costs", title: { en: "Route costs" }, route: "/v1/admin/route-costs", providerDetails: true } as const
const SPANNED = { id: "spanned", title: { en: "Spanned" }, route: "/v1/admin/by-name/secret", providerDetails: true } as const
const PLAIN = { id: "plain", title: { en: "Plain" }, route: "/v1/admin/plain" } as const

describe("GET /v1/admin/panels and the providerDetails mark", () => {
  it("unset: lists a marked panel, and never sends the mark", async () => {
    setPluginAdminPanels([MARKED, PLAIN])
    expect((await list(ADMIN_UUID)).json()).toEqual({
      data: [
        { id: "route-costs", title: { en: "Route costs" }, route: "/v1/admin/route-costs" },
        { id: "plain", title: { en: "Plain" }, route: "/v1/admin/plain" },
      ],
    })
  })

  it("hidden: leaves a marked panel out of the menu", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    setPluginAdminPanels([MARKED, PLAIN])
    expect((await list(ADMIN_UUID)).json()).toEqual({ data: [{ id: "plain", title: { en: "Plain" }, route: "/v1/admin/plain" }] })
  })
})

describe("the route of a panel marked providerDetails", () => {
  /**
   * An app built the way app.ts builds it: the host's refusal first, then a
   * plugin from before the mark, which registers its panels' routes (with a
   * hook of its own) whatever the deployment hides.
   */
  async function appWithPluginRoutes(handled: string[]): Promise<FastifyInstance> {
    const built = Fastify()
    registerProviderDetailsPanelRefusal(built)
    await built.register(async (plugin) => {
      plugin.addHook("onRequest", async (req) => {
        handled.push(`hook ${req.method} ${req.url}`)
      })
      const answer = (name: string) => async () => (handled.push(name), { view: name })
      plugin.get("/v1/admin/route-costs", answer("costs"))
      plugin.post("/v1/admin/route-costs", answer("costs-post"))
      plugin.get("/v1/admin/route-costs/:view", answer("costs-view"))
      plugin.get("/v1/admin/by-name/:panel", answer("by-name"))
      plugin.get("/v1/admin/plain", answer("plain"))
    })
    await built.ready()
    return built
  }

  /** The answer of a server where `url` is no route at all. */
  async function unregistered(method: "GET" | "POST", url: string): Promise<{ statusCode: number; body: string; type: unknown }> {
    const bare = Fastify()
    await bare.ready()
    try {
      const res = await bare.inject({ method, url, ...(method === "POST" ? { payload: { lang: "en" } } : {}) })
      return { statusCode: res.statusCode, body: res.body, type: res.headers["content-type"] }
    } finally {
      await bare.close()
    }
  }

  const REFUSED: Array<["GET" | "POST", string]> = [
    ["GET", "/v1/admin/route-costs"],
    ["GET", "/v1/admin/route-costs?lang=he&view=route-costs"],
    ["POST", "/v1/admin/route-costs"],
    ["GET", "/v1/admin/route-costs/by-model"],
    ["GET", "/v1/admin/route%2Dcosts"],
    ["GET", "/v1/admin/by-name/secret"],
  ]

  it("hidden at boot: the route and every path below it answer as a route that does not exist, before the plugin's hook or handler runs", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const handled: string[] = []
    const served = await appWithPluginRoutes(handled)
    try {
      setPluginAdminPanels([MARKED, SPANNED, PLAIN])
      for (const [method, url] of REFUSED) {
        const res = await served.inject({ method, url, ...(method === "POST" ? { payload: { lang: "en" } } : {}) })
        const expected = await unregistered(method, url)
        expect(res.statusCode, `${method} ${url}`).toBe(404)
        expect(res.body, `${method} ${url}`).toBe(expected.body)
        expect(res.headers["content-type"], `${method} ${url}`).toBe(expected.type)
      }
      expect(handled).toEqual([])
      // An unmarked panel's route, and another value of a parameter the marked path spans, are served.
      expect((await served.inject({ method: "GET", url: "/v1/admin/plain" })).json()).toEqual({ view: "plain" })
      expect((await served.inject({ method: "GET", url: "/v1/admin/by-name/other" })).json()).toEqual({ view: "by-name" })
      // A route whose path only begins with the marked one is another route.
      expect((await served.inject({ method: "GET", url: "/v1/admin/route-costs-extra" })).statusCode).toBe(404)
    } finally {
      await served.close()
    }
  })

  it("hidden at boot: reads the panels at request time, as the loader fills them after the refusal is in place", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const handled: string[] = []
    const served = await appWithPluginRoutes(handled)
    try {
      expect((await served.inject({ method: "GET", url: "/v1/admin/route-costs" })).statusCode).toBe(200)
      setPluginAdminPanels([MARKED])
      expect((await served.inject({ method: "GET", url: "/v1/admin/route-costs" })).statusCode).toBe(404)
      // A later load that clears the panels (a failed one) serves the route again, as the plugin registered it.
      _resetPluginAdminPanelsForTests()
      expect((await served.inject({ method: "GET", url: "/v1/admin/route-costs" })).statusCode).toBe(200)
    } finally {
      await served.close()
    }
  })

  it("unset at boot: nothing is added, and the marked panel's routes answer as the plugin registered them", async () => {
    const handled: string[] = []
    const served = await appWithPluginRoutes(handled)
    try {
      setPluginAdminPanels([MARKED, SPANNED, PLAIN])
      for (const [method, url] of REFUSED) {
        const res = await served.inject({ method, url, ...(method === "POST" ? { payload: { lang: "en" } } : {}) })
        expect(res.statusCode, `${method} ${url}`).toBe(200)
      }
      expect(handled.filter((entry) => !entry.startsWith("hook "))).toEqual(["costs", "costs", "costs-post", "costs-view", "costs", "by-name"])
      // Turning the setting on after boot adds nothing either: the refusal is decided once, at boot.
      vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
      expect((await served.inject({ method: "GET", url: "/v1/admin/route-costs" })).statusCode).toBe(200)
    } finally {
      await served.close()
    }
  })
})
