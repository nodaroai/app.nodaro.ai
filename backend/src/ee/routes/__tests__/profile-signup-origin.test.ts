import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import rateLimit from "@fastify/rate-limit"

/**
 * POST /v1/profile/signup-origin: where an account signed up (the site of its
 * page, the kind of page, the tool it was about), written once, in the
 * account's first hour, from a signed-in browser of one of our sites
 * (migration 912). The profile is an in-memory row the update's filters are
 * applied to, so "once", "never overwrites" and "too old" are what the write
 * itself does, not what a mock was told to answer.
 */

interface Row {
  id: string
  created_at: string
  signup_site: string | null
  signup_page_kind: string | null
  signup_tool: string | null
  signup_origin_at: string | null
}

const db = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), fail: false, writes: 0, tables: [] as string[] }))
const env = vi.hoisted(() => ({ value: "production" }))

vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      db.tables.push(table)
      return {
        update: (patch: Record<string, unknown>) => {
          const filters: Array<(r: Record<string, unknown>) => boolean> = []
          const chain = {
            eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), chain),
            is: (col: string, v: null) => (filters.push((r) => r[col] === v), chain),
            gt: (col: string, v: string) => (filters.push((r) => String(r[col]) > v), chain),
            select: async () => {
              if (db.fail) return { data: null, error: { message: "db down" } }
              const hit = [...db.rows.values()].filter((r) => filters.every((f) => f(r)))
              for (const r of hit) Object.assign(r, patch)
              db.writes += hit.length
              return { data: hit.map((r) => ({ id: r.id })), error: null }
            },
          }
          return chain
        },
      }
    },
  },
}))
vi.mock("../../../lib/runtime-env.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/runtime-env.js")>()),
  getRuntimeEnv: () => env.value,
}))

import { profileSignupOriginRoutes } from "../profile-signup-origin.js"

const USER = "00000000-0000-4000-8000-000000000001"
const TOOLS = "https://tools.nodaro.ai"
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

function account(createdMinutesAgo: number, id = USER): Row {
  const row: Row = { id, created_at: minutesAgo(createdMinutesAgo), signup_site: null, signup_page_kind: null, signup_tool: null, signup_origin_at: null }
  db.rows.set(id, row as unknown as Record<string, unknown>)
  return row
}

let app: FastifyInstance

async function makeApp(): Promise<FastifyInstance> {
  const instance = Fastify({ logger: false })
  await instance.register(rateLimit, {
    global: false,
    keyGenerator: (req) => (req.query as { userId?: string })?.userId ?? req.ip ?? "unknown",
  })
  // The auth hook's work, from the query: who, and how they signed in.
  instance.addHook("preHandler", async (req) => {
    const q = req.query as Record<string, string | undefined>
    if (q.userId) req.userId = q.userId
    req.authKind = (q.kind as typeof req.authKind) ?? (q.userId ? "jwt" : undefined)
    if (q.apiToken === "1") (req as { apiToken?: unknown }).apiToken = { id: "tok-1" }
    if (q.oauth === "1") (req as { appAuthorization?: unknown }).appAuthorization = { id: "app-1" }
  })
  await instance.register(profileSignupOriginRoutes)
  await instance.ready()
  return instance
}

function send(body: unknown, opts: { origin?: string | null; query?: string } = {}) {
  const origin = opts.origin === undefined ? TOOLS : opts.origin
  return app.inject({
    method: "POST",
    url: `/v1/profile/signup-origin?${opts.query ?? `userId=${USER}`}`,
    payload: body as Record<string, unknown>,
    headers: origin ? { origin } : {},
  })
}

beforeEach(async () => {
  db.rows = new Map()
  db.fail = false
  db.writes = 0
  db.tables = []
  env.value = "production"
  app = await makeApp()
})

afterEach(async () => {
  await app.close()
})

