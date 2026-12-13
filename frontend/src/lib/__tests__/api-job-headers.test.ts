import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockGetSession = vi.fn()
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { getSession: mockGetSession } }),
}))

import {
  RunPartRefusedError,
  cameraSwitch,
  editPlan,
  generateImage,
  getJobStatusLean,
  llmStructuredApi,
  podcastPack,
  speakerFrames,
  sunoGenerateApi,
  transcribeApi,
  trimVideoApi,
  videoToVideo,
  withJobHeaders,
} from "../api"

/**
 * An agent-started editor run names its job requests (`withJobHeaders`): the
 * headers go on every job request the call starts before its first await, and
 * on nothing else — not a later request, not a status read, not the person's
 * own. A job the run's quote does not cover is refused `run_part_refused`.
 */
const LABEL = { "X-Editor-Panel": "secret", "X-Editor-Run": "eas_1/run_1" }
/** The routes a run's label may go to (the run's own set is held to the server's table in the run's tests). */
const RUN_ROUTES: ReadonlySet<string> = new Set([
  "/v1/llm/structured",
  "/v1/transcribe",
  "/v1/podcast-pack",
  "/v1/edit-plan",
  "/v1/suno/generate",
  "/v1/generate-image",
  "/v1/trim-video",
  "/v1/video-to-video",
  "/v1/speaker-frames",
  "/v1/camera-switch",
])

function fetchSpy(status = 200, body: unknown = { jobId: "job-1" }) {
  const spy = vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body), headers: new Headers() }))
  vi.stubGlobal("fetch", spy)
  return spy
}
const headersOf = (spy: ReturnType<typeof fetchSpy>, i = 0) => (spy.mock.calls[i] as unknown as [string, { headers: Record<string, string> }])[1].headers

beforeEach(() => mockGetSession.mockResolvedValue({ data: { session: null } }))
afterEach(() => vi.unstubAllGlobals())

describe("a run's job request headers", () => {
  it("go on each job request the call starts", async () => {
    const spy = fetchSpy()
    await withJobHeaders(LABEL, () => sunoGenerateApi({ prompt: "calm", instrumental: true, customMode: false }), RUN_ROUTES)
    expect(headersOf(spy)).toMatchObject(LABEL)
  })

  it("go on no request made after the call returned, nor on one made without them", async () => {
    const spy = fetchSpy()
    const started = withJobHeaders(LABEL, () => Promise.resolve(), RUN_ROUTES)
    await started
    await cameraSwitch({ edl: {}, transcript: {} })
    expect(headersOf(spy)).not.toHaveProperty("X-Editor-Run")
    expect(headersOf(spy)).not.toHaveProperty("X-Editor-Panel")
  })

  it("never go on a request that is not a job's (a status read)", async () => {
    const spy = fetchSpy(200, { id: "job-1", status: "running" })
    await withJobHeaders(LABEL, () => getJobStatusLean("job-1"), RUN_ROUTES).catch(() => undefined)
    for (const call of spy.mock.calls) {
      const init = (call as unknown as [string, { headers?: Record<string, string> }])[1]
      expect(init?.headers ?? {}).not.toHaveProperty("X-Editor-Run")
    }
  })

  it("never go to a route that is no part of a run (the server refuses a run's label there)", async () => {
    const spy = fetchSpy()
    await withJobHeaders(LABEL, () => sunoGenerateApi({ prompt: "calm", instrumental: true, customMode: false }), new Set(["/v1/camera-switch"]))
    expect(headersOf(spy)).not.toHaveProperty("X-Editor-Run")
    expect(headersOf(spy)).not.toHaveProperty("X-Editor-Panel")
  })

  it("leave a call without them as it was", async () => {
    const spy = fetchSpy()
    await withJobHeaders(null, () => sunoGenerateApi({ prompt: "calm", instrumental: true, customMode: false }), RUN_ROUTES)
    expect(headersOf(spy)).not.toHaveProperty("X-Editor-Run")
  })
})

describe("every job route an Edit with AI run calls", () => {
  // The contract's route table: what each client function posts to, called as the run calls it.
  const ROUTES: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    ["/v1/llm/structured", () => llmStructuredApi({ system: "s", input: "i", jsonSchema: {} })],
    ["/v1/transcribe", () => transcribeApi("https://cdn.example.com/v.mp4", "elevenlabs-stt", undefined, "u", true, false, true)],
    ["/v1/podcast-pack", () => podcastPack({ mediaUrls: ["https://cdn.example.com/v.mp4"], tools: { "clip-pack": {} } })],
    ["/v1/edit-plan", () => editPlan({ mode: "tighten", planTier: "economy", transcript: {}, sources: [] })],
    ["/v1/suno/generate", () => sunoGenerateApi({ prompt: "calm", instrumental: true, customMode: false })],
    ["/v1/generate-image", () => generateImage("a city", undefined, "nano-banana-2-lite", undefined, "16:9", "u")],
    ["/v1/trim-video", () => trimVideoApi("https://cdn.example.com/v.mp4", 0, 5, "u")],
    ["/v1/video-to-video", () => videoToVideo("https://cdn.example.com/t.mp4", "a beach", "wan-videoedit", "u", { videoEditDuration: "0", audioSetting: "origin" })],
    ["/v1/speaker-frames", () => speakerFrames({ videoUrl: "https://cdn.example.com/v.mp4" })],
    ["/v1/camera-switch", () => cameraSwitch({ edl: {}, transcript: {} })],
  ]

  it("are the run's routes, each once", () => {
    expect(new Set(ROUTES.map(([route]) => route))).toEqual(RUN_ROUTES)
  })

  it.each(ROUTES)("%s carries the run's headers", async (route, call) => {
    const spy = fetchSpy(200, { jobId: "job-1", output: {} })
    await withJobHeaders(LABEL, call, RUN_ROUTES)
    const [url, init] = spy.mock.calls[0] as unknown as [string, { headers: Record<string, string> }]
    expect(url).toContain(route)
    expect(init.headers).toMatchObject(LABEL)
  })
})

describe("a job the run's quote does not cover", () => {
  it("is refused with the server's reason, as its own error", async () => {
    fetchSpy(409, { error: { code: "run_part_refused", message: "The run's part is spent.", details: { runId: "run_1", reason: "part_spent" } } })
    const refused = withJobHeaders(LABEL, () => sunoGenerateApi({ prompt: "calm", instrumental: true, customMode: false }), RUN_ROUTES)
    await expect(refused).rejects.toBeInstanceOf(RunPartRefusedError)
    await expect(refused).rejects.toMatchObject({ reason: "part_spent" })
  })
})
