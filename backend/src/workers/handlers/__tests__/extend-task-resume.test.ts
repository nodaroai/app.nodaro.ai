// @test-units-by-name runs only the Extend Video providers it names (Seedance 2.5, Kling 4, Muse Video 2.0)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// A followed Extend Video stores its provider task (decided 2026-12-10).
//
// A tail recipe generated through its model's own send keeps what the rest of
// its run needs on the job BEFORE the send (lib/extend-sent-task.ts), then
// stores the provider's task id as soon as the provider returns it, through the
// generate lane's own writer. A worker that dies after that leaves a job its
// re-pick finishes from the task — polled, stitched, delivered — and never
// sends again. One that dies before it leaves no task: the run is as it was.
// Only where EXTEND_VIDEO_STORES_TASK is on (off by default): off, the send is
// exactly as before, while a task stored elsewhere is still resumed.
//
// Driven through the handler itself, against one job row the database fake
// keeps (`db.row`), so what is asserted is what the row holds when it matters.
// ---------------------------------------------------------------------------

const db = vi.hoisted(() => {
  const state = {
    row: {} as Record<string, unknown>,
    /** Every update the handler wrote, in order. */
    writes: [] as Array<Record<string, unknown>>,
    /** When set, every read of the row fails. */
    readFails: false,
    /** How many reads of the row were made. */
    reads: 0,
  }
  // One `jobs` row: a read answers it when every `eq` matches; an update is
  // applied when every `eq` matches and answers the rows it changed.
  const from = (_table: string) => {
    let patch: Record<string, unknown> | undefined
    const filters: Array<[string, unknown]> = []
    const run = () => {
      const hit = filters.every(([c, v]) => state.row[c] === v)
      if (!patch) {
        state.reads++
        if (state.readFails) return { data: null, error: { message: "read failed" } }
        return { data: hit ? structuredClone(state.row) : null, error: null }
      }
      if (!hit) return { data: [], error: null }
      state.row = { ...state.row, ...structuredClone(patch) }
      state.writes.push(patch)
      return { data: [{ id: state.row.id }], error: null }
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (p: Record<string, unknown>) => { patch = p; return builder },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return builder },
      maybeSingle: async () => run(),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, ko),
    }
    return builder
  }
  return { state, from }
})

const mocks = vi.hoisted(() => ({
  mockTextToVideo: vi.fn(),
  mockImageToVideo: vi.fn(),
  mockStitchExtension: vi.fn(),
  mockCreateWorkDir: vi.fn(),
  mockDownloadFile: vi.fn(),
  mockProbeVideoSource: vi.fn(),
  mockExtractTailToFile: vi.fn(),
  mockExtractFrame: vi.fn(),
  mockUploadJobScratchFile: vi.fn(),
  mockFinalizeJobWithMedia: vi.fn(),
  mockWatermarkLocalVideoAndUpload: vi.fn(),
  mockPollKieTask: vi.fn(),
  mockDiscardFailedRunCopies: vi.fn(),
  mockProbeMatched: vi.fn(),
  mockProbeMatchedOrThrow: vi.fn(),
  mockCompareOpening: vi.fn(),
  mockCutNativeExtension: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: db.from } }))

