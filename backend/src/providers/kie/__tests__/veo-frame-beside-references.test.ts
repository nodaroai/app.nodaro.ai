/**
 * One VEO run shape, three ways to start it: a direct request to the image
 * lane, a workflow's Image to Video node and a workflow's Generate Video node.
 * Each builds its own request; the runner is the same. This file sends every
 * shape of frames and reference pictures down all three and holds them to one
 * outcome (decided 2026-12-27): with a start frame beside reference pictures
 * the pictures go first, the frame after them, named in the prompt as the
 * opening frame; at the model's picture limit the frames stay and the last
 * references are left out. The length is the reference run's on every path.
 *
 * Every send goes through the frame dispatch step first, as the router sends
 * it (providers/router.ts `imageToVideo`): a start frame the node or request
 * asks to deliver as a reference (`frameDelivery: "reference"`) is moved into
 * the reference pictures there, before the runner sees the request.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({ runVeoTask: vi.fn() }))
vi.mock("../client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client.js")>()),
  runVeoTask: mocks.runVeoTask,
}))

// The frame fit (a resize to the model's canvas) is not under test: frames go on as they are.
vi.mock("../../../lib/video-frame-fit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/video-frame-fit.js")>()),
  prepareVideoFrames: async (args: { imageUrl?: string; endFrameUrl?: string }) => ({
    ...(args.imageUrl ? { imageUrl: args.imageUrl } : {}),
    ...(args.endFrameUrl ? { endFrameUrl: args.endFrameUrl } : {}),
    applied: [],
  }),
}))

import { KieVideoProvider } from "../video.js"
import { applyFrameFitAndDelivery } from "../../../lib/video-frame-dispatch.js"
import type { ProviderOptions } from "../../provider.interface.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import type { ResolvedInputs } from "../../../services/workflow-engine/types.js"
import { imageLaneGenerationType } from "../../../lib/veo-generation-type.js"
import { videoRunDurationSec, videoRunReferenceInputsOf, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import { freeVideoRefusal, freeVideoRequestOf, FREE_VIDEO_LIMITS_DEFAULTS } from "../../../ee/billing/free-video-limits.js"
import { routedWorkflowVideoAddonBase } from "../../../lib/loop-trim-addon.js"
import { estimateLoopTrimAddonCredits } from "@nodaro/shared/credits"

const MODEL = "veo3_lite"
const START = "https://img.example.test/start.png"
const END = "https://img.example.test/end.png"
const REFS = ["https://img.example.test/r1.png", "https://img.example.test/r2.png", "https://img.example.test/r3.png"]
const ASKED_SEC = 4

interface Shape { readonly start: boolean; readonly end: boolean; readonly refs: number; readonly delivery?: "reference" }
interface Sent {
  readonly imageUrls: readonly string[]
  /** The mode on the wire: the one sent, else the one the client fills in from the picture count. */
  readonly mode: string
  readonly duration: number | undefined
  readonly namesOpeningFrame: boolean
  readonly namesClosingFrame: boolean
}

let provider: KieVideoProvider
beforeEach(() => {
  mocks.runVeoTask.mockReset()
  mocks.runVeoTask.mockResolvedValue({ resultJson: { resultUrls: ["https://cdn.example.test/veo.mp4"] } })
  provider = new KieVideoProvider()
})

function lastSend(): Sent {
  const [, prompt, imageUrls, opts] = mocks.runVeoTask.mock.calls.at(-1)! as [string, string, string[] | undefined, { generationType?: string; duration?: number }]
  const urls = imageUrls ?? []
  return {
    imageUrls: urls,
    mode: opts.generationType ?? (urls.length === 0 ? "TEXT_2_VIDEO" : urls.length >= 2 ? "FIRST_AND_LAST_FRAMES_2_VIDEO" : "IMAGE_2_VIDEO"),
    duration: opts.duration,
    namesOpeningFrame: prompt.includes("as the opening (first) frame"),
    namesClosingFrame: prompt.includes("closing (last) frame"),
  }
}

/** The image lane as the router sends it: the frame dispatch step, then the runner. */
async function routeImageToVideo(imageUrl: string | undefined, prompt: string | undefined, model: string | undefined, duration: number | undefined, endFrameUrl: string | undefined, options: ProviderOptions): Promise<void> {
  const shaped = await applyFrameFitAndDelivery({ model, imageUrl, endFrameUrl, prompt, options })
  await provider.imageToVideo(shaped.imageUrl, shaped.prompt, model, duration, shaped.endFrameUrl, shaped.options)
  // The runner is never handed a list with an empty seat.
  const [, , imageUrls] = mocks.runVeoTask.mock.calls.at(-1)! as [string, string, unknown[] | undefined]
  for (const url of imageUrls ?? []) expect(typeof url === "string" && url.length > 0, `imageUrls ${JSON.stringify(imageUrls)}`).toBe(true)
}

