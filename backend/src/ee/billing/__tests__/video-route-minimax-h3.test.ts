// @test-units-by-name it names only video model ids and video job types, never a node unit
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  isRoutableVideoModel,
  routeRequestDefaultsOf,
  routedOnlyByPolicy,
  routedRunBillsReferenceVideoSeconds,
  routedPriceHeadOf,
  stopFinishesStartedRun,
} from "@nodaro/render-rules"
import type { ReconcileOpts } from "../../../providers/provider.interface.js"
import type { PluginAlternateRouteRequest } from "../../../lib/private-plugins/types.js"
import { alternateRouteRequestOf } from "../../../lib/alternate-route-request.js"
import { admissionRouteRequest, routedRunCannotCarry, seatedLikeTheProvider } from "../video-route-request.js"
import { adjustedRouteRequest, unsupportedSetting } from "../video-route-admission.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * MiniMax H3 reaches the alternate route the way Wan 3.0 does: only an admin's
 * setting routes it, its routed runs are generations at the platform's own
 * price ids, and a stopped run keeps the stop it always had. Its runner is the
 * shared Image to Video / Text to Video path, whose three shapes (text, first
 * and last frame, references) each build their own body: admission asks the
 * route about the request that same builder makes, so the request decided is
 * the request sent, for every shape.
 */

// The default upstream and the media I/O, for the runner drive (as in video-route-bespoke-request.test.ts).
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

const MODEL = "minimax-h3"
const JOB = "22222222-2222-4222-8222-222222222222"
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"
const REF = "https://cdn.example/ref.png"
const CLIP = "https://cdn.example/clip.mp4"

type Lane = "image-to-video" | "text-to-video"

/** What admission asks the route, for a job input on a lane: the request as the provider seats it, its clips measured. */
function asked(lane: Lane, input: Record<string, unknown>, clipsSec?: number[]): PluginAlternateRouteRequest {
  const seated = seatedLikeTheProvider(admissionRouteRequest({ jobId: JOB, jobType: lane, model: MODEL, parent: null, service: lane, input }))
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
    images: req.referenceImageUrls.length,
    videos: req.referenceVideoUrls.length,
    audios: req.referenceAudioUrls.length,
    firstFrame: req.firstFrameUrl !== undefined,
    lastFrame: req.lastFrameUrl !== undefined,
  }
}

describe("MiniMax H3 on the routable list", () => {
  it("is routable, by an admin's setting only, its generations at its own price ids, its reference clips billed, a started run finished when stopped", () => {
    expect(isRoutableVideoModel(MODEL)).toBe(true)
    expect(routedOnlyByPolicy(MODEL)).toBe(true)
    expect(routedRunBillsReferenceVideoSeconds(MODEL)).toBe(true)
    expect(stopFinishesStartedRun(MODEL)).toBe(true)
    expect(routedPriceHeadOf("minimax-h3:8s")).toEqual({ model: MODEL, kind: "generate" })
    expect(routedPriceHeadOf("minimax-h3:8s:768p")).toEqual({ model: MODEL, kind: "generate" })
  })

  it("asks what its default request renders when nothing is set: 6 s at 2K, with its soundtrack (it has no sound-off)", () => {
    expect(routeRequestDefaultsOf(MODEL)).toEqual({ resolution: "2K", durationSec: 6, sound: true })
    const req = admissionRouteRequest({ jobId: JOB, jobType: "text-to-video", model: MODEL, parent: null, service: "text-to-video", input: { prompt: "p" } })
    expect(req).toMatchObject({ resolution: "2K", durationSec: 6, generateAudio: true })
  })
})