vi.mock("@/lib/storage.js", () => ({
  mediaObjectKey: (id: string, type: string, ext: string) => `${type}s/${id}.${ext}`,
  getR2ObjectSize: vi.fn(async () => 4321),
  uploadToR2: vi.fn(async () => "https://r2.example.com/videos/raw.mov"),
  uploadBufferToR2: vi.fn().mockResolvedValue("https://r2.example.com/videos/buf.mp4"),
}))
vi.mock("@/lib/job-scratch.js", () => ({ uploadJobScratchFile: mocks.mockUploadJobScratchFile }))
vi.mock("@/lib/job-server-output.js", async (orig) => ({
  ...(await orig<object>()),
  recordStoredObjectAndCharge: vi.fn(async () => ({ outcome: "recorded", charged: 0 })),
  storeBeginTime: async () => "2026-12-10T10:00:00.000Z",
  clearRawExtensionUrl: vi.fn(async () => true),
  isLastAttempt: async () => false,
  discardJustStored: vi.fn(async () => {}),
}))
vi.mock("@/lib/seedance-extend-mov-chain.js", () => ({
  findChainedMovReference: vi.fn(async () => undefined),
  cutChainedMovTail: vi.fn(),
  isMovUrl: (u: string) => {
    try {
      return new URL(u).pathname.toLowerCase().endsWith(".mov")
    } catch {
      return false
    }
  },
}))
vi.mock("@/providers/video/extract-tail.js", () => ({ extractTailToFile: mocks.mockExtractTailToFile }))
vi.mock("@/providers/video/extract-frame.js", () => ({ extractFrame: mocks.mockExtractFrame }))
vi.mock("@/providers/index.js", () => ({
  imageToVideo: mocks.mockImageToVideo,
  textToVideo: mocks.mockTextToVideo,
  videoToVideo: vi.fn(),
  lipSync: vi.fn(),
  lipSyncVideo: vi.fn(),
  motionTransfer: vi.fn(),
  videoUpscale: vi.fn(),
  speechToVideo: vi.fn(),
}))
vi.mock("@/providers/video/combine-videos.js", () => ({ combineVideos: vi.fn() }))
vi.mock("@/providers/video/extend-stitch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/video/extend-stitch.js")>()),
  stitchExtension: mocks.mockStitchExtension,
}))
vi.mock("@/providers/video/matched-encode.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/video/matched-encode.js")>()),
  probeMatched: mocks.mockProbeMatched,
  probeMatchedOrThrow: mocks.mockProbeMatchedOrThrow,
}))
vi.mock("@/providers/video/merge-video-audio.js", () => ({ mergeVideoAudio: vi.fn() }))
// Muse Video 2.0's reading of its answer: the opening's comparison with the sent tail, and the cut of a sent-clip-first answer.
vi.mock("@/providers/video/extend-joined-return.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/video/extend-joined-return.js")>()),
  compareOpening: mocks.mockCompareOpening,
}))
vi.mock("@/providers/video/native-extension-cut.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/video/native-extension-cut.js")>()),
  cutNativeExtension: mocks.mockCutNativeExtension,
}))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({
  cleanupWorkDir: vi.fn(async () => {}),
  createWorkDir: mocks.mockCreateWorkDir,
  downloadFile: mocks.mockDownloadFile,
  stripAudio: vi.fn().mockResolvedValue(undefined),
  probeVideoSource: mocks.mockProbeVideoSource,
}))
// The real client (its errors, its failure test); only the poll is replaced.
vi.mock("@/providers/kie/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/kie/client.js")>()),
  pollKieTask: mocks.mockPollKieTask,
}))
vi.mock("@/providers/kie/runway-client.js", () => ({ runRunwayExtendTask: vi.fn() }))
vi.mock("@/providers/kie/video.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/providers/kie/video.js")>()
  return { ...actual, KieVideoProvider: class {} }
})
vi.mock("../../shared.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared.js")>()
  return {
    ...actual,
    commitJobCredits: vi.fn().mockResolvedValue(undefined),
    shouldSaveJobResult: vi.fn().mockResolvedValue(true),
    markJobCompleted: vi.fn().mockResolvedValue(true),
    uploadVideoMaybeWatermark: vi.fn().mockResolvedValue({ videoUrl: "https://r2.example.com/videos/job-1.mp4" }),
    watermarkLocalVideoAndUpload: mocks.mockWatermarkLocalVideoAndUpload,
    generateAndUploadThumbnail: vi.fn(async () => "https://r2.example.com/images/thumb.png"),
    setJobProgress: vi.fn(async () => {}),
    startProgressRamp: vi.fn(() => ({ stop: vi.fn() })),
    withProgressRamp: vi.fn(async (_j: unknown, _i: unknown, _o: unknown, fn: () => Promise<unknown>) => fn()),
  }
})
vi.mock("../../../lib/job-finalize.js", () => ({ finalizeJobWithMedia: mocks.mockFinalizeJobWithMedia }))
vi.mock("@/lib/credit-base-cost.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/credit-base-cost.js")>()
  return {
    ...actual,
    unitRateBaseCredits: async (id: string, units: number) => {
      const { STATIC_CREDIT_COSTS } = await import("@/ee/billing/credits.js")
      return actual.quoteBaseCredits(STATIC_CREDIT_COSTS[id]!, units)
    },
  }
})
vi.mock("@/lib/discard-job-copies.js", () => ({ discardFailedRunCopies: mocks.mockDiscardFailedRunCopies }))

