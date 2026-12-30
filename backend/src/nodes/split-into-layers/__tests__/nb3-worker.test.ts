/**
 * Split into Layers on Nano Banana 3: the worker sends the image, the
 * resolution and the layer controls set to the Nano Banana 3 lane (never
 * Seedream's), delivers the returned layers — every one when the model decides
 * the count, never more than were held for when the run names its layers — and
 * settles per image STORED on the `nano-banana-3-layers` rows, never above the
 * hold (its layer count, else its number of descriptions, else `:x10`,
 * LAYER_SPLIT_NB3_HOLD_IMAGES).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  seedream: vi.fn(),
  nb3: vi.fn(),
  ensure: vi.fn(async (url: string, _key: string, _c?: Record<string, unknown>) => url),
  finalize: vi.fn(async (_input: Record<string, unknown>) => ({ ok: true })),
  // Base credits of a row: N × 22 at 2K (the placeholder per-image price).
  base: vi.fn(async (id: string) => {
    const hit = /^nano-banana-3-layers:2K(?::x(\d+))?$/.exec(id)
    return hit ? 22 * Number(hit[1] ?? 1) : undefined
  }),
  progress: vi.fn(async () => {}),
}))

vi.mock("@/providers/kie/layer-decomposition.js", () => ({ runLayerDecomposition: m.seedream }))
vi.mock("@/providers/kie/nb3-layer-decomposition.js", () => ({ runNb3LayerDecomposition: m.nb3, nb3LayerDecompositionResultOf: vi.fn() }))
vi.mock("@/providers/kie/video.js", () => ({ ensureImageForProvider: m.ensure }))
// The layers' fit to the picture is its own suite (fit-delivery.test.ts): here it answers none, and downloads nothing.
vi.mock("@/providers/image/layer-fit-files.js", () => ({ fitLayerFiles: async () => [] }))
vi.mock("@/lib/job-ended.js", () => ({ jobHasEnded: async () => false, JOB_ENDED_READ_TIMEOUT_MS: 3_000 }))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/credit-id-base.js", () => ({ creditIdBaseCredits: m.base }))
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: () => async () => {} }))
vi.mock("@/workers/shared.js", () => ({ setJobProgress: m.progress, startProgressRamp: () => ({ stop: () => {} }) }))

import { LAYER_SPLIT_NB3_HOLD_IMAGES } from "@nodaro/render-rules"
import { worker } from "../worker.js"

const ctx = { jobId: "job-1", jobUserId: "u1", usageLogId: "ul-1", shouldWatermark: false }
const NB3 = { provider: "nano-banana-3", resolution: "2K" }
const job = (data: Record<string, unknown>) => ({ data: { jobId: "job-1", imageUrl: "https://in.webp", ...data }, updateProgress: async () => {} }) as never

const FULL = { x1: 0, y1: 0, x2: 2048, y2: 1536 }
const layersOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ url: `https://kie/l${i + 1}.png`, zIndex: i + 1, width: 2048, height: 1536, box: FULL, boxNormalized: { x1: 0, y1: 0, x2: 1000, y2: 1000 } }))
const resultWith = (layers: number, kieCredits?: number) => ({
  taskId: "t1",
  baseUrl: "https://kie/bg.jpg",
  baseWidth: 2048,
  baseHeight: 1536,
  layers: layersOf(layers),
  ...(kieCredits !== undefined ? { kieCredits } : {}),
})
const stored = (n: number) => Array.from({ length: n }, (_, i) => `https://r2/l${i + 1}.png`)
const inputOf = () => m.finalize.mock.calls[0]![0] as Record<string, any>
const settle = async (layersStored: number) => inputOf().meteredBaseCredits({ layers: stored(layersStored) }, { layers: [] })

beforeEach(() => {
  vi.clearAllMocks()
  m.nb3.mockResolvedValue(resultWith(3))
})

describe("split-into-layers on Nano Banana 3", () => {
  it("sends the image (converted to PNG or JPEG, at most 50 MB) and the resolution to the Nano Banana 3 lane, never Seedream's", async () => {
    await worker(job({ ...NB3, prompt: " the fox ", maxLayers: 3, size: "auto" }), ctx as never)
    expect(m.seedream).not.toHaveBeenCalled()
    expect(m.nb3).toHaveBeenCalledWith({ imageUrl: "https://in.webp", resolution: "2K", prompt: "the fox" }, expect.objectContaining({ modelKey: "nano-banana-3-layer-decomposition" }))
    const [, key, constraints] = m.ensure.mock.calls[0]!
    expect(key).toBe("nano-banana-3-layer-decomposition")
    expect([...(constraints!.acceptedFormats as Set<string>)].sort()).toEqual(["jpeg", "png"])
    expect(constraints!.maxBytes).toBe(50 * 1024 * 1024)
  })

  it("delivers the background as the base and each full-canvas layer in list order, with no name", async () => {
    await worker(job(NB3), ctx as never)
    const input = inputOf()
    expect(input.result).toMatchObject({ url: "https://kie/bg.jpg", providerUsed: "nano-banana-3-layer-decomposition", kieTaskId: "t1" })
    expect(input.extraImageSets[0].images).toEqual([{ url: "https://kie/l1.png" }, { url: "https://kie/l2.png" }, { url: "https://kie/l3.png" }])
    const extra = input.extraOutputData({ layers: stored(3) }, { layers: [] }, "https://r2/base.jpg")
    expect(extra.layerData.map((l: Record<string, unknown>) => [l.zIndex, l.box, l.name, l.url])).toEqual([
      [1, FULL, undefined, "https://r2/l1.png"],
      [2, FULL, undefined, "https://r2/l2.png"],
      [3, FULL, undefined, "https://r2/l3.png"],
    ])
  })

  it("records the provider cost: the task's own bill, else the per-image figure for every image returned", async () => {
    m.nb3.mockResolvedValueOnce(resultWith(3, 24))
    await worker(job(NB3), ctx as never)
    expect(inputOf().result.cost).toBeCloseTo(24 * 0.005)
    vi.clearAllMocks()
    m.nb3.mockResolvedValueOnce(resultWith(3))
    await worker(job(NB3), ctx as never)
    // 4 images at 2K, 6 KIE credits each.
    expect(inputOf().result.cost).toBeCloseTo(4 * 6 * 0.005)
  })

  it("fewer images than the hold: charged per image stored (background + 3 layers = 4)", async () => {
    await worker(job(NB3), ctx as never)
    expect(await settle(3)).toBe(88)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x4")
  })

  it("exactly the hold (background + 9 layers): charged the hold row", async () => {
    m.nb3.mockResolvedValue(resultWith(LAYER_SPLIT_NB3_HOLD_IMAGES - 1))
    await worker(job(NB3), ctx as never)
    expect(await settle(9)).toBe(220)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x10")
  })

  it("more images than the hold: every layer is delivered, the charge stops at the hold", async () => {
    m.nb3.mockResolvedValue(resultWith(14))
    await worker(job(NB3), ctx as never)
    expect(inputOf().extraImageSets[0].images).toHaveLength(14)
    expect(await settle(14)).toBe(220)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x10")
  })

  it("no layer returned: completes with the background alone, charged the one-image row", async () => {
    m.nb3.mockResolvedValue(resultWith(0))
    await worker(job(NB3), ctx as never)
    expect(inputOf().extraImageSets[0].images).toEqual([])
    expect(await settle(0)).toBe(22)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:2K")
  })

  it("no resolution: 1K", async () => {
    await worker(job({ provider: "nano-banana-3" }), ctx as never)
    expect(m.nb3.mock.calls[0]![0]).toEqual({ imageUrl: "https://in.webp", resolution: "1K" })
    await settle(3)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:1K:x4")
  })

  it("sends the layer count and the layer descriptions the job carries, never an aspect ratio, and settles never above the count", async () => {
    const layerPrompts = ["the street", "the baker", "the croissants", "the sign"]
    await worker(job({ ...NB3, aspectRatio: "4:3", numLayers: 4, layerPrompts }), ctx as never)
    expect(m.nb3.mock.calls[0]![0]).toEqual({ imageUrl: "https://in.webp", resolution: "2K", numLayers: 4, layerPrompts })
    // 3 layers returned (4 images): the count asked for.
    expect(await settle(3)).toBe(88)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x4")
  })

  it("a layer count of N, and the model returns N + 2 images: only the N held are delivered (the background and the first N - 1 layers), charged the hold", async () => {
    // Layers 4 = the background and 3 layers; the model returns the background and 5.
    m.nb3.mockResolvedValue(resultWith(5))
    await worker(job({ ...NB3, numLayers: 4 }), ctx as never)
    expect(inputOf().extraImageSets[0].images).toEqual([{ url: "https://kie/l1.png" }, { url: "https://kie/l2.png" }, { url: "https://kie/l3.png" }])
    const extra = inputOf().extraOutputData({ layers: stored(3) }, { layers: [] }, "https://r2/base.jpg")
    expect(extra.layerData).toHaveLength(3)
    expect(await settle(3)).toBe(88)
    expect(m.base).toHaveBeenLastCalledWith("nano-banana-3-layers:2K:x4")
    // Even a settle handed more stored layers than were delivered stops at the hold.
    expect(await settle(5)).toBe(88)
    // The provider's own bill is recorded for every image it returned (6 at 2K).
    expect(inputOf().result.cost).toBeCloseTo(6 * 6 * 0.005)
  })

  it("a layer count of N, and the model returns fewer: all delivered, charged per image stored, the rest of the hold refunded", async () => {
    // Layers 4 held (4 images, 88); the model returns the background and 1 layer.
    m.nb3.mockResolvedValue(resultWith(1))
    await worker(job({ ...NB3, numLayers: 4 }), ctx as never)
    expect(inputOf().extraImageSets[0].images).toEqual([{ url: "https://kie/l1.png" }])
    expect(await settle(1)).toBe(44)
    expect(m.base).toHaveBeenLastCalledWith("nano-banana-3-layers:2K:x2")
  })

  it("layer descriptions with Layers on auto: held, delivered and charged for their number, never more", async () => {
    m.nb3.mockResolvedValue(resultWith(6))
    await worker(job({ ...NB3, layerPrompts: ["the room", "the lamp", "the chair"] }), ctx as never)
    expect(m.nb3.mock.calls[0]![0]).toMatchObject({ numLayers: 3 })
    expect(inputOf().extraImageSets[0].images).toHaveLength(2)
    expect(await settle(2)).toBe(66)
    expect(m.base).toHaveBeenLastCalledWith("nano-banana-3-layers:2K:x3")
  })

  it("`auto` and an empty list are never sent", async () => {
    await worker(job({ ...NB3, aspectRatio: "auto", numLayers: "auto", layerPrompts: [] }), ctx as never)
    expect(m.nb3.mock.calls[0]![0]).toEqual({ imageUrl: "https://in.webp", resolution: "2K" })
  })

  it("a job with no provider stays on Seedream 5.5", async () => {
    m.seedream.mockResolvedValue({ taskId: "t1", baseUrl: "https://kie/base.png", layers: [] })
    await worker(job({ maxLayers: 3 }), ctx as never)
    expect(m.nb3).not.toHaveBeenCalled()
    expect(m.seedream).toHaveBeenCalledWith({ imageUrl: "https://in.webp", maxImages: 4, size: "1K" }, expect.objectContaining({ modelKey: "seedream-5-5-layer-decomposition" }))
  })
})
