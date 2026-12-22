// @test-units-by-name prices only the video run routes it names (generate-video, video-to-video), on a test-only model served only by a route and on Seedance 2.6 Flash
/**
 * `POST /v1/quote` for a model served only by a route (lib/route-only-gate.ts):
 * a run its route request cannot carry is refused by the quote with the very
 * refusal the run's hold gives — the same status and body — and nothing is
 * held. A run its route carries is quoted as before.
 *
 * The real routes, the real credit guard and the real pricing; only the edges
 * are stubbed (the DB, the reservation RPC, the queue). The fixture video
 * model is given native speech and a place on Generate Video's model list, as
 * a shipped model served only by a route would have them: a voiced run of it
 * is then held under `voiced-video`, which such a model runs only when it
 * takes its dialogue track as audio.
 *
 * Seedance 2.6 Flash's edit, sent to Video to Video, runs as the reference
 * lane's `text-to-video` job: the quote asks the gate under that job type, so
 * it takes the edit the run takes and states the price the run holds.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"

await vi.hoisted(async () => {
  const { installRouteOnlyFixtures, ROUTE_ONLY_FIXTURE_VIDEO } = await import("../../../__tests__/helpers/route-only-fixture.js")
  await installRouteOnlyFixtures()
  const models = await import("@nodaro/shared/models")
  ;(models.VIDEO_GEN_PROVIDERS as unknown as string[]).push(ROUTE_ONLY_FIXTURE_VIDEO)
  // Native speech behind its sound toggle, on by default (its audio is in its price).
  models.VIDEO_AUDIO_CAPABILITY[ROUTE_ONLY_FIXTURE_VIDEO] = { mode: "native_speech", field: "sound", defaultOn: true }
})

vi.mock("../../../lib/config.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/config.js")>("../../../lib/config.js")
  return { ...actual, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, isCloud: () => true, hasAdmin: () => true }
})
vi.mock("../../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
// A real markup, so a quote has to mark up exactly as the reservation does.
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: vi.fn(() => Promise.resolve({ cost_markup_percent: 10 })) }))
vi.mock("../../../lib/url-validator.js", () => ({ safeUrlSchema: z.string().url() }))
// The model is offered here (a route serves it); every other door is the real one.
vi.mock("../../../lib/surface-deny.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/surface-deny.js")>("../../../lib/surface-deny.js")
  return { ...actual, isModelDenied: () => false }
})

// The length every clip measures (the reference lane's probe of the clip to edit).
const probe = vi.hoisted(() => ({ sec: 4, probeMediaDuration: vi.fn(async (_url?: unknown): Promise<number> => 4) }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async () => {
  const actual = await vi.importActual<typeof import("../../../providers/video/ffmpeg-utils.js")>("../../../providers/video/ffmpeg-utils.js")
  return { ...actual, probeMediaDuration: probe.probeMediaDuration }
})

const fakeProfile = {
  role: "user", tier: "standard", subscription_tier: "standard",
  subscription_credits: 100000, topup_credits: 0,
  daily_spent_credits: 0, last_daily_reset: null,
  storage_used_bytes: 0, storage_limit_bytes: 1e10,
}
// The job the run route inserted last, as the hold reads it.
const insertedJob = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, deleted: 0 }))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      if (table === "profiles") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: fakeProfile, error: null }) }) }) }
      }
      if (table === "jobs") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedJob.row = row
            return { select: () => ({ single: () => Promise.resolve({ data: { id: "job-1" }, error: null }) }) }
          },
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({
                data: insertedJob.row ? { job_type: insertedJob.row.job_type ?? null, input_data: insertedJob.row.input_data ?? null } : null,
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
          delete: () => ({ eq: () => { insertedJob.deleted++; return Promise.resolve({ data: null, error: null }) } }),
        }
      }
      if (table === "model_pricing") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { credit_cost: 100, is_enabled: true, tier_restriction: null }, error: null }) }) }) }
      }
      return {}
    }),
  },
}))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn(() => Promise.resolve({ id: "queue-1" })) } }))
// The route admits nothing here: a run the gate lets through is held at its listed price.
vi.mock("../../billing/video-route-admission.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../billing/video-route-admission.js")>()
  return { ...actual, quoteRoutedVideo: vi.fn(async () => null), admitRoutedVideo: vi.fn(async () => null) }
})

const reserveSpy = vi.fn((..._args: unknown[]) => Promise.resolve({ usageLogId: "log-1", creditsReserved: 1, watermark: false }))

beforeAll(async () => {
  const { CreditsService } = await import("../../billing/credits.js")
  vi.spyOn(CreditsService, "checkStorageLimitWithProfile").mockReturnValue({ allowed: true, usedBytes: 0, limitBytes: 1e10 })
  vi.spyOn(CreditsService, "checkCreditsWithProfile").mockResolvedValue({ allowed: true, watermark: false })
  vi.spyOn(CreditsService, "reserveCredits").mockImplementation(reserveSpy)
  await Promise.all([import("../../../routes/generate-video.js"), import("../../../routes/video-to-video.js"), import("../node-quote.js")])
})

beforeEach(() => {
  vi.clearAllMocks()
  insertedJob.row = null
  insertedJob.deleted = 0
  probe.sec = 4
  probe.probeMediaDuration.mockImplementation(async () => probe.sec)
})

const apps: FastifyInstance[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close()
})

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify()
  apps.push(app)
  app.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = "00000000-0000-4000-8000-000000000001"
  })
  const { generateVideoRoutes } = await import("../../../routes/generate-video.js")
  const { videoToVideoRoutes } = await import("../../../routes/video-to-video.js")
  const { registerNodeQuote } = await import("../node-quote.js")
  await generateVideoRoutes(app)
  await videoToVideoRoutes(app)
  registerNodeQuote(app)
  return app
}

const { ROUTE_ONLY_FIXTURE_VIDEO } = await import("../../../__tests__/helpers/route-only-fixture.js")
const { ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")
const IMAGE = "https://cdn.example.com/face.png"

describe("POST /v1/quote on a model served only by a route", () => {
  it("a voiced run its route cannot carry: the quote and the run give the same 422 step_not_offered, nothing held or queued", async () => {
    const params = {
      prompt: "she greets the room", provider: ROUTE_ONLY_FIXTURE_VIDEO, imageUrl: IMAGE, duration: 5,
      dialogue: [{ speaker: "Anna", line: "Hello there." }],
      characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }],
    }
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "generate-video", params } })
    const run = await app.inject({ method: "POST", url: "/v1/generate-video", payload: params })
    expect(run.statusCode, run.body).toBe(422)
    expect(q.statusCode, q.body).toBe(422)
    expect(q.json()).toEqual(run.json())
    expect(q.json()).toMatchObject({ error: { code: "route_cannot_take_request", reason: "step_not_offered", message: ROUTE_REFUSAL_MESSAGES.step_not_offered } })
    // The run's job was held under `voiced-video`, refused at its hold and removed; nothing reserved or queued.
    expect(insertedJob.row?.job_type).toBe("voiced-video")
    expect(insertedJob.deleted).toBe(1)
    expect(reserveSpy).not.toHaveBeenCalled()
    const { videoQueue } = await import("../../../lib/queue.js")
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  // A model that takes the track as reference audio but no audio alone (Seedance 2.6 and 2.6 Flash,
  // decided 2026-12-21): a voiced run with no picture would send the track as its only reference.
  it("a voiced run with no picture, on a model whose route takes no audio alone: the quote and the run give the same 422 naming it, nothing held", async () => {
    const models = await import("@nodaro/shared/models")
    const savedAudio = models.VIDEO_AUDIO_CAPABILITY[ROUTE_ONLY_FIXTURE_VIDEO]
    const savedLimits = models.VIDEO_REF_LIMITS_BY_PROVIDER[ROUTE_ONLY_FIXTURE_VIDEO]
    models.VIDEO_AUDIO_CAPABILITY[ROUTE_ONLY_FIXTURE_VIDEO] = { mode: "audio_driven", field: "generateAudio" }
    models.VIDEO_REF_LIMITS_BY_PROVIDER[ROUTE_ONLY_FIXTURE_VIDEO] = { images: 9, videos: 3, audio: 3, ...(savedLimits ?? {}), audioNeedsVisual: true }
    try {
      // Reference audio of its own and no picture: the voiced send replaces that audio with the dialogue track.
      const voiced = {
        prompt: "she greets the room", provider: ROUTE_ONLY_FIXTURE_VIDEO, duration: 5,
        referenceAudioUrls: ["https://cdn.example.com/room-tone.mp3"],
        dialogue: [{ speaker: "Anna", line: "Hello there." }],
        characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }],
      }
      const app = await buildApp()
      const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "generate-video", params: voiced } })
      const run = await app.inject({ method: "POST", url: "/v1/generate-video", payload: voiced })
      expect(run.statusCode, run.body).toBe(422)
      expect(q.statusCode, q.body).toBe(422)
      expect(q.json()).toEqual(run.json())
      expect(q.json()).toMatchObject({ error: { code: "route_cannot_take_request", reason: "setting_not_offered", setting: "Dialogue with no picture" } })
      expect(insertedJob.row?.job_type).toBe("voiced-video")
      expect(reserveSpy).not.toHaveBeenCalled()

      // With a picture the track rides beside it: quoted and held.
      const pictured = { ...voiced, imageUrl: IMAGE }
      const q2 = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "generate-video", params: pictured } })
      expect(q2.statusCode, q2.body).toBe(200)
      const run2 = await app.inject({ method: "POST", url: "/v1/generate-video", payload: pictured })
      expect(run2.statusCode, run2.body).toBe(200)
      expect(reserveSpy).toHaveBeenCalledTimes(1)
    } finally {
      if (savedAudio) models.VIDEO_AUDIO_CAPABILITY[ROUTE_ONLY_FIXTURE_VIDEO] = savedAudio
      else delete models.VIDEO_AUDIO_CAPABILITY[ROUTE_ONLY_FIXTURE_VIDEO]
      if (savedLimits) models.VIDEO_REF_LIMITS_BY_PROVIDER[ROUTE_ONLY_FIXTURE_VIDEO] = savedLimits
      else delete models.VIDEO_REF_LIMITS_BY_PROVIDER[ROUTE_ONLY_FIXTURE_VIDEO]
    }
  })

  it("a run its route carries is quoted, and the run is held: no refusal", async () => {
    const params = { prompt: "a fox runs through snow", provider: ROUTE_ONLY_FIXTURE_VIDEO, imageUrl: IMAGE, duration: 5 }
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "generate-video", params } })
    expect(q.statusCode, q.body).toBe(200)
    expect((q.json() as { data: { identifier: string } }).data.identifier.split(":")[0]).toBe(ROUTE_ONLY_FIXTURE_VIDEO)
    const run = await app.inject({ method: "POST", url: "/v1/generate-video", payload: params })
    expect(run.statusCode, run.body).toBe(200)
    expect(reserveSpy).toHaveBeenCalledTimes(1)
  })
})

describe("Video to Video's Seedance 2.6 Flash edit (a model served only by a route)", () => {
  const CLIP = "https://cdn.example.com/source.mp4"
  const EDIT = { provider: "seedance-2-6-flash", videoUrl: CLIP, prompt: "make it black and white", resolution: "720p" }

  interface Quote { identifier: string; reserve: number; expected?: number; adjustments: { code: string; message: string }[]; warnings: { code: string }[] }

  /** Quote the edit, then run it: the quote, what the run held and the job it queued. */
  async function quoteThenRun(params: Record<string, unknown>) {
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params } })
    expect(q.statusCode, q.body).toBe(200)
    const quote = (q.json() as { data: Quote }).data
    expect(reserveSpy).not.toHaveBeenCalled()
    const run = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: params })
    expect(run.statusCode, run.body).toBe(200)
    expect(reserveSpy).toHaveBeenCalledTimes(1)
    const [, , identifier, , , options] = reserveSpy.mock.calls[0]! as [string, string, string, number, number, { creditOverride?: number }]
    const { videoQueue } = await import("../../../lib/queue.js")
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as unknown as [string, Record<string, unknown>]
    return { quote, identifier, held: options?.creditOverride, runReply: run.json() as Record<string, unknown>, name, queued }
  }

  it("a 4.0 s clip at 720p: the quote takes what the run takes and states what it holds, 227 (the clip's 4 s in and 4 s out)", async () => {
    const { quote, identifier, held, name, queued } = await quoteThenRun(EDIT)
    // The run is the reference lane's own job.
    expect(insertedJob.row?.job_type).toBe("text-to-video")
    expect(name).toBe("text-to-video")
    expect(queued).toMatchObject({ provider: "seedance-2-6-flash", referenceTaskType: "edit", duration: -1, referenceVideoUrls: [CLIP] })
    expect(quote.identifier).toBe(identifier)
    // 8 billed seconds at the 720p rate, rounded up once, marked up 10% (decided 2026-12-22).
    const { STATIC_CREDIT_COSTS } = await import("../../billing/credits.js")
    const base = Math.ceil((STATIC_CREDIT_COSTS["seedance-2-6-flash:720p-ref:per-2000s"]! * 8) / 2000)
    expect(held).toBe(Math.ceil((base * 110) / 100))
    expect(held).toBe(227)
    expect(quote.reserve).toBe(held)
    // Charged what it holds: nothing is settled down afterwards, so no lower figure is stated.
    expect(quote.expected ?? quote.reserve).toBe(held)
    expect(quote.warnings.map((w) => w.code)).not.toContain("settles_to_actual")
  })

  // The clip's own shape is what "adaptive" asks the route for: a landscape clip
  // comes back landscape and a portrait one portrait. So the edit sends
  // "adaptive" whatever ratio a caller names beside it, and no move is said.
  it.each([
    ["a landscape clip, no ratio named", 4, undefined],
    ["a landscape clip, 16:9 named", 6, "16:9"],
    ["a portrait clip, no ratio named", 9.5, undefined],
    ["a portrait clip, 9:16 named", 12, "9:16"],
  ])("%s keeps its own shape: sent \"adaptive\", never moved to 16:9 or said to be", async (_shape, sec, aspectRatio) => {
    probe.sec = sec
    const { quote, runReply, queued } = await quoteThenRun(aspectRatio ? { ...EDIT, aspectRatio } : EDIT)
    expect(queued.aspectRatio).toBe("adaptive")
    expect((insertedJob.row?.input_data as Record<string, unknown> | undefined)?.aspectRatio).toBe("adaptive")
    const said = [...quote.adjustments.map((a) => a.message), ...(((runReply.data ?? runReply) as { adjustments?: { field: string }[] }).adjustments ?? []).map((a) => a.field)]
    expect(said.join(" ")).not.toMatch(/16:9|aspectRatio/)
  })

  it("a clip shorter than an edit takes: the quote refuses it as the run does, nothing held", async () => {
    probe.sec = 2.5
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params: EDIT } })
    const run = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: EDIT })
    expect(run.statusCode, run.body).toBe(422)
    expect(q.statusCode, q.body).toBe(422)
    expect(q.json()).toEqual(run.json())
    expect(reserveSpy).not.toHaveBeenCalled()
  })
})
