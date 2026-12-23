/**
 * A refused run stops at its refusal. `reply.sent` is true only once the
 * response has ended, and the app's async `onSend` hooks run before that, so
 * a guard or a reservation that refused and returned at once let the request
 * go on: the route created a job and held credits for a run it had refused.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const mocks = vi.hoisted(() => ({ guard: vi.fn(), reserve: vi.fn() }))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/admin-check.js", () => ({ checkIsAdmin: async () => false, warmAdminCache: vi.fn() }))
vi.mock("@/ee/lib/credit-guard-impl.js", () => ({
  creditGuardImpl: () => mocks.guard,
  reserveCreditsForJobImpl: mocks.reserve,
}))

import { creditGuard, reserveCreditsForJob } from "../credit-guard.js"

const refuse = async (_req: FastifyRequest, reply: FastifyReply): Promise<undefined> => {
  reply.status(413).send({ error: { code: "storage_limit_exceeded" } })
  return undefined
}

let app: FastifyInstance
afterEach(async () => {
  await app.close()
  mocks.guard.mockReset()
  mocks.reserve.mockReset()
})

async function run(beforePricing?: (req: FastifyRequest, reply: FastifyReply) => Promise<void>) {
  const insertJob = vi.fn()
  const enqueue = vi.fn()
  app = Fastify({ logger: false })
  for (let i = 0; i < 5; i++) app.addHook("onSend", async (_req, _reply, payload) => payload)
  app.post("/v1/x", { preHandler: creditGuard(() => "some-model", { beforePricing }) }, async (req, reply) => {
    insertJob()
    await reserveCreditsForJob(req, reply, "job-1", "some-model")
    if (reply.sent) return
    enqueue()
    return { ok: true }
  })
  const res = await app.inject({ method: "POST", url: "/v1/x", payload: { a: 1 } })
  await new Promise((r) => setTimeout(r, 20))
  return { status: res.statusCode, inserted: insertJob.mock.calls.length, enqueued: enqueue.mock.calls.length }
}

describe("a refused run stops at its refusal, behind async response hooks", () => {
  it("creates no job when the guard refuses", async () => {
    mocks.guard.mockImplementation(refuse)
    expect(await run()).toEqual({ status: 413, inserted: 0, enqueued: 0 })
  })

  it("asks no price and creates no job when the route's own step refuses", async () => {
    expect(await run(refuse)).toEqual({ status: 413, inserted: 0, enqueued: 0 })
    expect(mocks.guard).not.toHaveBeenCalled()
  })

  it("queues nothing when the reservation refuses", async () => {
    mocks.reserve.mockImplementation(refuse)
    expect(await run()).toEqual({ status: 413, inserted: 1, enqueued: 0 })
  })

  it("lets an allowed run through", async () => {
    mocks.reserve.mockResolvedValue({ usageLogId: "u1", creditsReserved: 1 })
    expect(await run()).toEqual({ status: 200, inserted: 1, enqueued: 1 })
  })
})
