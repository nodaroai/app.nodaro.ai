// @test-units-by-name prices only the video run routes it names (text-to-video, generate-video, video-to-video, video-upscale), and lists the quotable types (split-into-layers and segment-objects among them)
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type InjectOptions } from "fastify"
import { z } from "zod"

// The real credit guard, the real routes and the real pricing — only the
// edges are stubbed: the DB, the reservation RPC, the queue and ffprobe. Each
// case sends ONE body twice: to POST /v1/quote, then to the run route, and the
// quote must equal what the run reserved. No generation runs.

vi.mock("../../../lib/config.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/config.js")>("../../../lib/config.js")
  return { ...actual, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, isCloud: () => true, hasAdmin: () => true }
})
vi.mock("../../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
// The quote reads its run body through the app's own rule for a caller's body (spied, not changed).
vi.mock("../../../middleware/server-only-body-keys.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../middleware/server-only-body-keys.js")>()
  return { ...actual, callerBodyOf: vi.fn(actual.callerBodyOf) }
})
vi.mock("../../../lib/app-settings.js", () => ({
  // A real markup, so the quote has to mark up exactly as the reservation does.
  getAppSettings: vi.fn(() => Promise.resolve({ cost_markup_percent: 10 })),
}))
vi.mock("../../../lib/url-validator.js", () => ({ safeUrlSchema: z.string().url() }))
// One model this deployment does not offer, so the quote's deny is exercised.
const deniedModels = vi.hoisted(() => new Set<string>(["runway-aleph"]))
vi.mock("../../../lib/surface-deny.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/surface-deny.js")>("../../../lib/surface-deny.js")
  return { ...actual, isModelDenied: (m: string) => deniedModels.has(m) }
})

const probe = vi.hoisted(() => ({ probeMediaDuration: vi.fn(async (_url?: unknown): Promise<number> => 10) }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async () => {
  const actual = await vi.importActual<typeof import("../../../providers/video/ffmpeg-utils.js")>("../../../providers/video/ffmpeg-utils.js")
  return { ...actual, probeMediaDuration: probe.probeMediaDuration }
})

// The clip HappyHorse Edit / Wan 2.7 VideoEdit read before anything is held.
const clipRead = vi.hoisted(() => ({ sec: 10, calls: 0 }))
vi.mock("../../../lib/video-utility-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/video-utility-probe.js")>()),
  probeSoundLengthSec: vi.fn(async () => 180),
  probeClipLengthSec: vi.fn(async () => { clipRead.calls++; return clipRead.sec }),
}))

const fakeProfile = {
  role: "user", tier: "standard", subscription_tier: "standard",
  subscription_credits: 100000, topup_credits: 0,
  daily_spent_credits: 0, last_daily_reset: null,
  storage_used_bytes: 0, storage_limit_bytes: 1e10,
}
const DB_PRICE = 19
// Stored rows a case sets for the ids it names (the HappyWan ladder rows); every other id reads DB_PRICE.
const storedRows = vi.hoisted(() => new Map<string, number>())
// The job the run route inserted last, as an admission that reads it sees it (a routed model's run reads its row).
const insertedJob = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }))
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
                data: insertedJob.row ? { job_type: insertedJob.row.job_type ?? null, parent_job_id: insertedJob.row.parent_job_id ?? null, input_data: insertedJob.row.input_data ?? null } : null,
                error: null,
              }),
            }),
          }),
          upsert: () => ({ select: () => Promise.resolve({ data: [{ id: "job-1" }], error: null }) }),
          update: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
          // A job whose admission is refused is removed before anything is held.
          delete: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
        }
      }
      if (table === "model_pricing") {
        return { select: () => ({ eq: (_col: string, id: string) => ({ single: () => Promise.resolve({ data: { credit_cost: storedRows.get(id) ?? DB_PRICE, is_enabled: true, tier_restriction: null }, error: null }) }) }) }
      }
      return {}
    }),
  },
}))

const reserveSpy = vi.fn((..._args: unknown[]) => Promise.resolve({ usageLogId: "log-1", creditsReserved: 1, watermark: false }))
// A replay of the same request (the insert found the job its idempotency key already made), armed for one case.
const replay = vi.hoisted(() => ({ armed: false }))
vi.mock("../../../lib/insert-job.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/insert-job.js")>()
  return {
    ...actual,
    insertJobIdempotent: vi.fn(async (...args: Parameters<typeof actual.insertJobIdempotent>) => {
      if (replay.armed) return { row: { id: "job-0", input_data: {} }, created: false } as never
      return actual.insertJobIdempotent(...args)
    }),
  }
})
vi.mock("../../../lib/queue.js", () => ({
  videoQueue: { add: vi.fn(() => Promise.resolve({ id: "queue-1" })) },
}))
// The VEO Extend run checks its source task is not another account's (a jobs lookup this file's stub does not answer).
vi.mock("../../../lib/kie-task-ownership.js", () => ({ kieTaskOwnedByAnother: vi.fn(async () => false) }))
// A refusal by the model's selected route, armed for one case: the quote's
// consult and the run's admission both refuse; otherwise both pass through.
const routeRefusal = vi.hoisted(() => ({ armed: null as null | (() => Error) }))
vi.mock("../../billing/video-route-admission.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../billing/video-route-admission.js")>()
  return {
    ...actual,
    quoteRoutedVideo: vi.fn(async (args: Parameters<typeof actual.quoteRoutedVideo>[0]) => {
      if (routeRefusal.armed) throw routeRefusal.armed()
      return actual.quoteRoutedVideo(args)
    }),
    admitRoutedVideo: vi.fn(async (args: Parameters<typeof actual.admitRoutedVideo>[0]) => {
      if (routeRefusal.armed) throw routeRefusal.armed()
      return actual.admitRoutedVideo(args)
    }),
  }
})

// The routes are imported once, before any case: the first case's time is
// then its own work, not the module graph it would otherwise load cold (6 s
// on a loaded CI host). The hook runs under the hook limit.
beforeAll(async () => {
  // The reference-price helpers import credits while credits imports them.
  // Spreading a partial mock during that cycle can capture an undefined
  // PriceNotConfiguredError and price table. Keep the live module bindings.
  const { CreditsService } = await import("../../billing/credits.js")
  vi.spyOn(CreditsService, "checkStorageLimitWithProfile").mockReturnValue({ allowed: true, usedBytes: 0, limitBytes: 1e10 })
  vi.spyOn(CreditsService, "checkCreditsWithProfile").mockResolvedValue({ allowed: true, watermark: false })
  vi.spyOn(CreditsService, "reserveCredits").mockImplementation(reserveSpy)
  await Promise.all([
    import("../../../routes/text-to-video.js"),
    import("../../../routes/generate-video.js"),
    import("../../../routes/video-to-video.js"),
    import("../node-quote.js"),
  ])
})

beforeEach(() => { vi.clearAllMocks() })

// Vitest does not stop a test that runs past its time limit: its body carries
// on beside the next test, and a request it still sends reaches the shared
// spies after that test's clearAllMocks (a slow CI host once made one case's
// run reserve inside its neighbour's "nothing reserved yet" check). So every
// app a test builds is finished with the test: from the first moment of
// afterEach a new request on it is refused, the requests already in flight
// are awaited (until none is left), and then it is closed.
interface BuiltApp { app: FastifyInstance; inFlight: Set<Promise<unknown>>; finished: boolean }
const built: BuiltApp[] = []
afterEach(async () => {
  const apps = built.splice(0)
  for (const b of apps) b.finished = true
  for (const { app, inFlight } of apps) {
    while (inFlight.size > 0) await Promise.allSettled([...inFlight])
    await app.close()
  }
})

async function buildApp(opts: { readonly withoutRetiredHook?: boolean; readonly withExtend?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify()
  const entry: BuiltApp = { app, inFlight: new Set(), finished: false }
  built.push(entry)
  const inject = app.inject.bind(app) as (opts: InjectOptions | string) => Promise<unknown>
  app.inject = ((opts: InjectOptions | string) => {
    if (entry.finished) return Promise.reject(new Error("this test is over: its app takes no more requests"))
    const request = inject(opts)
    entry.inFlight.add(request)
    void request.finally(() => entry.inFlight.delete(request)).catch(() => {})
    return request
  }) as FastifyInstance["inject"]
  app.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = "00000000-0000-4000-8000-000000000001"
  })
  const { textToVideoRoutes } = await import("../../../routes/text-to-video.js")
  const { generateVideoRoutes } = await import("../../../routes/generate-video.js")
  const { videoToVideoRoutes } = await import("../../../routes/video-to-video.js")
  const { registerNodeQuote } = await import("../node-quote.js")
  // The app-wide hook (app.ts) a run route's body passes through: a retired video model runs as the model it became.
  const { registerRetiredVideoProviderHook } = await import("../../../middleware/retired-video-provider.js")
  if (!opts.withoutRetiredHook) registerRetiredVideoProviderHook(app)
  await (await import("../../../routes/still-to-video.js")).stillToVideoRoutes(app)
  await textToVideoRoutes(app)
  await generateVideoRoutes(app)
  await videoToVideoRoutes(app)
  if (opts.withExtend) {
    const { extendVideoRoutes } = await import("../../../routes/extend-video.js")
    await extendVideoRoutes(app)
  }
  registerNodeQuote(app)
  return app
}

/** BASE credits marked up 10%, the platform's integer rounding. */
const mk = (base: number) => Math.ceil((base * 110) / 100)

