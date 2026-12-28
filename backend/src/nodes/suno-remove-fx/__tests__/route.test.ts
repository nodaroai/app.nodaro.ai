/**
 * POST /v1/suno-remove-fx (the unit's route.ts): validates the body BEFORE the
 * credit guard (a malformed request hears its 400, never a 402), needs a user,
 * holds the node's flat row at the guard, the reservation and the quote alike,
 * and queues the run's source — the audio file, or a finished task's track by
 * its ids — on the video queue under the node's type. The workflow payload
 * (payload.ts) holds the same row and sends the wired audio's file.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"

const m = vi.hoisted(() => ({
  resolved: [] as string[],
  reserveIds: [] as string[],
  insertJob: vi.fn(),
  queueAdd: vi.fn(),
  linkImportRefusal: vi.fn(),
  ownTrack: vi.fn(),
}))

vi.mock("@/lib/insert-job.js", () => ({ insertJob: m.insertJob }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: m.queueAdd }, redis: {} }))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: vi.fn() }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: vi.fn() }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/link-imports.js", () => ({ linkImportRefusal: m.linkImportRefusal }))
vi.mock("@/lib/suno-id-source.js", () => ({ resolveSunoOwnTrackSource: m.ownTrack }))
vi.mock("@/middleware/credit-guard.js", async () => ({
  creditGuard: (resolver: (req: FastifyRequest) => string) => async (req: FastifyRequest, _reply: FastifyReply) => {
    m.resolved.push(resolver(req))
  },
  reserveCreditsForJob: async (_req: unknown, _reply: unknown, _jobId: string, id: string) => {
    m.reserveIds.push(id)
    return { usageLogId: "ul-1", creditsReserved: 1, watermark: false }
  },
}))

import { route } from "../route.js"
import { quote } from "../quote.js"
import { payload } from "../payload.js"
import { staticCosts } from "../price.ee.js"
import { descriptor } from "../descriptor.generated.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const TYPE = descriptor.type
const URL = `/v1/${TYPE}`
const AUDIO = "https://cdn.example.com/audio/vocals.mp3"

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
  m.insertJob.mockReset().mockResolvedValue({ data: { id: "job-1" }, error: null })
  m.queueAdd.mockReset().mockResolvedValue({ id: "q-1" })
  m.linkImportRefusal.mockReset().mockReturnValue(null)
  m.ownTrack.mockReset().mockResolvedValue({ ok: true })
})

describe("POST /v1/suno-remove-fx", () => {
  it("is the node's own run route", () => {
    expect(URL).toBe("/v1/suno-remove-fx")
  })

  it("an audio file holds the flat row (guard == reservation == quote) and queues only the file", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { audioUrl: AUDIO } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ jobId: "job-1" })
    expect(m.resolved).toEqual([TYPE])
    expect(m.reserveIds).toEqual([TYPE])
    expect(quote.pricing.modelResolver({ body: {} } as FastifyRequest)).toBe(TYPE)
    expect(m.queueAdd.mock.calls[0]).toStrictEqual([TYPE, { jobId: "job-1", audioUrl: AUDIO, usageLogId: "ul-1" }])
    expect(m.insertJob.mock.calls[0]![1].input_data).toMatchObject({ audioUrl: AUDIO })
  })

  it("the caller's own finished task's track goes by its ids when the request carries no file", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { taskId: "task-1", audioId: "audio-1" } })
    expect(res.statusCode).toBe(200)
    expect(m.ownTrack).toHaveBeenCalledWith({ taskId: "task-1", audioId: "audio-1", userId: USER_ID })
    expect(m.queueAdd.mock.calls[0]![1]).toStrictEqual({ jobId: "job-1", taskId: "task-1", audioId: "audio-1", usageLogId: "ul-1" })
  })

  it("another account's task named by its ids is refused (403) before the guard, a job row or a hold", async () => {
    m.ownTrack.mockResolvedValue({ ok: false, status: 403, code: "suno_task_not_yours", message: "This Suno track belongs to another account." })
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { taskId: "their-task", audioId: "their-audio" } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toStrictEqual({ code: "suno_task_not_yours", message: "This Suno track belongs to another account." })
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
    expect(m.reserveIds).toEqual([])
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("the quote's chain is the route's: the same ids are refused on a quote too", async () => {
    m.ownTrack.mockResolvedValue({ ok: false, status: 403, code: "suno_task_not_yours", message: "no" })
    const sent: unknown[] = []
    const reply = { status: (code: number) => ({ send: (body: unknown) => (sent.push([code, body]), reply) }) }
    for (const check of quote.pricing.prechecks) await check({ body: { taskId: "their-task", audioId: "their-audio" }, userId: USER_ID } as never, reply as never)
    expect(sent).toStrictEqual([[403, { error: { code: "suno_task_not_yours", message: "no" } }]])
  })

  it("ids with no signed-in caller are refused (401) before any lookup", async () => {
    const app = await makeApp(null)
    const res = await app.inject({ method: "POST", url: URL, payload: { taskId: "task-1", audioId: "audio-1" } })
    expect(res.statusCode).toBe(401)
    expect(m.ownTrack).not.toHaveBeenCalled()
  })

  it("a file beside ids: the file is what is sent, never both, and no task is looked up", async () => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { audioUrl: AUDIO, taskId: "task-1", audioId: "audio-1" } })
    expect(res.statusCode).toBe(200)
    expect(m.ownTrack).not.toHaveBeenCalled()
    expect(m.queueAdd.mock.calls[0]![1]).toStrictEqual({ jobId: "job-1", audioUrl: AUDIO, usageLogId: "ul-1" })
  })

  it.each([
    ["no source", {}],
    ["a task id with no audio id", { taskId: "task-1" }],
    ["an audio id with no task id", { audioId: "audio-1" }],
    ["an address that is not a link", { audioUrl: "not a url" }],
    ["a link to a private address", { audioUrl: "http://127.0.0.1/a.mp3" }],
    ["a page on a social site", { audioUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }],
    ["an empty task id", { taskId: "", audioId: "audio-1" }],
  ])("%s: 400 before the guard holds anything", async (_name, body) => {
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: body })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
  })

  it("a link this deployment does not import is refused before any job exists", async () => {
    m.linkImportRefusal.mockReturnValue({ code: "link_imports_disabled", message: "Links are off." })
    const app = await makeApp()
    const res = await app.inject({ method: "POST", url: URL, payload: { audioUrl: AUDIO } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("link_imports_disabled")
    expect(m.resolved).toEqual([])
    expect(m.insertJob).not.toHaveBeenCalled()
    expect(m.queueAdd).not.toHaveBeenCalled()
  })

  it("needs a user", async () => {
    const app = await makeApp(null)
    const res = await app.inject({ method: "POST", url: URL, payload: { audioUrl: AUDIO } })
    expect(res.statusCode).toBe(401)
  })
})

describe("the price and the workflow payload", () => {
  it("the flat row is 30 credits, under the node's own id", () => {
    expect(staticCosts).toStrictEqual({ [TYPE]: 30 })
  })

  const kit = (data: Record<string, unknown>, resolvedInputs: Record<string, unknown> = {}) => {
    const calls: unknown[][] = []
    const result = payload({
      node: { id: "n1", type: TYPE, data } as never,
      data,
      resolvedInputs: resolvedInputs as never,
      jobId: "job-9",
      usageLogId: "ul-9",
      ffmpegResult: (...args: unknown[]) => (calls.push(args), { jobName: args[0], payload: args[1], modelIdentifier: args[2] ?? args[0] }) as never,
    })
    return { result, calls }
  }

  it("a workflow run holds the row the route holds and sends the wired audio's file, never ids", () => {
    const wired = kit({}, { audioUrl: AUDIO, sunoTaskId: "task-1", sunoTrackId: "audio-1" })
    expect(wired.calls[0]).toStrictEqual([TYPE, { jobId: "job-9", audioUrl: AUDIO, usageLogId: "ul-9" }])
    expect((wired.result as unknown as { modelIdentifier: string }).modelIdentifier).toBe(TYPE)
  })

  it("the node's own audio is used when nothing is wired", () => {
    expect(kit({ audioUrl: AUDIO }).calls[0]![1]).toStrictEqual({ jobId: "job-9", audioUrl: AUDIO, usageLogId: "ul-9" })
  })

  it("a run with no audio fails before anything is reserved", () => {
    expect(() => kit({})).toThrow(/audio/i)
  })
})
