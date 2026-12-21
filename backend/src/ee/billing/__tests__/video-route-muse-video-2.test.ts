// @test-units-by-name it names only Muse Video 2.0 price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Muse Video 2.0 on the alternate route, at ADMISSION (video-route-admission.ts):
 *  - the request is decided and priced exactly as its routed send is built
 *    (providers/kie/video.ts `runMuseVideo2`): the model has no frame field,
 *    so a start frame joins the reference images on both routes, named in the
 *    prompt as the opening frame; an end frame is not sent;
 *  - always 720p (its one resolution), the snapped whole-second length or Auto;
 *  - a seed it still carries is ignored, never a refusal;
 *  - the hold is the route's quote: without a reference video, the listed row
 *    of its output length (15 credits a second, decided 2026-12-19), reference
 *    images and audio adding nothing; with one, the route is assumed to bill
 *    the clips' seconds as well (decided 2026-12-20), and the run's price
 *    correction is kept under a key of its own;
 *  - a request naming no shape follows its start frame's measured shape;
 *  - an Auto length is asked as the model's own (-1), which the route does not
 *    take: such a run never runs on the route, and no estimate prices it
 *    there (each gives admission's answer: the default provider's price, or
 *    its refusal);
 *  - while a clip is not produced yet, the estimates' highest price is never
 *    below what admission holds for any clip lengths the model takes, on a
 *    route that falls back to the default provider and on one that does not.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => (table === "jobs" ? { data: h.job, error: null } : { data: null, error: null }),
        update: (row: Record<string, unknown>) => {
          if (table === "jobs" && row.input_data && h.job) h.job = { ...h.job, input_data: row.input_data }
          return { eq: async () => ({ error: null }) }
        },
      }
      return chain
    },
  },
}))
/** Each reference clip's measured length: 3 s unless named. */
const clipLengths = vi.hoisted(() => new Map<string, number>())
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map((u) => clipLengths.get(String(u)) ?? 3) }))
// The route's answers are published nowhere here.
vi.mock("@/lib/video-route-policy-store.js", async (orig) => ({ ...(await orig<typeof import("../../../lib/video-route-policy-store.js")>()), updateSettingsRow: async () => undefined }))
/** A frame's measured size, as admission and the send both read it (`probeMuseVideo2FrameAspect`): only PORTRAIT is readable here. */
const PORTRAIT = "https://cdn.example/portrait.png"
const probed = vi.hoisted(() => ({ urls: [] as string[] }))
vi.mock("@/lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: async (url: string) => {
    probed.urls.push(url)
    return url === "https://cdn.example/portrait.png" ? { size: { width: 720, height: 1280 } } : {}
  },
}))

// The frame fit downloads and reshapes; here it leaves both frames as they came, so the dispatch step's own decision is what is read.
vi.mock("@/lib/video-frame-fit.js", () => ({ prepareVideoFrames: async () => ({ applied: [] }) }))

