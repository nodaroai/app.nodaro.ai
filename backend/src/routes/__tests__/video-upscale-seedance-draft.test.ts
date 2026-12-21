import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * /v1/video-upscale provider `seedance-2-5-hd`: the draft is resolved and
 * validated BEFORE the credit guard, a refusal reserves nothing and creates no
 * job, and the reservation + the task sent come from the SOURCE draft, never
 * from the body.
 */

const resolver = vi.hoisted(() => ({
  result: { ok: true } as Record<string, unknown>,
  calls: [] as Array<Record<string, unknown>>,
  // The seconds the finalize's charge bills (the lib's own rule is tested next to it).
  billedSec: vi.fn(async (plan: { hasRefVideo: boolean; outputSec: number }) => (plan.hasRefVideo ? 9 : plan.outputSec) as number | undefined),
}))
// Topaz measures its source before the guard; the plan is stubbed (no network probe).
vi.mock("@/lib/topaz-video-plan.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/topaz-video-plan.js")>()),
  planTopazVideoUpscale: vi.fn().mockResolvedValue({ resolution: "1080p", fps: 30, holdUnits: 3, sourceDurationSec: 5 }),
  topazVideoHoldBaseCredits: vi.fn().mockResolvedValue(120),
}))
vi.mock("@/lib/seedance-draft-finalize.js", () => ({
  resolveSeedanceDraftFinalize: async (args: Record<string, unknown>) => {
    resolver.calls.push(args)
    return resolver.result
  },
  seedanceDraftFinalizeBaseCredits: async () => 1900,
  seedanceDraftFinalizeBilledSec: resolver.billedSec,
  // The lib's own reading (tested beside it): the Seedance finish's asked size.
  seedanceFinalizeAskedResolution: (body: Record<string, unknown>) => (body.provider === "seedance-2-5-hd" ? body.targetResolution : undefined),
}))
vi.mock("@/lib/insert-job.js", () => ({
  insertJob: vi.fn().mockResolvedValue({ data: { id: "job-hd" }, error: null }),
}))
vi.mock("@/lib/kie-task-ownership.js", () => ({ kieTaskOwnedByAnother: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "q" }) }, redis: {} }))
vi.mock("@/middleware/credit-guard.js", () => ({
  // `computes`: the guard overrides the seeded row's price (computeCredits answered a number).
  creditGuard: (
    resolve: (req: unknown) => string,
    opts?: { computeCredits?: (body: unknown, req: unknown) => Promise<number | undefined> },
  ) => async (req: { body: unknown }) => {
    const computed = await opts?.computeCredits?.(req.body, req)
    ;(globalThis as { __guardSeen?: unknown[] }).__guardSeen?.push({ id: resolve(req), computes: computed !== undefined })
  },
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "u-1", creditsReserved: 1, watermark: false }),
}))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/request-helpers.js", () => ({
  extractWorkflowId: () => null,
  extractNodeId: () => null,
  extractForcePrivate: () => false,
}))

import { videoUpscaleRoutes } from "../video-upscale.js"
import { videoQueue } from "@/lib/queue.js"
import { insertJob } from "@/lib/insert-job.js"
import { reserveCreditsForJob } from "@/middleware/credit-guard.js"

const PLAN = {
  ok: true,
  sourceJobId: "11111111-2222-4333-8444-555555555555",
  draftTaskId: "task-draft",
  outputSec: 4,
  hasRefVideo: false,
  refVideoDurationsSec: [],
  creditId: "seedance-2-5-hd:4s",
}

