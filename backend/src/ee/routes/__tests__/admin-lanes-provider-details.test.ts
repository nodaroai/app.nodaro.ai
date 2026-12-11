/**
 * Admin lanes where provider details are hidden (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts): the configuration, live usage, one user's entries
 * and the history name no provider, and the ceiling route is not registered.
 * With the variable unset every answer is the one served before it existed.
 * Same in-memory database, gate and Redis as admin-lanes-live.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { ConcurrencyGate } from "../../../lib/concurrency-lanes/gate.js"
import { makeFakeLaneClient, makeFakeLaneStore } from "../../../lib/concurrency-lanes/__tests__/fake-lane-redis.js"
import { makeFakeLaneDb, type FakeLaneDb } from "../../../lib/concurrency-lanes/__tests__/fake-lane-db.js"
import type { LaneEntryMeta } from "../../../lib/concurrency-lanes/types.js"

const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const USER = "00000000-0000-4000-8000-0000000000aa"
const T0 = Date.UTC(2026, 9, 30, 12, 0, 0)

const refs = vi.hoisted(() => ({ gate: null as unknown, db: null as unknown as { client: { from(t: string): unknown } } }))

vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  hasCredits: () => true,
  hasAdmin: () => true,
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => refs.db.client.from(t) } }))
vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => refs.gate }))
vi.mock("@/lib/deployment-payer.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/deployment-payer.js")>()),
  deploymentPayerId: () => null,
}))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (req: { userId?: string }, reply: { status: (c: number) => { send: (b: unknown) => unknown } }) => {
    if (req.userId !== "00000000-0000-4000-8000-0000000000ad") return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({
  requirePlatformOperator: async (req: { userId?: string }, reply: { status: (c: number) => { send: (b: unknown) => unknown } }) => {
    if (req.userId !== "00000000-0000-4000-8000-0000000000ad") return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))

const { config } = await import("@/lib/config.js")
const { adminLanesRoutes } = await import("../admin-lanes.js")
const { invalidateLaneConfigCache, resetLaneTierCacheForTests } = await import("../../concurrency-lanes/plan-sizes.js")
const { resetEnforcementHooksForTests } = await import("@/lib/concurrency-lanes/enforcement.js")

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function restore(): void {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
}

/** An in-memory Redis with nothing published: live usage reads the gate alone. */
const emptyRedis = {
  status: "ready",
  async scan(): Promise<[string, string[]]> { return ["0", []] },
  async mget(...keys: string[]) { return keys.map(() => null) },
  async zrangebyscore() { return [] },
}

let app: FastifyInstance | null = null
let db: FakeLaneDb
let gate: ConcurrencyGate

/** The routes as registered with the variable as it is now: the ceiling route is decided at registration. */
async function build(hidden: boolean): Promise<FastifyInstance> {
  if (hidden) process.env.HIDE_PROVIDER_DETAILS = "true"
  else delete process.env.HIDE_PROVIDER_DETAILS
  await app?.close()
  invalidateLaneConfigCache()
  const built = Fastify({ logger: false })
  built.addHook("preHandler", async (req) => {
    const user = req.headers["x-user-id"]
    if (typeof user === "string") req.userId = user
    req.authKind = "jwt"
  })
  await built.register(adminLanesRoutes, { live: { redis: async () => emptyRedis as never, now: () => T0 } })
  await built.ready()
  app = built
  return built
}

const call = (method: "GET" | "PUT", url: string, body?: unknown) =>
  (app as FastifyInstance).inject({ method, url, payload: body as Record<string, unknown> | undefined, headers: { "x-user-id": ADMIN } })

const meta = (jobId: string): LaneEntryMeta => ({
  jobId, userId: USER, payer: `user:${USER}`, lane: "provider", provider: "kie", source: "web", sourceDetail: null,
  jobType: "generate-image", model: "flux-2", queue: "video-generation", bullJobId: `bull-${jobId}`,
})

/** Each answer of one request, first with the variable unset and then with it on. */
async function bothWays(method: "GET" | "PUT", url: string, body?: unknown) {
  await build(false)
  const shown = await call(method, url, body)
  await build(true)
  const hidden = await call(method, url, body)
  return { shown, hidden }
}

const CONFIG_KEYS = ["plans", "envSizes", "providerCeilings", "settings", "enforced", "available", "preconditions", "unmet", "editable", "env", "sharedAcrossEnvironments", "bounds"]

beforeEach(async () => {
  db = makeFakeLaneDb()
  refs.db = db
  db.rows("profiles").push(
    { id: ADMIN, email: "admin@example.com", full_name: "Admin" },
    { id: USER, email: "dana@example.com", full_name: "Dana", tier: "pro", subscription_tier: "pro", lifetime_topup_credits: 0 },
  )
  db.rows("lane_provider_ceilings").push({ provider: "kie", ceiling: 40 })
  const store = makeFakeLaneStore()
  gate = new ConcurrencyGate({ client: () => makeFakeLaneClient(store), now: () => T0 })
  refs.gate = gate
  vi.stubEnv("RUNTIME_ENV", "production")
  config.LANES_ENFORCED = false
  resetLaneTierCacheForTests()
  resetEnforcementHooksForTests()
})

afterEach(async () => {
  await app?.close()
  app = null
  restore()
  vi.unstubAllEnvs()
})

