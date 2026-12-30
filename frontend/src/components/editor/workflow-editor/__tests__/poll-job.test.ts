import { forgetStoredImageSizes, knownStoredImageSize } from "@/lib/stored-image-sizes"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockGetJobStatusLean = vi.fn()
const mockCancelJob = vi.fn().mockResolvedValue({ success: true, cancelled: 1 })
const mockToastInfo = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastWarning = vi.fn()
const mockNodes: Array<{ id: string; type?: string; data: Record<string, unknown> }> = []
const mockEdges: Array<{ id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }> = []
// Apply writes to mockNodes so node state (e.g. currentJobId, which the
// abandon-guard reads) reflects what the real store would hold mid-poll.
const mockUpdateNodeData = vi.fn((id: string, patch: Record<string, unknown>) => {
  const node = mockNodes.find((n) => n.id === id)
  if (node) node.data = { ...node.data, ...patch }
})

vi.mock("sonner", () => ({
  toast: {
    info: (...args: unknown[]) => mockToastInfo(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
  },
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({
      updateNodeData: mockUpdateNodeData,
      nodes: mockNodes,
      edges: mockEdges,
    }),
  },
}))

vi.mock("@/lib/api", () => ({
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
  getExecutionEstimate: vi.fn().mockResolvedValue(null),
  cancelJob: (...args: unknown[]) => mockCancelJob(...args),
}))

vi.mock("../types", () => ({
  WorkflowStaleError: class WorkflowStaleError extends Error {
    constructor() { super("Workflow changed during execution") }
  },
  MAX_CONSECUTIVE_POLL_FAILURES: 3,
  checkStorageError: () => false,
  updateProgressIfChanged: (nodeId: string, progress: number, updateFn: (id: string, data: Record<string, unknown>) => void) => {
    updateFn(nodeId, { currentJobProgress: progress })
  },
  // Self-heal "Recovering" flag writer — no-op in these tests (transition
  // detection is covered by the real impl; tests here pin progress flow).
  updateRecoveringIfChanged: () => {},
  // The hold-flag twin. Written through, so the "awaiting review" cases below
  // can assert on the patch the wrapper produces.
  updateAwaitingReviewIfChanged: (nodeId: string, awaiting: boolean, updateFn: (id: string, data: Record<string, unknown>) => void) => {
    updateFn(nodeId, { jobAwaitingReview: awaiting })
  },
}))

vi.mock("@nodaro/shared/workflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nodaro/shared/workflow")>()
  return {
    ...actual,
    calculateProgress: (_elapsed: number, _estimate: number) => 0,
  }
})

import { pollJobToCompletion, pollJobWithNodeUpdate, pollImageRefineToNode } from "../poll-job"
import type { ExecutionContext } from "../types"
import { sunoSeparateHandleUrl } from "@nodaro/shared/models"
import { sunoSeparateRunOutputFields } from "@/lib/named-run-outputs"
import { tx } from "@/lib/i18n"
import { localizeJobLabel } from "../job-label"

function makeCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    userId: "u1",
    projectId: "p1",
    trackInterval: (i) => i,
    untrackInterval: vi.fn(),
    save: vi.fn(),
    setIsRunning: vi.fn(),
    isWorkflowStale: () => false,
    isStorageError: () => false,
    setShowStorageExceeded: vi.fn(),
    setStorageExceededData: vi.fn(),
    setShowInsufficientCredits: vi.fn(),
    ...overrides,
  } as ExecutionContext
}

describe("pollJobToCompletion", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("resolves with imageUrl on completed job", async () => {
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "https://cdn.example.com/img.png" },
    })

    const ctx = makeCtx()
    const promise = pollJobToCompletion("job-1", ctx)
    await vi.advanceTimersByTimeAsync(2000)
    const result = await promise

    expect(result).toBe("https://cdn.example.com/img.png")
    expect(mockGetJobStatusLean).toHaveBeenCalledWith("job-1")
  })

  it("resolves with empty string when no imageUrl", async () => {
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: {},
    })

    const ctx = makeCtx()
    const promise = pollJobToCompletion("job-1", ctx)
    await vi.advanceTimersByTimeAsync(2000)
    const result = await promise

    expect(result).toBe("")
  })

  it("rejects on failed job", async () => {
    mockGetJobStatusLean.mockResolvedValue({
      status: "failed",
      error_message: "Out of memory",
    })

    const ctx = makeCtx()
    const promise = pollJobToCompletion("job-1", ctx)
    promise.catch(() => {}) // prevent unhandled rejection warning
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toThrow("Out of memory")
  })

  it("rejects with WorkflowStaleError when workflow is stale", async () => {
    const ctx = makeCtx({ isWorkflowStale: () => true })
    const promise = pollJobToCompletion("job-1", ctx)
    promise.catch(() => {}) // prevent unhandled rejection warning
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toThrow("Workflow changed during execution")
  })

  it("rejects after MAX_CONSECUTIVE_POLL_FAILURES consecutive answers that the job is gone", async () => {
    mockGetJobStatusLean.mockRejectedValue(Object.assign(new Error("Job not found"), { status: 404 }))

    const ctx = makeCtx()
    const promise = pollJobToCompletion("job-1", ctx)
    promise.catch(() => {}) // prevent unhandled rejection warning

    // 3 failures (MAX_CONSECUTIVE_POLL_FAILURES mocked to 3)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toThrow("Job not found")
  })

  it("keeps polling through a lost connection and resolves when the job completes", async () => {
    let callCount = 0
    mockGetJobStatusLean.mockImplementation(async () => {
      callCount++
      if (callCount <= 10) throw new TypeError("Failed to fetch")
      return { status: "completed", output_data: { imageUrl: "late" } }
    })

    const promise = pollJobToCompletion("job-1", makeCtx())
    let settled = false
    promise.then(() => { settled = true }, () => { settled = true })

    await vi.advanceTimersByTimeAsync(20_000) // 10 failed checks, far past 3
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(promise).resolves.toBe("late")
  })

  it("resets failure count on successful poll", async () => {
    let callCount = 0
    mockGetJobStatusLean.mockImplementation(async () => {
      callCount++
      if (callCount <= 2) throw new Error("Network error")
      return { status: "completed", output_data: { imageUrl: "ok" } }
    })

    const ctx = makeCtx()
    const promise = pollJobToCompletion("job-1", ctx)

    await vi.advanceTimersByTimeAsync(2000) // fail 1
    await vi.advanceTimersByTimeAsync(2000) // fail 2
    await vi.advanceTimersByTimeAsync(2000) // success

    const result = await promise
    expect(result).toBe("ok")
  })
})

