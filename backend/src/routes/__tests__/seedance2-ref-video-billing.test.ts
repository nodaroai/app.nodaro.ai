import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"

// ---------------------------------------------------------------------------
// Seedance 2 reference-video billing (Task A2).
//
// KIE bills a Seedance 2 "with video input" run by `unit × (input_video + output)`
// but the seeded `-ref` composites only encode the per-8s OUTPUT rate, so the
// route used to reserve output-only. `commit_credits` can only refund (never
// up-charge), so the route's `computeCredits` hook must ffprobe the reference
// videos and reserve the FULL (input + output) base up front.
//
// This test pins: seedance-2 + referenceVideoUrls + probe→5s @ 8s/720p must
// reserve BASE 82 (= ceil(6.25 × (5 + 8))), NOT the output-only 50
// (`seedance-2:8s:720p-ref`). A request WITHOUT reference videos must skip the
// scaling branch entirely (never calls seedance2RefVideoBaseCredits) and fall
// back to the normal duration/resolution identifier.
//
// Mirrors generate-video-pricing.test.ts: markup is mocked to 0% so the
// `creditOverride` passed to reserveCredits == the BASE credits computed by the
// hook; STATIC_CREDIT_COSTS is the real (un-mocked) table (model_pricing DB
// lookup is mocked to MISS) so the asserted numbers track the seeded reality.
// ---------------------------------------------------------------------------

vi.mock("../../lib/config.js", () => ({
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  isCloud: () => true,
  hasAdmin: () => true,
  // Flag off: the voiced add-on reads the flat dialogue row, as today.
  speechLengthPricingEnabled: () => false,
}))

vi.mock("../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
const appSettings = vi.hoisted(() => ({ value: { cost_markup_percent: 0 } as Record<string, unknown> }))
vi.mock("../../lib/app-settings.js", () => ({
  getAppSettings: vi.fn(() => Promise.resolve(appSettings.value)),
}))
vi.mock("../../lib/url-validator.js", () => ({
  safeUrlSchema: z.string().url(),
}))

// ffprobe is stubbed to a fixed 5s per reference video.
const probeSpy = vi.fn(() => Promise.resolve(5))
vi.mock("../../providers/video/ffmpeg-utils.js", () => ({
  probeMediaDuration: probeSpy,
}))

const fakeProfile = {
  role: "user", tier: "standard", subscription_tier: "standard",
  subscription_credits: 10000, topup_credits: 0,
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

// Keep STATIC_CREDIT_COSTS / getModelCreditBaseCost / PriceNotConfiguredError real;
// only swap the CreditsService methods so we can capture the reserved override.
vi.mock("../../ee/billing/credits.js", async () => {
  const actual = await vi.importActual<typeof import("../../ee/billing/credits.js")>("../../ee/billing/credits.js")
  return {
    ...actual,
    CreditsService: {
      checkStorageLimitWithProfile: () => ({ allowed: true, usedBytes: 0, limitBytes: 1e10 }),
      checkCreditsWithProfile: vi.fn(() => Promise.resolve({ allowed: true, watermark: false })),
      reserveCredits: reserveSpy,
    },
  }
})

// Spy on the route's ref-video entry point (the function the `computeCredits`
// hook actually calls — it probes through the core helper and prices from the
// durations, so the probe can ride the job) so the "no reference videos"
// control can prove the scaling branch is NOT taken. Keep the real
// implementation for the math (the real per-second scaling).
const refCreditsSpy = vi.fn()
vi.mock("../../ee/billing/seedance2-ref-video-credits.js", async () => {
  const actual = await vi.importActual<typeof import("../../ee/billing/seedance2-ref-video-credits.js")>("../../ee/billing/seedance2-ref-video-credits.js")
  return {
    ...actual,
    seedance2RefVideoBaseCreditsFromDurations: (args: Parameters<typeof actual.seedance2RefVideoBaseCreditsFromDurations>[0]) => {
      refCreditsSpy(args)
      return actual.seedance2RefVideoBaseCreditsFromDurations(args)
    },
  }
})

vi.mock("../../lib/queue.js", () => ({
  videoQueue: { add: vi.fn(() => Promise.resolve({ id: "queue-1" })) },
}))

beforeEach(() => { vi.clearAllMocks() })

async function buildGenerateVideoApp(): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    ;(req as any).userId = "u-1"
    ;(req as any).isAppRun = false
  })
  const { generateVideoRoutes } = await import("../generate-video.js")
  await generateVideoRoutes(app)
  return app
}

