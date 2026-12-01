// @test-units-by-name it names only MAGI-2 price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * MAGI-2 on the alternate route, at ADMISSION (video-route-admission.ts):
 *  - the request is decided and priced exactly as its routed send is built
 *    (providers/kie/video.ts `runMagi2`): the route takes no frame, so a wired
 *    frame joins the reference images — one rule for the quote and the send;
 *  - always 1080p (its one resolution), the snapped whole-second length;
 *  - a seed it still carries is ignored, never a refusal;
 *  - the hold is the listed row of its output length (40 credits a second):
 *    the route bills a run's output seconds only, so reference images, videos
 *    and audio add nothing;
 *  - asked with the formats the send gives its media: an image or audio clip in
 *    a format the send converts (a WebP frame, an M4A clip) is never refused for
 *    it; one nothing converts (a WebM reference video) still is.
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
/** A frame's measured size, as admission and the send both read it (`probeMagi2FrameAspect`): only PORTRAIT is readable here. */
const PORTRAIT = "https://cdn.example/portrait.png"
const probed = vi.hoisted(() => ({ urls: [] as string[] }))
vi.mock("@/lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: async (url: string) => {
    probed.urls.push(url)
    return url === "https://cdn.example/portrait.png" ? { size: { width: 720, height: 1280 } } : {}
  },
}))

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { admissionRouteRequest, seatedLikeTheProvider } = await import("../video-route-request.js")
const { STATIC_CREDIT_COSTS } = await import("../credits.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { alternateRouteRequestOf } = await import("../../../lib/alternate-route-request.js")
const { buildMagi2Request } = await import("../../../providers/kie/magi-2.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
/** A MAGI-2 Generate Video node's run as an estimate reads it (the workflow run's own levers), with its clips' lengths. */
const magiRun = (data: Record<string, unknown>, clipsSec: number[] = []) => ({
  run: videoNodeRunOf("generate-video", data, { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false })!,
  clipsSec, unknownClips: 0, imageRefCount: 0, audioRefCount: 0,
})
const { creditsToUsd } = await import("@nodaro/shared/credits")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest

const JOB = "22222222-2222-4222-8222-222222222222"
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"
const REF = "https://cdn.example/ref.png"
const CLIP = "https://cdn.example/clip.mp4"
/** The route's rule for these tests: 40 credits' worth a second of output; reference media add nothing. */
const perSecondUsd = creditsToUsd(40)
const quoted: AltRequest[] = []

/** A link's extension, as the route reads it (its path's; none = not judged). */
const extOf = (u: string | undefined) => (u ? (/\.([a-z0-9]{2,5})$/i.exec(new URL(u).pathname)?.[1]?.toLowerCase()) : undefined)
const badFormat = (urls: ReadonlyArray<string | undefined>, allowed: readonly string[]) => urls.some((u) => {
  const ext = extOf(u)
  return ext !== undefined && !allowed.includes(ext)
})
/** The route's format rule, as its supplier states it: by each link's extension. */
const formatRefused = (req: AltRequest) =>
  badFormat([...req.referenceImageUrls, req.firstFrameUrl, req.lastFrameUrl], ["jpg", "jpeg", "png"])
  || badFormat(req.referenceVideoUrls, ["mp4", "mov"])
  || badFormat(req.referenceAudioUrls, ["wav", "mp3"])

beforeEach(() => {
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "magi-2": { route: "alternate" } } } }
  h.job = null
  quoted.length = 0
  probed.urls.length = 0
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  setPluginServices({
    alternateRoutes: {
      // Like the route's supplier: no frame, 1080p only, its formats by link.
      accepts: (req) => (req.firstFrameUrl || req.lastFrameUrl || req.resolution !== "1080p" || formatRefused(req) ? null : { routeId: "r1" }),
      capable: (model) => model === "magi-2",
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: "magi-2:5s:1080p", usd: perSecondUsd * 5 }],
      // The route's bill: the output's seconds only, whatever references the run sends.
      quote: (req) => {
        quoted.push(req)
        const out = req.outputSec ?? req.durationSec ?? 0
        return { billedSeconds: out, usd: perSecondUsd * out }
      },
      // The planned form other quotes price by (no job yet), at the same rule.
      quotePlan: (plan) => (plan.resolution === "1080p" ? { routeId: "r1", billedSeconds: plan.outputSec, usd: perSecondUsd * plan.outputSec } : null),
    },
  })
})

