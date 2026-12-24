/**
 * A workflow run's video reference on an image node (node-executor.ts, step
 * 2a'', decided 2026-12-23): the DAG twin of the image routes' preHandler.
 * Before anything is reserved the run asks the same check — its models (on a
 * node set to several, every one), its mask on Modify Image — and a refusal
 * deletes the placeholder row, reserves nothing, queues nothing, and carries
 * the check's code and sentence into the node's state.
 *
 * Every external dependency is stubbed, as in node-executor-dubbing-source-gate.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"

const { check, built, mockCheckCredits, mockReserveCredits, mockQueueAdd } = vi.hoisted(() => ({
  check: { imageVideoReferenceRefusal: vi.fn(async (_args: unknown): Promise<unknown> => undefined) },
  built: { jobName: "generate-image", payload: {} as Record<string, unknown> },
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockQueueAdd: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/image-video-reference.js", () => ({ imageVideoReferenceRefusal: check.imageVideoReferenceRefusal }))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", PORT: 8000 },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

vi.mock("@/lib/content-restriction-gate.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/content-restriction-gate.js")>("@/lib/content-restriction-gate.js")
  return { ...actual, restrictedInputKey: vi.fn(async () => null) }
})

vi.mock("@/ee/billing/credits.js", () => ({
  CreditsService: { checkCredits: mockCheckCredits, reserveCredits: mockReserveCredits },
}))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: mockQueueAdd } }))
vi.mock("@/lib/render-queue.js", () => ({ renderQueue: { add: mockQueueAdd } }))
vi.mock("@/workers/shared.js", () => ({ refundJobCredits: vi.fn().mockResolvedValue(undefined) }))

vi.mock("../payload-builder.js", () => ({
  buildPayload: vi.fn(() => ({
    jobName: built.jobName,
    queueName: "video-generation",
    modelIdentifier: "nano-banana-3",
    payload: built.payload,
  })),
}))
vi.mock("../output-extractor.js", () => ({ buildNodeOutputFromJobData: vi.fn() }))
vi.mock("../resolve-field-mappings.js", () => ({
  resolveFieldMappings: vi.fn((node: unknown) => ({ node, appliedMappings: [] })),
  NODE_MAPPABLE_FIELDS: {},
}))
vi.mock("../execution-graph.js", () => ({
  isSourceNode: vi.fn().mockReturnValue(false),
  isSkipNode: vi.fn().mockReturnValue(false),
}))
vi.mock("../inline-executor.js", () => ({}))
vi.mock("../sub-workflow-handler.js", () => ({}))
vi.mock("@nodaro/prompts/assembly", () => ({
  appendField: vi.fn((a: string) => a), appendMusicMeta: vi.fn(), assembleImageInput: vi.fn(() => ({ prompt: "", referenceImageUrls: [] })),
  assembleSunoInput: vi.fn(() => ({})), composeSoundHintFromConnections: vi.fn(() => null), resolveVideoReferenceCore: vi.fn(() => ({})),
  truncateForField: vi.fn((s: string) => s),
}))
vi.mock("@nodaro/prompts/catalog-packs", () => ({}))
vi.mock("@nodaro/prompts/doctrine", () => ({
  buildCharacterPrompt: vi.fn(() => ""), buildCreaturePrompt: vi.fn(() => ""),
  buildFaceTemplateInputs: vi.fn(() => ({})), buildLocationPrompt: vi.fn(() => ""),
  buildObjectPrompt: vi.fn(() => ""), characterLockToRefLock: vi.fn(),
  collectIdentityLockClause: vi.fn(() => ""),
}))
vi.mock("@nodaro/prompts/person", () => ({}))
vi.mock("@nodaro/prompts/picker-art", () => ({}))
vi.mock("@nodaro/prompts/picker-catalogs", () => ({
  getParameterPromptHint: vi.fn(() => ""), pickerFanoutTargets: vi.fn(() => []),
}))
vi.mock("@nodaro/prompts/pickers", () => ({}))
vi.mock("@nodaro/prompts/presets", () => ({}))
vi.mock("@nodaro/prompts/prompt-builder", () => ({
  buildImagePrompt: vi.fn(() => ({ prompt: "" })), buildScenePrompt: vi.fn(() => ""),
}))
vi.mock("@nodaro/prompts/prompt-fields", () => ({}))
vi.mock("@nodaro/shared/apps", async (importOriginal) => ({
  ...await importOriginal<typeof import("@nodaro/shared/apps")>(),
  mergeExposedSettings: vi.fn().mockReturnValue({ settings: {}, exposedSettingValues: {} }),
  applyHandleInputOverride: vi.fn().mockImplementation((_e, node) => node),
  isHandleInputWired: vi.fn().mockReturnValue(false),
}))

import { executeNode } from "../node-executor.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"
import { supabase } from "@/lib/supabase.js"

const CLIP = "https://media.nodaro.ai/clip.mp4"
const MASK = "https://media.nodaro.ai/mask.png"

function makeNode(type: string, data: Record<string, unknown>): SimpleNode {
  return { id: "n1", type, data }
}

function makeCtx(): OrchestratorContext {
  return {
    executionId: "exec-1",
    workflowId: "wf-1",
    userId: "user-1",
    triggerType: "manual",
    cancelled: false,
    isAppRun: false,
    onJobCreated: vi.fn(),
  } as unknown as OrchestratorContext
}

const deletedIds: string[] = []

beforeEach(() => {
  vi.clearAllMocks()
  check.imageVideoReferenceRefusal.mockImplementation(async () => undefined)
  built.jobName = "generate-image"
  built.payload = { jobId: "test-job-id", prompt: "a dancer", provider: "nano-banana-3", referenceVideoUrls: [CLIP] }
  deletedIds.length = 0
  mockCheckCredits.mockResolvedValue({ allowed: true, balance: 500, watermark: false })
  // The reservation throws a sentinel so the allowed path stops cleanly
  // before polling the job (the full happy path waits on a status flip).
  mockReserveCredits.mockRejectedValue(new Error("reservation-sentinel"))

  const mockSingle = vi.fn().mockResolvedValue({ data: { id: "test-job-id" }, error: null })
  const mockInsert = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: mockSingle }) })
  const mockUpdate = vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) }))
  const mockDelete = vi.fn().mockReturnValue({
    eq: vi.fn((field: string, value: string) => {
      if (field === "id") deletedIds.push(value)
      return Promise.resolve({ error: null })
    }),
  })
  vi.mocked(supabase.from).mockReturnValue({
    insert: mockInsert,
    update: mockUpdate,
    delete: mockDelete,
    select: vi.fn(),
  } as unknown as ReturnType<typeof supabase.from>)
})

describe("node-executor: an image run's video reference is checked before the reservation", () => {
  it("a usable video goes on to the reservation, asked with the node's model", async () => {
    await expect(executeNode(makeNode("generate-image", { provider: "nano-banana-3" }), {}, [], [], {}, makeCtx())).rejects.toThrow("reservation-sentinel")
    expect(check.imageVideoReferenceRefusal).toHaveBeenCalledTimes(1)
    expect(check.imageVideoReferenceRefusal.mock.calls[0]![0]).toMatchObject({ models: ["nano-banana-3"], videoUrls: [CLIP], masked: false })
    expect(check.imageVideoReferenceRefusal.mock.invocationCallOrder[0]).toBeLessThan(mockReserveCredits.mock.invocationCallOrder[0]!)
  })

  it("a refusal deletes the placeholder row, reserves nothing, queues nothing, and carries the check's code", async () => {
    check.imageVideoReferenceRefusal.mockResolvedValueOnce({
      status: 400,
      code: "video_reference_too_long",
      message: "Nano Banana 3 takes a video of up to 10 minutes; this one runs 12:06. Trim it first. Nothing was charged.",
    })
    await expect(executeNode(makeNode("generate-image", { provider: "nano-banana-3" }), {}, [], [], {}, makeCtx())).rejects.toMatchObject({
      errorCode: "video_reference_too_long",
      message: "Nano Banana 3 takes a video of up to 10 minutes; this one runs 12:06. Trim it first. Nothing was charged.",
    })
    expect(deletedIds).toEqual(["test-job-id"])
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockQueueAdd).not.toHaveBeenCalled()
  })

  it("a node set to several models is asked with every one of them", async () => {
    await expect(executeNode(makeNode("generate-image", { provider: "nano-banana-3", providers: ["nano-banana-3", "nano-banana-2"] }), {}, [], [], {}, makeCtx())).rejects.toThrow()
    const asked = check.imageVideoReferenceRefusal.mock.calls[0]![0] as { models: string[] }
    expect(asked.models).toEqual(expect.arrayContaining(["nano-banana-3", "nano-banana-2"]))
  })

  it("Modify Image (an image-to-image job) is asked with its mask", async () => {
    built.jobName = "image-to-image"
    built.payload = { jobId: "test-job-id", prompt: "x", provider: "nano-banana-3", imageUrl: "https://media.nodaro.ai/src.png", maskUrl: MASK, referenceVideoUrls: [CLIP] }
    await expect(executeNode(makeNode("modify-image", { provider: "nano-banana-3" }), {}, [], [], {}, makeCtx())).rejects.toThrow()
    expect(check.imageVideoReferenceRefusal.mock.calls[0]![0]).toMatchObject({ masked: true })
  })

  it("a run with no video asks nothing", async () => {
    built.payload = { jobId: "test-job-id", prompt: "a dancer", provider: "nano-banana-3" }
    await expect(executeNode(makeNode("generate-image", { provider: "nano-banana-3" }), {}, [], [], {}, makeCtx())).rejects.toThrow("reservation-sentinel")
    expect(check.imageVideoReferenceRefusal).not.toHaveBeenCalled()
  })
})
