import { describe, it, expect, vi, beforeEach } from "vitest"

// ---------------------------------------------------------------------------
// Mock variables (declared before vi.mock calls)
// ---------------------------------------------------------------------------

const mockUpdateNodeData = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastInfo = vi.fn()
const mockResolveNodeInputs = vi.fn()
const mockExtractNodeOutput = vi.fn<typeof Graph.extractNodeOutput>()
const mockCollectMediaAssets = vi.fn()
const mockBuildAutoComposition = vi.fn()
const mockCollectAncestorRefs = vi.fn()
const mockRunImageGeneration = vi.fn()
const mockRunVideoGeneration = vi.fn()
const mockRunVideoToVideoGeneration = vi.fn()
const mockRunTextToVideoGeneration = vi.fn()
const mockRunTextToSpeechGeneration = vi.fn()
const mockRunScriptGeneration = vi.fn()
const mockRunCombineVideos = vi.fn()
const mockRunCharacterGeneration = vi.fn()
const mockRunFaceGeneration = vi.fn()
const mockRunObjectGeneration = vi.fn()
const mockRunLocationGeneration = vi.fn()
const mockPollJobWithNodeUpdate = vi.fn()
const mockGenerateSceneGraph = vi.fn()
const mockGenerateAfterEffects = vi.fn()
const mockGenerateLottieOverlay = vi.fn()
const mockGenerate3DTitle = vi.fn()
const mockGenerateMotionGraphics = vi.fn()
const mockRenderVideoWithSceneGraph = vi.fn()
const mockRenderVideoWithPlan = vi.fn()
const mockGenerateAIWriterStream = vi.fn()
const mockImageToTextApi = vi.fn()
const mockLipSyncApi = vi.fn()
const mockTextToDialogueApi = vi.fn()
const mockMotionTransferApi = vi.fn()
const mockVideoUpscaleApi = vi.fn()
const mockMergeVideoAudioApi = vi.fn()
const mockTrimAudioApi = vi.fn()
const mockTrimVideoApi = vi.fn()
const mockTranscodeVideoApi = vi.fn()
const mockSpeedRampApi = vi.fn()
const mockLoopVideoApi = vi.fn()
const mockFadeVideoApi = vi.fn()
const mockMaskCompositeApi = vi.fn()
const mockVideoMaskApi = vi.fn()
const mockVideoOverlayApi = vi.fn()
const mockResizeVideoApi = vi.fn()
const mockAdjustVolumeApi = vi.fn()
const mockAddCaptionsApi = vi.fn()
const mockMixAudioApi = vi.fn()
const mockSpeechToVideoApi = vi.fn()
const mockVoiceChangerProApi = vi.fn()
const mockVoiceChangerApi = vi.fn()
const mockImageCollageApi = vi.fn()
const mockTranscribeApi = vi.fn()
const mockExtendVideo = vi.fn()
let mockNodes: WorkflowNode[] = []
let mockEdges: WorkflowEdge[] = []
let mockCharacterDefinitions: CharacterDefinition[] = []

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({
      updateNodeData: mockUpdateNodeData,
      nodes: mockNodes,
      edges: mockEdges,
      characterDefinitions: mockCharacterDefinitions,
      userPromptTemplates: {},
      flowPromptTemplates: {},
    }),
  },
}))

vi.mock("@/lib/api", () => ({
  generateImage: vi.fn(),
  getJobStatusLean: vi.fn(),
  generateAIWriterStream: (...args: unknown[]) =>
    mockGenerateAIWriterStream(...args),
  generateSceneGraph: (...args: unknown[]) =>
    mockGenerateSceneGraph(...args),
  generateAfterEffects: (...args: unknown[]) =>
    mockGenerateAfterEffects(...args),
  generateLottieOverlay: (...args: unknown[]) =>
    mockGenerateLottieOverlay(...args),
  generate3DTitle: (...args: unknown[]) => mockGenerate3DTitle(...args),
  generateMotionGraphics: (...args: unknown[]) =>
    mockGenerateMotionGraphics(...args),
  renderVideoWithSceneGraph: (...args: unknown[]) =>
    mockRenderVideoWithSceneGraph(...args),
  renderVideoWithPlan: (...args: unknown[]) =>
    mockRenderVideoWithPlan(...args),
  imageToTextApi: (...args: unknown[]) => mockImageToTextApi(...args),
  generateMusicApi: vi.fn(),
  textToAudioApi: vi.fn(),
  audioIsolationApi: vi.fn(),
  sunoGenerateApi: vi.fn(),
  sunoCoverApi: vi.fn(),
  sunoExtendApi: vi.fn(),
  sunoLyricsApi: vi.fn(),
  sunoSeparateApi: vi.fn(),
  sunoMusicVideoApi: vi.fn(),
  sunoMashupApi: vi.fn(),
  sunoReplaceSectionApi: vi.fn(),
  sunoStyleBoostApi: vi.fn(),
  sunoAddInstrumentalApi: vi.fn(),
  sunoAddVocalsApi: vi.fn(),
  sunoConvertWavApi: vi.fn(),
  sunoUploadExtendApi: vi.fn(),
  transcribeApi: (...args: unknown[]) => mockTranscribeApi(...args),
  downloadYouTubeAudio: vi.fn(),
  lipSyncApi: (...args: unknown[]) => mockLipSyncApi(...args),
  textToDialogueApi: (...args: unknown[]) => mockTextToDialogueApi(...args),
  motionTransferApi: (...args: unknown[]) => mockMotionTransferApi(...args),
  videoUpscaleApi: (...args: unknown[]) => mockVideoUpscaleApi(...args),
  mergeVideoAudioApi: (...args: unknown[]) =>
    mockMergeVideoAudioApi(...args),
  trimAudioApi: (...args: unknown[]) => mockTrimAudioApi(...args),
  trimVideoApi: (...args: unknown[]) => mockTrimVideoApi(...args),
  transcodeVideoApi: (...args: unknown[]) => mockTranscodeVideoApi(...args),
  speedRampApi: (...args: unknown[]) => mockSpeedRampApi(...args),
  loopVideoApi: (...args: unknown[]) => mockLoopVideoApi(...args),
  fadeVideoApi: (...args: unknown[]) => mockFadeVideoApi(...args),
  maskCompositeApi: (...args: unknown[]) => mockMaskCompositeApi(...args),
  videoMaskApi: (...args: unknown[]) => mockVideoMaskApi(...args),
  videoOverlayApi: (...args: unknown[]) => mockVideoOverlayApi(...args),
  resizeVideoApi: (...args: unknown[]) => mockResizeVideoApi(...args),
  adjustVolumeApi: (...args: unknown[]) => mockAdjustVolumeApi(...args),
  addCaptionsApi: (...args: unknown[]) => mockAddCaptionsApi(...args),
  mixAudioApi: (...args: unknown[]) => mockMixAudioApi(...args),
  speechToVideoApi: (...args: unknown[]) => mockSpeechToVideoApi(...args),
  voiceChangerProApi: (...args: unknown[]) => mockVoiceChangerProApi(...args),
  voiceChangerApi: (...args: unknown[]) => mockVoiceChangerApi(...args),
  imageCollageApi: (...args: unknown[]) => mockImageCollageApi(...args),
  extendVideo: (...args: unknown[]) => mockExtendVideo(...args),
  combineVideos: vi.fn(),
  editImage: vi.fn(),
  imageToImage: vi.fn(),
  generateVideo: vi.fn(),
  videoToVideo: vi.fn(),
  textToVideo: vi.fn(),
  textToSpeech: vi.fn(),
  generateScriptApi: vi.fn(),
  setForcePrivate: vi.fn(),
  setCurrentNodeId: vi.fn(),
  setUserPromptTemplate: vi.fn(),
}))

vi.mock("@/lib/prompt-templates", () => ({
  resolveTemplate: () => "{{userPrompt}} {{assetDescriptions}}",
  applyTemplate: (t: string, vars: Record<string, string>) => {
    let result = t
    for (const [k, v] of Object.entries(vars))
      result = result.replace(`{{${k}}}`, v)
    return result
  },
}))

vi.mock("@/lib/generate-text-templates", () => ({
  getGenerateTextTemplate: () => null,
}))

vi.mock("@/lib/prompt-builder", () => ({
  buildScenePrompt: () => "scene prompt",
}))

vi.mock("../node-input-resolver", () => ({
  resolveNodeInputs: (...args: unknown[]) => mockResolveNodeInputs(...args),
}))

vi.mock("../execution-graph", () => ({
  extractNodeOutput: (...args: Parameters<typeof Graph.extractNodeOutput>) => mockExtractNodeOutput(...args),
  detectPreviewItemType: (_nodeType: string, value?: string) => {
    if (!value) return "text"
    if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(value)) return "image"
    if (/\.(mp4|mov|webm)$/i.test(value)) return "video"
    if (/\.(mp3|wav|ogg|aac|flac|m4a)$/i.test(value)) return "audio"
    return "text"
  },
  collectMediaAssets: (...args: unknown[]) => mockCollectMediaAssets(...args),
  buildAutoComposition: (...args: unknown[]) =>
    mockBuildAutoComposition(...args),
  collectAncestorRefs: (...args: unknown[]) =>
    mockCollectAncestorRefs(...args),
}))

