import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  SCENE3D_LAYOUT_REFERENCE_SCOPING_FIXTURE,
  SCENE3D_LAYOUT_REFERENCE_SCOPING_LINE,
  SCENE3D_LAYOUT_SCOPING_MARKER,
} from "@nodaro/prompts/doctrine"

// ---------------------------------------------------------------------------
// Mock variables (declared before vi.mock calls)
// ---------------------------------------------------------------------------

const mockUpdateNodeData = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastInfo = vi.fn()
const mockResolveNodeInputs = vi.fn()
const mockExtractNodeOutput = vi.fn<typeof Graph.extractNodeOutput>()
const mockDetectPreviewItemType = vi.fn()
const mockCollectMediaAssets = vi.fn()
const mockBuildAutoComposition = vi.fn()
const mockCollectAncestorRefs = vi.fn()
const mockRunImageGeneration = vi.fn()
const mockRunUpscaleImage = vi.fn()
const mockRunModifyImage = vi.fn()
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
const mockLlmChatStream = vi.fn()
const mockGetGenerateTextTemplate = vi.fn()
const mockImageToTextApi = vi.fn()
const mockTextToDialogueApi = vi.fn()
const mockVoiceChangerApi = vi.fn()
const mockDubbingApi = vi.fn()
const mockConfirmLink = vi.fn()
const mockVoiceRemixApi = vi.fn()
const mockVoiceDesignApi = vi.fn()
const mockForcedAlignmentApi = vi.fn()
const mockSaveToStorageApi = vi.fn()
const mockSunoMashupApi = vi.fn()
const mockSunoReplaceSectionApi = vi.fn()
const mockSunoStyleBoostApi = vi.fn()
const mockSplitMediaApi = vi.fn()
const mockDescribeToPickerApi = vi.fn()
// The editor's blocking-dialog check (types.ts): false = no dialog for this error.
const mockCheckStorageError = vi.fn((_err: unknown, _ctx: unknown) => false)
// Its credits half (credits-shortfall.ts): false = no not-enough-credits dialog for this error.
const mockPromptCreditsShortfall = vi.fn((_err: unknown, _ctx: unknown) => false)
const mockSunoAddInstrumentalApi = vi.fn()
const mockSunoAddVocalsApi = vi.fn()
const mockSunoConvertWavApi = vi.fn()
const mockSunoUploadExtendApi = vi.fn()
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

// A content rights confirmation is recorded on the server: the call is the test's.
vi.mock("@/lib/content-rights", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/content-rights")>()),
  confirmLink: (...args: unknown[]) => mockConfirmLink(...args),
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
  llmChatStream: (...args: unknown[]) => mockLlmChatStream(...args),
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
  splitMediaApi: (...args: unknown[]) => mockSplitMediaApi(...args),
  describeToPickerApi: (...args: unknown[]) => mockDescribeToPickerApi(...args),
  generateMusicApi: vi.fn(),
  textToAudioApi: vi.fn(),
  audioIsolationApi: vi.fn(),
  sunoGenerateApi: vi.fn(),
  sunoCoverApi: vi.fn(),
  sunoExtendApi: vi.fn(),
  sunoLyricsApi: vi.fn(),
  sunoSeparateApi: vi.fn(),
  sunoMusicVideoApi: vi.fn(),
  sunoMashupApi: (...args: unknown[]) => mockSunoMashupApi(...args),
  sunoReplaceSectionApi: (...args: unknown[]) => mockSunoReplaceSectionApi(...args),
  sunoStyleBoostApi: (...args: unknown[]) => mockSunoStyleBoostApi(...args),
  sunoAddInstrumentalApi: (...args: unknown[]) => mockSunoAddInstrumentalApi(...args),
  sunoAddVocalsApi: (...args: unknown[]) => mockSunoAddVocalsApi(...args),
  sunoConvertWavApi: (...args: unknown[]) => mockSunoConvertWavApi(...args),
  sunoUploadExtendApi: (...args: unknown[]) => mockSunoUploadExtendApi(...args),
  textToDialogueApi: (...args: unknown[]) => mockTextToDialogueApi(...args),
  voiceChangerApi: (...args: unknown[]) => mockVoiceChangerApi(...args),
  dubbingApi: (...args: unknown[]) => mockDubbingApi(...args),
  voiceRemixApi: (...args: unknown[]) => mockVoiceRemixApi(...args),
  voiceDesignApi: (...args: unknown[]) => mockVoiceDesignApi(...args),
  forcedAlignmentApi: (...args: unknown[]) => mockForcedAlignmentApi(...args),
  saveToStorageApi: (...args: unknown[]) => mockSaveToStorageApi(...args),
  transcribeApi: vi.fn(),
  downloadYouTubeAudio: vi.fn(),
  lipSyncApi: vi.fn(),
  speechToVideoApi: vi.fn(),
  motionTransferApi: vi.fn(),
  videoUpscaleApi: vi.fn(),
  mergeVideoAudioApi: vi.fn(),
  trimAudioApi: vi.fn(),
  trimVideoApi: vi.fn(),
  transcodeVideoApi: vi.fn(),
  speedRampApi: vi.fn(),
  loopVideoApi: vi.fn(),
  fadeVideoApi: vi.fn(),
  resizeVideoApi: vi.fn(),
  adjustVolumeApi: vi.fn(),
  addCaptionsApi: vi.fn(),
  mixAudioApi: vi.fn(),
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
  getGenerateTextTemplate: (...args: unknown[]) =>
    mockGetGenerateTextTemplate(...args),
}))

vi.mock("@/lib/prompt-builder", () => ({
  buildScenePrompt: () => "scene prompt",
}))

vi.mock("../node-input-resolver", async (importOriginal) => ({
  // The rest is real: a video's own Run picks its frames and references from the inputs below.
  ...(await importOriginal<typeof import("../node-input-resolver")>()),
  // The resolver keeps each picture with the wire it came by: here the k-th picture is the k-th wire's.
  resolveNodeInputs: (...args: unknown[]) => {
    const inputs = mockResolveNodeInputs(...args) as { imageUrl?: string; referenceImageUrls?: string[] } | undefined
    const pictures = [...(inputs?.imageUrl ? [inputs.imageUrl] : []), ...(inputs?.referenceImageUrls ?? [])]
    if (pictures.length === 0) return inputs
    const wires = ((args[2] ?? []) as Array<{ id: string; source: string; target: string }>).filter((edge) => edge.target === (args[0] as { id: string }).id)
    const wiredPictures = pictures.map((url, k) => ({ wireId: wires[k]?.id ?? `w${k}`, sourceId: wires[k]?.source ?? `s${k}`, targetHandle: null, url }))
    return { wiredPictures, ...inputs }
  },
  // Phase E3/3 — object branch calls this to compose seedPromptHint from
  // upstream picker nodes wired to the `type` handle. Default to "" so the
  // generic object test path (no picker wired) still passes.
  resolveSeedPromptHint: vi.fn(() => ""),
  resolveCharacterAssets: vi.fn(() => ({ injectedAssets: "", facetInjections: [] })),
  // Character-borne elements ride `ConnectedReference.elementInjection`
  // (stampElementInjections). These fixtures wire none, so a pass-through is
  // behaviorally identical to the real stamp.
  stampElementInjections: vi.fn((refs: unknown) => refs),
  collectCharacterElementInjections: vi.fn(() => new Map<string, string>()),
}))

// The reader of a wire asks for what a node shows here; the module that registers it is replaced below.
vi.mock("@/lib/node-output-reader", async (original) => ({
  ...(await original<typeof import("@/lib/node-output-reader")>()),
  readNodeOutput: (...args: Parameters<typeof Graph.extractNodeOutput>) => mockExtractNodeOutput(...args),
}))

vi.mock("../execution-graph", () => ({
  extractNodeOutput: (...args: Parameters<typeof Graph.extractNodeOutput>) => mockExtractNodeOutput(...args),
  detectPreviewItemType: (...args: unknown[]) => mockDetectPreviewItemType(...args),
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
  runUpscaleImage: (...args: unknown[]) => mockRunUpscaleImage(...args),
  runModifyImage: (...args: unknown[]) => mockRunModifyImage(...args),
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
  checkStorageError: (err: unknown, ctx: unknown) => mockCheckStorageError(err, ctx),
}))

vi.mock("../credits-shortfall", () => ({
  promptCreditsShortfall: (err: unknown, ctx: unknown) => mockPromptCreditsShortfall(err, ctx),
}))

// ---------------------------------------------------------------------------
// Import AFTER all mocks
// ---------------------------------------------------------------------------

import {
  executeNode,
  resolveManualEdit,
  rejectManualEdit,
  rejectAllManualEdits,
} from "../execute-node"
import { generateMusicApi, setCurrentNodeId, setForcePrivate, setUserPromptTemplate, sunoSeparateApi } from "@/lib/api"
import { clearNodeLinkRights, tickNodeLinkRights } from "@/lib/node-link-rights"
import sunoSeparateSourceCases from "../../../../../../packages/render-rules/fixtures/suno-separate-source.cases.json"
import type { CharacterDefinition, SceneNodeType, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import type * as Graph from "../execution-graph"
import { nodeOf, workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext, retiredNodeType } from "@/test-utils/typed-mocks-workflow-editor"
import { VIDEO_GEN_MODELS } from "@/components/editor/config-panels/model-options"
import { videoRunLength } from "@nodaro/render-rules"
import { VIDEO_PROVIDERS_REQUIRING_IMAGE } from "@nodaro/shared/models"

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
  mockDetectPreviewItemType.mockImplementation((_nodeType: string, value?: string) => {
    if (!value) return "text"
    if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(value)) return "image"
    if (/\.(mp4|mov|webm)$/i.test(value)) return "video"
    if (/\.(mp3|wav|ogg|aac|flac|m4a)$/i.test(value)) return "audio"
    return "text"
  })
  mockResolveNodeInputs.mockReturnValue({})
  mockCollectAncestorRefs.mockReturnValue([])
})

// ---------------------------------------------------------------------------
// Manual edit bridge
// ---------------------------------------------------------------------------

describe("manual-edit bridge", () => {
  it("resolveManualEdit resolves a pending manual-edit promise", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    const promise = executeNode(makeNode("manual-edit", { mode: "wait" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ inputVideoUrl: "http://vid.mp4" }),
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "awaiting-user" }),
    )
    resolveManualEdit("n1")
    await promise
  })

  it("rejectManualEdit rejects a pending manual-edit promise", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    const promise = executeNode(makeNode("manual-edit", { mode: "wait" }), makeCtx())
    promise.catch(() => {})
    rejectManualEdit("n1", new Error("cancelled"))
    await expect(promise).rejects.toThrow("cancelled")
  })

  it("rejectAllManualEdits rejects all pending manual edits", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    const p1 = executeNode(
      { ...makeNode("manual-edit", { mode: "wait" }), id: "a1" },
      makeCtx(),
    )
    const p2 = executeNode(
      { ...makeNode("manual-edit", { mode: "wait" }), id: "a2" },
      makeCtx(),
    )
    p1.catch(() => {})
    p2.catch(() => {})
    rejectAllManualEdits()
    await expect(p1).rejects.toThrow("Workflow restarted")
    await expect(p2).rejects.toThrow("Workflow restarted")
  })

  it("resolveManualEdit is a no-op for unknown nodeId", () => {
    resolveManualEdit("unknown-node")
    // should not throw
  })
})

// ---------------------------------------------------------------------------
// preview
// ---------------------------------------------------------------------------

describe("preview", () => {
  it("collects handle-specific outputs and preserves duplicate source nodes by handle", async () => {
    const previewNode: WorkflowNode = {
      id: "preview_1",
      type: "preview",
      position: { x: 0, y: 0 },
      data: { label: "preview", previewItems: [], itemOrder: [] },
    }

    mockNodes = [
      nodeOf("sub_1", "sub-workflow", { label: "Sub Workflow" }),
      previewNode,
    ]
    mockEdges = [
      { id: "e1", source: "sub_1", target: "preview_1", sourceHandle: "out_img" },
      { id: "e2", source: "sub_1", target: "preview_1", sourceHandle: "out_txt" },
    ]

    mockExtractNodeOutput.mockImplementation((node, sourceHandle) => {
      if (node.id !== "sub_1") return undefined
      if (sourceHandle === "out_img") return "https://cdn.example.com/image.png"
      if (sourceHandle === "out_txt") return "hello world"
      return undefined
    })
    mockDetectPreviewItemType.mockImplementation((_nodeType: string, value?: string, sourceHandle?: string) => {
      if (sourceHandle === "out_img") return "image"
      if (sourceHandle === "out_txt") return "text"
      return value?.startsWith("https://") ? "image" : "text"
    })

    await expect(executeNode(previewNode, makeCtx())).resolves.toBe("")

    expect(mockExtractNodeOutput).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sub_1" }),
      "out_img",
    )
    expect(mockExtractNodeOutput).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sub_1" }),
      "out_txt",
    )
    expect(mockDetectPreviewItemType).toHaveBeenCalledWith(
      "sub-workflow",
      "https://cdn.example.com/image.png",
      "out_img",
    )
    expect(mockDetectPreviewItemType).toHaveBeenCalledWith(
      "sub-workflow",
      "hello world",
      "out_txt",
    )
    expect(mockUpdateNodeData).toHaveBeenLastCalledWith(
      "preview_1",
      expect.objectContaining({
        executionStatus: "completed",
        itemOrder: ["sub_1:out_img", "sub_1:out_txt"],
        previewItems: [
          expect.objectContaining({
            itemKey: "sub_1:out_img",
            sourceNodeId: "sub_1",
            sourceHandle: "out_img",
            value: "https://cdn.example.com/image.png",
          }),
          expect.objectContaining({
            itemKey: "sub_1:out_txt",
            sourceNodeId: "sub_1",
            sourceHandle: "out_txt",
            value: "hello world",
          }),
        ],
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// generate-script
// ---------------------------------------------------------------------------

describe("generate-script", () => {
  it("rejects with 'No prompt' when prompt is empty", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("generate-script", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runScriptGeneration with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "test prompt" })
    mockRunScriptGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-script", { sceneCount: 5 }),
      makeCtx(),
    )
    expect(mockRunScriptGeneration).toHaveBeenCalledWith(
      "n1",
      "test prompt",
      expect.anything(),
      { sceneCount: 5 },
      {},
    )
  })

  it("passes the typed settings and the model, normalized to what the route accepts", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "p" })
    mockRunScriptGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-script", {
        sceneCount: 3,
        tone: "dramatic",
        // Not a number of seconds: dropped so the generator's default applies,
        // instead of the route refusing the whole request.
        targetLength: "short",
        styleGuide: "  Noir, short lines, rain in every scene  ",
        provider: "claude",
        llmModel: "claude-sonnet-4.6",
        reasoningEffort: "medium",
      }),
      makeCtx(),
    )
    expect(mockRunScriptGeneration).toHaveBeenCalledWith(
      "n1",
      "p",
      expect.anything(),
      { sceneCount: 3, tone: "dramatic", styleGuide: "Noir, short lines, rain in every scene" },
      { provider: "claude", llmModel: "claude-sonnet-4.6", reasoningEffort: "medium" },
    )
  })

  it("applies a mapped Tone and a mapped Scene Count (both used to be ignored)", async () => {
    const tone = workflowNode("tone1", "tone", { label: "Tone", tone: "wry and warm" })
    const count = workflowNode("count1", "scene-count", { label: "Scenes", count: 7 })
    const script = makeNode("generate-script", {
      tone: "typed tone",
      sceneCount: 3,
      fieldMappings: { tone: { sourceNodeId: "tone1" }, sceneCount: { sourceNodeId: "count1" } },
    })
    mockNodes = [script, tone, count]
    mockResolveNodeInputs.mockReturnValue({ prompt: "a lighthouse keeper" })
    mockRunScriptGeneration.mockResolvedValue(undefined)
    await executeNode(script, makeCtx())
    expect(mockRunScriptGeneration).toHaveBeenCalledWith(
      "n1",
      "a lighthouse keeper",
      expect.anything(),
      // The Scene Count node reports "7" as text; it arrives as the number 7.
      expect.objectContaining({ tone: "wry and warm", sceneCount: 7 }),
      {},
    )
  })

  it("applies the Scene Count and Duration nodes wired into the settings inputs", async () => {
    const count = workflowNode("count1", "scene-count", { label: "Scenes", count: 9 })
    const duration = workflowNode("dur1", "duration", { label: "Length", seconds: 45 })
    const script = makeNode("generate-script", { sceneCount: 3, targetLength: 60 })
    mockNodes = [script, count, duration]
    mockEdges = [
      { id: "e1", source: "count1", target: "n1", targetHandle: "field-sceneCount" },
      { id: "e2", source: "dur1", target: "n1", targetHandle: "field-targetLength" },
    ]
    mockResolveNodeInputs.mockReturnValue({ prompt: "a lighthouse keeper" })
    mockRunScriptGeneration.mockResolvedValue(undefined)
    await executeNode(script, makeCtx())
    expect(mockRunScriptGeneration).toHaveBeenCalledWith(
      "n1",
      "a lighthouse keeper",
      expect.anything(),
      // The wire wins over the typed 3 and 60; both nodes report their number as text.
      expect.objectContaining({ sceneCount: 9, targetDuration: 45 }),
      {},
    )
  })

  it("falls back to the saved {Label} topic when the resolver hid the wired Text node", async () => {
    // Older workflows carry a hidden `prompt: "{Story}"` from the connect-time
    // auto-fill. It makes the resolver drop the wired Text (its label is
    // "referenced"), and the single-node run used to fail with "No prompt".
    const story = workflowNode("t1", "text-prompt", { label: "Story", text: "a knight's last quest" })
    const script = makeNode("generate-script", { prompt: "{Story}" })
    mockNodes = [script, story]
    mockEdges = [{ id: "e1", source: "t1", target: "n1", targetHandle: "prompt" }]
    mockResolveNodeInputs.mockReturnValue({})
    mockExtractNodeOutput.mockImplementation((node) => (node.id === "t1" ? "a knight's last quest" : undefined))
    mockRunScriptGeneration.mockResolvedValue(undefined)
    await executeNode(script, makeCtx())
    expect(mockRunScriptGeneration).toHaveBeenCalledWith("n1", "a knight's last quest", expect.anything(), {}, {})
  })
})

// ---------------------------------------------------------------------------
// generate-image
// ---------------------------------------------------------------------------

