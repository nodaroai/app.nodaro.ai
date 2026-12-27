// @test-units-by-name names no node type: it reads only wan-3 price rows by id
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"

// ---------------------------------------------------------------------------
// Reference-VIDEO duration pre-check (Task 12).
//
// KIE rejects an out-of-bounds reference clip AFTER the task is created
// ("Each reference video must be between 2 and 30 seconds", app-reports §11.3),
// so the user paid for a run that could never start. Both video routes already
// ffprobe every reference video to PRICE the run, so the durations are in hand
// before the job exists — this suite pins that they are now also CHECKED, in a
// preHandler that runs before creditGuard, and that the probe is reused rather
// than repeated.
//
// What is pinned here:
//   1. An over-long clip is a 400 `video_too_long` with NOTHING reserved.
//   2. A legal set still reserves, and ffprobe runs exactly ONCE per clip
//      (the pre-check probes; computeCredits reads the stash) — R15.
//   3. R16: seedance-2-5 accepts 10 reference videos, so all 10 are probed and
//      priced. The old SEEDANCE_2_REF_LIMITS.videos=3 slice under-reserved.
//   4. A FAILED probe (NaN) neither rejects the request nor lowers the
//      reservation — the 15s worst case is still charged for that clip.
//   5. A provider with no declared limit (seedance-2) is not pre-CHECKED; the
//      reservation still probes it exactly once (and carries the probe).
//
// Mock style: the RELATIVE whole-module form the ref-video billing suites use
// (seedance2-ref-video-billing.test.ts:43-46). Do not mix it with the
// alias+importOriginal form — that is what makes a probe mock silently not apply.
// ---------------------------------------------------------------------------

// Edition is togglable so the SAME suite can prove the check runs in community.
// `creditGuard` reads hasCredits() at route-REGISTRATION time and every test
// builds a fresh app, so flipping this before buildApp() is enough.
const edition = vi.hoisted(() => ({ credits: true }))
vi.mock("../../lib/config.js", () => ({
  config: { EDITION: edition.credits ? "cloud" : "community" },
  hasCredits: () => edition.credits,
  isCommunity: () => !edition.credits,
  isBusiness: () => false,
  isCloud: () => edition.credits,
  hasAdmin: () => edition.credits,
}))

vi.mock("../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
vi.mock("../../lib/app-settings.js", () => ({
  getAppSettings: vi.fn(() => Promise.resolve({ cost_markup_percent: 0 })),
}))
vi.mock("../../lib/url-validator.js", () => ({
  safeUrlSchema: z.string().url(),
}))

// ffprobe: per-URL durations, so a single request can mix legal, illegal and
// unreadable clips. An unmapped URL resolves to 5s; the literal "fail" URL
// rejects (the probe-failure lane).
const durationByUrl = new Map<string, number>()
const probeSpy = vi.fn((url: string) => {
  if (url.includes("fail")) return Promise.reject(new Error("ffprobe exited 1"))
  return Promise.resolve(durationByUrl.get(url) ?? 5)
})
vi.mock("../../providers/video/ffmpeg-utils.js", () => ({
  probeMediaDuration: probeSpy,
}))

// Spy on the gate's ENTRY POINT (not just the probe it drives), so a test can
// assert WHICH provider the preHandler resolved to — the thing an omitted
// `provider` used to get wrong (`body.provider ?? ""` instead of running it
// through `applyDefaultVideoSelection`, the same helper creditGuard/
// computeCredits use). Wraps the real implementation so every existing
// assertion in this file (which never inspects the spy) is unaffected.
const probeAndCheckSpy = vi.fn()
vi.mock("../../lib/ref-video-probe.js", async () => {
  const actual = await vi.importActual<typeof import("../../lib/ref-video-probe.js")>("../../lib/ref-video-probe.js")
  return {
    ...actual,
    probeAndCheckRefVideoDurations: (args: Parameters<typeof actual.probeAndCheckRefVideoDurations>[0]) => {
      probeAndCheckSpy(args)
      return actual.probeAndCheckRefVideoDurations(args)
    },
  }
})

const fakeProfile = {
  role: "user", tier: "standard", subscription_tier: "standard",
  subscription_credits: 1_000_000, topup_credits: 0,
  daily_spent_credits: 0, last_daily_reset: null,
  storage_used_bytes: 0, storage_limit_bytes: 1e10,
}

const fakeJobInsert = vi.fn(() => ({
  select: () => ({ single: () => Promise.resolve({ data: { id: "job-1" }, error: null }) }),
}))
const fakeJobUpsert = vi.fn(() => ({
  select: () => Promise.resolve({ data: [{ id: "job-1" }], error: null }),
}))
const fakeJobUpdate = vi.fn(() => ({ eq: () => Promise.resolve({ data: null, error: null }) }))

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      if (table === "profiles") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: fakeProfile, error: null }) }) }) }
      }
      if (table === "jobs") return { insert: fakeJobInsert, upsert: fakeJobUpsert, update: fakeJobUpdate }
      // model_pricing MISS → getModelCreditBaseCost falls back to real STATIC_CREDIT_COSTS.
      if (table === "model_pricing") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: { message: "no row" } }) }) }) }
      }
      return {}
    }),
  },
}))