describe("the request admission asks about is the request the runner sends, in each of its three shapes", () => {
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

  /** The routed request of the runner's last send, and the task model its default request names. */
  async function sent(lane: Lane): Promise<{ req: PluginAlternateRouteRequest | null; taskModel: string }> {
    const run = send.takeAlternateRoute.mock.calls.at(-1)![0] as { taskModel: string; routedBody: () => Promise<Record<string, unknown>> }
    return { req: alternateRouteRequestOf(await run.routedBody(), { jobId: JOB, jobType: lane, model: MODEL, parent: null }), taskModel: run.taskModel }
  }
  const job = (lane: Lane): ReconcileOpts => ({ routeJob: { jobId: JOB, jobType: lane } })

  it("text: its fixed shape (Auto and an unknown one as 16:9), the size asked", async () => {
    const input = { provider: MODEL, prompt: "a cat walks", duration: 8, resolution: "768P", aspectRatio: "Auto" }
    await new KieVideoProvider().textToVideo("a cat walks", MODEL, 8, "Auto", { resolution: "768P" }, job("text-to-video"))
    const { req, taskModel } = await sent("text-to-video")
    expect(taskModel).toBe("minimax-h3/text-to-video")
    expect(shapeOf(asked("text-to-video", input))).toEqual(shapeOf(req))
    expect(req).toMatchObject({ resolution: "768P", durationSec: 8, aspectRatio: "16:9" })
  })

  it("text with nothing asked: 6 s at 2K, 16:9", async () => {
    const input = { provider: MODEL, prompt: "a cat walks" }
    await new KieVideoProvider().textToVideo("a cat walks", MODEL, undefined, undefined, undefined, job("text-to-video"))
    const { req } = await sent("text-to-video")
    expect(shapeOf(asked("text-to-video", input))).toEqual(shapeOf(req))
    expect(req).toMatchObject({ resolution: "2K", durationSec: 6, aspectRatio: "16:9" })
  })

  it("first and last frame: the frames as they are, no shape (the frame's own)", async () => {
    const input = { provider: MODEL, prompt: "a cat walks", imageUrl: FRAME, endFrameUrl: END, duration: 10, resolution: "2K", aspectRatio: "9:16" }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", MODEL, 10, END, { resolution: "2K", aspectRatio: "9:16" }, job("image-to-video"))
    const { req, taskModel } = await sent("image-to-video")
    expect(taskModel).toBe("minimax-h3/image-to-video")
    expect(shapeOf(asked("image-to-video", input))).toEqual(shapeOf(req))
    expect(req).toMatchObject({ resolution: "2K", durationSec: 10 })
    expect(req?.aspectRatio).toBeUndefined()
    expect(req?.firstFrameUrl).toEqual(expect.any(String))
    expect(req?.lastFrameUrl).toEqual(expect.any(String))
  })

  it("references: the frame among the reference images, the clips as they are, Auto as `adaptive`", async () => {
    const input = { provider: MODEL, prompt: "a cat walks", imageUrl: FRAME, referenceImageUrls: [REF], referenceVideoUrls: [CLIP], duration: 5, aspectRatio: "Auto" }
    await new KieVideoProvider().imageToVideo(FRAME, "a cat walks", MODEL, 5, undefined, { referenceImageUrls: [REF], referenceVideoUrls: [CLIP], aspectRatio: "Auto" }, job("image-to-video"))
    const { req, taskModel } = await sent("image-to-video")
    expect(taskModel).toBe("minimax-h3/reference-to-video")
    expect(shapeOf(asked("image-to-video", input, [4]))).toEqual(shapeOf(req))
    expect(req).toMatchObject({ resolution: "2K", durationSec: 5, aspectRatio: "adaptive" })
    expect(req?.firstFrameUrl).toBeUndefined()
    expect(req?.referenceImageUrls).toHaveLength(2)
    expect(req?.referenceVideoUrls).toHaveLength(1)
  })
})

describe("what the route's request cannot carry stays on the default provider", () => {
  it("a wired character is the host's own refusal", () => {
    const input = { prompt: "p", characterReferences: [{ name: "Maya", imageUrl: REF }] }
    expect(routedRunCannotCarry({ jobType: "text-to-video", model: MODEL, input })).toBe(true)
    expect(unsupportedSetting("text-to-video", input, MODEL)).toBe("unsupported-setting")
  })

  it("a seed is the host's own `seed-set`", () => {
    expect(unsupportedSetting("text-to-video", { prompt: "p", seed: 7 }, MODEL)).toBe("seed-set")
  })

  it("a plain run of each shape is offered", () => {
    const plain: Array<[Lane, Record<string, unknown>]> = [
      ["text-to-video", { prompt: "p" }],
      ["image-to-video", { prompt: "p", imageUrl: FRAME, endFrameUrl: END }],
      ["image-to-video", { prompt: "p", imageUrl: FRAME, referenceVideoUrls: [CLIP], referenceAudioUrls: ["https://cdn.example/voice.mp3"] }],
    ]
    for (const [lane, input] of plain) {
      expect(routedRunCannotCarry({ jobType: lane, model: MODEL, input }), JSON.stringify(input)).toBe(false)
      expect(unsupportedSetting(lane, input, MODEL), JSON.stringify(input)).toBeUndefined()
    }
  })
})