import { videoAIHandlers } from "../video-ai.js"
import { config } from "../../../lib/config.js"
import { createSanitizedError } from "@/providers/kie/client.js"
import { longRenderPollAttempts } from "@/providers/kie/long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO } from "@/providers/kie/poll-delay.js"
import { EXTEND_RESUME_ONLY_KEY, extendSentRecordOf, isFollowedExtendTaskRow } from "../../../lib/extend-sent-task.js"
import { declaredJobBudgetMs } from "../../../lib/job-budget.js"
import { getRuntimeEnv } from "../../../lib/runtime-env.js"
import { finishesWhenStopped, followedLane, type StopRuleRow } from "../../../lib/stop-rule.js"
import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { EXTEND_CLIP_DOWNLOAD_MAX_MS } from "@/providers/video/ffmpeg-timeouts.js"
import { queuedPromptText } from "@/lib/queued-prompt-text.js"
import { kieCreditsUsd } from "@/providers/kie/billed-cost.js"

const SOURCE_URL = "https://r2.example.com/videos/prev-job.mp4"
const KIE_MP4 = "https://kie.example.com/extension.mp4"
const TAIL_URL = "https://r2.example.com/tmp/provider-input/job-1/extend-tail-aaaaaaaa.mp4"
const LAST_FRAME_URL = "https://r2.example.com/tmp/provider-input/job-1/extend-last-frame-bbbbbbbb.png"
const PREP_DIR = "/tmp/test-workdir"
const STITCH_DIR = "/tmp/extend-stitch-x"
const STITCHED_R2 = "https://r2.example.com/videos/job-1.mp4"
const PICKED_AT = "2026-12-10T09:00:00.000Z"
const BOUNDARY = { matched: false, psnrDb: 19.4, trimEndFrames: 4, trimStartFrames: 3, searchedPrevFrames: 8, searchedNextFrames: 8 }
const ROUTE_JOB = { jobId: "job-1", jobType: "extend-video" }

const jobData = (data: Record<string, unknown> = {}) => ({ jobId: "job-1", provider: "seedance-2-5-extend", video: SOURCE_URL, prompt: "she opens the door", ...data })
const makeJob = (data: Record<string, unknown> = {}) => ({ name: "extend-video", data: jobData(data), id: "bull-1", updateProgress: vi.fn() })
const baseCtx = { jobId: "job-1", jobUserId: "user-1", usageLogId: "usage-1", shouldWatermark: false }
const handler = () => videoAIHandlers["extend-video"]!

/** A first pick: the job as the worker's claim leaves it. */
const pickedRow = (input: Record<string, unknown> = {}) => ({
  id: "job-1",
  status: "processing",
  job_type: "extend-video",
  provider_kind: "pre-task",
  provider_task_id: null,
  provider_call_started_at: PICKED_AT,
  input_data: { type: "extend-video", ...jobData(input) },
})

/** What the worker hands a re-pick of a row that stored its task (`savedProviderTaskOf`). */
const repickCtx = () => ({ ...baseCtx, providerTask: { kind: db.state.row.provider_kind as string, id: db.state.row.provider_task_id as string } })

const run = (data: Record<string, unknown> = {}, ctx: Record<string, unknown> = baseCtx) => handler()(makeJob(data) as never, ctx as never)

/** The send's reconcile options (its last argument), whichever transport the recipe uses. */
const sendOpts = (): Record<string, unknown> => {
  const t2v = mocks.mockTextToVideo.mock.calls[0]
  return (t2v ? t2v[5] : mocks.mockImageToVideo.mock.calls[0]![6]) as Record<string, unknown>
}
const sends = (): number => mocks.mockTextToVideo.mock.calls.length + mocks.mockImageToVideo.mock.calls.length

/** A send whose provider returns task `taskId` and then whatever `then` does (the clip, by default). */
const sendThat = (taskId: string, then: () => Promise<unknown> = async () => ({ url: KIE_MP4, cost: 0.2, providerUsed: "kie", kieTaskId: taskId })) =>
  async (...args: unknown[]) => {
    const opts = args.at(-1) as { onTaskCreated?: (id: string) => Promise<void> }
    await opts.onTaskCreated?.(taskId)
    return then()
  }

const stopRowOf = (row: Record<string, unknown>): StopRuleRow => ({
  status: row.status,
  job_type: row.job_type,
  provider_task_id: row.provider_task_id,
  provider_kind: row.provider_kind,
  provider_call_started_at: row.provider_call_started_at,
  model: (row.input_data as Record<string, unknown>).provider,
})