vi.mock("../poll-job", () => ({
  // The run-start reset every executor spreads — mirrors ./poll-job's constant
  // (whose key set is pinned by run-start-reset.test.ts).
  RUN_START_RESET: {
    executionStatus: "running",
    errorMessage: undefined,
    errorHint: undefined,
    currentJobId: undefined,
    currentJobProgress: 0,
    jobAwaitingReview: undefined,
  },
  pollJobWithNodeUpdate: (...args: unknown[]) =>
    mockPollJobWithNodeUpdate(...args),
  setSuppressToasts: () => {},
  guardedToast: {
    info: (...args: unknown[]) => mockToastInfo(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

vi.mock("../node-executors", () => ({
  runImageGeneration: (...args: unknown[]) =>
    mockRunImageGeneration(...args),
  runVideoGeneration: (...args: unknown[]) =>
    mockRunVideoGeneration(...args),
  runVideoToVideoGeneration: (...args: unknown[]) =>
    mockRunVideoToVideoGeneration(...args),
  runTextToVideoGeneration: (...args: unknown[]) =>
    mockRunTextToVideoGeneration(...args),
  runTextToSpeechGeneration: (...args: unknown[]) =>
    mockRunTextToSpeechGeneration(...args),
  runScriptGeneration: (...args: unknown[]) =>
    mockRunScriptGeneration(...args),
  runCombineVideos: (...args: unknown[]) => mockRunCombineVideos(...args),
}))

vi.mock("../asset-executors", () => ({
  runCharacterGeneration: (...args: unknown[]) =>
    mockRunCharacterGeneration(...args),
  runFaceGeneration: (...args: unknown[]) =>
    mockRunFaceGeneration(...args),
  runObjectGeneration: (...args: unknown[]) =>
    mockRunObjectGeneration(...args),
  runLocationGeneration: (...args: unknown[]) =>
    mockRunLocationGeneration(...args),
}))

vi.mock("../types", () => ({
  WorkflowStaleError: class extends Error {
    constructor() {
      super("stale")
    }
  },
  MAX_CONSECUTIVE_POLL_FAILURES: 3,
  checkStorageError: () => false,
}))

// ---------------------------------------------------------------------------
// Import AFTER all mocks
// ---------------------------------------------------------------------------

import { executeNode } from "../execute-node"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { nodaroVideoUpscaleModeCreditId } from "@nodaro/render-rules"
import { DEFAULT_VIDEO_OVERLAY_LAYER, VIDEO_OVERLAY_MAX_COMPOSITION_KEY_LENGTH, expandVideoOverlayLayer, videoOverlayCompositionKey, videoOverlaySlotSources, type VideoOverlayBoxInput } from "@nodaro/shared/video"
import type { CharacterDefinition, SceneNodeType, VideoOverlayData, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import type * as Graph from "../execution-graph"
import { dataFactory, nodeOf, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeCtx = executionContext

function makeNode(type: SceneNodeType, data: Record<string, unknown> = {}): WorkflowNode {
  return workflowNode("n1", type, data)
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
  mockNodes = []
  mockEdges = []
  mockCharacterDefinitions = []
  mockResolveNodeInputs.mockReturnValue({})
  mockCollectAncestorRefs.mockReturnValue([])
})

// ---------------------------------------------------------------------------
// lip-sync
// ---------------------------------------------------------------------------

describe("text-to-dialogue", () => {
  it("polls with the transcript as a per-result field and generatedJson on the node (cleared when the run has none)", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-dialogue", { dialogue: [{ id: "1", text: "Hi", voice: "Rachel" }], stability: 0.5, languageCode: "" }), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1", expect.any(Function), "generatedAudioUrl", "Text to Dialogue", expect.anything(), expect.any(Function), undefined,
      expect.objectContaining({ resultFields: expect.any(Function) }),
    )
    const [, , , , , extraOutputFields, , opts] = mockPollJobWithNodeUpdate.mock.calls[0]
    const transcript = { version: 1, words: [] }
    expect(extraOutputFields({ audioUrl: "https://x/a.mp3", transcript })).toStrictEqual({ generatedJson: transcript })
    // A run without timings (a model that has none) clears a stale transcript from the bare field.
    expect(extraOutputFields({ audioUrl: "https://x/a.mp3" })).toStrictEqual({ generatedJson: undefined })
    expect(opts.resultFields({ audioUrl: "https://x/a.mp3", transcript })).toStrictEqual({ transcript })
    expect(opts.resultFields({ audioUrl: "https://x/a.mp3" })).toStrictEqual({})
  })
})

describe("lip-sync", () => {
  it("rejects when no portrait image found", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    const promise = executeNode(
      makeNode("lip-sync", { provider: "kling-avatar" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No portrait image")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no audio track found", async () => {
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    const promise = executeNode(
      makeNode("lip-sync", { provider: "kling-avatar" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio track")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls lipSyncApi with correct args via pollJobWithNodeUpdate", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://portrait.png",
      audioUrl: "http://voice.mp3",
    })
    mockLipSyncApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("lip-sync", {
        provider: "kling-avatar",
        resolution: "720p",
        prompt: "A person talking naturally",
        // Cached value bypasses probeAudioDuration() — jsdom can't decode
        // audio metadata so an un-cached call hangs the test on the
        // loadedmetadata event (8s internal timeout > 5s vitest timeout).
        audioDurationSec: 15,
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Lip Sync",
      expect.anything(),
      undefined,
    )
    // Invoke the api call function to verify lipSyncApi args
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockLipSyncApi).toHaveBeenCalledWith(
      "http://portrait.png",
      "http://voice.mp3",
      "A person talking naturally",
      "kling-avatar",
      "720p",
      "u1",
      {
        videoUrl: undefined,
        audioDurationSec: 15,
        guidanceScale: undefined,
        inferenceSteps: undefined,
        seed: undefined,
        pads: undefined,
        smooth: undefined,
        fps: undefined,
        resizeFactor: undefined,
        enhancer: undefined,
        preprocess: undefined,
        still: undefined,
        poseStyle: undefined,
        expressionScale: undefined,
      },
    )
  })
})

// ---------------------------------------------------------------------------
// motion-transfer
// ---------------------------------------------------------------------------

describe("motion-transfer", () => {
  it("rejects when no character image found", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockExtractNodeOutput.mockReturnValue(undefined)
    const promise = executeNode(
      makeNode("motion-transfer", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No character image")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no motion video found", async () => {
    // Provide an image source but no video source
    const imageNode: WorkflowNode = nodeOf("img1", "generate-image", { label: "Img" })
    mockNodes = [makeNode("motion-transfer", {}), imageNode]
    mockEdges = [{ id: "e1", source: "img1", target: "n1" }]
    mockExtractNodeOutput.mockReturnValue("http://img.png")
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    const promise = executeNode(
      makeNode("motion-transfer", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No motion video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls motionTransferApi with correct args when both inputs are present", async () => {
    const imageNode: WorkflowNode = nodeOf("img1", "generate-image", { label: "Img" })
    const videoNode: WorkflowNode = nodeOf("vid1", "image-to-video", { label: "Vid" })
    mockNodes = [makeNode("motion-transfer", {}), imageNode, videoNode]
    mockEdges = [
      { id: "e1", source: "img1", target: "n1" },
      { id: "e2", source: "vid1", target: "n1" },
    ]
    mockExtractNodeOutput.mockImplementation((node) => {
      if (node.id === "img1") return "http://character.png"
      if (node.id === "vid1") return "http://motion.mp4"
      return undefined
    })
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://character.png", videoUrl: "http://motion.mp4" })
    mockMotionTransferApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("motion-transfer", {
        prompt: "dancing",
        characterOrientation: "front",
        resolution: "1080p",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Motion Transfer",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockMotionTransferApi).toHaveBeenCalledWith(
      "http://character.png",
      "http://motion.mp4",
      "dancing",
      "front",
      "1080p",
      "u1",
      undefined,
      undefined,
      undefined,
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// extend-video
// ---------------------------------------------------------------------------

// A model picked on the canvas quick strip changes only `provider`: the
// panel's fail-safe never runs, so the run itself sends what the estimate
// prices — never a length set on another model that the route refuses.
describe("extend-video: the seconds sent are the ones the estimate prices", () => {
  async function sent(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://source.mp4" })
    mockExtendVideo.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("extend-video", { prompt: "she turns", ...data }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    return mockExtendVideo.mock.calls[0][0] as Record<string, unknown>
  }

  it("Seedance 2.5 at 25 s switched to Seedance 2.0 sends 2.0's longest, 15 s", async () => {
    expect(await sent({ provider: "seedance-2-0-extend", duration: 25 })).toMatchObject({ provider: "seedance-2-0-extend", duration: 15, videoUrl: "http://source.mp4" })
  })

  it("Seedance 2.5 at 25 s switched to LTX 2.3 Pro sends LTX's longest, 20 s", async () => {
    expect(await sent({ provider: "ltx-2.3-pro", duration: 25 })).toMatchObject({ provider: "ltx-2.3-pro", duration: 20 })
  })

  it("a length the model offers is sent as is; none sends the model's default", async () => {
    expect(await sent({ provider: "seedance-2-5-extend", duration: 25 })).toMatchObject({ provider: "seedance-2-5-extend", duration: 25 })
    vi.clearAllMocks()
    expect(await sent({ provider: "seedance-2-0-extend" })).toMatchObject({ duration: 8 })
    vi.clearAllMocks()
    // LTX with no length: the 6 s its estimate prices (and a workflow run sends).
    expect(await sent({ provider: "ltx-2.3-pro" })).toMatchObject({ duration: 6 })
  })

  it("a node on the retired id runs, and is sent, as Seedance 2.5", async () => {
    expect(await sent({ provider: "seedance-2-extend", duration: 12 })).toMatchObject({ provider: "seedance-2-5-extend", duration: 12 })
  })

  it("Kling 4 is sent as itself, at the seconds and resolution its estimate prices", async () => {
    expect(await sent({ provider: "kling-4-extend", duration: 22, resolution: "1080p" })).toMatchObject({
      provider: "kling-4-extend",
      duration: 22,
      resolution: "1080p",
      videoUrl: "http://source.mp4",
    })
    vi.clearAllMocks()
    // No length: Kling 4's 5 s default.
    expect(await sent({ provider: "kling-4-extend" })).toMatchObject({ duration: 5, resolution: "720p" })
  })

  // Seedance 2.5 at 480p, then Kling 4 picked on the quick strip: the run sends
  // the 720p it is priced at (`tailExtendCreditId`), not the 480p the route
  // refuses on Kling 4.
  it("a Seedance 480p carried onto Kling 4 is sent at the 720p it is priced at", async () => {
    expect(await sent({ provider: "kling-4-extend", duration: 2, resolution: "480p" })).toMatchObject({ provider: "kling-4-extend", duration: 3, resolution: "720p" })
  })

  it("PixVerse V6 is sent as itself, at the seconds, quality and sound its estimate prices", async () => {
    expect(await sent({ provider: "pixverse-v6-extend", duration: 12, resolution: "540p", generateAudio: false })).toMatchObject({
      provider: "pixverse-v6-extend",
      duration: 12,
      resolution: "540p",
      generateAudio: false,
      videoUrl: "http://source.mp4",
      prompt: "she turns",
    })
    vi.clearAllMocks()
    // No length, quality or sound set: its 5 s default, at 720p (sound left to the route: on).
    expect(await sent({ provider: "pixverse-v6-extend" })).toMatchObject({ duration: 5, resolution: "720p" })
  })

  // Seedance 2.5 at 480p (or 30 s), then PixVerse V6 picked on the quick strip:
  // the run sends the quality it is priced at, the nearest PixVerse renders
  // (540p), and its longest length, never the 480p the route refuses.
  it("a Seedance 480p carried onto PixVerse V6 is sent at 540p, and 30 s at its longest, 15 s", async () => {
    expect(await sent({ provider: "pixverse-v6-extend", duration: 30, resolution: "480p" })).toMatchObject({ provider: "pixverse-v6-extend", duration: 15, resolution: "540p" })
  })
})

// A VEO or Runway extend's run records its OWN output task as `outputKieTaskId`
// (what a VEO extend or upscale after it continues), never in `kieTaskId`,
// which holds the task it works on.
describe("extend-video: the run's own output task", () => {
  it("records the extension's task on the node as outputKieTaskId", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://source.mp4" })
    mockExtendVideo.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("extend-video", { prompt: "she turns", provider: "veo-extend", kieTaskId: "orig-veo-task" }), makeCtx())
    const extraOutputFields = mockPollJobWithNodeUpdate.mock.calls[0][5] as (od: Record<string, unknown>) => Record<string, unknown>
    expect(extraOutputFields({ videoUrl: "http://ext.mp4", kieTaskId: "task-ext1" })).toEqual({ outputKieTaskId: "task-ext1" })
    expect(extraOutputFields({ videoUrl: "http://ext.mp4" })).toEqual({})
    // As a deployment that hides its provider details serves it: providerTaskId alone.
    expect(extraOutputFields({ videoUrl: "http://ext.mp4", providerTaskId: "task-ext1" })).toEqual({ outputKieTaskId: "task-ext1" })
  })
})

// VEO Extend has one tier, Lite. The editor reads the node's stored `model`
// through the shared rule (`veoExtendTier`) before it sends, so a saved node
// always runs, as the workflow engine runs it: a retired, oddly cased or
// unknown value (an import, an agent's write) is sent as Lite, never as it is
// for the route to refuse.
describe("extend-video: VEO Extend sends Lite whatever the node stores", () => {
  async function sent(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://source.mp4" })
    mockExtendVideo.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("extend-video", { prompt: "she turns", provider: "veo-extend", kieTaskId: "orig-veo-task", ...data }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    return mockExtendVideo.mock.calls[0][0] as Record<string, unknown>
  }

  it.each([
    undefined, null, "", "   ", "lite", "LITE", "fast", "quality", "  Quality ",
    "ultra", "veo3_lite", 3, true, { tier: "lite" }, ["lite"],
  ])("a node storing %j sends model: lite", async (model) => {
    const body = await sent(model === undefined ? { seeds: 12345 } : { model, seeds: 12345 })
    expect(body).toMatchObject({ provider: "veo-extend", kieTaskId: "orig-veo-task", model: "lite", seeds: 12345 })
  })
})

// Grok extends its own clip by the upstream task (as VEO's), the seconds it
// adds sent as the estimate prices them; the resolution is its source's, read
// by the server, never sent. A run with no upstream task is still sent: the
// server refuses it, before anything is reserved, in the approved words.
describe("extend-video: Grok", () => {
  async function sent(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://source.mp4" })
    mockExtendVideo.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("extend-video", { prompt: "she turns", ...data }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    return mockExtendVideo.mock.calls[0][0] as Record<string, unknown>
  }

  it("sends the upstream task, the prompt and the seconds it adds — never a resolution or the video", async () => {
    const body = await sent({ provider: "grok-extend", kieTaskId: "task-grok-src", duration: 10, resolution: "480p" })
    expect(body).toMatchObject({ provider: "grok-extend", kieTaskId: "task-grok-src", duration: 10, prompt: "she turns" })
    expect(body.resolution).toBeUndefined()
    expect(body.videoUrl).toBeUndefined()
  })

  it("sends 6 s with no length set, and a stale length at the nearer of 6 and 10", async () => {
    expect(await sent({ provider: "grok-extend", kieTaskId: "t" })).toMatchObject({ duration: 6 })
    vi.clearAllMocks()
    expect(await sent({ provider: "grok-extend", kieTaskId: "t", duration: 25 })).toMatchObject({ duration: 10 })
  })

  it("is sent with no task when none is wired, for the server to refuse", async () => {
    const body = await sent({ provider: "grok-extend" })
    expect(body).toMatchObject({ provider: "grok-extend" })
    expect(body.kieTaskId).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// video-upscale
// ---------------------------------------------------------------------------

describe("video-upscale", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("video-upscale", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("sends the Topaz target (resolution + frame rate) and never the old factor", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://low-res.mp4",
    })
    mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("video-upscale", { provider: "topaz", targetResolution: "4k", targetFps: 60, upscaleFactor: "2" }),
      makeCtx(),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    const sent = mockVideoUpscaleApi.mock.calls[0][0] as Record<string, unknown>
    expect(sent).toMatchObject({ videoUrl: "http://low-res.mp4", targetResolution: "4k", targetFps: 60, provider: "topaz" })
    expect(sent.upscaleFactor).toBeUndefined()
  })

  it("'same as source' sends no frame rate", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://low-res.mp4" })
    mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-upscale", { provider: "topaz", targetResolution: "1080p" }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    const sent = mockVideoUpscaleApi.mock.calls[0][0] as Record<string, unknown>
    expect(sent.targetResolution).toBe("1080p")
    expect(sent.targetFps).toBeUndefined()
  })

  // Seedance 2.5 HD finishes its draft at 1080p or 4K (decided 2026-12-19):
  // only a 4K finish names its size, so every other request is the one it
  // always was; Kling 4.5 Preview HD has one size and never sends one.
  it("Seedance 2.5 HD at 4K (any case) sends targetResolution 4k with the draft's task", async () => {
    for (const size of ["4k", "4K"]) {
      mockVideoUpscaleApi.mockClear()
      mockPollJobWithNodeUpdate.mockClear()
      mockResolveNodeInputs.mockReturnValue({})
      mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      await executeNode(makeNode("video-upscale", { provider: "seedance-2-5-hd", kieTaskId: "task-draft", targetResolution: size }), makeCtx())
      await mockPollJobWithNodeUpdate.mock.calls[0][1]()
      expect(mockVideoUpscaleApi.mock.calls[0][0], size).toEqual({ userId: "u1", provider: "seedance-2-5-hd", kieTaskId: "task-draft", targetResolution: "4k" })
    }
  })

  it("Seedance 2.5 HD at 1080p, with no size or a size it does not take, and Kling 4.5 Preview HD at any size send no size", async () => {
    const cases: Array<Record<string, unknown>> = [
      { provider: "seedance-2-5-hd" },
      { provider: "seedance-2-5-hd", targetResolution: "1080p" },
      { provider: "seedance-2-5-hd", targetResolution: "720p" },
      { provider: "kling-4-5-preview-hd", targetResolution: "4k" },
    ]
    for (const data of cases) {
      mockVideoUpscaleApi.mockClear()
      mockPollJobWithNodeUpdate.mockClear()
      mockResolveNodeInputs.mockReturnValue({})
      mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      await executeNode(makeNode("video-upscale", { kieTaskId: "task-draft", ...data }), makeCtx())
      await mockPollJobWithNodeUpdate.mock.calls[0][1]()
      expect(mockVideoUpscaleApi.mock.calls[0][0], JSON.stringify(data)).toEqual({ userId: "u1", provider: data.provider, kieTaskId: "task-draft" })
    }
  })

  it("a saved node with only the old factor still sends it (the server maps it over the source)", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://low-res.mp4",
    })
    mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("video-upscale", { upscaleFactor: 2 }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Upscale Video",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    const sent = mockVideoUpscaleApi.mock.calls[0][0] as Record<string, unknown>
    expect(sent).toMatchObject({ videoUrl: "http://low-res.mp4", upscaleFactor: 2, userId: "u1", provider: "topaz" })
    expect(sent.targetResolution).toBeUndefined()
  })

  // Nodaro Video Upscale's mode: only an EXPLICIT one is sent, so the mode the
  // node is estimated in is the mode it is requested (and charged) in; an unset
  // node reaches the server with no mode, which then decides it from the clip.
  it("Nodaro Video Upscale: an explicit Sharp is estimated and requested as Sharp", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const node = makeNode("video-upscale", { provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "2k" })
    await executeNode(node, makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    const sent = mockVideoUpscaleApi.mock.calls[0][0] as Record<string, unknown>
    expect(sent).toMatchObject({ provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "2k" })
    // The estimate's row for the same node: Sharp's, never Transparent's.
    expect(getModelIdentifier(node, [], [node])).toBe(nodaroVideoUpscaleModeCreditId("sharp", "2k"))
  })

  it("Nodaro Video Upscale: an explicit Transparent is sent as Transparent (never swapped)", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-upscale", { provider: "nodaro-video-upscale", mode: "transparent", targetResolution: "720p" }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoUpscaleApi.mock.calls[0][0]).toMatchObject({ mode: "transparent", targetResolution: "720p" })
  })

  it("Nodaro Video Upscale: a node with no mode (or an unknown one) is sent with NO mode, so the server's fallback applies", async () => {
    for (const data of [{}, { mode: "" }, { mode: "bogus" }]) {
      mockVideoUpscaleApi.mockClear()
      mockPollJobWithNodeUpdate.mockClear()
      mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
      mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      await executeNode(makeNode("video-upscale", { provider: "nodaro-video-upscale", targetResolution: "720p", ...data }), makeCtx())
      await mockPollJobWithNodeUpdate.mock.calls[0][1]()
      const sent = mockVideoUpscaleApi.mock.calls[0][0] as Record<string, unknown>
      expect("mode" in sent).toBe(false)
      // The unset node's tier is read as Transparent's (720p kept; the server coerces it on a fallback to Sharp).
      expect(sent.targetResolution).toBe("720p")
    }
  })

  it("passes undefined upscaleFactor when not set", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://video.mp4",
    })
    mockVideoUpscaleApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-upscale", {}), makeCtx())
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockVideoUpscaleApi).toHaveBeenCalledWith({
      videoUrl: "http://video.mp4",
      upscaleFactor: undefined,
      userId: "u1",
      provider: "topaz",
    })
  })
})

// ---------------------------------------------------------------------------
// merge-video-audio
// ---------------------------------------------------------------------------

describe("merge-video-audio", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioSources: [{ url: "http://a.mp3", sourceNodeId: "s1" }],
    })
    const promise = executeNode(
      makeNode("merge-video-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      audioSources: [],
    })
    const promise = executeNode(
      makeNode("merge-video-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls mergeVideoAudioApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      audioSources: [
        { url: "http://voice.mp3", sourceNodeId: "s1", sourceType: "audio" },
      ],
    })
    mockMergeVideoAudioApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("merge-video-audio", {
        keepOriginalAudio: true,
        backgroundVolume: 50,
      }),
      makeCtx(),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockMergeVideoAudioApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      [
        {
          url: "http://voice.mp3",
          startTime: 0,
          volume: 100,
          sourceType: "audio",
        },
      ],
      50,
      true,
      "u1",
    )
  })
})

// ---------------------------------------------------------------------------
// trim-audio
// ---------------------------------------------------------------------------

describe("trim-audio", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("trim-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls trimAudioApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockTrimAudioApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("trim-audio", {
        audioFormat: "mp3",
        outputSilentVideo: true,
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Trim Audio",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockTrimAudioApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "mp3",
      "u1",
      undefined,
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// trim-video
// ---------------------------------------------------------------------------

describe("trim-video", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("trim-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls trimVideoApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockTrimVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("trim-video", { startTime: 5, endTime: 15 }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Trim Video",
      expect.anything(),
      expect.any(Function),
      undefined,
      { resultFields: expect.any(Function) },
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockTrimVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      5,
      15,
      "u1",
      undefined,
      {
        trimStartFrames: undefined,
        trimEndFrames: undefined,
        smartLoopCut: false,
        smartLoopCutLookback: undefined,
        trimMode: "time",
        upstreamDuration: undefined,
      },
    )
  })

  it("passes undefined endTime when not set", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockTrimVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("trim-video", { startTime: 2 }),
      makeCtx(),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockTrimVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      2,
      undefined,
      "u1",
      undefined,
      {
        trimStartFrames: undefined,
        trimEndFrames: undefined,
        smartLoopCut: false,
        smartLoopCutLookback: undefined,
        trimMode: "time",
        upstreamDuration: undefined,
      },
    )
  })

  // The editor's Run sends the fields of the node's mode only (`trimVideoRunFields`), as the workflow run
  // does and the pill prices: a time setting left from another mode never reaches the worker.
  async function trimRunArgs(data: Record<string, unknown>): Promise<unknown[]> {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockTrimVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("trim-video", data), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    return mockTrimVideoApi.mock.calls[0] as unknown[]
  }

  it("keep-first with its seconds left empty and a stale time end: no stale end is sent", async () => {
    const [, startTime, endTime, , , extras] = await trimRunArgs({ trimMode: "keep-first-seconds", startTime: 0, endTime: 60 })
    expect(startTime).toBe(0)
    expect(endTime).toBeUndefined()
    expect(extras).toEqual(expect.objectContaining({ trimMode: "keep-first-seconds", keepFirstSeconds: undefined, smartLoopCut: false }))
  })

  it("seconds mode with a stale start and end: only its seconds fields, no end time", async () => {
    const [, startTime, endTime, , , extras] = await trimRunArgs({ trimMode: "seconds", trimStartSeconds: 2, startTime: 5, endTime: 60 })
    expect(startTime).toBe(0)
    expect(endTime).toBeUndefined()
    expect(extras).toEqual(expect.objectContaining({ trimMode: "seconds", trimStartSeconds: 2 }))
  })

  it("an end of 0 (the node's default) is no end; lossless and silent still go through", async () => {
    const [, startTime, endTime, , silent, extras] = await trimRunArgs({ startTime: 3, endTime: 0, losslessKeyframe: true, outputSilentVideo: true })
    expect(startTime).toBe(3)
    expect(endTime).toBeUndefined()
    expect(silent).toBe(true)
    expect(extras).toEqual(expect.objectContaining({ trimMode: "time", losslessKeyframe: true }))
  })
})

// ---------------------------------------------------------------------------
// transcode-video
// ---------------------------------------------------------------------------

describe("transcode-video", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("transcode-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls transcodeVideoApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockTranscodeVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("transcode-video", {
        codec: "h265",
        crf: 23,
        resolution: "1080p",
        audioBitrate: "192k",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Transcode Video",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockTranscodeVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "h265",
      23,
      "1080p",
      "192k",
      "u1",
    )
  })

  it("passes undefined for optional transcode fields", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockTranscodeVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("transcode-video", {}), makeCtx())
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockTranscodeVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      undefined,
      undefined,
      undefined,
      undefined,
      "u1",
    )
  })
})