describe("pollJobWithNodeUpdate", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("sets running status on start", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100) // let apiCall resolve
    await vi.advanceTimersByTimeAsync(2000) // first poll
    await promise

    // First call sets running status
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "running",
    }))
  })

  it("a UGC video's join is stamped with its job, on the server's clock; a join outside one is not", async () => {
    // The UGC video's join: every wire into it is the video's UGC Clip, and it hands its video to UGC Cards.
    mockNodes.push(
      { id: "clips", type: "ugc-clips", data: {} },
      { id: "clip", type: "ugc-clip", data: {} },
      { id: "cards", type: "ugc-cards", data: {} },
      { id: "join", type: "combine-videos", data: { generatedResults: [] } },
      { id: "outro", type: "combine-videos", data: { generatedResults: [] } },
    )
    mockEdges.push(
      { id: "a", source: "clips", target: "clip", sourceHandle: "clips", targetHandle: "clip" },
      { id: "b", source: "clip", target: "join", targetHandle: "in" },
      { id: "c", source: "clips", target: "cards", sourceHandle: "plan-out", targetHandle: "plan" },
      { id: "d", source: "join", target: "cards", targetHandle: "video" },
    )
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn.example.com/joined.mp4" }, completed_at: "2026-10-05T10:01:00.000Z" })
    for (const id of ["join", "outro"]) {
      const promise = pollJobWithNodeUpdate(id, vi.fn().mockResolvedValue({ jobId: `job-${id}` }), "generatedVideoUrl", "Video", makeCtx())
      await vi.advanceTimersByTimeAsync(100)
      await vi.advanceTimersByTimeAsync(2000)
      await promise
    }
    expect(mockUpdateNodeData).toHaveBeenCalledWith("join", expect.objectContaining({
      executionStatus: "completed", resultsRunId: "job-join", resultsRunEndedAt: "2026-10-05T10:01:00.000Z",
    }))
    const outro = mockUpdateNodeData.mock.calls.find(([id, patch]) => id === "outro" && (patch as Record<string, unknown>).executionStatus === "completed")
    expect(outro?.[1]).not.toHaveProperty("resultsRunId")
    mockEdges.length = 0
  })

  it("a UGC video's join that also takes an intro, and its overlay with a logo of its own, are stamped too: the video's by their place", async () => {
    mockNodes.push(
      { id: "clips", type: "ugc-clips", data: {} },
      { id: "clip", type: "ugc-clip", data: {} },
      { id: "cards", type: "ugc-cards", data: {} },
      { id: "intro", type: "upload-video", data: { url: "https://cdn.example.com/intro.mp4" } },
      { id: "join", type: "combine-videos", data: { generatedResults: [] } },
      { id: "overlay", type: "video-overlay", data: { layers: [{ imageUrl: "https://cdn.example.com/logo.png" }], layerCount: 1, generatedResults: [] } },
    )
    mockEdges.push(
      { id: "a", source: "clips", target: "clip", sourceHandle: "clips", targetHandle: "clip" },
      { id: "i", source: "intro", target: "join", targetHandle: "in" },
      { id: "b", source: "clip", target: "join", targetHandle: "in2" },
      { id: "c", source: "clips", target: "cards", sourceHandle: "plan-out", targetHandle: "plan" },
      { id: "d", source: "join", target: "cards", targetHandle: "video" },
      { id: "e", source: "join", target: "overlay", targetHandle: "video" },
      { id: "f", source: "cards", target: "overlay", sourceHandle: "layerPlan", targetHandle: "layerPlan" },
    )
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn.example.com/out.mp4" }, completed_at: "2026-10-05T10:01:00.000Z" })
    for (const id of ["join", "overlay"]) {
      const promise = pollJobWithNodeUpdate(id, vi.fn().mockResolvedValue({ jobId: `job-${id}` }), "generatedVideoUrl", "Video", makeCtx())
      await vi.advanceTimersByTimeAsync(100)
      await vi.advanceTimersByTimeAsync(2000)
      await promise
      expect(mockUpdateNodeData, id).toHaveBeenCalledWith(id, expect.objectContaining({
        executionStatus: "completed", resultsRunId: `job-${id}`, resultsRunEndedAt: "2026-10-05T10:01:00.000Z",
      }))
    }
    mockEdges.length = 0
  })

  it("resolves and sets completed status on success", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "completed",
      generatedVideoUrl: "https://cdn.example.com/vid.mp4",
    }))
    expect(mockToastSuccess).toHaveBeenCalledWith("Video complete")
  })

  // The sizes the server stamps on a job's output (`storedImages`, decided 2026-12-29) are kept for this
  // session's estimates by address (lib/stored-image-sizes.ts) and never written onto the node.
  it("an image job's stored-file sizes are kept by address for this session, and never on the node", async () => {
    forgetStoredImageSizes()
    const [first, second, third] = ["https://cdn.example.com/a.png", "https://cdn.example.com/a-v1.png", "https://cdn.example.com/a-v2.png"]
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: {
        imageUrl: first,
        imageUrls: [first, second, third],
        width: 320,
        height: 180,
        storedImages: [{ url: first, width: 3840, height: 2160 }, { url: third, width: 1024, height: 768 }, { url: second, width: 3840 }],
      },
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(knownStoredImageSize(first)).toEqual({ width: 3840, height: 2160 })
    expect(knownStoredImageSize(third)).toEqual({ width: 1024, height: 768 })
    // A record that is not whole, and the output's own width and height, tell nothing.
    expect(knownStoredImageSize(second)).toBeUndefined()
    const rows = mockNodes[0]!.data.generatedResults as Array<Record<string, unknown>>
    expect(rows.map((r) => r.url)).toEqual([first, second, third])
    expect(JSON.stringify(mockNodes[0]!.data)).not.toContain("storedImage")
  })

  it("rejects and sets failed status on job failure", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "failed",
      error_message: "Render error",
    })
    mockNodes.push({ id: "n1", data: {} })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.catch(() => {}) // prevent unhandled rejection warning
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toThrow("Render error")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "failed",
      errorMessage: "Render error",
    }))
  })

  it("rejects when apiCall fails", async () => {
    const apiCall = vi.fn().mockRejectedValue(new Error("API down"))

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.catch(() => {}) // prevent unhandled rejection warning
    await vi.advanceTimersByTimeAsync(100)

    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "failed",
    }))
  })

  it("rejects when no output URL returned", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: {},
    })
    mockNodes.push({ id: "n1", data: {} })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.catch(() => {}) // prevent unhandled rejection warning
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toThrow("No output URL returned from job")
  })

  it("updates progress on processing status", async () => {
    let callCount = 0
    mockGetJobStatusLean.mockImplementation(async () => {
      callCount++
      if (callCount === 1) return { status: "processing", progress: 50 }
      return { status: "completed", output_data: { videoUrl: "url" } }
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000) // progress update
    await vi.advanceTimersByTimeAsync(2000) // completion
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", { currentJobProgress: 50 })
  })

  it("a Suno Separate re-run clears the last run's stems and fallback facts off the node", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: {
        audioUrl: "https://cdn.test/iso.mp3",
        isolatedUrl: "https://cdn.test/iso.mp3",
        withoutUrl: "https://cdn.test/without.mp3",
        separateType: "split_stem_advanced",
        stemName: "Bass",
        engineUsed: "suno",
      },
    })
    mockNodes.push({
      id: "n1",
      type: "suno-separate",
      data: {
        generatedResults: [],
        stemName: "Piano",
        vocalUrl: "https://cdn.test/old-vocals.mp3",
        instrumentalUrl: "https://cdn.test/old-inst.mp3",
        otherUrl: "https://cdn.test/old-other.mp3",
        sunoRefused: true,
        fallbackReason: "catalog",
        engineUsed: "demucs",
      },
    })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedAudioUrl", "Suno Separate", makeCtx(), (od) => sunoSeparateRunOutputFields("suno-separate", od))
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    const data = mockNodes[0]!.data
    for (const stale of ["vocalUrl", "instrumentalUrl", "otherUrl", "sunoRefused", "fallbackReason"]) {
      expect(data[stale], stale).toBeUndefined()
    }
    expect(data).toMatchObject({ isolatedUrl: "https://cdn.test/iso.mp3", withoutUrl: "https://cdn.test/without.mp3", engineUsed: "suno", stemName: "Piano" })
    // The handles read the node through the shared rule: vocals / instrumental route nothing.
    const routed = { ...data, audioUrl: data.generatedAudioUrl }
    expect(sunoSeparateHandleUrl(routed, "vocals")).toBeUndefined()
    expect(sunoSeparateHandleUrl(routed, "instrumental")).toBeUndefined()
    expect(sunoSeparateHandleUrl(routed, "isolated")).toBe("https://cdn.test/iso.mp3")
  })

  it("calls extraOutputFields when provided", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { audioUrl: "url", duration: 5.2 },
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const extraFn = vi.fn().mockReturnValue({ audioDuration: 5.2 })
    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedAudioUrl", "Audio", ctx, extraFn)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(extraFn).toHaveBeenCalledWith({ audioUrl: "url", duration: 5.2 })
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      audioDuration: 5.2,
    }))
  })

  // --- abandon-guard interaction at the live poll loop ---

  it("abandons the completion write when currentJobId points at a different job", async () => {
    // Negative-path / discard-detach proof: the node's currentJobId was
    // replaced (re-run) or cleared (discard) while job j1 was in flight. The
    // completion must NOT be written to the canvas and the promise resolves "".
    // pollJobWithNodeUpdate's start write sets currentJobId: undefined, then the
    // apiCall .then sets currentJobId = "j1". We overwrite it to a DIFFERENT job
    // right before the first poll fires, simulating a concurrent re-run/discard.
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100) // apiCall resolves → currentJobId = "j1"
    // Simulate a concurrent discard/re-run: node now points at a different job.
    mockNodes[0].data.currentJobId = "job-OTHER"
    mockUpdateNodeData.mockClear()
    await vi.advanceTimersByTimeAsync(2000) // first poll → completed → abandoned

    const result = await promise
    expect(result).toBe("")
    // No terminal write landed for the polled job.
    const wroteCompleted = mockUpdateNodeData.mock.calls.some(
      ([, patch]) => (patch as Record<string, unknown>).executionStatus === "completed",
    )
    const wroteResults = mockUpdateNodeData.mock.calls.some(
      ([, patch]) => "generatedResults" in (patch as Record<string, unknown>),
    )
    expect(wroteCompleted).toBe(false)
    expect(wroteResults).toBe(false)
    expect(mockUpdateNodeData).not.toHaveBeenCalledWith("n1", expect.objectContaining({
      generatedVideoUrl: "https://cdn.example.com/vid.mp4",
    }))
  })

  it("does NOT abandon mid-list-fan-out even when currentJobId points at a different job", async () => {
    // Parallel-fan-out regression (Task 6 HIGH): during a list fan-out, N
    // iterations share one currentJobId slot. Iteration A's job (j1) completes
    // while currentJobId already holds iteration B's job (job-OTHER). Pre-fix,
    // the guard returned true → A's result was dropped (resolve("")), silently
    // losing most batch results. With __listRunning set, the result MUST land.
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/vidA.mp4" },
    })
    // __listRunning marks the fan-out window (set by executeNodeForList).
    mockNodes.push({ id: "n1", data: { generatedResults: [], __listRunning: true } })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100) // apiCall resolves → currentJobId = "j1"
    // A concurrent iteration overwrote the shared slot with its own job id.
    mockNodes[0].data.currentJobId = "job-OTHER"
    await vi.advanceTimersByTimeAsync(2000) // poll → completed → must be written

    const result = await promise
    expect(result).toBe("https://cdn.example.com/vidA.mp4")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "completed",
      generatedVideoUrl: "https://cdn.example.com/vidA.mp4",
    }))
  })

  // --- pre-currentJobId discard race (the production bug) ---

  it("bails without re-attaching currentJobId when the run was aborted before create-job resolved", async () => {
    // Discard-during-create-job race proof. The user presses Discard while the
    // create-job request is still in flight: ctx.signal aborts, then apiCall
    // resolves with the new job id. Pre-fix, the .then() unconditionally ran
    // `updateNodeData(nodeId, { currentJobId: jobId })`, re-establishing the
    // node→job link the discard had just cleared, then the poll completed and
    // shouldAbandonNode matched → the discarded result painted over the
    // existing one. The fix bails right after apiCall resolves if the signal is
    // already aborted: no currentJobId re-attach, no poll, resolve("").
    const controller = new AbortController()
    // apiCall aborts (mirrors Discard pressed mid-flight), THEN resolves with
    // the new job id — exactly the window where currentJobId is still undefined.
    const apiCall = vi.fn().mockImplementation(() => {
      controller.abort()
      return Promise.resolve({ jobId: "new-job" })
    })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/NEW.mp4" },
    })
    // Prior run already produced R1; activeResultIndex points at it.
    mockNodes.push({
      id: "n1",
      data: {
        generatedResults: [{ url: "R1", timestamp: "t0", jobId: "old-job" }],
        activeResultIndex: 0,
      },
    })

    const ctx = makeCtx({ signal: controller.signal })
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100) // apiCall resolves (already aborted)
    await vi.advanceTimersByTimeAsync(2000) // would-be first poll (must NOT run)

    const result = await promise

    // Discard is not a failure — the loop unwinds by resolving "".
    expect(result).toBe("")
    // The re-attach that defeats the discard must NOT have happened.
    expect(mockUpdateNodeData).not.toHaveBeenCalledWith("n1", { currentJobId: "new-job" })
    expect(mockUpdateNodeData).not.toHaveBeenCalledWith("n1", expect.objectContaining({
      currentJobId: "new-job",
    }))
    // No poll began for the discarded job.
    expect(mockGetJobStatusLean).not.toHaveBeenCalled()
    // The existing result is preserved and the new one never painted.
    expect(mockNodes[0].data.generatedResults).toEqual([
      { url: "R1", timestamp: "t0", jobId: "old-job" },
    ])
    expect(mockUpdateNodeData).not.toHaveBeenCalledWith("n1", expect.objectContaining({
      generatedVideoUrl: "https://cdn.example.com/NEW.mp4",
    }))
    // Phase-aware cancel fired for the in-flight job (pre-call cancels+refunds;
    // in-flight finishes → My Library). Idempotent + only called here for this id.
    expect(mockCancelJob).toHaveBeenCalledWith("new-job")
  })

  it("normal (non-aborted) path still sets currentJobId and writes the result", async () => {
    // Guard the fix: an un-aborted run must behave exactly as before — the
    // create-job .then() sets currentJobId, the poll runs, and the result is
    // written. (signal present but never aborted.)
    const controller = new AbortController()
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const ctx = makeCtx({ signal: controller.signal })
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    const result = await promise

    expect(result).toBe("https://cdn.example.com/vid.mp4")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", { currentJobId: "j1" })
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "completed",
      generatedVideoUrl: "https://cdn.example.com/vid.mp4",
    }))
    expect(mockCancelJob).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Media-typed completion: an ORDERED LIST of output keys.