async function buildTextToVideoApp(): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    ;(req as any).userId = "u-1"
    ;(req as any).isAppRun = false
  })
  const { textToVideoRoutes } = await import("../text-to-video.js")
  await textToVideoRoutes(app)
  return app
}

describe("/v1/generate-video Seedance 2 reference-video billing", () => {
  it("reserves unit×(input+output) BASE = 82 for a 5s ref video @ 8s/720p (not the output-only 50)", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
      },
    })
    expect(res.statusCode).toBe(200)
    // perSecBase = STATIC["seedance-2:8s:720p-ref"]/8 = 50/8 = 6.25
    // total = ceil(6.25 × (5 + 8)) = ceil(81.25) = 82  (NOT the output-only 50)
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: 813 }),
    )
    expect(probeSpy).toHaveBeenCalledTimes(1)
    expect(probeSpy).toHaveBeenCalledWith("https://r2.example.com/ref.mp4")
    expect(refCreditsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "seedance-2",
        resolution: "720p",
        outputDurationSec: 8,
        durationsSec: [5],
      }),
    )
    // The probe RIDES THE JOB — on the row for the reconcile cron and on the
    // queue payload for the worker — so the settlement prices the input side
    // from the very numbers the reservation read, without probing again.
    expect(fakeJobInsert).toHaveBeenCalledWith(
      expect.objectContaining({ input_data: expect.objectContaining({ refVideoDurationsSec: [5] }) }),
    )
    const { videoQueue } = await import("../../lib/queue.js")
    expect(videoQueue.add).toHaveBeenCalledWith("image-to-video", expect.objectContaining({ refVideoDurationsSec: [5] }))
    await app.close()
  })

  it("an omitted duration reserves the provider's own 8s render, not a literal 5 (seedance-2-5, #1397)", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
      },
    })
    expect(res.statusCode).toBe(200)
    // perSec = 760/8 = 95; 5s clip in + the 8s KIE renders when duration is
    // omitted = ceil(95 × 13) = 1235 — priced under the 8s -ref identifier.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", "seedance-2-5:8s:720p-ref", 0, 0,
      expect.objectContaining({ creditOverride: 1235 }),
    )
    expect(refCreditsSpy).toHaveBeenCalledWith(expect.objectContaining({ outputDurationSec: 8, durationsSec: [5] }))
    await app.close()
  })

  it("the loop-trim add-on stacks on the reference-video base (ceil(6.25 × 13) + 30 = 843)", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
        loopTrim: { enabled: true, framesToTest: 16, quality: "precise" },
      },
    })
    expect(res.statusCode).toBe(200)
    // 813 (input + output) + 10 × (ceil(8/5) + ceil(16/24)) = 813 + 30.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: 843 }),
    )
    await app.close()
  })

  it("a run the handler sends down the voiced-video lane (dialogue on a Seedance model) reserves the reference-video worst case PLUS the audio add-on (#1396)", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
        characterVoices: [{ voiceId: "Rachel", speaker: "Maya" }],
        dialogue: [{ speaker: "Maya", line: "Hello there." }],
      },
    })
    expect(res.statusCode).toBe(200)
    // The voiced lane forwards the reference video like any other run, so the
    // reservation is the same unit×(input+output) worst case — ceil(95 × (5 +
    // 8)) = 1235 — plus the dialogue add-on (elevenlabs-dialogue = 25).
    const { STATIC_CREDIT_COSTS } = await import("../../ee/billing/credits.js")
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", "seedance-2-5:8s:720p-ref", 0, 0,
      expect.objectContaining({ creditOverride: 1235 + STATIC_CREDIT_COSTS["elevenlabs-dialogue"]! }),
    )
    expect(refCreditsSpy).toHaveBeenCalledWith(expect.objectContaining({ provider: "seedance-2-5", outputDurationSec: 8, durationsSec: [5] }))
    // …and the voiced job carries the references and the probe for the worker.
    const { videoQueue } = await import("../../lib/queue.js")
    expect(videoQueue.add).toHaveBeenCalledWith(
      "voiced-video",
      expect.objectContaining({ referenceVideoUrls: ["https://r2.example.com/ref.mp4"], refVideoDurationsSec: [5] }),
    )
    await app.close()
  })

  it("a voiced cast whose voices are all on v4 reserves the v4 dialogue add-on and forwards the model to the worker", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
        characterVoices: [
          { voiceId: "Rachel", speaker: "Maya", ttsProvider: "elevenlabs-v4" },
          { voiceId: "George", speaker: "Ben", ttsProvider: "elevenlabs-v4" },
        ],
        dialogue: [{ speaker: "Maya", line: "Hello there." }, { speaker: "Ben", line: "Hi." }],
      },
    })
    expect(res.statusCode).toBe(200)
    const { STATIC_CREDIT_COSTS } = await import("../../ee/billing/credits.js")
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", "seedance-2-5:8s:720p-ref", 0, 0,
      expect.objectContaining({ creditOverride: 1235 + STATIC_CREDIT_COSTS["elevenlabs-dialogue-v4"]! }),
    )
    const { videoQueue } = await import("../../lib/queue.js")
    expect(videoQueue.add).toHaveBeenCalledWith(
      "voiced-video",
      expect.objectContaining({ dialogueProvider: "elevenlabs-dialogue-v4", voicedAudioAddon: STATIC_CREDIT_COSTS["elevenlabs-dialogue-v4"] }),
    )
    await app.close()
  })

  it("a voiced cast with one voice still forwards v3 dialogue as its model (a single voice renders on its own speech model)", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        imageUrl: "https://r2.example.com/img.png",
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        characterVoices: [{ voiceId: "Rachel", speaker: "Maya" }],
        dialogue: [{ speaker: "Maya", line: "Hello there." }],
      },
    })
    expect(res.statusCode).toBe(200)
    const { videoQueue } = await import("../../lib/queue.js")
    expect(videoQueue.add).toHaveBeenCalledWith("voiced-video", expect.objectContaining({ dialogueProvider: "elevenlabs-dialogue" }))
    await app.close()
  })

  it("falls back to the normal identifier (no scaling) when there are no reference videos", async () => {
    const app = await buildGenerateVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/generate-video",
      payload: {
        imageUrl: "https://r2.example.com/img.png",
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
      },
    })
    expect(res.statusCode).toBe(200)
    // No ref videos → hasVideoRef=false → identifier "seedance-2:8s:720p" → STATIC 820.
    // The scaling branch must NOT run, and ffprobe must NOT be called.
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: 820 }),
    )
    expect(refCreditsSpy).not.toHaveBeenCalled()
    expect(probeSpy).not.toHaveBeenCalled()
    await app.close()
  })
})

