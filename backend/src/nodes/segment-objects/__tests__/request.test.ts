/**
 * Segment Objects from the job to the provider's request: the worker runs the
 * real Nano Banana 3 Segment lane (providers/kie/nb3-segment.ts) with only the
 * provider client mocked, so the body asserted is the one the task is created
 * with — allow-listed: the picture, the names, the marked copy and the prompt
 * only when set, the placement and resolution always. Both pictures are
 * prepared with the same constraints, which never change their pixel size (the
 * marked copy must stay aligned with the picture).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  createTask: vi.fn(async (_model: string, _input: Record<string, unknown>, ..._rest: unknown[]) => ({ taskId: "t1" })),
  poll: vi.fn(async () => ({ resultJson: { resultUrls: ["https://kie/c1.png", "https://kie/c2.png"] } })),
  finalize: vi.fn(async (_input: Record<string, unknown>) => ({ ok: true })),
  ensure: vi.fn(async (url: string, ..._rest: unknown[]) => url.replace("https://", "https://prepared/")),
}))

vi.mock("@/providers/kie/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/providers/kie/client.js")>()
  return {
    createKieTask: m.createTask,
    pollKieTask: m.poll,
    createSanitizedError: (msg: string) => new Error(msg),
    retryOnProviderTaskTimeout: actual.retryOnProviderTaskTimeout,
    createUpstreamFailureError: actual.createUpstreamFailureError,
  }
})
vi.mock("@/providers/kie/video.js", () => ({ ensureImageForProvider: m.ensure }))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/credit-id-base.js", () => ({ creditIdBaseCredits: async () => 0 }))
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: () => async () => {} }))
vi.mock("@/workers/shared.js", () => ({ setJobProgress: async () => {}, startProgressRamp: () => ({ stop: () => {} }) }))

import { nb3SegmentInput } from "@/providers/kie/nb3-segment.js"
import { worker } from "../worker.js"

const ctx = { jobId: "job-1", jobUserId: "u1", usageLogId: "ul-1", shouldWatermark: false }
const job = (data: Record<string, unknown>) => ({ data: { jobId: "job-1", imageUrl: "https://in.png", model: "nano-banana-3-segment", usageLogId: "ul-1", ...data }, updateProgress: async () => {} }) as never
const sent = () => m.createTask.mock.calls[0]![1]

beforeEach(() => {
  vi.clearAllMocks()
})

describe("segment-objects: the provider request", () => {
  it("names, placement and resolution, on the Nano Banana 3 Segment model", async () => {
    await worker(job({ objects: ["the mug", "the lamp"], placement: "centered", resolution: "2K" }), ctx as never)
    expect(m.createTask.mock.calls[0]![0]).toBe("nano-banana-3-segment")
    expect(sent()).toEqual({ image_url: "https://prepared/in.png", objects: ["the mug", "the lamp"], placement: "centered", resolution: "2K" })
  })

  it("a marked copy alone, with the prompt; the defaults when nothing is set", async () => {
    await worker(job({ markedImageUrl: "https://marked.png", prompt: "  only the front one " }), ctx as never)
    expect(sent()).toEqual({ image_url: "https://prepared/in.png", marked_image_url: "https://prepared/marked.png", placement: "original", resolution: "1K", prompt: "only the front one" })
  })

  it("never sends a key it does not know (an unknown setting on the job stays home)", async () => {
    await worker(job({ objects: ["a"], aspectRatio: "16:9", numLayers: 3, seed: 7 }), ctx as never)
    expect(Object.keys(sent()).sort()).toEqual(["image_url", "objects", "placement", "resolution"])
    expect(Object.keys(nb3SegmentInput({ imageUrl: "https://i.png", objects: ["a"], markedImageUrl: "https://m.png", placement: "original", resolution: "1K", prompt: "p" })).sort())
      .toEqual(["image_url", "marked_image_url", "objects", "placement", "prompt", "resolution"])
  })

  it("prepares both pictures as PNG or JPEG up to 50 MB, losslessly, never changing their pixel size", async () => {
    await worker(job({ objects: ["a"], markedImageUrl: "https://marked.png" }), ctx as never)
    expect(m.ensure).toHaveBeenCalledTimes(2)
    for (const call of m.ensure.mock.calls) {
      expect(call[1]).toBe("nano-banana-3-segment")
      expect(call[2]).toMatchObject({ acceptedFormats: new Set(["png", "jpeg"]), maxBytes: 50 * 1024 * 1024, preferLossless: true, preserveGeometry: true })
    }
  })

  it("delivers what the task returned through the one delivery", async () => {
    await worker(job({ objects: ["the mug", "the lamp"] }), ctx as never)
    expect(m.finalize).toHaveBeenCalledTimes(1)
    expect(m.finalize.mock.calls[0]![0]).toMatchObject({ jobId: "job-1", claimant: "worker", result: { url: "https://kie/c1.png", kieTaskId: "t1" } })
  })
})
