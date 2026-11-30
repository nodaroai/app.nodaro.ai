import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockGenerateCharacter = vi.fn()
const mockGenerateCharacterAsset = vi.fn()
const mockSaveCharacter = vi.fn()
const mockGenerateFace = vi.fn()
const mockSaveFace = vi.fn()
const mockGenerateObject = vi.fn()
const mockGenerateObjectAsset = vi.fn()
const mockSaveObject = vi.fn()
const mockGenerateLocation = vi.fn()
const mockGenerateLocationAsset = vi.fn()
const mockSaveLocation = vi.fn()
const mockGetJobStatusLean = vi.fn()
const mockPollJobToCompletion = vi.fn()
const mockUpdateNodeData = vi.fn()
const mockToastInfo = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
// The editor's blocking-dialog check (types.ts) and its credits half (credits-shortfall.ts).
const mockCheckStorageError = vi.fn((_err: unknown, _ctx: unknown) => false)
const mockPromptCreditsShortfall = vi.fn((_err: unknown, _ctx: unknown) => false)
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
      edges: [],
      userPromptTemplates: {},
      flowPromptTemplates: {},
    }),
  },
}))

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user1" } } }) },
  }),
}))

vi.mock("@/lib/prompt-templates", () => ({
  resolveTemplate: () => "Generate {{description}} in {{style}} style",
  applyTemplate: (t: string, vars: Record<string, string>) => {
    let result = t
    for (const [k, v] of Object.entries(vars)) result = result.replace(`{{${k}}}`, v)
    return result
  },
}))

vi.mock("@/lib/api", () => ({
  generateCharacter: (...args: unknown[]) => mockGenerateCharacter(...args),
  generateCharacterAsset: (...args: unknown[]) => mockGenerateCharacterAsset(...args),
  saveCharacter: (...args: unknown[]) => mockSaveCharacter(...args),
  generateFace: (...args: unknown[]) => mockGenerateFace(...args),
  saveFace: (...args: unknown[]) => mockSaveFace(...args),
  generateObject: (...args: unknown[]) => mockGenerateObject(...args),
  generateObjectAsset: (...args: unknown[]) => mockGenerateObjectAsset(...args),
  saveObject: (...args: unknown[]) => mockSaveObject(...args),
  generateLocation: (...args: unknown[]) => mockGenerateLocation(...args),
  generateLocationAsset: (...args: unknown[]) => mockGenerateLocationAsset(...args),
  saveLocation: (...args: unknown[]) => mockSaveLocation(...args),
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
}))

vi.mock("../types", () => ({
  WorkflowStaleError: class WorkflowStaleError extends Error {
    constructor() { super("Workflow changed during execution") }
  },
  MAX_CONSECUTIVE_POLL_FAILURES: 3,
  checkStorageError: (err: unknown, ctx: unknown) => mockCheckStorageError(err, ctx),
}))

