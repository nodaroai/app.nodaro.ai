import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import { VIDEO_REF_VIDEO_DURATION_LIMITS } from "@nodaro/shared/models"

/**
 * POST /v1/credits/seedance-ref-estimate — the price of a Seedance 2 run with
 * reference video(s), read without creating a job or reserving anything.
 *
 * The provider bills `unit × (input + output)` seconds, so the price depends on
 * the reference clips' real lengths. The estimate probes them exactly as the
 * reservation does and prices them through the reservation's own function, so
 * the number IS what a run of the same request reserves. A clip whose URL is
 * not known yet (its upstream has not produced it) is quoted as the provider's
 * worst case (`credits`, never below the reserve) with the shortest clip as
 * the floor (`min`), and `exact: false`.
 */

const probe = vi.hoisted(() => ({ durations: new Map<string, number>(), calls: [] as string[] }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async (url: string) => {
    probe.calls.push(url)
    const d = probe.durations.get(url)
    if (d === undefined) throw new Error("ffprobe failed")
    return d
  },
}))
// No model_pricing rows: every id prices from STATIC_CREDIT_COSTS.
vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  return { supabase: { from: () => chain } }
})
const settings = vi.hoisted(() => ({ value: { cost_markup_percent: 0 } as Record<string, unknown> }))
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: async () => settings.value }))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))

import { registerSeedanceRefEstimate } from "../seedance-ref-estimate.js"
import { STATIC_CREDIT_COSTS } from "../../billing/credits.js"
import { seedance2RefVideoBaseCreditsFromDurations } from "../../billing/seedance2-ref-video-credits.js"
import { applyServiceMarkup } from "../../billing/service-margin.js"
import { generateOpenApiDoc } from "../../../lib/openapi-registry.js"

const URL_ = "/v1/credits/seedance-ref-estimate"
const CLIP_10 = "https://cdn.example/clip-10.mp4"
const CLIP_4 = "https://cdn.example/clip-4.mp4"
const CLIP_2 = "https://cdn.example/clip-2.mp4"
const CLIP_45 = "https://cdn.example/clip-45.mp4"
const perSec = (res: string) => STATIC_CREDIT_COSTS[`seedance-2-5:8s:${res}-ref`]! / 8

