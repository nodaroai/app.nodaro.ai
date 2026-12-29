/**
 * The unit's video-queue handler: merge → upload as an image result → clean
 * the work dir → complete → commit. A cancelled job or a lost completion race
 * commits nothing, and a layer that cannot be read fails the job (refunded by
 * the worker's failure path), never completes it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Job } from "bullmq"

const m = vi.hoisted(() => ({
  calls: [] as string[],
  merge: vi.fn(),
  upload: vi.fn(),
  cleanup: vi.fn(),
  progress: vi.fn(),
  shouldSave: vi.fn(),
  markCompleted: vi.fn(),
  commit: vi.fn(),
}))

vi.mock("@/providers/image/merge-layers.js", () => ({ createLayerMerge: m.merge }))
vi.mock("@/lib/storage.js", () => ({ uploadFileToR2: m.upload }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({ cleanupWorkDir: m.cleanup }))
vi.mock("@/workers/shared.js", () => ({
  setJobProgress: m.progress,
  shouldSaveJobResult: m.shouldSave,
  markJobCompleted: m.markCompleted,
  commitJobCredits: m.commit,
}))

import { worker } from "../worker.js"

const JOB = "0b000000-0000-4000-8000-000000000001"
const LAYERS = [{ url: "https://media.test/a.png", position: 1, zIndex: 1 }, { url: "https://media.test/b.png", position: 2, zIndex: 2 }]
const job = (data: Record<string, unknown> = {}) => ({ data: { jobId: JOB, imageUrl: "https://media.test/base.png", layers: LAYERS, format: "png", ...data } }) as unknown as Job
const ctx = { jobId: JOB, jobUserId: "user-1", usageLogId: "ul-1" } as Parameters<typeof worker>[1]
const track = (name: string, value?: unknown) => async () => { m.calls.push(name); return value }
const RENDER = { outputPath: "/tmp/merge-x/merged.png", width: 1200, height: 800, drawn: 2, skipped: [] as number[] }

beforeEach(() => {
  m.calls = []
  vi.spyOn(console, "log").mockImplementation(() => {})
  m.merge.mockReset().mockImplementation(track("merge", RENDER))
  m.upload.mockReset().mockImplementation(track("upload", "https://r2.test/images/job.png"))
  m.cleanup.mockReset().mockImplementation(track("cleanup"))
  m.progress.mockReset().mockResolvedValue(undefined)
  m.shouldSave.mockReset().mockImplementation(track("shouldSave", true))
  m.markCompleted.mockReset().mockImplementation(track("markCompleted", true))
  m.commit.mockReset().mockImplementation(track("commit"))
})

describe("merge-layers worker", () => {
  it("merges, stores the picture as the owner's image result, cleans up, completes, then commits", async () => {
    await worker(job(), ctx)
    expect(m.merge).toHaveBeenCalledWith({ imageUrl: "https://media.test/base.png", layers: LAYERS, format: "png", workDirPrefix: "merge-layers" })
    expect(m.upload).toHaveBeenCalledWith(RENDER.outputPath, JOB, "image", "user-1")
    expect(m.cleanup).toHaveBeenCalledWith("/tmp/merge-x")
    expect(m.markCompleted).toHaveBeenCalledWith(JOB, { output_data: { imageUrl: "https://r2.test/images/job.png", width: 1200, height: 800, layersMerged: 2 } })
    expect(m.commit).toHaveBeenCalledWith("ul-1", JOB)
    expect(m.calls).toEqual(["merge", "upload", "cleanup", "shouldSave", "markCompleted", "commit"])
  })

  it("says which layers were left out because no part of them is on the base", async () => {
    m.merge.mockResolvedValue({ ...RENDER, drawn: 1, skipped: [2] })
    await worker(job({ format: "jpeg" }), ctx)
    expect(m.merge.mock.calls[0]![0]).toMatchObject({ format: "jpeg" })
    expect((m.markCompleted.mock.calls[0]![1] as { output_data: unknown }).output_data).toEqual({ imageUrl: "https://r2.test/images/job.png", width: 1200, height: 800, layersMerged: 1, layersSkipped: [2] })
  })

  it("a layer that cannot be read fails the job with its sentence: nothing stored, completed or committed", async () => {
    m.merge.mockRejectedValue(new Error("Merge Layers: layer 2 could not be downloaded"))
    await expect(worker(job(), ctx)).rejects.toThrow("Merge Layers: layer 2 could not be downloaded")
    expect(m.upload).not.toHaveBeenCalled()
    expect(m.markCompleted).not.toHaveBeenCalled()
    expect(m.commit).not.toHaveBeenCalled()
  })

  it("a failed store still removes the rendered file's work dir", async () => {
    m.upload.mockRejectedValue(new Error("storage down"))
    await expect(worker(job(), ctx)).rejects.toThrow("storage down")
    expect(m.cleanup).toHaveBeenCalledWith("/tmp/merge-x")
    expect(m.markCompleted).not.toHaveBeenCalled()
  })

  it("a cancelled job, or a lost completion race, commits nothing", async () => {
    m.shouldSave.mockResolvedValue(false)
    await worker(job(), ctx)
    expect(m.markCompleted).not.toHaveBeenCalled()
    m.shouldSave.mockResolvedValue(true)
    m.markCompleted.mockResolvedValue(false)
    await worker(job(), ctx)
    expect(m.commit).not.toHaveBeenCalled()
  })

  it("refuses more layers than one run merges", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ url: `https://media.test/${i}.png`, position: i + 1, zIndex: i + 1 }))
    await expect(worker(job({ layers: many }), ctx)).rejects.toThrow(/at most 100 layers/)
    expect(m.merge).not.toHaveBeenCalled()
  })
})