/** EXTEND_VIDEO_STORES_TASK on this worker: on for every case here but those of the switch's own block. */
const setStoresTask = (mode: "on" | "off") => { (config as Record<string, unknown>).EXTEND_VIDEO_STORES_TASK = mode }

beforeEach(() => {
  vi.clearAllMocks()
  setStoresTask("on")
  db.state.row = pickedRow()
  db.state.writes.length = 0
  db.state.readFails = false
  db.state.reads = 0
  mocks.mockProbeVideoSource.mockResolvedValue({ width: 1920, height: 1080, durationSeconds: 6 })
  mocks.mockExtractTailToFile.mockResolvedValue("/tmp/test-workdir/source.mp4.tail.mp4")
  mocks.mockExtractFrame.mockResolvedValue({ imagePath: "/tmp/extract-frame-x/frame.png" })
  mocks.mockUploadJobScratchFile.mockImplementation(async (_path: string, name: string) => (name === "extend-tail" ? TAIL_URL : LAST_FRAME_URL))
  mocks.mockTextToVideo.mockImplementation(sendThat("task-1"))
  mocks.mockImageToVideo.mockImplementation(sendThat("task-1"))
  mocks.mockCreateWorkDir.mockImplementation(async (prefix: string) => (prefix === "extend-stitch" ? STITCH_DIR : PREP_DIR))
  mocks.mockDownloadFile.mockResolvedValue(undefined)
  mocks.mockStitchExtension.mockResolvedValue({ outputPath: `${STITCH_DIR}/stitched.mp4`, boundary: BOUNDARY })
  mocks.mockWatermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: STITCHED_R2 })
  mocks.mockFinalizeJobWithMedia.mockResolvedValue({ ok: true })
  mocks.mockDiscardFailedRunCopies.mockResolvedValue(undefined)
  mocks.mockPollKieTask.mockResolvedValue({ resultJson: { resultUrls: [KIE_MP4] }, rawRecordInfo: {} })
  mocks.mockProbeMatched.mockResolvedValue({ width: 1920, height: 1080, videoCodec: "h264" })
  mocks.mockProbeMatchedOrThrow.mockResolvedValue({ width: 1920, height: 1080, videoCodec: "h264", durationSec: 30, videoDurationSec: 30 })
})

afterEach(() => setStoresTask("off"))

describe("with EXTEND_VIDEO_STORES_TASK off (the default)", () => {
  beforeEach(() => setStoresTask("off"))

  it.each([
    ["seedance-2-5-extend", 8],
    ["kling-4-extend", 5],
  ])("%s: the send is the one before the switch — no record read or written, no task hook, no task stored", async (provider, duration) => {
    db.state.row = pickedRow({ provider })
    await run({ provider, duration })

    expect(sends()).toBe(1)
    expect(sendOpts()).toEqual({ routeJob: ROUTE_JOB })
    expect(db.state.reads).toBe(0)
    expect(db.state.writes.filter((w) => "input_data" in w || "provider_task_id" in w)).toEqual([])
    expect(extendSentRecordOf(db.state.row.input_data)).toBeUndefined()
    expect(db.state.row.provider_task_id).toBeNull()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })

  it("a task another worker stored (where the switch is on) is still resumed, never sent again: the readers do not depend on it", async () => {
    setStoresTask("on")
    mocks.mockTextToVideo.mockImplementation(sendThat("task-1", async () => { throw new Error("worker died") }))
    await expect(run({ duration: 8 })).rejects.toThrow("worker died")
    vi.clearAllMocks()
    mocks.mockPollKieTask.mockResolvedValue({ resultJson: { resultUrls: [KIE_MP4] }, rawRecordInfo: {} })
    mocks.mockFinalizeJobWithMedia.mockResolvedValue({ ok: true })
    mocks.mockStitchExtension.mockResolvedValue({ outputPath: `${STITCH_DIR}/stitched.mp4`, boundary: BOUNDARY })
    mocks.mockWatermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: STITCHED_R2 })
    mocks.mockCreateWorkDir.mockImplementation(async (prefix: string) => (prefix === "extend-stitch" ? STITCH_DIR : PREP_DIR))
    mocks.mockProbeMatched.mockResolvedValue({ width: 1920, height: 1080, videoCodec: "h264" })
    mocks.mockProbeMatchedOrThrow.mockResolvedValue({ width: 1920, height: 1080, videoCodec: "h264", durationSec: 30, videoDurationSec: 30 })

    setStoresTask("off")
    await run({ duration: 8 }, repickCtx())

    expect(sends()).toBe(0)
    expect(mocks.mockPollKieTask).toHaveBeenCalledWith("task-1", expect.any(Number), undefined)
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })
})