const reserveSpy = vi.fn(() => Promise.resolve({ usageLogId: "log-1", creditsReserved: 0, watermark: false }))
const checkSpy = vi.fn(() => Promise.resolve({ allowed: true, watermark: false }))

vi.mock("../../ee/billing/credits.js", async () => {
  const actual = await vi.importActual<typeof import("../../ee/billing/credits.js")>("../../ee/billing/credits.js")
  return {
    ...actual,
    CreditsService: {
      checkStorageLimitWithProfile: () => ({ allowed: true, usedBytes: 0, limitBytes: 1e10 }),
      checkCreditsWithProfile: checkSpy,
      reserveCredits: reserveSpy,
    },
  }
})

vi.mock("../../lib/queue.js", () => ({
  videoQueue: { add: vi.fn(() => Promise.resolve({ id: "queue-1" })) },
}))

beforeEach(() => {
  vi.clearAllMocks()
  durationByUrl.clear()
  edition.credits = true
})

async function buildApp(which: "generate-video" | "text-to-video"): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    ;(req as any).userId = "u-1"
    ;(req as any).isAppRun = false
  })
  if (which === "generate-video") {
    const { generateVideoRoutes } = await import("../generate-video.js")
    await generateVideoRoutes(app)
  } else {
    const { textToVideoRoutes } = await import("../text-to-video.js")
    await textToVideoRoutes(app)
  }
  return app
}

const refUrl = (n: number) => `https://r2.example.com/ref-${n}.mp4`

/** perSecBase for seedance-2-5 @720p = STATIC["seedance-2-5:8s:720p-ref"]/8 = 760/8 = 95. */
const SEEDANCE_2_5_720P_PER_SEC = 95

