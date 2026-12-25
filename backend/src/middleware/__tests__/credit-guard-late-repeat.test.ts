/**
 * A request repeated under its Idempotency-Key is answered with the job the
 * first one started, however long after it: a client's own time limit is
 * longer than any short window, so the repeat of a call that timed out comes
 * minutes later. It is answered before the storage and balance checks, whose
 * answer the first request's own hold changes: 300 credits, a 198-credit video
 * started, and the repeat would be told "insufficient credits" for a job that
 * is running and paid for.
 *
 * The real guard and its real lookup, over a jobs table that applies every
 * filter it is given.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  credits: true,
  jobs: [] as Array<Record<string, unknown>>,
  /** The payer's balance after what the jobs hold, and the price of one run. */
  balance: 300,
  price: 198,
  checks: 0,
}))

vi.mock("@/lib/config.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/config.js")>()),
  hasCredits: () => m.credits,
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), q),
        gte: (col: string, v: string) => (filters.push((r) => String(r[col]) >= v), q),
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: m.jobs.find((r) => filters.every((f) => f(r))) ?? null, error: null }),
      }
      return q
    },
  },
}))
vi.mock("@/ee/lib/credit-guard-impl.js", () => ({
  // The balance check: what the jobs already hold is gone from it.
  creditGuardImpl: () => async (_req: FastifyRequest, reply: FastifyReply) => {
    m.checks++
    if (m.balance - m.jobs.length * m.price < m.price) {
      await reply.status(402).send({ error: { code: "insufficient_credits", message: "Not enough credits" } })
    }
  },
  reserveCreditsForJobImpl: vi.fn(),
}))

import { creditGuard } from "../credit-guard.js"

const USER = "00000000-0000-4000-8000-000000000001"
const KEY = "one-call-one-key"
let app: FastifyInstance

async function start(): Promise<void> {
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = USER
  })
  app.post("/v1/image-to-video", { preHandler: creditGuard(() => "flux") }, async (req) => {
    const id = `job-${m.jobs.length + 1}`
    m.jobs.push({ id, user_id: USER, idempotency_key: req.idempotencyKey, status: "processing", input_data: {}, created_at: new Date().toISOString() })
    return { jobId: id }
  })
  await app.ready()
}

beforeEach(() => {
  Object.assign(m, { credits: true, jobs: [], balance: 300, price: 198, checks: 0 })
})
afterEach(() => app.close())

const post = (key: string) =>
  app.inject({ method: "POST", url: "/v1/image-to-video", payload: { imageUrl: "https://cdn.example/a.png" }, headers: { "idempotency-key": key } })
/** The first request was sent this long ago. */
const ago = (ms: number) => {
  m.jobs[0]!.created_at = new Date(Date.now() - ms).toISOString()
}

describe("creditGuard: a repeat long after the first request", () => {
  it.each([["95 seconds", 95_000], ["a day", 86_400_000]])("%s later it answers the job that is running, though the balance no longer covers a second one", async (_name, ms) => {
    await start()
    expect((await post(KEY)).json()).toEqual({ jobId: "job-1" })
    ago(ms)
    const again = await post(KEY)
    expect(again.statusCode).toBe(200)
    expect(again.json()).toEqual({ jobId: "job-1", deduped: true })
    expect(again.headers["x-dedup-hit"]).toBe("1")
    // Nothing was checked for it, and nothing started.
    expect(m.checks).toBe(1)
    expect(m.jobs).toHaveLength(1)
  })

  it("another key is another request: it meets the balance check", async () => {
    await start()
    await post(KEY)
    ago(95_000)
    const other = await post("another-call-key")
    expect(other.statusCode).toBe(402)
    expect(m.jobs).toHaveLength(1)
  })

  it("where nothing is charged too", async () => {
    m.credits = false
    await start()
    await post(KEY)
    ago(95_000)
    expect((await post(KEY)).json()).toEqual({ jobId: "job-1", deduped: true })
    expect(m.jobs).toHaveLength(1)
  })
})