interface Quote { identifier: string; reserve: number; expected?: number; adjustments: { code: string; message: string }[]; warnings: { code: string; message: string }[] }
/** A run route's answer, as far as these cases read it. */
interface RunAnswer { jobId: string; adjustments?: { field: string; from: string; to?: string; reason: string }[]; warnings?: { code: string; message: string }[] }

/** Quote the body, then run it; returns the quote and what the run reserved. */
async function quoteThenRun(type: string, params: Record<string, unknown>) {
  const app = await buildApp()
  const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type, params } })
  expect(q.statusCode, q.body).toBe(200)
  const quote = (q.json() as { data: Quote }).data
  expect(reserveSpy).not.toHaveBeenCalled()

  const run = await app.inject({ method: "POST", url: `/v1/${type}`, payload: params })
  expect(run.statusCode, run.body).toBe(200)
  expect(reserveSpy).toHaveBeenCalledTimes(1)
  const [, , identifier, , , options] = reserveSpy.mock.calls[0]! as [string, string, string, number, number, { creditOverride?: number }]
  // Without a route override the reservation prices the identifier through
  // the same charged lookup `reserveCredits` falls back to.
  const { getModelCreditCostFromDB } = await import("../../billing/credits.js")
  const reserved = options?.creditOverride ?? (await getModelCreditCostFromDB(identifier)).creditCost
  const answer = run.json() as RunAnswer
  await app.close()
  return { quote, identifier, reserved, answer }
}

const CLIP = "https://cdn.example.com/clip.mp4"