describe("POST /v1/video-upscale — seedance-2-5-hd", () => {
  let app: FastifyInstance
  let guardSeen: Array<{ id: string; computes: boolean }>

  beforeEach(async () => {
    vi.clearAllMocks()
    resolver.calls = []
    resolver.result = PLAN
    guardSeen = []
    ;(globalThis as { __guardSeen?: unknown[] }).__guardSeen = guardSeen
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      const body = req.body as Record<string, unknown> | undefined
      if (typeof body?.userId === "string") req.userId = body.userId
      if (req.headers["x-test-internal"] === "1") req.authKind = "internal"
      // The internal lane as the auth hook reads it (the real hook: lib/__tests__/child-source-trust.test.ts).
      const internalUser = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] !== undefined && typeof internalUser === "string") {
        req.userId = internalUser
        req.authKind = "internal"
      }
    })
    await app.register(async (i) => { await videoUpscaleRoutes(i) })
    await app.ready()
  })
  afterEach(async () => { await app.close() })

  const post = (payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: "/v1/video-upscale", payload: { provider: "seedance-2-5-hd", userId: "user-a", ...payload } })

  it("a caller may not finalize a child job: the gate is asked with allowChildSource false", async () => {
    // A browser, an API key, and an internal hop relaying a caller's body (MCP) alike.
    await post({ sourceJobId: PLAN.sourceJobId })
    await app.inject({ method: "POST", url: "/v1/video-upscale", headers: { "x-test-internal": "1" }, payload: { provider: "seedance-2-5-hd", userId: "user-a", sourceJobId: PLAN.sourceJobId } })
    expect(resolver.calls.map((c) => c.allowChildSource)).toEqual([false, false])
  })

  it("a worker-side handler's own request may (Cast Swap's Full Quality upscale of its edit child)", async () => {
    const { withJobSubmissionContext } = await import("../../lib/job-submission-context.js")
    await withJobSubmissionContext(
      { userId: "user-a", method: "POST", url: "/v1/video-upscale", parentJobId: "88888888-8888-4888-8888-888888888888" },
      () => app.inject({ method: "POST", url: "/v1/video-upscale", headers: { "x-test-internal": "1" }, payload: { provider: "seedance-2-5-hd", userId: "user-a", sourceJobId: PLAN.sourceJobId } }),
    )
    expect(resolver.calls[0]!.allowChildSource).toBe(true)
  })

  it("the plugin toolkit's internalRequest may finalize a child; an MCP relay may not", async () => {
    // The toolkit's internalRequest, as it calls (the toolkit itself, through
    // the real auth hook: lib/__tests__/child-source-trust.test.ts).
    const { withJobSubmissionContext } = await import("../../lib/job-submission-context.js")
    await withJobSubmissionContext(
      { userId: "user-a", method: "POST", url: "/v1/video-upscale", trustedPluginCaller: true },
      () => app.inject({
        method: "POST", url: "/v1/video-upscale",
        headers: { "x-internal-orchestrator-secret": "s", "x-internal-user-id": "user-a" },
        payload: { provider: "seedance-2-5-hd", sourceJobId: PLAN.sourceJobId },
      }),
    )
    const { mcpInject } = await import("../../lib/mcp/internal-request.js")
    const { newSession } = await import("../../lib/mcp/session.js")
    await mcpInject(app, newSession({ userId: "user-a", scopes: [], clientName: "Claude" }), { method: "POST", url: "/v1/video-upscale", payload: { provider: "seedance-2-5-hd", sourceJobId: PLAN.sourceJobId } })
    expect(resolver.calls.map((c) => c.allowChildSource)).toEqual([true, false])
  })

  it("needs the draft's taskId or sourceJobId", async () => {
    resolver.result = { ok: false, status: 400, code: "draft_source_required", message: "x" }
    const res = await post({})
    expect(res.statusCode).toBe(400)
    expect(insertJob).not.toHaveBeenCalled()
  })

  it("a refusal from the gate is returned as is — no job, no reservation, no guard", async () => {
    resolver.result = { ok: false, status: 403, code: "forbidden", message: "You do not own the referenced draft." }
    const res = await post({ taskId: "task-other" })
    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ error: { code: "forbidden", message: "You do not own the referenced draft." } })
    expect(guardSeen).toEqual([])
    expect(insertJob).not.toHaveBeenCalled()
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("prices from the source draft and sends the DRAFT's task id, not the body's", async () => {
    const res = await post({ sourceJobId: PLAN.sourceJobId, taskId: "something-else" })
    expect(res.statusCode).toBe(200)
    expect(resolver.calls[0]).toEqual({ userId: "user-a", finalizeProvider: "seedance-2-5-hd", taskId: "something-else", sourceJobId: PLAN.sourceJobId, allowChildSource: false })
    expect(guardSeen).toEqual([{ id: "seedance-2-5-hd:4s", computes: false }])
    expect(vi.mocked(reserveCreditsForJob).mock.calls[0]![3]).toBe("seedance-2-5-hd:4s")
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledWith("video-upscale", expect.objectContaining({
      provider: "seedance-2-5-hd",
      kieTaskId: "task-draft",
      sourceJobId: PLAN.sourceJobId,
    }))
    const row = vi.mocked(insertJob).mock.calls[0]![1] as { input_data: Record<string, unknown> }
    expect(row.input_data).toMatchObject({ taskId: "task-draft", sourceJobId: PLAN.sourceJobId, draftOutputSec: 4, draftHasRefVideo: false })
  })

  it("the draft's audio mux, read from the source job, reaches the worker and the job record", async () => {
    const mux = { kind: "voice-track", audioUrl: "https://r2/track.mp3" }
    resolver.result = { ...PLAN, audioMux: mux, draftVideoUrl: "https://r2/draft.mp4" }
    const res = await post({ sourceJobId: PLAN.sourceJobId, draftAudioMux: { kind: "voice-track", audioUrl: "https://evil/x.mp3" } })
    expect(res.statusCode).toBe(200)
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledWith("video-upscale", expect.objectContaining({ draftAudioMux: mux, draftVideoUrl: "https://r2/draft.mp4" }))
    const row = vi.mocked(insertJob).mock.calls[0]![1] as { input_data: Record<string, unknown> }
    expect(row.input_data.draftAudioMux).toEqual(mux)
  })

  it("a 4K finish (decided 2026-12-19): the resolver is asked 4K, the 4K id is held, the worker gets the size and the take's seconds", async () => {
    resolver.result = { ...PLAN, creditId: "seedance-2-5-hd:4s:4k", resolution: "4k" }
    const res = await post({ sourceJobId: PLAN.sourceJobId, targetResolution: "4k" })
    expect(res.statusCode).toBe(200)
    expect(resolver.calls[0]).toMatchObject({ resolution: "4k" })
    expect(guardSeen).toEqual([{ id: "seedance-2-5-hd:4s:4k", computes: false }])
    expect(vi.mocked(reserveCreditsForJob).mock.calls[0]![3]).toBe("seedance-2-5-hd:4s:4k")
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledWith("video-upscale", expect.objectContaining({ targetResolution: "4k", draftOutputSec: 4 }))
  })

  it("a 1080p finish queues exactly what it did before the 4K finish", async () => {
    for (const targetResolution of [undefined, "1080p", "720p"]) {
      vi.mocked(videoQueue.add).mockClear()
      const res = await post({ sourceJobId: PLAN.sourceJobId, ...(targetResolution ? { targetResolution } : {}) })
      expect(res.statusCode).toBe(200)
      const payload = vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
      expect(payload).not.toHaveProperty("targetResolution")
      expect(payload).not.toHaveProperty("draftOutputSec")
      expect(payload).not.toHaveProperty("draftTakeSec")
    }
  })

  it("the size asked is passed to the resolver only for the Seedance finish", async () => {
    await post({ sourceJobId: PLAN.sourceJobId, targetResolution: "4k" })
    await app.inject({ method: "POST", url: "/v1/video-upscale", payload: { provider: "kling-4-5-preview-hd", userId: "user-a", sourceJobId: PLAN.sourceJobId, targetResolution: "4k" } })
    expect(resolver.calls.map((c) => c.resolution)).toEqual(["4k", undefined])
  })

  it("a reference-video draft is priced by the input + output override", async () => {
    resolver.result = { ...PLAN, hasRefVideo: true, refVideoDurationsSec: [4], creditId: "seedance-2-5-hd:4s-ref" }
    const res = await post({ taskId: "task-draft" })
    expect(res.statusCode).toBe(200)
    expect(guardSeen).toEqual([{ id: "seedance-2-5-hd:4s-ref", computes: true }])
  })

  it("the worker gets the draft's reference-video flag and the seconds the charge bills; the job row and the reservation are as before", async () => {
    const res = await post({ sourceJobId: PLAN.sourceJobId })
    expect(res.statusCode).toBe(200)
    expect(resolver.billedSec).toHaveBeenCalledWith(PLAN)
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledWith("video-upscale", expect.objectContaining({ draftHasRefVideo: false, draftBilledSec: 4 }))
    // input_data: exactly today's fields, never the new queue ones.
    const row = vi.mocked(insertJob).mock.calls[0]![1] as { input_data: Record<string, unknown> }
    expect(row.input_data).not.toHaveProperty("draftBilledSec")
    expect(row.input_data).toMatchObject({ taskId: "task-draft", sourceJobId: PLAN.sourceJobId, draftOutputSec: 4, draftHasRefVideo: false })
    // The reservation: one call, the same job and credit id.
    expect(vi.mocked(reserveCreditsForJob)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reserveCreditsForJob).mock.calls[0]!.slice(2)).toEqual(["job-hd", "seedance-2-5-hd:4s"])
  })

  it("a reference-video draft: the worker gets the flag and its input + output seconds", async () => {
    resolver.result = { ...PLAN, hasRefVideo: true, refVideoDurationsSec: [4.6], creditId: "seedance-2-5-hd:4s-ref" }
    const res = await post({ taskId: "task-draft" })
    expect(res.statusCode).toBe(200)
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledWith("video-upscale", expect.objectContaining({ draftHasRefVideo: true, draftBilledSec: 9 }))
    const row = vi.mocked(insertJob).mock.calls[0]![1] as { input_data: Record<string, unknown> }
    expect(row.input_data).not.toHaveProperty("draftBilledSec")
    expect(vi.mocked(reserveCreditsForJob).mock.calls[0]![3]).toBe("seedance-2-5-hd:4s-ref")
  })

  it("an edition that bills nothing sends no billed seconds (the key is absent)", async () => {
    resolver.billedSec.mockResolvedValueOnce(undefined)
    const res = await post({ sourceJobId: PLAN.sourceJobId })
    expect(res.statusCode).toBe(200)
    const payload = vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
    expect(payload).not.toHaveProperty("draftBilledSec")
    expect(payload.draftHasRefVideo).toBe(false)
  })

  it("the billed seconds are read before the job row and the hold: a failure there leaves neither", async () => {
    resolver.billedSec.mockRejectedValueOnce(new Error("no figure"))
    const res = await post({ sourceJobId: PLAN.sourceJobId })
    expect(res.statusCode).toBe(500)
    expect(vi.mocked(insertJob)).not.toHaveBeenCalled()
    expect(vi.mocked(reserveCreditsForJob)).not.toHaveBeenCalled()
    expect(vi.mocked(videoQueue.add)).not.toHaveBeenCalled()
  })

  it("leaves Topaz and VEO on their own rows, without asking the draft gate", async () => {
    await app.inject({ method: "POST", url: "/v1/video-upscale", payload: { provider: "topaz", videoUrl: "https://x/v.mp4", userId: "user-a" } })
    await app.inject({ method: "POST", url: "/v1/video-upscale", payload: { provider: "veo-1080p", taskId: "veo-task", userId: "user-a" } })
    expect(resolver.calls).toEqual([])
    expect(guardSeen.map((g) => g.id)).toEqual(["topaz-video:per-unit", "veo-1080p"])
    for (const [, payload] of vi.mocked(videoQueue.add).mock.calls) {
      expect(payload).not.toHaveProperty("draftHasRefVideo")
      expect(payload).not.toHaveProperty("draftBilledSec")
    }
    expect(resolver.billedSec).not.toHaveBeenCalled()
  })
})
