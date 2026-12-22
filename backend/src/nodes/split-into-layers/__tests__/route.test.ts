/**
 * POST /v1/split-into-layers (the unit's route.ts): validates the body BEFORE
 * the credit guard (a malformed request hears its 400, never a 402), needs a
 * user, holds the row of its settings at the guard and at the reservation —
 * the size's tier at Max layers + 1 — inserts the job and queues it on the
 * video queue under the node's type, with the provider model named for the
 * pickup's safety check. A retry with the Idempotency-Key of a run already
 * started gets that run back at any age, before the price is resolved or any
 * credit check runs (quote.ts, the guard's `beforePricing` step). A queue
 * that refuses the job fails it, refunds it and frees its key at once
 * (lib/enqueue-route-job.ts), so a retry with that key starts a new run.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
  /** The guard's balance check refuses (402), as for a payer the first run's hold left short. */
  balanceShort: false,
  /** The jobs table the key lookup reads: it applies every `.eq` it is given. */
  jobs: [] as Array<Record<string, unknown>>,
  jobReads: 0,
  markJobFailedDetailed: vi.fn(),
  refund: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      m.jobReads++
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
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: m.markJobFailedDetailed }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: m.refund }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn().mockResolvedValue(true) }))
vi.mock("@/middleware/credit-guard.js", async () => ({
  // In the real guard's order: it keeps the request's Idempotency-Key, runs the
  // route's `beforePricing` step (which may answer the request: the guard then
  // stops), and only then resolves the price and checks the balance.
  creditGuard: (
    resolver: (req: FastifyRequest) => string,
    opts?: { beforePricing?: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> },
  ) => async (req: FastifyRequest, reply: FastifyReply) => {
    // As the real guard keeps a request's Idempotency-Key for the route's insert:
    // trimmed, and only from its minimum length (a shorter key dedups nothing).
    const { MIN_IDEMPOTENCY_KEY_LENGTH } = await import("@/lib/dedup-fingerprint.js")
    const raw = req.headers["idempotency-key"]
    const key = typeof raw === "string" ? raw.trim() : ""
    if (key.length >= MIN_IDEMPOTENCY_KEY_LENGTH) req.idempotencyKey = key
    if (opts?.beforePricing) {
      await opts.beforePricing(req, reply)
      if (reply.sent) return
    }
    m.resolved.push(resolver(req))
    if (m.balanceShort) return reply.code(402).send({ error: { code: "insufficient_credits", message: "Not enough credits" } })
  },
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 1, watermark: false }
  },
}))

import { route } from "../route.js"
import { quote } from "../quote.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002"
const URL = "/v1/split-into-layers"
const IMAGE = "https://media.test/poster.png"
/** One press's Idempotency-Key, re-sent when the press may have reached the server. */
const KEY = "poster-1-layers"
/** The run that press started, two minutes ago: past the guard's own 10 s lookup. */
const firstRun = (over: Record<string, unknown> = {}) => ({
  id: "job-first",
  user_id: USER_ID,
  idempotency_key: KEY,
  provider: "kie",
  job_type: "split-into-layers",
  run_type: "split-into-layers",
  status: "processing",
  created_at: new Date(Date.now() - 120_000).toISOString(),
  ...over,
})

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
  m.balanceShort = false
  m.jobs = []
  m.jobReads = 0
  m.insertJob.mockReset().mockResolvedValue({ row: { id: "job-1" }, created: true })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
  m.markJobFailedDetailed.mockReset().mockResolvedValue("flipped")
  m.refund.mockReset().mockResolvedValue(true)
})

