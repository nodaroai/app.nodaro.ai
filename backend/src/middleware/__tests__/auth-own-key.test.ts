/**
 * A public route that takes a key of its own (the customer numbers for an
 * admin's assistant): the sign-in hook looks nothing up of what comes in its
 * header, not a session, not an API token, not the key, and takes the request for
 * nobody's. Everywhere else such a key is one nobody knows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({ asked: [] as string[] }))

vi.mock("@/lib/supabase.js", () => {
  const nobody: Record<string, unknown> = {}
  for (const m of ["select", "eq", "update"]) nobody[m] = () => nobody
  nobody.single = async () => ({ data: null, error: { code: "PGRST116" } })
  nobody.maybeSingle = async () => ({ data: null, error: null })
  return {
    supabase: {
      from: (table: string) => { h.asked.push(table); return nobody },
      auth: { getUser: async () => { h.asked.push("session"); return { data: { user: null }, error: new Error("Invalid token") } } },
    },
  }
})
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))

import { registerAuthHook } from "../auth.js"

let app: FastifyInstance

beforeAll(async () => {
  app = Fastify()
  registerAuthHook(app)
  const answer = async (req: { userId?: string; authKind?: string }) => ({ userId: req.userId ?? null, authKind: req.authKind ?? null })
  app.post("/v1/admin/mcp", answer as never)
  app.get("/v1/admin/mcp", answer as never)
  app.post("/v1/admin/mcp/other", answer as never)
  app.post("/v1/things", answer as never)
  await app.ready()
})

afterAll(() => app.close())
beforeEach(() => { h.asked.length = 0 })

const CREDENTIALS = [`ndr_num_${"a".repeat(64)}`, `ndr_${"b".repeat(64)}`, `ndr_app_${"c".repeat(64)}`, "eyJhbGciOiJIUzI1NiJ9.e30.x", ` ndr_num_${"a".repeat(64)}`]

describe("a route with a key of its own", () => {
  it.each(CREDENTIALS)("has nothing looked up of what comes: %s", async (token) => {
    for (const method of ["POST", "GET"] as const) {
      const res = await app.inject({ method, url: "/v1/admin/mcp", headers: { authorization: `Bearer ${token}` } })
      expect([res.statusCode, res.json()]).toEqual([200, { userId: null, authKind: null }])
    }
    expect(h.asked).toEqual([])
  })

  it.each(CREDENTIALS)("is that route alone: %s", async (token) => {
    for (const url of ["/v1/things", "/v1/admin/mcp/other"]) expect((await app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}` } })).statusCode, url).toBe(401)
    expect(h.asked.length).toBeGreaterThan(0)
  })
})