describe("reference-video duration pre-check — /v1/generate-video", () => {
  it("400s `video_too_long` for an over-long clip and reserves NOTHING", async () => {
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(res.json().error.message).toContain("between 2 and 30 seconds")
    // The whole point: rejected BEFORE the job exists and before any credit
    // bookkeeping. creditGuard never even ran its CHECK.
    expect(checkSpy).not.toHaveBeenCalled()
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    expect(fakeJobUpsert).not.toHaveBeenCalled()
    await app.close()
  })

  it("400s when each clip is legal but the TOTAL exceeds the 30s cap", async () => {
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 20)
    durationByUrl.set(refUrl(2), 20)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1), refUrl(2)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(res.json().error.message).toContain("30 seconds in total")
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("R15: a legal set reserves, and ffprobe runs exactly ONCE per clip", async () => {
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 5)
    durationByUrl.set(refUrl(2), 5)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1), refUrl(2)],
      },
    })
    expect(res.statusCode).toBe(200)
    // 2 clips, 2 probes — NOT 4. computeCredits priced from the pre-check's stash.
    expect(probeSpy).toHaveBeenCalledTimes(2)
    // ceil(95 × (5 + 5 + 8)) = 1710
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(SEEDANCE_2_5_720P_PER_SEC * 18) }),
    )
    await app.close()
  })

  it("R16: all 10 accepted clips are probed and priced (the old slice stopped at 3)", async () => {
    const app = await buildApp("generate-video")
    const urls = Array.from({ length: 10 }, (_, i) => refUrl(i + 1))
    for (const u of urls) durationByUrl.set(u, 3)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: urls,
      },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).toHaveBeenCalledTimes(10)
    for (const u of urls) expect(probeSpy).toHaveBeenCalledWith(u)
    // 10 × 3s = 30s in + 8s out → ceil(95 × 38) = 3610.
    // The pre-R16 3-clip slice would have reserved ceil(95 × 17) = 1615.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(SEEDANCE_2_5_720P_PER_SEC * 38) }),
    )
    await app.close()
  })

  it("a FAILED probe neither rejects nor lowers the reservation (the provider's 30s cap is charged, in AND out)", async () => {
    const app = await buildApp("generate-video")
    const bad = "https://r2.example.com/fail.mp4"
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [bad],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).toHaveBeenCalledTimes(1)
    // NaN → ignored by the CHECK, but the DEBIT charges seedance-2-5's per-clip
    // cap both ways: a 30s clip IN, and an edit that renders that clip (30s
    // OUT, not the requested 8s): ceil(95 × (30 + 30)) = 5700. The commit
    // measures the delivered clip and refunds a style run down to 8s.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(SEEDANCE_2_5_720P_PER_SEC * 60) }),
    )
    await app.close()
  })

  it("a provider with no declared limit is never pre-CHECKED, and the reservation still probes it exactly once (seedance-2)", async () => {
    const app = await buildApp("generate-video")
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1)],
      },
    })
    expect(res.statusCode).toBe(200)
    // Exactly one probe — from computeCredits (which stashes it for the job),
    // not the pre-check.
    expect(probeSpy).toHaveBeenCalledTimes(1)
    // Unchanged: ceil((500/8) × (5 + 8)) = 813.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: 813 }),
    )
    await app.close()
  })

  it("does nothing when there are no reference videos at all", async () => {
    const app = await buildApp("generate-video")
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        imageUrl: "https://r2.example.com/img.png",
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
      },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).not.toHaveBeenCalled()
    await app.close()
  })
})

describe("reference-video duration pre-check — /v1/text-to-video", () => {
  it("400s `video_too_long` before creditGuard runs", async () => {
    const app = await buildApp("text-to-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat",
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(checkSpy).not.toHaveBeenCalled()
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    expect(fakeJobUpsert).not.toHaveBeenCalled()
    await app.close()
  })

  it("R15/R16: 10 legal clips → one probe each, all of them priced", async () => {
    const app = await buildApp("text-to-video")
    const urls = Array.from({ length: 10 }, (_, i) => refUrl(i + 1))
    for (const u of urls) durationByUrl.set(u, 3)
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat",
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: urls,
      },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).toHaveBeenCalledTimes(10)
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(SEEDANCE_2_5_720P_PER_SEC * 38) }),
    )
    await app.close()
  })
})

describe("reference-video duration pre-check — community edition (no credits)", () => {
  // The check is INPUT VALIDATION, not a credit feature: an over-long clip is
  // rejected by the provider whether or not the install bills for anything. It
  // must therefore fire with hasCredits()=false, and it must do so WITHOUT
  // loading any ee/billing module — which is why the probe lives in core
  // (lib/ref-video-probe.ts), imported statically by the preHandler.
  it("still 400s `video_too_long` for an over-long clip", async () => {
    edition.credits = false
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(res.json().error.message).toContain("between 2 and 30 seconds")
    expect(probeSpy).toHaveBeenCalledTimes(1)
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    await app.close()
  })

  it("400s on /v1/text-to-video too", async () => {
    edition.credits = false
    const app = await buildApp("text-to-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat",
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("lets a legal set through with nothing reserved (and no pricing probe)", async () => {
    edition.credits = false
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 5)
    durationByUrl.set(refUrl(2), 5)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: [refUrl(1), refUrl(2)],
      },
    })
    expect(res.statusCode).toBe(200)
    // Validated, not billed: the preHandler probed each clip exactly once and
    // no reservation was made (computeCredits never runs without credits).
    expect(probeSpy).toHaveBeenCalledTimes(2)
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(checkSpy).not.toHaveBeenCalled()
    await app.close()
  })
})

