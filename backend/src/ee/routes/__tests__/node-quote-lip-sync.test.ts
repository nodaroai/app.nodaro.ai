// @test-units-by-name quotes only the node type it names (lip-sync)
/**
 * POST /v1/quote on Lip Sync: priced with the chain its run route registers,
 * the quote equals what the run reserves on the same body — the audio measured
 * as the run measures it, so a model priced by its audio's length is quoted on
 * the bucket the run holds. LatentSync, charged what its run used, says its
 * reserve is the most it costs (`settles_to_actual`); a model charged its hold
 * as it is says nothing of the kind. A refusal the run gives before anything is
 * held (a retired model, a reference voice line its model cannot take) is the
 * quote's too. The real credit guard, the real route and the real pricing;
 * only the edges are stubbed (the DB, the reservation, the queue, the audio
 * download and its decode).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"
import { LIP_SYNC_PROVIDERS, VIDEO_INPUT_LIP_SYNC_PROVIDERS } from "@nodaro/shared/models"

const state = vi.hoisted(() => ({
  /** What the audio decodes to, in seconds. */
  audioSec: 25,
  /** The reference voice line check's answer. */
  refAudio: { ok: true } as { ok: true } | { ok: false; code: string; message: string },
}))

vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  downloadFile: async (_url: string, path: string) => {
    const { writeFile } = await import("node:fs/promises")
    await writeFile(path, "")
  },
  // The downloaded voice is audio only (LTX 2.5 Fast's voice is read for a picture stream).
  probeMediaStreams: async () => ({ hasVideo: false, hasAudio: true }),
}))
vi.mock("../../../providers/video/decoded-audio-length.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/decoded-audio-length.js")>()),
  measureDecodedAudio: async () => ({ overCap: false, samples: Math.round(state.audioSec * 44_100), seconds: state.audioSec }),
}))
// The portrait's header probe: counted, and answering what the file really is (an image unless a test says).
const faceProbe = vi.hoisted(() => ({
  calls: [] as string[],
  answer: { size: { width: 1024, height: 1536 }, sizeBytes: 2_000_000 } as Record<string, unknown>,
}))
vi.mock("../../../lib/image-source-probe.js", () => ({
  probeImageSource: async (url: string) => (faceProbe.calls.push(url), faceProbe.answer),
}))
vi.mock("../../../lib/lip-sync-floor-check.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/lip-sync-floor-check.js")>()),
  lipSyncFloorRefusal: async () => undefined,
}))
vi.mock("../../../lib/ref-audio-probe.js", () => ({
  sentReferenceAudioUrls: () => ["https://cdn.example.com/voice.mp3"],
  probeAndCheckRefAudio: async () => state.refAudio,
}))
vi.mock("../../../lib/config.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/config.js")>("../../../lib/config.js")
  return { ...actual, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, isCloud: () => true, hasAdmin: () => true }
})
vi.mock("../../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
vi.mock("../../../lib/app-settings.js", () => ({
  // A real markup, so the quote has to mark up exactly as the reservation does.
  getAppSettings: vi.fn(() => Promise.resolve({ cost_markup_percent: 10 })),
}))
vi.mock("../../../lib/url-validator.js", () => ({ safeUrlSchema: z.string().url() }))

const fakeProfile = {
  role: "user", tier: "standard", subscription_tier: "standard",
  subscription_credits: 100000, topup_credits: 0,
  daily_spent_credits: 0, last_daily_reset: null,
  storage_used_bytes: 0, storage_limit_bytes: 1e10,
}
const DB_PRICE = 19
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      if (table === "profiles") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: fakeProfile, error: null }) }) }) }
      }
      if (table === "jobs") {
        return {
          insert: () => ({ select: () => ({ single: () => Promise.resolve({ data: { id: "job-1" }, error: null }) }) }),
          upsert: () => ({ select: () => Promise.resolve({ data: [{ id: "job-1" }], error: null }) }),
          update: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
        }
      }
      if (table === "model_pricing") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { credit_cost: DB_PRICE, is_enabled: true, tier_restriction: null }, error: null }) }) }) }
      }
      return {}
    }),
  },
}))