describe("POST /v1/quote equals what the run reserves on the same body", () => {
  it("Still to Video measures the audio for both quote and reserve, ignoring client lengths", async () => {
    storedRows.set("still-to-video:minute", 1)
    const { quote, reserved } = await quoteThenRun("still-to-video", {
      imageUrl: "https://cdn.example.com/image.png", audioUrl: "https://cdn.example.com/track.mp3",
      resolution: "1080p", stillAudioSeconds: 1, duration: 1,
    })
    expect(quote.reserve).toBe(12)
    expect(reserved).toBe(12)
  })

  it("Seedance with a reference video", async () => {
    const { quote, identifier, reserved } = await quoteThenRun("text-to-video", {
      prompt: "a fox runs through snow", provider: "seedance-2-5", resolution: "480p", duration: 5,
      referenceVideoUrls: [CLIP],
    })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    // 480p -ref is 42.5 base a second: input 10s + output max(5, 10s) = 850 base.
    expect(quote.reserve).toBe(mk(850))
    // A style run is expected to render the 5s it asked for: 10 + 5 = 638 base.
    expect(quote.expected).toBe(mk(Math.ceil(42.5 * 15)))
    expect(quote.adjustments.map((a) => a.code)).toContain("ref_video_length")
    expect(quote.warnings.map((w) => w.code)).toContain("settles_to_actual")
  })

  it("MiniMax Hailuo 3 with more than 5 reference images", async () => {
    const images = Array.from({ length: 7 }, (_, i) => `https://cdn.example.com/ref-${i}.png`)
    const { quote, identifier, reserved } = await quoteThenRun("text-to-video", {
      prompt: "a product turntable", provider: "minimax-h3", referenceImageUrls: images,
    })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    expect(quote.adjustments.map((a) => a.code)).toContain("extra_reference_images")
    expect(quote.expected).toBeUndefined()
  })

  it("a Seedance edit (duration -1): reserves the worst case, expects the clip's own length", async () => {
    const { quote, identifier, reserved } = await quoteThenRun("text-to-video", {
      prompt: "edit {video:1} as follows:\nmake it black and white",
      provider: "seedance-2-5", resolution: "480p", duration: -1, aspectRatio: "adaptive",
      referenceVideoUrls: [CLIP],
    })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    // An edit renders the 10s source: input 10 + output 10.
    expect(quote.expected).toBe(mk(Math.ceil(42.5 * 20)))
    expect(quote.expected!).toBeLessThan(quote.reserve)
  })

  it("outputFormat never moves the price: a Seedance edit quotes and reserves the same with mov", async () => {
    const edit = {
      prompt: "edit {video:1} as follows:\nmake it black and white",
      provider: "seedance-2-5", resolution: "480p", duration: -1, aspectRatio: "adaptive",
      referenceVideoUrls: [CLIP],
    }
    const plain = await quoteThenRun("text-to-video", edit)
    vi.clearAllMocks()
    const mov = await quoteThenRun("text-to-video", { ...edit, outputFormat: "mov" })
    expect(mov.identifier).toBe(plain.identifier)
    expect(mov.reserved).toBe(plain.reserved)
    expect(mov.quote.reserve).toBe(plain.quote.reserve)
    expect(mov.quote.expected).toBe(plain.quote.expected)
  })

  it("a Kling 3.0 multi-shot clip: the length its shots add up to, with sound", async () => {
    for (const type of ["generate-video", "text-to-video"]) {
      vi.clearAllMocks()
      const { quote, identifier, reserved } = await quoteThenRun(type, {
        prompt: "a street at dusk", provider: "kling-3.0", duration: 4, sound: false, multiShot: true,
        shots: [{ prompt: "a door", duration: 5 }, { prompt: "a face", duration: 6 }],
        ...(type === "generate-video" ? { imageUrl: "https://cdn.example.com/image.png" } : {}),
      })
      expect([quote.identifier, identifier], type).toEqual(["kling-3.0:11s:1080p:audio", "kling-3.0:11s:1080p:audio"])
      expect(quote.reserve, type).toBe(reserved)
    }
  })

  it("a Kling 3 Omni clip: the price of a frame with reference images, or of the frame or the images alone", async () => {
    const [clip, clipWithBoth] = ["kling-3-omni:5s:720p:audio", "kling-3-omni:frame-refs:5s:720p:audio"] as const
    storedRows.set(clip, 26).set(clipWithBoth, 56)
    const frame = { imageUrl: "https://cdn.example.com/image.png" }
    const references = { referenceImageUrls: ["https://cdn.example.com/ref.png"] }
    for (const [pictures, id, base] of [[frame, clip, 26], [references, clip, 26], [{ ...frame, ...references }, clipWithBoth, 56]] as const) {
      vi.clearAllMocks()
      const { quote, identifier, reserved } = await quoteThenRun("generate-video", { prompt: "a street at dusk", provider: "kling-3-omni", duration: 5, ...pictures })
      expect([quote.identifier, identifier]).toEqual([id, id])
      expect([quote.reserve, reserved]).toEqual([mk(base), mk(base)])
    }
  })

  it("a plain text-to-video run", async () => {
    const { quote, identifier, reserved } = await quoteThenRun("text-to-video", { prompt: "a quiet street at dawn" })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    expect(probe.probeMediaDuration).not.toHaveBeenCalled()
  })

  // The run route's body passes through the app-wide rewrite; a quote's body sits under `params`
  // and gets the same rewrite, so a retired id is quoted as what it runs as, never refused.
  it.each([["veo3.1", "veo3_lite"], ["veo3", "veo3_lite"], ["seedance", "seedance-2-mini"]])(
    "a text-to-video body naming the retired %s is quoted and reserved as %s",
    async (retired, runsAs) => {
      const { quote, identifier, reserved } = await quoteThenRun("text-to-video", { prompt: "a quiet street at dawn", provider: retired })
      expect(quote.identifier).toBe(identifier)
      expect(quote.reserve).toBe(reserved)
      expect(identifier).toMatch(new RegExp(`^${runsAs.replace(/[.]/g, "\\.")}(:|$)`))
    },
  )

  // Both answers say it: the quote first among its adjustments, the run as a correction of
  // `provider` (and, on /v1/generate-video, in `warnings` too) — the same sentence.
  it.each(["text-to-video", "generate-video"])("a %s body naming veo3.1 is told it runs as VEO 3.1 Lite, in the quote and in the run's answer", async (type) => {
    const sentence = "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."
    const body = type === "generate-video"
      ? { prompt: "she turns to camera", provider: "veo3.1", imageUrl: "https://cdn.example.com/start.png", duration: 6 }
      : { prompt: "a quiet street at dawn", provider: "veo3.1" }
    const { quote, answer } = await quoteThenRun(type, body)
    expect(quote.adjustments[0]).toEqual({ code: "model_retired", message: sentence })
    expect(answer.adjustments?.[0]).toEqual({ field: "provider", from: "veo3.1", to: "veo3_lite", reason: sentence })
    expect(answer.adjustments?.filter((a) => a.field === "provider")).toHaveLength(1)
    if (type === "generate-video") {
      expect(answer.warnings?.[0]).toEqual({ code: "model_retired", message: sentence })
      expect(answer.warnings?.filter((w) => w.code === "model_retired")).toHaveLength(1)
    } else {
      expect(answer.warnings).toBeUndefined()
    }
  })

  // A replay of the same request answers the job that exists; a retired model the request
  // named is told there too (the job ran the model it became).
  it.each(["text-to-video", "generate-video"])("a replay of a %s body naming veo3.1 is told too; one naming a live model answers as before", async (type) => {
    const sentence = "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."
    const body = (provider: string) => type === "generate-video"
      ? { prompt: "she turns to camera", provider, imageUrl: "https://cdn.example.com/start.png", duration: 6 }
      : { prompt: "a quiet street at dawn", provider }
    replay.armed = true
    try {
      const app = await buildApp()
      const told = await app.inject({ method: "POST", url: `/v1/${type}`, payload: body("veo3.1") })
      expect(told.statusCode, told.body).toBe(200)
      expect(told.headers["x-dedup-hit"]).toBe("1")
      expect(told.json()).toEqual({
        jobId: "job-0",
        deduped: true,
        adjustments: [{ field: "provider", from: "veo3.1", to: "veo3_lite", reason: sentence }],
        ...(type === "generate-video" ? { warnings: [{ code: "model_retired", message: sentence }] } : {}),
      })
      const live = await app.inject({ method: "POST", url: `/v1/${type}`, payload: body("veo3_lite") })
      expect(live.body).toBe(JSON.stringify({ jobId: "job-0", deduped: true }))
    } finally {
      replay.armed = false
    }
  })

  // A model that is not retired: the run's and the quote's answers are byte for byte the
  // answers of the same app with no request rewrite at all.
  it.each(["text-to-video", "generate-video"])("a %s body naming a live model is answered byte for byte as with no rewrite", async (type) => {
    const body = type === "generate-video"
      ? { prompt: "she turns to camera", provider: "veo3_lite", imageUrl: "https://cdn.example.com/start.png", duration: 6 }
      : { prompt: "a quiet street at dawn", provider: "veo3_lite" }
    const answers = async (app: FastifyInstance) => ({
      quote: (await app.inject({ method: "POST", url: "/v1/quote", payload: { type, params: body } })).body,
      run: (await app.inject({ method: "POST", url: `/v1/${type}`, payload: body })).body,
    })
    const withHook = await answers(await buildApp())
    const without = await answers(await buildApp({ withoutRetiredHook: true }))
    expect(withHook.quote).toBe(without.quote)
    expect(withHook.run).toBe(without.run)
    expect(JSON.parse(withHook.run).jobId).toBe("job-1")
  })

  it.each(["text-to-video", "generate-video"])("a %s body naming a model that is not retired is told nothing of it", async (type) => {
    const body = type === "generate-video"
      ? { prompt: "she turns to camera", provider: "veo3_lite", imageUrl: "https://cdn.example.com/start.png", duration: 6 }
      : { prompt: "a quiet street at dawn", provider: "veo3_lite" }
    const { quote, answer } = await quoteThenRun(type, body)
    expect(quote.adjustments.map((a) => a.code)).not.toContain("model_retired")
    expect(answer.adjustments ?? []).toEqual([])
    expect((answer.warnings ?? []).map((w) => w.code)).not.toContain("model_retired")
  })

  // VEO Extend runs every tier as Lite, at its one price: a body naming a retired tier is
  // told so first in the quote and as a correction of `model` in the run's answer, the
  // same sentence; Lite or no tier is told nothing. Quoted and reserved on the one row.
  it.each([
    ["fast", "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price."],
    ["quality", "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price."],
    [" Quality ", "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price."],
  ])("an extend-video body naming VEO Extend's retired tier %j is told it runs as VEO Extend, in the quote and in the run's answer", async (model, sentence) => {
    const app = await buildApp({ withExtend: true })
    const body = { provider: "veo-extend", taskId: "veo-task-1", prompt: "keep walking", model }
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "extend-video", params: body } })
    expect(q.statusCode, q.body).toBe(200)
    const quote = (q.json() as { data: Quote }).data
    expect(quote.identifier).toBe("veo-extend")
    expect(quote.adjustments).toEqual([{ code: "model_retired", message: sentence }])
    const run = await app.inject({ method: "POST", url: "/v1/extend-video", payload: body })
    expect(run.statusCode, run.body).toBe(200)
    expect(run.json()).toEqual({ jobId: "job-1", adjustments: [{ field: "model", from: model, to: "lite", reason: sentence }] })
    const [, , identifier] = reserveSpy.mock.calls[0]! as [string, string, string]
    expect(identifier).toBe("veo-extend")
    const { getModelCreditCostFromDB } = await import("../../billing/credits.js")
    expect(quote.reserve).toBe((await getModelCreditCostFromDB(identifier)).creditCost)
  })

  it.each([undefined, "lite", "LITE", ""])("an extend-video body on VEO Extend's tier %j is told nothing of a retired tier", async (model) => {
    const app = await buildApp({ withExtend: true })
    const body = { provider: "veo-extend", taskId: "veo-task-1", prompt: "keep walking", ...(model === undefined ? {} : { model }) }
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "extend-video", params: body } })
    expect(q.statusCode, q.body).toBe(200)
    expect((q.json() as { data: Quote }).data.adjustments.map((a) => a.code)).not.toContain("model_retired")
    const run = await app.inject({ method: "POST", url: "/v1/extend-video", payload: body })
    expect(run.statusCode, run.body).toBe(200)
    expect(run.body).toBe(JSON.stringify({ jobId: "job-1" }))
  })

  it("a retired model named outside the run's body (beside `params`) is not said by the quote", async () => {
    const app = await buildApp({ withExtend: true })
    const params = { provider: "veo-extend", taskId: "veo-task-1", prompt: "keep walking" }
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "extend-video", params, provider: "veo3.1" } })
    expect(q.statusCode, q.body).toBe(200)
    expect((q.json() as { data: Quote }).data.adjustments.map((a) => a.code)).not.toContain("model_retired")
  })

  it("generate-video with a reference video", async () => {
    const { quote, identifier, reserved } = await quoteThenRun("generate-video", {
      prompt: "she turns to camera", provider: "seedance-2-5", resolution: "480p", duration: 5,
      referenceVideoUrls: [CLIP],
    })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
  })

  // HappyWan Prime at 4K (decided 2026-12-19): the 4K row, and with HDR its add-on on
  // the output seconds; the quote prices what the run holds, every 4K spelling alike.
  it.each([
    ["text-to-video", { resolution: "4k" }],
    ["text-to-video", { resolution: "4k", dynamicRange: "hdr" }],
    ["text-to-video", { resolution: "2160p", dynamicRange: "hdr", aspectRatio: "UHD" }],
    ["generate-video", { resolution: "4k", dynamicRange: "hdr", imageUrl: "https://cdn.example.com/start.png" }],
  ] as const)("%s on HappyWan Prime at 4K %o is quoted at what it reserves", async (type, extra) => {
    const { quote, identifier, reserved } = await quoteThenRun(type, {
      prompt: "a cat walks", provider: "happywan-prime", duration: 5, ...extra,
    })
    expect(identifier).toBe("happywan-prime:5s:4k")
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
  })

  // A named 4K frame on a model that does not list it (decided 2026-12-19): refused
  // with a 400 by the quote and by the run, before anything is held or queued.
  it.each([
    ["text-to-video", { provider: "kling-4", aspectRatio: "UHD" }],
    ["generate-video", { provider: "kling-4", aspectRatio: "DCI", imageUrl: "https://cdn.example.com/start.png" }],
    ["generate-video", { provider: "hailuo-2.3", aspectRatio: "UHD", imageUrl: "https://cdn.example.com/start.png" }],
  ] as const)("%s %o: refused before anything is held", async (type, extra) => {
    const { videoQueue } = await import("../../../lib/queue.js")
    vi.mocked(videoQueue.add).mockClear()
    const app = await buildApp()
    const params = { prompt: "a cat walks", duration: 5, ...extra }
    for (const [url, payload] of [
      ["/v1/quote", { type, params }],
      [`/v1/${type}`, params],
    ] as const) {
      const res = await app.inject({ method: "POST", url, payload })
      expect(res.statusCode, `${url}: ${res.body}`).toBe(400)
      expect(res.json().error.code, url).toBe("aspect_ratio_unsupported")
      expect(res.json().error.message, url).toMatch(new RegExp(`does not render the ${extra.aspectRatio} frame`))
    }
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it.each([
    ["happywan-prime", "4k"],
    ["kling-4", "1080p"],
    ["kling-4", "4k"],
  ])("%s HDR at %s reserves more than SDR (its add-on line), and is quoted at it", async (provider, resolution) => {
    const sdr = await quoteThenRun("text-to-video", { prompt: "a cat walks", provider, duration: 5, resolution })
    reserveSpy.mockClear()
    const hdr = await quoteThenRun("text-to-video", { prompt: "a cat walks", provider, duration: 5, resolution, dynamicRange: "hdr" })
    expect(hdr.reserved).toBeGreaterThan(sdr.reserved)
    expect(hdr.quote.reserve).toBe(hdr.reserved)
  })

  // `grok` is Grok Imagine's text-to-video id; /v1/generate-video runs it as
  // `grok-i2v` (`imageToVideoModelPreHandler`), and the quote prices that id too.
  it.each(["grok", "grok-i2v"])("generate-video naming %s is quoted and reserved as grok-i2v", async (provider) => {
    const { quote, identifier, reserved } = await quoteThenRun("generate-video", {
      prompt: "the waves roll in", provider, imageUrl: "https://cdn.example.com/start.png", duration: 6,
    })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    expect(identifier).toMatch(/^grok-i2v(:|$)/)
  })

  // Grok Imagine is priced by its length and size: a run that names no size is
  // quoted, held and sent at the one its mode renders (text 720p, an image 480p).
  it.each([
    ["text-to-video", { provider: "grok", duration: 6 }, "grok-i2v:6s:720p"],
    ["text-to-video", { provider: "grok", duration: 10, resolution: "480p" }, "grok-i2v:10s:480p"],
    ["text-to-video", { provider: "grok", duration: 6, resolution: "1080p" }, "grok-i2v:6s:1080p"],
    ["generate-video", { provider: "grok-i2v", duration: 6, imageUrl: "https://cdn.example.com/start.png" }, "grok-i2v:6s:480p"],
    ["generate-video", { provider: "grok", duration: 10, resolution: "720p", imageUrl: "https://cdn.example.com/start.png" }, "grok-i2v:10s:720p"],
    ["generate-video", { provider: "grok-i2v", duration: 6, resolution: "1080p", imageUrl: "https://cdn.example.com/start.png" }, "grok-i2v:6s:720p"],
  ] as const)("%s %o is quoted, held and queued at %s", async (type, extra, id) => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const { quote, identifier, reserved } = await quoteThenRun(type, { prompt: "the waves roll in", ...extra })
    expect(identifier).toBe(id)
    expect(quote.identifier).toBe(id)
    expect(quote.reserve).toBe(reserved)
    const [, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(queued.resolution).toBe(id.split(":")[2])
  })

  it("video-to-video (a flat per-model price)", async () => {
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", {
      videoUrl: CLIP, prompt: "make it noir", provider: "luma-modify",
    })
    expect(quote).toMatchObject({ identifier: "luma-modify", reserve: reserved, adjustments: [], warnings: [] })
    expect(identifier).toBe("luma-modify")
  })

  // Every row reads DB_PRICE (19) here: the clip-priced models' quote is their
  // hold, on the rows the run reads.
  it("video-to-video on HappyHorse Edit: the clip's started half-seconds at the size sent", async () => {
    clipRead.sec = 10.04
    clipRead.calls = 0
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", { videoUrl: CLIP, prompt: "make it noir", provider: "happyhorse-edit" })
    expect(identifier).toBe("happyhorse-edit:720p:per-4s")
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    // 21 half-seconds: ceil(19 × 21 / 8) = 50 base.
    expect(reserved).toBe(mk(50))
    // The quote and the run each read the clip once.
    expect(clipRead.calls).toBe(2)
  })

  it.each([
    [2, undefined, "wan-videoedit:2s:1080p"],
    [4.2, undefined, "wan-videoedit:5s:1080p"],
    [5.04, "1080p", "wan-videoedit:5s:1080p"],
    [10, "1080p", "wan-videoedit:10s:1080p"],
    [2, "720p", "wan-videoedit:2s:720p"],
    [8, "720p", "wan-videoedit:8s:720p"],
    [10.04, "720p", "wan-videoedit:10s:720p"],
  ])("video-to-video on Wan 2.7 VideoEdit, a %f s clip at %s: the row of the seconds it delivers (%s)", async (sec, resolution, id) => {
    // Each row reads a price of its own, so a quote of another second would show.
    const base = 100 + Number(id.split(":")[1]!.slice(0, -1))
    storedRows.set(id, base)
    try {
      clipRead.sec = sec
      const { quote, identifier, reserved } = await quoteThenRun("video-to-video", { videoUrl: CLIP, prompt: "make it noir", provider: "wan-videoedit", ...(resolution ? { resolution } : {}) })
      expect(identifier).toBe(id)
      expect(quote.identifier).toBe(id)
      expect(quote.reserve).toBe(reserved)
      expect(reserved).toBe(mk(base))
    } finally {
      storedRows.delete(id)
    }
  })

  it("video-to-video on HappyHorse Edit, a clip past 60 s: the quote refuses it as the run does", async () => {
    clipRead.sec = 61
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params: { videoUrl: CLIP, prompt: "x", provider: "happyhorse-edit" } } })
    expect(q.statusCode).toBe(400)
    expect(q.json().error.code).toBe("video_too_long")
    await app.close()
  })
})