const admit = (input: Record<string, unknown>, jobType = "image-to-video", priceId = "magi-2:5s:1080p") => {
  h.job = { job_type: jobType, parent_job_id: null, input_data: { provider: "magi-2", ...input } }
  return admitRoutedVideo({ jobId: JOB, priceId })
}

/** The request the routed send is built from, exactly as `runMagi2` builds it (`framesAsReferences`). */
function sentRequest(input: { prompt: string; duration: number; aspectRatio?: string; imageUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[]; referenceVideoUrls?: string[]; generateAudio?: boolean }, frameAspectRatio?: string): AltRequest {
  const { input: body } = buildMagi2Request({
    prompt: input.prompt, durationSec: input.duration, aspectRatio: input.aspectRatio, frameAspectRatio,
    startFrameUrl: input.imageUrl, endFrameUrl: input.endFrameUrl,
    referenceImageUrls: input.referenceImageUrls, referenceVideoUrls: input.referenceVideoUrls,
    generateAudio: input.generateAudio, framesAsReferences: true,
  })
  return alternateRouteRequestOf(body, { jobId: JOB, jobType: "image-to-video", model: "magi-2", parent: null })!
}

const wire = (r: AltRequest) => ({
  prompt: r.prompt, firstFrameUrl: r.firstFrameUrl, lastFrameUrl: r.lastFrameUrl,
  referenceImageUrls: r.referenceImageUrls, referenceVideoUrls: r.referenceVideoUrls, referenceAudioUrls: r.referenceAudioUrls,
  resolution: r.resolution, durationSec: r.durationSec, aspectRatio: r.aspectRatio, generateAudio: r.generateAudio,
})

