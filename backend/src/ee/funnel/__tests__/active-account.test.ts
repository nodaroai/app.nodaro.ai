import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"

const state = vi.hoisted(() => ({ env: "production", error: null as { message: string } | null }))
const rpc = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ error: state.error })))
vi.mock("@/lib/supabase.js", () => ({ supabase: { rpc } }))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => state.env }))

import { noteActiveAccount, registerActiveAccounts, type ActiveRequest } from "../active-account.js"

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
const warn = vi.fn()
const request = (over: Partial<ActiveRequest> & { headers?: Record<string, string> } = {}): ActiveRequest => ({
  authKind: "jwt",
  userId: "user-1",
  log: { warn },
  ...over,
  headers: { "user-agent": BROWSER, origin: "https://nodaro.ai", ...(over.headers ?? {}) },
})
const at = (iso: string) => () => new Date(iso)
const days = () => rpc.mock.calls.map(([, args]) => args)

beforeEach(() => {
  rpc.mockClear()
  warn.mockClear()
  state.env = "production"
  state.error = null
})

describe("noteActiveAccount", () => {
  it("writes the account's UTC day once per process, and again on the next day", async () => {
    const seen = new Map<string, string>()
    await noteActiveAccount(request(), 200, { seen, now: at("2026-12-02T23:59:00.000Z") })
    await noteActiveAccount(request(), 200, { seen, now: at("2026-12-02T23:59:30.000Z") })
    await noteActiveAccount(request(), 204, { seen, now: at("2026-12-03T00:00:10.000Z") })
    expect(rpc.mock.calls.every(([fn]) => fn === "note_account_active")).toBe(true)
    expect(days()).toEqual([
      { p_day: "2026-12-02", p_env: "production", p_user: "user-1" },
      { p_day: "2026-12-03", p_env: "production", p_user: "user-1" },
    ])
  })

  it("counts a browser session only: never an API token, an app's token or a guest", async () => {
    const seen = new Map<string, string>()
    for (const over of [{ authKind: "api-token" }, { authKind: "oauth" }, { authKind: undefined }, { userId: undefined }]) {
      await noteActiveAccount(request(over), 200, { seen })
    }
    expect(rpc).not.toHaveBeenCalled()
  })

  it("counts nothing for a failed request, a crawler, a staging page on production, or an install that is neither", async () => {
    const seen = new Map<string, string>()
    await noteActiveAccount(request(), 401, { seen })
    await noteActiveAccount(request(), 500, { seen })
    await noteActiveAccount(request({ headers: { "user-agent": "curl/8.6.0" } }), 200, { seen })
    await noteActiveAccount(request({ headers: { origin: "https://next.app.nodaro.ai" } }), 200, { seen })
    state.env = "development"
    await noteActiveAccount(request(), 200, { seen })
    expect(rpc).not.toHaveBeenCalled()
  })

  it("files a staging backend's accounts under staging", async () => {
    state.env = "staging"
    await noteActiveAccount(request({ headers: { origin: "https://next.app.nodaro.ai" } }), 200, { seen: new Map(), now: at("2026-12-02T10:00:00.000Z") })
    expect(days()).toEqual([{ p_day: "2026-12-02", p_env: "staging", p_user: "user-1" }])
  })

  it("never throws, and tries the account again after a write that failed", async () => {
    const seen = new Map<string, string>()
    state.error = { message: "no table" }
    await expect(noteActiveAccount(request(), 200, { seen })).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    state.error = null
    await noteActiveAccount(request(), 200, { seen })
    expect(rpc).toHaveBeenCalledTimes(2)
  })
})

describe("registerActiveAccounts", () => {
  it("runs after every answer, without holding it", async () => {
    const note = vi.fn(async (_req: unknown, _statusCode: number) => undefined)
    const app = Fastify()
    registerActiveAccounts(app, note as never)
    app.get("/x", async () => ({ ok: true }))
    const res = await app.inject({ method: "GET", url: "/x" })
    expect(res.statusCode).toBe(200)
    expect(note).toHaveBeenCalledTimes(1)
    expect(note.mock.calls[0]?.[1]).toBe(200)
    await app.close()
  })
})