// One body for every edit model: a Seedance edit sent to /v1/video-to-video is
// rewritten server-side into the Seedance reference-lane body the canvas node
// and MCP send, and priced and run by that lane.
describe("/v1/video-to-video with a Seedance edit model", () => {
  const EDIT = { videoUrl: CLIP, prompt: "make it black and white", provider: "seedance-2-5", resolution: "480p" }

  it("is priced under the edit credit id, by the clip, and the quote equals the reservation", async () => {
    const { seedanceVideoEditCreditId } = await import("@nodaro/shared/credits")
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", EDIT)
    expect(identifier).toBe(seedanceVideoEditCreditId("seedance-2-5", "480p"))
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    expect(quote.expected).toBe(mk(Math.ceil(42.5 * 20)))
  })

  // Decided 2026-11-27: on Seedance 2.5, 2160p and UHD mean 4K — the quote and the run read them alike.
  it.each(["4k", "2160p", "UHD"])("at %s: the quote and the run both price the 4K edit id", async (resolution) => {
    const { seedanceVideoEditCreditId } = await import("@nodaro/shared/credits")
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", { ...EDIT, resolution })
    expect(identifier).toBe(seedanceVideoEditCreditId("seedance-2-5", "4k"))
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
  })

  it("runs on the reference lane with the edit shape — the same job the text-to-video edit makes", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { ...EDIT, audio: true, referenceImageUrl: "https://cdn.example.com/hat.png" } })
    expect(res.statusCode, res.body).toBe(200)
    const [name, payload] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("text-to-video")
    expect(payload).toMatchObject({
      provider: "seedance-2-5",
      prompt: "edit @video_1 as follows:\nmake it black and white",
      duration: -1,
      aspectRatio: "adaptive",
      referenceVideoUrls: [CLIP],
      referenceImageUrls: ["https://cdn.example.com/hat.png"],
      generateAudio: true,
    })
    await app.close()
  })

  // The route REQUESTS the edit task type; the reference lane resolves it on the
  // clip's measured length, so a clip outside 4–30 s goes out undeclared.
  /** The job one edit request queues, and what it reserved. */
  async function queuedEdit(payload: Record<string, unknown>) {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload })
    expect(res.statusCode, res.body).toBe(200)
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("text-to-video")
    expect(reserveSpy).toHaveBeenCalledTimes(1)
    const [, , identifier, , , options] = reserveSpy.mock.calls[0]! as [string, string, string, number, number, { creditOverride?: number }]
    await app.close()
    return { queued, identifier, creditOverride: options?.creditOverride }
  }

  it("declares the edit task type for a 6 s clip, at the same price as without it", async () => {
    probe.probeMediaDuration.mockImplementation(async () => 6)
    try {
      const { queued, identifier, creditOverride } = await queuedEdit(EDIT)
      expect(queued).toMatchObject({ provider: "seedance-2-5", referenceTaskType: "edit", aspectRatio: "adaptive", duration: -1, referenceVideoUrls: [CLIP] })
      const { seedanceVideoEditCreditId } = await import("@nodaro/shared/credits")
      expect(identifier).toBe(seedanceVideoEditCreditId("seedance-2-5", "480p"))
      // The same edit sent straight to the reference lane, undeclared, reserves the same.
      vi.clearAllMocks()
      const app = await buildApp()
      const plain = await app.inject({
        method: "POST", url: "/v1/text-to-video",
        payload: { prompt: "edit {video:1} as follows:\nmake it black and white", provider: "seedance-2-5", resolution: "480p", duration: -1, aspectRatio: "adaptive", referenceVideoUrls: [CLIP] },
      })
      expect(plain.statusCode, plain.body).toBe(200)
      const [, , plainId, , , plainOptions] = reserveSpy.mock.calls[0]! as [string, string, string, number, number, { creditOverride?: number }]
      await app.close()
      expect(identifier).toBe(plainId)
      expect(creditOverride).toBe(plainOptions?.creditOverride)
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("queues a 3 s clip's edit without the task type, and otherwise unchanged", async () => {
    probe.probeMediaDuration.mockImplementation(async () => 3)
    try {
      const { queued } = await queuedEdit(EDIT)
      expect(queued).not.toHaveProperty("referenceTaskType")
      expect(queued).toMatchObject({ provider: "seedance-2-5", aspectRatio: "adaptive", duration: -1, referenceVideoUrls: [CLIP], refVideoDurationsSec: [3] })
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("an edit always requests the edit task type: a caller's own referenceTaskType does not turn it into an extension", async () => {
    probe.probeMediaDuration.mockImplementation(async () => 6)
    try {
      const { queued } = await queuedEdit({ ...EDIT, referenceTaskType: "extend" })
      expect(queued).toMatchObject({ referenceTaskType: "edit", aspectRatio: "adaptive", duration: -1 })
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("a model of the route's own queues no task type", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { videoUrl: CLIP, prompt: "make it noir", provider: "luma-modify" } })
    expect(res.statusCode, res.body).toBe(200)
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("video-to-video")
    expect(queued).not.toHaveProperty("referenceTaskType")
    await app.close()
  })

  const CLIP2 = "https://cdn.example.com/sky.mp4"
  const HAT = "https://cdn.example.com/hat.png"
  const COAT = "https://cdn.example.com/coat.png"
  const SONG = "https://cdn.example.com/song.mp3"

  it("takes every reference: extra clips after the source, images after referenceImageUrl, audio as sent", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    const res = await app.inject({
      method: "POST", url: "/v1/video-to-video",
      payload: {
        ...EDIT,
        prompt: "put the sky of {video:2} behind her, the hat of {image:1} and the coat of {image:2} on her, to the beat of {audio:1}, like {video:5}",
        referenceImageUrl: HAT, referenceImageUrls: [COAT], referenceVideoUrls: [CLIP2], referenceAudioUrls: [SONG],
      },
    })
    expect(res.statusCode, res.body).toBe(200)
    const [name, payload] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("text-to-video")
    expect(payload).toMatchObject({
      referenceVideoUrls: [CLIP, CLIP2],
      referenceImageUrls: [HAT, COAT],
      referenceAudioUrls: [SONG],
    })
    // The source stays @video_1; the extras number on from it; an
    // out-of-range token degrades to its label (nothing, unlabelled).
    expect(payload.prompt).toBe(
      "edit @video_1 as follows:\nput the sky of @video_2 behind her, the hat of @image_1 and the coat of @image_2 on her, to the beat of @audio_1, like",
    )
    await app.close()
  })

  it("quotes an edit with extra clips and images at exactly what the run reserves, expecting the SOURCE clip's length", async () => {
    // The extra clip is longer than the source: an edit still renders the source.
    probe.probeMediaDuration.mockImplementation(async (url: unknown) => (url === CLIP2 ? 12 : 10))
    try {
      const { quote, reserved } = await quoteThenRun("video-to-video", {
        ...EDIT, referenceImageUrl: HAT, referenceImageUrls: [COAT], referenceVideoUrls: [CLIP2],
      })
      expect(quote.reserve).toBe(reserved)
      // Reserved for the LONGEST clip, the extra one (the model may edit it): input 10 + 12, output 12 + 1 s.
      expect(reserved).toBe(mk(Math.ceil(42.5 * (22 + 13))))
      // input 10 + 12, output the source's 10 s
      expect(quote.expected).toBe(mk(Math.ceil(42.5 * 32)))
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("refuses the reference lists on a model that is not a Seedance edit", async () => {
    const app = await buildApp()
    for (const extra of [{ referenceImageUrls: [HAT] }, { referenceVideoUrls: [CLIP2] }, { referenceAudioUrls: [SONG] }]) {
      const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { videoUrl: CLIP, provider: "wan", prompt: "x", ...extra } })
      expect(res.statusCode, JSON.stringify(extra)).toBe(400)
    }
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("leaves the lane's own caps in charge — on the run AND the quote: the source counts as one of the videos", async () => {
    const { SEEDANCE_2_5_REF_LIMITS: CAP } = await import("@nodaro/shared/models")
    const many = (n: number, ext: string) => Array.from({ length: n }, (_, i) => `https://cdn.example.com/r${i}.${ext}`)
    const app = await buildApp()
    const overCap = [
      { referenceVideoUrls: many(CAP.videos, "mp4") },
      { referenceImageUrl: HAT, referenceImageUrls: many(CAP.images, "png") },
      { referenceAudioUrls: many(CAP.audio + 1, "mp3") },
    ]
    for (const extra of overCap) {
      const run = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { ...EDIT, ...extra } })
      expect(run.statusCode, `run ${Object.keys(extra).join()}`).toBe(400)
      const quote = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params: { ...EDIT, ...extra } } })
      expect(quote.statusCode, `quote ${Object.keys(extra).join()}`).toBe(400)
    }
    // At each cap is fine (ten 3 s clips, inside the model's 30 s total).
    probe.probeMediaDuration.mockImplementation(async () => 3)
    const atCap = await app.inject({
      method: "POST", url: "/v1/quote",
      payload: { type: "video-to-video", params: { ...EDIT, referenceVideoUrls: many(CAP.videos - 1, "mp4"), referenceImageUrl: HAT, referenceImageUrls: many(CAP.images - 1, "png"), referenceAudioUrls: many(CAP.audio, "mp3") } },
    })
    probe.probeMediaDuration.mockImplementation(async () => 10)
    expect(atCap.statusCode, atCap.body).toBe(200)
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("refuses an over-long reference audio before anything is reserved — run and quote", async () => {
    probe.probeMediaDuration.mockImplementation(async (url: unknown) => (url === SONG ? 60 : 10))
    try {
      const app = await buildApp()
      const body = { ...EDIT, referenceAudioUrls: [SONG] }
      const run = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: body })
      expect(run.statusCode, run.body).toBe(400)
      const quote = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params: body } })
      expect(quote.statusCode, quote.body).toBe(400)
      expect(quote.json().error.code).toBe(run.json().error.code)
      expect(reserveSpy).not.toHaveBeenCalled()
      await app.close()
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("refuses an edit with no instruction before anything is reserved", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { videoUrl: CLIP, provider: "seedance-2-5", prompt: "  " } })
    expect(res.statusCode).toBe(400)
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("keeps 480p for the Seedance edit models only", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { videoUrl: CLIP, provider: "wan", resolution: "480p" } })
    expect(res.statusCode).toBe(400)
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })
})

