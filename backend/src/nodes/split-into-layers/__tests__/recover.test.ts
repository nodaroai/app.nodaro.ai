// @test-watches backend/src/nodes/split-into-layers/*.ts
/**
 * A split whose delivery failed, or whose worker died after the provider
 * finished, is finished from its saved task by the reconcile — the worker's
 * stall re-pick (workers/inline-reconcile.ts) and the cron (reconcileKieJob) —
 * through the SAME delivery the worker runs (recover.ts `deliverLayerSplit`):
 * delivered and charged on what was stored, or failed and refunded at once
 * when it cannot be delivered, never parked for the 18-tick bump.
 *
 * Real here: the worker, the inline reconcile, the KIE reconcile, the unit
 * recovery door, this unit's recovery and finalizeJobWithMedia. Mocked: the
 * database, storage and the completion helpers below finalize, KIE (never
 * called), the price rows, and the failure / refund / bump writers (spied).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => {
  const state = { status: "processing", inputData: {} as Record<string, unknown> }
  /** A query chain: every filter returns it, and it resolves (or `.select`s) to an empty success. */
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = Object.assign(Promise.resolve({ data: null, error: null }) as unknown as Record<string, unknown>, {
      eq: () => c,
      in: () => c,
      limit: async () => ({ data: [{ id: "ul-1" }], error: null }),
      select: () => c,
      single: async () => ({
        data: { id: "job-1", user_id: "u1", should_watermark: false, is_public: true, job_type: "split-into-layers", workflow_execution_id: null, status: state.status, input_data: state.inputData, reconcile_attempts: 0 },
        error: null,
      }),
    })
    return c
  }
  const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: "2026-11-11T10:00:00+00:00", error: null }))
  const update = vi.fn((_fields: Record<string, unknown>) => chain())
  const from = vi.fn((_table: string) => ({ select: () => chain(), update }))
  return { state, rpc, update, from }
})
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: db.from, rpc: db.rpc } }))

const shared = vi.hoisted(() => ({
  upload: vi.fn(async (_urls: readonly string[], key: string, _user?: string, _wm?: boolean): Promise<readonly string[]> => [`https://r2/${key}.png`]),
  markCompleted: vi.fn(async (_id: string, _fields: Record<string, unknown>, _funnel?: string, _replay?: Record<string, unknown>) => "completed"),
  commit: vi.fn(async (..._args: unknown[]) => undefined),
  createAsset: vi.fn(async (..._args: unknown[]) => undefined),
  progress: vi.fn(async (_job: unknown, _id: string, _pct: number) => undefined),
}))
vi.mock("@/workers/shared.js", () => ({
  uploadImageVariantsMaybeWatermark: shared.upload,
  uploadVideoMaybeWatermark: vi.fn(),
  buildImageOutputData: (_result: unknown, urls: readonly string[]) => ({ imageUrl: urls[0], ...(urls.length > 1 ? { imageUrls: urls } : {}) }),
  markJobCompletedDetailed: shared.markCompleted,
  commitJobCredits: shared.commit,
  refundLoopTrimAddon: vi.fn(),
  createAssetFromJob: shared.createAsset,
  setJobProgress: shared.progress,
  startProgressRamp: () => ({ stop: () => {} }),
}))
vi.mock("@/lib/storage.js", () => ({ uploadToR2: vi.fn() }))
// The layers' fit to the picture is its own suite (fit-delivery.test.ts): here it answers none, and downloads nothing.
vi.mock("@/providers/image/layer-fit-files.js", () => ({ fitLayerFiles: async () => [] }))
// The Nano Banana 3 background's size, read from its header (fail-open in production).
vi.mock("@/lib/image-source-size.js", () => ({ probeImageDisplaySize: async () => ({ width: 1200, height: 800 }) }))
vi.mock("@/lib/gpt-image-2-6-settle.js", () => ({ gptImage26AutoSettledBase: async () => undefined }))