// ---------------------------------------------------------------------------
//
// voice-changer-pro with a video input wired can legitimately deliver AUDIO —
// the backend decides the mode from the media's actual streams (an audio-only
// .mp4 has no video to remux onto). With a single static key the poller saw
// `output_data.videoUrl === undefined` and failed the node with "No output URL
// returned" even though the job completed. A key list says "take the first
// key the job actually produced".

describe("pollJobWithNodeUpdate — a JSON landing (a worker unit's look outputs)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const landing = {
    fields: ["generatedJson", "generatedEdl"],
    land: (od: Record<string, unknown>) => (od.json === undefined ? undefined : { patch: { generatedJson: od.json, generatedEdl: undefined }, result: JSON.stringify(od.json) }),
  }
  async function run(outputData: Record<string, unknown>) {
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: outputData })
    mockNodes.push({ id: "n1", data: { generatedJson: { stale: true }, generatedEdl: { stale: true } } })
    const promise = pollJobWithNodeUpdate("n1", vi.fn().mockResolvedValue({ jobId: "j1" }), [], "Fixture Map", makeCtx(), undefined, undefined, { jsonLanding: landing })
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    return promise
  }

  it("clears the landing's fields at the start, writes its patch on completion and resolves its result — no media key needed", async () => {
    await expect(run({ json: { a: 1 } })).resolves.toBe('{"a":1}')
    expect(mockUpdateNodeData.mock.calls[0]![1]).toMatchObject({ executionStatus: "running", generatedJson: undefined, generatedEdl: undefined })
    expect(mockNodes[0]!.data).toMatchObject({ executionStatus: "completed", generatedJson: { a: 1 }, currentJobId: undefined })
    expect(mockNodes[0]!.data.generatedEdl).toBeUndefined()
    expect(mockNodes[0]!.data).not.toHaveProperty("generatedResults")
  })

  it("a job that wrote no result fails the node", async () => {
    await expect(run({ videoUrl: "https://cdn.example.com/x.mp4" })).rejects.toThrow("The job returned no result")
    expect(mockNodes[0]!.data).toMatchObject({ executionStatus: "failed", errorMessage: "The job returned no result" })
  })
})

