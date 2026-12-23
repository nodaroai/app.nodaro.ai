/**
 * A video as a reference for an image model (decided 2026-12-23): the server's
 * check before anything is held — what the request states first, for free,
 * then ONE guarded read of the file — and the routes' preHandler that answers
 * a refusal with the rule's sentence. The shared rule's own sentences are
 * pinned in packages/shared (image-video-reference.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const probe = vi.hoisted(() => ({
  readProbeSource: vi.fn(),
  run: vi.fn(),
}))

vi.mock("../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/video/ffmpeg-utils.js")>()),
  readProbeSource: probe.readProbeSource,
}))

import {
  imageVideoReferencePreHandler,
  imageVideoReferenceRefusal,
  probeImageVideoReference,
  referenceVideoUrlsOf,
  wiredImageVideoReferences,
} from "../image-video-reference.js"
import { PRE_CHARGE_PROBE_TIMEOUT_MS } from "../pre-charge-probe-bounds.js"

const CLIP = "https://cdn.example.com/clip.mp4"

/** What ffprobe prints for a file, as JSON. */
function probed(file: { format_name?: string; duration?: string; size?: string; streams?: readonly unknown[] }): string {
  const { streams = [{ codec_type: "video", width: 1920, height: 1080, disposition: { attached_pic: 0 } }], ...format } = file
  return JSON.stringify({ format, streams })
}

beforeEach(() => {
  probe.readProbeSource.mockReset()
  probe.run.mockReset()
  probe.readProbeSource.mockImplementation(async (url: string, read: (input: string, p: unknown) => Promise<string>) =>
    read(url, { inputArgs: [], run: probe.run }),
  )
  probe.run.mockResolvedValue(probed({ format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "42.5", size: "12000000" }))
})