describe("a followed extend keeps its run, then stores its task", () => {
  it("keeps what the finish needs on the job before the send, and stores the task the provider returns under its kind before the poll", async () => {
    let atSend: Record<string, unknown> | undefined
    let afterTask: Record<string, unknown> | undefined
    mocks.mockTextToVideo.mockImplementation(async (...args: unknown[]) => {
      atSend = structuredClone(db.state.row)
      await (args[5] as { onTaskCreated: (id: string) => Promise<void> }).onTaskCreated("task-1")
      afterTask = structuredClone(db.state.row)
      return { url: KIE_MP4, cost: 0.2 }
    })

    await run({ duration: 8 })

    // Before the send: the record, the environment that sends it, no task yet.
    expect(extendSentRecordOf(atSend!.input_data)).toEqual({
      provider: "seedance-2-5-extend",
      genModel: "seedance-2-5",
      sourceUrl: SOURCE_URL,
      pictureSec: 6,
      sentSec: 6,
      addedSec: 8,
      resolution: "720p",
      env: getRuntimeEnv(),
      sentAt: expect.any(String),
      // The text this job's pickup judged, for a requeue's pickup to judge the same.
      prompt: "she opens the door",
    })
    expect(atSend!.provider_task_id).toBeNull()
    // As soon as the provider answers: the task, its kind, a fresh stamp.
    expect(afterTask).toMatchObject({ provider_task_id: "task-1", provider_kind: "kie-standard" })
    expect(afterTask!.provider_call_started_at).not.toBe(PICKED_AT)
    expect(isFollowedExtendTaskRow(afterTask)).toBe(true)
    // The route context still rides along.
    expect(sendOpts()).toEqual({ onTaskCreated: expect.any(Function), routeJob: ROUTE_JOB })
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
    expect(mocks.mockFinalizeJobWithMedia.mock.calls[0]![0].result).toMatchObject({ url: STITCHED_R2, providerUsed: "seedance-2-5-extend" })
  })

  it("the record keeps the prompt as queued (its negative's \"Avoid:\" line included), not the job's stored one: what the pickup judged", async () => {
    const queued = "she opens the door\n\nAvoid: nsfw"
    await run({ duration: 8, prompt: queued })
    expect(extendSentRecordOf(db.state.row.input_data)?.prompt).toBe(queuedPromptText({ prompt: queued }))
  })

  it("an anchored recipe (Kling 4.0, through the image-to-video send) stores its task the same way", async () => {
    db.state.row = pickedRow({ provider: "kling-4-extend" })
    await run({ provider: "kling-4-extend", duration: 5 })
    expect(mocks.mockImageToVideo).toHaveBeenCalledTimes(1)
    expect(sendOpts()).toEqual({ onTaskCreated: expect.any(Function), routeJob: ROUTE_JOB })
    expect(db.state.row).toMatchObject({ provider_task_id: "task-1", provider_kind: "kie-standard" })
    expect(extendSentRecordOf(db.state.row.input_data)).toMatchObject({ provider: "kling-4-extend", genModel: "kling-4", addedSec: 5 })
  })

  it("a record that could not be kept passes no task hook: the run goes on as before", async () => {
    db.state.readFails = true
    await run()
    expect(sendOpts()).toEqual({ routeJob: ROUTE_JOB })
    expect(db.state.row.provider_task_id).toBeNull()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })

  it("a job no longer live keeps no record and stores no task", async () => {
    db.state.row = { ...pickedRow(), status: "cancelled" }
    await run()
    expect(sendOpts()).toEqual({ routeJob: ROUTE_JOB })
    expect(extendSentRecordOf(db.state.row.input_data)).toBeUndefined()
  })
})

