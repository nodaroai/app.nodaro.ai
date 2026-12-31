/**
 * POST /v1/merge-layers with an edit (decided 2026-12-30): the picture
 * composed by hand. The job carries the layers the edit lists, in its order,
 * each with its box and turn, and `backgroundHidden` only when the edit hides
 * the base; a request without an edit queues exactly what it always did, at
 * the same flat row. A refused edit is a 400 on `edit` before any price is
 * resolved.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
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
vi.mock("@/middleware/rate-limit.js", () => ({ rateLimiter: () => async () => undefined }))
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
import { descriptor } from "../descriptor.generated.js"
import { mergeLayersRun } from "../quote.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const URL = "/v1/merge-layers"
const BASE = "https://media.test/split-a/base.png"
const A1 = "https://media.test/split-a/1.png"
const A2 = "https://media.test/split-a/2.png"
const B1 = "https://media.test/split-b/1.png"
const NORM = { x1: 100, y1: 200, x2: 600, y2: 700 }
const DATA = [
  { url: A1, zIndex: 1, boxNormalized: NORM, baseUrl: BASE },
  { url: A2, zIndex: 2, baseUrl: BASE },
  { url: B1, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 250, y2: 250 }, baseUrl: "https://media.test/split-b/base.png" },
]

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
  m.insertJob.mockReset().mockResolvedValue({ row: { id: "job-1" }, created: true })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
})

describe("POST /v1/merge-layers with an edit", () => {
  it("queues the layers the edit lists, in its order, from more than one split, with box, turn and the base hidden, at the same flat row", async () => {
    const app = await makeApp()
    const box = { x1: -100, y1: 50, x2: 400, y2: 550 }
    const res = await app.inject({
      method: "POST",
      url: URL,
      payload: { imageUrl: BASE, layerData: DATA, edit: { backgroundHidden: true, layers: [{ key: 3, rotation: 45 }, { key: 2, visible: false }, { key: 1, box }] } },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual([descriptor.type])
    expect(m.reserveIds).toEqual([descriptor.type])
    expect(queued()).toEqual({
      jobId: "job-1",
      imageUrl: BASE,
      layers: [
        { url: B1, position: 3, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 250, y2: 250 }, rotation: 45 },
        { url: A1, position: 1, zIndex: 2, boxNormalized: box },
      ],
      format: "png",
      backgroundHidden: true,
      usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1]).toMatchObject({ input_data: expect.objectContaining({ backgroundHidden: true, format: "png" }) })
  })

  it("without an edit the job is exactly what it was: no key of the edit's on it", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerData: DATA.slice(0, 2) } })
    expect(res.statusCode).toBe(200)
    expect(queued()).toEqual({
      jobId: "job-1",
      imageUrl: BASE,
      layers: [{ url: A1, position: 1, zIndex: 1, boxNormalized: NORM }, { url: A2, position: 2, zIndex: 2 }],
      format: "png",
      usageLogId: "ul-1",
    })
    expect(Object.keys(m.insertJob.mock.calls[0]![1].input_data as object).sort()).toEqual(["format", "imageUrl", "layers", "type"])
  })

  it("an edit that only hides the base keeps every layer and Layers to merge", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerData: DATA.slice(0, 2), layersToMerge: [2], edit: { backgroundHidden: true } } })
    expect(res.statusCode).toBe(200)
    expect(queued()).toMatchObject({ layers: [{ url: A2, position: 2, zIndex: 2 }], backgroundHidden: true, format: "png" })
  })

  it("refuses, before any price is resolved, with the field the problem is about", async () => {
    const app = await makeApp()
    for (const [extra, path] of [
      [{ edit: { layers: [{ key: 4 }] } }, "edit"],
      [{ edit: { layers: [{ key: 1 }, { key: 1 }] } }, "edit"],
      [{ edit: { layers: [{ key: 1, visible: false }] } }, "edit"],
      [{ edit: { layers: [] } }, "edit"],
      [{ edit: { layers: [{ key: 1, box: { x1: 10, y1: 10, x2: 10, y2: 90 } }] } }, "edit"],
      [{ edit: { layers: [{ key: 1, box: { x1: 0, y1: 0, x2: 2001, y2: 90 } }] } }, "edit.layers.0.box.x2"],
      [{ edit: { layers: [{ key: 1, rotation: 181 }] } }, "edit.layers.0.rotation"],
      [{ edit: { layers: [{ key: 1, box: NORM, part: { x1: 0, y1: 0, x2: 1001, y2: 500 } }] } }, "edit.layers.0.part.x2"],
      [{ edit: { layers: [{ key: 1, box: NORM, part: { x1: -1, y1: 0, x2: 500, y2: 500 } }] } }, "edit.layers.0.part.x1"],
      [{ edit: { layers: [{ key: 1, box: NORM, part: { x1: 500, y1: 0, x2: 400, y2: 500 } }] } }, "edit"],
      [{ edit: { layers: [{ key: 1, box: NORM, part: { x1: 100, y1: 0, x2: 100.5, y2: 500 } }] } }, "edit"],
      [{ edit: { layers: [{ key: 1, part: { x1: 0, y1: 0, x2: 500, y2: 500 } }] } }, "edit"],
      [{ edit: { layers: [{ key: 0 }] } }, "edit.layers.0.key"],
      [{ edit: { layers: [{ key: 1, visible: "no" }] } }, "edit.layers.0.visible"],
      [{ edit: { backgroundHidden: "yes" } }, "edit.backgroundHidden"],
      [{ edit: "hidden" }, "edit"],
      [{ edit: { layers: [{ key: 1 }] }, layersToMerge: [1] }, "layersToMerge"],
      [{ edit: { backgroundHidden: true }, format: "jpeg" }, "format"],
    ] as const) {
      const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerData: DATA, ...extra } })
      expect(res.statusCode, JSON.stringify(extra)).toBe(400)
      const error = res.json().error as { code: string; issues?: Array<{ path: string }> }
      expect(error.code).toBe("validation_error")
      expect(error.issues?.map((i) => i.path), JSON.stringify(extra)).toContain(path)
    }
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("a layer's part is queued as what the layer draws, into the edit's box, at the same flat row (decided 2026-12-31)", async () => {
    const app = await makeApp()
    const box = { x1: 300, y1: 300, x2: 450, y2: 400 }
    const part = { x1: 620.5, y1: 40, x2: 910, y2: 333.25 }
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: BASE, layerData: DATA, edit: { layers: [{ key: 2, box, part, rotation: -20 }, { key: 1, box }] } } })
    expect(res.statusCode, res.body).toBe(200)
    expect(m.resolved).toEqual([descriptor.type])
    expect(m.reserveIds).toEqual([descriptor.type])
    expect(queued().layers).toEqual([
      { url: A2, position: 2, zIndex: 1, boxNormalized: box, sourceNormalized: part, rotation: -20 },
      { url: A1, position: 1, zIndex: 2, boxNormalized: box },
    ])
  })

  it("a JPEG is still written when the base is shown", async () => {
    const run = mergeLayersRun({ imageUrl: BASE, layerData: DATA, format: "jpeg", edit: { layers: [{ key: 1, rotation: 10 }] } })
    expect(run).toEqual({ run: { imageUrl: BASE, layers: [{ url: A1, position: 1, zIndex: 1, boxNormalized: NORM, rotation: 10 }], format: "jpeg" } })
  })
})
