// @test-watches backend/src/providers/fal/__tests__/fixtures/sam3-*.json
import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const runFalRequest = vi.fn()
vi.mock("../client.js", () => ({ runFalRequest: (opts: unknown) => runFalRequest(opts) }))
// The per-object masks file (URL mode): its bytes, or a failed fetch.
const fileChunks = vi.fn<(url: string) => AsyncGenerator<Buffer>>()
vi.mock("../../../lib/safe-fetch-bytes.js", () => ({ boundedPublicChunks: (url: string) => fileChunks(url) }))

import {
  locateSam3ObjectMasks,
  parseSam3ObjectFrames,
  parseSam3VideoOutput,
  readSam3ObjectMasks,
  runSam3Video,
  SAM3_VIDEO_MODELS,
} from "../sam3-video.js"
import { decodeMaskRle } from "../../video/video-mask.js"

const fixture = JSON.parse(readFileSync(resolve(__dirname, "fixtures/sam3-video-rle.json"), "utf8")) as {
  width: number
  height: number
  response: { rle: string[] }
}

/** SCHEMA-DERIVED, NOT RECORDED (see its `_note`): an answer with `objects`, written from the published schema. */
const objectsFixture = JSON.parse(readFileSync(resolve(__dirname, "fixtures/sam3-1-video-objects.schema.json"), "utf8")) as {
  width: number
  height: number
  response: { rle: string[]; objects: Array<Array<{ object_id: number; rle: string; box?: number[] }>> }
}

async function* bytes(...parts: string[]): AsyncGenerator<Buffer> {
  for (const p of parts) yield Buffer.from(p)
}

beforeEach(() => {
  runFalRequest.mockReset()
  fileChunks.mockReset()
})

