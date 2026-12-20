// @test-units-by-name it names only video model ids and video job types, never a node unit
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { ReconcileOpts } from "../../../providers/provider.interface.js"
import type { PluginAlternateRouteRequest } from "../../../lib/private-plugins/types.js"
import { alternateRouteRequestOf } from "../../../lib/alternate-route-request.js"
import { admissionRouteRequest, routedRunCannotCarry, seatedLikeTheProvider } from "../video-route-request.js"
import { adjustedRouteRequest, unsupportedSetting } from "../video-route-admission.js"
import { _resetPluginServicesForTests, setPluginServices } from "../../../lib/private-plugins/services-registry.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * Wan 3.0 (and Prime), Kling 4.0 (and Flash), Gemini Omni Flash 1.2, Grok
 * Imagine Video 1.5 and Muse Video 2.0 reach the alternate route from their own runners: each
 * builds its default request, and its routed send is that request in the
 * route request's words (providers/kie/routed-bodies.ts). Admission asks the
 * route about the request built by the same builder (video-route-request.ts),
 * so the request decided and priced is the request sent — driven here through
 * both and compared. A setting the route's request has no field for (a wired
 * character, HDR, a kept reference sound, Kling 4.0's voices, a cut Gemini
 * Omni source) is the host's own refusal, so the run is never offered.
 */

// The default upstream and the media I/O, for the runner drive (as in __tests__/video-route-send-sites.test.ts).
const send = vi.hoisted(() => ({ takeAlternateRoute: vi.fn(), runKieTask: vi.fn() }))
vi.mock("../../../providers/kie/client.js", async (orig) => ({
  ...(await orig<typeof import("../../../providers/kie/client.js")>()),
  runKieTask: send.runKieTask,
}))
vi.mock("../../../lib/alternate-route.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/alternate-route.js")>()),
  takeAlternateRoute: send.takeAlternateRoute,
}))
vi.mock("../../../lib/storage.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async () => "https://cdn.example/converted.png"),
}))
vi.mock("../../../lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("../../../lib/video-send-start.js", () => ({ markVideoSendStarted: vi.fn(async () => {}), beginPlannedVideoSegment: vi.fn(async () => {}) }))
vi.mock("../../../lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: vi.fn(async () => ({ size: { width: 1280, height: 720 } })),
}))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1280, height: 720 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

const JOB = "11111111-1111-4111-8111-111111111111"
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"
const REF = "https://cdn.example/ref.png"
const CLIP = "https://cdn.example/clip.mp4"

type Lane = "image-to-video" | "text-to-video"

/** What admission asks the route, for a job input on a lane: the request as the provider seats it, its clips measured. */
function asked(lane: Lane, model: string, input: Record<string, unknown>, clipsSec?: number[]): PluginAlternateRouteRequest {
  const seated = seatedLikeTheProvider(admissionRouteRequest({ jobId: JOB, jobType: lane, model, parent: null, service: lane, input }))
  const measured = clipsSec ? { ...seated, referenceVideoDurationsSec: clipsSec } : seated
  return adjustedRouteRequest(lane, input, measured)
}

/** The shape of a request the route judges and prices: everything but the links (the runner converts media). */
function shapeOf(req: PluginAlternateRouteRequest | null) {
  if (!req) return null
  return {
    model: req.model,
    prompt: req.prompt,
    resolution: req.resolution,
    aspectRatio: req.aspectRatio,
    durationSec: req.durationSec,
    generateAudio: req.generateAudio,
    referenceTaskType: req.referenceTaskType,
    images: req.referenceImageUrls.length,
    videos: req.referenceVideoUrls.length,
    audios: req.referenceAudioUrls.length,
    firstFrame: req.firstFrameUrl !== undefined,
    lastFrame: req.lastFrameUrl !== undefined,
    sameFrames: req.firstFrameUrl !== undefined && req.firstFrameUrl === req.lastFrameUrl,
    keyframes: req.keyframes?.map((k) => k.atSec),
  }
}

