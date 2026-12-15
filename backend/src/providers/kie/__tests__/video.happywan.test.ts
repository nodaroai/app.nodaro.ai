import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * HappyWan / HappyWan Prime payload guard (decided 2026-12-09).
 *
 * A different model from Wan 3.0 that speaks its request, so it runs through
 * Wan 3.0's bespoke `runWan3` (`speaksWan3Request`). These pins hold what is
 * its own: 2-45 s or Auto (-1), 21:9, a lone last frame, the 50 / 10 / 10
 * reference caps, `reference_task_type: "reference"` on a reference run, no
 * seed, and its per-second cost. Wan 3.0's own pins are video.wan3.test.ts.
 */

// ---------------------------------------------------------------------------
// Hoisted mocks — must be defined before vi.mock() calls
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockRunKieTask = vi.fn()
  const mockCreateSanitizedError = vi.fn(
    (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  )
  const mockUploadBufferToR2 = vi.fn()
  const mockSafeFetch = vi.fn()
  const sharpMeta: { format: string; width: number; height: number } = {
    format: "jpeg",
    width: 1024,
    height: 1024,
  }
  return { mockRunKieTask, mockCreateSanitizedError, mockUploadBufferToR2, mockSafeFetch, sharpMeta }
})

vi.mock("../client.js", () => ({
  runKieTask: mocks.mockRunKieTask,
  runVeoTask: vi.fn(),
  createSanitizedError: mocks.mockCreateSanitizedError,
  MAX_POLL_ATTEMPTS_VIDEO: 120,
}))

// Spread the real module: ensureImageForProvider now keys converted inputs
// with the job-scratch writers (lib/job-scratch.ts), which read more of
// storage than the upload: a replace-everything mock would leave it undefined.
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: mocks.mockUploadBufferToR2,
}))

// video.ts downloads input images through safeFetch (SSRF gate), not global
// fetch — mock it or the fake hostnames below hit a real DNS lookup.
vi.mock("../../../lib/safe-fetch.js", () => ({
  safeFetch: mocks.mockSafeFetch,
}))

// Reference audio is converted on the default send (the format rule's promise);
// these clips stand for files already in a format the model takes. The
// conversion itself is held by reference-audio-default-send.test.ts.
vi.mock("../reference-audio-convert.js", async (orig) => ({
  ...(await orig<typeof import("../reference-audio-convert.js")>()),
  prepareReferenceAudioUrls: vi.fn(async (_provider: string, urls: readonly string[]) => [...urls]),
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

import { KieVideoProvider } from "../video.js"
import { buildWan3Request } from "../wan-3.js"

let provider: KieVideoProvider

/** The `input` object handed to runKieTask by the call under test. */
const captured = () => mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
/** The KIE model id handed to runKieTask. */
const capturedModel = () => mocks.mockRunKieTask.mock.calls[0][0] as string

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks.sharpMeta, { format: "jpeg", width: 1024, height: 1024 })
  mocks.mockUploadBufferToR2.mockResolvedValue("https://cdn.nodaro.ai/images/converted.jpg")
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
  provider = new KieVideoProvider()
})

const again = () => {
  vi.clearAllMocks()
  mocks.mockRunKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://x/out.mp4"] }, taskId: "t1" })
}

describe("HappyWan — KIE model id (Wan 3.0's runner, a model of its own)", () => {
  it("happywan dispatches to happywan/video on both lanes", async () => {
    await provider.imageToVideo("https://x/start.png", "p", "happywan", 5)
    expect(capturedModel()).toBe("happywan/video")
    again()
    await provider.textToVideo("p", "happywan", 5, "16:9")
    expect(capturedModel()).toBe("happywan/video")
  })

  it("happywan-prime dispatches to happywan/video-prime", async () => {
    await provider.textToVideo("p", "happywan-prime", 5, "16:9")
    expect(capturedModel()).toBe("happywan/video-prime")
  })

  it("Wan 3.0 still dispatches to its own id", async () => {
    await provider.textToVideo("p", "wan-3", 5, "16:9")
    expect(capturedModel()).toBe("wan/3-0-video")
  })
})

