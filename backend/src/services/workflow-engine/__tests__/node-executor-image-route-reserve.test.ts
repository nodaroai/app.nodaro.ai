/**
 * The workflow orchestrator's reservation lane with image route admission
 * (ee/billing/image-route-admission.ts): an image node the route service takes
 * at its price is held at the route's quote; any other image node is held as
 * always and then asked at the platform's price with what was held; a node of
 * another lane, or a step a pack covers, is never asked.
 *
 * Scaffold as `seedance2-ref-video-reserve.test.ts`: every external dep is
 * stubbed, and the flow is cut short by a sentinel once the step under test ran.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockCheckCredits, mockReserveCredits, mockGetAppSettings, built, admission } = vi.hoisted(() => ({
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockGetAppSettings: vi.fn(),
  built: { result: {} as Record<string, unknown> },
  admission: {
    admitRoutedImageAnywhere: vi.fn(),
    admitPlatformImageRouteAnywhere: vi.fn(),
  },
}))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", PORT: 8000 },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/supabase.js", () => {
  const eqFn = vi.fn().mockResolvedValue({ error: null })
  const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
  const deleteFn = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) })
  const singleFn = vi.fn().mockResolvedValue({ data: { id: "test-job-id" }, error: null })
  const selectFn = vi.fn().mockReturnValue({ single: singleFn })
  const insertFn = vi.fn().mockReturnValue({ select: selectFn })
  return { supabase: { from: vi.fn().mockReturnValue({ insert: insertFn, update: updateFn, delete: deleteFn, select: vi.fn() }) } }
})
vi.mock("@/ee/billing/credits.js", () => ({ CreditsService: { checkCredits: mockCheckCredits, reserveCredits: mockReserveCredits } }))
vi.mock("@/ee/billing/image-route-admission.js", () => admission)
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue(undefined) } }))
vi.mock("@/lib/render-queue.js", () => ({ renderQueue: { add: vi.fn().mockResolvedValue(undefined) } }))
vi.mock("@/workers/shared.js", () => ({ refundJobCredits: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: mockGetAppSettings }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({ probeMediaDuration: vi.fn() }))
vi.mock("../payload-builder.js", () => ({ buildPayload: vi.fn(() => built.result), buildNodeRefMap: vi.fn().mockReturnValue({}) }))
vi.mock("../output-extractor.js", () => ({ buildNodeOutputFromJobData: vi.fn() }))
vi.mock("../resolve-field-mappings.js", () => ({
  resolveFieldMappings: vi.fn().mockReturnValue({ node: { id: "n1", type: "generate-image", data: {} }, appliedMappings: [] }),
  NODE_MAPPABLE_FIELDS: {},
}))
vi.mock("../execution-graph.js", () => ({ isSourceNode: vi.fn().mockReturnValue(false), isSkipNode: vi.fn().mockReturnValue(false) }))
vi.mock("../inline-executor.js", () => ({}))
vi.mock("../sub-workflow-handler.js", () => ({}))
vi.mock("../reference-sheet-stage-a.js", () => ({ ensureWorkflowSheetPanels: vi.fn() }))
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
vi.mock("@nodaro/prompts/picker-catalogs", () => ({ getParameterPromptHint: vi.fn(() => ""), pickerFanoutTargets: vi.fn(() => []) }))
vi.mock("@nodaro/prompts/pickers", () => ({}))
vi.mock("@nodaro/prompts/presets", () => ({}))
vi.mock("@nodaro/prompts/prompt-builder", () => ({ buildImagePrompt: vi.fn(() => ({ prompt: "" })), buildScenePrompt: vi.fn(() => "") }))
vi.mock("@nodaro/prompts/prompt-fields", () => ({}))
vi.mock("@nodaro/shared/apps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/shared/apps")>()),
  mergeExposedSettings: vi.fn().mockReturnValue({ settings: {}, exposedSettingValues: {} }),
  applyHandleInputOverride: vi.fn().mockImplementation((_e: unknown, node: unknown) => node),
  isHandleInputWired: vi.fn().mockReturnValue(false),
}))
vi.mock("@nodaro/shared/social", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/shared/social")>()),
  SOCIAL_POST_NODE_TYPES: new Set<string>(),
}))
vi.mock("@nodaro/shared/workflow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/shared/workflow")>()),
  resolveNodeRefs: vi.fn(),
}))

import { executeNode } from "../node-executor.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"

const node = (type = "generate-image"): SimpleNode => ({ id: "n1", type, data: { provider: "nano-banana-pro", resolution: "2K" } })

function setBuilt(jobName: string, modelIdentifier: string): void {
  built.result = {
    jobName,
    queueName: "video-generation",
    modelIdentifier,
    payload: { jobId: "test-job-id", provider: "nano-banana-pro", prompt: "a cat", resolution: "2K" },
  }
}

const ctx = (over: Record<string, unknown> = {}): OrchestratorContext => ({
  executionId: "exec-1", workflowId: "wf-1", userId: "user-1", triggerType: "manual", cancelled: false, isAppRun: false, onJobCreated: vi.fn(), ...over,
}) as unknown as OrchestratorContext

beforeEach(() => {
  vi.clearAllMocks()
  mockGetAppSettings.mockResolvedValue({ cost_markup_percent: 0 })
  mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
  mockReserveCredits.mockRejectedValue(new Error("reservation-sentinel"))
  admission.admitRoutedImageAnywhere.mockResolvedValue(null)
  admission.admitPlatformImageRouteAnywhere.mockRejectedValue(new Error("platform-sentinel"))
  setBuilt("generate-image", "nano-banana-pro:2k")
})

const reserveOptions = () => (mockReserveCredits.mock.calls[0] as unknown[])[5] as { creditOverride?: number } | undefined

describe("node-executor — image route admission", () => {
  it("an image node the route takes at its price is held at the route's quote, and never asked at the platform's", async () => {
    admission.admitRoutedImageAnywhere.mockResolvedValue({ holdCredits: 28 })
    await expect(executeNode(node(), {}, [], [], {}, ctx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    expect(admission.admitRoutedImageAnywhere).toHaveBeenCalledWith({ jobId: "test-job-id", priceId: "nano-banana-pro:2k", jobType: "generate-image" })
    expect(mockCheckCredits.mock.calls[0]![3]).toBe(28)
    expect(reserveOptions()?.creditOverride).toBe(28)
    expect(admission.admitPlatformImageRouteAnywhere).not.toHaveBeenCalled()
  })

  it("any other image node is held as always, then asked at the platform's price with what was held", async () => {
    mockReserveCredits.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 110, watermark: false })
    await expect(executeNode(node(), {}, [], [], {}, ctx())).rejects.toThrow(/platform-sentinel|Credit reservation failed/)
    expect(reserveOptions()?.creditOverride).toBeUndefined()
    expect(admission.admitPlatformImageRouteAnywhere).toHaveBeenCalledWith({ jobId: "test-job-id", priceId: "nano-banana-pro:2k", heldCredits: 110, jobType: "generate-image" })
  })

  it("an image node the route refuses at the platform's price fails with the refusal's own sentence and code, after its hold", async () => {
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("@/lib/video-route-refusal.js")
    mockReserveCredits.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 110, watermark: false })
    admission.admitPlatformImageRouteAnywhere.mockResolvedValue(new RouteCannotTakeRequestError("nano-banana-pro:2k", "unavailable", "platform-refused"))
    const failed = await executeNode(node(), {}, [], [], {}, ctx()).catch((e: unknown) => e)
    expect(failed).toMatchObject({ message: ROUTE_REFUSAL_MESSAGES.unavailable, errorCode: "route_cannot_take_request" })
    expect(admission.admitPlatformImageRouteAnywhere).toHaveBeenCalledTimes(1)
  })

  it("a node of another lane, or a step a pack covers, is never asked", async () => {
    setBuilt("image-to-video", "kling-turbo:5s")
    await expect(executeNode(node("image-to-video"), {}, [], [], {}, ctx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    setBuilt("generate-image", "nano-banana-pro:2k")
    await expect(executeNode(node(), {}, [], [], {}, ctx({ coveredBy: { packJobId: "p", priceId: "pack" } }))).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    expect(admission.admitRoutedImageAnywhere).not.toHaveBeenCalled()
    expect(admission.admitPlatformImageRouteAnywhere).not.toHaveBeenCalled()
  })
})