describe("pollJobWithNodeUpdate — media-typed completion (outputKey list)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(outputData: Record<string, unknown>) {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: outputData })
    mockNodes.push({ id: "n1", data: { generatedResults: [], generatedVideoUrl: "https://cdn.example.com/stale.mp4" } })
    const promise = pollJobWithNodeUpdate(
      "n1", apiCall, ["generatedVideoUrl", "generatedAudioUrl"], "Voice Changer Pro", makeCtx(),
    )
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    return promise
  }

  it("resets EVERY listed key on start (no stale video result survives into an audio run)", async () => {
    await run({ audioUrl: "https://cdn.example.com/out.mp3" })
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "running",
      generatedVideoUrl: undefined,
      generatedAudioUrl: undefined,
    }))
  })

  it("writes the FIRST key the job actually produced — a video-wired run that delivered audio lands on generatedAudioUrl", async () => {
    const url = await run({ audioUrl: "https://cdn.example.com/out.mp3" })
    expect(url).toBe("https://cdn.example.com/out.mp3")
    const completed = mockUpdateNodeData.mock.calls
      .map((c) => c[1])
      .find((p) => p.executionStatus === "completed")
    expect(completed).toBeDefined()
    expect(completed!.generatedAudioUrl).toBe("https://cdn.example.com/out.mp3")
    expect("generatedVideoUrl" in completed!).toBe(false)
    expect(mockToastSuccess).toHaveBeenCalledWith("Voice Changer Pro complete")
  })

  it("prefers the earlier key when the job produced both", async () => {
    const url = await run({ videoUrl: "https://cdn.example.com/out.mp4", audioUrl: "https://cdn.example.com/out.mp3" })
    expect(url).toBe("https://cdn.example.com/out.mp4")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "completed",
      generatedVideoUrl: "https://cdn.example.com/out.mp4",
    }))
  })

  it("still rejects when the job produced none of the listed keys", async () => {
    await expect(run({ imageUrl: "https://cdn.example.com/out.png" })).rejects.toThrow("No output URL returned from job")
  })
})

