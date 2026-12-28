import { describe, it, expect, vi, beforeEach } from "vitest"

// ---------------------------------------------------------------------------
// Hoisted mocks — must be defined before vi.mock() calls
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockRunKieTask = vi.fn()
  const mockRunVeoTask = vi.fn()
  const mockCreateSanitizedError = vi.fn(
    (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  )
  const mockKling3Generate = vi.fn()
  const mockUploadBufferToR2 = vi.fn()
  const mockSafeFetch = vi.fn()
  const mockProbeMediaDuration = vi.fn()
  const mockTrimVideo = vi.fn()
  const mockCleanupWorkDir = vi.fn()
  const mockUploadJobScratchFile = vi.fn()
  const sharpMeta: { format: string; width: number; height: number } = {
    format: "jpeg",
    width: 1024,
    height: 1024,
  }
  return {
    mockRunKieTask,
    mockRunVeoTask,
    mockCreateSanitizedError,
    mockKling3Generate,
    mockUploadBufferToR2,
    mockSafeFetch,
    mockProbeMediaDuration,
    mockTrimVideo,
    mockCleanupWorkDir,
    mockUploadJobScratchFile,
    sharpMeta,
  }
})

vi.mock("../client.js", () => ({
  runKieTask: mocks.mockRunKieTask,
  runVeoTask: mocks.mockRunVeoTask,
  createSanitizedError: mocks.mockCreateSanitizedError,
  MAX_POLL_ATTEMPTS_VIDEO: 120,
}))

vi.mock("../kling3-client.js", () => ({
  kling3Generate: mocks.mockKling3Generate,
}))

vi.mock("../models.js", async () => {
  const actual = await vi.importActual<typeof import("../models.js")>("../models.js")
  return actual
})

// Spread the real module: ensureImageForProvider now keys converted inputs
// with the job-scratch writers (lib/job-scratch.ts), which read more of
// storage than the upload: a replace-everything mock would leave it undefined.
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: mocks.mockUploadBufferToR2,
}))

// video.ts downloads the image via safeFetch (SSRF gate, PR #2897) — NOT global
// fetch. Without mocking it the provider does a real DNS lookup of the test's
// fake hostname and fails with EAI_AGAIN. Mock it to the same shape the global
// fetch stub uses.
vi.mock("../../../lib/safe-fetch.js", () => ({
  safeFetch: mocks.mockSafeFetch,
}))

// The mocked download is not a real file, so the metadata walker would rightly
// refuse to vouch for it and strip it; these tests are about where URLs go.
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("sharp", () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {}
    chain.metadata = () => Promise.resolve({ ...mocks.sharpMeta })
    // .rotate() honours EXIF orientation before the re-encode drops it.
    chain.rotate = () => chain
    chain.resize = () => chain
    chain.jpeg = () => chain
    chain.webp = () => chain
    chain.png = () => chain
    chain.toBuffer = () => Promise.resolve(Buffer.from("converted-jpeg-data"))
    return chain
  }
  const mockSharp = () => makeChain()
  mockSharp.default = mockSharp
  return { default: mockSharp }
})

// A Gemini Omni Video edit measures its source clip and cuts out the stretch it
// edits: the probe, the cut and its upload are stubbed.
vi.mock("../../video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../video/ffmpeg-utils.js")>()),
  probeMediaDuration: mocks.mockProbeMediaDuration,
  cleanupWorkDir: mocks.mockCleanupWorkDir,
}))
vi.mock("../../video/trim-video.js", () => ({ trimVideo: mocks.mockTrimVideo }))
vi.mock("../../../lib/job-scratch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/job-scratch.js")>()),
  uploadJobScratchFile: mocks.mockUploadJobScratchFile,
}))

// ---------------------------------------------------------------------------
// Import class under test
// ---------------------------------------------------------------------------