// ---------------------------------------------------------------------------
// speed-ramp
// ---------------------------------------------------------------------------

describe("speed-ramp", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("speed-ramp", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls speedRampApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockSpeedRampApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("speed-ramp", { speed: 2.0, adjustAudio: true }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Adjust Speed",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSpeedRampApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      2.0,
      true,
      "u1",
      {
        reverse: undefined,
        audioMode: undefined,
        quality: undefined,
        ramps: undefined,
      },
    )
  })
})

// ---------------------------------------------------------------------------
// loop-video
// ---------------------------------------------------------------------------

describe("loop-video", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("loop-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls loopVideoApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockLoopVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("loop-video", {
        mode: "repeat",
        repeatCount: 3,
        targetDuration: 30,
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Loop Video",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockLoopVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "repeat",
      3,
      30,
      "u1",
      {
        smartLoopCutBeforeRepeat: undefined,
        smartLoopCutLookback: undefined,
      },
    )
  })

  it("defaults mode to repeat when not set", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockLoopVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("loop-video", {}), makeCtx())
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockLoopVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "repeat",
      undefined,
      undefined,
      "u1",
      {
        smartLoopCutBeforeRepeat: undefined,
        smartLoopCutLookback: undefined,
      },
    )
  })
})