const kie = vi.hoisted(() => ({
  createTask: vi.fn(async (..._args: unknown[]) => ({ taskId: "t-1" })),
  poll: vi.fn(),
  saved: [] as Array<{ jobId: string; kind: string; taskId: string }>,
}))
vi.mock("@/providers/kie/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/kie/client.js")>()),
  createKieTask: kie.createTask,
  pollKieTask: kie.poll,
}))
vi.mock("@/providers/kie/video.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/kie/video.js")>()),
  ensureImageForProvider: async (url: string) => url,
}))
vi.mock("@/lib/reconcile/persistence.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reconcile/persistence.js")>()),
  makeOnTaskCreated: (jobId: string, kind: string) => async (taskId: string) => { kie.saved.push({ jobId, kind, taskId }) },
}))

// The one text call that puts layer names in English (lib/english-labels.ts): never reached by an all-English result.
const llm = vi.hoisted(() => ({
  structured: vi.fn(async (_req: Record<string, unknown>, _schema: unknown, _opts?: Record<string, unknown>): Promise<unknown> => { throw new Error("not expected") }),
  keySet: vi.fn(() => true),
}))
vi.mock("@/lib/llm-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm-client.js")>()),
  llmCompleteStructured: llm.structured,
}))
vi.mock("@/lib/llm/anthropic-availability.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm/anthropic-availability.js")>()),
  localLlmKeySet: llm.keySet,
}))

const lane = vi.hoisted(() => ({
  base: vi.fn(async (id: string) => ({ "split-into-layers:1k:4": 40, "split-into-layers:1k:3": 31, "split-into-layers:1k:1": 13, "nano-banana-3-layers:2K:x3": 66 } as Record<string, number>)[id]),
  markFailed: vi.fn(async (_id: string, _input: Record<string, unknown>) => true),
  refund: vi.fn(async (_id: string) => 1),
  bump: vi.fn(async (..._args: unknown[]) => undefined),
}))
vi.mock("@/lib/credit-id-base.js", () => ({ creditIdBaseCredits: lane.base }))
vi.mock("@/lib/job-failure.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/job-failure.js")>()),
  markJobFailed: lane.markFailed,
}))
vi.mock("@/lib/credits-job-lifecycle.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/credits-job-lifecycle.js")>()),
  refundReservedCreditsForJob: lane.refund,
}))
vi.mock("@/lib/reconcile/bump-attempts.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reconcile/bump-attempts.js")>()),
  bumpAttemptsOrExhaust: lane.bump,
}))

import { buildJobInputData } from "@/lib/job-input-data.js"
import { PostProcessingError, isPostProcessingError } from "@/lib/post-processing-error.js"
import { reconcileKieJob } from "@/lib/reconcile/kie.js"
import { tryInlineReconcile } from "@/workers/inline-reconcile.js"
import { descriptor } from "../descriptor.generated.js"
import { LAYER_DESCRIPTION_MAX, LAYER_ORIGINAL_MAX, LAYER_STORE_ATTEMPTS } from "../recover.js"
import { worker } from "../worker.js"

// What the route queues and writes for a run of 3 layers at 1K (route.ts).
const RUN = { imageUrl: "https://r2/in.png", maxLayers: 3, size: "1K" }
const INPUT_DATA = buildJobInputData(RUN, descriptor.type)
const job = () => ({ data: { jobId: "job-1", ...RUN, model: "seedream-5-5-layer-decomposition", usageLogId: "ul-1" }, updateProgress: async () => {} }) as never
const ctx = { jobId: "job-1", jobUserId: "u1", usageLogId: "ul-1", shouldWatermark: false } as never