describe("POST /v1/split-into-layers", () => {
  it("queues the job with the defaults (9 layers, 1K), holding the default row", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual(["split-into-layers:1k:10"])
    expect(m.reserveIds).toEqual(["split-into-layers:1k:10"])
    expect(m.queueAdd).toHaveBeenCalledWith("split-into-layers", {
      jobId: "job-1", imageUrl: IMAGE, maxLayers: 9, size: "1K", model: "seedream-5-5-layer-decomposition", usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1]).toMatchObject({ user_id: USER_ID, status: "pending", input_data: expect.objectContaining({ imageUrl: IMAGE, maxLayers: 9, size: "1K" }) })
  })

  it("holds the size's tier at Max layers + 1 and sends a trimmed description", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, maxLayers: 3, size: "auto", prompt: "  the title and the parrot  " } })
    expect(res.statusCode).toBe(200)
    expect(m.reserveIds).toEqual(["split-into-layers:2k:4"])
    expect(m.queueAdd.mock.calls[0]![1]).toMatchObject({ maxLayers: 3, size: "auto", prompt: "the title and the parrot" })
  })

  it("a direct run keeps the node's own 1-99 range (the app's 1-20 slider is not the route's), at every declared size", async () => {
    for (const size of ["auto", "1K", "1.5K", "2K"]) {
      const app = await makeApp()
      const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, maxLayers: 99, size } })
      expect(res.statusCode, size).toBe(200)
    }
    expect(m.reserveIds).toContain("split-into-layers:2k:100")
    expect(m.reserveIds).toContain("split-into-layers:1k:100")
  })

  it("Nano Banana 3: holds 10 images at the resolution, queues its provider and resolution (no Max layers or size), named as its own model", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", resolution: "4K", maxLayers: 3, size: "2K", prompt: " the logo " } })
    expect(res.statusCode).toBe(200)
    expect(m.resolved).toEqual(["nano-banana-3-layers:4K:x10"])
    expect(m.reserveIds).toEqual(["nano-banana-3-layers:4K:x10"])
    expect(m.queueAdd).toHaveBeenCalledWith("split-into-layers", {
      jobId: "job-1", imageUrl: IMAGE, provider: "nano-banana-3", resolution: "4K", prompt: "the logo", model: "nano-banana-3-layer-decomposition", usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1].input_data).toEqual(expect.objectContaining({ provider: "nano-banana-3", resolution: "4K" }))
  })

  it("Nano Banana 3 at every resolution; no resolution is 1K", async () => {
    for (const resolution of ["1K", "2K", "4K", "8K", undefined]) {
      const app = await makeApp()
      const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", ...(resolution ? { resolution } : {}) } })
      expect(res.statusCode, String(resolution)).toBe(200)
    }
    expect(m.reserveIds).toEqual(["nano-banana-3-layers:1K:x10", "nano-banana-3-layers:2K:x10", "nano-banana-3-layers:4K:x10", "nano-banana-3-layers:8K:x10", "nano-banana-3-layers:1K:x10"])
  })

  it("Nano Banana 3 with a layer count: holds that many images (the background included) and sends it", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", resolution: "2K", numLayers: 4 } })
    expect(res.statusCode).toBe(200)
    expect(m.resolved).toEqual(["nano-banana-3-layers:2K:x4"])
    expect(m.reserveIds).toEqual(["nano-banana-3-layers:2K:x4"])
    expect(m.queueAdd).toHaveBeenCalledWith("split-into-layers", {
      jobId: "job-1", imageUrl: IMAGE, provider: "nano-banana-3", resolution: "2K", numLayers: 4, model: "nano-banana-3-layer-decomposition", usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1].input_data).toEqual(expect.objectContaining({ numLayers: 4 }))
  })

  // With a ratio set, the model returned the background alone (decided
  // 2026-12-21: never sent). A request that still carries one, any value, runs
  // as if it had none: same hold, and neither the job nor its queue entry has it.
  it.each([
    ["a ratio the model takes", "16:9"],
    ["a ratio it never took", "7:5"],
    ["auto", "auto"],
    ["a value that is not text", 3],
  ])("Nano Banana 3 with %s in aspectRatio: accepted and ignored, held and queued as without it", async (_name, aspectRatio) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", resolution: "2K", aspectRatio, numLayers: 4 } })
    expect(res.statusCode).toBe(200)
    expect(m.reserveIds).toEqual(["nano-banana-3-layers:2K:x4"])
    expect(m.queueAdd).toHaveBeenCalledWith("split-into-layers", {
      jobId: "job-1", imageUrl: IMAGE, provider: "nano-banana-3", resolution: "2K", numLayers: 4, model: "nano-banana-3-layer-decomposition", usageLogId: "ul-1",
    })
    expect(m.insertJob.mock.calls[0]![1].input_data).not.toHaveProperty("aspectRatio")
  })

  it("Nano Banana 3 with layer descriptions and Layers on auto: holds one image per description and sends their number as the count", async () => {
    const app = await makeApp()
    const layerPrompts = ["the street behind the window", " the baker ", "the tray of croissants"]
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", numLayers: "auto", layerPrompts } })
    expect(res.statusCode).toBe(200)
    expect(m.reserveIds).toEqual(["nano-banana-3-layers:1K:x3"])
    expect(m.queueAdd.mock.calls[0]![1]).toMatchObject({ numLayers: 3, layerPrompts: ["the street behind the window", "the baker", "the tray of croissants"] })
    expect(m.queueAdd.mock.calls[0]![1]).not.toHaveProperty("aspectRatio")
    expect(m.insertJob.mock.calls[0]![1].input_data).toEqual(expect.objectContaining({ numLayers: 3, layerPrompts: ["the street behind the window", "the baker", "the tray of croissants"] }))
  })

  it("Nano Banana 3 with the layer controls on auto sends the request it always did, holding 10 images", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", numLayers: "auto" } })
    expect(m.reserveIds).toEqual(["nano-banana-3-layers:1K:x10"])
    expect(m.queueAdd.mock.calls[0]![1]).toEqual({ jobId: "job-1", imageUrl: IMAGE, provider: "nano-banana-3", resolution: "1K", model: "nano-banana-3-layer-decomposition", usageLogId: "ul-1" })
  })

  it("a Seedream run ignores Nano Banana 3's layer controls: its hold and its job are as before", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, maxLayers: 3, aspectRatio: "16:9", numLayers: 5, layerPrompts: ["a"] } })
    expect(m.reserveIds).toEqual(["split-into-layers:1k:4"])
    expect(m.queueAdd.mock.calls[0]![1]).toEqual({ jobId: "job-1", imageUrl: IMAGE, maxLayers: 3, size: "1K", model: "seedream-5-5-layer-decomposition", usageLogId: "ul-1" })
  })

  it.each([
    ["two layer descriptions", { layerPrompts: ["bg", "a"] }, "layerPrompts", /give 3 to 6/],
    ["seven layer descriptions", { layerPrompts: ["bg", "a", "b", "c", "d", "e", "f"] }, "layerPrompts", /not 7/],
    ["a blank layer description", { layerPrompts: ["bg", "  ", "b"] }, "layerPrompts.1", /description 2 is empty/],
    ["a layer description over 500 characters", { layerPrompts: ["bg", "a", "x".repeat(501)] }, "layerPrompts.2", /longer than 500/],
    ["a layer count that is not the descriptions' number", { numLayers: 4, layerPrompts: ["bg", "a", "b"] }, "numLayers", /set Layers to auto or to 3/],
  ])("Nano Banana 3, %s: 400 validation_error naming the field, before the guard holds anything", async (_name, extra, path, message) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, provider: "nano-banana-3", ...extra } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toMatch(message)
    expect(res.json().error.issues[0].path).toBe(path)
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("an empty description is not sent (the model finds the main elements)", async () => {
    const app = await makeApp()
    await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE, prompt: "   " } })
    expect(m.queueAdd.mock.calls[0]![1]).not.toHaveProperty("prompt")
  })

  it.each([
    ["no image", {}],
    ["Max layers 0", { imageUrl: IMAGE, maxLayers: 0 }],
    ["Max layers 100", { imageUrl: IMAGE, maxLayers: 100 }],
    ["Max layers 2.5", { imageUrl: IMAGE, maxLayers: 2.5 }],
    ["an unknown size", { imageUrl: IMAGE, size: "4K" }],
    // Seedream 5.5's 3K is for generating and editing only (decided 2026-12-19): layers stay at 1K–2K.
    ["Seedream 5.5's 3K", { imageUrl: IMAGE, size: "3K" }],
    ["Seedream 5.5's 3K, in lower case", { imageUrl: IMAGE, size: "3k" }],
    ["a description over 2,000 characters", { imageUrl: IMAGE, prompt: "x".repeat(2001) }],
    ["an unknown model", { imageUrl: IMAGE, provider: "nano-banana-2" }],
    ["an unknown resolution", { imageUrl: IMAGE, provider: "nano-banana-3", resolution: "3K" }],
    ["a Nano Banana 3 description over 2,000 characters", { imageUrl: IMAGE, provider: "nano-banana-3", prompt: "x".repeat(2001) }],
    ["a layer count of 2", { imageUrl: IMAGE, provider: "nano-banana-3", numLayers: 2 }],
    ["a layer count of 7", { imageUrl: IMAGE, provider: "nano-banana-3", numLayers: 7 }],
    ["a layer count of 3.5", { imageUrl: IMAGE, provider: "nano-banana-3", numLayers: 3.5 }],
    ["layer descriptions that are not text", { imageUrl: IMAGE, provider: "nano-banana-3", layerPrompts: ["bg", 2, "b"] }],
  ])("%s: 400 validation_error before the guard holds anything", async (_name, payload) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("files the row under the request's Idempotency-Key, and answers a repeat with the job it already started", async () => {
    const app = await makeApp()
    m.insertJob.mockResolvedValueOnce({ row: { id: "job-1" }, created: false })
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE }, headers: { "idempotency-key": "poster-1-layers" } })
    expect(m.insertJob.mock.calls[0]![2]).toBe("poster-1-layers")
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1", deduped: true })
    expect(res.headers["x-dedup-hit"]).toBe("1")
    // A repeat holds nothing and queues nothing.
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("a key shorter than the guard's minimum is no key: the row is inserted without one and the run starts", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE }, headers: { "idempotency-key": "short" } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.insertJob.mock.calls[0]![2]).toBeUndefined()
    expect(m.reserveIds).toEqual(["split-into-layers:1k:10"])
  })

  it("needs a user", async () => {
    const app = await makeApp(null)
    const res = await app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE } })
    expect(res.statusCode).toBe(401)
    expect(m.queueAdd).not.toHaveBeenCalled()
  })
})

