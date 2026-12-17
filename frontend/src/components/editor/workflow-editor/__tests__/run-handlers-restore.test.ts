import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mock variables (declared before vi.mock calls)
// ---------------------------------------------------------------------------

const mockUpdateNodeData = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastInfo = vi.fn()
const mockGetJobStatus = vi.fn()
let mockNodes: Array<{
  id: string
  type?: string
  data: Record<string, unknown>
}> = []
let mockEdges: unknown[] = []

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
    // The server-run stream warns once when it loses the connection.
    warning: vi.fn(),
  },
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({
      nodes: mockNodes,
      edges: mockEdges,
      updateNodeData: mockUpdateNodeData,
    }),
  },
}))

vi.mock("@/lib/api", () => ({
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatus(...args),
  getUserCredits: vi.fn(),
}))

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
  }),
}))

vi.mock("@/lib/edition", () => ({
  hasCredits: () => false,
}))

vi.mock("@/lib/query-client", () => ({
  queryClient: { fetchQuery: vi.fn() },
}))

vi.mock("@/lib/query-keys", () => ({
  queryKeys: {
    credits: { balance: (id: string) => ["credits", "balance", id] },
  },
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  getCachedCredits: vi.fn(),
}))

vi.mock("../types", () => ({
  WorkflowStaleError: class WorkflowStaleError extends Error {
    constructor() {
      super("Workflow changed during execution")
    }
  },
  MAX_CONSECUTIVE_POLL_FAILURES: 5,
  // Twin of updateRecoveringIfChanged: the poll wrapper writes the hold flag
  // through it, so a stubbed ../types must provide it or every tick throws.
  updateAwaitingReviewIfChanged: () => {},
  NODE_CREDIT_COSTS: { "generate-image": 1 } as Record<string, number>,
  isExecutableNode: (n: WorkflowNode) => {
    const EXECUTABLE = new Set([
      "generate-image",
      "image-to-video",
      "generate-video",
      "generate-script",
      "text-to-speech",
    ])
    return EXECUTABLE.has(n.type ?? "")
  },
}))

vi.mock("../execution-graph", () => ({
  buildExecutionLevels: vi.fn().mockReturnValue([]),
  getEffectivelySkippedIds: vi.fn().mockReturnValue(new Set()),
  collapseExpandedClones: vi.fn().mockReturnValue({ nodes: [], edges: [] }),
}))

vi.mock("../node-input-resolver", () => ({
  getListInputForNode: vi.fn().mockReturnValue(null),
  getListFanOutForNode: vi.fn().mockReturnValue(undefined),
}))

vi.mock("../execute-node", () => ({
  executeNode: vi.fn().mockResolvedValue(undefined),
  rejectAllManualEdits: vi.fn(),
}))

