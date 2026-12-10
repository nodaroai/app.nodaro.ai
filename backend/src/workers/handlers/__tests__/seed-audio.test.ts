import { describe, it, expect, vi, beforeEach } from "vitest"

// The Seed Audio 1.5 worker: what each lane stores and the charge it settles
// at. The provider, storage, ffmpeg and the credit calls are stand-ins.
const m = vi.hoisted(() => ({
  runSeedAudio: vi.fn(),
  uploadToR2: vi.fn(),
  probeMediaFormatAndDuration: vi.fn(),
  cleanupWorkDir: vi.fn(),
  mergeVideoAudio: vi.fn(),
  watermarkLocalVideoAndUpload: vi.fn(),
  commitJobCredits: vi.fn(),
  commitJobCreditsAtActualPrice: vi.fn(),
  markJobCompleted: vi.fn(),
  createAssetFromJob: vi.fn(),
  generateAndUploadThumbnail: vi.fn(),
}))

vi.mock("../../../providers/kie/seed-audio.js", () => ({ runSeedAudio: m.runSeedAudio }))
vi.mock("../../../lib/storage.js", () => ({ uploadToR2: m.uploadToR2 }))
vi.mock("../../../providers/video/ffmpeg-utils.js", () => ({
  probeMediaFormatAndDuration: m.probeMediaFormatAndDuration,
  cleanupWorkDir: m.cleanupWorkDir,
}))
vi.mock("../../../providers/video/merge-video-audio.js", () => ({ mergeVideoAudio: m.mergeVideoAudio }))
vi.mock("../../shared.js", () => ({
  buildProviderMeta: () => ({}),
  commitJobCredits: m.commitJobCredits,
  commitJobCreditsAtActualPrice: m.commitJobCreditsAtActualPrice,
  createAssetFromJob: m.createAssetFromJob,
  generateAndUploadThumbnail: m.generateAndUploadThumbnail,
  markJobCompleted: m.markJobCompleted,
  setJobProgress: vi.fn(async () => {}),
  shouldSaveJobResult: vi.fn(async () => true),
  watermarkLocalVideoAndUpload: m.watermarkLocalVideoAndUpload,
  withProgressRamp: (_j: unknown, _i: unknown, _o: unknown, fn: () => Promise<unknown>) => fn(),
}))

import {
  runSeedAudioDialogueJob,
  runSeedAudioDubbingJob,
  runSeedAudioSeparationJob,
  runSeedAudioV2aJob,
} from "../seed-audio.js"
import { isPostProcessingError } from "../../../lib/post-processing-error.js"
import type { JobContext } from "../../shared.js"

const job = { updateProgress: async () => {} }
const ctx = (shouldWatermark = false) => ({ jobId: "job-1", jobUserId: "user-1", usageLogId: "log-1", shouldWatermark }) as unknown as JobContext
const track = (n: number, layer?: string) => ({ url: `https://kie.example/t${n}.mp3`, ...(layer ? { layer } : {}) })

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.uploadToR2.mockImplementation(async (_url: string, key: string) => `https://r2.example/${key}`)
  m.markJobCompleted.mockResolvedValue(true)
  m.generateAndUploadThumbnail.mockResolvedValue("https://r2.example/thumb.png")
  m.mergeVideoAudio.mockResolvedValue("/tmp/seed-merge/out.mp4")
  m.watermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: "https://r2.example/job-1.mp4" })
})