describe("pollJobWithNodeUpdate — the job-policy hold and block", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("a job parked in pending_review sets jobAwaitingReview and KEEPS polling", async () => {
    // `pending_review` is in-flight, not terminal: the loop must not resolve,
    // reject, or stop — the job completes normally when the review approves it.
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "pending_review" })
    mockNodes.push({ id: "n1", data: {} })

    const ctx = makeCtx()
    let settled = false
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)

    expect(settled).toBe(false)
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", { jobAwaitingReview: true })
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it("approve (pending_review -> completed, no tick in between) clears the flag on the completion patch", async () => {
    // The staleness scar: an approve skips `processing` entirely, so nothing
    // re-enters a branch that would clear the flag. The terminal patch must.
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    let calls = 0
    mockGetJobStatusLean.mockImplementation(async () => {
      calls++
      return calls === 1
        ? { status: "pending_review" }
        : { status: "completed", output_data: { videoUrl: "https://cdn.example.com/vid.mp4" } }
    })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    const completed = mockUpdateNodeData.mock.calls
      .map((c) => c[1])
      .find((patch) => patch.executionStatus === "completed")
    expect(completed).toBeDefined()
    expect("jobAwaitingReview" in completed!).toBe(true)
    expect(completed!.jobAwaitingReview).toBeUndefined()
  })

  it("reject (pending_review -> failed) clears the flag and carries the policy hint", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "failed",
      error_message: "Blocked by content policy",
      error_hint: { kind: "policy-block", policyId: "example-policy", reason: "Blocked by content policy", hookPoint: "result" },
    })
    mockNodes.push({ id: "n1", data: {} })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(promise).rejects.toThrow("Blocked by content policy")

    const failed = mockUpdateNodeData.mock.calls
      .map((c) => c[1])
      .find((patch) => patch.executionStatus === "failed")
    expect(failed).toBeDefined()
    expect(failed!.errorHint).toEqual({ kind: "policy-block", policyId: "example-policy", reason: "Blocked by content policy", hookPoint: "result" })
    expect("jobAwaitingReview" in failed!).toBe(true)
    expect(failed!.jobAwaitingReview).toBeUndefined()
  })

  it("the REQUEST gate's 422 synthesizes the same policy-block hint (no job row exists)", async () => {
    // A request-gate block never creates a job, so there is no row and no
    // `jobs.error_hint`. Without this the user got a red "Failed to start"
    // toast and an empty card with nothing to read.
    const apiCall = vi.fn().mockRejectedValue(
      Object.assign(new Error("Requests for public figures are not allowed."), { code: "job_blocked" }),
    )
    mockNodes.push({ id: "n1", data: {} })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await expect(promise).rejects.toThrow("Requests for public figures are not allowed.")

    const failed = mockUpdateNodeData.mock.calls
      .map((c) => c[1])
      .find((patch) => patch.executionStatus === "failed")
    expect(failed).toBeDefined()
    expect(failed!.errorHint).toEqual({
      kind: "policy-block",
      policyId: "",
      reason: "Requests for public figures are not allowed.",
      hookPoint: "request",
    })
    // A block is a WARNING, not a crash — and never the generic red error.
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockToastWarning).toHaveBeenCalledWith("Video was blocked by content policy")
  })

  it("a non-policy start failure is untouched by the block branch", async () => {
    const apiCall = vi.fn().mockRejectedValue(new Error("boom"))
    mockNodes.push({ id: "n1", data: {} })

    const ctx = makeCtx()
    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", ctx)
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await expect(promise).rejects.toThrow("boom")

    const failed = mockUpdateNodeData.mock.calls
      .map((c) => c[1])
      .find((patch) => patch.executionStatus === "failed")
    expect(failed!.errorHint).toBeUndefined()
    expect(mockToastError).toHaveBeenCalled()
  })
})

