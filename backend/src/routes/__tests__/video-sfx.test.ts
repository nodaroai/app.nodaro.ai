import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import * as clipProbe from "../../lib/video-utility-probe.js"
import * as ffmpegUtils from "../../providers/video/ffmpeg-utils.js"

// The base price of each bucket row, as the static table lists it (the
// mapping from a length to its row is tested in @nodaro/shared).
const BUCKET_BASE: Record<string, number> = {
  "replicate-mmaudio:8s": 10,
  "replicate-mmaudio:15s": 10,
  "replicate-mmaudio:30s": 20,
  "replicate-mmaudio:60s": 30,
  "replicate-mmaudio:120s": 50,
  "replicate-mmaudio:300s": 110,
}

describe("probeDurationPreHandler", () => {
  const makeReq = (videoUrl: string) => ({
    body: { videoUrl },
    log: { warn: vi.fn() },
  } as any)
  const makeReply = () => {
    const reply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as any
    return reply
  }

  beforeEach(() => vi.restoreAllMocks())

  it("stashes probedDuration on req for valid video", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockResolvedValue(12.3)
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const req = makeReq("https://example.com/v.mp4")
    const reply = makeReply()
    await probeDurationPreHandler(req, reply)
    expect(req.probedDuration).toBe(13)  // Math.ceil(12.3)
    expect(req.probedCreditId).toBe("replicate-mmaudio:15s")
    // Server-side only: nothing is mirrored onto the body a client sends.
    expect(req.body).not.toHaveProperty("__probedDuration")
    expect(req.body).not.toHaveProperty("__probedCreditId")
    expect(reply.code).not.toHaveBeenCalled()
  })

  it("drops a client's own __probedDuration / __probedCreditId before measuring", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockResolvedValue(60)
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const req = { body: { videoUrl: "https://example.com/v.mp4", __probedDuration: 1, __probedCreditId: "replicate-mmaudio:8s" }, log: { warn: vi.fn() } } as any
    await probeDurationPreHandler(req, makeReply())
    expect(req.body).toEqual({ videoUrl: "https://example.com/v.mp4" })
    expect(req.probedDuration).toBe(60)
    expect(req.probedCreditId).toBe("replicate-mmaudio:60s")
  })

  it("refuses on probe failure (logs a warning) rather than price the 8s bucket", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockRejectedValue(new Error("ffprobe failed"))
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const req = makeReq("https://example.com/v.mp4")
    const reply = makeReply()
    await probeDurationPreHandler(req, reply)
    expect(req.probedDuration).toBeUndefined()
    expect(req.probedCreditId).toBeUndefined()
    expect(req.log.warn).toHaveBeenCalled()
    expect(reply.code).toHaveBeenCalledWith(400)
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ error: "invalid_video_duration" }))
  })

  it("a host whose lookup failed for now, or a read that ran out of time, is the retryable 503", async () => {
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    for (const [failure, code] of [
      [Object.assign(new Error("probeVideoSource: blocked — DNS resolution failed for cdn.example"), { reason: "dns" }), "source_unreachable"],
      [Object.assign(new Error("ffprobe failed: "), { killed: true, timedOut: true }), "probe_timeout"],
    ] as const) {
      vi.spyOn(clipProbe, "probeClipLengthSec").mockRejectedValue(failure)
      const req = makeReq("https://example.com/v.mp4")
      const reply = makeReply()
      await probeDurationPreHandler(req, reply)
      expect(reply.code).toHaveBeenCalledWith(503)
      expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ error: code }))
    }
  })

  it("rejects 400 invalid_video_duration when probed duration is 0", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockResolvedValue(0)
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const req = makeReq("https://example.com/v.mp4")
    const reply = makeReply()
    await probeDurationPreHandler(req, reply)
    expect(reply.code).toHaveBeenCalledWith(400)
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({
      error: "invalid_video_duration",
    }))
  })

  it("rejects 400 video_duration_exceeds_limit when probed duration > 300", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockResolvedValue(305)
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const req = makeReq("https://example.com/v.mp4")
    const reply = makeReply()
    await probeDurationPreHandler(req, reply)
    expect(reply.code).toHaveBeenCalledWith(400)
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({
      error: "video_duration_exceeds_limit",
    }))
  })
})