describe("HappyWan — duration", () => {
  it("an integer 2..45; past 45 snaps to 45", async () => {
    await provider.textToVideo("p", "happywan", 45, "16:9")
    expect(captured().duration).toBe(45)
    again()
    await provider.textToVideo("p", "happywan", 60, "16:9")
    expect(captured().duration).toBe(45)
    again()
    await provider.textToVideo("p", "happywan", 2, "16:9")
    expect(captured().duration).toBe(2)
  })

  it("Auto (-1) is sent as asked on both lanes; Wan 3.0 still takes its default", async () => {
    await provider.textToVideo("p", "happywan", -1, "16:9")
    expect(captured().duration).toBe(-1)
    again()
    await provider.imageToVideo("https://x/start.png", "p", "happywan-prime", -1)
    expect(captured().duration).toBe(-1)
    again()
    await provider.textToVideo("p", "wan-3", -1, "16:9")
    expect(captured().duration).toBe(5)
  })

  it("an omitted or 0 duration takes the 5 s default", async () => {
    await provider.textToVideo("p", "happywan", undefined, "16:9")
    expect(captured().duration).toBe(5)
    again()
    await provider.textToVideo("p", "happywan", 0, "16:9")
    expect(captured().duration).toBe(5)
  })
})

describe("HappyWan — resolution, aspect, audio, seed", () => {
  it("sends the UPPERCASE tier, 720P when none or an unknown one is asked (KIE's own default is 1080P)", async () => {
    await provider.textToVideo("p", "happywan", 5, "16:9", { resolution: "1080p" })
    expect(captured().resolution).toBe("1080P")
    again()
    await provider.textToVideo("p", "happywan", 5, "16:9")
    expect(captured().resolution).toBe("720P")
    again()
    await provider.textToVideo("p", "happywan", 5, "16:9", { resolution: "4k" })
    expect(captured().resolution).toBe("720P")
  })

  it("takes 21:9 (Wan 3.0 snaps it to 16:9); adaptive by default", async () => {
    await provider.textToVideo("p", "happywan", 5, "21:9")
    expect(captured().aspect_ratio).toBe("21:9")
    again()
    await provider.imageToVideo("https://x/start.png", "p", "happywan", 5)
    expect(captured().aspect_ratio).toBe("adaptive")
  })

  it("audio on by default, off on request", async () => {
    await provider.textToVideo("p", "happywan", 5, "16:9")
    expect(captured().audio).toBe(true)
    again()
    await provider.textToVideo("p", "happywan", 5, "16:9", { sound: false })
    expect(captured().audio).toBe(false)
  })

  it("never sends a seed (no seed in the schema)", async () => {
    await provider.textToVideo("p", "happywan", 5, "16:9", { seed: 12345 })
    expect(captured().seed).toBeUndefined()
  })

  it("never sends output_format, return_last_frame or nsfw_checker", async () => {
    await provider.imageToVideo("https://x/start.png", "p", "happywan", 5, undefined, { nsfwChecker: true })
    const input = captured()
    expect(input.output_format).toBeUndefined()
    expect(input.return_last_frame).toBeUndefined()
    expect(input.nsfw_checker).toBeUndefined()
  })
})

