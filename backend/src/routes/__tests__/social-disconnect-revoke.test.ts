/** Disconnecting an account also gives its access back at the network, and never fails because of it. */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Row = Record<string, string | null>
let rows: Row[] = []

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const filters: Array<[string, unknown]> = []
      let deleting = false
      const run = () => {
        const hit = rows.filter((row) => filters.every(([column, value]) => row[column] === value))
        if (deleting) rows = rows.filter((row) => !hit.includes(row))
        return { data: hit, error: null }
      }
      const query: Record<string, unknown> = {}
      return Object.assign(query, {
        delete: () => { deleting = true; return query },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
        select: () => query,
        limit: () => query,
        then: (done: (answer: unknown) => unknown) => Promise.resolve(run()).then(done),
      })
    },
  },
}))
vi.mock("../../lib/queue.js", () => ({ redis: {} }))
vi.mock("../../services/social/encryption.js", () => ({
  decryptToken: (value: string) => `plain-${value}`,
  encryptToken: (value: string) => value,
}))

import { socialAuthRoutes } from "../social-auth.js"

const row = (over: Row): Row => ({
  id: "c1", user_id: "u1", platform: "youtube", platform_user_id: "channel-1",
  access_token_encrypted: "access", refresh_token_encrypted: "refresh", ...over,
})
const google = vi.fn()
let app: FastifyInstance

beforeEach(async () => {
  google.mockReset().mockResolvedValue(new Response("{}"))
  vi.stubGlobal("fetch", google)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { (req as { userId?: string }).userId = "u1" })
  await app.register(socialAuthRoutes)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await app.close()
})

const disconnect = (id: string) => app.inject({ method: "DELETE", url: `/v1/social/connections/${id}` })
const sentToken = () => new URLSearchParams(String(google.mock.calls[0][1].body)).get("token")

describe("disconnecting a YouTube channel", () => {
  it("revokes its refresh token at Google and answers without any token", async () => {
    rows = [row({})]
    const answer = await disconnect("c1")
    expect(answer.json()).toEqual({ success: true })
    expect(google.mock.calls[0][0]).toBe("https://oauth2.googleapis.com/revoke")
    expect(sentToken()).toBe("plain-refresh")
    expect(rows).toEqual([])
  })

  it("uses the access token when there is no refresh token", async () => {
    rows = [row({ refresh_token_encrypted: null })]
    await disconnect("c1")
    expect(sentToken()).toBe("plain-access")
  })

  it("keeps the access while the same channel is connected elsewhere", async () => {
    rows = [row({}), row({ id: "c2", user_id: "u2" })]
    expect((await disconnect("c1")).statusCode).toBe(200)
    expect(google).not.toHaveBeenCalled()
  })

  it("still disconnects when Google does not answer, and never logs the token", async () => {
    rows = [row({})]
    google.mockRejectedValue(new Error("timeout"))
    expect((await disconnect("c1")).statusCode).toBe(200)
    expect(rows).toEqual([])
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("plain-")
  })

  it("treats an already revoked token as done", async () => {
    rows = [row({})]
    google.mockResolvedValue(new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 }))
    expect((await disconnect("c1")).statusCode).toBe(200)
    expect(console.error).not.toHaveBeenCalled()
  })

  it("revokes nothing for someone else's connection", async () => {
    rows = [row({ user_id: "u2" })]
    expect((await disconnect("c1")).statusCode).toBe(404)
    expect(google).not.toHaveBeenCalled()
  })
})

it("asks nothing of a network that has no way to revoke", async () => {
  rows = [row({ platform: "telegram" })]
  expect((await disconnect("c1")).statusCode).toBe(200)
  expect(google).not.toHaveBeenCalled()
})
