/**
 * POST /v1/texture-a-mesh (the unit's route.ts): validates the body and the
 * model file BEFORE the credit guard (a run the model would refuse hears its
 * 400 naming the field or the file, never a 402 and never a held run), needs a
 * user, holds the row of its texture size at the guard and at the reservation,
 * inserts the job and queues it on the video queue under the node's type with
 * the provider model named — sending the model the guard stored, never the
 * caller's link. A quote runs the same chain and stores nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
  onStorage: vi.fn(),
  inspect: vi.fn(),
  /** What the guard's own gates answer ahead of the route's step (a scope, a model deny, a repeated key): a status, or nothing. */
  gateRefuses: undefined as number | undefined,
  order: [] as string[],
  restricted: vi.fn(),
  linkRefusal: vi.fn(),
  /** The balance check's answer inside the guard: a status, or nothing. */
  balanceRefuses: undefined as number | undefined,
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
vi.mock("@/lib/own-storage-url.js", () => ({ isOwnStoredFileUrl: (url: string) => url.startsWith("https://cdn.test/") }))
vi.mock("@/lib/link-imports.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/link-imports.js")>("@/lib/link-imports.js")
  return { ...actual, linkImportRefusal: m.linkRefusal }
})
vi.mock("@/lib/content-restriction-gate.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/content-restriction-gate.js")>("@/lib/content-restriction-gate.js")
  return { ...actual, restrictedInputKey: m.restricted }
})
vi.mock("@/lib/model3d-input.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/model3d-input.js")>("@/lib/model3d-input.js")
  return { ...actual, glbInputOnStorage: m.onStorage, inspectGlbInput: m.inspect }
})
// The guard as the real one orders it: its own gates (scope, model and node
// denies, a repeated Idempotency-Key), then the route's `beforePricing` step,
// then the resolver, the balance and the reservation.
vi.mock("@/middleware/credit-guard.js", async () => ({
  creditGuard: (resolver: (req: FastifyRequest) => string, opts?: { beforePricing?: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> }) => async (req: FastifyRequest, reply: FastifyReply) => {
    const { MIN_IDEMPOTENCY_KEY_LENGTH } = await import("@/lib/dedup-fingerprint.js")
    m.order.push("gates")
    if (m.gateRefuses) return reply.status(m.gateRefuses).send({ error: { code: "gate_refused", message: "refused by the guard's own gate" } })
    const raw = req.headers["idempotency-key"]
    const key = typeof raw === "string" ? raw.trim() : ""
    if (key.length >= MIN_IDEMPOTENCY_KEY_LENGTH) req.idempotencyKey = key
    if (opts?.beforePricing) {
      await opts.beforePricing(req, reply)
      if (reply.sent) return
    }
    if (m.balanceRefuses) return reply.status(m.balanceRefuses).send({ error: { code: "insufficient_credits", message: "Not enough credits." } })
    m.order.push("priced")
    m.resolved.push(resolver(req))
  },
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 1, watermark: false }
  },
}))

import { MESH_TEXTURE_FORMATS, MESH_TEXTURE_LINK_MAX_BYTES, MESH_TEXTURE_RESOLUTIONS } from "@nodaro/render-rules"
import { Model3dInputNotGlbError, Model3dInputRestrictedError } from "@/lib/model3d-input.js"
import { OutsideInputTooLargeError, OutsideInputUnreadableError } from "@/lib/outside-input-copy.js"
import { route } from "../route.js"
import { quote } from "../quote.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const URL = "/v1/texture-a-mesh"
const MESH = "https://files.test/chair.glb"
const OWN = "https://cdn.test/models/job-0.glb"
const FRONT = "https://media.test/chair-front.png"
const BACK = "https://media.test/chair-back.png"

async function makeApp(userId: string | null = USER_ID, quoteOnly = false): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = userId ?? undefined
    if (quoteOnly) req.quoteOnly = true
  })
  await app.register(route)
  await app.ready()
  return app
}

