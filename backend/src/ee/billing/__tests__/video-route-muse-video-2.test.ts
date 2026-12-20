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
 *  - the hold is the listed row of its output length (15 credits a second,
 *    decided 2026-12-19): the route bills a run's output seconds only, so
 *    reference images, videos and audio add nothing;
 *  - a request naming no shape follows its start frame's measured shape.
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
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 3) }))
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

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { applyFrameFitAndDelivery } = await import("../../../lib/video-frame-dispatch.js")
const { admissionRouteRequest, seatedLikeTheProvider } = await import("../video-route-request.js")
const { STATIC_CREDIT_COSTS } = await import("../credits.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { alternateRouteRequestOf } = await import("../../../lib/alternate-route-request.js")
const { buildMuseVideo2Request } = await import("../../../providers/kie/muse-video-2.js")
const { museVideo2RoutedBody } = await import("../../../providers/kie/routed-bodies.js")
const { creditsToUsd } = await import("@nodaro/shared/credits")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest

const JOB = "33333333-3333-4333-8333-333333333333"
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"
const REF = "https://cdn.example/ref.png"
const CLIP = "https://cdn.example/clip.mp4"
const VOICE = "https://cdn.example/voice.mp3"
/** The route's rule for these tests: 15 credits' worth a second of output; reference media add nothing. */
const perSecondUsd = creditsToUsd(15)
const quoted: AltRequest[] = []

beforeEach(() => {
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "muse-video-2": { route: "alternate" } } } }
  h.job = null
  quoted.length = 0
  probed.urls.length = 0
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  setPluginServices({
    alternateRoutes: {
      // No frame field and 720p only, as the model's own schema.
      accepts: (req) => (req.firstFrameUrl || req.lastFrameUrl || req.resolution !== "720p" ? null : { routeId: "r1" }),
      capable: (model) => model === "muse-video-2",
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: "muse-video-2:10s:720p", usd: perSecondUsd * 10 }],
      // The route's bill: the output's seconds only, whatever references the run sends.
      quote: (req) => {
        quoted.push(req)
        const out = req.outputSec ?? req.durationSec ?? 0
        return { billedSeconds: out, usd: perSecondUsd * out }
      },
      quotePlan: (plan) => (plan.resolution === "720p" ? { routeId: "r1", billedSeconds: plan.outputSec, usd: perSecondUsd * plan.outputSec } : null),
    },
  })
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

  it("worked example: 10 s of output with a 3 s reference video is held as its 10 output seconds", async () => {
    const admitted = await admit({ prompt: "dance like @video_1", duration: 10, referenceVideoUrls: [CLIP] }, "text-to-video")
    expect(quoted.at(-1)!.referenceVideoDurationsSec).toEqual([3])
    expect(admitted!.holdCredits).toBe(165)
    // 30 s: the 30 s row, 450 base, 495 charged.
    expect(STATIC_CREDIT_COSTS["muse-video-2:30s:720p"]).toBe(450)
    expect((await admit({ prompt: "dance like @video_1", duration: 30, referenceVideoUrls: [CLIP] }, "text-to-video", "muse-video-2:30s:720p"))!.holdCredits).toBe(495)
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

// Decided 2026-12-20: Muse Video 2.0 Extend runs on the default provider. The
// route's request has no previous-video field, so its routable entry carries
// no `extend` price head and lists `reference` alone; admission never prices
// an Extend Video run on the route, exclusive routing included.
describe("Muse Video 2.0 Extend is never priced on the route", () => {
  const TAIL = "https://cdn.example/tail.mp4"
  const extendInput = { provider: "muse-video-2-extend", prompt: "Continue the previous video forward by 10 seconds: waves", duration: 10, referenceVideoUrls: [TAIL], referenceTaskType: "extend" }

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

