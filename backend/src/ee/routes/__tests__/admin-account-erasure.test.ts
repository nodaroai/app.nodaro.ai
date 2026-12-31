import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { ADMIN, EMAIL, USER, fakeDeps, world, type World } from "../../lib/account-erasure/__tests__/fake-deps.js"

const NON_ADMIN = "00000000-0000-4000-8000-000000000001"

// The live reads and writes are never reached: every test hands the route an in-memory world.
vi.mock("@/ee/lib/account-erasure/deps.js", () => ({
  liveErasureDeps: () => {
    throw new Error("live deps in a test")
  },
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (req: { userId?: string }, reply: { status: (c: number) => { send: (b: unknown) => void } }) => {
    if (req.userId !== ADMIN) reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))

import { adminAccountErasureRoutes } from "../admin-account-erasure.js"

let app: FastifyInstance
let w: World

beforeEach(async () => {
  w = world()
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const h = req.headers["x-user-id"]
    if (typeof h === "string") (req as { userId?: string }).userId = h
  })
  await app.register(async (i) => {
    await adminAccountErasureRoutes(i, { deps: () => fakeDeps(w) })
  })
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

const url = `/v1/admin/users/${USER}/erasure`
const get = (as = ADMIN) => app.inject({ method: "GET", url, headers: { "x-user-id": as } })
const post = (payload: unknown, as = ADMIN) => app.inject({ method: "POST", url, headers: { "x-user-id": as }, payload: payload as object })

describe("admin account erasure routes", () => {
  it("are admin-only", async () => {
    expect((await get(NON_ADMIN)).statusCode).toBe(403)
    expect((await post({ confirm: EMAIL }, NON_ADMIN)).statusCode).toBe(403)
    expect(w.log).toEqual([])
  })

  it("refuses a malformed id", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/admin/users/not-a-uuid/erasure", headers: { "x-user-id": ADMIN } })
    expect(res.statusCode).toBe(400)
  })

  it("previews without erasing", async () => {
    const res = await get()
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toMatchObject({ userId: USER, state: "ready", confirmWith: "email" })
    expect(w.deleted).toBe(false)
  })

  it("needs the typed confirmation", async () => {
    expect((await post({})).statusCode).toBe(400)
    const wrong = await post({ confirm: "other@example.test" })
    expect(wrong.statusCode).toBe(400)
    expect(wrong.json().error.code).toBe("confirmation_mismatch")
    expect(w.deleted).toBe(false)
  })

  it("answers 409 with the refusal's own sentence", async () => {
    w.held = true
    const res = await post({ confirm: EMAIL })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "legal_hold" })
    expect(w.deleted).toBe(false)
  })

  it("erases, then answers already erased on a second run", async () => {
    const first = await post({ confirm: EMAIL })
    expect(first.statusCode).toBe(200)
    expect(first.json().data.status).toBe("erased")
    expect(w.deleted).toBe(true)
    const second = await post({ confirm: EMAIL })
    expect(second.json().data.status).toBe("already_erased")
  })
})
