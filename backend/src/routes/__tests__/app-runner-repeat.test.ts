// @test-units-by-name names one node type (generate-image) as snapshot data and stubs the balance reads on CreditsService; prices no node
/**
 * An app run asked for twice under one Idempotency-Key (one request that
 * reached the server twice, or the caller's own retry of it) is answered with
 * the run the first copy started, ahead of the checks that run has itself
 * changed the answer of: the app's daily limit counts it, and the runner's
 * balance pays for it. Refused there, the caller would be told no about a run
 * that is under way and charged.
 *
 * The real route and the real run core, over tables that apply every filter
 * they are given and hold the database's rule on (user, key).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { randomUUID } from "node:crypto"
import { memorySupabase, type MemoryDb, type Row } from "../../test/memory-tables.js"

const store = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: store.from } }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => false,
}))
vi.mock("@/lib/orchestration-queue.js", () => ({ orchestrationQueue: { add: vi.fn() } }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

import { appRunnerRoutes, invalidateAppCache } from "../app-runner.js"
import { orchestrationQueue } from "../../lib/orchestration-queue.js"
import { CreditsService } from "../../ee/billing/credits.js"

const RUNNER = "00000000-0000-4000-8000-000000000001"
const CREATOR = "00000000-0000-4000-8000-000000000002"
const VERSION = "00000000-0000-4000-8000-000000000010"
const WORKFLOW = "00000000-0000-4000-8000-000000000020"
const DRAFT = "00000000-0000-4000-8000-000000000040"
const SLUG = "daily-app"
const KEY = "one-call-one-key"
const OTHER_KEY = "another-call-key"

let db: MemoryDb
let app: FastifyInstance
let eligibility: ReturnType<typeof vi.spyOn>
let covers: ReturnType<typeof vi.spyOn>

/** The client, with the one write memory-tables has no word for: an insert that a held (user, key) turns into nothing. */
function table(name: string) {
  const chain = memorySupabase(db).from(name)
  chain.upsert = (row: Row) => {
    const held = (db.tables[name] ?? []).some((r) => r.user_id === row.user_id && r.idempotency_key === row.idempotency_key)
    return held ? { select: async () => ({ data: [], error: null }) } : (chain.insert as (r: Row) => unknown)(row)
  }
  return chain
}

beforeEach(async () => {
  vi.clearAllMocks()
  invalidateAppCache(SLUG)
  db = {
    tables: {
      published_apps: [
        {
          id: VERSION,
          slug: SLUG,
          version: 1,
          workflow_id: WORKFLOW,
          creator_id: CREATOR,
          deleted_at: null,
          publish_type: "app",
          max_runs_per_user_per_day: null,
          snapshot_nodes: [{ id: "a", type: "generate-image", data: {} }],
          snapshot_edges: [],
          snapshot_settings: {},
          monetization_enabled: false,
          base_estimated_credits: 40,
        },
      ],
      app_runs: [],
      workflow_executions: [],
    },
    defaults: {
      workflow_executions: () => ({ id: randomUUID(), created_at: new Date().toISOString() }),
      app_runs: () => ({ created_at: new Date().toISOString(), deleted_at: null }),
    },
  }
  store.from.mockImplementation(table)
  vi.mocked(orchestrationQueue.add).mockResolvedValue({} as never)
  eligibility = vi.spyOn(CreditsService, "checkAppRunEligibility").mockResolvedValue({ allowed: true })
  covers = vi.spyOn(CreditsService, "checkBalanceCovers").mockResolvedValue({ ok: true })
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = RUNNER
  })
  await app.register(appRunnerRoutes)
  await app.ready()
})

afterEach(async () => {
  eligibility.mockRestore()
  covers.mockRestore()
  await app.close()
})

const set = (row: Row) => Object.assign(db.tables.published_apps![0]!, row)
const run = (key: string | null, payload: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url: `/v1/app/${SLUG}/run`, payload, headers: key ? { "idempotency-key": key } : {} })

/** One run was started, and `repeat` is answered with it. */
function expectOneRun(first: { json(): Record<string, unknown>; statusCode: number }, repeat: { json(): Record<string, unknown>; statusCode: number; headers: Record<string, unknown> }) {
  expect(first.statusCode).toBe(202)
  expect(repeat.statusCode).toBe(202)
  expect(repeat.json()).toEqual({ executionId: first.json().executionId, runId: first.json().runId, status: "pending", deduped: true })
  expect(repeat.headers["x-dedup-hit"]).toBe("1")
  expect(db.tables.workflow_executions).toHaveLength(1)
  expect(db.tables.app_runs).toHaveLength(1)
  expect(orchestrationQueue.add).toHaveBeenCalledTimes(1)
}