vi.mock("../credits-shortfall", () => ({
  promptCreditsShortfall: (err: unknown, ctx: unknown) => mockPromptCreditsShortfall(err, ctx),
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
  pollJobToCompletion: (...args: unknown[]) => mockPollJobToCompletion(...args),
  setSuppressToasts: () => {},
  guardedToast: {
    info: (...args: unknown[]) => mockToastInfo(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

import {
  runCharacterGeneration,
  runFaceGeneration,
  runObjectGeneration,
  runLocationGeneration,
  handleGenerateCharacterAsset,
  handleGenerateObjectAsset,
  handleGenerateLocationAsset,
} from "../asset-executors"
import type {
  CharacterNodeData,
  FaceNodeData,
  LocationNodeData,
  ObjectNodeData,
  WorkflowNode,
} from "@/types/nodes"
import type { ExecutionContext } from "../types"
import { dataFactory, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"

const makeCtx = executionContext

// Each node's data as its definition's defaultData builds it (NODE_DEFINITIONS
// in @/types/nodes); a test sets the fields it is about.
const characterData = dataFactory<CharacterNodeData>({
  label: "Character Asset",
  characterDbId: "",
  characterName: "",
  description: "",
  sourceImageUrl: "",
  gender: "other",
  style: "realistic",
  baseOutfit: "",
  characterSheet: null,
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
  expressionSheet: "",
  poseSheet: "",
  lightingSheet: "",
  anglesSheet: "",
  expressions: [],
  poses: [],
  lightingVariations: [],
  angles: [],
  bodyAngles: [],
  expressionStatus: "idle",
  poseStatus: "idle",
  lightingStatus: "idle",
  anglesStatus: "idle",
  bodyAnglesStatus: "idle",
  customVariations: [],
  motions: [],
  motionStatus: "idle",
  voice: null,
  personality: null,
})

const faceData = dataFactory<FaceNodeData>({
  label: "Face",
  faceDbId: "",
  faceName: "",
  description: "",
  sourceImageUrl: "",
  style: "realistic",
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
})

const objectData = dataFactory<ObjectNodeData>({
  label: "Object/Props Asset",
  objectDbId: "",
  objectName: "",
  description: "",
  category: "other",
  style: "realistic",
  sourceImageUrl: "",
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
  angles: [],
  materials: [],
  variations: [],
  anglesStatus: "idle",
  materialsStatus: "idle",
  variationsStatus: "idle",
  customVariations: [],
  motionClips: [],
  motionStatus: "idle",
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: true,
})

const locationData = dataFactory<LocationNodeData>({
  label: "Location Asset",
  locationDbId: "",
  locationName: "",
  description: "",
  category: "other",
  style: "realistic",
  sourceImageUrl: "",
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
  timeOfDay: [],
  weather: [],
  angles: [],
  lighting: [],
  lightingStatus: "idle",
  seasons: [],
  seasonsStatus: "idle",
  atmosphereMotions: [],
  atmosphereStatus: "idle",
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: true,
  timeOfDayStatus: "idle",
  weatherStatus: "idle",
  anglesStatus: "idle",
  customVariations: [],
})

beforeEach(() => {
  vi.clearAllMocks()
  mockNodes = []
  mockSaveCharacter.mockResolvedValue({ id: "db1" })
  mockSaveFace.mockResolvedValue({ id: "db1" })
  mockSaveObject.mockResolvedValue({ id: "db1" })
  mockSaveLocation.mockResolvedValue({ id: "db1" })
})

// ---------------------------------------------------------------------------
// runCharacterGeneration
// ---------------------------------------------------------------------------
describe("runCharacterGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateCharacter.mockReturnValue(new Promise(() => {}))
    runCharacterGeneration("n1", characterData({ characterName: "Alice", label: "Char" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "running" }))
  })

  it("calls generateCharacter with correct params", () => {
    mockGenerateCharacter.mockReturnValue(new Promise(() => {}))
    runCharacterGeneration(
      "n1",
      characterData({
        characterName: "Bob",
        description: "A wizard",
        gender: "male",
        style: "fantasy",
        baseOutfit: "robe",
        sourceImageUrl: "http://img.png",
        label: "Char",
      }),
      makeCtx({ userId: "u2" }),
    )
    expect(mockGenerateCharacter).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Bob",
        description: "A wizard",
        gender: "male",
        style: "fantasy",
        baseOutfit: "robe",
        sourceImageUrl: "http://img.png",
        userId: "u2",
      }),
    )
  })

  it("rejects when API fails", async () => {
    mockGenerateCharacter.mockRejectedValue(new Error("API down"))
    const promise = runCharacterGeneration("n1", characterData({ characterName: "Alice", label: "Char" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("API down")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "failed" }))
  })
})