describe("/v1/text-to-video Seedance 2 reference-video billing", () => {
  it("reserves unit×(input+output) BASE = 82 for a 5s ref video @ 8s/720p", async () => {
    const app = await buildTextToVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat",
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: 813 }),
    )
    expect(refCreditsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "seedance-2",
        resolution: "720p",
        outputDurationSec: 8,
        durationsSec: [5],
      }),
    )
    // The probe rides the job on this lane too.
    expect(fakeJobInsert).toHaveBeenCalledWith(
      expect.objectContaining({ input_data: expect.objectContaining({ refVideoDurationsSec: [5] }) }),
    )
    const { videoQueue } = await import("../../lib/queue.js")
    expect(videoQueue.add).toHaveBeenCalledWith("text-to-video", expect.objectContaining({ refVideoDurationsSec: [5] }))
    await app.close()
  })

  // Production 2026-10-26 (a Video Remake preview's child): seedance-2-5,
  // 720p, Auto, one 4.1 s clip. It held 4.1 + 30 s and delivered ≈ 4.1 s.
  // The hold is now the clip rounded up plus a second — and the quote
  // endpoint's figure is that very reservation.
  it("an Auto edit of a 4.1 s clip @720p holds 4.1 + 6 s — exactly what the quote says", async () => {
    probeSpy.mockImplementation(() => Promise.resolve(4.1))
    try {
      const app = await buildTextToVideoApp()
      const res = await app.inject({
        method: "POST",
        url: "/v1/text-to-video",
        payload: {
          prompt: "edit @video_1 as follows: make it black and white",
          provider: "seedance-2-5",
          resolution: "720p",
          duration: -1,
          aspectRatio: "adaptive",
          referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
        },
      })
      expect(res.statusCode).toBe(200)
      const { seedance2RefVideoChargedQuote } = await import("../../ee/billing/seedance2-ref-video-quote.js")
      const quote = await seedance2RefVideoChargedQuote({ provider: "seedance-2-5", resolution: "720p", duration: -1, durationsSec: [4.1], unknownClips: 0, referenceTaskType: undefined })
      // 0% markup here: ceil(95 × (4.1 + 6)) = 960 (was ceil(95 × 34.1) = 3240).
      expect(quote.credits).toBe(960)
      expect(reserveSpy).toHaveBeenCalledWith(
        "u-1", "job-1", "seedance-2-5:30s:720p-ref", 0, 0,
        expect.objectContaining({ creditOverride: quote.credits }),
      )
      expect(refCreditsSpy).toHaveBeenCalledWith(expect.objectContaining({ requestedDuration: -1, durationsSec: [4.1] }))
      // The balance check reads the same amount — a user who can afford the
      // new hold is not refused at the identifier's 30 s row.
      const { CreditsService } = await import("../../ee/billing/credits.js")
      expect(CreditsService.checkCreditsWithProfile).toHaveBeenCalledWith(
        "u-1", expect.anything(), "seedance-2-5:30s:720p-ref", false, quote.credits, expect.anything(),
      )
      await app.close()
    } finally {
      probeSpy.mockImplementation(() => Promise.resolve(5))
    }
  })

  // The plugin seam (`tk.http.quoteSeedanceRefVideo`) quotes a clip it has
  // measured but not uploaded yet, through `seedance2RefVideoChargedHoldQuote`
  // (pinned to the toolkit member in toolkit-seedance-ref-quote.test.ts): it
  // must name what this route reserves.
  it("the plugin seam's quote holds exactly what the route reserves: 4.1 s @720p Auto at 10% markup = 1056, expected 857", async () => {
    probeSpy.mockImplementation(() => Promise.resolve(4.1))
    appSettings.value = { cost_markup_percent: 10 }
    try {
      const app = await buildTextToVideoApp()
      const res = await app.inject({
        method: "POST",
        url: "/v1/text-to-video",
        payload: {
          prompt: "edit @video_1 as follows: make it black and white",
          provider: "seedance-2-5",
          resolution: "720p",
          duration: -1,
          aspectRatio: "adaptive",
          referenceVideoUrls: ["https://r2.example.com/ref.mp4"],
        },
      })
      expect(res.statusCode).toBe(200)
      const reserved = (reserveSpy.mock.calls[0] as unknown[] | undefined)?.[5] as { creditOverride?: number } | undefined
      expect(reserved?.creditOverride).toBe(1056)

      const { seedance2RefVideoChargedHoldQuote } = await import("../../ee/billing/seedance2-ref-video-quote.js")
      const seam = await seedance2RefVideoChargedHoldQuote({ provider: "seedance-2-5", resolution: "720p", duration: -1, durationsSec: [4.1] })
      // expected: ceil(95 × (4.1 + 4.1)) = 779 base, 857 charged.
      expect(seam).toEqual({ hold: reserved?.creditOverride, expected: 857 })
      await app.close()
    } finally {
      probeSpy.mockImplementation(() => Promise.resolve(5))
      appSettings.value = { cost_markup_percent: 0 }
    }
  })

  it("falls back to the normal base identifier when there are no reference videos", async () => {
    const app = await buildTextToVideoApp()
    const res = await app.inject({
      method: "POST",
      url: "/v1/text-to-video",
      payload: {
        prompt: "a cat",
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
      },
    })
    expect(res.statusCode).toBe(200)
    // identifier "seedance-2:8s:720p" → STATIC 820 (no -ref scaling).
    expect(reserveSpy).toHaveBeenCalledWith(
      "u-1", "job-1", expect.any(String), 0, 0,
      expect.objectContaining({ creditOverride: 820 }),
    )
    expect(refCreditsSpy).not.toHaveBeenCalled()
    expect(probeSpy).not.toHaveBeenCalled()
    await app.close()
  })
})