// ===========================================================================
// Run-start reset: a previous run's failure must not be painted over this one
//
// `updateNodeData` is a SHALLOW merge, so any key the run-start patch omits
// survives from the last run. With the policy overlay in play that is not
// cosmetic: a stale `errorHint.kind === "policy-block"` makes
// <NodePolicyOverlay> paint an opaque "Blocked by content policy: <run 1's
// reason>" panel over run 2's real, unrelated failure — and the node cards
// suppress their own failed block in favour of an empty amber spacer, so the
// actual error is nowhere on screen.
// ===========================================================================

describe("pollJobWithNodeUpdate — stale failure state across runs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const STALE = {
    executionStatus: "failed",
    errorMessage: "Run 1 was blocked: public figure",
    errorHint: { kind: "policy-block", policyId: "p1", reason: "Run 1 was blocked: public figure", hookPoint: "request" },
  }

  it("a stale policy-block hint does not survive into the next run's START-FAILURE", async () => {
    const apiCall = vi.fn().mockRejectedValue(new Error("Insufficient credits"))
    mockNodes.push({ id: "n1", data: { ...STALE } })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await expect(promise).rejects.toThrow("Insufficient credits")

    // Assert on the NODE, not the patch: the bug is what the shallow merge
    // LEAVES BEHIND, which a patch-shaped assertion cannot see.
    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.errorHint).toBeUndefined()
    expect(data.errorMessage).not.toBe("Run 1 was blocked: public figure")
  })

  it("a stale policy-block hint does not survive into the next run's GIVE-UP failure", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    // Only a job the server says is gone ends the watch (poll-connection.ts).
    mockGetJobStatusLean.mockRejectedValue(Object.assign(new Error("Job not found"), { status: 404 }))
    mockNodes.push({ id: "n1", data: { ...STALE } })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(promise).rejects.toThrow("Job not found")

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.errorHint).toBeUndefined()
    expect(data.errorMessage).not.toBe("Run 1 was blocked: public figure")
  })

  it("the run-start patch itself clears both error fields", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "processing", progress: 10 })
    mockNodes.push({ id: "n1", data: { ...STALE } })

    void pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    await vi.advanceTimersByTimeAsync(100)

    const start = mockUpdateNodeData.mock.calls.map((c) => c[1]).find((patch) => patch.executionStatus === "running")
    expect(start).toBeDefined()
    expect("errorHint" in start!).toBe(true)
    expect(start!.errorHint).toBeUndefined()
    expect("errorMessage" in start!).toBe(true)
    expect(start!.errorMessage).toBeUndefined()
  })
})

// ===========================================================================
// Losing the status endpoint is not a failed generation (prod 2026-09-27: a
// GPT Image job completed and was billed while its node showed "Failed" with
// no message; a reload recovered the image).
// ===========================================================================

describe("pollJobWithNodeUpdate — a lost connection is not a failed job", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("keeps the job through a run of failed status checks and lands its result", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    const offline = new TypeError("Failed to fetch")
    mockGetJobStatusLean
      .mockResolvedValueOnce({ status: "processing", progress: 10 })
      // More consecutive failures than the give-up threshold (3 in this file).
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline)
      .mockResolvedValue({ status: "completed", output_data: { imageUrl: "https://cdn.example.com/late.png" } })
    mockNodes.push({ id: "n1", data: { generatedResults: [] } })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(5 * 60_000)

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedImageUrl).toBe("https://cdn.example.com/late.png")
    await expect(promise).resolves.toBe("https://cdn.example.com/late.png")
  })

  it("shows the node reconnecting past the threshold, and clears it on the next check that gets through", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    const offline = new TypeError("Failed to fetch")
    mockGetJobStatusLean
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline)
      .mockResolvedValue({ status: "processing", progress: 40 })
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(3 * 2000)

    const node = () => mockNodes.find((n) => n.id === "n1")!.data
    expect(node().executionStatus).toBe("running")
    expect(node().currentJobId).toBe("j1")
    expect(node().jobConnectionLost).toBe(true)
    expect(mockToastError).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(2000)
    expect(node().jobConnectionLost).toBeUndefined()
    expect(node().executionStatus).toBe("running")
  })

  it("a job the server says is gone still ends the run, and the node says why", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockRejectedValue(Object.assign(new Error("Job not found"), { status: 404 }))
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedImageUrl", "Image", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(3 * 2000)
    await expect(promise).rejects.toThrow("Job not found")

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.executionStatus).toBe("failed")
    expect(data.errorMessage).toMatch(/can't be found/)
    expect(data.currentJobId).toBeUndefined()
  })
})

// ===========================================================================
// pollImageRefineToNode — the reference-board / region-edit refine lane
//
// It owns a real canvas node (reference-board-node.tsx re-roll + global/masked
// edit, refine-regions-section.tsx region edit) and its jobs are hold-eligible
// (single-node, finalize funnel), so it must behave like every other node lane:
// the hold overlay, the policy-block hint on a 422, and the row's own hint on a
// reject.
// ===========================================================================