describe("GET /v1/admin/lanes/config", () => {
  it("unset: the same answer as before, every key in its place, the ceiling of each provider and its bound included", async () => {
    await build(false)
    const body = (await call("GET", "/v1/admin/lanes/config")).json()
    expect(Object.keys(body)).toEqual(CONFIG_KEYS)
    expect(body.providerCeilings).toEqual({ kie: 40 })
    expect(body.bounds).toEqual({
      laneSize: { min: 1, max: 500 },
      providerCeiling: { min: 1, max: 100_000 },
      queueTimeoutMinutes: { min: 5, max: 1440 },
      liveWaitMinutes: { min: 1, max: 60 },
    })
  })

  it("hidden: no ceiling per provider and no bound for one; everything else as when shown", async () => {
    const { shown, hidden } = await bothWays("GET", "/v1/admin/lanes/config")
    const { providerCeilings: _ceilings, bounds, ...rest } = shown.json()
    const { providerCeiling: _bound, ...otherBounds } = bounds
    expect(hidden.statusCode).toBe(200)
    expect(hidden.json()).toEqual({ ...rest, bounds: otherBounds })
    expect(Object.keys(hidden.json())).toEqual(CONFIG_KEYS.filter((k) => k !== "providerCeilings"))
    expect(hidden.body).not.toContain("kie")
    expect(hidden.body).not.toContain("providerCeiling")
  })
})

describe("PUT /v1/admin/lanes/providers/:provider", () => {
  it("unset: registered, and saves the ceiling", async () => {
    await build(false)
    const res = await call("PUT", "/v1/admin/lanes/providers/kie", { ceiling: 7 })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ provider: "kie", ceiling: 7, applied: true })
  })

  it("hidden: not registered (404), and nothing is written", async () => {
    await build(true)
    const res = await call("PUT", "/v1/admin/lanes/providers/kie", { ceiling: 7 })
    expect(res.statusCode).toBe(404)
    expect(db.rows("lane_provider_ceilings")).toEqual([{ provider: "kie", ceiling: 40 }])
  })
})

describe("GET /v1/admin/lanes/live", () => {
  it("unset: the rows per provider are served", async () => {
    await gate.acquire({ meta: meta("a"), size: 2, mode: "fresh", leaseTtlMs: 3_600_000 })
    await build(false)
    const body = (await call("GET", "/v1/admin/lanes/live")).json()
    expect(body.providers).toEqual([{
      provider: "kie", running: 1, ceiling: null, topUsers: [{ userId: USER, email: "dana@example.com", running: 1 }],
      completed15m: 0, failed15m: 0, failureRate15m: null,
    }])
  })

  it("hidden: no rows per provider; everything else as when shown", async () => {
    await gate.acquire({ meta: meta("a"), size: 2, mode: "fresh", leaseTtlMs: 3_600_000 })
    const { shown, hidden } = await bothWays("GET", "/v1/admin/lanes/live")
    const { providers: _providers, ...rest } = shown.json()
    expect(hidden.statusCode).toBe(200)
    expect(hidden.json()).toEqual(rest)
    expect(hidden.json()).not.toHaveProperty("providers")
    expect(hidden.body).not.toContain("kie")
  })
})

describe("GET /v1/admin/lanes/users/:id", () => {
  it("unset: each entry names its provider, as before", async () => {
    await gate.acquire({ meta: meta("a"), size: 2, mode: "fresh", leaseTtlMs: 3_600_000 })
    await build(false)
    const body = (await call("GET", `/v1/admin/lanes/users/${USER}`)).json()
    expect(body.lines[0].entries).toEqual([{
      jobId: "a", payer: `user:${USER}`, lane: "provider", state: "running", provider: "kie", source: "web", sourceDetail: null,
      jobType: "generate-image", model: "flux-2", overLimit: false, runningMs: 0, waitedMs: null, position: null, reason: null,
    }])
  })

  it("hidden: no entry names its provider; the rest as when shown", async () => {
    await gate.acquire({ meta: meta("a"), size: 2, mode: "fresh", leaseTtlMs: 3_600_000 })
    const { shown, hidden } = await bothWays("GET", `/v1/admin/lanes/users/${USER}`)
    const before = shown.json()
    expect(hidden.json()).toEqual({
      ...before,
      lines: before.lines.map((line: { entries: Record<string, unknown>[] }) => ({
        ...line,
        entries: line.entries.map(({ provider: _provider, ...entry }) => entry),
      })),
    })
    expect(hidden.body).not.toContain("kie")
  })
})

describe("GET /v1/admin/lanes/history", () => {
  beforeEach(() => {
    db.rows("lane_provider_daily").push(
      { day: "2026-10-30", runtime_env: "production", provider: "kie", peak_running: 40, ceiling: 50, completed: 900, failed: 12, minutes_at_ceiling: 0 },
    )
  })

  it("unset: the providers view is served", async () => {
    await build(false)
    const body = (await call("GET", "/v1/admin/lanes/history?view=providers&days=7")).json()
    expect(body.rows).toEqual([{ day: "2026-10-30", provider: "kie", peakRunning: 40, ceiling: 50, completed: 900, failed: 12, minutesAtCeiling: 0 }])
  })

  it("hidden: the providers view is refused as a view that does not exist", async () => {
    await build(true)
    const providers = await call("GET", "/v1/admin/lanes/history?view=providers")
    const unknown = await call("GET", "/v1/admin/lanes/history?view=servers")
    expect(providers.statusCode).toBe(400)
    expect(providers.json().error.code).toBe("validation_error")
    expect(providers.json()).toEqual(unknown.json())
    expect(providers.body).not.toContain("providers")
  })

  it("the users view is the same either way", async () => {
    const { shown, hidden } = await bothWays("GET", "/v1/admin/lanes/history")
    expect(hidden.statusCode).toBe(200)
    expect(hidden.json()).toEqual(shown.json())
  })
})