describe("POST /v1/quote refusals", () => {
  it("answers an invalid body with the run's own 400 and reserves nothing", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params: { prompt: "no clip" } } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("Kling 3.0 shots that make no clip: the quote and the run answer the same 400, and nothing is reserved", async () => {
    const app = await buildApp()
    const params = { prompt: "a street at dusk", provider: "kling-3.0", multiShot: true, shots: [{ prompt: "a", duration: 12 }, { prompt: "b", duration: 6 }] }
    for (const type of ["generate-video", "text-to-video"]) {
      const body = type === "generate-video" ? { ...params, imageUrl: "https://cdn.example.com/image.png" } : params
      const quote = await app.inject({ method: "POST", url: "/v1/quote", payload: { type, params: body } })
      const run = await app.inject({ method: "POST", url: `/v1/${type}`, payload: body })
      expect([quote.statusCode, run.statusCode], type).toEqual([400, 400])
      expect(quote.json().error, type).toMatchObject({ code: "validation_error", message: expect.stringContaining("The shots add up to 18 seconds.") })
      expect(run.json().error.message, type).toBe(quote.json().error.message)
    }
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("a Video Remake engine on video-to-video: the quote and the run route answer Video Remake's own figures, and nothing is reserved", async () => {
    const { routeNodeGate } = await import("../../../lib/route-node-gate.js")
    // The door the route asks for Video Remake is the cast-swap node's.
    expect(routeNodeGate("/v1/cast-swap", {})).toMatchObject({ kind: "node", types: ["cast-swap"] })
    const app = await buildApp()
    const asked: unknown[] = []
    // The engine's estimate route, stood in for: what it is asked and what it answers.
    app.post("/v1/cast-swap/estimate", async (req) => {
      asked.push(req.body)
      return { engine: "nodaro-prism", totalCredits: 480, expectedCredits: 300, breakdown: { base: 20, references: 0, motion: 460, motionExpected: 280 }, settlesLower: true }
    })
    const params = { videoUrl: CLIP, prompt: "make it night", provider: "nodaro-prism" }
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params } })
    expect(q.statusCode, q.body).toBe(200)
    const quote = (q.json() as { data: Quote }).data
    expect(quote).toMatchObject({ identifier: "nodaro-prism", reserve: 480, expected: 300 })
    expect(quote.warnings.map((w) => w.code)).toEqual(["quote_only_provider", "settles_to_actual"])

    const ran = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: params })
    expect(ran.statusCode, ran.body).toBe(200)
    const body = ran.json() as { quoteOnly: boolean; jobId?: string; videoRemake: { quote: { totalCredits: number; expectedCredits: number }; run: { path: string; body: unknown } } }
    expect(body.quoteOnly).toBe(true)
    expect(body.jobId).toBeUndefined()
    expect(body.videoRemake.quote.totalCredits).toBe(quote.reserve)
    expect(body.videoRemake.quote.expectedCredits).toBe(quote.expected)
    expect(body.videoRemake.run).toMatchObject({ path: "/v1/video-remake", body: { videoUrl: CLIP, roles: [], postPrompt: "make it night", engine: "nodaro-prism" } })
    expect(asked).toEqual([
      { videoUrl: CLIP, roles: [], postPrompt: "make it night", engine: "seedance-2-5" },
      { videoUrl: CLIP, roles: [], postPrompt: "make it night", engine: "seedance-2-5" },
    ])
    expect(reserveSpy).not.toHaveBeenCalled()
    await app.close()
  })

  it("refuses a model this deployment does not offer, as the run does", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-to-video", params: { videoUrl: CLIP, provider: "runway-aleph" } } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("model_not_available")
    await app.close()
  })

  it("refuses a body that names no model when the default it would run is withheld — run and quote alike, and only where models are restricted", async () => {
    const { DEFAULT_VIDEO_PROVIDER } = await import("@nodaro/shared/models")
    const { __resetSurfaceProfileCacheForTests } = await import("../../../lib/surface-profile.js")
    const params = { prompt: "a fox runs through snow" }
    // No restriction configured: nothing withholds the default, which is named on the request before the guard asks.
    const open = await buildApp()
    expect((await open.inject({ method: "POST", url: "/v1/quote", payload: { type: "text-to-video", params } })).statusCode).toBe(200)
    await open.close()

    deniedModels.add(DEFAULT_VIDEO_PROVIDER)
    try {
      process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ models: { deny: ["runway-aleph"] } })
      __resetSurfaceProfileCacheForTests()
      const app = await buildApp()
      for (const [url, payload] of [["/v1/quote", { type: "text-to-video", params }], ["/v1/text-to-video", params]] as const) {
        const res = await app.inject({ method: "POST", url, payload })
        expect(res.statusCode, url).toBe(403)
        expect(res.json().error.code).toBe("model_not_available")
        expect(res.json().error.message).toContain(DEFAULT_VIDEO_PROVIDER)
      }
      expect(reserveSpy).not.toHaveBeenCalled()
      await app.close()
    } finally {
      deniedModels.delete(DEFAULT_VIDEO_PROVIDER)
      delete process.env.NODARO_SURFACE_PROFILE
      __resetSurfaceProfileCacheForTests()
    }
  })

  it("answers a house model this deployment does not serve as the run does: the same 403 every refused model gets, in the route's own sentence", async () => {
    // The real surface-deny denies an unserved house model; this stub's set stands in for it.
    deniedModels.add("nodaro-video-upscale")
    try {
      const app = await buildApp()
      const { videoUpscaleRoutes } = await import("../../../routes/video-upscale.js")
      await videoUpscaleRoutes(app)
      const params = { videoUrl: CLIP, provider: "nodaro-video-upscale", targetResolution: "2k" }
      const quote = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-upscale", params } })
      const run = await app.inject({ method: "POST", url: "/v1/video-upscale", payload: params })
      expect(quote.statusCode).toBe(403)
      expect(quote.json().error).toEqual({
        code: "model_not_available",
        message: "Nodaro Video Upscale is not available on this server. Choose Topaz to upscale this clip. You were not charged.",
      })
      expect(run.statusCode).toBe(403)
      expect(run.json().error).toEqual(quote.json().error)
      expect(reserveSpy).not.toHaveBeenCalled()
      await app.close()
    } finally {
      deniedModels.delete("nodaro-video-upscale")
    }
  })

  it("answers an unserved house model with no usable link as the run does too: the guard's 403, never the body's 400", async () => {
    deniedModels.add("nodaro-video-upscale")
    try {
      const app = await buildApp()
      const { videoUpscaleRoutes } = await import("../../../routes/video-upscale.js")
      await videoUpscaleRoutes(app)
      for (const params of [{ provider: "nodaro-video-upscale" }, { provider: "nodaro-video-upscale", videoUrl: "not a link" }]) {
        const quote = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "video-upscale", params } })
        const run = await app.inject({ method: "POST", url: "/v1/video-upscale", payload: params })
        expect(quote.statusCode, JSON.stringify(params)).toBe(403)
        expect(quote.json().error.code).toBe("model_not_available")
        expect(run.statusCode, JSON.stringify(params)).toBe(403)
        expect(run.json().error).toEqual(quote.json().error)
      }
      expect(reserveSpy).not.toHaveBeenCalled()
      await app.close()
    } finally {
      deniedModels.delete("nodaro-video-upscale")
    }
  })

  it("names the quotable types for one it cannot price", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "generate-music", params: {} } })
    expect(res.statusCode).toBe(400)
    // The hand-written rows, then each node unit with a quote.ts.
    expect(res.json().error).toMatchObject({ code: "quote_unsupported", supported: ["text-to-video", "generate-video", "video-to-video", "video-upscale", "edit-image", "ai-avatar", "cinematic-avatar", "still-to-video", "switchx", "lip-sync", "extend-video", "image-to-3d", "long-image", "merge-layers", "segment-objects", "split-into-layers", "suno-remove-fx", "suno-speech", "texture-a-mesh"] })
    await app.close()
  })

  it("answers an over-long reference clip with the run's 400 video_too_long", async () => {
    probe.probeMediaDuration.mockResolvedValue(45)
    const app = await buildApp()
    const res = await app.inject({
      method: "POST", url: "/v1/quote",
      payload: { type: "text-to-video", params: { prompt: "x", provider: "seedance-2-5", referenceVideoUrls: [CLIP] } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
    await app.close()
    probe.probeMediaDuration.mockResolvedValue(10)
  })
})

describe("a declared edit with several reference videos", () => {
  const SHORT = "https://cdn.example.com/short.mp4"
  const LONG = "https://cdn.example.com/long.mp4"

  it("reserves its automatic length for the longest clip: [5, 25] holds 26 s, and the quote equals the reservation", async () => {
    probe.probeMediaDuration.mockImplementation(async (url: unknown) => (url === LONG ? 25 : 5))
    try {
      const params = {
        prompt: "make it night", provider: "seedance-2-5", resolution: "480p", aspectRatio: "16:9", duration: 8,
        referenceVideoUrls: [SHORT, LONG], referenceTaskType: "edit",
      }
      const { quote, reserved } = await quoteThenRun("text-to-video", params)
      const { videoQueue } = await import("../../../lib/queue.js")
      const [, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
      expect(queued).toMatchObject({ referenceTaskType: "edit", aspectRatio: "adaptive", duration: -1, refVideoDurationsSec: [5, 25] })
      // 480p -ref is 42.5 a second: input 5 + 25, output the longest clip 25 + 1 s.
      expect(reserved).toBe(mk(Math.ceil(42.5 * (30 + 26))))
      expect(quote.reserve).toBe(reserved)
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })
})

describe("a declared reference with an automatic length", () => {
  const CLIP = "https://cdn.example.com/five.mp4"
  const LONG = "https://cdn.example.com/twelve.mp4"
  const params = { prompt: "a cat in the style of {video:1}", provider: "seedance-2-5", resolution: "720p", duration: -1, referenceVideoUrls: [CLIP], referenceTaskType: "reference" }
  /** The worst case, through the reservation's own function: the model's longest output, the clips as input. */
  async function worstBase(durationsSec: number[]) {
    const { seedance2RefVideoBaseCreditsFromDurations } = await import("../../billing/seedance2-ref-video-credits.js")
    return seedance2RefVideoBaseCreditsFromDurations({ provider: "seedance-2-5", resolution: "720p", outputDurationSec: 30, requestedDuration: -1, referenceTaskType: "reference", durationsSec })
  }

  it.each(["text-to-video", "generate-video"])("%s: one 5 s clip at 720p — the quote and the reservation are the worst case", async (type) => {
    probe.probeMediaDuration.mockImplementation(async () => 5)
    try {
      const { quote, identifier, reserved } = await quoteThenRun(type, params)
      const base = await worstBase([5])
      expect(base).toBe(Math.ceil(95 * (5 + 30)))
      expect(identifier).toBe("seedance-2-5:30s:720p-ref")
      expect(reserved).toBe(mk(base))
      expect(quote.reserve).toBe(reserved)
      expect(quote.identifier).toBe(identifier)
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("two clips: the quote and the reservation are the worst case, both clips as input", async () => {
    probe.probeMediaDuration.mockImplementation(async (url: unknown) => (url === LONG ? 12 : 5))
    try {
      const { quote, reserved } = await quoteThenRun("text-to-video", { ...params, referenceVideoUrls: [CLIP, LONG] })
      expect(reserved).toBe(mk(await worstBase([5, 12])))
      expect(quote.reserve).toBe(reserved)
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })

  it("undeclared, the same body keeps the edit hold it had: 5 + (5 + 1) s", async () => {
    probe.probeMediaDuration.mockImplementation(async () => 5)
    try {
      const { referenceTaskType: _declared, ...plain } = params
      const { quote, reserved } = await quoteThenRun("text-to-video", plain)
      expect(reserved).toBe(mk(Math.ceil(95 * (5 + 6))))
      expect(quote.reserve).toBe(reserved)
    } finally {
      probe.probeMediaDuration.mockImplementation(async () => 10)
    }
  })
})

describe("POST /v1/quote reads the run body as the run's route does", () => {
  it("drops the keys the server keeps its own measurements under before anything reads the body", async () => {
    const { callerBodyOf } = await import("../../../middleware/server-only-body-keys.js")
    const { quote, reserved } = await quoteThenRun("text-to-video", { prompt: "a quiet street at dawn", __probedDurationSec: 1 })
    expect(quote.reserve).toBe(reserved)
    expect(callerBodyOf).toHaveBeenCalledOnce()
    expect(vi.mocked(callerBodyOf).mock.results[0]?.value).toEqual({ prompt: "a quiet street at dawn" })
  })
})

// A request that names no model is a Seedance 2.5 edit: the route's first
// pre-check writes the default into the body, so the quote, the guard's model
// door, the hold and the queued job all read that one model.
describe("/v1/video-to-video with no model named", () => {
  const BARE = { videoUrl: CLIP, prompt: "make it black and white" }

  it("quotes, holds and queues the Seedance 2.5 edit, at the model's first resolution", async () => {
    const { seedanceVideoEditCreditId } = await import("@nodaro/shared/credits")
    const { videoQueue } = await import("../../../lib/queue.js")
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", BARE)
    expect(identifier).toBe(seedanceVideoEditCreditId("seedance-2-5", "480p"))
    expect(identifier).toBe(seedanceVideoEditCreditId("seedance-2-5"))
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    // The 10 s clip, in and out, on the 480p reference ladder.
    expect(quote.expected).toBe(mk(Math.ceil(42.5 * 20)))
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("text-to-video")
    expect(queued).toMatchObject({
      provider: "seedance-2-5",
      prompt: "edit @video_1 as follows:\nmake it black and white",
      duration: -1,
      aspectRatio: "adaptive",
      resolution: "480p",
      referenceVideoUrls: [CLIP],
    })
  })

  it("is the very request an explicit seedance-2-5 makes, the levers of the former default dropped", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const queuedFor = async (payload: Record<string, unknown>) => {
      vi.clearAllMocks()
      const app = await buildApp()
      const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload })
      expect(res.statusCode, res.body).toBe(200)
      const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
      const [, , identifier, , , options] = reserveSpy.mock.calls[0]! as [string, string, string, number, number, { creditOverride?: number }]
      await app.close()
      return { name, queued, identifier, creditOverride: options?.creditOverride }
    }
    // With no model and no resolution the default renders at its first resolution, as a node with none set does.
    const named = await queuedFor({ ...BARE, provider: "seedance-2-5", resolution: "480p" })
    // What a caller of the former default sent: a length, an aspect ratio, a multi-shot switch.
    const bare = await queuedFor({ ...BARE, duration: "10", aspectRatio: "16:9", multiShots: true })
    expect(bare.name).toBe(named.name)
    expect(bare.identifier).toBe(named.identifier)
    expect(bare.creditOverride).toBe(named.creditOverride)
    expect(bare.queued).toEqual(named.queued)
    expect(bare.queued).toMatchObject({ duration: -1, aspectRatio: "adaptive" })
    expect(bare.queued).not.toHaveProperty("multiShots")
  })

  it("is refused without a prompt, by the quote and by the run, with nothing held", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    for (const url of ["/v1/quote", "/v1/video-to-video"]) {
      const payload = url === "/v1/quote" ? { type: "video-to-video", params: { videoUrl: CLIP } } : { videoUrl: CLIP }
      const res = await app.inject({ method: "POST", url, payload })
      expect(res.statusCode, `${url}: ${res.body}`).toBe(400)
      expect(res.json().error.message, url).toContain("prompt is required for a Seedance edit")
    }
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
    await app.close()
  })

  it("is refused where the deployment does not offer Seedance 2.5, as an explicit request is", async () => {
    deniedModels.add("seedance-2-5")
    try {
      const app = await buildApp()
      for (const payload of [BARE, { ...BARE, provider: "seedance-2-5" }]) {
        const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload })
        expect(res.statusCode, res.body).toBe(403)
        expect(res.json().error.code).toBe("model_not_available")
      }
      expect(reserveSpy).not.toHaveBeenCalled()
      await app.close()
    } finally {
      deniedModels.delete("seedance-2-5")
    }
  })

  it("an explicit wan request: the row of its length and size, its own lane, its own levers", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", { videoUrl: CLIP, provider: "wan", duration: "10", resolution: "1080p" })
    expect(identifier).toBe("wan:10s:1080p")
    expect(quote).toMatchObject({ identifier: "wan:10s:1080p", reserve: reserved, adjustments: [], warnings: [] })
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("video-to-video")
    expect(queued).toMatchObject({ provider: "wan", duration: "10", resolution: "1080p", videoUrl: CLIP })
    expect(queued).not.toHaveProperty("referenceVideoUrls")
  })
})