const { admitRoutedVideo, estimateRoutedNode, quoteRoutedVideo, routedRefVideoEstimate } = await import("../video-route-admission.js")
const { applyFrameFitAndDelivery } = await import("../../../lib/video-frame-dispatch.js")
const { admissionRouteRequest, seatedLikeTheProvider } = await import("../video-route-request.js")
const { STATIC_CREDIT_COSTS } = await import("../credits.js")
const { routeUsdToBaseCredits } = await import("../video-route-pricing.js")
const { applyServiceMarkup } = await import("../service-margin.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { alternateRouteRequestOf } = await import("../../../lib/alternate-route-request.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { routeRefusalBody } = await import("../../../lib/video-route-refusal.js")
const { hiddenRouteChoiceGraphRefusal } = await import("../../../lib/route-choice-refusal.js")
const { routeChoicesNow } = await import("../../../lib/route-choices.js")
const { currentRouteView } = await import("../../../lib/alternate-route-prices.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
const { VIDEO_REF_VIDEO_DURATION_LIMITS } = await import("@nodaro/shared/models")
const { VIDEO_DURATION_AUTO } = await import("@nodaro/shared/model-catalog")
const { buildMuseVideo2Request } = await import("../../../providers/kie/muse-video-2.js")
const { museVideo2RoutedBody } = await import("../../../providers/kie/routed-bodies.js")
const { creditsToUsd } = await import("@nodaro/shared/credits")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest
type RouteService = import("../../../lib/private-plugins/types.js").PluginAlternateRoutesService

const JOB = "33333333-3333-4333-8333-333333333333"
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"
const REF = "https://cdn.example/ref.png"
const CLIP = "https://cdn.example/clip.mp4"
const VOICE = "https://cdn.example/voice.mp3"
/**
 * The route's rule for these tests: 15 credits' worth a second of output, and
 * the same a second of reference video (assumed billed, decided 2026-12-20);
 * reference images and audio add nothing.
 */
const perSecondUsd = creditsToUsd(15)
const quoted: AltRequest[] = []
/** Every request the route was asked to take (its `accepts`). */
const asked: AltRequest[] = []
/** Every plan the route was asked to price (its `quotePlan`). */
const planned: Array<{ outputSec: number; referenceVideoDurationsSec: readonly number[] }> = []

/**
 * What the route takes, as it judges a request: a whole-second length of
 * 4-30 s, and reference clips each measured and longer than 0 s, within the
 * model's 30 s in all. It refuses anything else: it is never asked to bill a
 * clip of 0 s, or a length the model picks itself (-1).
 */
const takesLength = (sec: number | undefined) => typeof sec === "number" && Number.isInteger(sec) && sec >= 4 && sec <= 30
const takesClips = (secs: readonly number[] | undefined, clips: number) => {
  const lengths = secs ?? []
  const total = lengths.reduce((a, b) => a + b, 0)
  return lengths.length === clips && lengths.every((d) => Number.isFinite(d) && d > 0) && total <= VIDEO_REF_VIDEO_DURATION_LIMITS["muse-video-2"]!.maxTotalSec!
}
const sum = (secs: readonly number[] | undefined) => (secs ?? []).reduce((a, b) => a + b, 0)

/**
 * The route's answer for the model: `exclusive` when it does not fall back to
 * the default provider, and the choices it cannot serve (`cannotServe`, which
 * a route gives only where it does not fall back).
 */
type RouteAnswer = { exclusive: boolean; cannotServe?: { duration: string[] } }

/** The route, and its answer for the model when one is given. */
function museRoute(answer?: RouteAnswer): RouteService {
  return {
    // No frame field and 720p only, as the model's own schema.
    accepts: (req: AltRequest) => {
      asked.push(req)
      return req.firstFrameUrl || req.lastFrameUrl || req.resolution !== "720p" || !takesLength(req.durationSec) || !takesClips(req.referenceVideoDurationsSec, req.referenceVideoUrls.length) ? null : { routeId: "r1" }
    },
    capable: (model: string) => model === "muse-video-2",
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    prices: () => [{ id: "muse-video-2:10s:720p", usd: perSecondUsd * 10 }],
    // The route's bill: the output's seconds, plus the reference videos' seconds.
    quote: (req: AltRequest) => {
      quoted.push(req)
      if (!takesLength(req.outputSec) || !takesClips(req.referenceVideoDurationsSec, req.referenceVideoUrls.length)) return null
      const billed = req.outputSec! + sum(req.referenceVideoDurationsSec)
      return { billedSeconds: billed, usd: perSecondUsd * billed }
    },
    quotePlan: (plan: { resolution: string; outputSec: number; referenceVideoDurationsSec: readonly number[] }) => {
      planned.push(plan)
      if (plan.resolution !== "720p" || !takesLength(plan.outputSec) || !takesClips(plan.referenceVideoDurationsSec, plan.referenceVideoDurationsSec.length)) return null
      const billed = plan.outputSec + sum(plan.referenceVideoDurationsSec)
      return { routeId: "r1", billedSeconds: billed, usd: perSecondUsd * billed }
    },
    ...(answer ? { routeChoices: (model: string) => (model === "muse-video-2" ? { exclusive: answer.exclusive, cannotServe: answer.cannotServe ?? {} } : null) } : {}),
  }
}

beforeEach(() => {
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "muse-video-2": { route: "alternate" } } } }
  h.job = null
  quoted.length = 0
  asked.length = 0
  planned.length = 0
  probed.urls.length = 0
  clipLengths.clear()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
  setPluginServices({ alternateRoutes: museRoute() })
})

