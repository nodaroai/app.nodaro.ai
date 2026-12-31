/**
 * A split's layers and their fit to the picture (decided 2026-12-29): a run on
 * Nano Banana 3, whose layers are whole canvases, has each layer fitted to the
 * picture that was split and writes the fit on its layer data; a Seedream run
 * is delivered as it always was; and a fit that fails or throws never fails
 * the run, changes what is stored, or changes what is charged.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  seedream: vi.fn(),
  nb3: vi.fn(),
  fit: vi.fn(),
  ended: vi.fn(async (_jobId: string, _timeoutMs?: number) => false),
  finalize: vi.fn(async (_input: Record<string, unknown>) => ({ ok: true })),
  base: vi.fn(async (id: string) => {
    const hit = /^nano-banana-3-layers:2K(?::x(\d+))?$/.exec(id)
    return hit ? 22 * Number(hit[1] ?? 1) : 13
  }),
}))

vi.mock("@/providers/kie/layer-decomposition.js", () => ({ runLayerDecomposition: m.seedream, layerDecompositionResultOf: vi.fn() }))
vi.mock("@/providers/kie/nb3-layer-decomposition.js", () => ({ runNb3LayerDecomposition: m.nb3, nb3LayerDecompositionResultOf: vi.fn() }))
vi.mock("@/providers/image/layer-fit-files.js", () => ({ fitLayerFiles: m.fit }))
vi.mock("@/lib/job-ended.js", () => ({ jobHasEnded: m.ended, JOB_ENDED_READ_TIMEOUT_MS: 3_000 }))
vi.mock("@/providers/kie/video.js", () => ({ ensureImageForProvider: async (url: string) => `${url}?converted` }))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/credit-id-base.js", () => ({ creditIdBaseCredits: m.base }))
vi.mock("@/lib/english-labels.js", () => ({ englishLabels: async () => [] }))
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: () => async () => {} }))
vi.mock("@/workers/shared.js", () => ({ setJobProgress: async () => {}, startProgressRamp: () => ({ stop: () => {} }) }))

import { layerMergePlan } from "@nodaro/render-rules"
import { worker } from "../worker.js"
import { deliverLayerSplit, layersFitted } from "../recover.js"

const ctx = { jobId: "job-1", jobUserId: "u1", usageLogId: "ul-1", shouldWatermark: false }
const job = (data: Record<string, unknown>) => ({ data: { jobId: "job-1", imageUrl: "https://in/picture.png", ...data }, updateProgress: async () => {} }) as never
const NB3 = { provider: "nano-banana-3", resolution: "2K" }
const WHOLE = { x1: 0, y1: 0, x2: 1000, y2: 1000 }
const nb3Result = (n: number) => ({
  taskId: "t1",
  baseUrl: "https://kie/bg.jpg",
  layers: Array.from({ length: n }, (_, i) => ({ url: `https://kie/l${i + 1}.png`, zIndex: i + 1, width: 1024, height: 1024, box: { x1: 0, y1: 0, x2: 1024, y2: 1024 }, boxNormalized: WHOLE })),
})
const MOVED = {
  placed: true,
  confidence: 0.68,
  source: { x1: 174, y1: 352, x2: 848, y2: 870 },
  sourceNormalized: { x1: 169.922, y1: 343.75, x2: 828.125, y2: 849.609 },
  box: { x1: 158, y1: 552, x2: 536, y2: 842 },
  boxNormalized: { x1: 154.364, y1: 538.865, x2: 523.37, y2: 822.463 },
}
const NOT_PLACED = { placed: false, confidence: 0.2, reason: "no-match" }
const inputOf = () => m.finalize.mock.calls[0]![0] as Record<string, any>
const stored = (n: number) => Array.from({ length: n }, (_, i) => `https://r2/l${i + 1}.png`)
const layerDataOf = (n: number, dropped: number[] = []) => inputOf().extraOutputData({ layers: stored(n - dropped.length) }, { layers: dropped }, "https://r2/base.jpg").layerData as Array<Record<string, any>>

beforeEach(() => {
  vi.clearAllMocks()
  m.nb3.mockResolvedValue(nb3Result(2))
  m.fit.mockResolvedValue([MOVED, NOT_PLACED])
  m.ended.mockResolvedValue(false)
})

describe("a Nano Banana 3 split writes each layer's fit", () => {
  it("fits the provider's layer files to the picture as the job names it, and writes each fit on its layer's data", async () => {
    await worker(job(NB3), ctx as never)
    expect(m.fit).toHaveBeenCalledTimes(1)
    expect(m.fit).toHaveBeenCalledWith({ pictureUrl: "https://in/picture.png", layerUrls: ["https://kie/l1.png", "https://kie/l2.png"], workDirPrefix: "split-into-layers", ceilingMs: expect.any(Number) })
    const data = layerDataOf(2)
    expect(data[0]!.fit).toEqual(MOVED)
    expect(data[1]!.fit).toEqual(NOT_PLACED)
  })

  it("adds the fit and nothing else: every other field of a layer's data is what it was", async () => {
    await worker(job(NB3), ctx as never)
    const withFit = layerDataOf(2)
    vi.clearAllMocks()
    m.fit.mockResolvedValue([])
    await worker(job(NB3), ctx as never)
    const without = layerDataOf(2)
    expect(without.every((l) => !("fit" in l))).toBe(true)
    expect(withFit.map(({ fit: _fit, ...rest }) => rest)).toEqual(without)
    expect(Object.keys(without[0]!).sort()).toEqual(["baseUrl", "box", "boxNormalized", "height", "url", "width", "zIndex"])
  })

  it("stores the layers as returned and charges per image stored, with or without a fit", async () => {
    await worker(job(NB3), ctx as never)
    const input = inputOf()
    expect(input.extraImageSets[0].images).toEqual([{ url: "https://kie/l1.png" }, { url: "https://kie/l2.png" }])
    expect(await input.meteredBaseCredits({ layers: stored(2) }, { layers: [] })).toBe(66)
    expect(m.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x3")
  })

  it("a layer that could not be stored takes its fit with it: each stored layer keeps its own", async () => {
    await worker(job(NB3), ctx as never)
    // The first layer (the moved one) was dropped; the one stored is the second.
    const data = layerDataOf(2, [0])
    expect(data).toHaveLength(1)
    expect(data[0]!.fit).toEqual(NOT_PLACED)
    expect(data[0]!.zIndex).toBe(2)
  })

  it("every layer a split stores has a file: a layer's place among all the entries is its place among the ones with a file (the two ways a layer is numbered agree)", async () => {
    m.nb3.mockResolvedValue(nb3Result(4))
    m.fit.mockResolvedValue([MOVED, NOT_PLACED, MOVED])
    // Three layers are delivered (the fourth of the run is its background).
    await worker(job({ ...NB3, numLayers: 4 }), ctx as never)
    // Whatever was stored or dropped, and even where the stored list is short, an entry is written with its file.
    const whole = layerDataOf(3)
    const afterDrop = layerDataOf(3, [1])
    const short = inputOf().extraOutputData({ layers: stored(2) }, { layers: [] }, "https://r2/base.jpg").layerData as Array<Record<string, any>>
    const none = inputOf().extraOutputData({}, {}, "https://r2/base.jpg").layerData as Array<Record<string, any>>
    for (const data of [whole, afterDrop, short, none]) {
      expect(data.length).toBeGreaterThan(0)
      for (const entry of data) expect(entry.url).toEqual(expect.stringMatching(/^https:\/\//))
      // What a merge draws, numbered by the entries with a file, is every entry, in its place.
      const plan = layerMergePlan({ layerData: data })
      expect("layers" in plan && plan.layers.map((l) => [l.position, l.url])).toEqual(data.map((entry, i) => [i + 1, entry.url]))
    }
    expect(whole).toHaveLength(3)
    expect(afterDrop).toHaveLength(2)
    expect(short.map((e) => e.url)).toEqual(["https://r2/l1.png", "https://r2/l2.png", "https://kie/l3.png"])
  })

  it("only the layers delivered are fitted: a run that names its layers fits no extra one", async () => {
    m.nb3.mockResolvedValue(nb3Result(5))
    m.fit.mockResolvedValue([MOVED, MOVED, MOVED])
    await worker(job({ ...NB3, numLayers: 4 }), ctx as never)
    expect(m.fit.mock.calls[0]![0].layerUrls).toEqual(["https://kie/l1.png", "https://kie/l2.png", "https://kie/l3.png"])
  })

  it("a run with no layer fits nothing", async () => {
    m.nb3.mockResolvedValue(nb3Result(0))
    await worker(job(NB3), ctx as never)
    expect(m.fit).not.toHaveBeenCalled()
    expect(m.finalize).toHaveBeenCalledTimes(1)
  })

  it("the layer data a split writes is what Merge Layers draws the moved layer by", async () => {
    await worker(job(NB3), ctx as never)
    const plan = layerMergePlan({ layerData: layerDataOf(2) })
    if (!("layers" in plan)) throw new Error("no plan")
    // The moved layer goes where its fit says; the one not placed is drawn whole, as returned.
    expect(plan.layers[0]!.boxNormalized).not.toEqual(WHOLE)
    expect(plan.layers[1]).toEqual({ url: "https://r2/l2.png", position: 2, zIndex: 2, boxNormalized: WHOLE })
  })
})

describe("a fit never fails the run", () => {
  it("a fit that throws: the job is finalized as today, its layers without a fit, charged the same", async () => {
    m.fit.mockRejectedValue(new Error("sharp crashed"))
    await expect(worker(job(NB3), ctx as never)).resolves.toBeUndefined()
    expect(m.finalize).toHaveBeenCalledTimes(1)
    const data = layerDataOf(2)
    expect(data.map((l) => l.url)).toEqual(stored(2))
    expect(data.every((l) => !("fit" in l))).toBe(true)
    expect(await inputOf().meteredBaseCredits({ layers: stored(2) }, { layers: [] })).toBe(66)
  })

  it("a fit that answers fewer fits than layers: the layers it has none for carry none", async () => {
    m.fit.mockResolvedValue([MOVED])
    await worker(job(NB3), ctx as never)
    const data = layerDataOf(2)
    expect(data[0]!.fit).toEqual(MOVED)
    expect("fit" in data[1]!).toBe(false)
  })

  it("layersFitted answers the layers as they were when there is no picture to fit to", async () => {
    const layers = nb3Result(2).layers
    expect(await layersFitted(layers, undefined)).toEqual(layers)
    expect(m.fit).not.toHaveBeenCalled()
  })

  it("a recovery with no picture named delivers without a fit", async () => {
    await deliverLayerSplit({ jobId: "job-1", result: nb3Result(2), settings: { ...NB3, maxLayers: undefined, size: undefined }, claimant: "reconcile" as never })
    expect(m.fit).not.toHaveBeenCalled()
    expect(layerDataOf(2).every((l) => !("fit" in l))).toBe(true)
  })

  it("a recovery that names the picture fits to it, as the worker's run does", async () => {
    await deliverLayerSplit({ jobId: "job-1", result: nb3Result(2), settings: { ...NB3, maxLayers: undefined, size: undefined }, claimant: "reconcile" as never, pictureUrl: "https://in/picture.png" })
    expect(m.fit.mock.calls[0]![0].pictureUrl).toBe("https://in/picture.png")
    expect(layerDataOf(2)[0]!.fit).toEqual(MOVED)
  })
})

describe("a job that is already over is not fitted again", () => {
  it("a second delivery of a finished job downloads and fits nothing, and leaves the dropping to the finalize's claim", async () => {
    m.ended.mockResolvedValue(true)
    await worker(job(NB3), ctx as never)
    expect(m.ended).toHaveBeenCalledWith("job-1", expect.any(Number))
    expect(m.fit).not.toHaveBeenCalled()
    expect(m.finalize).toHaveBeenCalledTimes(1)
  })

  it("a job still running is fitted; a state that cannot be read does not stop the fit", async () => {
    await worker(job(NB3), ctx as never)
    expect(m.fit).toHaveBeenCalledTimes(1)
    vi.clearAllMocks()
    m.fit.mockResolvedValue([MOVED, NOT_PLACED])
    m.ended.mockRejectedValue(new Error("no database"))
    await worker(job(NB3), ctx as never)
    // The read failed inside the fit step: the run still completes, as a fit that failed.
    expect(m.finalize).toHaveBeenCalledTimes(1)
  })

  it("a Seedream run never reads the job for a fit", async () => {
    m.seedream.mockResolvedValue({ taskId: "t2", baseUrl: "https://kie/base.png", layers: [{ url: "https://kie/fox.png", zIndex: 1 }] })
    await worker(job({ maxLayers: 3, size: "1K" }), ctx as never)
    expect(m.ended).not.toHaveBeenCalled()
  })
})

describe("the fit answers within its one bound", () => {
  const layers = [{ url: "https://kie/l1.png", zIndex: 1 }, { url: "https://kie/l2.png", zIndex: 2 }]
  const BUDGET = { placed: false, confidence: 0, reason: "budget" }

  it("a fit that never answers: the delivery stops waiting at the ceiling and the layers go on flagged `budget`", async () => {
    m.fit.mockReturnValue(new Promise(() => undefined))
    const started = Date.now()
    const out = await layersFitted(layers, "https://r2/picture.png", "job-1", 150)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(out).toEqual(layers.map((l) => ({ ...l, fit: BUDGET })))
  })

  it("a read of the job's state that never answers is inside the same bound", async () => {
    m.ended.mockReturnValue(new Promise(() => undefined))
    const started = Date.now()
    const out = await layersFitted(layers, "https://r2/picture.png", "job-1", 150)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(out).toEqual(layers.map((l) => ({ ...l, fit: BUDGET })))
    expect(m.fit).not.toHaveBeenCalled()
  })

  it("the read of the job's state and the fit are each given what is left of the ceiling, 90 seconds by default", async () => {
    await layersFitted(layers, "https://r2/picture.png", "job-1")
    expect(m.ended.mock.calls[0]![1]).toBeLessThanOrEqual(3_000)
    const asked = m.fit.mock.calls[0]![0] as { ceilingMs: number }
    expect(asked.ceilingMs).toBeLessThanOrEqual(90_000)
    expect(asked.ceilingMs).toBeGreaterThan(80_000)
  })
})

describe("a Seedream split is delivered as it always was", () => {
  it("no layer is fitted and no layer's data carries a fit", async () => {
    const box = { x1: 100, y1: 200, x2: 400, y2: 600 }
    const boxNormalized = { x1: 97.656, y1: 195.313, x2: 390.625, y2: 585.938 }
    m.seedream.mockResolvedValue({
      taskId: "t2",
      baseUrl: "https://kie/base.png",
      layers: [{ url: "https://kie/fox.png", zIndex: 1, name: "fox", description: "a red fox", width: 300, height: 400, box, boxNormalized }],
    })
    await worker(job({ maxLayers: 3, size: "1K" }), ctx as never)
    expect(m.fit).not.toHaveBeenCalled()
    expect(layerDataOf(1)).toEqual([{ name: "fox", description: "a red fox", zIndex: 1, width: 300, height: 400, box, boxNormalized, url: "https://r2/l1.png", baseUrl: "https://r2/base.jpg" }])
  })
})