const reserveSpy = vi.fn((..._args: unknown[]) => Promise.resolve({ usageLogId: "log-1", creditsReserved: 1, watermark: false }))
vi.mock("../../billing/credits.js", async () => {
  const actual = await vi.importActual<typeof import("../../billing/credits.js")>("../../billing/credits.js")
  return {
    ...actual,
    CreditsService: {
      checkStorageLimitWithProfile: () => ({ allowed: true, usedBytes: 0, limitBytes: 1e10 }),
      checkCreditsWithProfile: vi.fn(() => Promise.resolve({ allowed: true, watermark: false })),
      reserveCredits: reserveSpy,
    },
  }
})
vi.mock("../../../lib/queue.js", () => ({
  videoQueue: { add: vi.fn(() => Promise.resolve({ id: "queue-1" })) },
}))

beforeAll(async () => {
  // The routes buildApp loads, loaded outside any test's time limit (a cold load under a full-suite run took longer than 5 s).
  await Promise.all([import("../../../routes/lip-sync.js"), import("../node-quote.js")])
}, 60_000)

beforeEach(() => {
  vi.clearAllMocks()
  state.audioSec = 25
  state.refAudio = { ok: true }
})

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = "00000000-0000-4000-8000-000000000001"
  })
  const { lipSyncRoutes } = await import("../../../routes/lip-sync.js")
  const { registerNodeQuote } = await import("../node-quote.js")
  await lipSyncRoutes(app)
  registerNodeQuote(app)
  return app
}

interface Quote { identifier: string; reserve: number; warnings: { code: string }[] }

/** Quote the body, then run it; returns the quote and what the run reserved. */
async function quoteThenRun(params: Record<string, unknown>) {
  const app = await buildApp()
  const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "lip-sync", params } })
  expect(q.statusCode, q.body).toBe(200)
  const quote = (q.json() as { data: Quote }).data
  expect(reserveSpy).not.toHaveBeenCalled()
  const run = await app.inject({ method: "POST", url: "/v1/lip-sync", payload: params })
  expect(run.statusCode, run.body).toBe(200)
  expect(reserveSpy).toHaveBeenCalledTimes(1)
  const [, , identifier, , , options] = reserveSpy.mock.calls[0]! as [string, string, string, number, number, { creditOverride?: number }]
  const { getModelCreditCostFromDB } = await import("../../billing/credits.js")
  const reserved = options?.creditOverride ?? (await getModelCreditCostFromDB(identifier)).creditCost
  await app.close()
  return { quote, identifier, reserved }
}

const LATENTSYNC = { provider: "latentsync", videoUrl: "https://cdn.example.com/clip.mp4", audioUrl: "https://cdn.example.com/voice.mp3" }

