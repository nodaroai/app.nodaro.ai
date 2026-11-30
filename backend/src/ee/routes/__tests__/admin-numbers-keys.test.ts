import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ID = "33333333-3333-4333-8333-333333333333"

const h = vi.hoisted(() => ({
  admin: true,
  auth: "jwt" as string | undefined,
  keys: {
    listKeys: vi.fn(async (_viewer: string) => [{ id: "k1", endsWith: "a1b2" }]),
    makeKey: vi.fn(async (_owner: string) => ({ id: "k1", key: "ndr_num_secret" }) as { id: string; key: string } | null),
    removeKey: vi.fn(async (_id: string) => true),
  },
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/analytics/assistant/keys.js", () => ({ ...h.keys, MAX_KEYS_EACH: 5 }))

import { adminNumbersKeysRoutes } from "../admin-numbers-keys.js"

let app: FastifyInstance

beforeEach(async () => {
  h.admin = true
  h.auth = "jwt"
  vi.clearAllMocks()
  app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { userId: "admin-1", authKind: h.auth })
  })
  await app.register(adminNumbersKeysRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const URL = "/v1/admin/analytics/keys"
const list = () => app.inject({ method: "GET", url: URL })
const make = () => app.inject({ method: "POST", url: URL })
const remove = (id = ID) => app.inject({ method: "DELETE", url: `${URL}/${id}` })

describe("the numbers keys", () => {
  it("are listed, made and taken away by an admin signed in to the app", async () => {
    expect((await list()).json().data).toEqual([{ id: "k1", endsWith: "a1b2" }])
    expect(h.keys.listKeys).toHaveBeenCalledWith("admin-1")
    const made = await make()
    expect([made.statusCode, made.json().data, made.headers["cache-control"]]).toEqual([201, { id: "k1", key: "ndr_num_secret" }, "no-store"])
    expect(h.keys.makeKey).toHaveBeenCalledWith("admin-1")
    expect((await remove()).json().data).toEqual({ removed: true })
    expect(h.keys.removeKey).toHaveBeenCalledWith(ID)
  })

  it.each(["api_token", "app_token", "billing_key", "internal", undefined])("are none of %s's business: a key never makes a key", async (auth) => {
    h.auth = auth
    for (const res of [await list(), await make(), await remove()]) expect([res.statusCode, res.json().error.code]).toEqual([403, "in_app_only"])
    expect(h.keys.makeKey).not.toHaveBeenCalled()
    expect(h.keys.removeKey).not.toHaveBeenCalled()
  })

  it("are nobody's who is no admin", async () => {
    h.admin = false
    for (const res of [await list(), await make(), await remove()]) expect(res.statusCode).toBe(403)
    expect(h.keys.makeKey).not.toHaveBeenCalled()
  })

  it("are a few each, and each is there or not", async () => {
    h.keys.makeKey.mockResolvedValueOnce(null)
    const res = await make()
    expect([res.statusCode, res.json().error.code]).toEqual([409, "too_many_keys"])
    h.keys.removeKey.mockResolvedValueOnce(false)
    expect((await remove()).statusCode).toBe(404)
    expect((await remove("x")).statusCode).toBe(400)
  })

  it("do not pass on the database's words", async () => {
    h.keys.makeKey.mockRejectedValueOnce(new Error("relation numbers_keys does not exist"))
    const res = await make()
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("relation")
  })
})