describe("generate-image", () => {
  it("refuses a palette or moodboard direction before anything is sent (a single-node Run cannot apply one yet)", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a cat" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    for (const direction of [
      { colorLook: "palette:0f9e8d7c-6b5a-4c3d-9e2f-1a2b3c4d5e6f" },
      { style: "moodboard:1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" },
    ]) {
      mockToastError.mockClear()
      const promise = executeNode(makeNode("generate-image", { direction }), makeCtx())
      promise.catch(() => {})
      await expect(promise).rejects.toThrow(/palette or moodboard/i)
      expect(mockToastError).toHaveBeenCalledWith(expect.stringMatching(/palettes or moodboards/i))
    }
    expect(mockRunImageGeneration).not.toHaveBeenCalled()
  })

  it("still runs a node whose direction holds only catalog values", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a cat" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(makeNode("generate-image", { direction: { style: "anime" } }), makeCtx())
    expect(mockRunImageGeneration).toHaveBeenCalledTimes(1)
  })

  // The editor assembles with the shared assembler, which used to trim a
  // node's attached images to the model's limit, so 11 on FLUX 3 Klein ran as
  // 10. A model that refuses images over its limit is no longer trimmed: the
  // request carries all 11 and the route refuses it, saying how many to remove,
  // before anything is reserved.
  it("sends every attached image on FLUX 3 Klein, so an 11th is refused rather than left out", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a still life" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.test/attached-${i + 1}.png`)
    const extraRefs = (n: number) => urls(n).map((url) => ({ url, description: "a look" }))
    await executeNode(makeNode("generate-image", { provider: "flux-3-klein", extraRefs: extraRefs(11) }), makeCtx())
    expect(mockRunImageGeneration.mock.calls.at(-1)?.[3]).toEqual(urls(11))
    // Every other model keeps its trim (Nano Banana Pro takes 8).
    await executeNode(makeNode("generate-image", { provider: "nano-banana-pro", extraRefs: extraRefs(9) }), makeCtx())
    expect(mockRunImageGeneration.mock.calls.at(-1)?.[3]).toEqual(urls(8))
  })

  // The editor's Run of one node is a request to the route, so a model with a
  // request image limit of its own is not trimmed either (decided 2026-11-14):
  // 12 attached images on Seedream 5.5 used to run as 10. The route refuses
  // them, saying how many to remove; a workflow run still sends the first 10.
  it("sends every attached image on a model with a request limit of its own, so the route refuses the count", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a still life" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://cdn.test/attached-${i + 1}.png`)
    const extraRefs = (n: number) => urls(n).map((url) => ({ url, description: "a look" }))
    await executeNode(makeNode("generate-image", { provider: "seedream-5-5", extraRefs: extraRefs(12) }), makeCtx())
    expect(mockRunImageGeneration.mock.calls.at(-1)?.[3]).toEqual(urls(12))
    await executeNode(makeNode("generate-image", { provider: "gpt-image-2-6-flare", extraRefs: extraRefs(18) }), makeCtx())
    expect(mockRunImageGeneration.mock.calls.at(-1)?.[3]).toEqual(urls(18))
  })

  // A Run on Kling Image 4.0 posts which character each reference came from,
  // so the route sends a character's views as ONE named subject (one item), as
  // a workflow run does. Every other model's request is unchanged.
  it("on Kling Image 4.0 the Run's request names each reference's character", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "two friends" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    const views = ["front", "side", "back", "smile"]
    const extraRefs = views.map((v) => ({ url: `https://cdn.test/kira-${v}.png`, characterSlug: "kira", variantSlug: v, variantDisplayName: v }))
    await executeNode(makeNode("generate-image", { provider: "kling-image-4", extraRefs }), makeCtx())
    const call = mockRunImageGeneration.mock.calls.at(-1)!
    expect(call[3]).toEqual(views.map((v) => `https://cdn.test/kira-${v}.png`))
    const inpaint = call[call.length - 1] as { referenceCharacters?: Array<{ url: string; characterSlug: string }> }
    expect(inpaint.referenceCharacters?.map((r) => [r.url, r.characterSlug])).toEqual(views.map((v) => [`https://cdn.test/kira-${v}.png`, "kira"]))
    // Another model sends no such list.
    await executeNode(makeNode("generate-image", { provider: "seedream-5-5", extraRefs }), makeCtx())
    const other = mockRunImageGeneration.mock.calls.at(-1)!
    expect((other[other.length - 1] as { referenceCharacters?: unknown } | undefined)?.referenceCharacters).toBeUndefined()
  })

  it("rejects with 'No prompt' when no prompt available", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("generate-image", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runImageGeneration with prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a cat" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(makeNode("generate-image", {}), makeCtx())
    expect(mockRunImageGeneration).toHaveBeenCalledWith(
      "n1",
      "a cat",
      expect.anything(),
      undefined,
      "gpt-image-2",
      // aspect ratio — unset is Auto (nodeAspectRatio), as the dropdown shows it.
      "auto",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // identity — undefined when no upstream Character has
      // injectIdentityInPrompts enabled.
      undefined,
      // internalLora — undefined when no wired trained character.
      undefined,
      // idempotencyKey — undefined here because makeCtx() doesn't set
      // ctx.idempotencyKey; only set by click handlers.
      undefined,
      // inpaint (trailing arg) — undefined when the node has no mask / base /
      // strength / guidanceScale set.
      undefined,
    )
  })

  it("sends the output format and its levers on the inpaint options, as the background", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a cat" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(
      makeNode("generate-image", { provider: "gpt-image-2-6-flare", outputFormat: "gif", gifFrames: 12, gifFrameDurationMs: 150 }),
      makeCtx(),
    )
    expect(mockRunImageGeneration.mock.calls[0]![16]).toMatchObject({ outputFormat: "gif", gifFrames: 12, gifFrameDurationMs: 150 })
    mockRunImageGeneration.mockClear()
    await executeNode(makeNode("generate-image", { provider: "gpt-image-2-6-flare", outputFormat: "svg", svgLevel: "max" }), makeCtx())
    expect(mockRunImageGeneration.mock.calls[0]![16]).toMatchObject({ outputFormat: "svg", svgLevel: "max" })
  })

  it("uses overridePrompt when provided", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "original" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(
      makeNode("generate-image", {}),
      makeCtx(),
      "override prompt",
    )
    expect(mockRunImageGeneration).toHaveBeenCalledWith(
      "n1",
      "override prompt",
      expect.anything(),
      undefined,
      "gpt-image-2",
      // aspect ratio — unset is Auto (nodeAspectRatio), as the dropdown shows it.
      "auto",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // identity.
      undefined,
      // internalLora.
      undefined,
      // idempotencyKey.
      undefined,
      // inpaint (trailing arg) — undefined: no mask / base / strength / guidance.
      undefined,
    )
  })

  it("does NOT truncate a 2500-char prompt for a 5000-cap provider (not the old 2000)", async () => {
    // Regression (2026-06-13): the old hardcoded 2000 cut severed the appended
    // cinematography/picker hints + negative on long prompts. The assembler now
    // caps at the PER-PROVIDER max (flux = 5000), so 2500 passes untouched.
    const longPrompt = "x".repeat(2500)
    mockResolveNodeInputs.mockReturnValue({ prompt: longPrompt })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(makeNode("generate-image", { provider: "flux" }), makeCtx())
    const calledPrompt = mockRunImageGeneration.mock.calls[0][1] as string
    expect(calledPrompt).toBe(longPrompt)
  })

  it("truncates to the per-provider cap (flux = 5000)", async () => {
    const huge = "x".repeat(6000)
    mockResolveNodeInputs.mockReturnValue({ prompt: huge })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(makeNode("generate-image", { provider: "flux" }), makeCtx())
    const calledPrompt = mockRunImageGeneration.mock.calls[0][1] as string
    expect(calledPrompt.length).toBe(5000)
    expect(calledPrompt.endsWith("...")).toBe(true)
  })

  it("respects a higher per-provider cap (nano-banana-2 = 20000)", async () => {
    const huge = "x".repeat(6000)
    mockResolveNodeInputs.mockReturnValue({ prompt: huge })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(makeNode("generate-image", { provider: "nano-banana-2" }), makeCtx())
    const calledPrompt = mockRunImageGeneration.mock.calls[0][1] as string
    expect(calledPrompt).toBe(huge) // 6000 < 20000 → untruncated
  })

  it("resolves @character:N:variant mentions when a Character is wired upstream", async () => {
    // Parity test with image-to-image — same user scenario. generate-image
    // already built connectedReferences inline before the fix, so this test
    // documents the parity expectation between the two node-type branches.
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/laughing.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [
          { name: "smile", url: "http://shira/smile.png" },
          { name: "laughing", url: "http://shira/laughing.png" },
        ],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const genNode = makeNode("generate-image", {
      prompt: "@shira:1:smile with friend, @shira:2:laughing laughs at a joke",
      provider: "nano-banana-pro",
    })
    mockNodes = [shiraNode, genNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])

    await executeNode(genNode, makeCtx())

    const callArgs = mockRunImageGeneration.mock.calls[0]
    const passedPrompt = callArgs[1] as string
    const passedRefs = callArgs[3] as string[] | undefined

    expect(passedRefs).toBeDefined()
    expect(passedRefs).toContain("http://shira/smile.png")
    expect(passedRefs).toContain("http://shira/laughing.png")
    // Canonical NOT in refs because shira was @-mentioned.
    expect(passedRefs).not.toContain("http://shira/portrait.png")
    expect(passedPrompt).not.toMatch(/@shira:1:smile\b/)
    expect(passedPrompt).not.toMatch(/@shira:2:laughing\b/)
  })

  it("allows empty user prompt when a wired Character fills the assembled prompt (canonical fallback)", async () => {
    // User scenario: a Character node "kira" is wired into a generate-image
    // node, but the user typed NOTHING in the prompt field. The pre-fix code
    // rejected this with "no prompt — type one or connect a cinematography
    // source", but a wired Character contributes a canonical URL + identity
    // directive via Phase 0 in `buildImagePrompt`. The assembled prompt has
    // plenty of content even with empty user input — so the node should run.
    const kiraNode: WorkflowNode = nodeOf("char-kira", "character", {
        label: "kira",
        characterName: "kira",
        sourceImageUrl: "http://kira/portrait.png",
        defaultAssetUrl: "http://kira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://kira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    // No prompt — user typed nothing.
    const genNode = makeNode("generate-image", { provider: "nano-banana-pro" })
    mockNodes = [kiraNode, genNode]
    mockEdges = [workflowEdge("char-kira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://kira/portrait.png"],
    })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])

    // Should NOT throw — the assembled prompt has the canonical fallback block.
    await executeNode(genNode, makeCtx())

    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockRunImageGeneration).toHaveBeenCalled()
    const callArgs = mockRunImageGeneration.mock.calls[0]
    const passedPrompt = callArgs[1] as string
    // Canonical fallback directive must appear in the assembled prompt.
    expect(passedPrompt).toContain("kira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
    expect(passedPrompt).toContain("young woman, brown eyes")
  })

  it("allows empty user prompt with @-mention when a Character is wired upstream", async () => {
    // Variant of the canonical fallback test: user typed only "@kira:1:smile"
    // (no other words). The assembled prompt has identity directives even
    // though the literal user input has no descriptive content.
    const kiraNode: WorkflowNode = nodeOf("char-kira", "character", {
        label: "kira",
        characterName: "kira",
        sourceImageUrl: "http://kira/portrait.png",
        defaultAssetUrl: "http://kira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://kira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const genNode = makeNode("generate-image", {
      prompt: "@kira:1:smile",
      provider: "nano-banana-pro",
    })
    mockNodes = [kiraNode, genNode]
    mockEdges = [workflowEdge("char-kira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://kira/portrait.png"],
    })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])

    await executeNode(genNode, makeCtx())

    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockRunImageGeneration).toHaveBeenCalled()
    const callArgs = mockRunImageGeneration.mock.calls[0]
    const passedPrompt = callArgs[1] as string
    // Literal mention must be replaced.
    expect(passedPrompt).not.toMatch(/@kira:1:smile\b/)
  })
})

// ---------------------------------------------------------------------------
// Unwired `{image:N}` reference tokens (generate-image / modify-image)
//
// A token with no image at its position follows the video rule: a labelled one
// becomes its label, an unlabelled one is dropped. The orchestrator's twin is
// `payload-builder-unwired-image-tokens.test.ts` — same prompts, same
// expected text.
// ---------------------------------------------------------------------------

describe("unwired {image:N} reference tokens", () => {
  const CREATOR_AT_HOME =
    "Waist-up photo of {image:1:person}, an adult, standing at home in front of a plain wall, arms relaxed, empty hands."
  const CREATOR_UNWIRED =
    "Waist-up photo of person, an adult, standing at home in front of a plain wall, arms relaxed, empty hands."

  it("generate-image with nothing wired sends the label, not the raw token", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunImageGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-image", { prompt: CREATOR_AT_HOME, provider: "nano-banana-pro" }),
      makeCtx(),
    )
    expect(mockRunImageGeneration.mock.calls[0][1]).toBe(CREATOR_UNWIRED)
    expect(mockRunImageGeneration.mock.calls[0][3]).toBeUndefined()
  })

  it("generate-image with nothing wired drops an unlabelled token", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunImageGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-image", {
        prompt: "remove persons faces from {image:1}, keep everything else the same",
        provider: "gpt-image-2",
      }),
      makeCtx(),
    )
    expect(mockRunImageGeneration.mock.calls[0][1]).toBe(
      "remove persons faces from , keep everything else the same",
    )
  })

  it("generate-image with the photo wired binds the token exactly as before", async () => {
    const upload: WorkflowNode = nodeOf("up-1", "upload-image", { label: "Photo", imageUrl: "http://photo.png" })
    const gen = makeNode("generate-image", { prompt: CREATOR_AT_HOME, provider: "nano-banana-pro" })
    mockNodes = [upload, gen]
    mockEdges = [workflowEdge("up-1", "n1")]
    mockResolveNodeInputs.mockReturnValue({ referenceImageUrls: ["http://photo.png"] })
    mockRunImageGeneration.mockResolvedValue(undefined)
    await executeNode(gen, makeCtx())
    expect(mockRunImageGeneration.mock.calls[0][1]).toBe(
      "Use these references for the output image:\n" +
        "- Image 1 (person) — match exactly. Maintain perfect likeness (face, body proportions, distinctive features).\n\n" +
        "Compose them naturally into a single image: Waist-up photo of Image 1 (person), an adult, standing at home in front of a plain wall, arms relaxed, empty hands.",
    )
    expect(mockRunImageGeneration.mock.calls[0][3]).toEqual(["http://photo.png"])
  })

  it("modify-image: the wired reference binds, the token past it drops to its label", async () => {
    // The first wired image is the image being modified; `{image:N}` numbers
    // the references after it, so only `{image:1}` has an image here.
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://main.png", "http://hat.png"],
    })
    mockRunModifyImage.mockResolvedValue(undefined)
    await executeNode(
      makeNode("modify-image", {
        prompt: "the woman wears {image:1:hat} and {image:2:scarf}",
        provider: "nano-banana",
      }),
      makeCtx(),
    )
    const [, imageUrl, prompt, , , refs] = mockRunModifyImage.mock.calls[0] as [
      string, string, string, unknown, string, string[] | undefined,
    ]
    expect(imageUrl).toBe("http://main.png")
    expect(prompt).toBe(
      "Use these references for the output image:\n- Image 1 (hat) — match exactly.\n\n" +
        "Compose them naturally into a single image: the woman wears Image 1 (hat) and scarf",
    )
    expect(refs).toEqual(["http://hat.png"])
  })
})

// ---------------------------------------------------------------------------
// upscale-image
// ---------------------------------------------------------------------------

describe("upscale-image", () => {
  beforeEach(() => {
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    mockRunUpscaleImage.mockResolvedValue(undefined)
  })

  const sentFactor = (): unknown => (mockRunUpscaleImage.mock.calls.at(-1)![4] as Record<string, unknown>).upscaleFactor

  it("a Grok task-chained edit op (a retired Edit Image node's) is refused, never sent as an upscale", async () => {
    mockRunUpscaleImage.mockClear()
    mockToastError.mockClear()
    const promise = executeNode(makeNode("upscale-image", { provider: "grok-2-edit" }), makeCtx())
    await expect(promise).rejects.toThrow("grok-2-edit is not an upscale")
    expect(mockRunUpscaleImage).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("grok-2-edit"))
  })

  it("a Recraft node's own 4 is sent as it always was", async () => {
    await executeNode(makeNode("upscale-image", { provider: "recraft-upscale", upscaleFactor: "4" }), makeCtx())
    expect(sentFactor()).toBe("4")
  })

  it("a Nodaro Image Upscale 8x left on Recraft (the dropdown hidden) sends no factor", async () => {
    await executeNode(makeNode("upscale-image", { provider: "recraft-upscale", upscaleFactor: "8" }), makeCtx())
    expect(mockRunUpscaleImage.mock.calls.at(-1)![3]).toBe("recraft-upscale")
    expect(sentFactor()).toBeUndefined()
  })

  it("a node with no model runs as Recraft and sends no 8 either", async () => {
    await executeNode(makeNode("upscale-image", { upscaleFactor: "8" }), makeCtx())
    expect(sentFactor()).toBeUndefined()
  })

  it("a factor the model takes is sent; a stale one on Topaz is sent as the 2 its run renders", async () => {
    await executeNode(makeNode("upscale-image", { provider: "nodaro-image-upscale", upscaleFactor: "8" }), makeCtx())
    expect(sentFactor()).toBe("8")
    await executeNode(makeNode("upscale-image", { provider: "topaz-image-upscale", upscaleFactor: "8" }), makeCtx())
    expect(sentFactor()).toBe("2")
  })
})

// ---------------------------------------------------------------------------
// modify-image
// ---------------------------------------------------------------------------