describe("HappyWan — frames and references", () => {
  it("a lone last frame is sent as last_frame_url (Wan 3.0 folds it into a reference image)", async () => {
    await provider.imageToVideo(undefined, "p", "happywan", 5, "https://x/end.png")
    const input = captured()
    expect(input.last_frame_url).toBe("https://x/end.png")
    expect(input.first_frame_url).toBeUndefined()
    expect(input.reference_image_urls).toBeUndefined()
    expect(input.reference_task_type).toBeUndefined()
  })

  it("first + last frames: both frame fields, no reference task type", async () => {
    await provider.imageToVideo("https://x/start.png", "p", "happywan", 5, "https://x/end.png")
    const input = captured()
    expect(input.first_frame_url).toBe("https://x/start.png")
    expect(input.last_frame_url).toBe("https://x/end.png")
    expect(input.reference_task_type).toBeUndefined()
  })

  it("any reference list declares reference_task_type: reference, and a frame joins the reference images", async () => {
    await provider.imageToVideo("https://x/start.png", "a prompt", "happywan", 5, undefined, {
      referenceImageUrls: ["https://x/ref1.png"],
    })
    const input = captured()
    expect(input.reference_task_type).toBe("reference")
    expect(input.first_frame_url).toBeUndefined()
    expect(input.reference_image_urls).toEqual(["https://x/ref1.png", "https://x/start.png"])
    again()
    await provider.textToVideo("p", "happywan-prime", 5, "16:9", { referenceVideoUrls: ["https://x/v1.mp4"] })
    expect(captured().reference_task_type).toBe("reference")
    again()
    await provider.textToVideo("p", "happywan", 5, "16:9", { referenceAudioUrls: ["https://x/a1.mp3"] })
    expect(captured().reference_task_type).toBe("reference")
  })

  it("a text run sends no reference task type; Wan 3.0 never sends one", async () => {
    await provider.textToVideo("p", "happywan", 5, "16:9")
    expect(captured().reference_task_type).toBeUndefined()
    again()
    await provider.textToVideo("p", "wan-3", 5, "16:9", { referenceImageUrls: ["https://x/ref1.png"] })
    expect(captured().reference_task_type).toBeUndefined()
  })

  it("caps at 50 images / 10 videos / 10 audio clips", async () => {
    await provider.textToVideo("p", "happywan", 5, "16:9", {
      referenceImageUrls: Array.from({ length: 55 }, (_, i) => `https://x/i${i}.png`),
      referenceVideoUrls: Array.from({ length: 12 }, (_, i) => `https://x/v${i}.mp4`),
      referenceAudioUrls: Array.from({ length: 12 }, (_, i) => `https://x/a${i}.mp3`),
    })
    const input = captured()
    expect((input.reference_image_urls as string[]).length).toBe(50)
    expect((input.reference_video_urls as string[]).length).toBe(10)
    expect((input.reference_audio_urls as string[]).length).toBe(10)
  })
})