import { buildVideoCreditModelIdentifier, geminiOmniEditCreditId } from "@nodaro/shared/credits"
import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import { videoRefBilledDurations } from "../../../lib/gemini-omni-12-source.js"
import { KieVideoProvider } from "../video.js"

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let provider: KieVideoProvider
/** Where the stretch cut out of a source clip is uploaded. */
const CUT_URL = "https://scratch.test/cut.mp4"

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks.sharpMeta, { format: "jpeg", width: 1024, height: 1024 })
  mocks.mockUploadBufferToR2.mockResolvedValue(
    "https://cdn.nodaro.ai/images/provider-converted-test.jpg",
  )
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)),
  }))
  mocks.mockSafeFetch.mockResolvedValue({
    ok: true,
    status: 200,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)),
  })
  mocks.mockRunKieTask.mockResolvedValue({
    resultJson: { resultUrls: ["https://x/out.mp4"] },
    taskId: "t1",
    providerMs: 1,
  })
  mocks.mockProbeMediaDuration.mockResolvedValue(30)
  mocks.mockTrimVideo.mockResolvedValue({ videoPath: "/work/cut/output.mp4" })
  mocks.mockUploadJobScratchFile.mockResolvedValue(CUT_URL)
  provider = new KieVideoProvider()
})

// ---------------------------------------------------------------------------
// Gemini Omni Video — textToVideo
// ---------------------------------------------------------------------------

describe("KieVideoProvider — gemini-omni-video textToVideo", () => {
  it("T2V: sends string duration, no video_list, passes resolution and aspect_ratio", async () => {
    await provider.textToVideo(
      "a prompt",
      "gemini-omni-video",
      8,
      "16:9",
      { resolution: "720p" },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.duration).toBe("8")
    expect(capturedInput.video_list).toBeUndefined()
    expect(capturedInput.resolution).toBe("720p")
    expect(capturedInput.aspect_ratio).toBe("16:9")
  })
})

// ---------------------------------------------------------------------------
// Gemini Omni Video — aspect_ratio is MANDATORY on the wire
//
// KIE 422s with "Aspect ratio only supports [16:9, 9:16]" when aspect_ratio is
// absent — unlike every other KIE video model, which defaults it server-side.
// The config panel only *displays* 16:9 as a placeholder and never writes it to
// node data, so an untouched node reached the provider with nothing and EVERY
// run failed (prod job e6dd780e, 2026-07-28). These pin that the provider now
// always emits a value KIE accepts, whatever the caller supplies.
// ---------------------------------------------------------------------------

describe("KieVideoProvider — gemini-omni-video aspect_ratio", () => {
  const aspectOf = () =>
    (mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>).aspect_ratio

  it("I2V: defaults to 16:9 when the caller supplies no aspect ratio", async () => {
    await provider.imageToVideo(
      "https://x/start.png", "a prompt", "gemini-omni-video", 10, undefined, {},
    )
    expect(aspectOf()).toBe("16:9")
  })

  it("T2V: defaults to 16:9 when the caller supplies no aspect ratio", async () => {
    await provider.textToVideo("a prompt", "gemini-omni-video", 8, undefined, {})
    expect(aspectOf()).toBe("16:9")
  })

  it("preserves an explicitly supported ratio", async () => {
    await provider.imageToVideo(
      "https://x/start.png", "a prompt", "gemini-omni-video", 8, undefined,
      { aspectRatio: "9:16" },
    )
    expect(aspectOf()).toBe("9:16")
  })

  it.each([
    ["1:1", "16:9"],
    ["4:3", "16:9"],
    ["21:9", "16:9"],
    ["4:5", "9:16"],
    ["3:4", "9:16"],
    ["9:21", "9:16"],
  ])("snaps unsupported %s to the nearest supported %s", async (requested, expected) => {
    await provider.imageToVideo(
      "https://x/start.png", "a prompt", "gemini-omni-video", 8, undefined,
      { aspectRatio: requested },
    )
    expect(aspectOf()).toBe(expected)
  })

  it.each(["Auto", "adaptive"])("falls back to 16:9 for the non-ratio token %s", async (token) => {
    await provider.textToVideo("a prompt", "gemini-omni-video", 8, token, {})
    expect(aspectOf()).toBe("16:9")
  })

  it("V2V: still sends an aspect ratio alongside video_list", async () => {
    await provider.imageToVideo(
      "https://x/start.png", "a prompt", "gemini-omni-video", 8, undefined,
      { referenceVideoUrls: ["https://x/v.mp4"] },
    )
    expect(aspectOf()).toBe("16:9")
  })
})

// ---------------------------------------------------------------------------
// Gemini Omni Video — imageToVideo
// ---------------------------------------------------------------------------