describe("a request the model's selected route cannot take: the quote and the run give the same refusal", () => {
  afterEach(() => { routeRefusal.armed = null })
  const params = {
    prompt: "make it night", provider: "seedance-2-5", resolution: "480p", duration: -1, aspectRatio: "adaptive",
    referenceTaskType: "edit", draft: true, referenceVideoUrls: [CLIP],
  }
  it.each([
    ["draft_edit", 422],
    ["reference_unreadable", 422],
    ["size_or_length", 422],
    ["other", 422],
    ["unavailable", 503],
  ] as const)("%s: %s route_cannot_take_request, nothing held or queued", async (reason, status) => {
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")
    const { videoQueue } = await import("../../../lib/queue.js")
    routeRefusal.armed = () => new RouteCannotTakeRequestError("seedance-2-5:30s:480p-ref", reason, "not-accepted:some-route-code")
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "generate-video", params } })
    const run = await app.inject({ method: "POST", url: "/v1/generate-video", payload: params })
    const body = { error: { code: "route_cannot_take_request", reason, message: ROUTE_REFUSAL_MESSAGES[reason], identifier: "seedance-2-5:30s:480p-ref" } }
    expect(q.statusCode, q.body).toBe(status)
    expect(q.json()).toEqual(body)
    expect(run.statusCode, run.body).toBe(status)
    expect(run.json()).toEqual(body)
    // Never the operator's sentence, never the route's own code; never held, never sent anywhere.
    for (const answer of [q.body, run.body]) expect(answer).not.toMatch(/price_not_configured|operator|model_pricing|some-route-code/)
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })
})

