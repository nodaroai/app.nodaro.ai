/**
 * Kling 3 Omni on KIE: ONE Nodaro id over two endpoints, both
 * `additionalProperties: false`. A run with frames goes to
 * `kling-3.0-omni/image-to-video` (one picture, or two: the first and the last
 * frame), a run with reference images alone to
 * `kling-3.0-omni/reference-to-video`. Neither takes frames and references
 * together: that run is made elsewhere, and this runner refuses it rather than
 * drop a picture.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({
  runKieTask: vi.fn(),
  uploadBufferToR2: vi.fn(),
  safeFetch: vi.fn(),
  resize: vi.fn(),
  extend: vi.fn(),
  png: vi.fn(),
  picture: { format: "jpeg", width: 1024, height: 1024 } as { format: string; width: number; height: number },
}))

vi.mock("../client.js", () => ({
  runKieTask: mocks.runKieTask,
  runVeoTask: vi.fn(),
  createSanitizedError: (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  MAX_POLL_ATTEMPTS_VIDEO: 120,
}))
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: mocks.uploadBufferToR2,
}))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.safeFetch }))
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("sharp", () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {}
    chain.metadata = () => Promise.resolve({ ...mocks.picture })
    chain.rotate = () => chain
    chain.resize = (...args: unknown[]) => { mocks.resize(...args); return chain }
    chain.extend = (...args: unknown[]) => { mocks.extend(...args); return chain }
    chain.jpeg = () => chain
    chain.webp = () => chain
    chain.png = () => { mocks.png(); return chain }
    chain.toBuffer = () => Promise.resolve(Buffer.from("converted"))
    return chain
  }
  const mockSharp = () => makeChain()
  mockSharp.default = mockSharp
  return { default: mockSharp }
})

import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { KieVideoProvider } from "../video.js"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, KLING_3_OMNI_REFERENCE_MODEL } from "../models.js"

const START = "https://x/start.png"
const END = "https://x/end.png"
const refs = (n: number) => Array.from({ length: n }, (_, i) => `https://x/r${i + 1}.png`)

const provider = new KieVideoProvider()
type Options = Parameters<KieVideoProvider["imageToVideo"]>[5]
const run = (args: { start?: string; end?: string; prompt?: string; duration?: number; options?: Options }) =>
  provider.imageToVideo(args.start, "prompt" in args ? args.prompt : "she turns", "kling-3-omni", args.duration, args.end, args.options)
/** The request the last run sent. */
const sent = () => {
  const [model, input] = mocks.runKieTask.mock.calls.at(-1)! as [string, Record<string, unknown>]
  return { model, input }
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks.picture, { format: "jpeg", width: 1024, height: 1024 })
  mocks.uploadBufferToR2.mockResolvedValue("https://cdn.nodaro.ai/images/converted.png")
  mocks.safeFetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)) })
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://x/out.mp4"] }, taskId: "t1", providerMs: 7 })
})

describe("Kling 3 Omni's KIE entry", () => {
  it("is image-to-video only, takes no seed, and lists the lengths the catalog offers", () => {
    const entry = KIE_VIDEO_MODELS["kling-3-omni"]!
    expect(entry.model).toBe("kling-3.0-omni/image-to-video")
    expect(KLING_3_OMNI_REFERENCE_MODEL).toBe("kling-3.0-omni/reference-to-video")
    expect(entry).toMatchObject({ omitSeed: true, supportsEndFrame: true, acceptsResolution: true })
    expect(entry.allowedDurations).toEqual(MODEL_CATALOG["kling-3-omni"]!.durations)
    expect(KIE_TEXT_TO_VIDEO_MODELS["kling-3-omni"]).toBeUndefined()
  })
})

describe("a run with frames", () => {
  it("sends the start frame alone, follows its shape, and sends nothing else the schema refuses", async () => {
    const result = await run({
      start: START, duration: 8,
      options: { resolution: "1080p", aspectRatio: "9:16", seed: 42, cfgScale: 0.5, motionPrompt: "pan", mode: "pro" },
    })
    expect(sent()).toEqual({
      model: "kling-3.0-omni/image-to-video",
      input: {
        prompt: "she turns", image_urls: [START], duration: 8, resolution: "1080p", aspect_ratio: "auto",
        audio: true, customize_multi_shots: false, prefer_multi_shots: false,
      },
    })
    expect(result).toMatchObject({ url: "https://x/out.mp4", kieTaskId: "t1", providerMs: 7 })
  })

  it("sends the start and the end frame as the first and the last picture", async () => {
    await run({ start: START, end: END })
    expect(sent().input).toMatchObject({ image_urls: [START, END], aspect_ratio: "auto", duration: 5, resolution: "720p" })
  })

  it("a blank or missing prompt becomes the platform's own: the endpoint requires one", async () => {
    for (const prompt of [undefined, "", "  "]) {
      await run({ start: START, prompt })
      expect(sent().input.prompt).toBe("smooth cinematic motion")
    }
  })

  it("a negative prompt is worded into the prompt: the endpoint has no field for it", async () => {
    await run({ start: START, options: { negativePrompt: "blurry" } })
    expect(sent().input.prompt).toBe("she turns\nAvoid: blurry")
    expect(sent().input).not.toHaveProperty("negative_prompt")
  })
})

