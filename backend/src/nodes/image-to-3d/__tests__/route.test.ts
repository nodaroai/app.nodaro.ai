/**
 * POST /v1/image-to-3d (the unit's route.ts): validates the body BEFORE the
 * credit guard (a run the model would refuse hears its 400 naming the field,
 * never a 402 and never a held run), needs a user, holds the row of its
 * quality and texture at the guard and at the reservation, inserts the job and
 * queues it on the video queue under the node's type with the provider model
 * named. A quote runs the same chain.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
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
  creditGuard: (resolver: (req: FastifyRequest) => string) => async (req: FastifyRequest) => {
    const { MIN_IDEMPOTENCY_KEY_LENGTH } = await import("@/lib/dedup-fingerprint.js")
    const raw = req.headers["idempotency-key"]
    const key = typeof raw === "string" ? raw.trim() : ""
    if (key.length >= MIN_IDEMPOTENCY_KEY_LENGTH) req.idempotencyKey = key
    m.resolved.push(resolver(req))
  },
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 1, watermark: false }
  },
}))

import { IMAGE_MODEL3D_QUALITIES, IMAGE_MODEL3D_TEXTURES } from "@nodaro/render-rules"
import { route } from "../route.js"
import { quote } from "../quote.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const URL = "/v1/image-to-3d"
const FRONT = "https://media.test/chair-front.png"
const BACK = "https://media.test/chair-back.png"

async function makeApp(userId: string | null = USER_ID): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = userId ?? undefined
  })
  await app.register(route)
  await app.ready()
  return app
}

beforeEach(() => {
  m.resolved = []
  m.reserveIds = []
  m.insertJob.mockReset().mockResolvedValue({ row: { id: "job-1" }, created: true })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
})

describe("POST /v1/image-to-3d", () => {
  it("queues one front photo with the defaults: medium, a 4K texture, GLB", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual(["image-to-3d:medium:4k"])
    expect(m.reserveIds).toEqual(["image-to-3d:medium:4k"])
    expect(m.queueAdd).toHaveBeenCalledWith("image-to-3d", {
      jobId: "job-1", frontImageUrl: FRONT, geometryQuality: "medium", texture: "4k", fileFormat: "glb", model: "seed3d-3-image-to-3d", usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1]).toMatchObject({ user_id: USER_ID, status: "pending", input_data: expect.objectContaining({ frontImageUrl: FRONT, geometryQuality: "medium", texture: "4k", fileFormat: "glb" }) })
  })

  it("queues every view given and every setting, normalized", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { frontImageUrl: FRONT, backImageUrl: BACK, topImageUrl: "https://media.test/top.png", geometryQuality: "high", texture: "none", fileFormat: "stl", faceCount: 250_000, geometryDetail: "smooth" } })
    expect(res.statusCode).toBe(200)
    expect(m.reserveIds).toEqual(["image-to-3d:high:none"])
    expect(m.queueAdd.mock.calls[0]![1]).toEqual({
      jobId: "job-1", frontImageUrl: FRONT, backImageUrl: BACK, topImageUrl: "https://media.test/top.png", geometryQuality: "high", texture: "none", fileFormat: "stl", faceCount: 250_000, geometryDetail: "smooth", model: "seed3d-3-image-to-3d", usageLogId: "ul-1",
    })
  })

  it("holds the row of each quality and texture, whatever the format", async () => {
    const app = await makeApp()
    for (const geometryQuality of IMAGE_MODEL3D_QUALITIES) {
      for (const texture of IMAGE_MODEL3D_TEXTURES) {
        await app.inject({ method: "POST", url: URL, payload: { frontImageUrl: FRONT, geometryQuality, texture, fileFormat: "obj" } })
      }
    }
    const expected = IMAGE_MODEL3D_QUALITIES.flatMap((q) => IMAGE_MODEL3D_TEXTURES.map((t) => `image-to-3d:${q}:${t}`))
    expect(m.resolved).toEqual(expected)
    expect(m.reserveIds).toEqual(expected)
  })

  it("an unknown key in the body, and a server run's own `quality`, are neither stored nor queued", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { frontImageUrl: FRONT, quality: "ultra", meshUrl: "https://x.test/m.glb", prompt: "a chair" } })
    expect(m.reserveIds).toEqual(["image-to-3d:medium:4k"])
    for (const key of ["quality", "meshUrl", "prompt"]) {
      expect(m.queueAdd.mock.calls[0]![1]).not.toHaveProperty(key)
      expect(m.insertJob.mock.calls[0]![1].input_data).not.toHaveProperty(key)
    }
  })

  it.each([
    ["a geometry detail at low quality", { frontImageUrl: FRONT, geometryQuality: "low", geometryDetail: "micro" }, "geometryDetail", /needs High quality or above/],
    ["a geometry detail at the default (medium) quality", { frontImageUrl: FRONT, geometryDetail: "smooth" }, "geometryDetail", /needs High quality or above/],
    ["STL with the default (4K) texture", { frontImageUrl: FRONT, fileFormat: "stl" }, "fileFormat", /STL files carry no texture/],
    ["STL with an 8K texture", { frontImageUrl: FRONT, fileFormat: "stl", texture: "8k" }, "fileFormat", /STL files carry no texture/],
    ["a face count under the quality's range", { frontImageUrl: FRONT, geometryQuality: "low", faceCount: 9_999 }, "faceCount", /between 10,000 and 500,000 at Low quality/],
    ["a face count over the quality's range", { frontImageUrl: FRONT, geometryQuality: "ultra", faceCount: 3_500_001 }, "faceCount", /between 2,000,000 and 3,500,000 at Ultra quality/],
    ["a face count that is not whole", { frontImageUrl: FRONT, faceCount: 40_000.5 }, "faceCount", /whole number/],
  ])("%s: 400 validation_error naming the field, before the guard holds anything", async (_name, payload, path, message) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toMatch(message)
    expect(res.json().error.issues[0].path).toBe(path)
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it.each([
    ["no front photo", { backImageUrl: BACK }],
    ["a front photo that is not a URL", { frontImageUrl: "chair.png" }],
    ["an unknown quality", { frontImageUrl: FRONT, geometryQuality: "best" }],
    ["an unknown texture", { frontImageUrl: FRONT, texture: "16k" }],
    ["an unknown file format", { frontImageUrl: FRONT, fileFormat: "blend" }],
    ["an unknown geometry detail", { frontImageUrl: FRONT, geometryQuality: "high", geometryDetail: "sharp" }],
    ["a face count that is not a number", { frontImageUrl: FRONT, faceCount: "many" }],
  ])("%s: 400 before the guard", async (_name, payload) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload })
    expect(res.statusCode).toBe(400)
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("needs a user", async () => {
    const app = await makeApp(null)
    const res = await app.inject({ method: "POST", url: URL, payload: { frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(401)
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("a repeat that loses the insert to the first request is answered with its run, and holds nothing", async () => {
    m.insertJob.mockResolvedValueOnce({ row: { id: "job-first" }, created: false })
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, headers: { "idempotency-key": "chair-front-key-1" }, payload: { frontImageUrl: FRONT } })
    expect(m.insertJob.mock.calls[0]![2]).toBe("chair-front-key-1")
    expect(res.json()).toEqual({ jobId: "job-first", deduped: true })
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })
})

describe("image-to-3d quote", () => {
  const quoteReq = (body: Record<string, unknown>) => ({ body, priceNotes: { adjustments: [], warnings: [] } }) as unknown as FastifyRequest
  const replyOf = () => {
    const sent: Array<{ status: number; body: unknown }> = []
    let status = 200
    const reply = { status: (s: number) => { status = s; return reply }, send: (body: unknown) => { sent.push({ status, body }); return reply }, sent: false } as unknown as FastifyReply
    return { reply, sent }
  }

  it("prices the row a run holds", async () => {
    const req = quoteReq({ frontImageUrl: FRONT, geometryQuality: "xhigh", texture: "8k", fileFormat: "fbx" })
    const { reply, sent } = replyOf()
    for (const step of quote.pricing.prechecks) await step(req, reply)
    expect(sent).toEqual([])
    expect(quote.pricing.modelResolver(req)).toBe("image-to-3d:xhigh:8k")
  })

  it("refuses to price a run the model would refuse, with the route's sentence", async () => {
    const req = quoteReq({ frontImageUrl: FRONT, fileFormat: "stl", texture: "4k" })
    const { reply, sent } = replyOf()
    for (const step of quote.pricing.prechecks) await step(req, reply)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.status).toBe(400)
    expect(JSON.stringify(sent[0]!.body)).toMatch(/STL files carry no texture/)
  })
})