describe("MAGI-2 admission is the routed send", () => {
  it("a lone first frame is asked as the one reference image — the route takes it, and the hold is the listed 5 s row", async () => {
    const admitted = await admit({ prompt: "a cat walks", duration: 5, imageUrl: FRAME })
    expect(admitted).not.toBeNull()
    const req = quoted.at(-1)!
    expect(req.firstFrameUrl).toBeUndefined()
    expect(req.referenceImageUrls).toEqual([FRAME])
    expect(req).toMatchObject({ resolution: "1080p", durationSec: 5, outputSec: 5, aspectRatio: "16:9" })
    // 200 base (the 5 s row), marked up 10% as the row is.
    expect(STATIC_CREDIT_COSTS["magi-2:5s:1080p"]).toBe(200)
    expect(admitted!.holdCredits).toBe(220)
    expect(admitted!.stamp.factorKey).toBe("magi-2:1080p:noref:generate")
  })

  it.each([
    ["a lone first frame", { imageUrl: FRAME }],
    ["a first and last frame", { imageUrl: FRAME, endFrameUrl: END }],
    ["a lone last frame", { endFrameUrl: END }],
    ["frames beside a reference image", { imageUrl: FRAME, endFrameUrl: END, referenceImageUrls: [REF] }],
    ["a reference video", { referenceVideoUrls: [CLIP] }],
    ["text only", {}],
  ])("%s: the request decided and priced at admission is the one the send builds", async (_name, wired) => {
    const input = { prompt: "she turns and smiles", duration: 7, aspectRatio: "9:16", generateAudio: false, ...wired }
    await admit(input, "image-to-video", "magi-2:7s:1080p")
    expect(wire(quoted.at(-1)!)).toEqual(wire(sentRequest(input)))
  })

  it("asks 1080p whatever the input says, at the snapped whole-second length", () => {
    const req = (input: Record<string, unknown>) => seatedLikeTheProvider(admissionRouteRequest({ jobId: JOB, jobType: "text-to-video", model: "magi-2", parent: null, service: "text-to-video", input }))
    expect(req({ prompt: "p", duration: 5, resolution: "720p" }).resolution).toBe("1080p")
    expect(req({ prompt: "p", duration: 5 }).resolution).toBe("1080p")
    expect(admissionRouteRequest({ jobId: JOB, jobType: "text-to-video", model: "magi-2", parent: null, service: "text-to-video", input: { prompt: "p" } }).resolution).toBe("1080p")
    expect(req({ prompt: "p", duration: 2 })).toMatchObject({ durationSec: 4, outputSec: 4 })
    expect(req({ prompt: "p", duration: 31 })).toMatchObject({ durationSec: 30, outputSec: 30 })
  })

  it("a seed it still carries is ignored, never a refusal", async () => {
    const admitted = await admit({ prompt: "a cat walks", duration: 5, seed: 42 }, "text-to-video")
    expect(admitted?.holdCredits).toBe(220)
    expect(quoted.at(-1)).not.toHaveProperty("seed")
  })

  it("the seed rule reads the PRICED model, not the input's provider field (absent, or another spelling)", async () => {
    for (const provider of [undefined, "seedance-2-5"]) {
      h.job = { job_type: "text-to-video", parent_job_id: null, input_data: { prompt: "a cat walks", duration: 5, seed: 42, ...(provider ? { provider } : {}) } }
      const admitted = await admitRoutedVideo({ jobId: JOB, priceId: "magi-2:5s:1080p" })
      expect(admitted?.holdCredits, String(provider)).toBe(220)
    }
    const { estimateRoutedNode } = await import("../video-route-admission.js")
    const { currentRouteView } = await import("../../../lib/alternate-route-prices.js")
    const est = estimateRoutedNode({ ...magiRun({ provider: "magi-2", prompt: "p", duration: 5, seed: 7 }), priceId: "magi-2:5s:1080p", settings: h.settings as never, view: currentRouteView() })
    expect(est).toEqual({ kind: "route", credits: 220 })
  })

  it("worked example: 5 s of output with a 3 s reference video is held as its 5 output seconds (the 5 s row's price)", async () => {
    const admitted = await admit({ prompt: "dance like this", duration: 5, referenceVideoUrls: [CLIP] }, "text-to-video")
    expect(quoted.at(-1)!.referenceVideoDurationsSec).toEqual([3])
    expect(admitted!.holdCredits).toBe(220)
    // Priced, held and corrected as the run without the clip: one factor key.
    expect(admitted!.stamp.factorKey).toBe("magi-2:1080p:noref:generate")
    // 10 s: the 10 s row, 400 base, 440 charged.
    expect(STATIC_CREDIT_COSTS["magi-2:10s:1080p"]).toBe(400)
    expect((await admit({ prompt: "dance like this", duration: 10, referenceVideoUrls: [CLIP] }, "text-to-video", "magi-2:10s:1080p"))!.holdCredits).toBe(440)
  })

  it("a run estimate of the routed node equals its admission hold — with a reference video and a seed", async () => {
    const { estimateRoutedNode } = await import("../video-route-admission.js")
    const { currentRouteView } = await import("../../../lib/alternate-route-prices.js")
    const data = { provider: "magi-2", prompt: "dance like this", duration: 5, referenceVideoUrls: [CLIP], seed: 42 }
    const est = estimateRoutedNode({ ...magiRun(data), priceId: "magi-2:5s:1080p", settings: h.settings as never, view: currentRouteView() })
    const held = (await admit(data, "text-to-video"))!.holdCredits
    expect(held).toBe(220)
    expect(est).toEqual({ kind: "route", credits: held })
    // No reference video: the listed 5 s row, the same as its hold.
    const plain = { provider: "magi-2", prompt: "p", duration: 5, seed: 7 }
    expect(estimateRoutedNode({ ...magiRun(plain), priceId: "magi-2:5s:1080p", settings: h.settings as never, view: currentRouteView() })).toEqual({ kind: "route", credits: (await admit(plain, "text-to-video"))!.holdCredits })
  })
})

