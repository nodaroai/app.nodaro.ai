// @test-units-by-name prices only the extend-video node it names
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// VEO Extend runs on its Lite tier, the one the provider still serves. A
// request naming a retired tier (`fast`, the default before, or `quality`)
// runs, and is priced, as Lite: the guard and the reservation name VEO
// Extend's one row, the job records the tier that runs, and the worker is
// sent Lite. A tier the platform never had is refused at the request. A
// retired tier is told, as a correction of `model` in `adjustments`, on every
// answer that names the job (a replay the guard answers included); Lite or no
// tier is told nothing.
// ---------------------------------------------------------------------------

const guardCalls: string[] = []
const reserveCalls: string[] = []
/** The guard answers a replay of an earlier request (its dedupe answer), armed for one case. */
const guardReplay = { armed: false }

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: vi.fn(), auth: { getUser: vi.fn() } },
}))

vi.mock("@/lib/queue.js", () => ({
  videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) },
  redis: {},
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard:
    (resolver: (req: unknown) => string) =>
    async (req: { creditReservation?: unknown }, reply: { status: (code: number) => { send: (body: unknown) => unknown } }) => {
      guardCalls.push(resolver(req))
      if (guardReplay.armed) return reply.status(200).send({ jobId: "job-0", deduped: true })
      req.creditReservation = { usageLogId: "", creditsReserved: 0, watermark: false }
    },
  reserveCreditsForJob: vi.fn(async (_req: unknown, _reply: unknown, _jobId: string, model: string) => {
    reserveCalls.push(model)
    return { usageLogId: "usage-1", creditsReserved: 1, watermark: false }
  }),
}))

vi.mock("@/lib/kie-task-ownership.js", () => ({
  kieTaskOwnedByAnother: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})

import { extendVideoRoutes, resolveExtendVideoIdentifier } from "../extend-video.js"
import { registerRetiredVideoProviderHook } from "../../middleware/retired-video-provider.js"
import { supabase } from "../../lib/supabase.js"
import { videoQueue } from "../../lib/queue.js"

let app: FastifyInstance
let insertedRows: Record<string, unknown>[] = []

beforeEach(async () => {
  vi.clearAllMocks()
  guardCalls.length = 0
  reserveCalls.length = 0
  insertedRows = []

  guardReplay.armed = false

  app = Fastify({ logger: false })
  // The app-wide hook (app.ts) whose answer net tells what the request named that is retired.
  registerRetiredVideoProviderHook(app)
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (typeof body?.userId === "string") req.userId = body.userId
  })
  await app.register(async (instance) => {
    await extendVideoRoutes(instance)
  })
  await app.ready()

  const single = vi.fn().mockResolvedValue({ data: { id: "job-1" }, error: null })
  vi.mocked(supabase.from).mockReturnValue({
    insert: vi.fn((row: Record<string, unknown>) => {
      insertedRows.push(row)
      return { select: vi.fn().mockReturnValue({ single }) }
    }),
  } as never)
})

afterEach(async () => {
  await app.close()
})

const USER = "00000000-0000-4000-8000-000000000001"
const queued = () => vi.mocked(videoQueue.add).mock.calls[0]?.[1] as Record<string, unknown> | undefined
const recordedInput = () => (insertedRows[0]?.input_data ?? {}) as Record<string, unknown>

// The one rule (`readVeoExtendTier`, @nodaro/shared): no tier, `lite`, `fast`
// or `quality` in any letter case (trimmed) is a tier it knows and runs as
// Lite; anything else is unknown. The route refuses an unknown value before
// anything is held; the workflow engine runs a saved node carrying one as Lite
// (payload-builder.test.ts holds the same table there).
const KNOWN: ReadonlyArray<readonly [string, unknown]> = [
  ["no tier", undefined],
  ["null", null],
  ["an empty string", ""],
  ["a blank string", "   "],
  ["lite", "lite"],
  ["LITE", "LITE"],
  ["the retired fast tier", "fast"],
  ["the retired quality tier", "quality"],
  ["Quality, padded", "  Quality "],
]
/** Unknown strings: refused with the route's sentence. */
const UNKNOWN: ReadonlyArray<readonly [string, unknown]> = [
  ["a tier the platform never had", "ultra"],
  ["veo3_lite (a model id, not a tier)", "veo3_lite"],
]
/** Unknown non-strings: refused by the body's schema. */
const NOT_A_STRING: ReadonlyArray<readonly [string, unknown]> = [
  ["a number", 3],
  ["true", true],
  ["an object", { tier: "lite" }],
  ["an array", ["lite"]],
]