describe("KieVideoProvider — gemini-omni-video imageToVideo", () => {
  it("I2V: image_urls has the ref then the start frame, and the prompt BINDS the roles — frame vs identity", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "1080p", referenceImageUrls: ["https://x/r.png"] },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    // Platform convention: the caller's reference first (their @image_1), the
    // start frame appended after it.
    expect(capturedInput.image_urls).toEqual(["https://x/r.png", "https://x/start.png"])
    expect(capturedInput.duration).toBe("8")
    expect(capturedInput.resolution).toBe("1080p")
    // The binding is what makes the list mean something to a multimodal model:
    // without it the refs are loose context and the cast drifts (2026-08-14).
    expect(capturedInput.prompt).toBe(
      "a prompt\n\nUse @image_2 as the opening (first) frame of the video. " +
        "@image_1 is an identity reference for this shot's subjects — match its subject's exact appearance; it is not a frame.",
    )
  })

  it("I2V without references stays byte-identical: single image, prompt untouched", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "1080p" },
    )
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.image_urls).toEqual(["https://x/start.png"])
    expect(capturedInput.prompt).toBe("a prompt")
  })

  // ---------------------------------------------------------------------------
  // V2V: an edit is priced by the seconds of the clip it sends, so the stretch
  // to edit is cut out of the source and that whole clip is edited.
  // ---------------------------------------------------------------------------
  describe("V2V", () => {
    /** One edit of a source clip of `clipSec` seconds, and what it sent. */
    const editClip = async (clipSec: number | Error, trim: { videoTrimStart?: number; videoTrimEnd?: number } = {}, resolution = "1080p", referenceVideoDurationsSec?: number[]) => {
      if (clipSec instanceof Error) mocks.mockProbeMediaDuration.mockRejectedValue(clipSec)
      else mocks.mockProbeMediaDuration.mockResolvedValue(clipSec)
      await provider.imageToVideo("https://x/start.png", "a prompt", "gemini-omni-video", 8, undefined, {
        resolution, referenceVideoUrls: ["https://x/v.mp4"], ...(referenceVideoDurationsSec ? { referenceVideoDurationsSec } : {}), ...trim,
      })
      return mocks.mockRunKieTask.mock.calls.at(-1)![1] as Record<string, unknown> & { video_list: Array<{ url: string; start: number; ends: number }> }
    }

    it("sends the trimmed stretch as a clip of its own, and no duration", async () => {
      const sent = await editClip(30, { videoTrimStart: 2, videoTrimEnd: 9 })
      expect(mocks.mockTrimVideo).toHaveBeenCalledWith({ videoUrl: "https://x/v.mp4", startTime: 2, endTime: 9, crf: 18 })
      expect(mocks.mockUploadJobScratchFile).toHaveBeenCalledWith("/work/cut/output.mp4", expect.any(String), "mp4", "video/mp4")
      expect(sent.video_list).toEqual([{ url: CUT_URL, start: 0, ends: 7 }])
      expect(sent.duration).toBeUndefined()
      expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/work/cut")
    })

    it("sends a clip that fits as it is, edited to its end", async () => {
      expect((await editClip(6.4)).video_list).toEqual([{ url: "https://x/v.mp4", start: 0, ends: 7 }])
      expect((await editClip(10.04)).video_list).toEqual([{ url: "https://x/v.mp4", start: 0, ends: 10 }])
      expect(mocks.mockTrimVideo).not.toHaveBeenCalled()
    })

    it.each([
      ["the first 10 s of a longer clip", {}, 0, 10, 10],
      ["a trim wider than 10 s, held to 10 s from its start", { videoTrimStart: 2, videoTrimEnd: 50 }, 2, 12, 10],
      ["a trim of an end alone, held to 10 s", { videoTrimStart: 0, videoTrimEnd: 100 }, 0, 10, 10],
      ["a trim that runs past the clip, to the clip's end", { videoTrimStart: 27, videoTrimEnd: 35 }, 27, 30, 3],
    ])("cuts %s", async (_what, trim, startTime, endTime, ends) => {
      const sent = await editClip(30, trim)
      expect(mocks.mockTrimVideo).toHaveBeenCalledWith(expect.objectContaining({ startTime, endTime }))
      expect(sent.video_list).toEqual([{ url: CUT_URL, start: 0, ends }])
    })

    it("a clip whose length nobody can read is cut to the widest window, the length it is held at", async () => {
      expect((await editClip(new Error("ffprobe failed"))).video_list).toEqual([{ url: CUT_URL, start: 0, ends: 10 }])
      expect(mocks.mockTrimVideo).toHaveBeenCalledWith(expect.objectContaining({ startTime: 0, endTime: 10 }))
    })

    it("a clip that reads longer than when it was priced is cut to the seconds that were paid for", async () => {
      const sent = await editClip(9, {}, "4k", [4])
      expect(mocks.mockTrimVideo).toHaveBeenCalledWith(expect.objectContaining({ startTime: 0, endTime: 4 }))
      expect(sent.video_list).toEqual([{ url: CUT_URL, start: 0, ends: 4 }])
    })

    it("a trim past the clip's end, or a cut that fails, is refused before a task is created", async () => {
      await expect(editClip(5, { videoTrimStart: 9 })).rejects.toThrow(/The trim starts at 9 s, but the source clip is 5 s long/)
      mocks.mockTrimVideo.mockRejectedValue(new Error("ffmpeg failed"))
      await expect(editClip(30)).rejects.toThrow(/Could not cut the source video/)
      expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
    })

    it("the seconds sent are the ones in the credit id, whatever the clip and the trim", async () => {
      for (const clipSec of [0.6, 1, 3.2, 8.04, 10, 10.04, 10.6, 30, Number.NaN]) {
        for (const [start, end] of [[undefined, undefined], [undefined, 5], [0, 4], [0, 10], [0, 25]] as const) {
          const sent = await editClip(clipSec, { videoTrimStart: start, videoTrimEnd: end }, "4k")
          const [pricedSec] = videoRefBilledDurations("gemini-omni-video", [clipSec], { start, end })
          const { start: from, ends } = sent.video_list[0]!
          expect(geminiOmniEditCreditId("gemini-omni-video", pricedSec!, "4k"), `${clipSec} s, trim ${start}-${end}`)
            .toBe(`gemini-omni-video:4k:vref:${ends - from}s`)
        }
      }
    })
  })

  it("Quota: a video eats two slots — trailing refs drop to fit, start frame and video kept", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      {
        resolution: "1080p",
        // start (1) + 5 refs = 6 images + 1 video (2 units) = 8 > 7 → one ref drops
        referenceImageUrls: [
          "https://x/r1.png",
          "https://x/r2.png",
          "https://x/r3.png",
          "https://x/r4.png",
          "https://x/r5.png",
        ],
        referenceVideoUrls: ["https://x/v.mp4"],
      },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.image_urls).toEqual([
      "https://x/r1.png",
      "https://x/r2.png",
      "https://x/r3.png",
      "https://x/r4.png",
      "https://x/start.png",
    ])
    expect(capturedInput.video_list).toBeDefined()
  })

  it("Quota: image-only overflow drops TRAILING refs to fit 7 — the render is never rejected for our own merge", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      {
        resolution: "1080p",
        // start (1) + 7 refs = 8 images total → the last ref drops
        referenceImageUrls: [
          "https://x/r1.png",
          "https://x/r2.png",
          "https://x/r3.png",
          "https://x/r4.png",
          "https://x/r5.png",
          "https://x/r6.png",
          "https://x/r7.png",
        ],
      },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect((capturedInput.image_urls as string[]).length).toBe(7)
    // The start frame is kept (explicit intent) at the end; r7 is the ref dropped.
    expect((capturedInput.image_urls as string[]).at(-1)).toBe("https://x/start.png")
    expect(capturedInput.image_urls as string[]).not.toContain("https://x/r7.png")
    // The binding names exactly the kept span, not the asked-for one.
    expect(capturedInput.prompt).toContain("@image_1 through @image_6")
    expect(capturedInput.prompt).toContain("Use @image_7 as the opening (first) frame")
  })

  // ---------------------------------------------------------------------------
  // Duration snap
  // ---------------------------------------------------------------------------

  it("Duration snap: duration=12 → snaps to 10 (nearest of [4,6,8,10])", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      12,
      undefined,
      { resolution: "720p" },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.duration).toBe("10")
  })

  it("Duration snap: duration=5 → snaps to 4 (nearest of [4,6,8,10])", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      5,
      undefined,
      { resolution: "720p" },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    // 5 is equidistant between 4 and 6; snapToAllowedDuration takes the first
    // best, which is 4 (the reduce starts at 4 and keeps 4 when tied).
    expect(capturedInput.duration).toBe("4")
  })

  // ---------------------------------------------------------------------------
  // Seed sentinel omitted
  // ---------------------------------------------------------------------------

  it("Seed: seed=-1 (sentinel) → input.seed is undefined", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "720p", seed: -1 },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.seed).toBeUndefined()
  })

  it("Seed: seed=42 → input.seed === 42", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "720p", seed: 42 },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.seed).toBe(42)
  })

  // ---------------------------------------------------------------------------
  // >1 source video rejected
  // ---------------------------------------------------------------------------

  it(">1 source video: throws and does NOT call runKieTask when referenceVideoUrls.length === 2", async () => {
    await expect(
      provider.imageToVideo(
        "https://x/start.png",
        "a prompt",
        "gemini-omni-video",
        8,
        undefined,
        {
          resolution: "720p",
          referenceVideoUrls: ["https://x/v1.mp4", "https://x/v2.mp4"],
        },
      ),
    ).rejects.toThrow()

    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
  })

  // ---------------------------------------------------------------------------
  // Off-list resolution defaults to 720p
  // ---------------------------------------------------------------------------

  it("Resolution: off-list value '2k' → captured input.resolution === '720p'", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "2k" },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.resolution).toBe("720p")
  })

  it("Resolution: '1080p' → stays '1080p'", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "1080p" },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.resolution).toBe("1080p")
  })

  it("Resolution: '4k' → stays '4k'", async () => {
    await provider.imageToVideo(
      "https://x/start.png",
      "a prompt",
      "gemini-omni-video",
      8,
      undefined,
      { resolution: "4k" },
    )

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>

    expect(capturedInput.resolution).toBe("4k")
  })
})