describe("MAGI-2 admission asks the shape its send follows", () => {
  it.each([
    ["a lone first frame", { imageUrl: PORTRAIT }],
    ["a first frame delivered as a reference", { imageUrl: PORTRAIT, frameDelivery: "reference" }],
    ["a frame beside a reference image", { imageUrl: PORTRAIT, referenceImageUrls: [REF] }],
    ["a lone last frame", { endFrameUrl: PORTRAIT }],
  ])("%s, no ratio named: asked at the frame's measured shape (9:16), the request the send builds", async (_name, wired) => {
    const input = { prompt: "she turns and smiles", duration: 5, ...wired }
    await admit(input)
    const req = quoted.at(-1)!
    expect(req.aspectRatio).toBe("9:16")
    expect(wire(req)).toEqual(wire(sentRequest(input, "9:16")))
    expect(probed.urls).toEqual([PORTRAIT])
  })

  it("a named ratio wins, and the frame is not measured", async () => {
    await admit({ prompt: "p", duration: 5, imageUrl: PORTRAIT, aspectRatio: "1:1", frameDelivery: "reference" })
    expect(quoted.at(-1)!.aspectRatio).toBe("1:1")
    expect(probed.urls).toEqual([])
  })

  it("no frame (references only): the 16:9 default, nothing measured", async () => {
    await admit({ prompt: "p", duration: 5, referenceImageUrls: [PORTRAIT] }, "text-to-video")
    expect(quoted.at(-1)!.aspectRatio).toBe("16:9")
    expect(probed.urls).toEqual([])
  })

  it("a frame that cannot be measured: the 16:9 default, as the send", async () => {
    await admit({ prompt: "p", duration: 5, imageUrl: FRAME })
    expect(quoted.at(-1)!.aspectRatio).toBe("16:9")
  })
})

describe("MAGI-2 admission asks with the formats its routed send gives the media", () => {
  it("a WebP first frame: asked as the converted copy the send makes (a JPEG reference image), and admitted", async () => {
    const admitted = await admit({ prompt: "a cat walks", duration: 5, imageUrl: "https://cdn.example/frame.webp" })
    expect(admitted?.holdCredits).toBe(220)
    expect(quoted.at(-1)!.referenceImageUrls).toEqual(["https://converted.invalid/reference-image-1.jpg"])
  })

  it("a WebP reference image beside a PNG one: only the WebP is a stand-in, the PNG goes as it is", async () => {
    const admitted = await admit({ prompt: "these two", duration: 5, referenceImageUrls: [REF, "https://cdn.example/style.webp"] }, "text-to-video")
    expect(admitted?.holdCredits).toBe(220)
    expect(quoted.at(-1)!.referenceImageUrls).toEqual([REF, "https://converted.invalid/reference-image-2.jpg"])
  })

  it("M4A reference audio: asked as the MP3 the send converts it to, and admitted", async () => {
    const admitted = await admit({ prompt: "sing along", duration: 5, referenceAudioUrls: ["https://cdn.example/voice.m4a"] }, "text-to-video")
    expect(admitted?.holdCredits).toBe(220)
    expect(quoted.at(-1)!.referenceAudioUrls).toEqual(["https://converted.invalid/reference-audio-1.mp3"])
  })

  it("a link that names no format is asked as it is (the route judges none)", async () => {
    const plain = "https://cdn.example/upload/7f3a"
    const admitted = await admit({ prompt: "a cat walks", duration: 5, imageUrl: plain, referenceAudioUrls: ["https://cdn.example/audio/9b"] })
    expect(admitted?.holdCredits).toBe(220)
    expect(quoted.at(-1)!.referenceImageUrls).toEqual([plain])
    expect(quoted.at(-1)!.referenceAudioUrls).toEqual(["https://cdn.example/audio/9b"])
  })

  it("a reference video in a container nothing converts (WebM) is still refused, with its reason", async () => {
    await expect(admit({ prompt: "dance like this", duration: 5, referenceVideoUrls: ["https://cdn.example/clip.webm"] }, "text-to-video")).rejects.toThrow()
  })

  it("an image nothing converts (BMP) keeps its link, so the route still refuses it", async () => {
    await expect(admit({ prompt: "a cat walks", duration: 5, imageUrl: "https://cdn.example/frame.bmp" })).rejects.toThrow()
  })
})
