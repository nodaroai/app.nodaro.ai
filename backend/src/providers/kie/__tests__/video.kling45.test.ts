import { describe, it, expect, vi, beforeEach } from "vitest"
import sharp from "sharp"

const mocks = vi.hoisted(() => ({
  runKieTask: vi.fn(),
  ensureVideoFitsSize: vi.fn(),
  safeFetch: vi.fn(),
  uploadBufferToR2: vi.fn(),
}))

vi.mock("../client.js", () => ({
  runKieTask: mocks.runKieTask,
  runVeoTask: vi.fn(),
  createSanitizedError: (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  MAX_POLL_ATTEMPTS_VIDEO: 120,
}))
vi.mock("../reference-video-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../reference-video-size.js")>()),
  ensureVideoFitsSize: mocks.ensureVideoFitsSize,
}))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.safeFetch }))
vi.mock("../../../lib/storage.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  uploadBufferToR2: mocks.uploadBufferToR2,
}))

const { KieVideoProvider } = await import("../video.js")

const FRAME = "https://elsewhere.example/frame.png"
const END = "https://elsewhere.example/end.png"

beforeEach(async () => {
  vi.clearAllMocks()
  const png = await sharp({ create: { width: 640, height: 360, channels: 3, background: "#3a6" } }).png().toBuffer()
  mocks.safeFetch.mockResolvedValue({ ok: true, status: 200, body: { cancel: async () => {} }, arrayBuffer: async () => png })
  mocks.uploadBufferToR2.mockImplementation(async (_b: Buffer, key: string) => `https://cdn.test/${key}`)
  mocks.ensureVideoFitsSize.mockImplementation(async (u: string) => u)
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://x/out.mp4"] }, taskId: "t1", providerMs: 1 })
})

const sent = () => mocks.runKieTask.mock.calls[0] as [string, Record<string, unknown>, ...unknown[]]

const model = "kling-4-5-preview"
it("sends only text fields with a whole duration and sound included", async () => {
  const result = await new KieVideoProvider().textToVideo("ocean", model, 45, "auto", { seed: 42 })
  expect(sent().slice(0, 2)).toEqual(["kling-4.5-preview/text-to-video", { prompt: "ocean", duration: 45, resolution: "1080p", aspect_ratio: "auto" }])
  expect(result.cost).toBeCloseTo(45 * 0.221, 10)
})

it.each([undefined, END])("accepts promptless 480p frame animation with end %s", async end => {
  const result = await new KieVideoProvider().imageToVideo(FRAME, "", model, 3, end, { resolution: "480p", aspectRatio: "9:16" })
  expect(sent().slice(0, 2)).toEqual(["kling-4.5-preview/image-to-video", {
    duration: 3, resolution: "480p", first_frame_url: FRAME, ...(end ? { last_frame_url: end } : {}),
  }])
  expect(result.cost).toBeCloseTo(3 * 0.059, 10)
})

it.each([{ draft: true }, { generateAudio: false }, { sound: false }])("never falls back with a route-only option %o", async options => {
  await expect(new KieVideoProvider().textToVideo("ocean", model, 4, "16:9", options)).rejects.toThrow()
  expect(mocks.runKieTask).not.toHaveBeenCalled()
})

it("aligns the default shape with the editor and canonicalizes legacy auto spellings", async () => {
  const { kling45Request } = await import("../kling45.js")
  expect(kling45Request({ prompt: "ocean" }).body).toMatchObject({ aspect_ratio: "16:9" })
  for (const aspectRatio of ["Auto", "adaptive"]) {
    expect(kling45Request({ prompt: "ocean", aspectRatio }).body).toMatchObject({ aspect_ratio: "auto" })
    expect(() => kling45Request({ prompt: "ocean", aspectRatio, draft: true })).toThrow(/fixed aspect/)
  }
})