describe("POST /v1/quote prices Lip Sync as its run reserves", () => {
  it.each([
    [12, "latentsync:15s"],
    [25, "latentsync:30s"],
    [30.03, "latentsync:30s"],
    [200, "latentsync:300s"],
  ] as const)("LatentSync on audio that decodes to %s s: the %s hold, the most the run costs", async (sec, id) => {
    state.audioSec = sec
    const { quote, identifier, reserved } = await quoteThenRun(LATENTSYNC)
    expect(identifier).toBe(id)
    expect(quote).toMatchObject({ identifier, reserve: reserved })
    expect(quote.warnings.map((w) => w.code)).toContain("settles_to_actual")
  })

  it("Kling AI Avatar: the whole second of the measured audio, charged as it is held (no settles_to_actual)", async () => {
    state.audioSec = 42
    const { quote, identifier, reserved } = await quoteThenRun({ provider: "kling-avatar", imageUrl: "https://cdn.example.com/face.png", audioUrl: "https://cdn.example.com/voice.mp3" })
    expect(identifier).toBe("kling-avatar:42s")
    expect(quote).toMatchObject({ identifier, reserve: reserved })
    expect(quote.warnings.map((w) => w.code)).not.toContain("settles_to_actual")
  })

  // The row the quote and the run name, and the credits that row is charged (its price here; the stand-in
  // price list above answers one figure for every row).
  it.each([
    ["volcengine-lipsync", undefined, 3, "volcengine-lipsync:3s", 66],
    ["volcengine-lipsync", undefined, 12.4, "volcengine-lipsync:13s", 286],
    ["volcengine-lipsync", undefined, 200, "volcengine-lipsync:200s", 4400],
    ["volcengine-lipsync", undefined, 420, "volcengine-lipsync:300s", 6600],
    ["infinitalk", "480p", 3, "infinitalk:480p:3s", 33],
    ["infinitalk", "480p", 42, "infinitalk:480p:15s", 132],
    ["infinitalk", "720p", 9.2, "infinitalk:720p:10s", 330],
    ["infinitalk", undefined, 6.04, "infinitalk:720p:6s", 198],
  ] as const)("%s at %s on audio that decodes to %s s: the %s row (%s credits), charged as it is held", async (provider, resolution, sec, id, credits) => {
    state.audioSec = sec
    const face = provider === "infinitalk" ? { imageUrl: "https://cdn.example.com/face.png" } : { videoUrl: "https://cdn.example.com/clip.mp4" }
    const { quote, identifier, reserved } = await quoteThenRun({ provider, ...face, audioUrl: "https://cdn.example.com/voice.mp3", ...(resolution ? { resolution } : {}), audioDurationSec: 1 })
    expect(identifier).toBe(id)
    expect(quote).toMatchObject({ identifier: id, reserve: reserved })
    const { STATIC_CREDIT_COSTS } = await import("../../billing/credits.js")
    expect(Math.ceil((STATIC_CREDIT_COSTS[id]! * 110) / 100), "charged").toBe(credits)
    expect(quote.warnings.map((w) => w.code)).not.toContain("settles_to_actual")
  })

  it("a retired model: the quote gives the run's own 400, nothing priced", async () => {
    const app = await buildApp()
    const params = { ...LATENTSYNC, provider: "wav2lip" }
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "lip-sync", params } })
    const run = await app.inject({ method: "POST", url: "/v1/lip-sync", payload: params })
    expect(q.statusCode).toBe(400)
    expect(run.statusCode).toBe(400)
    expect(q.json().error).toEqual(run.json().error)
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("a reference voice line its model cannot take: the quote and the run give the same 400, before anything is held", async () => {
    state.refAudio = { ok: false, code: "ref_audio_too_short", message: "The voice line is 1 s long; this model takes 2 to 30 seconds." }
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "lip-sync", params: LATENTSYNC } })
    const run = await app.inject({ method: "POST", url: "/v1/lip-sync", payload: LATENTSYNC })
    expect(q.statusCode).toBe(400)
    expect(run.statusCode).toBe(400)
    expect(q.json().error).toEqual({ code: "ref_audio_too_short", message: "The voice line is 1 s long; this model takes 2 to 30 seconds." })
    expect(run.json().error).toEqual(q.json().error)
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })
})