describe("a run with reference images alone", () => {
  it("sends them to the reference endpoint in the ratio asked for", async () => {
    await run({ options: { referenceImageUrls: refs(3), aspectRatio: "9:16" } })
    expect(sent()).toEqual({
      model: "kling-3.0-omni/reference-to-video",
      input: {
        prompt: "she turns", image_urls: refs(3), duration: 5, resolution: "720p", aspect_ratio: "9:16",
        audio: true, customize_multi_shots: false, prefer_multi_shots: false,
      },
    })
  })

  it("16:9 where the request names no ratio this endpoint has", async () => {
    for (const aspectRatio of [undefined, "auto", "4:3", "21:9"]) {
      await run({ options: { referenceImageUrls: refs(1), aspectRatio } })
      expect(sent().input.aspect_ratio, String(aspectRatio)).toBe("16:9")
    }
    await run({ options: { referenceImageUrls: refs(1), aspectRatio: "1:1" } })
    expect(sent().input.aspect_ratio).toBe("1:1")
  })

  it("takes seven at most, and never fetches the ones past them", async () => {
    await run({ options: { referenceImageUrls: refs(9) } })
    expect(sent().input.image_urls).toEqual(refs(7))
    expect(mocks.safeFetch).toHaveBeenCalledTimes(7)
  })
})

describe("a run neither endpoint takes is refused before anything is sent or fetched", () => {
  it.each([
    ["a start frame with reference images", { start: START, options: { referenceImageUrls: refs(1) } }],
    ["an end frame with reference images", { end: END, options: { referenceImageUrls: refs(1) } }],
    ["both frames with reference images", { start: START, end: END, options: { referenceImageUrls: refs(2) } }],
    ["an end frame alone", { end: END }],
    ["no picture at all", {}],
  ])("%s", async (_name, args) => {
    await expect(run(args)).rejects.toThrow(/Kling 3 Omni/)
    expect(mocks.runKieTask).not.toHaveBeenCalled()
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })
})

describe("what is sent is what the credit identifier names", () => {
  it("at every length, size and sound setting, a left-out one included", async () => {
    for (const duration of [undefined, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 30, -1]) {
      for (const resolution of [undefined, "720p", "1080p", "1080P", "480p", "4K"]) {
        for (const sound of [undefined, false, true]) {
          for (const generateAudio of [undefined, false, true]) {
            await run({ start: START, duration, options: { resolution, sound, generateAudio } })
            const { input } = sent()
            expect(Number.isInteger(input.duration)).toBe(true)
            expect(`kling-3-omni:${input.duration}s:${input.resolution}${input.audio ? ":audio" : ""}`)
              .toBe(buildVideoCreditModelIdentifier("kling-3-omni", duration, { sound, generateAudio }, "image-to-video", undefined, resolution))
          }
        }
      }
    }
  })
})

describe("what a run records as its cost", () => {
  it("the task's own bill where its record states one", async () => {
    mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://x/out.mp4"] }, rawRecordInfo: { data: { creditsConsumed: 100 } } })
    expect(await run({ start: START })).toMatchObject({ cost: 0.5, costBasis: "provider_bill" })
  })

  it("else the listed rate for the seconds, size and sound sent", async () => {
    const cases = [
      ["720p", false, 75.5], ["720p", true, 101], ["1080p", false, 101], ["1080p", true, 126],
    ] as const
    for (const [resolution, sound, kieCredits] of cases) {
      const result = await run({ start: START, duration: 5, options: { resolution, generateAudio: sound } })
      expect(result.cost, `${resolution} ${sound}`).toBeCloseTo(kieCredits * 0.005, 10)
      expect(result.costBasis).toBe("formula")
    }
  })
})

describe("its pictures are prepared under the model's own limits", () => {
  it("a WebP goes as a PNG: the endpoints take JPEG and PNG only", async () => {
    mocks.picture.format = "webp"
    await run({ start: START })
    expect(mocks.png).toHaveBeenCalled()
    expect(sent().input.image_urls).toEqual(["https://cdn.nodaro.ai/images/converted.png"])
  })

  it("a picture under 300 px a side is enlarged", async () => {
    Object.assign(mocks.picture, { width: 200, height: 200 })
    await run({ start: START })
    expect(mocks.resize).toHaveBeenCalled()
    expect(sent().input.image_urls).toEqual(["https://cdn.nodaro.ai/images/converted.png"])
  })

  it("a frame outside the shapes the model takes is refused; a reference image is padded to one", async () => {
    Object.assign(mocks.picture, { width: 1500, height: 300 })
    await expect(run({ start: START })).rejects.toThrow(/start frame|aspect ratio|shape/i)
    expect(mocks.runKieTask).not.toHaveBeenCalled()
    await run({ options: { referenceImageUrls: refs(1) } })
    expect(mocks.extend).toHaveBeenCalled()
    expect(sent().input.image_urls).toEqual(["https://cdn.nodaro.ai/images/converted.png"])
  })
})