// The finished task, as KIE records it: the base and three layers.
const RESULT_JSON = {
  resultObject: {
    layers_data: [
      { z_index: 0, size: "1024x1024", url: "https://kie/base.png" },
      { z_index: 1, name: "Caption", size: "800x200", bounding_box: { absolute: [10, 800, 810, 1000], normalized: [10, 781, 791, 977] }, url: "https://kie/l1.png" },
      { z_index: 2, name: "Fox", size: "500x400", url: "https://kie/l2.png" },
      { z_index: 3, name: "Tree", url: "https://kie/l3.png" },
    ],
  },
  resultUrls: ["https://kie/base.png", "https://kie/l1.png", "https://kie/l2.png", "https://kie/l3.png"],
}
const RECORD = { resultJson: RESULT_JSON, providerMs: 25000, rawRecordInfo: { code: 200, data: { creditsConsumed: 15.84 } }, taskId: "t-1" }

/** The row the video worker's stall re-pick and the cron hand the reconcile. */
const savedRow = () => ({
  id: "job-1",
  provider_kind: kie.saved[0]?.kind ?? "kie-standard",
  provider_task_id: kie.saved[0]?.taskId ?? "t-1",
  reconcile_attempts: 0,
  job_type: descriptor.type,
  input_data: INPUT_DATA,
})

/** Base uploads (`job-1`) fail this many times, then succeed; the keys in `failing` fail every time. */
function storage({ baseFailures = 0, failing = [] as string[] } = {}) {
  let left = baseFailures
  shared.upload.mockImplementation(async (_urls, key) => {
    if (key === "job-1" && left > 0) { left--; throw new PostProcessingError("R2 down") }
    if (failing.includes(key)) throw new PostProcessingError("R2 down")
    return [`https://r2/${key}.png`]
  })
}

const completedFields = () => shared.markCompleted.mock.calls[0]![1] as { output_data: Record<string, unknown>; provider_task_id?: string; provider?: string }
const committedCredits = () => shared.commit.mock.calls[0]![3]
const claimant = () => (db.rpc.mock.calls.find(([fn]) => fn === "claim_job_finalize")![1] as { p_claimant: string }).p_claimant

beforeEach(() => {
  vi.clearAllMocks()
  kie.saved.length = 0
  kie.poll.mockResolvedValue(RECORD)
  shared.progress.mockImplementation(async () => undefined)
  db.state.status = "processing"
  db.state.inputData = INPUT_DATA
  storage()
  llm.keySet.mockReturnValue(true)
  llm.structured.mockImplementation(async () => { throw new Error("not expected") })
})