// The cases Image to Image (retired, loaded as Modify Image) covered, on the node that runs them.
describe("modify-image", () => {
  it("rejects when no input image", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("modify-image", { prompt: "transform" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No input image")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no transformation prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://img.png",
    })
    const promise = executeNode(
      makeNode("modify-image", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow(
      "Transformation prompt is required",
    )
    expect(mockToastError).toHaveBeenCalled()
  })

  it("passes the background setting to runModifyImage", async () => {
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    mockRunModifyImage.mockResolvedValue(undefined)
    await executeNode(
      makeNode("modify-image", { prompt: "make it blue", provider: "gpt-image-2-6-flare-i2i", background: "transparent" }),
      makeCtx(),
    )
    expect(mockRunModifyImage.mock.calls[0]![6]).toMatchObject({ background: "transparent" })
  })

  it("passes the output format and its levers to runModifyImage", async () => {
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    mockRunModifyImage.mockResolvedValue(undefined)
    await executeNode(
      makeNode("modify-image", { prompt: "make it move", provider: "gpt-image-2-6-flare-i2i", outputFormat: "gif", gifFrames: 6, gifFrameDurationMs: 90 }),
      makeCtx(),
    )
    expect(mockRunModifyImage.mock.calls[0]![6]).toMatchObject({ outputFormat: "gif", gifFrames: 6, gifFrameDurationMs: 90 })
  })

  it("passes the output format and its levers to runModifyImage", async () => {
    mockResolveNodeInputs.mockReturnValue({ referenceImageUrls: ["http://img.png"] })
    mockRunModifyImage.mockResolvedValue(undefined)
    await executeNode(
      makeNode("modify-image", { prompt: "trace it", provider: "gpt-image-2-6-sunburst-i2i", outputFormat: "svg", svgLevel: "detailed" }),
      makeCtx(),
    )
    expect(mockRunModifyImage.mock.calls[0]![6]).toMatchObject({ outputFormat: "svg", svgLevel: "detailed" })
  })

  it("calls runModifyImage with correct args", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://img.png",
    })
    mockRunModifyImage.mockResolvedValue(undefined)
    await executeNode(
      makeNode("modify-image", {
        prompt: "make it blue",
        provider: "nano-banana",
      }),
      makeCtx(),
    )
    expect(mockRunModifyImage).toHaveBeenCalledWith(
      "n1",
      "http://img.png",
      "make it blue",
      expect.anything(),
      "nano-banana",
      undefined,
      expect.anything(),
    )
  })

  it("resolves @character:N:variant mentions when a Character is wired upstream (bug fix)", async () => {
    // User scenario: a Character node "shira" wired upstream of image-to-image.
    // shira has expressions "smile" and "laughing", and defaultAssetUrl set to
    // the "laughing" URL via the studio's ★ button. User types the prompt:
    //   "@shira:1:smile with friend, @shira:2:laughing laughs at a joke"
    // Expected: BOTH smile + laughing variant URLs attach as referenceImageUrls,
    // and the literal @-mention tokens are replaced by the resolved directives.
    //
    // Before the fix, the i2i path called `buildImagePrompt` WITHOUT a
    // `connectedReferences` array, so Phase 0 mention resolution never fired
    // and the @-mention tokens stayed in the prompt verbatim with NO variant
    // URLs attached.
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/laughing.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [
          { name: "smile", url: "http://shira/smile.png" },
          { name: "laughing", url: "http://shira/laughing.png" },
        ],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const i2iNode = makeNode("modify-image", {
      prompt: "@shira:1:smile with friend, @shira:2:laughing laughs at a joke",
      provider: "nano-banana",
    })
    mockNodes = [shiraNode, i2iNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    // The input resolver pushes shira's URL into inputs.referenceImageUrls.
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunModifyImage.mockResolvedValue(undefined)

    await executeNode(i2iNode, makeCtx())

    // shira's portrait becomes the main `imageUrl` (first wired image is the
    // i2i input). The variant URLs must appear as `referenceImageUrls`.
    const callArgs = mockRunModifyImage.mock.calls[0]
    const passedImageUrl = callArgs[1] as string
    const passedPrompt = callArgs[2] as string
    const passedRefs = callArgs[5] as string[] | undefined

    expect(passedImageUrl).toBe("http://shira/portrait.png")
    expect(passedRefs).toBeDefined()
    expect(passedRefs).toContain("http://shira/smile.png")
    expect(passedRefs).toContain("http://shira/laughing.png")
    // Canonical NOT attached because the character was @-mentioned.
    // (Phase 0's per-character contract: mentioned → only mentioned variants).
    // The portrait URL IS still passed as the main imageUrl, but should NOT
    // appear in the references list.
    expect(passedRefs).not.toContain("http://shira/portrait.png")
    // Literal @-mention tokens were replaced — they must not survive into the
    // final prompt verbatim.
    expect(passedPrompt).not.toMatch(/@shira:1:smile\b/)
    expect(passedPrompt).not.toMatch(/@shira:2:laughing\b/)
    // Only the FIRST mention of a character emits a directive (existing dedup
    // behavior in resolveCharacterMentions). With two `@shira:N:variant`
    // tokens, only `Image 1 (shira)` is emitted.
    expect(passedPrompt).toContain("Image 1 (shira)")
  })

  // The request the run sends comes from the shared assembly the canvas count
  // reads too (`assembleModifyImagePrompt`): pinned whole, written by the
  // inline code it replaced, so nothing sent changed — the main image, the
  // prompt and every reference (a mentioned wired Character, an attached
  // character, an attached image and the node's own reference image).
  it("sends the same request with every kind of reference on the node", async () => {
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://shira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const i2iNode = makeNode("modify-image", {
      prompt: "@shira:1:smile holds the cup",
      promptPrefix: "Warm light.",
      promptSuffix: "Keep the background.",
      provider: "nano-banana-3",
      referenceImageUrl: "http://own/ref.png",
      characterDefinitionIds: ["def-mira"],
      extraRefs: [{ id: "x1", url: "http://extra/hat.png", description: "the hat" }],
    })
    mockNodes = [shiraNode, i2iNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockCharacterDefinitions = [{ id: "def-mira", name: "Mira", type: "reference", referenceImageUrl: "http://mira/ref.png" }]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://photo/main.png", "http://shira/portrait.png", "http://wired/second.png"],
      wiredPictures: [["photo", "http://photo/main.png"], ["char-shira", "http://shira/portrait.png"], ["second", "http://wired/second.png"]].map(([source, url]) => ({
        wireId: source === "char-shira" ? mockEdges[0].id : source, sourceId: source, targetHandle: null, url,
      })),
    })
    mockRunModifyImage.mockResolvedValue(undefined)

    await executeNode(i2iNode, makeCtx())

    const callArgs = mockRunModifyImage.mock.calls[0]!
    expect({ imageUrl: callArgs[1], prompt: callArgs[2], provider: callArgs[4], refs: callArgs[5] }).toMatchInlineSnapshot(`
      {
        "imageUrl": "http://photo/main.png",
        "prompt": "Use these characters:
      - Image 1 (shira) — young woman, brown eyes. The subject must remain exactly the same person — preserve 100% facial identity, bone structure, skin tone, proportions, and all unique features. Do not alter eyes, nose, mouth, or facial shape. Maintain natural skin texture, including pores and imperfections.
      - Image 2 (Mira). The subject must remain exactly the same person — preserve 100% facial identity, bone structure, skin tone, proportions, and all unique features. Do not alter eyes, nose, mouth, or facial shape. Maintain natural skin texture, including pores and imperfections.
      - Image 3 (reference): the hat.

      Warm light. shira holds the cup Keep the background.",
        "provider": "nano-banana-3",
        "refs": [
          "http://shira/smile.png",
          "http://mira/ref.png",
          "http://extra/hat.png",
          "http://own/ref.png",
          "http://wired/second.png",
        ],
      }
    `)
  })

  it("attaches canonical fallback when a Character is wired upstream WITHOUT any @-mention", async () => {
    // Canonical fallback behavior: even when the user types no @-mention, a
    // wired Character still contributes its canonical URL + a strong identity
    // directive (mirrors the pre-mention-feature auto-attach behavior). Per
    // i2i semantics, the canonical URL is consumed as the main imageUrl, so
    // referenceImageUrls is empty here — but the directive must appear in the
    // prompt.
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/laughing.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://shira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const i2iNode = makeNode("modify-image", {
      prompt: "make her dance in the rain",
      provider: "nano-banana",
    })
    mockNodes = [shiraNode, i2iNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunModifyImage.mockResolvedValue(undefined)

    await executeNode(i2iNode, makeCtx())

    const callArgs = mockRunModifyImage.mock.calls[0]
    const passedPrompt = callArgs[2] as string

    // Canonical fallback directive must appear in the prompt.
    expect(passedPrompt).toContain("shira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
    expect(passedPrompt).toContain("young woman, brown eyes")
  })

  it("allows empty user prompt when a wired Character fills the assembled prompt (canonical fallback)", async () => {
    // Empty user prompt + wired Character → canonical fallback fills the
    // assembled prompt. The pre-fix code rejected with "transformation prompt
    // is required" before `buildImagePrompt` ran. Now the check runs AFTER
    // assembly, so a wired Character can supply the prompt entirely.
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://shira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    // No prompt — user typed nothing.
    const i2iNode = makeNode("modify-image", { provider: "nano-banana" })
    mockNodes = [shiraNode, i2iNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://input.png",
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunModifyImage.mockResolvedValue(undefined)

    await executeNode(i2iNode, makeCtx())

    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockRunModifyImage).toHaveBeenCalled()
    const callArgs = mockRunModifyImage.mock.calls[0]
    const passedPrompt = callArgs[2] as string
    expect(passedPrompt).toContain("shira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
    expect(passedPrompt).toContain("young woman, brown eyes")
  })

  it("rejects when user prompt is empty AND no character/cinematography wired", async () => {
    // Negative case: with no wired Character, no @-mention, no cinematography,
    // and an empty user prompt, the assembled prompt is empty — so the
    // post-assembly check must still reject. Guards against the fix loosening
    // the check too much.
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://img.png",
    })
    const promise = executeNode(
      makeNode("modify-image", { provider: "nano-banana" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow(
      "Transformation prompt is required",
    )
    expect(mockToastError).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// image-to-video
// ---------------------------------------------------------------------------

describe("image-to-video", () => {
  it("rejects when no start frame", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("image-to-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No start frame image")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runVideoGeneration with startFrameUrl", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://frame.png",
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("image-to-video", {}), makeCtx())
    expect(mockRunVideoGeneration).toHaveBeenCalledWith(
      "n1",
      "http://frame.png",
      expect.anything(),
      undefined, // endFrameUrl
      undefined, // audioUrl
      // The node stores no model: the request names the one it shows, at its
      // own length, ratio and size (video-node-no-model-run.test.ts).
      "seedance-2-fast", // provider
      undefined, // generateAudio
      4, // duration
      "", // prompt — computeNodePrompt returns "" (not undefined) when nothing is set
      undefined,
      undefined,
      "adaptive", // aspectRatio
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "480p", // resolution
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({
        referenceVideoUrls: undefined,
        referenceAudioUrls: undefined,
        webSearch: undefined,
        nsfwChecker: undefined,
      }),
      // idempotencyKey (trailing arg).
      undefined,
    )
  })

  it("forwards attachReferenceVideoVariant + attachToCharacterId to runVideoGeneration when a variant is set and a Character is wired", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://frame.png",
      attachToCharacterId: "char-db-1",
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(
      makeNode("image-to-video", { attachReferenceVideoVariant: "happy" }),
      makeCtx(),
    )

    const extras = mockRunVideoGeneration.mock.calls[0][24] as Record<string, unknown>
    expect(extras.attachReferenceVideoVariant).toBe("happy")
    expect(extras.attachToCharacterId).toBe("char-db-1")
  })

  it("does NOT forward attach fields when no variant label is set", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://frame.png",
      attachToCharacterId: "char-db-1", // character wired, but save not enabled
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(makeNode("image-to-video", {}), makeCtx())

    const extras = mockRunVideoGeneration.mock.calls[0][24] as Record<string, unknown>
    expect(extras.attachReferenceVideoVariant).toBeUndefined()
    expect(extras.attachToCharacterId).toBeUndefined()
  })

  it("trims a whitespace-only variant to nothing (no attach)", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://frame.png",
      attachToCharacterId: "char-db-1",
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(
      makeNode("image-to-video", { attachReferenceVideoVariant: "   " }),
      makeCtx(),
    )

    const extras = mockRunVideoGeneration.mock.calls[0][24] as Record<string, unknown>
    expect(extras.attachReferenceVideoVariant).toBeUndefined()
    expect(extras.attachToCharacterId).toBeUndefined()
  })

  it("resolves @character:N:variant mentions when a Character is wired upstream", async () => {
    // Frontend = backend parity test. User scenario: a Character node "shira"
    // wired upstream of image-to-video, with smile + laughing expressions.
    // Prompt: "@shira:1:smile @shira:2:laughing dancing".
    // Expected: smile URL slots as startFrame (no upstream frame wired), laughing
    // URL appears in referenceImageUrls, prompt has the resolved directive block.
    // Mirrors the orchestrator's `resolveVideoPromptMentions` behavior so single-
    // node frontend execution matches workflow-orchestrator output exactly.
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [
          { name: "smile", url: "http://shira/smile.png" },
          { name: "laughing", url: "http://shira/laughing.png" },
        ],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const i2vNode = makeNode("image-to-video", {
      prompt: "@shira:1:smile @shira:2:laughing dancing",
    })
    mockNodes = [shiraNode, i2vNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    // The input resolver pushes shira's URL into inputs.referenceImageUrls.
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(i2vNode, makeCtx())

    const callArgs = mockRunVideoGeneration.mock.calls[0]
    const passedStartFrame = callArgs[1] as string
    const passedPrompt = callArgs[8] as string
    const passedRefs = callArgs[22] as string[] | undefined

    // First mention URL becomes the start frame (no upstream frame was wired).
    expect(passedStartFrame).toBe("http://shira/smile.png")
    // Second mention URL appears in referenceImageUrls alongside upstream URL.
    expect(passedRefs).toBeDefined()
    expect(passedRefs).toContain("http://shira/laughing.png")
    // The literal @-mention tokens are replaced.
    expect(passedPrompt).not.toMatch(/@shira:1:smile\b/)
    expect(passedPrompt).not.toMatch(/@shira:2:laughing\b/)
    // Only the FIRST mention emits a directive (dedup in resolveCharacterMentions).
    expect(passedPrompt).toContain("Image 1 (shira)")
  })

  it("attaches canonical fallback when a Character is wired upstream WITHOUT any @-mention", async () => {
    // Canonical fallback parity test: without any @-mention, the wired
    // Character contributes its canonical URL + identity directive (mirrors
    // the pre-mention auto-attach behavior + the backend orchestrator).
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://shira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const i2vNode = makeNode("image-to-video", {
      prompt: "make her dance in the rain",
    })
    mockNodes = [shiraNode, i2vNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(i2vNode, makeCtx())

    const callArgs = mockRunVideoGeneration.mock.calls[0]
    const passedStartFrame = callArgs[1] as string
    const passedPrompt = callArgs[8] as string

    // Canonical URL fills the start frame slot (no other source).
    expect(passedStartFrame).toBe("http://shira/portrait.png")
    // Canonical fallback directive must appear in the prompt.
    expect(passedPrompt).toContain("shira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
    expect(passedPrompt).toContain("young woman, brown eyes")
  })

  it("allows empty user prompt when a wired Character supplies the canonical fallback", async () => {
    // Empty user prompt + wired Character → canonical fallback fills the
    // assembled prompt. `resolveVideoPromptMentions` now handles
    // empty/undefined prompts and applies canonical fallback regardless,
    // so an i2v node with only a wired Character (no typed text) still runs.
    const kiraNode: WorkflowNode = nodeOf("char-kira", "character", {
        label: "kira",
        characterName: "kira",
        sourceImageUrl: "http://kira/portrait.png",
        defaultAssetUrl: "http://kira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [{ name: "smile", url: "http://kira/smile.png" }],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const i2vNode = makeNode("image-to-video", {}) // No prompt
    mockNodes = [kiraNode, i2vNode]
    mockEdges = [workflowEdge("char-kira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      // Provide a start frame so the i2v node has its required input.
      imageUrl: "http://input-frame.png",
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(i2vNode, makeCtx())

    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockRunVideoGeneration).toHaveBeenCalled()
    const callArgs = mockRunVideoGeneration.mock.calls[0]
    const passedPrompt = callArgs[8] as string
    // Canonical fallback directive must appear even though user typed nothing.
    expect(passedPrompt).toContain("kira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
  })
})

// ---------------------------------------------------------------------------
// video-to-video
// ---------------------------------------------------------------------------

describe("video-to-video", () => {
  it("rejects when no source video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("video-to-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No source video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runVideoToVideoGeneration with videoUrl", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockRunVideoToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("video-to-video", { provider: "wan" }), makeCtx())
    expect(mockRunVideoToVideoGeneration).toHaveBeenCalledWith(
      "n1",
      "http://vid.mp4",
      expect.anything(),
      "",
      "wan",
      // The clip Wan renders for a node that names none: 5 s at 1080p.
      expect.objectContaining({
        aspectRatio: undefined,
        audio: undefined,
        duration: "5",
        multiShots: undefined,
        referenceImageUrl: undefined,
        resolution: "1080p",
        seed: undefined,
      }),
    )
  })

  it.each([
    ["Wan 2.6: a length stored as a number, a size it does not render", { provider: "wan", v2vDuration: 10, v2vResolution: "480p" }, { duration: "10", resolution: "720p" }],
    ["Wan 2.6: a length it does not list", { provider: "wan", v2vDuration: "15", v2vResolution: "4k" }, { duration: "10", resolution: "1080p" }],
    ["Wan 2.6 Flash with sound", { provider: "wan-flash", v2vDuration: 5, audio: true }, { duration: "5", resolution: "1080p", audio: true }],
    ["Wan 2.7 VideoEdit", { provider: "wan-videoedit", v2vDuration: 10, v2vResolution: "480p", videoEditDuration: 5 }, { duration: undefined, resolution: "1080p", videoEditDuration: "5" }],
    ["Wan 2.7 VideoEdit: a saved length it does not take is the whole clip", { provider: "wan-videoedit", videoEditDuration: "0.5" }, { videoEditDuration: "0" }],
    ["HappyHorse Edit", { provider: "happyhorse-edit", v2vDuration: "15", v2vResolution: "480p" }, { duration: undefined, resolution: "720p" }],
    ["Runway Aleph, which takes neither", { provider: "runway-aleph", v2vDuration: 10, v2vResolution: "480p" }, { duration: undefined, resolution: undefined }],
  ] as const)("sends what the run is priced at — %s", async (_name, data, sent) => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockRunVideoToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("video-to-video", data as never), makeCtx())
    expect(mockRunVideoToVideoGeneration.mock.calls.at(-1)?.[5]).toMatchObject(sent)
  })

  it("resolves @character:N:variant mentions when a Character is wired upstream", async () => {
    // Frontend = backend parity test. v2v has only a single `referenceImageUrl`
    // slot, so only the first resolved mention URL fills it (extras dropped,
    // matching backend payload-builder.ts v2v handling).
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [
          { name: "smile", url: "http://shira/smile.png" },
        ],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const v2vNode = makeNode("video-to-video", {
      provider: "wan",
      prompt: "@shira:1:smile waving",
    })
    mockNodes = [shiraNode, v2vNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      // No upstream referenceImageUrls so the mention URL fills the slot.
    })
    mockRunVideoToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(v2vNode, makeCtx())

    const callArgs = mockRunVideoToVideoGeneration.mock.calls[0]
    const passedPrompt = callArgs[3] as string
    const passedOptions = callArgs[5] as { referenceImageUrl?: string }

    // First mention URL becomes the single referenceImageUrl.
    expect(passedOptions.referenceImageUrl).toBe("http://shira/smile.png")
    // Literal token replaced.
    expect(passedPrompt).not.toMatch(/@shira:1:smile\b/)
    expect(passedPrompt).toContain("Image 1 (shira)")
  })

  it("attaches canonical fallback when a Character is wired upstream WITHOUT any @-mention", async () => {
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const v2vNode = makeNode("video-to-video", {
      provider: "wan",
      prompt: "make her wave",
    })
    mockNodes = [shiraNode, v2vNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
    })
    mockRunVideoToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(v2vNode, makeCtx())

    const callArgs = mockRunVideoToVideoGeneration.mock.calls[0]
    const passedPrompt = callArgs[3] as string
    const passedOptions = callArgs[5] as { referenceImageUrl?: string }

    // Canonical URL fills the single referenceImageUrl slot (no other source).
    expect(passedOptions.referenceImageUrl).toBe("http://shira/portrait.png")
    expect(passedPrompt).toContain("shira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
    expect(passedPrompt).toContain("young woman, brown eyes")
  })

  // Task 6.1 follow-up #2: typed `negative` handle wins over config-panel
  // field for v2v's Wan video-edit param too (mirrors generate-video).
  it("forwards inputs.negativePrompt (wired negative handle) to the executor options", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      negativePrompt: "wired text",
    })
    mockRunVideoToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("video-to-video", { provider: "wan", negativePrompt: "stale data field" }),
      makeCtx(),
    )
    const callArgs = mockRunVideoToVideoGeneration.mock.calls[0]
    const passedOptions = callArgs[5] as { negativePrompt?: string }
    expect(passedOptions.negativePrompt).toBe("wired text")
  })

  // A node that stores no model runs the default, Seedance 2.5 edit: the same
  // text-to-video job in edit shape a node naming that model sends.
  it("a node with no model runs the Seedance 2.5 edit, never the route's own executor", async () => {
    const optionsFor = async (data: Record<string, unknown>) => {
      mockRunTextToVideoGeneration.mockClear()
      mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
      mockRunTextToVideoGeneration.mockResolvedValue(undefined)
      const v2vNode = makeNode("video-to-video", { prompt: "make it night", ...data })
      mockNodes = [v2vNode]
      mockEdges = []
      await executeNode(v2vNode, makeCtx())
      const [, prompt, , provider, options] = mockRunTextToVideoGeneration.mock.calls[0] as [string, string, unknown, string, Record<string, unknown>]
      return { prompt, provider, options }
    }
    // What a node saved under the former default carries: a length and a multi-shot switch.
    const bare = await optionsFor({ duration: 5, v2vDuration: "10", multiShots: true })
    const named = await optionsFor({ provider: "seedance-2-5" })
    expect(mockRunVideoToVideoGeneration).not.toHaveBeenCalled()
    expect(bare.provider).toBe("seedance-2-5")
    expect(bare.prompt).toBe("edit @video_1 as follows:\nmake it night")
    expect(bare.prompt).toBe(named.prompt)
    expect(bare.options).toEqual(named.options)
    expect(bare.options).toMatchObject({ aspectRatio: "adaptive", duration: -1, referenceVideoUrls: ["http://vid.mp4"] })
  })

  it("a restyle look with no typed prompt runs: the preset's own text is the instruction", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockRunTextToVideoGeneration.mockClear()
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    const v2vNode = makeNode("video-to-video", { provider: "seedance-2-5", promptPrefix: "Restyle as a flowing watercolor animation. Keep the original motion and composition." })
    mockNodes = [v2vNode]
    mockEdges = []
    await executeNode(v2vNode, makeCtx())
    const [, prompt, , provider] = mockRunTextToVideoGeneration.mock.calls[0] as [string, string, unknown, string]
    expect(provider).toBe("seedance-2-5")
    expect(prompt).toBe("edit @video_1 as follows:\nRestyle as a flowing watercolor animation. Keep the original motion and composition.")
  })

  it("a node with no model and no prompt is refused: the edit needs an instruction", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    const v2vNode = makeNode("video-to-video", {})
    mockNodes = [v2vNode]
    mockEdges = []
    mockRunTextToVideoGeneration.mockClear()
    const promise = executeNode(v2vNode, makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
    expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
    expect(mockRunVideoToVideoGeneration).not.toHaveBeenCalled()
  })

  // ── Seedance EDIT lane ──
  // Seedance has no v2v endpoint — it EDITS a reference video — so the node's
  // Seedance lane dispatches a TEXT-TO-VIDEO job in edit shape with the source
  // clip as reference video 1. Mirrors the orchestrator's
  // payload-builder.ts "video-to-video" + seedance branch.
  it("seedance-2-5: dispatches text-to-video in edit shape, source clip as @video_1", async () => {
    const v2vNode = makeNode("video-to-video", {
      provider: "seedance-2-5",
      prompt: "the woman wears {image:1}",
      v2vResolution: "480p",
      generateAudio: true,
      seed: 7,
    })
    mockNodes = [v2vNode]
    mockEdges = [
      workflowEdge("img-a", "n1", { targetHandle: "imageReferences" }),
      workflowEdge("img-b", "n1", { targetHandle: "imageReferences" }),
    ]
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      referenceImageUrls: ["http://a.png", "http://b.png"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(v2vNode, makeCtx())

    // The v2v ROUTE executor is never touched on this lane.
    expect(mockRunVideoToVideoGeneration).not.toHaveBeenCalled()
    const [nodeId, prompt, , provider, options] = mockRunTextToVideoGeneration.mock.calls[0] as [
      string, string, unknown, string, Record<string, unknown>,
    ]
    expect(nodeId).toBe("n1")
    expect(provider).toBe("seedance-2-5")
    // The edit instruction leads, `{video:1}` bound to the source clip.
    expect(prompt.startsWith("edit @video_1 as follows:\n")).toBe(true)
    expect(prompt).toContain("the woman wears")
    expect(options).toMatchObject({
      aspectRatio: "adaptive",
      duration: -1,
      resolution: "480p",
      generateAudio: true,
      seed: 7,
      // The source clip is the ONE reference video …
      referenceVideoUrls: ["http://vid.mp4"],
      // … and EVERY wired image ref rides along (not just slot 0).
      referenceImageUrls: ["http://a.png", "http://b.png"],
    })
  })

  it("seedance-2-5: the edit request says the source clip is the video to edit, as the workflow run does", async () => {
    // The whole options object: the edit shape, the node's levers, the clips
    // and the declared task type (payload-builder's "video-to-video" case
    // requests it the same way; the server declares it only for a 4–30 s clip).
    const v2vNode = makeNode("video-to-video", { provider: "seedance-2-5", prompt: "make it black and white", v2vResolution: "720p", seed: 3 })
    mockNodes = [v2vNode]
    mockEdges = []
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(v2vNode, makeCtx())

    const options = mockRunTextToVideoGeneration.mock.calls[0][4]
    expect(options).toStrictEqual({
      aspectRatio: "adaptive",
      duration: -1,
      resolution: "720p",
      generateAudio: undefined,
      seed: 3,
      referenceVideoUrls: ["http://vid.mp4"],
      referenceImageUrls: undefined,
      referenceAudioUrls: undefined,
      referenceTaskType: "edit",
    })
  })

  it("seedance-2-5: an already-instructed prompt is not double-prefixed", async () => {
    const v2vNode = makeNode("video-to-video", {
      provider: "seedance-2-5",
      prompt: "edit {video:1} as follows:\nmake it black and white",
    })
    mockNodes = [v2vNode]
    mockEdges = []
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(v2vNode, makeCtx())

    const prompt = mockRunTextToVideoGeneration.mock.calls[0][1] as string
    expect(prompt).toBe("edit @video_1 as follows:\nmake it black and white")
  })
})

// ---------------------------------------------------------------------------
// text-to-video
// ---------------------------------------------------------------------------