/** Nothing was held, inserted or queued. */
function expectNothingStarted(): void {
  expect(m.resolved).toEqual([])
  expect(m.reserveIds).toEqual([])
  expect(m.insertJob).not.toHaveBeenCalled()
  expect(m.queueAdd).not.toHaveBeenCalled()
}

beforeEach(() => {
  m.resolved = []
  m.reserveIds = []
  m.insertJob.mockReset().mockResolvedValue({ row: { id: "job-1" }, created: true })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
  m.gateRefuses = undefined
  m.balanceRefuses = undefined
  m.restricted.mockReset().mockResolvedValue(null)
  m.linkRefusal.mockReset().mockReturnValue(null)
  m.order = []
  m.onStorage.mockReset().mockImplementation(async () => { m.order.push("copy"); return { url: OWN, bytes: 4_000_000, copied: true } })
  m.inspect.mockReset().mockImplementation(async () => { m.order.push("inspect"); return { bytes: 4_000_000 } })
})

describe("POST /v1/texture-a-mesh", () => {
  it("queues a linked model as it was given, with the defaults, and reads no file in the request", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    // The job copies the link (worker.ts): the request neither fetches nor measures it.
    expect(m.onStorage).not.toHaveBeenCalled()
    expect(m.inspect).not.toHaveBeenCalled()
    expect(m.order).toEqual(["gates", "priced"])
    expect(m.resolved).toEqual(["texture-a-mesh:4k"])
    expect(m.reserveIds).toEqual(["texture-a-mesh:4k"])
    expect(m.queueAdd).toHaveBeenCalledWith("texture-a-mesh", {
      jobId: "job-1", meshUrl: MESH, frontImageUrl: FRONT, textureResolution: "4k", fileFormat: "glb", model: "seed3d-3-mesh-to-texture", usageLogId: "ul-1",
    })
    // The job's inputs name the caller's own link, so every seam that judges a job's inputs judges it.
    const input = (m.insertJob.mock.calls[0]![1] as { input_data: Record<string, unknown> }).input_data
    expect(input).toMatchObject({ meshUrl: MESH, frontImageUrl: FRONT, textureResolution: "4k", fileFormat: "glb" })
    expect(input).not.toHaveProperty("meshStoredUrl")
  })

  it("a model already on storage is judged before the price is read (its name, its size), with no fetch", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: OWN, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(200)
    expect(m.inspect).toHaveBeenCalledWith(OWN, { userId: USER_ID, maxBytes: MESH_TEXTURE_LINK_MAX_BYTES })
    expect(m.onStorage).not.toHaveBeenCalled()
    expect(m.order).toEqual(["gates", "inspect", "priced"])
    expect((m.queueAdd.mock.calls[0]![1] as Record<string, unknown>).meshUrl).toBe(OWN)
  })

  it("an account that cannot pay makes the server fetch nothing: the hold comes before any read of a link", async () => {
    m.balanceRefuses = 402
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(402)
    expect(m.onStorage).not.toHaveBeenCalled()
    expect(m.inspect).not.toHaveBeenCalled()
    expectNothingStarted()
  })

  it("a deployment that fetches no outside link refuses one with its 403, before the guard and any hold", async () => {
    m.linkRefusal.mockReturnValue({ code: "link_imports_disabled", message: "Links to outside content are turned off here." })
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(m.linkRefusal).toHaveBeenCalledWith(MESH)
    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ error: { code: "link_imports_disabled", message: "Links to outside content are turned off here." } })
    expect(m.order).toEqual([])
    expectNothingStarted()
  })

  it("the quote refuses such a link the same way", async () => {
    m.linkRefusal.mockReturnValue({ code: "link_imports_disabled", message: "Links to outside content are turned off here." })
    const app = await makeApp(USER_ID, true)
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(403)
    expect(m.resolved).toEqual([])
  })

  it("the original link is asked of the content restrictions ahead of the guard, and a restricted one is refused in the one sentence", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(m.restricted).toHaveBeenCalledWith({ meshUrl: MESH }, { userId: USER_ID })
    m.restricted.mockResolvedValue("models/x.glb")
    m.order = []
    m.resolved = []
    m.reserveIds = []
    m.insertJob.mockClear()
    m.queueAdd.mockClear()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toEqual({ error: { code: "job_blocked", message: "This content is not available." } })
    expect(m.order).toEqual([])
    expectNothingStarted()
  })

  it("queues every view given and every setting", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT, backImageUrl: BACK, topImageUrl: "https://media.test/top.png", textureResolution: "8k", fileFormat: "usdz", preserveUv: false } })
    expect(res.statusCode).toBe(200)
    expect(m.reserveIds).toEqual(["texture-a-mesh:8k"])
    expect(m.queueAdd.mock.calls[0]![1]).toEqual({
      jobId: "job-1", meshUrl: MESH, frontImageUrl: FRONT, backImageUrl: BACK, topImageUrl: "https://media.test/top.png", textureResolution: "8k", fileFormat: "usdz", preserveUv: false, model: "seed3d-3-mesh-to-texture", usageLogId: "ul-1",
    })
  })

  it("holds the row of each texture size, whatever the format and the UV setting", async () => {
    const app = await makeApp()
    for (const textureResolution of MESH_TEXTURE_RESOLUTIONS) {
      for (const fileFormat of MESH_TEXTURE_FORMATS) {
        for (const preserveUv of [undefined, true, false]) {
          m.resolved = []
          m.reserveIds = []
          const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT, textureResolution, fileFormat, ...(preserveUv === undefined ? {} : { preserveUv }) } })
          expect(res.statusCode, `${textureResolution} ${fileFormat}`).toBe(200)
          expect(m.resolved).toEqual([`texture-a-mesh:${textureResolution}`])
          expect(m.reserveIds).toEqual(m.resolved)
        }
      }
    }
  })

  it("drops a key the body does not declare: it is never stored on the job or queued, and a caller cannot name the stored copy", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, meshStoredUrl: "https://cdn.test/models/someone-elses.glb", frontImageUrl: FRONT, geometryQuality: "ultra", texture: "none", faceCount: 5, prompt: "a chair" } })
    const queued = m.queueAdd.mock.calls[0]![1] as Record<string, unknown>
    expect(queued).not.toHaveProperty("meshStoredUrl")
    expect((m.insertJob.mock.calls[0]![1] as { input_data: Record<string, unknown> }).input_data).not.toHaveProperty("meshStoredUrl")
    for (const key of ["geometryQuality", "texture", "faceCount", "prompt"]) expect(queued).not.toHaveProperty(key)
    expect(m.reserveIds).toEqual(["texture-a-mesh:4k"])
  })

  it.each([
    ["no model", { frontImageUrl: FRONT }, "meshUrl"],
    ["no front photo", { meshUrl: MESH }, "frontImageUrl"],
    ["a texture size the model does not make", { meshUrl: MESH, frontImageUrl: FRONT, textureResolution: "2k" }, "textureResolution"],
    ["no texture", { meshUrl: MESH, frontImageUrl: FRONT, textureResolution: "none" }, "textureResolution"],
    ["STL as the file format", { meshUrl: MESH, frontImageUrl: FRONT, fileFormat: "stl" }, "fileFormat"],
    ["a UV setting that is not on or off", { meshUrl: MESH, frontImageUrl: FRONT, preserveUv: "yes" }, "preserveUv"],
    ["a model that is not a link", { meshUrl: "chair.glb", frontImageUrl: FRONT }, "meshUrl"],
  ])("refuses %s with a 400 naming the field, before anything is held or fetched", async (_name, payload, field) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload })
    expect(res.statusCode).toBe(400)
    expect(JSON.stringify(res.json())).toContain(field)
    expect(m.onStorage).not.toHaveBeenCalled()
    expectNothingStarted()
  })

  it.each(["usdz", "3mf", "stl", "obj", "fbx", "usd", "zip"])("refuses a link to a .%s file by name, before anything is held or fetched", async (ext) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: `https://files.test/chair.${ext}`, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", message: `The 3D model must be a GLB file: ${ext.toUpperCase()} files cannot be textured.`, issues: [{ path: "meshUrl" }] })
    expect(m.onStorage).not.toHaveBeenCalled()
    expectNothingStarted()
  })

  it.each([
    ["a stored file that is not a GLB", () => new Model3dInputNotGlbError(), 400, "input_wrong_kind"],
    ["a stored file over the size limit", () => new OutsideInputTooLargeError(MESH_TEXTURE_LINK_MAX_BYTES), 400, "input_too_large"],
    ["a stored file that is gone", () => new OutsideInputUnreadableError(), 400, "input_unreadable"],
    ["a stored file an administrator restricted", () => new Model3dInputRestrictedError(), 422, "job_blocked"],
  ])("refuses %s before anything is held", async (_name, error, status, code) => {
    m.inspect.mockRejectedValue(error())
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: OWN, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(status)
    expect(res.json().error.code).toBe(code)
    expectNothingStarted()
  })

  it.each([403, 200])("a request the guard's own gate answers (%i) reads nothing, a stored model included", async (status) => {
    m.gateRefuses = status
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: OWN, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(status)
    expect(m.inspect).not.toHaveBeenCalled()
    expectNothingStarted()
  })

  it("needs a user: nothing is fetched or queued for nobody", async () => {
    const app = await makeApp(null)
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(401)
    expect(m.onStorage).not.toHaveBeenCalled()
    expect(m.insertJob).not.toHaveBeenCalled()
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("answers a retry with the same Idempotency-Key with the first job, holding nothing again", async () => {
    m.insertJob.mockResolvedValue({ row: { id: "job-1" }, created: false })
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, headers: { "idempotency-key": "k".repeat(24) }, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1", deduped: true })
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })
})