describe("the request admission asks about is the request the runner sends", () => {
  let KieVideoProvider: typeof import("../../../providers/kie/video.js").KieVideoProvider
  beforeAll(async () => {
    ;({ KieVideoProvider } = await import("../../../providers/kie/video.js"))
  }, scaledTimeout(60_000))
  beforeEach(() => {
    send.takeAlternateRoute.mockReset()
    send.takeAlternateRoute.mockResolvedValue({ url: "https://route.example/out.mp4", cost: 0 })
    send.runKieTask.mockReset()
    send.runKieTask.mockRejectedValue(new Error("the default upstream was reached"))
  })

  /** The routed request of the runner's last send. */
  async function sent(lane: Lane, model: string): Promise<PluginAlternateRouteRequest | null> {
    const run = send.takeAlternateRoute.mock.calls.at(-1)![0] as { routedBody: () => Promise<Record<string, unknown>> }
    return alternateRouteRequestOf(await run.routedBody(), { jobId: JOB, jobType: lane, model, parent: null })
  }
  const job = (lane: Lane): ReconcileOpts => ({ routeJob: { jobId: JOB, jobType: lane } })

  it("Wan 3.0, a framed run with its sound off: same length, size, shape, sound and frames", async () => {
    const input = { provider: "wan-3", prompt: "a cat walks", imageUrl: FRAME, endFrameUrl: END, duration: 8, resolution: "720p", aspectRatio: "16:9", sound: false }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", "wan-3", 8, END, { resolution: "720p", aspectRatio: "16:9", sound: false }, job("image-to-video"))
    const fromRun = await sent("image-to-video", "wan-3")
    expect(shapeOf(asked("image-to-video", "wan-3", input))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "720p", durationSec: 8, generateAudio: false, aspectRatio: "16:9" })
  })

  it("Wan 3.0 Prime with references and nothing asked: the frame among the references, its default length, size, shape and sound", async () => {
    const input = { provider: "wan-3-prime", prompt: "a cat walks", imageUrl: FRAME, referenceImageUrls: [REF], referenceVideoUrls: [CLIP] }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", "wan-3-prime", undefined, undefined, { referenceImageUrls: [REF], referenceVideoUrls: [CLIP] }, job("image-to-video"))
    const fromRun = await sent("image-to-video", "wan-3-prime")
    expect(shapeOf(asked("image-to-video", "wan-3-prime", input, [4]))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "720p", durationSec: 5, generateAudio: true, aspectRatio: "adaptive" })
    expect(fromRun?.firstFrameUrl).toBeUndefined()
    expect(fromRun?.referenceImageUrls).toHaveLength(2)
  })

  it("HappyWan with a reference clip and nothing asked: the reference task type, its default length, size, shape and sound (decided 2026-12-09)", async () => {
    const input = { provider: "happywan", prompt: "a cat walks", referenceVideoUrls: [CLIP] }
    await new KieVideoProvider().textToVideo("a cat walks", "happywan", undefined, undefined, { referenceVideoUrls: [CLIP] }, job("text-to-video"))
    const fromRun = await sent("text-to-video", "happywan")
    expect(shapeOf(asked("text-to-video", "happywan", input, [4]))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "720p", durationSec: 5, generateAudio: true, aspectRatio: "adaptive", referenceTaskType: "reference" })
  })

  it("HappyWan Prime with a lone end frame at 21:9: the end frame alone, the shape kept", async () => {
    const input = { provider: "happywan-prime", prompt: "a cat walks", endFrameUrl: END, duration: 12, resolution: "1080p", aspectRatio: "21:9" }
    await new KieVideoProvider().imageToVideo(undefined, "a cat walks", "happywan-prime", 12, END, { resolution: "1080p", aspectRatio: "21:9" }, job("image-to-video"))
    const fromRun = await sent("image-to-video", "happywan-prime")
    expect(shapeOf(asked("image-to-video", "happywan-prime", input))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "1080p", durationSec: 12, aspectRatio: "21:9" })
    expect(fromRun?.firstFrameUrl).toBeUndefined()
    expect(fromRun?.lastFrameUrl).toEqual(expect.any(String))
    expect(fromRun?.referenceTaskType).toBeUndefined()
  })

  it("HappyWan on Auto: the automatic length carried as asked, on both sides", async () => {
    const input = { provider: "happywan", prompt: "a cat walks", duration: -1 }
    await new KieVideoProvider().textToVideo("a cat walks", "happywan", -1, undefined, undefined, job("text-to-video"))
    const fromRun = await sent("text-to-video", "happywan")
    expect(shapeOf(asked("text-to-video", "happywan", input))).toEqual(shapeOf(fromRun))
    expect(fromRun?.durationSec).toBe(-1)
  })

  it("HappyWan Prime editing a clip goes to the default provider, the edit declared, even where the route would close it (decided 2026-12-10)", async () => {
    // An edit is never admitted to the route, so the route sends nothing for it (the job carries no
    // route stamp) and the run goes to the default provider. The route's own word on whether the
    // default provider may run the model is not asked for an edit: it runs there whatever the routing.
    const defaultRunAllowed = vi.fn(() => false)
    setPluginServices({ alternateRoutes: { capable: () => true, start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" }), defaultRunAllowed } } as never)
    send.takeAlternateRoute.mockResolvedValue(null)
    try {
      await expect(new KieVideoProvider().textToVideo("make it winter", "happywan-prime", -1, "adaptive", { referenceVideoUrls: [CLIP], referenceTaskType: "edit", resolution: "1080p" }, job("text-to-video")))
        .rejects.toThrow("the default upstream was reached")
    } finally {
      _resetPluginServicesForTests()
    }
    expect(defaultRunAllowed).not.toHaveBeenCalled()
    const body = send.runKieTask.mock.calls.at(-1)![1] as Record<string, unknown>
    expect(body).toMatchObject({ reference_task_type: "edit", duration: -1, aspect_ratio: "adaptive", resolution: "1080P" })
    expect(body.reference_video_urls).toEqual([CLIP])
    // A generation with the same routing is still asked (lib/__tests__/default-run-gate.test.ts).
  })


  it("Kling Preview keeps both frames and sound intent on the draft route", async () => {
    const provider = "kling-4-5-preview"
    const opts = { draft: true, generateAudio: false, resolution: "480p", aspectRatio: "9:16" }
    const input = { provider, ...opts, prompt: "a cat walks", imageUrl: FRAME, endFrameUrl: END, duration: 45 }
    await new KieVideoProvider().imageToVideo(FRAME, input.prompt, provider, 45, END, opts, job("image-to-video"))
    const run = await sent("image-to-video", provider)
    expect(shapeOf(asked("image-to-video", provider, input))).toEqual(shapeOf(run))
    expect(run).toMatchObject({ draft: true, durationSec: 45, resolution: "480p", aspectRatio: "9:16", generateAudio: false })
    expect(send.runKieTask).not.toHaveBeenCalled()
  })

  it("Kling 4.0: the frame among the reference images, `auto` as `adaptive`, 4K asked as 4K", async () => {
    const input = { provider: "kling-4", prompt: "a cat walks", imageUrl: FRAME, duration: 10, resolution: "4k", aspectRatio: "auto" }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", "kling-4", 10, undefined, { resolution: "4k", aspectRatio: "auto" }, job("image-to-video"))
    const fromRun = await sent("image-to-video", "kling-4")
    expect(shapeOf(asked("image-to-video", "kling-4", input))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "4k", durationSec: 10, aspectRatio: "adaptive" })
    expect(fromRun?.referenceImageUrls).toHaveLength(1)
    expect(fromRun?.firstFrameUrl).toBeUndefined()
  })

  it("Kling 4.0 Flash with a start frame alone: the exact first frame, following its shape", async () => {
    const input = { provider: "kling-4-flash", prompt: "@image_1 walks", imageUrl: FRAME, duration: 6 }
    await new KieVideoProvider().imageToVideo(FRAME, "@image_1 walks", "kling-4-flash", 6, undefined, undefined, job("image-to-video"))
    const fromRun = await sent("image-to-video", "kling-4-flash")
    expect(shapeOf(asked("image-to-video", "kling-4-flash", input))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "720p", durationSec: 6, aspectRatio: "adaptive", prompt: "first_frame walks" })
    expect(fromRun?.firstFrameUrl).toEqual(expect.any(String))
  })

  it("Gemini Omni Flash 1.2 with reference images: the route's reference images, its size snapped to the model's own", async () => {
    const input = { provider: "gemini-omni-flash-1-2", prompt: "a cat walks", referenceImageUrls: [REF], duration: 6, resolution: "1080p", aspectRatio: "9:16" }
    await new KieVideoProvider().textToVideo("a cat walks", "gemini-omni-flash-1-2", 6, "9:16", { referenceImageUrls: [REF], resolution: "1080p" }, job("text-to-video"))
    const fromRun = await sent("text-to-video", "gemini-omni-flash-1-2")
    expect(shapeOf(asked("text-to-video", "gemini-omni-flash-1-2", input))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "1080p", durationSec: 6, aspectRatio: "9:16" })
  })

  it("Gemini Omni Flash 1.2 editing a clip: an edit of its first reference video, its length the clip's", () => {
    const input = { provider: "gemini-omni-flash-1-2", prompt: "warmer colours", referenceVideoUrls: [CLIP], resolution: "720p" }
    const req = asked("image-to-video", "gemini-omni-flash-1-2", input, [6.2])
    expect(req.referenceTaskType).toBe("edit")
    expect(req.referenceVideoUrls).toHaveLength(1)
    expect(req.durationSec).toBeUndefined()
    // The output follows the edited clip (adjustedRouteRequest): never the input's default length.
    expect(req.outputSec).toBe(6.2)
  })

  it("Grok Imagine Video 1.5: a loop as one picture at both ends; in-between frames at the seconds the default request pins them", async () => {
    const loop = { provider: "grok-imagine-video-1.5", prompt: "a cat walks", imageUrl: FRAME, endFrameUrl: FRAME, duration: 8 }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", "grok-imagine-video-1.5", 8, FRAME, undefined, job("image-to-video"))
    const loopRun = await sent("image-to-video", "grok-imagine-video-1.5")
    expect(shapeOf(asked("image-to-video", "grok-imagine-video-1.5", loop))).toEqual(shapeOf(loopRun))
    expect(shapeOf(loopRun)?.sameFrames).toBe(true)

    const between = { provider: "grok-imagine-video-1.5", prompt: "a cat walks", imageUrl: FRAME, referenceImageUrls: [REF, REF.replace("ref", "ref2")], duration: 9, resolution: "720p" }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", "grok-imagine-video-1.5", 9, undefined, { referenceImageUrls: between.referenceImageUrls, resolution: "720p" }, job("image-to-video"))
    const betweenRun = await sent("image-to-video", "grok-imagine-video-1.5")
    expect(shapeOf(asked("image-to-video", "grok-imagine-video-1.5", between))).toEqual(shapeOf(betweenRun))
    expect(betweenRun?.keyframes?.map((k) => k.atSec)).toEqual([3, 6])
    expect(betweenRun?.referenceImageUrls).toEqual([])
  })

  it("Muse Video 2.0, a start frame beside a reference image and nothing asked: the frame among the images, named in the prompt, 10 s at 720p with sound", async () => {
    const input = { provider: "muse-video-2", prompt: "@image_1 walks", imageUrl: FRAME, referenceImageUrls: [REF] }
    await new KieVideoProvider().imageToVideo(FRAME, "@image_1 walks", "muse-video-2", undefined, undefined, { referenceImageUrls: [REF] }, job("image-to-video"))
    const fromRun = await sent("image-to-video", "muse-video-2")
    expect(shapeOf(asked("image-to-video", "muse-video-2", input))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "720p", durationSec: 10, aspectRatio: "16:9", generateAudio: true })
    expect(fromRun?.prompt).toBe("@image_1 walks\n\nUse @image_2 as the opening (first) frame of the video.")
    expect(fromRun?.firstFrameUrl).toBeUndefined()
    expect(fromRun?.referenceImageUrls).toHaveLength(2)
  })

  it("Muse Video 2.0 on Auto with a reference clip and its own shape: the automatic length carried as asked, `auto` as `adaptive`", async () => {
    const input = { provider: "muse-video-2", prompt: "dance like @video_1", referenceVideoUrls: [CLIP], duration: -1, aspectRatio: "auto" }
    await new KieVideoProvider().textToVideo("dance like @video_1", "muse-video-2", -1, "auto", { referenceVideoUrls: [CLIP] }, job("text-to-video"))
    const fromRun = await sent("text-to-video", "muse-video-2")
    expect(shapeOf(asked("text-to-video", "muse-video-2", input, [4]))).toEqual(shapeOf(fromRun))
    expect(fromRun).toMatchObject({ resolution: "720p", durationSec: -1, aspectRatio: "adaptive", generateAudio: true, prompt: "dance like @video_1" })
    expect(fromRun?.referenceVideoUrls).toHaveLength(1)
  })
})