/** A direct request to the image lane, with the mode the route gives it. */
async function sendDirect(shape: Shape): Promise<{ sent: Sent; request: Record<string, unknown> }> {
  const imageUrl = shape.start ? START : undefined
  const endFrameUrl = shape.end ? END : undefined
  const referenceImageUrls = shape.refs > 0 ? REFS.slice(0, shape.refs) : undefined
  const generationType = imageLaneGenerationType(MODEL, { imageUrl, referenceImageUrls })
  await routeImageToVideo(imageUrl, "a slow push-in", MODEL, ASKED_SEC, endFrameUrl, { referenceImageUrls, generationType, ...(shape.delivery ? { frameDelivery: shape.delivery } : {}) })
  return { sent: lastSend(), request: { provider: MODEL, duration: ASKED_SEC, resolution: "720p", imageUrl, endFrameUrl, referenceImageUrls, generationType, ...(shape.delivery ? { frameDelivery: shape.delivery } : {}) } }
}

/** A workflow node's payload, sent the way its worker sends it. */
async function sendNode(type: "image-to-video" | "generate-video", shape: Shape, data: Record<string, unknown> = {}): Promise<{ sent: Sent; request: Record<string, unknown>; lane: "image-to-video" | "text-to-video" }> {
  const inputs: ResolvedInputs = {
    ...(shape.start ? { startFrameUrl: START } : {}),
    ...(shape.end ? { endFrameUrl: END } : {}),
    ...(shape.refs > 0 ? { referenceImageUrls: REFS.slice(0, shape.refs) } : {}),
  }
  const built = buildPayload({ id: "n1", type, data: { provider: MODEL, duration: ASKED_SEC, resolution: "720p", prompt: "a slow push-in", ...(shape.delivery ? { frameDelivery: shape.delivery } : {}), ...data } }, "job-1", inputs)
  const p = built.payload as { imageUrl?: string; endFrameUrl?: string; prompt?: string; provider?: string; duration?: number; aspectRatio?: string; referenceImageUrls?: string[]; generationType?: string; frameDelivery?: "reference" }
  if (built.jobName === "text-to-video") {
    await provider.textToVideo(p.prompt ?? "", p.provider, p.duration, p.aspectRatio, { referenceImageUrls: p.referenceImageUrls })
    return { sent: lastSend(), request: built.payload as Record<string, unknown>, lane: "text-to-video" }
  }
  expect(built.jobName).toBe("image-to-video")
  await routeImageToVideo(p.imageUrl, p.prompt, p.provider, p.duration, p.endFrameUrl, { referenceImageUrls: p.referenceImageUrls, generationType: p.generationType, ...(p.frameDelivery ? { frameDelivery: p.frameDelivery } : {}) })
  return { sent: lastSend(), request: built.payload as Record<string, unknown>, lane: "image-to-video" }
}

const LOOP_TRIM = { enabled: true, framesToTest: 16 }

/**
 * What is counted before the run is what is sent: the length every rule that
 * counts a run's seconds reads; the Loop Trim add-on, sized on it; and the
 * free-credit length limit (4 seconds by default), which refuses exactly the
 * runs sent longer than it.
 */
function expectCountedAsSent(where: string, request: Record<string, unknown>, lane: "image-to-video" | "text-to-video", sent: Sent): void {
  expect(sent.duration, `${where}: a length is sent`).toBeDefined()
  expect(videoRunDurationSec(MODEL, ASKED_SEC, videoRunReferenceInputsOf(request, lane)), `${where}: counted length`).toBe(sent.duration)
  if (lane === "image-to-video") {
    expect(routedWorkflowVideoAddonBase("image-to-video", { ...request, loopTrim: LOOP_TRIM }), `${where}: Loop Trim add-on`).toBe(estimateLoopTrimAddonCredits(LOOP_TRIM, sent.duration!))
  }
  const refusal = freeVideoRefusal(freeVideoRequestOf(request, lane)!, FREE_VIDEO_LIMITS_DEFAULTS)
  expect(refusal === null, `${where}: free-credit limit allows the run`).toBe(sent.duration! <= FREE_VIDEO_LIMITS_DEFAULTS.maxSeconds)
}

const [R1, R2, R3] = REFS as [string, string, string]
const REFERENCE = "REFERENCE_2_VIDEO"