const admit = (input: Record<string, unknown>, jobType = "image-to-video", priceId = "muse-video-2:10s:720p") => {
  h.job = { job_type: jobType, parent_job_id: null, input_data: { provider: "muse-video-2", ...input } }
  return admitRoutedVideo({ jobId: JOB, priceId })
}

/** The request the routed send is built from, exactly as `runMuseVideo2` builds it. */
function sentRequest(input: { prompt: string; duration: number; aspectRatio?: string; imageUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[]; referenceVideoUrls?: string[]; referenceAudioUrls?: string[] }, frameAspectRatio?: string): AltRequest {
  const { input: body } = buildMuseVideo2Request({
    prompt: input.prompt, durationSec: input.duration, aspectRatio: input.aspectRatio, frameAspectRatio,
    startFrameUrl: input.imageUrl, endFrameUrl: input.endFrameUrl,
    referenceImageUrls: input.referenceImageUrls, referenceVideoUrls: input.referenceVideoUrls, referenceAudioUrls: input.referenceAudioUrls,
  })
  return alternateRouteRequestOf(museVideo2RoutedBody(body), { jobId: JOB, jobType: "image-to-video", model: "muse-video-2", parent: null })!
}

/**
 * The request the routed send is built from when the run goes through the
 * dispatch step first (`applyFrameFitAndDelivery`, every video dispatch path),
 * then `runMuseVideo2`: what the dispatch hands on is what the runner builds from.
 */
async function dispatchedSentRequest(input: { prompt: string; duration: number; aspectRatio?: string; imageUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[]; frameDelivery?: "auto" | "frame" | "reference" }): Promise<AltRequest> {
  const dispatched = await applyFrameFitAndDelivery({
    model: "muse-video-2",
    imageUrl: input.imageUrl,
    endFrameUrl: input.endFrameUrl,
    prompt: input.prompt,
    options: { aspectRatio: input.aspectRatio, resolution: "720p", frameDelivery: input.frameDelivery, referenceImageUrls: input.referenceImageUrls },
  })
  const { input: body } = buildMuseVideo2Request({
    prompt: dispatched.prompt ?? "", durationSec: input.duration, aspectRatio: input.aspectRatio,
    startFrameUrl: dispatched.imageUrl, endFrameUrl: dispatched.endFrameUrl,
    referenceImageUrls: dispatched.options?.referenceImageUrls,
  })
  return alternateRouteRequestOf(museVideo2RoutedBody(body), { jobId: JOB, jobType: "image-to-video", model: "muse-video-2", parent: null })!
}

const wire = (r: AltRequest) => ({
  prompt: r.prompt, firstFrameUrl: r.firstFrameUrl, lastFrameUrl: r.lastFrameUrl,
  referenceImageUrls: r.referenceImageUrls, referenceVideoUrls: r.referenceVideoUrls, referenceAudioUrls: r.referenceAudioUrls,
  resolution: r.resolution, durationSec: r.durationSec, aspectRatio: r.aspectRatio, generateAudio: r.generateAudio,
})