describe("a setting the route's request cannot carry is the host's own refusal", () => {
  const cases: Array<[string, Lane, string, Record<string, unknown>]> = [
    ["a wired character (Kling 4.0)", "text-to-video", "kling-4", { prompt: "p", characterReferences: [{ name: "Maya", imageUrl: REF, extraImageUrls: [END] }] }],
    ["a wired character (Gemini Omni Flash 1.2)", "text-to-video", "gemini-omni-flash-1-2", { prompt: "p", characterReferences: [{ name: "Maya", imageUrl: REF }] }],
    ["a wired character (Wan 3.0)", "text-to-video", "wan-3", { prompt: "p", characterReferences: [{ name: "Maya", imageUrl: REF }] }],
    ["HDR (Kling 4.0)", "text-to-video", "kling-4", { prompt: "p", resolution: "1080p", dynamicRange: "hdr" }],
    ["a reference video's kept sound (Kling 4.0's soundtrack clip)", "text-to-video", "kling-4", { prompt: "p", referenceVideoUrls: [CLIP], keepOriginalSound: true }],
    ["Kling 4.0's voices", "text-to-video", "kling-4", { prompt: "p", referenceAudioUrls: ["https://cdn.example/voice.mp3"] }],
    ["a cut of a Gemini Omni source clip", "image-to-video", "gemini-omni-flash-1-2", { prompt: "p", referenceVideoUrls: [CLIP], videoTrimStart: 2 }],
    ["a second Gemini Omni source clip", "image-to-video", "gemini-omni-flash-1-2", { prompt: "p", referenceVideoUrls: [CLIP, CLIP.replace("clip", "clip2")] }],
  ]
  it.each(cases)("%s", (_what, lane, model, input) => {
    expect(routedRunCannotCarry({ jobType: lane, model, input })).toBe(true)
    expect(unsupportedSetting(lane, input, model)).toBe("unsupported-setting")
  })

  it("a plain run of each model is offered, and no other model is judged here", () => {
    const plain: Array<[Lane, string, Record<string, unknown>]> = [
      ["text-to-video", "wan-3", { prompt: "p", referenceAudioUrls: ["https://cdn.example/voice.mp3"] }],
      ["image-to-video", "wan-3-prime", { prompt: "p", imageUrl: FRAME }],
      ["text-to-video", "kling-4", { prompt: "p", referenceVideoUrls: [CLIP], keepOriginalSound: false }],
      ["image-to-video", "kling-4-flash", { prompt: "p", imageUrl: FRAME }],
      ["image-to-video", "gemini-omni-flash-1-2", { prompt: "p", referenceVideoUrls: [CLIP] }],
      ["image-to-video", "grok-imagine-video-1.5", { prompt: "p", imageUrl: FRAME, endFrameUrl: END }],
      ["image-to-video", "seedance-2-5", { prompt: "p", characterReferences: [{ name: "Maya", imageUrl: REF }] }],
      ["image-to-video", "muse-video-2", { prompt: "p", imageUrl: FRAME, endFrameUrl: END, referenceAudioUrls: ["https://cdn.example/voice.mp3"] }],
    ]
    for (const [lane, model, input] of plain) {
      expect(routedRunCannotCarry({ jobType: lane, model, input }), model).toBe(false)
      expect(unsupportedSetting(lane, input, model), model).toBeUndefined()
    }
  })

  it("a seed stays the host's own `seed-set` where the route does not ignore one, and is ignored where the default drops it", () => {
    expect(unsupportedSetting("text-to-video", { prompt: "p", seed: 7 }, "wan-3")).toBe("seed-set")
    expect(unsupportedSetting("text-to-video", { prompt: "p", seed: 7 }, "gemini-omni-flash-1-2")).toBe("seed-set")
    for (const model of ["kling-4", "kling-4-flash", "grok-imagine-video-1.5", "muse-video-2"]) {
      expect(unsupportedSetting("image-to-video", { prompt: "p", imageUrl: FRAME, seed: 7 }, model), model).toBeUndefined()
    }
  })
})
