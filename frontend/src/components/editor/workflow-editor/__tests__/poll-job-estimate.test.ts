import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * The progress bar of a single-node run follows an estimate of how long the
 * run takes, asked from the server's timing history. The history is keyed by
 * the node's model, else its type; asking under the node's label found
 * nothing, so the server answered its shortest default (8 s) and an AI Avatar
 * video sat at 99% for minutes.
 */

const mockGetJobStatusLean = vi.fn()
const mockGetExecutionEstimate = vi.fn()
const mockNodes: Array<{ id: string; type?: string; data: Record<string, unknown> }> = []
const mockUpdateNodeData = vi.fn((id: string, patch: Record<string, unknown>) => {
  const node = mockNodes.find((n) => n.id === id)
  if (node) node.data = { ...node.data, ...patch }
})

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({ updateNodeData: mockUpdateNodeData, nodes: mockNodes, edges: [] }),
  },
}))

vi.mock("@/lib/api", () => ({
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
  getExecutionEstimate: (...args: unknown[]) => mockGetExecutionEstimate(...args),
  cancelJob: vi.fn().mockResolvedValue({ success: true, cancelled: 1 }),
}))

vi.mock("../types", () => ({
  WorkflowStaleError: class WorkflowStaleError extends Error {},
  MAX_CONSECUTIVE_POLL_FAILURES: 3,
  checkStorageError: () => false,
  updateProgressIfChanged: (nodeId: string, progress: number, updateFn: (id: string, data: Record<string, unknown>) => void) => {
    updateFn(nodeId, { currentJobProgress: progress })
  },
  updateRecoveringIfChanged: () => {},
  updateAwaitingReviewIfChanged: () => {},
}))

import { pollJobWithNodeUpdate } from "../poll-job"
import type { ExecutionContext } from "../types"

/** What the server answers: the history it holds, else its shortest default. */
const HISTORY_MS: Record<string, number> = { "ai-avatar": 209_000 }
const SERVER_DEFAULT_MS = 8_000

function makeCtx(): ExecutionContext {
  const ctx: Partial<ExecutionContext> = {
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
  }
  return ctx as ExecutionContext
}

function lastProgress(nodeId: string): number | undefined {
  const writes = mockUpdateNodeData.mock.calls
    .filter(([id, patch]) => id === nodeId && typeof patch.currentJobProgress === "number")
    .map(([, patch]) => patch.currentJobProgress as number)
  return writes.at(-1)
}

describe("pollJobWithNodeUpdate: the run-time estimate behind the progress bar", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes.length = 0
    mockGetExecutionEstimate.mockImplementation(async (model: string) =>
      model in HISTORY_MS
        ? { estimatedMs: HISTORY_MS[model], confidence: "model", sampleCount: 181 }
        : { estimatedMs: SERVER_DEFAULT_MS, confidence: "default", sampleCount: 0 },
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("asks under the node's type, not its label, when the node names no model", async () => {
    mockNodes.push({ id: "av", type: "ai-avatar", data: { label: "AI Avatar", aspectRatio: "16:9", resolution: "720p" } })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn.example.com/v.mp4" } })

    const run = pollJobWithNodeUpdate("av", async () => ({ jobId: "job-1" }), "generatedVideoUrl", "AI Avatar", makeCtx())
    await vi.advanceTimersByTimeAsync(2000)
    await run

    expect(mockGetExecutionEstimate).toHaveBeenCalledWith("ai-avatar", "16:9", "720p", undefined)
  })

  it("asks under the node's provider when it has one", async () => {
    mockNodes.push({ id: "v", type: "image-to-video", data: { label: "Image to Video", provider: "kling-3.0", duration: 5 } })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn.example.com/v.mp4" } })

    const run = pollJobWithNodeUpdate("v", async () => ({ jobId: "job-2" }), "generatedVideoUrl", "Image to Video", makeCtx())
    await vi.advanceTimersByTimeAsync(2000)
    await run

    expect(mockGetExecutionEstimate).toHaveBeenCalledWith("kling-3.0", undefined, undefined, 5)
  })

  it("keeps an AI Avatar video's bar well short of 99% ten seconds in", async () => {
    mockNodes.push({ id: "av", type: "ai-avatar", data: { label: "AI Avatar" } })
    mockGetJobStatusLean.mockResolvedValue({ status: "processing", progress: 5 })

    const run = pollJobWithNodeUpdate("av", async () => ({ jobId: "job-3" }), "generatedVideoUrl", "AI Avatar", makeCtx())
    await vi.advanceTimersByTimeAsync(10_000)

    expect(lastProgress("av")).toBeLessThan(50)

    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn.example.com/v.mp4" } })
    await vi.advanceTimersByTimeAsync(2000)
    await expect(run).resolves.toBe("https://cdn.example.com/v.mp4")
  })
})