describe("text-to-video", () => {
  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("text-to-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runTextToVideoGeneration with prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a sunset" })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-video", {}), makeCtx())
    expect(mockRunTextToVideoGeneration).toHaveBeenCalledWith(
      "n1",
      "a sunset",
      expect.anything(),
      "seedance-2-fast",
      expect.objectContaining({
        // The length the default model is paired with: the one the node shows.
        duration: 4,
        // Seedance 2 defaults to "adaptive" when data.aspectRatio is unset
        // (output matches the wired input) — was 16:9.
        aspectRatio: "adaptive",
        // Default resolution = lowest available tier from MODEL_CATALOG
        // (per #2453). For seedance-2-fast that's "480p".
        resolution: "480p",
        generateAudio: true,
      }),
      // idempotencyKey (trailing arg) — undefined here because makeCtx()
      // doesn't set ctx.idempotencyKey.
      undefined,
    )
  })

  it("resolves @character:N:variant mentions when a Character is wired upstream", async () => {
    // Frontend = backend parity test. t2v has no `imageUrl` slot — all
    // resolved URLs become entries in referenceImageUrls, merged with whatever
    // upstream already provided. Mirrors backend payload-builder.ts t2v.
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [
          { name: "smile", url: "http://shira/smile.png" },
          { name: "laughing", url: "http://shira/laughing.png" },
        ],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const t2vNode = makeNode("text-to-video", {
      prompt: "@shira:1:smile @shira:2:laughing dancing",
    })
    mockNodes = [shiraNode, t2vNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(t2vNode, makeCtx())

    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    const passedPrompt = callArgs[1] as string
    const passedOptions = callArgs[4] as { referenceImageUrls?: string[] }

    // Both mention URLs appear in referenceImageUrls (merged with upstream).
    expect(passedOptions.referenceImageUrls).toBeDefined()
    expect(passedOptions.referenceImageUrls).toContain("http://shira/smile.png")
    expect(passedOptions.referenceImageUrls).toContain("http://shira/laughing.png")
    // Literal tokens replaced + directive emitted.
    expect(passedPrompt).not.toMatch(/@shira:1:smile\b/)
    expect(passedPrompt).not.toMatch(/@shira:2:laughing\b/)
    expect(passedPrompt).toContain("Image 1 (shira)")
  })

  it("attaches canonical fallback when a Character is wired upstream WITHOUT any @-mention", async () => {
    const shiraNode: WorkflowNode = nodeOf("char-shira", "character", {
        label: "shira",
        characterName: "shira",
        sourceImageUrl: "http://shira/portrait.png",
        defaultAssetUrl: "http://shira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    const t2vNode = makeNode("text-to-video", {
      prompt: "make her dance in the rain",
    })
    mockNodes = [shiraNode, t2vNode]
    mockEdges = [workflowEdge("char-shira", "n1")]
    mockResolveNodeInputs.mockReturnValue({
      referenceImageUrls: ["http://shira/portrait.png"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(t2vNode, makeCtx())

    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    const passedPrompt = callArgs[1] as string
    const passedOptions = callArgs[4] as { referenceImageUrls?: string[] }

    // Canonical fallback directive must appear in the prompt.
    expect(passedPrompt).toContain("shira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
    expect(passedPrompt).toContain("young woman, brown eyes")
    // Canonical URL already in upstream refs, no dup.
    expect(passedOptions.referenceImageUrls).toBeDefined()
    expect(passedOptions.referenceImageUrls).toContain("http://shira/portrait.png")
  })

  it("allows empty user prompt when a wired Character supplies the canonical fallback", async () => {
    // Empty user prompt + wired Character → canonical fallback fills the
    // assembled prompt. Pre-fix code rejected with "no prompt" before mention
    // resolution ran. Now the check runs AFTER mention resolution +
    // canonical-fallback assembly, so an empty typed prompt still runs.
    const kiraNode: WorkflowNode = nodeOf("char-kira", "character", {
        label: "kira",
        characterName: "kira",
        sourceImageUrl: "http://kira/portrait.png",
        defaultAssetUrl: "http://kira/portrait.png",
        canonicalDescription: "young woman, brown eyes",
        expressions: [],
        poses: [],
        motions: [],
        angles: [],
        bodyAngles: [],
        lightingVariations: [],
      })
    // No prompt — user typed nothing.
    const t2vNode = makeNode("text-to-video", {})
    mockNodes = [kiraNode, t2vNode]
    mockEdges = [workflowEdge("char-kira", "n1")]
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(t2vNode, makeCtx())

    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockRunTextToVideoGeneration).toHaveBeenCalled()
    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    const passedPrompt = callArgs[1] as string
    expect(passedPrompt).toContain("kira")
    expect(passedPrompt).toContain("The subject must remain exactly the same person")
  })

  // Task 6.1 follow-up #2: typed `negative` handle wins over config-panel
  // field. The resolver populates inputs.negativePrompt when a Text Prompt is
  // wired to the `negative` typed handle. Single-node Run MUST honor that —
  // mirrors backend payload-builder generate-video (commit b75b2127).
  it("forwards inputs.negativePrompt (wired negative handle) to the executor", async () => {
    mockResolveNodeInputs.mockReturnValue({
      prompt: "a sunset",
      negativePrompt: "wired text",
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("text-to-video", { negativePrompt: "stale data field" }),
      makeCtx(),
    )
    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    const passedOptions = callArgs[4] as { negativePrompt?: string }
    // Wired text wins; the stale data field is the fallback.
    expect(passedOptions.negativePrompt).toBe("wired text")
  })

  it("falls back to data.negativePrompt when no negative handle wired", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a sunset" })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("text-to-video", { negativePrompt: "blurry, low quality" }),
      makeCtx(),
    )
    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    const passedOptions = callArgs[4] as { negativePrompt?: string }
    expect(passedOptions.negativePrompt).toBe("blurry, low quality")
  })

  // The t2v options used to branch per provider (Kling variants + Seedance 2
  // only), silently DROPPING referenceImageUrls / resolution / generateAudio
  // for everyone else — a gemini-omni-video node with a wired reference image
  // generated pure t2v without it. The options now mirror the backend
  // payload-builder: one field set forwarded for ALL providers (the route +
  // provider impls ignore what a model doesn't support).
  it("forwards upstream referenceImageUrls for gemini-omni-video (non-Kling/non-Seedance provider)", async () => {
    mockResolveNodeInputs.mockReturnValue({
      prompt: "a sunset",
      referenceImageUrls: ["http://cdn.example/ref-1.png"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("text-to-video", { provider: "gemini-omni-video", resolution: "1080p" }),
      makeCtx(),
    )
    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    expect(callArgs[3]).toBe("gemini-omni-video")
    const passedOptions = callArgs[4] as { referenceImageUrls?: string[]; resolution?: string }
    expect(passedOptions.referenceImageUrls).toEqual(["http://cdn.example/ref-1.png"])
    expect(passedOptions.resolution).toBe("1080p")
  })

  it("forwards upstream referenceImageUrls for VEO providers", async () => {
    mockResolveNodeInputs.mockReturnValue({
      prompt: "a sunset",
      referenceImageUrls: ["http://cdn.example/ref-veo.png"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("text-to-video", { provider: "veo3_lite" }),
      makeCtx(),
    )
    const passedOptions = mockRunTextToVideoGeneration.mock.calls[0][4] as { referenceImageUrls?: string[] }
    expect(passedOptions.referenceImageUrls).toEqual(["http://cdn.example/ref-veo.png"])
  })
})

// ---------------------------------------------------------------------------
// generate-video (negative handle parity — synthetic alias to t2v/i2v)
// ---------------------------------------------------------------------------

describe("generate-image — Settings input", () => {
  const settingsNodes = [
    workflowNode("ratio", "aspect-ratio", { label: "Aspect Ratio", ratio: "9:16" }),
    workflowNode("nb", "provider", { label: "Provider", category: "image", provider: "nano-banana" }),
    workflowNode("veo", "provider", { label: "Video model", category: "video", provider: "veo3_lite" }),
  ]
  const wire = (source: string) => ({ id: `e-${source}`, source, target: "n1", targetHandle: "settings" })

  it("runs the wired model at the wired ratio", async () => {
    const node = makeNode("generate-image", { provider: "nano-banana-pro", aspectRatio: "16:9" })
    mockNodes = [node, ...settingsNodes]
    mockEdges = [wire("ratio"), wire("nb")]
    mockResolveNodeInputs.mockReturnValue({ prompt: "a cat" })
    mockRunImageGeneration.mockResolvedValue(undefined)
    mockCollectAncestorRefs.mockReturnValue([])
    await executeNode(node, makeCtx())
    const call = mockRunImageGeneration.mock.calls[0]
    expect(call[4]).toBe("nano-banana")
    expect(call[5]).toBe("9:16")
  })

  it("refuses a wired video model before any request", async () => {
    const node = makeNode("generate-image", { provider: "nano-banana-pro" })
    mockNodes = [node, ...settingsNodes]
    mockEdges = [wire("veo")]
    mockResolveNodeInputs.mockReturnValue({ prompt: "a cat" })
    await expect(executeNode(node, makeCtx())).rejects.toThrow()
    expect(mockRunImageGeneration).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalled()
  })
})

describe("generate-video — Settings input", () => {
  const settingsNodes = [
    workflowNode("ratio", "aspect-ratio", { label: "Aspect Ratio", ratio: "4:5" }),
    workflowNode("len", "duration", { label: "Duration", seconds: 60 }),
    workflowNode("veo", "provider", { label: "Provider", category: "video", provider: "veo3_lite" }),
    workflowNode("img", "provider", { label: "Image model", category: "image", provider: "nano-banana" }),
  ]
  const wire = (source: string) => ({ id: `e-${source}`, source, target: "n1", targetHandle: "settings" })

  it("runs with the wired Aspect Ratio, Duration and Provider, fitted to the model", async () => {
    const node = makeNode("generate-video", { provider: "seedance-2-fast", duration: 4, aspectRatio: "16:9" })
    mockNodes = [node, ...settingsNodes]
    mockEdges = [wire("ratio"), wire("len"), wire("veo")]
    mockResolveNodeInputs.mockReturnValue({ prompt: "a sunset" })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(node, makeCtx())
    const call = mockRunTextToVideoGeneration.mock.calls[0]
    expect(call[3]).toBe("veo3_lite")
    // 60 s → VEO 3.1's longest length (4/6/8); 4:5 → its nearest ratio.
    expect(call[4]).toMatchObject({ duration: 8, aspectRatio: "9:16" })
  })

  it("refuses a wired Provider naming a model the node cannot run, before any request", async () => {
    const node = makeNode("generate-video", { provider: "seedance-2-fast" })
    mockNodes = [node, ...settingsNodes]
    mockEdges = [wire("img")]
    mockResolveNodeInputs.mockReturnValue({ prompt: "a sunset" })
    await expect(executeNode(node, makeCtx())).rejects.toThrow()
    expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
    expect(mockRunVideoGeneration).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalled()
  })
})

// The server takes a length as a whole number of seconds up to its limit. An import or an API may store "10", 5.5 or
// 90: the node shows, and is priced at, the seconds the run makes of it, and a workflow runs them.
describe("generate-video — the length sent is the one the node shows", () => {
  const sentLength = async (from: "text" | "frame", data: Record<string, unknown>) => {
    mockResolveNodeInputs.mockReturnValue(from === "frame" ? { imageUrl: "http://frame.png", prompt: "a sunset" } : { prompt: "a sunset" })
    mockRunVideoGeneration.mockClear().mockResolvedValue(undefined)
    mockRunTextToVideoGeneration.mockClear().mockResolvedValue(undefined)
    await executeNode(makeNode("generate-video", data), makeCtx())
    // runVideoGeneration's length is its positional argument 7.
    return from === "frame" ? mockRunVideoGeneration.mock.calls[0]?.[7] : (mockRunTextToVideoGeneration.mock.calls[0]?.[4] as { duration?: unknown }).duration
  }

  it.each(["text", "frame"] as const)("from a %s: one stored as text is the number it says", async (from) => {
    expect(await sentLength(from, { provider: "kling", duration: "10" })).toBe(10)
    expect(await sentLength(from, { provider: "minimax-h3", duration: "10s" })).toBe(10)
    expect(await sentLength(from, { provider: "kling", duration: 5 })).toBe(5)
    // Text that names no length is no length: the model's default runs, and is priced.
    expect(await sentLength(from, { provider: "kling", duration: "long" })).toBe(5)
    // None stored: none sent, the server takes that default itself.
    expect(await sentLength(from, { provider: "kling" })).toBeUndefined()
    // No model stored: the default one at its paired length.
    expect(await sentLength(from, {})).toBe(4)
  })

  it.each(["text", "frame"] as const)("from a %s: one no model renders is the nearest it does, and Auto stays Auto", async (from) => {
    expect(await sentLength(from, { provider: "bytedance-lite", duration: 90 })).toBe(10)
    expect(await sentLength(from, { provider: "kling", duration: 90 })).toBe(10)
    expect(await sentLength(from, { provider: "kling", duration: 5.5 })).toBe(5)
    expect(await sentLength(from, { provider: "kling", duration: 0 })).toBe(5)
    // At the node's size: LTX 2.3 Fast makes 10 s at most at 4k.
    expect(await sentLength(from, { provider: "ltx-2.3-fast", duration: 16, resolution: "4k" })).toBe(10)
    expect(await sentLength(from, { provider: "ltx-2.3-fast", duration: 16, resolution: "1080p" })).toBe(16)
    expect(await sentLength(from, { provider: "seedance-2-5", duration: -1 })).toBe(-1)
  })

  it.each(["text", "frame"] as const)("from a %s, every model: a length the server takes, the one shown", async (from) => {
    const lane = from === "frame" ? "image-to-video" : "text-to-video"
    const wrong: string[] = []
    for (const { value: provider } of VIDEO_GEN_MODELS) {
      // The run asks for its picture first.
      if (from === "text" && VIDEO_PROVIDERS_REQUIRING_IMAGE.has(provider)) continue
      for (const duration of [0, 1, 5.5, 90, "90"]) {
        const sent = await sentLength(from, { provider, duration })
        const taken = Number.isInteger(sent) && Number(sent) >= 1 && Number(sent) <= 60
        if (!taken || sent !== videoRunLength(provider, lane, { duration })) wrong.push(`${provider} ${JSON.stringify(duration)}: sent ${sent}`)
      }
    }
    expect(wrong).toEqual([])
  })
})

describe("generate-video — negative handle parity", () => {
  // generate-video is structurally aliased to text-to-video / image-to-video
  // at execute-node.ts:2014–2021 — the synthetic-node branch rewrites
  // `node.type` based on whether an image input was resolved. Both branches
  // now COMPOSE typed + wired negative (composeNegative) — the same auto-append
  // behavior as the prompt handle ("do the same for prompt and negative").

  it("text-to-video branch: composes typed + wired negative (composeNegative)", async () => {
    // No image inputs → synthetic alias resolves to text-to-video.
    mockResolveNodeInputs.mockReturnValue({
      prompt: "a sunset",
      negativePrompt: "wired text",
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-video", { negativePrompt: "typed field" }),
      makeCtx(),
    )
    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    const passedOptions = callArgs[4] as { negativePrompt?: string }
    expect(passedOptions.negativePrompt).toBe("typed field. wired text")
  })

  it("image-to-video branch: composes typed + wired negative (composeNegative)", async () => {
    // Image input present → synthetic alias resolves to image-to-video.
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://frame.png",
      negativePrompt: "wired text",
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-video", { negativePrompt: "typed field" }),
      makeCtx(),
    )
    const callArgs = mockRunVideoGeneration.mock.calls[0]
    // runVideoGeneration positional arg: negativePrompt is index 15.
    const passedNegative = callArgs[15] as string | undefined
    expect(passedNegative).toBe("typed field. wired text")
  })
})

describe("generate-video — reference images + mode-alias dispatch", () => {
  it("gemini-omni-video with ONLY a reference image stays t2v and forwards the ref", async () => {
    // The user-reported bug: a wired reference image (no start frame) routed
    // to t2v and the ref was dropped — Gemini generated without the image.
    // Refs don't flip the mode (matches backend payload-builder), but they
    // MUST ride along in the t2v request.
    mockResolveNodeInputs.mockReturnValue({
      prompt: "animate this character",
      referenceImageUrls: ["http://cdn.example/character.png"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-video", { provider: "gemini-omni-video" }),
      makeCtx(),
    )
    expect(mockRunVideoGeneration).not.toHaveBeenCalled()
    const callArgs = mockRunTextToVideoGeneration.mock.calls[0]
    expect(callArgs[3]).toBe("gemini-omni-video")
    const passedOptions = callArgs[4] as { referenceImageUrls?: string[] }
    expect(passedOptions.referenceImageUrls).toEqual(["http://cdn.example/character.png"])
  })

  it("gemini-omni-flash with a wired source VIDEO routes to image-to-video (its V2V mode)", async () => {
    // The Gemini Omni FAMILY override: a reference video is a V2V source, so it
    // flips the dispatch to i2v exactly as it does for gemini-omni-video. Left
    // as a literal id, a flash node with a source clip fell to text-to-video,
    // `video_list` never reached the payload and the trim inputs were ignored.
    // A reference IMAGE rides along; reference images alone do NOT flip the
    // mode, so this run reaching i2v is proof the VIDEO ref did it.
    mockResolveNodeInputs.mockReturnValue({
      prompt: "restyle this shot",
      referenceVideoUrls: ["http://cdn.example/source.mp4"],
      referenceImageUrls: ["http://cdn.example/look.png"],
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-video", { provider: "gemini-omni-flash" }),
      makeCtx(),
    )
    expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
    expect(mockRunVideoGeneration).toHaveBeenCalled()
  })

  for (const provider of ["gemini-omni-video", "gemini-omni-flash"]) {
    it(`${provider} runs a source VIDEO alone as a video edit`, async () => {
      mockResolveNodeInputs.mockReturnValue({
        prompt: "restyle this shot",
        referenceVideoUrls: ["http://cdn.example/source.mp4"],
      })
      mockRunVideoGeneration.mockResolvedValue(undefined)
      await executeNode(makeNode("generate-video", { provider }), makeCtx())
      expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
      expect(mockRunVideoGeneration).toHaveBeenCalled()
    })
  }

  it("gemini-omni-flash-1-2 runs a source VIDEO alone as a video edit", async () => {
    mockResolveNodeInputs.mockReturnValue({
      prompt: "restyle this shot",
      referenceVideoUrls: ["http://cdn.example/source.mp4"],
    })
    mockRunVideoGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("generate-video", { provider: "gemini-omni-flash-1-2" }), makeCtx())
    expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
    expect(mockRunVideoGeneration).toHaveBeenCalled()
  })

  it("gemini-omni-flash-1-2 takes an end frame alone", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "arrive here", endFrameUrl: "http://cdn.example/last.png" })
    mockRunVideoGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("generate-video", { provider: "gemini-omni-flash-1-2" }), makeCtx())
    expect(mockRunVideoGeneration).toHaveBeenCalled()
  })

  it("wan-3 with a wired reference VIDEO stays text-to-video (NOT a V2V source)", async () => {
    // Wan 3.0's reference videos are a t2v-compatible reference ARRAY, not a
    // V2V source clip, so it must keep the standard start-frame-only split.
    // Pins that wan was deliberately excluded from the gemini override.
    mockResolveNodeInputs.mockReturnValue({
      prompt: "a drifting camera",
      referenceVideoUrls: ["http://cdn.example/ref.mp4"],
    })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-video", { provider: "wan-3" }),
      makeCtx(),
    )
    expect(mockRunVideoGeneration).not.toHaveBeenCalled()
    expect(mockRunTextToVideoGeneration.mock.calls[0][3]).toBe("wan-3")
  })

  it("happyhorse-i2v without an image remaps to its t2v twin instead of crashing the route", async () => {
    // happyhorse-i2v/happyhorse are mode twins of one model (VIDEO_MODE_ALIASES).
    // Pre-alias, the image-less run sent 'happyhorse-i2v' to /v1/text-to-video
    // where the Zod enum rejected it — the kling-3-omni bug class.
    mockResolveNodeInputs.mockReturnValue({ prompt: "a galloping horse" })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("generate-video", { provider: "happyhorse-i2v" }),
      makeCtx(),
    )
    expect(mockRunTextToVideoGeneration.mock.calls[0][3]).toBe("happyhorse")
  })
})

describe("generate-video — Seedance 2.5 reference task type", () => {
  // The node's "Use the reference video as" value rides the request only when
  // the model takes it; the stored ratio and length are sent as stored (the
  // server resolves the declaration and coerces them). Every other request is
  // exactly today's, compared whole.
  const CLIP = "http://cdn.example/clip.mp4"
  const stored = { provider: "seedance-2-5", aspectRatio: "16:9", duration: 5, resolution: "720p" }
  const ctx = makeCtx()

  // Image path: a start frame + a reference video → runVideoGeneration (extras at index 24).
  async function i2vCall(data: Record<string, unknown>): Promise<unknown[]> {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a shot", imageUrl: "http://frame.png", referenceVideoUrls: [CLIP] })
    mockRunVideoGeneration.mockResolvedValue(undefined)
    mockRunVideoGeneration.mockClear()
    mockRunTextToVideoGeneration.mockClear()
    await executeNode(makeNode("generate-video", data), ctx)
    expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
    return mockRunVideoGeneration.mock.calls[0] as unknown[]
  }
  // Text path: a reference video, no frame → runTextToVideoGeneration (options at index 4).
  async function t2vCall(data: Record<string, unknown>): Promise<unknown[]> {
    mockResolveNodeInputs.mockReturnValue({ prompt: "a shot", referenceVideoUrls: [CLIP] })
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)
    mockRunTextToVideoGeneration.mockClear()
    mockRunVideoGeneration.mockClear()
    await executeNode(makeNode("generate-video", data), ctx)
    expect(mockRunVideoGeneration).not.toHaveBeenCalled()
    return mockRunTextToVideoGeneration.mock.calls[0] as unknown[]
  }
  const withOption = (call: unknown[], index: number, extra: Record<string, unknown>): unknown[] =>
    call.map((arg, i) => (i === index ? { ...(arg as Record<string, unknown>), ...extra } : arg))

  it("image path: Edit sends referenceTaskType with the stored ratio and length, nothing else moves", async () => {
    const today = await i2vCall(stored)
    const edit = await i2vCall({ ...stored, referenceTaskType: "edit" })
    expect(edit).toStrictEqual(withOption(today, 24, { referenceTaskType: "edit" }))
    expect(edit[11]).toBe("16:9")
    expect(edit[7]).toBe(5)
    expect(today[24]).not.toHaveProperty("referenceTaskType")
  })

  it("text path: Edit sends referenceTaskType with the stored ratio and length, nothing else moves", async () => {
    const today = await t2vCall(stored)
    const edit = await t2vCall({ ...stored, referenceTaskType: "edit" })
    expect(edit).toStrictEqual(withOption(today, 4, { referenceTaskType: "edit" }))
    expect(edit[4]).toMatchObject({ aspectRatio: "16:9", duration: 5, referenceTaskType: "edit" })
    expect(today[4]).not.toHaveProperty("referenceTaskType")
  })

  it("Extend and A reference ride the request the same way", async () => {
    const today = await t2vCall(stored)
    expect(await t2vCall({ ...stored, referenceTaskType: "extend" })).toStrictEqual(withOption(today, 4, { referenceTaskType: "extend" }))
    expect(await t2vCall({ ...stored, referenceTaskType: "reference" })).toStrictEqual(withOption(today, 4, { referenceTaskType: "reference" }))
  })

  it("Auto, an unknown value and another model send exactly today's request", async () => {
    const todayI2v = await i2vCall(stored)
    const todayT2v = await t2vCall(stored)
    for (const value of ["auto", "Edit", 7]) {
      expect(await i2vCall({ ...stored, referenceTaskType: value }), String(value)).toStrictEqual(todayI2v)
      expect(await t2vCall({ ...stored, referenceTaskType: value }), String(value)).toStrictEqual(todayT2v)
    }
    const other = { ...stored, provider: "seedance-2" }
    expect(await i2vCall({ ...other, referenceTaskType: "edit" })).toStrictEqual(await i2vCall(other))
    expect(await t2vCall({ ...other, referenceTaskType: "edit" })).toStrictEqual(await t2vCall(other))
  })
})

