import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"

// ---------------------------------------------------------------------------
// VEO Extend (`veo-extend`) in the worker's real handler, through the real
// KIE client: the request it sends names the Lite tier, the one the provider
// still serves, whatever tier the job carries. A job queued before the move
// (on the retired `fast` or `quality` tier, or a tier the platform never had)
// sends Lite too; the endpoint's own default, the retired `fast`, is never
// left to apply. Only the network, storage and the job's database writes are
// stubbed.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  providerFetch: vi.fn(),
  makeOnTaskCreated: vi.fn(),
  finalizeJobWithMedia: vi.fn(),
  uploadVideoMaybeWatermark: vi.fn(),
  generateAndUploadThumbnail: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/sleep.js", () => ({ sleep: vi.fn(async () => undefined) }))
vi.mock("@/lib/job-cancellation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/job-cancellation.js")>()),
  throwIfJobCancelled: vi.fn(async () => undefined),
}))
vi.mock("@/providers/egress.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/egress.js")>()),
  providerFetch: mocks.providerFetch,
}))
vi.mock("@/lib/reconcile/persistence.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reconcile/persistence.js")>()),
  makeOnTaskCreated: mocks.makeOnTaskCreated,
}))
vi.mock("../../shared.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared.js")>()
  return {
    ...actual,
    commitJobCredits: vi.fn().mockResolvedValue(undefined),
    shouldSaveJobResult: vi.fn().mockResolvedValue(true),
    markJobCompleted: vi.fn().mockResolvedValue(true),
    uploadVideoMaybeWatermark: mocks.uploadVideoMaybeWatermark,
    generateAndUploadThumbnail: mocks.generateAndUploadThumbnail,
    setJobProgress: vi.fn(async () => {}),
    startProgressRamp: vi.fn(() => ({ stop: vi.fn() })),
    withProgressRamp: vi.fn(async (_j: unknown, _i: unknown, _o: unknown, fn: () => Promise<unknown>) => fn()),
  }
})
vi.mock("../../../lib/job-finalize.js", () => ({ finalizeJobWithMedia: mocks.finalizeJobWithMedia }))

import { videoAIHandlers } from "../video-ai.js"
import { config } from "../../../lib/config.js"

const EXTENDED_URL = "https://tempfile.kie.example/veo-extended.mp4"
const keyBefore = config.KIE_API_KEY

/** The bodies sent to the extend endpoint. */
let extendBodies: Record<string, unknown>[] = []

function makeJob(data: Record<string, unknown>) {
  return {
    name: "extend-video",
    data: { jobId: "job-1", provider: "veo-extend", kieTaskId: "veo-src-task", prompt: "the dog keeps running", usageLogId: "usage-1", ...data },
    id: "bull-1",
    updateProgress: vi.fn(),
  }
}

const ctx = { jobId: "job-1", jobUserId: "user-1", usageLogId: "usage-1", shouldWatermark: false }
const run = (data: Record<string, unknown>) => videoAIHandlers["extend-video"]!(makeJob(data) as never, ctx as never)

beforeEach(() => {
  vi.clearAllMocks()
  extendBodies = []
  config.KIE_API_KEY = "test-kie-key"
  mocks.makeOnTaskCreated.mockReturnValue(async () => undefined)
  mocks.uploadVideoMaybeWatermark.mockResolvedValue({ videoUrl: "https://r2.example.com/videos/job-1.mp4" })
  mocks.generateAndUploadThumbnail.mockResolvedValue("https://r2.example.com/images/thumb.png")
  mocks.finalizeJobWithMedia.mockResolvedValue({ ok: true })
  mocks.providerFetch.mockImplementation(async (_meta: unknown, url: string, init?: RequestInit) => {
    if (url.endsWith("/api/v1/veo/extend")) {
      extendBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(JSON.stringify({ code: 200, msg: "success", data: { taskId: "veo-ext-task" } }), { status: 200 })
    }
    if (url.includes("/api/v1/veo/record-info")) {
      return new Response(JSON.stringify({ code: 200, data: { taskId: "veo-ext-task", successFlag: 1, response: { resultUrls: [EXTENDED_URL] } } }), { status: 200 })
    }
    throw new Error(`unexpected provider call: ${url}`)
  })
})

afterAll(() => {
  config.KIE_API_KEY = keyBefore
})

describe("veo-extend in the worker — the request names Lite", () => {
  it.each([
    ["the retired quality tier", "quality"],
    ["the retired fast tier", "fast"],
    ["lite", "lite"],
    ["no tier (a job queued with none)", undefined],
    ["a tier the platform never had", "ultra"],
  ] as const)("a job on %s sends model: lite", async (_label, model) => {
    await run(model === undefined ? {} : { model })
    expect(extendBodies).toEqual([{ taskId: "veo-src-task", prompt: "the dog keeps running", model: "lite" }])
  })

  it("sends the job's seed with the Lite tier, and delivers the extension with its own task", async () => {
    await run({ model: "quality", seeds: 12345 })
    expect(extendBodies).toEqual([{ taskId: "veo-src-task", prompt: "the dog keeps running", model: "lite", seeds: 12345 }])
    expect(mocks.uploadVideoMaybeWatermark).toHaveBeenCalledWith(EXTENDED_URL, "job-1", "user-1", false)
    expect(mocks.finalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      jobId: "job-1",
      jobType: "extend-video",
      extraOutputData: expect.objectContaining({ kieTaskId: "veo-ext-task" }),
    }))
  })
})