// ---------------------------------------------------------------------------
// fade-video
// ---------------------------------------------------------------------------

describe("video-mask", () => {
  it.each([[{}, false], [{ holdLastMask: true }, true]] as const)("sends holdLastMask (%j → %s)", async (data, expected) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoMaskApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-mask", { prompt: "the face", ...data }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoMaskApi).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: "http://clip.mp4", prompt: "the face", holdLastMask: expected }))
  })

  it.each([[undefined, 0], [15, 15], [250, 100], ["15", 0], [Infinity, 0]] as const)("sends minSubjectHeightPct (%s → %s), read as the orchestrator reads it", async (pct, expected) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoMaskApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-mask", { prompt: "the face", minSubjectHeightPct: pct }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoMaskApi).toHaveBeenCalledWith(expect.objectContaining({ minSubjectHeightPct: expected }))
  })

  it.each([[undefined, 0], [20, 20], [250, 100], ["20", 0]] as const)("sends maxSubjectHeightPct (%s → %s)", async (pct, expected) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoMaskApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-mask", { prompt: "the face", maxSubjectHeightPct: pct }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoMaskApi).toHaveBeenCalledWith(expect.objectContaining({ maxSubjectHeightPct: expected }))
  })

  it.each([
    [{}, false, null],
    [{ perShot: true, zone: { leftPct: 10, rightPct: 12, topPct: 5, bottomPct: 0 } }, true, { leftPct: 10, rightPct: 12, topPct: 5, bottomPct: 0 }],
    [{ perShot: "yes", zone: { leftPct: 80 } }, false, { leftPct: 49, rightPct: 0, topPct: 0, bottomPct: 0 }],
    [{ zone: { leftPct: "10" } }, false, null],
    [{ zone: { leftPct: 0, rightPct: 0, topPct: 0, bottomPct: 0 } }, false, null],
  ] as const)("sends perShot and zone (%j → %s, %j), read as the orchestrator reads them", async (data, perShot, zone) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoMaskApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-mask", { prompt: "the face", ...data }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoMaskApi).toHaveBeenCalledWith(expect.objectContaining({ perShot, zone }))
  })

  it.each([
    [{}, 0],
    [{ redetectEverySec: 1 }, 1],
    [{ redetectEverySec: 2.5, perShot: true }, 2.5],
    [{ redetectEverySec: 0.3 }, 1],
    [{ redetectEverySec: 45 }, 10],
    [{ redetectEverySec: -1 }, 0],
    [{ redetectEverySec: "1" }, 0],
  ] as const)("sends redetectEverySec (%j → %s), read as the orchestrator reads it", async (data, redetectEverySec) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVideoMaskApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-mask", { prompt: "the face", ...data }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoMaskApi).toHaveBeenCalledWith(expect.objectContaining({ redetectEverySec }))
  })
})