// A request that names no model runs Seedance 2 Fast for 4 s at 720p, and pays
// for its reference videos as the same request naming all three.
describe("a request that names no model, with a reference video (both video routes)", () => {
  const routes = [
    { url: "/v1/generate-video", build: buildGenerateVideoApp, queued: "image-to-video" },
    { url: "/v1/text-to-video", build: buildTextToVideoApp, queued: "text-to-video" },
  ] as const
  const unnamed = { prompt: "a cat", referenceVideoUrls: ["https://r2.example.com/ref.mp4"] }
  const named = { ...unnamed, provider: "seedance-2-fast", duration: 4, resolution: "720p" }

  async function run(route: (typeof routes)[number], payload: Record<string, unknown>) {
    vi.clearAllMocks()
    const app = await route.build()
    const res = await app.inject({ method: "POST", url: route.url, payload })
    expect(res.statusCode, res.body).toBe(200)
    const [, , identifier, , , options] = reserveSpy.mock.calls[0] as unknown as [string, string, string, number, number, { creditOverride?: number }]
    const { videoQueue } = await import("../../lib/queue.js")
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls[0] as unknown as [string, Record<string, unknown>]
    await app.close()
    return { identifier, held: options?.creditOverride, name, queued }
  }

  /** What one 5 s clip is held at: the per-second rate of the 8 s `-ref` row, times
   *  the clip and the longest the run can come back (the clip's 5 s, over its own 4). */
  async function heldWithOneClip(): Promise<number> {
    const { STATIC_CREDIT_COSTS } = await import("../../ee/billing/credits.js")
    const held = Math.ceil((STATIC_CREDIT_COSTS["seedance-2-fast:8s:720p-ref"]! / 8) * (5 + 5))
    // More than the row alone, which prices the run's own 4 s and no clip.
    expect(held).toBeGreaterThan(STATIC_CREDIT_COSTS["seedance-2-fast:4s:720p-ref"]!)
    return held
  }

  it.each(routes)("$url: one 5 s clip is held for its own seconds too, not for the row of a 4 s run", async (route) => {
    const run4s = await run(route, unnamed)
    expect(run4s).toMatchObject({ identifier: "seedance-2-fast:4s:720p-ref", held: await heldWithOneClip(), name: route.queued })
    expect(refCreditsSpy).toHaveBeenCalledWith(expect.objectContaining({ provider: "seedance-2-fast", resolution: "720p", outputDurationSec: 4, requestedDuration: 4, durationsSec: [5] }))
    // What is sent is the run that was priced, with the probe the settlement reads.
    expect(run4s.queued).toMatchObject({ provider: "seedance-2-fast", duration: 4, resolution: "720p", refVideoDurationsSec: [5] })
    expect(await run(route, named)).toMatchObject({ identifier: run4s.identifier, held: run4s.held })
  })

  it("a loop trim is held for the 4 s the run renders, as the worker settles it", async () => {
    const loopTrim = { enabled: true, framesToTest: 16, quality: "precise" }
    // 10 × (ceil(4/5) + ceil(16/24)) = 20: sized on the model's own 8 s it would be 30.
    const held = await heldWithOneClip() + 20
    expect((await run(routes[0], { ...unnamed, loopTrim })).held).toBe(held)
    expect((await run(routes[0], { ...named, loopTrim })).held).toBe(held)
  })
})