describe("pollImageRefineToNode — the job-policy hold and block", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("a HELD refine job paints the awaiting-review overlay instead of a bare spinner", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "pending_review", progress: 90 })
    mockNodes.push({ id: "n1", data: {} })

    void pollImageRefineToNode("n1", apiCall, "Refine")
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.jobAwaitingReview).toBe(true)
    // A hold is IN FLIGHT — the loop keeps polling and the node stays live.
    expect(data.executionStatus).toBe("running")
  })

  it("the run-start patch clears a previous run's held flag and stale hint", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "processing", progress: 5 })
    mockNodes.push({
      id: "n1",
      data: { jobAwaitingReview: true, errorHint: { kind: "policy-block", policyId: "p1", reason: "old", hookPoint: "result" } },
    })

    void pollImageRefineToNode("n1", apiCall, "Refine")
    await vi.advanceTimersByTimeAsync(100)

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.jobAwaitingReview).toBeUndefined()
    expect(data.errorHint).toBeUndefined()
  })

  it("a REJECTED hold carries the row's policy hint onto the node and clears the flag", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "failed",
      error_message: "Blocked by content policy",
      error_hint: { kind: "policy-block", policyId: "example-policy", reason: "Blocked by content policy", hookPoint: "result" },
    })
    mockNodes.push({ id: "n1", data: { jobAwaitingReview: true } })

    const promise = pollImageRefineToNode("n1", apiCall, "Refine")
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(promise).rejects.toThrow("Blocked by content policy")

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.errorHint).toEqual({ kind: "policy-block", policyId: "example-policy", reason: "Blocked by content policy", hookPoint: "result" })
    expect(data.jobAwaitingReview).toBeUndefined()
  })

  it("a REQUEST-gate 422 synthesizes the policy hint and warns (not a red system error)", async () => {
    const apiCall = vi.fn().mockRejectedValue(
      Object.assign(new Error("Requests for public figures are not allowed."), { code: "job_blocked" }),
    )
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollImageRefineToNode("n1", apiCall, "Refine")
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await expect(promise).rejects.toThrow("Requests for public figures are not allowed.")

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.errorHint).toEqual({
      kind: "policy-block",
      policyId: "",
      reason: "Requests for public figures are not allowed.",
      hookPoint: "request",
    })
    expect(data.errorMessage).toBe("Requests for public figures are not allowed.")
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockToastWarning).toHaveBeenCalledWith("Refine was blocked by content policy")
  })

  it("an ordinary start failure still reads as an error, with its message on the card", async () => {
    const apiCall = vi.fn().mockRejectedValue(new Error("boom"))
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollImageRefineToNode("n1", apiCall, "Refine")
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await expect(promise).rejects.toThrow("boom")

    const data = mockNodes.find((n) => n.id === "n1")!.data
    expect(data.errorHint).toBeUndefined()
    expect(data.errorMessage).toBe("boom")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("a refined result keeps the job's task (to refine it again), under either of its output names", async () => {
    for (const output_data of [
      { imageUrl: "https://r2.test/edited.png", kieTaskId: "task-edit" },
      { imageUrl: "https://r2.test/edited.png", providerTaskId: "task-edit" },
    ]) {
      mockNodes.length = 0
      mockNodes.push({ id: "n1", data: { generatedResults: [] } })
      mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data })
      const promise = pollImageRefineToNode("n1", vi.fn().mockResolvedValue({ jobId: "j-edit" }), "Refine")
      await vi.advanceTimersByTimeAsync(100)
      await vi.advanceTimersByTimeAsync(2000)
      await expect(promise).resolves.toBe("https://r2.test/edited.png")

      const data = mockNodes.find((n) => n.id === "n1")!.data
      expect(data.kieTaskId, JSON.stringify(output_data)).toBe("task-edit")
      expect((data.generatedResults as Array<Record<string, unknown>>)[0]).toMatchObject({ url: "https://r2.test/edited.png", kieTaskId: "task-edit" })
      expect(data).not.toHaveProperty("providerTaskId")
    }
  })
})

// A failed job's sentence and the provider's own words about it travel together: onto the node
// the poll writes, and on the error the poll ends with, so whoever catches it can write both.
describe("a failed job's sentence travels with the provider's words", () => {
  const SENTENCE = "The model declined one of your pictures."
  const WORDS = "Request blocked: The uploaded image may contain protected or restricted IP content."
  const HINT = { kind: "policy-block", policyId: "example-policy", reason: "Blocked by content policy", hookPoint: "result" }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const failedPatch = () =>
    mockUpdateNodeData.mock.calls.map((c) => c[1]).find((patch) => patch.executionStatus === "failed")
  const ownKey = (value: unknown, key: string) => Object.prototype.hasOwnProperty.call(value, key)

  it("pollJobWithNodeUpdate: the node's failure names the job's words, and its error carries them with the hint", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: SENTENCE, error_detail: WORDS, error_hint: HINT })
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toMatchObject({ message: SENTENCE, errorDetail: WORDS, errorHint: HINT })
    expect(failedPatch()).toMatchObject({ errorMessage: SENTENCE, errorDetail: WORDS })
  })

  it("pollJobWithNodeUpdate: a job with no words names the key empty on the node, and its error has none", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: "Render error", error_detail: null })
    mockNodes.push({ id: "n1", data: { executionStatus: "failed", errorMessage: SENTENCE, errorDetail: WORDS } })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", makeCtx())
    const settled = promise.then(() => undefined, (e: unknown) => e)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    const err = await settled

    expect((err as Error).message).toBe("Render error")
    expect(ownKey(err, "errorDetail")).toBe(false)
    const patch = failedPatch()!
    expect(ownKey(patch, "errorDetail")).toBe(true)
    expect(patch.errorDetail).toBeUndefined()
    expect(mockNodes[0]!.data.errorDetail).toBeUndefined()
  })

  it("pollImageRefineToNode: the node's failure names the job's words, and its error carries them", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: SENTENCE, error_detail: WORDS, error_hint: HINT })
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollImageRefineToNode("n1", apiCall, "Refine")
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toMatchObject({ message: SENTENCE, errorDetail: WORDS, errorHint: HINT })
    expect(failedPatch()).toMatchObject({ errorMessage: SENTENCE, errorDetail: WORDS })
  })

  it("pollJobToCompletion: the error it ends with carries the words and the hint", async () => {
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: SENTENCE, error_detail: WORDS, error_hint: HINT })

    const promise = pollJobToCompletion("job-1", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toMatchObject({ message: SENTENCE, errorDetail: WORDS, errorHint: HINT })
  })

  it("pollJobWithNodeUpdate: a failure found by the last check, after the job went quiet, lands as that failure", async () => {
    const apiCall = vi.fn().mockResolvedValue({ jobId: "j1" })
    const gone = Object.assign(new Error("Job not found"), { status: 404 })
    mockGetJobStatusLean
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockResolvedValueOnce({ status: "failed", error_message: SENTENCE, error_detail: WORDS, error_hint: HINT })
    mockNodes.push({ id: "n1", data: {} })

    const promise = pollJobWithNodeUpdate("n1", apiCall, "generatedVideoUrl", "Video", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(100)
    for (let k = 0; k < 3; k++) await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toMatchObject({ message: SENTENCE, errorDetail: WORDS, errorHint: HINT })
    expect(failedPatch()).toMatchObject({ errorMessage: SENTENCE, errorDetail: WORDS, errorHint: HINT })
  })

  it("pollJobToCompletion: a failure found by the last check after the job went quiet carries them too", async () => {
    const gone = Object.assign(new Error("Job not found"), { status: 404 })
    mockGetJobStatusLean
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockResolvedValueOnce({ status: "failed", error_message: SENTENCE, error_detail: WORDS, error_hint: HINT })

    const promise = pollJobToCompletion("job-1", makeCtx())
    promise.catch(() => {})
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)

    await expect(promise).rejects.toMatchObject({ message: SENTENCE, errorDetail: WORDS, errorHint: HINT })
  })
})

