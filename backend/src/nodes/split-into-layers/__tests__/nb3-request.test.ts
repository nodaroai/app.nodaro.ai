/**
 * Split into Layers on Nano Banana 3, from the job to the provider's request:
 * the worker runs the real Nano Banana 3 lane (providers/kie/nb3-layer-decomposition.ts)
 * with only the provider client mocked, so the body asserted is the one the task
 * is created with. With `aspect_ratio` set, the model returned the background
 * alone and no layers (measured 2026-12-21), so the ratio is never sent (decided
 * 2026-12-21): a job that still carries `aspectRatio` (a node saved with one, an
 * API call that sends one, a job queued before the change) sends the request
 * without it; the layer count and the layer descriptions still go.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  createTask: vi.fn(async (_model: string, _input: Record<string, unknown>, ..._rest: unknown[]) => ({ taskId: "t1" })),
  poll: vi.fn(async () => ({ resultJson: { resultUrls: ["https://kie/bg.jpg", "https://kie/l1.png", "https://kie/l2.png"] } })),
  finalize: vi.fn(async (_input: Record<string, unknown>) => ({ ok: true })),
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
vi.mock("@/lib/image-source-size.js", () => ({ probeImageDisplaySize: async () => ({ width: 1536, height: 1024 }) }))
vi.mock("@/providers/kie/layer-decomposition.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/kie/layer-decomposition.js")>()),
  runLayerDecomposition: vi.fn(),
}))
vi.mock("@/providers/kie/video.js", () => ({ ensureImageForProvider: async (url: string) => url }))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/credit-id-base.js", () => ({ creditIdBaseCredits: async () => 0 }))
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: () => async () => {} }))
vi.mock("@/workers/shared.js", () => ({ setJobProgress: async () => {}, startProgressRamp: () => ({ stop: () => {} }) }))

import { worker } from "../worker.js"

const ctx = { jobId: "job-1", jobUserId: "u1", usageLogId: "ul-1", shouldWatermark: false }
const job = (data: Record<string, unknown>) => ({ data: { jobId: "job-1", imageUrl: "https://in.png", provider: "nano-banana-3", resolution: "2K", ...data }, updateProgress: async () => {} }) as never
const sent = () => m.createTask.mock.calls[0]![1]

beforeEach(() => {
  vi.clearAllMocks()
})

describe("split-into-layers on Nano Banana 3: the provider request", () => {
  it.each([
    ["a ratio alone", { aspectRatio: "16:9" }],
    ["a ratio the model never took", { aspectRatio: "7:5" }],
    ["a ratio in another case", { aspectRatio: "AUTO" }],
  ])("carries no aspect_ratio for %s", async (_name, extra) => {
    await worker(job(extra), ctx as never)
    expect(m.createTask.mock.calls[0]![0]).toBe("nano-banana-3-layer-decomposition")
    expect(sent()).toEqual({ image_url: "https://in.png", resolution: "2K" })
  })

  it("carries no aspect_ratio beside a layer count and layer descriptions, which still go", async () => {
    const layerPrompts = ["the street", "the baker", "the croissants"]
    await worker(job({ aspectRatio: "4:3", numLayers: 3, layerPrompts }), ctx as never)
    expect(sent()).toEqual({ image_url: "https://in.png", resolution: "2K", num_layers: 3, layer_prompts: layerPrompts })
    expect(sent()).not.toHaveProperty("aspect_ratio")
  })
})
