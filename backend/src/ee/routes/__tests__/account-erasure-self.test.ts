import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { USER, fakeDeps, world, type World } from "../../lib/account-erasure/__tests__/fake-deps.js"

// The live reads and writes are never reached: every test hands the route an in-memory world.
vi.mock("@/ee/lib/account-erasure/deps.js", () => ({
  liveSelfErasureDeps: () => {
    throw new Error("live deps in a test")
  },
}))

import { accountErasureSelfRoutes } from "../account-erasure-self.js"

let app: FastifyInstance
let w: World

beforeEach(async () => {
  w = world()
  app = Fastify({ logger: false })
  // x-user-id / x-auth-kind stand in for the auth middleware.
  app.addHook("preHandler", async (req) => {
    const id = req.headers["x-user-id"]
    const kind = req.headers["x-auth-kind"]
    if (typeof id === "string") (req as { userId?: string }).userId = id
    if (typeof kind === "string") (req as { authKind?: string }).authKind = kind
  })
  await app.register(async (i) => {
    await accountErasureSelfRoutes(i, { deps: () => fakeDeps(w) })
  })
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

const erase = (payload: unknown, kind = "jwt", id: string | null = USER) =>
  app.inject({
    method: "POST",
    url: "/v1/me/account/erase",
    headers: { ...(id ? { "x-user-id": id } : {}), "x-auth-kind": kind },
    payload: payload as object,
  })

describe("POST /v1/me/account/erase", () => {
  it("is for a signed-in browser session only: no key, app token or anonymous caller", async () => {
    for (const kind of ["api_token", "app_token", "billing_key", "internal"]) {
      expect((await erase({ confirm: "DELETE" }, kind)).statusCode).toBe(401)
    }
    expect((await erase({ confirm: "DELETE" }, "jwt", null)).statusCode).toBe(401)
    expect(w.log).toEqual([])
  })

  it("rejects a missing or wrong confirmation, and touches nothing", async () => {
    for (const payload of [{}, { confirm: "" }, { confirm: "delete" }, { confirm: "DELETE " }, { confirm: 1 }]) {
      const res = await erase(payload)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("confirmation_mismatch")
    }
    expect(w.log).toEqual([])
    expect(w.deleted).toBe(false)
  })

  it("refuses an admin account with a contact-support message", async () => {
    w.selfRoleRefusal = "target_is_admin"
    const res = await erase({ confirm: "DELETE" })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "target_is_admin" })
    expect(res.json().error.message).toMatch(/contact support/i)
    expect(w.deleted).toBe(false)
  })

  it("cancels a live subscription and erases, answering only the outcome", async () => {
    w.liveSubscription = true
    const res = await erase({ confirm: "DELETE" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { status: "erased" } })
    expect(w.log).toContain("cancelSubscriptions")
    expect(w.deleted).toBe(true)
  })

  it("is idempotent: a second call answers already erased", async () => {
    w.columns = w.columns.filter((c) => c.table !== "copilot_turns" && c.table !== "app_earnings")
    expect((await erase({ confirm: "DELETE" })).json().data.status).toBe("erased")
    const again = await erase({ confirm: "DELETE" })
    expect(again.statusCode).toBe(200)
    expect(again.json().data.status).toBe("already_erased")
  })

  it("answers 503 when the erase stopped before the deletion", async () => {
    w.fail = new Set(["deleteStorage"])
    const res = await erase({ confirm: "DELETE" })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("erase_stopped")
    expect(w.deleted).toBe(false)
  })
})