describe("a worker that dies after the task is stored", () => {
  it("leaves a job its re-pick finishes from the task: polled, stitched, delivered, settled as the sent run would be — never sent again", async () => {
    // What a run that lives settles at, for the same source and seconds.
    await run({ duration: 8 })
    const lived = mocks.mockFinalizeJobWithMedia.mock.calls[0]![0]
    vi.clearAllMocks()
    db.state.row = pickedRow({ duration: 8 })
    mocks.mockDownloadFile.mockResolvedValue(undefined)
    mocks.mockCreateWorkDir.mockImplementation(async (prefix: string) => (prefix === "extend-stitch" ? STITCH_DIR : PREP_DIR))
    mocks.mockStitchExtension.mockResolvedValue({ outputPath: `${STITCH_DIR}/stitched.mp4`, boundary: BOUNDARY })
    mocks.mockWatermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: STITCHED_R2 })
    mocks.mockFinalizeJobWithMedia.mockResolvedValue({ ok: true })
    mocks.mockPollKieTask.mockResolvedValue({ resultJson: { resultUrls: [KIE_MP4] }, rawRecordInfo: {} })

    // The send's poll never comes back: the worker is gone.
    mocks.mockTextToVideo.mockImplementation(sendThat("task-1", async () => { throw new Error("worker lost") }))
    await expect(run({ duration: 8 })).rejects.toThrow("worker lost")
    expect(db.state.row).toMatchObject({ provider_task_id: "task-1", provider_kind: "kie-standard" })
    // The worker's stall guard hands such a row to this handler, never the inline reconcile.
    expect(isFollowedExtendTaskRow(db.state.row, "extend-video")).toBe(true)
    // The task's stamp, as the reconcile would find it some minutes on.
    const stampBefore = "2026-12-10T09:30:00.000Z"
    db.state.row.provider_call_started_at = stampBefore

    await run({ duration: 8 }, repickCtx())

    expect(sends()).toBe(1)
    expect(mocks.mockPollKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.mockPollKieTask.mock.calls[0]![0]).toBe("task-1")
    // For the send's own poll budget: its model, at the resolution and seconds sent.
    expect(mocks.mockPollKieTask.mock.calls[0]![1]).toBe(longRenderPollAttempts("seedance-2-5", { resolution: "720p", duration: 8 }, MAX_POLL_ATTEMPTS_VIDEO))
    // The reconcile's clock restarts on the resume.
    expect(db.state.row.provider_call_started_at).not.toBe(stampBefore)
    // The source fetched again and the extension stitched onto it.
    expect(mocks.mockDownloadFile).toHaveBeenCalledWith(SOURCE_URL, `${PREP_DIR}/source.mp4`)
    expect(mocks.mockDownloadFile).toHaveBeenCalledWith(KIE_MP4, `${STITCH_DIR}/extension.mp4`, { ceilingMs: EXTEND_CLIP_DOWNLOAD_MAX_MS })
    expect(mocks.mockStitchExtension).toHaveBeenCalledTimes(1)
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
    const resumed = mocks.mockFinalizeJobWithMedia.mock.calls[0]![0]
    expect(resumed.result).toMatchObject({ url: STITCHED_R2, providerUsed: "seedance-2-5-extend" })
    expect(resumed.meteredBaseCredits).toBe(lived.meteredBaseCredits)
    expect(resumed.meteredBaseCredits).toBeGreaterThan(0)
  })

  it("a job queued again only to finish its task finishes it the same way", async () => {
    mocks.mockTextToVideo.mockImplementation(sendThat("task-1", async () => { throw new Error("worker lost") }))
    await expect(run()).rejects.toThrow("worker lost")
    vi.clearAllMocks()
    mocks.mockPollKieTask.mockResolvedValue({ resultJson: { resultUrls: [KIE_MP4] }, rawRecordInfo: {} })
    mocks.mockCreateWorkDir.mockImplementation(async (prefix: string) => (prefix === "extend-stitch" ? STITCH_DIR : PREP_DIR))
    mocks.mockStitchExtension.mockResolvedValue({ outputPath: `${STITCH_DIR}/stitched.mp4`, boundary: BOUNDARY })
    mocks.mockWatermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: STITCHED_R2 })
    mocks.mockFinalizeJobWithMedia.mockResolvedValue({ ok: true })

    // The reconcile's entry: no request to send, only what the budget reads.
    await handler()({ name: "extend-video", data: { jobId: "job-1", provider: "seedance-2-5-extend", video: SOURCE_URL, duration: 8, [EXTEND_RESUME_ONLY_KEY]: true }, id: "bull-2", updateProgress: vi.fn() } as never, repickCtx() as never)

    expect(sends()).toBe(0)
    expect(mocks.mockPollKieTask).toHaveBeenCalledTimes(1)
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })

  it("a Stop after the send leaves the run to finish, delivered and charged once", async () => {
    mocks.mockTextToVideo.mockImplementation(sendThat("task-1", async () => { throw new Error("worker lost") }))
    await expect(run()).rejects.toThrow("worker lost")
    // The stop rule follows the lane and finishes a run that holds its task (lib/stop-rule.ts).
    expect(followedLane(stopRowOf(db.state.row))).toBe(true)
    expect(finishesWhenStopped(stopRowOf(db.state.row))).toBe(true)

    await run({}, repickCtx())
    expect(sends()).toBe(1)
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })

  it("a resumed task the provider failed is taken off the job, so the retry sends afresh", async () => {
    mocks.mockTextToVideo.mockImplementation(sendThat("task-1", async () => { throw new Error("worker lost") }))
    await expect(run()).rejects.toThrow("worker lost")
    mocks.mockPollKieTask.mockRejectedValueOnce(createSanitizedError("task failed: [500] boom", "Video generation", true))

    await expect(run({}, repickCtx())).rejects.toThrow()

    expect(db.state.row).toMatchObject({ provider_task_id: null, provider_kind: "pre-task" })
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
    mocks.mockTextToVideo.mockImplementation(sendThat("task-2"))
    await run()
    expect(sends()).toBe(2)
    expect(db.state.row.provider_task_id).toBe("task-2")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })

  it("on a job queued only to finish its task, a failed task stays: its retries read the same failure, and it fails", async () => {
    mocks.mockTextToVideo.mockImplementation(sendThat("task-1", async () => { throw new Error("worker lost") }))
    await expect(run()).rejects.toThrow("worker lost")
    mocks.mockPollKieTask.mockRejectedValueOnce(createSanitizedError("task failed: [500] boom", "Video generation", true))

    await expect(run({ [EXTEND_RESUME_ONLY_KEY]: true }, repickCtx())).rejects.toThrow()

    expect(db.state.row.provider_task_id).toBe("task-1")
  })

  it("a stored task with no record to finish it from fails, final, and is never polled or sent", async () => {
    db.state.row = { ...pickedRow(), provider_task_id: "task-1", provider_kind: "kie-standard" }
    const err = await run({}, repickCtx()).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockPollKieTask).not.toHaveBeenCalled()
    expect(sends()).toBe(0)
  })
})