describe("split-into-layers: the reconcile finishes the job from its saved task", () => {
  it("a base store that fails in the worker's attempt, then succeeds on the stall re-pick: delivered by the reconcile through the same finalize, charged on the stored count, and the provider is never asked twice", async () => {
    // The worker's attempt: every one of the base's store attempts fails.
    storage({ baseFailures: LAYER_STORE_ATTEMPTS })
    const err = await worker(job(), ctx).then(() => null, (e: unknown) => e)
    expect((err as Error).message).toMatch(/the base picture could not be saved/)
    expect(isPostProcessingError(err)).toBe(false) // refundable on a final attempt
    expect(shared.markCompleted).not.toHaveBeenCalled()
    expect(kie.saved).toEqual([{ jobId: "job-1", kind: "kie-standard", taskId: "t-1" }])

    // BullMQ retries; the pickup sees the saved task and runs the inline reconcile.
    vi.clearAllMocks()
    await tryInlineReconcile(savedRow())

    expect(kie.createTask).not.toHaveBeenCalled()
    expect(kie.poll).toHaveBeenCalledWith("t-1", expect.any(Number), undefined, expect.anything())
    expect(claimant()).toBe("worker")
    const out = completedFields().output_data
    expect(out.imageUrl).toBe("https://r2/job-1.png")
    expect(out.layers).toEqual(["https://r2/job-1-layers-1.png", "https://r2/job-1-layers-2.png", "https://r2/job-1-layers-3.png"])
    expect(out.layerCount).toBe(3)
    expect(out.layersNotSaved).toBe(0)
    expect(completedFields().provider_task_id).toBe("t-1")
    // The base + 3 stored layers = 4 images at the 1K row.
    expect(lane.base).toHaveBeenCalledWith("split-into-layers:1k:4")
    expect(committedCredits()).toBe(40)
    expect(shared.createAsset).toHaveBeenCalled()
    expect(lane.markFailed).not.toHaveBeenCalled()
    expect(lane.refund).not.toHaveBeenCalled()
    expect(lane.bump).not.toHaveBeenCalled()
  })

  it("a worker that died after the provider finished: the cron delivers the job, drops a layer that cannot be stored as the worker would, and charges what was stored", async () => {
    // The process dies right after the provider call returned (the task is saved; nothing finalized).
    shared.progress.mockImplementation(async (_job, _id, pct) => {
      if (pct === 85) throw new Error("SIGKILL")
      return undefined
    })
    await expect(worker(job(), ctx)).rejects.toThrow("SIGKILL")
    expect(shared.markCompleted).not.toHaveBeenCalled()

    vi.clearAllMocks()
    storage({ failing: ["job-1-layers-2"] })
    await reconcileKieJob(savedRow())

    expect(claimant()).toBe("cron")
    const out = completedFields().output_data
    expect(out.layers).toEqual(["https://r2/job-1-layers-1.png", "https://r2/job-1-layers-3.png"])
    expect(out.layersNotSaved).toBe(1)
    expect((out.layerData as Array<{ name?: string; url: string }>).map((l) => [l.name, l.url])).toEqual([
      ["Caption", "https://r2/job-1-layers-1.png"],
      ["Tree", "https://r2/job-1-layers-3.png"],
    ])
    expect(out.libraryImages).toEqual([{ url: "https://r2/job-1-layers-1.png", name: "Caption" }, { url: "https://r2/job-1-layers-3.png", name: "Tree" }])
    // The dropped layer was tried as often as the worker tries it.
    expect(shared.upload.mock.calls.filter(([, key]) => key === "job-1-layers-2")).toHaveLength(LAYER_STORE_ATTEMPTS)
    // The base + 2 stored layers = 3 images.
    expect(lane.base).toHaveBeenCalledWith("split-into-layers:1k:3")
    expect(committedCredits()).toBe(31)
    expect(lane.refund).not.toHaveBeenCalled()
    expect(lane.bump).not.toHaveBeenCalled()
  })

  it.each([
    ["no base in the result", { resultObject: { layers_data: [{ z_index: 1, url: "not-a-url" }] } }],
    ["a result that is not a record", "garbage"],
  ])("a result that cannot be read (%s): failed and refunded on this tick, never bumped, nothing stored", async (_what, resultJson) => {
    kie.poll.mockResolvedValue({ ...RECORD, resultJson })
    await reconcileKieJob(savedRow())
    expect(lane.markFailed).toHaveBeenCalledTimes(1)
    expect(lane.markFailed.mock.calls[0]![1]).toMatchObject({ reconcile_last_error: "delivery_failed" })
    expect(lane.refund).toHaveBeenCalledWith("job-1")
    expect(lane.bump).not.toHaveBeenCalled()
    expect(shared.upload).not.toHaveBeenCalled()
    expect(shared.markCompleted).not.toHaveBeenCalled()
  })

  it("a base that still cannot be stored on the re-pick: failed and refunded at once with the worker's own words, never bumped", async () => {
    storage({ baseFailures: 99 })
    await tryInlineReconcile(savedRow())
    expect(shared.upload.mock.calls.filter(([, key]) => key === "job-1")).toHaveLength(LAYER_STORE_ATTEMPTS)
    expect(lane.markFailed.mock.calls[0]![1]).toMatchObject({
      error_message: expect.stringMatching(/the base picture could not be saved/),
      reconcile_last_error: "delivery_failed",
    })
    expect(lane.refund).toHaveBeenCalledWith("job-1")
    expect(lane.bump).not.toHaveBeenCalled()
  })

  it("a single run: each layer's data names the base it was cut from as STORED — exactly the job's output_data.imageUrl, never the provider's file", async () => {
    await worker(job(), ctx)
    const out = completedFields().output_data
    expect(out.imageUrl).toBe("https://r2/job-1.png")
    const layerData = out.layerData as Array<{ url: string; baseUrl: string; row?: number }>
    expect(layerData).toHaveLength(3)
    for (const l of layerData) {
      expect(l.baseUrl).toBe(out.imageUrl)
      // A single run's layer data carries no row: that is a batch's.
      expect(l.row).toBeUndefined()
    }
    // The same on the reconcile's delivery (the stall re-pick).
    vi.clearAllMocks()
    await tryInlineReconcile(savedRow())
    const recovered = completedFields().output_data
    expect((recovered.layerData as Array<{ baseUrl: string }>).map((l) => l.baseUrl)).toEqual(Array(3).fill("https://r2/job-1.png"))
  })

  it("the worker and the reconcile run the one delivery with equal inputs: the same uploads, completion, commit and asset", async () => {
    storage({ failing: ["job-1-layers-2"] })
    await worker(job(), ctx)
    const effects = () => ({
      uploads: shared.upload.mock.calls.map(([urls, key, user, wm]) => [urls, key, user, wm]),
      completion: shared.markCompleted.mock.calls,
      commit: shared.commit.mock.calls,
      asset: shared.createAsset.mock.calls,
      claim: db.rpc.mock.calls,
    })
    const byWorker = effects()
    expect(byWorker.completion).toHaveLength(1)

    vi.clearAllMocks()
    storage({ failing: ["job-1-layers-2"] })
    await tryInlineReconcile(savedRow())
    expect(effects()).toEqual(byWorker)
  })

  it("a Nano Banana 3 job is recovered on its own lane: the background first, full-canvas layers in list order, settled per image stored", async () => {
    const nb3Input = buildJobInputData({ imageUrl: "https://r2/in.png", provider: "nano-banana-3", resolution: "2K" }, descriptor.type)
    db.state.inputData = nb3Input
    kie.poll.mockResolvedValue({ ...RECORD, resultJson: JSON.stringify({ resultUrls: ["https://kie/bg.jpg", "https://kie/a.png", "https://kie/b.png"] }), rawRecordInfo: { code: 200, data: {} } })
    await reconcileKieJob({ ...savedRow(), input_data: nb3Input })
    const fields = completedFields()
    expect(fields.output_data.imageUrl).toBe("https://r2/job-1.png")
    expect(fields.output_data.layers).toEqual(["https://r2/job-1-layers-1.png", "https://r2/job-1-layers-2.png"])
    expect((fields.output_data.layerData as Array<Record<string, unknown>>).map((l) => [l.zIndex, l.box, l.name])).toEqual([
      [1, { x1: 0, y1: 0, x2: 1200, y2: 800 }, undefined],
      [2, { x1: 0, y1: 0, x2: 1200, y2: 800 }, undefined],
    ])
    expect(lane.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x3")
    expect(committedCredits()).toBe(66)
    expect(lane.refund).not.toHaveBeenCalled()
  })

  it("a Nano Banana 3 job with a layer count is recovered capped at that count, read off its input_data as the hold was", async () => {
    const nb3Input = buildJobInputData({ imageUrl: "https://r2/in.png", provider: "nano-banana-3", resolution: "2K", numLayers: 3, layerPrompts: ["the room", "the lamp", "the chair"] }, descriptor.type)
    db.state.inputData = nb3Input
    // The model returned one layer more than asked for: only the 3 images held are delivered (the background and the first 2 layers), charged the hold.
    kie.poll.mockResolvedValue({ ...RECORD, resultJson: JSON.stringify({ resultUrls: ["https://kie/bg.jpg", "https://kie/a.png", "https://kie/b.png", "https://kie/c.png"] }), rawRecordInfo: { code: 200, data: {} } })
    await reconcileKieJob({ ...savedRow(), input_data: nb3Input })
    expect(completedFields().output_data.layers).toHaveLength(2)
    expect(lane.base).toHaveBeenCalledWith("nano-banana-3-layers:2K:x3")
    expect(committedCredits()).toBe(66)
  })

  it("the delivery is one function: the unit's one finalize call is in it, and the worker and the recovery both call it", () => {
    const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")
    const files = ["worker.ts", "recover.ts", "route.ts", "payload.ts"]
    const finalizeCalls = files.flatMap((f) => [...src(f).matchAll(/finalizeJobWithMedia\s*\(/g)].map(() => f))
    expect(finalizeCalls).toEqual(["recover.ts"])
    expect(src("recover.ts")).toMatch(/export async function deliverLayerSplit\([\s\S]*?finalizeJobWithMedia\(/)
    expect(src("worker.ts")).toMatch(/\bdeliverLayerSplit\(/)
    expect(src("recover.ts")).toMatch(/export const recover: UnitRecover = [\s\S]*?\bdeliverLayerSplit\(/)
  })
})

// The same finished task, its layers named and described in another language (one is already English).
const FOREIGN_RESULT_JSON = {
  resultObject: {
    layers_data: [
      { z_index: 0, size: "1024x1024", url: "https://kie/base.png" },
      { z_index: 1, name: "标题", description: "图片顶部的标题文字", size: "800x200", url: "https://kie/l1.png" },
      { z_index: 2, name: "Fox", description: "A red fox.", size: "500x400", url: "https://kie/l2.png" },
      { z_index: 3, name: "树", url: "https://kie/l3.png" },
    ],
  },
  resultUrls: ["https://kie/base.png", "https://kie/l1.png", "https://kie/l2.png", "https://kie/l3.png"],
}
const ENGLISH: Record<string, string> = { 标题: "Caption", 图片顶部的标题文字: "The caption text at the top of the picture", 树: "Tree" }
/** The text model answers every label it is sent from `ENGLISH`. */
const translates = () => llm.structured.mockImplementation(async (req) => {
  const { items } = JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ index: number; text: string }> }
  return { output: { translations: items.map((item) => ({ index: item.index, text: ENGLISH[item.text]! })) } }
})
type Labelled = { name?: string; description?: string; nameOriginal?: string; descriptionOriginal?: string }
const labelsOf = (out: Record<string, unknown>) => (out.layerData as Labelled[]).map(({ name, description, nameOriginal, descriptionOriginal }) => ({ name, description, nameOriginal, descriptionOriginal }))

describe("split-into-layers: layer names and descriptions are delivered in English", () => {
  beforeEach(() => {
    kie.poll.mockResolvedValue({ ...RECORD, resultJson: FOREIGN_RESULT_JSON })
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
  })

  it("the worker's delivery: the names' call and the descriptions' call, English in the layer data and the Library names, the model's words kept beside what was replaced", async () => {
    translates()
    await worker(job(), ctx)
    const sent = llm.structured.mock.calls.map(([req]) => (JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ text: string }> }).items.map((item) => item.text))
    // Only what is not English is sent: the fox's name and description are not.
    expect(sent).toEqual([["标题", "树"], ["图片顶部的标题文字"]])
    const out = completedFields().output_data
    expect(labelsOf(out)).toEqual([
      { name: "Caption", description: "The caption text at the top of the picture", nameOriginal: "标题", descriptionOriginal: "图片顶部的标题文字" },
      { name: "Fox", description: "A red fox.", nameOriginal: undefined, descriptionOriginal: undefined },
      { name: "Tree", description: undefined, nameOriginal: "树", descriptionOriginal: undefined },
    ])
    expect(out.libraryImages).toEqual([
      { url: "https://r2/job-1-layers-1.png", name: "Caption" },
      { url: "https://r2/job-1-layers-2.png", name: "Fox" },
      { url: "https://r2/job-1-layers-3.png", name: "Tree" },
    ])
  })

  it("the charge is the images stored, exactly as for a run whose names needed nothing: one hold row read, one commit, no refund", async () => {
    translates()
    await worker(job(), ctx)
    expect(lane.base.mock.calls).toEqual([["split-into-layers:1k:4"]])
    expect(shared.commit).toHaveBeenCalledTimes(1)
    expect(committedCredits()).toBe(40)
    expect(lane.refund).not.toHaveBeenCalled()
    const foreign = { commit: shared.commit.mock.calls, uploads: shared.upload.mock.calls }

    // The all-English run of the same picture: the same uploads and the same commit, and no text call.
    vi.clearAllMocks()
    kie.poll.mockResolvedValue(RECORD)
    await worker(job(), ctx)
    expect(llm.structured).not.toHaveBeenCalled()
    expect({ commit: shared.commit.mock.calls, uploads: shared.upload.mock.calls }).toEqual(foreign)
  })

  it("the reconcile's delivery translates too: a job recovered from its saved task stores English names", async () => {
    translates()
    await reconcileKieJob(savedRow())
    expect(claimant()).toBe("cron")
    expect(llm.structured).toHaveBeenCalledTimes(2)
    const out = completedFields().output_data
    expect(labelsOf(out).map((l) => [l.name, l.nameOriginal])).toEqual([["Caption", "标题"], ["Fox", undefined], ["Tree", "树"]])
    expect((out.libraryImages as Array<{ name: string }>).map((i) => i.name)).toEqual(["Caption", "Fox", "Tree"])
    expect(committedCredits()).toBe(40)
  })

  it("a layer that cannot be stored is dropped with its translation: the names stay on their own layers", async () => {
    translates()
    storage({ failing: ["job-1-layers-2"] })
    await worker(job(), ctx)
    const out = completedFields().output_data
    expect((out.layerData as Array<{ name: string; url: string }>).map((l) => [l.name, l.url])).toEqual([
      ["Caption", "https://r2/job-1-layers-1.png"],
      ["Tree", "https://r2/job-1-layers-3.png"],
    ])
    expect(committedCredits()).toBe(31)
  })

  it.each([
    ["every text call fails", () => llm.structured.mockRejectedValue(new Error("provider down"))],
    ["the text model answers nothing", () => llm.structured.mockResolvedValue({ output: { translations: [] } })],
    ["no text provider is configured", () => llm.keySet.mockReturnValue(false)],
  ])("%s: the run completes with the model's own words, charged the same, with no original fields", async (_what, arrange) => {
    arrange()
    await worker(job(), ctx)
    const out = completedFields().output_data
    expect(labelsOf(out)).toEqual([
      { name: "标题", description: "图片顶部的标题文字", nameOriginal: undefined, descriptionOriginal: undefined },
      { name: "Fox", description: "A red fox.", nameOriginal: undefined, descriptionOriginal: undefined },
      { name: "树", description: undefined, nameOriginal: undefined, descriptionOriginal: undefined },
    ])
    expect((out.libraryImages as Array<{ name: string }>).map((i) => i.name)).toEqual(["标题", "Fox", "树"])
    expect(committedCredits()).toBe(40)
    expect(lane.markFailed).not.toHaveBeenCalled()
    expect(lane.refund).not.toHaveBeenCalled()
  })

  it("the names are their own call, made first: a descriptions' call that fails costs the descriptions only", async () => {
    llm.structured.mockImplementation(async (req) => {
      const { items } = JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ index: number; kind: string; text: string }> }
      if (items[0]!.kind === "description") throw new Error("provider down")
      return { output: { translations: items.map((item) => ({ index: item.index, text: ENGLISH[item.text]! })) } }
    })
    await worker(job(), ctx)
    expect(llm.structured).toHaveBeenCalledTimes(2)
    const first = JSON.parse((llm.structured.mock.calls[0]![0].messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ kind: string }> }
    expect(first.items.map((item) => item.kind)).toEqual(["name", "name"])
    const out = completedFields().output_data
    expect(labelsOf(out)[0]).toEqual({ name: "Caption", description: "图片顶部的标题文字", nameOriginal: "标题", descriptionOriginal: undefined })
    expect((out.libraryImages as Array<{ name: string }>).map((i) => i.name)).toEqual(["Caption", "Fox", "Tree"])
  })

  it("a long translation of a description is kept, cut at a word, and the model's words beside a translation stop at 2,000 characters", async () => {
    const longOriginal = "描".repeat(2600)
    kie.poll.mockResolvedValue({
      ...RECORD,
      resultJson: {
        resultObject: { layers_data: [{ z_index: 0, url: "https://kie/base.png" }, { z_index: 1, name: "树", description: longOriginal, url: "https://kie/l1.png" }] },
        resultUrls: ["https://kie/base.png", "https://kie/l1.png"],
      },
    })
    llm.structured.mockImplementation(async (req) => {
      const { items } = JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ index: number; kind: string }> }
      return { output: { translations: items.map((item) => ({ index: item.index, text: item.kind === "name" ? "Tree" : "tall tree ".repeat(80) })) } }
    })
    await worker(job(), ctx)
    const [layer] = labelsOf(completedFields().output_data)
    expect(layer!.name).toBe("Tree")
    expect(layer!.description).toBe("tall tree ".repeat(50).trim())
    expect(layer!.description!.length).toBeLessThanOrEqual(LAYER_DESCRIPTION_MAX)
    expect(layer!.descriptionOriginal).toBe(longOriginal.slice(0, LAYER_ORIGINAL_MAX))
    expect(LAYER_ORIGINAL_MAX).toBe(2000)
  })

  it("a job already delivered is not delivered again: a second delivery of the same task stores nothing, so the first one's names stand", async () => {
    translates()
    await worker(job(), ctx)
    const first = completedFields().output_data

    // The same task reaches the delivery again, and the text model now words it differently.
    vi.clearAllMocks()
    db.state.status = "completed"
    llm.structured.mockImplementation(async (req) => {
      const { items } = JSON.parse((req.messages as Array<{ content: string }>)[0]!.content) as { items: Array<{ index: number }> }
      return { output: { translations: items.map((item) => ({ index: item.index, text: "Another wording" })) } }
    })
    await tryInlineReconcile(savedRow())
    expect(shared.upload).not.toHaveBeenCalled()
    expect(shared.markCompleted).not.toHaveBeenCalled()
    expect(shared.commit).not.toHaveBeenCalled()
    expect(shared.createAsset).not.toHaveBeenCalled()
    expect(labelsOf(first).map((l) => l.name)).toEqual(["Caption", "Fox", "Tree"])
  })

  it("a Nano Banana 3 run has no names: no text call", async () => {
    const nb3Input = buildJobInputData({ imageUrl: "https://r2/in.png", provider: "nano-banana-3", resolution: "2K" }, descriptor.type)
    db.state.inputData = nb3Input
    kie.poll.mockResolvedValue({ ...RECORD, resultJson: JSON.stringify({ resultUrls: ["https://kie/bg.jpg", "https://kie/a.png"] }), rawRecordInfo: { code: 200, data: {} } })
    await reconcileKieJob({ ...savedRow(), input_data: nb3Input })
    expect(llm.structured).not.toHaveBeenCalled()
    expect(shared.markCompleted).toHaveBeenCalledTimes(1)
  })
})