// shape → what reaches the model, on every path
const CASES: ReadonlyArray<readonly [string, Shape, Sent]> = [
  ["a start frame alone", { start: true, end: false, refs: 0 },
    { imageUrls: [START], mode: "IMAGE_2_VIDEO", duration: 4, namesOpeningFrame: false, namesClosingFrame: false }],
  ["a start and an end frame", { start: true, end: true, refs: 0 },
    { imageUrls: [START, END], mode: "FIRST_AND_LAST_FRAMES_2_VIDEO", duration: 4, namesOpeningFrame: false, namesClosingFrame: false }],
  ["one reference picture alone", { start: false, end: false, refs: 1 },
    { imageUrls: [R1], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false }],
  ["three reference pictures alone", { start: false, end: false, refs: 3 },
    { imageUrls: [R1, R2, R3], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false }],
  ["a start frame beside one reference picture", { start: true, end: false, refs: 1 },
    { imageUrls: [R1, START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
  ["a start frame beside two reference pictures", { start: true, end: false, refs: 2 },
    { imageUrls: [R1, R2, START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
  ["a start frame beside three reference pictures: the third is left out", { start: true, end: false, refs: 3 },
    { imageUrls: [R1, R2, START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
  ["a start and an end frame beside one reference picture", { start: true, end: true, refs: 1 },
    { imageUrls: [R1, START, END], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: true }],
  ["a start and an end frame beside two reference pictures: the second is left out", { start: true, end: true, refs: 2 },
    { imageUrls: [R1, START, END], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: true }],
  ["an end frame beside reference pictures with no start frame: the frame is not used", { start: false, end: true, refs: 2 },
    { imageUrls: [R1, R2], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false }],
  // Delivery = Reference: the dispatch step moves the start frame into the
  // reference pictures and names it the opening frame, so the runner is given
  // pictures and no start frame. It sends them in reference mode.
  ["Delivery = Reference: a start frame beside one reference picture", { start: true, end: false, refs: 1, delivery: "reference" },
    { imageUrls: [R1, START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
  ["Delivery = Reference: a start frame beside two reference pictures", { start: true, end: false, refs: 2, delivery: "reference" },
    { imageUrls: [R1, R2, START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
  // With no reference pictures the frames are the run's reference pictures: a
  // reference run, counted as one before the run (the rule reads the Delivery).
  ["Delivery = Reference: a start frame alone", { start: true, end: false, refs: 0, delivery: "reference" },
    { imageUrls: [START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
  ["Delivery = Reference: a start and an end frame", { start: true, end: true, refs: 0, delivery: "reference" },
    { imageUrls: [START, END], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: true }],
  // Past the model's picture limit the dispatch step keeps the frame a frame;
  // the runner then seats it after the pictures, as with no Delivery set.
  ["Delivery = Reference: a start frame beside three reference pictures", { start: true, end: false, refs: 3, delivery: "reference" },
    { imageUrls: [R1, R2, START], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: false }],
]

describe("a VEO run is sent the same from a direct request and from a workflow", () => {
  it("the model takes three pictures in all (the limit the cases below are written to)", () => {
    expect(VIDEO_REF_LIMITS_BY_PROVIDER[MODEL]?.images).toBe(3)
  })

  it.each(CASES)("%s", async (_name, shape, expected) => {
    const direct = await sendDirect(shape)
    const imageToVideoNode = await sendNode("image-to-video", shape)
    const generateVideoNode = await sendNode("generate-video", shape)

    expect(direct.sent, "direct request").toEqual(expected)
    expect(imageToVideoNode.sent, "workflow Image to Video node").toEqual(expected)
    expect(generateVideoNode.sent, "workflow Generate Video node").toEqual(expected)

    expectCountedAsSent("direct request", direct.request, "image-to-video", direct.sent)
    expectCountedAsSent("workflow Image to Video node", imageToVideoNode.request, imageToVideoNode.lane, imageToVideoNode.sent)
    expectCountedAsSent("workflow Generate Video node", generateVideoNode.request, generateVideoNode.lane, generateVideoNode.sent)
  })

  // A node set to reference mode itself is sent as before: its pictures alone,
  // or, with none wired, its frame as the one reference.
  it.each(["image-to-video", "generate-video"] as const)("a %s node set to reference mode, with a start frame and pictures wired, keeps sending its pictures alone", async (type) => {
    const withPictures = await sendNode(type, { start: true, end: false, refs: 2 }, { veoMode: "reference" })
    expect(withPictures.sent).toEqual({ imageUrls: [R1, R2], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false })
    expectCountedAsSent(type, withPictures.request, withPictures.lane, withPictures.sent)
  })

  // Where a workflow run of a Generate Video node does NOT read the node's
  // reference mode (it never has; the editor's Run of the same node does, see
  // frontend veo-frame-beside-references-run.test.ts). Pinned as it is today.
  it("a Generate Video node set to reference mode with a start frame and no pictures runs in a workflow as a plain start frame", async () => {
    const frameOnly = await sendNode("generate-video", { start: true, end: false, refs: 0 }, { veoMode: "reference" })
    expect(frameOnly.sent).toEqual({ imageUrls: [START], mode: "IMAGE_2_VIDEO", duration: 4, namesOpeningFrame: false, namesClosingFrame: false })
    expectCountedAsSent("generate-video", frameOnly.request, frameOnly.lane, frameOnly.sent)
  })
  it("a Generate Video node set to reference mode with both frames and a picture keeps its frames in a workflow", async () => {
    const both = await sendNode("generate-video", { start: true, end: true, refs: 1 }, { veoMode: "reference" })
    expect(both.sent).toEqual({ imageUrls: [R1, START, END], mode: REFERENCE, duration: 8, namesOpeningFrame: true, namesClosingFrame: true })
    expectCountedAsSent("generate-video", both.request, both.lane, both.sent)
  })

  it("an Image to Video node set to reference mode keeps sending its pictures alone", async () => {
    const withPictures = await sendNode("image-to-video", { start: true, end: false, refs: 2 }, { veoMode: "reference" })
    expect(withPictures.sent).toEqual({ imageUrls: [R1, R2], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false })
    const frameOnly = await sendNode("image-to-video", { start: true, end: false, refs: 0 }, { veoMode: "reference" })
    expect(frameOnly.sent).toEqual({ imageUrls: [START], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false })
    expectCountedAsSent("image-to-video, pictures", withPictures.request, withPictures.lane, withPictures.sent)
    expectCountedAsSent("image-to-video, frame only", frameOnly.request, frameOnly.lane, frameOnly.sent)
  })

  // A request that names another mode but sends reference pictures and no
  // start frame has no frame to send: the runner sends its pictures in
  // reference mode, and the rule counts it as that run.
  it.each([
    ["FIRST_AND_LAST_FRAMES_2_VIDEO", false], ["FIRST_AND_LAST_FRAMES_2_VIDEO", true], ["TEXT_2_VIDEO", false],
  ] as const)("a direct request naming %s with pictures and no start frame (end frame %s) is a reference run, counted as one", async (named, end) => {
    const request = { provider: MODEL, duration: ASKED_SEC, resolution: "720p", generationType: named, referenceImageUrls: [R1, R2], ...(end ? { endFrameUrl: END } : {}) }
    expect(imageLaneGenerationType(MODEL, request)).toBe(named)
    await routeImageToVideo(undefined, "a slow push-in", MODEL, ASKED_SEC, end ? END : undefined, { referenceImageUrls: [R1, R2], generationType: named })
    const sent = lastSend()
    expect(sent).toEqual({ imageUrls: [R1, R2], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: false })
    expectCountedAsSent("direct request", request, "image-to-video", sent)
  })

  // An end frame alone with Delivery = Reference, on the paths that let it
  // through (the runner as a request reaches it, and the Image to Video node's
  // workflow payload): the frame is the run's one reference picture.
  it("Delivery = Reference with an end frame alone sends the frame as the one reference picture, counted as a reference run", async () => {
    const expected: Sent = { imageUrls: [END], mode: REFERENCE, duration: 8, namesOpeningFrame: false, namesClosingFrame: true }
    const request = { provider: MODEL, duration: ASKED_SEC, resolution: "720p", endFrameUrl: END, frameDelivery: "reference" }
    await routeImageToVideo(undefined, "a slow push-in", MODEL, ASKED_SEC, END, { frameDelivery: "reference" })
    expect(lastSend()).toEqual(expected)
    expectCountedAsSent("request", request, "image-to-video", lastSend())
    const node = await sendNode("image-to-video", { start: false, end: true, refs: 0, delivery: "reference" })
    expect(node.sent).toEqual(expected)
    expectCountedAsSent("workflow Image to Video node", node.request, node.lane, node.sent)
  })

  it("a direct request that names reference mode itself keeps sending its pictures alone", async () => {
    const generationType = imageLaneGenerationType(MODEL, { generationType: REFERENCE, imageUrl: START, referenceImageUrls: [R1, R2] })
    expect(generationType).toBe(REFERENCE)
    await provider.imageToVideo(START, "a slow push-in", MODEL, ASKED_SEC, undefined, { referenceImageUrls: [R1, R2], generationType })
    expect(lastSend().imageUrls).toEqual([R1, R2])
  })

  it("another model is given no mode", () => {
    expect(imageLaneGenerationType("seedance-2-fast", { referenceImageUrls: [R1] })).toBeUndefined()
    expect(imageLaneGenerationType("seedance-2-fast", { imageUrl: START, referenceImageUrls: [R1], asksForReferenceMode: true })).toBeUndefined()
  })
})