describe("Muse Video 2.0 admission is the routed send", () => {
  it("a lone start frame is asked as the one reference image, named as the opening frame; the hold is the listed 10 s row", async () => {
    const admitted = await admit({ prompt: "a cat walks", duration: 10, imageUrl: FRAME })
    expect(admitted).not.toBeNull()
    const req = quoted.at(-1)!
    expect(req.firstFrameUrl).toBeUndefined()
    expect(req.referenceImageUrls).toEqual([FRAME])
    expect(req.prompt).toBe("a cat walks\n\nUse @image_1 as the opening (first) frame of the video.")
    expect(req).toMatchObject({ resolution: "720p", durationSec: 10, outputSec: 10, aspectRatio: "16:9", generateAudio: true })
    // 150 base (the 10 s row, 15 a second); the hold is that row's charged price.
    expect(STATIC_CREDIT_COSTS["muse-video-2:10s:720p"]).toBe(150)
    expect(STATIC_CREDIT_COSTS["muse-video-2"]).toBe(150)
    expect(admitted!.holdCredits).toBe(165)
  })

  it.each([
    ["a lone start frame", { imageUrl: FRAME }],
    ["a start and an end frame (the end frame is not sent)", { imageUrl: FRAME, endFrameUrl: END }],
    ["a start frame beside a reference image", { imageUrl: FRAME, referenceImageUrls: [REF] }],
    ["every kind of reference", { referenceImageUrls: [REF], referenceVideoUrls: [CLIP], referenceAudioUrls: [VOICE] }],
    ["text only", {}],
  ])("%s: the request decided and priced at admission is the one the send builds", async (_name, wired) => {
    const input = { prompt: "she turns to @image_1 and smiles", duration: 7, aspectRatio: "9:16", ...wired }
    await admit(input, "image-to-video", "muse-video-2:7s:720p")
    expect(wire(quoted.at(-1)!)).toEqual(wire(sentRequest(input)))
    expect(quoted.at(-1)!.lastFrameUrl).toBeUndefined()
  })

  it.each([
    ["a start and an end frame", { imageUrl: FRAME, endFrameUrl: END }],
    ["a lone start frame", { imageUrl: FRAME }],
    ["a start frame beside a reference image", { imageUrl: FRAME, referenceImageUrls: [REF] }],
  ])("frame delivery asked as 'reference', %s: admission's request is the one the dispatched send builds", async (_name, wired) => {
    const input = { prompt: "she turns to @image_1 and smiles", duration: 7, aspectRatio: "9:16", frameDelivery: "reference" as const, ...wired }
    await admit(input, "image-to-video", "muse-video-2:7s:720p")
    const sent = await dispatchedSentRequest(input)
    expect(wire(quoted.at(-1)!)).toEqual(wire(sent))
    // The model takes no end frame: never sent, as a frame or as a reference image.
    expect(sent.referenceImageUrls).not.toContain(END)
    expect(sent.prompt).not.toContain("closing")
  })

  it("asks 720p whatever the input says, at the snapped whole-second length", () => {
    const req = (input: Record<string, unknown>) => seatedLikeTheProvider(admissionRouteRequest({ jobId: JOB, jobType: "text-to-video", model: "muse-video-2", parent: null, service: "text-to-video", input }))
    expect(req({ prompt: "p", duration: 10, resolution: "1080p" }).resolution).toBe("720p")
    expect(req({ prompt: "p" })).toMatchObject({ resolution: "720p", durationSec: 10, aspectRatio: "16:9" })
    expect(req({ prompt: "p", duration: 2 })).toMatchObject({ durationSec: 4, outputSec: 4 })
    expect(req({ prompt: "p", duration: 31 })).toMatchObject({ durationSec: 30, outputSec: 30 })
  })

  it("a seed it still carries is ignored, never a refusal", async () => {
    const admitted = await admit({ prompt: "a cat walks", duration: 10, seed: 42 }, "text-to-video")
    expect(admitted?.holdCredits).toBe(165)
    expect(quoted.at(-1)).not.toHaveProperty("seed")
  })

  it("worked example: 10 s of output with a 3 s reference video is held as 13 billed seconds, its price correction keyed apart (decided 2026-12-20)", async () => {
    const admitted = await admit({ prompt: "dance like @video_1", duration: 10, referenceVideoUrls: [CLIP] }, "text-to-video")
    expect(quoted.at(-1)!.referenceVideoDurationsSec).toEqual([3])
    // 13 billed seconds: 195, rounded up to the route's step: 200 base, 220 charged at this file's settings.
    expect(routeUsdToBaseCredits(perSecondUsd * 13)).toBe(200)
    expect(admitted!.holdCredits).toBe(applyServiceMarkup(200, h.settings as Parameters<typeof applyServiceMarkup>[1], "muse-video-2:10s:720p"))
    expect(admitted!.holdCredits).toBe(220)
    expect(admitted!.stamp.factorKey).toBe("muse-video-2:720p:ref:generate")
    // 30 s with the same clip: 33 billed seconds, 495 rounded up to 500 base, 550 charged.
    expect((await admit({ prompt: "dance like @video_1", duration: 30, referenceVideoUrls: [CLIP] }, "text-to-video", "muse-video-2:30s:720p"))!.holdCredits).toBe(550)
  })

  it("without a reference video the hold is the listed row and the correction key the run's own: reference images and audio add nothing", async () => {
    const admitted = await admit({ prompt: "she sings to @image_1", duration: 30, referenceImageUrls: [REF], referenceAudioUrls: [VOICE] }, "text-to-video", "muse-video-2:30s:720p")
    expect(quoted.at(-1)!.referenceVideoDurationsSec).toBeUndefined()
    // The 30 s row: 450 base, 495 charged.
    expect(STATIC_CREDIT_COSTS["muse-video-2:30s:720p"]).toBe(450)
    expect(admitted!.holdCredits).toBe(495)
    expect(admitted!.stamp.factorKey).toBe("muse-video-2:720p:noref:generate")
  })
})

