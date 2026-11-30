/**
 * Of which workflow's run a run is a step (`lib/step-of-run.ts`), and the
 * insert funnel that keeps it (`lib/insert-job.ts`).
 *
 * The engine names its run on every call it makes to one of our own routes;
 * the rows the request inserts are kept as steps of that run, right after they
 * are there. Only the engine's own calls are believed, and a request never
 * fails for it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyRequest } from "fastify"
import { argOf, type QueryResult, type RecordedQuery } from "./fake-supabase-query.js"

const OWNER = "00000000-0000-4000-8000-0000000000a1"
const RUN = "00000000-0000-4000-8000-0000000000e1"

const db = vi.hoisted(() => ({
  log: [] as RecordedQuery[],
  fails: false,
  order: [] as string[],
}))
const rpc = vi.hoisted(() => vi.fn(async (_name: string, _args: unknown): Promise<{ error: { message: string } | null }> => ({ error: null })))
const idempotent = vi.hoisted(() => ({ created: true }))
const blocks = vi.hoisted(() => ({ blocked: false }))
const edition = vi.hoisted(() => ({ credits: true }))

vi.mock("../supabase.js", async () => {
  const { makeFakeFrom: make } = await import("./fake-supabase-query.js")
  const answer = (q: RecordedQuery): QueryResult => {
    if (q.table !== "jobs" || !argOf(q, "insert")) return { data: null, error: null }
    db.order.push("insert")
    if (db.fails) return { data: null, error: { message: "boom" } }
    const rows = argOf(q, "insert")![0]
    return { data: Array.isArray(rows) ? rows.map((_, i) => ({ id: `job-${i}` })) : { id: "job-1" }, error: null }
  }
  return {
    supabase: {
      from: make(db.log, answer),
      rpc: (name: string, args: unknown) => {
        db.order.push(name)
        return rpc(name, args)
      },
    },
  }
})
vi.mock("../idempotent-insert.js", () => ({
  insertWithIdempotencyKey: vi.fn(async () => ({ row: { id: "job-1" }, created: idempotent.created })),
}))
vi.mock("../access-blocks.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../access-blocks.js")>()),
  isUserBlocked: vi.fn(async () => blocks.blocked),
}))
vi.mock("../job-policy-audit.js", () => ({ recordJobPolicyDecision: vi.fn(), hashGateSubject: vi.fn(() => "h") }))
vi.mock("../config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../config.js")>()), hasCredits: () => edition.credits }))

import { insertInternalJob, insertJob, insertJobIdempotent, insertJobs, insertSyncJob } from "../insert-job.js"
import { keepStepsOfRun, stepOfRun, STEP_OF_RUN_HEADER } from "../step-of-run.js"

function makeReq(extra: Record<string, unknown> = {}): FastifyRequest {
  return {
    method: "POST",
    url: "/v1/llm/chat",
    routeOptions: { url: "/v1/llm/chat" },
    headers: { [STEP_OF_RUN_HEADER]: RUN },
    body: {},
    userId: OWNER,
    authKind: "internal",
    log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    ...extra,
  } as unknown as FastifyRequest
}

const ROW = { user_id: OWNER, status: "pending", input_data: { type: "llm-chat" } }
const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)

beforeEach(() => {
  db.log.length = 0
  db.order.length = 0
  db.fails = false
  idempotent.created = true
  blocks.blocked = false
  edition.credits = true
  rpc.mockReset()
  rpc.mockResolvedValue({ error: null })
  warn.mockClear()
})

describe("the run a request is a step of", () => {
  it("is the one the engine's own call names", () => {
    expect(stepOfRun(makeReq())).toBe(RUN)
    expect(stepOfRun(makeReq({ headers: { [STEP_OF_RUN_HEADER]: [RUN, "x"] } }))).toBe(RUN)
  })

  it("is nobody else's to say: what somebody asked for would be no asking", () => {
    for (const authKind of ["jwt", "api_token", "app_token", "billing_key", undefined]) expect(stepOfRun(makeReq({ authKind }))).toBeUndefined()
  })

  it("is none where there is none, or where it is not one", () => {
    for (const headers of [{}, { [STEP_OF_RUN_HEADER]: "" }, { [STEP_OF_RUN_HEADER]: "run-1; drop" }, undefined]) expect(stepOfRun(makeReq({ headers }))).toBeUndefined()
  })
})

describe("keeping it", () => {
  it("is asked for the rows at once, with the run", async () => {
    await keepStepsOfRun(makeReq(), ["a", "b"])
    expect(rpc.mock.calls).toEqual([["analytics_place_run_steps", { p_runs: ["a", "b"], p_execution: RUN }]])
  })

  it("is not asked for nothing, for no run, or where the numbers are not made", async () => {
    await keepStepsOfRun(makeReq(), [])
    await keepStepsOfRun(makeReq(), [undefined, 7])
    await keepStepsOfRun(makeReq({ headers: {} }), ["a"])
    edition.credits = false
    await keepStepsOfRun(makeReq(), ["a"])
    expect(rpc).not.toHaveBeenCalled()
  })

  it("never fails the request, and says what went wrong once", async () => {
    rpc.mockResolvedValue({ error: { message: "no such function" } })
    await keepStepsOfRun(makeReq(), ["a"])
    await keepStepsOfRun(makeReq(), ["b"])
    rpc.mockRejectedValue(new Error("no network"))
    await keepStepsOfRun(makeReq(), ["c"])
    expect(warn.mock.calls.map(([said]) => String(said))).toEqual([expect.stringContaining("no such function"), expect.stringContaining("no network")])
  })
})

describe("the insert funnel", () => {
  it("keeps every row of every lane, after it is there", async () => {
    await insertJob(makeReq(), ROW)
    expect(db.order).toEqual(["insert", "analytics_place_run_steps"])
    expect(rpc).toHaveBeenLastCalledWith("analytics_place_run_steps", { p_runs: ["job-1"], p_execution: RUN })
    await insertSyncJob(makeReq(), { ...ROW, input_data: { type: "llm-chat" } })
    expect(rpc).toHaveBeenCalledTimes(2)
    await insertJobs(makeReq(), [ROW, ROW])
    expect(rpc).toHaveBeenLastCalledWith("analytics_place_run_steps", { p_runs: ["job-0", "job-1"], p_execution: RUN })
    await insertJobIdempotent(makeReq(), ROW, "key")
    expect(rpc).toHaveBeenLastCalledWith("analytics_place_run_steps", { p_runs: ["job-1"], p_execution: RUN })
  })

  it("keeps nothing of a row that was not inserted, or was there before", async () => {
    db.fails = true
    await insertJob(makeReq(), ROW)
    await insertJobs(makeReq(), [ROW])
    db.fails = false
    blocks.blocked = true
    await insertJob(makeReq(), ROW)
    blocks.blocked = false
    // Another run's row, handed back for the same request: it is that run's.
    idempotent.created = false
    await insertJobIdempotent(makeReq(), ROW, "key")
    expect(rpc).not.toHaveBeenCalled()
  })

  it("keeps nothing of anybody else's request, nor of what a worker makes", async () => {
    await insertJob(makeReq({ authKind: "jwt" }), ROW)
    await insertInternalJob("social-publish-worker", ROW)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("inserts the row as it would have without it", async () => {
    await insertJob(makeReq(), ROW)
    await insertJob(makeReq({ headers: {} }), ROW)
    const rows = db.log.filter((q) => q.table === "jobs").map((q) => argOf(q, "insert")![0])
    expect(rows[0]).toEqual(rows[1])
  })

  it("answers the row also when it could not be kept", async () => {
    rpc.mockRejectedValue(new Error("no network"))
    expect(await insertJob(makeReq(), ROW)).toEqual({ data: { id: "job-1" }, error: null })
  })
})