// ---------------------------------------------------------------------------
// text-to-speech
// ---------------------------------------------------------------------------

describe("text-to-speech", () => {
  it("rejects when no text", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("text-to-speech", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No text")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runTextToSpeechGeneration with text", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("text-to-speech", {
        textSource: "direct",
        directText: "hello world",
      }),
      makeCtx(),
    )
    expect(mockRunTextToSpeechGeneration).toHaveBeenCalledWith(
      "n1",
      "hello world",
      expect.anything(),
      undefined,
      undefined,
      { voiceType: "premade" },
    )
  })
})

describe("text-to-speech: the file (decided 2026-11-13)", () => {
  const optionsOf = async (data: Record<string, unknown>) => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-speech", { textSource: "direct", directText: "hello", ...data }), makeCtx())
    return mockRunTextToSpeechGeneration.mock.calls.at(-1)![5] as Record<string, unknown>
  }

  it("sends the node's file on any model; none, or one the platform does not offer, sends none (the default MP3)", async () => {
    expect((await optionsOf({ provider: "elevenlabs-v4", outputFormat: "wav_24000" })).outputFormat).toBe("wav_24000")
    expect((await optionsOf({ provider: "gemini-3-1-flash-tts", outputFormat: "mp3_44100_192" })).outputFormat).toBe("mp3_44100_192")
    expect("outputFormat" in (await optionsOf({ provider: "elevenlabs-v4" }))).toBe(false)
    expect("outputFormat" in (await optionsOf({ provider: "elevenlabs-v4", outputFormat: "flac" }))).toBe(false)
  })
})

describe("text-to-speech: a voice the chosen model cannot speak (decided 2026-11-13)", () => {
  const run = async (data: Record<string, unknown>) => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-speech", { textSource: "direct", directText: "hello", ...data }), makeCtx())
    const call = mockRunTextToSpeechGeneration.mock.calls.at(-1)!
    return { voice: call[3] as string | undefined, options: call[5] as Record<string, unknown> | undefined }
  }

  it("an ElevenLabs voice on a Gemini model (a mapped model) runs the model's default voice", async () => {
    expect(await run({ provider: "gemini-3-8-flash-tts", voiceId: "Rachel", voiceType: "library" })).toMatchObject({ voice: "Fola", options: { voiceType: "premade" } })
  })

  it("a Gemini voice on an ElevenLabs model runs no voice (the deployment's default)", async () => {
    expect((await run({ provider: "elevenlabs-v4", voiceId: "Kore" })).voice).toBeUndefined()
  })

  it("a voice the model speaks is sent as it is", async () => {
    expect(await run({ provider: "gemini-3-1-flash-tts", voiceId: "Puck" })).toMatchObject({ voice: "Puck" })
    expect(await run({ provider: "elevenlabs-v4", voiceId: "Rachel", voiceType: "library" })).toMatchObject({ voice: "Rachel", options: { voiceType: "library" } })
  })
})

describe("a one-off clone of a person's voice (decided 2026-11-13)", () => {
  const replica = { sourceAudioUrl: "https://cdn.example/me.wav", consentAudioUrl: "https://cdn.example/consent.wav" }
  // The consent record the server issued to the runner (`makeCtx`'s user), and one it issued to someone else.
  const OWN = { userId: "u1", signature: "sig-u1" }
  const SOMEONE_ELSES = { userId: "someone-else", signature: "sig-other" }

  async function refused(type: SceneNodeType, data: Record<string, unknown>, error: string, words: string) {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    const promise = executeNode(makeNode(type, { label: "Speak", ...data }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow(error)
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining(words))
    expect(mockRunTextToSpeechGeneration).not.toHaveBeenCalled()
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
    expect(mockTextToDialogueApi).not.toHaveBeenCalled()
  }
  const refusedForModel = (type: SceneNodeType, data: Record<string, unknown>) =>
    refused(type, data, "This model can't use a cloned voice", "this model can't use a cloned voice; choose Gemini 3.8 Flash TTS")
  const refusedForRecordings = (type: SceneNodeType, data: Record<string, unknown>) =>
    refused(type, data, "The cloned voice needs both recordings", "add both recordings for the cloned voice")
  const refusedForConsent = (type: SceneNodeType, data: Record<string, unknown>) =>
    refused(type, data, "The cloned voice needs its consent", "tick the consent box for the cloned voice yourself")

  const speech = (data: Record<string, unknown>) => ({ textSource: "direct", directText: "hello", provider: "gemini-3-8-flash-tts", voiceId: "Kore", ...data })

  it("Text to Speech on Gemini 3.8 Flash sends the clone with both recordings and the consent", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-speech", speech({ replica, replicaConsent: OWN })), makeCtx())
    const options = mockRunTextToSpeechGeneration.mock.calls.at(-1)![5] as Record<string, unknown>
    expect(options).toMatchObject({ replica: { ...replica, consent: true } })
    expect(options).not.toHaveProperty("replicaConsent")
  })

  it("Text to Speech without a clone sends none", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-speech", speech({})), makeCtx())
    expect(mockRunTextToSpeechGeneration.mock.calls.at(-1)![5]).not.toHaveProperty("replica")
  })

  it("Text to Speech refuses before any request: recordings but no consent", async () => {
    await refusedForConsent("text-to-speech", speech({ replica }))
  })

  it("Text to Speech refuses a consent ticked by someone else (a template's or a copy's record), or an old-style one", async () => {
    await refusedForConsent("text-to-speech", speech({ replica, replicaConsent: SOMEONE_ELSES }))
    vi.clearAllMocks()
    await refusedForConsent("text-to-speech", speech({ replica, replicaConsent: true }))
  })

  it("Text to Speech refuses before any request: the clone on with a recording missing (or not an https link)", async () => {
    await refusedForRecordings("text-to-speech", speech({ replica: { sourceAudioUrl: replica.sourceAudioUrl, consentAudioUrl: "" }, replicaConsent: OWN }))
    vi.clearAllMocks()
    await refusedForRecordings("text-to-speech", speech({ replica: { sourceAudioUrl: "http://insecure/me.wav", consentAudioUrl: replica.consentAudioUrl }, replicaConsent: OWN }))
  })

  it("Text to Speech refuses a clone on a model that does not clone (Flash-Lite, a mapped model, no model)", async () => {
    await refusedForModel("text-to-speech", speech({ provider: "gemini-3-8-flash-lite-tts", replica, replicaConsent: OWN }))
    vi.clearAllMocks()
    await refusedForModel("text-to-speech", speech({ provider: undefined, replica, replicaConsent: OWN }))
  })

  const dialogueOn38 = (speakers: unknown[], lines = [{ id: "1", voice: "Me", text: "Hello" }, { id: "2", voice: "Kore", text: "Hi" }]) => ({
    provider: "gemini-3-8-flash-tts", dialogue: lines, speakers,
  })

  it("Text to Dialogue on 3.8 Flash: a consented clone keeps its label on its lines and its { voice, replica } is sent", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j-dlg" })
    await executeNode(makeNode("text-to-dialogue", dialogueOn38([{ voice: "Me", replica, replicaConsent: OWN }])), makeCtx())
    const start = mockPollJobWithNodeUpdate.mock.calls.at(-1)![1] as () => Promise<unknown>
    await start()
    const args = mockTextToDialogueApi.mock.calls.at(-1)!
    expect(args[0]).toEqual([{ text: "Hello", voice: "Me" }, { text: "Hi", voice: "Kore" }])
    expect(args[8]).toEqual({ speakers: [{ voice: "Me", replica: { ...replica, consent: true } }] })
  })

  it("Text to Dialogue refuses a clone its lines use without the consent, or without both recordings", async () => {
    await refusedForConsent("text-to-dialogue", dialogueOn38([{ voice: "Me", replica }]))
    vi.clearAllMocks()
    await refusedForConsent("text-to-dialogue", dialogueOn38([{ voice: "Me", replica, replicaConsent: SOMEONE_ELSES }]))
    vi.clearAllMocks()
    await refusedForRecordings("text-to-dialogue", dialogueOn38([{ voice: "Me", replica: { sourceAudioUrl: "", consentAudioUrl: "" } }]))
  })

  it("Text to Dialogue ignores a clone no line uses (it is not sent)", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j-dlg" })
    await executeNode(makeNode("text-to-dialogue", dialogueOn38([{ voice: "Me", replica: { sourceAudioUrl: "", consentAudioUrl: "" } }], [{ id: "1", voice: "Kore", text: "Hi" }])), makeCtx())
    const start = mockPollJobWithNodeUpdate.mock.calls.at(-1)![1] as () => Promise<unknown>
    await start()
    expect(mockTextToDialogueApi.mock.calls.at(-1)![8]).toBeUndefined()
  })

  it("Text to Dialogue refuses a cloned speaker on a model that does not clone", async () => {
    await refusedForModel("text-to-dialogue", {
      provider: "gemini-3-1-flash-tts",
      dialogue: [{ id: "1", voice: "Me", text: "Hello" }, { id: "2", voice: "Kore", text: "Hi" }],
      speakers: [{ voice: "Me", replica, replicaConsent: OWN, pace: "Natural" }],
    })
    vi.clearAllMocks()
    await refusedForModel("text-to-dialogue", {
      provider: "elevenlabs-dialogue",
      dialogue: [{ id: "1", voice: "Me", text: "Hello" }],
      speakers: [{ voice: "Me", replica, replicaConsent: OWN }],
    })
  })
})

describe("text-to-speech neighbour text (continuity)", () => {
  const run = async (data: Record<string, unknown>) => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunTextToSpeechGeneration.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-speech", { textSource: "direct", directText: "hello", ...data }), makeCtx())
    return mockRunTextToSpeechGeneration.mock.calls[0][5] as Record<string, unknown> | undefined
  }

  it("sends the trimmed pair to a model that stitches", async () => {
    const options = await run({ provider: "elevenlabs-v4", previousText: "  Before. ", nextText: "After.\n" })
    expect(options).toMatchObject({ previousText: "Before.", nextText: "After." })
  })

  it("trims what is over the cap the way the backend does (previous keeps its end, next its start), so the route never answers 400", async () => {
    const options = await run({ provider: "elevenlabs-v4", previousText: `${"a".repeat(300)}${"b".repeat(1000)}`, nextText: `${"c".repeat(1000)}${"d".repeat(300)}` })
    expect(options?.previousText).toBe("b".repeat(1000))
    expect(options?.nextText).toBe("c".repeat(1000))
  })

  it("sends nothing on a model that does not stitch, even if the node still carries a (mapped) value", async () => {
    const options = await run({ provider: "elevenlabs-v3", previousText: "x".repeat(5000), nextText: "After." })
    expect(options).toEqual({ voiceType: "premade" })
  })

  it("a blank value is not sent", async () => {
    const options = await run({ provider: "elevenlabs-v4", previousText: "   ", nextText: "" })
    expect(options).toEqual({ voiceType: "premade" })
  })
})

// ---------------------------------------------------------------------------
// generate-music
// ---------------------------------------------------------------------------

describe("generate-music", () => {
  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("generate-music", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  // MiniMax (the node's only provider) is reference-conditioned — the provider
  // refuses a run with no reference song / voice / instrumental, so the node
  // refuses first. Every run test here therefore carries one.
  it("rejects a MiniMax run with no reference song, voice or instrumental", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "jazz" })
    const promise = executeNode(makeNode("generate-music", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Reference audio required")
    expect(mockToastError).toHaveBeenCalled()
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
  })

  // New nodes started on "suno" — a model this node never ran, so every first
  // run failed validation. A model that is gone runs as MiniMax Music.
  it.each(["suno", "musicgen"])("sends MiniMax Music for a node saved with %s", async (provider) => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "jazz", audioUrl: "https://cdn.example/ref.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("generate-music", { provider }), makeCtx())
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    expect(vi.mocked(generateMusicApi).mock.calls[0]?.[1]).toBe("minimax")
  })

  it("calls pollJobWithNodeUpdate via runProcessingNode", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "jazz", audioUrl: "https://cdn.example/ref.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("generate-music", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Generate Music",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// audio-isolation
// ---------------------------------------------------------------------------

describe("audio-isolation", () => {
  it("rejects when no audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("audio-isolation", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate with audioUrl", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrl: "http://audio.mp3",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("audio-isolation", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Voice Extractor",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// character
// ---------------------------------------------------------------------------

describe("character", () => {
  it("rejects when no characterName", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(makeNode("character", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No character name")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runCharacterGeneration with data", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunCharacterGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("character", { characterName: "Hero" }),
      makeCtx(),
    )
    expect(mockRunCharacterGeneration).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ characterName: "Hero" }),
      expect.anything(),
    )
  })
})

// ---------------------------------------------------------------------------
// face
// ---------------------------------------------------------------------------

describe("face", () => {
  it("rejects when no faceName", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(makeNode("face", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No face name")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no sourceImageUrl", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("face", { faceName: "Alice" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No reference photo")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runFaceGeneration with merged data", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunFaceGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("face", {
        faceName: "Alice",
        sourceImageUrl: "http://face.png",
      }),
      makeCtx(),
    )
    expect(mockRunFaceGeneration).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        faceName: "Alice",
        sourceImageUrl: "http://face.png",
      }),
      expect.anything(),
    )
  })
})

// ---------------------------------------------------------------------------
// object
// ---------------------------------------------------------------------------

describe("object", () => {
  it("rejects when no objectName", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(makeNode("object", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No object name")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runObjectGeneration with data + Phase E3/3 extras", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunObjectGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("object", { objectName: "Sword" }),
      makeCtx(),
    )
    expect(mockRunObjectGeneration).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ objectName: "Sword" }),
      expect.anything(),
      expect.objectContaining({
        attachName: "Sword",
        count: 1,
        // attachToObjectId / seedPromptHint / expectedUpdatedAt are
        // undefined when the canvas has no prior bind + no upstream
        // picker — the route's Zod schema accepts undefined.
        attachToObjectId: undefined,
        seedPromptHint: undefined,
      }),
    )
  })

  it("passes attachToObjectId + expectedUpdatedAt when set on the node", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunObjectGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("object", {
        objectName: "Excalibur",
        objectDbId: "obj-uuid-123",
        updatedAt: "2026-05-21T10:00:00.000Z",
      }),
      makeCtx(),
    )
    expect(mockRunObjectGeneration).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ objectName: "Excalibur" }),
      expect.anything(),
      expect.objectContaining({
        attachToObjectId: "obj-uuid-123",
        attachName: "Excalibur",
        expectedUpdatedAt: "2026-05-21T10:00:00.000Z",
        count: 1,
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// location
// ---------------------------------------------------------------------------

describe("location", () => {
  it("rejects when no locationName", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(makeNode("location", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No location name")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls runLocationGeneration with data", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockRunLocationGeneration.mockResolvedValue(undefined)
    await executeNode(
      makeNode("location", { locationName: "Castle" }),
      makeCtx(),
    )
    expect(mockRunLocationGeneration).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ locationName: "Castle" }),
      expect.anything(),
    )
  })
})

// ---------------------------------------------------------------------------
// combine-text
// ---------------------------------------------------------------------------