// Gemini Omni Video — the listed cost of the run, recorded when the task's own record states no bill:
// what the provider lists per second at the resolution sent, times the seconds made (or edited).
describe("KieVideoProvider — gemini-omni-video listed cost", () => {
  const edit = async (options: Record<string, unknown>) => {
    const run = await provider.imageToVideo("https://x/s.png", "p", "gemini-omni-video", 8, undefined, { referenceVideoUrls: ["https://x/v.mp4"], ...options })
    return run.cost
  }

  it("follows the length and the resolution: 720p, 1080p and 4K each at their own rate", async () => {
    const cost = async (resolution: string, seconds: number) =>
      (await provider.textToVideo("p", "gemini-omni-video", seconds, "16:9", { resolution })).cost
    expect(await cost("720p", 8)).toBeCloseTo(0.36, 6)
    expect(await cost("1080p", 10)).toBeCloseTo(0.5, 6)
    expect(await cost("4k", 4)).toBeCloseTo(0.44, 6)
    expect(await cost("4k", 10)).toBeCloseTo(1.1, 6)
  })

  it("a video edit costs the seconds of the clip it sends, 10 s of a longer one", async () => {
    expect(await edit({ resolution: "1080p" })).toBeCloseTo(0.5, 6)
    expect(await edit({ resolution: "4k" })).toBeCloseTo(1.1, 6)
    expect(await edit({ resolution: "720p", videoTrimStart: 2, videoTrimEnd: 5 })).toBeCloseTo(0.135, 6)
    expect(mocks.mockRunKieTask.mock.calls.at(-1)![1]).toMatchObject({ video_list: [{ start: 0, ends: 3 }], resolution: "720p" })
    mocks.mockProbeMediaDuration.mockResolvedValue(6.4)
    expect(await edit({ resolution: "1080p" })).toBeCloseTo(0.35, 6)
  })

  it("an off-tier length snaps before the cost is read (5 s runs, and costs, 4 s)", async () => {
    const r = await provider.imageToVideo("https://x/s.png", "p", "gemini-omni-video", 5, undefined, { resolution: "720p" })
    expect(r.cost).toBeCloseTo(0.18, 6)
  })

  it("sends the resolution the credit id is built from, a lever left out or off the list being 720p", async () => {
    for (const asked of [undefined, "720p", "1080p", "4k", "4K", "2k", "480p"]) {
      await provider.textToVideo("p", "gemini-omni-video", 8, "16:9", asked ? { resolution: asked } : {})
      const sent = (mocks.mockRunKieTask.mock.calls.at(-1)![1] as { resolution: string }).resolution
      const id = buildVideoCreditModelIdentifier("gemini-omni-video", 8, undefined, "text-to-video", undefined, asked)
      expect(id, `${asked}`).toBe(sent === "720p" ? "gemini-omni-video:8" : `gemini-omni-video:${sent}:8`)
    }
  })

  it("the task's own bill wins over the listed cost", async () => {
    mocks.mockRunKieTask.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://x/out.mp4"] }, taskId: "t1", providerMs: 1, rawRecordInfo: { data: { creditsConsumed: 40 } },
    })
    const r = await provider.textToVideo("p", "gemini-omni-video", 8, "16:9", { resolution: "720p" })
    expect(r).toMatchObject({ cost: 0.2, costBasis: "provider_bill" })
  })
})

