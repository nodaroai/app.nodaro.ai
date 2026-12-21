/**
 * Per-route default limits, against a real HTTP server that answers after a
 * delay: a call to a listed slow route waits the slow limit, every other call
 * the default, and a `timeoutMs` the caller gives (to the call or the client)
 * still wins. The two limits are scaled down (the table's lookup itself is the
 * real one), so the tests take about a second.
 */
import http from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const DEFAULT_MS = 200
const SLOW_MS = 1_500
/** The server answers after this long: past the default, inside the slow limit. */
const ANSWER_AFTER_MS = 600

vi.mock("../route-time-limits.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../route-time-limits.js")>()
  return {
    ...actual,
    DEFAULT_TIMEOUT_MS: DEFAULT_MS,
    // The real lookup, the slow limit scaled down.
    routeTimeLimitMs: (method: string, path: string) =>
      actual.routeTimeLimitMs(method, path) === undefined ? undefined : SLOW_MS,
  }
})

const { createClient, StaticTokenAuth } = await import("../index.js")
const actual = await vi.importActual<typeof import("../route-time-limits.js")>("../route-time-limits.js")

let server: http.Server | undefined
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = undefined
})

/** A server that reads the request, waits `delayMs`, then answers `{ data: … }` JSON. */
async function slowServer(delayMs: number): Promise<string> {
  server = http.createServer((req, res) => {
    req.resume()
    req.on("end", () => {
      const timer = setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ jobId: "job_1", data: { id: "job_1" } }))
      }, delayMs)
      res.on("close", () => clearTimeout(timer))
    })
  })
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve))
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`
}

const clientAt = (baseUrl: string, timeoutMs?: number) =>
  createClient({ baseUrl, auth: new StaticTokenAuth("t"), ...(timeoutMs !== undefined ? { timeoutMs } : {}) })

/** How long a promise took to settle, and how. */
async function timed(p: Promise<unknown>): Promise<{ ok: boolean; ms: number }> {
  const started = Date.now()
  try {
    await p
    return { ok: true, ms: Date.now() - started }
  } catch {
    return { ok: false, ms: Date.now() - started }
  }
}

describe("a call to a slow route", () => {
  it("is not cut at the default: llm.structured, nodes.run(llm-chat), characters.generateAsset", async () => {
    const client = clientAt(await slowServer(ANSWER_AFTER_MS))
    const calls = [
      client.llm.structured({ system: "s", messages: [{ role: "user", content: "x" }], schema: { type: "object" } } as never),
      client.nodes.run("llm-chat", { prompt: "x" }),
      client.characters.generateAsset({ assetType: "expression" } as never),
    ]
    const results = await Promise.all(calls.map(timed))
    for (const r of results) {
      expect(r.ok).toBe(true)
      expect(r.ms).toBeGreaterThanOrEqual(ANSWER_AFTER_MS - 50)
    }
  }, scaledTimeout(10_000))

  it("is still cut at its own limit when the server takes longer", async () => {
    const client = clientAt(await slowServer(SLOW_MS * 3))
    const r = await timed(client.llm.structured({} as never))
    expect(r.ok).toBe(false)
    expect(r.ms).toBeGreaterThanOrEqual(SLOW_MS - 50)
    expect(r.ms).toBeLessThan(scaledTimeout(SLOW_MS * 2))
  }, scaledTimeout(10_000))

  it("keeps the limit on a client made by withWorkspace", async () => {
    const client = clientAt(await slowServer(ANSWER_AFTER_MS)).withWorkspace("ws_1")
    expect((await timed(client.nodes.run("image-to-image", { prompt: "x" } as never))).ok).toBe(true)
  }, scaledTimeout(10_000))
})

describe("an explicit timeoutMs", () => {
  it("given to the call wins over the slow limit", async () => {
    const client = clientAt(await slowServer(ANSWER_AFTER_MS))
    const r = await timed(client.request("POST", "/v1/llm/structured", { body: {}, timeoutMs: DEFAULT_MS }))
    expect(r.ok).toBe(false)
    expect(r.ms).toBeLessThan(ANSWER_AFTER_MS)
  }, scaledTimeout(10_000))

  it("given to the client wins over the slow limit", async () => {
    const client = clientAt(await slowServer(ANSWER_AFTER_MS), DEFAULT_MS)
    const r = await timed(client.llm.structured({} as never))
    expect(r.ok).toBe(false)
    expect(r.ms).toBeLessThan(ANSWER_AFTER_MS)
  }, scaledTimeout(10_000))
})

describe("a call to a route that is not listed", () => {
  it("is cut at the default as before", async () => {
    const client = clientAt(await slowServer(ANSWER_AFTER_MS))
    const r = await timed(client.jobs.get("job_1"))
    expect(r.ok).toBe(false)
    expect(r.ms).toBeGreaterThanOrEqual(DEFAULT_MS - 50)
    expect(r.ms).toBeLessThan(ANSWER_AFTER_MS)
  }, scaledTimeout(10_000))

  it("leaves the client's timeoutMs field at the default", async () => {
    expect(clientAt("http://127.0.0.1:1").timeoutMs).toBe(DEFAULT_MS)
  })
})

describe("the lookup (unscaled)", () => {
  it("matches a route by method and shape, ignoring the query", () => {
    expect(actual.routeTimeLimitMs("POST", "/v1/llm/structured")).toBe(actual.SLOW_ROUTE_TIMEOUT_MS)
    expect(actual.routeTimeLimitMs("post", "/v1/characters/c%201/approve-portrait?x=1")).toBe(actual.SLOW_ROUTE_TIMEOUT_MS)
    expect(actual.routeTimeLimitMs("GET", "/v1/llm/structured")).toBeUndefined()
    expect(actual.routeTimeLimitMs("POST", "/v1/characters//approve-portrait")).toBeUndefined()
    expect(actual.routeTimeLimitMs("POST", "/v1/trends/runs")).toBeUndefined()
    expect(actual.routeTimeLimitMs("POST", "/v1/trends/my-trend/runs")).toBe(actual.SLOW_ROUTE_TIMEOUT_MS)
    expect(actual.routeTimeLimitMs("GET", "/v1/jobs/job_1")).toBeUndefined()
  })

  it("waits just under the 100 s a proxy commonly allows a silent request", () => {
    expect(actual.SLOW_ROUTE_TIMEOUT_MS).toBe(95_000)
    expect(actual.DEFAULT_TIMEOUT_MS).toBe(60_000)
    expect(new Set([...actual.SLOW_ROUTES, ...actual.HOSTED_SLOW_ROUTES]).size).toBe(actual.SLOW_ROUTES.length + actual.HOSTED_SLOW_ROUTES.length)
  })
})