// ---------------------------------------------------------------------------
// Task 14 — the minimax-h3 lane.
//
// §4.3 of the app-reports triage ruled out the reference COUNT for the two P4
// rows but never checked the DURATION: the clip was 52.838s against the
// provider's own "[2000, 15000] ms". h3's credit hook already ffprobed it to
// price the run and then threw the number away — the same shape Task 12 fixed
// for seedance. Now it rides the SAME preHandler, SAME checker, SAME stash.
//
// perSecBase for minimax-h3 @2K = STATIC["minimax-h3:8s"]/8 = 260/8 = 32.5.
// ---------------------------------------------------------------------------

const H3_2K_PER_SEC = 32.5

describe("reference-video duration pre-check — minimax-h3", () => {
  it("400s `video_too_long` for the exact 52.838s clip from the two P4 rows", async () => {
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: { provider: "minimax-h3", duration: 8, referenceVideoUrls: [refUrl(1)] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(res.json().error.message).toContain("between 2 and 15 seconds")
    expect(checkSpy).not.toHaveBeenCalled()
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    expect(fakeJobUpsert).not.toHaveBeenCalled()
    await app.close()
  })

  it("400s when each clip is legal but the TOTAL exceeds the 15s combined cap", async () => {
    const app = await buildApp("generate-video")
    for (const n of [1, 2, 3]) durationByUrl.set(refUrl(n), 6)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "minimax-h3",
        duration: 8,
        referenceVideoUrls: [refUrl(1), refUrl(2), refUrl(3)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("15 seconds in total")
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("R15: a legal clip reserves 423 and ffprobe runs exactly ONCE", async () => {
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 5)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: { provider: "minimax-h3", duration: 8, referenceVideoUrls: [refUrl(1)] },
    })
    expect(res.statusCode).toBe(200)
    // One probe, not two: computeCredits priced from the pre-check's stash.
    expect(probeSpy).toHaveBeenCalledTimes(1)
    // ceil(32.5 × (5 + 8)) = 423.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(H3_2K_PER_SEC * 13) }),
    )
    await app.close()
  })

  it("probes and prices the PROVIDER's 3 clips, not the routes' flat 10-URL ceiling", async () => {
    // (A): the routes' Zod cap on reference videos is videoRefWireCaps(provider).videos
    // = 10 for every provider (the legacy floor), but h3 takes 3 (VIDEO_REF_LIMITS_BY_PROVIDER["minimax-h3"]) and
    // resolveSeedance2Inputs truncates to 3 before dispatch. Probing/pricing
    // the same 3 is what keeps CHECK == DEBIT == what actually ships.
    const app = await buildApp("generate-video")
    const urls = Array.from({ length: 10 }, (_, i) => refUrl(i + 1))
    for (const u of urls) durationByUrl.set(u, 5)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: { provider: "minimax-h3", duration: 8, referenceVideoUrls: urls },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).toHaveBeenCalledTimes(3)
    // 3 × 5s = 15s in + 8s out → ceil(32.5 × 23) = 748.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(H3_2K_PER_SEC * 23) }),
    )
    await app.close()
  })

  it("a FAILED probe neither rejects nor lowers the reservation (15s worst case)", async () => {
    const app = await buildApp("generate-video")
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "minimax-h3",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/fail.mp4"],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).toHaveBeenCalledTimes(1)
    // NaN → ignored by the CHECK, still the 15s worst case for the DEBIT:
    // ceil(32.5 × (15 + 8)) = 748. h3's worst case IS its documented maxSec.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(H3_2K_PER_SEC * 23) }),
    )
    await app.close()
  })

  it("two FAILED probes hold 15s together, the most the model takes, never 15s each", async () => {
    const app = await buildApp("generate-video")
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "minimax-h3",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/fail.mp4", "https://r2.example.com/fail.mp4?clip=2"],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).toHaveBeenCalledTimes(2)
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: Math.ceil(H3_2K_PER_SEC * 23) }),
    )
    await app.close()
  })

  it("400s on /v1/text-to-video too, before creditGuard runs", async () => {
    const app = await buildApp("text-to-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat",
        provider: "minimax-h3",
        duration: 8,
        referenceVideoUrls: [refUrl(1)],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(res.json().error.message).toContain("between 2 and 15 seconds")
    expect(checkSpy).not.toHaveBeenCalled()
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    await app.close()
  })

  it("still 400s with credits disabled (community): validation, not billing", async () => {
    edition.credits = false
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 52.838)
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: { provider: "minimax-h3", duration: 8, referenceVideoUrls: [refUrl(1)] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    await app.close()
  })
})