describe("mask-composite", () => {
  const BG_MASK = { backgroundVideoUrl: "http://bg.mp4", maskUrl: "http://mask.mp4" }
  const sentBody = async () => {
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    return mockMaskCompositeApi.mock.calls[0][0] as Record<string, unknown>
  }

  it("the video fill (default) still refuses a missing foreground", async () => {
    mockResolveNodeInputs.mockReturnValue(BG_MASK)
    const promise = executeNode(makeNode("mask-composite", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No foreground video")
    expect(mockMaskCompositeApi).not.toHaveBeenCalled()
  })

  it("the video fill sends the foreground and the settings", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://fg.mp4", ...BG_MASK })
    mockMaskCompositeApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("mask-composite", {}), makeCtx())
    expect(await sentBody()).toMatchObject({ foregroundUrl: "http://fg.mp4", backgroundUrl: "http://bg.mp4", maskUrl: "http://mask.mp4", fill: "video" })
  })

  it.each(["pixelate", "blur"])("%s runs without a foreground input and sends none (a wired one is ignored)", async (fill) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://fg.mp4", ...BG_MASK })
    mockMaskCompositeApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("mask-composite", { fill, pixelSizePct: 2, blurStrengthPct: 3 }), makeCtx())
    const body = await sentBody()
    expect(body).toMatchObject({ backgroundUrl: "http://bg.mp4", maskUrl: "http://mask.mp4", fill, pixelSizePct: 2, blurStrengthPct: 3 })
    expect(body).not.toHaveProperty("foregroundUrl")
  })

  it("pixelate with no foreground wired at all runs, and still refuses a missing background", async () => {
    mockResolveNodeInputs.mockReturnValue(BG_MASK)
    mockMaskCompositeApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("mask-composite", { fill: "pixelate" }), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalled()
    mockResolveNodeInputs.mockReturnValue({ maskUrl: "http://mask.mp4" })
    const promise = executeNode(makeNode("mask-composite", { fill: "pixelate" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No background video")
  })
})

describe("fade-video", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("fade-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls fadeVideoApi with correct args and defaults", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockFadeVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("fade-video", {
        fadeIn: true,
        fadeInDuration: 1.0,
        fadeOut: true,
        fadeOutDuration: 2.0,
        color: "white",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Fade In/Out",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockFadeVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      true,
      1.0,
      true,
      2.0,
      "white",
      "u1",
    )
  })

  it("uses default values when fade options are not set", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockFadeVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("fade-video", {}), makeCtx())
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    // fadeIn defaults to true (undefined !== false), fadeOut defaults to true,
    // durations default to 0.5, color defaults to "black"
    expect(mockFadeVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      true,
      0.5,
      true,
      0.5,
      "black",
      "u1",
    )
  })
})

// ---------------------------------------------------------------------------
// resize-video
// ---------------------------------------------------------------------------

describe("resize-video", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("resize-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls resizeVideoApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockResizeVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("resize-video", {
        targetAspect: "9:16",
        method: "pad",
        padColor: "#000000",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Resize Video",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockResizeVideoApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "9:16",
      "pad",
      "#000000",
      "u1",
    )
  })
})

// ---------------------------------------------------------------------------
// adjust-volume
// ---------------------------------------------------------------------------

describe("adjust-volume", () => {
  it("rejects when no audio or video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("adjust-volume", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls adjustVolumeApi with audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrl: "http://audio.mp3",
    })
    mockAdjustVolumeApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("adjust-volume", {
        volume: 150,
        normalize: true,
        fadeIn: 0.5,
        fadeOut: 1.0,
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Adjust Volume",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockAdjustVolumeApi).toHaveBeenCalledWith(
      "http://audio.mp3",
      "audio",
      150,
      true,
      0.5,
      1.0,
      "u1",
    )
  })

  it("uses generatedVideoUrl output key when video input is provided", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockAdjustVolumeApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("adjust-volume", { volume: 80 }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Adjust Volume",
      expect.anything(),
      undefined,
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", {
      lastInputType: "video",
    })
  })
})

// ---------------------------------------------------------------------------
// add-captions
// ---------------------------------------------------------------------------

describe("add-captions", () => {
  it("rejects when no video input", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "some text" })
    const promise = executeNode(
      makeNode("add-captions", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  // #759: no text is the NORMAL auto-transcribe request (opt-out, worker
  // semantics) — a bare video must run, and the api call must OMIT the empty
  // text so the route's min(1) schema doesn't reject it.
  it("runs from a bare video with no caption text — auto-transcribe default", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", {}),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it("rejects only when auto-transcribe is explicitly OFF and no text exists", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    const promise = executeNode(
      makeNode("add-captions", { autoTranscribe: false }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No caption source")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls addCaptionsApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      prompt: "Hello World",
    })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", {
        style: "outline",
        position: "bottom",
        fontSize: 24,
        color: "#FFFFFF",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Add Captions",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockAddCaptionsApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "Hello World",
      "outline",
      "bottom",
      24,
      "#FFFFFF",
      undefined,
      "u1",
      { autoTranscribe: undefined, transcribeProvider: undefined },
    )
  })

  it("proceeds without manual text when autoTranscribe is enabled (matches DAG)", async () => {
    // Kinetic factory presets set autoTranscribe:true with no manual text. The
    // single-node path used to reject "No text" here while the workflow/DAG path
    // auto-transcribed the video — this locks in the parity fix.
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", {
        autoTranscribe: true,
        transcribeProvider: "whisper",
        style: "word-pop",
      }),
      makeCtx(),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockAddCaptionsApi).toHaveBeenCalledWith(
      "http://vid.mp4",
      "",
      "word-pop",
      undefined,
      undefined,
      undefined,
      undefined,
      "u1",
      { autoTranscribe: true, transcribeProvider: "whisper" },
    )
  })

  // The node's OWN `text` is a real authored field (the DAG engine reads
  // `resolvedInputs.prompt || data.text`), but the canvas panel has no text
  // control, so reading only `inputs.prompt` silently dropped the caption an
  // import / agent / MCP write had authored and auto-transcribed instead.
  it("burns the node's own text when nothing is wired — the DAG engine's precedence", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", { style: "subtitle", text: "SALE ENDS FRIDAY" }),
      makeCtx(),
    )
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockAddCaptionsApi.mock.calls[0][1]).toBe("SALE ENDS FRIDAY")
  })

  it("wired text still wins over the node's own text", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4", prompt: "from the wire" })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", { style: "subtitle", text: "from the node" }),
      makeCtx(),
    )
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockAddCaptionsApi.mock.calls[0][1]).toBe("from the wire")
  })

  it("its own text is a caption source, so auto-transcribe OFF is runnable", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", { autoTranscribe: false, text: "Hello" }),
      makeCtx(),
    )
    expect(mockToastError).not.toHaveBeenCalled()
  })

  // A wired transcript is a caption source in the route's own superRefine, so
  // the canvas guard must not refuse it either.
  it("a wired transcript is a caption source with auto-transcribe OFF", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4", transcript: '{"words":[]}' })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", { autoTranscribe: false }),
      makeCtx(),
    )
    expect(mockToastError).not.toHaveBeenCalled()
  })

  // Node data that never passed the panel's clamp (agent / import / template)
  // reaches this engine raw: a fontSize the route's Zod 400s on, and a `null`
  // lever the render plan rejects mid-run. Both are coerced with the SAME helper
  // the orchestrator applies, so one node cannot mean two things.
  it("coerces the numeric levers the way the DAG engine does — never sends an out-of-range or null one", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockAddCaptionsApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", {
        style: "subtitle",
        text: "Hi",
        fontSize: 10,
        fontWeight: 340,
        maxWordsPerLine: 99,
        positionY: null,
      }),
      makeCtx(),
    )
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    const call = mockAddCaptionsApi.mock.calls[0]
    expect(call[4]).toBe(12)
    expect(call[8].fontWeight).toBe(300)
    expect(call[8].maxWordsPerLine).toBe(20)
    expect(call[8].positionY).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// transcribe — word timings
