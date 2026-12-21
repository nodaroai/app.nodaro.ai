/**
 * The unit's video-queue handler: download → (cache hit copied to the job's
 * slot, or convert → upload to the job's slot and the cache) → thumbnail →
 * complete → commit; a cancelled job or a lost completion race commits
 * nothing, and a failure still cleans the work dir.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Job } from "bullmq"

const m = vi.hoisted(() => ({
  calls: [] as string[],
  gifToVideo: vi.fn(),
  upload: vi.fn(),
  size: vi.fn(),
  copy: vi.fn(),
  createWorkDir: vi.fn(),
  download: vi.fn(),
  cleanup: vi.fn(),
  readFile: vi.fn(),
  thumbnail: vi.fn(),
  progress: vi.fn(),
  shouldSave: vi.fn(),
  markCompleted: vi.fn(),
  commit: vi.fn(),
}))

vi.mock("node:fs", () => ({ promises: { readFile: m.readFile } }))
vi.mock("@/providers/video/gif-to-video.js", () => ({ gifToVideo: m.gifToVideo }))
vi.mock("@/lib/storage.js", () => ({ uploadFileWithKeyToR2: m.upload, getR2ObjectSize: m.size, copyOwnObjectToKey: m.copy }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({ cleanupWorkDir: m.cleanup, createWorkDir: m.createWorkDir, downloadFile: m.download }))
vi.mock("@/workers/shared.js", () => ({
  generateAndUploadThumbnail: m.thumbnail,
  setJobProgress: m.progress,
  shouldSaveJobResult: m.shouldSave,
  markJobCompleted: m.markCompleted,
  commitJobCredits: m.commit,
}))

import { worker } from "../worker.js"

const JOB = "0b000000-0000-4000-8000-000000000001"
const RESULT_URL = `https://r2.test/videos/${JOB}.mp4`
const job = { data: { jobId: JOB, gifUrl: "https://media.test/a.gif", loopToMinimum: true, targetDuration: 3, interpolate: true, alphaBackground: "white" } } as unknown as Job
const ctx = { jobId: JOB, jobUserId: "user-1", usageLogId: "ul-1" } as Parameters<typeof worker>[1]
const track = (name: string, value?: unknown) => async () => { m.calls.push(name); return value }
const RESULT = { outputPath: "/tmp/gif-to-video-x/out.mp4", sourceFrames: 12, sourceDurationSeconds: 1.2, outputDurationSeconds: 3, loopStrategy: "repeat", loops: 3, seamless: true, interpolated: true }

beforeEach(() => {
  m.calls = []
  vi.spyOn(console, "log").mockImplementation(() => {})
  m.createWorkDir.mockReset().mockImplementation(track("createWorkDir", "/tmp/gif-to-video-x"))
  m.download.mockReset().mockImplementation(track("download"))
  m.readFile.mockReset().mockResolvedValue(Buffer.from("GIF89a"))
  m.size.mockReset().mockResolvedValue(0)
  m.copy.mockReset().mockImplementation(async (_from: string, key: string) => { m.calls.push("copy"); return `https://r2.test/${key}` })
  m.gifToVideo.mockReset().mockImplementation(track("gifToVideo", RESULT))
  m.upload.mockReset().mockImplementation(async (_path: string, key: string) => { m.calls.push("upload"); return `https://r2.test/${key}` })
  m.cleanup.mockReset().mockImplementation(track("cleanup"))
  m.thumbnail.mockReset().mockImplementation(track("thumbnail", "https://r2.test/job-1.png"))
  m.progress.mockReset().mockImplementation(async (_j: unknown, _id: string, p: number) => { m.calls.push(`progress ${p}`) })
  m.shouldSave.mockReset().mockImplementation(track("shouldSave", true))
  m.markCompleted.mockReset().mockImplementation(track("markCompleted", true))
  m.commit.mockReset().mockImplementation(track("commit"))
})

describe("gif-to-video worker", () => {
  it("converts, stores the result at the job's own slot (charged to its owner) and in the cache (charged to nobody), completes, then commits", async () => {
    await worker(job, ctx)
    // The work-dir prefix is the unit's own type.
    expect(m.createWorkDir).toHaveBeenCalledWith("gif-to-video")
    expect(m.download).toHaveBeenCalledWith("https://media.test/a.gif", "/tmp/gif-to-video-x/input.gif")
    expect(m.gifToVideo).toHaveBeenCalledWith({ gifPath: "/tmp/gif-to-video-x/input.gif", workDir: "/tmp/gif-to-video-x", loopToMinimum: true, targetDuration: 3, interpolate: true, alphaBackground: "white" })
    expect(m.upload.mock.calls[0]).toEqual([RESULT.outputPath, `videos/${JOB}.mp4`, "video/mp4", "user-1"])
    const [, cacheKey, , cacheOwner] = m.upload.mock.calls[1]!
    expect(cacheKey).toMatch(/^videos\/gif2mp4\/[0-9a-f]{64}\.mp4$/)
    expect(cacheOwner).toBeUndefined()
    expect(m.thumbnail).toHaveBeenCalledWith(RESULT_URL, JOB, "user-1")
    expect(m.markCompleted).toHaveBeenCalledWith(JOB, { output_data: {
      videoUrl: RESULT_URL, thumbnailUrl: "https://r2.test/job-1.png", cached: false,
      gifSourceFrames: 12, gifSourceDuration: 1.2, outputDuration: 3, loopStrategy: "repeat", loops: 3, seamless: true, interpolated: true,
    } })
    expect(m.commit).toHaveBeenCalledWith("ul-1", JOB)
    expect(m.calls).toEqual(["progress 3", "createWorkDir", "download", "progress 20", "gifToVideo", "progress 80", "upload", "upload", "cleanup", "progress 90", "thumbnail", "progress 100", "shouldSave", "markCompleted", "commit"])
  })

  it("a cache hit copies the cached MP4 to the job's own slot inside storage, charged to its owner, without converting", async () => {
    m.size.mockResolvedValue(1234)
    await worker(job, ctx)
    expect(m.gifToVideo).not.toHaveBeenCalled()
    expect(m.upload).not.toHaveBeenCalled()
    const [from, to, owner] = m.copy.mock.calls[0]!
    expect(from).toMatch(/^videos\/gif2mp4\/[0-9a-f]{64}\.mp4$/)
    expect([to, owner]).toEqual([`videos/${JOB}.mp4`, "user-1"])
    const out = (m.markCompleted.mock.calls[0]![1] as { output_data: { videoUrl: string; cached: boolean } }).output_data
    expect(out).toMatchObject({ videoUrl: RESULT_URL, cached: true })
  })

  it("a cached copy that cannot be copied is converted again, never left without a result of the job's own", async () => {
    m.size.mockResolvedValue(1234)
    m.copy.mockRejectedValue(new Error("NoSuchKey"))
    vi.spyOn(console, "warn").mockImplementation(() => {})
    await worker(job, ctx)
    expect(m.gifToVideo).toHaveBeenCalledOnce()
    const out = (m.markCompleted.mock.calls[0]![1] as { output_data: { videoUrl: string; cached: boolean } }).output_data
    expect(out).toMatchObject({ videoUrl: RESULT_URL, cached: false })
  })

  it("a failed cache fill does not fail the job: its result is already stored", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    m.upload.mockImplementation(async (_path: string, key: string) => {
      if (key.startsWith("videos/gif2mp4/")) throw new Error("storage down")
      return `https://r2.test/${key}`
    })
    await worker(job, ctx)
    expect(m.commit).toHaveBeenCalledWith("ul-1", JOB)
  })

  it("a settings change misses the cache: the key covers the GIF bytes and the conversion settings", async () => {
    await worker(job, ctx)
    await worker({ data: { ...(job.data as object), interpolate: false } } as unknown as Job, ctx)
    const [a, b] = m.size.mock.calls.map((c) => c[0])
    expect(a).not.toBe(b)
  })

  it("a cancelled job saves and commits nothing; a lost completion race commits nothing", async () => {
    m.shouldSave.mockResolvedValue(false)
    await worker(job, ctx)
    expect(m.markCompleted).not.toHaveBeenCalled()
    m.shouldSave.mockResolvedValue(true)
    m.markCompleted.mockResolvedValue(false)
    await worker(job, ctx)
    expect(m.commit).not.toHaveBeenCalled()
  })

  it("a failed conversion cleans the work dir and rethrows", async () => {
    m.gifToVideo.mockRejectedValue(new Error("boom"))
    await expect(worker(job, ctx)).rejects.toThrow("boom")
    expect(m.cleanup).toHaveBeenCalledWith("/tmp/gif-to-video-x")
  })
})
