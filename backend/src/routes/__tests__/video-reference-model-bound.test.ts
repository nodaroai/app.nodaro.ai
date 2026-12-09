import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

// ---------------------------------------------------------------------------
// The video routes hold each request's reference lists to the model it names
// (decided 2026-12-09): the model's own cap, never below the legacy floor of 30
// images / 10 videos / 10 audio clips. Adding HappyWan (50 images) must not
// change what any other model does with a request, so a Seedance 2.5 request
// with 31 images is still the 400 the flat bound gave, before anything is
// held, while HappyWan takes its 50 and is refused at 51. Driven through the
// real routes, so the API, MCP (which injects into them) and the editor's
// single-node Run (which posts to them) all answer alike.
// ---------------------------------------------------------------------------

vi.mock("../../lib/config.js", () => ({
  config: { EDITION: "cloud" },
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  isCloud: () => true,
  hasAdmin: () => true,
}))
vi.mock("../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
vi.mock("../../lib/app-settings.js", () => ({
  getAppSettings: vi.fn(() => Promise.resolve({ cost_markup_percent: 0 })),
}))
vi.mock("../../lib/url-validator.js", () => ({
  safeUrlSchema: z.string().url(),
}))
vi.mock("../../providers/video/ffmpeg-utils.js", () => ({
  probeMediaDuration: vi.fn(() => Promise.resolve(5)),
}))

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
})

type Route = "generate-video" | "text-to-video"

// The two route modules load once, before any request is timed: their module
// graph is large, and a cold load on a busy host can take longer than one
// test's own limit.
let generateVideoRoutes: typeof import("../generate-video.js").generateVideoRoutes
let textToVideoRoutes: typeof import("../text-to-video.js").textToVideoRoutes
beforeAll(async () => {
  ;({ generateVideoRoutes } = await import("../generate-video.js"))
  ;({ textToVideoRoutes } = await import("../text-to-video.js"))
}, scaledTimeout(60_000))

async function buildApp(which: Route): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    ;(req as any).userId = "u-1"
    ;(req as any).isAppRun = false
  })
  await (which === "generate-video" ? generateVideoRoutes(app) : textToVideoRoutes(app))
  return app
}

const images = (n: number): string[] => Array.from({ length: n }, (_, i) => `https://r2.example.com/ref-${i + 1}.png`)

async function send(which: Route, provider: string, referenceImageUrls: string[]) {
  const app = await buildApp(which)
  const res = await app.inject({
    method: "POST",
    url: `/v1/${which}`,
    payload: { provider, prompt: "the two of them walk on", resolution: "720p", duration: 5, referenceImageUrls },
  })
  await app.close()
  return res
}

describe.each(["generate-video", "text-to-video"] as const)("/v1/%s: each model's reference images are held to max(its own cap, the legacy floor)", (which) => {
  it("Seedance 2.5 with 31 images: the same 400 the flat bound gave, nothing held", async () => {
    const res = await send(which, "seedance-2-5", images(31))
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toBe("referenceImageUrls: Too big: expected array to have <=30 items")
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    expect(fakeJobUpsert).not.toHaveBeenCalled()
  })

  it("Seedance 2.0, capped at 9, still takes a list up to the floor of 30 and keeps its first ones", async () => {
    const res = await send(which, "seedance-2", images(30))
    expect(res.statusCode).toBe(200)
    expect(reserveSpy).toHaveBeenCalledTimes(1)
  })

  it("HappyWan with 50 images is accepted and held", async () => {
    const res = await send(which, "happywan", images(50))
    expect(res.statusCode).toBe(200)
    expect(reserveSpy).toHaveBeenCalledTimes(1)
  })

  it("HappyWan with 51 images is a 400, reported once, nothing held", async () => {
    const res = await send(which, "happywan", images(51))
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toBe("referenceImageUrls: Too big: expected array to have <=50 items")
    expect(reserveSpy).not.toHaveBeenCalled()
    expect(fakeJobInsert).not.toHaveBeenCalled()
    expect(fakeJobUpsert).not.toHaveBeenCalled()
  })
})