// The seconds a run is sent are the seconds its credit id names, whatever length
// the request holds: one it leaves out, Auto (which neither model offers) and a
// length of no seconds are the 8 s default, on both sides.
describe.each(["gemini-omni-video", "gemini-omni-flash"])("KieVideoProvider — %s renders the length it is priced at", (model) => {
  const lengthSent = () => (mocks.mockRunKieTask.mock.calls.at(-1)![1] as { duration: string }).duration
  const lanes = {
    "image-to-video": (duration: number | undefined) => provider.imageToVideo("https://x/start.png", "p", model, duration, undefined, { resolution: "720p" }),
    "text-to-video": (duration: number | undefined) => provider.textToVideo("p", model, duration, "16:9", { resolution: "720p" }),
  }

  it.each(["image-to-video", "text-to-video"] as const)("%s", async (lane) => {
    const lengths = [undefined, VIDEO_DURATION_AUTO, 0, ...Array.from({ length: 60 }, (_, i) => i + 1)]
    for (const duration of lengths) {
      await lanes[lane](duration)
      expect(buildVideoCreditModelIdentifier(model, duration, undefined, lane, undefined, "720p"), `${duration}`).toBe(`${model}:${lengthSent()}`)
    }
  })

  it("every length a request can state is sent as before: the nearest of 4, 6, 8 and 10 s", async () => {
    const sent: Record<string, string> = {}
    for (const duration of [undefined, VIDEO_DURATION_AUTO, 1, 4, 5, 6, 7, 8, 9, 10, 11, 60]) {
      await lanes["image-to-video"](duration)
      sent[`${duration}`] = lengthSent()
    }
    expect(sent).toEqual({ undefined: "8", "-1": "8", 1: "4", 4: "4", 5: "4", 6: "6", 7: "6", 8: "8", 9: "8", 10: "10", 11: "10", 60: "10" })
  })

  it("a length of no seconds is no length: the 8 s it is priced at, not the shortest clip", async () => {
    await lanes["image-to-video"](0)
    expect(lengthSent()).toBe("8")
  })
})