describe("POST /v1/split-into-layers: a retry with the key of a run already started", () => {
  const post = (app: FastifyInstance, key: string = KEY) =>
    app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE }, headers: { "idempotency-key": key } })

  it("is answered with that run however long after, before any credit check, even one that would refuse it", async () => {
    m.jobs = [firstRun()]
    m.balanceShort = true
    const app = await makeApp()
    const res = await post(app)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-first", deduped: true })
    expect(res.headers["x-dedup-hit"]).toBe("1")
    // Nothing priced, checked, inserted, held or queued.
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("a run that has ended is still the one answered (the insert would answer it too)", async () => {
    m.jobs = [firstRun({ status: "completed", created_at: new Date(Date.now() - 86_400_000).toISOString() })]
    const app = await makeApp()
    const res = await post(app)
    expect(res.json()).toEqual({ jobId: "job-first", deduped: true })
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("a fresh key still goes through every check: refused when the balance is short, started when it is not", async () => {
    m.jobs = [firstRun()]
    m.balanceShort = true
    const app = await makeApp()
    const refused = await post(app, "poster-2-layers")
    expect(refused.statusCode).toBe(402)
    expect(refused.json().error.code).toBe("insufficient_credits")
    expect(m.insertJob).not.toHaveBeenCalled()

    m.balanceShort = false
    const started = await post(app, "poster-2-layers")
    expect(started.statusCode).toBe(200)
    expect(started.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual(["split-into-layers:1k:10", "split-into-layers:1k:10"])
    expect(m.insertJob.mock.calls[0]![2]).toBe("poster-2-layers")
    expect(m.reserveIds).toEqual(["split-into-layers:1k:10"])
    expect(m.queueAdd).toHaveBeenCalledTimes(1)
  })

  it("another user's run under the same key is never answered: the caller's request is checked and run as their own", async () => {
    m.jobs = [firstRun({ user_id: OTHER_USER_ID })]
    m.balanceShort = true
    const app = await makeApp()
    const refused = await post(app)
    expect(refused.statusCode).toBe(402)
    expect(JSON.stringify(refused.json())).not.toContain("job-first")

    m.balanceShort = false
    const started = await post(app)
    expect(started.json()).toEqual({ jobId: "job-1" })
    expect(m.insertJob.mock.calls[0]![1]).toMatchObject({ user_id: USER_ID })
    expect(m.insertJob.mock.calls[0]![2]).toBe(KEY)
  })

  it("another kind of job under the key is not answered here: the request goes on to the checks and the insert, as before", async () => {
    m.jobs = [firstRun({ id: "job-image", provider: "kie", job_type: "generate-image", run_type: "generate-image" })]
    m.insertJob.mockResolvedValueOnce({ row: { id: "job-image" }, created: false })
    const app = await makeApp()
    const res = await post(app)
    expect(m.resolved).toEqual(["split-into-layers:1k:10"])
    expect(m.insertJob).toHaveBeenCalledTimes(1)
    expect(res.json()).toEqual({ jobId: "job-image", deduped: true })
    expect(m.reserveIds).toEqual([])
  })

  it("a request without a key the guard kept (a quote, or a key under the minimum) looks nothing up", async () => {
    m.jobs = [firstRun({ idempotency_key: "short" })]
    const app = await makeApp()
    const res = await post(app, "short")
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.jobReads).toBe(0)

    // POST /v1/quote runs the same step on a request no guard has kept a key on.
    const sent: unknown[] = []
    const reply = { sent: false, header: () => reply, code: () => reply, status: () => reply, send: (b: unknown) => (sent.push(b), reply) }
    const quoteReq = { userId: USER_ID, headers: { "idempotency-key": KEY }, body: { imageUrl: IMAGE } } as unknown as FastifyRequest
    m.jobs = [firstRun()]
    await quote.pricing.opts!.beforePricing!(quoteReq, reply as unknown as FastifyReply)
    expect(sent).toEqual([])
    expect(m.jobReads).toBe(0)
  })
})

describe("POST /v1/split-into-layers: a queue that refuses the job", () => {
  const post = (app: FastifyInstance) =>
    app.inject({ method: "POST", url: URL, payload: { imageUrl: IMAGE }, headers: { "idempotency-key": KEY } })

  /** The jobs table as the insert and the failure write leave it: each run's row carries its key until a failure frees it. */
  function trackRows(): void {
    let n = 0
    m.insertJob.mockImplementation(async (_req: unknown, row: Record<string, unknown>, key: string | undefined) => {
      const id = `job-${++n}`
      m.jobs.push({ ...row, id, idempotency_key: key, job_type: null, run_type: "split-into-layers", provider: null })
      return { row: { id }, created: true }
    })
    m.markJobFailedDetailed.mockImplementation(async (id: string, input: { from?: string[]; extra?: Record<string, unknown> }) => {
      const row = m.jobs.find((r) => r.id === id && (input.from ?? ["pending"]).includes(r.status as string))
      if (!row) return "missed"
      Object.assign(row, { status: "failed", ...input.extra })
      return "flipped"
    })
  }

  it("fails the job from pending, frees its key, refunds its hold and answers 500 internal_error", async () => {
    trackRows()
    m.queueAdd.mockRejectedValueOnce(new Error("OOM command not allowed when used memory > 'maxmemory'."))
    const app = await makeApp()
    const res = await post(app)
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
    expect(m.markJobFailedDetailed).toHaveBeenCalledWith("job-1", expect.objectContaining({ from: ["pending"], extra: { idempotency_key: null } }))
    expect(m.refund).toHaveBeenCalledWith("job-1")
    expect(m.jobs[0]).toMatchObject({ id: "job-1", status: "failed", idempotency_key: null })
  })

  it("a retry with the same key starts a new run (the failed one holds no key), checked and held like any run", async () => {
    trackRows()
    m.queueAdd.mockRejectedValueOnce(new Error("OOM command not allowed when used memory > 'maxmemory'."))
    const app = await makeApp()
    expect((await post(app)).statusCode).toBe(500)

    const retry = await post(app)
    expect(retry.statusCode).toBe(200)
    expect(retry.json()).toEqual({ jobId: "job-2" })
    expect(retry.headers["x-dedup-hit"]).toBeUndefined()
    expect(m.insertJob).toHaveBeenCalledTimes(2)
    expect(m.insertJob.mock.calls[1]![2]).toBe(KEY)
    expect(m.reserveIds).toEqual(["split-into-layers:1k:10", "split-into-layers:1k:10"])
    expect(m.queueAdd).toHaveBeenCalledTimes(2)
  })

  it("a job the queue took after all (no longer pending) is answered as started, keeps its key and is not refunded", async () => {
    trackRows()
    m.queueAdd.mockImplementationOnce(async () => {
      // The worker claimed the row before the queue's answer was lost.
      m.jobs[0]!.status = "processing"
      throw new Error("Connection is closed.")
    })
    const app = await makeApp()
    const res = await post(app)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.jobs[0]).toMatchObject({ status: "processing", idempotency_key: KEY })
    // So a retry gets that run back.
    expect((await post(app)).json()).toEqual({ jobId: "job-1", deduped: true })
  })
})