describe("a quote (the same chain, nothing stored)", () => {
  it("declares the route's body and resolver", () => {
    expect(quote.body().safeParse({ meshUrl: MESH, frontImageUrl: FRONT }).success).toBe(true)
    expect(quote.body().safeParse({ frontImageUrl: FRONT }).success).toBe(false)
    expect(quote.pricing.modelResolver({ body: { textureResolution: "8k", fileFormat: "obj" } } as FastifyRequest)).toBe("texture-a-mesh:8k")
    expect(quote.pricing.modelResolver({ body: {} } as FastifyRequest)).toBe("texture-a-mesh:4k")
  })

  it("prices a linked model without reading it: the price does not depend on the file", async () => {
    const app = await makeApp(USER_ID, true)
    await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT, textureResolution: "8k" } })
    expect(m.inspect).not.toHaveBeenCalled()
    expect(m.onStorage).not.toHaveBeenCalled()
    expect(m.order).toEqual(["gates", "priced"])
    expect(m.resolved).toEqual(["texture-a-mesh:8k"])
  })

  it("judges a stored model as a run does, and refuses to price one the run would refuse", async () => {
    m.inspect.mockRejectedValue(new Model3dInputNotGlbError())
    const app = await makeApp(USER_ID, true)
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: OWN, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("input_wrong_kind")
    expect(m.resolved).toEqual([])
  })

  it("refuses to price a restricted link, reading nothing", async () => {
    m.restricted.mockResolvedValue("models/x.glb")
    const app = await makeApp(USER_ID, true)
    const res = await app.inject({ method: "POST", url: URL, payload: { meshUrl: MESH, frontImageUrl: FRONT } })
    expect(res.statusCode).toBe(422)
    expect(m.resolved).toEqual([])
  })
})
