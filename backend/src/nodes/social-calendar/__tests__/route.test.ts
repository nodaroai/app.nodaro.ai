import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const m = vi.hoisted(() => ({ insertJob: vi.fn(), queueAdd: vi.fn(), ready: true, reserveIds: [] as string[] }))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/insert-job.js", () => ({ insertJob: m.insertJob }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: m.queueAdd }, redis: {} }))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: vi.fn() }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: vi.fn() }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/social-calendar-column.js", () => ({ socialCalendarReady: () => m.ready }))
vi.mock("@/services/social/schedule-post.js", async () => {
  const { z } = await import("zod")
  return {
    NOT_READY: { status: 503, code: "not_available_yet", message: "Not yet" },
    scheduledPayloadFields: { title: z.string().optional(), description: z.string().optional(), tags: z.array(z.string()).optional(), privacy: z.enum(["private", "unlisted", "public"]).optional() },
  }
})
vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 0, watermark: false }
  },
}))

import { route } from "../route.js"

const ACCOUNT = "00000000-0000-4000-8000-0000000000a1"
const VIDEO = "https://media.test/a.mp4"
const good = { accounts: [{ id: ACCOUNT }], videos: [VIDEO] }

async function post(payload: object, userId: string | null = "00000000-0000-4000-8000-000000000001", authMode?: string) {
  const app: FastifyInstance = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = userId ?? undefined
    if (authMode) (req as unknown as { authMode: string }).authMode = authMode
  })
  await app.register(route)
  return app.inject({ method: "POST", url: "/v1/social-calendar", payload })
}

beforeEach(() => {
  m.ready = true
  m.reserveIds = []
  m.insertJob.mockReset().mockResolvedValue({ data: { id: "job-1" }, error: null })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
})

describe("POST /v1/social-calendar", () => {
  it("queues a run that waits for approval unless told otherwise, on the free row", async () => {
    const res = await post(good)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.reserveIds).toEqual(["social-calendar"])
    expect(m.queueAdd.mock.calls[0]![1]).toEqual({
      jobId: "job-1", mode: "wait", accounts: [{ id: ACCOUNT, when: "usual" }], videos: [VIDEO], text: "", usageLogId: "ul-1",
    })
  })

  it.each([
    ["no account", { ...good, accounts: [] }],
    ["the same account twice", { ...good, accounts: [{ id: ACCOUNT }, { id: ACCOUNT }] }],
    ["nothing to post", { accounts: good.accounts, text: "  " }],
    ["an unknown mode", { ...good, mode: "now" }],
    ["an unknown privacy", { ...good, accounts: [{ id: ACCOUNT, settings: { privacy: "friends" } }] }],
  ])("400s on %s, and queues nothing", async (_name, body) => {
    expect((await post(body)).statusCode).toBe(400)
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("needs a person", async () => {
    expect((await post(good, null)).statusCode).toBe(401)
  })

  it("answers 503 until the calendar's columns exist", async () => {
    m.ready = false
    const res = await post(good)
    expect(res.statusCode).toBe(503)
    expect(m.insertJob).not.toHaveBeenCalled()
  })
})