// ---------------------------------------------------------------------------
// Gemini Omni Flash 1.1 — the sibling SKU served by the SAME runGeminiOmni.
// Every assertion above keeps exercising the pro model; these pin the four
// things that must differ per SKU (KIE id, resolution list, tier cost, the
// required `duration`) and the two family behaviours flash must inherit.
// ---------------------------------------------------------------------------

describe("KieVideoProvider — gemini-omni-flash", () => {
  it("dispatches to the PREFIXED KIE id (the pro sibling's is the bare id)", async () => {
    await provider.textToVideo("a prompt", "gemini-omni-flash", 8, "16:9", { resolution: "720p" })

    expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
    expect(mocks.mockRunKieTask.mock.calls[0][0]).toBe("google/gemini-omni-flash-1-1")
  })

  it("T2V/I2V body carries the mandatory aspect_ratio and a string duration", async () => {
    await provider.imageToVideo("https://x/start.png", "a prompt", "gemini-omni-flash", 8, undefined, {})

    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.duration).toBe("8")
    expect(capturedInput.aspect_ratio).toBe("16:9") // never omitted — 422 otherwise
    expect(capturedInput.resolution).toBe("720p")
  })

  it("V2V still carries `duration` (flash's schema lists it as REQUIRED)", async () => {
    await provider.imageToVideo("https://x/start.png", "a prompt", "gemini-omni-flash", 8, undefined, {
      referenceVideoUrls: ["https://x/v.mp4"],
    })

    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.video_list).toBeDefined()
    expect(capturedInput.duration).toBe("8")
  })

  it.each([[2, 9, 9], [0, 100, 10], [2, 50, 12]])("V2V sends the whole source clip and its window, %i to %i ending at %i: its edit has one price", async (start, end, ends) => {
    await provider.imageToVideo("https://x/start.png", "a prompt", "gemini-omni-flash", 8, undefined, {
      referenceVideoUrls: ["https://x/v.mp4"], videoTrimStart: start, videoTrimEnd: end,
    })

    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.video_list).toEqual([{ url: "https://x/v.mp4", start, ends }])
    expect(mocks.mockProbeMediaDuration).not.toHaveBeenCalled()
    expect(mocks.mockTrimVideo).not.toHaveBeenCalled()
  })

  it.each([
    [4, undefined, undefined, 0, 4],
    [6.4, undefined, undefined, 0, 7],
    [4, 2, undefined, 2, 4],
    [4, 1, 9, 1, 4],
    [30, 3, undefined, 3, 13],
    [null, 3, undefined, 3, 13],
  ])("a V2V edit of a clip measured at %s s before the hold, trimmed %s to %s, edits %i to %i", async (measured, videoTrimStart, videoTrimEnd, start, ends) => {
    await provider.imageToVideo("https://x/start.png", "a prompt", "gemini-omni-flash", 8, undefined, {
      referenceVideoUrls: ["https://x/v.mp4"], referenceVideoDurationsSec: [measured], videoTrimStart, videoTrimEnd,
    })

    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.video_list).toEqual([{ url: "https://x/v.mp4", start, ends }])
  })

  it("a V2V trim that starts where the measured clip has ended never reaches the supplier", async () => {
    await expect(provider.imageToVideo("https://x/start.png", "a prompt", "gemini-omni-flash", 8, undefined, {
      referenceVideoUrls: ["https://x/v.mp4"], referenceVideoDurationsSec: [4], videoTrimStart: 4,
    })).rejects.toThrow(/The trim starts at 4 s, but the source clip is 4 s long/)
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
  })

  it("360p is NOT exposed on flash — an off-catalog tier collapses to 720p", async () => {
    // The KIE schema lists 360p, but it shares the 720p/1080p credit band, so
    // the catalog deliberately stops at 720p and the runtime allowlist (which is
    // derived from that catalog) must agree.
    await provider.textToVideo("a prompt", "gemini-omni-flash", 8, "16:9", { resolution: "360p" })

    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.resolution).toBe("720p")
  })

  it("4k survives on flash (a tier the catalog DOES declare)", async () => {
    await provider.textToVideo("a prompt", "gemini-omni-flash", 8, "16:9", { resolution: "4k" })

    const capturedInput = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
    expect(capturedInput.resolution).toBe("4k")
  })

  it("reports the FLASH tier cost, never the pro model's", async () => {
    const r4 = await provider.textToVideo("p", "gemini-omni-flash", 4, "16:9", { resolution: "720p" })
    expect(r4.cost).toBeCloseTo(0.315, 6) // gemini-omni-video lists 0.18 here
    const r10 = await provider.imageToVideo("https://x/s.png", "p", "gemini-omni-flash", 10, undefined, { resolution: "4k" })
    expect(r10.cost).toBeCloseTo(1.05, 6) // gemini-omni-video: 1.1
    const vref = await provider.imageToVideo("https://x/s.png", "p", "gemini-omni-flash", 8, undefined, {
      resolution: "1080p",
      referenceVideoUrls: ["https://x/v.mp4"],
    })
    expect(vref.cost).toBeCloseTo(0.84, 6) // gemini-omni-video: 0.05 a second
    const vref4k = await provider.imageToVideo("https://x/s.png", "p", "gemini-omni-flash", 8, undefined, {
      resolution: "4k",
      referenceVideoUrls: ["https://x/v.mp4"],
    })
    expect(vref4k.cost).toBeCloseTo(1.26, 6) // gemini-omni-video: 0.11 a second
  })

  it("inherits the family rejects: >1 source video and the 7-unit input quota", async () => {
    await expect(
      provider.textToVideo("p", "gemini-omni-flash", 8, "16:9", {
        referenceVideoUrls: ["https://x/v1.mp4", "https://x/v2.mp4"],
      }),
    ).rejects.toThrow(/takes at most 1 reference video/)

    await expect(
      provider.textToVideo("p", "gemini-omni-flash", 8, "16:9", {
        referenceImageUrls: Array.from({ length: 8 }, (_, i) => `https://x/r${i}.png`),
      }),
    ).rejects.toThrow(/takes at most 7 reference images; this request sends 8/)
  })
})
