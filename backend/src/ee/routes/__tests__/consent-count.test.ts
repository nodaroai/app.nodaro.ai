import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }))

import { consentCountRoutes } from "../consent-count.js"
import { countEnvOf } from "../../lib/consent-count.js"
import { supabase } from "../../../lib/supabase.js"
import { __isPublicRouteForTest } from "../../../middleware/auth.js"

const rpc = vi.mocked(supabase.rpc)

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  rpc.mockResolvedValue({ data: null, error: null } as never)
  // Only the clock: Fastify's own timers stay real. 23:30 UTC is already the
  // next day east of Greenwich, so a local-time day would show.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T23:30:00Z") })
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production")
  app = Fastify({ logger: false })
  await app.register(consentCountRoutes)
  await app.ready()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  await app.close()
})

function count(payload: unknown, headers: Record<string, string> = {}) {
  return app.inject({ method: "POST", url: "/v1/consent/count", payload: payload as never, headers })
}

describe("POST /v1/consent/count", () => {
  it("counts a valid answer under today's UTC day, the edge's country and this environment", async () => {
    const res = await count({ version: 2, mode: "in", event: "accept" }, { "cf-ipcountry": "de" })
    expect(res.statusCode).toBe(204)
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith("bump_consent_count", {
      p_day: "2026-12-01",
      p_env: "production",
      p_version: 2,
      p_mode: "in",
      p_country: "DE",
      p_event: "accept",
    })
    // Counts only: no table is read or written but through the function.
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it('files an unknown place under "??"', async () => {
    const unknownPlaces: Array<Record<string, string>> = [{}, { "cf-ipcountry": "XX" }, { "cf-ipcountry": "T1" }]
    for (const headers of unknownPlaces) {
      rpc.mockClear()
      expect((await count({ version: 1, mode: "no", event: "shown" }, headers)).statusCode).toBe(204)
      expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_country: "??", p_mode: "no", p_event: "shown", p_version: 1 })
    }
  })

  it("staging rows say staging", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
    expect((await count({ version: 2, mode: "no", event: "browsed" })).statusCode).toBe(204)
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_env: "staging" })
  })

  it("writes nothing on a local backend, and still answers 204", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
    expect((await count({ version: 2, mode: "in", event: "accept" })).statusCode).toBe(204)
    vi.stubEnv("RUNTIME_ENV", "pr-1234")
    expect((await count({ version: 2, mode: "in", event: "accept" })).statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("refuses a body it cannot count", async () => {
    const bodies: unknown[] = [
      { version: 0, mode: "in", event: "accept" },
      { version: 100, mode: "in", event: "accept" },
      { version: 1.5, mode: "in", event: "accept" },
      { version: "2", mode: "in", event: "accept" },
      { version: 2, mode: "out", event: "accept" },
      { version: 2, mode: "in", event: "maybe" },
      { version: 2, mode: "in" },
      { version: 2, mode: "in", event: "accept", visitorId: "a" },
      [{ version: 2, mode: "in", event: "accept" }],
      "accept",
    ]
    for (const body of bodies) {
      const res = await count(JSON.stringify(body), { "content-type": "application/json" })
      expect(res.statusCode, JSON.stringify(body)).toBe(400)
      expect(res.json(), JSON.stringify(body)).toMatchObject({ error: { code: "validation_error" } })
    }
    const notJson = await count("version=2&mode=in&event=accept", { "content-type": "text/plain" })
    expect(notJson.statusCode).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("takes the count sent as plain text, as a request without a preflight sends it", async () => {
    const res = await count(JSON.stringify({ version: 2, mode: "in", event: "custom-none" }), { "content-type": "text/plain;charset=UTF-8" })
    expect(res.statusCode).toBe(204)
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_event: "custom-none", p_version: 2 })
  })

  it("answers 204 when the write fails", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "x" } } as never)
    expect((await count({ version: 2, mode: "in", event: "reject" })).statusCode).toBe(204)
    rpc.mockRejectedValueOnce(new Error("network"))
    expect((await count({ version: 2, mode: "in", event: "reject" })).statusCode).toBe(204)
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it("needs no credential", () => {
    expect(__isPublicRouteForTest("POST", "/v1/consent/count")).toBe(true)
    // The route only: no other method on its path.
    expect(__isPublicRouteForTest("GET", "/v1/consent/count")).toBe(false)
  })
})

describe("countEnvOf", () => {
  it("names production and staging, and nothing else", () => {
    expect(countEnvOf("production")).toBe("production")
    expect(countEnvOf("staging")).toBe("staging")
    for (const other of ["local", "", "Production", "pr-1234"]) expect(countEnvOf(other), other).toBeNull()
  })
})