// Muse Video 2.0 (decided 2026-12-20): its answer is read against the tail
// it was sent, so a resumed run cuts that tail again from the source, the
// same way; the task's own bill stays the provider's cost.
describe("a resumed Muse Video 2.0 extension", () => {
  const MUSE_TAIL = "/tmp/test-workdir/source.mp4.tail.mp4"
  const ANSWER = `${STITCH_DIR}/extension.mp4`
  const picture = (sec: number) => ({ width: 1280, height: 720, videoCodec: "h264", nominalFpsRational: "24/1", durationSec: sec, videoDurationSec: sec })
  /** A 15 s source (its last 10 s sent), 4 s added, and an answer of `answerSec` that opens as `opening` says. */
  const resumeMuse = async (answerSec: number, opening: { openingDb: number; continuationDb: number }, bill: Record<string, unknown> = {}) => {
    mocks.mockProbeVideoSource.mockResolvedValue({ width: 1920, height: 1080, durationSeconds: 15, videoDurationSeconds: 15 })
    mocks.mockProbeMatchedOrThrow.mockImplementation(async (path: string) => (path === MUSE_TAIL ? picture(10) : picture(answerSec)))
    mocks.mockCompareOpening.mockResolvedValue(opening)
    mocks.mockCutNativeExtension.mockResolvedValue(`${STITCH_DIR}/native-extension.mov`)
    mocks.mockTextToVideo.mockImplementation(sendThat("task-m", async () => { throw new Error("worker lost") }))
    db.state.row = pickedRow({ provider: "muse-video-2-extend", duration: 4 })
    await expect(run({ provider: "muse-video-2-extend", duration: 4 })).rejects.toThrow("worker lost")
    mocks.mockExtractTailToFile.mockClear()
    mocks.mockPollKieTask.mockResolvedValue({ resultJson: { resultUrls: [KIE_MP4] }, rawRecordInfo: bill })
    await run({ provider: "muse-video-2-extend", duration: 4 }, repickCtx())
    expect(sends()).toBe(1)
    return mocks.mockFinalizeJobWithMedia.mock.calls[0]![0] as { result: { cost: number | null; costBasis?: string }; meteredBaseCredits?: number }
  }

  it("cuts the sent tail again from the source and reads the answer against it", async () => {
    await resumeMuse(14, { openingDb: 30, continuationDb: 9 })
    expect(mocks.mockExtractTailToFile).toHaveBeenCalledTimes(1)
    expect(mocks.mockExtractTailToFile.mock.calls[0]).toEqual([`${PREP_DIR}/source.mp4`, 10, { measureFrom: "picture" }])
    expect(mocks.mockCompareOpening).toHaveBeenLastCalledWith(ANSWER, MUSE_TAIL, STITCH_DIR, undefined)
  })

  it("the sent clip first: only its new seconds joined onto the whole source, charged for the 14 s it holds", async () => {
    const finalized = await resumeMuse(14, { openingDb: 30, continuationDb: 9 })
    expect(mocks.mockCutNativeExtension).toHaveBeenCalledWith(ANSWER, 10, STITCH_DIR, { sound: true })
    expect(mocks.mockStitchExtension.mock.calls.at(-1)![0]).toMatchObject({ extensionPath: `${STITCH_DIR}/native-extension.mov`, dropLeadingRepeats: true })
    expect(finalized.meteredBaseCredits).toBe(210)
  })

  it("the new seconds alone: joined whole, charged for the 4 s it holds", async () => {
    const finalized = await resumeMuse(4, { openingDb: 9, continuationDb: 30 })
    expect(mocks.mockCutNativeExtension).not.toHaveBeenCalled()
    expect(mocks.mockStitchExtension.mock.calls.at(-1)![0]).toMatchObject({ extensionPath: ANSWER })
    expect(finalized.meteredBaseCredits).toBe(60)
  })

  it("keeps the bill the task's record states as the provider's cost, marked as the provider's own", async () => {
    const finalized = await resumeMuse(14, { openingDb: 30, continuationDb: 9 }, { data: { creditsConsumed: 84 } })
    expect(finalized.result.cost).toBeCloseTo(kieCreditsUsd(84), 10)
    expect(finalized.result.costBasis).toBe("provider_bill")
  })

  it("a record that states no bill: the seconds returned are the provider's cost, marked as worked out", async () => {
    const finalized = await resumeMuse(14, { openingDb: 30, continuationDb: 9 })
    expect(finalized.result.costBasis).toBe("formula")
    expect(finalized.result.cost).toBeGreaterThan(0)
  })
})