describe("combine-text", () => {
  it("sets combinedText and completed status", async () => {
    const sourceNode: WorkflowNode = nodeOf("src1", "text-prompt", { text: "hello", label: "T" })
    mockNodes = [makeNode("combine-text", { separator: "newline" }), sourceNode]
    mockEdges = [{ id: "e1", source: "src1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["hello"] })
    await executeNode(
      makeNode("combine-text", { separator: "newline" }),
      makeCtx(),
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        combinedText: "hello",
        executionStatus: "completed",
      }),
    )
  })

  it("joins texts with comma separator", async () => {
    const src1: WorkflowNode = nodeOf("src1", "text-prompt", { text: "hello", label: "T1" })
    const src2: WorkflowNode = nodeOf("src2", "text-prompt", { text: "world", label: "T2" })
    mockNodes = [
      makeNode("combine-text", { separator: "comma" }),
      src1,
      src2,
    ]
    mockEdges = [
      { id: "e1", source: "src1", target: "n1" },
      { id: "e2", source: "src2", target: "n1" },
    ]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["hello", "world"] })
    await executeNode(
      makeNode("combine-text", { separator: "comma" }),
      makeCtx(),
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        combinedText: "hello, world",
        executionStatus: "completed",
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// split-text
// ---------------------------------------------------------------------------

describe("split-text", () => {
  it("sets splitResults and __listResults (legacy ===NEXT=== literal)", async () => {
    const sourceNode: WorkflowNode = nodeOf("src1", retiredNodeType("ai-writer"), { label: "W" })
    mockNodes = [makeNode("split-text", { separator: "===NEXT===" }), sourceNode]
    mockEdges = [{ id: "e1", source: "src1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["part one===NEXT===part two===NEXT===part three"], listsByWire: [["part one===NEXT===part two===NEXT===part three"]] })
    await executeNode(makeNode("split-text", { separator: "===NEXT===" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        splitResults: ["part one", "part two", "part three"],
        __listResults: ["part one", "part two", "part three"],
        __listTotal: 3,
        executionStatus: "completed",
      }),
    )
  })

  it("splits by newline preset (default)", async () => {
    const sourceNode: WorkflowNode = nodeOf("src1", retiredNodeType("ai-writer"), { label: "W" })
    mockNodes = [makeNode("split-text", { separator: "newline" }), sourceNode]
    mockEdges = [{ id: "e1", source: "src1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["line1\nline2\nline3"], listsByWire: [["line1\nline2\nline3"]] })
    await executeNode(makeNode("split-text", { separator: "newline" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        splitResults: ["line1", "line2", "line3"],
        __listTotal: 3,
        executionStatus: "completed",
      }),
    )
  })

  it("splits by stars preset", async () => {
    const sourceNode = workflowNode("src1", retiredNodeType("ai-writer"), { label: "W" })
    mockNodes = [makeNode("split-text", { separator: "stars" }), sourceNode]
    mockEdges = [{ id: "e1", source: "src1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["a***b***c"], listsByWire: [["a***b***c"]] })
    await executeNode(makeNode("split-text", { separator: "stars" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        splitResults: ["a", "b", "c"],
        __listTotal: 3,
      }),
    )
  })

  it("splits by custom delimiter via customSeparator field", async () => {
    const sourceNode = workflowNode("src1", retiredNodeType("ai-writer"), { label: "W" })
    mockNodes = [
      makeNode("split-text", { separator: "custom", customSeparator: "###" }),
      sourceNode,
    ]
    mockEdges = [{ id: "e1", source: "src1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["a###b###c"], listsByWire: [["a###b###c"]] })
    await executeNode(
      makeNode("split-text", { separator: "custom", customSeparator: "###" }),
      makeCtx(),
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        splitResults: ["a", "b", "c"],
      }),
    )
  })

  it("sets failed when no input text", async () => {
    mockNodes = [makeNode("split-text", {})]
    mockEdges = []
    mockResolveNodeInputs.mockReturnValue({})
    await executeNode(makeNode("split-text", {}), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "failed",
        errorMessage: "No input text received",
      }),
    )
  })

  it("trims whitespace and removes empty parts by default", async () => {
    const sourceNode: WorkflowNode = nodeOf("src1", retiredNodeType("ai-writer"), { label: "W" })
    mockNodes = [makeNode("split-text", { separator: "===NEXT===" }), sourceNode]
    mockEdges = [{ id: "e1", source: "src1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ inputs: ["  part one  ===NEXT===   ===NEXT===  part two  "], listsByWire: [["  part one  ===NEXT===   ===NEXT===  part two  "]] })
    await executeNode(makeNode("split-text", { separator: "===NEXT===" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        splitResults: ["part one", "part two"],
        executionStatus: "completed",
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// video-composer
// ---------------------------------------------------------------------------

describe("video-composer", () => {
  it("rejects when no composition prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("video-composer", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No composition prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("rejects when no media assets", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockCollectMediaAssets.mockReturnValue([])
    const promise = executeNode(
      makeNode("video-composer", {
        compositionPrompt: "compose this",
      }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No media assets")
    expect(mockToastError).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// combine-videos
// ---------------------------------------------------------------------------

describe("combine-videos", () => {
  it("rejects when there is no video", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrls: [] })
    const promise = executeNode(
      makeNode("combine-videos", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Need at least 2 videos")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("passes a single resolved video through: result written, no combine call (R14)", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrls: ["http://a.mp4"] })
    await expect(executeNode(makeNode("combine-videos", {}), makeCtx())).resolves.toBe("http://a.mp4")
    expect(mockRunCombineVideos).not.toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ generatedVideoUrl: "http://a.mp4", passThroughWarning: "single_input", executionStatus: "completed" }),
    )
  })

  it("calls runCombineVideos with urls and options", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrls: ["http://a.mp4", "http://b.mp4"],
    })
    mockRunCombineVideos.mockResolvedValue(undefined)
    await executeNode(
      makeNode("combine-videos", {
        transition: "dissolve",
        transitionDuration: 1.0,
        audioMode: "crossfade",
      }),
      makeCtx(),
    )
    expect(mockRunCombineVideos).toHaveBeenCalledWith(
      "n1",
      ["http://a.mp4", "http://b.mp4"],
      "dissolve",
      1.0,
      "crossfade",
      expect.anything(),
      undefined,
      undefined,
      expect.any(Array),
      undefined, // audioCrossfadeCurve — unset on this node
      undefined, // audioCrossfadeDuration — unset → backend follows transitionDuration
      undefined, // smartCutEnabled — off by default
      undefined, // smartCutFramesPrev
      undefined, // smartCutFramesNext
      undefined, // smartCutMode — best-pair by default (only sent when set)
    )
  })

  // The route bounds the search windows at 1..24 and REJECTS anything else, so
  // a node value out of range must degrade to a legal request rather than 400
  // the run. `data` is not trusted: it can be typed into the panel, imported,
  // or written straight into workflow JSON. Same clamp as the orchestrator.
  it("clamps out-of-range smart-cut search windows instead of sending them", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrls: ["http://a.mp4", "http://b.mp4"],
    })
    mockRunCombineVideos.mockResolvedValue(undefined)
    await executeNode(
      makeNode("combine-videos", {
        smartCutEnabled: true,
        smartCutFramesPrev: 48,
        smartCutFramesNext: 0,
      }),
      makeCtx(),
    )
    const call = mockRunCombineVideos.mock.calls[0]
    expect(call[12]).toBe(24) // smartCutFramesPrev — clamped to the ceiling
    expect(call[13]).toBe(1)  // smartCutFramesNext — clamped to the floor
  })
})

// ---------------------------------------------------------------------------
// render-video
// ---------------------------------------------------------------------------

describe("render-video", () => {
  it("uses upstream plan when connected to composer", async () => {
    const composerNode: WorkflowNode = nodeOf("vc1", "video-composer", {
        label: "VC",
        sceneGraph: { tracks: [] },
      })
    mockNodes = [
      makeNode("render-video", {}),
      composerNode,
    ]
    mockEdges = [{ id: "e1", source: "vc1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockRenderVideoWithSceneGraph.mockResolvedValue({ jobId: "j1" })
    await executeNode(makeNode("render-video", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Render Video",
      expect.anything(),
      undefined,
    )
  })

  it("auto-composes when no upstream plan", async () => {
    mockNodes = [makeNode("render-video", {})]
    mockEdges = []
    mockResolveNodeInputs.mockReturnValue({})
    mockCollectMediaAssets.mockReturnValue([
      { type: "image", url: "http://img.png" },
    ])
    mockBuildAutoComposition.mockReturnValue({ tracks: [] })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockRenderVideoWithSceneGraph.mockResolvedValue({ jobId: "j1" })
    await executeNode(
      makeNode("render-video", {
        fps: 30,
        durationSeconds: 10,
        aspectRatio: "16:9",
      }),
      makeCtx(),
    )
    expect(mockBuildAutoComposition).toHaveBeenCalled()
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalled()
  })

  it("passes planType through from the upstream plan itself (lottie-graphic)", async () => {
    const motionNode: WorkflowNode = nodeOf("mg1", "motion-graphics", {
        label: "MG",
        // plan declares its OWN planType — must win over the map's static value
        motionPlan: { planType: "lottie-graphic", lottie: { layers: [] }, slots: {} },
      })
    mockNodes = [makeNode("render-video", {}), motionNode]
    mockEdges = [{ id: "e1", source: "mg1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockRenderVideoWithPlan.mockResolvedValue({ jobId: "j1" })
    await executeNode(makeNode("render-video", {}), makeCtx())
    // runProcessingNode delegates the apiCall factory to pollJobWithNodeUpdate;
    // invoke it to assert the planType baked into the render call.
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    expect(mockRenderVideoWithPlan).toHaveBeenCalledWith(
      expect.objectContaining({ planType: "lottie-graphic" }),
    )
  })

  it("falls back to the map's planType when the upstream plan declares none", async () => {
    const motionNode: WorkflowNode = nodeOf("mg1", "motion-graphics", {
        label: "MG",
        motionPlan: { lottie: { layers: [] } }, // legacy plan, no planType
      })
    mockNodes = [makeNode("render-video", {}), motionNode]
    mockEdges = [{ id: "e1", source: "mg1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockRenderVideoWithPlan.mockResolvedValue({ jobId: "j1" })
    await executeNode(makeNode("render-video", {}), makeCtx())
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    expect(mockRenderVideoWithPlan).toHaveBeenCalledWith(
      expect.objectContaining({ planType: "motion-graphics" }),
    )
  })
})

// ---------------------------------------------------------------------------
// Unknown node type
// ---------------------------------------------------------------------------

describe("unknown node type", () => {
  it("returns resolved promise for unknown type", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    // Deliberately not a SceneNodeType: a type the editor does not know.
    await executeNode(makeNode("totally-made-up-node" as unknown as SceneNodeType, {}), makeCtx())
    // should resolve without error
  })
})

// ---------------------------------------------------------------------------
// text-to-dialogue
// ---------------------------------------------------------------------------

describe("text-to-dialogue", () => {
  it("rejects when no dialogue lines", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("text-to-dialogue", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No dialogue lines")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("text-to-dialogue", {
        dialogue: [{ voice: "Rachel", text: "Hello" }],
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Text to Dialogue",
      expect.anything(),
      expect.any(Function),
      undefined,
      { resultFields: expect.any(Function) },
    )
  })

  it("sends the node's model and similarity with the lines", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j-dlg" })
    await executeNode(
      makeNode("text-to-dialogue", {
        dialogue: [{ voice: "Rachel", text: "Hello" }],
        provider: "elevenlabs-dialogue-v4",
        stability: 0.3,
        similarityBoost: 0.8,
      }),
      makeCtx(),
    )
    const start = mockPollJobWithNodeUpdate.mock.calls.at(-1)![1] as () => Promise<unknown>
    await start()
    const args = mockTextToDialogueApi.mock.calls.at(-1)!
    expect(args[0]).toEqual([{ text: "Hello", voice: "Rachel" }])
    expect(args[2]).toBe(0.3)
    expect(args[6]).toBe("elevenlabs-dialogue-v4")
    expect(args[7]).toBe(0.8)
  })

  it("a node saved before the model field existed sends no provider (the route runs v3 dialogue)", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j-dlg" })
    await executeNode(makeNode("text-to-dialogue", { dialogue: [{ voice: "Rachel", text: "Hello" }] }), makeCtx())
    const start = mockPollJobWithNodeUpdate.mock.calls.at(-1)![1] as () => Promise<unknown>
    await start()
    expect(mockTextToDialogueApi.mock.calls.at(-1)![6]).toBeUndefined()
    expect(mockTextToDialogueApi.mock.calls.at(-1)![7]).toBeUndefined()
    // No Gemini options on an ElevenLabs model: the request is what it was.
    expect(mockTextToDialogueApi.mock.calls.at(-1)![8]).toBeUndefined()
  })

  async function sentDialogue(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j-dlg" })
    await executeNode(makeNode("text-to-dialogue", data), makeCtx())
    const start = mockPollJobWithNodeUpdate.mock.calls.at(-1)![1] as () => Promise<unknown>
    await start()
    return mockTextToDialogueApi.mock.calls.at(-1)!
  }

  it("Gemini 3.8: each line's style (trimmed), and filler words with exactly two speakers (decided 2026-11-12)", async () => {
    const args = await sentDialogue({
      provider: "gemini-3-8-flash-tts",
      dialogue: [
        { id: "1", voice: "Kore", text: "Hello", styleDirection: "  Warm  " },
        { id: "2", voice: "Puck", text: "Hi", styleDirection: "" },
      ],
      speakers: [{ voice: "Kore", styleDirection: "Never sent on 3.8" }],
      fillerWords: true,
    })
    expect(args[0]).toEqual([{ text: "Hello", voice: "Kore", styleDirection: "Warm" }, { text: "Hi", voice: "Puck" }])
    expect(args[6]).toBe("gemini-3-8-flash-tts")
    expect(args[8]).toEqual({ fillerWords: true })
  })

  it("Gemini 3.8 with one speaker sends no filler words", async () => {
    const args = await sentDialogue({
      provider: "gemini-3-8-flash-tts",
      dialogue: [{ id: "1", voice: "Kore", text: "Hello" }, { id: "2", voice: "Kore", text: "Again" }],
      fillerWords: true,
    })
    expect(args[8]).toBeUndefined()
  })

  it("Gemini 3.1: the speakers of the script's voices, each with only what 3.1 takes; no line style, no filler words", async () => {
    const args = await sentDialogue({
      provider: "gemini-3-1-flash-tts",
      dialogue: [
        { id: "1", voice: "Kore", text: "Hello", styleDirection: "Whisper" },
        { id: "2", voice: "Puck", text: "Hi" },
      ],
      speakers: [
        { voice: "Kore", styleDirection: "Whisper", pace: "Natural", accent: "Not an accent" },
        { voice: "Charon", pace: "Natural" },
      ],
      fillerWords: true,
    })
    expect(args[0]).toEqual([{ text: "Hello", voice: "Kore" }, { text: "Hi", voice: "Puck" }])
    expect(args[8]).toEqual({ speakers: [{ voice: "Kore", styleDirection: "Whisper", pace: "Natural" }] })
  })

  it("a Gemini model with ElevenLabs voices (a mapped model): the voices move onto the model's own, two speakers stay two", async () => {
    const args = await sentDialogue({
      provider: "gemini-3-1-flash-tts",
      dialogue: [
        { id: "1", voice: "Sarah", text: "Hello" },
        { id: "2", voice: "Rachel", text: "Hi" },
        { id: "3", voice: "Sarah", text: "Bye" },
      ],
      speakers: [{ voice: "Sarah", pace: "Natural" }],
    })
    expect(args[0]).toEqual([
      { text: "Hello", voice: "Kore" },
      { text: "Hi", voice: "Achernar" },
      { text: "Bye", voice: "Kore" },
    ])
    expect(args[8]).toEqual({ speakers: [{ voice: "Kore", pace: "Natural" }] })
  })

  it("the file format: sent where the model delivers it, never where it does not (decided 2026-11-13)", async () => {
    const gemini = await sentDialogue({
      provider: "gemini-3-8-flash-tts",
      dialogue: [{ id: "1", voice: "Kore", text: "Hello" }],
      outputFormat: "wav_24000",
    })
    expect(gemini[8]).toEqual({ outputFormat: "wav_24000" })
    const elevenLabs = await sentDialogue({
      provider: "elevenlabs-dialogue",
      dialogue: [{ id: "1", voice: "Rachel", text: "Hello" }],
      outputFormat: "wav_24000",
    })
    expect(elevenLabs[8]).toBeUndefined()
    const unknown = await sentDialogue({
      provider: "gemini-3-8-flash-tts",
      dialogue: [{ id: "1", voice: "Kore", text: "Hello" }],
      outputFormat: "flac",
    })
    expect(unknown[8]).toBeUndefined()
  })

  async function refusedDialogue(data: Record<string, unknown>) {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    mockTextToDialogueApi.mockResolvedValue({ jobId: "j-dlg" })
    const promise = executeNode(makeNode("text-to-dialogue", { label: "Talk", ...data }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("A dialogue line has no voice")
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("choose a voice for every line"))
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
    expect(mockTextToDialogueApi).not.toHaveBeenCalled()
  }

  it("an ElevenLabs model with a Gemini voice (a node switched back, or a mapped model) is refused before any request", async () => {
    await refusedDialogue({
      provider: "elevenlabs-dialogue",
      dialogue: [{ id: "1", voice: "Kore", text: "Hello", styleDirection: "Warm" }, { id: "2", voice: "Rachel", text: "Hi" }],
      fillerWords: true,
    })
  })

  it("a node with no model (v3 dialogue) and a line with no voice is refused before any request", async () => {
    await refusedDialogue({ dialogue: [{ id: "1", voice: "", text: "Hello" }, { id: "2", voice: "Rachel", text: "Hi" }] })
  })

  it("a Gemini model never refuses for a missing voice: the line runs with one of the model's own", async () => {
    const args = await sentDialogue({
      provider: "gemini-3-8-flash-tts",
      dialogue: [{ id: "1", voice: "", text: "Hello" }, { id: "2", voice: "Puck", text: "Hi" }],
    })
    expect(args[0]).toEqual([{ text: "Hello", voice: "Fola" }, { text: "Hi", voice: "Puck" }])
  })
})

// ---------------------------------------------------------------------------
// voice-changer
// ---------------------------------------------------------------------------

describe("voice-changer", () => {
  it("rejects when no audio or video input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("voice-changer", { voiceId: "abc" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-changer", { voiceId: "abc" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Voice Changer",
      expect.anything(),
      undefined,
    )
  })

  it("uses video mode (generatedVideoUrl + audio sidecar) when a video is wired", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-changer", { voiceId: "abc" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      // Media-typed completion: video first, audio fallback (an audio-only
      // "video" is demoted to audio by the backend).
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Voice Changer",
      expect.anything(),
      expect.any(Function),
    )
  })

  it("video wins when both audio and video are wired", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a.mp3", videoUrl: "http://clip.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-changer", { voiceId: "abc" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      // Media-typed completion: video first, audio fallback (an audio-only
      // "video" is demoted to audio by the backend).
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Voice Changer",
      expect.anything(),
      expect.any(Function),
    )
  })
})

// ---------------------------------------------------------------------------
// dubbing
// ---------------------------------------------------------------------------

describe("dubbing", () => {
  it("rejects when no input at all (audio / video / source link)", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("dubbing", { targetLanguage: "es" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("audio mode: single-field completion on generatedAudioUrl", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("dubbing", { targetLanguage: "es" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Dubbing",
      expect.anything(),
      undefined,
    )
  })

  it("video mode: media-typed completion (video first, audio fallback) + sidecar extractor", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://clip.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("dubbing", { targetLanguage: "fr" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Dubbing",
      expect.anything(),
      expect.any(Function),
    )
  })

  it("a panel source link needs no wired input and is treated as potentially-video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    tickNodeLinkRights("n1", "https://youtube.com/watch?v=x")
    await executeNode(
      makeNode("dubbing", { targetLanguage: "he", sourceUrl: "https://youtube.com/watch?v=x" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      ["generatedVideoUrl", "generatedAudioUrl"],
      "Dubbing",
      expect.anything(),
      expect.any(Function),
    )
  })

  describe("the content rights box of the source link (node-link-rights.ts)", () => {
    const LINK = "https://example.com/talks/keynote"
    afterEach(() => clearNodeLinkRights())

    it("a source link whose box is not ticked stops the run before any request", async () => {
      mockResolveNodeInputs.mockReturnValue({})
      const promise = executeNode(makeNode("dubbing", { targetLanguage: "fr", sourceUrl: LINK }), makeCtx())
      promise.catch(() => {})
      await expect(promise).rejects.toThrow("Content rights not confirmed")
      expect(mockToastError).toHaveBeenCalled()
      expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
      expect(mockConfirmLink).not.toHaveBeenCalled()
    })

    it("a box ticked for another link does not count", async () => {
      mockResolveNodeInputs.mockReturnValue({})
      tickNodeLinkRights("n1", "https://example.com/another")
      const promise = executeNode(makeNode("dubbing", { targetLanguage: "fr", sourceUrl: LINK }), makeCtx())
      promise.catch(() => {})
      await expect(promise).rejects.toThrow("Content rights not confirmed")
    })

    it("the request carries this run's confirmation, made right before it is sent", async () => {
      mockResolveNodeInputs.mockReturnValue({})
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      mockConfirmLink.mockResolvedValue({ id: "conf-1", declarationVersion: 1, expiresAt: "2026-11-04T12:00:00Z" })
      mockDubbingApi.mockResolvedValue({ jobId: "j1" })
      tickNodeLinkRights("n1", LINK)
      await executeNode(makeNode("dubbing", { targetLanguage: "fr", sourceUrl: LINK }), makeCtx())
      // Nothing is confirmed until the request is about to go out.
      expect(mockConfirmLink).not.toHaveBeenCalled()
      const callApi = mockPollJobWithNodeUpdate.mock.calls[0]![1] as () => Promise<unknown>
      await callApi()
      expect(mockConfirmLink).toHaveBeenCalledWith(LINK)
      const args = mockDubbingApi.mock.calls[0]!
      expect(args[0]).toEqual({ audioUrl: undefined, videoUrl: undefined, sourceUrl: LINK })
      expect(args[5]).toMatchObject({ confirmationId: "conf-1" })
    })

    it("a wired upload asks for no box and no confirmation", async () => {
      mockResolveNodeInputs.mockReturnValue({ videoUrl: "https://cdn.nodaro.ai/videos/v.mp4" })
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      mockDubbingApi.mockResolvedValue({ jobId: "j1" })
      await executeNode(makeNode("dubbing", { targetLanguage: "fr" }), makeCtx())
      const callApi = mockPollJobWithNodeUpdate.mock.calls[0]![1] as () => Promise<unknown>
      await callApi()
      expect(mockConfirmLink).not.toHaveBeenCalled()
      expect(mockDubbingApi.mock.calls[0]![5]).not.toHaveProperty("confirmationId")
    })

    it("a node of a sub-workflow has no box on this canvas: its link goes with no confirmation, for the server to answer", async () => {
      mockResolveNodeInputs.mockReturnValue({})
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      mockDubbingApi.mockResolvedValueOnce({ jobId: "j1" })
      const child = { ...makeNode("dubbing", { targetLanguage: "fr", sourceUrl: LINK }), id: "__sub_parent_n1" }
      await executeNode(child, makeCtx())
      const callApi = mockPollJobWithNodeUpdate.mock.calls[0]![1] as () => Promise<unknown>
      await callApi()
      expect(mockToastError).not.toHaveBeenCalled()
      expect(mockConfirmLink).not.toHaveBeenCalled()
      expect(mockDubbingApi.mock.calls[0]![0]).toMatchObject({ sourceUrl: LINK })
      expect(mockDubbingApi.mock.calls[0]![5]).not.toHaveProperty("confirmationId")
    })

    it("the flags another node's run set while this one awaited its confirmation are put back before the request is built", async () => {
      mockResolveNodeInputs.mockReturnValue({})
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      mockConfirmLink.mockImplementationOnce(async () => {
        vi.mocked(setForcePrivate)(true)
        vi.mocked(setCurrentNodeId)("n2")
        vi.mocked(setUserPromptTemplate)("another node's template")
        return { id: "conf-1", declarationVersion: 1, expiresAt: "2026-11-04T12:00:00Z" }
      })
      let flagsAtRequest: unknown[] = []
      mockDubbingApi.mockImplementationOnce(async () => {
        flagsAtRequest = [
          vi.mocked(setForcePrivate).mock.calls.at(-1)?.[0],
          vi.mocked(setCurrentNodeId).mock.calls.at(-1)?.[0],
          vi.mocked(setUserPromptTemplate).mock.calls.at(-1)?.[0],
        ]
        return { jobId: "j1" }
      })
      tickNodeLinkRights("n1", LINK)
      await executeNode(makeNode("dubbing", { targetLanguage: "fr", sourceUrl: LINK }), makeCtx())
      const callApi = mockPollJobWithNodeUpdate.mock.calls[0]![1] as () => Promise<unknown>
      await callApi()
      expect(flagsAtRequest).toEqual([false, "n1", undefined])
    })
  })
})

// ---------------------------------------------------------------------------
// voice-remix
// ---------------------------------------------------------------------------

describe("voice-remix", () => {
  it("rejects when no text", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("voice-remix", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No text")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-remix", {
        text: "Hello world",
        voiceDescription: "deep male voice",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Voice Remix",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// voice-design
// ---------------------------------------------------------------------------

describe("voice-design", () => {
  it("rejects when no text", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("voice-design", { voiceDescription: "warm female" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow()
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("voice-design", {
        text: "Hello world",
        voiceDescription: "warm female",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Voice Design",
      expect.anything(),
      expect.any(Function),
    )
  })
})

// ---------------------------------------------------------------------------
// forced-alignment
// ---------------------------------------------------------------------------

describe("forced-alignment", () => {
  it("rejects when no audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("forced-alignment", { transcript: "Hello" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls forcedAlignmentApi on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    mockForcedAlignmentApi.mockRejectedValue(new Error("test"))
    const promise = executeNode(
      makeNode("forced-alignment", { transcript: "Hello world" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await new Promise((r) => setTimeout(r, 10))
    expect(mockForcedAlignmentApi).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// lip-sync
// ---------------------------------------------------------------------------

describe("lip-sync", () => {
  it("rejects when no portrait image", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://speech.mp3" })
    const promise = executeNode(
      makeNode("lip-sync", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No portrait image")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      imageUrl: "http://face.png",
      audioUrl: "http://speech.mp3",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("lip-sync", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Lip Sync",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// motion-transfer
// ---------------------------------------------------------------------------

describe("motion-transfer", () => {
  it("rejects when no character image", async () => {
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

  it("calls pollJobWithNodeUpdate when edges provide inputs", async () => {
    const imgNode: WorkflowNode = nodeOf("img1", "generate-image", { label: "Img" })
    const vidNode: WorkflowNode = nodeOf("vid1", "image-to-video", { label: "Vid" })
    mockNodes = [makeNode("motion-transfer", {}), imgNode, vidNode]
    mockEdges = [
      { id: "e1", source: "img1", target: "n1" },
      { id: "e2", source: "vid1", target: "n1" },
    ]
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://face.png", videoUrl: "http://motion.mp4" })
    mockExtractNodeOutput.mockImplementation((node) => {
      if (node.id === "img1") return "http://face.png"
      if (node.id === "vid1") return "http://motion.mp4"
      return undefined
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("motion-transfer", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Motion Transfer",
      expect.anything(),
      undefined,
    )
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

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("video-upscale", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Upscale Video",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// image-to-text
// ---------------------------------------------------------------------------

describe("image-to-text", () => {
  it("rejects when no image input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("image-to-text", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No image input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls imageToTextApi on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" })
    mockImageToTextApi.mockResolvedValue({ text: "A cat" })
    await executeNode(makeNode("image-to-text", {}), makeCtx())
    expect(mockImageToTextApi).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// save-to-storage
// ---------------------------------------------------------------------------

describe("save-to-storage", () => {
  it("rejects when no media input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("save-to-storage", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).resolves.toBe("")
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed", errorMessage: "No media input connected" }),
    )
  })

  it("passes the resolved mediaType for extension-less video URLs", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "https://cdn.example.com/media" })
    mockSaveToStorageApi.mockResolvedValue({ jobId: "job-1", url: "https://r2.example.com/video" })

    await executeNode(makeNode("save-to-storage", { filename: "clip.mp4" }), makeCtx())

    expect(mockSaveToStorageApi).toHaveBeenCalledWith({
      mediaUrl: "https://cdn.example.com/media",
      filename: "clip.mp4",
      mediaType: "video",
    })
  })

  it("passes audio mediaType when the source is audio-only", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "https://cdn.example.com/stream" })
    mockSaveToStorageApi.mockResolvedValue({ jobId: "job-2", url: "https://r2.example.com/audio" })

    await executeNode(makeNode("save-to-storage", {}), makeCtx())

    expect(mockSaveToStorageApi).toHaveBeenCalledWith({
      mediaUrl: "https://cdn.example.com/stream",
      filename: undefined,
      mediaType: "audio",
    })
  })
})

// ---------------------------------------------------------------------------
// transcribe
// ---------------------------------------------------------------------------

describe("transcribe", () => {
  it("rejects when no audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("transcribe", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("sets running status on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    const promise = executeNode(makeNode("transcribe", {}), makeCtx())
    promise.catch(() => {})
    await new Promise((r) => setTimeout(r, 10))
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-generate
// ---------------------------------------------------------------------------

describe("suno-generate", () => {
  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-generate", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "jazz beat" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-generate", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Create Music",
      expect.anything(),
      expect.any(Function),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-cover
// ---------------------------------------------------------------------------

describe("suno-cover", () => {
  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-cover", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      prompt: "cover this",
      audioUrl: "http://song.mp3",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-cover", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Cover",
      expect.anything(),
      expect.any(Function),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-extend
// ---------------------------------------------------------------------------

describe("suno-extend", () => {
  it("rejects when no audio ID", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-extend", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio ID")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTrackId: "track-123" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-extend", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Extend",
      expect.anything(),
      expect.any(Function),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-lyrics
// ---------------------------------------------------------------------------

describe("suno-lyrics", () => {
  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-lyrics", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("sets running status on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "love song" })
    const promise = executeNode(makeNode("suno-lyrics", {}), makeCtx())
    promise.catch(() => {})
    await new Promise((r) => setTimeout(r, 10))
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-separate
// ---------------------------------------------------------------------------

describe("suno-separate", () => {
  it("execute-node rejects with noAudioForSunoSeparate when nothing is connected", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-separate", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio to separate")
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("Connect a Suno track or any audio to separate."))
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
  })

  it("execute-node runs suno-separate on a non-Suno upstream audio via audioUrl", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "https://cdn.test/upload.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-separate", { type: "split_stem_advanced", stemName: "Bass", fallbackToDemucs: true }),
      makeCtx(),
    )
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    expect(vi.mocked(sunoSeparateApi)).toHaveBeenCalledWith({
      audioUrl: "https://cdn.test/upload.mp3",
      type: "split_stem_advanced",
      stemName: "Bass",
      fallbackToDemucs: true,
      userId: "u1",
    })
  })

  it("a Suno track's ids win over its audio URL; a missing audio id is the task id (legacy)", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTaskId: "task-123", audioUrl: "https://cdn.test/track.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-separate", { type: "split_stem" }), makeCtx())
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    expect(vi.mocked(sunoSeparateApi)).toHaveBeenCalledWith({
      taskId: "task-123",
      audioId: "task-123",
      type: "split_stem",
      stemName: undefined,
      fallbackToDemucs: false,
      userId: "u1",
    })
  })

  // A real node's default data holds `taskId: ""` / `audioId: ""` — blanks, not ids.
  it("a typed task id with a blank audio id sends the task id as the audio id", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-separate", { type: "separate_vocal", taskId: " task-9 ", audioId: "" }), makeCtx())
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    expect(vi.mocked(sunoSeparateApi).mock.calls.at(-1)?.[0]).toMatchObject({ taskId: "task-9", audioId: "task-9" })
  })

  it("blank default ids with nothing wired still reject with noAudioForSunoSeparate", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(makeNode("suno-separate", { taskId: "", audioId: "" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio to separate")
  })

  it("blank default ids with any audio wired separate that audio", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "https://cdn.test/upload.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-separate", { taskId: "", audioId: "" }), makeCtx())
    const apiCall = mockPollJobWithNodeUpdate.mock.calls[0][1] as () => Promise<unknown>
    await apiCall()
    const sent = vi.mocked(sunoSeparateApi).mock.calls.at(-1)?.[0]
    expect(sent).toMatchObject({ audioUrl: "https://cdn.test/upload.mp3" })
    expect(sent?.taskId).toBeUndefined()
  })

  // The same cases payload-builder.test.ts runs through the server engine —
  // both must send the identical source (@nodaro/render-rules
  // suno-separate-source.ts).
  describe("source parity with the server (shared fixture)", () => {
    const sourceOf = (sent: Parameters<typeof sunoSeparateApi>[0]) =>
      Object.fromEntries((["taskId", "audioId", "audioUrl"] as const).filter((k) => Object.hasOwn(sent, k)).map((k) => [k, sent[k]]))

    it.each(sunoSeparateSourceCases.cases.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
      vi.mocked(sunoSeparateApi).mockClear()
      mockResolveNodeInputs.mockReturnValue(c.inputs)
      mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
      const promise = executeNode(makeNode("suno-separate", c.data), makeCtx())
      if (c.expected === null) {
        promise.catch(() => {})
        await expect(promise).rejects.toThrow("No audio to separate")
        expect(vi.mocked(sunoSeparateApi)).not.toHaveBeenCalled()
        return
      }
      await promise
      const apiCall = mockPollJobWithNodeUpdate.mock.calls.at(-1)![1] as () => Promise<unknown>
      await apiCall()
      const sent = vi.mocked(sunoSeparateApi).mock.calls.at(-1)![0]
      expect(sourceOf(sent)).toStrictEqual(c.expected)
    })
  })

  it("copies every stem, take and run fact the job returned onto the node", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTaskId: "task-123", sunoTrackId: "track-123" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-separate", {}), makeCtx())
    const extra = mockPollJobWithNodeUpdate.mock.calls[0][5] as (od: Record<string, unknown>) => Record<string, unknown>
    expect(extra({
      audioUrl: "V", vocalUrl: "V", backingVocalsUrl: "B", otherUrl: "O", isolatedUrl: "I", without2Url: "W2",
      engineUsed: "demucs", sunoRefused: true, fallbackReason: "too_large", separateType: "split_stem", sunoTaskId: "t",
    })).toEqual({
      vocalUrl: "V", backingVocalsUrl: "B", otherUrl: "O", isolatedUrl: "I", without2Url: "W2",
      engineUsed: "demucs", sunoRefused: true, fallbackReason: "too_large", separateType: "split_stem", sunoTaskId: "t",
    })
    // …and every field this run did not return goes as undefined, clearing the last run's.
    const fields = extra({ audioUrl: "I", isolatedUrl: "I", withoutUrl: "W" })
    expect(Object.hasOwn(fields, "vocalUrl") && fields.vocalUrl === undefined).toBe(true)
    expect(Object.hasOwn(fields, "sunoRefused") && fields.sunoRefused === undefined).toBe(true)
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      sunoTaskId: "task-123",
      sunoTrackId: "track-123",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-separate", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Separate",
      expect.anything(),
      expect.any(Function),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-music-video
// ---------------------------------------------------------------------------

describe("suno-music-video", () => {
  it("rejects when no taskId or audioId", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-music-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Missing taskId/audioId")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      sunoTaskId: "task-123",
      sunoTrackId: "track-123",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-music-video", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Music Video",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// merge-video-audio
// ---------------------------------------------------------------------------

describe("merge-video-audio", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("merge-video-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      audioSources: [{ url: "http://audio.mp3", sourceNodeId: "src1" }],
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("merge-video-audio", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Merge Video & Audio",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// trim-audio
// ---------------------------------------------------------------------------

describe("trim-audio", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("trim-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("trim-audio", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Trim Audio",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// trim-video
// ---------------------------------------------------------------------------

describe("trim-video", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("trim-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("trim-video", { startTime: 0, endTime: 10 }),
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
    // The length of the file the Trim cut lands on its result row: what the step after it is handed.
    const { resultFields } = mockPollJobWithNodeUpdate.mock.calls[0]![7] as { resultFields: (od: Record<string, unknown>) => Record<string, unknown> }
    expect(resultFields({ videoUrl: "v", durationSec: 8.083 })).toMatchObject({ duration: 8.083 })
    expect(resultFields({ videoUrl: "v" })).not.toHaveProperty("duration")
  })
})

// ---------------------------------------------------------------------------
// transcode-video
// ---------------------------------------------------------------------------

describe("transcode-video", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("transcode-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("transcode-video", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedVideoUrl",
      "Transcode Video",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// speed-ramp
// ---------------------------------------------------------------------------

describe("speed-ramp", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("speed-ramp", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("speed-ramp", { speed: 2.0 }),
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
  })
})

// ---------------------------------------------------------------------------
// loop-video
// ---------------------------------------------------------------------------

describe("loop-video", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("loop-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("loop-video", { mode: "repeat", repeatCount: 3 }),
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
  })
})

// ---------------------------------------------------------------------------
// fade-video
// ---------------------------------------------------------------------------

describe("fade-video", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("fade-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("fade-video", {
        fadeIn: true,
        fadeInDuration: 1.0,
        fadeOut: false,
        fadeOutDuration: 0,
        color: "black",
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
  })
})

// ---------------------------------------------------------------------------
// resize-video
// ---------------------------------------------------------------------------

describe("resize-video", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("resize-video", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("resize-video", { targetAspect: "16:9" }),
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
    await expect(promise).rejects.toThrow()
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://audio.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("adjust-volume", { volume: 150 }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// add-captions
// ---------------------------------------------------------------------------

describe("add-captions", () => {
  it("rejects when no video", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("add-captions", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No video")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      videoUrl: "http://vid.mp4",
      prompt: "Hello world",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("add-captions", {}),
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
  })
})

// ---------------------------------------------------------------------------
// mix-audio
// ---------------------------------------------------------------------------

describe("mix-audio", () => {
  it("rejects when fewer than 2 audio tracks", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrls: ["http://a1.mp3"] })
    const promise = executeNode(
      makeNode("mix-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Need at least 2 audio tracks")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrls: ["http://a1.mp3", "http://a2.mp3"],
      audioUrlsWithSourceIds: [
        { nodeId: "s1", url: "http://a1.mp3" },
        { nodeId: "s2", url: "http://a2.mp3" },
      ],
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("mix-audio", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Mix Audio",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// after-effects
// ---------------------------------------------------------------------------

describe("after-effects", () => {
  it("rejects when no effect prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("after-effects", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No effect prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls generateAfterEffects on valid input", async () => {
    const vidNode: WorkflowNode = nodeOf("vid1", "image-to-video", { label: "V" })
    mockNodes = [
      makeNode("after-effects", { effectPrompt: "cinematic look" }),
      vidNode,
    ]
    mockEdges = [{ id: "e1", source: "vid1", target: "n1" }]
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockExtractNodeOutput.mockReturnValue("http://vid.mp4")
    mockGenerateAfterEffects.mockResolvedValue({
      effectPlan: { effects: [] },
    })
    await executeNode(
      makeNode("after-effects", { effectPrompt: "cinematic look" }),
      makeCtx(),
    )
    expect(mockGenerateAfterEffects).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// lottie-overlay
// ---------------------------------------------------------------------------

describe("lottie-overlay", () => {
  it("rejects when no overlay prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("lottie-overlay", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No overlay prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls generateLottieOverlay on valid input", async () => {
    const vidNode: WorkflowNode = nodeOf("vid1", "image-to-video", { label: "V" })
    mockNodes = [
      makeNode("lottie-overlay", { overlayPrompt: "add sparkles" }),
      vidNode,
    ]
    mockEdges = [
      { id: "e1", source: "vid1", target: "n1", targetHandle: "in" },
    ]
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockExtractNodeOutput.mockReturnValue("http://vid.mp4")
    mockGenerateLottieOverlay.mockResolvedValue({
      overlayPlan: { overlays: [] },
    })
    await executeNode(
      makeNode("lottie-overlay", { overlayPrompt: "add sparkles" }),
      makeCtx(),
    )
    expect(mockGenerateLottieOverlay).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 3d-title
// ---------------------------------------------------------------------------

describe("3d-title", () => {
  it("rejects when no title prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("3d-title", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No title prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls generate3DTitle on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockGenerate3DTitle.mockResolvedValue({ titlePlan: { objects: [] } })
    await executeNode(
      makeNode("3d-title", { titlePrompt: "epic 3D title" }),
      makeCtx(),
    )
    expect(mockGenerate3DTitle).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// motion-graphics
// ---------------------------------------------------------------------------

describe("motion-graphics", () => {
  it("calls generateMotionGraphics and sets running status", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockGenerateMotionGraphics.mockResolvedValue({
      motionPlan: { elements: [] },
    })
    await executeNode(
      makeNode("motion-graphics", { motionPrompt: "lower third" }),
      makeCtx(),
    )
    expect(mockGenerateMotionGraphics).toHaveBeenCalled()
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "running" }),
    )
  })

  it("calls generateMotionGraphics on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockGenerateMotionGraphics.mockResolvedValue({
      motionPlan: { elements: [] },
    })
    await executeNode(
      makeNode("motion-graphics", { motionPrompt: "lower third" }),
      makeCtx(),
    )
    expect(mockGenerateMotionGraphics).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// ai-writer
// ---------------------------------------------------------------------------

// NOTE: the standalone `ai-writer` execute block was folded into `llm-chat`
// (Generate Text merge, Task 12). The `ai-writer` node type still exists in
// types.ts until T18 and saved nodes are migrated to `llm-chat` on load (T17),
// so no `ai-writer`-typed node reaches `executeNode` in the merged state. These
// former ai-writer execution tests are migrated to `llm-chat` below.
describe("llm-chat", () => {
  it("rejects when no user prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(makeNode("llm-chat", {}), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No user prompt")
    expect(mockLlmChatStream).not.toHaveBeenCalled()
  })

  it("calls llmChatStream on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockLlmChatStream.mockResolvedValue({
      jobId: "j1",
      generatedText: "Hello world",
    })
    await executeNode(
      makeNode("llm-chat", {
        userInput: "Write something",
      }),
      makeCtx(),
    )
    expect(mockLlmChatStream).toHaveBeenCalled()
  })

  // Documents (decided 2026-11-13): the node's own links, always sent — on a
  // model that reads none the route refuses them, never a silent drop.
  it("sends the node's document links on any model", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockLlmChatStream.mockResolvedValue({ jobId: "j1", generatedText: "ok" })
    const links = ["https://media.example/a.pdf"]
    await executeNode(makeNode("llm-chat", { userInput: "summarise", llmModel: "gpt-6.1-terra", referenceFileUrls: links }), makeCtx())
    expect(mockLlmChatStream.mock.calls.at(-1)![0]).toMatchObject({ referenceFileUrls: links })
    await executeNode(makeNode("llm-chat", { userInput: "summarise", llmModel: "gemini-3.6-flash", referenceFileUrls: links }), makeCtx())
    expect(mockLlmChatStream.mock.calls.at(-1)![0]).toMatchObject({ referenceFileUrls: links })
    await executeNode(makeNode("llm-chat", { userInput: "summarise" }), makeCtx())
    expect(mockLlmChatStream.mock.calls.at(-1)![0]).not.toHaveProperty("referenceFileUrls")
  })

  it("rejects (no llmChatStream) when template.requiresImageRef and no image source connected", async () => {
    mockGetGenerateTextTemplate.mockReturnValue({
      id: "photo-shoot",
      label: "Photo Shoot Planner",
      systemPrompt: "",
      requiresImageRef: true,
    })
    mockResolveNodeInputs.mockReturnValue({})
    mockNodes = [makeNode("llm-chat", { templateId: "photo-shoot", userInput: "go" })]
    mockEdges = []
    const promise = executeNode(
      makeNode("llm-chat", { templateId: "photo-shoot", userInput: "go" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No reference image connected")
    expect(mockToastError).toHaveBeenCalled()
    expect(mockLlmChatStream).not.toHaveBeenCalled()
  })

  it("proceeds when custom template (no requiresImageRef) and no image source", async () => {
    mockGetGenerateTextTemplate.mockReturnValue({
      id: "custom",
      label: "Custom",
      systemPrompt: "",
    })
    mockResolveNodeInputs.mockReturnValue({})
    mockLlmChatStream.mockResolvedValue({ jobId: "j1", generatedText: "ok" })
    await executeNode(
      makeNode("llm-chat", { templateId: "custom", userInput: "go" }),
      makeCtx(),
    )
    expect(mockLlmChatStream).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it("proceeds when a non-custom template has requiresImageRef:false and no image source (locks the requiresImageRef gate, not id!=='custom')", async () => {
    // A user-defined template (random-UUID id, no requiresImageRef) — the T15
    // "Save as template" shape. Under the old `id !== "custom"` guard this would
    // be WRONGLY rejected; under `requiresImageRef` it must run.
    mockGetGenerateTextTemplate.mockReturnValue({
      id: "user-tpl-7f3a",
      label: "My Saved Prompt",
      systemPrompt: "",
      requiresImageRef: false,
    })
    mockResolveNodeInputs.mockReturnValue({})
    mockLlmChatStream.mockResolvedValue({ jobId: "j1", generatedText: "ok" })
    mockNodes = [makeNode("llm-chat", { templateId: "user-tpl-7f3a", userInput: "go" })]
    mockEdges = []
    await executeNode(
      makeNode("llm-chat", { templateId: "user-tpl-7f3a", userInput: "go" }),
      makeCtx(),
    )
    expect(mockLlmChatStream).toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it("sets generatedItems from the ===NEXT=== split on completion", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockLlmChatStream.mockResolvedValue({
      jobId: "j1",
      generatedText: "one===NEXT===two===NEXT===three",
    })
    await executeNode(
      makeNode("llm-chat", { userInput: "go" }),
      makeCtx(),
    )
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedItems: ["one", "two", "three"],
      }),
    )
  })

  // #1588: a cut-off answer fails the run server-side AFTER its tokens have
  // streamed into generatedText — and extractNodeOutput reads generatedText
  // whatever the status. The failure must not leave that fragment behind.
  it("on a failed run, puts back the last good result instead of the streamed fragment", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockNodes = [makeNode("llm-chat", {
      userInput: "go",
      generatedText: "# RADAR - NEW: (https://www.youtube.",
      generatedResults: [{ text: "yesterday's whole brief", jobId: "j0", timestamp: "t" }],
    })]
    mockLlmChatStream.mockRejectedValue(new Error("The answer was cut off"))

    const promise = executeNode(makeNode("llm-chat", { userInput: "go" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("cut off")

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "failed",
        generatedText: "yesterday's whole brief",
        activeResultIndex: 0,
      }),
    )
  })

  it("on a failed first run, leaves no text at all", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockNodes = [makeNode("llm-chat", { userInput: "go", generatedText: "half an ans" })]
    mockLlmChatStream.mockRejectedValue(new Error("The answer was cut off"))

    const promise = executeNode(makeNode("llm-chat", { userInput: "go" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("cut off")

    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ executionStatus: "failed", generatedText: "" }),
    )
  })
})

// ---------------------------------------------------------------------------
// text-to-audio
// ---------------------------------------------------------------------------

describe("text-to-audio", () => {
  it("rejects when no prompt", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("text-to-audio", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No prompt")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate on valid input", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "rain sounds" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("text-to-audio", {}), makeCtx())
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Text to Audio",
      expect.anything(),
      undefined,
    )
  })
})

// ---------------------------------------------------------------------------
// suno-mashup
// ---------------------------------------------------------------------------

describe("suno-mashup", () => {
  it("rejects when fewer than 2 audio inputs", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrls: ["http://a1.mp3"],
      audioUrl: "http://a1.mp3",
    })
    const promise = executeNode(
      makeNode("suno-mashup", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Need two audio inputs")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate with 2 audio inputs", async () => {
    mockResolveNodeInputs.mockReturnValue({
      audioUrl: "http://a1.mp3",
      audioUrl2: "http://a2.mp3",
    })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-mashup", { model: "chirp-v4", style: "rock" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Mashup",
      expect.anything(),
      expect.any(Function),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    // A node from before the Vocals choice sings the two songs' own words,
    // taking turns every 4 lines (sent resolved, as the server run sends it).
    expect(mockSunoMashupApi).toHaveBeenCalledWith({
      uploadUrlList: ["http://a1.mp3", "http://a2.mp3"],
      model: "chirp-v4",
      style: "rock",
      title: undefined,
      vocalGender: undefined,
      vocals: "songs",
      linesPerTurn: 4,
      lyrics: undefined,
      userId: "u1",
    })
  })

  it.each(["song1", "song2", "music-only"] as const)("sends the Vocals choice %s and none of the node's lyrics", async (vocals) => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a1.mp3", audioUrl2: "http://a2.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-mashup", { vocals, lyrics: "kept from before" }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockSunoMashupApi).toHaveBeenCalledWith(expect.objectContaining({ vocals, lyrics: undefined }))
  })

  it("\"lyrics\" sends the node's lyrics, and refuses before the run when there are none", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a1.mp3", audioUrl2: "http://a2.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(makeNode("suno-mashup", { vocals: "lyrics", lyrics: "  [Verse] mine  " }), makeCtx())
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockSunoMashupApi).toHaveBeenCalledWith(expect.objectContaining({ vocals: "lyrics", lyrics: "[Verse] mine" }))

    mockPollJobWithNodeUpdate.mockClear()
    const empty = executeNode(makeNode("suno-mashup", { vocals: "lyrics", lyrics: " " }), makeCtx())
    empty.catch(() => {})
    await expect(empty).rejects.toThrow("Mashup lyrics missing")
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
  })

  it("refuses a stored Vocals value that is none of the five before the run, never running it as the default", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://a1.mp3", audioUrl2: "http://a2.mp3" })
    const run = executeNode(makeNode("suno-mashup", { vocals: "instrumental" }), makeCtx())
    run.catch(() => {})
    await expect(run).rejects.toThrow("Mashup vocals unknown")
    expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// suno-replace-section
// ---------------------------------------------------------------------------

describe("suno-replace-section", () => {
  it("rejects when no taskId/audioId", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-replace-section", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Missing taskId/audioId")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate with timing params", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTaskId: "task-123", sunoTrackId: "audio-456" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-replace-section", {
        infillStartS: 10,
        infillEndS: 25,
        prompt: "guitar solo",
        tags: "rock",
        title: "My Song",
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Replace Section",
      expect.anything(),
      expect.any(Function),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSunoReplaceSectionApi).toHaveBeenCalledWith({
      taskId: "task-123",
      audioId: "audio-456",
      infillStartS: 10,
      infillEndS: 25,
      prompt: "guitar solo",
      tags: "rock",
      title: "My Song",
      userId: "u1",
    })
  })
})

// ---------------------------------------------------------------------------
// suno-style-boost
// ---------------------------------------------------------------------------

describe("suno-style-boost", () => {
  it("rejects when no content", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-style-boost", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No content")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls sunoStyleBoostApi with text content", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "pop lyrics about love" })
    mockSunoStyleBoostApi.mockResolvedValue({ text: "boosted pop lyrics" })
    await executeNode(
      makeNode("suno-style-boost", {}),
      makeCtx(),
    )
    expect(mockSunoStyleBoostApi).toHaveBeenCalledWith({
      content: "pop lyrics about love",
      userId: "u1",
    })
    expect(mockUpdateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        executionStatus: "completed",
        generatedText: "boosted pop lyrics",
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// suno-add-instrumental
// ---------------------------------------------------------------------------

describe("suno-add-instrumental", () => {
  it("rejects with no song: no wired audio, no link and no full Suno id pair", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-add-instrumental", { taskId: "only-the-task" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No song")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate with taskId/audioId and model", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTaskId: "task-123", sunoTrackId: "audio-456" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-add-instrumental", { model: "chirp-v4" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Add Instrumental",
      expect.anything(),
      expect.any(Function),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSunoAddInstrumentalApi).toHaveBeenCalledWith({
      taskId: "task-123",
      audioId: "audio-456",
      model: "chirp-v4",
      userId: "u1",
    })
  })

  it("sends a wired audio's file and the direction, leaving empty text and unset weights out", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "https://cdn.example.com/vocals.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-add-instrumental", { model: "V6", style: " lo-fi piano ", title: "", negativeTags: "metal", vocalGender: "female", styleWeight: 0, audioWeight: 0.7 }),
      makeCtx(),
    )
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    const sent = mockSunoAddInstrumentalApi.mock.calls[0][0]
    expect(sent).toMatchObject({
      uploadUrl: "https://cdn.example.com/vocals.mp3",
      model: "V6",
      style: "lo-fi piano",
      negativeTags: "metal",
      vocalGender: "female",
      styleWeight: 0,
      audioWeight: 0.7,
    })
    expect(sent.title).toBeUndefined()
    expect(sent.weirdnessConstraint).toBeUndefined()
    expect(sent.taskId).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// suno-add-vocals
// ---------------------------------------------------------------------------

describe("suno-add-vocals", () => {
  it("rejects with no song: no wired audio, no link and no full Suno id pair", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-add-vocals", { taskId: "only-the-task" }),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No song")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate with taskId/audioId and model", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTaskId: "task-123", sunoTrackId: "audio-456" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-add-vocals", { model: "chirp-v4" }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Add Vocals",
      expect.anything(),
      expect.any(Function),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSunoAddVocalsApi).toHaveBeenCalledWith({
      taskId: "task-123",
      audioId: "audio-456",
      model: "chirp-v4",
      userId: "u1",
    })
  })

  it("sends the typed link and the typed lyrics when nothing is wired", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-add-vocals", { model: "V6", uploadUrl: "https://cdn.example.com/beat.mp3", prompt: "  la la la  ", style: "soul" }),
      makeCtx(),
    )
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockSunoAddVocalsApi.mock.calls[0][0]).toMatchObject({
      uploadUrl: "https://cdn.example.com/beat.mp3",
      prompt: "la la la",
      style: "soul",
    })
  })

  it("a wired prompt wins over the typed one, and a wired Suno track sends its file and ids", async () => {
    mockResolveNodeInputs.mockReturnValue({ prompt: "wired lyrics", audioUrl: "https://cdn.example.com/track.mp3", sunoTaskId: "t1", sunoTrackId: "a1" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-add-vocals", { model: "V6", prompt: "typed lyrics" }),
      makeCtx(),
    )
    await mockPollJobWithNodeUpdate.mock.calls[0][1]()
    expect(mockSunoAddVocalsApi.mock.calls[0][0]).toMatchObject({
      uploadUrl: "https://cdn.example.com/track.mp3",
      taskId: "t1",
      audioId: "a1",
      prompt: "wired lyrics",
    })
  })
})

// ---------------------------------------------------------------------------
// suno-convert-wav
// ---------------------------------------------------------------------------

describe("suno-convert-wav", () => {
  it("rejects when no taskId/audioId", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-convert-wav", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Missing taskId/audioId")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("a wired stem with no Suno ids is refused, as the server refuses it — never the ids typed into the node (decided 2026-11-17)", async () => {
    for (const why of ["demucs", "no-ids"] as const) {
      mockPollJobWithNodeUpdate.mockClear()
      mockSunoConvertWavApi.mockClear()
      mockResolveNodeInputs.mockReturnValue({ sunoStemUnavailable: why })
      const promise = executeNode(makeNode("suno-convert-wav", { taskId: "pasted-task", audioId: "pasted-audio" }), makeCtx())
      promise.catch(() => {})
      await expect(promise).rejects.toThrow()
      expect(mockToastError).toHaveBeenCalled()
      expect(mockPollJobWithNodeUpdate).not.toHaveBeenCalled()
      expect(mockSunoConvertWavApi).not.toHaveBeenCalled()
    }
  })

  it("calls pollJobWithNodeUpdate with taskId/audioId", async () => {
    mockResolveNodeInputs.mockReturnValue({ sunoTaskId: "task-123", sunoTrackId: "audio-456" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-convert-wav", {}),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Convert WAV",
      expect.anything(),
      expect.any(Function),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSunoConvertWavApi).toHaveBeenCalledWith({
      taskId: "task-123",
      audioId: "audio-456",
      userId: "u1",
    })
  })
})

// ---------------------------------------------------------------------------
// suno-upload-extend
// ---------------------------------------------------------------------------

describe("suno-upload-extend", () => {
  it("rejects when no audio input", async () => {
    mockResolveNodeInputs.mockReturnValue({})
    const promise = executeNode(
      makeNode("suno-upload-extend", {}),
      makeCtx(),
    )
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("No audio input")
    expect(mockToastError).toHaveBeenCalled()
  })

  it("calls pollJobWithNodeUpdate with audio input and params", async () => {
    mockResolveNodeInputs.mockReturnValue({ audioUrl: "http://clip.mp3" })
    mockPollJobWithNodeUpdate.mockResolvedValue(undefined)
    await executeNode(
      makeNode("suno-upload-extend", {
        prompt: "extend the chorus",
        model: "chirp-v4",
        style: "pop",
        title: "My Song",
        continueAt: 60,
        defaultParamFlag: false,
      }),
      makeCtx(),
    )
    expect(mockPollJobWithNodeUpdate).toHaveBeenCalledWith(
      "n1",
      expect.any(Function),
      "generatedAudioUrl",
      "Suno Upload Extend",
      expect.anything(),
      expect.any(Function),
    )
    const apiCallFn = mockPollJobWithNodeUpdate.mock.calls[0][1]
    await apiCallFn()
    expect(mockSunoUploadExtendApi).toHaveBeenCalledWith({
      // Route schema requires `uploadUrl` (not legacy `audioUrl`) and numeric
      // `continueAt`; reshaped in fix/dag-execution-parity.
      uploadUrl: "http://clip.mp3",
      continueAt: 60,
      prompt: "extend the chorus",
      model: "chirp-v4",
      style: "pop",
      title: "My Song",
      negativeStyle: undefined,
      vocalGender: undefined,
      defaultParamFlag: false,
      userId: "u1",
    })
  })
})

// ---------------------------------------------------------------------------
// Scene3D layout-reference scoping on the node's OWN Run button
// ---------------------------------------------------------------------------

/**
 * Rule 1 of the greybox doctrine on the CANVAS path. The orchestrated DAG has
 * captioned an attached Scene3D clay render since the doctrine landed; this
 * path handed `/v1/generate-video` bare URLs, so pressing Run on the very same
 * node sent the clip unscoped — a greybox reference read as a greybox LOOK.
 *
 * The two facts under test are the ones the canvas owns: a clip's line rides
 * `referenceVideoCaptions` (the SAME route field an API caller fills, and the
 * same seat the orchestrator's `videoCaptions` lands on), and a still's line —
 * which has no caption seat — is appended to the prompt body. The wording
 * itself is pinned to the shared fixture, never restated here.
 */
describe("Scene3D layout scoping — canvas Run parity", () => {
  const MP4 = "https://r2.example/renders/table.mp4"
  const STILL_URL = "https://r2.example/frames/table-f0.png"
  const V2_PLAN = {
    planType: "3d-scene",
    schemaVersion: 2,
    revisionId: "rev-table",
    objects: [{ id: "a", name: "Green", role: "person" }],
    shots: [{ id: "s1", startFrame: 0, endFrameExclusive: 240 }],
  }
  const proNode: WorkflowNode = nodeOf("p1", "pro-3d-render", { label: "3D Render Pro", scenePlan: V2_PLAN, generatedVideoUrl: MP4 })

  it("text-to-video: the clay clip's scoping line rides referenceVideoCaptions", async () => {
    const t2v = makeNode("text-to-video", { provider: "seedance-2", prompt: "Two people talk at dusk." })
    mockNodes = [proNode, t2v]
    mockEdges = [{ id: "e1", source: "p1", target: "n1", sourceHandle: "video", targetHandle: "videoReferences" }]
    mockResolveNodeInputs.mockReturnValue({ referenceVideoUrls: [MP4] })
    mockExtractNodeOutput.mockImplementation(() => MP4)
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(t2v, makeCtx())

    // runTextToVideoGeneration(nodeId, prompt, ctx, provider, options, idem)
    const options = mockRunTextToVideoGeneration.mock.calls[0][4] as Record<string, unknown>
    expect(options.referenceVideoUrls).toEqual([MP4])
    expect(options.referenceVideoCaptions).toEqual([SCENE3D_LAYOUT_REFERENCE_SCOPING_LINE])
    // And the same line reaches the model on its seat, through the shared core.
    const prompt = mockRunTextToVideoGeneration.mock.calls[0][1] as string
    expect(prompt).toContain(SCENE3D_LAYOUT_REFERENCE_SCOPING_FIXTURE.clipRendered)
  })

  it("image-to-video: a still on the image rail gets its line in the prompt body", async () => {
    const i2v = makeNode("image-to-video", { provider: "seedance-2", prompt: "A slow push in." })
    mockNodes = [proNode, i2v]
    mockEdges = [{ id: "e1", source: "p1", target: "n1", sourceHandle: "stills", targetHandle: "imageReferences" }]
    mockResolveNodeInputs.mockReturnValue({ imageUrl: STILL_URL, referenceImageUrls: [STILL_URL] })
    mockExtractNodeOutput.mockImplementation(() => STILL_URL)
    mockRunVideoGeneration.mockResolvedValue(undefined)

    await executeNode(i2v, makeCtx())

    const prompt = mockRunVideoGeneration.mock.calls[0][8] as string
    expect(prompt).toContain(SCENE3D_LAYOUT_REFERENCE_SCOPING_FIXTURE.stillRendered)
    // An image seat has no caption seat, so nothing is claimed on the video rail.
    const extras = mockRunVideoGeneration.mock.calls[0][24] as Record<string, unknown> | undefined
    expect(extras?.referenceVideoCaptions).toBeUndefined()
  })

  it("sends no caption and changes no prompt when the reference is not a Scene3D render", async () => {
    const upload = workflowNode("u1", "upload-video", { videoUrl: "https://r2.example/uploads/handheld.mp4" })
    const t2v = makeNode("text-to-video", { provider: "seedance-2", prompt: "A handheld walk." })
    mockNodes = [upload, t2v]
    mockEdges = [{ id: "e1", source: "u1", target: "n1", sourceHandle: null, targetHandle: "videoReferences" }]
    mockResolveNodeInputs.mockReturnValue({ referenceVideoUrls: ["https://r2.example/uploads/handheld.mp4"] })
    mockExtractNodeOutput.mockImplementation(() => "https://r2.example/uploads/handheld.mp4")
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(t2v, makeCtx())

    const options = mockRunTextToVideoGeneration.mock.calls[0][4] as Record<string, unknown>
    expect(options.referenceVideoCaptions).toBeUndefined()
    expect(mockRunTextToVideoGeneration.mock.calls[0][1] as string).not.toContain(SCENE3D_LAYOUT_SCOPING_MARKER)
  })

  it("the UNIFIED generate-video node is covered by the re-type, not by an edit of its own", async () => {
    // `generate-video` has no handler of its own: it re-types to i2v/t2v and
    // recurses, keeping the SAME node id so the edge walk still resolves. If
    // that ever stopped being true, the node most users actually place would be
    // the one path with no scoping line.
    const gv = makeNode("generate-video", { provider: "seedance-2", prompt: "Two people talk at dusk." })
    mockNodes = [proNode, gv]
    mockEdges = [{ id: "e1", source: "p1", target: "n1", sourceHandle: "video", targetHandle: "videoReferences" }]
    mockResolveNodeInputs.mockReturnValue({ referenceVideoUrls: [MP4] })
    mockExtractNodeOutput.mockImplementation(() => MP4)
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(gv, makeCtx())

    const options = mockRunTextToVideoGeneration.mock.calls[0][4] as Record<string, unknown>
    expect(options.referenceVideoCaptions).toEqual([SCENE3D_LAYOUT_REFERENCE_SCOPING_LINE])
  })

  it("adds no second line when the prompt already scopes that seat", async () => {
    const t2v = makeNode("text-to-video", {
      provider: "seedance-2",
      prompt: `Two people talk at dusk.\n${SCENE3D_LAYOUT_REFERENCE_SCOPING_FIXTURE.clipRendered}`,
    })
    mockNodes = [proNode, t2v]
    mockEdges = [{ id: "e1", source: "p1", target: "n1", sourceHandle: "video", targetHandle: "videoReferences" }]
    mockResolveNodeInputs.mockReturnValue({ referenceVideoUrls: [MP4] })
    mockExtractNodeOutput.mockImplementation(() => MP4)
    mockRunTextToVideoGeneration.mockResolvedValue(undefined)

    await executeNode(t2v, makeCtx())

    const options = mockRunTextToVideoGeneration.mock.calls[0][4] as Record<string, unknown>
    expect(options.referenceVideoCaptions).toBeUndefined()
    const prompt = mockRunTextToVideoGeneration.mock.calls[0][1] as string
    expect(prompt.match(new RegExp(SCENE3D_LAYOUT_SCOPING_MARKER, "g"))?.length).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// A node's start the server refused: the credits check before any toast
// ---------------------------------------------------------------------------

/**
 * A node's own run refused for a credits shortfall that names its figures
 * opens the editor's not-enough-credits dialog: these executors ask the
 * credits half of the blocking-dialog check (`promptCreditsShortfall`) with
 * the refusal, and show their own toast only when no dialog took it — never
 * both. They used to answer every start failure with a toast, or with nothing
 * at all; a storage or subscription refusal still does exactly that (they do
 * not ask `checkStorageError`).
 */
describe("a node's start refused: the credits check before any toast", () => {
  const refusal = new Error("Insufficient credits. Required: 176, Available: 0")
  const video = () => {
    mockNodes = [makeNode("text-prompt", {}), workflowNode("vid1", "image-to-video", { label: "V" })]
    mockEdges = [{ id: "e1", source: "vid1", target: "n1", targetHandle: "in" }]
    mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" })
    mockExtractNodeOutput.mockReturnValue("http://vid.mp4")
  }
  const cases: ReadonlyArray<{ readonly type: SceneNodeType; readonly data: Record<string, unknown>; readonly arrange: () => void; readonly start: ReturnType<typeof vi.fn>; readonly toasts: boolean }> = [
    { type: "llm-chat", data: { userInput: "Write something" }, arrange: () => mockResolveNodeInputs.mockReturnValue({}), start: mockLlmChatStream, toasts: true },
    { type: "image-to-text", data: {}, arrange: () => mockResolveNodeInputs.mockReturnValue({ imageUrl: "http://img.png" }), start: mockImageToTextApi, toasts: true },
    { type: "after-effects", data: { effectPrompt: "cinematic look" }, arrange: video, start: mockGenerateAfterEffects, toasts: false },
    { type: "lottie-overlay", data: { overlayPrompt: "add sparkles" }, arrange: video, start: mockGenerateLottieOverlay, toasts: false },
    { type: "3d-title", data: { titlePrompt: "epic 3D title" }, arrange: () => mockResolveNodeInputs.mockReturnValue({}), start: mockGenerate3DTitle, toasts: false },
    { type: "suno-style-boost", data: {}, arrange: () => mockResolveNodeInputs.mockReturnValue({ prompt: "pop lyrics about love" }), start: mockSunoStyleBoostApi, toasts: false },
    { type: "split-media", data: {}, arrange: () => mockResolveNodeInputs.mockReturnValue({ videoUrl: "http://vid.mp4" }), start: mockSplitMediaApi, toasts: false },
    {
      type: "video-composer",
      data: { compositionPrompt: "compose this" },
      arrange: () => {
        mockResolveNodeInputs.mockReturnValue({})
        mockCollectMediaAssets.mockReturnValue([{ id: "a1", type: "video", url: "http://vid.mp4" }])
      },
      start: mockGenerateSceneGraph,
      toasts: false,
    },
  ]

  afterEach(() => {
    mockPromptCreditsShortfall.mockImplementation(() => false)
  })

  it.each(cases)("$type: the credits check takes the refusal, and no toast follows when it opened the dialog", async ({ type, data, arrange, start }) => {
    arrange()
    start.mockRejectedValue(refusal)
    mockPromptCreditsShortfall.mockImplementation(() => true)
    const ctx = makeCtx()
    const promise = executeNode(makeNode(type, data), ctx)
    promise.catch(() => {})
    await expect(promise).rejects.toBe(refusal)
    expect(mockPromptCreditsShortfall).toHaveBeenCalledWith(refusal, ctx)
    expect(mockCheckStorageError).not.toHaveBeenCalled()
    expect(mockToastError).not.toHaveBeenCalled()
    // The node still says it did not run, in the server's words.
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "failed" }))
  })

  it.each(cases)("$type: a refusal no dialog takes keeps what it showed before", async ({ type, data, arrange, start, toasts }) => {
    arrange()
    start.mockRejectedValue(refusal)
    const ctx = makeCtx()
    const promise = executeNode(makeNode(type, data), ctx)
    promise.catch(() => {})
    await expect(promise).rejects.toBe(refusal)
    expect(mockPromptCreditsShortfall).toHaveBeenCalledWith(refusal, ctx)
    // Storage and the subscription ask are not this lane's dialogs: the whole check is never asked.
    expect(mockCheckStorageError).not.toHaveBeenCalled()
    // Its own toast where it had one; a node that only marked the failure still does only that.
    expect(mockToastError).toHaveBeenCalledTimes(toasts ? 1 : 0)
  })
})
