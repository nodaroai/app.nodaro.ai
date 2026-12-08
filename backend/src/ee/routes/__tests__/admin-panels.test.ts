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

import { adminPanelsRoutes } from "../admin-panels.js"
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