describe("a job a deployment's wallet declined a step of (its credits hint)", () => {
  const SENTENCE = "The shared wallet could not authorize this generation."
  const OFFERING = { kind: "credits", code: "external_wallet_denied", reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const failedPatch = () => mockUpdateNodeData.mock.calls.map((c) => c[1]).find((patch) => patch.executionStatus === "failed")
  const failureToast = () => mockToastError.mock.calls.find((c) => c[0] === tx("nodeRun.failed", { label: localizeJobLabel("Video") }))

  const polls = [
    ["pollJobWithNodeUpdate", () => pollJobWithNodeUpdate("n1", vi.fn().mockResolvedValue({ jobId: "j1" }), "generatedVideoUrl", "Video", makeCtx())],
    ["pollImageRefineToNode", () => pollImageRefineToNode("n1", vi.fn().mockResolvedValue({ jobId: "j1" }), "Video")],
  ] as const

  async function failWith(start: () => Promise<string>, job: Record<string, unknown>): Promise<unknown> {
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: SENTENCE, ...job })
    mockNodes.push({ id: "n1", data: {} })
    const settled = start().then(() => undefined, (e: unknown) => e)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    return settled
  }

  it.each(polls)("%s: the node keeps the job's sentence and holds what the wallet said for its strip, the toast says the reason after that sentence and offers its step, the error keeps the hint", async (_name, start) => {
    const err = await failWith(start, { error_hint: OFFERING })
    const reason = tx("apiErr.reason.walletDailyCap")
    expect(err).toMatchObject({ message: SENTENCE, errorHint: OFFERING })
    expect(failedPatch()).toMatchObject({ errorMessage: SENTENCE, errorHint: OFFERING, walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" } })
    const [, options] = failureToast() as [string, { description?: string; action?: { label: string } }]
    expect(options.description).toBe(`${SENTENCE} ${reason}`)
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it.each(polls)("%s: a decline that says nothing reads and toasts exactly as before", async (_name, start) => {
    const bare = { kind: "credits", code: "external_wallet_denied" }
    const err = await failWith(start, { error_hint: bare })
    expect(err).toMatchObject({ message: SENTENCE, errorHint: bare })
    expect(failedPatch()).toMatchObject({ errorMessage: SENTENCE })
    expect(failedPatch()).not.toHaveProperty("walletRefusal")
    expect(failureToast()).toEqual([tx("nodeRun.failed", { label: localizeJobLabel("Video") }), { description: SENTENCE }])
  })

  // A start the API refused (throwApiError: the message of a decline that says nothing, the refusal beside it).
  const refusedStart = (walletRefusal?: Record<string, string>) =>
    Object.assign(new Error(SENTENCE), { code: "external_wallet_denied" }, walletRefusal ? { walletRefusal } : {})

  async function startRefusedWith(err: Error): Promise<void> {
    mockNodes.push({ id: "n1", data: {} })
    const settled = pollJobWithNodeUpdate("n1", vi.fn().mockRejectedValue(err), "generatedVideoUrl", "Video", makeCtx()).then(() => undefined, () => undefined)
    await vi.advanceTimersByTimeAsync(100)
    await settled
  }

  it("a start it declined saying why: the node is written as for a decline that says nothing, plus what the wallet said, and the toast says the reason after its sentence", async () => {
    await startRefusedWith(refusedStart())
    const bare = failedPatch()
    const bareToast = mockToastError.mock.calls[0]
    vi.clearAllMocks()
    await startRefusedWith(refusedStart({ reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" }))
    const { walletRefusal, ...rest } = failedPatch() as Record<string, unknown>
    expect(rest).toEqual(bare)
    expect(walletRefusal).toEqual({ reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" })
    expect(bare).not.toHaveProperty("errorMessage")
    const [title, options] = mockToastError.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(title).toBe(bareToast![0])
    expect(bareToast![1]).toEqual({ description: SENTENCE })
    expect(options.description).toBe(`${SENTENCE} ${tx("apiErr.reason.walletNotInPlan")}`)
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })
})
