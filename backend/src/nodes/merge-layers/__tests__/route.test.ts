/**
 * POST /v1/merge-layers (the unit's route.ts): validates the body BEFORE the
 * credit guard (a malformed request hears its 400, never a 402), reads the
 * layers by the shared rule, charges the flat row of the unit's type at the
 * guard and at the reservation, and queues the job on the video queue under
 * the node's type with the layers in drawing order.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
  overLimit: false,
  limiterOpts: undefined as unknown,
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url().refine((u) => u.startsWith("https://"), "not a safe link") }
})
vi.mock("@/lib/insert-job.js", () => ({ insertJobIdempotent: m.insertJob }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: m.queueAdd }, redis: {} }))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: vi.fn().mockResolvedValue("flipped") }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn().mockResolvedValue(true) }))
vi.mock("@/middleware/rate-limit.js", () => ({
  rateLimiter: (opts: unknown) => async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    m.limiterOpts = opts
    if (m.overLimit) return reply.status(429).send({ error: { code: "rate_limited" } })
  },
}))
vi.mock("@/middleware/credit-guard.js", async () => ({
  creditGuard: (resolver: (req: FastifyRequest) => string) => async (req: FastifyRequest) => {
    m.resolved.push(resolver(req))
  },
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 1, watermark: false }
  },
}))

import { route } from "../route.js"
import { quote } from "../quote.js"
import { judgedInputLinks } from "../../../lib/input-links.js"
import { inputLinkReadingForRoute } from "../../../lib/input-link-lanes.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const URL = "/v1/merge-layers"
const BASE = "https://media.test/base.png"
const A = "https://media.test/a.png"
const B = "https://media.test/b.png"
const NORM = { x1: 100, y1: 200, x2: 600, y2: 700 }

async function makeApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = USER_ID
  })
  await app.register(route)
  await app.ready()
  return app
}

const queued = () => m.queueAdd.mock.calls[0]![1] as Record<string, unknown>

beforeEach(() => {
  m.resolved = []
  m.reserveIds = []
  m.overLimit = false
  m.insertJob.mockReset().mockResolvedValue({ row: { id: "job-1" }, created: true })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
})

describe("POST /v1/merge-layers", () => {
  it("layer data alone: the layers it names, in stacking order, at the flat row of the unit's type", async () => {
    const app = await makeApp()
    const res = await app.inject({
      method: "POST",
      url: URL,
      payload: { imageUrl: BASE, layerData: [{ url: A, zIndex: 2, boxNormalized: NORM, name: "Fox", description: "A red fox", nameOriginal: "狐狸", descriptionOriginal: "一只红狐狸" }, { url: B, zIndex: 1, baseUrl: BASE }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual(["merge-layers"])
    expect(m.reserveIds).toEqual(["merge-layers"])
    expect(m.queueAdd).toHaveBeenCalledWith("merge-layers", {
      jobId: "job-1",
      imageUrl: BASE,
      layers: [
        { url: B, position: 2, zIndex: 1 },
        { url: A, position: 1, zIndex: 2, boxNormalized: NORM },
      ],
      format: "png",
      usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1]).toMatchObject({ user_id: USER_ID, status: "pending", input_data: expect.objectContaining({ imageUrl: BASE, format: "png" }) })
  })

  it("layer files with their data matched by link, a selection and JPEG", async () => {
    const app = await makeApp()
    const res = await app.inject({
      method: "POST",
      url: URL,
      payload: { imageUrl: BASE, layerUrls: [A, B], layerData: [{ url: B, zIndex: 1, boxNormalized: NORM }], layersToMerge: [2], format: "jpeg" },
    })
    expect(res.statusCode).toBe(200)
    expect(queued()).toMatchObject({ layers: [{ url: B, position: 2, zIndex: 1, boxNormalized: NORM }], format: "jpeg" })
  })

  it("layer files with no data: each over the whole base, in list order", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerUrls: [A, B] } })
    expect(res.statusCode).toBe(200)
    expect(queued().layers).toEqual([{ url: A, position: 1, zIndex: 1 }, { url: B, position: 2, zIndex: 2 }])
  })

  it("refuses, before any price is resolved, with the field the problem is about", async () => {
    const app = await makeApp()
    for (const [payload, path] of [
      [{ layerUrls: [A] }, "imageUrl"],
      [{ imageUrl: "not a link", layerUrls: [A] }, "imageUrl"],
      [{ imageUrl: BASE }, "layerUrls"],
      [{ imageUrl: BASE, layerData: [] }, "layerUrls"],
      [{ imageUrl: BASE, layerData: "[]" }, "layerData"],
      [{ imageUrl: BASE, layerData: [{ url: A, box: { x1: 5, y1: 5, x2: 5, y2: 9 } }] }, "layerData"],
      [{ imageUrl: BASE, layerData: [{ url: "http://insecure.test/a.png" }] }, "layerData"],
      [{ imageUrl: BASE, layerData: [{ url: "file:///etc/passwd" }] }, "layerData"],
      [{ imageUrl: BASE, layerUrls: [A], layersToMerge: [2] }, "layersToMerge"],
      [{ imageUrl: BASE, layerUrls: [A], layersToMerge: [0] }, "layersToMerge.0"],
      [{ imageUrl: BASE, layerUrls: [A], format: "webp" }, "format"],
      [{ imageUrl: BASE, layerUrls: Array.from({ length: 101 }, () => A) }, "layerUrls"],
    ] as const) {
      const res = await app.inject({ method: "POST", url: URL, payload })
      expect(res.statusCode, JSON.stringify(payload).slice(0, 120)).toBe(400)
      const error = res.json().error as { code: string; issues?: Array<{ path: string }> }
      expect(error.code).toBe("validation_error")
      expect(error.issues?.[0]?.path, JSON.stringify(payload).slice(0, 120)).toBe(path)
    }
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("the row carries the request's Idempotency-Key; a repeat is answered with the first job, and holds and queues nothing", async () => {
    const app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      req.userId = USER_ID
      req.idempotencyKey = "press-1"
    })
    await app.register(route)
    await app.ready()
    await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerUrls: [A] } })
    expect(m.insertJob.mock.calls[0]![2]).toBe("press-1")
    expect(m.reserveIds).toEqual(["merge-layers"])

    m.insertJob.mockResolvedValue({ row: { id: "job-1" }, created: false })
    const again = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerUrls: [A] } })
    expect(again.statusCode).toBe(200)
    expect(again.json()).toEqual({ jobId: "job-1", deduped: true })
    expect(again.headers["x-dedup-hit"]).toBe("1")
    expect(m.reserveIds).toEqual(["merge-layers"])
    expect(m.queueAdd).toHaveBeenCalledTimes(1)
  })

  it("the run's burst limit (30 a minute) is asked after the pricing chain and before the job row: over it, a 429 with nothing inserted, held or queued", async () => {
    const app = await makeApp()
    m.overLimit = true
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerUrls: [A] } })
    expect(res.statusCode).toBe(429)
    expect(m.limiterOpts).toMatchObject({ windowMs: 60_000, max: 30 })
    expect(m.resolved).toEqual(["merge-layers"])
    expect(m.insertJob).not.toHaveBeenCalled()
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("a failed insert is a 500, with nothing held or queued", async () => {
    m.insertJob.mockRejectedValue(new Error("db down"))
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerUrls: [A] } })
    expect(res.statusCode).toBe(500)
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("every link of a request sits where the deployment's input-link rule judges it by name; a bare link in the layer data is a 400", async () => {
    const body = { imageUrl: BASE, layerUrls: [A], layerData: [{ url: B, baseUrl: BASE, name: "Fox", zIndex: 1 }] }
    expect(judgedInputLinks(body, inputLinkReadingForRoute("POST /v1/merge-layers") ?? {}).map((f) => `${f.field} ${f.value}`).sort()).toEqual(
      [`imageUrl ${BASE}`, `layerData[].baseUrl ${BASE}`, `layerData[].url ${B}`, `layerUrls[] ${A}`].sort(),
    )
    const app = await makeApp()
    for (const layerData of [[B], [{ url: A }, B], [[{ url: B }]]]) {
      const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerData } })
      expect(res.statusCode, JSON.stringify(layerData)).toBe(400)
      expect((res.json().error as { issues: Array<{ path: string }> }).issues[0]!.path).toMatch(/^layerData/)
    }
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("a listed layer file the layer data does not name, or a box far outside the picture, is a 400 on layerData before any hold", async () => {
    const app = await makeApp()
    for (const payload of [
      { imageUrl: BASE, layerUrls: [A, B], layerData: [{ url: A, boxNormalized: NORM }] },
      { imageUrl: BASE, layerData: [{ url: A, boxNormalized: { x1: 0, y1: 0, x2: 5000, y2: 500 } }] },
      { imageUrl: BASE, layerData: [{ url: A, box: { x1: 0, y1: 0, x2: 1e12, y2: 500 } }] },
    ]) {
      const res = await app.inject({ method: "POST", url: URL, payload })
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect((res.json().error as { issues: Array<{ path: string }> }).issues[0]!.path).toBe("layerData")
    }
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
    // A signed copy of the entry's file is that entry's layer.
    const ok = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerUrls: [`${A}?sig=1`], layerData: [{ url: `${A}?sig=2`, boxNormalized: NORM }] } })
    expect(ok.statusCode).toBe(200)
    expect(queued().layers).toEqual([{ url: `${A}?sig=1`, position: 1, zIndex: 1, boxNormalized: NORM }])
  })

  it("a layer the selection leaves out is not held to the link rule (it is never read)", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerData: [{ url: A }, { url: "http://insecure.test/b.png" }], layersToMerge: [1] } })
    expect(res.statusCode).toBe(200)
    expect(queued().layers).toEqual([{ url: A, position: 1, zIndex: 1 }])
  })

  it("the quote reads the same body and resolves the same row", () => {
    expect(quote.pricing.modelResolver({} as FastifyRequest)).toBe("merge-layers")
    expect(quote.body().safeParse({ imageUrl: BASE, layerUrls: [A] }).success).toBe(true)
    expect(quote.body().safeParse({ layerUrls: [A] }).success).toBe(false)
  })
})
