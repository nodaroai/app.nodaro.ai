/**
 * The content check at the alternate route's sends
 * (`lib/content-check-routes.ts`, decided 2026-12-08): what the check reads of
 * a route request, the request it answers (the answered prompt, nothing else
 * changed), a block as the run's routed end, and a verdict reused for the
 * same request rather than asked again. The send check itself is stubbed (its
 * tests are `content-check-send.test.ts`). Every fixture is invented.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const send = vi.hoisted(() => ({ check: vi.fn() }))
vi.mock("@/lib/content-check-send.js", async (orig) => ({
  ...(await orig<typeof import("../content-check-send.js")>()),
  checkSupplierSend: send.check,
}))

import { ContentCheckBlockedError } from "../content-check-send.js"
import { CheckedRouteSend, type RouteSendMemo } from "../content-check-routes.js"
import type { PluginAlternateImageRequest, PluginAlternateRouteRequest } from "../private-plugins/types.js"

const JOB = "00000000-0000-4000-8000-0000000000c3"

const videoReq = {
  model: "model-v",
  jobType: "image-to-video",
  prompt: "a red kite",
  firstFrameUrl: "https://example.test/first.png",
  keyframes: [{ url: "https://example.test/k1.png", atSec: 1 }],
  referenceAudioUrls: ["https://example.test/voice.mp3"],
} as unknown as PluginAlternateRouteRequest

const imageReq = {
  model: "model-i",
  jobType: "edit-image",
  prompt: "make it blue",
  inputImageUrls: ["https://example.test/src.png"],
  maskUrl: "https://example.test/mask.png",
} as unknown as PluginAlternateImageRequest

beforeEach(() => {
  send.check.mockReset()
  send.check.mockImplementation(async (_s: string, input: Record<string, unknown>) => input)
})

describe("a video route send", () => {
  it("answers the request with the answered prompt, and nothing else of it changed", async () => {
    send.check.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "a calm kite" }))
    const sent = await CheckedRouteSend.video({}, videoReq, { jobId: JOB })
    expect(sent.request).toEqual({ ...videoReq, prompt: "a calm kite" })
  })

  it("an unchanged request is sent as it came", async () => {
    const sent = await CheckedRouteSend.video({}, videoReq, { jobId: JOB })
    expect(sent.request).toBe(videoReq)
  })

  it("checks the prompt, frames, keyframes and reference videos, under the job named; never the voice", async () => {
    await CheckedRouteSend.video({}, videoReq, { jobId: JOB })
    const [supplier, shape, declared, context] = send.check.mock.calls[0]!
    expect(supplier).toBe("alternate-route")
    expect((shape as Record<string, unknown>).keyframeUrls).toEqual(["https://example.test/k1.png"])
    expect(declared.check.texts).toEqual(["prompt"])
    expect(declared.check.images).toEqual(expect.arrayContaining(["firstFrameUrl", "lastFrameUrl", "referenceImageUrls", "keyframeUrls"]))
    expect(declared.check.videos).toEqual(["referenceVideoUrls"])
    expect(JSON.stringify(declared)).not.toMatch(/audio/i)
    // The kind of send it is: an answered text is cut and guarded as a video prompt.
    expect(context).toEqual({ jobId: JOB, jobType: "image-to-video", model: "model-v", kind: "video" })
  })

  it("a block is the run's routed end, with the block's own sentence", async () => {
    send.check.mockRejectedValue(new ContentCheckBlockedError("Not allowed here."))
    const err = await CheckedRouteSend.video({}, videoReq, { jobId: JOB }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect(err).toMatchObject({ message: "Not allowed here.", routedFailure: true })
  })

  it("any other error of the check is passed on as it came", async () => {
    const boom = new Error("loading failed")
    send.check.mockRejectedValue(boom)
    await expect(CheckedRouteSend.video({}, videoReq, { jobId: JOB })).rejects.toBe(boom)
  })
})

describe("one verdict per send", () => {
  it("a later turn of the same send takes the first verdict and its answered prompt, without asking again", async () => {
    send.check.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "a calm kite" }))
    const memo: RouteSendMemo<PluginAlternateRouteRequest> = {}
    await CheckedRouteSend.video(memo, videoReq, { jobId: JOB })
    // The loop builds its request again: a new object, the same checked content, another unchecked setting.
    const again = await CheckedRouteSend.video(memo, { ...videoReq, durationSec: 7 } as PluginAlternateRouteRequest, { jobId: JOB })
    expect(send.check).toHaveBeenCalledOnce()
    expect(again.request).toEqual({ ...videoReq, durationSec: 7, prompt: "a calm kite" })
  })

  it("a request whose checked content differs is checked again", async () => {
    const memo: RouteSendMemo<PluginAlternateRouteRequest> = {}
    await CheckedRouteSend.video(memo, videoReq, { jobId: JOB })
    await CheckedRouteSend.video(memo, { ...videoReq, prompt: "a blue kite" }, { jobId: JOB })
    await CheckedRouteSend.video(memo, { ...videoReq, lastFrameUrl: "https://example.test/last.png" } as PluginAlternateRouteRequest, { jobId: JOB })
    expect(send.check).toHaveBeenCalledTimes(3)
  })

  it("a block leaves no verdict behind", async () => {
    const memo: RouteSendMemo<PluginAlternateRouteRequest> = {}
    send.check.mockRejectedValueOnce(new ContentCheckBlockedError("Not allowed here."))
    await expect(CheckedRouteSend.video(memo, videoReq, { jobId: JOB })).rejects.toBeInstanceOf(ContentCheckBlockedError)
    expect(memo.last).toBeUndefined()
  })
})

describe("an image route send", () => {
  it("checks the prompt and input pictures, never the mask, and answers the answered prompt", async () => {
    send.check.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "make it teal" }))
    const sent = await CheckedRouteSend.image({}, imageReq, { jobId: JOB })
    expect(send.check.mock.calls[0]![2].check).toEqual({ texts: ["prompt"], images: ["inputImageUrls"] })
    expect(sent.request).toEqual({ ...imageReq, prompt: "make it teal" })
  })

  it("a block is the run's routed end", async () => {
    send.check.mockRejectedValue(new ContentCheckBlockedError("Not allowed here."))
    await expect(CheckedRouteSend.image({}, imageReq, { jobId: JOB })).rejects.toMatchObject({ routedFailure: true, message: "Not allowed here." })
  })
})