describe("a worker that dies before the task is stored", () => {
  it("leaves no task: the job is as a send that never answered was, and its next pick sends again", async () => {
    mocks.mockTextToVideo.mockImplementationOnce(async () => { throw new Error("worker lost") })
    await expect(run()).rejects.toThrow("worker lost")

    expect(db.state.row).toMatchObject({ provider_task_id: null, provider_kind: "pre-task" })
    expect(isFollowedExtendTaskRow(db.state.row, "extend-video")).toBe(false)

    await run()
    expect(sends()).toBe(2)
    expect(mocks.mockPollKieTask).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(1)
  })

  it("a task the provider failed during the send is taken off the job, as before it was stored", async () => {
    mocks.mockTextToVideo.mockImplementationOnce(sendThat("task-1", async () => { throw createSanitizedError("task failed: [500] boom", "Video generation", true) }))
    await expect(run()).rejects.toThrow()
    expect(db.state.row).toMatchObject({ provider_task_id: null, provider_kind: "pre-task" })
    expect(db.state.row.provider_call_started_at).not.toBe(PICKED_AT)
  })

  it("a job queued only to finish its task that holds none is refused, final, and sends nothing", async () => {
    const err = await run({ [EXTEND_RESUME_ONLY_KEY]: true }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(sends()).toBe(0)
  })
})

describe("its declared budget", () => {
  it("the handler declares the registry's budget for the same payload, and none where the registry has none", () => {
    const declared = handler().livenessBudgetMs
    expect(typeof declared).toBe("function")
    for (const data of [
      jobData(),
      jobData({ duration: 30, resolution: "4k" }),
      jobData({ provider: "kling-4-extend", duration: 5 }),
      jobData({ provider: "gemini-omni-flash-1-2-extend" }),
      jobData({ provider: "ltx-2.3-pro" }),
    ]) {
      expect(declared!({ name: "extend-video", data } as never), String(data.provider)).toBe(declaredJobBudgetMs("extend-video", data))
    }
    expect(declaredJobBudgetMs("extend-video", jobData({ provider: "gemini-omni-flash-1-2-extend" }))).toBeUndefined()
    expect(declaredJobBudgetMs("extend-video", jobData())).toBeGreaterThan(0)
  })
})