describe("Muse Video 2.0 admission asks the shape its send follows", () => {
  it("a start frame and no ratio named: asked at the frame's measured shape (9:16), the request the send builds", async () => {
    const input = { prompt: "she turns and smiles", duration: 10, imageUrl: PORTRAIT }
    await admit(input)
    const req = quoted.at(-1)!
    expect(req.aspectRatio).toBe("9:16")
    expect(wire(req)).toEqual(wire(sentRequest(input, "9:16")))
    expect(probed.urls).toEqual([PORTRAIT])
  })

  it("a named ratio wins, and the frame is not measured", async () => {
    await admit({ prompt: "p", duration: 10, imageUrl: PORTRAIT, aspectRatio: "1:1" })
    expect(quoted.at(-1)!.aspectRatio).toBe("1:1")
    expect(probed.urls).toEqual([])
  })

  it("no frame (references only): the 16:9 default, nothing measured", async () => {
    await admit({ prompt: "p", duration: 10, referenceImageUrls: [PORTRAIT] }, "text-to-video")
    expect(quoted.at(-1)!.aspectRatio).toBe("16:9")
    expect(probed.urls).toEqual([])
  })

  it("a frame that cannot be measured: the 16:9 default, as the send", async () => {
    await admit({ prompt: "p", duration: 10, imageUrl: FRAME })
    expect(quoted.at(-1)!.aspectRatio).toBe("16:9")
  })
})

/** The plain row's charged price (what the default provider holds). */
const chargedRow = (id: string) => applyServiceMarkup(STATIC_CREDIT_COSTS[id]!, h.settings as Parameters<typeof applyServiceMarkup>[1], id)

/** Puts the route back with `answer` (whether it falls back to the default provider). */
function routeWith(answer: RouteAnswer): void {
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
  setPluginServices({ alternateRoutes: museRoute(answer) })
}

describe("Muse Video 2.0 at Auto length is never run on the route", () => {
  it("asked at the model's own length (-1, no output seconds), which the route does not take: refused where it does not fall back, the default provider's run where it does", async () => {
    const input = { prompt: "dance like @video_1", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: [CLIP] }
    // The route says nothing of the model (no fallback): refused, nothing quoted or held.
    await expect(admit(input, "text-to-video", "muse-video-2:30s:720p")).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
    expect(asked.at(-1)).toMatchObject({ durationSec: -1, referenceVideoDurationsSec: [3] })
    expect(asked.at(-1)).not.toHaveProperty("outputSec")
    expect(quoted).toEqual([])
    routeWith({ exclusive: true })
    await expect(admit(input, "text-to-video", "muse-video-2:30s:720p")).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
    // Falls back: the default provider runs it, held at its 30 s row (null: "hold as always").
    routeWith({ exclusive: false })
    expect(await admit(input, "text-to-video", "muse-video-2:30s:720p")).toBeNull()
    expect(chargedRow("muse-video-2:30s:720p")).toBe(495)
    expect(quoted).toEqual([])
  })
})