describe("SAM 3 video (fal)", () => {
  it("reads the endpoint's recorded answer as one RLE per frame, decodable on the clip's geometry", () => {
    const rle = parseSam3VideoOutput(fixture.response)
    expect(rle).toHaveLength(3)
    const frame = new Uint8Array(fixture.width * fixture.height)
    // The recorded frame 0 covers ~43 % of the frame (the trees); the blank frame nothing.
    expect(decodeMaskRle(rle[0]!, frame) / frame.length).toBeGreaterThan(0.4)
    expect(decodeMaskRle(rle[1]!, frame)).toBe(0)
    expect(decodeMaskRle(rle[2]!, frame) / frame.length).toBeGreaterThan(0.4)
  })

  it("refuses any other shape loudly (the published schema's { video } included)", () => {
    expect(() => parseSam3VideoOutput({ video: { url: "https://x/y.mp4" } })).toThrow(/unexpected shape/)
    expect(() => parseSam3VideoOutput({ rle: [1, 2] })).toThrow(/unexpected shape/)
    expect(() => parseSam3VideoOutput(null)).toThrow(/unexpected shape/)
    expect(() => parseSam3VideoOutput({ rle: [] })).toThrow(/no frames/)
    // Deterministic: the same request answers the same shape, and a retry would pay again.
    expect(() => parseSam3VideoOutput({ video: {} })).toThrow(expect.objectContaining({ deterministic: true }))
  })

  it.each([
    ["sam-3.1", "fal-ai/sam-3-1/video-rle", 0.01],
    ["sam-3", "fal-ai/sam-3/video-rle", 0.005],
  ] as const)("%s: its own endpoint, apply_mask: true (the only setting that tracks every object on every frame), priced per 16 frames", async (model, endpoint, rate) => {
    runFalRequest.mockResolvedValue({ output: fixture.response, requestId: "req-1" })
    const out = await runSam3Video({ model, videoUrl: "https://x/clip.mp4", prompt: "tree", threshold: 0.4, frameCount: 90 })
    expect(SAM3_VIDEO_MODELS[model].endpoint).toBe(endpoint)
    expect(runFalRequest).toHaveBeenCalledWith(expect.objectContaining({
      endpoint,
      input: { video_url: "https://x/clip.mp4", prompt: "tree", apply_mask: true, detection_threshold: 0.4 },
    }))
    // No reconcile registration: its RLE is rendered locally, which the generic fal finalize cannot do.
    expect(runFalRequest.mock.calls[0]![0]).not.toHaveProperty("reconcileOpts")
    for (const key of ["resumeRequestId", "onSubmitted", "statusErrorRetries"]) expect(runFalRequest.mock.calls[0]![0]).not.toHaveProperty(key)
    expect(out.requestId).toBe("req-1")
    expect(out.cost).toBeCloseTo(Math.ceil(90 / 16) * rate, 10)
  })

  it.each(["sam-3.1", "sam-3"] as const)("%s without maxObjects / objectMasks: the request is byte for byte the one of before, and the answer has no objects", async (model) => {
    runFalRequest.mockResolvedValue({ output: objectsFixture.response, requestId: "req-1" })
    const out = await runSam3Video({ model, videoUrl: "https://x/clip.mp4", prompt: "tree", threshold: 0.4, frameCount: 3 })
    const input = (runFalRequest.mock.calls[0]![0] as { input: Record<string, unknown> }).input
    expect(JSON.stringify(input)).toBe('{"video_url":"https://x/clip.mp4","prompt":"tree","apply_mask":true,"detection_threshold":0.4}')
    // Even an answer that carries objects is not read when they were not asked for.
    expect(out).not.toHaveProperty("objects")
    expect(Object.keys(out).sort()).toEqual(["cost", "requestId", "rle"])
  })

  it("sam-3.1 with maxObjects sends max_num_objects after the request of before, and asks for no objects", async () => {
    runFalRequest.mockResolvedValue({ output: fixture.response, requestId: "req-1" })
    const out = await runSam3Video({ model: "sam-3.1", videoUrl: "https://x/clip.mp4", prompt: "face", threshold: 0.5, maxObjects: 64 })
    const input = (runFalRequest.mock.calls[0]![0] as { input: Record<string, unknown> }).input
    expect(JSON.stringify(input)).toBe('{"video_url":"https://x/clip.mp4","prompt":"face","apply_mask":true,"detection_threshold":0.5,"max_num_objects":64}')
    expect(out).not.toHaveProperty("objects")
  })

  it("sam-3.1 with objectMasks asks for return_object_rles and reads each frame's objects (schema-derived fixture)", async () => {
    runFalRequest.mockResolvedValue({ output: objectsFixture.response, requestId: "req-1" })
    const out = await runSam3Video({ model: "sam-3.1", videoUrl: "https://x/clip.mp4", prompt: "person", threshold: 0.5, objectMasks: true, maxObjects: 128 })
    const input = (runFalRequest.mock.calls[0]![0] as { input: Record<string, unknown> }).input
    expect(JSON.stringify(input)).toBe('{"video_url":"https://x/clip.mp4","prompt":"person","apply_mask":true,"detection_threshold":0.5,"max_num_objects":128,"return_object_rles":true}')
    expect(out.rle).toEqual(objectsFixture.response.rle)
    expect(out.objects).toEqual([
      [{ objectId: 0, rle: "18 3 34 3" }, { objectId: 1, rle: "27 3 43 3" }],
      [{ objectId: 0, rle: "19 3 35 3" }],
      [{ objectId: 0, rle: "" }, { objectId: 1, rle: "28 3 44 3" }],
    ])
    // The fixture holds together: each frame's objects, decoded in the merged mask's encoding, add up to it.
    const { width, height } = objectsFixture
    const merged = new Uint8Array(width * height), one = new Uint8Array(width * height), union = new Uint8Array(width * height)
    for (const [f, frame] of out.objects!.entries()) {
      union.fill(0)
      for (const o of frame) {
        decodeMaskRle(o.rle, one)
        for (let p = 0; p < one.length; p++) union[p] |= one[p]!
      }
      decodeMaskRle(out.rle[f]!, merged)
      expect(union).toEqual(merged)
    }
  })

  it("objects asked for but absent or null in the answer: null (the job goes on without them)", async () => {
    for (const output of [{ rle: ["1 2"] }, { rle: ["1 2"], objects: null }]) {
      runFalRequest.mockResolvedValue({ output, requestId: "req-1" })
      const out = await runSam3Video({ model: "sam-3.1", videoUrl: "https://x/clip.mp4", prompt: "person", threshold: 0.5, objectMasks: true })
      expect(out.objects).toBeNull()
    }
  })

  it.each([{ objectMasks: true }, { maxObjects: 16 }, { objectMasks: true, maxObjects: 16 }])("sam-3 never sends %o: refused before any request", async (extra) => {
    await expect(runSam3Video({ model: "sam-3", videoUrl: "https://x/clip.mp4", prompt: "person", threshold: 0.5, ...extra }))
      .rejects.toThrow(expect.objectContaining({ deterministic: true }))
    expect(runFalRequest).not.toHaveBeenCalled()
  })
})