// ---------------------------------------------------------------------------
// Wan 3.0 (decided 2026-12-08): a run with reference video(s) is billed the
// model's own row of ceil(output + Σ clips) seconds, and the provider's limits
// (each clip 1-15 s, ≤ 15 s together, clips + output ≤ 30 s) are refused
// before anything is held. A run without a reference video is unchanged.
// ---------------------------------------------------------------------------
describe("Wan 3.0 — reference seconds are held, its limits refused before the hold", () => {
  const wanRow = async (sec: number) => (await import("../../ee/billing/credits.js")).STATIC_CREDIT_COSTS[`wan-3:${sec}s:720p`]!

  for (const which of ["generate-video", "text-to-video"] as const) {
    it(`/v1/${which}: 10 s out + a 5 s clip holds the 15 s row, probing the clip once`, async () => {
      const app = await buildApp(which)
      durationByUrl.set(refUrl(1), 5)
      const res = await app.inject({
        method: "POST",
        url: `/v1/${which}`,
        payload: { prompt: "a cat", provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: [refUrl(1)] },
      })
      expect(res.statusCode).toBe(200)
      expect(probeSpy).toHaveBeenCalledTimes(1)
      expect(reserveSpy).toHaveBeenCalledWith(
        "u-1", "job-1", expect.any(String), 0, 0,
        expect.objectContaining({ creditOverride: await wanRow(15) }),
      )
      await app.close()
    })

    it(`/v1/${which}: clips + output over 30 s is a 400 \`video_too_long\`, nothing held`, async () => {
      const app = await buildApp(which)
      durationByUrl.set(refUrl(1), 10)
      const res = await app.inject({
        method: "POST",
        url: `/v1/${which}`,
        payload: { prompt: "a cat", provider: "wan-3", resolution: "720p", duration: 25, referenceVideoUrls: [refUrl(1)] },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("video_too_long")
      expect(res.json().error.message).toContain("30 seconds")
      expect(checkSpy).not.toHaveBeenCalled()
      expect(reserveSpy).not.toHaveBeenCalled()
      expect(fakeJobInsert).not.toHaveBeenCalled()
      await app.close()
    })
  }

  it("a clip over 15 s, or clips over 15 s together, is refused before the hold", async () => {
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 16)
    const one = await app.inject({ method: "POST", url: "/v1/generate-video", payload: { provider: "wan-3", duration: 5, referenceVideoUrls: [refUrl(1)] } })
    expect(one.statusCode).toBe(400)
    expect(one.json().error.message).toContain("between 1 and 15 seconds")
    durationByUrl.set(refUrl(1), 8)
    durationByUrl.set(refUrl(2), 8)
    const two = await app.inject({ method: "POST", url: "/v1/generate-video", payload: { provider: "wan-3", duration: 5, referenceVideoUrls: [refUrl(1), refUrl(2)] } })
    expect(two.statusCode).toBe(400)
    expect(two.json().error.message).toContain("15 seconds in total")
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("a clip that cannot be measured is held at the worst case (15 s)", async () => {
    const app = await buildApp("generate-video")
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: { provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: ["https://r2.example.com/fail.mp4"] },
    })
    expect(res.statusCode).toBe(200)
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: await wanRow(25) }),
    )
    await app.close()
  })

  it("a run without a reference video is unchanged: no probe, the output's own row", async () => {
    const app = await buildApp("text-to-video")
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: { prompt: "a cat", provider: "wan-3", resolution: "720p", duration: 10 },
    })
    expect(res.statusCode).toBe(200)
    expect(probeSpy).not.toHaveBeenCalled()
    const opts = (reserveSpy.mock.calls[0] as unknown[] | undefined)?.[5] as Record<string, unknown> | undefined
    expect(opts?.creditOverride).toBe(await wanRow(10))
    await app.close()
  })
})