const send = (model: unknown, extra: Record<string, unknown> = {}) =>
  app.inject({
    method: "POST",
    url: "/v1/extend-video",
    payload: { provider: "veo-extend", taskId: "veo-task-1", prompt: "keep walking", seeds: 12345, userId: USER, ...(model !== undefined ? { model } : {}), ...extra },
  })

describe("POST /v1/extend-video — VEO Extend runs on Lite", () => {
  it.each(KNOWN)("%s: priced and reserved on veo-extend, sent to the worker as Lite", async (_label, model) => {
    const res = await send(model)
    expect(res.statusCode).toBe(200)
    expect(guardCalls).toEqual(["veo-extend"])
    expect(reserveCalls).toEqual(["veo-extend"])
    expect(queued()).toMatchObject({ provider: "veo-extend", kieTaskId: "veo-task-1", prompt: "keep walking", model: "lite", seeds: 12345 })
  })

  it.each(KNOWN.filter(([, model]) => model !== undefined))("%s: the job records the tier that runs, Lite", async (_label, model) => {
    const res = await send(model)
    expect(res.statusCode).toBe(200)
    expect(recordedInput().model).toBe("lite")
  })

  it.each(UNKNOWN)("%s: refused at the request with one sentence, and nothing is held, recorded or queued", async (_label, model) => {
    const res = await send(model)
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({ code: "validation_error", message: "model must be lite, VEO Extend's one tier (fast and quality are still accepted and run as Lite)" })
    expect(guardCalls).toEqual([])
    expect(insertedRows).toEqual([])
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it.each(NOT_A_STRING)("%s: refused at the request (validation_error), and nothing is held, recorded or queued", async (_label, model) => {
    const res = await send(model)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(guardCalls).toEqual([])
    expect(insertedRows).toEqual([])
    expect(videoQueue.add).not.toHaveBeenCalled()
  })
})

/** The answer's sentence for each retired tier: the agreed names, never VEO 3.1's. */
const TOLD: Readonly<Record<string, string>> = {
  fast: "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price.",
  quality: "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price.",
}

describe("POST /v1/extend-video — a retired VEO Extend tier is told", () => {
  it.each([
    ["fast", "fast"],
    ["quality", "quality"],
    ["FAST", "fast"],
    ["  Quality ", "quality"],
  ] as const)("model %j: the answer says it as a correction of model, the value as sent, and the run is Lite", async (model, tier) => {
    const res = await send(model)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1", adjustments: [{ field: "model", from: model, to: "lite", reason: TOLD[tier] }] })
    expect(reserveCalls).toEqual(["veo-extend"])
    expect(queued()).toMatchObject({ model: "lite" })
  })

  it.each(KNOWN.filter(([, model]) => typeof model !== "string" || !/^(fast|quality)$/i.test(model.trim())))(
    "%s: nothing is told, the answer is the job alone",
    async (_label, model) => {
      const res = await send(model)
      expect(res.statusCode).toBe(200)
      expect(res.body).toBe(JSON.stringify({ jobId: "job-1" }))
    },
  )

  it("a replay the guard answers for the same request says it too", async () => {
    guardReplay.armed = true
    const res = await send("fast")
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-0", deduped: true, adjustments: [{ field: "model", from: "fast", to: "lite", reason: TOLD.fast }] })
    expect(insertedRows).toEqual([])
  })

  it("a refused request says nothing of it", async () => {
    const res = await send("fast", { taskId: undefined })
    expect(res.statusCode).toBe(400)
    expect(res.json()).not.toHaveProperty("adjustments")
  })

  it("a model on another extend provider is no tier there: nothing is told", async () => {
    const res = await send("fast", { provider: "runway-extend" })
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe(JSON.stringify({ jobId: "job-1" }))
  })
})

describe("resolveExtendVideoIdentifier — VEO Extend has one price row", () => {
  it.each([undefined, "lite", "fast", "quality"])("tier %s → veo-extend", (model) => {
    expect(resolveExtendVideoIdentifier({ provider: "veo-extend", ...(model !== undefined ? { model } : {}) })).toBe("veo-extend")
  })
})