// ---------------------------------------------------------------------------

/**
 * A lane that cannot return per-word timings still RUNS and BILLS, handing back
 * `words: []`. An EXPLICIT `wordTimestamps: true` on such a lane is therefore a
 * promise the run cannot keep, and is refused BEFORE the API call. The INFERRED
 * request (a wired `json` handle) stays capability-aware: it degrades to a
 * segments-only transcript instead of refusing.
 */
describe("transcribe word timings", () => {
  it("refuses an explicit wordTimestamps request on whisper, before the API call", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a.mp3" })
    const promise = executeNode(
      makeNode("transcribe", { label: "My Transcribe", provider: "whisper", wordTimestamps: true }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Word timings unavailable")
    expect(mockTranscribeApi).not.toHaveBeenCalled()
    // Nothing flips to running either — the refusal lands before RUN_START_RESET.
    expect(mockUpdateNodeData).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("My Transcribe"))
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("whisper"))
  })

  it("runs the same request on a word-capable lane", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a.mp3" })
    mockTranscribeApi.mockResolvedValue({ jobId: "j1" })
    const promise = executeNode(
      makeNode("transcribe", { provider: "incredibly-fast-whisper", wordTimestamps: true }),
      makeCtx(),
    )
    promise.catch(() => {})
    await vi.waitFor(() => expect(mockTranscribeApi).toHaveBeenCalled())
    expect(mockTranscribeApi.mock.calls[0][6]).toBe(true)
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it("does not refuse an INFERRED request on whisper — it degrades instead", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a.mp3" })
    mockTranscribeApi.mockResolvedValue({ jobId: "j1" })
    mockEdges = [{ id: "e1", source: "n1", target: "c1", sourceHandle: "json", targetHandle: "transcript" }]
    const promise = executeNode(
      makeNode("transcribe", { provider: "whisper" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await vi.waitFor(() => expect(mockTranscribeApi).toHaveBeenCalled())
    // The wired json handle asked for words; the lane can't, so the flag goes
    // out false rather than refusing the run.
    expect(mockTranscribeApi.mock.calls[0][6]).toBe(false)
    expect(mockToastError).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// mix-audio
// ---------------------------------------------------------------------------

describe("mix-audio", () => {
  it("rejects when fewer than 2 audio inputs", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrls: ["http://a.mp3"],
    })
    const promise = executeNode(
      makeNode("mix-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Need at least 2 audio tracks")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls mixAudioApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrls: ["http://a.mp3", "http://b.mp3"],
      audioUrlsWithSourceIds: [
        { nodeId: "s1", url: "http://a.mp3" },
        { nodeId: "s2", url: "http://b.mp3" },
      ],
    })
    mockMixAudioApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("mix-audio", {
        trackVolumes: { s1: 80, s2: 120 },
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Mix Audio",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockMixAudioApi).toHaveBeenCalledWith(
      ["http://a.mp3", "http://b.mp3"],
      [80, 120],
      "u1",
      undefined, // no duck
      undefined, // no endAt
    )
  })

  it("defaults track volumes to 100 when not specified", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrls: ["http://a.mp3", "http://b.mp3"],
      audioUrlsWithSourceIds: [
        { nodeId: "s1", url: "http://a.mp3" },
        { nodeId: "s2", url: "http://b.mp3" },
      ],
    })
    mockMixAudioApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("mix-audio", {}), makeCtx())
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockMixAudioApi).toHaveBeenCalledWith(
      ["http://a.mp3", "http://b.mp3"],
      [100, 100],
      "u1",
      undefined, // no duck
      undefined, // no endAt
    )
  })
})

describe("mix-audio through a Teleport pair", () => {
  // `voice` is wired in directly; `music` through a pair whose Receive is `r`.
  // The panel saves per-track settings under the Receive's id; the run names
  // the origin (runGraph() reads the bypassed graph).
  it("applies the volume and duck key saved for the Receive to the origin's track", async () => {
    mockNodes = [
      workflowNode("voice", "upload-audio"),
      workflowNode("music", "upload-audio"),
      workflowNode("s", "teleport-send"),
      workflowNode("r", "teleport-receive"),
    ]
    mockEdges = [
      { id: "e1", source: "voice", sourceHandle: "audio", target: "n1", targetHandle: "in" },
      { id: "e2", source: "music", sourceHandle: "audio", target: "s", targetHandle: "in" },
      { id: "e3", source: "s", sourceHandle: "out", target: "r", targetHandle: "in", data: { teleporter: true } },
      { id: "e4", source: "r", sourceHandle: "out", target: "n1", targetHandle: "in" },
    ]
    mockNodes.push(makeNode("mix-audio", { trackVolumes: { voice: 90, r: 30 }, duckUnder: "r", duckAmount: 70 }))
    mockResolveNodeInputs.mockReturnValue({
      audioUrls: ["http://voice.mp3", "http://music.mp3"],
      audioUrlsWithSourceIds: [
        { nodeId: "voice", url: "http://voice.mp3" },
        { nodeId: "music", url: "http://music.mp3" },
      ],
    })
    mockMixAudioApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(mockNodes[4], makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockMixAudioApi).toHaveBeenCalledWith(["http://voice.mp3", "http://music.mp3"], [90, 30], "u1", { under: 1, amount: 70 }, undefined)
  })
})