describe("POST /v1/credits/seedance-ref-estimate", () => {
  let app: FastifyInstance

  beforeEach(async () => {
    probe.durations = new Map([[CLIP_10, 10.04], [CLIP_4, 4]])
    probe.calls = []
    settings.value = { cost_markup_percent: 0 }
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      const user = req.headers["x-test-user"]
      if (typeof user === "string") req.userId = user
    })
    registerSeedanceRefEstimate(app)
    await app.ready()
  })
  afterEach(async () => { await app.close() })

  const post = (payload: Record<string, unknown>, user: string | null = "user-a") =>
    app.inject({ method: "POST", url: URL_, payload, headers: user ? { "x-test-user": user } : {} })

  it("requires authentication", async () => {
    const res = await post({ provider: "seedance-2-5", referenceVideoUrls: [CLIP_10] }, null)
    expect(res.statusCode).toBe(401)
  })

  it("an Auto edit of a probed clip: unit × (clip + the clip rounded up plus a second), exact", async () => {
    const res = await post({ provider: "seedance-2-5", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: [CLIP_10] })
    expect(res.statusCode).toBe(200)
    // 10.04 s → 11 s, + 1 s margin = 12 s held out (not the model's 30 s).
    const expected = Math.ceil(perSec("720p") * (10.04 + 12))
    expect(res.json().data).toEqual({ credits: expected, min: expected, exact: true })
    expect(probe.calls).toEqual([CLIP_10])
  })

  it("an Auto run with a clip not produced yet: the worst case (the model's longest clip) as credits, the shortest clip's hold as min", async () => {
    const res = await post({ provider: "seedance-2-5", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: [], unknownReferenceVideos: 1 })
    const { minSec, maxSec } = VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-5"]!
    expect(res.json().data).toEqual({
      credits: Math.ceil(perSec("720p") * (maxSec + 30)),
      min: Math.ceil(perSec("720p") * (minSec + Math.ceil(minSec) + 1)),
      exact: false,
    })
  })

  it("an 8 s run with a 10 s clip bills the output at the longer of the two", async () => {
    const res = await post({ provider: "seedance-2-5", resolution: "720p", duration: 8, referenceVideoUrls: [CLIP_10] })
    expect(res.json().data.credits).toBe(Math.ceil(perSec("720p") * (10.04 + 10.04)))
  })

  it("equals the reservation's own arithmetic, markup applied once at the run's identifier", async () => {
    settings.value = { cost_markup_percent: 40 }
    const res = await post({ provider: "seedance-2-5", resolution: "1080p", duration: 8, referenceVideoUrls: [CLIP_4, CLIP_10] })
    const base = seedance2RefVideoBaseCreditsFromDurations({ provider: "seedance-2-5", resolution: "1080p", outputDurationSec: 8, requestedDuration: 8, referenceTaskType: undefined, durationsSec: [4, 10.04] })
    expect(res.json().data.credits).toBe(applyServiceMarkup(base, settings.value as never, "seedance-2-5:8s:1080p-ref"))
  })

  it("prices an omitted resolution at the 720p a run that names none renders and reserves", async () => {
    for (const provider of ["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5"]) {
      const body = { provider, duration: 8, referenceVideoUrls: [CLIP_4] }
      const unset = await post(body)
      expect(unset.statusCode, provider).toBe(200)
      expect(unset.json(), provider).toStrictEqual((await post({ ...body, resolution: "720p" })).json())
      expect(unset.json().data.credits, provider).toBeGreaterThan((await post({ ...body, resolution: "480p" })).json().data.credits)
    }
    expect((await post({ provider: "seedance-2-5", duration: 8, referenceVideoUrls: [CLIP_4] })).json().data.credits).toBe(Math.ceil(perSec("720p") * (4 + 8)))
  })

  it("prices a draft at 480p whatever resolution it names, or names none", async () => {
    const at480 = Math.ceil(perSec("480p") * (4 + 8))
    for (const resolution of ["1080p", undefined]) {
      const draft = await post({ provider: "seedance-2-5", ...(resolution ? { resolution } : {}), draft: true, duration: 8, referenceVideoUrls: [CLIP_4] })
      expect(draft.json().data.credits, String(resolution)).toBe(at480)
    }
  })

  it("a clip the probe cannot read counts as the provider's worst case — what the reservation holds", async () => {
    const res = await post({ provider: "seedance-2-5", resolution: "720p", duration: 8, referenceVideoUrls: ["https://cdn.example/broken.mp4"] })
    const cap = VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-5"]!.maxSec
    expect(res.json().data).toEqual({ credits: Math.ceil(perSec("720p") * (cap + cap)), min: Math.ceil(perSec("720p") * (cap + cap)), exact: true })
  })

  it("a clip not produced yet: worst case as credits, the shortest clip as min, not exact", async () => {
    const res = await post({ provider: "seedance-2-5", resolution: "720p", duration: 8, referenceVideoUrls: [], unknownReferenceVideos: 1 })
    const { minSec, maxSec } = VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-5"]!
    expect(res.json().data).toEqual({
      credits: Math.ceil(perSec("720p") * (maxSec + maxSec)),
      min: Math.ceil(perSec("720p") * (minSec + 8)),
      exact: false,
    })
    expect(probe.calls).toEqual([])
  })

  it("refuses an out-of-bounds clip with the run's own 400", async () => {
    probe.durations.set(CLIP_10, 45)
    const res = await post({ provider: "seedance-2-5", duration: 8, referenceVideoUrls: [CLIP_10] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("video_too_long")
  })

  it("refuses a HappyWan edit of two clips (one known, one not produced yet) before probing, as the run does (decided 2026-12-09)", async () => {
    const res = await post({ provider: "happywan", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", referenceVideoUrls: [CLIP_10], unknownReferenceVideos: 1 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({
      code: "too_many_references",
      message: "happywan takes at most 1 reference video for an edit (the clip it edits); this request sends 2. Remove 1.",
    })
    expect(probe.calls).toEqual([])
    // One clip is quoted; so are two clips declaring no edit.
    expect((await post({ provider: "happywan", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", referenceVideoUrls: [CLIP_10] })).statusCode).toBe(200)
    expect((await post({ provider: "happywan", resolution: "720p", duration: 5, referenceVideoUrls: [CLIP_10, CLIP_4] })).statusCode).toBe(200)
  })

  // Seedance 2.5 `referenceTaskType` (optional): the quote prices the run the
  // declaration sends, by the run's own rule. An unknown value is ignored —
  // never a 400 that would break an editor that sends something new.
  it("an edit of a measured clip at a stored 5 s is quoted as the run sends it: the Auto edit's price", async () => {
    const edit = await post({ provider: "seedance-2-5", resolution: "720p", duration: 5, referenceTaskType: "edit", referenceVideoUrls: [CLIP_10] })
    const auto = await post({ provider: "seedance-2-5", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: [CLIP_10] })
    expect(edit.statusCode).toBe(200)
    expect(edit.json()).toStrictEqual(auto.json())
    const stored = await post({ provider: "seedance-2-5", resolution: "720p", duration: 5, referenceVideoUrls: [CLIP_10] })
    expect(edit.json()).not.toStrictEqual(stored.json())
  })

  it("an extend at Auto with a 4 s clip is quoted at the 8 s it runs", async () => {
    const extend = await post({ provider: "seedance-2-5", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "extend", referenceVideoUrls: [CLIP_4] })
    const eight = await post({ provider: "seedance-2-5", resolution: "720p", duration: 8, referenceVideoUrls: [CLIP_4] })
    expect(extend.json()).toStrictEqual(eight.json())
  })

  it("the OpenAPI document shows referenceTaskType as an optional enum of the four values", () => {
    const doc = generateOpenApiDoc() as { paths: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: { properties?: Record<string, { enum?: unknown[] }>; required?: string[] } }> } } }> }
    const schema = doc.paths[URL_]?.post?.requestBody?.content?.["application/json"]?.schema
    expect(schema?.properties?.referenceTaskType?.enum).toStrictEqual(["auto", "reference", "edit", "extend"])
    expect(schema?.required ?? []).not.toContain("referenceTaskType")
  })

  it.each([["auto"], ["bogus"], [3], [null]])("referenceTaskType %j: accepted, and the body is the one without the field", async (value) => {
    const body = { provider: "seedance-2-5", resolution: "720p", duration: 5, referenceVideoUrls: [CLIP_10] }
    const asked = await post({ ...body, referenceTaskType: value })
    expect(asked.statusCode).toBe(200)
    expect(asked.json()).toStrictEqual((await post(body)).json())
  })

  it("refuses a provider whose reference-video runs are not priced this way, and an empty request", async () => {
    expect((await post({ provider: "kling", referenceVideoUrls: [CLIP_10] })).statusCode).toBe(400)
    expect((await post({ provider: "seedance-2-5", referenceVideoUrls: [] })).statusCode).toBe(400)
  })

  // MiniMax H3: its default provider bills its clips' seconds at its size's own
  // rate, so the estimate is what its run holds (`computeCredits` on the routes),
  // never the plain row of the output's length.
  it.each([
    ["8 s at 2K", { duration: 8, resolution: "2K" }, 429],
    ["8 s at 768P", { duration: 8, resolution: "768P" }, 264],
    ["nothing set: 6 s at 2K", {}, 358],
    ["a size it does not list: 2K", { duration: 8, resolution: "1080p" }, 429],
  ])("MiniMax H3 with a 4 s clip, %s: the output plus the clip, exact", async (_name, levers, credits) => {
    settings.value = { cost_markup_percent: 10 }
    const res = await post({ provider: "minimax-h3", ...levers, referenceVideoUrls: [CLIP_4], routeService: "text-to-video" })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().data).toEqual({ credits, min: credits, exact: true })
  })

  it("MiniMax H3 with a clip not produced yet: its longest clip as credits, its shortest as min", async () => {
    settings.value = { cost_markup_percent: 10 }
    const h3 = { provider: "minimax-h3", duration: 8, resolution: "2K" }
    // 8 + 15 seconds, and 8 + 2.
    expect((await post({ ...h3, referenceVideoUrls: [], unknownReferenceVideos: 1 })).json().data).toEqual({ credits: 823, min: 358, exact: false })
    // A clip the probe cannot read is held at the longest one.
    expect((await post({ ...h3, referenceVideoUrls: ["https://cdn.example/broken.mp4"] })).json().data).toEqual({ credits: 823, min: 823, exact: true })
  })

  // The model takes 15 s of clips in all, so no set of them can hold more than one 15 s clip does:
  // a figure above that refuses a run the balance covers (the toolbar Run, a published app).
  it.each([
    ["a measured 4 s clip and one not made", { referenceVideoUrls: [CLIP_4], unknownReferenceVideos: 1 }, 501], // 8 + 4 + 2
    ["two not made", { referenceVideoUrls: [], unknownReferenceVideos: 2 }, 429], // 8 + 2 + 2
    ["three not made", { referenceVideoUrls: [], unknownReferenceVideos: 3 }, 501], // 8 + 2 + 2 + 2
    ["one that cannot be read and one not made", { referenceVideoUrls: ["https://cdn.example/broken.mp4"], unknownReferenceVideos: 1 }, 823],
  ])("MiniMax H3's clips count for 15 s together at most: %s", async (_name, clips, min) => {
    settings.value = { cost_markup_percent: 10 }
    const h3 = { provider: "minimax-h3", duration: 8 }
    // 8 + 15 seconds, at 2K and at 768P.
    expect((await post({ ...h3, resolution: "2K", ...clips })).json().data).toEqual({ credits: 823, min, exact: false })
    expect((await post({ ...h3, resolution: "768P", ...clips })).json().data).toMatchObject({ credits: 506, exact: false })
  })

  // Gemini Omni Video and Flash 1.1: an edit costs the seconds of the clip it
  // edits, after the node's trim, and nothing for the output (it follows the clip).
  it.each(["gemini-omni-video", "gemini-omni-flash"])("a %s edit: the row of the clip's seconds, or of the trim's, and a range while the clip is not made yet", async (provider) => {
    settings.value = { cost_markup_percent: 10 }
    const row = (sec: number) => applyServiceMarkup(STATIC_CREDIT_COSTS[`${provider}:1080p:vref:${sec}s`]!, settings.value as never, `${provider}:1080p:vref`)
    const body = { provider, resolution: "1080p", duration: 8 }
    expect((await post({ ...body, referenceVideoUrls: [CLIP_4] })).json().data).toEqual({ credits: 110, min: 110, exact: true })
    expect((await post({ ...body, referenceVideoUrls: [CLIP_10], videoTrimStart: 2, videoTrimEnd: 5 })).json().data).toEqual({ credits: row(3), min: row(3), exact: true })
    expect((await post({ ...body, referenceVideoUrls: [], unknownReferenceVideos: 1 })).json().data).toEqual({ credits: row(10), min: row(1), exact: false })
  })

  // Nothing is left to edit where the trim starts after the clip has ended: its run is refused, so it has no price.
  it.each(["gemini-omni-video", "gemini-omni-flash", "gemini-omni-flash-1-2"])("%s: a trim that starts past the end of its clip is refused, as the run refuses it", async (provider) => {
    const refused = await post({ provider, referenceVideoUrls: [CLIP_4], videoTrimStart: 4 })
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error).toMatchObject({ code: "validation_error", message: expect.stringMatching(/trim starts at 4 s/) })
    expect((await post({ provider, referenceVideoUrls: [CLIP_10], videoTrimStart: 9 })).statusCode).toBe(200)
    expect((await post({ provider, referenceVideoUrls: [], unknownReferenceVideos: 1, videoTrimStart: 9 })).statusCode).toBe(200)
  })

  // MAGI-2: its default route bills no reference clip, its alternate route does
  // (output plus reference-video seconds). With nothing routed here, the
  // estimate is its plain row whatever the clips' lengths, exact — and a seed
  // it still carries (the model is offered without one) changes nothing.
  it("MAGI-2 on its default route: the plain row, exact, a seed or not", async () => {
    settings.value = { cost_markup_percent: 10 }
    for (const payload of [
      { provider: "magi-2", duration: 5, referenceVideoUrls: [CLIP_4] },
      { provider: "magi-2", duration: 5, referenceVideoUrls: [], unknownReferenceVideos: 1, seed: 42, routeService: "text-to-video" },
    ]) {
      const res = await post(payload)
      expect(res.statusCode).toBe(200)
      const row = applyServiceMarkup(STATIC_CREDIT_COSTS["magi-2:5s:1080p"]!, settings.value as Parameters<typeof applyServiceMarkup>[1], "magi-2:5s:1080p")
      expect(row).toBe(220)
      expect(res.json().data).toEqual({ credits: row, min: row, exact: true })
    }
  })

  it("MAGI-2 on the alternate route: priced on its output alone, whatever its clips (a seed ignored)", async () => {
    const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
    const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
    const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
    const { creditsToUsd } = await import("@nodaro/shared/credits")
    const asked: Array<{ outputSec: number; referenceVideoDurationsSec: readonly number[] }> = []
    _resetPluginServicesForTests()
    _resetAlternateRoutePricesForTests()
    setPluginServices({
      alternateRoutes: {
        accepts: () => ({ routeId: "r1" }),
        capable: (model) => model === "magi-2",
        start: async () => ({ taskRef: "t" }),
        poll: async () => ({ state: "running" }),
        prices: () => [{ id: "magi-2:5s:1080p", usd: creditsToUsd(200) }],
        quote: () => null,
        // A route that would bill reference seconds if it were asked about any: none is sent.
        quotePlan: (plan) => {
          asked.push({ outputSec: plan.outputSec, referenceVideoDurationsSec: plan.referenceVideoDurationsSec })
          const billed = plan.outputSec + plan.referenceVideoDurationsSec.reduce((a, b) => a + b, 0)
          return { routeId: "r1", billedSeconds: billed, usd: creditsToUsd(40) * billed }
        },
      },
    })
    settings.value = { cost_markup_percent: 10, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "magi-2": { route: "alternate" } } } }
    try {
      for (const payload of [
        { provider: "magi-2", duration: 5, referenceVideoUrls: [CLIP_4], routeService: "text-to-video" },
        { provider: "magi-2", duration: 5, referenceVideoUrls: [], unknownReferenceVideos: 1, seed: 42, routeService: "text-to-video" },
      ]) {
        const res = await post(payload)
        expect(res.statusCode, JSON.stringify(res.json())).toBe(200)
        expect(res.json().data).toEqual({ credits: 220, min: 220, exact: true })
      }
      expect(asked.every((a) => a.outputSec === 5 && a.referenceVideoDurationsSec.length === 0)).toBe(true)
    } finally {
      _resetPluginServicesForTests()
      _resetAlternateRoutePricesForTests()
    }
  })

  // Muse Video 2.0: its default provider bills its output seconds alone, so with
  // nothing routed the estimate is its plain row whatever its clips — the row
  // its run is held at (an omitted length runs 10 s, Auto is held at 30 s).
  it("Muse Video 2.0 on its default provider: the plain row of the length it is held at, exact, whatever its clips", async () => {
    settings.value = { cost_markup_percent: 10 }
    const charged = (id: string) => applyServiceMarkup(STATIC_CREDIT_COSTS[id]!, settings.value as Parameters<typeof applyServiceMarkup>[1], id)
    const cases: Array<[number | undefined, string, number]> = [
      [undefined, "muse-video-2:10s:720p", 165],
      [10, "muse-video-2:10s:720p", 165],
      [VIDEO_DURATION_AUTO, "muse-video-2:30s:720p", 495],
    ]
    for (const [duration, id, credits] of cases) {
      expect(charged(id)).toBe(credits)
      for (const clips of [
        { referenceVideoUrls: [CLIP_4] },
        { referenceVideoUrls: [CLIP_4, CLIP_10] },
        { referenceVideoUrls: [], unknownReferenceVideos: 1, routeService: "text-to-video" },
      ]) {
        const res = await post({ provider: "muse-video-2", ...(duration !== undefined ? { duration } : {}), ...clips })
        expect(res.statusCode, `${duration} ${JSON.stringify(clips)}: ${res.body}`).toBe(200)
        expect(res.json().data, `${duration} ${JSON.stringify(clips)}`).toEqual({ credits, min: credits, exact: true })
      }
    }
  })

  // Muse Video 2.0 on the alternate route: its routed run is billed on its
  // output seconds alone (measured 2026-12-21: a reference video adds
  // nothing), so the route is asked with no clip lengths and the estimate is
  // exact whatever its clips, measured or not produced yet. The route here
  // bills as the measured route does: the output's seconds; it prices no
  // length outside 4-30 s and no clips past 30 s in all. A run at Auto length
  // is asked as its admission asks it, at the model's own length, which the
  // route does not take: it is never priced on the route.
  describe.each<[string, boolean, { duration: string[] } | undefined]>([
    ["falls back to the default provider", false, undefined],
    ["does not fall back", true, undefined],
    // What the route answers where it does not fall back: the Auto length among the choices it cannot serve.
    ["does not fall back and cannot serve the Auto length", true, { duration: ["auto"] }],
  ])("Muse Video 2.0 on an alternate route that %s (measured 2026-12-21)", (_name, exclusive, cannotServe) => {
    const CLIP_1 = "https://cdn.example/clip-1.mp4"
    const CLIP_26 = "https://cdn.example/clip-26.mp4"
    const CLIP_30 = "https://cdn.example/clip-30.mp4"
    const BROKEN = "https://cdn.example/broken.mp4"
    const asked: Array<{ outputSec: number; referenceVideoDurationsSec: readonly number[] }> = []
    /** Every request the route was asked to take, and every one it was asked to quote. */
    const accepted: Array<{ durationSec?: number; outputSec?: number }> = []
    const quoted: Array<{ outputSec?: number }> = []

    beforeEach(async () => {
      const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
      const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
      const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
      const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
      const { creditsToUsd } = await import("@nodaro/shared/credits")
      probe.durations.set(CLIP_1, 1).set(CLIP_26, 26).set(CLIP_30, 30)
      asked.length = 0
      accepted.length = 0
      quoted.length = 0
      const takesLength = (sec: number | undefined) => typeof sec === "number" && Number.isInteger(sec) && sec >= 4 && sec <= 30
      const takesClips = (secs: readonly number[] | undefined, clips: number) =>
        (secs ?? []).length === clips && (secs ?? []).every((d) => Number.isFinite(d) && d > 0) && (secs ?? []).reduce((a, b) => a + b, 0) <= 30
      // The measured route's bill: the output's seconds; a reference video adds nothing.
      const billed = (outputSec: number, _secs: readonly number[] | undefined) => outputSec
      _resetPluginServicesForTests()
      _resetAlternateRoutePricesForTests()
      _resetRouteChoicesForTests()
      setPluginServices({
        alternateRoutes: {
          accepts: (req) => {
            accepted.push(req)
            return takesLength(req.durationSec) && takesClips(req.referenceVideoDurationsSec, req.referenceVideoUrls.length) ? { routeId: "r1" } : null
          },
          capable: (model) => model === "muse-video-2",
          start: async () => ({ taskRef: "t" }),
          poll: async () => ({ state: "running" }),
          prices: () => [{ id: "muse-video-2:10s:720p", usd: creditsToUsd(150) }],
          quote: (req) => {
            quoted.push(req)
            if (!takesLength(req.outputSec) || !takesClips(req.referenceVideoDurationsSec, req.referenceVideoUrls.length)) return null
            const sec = billed(req.outputSec!, req.referenceVideoDurationsSec)
            return { billedSeconds: sec, usd: creditsToUsd(15) * sec }
          },
          // 15 credits' worth a second of output.
          quotePlan: (plan) => {
            asked.push({ outputSec: plan.outputSec, referenceVideoDurationsSec: plan.referenceVideoDurationsSec })
            if (!takesLength(plan.outputSec) || !takesClips(plan.referenceVideoDurationsSec, plan.referenceVideoDurationsSec.length)) return null
            const sec = billed(plan.outputSec, plan.referenceVideoDurationsSec)
            return { routeId: "r1", billedSeconds: sec, usd: creditsToUsd(15) * sec }
          },
          routeChoices: (model) => (model === "muse-video-2" ? { exclusive, cannotServe: cannotServe ?? {} } : null),
        },
      })
      settings.value = { cost_markup_percent: 10, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "muse-video-2": { route: "alternate" } } } }
    })
    afterEach(async () => {
      const { _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
      const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
      const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
      _resetPluginServicesForTests()
      _resetAlternateRoutePricesForTests()
      _resetRouteChoicesForTests()
    })

    const muse = async (duration: number, clips: string[], unknownReferenceVideos = 0) => {
      const res = await post({ provider: "muse-video-2", duration, referenceVideoUrls: clips, ...(unknownReferenceVideos > 0 ? { unknownReferenceVideos } : {}), routeService: "text-to-video" })
      expect(res.statusCode, res.body).toBe(200)
      return res.json().data as { credits: number; min: number; exact: boolean }
    }

    it("measured clips: the route is asked about the output alone, exact", async () => {
      // 10 s of output beside a 4 s clip: 10 billed seconds, 150 base, 165 charged.
      expect(await muse(10, [CLIP_4])).toEqual({ credits: 165, min: 165, exact: true })
      expect(asked.at(-1)).toEqual({ outputSec: 10, referenceVideoDurationsSec: [] })
    })

    // A clip not produced yet changes nothing: no range, the output's own price, exact; no clip is read or asked.
    it.each([
      ["one clip not produced yet", 10, [], 1],
      ["two clips not produced yet", 10, [], 2],
      ["a measured 4 s clip and one not produced yet", 10, ["clip-4"], 1],
      ["a clip the probe cannot read", 10, ["broken"], 0],
    ])("%s: the output's price, exact", async (_case, duration, named, unknown) => {
      const urls = (named as string[]).map((n) => (n === "broken" ? BROKEN : CLIP_4))
      expect(await muse(duration as number, urls, unknown as number)).toEqual({ credits: 165, min: 165, exact: true })
      expect(asked).toEqual([{ outputSec: duration as number, referenceVideoDurationsSec: [] }])
    })

    // What admission does with the run (video-route-muse-video-2.test.ts holds the two equal): where the route
    // falls back, the default provider runs it at its 30 s row (450 base, 495 charged here) and the estimate is
    // that row, exact whatever the clips (the default provider bills no clip); where it does not, the refusal.
    it.each([
      ["a measured 4 s clip", [CLIP_4], 0, "text-to-video"],
      ["a clip not produced yet", [], 1, "text-to-video"],
      ["a measured 4 s clip and one not produced yet", [CLIP_4], 1, "text-to-video"],
      // The lane the editor names for a node with a start frame.
      ["a measured 4 s clip, beside a start frame", [CLIP_4], 0, "image-to-video"],
    ])("Auto length with %s: never priced on the route", async (_case, clips, unknownReferenceVideos, routeService) => {
      const res = await post({ provider: "muse-video-2", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: clips, ...(unknownReferenceVideos > 0 ? { unknownReferenceVideos } : {}), routeService })
      if (cannotServe) {
        // Not offered right now: refused before the route is asked, as admission refuses it.
        expect(res.statusCode, res.body).toBe(422)
        expect(res.json()).toEqual({ error: { code: "route_cannot_take_request", reason: "choice_not_offered", message: "Auto length isn't available for this model right now. Pick a length.", identifier: "muse-video-2:30s:720p", choice: { setting: "duration", value: "auto" } } })
        expect(accepted).toEqual([])
      } else if (exclusive) {
        expect(res.statusCode, res.body).toBe(422)
        expect(res.json()).toEqual({ error: { code: "route_cannot_take_request", reason: "other", message: "This model can't run this request right now; try another model or setting.", identifier: "muse-video-2:30s:720p" } })
      } else {
        expect(res.statusCode, res.body).toBe(200)
        expect(STATIC_CREDIT_COSTS["muse-video-2:30s:720p"]).toBe(450)
        expect(res.json().data).toEqual({ credits: 495, min: 495, exact: true })
      }
      // The route was asked the request admission asks (Auto as the model's own length, no output seconds),
      // and priced nothing: no plan, no quote of an output length.
      if (!cannotServe) expect(accepted.length).toBeGreaterThan(0)
      for (const req of accepted) {
        expect(req.durationSec).toBe(-1)
        expect(req).not.toHaveProperty("outputSec")
      }
      expect(asked).toEqual([])
      expect(quoted.filter((req) => req.outputSec !== undefined)).toEqual([])
    })

    it("Auto length with no clip: not this estimate's to price (the node's own price stands), as for every length", async () => {
      const res = await post({ provider: "muse-video-2", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: [], routeService: "text-to-video" })
      expect(res.statusCode).toBe(400)
      expect(accepted).toEqual([])
    })

    it("no measured clips' run is priced above the estimate of the clip not produced yet", async () => {
      const unknown = await muse(10, [], 1)
      const twoUnknown = await muse(10, [], 2)
      const withFour = await muse(10, [CLIP_4], 1)
      for (const clips of [[CLIP_1], [CLIP_4], [CLIP_10], [CLIP_26], [CLIP_30]]) {
        const measured = await muse(10, clips)
        expect(measured.exact).toBe(true)
        expect(measured.credits, clips.join()).toBeLessThanOrEqual(unknown.credits)
        // Every clip here is 1 s or longer: at or above the range's low end too.
        expect(measured.credits, clips.join()).toBeGreaterThanOrEqual(unknown.min)
      }
      for (const clips of [[CLIP_1, CLIP_1], [CLIP_4, CLIP_10], [CLIP_4, CLIP_26]]) {
        expect((await muse(10, clips)).credits, clips.join()).toBeLessThanOrEqual(twoUnknown.credits)
      }
      for (const clips of [[CLIP_4, CLIP_1], [CLIP_4, CLIP_10], [CLIP_4, CLIP_26]]) {
        expect((await muse(10, clips)).credits, clips.join()).toBeLessThanOrEqual(withFour.credits)
      }
      // The clips filling 30 s reach it.
      expect((await muse(10, [CLIP_30])).credits).toBe(unknown.credits)
      expect((await muse(10, [CLIP_4, CLIP_26])).credits).toBe(withFour.credits)
    })
  })

  // An edit on HappyWan / HappyWan Prime runs on the default provider only,
  // whatever the model's saved routing says (decided 2026-12-10): routed
  // exclusively, the route hiding the edit, its estimate is the one with
  // nothing routed — a measured clip, a clip the probe cannot read (the worst
  // case, never the routed refusal) and a clip not produced yet alike.
  it("a HappyWan edit with the model routed: exactly the estimate with nothing routed, the route never asked (decided 2026-12-10)", async () => {
    const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
    const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
    const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
    const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
    const { creditsToUsd } = await import("@nodaro/shared/credits")
    const asked: number[] = []
    _resetPluginServicesForTests()
    _resetAlternateRoutePricesForTests()
    _resetRouteChoicesForTests()
    setPluginServices({
      alternateRoutes: {
        accepts: () => ({ routeId: "r1" }),
        capable: (model) => model.startsWith("happywan"),
        start: async () => ({ taskRef: "t" }),
        poll: async () => ({ state: "running" }),
        prices: () => ["happywan", "happywan-prime"].map((m) => ({ id: `${m}:10s:720p`, usd: creditsToUsd(600) })),
        quote: () => null,
        quotePlan: (plan) => {
          const billed = plan.outputSec + plan.referenceVideoDurationsSec.reduce((a, b) => a + Math.ceil(b), 0)
          asked.push(billed)
          return { routeId: "r1", billedSeconds: billed, usd: creditsToUsd(60) * billed }
        },
        routeChoices: (model) => (model.startsWith("happywan") ? { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"] } } : null),
      },
    })
    const exclusive = { route: "alternate", exclusive: true }
    const routed = { cost_markup_percent: 10, video_route_policy: { ...defaultVideoRoutePolicy(), models: { happywan: exclusive, "happywan-prime": exclusive } } }
    try {
      for (const provider of ["happywan", "happywan-prime"]) {
        const edit = { provider, resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", routeService: "text-to-video" }
        for (const body of [
          { ...edit, referenceVideoUrls: [CLIP_10] },
          { ...edit, referenceVideoUrls: ["https://cdn.example/broken.mp4"] },
          { ...edit, referenceVideoUrls: [], unknownReferenceVideos: 1 },
        ]) {
          settings.value = { cost_markup_percent: 10 }
          const plain = await post(body)
          expect(plain.statusCode, plain.body).toBe(200)
          settings.value = routed
          const res = await post(body)
          expect(res.statusCode, `${provider} ${JSON.stringify(body)}: ${res.body}`).toBe(200)
          expect(res.json()).toStrictEqual(plain.json())
        }
        // What the editor asks before the edit's clip is wired (no route service): the edit's range, from
        // the shortest clip to the worst case, exactly as with nothing routed.
        const unwired = { provider, resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", referenceVideoUrls: [], unknownReferenceVideos: 1 }
        settings.value = { cost_markup_percent: 10 }
        const unwiredPlain = await post(unwired)
        expect(unwiredPlain.statusCode, unwiredPlain.body).toBe(200)
        settings.value = routed
        const range = (await post(unwired)).json()
        expect(range).toStrictEqual(unwiredPlain.json())
        expect(range.data.exact).toBe(false)
        // The range is a 2 s clip's edit to a 45 s clip's (the docs page states both ends).
        probe.durations.set(CLIP_2, 2)
        probe.durations.set(CLIP_45, 45)
        expect(range.data.min).toBe((await post({ ...unwired, unknownReferenceVideos: 0, referenceVideoUrls: [CLIP_2] })).json().data.credits)
        expect(range.data.credits).toBe((await post({ ...unwired, unknownReferenceVideos: 0, referenceVideoUrls: [CLIP_45] })).json().data.credits)
        // The clip the probe cannot read is the edit's worst case, as its run holds it: above the measured clip's figure.
        settings.value = routed
        const measured = (await post({ ...edit, referenceVideoUrls: [CLIP_10] })).json().data.credits as number
        expect((await post({ ...edit, referenceVideoUrls: ["https://cdn.example/broken.mp4"] })).json().data.credits).toBeGreaterThan(measured)
      }
      expect(asked).toEqual([])
      // A reference generation of the same model with the same routing is priced on the route.
      const generation = await post({ provider: "happywan", resolution: "720p", duration: 10, referenceTaskType: "reference", referenceVideoUrls: [CLIP_10], routeService: "text-to-video" })
      expect(generation.statusCode, generation.body).toBe(200)
      expect(asked.length).toBeGreaterThan(0)
    } finally {
      _resetPluginServicesForTests()
      _resetAlternateRoutePricesForTests()
      _resetRouteChoicesForTests()
    }
  })

  // A run that declares `reference` with an automatic length is reserved at the
  // model's longest output (Seedance picks a reference's length; only an edit
  // follows its clip), so the estimate prices it there too.
  describe("referenceTaskType", () => {
    const CLIP_5 = "https://cdn.example/clip-5.mp4"
    const CLIP_12 = "https://cdn.example/clip-12.mp4"
    beforeEach(() => {
      probe.durations.set(CLIP_5, 5)
      probe.durations.set(CLIP_12, 12)
    })
    const auto = { provider: "seedance-2-5", resolution: "720p", duration: VIDEO_DURATION_AUTO }
    const worst = (durationsSec: number[]) => seedance2RefVideoBaseCreditsFromDurations({
      provider: "seedance-2-5", resolution: "720p", outputDurationSec: 30, requestedDuration: VIDEO_DURATION_AUTO, referenceTaskType: "reference", durationsSec,
    })

    it("reference + Auto, one 5 s clip at 720p: the worst case, ceil(95 × 35) = 3325 — what the run reserves", async () => {
      const res = await post({ ...auto, referenceTaskType: "reference", referenceVideoUrls: [CLIP_5] })
      expect(res.statusCode).toBe(200)
      expect(worst([5])).toBe(Math.ceil(perSec("720p") * 35))
      expect(res.json().data).toStrictEqual({ credits: worst([5]), min: worst([5]), exact: true })
    })

    it("reference + Auto, two clips: the longest output, both clips as input", async () => {
      const res = await post({ ...auto, referenceTaskType: "reference", referenceVideoUrls: [CLIP_5, CLIP_12] })
      expect(res.json().data).toStrictEqual({ credits: worst([5, 12]), min: worst([5, 12]), exact: true })
    })

    it("reference + Auto with a clip not produced yet: the worst case, and the least is the longest output with the shortest clip", async () => {
      const res = await post({ ...auto, referenceTaskType: "reference", referenceVideoUrls: [], unknownReferenceVideos: 1 })
      const { minSec, maxSec } = VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-5"]!
      expect(res.json().data).toStrictEqual({ credits: worst([maxSec]), min: worst([minSec]), exact: false })
      // Undeclared, the least is the edit hold of the shortest clip.
      const plain = await post({ ...auto, referenceVideoUrls: [], unknownReferenceVideos: 1 })
      expect(plain.json().data).toStrictEqual({ credits: worst([maxSec]), min: Math.ceil(perSec("720p") * (minSec + Math.ceil(minSec) + 1)), exact: false })
    })

    it("anything else answers exactly what the request without the field answers", async () => {
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ ...auto, referenceVideoUrls: [CLIP_5] }, "edit"],
        [{ ...auto, referenceVideoUrls: [CLIP_5] }, "auto"],
        [{ ...auto, duration: 8, referenceVideoUrls: [CLIP_5] }, "extend"],
        [{ ...auto, duration: 8, referenceVideoUrls: [CLIP_5] }, "reference"],
        [{ ...auto, provider: "seedance-2", referenceVideoUrls: [CLIP_5] }, "reference"],
        [{ ...auto, referenceVideoUrls: [], unknownReferenceVideos: 1 }, "edit"],
      ]
      for (const [body, referenceTaskType] of cases) {
        const declared = await post({ ...body, referenceTaskType })
        const plain = await post(body)
        expect(declared.statusCode, `${referenceTaskType} ${JSON.stringify(body)}`).toBe(200)
        expect(declared.json(), `${referenceTaskType} ${JSON.stringify(body)}`).toStrictEqual(plain.json())
      }
    })

    it("a draft answers what the same request at 480p without Draft answers — reference + Auto at the worst case", async () => {
      const body = { ...auto, referenceVideoUrls: [CLIP_5] }
      for (const referenceTaskType of ["reference", "edit", "extend"]) {
        const draft = await post({ ...body, draft: true, referenceTaskType })
        expect(draft.statusCode, referenceTaskType).toBe(200)
        expect(draft.json(), referenceTaskType).toStrictEqual((await post({ ...body, resolution: "480p", referenceTaskType })).json())
      }
      const worst480 = seedance2RefVideoBaseCreditsFromDurations({
        provider: "seedance-2-5", resolution: "480p", outputDurationSec: 30, requestedDuration: VIDEO_DURATION_AUTO, referenceTaskType: "reference", durationsSec: [5],
      })
      expect((await post({ ...body, draft: true, referenceTaskType: "reference" })).json().data).toStrictEqual({ credits: worst480, min: worst480, exact: true })
    })

    // An unknown value is taken off the body and priced as Auto, never a 400
    // (`ignoringUnknownTaskType`: an editor newer than this server keeps its price).
    it("a value outside the vocabulary is ignored: the answer of the request without the field", async () => {
      const asked = await post({ ...auto, referenceTaskType: "Edit", referenceVideoUrls: [CLIP_5] })
      expect(asked.statusCode).toBe(200)
      expect(asked.json()).toStrictEqual((await post({ ...auto, referenceVideoUrls: [CLIP_5] })).json())
    })
  })
})