// Every model but the dubbing ones animates a portrait: with only a video it has nothing to
// animate, so its run used to be held and then fail, every time.
describe("Lip Sync needs a portrait on a model that animates one", () => {
  const VIDEO = "https://cdn.example.com/clip.mp4"
  const PORTRAIT = "https://cdn.example.com/face.png"
  const VOICE = "https://cdn.example.com/voice.mp3"
  const animates = LIP_SYNC_PROVIDERS.filter((p) => !VIDEO_INPUT_LIP_SYNC_PROVIDERS.has(p as never))
  const both = async (params: Record<string, unknown>) => {
    const app = await buildApp()
    const quote = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "lip-sync", params } })
    const run = await app.inject({ method: "POST", url: "/v1/lip-sync", payload: params })
    await app.close()
    return { quote, run }
  }

  it("covers the avatar models, the Seedance models and MiniMax H3", () => {
    expect(animates).toEqual(expect.arrayContaining([
      "kling-avatar", "kling-avatar-pro", "infinitalk", "omnihuman-1-5", "omnihuman-2-0", "longcat-avatar-1-6", "ltx-2.5-fast",
      "seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5", "seedance-2-5-flash", "minimax-h3",
    ]))
  })

  it.each(animates)("%s with only a video: the quote and the run give the same 400, and nothing is held", async (provider) => {
    const { quote, run } = await both({ provider, videoUrl: VIDEO, audioUrl: VOICE })
    expect(run.statusCode).toBe(400)
    expect(run.json().error.message).toMatch(/portrait/)
    expect(quote.statusCode).toBe(400)
    expect(quote.json().error).toEqual(run.json().error)
    expect(reserveSpy).not.toHaveBeenCalled()
  })

  it("the default model is judged like the same model named", async () => {
    const { quote, run } = await both({ videoUrl: VIDEO, audioUrl: VOICE })
    expect([quote.statusCode, run.statusCode]).toEqual([400, 400])
    expect(run.json().error).toMatchObject({ code: "lip_sync_image_required", message: "Kling Avatar Standard animates a portrait image, so a video alone is not enough: send an image (imageUrl). Nothing was charged." })
  })

  // The editor asks for this price while the picture is still being made; the run is refused as before.
  it("a request that names no face yet is still quoted on a model with one price", async () => {
    const { quote, run } = await both({ provider: "seedance-2", audioUrl: VOICE })
    expect([quote.statusCode, run.statusCode]).toEqual([200, 400])
    expect(run.json().error).toEqual({ code: "validation_error", message: "Either imageUrl or videoUrl is required" })
    expect(reserveSpy).not.toHaveBeenCalled()
  })

  it("a video beside the portrait changes nothing, and a dubbing model keeps taking what it took", async () => {
    for (const params of [
      { provider: "infinitalk", imageUrl: PORTRAIT, videoUrl: VIDEO },
      { provider: "seedance-2", imageUrl: PORTRAIT, videoUrl: VIDEO },
      { provider: "kling-avatar", imageUrl: PORTRAIT },
      { provider: "volcengine-lipsync", videoUrl: VIDEO },
      { provider: "latentsync", imageUrl: PORTRAIT },
    ]) {
      const { quote, run } = await both({ ...params, audioUrl: VOICE })
      expect([quote.statusCode, run.statusCode], JSON.stringify(params)).toEqual([200, 200])
    }
  })
})

// Decided 2026-11-27: on Seedance 2.5, 2160p and UHD mean 4K — the quote and the run read them alike.
describe("POST /v1/quote and the run read Seedance 2.5's 4K spellings as 4K", () => {
  it.each(["4k", "2160p", "UHD"])("Seedance 2.5 Lip Sync at %s: the quote and the run hold the 8 s 4K row", async (resolution) => {
    const { quote, identifier, reserved } = await quoteThenRun({ provider: "seedance-2-5", imageUrl: "https://cdn.example.com/face.png", audioUrl: "https://cdn.example.com/voice.mp3", resolution })
    expect(identifier).toBe("seedance-2-5:8s:4k")
    expect(quote).toMatchObject({ identifier, reserve: reserved })
  })
})

describe("POST /v1/quote on LTX 2.5 Fast never fetches the face (decided 2026-11-24)", () => {
  it("a quote with a video as the face returns the voice's price, and the face is never fetched", async () => {
    faceProbe.calls = []
    faceProbe.answer = { fetched: true, head: Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(20)]) }
    try {
      state.audioSec = 3.5
      const app = await buildApp()
      const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "lip-sync", params: { provider: "ltx-2.5-fast", imageUrl: "https://cdn.example.com/clip.mp4", audioUrl: "https://cdn.example.com/voice.mp3", resolution: "720p" } } })
      expect(q.statusCode, q.body).toBe(200)
      expect((q.json() as { data: Quote }).data.identifier).toBe("ltx-2.5-fast:4s:720p")
      expect(faceProbe.calls).toEqual([])
    } finally {
      faceProbe.answer = { size: { width: 1024, height: 1536 }, sizeBytes: 2_000_000 }
    }
  })
})