describe("mix-audio duck", () => {
  const twoTracks = {
    audioUrls: ["http://music.mp3", "http://voice.mp3"],
    audioUrlsWithSourceIds: [
      { nodeId: "music", url: "http://music.mp3" },
      { nodeId: "voice", url: "http://voice.mp3" },
    ],
  }

  async function runAndGetDuckArg(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue(twoTracks)
    mockMixAudioApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("mix-audio", data), makeCtx())
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    return mockMixAudioApi.mock.calls[0]
  }

  it("sends no duck when none is set", async () => {
    const args = await runAndGetDuckArg({})
    expect(args[3]).toBeUndefined()
  })

  it("converts duckUnder (a node id) to the key track's index, with the amount", async () => {
    const args = await runAndGetDuckArg({ duckUnder: "voice", duckAmount: 80 })
    expect(args[3]).toEqual({ under: 1, amount: 80 })
  })

  it("indexes after trackOrder is applied — the same index the backend engine sends", async () => {
    const args = await runAndGetDuckArg({ duckUnder: "voice", duckAmount: 60, trackOrder: ["voice", "music"] })
    expect(args[0]).toEqual(["http://voice.mp3", "http://music.mp3"])
    expect(args[3]).toEqual({ under: 0, amount: 60 })
  })

  it("leaves the amount to the server default when unset", async () => {
    const args = await runAndGetDuckArg({ duckUnder: "voice" })
    expect(args[3]).toEqual({ under: 1 })
  })

  it("drops the duck when the key track is no longer connected", async () => {
    const args = await runAndGetDuckArg({ duckUnder: "deleted-node", duckAmount: 80 })
    expect(args[3]).toBeUndefined()
  })

  it("clamps a stored amount to 0-100", async () => {
    const args = await runAndGetDuckArg({ duckUnder: "voice", duckAmount: 250 })
    expect(args[3]).toEqual({ under: 1, amount: 100 })
  })
  it("sends endAt voice only with a connected duck key", async () => {
    const withKey = await runAndGetDuckArg({ duckUnder: "voice", endAt: "voice" })
    expect(withKey[3]).toEqual({ under: 1 })
    expect(withKey[4]).toBe("voice")
  })

  it("drops endAt voice when the duck key is gone (no duck, no voice to end at)", async () => {
    const args = await runAndGetDuckArg({ duckUnder: "deleted-node", endAt: "voice" })
    expect(args[3]).toBeUndefined()
    expect(args[4]).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// speech-to-video
// ---------------------------------------------------------------------------

describe("speech-to-video", () => {
  it("rejects when no image input", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    const promise = executeNode(
      makeNode("speech-to-video", { prompt: "talking" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No image input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no audio track", async () => {
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    const promise = executeNode(
      makeNode("speech-to-video", { prompt: "talking" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio track")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://img.png",
      audioUrl: "http://audio.mp3",
    })
    const promise = executeNode(
      makeNode("speech-to-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls speechToVideoApi with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://portrait.png",
      audioUrl: "http://voice.mp3",
      prompt: "A person speaking",
    })
    mockSpeechToVideoApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("speech-to-video", {
        prompt: "A person speaking",
        resolution: "720p",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Speech to Video",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSpeechToVideoApi).toHaveBeenCalledWith({
      imageUrl: "http://portrait.png",
      audioUrl: "http://voice.mp3",
      prompt: "A person speaking",
      resolution: "720p",
      negativePrompt: undefined,
      seed: undefined,
      numFrames: undefined,
      fps: undefined,
      inferenceSteps: undefined,
      guidanceScale: undefined,
      shift: undefined,
      userId: "u1",
    })
  })

  it("sends the clip the node shows and is priced on: a saved count, rate or number of steps outside the model's range at the nearest it renders", async () => {
    const sentFor = async (data: Record<string, unknown>) => {
      mockSpeechToVideoApi.mockClear()
      mockPollJobWithNodeUpdate.mockClear()
      mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://portrait.png", audioUrl: "http://voice.mp3" })
      await executeNode(makeNode("speech-to-video", { prompt: "A person speaking", ...data }), makeCtx())
      await mockPollJobWithNodeUpdate.mock.calls[0][1]()
      return mockSpeechToVideoApi.mock.calls[0][0] as Record<string, unknown>
    }
    expect(await sentFor({ numFrames: 120, fps: 3 })).toMatchObject({ numFrames: 80, fps: 8 })
    expect(await sentFor({ numFrames: 50, fps: 30 })).toMatchObject({ numFrames: 52, fps: 24 })
    expect(await sentFor({ numFrames: 60, fps: 12 })).toMatchObject({ numFrames: 60, fps: 12 })
    // A saved 0 is a number under the range, not an unset field.
    expect(await sentFor({ numFrames: 0, fps: 0 })).toMatchObject({ numFrames: 40, fps: 8 })
    expect(await sentFor({ numFrames: 0 })).toMatchObject({ numFrames: 40, fps: undefined })
    expect(await sentFor({ resolution: "1080p" })).toMatchObject({ resolution: "480p" })
    expect(await sentFor({ inferenceSteps: 60 })).toMatchObject({ inferenceSteps: 40 })
    expect(await sentFor({ inferenceSteps: 27 })).toMatchObject({ inferenceSteps: 27 })
    // The lowest guidance and shift the fields take are sent, not left to the model's own.
    expect(await sentFor({ guidanceScale: 0, shift: 0, seed: 0 })).toMatchObject({ guidanceScale: 0, shift: 0, seed: 0 })
  })
})

// ---------------------------------------------------------------------------
// voice-changer (legacy single-voice node)
// ---------------------------------------------------------------------------

describe("voice-changer", () => {
  // Same media-typed completion as voice-changer-pro: the backend demotes an
  // audio-only "video" to audio output, so the video-wired dispatch must poll
  // with a key LIST or a completed (and charged) job paints "No output URL".
  it("video input wired → polls with a media-typed key list (video first, audio fallback)", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVoiceChangerApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("voice-changer", { voiceId: "v1" }), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Voice Changer",
      expect.anything(),
      expect.any(Function),
    )
  })

  it("audio input wired → polls the audio key only (unchanged)", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://in.mp3" })
    mockVoiceChangerApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("voice-changer", { voiceId: "v1" }), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1", expect.any(Function), "generatedAudioUrl", "Voice Changer", expect.anything(), undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// voice-changer-pro
// ---------------------------------------------------------------------------

describe("voice-changer-pro", () => {
  it("rejects when no audio or video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("voice-changer-pro", { orderedVoices: [{ voiceId: "v1" }] }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no voices configured", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    const promise = executeNode(
      makeNode("voice-changer-pro", { orderedVoices: [] }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No voices")
    expect(mockToastError).toHaveBeenCalled()
  })

  // Keep-slot: a null entry means "keep this speaker's original voice"
  // (cloud-plugins orderedVoices contract). The per-voice settings map must
  // preserve it positionally instead of crashing on `v.voiceId`.
  it("calls voiceChangerProApi with a null keep-original slot preserved positionally", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    mockVoiceChangerProApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-changer-pro", {
        orderedVoices: [null, { voiceId: "v2", stability: 0.8 }],
        preserveBackground: true,
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Voice Changer Pro",
      expect.anything(),
      undefined,
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockVoiceChangerProApi).toHaveBeenCalledWith(
      "http://audio.mp3",
      [null, { voiceId: "v2", stability: 0.8 }],
      "u1",
      undefined,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    )
  })

  // The single-node Run path hand-copies each voice entry; the per-voice
  // `engine` (Re-speak v3/v4) must ride along or the job silently runs on the
  // default speech-to-speech lane at a different price.
  it("forwards a per-voice engine (v4 / v3) and omits it when unset", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    mockVoiceChangerProApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-changer-pro", {
        orderedVoices: [
          { voiceId: "v1", engine: "v4", stability: 0.37, similarityBoost: 0.6 },
          { voiceId: "v2", engine: "v3", stability: 0.5 },
          { voiceId: "v3" },
        ],
      }),
      makeCtx(),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    const sent = mockVoiceChangerProApi.mock.calls[0][1]
    expect(sent).toEqual([
      { voiceId: "v1", engine: "v4", stability: 0.37, similarityBoost: 0.6 },
      { voiceId: "v2", engine: "v3", stability: 0.5 },
      { voiceId: "v3" },
    ])
    expect(sent[2]).not.toHaveProperty("engine")
  })

  // The backend decides audio-vs-video from the media's ACTUAL streams: a
  // video-wired run can legitimately deliver audio (an audio-only .mp4 has no
  // video to remux onto). The poller therefore gets an ordered key LIST —
  // video first, audio as the fallback — instead of a single static key.
  it("video input wired → polls with a media-typed key list (video first, audio fallback)", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockVoiceChangerProApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-changer-pro", { orderedVoices: [{ voiceId: "v1" }] }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Voice Changer Pro",
      expect.anything(),
      expect.any(Function),
    )
  })

  it("rejects when every slot is a keep-slot (all-null orderedVoices)", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    const promise = executeNode(
      makeNode("voice-changer-pro", { orderedVoices: [null, null] }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No recast voices")
    expect(mockToastError).toHaveBeenCalled()
    expect(mockVoiceChangerProApi).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// motion-transfer with kling-3.0 provider
// ---------------------------------------------------------------------------

describe("motion-transfer with kling-3.0 provider", () => {
  it("passes provider and backgroundSource to motionTransferApi", async () => {
    const imageNode: WorkflowNode = nodeOf("img1", "generate-image", { label: "Img" })
    const videoNode: WorkflowNode = nodeOf("vid1", "image-to-video", { label: "Vid" })
    mockNodes = [makeNode("motion-transfer", {}), imageNode, videoNode]
    mockEdges = [
      { id: "e1", source: "img1", target: "n1" },
      { id: "e2", source: "vid1", target: "n1" },
    ]
    mockExtractNodeOutput.mockImplementation((node) => {
      if (node.id === "img1") return "http://character.png"
      if (node.id === "vid1") return "http://motion.mp4"
      return undefined
    })
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://character.png", videoUrl: "http://motion.mp4" })
    mockMotionTransferApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("motion-transfer", {
        prompt: "dancing",
        characterOrientation: "front",
        resolution: "1080p",
        provider: "kling-3.0",
        backgroundSource: "greenscreen",
      }),
      makeCtx(),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockMotionTransferApi).toHaveBeenCalledWith(
      "http://character.png",
      "http://motion.mp4",
      "dancing",
      "front",
      "1080p",
      "u1",
      "kling-3.0",
      "greenscreen",
      undefined,
      undefined,
    )
  })
})


// ---------------------------------------------------------------------------
// image-collage — numbered + per-source label alignment (mirrors imageSizes)
// ---------------------------------------------------------------------------

describe("image-collage", () => {
  // Two sources: A contributes one image, B (a List) contributes two. Labels
  // are keyed by SOURCE NODE ID and must follow the wire order (incl. imageOrder
  // reorder) and duplicate a List source's label onto every image it contributes.
  const withSourceIds = [
    { nodeId: "A", url: "http://a.png" },
    { nodeId: "B", url: "http://b1.png" },
    { nodeId: "B", url: "http://b2.png" },
  ]

  async function runCollage(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue({
      imageUrls: withSourceIds.map((e) => e.url),
      imageUrlsWithSourceIds: withSourceIds,
    })
    mockImageCollageApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("image-collage", data), makeCtx())
    const calls = mockPollJobWithNodeUpdate.mock.calls
    const apiCallFn = calls[calls.length - 1][1]
    await apiCallFn()
    const collageCalls = mockImageCollageApi.mock.calls
    return collageCalls[collageCalls.length - 1]
  }

  it("aligns per-source labels to the wire order and duplicates a List label", async () => {
    const [urls, opts] = await runCollage({
      imageLabelBySource: { A: "Wide", B: "Close-up" },
    })
    expect(urls).toEqual(["http://a.png", "http://b1.png", "http://b2.png"])
    expect(opts.imageLabels).toEqual(["Wide", "Close-up", "Close-up"])
  })

  it("labels follow the imageOrder reorder", async () => {
    const [urls, opts] = await runCollage({
      imageOrder: ["B", "A"],
      imageLabelBySource: { A: "Wide", B: "Close-up" },
    })
    expect(urls).toEqual(["http://b1.png", "http://b2.png", "http://a.png"])
    expect(opts.imageLabels).toEqual(["Close-up", "Close-up", "Wide"])
  })

  it("passes numbered through only when true", async () => {
    const [, on] = await runCollage({ numbered: true })
    expect(on.numbered).toBe(true)
    const [, off] = await runCollage({ numbered: false })
    expect(off.numbered).toBeUndefined()
  })

  it("omits imageLabels when every label is empty/whitespace", async () => {
    const [, opts] = await runCollage({
      imageLabelBySource: { A: "   ", B: "" },
    })
    expect(opts.imageLabels).toBeUndefined()
  })

  it("passes badgePosition through only when it is a known corner (the route defaults to top-left)", async () => {
    const [, right] = await runCollage({ numbered: true, badgePosition: "top-right" })
    expect(right.badgePosition).toBe("top-right")
    const [, left] = await runCollage({ numbered: true, badgePosition: "top-left" })
    expect(left.badgePosition).toBe("top-left")
    const [, absent] = await runCollage({ numbered: true })
    expect(absent.badgePosition).toBeUndefined()
    const [, junk] = await runCollage({ numbered: true, badgePosition: "bottom-left" })
    expect(junk.badgePosition).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// video-overlay — the single-node run (spec §7 "Validator + engine parity"):
// the shared assembly, the shared validator's refusal in the user's words, and
// the extra fields the run writes on the node and its result.
// ---------------------------------------------------------------------------

describe("video-overlay", () => {
  const V = "http://vid.mp4"
  // fieldMappings: required by VideoOverlayData, absent from these tests' nodes (none maps a field).
  const overlayData = dataFactory<VideoOverlayData>({ label: "video-overlay", layers: [], fieldMappings: {} })
  /** makeNode("video-overlay", data), its data kept as VideoOverlayData for the assembly helpers the tests call. */
  const overlayNode = (data: Partial<VideoOverlayData>) => nodeOf("n1", "video-overlay", overlayData(data))

  it("no base video → a toast, a reject, no API call", async () => {
    mockResolveNodeInputs.mockReturnValue({ overlayImageUrls: ["http://a.png"] })
    const promise = executeNode(overlayNode({ layers: [] }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Video Overlay needs a base video")
    expect(mockToastError).toHaveBeenCalledWith('Node "video-overlay": no base video connected (video handle)')
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
    expect(mockVideoOverlayApi).not.toHaveBeenCalled()
  })

  it("end ≤ start → the validator's English in the reject, the user's words in the toast, no API call", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: ["http://a.png", "http://b.png"] })
    const promise = executeNode(overlayNode({ layers: [null, { start: 5, end: 4 }] }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Layer 2: end (4 s) must be after start (5 s)")
    // tx() in the UI language (English here): proccfg.videoOverlay.layerPrefix + err.end_before_start.
    expect(mockToastError).toHaveBeenCalledWith('Node "video-overlay": Layer 2: End must be after start')
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
    expect(mockVideoOverlayApi).not.toHaveBeenCalled()
  })

  it("a wired slot with no settings runs as DEFAULT_VIDEO_OVERLAY_LAYER; an empty unwired slot is dropped; every layer carries its slot", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: ["http://a.png"] })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const node = overlayNode({ layers: [null, null, { imageUrl: "http://own.png", start: 1 }] })
    await executeNode(node, makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith("n1", expect.any(Function), "generatedVideoUrl", "Video Overlay", expect.anything(), expect.any(Function))
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoOverlayApi).toHaveBeenCalledWith({
      videoUrl: V,
      layers: [
        { ...DEFAULT_VIDEO_OVERLAY_LAYER, imageUrl: "http://a.png", slot: 1 },
        { ...expandVideoOverlayLayer({ imageUrl: "http://own.png", start: 1 }), slot: 3 },
      ],
      userId: "u1",
      // The canvas key rides on the request: the worker echoes it into the
      // job's output_data, so a result that lands after a page reload
      // (restore / reconcile read the REST job) reads fresh too.
      resultCompositionKey: videoOverlayCompositionKey({ baseUrl: V, sources: videoOverlaySlotSources(node.data.layers, ["http://a.png"]), data: node.data }),
    })
  })

  it("a wired video slot is sent as the layer's videoUrl (fade off), and its kind is in the key the result is stamped with", async () => {
    const clip = "http://x/signed/clip"
    const wired = ["http://a.png", clip]
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: wired, overlayVideoSlots: [2] })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const node = overlayNode({ layers: [null, { start: 1, sound: { volume: 0.5 } }], outputAspect: "9:16", layout: "stack-whole" })
    await executeNode(node, makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    const key = videoOverlayCompositionKey({ baseUrl: V, sources: videoOverlaySlotSources(node.data.layers, wired), data: node.data, videoSlots: [2] })
    expect(mockVideoOverlayApi).toHaveBeenCalledWith({
      videoUrl: V,
      layers: [
        { ...DEFAULT_VIDEO_OVERLAY_LAYER, imageUrl: "http://a.png", slot: 1 },
        { ...DEFAULT_VIDEO_OVERLAY_LAYER, animate: false, start: 1, sound: { volume: 0.5 }, videoUrl: clip, slot: 2 },
      ],
      outputAspect: "9:16",
      layout: "stack-whole",
      userId: "u1",
      resultCompositionKey: key,
    })
    expect(key).not.toBe(videoOverlayCompositionKey({ baseUrl: V, sources: videoOverlaySlotSources(node.data.layers, wired), data: node.data }))
    const extra = mockPollJobWithNodeUpdate.mock.calls[0][5] as (od: Record<string, unknown>) => Record<string, unknown>
    expect(extra({}).resultCompositionKey).toBe(key)
  })

  // A wired slot's kind is read at the run: a sound stored while its wire was a
  // video is skipped once the wire is an image — the run goes ahead, silent,
  // fade on by the image default — exactly as the DAG's payload-builder sends it.
  it("a wired IMAGE slot with a stored sound runs: the sound is skipped, its fade default follows the image", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: ["http://a.png"] })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(overlayNode({ layers: [{ start: 1, sound: { volume: 0.5 } }] }), makeCtx())
    expect(mockToastError).not.toHaveBeenCalled()
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoOverlayApi.mock.calls[0][0].layers).toEqual([{ ...DEFAULT_VIDEO_OVERLAY_LAYER, imageUrl: "http://a.png", start: 1, slot: 1 }])
  })

  // The base's length cap is the server's to decide (it measures the file): the canvas run never refuses on a length it read.
  it("a video layer on a base the canvas measured past 60 s still runs: the route measures the file and decides", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: ["http://x/clip"], overlayVideoSlots: [1] })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(overlayNode({ layers: [], probedVideo: { url: V, durationSec: 61 } }), makeCtx())
    expect(mockToastError).not.toHaveBeenCalled()
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoOverlayApi).toHaveBeenCalledTimes(1)
  })

  // The DAG sends the same request (video-overlay-wiring.test.ts, same fixture).
  it("a base box the canvas wrote rides in the request as stored, with the layers, the key and nothing else changed", async () => {
    const baseBox: VideoOverlayBoxInput = { anchor: "center", x: 10, y: -5, width: 60, height: 40, fit: "cover" }
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: ["http://a.png"] })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const node = overlayNode({ layers: [], outputAspect: "9:16", baseBox })
    await executeNode(node, makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoOverlayApi).toHaveBeenCalledWith({
      videoUrl: V,
      layers: [{ ...DEFAULT_VIDEO_OVERLAY_LAYER, imageUrl: "http://a.png", slot: 1 }],
      outputAspect: "9:16",
      baseBox,
      userId: "u1",
      resultCompositionKey: videoOverlayCompositionKey({ baseUrl: V, sources: videoOverlaySlotSources([], ["http://a.png"]), data: node.data }),
    })
  })

  it("a key past the route's bound is not sent (the run still starts; only a reload would read it old)", async () => {
    const long = `http://${"x".repeat(VIDEO_OVERLAY_MAX_COMPOSITION_KEY_LENGTH)}.png`
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: [long] })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(overlayNode({ layers: [] }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoOverlayApi.mock.calls[0][0]).not.toHaveProperty("resultCompositionKey")
  })

  it("a list row fanned into a layer handle never replaces the base video (the override is ignored; engine parity)", async () => {
    const wired = ["http://row-img.png"]
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: wired })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const node = overlayNode({ layers: [] })
    await executeNode(node, makeCtx(), undefined, "http://row-img.png", 0)
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockVideoOverlayApi).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: V }))
    expect(mockVideoOverlayApi.mock.calls[0][0].layers).toEqual([
      { ...DEFAULT_VIDEO_OVERLAY_LAYER, imageUrl: "http://row-img.png", slot: 1 },
    ])
    // The composition key is built from the real base too.
    const extra = mockPollJobWithNodeUpdate.mock.calls[0][5] as (od: Record<string, unknown>) => Record<string, unknown>
    expect(extra({}).resultCompositionKey).toBe(
      videoOverlayCompositionKey({ baseUrl: V, sources: videoOverlaySlotSources(node.data.layers, wired), data: node.data }),
    )
  })

  it("the extra-fields callback writes the warnings, the output size and length, and the composition key the node computes", async () => {
    const wired = ["http://a.png"]
    mockResolveNodeInputs.mockReturnValue({ videoUrl: V, overlayImageUrls: wired })
    mockVideoOverlayApi.mockResolvedValue({ jobId: "j1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const node = overlayNode({ layers: [{ start: 2, preset: "card" }], outputAspect: "9:16" })
    await executeNode(node, makeCtx())
    const extra = mockPollJobWithNodeUpdate.mock.calls[0][5] as (od: Record<string, unknown>) => Record<string, unknown>
    const warnings = [{ layer: 0, slot: 1, code: "clipped", detail: "ends at 9 s, clipped to the video end (5.00 s)" }]
    expect(extra({ warnings, width: 1080, height: 1920, durationSec: 5 })).toEqual({
      warnings,
      width: 1080,
      height: 1920,
      durationSec: 5,
      resultCompositionKey: videoOverlayCompositionKey({ baseUrl: V, sources: videoOverlaySlotSources(node.data.layers, wired), data: node.data }),
    })
    // A run with no warnings still replaces the last run's line.
    expect(extra({})).toMatchObject({ warnings: [] })
  })
})
