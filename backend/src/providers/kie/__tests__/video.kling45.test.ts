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