describe("SAM 3.1 per-object masks: where they are and their shape", () => {
  it("finds them inline, in a file, or nowhere", () => {
    expect(locateSam3ObjectMasks({ rle: [], objects: [[]] })).toEqual({ inline: [[]] })
    expect(locateSam3ObjectMasks({ objects: { url: "https://cdn.example/objects.json", content_type: "application/json" } })).toEqual({ url: "https://cdn.example/objects.json" })
    expect(locateSam3ObjectMasks({ rle: [] })).toBeNull()
    expect(locateSam3ObjectMasks({ objects: null })).toBeNull()
    expect(locateSam3ObjectMasks(null)).toBeNull()
  })

  it.each([
    ["a string", "objects"],
    ["a number", 3],
    ["an object without a url", { file_name: "objects.json" }],
    ["a file whose url is not http(s)", { url: "file:///etc/passwd" }],
  ])("refuses objects that are %s, loudly", (_what, objects) => {
    expect(() => locateSam3ObjectMasks({ rle: ["1 2"], objects })).toThrow(expect.objectContaining({ deterministic: true }))
  })

  it("reads a list of one entry per frame, ignoring box and any other key", () => {
    expect(parseSam3ObjectFrames([[{ object_id: 2, rle: "1 4", box: [0.5, 0.5, 0.1, 0.1], score: 0.9 }], []], 2)).toEqual([[{ objectId: 2, rle: "1 4" }], []])
  })

  it.each([
    ["not a list", { frames: [] }, /not a per-frame list/],
    ["a frame count other than the masks'", [[], []], /2 frames of objects for 3 frames/],
    ["a frame that is not a list", [[], {}, []], /frame 1 is not a list/],
    ["an entry that is not an object", [[], [null], []], /whole-number object_id/],
    ["an object_id that is not a number", [[{ object_id: "0", rle: "" }], [], []], /whole-number object_id/],
    ["a negative object_id", [[{ object_id: -1, rle: "" }], [], []], /whole-number object_id/],
    ["a fractional object_id", [[{ object_id: 1.5, rle: "" }], [], []], /whole-number object_id/],
    ["an entry without an rle string", [[{ object_id: 0, rle: [1, 2] }], [], []], /no rle string/],
    ["an object listed twice on one frame", [[{ object_id: 0, rle: "" }, { object_id: 0, rle: "1 1" }], [], []], /lists object 0 twice/],
  ])("refuses %s, loudly", (_what, value, message) => {
    const run = () => parseSam3ObjectFrames(value, 3)
    expect(run).toThrow(message)
    expect(run).toThrow(expect.objectContaining({ deterministic: true }))
  })

  it("fetches a file of them (the list itself, or an object carrying it as objects) and reads it", async () => {
    const list = objectsFixture.response.objects
    const answer = { rle: objectsFixture.response.rle, objects: { url: "https://cdn.example/o.json" } }
    fileChunks.mockImplementationOnce(() => bytes(JSON.stringify(list).slice(0, 10), JSON.stringify(list).slice(10)))
    const fromList = await readSam3ObjectMasks(answer, 3, "req-1")
    expect(fileChunks).toHaveBeenCalledWith("https://cdn.example/o.json")
    fileChunks.mockImplementationOnce(() => bytes(JSON.stringify({ objects: list })))
    const fromWrapped = await readSam3ObjectMasks(answer, 3, "req-1")
    expect(fromList).toEqual(parseSam3ObjectFrames(list, 3))
    expect(fromWrapped).toEqual(fromList)
  })

  it("a file that cannot be fetched is null (logged), never a failure that would pay the model again", async () => {
    fileChunks.mockImplementationOnce(async function* () { throw new Error("File download timed out") })
    await expect(readSam3ObjectMasks({ objects: { url: "https://cdn.example/o.json" } }, 3, "req-1")).resolves.toBeNull()
  })

  it("a file that is not JSON, or JSON of another shape, is refused loudly", async () => {
    fileChunks.mockImplementationOnce(() => bytes("<html>gone</html>"))
    await expect(readSam3ObjectMasks({ objects: { url: "https://cdn.example/o.json" } }, 3, "req-1")).rejects.toThrow(/not JSON/)
    fileChunks.mockImplementationOnce(() => bytes(JSON.stringify({ masks: [] })))
    await expect(readSam3ObjectMasks({ objects: { url: "https://cdn.example/o.json" } }, 3, "req-1")).rejects.toThrow(expect.objectContaining({ deterministic: true }))
  })
})