describe("dialogue: charged for the seconds it delivers", () => {
  beforeEach(() => m.runSeedAudio.mockResolvedValue({ tracks: [track(1)], taskId: "t", providerMs: 1 }))

  it.each([
    ["below the 60 s hold", 42, "seed-audio-1-5:42s"],
    ["above the 60 s hold", 95.5, "seed-audio-1-5:96s"],
    ["a hair past a second, forgiven", 42.03, "seed-audio-1-5:42s"],
  ])("%s settles at the delivered length's row", async (_what, sec, row) => {
    m.probeMediaFormatAndDuration.mockResolvedValue({ durationSec: sec })
    await runSeedAudioDialogueJob(job, ctx(), { prompt: '"Hi."', bucketKey: "seed-audio-1-5:60s" })
    expect(m.commitJobCreditsAtActualPrice).toHaveBeenCalledWith("log-1", "job-1", row)
    expect(m.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a delivery of exactly the held length commits the hold", async () => {
    m.probeMediaFormatAndDuration.mockResolvedValue({ durationSec: 60 })
    await runSeedAudioDialogueJob(job, ctx(), { prompt: '"Hi."', bucketKey: "seed-audio-1-5:60s" })
    expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1")
  })

  it("a delivery that cannot be measured commits the hold", async () => {
    m.probeMediaFormatAndDuration.mockRejectedValue(new Error("ffprobe failed"))
    await runSeedAudioDialogueJob(job, ctx(), { prompt: '"Hi."', bucketKey: "seed-audio-1-5:60s" })
    expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1")
    expect(m.commitJobCreditsAtActualPrice).not.toHaveBeenCalled()
  })
})

describe("video to audio and dubbing: the sound laid over the video", () => {
  beforeEach(() => m.runSeedAudio.mockResolvedValue({ tracks: [track(1)], taskId: "t", providerMs: 1 }))

  it.each([true, false])("stores the merged video through the watermark step (watermark %s) and removes the work dir", async (watermark) => {
    await runSeedAudioV2aJob(job, ctx(watermark), { videoUrl: "https://cdn.example/v.mp4", prompt: '"Run!"' })
    expect(m.watermarkLocalVideoAndUpload).toHaveBeenCalledWith("/tmp/seed-merge/out.mp4", "job-1", "user-1", watermark)
    expect(m.cleanupWorkDir).toHaveBeenCalledWith("/tmp/seed-merge")
    expect(m.markJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({ videoUrl: "https://r2.example/job-1.mp4", audioUrl: "https://r2.example/job-1-audio" }),
    }))
    expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1")
  })

  it("keeps the stored original beside a browser-safe preview", async () => {
    m.watermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: "https://r2.example/p.mp4", originalVideoUrl: "https://r2.example/o.mov" })
    await runSeedAudioDubbingJob(job, ctx(), { videoUrl: "https://cdn.example/v.mp4", targetLanguage: "ja" })
    expect(m.markJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({ videoUrl: "https://r2.example/p.mp4", originalVideoUrl: "https://r2.example/o.mov", targetLanguage: "ja" }),
    }))
  })

  it("a failed upload after delivery is a post-processing failure, and the work dir is still removed", async () => {
    m.watermarkLocalVideoAndUpload.mockRejectedValue(new Error("R2 down"))
    const err = await runSeedAudioV2aJob(job, ctx(), { videoUrl: "https://cdn.example/v.mp4", prompt: '"Run!"' }).catch((e: unknown) => e)
    expect(isPostProcessingError(err)).toBe(true)
    expect(m.cleanupWorkDir).toHaveBeenCalledWith("/tmp/seed-merge")
    expect(m.markJobCompleted).not.toHaveBeenCalled()
  })

  it("a failed merge after delivery is a post-processing failure", async () => {
    m.mergeVideoAudio.mockRejectedValue(new Error("ffmpeg failed"))
    const err = await runSeedAudioV2aJob(job, ctx(), { videoUrl: "https://cdn.example/v.mp4", prompt: '"Run!"' }).catch((e: unknown) => e)
    expect(isPostProcessingError(err)).toBe(true)
    expect(m.commitJobCredits).not.toHaveBeenCalled()
  })
})

describe("separation: charged for the tracks it delivers", () => {
  it("one track of a 30 s input settles at 30 s", async () => {
    m.runSeedAudio.mockResolvedValue({ tracks: [track(1, "speaker")], taskId: "t", providerMs: 1 })
    await runSeedAudioSeparationJob(job, ctx(), { audioUrl: "https://cdn.example/s.mp3", prompt: "the voice", bucketKey: "seed-audio-1-5-separation:90s", durationSec: 30 })
    expect(m.commitJobCreditsAtActualPrice).toHaveBeenCalledWith("log-1", "job-1", "seed-audio-1-5-separation:30s")
  })

  it("six tracks of a 30 s input settle at 180 s", async () => {
    m.runSeedAudio.mockResolvedValue({ tracks: [1, 2, 3, 4, 5, 6].map((n) => track(n)), taskId: "t", providerMs: 1 })
    await runSeedAudioSeparationJob(job, ctx(), { audioUrl: "https://cdn.example/s.mp3", bucketKey: "seed-audio-1-5-separation:90s", durationSec: 30 })
    expect(m.commitJobCreditsAtActualPrice).toHaveBeenCalledWith("log-1", "job-1", "seed-audio-1-5-separation:180s")
  })

  it("three tracks commit the hold", async () => {
    m.runSeedAudio.mockResolvedValue({ tracks: [track(1, "speaker"), track(2, "sfx"), track(3, "bgm")], taskId: "t", providerMs: 1 })
    await runSeedAudioSeparationJob(job, ctx(), { audioUrl: "https://cdn.example/s.mp3", bucketKey: "seed-audio-1-5-separation:90s", durationSec: 30 })
    expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1")
  })

  it("an input with no measured length commits the hold", async () => {
    m.runSeedAudio.mockResolvedValue({ tracks: [track(1)], taskId: "t", providerMs: 1 })
    await runSeedAudioSeparationJob(job, ctx(), { audioUrl: "https://cdn.example/s.mp3", bucketKey: "seed-audio-1-5-separation:90s" })
    expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1")
    expect(m.commitJobCreditsAtActualPrice).not.toHaveBeenCalled()
  })
})
