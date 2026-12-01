// @test-units-by-name it names only Seedance price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Seedance on the alternate route, at ADMISSION (video-route-admission.ts):
 * the route judges an input by the format its link names (images JPEG / PNG,
 * audio WAV / MP3, videos MP4 / MOV), and the routed send gives every image
 * and voice in those formats (`routed-media.ts`, as for MAGI-2). So admission
 * asks with the formats the send gives the media: an M4A, AAC, OGG or FLAC
 * voice, or a WebP / HEIC picture, is never refused for its format; one
 * nothing converts (a BMP picture, a WebM reference video) still is. A Video
 * Remake edit's MOV is asked exactly as it is, with its MOV output.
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
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 4) }))

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest

const JOB = "33333333-3333-4333-8333-333333333333"
const REF = "https://cdn.example/face.png"
const REMAKE_MOV = "https://cdn.example/tmp/provider-input/job/muxed-1.mov"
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
  h.settings = {
    cost_markup_percent: 0,
    service_margin_percent: {},
    video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" }, "seedance-2-5-flash": { route: "alternate" } } },
  }
  h.job = null
  quoted.length = 0
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  setPluginServices({
    alternateRoutes: {
      // Like the route's supplier: its formats by link.
      accepts: (req) => (formatRefused(req) ? null : { routeId: "r1" }),
      capable: (model) => model.startsWith("seedance-"),
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: "seedance-2-5:8s:720p", usd: 0.2 }, { id: "seedance-2-5-flash:8s:720p", usd: 0.1 }],
      quote: (req) => {
        quoted.push(req)
        return { billedSeconds: 8, usd: CREDIT_BASE_USD * 100 }
      },
      quotePlan: (plan) => ({ routeId: "r1", billedSeconds: plan.outputSec, usd: CREDIT_BASE_USD * 100 }),
    },
  })
})

const admit = (input: Record<string, unknown>, jobType = "text-to-video", model = "seedance-2-5") => {
  h.job = { job_type: jobType, parent_job_id: null, input_data: { provider: model, prompt: "she says it", duration: 8, resolution: "720p", ...input } }
  return admitRoutedVideo({ jobId: JOB, priceId: `${model}:8s:720p` })
}

describe("routed Seedance admission asks with the formats its routed send gives the media", () => {
  it("an M4A voice beside a PNG reference on Seedance 2.5: asked as the MP3 the send converts it to, and admitted", async () => {
    const admitted = await admit({ referenceImageUrls: [REF], referenceAudioUrls: ["https://cdn.example/voice.m4a"] })
    expect(admitted?.holdCredits).toBeGreaterThan(0)
    expect(quoted.at(-1)!.referenceImageUrls).toEqual([REF])
    expect(quoted.at(-1)!.referenceAudioUrls).toEqual(["https://converted.invalid/reference-audio-1.mp3"])
  })

  it("Seedance 2.5 Flash with AAC, OGG and FLAC voices: each asked as its MP3 copy; an MP3 goes as it is", async () => {
    const voices = ["https://cdn.example/a.aac", "https://cdn.example/b.ogg", "https://cdn.example/c.flac", "https://cdn.example/d.mp3"]
    const admitted = await admit({ referenceImageUrls: [REF], referenceAudioUrls: voices }, "text-to-video", "seedance-2-5-flash")
    expect(admitted?.holdCredits).toBeGreaterThan(0)
    expect(quoted.at(-1)!.referenceAudioUrls).toEqual([
      "https://converted.invalid/reference-audio-1.mp3",
      "https://converted.invalid/reference-audio-2.mp3",
      "https://converted.invalid/reference-audio-3.mp3",
      "https://cdn.example/d.mp3",
    ])
  })

  it("a WebP reference image beside a PNG one: only the WebP is a stand-in", async () => {
    const admitted = await admit({ referenceImageUrls: [REF, "https://cdn.example/style.webp"] })
    expect(admitted?.holdCredits).toBeGreaterThan(0)
    expect(quoted.at(-1)!.referenceImageUrls).toEqual([REF, "https://converted.invalid/reference-image-2.jpg"])
  })

  it("a HEIC first frame on an image-to-video run: asked as the JPEG copy the send makes, and admitted", async () => {
    const admitted = await admit({ imageUrl: "https://cdn.example/frame.heic" }, "image-to-video")
    expect(admitted?.holdCredits).toBeGreaterThan(0)
    expect(quoted.at(-1)!.firstFrameUrl).toBe("https://converted.invalid/first-frame.jpg")
  })

  it("a Video Remake edit: its MOV reference video and its MOV output are asked exactly as they are", async () => {
    const admitted = await admit({ referenceVideoUrls: [REMAKE_MOV], referenceImageUrls: [REF], outputFormat: "mov", referenceTaskType: "edit" }, "image-to-video")
    expect(admitted?.holdCredits).toBeGreaterThan(0)
    expect(quoted.at(-1)!.referenceVideoUrls).toEqual([REMAKE_MOV])
    expect(quoted.at(-1)!.outputFormat).toBe("mov")
  })

  it("an image nothing converts (BMP) keeps its link, so the route still refuses it", async () => {
    await expect(admit({ referenceImageUrls: ["https://cdn.example/face.bmp"] })).rejects.toThrow()
  })

  it("a reference video in a container nothing converts (WebM) is still refused", async () => {
    await expect(admit({ referenceVideoUrls: ["https://cdn.example/clip.webm"] })).rejects.toThrow()
  })
})
