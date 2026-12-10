/**
 * The host tools a content checker may use (`lib/content-check-tools.ts`,
 * decided 2026-12-08): where frames are taken, the one ffmpeg pass, the scratch
 * files and their removal, and a KIE market task waited for until it ends or
 * its deadline. Every number here is the test's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const createKieTask = vi.hoisted(() => vi.fn())
const providerFetch = vi.hoisted(() => vi.fn())
const ffmpeg = vi.hoisted(() => ({
  createWorkDir: vi.fn(async () => "/work"),
  cleanupWorkDir: vi.fn(async () => {}),
  downloadFile: vi.fn(async () => {}),
  runFfmpeg: vi.fn(async () => ""),
  runFfprobe: vi.fn(async () => JSON.stringify({ streams: [{ width: 1280, height: 720, duration: "10.0" }], format: { duration: "10.2" } })),
  wroteOutputFile: vi.fn(async () => true),
}))
const scratch = vi.hoisted(() => ({
  uploadJobScratchFile: vi.fn(async (_path: string, name: string, _ext: string, _type: string, jobId: string) => `https://cdn.example.test/scratch/${jobId}/${name}-${Math.random().toString(36).slice(2, 8)}.jpg`),
  discardJobScratchFile: vi.fn(async () => {}),
}))

vi.mock("@/providers/kie/client.js", () => ({ createKieTask, KIE_API_BASE: "https://kie.example.test" }))
vi.mock("@/providers/egress.js", () => ({ providerFetch }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ffmpeg)
vi.mock("@/lib/job-scratch.js", () => scratch)
vi.mock("@/lib/config.js", () => ({ config: { KIE_API_KEY: "test-key" } }))
vi.mock("@/lib/sleep.js", () => ({
  sleep: async (_ms: number, signal?: AbortSignal) => {
    if (signal?.aborted) throw signal.reason
    await Promise.resolve()
  },
}))

import { assertFrameSampling, buildContentCheckTools, CONTENT_CHECK_MODEL_KEY, CONTENT_CHECK_VIDEO_MAX_BYTES, frameArgs, frameTimes, MAX_SAMPLED_FRAMES } from "../content-check-tools.js"
import { storedCopyFfmpegInputArgs, storedCopyProbeArgs } from "../../providers/video/probe-guard.js"
import { SINGLE_FILE_DEMUXERS } from "../../providers/video/single-file-demuxers.js"
import { CONTENT_CHECK_BACKSTOP_MS } from "../content-check.js"

const JOB = "00000000-0000-4000-8000-000000000001"
const live = () => new AbortController().signal

const json = (body: unknown, ok = true) => ({ ok, json: async () => body, body: { cancel: async () => {} } })
const state = (data: Record<string, unknown>) => json({ code: 200, data })

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe("where frames are taken", () => {
  it("count: spread from the first frame to just before the end; one frame is the middle", () => {
    expect(frameTimes(10.1, { kind: "count", count: 3 })).toEqual([0, 5, 10])
    expect(frameTimes(10.1, { kind: "count", count: 1 })).toEqual([5])
  })

  it("every: one every so many seconds from the start, while the whole clip fits in the most asked for", () => {
    expect(frameTimes(10.1, { kind: "every", everySec: 4, maxFrames: 9 })).toEqual([0, 4, 8])
    expect(frameTimes(12, { kind: "every", everySec: 1, maxFrames: 12 })).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it("every, on a clip longer than the most frames cover: the most frames spread over the whole clip, never its first stretch", () => {
    const times = frameTimes(60, { kind: "every", everySec: 1, maxFrames: 12 })
    expect(times).toHaveLength(12)
    expect(times[0]).toBeCloseTo(2.5, 3)
    expect(times.at(-1)).toBeCloseTo(57.5, 3)
    expect(times).toEqual([2.5, 7.5, 12.5, 17.5, 22.5, 27.5, 32.5, 37.5, 42.5, 47.5, 52.5, 57.5])
    expect(frameTimes(10.1, { kind: "every", everySec: 1, maxFrames: 2 })).toEqual([2.525, 7.575])
  })

  it("a video too short for distinct times gives each time once", () => {
    expect(frameTimes(0.05, { kind: "count", count: 4 })).toEqual([0])
  })

  it("refuses a sampling it cannot honour, never clamping it", () => {
    expect(() => assertFrameSampling({ kind: "count", count: 0 })).toThrow()
    expect(() => assertFrameSampling({ kind: "count", count: 1.5 })).toThrow()
    expect(() => assertFrameSampling({ kind: "count", count: MAX_SAMPLED_FRAMES + 1 })).toThrow()
    expect(() => assertFrameSampling({ kind: "every", everySec: 0, maxFrames: 2 })).toThrow()
    expect(() => assertFrameSampling({ kind: "every", everySec: 2, maxFrames: 0 })).toThrow()
    expect(() => assertFrameSampling({ kind: "other" } as never)).toThrow()
    expect(() => assertFrameSampling({ kind: "count", count: MAX_SAMPLED_FRAMES })).not.toThrow()
  })
})

describe("the one ffmpeg pass", () => {
  const guard = storedCopyFfmpegInputArgs()

  it("one fast-seeked input per frame, each read as a stored copy of a user's file, each mapped to one picture", () => {
    expect(frameArgs("/w/src", [0, 2.5], (i) => `/w/f${i}.jpg`)).toEqual([
      "-hide_banner", "-loglevel", "error", "-y",
      "-threads", "1", ...guard, "-ss", "0.000", "-i", "/w/src",
      "-threads", "1", ...guard, "-ss", "2.500", "-i", "/w/src",
      "-map", "0:v:0", "-frames:v", "1", "-threads", "1", "-q:v", "2", "-update", "1", "/w/f0.jpg",
      "-map", "1:v:0", "-frames:v", "1", "-threads", "1", "-q:v", "2", "-update", "1", "/w/f1.jpg",
    ])
  })

  it("every -i is preceded by the file-only protocol list and the single-file container list", () => {
    const args = frameArgs("/w/src", [0, 1, 2, 3], (i) => `/w/f${i}.jpg`)
    const inputs = args.flatMap((a, i) => (a === "-i" ? [i] : []))
    expect(inputs).toHaveLength(4)
    let from = 0
    for (const at of inputs) {
      const before = args.slice(from, at)
      expect(before[before.indexOf("-protocol_whitelist") + 1]).toBe("file")
      expect(before[before.indexOf("-format_whitelist") + 1]).toBe(SINGLE_FILE_DEMUXERS.join(","))
      expect(before).not.toContain("-enable_drefs")
      from = at + 1
    }
  })

  it("the probe reads the copy with the stored-copy guard, and the download is capped", async () => {
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })
    const probe = (ffmpeg.runFfprobe.mock.calls[0] as unknown[])[0] as string[]
    expect(probe.slice(0, storedCopyProbeArgs().length)).toEqual(storedCopyProbeArgs())
    expect(probe).toContain("-enable_drefs")
    expect(ffmpeg.downloadFile).toHaveBeenCalledWith("https://example.test/v.mp4", "/work/source", expect.objectContaining({ maxBytes: CONTENT_CHECK_VIDEO_MAX_BYTES }))
  })
})

describe("sampleVideoFrames", () => {
  it("refuses a request with no job (there is no folder to write to), before any download", async () => {
    const tools = buildContentCheckTools({ jobId: null, signal: live() })
    await expect(tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })).rejects.toThrow(/only for a job/)
    expect(ffmpeg.downloadFile).not.toHaveBeenCalled()
  })

  it("one download, one ffmpeg pass, frames written to the request's job folder; dispose removes them", async () => {
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    const out = await tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 3 } })
    expect(ffmpeg.downloadFile).toHaveBeenCalledOnce()
    expect(ffmpeg.runFfmpeg).toHaveBeenCalledOnce()
    expect(out.durationSec).toBe(10)
    expect(out.frames.map((f) => f.atSec)).toEqual([0, 4.95, 9.9])
    expect(scratch.uploadJobScratchFile).toHaveBeenCalledTimes(3)
    for (const call of scratch.uploadJobScratchFile.mock.calls) expect(call.slice(1)).toEqual(["content-check-frame", "jpg", "image/jpeg", JOB])
    expect(ffmpeg.cleanupWorkDir).toHaveBeenCalledWith("/work")
    await out.dispose()
    await out.dispose()
    expect(scratch.discardJobScratchFile).toHaveBeenCalledTimes(3)
  })

  it("reserves memory for the launch and stops it with the request", async () => {
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })
    const launch = (ffmpeg.runFfmpeg.mock.calls[0] as unknown[])[2] as { peakMemoryMiB: number; stopOnAbort: boolean; signal: AbortSignal }
    expect(launch.peakMemoryMiB).toBeGreaterThan(0)
    expect(launch.stopOnAbort).toBe(true)
    expect(launch.signal).toBeInstanceOf(AbortSignal)
  })

  it("a frame ffmpeg did not write is left out", async () => {
    ffmpeg.wroteOutputFile.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    const out = await tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })
    expect(out.frames).toHaveLength(1)
  })

  it("a failure part-way removes the frames already written, and the work folder", async () => {
    scratch.uploadJobScratchFile.mockResolvedValueOnce("https://cdn.example.test/one.jpg").mockRejectedValueOnce(new Error("upload failed"))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })).rejects.toThrow("upload failed")
    expect(scratch.discardJobScratchFile).toHaveBeenCalledWith("https://cdn.example.test/one.jpg", JOB)
    expect(ffmpeg.cleanupWorkDir).toHaveBeenCalledWith("/work")
  })

  it("an aborted request takes no frames", async () => {
    const controller = new AbortController()
    controller.abort(new Error("stopped"))
    const tools = buildContentCheckTools({ jobId: JOB, signal: controller.signal })
    await expect(tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })).rejects.toThrow("stopped")
    expect(ffmpeg.downloadFile).not.toHaveBeenCalled()
  })

  it("a file with no video stream is refused", async () => {
    ffmpeg.runFfprobe.mockResolvedValueOnce(JSON.stringify({ streams: [], format: {} }))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.sampleVideoFrames({ videoUrl: "https://example.test/v.mp4", sampling: { kind: "count", count: 2 } })).rejects.toThrow(/no video stream/)
  })
})

describe("runKieMarketTask", () => {
  it("creates the task under the check's own egress key and answers the parsed result", async () => {
    createKieTask.mockResolvedValue({ taskId: "task-1" })
    providerFetch.mockResolvedValueOnce(state({ state: "waiting" })).mockResolvedValueOnce(state({ state: "success", resultJson: '{"value":7}' }))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    const out = await tools.runKieMarketTask({ model: "example/model", input: { a: 1 }, deadlineMs: 60_000 })
    // The check's own task is declared exempt: it is never itself checked (it would ask itself again).
    expect(createKieTask).toHaveBeenCalledWith("example/model", { a: 1 }, { exempt: expect.any(String) }, { modelKey: CONTENT_CHECK_MODEL_KEY }, { signal: expect.any(AbortSignal), omitResponseText: true })
    expect(out).toEqual({ taskId: "task-1", result: { value: 7 }, record: { state: "success", resultJson: '{"value":7}' } })
    expect(providerFetch).toHaveBeenCalledTimes(2)
    const [call, url] = providerFetch.mock.calls[0] as [Record<string, unknown>, string]
    expect(call).toMatchObject({ provider: "kie", modelKey: null })
    expect(url).toBe("https://kie.example.test/api/v1/jobs/recordInfo?taskId=task-1")
  })

  it("a read that fails is asked again", async () => {
    createKieTask.mockResolvedValue({ taskId: "task-2" })
    providerFetch
      .mockRejectedValueOnce(new Error("socket closed"))
      .mockResolvedValueOnce(json({}, false))
      .mockResolvedValueOnce(state({ state: "success", resultJson: "[1]" }))
    const tools = buildContentCheckTools({ jobId: null, signal: live() })
    expect((await tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 })).result).toEqual([1])
  })

  it("a failed task throws with its code only, never KIE's words", async () => {
    createKieTask.mockResolvedValue({ taskId: "task-3" })
    providerFetch.mockResolvedValueOnce(state({ state: "fail", failCode: "E1", failMsg: "refused: a quoted request text" }))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    const err = await tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 }).catch((e: unknown) => e)
    expect((err as Error).message).toBe("KIE task task-3 failed (E1)")
  })

  it("a code that is not a short word is left out", async () => {
    createKieTask.mockResolvedValue({ taskId: "task-6" })
    providerFetch.mockResolvedValueOnce(state({ state: "fail", failCode: "a quoted request text" }))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 })).rejects.toThrow(/^KIE task task-6 failed$/)
  })

  it("a create that fails throws a short sentence of the platform's own (its status at most)", async () => {
    createKieTask.mockRejectedValue(Object.assign(new Error("createTask failed: 400 - a quoted request text"), { upstreamStatus: 400 }))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    const err = await tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 }).catch((e: unknown) => e)
    expect((err as Error).message).toBe("the KIE task could not be created (400)")
  })

  it("a job that ended during the create reaches the caller as the job's own end", async () => {
    const { JobCancelledError } = await import("../job-cancellation.js")
    const ended = new JobCancelledError("job-1")
    createKieTask.mockRejectedValue(ended)
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 })).rejects.toBe(ended)
  })

  it("the create is given the task's own deadline, and its abort reads as the deadline", async () => {
    createKieTask.mockImplementation(
      (_m: string, _i: unknown, _declared: unknown, _meta: unknown, opts: { signal: AbortSignal }) =>
        new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(opts.signal.reason), { once: true })),
    )
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 20 })).rejects.toThrow("KIE task (not created) did not end within its deadline")
  })

  it("a result that is not JSON throws", async () => {
    createKieTask.mockResolvedValue({ taskId: "task-4" })
    providerFetch.mockResolvedValueOnce(state({ state: "success", resultJson: "{nope" }))
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 })).rejects.toThrow(/not JSON/)
  })

  it("stops at its deadline", async () => {
    createKieTask.mockResolvedValue({ taskId: "task-5" })
    providerFetch.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return state({ state: "waiting" })
    })
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 30 })).rejects.toThrow(/did not end within its deadline/)
  })

  it("stops when the request is aborted, and creates nothing once it is", async () => {
    const controller = new AbortController()
    controller.abort(new Error("the platform stopped waiting"))
    const tools = buildContentCheckTools({ jobId: JOB, signal: controller.signal })
    await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: 60_000 })).rejects.toThrow("the platform stopped waiting")
    expect(createKieTask).not.toHaveBeenCalled()
  })

  it("refuses a task with no model, or a deadline that is not a positive whole number", async () => {
    const tools = buildContentCheckTools({ jobId: JOB, signal: live() })
    await expect(tools.runKieMarketTask({ model: "", input: {}, deadlineMs: 1000 })).rejects.toThrow(/model/)
    for (const deadlineMs of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs })).rejects.toThrow(/deadline/)
    }
    expect(createKieTask).not.toHaveBeenCalled()
  })

  it("a deadline past the platform's backstop is cut to it", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout")
    try {
      const controller = new AbortController()
      controller.abort(new Error("the platform stopped waiting"))
      const tools = buildContentCheckTools({ jobId: JOB, signal: controller.signal })
      await expect(tools.runKieMarketTask({ model: "example/model", input: {}, deadlineMs: CONTENT_CHECK_BACKSTOP_MS * 10 })).rejects.toThrow()
      expect(timeout).toHaveBeenCalledWith(CONTENT_CHECK_BACKSTOP_MS)
    } finally {
      timeout.mockRestore()
    }
  })
})