/**
 * HappyWan / HappyWan Prime edit a clip on the Video to Video node's reference
 * lane, like the Seedance edits (decided 2026-12-09): one source clip, the
 * clip's own shape and length. Held at the source + 1 s of output plus the
 * clip's own seconds (HappyWan: on its output rows; Prime: on its input
 * ladder), and the quote equals the reservation. A 10 s clip at 720p is held
 * at 11 s out + 10 s in and expected at 10 s out + 10 s in, every figure read
 * off the model's own rows ({@link editBases}).
 */
/** The HappyWan rows stored at the code's own prices, so a hold that reads its ladder rows sums the real rows. */
async function storeHappyWanRows(): Promise<void> {
  const { STATIC_CREDIT_COSTS } = await import("../../billing/credits.js")
  for (const [id, credits] of Object.entries(STATIC_CREDIT_COSTS)) if (id.startsWith("happywan")) storedRows.set(id, credits)
}
/** One HappyWan row at the code's own price. */
async function happyWanRow(id: string): Promise<number> {
  const { STATIC_CREDIT_COSTS } = await import("../../billing/credits.js")
  const credits = STATIC_CREDIT_COSTS[id]
  if (credits === undefined) throw new Error(`no row ${id}`)
  return credits
}
/**
 * The base figures of an edit of a 10 s clip at 720p, from the model's rows:
 * held at 11 s out, expected at 10 s out, each plus the clip's 10 s on its
 * input row (`happywan` itself; Prime's `happywan-prime-ref-video`).
 */
async function editBases(provider: "happywan" | "happywan-prime"): Promise<{ heldBase: number; expectedBase: number }> {
  const input = provider === "happywan" ? "happywan" : "happywan-prime-ref-video"
  const clip = await happyWanRow(`${input}:10s:720p`)
  return {
    heldBase: (await happyWanRow(`${provider}:11s:720p`)) + clip,
    expectedBase: (await happyWanRow(`${provider}:10s:720p`)) + clip,
  }
}