// ---------------------------------------------------------------------------
// runFaceGeneration
// ---------------------------------------------------------------------------
describe("runFaceGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateFace.mockReturnValue(new Promise(() => {}))
    runFaceGeneration("n1", faceData({ faceName: "Face1", label: "Face" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "running" }))
  })

  it("calls generateFace with correct params", () => {
    mockGenerateFace.mockReturnValue(new Promise(() => {}))
    runFaceGeneration(
      "n1",
      faceData({
        faceName: "Hero",
        description: "Scarred face",
        style: "realistic",
        sourceImageUrl: "http://face.png",
        label: "Face",
      }),
      makeCtx({ userId: "u3" }),
    )
    expect(mockGenerateFace).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Hero",
        description: "Scarred face",
        style: "realistic",
        sourceImageUrl: "http://face.png",
        userId: "u3",
      }),
    )
  })

  it("rejects when API fails", async () => {
    mockGenerateFace.mockRejectedValue(new Error("Face API error"))
    const promise = runFaceGeneration("n1", faceData({ faceName: "Face1", label: "Face" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Face API error")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "failed" }))
  })
})

// ---------------------------------------------------------------------------
// runObjectGeneration
// ---------------------------------------------------------------------------
describe("runObjectGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateObject.mockReturnValue(new Promise(() => {}))
    runObjectGeneration("n1", objectData({ objectName: "Sword", label: "Obj" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "running" }))
  })

  it("calls generateObject with correct params (Phase E3/3 — defaults count=1 with no extras)", () => {
    mockGenerateObject.mockReturnValue(new Promise(() => {}))
    runObjectGeneration(
      "n1",
      objectData({
        objectName: "Shield",
        description: "Wooden shield",
        category: "weapon",
        style: "medieval",
        sourceImageUrl: "http://shield.png",
        label: "Obj",
      }),
      makeCtx({ userId: "u4" }),
    )
    expect(mockGenerateObject).toHaveBeenCalledWith({
      name: "Shield",
      description: "Wooden shield",
      category: "weapon",
      style: "medieval",
      sourceImageUrl: "http://shield.png",
      userId: "u4",
      // Phase E3/3 default extras — count=1, the rest undefined when no
      // extras object is passed.
      count: 1,
      attachToObjectId: undefined,
      attachName: undefined,
      seedPromptHint: undefined,
      expectedUpdatedAt: undefined,
    })
  })

  it("forwards Phase E3/3 extras (attachToObjectId / attachName / seedPromptHint / expectedUpdatedAt) to generateObject", () => {
    mockGenerateObject.mockReturnValue(new Promise(() => {}))
    runObjectGeneration(
      "n1",
      objectData({
        objectName: "Excalibur",
        category: "weapon",
        style: "realistic",
        label: "Obj",
      }),
      makeCtx({ userId: "u5" }),
      {
        attachToObjectId: "obj-uuid-abc",
        attachName: "Excalibur",
        seedPromptHint: "a legendary sword",
        expectedUpdatedAt: "2026-05-21T11:00:00.000Z",
        count: 1,
      },
    )
    expect(mockGenerateObject).toHaveBeenCalledWith(expect.objectContaining({
      name: "Excalibur",
      attachToObjectId: "obj-uuid-abc",
      attachName: "Excalibur",
      seedPromptHint: "a legendary sword",
      expectedUpdatedAt: "2026-05-21T11:00:00.000Z",
      count: 1,
    }))
  })

  it("normalizes a { jobIds: [...] } multi-candidate response to the first jobId", async () => {
    mockGenerateObject.mockResolvedValue({ jobIds: ["job-a", "job-b"] })
    // Suppress unhandled rejection — we never resolve the poll loop in
    // this test; the assertion only checks the first updateNodeData call
    // captured the right currentJobId.
    runObjectGeneration("n1", objectData({ objectName: "Shield", label: "Obj" }), makeCtx()).catch(() => {})
    // Yield to the .then() handler so currentJobId is committed
    await new Promise((r) => setTimeout(r, 10))
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ currentJobId: "job-a" }))
  })

  it("rejects when API fails", async () => {
    mockGenerateObject.mockRejectedValue(new Error("Object API error"))
    const promise = runObjectGeneration("n1", objectData({ objectName: "Sword", label: "Obj" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Object API error")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "failed" }))
  })
})

// ---------------------------------------------------------------------------
// runLocationGeneration
// ---------------------------------------------------------------------------
describe("runLocationGeneration", () => {
  it("sets running status initially", () => {
    mockGenerateLocation.mockReturnValue(new Promise(() => {}))
    runLocationGeneration("n1", locationData({ locationName: "Forest", label: "Loc" }), makeCtx())
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "running" }))
  })

  it("calls generateLocation with correct params", () => {
    mockGenerateLocation.mockReturnValue(new Promise(() => {}))
    runLocationGeneration(
      "n1",
      locationData({
        locationName: "Castle",
        description: "Dark castle",
        category: "historical",
        style: "gothic",
        sourceImageUrl: "http://castle.png",
        label: "Loc",
      }),
      makeCtx({ userId: "u5" }),
    )
    expect(mockGenerateLocation).toHaveBeenCalledWith({
      name: "Castle",
      description: "Dark castle",
      category: "historical",
      style: "gothic",
      sourceImageUrl: "http://castle.png",
      userId: "u5",
    })
  })

  it("rejects when API fails", async () => {
    mockGenerateLocation.mockRejectedValue(new Error("Location API error"))
    const promise = runLocationGeneration("n1", locationData({ locationName: "Forest", label: "Loc" }), makeCtx())
    promise.catch(() => {})
    await expect(promise).rejects.toThrow("Location API error")
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ executionStatus: "failed" }))
  })
})