// A request that DECLARES `reference` with an automatic length: Seedance runs a
// reference at a length it picks (4 to 30 s on 2.5), not its clip's, so the run
// is reserved at the worst case — the model's longest output — rather than the
// edit hold (the longest clip + 1 s). Every other request reserves as before.
describe("a declared reference with an automatic length (both video routes)", () => {
  const CLIP = "https://r2.example.com/ref.mp4"
  const routes = [
    { url: "/v1/text-to-video", build: buildTextToVideoApp, queued: "text-to-video" },
    { url: "/v1/generate-video", build: buildGenerateVideoApp, queued: "image-to-video" },
  ] as const

  /** What one request reserved (the identifier, the override), recorded and queued. */
  async function runOnce(route: (typeof routes)[number], payload: Record<string, unknown>) {
    vi.clearAllMocks()
    const app = await route.build()
    const res = await app.inject({ method: "POST", url: route.url, payload })
    expect(res.statusCode, res.body).toBe(200)
    const [, , identifier, , , options] = reserveSpy.mock.calls[0] as unknown as [string, string, string, number, number, { creditOverride?: number }]
    const inputData = (fakeJobInsert.mock.calls[0] as unknown as [{ input_data: Record<string, unknown> }])[0].input_data
    const { videoQueue } = await import("../../lib/queue.js")
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls[0] as unknown as [string, Record<string, unknown>]
    await app.close()
    return { reserve: { identifier, creditOverride: options?.creditOverride }, inputData, name, queued }
  }

  const auto = { prompt: "a cat in the style of {video:1}", provider: "seedance-2-5", resolution: "720p", duration: -1, referenceVideoUrls: [CLIP] }

  it.each(routes)("$url: one 5 s clip at 720p reserves the worst case, ceil(95 × (5 + 30)) = 3325 — not the edit's 1045", async (route) => {
    const { reserve, inputData, name, queued } = await runOnce(route, { ...auto, referenceTaskType: "reference" })
    const { seedance2RefVideoBaseCreditsFromDurations: reservation } = await vi.importActual<typeof import("../../ee/billing/seedance2-ref-video-credits.js")>("../../ee/billing/seedance2-ref-video-credits.js")
    const worst = reservation({ provider: "seedance-2-5", resolution: "720p", outputDurationSec: 30, requestedDuration: -1, referenceTaskType: "reference", durationsSec: [5] })
    expect(worst).toBe(3325)
    expect(reserve).toStrictEqual({ identifier: "seedance-2-5:30s:720p-ref", creditOverride: worst })
    expect(refCreditsSpy).toHaveBeenCalledWith(expect.objectContaining({ requestedDuration: -1, referenceTaskType: "reference", durationsSec: [5] }))
    // The settlement reads the type off the job: recorded and queued.
    expect(inputData).toMatchObject({ referenceTaskType: "reference", duration: -1, refVideoDurationsSec: [5] })
    expect(name).toBe(route.queued)
    expect(queued).toMatchObject({ referenceTaskType: "reference", duration: -1, refVideoDurationsSec: [5] })
  })

  it.each(routes)("$url: two clips reserve the longest output and both clips as input", async (route) => {
    probeSpy.mockImplementation(((url: string) => Promise.resolve(url === CLIP ? 5 : 12)) as never)
    try {
      const { reserve } = await runOnce(route, { ...auto, referenceVideoUrls: [CLIP, "https://r2.example.com/long.mp4"], referenceTaskType: "reference" })
      expect(reserve.creditOverride).toBe(Math.ceil((760 / 8) * (5 + 12 + 30)))
    } finally {
      probeSpy.mockImplementation(() => Promise.resolve(5))
    }
  })

  /** The same body without the field: what it reserved, recorded and queued before this rule. */
  async function expectUndeclared(route: (typeof routes)[number], body: Record<string, unknown>, referenceTaskType: string) {
    const declared = await runOnce(route, { ...body, referenceTaskType })
    const plain = await runOnce(route, body)
    expect(declared.reserve).toStrictEqual(plain.reserve)
    return { declared, plain }
  }

  it.each(routes)("$url: a model that does not take the type reserves exactly as undeclared", async (route) => {
    await expectUndeclared(route, { ...auto, provider: "seedance-2" }, "reference")
  })

  it.each(routes)("$url: a draft declares, records, queues and reserves as the same body at 480p without Draft", async (route) => {
    for (const [referenceTaskType, extra] of [["reference", {}], ["edit", { aspectRatio: "adaptive" }], ["extend", { duration: 8, aspectRatio: "adaptive" }]] as const) {
      const draft = await runOnce(route, { ...auto, ...extra, draft: true, referenceTaskType })
      const plain = await runOnce(route, { ...auto, ...extra, resolution: "480p", referenceTaskType })
      expect(draft.reserve, referenceTaskType).toStrictEqual(plain.reserve)
      expect(draft.inputData, referenceTaskType).toMatchObject({ referenceTaskType, draft: true, resolution: "480p" })
      expect(draft.queued, referenceTaskType).toMatchObject({ referenceTaskType, draft: true, resolution: "480p" })
    }
    // A declared reference at an automatic length is held at the worst case, not the undeclared edit's hold.
    const declared = await runOnce(route, { ...auto, draft: true, referenceTaskType: "reference" })
    const undeclared = await runOnce(route, { ...auto, draft: true })
    expect(declared.reserve.creditOverride).toBeGreaterThan(undeclared.reserve.creditOverride!)
  })

  it.each(routes)("$url: edit + Auto, extend, a fixed-length reference and auto reserve exactly as undeclared", async (route) => {
    // edit: the clip is 5 s (inside 4–30), so it is declared and runs at the edit shape — the same hold.
    const edit = await expectUndeclared(route, { ...auto, aspectRatio: "adaptive" }, "edit")
    expect(edit.declared.queued).toMatchObject({ referenceTaskType: "edit" })
    expect(edit.declared.reserve.creditOverride).toBe(Math.ceil((760 / 8) * (5 + 6)))
    // extend at a set length, and a reference at a set length: the longer of the length and the clip.
    const extend = await expectUndeclared(route, { ...auto, duration: 8, aspectRatio: "adaptive" }, "extend")
    expect(extend.declared.queued).toMatchObject({ referenceTaskType: "extend" })
    const fixed = await expectUndeclared(route, { ...auto, duration: 8 }, "reference")
    expect(fixed.declared.reserve.creditOverride).toBe(Math.ceil((760 / 8) * (5 + 8)))
    const none = await expectUndeclared(route, auto, "auto")
    expect(none.declared.queued).not.toHaveProperty("referenceTaskType")
    expect(none.declared.reserve.creditOverride).toBe(1045)
  })
})