describe("probeImageVideoReference — one guarded read", () => {
  it("reads the container, length, size and picture in one ffprobe call, bounded like every pre-charge read", async () => {
    const file = await probeImageVideoReference(CLIP)
    expect(file).toEqual({ formatNames: ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"], hasPicture: true, durationSec: 42.5, sizeBytes: 12_000_000 })
    expect(probe.readProbeSource).toHaveBeenCalledTimes(1)
    expect(probe.readProbeSource.mock.calls[0]![2]).toEqual({ downloadTimeoutMs: PRE_CHARGE_PROBE_TIMEOUT_MS })
    expect(probe.run).toHaveBeenCalledTimes(1)
    expect(probe.run.mock.calls[0]![1]).toEqual({ timeoutMs: PRE_CHARGE_PROBE_TIMEOUT_MS })
  })

  it("a cover picture is not a picture, and a length or size the file does not declare is absent", async () => {
    probe.run.mockResolvedValue(probed({
      format_name: "mp3",
      streams: [{ codec_type: "audio" }, { codec_type: "video", width: 600, height: 600, disposition: { attached_pic: 1 } }],
    }))
    expect(await probeImageVideoReference(CLIP)).toEqual({ formatNames: ["mp3"], hasPicture: false })
  })
})

describe("imageVideoReferenceRefusal", () => {
  it("passes one readable MP4 on Nano Banana 3, and nothing without a video (no read)", async () => {
    expect(await imageVideoReferenceRefusal({ models: ["nano-banana-3"], videoUrls: [CLIP] })).toBeUndefined()
    expect(await imageVideoReferenceRefusal({ models: ["gpt-image-2"], videoUrls: [] })).toBeUndefined()
    expect(probe.readProbeSource).toHaveBeenCalledTimes(1)
  })

  it("refuses what the request states before reading anything", async () => {
    for (const [args, code] of [
      [{ models: ["nano-banana-2"], videoUrls: [CLIP] }, "video_reference_not_supported"],
      [{ models: ["nano-banana-3", "gpt-image-2"], videoUrls: [CLIP] }, "video_reference_not_supported"],
      [{ models: ["nano-banana-3"], videoUrls: [CLIP, CLIP] }, "too_many_video_references"],
      [{ models: ["nano-banana-3"], videoUrls: [CLIP], masked: true }, "video_reference_with_mask"],
      [{ models: ["nano-banana-3"], videoUrls: ["https://www.youtube.com/watch?v=abc123def45"] }, "video_reference_page_link"],
    ] as const) {
      const refusal = await imageVideoReferenceRefusal(args)
      expect(refusal?.status, code).toBe(400)
      expect(refusal?.code).toBe(code)
      expect(refusal?.message).toMatch(/Nothing was charged\.$/)
    }
    expect(probe.readProbeSource).not.toHaveBeenCalled()
  })

  it("refuses a link that is not a public http(s) one without reading it", async () => {
    const refusal = await imageVideoReferenceRefusal({ models: ["nano-banana-3"], videoUrls: ["ftp://example.com/clip.mp4"] })
    expect(refusal?.code).toBe("invalid_video_reference_url")
    expect(probe.readProbeSource).not.toHaveBeenCalled()
  })

  it("refuses the file the read finds: not a container it takes, no length, too long, too large, no picture", async () => {
    for (const [file, code] of [
      [{ format_name: "avi", duration: "10", size: "1000" }, "video_reference_format"],
      [{ format_name: "matroska,webm", size: "1000" }, "video_reference_no_duration"],
      [{ format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "726", size: "1000" }, "video_reference_too_long"],
      [{ format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "10", size: "141000000" }, "video_reference_too_large"],
      [{ format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "10", streams: [{ codec_type: "audio" }] }, "video_reference_no_picture"],
    ] as const) {
      probe.run.mockResolvedValueOnce(probed(file))
      const refusal = await imageVideoReferenceRefusal({ models: ["nano-banana-3"], videoUrls: [CLIP] })
      expect(refusal?.code, code).toBe(code)
      expect(refusal?.status).toBe(400)
    }
  })

  it("a read that could not run is the retryable 503; a file that cannot be read is a 400", async () => {
    const onProbeFailure = vi.fn()
    // A reader that never started (the server's own passing shortage).
    probe.readProbeSource.mockRejectedValueOnce(Object.assign(new Error("ffprobe was not started"), { notStarted: true }))
    const notRun = await imageVideoReferenceRefusal({ models: ["nano-banana-3"], videoUrls: [CLIP], onProbeFailure })
    expect(onProbeFailure).toHaveBeenCalledTimes(1)
    expect(notRun?.status).toBe(503)

    probe.run.mockResolvedValueOnce("not json")
    const unreadable = await imageVideoReferenceRefusal({ models: ["nano-banana-3"], videoUrls: [CLIP] })
    expect(unreadable).toEqual({
      status: 400,
      code: "video_reference_unreadable",
      message: "Could not read the video reference. The file may be damaged or not a video. Nothing was charged.",
    })
  })
})

describe("the routes' preHandler", () => {
  function fakeReply() {
    const reply = { statusCode: 0, sent: undefined as unknown, status: vi.fn(), send: vi.fn() }
    reply.status.mockImplementation((code: number) => { reply.statusCode = code; return reply })
    reply.send.mockImplementation((payload: unknown) => { reply.sent = payload; return reply })
    return reply
  }
  const req = (body: unknown) => ({ body, log: { warn: vi.fn() } }) as never

  it("answers the rule's code and sentence before the credit check, and lets a usable video through", async () => {
    const handler = imageVideoReferencePreHandler({ runModels: (body) => [body.provider as string], masked: (body) => Boolean(body.maskUrl) })
    const refused = fakeReply()
    await handler(req({ provider: "nano-banana-3", maskUrl: "https://cdn.example.com/m.png", referenceVideoUrls: [CLIP] }), refused as never)
    expect(refused.statusCode).toBe(400)
    expect(refused.sent).toEqual({ error: { code: "video_reference_with_mask", message: "Nano Banana 3 cannot use a video together with a mask. Remove the mask or the video. Nothing was charged." } })

    const passed = fakeReply()
    await handler(req({ provider: "nano-banana-3", referenceVideoUrls: [CLIP] }), passed as never)
    expect(passed.send).not.toHaveBeenCalled()
  })

  it("does nothing without a video, or when the body names its models wrongly (the body check refuses that)", async () => {
    const handler = imageVideoReferencePreHandler({ runModels: () => undefined })
    const reply = fakeReply()
    await handler(req({ provider: "nano-banana-2", referenceVideoUrls: [CLIP] }), reply as never)
    await handler(req({ provider: "nano-banana-2" }), reply as never)
    expect(reply.send).not.toHaveBeenCalled()
    expect(probe.readProbeSource).not.toHaveBeenCalled()
  })
})

describe("referenceVideoUrlsOf / wiredImageVideoReferences", () => {
  it("reads a body's links, and none from an absent or empty list", () => {
    expect(referenceVideoUrlsOf({ referenceVideoUrls: [CLIP] })).toEqual([CLIP])
    expect(referenceVideoUrlsOf({ referenceVideoUrls: [] })).toBeUndefined()
    expect(referenceVideoUrlsOf({})).toBeUndefined()
  })

  it("a workflow run's stated check throws the rule's sentence with its code, and returns the trimmed links otherwise", () => {
    expect(wiredImageVideoReferences({ models: ["nano-banana-3"], videoUrls: [` ${CLIP} `] })).toEqual([CLIP])
    expect(wiredImageVideoReferences({ models: ["gpt-image-2"], videoUrls: undefined })).toBeUndefined()
    let thrown: unknown
    try {
      wiredImageVideoReferences({ models: ["nano-banana-3", "nano-banana-2"], videoUrls: [CLIP] })
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as { errorCode?: string }).errorCode).toBe("video_reference_not_supported")
    expect((thrown as Error).message).toContain("Nano Banana 2 takes no video reference")
  })
})