describe("probeDurationPreHandler — Seed Audio 1.5", () => {
  const MP4 = JSON.stringify({
    format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "20", size: "1000" },
    streams: [{ width: 1280, height: 720, avg_frame_rate: "30/1" }],
  })
  const VOICE = JSON.stringify({ format: { format_name: "mp3", duration: "10", size: "1000" } })
  const makeReq = (body: Record<string, unknown>) => ({
    body: { provider: "seed-audio-1-5-v2a", videoUrl: "https://example.com/v.mp4", prompt: '"Run!"', ...body },
    log: { warn: vi.fn() },
  } as any)
  const makeReply = () => ({ code: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as any)

  beforeEach(() => vi.restoreAllMocks())

  it("holds the measured video's row", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockResolvedValue(20)
    const read = vi.spyOn(ffmpegUtils, "readProbeSource").mockImplementation(async (src: string) => (src.endsWith(".mp3") ? VOICE : MP4) as never)
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const req = makeReq({ referenceAudioUrls: ["https://example.com/a.mp3"] })
    const reply = makeReply()
    await probeDurationPreHandler(req, reply)
    expect(reply.code).not.toHaveBeenCalled()
    expect(req.probedCreditId).toBe("seed-audio-1-5-v2a:20s")
    expect(read).toHaveBeenCalledWith("https://example.com/a.mp3", expect.any(Function), expect.anything())
  })

  it.each<[string, Record<string, unknown>]>([
    ["a voice that is a local path", { referenceAudioUrls: ["/etc/passwd"] }],
    ["a voice on a private address", { referenceAudioUrls: ["http://127.0.0.1/a.mp3"] }],
    ["more than 6 voices", { referenceAudioUrls: Array.from({ length: 7 }, (_, i) => `https://example.com/${i}.mp3`) }],
    ["a prompt with no quoted line", { prompt: "rain on a roof" }],
  ])("refuses %s before any probe, in the route's refusal shape", async (_what, body) => {
    const clip = vi.spyOn(clipProbe, "probeClipLengthSec")
    const read = vi.spyOn(ffmpegUtils, "readProbeSource")
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const reply = makeReply()
    await probeDurationPreHandler(makeReq(body), reply)
    expect(reply.code).toHaveBeenCalledWith(400)
    expect(reply.send).toHaveBeenCalledWith({ error: "validation_error", message: expect.any(String) })
    expect(read).not.toHaveBeenCalled()
    expect(clip).not.toHaveBeenCalled()
  })

  it("a video outside 4-360 s is refused", async () => {
    vi.spyOn(clipProbe, "probeClipLengthSec").mockResolvedValue(400)
    const { probeDurationPreHandler } = await import("../video-sfx.js")
    const reply = makeReply()
    await probeDurationPreHandler(makeReq({}), reply)
    expect(reply.code).toHaveBeenCalledWith(400)
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ error: "media_duration_out_of_range" }))
  })
})