vi.mock("../list-execution", () => ({
  executeNodeForList: vi.fn().mockResolvedValue(undefined),
  expandLoopResults: vi.fn(),
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { restorePollingForRunningJobs } from "../run-handlers"
import { videoOverlayCompositionKey, videoOverlaySlotSources } from "@nodaro/shared/video"
import { videoOverlayResultFresh } from "@/lib/video-overlay-composition"
import type { WorkflowNode } from "@/types/nodes"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import { tx } from "@/lib/i18n"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeCtx = executionContext

function makeNode(
  id: string,
  type = "generate-image",
  extras: Record<string, unknown> = {},
) {
  // A node whose job is being restored carries that job's id in currentJobId —
  // this is the invariant the abandon-guard checks (the restored jobId must
  // still match the node's currentJobId, else the run was discarded/replaced).
  // The tests name nodes nN and their running jobs jN, so default accordingly;
  // `extras.currentJobId` can override (e.g. to simulate a discarded run).
  const currentJobId = id.replace(/^n/, "j")
  return {
    id,
    type,
    data: { label: type, currentJobId, ...extras },
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("restorePollingForRunningJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes = []
    mockEdges = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // 1. No running nodes - returns immediately without polling
  it("returns immediately when runningJobs is empty", () => {
    const setIsRunning = vi.fn()
    const ctx = makeCtx()

    restorePollingForRunningJobs([], ctx, setIsRunning)

    expect(setIsRunning).not.toHaveBeenCalled()
    expect(mockGetJobStatus).not.toHaveBeenCalled()
  })

  // 2. Sets isRunning(true) when there are running jobs
  it("calls setIsRunning(true) when there are running jobs", () => {
    mockNodes = [makeNode("n1")]
    const setIsRunning = vi.fn()
    const ctx = makeCtx()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    expect(setIsRunning).toHaveBeenCalledWith(true)
  })

  // 3. Single running node completes with imageUrl
  it("updates node with generatedImageUrl when job completes with imageUrl", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "https://cdn.example.com/img.png" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    // Advance past the 3000ms interval
    await vi.advanceTimersByTimeAsync(3000)

    expect(mockGetJobStatus).toHaveBeenCalledWith("j1")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedImageUrl: "https://cdn.example.com/img.png",
        activeResultIndex: 0,
        currentJobId: undefined,
        currentJobProgress: undefined,
      }),
    )
    expect(ctx.untrackInterval).toHaveBeenCalled()
    expect(mockToastSuccess).toHaveBeenCalledWith("Background job completed")
  })

  // 3b. A scrape that finishes after a reload. It ran through the generic media
  // branch, found no URL, and completed its node EMPTY with a blank-url result.
  it("paints a restored web-scrape through the live run's own patch", async () => {
    mockNodes = [makeNode("n1", "web-scrape", { generatedJson: { pages: [{ url: "old" }] } })]
    const crawl = { pages: [{ url: "https://owalalife.com/" }, { url: "https://owalalife.com/collections/all" }] }
    mockGetJobStatus.mockResolvedValue({ status: "completed", output_data: { json: crawl } })

    const ctx = makeCtx()
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "web-scrape" }], ctx, vi.fn())
    await vi.advanceTimersByTimeAsync(3000)

    const patch = mockUpdateNodeData.mock.calls.find((c) => c[0] === "n1" && (c[1] as Record<string, unknown>).lastRunOutcome)?.[1]
    expect(patch).toMatchObject({
      executionStatus: "completed",
      lastRunOutcome: "success",
      lastRunCount: 2,
      generatedJson: crawl,
      lastAppliedJobId: "j1",
      currentJobId: undefined,
    })
    // Not the media shape: a scrape card renders generatedJson only.
    expect(patch).not.toHaveProperty("generatedResults")
    expect(mockToastSuccess).toHaveBeenCalledWith("Background job completed")
  })

  it("records a restored scrape FAILURE on the card, not just in a toast", async () => {
    mockNodes = [makeNode("n1", "instagram-scrape", { lastRunOutcome: "success", generatedJson: [{ caption: "kept" }] })]
    mockGetJobStatus.mockResolvedValue({ status: "failed", error_message: "Actor run timed out" })

    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "instagram-scrape" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)

    const patch = mockUpdateNodeData.mock.calls.find((c) => c[0] === "n1" && (c[1] as Record<string, unknown>).errorMessage)?.[1]
    // The card derives its state from lastRunOutcome — executionStatus alone is
    // transient and stripped on the next save.
    expect(patch).toMatchObject({ executionStatus: "failed", lastRunOutcome: "failed", errorMessage: "Actor run timed out" })
    // #765: a failure never touches the last good payload.
    expect(patch).not.toHaveProperty("generatedJson")
  })

  // 4. Single running node completes with videoUrl
  it("updates node with generatedVideoUrl when job completes with videoUrl", async () => {
    mockNodes = [makeNode("n1", "image-to-video", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "image-to-video" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "https://cdn.example.com/vid.mp4",
      }),
    )
  })

  // 4b. Same as 4, but with generate-video (unified video node)
  it("updates generate-video node with generatedVideoUrl when job completes with videoUrl", async () => {
    mockNodes = [makeNode("n1", "generate-video", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn.example.com/gv.mp4" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-video" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "https://cdn.example.com/gv.mp4",
      }),
    )
  })

  // 5. Single running node completes with audioUrl
  it("updates node with generatedAudioUrl when job completes with audioUrl", async () => {
    mockNodes = [makeNode("n1", "text-to-speech", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { audioUrl: "https://cdn.example.com/audio.mp3" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "text-to-speech" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedAudioUrl: "https://cdn.example.com/audio.mp3",
      }),
    )
  })

  // 6. Job completes with script output
  it("updates node with generatedScript when job completes with script", async () => {
    mockNodes = [makeNode("n1", "generate-script", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { script: "Once upon a time..." },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-script" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedScript: "Once upon a time...",
      }),
    )
  })

  // 7. Job fails - updates node status to failed with error message
  it("updates node to failed status when job fails", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockResolvedValue({
      status: "failed",
      error_message: "Provider timeout",
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      executionStatus: "failed",
      errorMessage: "Provider timeout",
      currentJobId: undefined,
      currentJobProgress: undefined,
    })
    expect(ctx.untrackInterval).toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledWith("Job failed", {
      description: "Provider timeout",
    })
  })

  // 8. Job fails with no error_message - defaults to "Unknown error"
  it("uses 'Unknown error' when job fails without error_message", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockResolvedValue({
      status: "failed",
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      executionStatus: "failed",
      errorMessage: "Unknown error",
      currentJobId: undefined,
      currentJobProgress: undefined,
    })
  })

  // 9. Job cancelled - resets node to idle
  it("resets node to idle when job is cancelled", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockResolvedValue({
      status: "cancelled",
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      executionStatus: "idle",
      currentJobId: undefined,
      currentJobProgress: undefined,
    })
    expect(ctx.untrackInterval).toHaveBeenCalled()
  })

  // 10. Poll failure counter - after 5 consecutive failures, stops and marks error
  it("marks node as failed, with a message, after 5 answers that the job is gone", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockRejectedValue(Object.assign(new Error("Job not found"), { status: 404 }))

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    // Advance through 5 poll intervals (5 * 3000ms)
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(3000)
    }

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "failed",
      errorMessage: expect.stringMatching(/can't be found/),
      currentJobId: undefined,
      currentJobProgress: undefined,
    }))
    expect(ctx.untrackInterval).toHaveBeenCalled()
  })

  it("a lost connection never fails the node: the poll keeps going and lands the result", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    let callCount = 0
    mockGetJobStatus.mockImplementation(async () => {
      callCount++
      if (callCount <= 12) throw new TypeError("Failed to fetch")
      return { status: "completed", output_data: { imageUrl: "https://cdn.example.com/late.png" } }
    })

    const ctx = makeCtx()
    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      vi.fn(),
    )

    for (let i = 0; i < 12; i++) await vi.advanceTimersByTimeAsync(3000)
    const failedPatches = mockUpdateNodeData.mock.calls.filter(([, patch]) => patch.executionStatus === "failed")
    expect(failedPatches).toEqual([])
    expect(ctx.untrackInterval).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(3000)
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({
      executionStatus: "completed",
      generatedImageUrl: "https://cdn.example.com/late.png",
    }))
  })

  // 11. Poll failures reset on successful poll
  it("resets failure counter on successful poll", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    let callCount = 0
    mockGetJobStatus.mockImplementation(async () => {
      callCount++
      // Fail 4 times, then succeed with processing, then fail 4 more, then complete
      if (callCount <= 4) throw new Error("Network error")
      if (callCount === 5) return { status: "processing", progress: 50 }
      if (callCount <= 9) throw new Error("Network error")
      return {
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
      }
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    // Advance through 10 poll intervals
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(3000)
    }

    // Should not have been marked as failed because failures reset at call 5
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedImageUrl: "https://cdn.example.com/img.png",
      }),
    )
  })

  // 12. Multiple running nodes - polls all concurrently
  it("polls multiple running jobs concurrently", async () => {
    mockNodes = [
      makeNode("n1", "generate-image", { generatedResults: [] }),
      makeNode("n2", "image-to-video", { generatedResults: [] }),
    ]

    mockGetJobStatus.mockImplementation(async (jobId: string) => {
      if (jobId === "j1") {
        return {
          status: "completed",
          output_data: { imageUrl: "https://cdn.example.com/img.png" },
        }
      }
      return {
        status: "completed",
        output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
      }
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [
        { nodeId: "n1", jobId: "j1", nodeType: "generate-image" },
        { nodeId: "n2", jobId: "j2", nodeType: "image-to-video" },
      ],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockGetJobStatus).toHaveBeenCalledWith("j1")
    expect(mockGetJobStatus).toHaveBeenCalledWith("j2")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedImageUrl: "https://cdn.example.com/img.png",
      }),
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n2",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "https://cdn.example.com/vid.mp4",
      }),
    )
  })

  // 13. Progress updates during polling
  it("updates progress when job reports progress", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    let callCount = 0
    mockGetJobStatus.mockImplementation(async () => {
      callCount++
      if (callCount === 1) return { status: "processing", progress: 40 }
      return {
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
      }
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    // First poll - processing with progress
    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      currentJobProgress: 40,
    })

    // Second poll - completed
    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
      }),
    )
  })

  // 14. Workflow stale stops polling
  it("stops polling when workflow becomes stale", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockResolvedValue({ status: "processing", progress: 50 })

    const ctx = makeCtx({ isWorkflowStale: () => true })
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockGetJobStatus).not.toHaveBeenCalled()
    expect(ctx.untrackInterval).toHaveBeenCalled()
  })

  // 15. Node removed from store stops polling
  it("stops polling when node is no longer in the store", async () => {
    // Start with node present, but it will not be found by getState
    mockNodes = []
    mockGetJobStatus.mockResolvedValue({ status: "processing", progress: 50 })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    // Should have checked for node but stopped since not found
    expect(ctx.untrackInterval).toHaveBeenCalled()
    expect(mockGetJobStatus).not.toHaveBeenCalled()
  })

  // 16. trackInterval is called for each running job
  it("calls trackInterval for each running job", () => {
    mockNodes = [makeNode("n1"), makeNode("n2")]
    const trackInterval = vi.fn((i) => i)
    const ctx = makeCtx({ trackInterval })
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [
        { nodeId: "n1", jobId: "j1", nodeType: "generate-image" },
        { nodeId: "n2", jobId: "j2", nodeType: "generate-image" },
      ],
      ctx,
      setIsRunning,
    )

    expect(trackInterval).toHaveBeenCalledTimes(2)
  })

  // 17. Character node type uses sourceImageUrl instead of generatedImageUrl
  it("sets sourceImageUrl for character node type with imageUrl output", async () => {
    mockNodes = [makeNode("n1", "character", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "https://cdn.example.com/char.png" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "character" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        sourceImageUrl: "https://cdn.example.com/char.png",
      }),
    )
  })

  // 18. Face node type uses sourceImageUrl
  it("sets sourceImageUrl for face node type with imageUrl output", async () => {
    mockNodes = [makeNode("n1", "face", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "https://cdn.example.com/face.png" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "face" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        sourceImageUrl: "https://cdn.example.com/face.png",
      }),
    )
    // Should NOT have generatedImageUrl
    const updateCall = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) =>
        call[0] === "n1" &&
        (call[1] as Record<string, unknown>).executionStatus === "completed",
    )
    expect(updateCall).toBeDefined()
    expect((updateCall![1] as Record<string, unknown>).generatedImageUrl).toBeUndefined()
  })

  // 19. generatedResults are prepended correctly
  it("prepends new result to existing generatedResults", async () => {
    const existingResults = [
      { url: "https://cdn.example.com/old.png", timestamp: "2026-01-01T00:00:00.000Z", jobId: "j0" },
    ]
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: existingResults })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "https://cdn.example.com/new.png" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    const completionCall = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) =>
        call[0] === "n1" &&
        (call[1] as Record<string, unknown>).executionStatus === "completed",
    )
    expect(completionCall).toBeDefined()
    const results = (completionCall![1] as Record<string, unknown>).generatedResults as Array<{
      url: string
      jobId: string
    }>
    expect(results).toHaveLength(2)
    expect(results[0].url).toBe("https://cdn.example.com/new.png")
    expect(results[0].jobId).toBe("j1")
    expect(results[1].url).toBe("https://cdn.example.com/old.png")
  })

  // 20. Completed job with no recognized output sets empty url in result
  it("sets empty url when completed job has no recognized output type", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { someOtherField: "value" },
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    const completionCall = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) =>
        call[0] === "n1" &&
        (call[1] as Record<string, unknown>).executionStatus === "completed",
    )
    expect(completionCall).toBeDefined()
    const results = (completionCall![1] as Record<string, unknown>).generatedResults as Array<{
      url: string
    }>
    expect(results[0].url).toBe("")
    // Should not set generatedImageUrl, generatedVideoUrl, or generatedAudioUrl
    const updates = completionCall![1] as Record<string, unknown>
    expect(updates.generatedImageUrl).toBeUndefined()
    expect(updates.generatedVideoUrl).toBeUndefined()
    expect(updates.generatedAudioUrl).toBeUndefined()
  })

  // 21. Zero progress is not updated (only > 0 triggers update)
  it("does not update progress when progress is 0", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    let callCount = 0
    mockGetJobStatus.mockImplementation(async () => {
      callCount++
      if (callCount === 1) return { status: "processing", progress: 0 }
      return {
        status: "completed",
        output_data: { imageUrl: "url" },
      }
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    await vi.advanceTimersByTimeAsync(3000)

    // Should NOT have called updateNodeData with progress 0
    const progressCalls = mockUpdateNodeData.mock.calls.filter(
      (call: unknown[]) =>
        (call[1] as Record<string, unknown>).currentJobProgress !== undefined,
    )
    expect(progressCalls).toHaveLength(0)
  })

  // 22. Polls at 3000ms intervals
  it("polls at 3000ms intervals", async () => {
    mockNodes = [makeNode("n1", "generate-image", { generatedResults: [] })]
    let callCount = 0
    mockGetJobStatus.mockImplementation(async () => {
      callCount++
      if (callCount < 3) return { status: "processing", progress: callCount * 30 }
      return {
        status: "completed",
        output_data: { imageUrl: "url" },
      }
    })

    const ctx = makeCtx()
    const setIsRunning = vi.fn()

    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      ctx,
      setIsRunning,
    )

    // No poll at time 0
    expect(mockGetJobStatus).not.toHaveBeenCalled()

    // First poll at 3000ms
    await vi.advanceTimersByTimeAsync(3000)
    expect(mockGetJobStatus).toHaveBeenCalledTimes(1)

    // Second poll at 6000ms
    await vi.advanceTimersByTimeAsync(3000)
    expect(mockGetJobStatus).toHaveBeenCalledTimes(2)

    // Third poll at 9000ms -> completes
    await vi.advanceTimersByTimeAsync(3000)
    expect(mockGetJobStatus).toHaveBeenCalledTimes(3)
  })

  // 23. Video-analysis: the restored completion writes the JSON scene breakdown
  // onto generatedJson — NOT a blank-url media result. Without the type branch
  // the generic path completed the node empty (reported 2026-08-03: analysis
  // billed + completed while the poll was dead, node showed nothing).
  // Video Overlay: a job restored after a reload lands its warnings / canvas /
  // length on the node and the result, the same mapping every live lane writes.
  it("puts a restored video-overlay's warnings, canvas and length on the node and the result", async () => {
    const skipped = { layer: 1, slot: 2, code: "skipped", detail: "starts at 9 s, after the video ends (5.00 s)" }
    mockNodes = [makeNode("n1", "video-overlay")]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "https://cdn/o.mp4", warnings: [skipped], width: 1080, height: 1920, durationSec: 5 },
    })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "video-overlay" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)
    const completion = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) => call[0] === "n1" && (call[1] as Record<string, unknown>).executionStatus === "completed",
    )![1] as Record<string, unknown>
    expect(completion).toMatchObject({ generatedVideoUrl: "https://cdn/o.mp4", warnings: [skipped], width: 1080, height: 1920, durationSec: 5 })
    expect((completion.generatedResults as Array<Record<string, unknown>>)[0]).toMatchObject({ jobId: "j1", warnings: [skipped] })
  })

  // Reload during a canvas single-node Run: the REST job's output_data carries
  // the key the canvas sent with the request (the route stores it, the worker
  // echoes it), so the restored result reads fresh under the node's settings.
  it("reload during a single-node Run: the restored result carries the key the canvas sent and reads fresh", async () => {
    const layers = [{ start: 1, end: 3, preset: "card" as const }]
    const canvasKey = videoOverlayCompositionKey({ baseUrl: "https://x/base.mp4", sources: videoOverlaySlotSources(layers, ["https://x/a.png"]), data: { layers } })
    mockNodes = [makeNode("n1", "video-overlay")]
    mockGetJobStatus.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn/r.mp4", resultCompositionKey: canvasKey } })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "video-overlay" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)
    const completion = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) => call[0] === "n1" && (call[1] as Record<string, unknown>).executionStatus === "completed",
    )![1] as Record<string, unknown>
    const [restored] = completion.generatedResults as Array<Record<string, unknown>>
    expect(videoOverlayResultFresh(canvasKey, restored)).toBe(true)
    expect(videoOverlayResultFresh(canvasKey, completion)).toBe(true)
  })

  it("a restored backend-run completion stamps the freshness key on the node and the result", async () => {
    mockNodes = [makeNode("n1", "video-overlay")]
    mockGetJobStatus.mockResolvedValue({ status: "completed", output_data: { videoUrl: "https://cdn/k.mp4", resultCompositionKey: "K1" } })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "video-overlay" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)
    const completion = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) => call[0] === "n1" && (call[1] as Record<string, unknown>).executionStatus === "completed",
    )![1] as Record<string, unknown>
    expect(completion.resultCompositionKey).toBe("K1")
    expect((completion.generatedResults as Array<Record<string, unknown>>)[0]).toMatchObject({ jobId: "j1", resultCompositionKey: "K1" })
  })

  it("writes generatedJson for a restored video-analysis completion", async () => {
    const analysis = {
      meta: { durationSec: 72 },
      slots: [{ slotId: "man-1" }],
      scenes: [{ sceneNumber: 1, startSec: 0, endSec: 2.1 }],
    }
    mockNodes = [makeNode("n1", "video-analysis")]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { json: analysis },
    })

    const ctx = makeCtx()
    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "video-analysis" }],
      ctx,
      vi.fn(),
    )

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      executionStatus: "completed",
      generatedJson: analysis,
      currentJobId: undefined,
      currentJobProgress: undefined,
    })
    // The analysis node renders generatedJson only — no generatedResults entry,
    // and certainly not the generic path's blank-url one.
    const completionCall = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) =>
        call[0] === "n1" &&
        (call[1] as Record<string, unknown>).executionStatus === "completed",
    )
    expect((completionCall![1] as Record<string, unknown>).generatedResults).toBeUndefined()
  })

  // 24. Video-audit: same JSON-result restoration as video-analysis PLUS the
  // fix-and-disclose report (`output_data.report` → `lastAuditReport`). Without
  // the report the recovered node renders its corrected JSON under a blank
  // disclosure strip — the audit's primary reading surface.
  it("writes generatedJson AND lastAuditReport for a restored video-audit completion", async () => {
    const analysis = { meta: { durationSec: 72 }, scenes: [{ sceneNumber: 1, startSec: 0, endSec: 2.1 }] }
    const report = {
      autoAnalysis: true,
      summary: "One label corrected; one scene flagged.",
      findings: [{ kind: "corrected", sceneNumber: 1, field: "label", reason: "not in frame" }],
    }
    mockNodes = [makeNode("n1", "video-audit")]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { json: analysis, report },
    })

    const ctx = makeCtx()
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "video-audit" }], ctx, vi.fn())

    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      executionStatus: "completed",
      generatedJson: analysis,
      lastAuditReport: report,
      currentJobId: undefined,
      currentJobProgress: undefined,
    })
    const completionCall = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) =>
        call[0] === "n1" &&
        (call[1] as Record<string, unknown>).executionStatus === "completed",
    )
    expect((completionCall![1] as Record<string, unknown>).generatedResults).toBeUndefined()
  })

  // A restored analysis job must never grow an audit-only key, even if some
  // future job row carries a stray `report` field.
  it("does not write lastAuditReport onto a restored video-analysis completion", async () => {
    mockNodes = [makeNode("n1", "video-analysis")]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { json: { scenes: [] }, report: { autoAnalysis: false, summary: "x", findings: [] } },
    })

    const ctx = makeCtx()
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "video-analysis" }], ctx, vi.fn())

    await vi.advanceTimersByTimeAsync(3000)

    const completionCall = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) =>
        call[0] === "n1" &&
        (call[1] as Record<string, unknown>).executionStatus === "completed",
    )
    expect((completionCall![1] as Record<string, unknown>).lastAuditReport).toBeUndefined()
  })
  // Apply EDL renders ONE cut. A restored audio render on a node still holding
  // an earlier VIDEO render's URL (rendered as video, then Output switched to
  // audio) must clear it — both engines read the node as video whenever
  // generatedVideoUrl is set (lib/apply-edl-cut.ts).
  it("a restored Apply EDL audio render clears the earlier video render's URL", async () => {
    mockNodes = [makeNode("n1", "apply-edl", {
      output: "audio",
      generatedResults: [{ url: "https://cdn.example.com/take-0.mp4", timestamp: "t0", jobId: "j0" }],
      generatedVideoUrl: "https://cdn.example.com/take-0.mp4",
    })]
    mockGetJobStatus.mockResolvedValue({
      status: "completed",
      output_data: { audioUrl: "https://cdn.example.com/take-1.m4a" },
    })

    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "apply-edl" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)

    const completion = mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) => call[0] === "n1" && (call[1] as Record<string, unknown>).executionStatus === "completed",
    )?.[1] as Record<string, unknown>
    expect(completion.generatedAudioUrl).toBe("https://cdn.example.com/take-1.m4a")
    expect(completion).toHaveProperty("generatedVideoUrl")
    expect(completion.generatedVideoUrl).toBeUndefined()
  })

  // …and its Transcript output moves with the cut: the restored render's own
  // (kept on its take too, so a later pick restores it with no job read), or
  // CLEARED when it was cut with none — never the earlier take's.
  const EARLIER = { version: 1, words: [{ text: "back", startMs: 1310, endMs: 1650 }] }
  const RESTORED = { version: 1, words: [{ text: "back", startMs: 420, endMs: 760 }] }
  const restoreApplyEdl = async (outputData: Record<string, unknown>) => {
    mockNodes = [makeNode("n1", "apply-edl", {
      output: "video",
      generatedResults: [{ url: "https://cdn.example.com/take-0.mp4", timestamp: "t0", jobId: "j0", generatedJson: EARLIER }],
      generatedVideoUrl: "https://cdn.example.com/take-0.mp4",
      generatedJson: EARLIER,
    })]
    mockGetJobStatus.mockResolvedValue({ status: "completed", output_data: outputData })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "apply-edl" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)
    return mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) => call[0] === "n1" && (call[1] as Record<string, unknown>).executionStatus === "completed",
    )?.[1] as Record<string, unknown>
  }

  it("a restored Apply EDL render cut with a transcript makes it the node's Transcript output, and keeps it on its take", async () => {
    const completion = await restoreApplyEdl({ videoUrl: "https://cdn.example.com/take-1.mp4", json: RESTORED })
    expect(completion.generatedJson).toEqual(RESTORED)
    const [landed] = completion.generatedResults as Array<Record<string, unknown>>
    expect(landed.url).toBe("https://cdn.example.com/take-1.mp4")
    expect(landed.generatedJson).toEqual(RESTORED)
  })

  it("a restored Apply EDL render cut with NO transcript clears the earlier take's", async () => {
    const completion = await restoreApplyEdl({ videoUrl: "https://cdn.example.com/take-1.mp4" })
    expect(completion).toHaveProperty("generatedJson", undefined)
    expect((completion.generatedResults as Array<Record<string, unknown>>)[0]).toHaveProperty("generatedJson", undefined)
  })
})
describe("restorePollingForRunningJobs — a restored job a deployment's wallet declined a step of (its credits hint)", () => {
  const DENIED = "The shared wallet could not authorize this generation."
  const OFFERING = { kind: "credits", code: "external_wallet_denied", reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockNodes = []
    mockEdges = []
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const failedPatch = () => mockUpdateNodeData.mock.calls.find((c) => c[0] === "n1" && (c[1] as Record<string, unknown>).executionStatus === "failed")?.[1]

  it("the node keeps the job's sentence and holds what the wallet said for its strip; the toast says the reason after that sentence and offers its step", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockResolvedValue({ status: "failed", error_message: DENIED, error_hint: OFFERING })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)

    expect(failedPatch()).toMatchObject({ errorMessage: DENIED, walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" } })
    expect(mockToastError).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastError.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(title).toBe("Job failed")
    expect(options.description).toBe(`${DENIED} ${tx("apiErr.reason.walletDailyCap")}`)
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it("a decline that says nothing reads and toasts exactly as before", async () => {
    mockNodes = [makeNode("n1")]
    mockGetJobStatus.mockResolvedValue({ status: "failed", error_message: DENIED, error_hint: { kind: "credits", code: "external_wallet_denied" } })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }], makeCtx(), vi.fn())
    await vi.advanceTimersByTimeAsync(3000)

    expect(failedPatch()).toMatchObject({ errorMessage: DENIED })
    expect(failedPatch()).not.toHaveProperty("walletRefusal")
    expect(mockToastError).toHaveBeenCalledWith("Job failed", { description: DENIED })
  })

  it.each([
    ["a reason", OFFERING, { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" }],
    ["nothing", { kind: "credits", code: "external_wallet_denied" }, undefined],
  ])("the last check after the job went quiet: a decline that says %s keeps the job's sentence on the node", async (_what, hint, walletRefusal) => {
    mockNodes = [makeNode("n1")]
    const gone = Object.assign(new Error("Job not found"), { status: 404 })
    mockGetJobStatus
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockRejectedValueOnce(gone)
      .mockResolvedValueOnce({ status: "failed", error_message: DENIED, error_hint: hint })
    restorePollingForRunningJobs([{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }], makeCtx(), vi.fn())
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(3000)

    expect(failedPatch()).toMatchObject({ errorMessage: DENIED })
    expect((failedPatch() as Record<string, unknown>).walletRefusal).toEqual(walletRefusal)
  })
})
