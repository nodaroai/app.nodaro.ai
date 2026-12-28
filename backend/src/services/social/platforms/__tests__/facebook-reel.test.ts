/** A Facebook video that fits a reel goes out as one, with Facebook's AI label; any other is posted as before. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const video = vi.hoisted(() => ({ width: 1080, height: 1920, durationSeconds: 20, rotation: 0 }))
vi.mock("../../../../providers/video/ffmpeg-utils.js", () => ({ probeVideoSource: vi.fn(async () => video) }))

import { BadBodyError, NotPublishedError } from "../../providers/types.js"
import { facebookPublisher } from "../facebook.js"

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const post = (aiGenerated?: boolean) =>
  facebookPublisher.publish("user", { action: "post-video", caption: "hi", mediaUrl: "https://cdn.test/a.mp4", aiGenerated }, { page_id: "p1", page_access_token: "tok" })
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error)

describe("Facebook reel", () => {
  const net = vi.fn()
  const bodyOf = (call: number) => JSON.parse((net.mock.calls[call]![1] as RequestInit).body as string)
  beforeEach(() => {
    net.mockReset()
    vi.stubGlobal("fetch", net)
    Object.assign(video, { width: 1080, height: 1920, durationSeconds: 20, rotation: 0 })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("is opened, read by its link and published with the label", async () => {
    vi.useFakeTimers()
    net.mockResolvedValueOnce(answer(200, { video_id: "v1" })).mockResolvedValueOnce(answer(200, { success: true }))
      .mockResolvedValueOnce(answer(200, { status: { video_status: "uploading" } }))
      .mockResolvedValueOnce(answer(200, { status: { video_status: "upload_complete" } }))
      .mockResolvedValueOnce(answer(200, { success: true }))
    const done = post()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await done).toEqual({ success: true, platformPostId: "v1", platformPostUrl: "https://www.facebook.com/reel/v1" })
    expect(net.mock.calls[1]![1]).toMatchObject({ headers: { file_url: "https://cdn.test/a.mp4" } })
    expect(bodyOf(4)).toMatchObject({ upload_phase: "finish", video_state: "PUBLISHED", video_id: "v1", description: "hi", is_ai_generated: true })
  })

  it.each([
    ["too long", { durationSeconds: 91 }, undefined],
    ["wide", { width: 1920, height: 1080 }, undefined],
    ["not labeled", {}, false],
  ] as const)("a video that is %s is posted as an ordinary one", async (_name, shape, label) => {
    Object.assign(video, shape)
    net.mockResolvedValueOnce(answer(200, { id: "v2" }))
    expect(await post(label)).toEqual({ success: true, platformPostId: "v2" })
    expect(String(net.mock.calls[0]![0])).toContain("/p1/videos")
  })

  it("a phone video stored on its side is measured as it is shown", async () => {
    Object.assign(video, { width: 1920, height: 1080, rotation: 90 })
    net.mockResolvedValueOnce(answer(400, { error: { message: "stop" } }))
    await failure(post())
    expect(String(net.mock.calls[0]![0])).toContain("/p1/video_reels")
  })

  it("a refusal, a lost connection and a file Facebook cannot process posted nothing", async () => {
    net.mockResolvedValueOnce(answer(400, { error: { message: "No permission", code: 200 } }))
    expect(await failure(post())).toMatchObject({ message: expect.stringContaining("No permission") })
    net.mockRejectedValueOnce(new Error("reset"))
    expect(await failure(post())).toBeInstanceOf(NotPublishedError)
    net.mockResolvedValueOnce(answer(200, { video_id: "v1" })).mockResolvedValueOnce(answer(200, {}))
      .mockResolvedValueOnce(answer(200, { status: { video_status: "error" } }))
    expect(await failure(post())).toBeInstanceOf(BadBodyError)
  })

  it("a lost answer to the last call stays unknown: the reel may be out", async () => {
    net.mockResolvedValueOnce(answer(200, { video_id: "v1" })).mockResolvedValueOnce(answer(200, {}))
      .mockResolvedValueOnce(answer(200, { status: { video_status: "ready" } })).mockRejectedValueOnce(new Error("reset"))
    const error = await failure(post())
    expect(error).not.toBeInstanceOf(NotPublishedError)
    expect(error).not.toBeInstanceOf(BadBodyError)
  })
})
