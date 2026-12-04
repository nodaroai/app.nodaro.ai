/**
 * The workflow orchestrator's reservation lane with the platform-priced video
 * route (ee/billing/video-route-platform.ts): a routable video node held as a
 * default run is asked about right after its hold, with what was held. A run
 * the route takes is queued as always; a request the route refuses was failed
 * and refunded where it was refused, so the node fails with that refusal's
 * sentence and code, its job is kept (never deleted) and nothing is queued.
 *
 * Scaffold as `node-executor-image-route-reserve.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockCheckCredits, mockReserveCredits, mockGetAppSettings, mockQueueAdd, mockJobDelete, built, platform } = vi.hoisted(() => ({
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockGetAppSettings: vi.fn(),
  mockQueueAdd: vi.fn(),
  mockJobDelete: vi.fn(),
  built: { result: {} as Record<string, unknown> },
  platform: { admitPlatformRouteAnywhere: vi.fn() },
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
  const deleteFn = vi.fn(() => { mockJobDelete(); return { eq: vi.fn().mockResolvedValue({ error: null }) } })
  const singleFn = vi.fn().mockResolvedValue({ data: { id: "test-job-id" }, error: null })
  const selectFn = vi.fn().mockReturnValue({ single: singleFn })
  const insertFn = vi.fn().mockReturnValue({ select: selectFn })
  return { supabase: { from: vi.fn().mockReturnValue({ insert: insertFn, update: updateFn, delete: deleteFn, select: vi.fn() }) } }
})
vi.mock("@/ee/billing/credits.js", () => ({ CreditsService: { checkCredits: mockCheckCredits, reserveCredits: mockReserveCredits } }))
vi.mock("@/ee/billing/video-route-admission.js", () => ({ admitRoutedVideoAnywhere: vi.fn(async () => null) }))
vi.mock("@/ee/billing/video-route-platform.js", () => platform)
vi.mock("@/ee/billing/image-route-admission.js", () => ({
  admitRoutedImageAnywhere: vi.fn(async () => null),
  admitPlatformImageRouteAnywhere: vi.fn(async () => undefined),
}))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: mockQueueAdd } }))
vi.mock("@/lib/render-queue.js", () => ({ renderQueue: { add: mockQueueAdd } }))
vi.mock("@/workers/shared.js", () => ({ refundJobCredits: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: mockGetAppSettings }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({ probeMediaDuration: vi.fn() }))
vi.mock("../payload-builder.js", () => ({ buildPayload: vi.fn(() => built.result), buildNodeRefMap: vi.fn().mockReturnValue({}) }))
vi.mock("../output-extractor.js", () => ({ buildNodeOutputFromJobData: vi.fn() }))
vi.mock("../resolve-field-mappings.js", () => ({
  resolveFieldMappings: vi.fn().mockReturnValue({ node: { id: "n1", type: "image-to-video", data: {} }, appliedMappings: [] }),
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
import { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } from "../../../lib/video-route-refusal.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"

const PRICE = "seedance-2-5:8s:720p"
const node = (): SimpleNode => ({ id: "n1", type: "image-to-video", data: { provider: "seedance-2-5", duration: 8, resolution: "720p" } })
const ctx = (): OrchestratorContext => ({
  executionId: "exec-1", workflowId: "wf-1", userId: "user-1", triggerType: "manual", cancelled: false, isAppRun: false, onJobCreated: vi.fn(),
}) as unknown as OrchestratorContext

beforeEach(() => {
  vi.clearAllMocks()
  built.result = {
    jobName: "image-to-video",
    queueName: "video-generation",
    modelIdentifier: PRICE,
    payload: { jobId: "test-job-id", provider: "seedance-2-5", prompt: "a cat", duration: 8, resolution: "720p" },
  }
  mockGetAppSettings.mockResolvedValue({ cost_markup_percent: 0 })
  mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
  mockReserveCredits.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 110, watermark: false })
  mockQueueAdd.mockRejectedValue(new Error("queue-sentinel"))
  platform.admitPlatformRouteAnywhere.mockResolvedValue(null)
})

describe("node-executor — the platform-priced video route", () => {
  it("asks right after the default hold with what was held; a run the route takes is queued as always", async () => {
    await expect(executeNode(node(), {}, [], [], {}, ctx())).rejects.toThrow(/queue-sentinel/)
    expect(platform.admitPlatformRouteAnywhere).toHaveBeenCalledWith({ jobId: "test-job-id", priceId: PRICE, heldCredits: 110, addonCredits: 0 })
    expect(mockQueueAdd).toHaveBeenCalledTimes(1)
  })

  it("a refused request fails the node with the refusal's sentence and code; its job is kept and nothing is queued", async () => {
    platform.admitPlatformRouteAnywhere.mockResolvedValue(new RouteCannotTakeRequestError(PRICE, "unavailable", "platform-refused"))
    const err = await executeNode(node(), {}, [], [], {}, ctx()).then(() => null, (e: unknown) => e as Error & { errorCode?: string })
    expect(err?.message).toBe(ROUTE_REFUSAL_MESSAGES.unavailable)
    expect(err?.errorCode).toBe("route_cannot_take_request")
    expect(mockQueueAdd).not.toHaveBeenCalled()
    expect(mockJobDelete).not.toHaveBeenCalled()
  })
})