// ---------------------------------------------------------------------------
// handleGenerateCharacterAsset
// ---------------------------------------------------------------------------
describe("handleGenerateCharacterAsset", () => {
  it("returns early when node not found", async () => {
    mockNodes = []
    await handleGenerateCharacterAsset("missing", "expressions", makeCtx())
    expect(mockGenerateCharacterAsset).not.toHaveBeenCalled()
  })

  it("shows error when no characterName", async () => {
    mockNodes = [workflowNode("n1", "character", { characterName: "", label: "Char" })]
    await handleGenerateCharacterAsset("n1", "expressions", makeCtx())
    expect(mockToastError).toHaveBeenCalledWith("Set a character name first")
    expect(mockGenerateCharacterAsset).not.toHaveBeenCalled()
  })

  it("shows error when no portrait URL", async () => {
    mockNodes = [workflowNode("n1", "character", { characterName: "Alice", generatedResults: [], label: "Char" })]
    await handleGenerateCharacterAsset("n1", "expressions", makeCtx())
    expect(mockToastError).toHaveBeenCalledWith("Generate or upload a main portrait first")
    expect(mockGenerateCharacterAsset).not.toHaveBeenCalled()
  })

  it("generates all expression variants", async () => {
    mockNodes = [workflowNode("n1", "character", { characterName: "Alice", generatedResults: [{ url: "http://portrait.png" }], activeResultIndex: 0, label: "Char" })]
    mockGenerateCharacterAsset.mockResolvedValue({ jobId: "j1" })
    mockPollJobToCompletion.mockResolvedValue("http://result.png")

    await handleGenerateCharacterAsset("n1", "expressions", makeCtx())

    // expressions has 6 variants: neutral, smile, angry, surprised, sad, talking
    expect(mockGenerateCharacterAsset).toHaveBeenCalledTimes(6)
    expect(mockPollJobToCompletion).toHaveBeenCalledTimes(6)
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ expressionStatus: "completed" }))
    expect(mockToastSuccess).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// handleGenerateObjectAsset
// ---------------------------------------------------------------------------
describe("handleGenerateObjectAsset", () => {
  it("returns early when node not found", async () => {
    mockNodes = []
    await handleGenerateObjectAsset("missing", "angles", makeCtx())
    expect(mockGenerateObjectAsset).not.toHaveBeenCalled()
  })

  it("shows error when no objectName", async () => {
    mockNodes = [workflowNode("n1", "object", { objectName: "", label: "Obj" })]
    await handleGenerateObjectAsset("n1", "angles", makeCtx())
    expect(mockToastError).toHaveBeenCalledWith("Set an object name first")
    expect(mockGenerateObjectAsset).not.toHaveBeenCalled()
  })

  it("shows error when no main image", async () => {
    mockNodes = [workflowNode("n1", "object", { objectName: "Chair", generatedResults: [], label: "Obj" })]
    await handleGenerateObjectAsset("n1", "angles", makeCtx())
    expect(mockToastError).toHaveBeenCalledWith("Generate or upload a main image first")
    expect(mockGenerateObjectAsset).not.toHaveBeenCalled()
  })

  it("generates all angle variants", async () => {
    mockNodes = [workflowNode("n1", "object", { objectName: "Chair", generatedResults: [{ url: "http://chair.png" }], activeResultIndex: 0, label: "Obj" })]
    mockGenerateObjectAsset.mockResolvedValue({ jobId: "j1" })
    mockPollJobToCompletion.mockResolvedValue("http://result.png")

    await handleGenerateObjectAsset("n1", "angles", makeCtx())

    // angles has 5 variants: front, side, top, back, three-quarter
    expect(mockGenerateObjectAsset).toHaveBeenCalledTimes(5)
    expect(mockPollJobToCompletion).toHaveBeenCalledTimes(5)
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ anglesStatus: "completed" }))
    expect(mockToastSuccess).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// handleGenerateLocationAsset
// ---------------------------------------------------------------------------
describe("handleGenerateLocationAsset", () => {
  it("returns early when node not found", async () => {
    mockNodes = []
    await handleGenerateLocationAsset("missing", "timeOfDay", makeCtx())
    expect(mockGenerateLocationAsset).not.toHaveBeenCalled()
  })

  it("shows error when no locationName", async () => {
    mockNodes = [workflowNode("n1", "location", { locationName: "", label: "Loc" })]
    await handleGenerateLocationAsset("n1", "timeOfDay", makeCtx())
    expect(mockToastError).toHaveBeenCalledWith("Set a location name first")
    expect(mockGenerateLocationAsset).not.toHaveBeenCalled()
  })

  it("shows error when no main image", async () => {
    mockNodes = [workflowNode("n1", "location", { locationName: "Forest", generatedResults: [], label: "Loc" })]
    await handleGenerateLocationAsset("n1", "timeOfDay", makeCtx())
    expect(mockToastError).toHaveBeenCalledWith("Generate or upload a main image first")
    expect(mockGenerateLocationAsset).not.toHaveBeenCalled()
  })

  it("generates all timeOfDay variants", async () => {
    mockNodes = [workflowNode("n1", "location", { locationName: "Forest", generatedResults: [{ url: "http://forest.png" }], activeResultIndex: 0, label: "Loc" })]
    mockGenerateLocationAsset.mockResolvedValue({ jobId: "j1" })
    mockPollJobToCompletion.mockResolvedValue("http://result.png")

    await handleGenerateLocationAsset("n1", "timeOfDay", makeCtx())

    // timeOfDay has 6 variants: dawn, morning, noon, afternoon, dusk, night
    expect(mockGenerateLocationAsset).toHaveBeenCalledTimes(6)
    expect(mockPollJobToCompletion).toHaveBeenCalledTimes(6)
    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", expect.objectContaining({ timeOfDayStatus: "completed" }))
    expect(mockToastSuccess).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// A batch stopped part-way by a credits shortfall
// ---------------------------------------------------------------------------

/**
 * A batch (expressions, angles, times of day) whose third variant is refused
 * for a credits shortfall: the not-enough-credits dialog opens (the batch asks
 * the credits check with the refusal), and the batch's own summary still says
 * how many it generated — that toast reports what the batch produced, not the
 * refusal. A storage or subscription refusal is not this batch's dialog: the
 * whole check is never asked, so it shows the summary alone, as before.
 */
describe("asset batches stopped part-way by a credits shortfall", () => {
  const refusal = new Error("Insufficient credits. Required: 20, Available: 5")
  const batches = [
    {
      name: "character expressions",
      node: workflowNode("n1", "character", { characterName: "Alice", generatedResults: [{ url: "http://portrait.png" }], activeResultIndex: 0, label: "Char" }),
      start: mockGenerateCharacterAsset,
      run: (ctx: ExecutionContext) => handleGenerateCharacterAsset("n1", "expressions", ctx),
      total: 6,
    },
    {
      name: "object angles",
      node: workflowNode("n1", "object", { objectName: "Chair", generatedResults: [{ url: "http://chair.png" }], activeResultIndex: 0, label: "Obj" }),
      start: mockGenerateObjectAsset,
      run: (ctx: ExecutionContext) => handleGenerateObjectAsset("n1", "angles", ctx),
      total: 5,
    },
    {
      name: "location times of day",
      node: workflowNode("n1", "location", { locationName: "Forest", generatedResults: [{ url: "http://forest.png" }], activeResultIndex: 0, label: "Loc" }),
      start: mockGenerateLocationAsset,
      run: (ctx: ExecutionContext) => handleGenerateLocationAsset("n1", "timeOfDay", ctx),
      total: 6,
    },
  ]

  afterEach(() => {
    mockPromptCreditsShortfall.mockImplementation(() => false)
  })

  it.each(batches)("$name: the dialog opens, and the summary still says 2 of $total were generated — without the refusal's sentence", async ({ node, start, run, total }) => {
    mockNodes = [node]
    start.mockResolvedValueOnce({ jobId: "j1" }).mockResolvedValueOnce({ jobId: "j2" }).mockRejectedValueOnce(refusal)
    mockPollJobToCompletion.mockResolvedValue("http://result.png")
    mockPromptCreditsShortfall.mockImplementation(() => true)
    const ctx = makeCtx()
    await run(ctx)
    expect(mockPromptCreditsShortfall).toHaveBeenCalledWith(refusal, ctx)
    expect(mockCheckStorageError).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledTimes(1)
    expect(String(mockToastError.mock.calls[0]![0])).toMatch(new RegExp(`\\(2/${total} completed\\)$`))
    // The count only: the refusal's own sentence is the dialog's, never repeated under the summary.
    expect(mockToastError.mock.calls[0]![1]).toBeUndefined()
  })

  it.each(batches)("$name: a refusal no dialog takes shows exactly the summary it always did", async ({ node, start, run, total }) => {
    mockNodes = [node]
    start.mockResolvedValueOnce({ jobId: "j1" }).mockResolvedValueOnce({ jobId: "j2" }).mockRejectedValueOnce(refusal)
    mockPollJobToCompletion.mockResolvedValue("http://result.png")
    const ctx = makeCtx()
    await run(ctx)
    expect(mockCheckStorageError).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledTimes(1)
    expect(String(mockToastError.mock.calls[0]![0])).toMatch(new RegExp(`\\(2/${total} completed\\)$`))
    // Exactly as before: the refusal's sentence under the summary.
    expect(mockToastError.mock.calls[0]![1]).toEqual({ description: refusal.message })
  })
})
