/**
 * GET /v1/pipelines/:id and `walletRefusal`: a step a deployment's external
 * wallet declined, saying why or offering a next step, is named on the
 * pipeline while it is under way or failed. With nothing declined the reply
 * is exactly what it was. The reader itself is tested in
 * lib/__tests__/pipeline-wallet-refusal.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { ConcurrencyGate } from "../../lib/concurrency-lanes/gate.js"
import { makeFakeLaneClient, makeFakeLaneStore } from "../../lib/concurrency-lanes/__tests__/fake-lane-redis.js"
import { makeFakeLaneDb, type FakeLaneDb } from "../../lib/concurrency-lanes/__tests__/fake-lane-db.js"

const USER = "00000000-0000-4000-8000-0000000000aa"
const PIPELINE = "00000000-0000-4000-8000-000000000111"

const refs = vi.hoisted(() => ({
  gate: null as unknown,
  db: null as unknown as { client: { from(t: string): unknown } },
  refusal: null as unknown as (pipelineId: string, userId: string) => Promise<unknown>,
}))

vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  hasCredits: () => true,
  hasAdmin: () => true,
  isCommunity: () => false,
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => refs.db.client.from(t) } }))
vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => refs.gate }))
vi.mock("@/lib/pipeline-wallet-refusal.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pipeline-wallet-refusal.js")>()),
  pipelineWalletRefusal: (pipelineId: string, userId: string) => refs.refusal(pipelineId, userId),
}))

import { pipelinesRoutes } from "../pipelines.js"
import { resetLaneColumnsForTests } from "../../lib/concurrency-lanes/columns.js"

let app: FastifyInstance
let db: FakeLaneDb
const refusalReads = vi.fn(async (_pipelineId: string, _userId: string): Promise<unknown> => undefined)

const pipeline = (over: Record<string, unknown> = {}) => ({
  id: PIPELINE, user_id: USER, status: "running", current_stage: "animate", spent_credits: 40, reserved_credits: 300,
  upfront_credit_estimate: 300, branched_from_pipeline_id: null, branched_from_stage: null, mode: "auto",
  failure_reason: null, current_progress_message: null, ...over,
})

beforeEach(async () => {
  db = makeFakeLaneDb()
  refs.db = db
  refs.gate = new ConcurrencyGate({ client: () => makeFakeLaneClient(makeFakeLaneStore()), now: () => Date.now() })
  refusalReads.mockReset()
  refusalReads.mockResolvedValue(undefined)
  refs.refusal = refusalReads
  resetLaneColumnsForTests()
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = USER
  })
  await app.register(pipelinesRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const read = async () => {
  const res = await app.inject({ method: "GET", url: `/v1/pipelines/${PIPELINE}` })
  expect(res.statusCode).toBe(200)
  return res.json() as Record<string, unknown>
}

describe("GET /v1/pipelines/:id — walletRefusal", () => {
  it("names what the wallet said about a step it declined, for the owner's pipeline", async () => {
    db.rows("pipelines").push(pipeline())
    refusalReads.mockResolvedValue({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" })

    const body = await read()

    expect(body.walletRefusal).toEqual({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" })
    expect(refusalReads).toHaveBeenCalledWith(PIPELINE, USER)
  })

  it("with nothing declined the reply is exactly what it was", async () => {
    db.rows("pipelines").push(pipeline())

    const body = await read()

    const { user_id: _owner, ...shown } = pipeline()
    expect(body).toEqual(shown)
  })

  it("is asked for a pipeline awaiting approval or failed, never for one that finished, was stopped or waits to start", async () => {
    for (const status of ["awaiting_approval", "failed"]) {
      db.rows("pipelines").length = 0
      db.rows("pipelines").push(pipeline({ status }))
      refusalReads.mockResolvedValueOnce({ reason: "payg_cap" })
      expect((await read()).walletRefusal).toEqual({ reason: "payg_cap" })
    }
    refusalReads.mockClear()
    for (const status of ["completed", "cancelled", "queued", "forked"]) {
      db.rows("pipelines").length = 0
      db.rows("pipelines").push(pipeline({ status }))
      expect(await read()).not.toHaveProperty("walletRefusal")
    }
    expect(refusalReads).not.toHaveBeenCalled()
  })
})