describe("an app run asked for twice under one key", () => {
  it("the app's daily limit, taken by the first copy, is not the repeat's answer; another call still meets it", async () => {
    set({ max_runs_per_user_per_day: 1 })
    const first = await run(KEY)
    expectOneRun(first, await run(KEY))

    const other = await run(OTHER_KEY)
    expect(other.statusCode).toBe(429)
    expect(other.json().error).toEqual({ code: "rate_limit_exceeded", message: "Daily run limit of 1 reached for this app" })
    expect((await run(null)).statusCode).toBe(429)
    expect(db.tables.workflow_executions).toHaveLength(1)
  })

  it("nor are the runner's app credits, spent by the first copy", async () => {
    const first = await run(KEY)
    eligibility.mockResolvedValue({ allowed: false, error: "No app credits left", appCreditsAllowance: 0 })
    expectOneRun(first, await run(KEY))
    expect((await run(OTHER_KEY)).json().error).toMatchObject({ code: "insufficient_app_credits" })
  })

  it("nor is the balance the creator's fee is checked against", async () => {
    set({ monetization_enabled: true, monetization_flat_fee: 1000, monetization_percent: 0 })
    const first = await run(KEY)
    covers.mockResolvedValue({ ok: false, balance: 3 })
    expectOneRun(first, await run(KEY))
    expect((await run(OTHER_KEY)).statusCode).toBe(402)
  })

  it("two copies side by side, the second refused for what the first has just taken: both are answered with the one run", async () => {
    let first!: Awaited<ReturnType<typeof run>>
    // The second copy has found nothing started; the first one's run lands while its credits are being read.
    eligibility.mockImplementationOnce(async () => {
      first = await run(KEY)
      return { allowed: false, error: "No app credits left", appCreditsAllowance: 0 }
    })
    const second = await run(KEY)
    expectOneRun(first, second)
  })

  it("a run that cannot be looked up is an error, never a second run", async () => {
    await run(KEY)
    db.failReads = new Set(["workflow_executions"])
    const again = await run(KEY)
    expect(again.statusCode).toBe(500)
    expect(orchestrationQueue.add).toHaveBeenCalledTimes(1)
  })

  it("a run whose row could not be written gives its key back: the retry starts one", async () => {
    let refusals = 1
    db.guards = { app_runs: ({ kind }) => (kind === "insert" && refusals-- > 0 ? { code: "57014", message: "canceling statement due to statement timeout" } : null) }
    const failed = await run(KEY)
    expect(failed.statusCode).toBe(500)
    expect(db.tables.workflow_executions).toEqual([expect.objectContaining({ status: "failed", idempotency_key: null })])

    const retry = await run(KEY)
    expect(retry.statusCode).toBe(202)
    expect(retry.json().deduped).toBe(false)
    expect(orchestrationQueue.add).toHaveBeenCalledTimes(1)
  })
})

describe("a saved run started twice under one key", () => {
  beforeEach(() => {
    db.tables.app_runs = [{ id: DRAFT, app_id: VERSION, runner_id: RUNNER, execution_id: null, status: "draft", deleted_at: null, created_at: new Date().toISOString() }]
  })

  it("is started once; the same run started again on purpose, under a key of its own, runs again", async () => {
    const first = await run(KEY, { runId: DRAFT })
    expect(first.json()).toEqual({ executionId: expect.any(String), runId: DRAFT, status: "pending" })
    expectOneRun(first, await run(KEY, { runId: DRAFT }))

    const again = await run(OTHER_KEY, { runId: DRAFT })
    expect(again.statusCode).toBe(202)
    expect(again.json().executionId).not.toBe(first.json().executionId)
    expect(orchestrationQueue.add).toHaveBeenCalledTimes(2)
    // The run has moved on to the later execution, and the first call's repeat still names its own.
    expect((await run(KEY, { runId: DRAFT })).json()).toMatchObject({ executionId: first.json().executionId, runId: DRAFT, deduped: true })
  })

  it("two copies side by side: the one that loses the insert is answered with the other's run", async () => {
    let first!: Awaited<ReturnType<typeof run>>
    eligibility.mockImplementationOnce(async () => {
      first = await run(KEY, { runId: DRAFT })
      return { allowed: true }
    })
    const second = await run(KEY, { runId: DRAFT })
    expectOneRun(first, second)
  })

  it("a run gone while it was being started: 404, and its key is given back", async () => {
    db.beforeWrite = { app_runs: () => void (db.tables.app_runs = []) }
    const res = await run(KEY, { runId: DRAFT })
    expect(res.statusCode).toBe(404)
    expect(orchestrationQueue.add).not.toHaveBeenCalled()
    expect(db.tables.workflow_executions).toEqual([expect.objectContaining({ status: "failed", idempotency_key: null })])
  })
})
