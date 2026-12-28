import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (req: any, reply: any) => { if (req.headers["x-admin"] !== "1") return reply.status(403).send({}) },
}))

import { supabase } from "@/lib/supabase.js"
import { adminAgentSuggestionsRoutes } from "../admin-agent-suggestions.js"

const URL = "/v1/admin/agent-suggestions"
const ID = "00000000-0000-4000-8000-0000000000aa"
const headers = { "x-admin": "1" }

function chain(result: Record<string, unknown>) {
  const obj: Record<string, any> = {}
  for (const m of ["select", "eq", "in", "order", "limit", "update"]) obj[m] = vi.fn(() => obj)
  obj.then = (resolve: (v: unknown) => void) => Promise.resolve({ error: null, ...result }).then(resolve)
  return obj
}

let app: FastifyInstance
beforeEach(async () => {
  vi.mocked(supabase.from).mockReset()
  app = Fastify({ logger: false })
  await app.register(adminAgentSuggestionsRoutes)
})
afterEach(() => app.close())

describe("admin agent suggestions", () => {
  it("is for admins", async () => {
    expect((await app.inject({ method: "GET", url: URL })).statusCode).toBe(403)
    expect((await app.inject({ method: "PATCH", url: URL, payload: { ids: [ID], status: "resolved" } })).statusCode).toBe(403)
  })

  it("lists each group with the customer's own email, agent and run", async () => {
    const reports = chain({ count: 1, data: [{ id: ID, title: "Two colors", status: "new", created_at: "2026-12-28T10:00:00Z", user_id: "u1", payload: { type: "missing", details: "d", client: "Claude", runId: "run-1" } }] })
    const profiles = chain({ data: [{ id: "u1", email: "customer@example.com" }] })
    vi.mocked(supabase.from).mockImplementation(((table: string) => (table === "profiles" ? profiles : reports)) as never)
    const res = await app.inject({ method: "GET", url: URL, headers })
    expect(res.json()).toMatchObject({ read: 1, total: 1, groups: [{ type: "missing", status: "new", sent: [{ email: "customer@example.com", agent: "Claude", runId: "run-1", link: null }] }] })
    expect(reports.eq).toHaveBeenCalledWith("kind", "agent-suggestion")
  })

  it("marks only suggestions, and refuses a status it does not know", async () => {
    const reports = chain({})
    vi.mocked(supabase.from).mockReturnValue(reports as never)
    expect((await app.inject({ method: "PATCH", url: URL, headers, payload: { ids: [ID], status: "resolved" } })).statusCode).toBe(200)
    expect(reports.update).toHaveBeenCalledWith({ status: "resolved" })
    expect(reports.eq).toHaveBeenCalledWith("kind", "agent-suggestion")
    expect((await app.inject({ method: "PATCH", url: URL, headers, payload: { ids: [ID], status: "run" } })).statusCode).toBe(400)
  })

  it("answers a failed save as an error", async () => {
    vi.mocked(supabase.from).mockReturnValue(chain({ error: { message: "down" } }) as never)
    expect((await app.inject({ method: "PATCH", url: URL, headers, payload: { ids: [ID], status: "resolved" } })).statusCode).toBe(500)
  })
})