/**
 * The hold of a Muse run whose reference clips measure `secs`: the route's
 * when it takes the run, the default provider's row when it declines it and
 * falls back, "refused" when it declines it and does not.
 */
async function heldFor(secs: readonly number[], duration: number, priceId: string): Promise<number | "refused"> {
  const urls = secs.map((_, i) => `https://cdn.example/measured-${i}.mp4`)
  urls.forEach((u, i) => clipLengths.set(u, secs[i]!))
  try {
    const admitted = await admit({ prompt: "dance like @video_1", duration, referenceVideoUrls: urls }, "text-to-video", priceId)
    return admitted ? admitted.holdCredits : chargedRow(priceId)
  } catch (err) {
    if ((err as Error).name === "RouteCannotTakeRequestError") return "refused"
    throw err
  }
}

const refEstimate = (duration: number, durationsSec: number[], unknownClips: number) =>
  routedRefVideoEstimate({ provider: "muse-video-2", duration, durationsSec, unknownClips, routeService: "text-to-video" })

describe.each([
  ["falls back to the default provider", { exclusive: false }],
  ["does not fall back", { exclusive: true }],
])("Muse Video 2.0 with a clip not measured yet, on a route that %s: the estimate never quotes below what admission holds", (_name, answer) => {
  beforeEach(() => routeWith(answer))

  // 10 s of output beside the clips, held as this file's route bills it: a 1 s clip makes 11 billed seconds
  // (held at 187), the clips filling 30 s make 40 (held at 660).
  it.each([
    ["one clip not produced yet", [], 1, { credits: 660, min: 187 }, [[0.5], [1], [4], [10.04], [26], [30]]],
    ["two clips not produced yet", [], 2, { credits: 660, min: 198 }, [[0.5, 0.5], [1, 1], [4, 10.04], [15, 15], [29, 1], [0.25, 29.75]]],
    ["a measured 4 s clip and one not produced yet", [4], 1, { credits: 660, min: 253 }, [[4, 0.5], [4, 1], [4, 10.04], [4, 26]]],
    ["a clip the probe could not read (counted as not measured)", [Number.NaN], 0, { credits: 660, min: 187 }, [[0.5], [1], [4], [26], [30]]],
  ])("%s: a range up to the clips filling 30 s, at or above every hold", async (_case, durationsSec, unknownClips, expected, realLengths) => {
    const est = await refEstimate(10, durationsSec as number[], unknownClips as number)
    expect(est).toEqual({ ...expected, exact: false })
    const measured = (durationsSec as number[]).filter((d) => Number.isFinite(d)).length
    const holds: number[] = []
    for (const secs of realLengths as number[][]) {
      const held = await heldFor(secs, 10, "muse-video-2:10s:720p")
      expect(held, JSON.stringify(secs)).not.toBe("refused")
      holds.push(held as number)
      expect(held, JSON.stringify(secs)).toBeLessThanOrEqual(est!.credits)
      // The range's low end is the run whose clips not produced yet are 1 s each; a shorter clip holds below it.
      if (secs.slice(measured).every((d) => d >= 1)) expect(held, JSON.stringify(secs)).toBeGreaterThanOrEqual(est!.min)
    }
    // The clips filling the model's 30 s in all reach the estimate's highest price.
    expect(Math.max(...holds)).toBe(est!.credits)
  })

  it("a workflow node's run estimate: the most its run can be held at, never a refusal for the clip not produced yet", () => {
    const run = videoNodeRunOf("generate-video", { provider: "muse-video-2", prompt: "p", duration: 10 }, { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false })!
    const est = estimateRoutedNode({
      run, clipsSec: [], unknownClips: 1, imageRefCount: 0, audioRefCount: 0,
      priceId: "muse-video-2:10s:720p", settings: h.settings as never, view: currentRouteView(),
      fallsBackToDefault: () => !answer.exclusive,
    })
    expect(est).toEqual({ kind: "route", credits: 660 })
  })
})