describe("/v1/video-to-video with a HappyWan model (decided 2026-12-09)", () => {
  beforeAll(storeHappyWanRows)
  const EDIT = { videoUrl: CLIP, prompt: "make it winter", provider: "happywan", resolution: "720p" }

  it.each(["happywan", "happywan-prime"] as const)("%s: a 10 s clip is held at its own length + 1 s, the quote equals the reservation, the edit is declared", async (provider) => {
    const { heldBase, expectedBase } = await editBases(provider)
    const { quote, identifier, reserved } = await quoteThenRun("video-to-video", { ...EDIT, provider })
    expect(quote.identifier).toBe(identifier)
    expect(reserved).toBe(mk(heldBase))
    expect(quote.reserve).toBe(reserved)
    expect(quote.expected).toBe(mk(expectedBase))
    const { videoQueue } = await import("../../../lib/queue.js")
    const [name, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(name).toBe("text-to-video")
    expect(queued).toMatchObject({ provider, referenceTaskType: "edit", aspectRatio: "adaptive", duration: -1, referenceVideoUrls: [CLIP], refVideoDurationsSec: [10] })
  })

  it("a second clip is refused before anything is held, by the quote and by the run", async () => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    const params = { ...EDIT, referenceVideoUrls: ["https://cdn.example.com/sky.mp4"] }
    for (const [url, payload] of [
      ["/v1/quote", { type: "video-to-video", params }],
      ["/v1/video-to-video", params],
    ] as const) {
      const res = await app.inject({ method: "POST", url, payload })
      expect(res.statusCode, `${url}: ${res.body}`).toBe(400)
      expect(res.json().error.code, url).toBe("too_many_references")
      expect(res.json().error.message, url).toBe("happywan takes at most 1 reference video for an edit (the clip it edits); this request sends 2. Remove 1.")
    }
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("is refused without a prompt, naming the HappyWan edit", async () => {
    const app = await buildApp()
    const res = await app.inject({ method: "POST", url: "/v1/video-to-video", payload: { videoUrl: CLIP, provider: "happywan-prime" } })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json().error.message).toContain("prompt is required for a HappyWan edit")
    expect(reserveSpy).not.toHaveBeenCalled()
  })
})

/**
 * What a quote says beside its reserve (decided 2026-12-10): a run with an
 * automatic length is warned `settles_to_actual` wherever its charge settles
 * to what it delivers (HappyWan as Seedance), and a HappyWan edit's `expected`
 * is the charge of a result as long as its source, read from the rows the hold
 * and the charge read.
 */
describe("what a video quote says beside its reserve (decided 2026-12-10)", () => {
  beforeAll(storeHappyWanRows)
  // A case that moves a stored row or the clip's length puts them back, and
  // the price cache forgets the rows it read.
  afterEach(async () => {
    await storeHappyWanRows()
    const { invalidateModelPricingCache } = await import("../../billing/credits.js")
    invalidateModelPricingCache()
    probe.probeMediaDuration.mockImplementation(async () => 10)
  })

  it.each([
    ["text-to-video", "happywan"],
    ["generate-video", "happywan"],
    ["text-to-video", "happywan-prime"],
    ["generate-video", "happywan-prime"],
    ["text-to-video", "seedance-2-5"],
    ["generate-video", "seedance-2-5"],
  ] as const)("%s %s: an Auto run with no clip is held at the model's longest clip and warned settles_to_actual", async (type, provider) => {
    // /v1/generate-video is the image-to-video lane: it takes a start frame.
    const frame = type === "generate-video" ? { imageUrl: "https://cdn.example.com/start.png" } : {}
    const { quote, identifier, reserved } = await quoteThenRun(type, { prompt: "a fox runs through snow", provider, resolution: "480p", duration: -1, ...frame })
    expect(quote.identifier).toBe(identifier)
    expect(quote.reserve).toBe(reserved)
    expect(quote.adjustments.map((a) => a.code)).toContain("auto_duration")
    expect(quote.warnings.map((w) => w.code)).toContain("settles_to_actual")
  })

  it("a HappyWan run of a length it asks for is charged what it holds: no settles_to_actual", async () => {
    const { quote, reserved } = await quoteThenRun("text-to-video", { prompt: "a fox runs through snow", provider: "happywan", resolution: "480p", duration: 10 })
    expect(quote.reserve).toBe(reserved)
    expect(quote.warnings.map((w) => w.code)).not.toContain("settles_to_actual")
  })

  it("an edit's expected reads the stored rows the hold reads, not the code's", async () => {
    probe.probeMediaDuration.mockImplementation(async () => 3)
    // Stored below the code's prices, as an admin's reprice leaves them.
    for (const id of ["happywan:3s:480p", "happywan:4s:480p"]) storedRows.set(id, (await happyWanRow(id)) - 5)
    const row = (sec: number) => storedRows.get(`happywan:${sec}s:480p`)!
    const { quote, reserved } = await quoteThenRun("video-to-video", { videoUrl: CLIP, prompt: "make it winter", provider: "happywan", resolution: "480p" })
    // Held at 4 s out + the clip's 3 s; expected at 3 s out + 3 s (HappyWan's clips read its own rows).
    expect(reserved).toBe(mk(row(4) + row(3)))
    expect(quote.reserve).toBe(reserved)
    expect(quote.expected).toBe(mk(row(3) + row(3)))
    // Charged what it delivers, never more than the hold.
    expect(quote.warnings.map((w) => w.code)).toContain("settles_to_actual")
  })

  it.each([
    // A clip a fraction over a second: charged that second once delivered (a container's overhang), its input rounded up.
    [3.04, 3, 4],
    // A clip well past a second: its output rounds up as the settlement rounds it, not to the nearest row.
    [3.4, 4, 4],
    [2.96, 3, 3],
  ])("a %s s source is expected at %s s out + %s s in, the seconds the settlement charges a result that long", async (clipSec, outSec, inSec) => {
    probe.probeMediaDuration.mockImplementation(async () => clipSec)
    const { quote } = await quoteThenRun("video-to-video", { videoUrl: CLIP, prompt: "make it winter", provider: "happywan", resolution: "480p" })
    expect(quote.expected).toBe(mk((await happyWanRow(`happywan:${outSec}s:480p`)) + (await happyWanRow(`happywan:${inSec}s:480p`))))
  })
})

/**
 * An edit runs on the default provider only, whatever the model's saved
 * routing says (decided 2026-12-10): with HappyWan and Prime routed
 * exclusively and the route hiding the edit, the edit is quoted, held and
 * queued exactly as with nothing routed (the figures above), the route never
 * asked. A generation of the same model with the same routing still takes it.
 */
describe("a HappyWan edit with the model routed (decided 2026-12-10)", () => {
  beforeAll(storeHappyWanRows)
  const EDIT = { videoUrl: CLIP, prompt: "make it winter", resolution: "720p" }
  const routeQuote = vi.fn((req: { outputSec?: number; durationSec?: number }) => {
    const sec = req.outputSec ?? req.durationSec ?? 0
    return { billedSeconds: sec, usd: 0.012 * sec }
  })

  beforeEach(async () => {
    insertedJob.row = null
    const { getAppSettings } = await import("../../../lib/app-settings.js")
    const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
    const exclusive = { route: "alternate", exclusive: true }
    vi.mocked(getAppSettings).mockImplementation(() => Promise.resolve({
      cost_markup_percent: 10,
      video_route_policy: { ...defaultVideoRoutePolicy(), models: { happywan: exclusive, "happywan-prime": exclusive } },
    } as never))
    const { setPluginServices } = await import("../../../lib/private-plugins/services-registry.js")
    setPluginServices({
      alternateRoutes: {
        accepts: () => ({ routeId: "r1" }),
        capable: (model: string) => model.startsWith("happywan"),
        start: async () => ({ taskRef: "t" }),
        poll: async () => ({ state: "running" as const }),
        prices: () => ["happywan", "happywan-prime"].flatMap((m) => [5, 10].map((sec) => ({ id: `${m}:${sec}s:720p`, usd: 0.012 * sec }))),
        quote: routeQuote,
        quotePlan: (plan: { outputSec: number }) => ({ routeId: "r1", billedSeconds: plan.outputSec, usd: 0.012 * plan.outputSec }),
        routeChoices: (model: string) => (model.startsWith("happywan") ? { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"] } } : null),
      },
    } as never)
  })

  afterEach(async () => {
    const { getAppSettings } = await import("../../../lib/app-settings.js")
    vi.mocked(getAppSettings).mockImplementation(() => Promise.resolve({ cost_markup_percent: 10 } as never))
    const { _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
    const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
    const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
    _resetPluginServicesForTests()
    _resetRouteChoicesForTests()
    _resetAlternateRoutePricesForTests()
  })

  it.each(["happywan", "happywan-prime"] as const)("%s: quoted, held and queued at its own price, as with nothing routed; the route never asked", async (provider) => {
    const { heldBase, expectedBase } = await editBases(provider)
    const { quote, reserved } = await quoteThenRun("video-to-video", { ...EDIT, provider })
    expect(reserved).toBe(mk(heldBase))
    expect(quote.reserve).toBe(reserved)
    expect(quote.expected).toBe(mk(expectedBase))
    // The run's admission read the routed model's edit and kept it on the default provider: no route hold, no stamp.
    const { admitRoutedVideo } = await import("../../billing/video-route-admission.js")
    expect(vi.mocked(admitRoutedVideo)).toHaveBeenCalledTimes(1)
    expect(await vi.mocked(admitRoutedVideo).mock.results[0]!.value).toBeNull()
    expect(routeQuote).not.toHaveBeenCalled()
    const { videoQueue } = await import("../../../lib/queue.js")
    const [, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(queued).toMatchObject({ provider, referenceTaskType: "edit" })
    expect(queued).not.toHaveProperty("__videoRoute")
  })

  it("a generation of the same model with the same routing is quoted at the route's price", async () => {
    const app = await buildApp()
    const q = await app.inject({ method: "POST", url: "/v1/quote", payload: { type: "text-to-video", params: { prompt: "a cat walks", provider: "happywan", resolution: "720p", duration: 10 } } })
    expect(q.statusCode, q.body).toBe(200)
    expect(routeQuote).toHaveBeenCalled()
    // The route's 10 s at its rate, marked up as the hold is: not the model's own 10 s row.
    expect((q.json() as { data: Quote }).data.reserve).not.toBe(mk(await happyWanRow("happywan:10s:720p")))
  })

  // An Edit asked with no clip to edit declares nothing (an edit needs its clip): the run is a generation,
  // quoted on the route like the one above — the quote the editor asks for such a Generate Video node.
  it("a quote asking for Edit with no clip is the generation's: the route's price", async () => {
    const app = await buildApp()
    const ask = (params: Record<string, unknown>) => app.inject({ method: "POST", url: "/v1/quote", payload: { type: "text-to-video", params } })
    const generation = { prompt: "a cat walks", provider: "happywan", resolution: "720p", duration: 10 }
    const plain = await ask(generation)
    expect(plain.statusCode, plain.body).toBe(200)
    routeQuote.mockClear()
    const edit = await ask({ ...generation, referenceTaskType: "edit" })
    expect(edit.statusCode, edit.body).toBe(200)
    expect(routeQuote).toHaveBeenCalled()
    expect((edit.json() as { data: Quote }).data.reserve).toBe((plain.json() as { data: Quote }).data.reserve)
  })
})

describe("a declared HappyWan edit on the generation routes (decided 2026-12-09)", () => {
  beforeAll(storeHappyWanRows)
  const TWO = ["https://cdn.example.com/a.mp4", "https://cdn.example.com/b.mp4"]

  it.each(["text-to-video", "generate-video"] as const)("/v1/%s: two clips with an edit are refused before anything is held", async (type) => {
    const { videoQueue } = await import("../../../lib/queue.js")
    const app = await buildApp()
    const params = { prompt: "make it winter", provider: "happywan-prime", resolution: "720p", duration: -1, referenceVideoUrls: TWO, referenceTaskType: "edit" }
    for (const [url, payload] of [
      ["/v1/quote", { type, params }],
      [`/v1/${type}`, params],
    ] as const) {
      const res = await app.inject({ method: "POST", url, payload })
      expect(res.statusCode, `${url}: ${res.body}`).toBe(400)
      expect(res.json().error.code, url).toBe("too_many_references")
    }
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("two clips with no edit declared run as a reference run, as before", async () => {
    const { quote, reserved } = await quoteThenRun("text-to-video", { prompt: "these two meet", provider: "happywan", resolution: "720p", duration: 5, referenceVideoUrls: TWO })
    expect(quote.reserve).toBe(reserved)
    const { videoQueue } = await import("../../../lib/queue.js")
    const [, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(queued).not.toHaveProperty("referenceTaskType")
  })

  it("one clip with an edit and a set length: the clip's own shape, held as the Video to Video edit", async () => {
    const { reserved } = await quoteThenRun("text-to-video", { prompt: "make it winter", provider: "happywan", resolution: "720p", duration: 8, aspectRatio: "16:9", referenceVideoUrls: [CLIP], referenceTaskType: "edit" })
    const { videoQueue } = await import("../../../lib/queue.js")
    const [, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(queued).toMatchObject({ referenceTaskType: "edit", aspectRatio: "adaptive", duration: -1 })
    expect(reserved).toBe(mk((await editBases("happywan")).heldBase))
  })
})