describe("POST /v1/video-sfx", () => {
  let app: ReturnType<typeof Fastify>
  let insertCallCount = 0
  let reserveCallCount = 0
  let reserveCalls: Array<{ model: string; creditOverride: number | undefined }> = []
  let guardCredits: number | undefined
  let refundCalls: string[] = []
  let jobDeleteIds: string[][] = []
  // A job the queue refused (lib/enqueue-route-job.ts): the jobs failed, and the jobs refunded confirmed.
  let unqueuedFailed: string[] = []
  let unqueuedRefunded: string[] = []
  // A job a worker already took when the queue's refusal is settled: its failure write misses.
  let startedJobId: string | null = null

  // Override knobs reset per test
  let reserveBehavior: ((jobId: string, callIndex: number) => Promise<{ usageLogId: string } | undefined> | { usageLogId: string } | undefined) | null = null

  beforeEach(async () => {
    vi.resetModules()
    insertCallCount = 0
    reserveCallCount = 0
    reserveCalls = []
    guardCredits = undefined
    refundCalls = []
    jobDeleteIds = []
    unqueuedFailed = []
    unqueuedRefunded = []
    startedJobId = null
    reserveBehavior = null

    app = Fastify()

    // Stub creditGuard preHandler — just stamps userId + creditReservation.
    // The route handler itself calls reserveCreditsForJob per row.
    vi.doMock("../../middleware/credit-guard.js", () => ({
      creditGuard: (_resolveModel: any, opts: any) => async (req: any) => {
        // As the real guard calls it: the body and the request (the measured row lives on the request).
        const credits = opts?.computeCredits ? await opts.computeCredits(req.body, req) : 0
        guardCredits = credits
        req.userId = "test-user"
        req.creditReservation = {
          usageLogId: "",
          creditsReserved: credits,
          watermark: false,
          creditOverride: credits,
        }
      },
      reserveCreditsForJob: vi.fn(async (req: any, reply: any, jobId: string, model: string, opts?: { retainJobOnFailure?: boolean }) => {
        const idx = reserveCallCount
        reserveCallCount += 1
        reserveCalls.push({ model, creditOverride: req.creditReservation?.creditOverride })
        if (reserveBehavior) {
          const result = await reserveBehavior(jobId, idx)
          if (result === undefined) {
            // Mimic reserveCreditsForJobImpl failure path: delete the failing
            // row (unless the caller keeps it for its own undo, as the batch
            // lane does) and send a 500 reply. The route detects reply.sent and
            // undoes the rest of the batch.
            if (!opts?.retainJobOnFailure) await (await import("../../lib/supabase.js")).supabase.from("jobs").delete().eq("id", jobId)
            reply.status(500).send({ error: { code: "credit_reservation_failed", message: "mock failure" } })
            return undefined
          }
          return { usageLogId: result.usageLogId, creditsReserved: 1, watermark: false }
        }
        return { usageLogId: `ulog-${idx}`, creditsReserved: 1, watermark: false }
      }),
    }))

    // Stub video queue
    // Several versions are queued in ONE bulk add (lib/job-batch.ts): recorded
    // here as one `add` per entry — its job name and payload.
    vi.doMock("../../lib/queue.js", () => {
      const videoQueue = {
        add: vi.fn().mockResolvedValue({ id: "queued-job-id" }),
        addBulk: vi.fn(async (entries: Array<{ name: string; data: Record<string, unknown> }>) => {
          for (const e of entries) await videoQueue.add(e.name, e.data)
        }),
      }
      return { videoQueue }
    })

    // Stub the clip reading (resetModules invalidated the top-level import)
    vi.doMock("../../lib/video-utility-probe.js", () => ({
      probeClipLengthSec: vi.fn().mockResolvedValue(12),
      ClipUnreadableError: class ClipUnreadableError extends Error {},
    }))

    // Stub supabase jobs table: insert returns distinct ids per call.
    vi.doMock("../../lib/supabase.js", () => {
      const supabaseStub = {
        from: vi.fn((table: string) => {
          if (table === "jobs") {
            return {
              insert: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => {
                    insertCallCount += 1
                    return { data: { id: `job-${insertCallCount}` }, error: null }
                  }),
                })),
              })),
              delete: vi.fn(() => ({
                in: vi.fn(async (_col: string, ids: string[]) => {
                  jobDeleteIds.push(ids)
                  return { data: null, error: null }
                }),
                eq: vi.fn(async () => ({ data: null, error: null })),
              })),
            }
          }
          return {}
        }),
      }
      return { supabase: supabaseStub }
    })

    // Stub hasCredits() so the route walks the cloud-edition branch
    // (per-row creditOverride + rollback refund import).
    vi.doMock("../../lib/config.js", () => ({
      hasCredits: () => true,
      isCloud: () => true,
      isCommunity: () => false,
      isBusiness: () => false,
      hasAdmin: () => true,
    }))

    // Stub app-settings (markup) so the per-row creditOverride math is deterministic
    vi.doMock("../../lib/app-settings.js", () => ({
      getAppSettings: vi.fn().mockResolvedValue({
        ai_provider: "replicate",
        cost_markup_percent: 0,
        carousel_video_autoplay: true,
        apps_page_video_autoplay: true,
        featured_app_ids: [],
        featured_apps_limit: 20,
        apps_auto_scroll_seconds: 4, nodaro_provider_prefs: null,
      }),
    }))

    // Base price of a row: the static table's bucket prices (the real lookup
    // reads model_pricing, which the supabase stub above does not serve).
    vi.doMock("../../lib/credit-base-cost.js", () => ({
      baseCreditCostFor: vi.fn(async (id: string) => BUCKET_BASE[id] ?? 0),
    }))

    // Stub CreditsService.refundCredits used in rollback
    vi.doMock("../../ee/services/credits.js", () => ({
      CreditsService: {
        refundCredits: vi.fn(async (usageLogId: string) => {
          refundCalls.push(usageLogId)
          return { refunded: 1 }
        }),
      },
    }))

    // What a job the queue refused goes through (lib/enqueue-route-job.ts):
    // the failure write, the confirmed refund, and the app report when either
    // cannot be confirmed. Only the partial-batch case reaches them.
    vi.doMock("../../lib/job-failure.js", () => ({
      markJobFailedDetailed: vi.fn(async (jobId: string) => {
        unqueuedFailed.push(jobId)
        return jobId === startedJobId ? "missed" : "flipped"
      }),
    }))
    vi.doMock("../../lib/credits-job-lifecycle.js", () => ({
      refundJobHoldsConfirmed: vi.fn(async (jobId: string) => {
        unqueuedRefunded.push(jobId)
        return true
      }),
      // The batch lane reads an earlier request's holds only when a key repeats.
      jobCreditHolds: vi.fn(async () => new Map()),
      refundUsageLogConfirmed: vi.fn(async () => true),
    }))
    vi.doMock("../../lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

    const { default: videoSfxRoutes } = await import("../video-sfx.js")
    await app.register(videoSfxRoutes)
  })

  afterEach(async () => {
    await app.close()
    vi.doUnmock("../../middleware/credit-guard.js")
    vi.doUnmock("../../lib/queue.js")
    vi.doUnmock("../../lib/video-utility-probe.js")
    vi.doUnmock("../../lib/supabase.js")
    vi.doUnmock("../../lib/config.js")
    vi.doUnmock("../../lib/app-settings.js")
    vi.doUnmock("../../lib/credit-base-cost.js")
    vi.doUnmock("../../ee/services/credits.js")
    vi.doUnmock("../../lib/job-failure.js")
    vi.doUnmock("../../lib/credits-job-lifecycle.js")
    vi.doUnmock("../../lib/app-reports.js")
  })

  it("inserts 1 job for default versions and returns { jobId }", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", prompt: "rain" },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobId).toBe("job-1")
    expect(body.jobIds).toBeUndefined()
    expect(insertCallCount).toBe(1)
    expect(reserveCallCount).toBe(1)

    const { videoQueue } = await import("../../lib/queue.js")
    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledTimes(1)
    const payload = vi.mocked(videoQueue.add).mock.calls[0]?.[1] as any
    expect(payload?.jobId).toBe("job-1")
    expect(payload?.usageLogId).toBe("ulog-0")
  })

  it("inserts N jobs for versions=3 with distinct seeds when seed provided", async () => {
    const clipProbe = await import("../../lib/video-utility-probe.js")
    vi.mocked(clipProbe.probeClipLengthSec).mockResolvedValue(30)

    const { videoQueue } = await import("../../lib/queue.js")
    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", prompt: "footsteps", versions: 3, seed: 42 },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobIds).toEqual(["job-1", "job-2", "job-3"])
    expect(body.jobId).toBeUndefined()
    expect(insertCallCount).toBe(3)
    expect(reserveCallCount).toBe(3)

    expect(vi.mocked(videoQueue.add)).toHaveBeenCalledTimes(3)
    const seeds = vi.mocked(videoQueue.add).mock.calls.map((c: any) => c[1].seed)
    expect(seeds).toEqual([42, 43, 44])
    const jobIds = vi.mocked(videoQueue.add).mock.calls.map((c: any) => c[1].jobId)
    expect(jobIds).toEqual(["job-1", "job-2", "job-3"])
    const usageLogIds = vi.mocked(videoQueue.add).mock.calls.map((c: any) => c[1].usageLogId)
    expect(usageLogIds).toEqual(["ulog-0", "ulog-1", "ulog-2"])
  })

  it("prices the run from the clip length's own row: the batch is checked, each take reserves one row", async () => {
    const clipProbe = await import("../../lib/video-utility-probe.js")
    vi.mocked(clipProbe.probeClipLengthSec).mockResolvedValue(30)

    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", prompt: "footsteps", versions: 3 },
    })
    expect(res.statusCode).toBe(200)
    // 30 s → the :30s row (20), three takes checked up front.
    expect(guardCredits).toBe(60)
    // Each take reserves the :30s row at its own price (no markup configured here).
    expect(reserveCalls).toEqual([
      { model: "replicate-mmaudio:30s", creditOverride: 20 },
      { model: "replicate-mmaudio:30s", creditOverride: 20 },
      { model: "replicate-mmaudio:30s", creditOverride: 20 },
    ])
    const { videoQueue } = await import("../../lib/queue.js")
    const payload = vi.mocked(videoQueue.add).mock.calls[0]?.[1] as any
    expect(payload?.duration_seconds).toBe(30)
    expect(payload?.bucketKey).toBe("replicate-mmaudio:30s")
  })

  it.each([
    [5, "replicate-mmaudio:8s", 10],
    [31, "replicate-mmaudio:60s", 30],
    [180, "replicate-mmaudio:300s", 110],
  ])("a %i s clip reserves %s (%i)", async (seconds, row, credits) => {
    const clipProbe = await import("../../lib/video-utility-probe.js")
    vi.mocked(clipProbe.probeClipLengthSec).mockResolvedValue(seconds)
    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4" },
    })
    expect(res.statusCode).toBe(200)
    expect(guardCredits).toBe(credits)
    expect(reserveCalls).toEqual([{ model: row, creditOverride: credits }])
  })

  it("a client cannot pick its price row: a body naming __probedCreditId :8s and __probedDuration 1 for a 60 s video is held and charged the measured :60s row", async () => {
    const clipProbe = await import("../../lib/video-utility-probe.js")
    vi.mocked(clipProbe.probeClipLengthSec).mockResolvedValue(60)
    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", __probedCreditId: "replicate-mmaudio:8s", __probedDuration: 1 },
    })
    expect(res.statusCode).toBe(200)
    expect(guardCredits).toBe(30)
    expect(reserveCalls).toEqual([{ model: "replicate-mmaudio:60s", creditOverride: 30 }])
    const { videoQueue } = await import("../../lib/queue.js")
    const payload = vi.mocked(videoQueue.add).mock.calls[0]?.[1] as any
    expect(payload?.bucketKey).toBe("replicate-mmaudio:60s")
    expect(payload?.duration_seconds).toBe(60)
    expect(payload).not.toHaveProperty("__probedCreditId")
    expect(payload).not.toHaveProperty("__probedDuration")
  })

  it("uses random seed (-1) per version when no seed provided", async () => {
    const clipProbe = await import("../../lib/video-utility-probe.js")
    vi.mocked(clipProbe.probeClipLengthSec).mockResolvedValue(30)

    const { videoQueue } = await import("../../lib/queue.js")
    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", versions: 2 },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobIds).toEqual(["job-1", "job-2"])

    const seeds = vi.mocked(videoQueue.add).mock.calls.map((c: any) => c[1].seed)
    expect(seeds).toEqual([-1, -1])
  })

  it("rollback: when reservation fails on 2nd of 3 versions, every version this request made is refunded confirmed, then removed", async () => {
    const clipProbe = await import("../../lib/video-utility-probe.js")
    vi.mocked(clipProbe.probeClipLengthSec).mockResolvedValue(8)

    // Reservation succeeds for call 0, fails for call 1, never reached for call 2.
    reserveBehavior = (_jobId: string, idx: number) => {
      if (idx === 0) return { usageLogId: "ulog-0" }
      if (idx === 1) return undefined  // triggers reply.sent=true
      return { usageLogId: `ulog-${idx}` }
    }

    const { videoQueue } = await import("../../lib/queue.js")
    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", versions: 3 },
    })

    // The mock reserve sent a 500 directly; the route must NOT have
    // attempted to enqueue ANY rows after the undo.
    expect(res.statusCode).toBe(500)
    expect(vi.mocked(videoQueue.add)).not.toHaveBeenCalled()

    // 3 rows were inserted up front.
    expect(insertCallCount).toBe(3)
    // 2 reservations were attempted: call 0 succeeded, call 1 failed (and aborted the loop).
    expect(reserveCallCount).toBe(2)

    // The batch lane's undo (lib/job-batch.ts): each version's holds refunded
    // CONFIRMED (the 1st's, the others hold nothing), then the three rows
    // removed together — never one removed before its refund is confirmed.
    expect(unqueuedRefunded).toEqual(["job-1", "job-2", "job-3"])
    expect(refundCalls).toEqual([])
    expect(jobDeleteIds).toEqual([["job-1", "job-2", "job-3"]])
  })

  it("a bulk add the queue refused after the 1st of 3 versions reached a worker: the 1st keeps running, the 2nd and 3rd are failed and refunded, 500 names the 1st", async () => {
    const { videoQueue } = await import("../../lib/queue.js")
    const { UNQUEUED_BATCH_CLIENT_MESSAGE } = await import("../../lib/enqueue-route-job.js")
    vi.mocked(videoQueue.add)
      .mockResolvedValueOnce({ id: "queued-job-id" } as never)
      .mockRejectedValueOnce(new Error("OOM command not allowed when used memory > 'maxmemory'."))
    // The add was delivered for the 1st version and a worker took it: its failure write misses.
    startedJobId = "job-1"

    const res = await app.inject({
      method: "POST", url: "/v1/video-sfx",
      payload: { videoUrl: "https://example.com/v.mp4", versions: 3 },
    })

    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({
      error: { code: "internal_error", message: UNQUEUED_BATCH_CLIENT_MESSAGE, startedJobIds: ["job-1"] },
    })
    // The batch is ONE bulk add: every version is settled from `pending`; the
    // one a worker took is left running, the rest are failed, refunded and removed.
    expect(vi.mocked(videoQueue.addBulk)).toHaveBeenCalledTimes(1)
    expect(unqueuedFailed).toEqual(["job-1", "job-2", "job-3"])
    expect(unqueuedRefunded).toEqual(["job-2", "job-3"])
    expect(refundCalls).toEqual([])
    expect(jobDeleteIds).toEqual([["job-2", "job-3"]])
  })
})
