import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const KEY = `ndr_num_${"a".repeat(64)}`

const h = vi.hoisted(() => ({ owner: "admin-1" as string | null, admin: true, blocked: false, down: false, auth: undefined as string | undefined, asked: [] as string[], admitted: true }))

vi.mock("@/ee/analytics/assistant/keys.js", () => ({
  ownerOfKey: async (key: string) => {
    h.asked.push(key)
    if (h.down) throw new Error("relation numbers_keys does not exist")
    return key === `ndr_num_${"a".repeat(64)}` && h.owner !== null ? { key: "key-1", owner: h.owner } : null
  },
}))
vi.mock("@/lib/admin-check.js", () => ({ checkIsAdmin: async (id: string) => h.admin && id === "admin-1" }))
vi.mock("@/lib/access-blocks.js", () => ({ isUserBlocked: async () => h.blocked }))
vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("@/lib/mcp-listed-clients.js", () => ({ admitMcpCaller: async () => (h.admitted ? { ok: true } : { ok: false, status: 403, code: "mcp_client_not_allowed", message: "no" }) }))

import { adminAssistantRoutes } from "../admin-assistant.js"

let app: FastifyInstance
let seen: { userId?: string; numbersKeyOwner?: string }
let logged: { msg?: string; admin?: string; key?: string; tool?: string }[]
let limits: { max: number; keyGenerator: (req: { headers: Record<string, string>; ip: string; socket: object }) => string }[]

beforeEach(async () => {
  Object.assign(h, { owner: "admin-1", admin: true, blocked: false, down: false, auth: undefined, asked: [], admitted: true })
  seen = {}
  logged = []
  limits = []
  app = Fastify({ logger: { level: "info", stream: { write: (line: string) => { logged.push(JSON.parse(line) as (typeof logged)[number]) } } } })
  // What the sign-in made of the request: it knows no numbers key.
  app.addHook("onRequest", async (req) => {
    if (h.auth) Object.assign(req, { userId: "admin-1", authKind: h.auth })
  })
  app.addHook("onResponse", async (req) => {
    const { userId, numbersKeyOwner } = req as typeof seen
    seen = { ...(userId ? { userId } : {}), ...(numbersKeyOwner ? { numbersKeyOwner } : {}) }
  })
  app.addHook("onRoute", (route) => {
    const limit = (route.config as { rateLimit?: (typeof limits)[number] } | undefined)?.rateLimit
    if (limit) limits.push(limit)
  })
  await app.register(adminAssistantRoutes)
  await app.listen({ port: 0, host: "127.0.0.1" })
})

afterEach(async () => {
  await app.close()
})

const post = (body: object, authorization: string | null = `Bearer ${KEY}`) => {
  const address = app.server.address() as { port: number }
  return fetch(`http://127.0.0.1:${address.port}/v1/admin/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(authorization === null ? {} : { authorization }) },
    body: JSON.stringify(body),
  })
}

const codeOf = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string } }).error.code]

const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }

describe("the numbers over MCP", () => {
  it("answer an admin's numbers key, and take the request for nobody's who is signed in", async () => {
    const res = await post(LIST)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { result: { tools: { name: string }[] } }
    expect(body.result.tools.map((t) => t.name)).toContain("customers_at_risk")
    expect(h.asked).toEqual([KEY])
    expect(seen).toEqual({ numbersKeyOwner: "admin-1" })
  })

  it.each(["jwt", "api_token", "app_token", "billing_key", "internal"])("never answer anything else of an admin's: %s", async (auth) => {
    h.auth = auth
    expect(await codeOf(await post(LIST, "Bearer eyJ-a-session-or-ndr_a-full-key"))).toEqual([401, "numbers_key_only"])
    expect(await codeOf(await post(LIST, null))).toEqual([401, "numbers_key_only"])
  })

  it.each([null, "", "Bearer ", `Basic ${KEY}`, KEY, `bearer${KEY}`, `Bearer  ${KEY}`, `Bearer ${KEY} x`, `bearer ${KEY}`])("never answer without one, written as it is: %s", async (authorization) => {
    expect(await codeOf(await post(LIST, authorization))).toEqual([401, "numbers_key_only"])
    // Nothing is looked up that cannot be one.
    expect(h.asked).toEqual([])
  })

  it("are limited by where a request comes from: another key in its header is no other limit", () => {
    expect(limits.length).toBeGreaterThanOrEqual(2)
    for (const { max, keyGenerator } of limits) {
      expect(max).toBeLessThanOrEqual(120)
      const from = (ip: string, token: string) => keyGenerator({ headers: { authorization: `Bearer ${token}` }, ip, socket: { remoteAddress: ip } })
      expect(from("198.51.100.7", "one")).toBe(from("198.51.100.7", "another"))
      expect(from("198.51.100.7", "one")).not.toBe(from("203.0.113.9", "one"))
    }
  })

  it("leave in the log whose key it was and what was asked for, never the key", async () => {
    await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "company_overview", arguments: {} } })
    await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "x".repeat(5_000), arguments: {} } })
    await post(LIST)
    const told = logged.filter((l) => l.msg === "the customer numbers were asked for")
    expect(told.map(({ admin, key, tool }) => ({ admin, key, tool }))).toEqual([
      { admin: "admin-1", key: "key-1", tool: "company_overview" }, { admin: "admin-1", key: "key-1", tool: "another" }, { admin: "admin-1", key: "key-1", tool: "tools/list" },
    ])
    expect(JSON.stringify(logged)).not.toContain(KEY)
    // Nor anything else of what was sent.
    expect(JSON.stringify(logged)).not.toContain("xxxxxx")
    expect(logged.some((l) => l.msg?.startsWith("[mcp]"))).toBe(false)
  })

  it("never answer a key nobody has, or whose maker is no admin any more, or is blocked", async () => {
    h.owner = null
    expect(await codeOf(await post(LIST))).toEqual([401, "numbers_key_only"])
    h.owner = "somebody"
    expect(await codeOf(await post(LIST))).toEqual([403, "forbidden"])
    h.owner = "admin-1"
    h.admin = false
    expect(await codeOf(await post(LIST))).toEqual([403, "forbidden"])
    h.admin = true
    h.blocked = true
    expect(await codeOf(await post(LIST))).toEqual([403, "forbidden"])
  })

  it("never answer while a key cannot be checked, and do not pass on the database's words", async () => {
    h.down = true
    const res = await post(LIST)
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain("relation")
  })

  it("never answer where a deployment names the clients that may use MCP", async () => {
    h.admitted = false
    expect(await codeOf(await post(LIST))).toEqual([403, "mcp_client_not_allowed"])
  })

  it("take one request at a time", async () => {
    expect(await codeOf(await post([LIST, LIST]))).toEqual([400, "one_at_a_time"])
  })

  it("have no stream", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/admin/mcp", headers: { authorization: `Bearer ${KEY}` } })
    expect([res.statusCode, res.headers.allow]).toEqual([405, "POST"])
    expect((await app.inject({ method: "GET", url: "/v1/admin/mcp" })).statusCode).toBe(401)
  })
})