// ---------------------------------------------------------------------------
// Provider omitted — the gate must resolve through the SAME default as
// creditGuard/computeCredits (`applyDefaultVideoSelection`), not the raw
// `body.provider` field. Before this fix the preHandler keyed on
// `body.provider ?? ""`, so an omitted provider was probed/checked against
// `VIDEO_REF_VIDEO_DURATION_LIMITS[""]` (always undefined) instead of the row
// for whatever provider pricing actually defaults to — silently skipping the
// duration gate for exactly the request shape used when a caller lets the
// platform choose the provider.
//
// This deliberately does NOT hardcode a provider name or an expected status
// code: `DEFAULT_VIDEO_PROVIDER` (today seedance-2-fast, no declared bound) is
// this module's business, not the gate's. What is pinned is that the
// preHandler's probe/check call receives the SAME provider
// `applyDefaultVideoSelection({})` resolves to — read live from
// `@nodaro/shared` — so the test stays meaningful whether or not the default
// ever gains a row in `VIDEO_REF_VIDEO_DURATION_LIMITS`.
// ---------------------------------------------------------------------------
describe("reference-video duration pre-check — provider omitted (gate parity with pricing)", () => {
  it("/v1/generate-video: omitted provider is probed/checked as the SAME provider pricing defaults to", async () => {
    const { applyDefaultVideoSelection, VIDEO_REF_VIDEO_DURATION_LIMITS } = await import("@nodaro/shared/models")
    const defaultProvider = applyDefaultVideoSelection({}).provider
    const app = await buildApp("generate-video")
    durationByUrl.set(refUrl(1), 9999) // over ANY declared provider's max today
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      // provider deliberately omitted
      payload: { duration: 8, referenceVideoUrls: [refUrl(1)] },
    })
    expect(probeAndCheckSpy).toHaveBeenCalledWith(expect.objectContaining({ provider: defaultProvider }))
    if (VIDEO_REF_VIDEO_DURATION_LIMITS[defaultProvider]) {
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("video_too_long")
      expect(reserveSpy).not.toHaveBeenCalled()
    } else {
      expect(res.statusCode).toBe(200)
      expect(probeSpy).toHaveBeenCalledTimes(1) // for the price alone: no bound to check
    }
    await app.close()
  })

  it("/v1/text-to-video: omitted provider is probed/checked as the SAME provider pricing defaults to", async () => {
    const { applyDefaultVideoSelection, VIDEO_REF_VIDEO_DURATION_LIMITS } = await import("@nodaro/shared/models")
    const defaultProvider = applyDefaultVideoSelection({}).provider
    const app = await buildApp("text-to-video")
    durationByUrl.set(refUrl(1), 9999) // over ANY declared provider's max today
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      // provider deliberately omitted
      payload: { prompt: "a cat", duration: 8, referenceVideoUrls: [refUrl(1)] },
    })
    expect(probeAndCheckSpy).toHaveBeenCalledWith(expect.objectContaining({ provider: defaultProvider }))
    if (VIDEO_REF_VIDEO_DURATION_LIMITS[defaultProvider]) {
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("video_too_long")
      expect(reserveSpy).not.toHaveBeenCalled()
    } else {
      expect(res.statusCode).toBe(200)
      expect(probeSpy).toHaveBeenCalledTimes(1) // for the price alone: no bound to check
    }
    await app.close()
  })

  it.each(["generate-video", "text-to-video"] as const)("/v1/%s: a request that names no model holds what the same request naming the default one holds", async (which) => {
    const { DEFAULT_VIDEO_DURATION_SEC, DEFAULT_VIDEO_PROVIDER } = await import("@nodaro/shared/models")
    const app = await buildApp(which)
    durationByUrl.set(refUrl(1), 6)
    // This lane's own start: /v1/generate-video runs from a picture or a reference, never from text alone.
    const start = which === "generate-video" ? { referenceImageUrls: ["https://r2.example.com/a.png"] } : {}
    /** What one request was checked and held on. */
    const held = async (payload: Record<string, unknown>) => {
      reserveSpy.mockClear()
      checkSpy.mockClear()
      const res = await app.inject({ method: "POST", url: `/v1/${which}`, payload: { prompt: "a cat", ...start, ...payload } })
      expect(res.statusCode, res.body).toBe(200)
      expect(reserveSpy).toHaveBeenCalledTimes(1)
      return { reserved: reserveSpy.mock.calls[0], checked: checkSpy.mock.calls[0] }
    }
    const requests: Array<Record<string, unknown>> = [
      { referenceVideoUrls: [refUrl(1)] },
      { referenceVideoUrls: [refUrl(1), "https://r2.example.com/fail.mp4"], resolution: "480p" },
      { referenceVideoUrls: [refUrl(1)], duration: 12, resolution: "720p" },
      { referenceVideoUrls: [refUrl(1)], referenceTaskType: "edit" },
      { duration: 8 },
      {},
    ]
    for (const request of requests) {
      const named = { provider: DEFAULT_VIDEO_PROVIDER, duration: DEFAULT_VIDEO_DURATION_SEC, ...request }
      expect(await held(request), JSON.stringify(request)).toEqual(await held(named))
    }
    await app.close()
  })

  it("a model that is named but not valid is still refused, never replaced by the default", async () => {
    const app = await buildApp("generate-video")
    for (const provider of ["", null, "no-such-model"]) {
      const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload: { prompt: "a cat", imageUrl: "https://r2.example.com/a.png", provider } })
      expect(res.statusCode, String(provider)).toBeGreaterThanOrEqual(400)
      expect(reserveSpy, String(provider)).not.toHaveBeenCalled()
    }
    await app.close()
  })
})