describe("HappyWan — editing a clip (decided 2026-12-09)", () => {
  const SOURCE = "https://example.com/input-video.mp4"
  const PROMPT = "Change the season in Video1 to winter: snow on the ground and falling snowflakes, keep the people and camera movement the same."

  it("the builder sends the schema's edit example exactly", () => {
    const { input } = buildWan3Request({
      modelKey: "happywan", prompt: PROMPT, durationSec: -1, resolution: "720p", aspectRatio: "adaptive",
      referenceVideoUrls: [SOURCE], referenceTaskType: "edit",
    })
    // The schema's edit example, key for key.
    expect(input).toEqual({
      prompt: PROMPT,
      reference_video_urls: [SOURCE],
      reference_task_type: "edit",
      resolution: "720P",
      aspect_ratio: "adaptive",
      duration: -1,
      audio: true,
    })
  })

  it("an edit asked with a length and a ratio is sent in the clip's own shape (adaptive, -1)", () => {
    const { input } = buildWan3Request({
      modelKey: "happywan-prime", prompt: "make it night", durationSec: 10, resolution: "1080p", aspectRatio: "16:9",
      referenceVideoUrls: [SOURCE], referenceTaskType: "edit",
    })
    expect(input).toMatchObject({ reference_task_type: "edit", aspect_ratio: "adaptive", duration: -1, resolution: "1080P" })
  })

  it("an edit keeps its reference images and sound beside the clip", () => {
    const { input } = buildWan3Request({
      modelKey: "happywan", prompt: "p", durationSec: -1, referenceVideoUrls: [SOURCE], referenceTaskType: "edit",
      referenceImageUrls: ["https://x/ref1.png"], referenceAudioUrls: ["https://x/a1.mp3"],
    })
    expect(input).toMatchObject({
      reference_task_type: "edit",
      reference_video_urls: [SOURCE],
      reference_image_urls: ["https://x/ref1.png"],
      reference_audio_urls: ["https://x/a1.mp3"],
    })
  })

  it("an edit with no clip, or with two, is not sent as an edit by the builder", () => {
    const none = buildWan3Request({ modelKey: "happywan", prompt: "p", durationSec: 5, referenceImageUrls: ["https://x/ref1.png"], referenceTaskType: "edit" }).input
    expect(none.reference_task_type).toBe("reference")
    expect(none.duration).toBe(5)
    const two = buildWan3Request({ modelKey: "happywan", prompt: "p", durationSec: 5, referenceVideoUrls: [SOURCE, "https://x/v2.mp4"], referenceTaskType: "edit" }).input
    expect(two.reference_task_type).toBe("reference")
  })

  // Extend Video's `extend` is the model's recipe type (decided 2026-12-10), sent as declared: see
  // "a declared extend" below. Every other request with a clip and no listed type is a reference run.
  it("a clip with no type, or Auto, is sent as reference; an edit is never inferred; Wan 3.0 never sends a type", () => {
    for (const referenceTaskType of [undefined, "auto"] as const) {
      const run = buildWan3Request({ modelKey: "happywan", prompt: "p", durationSec: 5, referenceVideoUrls: [SOURCE], referenceTaskType }).input
      expect(run.reference_task_type, String(referenceTaskType)).toBe("reference")
      expect(run.duration).toBe(5)
    }
    const wan3 = buildWan3Request({ modelKey: "wan-3", prompt: "p", durationSec: 5, referenceVideoUrls: [SOURCE], referenceTaskType: "edit" }).input
    expect(wan3.reference_task_type).toBeUndefined()
  })

  it("the provider sends the edit as built, and refuses two clips before anything is sent", async () => {
    await provider.textToVideo(PROMPT, "happywan", -1, "adaptive", { referenceVideoUrls: [SOURCE], referenceTaskType: "edit" })
    expect(captured()).toMatchObject({ reference_task_type: "edit", aspect_ratio: "adaptive", duration: -1, reference_video_urls: [SOURCE] })
    again()
    await expect(provider.textToVideo("p", "happywan-prime", -1, "adaptive", {
      referenceVideoUrls: [SOURCE, "https://x/v2.mp4"], referenceTaskType: "edit",
    })).rejects.toThrow(/at most 1 reference video for an edit/)
    expect(mocks.mockRunKieTask).not.toHaveBeenCalled()
  })
})

// The poll: an edit is sized on its clip's measured length at the edit's own
// render budget (`renderBudget.edit`, models.ts; render-budgets.test.ts holds
// the figures). The runner hands the poller the clip lengths it was given.
describe("HappyWan — how long the default send is polled", () => {
  const SOURCE = "https://x/source.mp4"
  const PROMPT = "Make it winter in Video1."
  /** The poll ceiling handed to runKieTask. */
  const pollAttempts = () => mocks.mockRunKieTask.mock.calls[0][3] as number

  // An edit waits what it waited before (an Auto run: 187 polls, 30 min) or its curve's wait if
  // longer, never past the long kind's threshold less 30 min (276 polls, 44.87 min).
  it.each([
    ["happywan", [6], 187],
    ["happywan", [40], 276],
    ["happywan", [44.2], 276],
    ["happywan", undefined, 276],
    ["happywan-prime", [6], 187],
    ["happywan-prime", undefined, 187],
  ] as const)("%s: an edit of a %j s clip is polled %d times", async (model, durations, attempts) => {
    await provider.textToVideo(PROMPT, model, -1, "adaptive", {
      referenceVideoUrls: [SOURCE], referenceTaskType: "edit", resolution: "1080p",
      ...(durations ? { referenceVideoDurationsSec: [...durations] } : {}),
    })
    expect(captured()).toMatchObject({ reference_task_type: "edit", duration: -1 })
    expect(pollAttempts()).toBe(attempts)
  })

  it("a generation is polled as before: a 45 s run 187 times, a 10 s reference run at the standard ceiling", async () => {
    await provider.textToVideo(PROMPT, "happywan", 45, "16:9", { resolution: "1080p" })
    expect(pollAttempts()).toBe(187)
    again()
    await provider.textToVideo(PROMPT, "happywan", 10, "16:9", { resolution: "1080p", referenceVideoUrls: [SOURCE], referenceVideoDurationsSec: [6] })
    expect(captured()).toMatchObject({ reference_task_type: "reference" })
    expect(pollAttempts()).toBe(120)
  })

  it("Wan 3.0, which declares no render budget, keeps the standard ceiling", async () => {
    await provider.textToVideo(PROMPT, "wan-3", 10, "16:9", { resolution: "1080p", referenceVideoUrls: [SOURCE], referenceVideoDurationsSec: [6] })
    expect(pollAttempts()).toBe(120)
  })
})