/** What admission does with a refusal, as the estimate endpoint answers it (its status and body). */
const answered = (err: unknown) => ({ status: (err as { status: number }).status, body: routeRefusalBody(err as never) as { error: Record<string, unknown> } })

/** The refusal a call ends in (a test fails when it ends in anything else). */
async function refusalOf(call: () => unknown): Promise<unknown> {
  try {
    await call()
  } catch (err) {
    expect((err as Error).name).toBe("RouteCannotTakeRequestError")
    return err
  }
  throw new Error("expected a refusal")
}

describe.each<[string, RouteAnswer]>([
  ["falls back to the default provider", { exclusive: false }],
  ["does not fall back", { exclusive: true }],
  // What the route answers where it does not fall back: the Auto length among the choices it cannot serve.
  ["does not fall back and cannot serve the Auto length", { exclusive: true, cannotServe: { duration: ["auto"] } }],
])("Muse Video 2.0 at Auto length, on a route that %s: every estimate says what admission does with the run", (_name, answer) => {
  beforeEach(() => routeWith(answer))
  const AUTO_ROW = "muse-video-2:30s:720p"
  const hidesAuto = answer.cannotServe !== undefined

  /**
   * The workflow estimate of a Generate Video node at Auto with these clips, as
   * it reads each node (credits.ts): a choice not offered right now is refused
   * first, then the routed estimate.
   */
  const workflowEstimate = async (clipsSec: number[], unknownClips: number) => {
    const node = { id: "gv", type: "generate-video", data: { provider: "muse-video-2", prompt: "p", duration: VIDEO_DURATION_AUTO } }
    const hidden = hiddenRouteChoiceGraphRefusal({ nodes: [node], edges: [], judge: [node] }, await routeChoicesNow())
    if (hidden) throw hidden
    return estimateRoutedNode({
      run: videoNodeRunOf("generate-video", node.data, { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false })!,
      clipsSec, unknownClips, imageRefCount: 0, audioRefCount: 0,
      priceId: AUTO_ROW, settings: h.settings as never, view: currentRouteView(),
      fallsBackToDefault: () => !answer.exclusive,
    })
  }

  /** The job input of an Auto run whose clips measure each of `runs` (the probe's lengths set). */
  const runInputs = (runs: number[][]) => runs.map((secs) => {
    const urls = secs.map((_, i) => `https://cdn.example/measured-${i}.mp4`)
    urls.forEach((u, i) => clipLengths.set(u, secs[i]!))
    return { provider: "muse-video-2", prompt: "dance like @video_1", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: urls }
  })

  // Each case: the clips the estimate knows (measured, or not produced yet), and the lengths the run's clips can have when admission holds it.
  it.each([
    ["no clip", [], 0, [[]]],
    ["a measured 4 s clip", [4], 0, [[4]]],
    ["a clip not produced yet", [], 1, [[1], [4], [30]]],
    ["a measured 4 s clip and one not produced yet", [4], 1, [[4, 1], [4, 26]]],
  ])("%s", async (_case, durationsSec, unknownClips, runs) => {
    const holds = []
    for (const secs of runs as number[][]) holds.push(await heldFor(secs, VIDEO_DURATION_AUTO, AUTO_ROW))
    if (answer.exclusive) {
      // Admission refuses every such run, with one answer; the editor's and the workflow's estimates give that answer.
      expect(new Set(holds)).toEqual(new Set(["refused"]))
      const admissions = []
      for (const secs of runs as number[][]) {
        const urls = secs.map((_, i) => `https://cdn.example/measured-${i}.mp4`)
        urls.forEach((u, i) => clipLengths.set(u, secs[i]!))
        admissions.push(answered(await refusalOf(() => admit({ prompt: "dance like @video_1", duration: VIDEO_DURATION_AUTO, referenceVideoUrls: urls }, "text-to-video", AUTO_ROW))))
      }
      for (const admission of admissions) expect(admission).toEqual(admissions[0])
      // `/v1/quote` of each such run gives admission's answer too.
      for (const input of runInputs(runs as number[][])) {
        expect(answered(await refusalOf(() => quoteRoutedVideo({ priceId: AUTO_ROW, jobType: "text-to-video", input })))).toEqual(admissions[0])
      }
      if (hidesAuto) expect(admissions[0]!.body.error).toMatchObject({ reason: "choice_not_offered", choice: { setting: "duration", value: "auto" } })
      expect(answered(await refusalOf(() => refEstimate(VIDEO_DURATION_AUTO, durationsSec as number[], unknownClips as number)))).toEqual(admissions[0])
      // The workflow estimate's refusal of a choice not offered names the model, not the run's price id; the rest is admission's.
      const workflow = answered(await refusalOf(() => workflowEstimate(durationsSec as number[], unknownClips as number)))
      expect({ ...workflow, body: { error: { ...workflow.body.error, identifier: AUTO_ROW } } }).toEqual(admissions[0])
    } else {
      // Admission runs it on the default provider at the 30 s row (495); the editor's estimate leaves that
      // default figure standing (null), and the workflow's prices it as the default.
      expect(new Set(holds)).toEqual(new Set([chargedRow(AUTO_ROW)]))
      expect(chargedRow(AUTO_ROW)).toBe(495)
      expect(await refEstimate(VIDEO_DURATION_AUTO, durationsSec as number[], unknownClips as number)).toBeNull()
      expect(await workflowEstimate(durationsSec as number[], unknownClips as number)).toEqual({ kind: "default" })
      // `/v1/quote` of each such run: the default price (null), as admission holds it.
      for (const input of runInputs(runs as number[][])) expect(await quoteRoutedVideo({ priceId: AUTO_ROW, jobType: "text-to-video", input })).toBeNull()
    }
    // Every estimate asked the route the request admission asks: Auto as the model's own length (-1), no output
    // seconds; where the Auto length is not offered, none asked it anything, admission included.
    if (hidesAuto) expect(asked).toEqual([])
    else expect(asked.length).toBeGreaterThan(0)
    for (const req of asked) {
      expect(req.durationSec).toBe(-1)
      expect(req).not.toHaveProperty("outputSec")
    }
    // Nothing priced Auto on the route: no plan, and no quote of an output length.
    expect(planned).toEqual([])
    expect(quoted.filter((req) => req.outputSec !== undefined)).toEqual([])
  })
})

