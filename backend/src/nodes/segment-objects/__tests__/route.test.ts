/**
 * POST /v1/segment-objects (the unit's route.ts): validates the body BEFORE
 * the credit guard (a malformed request hears its 400, never a 402), needs a
 * user, holds the row of its settings at the guard and at the reservation —
 * one cutout per name at its resolution, else 6 — inserts the job and queues
 * it on the video queue under the node's type, with the provider model named
 * for the pickup's safety check. A quote runs the same chain and says the hold
 * is the most the run can cost. A retry with the Idempotency-Key of a run
 * already started gets that run back before any credit check.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
  jobs: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const filters: Array<[string, unknown]> = []
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (filters.push([col, v]), q),
        limit: () => q,
        maybeSingle: async () => ({ data: m.jobs.find((r) => filters.every(([c, v]) => r[c] === v)) ?? null, error: null }),
      }
      return q
    },
  },
}))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/insert-job.js", () => ({ insertJobIdempotent: m.insertJob }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: m.queueAdd }, redis: {} }))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: vi.fn() }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: vi.fn() }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn().mockResolvedValue(true) }))
vi.mock("@/middleware/credit-guard.js", async () => ({
  // In the real guard's order: it keeps the request's Idempotency-Key, runs the
  // route's `beforePricing` step (which may answer the request), and only then
  // resolves the price.
  creditGuard: (
    resolver: (req: FastifyRequest) => string,
    opts?: { beforePricing?: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> },
  ) => async (req: FastifyRequest, reply: FastifyReply) => {
    const { MIN_IDEMPOTENCY_KEY_LENGTH } = await import("@/lib/dedup-fingerprint.js")
    const raw = req.headers["idempotency-key"]
    const key = typeof raw === "string" ? raw.trim() : ""
    if (key.length >= MIN_IDEMPOTENCY_KEY_LENGTH) req.idempotencyKey = key
    if (opts?.beforePricing) {
      await opts.beforePricing(req, reply)
      if (reply.sent) return
    }
    m.resolved.push(resolver(req))
  },
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 1, watermark: false }
  },
}))

import { route } from "../route.js"
import { quote } from "../quote.js"
import { clearPromptPolicies, registerPromptPolicy } from "@/lib/prompt-policy.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const URL = "/v1/segment-objects"
const IMAGE = "https://media.test/desk.png"
const MARKED = "https://media.test/desk-marked.png"

async function makeApp(userId: string | null = USER_ID): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = userId ?? undefined
  })
  await app.register(route)
  await app.ready()
  return app
}

afterEach(() => clearPromptPolicies())

beforeEach(() => {
  m.resolved = []
  m.reserveIds = []
  m.jobs = []
  m.insertJob.mockReset().mockResolvedValue({ row: { id: "job-1" }, created: true })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
})

describe("POST /v1/segment-objects", () => {
  it("queues the names trimmed with the defaults, holding one cutout per name", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, objects: [" the red mug ", "the laptop"] } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual(["segment-objects:1K:x2"])
    expect(m.reserveIds).toEqual(["segment-objects:1K:x2"])
    expect(m.queueAdd).toHaveBeenCalledWith("segment-objects", {
      jobId: "job-1", imageUrl: IMAGE, objects: ["the red mug", "the laptop"], placement: "original", resolution: "1K", model: "nano-banana-3-segment", usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1]).toMatchObject({ user_id: USER_ID, status: "pending", input_data: expect.objectContaining({ imageUrl: IMAGE, objects: ["the red mug", "the laptop"], resolution: "1K" }) })
  })

  it("a marked image alone holds 6 cutouts at its resolution and is queued with its placement and prompt", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, markedImageUrl: MARKED, placement: "centered", resolution: "4K", prompt: " keep the shadow " } })
    expect(res.statusCode).toBe(200)
    expect(m.reserveIds).toEqual(["segment-objects:4K:x6"])
    expect(m.queueAdd.mock.calls[0]![1]).toEqual({
      jobId: "job-1", imageUrl: IMAGE, markedImageUrl: MARKED, placement: "centered", resolution: "4K", prompt: "keep the shadow", model: "nano-banana-3-segment", usageLogId: "ul-1",
    })
  })

  it("the extra instructions pass the deployment's prompt policies before the job records them and the worker sends them; the names do not", async () => {
    registerPromptPolicy({ id: "test", apply: (a) => ({ ...a, prompt: `${a.prompt} [policed]` }) })
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, objects: ["the mug"], placement: "centered", prompt: " keep the shadow " } })
    expect(res.statusCode).toBe(200)
    expect(m.queueAdd.mock.calls[0]![1]).toMatchObject({ objects: ["the mug"], prompt: "keep the shadow [policed]" })
    expect(m.insertJob.mock.calls[0]![1].input_data).toMatchObject({ objects: ["the mug"], prompt: "keep the shadow [policed]" })
  })

  it("a run with no extra instructions is sent none, whatever policy is registered", async () => {
    registerPromptPolicy({ id: "test", apply: (a) => ({ ...a, prompt: `${a.prompt} [policed]` }) })
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, objects: ["the mug"] } })
    expect(m.queueAdd.mock.calls[0]![1]).not.toHaveProperty("prompt")
    expect(m.insertJob.mock.calls[0]![1].input_data).not.toHaveProperty("prompt")
  })

  it("an unknown key in the body is neither stored nor queued", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, objects: ["a"], numLayers: 3, aspectRatio: "16:9" } })
    expect(m.queueAdd.mock.calls[0]![1]).not.toHaveProperty("numLayers")
    expect(m.insertJob.mock.calls[0]![1].input_data).not.toHaveProperty("aspectRatio")
  })

  it.each([
    ["no names and no marked image", { imageUrl: IMAGE }, "objects", /Name at least one object/],
    ["an empty list and no marked image", { imageUrl: IMAGE, objects: [] }, "objects", /Name at least one object/],
    ["seven names", { imageUrl: IMAGE, objects: ["a", "b", "c", "d", "e", "f", "g"] }, "objects", /at most 6, not 7/],
    ["a blank name", { imageUrl: IMAGE, objects: ["a", " "] }, "objects.1", /object 2 is empty/],
    ["a name over 200 characters", { imageUrl: IMAGE, objects: ["x".repeat(201)] }, "objects.0", /longer than 200/],
    ["a prompt over 500 characters", { imageUrl: IMAGE, objects: ["a"], prompt: "x".repeat(501) }, "prompt", /longer than 500/],
  ])("%s: 400 validation_error naming the field, before the guard holds anything", async (_name, payload, path, message) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toMatch(message)
    expect(res.json().error.issues[0].path).toBe(path)
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it.each([
    ["no image", { objects: ["a"] }],
    ["an image that is not a URL", { imageUrl: "desk.png", objects: ["a"] }],
    ["an unknown placement", { imageUrl: IMAGE, objects: ["a"], placement: "left" }],
    ["an unknown resolution", { imageUrl: IMAGE, objects: ["a"], resolution: "3K" }],
    ["names that are not a list", { imageUrl: IMAGE, objects: "the mug" }],
  ])("%s: 400 before the guard", async (_name, payload) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload })
    expect(res.statusCode).toBe(400)
    expect(m.resolved).toEqual([])
  })

  it("a retry with the key of a run already started answers that run, before any price is resolved", async () => {
    m.jobs = [{ id: "job-first", user_id: USER_ID, idempotency_key: "desk-1-mug-key", job_type: "segment-objects", run_type: "segment-objects", status: "processing", created_at: new Date(Date.now() - 120_000).toISOString() }]
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, headers: { "idempotency-key": "desk-1-mug-key" }, payload: { imageUrl: IMAGE, objects: ["a"] } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-first", deduped: true })
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })
})

describe("segment-objects quote", () => {
  const quoteReq = (body: Record<string, unknown>) => ({ body, priceNotes: { adjustments: [], warnings: [] } }) as unknown as FastifyRequest & { priceNotes: { adjustments: Array<{ code: string; message: string }>; warnings: Array<{ code: string }> } }
  const reply = { status: () => reply, send: () => reply, sent: false } as unknown as FastifyReply

  it("holds the row a run holds, and says it is the most the run can cost", async () => {
    const req = quoteReq({ imageUrl: IMAGE, objects: ["a", "b", "c"] })
    for (const step of quote.pricing.prechecks) await step(req, reply)
    expect(quote.pricing.modelResolver(req)).toBe("segment-objects:1K:x3")
    expect(req.priceNotes.adjustments).toEqual([{ code: "max_images", message: expect.stringMatching(/^Priced as 3 cutouts at 1K: one per object named/) }])
    expect(req.priceNotes.warnings.map((w) => w.code)).toEqual(["settles_to_actual"])
  })

  it("a marked image alone is priced as 6 cutouts", async () => {
    const req = quoteReq({ imageUrl: IMAGE, markedImageUrl: MARKED, resolution: "2K" })
    for (const step of quote.pricing.prechecks) await step(req, reply)
    expect(quote.pricing.modelResolver(req)).toBe("segment-objects:2K:x6")
    expect(req.priceNotes.adjustments[0]!.message).toMatch(/^Priced as 6 cutouts at 2K, the most one run returns/)
  })
})