// Reference pictures (decided 2026-12-27): the model's reference request.
describe("reference pictures", () => {
  const REF = (n: number) => `https://elsewhere.example/ref-${n}.png`
  const refs = (count: number) => Array.from({ length: count }, (_, i) => REF(i + 1))
  const REFERENCE_MODEL = "kling-4.5-preview/reference-to-video"

  it("runs from pictures alone on the text lane, at a stated ratio, with no frame field", async () => {
    const result = await new KieVideoProvider().textToVideo("@image_1 walks past @image_2", model, 7, "9:16", { referenceImageUrls: refs(2), resolution: "480p" })
    expect(sent().slice(0, 2)).toEqual([REFERENCE_MODEL, {
      prompt: "@image_1 walks past @image_2", image_urls: refs(2), aspect_ratio: "9:16", resolution: "480p", duration: 7,
    }])
    // The same rate per second as the model's other requests, whatever the pictures.
    expect(result.cost).toBeCloseTo(7 * 0.059, 10)
  })

  it("runs from pictures alone on the image lane when no start frame arrives", async () => {
    await new KieVideoProvider().imageToVideo("", "a street", model, 5, undefined, { referenceImageUrls: refs(1) })
    expect(sent().slice(0, 2)).toEqual([REFERENCE_MODEL, {
      prompt: "a street", image_urls: refs(1), aspect_ratio: "16:9", resolution: "1080p", duration: 5,
    }])
  })

  it("sends a start frame after the pictures and names it the opening frame", async () => {
    await new KieVideoProvider().imageToVideo(FRAME, "she turns", model, 5, undefined, { referenceImageUrls: refs(2), aspectRatio: "1:1" })
    const [taskModel, body] = sent()
    expect(taskModel).toBe(REFERENCE_MODEL)
    expect(body.image_urls).toEqual([...refs(2), FRAME])
    expect(body).not.toHaveProperty("first_frame_url")
    expect(body.prompt).toMatch(/^she turns\n\n/)
    expect(body.prompt).toMatch(/@image_3\b.*opening|opening.*@image_3\b/i)
    expect(Object.keys(body).sort()).toEqual(["aspect_ratio", "duration", "image_urls", "prompt", "resolution"])
  })

  it("sends a start and an end frame after the pictures, the end frame last", async () => {
    await new KieVideoProvider().imageToVideo(FRAME, "she turns", model, 5, END, { referenceImageUrls: refs(1) })
    const [, body] = sent()
    expect(body.image_urls).toEqual([REF(1), FRAME, END])
    expect(body).not.toHaveProperty("last_frame_url")
    expect(String(body.prompt)).toContain("@image_2")
    expect(String(body.prompt)).toContain("@image_3")
  })

  it("keeps the frames at the 9-picture cap and leaves the trailing pictures out", async () => {
    await new KieVideoProvider().imageToVideo(FRAME, "she turns", model, 5, END, { referenceImageUrls: refs(9) })
    expect(sent()[1].image_urls).toEqual([...refs(7), FRAME, END])
    // The pictures left out are never fetched.
    const fetched = mocks.safeFetch.mock.calls.map((c) => String(c[0]))
    expect(fetched).not.toContain(REF(8))
    expect(fetched).not.toContain(REF(9))
  })

  it("keeps the first 9 of a longer list of pictures", async () => {
    await new KieVideoProvider().textToVideo("a crowd", model, 5, "16:9", { referenceImageUrls: refs(12) })
    expect(sent()[1].image_urls).toEqual(refs(9))
  })

  it.each(["auto", "Auto", "adaptive", undefined])("sends 16:9 for the ratio %s, which the reference request does not take", async (aspectRatio) => {
    await new KieVideoProvider().textToVideo("a crowd", model, 5, aspectRatio, { referenceImageUrls: refs(1) })
    expect(sent()[1].aspect_ratio).toBe("16:9")
  })

  it("drops the @ of a picture the request does not carry", async () => {
    await new KieVideoProvider().textToVideo("@image_1 meets @image_4, mail a@b.co", model, 5, "16:9", { referenceImageUrls: refs(2) })
    expect(sent()[1].prompt).toBe("@image_1 meets image_4, mail a@b.co")
  })

  it("cuts a prompt past 20000 characters and keeps the sentence that names the frame", async () => {
    await new KieVideoProvider().imageToVideo(FRAME, "x".repeat(25000), model, 5, undefined, { referenceImageUrls: refs(1) })
    const prompt = String(sent()[1].prompt)
    expect(prompt.length).toBeLessThanOrEqual(20000)
    expect(prompt).toContain("@image_2")
  })

  it("refuses pictures with no prompt", async () => {
    await expect(new KieVideoProvider().textToVideo("  ", model, 5, "16:9", { referenceImageUrls: refs(1) })).rejects.toThrow(/prompt/i)
    expect(mocks.runKieTask).not.toHaveBeenCalled()
  })

  it.each([{ draft: true }, { generateAudio: false }, { sound: false }])("refuses %o beside pictures: a draft and a silent run take none", async (options) => {
    await expect(new KieVideoProvider().textToVideo("ocean", model, 5, "16:9", { ...options, referenceImageUrls: refs(1) })).rejects.toThrow()
    expect(mocks.runKieTask).not.toHaveBeenCalled()
  })

  it("leaves a run with no pictures exactly as it was", async () => {
    await new KieVideoProvider().imageToVideo(FRAME, "", model, 3, END, { referenceImageUrls: [], resolution: "480p" })
    expect(sent().slice(0, 2)).toEqual(["kling-4.5-preview/image-to-video", { duration: 3, resolution: "480p", first_frame_url: FRAME, last_frame_url: END }])
  })
})