// Decided 2026-12-20: Muse Video 2.0 Extend runs on the default provider. The
// route's request has no previous-video field, so its routable entry carries
// no `extend` price head and lists `reference` alone; admission never prices
// an Extend Video run on the route, exclusive routing included.
describe("Muse Video 2.0 Extend is never priced on the route", () => {
  const TAIL = "https://cdn.example/tail.mp4"
  const extendInput = { provider: "muse-video-2-extend", prompt: "Continue the same shot without any cut: waves, same framing, same camera.", duration: 10, referenceVideoUrls: [TAIL], referenceTaskType: "extend" }

  for (const exclusive of [false, true]) {
    it(`an Extend Video job's price ids are not admitted, and the route is never asked (exclusive: ${exclusive})`, async () => {
      h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "muse-video-2": { route: "alternate", exclusive } } } }
      for (const priceId of ["muse-video-2-extend:720p:per-2s:5u", "muse-video-2-extend:720p:per-2s", "muse-video-2-extend:720p:per-2s:15u"]) {
        h.job = { job_type: "extend-video", parent_job_id: null, input_data: extendInput }
        expect(await admitRoutedVideo({ jobId: JOB, priceId }), priceId).toBeNull()
        // Nothing is written to the job.
        expect(h.job.input_data).toEqual(extendInput)
      }
      expect(quoted).toEqual([])
    })
  }
})