describe("POST /v1/profile/signup-origin", () => {
  it("writes the site, the kind of page and the tool of a new account's sign-up", async () => {
    const row = account(5)
    const res = await send({ pageKind: "tool", tool: "image-upscaler" })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe("")
    expect(row).toMatchObject({ signup_site: "tools.nodaro.ai", signup_page_kind: "tool", signup_tool: "image-upscaler" })
    expect(Date.parse(row.signup_origin_at!)).toBeGreaterThan(Date.now() - 60_000)
    expect(db.tables).toEqual(["profiles"])
  })

  it("writes once: a later call, from anywhere, changes nothing", async () => {
    const row = account(5)
    await send({ pageKind: "tool", tool: "image-upscaler" })
    const first = { ...row }
    const again = await send({ pageKind: "home", tool: null }, { origin: "https://studio.nodaro.ai" })
    expect(again.statusCode).toBe(204)
    expect(row).toEqual(first)
    expect(db.writes).toBe(1)
  })

  it("an account older than an hour is refused silently: 204, nothing written", async () => {
    const row = account(61)
    const res = await send({ pageKind: "tool", tool: "image-upscaler" })
    expect(res.statusCode).toBe(204)
    expect(row.signup_origin_at).toBeNull()
    expect(db.writes).toBe(0)
  })

  it("writes only the caller's own profile", async () => {
    const other = account(5, "00000000-0000-4000-8000-000000000002")
    account(5)
    await send({ pageKind: "tool", tool: "image-upscaler" })
    expect(other.signup_origin_at).toBeNull()
    expect(db.writes).toBe(1)
  })

  it("a page about no one tool: the tool is null", async () => {
    const row = account(5)
    await send({ pageKind: "pricing", tool: null }, { origin: "https://www.nodaro.ai" })
    // www.nodaro.ai is filed under nodaro.ai, as the site steps file it.
    expect(row).toMatchObject({ signup_site: "nodaro.ai", signup_page_kind: "pricing", signup_tool: null })
  })

  it("a tool no list names is stored as sent, within the charset", async () => {
    const row = account(5)
    await send({ pageKind: "tool", tool: "a-tool-launched-tomorrow-2" })
    expect(row.signup_tool).toBe("a-tool-launched-tomorrow-2")
  })

  it("a staging page on production writes nothing", async () => {
    const row = account(5)
    const res = await send({ pageKind: "tool", tool: "image-upscaler" }, { origin: "https://next.tools.nodaro.ai" })
    expect(res.statusCode).toBe(204)
    expect(row.signup_origin_at).toBeNull()
    expect(db.tables).toEqual([])
  })

  it("on staging, a staging page writes its site without the next.", async () => {
    env.value = "staging"
    const row = account(5)
    await send({ pageKind: "tool", tool: "image-upscaler" }, { origin: "https://next.tools.nodaro.ai" })
    expect(row.signup_site).toBe("tools.nodaro.ai")
  })

  it.each([["a page not ours", "https://example.com"], ["no Origin", null], ["an Origin that is no address", "null"]])(
    "%s writes nothing",
    async (_name, origin) => {
      const row = account(5)
      const res = await send({ pageKind: "tool", tool: "image-upscaler" }, { origin })
      expect(res.statusCode).toBe(204)
      expect(row.signup_origin_at).toBeNull()
      expect(db.tables).toEqual([])
    },
  )

  it.each<[string, unknown]>([
    ["no body", undefined],
    ["no page kind", { tool: "image-upscaler" }],
    ["an empty page kind", { pageKind: "", tool: null }],
    ["a page kind in capitals", { pageKind: "Tool", tool: null }],
    ["a page kind of 41 characters", { pageKind: "a".repeat(41), tool: null }],
    ["a page kind with a dot", { pageKind: "tool.page", tool: null }],
    ["no tool at all", { pageKind: "tool" }],
    ["an empty tool", { pageKind: "tool", tool: "" }],
    ["a tool with an underscore", { pageKind: "tool", tool: "image_upscaler" }],
    ["a tool of 61 characters", { pageKind: "tool", tool: "a".repeat(61) }],
    ["a tool that is not text", { pageKind: "tool", tool: 7 }],
  ])("400 on %s, and nothing written", async (_name, body) => {
    const row = account(5)
    const res = await send(body)
    expect(res.statusCode).toBe(400)
    expect(row.signup_origin_at).toBeNull()
  })

  it("the longest page kind and tool the charset allows are taken", async () => {
    const row = account(5)
    const res = await send({ pageKind: "a".repeat(40), tool: "b".repeat(60) })
    expect(res.statusCode).toBe(204)
    expect(row).toMatchObject({ signup_page_kind: "a".repeat(40), signup_tool: "b".repeat(60) })
  })

  it("401 without a signed-in user", async () => {
    const res = await send({ pageKind: "tool", tool: null }, { query: "" })
    expect(res.statusCode).toBe(401)
  })

  it.each([
    ["a personal API token", `userId=${USER}&apiToken=1`],
    ["an OAuth app's token", `userId=${USER}&oauth=1`],
    ["the server's own call", `userId=${USER}&kind=internal`],
    ["an app's token", `userId=${USER}&kind=app_token`],
  ])("403 for %s: a user's own browser session only", async (_name, query) => {
    const row = account(5)
    const res = await send({ pageKind: "tool", tool: "image-upscaler" }, { query })
    expect(res.statusCode).toBe(403)
    expect(row.signup_origin_at).toBeNull()
  })

  it("a failed write still answers 204: the page never retries", async () => {
    account(5)
    db.fail = true
    const res = await send({ pageKind: "tool", tool: "image-upscaler" })
    expect(res.statusCode).toBe(204)
  })

  it("rate-limits after 5 requests in a minute", async () => {
    account(5)
    for (let i = 0; i < 5; i++) expect((await send({ pageKind: "tool", tool: null })).statusCode).toBe(204)
    expect((await send({ pageKind: "tool", tool: null })).statusCode).toBe(429)
  })
})
