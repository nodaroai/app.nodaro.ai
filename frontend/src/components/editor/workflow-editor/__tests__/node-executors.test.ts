import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockGenerateImage = vi.fn()
const mockEditImage = vi.fn()
const mockImageToImage = vi.fn()
const mockGenerateVideo = vi.fn()
const mockVideoToVideo = vi.fn()
const mockTextToVideo = vi.fn()
const mockTextToSpeech = vi.fn()
const mockGenerateScriptApi = vi.fn()
const mockCombineVideos = vi.fn()
const mockApplyEdl = vi.fn()
const mockGetJobStatusLean = vi.fn()
// Apply writes to mockNodes so node state (e.g. currentJobId, which the
// abandon-guard reads mid-poll) reflects what the real store would hold.
const mockUpdateNodeData = vi.fn((id: string, patch: Record<string, unknown>) => {
  const node = mockNodes.find((n) => n.id === id)
  if (node) node.data = { ...node.data, ...patch }
})
const mockToastInfo = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
let mockNodes: WorkflowNode[] = []

vi.mock("sonner", () => ({
  toast: {
    info: (...args: unknown[]) => mockToastInfo(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({
      updateNodeData: mockUpdateNodeData,
      nodes: mockNodes,
    }),
  },
}))

vi.mock("@/lib/api", () => ({
  generateImage: (...args: unknown[]) => mockGenerateImage(...args),
  editImage: (...args: unknown[]) => mockEditImage(...args),
  imageToImage: (...args: unknown[]) => mockImageToImage(...args),
  generateVideo: (...args: unknown[]) => mockGenerateVideo(...args),
  videoToVideo: (...args: unknown[]) => mockVideoToVideo(...args),
  textToVideo: (...args: unknown[]) => mockTextToVideo(...args),
  textToSpeech: (...args: unknown[]) => mockTextToSpeech(...args),
  generateScriptApi: (...args: unknown[]) => mockGenerateScriptApi(...args),
  combineVideos: (...args: unknown[]) => mockCombineVideos(...args),
  applyEdl: (...args: unknown[]) => mockApplyEdl(...args),
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
}))

vi.mock("../types", () => ({
  // Twin of updateRecoveringIfChanged: the poll wrapper writes the hold flag
  // through it, so a stubbed ../types must provide it or every tick throws.
  updateAwaitingReviewIfChanged: () => {},
  WorkflowStaleError: class WorkflowStaleError extends Error {
    constructor() { super("Workflow changed during execution") }
  },
  MAX_CONSECUTIVE_POLL_FAILURES: 3,
  checkStorageError: () => false,
}))

import {
  runImageGeneration,
  runEditImage,
  runImageToImage,
  runVideoGeneration,
  runVideoToVideoGeneration,
  runTextToVideoGeneration,
  runTextToSpeechGeneration,
  runScriptGeneration,
  runCombineVideos,
  runApplyEdl,
} from "../node-executors"
import type { WorkflowNode } from "@/types/nodes"
import { workflowNode } from "@/test-utils/typed-mocks"
import { executionContext, retiredNodeType } from "@/test-utils/typed-mocks-workflow-editor"

const makeCtx = executionContext

beforeEach(() => {
  vi.clearAllMocks()
  mockNodes = []
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// runImageGeneration
// ---------------------------------------------------------------------------

describe("runImageGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateImage.mockReturnValue(new Promise(() => {}))
    runImageGeneration("n1", "prompt", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockGenerateImage.mockResolvedValue({ jobId: "j1" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "http://img.png" },
    })
    mockNodes = [workflowNode("n1", "generate-image", { generatedResults: [] })]

    const promise = runImageGeneration("n1", "prompt", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedImageUrl: "http://img.png",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Image generation complete")
  })

  it("rejects when API call fails", async () => {
    mockGenerateImage.mockRejectedValue(new Error("API down"))
    const promise = runImageGeneration("n1", "prompt", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runEditImage
// ---------------------------------------------------------------------------

describe("runEditImage", () => {
  it("sets running status initially", () => {
    mockEditImage.mockReturnValue(new Promise(() => {}))
    runEditImage("n1", "http://src.png", makeCtx(), "fix sky", "recraft-upscale")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockEditImage.mockResolvedValue({ jobId: "j2" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "http://edited.png" },
    })
    mockNodes = [workflowNode("n1", retiredNodeType("edit-image"), { generatedResults: [] })]

    const promise = runEditImage("n1", "http://src.png", makeCtx(), "fix sky")
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedImageUrl: "http://edited.png",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Image editing complete")
  })

  it("rejects when API call fails", async () => {
    mockEditImage.mockRejectedValue(new Error("API down"))
    const promise = runEditImage("n1", "http://src.png", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runImageToImage
// ---------------------------------------------------------------------------

describe("runImageToImage", () => {
  it("sets running status initially", () => {
    mockImageToImage.mockReturnValue(new Promise(() => {}))
    runImageToImage("n1", "http://src.png", "transform it", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockImageToImage.mockResolvedValue({ jobId: "j3" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "http://transformed.png" },
    })
    mockNodes = [workflowNode("n1", retiredNodeType("image-to-image"), { generatedResults: [] })]

    const promise = runImageToImage("n1", "http://src.png", "transform it", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedImageUrl: "http://transformed.png",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Image transformation complete")
  })

  it("rejects when API call fails", async () => {
    mockImageToImage.mockRejectedValue(new Error("API down"))
    const promise = runImageToImage("n1", "http://src.png", "transform it", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runVideoGeneration
// ---------------------------------------------------------------------------

describe("runVideoGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateVideo.mockReturnValue(new Promise(() => {}))
    runVideoGeneration("n1", "http://frame.png", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockGenerateVideo.mockResolvedValue({ jobId: "j4" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "http://vid.mp4" },
    })
    mockNodes = [workflowNode("n1", "generate-video", { generatedResults: [] })]

    const promise = runVideoGeneration("n1", "http://frame.png", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "http://vid.mp4",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Video generation complete")
  })

  it("a completed take records the task that made it on its result row, as on the node", async () => {
    vi.useFakeTimers()
    mockGenerateVideo.mockResolvedValue({ jobId: "j-task" })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "http://vid.mp4", kieTaskId: "task-grok" } })
    mockNodes = [workflowNode("n1", "generate-video", { generatedResults: [] })]
    const promise = runVideoGeneration("n1", "http://frame.png", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise
    const data = mockNodes[0].data as { kieTaskId?: string; generatedResults: Array<Record<string, unknown>> }
    expect(data.kieTaskId).toBe("task-grok")
    expect(data.generatedResults[0]).toMatchObject({ url: "http://vid.mp4", kieTaskId: "task-grok" })
    // The job recorded no resolution: nothing is written.
    expect(data.generatedResults[0]).not.toHaveProperty("recordedResolution")
  })

  it("a completed take records the resolution its job recorded beside its task, on the result row only", async () => {
    vi.useFakeTimers()
    mockGenerateVideo.mockResolvedValue({ jobId: "j-res" })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "http://vid.mp4", kieTaskId: "task-grok", recordedResolution: "480p" } })
    mockNodes = [workflowNode("n1", "generate-video", { generatedResults: [], resolution: "720p" })]
    const promise = runVideoGeneration("n1", "http://frame.png", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise
    const data = mockNodes[0].data as Record<string, unknown> & { generatedResults: Array<Record<string, unknown>> }
    expect(data.generatedResults[0]).toMatchObject({ kieTaskId: "task-grok", recordedResolution: "480p" })
    expect(data.resolution).toBe("720p")
    expect(data).not.toHaveProperty("recordedResolution")
  })

  it("forwards a Seedance reference task type, and sends no key when there is none", () => {
    mockGenerateVideo.mockReturnValue(new Promise(() => {}))
    const run = (extras?: { referenceTaskType?: "edit"; draft?: boolean }) =>
      runVideoGeneration("n1", "http://frame.png", makeCtx(), undefined, undefined, "seedance-2-5", undefined, 5, "p",
        undefined, undefined, "16:9", undefined, undefined, undefined, undefined, undefined, "720p",
        undefined, undefined, undefined, undefined, undefined, undefined, extras)
    run({ referenceTaskType: "edit" })
    run({})
    const [withType, without] = mockGenerateVideo.mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(withType).toStrictEqual({ ...without, referenceTaskType: "edit" })
    expect(without).not.toHaveProperty("referenceTaskType")
  })

  it("a run that recorded its real length puts it on the RESULT (never the node's own Duration); one that recorded none, nothing", async () => {
    vi.useFakeTimers()
    let run = 0
    const land = async (outputData: Record<string, unknown>, extras?: { draft?: boolean }) => {
      mockUpdateNodeData.mockClear()
      // Each run its own job: a poll of a job id already in flight joins it.
      mockGenerateVideo.mockResolvedValue({ jobId: `j-length-${++run}` })
      mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: outputData })
      mockNodes = [workflowNode("n1", "generate-video", { generatedResults: [], duration: -1 })]
      const promise = runVideoGeneration("n1", "http://frame.png", makeCtx(), undefined, undefined, "seedance-2-5", undefined, -1, "p",
        undefined, undefined, "16:9", undefined, undefined, undefined, undefined, undefined, "720p",
        undefined, undefined, undefined, undefined, undefined, undefined, extras)
      await vi.advanceTimersByTimeAsync(100)
      await vi.advanceTimersByTimeAsync(2000)
      await promise
      return mockNodes[0].data as { duration: unknown; generatedResults: Array<Record<string, unknown>> }
    }
    const recorded = await land({ videoUrl: "http://vid.mp4", durationSec: 23.4 })
    expect(recorded.generatedResults[0]).toMatchObject({ url: "http://vid.mp4", duration: 23.4 })
    expect(recorded.duration).toBe(-1)
    const plain = await land({ videoUrl: "http://vid.mp4" })
    expect(plain.generatedResults[0]).not.toHaveProperty("duration")
    // A draft keeps its badge beside the length.
    const draft = await land({ videoUrl: "http://vid.mp4", durationSec: 8.2 }, { draft: true })
    expect(draft.generatedResults[0]).toMatchObject({ draft: true, duration: 8.2 })
  })

  it("rejects when API call fails", async () => {
    mockGenerateVideo.mockRejectedValue(new Error("API down"))
    const promise = runVideoGeneration("n1", "http://frame.png", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runVideoToVideoGeneration
// ---------------------------------------------------------------------------

describe("runVideoToVideoGeneration", () => {
  it("sets running status initially", () => {
    mockVideoToVideo.mockReturnValue(new Promise(() => {}))
    runVideoToVideoGeneration("n1", "http://source.mp4", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockVideoToVideo.mockResolvedValue({ jobId: "j5" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "http://v2v.mp4" },
    })
    mockNodes = [workflowNode("n1", "video-to-video", { generatedResults: [] })]

    const promise = runVideoToVideoGeneration("n1", "http://source.mp4", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "http://v2v.mp4",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Video-to-video generation complete")
  })

  it("rejects when API call fails", async () => {
    mockVideoToVideo.mockRejectedValue(new Error("API down"))
    const promise = runVideoToVideoGeneration("n1", "http://source.mp4", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runTextToVideoGeneration
// ---------------------------------------------------------------------------

describe("runTextToVideoGeneration", () => {
  it("sets running status initially", () => {
    mockTextToVideo.mockReturnValue(new Promise(() => {}))
    runTextToVideoGeneration("n1", "a cat dancing", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockTextToVideo.mockResolvedValue({ jobId: "j6" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "http://t2v.mp4" },
    })
    mockNodes = [workflowNode("n1", "text-to-video", { generatedResults: [] })]

    const promise = runTextToVideoGeneration("n1", "a cat dancing", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "http://t2v.mp4",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Text-to-video generation complete")
  })

  it("a run that recorded its real length (a Seedance edit, an automatic length) puts it on the result", async () => {
    vi.useFakeTimers()
    mockTextToVideo.mockResolvedValue({ jobId: "j6" })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: { videoUrl: "http://t2v.mp4", durationSec: 24.3 } })
    mockNodes = [workflowNode("n1", "text-to-video", { generatedResults: [] })]
    const promise = runTextToVideoGeneration("n1", "edit @video_1", makeCtx(), "seedance-2-5", { duration: -1 })
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise
    const data = mockNodes[0].data as { duration?: unknown; generatedResults: Array<Record<string, unknown>> }
    expect(data.generatedResults[0]).toMatchObject({ url: "http://t2v.mp4", duration: 24.3 })
    expect(data).not.toHaveProperty("duration")
  })

  it("rejects when API call fails", async () => {
    mockTextToVideo.mockRejectedValue(new Error("API down"))
    const promise = runTextToVideoGeneration("n1", "a cat dancing", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runTextToSpeechGeneration
// ---------------------------------------------------------------------------

describe("runTextToSpeechGeneration", () => {
  it("sets running status initially", () => {
    mockTextToSpeech.mockReturnValue(new Promise(() => {}))
    runTextToSpeechGeneration("n1", "Hello world", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockTextToSpeech.mockResolvedValue({ jobId: "j7" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { audioUrl: "http://audio.mp3" },
    })
    mockNodes = [workflowNode("n1", "text-to-speech", { generatedResults: [] })]

    const promise = runTextToSpeechGeneration("n1", "Hello world", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedAudioUrl: "http://audio.mp3",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Text-to-speech generation complete")
  })

  it("rejects when API call fails", async () => {
    mockTextToSpeech.mockRejectedValue(new Error("API down"))
    const promise = runTextToSpeechGeneration("n1", "Hello world", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runScriptGeneration
// ---------------------------------------------------------------------------

describe("runScriptGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateScriptApi.mockReturnValue(new Promise(() => {}))
    runScriptGeneration("n1", "write a script", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    const script = { title: "Test", totalDuration: 30, scenes: [] }
    mockGenerateScriptApi.mockResolvedValue({ jobId: "j8" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { script },
    })
    mockNodes = [workflowNode("n1", "generate-script", { generatedResults: [] })]

    const promise = runScriptGeneration("n1", "write a script", makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedScript: script,
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Script generated", expect.anything())
  })

  it("rejects when API call fails", async () => {
    mockGenerateScriptApi.mockRejectedValue(new Error("API down"))
    const promise = runScriptGeneration("n1", "write a script", makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runCombineVideos
// ---------------------------------------------------------------------------

describe("runCombineVideos", () => {
  it("sets running status initially", () => {
    mockCombineVideos.mockReturnValue(new Promise(() => {}))
    runCombineVideos("n1", ["http://a.mp4", "http://b.mp4"], "fade", 500, "keep", makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("completes on successful job", async () => {
    vi.useFakeTimers()
    mockCombineVideos.mockResolvedValue({ jobId: "j9" })
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { videoUrl: "http://combined.mp4" },
    })
    mockNodes = [workflowNode("n1", "combine-videos", { generatedResults: [] })]

    const promise = runCombineVideos(
      "n1", ["http://a.mp4", "http://b.mp4"], "fade", 500, "keep", makeCtx(),
    )
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedVideoUrl: "http://combined.mp4",
      }),
    )
    expect(mockToastSuccess).toHaveBeenCalledWith("Combine videos complete")
  })

  it("rejects when API call fails", async () => {
    mockCombineVideos.mockRejectedValue(new Error("API down"))
    const promise = runCombineVideos(
      "n1", ["http://a.mp4", "http://b.mp4"], "fade", 500, "keep", makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed" }),
    )
  })
})

// ---------------------------------------------------------------------------
// runApplyEdl — the Transcript output moves with the cut
// ---------------------------------------------------------------------------

describe("runApplyEdl", () => {
  const EARLIER = { version: 1, words: [{ text: "back", startMs: 1310, endMs: 1650 }] }
  const LANDED = { version: 1, words: [{ text: "back", startMs: 420, endMs: 760 }] }

  async function run(outputData: Record<string, unknown>) {
    vi.useFakeTimers()
    mockApplyEdl.mockResolvedValue({ jobId: "j-edl" })
    mockGetJobStatusLean.mockResolvedValue({ status: "completed", output_data: outputData })
    mockNodes = [workflowNode("n1", "apply-edl", {
      output: "video",
      generatedResults: [{ url: "http://take-0.mp4", timestamp: "t0", jobId: "j-0", generatedJson: EARLIER }],
      generatedVideoUrl: "http://take-0.mp4",
      generatedJson: EARLIER,
    })]
    const promise = runApplyEdl("n1", { edl: { version: 1, sources: [], segments: [] }, output: "video" }, makeCtx())
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2000)
    await promise
    return mockUpdateNodeData.mock.calls.find(
      (call: unknown[]) => call[0] === "n1" && (call[1] as Record<string, unknown>).executionStatus === "completed",
    )?.[1] as Record<string, unknown>
  }

  it("a render cut with a transcript: it is the node's Transcript output, and its take keeps it", async () => {
    const completion = await run({ videoUrl: "http://take-1.mp4", json: LANDED })
    expect(completion.generatedVideoUrl).toBe("http://take-1.mp4")
    expect(completion.generatedJson).toEqual(LANDED)
    expect((completion.generatedResults as Array<Record<string, unknown>>)[0].generatedJson).toEqual(LANDED)
  })

  it("a render cut with NO transcript clears the earlier take's, and its take keeps none", async () => {
    const completion = await run({ videoUrl: "http://take-1.mp4" })
    expect(completion.generatedVideoUrl).toBe("http://take-1.mp4")
    expect(completion).toHaveProperty("generatedJson", undefined)
    expect((completion.generatedResults as Array<Record<string, unknown>>)[0]).toHaveProperty("generatedJson", undefined)
    expect(mockNodes[0].data.generatedJson).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// runVideoGeneration — a routed model's refusal of a run with no prompt
// ---------------------------------------------------------------------------

describe("runVideoGeneration — a route's refusal of a run sent with no prompt names the prompt", () => {
  const refusal = (reason: string) =>
    Object.assign(new Error("This model can't run this request right now; try another model or setting."), { code: "route_cannot_take_request", reason })
  const run = (prompt: string | undefined) => {
    const promise = runVideoGeneration("n1", "http://frame.png", makeCtx(), undefined, undefined, "seedance-2-5", undefined, 8, prompt)
    promise.catch(() => {})
    return promise
  }

  it("an empty prompt and the route's catch-all refusal: the message says the prompt is missing, the code stays", async () => {
    mockNodes = [workflowNode("n1", "generate-video", { label: "Shot 1" })]
    mockGenerateVideo.mockRejectedValue(refusal("other"))
    const err = await run("  ").then(() => null, (e: unknown) => e as Error & { code?: string })
    expect(err?.message).toBe('Node "Shot 1": no prompt — type one, mention a character, or connect a cinematography source')
    expect(err?.code).toBe("route_cannot_take_request")
    // The run's failure toast carries it.
    expect(mockToastError).toHaveBeenCalledWith(expect.any(String), { description: err?.message })
  })

  it("a prompt was sent, or the refusal names its own setting: the route's sentence as it was", async () => {
    mockGenerateVideo.mockRejectedValue(refusal("other"))
    await expect(run("a cat walks")).rejects.toThrow("This model can't run this request right now")
    mockGenerateVideo.mockRejectedValue(refusal("size_or_length"))
    await expect(run("")).rejects.toThrow("This model can't run this request right now")
  })
})