describe("HappyWan — reported provider cost (KIE credits × $0.005 a second)", () => {
  const cases: Array<[string, string, number, number]> = [
    ["happywan", "480p", 5, 0.25],
    ["happywan", "720p", 5, 0.5],
    ["happywan", "1080p", 5, 1],
    ["happywan-prime", "480p", 5, 0.34],
    ["happywan-prime", "720p", 5, 0.7],
    ["happywan-prime", "1080p", 5, 1.4],
  ]
  it.each(cases)("%s @%s × %ds", async (model, resolution, duration, expected) => {
    const r = await provider.textToVideo("p", model, duration, "16:9", { resolution })
    expect(r.cost).toBeCloseTo(expected, 6)
  })

  it("an Auto run reads the longest length (45 s) until the worker re-prices it", async () => {
    const r = await provider.textToVideo("p", "happywan", -1, "16:9", { resolution: "720p" })
    expect(r.cost).toBeCloseTo(0.1 * 45, 6)
  })

  it("measured reference clips add their seconds at the clips' rate (rounded up)", async () => {
    const r = await provider.textToVideo("p", "happywan-prime", 10, "16:9", {
      resolution: "720p",
      referenceVideoUrls: ["https://x/v1.mp4"],
      referenceVideoDurationsSec: [4.2],
    })
    expect(r.cost).toBeCloseTo(0.14 * 10 + 0.084 * 5, 6)
  })
})

// Decided 2026-12-10: Extend Video on HappyWan — the run declares `extend`
// (the catalog lists it) and goes at the clip's own shape.
describe("HappyWan — a declared extend (Extend Video)", () => {
  it("a run with a reference video asking for extend sends reference_task_type: extend at adaptive", async () => {
    for (const model of ["happywan", "happywan-prime"]) {
      again()
      await provider.textToVideo("Continue Video1 forward by 5 seconds: x", model, 5, "16:9", {
        referenceVideoUrls: ["https://x/tail.mp4"],
        referenceTaskType: "extend",
      })
      const input = captured()
      expect(input.reference_task_type, model).toBe("extend")
      expect(input.aspect_ratio, model).toBe("adaptive")
      expect(input.duration, model).toBe(5)
      expect(input.reference_video_urls, model).toEqual(["https://x/tail.mp4"])
    }
  })

  it("an extend with no reference video stays what it was: a text run sends no task type", async () => {
    await provider.textToVideo("p", "happywan", 5, "16:9", { referenceTaskType: "extend" })
    expect(captured().reference_task_type).toBeUndefined()
  })

  it("Wan 3.0 never sends one, extend asked or not", async () => {
    await provider.textToVideo("p", "wan-3", 5, "16:9", { referenceVideoUrls: ["https://x/tail.mp4"], referenceTaskType: "extend" })
    expect(captured().reference_task_type).toBeUndefined()
  })
})