// ---------------------------------------------------------------------------
// Gemini Omni: a video edit renders the stretch of its source clip that it
// edits, whatever length the request names. So the clip is measured before
// anything is held, the free-credit limit is asked about those seconds, and a
// trim that starts where the clip has ended is refused.
// ---------------------------------------------------------------------------
describe("Gemini Omni: a video edit is judged on the stretch of its clip that it edits", () => {
  /** Each model at the one size free credits may run it at. */
  const MODELS = [["gemini-omni-video", "720p"], ["gemini-omni-flash", "720p"], ["gemini-omni-flash-1-2", "360p"]] as const
  const LANES = ["generate-video", "text-to-video"] as const
  const CLIP = refUrl(1)
  const UNREADABLE = "https://r2.example.com/fail.mp4"

  /** The credit check of an account on free credits: its video limits, and nothing else. */
  const onFreeCredits = async () => {
    const { freeVideoRefusal, FREE_VIDEO_LIMITS_DEFAULTS } = await import("../../ee/billing/free-video-limits.js")
    checkSpy.mockImplementation((async (...args: unknown[]) => {
      const { video } = args.at(-1) as { video?: Parameters<typeof freeVideoRefusal>[0] }
      const refusal = video ? freeVideoRefusal(video, FREE_VIDEO_LIMITS_DEFAULTS) : null
      return refusal ? { allowed: false, error: refusal.error, code: "free_video_limit", watermark: false } : { allowed: true, watermark: false }
    }) as never)
  }
  const run = async (which: (typeof LANES)[number], body: Record<string, unknown>) => {
    const app = await buildApp(which)
    const res = await app.inject({ method: "POST", url: `/v1/${which}`, payload: { prompt: "make it snow", referenceVideoUrls: [CLIP], ...body } })
    await app.close()
    return res
  }
  const nothingHeld = () => {
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    expect(fakeJobUpsert).not.toHaveBeenCalled()
  }

  beforeEach(onFreeCredits)
  afterEach(() => { checkSpy.mockImplementation(() => Promise.resolve({ allowed: true, watermark: false })) })

  describe.each(MODELS)("%s", (provider, resolution) => {
    it.each(LANES)("/v1/%s: a 10 s clip is over the 4 s of free credits, whatever length is asked, and the clip is read once", async (which) => {
      durationByUrl.set(CLIP, 10)
      const res = await run(which, { provider, resolution, duration: 4 })
      expect(res.statusCode).toBe(402)
      expect(res.json().error).toMatchObject({ code: "free_video_limit", message: expect.stringContaining("at most 4 seconds") })
      expect(probeSpy).toHaveBeenCalledTimes(1)
      nothingHeld()
    })

    it.each(LANES)("/v1/%s: a clip of 4 s or less runs, whatever length is asked", async (which) => {
      durationByUrl.set(CLIP, 3.4)
      for (const duration of [4, 10, undefined]) {
        expect((await run(which, { provider, resolution, duration })).statusCode, String(duration)).toBe(200)
      }
    })

    it.each(LANES)("/v1/%s: a clip that cannot be read is held at the longest stretch the model edits, so it is refused", async (which) => {
      expect((await run(which, { provider, resolution, duration: 4, referenceVideoUrls: [UNREADABLE] })).statusCode).toBe(402)
      nothingHeld()
    })

    it.each(LANES)("/v1/%s: a run with no source clip is judged on the length it asks for", async (which) => {
      const imageUrl = which === "generate-video" ? "https://r2.example.com/start.png" : undefined
      expect((await run(which, { provider, resolution, duration: 4, referenceVideoUrls: undefined, imageUrl })).statusCode).toBe(200)
      expect((await run(which, { provider, resolution, duration: 10, referenceVideoUrls: undefined, imageUrl })).statusCode).toBe(402)
    })

    it("a trim decides the stretch on the lane that sends one", async () => {
      durationByUrl.set(CLIP, 30)
      const trimmed = (videoTrimStart: number, videoTrimEnd: number) => ({ provider, resolution, duration: 4, videoTrimStart, videoTrimEnd })
      expect((await run("generate-video", trimmed(12, 16))).statusCode).toBe(200)
      expect((await run("generate-video", trimmed(12, 17))).statusCode).toBe(402)
      expect((await run("generate-video", { ...trimmed(12, 16), referenceVideoUrls: [UNREADABLE] })).statusCode).toBe(200)
      // The text lane sends no trim: its edit takes the clip from its start.
      expect((await run("text-to-video", trimmed(12, 16))).statusCode).toBe(402)
    })

    it.each([[2, 3], [2, 2], [2.04, 2], [5, 12]])("a %s s clip trimmed from %s s leaves nothing to edit: 400 before anything is checked or held", async (clipSec, videoTrimStart) => {
      durationByUrl.set(CLIP, clipSec)
      const res = await run("generate-video", { provider, resolution, duration: 4, videoTrimStart })
      expect(res.statusCode).toBe(400)
      expect(res.json().error).toMatchObject({ code: "validation_error", message: expect.stringMatching(/trim starts at \d+ s/) })
      expect(checkSpy).not.toHaveBeenCalled()
      nothingHeld()
    })

    it("a trim that leaves something to edit runs, and so does one the platform could not check", async () => {
      durationByUrl.set(CLIP, 5)
      expect((await run("generate-video", { provider, resolution, videoTrimStart: 4 })).statusCode).toBe(200)
      expect((await run("generate-video", { provider, resolution, videoTrimStart: 9, videoTrimEnd: 12, referenceVideoUrls: [UNREADABLE] })).statusCode).toBe(200)
      durationByUrl.set(CLIP, 2)
      expect((await run("text-to-video", { provider, resolution, videoTrimStart: 9 })).statusCode).toBe(200)
    })
  })

  it("the trim is refused in every edition: it is no credit rule", async () => {
    edition.credits = false
    durationByUrl.set(CLIP, 2)
    expect((await run("generate-video", { provider: "gemini-omni-video", videoTrimStart: 3 })).statusCode).toBe(400)
    expect(fakeJobInsert).not.toHaveBeenCalled()
  })

  it("another model's trim is not judged here, and its length is the one it asks for", async () => {
    durationByUrl.set(CLIP, 2)
    expect((await run("generate-video", { provider: "seedance-2-fast", resolution: "480p", duration: 4, videoTrimStart: 3 })).statusCode).toBe(200)
    expect((await run("generate-video", { provider: "seedance-2-fast", resolution: "480p", duration: 5 })).statusCode).toBe(402)
  })
})
